import { execFile, spawn } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { promisify } from 'node:util';
import { FFMPEG_BIN } from './mediaAnalyzer';
import type { PlatformType, YouTubeFormat, YouTubeQuality } from '../src/types/instagram';

const execFileAsync = promisify(execFile);

const BIN_DIR = path.join(os.tmpdir(), 'mba-bin');
const CACHED_YTDLP_PATH = path.join(BIN_DIR, 'yt-dlp');
const COOKIES_DIR = path.join(os.tmpdir(), 'mba-cookies');
const YTDLP_RELEASE_URL = 'https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp';

let resolvedBinary: { cmd: string; prefixArgs: string[] } | null = null;
let bootstrapPromise: Promise<{ cmd: string; prefixArgs: string[] } | null> | null = null;
let cachedVersion: string | null = null;

// Ephemeral in-memory Netscape cookie store per platform (never persisted to disk repo)
const sessionCookies = new Map<PlatformType, { netscapeText: string; updatedAt: number; count: number }>();

function ensureDir(dir: string) {
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
}

function createAbortError(msg = 'Operation aborted'): Error {
  const err = new Error(msg);
  err.name = 'AbortError';
  return err;
}

async function probeBinary(cmd: string, prefixArgs: string[]): Promise<string | null> {
  try {
    const { stdout } = await execFileAsync(cmd, [...prefixArgs, '--version'], { timeout: 4000 });
    const ver = stdout.trim().split(/\r?\n/)[0];
    return ver || null;
  } catch {
    return null;
  }
}

export async function ensureYtdlpBinary(): Promise<{ cmd: string; prefixArgs: string[] } | null> {
  if (resolvedBinary) return resolvedBinary;
  if (bootstrapPromise) return bootstrapPromise;

  bootstrapPromise = (async () => {
    // 1. Check system-installed yt-dlp
    for (const sysPath of ['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp', 'yt-dlp']) {
      const ver = await probeBinary(sysPath, []);
      if (ver) {
        cachedVersion = ver;
        resolvedBinary = { cmd: sysPath, prefixArgs: [] };
        return resolvedBinary;
      }
    }

    // 2. Check cached zipapp in os.tmpdir()
    if (fs.existsSync(CACHED_YTDLP_PATH)) {
      const ver = await probeBinary('python3', [CACHED_YTDLP_PATH]);
      if (ver) {
        cachedVersion = ver;
        resolvedBinary = { cmd: 'python3', prefixArgs: [CACHED_YTDLP_PATH] };
        return resolvedBinary;
      }
    }

    // 3. Auto-download official standalone yt-dlp zipapp (~3 MB) into tmpdir
    try {
      ensureDir(BIN_DIR);
      const res = await fetch(YTDLP_RELEASE_URL, {
        headers: { 'User-Agent': 'MediaBulkArchiver/2.0' },
      });
      if (!res.ok) return null;
      const buf = Buffer.from(await res.arrayBuffer());
      if (buf.length < 100_000) return null;
      await fs.promises.writeFile(CACHED_YTDLP_PATH, buf, { mode: 0o755 });
      const ver = await probeBinary('python3', [CACHED_YTDLP_PATH]);
      if (ver) {
        cachedVersion = ver;
        resolvedBinary = { cmd: 'python3', prefixArgs: [CACHED_YTDLP_PATH] };
        return resolvedBinary;
      }
    } catch {
      // ignore bootstrap failure
    }
    return null;
  })();

  try {
    return await bootstrapPromise;
  } finally {
    bootstrapPromise = null;
  }
}

export function setPlatformSessionCookies(platform: PlatformType, netscapeText: string): { count: number } {
  const lines = String(netscapeText || '')
    .split(/\r?\n/)
    .filter((l) => l.trim() && !l.trim().startsWith('#'));
  if (lines.length === 0) {
    sessionCookies.delete(platform);
    return { count: 0 };
  }
  const normalized = `# Netscape HTTP Cookie File\n${lines.join('\n')}\n`;
  sessionCookies.set(platform, {
    netscapeText: normalized,
    updatedAt: Date.now(),
    count: lines.length,
  });
  return { count: lines.length };
}

