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
import { recordPendingPinAlert } from './pinAlertService';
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
    .select('id, buffer_post_id, scheduled_for, status, file_deleted_at, post_plan_json, target_account_label, target_account_id')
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
      externalLink
      error {
        message
      }
    }
  }`;

  for (const row of data as Array<{
    id: string;
    buffer_post_id: string | null;
    post_plan_json?: {
      city?: string;
      state?: string;
      pinnedComment?: string;
      marketLabel?: string;
    } | null;
    target_account_label?: string | null;
  }>) {
    if (!row.buffer_post_id) continue;
    checked += 1;
    try {
      const res = await bufferGraphql<{
        post?: {
          id?: string;
          status?: string;
          sentAt?: string | null;
          externalLink?: string | null;
          error?: { message?: string } | null;
        } | null;
      }>(apiKey, query, { input: { id: row.buffer_post_id } });

      const status = String(res.post?.status || '').toLowerCase();
      if (status === 'sent') {
        await updateCloudVaultAssetStatus(row.id, 'posted', { deleteFile: true });
        await updateCloudVaultAssetFields(row.id, {
          buffer_status: 'sent',
          buffer_error: null,
        });
        const plan = row.post_plan_json;
        const cityLabel =
          plan?.city && plan?.state
            ? `${plan.city}, ${plan.state}`
            : plan?.marketLabel || 'Property Tour';
        const channelName = String(row.target_account_label || 'tiktok')
          .replace(/\s*\(tiktok\)\s*/i, '')
          .replace(/^@/, '')
          .trim();
        const pinnedComment =
          (plan?.pinnedComment && plan.pinnedComment.trim()) ||
          `Want details on ${cityLabel} or other current openings? Check the contact link in our profile and share your preferred city, bedrooms, and move-in timeframe.`;
        await recordPendingPinAlert({
          assetId: row.id,
          bufferPostId: row.buffer_post_id,
          channelName,
          cityLabel,
          liveUrl: res.post?.externalLink || '',
          pinnedComment,
        }).catch(() => {});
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

// ---------------------------------------------------------------------------
// Buffer Official Engagement / Comment Hub (Direct TikTok Comment Replies!)
// ---------------------------------------------------------------------------
export type CommentIntent =
  | 'hot_lead'
  | 'location_question'
  | 'screening_question'
  | 'details_question'
  | 'other';

export interface BufferCommentItem {
  id: string;
  channelId: string;
  channelName: string;
  postId: string | null;
  text: string;
  status: string;
  authorUsername: string;
  authorName: string;
  publicUrl: string;
  publishedAt: string | null;
  repliedAt: string | null;
  isOwnEngagement: boolean;
  intent: CommentIntent;
  detectedCity: string | null;
  contactUrl: string;
  suggestedReply: string;
}

export interface BufferCommentInboxResponse {
  configured: boolean;
  supportsDirectReply: boolean;
  supportsPinning: boolean;
  countsByChannel: Array<{ channelId: string; channelName: string; unrepliedCount: number; limit: number }>;
  totalUnreplied: number;
  comments: BufferCommentItem[];
  cityDemand: Array<{ city: string; count: number }>;
}

const KNOWN_DEMAND_CITIES = [
  'Oklahoma City',
  'OKC',
  'Dallas',
  'Houston',
  'San Antonio',
  'Fort Worth',
  'Austin',
  'Charlotte',
  'Raleigh',
  'Atlanta',
  'Savannah',
  'Phoenix',
  'Tulsa',
  'Edmond',
  'Norman',
  'Kansas City',
  'Cleveland',
  'Columbus',
  'Cincinnati',
  'Knoxville',
  'Nashville',
  'Memphis',
  'Louisville',
  'Tampa',
  'Orlando',
  'Jacksonville',
  'Las Vegas',
  'St. Louis',
  'Chicago',
  'Detroit',
  'Baltimore',
  'Miami',
];

function channelNameToSrcSlug(channelName: string): string {
  const n = channelName.toLowerCase();
  if (n.includes('rentagain')) return 'rentagain';
  if (n.includes('solutions') || n.includes('crs')) return 'crs';
  if (n.includes('choiceproperties')) return 'choiceprop';
  return n.replace(/[^a-z0-9]/g, '').slice(0, 16) || 'tiktok';
}

function detectCityMention(text: string): string | null {
  const lower = text.toLowerCase();
  for (const c of KNOWN_DEMAND_CITIES) {
    const escaped = c.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    if (new RegExp(`\\b${escaped}\\b`, 'i').test(lower)) {
      return c === 'OKC' ? 'Oklahoma City' : c;
    }
  }
  return null;
}

function classifyCommentIntent(text: string): CommentIntent {
  const t = text.trim().toLowerCase();
  if (/(evict|broken lease|credit|background|second chance|felon|denied|section 8|voucher|deposit)/i.test(t)) {
    return 'screening_question';
  }
  if (/(where|located|location|what city|which city|address|area|neighborhood|okc|dallas|houston|cleveland|charlotte|tulsa|atlanta|phoenix)/i.test(t)) {
    return 'location_question';
  }
  if (/(interested|want this|need this|sign me up|how do i apply|how to apply|i want|available\??|still open)/i.test(t)) {
    return 'hot_lead';
  }
  if (/(info|detail|more info|price|how much|rent|bedroom|bath|room|sqft|down|move in|pet|dogs?|cats?)/i.test(t)) {
    return 'details_question';
  }
  return 'other';
}

function stableHashIndex(seed: string, modulus: number): number {
  let h = 2166136261;
  for (let i = 0; i < seed.length; i += 1) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return Math.abs(h) % modulus;
}

function buildCompliantSuggestedReply(input: {
  intent: CommentIntent;
  channelName: string;
  detectedCity: string | null;
  authorUsername: string;
  engagementId?: string;
}): { contactUrl: string; suggestedReply: string } {
  const src = channelNameToSrcSlug(input.channelName);
  const cityParam = input.detectedCity ? `&city=${encodeURIComponent(input.detectedCity)}` : '';
  // Kept as reference metadata only — never pasted verbatim into public TikTok comments
  const contactUrl = `https://choice-properties-site.pages.dev/chat?src=${src}${cityParam}`;
  const area = input.detectedCity || 'your target area';
  const idx = stableHashIndex(`${input.engagementId || ''}:${input.authorUsername}:${input.intent}`, 3);

  // Rotating natural human-sounding phrasings:
  // Zero raw https:// URLs (protects TikTok reach from link-spam filtering),
  // zero literal phone digits, zero banned marketing phrases, zero prefilled SMS text.
  const templates: Record<CommentIntent, string[]> = {
    screening_question: [
      `Different rental backgrounds are reviewed privately. Tap the link in our profile and share ${area}, bedroom count, and move-in timing so we can check current options.`,
      `We look at each rental background case by case. Reach out using our bio link with ${area}, bedrooms needed, and when you plan to move.`,
      `Happy to go over screening privately. Open the link in our profile and let us know ${area}, bed count, and your ideal move-in window.`,
    ],
    location_question: [
      `We share openings across several cities including ${area}. Check the link in our profile and send your preferred neighborhood, bedrooms, and budget.`,
      `Options cover multiple areas including ${area}. Use our bio link to share the city, bed count, and target budget you want to check.`,
      `We work in several metro areas including ${area}. Tap our profile link with your preferred part of town and move-in timing.`,
    ],
    hot_lead: [
      `Glad to share what is open right now in ${area}. Tap the link in our profile and send your city, bedroom count, and move-in date.`,
      `We can help you check current availability in ${area}. Reach out through our bio link with bedrooms needed and target timing.`,
      `Happy to send over current listings for ${area}. Open our profile link and share your preferred area, beds, and move-in month.`,
    ],
    details_question: [
      `For full details on ${area} and similar options, reach us through the link in our profile with your bedroom count, target budget, and move-in window.`,
      `Happy to share details — tap our bio link and let us know ${area}, how many bedrooms you need, and when you are looking to move.`,
      `Check the link in our profile to get full property details for ${area} along with your bedroom and budget preferences.`,
    ],
    other: [
      `Thanks for watching! If you are looking in ${area}, tap the link in our profile and share your city and bedroom needs.`,
      `Appreciate the comment! Reach out through our bio link anytime if you want to check openings in ${area}.`,
      `Thanks for stopping by. You can reach our team via the link in our profile with your target city and move-in timing.`,
    ],
  };

  const choices = templates[input.intent] || templates.other;
  return {
    contactUrl,
    suggestedReply: choices[idx % choices.length],
  };
}

