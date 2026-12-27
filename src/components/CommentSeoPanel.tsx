import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  Lock,
  MessageSquare,
  PauseCircle,
  RefreshCw,
  Save,
  Send,
  ThumbsUp,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';

type ReviewStatus = 'pending_review' | 'approved' | 'held' | 'sent' | 'dismissed';

interface ReviewItem {
  id: string;
  channelId: string;
  channelName: string;
  postId: string | null;
  authorUsername: string;
  authorName: string;
  originalComment: string;
  publicUrl: string;
  publishedAt: string | null;
  intent: string;
  detectedCity: string | null;
  draftReply: string;
  editedByUser: boolean;
  reviewStatus: ReviewStatus;
  notes: string;
  updatedAt: number;
  sentAt: number | null;
  lastError: string | null;
}

interface ReviewStateMeta {
  autoReplyEnabled: boolean;
  trainingApproved: boolean;
  trainingNotes: string;
}

interface ReviewResponse {
  state: ReviewStateMeta;
  countsByChannel: Array<{ channelId: string; channelName: string; unrepliedCount: number; limit: number }>;
  cityDemand: Array<{ city: string; count: number }>;
  totalUnreplied: number;
  itemsList: ReviewItem[];
}

interface SeoSnapshot {
  updatedAt: number;
  keywords: Array<{ phrase: string; city: string | null; source: string; score: number; tagSuggestion: string }>;
  cityDemand: Array<{ city: string; count: number }>;
  accounts: Array<{
    handle: string;
    recommendedDurationSec: string;
    bestIntentRatio: string;
    topPod: string;
    unrepliedComments: number;
    notes: string;
  }>;
  sourceNote: string;
}

interface CommentSeoPanelProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

function formatIntentLabel(intent: string): string {
  switch (intent) {
    case 'hot_lead':
      return 'Hot Lead';
    case 'location_question':
      return 'City / Area';
    case 'screening_question':
      return 'Screening';
    case 'details_question':
      return 'Details';
    default:
      return 'General';
  }
}

function formatStatusLabel(status: ReviewStatus): string {
  switch (status) {
    case 'pending_review':
      return 'Pending Review';
    case 'approved':
      return 'Approved';
    case 'held':
      return 'Held';
    case 'sent':
      return 'Sent';
    case 'dismissed':
      return 'Dismissed';
  }
}

