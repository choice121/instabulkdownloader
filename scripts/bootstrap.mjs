import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import os from 'node:os';
import path from 'node:path';

const quiet = process.argv.includes('--quiet');
const log = (...args) => {
  if (!quiet) console.log('[bootstrap]', ...args);
};
const warn = (...args) => {
  console.warn('[bootstrap]', ...args);
};

const require = createRequire(import.meta.url);

function probe(cmd, args = ['-version']) {
  try {
    const out = execFileSync(cmd, args, {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
      timeout: 5000,
    });
    return out.split(/\r?\n/)[0]?.trim() || 'ok';
  } catch {
    return null;
  }
}

function findFirst(candidates) {
  for (const c of candidates) {
    if (!c) continue;
    try {
      if (fs.existsSync(c)) return c;
    } catch {
      // ignore
    }
  }
  return null;
}

function getBundled(pkgName, isFfprobe = false) {
  try {
    const mod = require(pkgName);
    const p = isFfprobe ? mod?.path : mod;
    return typeof p === 'string' && fs.existsSync(p) ? p : null;
  } catch {
    return null;
  }
}

async function ensureYtdlp() {
  const sys = findFirst(['/usr/local/bin/yt-dlp', '/usr/bin/yt-dlp']);
  if (sys && probe(sys, ['--version'])) {
    log('yt-dlp system binary ready:', sys);
    return;
  }
  if (probe('yt-dlp', ['--version'])) {
    log('yt-dlp available on PATH');
    return;
  }

  const binDir = path.join(os.tmpdir(), 'mba-bin');
  const target = path.join(binDir, 'yt-dlp');
  if (fs.existsSync(target) && probe('python3', [target, '--version'])) {
    log('yt-dlp cached binary ready:', target);
    return;
  }

  // Only attempt network bootstrap when explicitly running setup (skip in offline postinstall)
  if (quiet) {
    log('yt-dlp will auto-download on first request.');
    return;
  }

  try {
    fs.mkdirSync(binDir, { recursive: true, mode: 0o700 });
    const res = await fetch('https://github.com/yt-dlp/yt-dlp/releases/latest/download/yt-dlp', {
      headers: { 'User-Agent': 'MediaBulkArchiver-Bootstrap/1.0' },
      signal: AbortSignal.timeout(15_000),
    });
    if (!res.ok) return;
    const buf = Buffer.from(await res.arrayBuffer());
    if (buf.length < 100_000) return;
    fs.writeFileSync(target, buf, { mode: 0o755 });
    const ver = probe('python3', [target, '--version']);
    if (ver) {
      log(`yt-dlp ${ver} installed to ${target}`);
    }
  } catch {
    warn('Could not pre-download yt-dlp right now; server will retry automatically on first request.');
  }
}

async function main() {
  const nodeMajor = Number(process.versions.node.split('.')[0]);
  if (Number.isFinite(nodeMajor) && nodeMajor < 20) {
    warn(`Node.js ${process.versions.node} detected; Node.js 20+ is recommended.`);
  } else {
    log(`Node.js ${process.versions.node} OK`);
  }

  const ffmpegBin =
    findFirst([
      process.env.FFMPEG_PATH,
      '/usr/bin/ffmpeg',
      '/usr/local/bin/ffmpeg',
      '/opt/homebrew/bin/ffmpeg',
      getBundled('ffmpeg-static', false),
    ]) || 'ffmpeg';

  const ffprobeBin =
    findFirst([
      process.env.FFPROBE_PATH,
      '/usr/bin/ffprobe',
      '/usr/local/bin/ffprobe',
      '/opt/homebrew/bin/ffprobe',
      getBundled('ffprobe-static', true),
    ]) || 'ffprobe';

  const ffmpegVer = probe(ffmpegBin);
  const ffprobeVer = probe(ffprobeBin);
  if (ffmpegVer) log(`FFmpeg ready (${ffmpegBin}): ${ffmpegVer}`);
  else warn('FFmpeg binary not found. Install ffmpeg or ensure ffmpeg-static downloaded cleanly.');

  if (ffprobeVer) log(`FFprobe ready (${ffprobeBin}): ${ffprobeVer}`);
  else warn('FFprobe binary not found. Install ffprobe or ensure ffprobe-static downloaded cleanly.');

  const fontFile = findFirst([
    process.env.OVERLAY_FONT_PATH,
    '/usr/share/fonts/truetype/liberation/LiberationSans-Bold.ttf',
    '/usr/share/fonts/truetype/dejavu/DejaVuSans-Bold.ttf',
    '/usr/share/fonts/truetype/freefont/FreeSansBold.ttf',
    '/usr/share/fonts/truetype/noto/NotoSans-Bold.ttf',
    '/System/Library/Fonts/Supplemental/Arial Bold.ttf',
  ]);
  if (fontFile) log('Overlay font ready:', fontFile);
  else log('No system bold TTF font found; text overlays will be skipped until fonts-liberation or OVERLAY_FONT_PATH is set.');

  await ensureYtdlp();

  const hasApifyEnv = Boolean(
    process.env.APIFY_API_TOKENS ||
      process.env.APIFY_API_TOKEN ||
      process.env.APIFY_TOKEN ||
      process.env.VAULT_PASSPHRASE
  );
  log(
    hasApifyEnv
      ? 'Apify credentials/vault env vars detected.'
      : 'No Apify env vars detected (direct yt-dlp/TikTok/YouTube engine still works; add APIFY_API_TOKENS for Instagram).'
  );
}

main().catch((err) => {
  warn('Bootstrap check warning:', err instanceof Error ? err.message : String(err));
});
