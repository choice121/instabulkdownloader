import { proxyMediaUrl } from './format';
import { buildArchiveRelativePath, sanitizePathSegment } from './templates';
import type {
  DownloadJobStatus,
  DownloadOptions,
  FailedFileEntry,
  InstagramMediaItem,
} from '../types/instagram';

export interface FileSystemWritableFileStreamLike {
  write: (data: BufferSource | Blob | string) => Promise<void>;
  close: () => Promise<void>;
  abort?: () => Promise<void>;
}

export interface FileSystemFileHandleLike {
  createWritable: () => Promise<FileSystemWritableFileStreamLike>;
}

export interface FileSystemDirectoryHandleLike {
  name: string;
  getDirectoryHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemDirectoryHandleLike>;
  getFileHandle: (name: string, options?: { create?: boolean }) => Promise<FileSystemFileHandleLike>;
  queryPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
  requestPermission?: (desc?: { mode?: 'read' | 'readwrite' }) => Promise<'granted' | 'denied' | 'prompt'>;
}

export function isFileSystemAccessSupported(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { showDirectoryPicker?: unknown }).showDirectoryPicker === 'function';
}

export function isDirectoryPickerBlockedError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const name = (err as { name?: string }).name || '';
  const message = (err as { message?: string }).message || '';
  return (
    name === 'SecurityError' ||
    name === 'NotAllowedError' ||
    /cross origin|sub frames|user activation|Chromium browser/i.test(message)
  );
}

