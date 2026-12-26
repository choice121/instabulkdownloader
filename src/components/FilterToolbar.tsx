import { ArrowUpDown, Filter, LayoutGrid, Search, Table as TableIcon, X } from 'lucide-react';
import { useState } from 'react';
import type {
  DateRangePreset,
  DisplayMode,
  FilterState,
  InspectTab,
  PlatformType,
  SortField,
} from '../types/instagram';

interface FilterToolbarProps {
  platform: PlatformType;
  activeTab: InspectTab;
  tabCounts: Partial<Record<InspectTab, number>>;
  tabLoading: boolean;
  loading: boolean;
  filters: FilterState;
  displayMode: DisplayMode;
  totalVisible: number;
  selectedCount: number;
  onTabSwitch: (tab: InspectTab) => void;
  onFiltersChange: (next: FilterState) => void;
  onDisplayModeChange: (mode: DisplayMode) => void;
  onSelectVisible: () => void;
  onSelectUndownloaded: () => void;
  onSelectNextBatch: (count: number) => void;
  onClearSelection: () => void;
}

export function FilterToolbar({
  platform,
  activeTab,
  tabCounts,
  tabLoading,
  loading,
  filters,
  displayMode,
  totalVisible,
  selectedCount,
  onTabSwitch,
  onFiltersChange,
  onDisplayModeChange,
  onSelectVisible,
  onSelectUndownloaded,
  onSelectNextBatch,
  onClearSelection,
}: FilterToolbarProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const tabs: Array<{ id: InspectTab; label: string }> =
    platform === 'youtube'
      ? [
          { id: 'videos', label: 'Videos' },
          { id: 'shorts', label: 'Shorts' },
          { id: 'playlists', label: 'Playlists' },
        ]
      : platform === 'tiktok'
        ? [
            { id: 'tiktoks', label: 'Videos' },
            { id: 'reposts', label: 'Reposts' },
          ]
        : [
            { id: 'posts', label: 'Posts' },
            { id: 'reels', label: 'Reels' },
            { id: 'stories', label: 'Stories' },
            { id: 'highlights', label: 'Highlights' },
          ];

  const typeOptions: Array<{ id: FilterState['typeFilter']; label: string }> =
    platform === 'youtube'
      ? [
          { id: 'all', label: 'All' },
          { id: 'video', label: 'Videos' },
          { id: 'short', label: 'Shorts' },
        ]
      : platform === 'tiktok'
        ? [
            { id: 'all', label: 'All' },
            { id: 'video', label: 'Videos' },
            { id: 'carousel', label: 'Slideshows' },
          ]
        : [
            { id: 'all', label: 'All' },
            { id: 'photo', label: 'Photos' },
            { id: 'video', label: 'Videos' },
            { id: 'carousel', label: 'Carousels' },
          ];

  const hasActiveAdvanced =
    filters.dateRange !== 'all' ||
    filters.minViews > 0 ||
    filters.minLikes > 0 ||
    filters.hideDownloaded ||
    Boolean(filters.search);

  return (
    <div className="surface-card space-y-3 rounded-xl p-3">
      {/* Row 1: Source Tabs + Display Mode + Selection Actions */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
          {tabs.map((tab) => {
            const cached = tabCounts[tab.id];
            return (
              <button
                key={tab.id}
                type="button"
                disabled={tabLoading || loading}
                onClick={() => onTabSwitch(tab.id)}
                className={`whitespace-nowrap shrink-0 rounded-md px-3 py-1.5 text-xs font-semibold transition ${
                  activeTab === tab.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {tab.label}
                {typeof cached === 'number' && cached > 0 ? (
                  <span className="ml-1.5 font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                    {cached}
                  </span>
                ) : null}
              </button>
            );
          })}
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
            {typeOptions.map((opt) => (
              <button
                key={opt.id}
                type="button"
                onClick={() => onFiltersChange({ ...filters, typeFilter: opt.id })}
                className={`whitespace-nowrap shrink-0 rounded-md px-2.5 py-1 text-xs font-medium transition ${
                  filters.typeFilter === opt.id
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5">
            <button
              type="button"
              onClick={() => onDisplayModeChange('grid')}
              aria-label="Grid view"
              title="Grid view"
              className={`rounded-md p-1.5 transition ${
                displayMode === 'grid'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <LayoutGrid className="h-3.5 w-3.5" />
            </button>
            <button
              type="button"
              onClick={() => onDisplayModeChange('table')}
              aria-label="Table view"
              title="Compact table view"
              className={`rounded-md p-1.5 transition ${
                displayMode === 'table'
                  ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                  : 'text-[var(--text-muted)] hover:text-[var(--text-primary)]'
              }`}
            >
              <TableIcon className="h-3.5 w-3.5" />
            </button>
          </div>
        </div>
      </div>

      {/* Row 2: Search, Sort, Advanced Filters, Selection Controls */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2.5">
        <div className="flex flex-wrap flex-1 items-center gap-2">
          <div className="flex min-w-[200px] flex-1 max-w-xs items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5">
            <Search className="h-3.5 w-3.5 shrink-0 text-[var(--text-muted)]" />
            <input
              type="text"
              value={filters.search}
              onChange={(e) => onFiltersChange({ ...filters, search: e.target.value })}
              placeholder="Filter captions, titles, sounds…"
              aria-label="Filter loaded results"
              className="w-full bg-transparent text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
            />
            {filters.search && (
              <button
                type="button"
                onClick={() => onFiltersChange({ ...filters, search: '' })}
                className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
              >
                <X className="h-3 w-3" />
              </button>
            )}
          </div>

          <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
            <ArrowUpDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <select
              value={filters.sortBy}
              onChange={(e) => onFiltersChange({ ...filters, sortBy: e.target.value as SortField })}
              aria-label="Sort items"
              className="bg-transparent font-medium text-[var(--text-primary)] focus:outline-none"
            >
              <option value="newest" className="bg-[var(--bg-surface)]">Newest first</option>
              <option value="oldest" className="bg-[var(--bg-surface)]">Oldest first</option>
              <option value="views" className="bg-[var(--bg-surface)]">Most viewed</option>
              <option value="likes" className="bg-[var(--bg-surface)]">Most liked</option>
              <option value="comments" className="bg-[var(--bg-surface)]">Most commented</option>
            </select>
          </label>

          <button
            type="button"
            onClick={() => setShowAdvanced((v) => !v)}
            className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg border px-2.5 py-1.5 text-xs font-medium transition ${
              showAdvanced || hasActiveAdvanced
                ? 'border-[var(--accent)] accent-soft-bg accent-text'
                : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
            }`}
          >
            <Filter className="h-3.5 w-3.5" />
            <span>Filters</span>
          </button>

          <label className="inline-flex cursor-pointer items-center gap-1.5 whitespace-nowrap rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]">
            <input
              type="checkbox"
              checked={filters.hideDownloaded}
              onChange={(e) => onFiltersChange({ ...filters, hideDownloaded: e.target.checked })}
              className="accent-[var(--accent)]"
            />
            <span>Hide Archived</span>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-1.5">
          <button
            type="button"
            onClick={() => onSelectNextBatch(15)}
            disabled={totalVisible === 0}
            className="whitespace-nowrap shrink-0 rounded-lg border border-[var(--accent)]/40 accent-soft-bg px-2.5 py-1.5 text-xs font-semibold accent-text transition hover:border-[var(--accent)] disabled:opacity-40"
            title="Select next 15 unarchived videos from oldest to newest (1 full day across 3 accounts)"
          >
            Select 15 Oldest New
          </button>
          <button
            type="button"
            onClick={onSelectUndownloaded}
            disabled={totalVisible === 0}
            className="whitespace-nowrap shrink-0 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
          >
            Select New
          </button>
          <button
            type="button"
            onClick={onSelectVisible}
            disabled={totalVisible === 0}
            className="whitespace-nowrap rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
          >
            Select All ({totalVisible})
          </button>
          {selectedCount > 0 && (
            <button
              type="button"
              onClick={onClearSelection}
              className="whitespace-nowrap rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)]"
            >
              Clear ({selectedCount})
            </button>
          )}
        </div>
      </div>

      {/* Optional Advanced Filter Row */}
      {showAdvanced && (
        <div className="grid gap-3 border-t border-[var(--border-hairline)] pt-3 sm:grid-cols-2 lg:grid-cols-4">
          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">Date Window</span>
            <select
              value={filters.dateRange}
              onChange={(e) => onFiltersChange({ ...filters, dateRange: e.target.value as DateRangePreset })}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">Any time</option>
              <option value="7d">Last 7 days</option>
              <option value="30d">Last 30 days</option>
              <option value="90d">Last 90 days</option>
              <option value="custom">Custom range</option>
            </select>
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">Minimum Views / Plays</span>
            <input
              type="number"
              min={0}
              value={filters.minViews || ''}
              onChange={(e) => onFiltersChange({ ...filters, minViews: Math.max(0, Number(e.target.value) || 0) })}
              placeholder="0"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </label>

          <label className="space-y-1 text-xs">
            <span className="font-medium text-[var(--text-secondary)]">Minimum Likes</span>
            <input
              type="number"
              min={0}
              value={filters.minLikes || ''}
              onChange={(e) => onFiltersChange({ ...filters, minLikes: Math.max(0, Number(e.target.value) || 0) })}
              placeholder="0"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 font-mono text-xs text-[var(--text-primary)]"
            />
          </label>

          {filters.dateRange === 'custom' ? (
            <div className="grid grid-cols-2 gap-1.5 text-xs">
              <label className="space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">From</span>
                <input
                  type="date"
                  value={filters.customFrom}
                  onChange={(e) => onFiltersChange({ ...filters, customFrom: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </label>
              <label className="space-y-1">
                <span className="font-medium text-[var(--text-secondary)]">To</span>
                <input
                  type="date"
                  value={filters.customTo}
                  onChange={(e) => onFiltersChange({ ...filters, customTo: e.target.value })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1.5 font-mono text-xs text-[var(--text-primary)]"
                />
              </label>
            </div>
          ) : (
            <div className="flex items-end">
              <button
                type="button"
                onClick={() =>
                  onFiltersChange({
                    search: '',
                    typeFilter: 'all',
                    sortBy: 'oldest',
                    dateRange: 'all',
                    customFrom: '',
                    customTo: '',
                    minViews: 0,
                    minLikes: 0,
                    hideDownloaded: false,
                  })
                }
                className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Reset All Filters
              </button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
