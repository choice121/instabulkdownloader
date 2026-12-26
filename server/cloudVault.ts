import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CloudAssetStatus,
  CloudVaultAsset,
  CloudVaultJobStatus,
  CloudVaultProvider,
  CloudVaultStatus,
  InstagramMediaItem,
  MasteringOptions,
  PlatformType,
  PropertyPostPlan,
  YouTubeFormat,
  YouTubeQuality,
} from '../src/types/instagram';
import { isAllowedInstagramMediaUrl, resolveInstagramItemsMedia } from './instagramService';
import { masterMediaFile, normalizeMasteringOptions } from './mediaMaster';
import {
  isSupabaseConfigured,
  setCloudCredential,
  upsertDownloadedInCloud,
  upsertLocalEnvVars,
} from './supabaseSync';
import { resolveTikTokNoWatermarkUrls } from './tiktokService';
import { resolveYouTubeMediaUrls } from './youtubeService';
import { downloadWithYtdlpToFile } from './ytdlpEngine';

const DEFAULT_BUCKET = 'mba-cloud-vault';
const SAFE_KEY_REGEX = /^[a-zA-Z0-9][a-zA-Z0-9/_\-.]{1,240}$/;

interface CloudAssetRow {
  id: string;
  platform: string;
  item_id: string;
  shortcode: string;
  owner: string;
  title: string;
  caption: string;
  source_url: string;
  thumbnail_url: string;
  storage_provider: 'r2' | 'supabase';
  storage_bucket: string;
  object_key: string;
  mime_type: string;
  file_size_bytes: number;
  sha256_hash: string | null;
  status: string;
  original_posted_at: number | null;
  archived_at: number;
  shared_at: number | null;
  posted_at: number | null;
  file_deleted_at: number | null;
  target_account_id?: string | null;
  target_account_label?: string | null;
  tiktok_publish_id?: string | null;
  tiktok_sent_at?: number | null;
  tiktok_send_status?: 'idle' | 'sending' | 'sent' | 'error' | null;
  tiktok_last_error?: string | null;
  post_plan_json?: PropertyPostPlan | null;
  scheduled_for?: number | null;
  publish_channel?: 'buffer' | 'tiktok_inbox' | null;
  buffer_post_id?: string | null;
  buffer_channel_id?: string | null;
  buffer_status?: 'scheduled' | 'sent' | 'error' | null;
  buffer_error?: string | null;
  prepared_object_key?: string | null;
  prepared_at?: number | null;
}

const vaultJobs = new Map<string, CloudVaultJobStatus>();
const MAX_VAULT_JOBS = 50;

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

function getBucketName(): string {
  const raw = (process.env.CLOUDFLARE_R2_BUCKET || DEFAULT_BUCKET).trim();
  return /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test(raw) ? raw : DEFAULT_BUCKET;
}

