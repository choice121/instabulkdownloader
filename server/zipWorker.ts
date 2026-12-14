import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import { apifyPool, type RunStartInfo } from './apifyPool';
import { isAllowedInstagramMediaUrl, resolveInstagramItemsMedia } from './instagramService';
import { isMasteringRequired, masterMediaFile } from './mediaMaster';
import { resolveTikTokNoWatermarkUrls } from './tiktokService';
import { resolveYouTubeMediaUrls } from './youtubeService';
import { downloadWithYtdlpToFile } from './ytdlpEngine';
import { buildArchiveRelativePath, sanitizePathSegment } from '../src/lib/templates';
import type {
  DownloadJobStatus,
  DownloadOptions,
  FailedFileEntry,
  InstagramMediaItem,
} from '../src/types/instagram';

const JOBS_DIR = path.join(os.tmpdir(), 'ibd-zip-jobs');
const JOBS_INDEX_FILE = path.join(JOBS_DIR, 'jobs.json');
if (!fs.existsSync(JOBS_DIR)) {
  fs.mkdirSync(JOBS_DIR, { recursive: true });
}

interface InternalDownloadControl {
  job: DownloadJobStatus;
  filePath: string;
  controller: AbortController;
  runs: RunStartInfo[];
  listeners: Set<(job: DownloadJobStatus) => void>;
  archive?: ZipArchive;
  tempFiles: string[];
}

interface PersistedJobRecord {
  job: DownloadJobStatus;
  filePath: string;
}

const jobRegistry = new Map<string, InternalDownloadControl>();
let persistTimer: NodeJS.Timeout | null = null;

function flushJobsIndexSync() {
  try {
    const records: PersistedJobRecord[] = [];
    for (const entry of jobRegistry.values()) {
      records.push({ job: entry.job, filePath: entry.filePath });
    }
    const tmpFile = `${JOBS_INDEX_FILE}.tmp`;
    fs.writeFileSync(tmpFile, JSON.stringify(records), 'utf8');
    fs.renameSync(tmpFile, JOBS_INDEX_FILE);
  } catch {
    // ignore disk index persistence errors
  }
}

function schedulePersistJobs(immediate = false) {
  if (immediate) {
    if (persistTimer) {
      clearTimeout(persistTimer);
      persistTimer = null;
    }
    flushJobsIndexSync();
    return;
  }
  if (persistTimer) return;
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushJobsIndexSync();
  }, 600);
  persistTimer.unref?.();
}

function restorePersistedJobs() {
  let dirty = false;
  try {
    if (fs.existsSync(JOBS_INDEX_FILE)) {
      const parsed = JSON.parse(fs.readFileSync(JOBS_INDEX_FILE, 'utf8')) as PersistedJobRecord[];
      if (Array.isArray(parsed)) {
        for (const rec of parsed) {
          const j = rec?.job;
          if (!j?.jobId || !/^[a-f0-9-]+$/i.test(j.jobId)) continue;
          const filePath = rec.filePath || path.join(JOBS_DIR, `${j.jobId}.zip`);
          if (j.status === 'ready') {
            if (!fs.existsSync(filePath)) {
              dirty = true;
              continue;
            }
          } else if (j.status === 'processing' || j.status === 'queued') {
            j.status = 'error';
            j.error = 'Server restarted before export finished. Please retry.';
            j.currentLabel = 'Interrupted by restart';
            dirty = true;
          }
          jobRegistry.set(j.jobId, {
            job: j,
            filePath,
            controller: new AbortController(),
            runs: [],
            listeners: new Set(),
            tempFiles: [],
          });
        }
      }
    }
  } catch {
    // ignore corrupt index and fall through to orphan scan
  }

  // Recover any valid completed ZIP files already sitting on disk (e.g. from before persistence was added)
  try {
    const files = fs.readdirSync(JOBS_DIR);
    for (const f of files) {
      const match = f.match(/^([a-f0-9-]{36})\.zip$/i);
      if (!match) continue;
      const jobId = match[1];
      if (jobRegistry.has(jobId)) continue;
      const fullPath = path.join(JOBS_DIR, f);
      const stat = fs.statSync(fullPath);
      if (stat.size < 1024) continue;
      const job: DownloadJobStatus = {
        jobId,
        status: 'ready',
        destination: 'zip',
        totalItems: 1,
        processedItems: 1,
        totalFiles: 1,
        processedFiles: 1,
        failedFiles: 0,
        bytesDownloaded: stat.size,
        speedBps: 0,
        percent: 100,
        currentLabel: 'Ready to save (recovered)',
        fileName: `archive_${jobId.slice(0, 8)}.zip`,
        downloadUrl: `/api/v1/download/${jobId}/file`,
        createdAt: Math.round(stat.mtimeMs || Date.now()),
      };
      jobRegistry.set(jobId, {
        job,
        filePath: fullPath,
        controller: new AbortController(),
        runs: [],
        listeners: new Set(),
        tempFiles: [],
      });
      dirty = true;
    }
  } catch {
    // ignore scan errors
  }

  if (dirty) flushJobsIndexSync();
}

