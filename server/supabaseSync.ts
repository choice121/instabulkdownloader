import fs from 'node:fs';
import path from 'node:path';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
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
} from '../src/types/instagram';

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

export interface SupabaseSyncStatus {
  configured: boolean;
  connected: boolean;
  schema: string;
  error?: string | null;
  counts?: {
    profiles: number;
    bookmarks: number;
    downloaded: number;
  };
  lastUpdatedAt?: string | null;
}

interface FetchedProfileRow {
  cache_key: string;
  platform: string;
  query: string;
  tab: string;
  username: string | null;
  full_name: string | null;
  avatar_url: string | null;
  profile_json: InstagramProfile | null;
  items_json: InstagramMediaItem[];
  has_more: boolean;
  item_count: number;
  fetched_at: number;
  updated_at?: string;
}

interface BookmarkRow {
  id: string;
  platform: string;
  query: string;
  username: string;
  full_name: string;
  avatar_url: string | null;
  followers_count: number | null;
  pinned_at: number;
}

interface DownloadedRow {
  key: string;
  platform: string;
  item_id: string;
  shortcode: string;
  owner: string;
  title: string;
  type: string;
  url: string;
  slides_downloaded: number[] | null;
  downloaded_at: number;
  destination: string;
}

interface StudioStateRow {
  id: string;
  settings_json: StudioSettings | null;
  workspace_meta_json: CloudWorkspaceMeta | null;
  updated_at?: string;
}

let cachedClient: SupabaseClient<any, any, string> | null = null;
let cachedSignature = '';

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

