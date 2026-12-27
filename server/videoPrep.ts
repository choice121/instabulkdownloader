import { execFile } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { promisify } from 'node:util';
import type { CloudVaultAsset, PropertyPostPlan } from '../src/types/instagram';
import {
  assertSafeObjectKey,
  fetchCloudVaultObjectStream,
  getCloudVaultAssetById,
  updateCloudVaultAssetFields,
  uploadFileToCloudVaultStorage,
} from './cloudVault';
import {
  FFMPEG_BIN,
  OVERLAY_FONT_PRIMARY_FILE,
  OVERLAY_FONT_SECONDARY_FILE,
  probeMediaDetailed,
  sanitizeProcessingError,
} from './mediaAnalyzer';
import { pickMusicTrack } from './musicLibrary';
import { inspectSourceVideoForSafety, verifyPreparedVideoSafety } from './videoGuard';

const execFileAsync = promisify(execFile);

function escapeDrawtextPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;');
}

function sanitizeKeySegment(raw: string): string {
  return (
    String(raw || 'clip')
      .replace(/[^a-zA-Z0-9._-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 80) || 'clip'
  );
}

function wrapCardLines(text: string, maxChars: number): string[] {
  const words = String(text || '').trim().split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    if (!cur) {
      cur = word;
    } else if (cur.length + 1 + word.length <= maxChars) {
      cur += ` ${word}`;
    } else {
      lines.push(cur);
      cur = word;
    }
  }
  if (cur) lines.push(cur);
  return lines;
}

