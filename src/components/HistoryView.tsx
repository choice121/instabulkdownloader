import { Bookmark, Clock, Database, Download, ExternalLink, Search, Trash2, Upload } from 'lucide-react';
import { useRef, useState } from 'react';
import { formatRelativeTime, proxyMediaUrl } from '../lib/format';
import type { DownloadedRecord, HistoryEntry, InspectTab, PlatformType, SavedCreator } from '../types/instagram';

interface HistoryViewProps {
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
  onLoadLookup: (query: string, platform: PlatformType, tab?: InspectTab) => void;
  onDeleteHistory: (id: string) => void;
  onToggleBookmark: (creator: SavedCreator) => void;
  onRemoveDownloaded: (key: string) => void;
  onClearDownloaded: () => void;
  onExportBackup: () => void;
  onImportBackup: (file: File) => void;
}

export function HistoryView({
  history,
  bookmarks,
  downloaded,
  onLoadLookup,
  onDeleteHistory,
  onToggleBookmark,
  onRemoveDownloaded,
  onClearDownloaded,
  onExportBackup,
  onImportBackup,
}: HistoryViewProps) {
  const [subTab, setSubTab] = useState<'history' | 'bookmarks' | 'archived'>('history');
  const [search, setSearch] = useState('');
  const [confirmClear, setConfirmClear] = useState(false);
  const fileInputRef = useRef<HTMLInputElement>(null);

  const q = search.trim().toLowerCase();

  const filteredHistory = history.filter(
    (h) => !q || h.query.toLowerCase().includes(q) || (h.username || '').toLowerCase().includes(q)
  );
  const filteredBookmarks = bookmarks.filter(
    (b) => !q || b.username.toLowerCase().includes(q) || b.fullName.toLowerCase().includes(q)
  );
  const filteredDownloaded = downloaded.filter(
    (d) =>
      !q ||
      d.title.toLowerCase().includes(q) ||
      d.owner.toLowerCase().includes(q) ||
      d.shortcode.toLowerCase().includes(q)
  );

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">
            History, Saved Creators &amp; Archived Registry
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Stored locally in your browser IndexedDB for instant repeat lookups and duplicate skipping.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <input
            ref={fileInputRef}
            type="file"
            accept="application/json,.json"
            className="hidden"
            onChange={(e) => {
              const file = e.target.files?.[0];
              if (file) onImportBackup(file);
              e.target.value = '';
            }}
          />
          <button
            type="button"
            onClick={() => fileInputRef.current?.click()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <Upload className="h-3.5 w-3.5" />
            Import Backup
          </button>
          <button
            type="button"
            onClick={onExportBackup}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <Download className="h-3.5 w-3.5" />
            Export JSON
          </button>
        </div>
      </div>

      {/* Sub-navigation + Search */}
      <div className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl p-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
          <button
            type="button"
            onClick={() => setSubTab('history')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === 'history'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Clock className="h-3.5 w-3.5" />
            Lookups ({history.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('bookmarks')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === 'bookmarks'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Bookmark className="h-3.5 w-3.5" />
            Saved Creators ({bookmarks.length})
          </button>
          <button
            type="button"
            onClick={() => setSubTab('archived')}
            className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 text-xs font-semibold ${
              subTab === 'archived'
                ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                : 'text-[var(--text-secondary)]'
            }`}
          >
            <Database className="h-3.5 w-3.5" />
            Archived Registry ({downloaded.length})
          </button>
        </div>

        <div className="flex min-w-[220px] flex-1 max-w-xs items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
          <Search className="h-3.5 w-3.5 text-[var(--text-muted)]" />
          <input
            type="text"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder="Filter entries…"
            className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
      </div>

      {subTab === 'history' && (
        <div className="surface-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
          {filteredHistory.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-muted)]">No matching lookups recorded.</div>
          ) : (
            filteredHistory.map((h) => (
              <div key={h.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <button
                  type="button"
                  onClick={() => onLoadLookup(h.query, h.platform, h.tab)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {h.avatarUrl ? (
                    <img
                      src={proxyMediaUrl(h.avatarUrl)}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-mono text-[10px] font-bold uppercase text-[var(--text-muted)]">
                      {h.platform.slice(0, 2)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]">
                      {h.username ? `@${h.username}` : h.query}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-muted)] tabular-nums">
                      {h.platform} · {h.tab} · {h.itemCount} items · {formatRelativeTime(h.lastFetchedAt)}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onDeleteHistory(h.id)}
                  aria-label="Delete lookup entry"
                  className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-red-500"
                >
                  <Trash2 className="h-3.5 w-3.5" />
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'bookmarks' && (
        <div className="surface-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
          {filteredBookmarks.length === 0 ? (
            <div className="p-6 text-center text-xs text-[var(--text-muted)]">No pinned creators yet.</div>
          ) : (
            filteredBookmarks.map((b) => (
              <div key={b.id} className="flex items-center justify-between gap-3 px-4 py-3 text-xs">
                <button
                  type="button"
                  onClick={() => onLoadLookup(b.query, b.platform)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {b.avatarUrl ? (
                    <img
                      src={proxyMediaUrl(b.avatarUrl)}
                      alt=""
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 shrink-0 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-mono text-[10px] font-bold uppercase">
                      {b.username.slice(0, 2)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text-primary)] hover:text-[var(--accent)]">
                      {b.fullName || `@${b.username}`}
                    </p>
                    <p className="truncate text-[11px] text-[var(--text-muted)]">
                      {b.platform} · @{b.username}
                    </p>
                  </div>
                </button>
                <button
                  type="button"
                  onClick={() => onToggleBookmark(b)}
                  className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-red-500"
                >
                  Unpin
                </button>
              </div>
            ))
          )}
        </div>
      )}

      {subTab === 'archived' && (
        <div className="space-y-3">
          {downloaded.length > 0 && (
            <div className="flex justify-end">
              {confirmClear ? (
                <div className="flex items-center gap-2 text-xs">
                  <span className="text-[var(--text-secondary)]">Clear all {downloaded.length} archived records?</span>
                  <button
                    type="button"
                    onClick={() => {
                      onClearDownloaded();
                      setConfirmClear(false);
                    }}
                    className="rounded-lg bg-red-600 px-2.5 py-1 font-semibold text-white hover:bg-red-700"
                  >
                    Confirm Clear
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmClear(false)}
                    className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[var(--text-secondary)]"
                  >
                    Cancel
                  </button>
                </div>
              ) : (
                <button
                  type="button"
                  onClick={() => setConfirmClear(true)}
                  className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-red-600 hover:bg-red-50 dark:text-red-400 dark:hover:bg-red-950/30"
                >
                  Clear Archived Registry
                </button>
              )}
            </div>
          )}

          <div className="surface-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
            {filteredDownloaded.length === 0 ? (
              <div className="p-6 text-center text-xs text-[var(--text-muted)]">
                No downloaded items recorded yet.
              </div>
            ) : (
              filteredDownloaded.slice(0, 200).map((d) => (
                <div key={d.key} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                  <div className="min-w-0">
                    <p className="truncate font-medium text-[var(--text-primary)]">{d.title || d.shortcode}</p>
                    <p className="truncate font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                      {d.platform} · @{d.owner} · {d.destination} · {formatRelativeTime(d.downloadedAt)}
                    </p>
                  </div>
                  <div className="flex shrink-0 items-center gap-1">
                    {d.url && (
                      <a
                        href={d.url}
                        target="_blank"
                        rel="noreferrer"
                        aria-label="Open original post"
                        className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => onRemoveDownloaded(d.key)}
                      aria-label="Forget archived record so it can be re-downloaded"
                      title="Remove from archive registry"
                      className="rounded p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-red-500"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                    </button>
                  </div>
                </div>
              ))
            )}
          </div>
        </div>
      )}
    </div>
  );
}
