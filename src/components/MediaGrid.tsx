import {
  Check,
  CheckSquare,
  Clock,
  Copy,
  Download,
  ExternalLink,
  Eye,
  Film,
  Heart,
  Image as ImageIcon,
  Layers,
  MessageCircle,
  Play,
  Square,
} from 'lucide-react';
import { useState } from 'react';
import { formatCount, formatRelativeTime, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { DownloadedRecord, InstagramMediaItem, RecentPastedLink } from '../types/instagram';

interface MediaGridProps {
  items: InstagramMediaItem[];
  loading: boolean;
  selectedIds: Set<string>;
  slideSelections: Record<string, number[]>;
  downloadedMap: Map<string, DownloadedRecord>;
  recentPastedLinks?: RecentPastedLink[];
  onToggleSelect: (id: string, shiftKey: boolean) => void;
  onInspect: (item: InstagramMediaItem) => void;
  onQuickDownload: (item: InstagramMediaItem) => void;
  onCopyUrl: (url: string) => void;
  onQuickSearch: (query: string, platform: InstagramMediaItem['platform']) => void;
  onSelectRecentLink?: (link: RecentPastedLink) => void;
}

function GridThumbnail({ item }: { item: InstagramMediaItem }) {
  const [failed, setFailed] = useState(false);
  const src = item.displayUrl ? proxyMediaUrl(item.displayUrl) : '';

  if (!src || failed) {
    return (
      <div className="flex h-full w-full flex-col items-center justify-center gap-1.5 bg-[var(--bg-subtle)] text-[var(--text-muted)]">
        {item.type === 'video' || item.type === 'short' ? (
          <Film className="h-7 w-7 opacity-60" />
        ) : (
          <ImageIcon className="h-7 w-7 opacity-60" />
        )}
        <span className="font-mono text-[10px] uppercase tracking-wider">{item.shortcode.slice(0, 12)}</span>
      </div>
    );
  }

  return (
    <img
      src={src}
      alt={item.title || item.caption?.slice(0, 60) || item.shortcode}
      loading="lazy"
      referrerPolicy="no-referrer"
      onError={() => setFailed(true)}
      className="h-full w-full object-cover transition-transform duration-300 group-hover:scale-[1.03]"
    />
  );
}

export function MediaGrid({
  items,
  loading,
  selectedIds,
  slideSelections,
  downloadedMap,
  recentPastedLinks = [],
  onToggleSelect,
  onInspect,
  onQuickDownload,
  onCopyUrl,
  onQuickSearch,
  onSelectRecentLink,
}: MediaGridProps) {
  if (loading && items.length === 0) {
    return (
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
        {Array.from({ length: 10 }).map((_, idx) => (
          <div key={idx} className="surface-card overflow-hidden rounded-xl">
            <div className="aspect-[4/5] animate-pulse bg-[var(--bg-subtle)]" />
            <div className="space-y-2 p-3">
              <div className="h-3 w-3/4 animate-pulse rounded bg-[var(--bg-subtle)]" />
              <div className="h-2.5 w-1/2 animate-pulse rounded bg-[var(--bg-subtle)]" />
            </div>
          </div>
        ))}
      </div>
    );
  }

  if (items.length === 0) {
    return (
      <div className="surface-card rounded-xl p-8 text-center sm:p-10">
        <p className="font-display text-base font-bold text-[var(--text-primary)]">
          Ready to inspect any creator, post, playlist, or hashtag
        </p>
        <p className="mx-auto mt-1.5 max-w-lg text-xs text-[var(--text-secondary)]">
          Paste a URL or @handle above in Metadata-First mode to preview thumbnails and metrics without wasting bandwidth on video files until you export.
        </p>

        {recentPastedLinks.length > 0 && onSelectRecentLink && (
          <div className="mx-auto mt-5 max-w-2xl space-y-2 text-left">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <Clock className="h-3.5 w-3.5 accent-text" />
              Recently Pasted Links
            </p>
            <div className="grid gap-2 sm:grid-cols-2">
              {recentPastedLinks.slice(0, 4).map((link) => (
                <button
                  key={link.url}
                  type="button"
                  onClick={() => onSelectRecentLink(link)}
                  className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left transition hover:border-[var(--accent)]"
                >
                  <div className="min-w-0">
                    <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                      {link.label}
                    </p>
                    <p className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                      {link.url}
                    </p>
                  </div>
                  <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                    {formatRelativeTime(link.pastedAt)}
                  </span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
          <button
            type="button"
            onClick={() => onQuickSearch('@natgeo', 'instagram')}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent)]"
          >
            Instagram: @natgeo
          </button>
          <button
            type="button"
            onClick={() => onQuickSearch('https://www.youtube.com/@mkbhd', 'youtube')}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent)]"
          >
            YouTube: @mkbhd
          </button>
          <button
            type="button"
            onClick={() => onQuickSearch('#photography', 'tiktok')}
            className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:border-[var(--accent)]"
          >
            TikTok: #photography
          </button>
        </div>

        <p className="mt-5 font-mono text-[11px] text-[var(--text-muted)]">
          Shortcuts: / focus search · Shift+Click range select · Ctrl/Cmd+A select visible · Esc clear
        </p>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5">
      {items.map((item) => {
        const isSelected = selectedIds.has(item.id);
        const key = `${item.platform || 'instagram'}:${item.id}`;
        const archived = downloadedMap.get(key);
        const slideCount = item.slides.length;
        const customSlides = slideSelections[item.id];
        const hasPartialSlides =
          slideCount > 1 && Array.isArray(customSlides) && customSlides.length > 0 && customSlides.length < slideCount;

        const isVideoLike = item.type === 'video' || item.type === 'short';
        const isCarousel = item.type === 'carousel' || slideCount > 1;
        const isWideThumb = item.platform === 'youtube' && item.source !== 'short';

        const displayTitle =
          item.title ||
          item.caption?.split('\n')[0]?.trim() ||
          item.musicTitle ||
          `@${item.ownerUsername || item.channelName || item.shortcode}`;

        return (
          <article
            key={item.id}
            className={`surface-card group relative flex flex-col overflow-hidden rounded-xl transition ${
              isSelected ? 'ring-2 ring-[var(--accent)] ring-offset-1 ring-offset-[var(--bg-canvas)]' : 'hover:border-[var(--text-muted)]'
            }`}
          >
            <div className={`relative w-full overflow-hidden bg-[var(--bg-subtle)] ${isWideThumb ? 'aspect-video' : 'aspect-[4/5]'}`}>
              <button
                type="button"
                onClick={() => onInspect(item)}
                className="block h-full w-full text-left focus:outline-none"
                aria-label={`Inspect ${displayTitle}`}
              >
                <GridThumbnail item={item} />
              </button>

              {/* Top-left selection toggle */}
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleSelect(item.id, e.shiftKey);
                }}
                aria-label={isSelected ? 'Deselect item' : 'Select item'}
                title="Click to select · Shift+Click for range"
                className={`absolute left-2 top-2 flex h-7 w-7 items-center justify-center rounded-md border transition ${
                  isSelected
                    ? 'border-[var(--accent)] bg-[var(--accent)] text-white shadow-sm'
                    : 'border-white/40 bg-black/60 text-white hover:bg-black/80'
                }`}
              >
                {isSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
              </button>

              {/* Top-right compact media indicator */}
              <div className="pointer-events-none absolute right-2 top-2 flex items-center gap-1">
                {archived && (
                  <span className="inline-flex items-center gap-1 rounded-md bg-emerald-600/90 px-1.5 py-0.5 font-mono text-[10px] font-semibold text-white">
                    <Check className="h-2.5 w-2.5" />
                    Saved
                  </span>
                )}
                {isCarousel ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums">
                    <Layers className="h-2.5 w-2.5" />
                    {hasPartialSlides ? `${customSlides.length}/${slideCount}` : slideCount}
                  </span>
                ) : isVideoLike ? (
                  <span className="inline-flex items-center gap-1 rounded-md bg-black/75 px-1.5 py-0.5 font-mono text-[10px] font-medium text-white tabular-nums">
                    <Play className="h-2.5 w-2.5" />
                    {item.duration || (item.source === 'short' ? 'SHORT' : item.isReel ? 'REEL' : 'VID')}
                  </span>
                ) : null}
              </div>

              {/* Hover action bar with dark gradient scrim */}
              <div className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between bg-gradient-to-t from-black/85 via-black/45 to-transparent px-2 pb-2 pt-6 opacity-0 transition-opacity group-hover:opacity-100">
                <span className="font-mono text-[10px] uppercase tracking-wider text-white/90">
                  {item.platform || 'ig'} · {item.source}
                </span>
                <div className="pointer-events-auto flex items-center gap-1">
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onQuickDownload(item);
                    }}
                    title="Quick download single item"
                    aria-label="Quick download"
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-black/70 text-white transition hover:bg-[var(--accent)]"
                  >
                    <Download className="h-3.5 w-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      onCopyUrl(item.url);
                    }}
                    title="Copy source URL"
                    aria-label="Copy source URL"
                    className="flex h-7 w-7 items-center justify-center rounded-md bg-black/70 text-white transition hover:bg-black"
                  >
                    <Copy className="h-3.5 w-3.5" />
                  </button>
                  {item.url && (
                    <a
                      href={item.url}
                      target="_blank"
                      rel="noreferrer"
                      onClick={(e) => e.stopPropagation()}
                      title="Open original link"
                      aria-label="Open original link"
                      className="flex h-7 w-7 items-center justify-center rounded-md bg-black/70 text-white transition hover:bg-black"
                    >
                      <ExternalLink className="h-3.5 w-3.5" />
                    </a>
                  )}
                </div>
              </div>
            </div>

            {/* Clean Typographic Metadata Footer (Zero Pills) */}
            <div className="flex flex-1 flex-col justify-between gap-1.5 p-2.5">
              <button
                type="button"
                onClick={() => onInspect(item)}
                className="line-clamp-2 text-left text-xs font-medium leading-snug text-[var(--text-primary)] hover:text-[var(--accent)]"
              >
                {displayTitle}
              </button>

              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[11px] text-[var(--text-muted)] tabular-nums">
                {typeof item.views === 'number' && item.views > 0 && (
                  <span className="inline-flex items-center gap-1">
                    <Eye className="h-3 w-3" />
                    {formatCount(item.views)}
                  </span>
                )}
                {item.likes !== null && (
                  <span className="inline-flex items-center gap-1">
                    <Heart className="h-3 w-3" />
                    {formatCount(item.likes)}
                  </span>
                )}
                <span className="inline-flex items-center gap-1">
                  <MessageCircle className="h-3 w-3" />
                  {formatCount(item.comments)}
                </span>
                <span className="ml-auto font-mono text-[10px]">
                  {item.timestamp ? item.timestamp.slice(0, 10) : ''}
                </span>
              </div>
            </div>
          </article>
        );
      })}
    </div>
  );
}

export { proxyDownloadUrl };
