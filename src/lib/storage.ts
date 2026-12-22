import { DEFAULT_PATH_TEMPLATE } from './templates';
import type {
  DownloadedRecord,
  FilterState,
  HistoryEntry,
  InspectTab,
  InstagramMediaItem,
  InstagramProfile,
  MasteringOptions,
  PlatformType,
  SavedCreator,
  StudioSettings,
  StudioView,
} from '../types/instagram';

const DB_NAME = 'mba_studio_db';
const DB_VERSION = 3;
const SETTINGS_STORAGE_KEY = 'mba-studio-settings-v9';
const LEGACY_V8_KEY = 'mba-studio-settings-v8';
const LEGACY_V7_KEY = 'mba-studio-settings-v7';
const LEGACY_V6_KEY = 'mba-studio-settings-v6';
const LEGACY_V5_KEY = 'mba-studio-settings-v5';

export const DEFAULT_BRAND_TEXT = '';
export const DEFAULT_CTA_LINE_1 = '';
export const DEFAULT_CTA_LINE_2 = '';

export const DEFAULT_MASTERING_OPTIONS: MasteringOptions = {
  enabled: false,
  profile: 'passthrough',
  aspectRatio: 'original',
  framingMode: 'blur-pad',
  colorGrade: 'none',
  normalizeLoudness: false,
  stabilize: false,
  trimEdgesSec: 0,
  audioMode: 'mute',
  burnSubtitles: false,
  overlayText: '',
  crf: 18,
  brandWatermarkEnabled: false,
  brandWatermarkText: '',
  brandWatermarkOpacity: 0.45,
  brandWatermarkPosition: 'bottom-left',
  ctaEnabled: false,
  ctaLine1: '',
  ctaLine2: '',
  ctaPosition: 'auto',
  ctaStyle: 'frosted-dark',
  ctaDelaySec: 1.0,
  autoVaryPerVideo: false,
  adaptiveAnalysis: false,
  allowPassthroughWhenClean: true,
  codec: 'h264',
  preset: 'veryfast',
  denoise: 'off',
  sharpen: 'off',
  audioNormMode: 'off',
  audioDenoise: 'off',
  preserveChronology: true,
  transitionStyle: 'none',
  targetFps: null,
  maxResolutionHeight: null,
  runQa: false,
};

export const DEFAULT_STUDIO_SETTINGS: StudioSettings = {
  prefetchMedia: false,
  includeSubtitlesOnBrowse: false,
  defaultDestination: 'zip',
  pathTemplate: DEFAULT_PATH_TEMPLATE,
  organizeFolders: true,
  ytFormat: 'mp4',
  ytQuality: '2160p',
  tiktokAudioOnly: false,
  includeSounds: false,
  includeThumbnails: false,
  includeSubtitles: false,
  includeCaptions: false,
  includeMetadata: false,
  includeCsv: false,
  skipDuplicates: true,
  concurrency: 4,
  mastering: DEFAULT_MASTERING_OPTIONS,
};

export function normalizeClientMastering(raw?: Partial<MasteringOptions> | null): MasteringOptions {
  const input = raw || {};
  const enabled = input.enabled === true;
  if (!enabled) {
    return {
      ...DEFAULT_MASTERING_OPTIONS,
      ...input,
      enabled: false,
      profile: 'passthrough',
      aspectRatio: 'original',
      colorGrade: 'none',
      normalizeLoudness: false,
      stabilize: false,
      trimEdgesSec: 0,
      burnSubtitles: false,
      maxResolutionHeight: null,
      brandWatermarkEnabled: false,
      ctaEnabled: false,
      audioMode: input.audioMode === 'original' ? 'original' : 'mute',
    };
  }
  return {
    ...DEFAULT_MASTERING_OPTIONS,
    ...input,
    enabled: true,
    profile: input.profile && input.profile !== 'passthrough' ? input.profile : 'remaster',
  };
}

