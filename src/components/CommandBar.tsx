import { Download, ListPlus, Loader2, Search, X } from 'lucide-react';
import { FormEvent, RefObject, useState } from 'react';
import { detectPlatformFromInput } from '../lib/format';
import type { PlatformType } from '../types/instagram';

interface CommandBarProps {
  platform: PlatformType;
  query: string;
  fetchLimit: number;
  loading: boolean;
  prefetchMedia: boolean;
  inputRef: RefObject<HTMLInputElement | null>;
  onPlatformChange: (p: PlatformType) => void;
  onQueryChange: (q: string) => void;
  onLimitChange: (n: number) => void;
  onTogglePrefetch: () => void;
  onSubmitSingle: () => void;
  onSubmitBatch: (lines: string[]) => void;
  onCancel: () => void;
}

const IG_LIMITS = [25, 50, 100, 250, 500, 1000];
const YT_TT_LIMITS = [15, 30, 50, 100, 250, 500];

export function CommandBar({
  platform,
  query,
  fetchLimit,
  loading,
  prefetchMedia,
  inputRef,
  onPlatformChange,
  onQueryChange,
  onLimitChange,
  onTogglePrefetch,
  onSubmitSingle,
  onSubmitBatch,
  onCancel,
}: CommandBarProps) {
  const [batchMode, setBatchMode] = useState(false);
  const [batchText, setBatchText] = useState('');

  const limitsList = platform === 'instagram' ? IG_LIMITS : YT_TT_LIMITS;

  const handleSingleChange = (val: string) => {
    onQueryChange(val);
    const detected = detectPlatformFromInput(val);
    if (detected && detected !== platform) {
      onPlatformChange(detected);
    }
  };

  const handleFormSubmit = (e: FormEvent) => {
    e.preventDefault();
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
            onClick={() => setBatchMode((v) => !v)}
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
        <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
          <textarea
            value={batchText}
            onChange={(e) => setBatchText(e.target.value)}
            rows={3}
            placeholder="Paste one URL or @username per line (mix Instagram, YouTube, and TikTok links freely)..."
            aria-label="Batch URLs or handles"
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 font-mono text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:border-[var(--accent)] focus:outline-none"
          />
          <button
            type="submit"
            disabled={!batchText.trim() || loading}
            className="accent-btn inline-flex items-center justify-center gap-2 whitespace-nowrap shrink-0 rounded-lg px-5 py-2.5 text-xs font-semibold disabled:opacity-50"
          >
            <ListPlus className="h-4 w-4" />
            <span>Enqueue Batch</span>
          </button>
        </div>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
          <div className="flex flex-1 items-center gap-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 focus-within:border-[var(--accent)]">
            <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
            <input
              ref={inputRef}
              type="text"
              value={query}
              onChange={(e) => handleSingleChange(e.target.value)}
              placeholder={
                platform === 'tiktok'
                  ? 'Paste TikTok URL, short link, @user, #hashtag, or search query (Press / to focus)'
                  : platform === 'youtube'
                    ? 'Paste YouTube video, Shorts, playlist, @channel URL, or search query'
                    : 'Paste Instagram @username, profile URL, post, reel, or story link'
              }
              aria-label="Target URL, handle, hashtag, or search query"
              className="w-full bg-transparent py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => onQueryChange('')}
                aria-label="Clear query"
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3.5 w-3.5" />
              </button>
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