export async function listBufferComments(options?: {
  status?: 'unreplied' | 'replied' | 'dismissed' | 'all';
  channelId?: string;
  limit?: number;
}): Promise<BufferCommentInboxResponse> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) {
    return {
      configured: false,
      supportsDirectReply: false,
      supportsPinning: false,
      countsByChannel: [],
      totalUnreplied: 0,
      comments: [],
      cityDemand: [],
    };
  }

  const statusInfo = await getBufferStatus();
  if (!statusInfo.channels.length) {
    return {
      configured: true,
      supportsDirectReply: false,
      supportsPinning: false,
      countsByChannel: [],
      totalUnreplied: 0,
      comments: [],
      cityDemand: [],
    };
  }

  const orgId = statusInfo.channels[0].organizationId;
  const channelMap = new Map(statusInfo.channels.map((c) => [c.id, c.displayName || c.name]));
  const allChannelIds = statusInfo.channels.map((c) => c.id);
  const selectedChannelIds =
    options?.channelId && options.channelId !== 'all' && channelMap.has(options.channelId)
      ? [options.channelId]
      : allChannelIds;
  const first = Math.max(1, Math.min(50, Math.round(Number(options?.limit) || 35)));
  const wantedStatus = options?.status && options.status !== 'all' ? options.status : null;

  const countsQuery = `query Counts($orgId: OrganizationId!, $channelIds: [ChannelId!]!) {
    engagementCountsByChannelIds(input: { organizationId: $orgId, channelIds: $channelIds, engagementType: comment }) {
      counts {
        channelId
        count
        limit
      }
    }
  }`;

  const filtersBlock = wantedStatus ? `, filters: { status: ${wantedStatus} }` : '';
  const inboxQuery = `query Inbox($orgId: OrganizationId!, $channelIds: [ChannelId!]!, $first: Int!) {
    engagementInboxByChannelIds(input: { organizationId: $orgId, channelIds: $channelIds, engagementType: comment${filtersBlock} }, first: $first) {
      edges {
        node {
          id
          channelId
          text
          status
          author {
            username
            name
          }
          publicUrl
          publishedAt
          repliedAt
          isOwnEngagement
          ... on Comment {
            postId
          }
        }
      }
    }
  }`;

  const [countsData, inboxData] = await Promise.all([
    bufferGraphql<{
      engagementCountsByChannelIds?: {
        counts?: Array<{ channelId: string; count: number; limit: number }>;
      };
    }>(apiKey, countsQuery, { orgId, channelIds: allChannelIds }).catch(
      (): {
        engagementCountsByChannelIds?: {
          counts?: Array<{ channelId: string; count: number; limit: number }>;
        };
      } => ({})
    ),
    bufferGraphql<{
      engagementInboxByChannelIds?: {
        edges?: Array<{
          node: {
            id: string;
            channelId: string;
            postId?: string | null;
            text?: string;
            status?: string;
            author?: { username?: string; name?: string };
            publicUrl?: string;
            publishedAt?: string | null;
            repliedAt?: string | null;
            isOwnEngagement?: boolean;
          };
        }>;
      };
    }>(apiKey, inboxQuery, { orgId, channelIds: selectedChannelIds, first }),
  ]);

  const countsByChannel = (countsData?.engagementCountsByChannelIds?.counts || []).map((row) => ({
    channelId: row.channelId,
    channelName: channelMap.get(row.channelId) || row.channelId,
    unrepliedCount: Number(row.count) || 0,
    limit: Number(row.limit) || 99,
  }));
  const totalUnreplied = countsByChannel.reduce((sum, c) => sum + c.unrepliedCount, 0);

  const demandMap = new Map<string, number>();
  const comments: BufferCommentItem[] = (inboxData?.engagementInboxByChannelIds?.edges || [])
    .map((e) => e.node)
    .filter((n) => n && !n.isOwnEngagement)
    .map((n) => {
      const channelName = channelMap.get(n.channelId) || n.channelId;
      const text = String(n.text || '');
      const detectedCity = detectCityMention(text);
      if (detectedCity) {
        demandMap.set(detectedCity, (demandMap.get(detectedCity) || 0) + 1);
      }
      const intent = classifyCommentIntent(text);
      const { contactUrl, suggestedReply } = buildCompliantSuggestedReply({
        intent,
        channelName,
        detectedCity,
        authorUsername: n.author?.username || '',
        engagementId: n.id,
      });
      return {
        id: n.id,
        channelId: n.channelId,
        channelName,
        postId: n.postId || null,
        text,
        status: String(n.status || 'unreplied'),
        authorUsername: n.author?.username || '',
        authorName: n.author?.name || n.author?.username || 'Viewer',
        publicUrl: n.publicUrl || '',
        publishedAt: n.publishedAt || null,
        repliedAt: n.repliedAt || null,
        isOwnEngagement: Boolean(n.isOwnEngagement),
        intent,
        detectedCity,
        contactUrl,
        suggestedReply,
      };
    });

  const cityDemand = Array.from(demandMap.entries())
    .map(([city, count]) => ({ city, count }))
    .sort((a, b) => b.count - a.count)
    .slice(0, 12);

  return {
    configured: true,
    supportsDirectReply: true,
    supportsPinning: false, // Buffer + TikTok Content API do not expose comment pinning
    countsByChannel,
    totalUnreplied,
    comments,
    cityDemand,
  };
}

