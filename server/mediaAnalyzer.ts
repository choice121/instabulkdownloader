import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  MediaAnalysisReport,
  MediaQaReport,
  MediaStreamProbe,
  ProcessingCapabilities,
} from '../src/types/instagram';

const execFileAsync = promisify(execFile);
const require = createRequire(import.meta.url);

function findFirstExisting(candidates: Array<string | undefined | null>): string | null {
  for (const candidate of candidates) {
    if (!candidate) continue;
    try {
      if (fs.existsSync(candidate)) return candidate;
    } catch {
      // ignore invalid path
    }
  }
  return null;
}

function getBundledFfmpegPath(): string | null {
  try {
    const p = require('ffmpeg-static') as unknown;
    return typeof p === 'string' && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

function getBundledFfprobePath(): string | null {
  try {
    const mod = require('ffprobe-static') as { path?: string } | undefined;
    return mod?.path && fs.existsSync(mod.path) ? mod.path : null;
  } catch {
    return null;
  }
}

export const FFMPEG_BIN =
  findFirstExisting([
    process.env.FFMPEG_PATH,
    '/usr/bin/ffmpeg',
    '/usr/local/bin/ffmpeg',
    '/opt/homebrew/bin/ffmpeg',
    getBundledFfmpegPath(),
  ]) || 'ffmpeg';

export const FFPROBE_BIN =
  findFirstExisting([
    process.env.FFPROBE_PATH,
    '/usr/bin/ffprobe',
    '/usr/local/bin/ffprobe',
    '/opt/homebrew/bin/ffprobe',
    getBundledFfprobePath(),
  ]) || 'ffprobe';

export const OVERLAY_FONT_PRIMARY_FILE =
  findFirstExisting([
    process.env.OVERLAY_FONT_PATH,
    path.resolve(process.cwd(), 'assets', 'fonts', 'Poppins-ExtraBold.ttf'),
    path.resolve(process.cwd(), 'assets', 'fonts', 'Poppins-Bold.ttf'),
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  ]) || '';

export const OVERLAY_FONT_SECONDARY_FILE =
  findFirstExisting([
    process.env.OVERLAY_FONT_SECONDARY_PATH,
    path.resolve(process.cwd(), 'assets', 'fonts', 'Poppins-Bold.ttf'),
    path.resolve(process.cwd(), 'assets', 'fonts', 'Poppins-ExtraBold.ttf'),
    OVERLAY_FONT_PRIMARY_FILE,
  ]) || OVERLAY_FONT_PRIMARY_FILE;

export const OVERLAY_FONT_FILE = OVERLAY_FONT_PRIMARY_FILE;

function createAbortError(msg = 'Media analysis cancelled'): Error {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

function parseExactFrameRate(raw?: string): { fps: number; num: number; den: number } {
  if (!raw || raw === '0/0') return { fps: 0, num: 0, den: 1 };
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && num > 0 && den > 0) {
      const val = num / den;
      if (val > 0.5 && val <= 240) {
        return { fps: Number(val.toFixed(3)), num, den };
      }
    }
  } else {
    const val = Number(raw);
    if (Number.isFinite(val) && val > 0.5 && val <= 240) {
      return { fps: Number(val.toFixed(3)), num: Math.round(val * 1000), den: 1000 };
    }
  }
  return { fps: 0, num: 0, den: 1 };
}

function runFfmpegStderr(
  args: string[],
  signal?: AbortSignal,
  timeoutMs = 25_000,
  maxBytes = 256_000
): Promise<{ code: number | null; stderr: string }> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    let truncated = false;
    let settled = false;

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      cb();
    };

    const killProc = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
    };

    const timer = setTimeout(() => {
      killProc();
      finish(() => resolve({ code: -1, stderr }));
    }, timeoutMs);

    const onAbort = () => {
      killProc();
      finish(() => reject(createAbortError()));
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    proc.stderr?.on('data', (chunk: Buffer) => {
      if (truncated) return;
      const text = chunk.toString('utf8');
      if (stderr.length + text.length > maxBytes) {
        stderr += text.slice(0, Math.max(0, maxBytes - stderr.length));
        truncated = true;
      } else {
        stderr += text;
      }
    });

    proc.on('error', (err) => finish(() => reject(err)));
    proc.on('close', (code) => finish(() => resolve({ code, stderr })));
  });
}

