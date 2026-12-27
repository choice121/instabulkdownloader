import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  Mail,
  Pin,
  Play,
  RefreshCw,
  ShieldAlert,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

interface PinAlertItem {
  id: string;
  assetId: string;
  bufferPostId: string;
  channelName: string;
  cityLabel: string;
  liveUrl: string;
  pinnedComment: string;
  publishedAt: number;
  pinnedDone: boolean;
  emailStatus: 'sent' | 'pending_email_config' | 'failed' | 'disabled';
  emailError: string | null;
}

interface PinAlertsState {
  alertEmail: string;
  emailAlertsEnabled: boolean;
  emailConfigured: boolean;
  items: PinAlertItem[];
}

interface CommentAutomationState {
  autoReplyEnabled: boolean;
  trainingApproved: boolean;
  trainingNotes: string;
  maxRepliesPerHourPerAccount: number;
  auditLog: Array<{
    at: number;
    engagementId: string;
    channelName: string;
    authorUsername: string;
    replyText: string;
    mode: 'manual_single' | 'auto_worker';
  }>;
}

interface AutoRefillConfig {
  autoRefillEnabled: boolean;
  sourceHandle: string;
  minQueuePerChannel: number;
  targetMaxDailyPosts: number;
  lastRunAt: number | null;
  lastStatus: string;
}

interface AutomationControlPanelProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