export function isSupabaseConfigured(): boolean {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  return Boolean(url && key && /^https:\/\//i.test(url));
}

export function resetSupabaseClient(): void {
  cachedClient = null;
  cachedSignature = '';
}

function getSupabaseClient(): SupabaseClient<any, any, string> | null {
  if (!isSupabaseConfigured()) return null;
  const url = process.env.SUPABASE_URL!.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  const schema = getSchemaName();
  const sig = `${url}|${schema}|${key.slice(0, 8)}:${key.length}`;
  if (cachedClient && cachedSignature === sig) {
    return cachedClient;
  }
  cachedClient = createClient<any, string>(url, key, {
    db: { schema },
    auth: {
      persistSession: false,
      autoRefreshToken: false,
      detectSessionInUrl: false,
    },
  });
  cachedSignature = sig;
  return cachedClient;
}

const PROFILE_TAB_SEGMENTS = new Set([
  'posts',
  'reels',
  'stories',
  'highlights',
  'videos',
  'shorts',
  'playlists',
  'tiktoks',
  'reposts',
  'tagged',
  'streams',
  'featured',
]);

function normalizeHandleForKey(raw: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (/^https?:\/\//i.test(trimmed)) {
    try {
      const u = new URL(trimmed);
      const parts = u.pathname.split('/').filter(Boolean);
      if (parts.length >= 2 && PROFILE_TAB_SEGMENTS.has(parts[parts.length - 1].toLowerCase())) {
        parts.pop();
      }
      if (parts.length === 1) {
        return parts[0].replace(/^@/, '').toLowerCase();
      }
      const cleanPath = parts.length > 0 ? `/${parts.join('/')}` : '';
      return `${u.hostname.replace(/^www\./, '').toLowerCase()}${cleanPath.toLowerCase()}`;
    } catch {
      return trimmed.toLowerCase();
    }
  }
  return trimmed.replace(/^@/, '').toLowerCase();
}

export function buildHistoryEntryId(platform: PlatformType, query: string, username?: string): string {
  const slug = (username ? username.replace(/^@/, '').toLowerCase() : '') || normalizeHandleForKey(query) || 'unknown';
  return `${platform}:${slug}`;
}

export function buildCloudCacheKey(
  platform: PlatformType,
  query: string,
  tab: InspectTab,
  username?: string
): string {
  return `${buildHistoryEntryId(platform, query, username)}:${tab}`;
}

function sanitizePlatform(value: string): PlatformType {
  if (value === 'youtube' || value === 'tiktok') return value;
  return 'instagram';
}

function sanitizeTab(value: string): InspectTab {
  const valid: InspectTab[] = [
    'posts',
    'reels',
    'stories',
    'highlights',
    'videos',
    'shorts',
    'playlists',
    'tiktoks',
    'reposts',
  ];
  return valid.includes(value as InspectTab) ? (value as InspectTab) : 'posts';
}

function rowToHistoryEntry(row: Pick<FetchedProfileRow, 'cache_key' | 'platform' | 'query' | 'tab' | 'username' | 'full_name' | 'avatar_url' | 'item_count' | 'fetched_at'>): HistoryEntry {
  const platform = sanitizePlatform(row.platform);
  const tab = sanitizeTab(row.tab);
  return {
    id: buildHistoryEntryId(platform, row.query, row.username || undefined),
    cacheKey: row.cache_key,
    query: row.query,
    platform,
    tab,
    username: row.username || undefined,
    fullName: row.full_name || undefined,
    avatarUrl: row.avatar_url || undefined,
    itemCount: Number(row.item_count) || 0,
    lastFetchedAt: Number(row.fetched_at) || Date.now(),
  };
}

function rowToSnapshot(row: FetchedProfileRow): CloudFetchedProfileSnapshot {
  const platform = sanitizePlatform(row.platform);
  const tab = sanitizeTab(row.tab);
  return {
    cacheKey: row.cache_key,
    historyId: buildHistoryEntryId(platform, row.query, row.username || undefined),
    platform,
    query: row.query,
    tab,
    username: row.username || undefined,
    fullName: row.full_name || undefined,
    avatarUrl: row.avatar_url || undefined,
    profile: row.profile_json || null,
    items: Array.isArray(row.items_json) ? row.items_json : [],
    hasMore: Boolean(row.has_more),
    itemCount: Number(row.item_count) || (Array.isArray(row.items_json) ? row.items_json.length : 0),
    fetchedAt: Number(row.fetched_at) || Date.now(),
  };
}

function rowToBookmark(row: BookmarkRow): SavedCreator {
  return {
    id: row.id,
    platform: sanitizePlatform(row.platform),
    query: row.query,
    username: row.username,
    fullName: row.full_name || row.username,
    avatarUrl: row.avatar_url || undefined,
    followersCount: typeof row.followers_count === 'number' ? row.followers_count : undefined,
    pinnedAt: Number(row.pinned_at) || Date.now(),
  };
}

function rowToDownloaded(row: DownloadedRow): DownloadedRecord {
  return {
    key: row.key,
    platform: sanitizePlatform(row.platform),
    itemId: row.item_id,
    shortcode: row.shortcode,
    owner: row.owner,
    title: row.title,
    type: (row.type as DownloadedRecord['type']) || 'video',
    url: row.url,
    slidesDownloaded: Array.isArray(row.slides_downloaded) ? row.slides_downloaded : undefined,
    downloadedAt: Number(row.downloaded_at) || Date.now(),
    destination: (row.destination as DownloadedRecord['destination']) || 'zip',
  };
}

export async function getSupabaseSyncStatus(): Promise<SupabaseSyncStatus> {
  const schema = getSchemaName();
  const client = getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      connected: false,
      schema,
      error: null,
    };
  }

  try {
    const [profilesRes, bookmarksRes, downloadedRes, stateRes] = await Promise.all([
      client.from('fetched_profiles').select('cache_key', { count: 'exact', head: true }),
      client.from('bookmarks').select('id', { count: 'exact', head: true }),
      client.from('downloaded').select('key', { count: 'exact', head: true }),
      client.from('studio_state').select('updated_at').eq('id', 'default').maybeSingle(),
    ]);

    const firstErr = profilesRes.error || bookmarksRes.error || downloadedRes.error || stateRes.error;
    if (firstErr) {
      return {
        configured: true,
        connected: false,
        schema,
        error: firstErr.message,
      };
    }

    return {
      configured: true,
      connected: true,
      schema,
      counts: {
        profiles: profilesRes.count ?? 0,
        bookmarks: bookmarksRes.count ?? 0,
        downloaded: downloadedRes.count ?? 0,
      },
      lastUpdatedAt: (stateRes.data as { updated_at?: string } | null)?.updated_at || null,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      schema,
      error: err instanceof Error ? err.message : 'Failed to connect to Supabase',
    };
  }
}