export function clearPlatformSessionCookies(platform?: PlatformType): void {
  if (platform) {
    sessionCookies.delete(platform);
  } else {
    sessionCookies.clear();
  }
}

export function getCookieStatus(): Record<PlatformType, { connected: boolean; count: number; updatedAt?: number }> {
  return {
    youtube: {
      connected: sessionCookies.has('youtube'),
      count: sessionCookies.get('youtube')?.count ?? 0,
      updatedAt: sessionCookies.get('youtube')?.updatedAt,
    },
    tiktok: {
      connected: sessionCookies.has('tiktok'),
      count: sessionCookies.get('tiktok')?.count ?? 0,
      updatedAt: sessionCookies.get('tiktok')?.updatedAt,
    },
    instagram: {
      connected: sessionCookies.has('instagram'),
      count: sessionCookies.get('instagram')?.count ?? 0,
      updatedAt: sessionCookies.get('instagram')?.updatedAt,
    },
  };
}

export async function getYtdlpStatus(): Promise<{
  available: boolean;
  version: string;
  cookies: Record<PlatformType, { connected: boolean; count: number; updatedAt?: number }>;
}> {
  const bin = await ensureYtdlpBinary();
  return {
    available: Boolean(bin),
    version: cachedVersion || '',
    cookies: getCookieStatus(),
  };
}

async function withTempCookieFile<T>(
  platform: PlatformType | undefined,
  fn: (cookiePath: string | null) => Promise<T>
): Promise<T> {
  if (!platform) return fn(null);
  const entry = sessionCookies.get(platform);
  if (!entry) return fn(null);

  ensureDir(COOKIES_DIR);
  const cookiePath = path.join(COOKIES_DIR, `${platform}_${crypto.randomUUID()}.txt`);
  await fs.promises.writeFile(cookiePath, entry.netscapeText, { mode: 0o600 });
  try {
    return await fn(cookiePath);
  } finally {
    if (fs.existsSync(cookiePath)) {
      fs.unlink(cookiePath, () => {});
    }
  }
}

export function validateExternalMediaTargetUrl(rawUrl: string): string {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid target URL.');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Only HTTP/HTTPS URLs are supported.');
  }
  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^fc|^fd|^fe80/i.test(host)
  ) {
    throw new Error('Blocked internal URL.');
  }
  const allowedHosts = [
    'youtube.com',
    'youtu.be',
    'tiktok.com',
    'vm.tiktok.com',
    'vt.tiktok.com',
    'instagram.com',
    'instagr.am',
  ];
  const ok = allowedHosts.some((d) => host === d || host.endsWith(`.${d}`));
  if (!ok) {
    throw new Error('Target URL must be from YouTube, TikTok, or Instagram.');
  }
  return parsed.toString();
}

const MAX_STDOUT_BYTES = 32 * 1024 * 1024; // 32 MB cap

function killProcessTree(proc: ReturnType<typeof spawn>): void {
  const pid = proc.pid;
  if (pid && process.platform !== 'win32') {
    try {
      process.kill(-pid, 'SIGKILL');
      return;
    } catch {
      // fall through to direct kill
    }
  }
  try {
    proc.kill('SIGKILL');
  } catch {
    // ignore
  }
}

export interface YtdlpProgressInfo {
  downloadedBytes: number;
  totalBytes: number;
  speedBps: number;
}

