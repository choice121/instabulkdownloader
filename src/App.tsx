import { Bookmark, Check, Download, ExternalLink, Loader2, RefreshCw, ShieldCheck } from 'lucide-react';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { BatchDock } from './components/BatchDock';
import { CloudVaultView } from './components/CloudVaultView';
import { CommandBar } from './components/CommandBar';
import { ExportDrawer } from './components/ExportDrawer';
import { FilterToolbar } from './components/FilterToolbar';
import { HistoryView } from './components/HistoryView';
import { InspectorModal } from './components/InspectorModal';
import { MediaGrid } from './components/MediaGrid';
import { MediaTable } from './components/MediaTable';
import { QueueView, type ArchiveEntry, type ArchivePart } from './components/QueueView';
import { SettingsView } from './components/SettingsView';
import { StudioSidebar } from './components/StudioSidebar';
import { useThemeState } from './components/ThemeControls';
import { TopBar } from './components/TopBar';
import {
  cleanHandlePreview,
  detectPlatformFromInput,
  formatCount,
  proxyDownloadUrl,
  proxyMediaUrl,
} from './lib/format';
import {
  assertNonHtmlBlob,
  clearCachedDownload,
  downloadFileChunked,
  downloadViaSaveFilePicker,
  downloadZipPartsSequentially,
  ensureDirectoryPermission,
  fetchVerifiedNonHtmlResponse,
  getCachedDownloadProgress,
  isDirectoryPickerBlockedError,
  isFileSystemAccessSupported,
  isMobileDevice,
  pickLocalDirectory,
  pruneExpiredCachedChunks,
  runDirectBrowserDownloads,
  runDirectFolderSave,
  shareBlobIfSupported,
  triggerBrowserBlobDownload,
  writeBlobOrResponseToFolder,
  type FileSystemDirectoryHandleLike,
} from './lib/folderSaver';
import {
  clearRecentPastedLinks,
  loadRecentPastedLinks,
  recordPastedLinksFromText,
  removeRecentPastedLink,
  seedPastedLinksFromHistory,
} from './lib/pastedLinks';
import {
  clearCloudDownloaded,
  deleteCloudDownloaded,
  deleteCloudHistory,
  fetchCloudBootstrap,
  fetchCloudProfileSnapshot,
  saveCloudProfileSnapshot,
  syncCloudBookmark,
  syncCloudDownloaded,
  syncCloudStudioState,
} from './lib/cloudSync';
import {
  clearDirectoryHandle,
  clearDownloadedHistory,
  deleteHistoryEntry,
  exportStudioBackup,
  getDownloadedKey,
  importStudioBackup,
  loadDirectoryHandle,
  loadSettingsSync,
  loadStudioData,
  loadWorkspaceState,
  mergeCloudStudioData,
  normalizeClientMastering,
  recordDownloadedItems,
  removeDownloadedRecord,
  saveDirectoryHandle,
  saveWorkspaceState,
  saveSettingsSync,
  toggleBookmarkRecord,
  upsertHistoryEntry,
} from './lib/storage';
import type {
  BatchIntakeItem,
  DisplayMode,
  DownloadedRecord,
  DownloadJobStatus,
  DownloadOptions,
  FilterState,
  HistoryEntry,
  InspectJobStatus,
  InspectTab,
  InstagramMediaItem,
  InstagramProfile,
  PlatformType,
  RecentPastedLink,
  SavedCreator,
  StudioSettings,
  StudioView,
  SystemStatusResponse,
} from './types/instagram';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface TabCacheEntry {
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
}

const DEFAULT_FILTERS: FilterState = {
  search: '',
  typeFilter: 'all',
  sortBy: 'oldest',
  dateRange: 'all',
  customFrom: '',
  customTo: '',
  minViews: 0,
  minLikes: 0,
  hideDownloaded: false,
};

const DEFAULT_CHANNEL_PLATFORM: PlatformType = 'instagram';
const DEFAULT_CHANNEL_QUERY = 'https://www.instagram.com/erikvazquezrealestate';
const DEFAULT_CHANNEL_CACHE_KEY = 'instagram:erikvazquezrealestate:posts';

function defaultTabForPlatform(p: PlatformType): InspectTab {
  if (p === 'youtube') return 'videos';
  if (p === 'tiktok') return 'tiktoks';
  return 'posts';
}

function buildQueryKey(query: string, platform: PlatformType): string {
  return `${platform}:${query.trim().toLowerCase()}`;
}