export function sanitizeProcessingError(message: string): string {
  return String(message || 'Processing failed')
    .replace(/\/tmp\/[^\s'"]+/g, '[temp-file]')
    .replace(/mba[-_](?:proc|in|out|sub|txt|yt|get)[-_][a-zA-Z0-9._-]+/g, '[temp-file]')
    .slice(0, 320);
}

export async function probeMediaDetailed(
  inputPath: string,
  signal?: AbortSignal
): Promise<MediaStreamProbe> {
  if (signal?.aborted) throw createAbortError();
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(inputPath);
  } catch {
    throw new Error('Input media file does not exist or cannot be read.');
  }
  if (stat.size <= 0) {
    throw new Error('Input media file is empty (0 bytes).');
  }

  let stdout = '';
  try {
    const res = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'error', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
      { timeout: 12_000, maxBuffer: 4 * 1024 * 1024, signal }
    );
    stdout = res.stdout;
  } catch (err) {
    if (signal?.aborted) throw createAbortError();
    const detail = err instanceof Error ? sanitizeProcessingError(err.message) : 'probe failed';
    throw new Error(`Unable to inspect media container: ${detail}`);
  }

  let parsed: {
    format?: { format_name?: string; duration?: string; bit_rate?: string; size?: string };
    streams?: Array<{
      codec_type?: string;
      codec_name?: string;
      pix_fmt?: string;
      color_space?: string;
      color_primaries?: string;
      color_transfer?: string;
      width?: number;
      height?: number;
      avg_frame_rate?: string;
      r_frame_rate?: string;
      nb_frames?: string;
      duration?: string;
      sample_rate?: string;
      channels?: number;
      tags?: { rotate?: string };
      side_data_list?: Array<{ rotation?: number }>;
    }>;
  };
  try {
    parsed = JSON.parse(stdout);
  } catch {
    throw new Error('Media probe returned invalid JSON metadata.');
  }

  const streams = parsed.streams || [];
  const vStream = streams.find((s) => s.codec_type === 'video');
  const aStream = streams.find((s) => s.codec_type === 'audio');

  const avgFps = parseExactFrameRate(vStream?.avg_frame_rate);
  const rawFps = parseExactFrameRate(vStream?.r_frame_rate);
  const chosenFps = avgFps.fps > 0 ? avgFps : rawFps;

  const durationSec = Number(parsed.format?.duration || vStream?.duration || aStream?.duration || 0) || 0;
  const nbFrames = Number(vStream?.nb_frames || 0);
  const frameCount =
    Number.isFinite(nbFrames) && nbFrames > 0
      ? Math.round(nbFrames)
      : vStream && chosenFps.fps > 0 && durationSec > 0
        ? Math.round(durationSec * chosenFps.fps)
        : 0;

  let rotation = 0;
  if (vStream?.tags?.rotate) {
    rotation = Number(vStream.tags.rotate) || 0;
  } else if (Array.isArray(vStream?.side_data_list)) {
    const dm = vStream.side_data_list.find((d) => typeof d.rotation === 'number');
    if (dm && typeof dm.rotation === 'number') rotation = dm.rotation;
  }

  return {
    hasVideo: Boolean(vStream),
    hasAudio: Boolean(aStream),
    formatName: String(parsed.format?.format_name || ''),
    fileSizeBytes: stat.size,
    durationSec: Number(durationSec.toFixed(3)),
    bitRate: Number(parsed.format?.bit_rate || 0) || 0,
    videoCodec: String(vStream?.codec_name || ''),
    pixFmt: String(vStream?.pix_fmt || ''),
    colorSpace: String(vStream?.color_space || ''),
    colorPrimaries: String(vStream?.color_primaries || ''),
    colorTransfer: String(vStream?.color_transfer || ''),
    width: Number(vStream?.width || 0) || 0,
    height: Number(vStream?.height || 0) || 0,
    fps: chosenFps.fps,
    fpsNum: chosenFps.num,
    fpsDen: chosenFps.den,
    frameCount,
    rotation,
    audioCodec: String(aStream?.codec_name || ''),
    sampleRate: Number(aStream?.sample_rate || 0) || 0,
    channels: Number(aStream?.channels || 0) || 0,
  };
}

