import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import type {
  CtaStyle,
  MasteringAspectRatio,
  MasteringColorGrade,
  MasteringOptions,
} from '../src/types/instagram';

const execFileAsync = promisify(execFile);

const FFMPEG_BIN = '/usr/bin/ffmpeg';
const FFPROBE_BIN = '/usr/bin/ffprobe';
const OVERLAY_FONT_FILE = '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf';
const MAX_CONCURRENT_FFMPEG = 2;

let activeWorkers = 0;
const waitQueue: Array<{ resolve: () => void; reject: (err: Error) => void; signal?: AbortSignal }> = [];

function createAbortError(msg = 'Mastering cancelled'): Error {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

export function isMasteringRequired(mastering?: MasteringOptions): boolean {
  if (!mastering) return false;
  return (
    mastering.profile !== 'passthrough' ||
    Boolean(mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) ||
    Boolean(mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim()))
  );
}

export const STEALTH_REMASTER_DEFAULTS: MasteringOptions = {
  profile: 'property-tour',
  aspectRatio: 'original',
  framingMode: 'blur-pad',
  colorGrade: 'none',
  normalizeLoudness: true,
  stabilize: false,
  trimEdgesSec: 0,
  audioMode: 'original',
  burnSubtitles: false,
  overlayText: '',
  crf: 16,
  brandWatermarkEnabled: false,
  brandWatermarkText: '',
  brandWatermarkOpacity: 0.14,
  ctaEnabled: false,
  ctaLine1: '',
  ctaLine2: '',
  ctaPosition: 'auto',
  ctaStyle: 'auto',
  ctaDelaySec: 1.2,
  autoVaryPerVideo: true,
};

async function acquireWorkerSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw createAbortError();
  if (activeWorkers < MAX_CONCURRENT_FFMPEG) {
    activeWorkers += 1;
    return;
  }
  await new Promise<void>((resolve, reject) => {
    const entry = {
      resolve: () => {
        if (signal) signal.removeEventListener('abort', onAbort);
        activeWorkers += 1;
        resolve();
      },
      reject: (err: Error) => {
        if (signal) signal.removeEventListener('abort', onAbort);
        reject(err);
      },
      signal,
    };
    const onAbort = () => {
      const idx = waitQueue.indexOf(entry);
      if (idx !== -1) waitQueue.splice(idx, 1);
      reject(createAbortError());
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });
    waitQueue.push(entry);
  });
}

function releaseWorkerSlot(): void {
  activeWorkers = Math.max(0, activeWorkers - 1);
  const next = waitQueue.shift();
  if (next) {
    next.resolve();
  }
}

let cachedFfmpegInfo: { available: boolean; version: string } | null = null;

export async function getFfmpegStatus(): Promise<{ available: boolean; version: string }> {
  if (cachedFfmpegInfo) return cachedFfmpegInfo;
  try {
    const { stdout } = await execFileAsync(FFMPEG_BIN, ['-version'], { timeout: 3000 });
    const firstLine = stdout.split(/\r?\n/)[0] || '';
    const match = firstLine.match(/ffmpeg version\s+([^\s]+)/i);
    cachedFfmpegInfo = { available: true, version: match?.[1] || '4.x' };
  } catch {
    cachedFfmpegInfo = { available: false, version: '' };
  }
  return cachedFfmpegInfo;
}

interface ProbeSummary {
  hasVideo: boolean;
  hasAudio: boolean;
  durationSec: number;
  width: number;
  height: number;
  fps: number;
}

function parseFrameRate(raw?: string): number {
  if (!raw) return 30;
  const parts = raw.split('/');
  if (parts.length === 2) {
    const num = Number(parts[0]);
    const den = Number(parts[1]);
    if (Number.isFinite(num) && Number.isFinite(den) && den > 0) {
      const val = num / den;
      if (val >= 10 && val <= 120) return Math.max(24, Math.min(60, Math.round(val)));
    }
  } else {
    const val = Number(raw);
    if (Number.isFinite(val) && val >= 10 && val <= 120) {
      return Math.max(24, Math.min(60, Math.round(val)));
    }
  }
  return 30;
}

async function ffprobeMedia(inputPath: string, signal?: AbortSignal): Promise<ProbeSummary> {
  try {
    const { stdout } = await execFileAsync(
      FFPROBE_BIN,
      ['-v', 'quiet', '-print_format', 'json', '-show_format', '-show_streams', inputPath],
      { timeout: 10000, signal }
    );
    const parsed = JSON.parse(stdout) as {
      format?: { duration?: string };
      streams?: Array<{
        codec_type?: string;
        width?: number;
        height?: number;
        avg_frame_rate?: string;
        r_frame_rate?: string;
      }>;
    };
    const streams = parsed.streams || [];
    const vStream = streams.find((s) => s.codec_type === 'video');
    const aStream = streams.find((s) => s.codec_type === 'audio');
    return {
      hasVideo: Boolean(vStream),
      hasAudio: Boolean(aStream),
      durationSec: Number(parsed.format?.duration || 0) || 0,
      width: vStream?.width || 0,
      height: vStream?.height || 0,
      fps: parseFrameRate(vStream?.avg_frame_rate || vStream?.r_frame_rate),
    };
  } catch {
    return { hasVideo: true, hasAudio: false, durationSec: 0, width: 0, height: 0, fps: 30 };
  }
}

