import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type { BufferChannel, BufferStatus, CloudVaultAsset } from '../src/types/instagram';
import {
  fetchCloudVaultObjectStream,
  getCloudVaultAssetById,
  updateCloudVaultAssetFields,
  updateCloudVaultAssetStatus,
} from './cloudVault';
import { recordRotationUsed } from './postComposer';
import { isSupabaseConfigured } from './supabaseSync';

const BUFFER_GRAPHQL_URL = 'https://api.buffer.com';
const BUFFER_UPLOAD_URL = 'https://uploads.buffer.com/uploads';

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

function maskKey(val: string | null | undefined): string | null {
  const clean = String(val || '').trim();
  if (!clean) return null;
  if (clean.length <= 10) return '***';
  return `${clean.slice(0, 4)}...${clean.slice(-4)}`;
}

function upsertEnvVars(updates: Record<string, string | null>): void {
  const envPath = path.resolve(process.cwd(), '.env');
  const existing = fs.existsSync(envPath) ? fs.readFileSync(envPath, 'utf8') : '';
  const lines = existing ? existing.split(/\r?\n/) : [];
  const seen = new Set<string>();

  const nextLines: string[] = [];
  for (const line of lines) {
    const idx = line.indexOf('=');
    if (idx <= 0 || line.trim().startsWith('#')) {
      nextLines.push(line);
      continue;
    }
    const k = line.slice(0, idx).trim();
    if (Object.prototype.hasOwnProperty.call(updates, k)) {
      seen.add(k);
      const val = updates[k];
      if (val !== null) nextLines.push(`${k}=${val}`);
    } else {
      nextLines.push(line);
    }
  }

  for (const [k, v] of Object.entries(updates)) {
    if (!seen.has(k) && v !== null) nextLines.push(`${k}=${v}`);
  }
  fs.writeFileSync(envPath, `${nextLines.filter((l, i, arr) => l || i < arr.length - 1).join('\n')}\n`, {
    mode: 0o600,
  });
}

async function resolveBufferApiKey(): Promise<{
  apiKey: string;
  source: 'env' | 'supabase' | 'none';
}> {
  const envKey = (process.env.BUFFER_API_KEY || '').trim();
  if (envKey) return { apiKey: envKey, source: 'env' };

  const db = getDb();
  if (db) {
    const { data } = await db
      .from('credentials')
      .select('value_json')
      .eq('key', 'buffer_api')
      .maybeSingle();
    const val = (data?.value_json || {}) as { apiKey?: string };
    if (val.apiKey && val.apiKey.trim()) {
      process.env.BUFFER_API_KEY = val.apiKey.trim();
      return { apiKey: val.apiKey.trim(), source: 'supabase' };
    }
  }
  return { apiKey: '', source: 'none' };
}

async function bufferGraphql<T = any>(
  apiKey: string,
  query: string,
  variables?: Record<string, unknown>
): Promise<T> {
  const res = await fetch(BUFFER_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${apiKey}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify(variables ? { query, variables } : { query }),
    signal: AbortSignal.timeout(20_000),
  });
  const json = (await res.json().catch(() => ({}))) as {
    data?: T;
    errors?: Array<{ message?: string }>;
    message?: string;
  };
  if (!res.ok) {
    throw new Error(json.errors?.[0]?.message || json.message || `Buffer API HTTP ${res.status}`);
  }
  if (Array.isArray(json.errors) && json.errors.length > 0) {
    throw new Error(json.errors[0].message || 'Buffer GraphQL request failed.');
  }
  if (!json.data) {
    throw new Error('Buffer API returned an empty response.');
  }
  return json.data;
}