export function loadSettingsSync(): StudioSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<StudioSettings>;
      return {
        ...DEFAULT_STUDIO_SETTINGS,
        ...parsed,
        mastering: normalizeClientMastering(parsed.mastering),
      };
    }

    const legacyRaw =
      localStorage.getItem(LEGACY_V8_KEY) ||
      localStorage.getItem(LEGACY_V7_KEY) ||
      localStorage.getItem(LEGACY_V6_KEY) ||
      localStorage.getItem(LEGACY_V5_KEY);
    if (legacyRaw) {
      const legacy = JSON.parse(legacyRaw) as Partial<StudioSettings>;
      const legacyMastering = legacy.mastering || ({} as Partial<MasteringOptions>);
      const migrated: StudioSettings = {
        ...DEFAULT_STUDIO_SETTINGS,
        ...legacy,
        ytQuality: legacy.ytQuality && legacy.ytQuality !== '1080p' ? legacy.ytQuality : '2160p',
        mastering: {
          ...DEFAULT_MASTERING_OPTIONS,
          ...legacyMastering,
          // Processing must always be explicit opt-in (OFF by default) + original quality + audio dropped
          enabled: false,
          profile: 'passthrough',
          audioMode: 'mute',
          normalizeLoudness: false,
          audioNormMode: 'off',
          adaptiveAnalysis: false,
          maxResolutionHeight: null,
          denoise: 'off',
          sharpen: 'off',
          runQa: false,
          brandWatermarkEnabled: false,
          ctaEnabled: false,
        },
      };
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(migrated));
      return migrated;
    }

    return DEFAULT_STUDIO_SETTINGS;
  } catch {
    return DEFAULT_STUDIO_SETTINGS;
  }
}

export function saveSettingsSync(settings: StudioSettings): void {
  try {
    localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(settings));
  } catch {
    // ignore storage errors
  }
}

export function getDownloadedKey(item: Pick<InstagramMediaItem, 'platform' | 'id'>): string {
  return `${item.platform || 'instagram'}:${item.id}`;
}

