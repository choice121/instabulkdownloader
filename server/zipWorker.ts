import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ZipArchive } from 'archiver';
import { isAllowedInstagramMediaUrl } from './instagramService';
import { resolveTikTokNoWatermarkUrls } from './tiktokService';
import { resolveYouTubeMediaUrls } from './youtubeService';
import type { DownloadJobStatus, DownloadOptions, InstagramMediaItem } from '../src/types/instagram';

const JOBS_DIR = path.join(os.tmpdir(), 'ibd-zip-jobs');
if (!fs.existsSync(JOBS_DIR)) {
  fs.mkdirSync(JOBS_DIR, { recursive: true });
}

const jobs = new Map<string, DownloadJobStatus>();
const jobFilePaths = new Map<string, string>();

// Clean up expired jobs older than 2 hours periodically
setInterval(() => {
  const cutoff = Date.now() - 2 * 60 * 60 * 1000;
  for (const [jobId, job] of jobs.entries()) {
    if (job.createdAt < cutoff) {
      const filePath = jobFilePaths.get(jobId);
      if (filePath && fs.existsSync(filePath)) {
        fs.unlink(filePath, () => {});
      }
      jobs.delete(jobId);
      jobFilePaths.delete(jobId);
    }
  }
}, 15 * 60 * 1000).unref();

function sanitizeFileSegment(name: string, fallback = 'media_archive'): string {
  const cleaned = String(name || fallback)
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 80);
  return cleaned || fallback;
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
  itemIndex: number;
  label: string;
}

function buildFileTasks(items: InstagramMediaItem[], options: DownloadOptions): MediaDownloadTask[] {
  const tasks: MediaDownloadTask[] = [];
  const ytFormat = options.ytFormat || 'mp4';
  const isYtAudioOnly = ytFormat === 'mp3' || ytFormat === 'm4a';

  items.forEach((item, idx) => {
    const datePrefix = item.timestamp ? item.timestamp.slice(0, 10) : 'media';
    const rawLabel = item.title
      ? sanitizeFileSegment(item.title, item.shortcode)
      : sanitizeFileSegment(item.shortcode, item.id);
    const baseName = `${String(idx + 1).padStart(4, '0')}_${datePrefix}_${rawLabel}`;

    if (item.platform === 'youtube') {
      const folder = options.organizeFolders
        ? isYtAudioOnly
          ? 'audio/'
          : item.source === 'short'
            ? 'shorts/'
            : 'videos/'
        : '';

      const mediaUrl = item.downloadUrl || item.videoUrl;
      if (mediaUrl) {
        const fileName = `${baseName}.${ytFormat}`;
        tasks.push({
          archivePath: `${folder}${fileName}`,
          remoteUrl: mediaUrl,
          itemIndex: idx,
          label: fileName,
        });
      }

      if (options.includeThumbnails && item.displayUrl) {
        const thumbFolder = options.organizeFolders ? 'thumbnails/' : '';
        const thumbFile = `${baseName}_thumb.jpg`;
        tasks.push({
          archivePath: `${thumbFolder}${thumbFile}`,
          remoteUrl: item.displayUrl,
          itemIndex: idx,
          label: thumbFile,
        });
      }
      return;
    }

    if (item.platform === 'tiktok') {
      if (options.tiktokAudioOnly) {
        if (item.audioUrl) {
          const folder = options.organizeFolders ? 'sounds/' : '';
          const audioFile = `${baseName}_sound.mp3`;
          tasks.push({
            archivePath: `${folder}${audioFile}`,
            remoteUrl: item.audioUrl,
            itemIndex: idx,
            label: audioFile,
          });
        }
      } else if (item.slides.length > 0) {
        const folder = options.organizeFolders ? `slideshows/${baseName}/` : '';
        item.slides.forEach((slide, sIdx) => {
          if (!slide.displayUrl) return;
          const fileName = `${baseName}_slide_${sIdx + 1}.jpg`;
          tasks.push({
            archivePath: `${folder}${fileName}`,
            remoteUrl: slide.displayUrl,
            itemIndex: idx,
            label: fileName,
          });
        });
      } else {
        const videoSrc = item.downloadUrl || item.videoUrl;
        if (videoSrc) {
          const folder = options.organizeFolders ? (item.source === 'repost' ? 'reposts/' : 'videos/') : '';
          const fileName = `${baseName}_no_watermark.mp4`;
          tasks.push({
            archivePath: `${folder}${fileName}`,
            remoteUrl: videoSrc,
            itemIndex: idx,
            label: fileName,
          });
        }
      }

      if (options.includeSounds && !options.tiktokAudioOnly && item.audioUrl) {
        const soundFolder = options.organizeFolders ? 'sounds/' : '';
        const soundFile = `${baseName}_sound.mp3`;
        tasks.push({
          archivePath: `${soundFolder}${soundFile}`,
          remoteUrl: item.audioUrl,
          itemIndex: idx,
          label: soundFile,
        });
      }

      if (options.includeThumbnails && item.displayUrl) {
        const thumbFolder = options.organizeFolders ? 'thumbnails/' : '';
        const thumbFile = `${baseName}_cover.jpg`;
        tasks.push({
          archivePath: `${thumbFolder}${thumbFile}`,
          remoteUrl: item.displayUrl,
          itemIndex: idx,
          label: thumbFile,
        });
      }
      return;
    }

    // Instagram media tasks
    let folder = '';
    if (options.organizeFolders) {
      if (item.source === 'story') folder = 'stories/';
      else if (item.source === 'highlight') folder = 'highlights/';
      else if (item.isReel) folder = 'reels/';
      else if (item.type === 'carousel') folder = 'carousels/';
      else if (item.type === 'video') folder = 'videos/';
      else folder = 'photos/';
    }

    if (item.slides.length > 0) {
      item.slides.forEach((slide, sIdx) => {
        const remoteUrl = slide.isVideo && slide.videoUrl ? slide.videoUrl : slide.displayUrl;
        if (!remoteUrl) return;
        const ext = slide.isVideo ? 'mp4' : 'jpg';
        const slideSubfolder = options.organizeFolders && item.type === 'carousel' ? `${folder}${baseName}/` : folder;
        const fileName = `${baseName}_slide_${sIdx + 1}.${ext}`;
        tasks.push({
          archivePath: `${slideSubfolder}${fileName}`,
          remoteUrl,
          itemIndex: idx,
          label: fileName,
        });
      });
    } else {
      const isVid = item.type === 'video' && Boolean(item.videoUrl);
      const remoteUrl = isVid ? item.videoUrl! : item.displayUrl;
      if (remoteUrl) {
        const ext = isVid ? 'mp4' : 'jpg';
        const fileName = `${baseName}.${ext}`;
        tasks.push({
          archivePath: `${folder}${fileName}`,
          remoteUrl,
          itemIndex: idx,
          label: fileName,
        });
      }
    }
  });

  return tasks;
}