export function CommentSeoPanel({ onToast }: CommentSeoPanelProps) {
  const [openSection, setOpenSection] = useState<'comments' | 'seo'>('comments');
  const [reviewData, setReviewData] = useState<ReviewResponse | null>(null);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [channelFilter, setChannelFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<'all' | ReviewStatus>('pending_review');
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [notesDraft, setNotesDraft] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [seo, setSeo] = useState<SeoSnapshot | null>(null);
  const [syncingSeo, setSyncingSeo] = useState(false);

  const loadReviewQueue = useCallback(async () => {
    setLoadingInbox(true);
    try {
      const res = await fetch(
        `/api/v1/comments/review?channelId=${encodeURIComponent(channelFilter)}&limit=50`
      );
      if (!res.ok) throw new Error('Could not load comment review queue.');
      const data = (await res.json()) as ReviewResponse;
      setReviewData(data);
      setDraftReplies((prev) => {
        const next = { ...prev };
        for (const item of data.itemsList || []) {
          if (!(item.id in next)) next[item.id] = item.draftReply;
        }
        return next;
      });
      setNotesDraft((prev) => {
        const next = { ...prev };
        for (const item of data.itemsList || []) {
          if (!(item.id in next)) next[item.id] = item.notes || '';
        }
        return next;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load review queue.', 'error');
    } finally {
      setLoadingInbox(false);
    }
  }, [channelFilter, onToast]);

  const loadSeo = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/insights/seo');
      if (res.ok) {
        const data = (await res.json()) as { snapshot: SeoSnapshot | null };
        setSeo(data.snapshot);
      }
    } catch {
      // ignore initial empty load
    }
  }, []);

  useEffect(() => {
    void loadReviewQueue();
    void loadSeo();
  }, [loadReviewQueue, loadSeo]);

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = {
      all: 0,
      pending_review: 0,
      approved: 0,
      held: 0,
      sent: 0,
      dismissed: 0,
    };
    for (const item of reviewData?.itemsList || []) {
      counts.all += 1;
      counts[item.reviewStatus] = (counts[item.reviewStatus] || 0) + 1;
    }
    return counts;
  }, [reviewData]);

  const visibleItems = useMemo(() => {
    const list = reviewData?.itemsList || [];
    if (statusFilter === 'all') return list;
    return list.filter((i) => i.reviewStatus === statusFilter);
  }, [reviewData, statusFilter]);

  const patchLocalItem = (updated: ReviewItem) => {
    setReviewData((prev) =>
      prev
        ? {
            ...prev,
            itemsList: prev.itemsList.map((i) => (i.id === updated.id ? updated : i)),
          }
        : prev
    );
    setDraftReplies((prev) => ({ ...prev, [updated.id]: updated.draftReply }));
    setNotesDraft((prev) => ({ ...prev, [updated.id]: updated.notes || '' }));
  };

  const handleUpdateItem = async (
    item: ReviewItem,
    patch: { draftReply?: string; reviewStatus?: ReviewStatus; notes?: string },
    successMsg: string
  ) => {
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/comments/review/${encodeURIComponent(item.id)}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const data = (await res.json()) as { item?: ReviewItem; error?: string };
      if (!res.ok || !data.item) throw new Error(data.error || 'Could not save changes.');
      patchLocalItem(data.item);
      onToast(successMsg, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSendSingle = async (item: ReviewItem) => {
    const text = (draftReplies[item.id] ?? item.draftReply).trim();
    if (!text) return;
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/comments/review/${encodeURIComponent(item.id)}/send`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ textOverride: text }),
      });
      const data = (await res.json()) as { item?: ReviewItem; error?: string };
      if (!res.ok || !data.item) throw new Error(data.error || 'Reply failed.');
      patchLocalItem(data.item);
      onToast(`Sent single reply to @${item.authorUsername || 'viewer'} on TikTok.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send reply.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (item: ReviewItem) => {
    setBusyId(item.id);
    try {
      const res = await fetch(`/api/v1/comments/review/${encodeURIComponent(item.id)}/dismiss`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
      });
      const data = (await res.json()) as { item?: ReviewItem; error?: string };
      if (!res.ok || !data.item) throw new Error(data.error || 'Dismiss failed.');
      patchLocalItem(data.item);
      onToast('Comment dismissed in review queue and Buffer.', 'info');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Dismiss failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleSyncSeo = async () => {
    setSyncingSeo(true);
    try {
      const res = await fetch('/api/v1/insights/seo/sync', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({}),
      });
      const data = (await res.json()) as { snapshot?: SeoSnapshot; error?: string };
      if (!res.ok || !data.snapshot) throw new Error(data.error || 'SEO sync failed.');
      setSeo(data.snapshot);
      onToast(`Synced ${data.snapshot.keywords.length} live search keywords & comment demand.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not sync SEO insights.', 'error');
    } finally {
      setSyncingSeo(false);
    }
  };

  const handleCopy = async (id: string, text: string) => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(id);
      window.setTimeout(() => setCopiedId((cur) => (cur === id ? null : cur)), 1500);
    } catch {
      onToast('Copy failed.', 'error');
    }
  };

  const isLocked = !reviewData?.state?.trainingApproved || !reviewData?.state?.autoReplyEnabled;

  return (
    <div className="surface-card rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            onClick={() => setOpenSection('comments')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              openSection === 'comments'
                ? 'accent-btn'
                : 'border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <MessageSquare className="h-3.5 w-3.5" />
            <span>Per-Person Comment Review</span>
            {reviewData && reviewData.totalUnreplied > 0 && (
              <span className="font-mono text-[10px] opacity-90">({reviewData.totalUnreplied})</span>
            )}
          </button>
          <button
            type="button"
            onClick={() => setOpenSection('seo')}
            className={`inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-xs font-semibold transition ${
              openSection === 'seo'
                ? 'accent-btn'
                : 'border border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            <TrendingUp className="h-3.5 w-3.5" />
            <span>SEO Keywords &amp; Demand</span>
          </button>
        </div>

        {openSection === 'comments' ? (
          <div className="flex flex-wrap items-center gap-2">
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All TikTok Channels</option>
              {(reviewData?.countsByChannel || []).map((ch) => (
                <option key={ch.channelId} value={ch.channelId}>
                  @{ch.channelName} ({ch.unrepliedCount})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loadingInbox}
              onClick={() => void loadReviewQueue()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingInbox ? 'animate-spin' : ''}`} />
              <span>Sync Inbox</span>
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={syncingSeo}
            onClick={() => void handleSyncSeo()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
          >
            <RefreshCw className={`h-3.5 w-3.5 ${syncingSeo ? 'animate-spin' : ''}`} />
            <span>{syncingSeo ? 'Syncing…' : 'Sync Live Keywords'}</span>
          </button>
        )}
      </div>

      {openSection === 'comments' ? (
        <div className="space-y-3">
          {/* Hard Safety Lock Strip */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-amber-500/35 bg-amber-500/10 px-3 py-2 text-[11px]">
            <div className="flex items-center gap-2 text-amber-800 dark:text-amber-200 font-semibold">
              <Lock className="h-3.5 w-3.5 shrink-0" />
              <span>
                {isLocked
                  ? 'Auto-Reply LOCKED OFF — Training Required before any automatic reply goes live.'
                  : 'Auto-Reply Active (approved comments only, 8 AM–10 PM US Central).'}
              </span>
            </div>
            {reviewData && reviewData.cityDemand.length > 0 && (
              <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                Top asked: {reviewData.cityDemand.slice(0, 4).map((d) => `${d.city} (${d.count})`).join(' · ')}
              </span>
            )}
          </div>

          {/* Review Status Tabs */}
          <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
            {(
              [
                ['pending_review', 'Pending'],
                ['approved', 'Approved'],
                ['held', 'Held'],
                ['sent', 'Sent'],
                ['dismissed', 'Dismissed'],
                ['all', 'All'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`rounded-md border px-2.5 py-1 font-medium transition ${
                  statusFilter === key
                    ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                {label} <span className="font-mono opacity-80">({statusCounts[key] || 0})</span>
              </button>
            ))}
          </div>

          {loadingInbox && !reviewData ? (
            <div className="flex items-center gap-2 p-3 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Loading per-person comment review queue from Buffer…</span>
            </div>
          ) : visibleItems.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <span>No comments in &ldquo;{statusFilter === 'all' ? 'All' : formatStatusLabel(statusFilter)}&rdquo;.</span>
            </div>
          ) : (
            <div className="max-h-[480px] overflow-y-auto space-y-2.5 pr-1">
              {visibleItems.map((item) => {
                const draft = draftReplies[item.id] ?? item.draftReply;
                const notes = notesDraft[item.id] ?? item.notes ?? '';
                const isBusy = busyId === item.id;
                const dirty = draft.trim() !== item.draftReply.trim() || notes !== (item.notes || '');

                return (
                  <div
                    key={item.id}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-[var(--text-primary)]">
                          @{item.authorUsername || item.authorName}
                        </span>
                        <span className="font-mono text-[10px] text-[var(--text-muted)]">
                          on @{item.channelName}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                          {formatIntentLabel(item.intent)}
                        </span>
                        {item.detectedCity && (
                          <span className="font-mono text-[10px] text-emerald-600 dark:text-emerald-400">
                            {item.detectedCity}
                          </span>
                        )}
                        <span className="rounded bg-[var(--bg-surface)] px-1.5 py-0.5 font-mono text-[10px] text-[var(--text-secondary)]">
                          {formatStatusLabel(item.reviewStatus)}
                        </span>
                        {item.editedByUser && (
                          <span className="font-mono text-[10px] text-sky-600 dark:text-sky-400">
                            Edited
                          </span>
                        )}
                      </div>
                      {item.publicUrl && (
                        <a
                          href={item.publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                        >
                          <span>Open TikTok</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    <p className="text-[var(--text-primary)] leading-snug">
                      &ldquo;{item.originalComment}&rdquo;
                    </p>

                    <textarea
                      rows={2}
                      disabled={item.reviewStatus === 'sent'}
                      value={draft}
                      onChange={(e) =>
                        setDraftReplies((prev) => ({ ...prev, [item.id]: e.target.value }))
                      }
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] resize-y disabled:opacity-70"
                    />

                    <div className="flex flex-wrap items-center gap-2">
                      <input
                        type="text"
                        disabled={item.reviewStatus === 'sent'}
                        value={notes}
                        onChange={(e) =>
                          setNotesDraft((prev) => ({ ...prev, [item.id]: e.target.value }))
                        }
                        placeholder="Training note / reminder (optional)…"
                        className="flex-1 min-w-[180px] rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] text-[var(--text-primary)] placeholder:text-[var(--text-muted)] disabled:opacity-60"
                      />

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => void handleCopy(item.id, draft)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          title="Copy reply"
                        >
                          {copiedId === item.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>

                        {item.reviewStatus !== 'sent' && (
                          <>
                            <button
                              type="button"
                              disabled={isBusy || !draft.trim()}
                              onClick={() =>
                                void handleUpdateItem(
                                  item,
                                  { draftReply: draft, notes },
                                  `Saved edited draft for @${item.authorUsername || 'viewer'}.`
                                )
                              }
                              className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50 ${
                                dirty
                                  ? 'border-[var(--accent)] bg-[var(--accent)]/10 text-[var(--accent)]'
                                  : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                              }`}
                            >
                              <Save className="h-3 w-3" />
                              <span>Save Draft</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || !draft.trim()}
                              onClick={() =>
                                void handleUpdateItem(
                                  item,
                                  { draftReply: draft, notes, reviewStatus: 'approved' },
                                  `Approved draft for @${item.authorUsername || 'viewer'} (stays queued while auto-reply is locked).`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1 text-[11px] font-semibold text-emerald-700 dark:text-emerald-300 disabled:opacity-50"
                            >
                              <ThumbsUp className="h-3 w-3" />
                              <span>Approve</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() =>
                                void handleUpdateItem(
                                  item,
                                  { reviewStatus: 'held', notes },
                                  `Placed @${item.authorUsername || 'viewer'} on hold.`
                                )
                              }
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-500/40 bg-amber-500/10 px-2.5 py-1 text-[11px] font-semibold text-amber-700 dark:text-amber-300 disabled:opacity-50"
                            >
                              <PauseCircle className="h-3 w-3" />
                              <span>Hold</span>
                            </button>
                            <button
                              type="button"
                              disabled={isBusy}
                              onClick={() => void handleDismiss(item)}
                              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:text-red-500 disabled:opacity-50"
                              title="Dismiss without replying"
                            >
                              <X className="h-3.5 w-3.5" />
                            </button>
                            <button
                              type="button"
                              disabled={isBusy || !draft.trim()}
                              onClick={() => void handleSendSingle(item)}
                              className="accent-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1 text-[11px] font-semibold disabled:opacity-50"
                              title="Send ONLY this single reply right now"
                            >
                              {isBusy ? (
                                <Loader2 className="h-3 w-3 animate-spin" />
                              ) : (
                                <Send className="h-3 w-3" />
                              )}
                              <span>Send Now</span>
                            </button>
                          </>
                        )}
                      </div>
                    </div>

                    {item.lastError && (
                      <p className="text-[10px] text-red-600 dark:text-red-400">Error: {item.lastError}</p>
                    )}
                    {item.sentAt && (
                      <p className="text-[10px] text-emerald-600 dark:text-emerald-400">
                        Sent {new Date(item.sentAt).toLocaleString()}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <div className="space-y-3 text-xs">
          {!seo ? (
            <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-[var(--text-secondary)]">
              Click <strong>Sync Live Keywords</strong> to pull real comment demand from Buffer plus live search autocomplete phrases.
            </p>
          ) : (
            <>
              <div className="grid gap-2 sm:grid-cols-3">
                {seo.accounts.map((acc) => (
                  <div
                    key={acc.handle}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 space-y-1"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-semibold text-[var(--text-primary)]">{acc.handle}</span>
                      <span className="font-mono text-[10px] text-[var(--accent)]">
                        {acc.recommendedDurationSec}
                      </span>
                    </div>
                    <p className="text-[10px] text-[var(--text-secondary)]">
                      {acc.bestIntentRatio} · Pod: {acc.topPod} · Unreplied: {acc.unrepliedComments}
                    </p>
                    <p className="text-[10px] text-[var(--text-muted)] leading-snug">{acc.notes}</p>
                  </div>
                ))}
              </div>

              <div className="max-h-60 overflow-y-auto grid gap-1.5 sm:grid-cols-2 lg:grid-cols-3">
                {seo.keywords.slice(0, 18).map((kw) => (
                  <div
                    key={`${kw.source}:${kw.phrase}`}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5"
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--text-primary)]">{kw.phrase}</p>
                      <p className="truncate font-mono text-[10px] text-[var(--text-muted)]">
                        {kw.tagSuggestion} · {kw.source === 'comment_demand' ? 'comment demand' : 'search'}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--accent)]">
                      {kw.score}
                    </span>
                  </div>
                ))}
              </div>
              <p className="text-[10px] text-[var(--text-muted)]">
                {seo.sourceNote} Updated {new Date(seo.updatedAt).toLocaleString()}.
              </p>
            </>
          )}
        </div>
      )}
    </div>
  );
}