export async function fetchBufferChannels(apiKey: string): Promise<BufferChannel[]> {
  const orgData = await bufferGraphql<{
    account?: {
      organizations?: Array<{ id: string; name?: string }>;
    };
  }>(
    apiKey,
    `query GetOrganizations {
      account {
        organizations {
          id
          name
        }
      }
    }`
  );

  const orgs = orgData.account?.organizations || [];
  const allChannels: BufferChannel[] = [];

  for (const org of orgs) {
    const cleanOrgId = String(org.id || '').trim();
    if (!/^[a-zA-Z0-9_-]+$/.test(cleanOrgId)) continue;
    const chData = await bufferGraphql<{
      channels?: Array<{
        id: string;
        name?: string;
        displayName?: string;
        service?: string;
        avatar?: string | null;
        isQueuePaused?: boolean;
      }>;
    }>(
      apiKey,
      `query GetChannels {
        channels(input: { organizationId: ${JSON.stringify(cleanOrgId)} }) {
          id
          name
          displayName
          service
          avatar
          isQueuePaused
        }
      }`
    );

    for (const ch of chData.channels || []) {
      allChannels.push({
        id: ch.id,
        organizationId: cleanOrgId,
        organizationName: org.name || 'Workspace',
        name: ch.name || ch.displayName || ch.id,
        displayName: ch.displayName || ch.name || ch.id,
        service: String(ch.service || 'unknown').toLowerCase(),
        avatar: ch.avatar || null,
        isQueuePaused: Boolean(ch.isQueuePaused),
      });
    }
  }

  return allChannels;
}

export async function getBufferStatus(): Promise<BufferStatus> {
  const { apiKey, source } = await resolveBufferApiKey();
  if (!apiKey) {
    return {
      configured: false,
      apiKeyMasked: null,
      source: 'none',
      channels: [],
      error: null,
    };
  }

  try {
    const channels = await fetchBufferChannels(apiKey);
    return {
      configured: true,
      apiKeyMasked: maskKey(apiKey),
      source,
      channels,
      error: null,
    };
  } catch (err) {
    return {
      configured: true,
      apiKeyMasked: maskKey(apiKey),
      source,
      channels: [],
      error: err instanceof Error ? err.message : 'Could not fetch Buffer channels.',
    };
  }
}

export async function saveBufferApiKey(apiKeyInput: string): Promise<BufferStatus> {
  const apiKey = String(apiKeyInput || '').trim();
  if (!apiKey) throw new Error('Buffer API key is required.');

  // Verify immediately against Buffer API before persisting
  const channels = await fetchBufferChannels(apiKey);

  process.env.BUFFER_API_KEY = apiKey;
  try {
    upsertEnvVars({ BUFFER_API_KEY: apiKey });
  } catch {
    // Non-fatal on read-only filesystem
  }

  const db = getDb();
  if (db) {
    await db.from('credentials').upsert(
      {
        key: 'buffer_api',
        value_json: { apiKey },
        updated_at: new Date().toISOString(),
      },
      { onConflict: 'key' }
    );
  }

  return {
    configured: true,
    apiKeyMasked: maskKey(apiKey),
    source: 'env',
    channels,
    error: null,
  };
}

export async function clearBufferApiKey(): Promise<BufferStatus> {
  delete process.env.BUFFER_API_KEY;
  try {
    upsertEnvVars({ BUFFER_API_KEY: null });
  } catch {
    // ignore
  }
  const db = getDb();
  if (db) {
    await db.from('credentials').delete().eq('key', 'buffer_api');
  }
  return {
    configured: false,
    apiKeyMasked: null,
    source: 'none',
    channels: [],
    error: null,
  };
}

async function readStreamToBuffer(streamRes: Response): Promise<Buffer> {
  if (!streamRes.ok || !streamRes.body) {
    throw new Error(`Could not read video from Cloud Vault (HTTP ${streamRes.status}).`);
  }
  const nodeStream = Readable.fromWeb(streamRes.body as never);
  const chunks: Buffer[] = [];
  for await (const chunk of nodeStream) {
    chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk));
  }
  const buf = Buffer.concat(chunks);
  if (buf.length <= 0) throw new Error('Video file buffer is empty.');
  return buf;
}

function encodeTusMetadata(entries: Record<string, string>): string {
  return Object.entries(entries)
    .map(([k, v]) => `${k} ${Buffer.from(v, 'utf8').toString('base64')}`)
    .join(',');
}