async function fetchMediaBuffer(rawUrl: string): Promise<Buffer> {
  const parsed = isAllowedInstagramMediaUrl(rawUrl);
  let lastError: Error | null = null;

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await fetch(parsed.toString(), {
        headers: {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
          Referer: 'https://www.tiktok.com/',
          Accept: '*/*',
        },
      });
      if (!res.ok) {
        throw new Error(`CDN HTTP ${res.status}`);
      }
      const arr = await res.arrayBuffer();
      return Buffer.from(arr);
    } catch (err) {
      lastError = err instanceof Error ? err : new Error(String(err));
      await new Promise((r) => setTimeout(r, 350));
    }
  }

  throw lastError || new Error('Failed to fetch media');
}

export function startDownloadJob(items: InstagramMediaItem[], options: DownloadOptions): DownloadJobStatus {
  const jobId = crypto.randomUUID();
  const baseZipName = sanitizeFileSegment(options.zipName.replace(/\.(zip|json|csv)$/i, ''), 'media_archive');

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
      totalItems: items.length,
      processedItems: items.length,
      totalFiles: 1,
      processedFiles: 1,
      failedFiles: 0,
      bytesDownloaded: Buffer.byteLength(content, 'utf8'),
      speedBps: 0,
      percent: 100,
      currentLabel: 'Metadata ready',
      fileName,
      isMetadataOnly: true,
      downloadUrl: `/api/v1/instagram/download/${jobId}/file`,
      createdAt: Date.now(),
    };
    jobs.set(jobId, status);
    jobFilePaths.set(jobId, targetPath);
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

  const status: DownloadJobStatus = {
    jobId,
    status: 'processing',
    totalItems: items.length,
    processedItems: 0,
    totalFiles: items.length,
    processedFiles: 0,
    failedFiles: 0,
    bytesDownloaded: 0,
    speedBps: 0,
    percent: 2,
    currentLabel: hasYouTube
      ? 'Resolving YouTube HD streams…'
      : hasTikTokMissing
        ? 'Extracting watermark-free TikTok streams…'
        : 'Initializing parallel ZIP engine…',
    fileName,
    createdAt: Date.now(),
  };

  jobs.set(jobId, status);
  jobFilePaths.set(jobId, zipPath);

  void processZipJob(jobId, zipPath, items, options, hasYouTube, hasTikTokMissing);

  return status;
}