let cachedCapabilities: Omit<ProcessingCapabilities, 'pool'> | null = null;

export async function getProcessingCapabilities(
  pool: ProcessingCapabilities['pool']
): Promise<ProcessingCapabilities> {
  if (cachedCapabilities) {
    return { ...cachedCapabilities, pool };
  }

  let ffmpegAvailable = false;
  let ffmpegVersion = '';
  let ffprobeAvailable = false;
  let encodersOut = '';
  let filtersOut = '';

  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { timeout: 3000 });
    const first = stdout.split(/\r?\n/)[0] || '';
    const match = first.match(/ffmpeg version\s+([^\s]+)/i);
    ffmpegAvailable = true;
    ffmpegVersion = match?.[1] || '4.x';
  } catch {
    ffmpegAvailable = false;
  }

  try {
    await execFileAsync(FFPROBE_BIN, ['-version'], { timeout: 3000 });
    ffprobeAvailable = true;
  } catch {
    ffprobeAvailable = false;
  }

  if (ffmpegAvailable) {
    try {
      const [encRes, fltRes] = await Promise.all([
        execFileAsync(FFMPEG_BIN, ['-hide_banner', '-encoders'], { timeout: 4000, maxBuffer: 2 * 1024 * 1024 }),
        execFileAsync(FFMPEG_BIN, ['-hide_banner', '-filters'], { timeout: 4000, maxBuffer: 2 * 1024 * 1024 }),
      ]);
      encodersOut = encRes.stdout;
      filtersOut = fltRes.stdout;
    } catch {
      // ignore probe issues
    }
  }

  const hasEnc = (name: string) => new RegExp(`\\s${name}\\s`).test(encodersOut);
  const hasFlt = (name: string) => new RegExp(`\\s${name}\\s`).test(filtersOut);
  const hwAccelAvailable = fs.existsSync('/dev/dri');

  cachedCapabilities = {
    ffmpegAvailable,
    ffmpegVersion,
    ffprobeAvailable,
    encoders: {
      libx264: hasEnc('libx264'),
      libx265: hasEnc('libx265'),
      libvpxVp9: hasEnc('libvpx-vp9'),
      aac: hasEnc('aac'),
      libmp3lame: hasEnc('libmp3lame'),
      libopus: hasEnc('libopus'),
    },
    filters: {
      cas: hasFlt('cas'),
      hqdn3d: hasFlt('hqdn3d'),
      nlmeans: hasFlt('nlmeans'),
      deshake: hasFlt('deshake'),
      loudnorm: hasFlt('loudnorm'),
      dynaudnorm: hasFlt('dynaudnorm'),
      alimiter: hasFlt('alimiter'),
      anlmdn: hasFlt('anlmdn'),
      xfade: hasFlt('xfade'),
      acrossfade: hasFlt('acrossfade'),
      drawtext: hasFlt('drawtext'),
      subtitles: hasFlt('subtitles'),
      ssim: hasFlt('ssim'),
      psnr: hasFlt('psnr'),
      ebur128: hasFlt('ebur128'),
      blackdetect: hasFlt('blackdetect'),
      freezedetect: hasFlt('freezedetect'),
      signalstats: hasFlt('signalstats'),
    },
    hwAccelAvailable,
    vmafAvailable: hasFlt('libvmaf'),
    openCvAvailable: false,
  };

  return { ...cachedCapabilities, pool };
}