interface TourSegment {
  start: number;
  end: number;
}

async function detectVideoScenes(
  inputPath: string,
  durationSec: number,
  trimEdgeSec: number,
  signal?: AbortSignal
): Promise<TourSegment[]> {
  if (durationSec < 5.0) return [];
  const safeStart = durationSec > 6 ? Math.min(trimEdgeSec, 0.5) : 0;
  const safeEnd = Math.max(safeStart + 2.0, durationSec - safeStart);
  const usableSpan = safeEnd - safeStart;
  if (usableSpan < 4.5) return [];

  const detectedCuts: number[] = await new Promise((resolve) => {
    if (signal?.aborted) {
      resolve([]);
      return;
    }
    const proc = spawn(
      FFMPEG_BIN,
      [
        '-hide_banner',
        '-threads',
        '2',
        '-i',
        inputPath,
        '-vf',
        "select='gt(scene,0.26)',showinfo",
        '-an',
        '-f',
        'null',
        '-',
      ],
      { stdio: ['ignore', 'ignore', 'pipe'] }
    );
    let stderrBuf = '';
    const cuts: number[] = [];
    const timer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      resolve(cuts);
    }, 20_000);

    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      clearTimeout(timer);
      resolve(cuts);
    };
    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrBuf += chunk.toString('utf8');
      const lines = stderrBuf.split(/\r?\n/);
      stderrBuf = lines.pop() || '';
      for (const line of lines) {
        if (!line.includes('pts_time:')) continue;
        const m = line.match(/pts_time:(\d+(?:\.\d+)?)/);
        if (m) {
          const ts = Number(m[1]);
          if (Number.isFinite(ts)) cuts.push(ts);
        }
      }
    });

    proc.on('error', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      resolve(cuts);
    });

    proc.on('close', () => {
      clearTimeout(timer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (stderrBuf.includes('pts_time:')) {
        const m = stderrBuf.match(/pts_time:(\d+(?:\.\d+)?)/);
        if (m) {
          const ts = Number(m[1]);
          if (Number.isFinite(ts)) cuts.push(ts);
        }
      }
      resolve(cuts);
    });
  });

  // Filter internal cuts at least 1.8s apart and at least 1.8s from start/end
  const cleanCuts: number[] = [];
  let lastPoint = safeStart;
  for (const ts of detectedCuts.sort((a, b) => a - b)) {
    if (ts - lastPoint >= 1.8 && safeEnd - ts >= 1.8) {
      cleanCuts.push(Number(ts.toFixed(2)));
      lastPoint = ts;
    }
  }

  // Cap at 4 internal cuts (5 segments max) by evenly sampling if more exist
  let chosenCuts = cleanCuts;
  if (cleanCuts.length > 4) {
    chosenCuts = [];
    for (let i = 0; i < 4; i++) {
      const idx = Math.floor(((i + 0.5) * cleanCuts.length) / 4);
      chosenCuts.push(cleanCuts[idx]);
    }
  }

  if (chosenCuts.length >= 1) {
    const boundaries = [Number(safeStart.toFixed(2)), ...chosenCuts, Number(safeEnd.toFixed(2))];
    const segments: TourSegment[] = [];
    for (let i = 0; i < boundaries.length - 1; i++) {
      const start = boundaries[i];
      const end = boundaries[i + 1];
      if (end - start >= 1.4) {
        segments.push({ start, end });
      }
    }
    if (segments.length >= 2) return segments;
  }

  // Continuous single-take tour (>= 12s): synthesize 3 balanced chapters
  if (usableSpan >= 12.0) {
    const chunk = usableSpan / 3;
    return [
      { start: Number(safeStart.toFixed(2)), end: Number((safeStart + chunk).toFixed(2)) },
      {
        start: Number((safeStart + chunk).toFixed(2)),
        end: Number((safeStart + chunk * 2).toFixed(2)),
      },
      { start: Number((safeStart + chunk * 2).toFixed(2)), end: Number(safeEnd.toFixed(2)) },
    ];
  }

  return [];
}

function reorderTourSegments(segments: TourSegment[], seed: number): TourSegment[] {
  if (segments.length < 2) return segments;
  // Promote an interior / hero room clip (index >= 1) to open as a fresh hook without mirroring
  const hookIdx = 1 + (seed % (segments.length - 1));
  const hook = segments[hookIdx];
  const remaining = segments.filter((_, idx) => idx !== hookIdx);
  if (remaining.length >= 2 && seed % 2 === 1) {
    const rotated = [...remaining.slice(1), remaining[0]];
    return [hook, ...rotated];
  }
  return [hook, ...remaining];
}

function runFfmpegArgs(args: string[], signal?: AbortSignal, timeoutMs = 4 * 60 * 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrTail = '';
    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-2500);
    });

    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      reject(new Error('FFmpeg processing timed out'));
    }, timeoutMs);

    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      clearTimeout(killTimer);
      reject(createAbortError());
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    proc.on('error', (err) => {
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      reject(err);
    });

    proc.on('close', (code) => {
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      if (signal?.aborted) {
        reject(createAbortError());
        return;
      }
      if (code === 0) {
        resolve();
      } else {
        const lastLine =
          stderrTail
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-2)
            .join(' | ') || `exit code ${code}`;
        reject(new Error(`FFmpeg failed: ${lastLine}`));
      }
    });
  });
}

