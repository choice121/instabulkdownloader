import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getBufferStatus } from './bufferService';
import { startCloudAutopilotJob } from './autopilotService';
import { listCloudVaultAssets, startCloudVaultSaveJob } from './cloudVault';
import { fetchMediaByTab } from './instagramService';
import { isBlockedSourceHandle } from './postComposer';
import { isSupabaseConfigured } from './supabaseSync';

const REFILL_STATE_ID = 'auto_refill_v1';

export interface AccountSourceLane {
  channelHandle: string;
  sourceHandles: string[];
  fetchOrder: 'oldest_source' | 'newest_source';
  dailyMix: '2_tour_1_info' | '3_discovery' | '2_discovery_1_sc';
  pricingTier: 'standard' | 'value';
}

export const DEFAULT_ACCOUNT_LANES: AccountSourceLane[] = [
  {
    channelHandle: 'rentagainwithchoi',
    sourceHandles: ['therealtyinfluence_atx', 'therealtyinfluence'],
    fetchOrder: 'newest_source',
    dailyMix: '2_tour_1_info',
    pricingTier: 'value',
  },
  {
    channelHandle: 'choiceproperties0',
    sourceHandles: ['erikvazquezrealestate'],
    fetchOrder: 'oldest_source',
    dailyMix: '3_discovery',
    pricingTier: 'standard',
  },
  {
    channelHandle: 'choicerentalsolutions1',
    sourceHandles: ['erikvazquezrealestate'],
    fetchOrder: 'oldest_source',
    dailyMix: '2_discovery_1_sc',
    pricingTier: 'standard',
  },
];

export interface AutoRefillConfig {
  autoRefillEnabled: boolean;
  sourceHandle: string;
  accountLanes: AccountSourceLane[];
  blockedSourceHandles: string[];
  minQueuePerChannel: number;
  targetMaxDailyPosts: number;
  lastRunAt: number | null;
  lastStatus: string;
  updatedAt: number;
}

const DEFAULT_REFILL_CONFIG = (): AutoRefillConfig => ({
  autoRefillEnabled: false,
  sourceHandle: 'erikvazquezrealestate',
  accountLanes: DEFAULT_ACCOUNT_LANES.map((lane) => ({ ...lane, sourceHandles: [...lane.sourceHandles] })),
  blockedSourceHandles: ['therealtyinfluence_htx'],
  minQueuePerChannel: 4,
  targetMaxDailyPosts: 3,
  lastRunAt: null,
  lastStatus: 'Paused — awaiting owner review of first 2+1 second-chance preview batch.',
  updatedAt: Date.now(),
});

let cachedConfig: AutoRefillConfig | null = null;
let refillRunning = false;

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

function getDb(): SupabaseClient<any, string> | null {
  if (!isSupabaseConfigured()) return null;
  return createClient<any, string>(
    process.env.SUPABASE_URL!.trim(),
    process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
    {
      db: { schema: getSchemaName() },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }
  );
}

function sanitizeSourceHandles(list: string[]): string[] {
  return list
    .map((h) => String(h || '').replace(/^@/, '').trim().toLowerCase())
    .filter((h) => h && !isBlockedSourceHandle(h));
}

export async function getAutoRefillConfig(): Promise<AutoRefillConfig> {
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('studio_state')
      .select('settings_json')
      .eq('id', REFILL_STATE_ID)
      .maybeSingle();
    if (data?.settings_json && typeof data.settings_json === 'object') {
      const raw = data.settings_json as Partial<AutoRefillConfig>;
      const lanes = Array.isArray(raw.accountLanes) && raw.accountLanes.length > 0
        ? raw.accountLanes.map((lane) => ({
            ...lane,
            sourceHandles: sanitizeSourceHandles(lane.sourceHandles || []),
          }))
        : DEFAULT_ACCOUNT_LANES.map((lane) => ({ ...lane, sourceHandles: [...lane.sourceHandles] }));
      cachedConfig = {
        ...DEFAULT_REFILL_CONFIG(),
        ...raw,
        sourceHandle: isBlockedSourceHandle(raw.sourceHandle || '')
          ? 'erikvazquezrealestate'
          : (raw.sourceHandle || 'erikvazquezrealestate'),
        accountLanes: lanes,
        blockedSourceHandles: ['therealtyinfluence_htx'],
      };
      return cachedConfig;
    }
  }
  if (!cachedConfig) cachedConfig = DEFAULT_REFILL_CONFIG();
  return cachedConfig;
}

