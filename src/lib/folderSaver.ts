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

export function canUseSaveFilePicker(): boolean {
  return typeof window !== 'undefined' && typeof (window as unknown as { showSaveFilePicker?: unknown }).showSaveFilePicker === 'function';
}

export function isIosDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (/iPad|iPhone|iPod/i.test(ua)) return true;
  // iPadOS 13+ reports Macintosh with touch points
  return /Macintosh/i.test(ua) && (navigator.maxTouchPoints || 0) > 1;
}

export function isMobileDevice(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  if (isIosDevice() || /Android|webOS|BlackBerry|IEMobile|Opera Mini|Mobile/i.test(ua)) {
    return true;
  }
  return false;
}

export function canShareFiles(): boolean {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return false;
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') return false;
  try {
    const probe = new File(['ok'], 'probe.zip', { type: 'application/zip' });
    return navigator.canShare({ files: [probe] });
  } catch {
    return false;
  }
}

export async function shareBlobIfSupported(
  blob: Blob,
  fileName: string
): Promise<'shared' | 'cancelled' | 'unsupported'> {
  if (typeof navigator === 'undefined' || typeof File === 'undefined') return 'unsupported';
  if (typeof navigator.share !== 'function' || typeof navigator.canShare !== 'function') {
    return 'unsupported';
  }
  const mime =
    blob.type ||
    (fileName.toLowerCase().endsWith('.zip')
      ? 'application/zip'
      : fileName.toLowerCase().endsWith('.mp4')
        ? 'video/mp4'
        : fileName.toLowerCase().endsWith('.mp3')
          ? 'audio/mpeg'
          : 'application/octet-stream');
  const file = new File([blob], fileName, { type: mime });
  try {
    if (!navigator.canShare({ files: [file] })) {
      return 'unsupported';
    }
    await navigator.share({ files: [file], title: fileName });
    return 'shared';
  } catch (err) {
    if (err instanceof Error && (err.name === 'AbortError' || /cancel|abort/i.test(err.message))) {
      return 'cancelled';
    }
    return 'unsupported';
  }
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
    return await picker({ id: 'mediabulkarchiver_exports', mode: 'readwrite', startIn: 'videos' });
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

/**
 * Audio is ALWAYS dropped on video files by default unless the user explicitly sets
 * `audioMode: 'original'` (or a tempo transformation).
 */
export function resolveEffectiveClientMastering(
  mastering?: DownloadOptions['mastering']
): NonNullable<DownloadOptions['mastering']> {
  if (!mastering) {
    return {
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
    };
  }
  return {
    ...mastering,
    audioMode: mastering.audioMode ?? 'mute',
  };
}

function isClientMasteringActive(mastering?: DownloadOptions['mastering'], ext?: string): boolean {
  const effective = resolveEffectiveClientMastering(mastering);
  const cleanExt = (ext || '').replace(/^\.+/, '').toLowerCase();
  const isImageOrAudio = ['jpg', 'jpeg', 'png', 'webp', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(
    cleanExt
  );
  if (effective.enabled !== true) {
    if (isImageOrAudio) return false;
    return effective.audioMode !== 'original';
  }
  return true;
}

function isExpiredClientMediaError(err: unknown): boolean {
  const msg = (err instanceof Error ? err.message : String(err)).toLowerCase();
  return (
    msg.includes('http 403') ||
    msg.includes('http 404') ||
    msg.includes('http 410') ||
    msg.includes('html splash') ||
    msg.includes('invalid mp4') ||
    msg.includes('invalid webm') ||
    msg.includes('invalid image') ||
    msg.includes('invalid mp3')
  );
}

async function resolveFreshDirectUrl(
  item: InstagramMediaItem,
  options: DownloadOptions,
  signal: AbortSignal
): Promise<string | null> {
  try {
    const res = await fetch('/api/v1/media/resolve-batch', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        items: [{ ...item, downloadUrl: undefined, videoUrl: undefined }],
        ytQuality: options.ytQuality || '1080p',
        ytFormat: options.ytFormat || 'mp4',
        tiktokAudioOnly: Boolean(options.tiktokAudioOnly),
      }),
      signal,
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { resolved?: Record<string, string> };
    return data.resolved?.[item.id] || null;
  } catch {
    return null;
  }
}

export async function assertValidMediaBlobHeader(blob: Blob, ext: string, label = 'file'): Promise<void> {
  await assertNonHtmlBlob(blob, label);
  const cleanExt = (ext || '').replace(/^\.+/, '').toLowerCase();
  if (['json', 'csv', 'srt', 'txt', 'vtt'].includes(cleanExt)) return;

  const head = new Uint8Array(await blob.slice(0, 64).arrayBuffer());
  const asciiHead = Array.from(head.subarray(0, Math.min(32, head.length)))
    .map((b) => String.fromCharCode(b))
    .join('');

  if (cleanExt === 'mp4' || cleanExt === 'm4a' || cleanExt === 'mov') {
    if (blob.size < 256) {
      throw new Error(`Invalid MP4/M4A ${label} (truncated under 256 bytes).`);
    }
    if (
      !asciiHead.includes('ftyp') &&
      !asciiHead.includes('moov') &&
      !asciiHead.includes('mdat') &&
      !asciiHead.includes('wide') &&
      !asciiHead.includes('free')
    ) {
      throw new Error(`Invalid MP4/M4A container header for ${label}.`);
    }
  } else if (cleanExt === 'webm') {
    if (head.length < 4 || head[0] !== 0x1a || head[1] !== 0x45 || head[2] !== 0xdf || head[3] !== 0xa3) {
      throw new Error(`Invalid WebM header for ${label}.`);
    }
  } else if (cleanExt === 'jpg' || cleanExt === 'jpeg') {
    const isJpeg = head.length >= 2 && head[0] === 0xff && head[1] === 0xd8;
    const isWebp =
      head.length >= 12 && asciiHead.startsWith('RIFF') && asciiHead.slice(8, 12) === 'WEBP';
    const isPng = head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    if (!isJpeg && !isWebp && !isPng) {
      throw new Error(`Invalid image header for ${label}.`);
    }
  } else if (cleanExt === 'png') {
    const isPng = head.length >= 4 && head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
    const isJpeg = head.length >= 2 && head[0] === 0xff && head[1] === 0xd8;
    if (!isPng && !isJpeg) {
      throw new Error(`Invalid PNG header for ${label}.`);
    }
  } else if (cleanExt === 'mp3') {
    const isId3 = asciiHead.startsWith('ID3');
    const isMpegSync = head.length >= 2 && head[0] === 0xff && (head[1] & 0xe0) === 0xe0;
    const isFtyp = head.length >= 12 && asciiHead.slice(4, 8) === 'ftyp';
    if (!isId3 && !isMpegSync && !isFtyp) {
      throw new Error(`Invalid MP3 header for ${label}.`);
    }
  }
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
      const effectiveMastering = resolveEffectiveClientMastering(options.mastering);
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
          const fetchAndValidate = async (targetUrl: string): Promise<Blob> => {
            const mediaRes = taskNeedsMaster
              ? await fetchVerifiedNonHtmlResponse('/api/v1/media/master', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    url: targetUrl,
                    ext: task.ext,
                    subtitlesText: task.subtitlesText,
                    mastering: effectiveMastering,
                    seedIndex: task.itemIndex,
                  }),
                  signal: callbacks.signal,
                })
              : await fetchVerifiedNonHtmlResponse(proxyMediaUrl(targetUrl), { signal: callbacks.signal });
            const blob = await mediaRes.blob();
            await assertValidMediaBlobHeader(blob, task.ext, task.label);
            return blob;
          };

          let activeUrl = task.remoteUrl;
          let verifiedBlob: Blob;
          try {
            verifiedBlob = await fetchAndValidate(activeUrl);
          } catch (firstErr) {
            if (callbacks.signal.aborted || (firstErr instanceof Error && firstErr.name === 'AbortError')) {
              throw firstErr;
            }
            const item = task.itemIndex >= 0 ? workingItems[task.itemIndex] : undefined;
            if (item && isExpiredClientMediaError(firstErr)) {
              const freshUrl = await resolveFreshDirectUrl(item, options, callbacks.signal);
              if (freshUrl && freshUrl !== activeUrl) {
                activeUrl = freshUrl;
                task.remoteUrl = freshUrl;
                verifiedBlob = await fetchAndValidate(freshUrl);
              } else {
                throw firstErr;
              }
            } else {
              throw firstErr;
            }
          }

          await writeRelativeFile(
            targetDir,
            task.relativePath,
            new Response(verifiedBlob),
            callbacks.signal,
            (bytes) => {
              status.bytesDownloaded += bytes;
              const elapsed = Math.max(0.2, (Date.now() - startedAt) / 1000);
              status.speedBps = Math.round(status.bytesDownloaded / elapsed);
            }
          );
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
  a.rel = 'noopener';
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  // Delay anchor removal briefly for iOS WebKit and keep blob URL alive for 2 minutes
  // so mobile confirmation dialogs ("Do you want to download...?") never fail mid-write.
  window.setTimeout(() => {
    a.remove();
  }, 1_000);
  window.setTimeout(() => {
    URL.revokeObjectURL(blobUrl);
  }, 120_000);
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
  maxRetries = 3
): Promise<Response> {
  let lastErr: unknown = null;
  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const res = await fetch(input, init);
      const contentType = (res.headers.get('content-type') || '').toLowerCase();
      const isHtmlSplash = contentType.includes('text/html') || contentType.includes('application/xhtml');
      if (isHtmlSplash) {
        if (attempt < maxRetries && !init?.signal?.aborted) {
          await new Promise((r) => setTimeout(r, 1200 * Math.pow(2, attempt)));
          continue;
        }
        throw new Error('Server was restarting or timed out (returned HTML splash page instead of media). Please try again.');
      }
      if (!res.ok) {
        if (
          (res.status === 429 || res.status === 502 || res.status === 503 || res.status === 504) &&
          attempt < maxRetries &&
          !init?.signal?.aborted
        ) {
          await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
          continue;
        }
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
    } catch (err) {
      if (init?.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxRetries && /fetch|network|timeout|connection|reset|failed to/i.test(String(err))) {
        await new Promise((r) => setTimeout(r, 800 * Math.pow(2, attempt)));
        continue;
      }
      throw err;
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Server returned an unexpected response.');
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

let chunkCacheDbPromise: Promise<IDBDatabase> | null = null;

function openChunkCacheDb(): Promise<IDBDatabase> {
  if (chunkCacheDbPromise) return chunkCacheDbPromise;
  chunkCacheDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      chunkCacheDbPromise = null;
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
    req.onsuccess = () => {
      const db = req.result;
      db.onversionchange = () => {
        try {
          db.close();
        } catch {
          // ignore
        }
        chunkCacheDbPromise = null;
      };
      db.onclose = () => {
        chunkCacheDbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      chunkCacheDbPromise = null;
      reject(req.error || new Error('Failed to open chunk cache'));
    };
  });
  return chunkCacheDbPromise;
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

export async function pruneExpiredCachedChunks(): Promise<number> {
  let removed = 0;
  try {
    const db = await openChunkCacheDb();
    const cutoff = Date.now() - CHUNK_CACHE_MAX_AGE_MS;
    const expiredUrls: string[] = [];
    await new Promise<void>((resolve) => {
      const tx = db.transaction('meta', 'readonly');
      const req = tx.objectStore('meta').getAll();
      req.onsuccess = () => {
        const rows = (req.result as CachedChunkMeta[]) || [];
        for (const r of rows) {
          if (!r?.updatedAt || r.updatedAt < cutoff) {
            expiredUrls.push(r.url);
          }
        }
        resolve();
      };
      req.onerror = () => resolve();
    });
    for (const url of expiredUrls) {
      await clearCachedDownload(url);
      removed += 1;
    }
  } catch {
    // ignore cleanup failures
  }
  return removed;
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

export interface ParsedContentRange {
  start: number;
  end: number;
  total: number | null;
}

export function parseContentRange(header: string | null): ParsedContentRange | null {
  if (!header) return null;
  const m = header.trim().match(/^bytes\s+(\d+)-(\d+)\/(\d+|\*)$/i);
  if (!m) return null;
  const start = Number.parseInt(m[1], 10);
  const end = Number.parseInt(m[2], 10);
  const total = m[3] === '*' ? null : Number.parseInt(m[3], 10);
  if (!Number.isFinite(start) || !Number.isFinite(end) || end < start) return null;
  if (total !== null && (!Number.isFinite(total) || total <= 0)) return null;
  return { start, end, total };
}

function hasValidZipLeadingMagic(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 4) return false;
  const isLocalHeader =
    bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x03 && bytes[3] === 0x04;
  const isEmptyEocd =
    bytes[0] === 0x50 && bytes[1] === 0x4b && bytes[2] === 0x05 && bytes[3] === 0x06;
  return isLocalHeader || isEmptyEocd;
}

function extractTailBytes(parts: ArrayBuffer[], maxBytes: number): { tail: Uint8Array; totalSize: number } {
  let totalSize = 0;
  for (const p of parts) totalSize += p.byteLength;
  const take = Math.min(totalSize, maxBytes);
  const tail = new Uint8Array(take);
  let remaining = take;
  let writePos = take;
  for (let i = parts.length - 1; i >= 0 && remaining > 0; i--) {
    const view = new Uint8Array(parts[i]);
    const copyLen = Math.min(remaining, view.byteLength);
    writePos -= copyLen;
    tail.set(view.subarray(view.byteLength - copyLen), writePos);
    remaining -= copyLen;
  }
  return { tail, totalSize };
}

/**
 * Verifies ZIP structure in-memory without duplicating the full archive buffer:
 * checks leading PK\x03\x04 (or PK\x05\x06) and trailing EOCD (0x06054b50) with bounds validation
 * (including ZIP64 locator detection).
 */
export function verifyZipBlobParts(parts: ArrayBuffer[]): boolean {
  if (parts.length === 0) return false;
  const firstView = new Uint8Array(parts[0]);
  if (!hasValidZipLeadingMagic(firstView)) return false;

  const maxTail = 22 + 65535;
  const { tail, totalSize } = extractTailBytes(parts, maxTail);
  if (tail.byteLength < 22) return false;

  const dv = new DataView(tail.buffer, tail.byteOffset, tail.byteLength);
  for (let i = tail.byteLength - 22; i >= 0; i--) {
    if (dv.getUint32(i, true) === 0x06054b50) {
      const commentLen = dv.getUint16(i + 20, true);
      if (i + 22 + commentLen !== tail.byteLength) continue;
      const cdSize = dv.getUint32(i + 12, true);
      const cdOffset = dv.getUint32(i + 16, true);
      // ZIP64 archive: check for ZIP64 locator right before EOCD
      if (cdSize === 0xffffffff || cdOffset === 0xffffffff) {
        if (i >= 20 && dv.getUint32(i - 20, true) === 0x07064b50) {
          return true;
        }
        return false;
      }
      if (cdOffset + cdSize <= totalSize) {
        return true;
      }
    }
  }
  return false;
}

function guessMimeType(fileName: string): string {
  const lower = fileName.toLowerCase();
  if (lower.endsWith('.zip')) return 'application/zip';
  if (lower.endsWith('.mp4')) return 'video/mp4';
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mp3')) return 'audio/mpeg';
  if (lower.endsWith('.m4a')) return 'audio/mp4';
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'image/jpeg';
  if (lower.endsWith('.png')) return 'image/png';
  if (lower.endsWith('.csv')) return 'text/csv;charset=utf-8';
  if (lower.endsWith('.json')) return 'application/json';
  return 'application/octet-stream';
}

export const MOBILE_MAX_IN_MEMORY_BYTES = 96 * 1024 * 1024;
export const MOBILE_SHARE_MAX_BYTES = 80 * 1024 * 1024;
const DESKTOP_MAX_IN_MEMORY_BYTES = 350 * 1024 * 1024;
const CHUNK_TIMEOUT_MS = 45_000;

async function fetchRangeChunk(
  url: string,
  start: number,
  end: number,
  opts?: { signal?: AbortSignal; maxRetries?: number }
): Promise<{ res: Response; buf: Uint8Array<ArrayBuffer>; contentRange: ParsedContentRange | null }> {
  const maxRetries = opts?.maxRetries ?? 4;
  let lastErr: unknown = null;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    if (opts?.signal?.aborted) {
      throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
    }
    const attemptCtrl = new AbortController();
    const timer = window.setTimeout(() => {
      attemptCtrl.abort(new Error('Chunk request timed out'));
    }, CHUNK_TIMEOUT_MS);

    const onCallerAbort = () => {
      attemptCtrl.abort(opts?.signal?.reason || new Error('Cancelled'));
    };
    opts?.signal?.addEventListener('abort', onCallerAbort, { once: true });

    try {
      const res = await fetch(url, {
        cache: 'no-store',
        credentials: 'include',
        headers: { Range: `bytes=${start}-${end}` },
        signal: attemptCtrl.signal,
      });
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (ct.includes('text/html') || ct.includes('application/xhtml')) {
        throw new Error('Session check interrupted the download. Please refresh and tap Resume.');
      }
      if (res.status === 401 || res.status === 403 || res.status === 404 || res.status === 410) {
        const fatal = new Error(
          res.status === 404 || res.status === 410
            ? 'Archive expired or was removed from the server. Please re-export.'
            : `Download denied (HTTP ${res.status}). Please refresh the page.`
        );
        (fatal as { noRetry?: boolean }).noRetry = true;
        throw fatal;
      }
      if (res.status === 416) {
        const cr = res.headers.get('content-range') || '';
        const eofMatch = /^bytes\s+\*\/(\d+)$/i.exec(cr.trim());
        if (eofMatch && Number.parseInt(eofMatch[1], 10) === start) {
          return { res, buf: new Uint8Array(0), contentRange: { start, end: start, total: start } };
        }
        const rangeErr = new Error('Requested range past end of file (HTTP 416).');
        (rangeErr as { status?: number; noRetry?: boolean }).status = 416;
        (rangeErr as { noRetry?: boolean }).noRetry = true;
        throw rangeErr;
      }
      if (res.status !== 206 && res.status !== 200) {
        throw new Error(`Download failed (HTTP ${res.status})`);
      }

      const contentRange = parseContentRange(res.headers.get('content-range'));
      if (res.status === 206) {
        if (!contentRange || contentRange.start !== start) {
          throw new Error(
            `Proxy returned misaligned byte range (expected offset ${start}, got ${contentRange?.start ?? 'none'}).`
          );
        }
      }

      const rawBuf = new Uint8Array(await res.arrayBuffer());
      if (rawBuf.byteLength === 0) {
        throw new Error('Server returned an empty chunk (0 bytes).');
      }
      if (res.status === 206 && contentRange) {
        const expectedLen = contentRange.end - contentRange.start + 1;
        if (rawBuf.byteLength !== expectedLen) {
          throw new Error(
            `Chunk truncated in transit (${rawBuf.byteLength}/${expectedLen} bytes). Retrying…`
          );
        }
      }

      return { res, buf: rawBuf, contentRange };
    } catch (err) {
      if (opts?.signal?.aborted) {
        throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
      }
      if ((err as { noRetry?: boolean })?.noRetry) {
        throw err;
      }
      lastErr = err;
      if (attempt < maxRetries) {
        const backoff = Math.min(6_000, 600 * Math.pow(2, attempt) + Math.floor(Math.random() * 350));
        await new Promise<void>((resolve, reject) => {
          const waitTimer = window.setTimeout(resolve, backoff);
          const abortWait = () => {
            window.clearTimeout(waitTimer);
            reject(Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' }));
          };
          opts?.signal?.addEventListener('abort', abortWait, { once: true });
        });
      }
    } finally {
      window.clearTimeout(timer);
      opts?.signal?.removeEventListener('abort', onCallerAbort);
    }
  }
  throw lastErr instanceof Error ? lastErr : new Error('Download failed after retries.');
}

/**
 * Streams a file straight to disk via the File System Access API (desktop Chromium)
 * using Range chunks so even multi-GB ZIPs consume almost zero browser RAM.
 */
export async function downloadViaSaveFilePicker(
  url: string,
  fileName: string,
  opts?: {
    expectedSize?: number;
    chunkSize?: number;
    signal?: AbortSignal;
    onProgress?: (loaded: number, total: number, resumed?: boolean, speedBps?: number) => void;
  }
): Promise<boolean> {
  const showSaveFilePicker = (window as unknown as {
    showSaveFilePicker?: (options?: {
      suggestedName?: string;
      types?: Array<{ description?: string; accept: Record<string, string[]> }>;
    }) => Promise<FileSystemFileHandleLike>;
  }).showSaveFilePicker;
  if (!showSaveFilePicker) return false;

  const isZip = fileName.toLowerCase().endsWith('.zip');
  const mime = guessMimeType(fileName);
  const extMatch = fileName.match(/(\.[a-z0-9]{2,5})$/i);
  const handle = await showSaveFilePicker({
    suggestedName: fileName,
    types: extMatch
      ? [{ description: isZip ? 'ZIP Archive' : 'Media File', accept: { [mime]: [extMatch[1].toLowerCase()] } }]
      : undefined,
  });

  const writable = await handle.createWritable();
  const chunkSize = opts?.chunkSize ?? 8 * 1024 * 1024;
  const startedAt = Date.now();
  let total = opts?.expectedSize || 0;
  let loaded = 0;

  try {
    const first = await fetchRangeChunk(url, 0, chunkSize - 1, { signal: opts?.signal });
    if (isZip && !hasValidZipLeadingMagic(first.buf)) {
      throw new Error('Downloaded data was not a valid ZIP archive. Please refresh and retry.');
    }
    if (first.contentRange?.total) {
      total = first.contentRange.total;
    } else if (first.res.status === 200) {
      total = first.buf.byteLength;
    }
    await writable.write(first.buf);
    loaded = first.buf.byteLength;
    opts?.onProgress?.(loaded, total || loaded, false, Math.round(loaded / Math.max(0.2, (Date.now() - startedAt) / 1000)));

    if (first.res.status !== 200) {
      while (total === 0 || loaded < total) {
        if (opts?.signal?.aborted) {
          throw Object.assign(new Error('Download cancelled.'), { name: 'AbortError' });
        }
        const end = total > 0 ? Math.min(total - 1, loaded + chunkSize - 1) : loaded + chunkSize - 1;
        let next: { res: Response; buf: Uint8Array<ArrayBuffer>; contentRange: ParsedContentRange | null };
        try {
          next = await fetchRangeChunk(url, loaded, end, { signal: opts?.signal, maxRetries: 5 });
        } catch (err) {
          if (total === 0 && (err as { status?: number })?.status === 416) {
            total = loaded;
            break;
          }
          throw err;
        }
        if (next.res.status === 416) {
          total = loaded;
          break;
        }
        if (next.contentRange?.total) {
          if (total > 0 && next.contentRange.total !== total) {
            throw new Error('Archive updated on server. Please tap Download again.');
          }
          total = next.contentRange.total;
        }
        if (next.res.status === 200) {
          throw new Error('Server reset range stream mid-download. Please retry.');
        }
        await writable.write(next.buf);
        loaded += next.buf.byteLength;
        const speedBps = Math.round(loaded / Math.max(0.2, (Date.now() - startedAt) / 1000));
        opts?.onProgress?.(loaded, total || loaded, false, speedBps);
        if (total === 0 && next.buf.byteLength < chunkSize) {
          total = loaded;
          break;
        }
      }
    }

    await writable.close();
    return true;
  } catch (err) {
    try {
      await writable.abort?.();
    } catch {
      // ignore
    }
    throw err;
  }
}

/**
 * Downloads a file via cookie-authenticated HTTP Range chunks so large ZIPs/MP4s
 * never hit the 32 MB proxy cap, request timeouts, or mobile external-download cookie drops.
 * Uses 4 MB sequential chunks on mobile (low RAM, rock-solid cellular resume) and 8 MB
 * 2x prefetch chunks on desktop. Verifies Content-Range offsets, chunk byte counts, ZIP
 * magic bytes, AND trailing EOCD/ZIP64 central directory before saving.
 */
export async function downloadFileChunked(
  url: string,
  fileName: string,
  opts?: {
    expectedSize?: number;
    chunkSize?: number;
    signal?: AbortSignal;
    freshStart?: boolean;
    returnBlob?: boolean;
    allowLargeInMemory?: boolean;
    onProgress?: (loaded: number, total: number, resumed?: boolean, speedBps?: number) => void;
  }
): Promise<Blob | void> {
  const mobile = isMobileDevice();
  const defaultChunkSize = opts?.chunkSize ?? (mobile ? 4 * 1024 * 1024 : 8 * 1024 * 1024);
  const concurrency = mobile ? 1 : 2;
  const isZip = fileName.toLowerCase().endsWith('.zip');

  if (opts?.freshStart) {
    await clearCachedDownload(url);
  }

  let chunkSize = defaultChunkSize;
  let total = opts?.expectedSize || 0;
  let parts: ArrayBuffer[] = [];
  let loaded = 0;
  let chunkIndex = 0;
  let cacheEnabled = true;
  let resumed = false;
  let sessionBaseLoaded = 0;
  const sessionStartedAt = Date.now();

  const reportProgress = (curLoaded: number, curTotal: number, isResumed: boolean) => {
    const elapsedSec = Math.max(0.25, (Date.now() - sessionStartedAt) / 1000);
    const sessionBytes = Math.max(0, curLoaded - sessionBaseLoaded);
    const speedBps = sessionBytes > 0 ? Math.round(sessionBytes / elapsedSec) : 0;
    opts?.onProgress?.(curLoaded, curTotal, isResumed, speedBps);
  };

  const guardSizeLimit = (size: number) => {
    if (size <= 0 || opts?.allowLargeInMemory) return;
    if (mobile && size > MOBILE_MAX_IN_MEMORY_BYTES) {
      const mb = Math.round(size / (1024 * 1024));
      throw new Error(
        `This ZIP (${mb} MB) is too large for phone browser memory. Tap "ZIP Parts (~20 MB)" or "Save Individually" below so every video saves safely without crashing.`
      );
    }
  };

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
        const validZipHead = !isZip || hasValidZipLeadingMagic(firstView);
        if (validZipHead) {
          guardSizeLimit(existingMeta.totalSize);
          chunkSize = existingMeta.chunkSize;
          total = existingMeta.totalSize;
          parts = cached.parts;
          loaded = cached.loaded;
          sessionBaseLoaded = cached.loaded;
          chunkIndex = cached.parts.length;
          resumed = true;
          reportProgress(loaded, total, true);
        } else {
          await clearCachedDownload(url);
        }
      }
    }
  }

  // If nothing cached yet, probe first chunk (discovers exact total size and checks real ZIP magic bytes immediately)
  if (parts.length === 0) {
    if (total > 0) guardSizeLimit(total);
    const first = await fetchRangeChunk(url, 0, chunkSize - 1, { signal: opts?.signal });
    if (isZip && !hasValidZipLeadingMagic(first.buf)) {
      throw new Error('Downloaded data was not a valid ZIP archive. Please refresh and retry.');
    }

    if (first.contentRange?.total) {
      total = first.contentRange.total;
    } else if (!total && first.res.status === 200) {
      total = first.buf.byteLength;
    }

    if (total > DESKTOP_MAX_IN_MEMORY_BYTES && !mobile && !opts?.returnBlob && !resumed) {
      triggerBrowserDirectDownload(url, fileName);
      opts?.onProgress?.(total, total, false, 0);
      return;
    }
    guardSizeLimit(total);

    const firstArrayBuf = first.buf.slice().buffer;
    parts.push(firstArrayBuf);
    loaded = first.buf.byteLength;
    chunkIndex = 1;

    // Persist checkpoints for files larger than 16 MB on mobile or 24 MB on desktop
    const persistThreshold = mobile ? 16 * 1024 * 1024 : 24 * 1024 * 1024;
    const shouldPersistChunks = first.res.status === 206 && total > persistThreshold && total > loaded;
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
    } else if (total > 0 && total <= persistThreshold) {
      cacheEnabled = false;
    }
    reportProgress(loaded, total || loaded, false);

    // If server ignored Range and returned the full body in 200, we're already done!
    if (first.res.status === 200) {
      total = loaded;
    }
  }

  // Fetch remaining byte ranges strictly aligned and verified.
  // Also keeps fetching when the server returned wildcard `Content-Range: .../*` (total === 0).
  const hasUnknownWildcardTotal =
    total === 0 && loaded > 0 && loaded >= chunkSize && !resumed;
  if (total > loaded || hasUnknownWildcardTotal) {
    while (total === 0 || loaded < total) {
      if (opts?.signal?.aborted) {
        throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
      }
      const batch: Array<{ start: number; end: number }> = [];
      let cursorOffset = loaded;
      const activeConcurrency = total > 0 ? concurrency : 1;
      for (let k = 0; k < activeConcurrency && (total === 0 || cursorOffset < total); k++) {
        const start = cursorOffset;
        const end = total > 0 ? Math.min(total - 1, start + chunkSize - 1) : start + chunkSize - 1;
        batch.push({ start, end });
        cursorOffset = end + 1;
      }

      const settled = await Promise.allSettled(
        batch.map((c) => fetchRangeChunk(url, c.start, c.end, { signal: opts?.signal }))
      );

      // Persist any contiguous succeeded chunks before surfacing a sibling failure
      let gotFull200 = false;
      let reachedEof = false;
      let firstError: unknown = null;
      for (let idx = 0; idx < settled.length; idx++) {
        const outcome = settled[idx];
        const reqRange = batch[idx];
        if (outcome.status === 'rejected') {
          const err = outcome.reason;
          if (total === 0 && (err as { status?: number })?.status === 416) {
            total = loaded;
            reachedEof = true;
            break;
          }
          firstError = err;
          break;
        }
        const { res, buf, contentRange } = outcome.value;
        if (res.status === 416) {
          total = loaded;
          reachedEof = true;
          break;
        }
        if (contentRange?.total) {
          if (total > 0 && contentRange.total !== total) {
            await clearCachedDownload(url);
            throw new Error('Archive updated on server. Please tap Download again.');
          }
          total = contentRange.total;
        }
        if (res.status === 200) {
          parts = [buf.slice().buffer];
          loaded = buf.byteLength;
          total = loaded;
          reportProgress(loaded, total, false);
          gotFull200 = true;
          break;
        }
        if (contentRange && contentRange.start !== reqRange.start) {
          await clearCachedDownload(url);
          throw new Error('Download stream went out of sync. Cleared cache — please tap Download again.');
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
              totalSize: total || loaded,
              chunkSize,
              chunkCount: chunkIndex,
              completedBytes: loaded,
              updatedAt: Date.now(),
            },
            myChunkIdx,
            chunkBuf
          );
        }
        reportProgress(loaded, total || loaded, resumed);
        if (total === 0 && buf.byteLength < chunkSize) {
          total = loaded;
          reachedEof = true;
          break;
        }
      }

      if (firstError !== null) {
        if (opts?.signal?.aborted || (firstError instanceof Error && firstError.name === 'AbortError')) {
          throw Object.assign(new Error('Download paused — progress saved.'), { name: 'AbortError' });
        }
        if ((firstError as { noRetry?: boolean })?.noRetry) {
          throw firstError;
        }
        // Surface a distinct NetworkRetryError so callers never confuse drops with user pause
        const netErr = new Error(
          firstError instanceof Error
            ? firstError.message
            : 'Network offline or unstable. Tap Resume ZIP to continue where it stopped.'
        );
        netErr.name = 'NetworkRetryError';
        throw netErr;
      }
      if (gotFull200 || reachedEof) break;
    }
  }

  if (total > 0 && loaded !== total) {
    throw new Error(`Incomplete download (${loaded}/${total} bytes). Tap Resume to continue.`);
  }

  if (isZip && !verifyZipBlobParts(parts)) {
    await clearCachedDownload(url);
    throw new Error('Downloaded ZIP failed end-of-archive integrity check. Please tap Download again.');
  }

  const blob = new Blob(parts, { type: guessMimeType(fileName) });
  // Release chunk array references promptly to minimize peak RAM on mobile Safari
  parts.length = 0;
  if (blob.size === 0) {
    throw new Error('Archive was empty (0 bytes).');
  }
  // Clear cached chunks immediately after verified assembly
  void clearCachedDownload(url);

  if (opts?.returnBlob) {
    return blob;
  }
  triggerBrowserBlobDownload(blob, fileName);
}

