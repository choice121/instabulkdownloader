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
import { buildMasterCacheKey, getCachedMasterFile, storeMasterCacheFile } from './masterCache';
import {
  getDownloadedKeySetFromCloud,
  isSupabaseConfigured,
  recordDownloadedItemsInCloud,
} from './supabaseSync';
import { resolveTikTokNoWatermarkUrls } from './tiktokService';
import { resolveYouTubeMediaUrls } from './youtubeService';
import { downloadWithYtdlpToFile } from './ytdlpEngine';
import { buildArchiveRelativePath, sanitizePathSegment } from '../src/lib/templates';
import type {
  DownloadJobStatus,
  DownloadOptions,
  FailedFileEntry,
  InstagramMediaItem,
  StagedReadyFile,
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
  explicitCancel?: boolean;
  running?: boolean;
}

interface PersistedJobRecord {
  job: DownloadJobStatus;
  filePath: string;
}

interface PersistedJobManifest {
  jobId: string;
  items: InstagramMediaItem[];
  workingItems: InstagramMediaItem[];
  options: DownloadOptions;
  resolvedDone: boolean;
  tasks: MediaDownloadTask[];
  completedTaskIndices: number[];
  failedTasks: Record<string, FailedFileEntry>;
  bytesDownloaded: number;
  createdAt: number;
}

const jobRegistry = new Map<string, InternalDownloadControl>();
let persistTimer: NodeJS.Timeout | null = null;
const pendingAutoResumeIds: string[] = [];

function isSafeJobId(jobId: string): boolean {
  return /^[a-f0-9-]+$/i.test(jobId);
}

function getJobStageDir(jobId: string): string {
  const dir = path.resolve(JOBS_DIR, jobId);
  if (!dir.startsWith(JOBS_DIR + path.sep)) {
    throw new Error('Invalid stage directory');
  }
  return dir;
}

function getJobManifestPath(jobId: string): string {
  return path.join(getJobStageDir(jobId), 'manifest.json');
}

function getTaskStagePath(jobId: string, taskIndex: number, ext: string): string {
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
  return path.join(getJobStageDir(jobId), `stage_${taskIndex}.${safeExt}`);
}

function ensureStageDir(jobId: string): string {
  const dir = getJobStageDir(jobId);
  if (!fs.existsSync(dir)) {
    fs.mkdirSync(dir, { recursive: true });
  }
  return dir;
}