restorePersistedJobs();

function cleanupTempFiles(paths: string[]) {
  for (const p of paths) {
    if (p && fs.existsSync(p)) {
      fs.unlink(p, () => {});
    }
  }
}

// Clean up expired jobs older than 6 hours periodically
setInterval(() => {
  const cutoff = Date.now() - 6 * 60 * 60 * 1000;
  let removed = false;
  for (const [jobId, entry] of jobRegistry.entries()) {
    if (entry.job.createdAt < cutoff) {
      if (entry.filePath && fs.existsSync(entry.filePath)) {
        fs.unlink(entry.filePath, () => {});
      }
      cleanupTempFiles(entry.tempFiles);
      jobRegistry.delete(jobId);
      removed = true;
    }
  }
  if (removed) schedulePersistJobs(true);
}, 15 * 60 * 1000).unref();

function emitJobUpdate(entry: InternalDownloadControl) {
  const isTerminal =
    entry.job.status === 'ready' || entry.job.status === 'error' || entry.job.status === 'cancelled';
  schedulePersistJobs(isTerminal);
  for (const listener of entry.listeners) {
    try {
      listener(entry.job);
    } catch {
      // ignore subscriber errors
    }
  }
}

function escapeCsvCell(val: unknown): string {
  const s = String(val ?? '');
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

function buildMetadataCsv(items: InstagramMediaItem[], includeCaptions: boolean, includeMetadata: boolean): string {
  const headers = ['platform', 'id', 'title', 'type', 'source', 'url'];
  if (includeMetadata) {
    headers.push(
      'taken_at',
      'duration',
      'likes',
      'comments',
      'views',
      'shares',
      'saves',
      'slides_count',
      'owner_or_channel',
      'music_title',
      'music_author'
    );
  }
  if (includeCaptions) {
    headers.push('caption_or_description');
  }

  const rows = [headers.join(',')];
  for (const item of items) {
    const cols: unknown[] = [
      item.platform || 'instagram',
      item.shortcode,
      item.title || '',
      item.type,
      item.source,
      item.url,
    ];
    if (includeMetadata) {
      cols.push(
        item.timestamp,
        item.duration || '',
        item.likes ?? 'hidden',
        item.comments,
        item.views ?? 0,
        item.sharesCount ?? 0,
        item.savesCount ?? 0,
        item.slides.length || 1,
        item.channelName || item.ownerUsername || '',
        item.musicTitle || '',
        item.musicAuthor || ''
      );
    }
    if (includeCaptions) {
      cols.push(item.caption);
    }
    rows.push(cols.map(escapeCsvCell).join(','));
  }

  return rows.join('\n');
}

function buildMetadataJson(items: InstagramMediaItem[], includeCaptions: boolean, includeMetadata: boolean): string {
  const exported = items.map((item) => {
    const entry: Record<string, unknown> = {
      platform: item.platform || 'instagram',
      id: item.id,
      shortcode: item.shortcode,
      title: item.title || null,
      type: item.type,
      source: item.source,
      url: item.url,
    };
    if (includeCaptions) {
      entry.caption = item.caption;
    }
    if (includeMetadata) {
      entry.timestamp = item.timestamp;
      entry.duration = item.duration || null;
      entry.likes = item.likes;
      entry.comments = item.comments;
      entry.views = item.views ?? null;
      entry.shares = item.sharesCount ?? null;
      entry.saves = item.savesCount ?? null;
      entry.musicTitle = item.musicTitle || null;
      entry.musicAuthor = item.musicAuthor || null;
      entry.width = item.width ?? null;
      entry.height = item.height ?? null;
      entry.slidesCount = item.slides.length || 1;
      entry.ownerOrChannel = item.channelName || item.ownerUsername || null;
      entry.mediaUrls =
        item.slides.length > 0
          ? item.slides.map((s) => s.videoUrl || s.displayUrl)
          : [item.downloadUrl || item.videoUrl || item.displayUrl];
    }
    return entry;
  });
  return JSON.stringify(exported, null, 2);
}

interface MediaDownloadTask {
  archivePath: string;
  remoteUrl: string;
  itemId: string;
  itemIndex: number;
  label: string;
  ext: string;
  subtitlesText?: string;
}

function makeUniquePath(used: Set<string>, candidate: string): string {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const parsed = path.posix.parse(candidate);
  let counter = 2;
  while (true) {
    const attempt = path.posix.join(parsed.dir, `${parsed.name}_${counter}${parsed.ext}`);
    if (!used.has(attempt)) {
      used.add(attempt);
      return attempt;
    }
    counter += 1;
  }
}

function buildFileTasks(items: InstagramMediaItem[], options: DownloadOptions): MediaDownloadTask[] {
  const tasks: MediaDownloadTask[] = [];
  const usedPaths = new Set<string>();
  const ytFormat = options.ytFormat || 'mp4';
  const isYtAudioOnly = ytFormat === 'mp3' || ytFormat === 'm4a';
  const templateOpts = {
    template: options.pathTemplate,
    organizeFolders: options.organizeFolders,
  };

  items.forEach((item, idx) => {
    const selectedSlides = options.slideSelections?.[item.id];
    const hasSlideFilter = Array.isArray(selectedSlides) && selectedSlides.length > 0;
    const pushTask = (
      archivePath: string,
      remoteUrl: string,
      ext: string,
      includeSub = false
    ) => {
      tasks.push({
        archivePath,
        remoteUrl,
        itemId: item.id,
        itemIndex: idx,
        label: path.posix.basename(archivePath),
        ext,
        subtitlesText: includeSub ? item.subtitlesText : undefined,
      });
    };

    if (item.platform === 'youtube') {
      const mediaUrl = item.downloadUrl || item.videoUrl;
      if (mediaUrl) {
        const archivePath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, ytFormat, { ...templateOpts, isAudio: isYtAudioOnly })
        );
        pushTask(archivePath, mediaUrl, ytFormat, true);
      }

      if (options.includeThumbnails && item.displayUrl) {
        const thumbPath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, 'jpg', {
            ...templateOpts,
            suffix: 'thumb',
            typeOverride: 'thumbnails',
          })
        );
        pushTask(thumbPath, item.displayUrl, 'jpg');
      }
      return;
    }

    if (item.platform === 'tiktok') {
      if (options.tiktokAudioOnly) {
        if (item.audioUrl) {
          const audioPath = makeUniquePath(
            usedPaths,
            buildArchiveRelativePath(item, idx, 'mp3', {
              ...templateOpts,
              suffix: 'sound',
              isAudio: true,
            })
          );
          pushTask(audioPath, item.audioUrl, 'mp3');
        }
      } else if (item.slides.length > 0) {
        item.slides.forEach((slide, sIdx) => {
          if (hasSlideFilter && !selectedSlides.includes(sIdx)) return;
          if (!slide.displayUrl) return;
          const slidePath = makeUniquePath(
            usedPaths,
            buildArchiveRelativePath(item, idx, 'jpg', {
              ...templateOpts,
              slideIndex: sIdx,
            })
          );
          pushTask(slidePath, slide.displayUrl, 'jpg');
        });
      } else {
        const videoSrc = item.downloadUrl || item.videoUrl;
        if (videoSrc) {
          const videoPath = makeUniquePath(
            usedPaths,
            buildArchiveRelativePath(item, idx, 'mp4', {
              ...templateOpts,
              suffix: 'clean',
            })
          );
          pushTask(videoPath, videoSrc, 'mp4', true);
        }
      }

      if (options.includeSounds && !options.tiktokAudioOnly && item.audioUrl) {
        const soundPath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, 'mp3', {
            ...templateOpts,
            suffix: 'sound',
            isAudio: true,
          })
        );
        pushTask(soundPath, item.audioUrl, 'mp3');
      }

      if (options.includeThumbnails && item.displayUrl) {
        const coverPath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, 'jpg', {
            ...templateOpts,
            suffix: 'cover',
            typeOverride: 'thumbnails',
          })
        );
        pushTask(coverPath, item.displayUrl, 'jpg');
      }
      return;
    }

    // Instagram media tasks
    if (item.slides.length > 0) {
      item.slides.forEach((slide, sIdx) => {
        if (hasSlideFilter && !selectedSlides.includes(sIdx)) return;
        const remoteUrl = slide.isVideo && slide.videoUrl ? slide.videoUrl : slide.displayUrl;
        if (!remoteUrl) return;
        const ext = slide.isVideo ? 'mp4' : 'jpg';
        const slidePath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, ext, {
            ...templateOpts,
            slideIndex: sIdx,
          })
        );
        pushTask(slidePath, remoteUrl, ext, slide.isVideo);
      });
    } else {
      const isVid = item.type === 'video' && Boolean(item.videoUrl);
      const remoteUrl = isVid ? item.videoUrl! : item.displayUrl;
      if (remoteUrl) {
        const ext = isVid ? 'mp4' : 'jpg';
        const mediaPath = makeUniquePath(
          usedPaths,
          buildArchiveRelativePath(item, idx, ext, templateOpts)
        );
        pushTask(mediaPath, remoteUrl, ext, isVid);
      }
    }
  });

  return tasks;
}