function getSupabaseClients(): { db: SupabaseClient<any, string>; storage: SupabaseClient<any, any> } | null {
  if (!isSupabaseConfigured()) return null;
  const url = process.env.SUPABASE_URL!.trim();
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY!.trim();
  const schema = getSchemaName();
  const db = createClient<any, string>(url, key, {
    db: { schema },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  const storage = createClient<any, any>(url, key, {
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
  return { db, storage };
}

function maskAccountId(id?: string | null): string | null {
  const clean = String(id || '').trim();
  if (!clean) return null;
  if (clean.length <= 10) return '***';
  return `${clean.slice(0, 6)}...${clean.slice(-4)}`;
}

function sanitizeSegment(raw: string, fallback = 'unknown'): string {
  const cleaned = String(raw || '')
    .replace(/^@/, '')
    .replace(/[^a-zA-Z0-9._-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64);
  return cleaned || fallback;
}

export function assertSafeObjectKey(key: string): string {
  const clean = String(key || '').trim();
  if (!SAFE_KEY_REGEX.test(clean) || clean.includes('..') || clean.startsWith('/') || clean.includes('//')) {
    throw new Error('Invalid cloud storage object key.');
  }
  return clean;
}

function normalizeStatus(value: string): CloudAssetStatus {
  if (value === 'shared' || value === 'posted') return value;
  return 'ready';
}

function normalizePlatform(value: string): PlatformType {
  if (value === 'youtube' || value === 'tiktok') return value;
  return 'instagram';
}

function rowToAsset(row: CloudAssetRow): CloudVaultAsset {
  const encodedId = encodeURIComponent(row.id);
  const fileAvailable = !row.file_deleted_at;
  return {
    id: row.id,
    platform: normalizePlatform(row.platform),
    itemId: row.item_id,
    shortcode: row.shortcode,
    owner: row.owner,
    title: row.title || row.shortcode,
    caption: row.caption || '',
    sourceUrl: row.source_url || '',
    thumbnailUrl: row.thumbnail_url || '',
    storageProvider: row.storage_provider === 'r2' ? 'r2' : 'supabase',
    storageBucket: row.storage_bucket,
    objectKey: row.object_key,
    mimeType: row.mime_type || 'video/mp4',
    fileSizeBytes: Number(row.file_size_bytes) || 0,
    sha256Hash: row.sha256_hash || null,
    status: normalizeStatus(row.status),
    originalPostedAt: row.original_posted_at ? Number(row.original_posted_at) : null,
    archivedAt: Number(row.archived_at) || Date.now(),
    sharedAt: row.shared_at ? Number(row.shared_at) : null,
    postedAt: row.posted_at ? Number(row.posted_at) : null,
    fileDeletedAt: row.file_deleted_at ? Number(row.file_deleted_at) : null,
    fileAvailable,
    streamUrl: `/api/v1/vault/assets/${encodedId}/stream`,
    downloadUrl: `/api/v1/vault/assets/${encodedId}/stream?download=1`,
    targetAccountId: row.target_account_id || null,
    targetAccountLabel: row.target_account_label || null,
    tiktokPublishId: row.tiktok_publish_id || null,
    tiktokSentAt: row.tiktok_sent_at ? Number(row.tiktok_sent_at) : null,
    tiktokSendStatus: row.tiktok_send_status || null,
    tiktokLastError: row.tiktok_last_error || null,
    preparedObjectKey: row.prepared_object_key || null,
    preparedAt: row.prepared_at ? Number(row.prepared_at) : null,
    scheduledFor: row.scheduled_for ? Number(row.scheduled_for) : null,
    publishChannel: row.publish_channel || null,
    bufferPostId: row.buffer_post_id || null,
    bufferChannelId: row.buffer_channel_id || null,
    bufferStatus: row.buffer_status || null,
    bufferError: row.buffer_error || null,
    postPlan: row.post_plan_json || null,
  };
}

function buildObjectKey(platform: PlatformType, owner: string, itemId: string, ext: string, takenAt?: number): string {
  const dateStr = takenAt ? new Date(takenAt * 1000).toISOString().slice(0, 7) : new Date().toISOString().slice(0, 7);
  const safeOwner = sanitizeSegment(owner, 'creator');
  const safeId = sanitizeSegment(itemId, crypto.randomUUID().slice(0, 8));
  const safeExt = ext.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 6) || 'mp4';
  return assertSafeObjectKey(`${platform}/${safeOwner}/${dateStr}/${safeId}.${safeExt}`);
}

async function computeFileSha256(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash('sha256');
    const stream = fs.createReadStream(filePath);
    stream.on('data', (chunk) => hash.update(chunk));
    stream.on('end', () => resolve(hash.digest('hex')));
    stream.on('error', reject);
  });
}

// ---------------------------------------------------------------------------
// Cloudflare R2 REST Adapter (uses CLOUDFLARE_API_TOKEN + CLOUDFLARE_ACCOUNT_ID)
// ---------------------------------------------------------------------------
function getR2Config(): { token: string; accountId: string; bucket: string } | null {
  const token = (process.env.CLOUDFLARE_API_TOKEN || '').trim();
  const accountId = (process.env.CLOUDFLARE_ACCOUNT_ID || '').trim();
  const bucket = getBucketName();
  if (!token || !accountId) return null;
  return { token, accountId, bucket };
}

async function probeCloudflareR2(ensureBucket = false): Promise<{
  configured: boolean;
  enabled: boolean;
  needsActivation: boolean;
  accountIdMasked: string | null;
  bucket: string;
  error: string | null;
}> {
  const cfg = getR2Config();
  const bucket = getBucketName();
  if (!cfg) {
    return {
      configured: false,
      enabled: false,
      needsActivation: false,
      accountIdMasked: null,
      bucket,
      error: null,
    };
  }
  try {
    const res = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets`, {
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(10_000),
    });
    const body = (await res.json().catch(() => ({}))) as {
      success?: boolean;
      result?: { buckets?: Array<{ name: string }> };
      errors?: Array<{ code?: number; message?: string }>;
    };
    if (!res.ok || !body.success) {
      const firstErr = body.errors?.[0];
      const needsActivation = firstErr?.code === 10042 || /enable r2/i.test(firstErr?.message || '');
      return {
        configured: true,
        enabled: false,
        needsActivation,
        accountIdMasked: maskAccountId(cfg.accountId),
        bucket,
        error: firstErr?.message || `Cloudflare R2 HTTP ${res.status}`,
      };
    }

    const exists = (body.result?.buckets || []).some((b) => b.name === cfg.bucket);
    if (!exists && ensureBucket) {
      const createRes = await fetch(`https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets`, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cfg.token}`,
          'Content-Type': 'application/json',
        },
        body: JSON.stringify({ name: cfg.bucket }),
        signal: AbortSignal.timeout(12_000),
      });
      if (!createRes.ok) {
        const errJson = (await createRes.json().catch(() => ({}))) as { errors?: Array<{ message?: string }> };
        return {
          configured: true,
          enabled: false,
          needsActivation: false,
          accountIdMasked: maskAccountId(cfg.accountId),
          bucket: cfg.bucket,
          error: errJson.errors?.[0]?.message || `Could not create R2 bucket (HTTP ${createRes.status})`,
        };
      }
    }

    return {
      configured: true,
      enabled: true,
      needsActivation: false,
      accountIdMasked: maskAccountId(cfg.accountId),
      bucket: cfg.bucket,
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      enabled: false,
      needsActivation: false,
      accountIdMasked: maskAccountId(cfg.accountId),
      bucket,
      error: err instanceof Error ? err.message : 'Cloudflare R2 check failed',
    };
  }
}

