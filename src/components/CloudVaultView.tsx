import {
  ArrowUpDown,
  Calendar,
  Check,
  CheckCircle2,
  Cloud,
  Copy,
  Download,
  ExternalLink,
  Loader2,
  MessageSquare,
  Play,
  RefreshCw,
  Search,
  Send,
  Share2,
  ShieldCheck,
  SlidersHorizontal,
  Trash2,
  X,
  Zap,
} from 'lucide-react';
import { useCallback, useEffect, useMemo, useState } from 'react';
import { proxyMediaUrl } from '../lib/format';
import { CommentSeoPanel } from './CommentSeoPanel';
import { AutomationControlPanel } from './AutomationControlPanel';
import { PostStudioModal } from './PostStudioModal';
import type {
  BufferStatus,
  CityMarketPreset,
  CloudAssetStatus,
  CloudAutopilotJobStatus,
  CloudVaultAsset,
  CloudVaultJobStatus,
  CloudVaultStatus,
  PropertyIntentMode,
  TikTokDraftsStatus,
} from '../types/instagram';

interface CloudVaultViewProps {
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
  onVaultJobUpdate?: (jobs: CloudVaultJobStatus[]) => void;
}

function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 MB';
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(0)} KB`;
  if (bytes < 1024 * 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  return `${(bytes / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

function formatShortDate(ms: number | null): string {
  if (!ms) return '';
  return new Date(ms).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

function formatScheduleSlot(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function CloudVaultView({ onToast, onVaultJobUpdate }: CloudVaultViewProps) {
  const [statusInfo, setStatusInfo] = useState<CloudVaultStatus | null>(null);
  const [assets, setAssets] = useState<CloudVaultAsset[]>([]);
  const [jobs, setJobs] = useState<CloudVaultJobStatus[]>([]);
  const [autopilotJobs, setAutopilotJobs] = useState<CloudAutopilotJobStatus[]>([]);
  const [loading, setLoading] = useState(true);
  const [statusFilter, setStatusFilter] = useState<'all' | CloudAssetStatus>('ready');
  const [sortOrder, setSortOrder] = useState<'oldest_source' | 'newest_source' | 'newest_archived'>('oldest_source');
  const [search, setSearch] = useState('');
  const [busyId, setBusyId] = useState<string | null>(null);
  const [preparedFiles, setPreparedFiles] = useState<Record<string, File>>({});
  const [preparingId, setPreparingId] = useState<string | null>(null);
  const [previewAsset, setPreviewAsset] = useState<CloudVaultAsset | null>(null);
  const [studioAsset, setStudioAsset] = useState<CloudVaultAsset | null>(null);
  const [cleaningUp, setCleaningUp] = useState(false);
  const [ttStatus, setTtStatus] = useState<TikTokDraftsStatus | null>(null);
  const [bufferStatus, setBufferStatus] = useState<BufferStatus | null>(null);
  const [markets, setMarkets] = useState<CityMarketPreset[]>([]);
  const [accountFilter, setAccountFilter] = useState<string>('all');
  const [sendingDraftId, setSendingDraftId] = useState<string | null>(null);
  const [checkingStatusId, setCheckingStatusId] = useState<string | null>(null);

  // Batch Autopilot Scheduler controls
  const [autoBatchSize, setAutoBatchSize] = useState<number>(9);
  const [autoMaxDaily, setAutoMaxDaily] = useState<number>(3);
  const [autoJitter, setAutoJitter] = useState<boolean>(true);
  const [autoChannel, setAutoChannel] = useState<'buffer' | 'tiktok_inbox'>('buffer');
  const [autoOrder, setAutoOrder] = useState<'oldest_source' | 'newest_source'>('oldest_source');
  const [autoIntentMode, setAutoIntentMode] = useState<PropertyIntentMode>('auto_3_plus_2');
  const [autoAudioMode, setAutoAudioMode] = useState<'library_music' | 'unique_remix' | 'mute' | 'original'>('library_music');
  const [autoMirror, setAutoMirror] = useState<boolean>(false);
  const [autoOkcWeighted, setAutoOkcWeighted] = useState<boolean>(false);
  const [startingAutopilot, setStartingAutopilot] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [sRes, aRes, jRes, apRes, ttRes, bufRes, mktRes] = await Promise.all([
        fetch('/api/v1/vault/status'),
        fetch(`/api/v1/vault/assets?sort=${encodeURIComponent(sortOrder)}`),
        fetch('/api/v1/vault/jobs'),
        fetch('/api/v1/vault/autopilot/jobs'),
        fetch('/api/v1/tiktok/oauth/status'),
        fetch('/api/v1/buffer/status'),
        fetch('/api/v1/studio/markets'),
      ]);
      if (sRes.ok) setStatusInfo((await sRes.json()) as CloudVaultStatus);
      if (aRes.ok) {
        const data = (await aRes.json()) as { assets: CloudVaultAsset[] };
        setAssets(data.assets || []);
      }
      if (jRes.ok) {
        const jData = (await jRes.json()) as { jobs: CloudVaultJobStatus[] };
        setJobs(jData.jobs || []);
        onVaultJobUpdate?.(jData.jobs || []);
      }
      if (apRes.ok) {
        const apData = (await apRes.json()) as { jobs: CloudAutopilotJobStatus[] };
        setAutilotJobsSafe(apData.jobs || []);
      }
      if (ttRes.ok) {
        setTtStatus((await ttRes.json()) as TikTokDraftsStatus);
      }
      if (bufRes.ok) {
        const b = (await bufRes.json()) as BufferStatus;
        setBufferStatus(b);
        if (b.channels.length === 0) setAutoChannel('tiktok_inbox');
      }
      if (mktRes.ok) {
        const mData = (await mktRes.json()) as { markets: CityMarketPreset[] };
        setMarkets(mData.markets || []);
      }
    } catch {
      onToast('Could not load Cloud Vault.', 'error');
    } finally {
      setLoading(false);
    }
  }, [onToast, onVaultJobUpdate, sortOrder]);

  function setAutilotJobsSafe(next: CloudAutopilotJobStatus[]) {
    setAutopilotJobs(next);
  }

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  // Poll automatically while a Cloud Vault upload or Autopilot job is running
  useEffect(() => {
    const hasActiveUpload = jobs.some((j) => j.status === 'processing' || j.status === 'queued');
    const hasActiveAutopilot = autopilotJobs.some((j) => j.status === 'processing' || j.status === 'queued');
    if (!hasActiveUpload && !hasActiveAutopilot) return;
    const id = window.setInterval(() => {
      void loadAll();
    }, 2000);
    return () => window.clearInterval(id);
  }, [jobs, autopilotJobs, loadAll]);

  const filteredAssets = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return assets.filter((a) => {
      if (statusFilter !== 'all' && a.status !== statusFilter) return false;
      if (accountFilter === 'unassigned' && a.targetAccountId) return false;
      if (accountFilter !== 'all' && accountFilter !== 'unassigned' && a.targetAccountId !== accountFilter) {
        return false;
      }
      if (!needle) return true;
      return (
        a.owner.toLowerCase().includes(needle) ||
        a.title.toLowerCase().includes(needle) ||
        a.caption.toLowerCase().includes(needle) ||
        a.shortcode.toLowerCase().includes(needle) ||
        (a.targetAccountLabel || '').toLowerCase().includes(needle)
      );
    });
  }, [assets, statusFilter, accountFilter, search]);

  const handleAssignAccount = async (assetId: string, openId: string) => {
    const account = ttStatus?.accounts.find((a) => a.openId === openId) || null;
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(assetId)}/assign`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          targetAccountId: account ? account.openId : null,
          targetAccountLabel: account ? account.displayName : null,
        }),
      });
      if (!res.ok) throw new Error('Could not assign account');
      const { asset } = (await res.json()) as { asset: CloudVaultAsset };
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? asset : a)));
      onToast(account ? `Assigned to ${account.displayName}.` : 'Cleared target account.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Assign failed.', 'error');
    }
  };

  const handleSendToTikTokDraft = async (asset: CloudVaultAsset) => {
    const accounts = ttStatus?.accounts || [];
    if (accounts.length === 0) {
      onToast('Connect a TikTok account first in Settings → TikTok Accounts.', 'info');
      return;
    }
    const chosenOpenId = asset.targetAccountId || accounts[0].openId;
    setSendingDraftId(asset.id);
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/send-tiktok-draft`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ openId: chosenOpenId }),
      });
      const data = (await res.json()) as {
        ok?: boolean;
        accountLabel?: string;
        asset?: CloudVaultAsset;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not send video to TikTok Drafts.');
      if (data.asset) {
        setAssets((prev) => prev.map((a) => (a.id === data.asset!.id ? data.asset! : a)));
      }
      onToast(`Sent to ${data.accountLabel || 'TikTok'} Drafts! Open TikTok to post.`, 'success');
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Draft upload failed.', 'error');
    } finally {
      setSendingDraftId(null);
    }
  };

  const canNativeShareFiles = useMemo(() => {
    if (typeof navigator === 'undefined' || typeof navigator.share !== 'function') return false;
    return typeof navigator.canShare === 'function';
  }, []);

  const handlePrepareVideo = async (asset: CloudVaultAsset) => {
    if (!asset.fileAvailable) {
      onToast('Video file was already removed from cloud storage.', 'info');
      return;
    }
    setPreparingId(asset.id);
    try {
      const res = await fetch(asset.streamUrl);
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const blob = await res.blob();
      const ext = asset.objectKey.split('.').pop() || 'mp4';
      const safeName = `${asset.owner}_${asset.shortcode}.${ext}`.replace(/[^a-zA-Z0-9._-]+/g, '_');
      const file = new File([blob], safeName, { type: asset.mimeType || 'video/mp4' });
      setPreparedFiles((prev) => ({ ...prev, [asset.id]: file }));
      onToast('Ready — tap Share to TikTok to open your share sheet.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to prepare video.', 'error');
    } finally {
      setPreparingId(null);
    }
  };

  const handleSharePrepared = async (asset: CloudVaultAsset) => {
    const file = preparedFiles[asset.id];
    if (!file) {
      await handlePrepareVideo(asset);
      return;
    }
    try {
      if (canNativeShareFiles && navigator.canShare?.({ files: [file] })) {
        await navigator.share({
          files: [file],
          title: asset.title,
          text: asset.caption || undefined,
        });
        await handleUpdateStatus(asset.id, 'shared', false);
        setPreparedFiles((prev) => {
          const next = { ...prev };
          delete next[asset.id];
          return next;
        });
      } else {
        // Desktop fallback: trigger single-file save
        const url = URL.createObjectURL(file);
        const a = document.createElement('a');
        a.href = url;
        a.download = file.name;
        document.body.appendChild(a);
        a.click();
        a.remove();
        window.setTimeout(() => URL.revokeObjectURL(url), 4000);
        onToast('Downloaded single clip (native file share is available on mobile Safari/Chrome).', 'info');
      }
    } catch (err) {
      if ((err as { name?: string })?.name === 'AbortError') return;
      onToast(err instanceof Error ? err.message : 'Share cancelled or unsupported on this browser.', 'error');
    }
  };

  const handleUpdateStatus = async (id: string, status: CloudAssetStatus, deleteFile = false) => {
    setBusyId(id);
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(id)}/status`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ status, deleteFile }),
      });
      if (!res.ok) {
        const d = (await res.json().catch(() => ({}))) as { error?: string };
        throw new Error(d.error || 'Could not update status.');
      }
      const { asset } = (await res.json()) as { asset: CloudVaultAsset };
      setAssets((prev) => prev.map((a) => (a.id === asset.id ? asset : a)));
      if (deleteFile) {
        setPreparedFiles((prev) => {
          const next = { ...prev };
          delete next[id];
          return next;
        });
        onToast('Marked Posted and freed cloud file (duplicate protection kept).', 'success');
      } else {
        onToast(`Marked as ${status}.`, 'success');
      }
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Status update failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDeleteFileOnly = async (asset: CloudVaultAsset) => {
    setBusyId(asset.id);
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/file`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not remove cloud file.');
      const { asset: updated } = (await res.json()) as { asset: CloudVaultAsset };
      setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
      onToast('Removed video from cloud storage (duplicate record kept).', 'info');
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Delete failed.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCleanupOldPosted = async () => {
    setCleaningUp(true);
    try {
      const res = await fetch('/api/v1/vault/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ olderThanDays: 7 }),
      });
      const data = (await res.json()) as { deletedFiles?: number; freedBytes?: number; error?: string };
      if (!res.ok) throw new Error(data.error || 'Cleanup failed.');
      onToast(
        data.deletedFiles
          ? `Cleaned ${data.deletedFiles} posted files (freed ${formatBytes(data.freedBytes || 0)}).`
          : 'No posted files older than 7 days to clean.',
        'success'
      );
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Cleanup failed.', 'error');
    } finally {
      setCleaningUp(false);
    }
  };

  const handleCopyCaption = async (caption: string, label = 'Caption') => {
    try {
      await navigator.clipboard.writeText(caption);
      onToast(`${label} copied to clipboard.`, 'success');
    } catch {
      onToast(`Could not copy ${label.toLowerCase()}.`, 'error');
    }
  };

  const handleCheckTikTokStatus = async (asset: CloudVaultAsset) => {
    setCheckingStatusId(asset.id);
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/check-tiktok-status`, {
        method: 'POST',
      });
      const data = (await res.json()) as {
        publishStatus?: string;
        failReason?: string | null;
        asset?: CloudVaultAsset;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Could not check TikTok status.');
      if (data.asset) {
        setAssets((prev) => prev.map((a) => (a.id === data.asset!.id ? data.asset! : a)));
      }
      onToast(
        data.publishStatus === 'PUBLISH_COMPLETE'
          ? 'TikTok status: Published! Asset moved to Posted.'
          : `TikTok Inbox status: ${data.publishStatus || 'Pending in Inbox'}${data.failReason ? ` — ${data.failReason}` : ''}`,
        data.publishStatus === 'FAILED' ? 'error' : 'info'
      );
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Status check failed.', 'error');
    } finally {
      setCheckingStatusId(null);
    }
  };

  const readyUnscheduledVideos = useMemo(
    () =>
      assets.filter(
        (a) => a.status === 'ready' && a.fileAvailable && !a.scheduledFor && a.mimeType.startsWith('video/')
      ),
    [assets]
  );

  const latestAutopilotJob = autopilotJobs[0] || null;
  const activeAutopilotRunning = Boolean(
    latestAutopilotJob && (latestAutopilotJob.status === 'processing' || latestAutopilotJob.status === 'queued')
  );

  const handleStartAutopilot = async () => {
    setStartingAutopilot(true);
    try {
      const res = await fetch('/api/v1/vault/autopilot/start', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          batchSize: autoBatchSize,
          maxDailyPosts: autoMaxDaily,
          jitterEnabled: autoJitter,
          channel: autoChannel,
          order: autoOrder,
          intentMode: autoIntentMode,
          audioRemixMode: autoAudioMode,
          mirrorVideo: autoMirror,
          okcWeighted: autoOkcWeighted,
          postType: 'standard',
          style: 'reach_v2',
        }),
      });
      const data = (await res.json()) as CloudAutopilotJobStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not start Autopilot batch.');
      setAutopilotJobs((prev) => [data, ...prev.filter((j) => j.jobId !== data.jobId)]);
      onToast(
        `Started ${data.totalItems}-clip ${autoOrder === 'oldest_source' ? 'oldest-first' : 'newest-first'} batch!`,
        'success'
      );
      void loadAll();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Autopilot start failed.', 'error');
    } finally {
      setStartingAutopilot(false);
    }
  };

  const scheduledAssets = useMemo(
    () =>
      assets
        .filter((a) => a.scheduledFor && a.scheduledFor > Date.now() - 12 * 60 * 60 * 1000 && a.status !== 'posted')
        .sort((a, b) => (a.scheduledFor || 0) - (b.scheduledFor || 0)),
    [assets]
  );

  const activeProviderLabel =
    statusInfo?.activeProvider === 'supabase' ? 'Supabase Storage' : 'Not Connected';

  return (
    <div className="mx-auto max-w-[1400px] space-y-5 p-4 sm:p-6">
      {/* Header */}
      <div className="flex flex-wrap items-start justify-between gap-4">
        <div>
          <h1 className="font-display text-xl font-bold text-[var(--text-primary)] flex items-center gap-2">
            <Cloud className="h-5 w-5 accent-text" />
            Cloud Video Vault
          </h1>
          <p className="mt-1 text-xs text-[var(--text-secondary)]">
            0 MB stored on your phone. Tap Prepare → Share to TikTok to send a single clip straight to your editor without filling your camera roll.
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={cleaningUp}
            onClick={() => void handleCleanupOldPosted()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-secondary)] transition hover:bg-[var(--bg-subtle)]"
          >
            {cleaningUp ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : <Trash2 className="h-3.5 w-3.5" />}
            Clean Posted (7d+)
          </button>
          <button
            type="button"
            onClick={() => void loadAll()}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs font-medium text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Refresh
          </button>
        </div>
      </div>

      {/* Provider & Storage Stats */}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4">
        <div className="surface-card rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-[var(--text-muted)]">Active Storage</p>
          <p className="mt-1 font-display text-sm font-bold text-[var(--text-primary)]">{activeProviderLabel}</p>
          <p className="text-[10px] text-[var(--text-muted)]">{statusInfo?.bucket || 'mba-cloud-vault'}</p>
        </div>
        <div className="surface-card rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-[var(--text-muted)]">Ready Unscheduled</p>
          <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums">
            {readyUnscheduledVideos.length}
          </p>
        </div>
        <div className="surface-card rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-[var(--text-muted)]">Posted (Dedup Kept)</p>
          <p className="mt-1 font-mono text-lg font-bold text-emerald-600 dark:text-emerald-400 tabular-nums">
            {statusInfo?.counts.posted ?? 0}
          </p>
        </div>
        <div className="surface-card rounded-xl p-3.5">
          <p className="text-[11px] font-medium text-[var(--text-muted)]">Cloud Space Used</p>
          <p className="mt-1 font-mono text-lg font-bold text-[var(--text-primary)] tabular-nums">
            {formatBytes(statusInfo?.counts.totalBytes ?? 0)}
          </p>
        </div>
      </div>

      {/* Oldest-to-Newest Batch Autopilot Scheduler (5/day per account = 15/day) */}
      <div className="surface-card rounded-xl p-4 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="space-y-0.5">
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Zap className="h-4 w-4 accent-text" />
              Oldest-to-Newest Batch Autopilot (5/Day per Account)
            </h2>
            <p className="text-[11px] text-[var(--text-secondary)] flex items-center gap-1.5">
              <ShieldCheck className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
              Auto-strips realtor outro cards &amp; burned CA text, assigns per-account geo-pods with 3+2 intent, and staggers 9:30 AM – 9:30 PM US Central (+20m/acct).
            </p>
          </div>

          <button
            type="button"
            disabled={startingAutopilot || activeAutopilotRunning || readyUnscheduledVideos.length === 0}
            onClick={() => void handleStartAutopilot()}
            className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold shadow-sm disabled:opacity-50 whitespace-nowrap shrink-0"
          >
            {startingAutopilot || activeAutopilotRunning ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
                <span>Running Batch…</span>
              </>
            ) : (
              <>
                <Zap className="h-3.5 w-3.5" />
                <span>Run Batch Prep &amp; Schedule ({Math.min(autoBatchSize, readyUnscheduledVideos.length)})</span>
              </>
            )}
          </button>
        </div>

        <div className="grid gap-2.5 sm:grid-cols-2 lg:grid-cols-5 text-xs">
          <label className="space-y-1">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Batch Size</span>
            <select
              value={autoBatchSize}
              onChange={(e) => setAutoBatchSize(Number(e.target.value))}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value={9}>9 videos (1 day · 3/acct)</option>
              <option value={6}>6 videos (1 day · 2/acct)</option>
              <option value={15}>15 videos (3–5/acct)</option>
              <option value={30}>30 videos (multi-day)</option>
              <option value={5}>5 videos (small batch)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Upload Order</span>
            <select
              value={autoOrder}
              onChange={(e) => setAutoOrder(e.target.value as 'oldest_source' | 'newest_source')}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="oldest_source">Oldest Source First</option>
              <option value="newest_source">Newest Source First</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Intent Strategy</span>
            <select
              value={autoIntentMode}
              onChange={(e) => setAutoIntentMode(e.target.value as PropertyIntentMode)}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="auto_3_plus_2">3+2 Discovery + Second-Chance (Recommended)</option>
              <option value="discovery">Discovery Only (Broad Reach)</option>
              <option value="second_chance">Second-Chance Focus (Flexible Screening)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Publish Destination</span>
            <select
              value={autoChannel}
              onChange={(e) => setAutoChannel(e.target.value as 'buffer' | 'tiktok_inbox')}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="buffer">Buffer Auto-Post ({bufferStatus?.channels.length ?? 0} channels)</option>
              <option value="tiktok_inbox">TikTok Inbox ({ttStatus?.accounts.length ?? 0} accounts)</option>
            </select>
          </label>

          <label className="space-y-1">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Audio Originality Mode</span>
            <select
              value={autoAudioMode}
              onChange={(e) => setAutoAudioMode(e.target.value as 'library_music' | 'unique_remix' | 'mute' | 'original')}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value="library_music">Curated Royalty-Free Music (Recommended)</option>
              <option value="unique_remix">Unique Audio Remix (Source Audio)</option>
              <option value="mute">Mute Audio (Add Trending Sound)</option>
              <option value="original">Keep Original Audio (Tempo-synced)</option>
            </select>
          </label>
        </div>

        <div className="flex flex-wrap items-center gap-4 text-[11px] text-[var(--text-secondary)]">
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoMirror}
              onChange={(e) => setAutoMirror(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>Mirror horizontal flip (off by default to keep signs/numbers readable)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <span className="text-[10px] font-medium text-[var(--text-muted)]">Cap/day/acct:</span>
            <select
              value={autoMaxDaily}
              onChange={(e) => setAutoMaxDaily(Number(e.target.value))}
              className="rounded border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-primary)]"
            >
              <option value={2}>2/day</option>
              <option value={3}>3/day (Recommended)</option>
              <option value={5}>5/day (Max)</option>
            </select>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoJitter}
              onChange={(e) => setAutoJitter(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>Organic minute jitter (±18–35m)</span>
          </label>
          <label className="inline-flex items-center gap-1.5 cursor-pointer">
            <input
              type="checkbox"
              checked={autoOkcWeighted}
              onChange={(e) => setAutoOkcWeighted(e.target.checked)}
              className="h-3.5 w-3.5 accent-[var(--accent)]"
            />
            <span>Weight OKC 3×</span>
          </label>
        </div>

        {latestAutopilotJob && (
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-2 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                {activeAutopilotRunning ? (
                  <Loader2 className="h-3.5 w-3.5 animate-spin accent-text" />
                ) : (
                  <CheckCircle2 className="h-3.5 w-3.5 text-emerald-500" />
                )}
                <span>{latestAutopilotJob.currentLabel}</span>
              </span>
              <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
                {latestAutopilotJob.processedItems}/{latestAutopilotJob.totalItems} · {latestAutopilotJob.scheduledCount} scheduled
                {latestAutopilotJob.skippedQuarantined ? ` · ${latestAutopilotJob.skippedQuarantined} quarantined` : ''}
                {latestAutopilotJob.failedCount > 0 ? ` · ${latestAutopilotJob.failedCount} failed` : ''}
              </span>
            </div>
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-surface)]">
              <div
                className="h-full bg-[var(--accent)] transition-all"
                style={{
                  width: `${
                    latestAutopilotJob.totalItems > 0
                      ? Math.round((latestAutopilotJob.processedItems / latestAutopilotJob.totalItems) * 100)
                      : 0
                  }%`,
                }}
              />
            </div>
            {latestAutopilotJob.results.length > 0 && (
              <div className="max-h-36 overflow-y-auto grid gap-1 pt-1 sm:grid-cols-2 lg:grid-cols-3 text-[11px]">
                {latestAutopilotJob.results.map((r) => (
                  <div
                    key={r.assetId}
                    className={`flex items-center justify-between gap-2 rounded-md border px-2 py-1 ${
                      r.status === 'scheduled'
                        ? 'border-[var(--border-hairline)] bg-[var(--bg-surface)]'
                        : r.status === 'quarantined'
                          ? 'border-amber-500/40 bg-amber-500/10'
                          : 'border-red-500/35 bg-red-500/10'
                    }`}
                  >
                    <div className="min-w-0">
                      <p className="truncate font-medium text-[var(--text-primary)]">
                        {r.city}
                        {r.intentMode === 'second_chance' ? ' · 2nd Chance' : ''}
                      </p>
                      <p className="truncate text-[10px] text-[var(--text-muted)]">
                        {r.status === 'scheduled'
                          ? `${r.accountLabel}${r.safetyNote ? ` · ${r.safetyNote}` : ''}`
                          : r.error || (r.status === 'quarantined' ? 'Quarantined' : 'Failed')}
                      </p>
                    </div>
                    <span className="shrink-0 font-mono text-[10px] text-[var(--text-secondary)] tabular-nums">
                      {r.status === 'scheduled'
                        ? formatScheduleSlot(r.scheduledFor)
                        : r.status === 'quarantined'
                          ? 'Quarantined'
                          : 'Error'}
                    </span>
                  </div>
                ))}
              </div>
            )}
          </div>
        )}
      </div>

      {/* Official Buffer Comment Review Queue & Live SEO Keywords Panel */}
      <CommentSeoPanel onToast={onToast} />

      {/* Safety-Locked Automation Control Panel (Auto-Reply Lock, Pin Email Alerts, Auto-Refill) */}
      <AutomationControlPanel onToast={onToast} />

      {/* Upcoming Schedule Queue */}
      {scheduledAssets.length > 0 && (
        <div className="surface-card rounded-xl p-3.5 space-y-2">
          <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="font-display font-bold text-[var(--text-primary)] flex items-center gap-1.5">
              <Calendar className="h-4 w-4 accent-text" />
              Scheduled Auto-Post &amp; Inbox Queue ({scheduledAssets.length})
            </span>
            <span className="text-[11px] text-[var(--text-muted)]">
              Spaced 9:30 AM – 9:30 PM · max 5 posts/day per account
            </span>
          </div>
          <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {scheduledAssets.slice(0, 15).map((s) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setStudioAsset(s)}
                className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-left text-[11px] transition hover:border-[var(--accent)]"
              >
                <div className="min-w-0">
                  <p className="truncate font-semibold text-[var(--text-primary)]">
                    {s.postPlan ? `${s.postPlan.city}, ${s.postPlan.state} · $${s.postPlan.priceMonthly}` : `@${s.owner}`}
                  </p>
                  <p className="truncate text-[10px] text-[var(--text-muted)]">
                    {s.targetAccountLabel || s.publishChannel || 'Scheduled'}
                  </p>
                </div>
                <span className="shrink-0 font-mono text-[10px] font-semibold text-[var(--text-secondary)] tabular-nums">
                  {formatScheduleSlot(s.scheduledFor)}
                </span>
              </button>
            ))}
          </div>
        </div>
      )}

      {/* Active Upload Jobs */}
      {jobs.filter((j) => j.status === 'processing' || j.status === 'queued').map((job) => (
        <div key={job.jobId} className="surface-card rounded-xl p-4 space-y-2 border-[var(--accent)]/40">
          <div className="flex items-center justify-between text-xs">
            <span className="inline-flex items-center gap-2 font-semibold text-[var(--text-primary)]">
              <Loader2 className="h-3.5 w-3.5 animate-spin accent-text" />
              {job.currentLabel}
            </span>
            <span className="font-mono text-[11px] text-[var(--text-secondary)] tabular-nums">
              {job.processedItems}/{job.totalItems} · {job.savedCount} saved · {job.skippedDuplicates} skipped
            </span>
          </div>
          <div className="h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              className="h-full bg-[var(--accent)] transition-all"
              style={{ width: `${job.totalItems > 0 ? Math.round((job.processedItems / job.totalItems) * 100) : 0}%` }}
            />
          </div>
        </div>
      ))}

      {/* Filter Toolbar */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-1">
          {([
            ['ready', `Ready (${statusInfo?.counts.ready ?? 0})`],
            ['shared', `Shared (${statusInfo?.counts.shared ?? 0})`],
            ['posted', `Posted (${statusInfo?.counts.posted ?? 0})`],
            ['all', `All (${statusInfo?.counts.total ?? 0})`],
          ] as const).map(([key, label]) => (
            <button
              key={key}
              type="button"
              onClick={() => setStatusFilter(key)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                statusFilter === key
                  ? 'accent-btn'
                  : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-2 flex-1 justify-end">
          <label className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-secondary)]">
            <ArrowUpDown className="h-3.5 w-3.5 text-[var(--text-muted)]" />
            <select
              value={sortOrder}
              onChange={(e) =>
                setSortOrder(e.target.value as 'oldest_source' | 'newest_source' | 'newest_archived')
              }
              aria-label="Sort vault assets"
              className="bg-transparent text-xs font-medium text-[var(--text-primary)] focus:outline-none"
            >
              <option value="oldest_source" className="bg-[var(--bg-surface)]">Oldest Source First</option>
              <option value="newest_source" className="bg-[var(--bg-surface)]">Newest Source First</option>
              <option value="newest_archived" className="bg-[var(--bg-surface)]">Recently Archived</option>
            </select>
          </label>

          {ttStatus && ttStatus.accounts.length > 0 && (
            <select
              value={accountFilter}
              onChange={(e) => setAccountFilter(e.target.value)}
              aria-label="Filter by TikTok account"
              className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            >
              <option value="all">All Accounts</option>
              <option value="unassigned">Unassigned</option>
              {ttStatus.accounts.map((acc) => (
                <option key={acc.openId} value={acc.openId}>
                  {acc.displayName} ({acc.dailySentCount}/{ttStatus.dailySoftLimit} today)
                </option>
              ))}
            </select>
          )}
          <label className="relative min-w-[200px] flex-1 max-w-xs">
            <Search className="pointer-events-none absolute left-3 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-[var(--text-muted)]" />
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder="Search creator, title, caption…"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] py-1.5 pl-9 pr-3 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
        </div>
      </div>

      {/* Grid */}
      {loading ? (
        <div className="flex items-center justify-center py-20 text-xs text-[var(--text-muted)]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin" /> Loading Cloud Vault…
        </div>
      ) : filteredAssets.length === 0 ? (
        <div className="surface-card rounded-xl py-16 text-center px-6">
          <Cloud className="mx-auto h-8 w-8 text-[var(--text-muted)] opacity-60" />
          <p className="mt-3 font-display text-sm font-semibold text-[var(--text-primary)]">
            No videos in this view yet
          </p>
          <p className="mt-1 text-xs text-[var(--text-muted)] max-w-md mx-auto">
            Select videos in Studio and choose <strong>Save to Cloud Vault</strong>. The server uploads them straight to cloud storage with zero phone space used and blocks all duplicates automatically.
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-4">
          {filteredAssets.map((asset) => {
            const prepared = preparedFiles[asset.id];
            const isPreparing = preparingId === asset.id;
            const isBusy = busyId === asset.id;

            return (
              <div key={asset.id} className="surface-card flex flex-col overflow-hidden rounded-xl">
                <div className="relative aspect-[9/12] bg-[var(--bg-subtle)]">
                  {asset.thumbnailUrl ? (
                    <img
                      src={proxyMediaUrl(asset.thumbnailUrl)}
                      alt={asset.title}
                      loading="lazy"
                      referrerPolicy="no-referrer"
                      className="h-full w-full object-cover"
                    />
                  ) : (
                    <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                      <Cloud className="h-8 w-8 opacity-40" />
                    </div>
                  )}

                  {asset.fileAvailable && (
                    <button
                      type="button"
                      onClick={() => setPreviewAsset(asset)}
                      aria-label="Preview video"
                      className="absolute inset-0 flex items-center justify-center bg-black/20 opacity-0 transition hover:opacity-100"
                    >
                      <span className="flex h-11 w-11 items-center justify-center rounded-full bg-black/70 text-white">
                        <Play className="h-5 w-5 fill-current" />
                      </span>
                    </button>
                  )}

                  <span className="absolute left-2 top-2 rounded-md bg-black/70 px-2 py-0.5 font-mono text-[10px] font-semibold uppercase text-white">
                    {asset.platform} · {asset.preparedObjectKey ? 'PREPARED' : 'SB'}
                  </span>
                  <span
                    className={`absolute right-2 top-2 rounded-md px-2 py-0.5 text-[10px] font-semibold capitalize text-white ${
                      asset.status === 'posted'
                        ? 'bg-emerald-600'
                        : asset.status === 'shared'
                          ? 'bg-sky-600'
                          : 'bg-indigo-600'
                    }`}
                  >
                    {asset.status}
                  </span>
                  {!asset.fileAvailable && (
                    <div className="absolute inset-x-0 bottom-0 bg-black/75 px-2.5 py-1.5 text-[10px] font-medium text-amber-200">
                      File cleared · Dedup record kept
                    </div>
                  )}
                </div>

                <div className="flex flex-1 flex-col justify-between gap-3 p-3.5 text-xs">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <p className="truncate font-semibold text-[var(--text-primary)]">@{asset.owner}</p>
                      {asset.postPlan && (
                        <span className="shrink-0 font-mono text-[10px] font-semibold text-emerald-600 dark:text-emerald-400">
                          {asset.postPlan.city}, {asset.postPlan.state}
                        </span>
                      )}
                    </div>
                    <p className="line-clamp-2 text-[11px] leading-snug text-[var(--text-secondary)]">
                      {asset.postPlan?.fullCaption || asset.caption || asset.title}
                    </p>
                    <p className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                      {formatBytes(asset.fileSizeBytes)} · {formatShortDate(asset.originalPostedAt || asset.archivedAt)}
                    </p>
                    {asset.scheduledFor && (
                      <p className="text-[10px] font-semibold text-indigo-600 dark:text-indigo-400 tabular-nums">
                        Scheduled {formatScheduleSlot(asset.scheduledFor)} ·{' '}
                        {asset.publishChannel === 'buffer' ? 'Buffer Auto-Post' : 'TikTok Inbox'}
                        {asset.targetAccountLabel ? ` (${asset.targetAccountLabel})` : ''}
                      </p>
                    )}
                    {asset.bufferError && (
                      <p className="line-clamp-2 text-[10px] text-red-600 dark:text-red-400">
                        Buffer: {asset.bufferError}
                      </p>
                    )}
                    {asset.tiktokSentAt && (
                      <p className="text-[10px] font-semibold text-sky-600 dark:text-sky-400">
                        Sent to {asset.targetAccountLabel || 'TikTok'} Drafts · {formatShortDate(asset.tiktokSentAt)}
                      </p>
                    )}
                    {asset.tiktokSendStatus === 'error' && asset.tiktokLastError && (
                      <p className="line-clamp-2 text-[10px] text-red-600 dark:text-red-400">
                        {asset.tiktokLastError}
                      </p>
                    )}
                  </div>

                  <div className="space-y-2">
                    {asset.fileAvailable && (
                      <button
                        type="button"
                        onClick={() => setStudioAsset(asset)}
                        className="accent-btn flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold whitespace-nowrap"
                      >
                        <SlidersHorizontal className="h-3.5 w-3.5" />
                        <span>
                          {asset.postPlan ? 'Edit Post Studio & Schedule' : 'Open Post Studio & Edit'}
                        </span>
                      </button>
                    )}

                    {ttStatus && ttStatus.accounts.length > 0 && (
                      <select
                        value={asset.targetAccountId || ''}
                        onChange={(e) => void handleAssignAccount(asset.id, e.target.value)}
                        aria-label="Assign target TikTok account"
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                      >
                        <option value="">Target account: Auto ({ttStatus.accounts[0]?.displayName})</option>
                        {ttStatus.accounts.map((acc) => (
                          <option key={acc.openId} value={acc.openId}>
                            {acc.displayName} ({acc.dailySentCount}/{ttStatus.dailySoftLimit} today)
                          </option>
                        ))}
                      </select>
                    )}

                    {asset.fileAvailable && ttStatus && ttStatus.accounts.length > 0 && (
                      <button
                        type="button"
                        disabled={sendingDraftId === asset.id}
                        onClick={() => void handleSendToTikTokDraft(asset)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-60"
                      >
                        {sendingDraftId === asset.id ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Sending to Inbox…</span>
                          </>
                        ) : (
                          <>
                            <Send className="h-3.5 w-3.5" />
                            <span>
                              Send Now to {asset.targetAccountLabel || ttStatus.accounts[0]?.displayName || 'TikTok'} Inbox
                            </span>
                          </>
                        )}
                      </button>
                    )}

                    {asset.tiktokPublishId && asset.status !== 'posted' && (
                      <button
                        type="button"
                        disabled={checkingStatusId === asset.id}
                        onClick={() => void handleCheckTikTokStatus(asset)}
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                      >
                        <RefreshCw className={`h-3 w-3 ${checkingStatusId === asset.id ? 'animate-spin' : ''}`} />
                        <span>Check TikTok Publish Status</span>
                      </button>
                    )}

                    {asset.fileAvailable && (
                      <button
                        type="button"
                        disabled={isPreparing}
                        onClick={() =>
                          prepared ? void handleSharePrepared(asset) : void handlePrepareVideo(asset)
                        }
                        className="flex w-full items-center justify-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:border-[var(--accent)] disabled:opacity-60"
                      >
                        {isPreparing ? (
                          <>
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            <span>Preparing clip…</span>
                          </>
                        ) : prepared ? (
                          <>
                            <Share2 className="h-3.5 w-3.5" />
                            <span>Share to TikTok</span>
                          </>
                        ) : (
                          <>
                            <Share2 className="h-3.5 w-3.5" />
                            <span>Prepare &amp; Share (Phone)</span>
                          </>
                        )}
                      </button>
                    )}

                    <div className="flex items-center gap-1.5">
                      {asset.status !== 'posted' ? (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUpdateStatus(asset.id, 'posted', true)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-emerald-500/40 bg-emerald-500/10 px-2.5 py-1.5 text-[11px] font-semibold text-emerald-700 transition hover:bg-emerald-500/20 dark:text-emerald-300"
                        >
                          <CheckCircle2 className="h-3.5 w-3.5" />
                          Posted + Free Space
                        </button>
                      ) : (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleUpdateStatus(asset.id, 'ready', false)}
                          className="inline-flex flex-1 items-center justify-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Check className="h-3 w-3" />
                          Re-queue
                        </button>
                      )}

                      {(asset.postPlan?.fullCaption || asset.caption) && (
                        <button
                          type="button"
                          onClick={() =>
                            void handleCopyCaption(asset.postPlan?.fullCaption || asset.caption, 'Post caption')
                          }
                          title="Copy caption"
                          aria-label="Copy caption"
                          className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Copy className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {asset.postPlan?.pinnedComment && (
                        <button
                          type="button"
                          onClick={() => void handleCopyCaption(asset.postPlan!.pinnedComment, 'Pinned comment')}
                          title="Copy pinned comment"
                          aria-label="Copy pinned comment"
                          className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <MessageSquare className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {asset.fileAvailable && (
                        <a
                          href={asset.downloadUrl}
                          title="Download single video"
                          aria-label="Download single video"
                          className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
                        >
                          <Download className="h-3.5 w-3.5" />
                        </a>
                      )}

                      {asset.fileAvailable && asset.status !== 'posted' && (
                        <button
                          type="button"
                          disabled={isBusy}
                          onClick={() => void handleDeleteFileOnly(asset)}
                          title="Delete cloud file (keep dedup record)"
                          aria-label="Delete cloud file"
                          className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-muted)] hover:border-red-500/40 hover:text-red-500"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      )}

                      {asset.sourceUrl && (
                        <a
                          href={asset.sourceUrl}
                          target="_blank"
                          rel="noreferrer"
                          title="Open original post"
                          aria-label="Open original post"
                          className="rounded-lg border border-[var(--border-hairline)] p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
                        >
                          <ExternalLink className="h-3.5 w-3.5" />
                        </a>
                      )}
                    </div>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      {/* Inline Stream Preview Modal */}
      {previewAsset && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4"
          onClick={() => setPreviewAsset(null)}
        >
          <div
            className="surface-card flex max-h-[90vh] w-full max-w-md flex-col overflow-hidden rounded-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-4 py-3">
              <p className="truncate text-xs font-semibold text-[var(--text-primary)]">
                @{previewAsset.owner} · {previewAsset.shortcode}
              </p>
              <button
                type="button"
                onClick={() => setPreviewAsset(null)}
                aria-label="Close preview"
                className="rounded-lg p-1 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <video
              src={previewAsset.streamUrl}
              controls
              playsInline
              autoPlay
              className="max-h-[70vh] w-full bg-black object-contain"
            />
          </div>
        </div>
      )}

      {/* Post Studio & Video Prep Editor Modal */}
      {studioAsset && (
        <PostStudioModal
          asset={studioAsset}
          markets={markets}
          bufferStatus={bufferStatus}
          ttStatus={ttStatus}
          onClose={() => setStudioAsset(null)}
          onAssetUpdated={(updated) => {
            setAssets((prev) => prev.map((a) => (a.id === updated.id ? updated : a)));
            setStudioAsset(updated);
          }}
          onToast={onToast}
        />
      )}
    </div>
  );
}