async function streamMediaToFile(
  rawUrl: string,
  destPath: string,
  signal: AbortSignal,
  onChunk: (bytes: number) => void
): Promise<void> {
  if (rawUrl.startsWith('/api/v1/ytdlp/stream?')) {
    const q = new URLSearchParams(rawUrl.split('?')[1] || '');
    const targetUrl = q.get('url') || '';
    const platform = (q.get('platform') || 'youtube') as 'youtube' | 'tiktok' | 'instagram';
    const quality = (q.get('quality') || '1080p') as any;
    const format = (q.get('format') || 'mp4') as any;
    const outFile = await downloadWithYtdlpToFile(targetUrl, destPath, {
      platform,
      quality,
      format,
      signal,
    });
    if (outFile !== destPath && fs.existsSync(outFile)) {
      await fs.promises.rename(outFile, destPath);
    }
    const stat = await fs.promises.stat(destPath);
    onChunk(stat.size);
    return;
  }

  const parsed = isAllowedInstagramMediaUrl(rawUrl);
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 3; attempt++) {
    if (signal.aborted) {
      const err = new Error('Download cancelled');
      err.name = 'AbortError';
      throw err;
    }
    try {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
      };
      if (
        /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
          parsed.hostname
        )
      ) {
        headers.Referer = 'https://www.tiktok.com/';
      }

      const res = await fetch(parsed.toString(), { headers, signal });
      if (!res.ok || !res.body) {
        throw new Error(`CDN HTTP ${res.status}`);
      }
      const cType = (res.headers.get('content-type') || '').toLowerCase();
      if (cType.includes('text/html') || cType.includes('application/xhtml')) {
        throw new Error('Source URL returned HTML instead of media');
      }

      let attemptBytes = 0;
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          attemptBytes += chunk.length;
          onChunk(chunk.length);
          callback(null, chunk);
        },
      });

      const writeStream = fs.createWriteStream(destPath);
      await pipeline(Readable.fromWeb(res.body as never), meter, writeStream, { signal });
      return;
    } catch (err) {
      if (signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        if (fs.existsSync(destPath)) fs.unlink(destPath, () => {});
        throw err;
      }
      if (fs.existsSync(destPath)) fs.unlink(destPath, () => {});
      lastError = err instanceof Error ? err : new Error(String(err));
      if (attempt < 2) {
        await new Promise((r) => setTimeout(r, 400 * (attempt + 1)));
      }
    }
  }

  throw lastError || new Error('Failed to download media stream');
}

