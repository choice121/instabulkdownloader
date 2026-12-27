import {
  Check,
  CheckCircle2,
  Copy,
  ExternalLink,
  Loader2,
  MessageSquare,
  RefreshCw,
  Send,
  TrendingUp,
  X,
} from 'lucide-react';
import { useCallback, useEffect, useState } from 'react';

interface CommentItem {
  id: string;
  channelId: string;
  channelName: string;
  text: string;
  status: string;
  authorUsername: string;
  authorName: string;
  publicUrl: string;
  publishedAt: string | null;
  intent: string;
  detectedCity: string | null;
  contactUrl: string;
  suggestedReply: string;
}

interface CommentInbox {
  configured: boolean;
  supportsDirectReply: boolean;
  supportsPinning: boolean;
  countsByChannel: Array<{ channelId: string; channelName: string; unrepliedCount: number; limit: number }>;
  totalUnreplied: number;
  comments: CommentItem[];
  cityDemand: Array<{ city: string; count: number }>;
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

export function CommentSeoPanel({ onToast }: CommentSeoPanelProps) {
  const [openSection, setOpenSection] = useState<'comments' | 'seo'>('comments');
  const [inbox, setInbox] = useState<CommentInbox | null>(null);
  const [loadingInbox, setLoadingInbox] = useState(false);
  const [channelFilter, setChannelFilter] = useState('all');
  const [draftReplies, setDraftReplies] = useState<Record<string, string>>({});
  const [busyId, setBusyId] = useState<string | null>(null);
  const [copiedId, setCopiedId] = useState<string | null>(null);

  const [seo, setSeo] = useState<SeoSnapshot | null>(null);
  const [syncingSeo, setSyncingSeo] = useState(false);

  const loadComments = useCallback(async () => {
    setLoadingInbox(true);
    try {
      const res = await fetch(
        `/api/v1/buffer/comments?status=unreplied&channelId=${encodeURIComponent(channelFilter)}&limit=25`
      );
      if (!res.ok) throw new Error('Could not fetch Buffer comments.');
      const data = (await res.json()) as CommentInbox;
      setInbox(data);
      setDraftReplies((prev) => {
        const next = { ...prev };
        for (const c of data.comments || []) {
          if (!next[c.id]) next[c.id] = c.suggestedReply;
        }
        return next;
      });
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to load comments.', 'error');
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
    void loadComments();
    void loadSeo();
  }, [loadComments, loadSeo]);

  const handleReply = async (comment: CommentItem) => {
    const text = (draftReplies[comment.id] || comment.suggestedReply || '').trim();
    if (!text) return;
    setBusyId(comment.id);
    try {
      const res = await fetch('/api/v1/buffer/comments/reply', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engagementId: comment.id, text }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Reply failed.');
      onToast(`Replied directly to @${comment.authorUsername || 'viewer'} on TikTok.`, 'success');
      setInbox((prev) =>
        prev
          ? {
              ...prev,
              totalUnreplied: Math.max(0, prev.totalUnreplied - 1),
              comments: prev.comments.filter((c) => c.id !== comment.id),
            }
          : prev
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Could not send reply.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDismiss = async (comment: CommentItem) => {
    setBusyId(comment.id);
    try {
      const res = await fetch('/api/v1/buffer/comments/dismiss', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ engagementId: comment.id, dismiss: true }),
      });
      const data = (await res.json()) as { ok?: boolean; error?: string };
      if (!res.ok) throw new Error(data.error || 'Dismiss failed.');
      setInbox((prev) =>
        prev
          ? {
              ...prev,
              totalUnreplied: Math.max(0, prev.totalUnreplied - 1),
              comments: prev.comments.filter((c) => c.id !== comment.id),
            }
          : prev
      );
      onToast('Comment marked handled in Buffer.', 'info');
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

  return (
    <div className="surface-card rounded-xl p-4 space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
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
            <span>Buffer Comment Hub</span>
            {inbox && inbox.totalUnreplied > 0 && (
              <span className="font-mono text-[10px] opacity-90">({inbox.totalUnreplied})</span>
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
          <div className="flex items-center gap-2">
            <select
              value={channelFilter}
              onChange={(e) => setChannelFilter(e.target.value)}
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="all">All TikTok Channels</option>
              {(inbox?.countsByChannel || []).map((ch) => (
                <option key={ch.channelId} value={ch.channelId}>
                  @{ch.channelName} ({ch.unrepliedCount})
                </option>
              ))}
            </select>
            <button
              type="button"
              disabled={loadingInbox}
              onClick={() => void loadComments()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingInbox ? 'animate-spin' : ''}`} />
              <span>Refresh</span>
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
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[var(--text-muted)]">
            <span>
              Official Buffer API replies post directly to TikTok (zero bot risk). Pinning top comments stays 1-tap manual because TikTok&apos;s API doesn&apos;t expose pinning.
            </span>
            {inbox && inbox.cityDemand.length > 0 && (
              <span className="font-mono text-[10px] text-[var(--text-secondary)]">
                Top asked: {inbox.cityDemand.slice(0, 4).map((d) => `${d.city} (${d.count})`).join(' · ')}
              </span>
            )}
          </div>

          {!inbox?.configured ? (
            <p className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              Connect Buffer in Settings to pull TikTok comments and send direct replies.
            </p>
          ) : loadingInbox && inbox.comments.length === 0 ? (
            <div className="flex items-center gap-2 p-3 text-xs text-[var(--text-secondary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin" />
              <span>Loading unreplied TikTok comments from Buffer…</span>
            </div>
          ) : inbox.comments.length === 0 ? (
            <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs text-[var(--text-secondary)]">
              <CheckCircle2 className="h-4 w-4 text-emerald-500" />
              <span>Inbox clear — zero unreplied comments in this filter.</span>
            </div>
          ) : (
            <div className="max-h-[420px] overflow-y-auto space-y-2 pr-1">
              {inbox.comments.map((c) => {
                const draft = draftReplies[c.id] ?? c.suggestedReply;
                const isBusy = busyId === c.id;
                return (
                  <div
                    key={c.id}
                    className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2 text-xs"
                  >
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2 min-w-0">
                        <span className="font-semibold text-[var(--text-primary)]">
                          @{c.authorUsername || c.authorName}
                        </span>
                        <span className="text-[10px] font-mono text-[var(--text-muted)]">
                          on @{c.channelName}
                        </span>
                        <span className="text-[10px] font-semibold uppercase tracking-wide text-[var(--accent)]">
                          {formatIntentLabel(c.intent)}
                        </span>
                        {c.detectedCity && (
                          <span className="text-[10px] font-mono text-emerald-600 dark:text-emerald-400">
                            {c.detectedCity}
                          </span>
                        )}
                      </div>
                      {c.publicUrl && (
                        <a
                          href={c.publicUrl}
                          target="_blank"
                          rel="noopener noreferrer"
                          className="inline-flex items-center gap-1 text-[10px] font-medium text-[var(--text-secondary)] hover:text-[var(--accent)]"
                        >
                          <span>Open TikTok</span>
                          <ExternalLink className="h-3 w-3" />
                        </a>
                      )}
                    </div>

                    <p className="text-[var(--text-primary)] leading-snug">&ldquo;{c.text}&rdquo;</p>

                    <div className="flex flex-col gap-2 sm:flex-row sm:items-end">
                      <textarea
                        rows={2}
                        value={draft}
                        onChange={(e) =>
                          setDraftReplies((prev) => ({ ...prev, [c.id]: e.target.value }))
                        }
                        className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] resize-y"
                      />
                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          onClick={() => void handleCopy(c.id, draft)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                          title="Copy reply text"
                        >
                          {copiedId === c.id ? (
                            <Check className="h-3.5 w-3.5 text-emerald-500" />
                          ) : (
                            <Copy className="h-3.5 w-3.5" />
                          )}
                        </button>
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDismiss(c)}
                          className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:text-amber-500 disabled:opacity-50"
                          title="Dismiss without replying"
                        >
                          <X className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          disabled={isBusy || !draft.trim()}
                          onClick={() => void handleReply(c)}
                          className="accent-btn inline-flex items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                        >
                          {isBusy ? (
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          ) : (
                            <Send className="h-3.5 w-3.5" />
                          )}
                          <span>Reply</span>
                        </button>
                      </div>
                    </div>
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
