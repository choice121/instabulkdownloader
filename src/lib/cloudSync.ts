import type {
  DownloadedRecord,
  FilterState,
  HistoryEntry,
  InspectTab,
  InstagramMediaItem,
  InstagramProfile,
  PlatformType,
  SavedCreator,
  StudioSettings,
  StudioView,
} from '../types/instagram';

export interface CloudWorkspaceMeta {
  platform: PlatformType;
  query: string;
  activeTab: InspectTab;
  activeView: StudioView;
  activeCacheKey: string;
  selectedIds: string[];
  slideSelections: Record<string, number[]>;
  filters: FilterState;
  savedAt: number;
}

export interface CloudFetchedProfileSnapshot {
  cacheKey: string;
  historyId: string;
  platform: PlatformType;
  query: string;
  tab: InspectTab;
  username?: string;
  fullName?: string;
  avatarUrl?: string;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  itemCount: number;
  fetchedAt: number;
}

export interface CloudBootstrapResponse {
  configured: boolean;
  connected: boolean;
  error?: string;
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
  settings: StudioSettings | null;
  workspaceMeta: CloudWorkspaceMeta | null;
  activeSnapshot: CloudFetchedProfileSnapshot | null;
}

export async function fetchCloudBootstrap(): Promise<CloudBootstrapResponse | null> {
  try {
    const res = await fetch('/api/v1/sync/bootstrap');
    if (!res.ok) return null;
    return (await res.json()) as CloudBootstrapResponse;
  } catch {
    return null;
  }
}

export async function fetchCloudProfileSnapshot(params: {
  cacheKey?: string;
  platform?: PlatformType;
  query?: string;
  tab?: InspectTab;
}): Promise<CloudFetchedProfileSnapshot | null> {
  try {
    const qs = new URLSearchParams();
    if (params.cacheKey) qs.set('cacheKey', params.cacheKey);
    if (params.platform) qs.set('platform', params.platform);
    if (params.query) qs.set('query', params.query);
    if (params.tab) qs.set('tab', params.tab);
    const res = await fetch(`/api/v1/sync/profile?${qs.toString()}`);
    if (!res.ok) return null;
    return (await res.json()) as CloudFetchedProfileSnapshot;
  } catch {
    return null;
  }
}

export async function saveCloudProfileSnapshot(payload: {
  platform: PlatformType;
  query: string;
  tab: InspectTab;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  fetchedAt?: number;
}): Promise<CloudFetchedProfileSnapshot | null> {
  try {
    const res = await fetch('/api/v1/sync/profile', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
    if (!res.ok) return null;
    const data = (await res.json()) as { snapshot?: CloudFetchedProfileSnapshot };
    return data.snapshot || null;
  } catch {
    return null;
  }
}

export async function deleteCloudHistory(idOrCacheKey: string): Promise<void> {
  try {
    await fetch(`/api/v1/sync/history/${encodeURIComponent(idOrCacheKey)}`, { method: 'DELETE' });
  } catch {
    // ignore transient sync error
  }
}

export async function syncCloudBookmark(creator: SavedCreator, remove: boolean): Promise<void> {
  try {
    await fetch('/api/v1/sync/bookmark', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ creator, remove }),
    });
  } catch {
    // ignore
  }
}

export async function syncCloudDownloaded(records: DownloadedRecord[]): Promise<void> {
  if (!records.length) return;
  try {
    await fetch('/api/v1/sync/downloaded', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ records }),
    });
  } catch {
    // ignore
  }
}

export async function deleteCloudDownloaded(key: string): Promise<void> {
  try {
    await fetch(`/api/v1/sync/downloaded/${encodeURIComponent(key)}`, { method: 'DELETE' });
  } catch {
    // ignore
  }
}

export async function clearCloudDownloaded(): Promise<void> {
  try {
    await fetch('/api/v1/sync/downloaded', { method: 'DELETE' });
  } catch {
    // ignore
  }
}

export async function syncCloudStudioState(payload: {
  settings?: StudioSettings;
  workspaceMeta?: CloudWorkspaceMeta;
}): Promise<void> {
  try {
    await fetch('/api/v1/sync/state', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(payload),
    });
  } catch {
    // ignore
  }
}
