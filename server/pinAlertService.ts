import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { isSupabaseConfigured } from './supabaseSync';

const PIN_ALERTS_STATE_ID = 'pin_alerts_v1';
const DEFAULT_ALERT_EMAIL = 'pollockjames50@gmail.com';

export interface PendingPinAlertItem {
  id: string;
  assetId: string;
  bufferPostId: string;
  channelName: string;
  cityLabel: string;
  liveUrl: string;
  pinnedComment: string;
  publishedAt: number;
  pinnedDone: boolean;
  pinnedDoneAt: number | null;
  emailStatus: 'sent' | 'pending_email_config' | 'failed' | 'disabled';
  emailError: string | null;
}

export interface PinAlertsState {
  alertEmail: string;
  emailAlertsEnabled: boolean;
  items: PendingPinAlertItem[];
  updatedAt: number;
}

let cachedState: PinAlertsState | null = null;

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

async function resolveResendApiKey(): Promise<string> {
  const envKey = (process.env.RESEND_API_KEY || '').trim();
  if (envKey) return envKey;
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('credentials')
      .select('value_json')
      .eq('key', 'resend_api')
      .maybeSingle();
    const val = data?.value_json as { apiKey?: string } | null;
    if (val?.apiKey && typeof val.apiKey === 'string') return val.apiKey.trim();
  }
  return '';
}

export async function isEmailDeliveryConfigured(): Promise<boolean> {
  return Boolean(await resolveResendApiKey());
}

export async function saveResendApiKey(apiKey: string): Promise<{ configured: boolean }> {
  const clean = String(apiKey || '').trim();
  const db = getDb();
  if (!db) throw new Error('Supabase is required to store RESEND_API_KEY.');
  if (!clean) {
    await db.from('credentials').delete().eq('key', 'resend_api');
    return { configured: false };
  }
  if (!/^re_[a-zA-Z0-9_-]{8,}$/.test(clean)) {
    throw new Error('Resend API key should start with "re_".');
  }
  await db.from('credentials').upsert(
    {
      key: 'resend_api',
      value_json: { apiKey: clean },
      updated_at: new Date().toISOString(),
    },
    { onConflict: 'key' }
  );
  return { configured: true };
}

export async function getPinAlertsState(): Promise<PinAlertsState & { emailConfigured: boolean }> {
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('studio_state')
      .select('settings_json')
      .eq('id', PIN_ALERTS_STATE_ID)
      .maybeSingle();
    if (data?.settings_json && typeof data.settings_json === 'object') {
      cachedState = data.settings_json as PinAlertsState;
    }
  }
  if (!cachedState) {
    cachedState = {
      alertEmail: DEFAULT_ALERT_EMAIL,
      emailAlertsEnabled: true,
      items: [],
      updatedAt: Date.now(),
    };
  }
  const emailConfigured = await isEmailDeliveryConfigured();
  return { ...cachedState, emailConfigured };
}

async function savePinAlertsState(state: PinAlertsState): Promise<void> {
  state.updatedAt = Date.now();
  state.items = state.items.slice(0, 120);
  cachedState = state;
  const db = getDb();
  if (db) {
    await db.from('studio_state').upsert(
      {
        id: PIN_ALERTS_STATE_ID,
        settings_json: state,
        updated_at: new Date(state.updatedAt).toISOString(),
      },
      { onConflict: 'id' }
    );
  }
}

function escapeHtml(raw: string): string {
  return String(raw || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

async function sendPinEmailViaResend(input: {
  to: string;
  subject: string;
  html: string;
  text: string;
}): Promise<{ status: 'sent' | 'pending_email_config' | 'failed'; error: string | null }> {
  const apiKey = await resolveResendApiKey();
  if (!apiKey) {
    return {
      status: 'pending_email_config',
      error: 'Add RESEND_API_KEY in Automation Settings to deliver emails directly to your inbox.',
    };
  }
  const fromEmail = (process.env.RESEND_FROM_EMAIL || 'alerts@resend.dev').trim();
  try {
    const res = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${apiKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromEmail,
        to: [input.to],
        subject: input.subject,
        html: input.html,
        text: input.text,
      }),
      signal: AbortSignal.timeout(10_000),
    });
    if (!res.ok) {
      const errTxt = await res.text().catch(() => '');
      return { status: 'failed', error: `Resend HTTP ${res.status}: ${errTxt.slice(0, 200)}` };
    }
    return { status: 'sent', error: null };
  } catch (err) {
    return {
      status: 'failed',
      error: err instanceof Error ? err.message : 'Email send failed.',
    };
  }
}