export async function preparePropertyVideoAsset(input: {
  assetId: string;
  plan: PropertyPostPlan;
}): Promise<{ asset: CloudVaultAsset; preparedBytes: number; durationSec: number }> {
  const existing = await getCloudVaultAssetById(input.assetId);
  if (!existing) {
    throw new Error('Cloud Vault video not found.');
  }
  if (!existing.fileAvailable) {
    throw new Error('Video file was already cleared from cloud storage.');
  }
  if (!existing.mimeType.startsWith('video/')) {
    throw new Error('Only video assets can be processed in the Property Studio.');
  }

  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-prop-prep-'));
  const rawPath = path.join(workDir, 'raw.mp4');
  const outPath = path.join(workDir, 'prepared.mp4');

  try {
    const upstream = await fetchCloudVaultObjectStream(existing, undefined, { useRaw: true });
    if (!upstream.ok || !upstream.body) {
      throw new Error(`Could not download raw video from Cloud Vault (HTTP ${upstream.status}).`);
    }
    await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(rawPath), {
      signal: AbortSignal.timeout(120_000),
    });

    const probe = await probeMediaDetailed(rawPath);
    if (!probe.hasVideo) {
      throw new Error('Source file does not contain a valid video stream.');
    }

    const duration = probe.durationSec || 12;

    // Hands-off Video Safety Guard: detects Erik's realtor business card outros, burned intro text & speech risk
    const guard = await inspectSourceVideoForSafety({
      rawPath,
      durationSec: duration,
      width: probe.width,
      height: probe.height,
      hasAudio: probe.hasAudio,
      sourceCaption: existing.caption,
      workDir,
    });

    if (guard.safetyReport.quarantined) {
      throw new Error(
        `Safety Gate Quarantined: ${guard.safetyReport.visionBlockedReason || guard.safetyReport.notes[0] || 'Clip failed hands-off realtor safety scan'}`
      );
    }

    const nowSeed = Date.now();
    let seedHash = 0;
    const seedSrc = `${existing.id}:${existing.targetAccountId || ''}:${nowSeed}`;
    for (let i = 0; i < seedSrc.length; i += 1) {
      seedHash = (seedHash * 31 + seedSrc.charCodeAt(i)) >>> 0;
    }

    const refresh = input.plan.refreshFingerprint !== false;
    const requestedStart = Math.max(0, Number(input.plan.trimStartSec) || 0);
    const autoHeadTrim =
      guard.recommendedTrimStartSec && guard.recommendedTrimStartSec > 0
        ? guard.recommendedTrimStartSec
        : refresh && duration > 5
          ? 0.35 + (seedHash % 70) / 100
          : 0;
    const startSec =
      requestedStart > 0 ? Math.min(requestedStart, Math.max(0, duration - 1.5)) : autoHeadTrim;

    const requestedEnd =
      input.plan.trimEndSec !== null && input.plan.trimEndSec !== undefined
        ? Number(input.plan.trimEndSec)
        : 0;
    const guardTailEnd = guard.recommendedTrimEndSec;
    const effectiveEndTarget =
      requestedEnd > startSec + 1.2 && guardTailEnd
        ? Math.min(requestedEnd, guardTailEnd)
        : requestedEnd > startSec + 1.2
          ? requestedEnd
          : guardTailEnd || 0;

    const autoTailTrim =
      effectiveEndTarget > 0
        ? 0
        : refresh && duration > 8
          ? 0.25 + ((seedHash >> 4) % 30) / 100
          : 0;
    const rawClipDuration =
      effectiveEndTarget > startSec + 1.2
        ? Math.min(effectiveEndTarget - startSec, Math.max(1.2, duration - startSec))
        : autoTailTrim > 0 && duration - startSec - autoTailTrim > 2.5
          ? duration - startSec - autoTailTrim
          : null;
    const clipDuration =
      input.plan.postType === 'info_awareness'
        ? Math.min(18.5, rawClipDuration ?? Math.max(12, duration - startSec))
        : rawClipDuration;

    const isLandscape = probe.width > probe.height && probe.width > 0 && probe.height > 0;
    const zoomFactor = refresh
      ? Math.max(1.02, Math.min(1.12, Number(input.plan.zoomCropFactor) || 1.05))
      : 1;
    const speedFactor = refresh
      ? Math.max(0.98, Math.min(1.08, Number(input.plan.speedFactor) || 1.04))
      : 1;

    // Even integer dimensions with slight seeded crop offset so pixel grids never align 1:1 with prior uploads
    const scaledW = Math.round((1080 * zoomFactor) / 2) * 2;
    const scaledH = Math.round((1920 * zoomFactor) / 2) * 2;
    const slackX = Math.max(0, scaledW - 1080);
    const slackY = Math.max(0, scaledH - 1920);
    const cropX = slackX > 4 ? Math.round(slackX / 2) + ((seedHash % 9) - 4) * Math.min(1, Math.floor(slackX / 8)) : Math.floor(slackX / 2);
    const cropY = slackY > 4 ? Math.round(slackY / 2) + (((seedHash >> 3) % 9) - 4) * Math.min(1, Math.floor(slackY / 8)) : Math.floor(slackY / 2);
    const safeCropX = Math.max(0, Math.min(slackX, cropX));
    const safeCropY = Math.max(0, Math.min(slackY, cropY));

    const minSourceDim = probe.width > 0 && probe.height > 0 ? Math.min(probe.width, probe.height) : 1080;
    const sourceFps = probe.fps > 0 ? probe.fps : 30;
    const targetFps = sourceFps >= 48 ? 60 : 30;
    const h264Level = targetFps >= 60 ? '4.2' : '4.1';
    const bitsPerPixelPerFrame =
      probe.width > 0 && probe.height > 0 && sourceFps > 0 && probe.bitRate > 0
        ? probe.bitRate / (probe.width * probe.height * sourceFps)
        : 0;
    const isLowResSource = minSourceDim < 700;
    const isVp9Source = /vp0?9/i.test(String(probe.videoCodec || ''));
    const isOlderOrSoftSource =
      minSourceDim < 900 || (!isVp9Source && bitsPerPixelPerFrame > 0 && bitsPerPixelPerFrame < 0.045);
    const isHdrSource =
      probe.colorTransfer === 'smpte2084' || probe.colorTransfer === 'arib-std-b67';
    if (isLowResSource) {
      guard.safetyReport.notes.push(
        `Low-resolution source (${probe.width}x${probe.height}) — consider re-downloading via 1080p DASH.`
      );
    }

    const filterStages: string[] = [];
    let currentLabel = '[0:v]';

    if (isLandscape) {
      filterStages.push(
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,boxblur=24:6,crop=1080:1920[bg]`,
        `[0:v]scale=1080:1920:force_original_aspect_ratio=decrease:flags=lanczos[fg]`,
        zoomFactor > 1.005
          ? `[bg][fg]overlay=(W-w)/2:(H-h)/2,scale=${scaledW}:${scaledH}:flags=lanczos,crop=1080:1920:${safeCropX}:${safeCropY},setsar=1[scaled]`
          : `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[scaled]`
      );
      currentLabel = '[scaled]';
    } else {
      filterStages.push(
        zoomFactor > 1.005
          ? `[0:v]scale=${scaledW}:${scaledH}:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920:${safeCropX}:${safeCropY},setsar=1[scaled]`
          : `[0:v]scale=1080:1920:force_original_aspect_ratio=increase:flags=lanczos,crop=1080:1920,setsar=1[scaled]`
      );
      currentLabel = '[scaled]';
    }

    const toneFilters: string[] = [];
    if (input.plan.mirrorVideo) {
      toneFilters.push('hflip');
    }
    if (Math.abs(speedFactor - 1) > 0.005) {
      toneFilters.push(`setpts=PTS/${speedFactor.toFixed(4)}`);
    }
    // Adaptive restoration: gently denoise + sharpen older/low-bitrate clips; keep newer 1080p clips crisp & natural
    if (isOlderOrSoftSource) {
      toneFilters.push('hqdn3d=1.2:0.9:3.0:2.2');
    }
    if (refresh) {
      const contrast = (1.016 + ((seedHash % 4) * 0.006)).toFixed(3);
      const saturation = (1.018 + (((seedHash >> 2) % 4) * 0.007)).toFixed(3);
      const brightness = (((seedHash >> 5) % 3) * 0.005 - 0.003).toFixed(3);
      toneFilters.push(
        `eq=contrast=${contrast}:saturation=${saturation}:brightness=${brightness}`,
        isOlderOrSoftSource ? 'cas=strength=0.30' : 'cas=strength=0.16'
      );
    } else if (isOlderOrSoftSource) {
      toneFilters.push('cas=strength=0.28');
    }

    const resolveFontPair = (family?: string): { primary: string; secondary: string } => {
      const fontsDir = path.resolve(process.cwd(), 'assets', 'fonts');
      const fallbackPrimary = OVERLAY_FONT_PRIMARY_FILE;
      const fallbackSecondary = fs.existsSync(OVERLAY_FONT_SECONDARY_FILE)
        ? OVERLAY_FONT_SECONDARY_FILE
        : OVERLAY_FONT_PRIMARY_FILE;
      const candidates: Record<string, [string, string]> = {
        montserrat: ['Montserrat-ExtraBold.ttf', 'Montserrat-Bold.ttf'],
        jakarta: ['PlusJakartaSans-ExtraBold.ttf', 'PlusJakartaSans-Bold.ttf'],
        dmsans: ['DMSans-ExtraBold.ttf', 'DMSans-Bold.ttf'],
        spacegrotesk: ['SpaceGrotesk-Bold.ttf', 'DMSans-Bold.ttf'],
        playfair: ['PlayfairDisplay-ExtraBold.ttf', 'DMSans-Bold.ttf'],
        poppins: ['Poppins-ExtraBold.ttf', 'Poppins-Bold.ttf'],
      };
      const key = String(family || '').toLowerCase();
      const pair = candidates[key];
      if (!pair) return { primary: fallbackPrimary, secondary: fallbackSecondary };
      const p1 = path.join(fontsDir, pair[0]);
      const p2 = path.join(fontsDir, pair[1]);
      return {
        primary: fs.existsSync(p1) ? p1 : fallbackPrimary,
        secondary: fs.existsSync(p2) ? p2 : fs.existsSync(p1) ? p1 : fallbackSecondary,
      };
    };

    const resolvedFonts = resolveFontPair(input.plan.fontFamilyId);
    const hasUsableFont = Boolean(resolvedFonts.primary && fs.existsSync(resolvedFonts.primary));
    const isInfoCard = input.plan.postType === 'info_awareness';

    // If source clip showed opening lower-third text risk on a tour, anchor an opaque frosted dark card for first 6.5s
    if (!isInfoCard && guard.coverOpeningLowerThird && input.plan.burnOverlay) {
      toneFilters.push(`drawbox=x=70:y=1385:w=940:h=345:color=black@0.88:t=fill:enable='lt(t,6.5)'`);
    }

    if (isInfoCard && hasUsableFont) {
      const infoThemes: Record<
        string,
        {
          boxColor: string;
          accentColor: string;
          eyebrowColor: string;
          ctaColor: string;
          cardY: number;
          ctaText: string;
        }
      > = {
        midnight_blue: {
          boxColor: '0x0F172A@0.76',
          accentColor: '0x60A5FA@0.95',
          eyebrowColor: '0x93C5FD@0.99',
          ctaColor: '0xFDE68A@0.99',
          cardY: 315,
          ctaText: 'Tap the link in our profile for open options',
        },
        obsidian_gold: {
          boxColor: '0x18181B@0.76',
          accentColor: '0xFBBF24@0.95',
          eyebrowColor: '0xFDE68A@0.99',
          ctaColor: '0xFEF3C7@0.99',
          cardY: 300,
          ctaText: 'Use our profile link with your city & move date',
        },
        emerald_slate: {
          boxColor: '0x052E16@0.72',
          accentColor: '0x34D399@0.95',
          eyebrowColor: '0x6EE7B7@0.99',
          ctaColor: '0xFEF08A@0.99',
          cardY: 330,
          ctaText: 'Message your city through the link in our bio',
        },
        indigo_sky: {
          boxColor: '0x1E1B4B@0.74',
          accentColor: '0xA78BFA@0.95',
          eyebrowColor: '0xC4B5FD@0.99',
          ctaColor: '0xBAE6FD@0.99',
          cardY: 310,
          ctaText: 'Tap our profile link — tell us where you move next',
        },
        warm_charcoal: {
          boxColor: '0x1C1917@0.75',
          accentColor: '0xFB923C@0.94',
          eyebrowColor: '0xFDBA74@0.99',
          ctaColor: '0xFDE68A@0.99',
          cardY: 325,
          ctaText: 'Drop your city & bedrooms via our profile link',
        },
        frosted_noir: {
          boxColor: 'black@0.68',
          accentColor: 'white@0.92',
          eyebrowColor: '0x93C5FD@0.98',
          ctaColor: '0xFDE68A@0.99',
          cardY: 320,
          ctaText: 'Open profile link • Share city & move window',
        },
      };
      const cardPalette = infoThemes[input.plan.visualThemeId || ''] || infoThemes.midnight_blue;

      // Smooth darkened moving interior backdrop + varied editorial translucent card
      toneFilters.push(
        `boxblur=5:2`,
        `eq=contrast=1.06:saturation=0.78:brightness=-0.16`,
        `drawbox=x=56:y=${cardPalette.cardY}:w=968:h=1260:color=${cardPalette.boxColor}:t=fill`,
        `drawbox=x=56:y=${cardPalette.cardY}:w=968:h=10:color=${cardPalette.accentColor}:t=fill`
      );
      const primaryFontEsc = escapeDrawtextPath(resolvedFonts.primary);
      const secondaryFontEsc = escapeDrawtextPath(resolvedFonts.secondary);

      const eyebrowFile = path.join(workDir, 'info_eyebrow.txt');
      await fs.promises.writeFile(
        eyebrowFile,
        input.plan.infoEyebrow || 'SECOND-CHANCE HOUSING UPDATE',
        { encoding: 'utf8', mode: 0o600 }
      );
      toneFilters.push(
        `drawtext=fontfile='${secondaryFontEsc}':textfile='${escapeDrawtextPath(eyebrowFile)}':expansion=none:fontcolor=${cardPalette.eyebrowColor}:fontsize=28:x=(w-text_w)/2:y=${cardPalette.cardY + 65}`
      );

      const titleLines = (
        input.plan.infoCardTitle
          ? wrapCardLines(input.plan.infoCardTitle, 22)
          : (input.plan.overlayTopLines || []).map((l) => l.trim()).filter(Boolean)
      ).slice(0, 3);
      let yCursor = cardPalette.cardY + 145;
      for (let i = 0; i < titleLines.length; i += 1) {
        const tf = path.join(workDir, `info_title_${i}.txt`);
        await fs.promises.writeFile(tf, titleLines[i], { encoding: 'utf8', mode: 0o600 });
        const fSize = titleLines[i].length > 24 ? 50 : 58;
        toneFilters.push(
          `drawtext=fontfile='${primaryFontEsc}':textfile='${escapeDrawtextPath(tf)}':expansion=none:fontcolor=white@0.99:fontsize=${fSize}:shadowx=2:shadowy=3:shadowcolor=black@0.6:x=(w-text_w)/2:y=${yCursor}`
        );
        yCursor += fSize + 18;
      }

      yCursor += 38;
      const rawBullets =
        input.plan.infoCardBullets && input.plan.infoCardBullets.length > 0
          ? input.plan.infoCardBullets
          : (input.plan.overlayBottomLines || []).filter(Boolean);
      const wrappedBullets: string[] = [];
      for (const b of rawBullets.slice(0, 4)) {
        const parts = wrapCardLines(b, 32);
        wrappedBullets.push(...parts.map((p, idx) => (idx === 0 ? `• ${p}` : `  ${p}`)));
      }
      for (let i = 0; i < wrappedBullets.slice(0, 7).length; i += 1) {
        const bf = path.join(workDir, `info_bul_${i}.txt`);
        await fs.promises.writeFile(bf, wrappedBullets[i], { encoding: 'utf8', mode: 0o600 });
        const bSize = 38;
        toneFilters.push(
          `drawtext=fontfile='${secondaryFontEsc}':textfile='${escapeDrawtextPath(bf)}':expansion=none:fontcolor=white@0.96:fontsize=${bSize}:shadowx=1:shadowy=2:shadowcolor=black@0.5:x=108:y=${yCursor}`
        );
        yCursor += bSize + 20;
      }

      const ctaFile = path.join(workDir, 'info_cta.txt');
      await fs.promises.writeFile(ctaFile, cardPalette.ctaText, { encoding: 'utf8', mode: 0o600 });
      toneFilters.push(
        `drawtext=fontfile='${primaryFontEsc}':textfile='${escapeDrawtextPath(ctaFile)}':expansion=none:fontcolor=${cardPalette.ctaColor}:fontsize=33:x=(w-text_w)/2:y=${cardPalette.cardY + 1150}`
      );
    } else if (input.plan.burnOverlay && hasUsableFont) {
      const topLines = (input.plan.overlayTopLines || []).map((l) => l.trim()).filter(Boolean).slice(0, 4);
      const bottomLines = (input.plan.overlayBottomLines || []).map((l) => l.trim()).filter(Boolean).slice(0, 4);
      const primaryFontEsc = escapeDrawtextPath(resolvedFonts.primary);
      const secondaryFontEsc = escapeDrawtextPath(resolvedFonts.secondary);

      const tourThemes: Record<
        string,
        { topColor: string; subColor: string; bridgeColor: string; topY: number; bottomY: number; headlineSize: number }
      > = {
        clean_white: {
          topColor: 'white@0.99',
          subColor: 'white@0.97',
          bridgeColor: 'white@0.99',
          topY: 185,
          bottomY: 1415,
          headlineSize: 52,
        },
        warm_cream: {
          topColor: '0xFEF3C7@0.99',
          subColor: 'white@0.98',
          bridgeColor: '0xFDE68A@0.98',
          topY: 170,
          bottomY: 1435,
          headlineSize: 54,
        },
        sky_tint: {
          topColor: '0xE0F2FE@0.99',
          subColor: 'white@0.98',
          bridgeColor: '0xBAE6FD@0.99',
          topY: 205,
          bottomY: 1405,
          headlineSize: 50,
        },
        champagne_pop: {
          topColor: 'white@0.99',
          subColor: '0xFEF9C3@0.97',
          bridgeColor: '0xFDE68A@0.99',
          topY: 195,
          bottomY: 1445,
          headlineSize: 53,
        },
        mint_highlight: {
          topColor: '0xECFDF5@0.99',
          subColor: 'white@0.98',
          bridgeColor: '0xA7F3D0@0.98',
          topY: 178,
          bottomY: 1395,
          headlineSize: 51,
        },
        editorial_contrast: {
          topColor: 'white@0.99',
          subColor: '0xF3F4F6@0.98',
          bridgeColor: '0xFDE68A@0.98',
          topY: 215,
          bottomY: 1425,
          headlineSize: 49,
        },
      };
      const tTheme = tourThemes[input.plan.visualThemeId || ''] || tourThemes.clean_white;

      // Clean TikTok-native outline text — varied font family, gentle color tint & placement across clips
      let topY = tTheme.topY;
      for (let i = 0; i < topLines.length; i += 1) {
        const line = topLines[i];
        const lineFile = path.join(workDir, `overlay_top_${i}.txt`);
        await fs.promises.writeFile(lineFile, line, { encoding: 'utf8', mode: 0o600 });
        const baseSize = i === 0 ? tTheme.headlineSize : tTheme.headlineSize - 8;
        const fontSize = line.length > 34 ? baseSize - 10 : line.length > 26 ? baseSize - 5 : baseSize;
        const fontEsc = i === 0 ? primaryFontEsc : secondaryFontEsc;
        const borderW = i === 0 ? 4 : 3;
        const fColor = i === 0 ? tTheme.topColor : tTheme.subColor;
        toneFilters.push(
          `drawtext=fontfile='${fontEsc}':textfile='${escapeDrawtextPath(lineFile)}':expansion=none:fontcolor=${fColor}:fontsize=${fontSize}:borderw=${borderW}:bordercolor=black@0.88:shadowx=2:shadowy=3:shadowcolor=black@0.55:x=(w-text_w)/2:y=${topY}`
        );
        topY += fontSize + (i === 0 ? 18 : 14);
      }

      let bottomY = tTheme.bottomY;
      for (let i = 0; i < bottomLines.length; i += 1) {
        const line = bottomLines[i];
        const lineFile = path.join(workDir, `overlay_bot_${i}.txt`);
        await fs.promises.writeFile(lineFile, line, { encoding: 'utf8', mode: 0o600 });
        const baseSize = i === 0 ? 38 : 33;
        const fontSize = line.length > 38 ? baseSize - 5 : line.length > 30 ? baseSize - 2 : baseSize;
        const fontEsc = i === 0 ? primaryFontEsc : secondaryFontEsc;
        const bColor = i === 0 ? tTheme.bridgeColor : 'white@0.97';
        toneFilters.push(
          `drawtext=fontfile='${fontEsc}':textfile='${escapeDrawtextPath(lineFile)}':expansion=none:fontcolor=${bColor}:fontsize=${fontSize}:borderw=3:bordercolor=black@0.86:shadowx=2:shadowy=2:shadowcolor=black@0.52:x=(w-text_w)/2:y=${bottomY}`
        );
        bottomY += fontSize + (i === 0 ? 16 : 14);
      }
    }

    let filterComplex = filterStages.join(';');
    if (toneFilters.length > 0) {
      filterComplex += `;${currentLabel}${toneFilters.join(',')}[vout]`;
      currentLabel = '[vout]';
    }

    const requestedAudioMode =
      input.plan.muteAudio || input.plan.audioRemixMode === 'mute'
        ? 'mute'
        : input.plan.audioRemixMode || 'library_music';

    // Select curated CC0-1.0 instrumental track when using library_music (also replaces flagged speech reels cleanly!)
    let selectedMusic = null as ReturnType<typeof pickMusicTrack>;
    let effectiveAudioMode: 'library_music' | 'original' | 'unique_remix' | 'mute' = requestedAudioMode;

    if (effectiveAudioMode === 'library_music') {
      selectedMusic = pickMusicTrack({
        intent: input.plan.intentMode,
        seedHash,
        preferredTrackId: input.plan.selectedMusicTrackId,
      });
      if (!selectedMusic) {
        effectiveAudioMode = guard.forceMuteAudio || !probe.hasAudio ? 'mute' : 'unique_remix';
      }
    } else if (guard.forceMuteAudio && effectiveAudioMode !== 'mute') {
      // Never leak realtor narration — upgrade flagged speech reels to clean CC0 music when available
      selectedMusic = pickMusicTrack({
        intent: input.plan.intentMode,
        seedHash,
      });
      effectiveAudioMode = selectedMusic ? 'library_music' : 'mute';
    }

    const args: string[] = ['-y', '-hide_banner', '-threads', '2'];
    if (startSec > 0) {
      args.push('-ss', startSec.toFixed(2));
    }
    if (clipDuration !== null) {
      args.push('-t', clipDuration.toFixed(2));
    }
    args.push('-i', rawPath);
    if (effectiveAudioMode === 'library_music' && selectedMusic) {
      args.push('-stream_loop', '-1', '-i', selectedMusic.filePath);
    }

    const rawSelectedDur = clipDuration !== null ? clipDuration : Math.max(1.5, duration - startSec);
    const estOutputDur = Math.max(1.5, rawSelectedDur / speedFactor);
    // Adaptive bitrate/CRF so crisp 1080p gets full HD detail (~16-26 MB)
    // while soft/legacy fallback clips stay sharp around 8-18 MB instead of bloating to 44 MB.
    const targetCrf = isLowResSource ? '22' : minSourceDim < 1000 ? '20' : '19';
    const maxRateK = isLowResSource
      ? 3600
      : minSourceDim < 1000
        ? 5800
        : targetFps >= 60
          ? 10500
          : 8500;
    args.push(
      '-filter_complex',
      filterComplex,
      '-map',
      currentLabel,
      '-map_metadata',
      '-1',
      '-c:v',
      'libx264',
      '-preset',
      'fast',
      '-crf',
      targetCrf,
      '-profile:v',
      'high',
      '-level:v',
      h264Level,
      '-maxrate',
      `${maxRateK}k`,
      '-bufsize',
      `${maxRateK * 2}k`,
      '-pix_fmt',
      'yuv420p',
      '-r',
      String(targetFps),
      '-g',
      String(targetFps * 2),
      '-keyint_min',
      String(targetFps)
    );
    if (!isHdrSource) {
      args.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709');
    }

    if (effectiveAudioMode === 'library_music' && selectedMusic) {
      const fadeOutDur = Math.min(1.2, Math.max(0.4, estOutputDur * 0.12));
      const fadeOutStart = Math.max(0.2, estOutputDur - fadeOutDur);
      args.push(
        '-map',
        '1:a:0',
        '-af',
        `atrim=start=${selectedMusic.startOffsetSec.toFixed(2)}:duration=${estOutputDur.toFixed(2)},asetpts=PTS-STARTPTS,afade=t=in:st=0:d=0.45,afade=t=out:st=${fadeOutStart.toFixed(2)}:d=${fadeOutDur.toFixed(2)},loudnorm=I=-14:TP=-1.8:LRA=10,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,alimiter=limit=-1.6dB:attack=5:release=50:level=disabled`,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2',
        '-shortest'
      );
    } else if (effectiveAudioMode === 'mute' || !probe.hasAudio) {
      args.push('-an');
    } else if (effectiveAudioMode === 'unique_remix') {
      const pitchShift = 1.018 + ((seedHash % 7) * 0.002);
      const tempoAdjust = Math.max(0.92, Math.min(1.12, speedFactor / pitchShift));
      const shiftedRate = Math.round(48000 * pitchShift);
      args.push(
        '-map',
        '0:a?',
        '-af',
        `aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,asetrate=${shiftedRate},aresample=48000,atempo=${tempoAdjust.toFixed(4)},loudnorm=I=-14:TP=-1.8:LRA=11,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,alimiter=limit=-1.6dB:attack=5:release=50:level=disabled`,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2'
      );
    } else {
      const audioTempo = Math.abs(speedFactor - 1) > 0.005 ? `atempo=${speedFactor.toFixed(4)},` : '';
      args.push(
        '-map',
        '0:a?',
        '-af',
        `${audioTempo}loudnorm=I=-14:TP=-1.8:LRA=11,aformat=sample_fmts=fltp:sample_rates=48000:channel_layouts=stereo,alimiter=limit=-1.6dB:attack=5:release=50:level=disabled`,
        '-c:a',
        'aac',
        '-b:a',
        '192k',
        '-ar',
        '48000',
        '-ac',
        '2'
      );
    }

    args.push('-movflags', '+faststart', outPath);

    try {
      await execFileAsync(FFMPEG_BIN, args, { timeout: 300_000, maxBuffer: 4 * 1024 * 1024 });
    } catch (err) {
      const msg = err instanceof Error ? sanitizeProcessingError(err.message) : 'FFmpeg processing failed';
      throw new Error(`Could not render prepared video: ${msg}`);
    }

    let outProbe = await probeMediaDetailed(outPath);
    if (!outProbe.hasVideo || outProbe.fileSizeBytes <= 0) {
      throw new Error('Prepared output video failed verification.');
    }

    // Ensure Supabase Storage free-tier 50 MB per-object limit is never exceeded
    const SUPABASE_SAFE_MAX_BYTES = 45 * 1024 * 1024;
    if (existing.storageProvider === 'supabase' && outProbe.fileSizeBytes > SUPABASE_SAFE_MAX_BYTES) {
      const compactPath = path.join(workDir, 'prepared_compact.mp4');
      const dur = Math.max(5, outProbe.durationSec || duration);
      const targetVideoKbps = Math.max(1500, Math.min(8000, Math.floor(((40 * 1024 * 1024 * 8) / dur - 192000) / 1000)));
      const compactArgs = [
        '-y',
        '-hide_banner',
        '-threads',
        '2',
        '-i',
        outPath,
        '-map_metadata',
        '-1',
        '-c:v',
        'libx264',
        '-preset',
        'fast',
        '-profile:v',
        'high',
        '-level:v',
        h264Level,
        '-b:v',
        `${targetVideoKbps}k`,
        '-maxrate',
        `${targetVideoKbps}k`,
        '-bufsize',
        `${targetVideoKbps * 2}k`,
        '-pix_fmt',
        'yuv420p',
        '-c:a',
        'copy',
        '-movflags',
        '+faststart',
      ];
      if (!isHdrSource) {
        compactArgs.push('-colorspace', 'bt709', '-color_primaries', 'bt709', '-color_trc', 'bt709');
      }
      compactArgs.push(compactPath);
      await execFileAsync(FFMPEG_BIN, compactArgs, { timeout: 180_000, maxBuffer: 4 * 1024 * 1024 });
      const compactProbe = await probeMediaDetailed(compactPath);
      if (compactProbe.hasVideo && compactProbe.fileSizeBytes > 0) {
        await fs.promises.rename(compactPath, outPath);
        outProbe = compactProbe;
      }
    }

    const postCheck = await verifyPreparedVideoSafety(outPath);
    if (!postCheck.passed) {
      throw new Error(postCheck.reason || 'Post-render safety audit failed — upload blocked.');
    }

    const now = Date.now();
    const preparedKey = assertSafeObjectKey(`prepared/${sanitizeKeySegment(existing.id)}_${now}.mp4`);

    await uploadFileToCloudVaultStorage({
      provider: existing.storageProvider,
      bucket: existing.storageBucket,
      objectKey: preparedKey,
      filePath: outPath,
      mimeType: 'video/mp4',
    });

    const updated = await updateCloudVaultAssetFields(existing.id, {
      prepared_object_key: preparedKey,
      prepared_at: now,
      post_plan_json: {
        ...input.plan,
        muteAudio: effectiveAudioMode === 'mute',
        audioRemixMode: effectiveAudioMode,
        selectedMusicTrackId: selectedMusic?.id || undefined,
        selectedMusicTitle: selectedMusic?.title || undefined,
        safetyReport: guard.safetyReport,
        reviewStatus: input.plan.reviewStatus === 'draft' ? 'approved' : input.plan.reviewStatus,
        updatedAt: now,
      },
    });
    if (!updated) {
      throw new Error('Could not save prepared video record.');
    }

    return {
      asset: updated,
      preparedBytes: outProbe.fileSizeBytes,
      durationSec: outProbe.durationSec,
    };
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
  }
}
