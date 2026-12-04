import { ArrowRight, CheckCircle2, ChevronLeft, ChevronRight, Download, Eye, Heart, Loader2, MessageCircle } from 'lucide-react';
import { useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { DownloadJobStatus, DownloadOptions, InstagramMediaItem, InstagramProfile } from '../types/instagram';

interface SinglePostViewProps {
  profile: InstagramProfile;
  item: InstagramMediaItem;
  onBrowseAllPosts: (username: string) => void;
  onStartJob: (items: InstagramMediaItem[], options: DownloadOptions) => Promise<void>;
  activeJob: DownloadJobStatus | null;
}

export function SinglePostView({
  profile,
  item,
  onBrowseAllPosts,
  onStartJob,
  activeJob,
}: SinglePostViewProps) {
  const [slideIndex, setSlideIndex] = useState(0);
  const [scope, setScope] = useState<'all' | 'slide'>(item.slides.length > 1 ? 'all' : 'slide');
  const [quality, setQuality] = useState<'original' | 'hd'>('original');
  const [captionExpanded, setCaptionExpanded] = useState(false);

  const hasSlides = item.slides.length > 1;
  const activeSlide = item.slides.length > 0 ? item.slides[slideIndex] || item.slides[0] : null;
  const isVideo = activeSlide
    ? activeSlide.isVideo && Boolean(activeSlide.videoUrl)
    : item.type === 'video' && Boolean(item.videoUrl);
  const activeMediaUrl = activeSlide
    ? isVideo
      ? activeSlide.videoUrl!
      : activeSlide.displayUrl
    : isVideo
      ? item.videoUrl!
      : item.displayUrl;

  const directFileName = `${profile.username}_${item.shortcode}${hasSlides ? `_slide_${slideIndex + 1}` : ''}.${isVideo ? 'mp4' : 'jpg'}`;

  const handleDownload = async () => {
    if (!hasSlides || scope === 'slide') {
      // Trigger direct single-file download immediately
      const a = document.createElement('a');
      a.href = proxyDownloadUrl(activeMediaUrl, directFileName);
      a.download = directFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    await onStartJob([item], {
      quality,
      organizeFolders: false,
      includeCaptions: true,
      includeMetadata: true,
      includeCsv: false,
      metadataOnly: false,
      zipName: `${profile.username}_${item.shortcode}`,
    });
  };

  const isBusy = activeJob?.status === 'processing' || activeJob?.status === 'queued';

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <div className="surface-card overflow-hidden rounded-2xl">
        {/* Owner Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-3">
            {profile.profilePicUrl ? (
              <img
                src={proxyMediaUrl(profile.profilePicUrl)}
                alt={profile.username}
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-full object-cover border border-[var(--border-hairline)]"
              />
            ) : (
              <div className="accent-soft-bg accent-text flex h-11 w-11 items-center justify-center rounded-full font-display font-bold uppercase">
                {profile.username.slice(0, 2)}
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                  {profile.fullName || profile.username}
                </span>
                {profile.isVerified && (
                  <CheckCircle2 className="h-4 w-4 accent-text" aria-label="Verified" />
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                @{profile.username} ·{' '}
                {hasSlides ? `Carousel (${item.slides.length} slides)` : item.isReel ? 'Reel' : item.type === 'video' ? 'Video' : 'Photo'}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() => onBrowseAllPosts(profile.username)}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <span>Browse all posts by @{profile.username}</span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Media Stage */}
        <div className="relative flex min-h-[360px] items-center justify-center bg-black">
          {isVideo ? (
            <video
              key={activeMediaUrl}
              src={proxyMediaUrl(activeMediaUrl)}
              poster={proxyMediaUrl(activeSlide?.displayUrl || item.displayUrl)}
              controls
              playsInline
              className="max-h-[540px] w-full object-contain"
            />
          ) : (
            <img
              src={proxyMediaUrl(activeMediaUrl)}
              alt={item.caption || item.shortcode}
              referrerPolicy="no-referrer"
              className="max-h-[540px] w-full object-contain"
            />
          )}

          {hasSlides && (
            <>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                disabled={slideIndex === 0}
                aria-label="Previous slide"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.min(item.slides.length - 1, i + 1))}
                disabled={slideIndex >= item.slides.length - 1}
                aria-label="Next slide"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <span className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2.5 py-1 font-mono text-xs text-white tabular-nums">
                {slideIndex + 1} / {item.slides.length}
              </span>
            </>
          )}
        </div>

        {/* Carousel Thumbnails */}
        {hasSlides && (
          <div className="flex gap-2 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            {item.slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSlideIndex(idx)}
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                  idx === slideIndex ? 'border-[var(--accent)]' : 'border-transparent opacity-70 hover:opacity-100'
                }`}
              >
                <img
                  src={proxyMediaUrl(s.displayUrl)}
                  alt={`Slide ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Stats, Caption & Download Controls */}
        <div className="space-y-4 p-5">
          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
            <span className="inline-flex items-center gap-1.5">
              <Heart className="h-4 w-4" />
              {formatCount(item.likes)} likes
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MessageCircle className="h-4 w-4" />
              {formatCount(item.comments)} comments
            </span>
            {item.views ? (
              <span className="inline-flex items-center gap-1.5">
                <Eye className="h-4 w-4" />
                {formatCount(item.views)} views
              </span>
            ) : null}
          </div>

          {item.caption && (
            <div>
              <p
                className={`whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)] ${
                  captionExpanded ? '' : 'line-clamp-3'
                }`}
              >
                {item.caption}
              </p>
              {item.caption.length > 160 && (
                <button
                  type="button"
                  onClick={() => setCaptionExpanded((v) => !v)}
                  className="mt-1 text-xs font-semibold accent-text"
                >
                  {captionExpanded ? 'Show less' : 'Read full caption'}
                </button>
              )}
            </div>
          )}

          <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
            <div className="flex flex-wrap items-center gap-2">
              {hasSlides && (
                <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                  <button
                    type="button"
                    onClick={() => setScope('all')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      scope === 'all' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    All {item.slides.length} slides (ZIP)
                  </button>
                  <button
                    type="button"
                    onClick={() => setScope('slide')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      scope === 'slide' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Slide {slideIndex + 1} only
                  </button>
                </div>
              )}

              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                <button
                  type="button"
                  onClick={() => setQuality('original')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    quality === 'original' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Original Quality
                </button>
                <button
                  type="button"
                  onClick={() => setQuality('hd')}
                  className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                    quality === 'hd' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  HD
                </button>
              </div>
            </div>

            <button
              type="button"
              onClick={handleDownload}
              disabled={isBusy}
              className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-60"
            >
              {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
              <span>
                {hasSlides && scope === 'all'
                  ? `Download All ${item.slides.length} Slides (.zip)`
                  : `Download ${isVideo ? 'Video (MP4)' : 'Photo (JPG)'}`}
              </span>
            </button>
          </div>
        </div>
      </div>
    </section>
  );
}