export async function upsertFetchedProfileSnapshot(input: {
  platform: PlatformType;
  query: string;
  tab: InspectTab;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  fetchedAt?: number;
}): Promise<CloudFetchedProfileSnapshot | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  const trimmedQuery = String(input.query || '').trim();
  if (!trimmedQuery && !input.profile?.username) return null;

  const username = input.profile?.username || undefined;
  const cacheKey = buildCloudCacheKey(input.platform, trimmedQuery || username || '', input.tab, username);
  const fetchedAt = Number(input.fetchedAt) || Date.now();
  const items = Array.isArray(input.items) ? input.items : [];

  const row: FetchedProfileRow = {
    cache_key: cacheKey,
    platform: input.platform,
    query: trimmedQuery || `@${username}`,
    tab: input.tab,
    username: username || null,
    full_name: input.profile?.fullName || null,
    avatar_url: input.profile?.profilePicUrl || null,
    profile_json: input.profile || null,
    items_json: items,
    has_more: Boolean(input.hasMore),
    item_count: items.length,
    fetched_at: fetchedAt,
    updated_at: new Date().toISOString(),
  };

  const { error } = await client.from('fetched_profiles').upsert(row, { onConflict: 'cache_key' });
  if (error) {
    throw new Error(error.message);
  }

  return rowToSnapshot(row);
}

export async function getFetchedProfileSnapshot(params: {
  cacheKey?: string;
  platform?: PlatformType;
  query?: string;
  tab?: InspectTab;
}): Promise<CloudFetchedProfileSnapshot | null> {
  const client = getSupabaseClient();
  if (!client) return null;

  if (params.cacheKey) {
    const { data, error } = await client
      .from('fetched_profiles')
      .select('*')
      .eq('cache_key', params.cacheKey)
      .maybeSingle();
    if (error) throw new Error(error.message);
    if (data) return rowToSnapshot(data as FetchedProfileRow);
  }

  if (params.platform && params.query) {
    const tab = params.tab;
    const slug = normalizeHandleForKey(params.query);
    if (tab) {
      const candidateKey = buildCloudCacheKey(params.platform, params.query, tab);
      const { data, error } = await client
        .from('fetched_profiles')
        .select('*')
        .eq('cache_key', candidateKey)
        .maybeSingle();
      if (error) throw new Error(error.message);
      if (data) return rowToSnapshot(data as FetchedProfileRow);

      // Fallback match by username + platform + tab when input was a non-canonical URL or handle
      if (slug && !slug.includes('/')) {
        const { data: byUser, error: uErr } = await client
          .from('fetched_profiles')
          .select('*')
          .eq('platform', params.platform)
          .eq('tab', tab)
          .ilike('username', slug)
          .order('fetched_at', { ascending: false })
          .limit(1);
        if (uErr) throw new Error(uErr.message);
        if (Array.isArray(byUser) && byUser.length > 0) {
          return rowToSnapshot(byUser[0] as FetchedProfileRow);
        }
      }
    }

    const prefix = `${buildHistoryEntryId(params.platform, params.query)}:%`;
    const { data, error } = await client
      .from('fetched_profiles')
      .select('*')
      .like('cache_key', prefix)
      .order('fetched_at', { ascending: false })
      .limit(1);
    if (error) throw new Error(error.message);
    if (Array.isArray(data) && data.length > 0) {
      return rowToSnapshot(data[0] as FetchedProfileRow);
    }

    // Final fallback by exact query string
    const { data: byQuery, error: qErr } = await client
      .from('fetched_profiles')
      .select('*')
      .eq('platform', params.platform)
      .eq('query', params.query.trim())
      .order('fetched_at', { ascending: false })
      .limit(1);
    if (qErr) throw new Error(qErr.message);
    if (Array.isArray(byQuery) && byQuery.length > 0) {
      return rowToSnapshot(byQuery[0] as FetchedProfileRow);
    }
  }

  return null;
}

export async function deleteFetchedProfileSnapshot(idOrCacheKey: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const trimmed = String(idOrCacheKey || '').trim();
  if (!trimmed) return;

  const colonParts = trimmed.split(':');
  if (colonParts.length >= 3) {
    const { error } = await client.from('fetched_profiles').delete().eq('cache_key', trimmed);
    if (error) throw new Error(error.message);
    return;
  }

  const { error } = await client
    .from('fetched_profiles')
    .delete()
    .like('cache_key', `${trimmed}:%`);
  if (error) throw new Error(error.message);
}

export async function upsertBookmarkInCloud(creator: SavedCreator): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const row: BookmarkRow = {
    id: creator.id,
    platform: creator.platform,
    query: creator.query,
    username: creator.username,
    full_name: creator.fullName || creator.username,
    avatar_url: creator.avatarUrl || null,
    followers_count: typeof creator.followersCount === 'number' ? creator.followersCount : null,
    pinned_at: creator.pinnedAt || Date.now(),
  };
  const { error } = await client.from('bookmarks').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