function parseSignalStats(stderr: string): {
  meanLuma: number | null;
  lumaMin: number | null;
  lumaMax: number | null;
  satAvg: number | null;
  estimatedNoise: number | null;
  blackBarCrop: string | null;
} {
  const yAvgs: number[] = [];
  const yLows: number[] = [];
  const yHighs: number[] = [];
  const satAvgs: number[] = [];
  const yDifs: number[] = [];

  const yAvgRe = /lavfi\.signalstats\.YAVG=([0-9.]+)/g;
  const yLowRe = /lavfi\.signalstats\.YLOW=([0-9.]+)/g;
  const yHighRe = /lavfi\.signalstats\.YHIGH=([0-9.]+)/g;
  const satRe = /lavfi\.signalstats\.SATAVG=([0-9.]+)/g;
  const yDifRe = /lavfi\.signalstats\.YDIF=([0-9.]+)/g;

  let m: RegExpExecArray | null;
  while ((m = yAvgRe.exec(stderr)) !== null) yAvgs.push(Number(m[1]));
  while ((m = yLowRe.exec(stderr)) !== null) yLows.push(Number(m[1]));
  while ((m = yHighRe.exec(stderr)) !== null) yHighs.push(Number(m[1]));
  while ((m = satRe.exec(stderr)) !== null) satAvgs.push(Number(m[1]));
  while ((m = yDifRe.exec(stderr)) !== null) yDifs.push(Number(m[1]));

  const avg = (arr: number[]) =>
    arr.length > 0 ? Number((arr.reduce((a, b) => a + b, 0) / arr.length).toFixed(2)) : null;

  const cropMatches = Array.from(stderr.matchAll(/crop=(\d+:\d+:\d+:\d+)/g));
  const lastCrop = cropMatches.length > 0 ? cropMatches[cropMatches.length - 1][1] : null;

  return {
    meanLuma: avg(yAvgs),
    lumaMin: avg(yLows),
    lumaMax: avg(yHighs),
    satAvg: avg(satAvgs),
    estimatedNoise: avg(yDifs),
    blackBarCrop: lastCrop,
  };
}

function parseLoudnormJson(stderr: string): {
  integratedLufs: number | null;
  lra: number | null;
  truePeakDb: number | null;
  loudnessThresh: number | null;
} {
  const match = stderr.match(/\{\s*"input_i"\s*:[\s\S]*?\}/);
  if (!match) {
    return { integratedLufs: null, lra: null, truePeakDb: null, loudnessThresh: null };
  }
  try {
    const parsed = JSON.parse(match[0]) as {
      input_i?: string;
      input_lra?: string;
      input_tp?: string;
      input_thresh?: string;
    };
    const numOrNull = (s?: string) => {
      const n = Number(s);
      return Number.isFinite(n) && n > -90 ? Number(n.toFixed(2)) : null;
    };
    return {
      integratedLufs: numOrNull(parsed.input_i),
      lra: numOrNull(parsed.input_lra),
      truePeakDb: numOrNull(parsed.input_tp),
      loudnessThresh: numOrNull(parsed.input_thresh),
    };
  } catch {
    return { integratedLufs: null, lra: null, truePeakDb: null, loudnessThresh: null };
  }
}

function parseVolumeDetect(stderr: string): { meanVolumeDb: number | null; maxVolumeDb: number | null } {
  const meanMatch = stderr.match(/mean_volume:\s*(-?[0-9.]+)\s*dB/i);
  const maxMatch = stderr.match(/max_volume:\s*(-?[0-9.]+)\s*dB/i);
  return {
    meanVolumeDb: meanMatch ? Number(meanMatch[1]) : null,
    maxVolumeDb: maxMatch ? Number(maxMatch[1]) : null,
  };
}

export async function analyzeAudioLoudness(
  inputPath: string,
  sampleSeconds: number,
  signal?: AbortSignal
): Promise<{
  integratedLufs: number | null;
  lra: number | null;
  truePeakDb: number | null;
  loudnessThresh: number | null;
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  clippingDetected: boolean;
}> {
  const args = ['-hide_banner', '-threads', '2', '-i', inputPath];
  if (sampleSeconds > 0) {
    args.push('-t', String(sampleSeconds));
  }
  args.push(
    '-vn',
    '-af',
    'loudnorm=I=-14:TP=-1.5:LRA=11:print_format=json,volumedetect',
    '-f',
    'null',
    '-'
  );

  const { stderr } = await runFfmpegStderr(args, signal, 25_000, 128_000);
  const ln = parseLoudnormJson(stderr);
  const vd = parseVolumeDetect(stderr);

  const clippingDetected =
    (ln.truePeakDb !== null && ln.truePeakDb >= -0.2) ||
    (vd.maxVolumeDb !== null && vd.maxVolumeDb >= -0.05);

  return {
    ...ln,
    ...vd,
    clippingDetected,
  };
}