export interface SequentialPartItem {
  key: string;
  url: string;
  fileName: string;
  expectedSize?: number;
}

export async function downloadZipPartsSequentially(
  items: SequentialPartItem[],
  callbacks: {
    signal?: AbortSignal;
    alreadySavedKeys?: Set<string>;
    maxRetriesPerPart?: number;
    targetDirectoryHandle?: FileSystemDirectoryHandleLike | null;
    onItemStart?: (item: SequentialPartItem, index: number, totalCount: number) => void;
    onItemProgress?: (item: SequentialPartItem, loaded: number, total: number, speedBps?: number) => void;
    onItemSaved?: (item: SequentialPartItem, index: number) => void;
    onItemRetry?: (item: SequentialPartItem, attempt: number, maxAttempts: number, reason: string) => void;
    onItemError?: (item: SequentialPartItem, message: string) => void;
  }
): Promise<{ saved: number; skipped: number; failed: number; cancelled: boolean }> {
  let saved = 0;
  let skipped = 0;
  let failed = 0;
  const mobile = isMobileDevice();
  // Mobile Safari/Chrome needs breathing room between consecutive downloads so none get dropped.
  const spacingMs = mobile ? 1600 : 450;
  const maxRetries = Math.max(0, Math.min(4, callbacks.maxRetriesPerPart ?? 2));

  for (let i = 0; i < items.length; i++) {
    if (callbacks.signal?.aborted) {
      return { saved, skipped, failed, cancelled: true };
    }
    const item = items[i];
    if (callbacks.alreadySavedKeys?.has(item.key)) {
      skipped += 1;
      continue;
    }

    callbacks.onItemStart?.(item, i, items.length);
    let partSaved = false;
    let lastError = 'Download failed';

    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      if (callbacks.signal?.aborted) {
        return { saved, skipped, failed, cancelled: true };
      }
      if (attempt > 0) {
        callbacks.onItemRetry?.(item, attempt, maxRetries + 1, lastError);
        await new Promise((r) => window.setTimeout(r, 1200 * attempt));
        if (callbacks.signal?.aborted) {
          return { saved, skipped, failed, cancelled: true };
        }
      }

      try {
        if (callbacks.targetDirectoryHandle) {
          const blob = await downloadFileChunked(item.url, item.fileName, {
            expectedSize: item.expectedSize,
            signal: callbacks.signal,
            allowLargeInMemory: false,
            returnBlob: true,
            onProgress: (loaded, total, _resumed, speedBps) => {
              callbacks.onItemProgress?.(item, loaded, total, speedBps);
            },
          });
          if (!blob) {
            throw new Error('Downloaded part was empty.');
          }
          await writeBlobOrResponseToFolder(callbacks.targetDirectoryHandle, null, item.fileName, blob);
        } else {
          await downloadFileChunked(item.url, item.fileName, {
            expectedSize: item.expectedSize,
            signal: callbacks.signal,
            allowLargeInMemory: false,
            onProgress: (loaded, total, _resumed, speedBps) => {
              callbacks.onItemProgress?.(item, loaded, total, speedBps);
            },
          });
        }
        partSaved = true;
        break;
      } catch (err) {
        if (callbacks.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
          return { saved, skipped, failed, cancelled: true };
        }
        lastError = err instanceof Error ? err.message : 'Download failed';
      }
    }

    if (partSaved) {
      saved += 1;
      callbacks.onItemSaved?.(item, i);
    } else {
      failed += 1;
      callbacks.onItemError?.(item, lastError);
    }

    if (i < items.length - 1 && !callbacks.signal?.aborted) {
      await new Promise((r) => window.setTimeout(r, spacingMs));
    }
  }

  return { saved, skipped, failed, cancelled: false };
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
  const spacingMs = isMobileDevice() ? 700 : 300;
  let downloadTriggerChain = Promise.resolve();
  const enqueueSave = (blob: Blob, fileName: string) => {
    downloadTriggerChain = downloadTriggerChain.then(
      () =>
        new Promise<void>((resolve) => {
          if (!callbacks.signal.aborted) {
            triggerBrowserBlobDownload(blob, fileName);
          }
          window.setTimeout(resolve, spacingMs);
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
      const effectiveMastering = resolveEffectiveClientMastering(options.mastering);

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
          const fetchAndValidate = async (targetUrl: string): Promise<Blob> => {
            const mediaRes = taskNeedsMaster
              ? await fetchVerifiedNonHtmlResponse('/api/v1/media/master', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({
                    url: targetUrl,
                    ext: task.ext,
                    subtitlesText: task.subtitlesText,
                    mastering: effectiveMastering,
                    seedIndex: task.itemIndex,
                  }),
                  signal: callbacks.signal,
                })
              : await fetchVerifiedNonHtmlResponse(proxyMediaUrl(targetUrl), { signal: callbacks.signal });
            const blob = await mediaRes.blob();
            await assertValidMediaBlobHeader(blob, task.ext, downloadName);
            return blob;
          };

          let activeUrl = task.remoteUrl;
          let blob: Blob;
          try {
            blob = await fetchAndValidate(activeUrl);
          } catch (firstErr) {
            if (callbacks.signal.aborted || (firstErr instanceof Error && firstErr.name === 'AbortError')) {
              throw firstErr;
            }
            if (item && isExpiredClientMediaError(firstErr)) {
              const freshUrl = await resolveFreshDirectUrl(item, options, callbacks.signal);
              if (freshUrl && freshUrl !== activeUrl) {
                activeUrl = freshUrl;
                task.remoteUrl = freshUrl;
                blob = await fetchAndValidate(freshUrl);
              } else {
                throw firstErr;
              }
            } else {
              throw firstErr;
            }
          }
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

