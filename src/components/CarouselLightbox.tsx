import {
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Eye,
  FileText,
  Heart,
  Loader2,
  MessageCircle,
  Music,
  Play,
  Share2,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { InstagramMediaItem, YouTubeFormat, YouTubeQuality } from '../types/instagram';

interface CarouselLightboxProps {
  item: InstagramMediaItem | null;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onClose: () => void;
}

const YT_QUALITIES: YouTubeQuality[] = ['2160p', '1440p', '1080p', '720p', '480p', '360p'];
const YT_FORMATS: YouTubeFormat[] = ['mp4', 'mp3', 'm4a', 'webm'];

export function CarouselLightbox({ item, selected, onToggleSelect, onClose }: CarouselLightboxProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [ytQuality, setYtQuality] = useState<YouTubeQuality>('1080p');
  const [ytFormat, setYtFormat] = useState<YouTubeFormat>('mp4');
  const [resolving, setResolving] = useState(false);
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(null);
  const [resolveError, setResolveError] = useState('');
  const [detailTab, setDetailTab] = useState<'caption' | 'subtitles'>('caption');

  useEffect(() => {
    setSlideIndex(0);
    setResolvedUrl(item?.downloadUrl || item?.videoUrl || null);
    setResolveError('');
    setResolving(false);
    setDetailTab('caption');
  }, [item?.id, item?.downloadUrl, item?.videoUrl]);

  useEffect(() => {
    if (!item) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
      if (e.key === 'ArrowLeft') setSlideIndex((i) => Math.max(0, i - 1));
      if (e.key === 'ArrowRight') {
        const max = Math.max(0, (item.slides.length || 1) - 1);
        setSlideIndex((i) => Math.min(max, i + 1));
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [item, onClose]);

  if (!item) return null;

  const isYouTube = item.platform === 'youtube';
  const isTikTok = item.platform === 'tiktok';
  const hasSlides = item.slides.length > 0;
  const activeSlide = hasSlides ? item.slides[slideIndex] || item.slides[0] : null;
  const isVideo = isYouTube
    ? Boolean(resolvedUrl)
    : isTikTok
      ? !hasSlides && Boolean(resolvedUrl || item.videoUrl)
      : activeSlide
        ? activeSlide.isVideo && Boolean(activeSlide.videoUrl)
        : item.type === 'video' && Boolean(item.videoUrl);

  const mediaSrc = isYouTube
    ? resolvedUrl || item.displayUrl
    : isTikTok
      ? hasSlides
        ? activeSlide?.displayUrl || item.displayUrl
        : resolvedUrl || item.videoUrl || item.displayUrl
      : activeSlide
        ? isVideo
          ? activeSlide.videoUrl!
          : activeSlide.displayUrl
        : isVideo
          ? item.videoUrl!
          : item.displayUrl;

  const baseName = `${(item.channelName || item.ownerUsername || 'media').replace(/[^a-zA-Z0-9._-]+/g, '_')}_${item.shortcode}`;
  const singleFileName = isYouTube
    ? `${baseName}_${ytQuality}.${ytFormat}`
    : isTikTok
      ? hasSlides
        ? `${baseName}_slide_${slideIndex + 1}.jpg`
        : `${baseName}_no_watermark.mp4`
      : `${baseName}${hasSlides ? `_slide_${slideIndex + 1}` : ''}.${isVideo ? 'mp4' : 'jpg'}`;

  const handleResolveYouTube = async (autoTriggerDownload = false) => {
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch('/api/v1/youtube/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item,
          quality: ytQuality,
          format: ytFormat,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.downloadUrl) {
        throw new Error(data.error || 'Could not resolve YouTube stream.');
      }
      setResolvedUrl(data.downloadUrl);
      if (autoTriggerDownload) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(data.downloadUrl, singleFileName);
        a.download = singleFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Failed to extract stream.');
    } finally {
      setResolving(false);
    }
  };

  const handleResolveTikTok = async (autoTriggerDownload = false) => {
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch('/api/v1/tiktok/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item }),
      });
      const data = await res.json();
      if (!res.ok || !data.downloadUrl) {
        throw new Error(data.error || 'Could not extract watermark-free TikTok video.');
      }
      setResolvedUrl(data.downloadUrl);
      if (autoTriggerDownload) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(data.downloadUrl, singleFileName);
        a.download = singleFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Failed to extract TikTok stream.');
    } finally {
      setResolving(false);
    }
  };

  const handleDownloadSubtitles = () => {
    if (!item.subtitlesText) return;
    const blob = new Blob([item.subtitlesText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${baseName}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const isAudioOutput = isYouTube && (ytFormat === 'mp3' || ytFormat === 'm4a');

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/80 p-4 backdrop-blur-sm"
      role="dialog"
      aria-modal="true"
      aria-label="Media preview"
      onClick={onClose}
    >
      <div
        className="surface-card relative flex max-h-[90vh] w-full max-w-4xl flex-col overflow-hidden rounded-2xl shadow-2xl md:flex-row"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Media Stage */}
        <div className="relative flex min-h-[320px] flex-1 items-center justify-center bg-black">
          {isYouTube ? (
            resolvedUrl ? (
              isAudioOutput ? (
                <div className="flex w-full flex-col items-center gap-4 p-6">
                  <img
                    src={proxyMediaUrl(item.displayUrl)}
                    alt={item.title || item.shortcode}
                    referrerPolicy="no-referrer"
                    className="max-h-60 rounded-xl object-contain"
                  />
                  <audio key={resolvedUrl} src={proxyMediaUrl(resolvedUrl)} controls className="w-full max-w-md" />
                </div>
              ) : (
                <video
                  key={resolvedUrl}
                  src={proxyMediaUrl(resolvedUrl)}
                  poster={proxyMediaUrl(item.displayUrl)}
                  controls
                  playsInline
                  autoPlay
                  className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
                />
              )
            ) : (
              <div className="relative flex h-full w-full items-center justify-center">
                <img
                  src={proxyMediaUrl(item.displayUrl)}
                  alt={item.title || item.shortcode}
                  referrerPolicy="no-referrer"
                  className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
                />
                <button
                  type="button"
                  onClick={() => void handleResolveYouTube(false)}
                  disabled={resolving}
                  className="absolute inline-flex items-center gap-2 rounded-full bg-black/80 px-5 py-3 text-xs font-semibold text-white shadow-lg transition hover:bg-black disabled:opacity-60"
                >
                  {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  <span>{resolving ? 'Extracting muxed stream…' : 'Load & Play Stream'}</span>
                </button>
              </div>
            )
          ) : isTikTok && !hasSlides && !resolvedUrl ? (
            <div className="relative flex h-full w-full items-center justify-center">
              <img
                src={proxyMediaUrl(item.displayUrl)}
                alt={item.caption || item.shortcode}
                referrerPolicy="no-referrer"
                className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
              />
              <button
                type="button"
                onClick={() => void handleResolveTikTok(false)}
                disabled={resolving}
                className="absolute inline-flex items-center gap-2 rounded-full bg-black/80 px-5 py-3 text-xs font-semibold text-white shadow-lg transition hover:bg-black disabled:opacity-60"
              >
                {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                <span>{resolving ? 'Extracting clean MP4…' : 'Play No-Watermark MP4'}</span>
              </button>
            </div>
          ) : isVideo ? (
            <video
              key={mediaSrc}
              src={proxyMediaUrl(mediaSrc)}
              poster={proxyMediaUrl(activeSlide?.displayUrl || item.displayUrl)}
              controls
              playsInline
              className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
            />
          ) : (
            <img
              src={proxyMediaUrl(mediaSrc)}
              alt={item.caption || `Media ${item.shortcode}`}
              referrerPolicy="no-referrer"
              className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
            />
          )}

          {!isYouTube && hasSlides && item.slides.length > 1 && (
            <>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                disabled={slideIndex === 0}
                aria-label="Previous slide"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 disabled:opacity-30"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.min(item.slides.length - 1, i + 1))}
                disabled={slideIndex >= item.slides.length - 1}
                aria-label="Next slide"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/60 p-2 text-white transition hover:bg-black/80 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <div className="absolute bottom-3 left-1/2 -translate-x-1/2 rounded-md bg-black/70 px-2.5 py-1 font-mono text-xs text-white tabular-nums">
                {slideIndex + 1} / {item.slides.length}
              </div>
            </>
          )}
        </div>

        {/* Details & Actions Sidebar */}
        <div className="flex w-full flex-col justify-between border-t border-[var(--border-hairline)] p-5 md:w-80 md:border-l md:border-t-0">
          <div className="space-y-4 overflow-y-auto pr-1">
            <div className="flex items-start justify-between gap-2">
              <div className="min-w-0">
                <p className="truncate font-display text-sm font-semibold text-[var(--text-primary)]">
                  {isYouTube ? item.channelName || item.ownerUsername : `@${item.ownerUsername || 'media'}`}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {isYouTube
                    ? `${item.source === 'short' ? 'YouTube Short' : 'YouTube Video'}${item.duration ? ` · ${item.duration}` : ''}`
                    : isTikTok
                      ? `${hasSlides ? `TikTok Slideshow · ${item.slides.length} slides` : 'TikTok · Watermark-Free MP4'}${item.duration ? ` · ${item.duration}` : ''}`
                      : item.source === 'story'
                        ? 'Story'
                        : item.source === 'highlight'
                          ? item.highlightTitle || 'Highlight'
                          : item.isReel
                            ? 'Reel'
                            : item.type === 'carousel'
                              ? `Carousel · ${item.slides.length} slides`
                              : item.type === 'video'
                                ? 'Video'
                                : 'Photo'}
                </p>
              </div>
              <button
                type="button"
                onClick={onClose}
                aria-label="Close preview"
                className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X className="h-5 w-5" />
              </button>
            </div>

            {isYouTube && item.title && (
              <h3 className="font-display text-sm font-bold leading-snug text-[var(--text-primary)]">
                {item.title}
              </h3>
            )}

            <div className="flex flex-wrap items-center gap-4 border-y border-[var(--border-hairline)] py-2.5 text-xs text-[var(--text-secondary)] tabular-nums">
              {item.views ? (
                <span className="inline-flex items-center gap-1">
                  <Eye className="h-3.5 w-3.5" />
                  {formatCount(item.views)}
                </span>
              ) : null}
              <span className="inline-flex items-center gap-1">
                <Heart className="h-3.5 w-3.5" />
                {formatCount(item.likes)}
              </span>
              <span className="inline-flex items-center gap-1">
                <MessageCircle className="h-3.5 w-3.5" />
                {formatCount(item.comments)}
              </span>
              {item.sharesCount ? (
                <span className="inline-flex items-center gap-1">
                  <Share2 className="h-3.5 w-3.5" />
                  {formatCount(item.sharesCount)}
                </span>
              ) : null}
            </div>

            {isTikTok && item.musicTitle && (
              <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
                <Music className="h-3.5 w-3.5 shrink-0 accent-text" />
                <span className="truncate">
                  {item.musicTitle}
                  {item.musicAuthor ? ` — ${item.musicAuthor}` : ''}
                </span>
              </div>
            )}

            {!isYouTube && hasSlides && item.slides.length > 1 && (
              <div className="grid grid-cols-5 gap-1.5">
                {item.slides.map((slide, idx) => (
                  <button
                    key={slide.id}
                    type="button"
                    onClick={() => setSlideIndex(idx)}
                    className={`aspect-square overflow-hidden rounded-md border-2 transition ${
                      idx === slideIndex ? 'border-[var(--accent)]' : 'border-transparent opacity-70 hover:opacity-100'
                    }`}
                  >
                    <img
                      src={proxyMediaUrl(slide.displayUrl)}
                      alt={`Slide ${idx + 1}`}
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  </button>
                ))}
              </div>
            )}

            {isYouTube && (
              <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                    <span>Format</span>
                    <select
                      value={ytFormat}
                      onChange={(e) => {
                        setYtFormat(e.target.value as YouTubeFormat);
                        setResolvedUrl(null);
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs uppercase text-[var(--text-primary)]"
                    >
                      {YT_FORMATS.map((f) => (
                        <option key={f} value={f}>
                          {f.toUpperCase()}
                        </option>
                      ))}
                    </select>
                  </label>
                  <label className="space-y-1 text-[11px] font-semibold text-[var(--text-secondary)]">
                    <span>Quality</span>
                    <select
                      value={ytQuality}
                      disabled={isAudioOutput}
                      onChange={(e) => {
                        setYtQuality(e.target.value as YouTubeQuality);
                        setResolvedUrl(null);
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
                    >
                      {YT_QUALITIES.map((q) => (
                        <option key={q} value={q}>
                          {q}
                        </option>
                      ))}
                    </select>
                  </label>
                </div>
              </div>
            )}

            {resolveError && <p className="text-[11px] text-red-600 dark:text-red-400">{resolveError}</p>}

            {(isYouTube || isTikTok) && item.subtitlesText && (
              <div className="flex gap-2 border-b border-[var(--border-hairline)] pb-1.5 text-xs font-semibold">
                <button
                  type="button"
                  onClick={() => setDetailTab('caption')}
                  className={detailTab === 'caption' ? 'accent-text' : 'text-[var(--text-muted)]'}
                >
                  Caption
                </button>
                <button
                  type="button"
                  onClick={() => setDetailTab('subtitles')}
                  className={detailTab === 'subtitles' ? 'accent-text' : 'text-[var(--text-muted)]'}
                >
                  Subtitles (.srt)
                </button>
              </div>
            )}

            <p className="max-h-36 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
              {detailTab === 'subtitles' && item.subtitlesText
                ? item.subtitlesText
                : item.caption || 'No caption provided.'}
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2 border-t border-[var(--border-hairline)] pt-3">
            <button
              type="button"
              onClick={() => onToggleSelect(item.id)}
              className={`inline-flex items-center justify-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium transition ${
                selected
                  ? 'border-[var(--accent)] accent-soft-bg accent-text'
                  : 'border-[var(--border-hairline)] text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              <Check className="h-4 w-4" />
              <span>{selected ? 'Selected for Bulk ZIP' : 'Add to Bulk Selection'}</span>
            </button>

            {isYouTube ? (
              <>
                {resolvedUrl ? (
                  <a
                    href={proxyDownloadUrl(resolvedUrl, singleFileName)}
                    download={singleFileName}
                    className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Save {ytFormat.toUpperCase()} ({isAudioOutput ? 'Audio' : ytQuality})</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveYouTube(true)}
                    className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  >
                    {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    <span>{resolving ? 'Resolving Stream…' : `Download ${ytFormat.toUpperCase()}`}</span>
                  </button>
                )}

                <div className="flex gap-2">
                  {item.displayUrl && (
                    <a
                      href={proxyDownloadUrl(item.displayUrl, `${baseName}_thumb.jpg`)}
                      download={`${baseName}_thumb.jpg`}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Download className="h-3.5 w-3.5" />
                      <span>Thumbnail</span>
                    </a>
                  )}
                  {item.subtitlesText && (
                    <button
                      type="button"
                      onClick={handleDownloadSubtitles}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>.SRT Subs</span>
                    </button>
                  )}
                </div>
              </>
            ) : isTikTok ? (
              <>
                {hasSlides ? (
                  <a
                    href={proxyDownloadUrl(mediaSrc, singleFileName)}
                    download={singleFileName}
                    className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Save Slide {slideIndex + 1} (JPG)</span>
                  </a>
                ) : resolvedUrl ? (
                  <a
                    href={proxyDownloadUrl(resolvedUrl, singleFileName)}
                    download={singleFileName}
                    className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download No-Watermark MP4</span>
                  </a>
                ) : (
                  <button
                    type="button"
                    disabled={resolving}
                    onClick={() => void handleResolveTikTok(true)}
                    className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold disabled:opacity-60"
                  >
                    {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                    <span>{resolving ? 'Extracting Clean MP4…' : 'Download No-Watermark MP4'}</span>
                  </button>
                )}

                <div className="flex gap-2">
                  {item.audioUrl && (
                    <a
                      href={proxyDownloadUrl(item.audioUrl, `${baseName}_sound.mp3`)}
                      download={`${baseName}_sound.mp3`}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <Music className="h-3.5 w-3.5" />
                      <span>Sound MP3</span>
                    </a>
                  )}
                  {item.subtitlesText && (
                    <button
                      type="button"
                      onClick={handleDownloadSubtitles}
                      className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>.SRT Subs</span>
                    </button>
                  )}
                </div>
              </>
            ) : (
              <a
                href={proxyDownloadUrl(mediaSrc, singleFileName)}
                download={singleFileName}
                className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
              >
                <Download className="h-4 w-4" />
                <span>Download {hasSlides ? `Slide ${slideIndex + 1}` : isVideo ? 'MP4' : 'JPG'}</span>
              </a>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