export async function detectSceneBoundaries(
  inputPath: string,
  durationSec: number,
  threshold = 0.28,
  signal?: AbortSignal
): Promise<number[]> {
  if (durationSec < 3.5) return [];
  const safeThreshold = Math.max(0.15, Math.min(0.6, threshold));
  const { stderr } = await runFfmpegStderr(
    [
      '-hide_banner',
      '-threads',
      '2',
      '-i',
      inputPath,
      '-vf',
      `select='gt(scene,${safeThreshold.toFixed(2)})',showinfo`,
      '-an',
      '-f',
      'null',
      '-',
    ],
    signal,
    20_000,
    180_000
  );

  const cuts: number[] = [];
  const ptsRe = /pts_time:(\d+(?:\.\d+)?)/g;
  let m: RegExpExecArray | null;
  while ((m = ptsRe.exec(stderr)) !== null) {
    const ts = Number(m[1]);
    if (Number.isFinite(ts) && ts >= 1.2 && ts <= durationSec - 1.2) {
      if (cuts.length === 0 || ts - cuts[cuts.length - 1] >= 1.5) {
        cuts.push(Number(ts.toFixed(2)));
      }
    }
  }
  return cuts.slice(0, 12);
}

export async function analyzeMedia(
  inputPath: string,
  signal?: AbortSignal,
  options: { detectScenes?: boolean; sceneThreshold?: number; sampleSeconds?: number; skipAudioAnalysis?: boolean } = {}
): Promise<MediaAnalysisReport> {
  const started = Date.now();
  const probe = await probeMediaDetailed(inputPath, signal);
  const sampleSec = Math.max(5, Math.min(30, options.sampleSeconds ?? 15));

  let signalStats = {
    meanLuma: null as number | null,
    lumaMin: null as number | null,
    lumaMax: null as number | null,
    satAvg: null as number | null,
    estimatedNoise: null as number | null,
    blackBarCrop: null as string | null,
  };

  if (probe.hasVideo && probe.width > 0 && probe.height > 0) {
    // Sample up to ~30 frames evenly across the first `sampleSec` seconds for fast, accurate metrics
    const vf =
      probe.durationSec > 0
        ? `fps=2,scale=min(320\\,iw):-2,signalstats,metadata=print,cropdetect=limit=24:round=2:reset=0`
        : `scale=min(320\\,iw):-2,signalstats,metadata=print`;
    const args = ['-hide_banner', '-threads', '2', '-i', inputPath];
    if (probe.durationSec > 0) {
      args.push('-t', String(Math.min(sampleSec, probe.durationSec)));
    }
    args.push('-vf', vf, '-an', '-f', 'null', '-');
    const { stderr } = await runFfmpegStderr(args, signal, 20_000, 300_000);
    signalStats = parseSignalStats(stderr);

    // Ignore trivial cropdetect matches that cover >=96% of frame area
    if (signalStats.blackBarCrop) {
      const [cw, ch] = signalStats.blackBarCrop.split(':').map(Number);
      if (cw > 0 && ch > 0) {
        const areaRatio = (cw * ch) / Math.max(1, probe.width * probe.height);
        if (areaRatio >= 0.94 || areaRatio < 0.35) {
          signalStats.blackBarCrop = null;
        }
      } else {
        signalStats.blackBarCrop = null;
      }
    }
  }

  let audioStats = {
    integratedLufs: null as number | null,
    lra: null as number | null,
    truePeakDb: null as number | null,
    loudnessThresh: null as number | null,
    meanVolumeDb: null as number | null,
    maxVolumeDb: null as number | null,
    clippingDetected: false,
  };

  if (probe.hasAudio && !options.skipAudioAnalysis) {
    audioStats = await analyzeAudioLoudness(
      inputPath,
      probe.durationSec > 90 ? 60 : 0,
      signal
    );
  }

  const sceneBoundariesSec =
    options.detectScenes && probe.hasVideo && probe.durationSec >= 4
      ? await detectSceneBoundaries(inputPath, probe.durationSec, options.sceneThreshold ?? 0.28, signal)
      : [];

  // Intelligent adaptive decisions (avoid touching already-good footage)
  const recommendations: string[] = [];
  let isWellExposed = true;
  let needsExposureCorrection: 'none' | 'lift' | 'pullback' = 'none';

  if (signalStats.meanLuma !== null) {
    if (signalStats.meanLuma < 62 && (signalStats.lumaMax === null || signalStats.lumaMax < 210)) {
      isWellExposed = false;
      needsExposureCorrection = 'lift';
      recommendations.push(
        `Source appears under-exposed (mean luma ${signalStats.meanLuma.toFixed(0)}/255); gentle exposure lift recommended.`
      );
    } else if (signalStats.meanLuma > 192 && (signalStats.lumaMin === null || signalStats.lumaMin > 45)) {
      isWellExposed = false;
      needsExposureCorrection = 'pullback';
      recommendations.push(
        `Source appears over-exposed (mean luma ${signalStats.meanLuma.toFixed(0)}/255); gentle highlight pullback recommended.`
      );
    } else {
      recommendations.push(
        `Exposure looks balanced (mean luma ${signalStats.meanLuma.toFixed(0)}/255); no exposure change needed.`
      );
    }
  }

  // Note: YDIF mixes motion + noise; only flag high values with low saturation or low resolution/bitrate
  const bitsPerPixelPerFrame =
    probe.width > 0 && probe.height > 0 && probe.fps > 0 && probe.bitRate > 0
      ? probe.bitRate / (probe.width * probe.height * probe.fps)
      : 0;
  const needsDenoise = Boolean(
    probe.hasVideo &&
      ((signalStats.estimatedNoise !== null && signalStats.estimatedNoise > 18 && bitsPerPixelPerFrame < 0.08) ||
        (bitsPerPixelPerFrame > 0 && bitsPerPixelPerFrame < 0.045))
  );
  if (needsDenoise) {
    recommendations.push('Compression noise or low bitrate detected; light temporal denoise (hqdn3d) recommended.');
  }

  const needsSharpen = Boolean(
    probe.hasVideo && !needsDenoise && probe.width >= 640 && probe.height >= 480 && bitsPerPixelPerFrame >= 0.05 && bitsPerPixelPerFrame < 0.14
  );
  if (needsSharpen) {
    recommendations.push('Moderate bitrate footage; light Contrast Adaptive Sharpening (CAS) can improve crispness.');
  }

  const needsLoudnessNorm = Boolean(
    probe.hasAudio &&
      (audioStats.clippingDetected ||
        (audioStats.integratedLufs !== null && Math.abs(audioStats.integratedLufs - -14) > 1.5) ||
        (audioStats.truePeakDb !== null && audioStats.truePeakDb > -1.0))
  );
  if (probe.hasAudio) {
    if (audioStats.clippingDetected) {
      recommendations.push(
        `Audio clipping risk detected (true peak ${audioStats.truePeakDb ?? audioStats.maxVolumeDb ?? 0} dB); normalize & limit to -1.5 dBTP.`
      );
    } else if (needsLoudnessNorm && audioStats.integratedLufs !== null) {
      recommendations.push(
        `Audio loudness is ${audioStats.integratedLufs} LUFS (target -14 LUFS); two-pass EBU R128 normalization recommended.`
      );
    } else if (audioStats.integratedLufs !== null) {
      recommendations.push(
        `Audio loudness is already near target (${audioStats.integratedLufs} LUFS); lossless audio copy preferred.`
      );
    }
  }

  if (signalStats.blackBarCrop) {
    recommendations.push(`Letterbox/pillarbox bars detected (active region ${signalStats.blackBarCrop}).`);
  }

  if (probe.hasVideo && probe.videoCodec === 'h264' && probe.pixFmt === 'yuv420p' && isWellExposed && !needsDenoise) {
    recommendations.push('Source H.264/yuv420p video is already clean and broadcast-compatible; lossless copy possible when no visual edit is requested.');
  }

  return {
    probe,
    ...signalStats,
    isWellExposed,
    needsExposureCorrection,
    needsDenoise,
    needsSharpen,
    ...audioStats,
    needsLoudnessNorm,
    sceneBoundariesSec,
    recommendations,
    analyzedMs: Date.now() - started,
  };
}