export async function deleteBookmarkInCloud(id: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.from('bookmarks').delete().eq('id', id);
  if (error) throw new Error(error.message);
}

export async function upsertDownloadedInCloud(records: DownloadedRecord[]): Promise<void> {
  const client = getSupabaseClient();
  if (!client || records.length === 0) return;
  const rows: DownloadedRow[] = records.map((r) => ({
    key: r.key,
    platform: r.platform,
    item_id: r.itemId,
    shortcode: r.shortcode,
    owner: r.owner,
    title: r.title,
    type: r.type,
    url: r.url,
    slides_downloaded: Array.isArray(r.slidesDownloaded) ? r.slidesDownloaded : null,
    downloaded_at: r.downloadedAt || Date.now(),
    destination: r.destination,
  }));
  const BATCH_SIZE = 500;
  for (let i = 0; i < rows.length; i += BATCH_SIZE) {
    const chunk = rows.slice(i, i + BATCH_SIZE);
    const { error } = await client.from('downloaded').upsert(chunk, { onConflict: 'key' });
    if (error) throw new Error(error.message);
  }
}

export async function recordDownloadedItemsInCloud(
  items: InstagramMediaItem[],
  destination: DownloadedRecord['destination'],
  slideSelections?: Record<string, number[]>
): Promise<void> {
  if (!isSupabaseConfigured() || items.length === 0) return;
  const now = Date.now();
  const records: DownloadedRecord[] = items.map((item) => {
    const platform = (item.platform || 'instagram') as PlatformType;
    return {
      key: `${platform}:${item.id}`,
      platform,
      itemId: item.id,
      shortcode: item.shortcode || item.id,
      owner: item.channelName || item.ownerUsername || platform || 'media',
      title: item.title || item.caption?.slice(0, 80) || item.shortcode || item.id,
      type: item.type || 'video',
      url: item.url || '',
      slidesDownloaded: slideSelections?.[item.id],
      downloadedAt: now,
      destination,
    };
  });
  await upsertDownloadedInCloud(records);
}

export async function getDownloadedKeySetFromCloud(): Promise<Set<string>> {
  const keys = new Set<string>();
  const client = getSupabaseClient();
  if (!client) return keys;

  const PAGE_SIZE = 1000;
  for (let offset = 0; offset < 20_000; offset += PAGE_SIZE) {
    const { data, error } = await client
      .from('downloaded')
      .select('key')
      .order('downloaded_at', { ascending: false })
      .range(offset, offset + PAGE_SIZE - 1);
    if (error) {
      throw new Error(error.message);
    }
    const rows = (data as Array<{ key: string }> | null) || [];
    for (const row of rows) {
      if (row.key) keys.add(row.key);
    }
    if (rows.length < PAGE_SIZE) break;
  }
  return keys;
}

export async function getCloudCredential<T = unknown>(key: string): Promise<T | null> {
  const client = getSupabaseClient();
  if (!client) return null;
  const { data, error } = await client
    .from('credentials')
    .select('value_json')
    .eq('key', key)
    .maybeSingle();
  if (error) {
    // Gracefully return null if credentials table hasn't been created yet
    if (error.message.includes('credentials') || error.code === '42P01' || error.code === 'PGRST205') {
      return null;
    }
    throw new Error(error.message);
  }
  return ((data as { value_json?: T } | null)?.value_json ?? null) as T | null;
}

export async function setCloudCredential(key: string, value: unknown): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client
    .from('credentials')
    .upsert({ key, value_json: value, updated_at: new Date().toISOString() }, { onConflict: 'key' });
  if (error) {
    throw new Error(error.message);
  }
}

export async function loadApifyTokensFromCloud(): Promise<string[]> {
  try {
    const val = await getCloudCredential<{ tokens?: unknown } | string[]>('apify_tokens');
    if (!val) return [];
    const list = Array.isArray(val) ? val : Array.isArray(val.tokens) ? val.tokens : [];
    return list.map((t) => String(t || '').trim()).filter(Boolean);
  } catch {
    return [];
  }
}