export async function ensureDirectoryPermission(
  handle: FileSystemDirectoryHandleLike,
  requestIfPrompt = true
): Promise<boolean> {
  try {
    if (typeof handle.queryPermission === 'function') {
      const state = await handle.queryPermission({ mode: 'readwrite' });
      if (state === 'granted') return true;
      if (requestIfPrompt && typeof handle.requestPermission === 'function') {
        const next = await handle.requestPermission({ mode: 'readwrite' });
        return next === 'granted';
      }
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export async function pickLocalDirectory(): Promise<FileSystemDirectoryHandleLike> {
  const picker = (window as unknown as {
    showDirectoryPicker?: (opts?: {
      id?: string;
      mode?: 'read' | 'readwrite';
      startIn?: 'desktop' | 'documents' | 'downloads' | 'music' | 'pictures' | 'videos';
    }) => Promise<FileSystemDirectoryHandleLike>;
  }).showDirectoryPicker;
  if (!picker) {
    throw new Error('Direct folder saving requires a Chromium browser (Chrome, Edge, Brave, Arc).');
  }
  try {
    return await picker({ id: 'choice_properties_exports', mode: 'readwrite', startIn: 'videos' });
  } catch (err) {
    if (err instanceof TypeError) {
      return picker({ mode: 'readwrite' });
    }
    throw err;
  }
}

export async function writeBlobOrResponseToFolder(
  rootHandle: FileSystemDirectoryHandleLike,
  subfolderName: string | null,
  fileName: string,
  responseOrBlob: Response | Blob
): Promise<void> {
  const targetDir = subfolderName
    ? await rootHandle.getDirectoryHandle(sanitizePathSegment(subfolderName, rootHandle.name), { create: true })
    : rootHandle;
  const fileHandle = await targetDir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();
  try {
    if (responseOrBlob instanceof Blob) {
      await writable.write(responseOrBlob);
      await writable.close();
      return;
    }
    if (responseOrBlob.body) {
      const reader = responseOrBlob.body.getReader();
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (value) await writable.write(value);
      }
      await writable.close();
    } else {
      const blob = await responseOrBlob.blob();
      await writable.write(blob);
      await writable.close();
    }
  } catch (err) {
    try {
      await writable.abort?.();
    } catch {
      // ignore
    }
    throw err;
  }
}

interface FolderFileTask {
  relativePath: string;
  remoteUrl?: string;
  textContent?: string;
  itemId: string;
  itemIndex: number;
  label: string;
  ext: string;
  subtitlesText?: string;
}

function makeUniqueRelativePath(used: Set<string>, candidate: string): string {
  if (!used.has(candidate)) {
    used.add(candidate);
    return candidate;
  }
  const slashIdx = candidate.lastIndexOf('/');
  const dir = slashIdx >= 0 ? candidate.slice(0, slashIdx) : '';
  const base = slashIdx >= 0 ? candidate.slice(slashIdx + 1) : candidate;
  const dotIdx = base.lastIndexOf('.');
  const name = dotIdx >= 0 ? base.slice(0, dotIdx) : base;
  const ext = dotIdx >= 0 ? base.slice(dotIdx) : '';
  let count = 2;
  while (true) {
    const fileName = `${name}_${count}${ext}`;
    const full = dir ? `${dir}/${fileName}` : fileName;
    if (!used.has(full)) {
      used.add(full);
      return full;
    }
    count += 1;
  }
}

function buildFolderTasks(items: InstagramMediaItem[], options: DownloadOptions): FolderFileTask[] {
  const tasks: FolderFileTask[] = [];
  const used = new Set<string>();
  const ytFormat = options.ytFormat || 'mp4';
  const isYtAudioOnly = ytFormat === 'mp3' || ytFormat === 'm4a';
  const tplOpts = { template: options.pathTemplate, organizeFolders: options.organizeFolders };

  items.forEach((item, idx) => {
    const selectedSlides = options.slideSelections?.[item.id];
    const hasSlideFilter = Array.isArray(selectedSlides) && selectedSlides.length > 0;

    if (item.platform === 'youtube') {
      const mediaUrl = item.downloadUrl || item.videoUrl;
      if (mediaUrl) {
        const rel = makeUniqueRelativePath(
          used,
          buildArchiveRelativePath(item, idx, ytFormat, { ...tplOpts, isAudio: isYtAudioOnly })
        );
        tasks.push({
          relativePath: rel,
          remoteUrl: mediaUrl,
          itemId: item.id,
          itemIndex: idx,
          label: rel.split('/').pop()!,
          ext: ytFormat,
          subtitlesText: item.subtitlesText,
        });
      }
      if (options.includeThumbnails && item.displayUrl) {
        const rel = makeUniqueRelativePath(
          used,
          buildArchiveRelativePath(item, idx, 'jpg', { ...tplOpts, suffix: 'thumb', typeOverride: 'thumbnails' })
        );
        tasks.push({ relativePath: rel, remoteUrl: item.displayUrl, itemId: item.id, itemIndex: idx, label: rel.split('/').pop()!, ext: 'jpg' });
      }
    } else if (item.platform === 'tiktok') {
      if (options.tiktokAudioOnly) {
        if (item.audioUrl) {
          const rel = makeUniqueRelativePath(
            used,
            buildArchiveRelativePath(item, idx, 'mp3', { ...tplOpts, suffix: 'sound', isAudio: true })
          );
          tasks.push({ relativePath: rel, remoteUrl: item.audioUrl, itemId: item.id, itemIndex: idx, label: rel.split('/').pop()!, ext: 'mp3' });
        }
      } else if (item.slides.length > 0) {
        item.slides.forEach((slide, sIdx) => {
          if (hasSlideFilter && !selectedSlides.includes(sIdx)) return;
          if (!slide.displayUrl) return;
          const rel = makeUniqueRelativePath(
            used,
            buildArchiveRelativePath(item, idx, 'jpg', { ...tplOpts, slideIndex: sIdx })
          );
          tasks.push({ relativePath: rel, remoteUrl: slide.displayUrl, itemId: item.id, itemIndex: idx, label: rel.split('/').pop()!, ext: 'jpg' });
        });
      } else {
        const videoSrc = item.downloadUrl || item.videoUrl;
        if (videoSrc) {
          const rel = makeUniqueRelativePath(
            used,
            buildArchiveRelativePath(item, idx, 'mp4', { ...tplOpts, suffix: 'clean' })
          );
          tasks.push({
            relativePath: rel,
            remoteUrl: videoSrc,
            itemId: item.id,
            itemIndex: idx,
            label: rel.split('/').pop()!,
            ext: 'mp4',
            subtitlesText: item.subtitlesText,
          });
        }
      }

      if (options.includeSounds && !options.tiktokAudioOnly && item.audioUrl) {
        const rel = makeUniqueRelativePath(
          used,
          buildArchiveRelativePath(item, idx, 'mp3', { ...tplOpts, suffix: 'sound', isAudio: true })
        );
        tasks.push({ relativePath: rel, remoteUrl: item.audioUrl, itemId: item.id, itemIndex: idx, label: rel.split('/').pop()!, ext: 'mp3' });
      }

      if (options.includeThumbnails && item.displayUrl) {
        const rel = makeUniqueRelativePath(
          used,
          buildArchiveRelativePath(item, idx, 'jpg', { ...tplOpts, suffix: 'cover', typeOverride: 'thumbnails' })
        );
        tasks.push({ relativePath: rel, remoteUrl: item.displayUrl, itemId: item.id, itemIndex: idx, label: rel.split('/').pop()!, ext: 'jpg' });
      }
    } else {
      if (item.slides.length > 0) {
        item.slides.forEach((slide, sIdx) => {
          if (hasSlideFilter && !selectedSlides.includes(sIdx)) return;
          const remoteUrl = slide.isVideo && slide.videoUrl ? slide.videoUrl : slide.displayUrl;
          if (!remoteUrl) return;
          const ext = slide.isVideo ? 'mp4' : 'jpg';
          const rel = makeUniqueRelativePath(
            used,
            buildArchiveRelativePath(item, idx, ext, { ...tplOpts, slideIndex: sIdx })
          );
          tasks.push({
            relativePath: rel,
            remoteUrl,
            itemId: item.id,
            itemIndex: idx,
            label: rel.split('/').pop()!,
            ext,
            subtitlesText: slide.isVideo ? item.subtitlesText : undefined,
          });
        });
      } else {
        const isVid = item.type === 'video' && Boolean(item.videoUrl);
        const remoteUrl = isVid ? item.videoUrl! : item.displayUrl;
        if (remoteUrl) {
          const ext = isVid ? 'mp4' : 'jpg';
          const rel = makeUniqueRelativePath(used, buildArchiveRelativePath(item, idx, ext, tplOpts));
          tasks.push({
            relativePath: rel,
            remoteUrl,
            itemId: item.id,
            itemIndex: idx,
            label: rel.split('/').pop()!,
            ext,
            subtitlesText: isVid ? item.subtitlesText : undefined,
          });
        }
      }
    }

    if (options.includeSubtitles && item.subtitlesText) {
      const subRel = makeUniqueRelativePath(
        used,
        buildArchiveRelativePath(item, idx, 'srt', { ...tplOpts, typeOverride: 'subtitles' })
      );
      tasks.push({ relativePath: subRel, textContent: item.subtitlesText, itemId: item.id, itemIndex: idx, label: subRel.split('/').pop()!, ext: 'srt' });
    }
  });

  if (options.includeCaptions || options.includeMetadata) {
    const jsonList = items.map((item) => ({
      platform: item.platform || 'instagram',
      id: item.id,
      shortcode: item.shortcode,
      title: item.title || null,
      type: item.type,
      source: item.source,
      url: item.url,
      ...(options.includeCaptions ? { caption: item.caption } : {}),
      ...(options.includeMetadata
        ? {
            timestamp: item.timestamp,
            duration: item.duration || null,
            likes: item.likes,
            comments: item.comments,
            views: item.views ?? null,
            ownerOrChannel: item.channelName || item.ownerUsername || null,
          }
        : {}),
    }));
    tasks.push({
      relativePath: 'metadata.json',
      textContent: JSON.stringify(jsonList, null, 2),
      itemId: '__meta__',
      itemIndex: -1,
      label: 'metadata.json',
      ext: 'json',
    });
  }

  if (options.includeCsv) {
    const esc = (v: unknown) => {
      const s = String(v ?? '');
      return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
    };
    const headers = ['platform', 'id', 'title', 'type', 'source', 'url', 'taken_at', 'views', 'likes', 'comments', 'owner', 'caption'];
    const rows = [
      headers.join(','),
      ...items.map((it) =>
        [
          it.platform || 'instagram',
          it.shortcode,
          it.title || '',
          it.type,
          it.source,
          it.url,
          it.timestamp,
          it.views ?? 0,
          it.likes ?? 'hidden',
          it.comments,
          it.channelName || it.ownerUsername || '',
          options.includeCaptions ? it.caption : '',
        ]
          .map(esc)
          .join(',')
      ),
    ];
    tasks.push({
      relativePath: 'metadata.csv',
      textContent: rows.join('\n'),
      itemId: '__csv__',
      itemIndex: -1,
      label: 'metadata.csv',
      ext: 'csv',
    });
  }

  return tasks;
}

async function writeRelativeFile(
  rootHandle: FileSystemDirectoryHandleLike,
  relativePath: string,
  responseOrText: Response | string,
  signal: AbortSignal,
  onBytes: (n: number) => void
): Promise<void> {
  const parts = relativePath.split('/').filter(Boolean);
  const fileName = parts.pop()!;
  let dir = rootHandle;
  for (const segment of parts) {
    dir = await dir.getDirectoryHandle(sanitizePathSegment(segment, 'folder'), { create: true });
  }
  const fileHandle = await dir.getFileHandle(fileName, { create: true });
  const writable = await fileHandle.createWritable();

  try {
    if (typeof responseOrText === 'string') {
      await writable.write(responseOrText);
      onBytes(new Blob([responseOrText]).size);
      await writable.close();
      return;
    }

    if (responseOrText.body) {
      const reader = responseOrText.body.getReader();
      while (true) {
        if (signal.aborted) {
          await reader.cancel();
          throw Object.assign(new Error('Cancelled'), { name: 'AbortError' });
        }
        const { done, value } = await reader.read();
        if (done) break;
        if (value) {
          await writable.write(value);
          onBytes(value.byteLength);
        }
      }
      await writable.close();
    } else {
      const blob = await responseOrText.blob();
      await writable.write(blob);
      onBytes(blob.size);
      await writable.close();
    }
  } catch (err) {
    try {
      await writable.abort?.();
    } catch {
      // ignore
    }
    throw err;
  }
}

function isClientMasteringActive(mastering?: DownloadOptions['mastering'], ext?: string): boolean {
  if (!mastering) return false;
  const cleanExt = (ext || '').replace(/^\.+/, '').toLowerCase();
  const isImageOrAudio = ['jpg', 'jpeg', 'png', 'webp', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(
    cleanExt
  );
  if (mastering.enabled !== true) {
    if (isImageOrAudio) return false;
    return mastering.audioMode !== undefined && mastering.audioMode !== 'original';
  }
  return true;
}

export async function runDirectFolderSave(
  rootHandle: FileSystemDirectoryHandleLike,
  items: InstagramMediaItem[],
  options: DownloadOptions,
  callbacks: {
    jobId: string;
    signal: AbortSignal;
    onUpdate: (status: DownloadJobStatus) => void;
    onItemsResolved?: (resolvedMap: Record<string, string>) => void;
  }
): Promise<{ status: DownloadJobStatus; succeededItems: InstagramMediaItem[] }> {
  const startedAt = Date.now();
  const folderLabel = sanitizePathSegment(options.zipName, rootHandle.name);
  const targetDir = await rootHandle.getDirectoryHandle(folderLabel, { create: true });

  const status: DownloadJobStatus = {
    jobId: callbacks.jobId,
    status: 'processing',
    destination: 'folder',
    totalItems: items.length,
    processedItems: 0,
    totalFiles: items.length,
    processedFiles: 0,
    failedFiles: 0,
    failures: [],
    bytesDownloaded: 0,
    speedBps: 0,
    percent: 4,
    currentLabel: `Saving to folder "${rootHandle.name}/${folderLabel}"…`,
    fileName: `${rootHandle.name}/${folderLabel}`,
    createdAt: startedAt,
  };
  callbacks.onUpdate({ ...status });

  let workingItems = items;
  const needsResolution = items.some(
    (i) =>
      (i.platform === 'youtube' && !i.downloadUrl) ||
      (!options.tiktokAudioOnly && i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl)
  );

  const failures: FailedFileEntry[] = [];

  if (needsResolution) {
    status.currentLabel = 'Resolving direct video/audio streams…';
    status.percent = 12;
    callbacks.onUpdate({ ...status });

    const res = await fetch('/api/v1/media/resolve-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        ytQuality: options.ytQuality || '1080p',
        ytFormat: options.ytFormat || 'mp4',
        tiktokAudioOnly: Boolean(options.tiktokAudioOnly),
      }),
      signal: callbacks.signal,
    });
    const data = (await res.json()) as { resolved?: Record<string, string>; errors?: Record<string, string>; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to resolve media streams');
    }
    const resolvedMap = data.resolved || {};
    callbacks.onItemsResolved?.(resolvedMap);

    workingItems = items.map((it) => {
      const url = resolvedMap[it.id];
      if (!url) {
        if (data.errors?.[it.id]) {
          failures.push({
            itemId: it.id,
            label: it.title || it.shortcode,
            url: it.url,
            reason: data.errors[it.id],
            archivePath: '',
          });
        }
        return it;
      }
      return { ...it, downloadUrl: url, videoUrl: url, isWatermarkFree: true };
    });
  }

  const tasks = buildFolderTasks(workingItems, options);
  status.totalFiles = tasks.length;
  status.failedFiles = failures.length;
  status.failures = [...failures];
  callbacks.onUpdate({ ...status });

  const succeededItemIndices = new Set<number>();
  const fullProcessingActive = Boolean(options.mastering?.enabled === true);
  const concurrency = fullProcessingActive ? 3 : 4;
  let cursor = 0;

  const worker = async () => {
    while (cursor < tasks.length) {
      if (callbacks.signal.aborted) return;
      const idx = cursor++;
      const task = tasks[idx];
      const taskNeedsMaster = isClientMasteringActive(options.mastering, task.ext);
      status.currentLabel = taskNeedsMaster
        ? fullProcessingActive
          ? `Mastering & writing ${task.label}`
          : `Removing audio (original) · ${task.label}`
        : `Writing ${task.label}`;
      callbacks.onUpdate({ ...status });

      try {
        if (task.textContent !== undefined) {
          await writeRelativeFile(targetDir, task.relativePath, task.textContent, callbacks.signal, (bytes) => {
            status.bytesDownloaded += bytes;
          });
        } else if (task.remoteUrl) {
          const mediaRes = taskNeedsMaster
            ? await fetchVerifiedNonHtmlResponse('/api/v1/media/master', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  url: task.remoteUrl,
                  ext: task.ext,
                  subtitlesText: task.subtitlesText,
                  mastering: options.mastering,
                  seedIndex: task.itemIndex,
                }),
                signal: callbacks.signal,
              })
            : await fetchVerifiedNonHtmlResponse(proxyMediaUrl(task.remoteUrl), { signal: callbacks.signal });
          await writeRelativeFile(targetDir, task.relativePath, mediaRes, callbacks.signal, (bytes) => {
            status.bytesDownloaded += bytes;
            const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000);
            status.speedBps = Math.round(status.bytesDownloaded / elapsed);
          });
        }
        if (task.itemIndex >= 0) succeededItemIndices.add(task.itemIndex);
      } catch (err) {
        if (callbacks.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        status.failedFiles += 1;
        failures.push({
          itemId: task.itemId,
          label: task.label,
          url: task.remoteUrl || '',
          reason: err instanceof Error ? err.message : 'Write failed',
          archivePath: task.relativePath,
        });
        status.failures = [...failures];
      } finally {
        if (!callbacks.signal.aborted) {
          status.processedFiles += 1;
          status.processedItems = succeededItemIndices.size;
          const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000);
          status.speedBps = Math.round(status.bytesDownloaded / elapsed);
          status.percent =
            tasks.length > 0 ? Math.min(99, 20 + Math.round((status.processedFiles / tasks.length) * 79)) : 100;
          callbacks.onUpdate({ ...status });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));

  if (callbacks.signal.aborted) {
    status.status = 'cancelled';
    status.currentLabel = 'Folder save cancelled';
    callbacks.onUpdate({ ...status });
    return {
      status,
      succeededItems: workingItems.filter((_, i) => succeededItemIndices.has(i)),
    };
  }

  status.status = 'ready';
  status.percent = 100;
  status.currentLabel =
    status.failedFiles > 0 ? `Saved to folder (${status.failedFiles} failed)` : `Saved ${status.processedFiles} files to folder`;
  callbacks.onUpdate({ ...status });

  return {
    status,
    succeededItems: workingItems.filter((_, i) => succeededItemIndices.has(i)),
  };
}