export function startDownloadJob(items: InstagramMediaItem[], options: DownloadOptions): DownloadJobStatus {
  const jobId = crypto.randomUUID();
  const baseZipName = sanitizePathSegment(options.zipName.replace(/\.(zip|json|csv)$/i, ''), 'media_archive');
  const controller = new AbortController();
  const runs: RunStartInfo[] = [];
  const listeners = new Set<(job: DownloadJobStatus) => void>();

  if (options.metadataOnly) {
    const isCsvOnly = options.includeCsv && !options.includeCaptions && !options.includeMetadata;
    const ext = isCsvOnly ? 'csv' : 'json';
    const fileName = `${baseZipName}_metadata.${ext}`;
    const targetPath = path.resolve(JOBS_DIR, `${jobId}.${ext}`);
    if (!targetPath.startsWith(JOBS_DIR + path.sep)) {
      throw new Error('Invalid output path');
    }

    const content = isCsvOnly
      ? buildMetadataCsv(items, true, true)
      : buildMetadataJson(items, options.includeCaptions || true, options.includeMetadata || true);

    fs.writeFileSync(targetPath, content, 'utf8');
    const status: DownloadJobStatus = {
      jobId,
      status: 'ready',
      destination: 'metadata',
      totalItems: items.length,
      processedItems: items.length,
      totalFiles: 1,
      processedFiles: 1,
      failedFiles: 0,
      failures: [],
      bytesDownloaded: Buffer.byteLength(content, 'utf8'),
      speedBps: 0,
      percent: 100,
      currentLabel: 'Metadata ready',
      fileName,
      isMetadataOnly: true,
      downloadUrl: `/api/v1/download/${jobId}/file`,
      createdAt: Date.now(),
    };
    jobRegistry.set(jobId, {
      job: status,
      filePath: targetPath,
      controller,
      runs,
      listeners,
      tempFiles: [],
    });
    return status;
  }

  const fileName = `${baseZipName}.zip`;
  const zipPath = path.resolve(JOBS_DIR, `${jobId}.zip`);
  if (!zipPath.startsWith(JOBS_DIR + path.sep)) {
    throw new Error('Invalid output path');
  }

  const hasYouTube = items.some((i) => i.platform === 'youtube') || options.platform === 'youtube';
  const hasTikTokMissing =
    !options.tiktokAudioOnly &&
    items.some((i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl);
  const hasInstagramMissing = items.some(
    (i) =>
      (i.platform === 'instagram' || !i.platform) &&
      i.slides.length === 0 &&
      !i.videoUrl &&
      /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(i.url)
  );

  const status: DownloadJobStatus = {
    jobId,
    status: 'processing',
    destination: 'zip',
    totalItems: items.length,
    processedItems: 0,
    totalFiles: items.length,
    processedFiles: 0,
    failedFiles: 0,
    failures: [],
    bytesDownloaded: 0,
    speedBps: 0,
    percent: 2,
    currentLabel: hasYouTube
      ? 'Resolving YouTube streams…'
      : hasTikTokMissing
        ? 'Extracting watermark-free TikTok streams…'
        : hasInstagramMissing
          ? 'Extracting Instagram HD video & carousel streams…'
          : 'Initializing zero-compression streaming ZIP…',
    fileName,
    createdAt: Date.now(),
  };

  const entry: InternalDownloadControl = {
    job: status,
    filePath: zipPath,
    controller,
    runs,
    listeners,
    tempFiles: [],
  };
  jobRegistry.set(jobId, entry);
  schedulePersistJobs(true);

  void processZipJob(entry, items, options, hasYouTube, hasTikTokMissing, hasInstagramMissing);

  return status;
}

async function processZipJob(
  entry: InternalDownloadControl,
  items: InstagramMediaItem[],
  options: DownloadOptions,
  hasYouTube: boolean,
  hasTikTokMissing: boolean,
  hasInstagramMissing: boolean
): Promise<void> {
  const { job, filePath: zipPath, controller, runs, tempFiles } = entry;
  const startedAt = Date.now();
  const onRunStart = (info: RunStartInfo) => runs.push(info);
  let lastEmitAt = 0;
  const throttledEmit = (force = false) => {
    const now = Date.now();
    if (force || now - lastEmitAt >= 200) {
      lastEmitAt = now;
      emitJobUpdate(entry);
    }
  };

  try {
    const output = fs.createWriteStream(zipPath);
    // STORE mode (level 0): already-compressed MP4/JPG/MP3 stream instantly with ~0 CPU
    const archive = new ZipArchive({ store: true });
    entry.archive = archive;

    const finishPromise = new Promise<void>((resolve, reject) => {
      output.on('close', () => resolve());
      output.on('error', (err: Error) => reject(err));
      archive.on('error', (err: Error) => reject(err));
    });
    finishPromise.catch(() => {});

    archive.pipe(output);

    let workingItems = items;
    const progressBase = hasYouTube || hasTikTokMissing || hasInstagramMissing ? 35 : 0;

    if (hasYouTube && !controller.signal.aborted) {
      const ytItems = workingItems.filter((i) => i.platform === 'youtube' && !i.downloadUrl);
      if (ytItems.length > 0) {
        const resolvedMap = await resolveYouTubeMediaUrls(
          ytItems,
          options.ytQuality || '1080p',
          options.ytFormat || 'mp4',
          (resolved, total) => {
            job.currentLabel = `Resolving YouTube streams (${resolved}/${total})…`;
            job.percent = Math.min(34, Math.round((resolved / Math.max(1, total)) * 34));
            throttledEmit(true);
          },
          { signal: controller.signal, onRunStart }
        );

        workingItems = workingItems.map((item) => {
          if (item.platform !== 'youtube' || item.downloadUrl) return item;
          const match = resolvedMap.get(item.id) || resolvedMap.get(item.shortcode);
          if (!match) {
            job.failures = [
              ...(job.failures || []),
              {
                itemId: item.id,
                label: item.title || item.shortcode,
                url: item.url,
                reason: 'Could not resolve downloadable YouTube stream',
                archivePath: '',
              },
            ];
            job.failedFiles += 1;
            return item;
          }
          return { ...item, downloadUrl: match };
        });
      }
    }

    if (hasTikTokMissing && !controller.signal.aborted) {
      const ttItems = workingItems.filter(
        (i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl
      );
      if (ttItems.length > 0) {
        const resolvedMap = await resolveTikTokNoWatermarkUrls(
          ttItems,
          (resolved, total) => {
            job.currentLabel = `Resolving watermark-free TikToks (${resolved}/${total})…`;
            job.percent = Math.min(34, Math.round((resolved / Math.max(1, total)) * 34));
            throttledEmit(true);
          },
          { signal: controller.signal, onRunStart }
        );

        workingItems = workingItems.map((item) => {
          if (item.platform !== 'tiktok' || item.downloadUrl || item.videoUrl) return item;
          const match = resolvedMap.get(item.id) || resolvedMap.get(item.shortcode);
          if (!match) {
            job.failures = [
              ...(job.failures || []),
              {
                itemId: item.id,
                label: item.title || item.shortcode,
                url: item.url,
                reason: 'Could not extract watermark-free TikTok stream',
                archivePath: '',
              },
            ];
            job.failedFiles += 1;
            return item;
          }
          return { ...item, downloadUrl: match, videoUrl: match, isWatermarkFree: true };
        });
      }
    }

    if (hasInstagramMissing && !controller.signal.aborted) {
      const igTargets = workingItems.filter(
        (i) =>
          (i.platform === 'instagram' || !i.platform) &&
          i.slides.length === 0 &&
          !i.videoUrl &&
          /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(i.url)
      );
      if (igTargets.length > 0) {
        const resolvedIgMap = await resolveInstagramItemsMedia(
          igTargets,
          (resolved, total) => {
            job.currentLabel = `Extracting Instagram streams (${resolved}/${total})…`;
            job.percent = Math.min(34, Math.round((resolved / Math.max(1, total)) * 34));
            throttledEmit(true);
          },
          { signal: controller.signal, onRunStart }
        );
        workingItems = workingItems.map((item) => resolvedIgMap.get(item.id) || item);
      }
    }

    if (controller.signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
    }

    const tasks = buildFileTasks(workingItems, options);
    job.totalFiles = tasks.length;
    throttledEmit(true);

    const completedItemIndices = new Set<number>();
    const masteringActive = isMasteringRequired(options.mastering);
    const concurrency = masteringActive ? 2 : 5;
    let cursor = 0;

    const worker = async () => {
      while (cursor < tasks.length) {
        if (controller.signal.aborted) return;
        const myIndex = cursor++;
        const task = tasks[myIndex];
        const safeExt = task.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
        const partPath = path.join(JOBS_DIR, `${job.jobId}_part_${myIndex}.${safeExt}`);
        const masteredPath = path.join(JOBS_DIR, `${job.jobId}_master_${myIndex}.${safeExt}`);
        tempFiles.push(partPath, masteredPath);
        job.currentLabel = `Streaming ${task.label}`;
        throttledEmit();

        try {
          await streamMediaToFile(task.remoteUrl, partPath, controller.signal, (bytes) => {
            job.bytesDownloaded += bytes;
            const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
            job.speedBps = Math.round(job.bytesDownloaded / elapsedSecs);
            throttledEmit();
          });
          if (controller.signal.aborted) return;

          let finalArchiveFile = partPath;
          if (masteringActive && options.mastering) {
            job.currentLabel = `Mastering ${task.label}`;
            throttledEmit(true);
            await masterMediaFile(
              partPath,
              masteredPath,
              {
                ext: safeExt,
                subtitlesText: task.subtitlesText,
                // Skip redundant 3rd-pass SSIM/ebur128 QA decode inside bulk ZIPs for 2-3x faster processing
                mastering: { ...options.mastering, runQa: false },
                seedIndex: task.itemIndex,
              },
              controller.signal
            );
            if (controller.signal.aborted) return;
            const outStat = await fs.promises.stat(masteredPath).catch(() => null);
            if (!outStat || outStat.size === 0) {
              throw new Error('Processed output file was empty.');
            }
            if (fs.existsSync(partPath)) fs.unlink(partPath, () => {});
            finalArchiveFile = masteredPath;
          }

          archive.append(fs.createReadStream(finalArchiveFile), { name: task.archivePath, store: true });
          completedItemIndices.add(task.itemIndex);
        } catch (err) {
          if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
            return;
          }
          const reason = err instanceof Error ? err.message : 'Download failed';
          job.failedFiles += 1;
          job.failures = [
            ...(job.failures || []),
            {
              itemId: task.itemId,
              label: task.label,
              url: task.remoteUrl,
              reason,
              archivePath: task.archivePath,
            },
          ];
        } finally {
          if (!controller.signal.aborted) {
            job.processedFiles += 1;
            job.processedItems = completedItemIndices.size;
            const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
            job.speedBps = Math.round(job.bytesDownloaded / elapsedSecs);
            const span = 97 - progressBase;
            job.percent =
              tasks.length > 0
                ? Math.min(97, progressBase + Math.round((job.processedFiles / tasks.length) * span))
                : 97;
            throttledEmit();
          }
        }
      }
    };

    await Promise.all(
      Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker())
    );

    if (controller.signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
    }

    if (options.includeSubtitles) {
      const usedSubPaths = new Set<string>();
      workingItems.forEach((item, idx) => {
        if (item.subtitlesText) {
          const subPath = makeUniquePath(
            usedSubPaths,
            buildArchiveRelativePath(item, idx, 'srt', {
              template: options.pathTemplate,
              organizeFolders: options.organizeFolders,
              typeOverride: 'subtitles',
            })
          );
          archive.append(item.subtitlesText, { name: subPath, store: true });
        }
      });
    }

    if (options.includeCaptions || options.includeMetadata) {
      const jsonStr = buildMetadataJson(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(jsonStr, { name: 'metadata.json', store: true });
    }

    if (options.includeCsv) {
      const csvStr = buildMetadataCsv(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(csvStr, { name: 'metadata.csv', store: true });
    }

    job.currentLabel = 'Finalizing ZIP stream…';
    job.percent = 98;
    throttledEmit(true);

    await archive.finalize();
    await finishPromise;

    const hasSidecarFiles = Boolean(
      options.includeSubtitles || options.includeCaptions || options.includeMetadata || options.includeCsv
    );
    if (tasks.length > 0 && completedItemIndices.size === 0 && job.failedFiles > 0 && !hasSidecarFiles) {
      if (fs.existsSync(zipPath)) fs.unlink(zipPath, () => {});
      const sampleReason = job.failures?.[0]?.reason || 'All media files failed to process.';
      job.status = 'error';
      job.error = `All ${job.failedFiles} files failed: ${sampleReason}`;
      job.currentLabel = 'Export failed';
      job.downloadUrl = undefined;
      throttledEmit(true);
      return;
    }

    job.status = 'ready';
    job.percent = 100;
    job.processedItems = workingItems.length;
    job.currentLabel =
      job.failedFiles > 0 ? `Ready (${job.failedFiles} failed)` : 'Ready to save';
    job.downloadUrl = `/api/v1/download/${job.jobId}/file`;
    throttledEmit(true);
  } catch (err) {
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      job.status = 'cancelled';
      job.currentLabel = 'Download cancelled';
      if (fs.existsSync(zipPath)) fs.unlink(zipPath, () => {});
      throttledEmit(true);
      return;
    }
    job.status = 'error';
    job.error = err instanceof Error ? err.message : 'Failed to package ZIP archive.';
    throttledEmit(true);
  } finally {
    cleanupTempFiles(tempFiles);
    entry.tempFiles = [];
  }
}

export function getDownloadJob(jobId: string): DownloadJobStatus | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  return jobRegistry.get(jobId)?.job || null;
}

