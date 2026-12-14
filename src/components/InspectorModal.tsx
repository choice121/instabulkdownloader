import {
  CheckSquare,
  ChevronLeft,
  ChevronRight,
  Copy,
  Download,
  ExternalLink,
  FileText,
  Loader2,
  Music,
  Square,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { InstagramMediaItem, YouTubeFormat, YouTubeQuality } from '../types/instagram';

interface InspectorModalProps {
  item: InstagramMediaItem | null;
  selectedSlides?: number[];
  defaultYtQuality: YouTubeQuality;
  defaultYtFormat: YouTubeFormat;
  onClose: () => void;
  onSlideSelectionsChange: (itemId: string, indices: number[] | undefined) => void;
  onResolvedStream: (itemId: string, downloadUrl: string) => void;
  onMarkDownloaded: (item: InstagramMediaItem) => void;
  onSaveMediaFile: (item: InstagramMediaItem, url: string, filename: string, ext: string) => Promise<void>;
  onCopyText: (text: string, label: string) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export function InspectorModal({
  item,
  selectedSlides,
  defaultYtQuality,
  defaultYtFormat,
  onClose,
  onSlideSelectionsChange,
  onResolvedStream,
  onMarkDownloaded,
  onSaveMediaFile,
  onCopyText,
  onToast,
}: InspectorModalProps) {
  const [slideIdx, setSlideIdx] = useState(0);
  const [textTab, setTextTab] = useState<'caption' | 'subtitles'>('caption');
  const [ytQuality, setYtQuality] = useState<YouTubeQuality>(defaultYtQuality);
  const [ytFormat, setYtFormat] = useState<YouTubeFormat>(defaultYtFormat);
  const [resolving, setResolving] = useState(false);

  useEffect(() => {
    setSlideIdx(0);
    setTextTab('caption');
    setYtQuality(defaultYtQuality);
    setYtFormat(defaultYtFormat);
  }, [item?.id, defaultYtQuality, defaultYtFormat]);

  useEffect(() => {
    if (!item) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      } else if (e.key === 'ArrowRight' && item.slides.length > 1) {
        setSlideIdx((s) => (s + 1) % item.slides.length);
      } else if (e.key === 'ArrowLeft' && item.slides.length > 1) {
        setSlideIdx((s) => (s - 1 + item.slides.length) % item.slides.length);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [item, onClose]);

  if (!item) return null;

  const slides = item.slides;
  const activeSlide = slides[slideIdx];
  const isMultiSlide = slides.length > 1;
  const selectedSet = new Set(
    selectedSlides && selectedSlides.length > 0 ? selectedSlides : slides.map((_, idx) => idx)
  );

  const activeMediaUrl = activeSlide
    ? activeSlide.isVideo && activeSlide.videoUrl
      ? activeSlide.videoUrl
      : activeSlide.displayUrl
    : item.downloadUrl || item.videoUrl || item.displayUrl;

  const isVideo = activeSlide
    ? activeSlide.isVideo && Boolean(activeSlide.videoUrl)
    : (item.type === 'video' || item.type === 'short') && Boolean(item.downloadUrl || item.videoUrl);

  const needsResolution =
    (item.platform === 'youtube' && !item.downloadUrl) ||
    (item.platform === 'tiktok' && slides.length === 0 && !item.downloadUrl && !item.videoUrl);

  const resolveStream = async (): Promise<string | null> => {
    setResolving(true);
    try {
      if (item.platform === 'youtube') {
        const res = await fetch('/api/v1/youtube/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ item, quality: ytQuality, format: ytFormat }),
        });
        const data = (await res.json()) as { downloadUrl?: string; error?: string };
        if (!res.ok || !data.downloadUrl) throw new Error(data.error || 'Could not resolve YouTube stream');
        onResolvedStream(item.id, data.downloadUrl);
        return data.downloadUrl;
      }

      if (item.platform === 'tiktok') {
        const res = await fetch('/api/v1/tiktok/resolve', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ item }),
        });
        const data = (await res.json()) as { downloadUrl?: string; error?: string };
        if (!res.ok || !data.downloadUrl) throw new Error(data.error || 'Could not resolve TikTok stream');
        onResolvedStream(item.id, data.downloadUrl);
        return data.downloadUrl;
      }
      return item.videoUrl || item.displayUrl || null;
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to resolve media stream', 'error');
      return null;
    } finally {
      setResolving(false);
    }
  };

  const triggerBrowserSave = (url: string, filename: string) => {
    const a = document.createElement('a');
    a.href = proxyDownloadUrl(url, filename);
    a.download = filename;
    document.body.appendChild(a);
    a.click();
    a.remove();
    onMarkDownloaded(item);
  };

  const handleDownloadActive = async () => {
    if (isMultiSlide && activeSlide) {
      const ext = activeSlide.isVideo ? 'mp4' : 'jpg';
      const src = activeSlide.isVideo && activeSlide.videoUrl ? activeSlide.videoUrl : activeSlide.displayUrl;
      if (src) {
        setResolving(true);
        try {
          await onSaveMediaFile(item, src, `${item.shortcode}_slide_${slideIdx + 1}.${ext}`, ext);
        } finally {
          setResolving(false);
        }
      }
      return;
    }

    let url = item.downloadUrl || item.videoUrl;
    if (needsResolution || (item.platform === 'youtube' && (ytQuality !== defaultYtQuality || ytFormat !== defaultYtFormat))) {
      const resolved = await resolveStream();
      if (!resolved) return;
      url = resolved;
    }

    if (url) {
      const ext = item.platform === 'youtube' ? ytFormat : item.type === 'video' || item.type === 'short' ? 'mp4' : 'jpg';
      setResolving(true);
      try {
        await onSaveMediaFile(item, url, `${item.shortcode}.${ext}`, ext);
      } finally {
        setResolving(false);
      }
    } else if (item.displayUrl) {
      setResolving(true);
      try {
        await onSaveMediaFile(item, item.displayUrl, `${item.shortcode}.jpg`, 'jpg');
      } finally {
        setResolving(false);
      }
    }
  };

  const toggleSlideSelection = (idx: number) => {
    const next = new Set(selectedSet);
    if (next.has(idx)) {
      if (next.size === 1) return; // keep at least 1 slide checked when using partial filter
      next.delete(idx);
    } else {
      next.add(idx);
    }
    const sorted = Array.from(next).sort((a, b) => a - b);
    if (sorted.length === slides.length) {
      onSlideSelectionsChange(item.id, undefined);
    } else {
      onSlideSelectionsChange(item.id, sorted);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-3 backdrop-blur-sm sm:p-6"
      role="dialog"
      aria-modal="true"
      aria-label="Media inspector"
      onClick={onClose}
    >
      <div
        className="surface-card flex max-h-[92vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl shadow-2xl lg:grid lg:grid-cols-[1.35fr_1fr]"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Left: Media Preview Stage */}
        <div className="relative flex min-h-[280px] flex-col items-center justify-center bg-black sm:min-h-[420px]">
          {isVideo && activeMediaUrl ? (
            <video
              key={activeMediaUrl}
              src={proxyMediaUrl(activeMediaUrl)}
              poster={item.displayUrl ? proxyMediaUrl(item.displayUrl) : undefined}
              controls
              playsInline
              className="max-h-[75vh] w-full object-contain"
            />
          ) : activeMediaUrl ? (
            <img
              key={activeMediaUrl}
              src={proxyMediaUrl(activeMediaUrl)}
              alt={item.title || item.shortcode}
              referrerPolicy="no-referrer"
              className="max-h-[75vh] w-full object-contain"
            />
          ) : (
            <div className="p-6 text-center text-xs text-white/70">No media preview available.</div>
          )}

          {isMultiSlide && (
            <>
              <button
                type="button"
                onClick={() => setSlideIdx((s) => (s - 1 + slides.length) % slides.length)}
                aria-label="Previous slide"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIdx((s) => (s + 1) % slides.length)}
                aria-label="Next slide"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-black/75 px-2.5 py-1 font-mono text-[11px] text-white tabular-nums">
                Slide {slideIdx + 1} / {slides.length}
              </div>
            </>
          )}
        </div>

        {/* Right: Metadata, Slide Cherry-Picker, Stream Controls & Actions */}
        <div className="flex max-h-[92vh] flex-col overflow-y-auto bg-[var(--bg-surface)] p-4 sm:p-5">
          <div className="flex items-start justify-between gap-3 border-b border-[var(--border-hairline)] pb-3">
            <div className="min-w-0">
              <p className="font-mono text-[11px] uppercase tracking-wider text-[var(--text-muted)]">
                {item.platform || 'instagram'} · {item.source} · {item.shortcode}
              </p>
              <h3 className="mt-0.5 line-clamp-2 font-display text-sm font-bold text-[var(--text-primary)]">
                {item.title || `@${item.ownerUsername || item.channelName || 'creator'}`}
              </h3>
            </div>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close inspector"
              className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
            >
              <X className="h-4 w-4" />
            </button>
          </div>

          {/* Metrics Row */}
          <div className="mt-3 grid grid-cols-3 gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs tabular-nums">
            <div>
              <p className="text-[10px] text-[var(--text-muted)]">Views</p>
              <p className="font-mono font-semibold text-[var(--text-primary)]">
                {typeof item.views === 'number' ? formatCount(item.views) : '—'}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-[var(--text-muted)]">Likes</p>
              <p className="font-mono font-semibold text-[var(--text-primary)]">
                {item.likes !== null ? formatCount(item.likes) : 'Hidden'}
              </p>
            </div>
            <div>
              <p className="text-[10px] text-[var(--text-muted)]">Comments</p>
              <p className="font-mono font-semibold text-[var(--text-primary)]">{formatCount(item.comments)}</p>
            </div>
          </div>

          {/* Carousel / Slideshow Cherry-Picker */}
          {isMultiSlide && (
            <div className="mt-4 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="font-semibold text-[var(--text-primary)] tabular-nums">
                  Include in Export ({selectedSet.size}/{slides.length} slides)
                </span>
                <button
                  type="button"
                  onClick={() => onSlideSelectionsChange(item.id, undefined)}
                  className="text-[11px] font-medium accent-text hover:underline"
                >
                  Select all slides
                </button>
              </div>
              <div className="grid grid-cols-5 gap-1.5">
                {slides.map((s, idx) => {
                  const checked = selectedSet.has(idx);
                  return (
                    <div key={s.id} className="relative overflow-hidden rounded-lg border border-[var(--border-hairline)]">
                      <button
                        type="button"
                        onClick={() => setSlideIdx(idx)}
                        className={`block aspect-square w-full overflow-hidden ${
                          slideIdx === idx ? 'ring-2 ring-[var(--accent)]' : ''
                        }`}
                      >
                        <img
                          src={proxyMediaUrl(s.displayUrl)}
                          alt={`Slide ${idx + 1}`}
                          referrerPolicy="no-referrer"
                          className="h-full w-full object-cover"
                        />
                      </button>
                      <button
                        type="button"
                        onClick={() => toggleSlideSelection(idx)}
                        aria-label={`Toggle slide ${idx + 1} for export`}
                        className="absolute right-1 top-1 rounded bg-black/70 p-0.5 text-white"
                      >
                        {checked ? <CheckSquare className="h-3.5 w-3.5 text-emerald-400" /> : <Square className="h-3.5 w-3.5" />}
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* YouTube / TikTok Lazy Stream Controls */}
          {item.platform === 'youtube' && (
            <div className="mt-4 space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
              <p className="font-semibold text-[var(--text-primary)]">Stream Quality &amp; Format</p>
              <div className="grid grid-cols-2 gap-2">
                <select
                  value={ytFormat}
                  onChange={(e) => setYtFormat(e.target.value as YouTubeFormat)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="mp4">MP4 Video</option>
                  <option value="webm">WebM Video</option>
                  <option value="mp3">MP3 Audio</option>
                  <option value="m4a">M4A Audio</option>
                </select>
                <select
                  value={ytQuality}
                  onChange={(e) => setYtQuality(e.target.value as YouTubeQuality)}
                  disabled={ytFormat === 'mp3' || ytFormat === 'm4a'}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
                >
                  <option value="2160p">2160p (4K)</option>
                  <option value="1440p">1440p (2K)</option>
                  <option value="1080p">1080p HD</option>
                  <option value="720p">720p HD</option>
                  <option value="480p">480p</option>
                  <option value="360p">360p</option>
                </select>
              </div>
            </div>
          )}

          {needsResolution && (
            <button
              type="button"
              onClick={resolveStream}
              disabled={resolving}
              className="mt-3 inline-flex items-center justify-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent)] disabled:opacity-50"
            >
              {resolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
              <span>{resolving ? 'Resolving Playable Stream…' : 'Load Playable Video Stream Now'}</span>
            </button>
          )}

          {/* TikTok Original Sound Info */}
          {item.audioUrl && (
            <div className="mt-3 flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs">
              <div className="flex min-w-0 items-center gap-2">
                <Music className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
                <span className="truncate text-[var(--text-primary)]">
                  {item.musicTitle || 'Original Sound'}
                </span>
              </div>
              <button
                type="button"
                onClick={() => triggerBrowserSave(item.audioUrl!, `${item.shortcode}_sound.mp3`)}
                className="shrink-0 font-semibold accent-text hover:underline"
              >
                Save MP3
              </button>
            </div>
          )}

          {/* Caption & Subtitles Tabs */}
          <div className="mt-4 flex-1 space-y-2">
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] pb-1.5 text-xs">
              <div className="flex items-center gap-3">
                <button
                  type="button"
                  onClick={() => setTextTab('caption')}
                  className={`font-semibold ${textTab === 'caption' ? 'accent-text' : 'text-[var(--text-muted)]'}`}
                >
                  Caption / Description
                </button>
                {item.subtitlesText && (
                  <button
                    type="button"
                    onClick={() => setTextTab('subtitles')}
                    className={`inline-flex items-center gap-1 font-semibold ${
                      textTab === 'subtitles' ? 'accent-text' : 'text-[var(--text-muted)]'
                    }`}
                  >
                    <FileText className="h-3 w-3" />
                    Transcript
                  </button>
                )}
              </div>
              <button
                type="button"
                onClick={() =>
                  onCopyText(
                    textTab === 'subtitles' ? item.subtitlesText || '' : item.caption || item.title || '',
                    textTab === 'subtitles' ? 'Transcript' : 'Caption'
                  )
                }
                className="inline-flex items-center gap-1 text-[11px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <Copy className="h-3 w-3" />
                Copy
              </button>
            </div>

            <div className="max-h-40 overflow-y-auto whitespace-pre-wrap rounded-lg bg-[var(--bg-subtle)] p-2.5 text-xs leading-relaxed text-[var(--text-secondary)]">
              {textTab === 'subtitles'
                ? item.subtitlesText || 'No transcript loaded.'
                : item.caption || item.title || 'No caption text.'}
            </div>
          </div>

          {/* Primary Modal Footer Actions */}
          <div className="mt-4 flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-3">
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => onCopyText(item.url, 'URL')}
                className="rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Copy Link
              </button>
              {item.url && (
                <a
                  href={item.url}
                  target="_blank"
                  rel="noreferrer"
                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                >
                  <ExternalLink className="h-3.5 w-3.5" />
                  Original
                </a>
              )}
            </div>

            <button
              type="button"
              onClick={handleDownloadActive}
              disabled={resolving}
              className="accent-btn inline-flex items-center gap-2 rounded-lg px-4 py-2 text-xs font-semibold disabled:opacity-50"
            >
              {resolving ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
              <span>{isMultiSlide ? `Save Slide ${slideIdx + 1}` : 'Download File'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
