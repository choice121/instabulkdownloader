import { spawn } from 'node:child_process';
import type { VideoSafetyReport } from '../src/types/instagram';
import { FFMPEG_BIN, probeMediaDetailed } from './mediaAnalyzer';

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

  // 2. Check early exterior scene transitions & deterministic realtor signature signals
  const earlyScenes = Array.from(headScanStderr.matchAll(/pts_time:([0-9.]+)/g))
    .map((m) => Number(m[1]))
    .filter((ts) => Number.isFinite(ts) && ts >= 1.5 && ts <= 5.4);

  const caption = String(input.sourceCaption || '');
  const hasLowerThirdRealtorBanner =
    /02362184|559-917-0085|downtown\s+realty|listing\s+courtesy|erik\s+vazquez|dre\s*#?/i.test(caption);
  const hasTopPinRealtorCaption =
    /therealtyinfluence|realty\s+influence|now\s+selling|price\s+range\s+in\s+the\s+community|zoned\s+for\s+\w+\s+isd|buda,\s*texas|manor,\s*texas|leander,\s*texas|round\s+rock,\s*texas|del\s+valle,\s*texas|pflugerville|frisco,\s*texas|mckinney,\s*texas|prosper,\s*texas|forney,\s*texas|melissa,\s*texas|celina,\s*texas/i.test(caption);
  const captionHasRealtorSignature = Boolean(hasLowerThirdRealtorBanner || hasTopPinRealtorCaption);

  let quarantined = false;
  let visionBlockedReason: string | null = null;

  // Only arm the opening lower-third shield when an actual lower-third realtor banner or outro card is detected;
  // avoid blindly masking clean walkthroughs or top-pin TX clips.
  const openingTextRisk = Boolean(hasLowerThirdRealtorBanner || hasTopPinRealtorCaption || outroDetected);

  let headCutSec: number | null = null;
  let coverOpeningLowerThird = false;

  const usableEnd = outroCutSec ?? dur;
  if (openingTextRisk) {
    if (hasLowerThirdRealtorBanner) {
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
        notes.push('Armed opaque lower-third intro shield on first 6.5s.');
      }
    } else if (hasTopPinRealtorCaption && usableEnd >= 24) {
      headCutSec = 5.6;
      notes.push('Cleanly trimmed first 5.6s past opening city pin (no black cover box needed).');
    } else if (outroDetected && earlyScenes[0] && usableEnd - earlyScenes[0] >= 20 && earlyScenes[0] <= 3.6) {
      // Advance past brief curb/address card cleanly when an ending realtor card was detected
      headCutSec = Number((earlyScenes[0] + 0.12).toFixed(2));
      notes.push(`Advanced past opening curb shot (${headCutSec}s) without darkening lower third.`);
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
  if (input.hasAudio && captionHasRealtorSignature) {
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
    visionScanned: false,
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