export function listDownloadJobs(): DownloadJobStatus[] {
  return Array.from(jobRegistry.values())
    .map((entry) => entry.job)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 30);
}

export function deleteDownloadJob(jobId: string): boolean {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return false;
  const entry = jobRegistry.get(jobId);
  if (!entry) return false;
  entry.controller.abort();
  if (entry.filePath && fs.existsSync(entry.filePath)) {
    fs.unlink(entry.filePath, () => {});
  }
  cleanupTempFiles(entry.tempFiles);
  jobRegistry.delete(jobId);
  schedulePersistJobs(true);
  return true;
}

export async function abortDownloadJob(jobId: string): Promise<DownloadJobStatus | null> {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  const entry = jobRegistry.get(jobId);
  if (!entry) return null;

  entry.controller.abort();
  if (entry.archive) {
    try {
      entry.archive.abort();
    } catch {
      // ignore archive abort errors
    }
  }
  if (entry.job.status === 'processing' || entry.job.status === 'queued') {
    entry.job.status = 'cancelled';
    entry.job.currentLabel = 'Cancelled by user';
    emitJobUpdate(entry);
  }
  if (entry.filePath && fs.existsSync(entry.filePath)) {
    fs.unlink(entry.filePath, () => {});
  }
  cleanupTempFiles(entry.tempFiles);
  await Promise.all(entry.runs.map((r) => apifyPool.abortRun(r.runId, r.token)));
  return entry.job;
}