export async function runYtdlpCommand(
  args: string[],
  options: {
    platform?: PlatformType;
    signal?: AbortSignal;
    timeoutMs?: number;
    stallTimeoutMs?: number;
    onProgress?: (info: YtdlpProgressInfo) => void;
  } = {}
): Promise<{ stdout: string; stderr: string }> {
  const bin = await ensureYtdlpBinary();
  if (!bin) {
    throw new Error('yt-dlp engine is unavailable in this runtime.');
  }
  if (options.signal?.aborted) {
    throw createAbortError();
  }

  return withTempCookieFile(options.platform, (cookiePath) => {
    const finalArgs = [...bin.prefixArgs, '--no-warnings', '--no-call-home'];
    if (options.onProgress) {
      finalArgs.push(
        '--newline',
        '--progress',
        '--progress-template',
        'download:MBA_PROG|%(progress.downloaded_bytes)s|%(progress.total_bytes)s|%(progress.total_bytes_estimate)s|%(progress.speed)s'
      );
    } else {
      finalArgs.push('--no-progress');
    }
    if (cookiePath) {
      finalArgs.push('--cookies', cookiePath);
    }
    finalArgs.push(...args);

    return new Promise((resolve, reject) => {
      const proc = spawn(bin.cmd, finalArgs, {
        stdio: ['ignore', 'pipe', 'pipe'],
        detached: process.platform !== 'win32',
      });

      const stdoutChunks: Buffer[] = [];
      let stdoutBytes = 0;
      let stdoutOverflow = false;
      let lineCarry = '';
      let stderrText = '';
      let settled = false;

      const finish = (err?: Error, result?: { stdout: string; stderr: string }) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (stallTimer) clearTimeout(stallTimer);
        options.signal?.removeEventListener('abort', onAbort);
        if (err) reject(err);
        else resolve(result!);
      };

      const timeoutMs = options.timeoutMs ?? 60_000;
      const stallTimeoutMs = options.stallTimeoutMs ?? (options.onProgress ? 60_000 : 0);

      let stallTimer: NodeJS.Timeout | null = null;
      const resetStallTimer = () => {
        if (!stallTimeoutMs) return;
        if (stallTimer) clearTimeout(stallTimer);
        stallTimer = setTimeout(() => {
          killProcessTree(proc);
          finish(new Error(`yt-dlp stalled (no progress for ${Math.round(stallTimeoutMs / 1000)}s)`));
        }, stallTimeoutMs);
      };
      resetStallTimer();

      const timer = setTimeout(() => {
        killProcessTree(proc);
        finish(new Error('yt-dlp timed out'));
      }, timeoutMs);

      const onAbort = () => {
        killProcessTree(proc);
        finish(createAbortError());
      };
      options.signal?.addEventListener('abort', onAbort, { once: true });

      const parseProgressLine = (line: string) => {
        if (!options.onProgress) return false;
        const trimmed = line.trim();
        if (!trimmed.startsWith('MBA_PROG|')) return false;
        const parts = trimmed.split('|');
        const dl = Number.parseFloat(parts[1] || '0');
        const totRaw = Number.parseFloat(parts[2] || '0');
        const estRaw = Number.parseFloat(parts[3] || '0');
        const spd = Number.parseFloat(parts[4] || '0');
        const downloadedBytes = Number.isFinite(dl) && dl > 0 ? Math.round(dl) : 0;
        const totalBytes =
          Number.isFinite(totRaw) && totRaw > 0
            ? Math.round(totRaw)
            : Number.isFinite(estRaw) && estRaw > 0
              ? Math.round(estRaw)
              : 0;
        const speedBps = Number.isFinite(spd) && spd > 0 ? Math.round(spd) : 0;
        resetStallTimer();
        options.onProgress({ downloadedBytes, totalBytes, speedBps });
        return true;
      };

      proc.stdout?.on('data', (chunk: Buffer) => {
        resetStallTimer();
        if (options.onProgress) {
          const text = lineCarry + chunk.toString('utf8');
          const lines = text.split(/\r?\n/);
          lineCarry = lines.pop() || '';
          const nonProgress: string[] = [];
          for (const line of lines) {
            if (!parseProgressLine(line)) {
              nonProgress.push(line);
            }
          }
          if (nonProgress.length > 0 && !stdoutOverflow) {
            const buf = Buffer.from(`${nonProgress.join('\n')}\n`, 'utf8');
            stdoutBytes += buf.length;
            if (stdoutBytes > MAX_STDOUT_BYTES) {
              stdoutOverflow = true;
              killProcessTree(proc);
              finish(new Error('yt-dlp output exceeded maximum buffer limit (32 MB).'));
              return;
            }
            stdoutChunks.push(buf);
          }
          return;
        }

        if (stdoutOverflow) return;
        stdoutBytes += chunk.length;
        if (stdoutBytes > MAX_STDOUT_BYTES) {
          stdoutOverflow = true;
          killProcessTree(proc);
          finish(new Error('yt-dlp output exceeded maximum buffer limit (32 MB).'));
          return;
        }
        stdoutChunks.push(chunk);
      });

      proc.stderr?.on('data', (chunk: Buffer) => {
        const text = chunk.toString('utf8');
        // Keep stall watchdog alive while ffmpeg is actively muxing/extracting
        if (/frame=|Merging|\[ExtractAudio\]|\[Merger\]|\[download\]/i.test(text)) {
          resetStallTimer();
        }
        stderrText = (stderrText + text).slice(-4000);
      });

      proc.on('error', (err) => {
        finish(err);
      });

      proc.on('close', (code) => {
        if (lineCarry && options.onProgress) {
          parseProgressLine(lineCarry);
        }
        if (options.signal?.aborted) {
          finish(createAbortError());
          return;
        }
        if (stdoutOverflow) return;
        const stdoutText = Buffer.concat(stdoutChunks).toString('utf8');
        if (code === 0) {
          finish(undefined, { stdout: stdoutText, stderr: stderrText });
        } else {
          const reason =
            stderrText
              .split(/\r?\n/)
              .map((l) => l.trim())
              .filter(Boolean)
              .slice(-2)
              .join(' | ') || `yt-dlp exit code ${code}`;
          finish(new Error(reason));
        }
      });
    });
  });
}