export async function saveApifyTokensToCloud(tokens: string[]): Promise<void> {
  const clean = Array.from(new Set(tokens.map((t) => String(t || '').trim()).filter(Boolean)));
  if (clean.length === 0 || !isSupabaseConfigured()) return;
  await setCloudCredential('apify_tokens', { tokens: clean });
}

export async function deleteDownloadedInCloud(key: string): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.from('downloaded').delete().eq('key', key);
  if (error) throw new Error(error.message);
}

export async function clearDownloadedInCloud(): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;
  const { error } = await client.from('downloaded').delete().neq('key', '');
  if (error) throw new Error(error.message);
}

export async function saveStudioStateInCloud(partial: {
  settings?: StudioSettings;
  workspaceMeta?: CloudWorkspaceMeta;
}): Promise<void> {
  const client = getSupabaseClient();
  if (!client) return;

  const { data: existing, error: fetchErr } = await client
    .from('studio_state')
    .select('*')
    .eq('id', 'default')
    .maybeSingle();
  if (fetchErr) throw new Error(fetchErr.message);

  const prev = existing as StudioStateRow | null;
  const row: StudioStateRow = {
    id: 'default',
    settings_json: partial.settings ?? prev?.settings_json ?? null,
    workspace_meta_json: partial.workspaceMeta ?? prev?.workspace_meta_json ?? null,
    updated_at: new Date().toISOString(),
  };

  const { error } = await client.from('studio_state').upsert(row, { onConflict: 'id' });
  if (error) throw new Error(error.message);
}

export async function pullFullCloudBootstrap(): Promise<{
  configured: boolean;
  connected: boolean;
  error?: string;
  history: HistoryEntry[];
  bookmarks: SavedCreator[];
  downloaded: DownloadedRecord[];
  settings: StudioSettings | null;
  workspaceMeta: CloudWorkspaceMeta | null;
  activeSnapshot: CloudFetchedProfileSnapshot | null;
}> {
  const client = getSupabaseClient();
  if (!client) {
    return {
      configured: false,
      connected: false,
      history: [],
      bookmarks: [],
      downloaded: [],
      settings: null,
      workspaceMeta: null,
      activeSnapshot: null,
    };
  }

  try {
    const [profilesRes, bookmarksRes, stateRes] = await Promise.all([
      client
        .from('fetched_profiles')
        .select('cache_key, platform, query, tab, username, full_name, avatar_url, item_count, fetched_at')
        .order('fetched_at', { ascending: false })
        .limit(300),
      client.from('bookmarks').select('*').order('pinned_at', { ascending: false }).limit(300),
      client.from('studio_state').select('*').eq('id', 'default').maybeSingle(),
    ]);

    const firstErr = profilesRes.error || bookmarksRes.error || stateRes.error;
    if (firstErr) {
      throw new Error(firstErr.message);
    }

    const allDownloadedRows: DownloadedRow[] = [];
    const PAGE_SIZE = 1000;
    for (let offset = 0; offset < 10_000; offset += PAGE_SIZE) {
      const dlRes = await client
        .from('downloaded')
        .select('*')
        .order('downloaded_at', { ascending: false })
        .range(offset, offset + PAGE_SIZE - 1);
      if (dlRes.error) {
        throw new Error(dlRes.error.message);
      }
      const rows = (dlRes.data as DownloadedRow[] | null) || [];
      allDownloadedRows.push(...rows);
      if (rows.length < PAGE_SIZE) break;
    }

    const history = ((profilesRes.data as FetchedProfileRow[] | null) || []).map(rowToHistoryEntry);
    const bookmarks = ((bookmarksRes.data as BookmarkRow[] | null) || []).map(rowToBookmark);
    const downloaded = allDownloadedRows.map(rowToDownloaded);
    const stateRow = stateRes.data as StudioStateRow | null;
    const workspaceMeta = stateRow?.workspace_meta_json || null;

    let activeSnapshot: CloudFetchedProfileSnapshot | null = null;
    const targetCacheKey = workspaceMeta?.activeCacheKey || history[0]?.cacheKey;
    if (targetCacheKey) {
      activeSnapshot = await getFetchedProfileSnapshot({ cacheKey: targetCacheKey });
    }

    return {
      configured: true,
      connected: true,
      history,
      bookmarks,
      downloaded,
      settings: stateRow?.settings_json || null,
      workspaceMeta,
      activeSnapshot,
    };
  } catch (err) {
    return {
      configured: true,
      connected: false,
      error: err instanceof Error ? err.message : 'Failed to sync from Supabase',
      history: [],
      bookmarks: [],
      downloaded: [],
      settings: null,
      workspaceMeta: null,
      activeSnapshot: null,
    };
  }
}