async function processZipJob(
  jobId: string,
  zipPath: string,
  items: InstagramMediaItem[],
  options: DownloadOptions,
  hasYouTube: boolean,
  hasTikTokMissing: boolean
): Promise<void> {
  const job = jobs.get(jobId);
  if (!job) return;

  const startedAt = Date.now();
  try {
    const output = fs.createWriteStream(zipPath);
    const archive = new ZipArchive({ zlib: { level: 5 } });

    const finishPromise = new Promise<void>((resolve, reject) => {
      output.on('close', () => resolve());
      output.on('error', (err: Error) => reject(err));
      archive.on('error', (err: Error) => reject(err));
    });
    finishPromise.catch(() => {});

    archive.pipe(output);

    let workingItems = items;
    const progressBase = hasYouTube || hasTikTokMissing ? 40 : 0;

    if (hasYouTube) {
      const ytItems = workingItems.filter((i) => i.platform === 'youtube' && !i.downloadUrl);
      if (ytItems.length > 0) {
        const resolvedMap = await resolveYouTubeMediaUrls(
          ytItems,
          options.ytQuality || '1080p',
          options.ytFormat || 'mp4',
          (resolved, total) => {
            job.currentLabel = `Extracting YouTube streams (${resolved}/${total})…`;
            job.percent = Math.min(39, Math.round((resolved / Math.max(1, total)) * 39));
          }
        );

        workingItems = workingItems.map((item) => {
          if (item.platform !== 'youtube' || item.downloadUrl) return item;
          const match = resolvedMap.get(item.id) || resolvedMap.get(item.shortcode);
          return match ? { ...item, downloadUrl: match } : item;
        });
      }
    }

    if (hasTikTokMissing) {
      const ttItems = workingItems.filter(
        (i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl
      );
      if (ttItems.length > 0) {
        const resolvedMap = await resolveTikTokNoWatermarkUrls(ttItems, (resolved, total) => {
          job.currentLabel = `Extracting watermark-free TikToks (${resolved}/${total})…`;
          job.percent = Math.min(39, Math.round((resolved / Math.max(1, total)) * 39));
        });

        workingItems = workingItems.map((item) => {
          if (item.platform !== 'tiktok' || item.downloadUrl || item.videoUrl) return item;
          const match = resolvedMap.get(item.id) || resolvedMap.get(item.shortcode);
          return match ? { ...item, downloadUrl: match, videoUrl: match, isWatermarkFree: true } : item;
        });
      }
    }

    const tasks = buildFileTasks(workingItems, options);
    job.totalFiles = tasks.length;

    const completedItemIndices = new Set<number>();
    const concurrency = 6;
    let cursor = 0;

    const worker = async () => {
      while (cursor < tasks.length) {
        const myIndex = cursor++;
        const task = tasks[myIndex];
        job.currentLabel = `Downloading ${task.label}`;
        try {
          const buf = await fetchMediaBuffer(task.remoteUrl);
          archive.append(buf, { name: task.archivePath });
          job.bytesDownloaded += buf.length;
          completedItemIndices.add(task.itemIndex);
        } catch {
          job.failedFiles += 1;
        } finally {
          job.processedFiles += 1;
          job.processedItems = completedItemIndices.size;
          const elapsedSecs = Math.max(0.2, (Date.now() - startedAt) / 1000);
          job.speedBps = Math.round(job.bytesDownloaded / elapsedSecs);
          const span = 98 - progressBase;
          job.percent =
            tasks.length > 0
              ? Math.min(98, progressBase + Math.round((job.processedFiles / tasks.length) * span))
              : 98;
        }
      }
    };

    await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));

    if (options.includeSubtitles) {
      const subFolder = options.organizeFolders ? 'subtitles/' : '';
      workingItems.forEach((item, idx) => {
        if (item.subtitlesText) {
          const name = `${String(idx + 1).padStart(4, '0')}_${sanitizeFileSegment(item.title || item.shortcode, item.id)}.srt`;
          archive.append(item.subtitlesText, { name: `${subFolder}${name}` });
        }
      });
    }

    if (options.includeCaptions || options.includeMetadata) {
      const jsonStr = buildMetadataJson(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(jsonStr, { name: 'metadata.json' });
    }

    if (options.includeCsv) {
      const csvStr = buildMetadataCsv(workingItems, options.includeCaptions, options.includeMetadata);
      archive.append(csvStr, { name: 'metadata.csv' });
    }

    job.currentLabel = 'Finalizing ZIP archive…';
    await archive.finalize();
    await finishPromise;

    job.status = 'ready';
    job.percent = 100;
    job.processedItems = workingItems.length;
    job.currentLabel = 'Ready to download';
    job.downloadUrl = `/api/v1/instagram/download/${jobId}/file`;
  } catch (err) {
    job.status = 'error';
    job.error = err instanceof Error ? err.message : 'Failed to package ZIP archive.';
  }
}

export function getDownloadJob(jobId: string): DownloadJobStatus | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  return jobs.get(jobId) || null;
}

export function getDownloadJobFile(jobId: string): { filePath: string; fileName: string } | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  const job = jobs.get(jobId);
  const filePath = jobFilePaths.get(jobId);
  if (!job || !filePath || job.status !== 'ready') return null;

  const resolved = path.resolve(filePath);
  if (!resolved.startsWith(JOBS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  return { filePath: resolved, fileName: job.fileName };
}
