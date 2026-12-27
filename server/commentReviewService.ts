/**
 * IMPORTANT OWNER POLICY (DO NOT VIOLATE):
 * Automatic TikTok commenting MUST stay HARD-LOCKED OFF (`autoReplyEnabled: false`
 * AND `trainingApproved: false`) until the owner explicitly reviews, discusses,
 * trains, and signs off on per-person reply wording!
 *
 * Every comment reply flows through the per-person Review Queue first so the owner
 * can inspect, edit, save, hold, or explicitly approve each individual reply before
 * anything goes live through Buffer's official TikTok API.
 */
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import {
  dismissBufferComment,
  listBufferComments,
  replyToBufferComment,
  type CommentIntent,
} from './bufferService';
import { isSupabaseConfigured } from './supabaseSync';

const REVIEW_STATE_ID = 'comment_review_queue_v1';

export type ReviewItemStatus = 'pending_review' | 'approved' | 'held' | 'sent' | 'dismissed';

export interface CommentReviewItem {
  id: string; // Buffer engagementId
  channelId: string;
  channelName: string;
  postId: string | null;
  authorUsername: string;
  authorName: string;
  originalComment: string;
  publicUrl: string;
  publishedAt: string | null;
  intent: CommentIntent;
  detectedCity: string | null;
  draftReply: string;
  editedByUser: boolean;
  reviewStatus: ReviewItemStatus;
  notes: string;
  updatedAt: number;
  sentAt: number | null;
  lastError: string | null;
}

export interface AutoReplyAuditEntry {
  at: number;
  engagementId: string;
  channelName: string;
  authorUsername: string;
  replyText: string;
  mode: 'manual_single' | 'auto_worker';
}

export interface CommentReviewState {
  // HARD SAFETY LOCK: NEVER default either flag to true!
  autoReplyEnabled: boolean;
  trainingApproved: boolean;
  trainingApprovedAt: number | null;
  trainingNotes: string;
  maxRepliesPerHourPerAccount: number;
  minGapMinutes: number;
  maxGapMinutes: number;
  activeStartHourCst: number;
  activeEndHourCst: number;
  items: Record<string, CommentReviewItem>;
  auditLog: AutoReplyAuditEntry[];
  lastAutoReplyAtByAccount: Record<string, number>;
  lastAuthorReplyAt: Record<string, number>;
  hourlyCountByAccount: Record<string, { hourKey: string; count: number }>;
  updatedAt: number;
}

const DEFAULT_STATE = (): CommentReviewState => ({
  autoReplyEnabled: false,
  trainingApproved: false,
  trainingApprovedAt: null,
  trainingNotes: 'LOCKED: Owner must discuss, edit, and train comment replies before enabling auto-reply.',
  maxRepliesPerHourPerAccount: 6,
  minGapMinutes: 3,
  maxGapMinutes: 7,
  activeStartHourCst: 8,
  activeEndHourCst: 22,
  items: {},
  auditLog: [],
  lastAutoReplyAtByAccount: {},
  lastAuthorReplyAt: {},
  hourlyCountByAccount: {},
  updatedAt: Date.now(),
});

let cachedState: CommentReviewState | null = null;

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

export async function getCommentReviewState(): Promise<CommentReviewState> {
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('studio_state')
      .select('settings_json')
      .eq('id', REVIEW_STATE_ID)
      .maybeSingle();
    if (data?.settings_json && typeof data.settings_json === 'object') {
      cachedState = {
        ...DEFAULT_STATE(),
        ...(data.settings_json as Partial<CommentReviewState>),
      };
      // Enforce lock invariant on corrupt/legacy data
      if (!cachedState.trainingApproved) {
        cachedState.autoReplyEnabled = false;
      }
      return cachedState;
    }
  }
  if (!cachedState) cachedState = DEFAULT_STATE();
  return cachedState;
}

async function persistState(state: CommentReviewState): Promise<void> {
  if (!state.trainingApproved) {
    state.autoReplyEnabled = false;
  }
  state.updatedAt = Date.now();
  state.auditLog = state.auditLog.slice(0, 120);
  // Keep at most 400 recent items so JSON stays compact
  const entries = Object.values(state.items).sort((a, b) => b.updatedAt - a.updatedAt).slice(0, 400);
  state.items = Object.fromEntries(entries.map((e) => [e.id, e]));
  cachedState = state;
  const db = getDb();
  if (db) {
    await db.from('studio_state').upsert(
      {
        id: REVIEW_STATE_ID,
        settings_json: state,
        updated_at: new Date(state.updatedAt).toISOString(),
      },
      { onConflict: 'id' }
    );
  }
}

