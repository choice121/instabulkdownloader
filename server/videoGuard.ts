import { GoogleGenAI } from '@google/genai';
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { promisify } from 'node:util';
import type { VideoSafetyReport } from '../src/types/instagram';
import { FFMPEG_BIN, probeMediaDetailed } from './mediaAnalyzer';

const execFileAsync = promisify(execFile);

function runFfmpegStderrSafe(args: string[], timeoutMs = 20_000): Promise<string> {
  return new Promise((resolve) => {
    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let settled = false;
    const finish = () => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(stderr);
    };
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish();
    }, timeoutMs);
    proc.stderr?.on('data', (chunk: Buffer) => {
      if (stderr.length < 240_000) stderr += chunk.toString('utf8');
    });
    proc.on('error', finish);
    proc.on('close', finish);
  });
}

function getGeminiClient(): GoogleGenAI | null {
  const apiKey = (process.env.GEMINI_API_KEY || '').trim();
  if (!apiKey) return null;
  return new GoogleGenAI({
    apiKey,
    httpOptions: { headers: { 'User-Agent': 'aistudio-build' } },
  });
}

interface VisionSafetyVerdict {
  hasOutroBusinessCard: boolean;
  hasOpeningBurnedLocationOrPhone: boolean;
  hasPersistentMidVideoBranding: boolean;
  isNonTourTalkingHeadOrSlide: boolean;
  summary: string;
}

async function scanKeyframesWithGeminiVision(
  rawPath: string,
  durationSec: number,
  workDir: string,
  tailProbeSec: number
): Promise<VisionSafetyVerdict | null> {
  const ai = getGeminiClient();
  if (!ai) return null;

  try {
    const stamps = [
      Math.min(0.6, Math.max(0.1, durationSec * 0.05)),
      Math.min(2.2, Math.max(0.4, durationSec * 0.12)),
      durationSec * 0.48,
      Math.max(0.5, tailProbeSec),
    ];
    const framesB64: string[] = [];
    for (let i = 0; i < stamps.length; i += 1) {
      const jpgPath = path.join(workDir, `guard_kf_${i}.jpg`);
      await execFileAsync(
        FFMPEG_BIN,
        ['-y', '-hide_banner', '-ss', stamps[i].toFixed(2), '-i', rawPath, '-frames:v', '1', '-vf', 'scale=540:-2', '-q:v', '5', jpgPath],
        { timeout: 10_000 }
      ).catch(() => {});
      if (fs.existsSync(jpgPath)) {
        const buf = await fs.promises.readFile(jpgPath);
        framesB64.push(buf.toString('base64'));
      }
    }
    if (framesB64.length === 0) return null;

    const interaction = await ai.interactions.create({
      model: 'gemini-helium',
      store: false,
      input: [
        ...framesB64.map((data) => ({
          type: 'image' as const,
          mime_type: 'image/jpeg',
          data,
        })),
        {
          type: 'text' as const,
          text:
            'Inspect these 4 chronological frames from a real estate walkthrough video (0.6s, 2.2s, mid, end). ' +
            'Detect any burned-in realtor business cards, personal phone numbers (like 559-917-0085), agent names/DRE licenses, ' +
            'or California city overlays (Fresno, Visalia, Clovis, Sanger). Return structured JSON only.',
        },
      ],
      response_format: {
        type: 'text',
        mime_type: 'application/json',
        schema: {
          type: 'object',
          properties: {
            hasOutroBusinessCard: { type: 'boolean' },
            hasOpeningBurnedLocationOrPhone: { type: 'boolean' },
            hasPersistentMidVideoBranding: { type: 'boolean' },
            isNonTourTalkingHeadOrSlide: { type: 'boolean' },
            summary: { type: 'string' },
          },
          required: [
            'hasOutroBusinessCard',
            'hasOpeningBurnedLocationOrPhone',
            'hasPersistentMidVideoBranding',
            'isNonTourTalkingHeadOrSlide',
            'summary',
          ],
        },
      },
    });

    const txt = interaction.output_text?.trim();
    if (!txt) return null;
    return JSON.parse(txt) as VisionSafetyVerdict;
  } catch {
    return null;
  }
}