function buildDirectDownloadFilename(item: InstagramMediaItem, task: FolderFileTask): string {
  const safeExt = task.ext.replace(/[^a-z0-9]/gi, '').toLowerCase() || 'mp4';
  const creator = sanitizePathSegment(item.ownerUsername || item.channelName || item.platform || 'media', 'media').slice(0, 24);
  const rawLabel = task.label.replace(new RegExp(`\\.${safeExt}$`, 'i'), '');
  const cleanStem = sanitizePathSegment(rawLabel, item.shortcode || 'clip').slice(0, 48);
  const stem = cleanStem.toLowerCase().startsWith(creator.toLowerCase()) ? cleanStem : `${creator}_${cleanStem}`;
  return `${stem}.${safeExt}`;
}

export async function assertNonHtmlBlob(blob: Blob, label = 'file'): Promise<void> {
  if (blob.size === 0) {
    throw new Error(`Downloaded ${label} was empty.`);
  }
  if (blob.size < 65536) {
    const head = (await blob.slice(0, 96).text()).trim().toLowerCase();
    if (
      head.startsWith('<!doctype html') ||
      head.startsWith('<html') ||
      head.includes('<title>starting server')
    ) {
      throw new Error('Server was restarting or timed out (returned HTML splash page instead of media). Please try again.');
    }
  }
}