export async function syncCommentReviewQueue(options?: {
  channelId?: string;
  limit?: number;
}): Promise<{
  state: CommentReviewState;
  countsByChannel: Array<{ channelId: string; channelName: string; unrepliedCount: number; limit: number }>;
  cityDemand: Array<{ city: string; count: number }>;
  totalUnreplied: number;
  itemsList: CommentReviewItem[];
}> {
  const [state, inbox] = await Promise.all([
    getCommentReviewState(),
    listBufferComments({
      status: 'unreplied',
      channelId: options?.channelId,
      limit: options?.limit || 50,
    }),
  ]);

  let changed = false;
  for (const c of inbox.comments) {
    const existing = state.items[c.id];
    if (!existing) {
      // New comment enters pending_review (or held for 'other'/jokes so nothing awkward ever goes live)
      state.items[c.id] = {
        id: c.id,
        channelId: c.channelId,
        channelName: c.channelName,
        postId: c.postId,
        authorUsername: c.authorUsername,
        authorName: c.authorName,
        originalComment: c.text,
        publicUrl: c.publicUrl,
        publishedAt: c.publishedAt,
        intent: c.intent,
        detectedCity: c.detectedCity,
        draftReply: c.suggestedReply,
        editedByUser: false,
        reviewStatus: c.intent === 'other' ? 'held' : 'pending_review',
        notes: c.intent === 'other' ? 'Non-lead / general comment — held for manual review' : '',
        updatedAt: Date.now(),
        sentAt: null,
        lastError: null,
      };
      changed = true;
    } else if (!existing.editedByUser && existing.reviewStatus === 'pending_review' && existing.draftReply !== c.suggestedReply) {
      // Refresh unedited drafts with latest safe wording
      existing.draftReply = c.suggestedReply;
      existing.updatedAt = Date.now();
      changed = true;
    }
  }

  if (changed) {
    await persistState(state);
  }

  const itemsList = Object.values(state.items)
    .filter((item) => !options?.channelId || options.channelId === 'all' || item.channelId === options.channelId)
    .sort((a, b) => {
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : a.updatedAt;
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : b.updatedAt;
      return tb - ta;
    });

  return {
    state,
    countsByChannel: inbox.countsByChannel,
    cityDemand: inbox.cityDemand,
    totalUnreplied: inbox.totalUnreplied,
    itemsList,
  };
}

export async function updateCommentReviewItem(input: {
  engagementId: string;
  draftReply?: string;
  reviewStatus?: ReviewItemStatus;
  notes?: string;
}): Promise<CommentReviewItem> {
  const state = await getCommentReviewState();
  const item = state.items[input.engagementId];
  if (!item) {
    throw new Error('Comment not found in review queue. Refresh comments first.');
  }
  if (typeof input.draftReply === 'string') {
    const clean = input.draftReply.trim();
    if (!clean) throw new Error('Draft reply cannot be empty.');
    if (clean.length > 500) throw new Error('Reply must be 500 characters or fewer.');
    item.draftReply = clean;
    item.editedByUser = true;
  }
  if (input.reviewStatus && ['pending_review', 'approved', 'held', 'sent', 'dismissed'].includes(input.reviewStatus)) {
    item.reviewStatus = input.reviewStatus;
  }
  if (typeof input.notes === 'string') {
    item.notes = input.notes.slice(0, 300);
  }
  item.updatedAt = Date.now();
  await persistState(state);
  return item;
}

export async function bulkUpdateCommentReviewStatus(
  engagementIds: string[],
  reviewStatus: ReviewItemStatus
): Promise<{ updatedCount: number }> {
  const state = await getCommentReviewState();
  let updatedCount = 0;
  for (const id of engagementIds) {
    const item = state.items[id];
    if (item && item.reviewStatus !== 'sent') {
      item.reviewStatus = reviewStatus;
      item.updatedAt = Date.now();
      updatedCount += 1;
    }
  }
  if (updatedCount > 0) await persistState(state);
  return { updatedCount };
}

export async function sendSingleReviewedReply(input: {
  engagementId: string;
  textOverride?: string;
}): Promise<CommentReviewItem> {
  const state = await getCommentReviewState();
  const item = state.items[input.engagementId];
  if (!item) {
    throw new Error('Comment not found in review queue. Refresh comments first.');
  }
  if (item.reviewStatus === 'sent') {
    throw new Error('Already replied to this comment.');
  }
  const textToSend = (input.textOverride ?? item.draftReply).trim();
  if (!textToSend) throw new Error('Reply text cannot be empty.');
  if (textToSend.length > 500) throw new Error('Reply must be 500 characters or fewer.');

  await replyToBufferComment({ engagementId: item.id, text: textToSend });
  const now = Date.now();
  item.draftReply = textToSend;
  if (input.textOverride) item.editedByUser = true;
  item.reviewStatus = 'sent';
  item.sentAt = now;
  item.lastError = null;
  item.updatedAt = now;
  state.lastAutoReplyAtByAccount[item.channelId] = now;
  if (item.authorUsername) {
    state.lastAuthorReplyAt[item.authorUsername.toLowerCase()] = now;
  }
  state.auditLog.unshift({
    at: now,
    engagementId: item.id,
    channelName: item.channelName,
    authorUsername: item.authorUsername,
    replyText: textToSend,
    mode: 'manual_single',
  });
  await persistState(state);
  return item;
}