export async function inspectSourceVideoForSafety(input: {
  rawPath: string;
  durationSec: number;
  width: number;
  height: number;
  hasAudio: boolean;
  sourceCaption?: string;
  workDir: string;
}): Promise<{
  recommendedTrimStartSec: number | null;
  recommendedTrimEndSec: number | null;
  coverOpeningLowerThird: boolean;
  forceMuteAudio: boolean;
  safetyReport: VideoSafetyReport;
}> {
  const dur = Math.max(1, input.durationSec);
  const notes: string[] = [];

  // 1. Scan trailing window for black-canvas realtor business cards & frozen end slides
  const tailSpan = Math.min(11, Math.max(4, dur * 0.35));
  const tailStart = Math.max(0, dur - tailSpan);

  const [tailBlackStderr, tailFreezeStderr, headScanStderr] = await Promise.all([
    runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-ss',
      tailStart.toFixed(2),
      '-i',
      input.rawPath,
      '-vf',
      'crop=iw:max(16\\,round(ih*0.24)):0:0,blackdetect=d=0.35:pic_th=0.80:pix_th=0.10',
      '-an',
      '-f',
      'null',
      '-',
    ]),
    runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-ss',
      tailStart.toFixed(2),
      '-i',
      input.rawPath,
      '-vf',
      'freezedetect=n=-35dB:d=1.0',
      '-an',
      '-f',
      'null',
      '-',
    ]),
    runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-t',
      Math.min(6.2, dur * 0.5).toFixed(2),
      '-i',
      input.rawPath,
      '-vf',
      "select='gt(scene,0.24)',showinfo",
      '-an',
      '-f',
      'null',
      '-',
    ]),
  ]);

  const tailBlackStarts = Array.from(tailBlackStderr.matchAll(/black_start:([0-9.]+)/g))
    .map((m) => tailStart + Number(m[1]))
    .filter((ts) => Number.isFinite(ts) && ts >= Math.max(8, tailStart + 0.1) && ts <= dur - 0.6);

  const tailFreezeStarts = Array.from(tailFreezeStderr.matchAll(/freeze_start:\s*([0-9.]+)/g))
    .map((m) => tailStart + Number(m[1]))
    .filter((ts) => Number.isFinite(ts) && ts >= Math.max(8, dur - 7.5) && ts <= dur - 0.8);

  const outroCandidates = [...tailBlackStarts, ...tailFreezeStarts].sort((a, b) => a - b);
  const outroDetected = outroCandidates.length > 0;
  let outroCutSec: number | null = outroDetected
    ? Number(Math.max(8, outroCandidates[0] - 0.28).toFixed(2))
    : null;

  if (outroDetected && outroCutSec !== null) {
    notes.push(`Auto-trimmed trailing realtor/black outro at ${outroCutSec.toFixed(2)}s (was ${dur.toFixed(1)}s).`);
  }

  // 2. Check early exterior scene transitions & optional Gemini Vision keyframe audit
  const earlyScenes = Array.from(headScanStderr.matchAll(/pts_time:([0-9.]+)/g))
    .map((m) => Number(m[1]))
    .filter((ts) => Number.isFinite(ts) && ts >= 1.5 && ts <= 5.4);

  const caption = String(input.sourceCaption || '');
  const captionHasRealtorSignature =
    /02362184|559-917-0085|downtown\s+realty|listing\s+courtesy|erik\s+vazquez|dre\s*#?/i.test(caption);
  const captionHasFresnoGeo =
    /\bfresno\b|\bvisalia\b|\bclovis\b|\bsanger\b|\breedley\b|\bmadera\b|\btulare\b|\bhanford\b|\bbakersfield\b|\bmodesto\b|\bstockton\b|\bmerced\b|\bturlock\b|\bcentral\s+valley\b/i.test(
      caption
    );

  const tailProbeTs = outroCutSec ? Math.max(1, outroCutSec - 0.6) : Math.max(1, dur - 1.2);
  const vision = await scanKeyframesWithGeminiVision(input.rawPath, dur, input.workDir, tailProbeTs);

  let quarantined = false;
  let visionBlockedReason: string | null = null;
  if (vision?.hasPersistentMidVideoBranding) {
    quarantined = true;
    visionBlockedReason = `Persistent mid-video branding detected (${vision.summary || 'burned agent branding'})`;
    notes.push(visionBlockedReason);
  } else if (vision?.isNonTourTalkingHeadOrSlide) {
    quarantined = true;
    visionBlockedReason = `Non-walkthrough slide/talking-head clip blocked (${vision.summary || 'not a house tour'})`;
    notes.push(visionBlockedReason);
  }
  if (vision?.hasOutroBusinessCard && outroCutSec === null && dur > 18) {
    // Fallback safety trim if Vision sees an ending business card without pure black top margin
    outroCutSec = Number((dur - 3.6).toFixed(2));
    notes.push(`Vision safety trimmed ending business card (-3.6s -> ${outroCutSec}s).`);
  }

  const openingTextRisk = Boolean(
    vision?.hasOpeningBurnedLocationOrPhone || captionHasRealtorSignature || outroDetected || captionHasFresnoGeo
  );

  let headCutSec: number | null = null;
  let coverOpeningLowerThird = false;

  const usableEnd = outroCutSec ?? dur;
  if (openingTextRisk) {
    if (vision?.hasOpeningBurnedLocationOrPhone || captionHasRealtorSignature) {
      const cutTarget = earlyScenes.find((t) => t >= 1.8 && t <= 5.0);
      if (cutTarget && usableEnd - (cutTarget + 0.15) >= 16) {
        headCutSec = Number((cutTarget + 0.15).toFixed(2));
        notes.push(`Skipped opening stamped exterior clip cleanly at scene cut (${headCutSec}s).`);
      } else if (usableEnd >= 24) {
        headCutSec = 3.2;
        coverOpeningLowerThird = true;
        notes.push('Trimmed opening 3.2s + armed opaque lower-third intro shield.');
      } else {
        coverOpeningLowerThird = true;
        notes.push('Armed opaque lower-third intro shield on first 6s.');
      }
    } else if (outroDetected && earlyScenes[0] && usableEnd - earlyScenes[0] >= 20 && earlyScenes[0] <= 3.6) {
      // Gently advance past brief curb/address card when long interior tour remains
      headCutSec = Number((earlyScenes[0] + 0.12).toFixed(2));
      coverOpeningLowerThird = true;
      notes.push(`Advanced past opening curb shot (${headCutSec}s) + intro shield.`);
    } else {
      coverOpeningLowerThird = true;
    }
  }

  const finalSpan = usableEnd - (headCutSec ?? 0);
  if (finalSpan < 11.5) {
    quarantined = true;
    const msg = `Remaining clean walkthrough duration (${finalSpan.toFixed(1)}s) is under 11.5s minimum after safety trim.`;
    visionBlockedReason = visionBlockedReason || msg;
    notes.push(msg);
  }

  // Spoken voiceover risk guard on realtor clips likely mentioning "Fresno / for sale" aloud
  let speechDetected = false;
  let forceMuteAudio = false;
  if (input.hasAudio && (captionHasRealtorSignature || vision?.hasOpeningBurnedLocationOrPhone)) {
    const volStderr = await runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-t',
      Math.min(14, usableEnd).toFixed(2),
      '-i',
      input.rawPath,
      '-af',
      'highpass=f=280,lowpass=f=3000,silencedetect=n=-32dB:d=0.45',
      '-vn',
      '-f',
      'null',
      '-',
    ]);
    // Music tracks rarely produce frequent speech-band pauses/bursts like voiceovers
    const silencePauses = (volStderr.match(/silence_start:/g) || []).length;
    if (silencePauses >= 4) {
      speechDetected = true;
      forceMuteAudio = true;
      notes.push('Speech cadence detected on realtor clip — auto-muted audio so CA sale narration never plays.');
    }
  }

  const report: VideoSafetyReport = {
    outroDetected: Boolean(outroCutSec !== null),
    outroCutSec,
    headCutSec,
    openingTextRisk,
    coverOpeningLowerThird,
    speechDetected,
    audioAction: forceMuteAudio ? 'muted_speech_guard' : input.hasAudio ? 'remixed' : 'kept',
    visionScanned: Boolean(vision),
    visionBlockedReason,
    quarantined,
    notes,
    verifiedAt: Date.now(),
  };

  return {
    recommendedTrimStartSec: headCutSec,
    recommendedTrimEndSec: outroCutSec,
    coverOpeningLowerThird,
    forceMuteAudio,
    safetyReport: report,
  };
}