export function triggerBrowserBlobDownload(blob: Blob, filename: string): void {
  const blobUrl = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = blobUrl;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 15_000);
}

export function triggerBrowserDirectDownload(url: string, filename: string): void {
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
}

export async function fetchVerifiedNonHtmlResponse(
  input: RequestInfo | URL,
  init?: RequestInit,
  maxRetries = 2
): Promise<Response> {
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    const res = await fetch(input, init);
    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isHtmlSplash = contentType.includes('text/html') || contentType.includes('application/xhtml');
    if (isHtmlSplash) {
      if (attempt < maxRetries && !init?.signal?.aborted) {
        await new Promise((r) => setTimeout(r, 2000));
        continue;
      }
      throw new Error('Server was restarting or timed out (returned HTML splash page instead of media). Please try again.');
    }
    if (!res.ok) {
      let msg = `Download failed (HTTP ${res.status})`;
      try {
        const errJson = (await res.clone().json()) as { error?: string };
        if (errJson?.error) msg = errJson.error;
      } catch {
        // ignore non-JSON body
      }
      throw new Error(msg);
    }
    return res;
  }
  throw new Error('Server returned an unexpected response.');
}

const CHUNK_CACHE_DB = 'mba_chunk_cache_v1';
const CHUNK_CACHE_VERSION = 1;
const CHUNK_CACHE_MAX_AGE_MS = 24 * 60 * 60 * 1000;

