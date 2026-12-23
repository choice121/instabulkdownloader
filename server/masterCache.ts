import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { normalizeMasteringOptions } from './mediaMaster';
import type { MasteringOptions } from '../src/types/instagram';

const MASTER_CACHE_DIR = path.join(os.tmpdir(), 'mba-master-cache');
const MAX_CACHE_BYTES = 1200 * 1024 * 1024; // 1.2 GB cap
const MAX_CACHE_AGE_MS = 6 * 60 * 60 * 1000; // 6 hours TTL

let pruneInFlight = false;

function ensureCacheDirSync(): void {
  if (!fs.existsSync(MASTER_CACHE_DIR)) {
    fs.mkdirSync(MASTER_CACHE_DIR, { recursive: true, mode: 0o700 });
  }
}

const VOLATILE_QUERY_PARAMS = new Set([
  'oh',
  'oe',
  'signature',
  'sig',
  'lsig',
  'lsparams',
  'expire',
  'expires',
  'exp',
  'token',
  'tk',
  'ts',
  'policy',
  'key-pair-id',
  'hdnea',
  'efg',
  'ccb',
  'vs',
  'hash',
  'mac',
  'x-amz-algorithm',
  'x-amz-credential',
  'x-amz-date',
  'x-amz-expires',
  'x-amz-security-token',
  'x-amz-signature',
  'x-amz-signedheaders',
  'x-goog-algorithm',
  'x-goog-credential',
  'x-goog-date',
  'x-goog-expires',
  'x-goog-signature',
  'x-goog-signedheaders',
  '_nc_ht',
  '_nc_cat',
  '_nc_oc',
  '_nc_ohc',
  '_nc_gid',
  '_nc_sid',
  '_nc_ss',
  '_nc_zt',
  '_nc_eui2',
  '_nc_ad',
  '_nc_pt',
  'bytestart',
  'byteend',
  'range',
  'rn',
  'rbuf',
  'btag',
  'a',
  'l',
  'rc',
  'sp',
  'sv',
  'sr',
  'se',
  'st',
]);

/**
 * Strips rotating signed CDN query parameters so identical media files keep a stable
 * cache key even after URL tokens expire and refresh. Internal `/api/v1/ytdlp/stream`
 * URLs preserve all parameters because they identify video, quality, and format.
 */
export function canonicalizeMediaCacheUrl(rawUrl: string): string {
  const trimmed = String(rawUrl || '').trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('/api/v1/ytdlp/stream?')) {
    return trimmed;
  }
  try {
    const parsed = new URL(trimmed);
    const kept: Array<[string, string]> = [];
    for (const [key, value] of parsed.searchParams.entries()) {
      const lower = key.toLowerCase();
      if (VOLATILE_QUERY_PARAMS.has(lower)) continue;
      if (lower.startsWith('x-amz-') || lower.startsWith('x-goog-') || lower.startsWith('_nc_')) continue;
      kept.push([key, value]);
    }
    kept.sort((a, b) => a[0].localeCompare(b[0]) || a[1].localeCompare(b[1]));
    const cleanParams = new URLSearchParams();
    for (const [k, v] of kept) cleanParams.append(k, v);
    const qs = cleanParams.toString();
    return `${parsed.protocol}//${parsed.hostname.toLowerCase()}${parsed.pathname}${qs ? `?${qs}` : ''}`;
  } catch {
    return trimmed;
  }
}

export async function linkOrCopyFile(srcPath: string, destPath: string): Promise<void> {
  if (fs.existsSync(destPath)) {
    await fs.promises.unlink(destPath).catch(() => {});
  }
  try {
    await fs.promises.link(srcPath, destPath);
  } catch {
    await fs.promises.copyFile(srcPath, destPath);
  }
}

