import { Bookmark, Clock, Cloud, Cpu, Database, Download, FolderOpen, HardDrive, Pin, Puzzle, Trash2 } from 'lucide-react';
import { formatRelativeTime, proxyMediaUrl } from '../lib/format';
import type {
  ExportDestination,
  HistoryEntry,
  PlatformType,
  SavedCreator,
  StudioView,
  SystemStatusResponse,
} from '../types/instagram';

interface StudioSidebarProps {
  open: boolean;
  bookmarks: SavedCreator[];
  history: HistoryEntry[];
  downloadedCount: number;
  systemStatus: SystemStatusResponse | null;
  folderName: string | null;
  defaultDestination?: ExportDestination;
  onQuickLoad: (query: string, platform: PlatformType, tab?: HistoryEntry['tab']) => void;
  onRemoveBookmark: (creator: SavedCreator) => void;
  onDeleteHistory: (id: string) => void;
  onPickFolder: () => void;
  onOpenView: (view: StudioView) => void;
}

export function StudioSidebar({
  open,
  bookmarks,
  history,
  downloadedCount,
  systemStatus,
  folderName,
  defaultDestination = 'zip',
  onQuickLoad,
  onRemoveBookmark,
  onDeleteHistory,
  onPickFolder,
  onOpenView,
}: StudioSidebarProps) {
  if (!open) return null;

  const activeTokens = systemStatus?.apify.activeTokens ?? 0;
  const totalTokens = systemStatus?.apify.totalTokens ?? 0;

  return (
    <aside className="w-full shrink-0 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] lg:w-[260px] lg:border-b-0 lg:border-r">
      <div className="flex h-full flex-col justify-between gap-6 p-4">
        <div className="space-y-6">
          {/* Batch Export Output */}
          <div className="space-y-1.5">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
              <span className="flex items-center gap-1.5">
                <FolderOpen className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                {defaultDestination === 'zip' ? 'Batch Export Output' : 'Save Folder'}
              </span>
            </div>
            <button
              type="button"
              onClick={defaultDestination === 'zip' ? () => onOpenView('settings') : onPickFolder}
              className="flex w-full items-center justify-between rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left text-xs transition hover:border-[var(--accent)]"
            >
              <span className="truncate font-medium text-[var(--text-primary)]">
                {defaultDestination === 'zip'
                  ? 'One Organized ZIP (Default)'
                  : folderName
                    ? folderName
                    : 'Browser Downloads (Default)'}
              </span>
              <HardDrive className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            </button>
            <p className="text-[10px] leading-snug text-[var(--text-muted)]">
              {defaultDestination === 'zip'
                ? 'Selected videos bundle into one .zip archive with organized folders ready to extract.'
                : folderName
                  ? 'Custom folder linked — files write directly inside it.'
                  : 'Auto-saves individual files to Downloads. Click above to link a subfolder.'}
            </p>
          </div>

          {/* Pinned Creators */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
              <span className="flex items-center gap-1.5">
                <Bookmark className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Saved Creators ({bookmarks.length})
              </span>
            </div>

            {bookmarks.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">
                Pin any loaded profile or channel for one-click access.
              </p>
            ) : (
              <div className="space-y-1">
                {bookmarks.slice(0, 8).map((b) => (
                  <div
                    key={b.id}
                    className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition hover:bg-[var(--bg-subtle)]"
                  >
                    <button
                      type="button"
                      onClick={() => onQuickLoad(b.query, b.platform)}
                      className="flex min-w-0 flex-1 items-center gap-2 text-left"
                    >
                      {b.avatarUrl ? (
                        <img
                          src={proxyMediaUrl(b.avatarUrl)}
                          alt={b.username}
                          referrerPolicy="no-referrer"
                          className="h-6 w-6 shrink-0 rounded-full object-cover"
                        />
                      ) : (
                        <span className="flex h-6 w-6 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-mono text-[10px] font-bold uppercase text-[var(--text-secondary)]">
                          {b.username.slice(0, 2)}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                          {b.fullName || b.username}
                        </p>
                        <p className="truncate text-[11px] text-[var(--text-muted)]">
                          {b.platform} · @{b.username}
                        </p>
                      </div>
                    </button>
                    <button
                      type="button"
                      onClick={() => onRemoveBookmark(b)}
                      aria-label={`Unpin ${b.username}`}
                      className="opacity-0 transition group-hover:opacity-100 text-[var(--text-muted)] hover:text-red-500"
                    >
                      <Pin className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Recent History */}
          <div className="space-y-2">
            <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
              <span className="flex items-center gap-1.5">
                <Clock className="h-3.5 w-3.5 text-[var(--text-muted)]" />
                Recent Lookups
              </span>
              {history.length > 0 && (
                <button
                  type="button"
                  onClick={() => onOpenView('history')}
                  className="text-[11px] font-medium accent-text hover:underline"
                >
                  View all
                </button>
              )}
            </div>

            {history.length === 0 ? (
              <p className="text-xs text-[var(--text-muted)]">No lookups yet this session.</p>
            ) : (
              <div className="space-y-1">
                {history.slice(0, 8).map((h) => (
                  <div
                    key={h.id}
                    className="group flex items-center justify-between gap-2 rounded-lg px-2 py-1.5 transition hover:bg-[var(--bg-subtle)]"
                  >
                    <button
                      type="button"
                      onClick={() => onQuickLoad(h.query, h.platform, h.tab)}
                      className="min-w-0 flex-1 text-left"
                    >
                      <p className="truncate text-xs font-medium text-[var(--text-primary)]">
                        {h.username ? `@${h.username}` : h.query}
                      </p>
                      <p className="truncate text-[11px] text-[var(--text-muted)] tabular-nums">
                        {h.platform} · {h.itemCount} items · {formatRelativeTime(h.lastFetchedAt)}
                      </p>
                    </button>
                    <button
                      type="button"
                      onClick={() => onDeleteHistory(h.id)}
                      aria-label="Remove history entry"
                      className="opacity-0 transition group-hover:opacity-100 text-[var(--text-muted)] hover:text-red-500"
                    >
                      <Trash2 className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>

        {/* Bottom Workspace Registry & Engine Summary */}
        <div className="space-y-1.5 border-t border-[var(--border-hairline)] pt-4 text-xs">
          <button
            type="button"
            onClick={() => onOpenView('vault')}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Cloud className="h-3.5 w-3.5 accent-text" />
              Cloud Vault
            </span>
            <span className="font-mono font-semibold accent-text">Open</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenView('history')}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Database className="h-3.5 w-3.5" />
              Archived Registry
            </span>
            <span className="font-mono font-semibold text-[var(--text-primary)] tabular-nums">
              {downloadedCount}
            </span>
          </button>

          <button
            type="button"
            onClick={() => onOpenView('settings')}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Cpu className="h-3.5 w-3.5" />
              Direct Engine
            </span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                systemStatus?.ytdlp?.available || systemStatus?.ffmpeg?.available
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {systemStatus?.ytdlp?.available ? 'yt-dlp ready' : 'Auto'}
            </span>
          </button>

          <a
            href="/api/v1/extension/download"
            download="mediabulkarchiver-extension.zip"
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <span className="flex items-center gap-1.5 text-[var(--text-secondary)]">
              <Puzzle className="h-3.5 w-3.5" />
              Browser Extension
            </span>
            <span className="inline-flex items-center gap-1 font-mono font-semibold accent-text">
              <Download className="h-3 w-3" />
              .zip
            </span>
          </a>

          <button
            type="button"
            onClick={() => onOpenView('settings')}
            className="flex w-full items-center justify-between rounded-lg px-2 py-1.5 text-left transition hover:bg-[var(--bg-subtle)]"
          >
            <span className="text-[var(--text-secondary)]">Apify Fallback</span>
            <span
              className={`font-mono font-semibold tabular-nums ${
                activeTokens > 0 ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'
              }`}
            >
              {totalTokens > 0 ? `${activeTokens}/${totalTokens}` : 'Optional'}
            </span>
          </button>
        </div>
      </div>
    </aside>
  );
}
