import { Clock, CornerDownLeft, Download, Link2, ListPlus, Loader2, Search, X } from 'lucide-react';
import { FormEvent, KeyboardEvent, RefObject, useEffect, useMemo, useRef, useState } from 'react';
import { detectPlatformFromInput, formatRelativeTime } from '../lib/format';
import type { PlatformType, RecentPastedLink } from '../types/instagram';

interface CommandBarProps {
  platform: PlatformType;
  query: string;
  fetchLimit: number;
  loading: boolean;
  prefetchMedia: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  recentPastedLinks: RecentPastedLink[];
  onPlatformChange: (p: PlatformType) => void;
  onQueryChange: (q: string) => void;
  onLimitChange: (n: number) => void;
  onTogglePrefetch: () => void;
  onSubmitSingle: () => void;
  onSubmitBatch: (lines: string[]) => void;
  onCancel: () => void;
  onPastedTextDetected: (text: string) => void;
  onSelectRecentLink: (link: RecentPastedLink) => void;
  onRemoveRecentLink: (url: string) => void;
  onClearRecentLinks: () => void;
}

const IG_LIMITS = [25, 50, 100, 250, 500, 1000];
const YT_TT_LIMITS = [15, 30, 50, 100, 250, 500];

const PLATFORM_TAG: Record<PlatformType, string> = {
  instagram: 'IG',
  youtube: 'YT',
  tiktok: 'TT',
};