interface CachedChunkMeta {
  url: string;
  fileName: string;
  totalSize: number;
  chunkSize: number;
  chunkCount: number;
  completedBytes: number;
  updatedAt: number;
}

interface CachedChunkRecord {
  id: string;
  url: string;
  chunkIndex: number;
  data: ArrayBuffer;
}

function openChunkCacheDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(CHUNK_CACHE_DB, CHUNK_CACHE_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('meta')) {
        db.createObjectStore('meta', { keyPath: 'url' });
      }
      if (!db.objectStoreNames.contains('chunks')) {
        const store = db.createObjectStore('chunks', { keyPath: 'id' });
        store.createIndex('by_url', 'url', { unique: false });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open chunk cache'));
  });
}

async function getChunkMeta(url: string): Promise<CachedChunkMeta | null> {
  try {
    const db = await openChunkCacheDb();
    return await new Promise<CachedChunkMeta | null>((resolve) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').get(url);
      req.onsuccess = () => {
        const rec = req.result as CachedChunkMeta | undefined;
        if (!rec || Date.now() - rec.updatedAt > CHUNK_CACHE_MAX_AGE_MS) {
          resolve(null);
          return;
        }
        resolve(rec);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

async function saveChunkToCache(meta: CachedChunkMeta, chunkIndex: number, data: ArrayBuffer): Promise<boolean> {
  try {
    const db = await openChunkCacheDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(['meta', 'chunks'], 'readwrite');
      tx.objectStore('meta').put(meta);
      const rec: CachedChunkRecord = {
        id: `${meta.url}::${chunkIndex}`,
        url: meta.url,
        chunkIndex,
        data,
      };
      tx.objectStore('chunks').put(rec);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
    return true;
  } catch {
    // Gracefully fall back to in-memory only if storage quota is full / restricted
    return false;
  }
}

async function loadContiguousCachedChunks(
  url: string,
  expectedChunkCount: number
): Promise<{ parts: ArrayBuffer[]; loaded: number }> {
  try {
    const db = await openChunkCacheDb();
    const records = await new Promise<CachedChunkRecord[]>((resolve) => {
      const tx = db.transaction('chunks', 'readonly');
      const idx = tx.objectStore('chunks').index('by_url');
      const req = idx.getAll(url);
      req.onsuccess = () => resolve((req.result as CachedChunkRecord[]) || []);
      req.onerror = () => resolve([]);
    });
    const byIndex = new Map<number, ArrayBuffer>();
    for (const r of records) {
      if (r.data && r.data.byteLength > 0) {
        byIndex.set(r.chunkIndex, r.data);
      }
    }
    const parts: ArrayBuffer[] = [];
    let loaded = 0;
    for (let i = 0; i < expectedChunkCount; i++) {
      const buf = byIndex.get(i);
      if (!buf) break;
      parts.push(buf);
      loaded += buf.byteLength;
    }
    return { parts, loaded };
  } catch {
    return { parts: [], loaded: 0 };
  }
}

export async function clearCachedDownload(url: string): Promise<void> {
  if (!url) return;
  try {
    const db = await openChunkCacheDb();
    await new Promise<void>((resolve) => {
      const tx = db.transaction(['meta', 'chunks'], 'readwrite');
      tx.objectStore('meta').delete(url);
      const idx = tx.objectStore('chunks').index('by_url');
      const cursorReq = idx.openKeyCursor(url);
      cursorReq.onsuccess = () => {
        const cursor = cursorReq.result;
        if (cursor) {
          tx.objectStore('chunks').delete(cursor.primaryKey);
          cursor.continue();
        }
      };
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    });
  } catch {
    // ignore cleanup errors
  }
}

export async function getCachedDownloadProgress(
  url: string
): Promise<{ loaded: number; total: number; fileName: string } | null> {
  if (!url) return null;
  const meta = await getChunkMeta(url);
  if (!meta || !meta.totalSize || meta.completedBytes <= 0) return null;
  const { loaded } = await loadContiguousCachedChunks(url, meta.chunkCount);
  if (loaded <= 0) return null;
  return { loaded, total: meta.totalSize, fileName: meta.fileName };
}

/**
 * Downloads a file via cookie-authenticated 8 MB HTTP Range chunks so large ZIPs/MP4s
 * never hit the 32 MB proxy cap, request timeouts, or iOS Chrome external-download cookie drops.
 * Completed chunks are persisted in IndexedDB so paused/interrupted downloads resume where they stopped.
 * Verifies non-HTML response, ZIP magic bytes (PK\x03\x04), and exact total byte length before saving.
 */
export async function downloadFileChunked(
  url: string,
  fileName: string,
  opts?: {
    expectedSize?: number;
    chunkSize?: number;
    signal?: AbortSignal;
    freshStart?: boolean;
    onProgress?: (loaded: number, total: number, resumed?: boolean) => void;
  }
): Promise<void> {
  const defaultChunkSize = opts?.chunkSize ?? 8 * 1024 * 1024;
  const isZip = fileName.toLowerCase().endsWith('.zip');
  const maxRetries = 3;

  if (opts?.freshStart) {
    await clearCachedDownload(url);
  }

  const fetchRange = async (start: number, end: number): Promise<Response> => {
    let lastErr: unknown = null;
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      try {
        const res = await fetch(url, {
          cache: 'no-store',
          credentials: 'include',
          headers: { Range: `bytes=${start}-${end}` },
          signal: opts?.signal,
        });
        const ct = (res.headers.get('content-type') || '').toLowerCase();
        if (ct.includes('text/html') || ct.includes('application/xhtml')) {
          throw new Error('Session check interrupted the download. Please refresh and tap Resume.');
        }
        if (res.status === 206 || res.status === 200) return res;
        throw new Error(`Download failed (HTTP ${res.status})`);
      } catch (err) {
        if (opts?.signal?.aborted) throw err;
        lastErr = err;
        if (attempt < maxRetries) {
          await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        }
      }
    }
    throw lastErr instanceof Error ? lastErr : new Error('Download failed after retries.');
  };

  let chunkSize = defaultChunkSize;
  let total = opts?.expectedSize || 0;
  let parts: ArrayBuffer[] = [];
  let loaded = 0;
  let chunkIndex = 0;
  let cacheEnabled = true;
  let resumed = false;

  // Attempt to resume from persisted IndexedDB chunks
  if (!opts?.freshStart) {
    const existingMeta = await getChunkMeta(url);
    if (
      existingMeta &&
      existingMeta.chunkSize > 0 &&
      existingMeta.totalSize > 0 &&
      (!opts?.expectedSize || existingMeta.totalSize === opts.expectedSize)
    ) {
      const cached = await loadContiguousCachedChunks(url, existingMeta.chunkCount);
      if (cached.parts.length > 0 && cached.loaded > 0) {
        const firstView = new Uint8Array(cached.parts[0]);
        const validZipHead =
          !isZip ||
          (firstView.byteLength >= 4 &&
            firstView[0] === 0x50 &&
            firstView[1] === 0x4b &&
            firstView[2] === 0x03 &&
            firstView[3] === 0x04);
        if (validZipHead) {
          chunkSize = existingMeta.chunkSize;
          total = existingMeta.totalSize;
          parts = cached.parts;
          loaded = cached.loaded;
          chunkIndex = cached.parts.length;
          resumed = true;
          opts?.onProgress?.(loaded, total, true);
        } else {
          await clearCachedDownload(url);
        }
      }
    }
  }

  // If nothing cached yet, probe first chunk (discovers exact total size and checks real ZIP magic bytes immediately)
  if (parts.length === 0) {
    const firstRes = await fetchRange(0, chunkSize - 1);
    const firstBuf = new Uint8Array(await firstRes.arrayBuffer());
    if (firstBuf.byteLength === 0) {
      throw new Error('Server returned an empty file (0 bytes).');
    }
    if (isZip && firstBuf.byteLength >= 4) {
      const isPk =
        firstBuf[0] === 0x50 && firstBuf[1] === 0x4b && firstBuf[2] === 0x03 && firstBuf[3] === 0x04;
      if (!isPk) {
        throw new Error('Downloaded data was not a valid ZIP archive. Please refresh and retry.');
      }
    }

    const contentRange = firstRes.headers.get('content-range');
    if (contentRange) {
      const m = contentRange.match(/\/(\d+)$/);
      if (m) total = Number.parseInt(m[1], 10);
    }
    if (!total && firstRes.status === 200) {
      total = firstBuf.byteLength;
    }

    if (total > 350 * 1024 * 1024 && !resumed) {
      triggerBrowserDirectDownload(url, fileName);
      opts?.onProgress?.(total, total, false);
      return;
    }

    const firstArrayBuf = firstBuf.slice().buffer;
    parts.push(firstArrayBuf);
    loaded = firstBuf.byteLength;
    chunkIndex = 1;
    // Skip IndexedDB checkpoint writes for compact files <= 24 MB to eliminate disk I/O overhead
    const shouldPersistChunks = firstRes.status === 206 && total > 24 * 1024 * 1024 && total > loaded;
    if (shouldPersistChunks) {
      cacheEnabled = await saveChunkToCache(
        {
          url,
          fileName,
          totalSize: total,
          chunkSize,
          chunkCount: chunkIndex,
          completedBytes: loaded,
          updatedAt: Date.now(),
        },
        0,
        firstArrayBuf
      );
    } else if (total > 0 && total <= 24 * 1024 * 1024) {
      cacheEnabled = false;
    }
    opts?.onProgress?.(loaded, total || loaded, false);

    // If server ignored Range and returned the full body in 200, we're already done!
    if (firstRes.status === 200) {
      total = loaded;
    }
  }

  // Fetch remaining byte ranges with 2x parallel range prefetch (stays well under 32 MB proxy cap per request)
  if (total > loaded) {
    while (loaded < total) {
      if (opts?.signal?.aborted) {
        throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
      }
      const batch: Array<{ start: number; end: number }> = [];
      let cursorOffset = loaded;
      for (let k = 0; k < 2 && cursorOffset < total; k++) {
        const start = cursorOffset;
        const end = Math.min(total - 1, start + chunkSize - 1);
        batch.push({ start, end });
        cursorOffset = end + 1;
      }

      let responses: Response[];
      try {
        responses = await Promise.all(batch.map((c) => fetchRange(c.start, c.end)));
      } catch (err) {
        if (opts?.signal?.aborted) {
          throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
        }
        throw Object.assign(new Error('Network offline or unstable. Tap Resume ZIP to continue where it stopped.'), {
          name: 'AbortError',
        });
      }

      let gotFull200 = false;
      for (const res of responses) {
        const contentRange = res.headers.get('content-range');
        if (contentRange) {
          const m = contentRange.match(/\/(\d+)$/);
          const serverTotal = m ? Number.parseInt(m[1], 10) : total;
          if (serverTotal !== total) {
            await clearCachedDownload(url);
            throw new Error('Archive updated on server. Please tap Download again.');
          }
        }
        if (res.status === 200) {
          const fullBuf = new Uint8Array(await res.arrayBuffer());
          parts = [fullBuf.slice().buffer];
          loaded = fullBuf.byteLength;
          total = loaded;
          opts?.onProgress?.(loaded, total, false);
          gotFull200 = true;
          break;
        }
        const buf = new Uint8Array(await res.arrayBuffer());
        if (buf.byteLength === 0) {
          throw Object.assign(new Error('Connection interrupted. Tap Resume ZIP to continue.'), {
            name: 'AbortError',
          });
        }
        const chunkBuf = buf.slice().buffer;
        parts.push(chunkBuf);
        loaded += buf.byteLength;
        const myChunkIdx = chunkIndex++;
        if (cacheEnabled) {
          cacheEnabled = await saveChunkToCache(
            {
              url,
              fileName,
              totalSize: total,
              chunkSize,
              chunkCount: chunkIndex,
              completedBytes: loaded,
              updatedAt: Date.now(),
            },
            myChunkIdx,
            chunkBuf
          );
        }
        opts?.onProgress?.(loaded, total, resumed);
      }
      if (gotFull200) break;
    }
  }

  if (total > 0 && loaded < total) {
    throw new Error(`Incomplete download (${loaded}/${total} bytes). Tap Resume to continue.`);
  }

  const mime = isZip
    ? 'application/zip'
    : fileName.toLowerCase().endsWith('.mp4')
      ? 'video/mp4'
      : 'application/octet-stream';
  const blob = new Blob(parts, { type: mime });
  if (blob.size === 0) {
    throw new Error('Archive was empty (0 bytes).');
  }
  triggerBrowserBlobDownload(blob, fileName);
  // Clear cached chunks immediately after verified save handoff
  void clearCachedDownload(url);
}

export async function runDirectBrowserDownloads(
  items: InstagramMediaItem[],
  options: DownloadOptions,
  callbacks: {
    jobId: string;
    signal: AbortSignal;
    onUpdate: (status: DownloadJobStatus) => void;
    onItemsResolved?: (resolvedMap: Record<string, string>) => void;
  }
): Promise<{ status: DownloadJobStatus; succeededItems: InstagramMediaItem[] }> {
  const startedAt = Date.now();
  const status: DownloadJobStatus = {
    jobId: callbacks.jobId,
    status: 'processing',
    destination: 'folder',
    totalItems: items.length,
    processedItems: 0,
    totalFiles: items.length,
    processedFiles: 0,
    failedFiles: 0,
    failures: [],
    bytesDownloaded: 0,
    speedBps: 0,
    percent: 4,
    currentLabel: 'Preparing automatic Downloads save…',
    fileName: `Downloads/${sanitizePathSegment(options.zipName, 'exports')}`,
    createdAt: startedAt,
  };
  callbacks.onUpdate({ ...status });

  let workingItems = items;
  const needsResolution = items.some(
    (i) =>
      (i.platform === 'youtube' && !i.downloadUrl) ||
      (!options.tiktokAudioOnly && i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl)
  );

  const failures: FailedFileEntry[] = [];

  if (needsResolution) {
    status.currentLabel = 'Resolving direct video/audio streams…';
    status.percent = 12;
    callbacks.onUpdate({ ...status });

    const res = await fetch('/api/v1/media/resolve-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items,
        ytQuality: options.ytQuality || '1080p',
        ytFormat: options.ytFormat || 'mp4',
        tiktokAudioOnly: Boolean(options.tiktokAudioOnly),
      }),
      signal: callbacks.signal,
    });
    const data = (await res.json()) as { resolved?: Record<string, string>; errors?: Record<string, string>; error?: string };
    if (!res.ok) {
      throw new Error(data.error || 'Failed to resolve media streams');
    }
    const resolvedMap = data.resolved || {};
    callbacks.onItemsResolved?.(resolvedMap);

    workingItems = items.map((it) => {
      const url = resolvedMap[it.id];
      if (!url) {
        if (data.errors?.[it.id]) {
          failures.push({
            itemId: it.id,
            label: it.title || it.shortcode,
            url: it.url,
            reason: data.errors[it.id],
            archivePath: '',
          });
        }
        return it;
      }
      return { ...it, downloadUrl: url, videoUrl: url, isWatermarkFree: true };
    });
  }

  const tasks = buildFolderTasks(workingItems, options);
  status.totalFiles = tasks.length;
  status.failedFiles = failures.length;
  status.failures = [...failures];
  callbacks.onUpdate({ ...status });

  const succeededItemIndices = new Set<number>();
  const fullProcessingActive = Boolean(options.mastering?.enabled === true);

  // Serialize browser download triggers gently without blocking the encoding workers
  let downloadTriggerChain = Promise.resolve();
  const enqueueSave = (blob: Blob, fileName: string) => {
    downloadTriggerChain = downloadTriggerChain.then(
      () =>
        new Promise<void>((resolve) => {
          if (!callbacks.signal.aborted) {
            triggerBrowserBlobDownload(blob, fileName);
          }
          window.setTimeout(resolve, 300);
        })
    );
  };

  const concurrency = fullProcessingActive ? 3 : 4;
  let cursor = 0;

  const worker = async () => {
    while (cursor < tasks.length) {
      if (callbacks.signal.aborted) return;
      const idx = cursor++;
      const task = tasks[idx];
      const item = task.itemIndex >= 0 ? workingItems[task.itemIndex] : undefined;
      const downloadName = item ? buildDirectDownloadFilename(item, task) : task.label;
      const taskNeedsMaster = isClientMasteringActive(options.mastering, task.ext);

      status.currentLabel = taskNeedsMaster
        ? fullProcessingActive
          ? `Mastering & saving ${downloadName}`
          : `Removing audio (original) · ${downloadName}`
        : `Saving ${downloadName}`;
      callbacks.onUpdate({ ...status });

      try {
        if (task.textContent !== undefined) {
          const blob = new Blob([task.textContent], { type: 'text/plain;charset=utf-8' });
          status.bytesDownloaded += blob.size;
          enqueueSave(blob, downloadName);
        } else if (task.remoteUrl) {
          const mediaRes = taskNeedsMaster
            ? await fetchVerifiedNonHtmlResponse('/api/v1/media/master', {
                method: 'POST',
                headers: { 'Content-Type': 'application/json' },
                body: JSON.stringify({
                  url: task.remoteUrl,
                  ext: task.ext,
                  subtitlesText: task.subtitlesText,
                  mastering: options.mastering,
                  seedIndex: task.itemIndex,
                }),
                signal: callbacks.signal,
              })
            : await fetchVerifiedNonHtmlResponse(proxyMediaUrl(task.remoteUrl), { signal: callbacks.signal });
          const blob = await mediaRes.blob();
          await assertNonHtmlBlob(blob, downloadName);
          status.bytesDownloaded += blob.size;
          const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000);
          status.speedBps = Math.round(status.bytesDownloaded / elapsed);
          enqueueSave(blob, downloadName);
        }
        if (task.itemIndex >= 0) succeededItemIndices.add(task.itemIndex);
      } catch (err) {
        if (callbacks.signal.aborted || (err instanceof Error && err.name === 'AbortError')) return;
        status.failedFiles += 1;
        failures.push({
          itemId: task.itemId,
          label: downloadName,
          url: task.remoteUrl || '',
          reason: err instanceof Error ? err.message : 'Download failed',
          archivePath: downloadName,
        });
        status.failures = [...failures];
      } finally {
        if (!callbacks.signal.aborted) {
          status.processedFiles += 1;
          status.processedItems = succeededItemIndices.size;
          const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000);
          status.speedBps = Math.round(status.bytesDownloaded / elapsed);
          status.percent =
            tasks.length > 0 ? Math.min(99, 20 + Math.round((status.processedFiles / tasks.length) * 79)) : 100;
          callbacks.onUpdate({ ...status });
        }
      }
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, tasks.length)) }, () => worker()));
  await downloadTriggerChain;

  if (callbacks.signal.aborted) {
    status.status = 'cancelled';
    status.currentLabel = 'Downloads cancelled';
    callbacks.onUpdate({ ...status });
    return {
      status,
      succeededItems: workingItems.filter((_, i) => succeededItemIndices.has(i)),
    };
  }

  status.status = 'ready';
  status.percent = 100;
  status.currentLabel =
    status.failedFiles > 0
      ? `Saved to Downloads (${status.failedFiles} failed)`
      : `Saved ${status.processedFiles} files directly to Downloads`;
  callbacks.onUpdate({ ...status });

  return {
    status,
    succeededItems: workingItems.filter((_, i) => succeededItemIndices.has(i)),
  };
}

