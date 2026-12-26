import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import {
  analyzeMedia,
  FFMPEG_BIN,
  OVERLAY_FONT_FILE,
  probeMediaDetailed,
  sanitizeProcessingError,
  validateProcessedOutput,
} from './mediaAnalyzer';
import type {
  BrandWatermarkPosition,
  CtaPosition,
  CtaStyle,
  MasteringAspectRatio,
  MasteringAudioDenoiseMode,
  MasteringAudioMode,
  MasteringAudioNormMode,
  MasteringCodec,
  MasteringColorGrade,
  MasteringDenoiseMode,
  MasteringFramingMode,
  MasteringOptions,
  MasteringPreset,
  MasteringProfile,
  MasteringSharpenMode,
  MasteringTransitionMode,
  MediaAnalysisReport,
  MediaQaReport,
} from '../src/types/instagram';

const execFileAsync = promisify(execFile);

const MAX_CONCURRENT_FFMPEG = Math.max(2, Math.min(4, os.cpus().length));
const MAX_QUEUE_DEPTH = 200;
const MAX_SUBTITLE_BYTES = 512 * 1024;

let activeWorkers = 0;
const waitQueue: Array<{ resolve: () => void; reject: (err: Error) => void; signal?: AbortSignal }> = [];

function createAbortError(msg = 'Processing cancelled'): Error {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

function createQueueFullError(): Error & { code: string; status: number } {
  const err = new Error('Processing queue is currently full. Please retry shortly.') as Error & {
    code: string;
    status: number;
  };
  err.code = 'QUEUE_FULL';
  err.status = 503;
  return err;
}

export function getWorkerPoolStats(): {
  activeWorkers: number;
  queuedJobs: number;
  maxConcurrent: number;
  maxQueueDepth: number;
} {
  return {
    activeWorkers,
    queuedJobs: waitQueue.length,
    maxConcurrent: MAX_CONCURRENT_FFMPEG,
    maxQueueDepth: MAX_QUEUE_DEPTH,
  };
}

export type CanonicalProfile = 'passthrough' | 'sanitize' | 'remaster' | 'creative' | 'social';

export function resolveCanonicalProfile(profile?: MasteringProfile): CanonicalProfile {
  switch (profile) {
    case 'passthrough':
      return 'passthrough';
    case 'sanitize':
      return 'sanitize';
    case 'creative':
    case 'remix':
      return 'creative';
    case 'social':
      return 'social';
    case 'remaster':
    case 'property-tour':
    default:
      return 'remaster';
  }
}

export function isMasteringRequired(mastering?: MasteringOptions): boolean {
  if (!mastering) return false;
  if (mastering.enabled === false) {
    return mastering.audioMode !== undefined && mastering.audioMode !== 'original';
  }
  const canonical = resolveCanonicalProfile(mastering.profile);
  if (mastering.enabled === undefined && canonical === 'passthrough') {
    return mastering.audioMode !== undefined && mastering.audioMode !== 'original';
  }
  return (
    mastering.enabled === true ||
    canonical !== 'passthrough' ||
    mastering.audioMode === 'mute' ||
    (mastering.audioMode !== undefined && mastering.audioMode !== 'original') ||
    Boolean(mastering.maxResolutionHeight) ||
    Boolean(mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) ||
    Boolean(mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim())) ||
    Boolean(mastering.overlayText?.trim())
  );
}

export const ORIGINAL_MUTE_DEFAULTS: MasteringOptions = {
  enabled: false,
  profile: 'passthrough',
  aspectRatio: 'original',
  framingMode: 'blur-pad',
  colorGrade: 'none',
  normalizeLoudness: false,
  stabilize: false,
  trimEdgesSec: 0,
  audioMode: 'mute',
  burnSubtitles: false,
  overlayText: '',
  crf: 18,
  brandWatermarkEnabled: false,
  brandWatermarkText: '',
  brandWatermarkOpacity: 0.45,
  brandWatermarkPosition: 'bottom-left',
  ctaEnabled: false,
  ctaLine1: '',
  ctaLine2: '',
  ctaPosition: 'auto',
  ctaStyle: 'frosted-dark',
  ctaDelaySec: 1.0,
  autoVaryPerVideo: false,
  adaptiveAnalysis: false,
  allowPassthroughWhenClean: true,
  codec: 'h264',
  preset: 'veryfast',
  denoise: 'off',
  sharpen: 'off',
  audioNormMode: 'off',
  audioDenoise: 'off',
  preserveChronology: true,
  transitionStyle: 'none',
  targetFps: null,
  maxResolutionHeight: null,
  runQa: false,
};

export const PROFESSIONAL_REMASTER_DEFAULTS: MasteringOptions = {
  ...ORIGINAL_MUTE_DEFAULTS,
  enabled: true,
  profile: 'remaster',
  crf: 18,
  preset: 'medium',
  maxResolutionHeight: null,
};

// Backwards-compatible alias for existing callers
export const STEALTH_REMASTER_DEFAULTS: MasteringOptions = PROFESSIONAL_REMASTER_DEFAULTS;