export function CommandBar({
  platform,
  query,
  fetchLimit,
  loading,
  prefetchMedia,
  inputRef,
  recentPastedLinks,
  onPlatformChange,
  onQueryChange,
  onLimitChange,
  onTogglePrefetch,
  onSubmitSingle,
  onSubmitBatch,
  onCancel,
  onPastedTextDetected,
  onSelectRecentLink,
  onRemoveRecentLink,
  onClearRecentLinks,
}: CommandBarProps) {
  const [batchMode, setBatchMode] = useState(false);
  const [batchText, setBatchText] = useState('');
  const [suggestionsOpen, setSuggestionsOpen] = useState(false);
  const [forceShowAll, setForceShowAll] = useState(false);
  const [activeIndex, setActiveIndex] = useState(-1);
  const dropdownWrapperRef = useRef<HTMLDivElement | null>(null);

  const limitsList = platform === 'instagram' ? IG_LIMITS : YT_TT_LIMITS;

  useEffect(() => {
    const onDocMouseDown = (e: MouseEvent) => {
      if (
        dropdownWrapperRef.current &&
        !dropdownWrapperRef.current.contains(e.target as Node)
      ) {
        setSuggestionsOpen(false);
        setForceShowAll(false);
        setActiveIndex(-1);
      }
    };
    document.addEventListener('mousedown', onDocMouseDown);
    return () => document.removeEventListener('mousedown', onDocMouseDown);
  }, []);

  const matchingSuggestions = useMemo(() => {
    if (recentPastedLinks.length === 0) return [];
    const needle = query.trim().toLowerCase();
    if (!needle || forceShowAll) {
      return recentPastedLinks.slice(0, 10);
    }
    const filtered = recentPastedLinks.filter(
      (item) =>
        item.url.toLowerCase().includes(needle) ||
        item.label.toLowerCase().includes(needle) ||
        item.platform.toLowerCase().includes(needle)
    );
    if (
      filtered.length === 1 &&
      filtered[0].url.toLowerCase() === needle
    ) {
      return [];
    }
    return filtered.slice(0, 10);
  }, [forceShowAll, query, recentPastedLinks]);

  const showDropdown = suggestionsOpen && matchingSuggestions.length > 0;

  const handleSingleChange = (val: string) => {
    setForceShowAll(false);
    setActiveIndex(-1);
    onQueryChange(val);
    const detected = detectPlatformFromInput(val);
    if (detected && detected !== platform) {
      onPlatformChange(detected);
    }
    if (recentPastedLinks.length > 0) {
      setSuggestionsOpen(true);
    }
  };

  const handleSelectSuggestion = (link: RecentPastedLink) => {
    setSuggestionsOpen(false);
    setForceShowAll(false);
    setActiveIndex(-1);
    onSelectRecentLink(link);
  };

  const handleInputKeyDown = (e: KeyboardEvent<HTMLInputElement>) => {
    if (!showDropdown) {
      if (e.key === 'ArrowDown' && recentPastedLinks.length > 0) {
        e.preventDefault();
        setForceShowAll(true);
        setSuggestionsOpen(true);
        setActiveIndex(0);
      }
      return;
    }

    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActiveIndex((prev) => (prev + 1) % matchingSuggestions.length);
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActiveIndex((prev) =>
        prev <= 0 ? matchingSuggestions.length - 1 : prev - 1
      );
    } else if (e.key === 'Enter' && activeIndex >= 0 && matchingSuggestions[activeIndex]) {
      e.preventDefault();
      handleSelectSuggestion(matchingSuggestions[activeIndex]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      setSuggestionsOpen(false);
      setForceShowAll(false);
      setActiveIndex(-1);
    }
  };

  const handleAppendBatchSuggestion = (url: string) => {
    const existingLines = batchText
      .split(/\r?\n/)
      .map((l) => l.trim())
      .filter(Boolean);
    if (existingLines.includes(url)) return;
    setBatchText(existingLines.length > 0 ? `${existingLines.join('\n')}\n${url}` : url);
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSuggestionsOpen(false);
    setForceShowAll(false);
    setActiveIndex(-1);
    if (batchMode) {
      const lines = batchText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length === 0) return;
      onSubmitBatch(lines);
    } else {
      onSubmitSingle();
    }
  };

  return (
    <form
      onSubmit={handleFormSubmit}
      className="surface-card space-y-2.5 rounded-xl p-3"
    >
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
          {(
            [
              { id: 'instagram', label: 'Instagram' },
              { id: 'youtube', label: 'YouTube' },
              { id: 'tiktok', label: 'TikTok' },
            ] as const
          ).map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => onPlatformChange(p.id)}
              className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                platform === p.id
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
              }`}
            >
              {p.label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={onTogglePrefetch}
            title="Metadata-First saves 80-90% bandwidth by skipping video downloads until you choose what to export."
            className={`whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              prefetchMedia
                ? 'border-[var(--accent)] accent-soft-bg accent-text'
                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            {prefetchMedia ? 'Mode: Full Prefetch' : 'Mode: Metadata-First'}
          </button>

          <button
            type="button"
            onClick={() => {
              setBatchMode((v) => !v);
              setSuggestionsOpen(false);
            }}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              batchMode
                ? 'border-[var(--accent)] accent-soft-bg accent-text'
                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <ListPlus className="h-3.5 w-3.5" />
            <span>{batchMode ? 'Single Input' : 'Batch URLs'}</span>
          </button>

          <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
            <span className="whitespace-nowrap">Max</span>
            <select
              value={fetchLimit}
              onChange={(e) => onLimitChange(Number(e.target.value))}
              aria-label="Maximum items to fetch"
              className="bg-transparent font-mono font-semibold text-[var(--text-primary)] focus:outline-none"
            >
              {limitsList.map((n) => (
                <option key={n} value={n} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                  {n}
                </option>
              ))}
            </select>
          </label>
        </div>
      </div>

      {batchMode ? (
        <div className="space-y-2">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
            <textarea
              value={batchText}
              onChange={(e) => setBatchText(e.target.value)}
              onPaste={(e) => {
                const text = e.clipboardData.getData('text');
                if (text) onPastedTextDetected(text);
              }}
              rows={3}
              placeholder="Paste one URL or @username per line (mix Instagram, YouTube, and TikTok links freely)..."
              aria-label="Batch URLs or handles"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
            />
            {loading ? (
              <button
                type="button"
                onClick={onCancel}
                className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
              >
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Abort Run</span>
              </button>
            ) : (
              <button
                type="submit"
                disabled={!batchText.trim()}
                className="accent-btn inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
              >
                <ListPlus className="h-4 w-4" />
                <span>Enqueue Batch</span>
              </button>
            )}
          </div>

          {recentPastedLinks.length > 0 && (
            <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
              <span className="inline-flex items-center gap-1 font-medium text-[var(--text-muted)]">
                <Clock className="h-3 w-3" />
                Recently pasted:
              </span>
              {recentPastedLinks.slice(0, 6).map((link) => (
                <button
                  key={link.url}
                  type="button"
                  onClick={() => handleAppendBatchSuggestion(link.url)}
                  title={`Add ${link.url}`}
                  className="inline-flex max-w-[220px] items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1 text-left text-[var(--text-primary)] transition hover:border-[var(--accent)]"
                >
                  <span className="font-mono text-[10px] font-bold text-[var(--accent)]">
                    +{PLATFORM_TAG[link.platform]}
                  </span>
                  <span className="truncate">{link.label}</span>
                </button>
              ))}
            </div>
          )}
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div ref={dropdownWrapperRef} className="relative flex-1">
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 focus-within:border-[var(--accent)]">
              <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                ref={inputRef}
                type="text"
                value={query}
                onChange={(e) => handleSingleChange(e.target.value)}
                onFocus={() => {
                  if (recentPastedLinks.length > 0 && !query.trim()) {
                    setSuggestionsOpen(true);
                  }
                }}
                onClick={() => {
                  if (recentPastedLinks.length > 0 && !query.trim()) {
                    setSuggestionsOpen(true);
                  }
                }}
                onKeyDown={handleInputKeyDown}
                onPaste={(e) => {
                  const text = e.clipboardData.getData('text');
                  if (text) onPastedTextDetected(text);
                  setSuggestionsOpen(false);
                  setForceShowAll(false);
                }}
                placeholder={
                  platform === 'tiktok'
                    ? 'Paste TikTok URL, short link, @user, #hashtag, or search query (Press / to focus)'
                    : platform === 'youtube'
                      ? 'Paste YouTube video, Shorts, playlist, @channel URL, or search query'
                      : 'Paste Instagram @username, profile URL, post, reel, or story link'
                }
                aria-label="Target URL, handle, hashtag, or search query"
                aria-expanded={showDropdown}
                aria-autocomplete="list"
                className="w-full bg-transparent py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />

              {recentPastedLinks.length > 0 && (
                <button
                  type="button"
                  onClick={() => {
                    setForceShowAll((prev) => {
                      const nextOpen = !(suggestionsOpen && prev);
                      setSuggestionsOpen(nextOpen);
                      setActiveIndex(-1);
                      return nextOpen;
                    });
                    inputRef.current?.focus();
                  }}
                  title={`Show recently pasted links (${recentPastedLinks.length})`}
                  aria-label="Show recently pasted links"
                  className={`inline-flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[11px] font-medium transition ${
                    showDropdown
                      ? 'accent-soft-bg accent-text'
                      : 'text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  <Clock className="h-3.5 w-3.5" />
                  <span className="hidden font-mono tabular-nums sm:inline">
                    {recentPastedLinks.length}
                  </span>
                </button>
              )}

              {query && (
                <button
                  type="button"
                  onClick={() => {
                    onQueryChange('');
                    if (recentPastedLinks.length > 0) {
                      setForceShowAll(true);
                      setSuggestionsOpen(true);
                      setActiveIndex(-1);
                    }
                    inputRef.current?.focus();
                  }}
                  aria-label="Clear query"
                  className="shrink-0 text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X className="h-3.5 w-3.5" />
                </button>
              )}
            </div>

            {showDropdown && (
              <div
                role="listbox"
                aria-label="Recently pasted social media links"
                className="surface-card absolute left-0 right-0 top-[calc(100%+6px)] z-50 overflow-hidden rounded-xl border border-[var(--border-hairline)] shadow-2xl"
              >
                <div className="flex items-center justify-between border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11px]">
                  <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
                    <Link2 className="h-3.5 w-3.5 accent-text" />
                    Recently Pasted Links ({matchingSuggestions.length})
                  </span>
                  <button
                    type="button"
                    onMouseDown={(e) => {
                      e.preventDefault();
                      onClearRecentLinks();
                      setSuggestionsOpen(false);
                    }}
                    className="font-medium text-[var(--text-muted)] hover:text-red-500"
                  >
                    Clear all
                  </button>
                </div>

                <ul className="max-h-72 divide-y divide-[var(--border-hairline)] overflow-y-auto">
                  {matchingSuggestions.map((link, idx) => {
                    const isHighlighted = idx === activeIndex;
                    return (
                      <li
                        key={link.url}
                        role="option"
                        aria-selected={isHighlighted}
                        className={`flex items-center justify-between gap-2 px-3 py-2 transition ${
                          isHighlighted
                            ? 'accent-soft-bg'
                            : 'hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            handleSelectSuggestion(link);
                          }}
                          className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
                        >
                          <span className="inline-flex h-6 w-7 shrink-0 items-center justify-center rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] font-mono text-[10px] font-bold text-[var(--accent)]">
                            {PLATFORM_TAG[link.platform]}
                          </span>
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-2">
                              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                                {link.label}
                              </p>
                              <span className="shrink-0 font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                                {formatRelativeTime(link.pastedAt)}
                              </span>
                            </div>
                            <p className="truncate font-mono text-[11px] text-[var(--text-muted)]">
                              {link.url}
                            </p>
                          </div>
                          <CornerDownLeft className="hidden h-3.5 w-3.5 shrink-0 text-[var(--text-muted)] sm:block" />
                        </button>

                        <button
                          type="button"
                          onMouseDown={(e) => {
                            e.preventDefault();
                            e.stopPropagation();
                            onRemoveRecentLink(link.url);
                          }}
                          aria-label={`Remove ${link.label}`}
                          className="shrink-0 rounded p-1 text-[var(--text-muted)] hover:bg-[var(--bg-surface)] hover:text-red-500"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                      </li>
                    );
                  })}
                </ul>
              </div>
            )}
          </div>

          {loading ? (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex items-center justify-center gap-1.5 whitespace-nowrap shrink-0 rounded-lg border border-red-300 bg-red-50 px-4 py-2.5 text-xs font-semibold text-red-700 transition hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
            >
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Abort Run</span>
            </button>
          ) : (
            <button
              type="submit"
              disabled={!query.trim()}
              className="accent-btn inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
            >
              <Download className="h-3.5 w-3.5" />
              <span>Fetch Metadata</span>
            </button>
          )}
        </div>
      )}
    </form>
  );
}
