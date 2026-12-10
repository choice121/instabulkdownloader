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
      streams?: Array<{ codec_type?: string; width?: number; height?: number }>;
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
    };
  } catch {
    return { hasVideo: true, hasAudio: false, durationSec: 0, width: 0, height: 0 };
  }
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
  microEq: string | null;
  cropFraction: number;
  cropBiasX: number;
  cropBiasY: number;
  wmStartSec: number;
  wmDurationSec: number;
  wmPos: { x: string; y: string };
  ctaPosition: 'top-safe' | 'lower-safe';
  ctaStyle: Exclude<CtaStyle, 'auto'>;
  ctaDelaySec: number;
  microTempo: number;
  trimSec: number;
}

function buildVariationPlan(
  mastering: MasteringOptions,
  seedInput: number,
  durationSec: number
): VariationPlan {
  const seed = Math.abs(Math.floor(seedInput));
  const vary = Boolean(mastering.autoVaryPerVideo);
  const isRemix = mastering.profile === 'remix';

  const colorPool: MasteringColorGrade[] = ['vivid', 'warm', 'cool', 'none'];
  const effectiveColor: MasteringColorGrade =
    vary && isRemix && mastering.colorGrade === 'none'
      ? colorPool[seed % colorPool.length]
      : mastering.colorGrade;

  const microEqPool = [
    'eq=brightness=0.008:contrast=1.02:saturation=1.03',
    'eq=brightness=-0.005:contrast=1.03:saturation=1.01',
    'eq=brightness=0.012:contrast=1.01:saturation=1.04',
    null,
  ];
  const microEq = vary && isRemix ? microEqPool[(seed + 1) % microEqPool.length] : null;

  const cropFractions = [0.97, 0.98, 0.99, 0.975];
  const biases = [0.35, 0.5, 0.65, 0.42];
  const cropFraction = vary && isRemix ? cropFractions[seed % cropFractions.length] : 1;
  const cropBiasX = biases[(seed + 1) % biases.length];
  const cropBiasY = biases[(seed + 2) % biases.length];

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

  const tempoPool = [0.985, 1.0, 1.015, 1.02];
  const microTempo =
    vary && isRemix && mastering.audioMode === 'original' ? tempoPool[seed % tempoPool.length] : 1.0;

  const baseTrim = isRemix ? Math.max(0, Math.min(mastering.trimEdgesSec || 0, 5)) : 0;
  const autoTrims = [0, 0.2, 0.35, 0.5];
  const trimSec =
    baseTrim > 0 ? baseTrim : vary && isRemix && durationSec > 4 ? autoTrims[seed % autoTrims.length] : 0;

  return {
    colorGrade: effectiveColor,
    microEq,
    cropFraction,
    cropBiasX,
    cropBiasY,
    wmStartSec,
    wmDurationSec,
    wmPos,
    ctaPosition,
    ctaStyle,
    ctaDelaySec,
    microTempo,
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
  const hasOverlayActive = Boolean(
    (mastering.brandWatermarkEnabled && mastering.brandWatermarkText?.trim()) ||
      (mastering.ctaEnabled && (mastering.ctaLine1?.trim() || mastering.ctaLine2?.trim()))
  );

  await acquireWorkerSlot(signal);
  let tempSrtPath: string | null = null;

  try {
    // Images: strip EXIF/XMP metadata + optional visual transform + brand/CTA
    if (isImage) {
      const plan = buildVariationPlan(mastering, seed, 0);
      const filters: string[] = [];
      const dims = mastering.profile === 'remix' ? resolveTargetDimensions(mastering.aspectRatio) : null;
      if (dims) {
        if (mastering.framingMode === 'crop') {
          filters.push(`scale=${dims.w}:${dims.h}:force_original_aspect_ratio=increase,crop=${dims.w}:${dims.h}`);
        } else {
          filters.push(
            `scale=${dims.w}:${dims.h}:force_original_aspect_ratio=decrease,pad=${dims.w}:${dims.h}:(ow-iw)/2:(oh-ih)/2:black`
          );
        }
      }
      if (mastering.profile === 'remix') {
        const colorF = buildColorGradeFilter(plan.colorGrade);
        if (colorF) filters.push(colorF);
      }
      filters.push(...buildBrandAndCtaFilters(mastering, plan, true));
      if (mastering.profile === 'remix' && mastering.overlayText.trim() && fs.existsSync(OVERLAY_FONT_FILE)) {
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

    // Audio-only files: strip tags or loudness/tempo master
    if (isAudioOnly) {
      if (mastering.profile === 'sanitize') {
        await runFfmpegArgs(
          ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1', '-c:a', 'copy', outputPath],
          signal,
          60_000
        );
        return;
      }

      const af: string[] = [];
      if (mastering.profile === 'remix') {
        if (mastering.audioMode === 'tempo-up') af.push('atempo=1.05');
        else if (mastering.audioMode === 'tempo-down') af.push('atempo=0.95');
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

    // Video files: Tier 1 Sanitize (zero re-encode when no overlays) vs Remaster / Remix / Branded
    if (mastering.profile === 'sanitize' && !hasOverlayActive) {
      const args = ['-y', '-i', inputPath, '-map_metadata', '-1', '-map_chapters', '-1', '-c', 'copy'];
      if (!isWebm) args.push('-movflags', '+faststart');
      args.push(outputPath);
      await runFfmpegArgs(args, signal, 120_000);
      return;
    }

    const probe = await ffprobeMedia(inputPath, signal);
    const plan = buildVariationPlan(mastering, seed, probe.durationSec);
    const isRemix = mastering.profile === 'remix';

    const args: string[] = ['-y'];

    const useTrim = plan.trimSec > 0 && probe.durationSec > plan.trimSec * 2 + 1.5;
    if (useTrim) {
      args.push('-ss', String(plan.trimSec));
    }

    args.push('-i', inputPath);

    if (useTrim) {
      args.push('-t', (probe.durationSec - plan.trimSec * 2).toFixed(2));
    }

    args.push('-map_metadata', '-1', '-map_chapters', '-1');

    // Build video filter chain
    const preCropFilters: string[] = [];
    if (isRemix && plan.cropFraction < 0.999) {
      const f = plan.cropFraction.toFixed(3);
      const bx = plan.cropBiasX.toFixed(2);
      const by = plan.cropBiasY.toFixed(2);
      preCropFilters.push(`crop=iw*${f}:ih*${f}:(iw-iw*${f})*${bx}:(ih-ih*${f})*${by}`);
    }

    const postFrameFilters: string[] = [];
    if (isRemix) {
      if (mastering.stabilize) {
        postFrameFilters.push('deshake=rx=16:ry=16');
      }
      const colorFilter = buildColorGradeFilter(plan.colorGrade);
      if (colorFilter) {
        postFrameFilters.push(colorFilter);
      }
      if (plan.microEq) {
        postFrameFilters.push(plan.microEq);
      }
      if (mastering.burnSubtitles && ctx.subtitlesText && looksLikeSrt(ctx.subtitlesText)) {
        tempSrtPath = path.join(os.tmpdir(), `mba_sub_${Date.now()}_${Math.random().toString(36).slice(2, 7)}.srt`);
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

    const targetDims = isRemix ? resolveTargetDimensions(mastering.aspectRatio) : null;
    const effectiveDims =
      targetDims ||
      (probe.width > 0 && probe.height > 0
        ? {
            w: Math.round(probe.width * (isRemix ? plan.cropFraction : 1)),
            h: Math.round(probe.height * (isRemix ? plan.cropFraction : 1)),
          }
        : null);

    // Apply Brand Watermark + Viewer CTA whenever enabled (across remix, remaster, or standalone toggle)
    postFrameFilters.push(...buildBrandAndCtaFilters(mastering, plan, false, effectiveDims));

    // Ensure even dimensions & clean yuv420p colorspace
    postFrameFilters.push('scale=trunc(iw/2)*2:trunc(ih/2)*2', 'format=yuv420p');

    if (targetDims && mastering.framingMode === 'blur-pad') {
      const preChain = preCropFilters.length > 0 ? `${preCropFilters.join(',')},` : '';
      const chainTail = postFrameFilters.length > 0 ? `,${postFrameFilters.join(',')}` : '';
      const filterComplex =
        `[0:v]${preChain}split=2[bg][fg];` +
        `[bg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=increase,crop=${targetDims.w}:${targetDims.h},boxblur=24:2,eq=brightness=-0.06[bgb];` +
        `[fg]scale=${targetDims.w}:${targetDims.h}:force_original_aspect_ratio=decrease[fgb];` +
        `[bgb][fgb]overlay=(W-w)/2:(H-h)/2${chainTail}[vout]`;
      args.push('-filter_complex', filterComplex, '-map', '[vout]');
      if (probe.hasAudio && !(isRemix && mastering.audioMode === 'mute')) {
        args.push('-map', '0:a?');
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
    }

    const crf = Math.max(14, Math.min(26, Number(mastering.crf) || 18));
    if (isWebm) {
      args.push('-threads', '2', '-c:v', 'libvpx-vp9', '-crf', String(Math.min(34, crf + 8)), '-b:v', '0', '-deadline', 'realtime');
    } else {
      args.push('-threads', '2', '-c:v', 'libx264', '-preset', 'veryfast', '-crf', String(crf), '-vsync', 'cfr', '-movflags', '+faststart');
    }

    // Audio mastering
    if (!probe.hasAudio || (isRemix && mastering.audioMode === 'mute')) {
      args.push('-an');
    } else {
      const af: string[] = [];
      if (isRemix) {
        if (mastering.audioMode === 'tempo-up') af.push('atempo=1.05');
        else if (mastering.audioMode === 'tempo-down') af.push('atempo=0.95');
        else if (Math.abs(plan.microTempo - 1.0) > 0.001) af.push(`atempo=${plan.microTempo.toFixed(3)}`);
      }
      if (mastering.normalizeLoudness) {
        af.push('dynaudnorm=f=150:g=15:p=0.92');
      }
      if (af.length > 0) {
        args.push('-af', af.join(','));
      }
      if (isWebm) {
        args.push('-c:a', 'libopus', '-b:a', '160k');
      } else {
        args.push('-c:a', 'aac', '-b:a', '192k', '-ar', '48000');
      }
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