export async function recordPendingPinAlert(input: {
  assetId: string;
  bufferPostId: string;
  channelName: string;
  cityLabel: string;
  liveUrl: string;
  pinnedComment: string;
}): Promise<PendingPinAlertItem> {
  const state = await getPinAlertsState();
  const existing = state.items.find((i) => i.bufferPostId === input.bufferPostId);
  if (existing) return existing;

  let emailStatus: PendingPinAlertItem['emailStatus'] = 'disabled';
  let emailError: string | null = null;

  if (state.emailAlertsEnabled && state.alertEmail) {
    const subject = `Pin Comment Ready: ${input.cityLabel} on @${input.channelName}`;
    const safeUrl = /^https?:\/\//i.test(input.liveUrl) ? input.liveUrl : '';
    const text = [
      `Your TikTok post just went live!`,
      `Account: @${input.channelName}`,
      `Property: ${input.cityLabel}`,
      safeUrl ? `Live Video: ${safeUrl}` : 'Live Video: Open your TikTok profile to find the newest post.',
      '',
      'Copy & pin this comment within the first 10–15 minutes:',
      input.pinnedComment,
    ].join('\n');

    const html = `
      <div style="font-family: -apple-system, BlinkMacSystemFont, 'Segoe UI', Roboto, sans-serif; max-width: 560px; color: #0f172a; line-height: 1.5;">
        <h2 style="margin: 0 0 8px;">New Post Live — Ready to Pin</h2>
        <p style="margin: 0 0 12px; color: #475569;">
          <strong>@${escapeHtml(input.channelName)}</strong> &middot; ${escapeHtml(input.cityLabel)}
        </p>
        ${safeUrl ? `<p style="margin: 0 0 16px;"><a href="${escapeHtml(safeUrl)}" style="display:inline-block;background:#006aff;color:#fff;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600;">Open Live TikTok Video</a></p>` : ''}
        <p style="margin: 0 0 6px; font-weight: 600;">Pinned comment (copy &amp; paste):</p>
        <div style="background: #f1f5f9; border: 1px solid #e2e8f0; border-radius: 10px; padding: 14px; font-size: 14px;">
          ${escapeHtml(input.pinnedComment)}
        </div>
        <p style="margin: 16px 0 0; font-size: 12px; color: #64748b;">
          Sent by MediaBulkArchiver Pin Alerts. Auto-commenting remains locked off until you approve training.
        </p>
      </div>
    `;
    const sent = await sendPinEmailViaResend({ to: state.alertEmail, subject, html, text });
    emailStatus = sent.status;
    emailError = sent.error;
  }

  const item: PendingPinAlertItem = {
    id: `pin:${input.bufferPostId}`,
    assetId: input.assetId,
    bufferPostId: input.bufferPostId,
    channelName: input.channelName,
    cityLabel: input.cityLabel,
    liveUrl: input.liveUrl || '',
    pinnedComment: input.pinnedComment,
    publishedAt: Date.now(),
    pinnedDone: false,
    pinnedDoneAt: null,
    emailStatus,
    emailError,
  };

  await savePinAlertsState({
    alertEmail: state.alertEmail,
    emailAlertsEnabled: state.emailAlertsEnabled,
    items: [item, ...state.items],
    updatedAt: Date.now(),
  });
  return item;
}

export async function markPinAlertDone(id: string, done = true): Promise<PinAlertsState & { emailConfigured: boolean }> {
  const state = await getPinAlertsState();
  const nextItems = state.items.map((item) =>
    item.id === id
      ? { ...item, pinnedDone: done, pinnedDoneAt: done ? Date.now() : null }
      : item
  );
  await savePinAlertsState({
    alertEmail: state.alertEmail,
    emailAlertsEnabled: state.emailAlertsEnabled,
    items: nextItems,
    updatedAt: Date.now(),
  });
  return getPinAlertsState();
}

export async function updatePinAlertConfig(input: {
  alertEmail?: string;
  emailAlertsEnabled?: boolean;
}): Promise<PinAlertsState & { emailConfigured: boolean }> {
  const state = await getPinAlertsState();
  const nextEmail =
    typeof input.alertEmail === 'string' && /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(input.alertEmail.trim())
      ? input.alertEmail.trim()
      : state.alertEmail;
  const nextEnabled =
    typeof input.emailAlertsEnabled === 'boolean' ? input.emailAlertsEnabled : state.emailAlertsEnabled;
  await savePinAlertsState({
    alertEmail: nextEmail,
    emailAlertsEnabled: nextEnabled,
    items: state.items,
    updatedAt: Date.now(),
  });
  return getPinAlertsState();
}

export async function sendTestPinAlertEmail(): Promise<{
  ok: boolean;
  status: 'sent' | 'pending_email_config' | 'failed';
  error: string | null;
  to: string;
}> {
  const state = await getPinAlertsState();
  const result = await sendPinEmailViaResend({
    to: state.alertEmail,
    subject: 'MediaBulkArchiver — Live Pin Alert Test',
    text: `Live pinned-comment email alerts are connected for ${state.alertEmail}. When a scheduled TikTok post goes live, you will receive its direct link and ready-to-pin comment.`,
    html: `<div style="font-family:sans-serif;max-width:520px;color:#0f172a;"><h3>Pin Alert Test Successful</h3><p>Live TikTok pinned-comment alerts are configured for <strong>${escapeHtml(state.alertEmail)}</strong>.</p></div>`,
  });
  return {
    ok: result.status === 'sent',
    status: result.status,
    error: result.error,
    to: state.alertEmail,
  };
}
