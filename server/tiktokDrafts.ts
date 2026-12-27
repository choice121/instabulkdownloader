import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { CloudVaultAsset, TikTokConnectedAccount, TikTokDraftsStatus } from '../src/types/instagram';
import {
  fetchCloudVaultObjectStream,
  getCloudVaultAssetById,
  updateCloudVaultAssetFields,
  updateCloudVaultAssetStatus,
} from './cloudVault';
import { reconcilePublishedBufferPosts } from './bufferService';
import { runSafeAutoReplyTick } from './commentReviewService';
import { runQueueRefillCheck } from './autoRefillService';
import { recordRotationUsed } from './postComposer';
import { isSupabaseConfigured } from './supabaseSync';

export const TIKTOK_CALLBACK_PATH = '/api/v1/tiktok/oauth/callback';
export const TIKTOK_STATE_COOKIE_NAME = 'tiktok_oauth_nonce';
const TIKTOK_AUTH_URL = 'https://www.tiktok.com/v2/auth/authorize/';
const TIKTOK_TOKEN_URL = 'https://open.tiktokapis.com/v2/oauth/token/';
const TIKTOK_USER_INFO_URL = 'https://open.tiktokapis.com/v2/user/info/?fields=open_id,display_name,avatar_url';
const TIKTOK_INBOX_INIT_URL = 'https://open.tiktokapis.com/v2/post/publish/inbox/video/init/';
const TIKTOK_STATUS_FETCH_URL = 'https://open.tiktokapis.com/v2/post/publish/status/fetch/';
const TIKTOK_SCOPE = 'user.info.basic,video.upload';
const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 500;
const DAILY_SOFT_LIMIT = 5;
const MAX_SINGLE_CHUNK_BYTES = 64 * 1024 * 1024;
const MULTIPART_CHUNK_BYTES = 10 * 1024 * 1024;

interface PendingStateEntry {
  nonceHash: string;
  expiresAt: number;
}

interface TikTokAccountRow {
  open_id: string;
  username: string;
  display_name: string;
  avatar_url: string;
  access_token: string;
  refresh_token: string;
  scope: string;
  access_expires_at: number;
  refresh_expires_at: number;
  daily_sent_count: number;
  daily_sent_date: string;
  connected_at: number;
}

const globalStore = globalThis as typeof globalThis & {
  __tiktokOAuthPendingStates?: Map<string, PendingStateEntry>;
};
const pendingStates = (globalStore.__tiktokOAuthPendingStates ??= new Map());

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

