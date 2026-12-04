import { Check, ChevronLeft, ChevronRight, Download, Eye, Heart, MessageCircle, X } from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { InstagramMediaItem } from '../types/instagram';

interface CarouselLightboxProps {
  item: InstagramMediaItem | null;
  selected: boolean;
  onToggleSelect: (id: string) => void;
  onClose: () => void;
}

export function CarouselLightbox({ item, selected, onToggleSelect, onClose }: CarouselLightboxProps) {
  const [slideIndex, setSlideIndex] = useState(0);

  useEffect(() => {
    setSlideIndex(0);
  }, [item?.id]);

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

  const hasSlides = item.slides.length > 0;
  const activeSlide = hasSlides ? item.slides[slideIndex] || item.slides[0] : null;
  const isVideo = activeSlide ? activeSlide.isVideo && Boolean(activeSlide.videoUrl) : item.type === 'video' && Boolean(item.videoUrl);
  const mediaSrc = activeSlide
    ? isVideo
      ? activeSlide.videoUrl!
      : activeSlide.displayUrl
    : isVideo
      ? item.videoUrl!
      : item.displayUrl;

  const singleFileName = `${item.ownerUsername || 'instagram'}_${item.shortcode}${hasSlides ? `_slide_${slideIndex + 1}` : ''}.${isVideo ? 'mp4' : 'jpg'}`;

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
          {isVideo ? (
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
              alt={item.caption || `Instagram post ${item.shortcode}`}
              referrerPolicy="no-referrer"
              className="max-h-[70vh] w-full object-contain md:max-h-[85vh]"
            />
          )}

          {hasSlides && item.slides.length > 1 && (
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
            <div className="flex items-center justify-between">
              <div>
                <p className="font-display text-sm font-semibold text-[var(--text-primary)]">
                  @{item.ownerUsername || 'instagram'}
                </p>
                <p className="text-xs text-[var(--text-muted)]">
                  {item.source === 'story'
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

            <div className="flex flex-wrap items-center gap-4 border-y border-[var(--border-hairline)] py-2.5 text-xs text-[var(--text-secondary)] tabular-nums">
              <span className="inline-flex items-center gap-1">
                <Heart className="h-3.5 w-3.5" />
                {formatCount(item.likes)}
              </span>
              <span className="inline-flex items-center gap-1">
                <MessageCircle className="h-3.5 w-3.5" />
                {formatCount(item.comments)}
              </span>
              {item.views ? (
                <span className="inline-flex items-center gap-1">
                  <Eye className="h-3.5 w-3.5" />
                  {formatCount(item.views)}
                </span>
              ) : null}
            </div>

            {hasSlides && item.slides.length > 1 && (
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

            <p className="max-h-40 overflow-y-auto whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
              {item.caption || 'No caption provided.'}
            </p>
          </div>

          <div className="mt-4 flex flex-col gap-2 pt-3 border-t border-[var(--border-hairline)]">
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

            <a
              href={proxyDownloadUrl(mediaSrc, singleFileName)}
              download={singleFileName}
              className="accent-btn inline-flex items-center justify-center gap-2 rounded-lg px-4 py-2 text-sm font-semibold"
            >
              <Download className="h-4 w-4" />
              <span>Download {hasSlides ? `Slide ${slideIndex + 1}` : isVideo ? 'MP4' : 'JPG'}</span>
            </a>
          </div>
        </div>
      </div>
    </div>
  );
}
