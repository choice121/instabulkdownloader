import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import { apifyPool, type RunStartInfo } from './apifyPool';
import { isAllowedInstagramMediaUrl, resolveInstagramItemsMedia } from './instagramService';
import { isMasteringRequired, masterMediaFile, ORIGINAL_MUTE_DEFAULTS } from './mediaMaster';
import { buildMasterCacheKey, getCachedMasterFile, linkOrCopyFile, storeMasterCacheFile } from './masterCache';
import {
  getDownloadedKeySetFromCloud,
  isSupabaseConfigured,
  recordDownloadedItemsInCloud,
} from './supabaseSync';
import { resolveTikTokItemFresh, resolveTikTokNoWatermarkUrls } from './tiktokService';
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

const MAX_CONCURRENT_ZIP_JOBS = 2;
const MIN_FREE_DISK_BYTES = 250 * 1024 * 1024; // 250 MB safety floor
const STAGE_CLEANUP_GRACE_MS = 5 * 60 * 1000; // keep staged files 5m after ZIP ready to prevent 404 race

let activeZipJobs = 0;
const queuedZipEntries: Array<{ entry: InternalDownloadControl; manifest: PersistedJobManifest; isResume: boolean }> = [];
const manifestSaveTimers = new Map<string, NodeJS.Timeout>();
const pendingManifestSnapshots = new Map<string, PersistedJobManifest>();
const pendingStageCleanupTimers = new Map<string, NodeJS.Timeout>();

function checkFreeDiskBytes(targetDir: string): number | null {
  try {
    if (typeof fs.statfsSync !== 'function') return null;
    const stats = fs.statfsSync(targetDir);
    return Number(stats.bavail) * Number(stats.bsize);
  } catch {
    return null;
  }
}

function enqueueOrRunZipJob(
  entry: InternalDownloadControl,
  manifest: PersistedJobManifest,
  isResume: boolean
): void {
  if (activeZipJobs < MAX_CONCURRENT_ZIP_JOBS) {
    activeZipJobs += 1;
    void processZipJob(entry, manifest, isResume).finally(() => {
      activeZipJobs = Math.max(0, activeZipJobs - 1);
      while (activeZipJobs < MAX_CONCURRENT_ZIP_JOBS && queuedZipEntries.length > 0) {
        const next = queuedZipEntries.shift()!;
        if (next.entry.explicitCancel || next.entry.controller.signal.aborted) {
          next.entry.running = false;
          continue;
        }
        activeZipJobs += 1;
        void processZipJob(next.entry, next.manifest, next.isResume).finally(() => {
          activeZipJobs = Math.max(0, activeZipJobs - 1);
          drainQueuedZipJobs();
        });
      }
    });
    return;
  }
  entry.job.status = 'queued';
  entry.job.currentLabel = `Queued — waiting for active export slot (${queuedZipEntries.length + 1} ahead)…`;
  emitJobUpdate(entry);
  queuedZipEntries.push({ entry, manifest, isResume });
}

function drainQueuedZipJobs(): void {
  while (activeZipJobs < MAX_CONCURRENT_ZIP_JOBS && queuedZipEntries.length > 0) {
    const next = queuedZipEntries.shift()!;
    if (next.entry.explicitCancel || next.entry.controller.signal.aborted) {
      next.entry.running = false;
      continue;
    }
    activeZipJobs += 1;
    void processZipJob(next.entry, next.manifest, next.isResume).finally(() => {
      activeZipJobs = Math.max(0, activeZipJobs - 1);
      drainQueuedZipJobs();
    });
  }
}