async function uploadToR2(objectKey: string, filePath: string, mimeType: string): Promise<void> {
  const cfg = getR2Config();
  if (!cfg) throw new Error('Cloudflare R2 credentials not configured.');
  const safeKey = assertSafeObjectKey(objectKey);
  const encodedKey = safeKey.split('/').map(encodeURIComponent).join('/');
  const buf = await fs.promises.readFile(filePath);
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets/${encodeURIComponent(cfg.bucket)}/objects/${encodedKey}`,
    {
      method: 'PUT',
      headers: {
        Authorization: `Bearer ${cfg.token}`,
        'Content-Type': mimeType,
        'Cache-Control': 'private, max-age=3600',
      },
      body: buf,
      signal: AbortSignal.timeout(120_000),
    }
  );
  if (!res.ok) {
    const txt = await res.text().catch(() => '');
    throw new Error(`R2 upload failed (HTTP ${res.status}): ${txt.slice(0, 160)}`);
  }
}

async function fetchFromR2(objectKey: string, rangeHeader?: string): Promise<Response> {
  const cfg = getR2Config();
  if (!cfg) throw new Error('Cloudflare R2 credentials not configured.');
  const safeKey = assertSafeObjectKey(objectKey);
  const encodedKey = safeKey.split('/').map(encodeURIComponent).join('/');
  const headers: Record<string, string> = { Authorization: `Bearer ${cfg.token}` };
  if (rangeHeader) headers.Range = rangeHeader;
  return fetch(
    `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets/${encodeURIComponent(cfg.bucket)}/objects/${encodedKey}`,
    { headers, signal: AbortSignal.timeout(120_000) }
  );
}

async function deleteFromR2(objectKey: string): Promise<void> {
  const cfg = getR2Config();
  if (!cfg) return;
  const safeKey = assertSafeObjectKey(objectKey);
  const encodedKey = safeKey.split('/').map(encodeURIComponent).join('/');
  const res = await fetch(
    `https://api.cloudflare.com/client/v4/accounts/${cfg.accountId}/r2/buckets/${encodeURIComponent(cfg.bucket)}/objects/${encodedKey}`,
    {
      method: 'DELETE',
      headers: { Authorization: `Bearer ${cfg.token}` },
      signal: AbortSignal.timeout(20_000),
    }
  );
  if (!res.ok && res.status !== 404) {
    throw new Error(`R2 delete failed (HTTP ${res.status})`);
  }
}

// ---------------------------------------------------------------------------
// Supabase Storage Adapter (private isolated `mba-cloud-vault` bucket)
// ---------------------------------------------------------------------------
async function ensureSupabaseVaultBucket(): Promise<{ ready: boolean; error: string | null }> {
  const clients = getSupabaseClients();
  if (!clients) return { ready: false, error: null };
  const bucket = getBucketName();
  try {
    const { data, error } = await clients.storage.storage.getBucket(bucket);
    if (data && !error) return { ready: true, error: null };
    const created = await clients.storage.storage.createBucket(bucket, {
      public: false,
      allowedMimeTypes: [
        'video/mp4',
        'video/webm',
        'video/quicktime',
        'audio/mpeg',
        'audio/mp4',
        'image/jpeg',
        'image/png',
        'image/webp',
      ],
    });
    if (created.error && !/already exists/i.test(created.error.message || '')) {
      return { ready: false, error: created.error.message };
    }
    return { ready: true, error: null };
  } catch (err) {
    return { ready: false, error: err instanceof Error ? err.message : 'Supabase Storage check failed' };
  }
}

async function uploadToSupabaseStorage(
  bucket: string,
  objectKey: string,
  filePath: string,
  mimeType: string
): Promise<void> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase Storage not configured.');
  const safeKey = assertSafeObjectKey(objectKey);
  const buf = await fs.promises.readFile(filePath);
  const { error } = await clients.storage.storage.from(bucket).upload(safeKey, buf, {
    contentType: mimeType,
    cacheControl: '3600',
    upsert: true,
  });
  if (error) {
    throw new Error(`Supabase Storage upload failed: ${error.message}`);
  }
}

async function fetchFromSupabaseStorage(bucket: string, objectKey: string, rangeHeader?: string): Promise<Response> {
  const url = (process.env.SUPABASE_URL || '').trim();
  const key = (process.env.SUPABASE_SERVICE_ROLE_KEY || '').trim();
  if (!url || !key) throw new Error('Supabase Storage not configured.');
  const safeKey = assertSafeObjectKey(objectKey);
  const encodedKey = safeKey.split('/').map(encodeURIComponent).join('/');
  const headers: Record<string, string> = {
    Authorization: `Bearer ${key}`,
    apikey: key,
  };
  if (rangeHeader) headers.Range = rangeHeader;
  return fetch(`${url}/storage/v1/object/${encodeURIComponent(bucket)}/${encodedKey}`, {
    headers,
    signal: AbortSignal.timeout(120_000),
  });
}