export function upsertLocalEnvVars(updates: Record<string, string | null>): void {
  try {
    const envPath = path.resolve(process.cwd(), '.env');
    const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
    const lines = existing ? existing.split(/\r?\n/) : [];
    const seen = new Set<string>();
    const nextLines: string[] = [];

    for (const line of lines) {
      const idx = line.indexOf('=');
      if (idx <= 0 || line.trim().startsWith('#')) {
        if (line.trim()) nextLines.push(line);
        continue;
      }
      const k = line.slice(0, idx).trim();
      if (Object.prototype.hasOwnProperty.call(updates, k)) {
        seen.add(k);
        const val = updates[k];
        if (val !== null) nextLines.push(`${k}=${val}`);
      } else if (line.trim()) {
        nextLines.push(line);
      }
    }

    for (const [k, v] of Object.entries(updates)) {
      if (!seen.has(k) && v !== null) nextLines.push(`${k}=${v}`);
    }

    fs.writeFileSync(envPath, nextLines.length > 0 ? `${nextLines.join('\n')}\n` : '', { mode: 0o600 });
  } catch {
    // Ignore on read-only filesystems
  }
}

async function ensurePostgrestExposesSchema(
  projectId: string,
  managementToken: string,
  targetSchema: string
): Promise<void> {
  try {
    const res = await fetch(`https://api.supabase.com/v1/projects/${projectId}/postgrest`, {
      headers: { Authorization: `Bearer ${managementToken}` },
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) return;
    const cfg = (await res.json()) as { db_schema?: string };
    if (!cfg.db_schema || typeof cfg.db_schema !== 'string') return;
    const existingSchemas = cfg.db_schema
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    if (existingSchemas.includes(targetSchema)) return;

    await fetch(`https://api.supabase.com/v1/projects/${projectId}/postgrest`, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${managementToken}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        db_schema: [...existingSchemas, targetSchema].join(', '),
      }),
      signal: AbortSignal.timeout(10_000),
    }).catch(() => {});
  } catch {
    // Non-fatal
  }
}