export async function updateAutoRefillConfig(
  patch: Partial<
    Pick<
      AutoRefillConfig,
      'autoRefillEnabled' | 'sourceHandle' | 'accountLanes' | 'minQueuePerChannel' | 'targetMaxDailyPosts'
    >
  >
): Promise<AutoRefillConfig> {
  const cur = await getAutoRefillConfig();
  let nextSourceHandle = cur.sourceHandle;
  if (typeof patch.sourceHandle === 'string' && patch.sourceHandle.trim()) {
    const cleaned = patch.sourceHandle.replace(/^@/, '').trim();
    if (isBlockedSourceHandle(cleaned)) {
      throw new Error(`Source @${cleaned} is permanently blocked by owner policy.`);
    }
    nextSourceHandle = cleaned;
  }

  let nextLanes = cur.accountLanes;
  if (Array.isArray(patch.accountLanes) && patch.accountLanes.length > 0) {
    nextLanes = patch.accountLanes.map((lane) => {
      const safeSources = sanitizeSourceHandles(lane.sourceHandles || []);
      if (safeSources.length === 0) {
        throw new Error(`Lane @${lane.channelHandle} must keep at least one allowed source handle.`);
      }
      return {
        ...lane,
        channelHandle: lane.channelHandle.replace(/^@/, '').trim().toLowerCase(),
        sourceHandles: safeSources,
      };
    });
  }

  const next: AutoRefillConfig = {
    ...cur,
    ...(typeof patch.autoRefillEnabled === 'boolean' ? { autoRefillEnabled: patch.autoRefillEnabled } : {}),
    sourceHandle: nextSourceHandle,
    accountLanes: nextLanes,
    blockedSourceHandles: ['therealtyinfluence_htx'],
    ...(typeof patch.minQueuePerChannel === 'number'
      ? { minQueuePerChannel: Math.max(1, Math.min(10, Math.round(patch.minQueuePerChannel))) }
      : {}),
    ...(typeof patch.targetMaxDailyPosts === 'number'
      ? { targetMaxDailyPosts: Math.max(1, Math.min(5, Math.round(patch.targetMaxDailyPosts))) }
      : {}),
    updatedAt: Date.now(),
  };
  cachedConfig = next;
  const db = getDb();
  if (db) {
    await db.from('studio_state').upsert(
      {
        id: REFILL_STATE_ID,
        settings_json: next,
        updated_at: new Date(next.updatedAt).toISOString(),
      },
      { onConflict: 'id' }
    );
  }
  return next;
}

async function saveConfigStatus(msg: string): Promise<void> {
  const cur = await getAutoRefillConfig();
  cur.lastRunAt = Date.now();
  cur.lastStatus = msg;
  cur.updatedAt = Date.now();
  cachedConfig = cur;
  const db = getDb();
  if (db) {
    await db.from('studio_state').upsert(
      {
        id: REFILL_STATE_ID,
        settings_json: cur,
        updated_at: new Date(cur.updatedAt).toISOString(),
      },
      { onConflict: 'id' }
    );
  }
}