export async function verifyPreparedVideoSafety(outPath: string): Promise<{
  passed: boolean;
  reason?: string;
  durationSec: number;
  fileSizeBytes: number;
}> {
  const probe = await probeMediaDetailed(outPath);
  if (!probe.hasVideo || probe.fileSizeBytes <= 0) {
    return {
      passed: false,
      reason: 'Rendered MP4 missing valid video stream.',
      durationSec: probe.durationSec,
      fileSizeBytes: probe.fileSizeBytes,
    };
  }
  if (probe.durationSec < 11) {
    return {
      passed: false,
      reason: `Prepared clip too short (${probe.durationSec.toFixed(1)}s < 11s minimum).`,
      durationSec: probe.durationSec,
      fileSizeBytes: probe.fileSizeBytes,
    };
  }

  const tailCheckStart = Math.max(0, probe.durationSec - 1.8);
  const [tailBlack, tailFreeze] = await Promise.all([
    runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-ss',
      tailCheckStart.toFixed(2),
      '-i',
      outPath,
      '-vf',
      'crop=iw:max(16\\,round(ih*0.24)):0:0,blackdetect=d=0.4:pic_th=0.82:pix_th=0.10',
      '-an',
      '-f',
      'null',
      '-',
    ]),
    runFfmpegStderrSafe([
      '-hide_banner',
      '-threads',
      '2',
      '-ss',
      tailCheckStart.toFixed(2),
      '-i',
      outPath,
      '-vf',
      'freezedetect=n=-35dB:d=1.2',
      '-an',
      '-f',
      'null',
      '-',
    ]),
  ]);

  if (/black_start:/i.test(tailBlack) || /freeze_start:/i.test(tailFreeze)) {
    return {
      passed: false,
      reason: 'Post-render audit caught trailing black/frozen outro card still present — upload blocked.',
      durationSec: probe.durationSec,
      fileSizeBytes: probe.fileSizeBytes,
    };
  }

  return {
    passed: true,
    durationSec: probe.durationSec,
    fileSizeBytes: probe.fileSizeBytes,
  };
}