function saveManifestSync(manifest: PersistedJobManifest): void {
  try {
    ensureStageDir(manifest.jobId);
    const target = getJobManifestPath(manifest.jobId);
    const tmp = `${target}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(manifest), 'utf8');
    fs.renameSync(tmp, target);
  } catch {
    // ignore disk persistence errors
  }
}

function readManifest(jobId: string): PersistedJobManifest | null {
  if (!isSafeJobId(jobId)) return null;
  try {
    const target = getJobManifestPath(jobId);
    if (!fs.existsSync(target)) return null;
    const parsed = JSON.parse(fs.readFileSync(target, 'utf8')) as PersistedJobManifest;
    if (!parsed || parsed.jobId !== jobId || !Array.isArray(parsed.items) || !parsed.options) {
      return null;
    }
    return {
      ...parsed,
      workingItems: Array.isArray(parsed.workingItems) ? parsed.workingItems : parsed.items,
      tasks: Array.isArray(parsed.tasks) ? parsed.tasks : [],
      completedTaskIndices: Array.isArray(parsed.completedTaskIndices)
        ? parsed.completedTaskIndices
        : [],
      failedTasks: parsed.failedTasks && typeof parsed.failedTasks === 'object' ? parsed.failedTasks : {},
      bytesDownloaded: Number.isFinite(parsed.bytesDownloaded) ? parsed.bytesDownloaded : 0,
    };
  } catch {
    return null;
  }
}

function removeJobStageDir(jobId: string): void {
  if (!isSafeJobId(jobId)) return;
  try {
    const dir = getJobStageDir(jobId);
    if (fs.existsSync(dir)) {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  } catch {
    // ignore cleanup errors
  }
}

function countVerifiedStagedTasks(manifest: PersistedJobManifest): {
  completedSet: Set<number>;
  completedItemIndices: Set<number>;
} {
  const completedSet = new Set<number>();
  const completedItemIndices = new Set<number>();
  if (!manifest.tasks.length) {
    return { completedSet, completedItemIndices };
  }
  for (const idx of manifest.completedTaskIndices) {
    const task = manifest.tasks[idx];
    if (!task) continue;
    const stagePath = getTaskStagePath(manifest.jobId, idx, task.ext);
    try {
      const stat = fs.statSync(stagePath);
      if (stat.size > 0) {
        completedSet.add(idx);
        completedItemIndices.add(task.itemIndex);
      }
    } catch {
      // missing or unreadable stage file; will re-fetch
    }
  }
  return { completedSet, completedItemIndices };
}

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
          if (!j?.jobId || !isSafeJobId(j.jobId)) continue;
          const filePath = rec.filePath || path.join(JOBS_DIR, `${j.jobId}.zip`);
          const manifest = readManifest(j.jobId);
          if (j.status === 'ready') {
            if (!fs.existsSync(filePath)) {
              if (manifest) {
                j.status = 'error';
                j.error = 'Archive file missing. Tap Resume to rebuild from saved progress.';
                j.currentLabel = 'Ready to resume';
                j.canResume = true;
                dirty = true;
              } else {
                dirty = true;
                continue;
              }
            } else {
              j.canResume = Boolean(manifest && (j.failedFiles > 0 || (j.failures?.length || 0) > 0));
            }
          } else if (j.status === 'processing' || j.status === 'queued') {
            if (manifest) {
              const { completedSet } = countVerifiedStagedTasks(manifest);
              j.status = 'processing';
              j.error = undefined;
              j.canResume = true;
              j.resumedFromFiles = completedSet.size;
              j.processedFiles = completedSet.size;
              j.currentLabel =
                completedSet.size > 0
                  ? `Resuming from ${completedSet.size}/${manifest.tasks.length || j.totalFiles} saved files…`
                  : 'Resuming after restart…';
              pendingAutoResumeIds.push(j.jobId);
              dirty = true;
            } else {
              j.status = 'error';
              j.error = 'Server restarted before export finished. Please retry.';
              j.currentLabel = 'Interrupted by restart';
              j.canResume = false;
              dirty = true;
            }
          } else if (j.status === 'error') {
            j.canResume = Boolean(manifest);
          } else {
            j.canResume = false;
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
      if (f.endsWith('.zip.tmp')) {
        fs.unlink(path.join(JOBS_DIR, f), () => {});
        continue;
      }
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
        canResume: false,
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

// Clean up expired jobs older than 24 hours periodically
setInterval(() => {
  const cutoff = Date.now() - 24 * 60 * 60 * 1000;
  let removed = false;
  for (const [jobId, entry] of jobRegistry.entries()) {
    if (entry.running) continue;
    if (entry.job.createdAt < cutoff) {
      if (entry.filePath && fs.existsSync(entry.filePath)) {
        fs.unlink(entry.filePath, () => {});
      }
      const tmpZip = `${entry.filePath}.tmp`;
      if (fs.existsSync(tmpZip)) fs.unlink(tmpZip, () => {});
      cleanupTempFiles(entry.tempFiles);
      removeJobStageDir(jobId);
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

export async function startDownloadJob(
  rawItems: InstagramMediaItem[],
  options: DownloadOptions
): Promise<DownloadJobStatus> {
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
      ? buildMetadataCsv(rawItems, true, true)
      : buildMetadataJson(rawItems, options.includeCaptions || true, options.includeMetadata || true);

    fs.writeFileSync(targetPath, content, 'utf8');
    const status: DownloadJobStatus = {
      jobId,
      status: 'ready',
      destination: 'metadata',
      totalItems: rawItems.length,
      processedItems: rawItems.length,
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

  let items = rawItems;
  let skippedDuplicates = 0;
  if (options.skipDuplicates !== false && isSupabaseConfigured()) {
    try {
      const archivedKeys = await getDownloadedKeySetFromCloud();
      if (archivedKeys.size > 0) {
        const filtered = rawItems.filter(
          (item) => !archivedKeys.has(`${item.platform || 'instagram'}:${item.id}`)
        );
        skippedDuplicates = rawItems.length - filtered.length;
        items = filtered;
      }
    } catch (err) {
      console.warn(
        '[zipWorker] Cloud duplicate check failed, proceeding with submitted items:',
        err instanceof Error ? err.message : err
      );
    }
  }

  const fileName = `${baseZipName}.zip`;
  const zipPath = path.resolve(JOBS_DIR, `${jobId}.zip`);
  if (!zipPath.startsWith(JOBS_DIR + path.sep)) {
    throw new Error('Invalid output path');
  }

  if (items.length === 0) {
    const readySkipped: DownloadJobStatus = {
      jobId,
      status: 'ready',
      destination: 'zip',
      totalItems: 0,
      processedItems: 0,
      totalFiles: 0,
      processedFiles: 0,
      failedFiles: 0,
      skippedDuplicates,
      failures: [],
      bytesDownloaded: 0,
      speedBps: 0,
      percent: 100,
      currentLabel: `All ${skippedDuplicates} items already archived in Supabase (skipped)`,
      fileName,
      createdAt: Date.now(),
      canResume: false,
    };
    jobRegistry.set(jobId, {
      job: readySkipped,
      filePath: zipPath,
      controller,
      runs,
      listeners,
      tempFiles: [],
    });
    schedulePersistJobs(true);
    return readySkipped;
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
    skippedDuplicates: skippedDuplicates > 0 ? skippedDuplicates : undefined,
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
    canResume: true,
  };

  const entry: InternalDownloadControl = {
    job: status,
    filePath: zipPath,
    controller,
    runs,
    listeners,
    tempFiles: [],
    running: true,
  };

  const manifest: PersistedJobManifest = {
    jobId,
    items,
    workingItems: items,
    options,
    resolvedDone: !(hasYouTube || hasTikTokMissing || hasInstagramMissing),
    tasks: [],
    completedTaskIndices: [],
    failedTasks: {},
    bytesDownloaded: 0,
    createdAt: status.createdAt,
  };
  saveManifestSync(manifest);

  jobRegistry.set(jobId, entry);
  schedulePersistJobs(true);

  void processZipJob(entry, manifest, false);

  return status;
}

export function resumeDownloadJob(jobId: string): DownloadJobStatus | null {
  if (!isSafeJobId(jobId)) return null;
  const entry = jobRegistry.get(jobId);
  if (!entry) return null;
  if (entry.running) return entry.job;

  const manifest = readManifest(jobId);
  if (!manifest) return null;

  const { completedSet, completedItemIndices } = countVerifiedStagedTasks(manifest);
  manifest.completedTaskIndices = Array.from(completedSet).sort((a, b) => a - b);
  manifest.failedTasks = {};
  saveManifestSync(manifest);

  entry.controller = new AbortController();
  entry.explicitCancel = false;
  entry.running = true;
  entry.tempFiles = [];

  const totalTasks = manifest.tasks.length || manifest.items.length || entry.job.totalFiles;
  const alreadyDone = completedSet.size;
  entry.job.status = 'processing';
  entry.job.error = undefined;
  entry.job.canResume = true;
  entry.job.resumedFromFiles = alreadyDone;
  entry.job.totalFiles = totalTasks;
  entry.job.processedFiles = alreadyDone;
  entry.job.processedItems = completedItemIndices.size;
  entry.job.failedFiles = 0;
  entry.job.failures = [];
  entry.job.bytesDownloaded = manifest.bytesDownloaded || entry.job.bytesDownloaded || 0;
  entry.job.speedBps = 0;
  entry.job.percent =
    totalTasks > 0 ? Math.min(95, Math.max(2, Math.round((alreadyDone / totalTasks) * 95))) : 2;
  entry.job.currentLabel =
    alreadyDone > 0
      ? `Resuming from ${alreadyDone}/${totalTasks} saved files…`
      : 'Resuming export…';

  emitJobUpdate(entry);
  schedulePersistJobs(true);

  void processZipJob(entry, manifest, true);
  return entry.job;
}

// Kick off automatic resume for any jobs that were mid-flight when the server restarted
if (pendingAutoResumeIds.length > 0) {
  setImmediate(() => {
    for (const id of pendingAutoResumeIds.splice(0, pendingAutoResumeIds.length)) {
      resumeDownloadJob(id);
    }
  });
}

async function processZipJob(
  entry: InternalDownloadControl,
  manifest: PersistedJobManifest,
  isResume: boolean
): Promise<void> {
  const { job, filePath: zipPath, controller, runs, tempFiles } = entry;
  const options = manifest.options;
  const startedAt = Date.now();
  const baseBytesAtStart = manifest.bytesDownloaded || 0;
  let sessionBytes = 0;
  const onRunStart = (info: RunStartInfo) => runs.push(info);
  let lastEmitAt = 0;
  const throttledEmit = (force = false) => {
    const now = Date.now();
    if (force || now - lastEmitAt >= 200) {
      lastEmitAt = now;
      emitJobUpdate(entry);
    }
  };
  const tmpZipPath = `${zipPath}.tmp`;
  entry.running = true;

  try {
    let workingItems = manifest.workingItems.length > 0 ? manifest.workingItems : manifest.items;

    const hasYouTube =
      !manifest.resolvedDone &&
      (workingItems.some((i) => i.platform === 'youtube' && !i.downloadUrl) ||
        options.platform === 'youtube');
    const hasTikTokMissing =
      !manifest.resolvedDone &&
      !options.tiktokAudioOnly &&
      workingItems.some(
        (i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl
      );
    const hasInstagramMissing =
      !manifest.resolvedDone &&
      workingItems.some(
        (i) =>
          (i.platform === 'instagram' || !i.platform) &&
          i.slides.length === 0 &&
          !i.videoUrl &&
          /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(i.url)
      );

    const progressBase = hasYouTube || hasTikTokMissing || hasInstagramMissing ? 35 : 0;
    const resolutionFailures: FailedFileEntry[] = [];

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
            resolutionFailures.push({
              itemId: item.id,
              label: item.title || item.shortcode,
              url: item.url,
              reason: 'Could not resolve downloadable YouTube stream',
              archivePath: '',
            });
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
            resolutionFailures.push({
              itemId: item.id,
              label: item.title || item.shortcode,
              url: item.url,
              reason: 'Could not extract watermark-free TikTok stream',
              archivePath: '',
            });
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

    if (!manifest.resolvedDone || manifest.tasks.length === 0) {
      manifest.workingItems = workingItems;
      const freshTasks = buildFileTasks(workingItems, options);
      if (manifest.tasks.length === 0) {
        manifest.tasks = freshTasks;
      } else {
        const existingKeys = new Set(manifest.tasks.map((t) => `${t.itemId}:${t.archivePath}`));
        for (const t of freshTasks) {
          if (!existingKeys.has(`${t.itemId}:${t.archivePath}`)) {
            manifest.tasks.push(t);
          }
        }
      }
      // Only lock resolvedDone when every target item resolved cleanly
      manifest.resolvedDone = resolutionFailures.length === 0;
      saveManifestSync(manifest);
    }

    const tasks = manifest.tasks;
    const { completedSet, completedItemIndices } = countVerifiedStagedTasks(manifest);
    manifest.completedTaskIndices = Array.from(completedSet).sort((a, b) => a - b);

    const remainingIndices: number[] = [];
    for (let i = 0; i < tasks.length; i++) {
      if (!completedSet.has(i)) remainingIndices.push(i);
    }

    const failedList: FailedFileEntry[] = [...resolutionFailures];
    let processedCount = completedSet.size;
    const taskCountByItem = new Map<number, number>();
    const completedCountByItem = new Map<number, number>();
    const loggedItemIndices = new Set<number>();
    tasks.forEach((t, idx) => {
      taskCountByItem.set(t.itemIndex, (taskCountByItem.get(t.itemIndex) || 0) + 1);
      if (completedSet.has(idx)) {
        completedCountByItem.set(t.itemIndex, (completedCountByItem.get(t.itemIndex) || 0) + 1);
      }
    });

    const buildReadyEntry = (idx: number, size: number, cacheHit = false): StagedReadyFile | null => {
      const t = tasks[idx];
      if (!t) return null;
      const ext = t.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
      return {
        index: idx,
        fileName: makeAsciiDownloadName(t.archivePath, idx),
        archivePath: t.archivePath,
        size,
        url: `/api/v1/download/${job.jobId}/staged/${idx}`,
        ext,
        cacheHit,
      };
    };

    const initialReady: StagedReadyFile[] = [];
    for (const idx of manifest.completedTaskIndices) {
      const t = tasks[idx];
      if (!t) continue;
      const st = await fs.promises.stat(getTaskStagePath(job.jobId, idx, t.ext)).catch(() => null);
      if (st && st.size > 0) {
        const entryItem = buildReadyEntry(idx, st.size, true);
        if (entryItem) initialReady.push(entryItem);
      }
    }

    job.totalFiles = tasks.length;
    job.processedFiles = processedCount;
    job.processedItems = completedItemIndices.size;
    job.failedFiles = failedList.length;
    job.failures = [...failedList];
    job.readyFiles = initialReady;
    job.cacheHits = job.cacheHits || 0;
    job.resumedFromFiles = isResume ? completedSet.size : 0;
    if (isResume && completedSet.size > 0 && remainingIndices.length > 0) {
      job.currentLabel = `Skipping ${completedSet.size} saved files — fetching ${remainingIndices.length} remaining…`;
    } else if (isResume && remainingIndices.length === 0 && tasks.length > 0) {
      job.currentLabel = 'Packaging saved files into ZIP…';
    }
    throttledEmit(true);

    ensureStageDir(job.jobId);
    const masteringActive = isMasteringRequired(options.mastering);
    const fullProcessingActive = Boolean(options.mastering?.enabled === true);
    const concurrency = fullProcessingActive ? Math.max(2, Math.min(4, os.cpus().length)) : 5;
    let cursor = 0;

    const worker = async () => {
      while (cursor < remainingIndices.length) {
        if (controller.signal.aborted) return;
        const myIndex = remainingIndices[cursor++];
        const task = tasks[myIndex];
        const safeExt = task.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'bin';
        const isImageOrAudioExt = ['jpg', 'jpeg', 'png', 'webp', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(
          safeExt
        );
        const shouldRunMasterForTask = Boolean(
          masteringActive && options.mastering && (fullProcessingActive || !isImageOrAudioExt)
        );
        const stagePath = getTaskStagePath(job.jobId, myIndex, safeExt);
        const partPath = `${stagePath}.part`;
        const masteredPath = `${stagePath}.master.${safeExt}`;
        tempFiles.push(partPath, masteredPath);

        try {
          const cacheKey = buildMasterCacheKey({
            url: task.remoteUrl,
            ext: safeExt,
            mastering: shouldRunMasterForTask
              ? options.mastering
              : { enabled: false, profile: 'passthrough', audioMode: 'original', maxResolutionHeight: null },
            subtitlesText: task.subtitlesText,
          });
          const cached = await getCachedMasterFile(cacheKey, safeExt);
          let finalSize = 0;
          let wasCacheHit = false;

          if (cached) {
            job.currentLabel = `Cache hit · ${task.label}`;
            throttledEmit();
            await fs.promises.copyFile(cached.filePath, stagePath);
            finalSize = cached.size;
            wasCacheHit = true;
            job.cacheHits = (job.cacheHits || 0) + 1;
            job.bytesDownloaded = (job.bytesDownloaded || 0) + finalSize;
          } else {
            job.currentLabel = `Streaming ${task.label}`;
            throttledEmit();
            await streamMediaToFile(task.remoteUrl, partPath, controller.signal, (bytes) => {
              sessionBytes += bytes;
              job.bytesDownloaded = baseBytesAtStart + sessionBytes;
              const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
              job.speedBps = Math.round(sessionBytes / elapsedSecs);
              throttledEmit();
            });
            if (controller.signal.aborted) return;

            if (shouldRunMasterForTask && options.mastering) {
              job.currentLabel = fullProcessingActive
                ? `Mastering ${task.label}`
                : `Removing audio (original video) · ${task.label}`;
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
              finalSize = outStat.size;
              if (fs.existsSync(partPath)) fs.unlink(partPath, () => {});
              await fs.promises.rename(masteredPath, stagePath);
            } else {
              const rawStat = await fs.promises.stat(partPath).catch(() => null);
              if (!rawStat || rawStat.size === 0) {
                throw new Error('Downloaded file was empty.');
              }
              finalSize = rawStat.size;
              await fs.promises.rename(partPath, stagePath);
            }

            void storeMasterCacheFile(cacheKey, safeExt, stagePath);
          }

          completedSet.add(myIndex);
          completedItemIndices.add(task.itemIndex);
          const nextItemDoneCount = (completedCountByItem.get(task.itemIndex) || 0) + 1;
          completedCountByItem.set(task.itemIndex, nextItemDoneCount);
          const expectedForItem = taskCountByItem.get(task.itemIndex) || 1;
          const itemHasFailure = failedList.some((f) => f.itemId === task.itemId);
          if (
            nextItemDoneCount >= expectedForItem &&
            !itemHasFailure &&
            !loggedItemIndices.has(task.itemIndex) &&
            !options.metadataOnly &&
            isSupabaseConfigured()
          ) {
            const targetItem = workingItems[task.itemIndex];
            if (targetItem) {
              loggedItemIndices.add(task.itemIndex);
              void recordDownloadedItemsInCloud(
                [targetItem],
                options.destination || 'zip',
                options.slideSelections
              ).catch(() => {});
            }
          }
          delete manifest.failedTasks[String(myIndex)];
          manifest.completedTaskIndices = Array.from(completedSet).sort((a, b) => a - b);
          manifest.bytesDownloaded = baseBytesAtStart + sessionBytes;
          saveManifestSync(manifest);

          const readyItem = buildReadyEntry(myIndex, finalSize, wasCacheHit);
          if (readyItem) {
            const currentReady = Array.isArray(job.readyFiles) ? job.readyFiles.filter((f) => f.index !== myIndex) : [];
            currentReady.push(readyItem);
            currentReady.sort((a, b) => a.index - b.index);
            job.readyFiles = currentReady;
          }
        } catch (err) {
          if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
            return;
          }
          const reason = err instanceof Error ? err.message : 'Download failed';
          const failEntry: FailedFileEntry = {
            itemId: task.itemId,
            label: task.label,
            url: task.remoteUrl,
            reason,
            archivePath: task.archivePath,
          };
          failedList.push(failEntry);
          manifest.failedTasks[String(myIndex)] = failEntry;
          manifest.bytesDownloaded = baseBytesAtStart + sessionBytes;
          saveManifestSync(manifest);
        } finally {
          if (!controller.signal.aborted) {
            processedCount += 1;
            job.processedFiles = processedCount;
            job.processedItems = completedItemIndices.size;
            job.failedFiles = failedList.length;
            job.failures = [...failedList];
            const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
            job.speedBps = Math.round(sessionBytes / elapsedSecs);
            const span = 95 - progressBase;
            job.percent =
              tasks.length > 0
                ? Math.min(95, progressBase + Math.round((processedCount / tasks.length) * span))
                : 95;
            throttledEmit();
          }
        }
      }
    };

    if (remainingIndices.length > 0) {
      await Promise.all(
        Array.from({ length: Math.min(concurrency, remainingIndices.length) }, () => worker())
      );
    }

    if (controller.signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
    }

    const hasSidecarFiles = Boolean(
      options.includeSubtitles || options.includeCaptions || options.includeMetadata || options.includeCsv
    );
    if (tasks.length > 0 && completedSet.size === 0 && failedList.length > 0 && !hasSidecarFiles) {
      const sampleReason = failedList[0]?.reason || 'All media files failed to process.';
      job.status = 'error';
      job.error = `All ${failedList.length} files failed: ${sampleReason}`;
      job.currentLabel = 'Export failed — tap Retry to continue';
      job.downloadUrl = undefined;
      job.canResume = true;
      throttledEmit(true);
      return;
    }

    job.currentLabel = 'Packaging ZIP archive…';
    job.percent = 96;
    throttledEmit(true);

    const output = fs.createWriteStream(tmpZipPath);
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

    const orderedCompleted = Array.from(completedSet).sort((a, b) => a - b);
    for (const idx of orderedCompleted) {
      const task = tasks[idx];
      if (!task) continue;
      const stagePath = getTaskStagePath(job.jobId, idx, task.ext);
      if (fs.existsSync(stagePath)) {
        archive.append(fs.createReadStream(stagePath), { name: task.archivePath, store: true });
      }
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

    if (controller.signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
    }

    await fs.promises.rename(tmpZipPath, zipPath);

    const zipStat = await fs.promises.stat(zipPath).catch(() => null);
    if (zipStat && zipStat.size > 0) {
      job.bytesDownloaded = zipStat.size;
    }

    if (!options.metadataOnly && isSupabaseConfigured()) {
      const finalFailedIds = new Set(failedList.map((f) => f.itemId));
      const remainingToLog = workingItems.filter(
        (it, idx) =>
          completedItemIndices.has(idx) && !finalFailedIds.has(it.id) && !loggedItemIndices.has(idx)
      );
      if (remainingToLog.length > 0) {
        await recordDownloadedItemsInCloud(
          remainingToLog,
          options.destination || 'zip',
          options.slideSelections
        ).catch((err) => {
          console.warn(
            '[zipWorker] Failed to record downloaded items in Supabase:',
            err instanceof Error ? err.message : err
          );
        });
      }
    }

    job.status = 'ready';
    job.percent = 100;
    job.processedItems = completedItemIndices.size || workingItems.length;
    job.processedFiles = orderedCompleted.length;
    job.failedFiles = failedList.length;
    job.failures = [...failedList];
    job.currentLabel =
      failedList.length > 0 ? `Ready (${failedList.length} failed — tap Retry)` : 'Ready to save';
    job.downloadUrl = `/api/v1/download/${job.jobId}/file`;
    job.canResume = failedList.length > 0;
    if (failedList.length === 0) {
      // All files packaged cleanly into the verified ZIP — free staging space
      removeJobStageDir(job.jobId);
    }
    throttledEmit(true);
  } catch (err) {
    if (fs.existsSync(tmpZipPath)) fs.unlink(tmpZipPath, () => {});
    if (controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
      if (entry.explicitCancel) {
        job.status = 'cancelled';
        job.currentLabel = 'Cancelled by user';
        job.canResume = false;
        if (fs.existsSync(zipPath)) fs.unlink(zipPath, () => {});
        removeJobStageDir(job.jobId);
      } else {
        job.status = 'error';
        job.currentLabel = 'Interrupted — tap Resume to continue';
        job.error = 'Download was interrupted. Your completed files are saved — tap Resume to continue.';
        job.canResume = true;
      }
      throttledEmit(true);
      return;
    }
    job.status = 'error';
    job.error = err instanceof Error ? err.message : 'Failed to package ZIP archive.';
    job.currentLabel = 'Paused — tap Resume to continue';
    job.canResume = true;
    throttledEmit(true);
  } finally {
    entry.running = false;
    entry.archive = undefined;
    cleanupTempFiles(tempFiles);
    entry.tempFiles = [];
    schedulePersistJobs(true);
  }
}

export function getDownloadJob(jobId: string): DownloadJobStatus | null {
  if (!isSafeJobId(jobId)) return null;
  return jobRegistry.get(jobId)?.job || null;
}

export function listDownloadJobs(): DownloadJobStatus[] {
  return Array.from(jobRegistry.values())
    .map((entry) => entry.job)
    .sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0))
    .slice(0, 30);
}

export function deleteDownloadJob(jobId: string): boolean {
  if (!isSafeJobId(jobId)) return false;
  const entry = jobRegistry.get(jobId);
  if (!entry) return false;
  entry.explicitCancel = true;
  entry.controller.abort();
  if (entry.filePath && fs.existsSync(entry.filePath)) {
    fs.unlink(entry.filePath, () => {});
  }
  const tmpZip = `${entry.filePath}.tmp`;
  if (fs.existsSync(tmpZip)) fs.unlink(tmpZip, () => {});
  cleanupTempFiles(entry.tempFiles);
  removeJobStageDir(jobId);
  jobRegistry.delete(jobId);
  schedulePersistJobs(true);
  return true;
}

export async function abortDownloadJob(jobId: string): Promise<DownloadJobStatus | null> {
  if (!isSafeJobId(jobId)) return null;
  const entry = jobRegistry.get(jobId);
  if (!entry) return null;

  entry.explicitCancel = true;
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
    entry.job.canResume = false;
    emitJobUpdate(entry);
  }
  if (entry.filePath && fs.existsSync(entry.filePath)) {
    fs.unlink(entry.filePath, () => {});
  }
  const tmpZip = `${entry.filePath}.tmp`;
  if (fs.existsSync(tmpZip)) fs.unlink(tmpZip, () => {});
  cleanupTempFiles(entry.tempFiles);
  removeJobStageDir(jobId);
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

export function getDownloadJobStagedFile(
  jobId: string,
  index: number
): { filePath: string; fileName: string; size: number; ext: string; archivePath: string } | null {
  if (!isSafeJobId(jobId) || !Number.isInteger(index) || index < 0) return null;
  const manifest = readManifest(jobId);
  if (!manifest || !Array.isArray(manifest.tasks) || index >= manifest.tasks.length) {
    return null;
  }
  const task = manifest.tasks[index];
  const ext = task.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const stagePath = getTaskStagePath(jobId, index, ext);
  const resolved = path.resolve(stagePath);
  if (!resolved.startsWith(JOBS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  const stat = fs.statSync(resolved);
  if (!stat.isFile() || stat.size <= 0) return null;
  return {
    filePath: resolved,
    fileName: makeAsciiDownloadName(task.archivePath, index),
    size: stat.size,
    ext,
    archivePath: task.archivePath,
  };
}

export interface ZipPartMeta {
  index: number;
  totalParts: number;
  fileName: string;
  entryIndices: number[];
  entryCount: number;
  estimatedSize: number;
}

export function listDownloadJobParts(
  jobId: string,
  maxPartBytes = 25 * 1024 * 1024
): ZipPartMeta[] | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo || !fileInfo.fileName.toLowerCase().endsWith('.zip')) return null;
  const entries = listDownloadJobEntries(jobId);
  if (!entries) return null;

  const storeEntries = entries.filter((e) => e.compressMethod === 0);
  if (storeEntries.length === 0) return [];

  const groups: Array<{ entryIndices: number[]; estimatedSize: number }> = [];
  let currentIndices: number[] = [];
  let currentBytes = 0;

  for (const entry of storeEntries) {
    const entrySize = Math.max(0, entry.size);
    if (currentIndices.length > 0 && currentBytes + entrySize > maxPartBytes) {
      groups.push({ entryIndices: currentIndices, estimatedSize: currentBytes });
      currentIndices = [];
      currentBytes = 0;
    }
    currentIndices.push(entry.index);
    currentBytes += entrySize;
  }
  if (currentIndices.length > 0) {
    groups.push({ entryIndices: currentIndices, estimatedSize: currentBytes });
  }

  const baseName = fileInfo.fileName.replace(/\.zip$/i, '');
  const totalParts = groups.length;
  return groups.map((g, idx) => ({
    index: idx,
    totalParts,
    fileName: `${baseName}_part${idx + 1}of${totalParts}.zip`,
    entryIndices: g.entryIndices,
    entryCount: g.entryIndices.length,
    estimatedSize: g.estimatedSize,
  }));
}

const partBuildLocks = new Map<string, Promise<{ filePath: string; fileName: string; size: number } | null>>();

export async function buildOrGetDownloadJobPartFile(
  jobId: string,
  partIndex: number,
  maxPartBytes = 25 * 1024 * 1024
): Promise<{ filePath: string; fileName: string; size: number } | null> {
  if (!isSafeJobId(jobId) || !Number.isInteger(partIndex) || partIndex < 0) return null;
  const parts = listDownloadJobParts(jobId, maxPartBytes);
  if (!parts || partIndex >= parts.length) return null;
  const part = parts[partIndex];

  const partsDir = path.join(getJobStageDir(jobId), 'parts');
  const targetPath = path.join(partsDir, `part_${partIndex}.zip`);
  if (fs.existsSync(targetPath)) {
    const stat = fs.statSync(targetPath);
    if (stat.isFile() && stat.size > 22) {
      return { filePath: targetPath, fileName: part.fileName, size: stat.size };
    }
  }

  const lockKey = `${jobId}:${partIndex}`;
  const existingLock = partBuildLocks.get(lockKey);
  if (existingLock) return existingLock;

  const buildPromise = (async () => {
    try {
      await fs.promises.mkdir(partsDir, { recursive: true });
      const tmpPath = `${targetPath}.${Date.now()}.tmp`;
      const output = fs.createWriteStream(tmpPath);
      const archive = new ZipArchive({ store: true });

      const finishPromise = new Promise<void>((resolve, reject) => {
        output.on('close', () => resolve());
        output.on('error', (err: Error) => reject(err));
        archive.on('error', (err: Error) => reject(err));
      });
      finishPromise.catch(() => {});
      archive.pipe(output);

      for (const entryIdx of part.entryIndices) {
        const loc = getDownloadJobEntryLocation(jobId, entryIdx);
        if (!loc || loc.entry.compressMethod !== 0 || loc.entry.size <= 0) continue;
        const stream = fs.createReadStream(loc.zipPath, {
          start: loc.dataOffset,
          end: loc.dataOffset + loc.entry.size - 1,
        });
        archive.append(stream, { name: loc.entry.name });
      }

      archive.finalize();
      await finishPromise;
      await fs.promises.rename(tmpPath, targetPath);
      const stat = await fs.promises.stat(targetPath);
      return { filePath: targetPath, fileName: part.fileName, size: stat.size };
    } catch {
      return null;
    } finally {
      partBuildLocks.delete(lockKey);
    }
  })();

  partBuildLocks.set(lockKey, buildPromise);
  return buildPromise;
}