function resolveTargetDimensions(ratio: MasteringAspectRatio): { w: number; h: number } | null {
  switch (ratio) {
    case '9:16':
      return { w: 1080, h: 1920 };
    case '16:9':
      return { w: 1920, h: 1080 };
    case '1:1':
      return { w: 1080, h: 1080 };
    case '4:5':
      return { w: 1080, h: 1350 };
    default:
      return null;
  }
}

function buildColorGradeFilter(grade: MasteringColorGrade): string | null {
  switch (grade) {
    case 'vivid':
      return 'eq=contrast=1.08:saturation=1.18:brightness=0.015';
    case 'warm':
      return 'colorbalance=rs=0.05:gs=0.02:bs=-0.04,eq=contrast=1.04:saturation=1.08';
    case 'cool':
      return 'colorbalance=rs=-0.04:gs=0.01:bs=0.06,eq=contrast=1.05:saturation=1.05';
    case 'noir':
      return 'hue=s=0,eq=contrast=1.18:brightness=-0.02';
    default:
      return null;
  }
}

function escapeFilterText(raw: string): string {
  return raw
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/,/g, '\\,')
    .slice(0, 120);
}

function escapeSubtitlePath(rawPath: string): string {
  return rawPath.replace(/\\/g, '/').replace(/:/g, '\\:').replace(/'/g, "\\'");
}

function looksLikeSrt(text: string): boolean {
  return /\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(text);
}

interface VariationPlan {
  colorGrade: MasteringColorGrade;
  hdrPopFilter: string | null;
  microEq: string | null;
  audioEq: string | null;
  unsharpAmount: number;
  grainStrength: number;
  gopSize: number;
  cropFraction: number;
  cropBiasX: number;
  cropBiasY: number;
  gimbalZ0: number;
  gimbalDz: number;
  xfadeTypes: string[];
  wmStartSec: number;
  wmDurationSec: number;
  wmPos: { x: string; y: string };
  ctaPosition: 'top-safe' | 'lower-safe';
  ctaStyle: Exclude<CtaStyle, 'auto'>;
  ctaDelaySec: number;
  microTempo: number;
  microPitch: number;
  trimSec: number;
}

function buildVariationPlan(
  mastering: MasteringOptions,
  seedInput: number,
  durationSec: number
): VariationPlan {
  const seed = Math.abs(Math.floor(seedInput));
  const vary = mastering.autoVaryPerVideo !== false;
  const isRemix = mastering.profile === 'remix';
  const isPropertyTour = mastering.profile === 'property-tour';
  const isTransform = isRemix || isPropertyTour;

  const colorPool: MasteringColorGrade[] = ['vivid', 'warm', 'cool', 'none'];
  const effectiveColor: MasteringColorGrade =
    vary && isRemix && mastering.colorGrade === 'none'
      ? colorPool[seed % colorPool.length]
      : mastering.colorGrade;

  // Architectural HDR Pop presets tailored for bright interiors & exteriors
  const hdrPopPool = [
    // Bright Daylight
    'eq=brightness=0.014:contrast=1.045:saturation=1.09:gamma=1.028,colorbalance=rs=0.010:gs=0.012:bs=0.018',
    // Golden Hour Warmth
    'colorbalance=rs=0.040:gs=0.020:bs=-0.025:rm=0.016:bm=-0.012,eq=brightness=0.010:contrast=1.048:saturation=1.10:gamma=1.020',
    // Crisp Luxury Contrast
    'eq=brightness=0.008:contrast=1.070:saturation=1.07:gamma=1.015,colorbalance=rs=-0.010:gs=0.010:bs=0.022',
    // Airy Minimalist
    'eq=brightness=0.020:contrast=1.035:saturation=1.05:gamma=1.040,colorbalance=rs=0.008:gs=0.014:bs=0.020',
  ];
  const hdrPopFilter =
    isPropertyTour && mastering.colorGrade === 'none'
      ? vary
        ? hdrPopPool[seed % hdrPopPool.length]
        : hdrPopPool[0]
      : null;

  const microEqPool = [
    'eq=brightness=0.005:contrast=1.018:saturation=1.022:gamma=1.01',
    'eq=brightness=-0.004:contrast=1.022:saturation=1.015:gamma=0.992',
    'eq=brightness=0.007:contrast=1.014:saturation=1.028:gamma=1.014',
    'eq=brightness=-0.002:contrast=1.024:saturation=1.018:gamma=0.996',
  ];
  const microEq = vary && isRemix ? microEqPool[(seed + 1) % microEqPool.length] : null;

  const audioEqPool = [
    'highpass=f=26,treble=g=0.32',
    'highpass=f=30,treble=g=0.42',
    'highpass=f=24,bass=g=0.28',
    'highpass=f=28,treble=g=0.36',
  ];
  const audioEq = vary && isTransform ? audioEqPool[seed % audioEqPool.length] : null;

  const unsharpPool = isPropertyTour ? [0.42, 0.48, 0.45, 0.52] : [0.28, 0.34, 0.40, 0.31];
  const unsharpAmount = isTransform ? (vary ? unsharpPool[seed % unsharpPool.length] : unsharpPool[0]) : 0;

  const grainStrength = isTransform ? (vary ? [1, 2, 1, 2][(seed + 1) % 4] : 1) : 0;

  const gopSize = 26 + (seed % 23);

  const cropFractions = [0.974, 0.980, 0.986, 0.978];
  const biases = [0.38, 0.5, 0.62, 0.44];
  const cropFraction = vary && isTransform ? cropFractions[seed % cropFractions.length] : 1;
  const cropBiasX = biases[(seed + 1) % biases.length];
  const cropBiasY = biases[(seed + 2) % biases.length];

  const gimbalZ0 = isPropertyTour ? [1.016, 1.022, 1.019, 1.026][seed % 4] : 1.0;
  const gimbalDz = isPropertyTour ? [0.018, 0.024, 0.020, 0.028][(seed + 1) % 4] : 0.0;

  const xfadeTypes = ['dissolve', 'smoothleft', 'smoothright', 'fade', 'wipeleft'];

  const wmStarts = [1.2, 2.6, 4.2, 5.5];
  const wmDurations = [3.2, 3.8, 4.4];
  const rawWmStart = vary ? wmStarts[seed % wmStarts.length] : 1.5;
  const wmDurationSec = vary ? wmDurations[seed % wmDurations.length] : 3.6;
  const maxSafeStart = durationSec > 3 ? Math.max(0.3, durationSec - wmDurationSec - 0.6) : 0.3;
  const wmStartSec = Number(Math.min(rawWmStart, maxSafeStart).toFixed(2));

  const wmCorners = [
    { x: '32', y: 'h*0.18' },
    { x: 'w-tw-32', y: 'h*0.20' },
    { x: '32', y: 'h*0.64' },
    { x: '(w-tw)/2', y: 'h*0.48' },
  ];
  const wmPos = vary ? wmCorners[seed % wmCorners.length] : wmCorners[0];

  const ctaPosition: 'top-safe' | 'lower-safe' =
    mastering.ctaPosition === 'top-safe' || mastering.ctaPosition === 'lower-safe'
      ? mastering.ctaPosition
      : vary && seed % 2 === 1
        ? 'lower-safe'
        : 'top-safe';

  const stylePool: Array<Exclude<CtaStyle, 'auto'>> = [
    'frosted-dark',
    'crisp-light',
    'midnight-accent',
    'shadow-clean',
  ];
  const ctaStyle: Exclude<CtaStyle, 'auto'> =
    mastering.ctaStyle && mastering.ctaStyle !== 'auto'
      ? mastering.ctaStyle
      : vary
        ? stylePool[seed % stylePool.length]
        : 'frosted-dark';

  const baseDelay = Math.max(0, Math.min(5, Number(mastering.ctaDelaySec ?? 1.2)));
  const ctaDelaySec = durationSec > 0 && durationSec <= baseDelay + 1 ? 0 : baseDelay;

  const tempoPool = isPropertyTour ? [0.985, 0.992, 1.010, 1.017] : [0.986, 0.991, 1.011, 1.016];
  const microTempo =
    vary && isTransform && mastering.audioMode === 'original' ? tempoPool[(seed + 1) % tempoPool.length] : 1.0;

  const pitchPool = [0.980, 0.987, 1.013, 1.021];
  const microPitch =
    vary && isPropertyTour && mastering.audioMode === 'original' ? pitchPool[seed % pitchPool.length] : 1.0;

  const baseTrim = isTransform ? Math.max(0, Math.min(mastering.trimEdgesSec || 0, 5)) : 0;
  const autoTrims = isPropertyTour ? [0.14, 0.20, 0.26, 0.30] : [0.12, 0.18, 0.24, 0.30];
  const trimSec =
    baseTrim > 0 ? baseTrim : vary && isTransform && durationSec > 4 ? autoTrims[seed % autoTrims.length] : 0;

  return {
    colorGrade: effectiveColor,
    hdrPopFilter,
    microEq,
    audioEq,
    unsharpAmount,
    grainStrength,
    gopSize,
    cropFraction,
    cropBiasX,
    cropBiasY,
    gimbalZ0,
    gimbalDz,
    xfadeTypes,
    wmStartSec,
    wmDurationSec,
    wmPos,
    ctaPosition,
    ctaStyle,
    ctaDelaySec,
    microTempo,
    microPitch,
    trimSec,
  };
}

function buildBrandAndCtaFilters(
  mastering: MasteringOptions,
  plan: VariationPlan,
  isStaticImage = false,
  dims?: { w: number; h: number } | null
): string[] {
  const filters: string[] = [];
  if (!fs.existsSync(OVERLAY_FONT_FILE)) return filters;

  const hasFixedDims = Boolean(dims && dims.w > 0 && dims.h > 0);
  const wmFontSize = hasFixedDims
    ? String(Math.max(14, Math.round(Math.min(dims!.w * 0.032, dims!.h * 0.022))))
    : 'min(w*0.032\\,h*0.022)';
  const ctaFont1 = hasFixedDims
    ? String(Math.max(15, Math.round(Math.min(dims!.w * 0.034, dims!.h * 0.022))))
    : 'min(w*0.034\\,h*0.022)';
  const ctaFont2 = hasFixedDims
    ? String(Math.max(13, Math.round(Math.min(dims!.w * 0.029, dims!.h * 0.019))))
    : 'min(w*0.029\\,h*0.019)';

  if (mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) {
    const text = escapeFilterText(mastering.brandWatermarkText.trim());
    const opacity = Math.max(0.05, Math.min(0.4, Number(mastering.brandWatermarkOpacity ?? 0.14)));
    const opStr = opacity.toFixed(2);

    if (isStaticImage) {
      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${text}':fontcolor=white@${opStr}:fontsize=${wmFontSize}:x=${plan.wmPos.x}:y=${plan.wmPos.y}`
      );
    } else {
      const t0 = plan.wmStartSec.toFixed(2);
      const t1 = (plan.wmStartSec + 0.45).toFixed(2);
      const t2 = (plan.wmStartSec + 0.45 + plan.wmDurationSec).toFixed(2);
      const t3 = (plan.wmStartSec + 0.9 + plan.wmDurationSec).toFixed(2);
      const alphaExpr = `if(between(t,${t0},${t1}),(t-${t0})/0.45*${opStr},if(between(t,${t1},${t2}),${opStr},if(between(t,${t2},${t3}),(${t3}-t)/0.45*${opStr},0)))`;

      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${text}':fontcolor=white:alpha='${alphaExpr}':fontsize=${wmFontSize}:x=${plan.wmPos.x}:y=${plan.wmPos.y}`
      );
    }
  }

  if (mastering.ctaEnabled) {
    const line1 = mastering.ctaLine1?.trim() ? escapeFilterText(mastering.ctaLine1.trim()) : '';
    const line2 = mastering.ctaLine2?.trim() ? escapeFilterText(mastering.ctaLine2.trim()) : '';

    const paletteMap: Record<
      Exclude<CtaStyle, 'auto'>,
      { c1: string; c2: string; box: string }
    > = {
      'frosted-dark': { c1: 'white@0.96', c2: '#fbbf24@0.96', box: 'box=1:boxcolor=black@0.65:boxborderw=10' },
      'crisp-light': { c1: '#0f172a@0.98', c2: '#4f46e5@0.98', box: 'box=1:boxcolor=white@0.90:boxborderw=10' },
      'midnight-accent': { c1: 'white@0.96', c2: '#38bdf8@0.96', box: 'box=1:boxcolor=#1e1b4b@0.82:boxborderw=10' },
      'shadow-clean': { c1: 'white@0.98', c2: '#fde047@0.98', box: 'box=0:shadowcolor=black@0.88:shadowx=2:shadowy=2' },
    };
    const pal = paletteMap[plan.ctaStyle];
    const y1 = plan.ctaPosition === 'lower-safe' ? 'h*0.69' : 'h*0.105';
    const y2 = plan.ctaPosition === 'lower-safe' ? 'h*0.735' : 'h*0.150';
    const enableClause =
      !isStaticImage && plan.ctaDelaySec > 0 ? `:enable='gte(t,${plan.ctaDelaySec.toFixed(2)})'` : '';

    if (line1) {
      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${line1}':fontcolor=${pal.c1}:fontsize=${ctaFont1}:${pal.box}:x=(w-text_w)/2:y=${y1}${enableClause}`
      );
    }
    if (line2) {
      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${line2}':fontcolor=${pal.c2}:fontsize=${ctaFont2}:${pal.box}:x=(w-text_w)/2:y=${line1 ? y2 : y1}${enableClause}`
      );
    }
  }

  return filters;
}

