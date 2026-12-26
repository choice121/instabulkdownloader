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
import { FFMPEG_BIN, OVERLAY_FONT_FILE, probeMediaDetailed, sanitizeProcessingError } from './mediaAnalyzer';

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
    const requestedStart = Math.max(0, Number(input.plan.trimStartSec) || 0);
    const startSec =
      requestedStart > 0
        ? Math.min(requestedStart, Math.max(0, duration - 1.5))
        : input.plan.refreshFingerprint && duration > 6
          ? 0.25
          : 0;

    const requestedEnd =
      input.plan.trimEndSec !== null && input.plan.trimEndSec !== undefined
        ? Number(input.plan.trimEndSec)
        : 0;
    const clipDuration =
      requestedEnd > startSec + 1.2
        ? Math.min(requestedEnd - startSec, Math.max(1.2, duration - startSec))
        : null;

    const isLandscape = probe.width > probe.height && probe.width > 0 && probe.height > 0;

    const filterStages: string[] = [];
    let currentLabel = '[0:v]';

    if (isLandscape) {
      filterStages.push(
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,boxblur=24:6,crop=1080:1920[bg]`,
        `[0:v]scale=1080:1920:force_original_aspect_ratio=decrease[fg]`,
        `[bg][fg]overlay=(W-w)/2:(H-h)/2,setsar=1[scaled]`
      );
      currentLabel = '[scaled]';
    } else {
      filterStages.push(
        `[0:v]scale=1080:1920:force_original_aspect_ratio=increase,crop=1080:1920,setsar=1[scaled]`
      );
      currentLabel = '[scaled]';
    }

    const toneFilters: string[] = [];
    if (input.plan.refreshFingerprint) {
      toneFilters.push('eq=contrast=1.03:saturation=1.04', 'unsharp=3:3:0.35:3:3:0.0');
    }

    if (input.plan.burnOverlay && fs.existsSync(OVERLAY_FONT_FILE)) {
      const topLines = (input.plan.overlayTopLines || []).map((l) => l.trim()).filter(Boolean).slice(0, 4);
      const bottomLines = (input.plan.overlayBottomLines || []).map((l) => l.trim()).filter(Boolean).slice(0, 4);
      const fontEsc = escapeDrawtextPath(OVERLAY_FONT_FILE);

      for (let i = 0; i < topLines.length; i += 1) {
        const lineFile = path.join(workDir, `overlay_top_${i}.txt`);
        await fs.promises.writeFile(lineFile, topLines[i], { encoding: 'utf8', mode: 0o600 });
        const yPos = 190 + i * 72;
        toneFilters.push(
          `drawtext=fontfile='${fontEsc}':textfile='${escapeDrawtextPath(lineFile)}':expansion=none:fontcolor=white@0.98:fontsize=46:box=1:boxcolor=black@0.64:boxborderw=14:x=(w-text_w)/2:y=${yPos}`
        );
      }

      for (let i = 0; i < bottomLines.length; i += 1) {
        const lineFile = path.join(workDir, `overlay_bot_${i}.txt`);
        await fs.promises.writeFile(lineFile, bottomLines[i], { encoding: 'utf8', mode: 0o600 });
        const yPos = 1410 + i * 58;
        toneFilters.push(
          `drawtext=fontfile='${fontEsc}':textfile='${escapeDrawtextPath(lineFile)}':expansion=none:fontcolor=white@0.96:fontsize=34:box=1:boxcolor=black@0.64:boxborderw=12:x=(w-text_w)/2:y=${yPos}`
        );
      }
    }

    let filterComplex = filterStages.join(';');
    if (toneFilters.length > 0) {
      filterComplex += `;${currentLabel}${toneFilters.join(',')}[vout]`;
      currentLabel = '[vout]';
    }

    const args: string[] = ['-y', '-hide_banner', '-threads', '2'];
    if (startSec > 0) {
      args.push('-ss', startSec.toFixed(2));
    }
    args.push('-i', rawPath);
    if (clipDuration !== null) {
      args.push('-t', clipDuration.toFixed(2));
    }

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
      'veryfast',
      '-crf',
      '21',
      '-pix_fmt',
      'yuv420p',
      '-r',
      '30'
    );

    if (input.plan.muteAudio || !probe.hasAudio) {
      args.push('-an');
    } else {
      args.push(
        '-map',
        '0:a?',
        '-af',
        'loudnorm=I=-14:TP=-1.5:LRA=11',
        '-c:a',
        'aac',
        '-b:a',
        '128k',
        '-ar',
        '44100',
        '-ac',
        '2'
      );
    }

    args.push('-movflags', '+faststart', outPath);

    try {
      await execFileAsync(FFMPEG_BIN, args, { timeout: 120_000, maxBuffer: 4 * 1024 * 1024 });
    } catch (err) {
      const msg = err instanceof Error ? sanitizeProcessingError(err.message) : 'FFmpeg processing failed';
      throw new Error(`Could not render prepared video: ${msg}`);
    }

    const outProbe = await probeMediaDetailed(outPath);
    if (!outProbe.hasVideo || outProbe.fileSizeBytes <= 0) {
      throw new Error('Prepared output video failed verification.');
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