export async function replyToBufferComment(input: {
  engagementId: string;
  text: string;
}): Promise<{ ok: boolean; engagementId: string; status: string; usageRemaining?: number | null }> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) throw new Error('Buffer API key not configured.');
  const engagementId = String(input.engagementId || '').trim();
  const text = String(input.text || '').trim();
  if (!engagementId) throw new Error('Missing comment engagementId.');
  if (!text) throw new Error('Reply text cannot be empty.');
  if (text.length > 500) throw new Error('TikTok comment reply must be 500 characters or fewer.');

  const mutation = `mutation ReplyComment($input: ReplyToEngagementInput!) {
    replyToEngagement(input: $input) {
      __typename
      ... on ReplyToEngagementSuccess {
        engagement {
          id
          status
          repliedAt
        }
      }
      ... on LimitReachedError {
        message
      }
      ... on VoidMutationError {
        message
      }
    }
  }`;

  const data = await bufferGraphql<{
    replyToEngagement?: {
      __typename?: string;
      engagement?: { id: string; status?: string };
      message?: string;
    };
  }>(apiKey, mutation, {
    input: {
      engagementId,
      engagementType: 'comment',
      text,
    },
  });

  if (data.replyToEngagement?.__typename !== 'ReplyToEngagementSuccess') {
    throw new Error(
      data.replyToEngagement?.message ||
        `Buffer reply failed (${data.replyToEngagement?.__typename || 'unknown error'}).`
    );
  }
  return {
    ok: true,
    engagementId: data.replyToEngagement.engagement?.id || engagementId,
    status: data.replyToEngagement.engagement?.status || 'replied',
  };
}