function cleanText(raw: unknown, maxLen: number): string {
  if (typeof raw !== 'string') return '';
  return raw
    .replace(/[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g, '')
    .trim()
    .slice(0, maxLen);
}

export function normalizeMasteringOptions(raw?: Partial<MasteringOptions>): MasteringOptions {
  const input = raw || {};
  const validProfiles: MasteringProfile[] = [
    'passthrough',
    'sanitize',
    'remaster',
    'creative',
    'social',
    'remix',
    'property-tour',
  ];
  const validRatios: MasteringAspectRatio[] = ['original', '9:16', '16:9', '1:1', '4:5'];
  const validFraming: MasteringFramingMode[] = ['crop', 'blur-pad'];
  const validGrades: MasteringColorGrade[] = ['none', 'vivid', 'warm', 'cool', 'noir'];
  const validAudioModes: MasteringAudioMode[] = ['original', 'mute', 'tempo-up', 'tempo-down'];
  const validCodecs: MasteringCodec[] = ['h264', 'h265', 'vp9'];
  const validPresets: MasteringPreset[] = ['veryfast', 'faster', 'fast', 'medium', 'slow'];
  const validDenoise: MasteringDenoiseMode[] = ['off', 'auto', 'light', 'moderate'];
  const validSharpen: MasteringSharpenMode[] = ['off', 'auto', 'cas-light', 'cas-crisp'];
  const validTransitions: MasteringTransitionMode[] = ['none', 'fade', 'dissolve', 'smoothleft', 'smoothright'];
  const validAudioNorm: MasteringAudioNormMode[] = ['off', 'auto', 'ebu-r128', 'dynaudnorm'];
  const validAudioDenoise: MasteringAudioDenoiseMode[] = ['off', 'auto', 'light'];
  const validCtaPos: CtaPosition[] = ['auto', 'top-safe', 'lower-safe'];
  const validCtaStyles: CtaStyle[] = ['auto', 'frosted-dark', 'crisp-light', 'midnight-accent', 'shadow-clean'];
  const validWmPositions: BrandWatermarkPosition[] = ['top-right', 'top-left', 'bottom-left', 'bottom-right'];

  const crfNum = Number(input.crf);
  const safeCrf = Number.isFinite(crfNum) ? Math.max(14, Math.min(32, Math.round(crfNum))) : 23;
  const trimNum = Number(input.trimEdgesSec);
  const safeTrim = Number.isFinite(trimNum) ? Math.max(0, Math.min(30, Number(trimNum.toFixed(2)))) : 0;
  const opacityNum = Number(input.brandWatermarkOpacity);
  const safeOpacity = Number.isFinite(opacityNum) ? Math.max(0.05, Math.min(0.8, opacityNum)) : 0.16;
  const delayNum = Number(input.ctaDelaySec);
  const safeDelay = Number.isFinite(delayNum) ? Math.max(0, Math.min(30, Number(delayNum.toFixed(2)))) : 1.0;

  const targetFpsRaw = input.targetFps === null || input.targetFps === undefined ? null : Number(input.targetFps);
  const safeTargetFps =
    targetFpsRaw !== null && Number.isFinite(targetFpsRaw) && targetFpsRaw >= 15 && targetFpsRaw <= 60
      ? Math.round(targetFpsRaw)
      : null;

  const maxHeightRaw: number | null =
    input.maxResolutionHeight === undefined || input.maxResolutionHeight === null
      ? null
      : Number(input.maxResolutionHeight);
  const safeMaxHeight =
    maxHeightRaw !== null && Number.isFinite(maxHeightRaw) && maxHeightRaw >= 360 && maxHeightRaw <= 4320
      ? Math.round(maxHeightRaw / 2) * 2
      : null;

  const normalizeLoudness =
    typeof input.normalizeLoudness === 'boolean'
      ? input.normalizeLoudness
      : PROFESSIONAL_REMASTER_DEFAULTS.normalizeLoudness;

  const audioNormMode: MasteringAudioNormMode = validAudioNorm.includes(input.audioNormMode as MasteringAudioNormMode)
    ? (input.audioNormMode as MasteringAudioNormMode)
    : normalizeLoudness
      ? 'auto'
      : 'off';

  const resolvedAudioMode: MasteringAudioMode = validAudioModes.includes(input.audioMode as MasteringAudioMode)
    ? (input.audioMode as MasteringAudioMode)
    : 'mute';

  // Explicit opt-in gate:
  // If enabled === false OR (enabled === undefined && (!input.profile || input.profile === 'passthrough')),
  // force pure passthrough with zero video modifications, zero overlays, zero scaling, zero re-encoding.
  const isExplicitlyDisabled =
    input.enabled === false ||
    (input.enabled === undefined && (!input.profile || input.profile === 'passthrough'));

  if (isExplicitlyDisabled) {
    return {
      ...ORIGINAL_MUTE_DEFAULTS,
      enabled: false,
      profile: 'passthrough',
      audioMode: resolvedAudioMode === 'original' ? 'original' : 'mute',
      runQa: input.runQa === true,
    };
  }

  return {
    enabled: true,
    profile: validProfiles.includes(input.profile as MasteringProfile)
      ? (input.profile as MasteringProfile)
      : 'remaster',
    aspectRatio: validRatios.includes(input.aspectRatio as MasteringAspectRatio)
      ? (input.aspectRatio as MasteringAspectRatio)
      : 'original',
    framingMode: validFraming.includes(input.framingMode as MasteringFramingMode)
      ? (input.framingMode as MasteringFramingMode)
      : 'blur-pad',
    colorGrade: validGrades.includes(input.colorGrade as MasteringColorGrade)
      ? (input.colorGrade as MasteringColorGrade)
      : 'none',
    normalizeLoudness,
    stabilize: Boolean(input.stabilize),
    trimEdgesSec: safeTrim,
    audioMode: resolvedAudioMode,
    burnSubtitles: Boolean(input.burnSubtitles),
    overlayText: cleanText(input.overlayText, 120),
    crf: safeCrf,
    brandWatermarkEnabled: Boolean(input.brandWatermarkEnabled),
    brandWatermarkText: cleanText(input.brandWatermarkText, 60),
    brandWatermarkOpacity: safeOpacity,
    brandWatermarkPosition: validWmPositions.includes(input.brandWatermarkPosition as BrandWatermarkPosition)
      ? (input.brandWatermarkPosition as BrandWatermarkPosition)
      : 'bottom-left',
    ctaEnabled: Boolean(input.ctaEnabled),
    ctaLine1: cleanText(input.ctaLine1, 90),
    ctaLine2: cleanText(input.ctaLine2, 60),
    ctaPosition: validCtaPos.includes(input.ctaPosition as CtaPosition)
      ? (input.ctaPosition as CtaPosition)
      : 'top-safe',
    ctaStyle: validCtaStyles.includes(input.ctaStyle as CtaStyle)
      ? (input.ctaStyle as CtaStyle)
      : 'frosted-dark',
    ctaDelaySec: safeDelay,
    autoVaryPerVideo: Boolean(input.autoVaryPerVideo),
    adaptiveAnalysis: input.adaptiveAnalysis !== undefined ? Boolean(input.adaptiveAnalysis) : false,
    allowPassthroughWhenClean: input.allowPassthroughWhenClean !== false,
    codec: validCodecs.includes(input.codec as MasteringCodec) ? (input.codec as MasteringCodec) : 'h264',
    preset: validPresets.includes(input.preset as MasteringPreset) ? (input.preset as MasteringPreset) : 'veryfast',
    denoise: validDenoise.includes(input.denoise as MasteringDenoiseMode)
      ? (input.denoise as MasteringDenoiseMode)
      : 'off',
    sharpen: validSharpen.includes(input.sharpen as MasteringSharpenMode)
      ? (input.sharpen as MasteringSharpenMode)
      : 'off',
    audioNormMode,
    audioDenoise: validAudioDenoise.includes(input.audioDenoise as MasteringAudioDenoiseMode)
      ? (input.audioDenoise as MasteringAudioDenoiseMode)
      : 'off',
    preserveChronology: input.preserveChronology !== false,
    transitionStyle: validTransitions.includes(input.transitionStyle as MasteringTransitionMode)
      ? (input.transitionStyle as MasteringTransitionMode)
      : 'none',
    targetFps: safeTargetFps,
    maxResolutionHeight: safeMaxHeight,
    runQa: input.runQa !== undefined ? Boolean(input.runQa) : false,
  };
}

async function acquireWorkerSlot(signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) throw createAbortError();
  if (activeWorkers < MAX_CONCURRENT_FFMPEG) {
    activeWorkers += 1;
    return;
  }
  if (waitQueue.length >= MAX_QUEUE_DEPTH) {
    throw createQueueFullError();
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

function runFfmpegArgs(args: string[], signal?: AbortSignal, timeoutMs = 4 * 60 * 1000): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(createAbortError());
      return;
    }

    const proc = spawn(FFMPEG_BIN, args, { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderrTail = '';
    let settled = false;

    const finish = (cb: () => void) => {
      if (settled) return;
      settled = true;
      clearTimeout(killTimer);
      if (signal) signal.removeEventListener('abort', onAbort);
      cb();
    };

    proc.stderr?.on('data', (chunk: Buffer) => {
      stderrTail = (stderrTail + chunk.toString('utf8')).slice(-3000);
    });

    const killTimer = setTimeout(() => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(() => reject(new Error('FFmpeg processing timed out.')));
    }, timeoutMs);

    const onAbort = () => {
      try {
        proc.kill('SIGKILL');
      } catch {
        // ignore
      }
      finish(() => reject(createAbortError()));
    };

    if (signal) signal.addEventListener('abort', onAbort, { once: true });

    proc.on('error', (err) => finish(() => reject(err)));

    proc.on('close', (code) => {
      if (signal?.aborted) {
        finish(() => reject(createAbortError()));
        return;
      }
      if (code === 0) {
        finish(() => resolve());
      } else {
        const lastLine =
          stderrTail
            .split(/\r?\n/)
            .map((l) => l.trim())
            .filter(Boolean)
            .slice(-2)
            .join(' | ') || `exit code ${code}`;
        finish(() => reject(new Error(`FFmpeg failed: ${sanitizeProcessingError(lastLine)}`)));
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
      return 'eq=contrast=1.06:saturation=1.14:brightness=0.01';
    case 'warm':
      return 'colorbalance=rs=0.04:gs=0.015:bs=-0.03,eq=contrast=1.03:saturation=1.06';
    case 'cool':
      return 'colorbalance=rs=-0.035:gs=0.01:bs=0.045,eq=contrast=1.04:saturation=1.04';
    case 'noir':
      return 'hue=s=0,eq=contrast=1.14:brightness=-0.015';
    default:
      return null;
  }
}

function escapeFilterPath(rawPath: string): string {
  return rawPath
    .replace(/\\/g, '/')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/,/g, '\\,')
    .replace(/\[/g, '\\[')
    .replace(/\]/g, '\\]')
    .replace(/;/g, '\\;');
}

function looksLikeSrt(text: string): boolean {
  return /\d{2}:\d{2}:\d{2}[,.]\d{3}\s*-->\s*\d{2}:\d{2}:\d{2}[,.]\d{3}/.test(text);
}

interface TextOverlayEntry {
  key: string;
  filePath: string;
}

async function writeTextFile(workDir: string, name: string, content: string): Promise<string> {
  const safePath = path.join(workDir, `${name}.txt`);
  await fs.promises.writeFile(safePath, content, { encoding: 'utf8', mode: 0o600 });
  return safePath;
}

async function buildOverlayFilters(
  workDir: string,
  mastering: MasteringOptions,
  isStaticImage: boolean,
  dims: { w: number; h: number } | null
): Promise<{ filters: string[]; applied: string[] }> {
  const filters: string[] = [];
  const applied: string[] = [];
  if (!fs.existsSync(OVERLAY_FONT_FILE)) return { filters, applied };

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
  const overlayFont = hasFixedDims
    ? String(Math.max(13, Math.round(dims!.h * 0.028)))
    : 'h*0.028';

  const entries: TextOverlayEntry[] = [];

  if (mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) {
    const filePath = await writeTextFile(workDir, 'watermark', mastering.brandWatermarkText.trim());
    entries.push({ key: 'wm', filePath });
    const opacity = Math.max(0.05, Math.min(0.8, Number(mastering.brandWatermarkOpacity ?? 0.45))).toFixed(2);
    const wmPos: BrandWatermarkPosition = mastering.brandWatermarkPosition || 'bottom-left';
    const coords =
      wmPos === 'bottom-left'
        ? 'x=28:y=h*0.80-th'
        : wmPos === 'bottom-right'
          ? 'x=w-tw-28:y=h*0.80-th'
          : wmPos === 'top-left'
            ? 'x=28:y=h*0.08'
            : 'x=w-tw-28:y=h*0.08';
    const smallWmSize = hasFixedDims
      ? String(Math.max(14, Math.round(Math.min(dims!.w * 0.026, dims!.h * 0.018))))
      : 'min(w*0.026\\,h*0.018)';
    filters.push(
      `drawtext=fontfile=${OVERLAY_FONT_FILE}:textfile='${escapeFilterPath(filePath)}':expansion=none:fontcolor=white@${opacity}:fontsize=${smallWmSize}:shadowcolor=black@0.45:shadowx=1:shadowy=1:${coords}`
    );
    applied.push(`brand-watermark-${wmPos}`);
  }

  if (mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim())) {
    const styleKey: Exclude<CtaStyle, 'auto'> =
      mastering.ctaStyle && mastering.ctaStyle !== 'auto' ? mastering.ctaStyle : 'frosted-dark';
    const paletteMap: Record<Exclude<CtaStyle, 'auto'>, { c1: string; c2: string; box: string }> = {
      'frosted-dark': { c1: 'white@0.96', c2: '#fbbf24@0.96', box: 'box=1:boxcolor=black@0.65:boxborderw=10' },
      'crisp-light': { c1: '#0f172a@0.98', c2: '#4f46e5@0.98', box: 'box=1:boxcolor=white@0.90:boxborderw=10' },
      'midnight-accent': { c1: 'white@0.96', c2: '#38bdf8@0.96', box: 'box=1:boxcolor=#1e1b4b@0.82:boxborderw=10' },
      'shadow-clean': { c1: 'white@0.98', c2: '#fde047@0.98', box: 'box=0:shadowcolor=black@0.88:shadowx=2:shadowy=2' },
    };
    const pal = paletteMap[styleKey];
    const isLower = mastering.ctaPosition === 'lower-safe';
    const y1 = isLower ? 'h*0.72' : 'h*0.10';
    const y2 = isLower ? 'h*0.77' : 'h*0.145';
    const delay = Math.max(0, Number(mastering.ctaDelaySec ?? 1.0));
    const enableClause = !isStaticImage && delay > 0 ? `:enable='gte(t,${delay.toFixed(2)})'` : '';

    if (mastering.ctaLine1?.trim()) {
      const f1 = await writeTextFile(workDir, 'cta1', mastering.ctaLine1.trim());
      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:textfile='${escapeFilterPath(f1)}':expansion=none:fontcolor=${pal.c1}:fontsize=${ctaFont1}:${pal.box}:x=(w-text_w)/2:y=${y1}${enableClause}`
      );
      applied.push('cta-line1');
    }
    if (mastering.ctaLine2?.trim()) {
      const f2 = await writeTextFile(workDir, 'cta2', mastering.ctaLine2.trim());
      filters.push(
        `drawtext=fontfile=${OVERLAY_FONT_FILE}:textfile='${escapeFilterPath(f2)}':expansion=none:fontcolor=${pal.c2}:fontsize=${ctaFont2}:${pal.box}:x=(w-text_w)/2:y=${mastering.ctaLine1?.trim() ? y2 : y1}${enableClause}`
      );
      applied.push('cta-line2');
    }
  }

  if (mastering.overlayText?.trim()) {
    const fOv = await writeTextFile(workDir, 'overlay', mastering.overlayText.trim());
    filters.push(
      `drawtext=fontfile=${OVERLAY_FONT_FILE}:textfile='${escapeFilterPath(fOv)}':expansion=none:fontcolor=white@0.90:fontsize=${overlayFont}:box=1:boxcolor=black@0.48:boxborderw=8:x=w-tw-24:y=h-th-24`
    );
    applied.push('text-overlay');
  }

  void entries;
  return { filters, applied };
}

function resolveColorMetadataArgs(colorSpace: string, colorPrimaries: string, colorTransfer: string): string[] {
  const args: string[] = [];
  const validSpace = ['bt709', 'bt470bg', 'smpte170m', 'bt2020nc', 'bt2020c'];
  const validPrimaries = ['bt709', 'bt470bg', 'smpte170m', 'bt2020'];
  const validTransfer = ['bt709', 'gamma22', 'smpte170m', 'smpte2084', 'arib-std-b67'];

  if (validSpace.includes(colorSpace)) args.push('-colorspace', colorSpace);
  if (validPrimaries.includes(colorPrimaries)) args.push('-color_primaries', colorPrimaries);
  if (validTransfer.includes(colorTransfer)) args.push('-color_trc', colorTransfer);
  return args;
}

export interface MasterFileContext {
  ext: string;
  subtitlesText?: string;
  mastering: MasteringOptions;
  seedIndex?: number;
  onStage?: (stage: 'analyzing' | 'processing' | 'validating', label: string, percent: number) => void;
}

export interface MasterResult {
  effectiveProfile: CanonicalProfile;
  videoStreamCopied: boolean;
  audioStreamCopied: boolean;
  codecUsed: string;
  operationsApplied: string[];
  operationsSkipped: string[];
  analysis: MediaAnalysisReport | null;
  qa: MediaQaReport | null;
  processingMs: number;
}

interface SceneSegment {
  start: number;
  end: number;
}

function buildChronologicalSegments(cuts: number[], durationSec: number): SceneSegment[] {
  if (cuts.length === 0 || durationSec < 4) return [];
  const chosenCuts = cuts.slice(0, 6);
  const boundaries = [0, ...chosenCuts, durationSec];
  const segments: SceneSegment[] = [];
  for (let i = 0; i < boundaries.length - 1; i++) {
    const start = Number(boundaries[i].toFixed(3));
    const end = Number(boundaries[i + 1].toFixed(3));
    if (end - start >= 1.2) {
      segments.push({ start, end });
    }
  }
  return segments.length >= 2 ? segments : [];
}

export async function masterMediaFile(
  inputPath: string,
  outputPath: string,
  ctx: MasterFileContext,
  signal?: AbortSignal
): Promise<MasterResult> {
  const startedAt = Date.now();
  const mastering = normalizeMasteringOptions(ctx.mastering);
  const canonical = resolveCanonicalProfile(mastering.profile);
  const ext = ctx.ext.replace(/^\.+/, '').toLowerCase() || 'mp4';

  const operationsApplied: string[] = [];
  const operationsSkipped: string[] = [];

  if (!isMasteringRequired(mastering)) {
    await fs.promises.copyFile(inputPath, outputPath);
    operationsApplied.push('passthrough-copy');
    return {
      effectiveProfile: 'passthrough',
      videoStreamCopied: true,
      audioStreamCopied: true,
      codecUsed: 'copy',
      operationsApplied,
      operationsSkipped: ['all-processing-disabled'],
      analysis: null,
      qa: null,
      processingMs: Date.now() - startedAt,
    };
  }

  const isImage = ['jpg', 'jpeg', 'png', 'webp'].includes(ext);
  const isAudioOnly = ['mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(ext);
  const isWebm = ext === 'webm';
  const hasOverlayActive = Boolean(
    (mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) ||
      (mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim())) ||
      mastering.overlayText?.trim()
  );

  await acquireWorkerSlot(signal);
  const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-proc-'));
  try {
    await fs.promises.chmod(workDir, 0o700);
  } catch {
    // ignore chmod error on filesystems that don't support it
  }

  try {
    // === IMAGE PIPELINE ===
    if (isImage) {
      if (canonical === 'passthrough' || mastering.enabled === false) {
        await fs.promises.copyFile(inputPath, outputPath);
        operationsApplied.push('image-passthrough-copy');
        return {
          effectiveProfile: 'passthrough',
          videoStreamCopied: true,
          audioStreamCopied: false,
          codecUsed: 'copy',
          operationsApplied,
          operationsSkipped: ['image-processing-disabled'],
          analysis: null,
          qa: null,
          processingMs: Date.now() - startedAt,
        };
      }
      ctx.onStage?.('processing', 'Processing image', 45);
      const probe = await probeMediaDetailed(inputPath, signal);
      const dims = canonical !== 'sanitize' ? resolveTargetDimensions(mastering.aspectRatio) : null;
      const effectiveDims = dims || (probe.width > 0 && probe.height > 0 ? { w: probe.width, h: probe.height } : null);
      const filters: string[] = [];

      if (dims) {
        if (mastering.framingMode === 'crop') {
          filters.push(
            `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=increase,crop=${dims.w}:${dims.h},setsar=1`
          );
          operationsApplied.push(`crop-${dims.w}x${dims.h}`);
        } else {
          filters.push(
            `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:black,setsar=1`
          );
          operationsApplied.push(`pad-${dims.w}x${dims.h}`);
        }
      }

      if (canonical === 'creative' || canonical === 'social' || canonical === 'remaster') {
        const grade = buildColorGradeFilter(mastering.colorGrade);
        if (grade) {
          filters.push(grade);
          operationsApplied.push(`color-grade-${mastering.colorGrade}`);
        }
        if (mastering.sharpen === 'cas-light') {
          filters.push('cas=strength=0.30');
          operationsApplied.push('sharpen-cas-light');
        } else if (mastering.sharpen === 'cas-crisp') {
          filters.push('cas=strength=0.55');
          operationsApplied.push('sharpen-cas-crisp');
        }
      }

      const overlayRes = await buildOverlayFilters(workDir, mastering, true, effectiveDims);
      filters.push(...overlayRes.filters);
      operationsApplied.push(...overlayRes.applied);

      const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1'];
      operationsApplied.push('metadata-strip');
      if (filters.length > 0) {
        args.push('-vf', filters.join(','));
      }
      if (ext === 'jpg' || ext === 'jpeg') {
        args.push('-q:v', '2');
      }
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 60_000);
      return {
        effectiveProfile: canonical,
        videoStreamCopied: filters.length === 0,
        audioStreamCopied: false,
        codecUsed: ext,
        operationsApplied,
        operationsSkipped,
        analysis: null,
        qa: null,
        processingMs: Date.now() - startedAt,
      };
    }

    // === AUDIO-ONLY PIPELINE ===
    if (isAudioOnly) {
      if (canonical === 'passthrough') {
        await fs.promises.copyFile(inputPath, outputPath);
        operationsApplied.push('audio-passthrough-copy');
        return {
          effectiveProfile: canonical,
          videoStreamCopied: false,
          audioStreamCopied: true,
          codecUsed: 'copy',
          operationsApplied,
          operationsSkipped: [],
          analysis: null,
          qa: null,
          processingMs: Date.now() - startedAt,
        };
      }
      ctx.onStage?.('analyzing', 'Analyzing audio loudness', 20);
      const sourceProbe = await probeMediaDetailed(inputPath, signal);
      const shouldAnalyzeAudio =
        canonical !== 'sanitize' && (mastering.adaptiveAnalysis !== false || mastering.audioNormMode === 'auto' || mastering.audioNormMode === 'ebu-r128');
      const analysis = shouldAnalyzeAudio
        ? await analyzeMedia(inputPath, signal, { detectScenes: false })
        : null;

      if (canonical === 'sanitize') {
        await runFfmpegArgs(
          ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1', '-c:a', 'copy', outputPath],
          signal,
          60_000
        );
        operationsApplied.push('metadata-strip', 'audio-stream-copy');
      } else {
        const af: string[] = [];
        const tempo =
          mastering.audioMode === 'tempo-up'
            ? 1.05
            : mastering.audioMode === 'tempo-down'
              ? 0.95
              : 1.0;

        if (mastering.audioDenoise === 'light') {
          af.push('highpass=f=60,anlmdn=s=0.0005');
          operationsApplied.push('audio-denoise-light');
        }
        if (Math.abs(tempo - 1.0) > 0.001) {
          af.push(`atempo=${tempo.toFixed(3)}`);
          operationsApplied.push(`audio-tempo-${tempo.toFixed(2)}x`);
        }

        const normMode = mastering.audioNormMode ?? (mastering.normalizeLoudness ? 'auto' : 'off');
        const shouldNorm =
          normMode === 'ebu-r128' ||
          normMode === 'dynaudnorm' ||
          (normMode === 'auto' && (analysis ? analysis.needsLoudnessNorm : true));

        if (shouldNorm) {
          if (normMode === 'dynaudnorm') {
            af.push('dynaudnorm=f=150:g=15:p=0.92,alimiter=limit=0.95');
            operationsApplied.push('audio-dynaudnorm');
          } else if (
            analysis &&
            analysis.integratedLufs !== null &&
            analysis.truePeakDb !== null &&
            analysis.lra !== null &&
            analysis.loudnessThresh !== null
          ) {
            af.push(
              `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${analysis.integratedLufs}:measured_TP=${analysis.truePeakDb}:measured_LRA=${analysis.lra}:measured_thresh=${analysis.loudnessThresh}:linear=true:print_format=summary`,
              'alimiter=limit=0.95'
            );
            operationsApplied.push('audio-loudnorm-2pass');
          } else {
            af.push('loudnorm=I=-14:TP=-1.5:LRA=11', 'alimiter=limit=0.95');
            operationsApplied.push('audio-loudnorm-1pass');
          }
        } else {
          operationsSkipped.push('audio-norm-not-needed');
        }

        ctx.onStage?.('processing', 'Processing audio', 55);
        const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1'];
        operationsApplied.push('metadata-strip');

        let audioCopied = false;
        if (af.length === 0) {
          args.push('-c:a', 'copy');
          audioCopied = true;
          operationsApplied.push('audio-stream-copy');
        } else {
          args.push('-af', af.join(','));
          if (ext === 'mp3') args.push('-c:a', 'libmp3lame', '-q:a', '2');
          else if (ext === 'wav') args.push('-c:a', 'pcm_s16le');
          else if (ext === 'flac') args.push('-c:a', 'flac');
          else args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
        }
        args.push(outputPath);
        await runFfmpegArgs(args, signal, 120_000);

        ctx.onStage?.('validating', 'Validating audio output', 85);
        const qa =
          mastering.runQa !== false
            ? await validateProcessedOutput(
                inputPath,
                outputPath,
                {
                  sourceProbe,
                  expectAudio: true,
                  effectiveProfile: canonical,
                  codecUsed: audioCopied ? 'copy' : ext,
                  operationsApplied,
                  operationsSkipped,
                  processingMs: Date.now() - startedAt,
                  allowSsimPsnr: false,
                },
                signal
              )
            : null;
        return {
          effectiveProfile: canonical,
          videoStreamCopied: false,
          audioStreamCopied: audioCopied,
          codecUsed: audioCopied ? 'copy' : ext,
          operationsApplied,
          operationsSkipped,
          analysis,
          qa,
          processingMs: Date.now() - startedAt,
        };
      }

      return {
        effectiveProfile: canonical,
        videoStreamCopied: false,
        audioStreamCopied: true,
        codecUsed: 'copy',
        operationsApplied,
        operationsSkipped,
        analysis: null,
        qa: null,
        processingMs: Date.now() - startedAt,
      };
    }

    // === VIDEO PIPELINE ===
    const sourceProbe = await probeMediaDetailed(inputPath, signal);
    const muteAudio = mastering.audioMode === 'mute';
    const needsDownscale = Boolean(
      mastering.maxResolutionHeight && sourceProbe.height > mastering.maxResolutionHeight && sourceProbe.width > 0
    );

    // Tier 1: Fast lossless stream copy for passthrough (100% original video quality, optionally strip audio) or sanitize (no overlay)
    if ((canonical === 'sanitize' || canonical === 'passthrough') && !hasOverlayActive && !needsDownscale) {
      // If processing is OFF (passthrough) and either audio is already absent or not muted, do a pure byte-for-byte copy!
      if (canonical === 'passthrough' && (!muteAudio || !sourceProbe.hasAudio)) {
        await fs.promises.copyFile(inputPath, outputPath);
        operationsApplied.push('video-passthrough-copy');
        return {
          effectiveProfile: 'passthrough',
          videoStreamCopied: true,
          audioStreamCopied: sourceProbe.hasAudio,
          codecUsed: 'copy',
          operationsApplied,
          operationsSkipped: ['video-reencode-unnecessary'],
          analysis: null,
          qa: null,
          processingMs: Date.now() - startedAt,
        };
      }

      ctx.onStage?.(
        'processing',
        muteAudio ? 'Stripping audio track losslessly (-c:v copy -an)' : 'Stripping container metadata (lossless copy)',
        50
      );
      const args = ['-y', '-i', inputPath];
      if (canonical === 'sanitize') {
        args.push('-map_metadata', '-1', '-map_chapters', '-1');
        operationsApplied.push('metadata-strip');
      }
      if (sourceProbe.hasVideo) {
        args.push('-map', '0:v:0', '-c:v', 'copy', '-sn', '-dn');
      } else {
        args.push('-c:v', 'copy');
      }
      operationsApplied.push('video-stream-copy');
      if (muteAudio) {
        args.push('-an');
        if (sourceProbe.hasAudio) operationsApplied.push('audio-muted');
      } else if (sourceProbe.hasAudio) {
        args.push('-map', '0:a:0', '-c:a', 'copy');
        operationsApplied.push('audio-stream-copy');
      }
      if (!isWebm) args.push('-movflags', '+faststart');
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 120_000);

      let qa: MediaQaReport | null = null;
      if (mastering.runQa) {
        ctx.onStage?.('validating', 'Verifying output integrity', 85);
        qa = await validateProcessedOutput(
          inputPath,
          outputPath,
          {
            sourceProbe,
            expectAudio: sourceProbe.hasAudio && !muteAudio,
            effectiveProfile: canonical,
            codecUsed: 'copy',
            operationsApplied,
            operationsSkipped,
            processingMs: Date.now() - startedAt,
            allowSsimPsnr: false,
          },
          signal
        );
      }

      return {
        effectiveProfile: canonical,
        videoStreamCopied: true,
        audioStreamCopied: sourceProbe.hasAudio && !muteAudio,
        codecUsed: 'copy',
        operationsApplied,
        operationsSkipped,
        analysis: null,
        qa,
        processingMs: Date.now() - startedAt,
      };
    }

    // Adaptive Analysis Pass (skipped when turbo single-pass & audio muted)
    const shouldAnalyze =
      Boolean(mastering.adaptiveAnalysis) ||
      (canonical === 'creative' && mastering.transitionStyle !== 'none') ||
      (!muteAudio && (mastering.audioNormMode === 'auto' || mastering.audioNormMode === 'ebu-r128'));

    let analysis: MediaAnalysisReport | null = null;
    if (shouldAnalyze && (sourceProbe.hasVideo || (sourceProbe.hasAudio && !muteAudio))) {
      ctx.onStage?.('analyzing', 'Analyzing video exposure, noise, scenes & loudness', 20);
      analysis = await analyzeMedia(inputPath, signal, {
        detectScenes: canonical === 'creative' && mastering.transitionStyle !== 'none',
        sampleSeconds: 8,
        skipAudioAnalysis: muteAudio || mastering.audioNormMode === 'off',
      });
    }

    // Scene boundary transitions (Creative profile, chronology preserved by default)
    const useTransitions =
      canonical === 'creative' &&
      mastering.transitionStyle &&
      mastering.transitionStyle !== 'none' &&
      sourceProbe.hasVideo &&
      sourceProbe.durationSec >= 5 &&
      (analysis?.sceneBoundariesSec?.length ?? 0) >= 1;
    const segments = useTransitions
      ? buildChronologicalSegments(analysis!.sceneBoundariesSec, sourceProbe.durationSec)
      : [];
    const applyXfade = segments.length >= 2;
    const xfadeDur = 0.35;

    // Determine target geometry
    const isTransformProfile = canonical === 'remaster' || canonical === 'creative' || canonical === 'social';
    let targetDims = isTransformProfile ? resolveTargetDimensions(mastering.aspectRatio) : null;
    if (!targetDims && mastering.maxResolutionHeight && sourceProbe.height > mastering.maxResolutionHeight && sourceProbe.width > 0) {
      const scaleFactor = mastering.maxResolutionHeight / sourceProbe.height;
      targetDims = {
        w: Math.max(2, Math.round((sourceProbe.width * scaleFactor) / 2) * 2),
        h: Math.max(2, Math.round(mastering.maxResolutionHeight / 2) * 2),
      };
    }

    const baseW = sourceProbe.width > 0 ? Math.max(2, Math.floor(sourceProbe.width / 2) * 2) : 0;
    const baseH = sourceProbe.height > 0 ? Math.max(2, Math.floor(sourceProbe.height / 2) * 2) : 0;
    const effectiveDims = targetDims || (baseW > 0 && baseH > 0 ? { w: baseW, h: baseH } : null);

    // Visual filters (intelligent, adaptive — zero fingerprint-evasion filters!)
    const visualFilters: string[] = [];

    if (isTransformProfile) {
      if (mastering.stabilize) {
        visualFilters.push('deshake=rx=16:ry=16');
        operationsApplied.push('stabilize-deshake');
      }

      // Adaptive exposure correction only when genuinely under/over-exposed and no explicit grade requested
      if (
        mastering.adaptiveAnalysis !== false &&
        mastering.colorGrade === 'none' &&
        analysis &&
        !analysis.isWellExposed
      ) {
        if (analysis.needsExposureCorrection === 'lift') {
          visualFilters.push('eq=gamma=1.08:brightness=0.025:contrast=1.03');
          operationsApplied.push('adaptive-exposure-lift');
        } else if (analysis.needsExposureCorrection === 'pullback') {
          visualFilters.push('eq=gamma=0.93:brightness=-0.02:contrast=1.02');
          operationsApplied.push('adaptive-exposure-pullback');
        }
      } else if (analysis?.isWellExposed && mastering.colorGrade === 'none') {
        operationsSkipped.push('exposure-already-balanced');
      }

      // Optional creative color grade
      const colorFilter = buildColorGradeFilter(mastering.colorGrade);
      if (colorFilter) {
        visualFilters.push(colorFilter);
        operationsApplied.push(`color-grade-${mastering.colorGrade}`);
      }

      // Adaptive / configurable denoising
      const denoiseMode = mastering.denoise ?? 'auto';
      const applyDenoise =
        denoiseMode === 'light' ||
        denoiseMode === 'moderate' ||
        (denoiseMode === 'auto' && Boolean(analysis?.needsDenoise));
      if (applyDenoise) {
        if (denoiseMode === 'moderate') {
          visualFilters.push('hqdn3d=2.2:1.6:4.5:3.5');
          operationsApplied.push('denoise-hqdn3d-moderate');
        } else {
          visualFilters.push('hqdn3d=1.2:0.9:3.0:2.2');
          operationsApplied.push('denoise-hqdn3d-light');
        }
      } else if (denoiseMode === 'auto') {
        operationsSkipped.push('denoise-not-needed');
      }

      // Contrast Adaptive Sharpening (CAS) — gentler and cleaner than global unsharp mask
      const sharpenMode = mastering.sharpen ?? 'auto';
      const applySharpen =
        sharpenMode === 'cas-light' ||
        sharpenMode === 'cas-crisp' ||
        (sharpenMode === 'auto' && Boolean(analysis?.needsSharpen));
      if (applySharpen) {
        const strength = sharpenMode === 'cas-crisp' ? '0.50' : '0.28';
        visualFilters.push(`cas=strength=${strength}`);
        operationsApplied.push(sharpenMode === 'cas-crisp' ? 'sharpen-cas-crisp' : 'sharpen-cas-light');
      } else if (sharpenMode === 'auto') {
        operationsSkipped.push('sharpen-not-needed');
      }

      // Optional SRT subtitle burn-in (size-capped)
      if (mastering.burnSubtitles && ctx.subtitlesText && looksLikeSrt(ctx.subtitlesText)) {
        const srtBytes = Buffer.byteLength(ctx.subtitlesText, 'utf8');
        if (srtBytes <= MAX_SUBTITLE_BYTES) {
          const srtPath = path.join(workDir, 'captions.srt');
          await fs.promises.writeFile(srtPath, ctx.subtitlesText, { encoding: 'utf8', mode: 0o600 });
          visualFilters.push(
            `subtitles='${escapeFilterPath(srtPath)}':force_style='FontSize=18,PrimaryColour=&H00FFFFFF,OutlineColour=&H00000000,Outline=2,Shadow=1'`
          );
          operationsApplied.push('burn-subtitles-srt');
        } else {
          operationsSkipped.push('subtitles-exceeded-size-limit');
        }
      }
    }

    // Safe textfile-based overlays (watermark / CTA / overlay text)
    const overlayRes = await buildOverlayFilters(workDir, mastering, false, effectiveDims);
    visualFilters.push(...overlayRes.filters);
    operationsApplied.push(...overlayRes.applied);

    // Tempo & trim (strictly user-requested, never randomized!)
    const effectiveTempo = isTransformProfile
      ? mastering.audioMode === 'tempo-up'
        ? 1.05
        : mastering.audioMode === 'tempo-down'
          ? 0.95
          : 1.0
      : 1.0;

    if (Math.abs(effectiveTempo - 1.0) > 0.001) {
      visualFilters.push(`setpts=PTS/${effectiveTempo.toFixed(4)}`);
      operationsApplied.push(`tempo-${effectiveTempo.toFixed(2)}x`);
    }

    const userTrimSec =
      !applyXfade && mastering.trimEdgesSec > 0 && sourceProbe.durationSec > mastering.trimEdgesSec * 2 + 1.0
        ? mastering.trimEdgesSec
        : 0;
    if (userTrimSec > 0) {
      operationsApplied.push(`trim-edges-${userTrimSec}s`);
    }

    const fpsChangeRequested =
      mastering.targetFps !== null &&
      mastering.targetFps !== undefined &&
      sourceProbe.fps > 0 &&
      Math.abs(sourceProbe.fps - mastering.targetFps) > 0.5;

    const requestedCodec: MasteringCodec = isWebm ? 'vp9' : mastering.codec || 'h264';
    const codecMatchesSource =
      (requestedCodec === 'h264' && sourceProbe.videoCodec === 'h264') ||
      (requestedCodec === 'h265' && sourceProbe.videoCodec === 'hevc') ||
      (requestedCodec === 'vp9' && sourceProbe.videoCodec === 'vp9');

    // Determine whether we can losslessly stream-copy the VIDEO track (avoid unnecessary lossy re-encoding!)
    const canCopyVideo =
      Boolean(mastering.allowPassthroughWhenClean !== false) &&
      !applyXfade &&
      !targetDims &&
      userTrimSec === 0 &&
      !fpsChangeRequested &&
      visualFilters.length === 0 &&
      sourceProbe.hasVideo &&
      sourceProbe.pixFmt === 'yuv420p' &&
      sourceProbe.width % 2 === 0 &&
      sourceProbe.height % 2 === 0 &&
      (codecMatchesSource || (canonical === 'remaster' && sourceProbe.videoCodec === 'h264'));

    // Audio filter chain (drop audio completely when muteAudio is true)
    const hasActiveAudio = sourceProbe.hasAudio && !muteAudio;
    const audioFilters: string[] = [];

    if (hasActiveAudio) {
      if (mastering.audioDenoise === 'light') {
        audioFilters.push('highpass=f=60,anlmdn=s=0.0005');
        operationsApplied.push('audio-denoise-light');
      }
      if (Math.abs(effectiveTempo - 1.0) > 0.001) {
        audioFilters.push(`atempo=${effectiveTempo.toFixed(4)}`);
      }

      const normMode = mastering.audioNormMode ?? (mastering.normalizeLoudness ? 'auto' : 'off');
      const shouldNorm =
        normMode === 'ebu-r128' ||
        normMode === 'dynaudnorm' ||
        (normMode === 'auto' && Boolean(analysis ? analysis.needsLoudnessNorm : mastering.normalizeLoudness));

      if (shouldNorm) {
        if (normMode === 'dynaudnorm') {
          audioFilters.push('dynaudnorm=f=150:g=15:p=0.92,alimiter=limit=0.95');
          operationsApplied.push('audio-dynaudnorm');
        } else if (
          analysis &&
          analysis.integratedLufs !== null &&
          analysis.truePeakDb !== null &&
          analysis.lra !== null &&
          analysis.loudnessThresh !== null
        ) {
          audioFilters.push(
            `loudnorm=I=-14:TP=-1.5:LRA=11:measured_I=${analysis.integratedLufs}:measured_TP=${analysis.truePeakDb}:measured_LRA=${analysis.lra}:measured_thresh=${analysis.loudnessThresh}:linear=true:print_format=summary`,
            'alimiter=limit=0.95'
          );
          operationsApplied.push('audio-loudnorm-2pass');
        } else {
          audioFilters.push('loudnorm=I=-14:TP=-1.5:LRA=11', 'alimiter=limit=0.95');
          operationsApplied.push('audio-loudnorm-1pass');
        }
      } else if (normMode === 'auto') {
        operationsSkipped.push('audio-norm-not-needed');
      }
    } else if (muteAudio) {
      operationsApplied.push('audio-muted');
    }

    const canCopyAudio =
      hasActiveAudio &&
      !applyXfade &&
      userTrimSec === 0 &&
      audioFilters.length === 0 &&
      ((isWebm && sourceProbe.audioCodec === 'opus') || (!isWebm && sourceProbe.audioCodec === 'aac'));

    ctx.onStage?.(
      'processing',
      canCopyVideo ? 'Remuxing video losslessly' : `Rendering with ${requestedCodec.toUpperCase()}`,
      45
    );

    const args: string[] = ['-y'];
    if (userTrimSec > 0) {
      args.push('-ss', userTrimSec.toFixed(2));
    }
    args.push('-i', inputPath);
    if (userTrimSec > 0) {
      const targetDur = Math.max(0.5, (sourceProbe.durationSec - userTrimSec * 2) / effectiveTempo);
      args.push('-t', targetDur.toFixed(2));
    }

    args.push('-map_metadata', '-1', '-map_chapters', '-1');
    operationsApplied.push('metadata-strip');

    let codecUsed = 'copy';

    if (canCopyVideo) {
      args.push('-c:v', 'copy');
      if (hasActiveAudio && audioFilters.length > 0) {
        args.push('-af', audioFilters.join(','));
      }
      operationsApplied.push('video-stream-copy');
      operationsSkipped.push('video-reencode-unnecessary');
    } else {
      const tailFilters = [...visualFilters];
      if (fpsChangeRequested && mastering.targetFps) {
        tailFilters.push(`fps=${mastering.targetFps}`);
        operationsApplied.push(`fps-${mastering.targetFps}`);
      }
      tailFilters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2', 'setsar=1', 'format=yuv420p');

      const usesBlurPad = Boolean(targetDims && mastering.framingMode === 'blur-pad');
      const useFilterComplex = applyXfade || usesBlurPad;

      if (useFilterComplex) {
        const complexParts: string[] = [];
        let vSourceLabel = '[0:v]';
        let aSourceLabel = '[0:a]';

        if (applyXfade) {
          const segCount = segments.length;
          const exactFps = mastering.targetFps || (sourceProbe.fps > 0 ? sourceProbe.fps : 30);
          const rawVLabels = segments.map((_, i) => `[rv${i}]`).join('');
          complexParts.push(`[0:v]fps=${exactFps},setsar=1,split=${segCount}${rawVLabels}`);
          segments.forEach((seg, idx) => {
            complexParts.push(
              `[rv${idx}]trim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},setpts=PTS-STARTPTS[sv${idx}]`
            );
          });

          let curV = '[sv0]';
          let runningDur = segments[0].end - segments[0].start;
          const trans = mastering.transitionStyle || 'dissolve';
          for (let i = 1; i < segCount; i++) {
            const offset = Math.max(0.1, runningDur - xfadeDur);
            const nextV = i === segCount - 1 ? '[vjoined]' : `[vx${i}]`;
            complexParts.push(
              `${curV}[sv${i}]xfade=transition=${trans}:duration=${xfadeDur.toFixed(2)}:offset=${offset.toFixed(3)}${nextV}`
            );
            curV = nextV;
            runningDur = offset + (segments[i].end - segments[i].start);
          }
          vSourceLabel = '[vjoined]';
          operationsApplied.push(`scene-transitions-${trans}`);

          if (hasActiveAudio) {
            const rawALabels = segments.map((_, i) => `[ra${i}]`).join('');
            complexParts.push(
              `[0:a]aformat=sample_rates=48000:channel_layouts=stereo,asplit=${segCount}${rawALabels}`
            );
            segments.forEach((seg, idx) => {
              complexParts.push(
                `[ra${idx}]atrim=start=${seg.start.toFixed(3)}:end=${seg.end.toFixed(3)},asetpts=PTS-STARTPTS[sa${idx}]`
              );
            });
            let curA = '[sa0]';
            for (let i = 1; i < segCount; i++) {
              const nextA = i === segCount - 1 ? '[ajoined]' : `[ax${i}]`;
              complexParts.push(`${curA}[sa${i}]acrossfade=d=${xfadeDur.toFixed(2)}:c1=tri:c2=tri${nextA}`);
              curA = nextA;
            }
            aSourceLabel = '[ajoined]';
          }
        }

        if (usesBlurPad && targetDims) {
          operationsApplied.push(`reframe-blurpad-${targetDims.w}x${targetDims.h}`);
          complexParts.push(
            `${vSourceLabel}split=2[bg][fg]`,
            `[bg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h},boxblur=24:2,eq=brightness=-0.05[bgb]`,
            `[fg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=decrease[fgb]`,
            `[bgb][fgb]overlay=(W-w)/2:(H-h)/2,${tailFilters.join(',')}[vout]`
          );
        } else {
          const chain: string[] = [];
          if (targetDims) {
            chain.push(
              `scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h}`
            );
            operationsApplied.push(`reframe-crop-${targetDims.w}x${targetDims.h}`);
          }
          chain.push(...tailFilters);
          complexParts.push(`${vSourceLabel}${chain.join(',')}[vout]`);
        }

        if (hasActiveAudio) {
          complexParts.push(
            audioFilters.length > 0
              ? `${aSourceLabel}${audioFilters.join(',')}[aout]`
              : `${aSourceLabel}anull[aout]`
          );
        }

        args.push('-filter_complex', complexParts.join(';'), '-map', '[vout]');
        if (hasActiveAudio) args.push('-map', '[aout]');
      } else {
        const vfParts: string[] = [];
        if (targetDims) {
          vfParts.push(
            `scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h}`
          );
          operationsApplied.push(`reframe-crop-${targetDims.w}x${targetDims.h}`);
        }
        vfParts.push(...tailFilters);
        args.push('-vf', vfParts.join(','));
        if (hasActiveAudio && audioFilters.length > 0) {
          args.push('-af', audioFilters.join(','));
        }
      }

      // Clean, deterministic keyframe interval = 2s GOP + source-aware bitrate cap (prevents file bloat)
      const effectiveFps = mastering.targetFps || (sourceProbe.fps > 0 ? sourceProbe.fps : 30);
      const gopSize = Math.max(24, Math.min(120, Math.round(effectiveFps * 2)));
      const crf = mastering.crf;
      const preset = mastering.preset || 'veryfast';
      const colorArgs = resolveColorMetadataArgs(
        sourceProbe.colorSpace || 'bt709',
        sourceProbe.colorPrimaries || 'bt709',
        sourceProbe.colorTransfer || 'bt709'
      );

      let maxRateArgs: string[] = [];
      if (sourceProbe.bitRate > 0) {
        const srcKbps = Math.max(400, Math.round(sourceProbe.bitRate / 1000));
        let scaleRatio = 1.0;
        if (targetDims && baseW > 0 && baseH > 0) {
          scaleRatio = Math.min(1.0, Math.max(0.4, (targetDims.w * targetDims.h) / (baseW * baseH)));
        }
        const codecFactor = requestedCodec === 'h265' ? 0.65 : requestedCodec === 'vp9' ? 0.72 : 1.0;
        const maxRateKbps = Math.max(450, Math.min(8000, Math.round(srcKbps * scaleRatio * codecFactor)));
        maxRateArgs = ['-maxrate', `${maxRateKbps}k`, '-bufsize', `${maxRateKbps * 2}k`];
      }

      if (requestedCodec === 'vp9' || isWebm) {
        codecUsed = 'libvpx-vp9';
        args.push(
          '-threads',
          '2',
          '-c:v',
          'libvpx-vp9',
          '-crf',
          String(Math.min(36, Math.max(20, crf + 8))),
          '-b:v',
          '0',
          '-deadline',
          'good',
          '-cpu-used',
          '3',
          '-g',
          String(gopSize),
          ...maxRateArgs,
          ...colorArgs
        );
      } else if (requestedCodec === 'h265') {
        codecUsed = 'libx265';
        args.push(
          '-threads',
          '2',
          '-c:v',
          'libx265',
          '-preset',
          preset,
          '-crf',
          String(Math.min(34, Math.max(18, crf + 4))),
          ...maxRateArgs,
          '-tag:v',
          'hvc1',
          '-x265-params',
          `keyint=${gopSize}:min-keyint=${Math.max(12, Math.round(gopSize / 2))}:scenecut=40:log-level=error`,
          ...colorArgs
        );
      } else {
        codecUsed = 'libx264';
        args.push(
          '-threads',
          '2',
          '-c:v',
          'libx264',
          '-preset',
          preset,
          '-crf',
          String(crf),
          ...maxRateArgs,
          '-g',
          String(gopSize),
          '-keyint_min',
          String(Math.max(12, Math.round(gopSize / 2))),
          '-sc_threshold',
          '40',
          ...colorArgs
        );
      }
      operationsApplied.push(`encode-${codecUsed}-crf${crf}`);
    }

    // Audio encoding / copy
    if (!hasActiveAudio) {
      args.push('-an');
    } else if (canCopyAudio) {
      args.push('-c:a', 'copy');
      operationsApplied.push('audio-stream-copy');
    } else if (isWebm) {
      args.push('-c:a', 'libopus', '-b:a', '160k', '-ar', '48000');
    } else {
      args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
    }

    if (!isWebm) {
      args.push('-movflags', '+faststart');
    }

    args.push(outputPath);
    await runFfmpegArgs(args, signal);

    let qa: MediaQaReport | null = null;
    if (mastering.runQa !== false) {
      ctx.onStage?.('validating', 'Running automated QA checks (SSIM, PSNR, audio & integrity)', 85);
      qa = await validateProcessedOutput(
        inputPath,
        outputPath,
        {
          sourceProbe,
          expectedTargetDims: canCopyVideo ? null : targetDims,
          expectAudio: hasActiveAudio,
          effectiveProfile: canonical,
          codecUsed,
          operationsApplied,
          operationsSkipped,
          processingMs: Date.now() - startedAt,
          allowSsimPsnr: !applyXfade && userTrimSec === 0 && Math.abs(effectiveTempo - 1.0) <= 0.001,
        },
        signal
      );
    }

    return {
      effectiveProfile: canonical,
      videoStreamCopied: canCopyVideo,
      audioStreamCopied: canCopyAudio,
      codecUsed,
      operationsApplied,
      operationsSkipped,
      analysis,
      qa,
      processingMs: Date.now() - startedAt,
    };
  } finally {
    await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
    releaseWorkerSlot();
  }
}