function getSupabaseDb(): SupabaseClient<any, string> | null {
  if (!isSupabaseConfigured()) return null;
  const url = process.env.SUPABASE_URL!.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  return createClient<any, string>(url, key, {
    db: { schema: getSchemaName() },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function todayUtc(): string {
  return new Date().toISOString().slice(0, 10);
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

function maskKey(value: string | null | undefined): string | null {
  const clean = String(value || '').trim();
  if (!clean) return null;
  if (clean.length <= 8) return '***';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

export function getTikTokAppBaseUrl(): string {
  const raw = (
    process.env.PUBLIC_APP_URL ||
    process.env.APP_URL ||
    `http://localhost:${process.env.PORT || 3000}`
  ).trim();
  return raw.replace(/\/+$/, '');
}

export function getTikTokRedirectUri(): string {
  return `${getTikTokAppBaseUrl()}${TIKTOK_CALLBACK_PATH}`;
}

export function parseCookieHeader(cookieHeader: string | undefined): Record<string, string> {
  const out: Record<string, string> = {};
  if (!cookieHeader) return out;
  for (const part of cookieHeader.split(';')) {
    const idx = part.indexOf('=');
    if (idx <= 0) continue;
    const key = part.slice(0, idx).trim();
    const val = part.slice(idx + 1).trim();
    try {
      out[key] = decodeURIComponent(val);
    } catch {
      out[key] = val;
    }
  }
  return out;
}

function upsertEnvVars(updates: Record<string, string>): void {
  const envPath = path.resolve(process.cwd(), '.env');
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const seen = new Set<string>();

  const nextLines = lines.map((line) => {
    const idx = line.indexOf('=');
    if (idx <= 0 || line.trim().startsWith('#')) return line;
    const k = line.slice(0, idx).trim();
    if (Object.prototype.hasOwnProperty.call(updates, k)) {
      seen.add(k);
      return `${k}=${updates[k]}`;
    }
    return line;
  });

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k)) nextLines.push(`${k}=${v}`);
  }
  fs.writeFileSync(envPath, nextLines.join('\n').replace(/\n{3,}/g, '\n\n') + '\n', { mode: 0o600 });
}

async function resolveTikTokCredentials(): Promise<{
  clientKey: string;
  clientSecret: string;
  source: 'env' | 'supabase' | 'none';
}> {
  const envKey = (process.env.TIKTOK_CLIENT_KEY || '').trim();
  const envSecret = (process.env.TIKTOK_CLIENT_SECRET || '').trim();
  if (envKey && envSecret) {
    return { clientKey: envKey, clientSecret: envSecret, source: 'env' };
  }

  const db = getSupabaseDb();
  if (db) {
    const { data } = await db
      .from('credentials')
      .select('value_json')
      .eq('key', 'tiktok_oauth')
      .maybeSingle();
    const val = (data?.value_json || {}) as { clientKey?: string; clientSecret?: string };
    if (val.clientKey && val.clientSecret) {
      const ck = val.clientKey.trim();
      const cs = val.clientSecret.trim();
      process.env.TIKTOK_CLIENT_KEY = ck;
      process.env.TIKTOK_CLIENT_SECRET = cs;
      return { clientKey: ck, clientSecret: cs, source: 'supabase' };
    }
  }
  return { clientKey: '', clientSecret: '', source: 'none' };
}

export async function saveTikTokCredentials(input: {
  clientKey: string;
  clientSecret: string;
}): Promise<TikTokDraftsStatus> {
  const clientKey = String(input.clientKey || '').trim();
  const clientSecret = String(input.clientSecret || '').trim();
  if (!clientKey || !clientSecret) {
    throw new Error('Both TikTok Client Key and Client Secret are required.');
  }

  process.env.TIKTOK_CLIENT_KEY = clientKey;
  process.env.TIKTOK_CLIENT_SECRET = clientSecret;
  try {
    upsertEnvVars({
      TIKTOK_CLIENT_KEY: clientKey,
      TIKTOK_CLIENT_SECRET: clientSecret,
    });
  } catch {
    // Non-fatal on read-only filesystems
  }

  const db = getSupabaseDb();
  if (db) {
    await db.from('credentials').upsert(
      {
        key: 'tiktok_oauth',
        value_json: { clientKey, clientSecret },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  }
  return getTikTokDraftsStatus();
}

function rowToAccount(row: TikTokAccountRow): TikTokConnectedAccount {
  const today = todayUtc();
  return {
    openId: row.open_id,
    username: row.username || '',
    displayName: row.display_name || row.username || 'TikTok Account',
    avatarUrl: row.avatar_url || '',
    scope: row.scope || '',
    accessExpiresAt: Number(row.access_expires_at) || 0,
    refreshExpiresAt: Number(row.refresh_expires_at) || 0,
    dailySentCount: row.daily_sent_date === today ? Number(row.daily_sent_count) || 0 : 0,
    dailySentDate: today,
    connectedAt: Number(row.connected_at) || Date.now(),
  };
}

export async function listConnectedTikTokAccounts(): Promise<TikTokConnectedAccount[]> {
  const db = getSupabaseDb();
  if (!db) return [];
  const { data, error } = await db
    .from('tiktok_accounts')
    .select('*')
    .order('connected_at', { ascending: true });
  if (error) return [];
  return ((data as TikTokAccountRow[] | null) || []).map(rowToAccount);
}

export async function getTikTokDraftsStatus(): Promise<TikTokDraftsStatus> {
  const [creds, accounts] = await Promise.all([
    resolveTikTokCredentials(),
    listConnectedTikTokAccounts(),
  ]);
  return {
    configured: Boolean(creds.clientKey && creds.clientSecret),
    clientKeyMasked: maskKey(creds.clientKey),
    redirectUri: getTikTokRedirectUri(),
    callbackPath: TIKTOK_CALLBACK_PATH,
    source: creds.source,
    accounts,
    dailySoftLimit: DAILY_SOFT_LIMIT,
  };
}

export async function disconnectTikTokAccount(openId: string): Promise<boolean> {
  const db = getSupabaseDb();
  if (!db) throw new Error('Supabase is not configured.');
  const { error } = await db.from('tiktok_accounts').delete().eq('open_id', openId);
  if (error) throw new Error(error.message);
  return true;
}

export function createTikTokOAuthState(): { state: string; nonce: string } {
  const now = Date.now();
  for (const [k, v] of pendingStates.entries()) {
    if (v.expiresAt <= now) pendingStates.delete(k);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldest = pendingStates.keys().next().value;
    if (!oldest) break;
    pendingStates.delete(oldest);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce };
}

function consumeTikTokOAuthState(incomingState: string | undefined, cookieNonce: string | undefined): boolean {
  if (!incomingState || !cookieNonce) return false;
  const entry = pendingStates.get(incomingState);
  if (!entry) return false;
  pendingStates.delete(incomingState);
  if (entry.expiresAt <= Date.now()) return false;
  const expected = Buffer.from(entry.nonceHash, 'utf8');
  const actual = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  return expected.length === actual.length && crypto.timingSafeEqual(expected, actual);
}

export async function buildTikTokAuthorizeUrl(): Promise<{ url: string; nonce: string }> {
  const creds = await resolveTikTokCredentials();
  if (!creds.clientKey || !creds.clientSecret) {
    throw new Error('Configure your TikTok Sandbox Client Key and Client Secret in Settings first.');
  }
  const { state, nonce } = createTikTokOAuthState();
  const params = new URLSearchParams({
    client_key: creds.clientKey,
    response_type: 'code',
    scope: TIKTOK_SCOPE,
    redirect_uri: getTikTokRedirectUri(),
    state,
  });
  return { url: `${TIKTOK_AUTH_URL}?${params.toString()}`, nonce };
}

export function renderTikTokOAuthCallbackHtml(success: boolean, message?: string): string {
  const payload = success
    ? { type: 'TIKTOK_OAUTH_SUCCESS', label: message || 'Account connected' }
    : { type: 'TIKTOK_OAUTH_ERROR', error: message || 'TikTok connection failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const text = success
    ? 'TikTok account connected successfully. This window will close automatically.'
    : 'Could not connect TikTok account. You can close this window and try again.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>TikTok Account Connection</title></head>
  <body style="font-family: -apple-system, BlinkMacSystemFont, sans-serif; padding: 32px; text-align: center;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${text}</p>
  </body>
</html>`;
}

export async function completeTikTokOAuthCallback(input: {
  code?: string;
  state?: string;
  cookieNonce?: string;
  error?: string;
  errorDescription?: string;
}): Promise<{ ok: boolean; status: number; message: string }> {
  if (input.error) {
    return { ok: false, status: 400, message: input.errorDescription || input.error };
  }
  if (!consumeTikTokOAuthState(input.state, input.cookieNonce)) {
    return {
      ok: false,
      status: 400,
      message: 'Security check failed (expired or missing state cookie). Please allow cookies and try again.',
    };
  }
  if (!input.code) {
    return { ok: false, status: 400, message: 'Missing authorization code from TikTok.' };
  }

  const creds = await resolveTikTokCredentials();
  if (!creds.clientKey || !creds.clientSecret) {
    return { ok: false, status: 500, message: 'TikTok credentials are not configured on the server.' };
  }
  const db = getSupabaseDb();
  if (!db) {
    return { ok: false, status: 500, message: 'Supabase is required to store connected TikTok accounts.' };
  }

  let tokenJson: Record<string, any>;
  try {
    const body = new URLSearchParams({
      client_key: creds.clientKey,
      client_secret: creds.clientSecret,
      code: input.code,
      grant_type: 'authorization_code',
      redirect_uri: getTikTokRedirectUri(),
    });
    const tokenRes = await fetch(TIKTOK_TOKEN_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: body.toString(),
    });
    tokenJson = (await tokenRes.json()) as Record<string, any>;
    if (!tokenRes.ok || !tokenJson.access_token || !tokenJson.open_id) {
      return {
        ok: false,
        status: 400,
        message: tokenJson.error_description || tokenJson.error || 'TikTok token exchange failed.',
      };
    }
  } catch (err) {
    return {
      ok: false,
      status: 500,
      message: err instanceof Error ? err.message : 'Failed contacting TikTok token endpoint.',
    };
  }

  const accessToken = String(tokenJson.access_token);
  const refreshToken = String(tokenJson.refresh_token || '');
  const openId = String(tokenJson.open_id);
  const scope = String(tokenJson.scope || TIKTOK_SCOPE);
  const now = Date.now();
  const accessExpiresAt = now + (Number(tokenJson.expires_in) || 86400) * 1000;
  const refreshExpiresAt = now + (Number(tokenJson.refresh_expires_in) || 30 * 86400) * 1000;

  let displayName = 'TikTok Account';
  let avatarUrl = '';
  try {
    const userRes = await fetch(TIKTOK_USER_INFO_URL, {
      headers: { Authorization: `Bearer ${accessToken}` },
    });
    const userJson = (await userRes.json()) as {
      data?: { user?: { display_name?: string; avatar_url?: string } };
    };
    const user = userJson?.data?.user;
    if (user?.display_name) displayName = String(user.display_name);
    if (user?.avatar_url) avatarUrl = String(user.avatar_url);
  } catch {
    // non-fatal; account still connects cleanly
  }

  const { error: upsertErr } = await db.from('tiktok_accounts').upsert(
    {
      open_id: openId,
      username: displayName,
      display_name: displayName,
      avatar_url: avatarUrl,
      access_token: accessToken,
      refresh_token: refreshToken,
      scope,
      access_expires_at: accessExpiresAt,
      refresh_expires_at: refreshExpiresAt,
      connected_at: now,
      updated_at: new Date(now).toISOString(),
    },
    { onConflict: 'open_id' }
  );
  if (upsertErr) {
    return { ok: false, status: 500, message: upsertErr.message };
  }
  return { ok: true, status: 200, message: displayName };
}

async function getValidAccountAccessToken(openId: string): Promise<{
  row: TikTokAccountRow;
  accessToken: string;
}> {
  const db = getSupabaseDb();
  if (!db) throw new Error('Supabase is not configured.');
  const { data, error } = await db
    .from('tiktok_accounts')
    .select('*')
    .eq('open_id', openId)
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) throw new Error('Connected TikTok account not found. Please reconnect it in Settings.');

  const row = data as TikTokAccountRow;
  const now = Date.now();
  if (row.access_token && Number(row.access_expires_at) > now + 60_000) {
    return { row, accessToken: row.access_token };
  }

  if (!row.refresh_token) {
    throw new Error('TikTok login expired. Reconnect this account in Settings.');
  }
  const creds = await resolveTikTokCredentials();
  if (!creds.clientKey || !creds.clientSecret) {
    throw new Error('TikTok Client Key / Secret missing on server.');
  }

  const body = new URLSearchParams({
    client_key: creds.clientKey,
    client_secret: creds.clientSecret,
    grant_type: 'refresh_token',
    refresh_token: row.refresh_token,
  });
  const refreshRes = await fetch(TIKTOK_TOKEN_URL, {
    method: 'POST',
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: body.toString(),
  });
  const refreshJson = (await refreshRes.json()) as Record<string, any>;
  if (!refreshRes.ok || !refreshJson.access_token) {
    throw new Error(refreshJson.error_description || 'Could not refresh TikTok login. Reconnect this account.');
  }

  const nextAccess = String(refreshJson.access_token);
  const nextRefresh = String(refreshJson.refresh_token || row.refresh_token);
  const accessExpiresAt = now + (Number(refreshJson.expires_in) || 86400) * 1000;
  const refreshExpiresAt = now + (Number(refreshJson.refresh_expires_in) || 30 * 86400) * 1000;

  await db
    .from('tiktok_accounts')
    .update({
      access_token: nextAccess,
      refresh_token: nextRefresh,
      access_expires_at: accessExpiresAt,
      refresh_expires_at: refreshExpiresAt,
      updated_at: new Date(now).toISOString(),
    })
    .eq('open_id', openId);

  return {
    row: { ...row, access_token: nextAccess, refresh_token: nextRefresh, access_expires_at: accessExpiresAt },
    accessToken: nextAccess,
  };
}

export async function sendCloudAssetToTikTokDrafts(input: {
  assetId: string;
  openId: string;
  allowReassign?: boolean;
}): Promise<{ publishId: string; accountLabel: string; asset: any }> {
  const db = getSupabaseDb();
  if (!db) throw new Error('Supabase is not configured.');

  const asset = await getCloudVaultAssetById(input.assetId);
  if (!asset) throw new Error('Cloud Vault video not found.');
  if (!asset.fileAvailable) {
    throw new Error('This video file was already cleared from cloud storage.');
  }

  // Strict unique-account safeguard to help protect accounts from repost penalties
  if (
    asset.tiktokSentAt &&
    asset.targetAccountId &&
    asset.targetAccountId !== input.openId &&
    !input.allowReassign
  ) {
    throw new Error(
      `This video was already sent to ${asset.targetAccountLabel || 'another TikTok account'}. Pick a unique clip or confirm reassignment.`
    );
  }

  const { row: account, accessToken } = await getValidAccountAccessToken(input.openId);
  const accountLabel = account.display_name || account.username || 'TikTok Account';
  const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mba-tt-draft-'));
  const tempFile = path.join(tempDir, 'clip.mp4');

  await db
    .from('cloud_assets')
    .update({
      target_account_id: account.open_id,
      target_account_label: accountLabel,
      tiktok_send_status: 'sending',
      tiktok_last_error: null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', asset.id);

  try {
    const upstream = await fetchCloudVaultObjectStream(asset);
    if (!upstream.ok || !upstream.body) {
      throw new Error(`Could not read video from cloud storage (HTTP ${upstream.status}).`);
    }
    await pipeline(Readable.fromWeb(upstream.body as any), fs.createWriteStream(tempFile));

    const videoSize = fs.statSync(tempFile).size;
    if (videoSize <= 0) throw new Error('Downloaded cloud video file is empty.');

    const chunkSize = videoSize <= MAX_SINGLE_CHUNK_BYTES ? videoSize : MULTIPART_CHUNK_BYTES;
    const totalChunkCount = Math.max(1, Math.ceil(videoSize / chunkSize));

    const initRes = await fetch(TIKTOK_INBOX_INIT_URL, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: chunkSize,
          total_chunk_count: totalChunkCount,
        },
      }),
    });
    const initJson = (await initRes.json()) as {
      data?: { publish_id?: string; upload_url?: string };
      error?: { code?: string; message?: string };
    };
    if (!initRes.ok || !initJson.data?.upload_url || !initJson.data?.publish_id) {
      const reason = initJson.error?.message || initJson.error?.code || `HTTP ${initRes.status}`;
      throw new Error(`TikTok rejected upload init: ${reason}`);
    }

    const uploadUrl = initJson.data.upload_url;
    const publishId = initJson.data.publish_id;
    const fd = fs.openSync(tempFile, 'r');
    try {
      for (let i = 0; i < totalChunkCount; i += 1) {
        const start = i * chunkSize;
        const end = i === totalChunkCount - 1 ? videoSize - 1 : Math.min(videoSize - 1, start + chunkSize - 1);
        const len = end - start + 1;
        const buffer = Buffer.allocUnsafe(len);
        fs.readSync(fd, buffer, 0, len, start);

        const putRes = await fetch(uploadUrl, {
          method: 'PUT',
          headers: {
            'Content-Type': asset.mimeType || 'video/mp4',
            'Content-Length': String(len),
            'Content-Range': `bytes ${start}-${end}/${videoSize}`,
          },
          body: buffer,
        });
        if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
          throw new Error(`TikTok chunk upload failed (HTTP ${putRes.status}).`);
        }
      }
    } finally {
      fs.closeSync(fd);
    }

    const now = Date.now();
    const today = todayUtc();
    const nextDailyCount = account.daily_sent_date === today ? (Number(account.daily_sent_count) || 0) + 1 : 1;

    const nextPlan = asset.postPlan
      ? { ...asset.postPlan, reviewStatus: 'published' as const, updatedAt: now }
      : undefined;

    await Promise.all([
      db
        .from('cloud_assets')
        .update({
          status: 'shared',
          shared_at: asset.sharedAt || now,
          publish_channel: 'tiktok_inbox',
          target_account_id: account.open_id,
          target_account_label: accountLabel,
          tiktok_publish_id: publishId,
          tiktok_sent_at: now,
          tiktok_send_status: 'sent',
          tiktok_last_error: null,
          ...(nextPlan ? { post_plan_json: nextPlan } : {}),
          updated_at: new Date(now).toISOString(),
        })
        .eq('id', asset.id),
      db
        .from('tiktok_accounts')
        .update({
          daily_sent_count: nextDailyCount,
          daily_sent_date: today,
          updated_at: new Date(now).toISOString(),
        })
        .eq('open_id', account.open_id),
    ]);

    if (asset.postPlan) {
      await recordRotationUsed(account.open_id, asset.postPlan).catch(() => {});
    }

    const updatedAsset = await getCloudVaultAssetById(asset.id);
    return { publishId, accountLabel, asset: updatedAsset };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Failed sending draft to TikTok.';
    await db
      .from('cloud_assets')
      .update({
        tiktok_send_status: 'error',
        tiktok_last_error: msg.slice(0, 500),
        updated_at: new Date().toISOString(),
      })
      .eq('id', asset.id);
    throw new Error(msg);
  } finally {
    fs.rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function scheduleCloudAssetForTikTokInbox(input: {
  assetId: string;
  openId: string;
  dueAtMs: number;
  allowReassign?: boolean;
}): Promise<CloudVaultAsset> {
  const asset = await getCloudVaultAssetById(input.assetId);
  if (!asset) throw new Error('Cloud Vault video not found.');
  if (!asset.fileAvailable) throw new Error('Video file was already cleared from cloud storage.');

  if (
    asset.tiktokSentAt &&
    asset.targetAccountId &&
    asset.targetAccountId !== input.openId &&
    !input.allowReassign
  ) {
    throw new Error(
      `This video was already sent to ${asset.targetAccountLabel || 'another TikTok account'}. Pick a unique clip or confirm reassignment.`
    );
  }

  const { row: account } = await getValidAccountAccessToken(input.openId);
  const accountLabel = account.display_name || account.username || 'TikTok Account';
  const now = Date.now();
  const nextPlan = asset.postPlan
    ? { ...asset.postPlan, reviewStatus: 'scheduled' as const, updatedAt: now }
    : undefined;

  const updated = await updateCloudVaultAssetFields(asset.id, {
    target_account_id: account.open_id,
    target_account_label: accountLabel,
    scheduled_for: input.dueAtMs,
    publish_channel: 'tiktok_inbox',
    tiktok_send_status: 'idle',
    tiktok_last_error: null,
    ...(nextPlan ? { post_plan_json: nextPlan } : {}),
  });

  if (asset.postPlan) {
    await recordRotationUsed(account.open_id, asset.postPlan).catch(() => {});
  }
  return updated || asset;
}

export async function fetchTikTokPublishStatus(assetId: string): Promise<{
  publishStatus: string;
  failReason: string | null;
  asset: CloudVaultAsset;
}> {
  const asset = await getCloudVaultAssetById(assetId);
  if (!asset) throw new Error('Cloud Vault video not found.');
  if (!asset.tiktokPublishId || !asset.targetAccountId) {
    throw new Error('This video has not been sent to a TikTok Inbox yet.');
  }

  const { accessToken } = await getValidAccountAccessToken(asset.targetAccountId);
  const res = await fetch(TIKTOK_STATUS_FETCH_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({ publish_id: asset.tiktokPublishId }),
    signal: AbortSignal.timeout(15_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    data?: { status?: string; fail_reason?: string };
    error?: { code?: string; message?: string };
  };
  if (!res.ok) {
    throw new Error(json.error?.message || json.error?.code || `TikTok status HTTP ${res.status}`);
  }

  const statusText = String(json.data?.status || 'UNKNOWN');
  const failReason = json.data?.fail_reason ? String(json.data.fail_reason) : null;
  let updated = asset;

  if (statusText === 'PUBLISH_COMPLETE') {
    updated =
      (await updateCloudVaultAssetStatus(asset.id, 'posted', { deleteFile: true })) || asset;
    await updateCloudVaultAssetFields(asset.id, { tiktok_last_error: null }).catch(() => {});
  } else if (statusText === 'FAILED' && failReason) {
    updated =
      (await updateCloudVaultAssetFields(asset.id, {
        tiktok_send_status: 'error',
        tiktok_last_error: failReason.slice(0, 500),
      })) || asset;
  }

  return {
    publishStatus: statusText,
    failReason,
    asset: updated,
  };
}

let dispatchRunning = false;
let lastRefillCheckAt = 0;
const REFILL_CHECK_INTERVAL_MS = 60 * 60 * 1000;

export async function runDueScheduledDispatches(): Promise<void> {
  if (dispatchRunning) return;
  const db = getDbOrNull();
  if (!db) return;
  dispatchRunning = true;
  try {
    const now = Date.now();
    const { data, error } = await db
      .from('cloud_assets')
      .select('id, target_account_id, scheduled_for, tiktok_send_status, tiktok_sent_at')
      .eq('publish_channel', 'tiktok_inbox')
      .is('file_deleted_at', null)
      .is('tiktok_sent_at', null)
      .lte('scheduled_for', now)
      .limit(10);

    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{
        id: string;
        target_account_id: string | null;
        tiktok_send_status: string | null;
      }>) {
        if (!row.target_account_id) continue;
        if (row.tiktok_send_status === 'sending' || row.tiktok_send_status === 'sent' || row.tiktok_send_status === 'error') {
          continue;
        }
        try {
          await sendCloudAssetToTikTokDrafts({
            assetId: row.id,
            openId: row.target_account_id,
            allowReassign: true,
          });
        } catch {
          // Error already persisted on row by sendCloudAssetToTikTokDrafts
        }
      }
    }

    // Auto-delete cloud video files once Buffer confirms a scheduled post is 'sent' (+ record pending pin alert email)
    await reconcilePublishedBufferPosts().catch(() => {});

    // Also auto-check sent TikTok Inbox items and delete cloud blobs once PUBLISH_COMPLETE
    const { data: sentTt } = await db
      .from('cloud_assets')
      .select('id')
      .eq('publish_channel', 'tiktok_inbox')
      .neq('status', 'posted')
      .not('tiktok_publish_id', 'is', null)
      .is('file_deleted_at', null)
      .limit(10);
    if (Array.isArray(sentTt)) {
      for (const row of sentTt as Array<{ id: string }>) {
        await fetchTikTokPublishStatus(row.id).catch(() => {});
      }
    }

    // Safe Auto-Reply Worker tick — strict no-op unless owner approves training AND enables autoReplyEnabled
    await runSafeAutoReplyTick().catch(() => {});

    // Hourly Queue-Depth Auto-Refill check — strict no-op while autoRefillEnabled is false
    if (now - lastRefillCheckAt >= REFILL_CHECK_INTERVAL_MS) {
      lastRefillCheckAt = now;
      await runQueueRefillCheck().catch(() => {});
    }
  } finally {
    dispatchRunning = false;
  }
}

function getDbOrNull(): SupabaseClient<any, string> | null {
  return getSupabaseDb();
}

export function startVaultScheduleDispatcher(): void {
  const g = globalThis as typeof globalThis & { __mbaScheduleTimer?: ReturnType<typeof setInterval> };
  if (g.__mbaScheduleTimer) return;
  g.__mbaScheduleTimer = setInterval(() => {
    void runDueScheduledDispatches().catch(() => {});
  }, 60_000);
  if (typeof g.__mbaScheduleTimer.unref === 'function') {
    g.__mbaScheduleTimer.unref();
  }
}

