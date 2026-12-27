import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { getBufferStatus } from './bufferService';
import { startCloudAutopilotJob } from './autopilotService';
import { listCloudVaultAssets, startCloudVaultSaveJob } from './cloudVault';
import { fetchMediaByTab } from './instagramService';
import { isSupabaseConfigured } from './supabaseSync';

const REFILL_STATE_ID = 'auto_refill_v1';

export interface AutoRefillConfig {
  autoRefillEnabled: boolean;
  sourceHandle: string;
  minQueuePerChannel: number;
  targetMaxDailyPosts: number;
  lastRunAt: number | null;
  lastStatus: string;
  updatedAt: number;
}

const DEFAULT_REFILL_CONFIG = (): AutoRefillConfig => ({
  autoRefillEnabled: false,
  sourceHandle: 'erikvazquezrealestate',
  minQueuePerChannel: 4,
  targetMaxDailyPosts: 3,
  lastRunAt: null,
  lastStatus: 'Idle — click Run Refill Now or enable Auto-Refill.',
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

export async function getAutoRefillConfig(): Promise<AutoRefillConfig> {
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('studio_state')
      .select('settings_json')
      .eq('id', REFILL_STATE_ID)
      .maybeSingle();
    if (data?.settings_json && typeof data.settings_json === 'object') {
      cachedConfig = {
        ...DEFAULT_REFILL_CONFIG(),
        ...(data.settings_json as Partial<AutoRefillConfig>),
      };
      return cachedConfig;
    }
  }
  if (!cachedConfig) cachedConfig = DEFAULT_REFILL_CONFIG();
  return cachedConfig;
}

export async function updateAutoRefillConfig(
  patch: Partial<Pick<AutoRefillConfig, 'autoRefillEnabled' | 'sourceHandle' | 'minQueuePerChannel' | 'targetMaxDailyPosts'>>
): Promise<AutoRefillConfig> {
  const cur = await getAutoRefillConfig();
  const next: AutoRefillConfig = {
    ...cur,
    ...(typeof patch.autoRefillEnabled === 'boolean' ? { autoRefillEnabled: patch.autoRefillEnabled } : {}),
    ...(typeof patch.sourceHandle === 'string' && patch.sourceHandle.trim()
      ? { sourceHandle: patch.sourceHandle.replace(/^@/, '').trim() }
      : {}),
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

    // First schedule any ready unscheduled videos already in Cloud Vault
    const readyUnsched = assets.filter(
      (a) => a.status === 'ready' && a.fileAvailable && !a.scheduledFor && a.mimeType.startsWith('video/')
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

    // Otherwise pull oldest unused reels from default source handle in true 1080p DASH
    const knownShortcodes = new Set(assets.map((a) => a.shortcode.toLowerCase()));
    const page = await fetchMediaByTab(`https://www.instagram.com/${cfg.sourceHandle}`, 'reels', 30);
    const freshItems = (page.items || [])
      .filter((it) => it.type === 'video' && it.shortcode && !knownShortcodes.has(it.shortcode.toLowerCase()))
      .sort((a, b) => (a.takenAt || 0) - (b.takenAt || 0))
      .slice(0, 6);

    if (freshItems.length === 0) {
      const msg = `No fresh unused reels found on @${cfg.sourceHandle}.`;
      await saveConfigStatus(msg);
      return { triggered: false, message: msg };
    }

    await startCloudVaultSaveJob(freshItems, {
      skipDuplicates: true,
      ytQuality: '1080p',
      ytFormat: 'mp4',
    });
    const msg = `Queued ${freshItems.length} oldest unused @${cfg.sourceHandle} reels for 1080p DASH download.`;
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
