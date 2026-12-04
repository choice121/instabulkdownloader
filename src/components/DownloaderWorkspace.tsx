import {
  Check,
  CheckCircle2,
  Download,
  Eye,
  FileArchive,
  FileSpreadsheet,
  Film,
  FolderArchive,
  Heart,
  Image as ImageIcon,
  Layers,
  Loader2,
  MessageCircle,
  Search,
  Sparkles,
  User,
  X,
  Zap,
} from 'lucide-react';
import { FormEvent, useEffect, useMemo, useRef, useState } from 'react';
import { formatBytes, formatCount, formatSpeed, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type {
  ColorMode,
  DownloadJobStatus,
  DownloadOptions,
  InspectJobStatus,
  InstagramMediaItem,
  InstagramProfile,
  ThemeId,
} from '../types/instagram';
import { CarouselLightbox } from './CarouselLightbox';
import { SinglePostView } from './SinglePostView';
import { ThemeControls } from './ThemeControls';

export type SourceTab = 'posts' | 'reels' | 'stories' | 'highlights';
export type TypeFilter = 'all' | 'photo' | 'video' | 'carousel';

interface DownloaderWorkspaceProps {
  initialQuery?: string;
  initialTab?: SourceTab;
  initialFilter?: TypeFilter;
  initialMetadataOnly?: boolean;
  initialIncludeCsv?: boolean;
  pageTitle?: string;
  pageSubtitle?: string;
  prefetched?: { profile: InstagramProfile; items: InstagramMediaItem[] } | null;
  onClearPrefetched?: () => void;
  activeJob: DownloadJobStatus | null;
  onStartJob: (items: InstagramMediaItem[], options: DownloadOptions) => Promise<void>;
  onResetJob: () => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
  theme: ThemeId;
  mode: ColorMode;
  onThemeChange: (t: ThemeId) => void;
  onModeToggle: () => void;
}

const FETCH_LIMITS = [25, 50, 100, 250, 500, 1000];

export function DownloaderWorkspace({
  initialQuery = '',
  initialTab = 'posts',
  initialFilter = 'all',
  initialMetadataOnly = false,
  initialIncludeCsv = false,
  pageTitle = 'Instagram Bulk Downloader',
  pageSubtitle = 'Paste any public @username, profile URL, or post/reel/story link. Select unlimited items and download in full original quality.',
  prefetched = null,
  onClearPrefetched,
  activeJob,
  onStartJob,
  onResetJob,
  onToast,
  theme,
  mode,
  onThemeChange,
  onModeToggle,
}: DownloaderWorkspaceProps) {
  const [query, setQuery] = useState(initialQuery);
  const [fetchLimit, setFetchLimit] = useState<number>(50);
  const [activeTab, setActiveTab] = useState<SourceTab>(initialTab);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>(initialFilter);

  const [loading, setLoading] = useState(false);
  const [tabLoading, setTabLoading] = useState(false);
  const [inspectStatus, setInspectStatus] = useState<{ label: string; percent: number } | null>(null);
  const [error, setError] = useState('');

  const [modeKind, setModeKind] = useState<'profile' | 'post'>('profile');
  const [profile, setProfile] = useState<InstagramProfile | null>(null);
  const [items, setItems] = useState<InstagramMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(false);

  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [previewItem, setPreviewItem] = useState<InstagramMediaItem | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(new Set());

  // Export options
  const [quality, setQuality] = useState<'original' | 'hd'>('original');
  const [organizeFolders, setOrganizeFolders] = useState(true);
  const [includeCaptions, setIncludeCaptions] = useState(true);
  const [includeMetadata, setIncludeMetadata] = useState(true);
  const [includeCsv, setIncludeCsv] = useState(initialIncludeCsv);
  const [metadataOnly, setMetadataOnly] = useState(initialMetadataOnly);
  const [zipName, setZipName] = useState('');

  const reviewSectionRef = useRef<HTMLElement>(null);
  const lastAutoQueryRef = useRef<string>('');
  const activeInspectIdRef = useRef<string | null>(null);
  const inspectPollRef = useRef<number | null>(null);

  const stopPolling = () => {
    activeInspectIdRef.current = null;
    if (inspectPollRef.current) {
      window.clearInterval(inspectPollRef.current);
      inspectPollRef.current = null;
    }
  };

  useEffect(() => {
    return () => stopPolling();
  }, []);

  // Sync route-driven defaults when switching specialized tool routes
  useEffect(() => {
    setActiveTab(initialTab);
    setTypeFilter(initialFilter);
    setMetadataOnly(initialMetadataOnly);
    setIncludeCsv(initialIncludeCsv);
  }, [initialTab, initialFilter, initialMetadataOnly, initialIncludeCsv]);

  // Apply prefetched handoff from Profile Picture page
  useEffect(() => {
    if (prefetched) {
      stopPolling();
      setModeKind('profile');
      setProfile(prefetched.profile);
      setItems(prefetched.items);
      setQuery(`@${prefetched.profile.username}`);
      setZipName(`${prefetched.profile.username}_instagram`);
      setSelectedIds(new Set());
      setHasMore(prefetched.profile.postsCount > prefetched.items.length);
      onClearPrefetched?.();
    }
  }, [prefetched, onClearPrefetched]);

  const startStreamingInspect = async (
    targetQuery: string,
    tabToUse: SourceTab,
    limitToUse: number,
    existingProf: InstagramProfile | null = null,
    isTabSwitch = false
  ) => {
    const trimmed = targetQuery.trim();
    if (!trimmed) {
      setError('Enter an Instagram @username, profile URL, or post/reel URL.');
      return;
    }

    stopPolling();
    setError('');
    setFailedImages(new Set());
    if (isTabSwitch) {
      setTabLoading(true);
    } else {
      setLoading(true);
    }
    setInspectStatus({ label: 'Starting extraction…', percent: 10 });

    try {
      const startRes = await fetch('/api/v1/instagram/inspect/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          query: trimmed,
          tab: tabToUse,
          limit: limitToUse,
          existingProfile: existingProf,
        }),
      });
      const startData = await startRes.json();
      if (!startRes.ok) {
        throw new Error(startData.error || 'Could not start fetch.');
      }

      const job = startData as InspectJobStatus;
      activeInspectIdRef.current = job.jobId;
      setInspectStatus({ label: job.stageLabel, percent: job.percent });

      const applyJobUpdate = (data: InspectJobStatus) => {
        if (activeInspectIdRef.current !== data.jobId) return;

        setInspectStatus({ label: data.stageLabel, percent: data.percent });

        if (data.kind === 'post') {
          if (data.profile) setProfile(data.profile);
          if (data.items.length > 0) {
            setModeKind('post');
            setItems(data.items);
            setSelectedIds(new Set(data.items.map((x) => x.id)));
            setZipName(`${data.profile?.username || 'instagram'}_${data.items[0]?.shortcode || 'post'}`);
          }
        } else {
          setModeKind('profile');
          if (data.profile) {
            setProfile(data.profile);
            setZipName(`${data.profile.username}_${data.tab}`);
          }
          if (data.items.length > 0 || data.status === 'done') {
            setItems(data.items);
            setHasMore(Boolean(data.hasMore));
            // Once items start appearing during tab switch, reveal grid immediately
            if (isTabSwitch && data.items.length > 0) {
              setTabLoading(false);
            }
          }
        }

        if (data.status === 'done') {
          stopPolling();
          setLoading(false);
          setTabLoading(false);
          setInspectStatus(null);
          if (data.kind === 'post') {
            onToast('Loaded post media', 'success');
          } else if (data.items.length === 0) {
            onToast(`Loaded @${data.profile?.username || ''} — no public items found in ${data.tab}`, 'info');
          } else {
            onToast(`Loaded ${data.items.length} ${data.tab} from @${data.profile?.username || ''}`, 'success');
          }
        } else if (data.status === 'error') {
          stopPolling();
          setLoading(false);
          setTabLoading(false);
          setInspectStatus(null);
          const msg = data.error || 'Something went wrong while fetching.';
          setError(msg);
          onToast(msg, 'error');
        }
      };

      inspectPollRef.current = window.setInterval(async () => {
        if (activeInspectIdRef.current !== job.jobId) return;
        try {
          const pollRes = await fetch(`/api/v1/instagram/inspect/${job.jobId}`);
          if (!pollRes.ok) return;
          const pollData = (await pollRes.json()) as InspectJobStatus;
          applyJobUpdate(pollData);
        } catch {
          // ignore transient network glitches while polling
        }
      }, 900);
    } catch (err) {
      stopPolling();
      setLoading(false);
      setTabLoading(false);
      setInspectStatus(null);
      const msg = err instanceof Error ? err.message : 'Something went wrong while fetching.';
      setError(msg);
      onToast(msg, 'error');
    }
  };

  // Trigger initial search if navigated from Home hero bar
  useEffect(() => {
    if (initialQuery && initialQuery !== lastAutoQueryRef.current) {
      lastAutoQueryRef.current = initialQuery;
      setQuery(initialQuery);
      void startStreamingInspect(initialQuery, initialTab, fetchLimit);
    }
  }, [initialQuery]);

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    setSelectedIds(new Set());
    void startStreamingInspect(query, activeTab, fetchLimit, null, false);
  };

  const handleCancelFetch = () => {
    stopPolling();
    setLoading(false);
    setTabLoading(false);
    setInspectStatus(null);
    onToast('Fetch cancelled', 'info');
  };

  const handleTabSwitch = (nextTab: SourceTab) => {
    setActiveTab(nextTab);
    setTypeFilter('all');
    if (!profile || modeKind !== 'profile') return;
    setSelectedIds(new Set());
    setItems([]);
    void startStreamingInspect(`@${profile.username}`, nextTab, fetchLimit, profile, true);
  };

  const handleLoadMore = () => {
    if (!profile || loading || tabLoading) return;
    const nextLimit = Math.min(1000, Math.max(items.length + 100, fetchLimit * 2));
    setFetchLimit(nextLimit);
    void startStreamingInspect(`@${profile.username}`, activeTab, nextLimit, profile, false);
  };

  const filteredItems = useMemo(() => {
    if (typeFilter === 'all') return items;
    return items.filter((item) => item.type === typeFilter);
  }, [items, typeFilter]);

  const toggleSelect = (id: string) => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const selectAllVisible = () => {
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const item of filteredItems) next.add(item.id);
      return next;
    });
  };

  const deselectAll = () => {
    setSelectedIds(new Set());
  };

  // Ctrl+A / Cmd+A to select all visible posts
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a') {
        const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
        if (tag === 'input' || tag === 'textarea' || tag === 'select') return;
        if (filteredItems.length > 0 && modeKind === 'profile') {
          e.preventDefault();
          selectAllVisible();
          onToast(`Selected all ${filteredItems.length} visible items`, 'info');
        }
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [filteredItems, modeKind]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  );

  const handleDownloadSelected = async () => {
    if (selectedItems.length === 0) {
      onToast('Select at least one item first.', 'error');
      return;
    }
    await onStartJob(selectedItems, {
      quality,
      organizeFolders,
      includeCaptions,
      includeMetadata,
      includeCsv,
      metadataOnly,
      zipName: zipName.trim() || `${profile?.username || 'instagram'}_${activeTab}`,
    });
  };

  const handleOneClickFullArchive = async () => {
    if (items.length === 0) return;
    setSelectedIds(new Set(items.map((x) => x.id)));
    await onStartJob(items, {
      quality,
      organizeFolders,
      includeCaptions,
      includeMetadata,
      includeCsv,
      metadataOnly,
      zipName: zipName.trim() || `${profile?.username || 'instagram'}_${activeTab}_full`,
    });
  };

  const stepNum = items.length === 0 ? 1 : selectedItems.length === 0 ? 2 : 3;

  return (
    <div className="mx-auto max-w-6xl space-y-8 px-4 py-8 sm:px-6">
      {/* Top Hero & Step Bar */}
      <div className="flex flex-col justify-between gap-4 border-b border-[var(--border-hairline)] pb-6 lg:flex-row lg:items-end">
        <div className="max-w-2xl space-y-2">
          <div className="flex items-center gap-3 text-xs font-semibold text-[var(--text-muted)]">
            <span className={stepNum >= 1 ? 'accent-text' : ''}>1. Search</span>
            <span aria-hidden="true">/</span>
            <span className={stepNum >= 2 ? 'accent-text' : ''}>2. Select Unlimited</span>
            <span aria-hidden="true">/</span>
            <span className={stepNum >= 3 ? 'accent-text' : ''}>3. Download ZIP</span>
          </div>
          <h1 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            {pageTitle}
          </h1>
          <p className="text-sm text-[var(--text-secondary)]">{pageSubtitle}</p>
        </div>

        <ThemeControls
          theme={theme}
          mode={mode}
          onThemeChange={onThemeChange}
          onModeToggle={onModeToggle}
        />
      </div>

      {/* Search Form */}
      <form
        onSubmit={handleSubmit}
        className="surface-card flex flex-col gap-2 rounded-2xl p-2 sm:flex-row sm:items-center"
      >
        <div className="flex flex-1 items-center gap-2.5 px-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Paste @username, profile URL, or post / reel / story link"
            aria-label="Instagram username or URL"
            className="w-full bg-transparent py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>

        <div className="flex flex-wrap items-center gap-2 px-2 sm:px-0">
          <label className="flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-secondary)]">
            <span className="whitespace-nowrap">Fetch up to</span>
            <select
              value={fetchLimit}
              onChange={(e) => setFetchLimit(Number(e.target.value))}
              aria-label="Maximum items to fetch"
              className="bg-transparent font-mono font-semibold text-[var(--text-primary)] focus:outline-none"
            >
              {FETCH_LIMITS.map((n) => (
                <option key={n} value={n} className="bg-[var(--bg-surface)] text-[var(--text-primary)]">
                  {n}
                </option>
              ))}
            </select>
          </label>

          {loading ? (
            <button
              type="button"
              onClick={handleCancelFetch}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-hover)]"
            >
              <X className="h-4 w-4" />
              <span>Cancel</span>
            </button>
          ) : (
            <button
              type="submit"
              className="accent-btn inline-flex flex-1 items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold whitespace-nowrap sm:flex-initial"
            >
              <Download className="h-4 w-4" />
              <span>Fetch Media</span>
            </button>
          )}
        </div>
      </form>

      {/* Live Streaming Progress Bar */}
      {inspectStatus && (
        <div className="surface-card rounded-xl p-4">
          <div className="flex items-center justify-between text-xs font-semibold text-[var(--text-primary)]">
            <span className="flex items-center gap-2">
              <Loader2 className="h-3.5 w-3.5 animate-spin accent-text" />
              <span>{inspectStatus.label}</span>
            </span>
            <span className="font-mono tabular-nums">{inspectStatus.percent}%</span>
          </div>
          <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="accent-gradient-bg h-full transition-all duration-300"
              style={{ width: `${inspectStatus.percent}%` }}
            />
          </div>
        </div>
      )}

      {error && (
        <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </div>
      )}

      {/* Single Post / Reel Mode */}
      {modeKind === 'post' && profile && items[0] && (
        <SinglePostView
          profile={profile}
          item={items[0]}
          onBrowseAllPosts={(uname) => {
            setQuery(`@${uname}`);
            setModeKind('profile');
            setActiveTab('posts');
            setSelectedIds(new Set());
            void startStreamingInspect(`@${uname}`, 'posts', fetchLimit);
          }}
          onStartJob={onStartJob}
          activeJob={activeJob}
        />
      )}

      {/* Profile Bulk Mode */}
      {modeKind === 'profile' && profile && (
        <div className="space-y-6">
          {/* Profile Summary Card */}
          <div className="surface-card flex flex-col justify-between gap-5 rounded-2xl p-5 md:flex-row md:items-center">
            <div className="flex items-center gap-4">
              <div className="h-16 w-16 shrink-0 overflow-hidden rounded-full border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
                {profile.profilePicUrl ? (
                  <img
                    src={proxyMediaUrl(profile.profilePicUrlHd || profile.profilePicUrl)}
                    alt={profile.username}
                    referrerPolicy="no-referrer"
                    className="h-full w-full object-cover"
                  />
                ) : (
                  <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                    <User className="h-7 w-7" />
                  </div>
                )}
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-1.5">
                  <h2 className="truncate font-display text-lg font-bold text-[var(--text-primary)]">
                    {profile.fullName || profile.username}
                  </h2>
                  {profile.isVerified && <CheckCircle2 className="h-4 w-4 shrink-0 accent-text" />}
                </div>
                <p className="text-xs text-[var(--text-muted)]">@{profile.username}</p>
                <div className="mt-1.5 flex flex-wrap gap-4 text-xs text-[var(--text-secondary)] tabular-nums">
                  <span>
                    <strong className="text-[var(--text-primary)]">{formatCount(profile.postsCount)}</strong> posts
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)]">{formatCount(profile.followersCount)}</strong> followers
                  </span>
                  <span>
                    <strong className="text-[var(--text-primary)]">{formatCount(profile.followingCount)}</strong> following
                  </span>
                </div>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              {(profile.profilePicUrlHd || profile.profilePicUrl) && (
                <a
                  href={proxyDownloadUrl(
                    profile.profilePicUrlHd || profile.profilePicUrl,
                    `${profile.username}_avatar_hd.jpg`
                  )}
                  download={`${profile.username}_avatar_hd.jpg`}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <ImageIcon className="h-3.5 w-3.5" />
                  <span>HD Avatar</span>
                </a>
              )}

              <button
                type="button"
                onClick={handleOneClickFullArchive}
                disabled={items.length === 0 || activeJob?.status === 'processing'}
                className="accent-btn inline-flex items-center gap-1.5 rounded-xl px-4 py-2 text-xs font-semibold disabled:opacity-50"
              >
                <Zap className="h-3.5 w-3.5" />
                <span>One-Click Download All ({items.length})</span>
              </button>
            </div>
          </div>

          {/* Source Tabs + Filters Toolbar */}
          <div className="flex flex-col justify-between gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3 lg:flex-row lg:items-center">
            <div className="flex flex-wrap items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
              {(
                [
                  { id: 'posts', label: 'Posts' },
                  { id: 'reels', label: 'Reels' },
                  { id: 'stories', label: 'Stories' },
                  { id: 'highlights', label: 'Highlights' },
                ] as Array<{ id: SourceTab; label: string }>
              ).map((tab) => (
                <button
                  key={tab.id}
                  type="button"
                  disabled={tabLoading || loading}
                  onClick={() => handleTabSwitch(tab.id)}
                  className={`rounded-md px-3.5 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                    activeTab === tab.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {tab.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex items-center gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
                {(
                  [
                    { id: 'all', label: 'All' },
                    { id: 'photo', label: 'Photos' },
                    { id: 'video', label: 'Videos' },
                    { id: 'carousel', label: 'Carousels' },
                  ] as Array<{ id: TypeFilter; label: string }>
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setTypeFilter(f.id)}
                    className={`rounded-md px-2.5 py-1 text-xs font-medium transition whitespace-nowrap ${
                      typeFilter === f.id
                        ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                        : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <button
                type="button"
                onClick={selectAllVisible}
                disabled={filteredItems.length === 0}
                className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-40"
              >
                Select all ({filteredItems.length})
              </button>
              {selectedIds.size > 0 && (
                <button
                  type="button"
                  onClick={deselectAll}
                  className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  Clear ({selectedIds.size})
                </button>
              )}
            </div>
          </div>

          {/* Media Grid */}
          {(tabLoading || (loading && items.length === 0)) ? (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {Array.from({ length: 8 }).map((_, i) => (
                <div
                  key={i}
                  className="aspect-[4/5] animate-pulse rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]"
                />
              ))}
            </div>
          ) : filteredItems.length === 0 ? (
            <div className="surface-card rounded-2xl p-10 text-center">
              <p className="font-display text-base font-semibold text-[var(--text-primary)]">
                No public items found in {activeTab}
              </p>
              <p className="mt-1 text-sm text-[var(--text-secondary)]">
                Try switching tabs (Posts, Reels, Stories) or clearing the type filter.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-4">
              {filteredItems.map((item) => {
                const isSelected = selectedIds.has(item.id);
                const imageBroken = failedImages.has(item.id) || !item.displayUrl;

                return (
                  <div
                    key={item.id}
                    onClick={() => toggleSelect(item.id)}
                    role="button"
                    tabIndex={0}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        toggleSelect(item.id);
                      }
                    }}
                    className={`group relative cursor-pointer overflow-hidden rounded-xl border transition ${
                      isSelected
                        ? 'border-[var(--accent)] ring-2 ring-[var(--accent)]/40'
                        : 'border-[var(--border-hairline)] hover:border-[var(--text-muted)]'
                    } bg-[var(--bg-surface)]`}
                  >
                    <div className="relative aspect-[4/5] w-full overflow-hidden bg-[var(--bg-subtle)]">
                      {!imageBroken ? (
                        <img
                          src={proxyMediaUrl(item.displayUrl)}
                          alt={item.caption ? item.caption.slice(0, 60) : item.shortcode}
                          loading="lazy"
                          referrerPolicy="no-referrer"
                          onError={() =>
                            setFailedImages((prev) => {
                              const next = new Set(prev);
                              next.add(item.id);
                              return next;
                            })
                          }
                          className="h-full w-full object-cover transition duration-300 group-hover:scale-[1.03]"
                        />
                      ) : (
                        <div className="flex h-full w-full flex-col items-center justify-center gap-2 p-4 text-center text-[var(--text-muted)]">
                          {item.type === 'video' ? (
                            <Film className="h-8 w-8" />
                          ) : item.type === 'carousel' ? (
                            <Layers className="h-8 w-8" />
                          ) : (
                            <ImageIcon className="h-8 w-8" />
                          )}
                          <span className="font-mono text-[11px]">{item.shortcode}</span>
                        </div>
                      )}

                      <div className="pointer-events-none absolute inset-x-0 bottom-0 h-20 bg-gradient-to-t from-black/75 via-black/30 to-transparent" />

                      <div
                        className={`absolute left-2.5 top-2.5 flex h-6 w-6 items-center justify-center rounded-md border transition ${
                          isSelected
                            ? 'border-[var(--accent)] bg-[var(--accent)] text-white'
                            : 'border-white/70 bg-black/40 text-transparent group-hover:bg-black/60'
                        }`}
                      >
                        <Check className="h-4 w-4" strokeWidth={3} />
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          setPreviewItem(item);
                        }}
                        aria-label="Preview item"
                        className="absolute right-2.5 top-2.5 flex items-center gap-1 rounded-md bg-black/65 px-2 py-1 text-[11px] font-medium text-white transition hover:bg-black/85"
                      >
                        {item.type === 'carousel' ? (
                          <>
                            <Layers className="h-3 w-3" />
                            <span className="tabular-nums">{item.slides.length}</span>
                          </>
                        ) : item.type === 'video' ? (
                          <>
                            <Film className="h-3 w-3" />
                            <span>{item.isReel ? 'Reel' : 'Video'}</span>
                          </>
                        ) : (
                          <Eye className="h-3.5 w-3.5" />
                        )}
                      </button>

                      <div className="absolute inset-x-0 bottom-2 flex items-center justify-between px-2.5 text-[11px] font-medium text-white tabular-nums">
                        <div className="flex items-center gap-2.5">
                          <span className="inline-flex items-center gap-1">
                            <Heart className="h-3 w-3" />
                            {formatCount(item.likes)}
                          </span>
                          <span className="inline-flex items-center gap-1">
                            <MessageCircle className="h-3 w-3" />
                            {formatCount(item.comments)}
                          </span>
                        </div>
                        {item.highlightTitle && (
                          <span className="max-w-[90px] truncate text-[10px] text-white/90">
                            {item.highlightTitle}
                          </span>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>
          )}

          {/* Load More */}
          {hasMore && !loading && (
            <div className="flex justify-center pt-2">
              <button
                type="button"
                onClick={handleLoadMore}
                disabled={tabLoading || loading}
                className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-6 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)] disabled:opacity-50"
              >
                <Sparkles className="h-4 w-4" />
                <span>Load more {activeTab}</span>
              </button>
            </div>
          )}

          {/* Review & Download Options Panel */}
          <section
            ref={reviewSectionRef}
            className="surface-card rounded-2xl p-6"
            aria-label="Review and download options"
          >
            <div className="flex flex-col justify-between gap-6 lg:flex-row">
              <div className="flex-1 space-y-5">
                <div>
                  <h3 className="font-display text-lg font-bold text-[var(--text-primary)]">
                    Review &amp; Download Options
                  </h3>
                  <p className="text-xs text-[var(--text-secondary)]">
                    Configure archive structure, metadata exports, and download your entire selection as one ZIP.
                  </p>
                </div>

                <div className="grid gap-4 sm:grid-cols-2">
                  <div className="space-y-1.5">
                    <span className="text-xs font-semibold text-[var(--text-primary)]">Media Quality</span>
                    <div className="flex gap-2">
                      {(['original', 'hd'] as const).map((q) => (
                        <button
                          key={q}
                          type="button"
                          onClick={() => setQuality(q)}
                          className={`flex-1 rounded-lg border px-3 py-2 text-xs font-semibold transition ${
                            quality === q
                              ? 'border-[var(--accent)] accent-soft-bg accent-text'
                              : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                          }`}
                        >
                          {q === 'original' ? 'Original Resolution' : 'HD Balanced'}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="space-y-1.5">
                    <label htmlFor="zip-name-input" className="text-xs font-semibold text-[var(--text-primary)]">
                      Archive Name
                    </label>
                    <div className="flex items-center rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3">
                      <input
                        id="zip-name-input"
                        type="text"
                        value={zipName}
                        onChange={(e) => setZipName(e.target.value)}
                        placeholder={`${profile.username}_${activeTab}`}
                        className="w-full bg-transparent py-2 text-xs text-[var(--text-primary)] focus:outline-none"
                      />
                      <span className="font-mono text-xs text-[var(--text-muted)]">
                        {metadataOnly ? '.json' : '.zip'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="grid gap-3 sm:grid-cols-2">
                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-subtle)]">
                    <input
                      type="checkbox"
                      checked={organizeFolders}
                      onChange={(e) => setOrganizeFolders(e.target.checked)}
                      disabled={metadataOnly}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <div>
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <FolderArchive className="h-3.5 w-3.5" /> Organize into folders
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">
                        Group by photos/, videos/, reels/, carousels/, stories/
                      </span>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-subtle)]">
                    <input
                      type="checkbox"
                      checked={includeCaptions}
                      onChange={(e) => setIncludeCaptions(e.target.checked)}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <div>
                      <span className="text-xs font-semibold text-[var(--text-primary)]">Include captions</span>
                      <p className="text-[11px] text-[var(--text-muted)]">Save post captions inside metadata.json</p>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-subtle)]">
                    <input
                      type="checkbox"
                      checked={includeMetadata}
                      onChange={(e) => setIncludeMetadata(e.target.checked)}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <div>
                      <span className="text-xs font-semibold text-[var(--text-primary)]">Include metadata</span>
                      <p className="text-[11px] text-[var(--text-muted)]">Likes, comments, views &amp; dates in JSON</p>
                    </div>
                  </label>

                  <label className="flex cursor-pointer items-start gap-2.5 rounded-xl border border-[var(--border-hairline)] p-3 hover:bg-[var(--bg-subtle)]">
                    <input
                      type="checkbox"
                      checked={includeCsv}
                      onChange={(e) => setIncludeCsv(e.target.checked)}
                      className="mt-0.5 accent-[var(--accent)]"
                    />
                    <div>
                      <span className="flex items-center gap-1.5 text-xs font-semibold text-[var(--text-primary)]">
                        <FileSpreadsheet className="h-3.5 w-3.5" /> Spreadsheet (CSV)
                      </span>
                      <span className="text-[11px] text-[var(--text-muted)]">Also include metadata.csv for Excel/Sheets</span>
                    </div>
                  </label>
                </div>

                <label className="flex cursor-pointer items-center gap-2.5 text-xs text-[var(--text-secondary)]">
                  <input
                    type="checkbox"
                    checked={metadataOnly}
                    onChange={(e) => setMetadataOnly(e.target.checked)}
                    className="accent-[var(--accent)]"
                  />
                  <span>Captions &amp; metadata only (skip photos &amp; videos — export JSON/CSV directly)</span>
                </label>
              </div>

              <div className="flex w-full flex-col justify-between rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-5 lg:w-80">
                <div className="space-y-3">
                  <h4 className="font-display text-sm font-bold text-[var(--text-primary)]">Download Summary</h4>
                  <div className="space-y-2 border-y border-[var(--border-hairline)] py-3 text-xs tabular-nums">
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">Selected items</span>
                      <span className="font-semibold text-[var(--text-primary)]">{selectedItems.length}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">Plan &amp; Limits</span>
                      <span className="font-semibold accent-text">Free · Unlimited</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-[var(--text-secondary)]">Format</span>
                      <span className="font-mono text-[var(--text-primary)]">
                        {metadataOnly ? (includeCsv && !includeCaptions && !includeMetadata ? 'CSV' : 'JSON') : 'ZIP Archive'}
                      </span>
                    </div>
                  </div>
                </div>

                <div className="mt-5 space-y-3">
                  <button
                    type="button"
                    onClick={handleDownloadSelected}
                    disabled={selectedItems.length === 0 || activeJob?.status === 'processing'}
                    className="accent-btn flex w-full items-center justify-center gap-2 rounded-xl px-4 py-3 text-sm font-semibold disabled:opacity-50"
                  >
                    {activeJob?.status === 'processing' ? (
                      <Loader2 className="h-4 w-4 animate-spin" />
                    ) : (
                      <FileArchive className="h-4 w-4" />
                    )}
                    <span>
                      {activeJob?.status === 'processing'
                        ? 'Packaging Archive…'
                        : `Download ${selectedItems.length} ${selectedItems.length === 1 ? 'Item' : 'Items'}`}
                    </span>
                  </button>

                  {activeJob && (
                    <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-3.5 text-xs">
                      <div className="flex items-center justify-between font-semibold text-[var(--text-primary)] tabular-nums">
                        <span className="truncate pr-2">{activeJob.currentLabel}</span>
                        <span>{activeJob.percent}%</span>
                      </div>
                      <div className="mt-2 h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                        <div
                          className="accent-gradient-bg h-full transition-all duration-300"
                          style={{ width: `${activeJob.percent}%` }}
                        />
                      </div>
                      <div className="mt-2 flex justify-between text-[11px] text-[var(--text-muted)] tabular-nums">
                        <span>
                          {activeJob.processedFiles}/{activeJob.totalFiles} files ({formatBytes(activeJob.bytesDownloaded)})
                        </span>
                        <span>{formatSpeed(activeJob.speedBps)}</span>
                      </div>

                      {activeJob.status === 'ready' && activeJob.downloadUrl && (
                        <div className="mt-3 flex gap-2">
                          <a
                            href={activeJob.downloadUrl}
                            download={activeJob.fileName}
                            className="accent-btn flex flex-1 items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold"
                          >
                            <Download className="h-3.5 w-3.5" />
                            <span>Save {activeJob.fileName}</span>
                          </a>
                          <button
                            type="button"
                            onClick={onResetJob}
                            className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-2 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                          >
                            Clear
                          </button>
                        </div>
                      )}

                      {activeJob.status === 'error' && (
                        <p className="mt-2 text-xs text-red-600 dark:text-red-400">{activeJob.error}</p>
                      )}
                    </div>
                  )}
                </div>
              </div>
            </div>
          </section>
        </div>
      )}

      <CarouselLightbox
        item={previewItem}
        selected={previewItem ? selectedIds.has(previewItem.id) : false}
        onToggleSelect={toggleSelect}
        onClose={() => setPreviewItem(null)}
      />
    </div>
  );
}