export async function validateProcessedOutput(
  sourcePath: string,
  outputPath: string,
  context: {
    sourceProbe?: MediaStreamProbe;
    expectedTargetDims?: { w: number; h: number } | null;
    expectAudio: boolean;
    effectiveProfile: string;
    codecUsed: string;
    operationsApplied: string[];
    operationsSkipped: string[];
    processingMs: number;
    allowSsimPsnr?: boolean;
  },
  signal?: AbortSignal
): Promise<MediaQaReport> {
  const warnings: string[] = [];
  const errors: string[] = [];

  const source = context.sourceProbe || (await probeMediaDetailed(sourcePath, signal));
  let output: MediaStreamProbe;
  try {
    output = await probeMediaDetailed(outputPath, signal);
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Output file unreadable';
    errors.push(msg);
    return {
      passed: false,
      warnings,
      errors,
      source,
      output: {
        ...source,
        fileSizeBytes: 0,
        durationSec: 0,
        width: 0,
        height: 0,
        frameCount: 0,
      },
      durationDeltaSec: -source.durationSec,
      frameCountDelta: source.frameCount > 0 ? -source.frameCount : null,
      resolutionMatch: false,
      fpsDelta: -source.fps,
      ssim: null,
      psnrDb: null,
      vmafAvailable: false,
      blackFramesCount: 0,
      frozenFramesCount: 0,
      outputIntegratedLufs: null,
      outputTruePeakDb: null,
      audioClippingDetected: false,
      audioSyncOk: false,
      audioVideoDriftSec: null,
      fileSizeBytes: 0,
      sizeDeltaPct: -100,
      effectiveProfile: context.effectiveProfile,
      codecUsed: context.codecUsed,
      operationsApplied: context.operationsApplied,
      operationsSkipped: context.operationsSkipped,
      processingMs: context.processingMs,
    };
  }

  if (source.hasVideo && !output.hasVideo) {
    errors.push('Output is missing the video stream.');
  }
  if (context.expectAudio && source.hasAudio && !output.hasAudio) {
    errors.push('Output is missing the expected audio stream.');
  }
  if (output.fileSizeBytes === 0) {
    errors.push('Output file is empty.');
  }

  const expectedW = context.expectedTargetDims?.w ?? source.width;
  const expectedH = context.expectedTargetDims?.h ?? source.height;
  const resolutionMatch =
    !source.hasVideo ||
    (Math.abs(output.width - expectedW) <= 2 && Math.abs(output.height - expectedH) <= 2);

  if (!resolutionMatch) {
    warnings.push(
      `Output resolution (${output.width}x${output.height}) differs from expected (${expectedW}x${expectedH}).`
    );
  }

  const durationDeltaSec = Number((output.durationSec - source.durationSec).toFixed(3));
  const fpsDelta = Number((output.fps - source.fps).toFixed(3));
  const frameCountDelta =
    source.frameCount > 0 && output.frameCount > 0 ? output.frameCount - source.frameCount : null;

  if (source.durationSec > 0 && Math.abs(durationDeltaSec) > Math.max(1.0, source.durationSec * 0.08)) {
    warnings.push(
      `Duration changed by ${durationDeltaSec > 0 ? '+' : ''}${durationDeltaSec}s (source ${source.durationSec}s -> output ${output.durationSec}s).`
    );
  }
  if (Math.abs(fpsDelta) > 1.5 && source.fps > 0 && output.fps > 0) {
    warnings.push(`Frame rate shifted from ${source.fps} fps to ${output.fps} fps.`);
  }

  let blackFramesCount = 0;
  let frozenFramesCount = 0;
  if (output.hasVideo) {
    const checkSec = Math.min(20, Math.max(1, output.durationSec || 10));
    const { stderr } = await runFfmpegStderr(
      [
        '-hide_banner',
        '-threads',
        '2',
        '-i',
        outputPath,
        '-t',
        String(checkSec),
        '-vf',
        'blackdetect=d=0.4:pix_th=0.06,freezedetect=n=-60dB:d=2.0',
        '-an',
        '-f',
        'null',
        '-',
      ],
      signal,
      15_000,
      128_000
    );
    blackFramesCount = (stderr.match(/black_start:/g) || []).length;
    frozenFramesCount = (stderr.match(/freeze_start:/g) || []).length;
    if (blackFramesCount > 0) {
      warnings.push(`Detected ${blackFramesCount} black segment(s) in output preview.`);
    }
    if (frozenFramesCount > 0) {
      warnings.push(`Detected ${frozenFramesCount} potentially frozen segment(s) in output preview.`);
    }
  }

  let outputIntegratedLufs: number | null = null;
  let outputTruePeakDb: number | null = null;
  let audioClippingDetected = false;
  if (output.hasAudio) {
    const aStats = await analyzeAudioLoudness(
      outputPath,
      output.durationSec > 60 ? 30 : 0,
      signal
    );
    outputIntegratedLufs = aStats.integratedLufs;
    outputTruePeakDb = aStats.truePeakDb;
    audioClippingDetected = aStats.clippingDetected;
    if (audioClippingDetected) {
      warnings.push(
        `Output audio approaches clipping (true peak ${aStats.truePeakDb ?? aStats.maxVolumeDb ?? 0} dB).`
      );
    }
  }

  // Audio/video stream duration drift check via ffprobe
  let audioVideoDriftSec: number | null = null;
  let audioSyncOk = true;
  if (output.hasVideo && output.hasAudio) {
    try {
      const { stdout } = await execFileAsync(
        FFPROBE_BIN,
        ['-v', 'error', '-print_format', 'json', '-show_entries', 'stream=codec_type,duration', outputPath],
        { timeout: 8000, signal }
      );
      const parsed = JSON.parse(stdout) as { streams?: Array<{ codec_type?: string; duration?: string }> };
      const vd = Number(parsed.streams?.find((s) => s.codec_type === 'video')?.duration || 0);
      const ad = Number(parsed.streams?.find((s) => s.codec_type === 'audio')?.duration || 0);
      if (vd > 0 && ad > 0) {
        audioVideoDriftSec = Number(Math.abs(vd - ad).toFixed(3));
        audioSyncOk = audioVideoDriftSec <= 0.35;
        if (!audioSyncOk) {
          warnings.push(`Audio/video duration drift is ${audioVideoDriftSec}s.`);
        }
      }
    } catch {
      // ignore drift check error
    }
  }

  // Perceptual quality check (SSIM & PSNR) when geometry & timing match closely
  let ssim: number | null = null;
  let psnrDb: number | null = null;
  const comparable =
    context.allowSsimPsnr !== false &&
    source.hasVideo &&
    output.hasVideo &&
    source.width === output.width &&
    source.height === output.height &&
    Math.abs(durationDeltaSec) <= 0.6;

  if (comparable) {
    const compareSec = Math.min(12, Math.max(1, source.durationSec || 10));
    const { stderr } = await runFfmpegStderr(
      [
        '-hide_banner',
        '-threads',
        '2',
        '-t',
        String(compareSec),
        '-i',
        sourcePath,
        '-t',
        String(compareSec),
        '-i',
        outputPath,
        '-lavfi',
        '[0:v]setpts=PTS-STARTPTS,split=2[r1][r2];[1:v]setpts=PTS-STARTPTS,split=2[d1][d2];[d1][r1]ssim;[d2][r2]psnr',
        '-f',
        'null',
        '-',
      ],
      signal,
      20_000,
      128_000
    );
    const ssimMatch = stderr.match(/All:([0-9.]+)/);
    const psnrMatch = stderr.match(/average:([0-9.]+|inf)/i);
    if (ssimMatch) ssim = Number(Number(ssimMatch[1]).toFixed(4));
    if (psnrMatch) {
      psnrDb = psnrMatch[1].toLowerCase() === 'inf' ? 99 : Number(Number(psnrMatch[1]).toFixed(2));
    }
    if (ssim !== null && ssim < 0.85) {
      warnings.push(`Lower visual similarity vs source (SSIM ${ssim}). Check visual enhancements or CRF.`);
    }
  }

  const sizeDeltaPct =
    source.fileSizeBytes > 0
      ? Number((((output.fileSizeBytes - source.fileSizeBytes) / source.fileSizeBytes) * 100).toFixed(1))
      : 0;

  return {
    passed: errors.length === 0,
    warnings,
    errors,
    source,
    output,
    durationDeltaSec,
    frameCountDelta,
    resolutionMatch,
    fpsDelta,
    ssim,
    psnrDb,
    vmafAvailable: false,
    blackFramesCount,
    frozenFramesCount,
    outputIntegratedLufs,
    outputTruePeakDb,
    audioClippingDetected,
    audioSyncOk,
    audioVideoDriftSec,
    fileSizeBytes: output.fileSizeBytes,
    sizeDeltaPct,
    effectiveProfile: context.effectiveProfile,
    codecUsed: context.codecUsed,
    operationsApplied: context.operationsApplied,
    operationsSkipped: context.operationsSkipped,
    processingMs: context.processingMs,
  };
}