export async function dismissBufferComment(input: {
  engagementId: string;
  dismiss: boolean;
}): Promise<{ ok: boolean; engagementId: string; status: string }> {
  const { apiKey } = await resolveBufferApiKey();
  if (!apiKey) throw new Error('Buffer API key not configured.');
  const engagementId = String(input.engagementId || '').trim();
  if (!engagementId) throw new Error('Missing comment engagementId.');

  const mutation = input.dismiss
    ? `mutation Dismiss($input: DismissEngagementInput!) {
        dismissEngagement(input: $input) {
          __typename
          ... on DismissEngagementSuccess { engagement { id status } }
          ... on VoidMutationError { message }
        }
      }`
    : `mutation Undismiss($input: UndismissEngagementInput!) {
        undismissEngagement(input: $input) {
          __typename
          ... on UndismissEngagementSuccess { engagement { id status } }
          ... on VoidMutationError { message }
        }
      }`;

  const data = await bufferGraphql<{
    dismissEngagement?: { __typename?: string; engagement?: { id: string; status?: string }; message?: string };
    undismissEngagement?: { __typename?: string; engagement?: { id: string; status?: string }; message?: string };
  }>(apiKey, mutation, {
    input: {
      engagementId,
      engagementType: 'comment',
    },
  });

  const payload = input.dismiss ? data.dismissEngagement : data.undismissEngagement;
  const expectedType = input.dismiss ? 'DismissEngagementSuccess' : 'UndismissEngagementSuccess';
  if (payload?.__typename !== expectedType) {
    throw new Error(payload?.message || 'Could not update comment status in Buffer.');
  }
  return {
    ok: true,
    engagementId: payload.engagement?.id || engagementId,
    status: payload.engagement?.status || (input.dismiss ? 'dismissed' : 'unreplied'),
  };
}