function extractTusAssetId(res: Response, bodyText: string): string | null {
  try {
    const parsed = JSON.parse(bodyText) as { id?: string; assetId?: string; data?: { id?: string } };
    if (parsed.id) return String(parsed.id);
    if (parsed.assetId) return String(parsed.assetId);
    if (parsed.data?.id) return String(parsed.data.id);
  } catch {
    // non-json response
  }
  const headerId = res.headers.get('upload-asset-id') || res.headers.get('x-asset-id');
  if (headerId) return headerId.trim();
  const loc = res.headers.get('location') || '';
  if (loc) {
    const seg = loc.split('/').filter(Boolean).pop();
    if (seg && seg !== 'uploads') return seg.split('?')[0];
  }
  return null;
}

async function uploadVideoToBufferTus(input: {
  apiKey: string;
  organizationId: string;
  filename: string;
  buffer: Buffer;
}): Promise<string> {
  const metadata = encodeTusMetadata({
    filename: input.filename,
    filetype: 'video/mp4',
    organizationId: input.organizationId,
  });

  // Creation-With-Upload single POST per Buffer Hosting Media docs
  const postRes = await fetch(BUFFER_UPLOAD_URL, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${input.apiKey}`,
      'Tus-Resumable': '1.0.0',
      'Content-Type': 'application/offset+octet-stream',
      'Upload-Length': String(input.buffer.length),
      'Upload-Metadata': metadata,
    },
    body: new Uint8Array(input.buffer),
    signal: AbortSignal.timeout(120_000),
  });

  const postText = await postRes.text().catch(() => '');
  if (!postRes.ok && postRes.status !== 201 && postRes.status !== 204) {
    throw new Error(
      `Buffer media upload failed (HTTP ${postRes.status}): ${postText.slice(0, 180) || 'Check assets:write permission on your Buffer API key.'}`
    );
  }

  const uploadOffset = Number(postRes.headers.get('upload-offset') || '0');
  const location = postRes.headers.get('location') || '';
  let assetId = extractTusAssetId(postRes, postText);

  // Fallback: if Buffer created an upload session at offset 0 without consuming POST body, send PATCH
  if (location && uploadOffset < input.buffer.length) {
    const patchUrl = location.startsWith('http')
      ? location
      : `https://uploads.buffer.com${location.startsWith('/') ? '' : '/'}${location}`;
    const patchRes = await fetch(patchUrl, {
      method: 'PATCH',
      headers: {
        Authorization: `Bearer ${input.apiKey}`,
        'Tus-Resumable': '1.0.0',
        'Upload-Offset': '0',
        'Content-Type': 'application/offset+octet-stream',
      },
      body: new Uint8Array(input.buffer),
      signal: AbortSignal.timeout(120_000),
    });
    const patchText = await patchRes.text().catch(() => '');
    if (!patchRes.ok && patchRes.status !== 204) {
      throw new Error(`Buffer upload PATCH failed (HTTP ${patchRes.status}): ${patchText.slice(0, 180)}`);
    }
    assetId = extractTusAssetId(patchRes, patchText) || assetId;
  }

  if (!assetId) {
    throw new Error('Buffer upload completed without returning an asset ID.');
  }
  return assetId;
}