export function subscribeDownloadJob(jobId: string, listener: (job: DownloadJobStatus) => void): () => void {
  const entry = jobRegistry.get(jobId);
  if (!entry) return () => {};
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

export function getDownloadJobFile(jobId: string): { filePath: string; fileName: string } | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  const entry = jobRegistry.get(jobId);
  if (!entry || entry.job.status !== 'ready') return null;

  const resolved = path.resolve(entry.filePath);
  if (!resolved.startsWith(JOBS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  return { filePath: resolved, fileName: entry.job.fileName };
}

export interface ZipEntryMeta {
  index: number;
  name: string;
  fileName: string;
  size: number;
  compressMethod: number;
  localHeaderOffset: number;
}

function makeAsciiDownloadName(rawPath: string, fallbackIdx: number): string {
  const base = path.posix.basename(rawPath) || `file_${fallbackIdx + 1}`;
  const rawExt = path.posix.extname(base);
  const ext = rawExt.replace(/[^a-zA-Z0-9.]/g, '').toLowerCase() || '';
  const stem = rawExt ? base.slice(0, base.length - rawExt.length) : base;
  const ascii = stem
    .normalize('NFKD')
    .replace(/[^\x20-\x7E]/g, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return `${ascii || `video_${fallbackIdx + 1}`}${ext}`;
}

export function listDownloadJobEntries(jobId: string): ZipEntryMeta[] | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo || !fileInfo.fileName.toLowerCase().endsWith('.zip')) return null;

  const fd = fs.openSync(fileInfo.filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;
    if (fileSize < 22) return [];

    // Locate EOCD signature 0x06054b50 in the last 66KB
    const tailLen = Math.min(fileSize, 65557);
    const tail = Buffer.alloc(tailLen);
    fs.readSync(fd, tail, 0, tailLen, fileSize - tailLen);
    let eocdPos = -1;
    for (let i = tailLen - 22; i >= 0; i--) {
      if (tail.readUInt32LE(i) === 0x06054b50) {
        eocdPos = i;
        break;
      }
    }
    if (eocdPos === -1) return null;

    const totalEntries = tail.readUInt16LE(eocdPos + 10);
    const cdSize = tail.readUInt32LE(eocdPos + 12);
    const cdOffset = tail.readUInt32LE(eocdPos + 16);
    if (cdOffset + cdSize > fileSize) return null;

    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const entries: ZipEntryMeta[] = [];
    let offset = 0;
    for (let i = 0; i < totalEntries && offset + 46 <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(offset) !== 0x02014b50) break;
      const compressMethod = cdBuf.readUInt16LE(offset + 10);
      const compressedSize = cdBuf.readUInt32LE(offset + 20);
      const uncompressedSize = cdBuf.readUInt32LE(offset + 24);
      const nameLen = cdBuf.readUInt16LE(offset + 28);
      const extraLen = cdBuf.readUInt16LE(offset + 30);
      const commentLen = cdBuf.readUInt16LE(offset + 32);
      const localHeaderOffset = cdBuf.readUInt32LE(offset + 42);
      const name = cdBuf.toString('utf8', offset + 46, offset + 46 + nameLen);
      offset += 46 + nameLen + extraLen + commentLen;
      if (!name || name.endsWith('/')) continue;
      entries.push({
        index: entries.length,
        name,
        fileName: makeAsciiDownloadName(name, entries.length),
        size: uncompressedSize || compressedSize,
        compressMethod,
        localHeaderOffset,
      });
    }
    return entries;
  } finally {
    fs.closeSync(fd);
  }
}

export function getDownloadJobEntryLocation(
  jobId: string,
  index: number
): { zipPath: string; entry: ZipEntryMeta; dataOffset: number } | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo) return null;
  const entries = listDownloadJobEntries(jobId);
  if (!entries || index < 0 || index >= entries.length) return null;
  const entry = entries[index];
  const fd = fs.openSync(fileInfo.filePath, 'r');
  try {
    const lh = Buffer.alloc(30);
    fs.readSync(fd, lh, 0, 30, entry.localHeaderOffset);
    if (lh.readUInt32LE(0) !== 0x04034b50) return null;
    const nameLen = lh.readUInt16LE(26);
    const extraLen = lh.readUInt16LE(28);
    const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;
    return { zipPath: fileInfo.filePath, entry, dataOffset };
  } finally {
    fs.closeSync(fd);
  }
}