async function deleteFromSupabaseStorage(bucket: string, objectKey: string): Promise<void> {
  const clients = getSupabaseClients();
  if (!clients) return;
  const safeKey = assertSafeObjectKey(objectKey);
  const { error } = await clients.storage.storage.from(bucket).remove([safeKey]);
  if (error && !/not found/i.test(error.message || '')) {
    throw new Error(`Supabase Storage delete failed: ${error.message}`);
  }
}

// ---------------------------------------------------------------------------
// Public Status & Configuration Helpers
// ---------------------------------------------------------------------------
export async function getCloudVaultStatus(ensureBuckets = false): Promise<CloudVaultStatus> {
  const bucket = getBucketName();
  const r2 = await probeCloudflareR2(ensureBuckets);
  const sbConfigured = isSupabaseConfigured();
  const sbBucket = sbConfigured ? await ensureSupabaseVaultBucket() : { ready: false, error: null };

  const activeProvider: CloudVaultProvider = r2.enabled ? 'r2' : sbBucket.ready ? 'supabase' : 'none';

  const counts = { total: 0, ready: 0, shared: 0, posted: 0, withFile: 0, totalBytes: 0 };
  const clients = getSupabaseClients();
  if (clients) {
    const { data, error } = await clients.db
      .from('cloud_assets')
      .select('status, file_size_bytes, file_deleted_at')
      .limit(5000);
    if (!error && Array.isArray(data)) {
      for (const row of data as Array<{ status: string; file_size_bytes: number; file_deleted_at: number | null }>) {
        counts.total += 1;
        if (row.status === 'posted') counts.posted += 1;
        else if (row.status === 'shared') counts.shared += 1;
        else counts.ready += 1;
        if (!row.file_deleted_at) {
          counts.withFile += 1;
          counts.totalBytes += Number(row.file_size_bytes) || 0;
        }
      }
    }
  }

  return {
    activeProvider,
    bucket,
    r2,
    supabase: {
      configured: sbConfigured,
      bucket,
      ready: sbBucket.ready,
      error: sbBucket.error,
    },
    counts,
  };
}

export async function connectCloudflareR2(input: {
  apiToken: string;
  accountId?: string;
  bucket?: string;
}): Promise<CloudVaultStatus> {
  const token = String(input.apiToken || '').trim();
  if (!token) throw new Error('Cloudflare API token is required.');

  let accountId = String(input.accountId || '').trim();
  if (!accountId) {
    const accRes = await fetch('https://api.cloudflare.com/client/v4/accounts', {
      headers: { Authorization: `Bearer ${token}` },
      signal: AbortSignal.timeout(12_000),
    });
    const accJson = (await accRes.json().catch(() => ({}))) as {
      success?: boolean;
      result?: Array<{ id: string }>;
      errors?: Array<{ message?: string }>;
    };
    if (!accRes.ok || !accJson.success || !accJson.result?.[0]?.id) {
      throw new Error(accJson.errors?.[0]?.message || 'Could not verify Cloudflare API token.');
    }
    accountId = accJson.result[0].id;
  }

  const bucket = /^[a-z0-9][a-z0-9-]{1,61}[a-z0-9]$/.test((input.bucket || '').trim())
    ? input.bucket!.trim()
    : getBucketName();

  process.env.CLOUDFLARE_API_TOKEN = token;
  process.env.CLOUDFLARE_ACCOUNT_ID = accountId;
  process.env.CLOUDFLARE_R2_BUCKET = bucket;

  upsertLocalEnvVars({
    CLOUDFLARE_ACCOUNT_ID: accountId,
    CLOUDFLARE_API_TOKEN: token,
    CLOUDFLARE_R2_BUCKET: bucket,
  });

  if (isSupabaseConfigured()) {
    await setCloudCredential('cloudflare_r2', {
      apiToken: token,
      accountId,
      bucket,
    }).catch(() => {});
  }

  return getCloudVaultStatus(true);
}

// ---------------------------------------------------------------------------
// CRUD, Dedup, Stream & Auto-Cleanup
// ---------------------------------------------------------------------------
export async function listCloudVaultAssets(filters?: {
  status?: string;
  platform?: string;
  owner?: string;
  search?: string;
  includeDeletedFiles?: boolean;
  sort?: 'oldest_source' | 'newest_source' | 'newest_archived';
}): Promise<CloudVaultAsset[]> {
  const clients = getSupabaseClients();
  if (!clients) return [];

  let q = clients.db.from('cloud_assets').select('*').order('archived_at', { ascending: false }).limit(500);
  if (filters?.status && ['ready', 'shared', 'posted'].includes(filters.status)) {
    q = q.eq('status', filters.status);
  }
  if (filters?.platform && ['instagram', 'tiktok', 'youtube'].includes(filters.platform)) {
    q = q.eq('platform', filters.platform);
  }
  if (filters?.owner && filters.owner.trim()) {
    q = q.eq('owner', filters.owner.trim());
  }
  if (filters?.includeDeletedFiles === false) {
    q = q.is('file_deleted_at', null);
  }

  const { data, error } = await q;
  if (error) throw new Error(error.message);
  let assets = ((data as CloudAssetRow[] | null) || []).map(rowToAsset);

  if (filters?.search && filters.search.trim()) {
    const needle = filters.search.trim().toLowerCase();
    assets = assets.filter(
      (a) =>
        a.owner.toLowerCase().includes(needle) ||
        a.title.toLowerCase().includes(needle) ||
        a.caption.toLowerCase().includes(needle) ||
        a.shortcode.toLowerCase().includes(needle)
    );
  }

  if (filters?.sort === 'oldest_source') {
    assets.sort((a, b) => {
      const ta = a.originalPostedAt || a.archivedAt || 0;
      const tb = b.originalPostedAt || b.archivedAt || 0;
      return ta !== tb ? ta - tb : a.archivedAt - b.archivedAt;
    });
  } else if (filters?.sort === 'newest_source') {
    assets.sort((a, b) => {
      const ta = a.originalPostedAt || a.archivedAt || 0;
      const tb = b.originalPostedAt || b.archivedAt || 0;
      return tb !== ta ? tb - ta : b.archivedAt - a.archivedAt;
    });
  }

  return assets;
}