export interface MasterFileContext {
  ext: string;
  subtitlesText?: string;
  mastering: MasteringOptions;
  seedIndex?: number;
}

export async function masterMediaFile(
  inputPath: string,
  outputPath: string,
  ctx: MasterFileContext,
  signal?: AbortSignal
): Promise<void> {
  const { mastering } = ctx;
  const ext = ctx.ext.replace(/^\.+/, '').toLowerCase();

  if (!isMasteringRequired(mastering)) {
    await fs.promises.copyFile(inputPath, outputPath);
    return;
  }

  const seed =
    typeof ctx.seedIndex === 'number' ? ctx.seedIndex : Math.floor(Math.random() * 10_000);
  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  const isAudioOnly = ['mp3', 'm4a', 'aac', 'wav', 'ogg'].includes(ext);
  const isWebm = ext === 'webm';
  const isTransformProfile = mastering.profile === 'remix' || mastering.profile === 'property-tour';
  const isPropertyTour = mastering.profile === 'property-tour';
  const hasOverlayActive = Boolean(
    (mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) ||
      (mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim()))
  );

  await acquireWorkerSlot(signal);
  let tempSrtPath: string | null = null;

  try {
    // Images: strip EXIF/XMP metadata + subtle Stealth Remaster / HDR transform + optional brand/CTA
    if (isImage) {
      const imgProbe = await ffprobeMedia(inputPath, signal);
      const plan = buildVariationPlan(mastering, seed, 0);
      const filters: string[] = [];
      const dims = isTransformProfile ? resolveTargetDimensions(mastering.aspectRatio) : null;
      if (isTransformProfile && !dims && plan.cropFraction < 0.999) {
        const f = plan.cropFraction.toFixed(3);
        const bx = plan.cropBiasX.toFixed(2);
        const by = plan.cropBiasY.toFixed(2);
        filters.push(`crop=iw*${f}:ih*${f}:(iw-iw*${f})*${bx}:(ih-ih*${f})*${by}`);
        if (imgProbe.width > 0 && imgProbe.height > 0) {
          const wEven = Math.max(2, Math.floor(imgProbe.width / 2) * 2);
          const hEven = Math.max(2, Math.floor(imgProbe.height / 2) * 2);
          filters.push(`scale=${wEven}:${hEven}:flags=lanczos,setsar=1`);
        }
      }
      if (dims) {
        if (mastering.framingMode === 'crop') {
          filters.push(
            `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=increase,crop=${dims.w}:${dims.h},setsar=1`
          );
        } else {
          filters.push(
            `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`
          );
        }
      }
      if (isTransformProfile) {
        const colorF = buildColorGradeFilter(plan.colorGrade);
        if (colorF) filters.push(colorF);
        else if (plan.hdrPopFilter) filters.push(plan.hdrPopFilter);
        if (plan.microEq) filters.push(plan.microEq);
        if (plan.unsharpAmount > 0) filters.push(`unsharp=5:5:${plan.unsharpAmount.toFixed(2)}:5:5:0.0`);
      }
      filters.push(...buildBrandAndCtaFilters(mastering, plan, true));
      if (isTransformProfile && mastering.overlayText.trim() && fs.existsSync(OVERLAY_FONT_FILE)) {
        filters.push(
          `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${escapeFilterText(mastering.overlayText.trim())}':fontcolor=white@0.85:fontsize=h*0.028:box=1:boxcolor=black@0.45:boxborderw=8:x=w-tw-24:y=h-th-24`
        );
      }

      const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1'];
      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }
      if (ext === 'jpg' || ext === 'jpeg') {
        args.push('-q:v', '2');
      }
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 60_000);
      return;
    }

    // Audio-only files: strip tags or loudness/tempo/pitch master
    if (isAudioOnly) {
      if (mastering.profile === 'sanitize') {
        await runFfmpegArgs(
          ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1', '-c:a', 'copy', outputPath],
          signal,
          60_000
        );
        return;
      }

      const plan = buildVariationPlan(mastering, seed, 0);
      const af: string[] = [];
      if (isTransformProfile) {
        const tempo =
          mastering.audioMode === 'tempo-up'
            ? 1.05
            : mastering.audioMode === 'tempo-down'
              ? 0.95
              : mastering.audioMode === 'original'
                ? plan.microTempo
                : 1.0;
        if (Math.abs(plan.microPitch - 1.0) > 0.001) {
          af.push(
            `rubberband=tempo=${tempo.toFixed(4)}:pitch=${plan.microPitch.toFixed(4)}:formant=preserved`
          );
        } else if (Math.abs(tempo - 1.0) > 0.001) {
          af.push(`atempo=${tempo.toFixed(4)}`);
        }
      }
      if (mastering.normalizeLoudness) {
        af.push('loudnorm=I=-14:TP=-1.5:LRA=11');
      }

      const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1'];
      if (af.length > 0) args.push('-af', af.join(','));
      if (ext === 'mp3') {
        args.push('-c:a', 'libmp3lame', '-q:a', '2');
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k');
      }
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 120_000);
      return;
    }

    // Video files: Tier 1 Sanitize (zero re-encode when no overlays) vs Remaster / Remix / Property Tour Pro
    if (mastering.profile === 'sanitize' && !hasOverlayActive) {
      const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy'];
      if (!isWebm) args.push('-movflags', '+faststart');
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 120_000);
      return;
    }

    const probe = await ffprobeMedia(inputPath, signal);
    const plan = buildVariationPlan(mastering, seed, probe.durationSec);

    // Property Tour Pro: detect scene cuts / chapters and reorder hook scene (never mirrors layout)
    let tourSegments: TourSegment[] = [];
    if (isPropertyTour && probe.hasVideo && probe.durationSec >= 5.0) {
      const rawSegments = await detectVideoScenes(inputPath, probe.durationSec, plan.trimSec, signal);
      if (rawSegments.length >= 2) {
        tourSegments = reorderTourSegments(rawSegments, seed);
      }
    }
    const useTourPipeline = isPropertyTour && tourSegments.length >= 2;
    const xfadeDur = 0.35;

    const effectiveTempo = isTransformProfile
      ? mastering.audioMode === 'tempo-up'
        ? 1.05
        : mastering.audioMode === 'tempo-down'
          ? 0.95
          : mastering.audioMode === 'original'
            ? plan.microTempo
            : 1.0
      : 1.0;

    const args: string[] = ['-y'];

    const useCliTrim = !useTourPipeline && plan.trimSec > 0 && probe.durationSec > plan.trimSec * 2 + 1.5;
    if (useCliTrim) {
      args.push('-ss', String(plan.trimSec));
    }

    args.push('-i', inputPath);

    if (useCliTrim) {
      const targetDur = (probe.durationSec - plan.trimSec * 2) / effectiveTempo;
      args.push('-t', Math.max(0.5, targetDur).toFixed(2));
    }

    args.push('-map_metadata', '-1', '-map_chapters', '-1');

    // Compute timeline duration BEFORE tempo stretch (for gimbal push-in ramp)
    const timelineDur = useTourPipeline
      ? Math.max(
          1,
          tourSegments.reduce((acc, s) => acc + (s.end - s.start), 0) -
            (tourSegments.length - 1) * xfadeDur
        )
      : Math.max(1, useCliTrim ? probe.durationSec - plan.trimSec * 2 : probe.durationSec);

    const targetDims = isTransformProfile ? resolveTargetDimensions(mastering.aspectRatio) : null;
    const baseW = probe.width > 0 ? Math.max(2, Math.floor(probe.width / 2) * 2) : 0;
    const baseH = probe.height > 0 ? Math.max(2, Math.floor(probe.height / 2) * 2) : 0;

    const preCropFilters: string[] = [];
    if (isPropertyTour && mastering.autoVaryPerVideo !== false && baseW > 0 && baseH > 0) {
      // Dynamic Gimbal Push-In (un-mirrored, smooth Lanczos push-in across tour timeline)
      const z0 = plan.gimbalZ0.toFixed(4);
      const dz = plan.gimbalDz.toFixed(4);
      const durStr = timelineDur.toFixed(2);
      const bx = plan.cropBiasX.toFixed(2);
      const by = plan.cropBiasY.toFixed(2);
      preCropFilters.push(
        `scale=w='trunc(iw*(${z0}+${dz}*min(t/${durStr}\\,1))/2)*2':h='trunc(ih*(${z0}+${dz}*min(t/${durStr}\\,1))/2)*2':eval=frame:flags=lanczos`,
        `crop=${baseW}:${baseH}:(iw-${baseW})*${bx}:(ih-${baseH})*${by}`,
        'setsar=1'
      );
    } else if (isTransformProfile && plan.cropFraction < 0.999) {
      const f = plan.cropFraction.toFixed(3);
      const bx = plan.cropBiasX.toFixed(2);
      const by = plan.cropBiasY.toFixed(2);
      preCropFilters.push(`crop=iw*${f}:ih*${f}:(iw-iw*${f})*${bx}:(ih-ih*${f})*${by}`);
      if (!targetDims && baseW > 0 && baseH > 0) {
        preCropFilters.push(`scale=${baseW}:${baseH}:flags=lanczos,setsar=1`);
      }
    }

    const postFrameFilters: string[] = [];
    if (isTransformProfile) {
      if (mastering.stabilize) {
        postFrameFilters.push('deshake=rx=16:ry=16');
      }
      const colorFilter = buildColorGradeFilter(plan.colorGrade);
      if (colorFilter) {
        postFrameFilters.push(colorFilter);
      } else if (plan.hdrPopFilter) {
        postFrameFilters.push(plan.hdrPopFilter);
      }
      if (plan.microEq) {
        postFrameFilters.push(plan.microEq);
      }
      if (plan.unsharpAmount > 0) {
        postFrameFilters.push(`unsharp=5:5:${plan.unsharpAmount.toFixed(2)}:5:5:0.0`);
      }
      if (plan.grainStrength > 0) {
        postFrameFilters.push(`noise=alls=${plan.grainStrength}:allf=t`);
      }
      if (Math.abs(effectiveTempo - 1.0) > 0.001) {
        postFrameFilters.push(`setpts=PTS/${effectiveTempo.toFixed(4)}`);
      }
      if (mastering.burnSubtitles && ctx.subtitlesText && looksLikeSrt(ctx.subtitlesText)) {
        tempSrtPath = path.join(
          os.tmpdir(),
          `mba_sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.srt`
        );
        await fs.promises.writeFile(tempSrtPath, ctx.subtitlesText, 'utf8');
        postFrameFilters.push(
          `subtitles='${escapeSubtitlePath(tempSrtPath)}':force_style='FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1'`
        );
      }
      if (mastering.overlayText.trim() && fs.existsSync(OVERLAY_FONT_FILE)) {
        postFrameFilters.push(
          `drawtext=fontfile=${OVERLAY_FONT_FILE}:text='${escapeFilterText(mastering.overlayText.trim())}':fontcolor=white@0.85:fontsize=h*0.028:box=1:boxcolor=black@0.45:boxborderw=8:x=w-tw-24:y=h-th-24`
        );
      }
    }

    const effectiveDims =
      targetDims || (baseW > 0 && baseH > 0 ? { w: baseW, h: baseH } : null);

    // Apply Brand Watermark + Viewer CTA whenever enabled
    postFrameFilters.push(...buildBrandAndCtaFilters(mastering, plan, false, effectiveDims));

    // Ensure even dimensions, clean SAR=1, & standard yuv420p colorspace
    postFrameFilters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2', 'setsar=1', 'format=yuv420p');

    const hasActiveAudio = probe.hasAudio && !(isTransformProfile && mastering.audioMode === 'mute');
    const audioFilters: string[] = [];
    if (hasActiveAudio) {
      if (isTransformProfile && plan.audioEq) {
        audioFilters.push(plan.audioEq);
      }
      if (isTransformProfile && Math.abs(plan.microPitch - 1.0) > 0.001) {
        audioFilters.push(
          `rubberband=tempo=${effectiveTempo.toFixed(4)}:pitch=${plan.microPitch.toFixed(4)}:formant=preserved`
        );
      } else if (Math.abs(effectiveTempo - 1.0) > 0.001) {
        audioFilters.push(`atempo=${effectiveTempo.toFixed(4)}`);
      }
      if (mastering.normalizeLoudness) {
        audioFilters.push('dynaudnorm=f=150:g=15:p=0.92');
      }
    }

    const usesBlurPad = Boolean(targetDims && mastering.framingMode === 'blur-pad');
    const useFilterComplex = useTourPipeline || usesBlurPad;

    if (useFilterComplex) {
      const complexParts: string[] = [];
      let vSourceLabel = '[0:v]';
      let aSourceLabel = '[0:a]';

      if (useTourPipeline) {
        const segCount = tourSegments.length;
        const targetFps = probe.fps || 30;
        const rawVLabels = tourSegments.map((_, i) => `[rv${i}]`).join('');
        // CRITICAL: Normalize FPS & SAR ONCE BEFORE split so every trimmed branch stays frame-exact
        complexParts.push(`[0:v]fps=${targetFps},setsar=1,split=${segCount}${rawVLabels}`);
        tourSegments.forEach((seg, idx) => {
          complexParts.push(
            `[rv${idx}]trim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},setpts=PTS-STARTPTS[sv${idx}]`
          );
        });

        let curV = '[sv0]';
        let runningDur = tourSegments[0].end - tourSegments[0].start;
        for (let i = 1; i < segCount; i++) {
          const offset = Math.max(0.1, runningDur - xfadeDur);
          const nextV = i === segCount - 1 ? '[vjoined]' : `[vx${i}]`;
          const trans = plan.xfadeTypes[(seed + i) % plan.xfadeTypes.length];
          complexParts.push(
            `${curV}[sv${i}]xfade=transition=${trans}:duration=${xfadeDur.toFixed(2)}:offset=${offset.toFixed(3)}${nextV}`
          );
          curV = nextV;
          runningDur = offset + (tourSegments[i].end - tourSegments[i].start);
        }
        vSourceLabel = '[vjoined]';

        if (hasActiveAudio) {
          const rawALabels = tourSegments.map((_, i) => `[ra${i}]`).join('');
          complexParts.push(
            `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=${segCount}${rawALabels}`
          );
          tourSegments.forEach((seg, idx) => {
            complexParts.push(
              `[ra${idx}]atrim=start=${seg.start.toFixed(2)}:end=${seg.end.toFixed(2)},asetpts=PTS-STARTPTS[sa${idx}]`
            );
          });
          let curA = '[sa0]';
          for (let i = 1; i < segCount; i++) {
            const nextA = i === segCount - 1 ? '[ajoined]' : `[ax${i}]`;
            complexParts.push(
              `${curA}[sa${i}]acrossfade=d=${xfadeDur.toFixed(2)}:c1=tri:c2=tri${nextA}`
            );
            curA = nextA;
          }
          aSourceLabel = '[ajoined]';
        }
      }

      if (usesBlurPad && targetDims) {
        const preChain = preCropFilters.length > 0 ? `${preCropFilters.join(',')},` : '';
        const chainTail = postFrameFilters.length > 0 ? `,${postFrameFilters.join(',')}` : '';
        complexParts.push(
          `${vSourceLabel}${preChain}split=2[bg][fg]`,
          `[bg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h},boxblur=24:2,eq=brightness=-0.06[bgb]`,
          `[fg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=decrease[fgb]`,
          `[bgb][fgb]overlay=(W-w)/2:(H-h)/2${chainTail}[vout]`
        );
      } else {
        const tailParts: string[] = [...preCropFilters];
        if (targetDims && mastering.framingMode === 'crop') {
          tailParts.push(
            `scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h}`
          );
        }
        tailParts.push(...postFrameFilters);
        complexParts.push(`${vSourceLabel}${tailParts.join(',')}[vout]`);
      }

      if (hasActiveAudio) {
        if (audioFilters.length > 0) {
          complexParts.push(`${aSourceLabel}${audioFilters.join(',')}[aout]`);
        } else {
          complexParts.push(`${aSourceLabel}anull[aout]`);
        }
      }

      args.push('-filter_complex', complexParts.join(';'), '-map', '[vout]');
      if (hasActiveAudio) {
        args.push('-map', '[aout]');
      }
    } else {
      const vfParts: string[] = [...preCropFilters];
      if (targetDims && mastering.framingMode === 'crop') {
        vfParts.push(
          `scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h}`
        );
      }
      vfParts.push(...postFrameFilters);
      args.push('-vf', vfParts.join(','));
      if (hasActiveAudio && audioFilters.length > 0) {
        args.push('-af', audioFilters.join(','));
      }
    }

    const crf = Math.max(14, Math.min(26, Number(mastering.crf) || 16));
    if (isWebm) {
      args.push(
        '-threads',
        '2',
        '-c:v',
        'libvpx-vp9',
        '-crf',
        String(Math.min(34, crf + 8)),
        '-b:v',
        '0',
        '-deadline',
        'realtime'
      );
    } else {
      args.push(
        '-threads',
        '2',
        '-c:v',
        'libx264',
        '-preset',
        'veryfast',
        '-crf',
        String(crf),
        '-g',
        String(plan.gopSize),
        '-vsync',
        'cfr',
        '-movflags',
        '+faststart'
      );
    }

    if (!hasActiveAudio) {
      args.push('-an');
    } else if (isWebm) {
      args.push('-c:a', 'libopus', '-b:a', '160k');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
    }

    args.push(outputPath);
    await runFfmpegArgs(args, signal);
  } finally {
    if (tempSrtPath && fs.existsSync(tempSrtPath)) {
      fs.unlink(tempSrtPath, () => {});
    }
    releaseWorkerSlot();
  }
}