export async function resolveAndConnectSupabase(input: {
  managementToken?: string;
  projectName?: string;
  supabaseUrl?: string;
  serviceRoleKey?: string;
  schema?: string;
}): Promise<{ url: string; schema: string; projectId?: string }> {
  const targetSchema = /^[a-z_][a-z0-9_]*$/i.test((input.schema || '').trim())
    ? input.schema!.trim()
    : (process.env.SUPABASE_SCHEMA || 'mba').trim() || 'mba';

  let resolvedUrl = (input.supabaseUrl || '').trim();
  let resolvedKey = (input.serviceRoleKey || '').trim();
  let projectId: string | undefined;

  if (input.managementToken && input.managementToken.trim()) {
    const token = input.managementToken.trim();
    const projectsRes = await fetch('https://api.supabase.com/v1/projects', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!projectsRes.ok) {
      throw new Error(`Supabase API rejected access token (HTTP ${projectsRes.status})`);
    }
    const projects = (await projectsRes.json()) as Array<{
      id: string;
      name?: string;
      status?: string;
    }>;
    if (!Array.isArray(projects) || projects.length === 0) {
      throw new Error('No Supabase projects found for this access token.');
    }
    const preferredName = String(input.projectName || process.env.SUPABASE_PROJECT_NAME || '')
      .trim()
      .toLowerCase();
    let match =
      (preferredName ? projects.find((p) => (p.name || '').toLowerCase() === preferredName) : undefined) ||
      (preferredName ? projects.find((p) => (p.name || '').toLowerCase().includes(preferredName)) : undefined);

    if (!match) {
      const activeProjects = projects.filter((p) => String(p.status || '').toUpperCase().includes('ACTIVE'));
      if (activeProjects.length > 1) {
        const probes = await Promise.allSettled(
          activeProjects.slice(0, 6).map(async (p) => {
            const qRes = await fetch(`https://api.supabase.com/v1/projects/${p.id}/database/query`, {
              method: 'POST',
              headers: {
                Authorization: `Bearer ${token}`,
                'Content-Type': 'application/json',
              },
              body: JSON.stringify({
                query: `SELECT 1 AS ok FROM information_schema.schemata WHERE schema_name = '${targetSchema}';`,
              }),
              signal: AbortSignal.timeout(8_000),
            });
            if (!qRes.ok) return null;
            const rows = (await qRes.json().catch(() => [])) as Array<{ ok?: number }>;
            return Array.isArray(rows) && rows.length > 0 ? p : null;
          })
        );
        for (const r of probes) {
          if (r.status === 'fulfilled' && r.value) {
            match = r.value;
            break;
          }
        }
      }
      if (!match) {
        match = activeProjects[0] || projects[0];
      }
    }

    projectId = match.id;
    resolvedUrl = `https://${match.id}.supabase.co`;

    const keysRes = await fetch(`https://api.supabase.com/v1/projects/${match.id}/api-keys`, {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(15_000),
    });
    if (!keysRes.ok) {
      throw new Error(`Failed to fetch project API keys (HTTP ${keysRes.status})`);
    }
    const apiKeys = (await keysRes.json()) as Array<{ name?: string; api_key?: string }>;
    const serviceRole = apiKeys.find((k) => k.name === 'service_role' && k.api_key);
    if (!serviceRole?.api_key) {
      throw new Error('Could not locate service_role key for selected Supabase project.');
    }
    resolvedKey = serviceRole.api_key;

    const schemaPath = path.resolve(process.cwd(), 'supabase', 'mba_schema.sql');
    if (fs.existsSync(schemaPath)) {
      const sql = fs.readFileSync(schemaPath, 'utf8');
      await fetch(`https://api.supabase.com/v1/projects/${match.id}/database/query`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ query: sql }),
        signal: AbortSignal.timeout(20_000),
      }).catch(() => {});
    }

    await ensurePostgrestExposesSchema(match.id, token, targetSchema);
  }

  if (!/^https:\/\//i.test(resolvedUrl) || !resolvedKey) {
    throw new Error(
      'Provide a valid Supabase Access Token or both SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY.'
    );
  }

  process.env.SUPABASE_URL = resolvedUrl;
  process.env.SUPABASE_SERVICE_ROLE_KEY = resolvedKey;
  process.env.SUPABASE_SCHEMA = targetSchema;
  resetSupabaseClient();

  upsertLocalEnvVars({
    SUPABASE_URL: resolvedUrl,
    SUPABASE_SERVICE_ROLE_KEY: resolvedKey,
    SUPABASE_SCHEMA: targetSchema,
  });

  return { url: resolvedUrl, schema: targetSchema, projectId };
}

export interface CredentialSyncSummary {
  bufferHydrated: boolean;
  tiktokHydrated: boolean;
  r2Hydrated: boolean;
  pushedKeys: string[];
}