export async function getCloudVaultAssetById(id: string): Promise<CloudVaultAsset | null> {
  const clients = getSupabaseClients();
  if (!clients) return null;
  const { data, error } = await clients.db.from('cloud_assets').select('*').eq('id', id).maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return rowToAsset(data as CloudAssetRow);
}

export async function fetchCloudVaultObjectStream(
  asset: CloudVaultAsset,
  rangeHeader?: string,
  options?: { useRaw?: boolean }
): Promise<Response> {
  if (!asset.fileAvailable) {
    throw new Error('Video file was removed from cloud storage (dedup record preserved).');
  }
  const activeKey = !options?.useRaw && asset.preparedObjectKey ? asset.preparedObjectKey : asset.objectKey;
  if (asset.storageProvider === 'r2') {
    return fetchFromR2(activeKey, rangeHeader);
  }
  return fetchFromSupabaseStorage(asset.storageBucket, activeKey, rangeHeader);
}

export async function uploadFileToCloudVaultStorage(input: {
  provider: 'r2' | 'supabase';
  bucket: string;
  objectKey: string;
  filePath: string;
  mimeType: string;
}): Promise<void> {
  if (input.provider === 'r2') {
    await uploadToR2(input.objectKey, input.filePath, input.mimeType);
  } else {
    await uploadToSupabaseStorage(input.bucket, input.objectKey, input.filePath, input.mimeType);
  }
}

export async function updateCloudVaultAssetFields(
  id: string,
  patch: Record<string, unknown>
): Promise<CloudVaultAsset | null> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase is not configured.');
  const { data, error } = await clients.db
    .from('cloud_assets')
    .update({
      ...patch,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return rowToAsset(data as CloudAssetRow);
}

export async function updateCloudVaultAssetStatus(
  id: string,
  status: CloudAssetStatus,
  options?: { deleteFile?: boolean }
): Promise<CloudVaultAsset | null> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase is not configured.');
  const existing = await getCloudVaultAssetById(id);
  if (!existing) return null;

  const now = Date.now();
  const patch: Record<string, unknown> = {
    status,
    updated_at: new Date(now).toISOString(),
  };
  if (status === 'shared' && !existing.sharedAt) patch.shared_at = now;
  if (status === 'posted') {
    if (!existing.sharedAt) patch.shared_at = now;
    patch.posted_at = now;
  }

  if (options?.deleteFile && existing.fileAvailable) {
    if (existing.storageProvider === 'r2') {
      await deleteFromR2(existing.objectKey);
      if (existing.preparedObjectKey) await deleteFromR2(existing.preparedObjectKey).catch(() => {});
    } else {
      await deleteFromSupabaseStorage(existing.storageBucket, existing.objectKey);
      if (existing.preparedObjectKey) {
        await deleteFromSupabaseStorage(existing.storageBucket, existing.preparedObjectKey).catch(() => {});
      }
    }
    patch.file_deleted_at = now;
  }

  const { data, error } = await clients.db
    .from('cloud_assets')
    .update(patch)
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return rowToAsset(data as CloudAssetRow);
}

export async function assignCloudVaultAssetAccount(
  id: string,
  targetAccountId: string | null,
  targetAccountLabel: string | null
): Promise<CloudVaultAsset | null> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase is not configured.');
  const { data, error } = await clients.db
    .from('cloud_assets')
    .update({
      target_account_id: targetAccountId || null,
      target_account_label: targetAccountLabel || null,
      updated_at: new Date().toISOString(),
    })
    .eq('id', id)
    .select('*')
    .maybeSingle();
  if (error) throw new Error(error.message);
  if (!data) return null;
  return rowToAsset(data as CloudAssetRow);
}