export async function scheduleBufferVideoPost(input: {
  assetId: string;
  channelId: string;
  organizationId?: string;
  channelLabel?: string;
  dueAtMs: number;
  text: string;
  coverOffsetMs?: number;
}): Promise<{ bufferPostId: string; asset: CloudVaultAsset }> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) {
    throw new Error('Connect your Buffer API key in Settings first.');
  }

  const existing = await getCloudVaultAssetById(input.assetId);
  if (!existing) throw new Error('Cloud Vault video not found.');
  if (!existing.fileAvailable) throw new Error('Video file was already removed from cloud storage.');

  let organizationId = String(input.organizationId || '').trim();
  let channelLabel = String(input.channelLabel || '').trim();
  if (!organizationId || !channelLabel) {
    const channels = await fetchBufferChannels(apiKey);
    const matched = channels.find((c) => c.id === input.channelId);
    if (!matched) {
      throw new Error('Selected Buffer channel was not found. Refresh Buffer channels in Settings.');
    }
    organizationId = matched.organizationId;
    channelLabel = channelLabel || `${matched.displayName} (${matched.service})`;
  }

  try {
    const streamRes = await fetchCloudVaultObjectStream(existing);
    const videoBuf = await readStreamToBuffer(streamRes);
    const safeFilename = `${existing.shortcode || existing.itemId || 'property-tour'}.mp4`;

    const bufferAssetId = await uploadVideoToBufferTus({
      apiKey,
      organizationId,
      filename: safeFilename,
      buffer: videoBuf,
    });

    const dueAtIso = new Date(Math.max(Date.now() + 60_000, input.dueAtMs)).toISOString();
    const thumbnailOffset = Math.max(0, Math.round(input.coverOffsetMs ?? existing.postPlan?.coverOffsetMs ?? 3000));

    const mutation = `mutation CreateScheduledPost($input: CreatePostInput!) {
      createPost(input: $input) {
        __typename
        ... on PostActionSuccess {
          post {
            id
            status
            dueAt
          }
        }
        ... on MutationError {
          message
        }
      }
    }`;

    const result = await bufferGraphql<{
      createPost?: {
        __typename?: string;
        post?: { id?: string; status?: string; dueAt?: string };
        message?: string;
      };
    }>(apiKey, mutation, {
      input: {
        text: input.text.trim(),
        channelId: input.channelId,
        schedulingType: 'automatic',
        mode: 'customScheduled',
        dueAt: dueAtIso,
        assets: [
          {
            video: {
              id: bufferAssetId,
              metadata: {
                thumbnailOffset,
              },
            },
          },
        ],
      },
    });

    const payload = result.createPost;
    if (!payload) throw new Error('Buffer did not return a post creation response.');
    if (payload.__typename === 'MutationError' || payload.message) {
      throw new Error(payload.message || 'Buffer rejected the scheduled post.');
    }
    const postId = payload.post?.id;
    if (!postId) {
      throw new Error('Buffer scheduled response did not include a post ID.');
    }

    const now = Date.now();
    const nextPlan = existing.postPlan
      ? { ...existing.postPlan, reviewStatus: 'scheduled' as const, updatedAt: now }
      : existing.postPlan;

    const updated = await updateCloudVaultAssetFields(existing.id, {
      status: 'shared',
      shared_at: existing.sharedAt || now,
      target_account_id: input.channelId,
      target_account_label: channelLabel,
      scheduled_for: input.dueAtMs,
      publish_channel: 'buffer',
      buffer_post_id: postId,
      buffer_channel_id: input.channelId,
      buffer_status: 'scheduled',
      buffer_error: null,
      ...(nextPlan ? { post_plan_json: nextPlan } : {}),
    });

    if (existing.postPlan) {
      await recordRotationUsed(input.channelId, existing.postPlan).catch(() => {});
    }

    return {
      bufferPostId: postId,
      asset: updated || existing,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Buffer scheduling failed';
    await updateCloudVaultAssetFields(existing.id, {
      publish_channel: 'buffer',
      buffer_channel_id: input.channelId,
      buffer_status: 'error',
      buffer_error: msg.slice(0, 500),
    }).catch(() => {});
    throw new Error(msg);
  }
}