export async function dismissReviewedComment(engagementId: string): Promise<CommentReviewItem> {
  const state = await getCommentReviewState();
  const item = state.items[engagementId];
  if (!item) throw new Error('Comment not found in review queue.');
  await dismissBufferComment({ engagementId, dismiss: true });
  item.reviewStatus = 'dismissed';
  item.updatedAt = Date.now();
  await persistState(state);
  return item;
}

export async function updateCommentAutomationSettings(input: {
  autoReplyEnabled?: boolean;
  trainingApproved?: boolean;
  trainingNotes?: string;
  maxRepliesPerHourPerAccount?: number;
}): Promise<CommentReviewState> {
  const state = await getCommentReviewState();
  if (typeof input.trainingApproved === 'boolean') {
    state.trainingApproved = input.trainingApproved;
    state.trainingApprovedAt = input.trainingApproved ? Date.now() : null;
  }
  if (typeof input.trainingNotes === 'string') {
    state.trainingNotes = input.trainingNotes.slice(0, 500);
  }
  if (typeof input.maxRepliesPerHourPerAccount === 'number') {
    state.maxRepliesPerHourPerAccount = Math.max(1, Math.min(12, Math.round(input.maxRepliesPerHourPerAccount)));
  }
  if (typeof input.autoReplyEnabled === 'boolean') {
    if (input.autoReplyEnabled && !state.trainingApproved) {
      throw new Error(
        'Auto-reply is locked: you must complete comment reply discussion/training and explicitly check Training Approved before enabling automatic sending.'
      );
    }
    state.autoReplyEnabled = input.autoReplyEnabled;
  }
  await persistState(state);
  return state;
}

function getCentralHour(ms: number): number {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone: 'America/Chicago',
    hour: '2-digit',
    hour12: false,
  });
  const h = Number(fmt.format(new Date(ms)));
  return h === 24 ? 0 : h;
}

/**
 * Rate-limited Safe Auto-Reply Worker.
 * HARD LOCK: Does absolutely NOTHING unless BOTH `autoReplyEnabled === true` AND `trainingApproved === true`.
 * Even when unlocked, it ONLY sends items explicitly marked `reviewStatus === 'approved'`,
 * respects active hours (8 AM–10 PM US Central), 6/hr/account cap, 3–7 min gaps, and 24h per-author dedup.
 */
export async function runSafeAutoReplyTick(): Promise<{
  skippedReason?: string;
  sentCount: number;
}> {
  const state = await getCommentReviewState();
  if (!state.trainingApproved || !state.autoReplyEnabled) {
    return {
      skippedReason: 'Locked: auto-reply disabled until training sign-off is completed.',
      sentCount: 0,
    };
  }

  const now = Date.now();
  const centralHour = getCentralHour(now);
  if (centralHour < state.activeStartHourCst || centralHour >= state.activeEndHourCst) {
    return { skippedReason: 'Outside active reply window (8 AM–10 PM US Central).', sentCount: 0 };
  }

  const hourKey = new Date(now).toISOString().slice(0, 13);
  const approvedCandidates = Object.values(state.items)
    .filter((i) => i.reviewStatus === 'approved' && i.intent !== 'other')
    .sort((a, b) => {
      const ta = a.publishedAt ? Date.parse(a.publishedAt) : a.updatedAt;
      const tb = b.publishedAt ? Date.parse(b.publishedAt) : b.updatedAt;
      return tb - ta;
    });

  let sentCount = 0;
  for (const item of approvedCandidates) {
    const lastForAcct = state.lastAutoReplyAtByAccount[item.channelId] || 0;
    const minGapMs = state.minGapMinutes * 60 * 1000;
    if (now - lastForAcct < minGapMs) continue;

    const bucket = state.hourlyCountByAccount[item.channelId];
    const usedThisHour = bucket && bucket.hourKey === hourKey ? bucket.count : 0;
    if (usedThisHour >= state.maxRepliesPerHourPerAccount) continue;

    const authorKey = item.authorUsername.toLowerCase();
    if (authorKey && now - (state.lastAuthorReplyAt[authorKey] || 0) < 24 * 60 * 60 * 1000) {
      continue;
    }

    try {
      await replyToBufferComment({ engagementId: item.id, text: item.draftReply });
      item.reviewStatus = 'sent';
      item.sentAt = now;
      item.lastError = null;
      item.updatedAt = now;
      state.lastAutoReplyAtByAccount[item.channelId] = now;
      if (authorKey) state.lastAuthorReplyAt[authorKey] = now;
      state.hourlyCountByAccount[item.channelId] = { hourKey, count: usedThisHour + 1 };
      state.auditLog.unshift({
        at: now,
        engagementId: item.id,
        channelName: item.channelName,
        authorUsername: item.authorUsername,
        replyText: item.draftReply,
        mode: 'auto_worker',
      });
      sentCount += 1;
      // Send at most 1 reply per tick across accounts for organic pacing
      break;
    } catch (err) {
      item.lastError = err instanceof Error ? err.message : 'Auto-reply send failed.';
      item.reviewStatus = 'held';
      item.updatedAt = now;
      break;
    }
  }

  if (sentCount > 0 || approvedCandidates.length > 0) {
    await persistState(state);
  }
  return { sentCount };
}