export async function runQueueRefillCheck(options?: { force?: boolean }): Promise<{
  triggered: boolean;
  message: string;
}> {
  if (refillRunning) {
    return { triggered: false, message: 'Auto-refill check already running.' };
  }
  const cfg = await getAutoRefillConfig();
  if (!options?.force && !cfg.autoRefillEnabled) {
    return { triggered: false, message: 'Auto-refill is paused.' };
  }

  refillRunning = true;
  try {
    const [buf, assets] = await Promise.all([getBufferStatus(), listCloudVaultAssets({ sort: 'oldest_source' })]);
    if (!buf.configured || buf.channels.length === 0) {
      const msg = 'Skipped refill: no Buffer channels connected.';
      await saveConfigStatus(msg);
      return { triggered: false, message: msg };
    }

    const scheduledByCh = new Map<string, number>();
    for (const ch of buf.channels) scheduledByCh.set(ch.id, 0);
    for (const a of assets) {
      if (a.status === 'shared' && a.publishChannel === 'buffer' && a.bufferChannelId) {
        scheduledByCh.set(a.bufferChannelId, (scheduledByCh.get(a.bufferChannelId) || 0) + 1);
      }
    }

    const needyChannels = buf.channels.filter(
      (ch) => (scheduledByCh.get(ch.id) || 0) < cfg.minQueuePerChannel
    );

    if (!options?.force && needyChannels.length === 0) {
      const msg = `Queues healthy (all channels >= ${cfg.minQueuePerChannel} scheduled).`;
      await saveConfigStatus(msg);
      return { triggered: false, message: msg };
    }

    // First schedule any ready unscheduled videos already in Cloud Vault (excluding permanently blocked sources)
    const readyUnsched = assets.filter(
      (a) =>
        a.status === 'ready' &&
        a.fileAvailable &&
        !a.scheduledFor &&
        a.mimeType.startsWith('video/') &&
        !isBlockedSourceHandle(a.owner || '')
    );
    if (readyUnsched.length >= 3) {
      await startCloudAutopilotJob({
        batchSize: Math.min(readyUnsched.length, needyChannels.length * 3 || 6),
        maxDailyPosts: cfg.targetMaxDailyPosts,
        jitterEnabled: true,
        order: 'oldest_source',
        channel: 'buffer',
        intentMode: 'auto_3_plus_2',
      });
      const msg = `Scheduled batch from ${readyUnsched.length} ready Cloud Vault clips.`;
      await saveConfigStatus(msg);
      return { triggered: true, message: msg };
    }

    // Determine source lane for the most needy channel (defaulting to erikvazquezrealestate)
    const targetCh = needyChannels[0] || buf.channels[0];
    const targetHandle = String(targetCh?.name || '').toLowerCase();
    const matchedLane = cfg.accountLanes.find((l) => targetHandle.includes(l.channelHandle));
    const candidateSources = sanitizeSourceHandles(
      matchedLane ? matchedLane.sourceHandles : [cfg.sourceHandle]
    );
    const fetchOrder = matchedLane?.fetchOrder || 'oldest_source';

    if (candidateSources.length === 0) {
      const msg = 'No allowed source handles configured for refill.';
      await saveConfigStatus(msg);
      return { triggered: false, message: msg };
    }

    const knownShortcodes = new Set(assets.map((a) => a.shortcode.toLowerCase()));
    let chosenSource = candidateSources[0];
    let freshItems: Awaited<ReturnType<typeof fetchMediaByTab>>['items'] = [];

    for (const handle of candidateSources) {
      if (isBlockedSourceHandle(handle)) continue;
      const page = await fetchMediaByTab(`https://www.instagram.com/${handle}`, 'reels', 30);
      const list = (page.items || []).filter(
        (it) =>
          it.type === 'video' &&
          it.shortcode &&
          !knownShortcodes.has(it.shortcode.toLowerCase()) &&
          !isBlockedSourceHandle(it.ownerUsername || handle)
      );
      list.sort((a, b) =>
        fetchOrder === 'newest_source'
          ? (b.takenAt || 0) - (a.takenAt || 0)
          : (a.takenAt || 0) - (b.takenAt || 0)
      );
      if (list.length > 0) {
        chosenSource = handle;
        freshItems = list.slice(0, 6);
        break;
      }
    }

    if (freshItems.length === 0) {
      const msg = `No fresh unused reels found across allowed sources (${candidateSources.map((s) => `@${s}`).join(', ')}).`;
      await saveConfigStatus(msg);
      return { triggered: false, message: msg };
    }

    await startCloudVaultSaveJob(freshItems, {
      skipDuplicates: true,
      ytQuality: '1080p',
      ytFormat: 'mp4',
    });
    const orderLabel = fetchOrder === 'newest_source' ? 'newest' : 'oldest';
    const msg = `Queued ${freshItems.length} ${orderLabel} unused @${chosenSource} reels for 1080p DASH download.`;
    await saveConfigStatus(msg);
    return { triggered: true, message: msg };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Auto-refill check failed.';
    await saveConfigStatus(msg);
    return { triggered: false, message: msg };
  } finally {
    refillRunning = false;
  }
}