function openStudioDb(): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      reject(new Error('IndexedDB unavailable'));
      return;
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains('history')) {
        db.createObjectStore('history', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('bookmarks')) {
        db.createObjectStore('bookmarks', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('downloaded')) {
        db.createObjectStore('downloaded', { keyPath: 'key' });
      }
      if (!db.objectStoreNames.contains('handles')) {
        db.createObjectStore('handles', { keyPath: 'id' });
      }
      if (!db.objectStoreNames.contains('workspace')) {
        db.createObjectStore('workspace', { keyPath: 'id' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('Failed to open local studio database'));
  });
}

async function getAllFromStore<T>(storeName: string): Promise<T[]> {
  try {
    const db = await openStudioDb();
    return await new Promise<T[]>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readonly');
      const store = tx.objectStore(storeName);
      const req = store.getAll();
      req.onsuccess = () => resolve((req.result as T[]) || []);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

async function putManyToStore<T>(storeName: string, records: T[]): Promise<void> {
  if (!records.length) return;
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      const store = tx.objectStore(storeName);
      for (const rec of records) {
        store.put(rec);
      }
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore IndexedDB failures cleanly
  }
}

async function deleteFromStore(storeName: string, key: string): Promise<void> {
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

async function clearStore(storeName: string): Promise<void> {
  try {
    const db = await openStudioDb();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(storeName, 'readwrite');
      tx.objectStore(storeName).clear();
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // ignore
  }
}

export async function loadStudioData(): Promise<{
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
}> {
  const [history, bookmarks, downloaded] = await Promise.all([
    getAllFromStore<HistoryEntry>('history'),
    getAllFromStore<SavedCreator>('bookmarks'),
    getAllFromStore<DownloadedRecord>('downloaded'),
  ]);
  history.sort((a, b) => b.lastFetchedAt - a.lastFetchedAt);
  bookmarks.sort((a, b) => b.pinnedAt - a.pinnedAt);
  downloaded.sort((a, b) => b.downloadedAt - a.downloadedAt);
  return { history, bookmarks, downloaded };
}

export async function mergeCloudStudioData(cloud: {
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
}): Promise<{
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
}> {
  const local = await loadStudioData();

  const historyMap = new Map<string, HistoryEntry>();
  for (const h of local.history) historyMap.set(h.id, h);
  for (const h of cloud.history) {
    const prev = historyMap.get(h.id);
    if (!prev || h.lastFetchedAt >= prev.lastFetchedAt) {
      historyMap.set(h.id, h);
    }
  }
  const mergedHistory = Array.from(historyMap.values())
    .sort((a, b) => b.lastFetchedAt - a.lastFetchedAt)
    .slice(0, 300);

  const bookmarkMap = new Map<string, SavedCreator>();
  for (const b of local.bookmarks) bookmarkMap.set(b.id, b);
  for (const b of cloud.bookmarks) {
    const prev = bookmarkMap.get(b.id);
    if (!prev || b.pinnedAt >= prev.pinnedAt) {
      bookmarkMap.set(b.id, b);
    }
  }
  const mergedBookmarks = Array.from(bookmarkMap.values()).sort((a, b) => b.pinnedAt - a.pinnedAt);

  const downloadedMap = new Map<string, DownloadedRecord>();
  for (const d of local.downloaded) downloadedMap.set(d.key, d);
  for (const d of cloud.downloaded) {
    const prev = downloadedMap.get(d.key);
    if (!prev || d.downloadedAt >= prev.downloadedAt) {
      downloadedMap.set(d.key, d);
    }
  }
  const mergedDownloaded = Array.from(downloadedMap.values()).sort(
    (a, b) => b.downloadedAt - a.downloadedAt
  );

  await Promise.all([
    putManyToStore('history', mergedHistory),
    putManyToStore('bookmarks', mergedBookmarks),
    putManyToStore('downloaded', mergedDownloaded),
  ]);

  return {
    history: mergedHistory,
    bookmarks: mergedBookmarks,
    downloaded: mergedDownloaded,
  };
}

export async function upsertHistoryEntry(entry: HistoryEntry): Promise<HistoryEntry[]> {
  const existing = await getAllFromStore<HistoryEntry>('history');
  const filtered = existing.filter((h) => h.id !== entry.id);
  const next = [entry, ...filtered].slice(0, 300);
  await clearStore('history');
  await putManyToStore('history', next);
  return next;
}

export async function deleteHistoryEntry(id: string): Promise<void> {
  await deleteFromStore('history', id);
}

export async function toggleBookmarkRecord(creator: SavedCreator): Promise<SavedCreator[]> {
  const existing = await getAllFromStore<SavedCreator>('bookmarks');
  const exists = existing.some((b) => b.id === creator.id);
  if (exists) {
    await deleteFromStore('bookmarks', creator.id);
    return existing.filter((b) => b.id !== creator.id).sort((a, b) => b.pinnedAt - a.pinnedAt);
  }
  await putManyToStore('bookmarks', [creator]);
  return [creator, ...existing].sort((a, b) => b.pinnedAt - a.pinnedAt);
}

export async function recordDownloadedItems(
  items: InstagramMediaItem[],
  destination: DownloadedRecord['destination'],
  slideSelections?: Record<string, number[]>
): Promise<DownloadedRecord[]> {
  const now = Date.now();
  const records: DownloadedRecord[] = items.map((item) => ({
    key: getDownloadedKey(item),
    platform: (item.platform || 'instagram') as PlatformType,
    itemId: item.id,
    shortcode: item.shortcode,
    owner: item.channelName || item.ownerUsername || item.platform || 'media',
    title: item.title || item.caption?.slice(0, 80) || item.shortcode,
    type: item.type,
    url: item.url,
    slidesDownloaded: slideSelections?.[item.id],
    downloadedAt: now,
    destination,
  }));
  await putManyToStore('downloaded', records);
  const all = await getAllFromStore<DownloadedRecord>('downloaded');
  return all.sort((a, b) => b.downloadedAt - a.downloadedAt);
}

export async function removeDownloadedRecord(key: string): Promise<void> {
  await deleteFromStore('downloaded', key);
}

export async function clearDownloadedHistory(): Promise<void> {
  await clearStore('downloaded');
}

export async function exportStudioBackup(): Promise<string> {
  const data = await loadStudioData();
  const settings = loadSettingsSync();
  return JSON.stringify(
    {
      version: 1,
      exportedAt: new Date().toISOString(),
      settings,
      ...data,
    },
    null,
    2
  );
}

export async function importStudioBackup(jsonText: string): Promise<{
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
  settings?: StudioSettings;
}> {
  const parsed = JSON.parse(jsonText) as {
    settings?: StudioSettings;
    history?: HistoryEntry[];
    bookmarks?: SavedCreator[];
    downloaded?: DownloadedRecord[];
  };
  if (parsed.settings) {
    saveSettingsSync({ ...DEFAULT_STUDIO_SETTINGS, ...parsed.settings });
  }
  if (Array.isArray(parsed.history)) {
    await putManyToStore('history', parsed.history);
  }
  if (Array.isArray(parsed.bookmarks)) {
    await putManyToStore('bookmarks', parsed.bookmarks);
  }
  if (Array.isArray(parsed.downloaded)) {
    await putManyToStore('downloaded', parsed.downloaded);
  }
  const fresh = await loadStudioData();
  return { ...fresh, settings: parsed.settings ? { ...DEFAULT_STUDIO_SETTINGS, ...parsed.settings } : undefined };
}

const SAVE_FOLDER_HANDLE_KEY = 'default_save_folder';

export async function saveDirectoryHandle(handle: unknown): Promise<void> {
  if (!handle) return;
  await putManyToStore('handles', [{ id: SAVE_FOLDER_HANDLE_KEY, handle, savedAt: Date.now() }]);
}

export async function loadDirectoryHandle<T>(): Promise<T | null> {
  try {
    const db = await openStudioDb();
    return await new Promise<T | null>((resolve) => {
      const tx = db.transaction('handles', 'readonly');
      const req = tx.objectStore('handles').get(SAVE_FOLDER_HANDLE_KEY);
      req.onsuccess = () => {
        const rec = req.result as { handle?: T } | undefined;
        resolve(rec?.handle ?? null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}

export async function clearDirectoryHandle(): Promise<void> {
  await deleteFromStore('handles', SAVE_FOLDER_HANDLE_KEY);
}

const WORKSPACE_KEY = 'active_studio_workspace';

export interface PersistedWorkspace {
  platform: PlatformType;
  query: string;
  activeTab: InspectTab;
  activeView: StudioView;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  selectedIds: string[];
  slideSelections: Record<string, number[]>;
  filters: FilterState;
  savedAt: number;
}

export async function saveWorkspaceState(state: Omit<PersistedWorkspace, 'savedAt'>): Promise<void> {
  try {
    await putManyToStore('workspace', [{ id: WORKSPACE_KEY, ...state, savedAt: Date.now() }]);
  } catch {
    // ignore IndexedDB quota/privacy errors
  }
}

export async function loadWorkspaceState(): Promise<PersistedWorkspace | null> {
  try {
    const db = await openStudioDb();
    return await new Promise<PersistedWorkspace | null>((resolve) => {
      const tx = db.transaction('workspace', 'readonly');
      const req = tx.objectStore('workspace').get(WORKSPACE_KEY);
      req.onsuccess = () => {
        const rec = req.result as (PersistedWorkspace & { id?: string }) | undefined;
        resolve(rec || null);
      };
      req.onerror = () => resolve(null);
    });
  } catch {
    return null;
  }
}


