import { CheckCheck, Cloud, Download, Loader2, Type, X } from 'lucide-react';
import type { ExportDestination } from '../types/instagram';

interface BatchDockProps {
  selectedCount: number;
  totalSlides: number;
  undownloadedSelectedCount: number;
  destination: ExportDestination;
  busy?: boolean;
  onQuickExport: () => void;
  onSaveToCloud?: () => void;
  onMarkLegacyUsed?: () => void;
  onOpenDrawer: () => void;
  onSkipArchived: () => void;
  onClear: () => void;
}

export function BatchDock({
  selectedCount,
  totalSlides,
  undownloadedSelectedCount,
  destination,
  busy = false,
  onQuickExport,
  onSaveToCloud,
  onMarkLegacyUsed,
  onOpenDrawer,
  onSkipArchived,
  onClear,
}: BatchDockProps) {
  if (selectedCount === 0) return null;

  return (
    <div className="fixed inset-x-0 bottom-3 z-30 mx-auto max-w-4xl px-3 sm:px-6">
      <div className="surface-card flex flex-wrap items-center justify-between gap-2 rounded-xl border-[var(--accent)]/40 px-3.5 py-2.5 shadow-xl">
        <div className="flex items-center gap-3 text-xs">
          <span className="font-display font-bold text-[var(--text-primary)] tabular-nums">
            {selectedCount} {selectedCount === 1 ? 'item' : 'items'} selected
          </span>
          {totalSlides > selectedCount && (
            <span className="hidden text-[var(--text-muted)] tabular-nums sm:inline">
              {totalSlides} total files
            </span>
          )}
          {undownloadedSelectedCount < selectedCount && (
            <button
              type="button"
              onClick={onSkipArchived}
              className="text-[11px] font-medium accent-text hover:underline"
            >
              Keep {undownloadedSelectedCount} new only
            </button>
          )}
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={onClear}
            aria-label="Clear selection"
            className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
          >
            <X className="h-3.5 w-3.5" />
            <span className="hidden sm:inline">Clear</span>
          </button>

          {onMarkLegacyUsed && (
            <button
              type="button"
              disabled={busy}
              onClick={onMarkLegacyUsed}
              title="Mark selected posts as already used so Select 15 Oldest New skips them"
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:border-emerald-500/40 hover:text-emerald-600 dark:hover:text-emerald-400 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <CheckCheck className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Mark Used</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenDrawer}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] whitespace-nowrap shrink-0"
          >
            <Type className="h-3.5 w-3.5" />
            <span>Edit Text</span>
          </button>

          {onSaveToCloud && (
            <button
              type="button"
              disabled={busy}
              onClick={onSaveToCloud}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--accent)]/50 bg-[var(--accent-light)] px-3 py-1.5 text-xs font-semibold accent-text hover:opacity-90 disabled:opacity-60 whitespace-nowrap shrink-0"
            >
              <Cloud className="h-3.5 w-3.5" />
              <span className="hidden sm:inline">Save to Cloud</span>
              <span className="sm:hidden">Cloud</span>
            </button>
          )}

          <button
            type="button"
            disabled={busy}
            onClick={onQuickExport}
            className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-4 py-1.5 text-xs font-semibold disabled:opacity-60 whitespace-nowrap shrink-0"
          >
            {busy ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Download className="h-3.5 w-3.5" />}
            <span>
              {busy
                ? 'Starting…'
                : destination === 'folder'
                  ? 'Auto-Save'
                  : destination === 'metadata'
                    ? 'Export CSV/JSON'
                    : 'Auto-Save ZIP'}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