export function AutomationControlPanel({ onToast }: AutomationControlPanelProps) {
  const [commentAuto, setCommentAuto] = useState<CommentAutomationState | null>(null);
  const [pinAlerts, setPinAlerts] = useState<PinAlertsState | null>(null);
  const [refill, setRefill] = useState<AutoRefillConfig | null>(null);
  const [emailInput, setEmailInput] = useState('');
  const [loading, setLoading] = useState(true);
  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const loadAll = useCallback(async () => {
    setLoading(true);
    try {
      const [revRes, pinRes, refRes] = await Promise.all([
        fetch('/api/v1/comments/review?limit=1'),
        fetch('/api/v1/pins/alerts'),
        fetch('/api/v1/automation/refill'),
      ]);
      if (revRes.ok) {
        const revData = (await revRes.json()) as { state?: CommentAutomationState };
        if (revData.state) setCommentAuto(revData.state);
      }
      if (pinRes.ok) {
        const pData = (await pinRes.json()) as PinAlertsState;
        setPinAlerts(pData);
        setEmailInput(pData.alertEmail || '');
      }
      if (refRes.ok) {
        const rData = (await refRes.json()) as { config?: AutoRefillConfig };
        if (rData.config) setRefill(rData.config);
      }
    } catch {
      onToast('Could not load automation controls.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const updateCommentAuto = async (patch: Partial<CommentAutomationState>) => {
    setBusyAction('comment_auto');
    try {
      const res = await fetch('/api/v1/comments/automation', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { state?: CommentAutomationState; error?: string };
      if (!res.ok || !data.state) throw new Error(data.error || 'Update rejected.');
      setCommentAuto(data.state);
      onToast('Saved comment automation safety settings.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Blocked by safety lock.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const savePinEmailConfig = async (nextEnabled?: boolean) => {
    setBusyAction('pin_email');
    try {
      const res = await fetch('/api/v1/pins/alerts/config', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          alertEmail: emailInput.trim(),
          emailAlertsEnabled: nextEnabled ?? pinAlerts?.emailAlertsEnabled ?? true,
        }),
      });
      const data = (await res.json()) as PinAlertsState & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save email alert settings.');
      setPinAlerts(data);
      onToast(`Saved live pin alert email (${data.alertEmail}).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to save email settings.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleTestEmail = async () => {
    setBusyAction('test_email');
    try {
      const res = await fetch('/api/v1/pins/alerts/test', { method: 'POST' });
      const data = (await res.json()) as { ok?: boolean; error?: string; to?: string };
      if (!res.ok || !data.ok) {
        throw new Error(data.error || 'Email delivery requires server RESEND_API_KEY configuration.');
      }
      onToast(`Test pin alert email sent to ${data.to}.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Test email failed.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const handleMarkPinned = async (id: string, done: boolean) => {
    setBusyAction(`pin:${id}`);
    try {
      const res = await fetch(`/api/v1/pins/alerts/${encodeURIComponent(id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ done }),
      });
      const data = (await res.json()) as PinAlertsState;
      if (res.ok) {
        setPinAlerts(data);
        onToast(done ? 'Marked comment as pinned.' : 'Re-opened pin reminder.', 'info');
      }
    } finally {
      setBusyAction(null);
    }
  };

  const saveRefill = async (patch: Partial<AutoRefillConfig>) => {
    setBusyAction('refill');
    try {
      const res = await fetch('/api/v1/automation/refill', {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { config?: AutoRefillConfig; error?: string };
      if (!res.ok || !data.config) throw new Error(data.error || 'Failed to save refill settings.');
      setRefill(data.config);
      onToast('Saved queue auto-refill settings.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Refill update failed.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const runRefillNow = async () => {
    setBusyAction('refill_run');
    try {
      const res = await fetch('/api/v1/automation/refill/run', { method: 'POST' });
      const data = (await res.json()) as { message?: string; config?: AutoRefillConfig; error?: string };
      if (!res.ok) throw new Error(data.error || 'Refill check failed.');
      if (data.config) setRefill(data.config);
      onToast(data.message || 'Refill check completed.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Refill run failed.', 'error');
    } finally {
      setBusyAction(null);
    }
  };

  const copyText = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      onToast('Copy failed.', 'error');
    }
  };

  if (loading && !commentAuto && !pinAlerts && !refill) {
    return (
      <div className="surface-card rounded-xl p-4 flex items-center gap-2 text-xs text-[var(--text-secondary)]">
        <Loader2 className="h-4 w-4 animate-spin" />
        <span>Loading Automation Control Panel…</span>
      </div>
    );
  }

  const pendingPins = (pinAlerts?.items || []).filter((i) => !i.pinnedDone);

  return (
    <div className="surface-card rounded-xl p-4 space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Lock className="h-4 w-4 text-amber-500" />
          <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">
            Automation Control Panel
          </h3>
        </div>
        <button
          type="button"
          onClick={() => void loadAll()}
          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
        >
          <RefreshCw className="h-3 w-3" />
          <span>Refresh</span>
        </button>
      </div>

      {/* Prominent Safety Lock Banner */}
      <div className="rounded-lg border border-amber-500/40 bg-amber-500/10 p-3 flex items-start gap-2.5 text-xs">
        <ShieldAlert className="h-4 w-4 shrink-0 text-amber-600 dark:text-amber-400 mt-0.5" />
        <div className="space-y-0.5">
          <p className="font-semibold text-amber-900 dark:text-amber-200">
            Safety Lock Active: Automatic Commenting Stays OFF Until Training Sign-Off
          </p>
          <p className="text-[11px] text-amber-800/90 dark:text-amber-300/90">
            Review, edit, and approve replies per person first in the Comment Review Queue above. Even after sign-off, the worker only sends explicitly Approved items at 6/hr/account max during 8 AM–10 PM US Central.
          </p>
        </div>
      </div>

      <div className="grid gap-3 lg:grid-cols-3 text-xs">
        {/* Column 1: Safe Auto-Reply Worker */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--text-primary)]">Auto-Reply Worker</span>
            <span
              className={`font-mono text-[10px] font-semibold ${
                commentAuto?.autoReplyEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {commentAuto?.autoReplyEnabled ? 'ACTIVE' : 'LOCKED OFF'}
            </span>
          </div>

          <label className="flex items-start gap-2 text-[11px] text-[var(--text-secondary)] cursor-pointer">
            <input
              type="checkbox"
              checked={Boolean(commentAuto?.trainingApproved)}
              disabled={busyAction === 'comment_auto'}
              onChange={(e) =>
                void updateCommentAuto({
                  trainingApproved: e.target.checked,
                  ...(!e.target.checked ? { autoReplyEnabled: false } : {}),
                })
              }
              className="mt-0.5 accent-[var(--accent)]"
            />
            <span>Training discussed &amp; approved by owner</span>
          </label>

          <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>Enable Auto-Reply (approved only)</span>
            <input
              type="checkbox"
              checked={Boolean(commentAuto?.autoReplyEnabled)}
              disabled={busyAction === 'comment_auto' || !commentAuto?.trainingApproved}
              onChange={(e) => void updateCommentAuto({ autoReplyEnabled: e.target.checked })}
              className="accent-[var(--accent)] disabled:opacity-40"
            />
          </label>

          <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>Cap per hour / account</span>
            <select
              value={commentAuto?.maxRepliesPerHourPerAccount ?? 6}
              disabled={busyAction === 'comment_auto'}
              onChange={(e) =>
                void updateCommentAuto({ maxRepliesPerHourPerAccount: Number(e.target.value) })
              }
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[11px] text-[var(--text-primary)]"
            >
              {[2, 4, 6, 8, 10, 12].map((n) => (
                <option key={n} value={n}>
                  {n}/hr
                </option>
              ))}
            </select>
          </label>

          {commentAuto && commentAuto.auditLog.length > 0 && (
            <div className="pt-1 border-t border-[var(--border-hairline)] space-y-1">
              <p className="text-[10px] font-semibold text-[var(--text-muted)]">Recent sent replies</p>
              {commentAuto.auditLog.slice(0, 2).map((log) => (
                <p key={`${log.at}:${log.engagementId}`} className="truncate text-[10px] text-[var(--text-secondary)]">
                  @{log.authorUsername || 'viewer'} ({log.mode === 'manual_single' ? 'manual' : 'auto'})
                </p>
              ))}
            </div>
          )}
        </div>

        {/* Column 2: Live Pin Email Alerts */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Mail className="h-3.5 w-3.5 accent-text" />
              <span>Live Pin Email Alerts</span>
            </span>
            <span className="font-mono text-[10px] text-[var(--text-muted)]">
              {pinAlerts?.emailConfigured ? 'Email Live' : 'Env Required'}
            </span>
          </div>

          <div className="flex items-center gap-1.5">
            <input
              type="email"
              value={emailInput}
              onChange={(e) => setEmailInput(e.target.value)}
              placeholder="alert@email.com"
              className="flex-1 min-w-0 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)]"
            />
            <button
              type="button"
              disabled={busyAction === 'pin_email'}
              onClick={() => void savePinEmailConfig()}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
            >
              Save
            </button>
          </div>

          <div className="flex items-center justify-between gap-2 text-[11px]">
            <label className="inline-flex items-center gap-1.5 text-[var(--text-secondary)] cursor-pointer">
              <input
                type="checkbox"
                checked={Boolean(pinAlerts?.emailAlertsEnabled)}
                onChange={(e) => void savePinEmailConfig(e.target.checked)}
                className="accent-[var(--accent)]"
              />
              <span>Send when post goes live</span>
            </label>
            <button
              type="button"
              disabled={busyAction === 'test_email'}
              onClick={() => void handleTestEmail()}
              className="text-[11px] font-semibold text-[var(--accent)] hover:underline disabled:opacity-50"
            >
              {busyAction === 'test_email' ? 'Sending…' : 'Send Test'}
            </button>
          </div>

          {!pinAlerts?.emailConfigured && (
            <p className="text-[10px] text-[var(--text-muted)] leading-snug">
              Set <span className="font-mono">RESEND_API_KEY</span> on the server to deliver inbox alerts to{' '}
              <span className="font-medium text-[var(--text-primary)]">{pinAlerts?.alertEmail}</span>.
            </p>
          )}
        </div>

        {/* Column 3: Auto-Refill Monitor */}
        <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2.5">
          <div className="flex items-center justify-between">
            <span className="font-semibold text-[var(--text-primary)]">Queue Auto-Refill</span>
            <span
              className={`font-mono text-[10px] font-semibold ${
                refill?.autoRefillEnabled ? 'text-emerald-600 dark:text-emerald-400' : 'text-[var(--text-muted)]'
              }`}
            >
              {refill?.autoRefillEnabled ? 'ENABLED' : 'PAUSED'}
            </span>
          </div>

          <label className="flex items-center justify-between gap-2 text-[11px] text-[var(--text-secondary)]">
            <span>Auto-refill when low</span>
            <input
              type="checkbox"
              checked={Boolean(refill?.autoRefillEnabled)}
              disabled={busyAction === 'refill'}
              onChange={(e) => void saveRefill({ autoRefillEnabled: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          <div className="grid grid-cols-2 gap-2 text-[11px]">
            <label className="space-y-0.5">
              <span className="text-[10px] text-[var(--text-muted)]">Min / channel</span>
              <input
                type="number"
                min={1}
                max={10}
                value={refill?.minQueuePerChannel ?? 4}
                onChange={(e) => void saveRefill({ minQueuePerChannel: Number(e.target.value) })}
                className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[var(--text-primary)]"
              />
            </label>
            <label className="space-y-0.5">
              <span className="text-[10px] text-[var(--text-muted)]">Posts / day</span>
              <input
                type="number"
                min={1}
                max={5}
                value={refill?.targetMaxDailyPosts ?? 3}
                onChange={(e) => void saveRefill({ targetMaxDailyPosts: Number(e.target.value) })}
                className="w-full rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 font-mono text-[var(--text-primary)]"
              />
            </label>
          </div>

          <button
            type="button"
            disabled={busyAction === 'refill_run'}
            onClick={() => void runRefillNow()}
            className="w-full inline-flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            {busyAction === 'refill_run' ? (
              <Loader2 className="h-3 w-3 animate-spin" />
            ) : (
              <Play className="h-3 w-3" />
            )}
            <span>Run Refill Check Now</span>
          </button>
          {refill?.lastStatus && (
            <p className="text-[10px] text-[var(--text-muted)] line-clamp-2">{refill.lastStatus}</p>
          )}
        </div>
      </div>

      {/* Pending Live Pins Queue */}
      <div className="space-y-2">
        <div className="flex items-center justify-between text-xs">
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Pin className="h-3.5 w-3.5 accent-text" />
            <span>Pending Live Pins ({pendingPins.length})</span>
          </span>
          <span className="text-[10px] text-[var(--text-muted)]">
            Posts appear here automatically when Buffer confirms publish
          </span>
        </div>

        {pendingPins.length === 0 ? (
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-[11px] text-[var(--text-secondary)]">
            <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
            <span>No unpinned live posts waiting right now.</span>
          </div>
        ) : (
          <div className="space-y-2 max-h-56 overflow-y-auto pr-1">
            {pendingPins.map((pin) => (
              <div
                key={pin.id}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-[11px] space-y-1.5"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)]">
                    @{pin.channelName} · {pin.cityLabel}
                  </span>
                  <div className="flex items-center gap-2">
                    {pin.liveUrl && (
                      <a
                        href={pin.liveUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--accent)] hover:underline"
                      >
                        <span>Open TikTok</span>
                        <ExternalLink className="h-3 w-3" />
                      </a>
                    )}
                    <button
                      type="button"
                      onClick={() => void copyText(pin.id, pin.pinnedComment)}
                      className="inline-flex items-center gap-1 rounded border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-0.5 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      {copiedId === pin.id ? (
                        <Check className="h-3 w-3 text-emerald-500" />
                      ) : (
                        <Copy className="h-3 w-3" />
                      )}
                      <span>Copy Pin</span>
                    </button>
                    <button
                      type="button"
                      disabled={busyAction === `pin:${pin.id}`}
                      onClick={() => void handleMarkPinned(pin.id, true)}
                      className="rounded border border-emerald-500/40 bg-emerald-500/10 px-2 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300"
                    >
                      Mark Pinned
                    </button>
                  </div>
                </div>
                <p className="text-[var(--text-secondary)] leading-snug">{pin.pinnedComment}</p>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