export async function syncCredentialsWithCloud(): Promise<CredentialSyncSummary> {
  const summary: CredentialSyncSummary = {
    bufferHydrated: false,
    tiktokHydrated: false,
    r2Hydrated: false,
    pushedKeys: [],
  };
  if (!isSupabaseConfigured()) return summary;

  const envUpdates: Record<string, string | null> = {};

  // 1. Buffer API Key <-> mba.credentials('buffer_api')
  try {
    const localBufferKey = (process.env.BUFFER_API_KEY || '').trim();
    const cloudBuffer = await getCloudCredential<{ apiKey?: string }>('buffer_api');
    const cloudBufferKey = String(cloudBuffer?.apiKey || '').trim();

    if (localBufferKey && localBufferKey !== cloudBufferKey) {
      await setCloudCredential('buffer_api', { apiKey: localBufferKey });
      summary.pushedKeys.push('buffer_api');
      summary.bufferHydrated = true;
    } else if (!localBufferKey && cloudBufferKey) {
      process.env.BUFFER_API_KEY = cloudBufferKey;
      envUpdates.BUFFER_API_KEY = cloudBufferKey;
      summary.bufferHydrated = true;
    } else if (localBufferKey) {
      summary.bufferHydrated = true;
    }
  } catch {
    // non-fatal
  }

  // 2. TikTok OAuth Client Key/Secret <-> mba.credentials('tiktok_oauth')
  try {
    const localTtKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
    const localTtSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
    const cloudTt = await getCloudCredential<{ clientKey?: string; clientSecret?: string }>('tiktok_oauth');
    const cloudTtKey = String(cloudTt?.clientKey || '').trim();
    const cloudTtSecret = String(cloudTt?.clientSecret || '').trim();

    if (localTtKey && localTtSecret && (localTtKey !== cloudTtKey || localTtSecret !== cloudTtSecret)) {
      await setCloudCredential('tiktok_oauth', {
        clientKey: localTtKey,
        clientSecret: localTtSecret,
      });
      summary.pushedKeys.push('tiktok_oauth');
      summary.tiktokHydrated = true;
    } else if ((!localTtKey || !localTtSecret) && cloudTtKey && cloudTtSecret) {
      process.env.TIKTOK_CLIENT_KEY = cloudTtKey;
      process.env.TIKTOK_CLIENT_SECRET = cloudTtSecret;
      envUpdates.TIKTOK_CLIENT_KEY = cloudTtKey;
      envUpdates.TIKTOK_CLIENT_SECRET = cloudTtSecret;
      summary.tiktokHydrated = true;
    } else if (localTtKey && localTtSecret) {
      summary.tiktokHydrated = true;
    }
  } catch {
    // non-fatal
  }

  // 3. Optional Cloudflare R2 <-> mba.credentials('cloudflare_r2')
  try {
    const localCfToken = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
    const localCfAccount = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
    const localCfBucket = (process.env.CLOUDFLARE_R2_BUCKET || '').trim();
    const cloudCf = await getCloudCredential<{
      apiToken?: string;
      accountId?: string;
      bucket?: string;
    }>('cloudflare_r2');
    const cloudCfToken = String(cloudCf?.apiToken || '').trim();
    const cloudCfAccount = String(cloudCf?.accountId || '').trim();
    const cloudCfBucket = String(cloudCf?.bucket || 'mba-cloud-vault').trim();

    if (localCfToken && localCfAccount && (localCfToken !== cloudCfToken || localCfAccount !== cloudCfAccount)) {
      await setCloudCredential('cloudflare_r2', {
        apiToken: localCfToken,
        accountId: localCfAccount,
        bucket: localCfBucket || 'mba-cloud-vault',
      });
      summary.pushedKeys.push('cloudflare_r2');
      summary.r2Hydrated = true;
    } else if ((!localCfToken || !localCfAccount) && cloudCfToken && cloudCfAccount) {
      process.env.CLOUDFLARE_API_TOKEN = cloudCfToken;
      process.env.CLOUDFLARE_ACCOUNT_ID = cloudCfAccount;
      if (cloudCfBucket) process.env.CLOUDFLARE_R2_BUCKET = cloudCfBucket;
      envUpdates.CLOUDFLARE_API_TOKEN = cloudCfToken;
      envUpdates.CLOUDFLARE_ACCOUNT_ID = cloudCfAccount;
      if (cloudCfBucket) envUpdates.CLOUDFLARE_R2_BUCKET = cloudCfBucket;
      summary.r2Hydrated = true;
    } else if (localCfToken && localCfAccount) {
      summary.r2Hydrated = true;
    }
  } catch {
    // non-fatal
  }

  if (Object.keys(envUpdates).length > 0) {
    upsertLocalEnvVars(envUpdates);
  }

  return summary;
}

export async function autoBootstrapCloudEnv(): Promise<{
  supabaseBootstrapped: boolean;
  credentialsSynced: CredentialSyncSummary | null;
}> {
  let supabaseBootstrapped = false;

  if (!isSupabaseConfigured()) {
    const mgmtToken = (
      process.env.SUPABASE_ACCESS_TOKEN ||
      process.env.SUPABASE_MANAGEMENT_TOKEN ||
      ''
    ).trim();
    if (mgmtToken) {
      try {
        await resolveAndConnectSupabase({
          managementToken: mgmtToken,
          projectName: process.env.SUPABASE_PROJECT_NAME,
          schema: process.env.SUPABASE_SCHEMA || 'mba',
        });
        supabaseBootstrapped = true;
        console.log('[bootstrap] Auto-connected Supabase via SUPABASE_ACCESS_TOKEN.');
      } catch (err) {
        console.warn(
          '[bootstrap] Could not auto-connect Supabase via SUPABASE_ACCESS_TOKEN:',
          err instanceof Error ? err.message : String(err)
        );
      }
    }
  }

  if (!isSupabaseConfigured()) {
    return { supabaseBootstrapped, credentialsSynced: null };
  }

  const credentialsSynced = await syncCredentialsWithCloud();
  return { supabaseBootstrapped, credentialsSynced };
}