export default function App() {
  const { theme, setTheme, mode, setMode } = useThemeState();
  const [settings, setSettings] = useState<StudioSettings>(() => loadSettingsSync());
  const [activeView, setActiveView] = useState<StudioView>('studio');
  const [sidebarOpen, setSidebarOpen] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth >= 1024 : true
  );

  // Local IndexedDB & recent pasted links registries
  const [history, setHistory] = useState<HistoryEntry[]>([]);
  const [bookmarks, setBookmarks] = useState<SavedCreator[]>([]);
  const [downloaded, setDownloaded] = useState<DownloadedRecord[]>([]);
  const [recentPastedLinks, setRecentPastedLinks] = useState<RecentPastedLink[]>(() => loadRecentPastedLinks());
  const [systemStatus, setSystemStatus] = useState<SystemStatusResponse | null>(null);
  const [poolBusy, setPoolBusy] = useState(false);
  const [syncBusy, setSyncBusy] = useState(false);

  // Direct Folder Save directory handle
  const [dirHandle, setDirHandle] = useState<FileSystemDirectoryHandleLike | null>(null);
  const fsSupported = useMemo(() => isFileSystemAccessSupported(), []);

  // Workspace inspect state
  const [platform, setPlatform] = useState<PlatformType>(() => {
    const params = new URLSearchParams(window.location.search);
    const u = params.get('u') || params.get('q') || '';
    return detectPlatformFromInput(u) || DEFAULT_CHANNEL_PLATFORM;
  });
  const [query, setQuery] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('u') || params.get('q') || DEFAULT_CHANNEL_QUERY;
  });
  const [fetchLimit, setFetchLimit] = useState<number>(300);
  const [activeTab, setActiveTab] = useState<InspectTab>(() => {
    const params = new URLSearchParams(window.location.search);
    const u = params.get('u') || params.get('q') || '';
    return defaultTabForPlatform(detectPlatformFromInput(u) || DEFAULT_CHANNEL_PLATFORM);
  });

  const [cacheQueryKey, setCacheQueryKey] = useState<string>('');
  const [tabCache, setTabCache] = useState<Partial<Record<InspectTab, TabCacheEntry>>>({});
  const [profile, setProfile] = useState<InstagramProfile | null>(null);
  const [items, setItems] = useState<InstagramMediaItem[]>([]);
  const [hasMore, setHasMore] = useState(false);

  const [inspectJob, setInspectJob] = useState<InspectJobStatus | null>(null);
  const [inspectLoading, setInspectLoading] = useState(false);
  const [inspectError, setInspectError] = useState<string | null>(null);
  const [loadedFromSnapshotAt, setLoadedFromSnapshotAt] = useState<number | null>(null);

  // Filtering, View & Selection
  const [filters, setFilters] = useState<FilterState>(DEFAULT_FILTERS);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('grid');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [slideSelections, setSlideSelections] = useState<Record<string, number[]>>({});
  const [inspectedItem, setInspectedItem] = useState<InstagramMediaItem | null>(null);
  const [exportDrawerOpen, setExportDrawerOpen] = useState(false);
  const [isStartingExport, setIsStartingExport] = useState(false);

  // Jobs & Batch Queue
  const [downloadJobs, setDownloadJobs] = useState<DownloadJobStatus[]>([]);
  const [dlProgress, setDlProgress] = useState<
    Record<string, { loaded: number; total: number; resumed?: boolean; speedBps?: number }>
  >({});
  const [cachedProgress, setCachedProgress] = useState<
    Record<string, { loaded: number; total: number }>
  >({});
  const [dlErrors, setDlErrors] = useState<Record<string, string>>({});
  const [dlSavedKeys, setDlSavedKeys] = useState<Record<string, boolean>>(() => {
    try {
      const raw = localStorage.getItem('mba-saved-parts-v1');
      if (!raw) return {};
      const parsed = JSON.parse(raw) as unknown;
      if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
        return parsed as Record<string, boolean>;
      }
    } catch {
      // ignore storage errors
    }
    return {};
  });
  const [readyShareKeys, setReadyShareKeys] = useState<Record<string, boolean>>({});
  const [savingAllPartsJobId, setSavingAllPartsJobId] = useState<string | null>(null);
  const [batchQueue, setBatchQueue] = useState<BatchIntakeItem[]>([]);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const partsBatchAbortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    try {
      localStorage.setItem('mba-saved-parts-v1', JSON.stringify(dlSavedKeys));
    } catch {
      // ignore quota/private-mode errors
    }
  }, [dlSavedKeys]);

  const searchInputRef = useRef<HTMLInputElement | null>(null);
  const lastSelectedIdRef = useRef<string | null>(null);
  const inspectEsRef = useRef<EventSource | null>(null);
  const inspectPollRef = useRef<number | null>(null);
  const inspectSeqRef = useRef<number>(0);
  const inspectStartAbortRef = useRef<AbortController | null>(null);
  const activeInspectJobIdRef = useRef<string | null>(null);
  const activeInspectResolveRef = useRef<((job: InspectJobStatus | null) => void) | null>(null);
  const downloadEsMapRef = useRef<Map<string, EventSource>>(new Map());
  const downloadWatcherActiveRef = useRef<Set<string>>(new Set());
  const dlControllersRef = useRef<Map<string, AbortController>>(new Map());
  const preparedSharesRef = useRef<Map<string, { blob: Blob; fileName: string }>>(new Map());
  const pendingAutoSaveRef = useRef<Set<string>>(new Set());
  const autoSavedJobsRef = useRef<Set<string>>(new Set());
  const folderAbortMapRef = useRef<Map<string, AbortController>>(new Map());
  const jobItemsRef = useRef<Map<string, InstagramMediaItem[]>>(new Map());
  const jobOptionsRef = useRef<Map<string, DownloadOptions>>(new Map());
  const batchAbortRef = useRef<boolean>(false);
  const deepLinkedRef = useRef<boolean>(false);
  const exportStartLockRef = useRef<boolean>(false);
  const workspaceHydratedRef = useRef<boolean>(false);
  const itemsRef = useRef<InstagramMediaItem[]>(items);
  itemsRef.current = items;

  useEffect(() => {
    void pruneExpiredCachedChunks();
  }, []);

  const addToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 10000);
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const updateSettings = useCallback((next: StudioSettings) => {
    setSettings(next);
    saveSettingsSync(next);
    void syncCloudStudioState({ settings: next });
  }, []);

  const recordDownloadedAndSync = useCallback(
    async (
      targetItems: InstagramMediaItem[],
      destination: DownloadedRecord['destination'],
      customSlides?: Record<string, number[]>
    ): Promise<DownloadedRecord[]> => {
      const next = await recordDownloadedItems(targetItems, destination, customSlides);
      const syncedKeys = new Set(targetItems.map((it) => getDownloadedKey(it)));
      const newlyAdded = next.filter((r) => syncedKeys.has(r.key));
      if (newlyAdded.length > 0) {
        void syncCloudDownloaded(newlyAdded);
      }
      return next;
    },
    []
  );

  const refreshSystemStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/system/status');
      if (!res.ok) return;
      const data = (await res.json()) as SystemStatusResponse;
      setSystemStatus(data);
    } catch {
      // ignore offline transient fetch
    }
  }, []);

  const handlePastedTextDetected = useCallback((text: string) => {
    setRecentPastedLinks((prev) => recordPastedLinksFromText(text, prev).links);
  }, []);

  useEffect(() => {
    void loadStudioData().then((data) => {
      setHistory(data.history);
      setBookmarks(data.bookmarks);
      setDownloaded(data.downloaded);
      setRecentPastedLinks((prev) => seedPastedLinksFromHistory(data.history, prev));
    });
    const params = new URLSearchParams(window.location.search);
    const hasDeepLink = Boolean(params.get('jobId')?.trim() || params.get('u')?.trim() || params.get('q')?.trim());
    void loadWorkspaceState().then(async (saved) => {
      const hadLocalWorkspace = Boolean(saved && (saved.profile || (saved.items && saved.items.length > 0)));
      if (saved && !hasDeepLink) {
        if (saved.platform) setPlatform(saved.platform);
        if (typeof saved.query === 'string') setQuery(saved.query);
        if (saved.activeTab) setActiveTab(saved.activeTab);
        if (saved.activeView) setActiveView(saved.activeView);
        if (saved.profile !== undefined) setProfile(saved.profile);
        if (Array.isArray(saved.items)) setItems(saved.items);
        if (typeof saved.hasMore === 'boolean') setHasMore(saved.hasMore);
        if (Array.isArray(saved.selectedIds)) setSelectedIds(new Set(saved.selectedIds));
        if (saved.slideSelections && typeof saved.slideSelections === 'object') {
          setSlideSelections(saved.slideSelections);
        }
        if (saved.filters) setFilters({ ...DEFAULT_FILTERS, ...saved.filters });
      }
      // Hydrate from Supabase cloud (`mba` schema) if configured
      const cloud = await fetchCloudBootstrap();
      if (cloud && cloud.configured && cloud.connected) {
        const merged = await mergeCloudStudioData({
          history: cloud.history,
          bookmarks: cloud.bookmarks,
          downloaded: cloud.downloaded,
        });
        setHistory(merged.history);
        setBookmarks(merged.bookmarks);
        setDownloaded(merged.downloaded);
        setRecentPastedLinks((prev) => seedPastedLinksFromHistory(merged.history, prev));

        if (cloud.settings && !localStorage.getItem('mba-studio-settings-v9')) {
          const normalizedCloudSettings: StudioSettings = {
            ...cloud.settings,
            mastering: normalizeClientMastering(cloud.settings.mastering),
          };
          setSettings(normalizedCloudSettings);
          saveSettingsSync(normalizedCloudSettings);
        }

        const cloudNewerThanLocal =
          (cloud.workspaceMeta?.savedAt ?? 0) > (saved?.savedAt ?? 0) + 5000;
        if (!hasDeepLink && cloud.activeSnapshot && (!hadLocalWorkspace || cloudNewerThanLocal)) {
          const snap = cloud.activeSnapshot;
          setPlatform(snap.platform);
          setQuery(snap.query);
          setActiveTab(snap.tab);
          setProfile(snap.profile);
          setItems(snap.items);
          setHasMore(snap.hasMore);
          setLoadedFromSnapshotAt(snap.fetchedAt || Date.now());
          setCacheQueryKey(buildQueryKey(snap.query, snap.platform));
          setTabCache({
            [snap.tab]: {
              profile: snap.profile,
              items: snap.items,
              hasMore: snap.hasMore,
            },
          });
          if (cloud.workspaceMeta) {
            if (cloud.workspaceMeta.activeView) setActiveView(cloud.workspaceMeta.activeView);
            if (Array.isArray(cloud.workspaceMeta.selectedIds)) {
              setSelectedIds(new Set(cloud.workspaceMeta.selectedIds));
            }
            if (cloud.workspaceMeta.slideSelections) {
              setSlideSelections(cloud.workspaceMeta.slideSelections);
            }
            if (cloud.workspaceMeta.filters) {
              setFilters({ ...DEFAULT_FILTERS, ...cloud.workspaceMeta.filters });
            }
          }
        } else if (!hasDeepLink && !hadLocalWorkspace) {
          const defaultSnap = await fetchCloudProfileSnapshot({
            cacheKey: DEFAULT_CHANNEL_CACHE_KEY,
            platform: DEFAULT_CHANNEL_PLATFORM,
            query: DEFAULT_CHANNEL_QUERY,
            tab: 'posts',
          });
          if (defaultSnap) {
            setPlatform(defaultSnap.platform);
            setQuery(defaultSnap.query);
            setActiveTab(defaultSnap.tab);
            setProfile(defaultSnap.profile);
            setItems(defaultSnap.items);
            setHasMore(defaultSnap.hasMore);
            setLoadedFromSnapshotAt(defaultSnap.fetchedAt || Date.now());
            setCacheQueryKey(buildQueryKey(defaultSnap.query, defaultSnap.platform));
            setTabCache({
              [defaultSnap.tab]: {
                profile: defaultSnap.profile,
                items: defaultSnap.items,
                hasMore: defaultSnap.hasMore,
              },
            });
          }
        }
      }
      workspaceHydratedRef.current = true;
    });
    void fetch('/api/v1/downloads')
      .then((r) => (r.ok ? r.json() : null))
      .then((data: { jobs?: DownloadJobStatus[] } | null) => {
        if (!data?.jobs?.length) return;
        setDownloadJobs((prev) => {
          const map = new Map<string, DownloadJobStatus>();
          for (const j of prev) map.set(j.jobId, j);
          for (const j of data.jobs!) {
            if (!map.has(j.jobId)) map.set(j.jobId, j);
          }
          const sorted = Array.from(map.values()).sort((a, b) => (b.createdAt || 0) - (a.createdAt || 0));
          return sorted;
        });
      })
      .catch(() => {
        // ignore transient fetch errors
      });
    void loadDirectoryHandle<FileSystemDirectoryHandleLike>().then(async (savedHandle) => {
      if (!savedHandle) return;
      // Verify handle is still usable without prompting on mount; permission prompt runs on user click if needed
      const perm = await ensureDirectoryPermission(savedHandle, false);
      if (perm || typeof savedHandle.requestPermission === 'function') {
        setDirHandle(savedHandle);
      }
    });
    void refreshSystemStatus();
  }, [refreshSystemStatus]);

  // Persist workspace state to IndexedDB + Supabase so refreshes and cross-device imports never lose fetched profiles
  useEffect(() => {
    if (!workspaceHydratedRef.current) return;
    const timer = window.setTimeout(() => {
      void saveWorkspaceState({
        platform,
        query,
        activeTab,
        activeView,
        profile,
        items,
        hasMore,
        selectedIds: Array.from(selectedIds),
        slideSelections,
        filters,
      });
      if (query.trim() && (profile || items.length > 0)) {
        const slug =
          profile?.username?.replace(/^@/, '').toLowerCase() ||
          cleanHandlePreview(query).toLowerCase() ||
          query.trim().toLowerCase();
        void syncCloudStudioState({
          workspaceMeta: {
            platform,
            query,
            activeTab,
            activeView,
            activeCacheKey: `${platform}:${slug}:${activeTab}`,
            selectedIds: Array.from(selectedIds),
            slideSelections,
            filters,
            savedAt: Date.now(),
          },
        });
      }
    }, 350);
    return () => window.clearTimeout(timer);
  }, [platform, query, activeTab, activeView, profile, items, hasMore, selectedIds, slideSelections, filters]);

  // Global Studio paste detector when user pastes anywhere outside an active text input
  useEffect(() => {
    const onWindowPaste = (e: ClipboardEvent) => {
      if (activeView !== 'studio') return;
      const target = e.target as HTMLElement | null;
      const isTextField =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;
      if (isTextField) return;
      const pasted = e.clipboardData?.getData('text') || '';
      if (!pasted.trim()) return;
      const res = recordPastedLinksFromText(pasted);
      if (res.detectedCount === 0) return;
      setRecentPastedLinks(res.links);
      if (res.detectedCount === 1 && res.firstDetected) {
        setPlatform(res.firstDetected.platform);
        setQuery(res.firstDetected.url);
        searchInputRef.current?.focus();
        addToast(`Detected pasted ${res.firstDetected.platform} link`, 'info');
      } else {
        addToast(`Saved ${res.detectedCount} pasted links to suggestions`, 'info');
      }
    };
    window.addEventListener('paste', onWindowPaste);
    return () => window.removeEventListener('paste', onWindowPaste);
  }, [activeView, addToast]);

  useEffect(() => {
    return () => {
      inspectEsRef.current?.close();
      if (inspectPollRef.current) window.clearInterval(inspectPollRef.current);
      downloadEsMapRef.current.forEach((es) => es.close());
      downloadWatcherActiveRef.current.clear();
      folderAbortMapRef.current.forEach((ctrl) => ctrl.abort());
    };
  }, []);

  const downloadedMap = useMemo(() => {
    const map = new Map<string, DownloadedRecord>();
    for (const rec of downloaded) {
      map.set(rec.key, rec);
    }
    return map;
  }, [downloaded]);

  // Filtered + Sorted items in active workspace
  const filteredItems = useMemo(() => {
    const nowSec = Math.floor(Date.now() / 1000);
    const searchLower = filters.search.trim().toLowerCase();
    const customFromSec = filters.customFrom ? Math.floor(new Date(filters.customFrom).getTime() / 1000) : 0;
    const customToSec = filters.customTo ? Math.floor(new Date(filters.customTo).getTime() / 1000) + 86400 : 0;

    const list = items.filter((item) => {
      if (filters.typeFilter !== 'all') {
        if (filters.typeFilter === 'short' && item.source !== 'short' && item.type !== 'short') return false;
        if (filters.typeFilter === 'photo' && item.type !== 'photo') return false;
        if (filters.typeFilter === 'video' && item.type !== 'video') return false;
        if (filters.typeFilter === 'carousel' && item.type !== 'carousel' && item.slides.length <= 1) return false;
      }

      if (filters.hideDownloaded && downloadedMap.has(getDownloadedKey(item))) {
        return false;
      }

      if (filters.minViews > 0 && (item.views ?? 0) < filters.minViews) return false;
      if (filters.minLikes > 0 && (item.likes ?? 0) < filters.minLikes) return false;

      if (filters.dateRange === '7d' && item.takenAt && nowSec - item.takenAt > 7 * 86400) return false;
      if (filters.dateRange === '30d' && item.takenAt && nowSec - item.takenAt > 30 * 86400) return false;
      if (filters.dateRange === '90d' && item.takenAt && nowSec - item.takenAt > 90 * 86400) return false;
      if (filters.dateRange === 'custom') {
        if (customFromSec && item.takenAt && item.takenAt < customFromSec) return false;
        if (customToSec && item.takenAt && item.takenAt > customToSec) return false;
      }

      if (searchLower) {
        const hay = `${item.title || ''} ${item.caption || ''} ${item.musicTitle || ''} ${item.ownerUsername || ''} ${item.channelName || ''} ${item.shortcode}`.toLowerCase();
        if (!hay.includes(searchLower)) return false;
      }

      return true;
    });

    list.sort((a, b) => {
      if (filters.sortBy === 'oldest') return (a.takenAt || 0) - (b.takenAt || 0);
      if (filters.sortBy === 'views') return (b.views ?? 0) - (a.views ?? 0);
      if (filters.sortBy === 'likes') return (b.likes ?? 0) - (a.likes ?? 0);
      if (filters.sortBy === 'comments') return (b.comments || 0) - (a.comments || 0);
      return (b.takenAt || 0) - (a.takenAt || 0);
    });

    return list;
  }, [items, filters, downloadedMap]);

  const selectedItems = useMemo(
    () => items.filter((item) => selectedIds.has(item.id)),
    [items, selectedIds]
  );

  const selectedSlidesTotal = useMemo(() => {
    let total = 0;
    for (const item of selectedItems) {
      const custom = slideSelections[item.id];
      if (item.slides.length > 1) {
        total += custom && custom.length > 0 ? custom.length : item.slides.length;
      } else {
        total += 1;
      }
    }
    return total;
  }, [selectedItems, slideSelections]);

  const alreadyDownloadedSelectedCount = useMemo(
    () => selectedItems.filter((item) => downloadedMap.has(getDownloadedKey(item))).length,
    [selectedItems, downloadedMap]
  );

  const tabCounts = useMemo(() => {
    const counts: Partial<Record<InspectTab, number>> = {};
    (Object.keys(tabCache) as InspectTab[]).forEach((t) => {
      const entry = tabCache[t];
      if (entry) counts[t] = entry.items.length;
    });
    return counts;
  }, [tabCache]);

  // Cleanup inspect streams
  const stopInspectListeners = useCallback(() => {
    if (inspectEsRef.current) {
      inspectEsRef.current.close();
      inspectEsRef.current = null;
    }
    if (inspectPollRef.current) {
      window.clearInterval(inspectPollRef.current);
      inspectPollRef.current = null;
    }
  }, []);

  const applyResolvedStreamUrl = useCallback(
    (itemId: string, resolvedUrl: string) => {
      setItems((prev) =>
        prev.map((it) =>
          it.id === itemId ? { ...it, downloadUrl: resolvedUrl, videoUrl: resolvedUrl, isWatermarkFree: true } : it
        )
      );
      setInspectedItem((prev) =>
        prev && prev.id === itemId
          ? { ...prev, downloadUrl: resolvedUrl, videoUrl: resolvedUrl, isWatermarkFree: true }
          : prev
      );
      setTabCache((prev) => {
        const current = prev[activeTab];
        if (!current) return prev;
        return {
          ...prev,
          [activeTab]: {
            ...current,
            items: current.items.map((it) =>
              it.id === itemId ? { ...it, downloadUrl: resolvedUrl, videoUrl: resolvedUrl, isWatermarkFree: true } : it
            ),
          },
        };
      });
    },
    [activeTab]
  );

  // Core Inspect Runner (SSE with polling fallback)
  const runInspect = useCallback(
    async (
      targetQuery: string,
      targetPlatform: PlatformType,
      targetTab: InspectTab,
      opts?: { existingProfile?: InstagramProfile | null; appendOnly?: boolean; limitOverride?: number }
    ): Promise<InspectJobStatus | null> => {
      const trimmed = targetQuery.trim();
      if (!trimmed) return null;

      const mySeq = ++inspectSeqRef.current;

      if (inspectStartAbortRef.current) {
        inspectStartAbortRef.current.abort();
        inspectStartAbortRef.current = null;
      }
      if (activeInspectResolveRef.current) {
        const prevResolve = activeInspectResolveRef.current;
        activeInspectResolveRef.current = null;
        prevResolve(null);
      }
      if (activeInspectJobIdRef.current) {
        const prevJobId = activeInspectJobIdRef.current;
        activeInspectJobIdRef.current = null;
        void fetch(`/api/v1/inspect/${prevJobId}/cancel`, { method: 'POST' }).catch(() => {});
      }

      setRecentPastedLinks((prev) => recordPastedLinksFromText(trimmed, prev).links);
      stopInspectListeners();
      setActiveView('studio');
      setInspectError(null);
      setLoadedFromSnapshotAt(null);
      setInspectLoading(true);
      setPlatform(targetPlatform);
      setQuery(trimmed);
      setActiveTab(targetTab);
      if (!opts?.appendOnly) {
        setInspectJob(null);
      }

      const qKey = buildQueryKey(trimmed, targetPlatform);
      const isSameQuery = qKey === cacheQueryKey;
      if (!isSameQuery && !opts?.appendOnly) {
        setCacheQueryKey(qKey);
        setTabCache({});
        setProfile(null);
        setItems([]);
        setSelectedIds(new Set());
        setSlideSelections({});
      } else if (!opts?.appendOnly) {
        setSelectedIds(new Set());
      }

      const startCtrl = new AbortController();
      inspectStartAbortRef.current = startCtrl;

      const makeSyntheticCancelledJob = (jobId = 'cancelled'): InspectJobStatus => ({
        jobId,
        status: 'cancelled',
        platform: targetPlatform,
        kind: 'profile',
        tab: targetTab,
        stageLabel: 'Cancelled by user',
        percent: 0,
        profile: opts?.existingProfile ?? null,
        items: [],
        hasMore: false,
        createdAt: Date.now(),
      });

      try {
        // Expose an early resolver so tapping Abort Run while /start is still in flight
        // immediately resolves runInspect and unblocks batch queues.
        let earlyCancelled = false;
        const earlyAbortPromise = new Promise<InspectJobStatus | null>((earlyResolve) => {
          activeInspectResolveRef.current = (val) => {
            earlyCancelled = true;
            activeInspectResolveRef.current = null;
            earlyResolve(val ?? makeSyntheticCancelledJob());
          };
        });

        const startFetchPromise = fetch('/api/v1/inspect/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          signal: startCtrl.signal,
          body: JSON.stringify({
            query: trimmed,
            limit: opts?.limitOverride || fetchLimit,
            tab: targetTab,
            existingProfile: opts?.existingProfile ?? (isSameQuery ? profile : null),
            platform: targetPlatform,
            prefetchMedia: settings.prefetchMedia,
            includeSubtitles: settings.includeSubtitlesOnBrowse,
          }),
        });

        const winner = await Promise.race([
          startFetchPromise.then((res) => ({ kind: 'response' as const, res })),
          earlyAbortPromise.then((cancelledJob) => ({ kind: 'aborted' as const, cancelledJob })),
        ]);

        if (winner.kind === 'aborted' || earlyCancelled || mySeq !== inspectSeqRef.current) {
          // If the server still receives/started the job, cancel it as soon as the jobId comes back.
          void startFetchPromise
            .then(async (res) => {
              if (!res.ok) return;
              const startedLate = (await res.json()) as InspectJobStatus;
              if (startedLate?.jobId) {
                await fetch(`/api/v1/inspect/${startedLate.jobId}/cancel`, { method: 'POST' });
              }
            })
            .catch(() => {});
          window.setTimeout(() => {
            if (inspectStartAbortRef.current === startCtrl) {
              startCtrl.abort();
              inspectStartAbortRef.current = null;
            }
          }, 3000);
          return winner.kind === 'aborted' ? winner.cancelledJob : makeSyntheticCancelledJob();
        }

        if (inspectStartAbortRef.current === startCtrl) {
          inspectStartAbortRef.current = null;
        }

        const res = winner.res;
        const started = (await res.json()) as InspectJobStatus & { error?: string };
        if (!res.ok) {
          throw new Error(started.error || 'Failed to start lookup.');
        }

        if (mySeq !== inspectSeqRef.current) {
          void fetch(`/api/v1/inspect/${started.jobId}/cancel`, { method: 'POST' }).catch(() => {});
          return makeSyntheticCancelledJob(started.jobId);
        }

        activeInspectJobIdRef.current = started.jobId;
        setInspectJob(started);
        setActiveTab(started.tab);

        return await new Promise<InspectJobStatus | null>((resolve) => {
          let finished = false;

          const finishJob = (finalJob: InspectJobStatus) => {
            if (finished) return;
            finished = true;
            stopInspectListeners();
            if (activeInspectJobIdRef.current === finalJob.jobId) {
              activeInspectJobIdRef.current = null;
            }
            activeInspectResolveRef.current = null;

            if (mySeq !== inspectSeqRef.current) {
              resolve(finalJob);
              return;
            }

            setInspectJob(finalJob);
            setInspectLoading(false);

            if (finalJob.status === 'done') {
              setLoadedFromSnapshotAt(null);
              const nextProfile = finalJob.profile || profile;
              if (nextProfile) setProfile(nextProfile);

              let savedItems = finalJob.items;
              if (opts?.appendOnly) {
                const current = itemsRef.current;
                const seen = new Set(current.map((i) => i.id));
                const merged = [...current, ...finalJob.items.filter((i) => !seen.has(i.id))];
                savedItems = merged;
                setItems(merged);
                setTabCache((tc) => ({
                  ...tc,
                  [finalJob.tab]: { profile: nextProfile, items: merged, hasMore: finalJob.hasMore },
                }));
              } else {
                setItems(finalJob.items);
                setHasMore(finalJob.hasMore);
                setTabCache((tc) => ({
                  ...tc,
                  [finalJob.tab]: {
                    profile: nextProfile,
                    items: finalJob.items,
                    hasMore: finalJob.hasMore,
                  },
                }));
              }

              const slug =
                nextProfile?.username?.replace(/^@/, '').toLowerCase() ||
                cleanHandlePreview(trimmed).toLowerCase() ||
                trimmed.toLowerCase();
              const entry: HistoryEntry = {
                id: `${finalJob.platform}:${slug}`,
                cacheKey: `${finalJob.platform}:${slug}:${finalJob.tab}`,
                query: trimmed,
                platform: finalJob.platform,
                tab: finalJob.tab,
                username: nextProfile?.username,
                fullName: nextProfile?.fullName,
                avatarUrl: nextProfile?.profilePicUrl,
                itemCount: savedItems.length,
                lastFetchedAt: Date.now(),
              };
              void upsertHistoryEntry(entry).then(setHistory);
              void saveCloudProfileSnapshot({
                platform: finalJob.platform,
                query: trimmed,
                tab: finalJob.tab,
                profile: nextProfile,
                items: savedItems,
                hasMore: finalJob.hasMore,
                fetchedAt: entry.lastFetchedAt,
              });
              void refreshSystemStatus();
              addToast(`Loaded ${savedItems.length} ${finalJob.platform} items`, 'success');
            } else if (finalJob.status === 'error') {
              const msg = finalJob.error || 'Lookup failed.';
              setInspectError(msg);
              addToast(msg, 'error');
            }

            resolve(finalJob);
          };

          activeInspectResolveRef.current = (overrideJob) => {
            finishJob(
              overrideJob || {
                ...started,
                status: 'cancelled',
                stageLabel: 'Cancelled by user',
              }
            );
          };

          const handleUpdate = (jobState: InspectJobStatus) => {
            if (finished || mySeq !== inspectSeqRef.current) return;
            setInspectJob(jobState);
            if (jobState.profile) setProfile(jobState.profile);
            if (!opts?.appendOnly && jobState.items.length > 0) {
              setItems(jobState.items);
              setHasMore(jobState.hasMore);
            }
            if (jobState.status !== 'running') {
              finishJob(jobState);
            }
          };

          if (started.status !== 'running') {
            handleUpdate(started);
            return;
          }

          const startPollingFallback = () => {
            if (inspectPollRef.current || finished || mySeq !== inspectSeqRef.current) return;
            inspectPollRef.current = window.setInterval(async () => {
              if (finished || mySeq !== inspectSeqRef.current) return;
              try {
                const pollRes = await fetch(`/api/v1/inspect/${started.jobId}`);
                if (!pollRes.ok) return;
                const data = (await pollRes.json()) as InspectJobStatus;
                handleUpdate(data);
              } catch {
                // ignore transient errors
              }
            }, 900);
          };

          if (typeof EventSource !== 'undefined') {
            const es = new EventSource(`/api/v1/inspect/${started.jobId}/events`);
            inspectEsRef.current = es;
            es.onmessage = (ev) => {
              if (finished || mySeq !== inspectSeqRef.current) return;
              try {
                const payload = JSON.parse(ev.data) as InspectJobStatus;
                handleUpdate(payload);
              } catch {
                // ignore malformed chunk
              }
            };
            es.onerror = () => {
              es.close();
              if (inspectEsRef.current === es) inspectEsRef.current = null;
              if (!finished && mySeq === inspectSeqRef.current) startPollingFallback();
            };
          } else {
            startPollingFallback();
          }
        });
      } catch (err) {
        if (inspectStartAbortRef.current === startCtrl) {
          inspectStartAbortRef.current = null;
        }
        activeInspectResolveRef.current = null;
        stopInspectListeners();
        if (mySeq !== inspectSeqRef.current || (err instanceof Error && err.name === 'AbortError')) {
          if (mySeq === inspectSeqRef.current) {
            setInspectLoading(false);
          }
          return makeSyntheticCancelledJob();
        }
        setInspectLoading(false);
        const msg = err instanceof Error ? err.message : 'Lookup failed.';
        setInspectError(msg);
        addToast(msg, 'error');
        return null;
      }
    },
    [
      addToast,
      cacheQueryKey,
      fetchLimit,
      profile,
      refreshSystemStatus,
      settings.includeSubtitlesOnBrowse,
      settings.prefetchMedia,
      stopInspectListeners,
    ]
  );

  const handleLoadSavedOrInspect = useCallback(
    async (
      targetQuery: string,
      targetPlatform: PlatformType,
      targetTab?: InspectTab,
      cacheKey?: string,
      opts?: { forceRefresh?: boolean }
    ) => {
      const trimmed = targetQuery.trim();
      if (!trimmed) return;
      const resolvedTab = targetTab || defaultTabForPlatform(targetPlatform);

      if (!opts?.forceRefresh) {
        const snap = await fetchCloudProfileSnapshot({
          cacheKey,
          platform: targetPlatform,
          query: trimmed,
          tab: resolvedTab,
        });
        if (snap && (snap.profile || snap.items.length > 0)) {
          inspectSeqRef.current += 1;
          if (activeInspectResolveRef.current) {
            const prevResolve = activeInspectResolveRef.current;
            activeInspectResolveRef.current = null;
            prevResolve(null);
          }
          if (activeInspectJobIdRef.current) {
            const prevJobId = activeInspectJobIdRef.current;
            activeInspectJobIdRef.current = null;
            void fetch(`/api/v1/inspect/${prevJobId}/cancel`, { method: 'POST' }).catch(() => {});
          }
          stopInspectListeners();
          setInspectLoading(false);
          setInspectError(null);
          setPlatform(snap.platform);
          setQuery(snap.query || trimmed);
          setActiveTab(snap.tab);
          setProfile(snap.profile);
          setItems(snap.items);
          setHasMore(snap.hasMore);
          setLoadedFromSnapshotAt(snap.fetchedAt || Date.now());
          setSelectedIds(new Set());
          setSlideSelections({});
          setCacheQueryKey(buildQueryKey(snap.query || trimmed, snap.platform));
          setTabCache({
            [snap.tab]: {
              profile: snap.profile,
              items: snap.items,
              hasMore: snap.hasMore,
            },
          });
          setActiveView('studio');
          const slug =
            snap.profile?.username?.replace(/^@/, '').toLowerCase() ||
            cleanHandlePreview(snap.query || trimmed).toLowerCase() ||
            trimmed.toLowerCase();
          void upsertHistoryEntry({
            id: snap.historyId || `${snap.platform}:${slug}`,
            cacheKey: snap.cacheKey,
            query: snap.query || trimmed,
            platform: snap.platform,
            tab: snap.tab,
            username: snap.profile?.username,
            fullName: snap.profile?.fullName,
            avatarUrl: snap.profile?.profilePicUrl,
            itemCount: snap.items.length,
            lastFetchedAt: snap.fetchedAt || Date.now(),
          }).then(setHistory);
          addToast(`Restored ${snap.items.length} saved items from Supabase`, 'success');
          return;
        }
      }

      setLoadedFromSnapshotAt(null);
      void runInspect(trimmed, targetPlatform, resolvedTab);
    },
    [addToast, runInspect, stopInspectListeners]
  );

  // Deep-link launch on initial load (?jobId= from Extension or ?u=/?q= URL launch)
  useEffect(() => {
    if (deepLinkedRef.current) return;
    const params = new URLSearchParams(window.location.search);
    const jobId = params.get('jobId');
    if (jobId && jobId.trim()) {
      deepLinkedRef.current = true;
      void (async () => {
        try {
          setInspectLoading(true);
          setInspectError(null);
          const res = await fetch(`/api/v1/inspect/${encodeURIComponent(jobId.trim())}`);
          const job = (await res.json()) as InspectJobStatus & { error?: string };
          if (!res.ok) {
            throw new Error(job.error || 'Extension capture job expired or not found.');
          }
          setPlatform(job.platform);
          setActiveTab(job.tab);
          setInspectJob(job);
          setProfile(job.profile);
          setItems(job.items || []);
          setHasMore(job.hasMore);
          setLoadedFromSnapshotAt(null);
          if (job.profile?.username) {
            setQuery(`@${job.profile.username}`);
          } else if (job.items?.[0]?.url) {
            setQuery(job.items[0].url);
          }
          setTabCache({
            [job.tab]: {
              profile: job.profile,
              items: job.items || [],
              hasMore: job.hasMore,
            },
          });
          setActiveView('studio');
          addToast(`Loaded ${job.items?.length || 0} captured ${job.platform} items from Extension`, 'success');
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Failed to load extension capture.';
          setInspectError(msg);
          addToast(msg, 'error');
        } finally {
          setInspectLoading(false);
        }
      })();
      return;
    }
    const u = params.get('u') || params.get('q');
    if (u && u.trim()) {
      deepLinkedRef.current = true;
      const detected = detectPlatformFromInput(u) || 'instagram';
      void handleLoadSavedOrInspect(u, detected, defaultTabForPlatform(detected));
    }
  }, [addToast, handleLoadSavedOrInspect]);

  const handleCancelInspect = useCallback(async () => {
    inspectSeqRef.current += 1;
    batchAbortRef.current = true;
    stopInspectListeners();

    const activeJobId = activeInspectJobIdRef.current || (inspectJob?.status === 'running' ? inspectJob.jobId : null);
    activeInspectJobIdRef.current = null;

    setInspectLoading(false);
    setInspectJob((prev) =>
      prev && prev.status === 'running'
        ? { ...prev, status: 'cancelled', stageLabel: 'Cancelled by user' }
        : prev
    );
    setBatchQueue((prev) =>
      prev.map((b) => (b.status === 'running' || b.status === 'queued' ? { ...b, status: 'cancelled' } : b))
    );

    if (activeInspectResolveRef.current) {
      const resolveActive = activeInspectResolveRef.current;
      activeInspectResolveRef.current = null;
      resolveActive(
        inspectJob
          ? { ...inspectJob, status: 'cancelled', stageLabel: 'Cancelled by user' }
          : null
      );
    }

    addToast('Inspect run aborted.', 'info');

    if (activeJobId) {
      try {
        const res = await fetch(`/api/v1/inspect/${activeJobId}/cancel`, { method: 'POST' });
        if (res.ok) {
          const updated = (await res.json()) as InspectJobStatus;
          setInspectJob(updated);
        }
      } catch {
        // ignore
      }
    }
  }, [addToast, inspectJob, stopInspectListeners]);

  const handlePlatformChange = useCallback(
    (nextPlatform: PlatformType) => {
      if (nextPlatform === platform) return;
      setPlatform(nextPlatform);
      setActiveTab(defaultTabForPlatform(nextPlatform));
    },
    [platform]
  );

  const handleTabSwitch = useCallback(
    (nextTab: InspectTab) => {
      setActiveTab(nextTab);
      setSelectedIds(new Set());
      const cached = tabCache[nextTab];
      if (cached) {
        if (cached.profile) setProfile(cached.profile);
        setItems(cached.items);
        setHasMore(cached.hasMore);
        return;
      }
      if (query.trim()) {
        void fetchCloudProfileSnapshot({ platform, query, tab: nextTab }).then((snap) => {
          if (snap && (snap.profile || snap.items.length > 0)) {
            if (snap.profile) setProfile(snap.profile);
            setItems(snap.items);
            setHasMore(snap.hasMore);
            setLoadedFromSnapshotAt(snap.fetchedAt || Date.now());
            setTabCache((tc) => ({
              ...tc,
              [nextTab]: { profile: snap.profile, items: snap.items, hasMore: snap.hasMore },
            }));
            addToast(`Restored ${snap.items.length} saved ${nextTab} from Supabase`, 'info');
            return;
          }
          setLoadedFromSnapshotAt(null);
          void runInspect(query, platform, nextTab, { existingProfile: profile });
        });
      }
    },
    [addToast, platform, profile, query, runInspect, tabCache]
  );

  const handleSubmitBatch = useCallback(
    async (lines: string[]) => {
      setRecentPastedLinks((prev) => recordPastedLinksFromText(lines.join('\n'), prev).links);
      batchAbortRef.current = false;
      const queueEntries: BatchIntakeItem[] = lines.map((line, i) => ({
        id: `batch_${Date.now()}_${i}`,
        query: line,
        platform: detectPlatformFromInput(line) || platform,
        status: 'queued',
        itemsFound: 0,
      }));
      setBatchQueue(queueEntries);
      setActiveView('queue');
      addToast(`Queued ${queueEntries.length} targets`, 'info');

      for (let i = 0; i < queueEntries.length; i += 1) {
        const entry = queueEntries[i];
        if (batchAbortRef.current) {
          setBatchQueue((prev) =>
            prev.map((b, idx) => (idx >= i && b.status === 'queued' ? { ...b, status: 'cancelled' } : b))
          );
          break;
        }

        setBatchQueue((prev) =>
          prev.map((b) => (b.id === entry.id ? { ...b, status: 'running' } : b))
        );

        const job = await runInspect(
          entry.query,
          entry.platform,
          defaultTabForPlatform(entry.platform),
          { appendOnly: i > 0 }
        );

        const wasCancelled = batchAbortRef.current || job?.status === 'cancelled';

        setBatchQueue((prev) =>
          prev.map((b, idx) => {
            if (b.id === entry.id) {
              if (wasCancelled) {
                return { ...b, status: 'cancelled' };
              }
              if (!job || job.status === 'error') {
                return { ...b, status: 'error', error: job?.error || 'Failed' };
              }
              return { ...b, status: 'done', itemsFound: job.items.length };
            }
            if (wasCancelled && idx > i && b.status === 'queued') {
              return { ...b, status: 'cancelled' };
            }
            return b;
          })
        );

        if (wasCancelled) {
          break;
        }
      }
    },
    [addToast, platform, runInspect]
  );

  // Pick local directory for Direct Folder Save
  const handlePickFolder = useCallback(async (): Promise<boolean> => {
    try {
      const handle = await pickLocalDirectory();
      setDirHandle(handle);
      await saveDirectoryHandle(handle);
      addToast(`Save folder set to "${handle.name}"`, 'success');
      return true;
    } catch (err) {
      if (err instanceof Error && err.name === 'AbortError') {
        addToast(
          'Folder not linked — Chrome blocks top-level Downloads, Desktop, or Documents. Pick/create a subfolder (e.g. Videos/Exports), or just click Auto-Save to save directly to Downloads.',
          'info'
        );
        return false;
      }
      if (isDirectoryPickerBlockedError(err)) {
        addToast(
          'Folder picker blocked here — downloads will save automatically to your browser Downloads folder or as Streaming ZIP.',
          'info'
        );
        return false;
      }
      addToast(err instanceof Error ? err.message : 'Folder picker unavailable.', 'error');
      return false;
    }
  }, [addToast]);

  const handleClearFolder = useCallback(async () => {
    await clearDirectoryHandle();
    setDirHandle(null);
    addToast('Cleared saved local folder.', 'info');
  }, [addToast]);

  // Detect any partially cached chunk downloads persisted across refreshes
  useEffect(() => {
    let cancelled = false;
    const readyUrls = downloadJobs
      .filter((j) => j.status === 'ready' && j.downloadUrl)
      .map((j) => ({ key: j.jobId, url: j.downloadUrl! }));
    if (readyUrls.length === 0) return;

    void Promise.all(
      readyUrls.map(async ({ key, url }) => {
        const cached = await getCachedDownloadProgress(url);
        return { key, cached };
      })
    ).then((results) => {
      if (cancelled) return;
      setCachedProgress((prev) => {
        const next = { ...prev };
        for (const { key, cached } of results) {
          if (cached && cached.loaded > 0 && cached.loaded < cached.total) {
            next[key] = { loaded: cached.loaded, total: cached.total };
          } else {
            delete next[key];
          }
        }
        return next;
      });
    });

    return () => {
      cancelled = true;
    };
  }, [downloadJobs]);

  const pauseChunkedSave = useCallback((key: string) => {
    const ctrl = dlControllersRef.current.get(key);
    if (ctrl) {
      ctrl.abort();
      dlControllersRef.current.delete(key);
    }
  }, []);

  const clearCachedForJob = useCallback(async (key: string, url: string) => {
    await clearCachedDownload(url);
    setCachedProgress((prev) => {
      const next = { ...prev };
      delete next[key];
      return next;
    });
  }, []);

  const runChunkedSave = useCallback(
    async (
      key: string,
      url: string,
      fileName: string,
      expectedSize?: number,
      freshStart = false,
      isAuto = false
    ) => {
      if (dlControllersRef.current.has(key)) return;
      const ctrl = new AbortController();
      dlControllersRef.current.set(key, ctrl);

      setDlErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      const prior = !freshStart ? cachedProgress[key] : undefined;
      setDlProgress((prev) => ({
        ...prev,
        [key]: {
          loaded: prior?.loaded || 0,
          total: prior?.total || expectedSize || 0,
          resumed: Boolean(prior),
        },
      }));
      if (isAuto) {
        addToast(`Saving ${fileName} straight to your Files / Downloads…`, 'info');
      }

      try {
        await downloadFileChunked(url, fileName, {
          expectedSize,
          signal: ctrl.signal,
          freshStart,
          onProgress: (loaded, total, resumed, speedBps) => {
            setDlProgress((prev) => ({ ...prev, [key]: { loaded, total, resumed, speedBps } }));
            if (loaded > 0 && loaded < total) {
              setCachedProgress((prev) => ({ ...prev, [key]: { loaded, total } }));
            }
          },
        });
        setCachedProgress((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
        setDlSavedKeys((prev) => ({ ...prev, [key]: true }));
        addToast(`Saved ${fileName} to your Files / Downloads!`, 'success');
      } catch (err) {
        const isPaused = err instanceof Error && err.name === 'AbortError';
        const isNetworkDrop = err instanceof Error && err.name === 'NetworkRetryError';
        if (isPaused || isNetworkDrop) {
          const cached = await getCachedDownloadProgress(url);
          if (cached && cached.loaded > 0) {
            setCachedProgress((prev) => ({
              ...prev,
              [key]: { loaded: cached.loaded, total: cached.total },
            }));
          }
          const msg = isNetworkDrop
            ? `${err.message} Progress saved — tap Resume ZIP to continue.`
            : 'Paused — tap Resume ZIP to continue from where it stopped.';
          setDlErrors((prev) => ({ ...prev, [key]: msg }));
          if (isNetworkDrop) addToast(msg, 'error');
        } else {
          const msg =
            err instanceof Error
              ? err.message
              : 'Download interrupted. Tap Resume ZIP to continue.';
          setDlErrors((prev) => ({ ...prev, [key]: msg }));
          addToast(msg, 'error');
        }
      } finally {
        dlControllersRef.current.delete(key);
        setDlProgress((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [addToast, cachedProgress]
  );

  const runShareFile = useCallback(
    async (key: string, url: string, fileName: string, expectedSize?: number) => {
      // Step 2: If already downloaded & verified, invoke navigator.share synchronously inside this fresh user tap
      const prepared = preparedSharesRef.current.get(key);
      if (prepared) {
        const shareResult = await shareBlobIfSupported(prepared.blob, prepared.fileName);
        if (shareResult === 'shared') {
          preparedSharesRef.current.delete(key);
          setReadyShareKeys((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          setDlSavedKeys((prev) => ({ ...prev, [key]: true }));
          addToast(`Shared ${prepared.fileName} to Files!`, 'success');
        } else if (shareResult === 'cancelled') {
          addToast('Share cancelled — tap again anytime or use Download Full ZIP.', 'info');
        } else {
          preparedSharesRef.current.delete(key);
          setReadyShareKeys((prev) => {
            const next = { ...prev };
            delete next[key];
            return next;
          });
          triggerBrowserBlobDownload(prepared.blob, prepared.fileName);
          setDlSavedKeys((prev) => ({ ...prev, [key]: true }));
          addToast(`Saved ${prepared.fileName} to Downloads`, 'success');
        }
        return;
      }

      // Step 1: Download & verify in phone-safe chunks first so user activation never expires mid-fetch
      if (dlControllersRef.current.has(key)) return;
      const ctrl = new AbortController();
      dlControllersRef.current.set(key, ctrl);

      setDlErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setDlProgress((prev) => ({
        ...prev,
        [key]: { loaded: 0, total: expectedSize || 0, resumed: false, speedBps: 0 },
      }));

      try {
        const blob = await downloadFileChunked(url, fileName, {
          expectedSize,
          signal: ctrl.signal,
          returnBlob: true,
          onProgress: (loaded, total, resumed, speedBps) => {
            setDlProgress((prev) => ({ ...prev, [key]: { loaded, total, resumed, speedBps } }));
          },
        });
        if (!blob) return;
        preparedSharesRef.current.set(key, { blob, fileName });
        setReadyShareKeys((prev) => ({ ...prev, [key]: true }));
        addToast(`Ready! Tap "Tap to Open Share Sheet" to save ${fileName} to Files.`, 'success');
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          addToast('Share paused — progress saved.', 'info');
        } else {
          const msg = err instanceof Error ? err.message : 'Could not prepare file to share.';
          setDlErrors((prev) => ({ ...prev, [key]: msg }));
          addToast(msg, 'error');
        }
      } finally {
        dlControllersRef.current.delete(key);
        setDlProgress((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [addToast]
  );

  const runSaveToDiskPicker = useCallback(
    async (key: string, url: string, fileName: string, expectedSize?: number) => {
      if (dlControllersRef.current.has(key)) return;
      const ctrl = new AbortController();
      dlControllersRef.current.set(key, ctrl);

      setDlErrors((prev) => {
        const next = { ...prev };
        delete next[key];
        return next;
      });
      setDlProgress((prev) => ({
        ...prev,
        [key]: { loaded: 0, total: expectedSize || 0, resumed: false, speedBps: 0 },
      }));

      try {
        const saved = await downloadViaSaveFilePicker(url, fileName, {
          expectedSize,
          signal: ctrl.signal,
          onProgress: (loaded, total, resumed, speedBps) => {
            setDlProgress((prev) => ({ ...prev, [key]: { loaded, total, resumed, speedBps } }));
          },
        });
        if (saved) {
          setDlSavedKeys((prev) => ({ ...prev, [key]: true }));
          addToast(`Saved ${fileName} directly to disk!`, 'success');
        }
      } catch (err) {
        if (err instanceof Error && err.name === 'AbortError') {
          return;
        }
        const msg = err instanceof Error ? err.message : 'Direct disk save failed.';
        setDlErrors((prev) => ({ ...prev, [key]: msg }));
        addToast(msg, 'error');
      } finally {
        dlControllersRef.current.delete(key);
        setDlProgress((prev) => {
          const next = { ...prev };
          delete next[key];
          return next;
        });
      }
    },
    [addToast]
  );

  const runSaveAllParts = useCallback(
    async (
      jobId: string,
      parts: ArchivePart[],
      opts?: { modeKey?: string; onlyMissing?: boolean }
    ) => {
      if (parts.length === 0) return;
      partsBatchAbortRef.current?.abort();
      const ctrl = new AbortController();
      partsBatchAbortRef.current = ctrl;
      setSavingAllPartsJobId(jobId);

      const modeKey = opts?.modeKey || '10v';
      const mappedItems = parts.map((part) => ({
        key: `${jobId}:part:${modeKey}:${part.index}`,
        url: part.url,
        fileName: part.fileName,
        expectedSize: part.estimatedSize || undefined,
      }));
      const alreadySaved = new Set<string>();
      if (opts?.onlyMissing) {
        for (const it of mappedItems) {
          if (dlSavedKeys[it.key]) alreadySaved.add(it.key);
        }
      }
      const pendingCount = mappedItems.filter((it) => !alreadySaved.has(it.key)).length;
      if (pendingCount === 0) {
        setSavingAllPartsJobId(null);
        addToast(`All ${parts.length} ZIP parts are already saved!`, 'success');
        return;
      }

      const totalVideos = parts.reduce((sum, p) => sum + (p.entryCount || 0), 0);
      let folderHandle: FileSystemDirectoryHandleLike | null = null;
      if (!isMobileDevice() && dirHandle) {
        const permitted = await ensureDirectoryPermission(dirHandle, false).catch(() => false);
        if (permitted) folderHandle = dirHandle;
      }

      addToast(
        folderHandle
          ? `Auto-saving ${pendingCount} verified ZIP parts (${totalVideos} files) straight to your folder…`
          : `Auto-saving ${pendingCount} verified ZIP parts (${totalVideos} files) in order…`,
        'info'
      );

      try {
        const result = await downloadZipPartsSequentially(mappedItems, {
          signal: ctrl.signal,
          alreadySavedKeys: alreadySaved,
          maxRetriesPerPart: 2,
          targetDirectoryHandle: folderHandle,
          onItemStart: (item) => {
            setDlErrors((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
            setDlProgress((prev) => ({
              ...prev,
              [item.key]: { loaded: 0, total: item.expectedSize || 0, resumed: false, speedBps: 0 },
            }));
          },
          onItemProgress: (item, loaded, total, speedBps) => {
            setDlProgress((prev) => ({
              ...prev,
              [item.key]: { loaded, total, resumed: false, speedBps },
            }));
          },
          onItemRetry: (item, attempt, maxAttempts) => {
            setDlErrors((prev) => ({
              ...prev,
              [item.key]: `Retrying (${attempt + 1}/${maxAttempts})…`,
            }));
          },
          onItemSaved: (item) => {
            setDlSavedKeys((prev) => ({ ...prev, [item.key]: true }));
            setDlErrors((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
            setDlProgress((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
          },
          onItemError: (item, message) => {
            setDlErrors((prev) => ({ ...prev, [item.key]: message }));
            setDlProgress((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
          },
        });

        const totalSavedNow = result.saved + result.skipped;
        if (result.cancelled) {
          addToast(
            `Paused after saving ${totalSavedNow}/${parts.length} ZIP parts. Tap Retry Missing to finish.`,
            'info'
          );
        } else {
          addToast(
            result.failed > 0
              ? `Saved ${totalSavedNow}/${parts.length} ZIP parts (${result.failed} failed — tap Retry Missing Parts).`
              : `All ${totalSavedNow}/${parts.length} ZIP parts saved (${totalVideos} files total)!`,
            result.failed > 0 ? 'info' : 'success'
          );
        }
      } finally {
        if (partsBatchAbortRef.current === ctrl) {
          partsBatchAbortRef.current = null;
        }
        setSavingAllPartsJobId((prev) => (prev === jobId ? null : prev));
      }
    },
    [addToast, dirHandle, dlSavedKeys]
  );

  const autoSaveCompletedZipJob = useCallback(
    async (job: DownloadJobStatus) => {
      if (!job.downloadUrl) return;
      const fileCount = job.zipEntryCount || job.totalFiles || 0;
      const isLargeZip =
        job.fileName.toLowerCase().endsWith('.zip') &&
        (fileCount > 10 || job.bytesDownloaded > 20 * 1024 * 1024);

      if (isLargeZip) {
        if (isMobileDevice()) {
          addToast(
            `${job.fileName} ready (${fileCount} files)! Tap "Auto-Save All Parts (10 Videos Each)" in Queue to save every file in order.`,
            'success'
          );
          return;
        }
        try {
          const res = await fetch(`/api/v1/download/${job.jobId}/parts?entriesPerPart=10`, {
            credentials: 'include',
          });
          const data = (await res.json()) as { parts?: ArchivePart[] };
          if (res.ok && Array.isArray(data.parts) && data.parts.length > 1) {
            await runSaveAllParts(job.jobId, data.parts, { modeKey: '10v', onlyMissing: true });
            return;
          }
        } catch {
          // Fall back to single full archive download below
        }
      }

      if (isMobileDevice()) {
        addToast(
          `${job.fileName} verified & ready! Tap Download Full ZIP or Share to Files.`,
          'success'
        );
      } else {
        void runChunkedSave(
          job.jobId,
          job.downloadUrl,
          job.fileName,
          job.bytesDownloaded || undefined,
          false,
          true
        );
      }
    },
    [addToast, runChunkedSave, runSaveAllParts]
  );

  const runSaveAllEntries = useCallback(
    async (jobId: string, entries: ArchiveEntry[]) => {
      if (entries.length === 0) return;
      const ctrl = new AbortController();
      addToast(`Saving ${entries.length} videos sequentially…`, 'info');
      const result = await downloadZipPartsSequentially(
        entries.map((entry) => ({
          key: `${jobId}:${entry.index}`,
          url: entry.url,
          fileName: entry.fileName,
          expectedSize: entry.size || undefined,
        })),
        {
          signal: ctrl.signal,
          onItemStart: (item) => {
            setDlErrors((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
            setDlProgress((prev) => ({
              ...prev,
              [item.key]: { loaded: 0, total: item.expectedSize || 0, resumed: false, speedBps: 0 },
            }));
          },
          onItemProgress: (item, loaded, total, speedBps) => {
            setDlProgress((prev) => ({ ...prev, [item.key]: { loaded, total, resumed: false, speedBps } }));
          },
          onItemSaved: (item) => {
            setDlSavedKeys((prev) => ({ ...prev, [item.key]: true }));
            setDlProgress((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
          },
          onItemError: (item, message) => {
            setDlErrors((prev) => ({ ...prev, [item.key]: message }));
            setDlProgress((prev) => {
              const next = { ...prev };
              delete next[item.key];
              return next;
            });
          },
        }
      );
      addToast(
        result.failed > 0
          ? `Saved ${result.saved}/${entries.length} videos (${result.failed} failed — retry individually).`
          : `Saved all ${result.saved} videos to Files / Downloads!`,
        result.failed > 0 ? 'info' : 'success'
      );
    },
    [addToast]
  );

  // Subscribe to Server ZIP SSE and auto-save directly to phone/computer Files as soon as ready
  const watchDownloadJob = useCallback(
    (initialJob: DownloadJobStatus, sourceItems: InstagramMediaItem[], options: DownloadOptions) => {
      if (downloadWatcherActiveRef.current.has(initialJob.jobId)) return;
      downloadWatcherActiveRef.current.add(initialJob.jobId);
      let finished = false;
      let pollTimer: number | null = null;

      const handleTerminal = (finalJob: DownloadJobStatus) => {
        if (finished) return;
        finished = true;
        downloadWatcherActiveRef.current.delete(initialJob.jobId);
        if (pollTimer) {
          window.clearInterval(pollTimer);
          pollTimer = null;
        }
        const es = downloadEsMapRef.current.get(initialJob.jobId);
        if (es) {
          es.close();
          downloadEsMapRef.current.delete(initialJob.jobId);
        }

        if (finalJob.status === 'ready') {
          const failedIds = new Set((finalJob.failures || []).map((f) => f.itemId));
          const succeeded = sourceItems.filter((it) => !failedIds.has(it.id));
          if (succeeded.length > 0 && !options.metadataOnly) {
            void recordDownloadedAndSync(succeeded, options.destination || 'zip', options.slideSelections).then(
              setDownloaded
            );
          } else if (!options.metadataOnly) {
            void fetchCloudBootstrap().then(async (cloud) => {
              if (cloud && cloud.configured && cloud.connected) {
                const merged = await mergeCloudStudioData({
                  history: cloud.history,
                  bookmarks: cloud.bookmarks,
                  downloaded: cloud.downloaded,
                });
                setDownloaded(merged.downloaded);
              }
            });
          }
          const shouldAutoSave =
            Boolean(finalJob.downloadUrl) &&
            pendingAutoSaveRef.current.has(finalJob.jobId) &&
            !autoSavedJobsRef.current.has(finalJob.jobId);
          if (shouldAutoSave) {
            pendingAutoSaveRef.current.delete(finalJob.jobId);
            autoSavedJobsRef.current.add(finalJob.jobId);
            void autoSaveCompletedZipJob(finalJob);
          } else {
            addToast(
              finalJob.failedFiles > 0
                ? `${finalJob.fileName} ready (${finalJob.failedFiles} failed — tap Retry Failed).`
                : `${finalJob.fileName} ready — tap Download ZIP or Save Individually.`,
              finalJob.failedFiles > 0 ? 'info' : 'success'
            );
          }
        } else if (finalJob.status === 'error') {
          addToast(finalJob.error || 'Archive paused — tap Resume Export to continue.', 'error');
        } else if (finalJob.status === 'cancelled') {
          pendingAutoSaveRef.current.delete(initialJob.jobId);
          addToast(`${finalJob.fileName} cancelled.`, 'info');
        }
      };

      const applyUpdate = (updated: DownloadJobStatus) => {
        setDownloadJobs((prev) => {
          const exists = prev.some((j) => j.jobId === updated.jobId);
          return exists
            ? prev.map((j) => (j.jobId === updated.jobId ? updated : j))
            : [updated, ...prev];
        });
        if (updated.status === 'ready' || updated.status === 'error' || updated.status === 'cancelled') {
          handleTerminal(updated);
        }
      };

      const startPoll = () => {
        if (pollTimer || finished) return;
        pollTimer = window.setInterval(async () => {
          try {
            const res = await fetch(`/api/v1/download/${initialJob.jobId}`);
            if (!res.ok) return;
            const data = (await res.json()) as DownloadJobStatus;
            applyUpdate(data);
          } catch {
            // ignore
          }
        }, 800);
      };

      if (typeof EventSource !== 'undefined') {
        const es = new EventSource(`/api/v1/download/${initialJob.jobId}/events`);
        downloadEsMapRef.current.set(initialJob.jobId, es);
        es.onmessage = (ev) => {
          try {
            const parsed = JSON.parse(ev.data) as DownloadJobStatus;
            applyUpdate(parsed);
          } catch {
            // ignore
          }
        };
        es.onerror = () => {
          es.close();
          downloadEsMapRef.current.delete(initialJob.jobId);
          if (!finished) startPoll();
        };
      } else {
        startPoll();
      }
    },
    [addToast, runChunkedSave]
  );

  // Resume live progress tracking for any active server ZIP jobs recovered after a page refresh
  useEffect(() => {
    for (const job of downloadJobs) {
      if (job.destination !== 'zip') continue;
      if (job.status !== 'processing' && job.status !== 'queued') continue;
      if (downloadWatcherActiveRef.current.has(job.jobId)) continue;
      if (!/^[a-f0-9-]+$/i.test(job.jobId)) continue;
      // Still running in this session — auto-save straight to Files once finished
      pendingAutoSaveRef.current.add(job.jobId);
      watchDownloadJob(
        job,
        jobItemsRef.current.get(job.jobId) || [],
        jobOptionsRef.current.get(job.jobId) || {
          destination: 'zip',
          quality: 'original',
          organizeFolders: true,
          includeCaptions: false,
          includeMetadata: false,
          includeCsv: false,
          metadataOnly: false,
          zipName: job.fileName.replace(/\.zip$/i, '') || 'media_archive',
        }
      );
    }
  }, [downloadJobs, watchDownloadJob]);

  const handleSaveToCloud = useCallback(
    async (
      rawItems: InstagramMediaItem[],
      skipDuplicates = true,
      overrides?: Partial<Pick<DownloadOptions, 'ytQuality' | 'ytFormat' | 'mastering'>>
    ) => {
      if (rawItems.length === 0) {
        addToast('Select at least one video to save to Cloud Vault.', 'info');
        return;
      }
      setExportDrawerOpen(false);
      setIsStartingExport(true);
      try {
        const res = await fetch('/api/v1/vault/save', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            items: rawItems,
            skipDuplicates,
            ytQuality: overrides?.ytQuality ?? settings.ytQuality,
            ytFormat: overrides?.ytFormat ?? settings.ytFormat,
            mastering: overrides?.mastering ?? settings.mastering,
          }),
        });
        const data = (await res.json()) as { jobId?: string; totalItems?: number; error?: string };
        if (!res.ok) {
          throw new Error(data.error || 'Failed to start Cloud Vault upload');
        }
        setActiveView('vault');
        addToast(
          `Saving ${data.totalItems ?? rawItems.length} item${(data.totalItems ?? rawItems.length) === 1 ? '' : 's'} to Cloud Vault…`,
          'success'
        );
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Failed to save to Cloud Vault', 'error');
      } finally {
        setIsStartingExport(false);
      }
    },
    [addToast, settings.mastering, settings.ytFormat, settings.ytQuality]
  );

  // Unified Export Dispatcher (Direct Folder vs Streaming ZIP vs Cloud Vault vs Metadata)
  const startExport = useCallback(
    async (rawItems: InstagramMediaItem[], options: DownloadOptions, skipDuplicates: boolean) => {
      if (options.destination === 'cloud') {
        await handleSaveToCloud(rawItems, skipDuplicates, {
          ytQuality: options.ytQuality,
          ytFormat: options.ytFormat,
          mastering: options.mastering,
        });
        return;
      }

      const targetItems = skipDuplicates
        ? rawItems.filter((it) => !downloadedMap.has(getDownloadedKey(it)))
        : rawItems;

      if (targetItems.length === 0) {
        addToast('All selected items are already in your Archived Registry.', 'info');
        return;
      }

      setExportDrawerOpen(false);
      const effectiveOptions: DownloadOptions = { ...options, skipDuplicates };

      if (effectiveOptions.destination === 'folder') {
        let activeHandle: FileSystemDirectoryHandleLike | null = null;
        if (dirHandle && isFileSystemAccessSupported()) {
          const granted = await ensureDirectoryPermission(dirHandle, true);
          if (granted) {
            activeHandle = dirHandle;
          }
        }

        const jobId = `folder_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
        const controller = new AbortController();
        folderAbortMapRef.current.set(jobId, controller);
        jobItemsRef.current.set(jobId, targetItems);
        jobOptionsRef.current.set(jobId, effectiveOptions);

        const usingCustomFolder = Boolean(activeHandle);
        const seedJob: DownloadJobStatus = {
          jobId,
          status: 'processing',
          destination: 'folder',
          totalItems: targetItems.length,
          processedItems: 0,
          totalFiles: targetItems.length,
          processedFiles: 0,
          failedFiles: 0,
          bytesDownloaded: 0,
          speedBps: 0,
          percent: 2,
          currentLabel: usingCustomFolder
            ? `Preparing automatic save to "${activeHandle!.name}"…`
            : 'Preparing automatic Downloads save…',
          fileName: usingCustomFolder
            ? `${activeHandle!.name}/${effectiveOptions.zipName}`
            : `Downloads/${effectiveOptions.zipName}`,
          createdAt: Date.now(),
        };

        setDownloadJobs((prev) => [seedJob, ...prev]);
        setActiveView('queue');

        if (!usingCustomFolder && targetItems.length > 1) {
          addToast(
            'Auto-saving mastered files straight to your Downloads folder (if Chrome prompts to allow multiple files, click Allow).',
            'info'
          );
        }

        try {
          const result = activeHandle
            ? await runDirectFolderSave(activeHandle, targetItems, effectiveOptions, {
                jobId,
                signal: controller.signal,
                onUpdate: (updated) => {
                  setDownloadJobs((prev) => prev.map((j) => (j.jobId === jobId ? updated : j)));
                },
                onItemsResolved: (resolvedMap) => {
                  Object.entries(resolvedMap).forEach(([id, url]) => applyResolvedStreamUrl(id, url));
                },
              })
            : await runDirectBrowserDownloads(targetItems, effectiveOptions, {
                jobId,
                signal: controller.signal,
                onUpdate: (updated) => {
                  setDownloadJobs((prev) => prev.map((j) => (j.jobId === jobId ? updated : j)));
                },
                onItemsResolved: (resolvedMap) => {
                  Object.entries(resolvedMap).forEach(([id, url]) => applyResolvedStreamUrl(id, url));
                },
              });

          if (result.succeededItems.length > 0 && !effectiveOptions.metadataOnly) {
            const nextRecs = await recordDownloadedAndSync(
              result.succeededItems,
              'folder',
              effectiveOptions.slideSelections
            );
            setDownloaded(nextRecs);
          }

          if (result.status.status === 'ready') {
            addToast(result.status.currentLabel, result.status.failedFiles > 0 ? 'info' : 'success');
          }
        } catch (err) {
          const msg = err instanceof Error ? err.message : 'Direct save failed.';
          setDownloadJobs((prev) =>
            prev.map((j) =>
              j.jobId === jobId ? { ...j, status: 'error', error: msg, currentLabel: 'Failed' } : j
            )
          );
          addToast(msg, 'error');
        } finally {
          folderAbortMapRef.current.delete(jobId);
        }
        return;
      }

      // Server Streaming ZIP or Metadata Export
      if (exportStartLockRef.current) return;
      exportStartLockRef.current = true;
      setIsStartingExport(true);
      try {
        const res = await fetch('/api/v1/download/start', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items: targetItems, options: effectiveOptions }),
        });
        const job = (await res.json()) as DownloadJobStatus & { error?: string };
        if (!res.ok) {
          throw new Error(job.error || 'Failed to start export job.');
        }

        jobItemsRef.current.set(job.jobId, targetItems);
        jobOptionsRef.current.set(job.jobId, effectiveOptions);
        pendingAutoSaveRef.current.add(job.jobId);
        autoSavedJobsRef.current.delete(job.jobId);
        setDownloadJobs((prev) => [job, ...prev]);
        setActiveView('queue');
        if (job.skippedDuplicates && job.skippedDuplicates > 0) {
          addToast(
            `Skipped ${job.skippedDuplicates} already-downloaded items from Supabase.`,
            'info'
          );
        }
        if (job.status === 'ready' && job.downloadUrl) {
          pendingAutoSaveRef.current.delete(job.jobId);
          autoSavedJobsRef.current.add(job.jobId);
          void autoSaveCompletedZipJob(job);
        } else if (job.status === 'ready') {
          pendingAutoSaveRef.current.delete(job.jobId);
          addToast(job.currentLabel, 'info');
        } else {
          watchDownloadJob(job, targetItems, effectiveOptions);
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Export failed.', 'error');
      } finally {
        exportStartLockRef.current = false;
        setIsStartingExport(false);
      }
    },
    [addToast, applyResolvedStreamUrl, dirHandle, downloadedMap, handleSaveToCloud, runChunkedSave, watchDownloadJob]
  );

  const handleQuickExportFromDock = useCallback(() => {
    const defaultZipName = cleanHandlePreview(profile?.username || query || platform || 'media_archive');
    const options: DownloadOptions = {
      platform,
      destination: settings.defaultDestination,
      quality: 'original',
      organizeFolders: settings.organizeFolders,
      pathTemplate: settings.pathTemplate,
      slideSelections,
      includeCaptions: settings.includeCaptions,
      includeMetadata: settings.includeMetadata,
      includeCsv: settings.defaultDestination === 'metadata' ? true : settings.includeCsv,
      metadataOnly: settings.defaultDestination === 'metadata',
      zipName: defaultZipName || 'media_archive',
      ytFormat: settings.ytFormat,
      ytQuality: settings.ytQuality,
      includeThumbnails: settings.includeThumbnails,
      includeSubtitles: settings.includeSubtitles,
      tiktokAudioOnly: settings.tiktokAudioOnly,
      includeSounds: settings.includeSounds,
      mastering: settings.mastering,
    };
    void startExport(selectedItems, options, settings.skipDuplicates);
  }, [platform, profile?.username, query, selectedItems, settings, slideSelections, startExport]);

  const saveResolvedMediaWithMastering = useCallback(
    async (item: InstagramMediaItem, finalUrl: string, filename: string, ext: string) => {
      const cleanExt = ext.replace(/^\.+/, '').toLowerCase();
      const isImageOrAudio = ['jpg', 'jpeg', 'png', 'webp', 'mp3', 'm4a', 'aac', 'wav', 'ogg', 'flac'].includes(
        cleanExt
      );
      const fullProcessingActive = settings.mastering.enabled === true;
      const masteringActive = fullProcessingActive
        ? true
        : !isImageOrAudio &&
          settings.mastering.audioMode !== undefined &&
          settings.mastering.audioMode !== 'original';

      let mediaResponse: Response | null = null;
      if (masteringActive) {
        addToast(
          fullProcessingActive
            ? `Mastering ${filename}…`
            : `Removing voice (100% original video) · ${filename}…`,
          'info'
        );
        mediaResponse = await fetchVerifiedNonHtmlResponse('/api/v1/media/master', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            url: finalUrl,
            ext,
            filename,
            subtitlesText: item.subtitlesText,
            mastering: settings.mastering,
            seedIndex: Math.floor(Math.random() * 1000),
          }),
        });
      }

      if (settings.defaultDestination === 'folder' && dirHandle && isFileSystemAccessSupported()) {
        const granted = await ensureDirectoryPermission(dirHandle, true);
        if (granted) {
          const resToWrite = mediaResponse ?? (await fetchVerifiedNonHtmlResponse(proxyMediaUrl(finalUrl)));
          const subfolder = cleanHandlePreview(profile?.username || item.ownerUsername || item.channelName || query || platform || 'media');
          await writeBlobOrResponseToFolder(dirHandle, subfolder || null, filename, resToWrite);
          const nextRecs = await recordDownloadedAndSync([item], 'folder');
          setDownloaded(nextRecs);
          addToast(`Saved ${filename} to "${dirHandle.name}/${subfolder || ''}"`, 'success');
          return;
        }
      }

      const verifiedRes = mediaResponse ?? (await fetchVerifiedNonHtmlResponse(proxyMediaUrl(finalUrl)));
      const blob = await verifiedRes.blob();
      await assertNonHtmlBlob(blob, filename);
      triggerBrowserBlobDownload(blob, filename);

      const nextRecs = await recordDownloadedAndSync([item], 'single');
      setDownloaded(nextRecs);
      addToast(`Saved ${filename} to Downloads`, 'success');
    },
    [
      addToast,
      dirHandle,
      platform,
      profile?.username,
      query,
      recordDownloadedAndSync,
      settings.defaultDestination,
      settings.mastering,
    ]
  );

  const handleQuickDownloadSingle = useCallback(
    async (item: InstagramMediaItem) => {
      try {
        let url = item.downloadUrl || item.videoUrl;
        if (item.platform === 'youtube' && !url) {
          addToast('Resolving YouTube stream…', 'info');
          const res = await fetch('/api/v1/youtube/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item, quality: settings.ytQuality, format: settings.ytFormat }),
          });
          const data = (await res.json()) as { downloadUrl?: string; error?: string };
          if (!res.ok || !data.downloadUrl) throw new Error(data.error || 'Could not resolve stream');
          url = data.downloadUrl;
          applyResolvedStreamUrl(item.id, url);
        } else if (item.platform === 'tiktok' && item.slides.length === 0 && !url) {
          addToast('Resolving watermark-free TikTok stream…', 'info');
          const res = await fetch('/api/v1/tiktok/resolve', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({ item }),
          });
          const data = (await res.json()) as { downloadUrl?: string; error?: string };
          if (!res.ok || !data.downloadUrl) throw new Error(data.error || 'Could not resolve stream');
          url = data.downloadUrl;
          applyResolvedStreamUrl(item.id, url);
        }

        if (!url && item.slides.length > 0) {
          // Multi-slide quick download sends straight to automatic Export pipeline
          const opts: DownloadOptions = {
            platform: item.platform,
            destination: settings.defaultDestination === 'metadata' ? 'zip' : settings.defaultDestination,
            quality: 'original',
            organizeFolders: settings.organizeFolders,
            pathTemplate: settings.pathTemplate,
            slideSelections,
            includeCaptions: false,
            includeMetadata: false,
            includeCsv: false,
            metadataOnly: false,
            zipName: `${item.shortcode}_slides`,
            mastering: settings.mastering,
          };
          await startExport([item], opts, false);
          return;
        }

        const finalUrl = url || item.displayUrl;
        if (!finalUrl) throw new Error('No downloadable media URL found.');
        const ext =
          item.platform === 'youtube'
            ? settings.ytFormat
            : item.type === 'video' || item.type === 'short'
              ? 'mp4'
              : 'jpg';
        const filename = `${item.shortcode}.${ext}`;

        await saveResolvedMediaWithMastering(item, finalUrl, filename, ext);
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Quick download failed.', 'error');
      }
    },
    [
      addToast,
      applyResolvedStreamUrl,
      saveResolvedMediaWithMastering,
      settings.defaultDestination,
      settings.mastering,
      settings.organizeFolders,
      settings.pathTemplate,
      settings.ytFormat,
      settings.ytQuality,
      slideSelections,
      startExport,
    ]
  );

  // Selection with Shift+Click range
  const handleToggleSelect = useCallback(
    (id: string, shiftKey: boolean) => {
      setSelectedIds((prev) => {
        const next = new Set(prev);
        if (shiftKey && lastSelectedIdRef.current) {
          const anchorIdx = filteredItems.findIndex((it) => it.id === lastSelectedIdRef.current);
          const targetIdx = filteredItems.findIndex((it) => it.id === id);
          if (anchorIdx !== -1 && targetIdx !== -1) {
            const [start, end] = anchorIdx < targetIdx ? [anchorIdx, targetIdx] : [targetIdx, anchorIdx];
            const shouldSelect = !prev.has(id);
            for (let i = start; i <= end; i += 1) {
              if (shouldSelect) next.add(filteredItems[i].id);
              else next.delete(filteredItems[i].id);
            }
            lastSelectedIdRef.current = id;
            return next;
          }
        }
        if (next.has(id)) next.delete(id);
        else next.add(id);
        lastSelectedIdRef.current = id;
        return next;
      });
    },
    [filteredItems]
  );

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target?.tagName === 'INPUT' || target?.tagName === 'TEXTAREA' || target?.isContentEditable;

      if (e.key === '/' && !isTyping && activeView === 'studio') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'a' && !isTyping && activeView === 'studio') {
        if (filteredItems.length > 0) {
          e.preventDefault();
          setSelectedIds(new Set(filteredItems.map((it) => it.id)));
        }
      } else if (e.key === 'Escape') {
        if (inspectedItem) {
          setInspectedItem(null);
        } else if (exportDrawerOpen) {
          setExportDrawerOpen(false);
        } else if (selectedIds.size > 0 && !isTyping) {
          setSelectedIds(new Set());
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [activeView, exportDrawerOpen, filteredItems, inspectedItem, selectedIds.size]);

  const handleCopyText = useCallback(
    async (text: string, label = 'Text') => {
      try {
        await navigator.clipboard.writeText(text);
        addToast(`${label} copied to clipboard`, 'success');
      } catch {
        addToast('Clipboard copy failed', 'error');
      }
    },
    [addToast]
  );

  const handleCancelDownload = useCallback(async (jobId: string) => {
    const folderCtrl = folderAbortMapRef.current.get(jobId);
    if (folderCtrl) {
      folderCtrl.abort();
      return;
    }
    try {
      const res = await fetch(`/api/v1/download/${jobId}/cancel`, { method: 'POST' });
      if (res.ok) {
        const updated = (await res.json()) as DownloadJobStatus;
        setDownloadJobs((prev) => prev.map((j) => (j.jobId === jobId ? updated : j)));
      }
    } catch {
      // ignore
    }
  }, []);

  const handleRetryFailed = useCallback(
    async (job: DownloadJobStatus) => {
      if (/^[a-f0-9-]+$/i.test(job.jobId)) {
        try {
          const res = await fetch(`/api/v1/download/${job.jobId}/resume`, { method: 'POST' });
          const data = (await res.json()) as DownloadJobStatus & { error?: string };
          if (!res.ok) {
            throw new Error(data.error || 'Could not resume this export.');
          }
          setDownloadJobs((prev) => prev.map((j) => (j.jobId === data.jobId ? data : j)));
          pendingAutoSaveRef.current.add(data.jobId);
          autoSavedJobsRef.current.delete(data.jobId);
          const resumedFrom = data.resumedFromFiles || 0;
          addToast(
            resumedFrom > 0
              ? `Resuming ${data.fileName} from ${resumedFrom}/${data.totalFiles} saved files…`
              : `Resuming ${data.fileName}…`,
            'info'
          );
          watchDownloadJob(
            data,
            jobItemsRef.current.get(data.jobId) || [],
            jobOptionsRef.current.get(data.jobId) || {
              destination: 'zip',
              quality: 'original',
              organizeFolders: true,
              includeCaptions: false,
              includeMetadata: false,
              includeCsv: false,
              metadataOnly: false,
              zipName: data.fileName.replace(/\.zip$/i, '') || 'media_archive',
            }
          );
        } catch (err) {
          addToast(err instanceof Error ? err.message : 'Failed to resume export.', 'error');
        }
        return;
      }

      const sourceItems = jobItemsRef.current.get(job.jobId);
      const sourceOptions = jobOptionsRef.current.get(job.jobId);
      if (!sourceItems || !sourceOptions) {
        addToast('Original job items are no longer in memory.', 'error');
        return;
      }
      const failedIds = new Set((job.failures || []).map((f) => f.itemId));
      const retryItems = sourceItems.filter((it) => failedIds.has(it.id));
      if (retryItems.length === 0) {
        addToast('No retryable media items found.', 'info');
        return;
      }
      void startExport(retryItems, { ...sourceOptions, zipName: `${sourceOptions.zipName}_retry` }, false);
    },
    [addToast, startExport, watchDownloadJob]
  );

  const isProfilePinned = Boolean(
    profile && bookmarks.some((b) => b.id === `${profile.platform || platform}:${profile.username.toLowerCase()}`)
  );

  const handleTogglePinProfile = useCallback(async () => {
    if (!profile) return;
    const p = profile.platform || platform;
    const creator: SavedCreator = {
      id: `${p}:${profile.username.toLowerCase()}`,
      platform: p,
      query: query || profile.channelUrl || `@${profile.username}`,
      username: profile.username,
      fullName: profile.fullName || profile.username,
      avatarUrl: profile.profilePicUrl,
      followersCount: profile.subscribersCount ?? profile.followersCount,
      pinnedAt: Date.now(),
    };
    const wasPinned = bookmarks.some((b) => b.id === creator.id);
    const next = await toggleBookmarkRecord(creator);
    setBookmarks(next);
    void syncCloudBookmark(creator, wasPinned);
  }, [bookmarks, platform, profile, query]);

  const activeJobCount =
    downloadJobs.filter((j) => j.status === 'queued' || j.status === 'processing').length +
    batchQueue.filter((b) => b.status === 'queued' || b.status === 'running').length;

  const defaultZipName = cleanHandlePreview(profile?.username || query || platform || 'media_archive');

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <TopBar
        activeView={activeView}
        onSelectView={setActiveView}
        selectedCount={selectedIds.size}
        activeJobCount={activeJobCount}
        sidebarOpen={sidebarOpen}
        onToggleSidebar={() => setSidebarOpen((v) => !v)}
        onAutoExport={handleQuickExportFromDock}
      />

      <div className="mx-auto flex w-full max-w-[1600px] flex-1 flex-col lg:flex-row">
        <StudioSidebar
          open={sidebarOpen}
          bookmarks={bookmarks}
          history={history}
          downloadedCount={downloaded.length}
          systemStatus={systemStatus}
          folderName={dirHandle?.name || null}
          defaultDestination={settings.defaultDestination}
          onQuickLoad={(q, p, tab) => {
            void handleLoadSavedOrInspect(q, p, tab);
          }}
          onRemoveBookmark={(creator) => {
            void toggleBookmarkRecord(creator).then(setBookmarks);
            void syncCloudBookmark(creator, true);
          }}
          onDeleteHistory={(id) => {
            void deleteHistoryEntry(id).then(() => setHistory((prev) => prev.filter((h) => h.id !== id)));
            void deleteCloudHistory(id);
          }}
          onPickFolder={() => void handlePickFolder()}
          onOpenView={setActiveView}
        />

        <main className="min-w-0 flex-1 px-4 py-4 pb-24 sm:px-6">
          {activeView === 'studio' && (
            <div className="space-y-4">
              <CommandBar
                platform={platform}
                query={query}
                fetchLimit={fetchLimit}
                loading={inspectLoading}
                prefetchMedia={settings.prefetchMedia}
                inputRef={searchInputRef}
                recentPastedLinks={recentPastedLinks}
                onPlatformChange={handlePlatformChange}
                onQueryChange={setQuery}
                onLimitChange={setFetchLimit}
                onTogglePrefetch={() =>
                  updateSettings({ ...settings, prefetchMedia: !settings.prefetchMedia })
                }
                onSubmitSingle={() => void handleLoadSavedOrInspect(query, platform, activeTab)}
                onSubmitBatch={(lines) => void handleSubmitBatch(lines)}
                onCancel={() => void handleCancelInspect()}
                onPastedTextDetected={handlePastedTextDetected}
                onSelectRecentLink={(link) => {
                  setPlatform(link.platform);
                  setQuery(link.url);
                  if (!inspectLoading) {
                    void handleLoadSavedOrInspect(
                      link.url,
                      link.platform,
                      defaultTabForPlatform(link.platform)
                    );
                  }
                }}
                onRemoveRecentLink={(url) => setRecentPastedLinks(removeRecentPastedLink(url))}
                onClearRecentLinks={() => setRecentPastedLinks(clearRecentPastedLinks())}
              />

              {/* Live Inspect Progress Strip */}
              {inspectLoading && inspectJob && (
                <div className="surface-card space-y-2 rounded-xl px-4 py-3">
                  <div className="flex items-center justify-between gap-3 text-xs">
                    <div className="flex items-center gap-2">
                      <Loader2 className="h-3.5 w-3.5 animate-spin accent-text" />
                      <span className="font-medium text-[var(--text-primary)]">{inspectJob.stageLabel}</span>
                    </div>
                    <span className="font-mono font-semibold text-[var(--text-secondary)] tabular-nums">
                      {inspectJob.items.length} loaded · {inspectJob.percent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className="accent-gradient-bg h-full transition-all duration-300"
                      style={{ width: `${Math.max(4, inspectJob.percent)}%` }}
                    />
                  </div>
                </div>
              )}

              {inspectError && !inspectLoading && (
                <div className="rounded-xl border border-red-300 bg-red-50 px-4 py-3 text-xs font-medium text-red-700 dark:border-red-900/60 dark:bg-red-950/30 dark:text-red-300">
                  {inspectError}
                </div>
              )}

              {/* Compact Profile / Channel Summary Header */}
              {profile && (
                <section className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-xl px-4 py-3">
                  <div className="flex min-w-0 items-center gap-3">
                    {profile.profilePicUrl ? (
                      <img
                        src={proxyMediaUrl(profile.profilePicUrl)}
                        alt={profile.username}
                        referrerPolicy="no-referrer"
                        className="h-12 w-12 shrink-0 rounded-full border border-[var(--border-hairline)] object-cover"
                      />
                    ) : (
                      <div className="flex h-12 w-12 shrink-0 items-center justify-center rounded-full bg-[var(--bg-subtle)] font-display text-sm font-bold uppercase text-[var(--text-secondary)]">
                        {profile.username.slice(0, 2)}
                      </div>
                    )}
                    <div className="min-w-0">
                      <div className="flex items-center gap-1.5">
                        <h2 className="truncate font-display text-sm font-bold text-[var(--text-primary)]">
                          {profile.fullName || `@${profile.username}`}
                        </h2>
                        {profile.isVerified && <ShieldCheck className="h-3.5 w-3.5 shrink-0 accent-text" />}
                      </div>
                      <p className="truncate text-xs text-[var(--text-muted)] tabular-nums">
                        @{profile.username} · {formatCount(profile.subscribersCount ?? profile.followersCount)}{' '}
                        {profile.platform === 'youtube' ? 'subscribers' : 'followers'} ·{' '}
                        {formatCount(profile.postsCount || items.length)} items
                        {loadedFromSnapshotAt ? ' · Saved in Supabase' : ''}
                      </p>
                    </div>
                  </div>

                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={inspectLoading}
                      onClick={() =>
                        void handleLoadSavedOrInspect(
                          query || profile.channelUrl || `@${profile.username}`,
                          profile.platform || platform,
                          activeTab,
                          undefined,
                          { forceRefresh: true }
                        )
                      }
                      className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                      title="Fetch latest posts directly from source instead of cached snapshot"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${inspectLoading ? 'animate-spin' : ''}`} />
                      <span>Refresh Live</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTogglePinProfile()}
                      className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-medium transition ${
                        isProfilePinned
                          ? 'border-[var(--accent)] accent-soft-bg accent-text'
                          : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      {isProfilePinned ? <Check className="h-3.5 w-3.5" /> : <Bookmark className="h-3.5 w-3.5" />}
                      <span>{isProfilePinned ? 'Pinned' : 'Pin Creator'}</span>
                    </button>

                    {(profile.profilePicUrlHd || profile.profilePicUrl) && (
                      <a
                        href={proxyDownloadUrl(
                          profile.profilePicUrlHd || profile.profilePicUrl,
                          `${profile.username}_avatar.jpg`
                        )}
                        download={`${profile.username}_avatar.jpg`}
                        className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <Download className="h-3.5 w-3.5" />
                        <span>Avatar</span>
                      </a>
                    )}

                    {profile.channelUrl && (
                      <a
                        href={profile.channelUrl}
                        target="_blank"
                        rel="noreferrer"
                        className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                      >
                        <ExternalLink className="h-3.5 w-3.5" />
                      </a>
                    )}
                  </div>
                </section>
              )}

              {!profile && items.length > 0 && loadedFromSnapshotAt && !inspectLoading && (
                <section className="surface-card flex flex-wrap items-center justify-between gap-3 rounded-xl px-4 py-2.5 text-xs">
                  <span className="text-[var(--text-secondary)]">
                    Restored {items.length} saved items from Supabase cache.
                  </span>
                  <button
                    type="button"
                    onClick={() =>
                      void handleLoadSavedOrInspect(query, platform, activeTab, undefined, {
                        forceRefresh: true,
                      })
                    }
                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1 font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    <RefreshCw className="h-3.5 w-3.5" />
                    <span>Refresh Live</span>
                  </button>
                </section>
              )}

              {/* Tabs, Filters, Sort, View Switcher, Selection Bar */}
              <FilterToolbar
                platform={platform}
                activeTab={activeTab}
                tabCounts={tabCounts}
                tabLoading={false}
                loading={inspectLoading}
                filters={filters}
                displayMode={displayMode}
                totalVisible={filteredItems.length}
                selectedCount={selectedIds.size}
                onTabSwitch={handleTabSwitch}
                onFiltersChange={setFilters}
                onDisplayModeChange={setDisplayMode}
                onSelectVisible={() => setSelectedIds(new Set(filteredItems.map((it) => it.id)))}
                onSelectUndownloaded={() =>
                  setSelectedIds(
                    new Set(
                      filteredItems
                        .filter((it) => !downloadedMap.has(getDownloadedKey(it)))
                        .map((it) => it.id)
                    )
                  )
                }
                onSelectNextBatch={(count) => {
                  const oldestNew = [...filteredItems]
                    .filter(
                      (it) =>
                        (it.type === 'video' || it.type === 'short' || it.isReel) &&
                        !downloadedMap.has(getDownloadedKey(it))
                    )
                    .sort((a, b) => (a.takenAt || 0) - (b.takenAt || 0))
                    .slice(0, count);
                  setSelectedIds(new Set(oldestNew.map((it) => it.id)));
                  addToast(
                    oldestNew.length > 0
                      ? `Selected ${oldestNew.length} oldest unarchived videos.`
                      : 'No unarchived video clips left in current view.',
                    oldestNew.length > 0 ? 'success' : 'info'
                  );
                }}
                onClearSelection={() => setSelectedIds(new Set())}
              />

              {/* Media Grid or Compact Table */}
              {displayMode === 'table' && filteredItems.length > 0 ? (
                <MediaTable
                  items={filteredItems}
                  selectedIds={selectedIds}
                  slideSelections={slideSelections}
                  downloadedMap={downloadedMap}
                  onToggleSelect={handleToggleSelect}
                  onInspect={setInspectedItem}
                  onQuickDownload={(it) => void handleQuickDownloadSingle(it)}
                  onCopyUrl={(url) => void handleCopyText(url, 'URL')}
                />
              ) : (
                <MediaGrid
                  items={filteredItems}
                  loading={inspectLoading}
                  selectedIds={selectedIds}
                  slideSelections={slideSelections}
                  downloadedMap={downloadedMap}
                  recentPastedLinks={recentPastedLinks}
                  onToggleSelect={handleToggleSelect}
                  onInspect={setInspectedItem}
                  onQuickDownload={(it) => void handleQuickDownloadSingle(it)}
                  onCopyUrl={(url) => void handleCopyText(url, 'URL')}
                  onQuickSearch={(q, p) => {
                    const targetP = p || 'instagram';
                    void handleLoadSavedOrInspect(q, targetP, defaultTabForPlatform(targetP));
                  }}
                  onSelectRecentLink={(link) => {
                    setPlatform(link.platform);
                    setQuery(link.url);
                    if (!inspectLoading) {
                      void handleLoadSavedOrInspect(
                        link.url,
                        link.platform,
                        defaultTabForPlatform(link.platform)
                      );
                    }
                  }}
                />
              )}

              {/* Load More when source has additional items */}
              {hasMore && !inspectLoading && items.length > 0 && query.trim() && (
                <div className="flex justify-center pt-2">
                  <button
                    type="button"
                    onClick={() =>
                      void runInspect(query, platform, activeTab, {
                        existingProfile: profile,
                        limitOverride: Math.min(1000, Math.max(fetchLimit * 2, items.length + 50)),
                      })
                    }
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-5 py-2 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Load More Items ({items.length} loaded)
                  </button>
                </div>
              )}
            </div>
          )}

          {activeView === 'vault' && <CloudVaultView onToast={addToast} />}

          {activeView === 'queue' && (
            <QueueView
              downloadJobs={downloadJobs}
              batchQueue={batchQueue}
              dlProgress={dlProgress}
              cachedProgress={cachedProgress}
              dlErrors={dlErrors}
              dlSavedKeys={dlSavedKeys}
              readyShareKeys={readyShareKeys}
              onStartChunkedSave={(key, url, fileName, expectedSize, freshStart) =>
                void runChunkedSave(key, url, fileName, expectedSize, freshStart, false)
              }
              onShareFile={(key, url, fileName, expectedSize) =>
                void runShareFile(key, url, fileName, expectedSize)
              }
              onSaveToDiskPicker={(key, url, fileName, expectedSize) =>
                void runSaveToDiskPicker(key, url, fileName, expectedSize)
              }
              savingAllPartsJobId={savingAllPartsJobId}
              onSaveAllParts={(jobId, parts, opts) => void runSaveAllParts(jobId, parts, opts)}
              onCancelSaveAllParts={() => {
                partsBatchAbortRef.current?.abort();
                partsBatchAbortRef.current = null;
                setSavingAllPartsJobId(null);
              }}
              onSaveAllEntries={(jobId, entries) => void runSaveAllEntries(jobId, entries)}
              onPauseChunkedSave={pauseChunkedSave}
              onClearCachedDownload={(key, url) => void clearCachedForJob(key, url)}
              onCancelDownload={(jobId) => void handleCancelDownload(jobId)}
              onRetryFailed={handleRetryFailed}
              onRemoveJob={(jobId) => {
                pauseChunkedSave(jobId);
                preparedSharesRef.current.delete(jobId);
                setReadyShareKeys((prev) => {
                  if (!prev[jobId]) return prev;
                  const next = { ...prev };
                  delete next[jobId];
                  return next;
                });
                const target = downloadJobs.find((j) => j.jobId === jobId);
                if (target?.downloadUrl) {
                  void clearCachedForJob(jobId, target.downloadUrl);
                }
                pendingAutoSaveRef.current.delete(jobId);
                autoSavedJobsRef.current.delete(jobId);
                downloadWatcherActiveRef.current.delete(jobId);
                setDownloadJobs((prev) => prev.filter((j) => j.jobId !== jobId));
                if (/^[a-f0-9-]+$/i.test(jobId)) {
                  void fetch(`/api/v1/download/${jobId}`, { method: 'DELETE' }).catch(() => {});
                }
              }}
              onCancelBatch={() => {
                batchAbortRef.current = true;
                void handleCancelInspect();
              }}
              onClearBatch={() => setBatchQueue([])}
              onOpenStudio={() => setActiveView('studio')}
            />
          )}

          {activeView === 'history' && (
            <HistoryView
              history={history}
              bookmarks={bookmarks}
              downloaded={downloaded}
              onLoadLookup={(q, p, tab) => {
                void handleLoadSavedOrInspect(q, p, tab);
              }}
              onDeleteHistory={(id) => {
                void deleteHistoryEntry(id).then(() =>
                  setHistory((prev) => prev.filter((h) => h.id !== id))
                );
                void deleteCloudHistory(id);
              }}
              onToggleBookmark={(creator) => {
                const wasPinned = bookmarks.some((b) => b.id === creator.id);
                void toggleBookmarkRecord(creator).then(setBookmarks);
                void syncCloudBookmark(creator, wasPinned);
              }}
              onRemoveDownloaded={(key) => {
                void removeDownloadedRecord(key).then(() =>
                  setDownloaded((prev) => prev.filter((d) => d.key !== key))
                );
                void deleteCloudDownloaded(key);
              }}
              onClearDownloaded={() => {
                void clearDownloadedHistory().then(() => {
                  setDownloaded([]);
                  addToast('Cleared archived registry.', 'info');
                });
                void clearCloudDownloaded();
              }}
              onExportBackup={async () => {
                const json = await exportStudioBackup();
                const blob = new Blob([json], { type: 'application/json' });
                const url = URL.createObjectURL(blob);
                const a = document.createElement('a');
                a.href = url;
                a.download = `mediabulkarchiver_backup_${new Date().toISOString().slice(0, 10)}.json`;
                document.body.appendChild(a);
                a.click();
                a.remove();
                URL.revokeObjectURL(url);
                addToast('Backup JSON exported', 'success');
              }}
              onImportBackup={async (file) => {
                try {
                  const text = await file.text();
                  const restored = await importStudioBackup(text);
                  setHistory(restored.history);
                  setBookmarks(restored.bookmarks);
                  setDownloaded(restored.downloaded);
                  if (restored.settings) setSettings(restored.settings);
                  await Promise.all([
                    ...restored.bookmarks.map((b) => syncCloudBookmark(b, false)),
                    syncCloudDownloaded(restored.downloaded),
                    restored.settings ? syncCloudStudioState({ settings: restored.settings }) : Promise.resolve(),
                  ]);
                  addToast('Backup imported successfully', 'success');
                } catch {
                  addToast('Invalid backup JSON file', 'error');
                }
              }}
            />
          )}

          {activeView === 'settings' && (
            <SettingsView
              settings={settings}
              onChangeSettings={updateSettings}
              theme={theme}
              mode={mode}
              onThemeChange={setTheme}
              onModeToggle={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}
              folderName={dirHandle?.name || null}
              fsSupported={fsSupported}
              onPickFolder={handlePickFolder}
              onClearFolder={handleClearFolder}
              systemStatus={systemStatus}
              poolBusy={poolBusy}
              onRefreshStatus={async () => {
                setPoolBusy(true);
                await refreshSystemStatus();
                setPoolBusy(false);
              }}
              onResetPool={async () => {
                setPoolBusy(true);
                try {
                  const res = await fetch('/api/v1/system/pool/reset', { method: 'POST' });
                  const data = (await res.json()) as { apify?: SystemStatusResponse['apify'] };
                  if (data.apify) {
                    setSystemStatus((prev) => (prev ? { ...prev, apify: data.apify! } : prev));
                  }
                  addToast('All token cooldowns reset', 'success');
                } catch {
                  addToast('Failed to reset pool', 'error');
                } finally {
                  setPoolBusy(false);
                }
              }}
              onReloadPool={async () => {
                setPoolBusy(true);
                try {
                  const res = await fetch('/api/v1/system/pool/reload', { method: 'POST' });
                  const data = (await res.json()) as { apify?: SystemStatusResponse['apify'] };
                  if (data.apify) {
                    setSystemStatus((prev) => (prev ? { ...prev, apify: data.apify! } : prev));
                  }
                  addToast('Reloaded Apify tokens from vault/env', 'success');
                } catch {
                  addToast('Failed to reload pool', 'error');
                } finally {
                  setPoolBusy(false);
                }
              }}
              onClearCookies={async (targetPlat) => {
                setPoolBusy(true);
                try {
                  const qs = targetPlat ? `?platform=${encodeURIComponent(targetPlat)}` : '';
                  const res = await fetch(`/api/v1/system/cookies${qs}`, { method: 'DELETE' });
                  const data = (await res.json()) as { ytdlp?: SystemStatusResponse['ytdlp'] };
                  if (data.ytdlp) {
                    setSystemStatus((prev) => (prev ? { ...prev, ytdlp: data.ytdlp } : prev));
                  }
                  addToast(
                    targetPlat ? `Cleared synced ${targetPlat} session cookies` : 'Cleared all synced browser cookies',
                    'info'
                  );
                } catch {
                  addToast('Failed to clear synced cookies', 'error');
                } finally {
                  setPoolBusy(false);
                }
              }}
              syncBusy={syncBusy}
              onSupabaseConnected={async () => {
                setSyncBusy(true);
                try {
                  const cloud = await fetchCloudBootstrap();
                  if (cloud && cloud.configured && cloud.connected) {
                    const merged = await mergeCloudStudioData({
                      history: cloud.history,
                      bookmarks: cloud.bookmarks,
                      downloaded: cloud.downloaded,
                    });
                    setHistory(merged.history);
                    setBookmarks(merged.bookmarks);
                    setDownloaded(merged.downloaded);
                    setRecentPastedLinks((prev) => seedPastedLinksFromHistory(merged.history, prev));
                    if (!profile && items.length === 0 && cloud.activeSnapshot) {
                      const snap = cloud.activeSnapshot;
                      setPlatform(snap.platform);
                      setQuery(snap.query);
                      setActiveTab(snap.tab);
                      setProfile(snap.profile);
                      setItems(snap.items);
                      setHasMore(snap.hasMore);
                      setLoadedFromSnapshotAt(snap.fetchedAt || Date.now());
                    }
                    addToast('Connected to Supabase and hydrated credentials & archive!', 'success');
                  }
                  await refreshSystemStatus();
                } finally {
                  setSyncBusy(false);
                }
              }}
              onSyncNow={async () => {
                setSyncBusy(true);
                try {
                  await Promise.all([
                    ...bookmarks.map((b) => syncCloudBookmark(b, false)),
                    syncCloudDownloaded(downloaded),
                    syncCloudStudioState({ settings }),
                    query.trim() && (profile || items.length > 0)
                      ? saveCloudProfileSnapshot({
                          platform,
                          query,
                          tab: activeTab,
                          profile,
                          items,
                          hasMore,
                        })
                      : Promise.resolve(null),
                  ]);
                  const cloud = await fetchCloudBootstrap();
                  if (cloud && cloud.configured && cloud.connected) {
                    const merged = await mergeCloudStudioData({
                      history: cloud.history,
                      bookmarks: cloud.bookmarks,
                      downloaded: cloud.downloaded,
                    });
                    setHistory(merged.history);
                    setBookmarks(merged.bookmarks);
                    setDownloaded(merged.downloaded);
                    if (!profile && items.length === 0 && cloud.activeSnapshot) {
                      const snap = cloud.activeSnapshot;
                      setPlatform(snap.platform);
                      setQuery(snap.query);
                      setActiveTab(snap.tab);
                      setProfile(snap.profile);
                      setItems(snap.items);
                      setHasMore(snap.hasMore);
                      setLoadedFromSnapshotAt(snap.fetchedAt || Date.now());
                    }
                    addToast('Synced local workspace with Supabase', 'success');
                  } else {
                    addToast(cloud?.error || 'Supabase sync unavailable', 'error');
                  }
                  await refreshSystemStatus();
                } catch {
                  addToast('Failed to sync with Supabase', 'error');
                } finally {
                  setSyncBusy(false);
                }
              }}
            />
          )}
        </main>
      </div>

      {/* Compact Sticky Batch Action Dock (<= 15% height) */}
      {activeView === 'studio' && (
        <BatchDock
          selectedCount={selectedIds.size}
          totalSlides={selectedSlidesTotal}
          undownloadedSelectedCount={Math.max(0, selectedItems.length - alreadyDownloadedSelectedCount)}
          destination={settings.defaultDestination}
          busy={isStartingExport}
          onQuickExport={handleQuickExportFromDock}
          onSaveToCloud={() => void handleSaveToCloud(selectedItems, settings.skipDuplicates)}
          onMarkLegacyUsed={() => {
            const targetItems = [...selectedItems];
            if (targetItems.length === 0) return;
            void (async () => {
              try {
                const res = await fetch('/api/v1/vault/mark-legacy-used', {
                  method: 'POST',
                  headers: { 'Content-Type': 'application/json' },
                  body: JSON.stringify({ items: targetItems }),
                });
                const data = (await res.json()) as { markedCount?: number; error?: string };
                if (!res.ok) throw new Error(data.error || 'Could not mark selected posts as used.');
                const nextRecs = await recordDownloadedAndSync(targetItems, 'cloud');
                setDownloaded(nextRecs);
                setSelectedIds(new Set());
                addToast(
                  `Marked ${data.markedCount || targetItems.length} legacy post(s) as used — future batches will skip them.`,
                  'success'
                );
              } catch (err) {
                addToast(err instanceof Error ? err.message : 'Mark used failed.', 'error');
              }
            })();
          }}
          onOpenDrawer={() => setExportDrawerOpen(true)}
          onSkipArchived={() => {
            const keep = selectedItems
              .filter((it) => !downloadedMap.has(getDownloadedKey(it)))
              .map((it) => it.id);
            setSelectedIds(new Set(keep));
          }}
          onClear={() => setSelectedIds(new Set())}
        />
      )}

      {/* Media Inspector Modal (replaces CarouselLightbox & SinglePostView) */}
      <InspectorModal
        item={inspectedItem}
        selectedSlides={inspectedItem ? slideSelections[inspectedItem.id] : undefined}
        defaultYtQuality={settings.ytQuality}
        defaultYtFormat={settings.ytFormat}
        onClose={() => setInspectedItem(null)}
        onSlideSelectionsChange={(itemId, indices) => {
          setSlideSelections((prev) => {
            const next = { ...prev };
            if (!indices || indices.length === 0) delete next[itemId];
            else next[itemId] = indices;
            return next;
          });
        }}
        onResolvedStream={applyResolvedStreamUrl}
        onMarkDownloaded={(it) => {
          void recordDownloadedAndSync([it], 'single').then(setDownloaded);
        }}
        onSaveMediaFile={async (it, mediaUrl, fname, mediaExt) => {
          try {
            await saveResolvedMediaWithMastering(it, mediaUrl, fname, mediaExt);
          } catch (err) {
            addToast(err instanceof Error ? err.message : 'Download failed.', 'error');
          }
        }}
        onCopyText={(txt, lbl) => void handleCopyText(txt, lbl)}
        onToast={addToast}
      />

      {/* Slide-over Export Configuration Drawer */}
      <ExportDrawer
        open={exportDrawerOpen}
        onClose={() => setExportDrawerOpen(false)}
        platform={platform}
        selectedItems={selectedItems}
        slideSelections={slideSelections}
        settings={settings}
        folderName={dirHandle?.name || null}
        fsSupported={fsSupported}
        alreadyDownloadedCount={alreadyDownloadedSelectedCount}
        defaultZipName={defaultZipName}
        onPickFolder={handlePickFolder}
        onSavePreset={(partial) => {
          updateSettings({ ...settings, ...partial });
          addToast('Saved as default export preset', 'success');
        }}
        onStartExport={(opts, skipDups) => void startExport(selectedItems, opts, skipDups)}
      />

      {/* Toast Stack */}
      <div className="fixed bottom-16 right-4 z-50 flex flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`surface-card flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium shadow-lg ${
              toast.tone === 'error'
                ? 'border-red-400 text-red-700 dark:border-red-800 dark:text-red-300'
                : toast.tone === 'success'
                  ? 'border-emerald-400 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300'
                  : 'text-[var(--text-primary)]'
            }`}
          >
            <span>{toast.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