export async function deleteCloudVaultAssetFile(id: string): Promise<CloudVaultAsset | null> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase is not configured.');
  const existing = await getCloudVaultAssetById(id);
  if (!existing) return null;

  if (existing.fileAvailable) {
    if (existing.storageProvider === 'r2') {
      await deleteFromR2(existing.objectKey);
      if (existing.preparedObjectKey) await deleteFromR2(existing.preparedObjectKey).catch(() => {});
    } else {
      await deleteFromSupabaseStorage(existing.storageBucket, existing.objectKey);
      if (existing.preparedObjectKey) await deleteFromSupabaseStorage(existing.storageBucket, existing.preparedObjectKey).catch(() => {});
    }
  }

  const now = Date.now();
  const { data, error } = await clients.db
    .from('cloud_assets')
    .update({ file_deleted_at: existing.fileDeletedAt || now, updated_at: new Date(now).toISOString() })
    .eq('id', id)
    .select('*')
    .single();
  if (error) throw new Error(error.message);
  return rowToAsset(data as CloudAssetRow);
}

export async function cleanupPostedCloudVaultFiles(olderThanDays = 7): Promise<{
  deletedFiles: number;
  freedBytes: number;
}> {
  const clients = getSupabaseClients();
  if (!clients) throw new Error('Supabase is not configured.');
  const days = Math.max(0, Math.min(365, Number(olderThanDays) || 0));
  const cutoff = Date.now() - days * 24 * 60 * 60 * 1000;

  const { data, error } = await clients.db
    .from('cloud_assets')
    .select('*')
    .eq('status', 'posted')
    .is('file_deleted_at', null)
    .lte('posted_at', cutoff)
    .limit(500);
  if (error) throw new Error(error.message);

  let deletedFiles = 0;
  let freedBytes = 0;
  for (const row of (data as CloudAssetRow[] | null) || []) {
    try {
      await deleteCloudVaultAssetFile(row.id);
      deletedFiles += 1;
      freedBytes += Number(row.file_size_bytes) || 0;
    } catch {
      // continue cleaning others
    }
  }
  return { deletedFiles, freedBytes };
}

export async function markLegacyItemsUsed(items: InstagramMediaItem[]): Promise<{ markedCount: number }> {
  if (!Array.isArray(items) || items.length === 0) return { markedCount: 0 };
  const clients = getSupabaseClients();
  const statusInfo = await getCloudVaultStatus(false);
  const provider: 'r2' | 'supabase' = statusInfo.activeProvider === 'r2' ? 'r2' : 'supabase';
  const bucket = statusInfo.bucket || DEFAULT_BUCKET;
  const now = Date.now();

  let markedCount = 0;
  const downloadedBatch = [];

  for (const item of items) {
    if (!item?.id) continue;
    const platform = normalizePlatform(item.platform || 'instagram');
    const assetId = `${platform}:${item.id}`;
    const owner = sanitizeSegment(item.ownerUsername || item.channelName || platform, platform);
    const title = String(item.title || item.caption || item.shortcode || item.id).slice(0, 200);

    downloadedBatch.push({
      key: assetId,
      platform,
      itemId: item.id,
      shortcode: item.shortcode || item.id,
      owner,
      title,
      type: item.type || 'video',
      url: item.url || '',
      downloadedAt: now,
      destination: 'cloud' as const,
    });

    if (clients) {
      const existing = await getCloudVaultAssetById(assetId).catch(() => null);
      if (existing) {
        await updateCloudVaultAssetStatus(assetId, 'posted', { deleteFile: true }).catch(() => {});
      } else {
        const legacyKey = assertSafeObjectKey(`legacy/${sanitizeSegment(owner)}/${sanitizeSegment(item.id)}.mp4`);
        const row: CloudAssetRow = {
          id: assetId,
          platform,
          item_id: item.id,
          shortcode: item.shortcode || item.id,
          owner,
          title,
          caption: String(item.caption || '').slice(0, 2200),
          source_url: item.url || '',
          thumbnail_url: item.displayUrl || '',
          storage_provider: provider,
          storage_bucket: bucket,
          object_key: legacyKey,
          mime_type: 'video/mp4',
          file_size_bytes: 0,
          sha256_hash: null,
          status: 'posted',
          original_posted_at: item.takenAt ? item.takenAt * 1000 : null,
          archived_at: now,
          shared_at: now,
          posted_at: now,
          file_deleted_at: now,
        };
        await clients.db.from('cloud_assets').upsert(row, { onConflict: 'id' });
      }
    }
    markedCount += 1;
  }

  if (downloadedBatch.length > 0 && isSupabaseConfigured()) {
    await upsertDownloadedInCloud(downloadedBatch).catch(() => {});
  }

  return { markedCount };
}

// ---------------------------------------------------------------------------
// Direct Server -> Cloud Vault Ingestion Pipeline (0 MB on Phone Storage!)
// ---------------------------------------------------------------------------
export function getCloudVaultJob(jobId: string): CloudVaultJobStatus | null {
  return vaultJobs.get(jobId) || null;
}

export function listCloudVaultJobs(): CloudVaultJobStatus[] {
  return Array.from(vaultJobs.values()).sort((a, b) => b.createdAt - a.createdAt);
}

function pruneJobs(): void {
  if (vaultJobs.size <= MAX_VAULT_JOBS) return;
  const sorted = Array.from(vaultJobs.values()).sort((a, b) => b.createdAt - a.createdAt);
  for (const old of sorted.slice(MAX_VAULT_JOBS)) {
    vaultJobs.delete(old.jobId);
  }
}

