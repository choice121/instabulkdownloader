import { Check, CheckSquare, Copy, Download, ExternalLink, Image as ImageIcon, Square } from 'lucide-react';
import { formatCount, proxyMediaUrl } from '../lib/format';
import type { DownloadedRecord, InstagramMediaItem } from '../types/instagram';

interface MediaTableProps {
  items: InstagramMediaItem[];
  selectedIds: Set<string>;
  slideSelections: Record<string, number[]>;
  downloadedMap: Map<string, DownloadedRecord>;
  onToggleSelect: (id: string, shiftKey: boolean) => void;
  onInspect: (item: InstagramMediaItem) => void;
  onQuickDownload: (item: InstagramMediaItem) => void;
  onCopyUrl: (url: string) => void;
}

export function MediaTable({
  items,
  selectedIds,
  slideSelections,
  downloadedMap,
  onToggleSelect,
  onInspect,
  onQuickDownload,
  onCopyUrl,
}: MediaTableProps) {
  if (items.length === 0) return null;

  return (
    <div className="surface-card overflow-hidden rounded-xl">
      <div className="overflow-x-auto">
        <table className="w-full border-collapse text-left text-xs">
          <thead>
            <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              <th className="w-10 px-3 py-2.5" />
              <th className="px-3 py-2.5">Media</th>
              <th className="px-3 py-2.5">Type</th>
              <th className="px-3 py-2.5">Date</th>
              <th className="px-3 py-2.5 text-right">Views</th>
              <th className="px-3 py-2.5 text-right">Likes</th>
              <th className="px-3 py-2.5 text-right">Comments</th>
              <th className="px-3 py-2.5 text-right">Slides</th>
              <th className="px-3 py-2.5">Status</th>
              <th className="px-3 py-2.5 text-right">Actions</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-[var(--border-hairline)]">
            {items.map((item) => {
              const isSelected = selectedIds.has(item.id);
              const key = `${item.platform || 'instagram'}:${item.id}`;
              const archived = downloadedMap.get(key);
              const totalSlides = item.slides.length || 1;
              const customSlides = slideSelections[item.id];
              const activeSlides =
                item.slides.length > 1 && Array.isArray(customSlides) && customSlides.length > 0
                  ? `${customSlides.length}/${totalSlides}`
                  : String(totalSlides);

              const label =
                item.title ||
                item.caption?.split('\n')[0]?.trim() ||
                item.musicTitle ||
                item.shortcode;

              return (
                <tr
                  key={item.id}
                  className={`h-11 transition-colors ${
                    isSelected ? 'accent-soft-bg' : 'hover:bg-[var(--bg-subtle)]/70'
                  }`}
                >
                  <td className="px-3 py-1.5">
                    <button
                      type="button"
                      onClick={(e) => onToggleSelect(item.id, e.shiftKey)}
                      aria-label={isSelected ? 'Deselect row' : 'Select row'}
                      className={`flex h-5 w-5 items-center justify-center rounded ${
                        isSelected ? 'accent-text' : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
                      }`}
                    >
                      {isSelected ? <CheckSquare className="h-4 w-4" /> : <Square className="h-4 w-4" />}
                    </button>
                  </td>

                  <td className="max-w-[320px] px-3 py-1.5">
                    <button
                      type="button"
                      onClick={() => onInspect(item)}
                      className="flex min-w-0 items-center gap-2.5 text-left"
                    >
                      {item.displayUrl ? (
                        <img
                          src={proxyMediaUrl(item.displayUrl)}
                          alt=""
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          className="h-8 w-8 shrink-0 rounded object-cover bg-[var(--bg-subtle)]"
                        />
                      ) : (
                        <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded bg-[var(--bg-subtle)] text-[var(--text-muted)]">
                          <ImageIcon className="h-3.5 w-3.5" />
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate font-medium text-[var(--text-primary)] hover:text-[var(--accent)]">
                          {label}
                        </p>
                        <p className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                          @{item.ownerUsername || item.channelName || item.platform || 'media'} · {item.shortcode}
                        </p>
                      </div>
                    </button>
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-[var(--text-secondary)]">
                    {item.platform || 'ig'} · {item.source}
                    {item.duration ? ` · ${item.duration}` : ''}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    {item.timestamp ? item.timestamp.slice(0, 10) : '—'}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                    {typeof item.views === 'number' ? formatCount(item.views) : '—'}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                    {item.likes !== null ? formatCount(item.likes) : 'Hidden'}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                    {formatCount(item.comments)}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 text-right font-mono text-[var(--text-secondary)] tabular-nums">
                    {activeSlides}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5">
                    {archived ? (
                      <span className="inline-flex items-center gap-1 font-medium text-emerald-600 dark:text-emerald-400">
                        <Check className="h-3 w-3" />
                        Archived
                      </span>
                    ) : (
                      <span className="text-[var(--text-muted)]">New</span>
                    )}
                  </td>

                  <td className="whitespace-nowrap px-3 py-1.5 text-right">
                    <div className="inline-flex items-center justify-end gap-1">
                      <button
                        type="button"
                        onClick={() => onQuickDownload(item)}
                        title="Quick download"
                        className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--accent)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onCopyUrl(item.url)}
                        title="Copy URL"
                        className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                      >
                        <Copy className="h-3.5 w-3.5" />
                      </button>
                      {item.url && (
                        <a
                          href={item.url}
                          target="_blank"
                          rel="noreferrer"
                          title="Open source URL"
                          className="rounded p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}