export async function runYtdlpJson<T = Record<string, any>>(
  targetUrlOrQuery: string,
  extraArgs: string[] = [],
  options: {
    platform?: PlatformType;
    signal?: AbortSignal;
    timeoutMs?: number;
  } = {}
): Promise<T> {
  const { stdout } = await runYtdlpCommand(
    ['--dump-single-json', '--skip-download', ...extraArgs, targetUrlOrQuery],
    options
  );
  const parsed = JSON.parse(stdout) as T;
  return parsed;
}

export function buildYtdlpFormatSelector(
  quality: YouTubeQuality = '2160p',
  format: YouTubeFormat = 'mp4',
  platform?: PlatformType
): string {
  const maxHeight = parseInt(quality.replace('p', ''), 10) || 2160;
  if (format === 'mp3' || format === 'm4a') {
    return 'bestaudio/best';
  }
  if (format === 'webm') {
    return `bestvideo[height<=${maxHeight}][ext=webm]+bestaudio[ext=webm]/bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}]/best`;
  }
  // Vertical Reels/TikToks are 1080x1920 (height = 1920, width = 1080).
  // Allow up to 1920px height when selecting "1080p" so true Full-HD DASH streams are never skipped!
  if (platform === 'instagram' || platform === 'tiktok') {
    const shortSideCap = Math.min(maxHeight, 1080);
    const longSideCap = Math.max(maxHeight, 1920);
    return [
      `bestvideo[width<=${shortSideCap}][height<=${longSideCap}][vcodec^=avc1]+bestaudio[ext=m4a]`,
      `bestvideo[width<=${shortSideCap}][height<=${longSideCap}][vcodec^=vp9]+bestaudio`,
      `bestvideo[width<=${shortSideCap}][height<=${longSideCap}]+bestaudio`,
      `bestvideo[height>=720]+bestaudio`,
      `best[height>=720]`,
      `bestvideo+bestaudio`,
      `best`,
    ].join('/');
  }
  // Pick true highest resolution stream up to maxHeight (supports 4K/1440p/1080p original quality)
  if (maxHeight > 1080) {
    return `bestvideo[height<=${maxHeight}]+bestaudio/bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/best[height<=${maxHeight}]/best`;
  }
  return `bestvideo[height<=${maxHeight}][vcodec^=avc1]+bestaudio[ext=m4a]/bestvideo[height<=${maxHeight}][ext=mp4]+bestaudio[ext=m4a]/bestvideo[height<=${maxHeight}]+bestaudio/best[height<=${maxHeight}]/best`;
}