async function resolveDownloadSource(
  item: InstagramMediaItem,
  opts: { ytQuality?: YouTubeQuality; ytFormat?: YouTubeFormat }
): Promise<{ url: string; ext: string; mimeType: string; isYtdlp: boolean }> {
  const platform: PlatformType = item.platform || 'instagram';
  if (platform === 'youtube') {
    const format: YouTubeFormat = opts.ytFormat || 'mp4';
    const quality: YouTubeQuality = opts.ytQuality || '1080p';
    const mimeMap: Record<YouTubeFormat, string> = {
      mp4: 'video/mp4',
      webm: 'video/webm',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
    };
    const resolved = await resolveYouTubeMediaUrls([item], quality, format);
    const url = resolved.get(item.id) || resolved.get(item.shortcode);
    if (url) {
      return { url, ext: format, mimeType: mimeMap[format], isYtdlp: false };
    }
    return { url: item.url, ext: format, mimeType: mimeMap[format], isYtdlp: true };
  }

  if (platform === 'tiktok') {
    if (item.videoUrl && /^https?:\/\//i.test(item.videoUrl)) {
      return { url: item.videoUrl, ext: 'mp4', mimeType: 'video/mp4', isYtdlp: false };
    }
    const resolved = await resolveTikTokNoWatermarkUrls([item]);
    const url = resolved.get(item.id) || resolved.get(item.shortcode) || Array.from(resolved.values())[0];
    if (url) {
      return { url, ext: 'mp4', mimeType: 'video/mp4', isYtdlp: false };
    }
    return { url: item.url, ext: 'mp4', mimeType: 'video/mp4', isYtdlp: true };
  }

  // Instagram
  if (item.videoUrl && /^https?:\/\//i.test(item.videoUrl)) {
    return { url: item.videoUrl, ext: 'mp4', mimeType: 'video/mp4', isYtdlp: false };
  }
  const igMap = await resolveInstagramItemsMedia([item]);
  const igItem = igMap.get(item.id);
  const videoUrl = igItem?.videoUrl || igItem?.slides?.[0]?.videoUrl;
  if (videoUrl) {
    return { url: videoUrl, ext: 'mp4', mimeType: 'video/mp4', isYtdlp: false };
  }
  if (item.displayUrl) {
    return { url: item.displayUrl, ext: 'jpg', mimeType: 'image/jpeg', isYtdlp: false };
  }
  throw new Error('Could not resolve media URL for item.');
}

async function downloadItemToTemp(
  item: InstagramMediaItem,
  workDir: string,
  opts: { ytQuality?: YouTubeQuality; ytFormat?: YouTubeFormat; mastering?: Partial<MasteringOptions> }
): Promise<{ filePath: string; ext: string; mimeType: string; sizeBytes: number; sha256: string }> {
  const src = await resolveDownloadSource(item, opts);
  const rawPath = path.join(workDir, `raw.${src.ext}`);
  const outPath = path.join(workDir, `out.${src.ext}`);

  if (src.isYtdlp) {
    const dl = await downloadWithYtdlpToFile(src.url, rawPath, {
      platform: item.platform || 'youtube',
      quality: opts.ytQuality || '1080p',
      format: (src.ext === 'webm' || src.ext === 'mp3' || src.ext === 'm4a' ? src.ext : 'mp4') as YouTubeFormat,
    });
    if (dl !== rawPath && fs.existsSync(dl)) {
      await fs.promises.rename(dl, rawPath);
    }
  } else {
    const parsed = isAllowedInstagramMediaUrl(src.url);
    const headers: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
    };
    if (/(?:tiktokcdn|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn)/i.test(parsed.hostname)) {
      headers.Referer = 'https://www.tiktok.com/';
    }
    const upstream = await fetch(parsed.toString(), { headers, signal: AbortSignal.timeout(90_000) });
    if (!upstream.ok || !upstream.body) {
      throw new Error(`Upstream HTTP ${upstream.status}`);
    }
    const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
    if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
      throw new Error('Upstream returned HTML instead of media.');
    }
    await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(rawPath), {
      signal: AbortSignal.timeout(90_000),
    });
  }

  let finalPath = rawPath;
  const shouldMaster =
    src.mimeType.startsWith('video/') && opts.mastering && (opts.mastering.enabled || opts.mastering.audioMode === 'mute');
  if (shouldMaster) {
    const norm = normalizeMasteringOptions(opts.mastering);
    await masterMediaFile(rawPath, outPath, {
      ext: src.ext,
      subtitlesText: item.subtitlesText,
      mastering: norm,
    });
    finalPath = outPath;
  }

  const stat = await fs.promises.stat(finalPath);
  const sha256 = await computeFileSha256(finalPath);
  return { filePath: finalPath, ext: src.ext, mimeType: src.mimeType, sizeBytes: stat.size, sha256 };
}