function saveManifestSync(manifest: PersistedJobManifest): void {
  const existingTimer = manifestSaveTimers.get(manifest.jobId);
  if (existingTimer) {
    clearTimeout(existingTimer);
    manifestSaveTimers.delete(manifest.jobId);
  }
  pendingManifestSnapshots.delete(manifest.jobId);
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

function scheduleManifestSave(manifest: PersistedJobManifest): void {
  pendingManifestSnapshots.set(manifest.jobId, manifest);
  if (manifestSaveTimers.has(manifest.jobId)) return;
  const timer = setTimeout(() => {
    manifestSaveTimers.delete(manifest.jobId);
    const snap = pendingManifestSnapshots.get(manifest.jobId);
    pendingManifestSnapshots.delete(manifest.jobId);
    if (!snap) return;
    void (async () => {
      try {
        ensureStageDir(snap.jobId);
        const target = getJobManifestPath(snap.jobId);
        const tmp = `${target}.${process.pid}.tmp`;
        await fs.promises.writeFile(tmp, JSON.stringify(snap), 'utf8');
        await fs.promises.rename(tmp, target);
      } catch {
        // ignore background manifest write errors
      }
    })();
  }, 300);
  timer.unref?.();
  manifestSaveTimers.set(manifest.jobId, timer);
}

function scheduleStageDirCleanup(jobId: string): void {
  const prev = pendingStageCleanupTimers.get(jobId);
  if (prev) clearTimeout(prev);
  const timer = setTimeout(() => {
    pendingStageCleanupTimers.delete(jobId);
    const active = jobRegistry.get(jobId);
    if (active?.running) return;
    removeJobStageDir(jobId);
  }, STAGE_CLEANUP_GRACE_MS);
  timer.unref?.();
  pendingStageCleanupTimers.set(jobId, timer);
}

function isInstagramVideoCandidate(item: InstagramMediaItem): boolean {
  if (item.platform && item.platform !== 'instagram') return false;
  if (item.slides.length > 0 || item.videoUrl) return false;
  const url = item.url || '';
  if (!/(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(url)) {
    return false;
  }
  // Skip obvious photo-only posts so we never waste API calls re-scraping static images
  if (item.type === 'photo' && item.displayUrl && !item.isReel && !/\/(?:reel|reels|tv)\//i.test(url)) {
    return false;
  }
  return item.type === 'video' || Boolean(item.isReel) || /\/(?:reel|reels|tv)\//i.test(url) || !item.displayUrl;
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
  const pendingTimer = pendingStageCleanupTimers.get(jobId);
  if (pendingTimer) {
    clearTimeout(pendingTimer);
    pendingStageCleanupTimers.delete(jobId);
  }
  const mTimer = manifestSaveTimers.get(jobId);
  if (mTimer) {
    clearTimeout(mTimer);
    manifestSaveTimers.delete(jobId);
  }
  pendingManifestSnapshots.delete(jobId);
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

function isProbablyTextErrorPayload(head: Buffer): boolean {
  const sample = head
    .subarray(0, Math.min(head.length, 160))
    .toString('utf8')
    .trimStart()
    .toLowerCase();
  return (
    sample.startsWith('<!doctype html') ||
    sample.startsWith('<html') ||
    sample.startsWith('<?xml') ||
    sample.startsWith('<error') ||
    sample.startsWith('{"error"') ||
    sample.startsWith('{"message"') ||
    sample.startsWith('access denied') ||
    sample.startsWith('forbidden')
  );
}

/**
 * Walks top-level ISO BMFF boxes to confirm an MP4/M4A/MOV actually contains a `moov` atom,
 * catching truncated downloads even when upstream CDNs omit `Content-Length`.
 */
export async function hasMp4MoovAtom(filePath: string, fileSize: number): Promise<boolean> {
  let fh: fs.promises.FileHandle | null = null;
  try {
    fh = await fs.promises.open(filePath, 'r');
    const hdr = Buffer.alloc(16);
    let offset = 0;
    let boxesScanned = 0;
    const maxBoxes = 512;
    while (offset + 8 <= fileSize && boxesScanned < maxBoxes) {
      const toRead = Math.min(16, fileSize - offset);
      const { bytesRead } = await fh.read(hdr, 0, toRead, offset);
      if (bytesRead < 8) break;
      let boxSize = hdr.readUInt32BE(0);
      const boxType = hdr.subarray(4, 8).toString('ascii');
      if (boxType === 'moov') return true;
      if (boxSize === 1) {
        if (bytesRead < 16) break;
        const big = hdr.readBigUInt64BE(8);
        if (big < 16n || big > BigInt(fileSize)) break;
        boxSize = Number(big);
      } else if (boxSize === 0) {
        // Extends to EOF; no subsequent box can exist
        break;
      } else if (boxSize < 8) {
        break;
      }
      offset += boxSize;
      boxesScanned += 1;
    }
    return false;
  } catch {
    return false;
  } finally {
    await fh?.close().catch(() => {});
  }
}

/**
 * Validates that a downloaded media file is actually valid binary media matching its extension
 * rather than an empty file, HTML splash page, or JSON/XML CDN error body.
 */
export async function validateStagedMediaFile(
  filePath: string,
  ext: string
): Promise<{ valid: boolean; size: number; reason?: string }> {
  let stat: fs.Stats;
  try {
    stat = await fs.promises.stat(filePath);
  } catch {
    return { valid: false, size: 0, reason: 'Downloaded file missing on disk' };
  }
  if (stat.size <= 0) {
    return { valid: false, size: 0, reason: 'Downloaded file was empty (0 bytes)' };
  }

  const cleanExt = ext.replace(/^\.+/, '').toLowerCase();
  const isTextExt = ['json', 'csv', 'srt', 'txt', 'vtt'].includes(cleanExt);
  if (isTextExt) {
    return { valid: true, size: stat.size };
  }

  const headLen = Math.min(64, stat.size);
  const head = Buffer.alloc(headLen);
  const fh = await fs.promises.open(filePath, 'r');
  try {
    await fh.read(head, 0, headLen, 0);
  } finally {
    await fh.close();
  }

  if (stat.size < 65536 && isProbablyTextErrorPayload(head)) {
    return { valid: false, size: stat.size, reason: 'Upstream returned error page instead of media' };
  }

  if (cleanExt === 'mp4' || cleanExt === 'm4a' || cleanExt === 'mov') {
    if (stat.size < 256) {
      return { valid: false, size: stat.size, reason: 'Video/audio file truncated (< 256 bytes)' };
    }
    const asciiHead = head.subarray(0, Math.min(32, headLen)).toString('ascii');
    const hasContainerBox =
      asciiHead.includes('ftyp') ||
      asciiHead.includes('moov') ||
      asciiHead.includes('mdat') ||
      asciiHead.includes('wide') ||
      asciiHead.includes('free');
    if (!hasContainerBox) {
      return { valid: false, size: stat.size, reason: 'Invalid MP4/M4A container header' };
    }
    const hasMoov = await hasMp4MoovAtom(filePath, stat.size);
    if (!hasMoov) {
      return { valid: false, size: stat.size, reason: 'Truncated MP4/M4A (missing moov metadata atom)' };
    }
  } else if (cleanExt === 'webm') {
    const isEbml = headLen >= 4 && head[0] === 0x1a && head[1] === 0x45 && head[2] === 0xdf && head[3] === 0xa3;
    if (!isEbml) {
      return { valid: false, size: stat.size, reason: 'Invalid WebM/EBML header' };
    }
  } else if (cleanExt === 'jpg' || cleanExt === 'jpeg') {
    const isJpeg = headLen >= 2 && head[0] === 0xff && head[1] === 0xd8;
    const isWebp =
      headLen >= 12 &&
      head.subarray(0, 4).toString('ascii') === 'RIFF' &&
      head.subarray(8, 12).toString('ascii') === 'WEBP';
    const isPng =
      headLen >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    if (!isJpeg && !isWebp && !isPng) {
      return { valid: false, size: stat.size, reason: 'Invalid image header' };
    }
  } else if (cleanExt === 'png') {
    const isPng =
      headLen >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = headLen >= 2 && head[0] === 0xff && head[1] === 0xd8;
    if (!isPng && !isJpeg) {
      return { valid: false, size: stat.size, reason: 'Invalid PNG header' };
    }
  } else if (cleanExt === 'mp3') {
    const isId3 = headLen >= 3 && head.subarray(0, 3).toString('ascii') === 'ID3';
    const isMpegSync = headLen >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
    const isFtyp = headLen >= 12 && head.subarray(4, 8).toString('ascii') === 'ftyp';
    if (!isId3 && !isMpegSync && !isFtyp) {
      return { valid: false, size: stat.size, reason: 'Invalid MP3 audio header' };
    }
  }

  return { valid: true, size: stat.size };
}

function isExpiredOrBadMediaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  const status = (err as { status?: number })?.status;
  return (
    status === 403 ||
    status === 404 ||
    status === 410 ||
    msg.includes('http 403') ||
    msg.includes('http 404') ||
    msg.includes('http 410') ||
    msg.includes('returned html') ||
    msg.includes('error page instead of media') ||
    msg.includes('invalid mp4') ||
    msg.includes('invalid webm') ||
    msg.includes('invalid image') ||
    msg.includes('invalid mp3') ||
    msg.includes('truncated') ||
    msg.includes('expired')
  );
}

async function reResolveFreshTaskUrl(
  item: InstagramMediaItem,
  task: MediaDownloadTask,
  options: DownloadOptions,
  signal: AbortSignal,
  onRunStart: (info: RunStartInfo) => void
): Promise<string | null> {
  if (!item || signal.aborted) return null;
  if (task.remoteUrl.startsWith('/api/v1/ytdlp/stream?')) {
    return task.remoteUrl;
  }

  try {
    if (item.platform === 'youtube') {
      const map = await resolveYouTubeMediaUrls(
        [{ ...item, downloadUrl: undefined, videoUrl: undefined }],
        options.ytQuality || '1080p',
        options.ytFormat || 'mp4',
        undefined,
        { signal, onRunStart }
      );
      return map.get(item.id) || map.get(item.shortcode) || null;
    }

    if (item.platform === 'tiktok') {
      const ytdlpFallbackUrl =
        task.ext === 'mp4' || task.ext === 'webm'
          ? `/api/v1/ytdlp/stream?url=${encodeURIComponent(item.url)}&platform=tiktok&quality=2160p&format=${task.ext}`
          : null;
      const isCookieGatedTikTokUrl = (u?: string | null) =>
        Boolean(u && /v\d+-webapp-prime|tk=tt_chain_token/i.test(u));

      const fresh = await resolveTikTokItemFresh(item, signal);
      if (fresh) {
        if (task.ext === 'mp3') {
          return fresh.audioUrl || null;
        }
        if (item.slides.length > 0 && fresh.slides && fresh.slides.length > 0) {
          const slideMatch = /_s(\d+)/i.exec(task.archivePath);
          const slideIdx = slideMatch ? Math.max(0, Number.parseInt(slideMatch[1], 10) - 1) : 0;
          return fresh.slides[slideIdx] || fresh.slides[0] || fresh.displayUrl || null;
        }
        if (task.ext === 'jpg' || task.ext === 'jpeg' || task.ext === 'png') {
          return fresh.displayUrl || fresh.slides?.[0] || null;
        }
        if (fresh.videoUrl && !isCookieGatedTikTokUrl(fresh.videoUrl)) {
          return fresh.videoUrl;
        }
      }
      if (task.ext === 'mp3' || item.slides.length > 0) return null;
      if (ytdlpFallbackUrl && task.remoteUrl !== ytdlpFallbackUrl) {
        return ytdlpFallbackUrl;
      }
      const map = await resolveTikTokNoWatermarkUrls(
        [{ ...item, downloadUrl: undefined, videoUrl: undefined }],
        undefined,
        { signal, onRunStart }
      );
      const mapped = map.get(item.id) || map.get(item.shortcode) || null;
      if (mapped && !isCookieGatedTikTokUrl(mapped)) return mapped;
      return ytdlpFallbackUrl;
    }

    if (
      (item.platform === 'instagram' || !item.platform) &&
      /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(item.url)
    ) {
      const map = await resolveInstagramItemsMedia(
        [{ ...item, videoUrl: undefined }],
        undefined,
        { signal, onRunStart }
      );
      const fresh = map.get(item.id);
      if (!fresh) return null;
      if (task.ext === 'mp4') {
        const slideMatch = fresh.slides?.find((s) => s.isVideo && s.videoUrl);
        return fresh.videoUrl || slideMatch?.videoUrl || null;
      }
      return fresh.displayUrl || fresh.slides?.[0]?.displayUrl || null;
    }
  } catch {
    return null;
  }
  return null;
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
    let reportedBytes = 0;
    const outFile = await downloadWithYtdlpToFile(targetUrl, destPath, {
      platform,
      quality,
      format,
      signal,
      onProgress: (info) => {
        if (info.downloadedBytes > reportedBytes) {
          const delta = info.downloadedBytes - reportedBytes;
          reportedBytes = info.downloadedBytes;
          onChunk(delta);
        }
      },
    });
    if (outFile !== destPath && fs.existsSync(outFile)) {
      await fs.promises.rename(outFile, destPath);
    }
    const stat = await fs.promises.stat(destPath);
    if (stat.size > reportedBytes) {
      onChunk(stat.size - reportedBytes);
    }
    return;
  }

  const parsed = isAllowedInstagramMediaUrl(rawUrl);
  let lastError: (Error & { status?: number }) | null = null;
  const maxAttempts = 4;

  // Start fresh if a leftover file exists from an unrelated attempt
  if (fs.existsSync(destPath)) {
    try {
      fs.unlinkSync(destPath);
    } catch {
      // ignore
    }
  }

  for (let attempt = 0; attempt < maxAttempts; attempt++) {
    if (signal.aborted) {
      const err = new Error('Download cancelled');
      err.name = 'AbortError';
      throw err;
    }

    const attemptCtrl = new AbortController();
    const onParentAbort = () => attemptCtrl.abort(signal.reason);
    signal.addEventListener('abort', onParentAbort, { once: true });

    let connectTimer: NodeJS.Timeout | null = setTimeout(() => {
      attemptCtrl.abort(new Error('CDN connection timed out'));
    }, 45_000);
    let stallTimer: NodeJS.Timeout | null = null;
    const resetStallTimer = () => {
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => {
        attemptCtrl.abort(new Error('CDN stream stalled (no data for 30s)'));
      }, 30_000);
    };

    let existingSize = 0;
    try {
      if (attempt > 0 && fs.existsSync(destPath)) {
        existingSize = fs.statSync(destPath).size;
      }
    } catch {
      existingSize = 0;
    }

    try {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        Accept: '*/*',
      };
      if (existingSize > 0) {
        headers.Range = `bytes=${existingSize}-`;
      }
      if (
        /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
          parsed.hostname
        )
      ) {
        headers.Referer = 'https://www.tiktok.com/';
      }

      const res = await fetch(parsed.toString(), { headers, signal: attemptCtrl.signal });
      if (connectTimer) {
        clearTimeout(connectTimer);
        connectTimer = null;
      }

      // If Range offset already hit EOF (416), treat existing file as finished
      if (res.status === 416 && existingSize > 0) {
        const cr = res.headers.get('content-range') || '';
        const match = /^bytes\s+\*\/(\d+)$/i.exec(cr.trim());
        if (match && Number.parseInt(match[1], 10) === existingSize) {
          return;
        }
        // Misaligned partial file — clear and retry from byte 0
        try {
          fs.unlinkSync(destPath);
        } catch {
          // ignore
        }
        continue;
      }

      if (!res.ok || !res.body) {
        const httpErr = new Error(`CDN HTTP ${res.status}`) as Error & { status?: number };
        httpErr.status = res.status;
        // Fast-fail on expired/missing links so caller can trigger fresh URL re-resolution immediately
        if (res.status === 403 || res.status === 404 || res.status === 410) {
          throw httpErr;
        }
        throw httpErr;
      }
      const cType = (res.headers.get('content-type') || '').toLowerCase();
      if (cType.includes('text/html') || cType.includes('application/xhtml')) {
        const htmlErr = new Error('Source URL returned HTML instead of media') as Error & { status?: number };
        htmlErr.status = 502;
        throw htmlErr;
      }

      const contentRangeHeader = res.headers.get('content-range') || '';
      const rangeMatch = /^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i.exec(contentRangeHeader.trim());
      const canAppend =
        existingSize > 0 &&
        res.status === 206 &&
        Boolean(rangeMatch && Number.parseInt(rangeMatch[1], 10) === existingSize);

      if (!canAppend && existingSize > 0) {
        // Server ignored Range or offset didn't match — restart from byte 0
        existingSize = 0;
      }

      const contentEncoding = (res.headers.get('content-encoding') || '').toLowerCase();
      const isCompressed =
        contentEncoding.includes('gzip') ||
        contentEncoding.includes('br') ||
        contentEncoding.includes('deflate');
      const expectedContentLength = Number.parseInt(res.headers.get('content-length') || '', 10);
      let attemptBytes = 0;
      resetStallTimer();
      const meter = new Transform({
        transform(chunk: Buffer, _encoding, callback) {
          attemptBytes += chunk.length;
          resetStallTimer();
          onChunk(chunk.length);
          callback(null, chunk);
        },
      });

      const writeStream = fs.createWriteStream(destPath, { flags: canAppend ? 'a' : 'w' });
      await pipeline(Readable.fromWeb(res.body as never), meter, writeStream, { signal: attemptCtrl.signal });

      if (
        !isCompressed &&
        Number.isFinite(expectedContentLength) &&
        expectedContentLength > 0 &&
        attemptBytes < expectedContentLength
      ) {
        throw new Error(`Stream truncated (${attemptBytes}/${expectedContentLength} bytes)`);
      }
      return;
    } catch (err) {
      if (signal.aborted) {
        if (fs.existsSync(destPath)) {
          try {
            fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
        }
        const abortErr = new Error('Download cancelled');
        abortErr.name = 'AbortError';
        throw abortErr;
      }
      const wrapped =
        (attemptCtrl.signal.aborted && attemptCtrl.signal.reason instanceof Error
          ? attemptCtrl.signal.reason
          : err instanceof Error
            ? err
            : new Error(String(err))) as Error & { status?: number };
      lastError = wrapped;
      if (wrapped.status === 403 || wrapped.status === 404 || wrapped.status === 410) {
        if (fs.existsSync(destPath)) {
          try {
            fs.unlinkSync(destPath);
          } catch {
            // ignore
          }
        }
        throw wrapped;
      }
      if (attempt < maxAttempts - 1) {
        const backoff = Math.round(500 * Math.pow(2, attempt) + Math.random() * 250);
        await new Promise((r) => setTimeout(r, backoff));
      } else if (fs.existsSync(destPath)) {
        try {
          fs.unlinkSync(destPath);
        } catch {
          // ignore
        }
      }
    } finally {
      if (connectTimer) clearTimeout(connectTimer);
      if (stallTimer) clearTimeout(stallTimer);
      signal.removeEventListener('abort', onParentAbort);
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

  const freeBytes = checkFreeDiskBytes(JOBS_DIR);
  if (freeBytes !== null && freeBytes < MIN_FREE_DISK_BYTES) {
    const mb = Math.max(0, Math.round(freeBytes / (1024 * 1024)));
    throw new Error(`Low temporary disk space (${mb} MB free). Delete old exports from the Queue and retry.`);
  }

  const hasYouTube = items.some((i) => i.platform === 'youtube') || options.platform === 'youtube';
  const hasTikTokMissing =
    !options.tiktokAudioOnly &&
    items.some((i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl);
  const hasInstagramMissing = items.some(isInstagramVideoCandidate);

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

  enqueueOrRunZipJob(entry, manifest, false);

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

  enqueueOrRunZipJob(entry, manifest, true);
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
  let cacheHitBytes = 0;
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
    const hasInstagramMissing = !manifest.resolvedDone && workingItems.some(isInstagramVideoCandidate);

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
      const igTargets = workingItems.filter(isInstagramVideoCandidate);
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
    // Audio is ALWAYS dropped by default on video files unless the user explicitly allowed audio
    const effectiveMastering = options.mastering
      ? {
          ...ORIGINAL_MUTE_DEFAULTS,
          ...options.mastering,
          audioMode: options.mastering.audioMode ?? 'mute',
        }
      : { ...ORIGINAL_MUTE_DEFAULTS, enabled: false, profile: 'passthrough' as const, audioMode: 'mute' as const };
    const masteringActive = isMasteringRequired(effectiveMastering);
    const fullProcessingActive = Boolean(effectiveMastering.enabled === true);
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
          masteringActive && (fullProcessingActive || !isImageOrAudioExt)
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
              ? effectiveMastering
              : { enabled: false, profile: 'passthrough', audioMode: 'original', maxResolutionHeight: null },
            subtitlesText: task.subtitlesText,
          });
          const cached = await getCachedMasterFile(cacheKey, safeExt);
          let finalSize = 0;
          let wasCacheHit = false;

          if (cached) {
            job.currentLabel = `Cache hit · ${task.label}`;
            throttledEmit();
            await linkOrCopyFile(cached.filePath, stagePath);
            finalSize = cached.size;
            wasCacheHit = true;
            cacheHitBytes += finalSize;
            job.cacheHits = (job.cacheHits || 0) + 1;
            job.bytesDownloaded = baseBytesAtStart + sessionBytes + cacheHitBytes;
          } else {
            const downloadAndValidateOnce = async (targetUrl: string): Promise<number> => {
              job.currentLabel = `Streaming ${task.label}`;
              throttledEmit();
              await streamMediaToFile(targetUrl, partPath, controller.signal, (bytes) => {
                sessionBytes += bytes;
                job.bytesDownloaded = baseBytesAtStart + sessionBytes + cacheHitBytes;
                const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
                job.speedBps = Math.round(sessionBytes / elapsedSecs);
                throttledEmit();
              });
              if (controller.signal.aborted) return 0;

              const rawCheck = await validateStagedMediaFile(partPath, safeExt);
              if (!rawCheck.valid) {
                throw Object.assign(new Error(rawCheck.reason || 'Downloaded media was corrupt.'), {
                  status: 422,
                });
              }
              return rawCheck.size;
            };

            let activeUrl = task.remoteUrl;
            let rawSize = 0;
            try {
              rawSize = await downloadAndValidateOnce(activeUrl);
            } catch (firstErr) {
              if (controller.signal.aborted || (firstErr instanceof Error && firstErr.name === 'AbortError')) {
                throw firstErr;
              }
              const targetItem = workingItems[task.itemIndex];
              if (targetItem && isExpiredOrBadMediaError(firstErr)) {
                job.currentLabel = `Refreshing link · ${task.label}`;
                throttledEmit(true);
                const freshUrl = await reResolveFreshTaskUrl(
                  targetItem,
                  task,
                  options,
                  controller.signal,
                  onRunStart
                );
                if (freshUrl && freshUrl !== activeUrl) {
                  const expiredUrl = activeUrl;
                  activeUrl = freshUrl;
                  task.remoteUrl = freshUrl;
                  // Sync sibling tasks & workingItems referencing the same expired URL
                  for (const sibling of tasks) {
                    if (sibling.itemIndex === task.itemIndex && sibling.remoteUrl === expiredUrl) {
                      sibling.remoteUrl = freshUrl;
                    }
                  }
                  const wItem = workingItems[task.itemIndex];
                  if (wItem) {
                    if (wItem.downloadUrl === expiredUrl) wItem.downloadUrl = freshUrl;
                    if (wItem.videoUrl === expiredUrl) wItem.videoUrl = freshUrl;
                    if (wItem.audioUrl === expiredUrl) wItem.audioUrl = freshUrl;
                    if (wItem.displayUrl === expiredUrl) wItem.displayUrl = freshUrl;
                    for (const slide of wItem.slides || []) {
                      if (slide.videoUrl === expiredUrl) slide.videoUrl = freshUrl;
                      if (slide.displayUrl === expiredUrl) slide.displayUrl = freshUrl;
                    }
                  }
                  manifest.workingItems = workingItems;
                  scheduleManifestSave(manifest);
                  rawSize = await downloadAndValidateOnce(freshUrl);
                } else {
                  throw firstErr;
                }
              } else {
                throw firstErr;
              }
            }
            if (controller.signal.aborted) return;

            if (shouldRunMasterForTask) {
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
                  mastering: { ...effectiveMastering, runQa: false },
                  seedIndex: task.itemIndex,
                },
                controller.signal
              );
              if (controller.signal.aborted) return;
              const outCheck = await validateStagedMediaFile(masteredPath, safeExt);
              if (!outCheck.valid) {
                throw new Error(outCheck.reason || 'Processed output file was invalid or empty.');
              }
              finalSize = outCheck.size;
              if (fs.existsSync(partPath)) fs.unlink(partPath, () => {});
              await fs.promises.rename(masteredPath, stagePath);
            } else {
              finalSize = rawSize;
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
          manifest.bytesDownloaded = baseBytesAtStart + sessionBytes + cacheHitBytes;
          scheduleManifestSave(manifest);

          const readyItem = buildReadyEntry(myIndex, finalSize, wasCacheHit);
          if (readyItem) {
            const currentReady = Array.isArray(job.readyFiles) ? job.readyFiles.filter((f) => f.index !== myIndex) : [];
            currentReady.push(readyItem);
            currentReady.sort((a, b) => a.index - b.index);
            job.readyFiles = currentReady;
          }
        } catch (err) {
          if (fs.existsSync(partPath)) fs.unlink(partPath, () => {});
          if (fs.existsSync(masteredPath)) fs.unlink(masteredPath, () => {});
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
          manifest.bytesDownloaded = baseBytesAtStart + sessionBytes + cacheHitBytes;
          scheduleManifestSave(manifest);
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
      archive.on('warning', (err: Error & { code?: string }) => {
        if (err.code !== 'ENOENT') reject(err);
      });
    });
    finishPromise.catch(() => {});
    archive.pipe(output);

    const orderedCompleted = Array.from(completedSet).sort((a, b) => a - b);
    let appendedMediaCount = 0;
    for (const idx of orderedCompleted) {
      const task = tasks[idx];
      if (!task) continue;
      const stagePath = getTaskStagePath(job.jobId, idx, task.ext);
      if (fs.existsSync(stagePath)) {
        archive.append(fs.createReadStream(stagePath), { name: task.archivePath, store: true });
        appendedMediaCount += 1;
      }
    }

    let appendedSidecarCount = 0;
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
          appendedSidecarCount += 1;
        }
      });
    }

    if (options.includeCaptions || options.includeMetadata) {
      const jsonStr = buildMetadataJson(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(jsonStr, { name: 'metadata.json', store: true });
      appendedSidecarCount += 1;
    }

    if (options.includeCsv) {
      const csvStr = buildMetadataCsv(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(csvStr, { name: 'metadata.csv', store: true });
      appendedSidecarCount += 1;
    }

    job.currentLabel = 'Finalizing & verifying ZIP integrity…';
    job.percent = 98;
    throttledEmit(true);

    await archive.finalize();
    await finishPromise;

    if (controller.signal.aborted) {
      throw Object.assign(new Error('Download cancelled'), { name: 'AbortError' });
    }

    const integrity = verifyZipArchiveFile(tmpZipPath);
    if (!integrity.valid) {
      throw new Error(integrity.error || 'Generated ZIP failed integrity verification.');
    }

    await fs.promises.rename(tmpZipPath, zipPath);

    const expectedMinEntries = appendedMediaCount + appendedSidecarCount;
    if (integrity.entryCount < expectedMinEntries) {
      throw new Error(
        `ZIP entry mismatch (verified ${integrity.entryCount}/${expectedMinEntries} files). Tap Resume to rebuild.`
      );
    }

    if (integrity.size > 0) {
      job.bytesDownloaded = integrity.size;
    }
    job.zipVerified = true;
    job.zipEntryCount = integrity.entryCount;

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
      failedList.length > 0
        ? `Verified ZIP ready (${failedList.length} failed — tap Retry)`
        : `Verified ZIP ready (${integrity.entryCount} files)`;
    job.downloadUrl = `/api/v1/download/${job.jobId}/file`;
    job.canResume = failedList.length > 0;
    if (failedList.length === 0) {
      // Flush manifest and keep staged files for a 5m grace period so live `Ready Now` links never 404 mid-tap
      saveManifestSync(manifest);
      scheduleStageDirCleanup(job.jobId);
    } else {
      saveManifestSync(manifest);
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

function readCentralDirectoryHeader(
  fd: number,
  fileSize: number
): { totalEntries: bigint; cdSize: bigint; cdOffset: bigint } | null {
  if (fileSize < 22) return null;
  const tailLen = Math.min(fileSize, 65557);
  const tail = Buffer.alloc(tailLen);
  fs.readSync(fd, tail, 0, tailLen, fileSize - tailLen);
  let eocdPos = -1;
  for (let i = tailLen - 22; i >= 0; i--) {
    if (tail.readUInt32LE(i) === 0x06054b50) {
      const commentLen = tail.readUInt16LE(i + 20);
      if (i + 22 + commentLen !== tailLen) continue;
      eocdPos = i;
      break;
    }
  }
  if (eocdPos === -1) return null;

  let totalEntries = BigInt(tail.readUInt16LE(eocdPos + 10));
  let cdSize = BigInt(tail.readUInt32LE(eocdPos + 12));
  let cdOffset = BigInt(tail.readUInt32LE(eocdPos + 16));

  // Check for ZIP64 End of Central Directory Locator right before EOCD
  if (
    eocdPos >= 20 &&
    (totalEntries === 0xffffn || cdSize === 0xffffffffn || cdOffset === 0xffffffffn)
  ) {
    const locPos = eocdPos - 20;
    if (tail.readUInt32LE(locPos) === 0x07064b50) {
      const zip64EocdOffset = Number(tail.readBigUInt64LE(locPos + 8));
      if (zip64EocdOffset >= 0 && zip64EocdOffset + 56 <= fileSize) {
        const z64 = Buffer.alloc(56);
        fs.readSync(fd, z64, 0, 56, zip64EocdOffset);
        if (z64.readUInt32LE(0) === 0x06064b50) {
          totalEntries = z64.readBigUInt64LE(32);
          cdSize = z64.readBigUInt64LE(40);
          cdOffset = z64.readBigUInt64LE(48);
        }
      }
    }
  }

  if (cdOffset < 0n || cdSize < 0n || cdOffset + cdSize > BigInt(fileSize)) {
    return null;
  }
  return { totalEntries, cdSize, cdOffset };
}

export function verifyZipArchiveFile(filePath: string): {
  valid: boolean;
  size: number;
  entryCount: number;
  error?: string;
} {
  let fd: number | null = null;
  try {
    const stat = fs.statSync(filePath);
    if (!stat.isFile() || stat.size < 22) {
      return { valid: false, size: stat.size, entryCount: 0, error: 'Archive file is too small or empty.' };
    }
    fd = fs.openSync(filePath, 'r');
    const head = Buffer.alloc(4);
    fs.readSync(fd, head, 0, 4, 0);
    const sig = head.readUInt32LE(0);
    // Valid local header (0x04034b50) or empty archive EOCD (0x06054b50)
    if (sig !== 0x04034b50 && sig !== 0x06054b50) {
      return { valid: false, size: stat.size, entryCount: 0, error: 'Archive missing valid ZIP magic header.' };
    }
    const cd = readCentralDirectoryHeader(fd, stat.size);
    if (!cd) {
      return { valid: false, size: stat.size, entryCount: 0, error: 'Archive missing valid ZIP central directory.' };
    }
    const maxSafeCd = 64 * 1024 * 1024;
    if (cd.cdSize > BigInt(maxSafeCd)) {
      return { valid: true, size: stat.size, entryCount: Number(cd.totalEntries) };
    }
    const cdSizeNum = Number(cd.cdSize);
    const cdBuf = Buffer.alloc(cdSizeNum);
    fs.readSync(fd, cdBuf, 0, cdSizeNum, Number(cd.cdOffset));
    let offset = 0;
    let parsedCount = 0;
    const expected = Number(cd.totalEntries);
    while (parsedCount < expected && offset + 46 <= cdBuf.length) {
      if (cdBuf.readUInt32LE(offset) !== 0x02014b50) {
        return {
          valid: false,
          size: stat.size,
          entryCount: parsedCount,
          error: `Corrupt central directory entry at index ${parsedCount}.`,
        };
      }
      const nameLen = cdBuf.readUInt16LE(offset + 28);
      const extraLen = cdBuf.readUInt16LE(offset + 30);
      const commentLen = cdBuf.readUInt16LE(offset + 32);
      offset += 46 + nameLen + extraLen + commentLen;
      parsedCount += 1;
    }
    if (parsedCount !== expected) {
      return {
        valid: false,
        size: stat.size,
        entryCount: parsedCount,
        error: `ZIP central directory truncated (${parsedCount}/${expected} entries).`,
      };
    }
    return { valid: true, size: stat.size, entryCount: parsedCount };
  } catch (err) {
    return {
      valid: false,
      size: 0,
      entryCount: 0,
      error: err instanceof Error ? err.message : 'ZIP verification error.',
    };
  } finally {
    if (fd !== null) {
      try {
        fs.closeSync(fd);
      } catch {
        // ignore
      }
    }
  }
}

export function verifyDownloadJobArchive(jobId: string): {
  valid: boolean;
  size: number;
  entryCount: number;
  error?: string;
} | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo || !fileInfo.fileName.toLowerCase().endsWith('.zip')) return null;
  return verifyZipArchiveFile(fileInfo.filePath);
}

export function listDownloadJobEntries(jobId: string): ZipEntryMeta[] | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo || !fileInfo.fileName.toLowerCase().endsWith('.zip')) return null;

  const fd = fs.openSync(fileInfo.filePath, 'r');
  try {
    const stat = fs.fstatSync(fd);
    const fileSize = stat.size;
    const cd = readCentralDirectoryHeader(fd, fileSize);
    if (!cd) return null;
    if (cd.cdSize > 64n * 1024n * 1024n) return null;

    const totalEntries = Number(cd.totalEntries);
    const cdSize = Number(cd.cdSize);
    const cdOffset = Number(cd.cdOffset);
    const cdBuf = Buffer.alloc(cdSize);
    fs.readSync(fd, cdBuf, 0, cdSize, cdOffset);

    const entries: ZipEntryMeta[] = [];
    let offset = 0;
    for (let i = 0; i < totalEntries && offset + 46 <= cdBuf.length; i++) {
      if (cdBuf.readUInt32LE(offset) !== 0x02014b50) break;
      const compressMethod = cdBuf.readUInt16LE(offset + 10);
      let compressedSize = cdBuf.readUInt32LE(offset + 20);
      let uncompressedSize = cdBuf.readUInt32LE(offset + 24);
      const nameLen = cdBuf.readUInt16LE(offset + 28);
      const extraLen = cdBuf.readUInt16LE(offset + 30);
      const commentLen = cdBuf.readUInt16LE(offset + 32);
      let localHeaderOffset = cdBuf.readUInt32LE(offset + 42);
      const nameStart = offset + 46;
      const name = cdBuf.toString('utf8', nameStart, nameStart + nameLen);

      // Parse ZIP64 extra field (header ID 0x0001) when 32-bit fields overflow to 0xFFFFFFFF
      if (
        (uncompressedSize === 0xffffffff ||
          compressedSize === 0xffffffff ||
          localHeaderOffset === 0xffffffff) &&
        extraLen >= 4
      ) {
        let exPos = nameStart + nameLen;
        const exEnd = exPos + extraLen;
        while (exPos + 4 <= exEnd && exPos + 4 <= cdBuf.length) {
          const id = cdBuf.readUInt16LE(exPos);
          const sz = cdBuf.readUInt16LE(exPos + 2);
          if (id === 0x0001) {
            let fieldPos = exPos + 4;
            if (uncompressedSize === 0xffffffff && fieldPos + 8 <= exEnd) {
              uncompressedSize = Number(cdBuf.readBigUInt64LE(fieldPos));
              fieldPos += 8;
            }
            if (compressedSize === 0xffffffff && fieldPos + 8 <= exEnd) {
              compressedSize = Number(cdBuf.readBigUInt64LE(fieldPos));
              fieldPos += 8;
            }
            if (localHeaderOffset === 0xffffffff && fieldPos + 8 <= exEnd) {
              localHeaderOffset = Number(cdBuf.readBigUInt64LE(fieldPos));
            }
            break;
          }
          exPos += 4 + sz;
        }
      }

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

// Default 20 MB per part so every part stays safely below 32 MB proxy caps and mobile RAM limits
export const SAFE_DEFAULT_PART_BYTES = 20 * 1024 * 1024;
// Safe ceiling when splitting strictly by video count (e.g. 10 videos per file) so normal
// phone-sized clips stay grouped 10-per-ZIP while huge 4K batches still stay safe.
export const MAX_COUNT_MODE_PART_BYTES = 120 * 1024 * 1024;

export function listDownloadJobParts(
  jobId: string,
  maxPartBytes = SAFE_DEFAULT_PART_BYTES,
  maxEntriesPerPart?: number
): ZipPartMeta[] | null {
  const fileInfo = getDownloadJobFile(jobId);
  if (!fileInfo || !fileInfo.fileName.toLowerCase().endsWith('.zip')) return null;
  const entries = listDownloadJobEntries(jobId);
  if (!entries) return null;

  const storeEntries = entries.filter((e) => e.compressMethod === 0 && e.size > 0);
  const skippedCount = entries.length - storeEntries.length;
  if (skippedCount > 0) {
    console.warn(`[zipWorker] listDownloadJobParts(${jobId}): skipped ${skippedCount} compressed or 0-byte entries`);
  }
  if (storeEntries.length === 0) return [];

  const countLimit =
    typeof maxEntriesPerPart === 'number' && Number.isFinite(maxEntriesPerPart) && maxEntriesPerPart > 0
      ? Math.max(1, Math.min(100, Math.round(maxEntriesPerPart)))
      : 0;
  const effectiveMaxBytes =
    countLimit > 0 ? Math.max(maxPartBytes, MAX_COUNT_MODE_PART_BYTES) : maxPartBytes;

  const groups: Array<{ entryIndices: number[]; estimatedSize: number }> = [];
  let currentIndices: number[] = [];
  let currentBytes = 0;

  for (const entry of storeEntries) {
    // Account for local + central headers, UTF-8 filename length (2x), and ZIP64 margin
    const nameBytes = Buffer.byteLength(entry.name || '', 'utf8');
    const entrySize = Math.max(0, entry.size) + 96 + nameBytes * 2 + 64;
    const hitCountLimit = countLimit > 0 && currentIndices.length >= countLimit;
    const hitByteLimit = currentIndices.length > 0 && currentBytes + entrySize > effectiveMaxBytes;
    if (currentIndices.length > 0 && (hitCountLimit || hitByteLimit)) {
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
    estimatedSize: g.estimatedSize + 128,
  }));
}

const partBuildLocks = new Map<string, Promise<{ filePath: string; fileName: string; size: number } | null>>();

export async function buildOrGetDownloadJobPartFile(
  jobId: string,
  partIndex: number,
  maxPartBytes = SAFE_DEFAULT_PART_BYTES,
  maxEntriesPerPart?: number
): Promise<{ filePath: string; fileName: string; size: number } | null> {
  if (!isSafeJobId(jobId) || !Number.isInteger(partIndex) || partIndex < 0) return null;
  const parts = listDownloadJobParts(jobId, maxPartBytes, maxEntriesPerPart);
  if (!parts || partIndex >= parts.length) return null;
  const part = parts[partIndex];

  const countLimit =
    typeof maxEntriesPerPart === 'number' && Number.isFinite(maxEntriesPerPart) && maxEntriesPerPart > 0
      ? Math.max(1, Math.min(100, Math.round(maxEntriesPerPart)))
      : 0;
  const maxMbTag = Math.max(1, Math.round(maxPartBytes / (1024 * 1024)));
  const cacheTag = countLimit > 0 ? `${countLimit}v_${maxMbTag}mb` : `${maxMbTag}mb`;
  const partsDir = path.join(getJobStageDir(jobId), `parts_${cacheTag}`);
  const targetPath = path.join(partsDir, `part_${partIndex}.zip`);
  if (fs.existsSync(targetPath)) {
    const check = verifyZipArchiveFile(targetPath);
    if (check.valid && check.size > 22 && check.entryCount === part.entryCount) {
      return { filePath: targetPath, fileName: part.fileName, size: check.size };
    }
    fs.unlink(targetPath, () => {});
  }

  const lockKey = `${jobId}:${cacheTag}:${partIndex}`;
  const existingLock = partBuildLocks.get(lockKey);
  if (existingLock) return existingLock;

  const buildPromise = (async () => {
    const tmpPath = `${targetPath}.${Date.now()}.tmp`;
    try {
      await fs.promises.mkdir(partsDir, { recursive: true });
      const output = fs.createWriteStream(tmpPath);
      const archive = new ZipArchive({ store: true });

      const finishPromise = new Promise<void>((resolve, reject) => {
        output.on('close', () => resolve());
        output.on('error', (err: Error) => reject(err));
        archive.on('error', (err: Error) => reject(err));
        archive.on('warning', (err: Error & { code?: string }) => {
          if (err.code !== 'ENOENT') reject(err);
        });
      });
      finishPromise.catch(() => {});
      archive.pipe(output);

      // Single central-directory parse & single fd open (O(N) instead of O(N^2))
      const fileInfo = getDownloadJobFile(jobId);
      const allEntries = fileInfo ? listDownloadJobEntries(jobId) : null;
      if (!fileInfo || !allEntries) {
        throw new Error('Source ZIP unreadable while building part.');
      }
      const entryByIndex = new Map<number, ZipEntryMeta>();
      for (const e of allEntries) entryByIndex.set(e.index, e);

      const srcFd = fs.openSync(fileInfo.filePath, 'r');
      let appendedToPart = 0;
      try {
        const lh = Buffer.alloc(30);
        for (const entryIdx of part.entryIndices) {
          const entry = entryByIndex.get(entryIdx);
          if (!entry || entry.compressMethod !== 0 || entry.size <= 0) {
            console.warn(`[zipWorker] Skipped entry #${entryIdx} while building part ${partIndex + 1} of ${jobId}`);
            continue;
          }
          fs.readSync(srcFd, lh, 0, 30, entry.localHeaderOffset);
          if (lh.readUInt32LE(0) !== 0x04034b50) {
            console.warn(`[zipWorker] Invalid local header for entry #${entryIdx} in ${jobId}`);
            continue;
          }
          const nameLen = lh.readUInt16LE(26);
          const extraLen = lh.readUInt16LE(28);
          const dataOffset = entry.localHeaderOffset + 30 + nameLen + extraLen;
          const stream = fs.createReadStream(fileInfo.filePath, {
            start: dataOffset,
            end: dataOffset + entry.size - 1,
          });
          archive.append(stream, { name: entry.name, store: true });
          appendedToPart += 1;
        }
      } finally {
        fs.closeSync(srcFd);
      }

      if (appendedToPart === 0) {
        throw new Error('No valid entries remained for this ZIP part.');
      }

      await archive.finalize();
      await finishPromise;
      const check = verifyZipArchiveFile(tmpPath);
      if (!check.valid || check.entryCount !== appendedToPart) {
        throw new Error(check.error || `Part ZIP entry count mismatch (${check.entryCount}/${appendedToPart})`);
      }
      await fs.promises.rename(tmpPath, targetPath);
      return { filePath: targetPath, fileName: part.fileName, size: check.size };
    } catch {
      if (fs.existsSync(tmpPath)) {
        fs.unlink(tmpPath, () => {});
      }
      return null;
    } finally {
      partBuildLocks.delete(lockKey);
    }
  })();

  partBuildLocks.set(lockKey, buildPromise);
  return buildPromise;
}