export async function downloadWithYtdlpToFile(
  targetUrl: string,
  destPath: string,
  options: {
    platform?: PlatformType;
    quality?: YouTubeQuality;
    format?: YouTubeFormat;
    signal?: AbortSignal;
    timeoutMs?: number;
    stallTimeoutMs?: number;
    onProgress?: (info: YtdlpProgressInfo) => void;
  } = {}
): Promise<string> {
  const safeUrl = validateExternalMediaTargetUrl(targetUrl);
  const format = options.format || 'mp4';
  const quality = options.quality || '1080p';
  const selector = buildYtdlpFormatSelector(quality, format, options.platform);

  // Avoid passing a `.part` suffix directly to yt-dlp (yt-dlp treats `.part` as its own temp extension).
  const dir = path.dirname(destPath);
  const rawName = path.basename(destPath);
  const strippedPart = rawName.endsWith('.part') ? rawName.slice(0, -5) : rawName;
  const stem = path.basename(strippedPart, path.extname(strippedPart));
  const ytdlpOutBase = path.join(dir, `${stem}.ytdlp_${process.pid}_${Math.random().toString(36).slice(2, 6)}`);
  const ytdlpOutTemplate = `${ytdlpOutBase}.%(ext)s`;

  const args: string[] = [
    '-f',
    selector,
    '--no-playlist',
    '--concurrent-fragments',
    '4',
    '-o',
    ytdlpOutTemplate,
  ];

  // Use dynamically resolved FFmpeg binary (supports system /usr/bin/ffmpeg AND bundled ffmpeg-static)
  if (FFMPEG_BIN) {
    args.push('--ffmpeg-location', FFMPEG_BIN);
  }

  if (options.platform === 'youtube') {
    args.push('--extractor-args', 'youtube:player_client=ios,android,web');
  }

  if (format === 'mp3' || format === 'm4a') {
    args.push('-x', '--audio-format', format, '--audio-quality', '0');
  } else {
    args.push('--merge-output-format', format === 'webm' ? 'webm' : 'mp4');
  }

  args.push(safeUrl);

  const prefix = path.basename(ytdlpOutBase);
  const cleanupStrayTemp = () => {
    try {
      for (const f of fs.readdirSync(dir)) {
        if (f.startsWith(`${prefix}.`) && (f.endsWith('.part') || f.endsWith('.ytdl'))) {
          fs.unlink(path.join(dir, f), () => {});
        }
      }
    } catch {
      // ignore cleanup errors
    }
  };

  try {
    await runYtdlpCommand(args, {
      platform: options.platform,
      signal: options.signal,
      timeoutMs: options.timeoutMs ?? 4 * 60 * 1000,
      stallTimeoutMs: options.stallTimeoutMs ?? 60_000,
      onProgress: options.onProgress,
    });

    const preferred = `${ytdlpOutBase}.${format}`;
    if (fs.existsSync(preferred)) {
      await fs.promises.rename(preferred, destPath);
      return destPath;
    }

    // Fallback: pick any non-temp file produced with our unique prefix
    const produced = fs
      .readdirSync(dir)
      .filter((f) => f.startsWith(`${prefix}.`) && !f.endsWith('.part') && !f.endsWith('.ytdl') && !f.endsWith('.temp'));
    if (produced.length > 0) {
      const picked = path.join(dir, produced[0]);
      await fs.promises.rename(picked, destPath);
      return destPath;
    }

    if (fs.existsSync(destPath)) return destPath;
    throw new Error('yt-dlp did not produce an output file.');
  } finally {
    cleanupStrayTemp();
  }
}