export function buildMasterCacheKey(input: {
  url: string;
  ext: string;
  mastering?: Partial<MasteringOptions>;
  subtitlesText?: string;
}): string {
  const safeExt = (input.ext || 'mp4').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const normalized = normalizeMasteringOptions(input.mastering);
  const subHash = input.subtitlesText
    ? crypto.createHash('sha1').update(input.subtitlesText).digest('hex').slice(0, 16)
    : '';
  const payload = JSON.stringify({
    v: 2,
    url: canonicalizeMediaCacheUrl(input.url),
    ext: safeExt,
    mastering: normalized,
    subHash,
  });
  return crypto.createHash('sha256').update(payload).digest('hex');
}

function getCacheFilePath(key: string, ext: string): string {
  const safeKey = key.replace(/[^a-f0-9]/gi, '').slice(0, 64);
  const safeExt = (ext || 'bin').replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return path.join(MASTER_CACHE_DIR, `${safeKey}.${safeExt}`);
}

export async function getCachedMasterFile(
  key: string,
  ext: string
): Promise<{ filePath: string; size: number } | null> {
  try {
    const filePath = getCacheFilePath(key, ext);
    const stat = await fs.promises.stat(filePath).catch(() => null);
    if (!stat || !stat.isFile() || stat.size <= 0) return null;

    if (Date.now() - stat.mtimeMs > MAX_CACHE_AGE_MS) {
      await fs.promises.unlink(filePath).catch(() => {});
      return null;
    }

    // Touch mtime to keep active items warm in LRU
    const now = new Date();
    await fs.promises.utimes(filePath, now, now).catch(() => {});
    return { filePath, size: stat.size };
  } catch {
    return null;
  }
}

async function pruneMasterCache(): Promise<void> {
  if (pruneInFlight) return;
  pruneInFlight = true;
  try {
    if (!fs.existsSync(MASTER_CACHE_DIR)) return;
    const names = await fs.promises.readdir(MASTER_CACHE_DIR);
    const now = Date.now();
    const entries: Array<{ filePath: string; size: number; mtimeMs: number }> = [];

    for (const name of names) {
      if (name.endsWith('.tmp')) {
        const tmpPath = path.join(MASTER_CACHE_DIR, name);
        const st = await fs.promises.stat(tmpPath).catch(() => null);
        if (st && now - st.mtimeMs > 10 * 60 * 1000) {
          await fs.promises.unlink(tmpPath).catch(() => {});
        }
        continue;
      }
      const filePath = path.join(MASTER_CACHE_DIR, name);
      const st = await fs.promises.stat(filePath).catch(() => null);
      if (!st || !st.isFile()) continue;
      if (now - st.mtimeMs > MAX_CACHE_AGE_MS || st.size === 0) {
        await fs.promises.unlink(filePath).catch(() => {});
        continue;
      }
      entries.push({ filePath, size: st.size, mtimeMs: st.mtimeMs });
    }

    let totalBytes = entries.reduce((sum, e) => sum + e.size, 0);
    if (totalBytes <= MAX_CACHE_BYTES) return;

    entries.sort((a, b) => a.mtimeMs - b.mtimeMs);
    for (const entry of entries) {
      if (totalBytes <= MAX_CACHE_BYTES * 0.85) break;
      await fs.promises.unlink(entry.filePath).catch(() => {});
      totalBytes -= entry.size;
    }
  } catch {
    // ignore background cache prune errors
  } finally {
    pruneInFlight = false;
  }
}

export async function storeMasterCacheFile(
  key: string,
  ext: string,
  sourceFilePath: string
): Promise<void> {
  try {
    ensureCacheDirSync();
    const stat = await fs.promises.stat(sourceFilePath).catch(() => null);
    if (!stat || stat.size <= 0 || stat.size > 350 * 1024 * 1024) return;

    const destPath = getCacheFilePath(key, ext);
    if (fs.existsSync(destPath)) return;

    const tmpPath = `${destPath}.${process.pid}.${Math.random().toString(36).slice(2, 8)}.tmp`;
    await linkOrCopyFile(sourceFilePath, tmpPath);
    await fs.promises.rename(tmpPath, destPath);
    void pruneMasterCache();
  } catch {
    // non-fatal if cache write fails
  }
}