export async function editBufferScheduledPost(input: {
  bufferPostId: string;
  dueAtMs?: number;
  text?: string;
}): Promise<{ id: string; status?: string; dueAt?: string }> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) throw new Error('Buffer API key not configured.');

  const payloadInput: Record<string, unknown> = { id: input.bufferPostId };
  if (typeof input.text === 'string' && input.text.trim()) {
    payloadInput.text = input.text.trim();
  }
  if (typeof input.dueAtMs === 'number' && Number.isFinite(input.dueAtMs)) {
    payloadInput.dueAt = new Date(Math.max(Date.now() + 60_000, input.dueAtMs)).toISOString();
    payloadInput.mode = 'customScheduled';
  }

  const mutation = `mutation EditScheduledPost($input: EditPostInput!) {
    editPost(input: $input) {
      __typename
      ... on PostActionSuccess {
        post {
          id
          status
          dueAt
        }
      }
      ... on MutationError {
        message
      }
    }
  }`;
  const data = await bufferGraphql<{
    editPost?: {
      __typename?: string;
      post?: { id: string; status?: string; dueAt?: string };
      message?: string;
    };
  }>(apiKey, mutation, { input: payloadInput });
  if (!data.editPost?.post?.id) {
    throw new Error(data.editPost?.message || `Buffer editPost failed (${data.editPost?.__typename || 'unknown'})`);
  }
  return data.editPost.post;
}

export async function deleteBufferScheduledPost(bufferPostId: string): Promise<boolean> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) throw new Error('Buffer API key not configured.');

  const mutation = `mutation DeleteScheduledPost($input: DeletePostInput!) {
    deletePost(input: $input) {
      __typename
      ... on DeletePostSuccess {
        id
      }
      ... on VoidMutationError {
        message
      }
    }
  }`;
  const data = await bufferGraphql<{
    deletePost?: { __typename?: string; id?: string; message?: string };
  }>(apiKey, mutation, { input: { id: bufferPostId } });
  if (data.deletePost?.__typename === 'DeletePostSuccess') return true;
  throw new Error(data.deletePost?.message || 'Buffer deletePost failed.');
}

/**
 * Checks scheduled Buffer posts that are past/due and automatically deletes both raw & prepared
 * video blobs from Cloud Storage once Buffer confirms status === 'sent', keeping the permanent dedup record.
 */
export async function reconcilePublishedBufferPosts(): Promise<{
  checked: number;
  cleaned: number;
  errors: number;
}> {
  const { apiKey } = await resolveBufferApiKey();
  const db = getDb();
  if (!apiKey || !db) return { checked: 0, cleaned: 0, errors: 0 };

  const cutoffMs = Date.now() + 2 * 60 * 1000;
  const { data, error } = await db
    .from('cloud_assets')
    .select('id, buffer_post_id, scheduled_for, status, file_deleted_at')
    .eq('publish_channel', 'buffer')
    .neq('status', 'posted')
    .not('buffer_post_id', 'is', null)
    .is('file_deleted_at', null)
    .lte('scheduled_for', cutoffMs)
    .limit(20);

  if (error || !Array.isArray(data) || data.length === 0) {
    return { checked: 0, cleaned: 0, errors: 0 };
  }

  let checked = 0;
  let cleaned = 0;
  let errors = 0;
  const query = `query GetPostStatus($input: PostInput!) {
    post(input: $input) {
      id
      status
      sentAt
      error {
        message
      }
    }
  }`;

  for (const row of data as Array<{ id: string; buffer_post_id: string | null }>) {
    if (!row.buffer_post_id) continue;
    checked += 1;
    try {
      const res = await bufferGraphql<{
        post?: { id?: string; status?: string; sentAt?: string | null; error?: { message?: string } | null } | null;
      }>(apiKey, query, { input: { id: row.buffer_post_id } });

      const status = String(res.post?.status || '').toLowerCase();
      if (status === 'sent') {
        await updateCloudVaultAssetStatus(row.id, 'posted', { deleteFile: true });
        await updateCloudVaultAssetFields(row.id, {
          buffer_status: 'sent',
          buffer_error: null,
        });
        cleaned += 1;
      } else if (status === 'error') {
        await updateCloudVaultAssetFields(row.id, {
          buffer_status: 'error',
          buffer_error: (res.post?.error?.message || 'Buffer reported a publish error.').slice(0, 500),
        });
        errors += 1;
      }
    } catch {
      errors += 1;
    }
  }

  return { checked, cleaned, errors };
}