export async function startCloudVaultSaveJob(
  items: InstagramMediaItem[],
  options?: {
    skipDuplicates?: boolean;
    ytQuality?: YouTubeQuality;
    ytFormat?: YouTubeFormat;
    mastering?: Partial<MasteringOptions>;
  }
): Promise<CloudVaultJobStatus> {
  const statusInfo = await getCloudVaultStatus(true);
  if (statusInfo.activeProvider === 'none') {
    throw new Error('Cloud Vault storage is not configured. Connect Supabase or enable Cloudflare R2 first.');
  }
  const clients = getSupabaseClients();
  if (!clients) {
    throw new Error('Supabase database is required for Cloud Vault deduplication and tracking.');
  }

  const provider: 'r2' | 'supabase' = statusInfo.activeProvider === 'r2' ? 'r2' : 'supabase';
  const bucket = statusInfo.bucket;
  const jobId = crypto.randomUUID();
  const job: CloudVaultJobStatus = {
    jobId,
    status: 'processing',
    totalItems: items.length,
    processedItems: 0,
    savedCount: 0,
    skippedDuplicates: 0,
    failedCount: 0,
    totalBytesSaved: 0,
    provider,
    currentLabel: 'Checking duplicates…',
    failures: [],
    savedAssetIds: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  vaultJobs.set(jobId, job);
  pruneJobs();

  const skipDuplicates = options?.skipDuplicates !== false;

  void (async () => {
    try {
      // Load existing cloud_assets IDs & hashes for instant deduplication
      const { data: existingRows } = await clients.db
        .from('cloud_assets')
        .select('id, sha256_hash')
        .limit(5000);
      const existingIds = new Set<string>();
      const existingHashes = new Set<string>();
      for (const r of (existingRows as Array<{ id: string; sha256_hash: string | null }> | null) || []) {
        existingIds.add(r.id);
        if (r.sha256_hash) existingHashes.add(r.sha256_hash);
      }

      for (const item of items) {
        const platform = normalizePlatform(item.platform || 'instagram');
        const assetId = `${platform}:${item.id}`;
        const label = item.title || item.shortcode || item.id;
        job.currentLabel = `Processing ${label.slice(0, 48)}`;
        job.updatedAt = Date.now();

        if (skipDuplicates && existingIds.has(assetId)) {
          job.skippedDuplicates += 1;
          job.processedItems += 1;
          job.updatedAt = Date.now();
          continue;
        }

        const workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-vault-'));
        try {
          const downloaded = await downloadItemToTemp(item, workDir, {
            ytQuality: options?.ytQuality,
            ytFormat: options?.ytFormat,
            mastering: options?.mastering,
          });

          if (skipDuplicates && existingHashes.has(downloaded.sha256)) {
            job.skippedDuplicates += 1;
            job.processedItems += 1;
            job.updatedAt = Date.now();
            continue;
          }

          const owner = sanitizeSegment(item.ownerUsername || item.channelName || platform, platform);
          const objectKey = buildObjectKey(platform, owner, item.id, downloaded.ext, item.takenAt);

          if (provider === 'r2') {
            await uploadToR2(objectKey, downloaded.filePath, downloaded.mimeType);
          } else {
            await uploadToSupabaseStorage(bucket, objectKey, downloaded.filePath, downloaded.mimeType);
          }

          const now = Date.now();
          const row: CloudAssetRow = {
            id: assetId,
            platform,
            item_id: item.id,
            shortcode: item.shortcode || item.id,
            owner,
            title: String(item.title || item.caption || item.shortcode || item.id).slice(0, 200),
            caption: String(item.caption || '').slice(0, 2200),
            source_url: item.url || '',
            thumbnail_url: item.displayUrl || '',
            storage_provider: provider,
            storage_bucket: bucket,
            object_key: objectKey,
            mime_type: downloaded.mimeType,
            file_size_bytes: downloaded.sizeBytes,
            sha256_hash: downloaded.sha256,
            status: 'ready',
            original_posted_at: item.takenAt ? item.takenAt * 1000 : null,
            archived_at: now,
            shared_at: null,
            posted_at: null,
            file_deleted_at: null,
          };

          const { error: upsertErr } = await clients.db
            .from('cloud_assets')
            .upsert(row, { onConflict: 'id' });
          if (upsertErr) throw new Error(upsertErr.message);

          await upsertDownloadedInCloud([
            {
              key: assetId,
              platform,
              itemId: item.id,
              shortcode: item.shortcode || item.id,
              owner,
              title: row.title,
              type: item.type,
              url: item.url,
              downloadedAt: now,
              destination: 'cloud',
            },
          ]).catch(() => {});

          existingIds.add(assetId);
          existingHashes.add(downloaded.sha256);
          job.savedCount += 1;
          job.totalBytesSaved += downloaded.sizeBytes;
          job.savedAssetIds.push(assetId);
        } catch (err) {
          job.failedCount += 1;
          job.failures.push({
            itemId: item.id,
            label: label.slice(0, 64),
            reason: err instanceof Error ? err.message : 'Failed to save to cloud vault',
          });
        } finally {
          await fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
          job.processedItems += 1;
          job.updatedAt = Date.now();
        }
      }

      job.status = 'done';
      job.currentLabel = `Saved ${job.savedCount} to ${provider === 'r2' ? 'Cloudflare R2' : 'Supabase Storage'}`;
      job.updatedAt = Date.now();
    } catch (err) {
      job.status = 'error';
      job.currentLabel = err instanceof Error ? err.message : 'Cloud Vault save failed';
      job.updatedAt = Date.now();
    }
  })();

  return job;
}
