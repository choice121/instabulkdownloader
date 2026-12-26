import {
  Check,
  ChevronDown,
  ChevronUp,
  Cloud,
  Copy,
  Cookie,
  Cpu,
  Download,
  FolderOpen,
  HardDrive,
  Puzzle,
  RefreshCw,
  RotateCcw,
  Send,
  Server,
  Trash2,
} from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { MasteringControls } from './MasteringControls';
import { ThemeControls } from './ThemeControls';
import { PATH_TEMPLATE_PRESETS } from '../lib/templates';
import type {
  BufferStatus,
  CloudVaultStatus,
  ColorMode,
  ExportDestination,
  PlatformType,
  StudioSettings,
  SystemStatusResponse,
  ThemeId,
  TikTokDraftsStatus,
  YouTubeFormat,
  YouTubeQuality,
} from '../types/instagram';

interface SettingsViewProps {
  settings: StudioSettings;
  onChangeSettings: (next: StudioSettings) => void;
  theme: ThemeId;
  mode: ColorMode;
  onThemeChange: (t: ThemeId) => void;
  onModeToggle: () => void;
  folderName: string | null;
  fsSupported: boolean;
  onPickFolder: () => Promise<boolean>;
  onClearFolder: () => Promise<void>;
  systemStatus: SystemStatusResponse | null;
  poolBusy: boolean;
  onRefreshStatus: () => void;
  onResetPool: () => void;
  onReloadPool: () => void;
  onClearCookies: (platform?: PlatformType) => Promise<void>;
  onSyncNow?: () => Promise<void>;
  onSupabaseConnected?: () => Promise<void>;
  syncBusy?: boolean;
}

export function SettingsView({
  settings,
  onChangeSettings,
  theme,
  mode,
  onThemeChange,
  onModeToggle,
  folderName,
  fsSupported,
  onPickFolder,
  onClearFolder,
  systemStatus,
  poolBusy,
  onRefreshStatus,
  onResetPool,
  onReloadPool,
  onClearCookies,
  onSyncNow,
  onSupabaseConnected,
  syncBusy = false,
}: SettingsViewProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);
  const [copiedOrigin, setCopiedOrigin] = useState(false);
  const [newTokenInput, setNewTokenInput] = useState('');
  const [savingToken, setSavingToken] = useState(false);
  const [tokenSaveMsg, setTokenSaveMsg] = useState<string | null>(null);
  const [showSupabaseSetup, setShowSupabaseSetup] = useState(false);
  const [sbMode, setSbMode] = useState<'token' | 'manual'>('token');
  const [sbManagementToken, setSbManagementToken] = useState('');
  const [sbProjectName, setSbProjectName] = useState('');
  const [sbUrl, setSbUrl] = useState('');
  const [sbServiceKey, setSbServiceKey] = useState('');
  const [sbConnecting, setSbConnecting] = useState(false);
  const [sbMsg, setSbMsg] = useState<string | null>(null);
  const [vaultStatus, setVaultStatus] = useState<CloudVaultStatus | null>(null);
  const [showCfSetup, setShowCfSetup] = useState(false);
  const [cfToken, setCfToken] = useState('');
  const [cfAccountId, setCfAccountId] = useState('');
  const [cfBucket, setCfBucket] = useState('mba-cloud-vault');
  const [cfBusy, setCfBusy] = useState(false);
  const [cfMsg, setCfMsg] = useState<string | null>(null);
  const [cleanupBusy, setCleanupBusy] = useState(false);
  const [ttStatus, setTtStatus] = useState<TikTokDraftsStatus | null>(null);
  const [showTtSetup, setShowTtSetup] = useState(false);
  const [ttClientKey, setTtClientKey] = useState('');
  const [ttClientSecret, setTtClientSecret] = useState('');
  const [ttBusy, setTtBusy] = useState(false);
  const [ttConnecting, setTtConnecting] = useState(false);
  const [ttMsg, setTtMsg] = useState<string | null>(null);
  const [copiedTtUri, setCopiedTtUri] = useState(false);
  const ttPopupRef = useRef<Window | null>(null);
  const [bufStatus, setBufStatus] = useState<BufferStatus | null>(null);
  const [showBufSetup, setShowBufSetup] = useState(false);
  const [bufKeyInput, setBufKeyInput] = useState('');
  const [bufBusy, setBufBusy] = useState(false);
  const [bufMsg, setBufMsg] = useState<string | null>(null);

  const loadVaultStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/vault/status');
      if (!res.ok) return;
      const data = (await res.json()) as CloudVaultStatus;
      setVaultStatus(data);
      if (data.r2?.bucket) setCfBucket(data.r2.bucket);
    } catch {
      // ignore transient network errors
    }
  }, []);

  useEffect(() => {
    void loadVaultStatus();
  }, [loadVaultStatus]);

  const handleConnectCloudflare = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cfToken.trim()) return;
    setCfBusy(true);
    setCfMsg(null);
    try {
      const res = await fetch('/api/v1/vault/connect-cloudflare', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          apiToken: cfToken.trim(),
          accountId: cfAccountId.trim() || undefined,
          bucket: cfBucket.trim() || undefined,
        }),
      });
      const data = (await res.json()) as CloudVaultStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Failed to connect Cloudflare R2');
      setCfToken('');
      setVaultStatus(data);
      if (data.r2?.enabled) {
        setShowCfSetup(false);
        setCfMsg(`Connected! Cloudflare R2 bucket "${data.r2.bucket}" is active.`);
      } else if (data.r2?.needsActivation) {
        setCfMsg('Token verified — enable R2 once in Cloudflare Dashboard → R2 Object Storage to activate it.');
      } else {
        setCfMsg(data.r2?.error || 'Saved token, waiting for R2 availability.');
      }
    } catch (err) {
      setCfMsg(err instanceof Error ? err.message : 'Failed to connect Cloudflare R2');
    } finally {
      setCfBusy(false);
    }
  };

  const handleCleanupPosted = async () => {
    setCleanupBusy(true);
    setCfMsg(null);
    try {
      const res = await fetch('/api/v1/vault/cleanup', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ olderThanDays: 7 }),
      });
      const data = (await res.json()) as {
        deletedFiles?: number;
        deletedCount?: number;
        freedBytes?: number;
        error?: string;
      };
      if (!res.ok) throw new Error(data.error || 'Cleanup failed');
      const freedMb = ((data.freedBytes ?? 0) / (1024 * 1024)).toFixed(1);
      const removed = data.deletedFiles ?? data.deletedCount ?? 0;
      setCfMsg(`Cleaned ${removed} posted video file(s), freed ${freedMb} MB (duplicate history kept).`);
      await loadVaultStatus();
    } catch (err) {
      setCfMsg(err instanceof Error ? err.message : 'Cleanup failed');
    } finally {
      setCleanupBusy(false);
    }
  };

  const loadTikTokStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/tiktok/oauth/status');
      if (!res.ok) return;
      const data = (await res.json()) as TikTokDraftsStatus;
      setTtStatus(data);
    } catch {
      // ignore transient network errors
    }
  }, []);

  const loadBufferStatus = useCallback(async () => {
    try {
      const res = await fetch('/api/v1/buffer/status');
      if (!res.ok) return;
      const data = (await res.json()) as BufferStatus;
      setBufStatus(data);
    } catch {
      // ignore transient errors
    }
  }, []);

  useEffect(() => {
    void loadTikTokStatus();
    void loadBufferStatus();
  }, [loadTikTokStatus, loadBufferStatus]);

  const handleSaveBufferKey = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!bufKeyInput.trim()) return;
    setBufBusy(true);
    setBufMsg(null);
    try {
      const res = await fetch('/api/v1/buffer/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ apiKey: bufKeyInput.trim() }),
      });
      const data = (await res.json()) as BufferStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not verify Buffer API key.');
      setBufStatus(data);
      setBufKeyInput('');
      setShowBufSetup(false);
      setBufMsg(`Connected Buffer! Found ${data.channels.length} channel(s).`);
    } catch (err) {
      setBufMsg(err instanceof Error ? err.message : 'Failed to connect Buffer.');
    } finally {
      setBufBusy(false);
    }
  };

  const handleDisconnectBuffer = async () => {
    setBufBusy(true);
    setBufMsg(null);
    try {
      const res = await fetch('/api/v1/buffer/config', { method: 'DELETE' });
      const data = (await res.json()) as BufferStatus;
      if (res.ok) setBufStatus(data);
      setBufMsg('Disconnected Buffer API key.');
    } catch {
      setBufMsg('Failed to disconnect Buffer.');
    } finally {
      setBufBusy(false);
    }
  };

  useEffect(() => {
    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (ttPopupRef.current && event.source !== ttPopupRef.current) return;
      const payload = event.data as { type?: string; label?: string; error?: string } | null;
      if (!payload?.type) return;
      if (payload.type === 'TIKTOK_OAUTH_SUCCESS') {
        setTtConnecting(false);
        setTtMsg(`Connected TikTok account: ${payload.label || 'Ready to receive drafts'}.`);
        void loadTikTokStatus();
      } else if (payload.type === 'TIKTOK_OAUTH_ERROR') {
        setTtConnecting(false);
        setTtMsg(payload.error || 'TikTok connection failed.');
      }
    };
    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [loadTikTokStatus]);

  const activeTtRedirectUri =
    typeof window !== 'undefined'
      ? `${window.location.origin}${ttStatus?.callbackPath || '/api/v1/tiktok/oauth/callback'}`
      : ttStatus?.redirectUri || '';

  const handleCopyTtRedirect = async () => {
    try {
      await navigator.clipboard.writeText(activeTtRedirectUri);
      setCopiedTtUri(true);
      window.setTimeout(() => setCopiedTtUri(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  const handleSaveTikTokCreds = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ttClientKey.trim() || !ttClientSecret.trim()) return;
    setTtBusy(true);
    setTtMsg(null);
    try {
      const res = await fetch('/api/v1/tiktok/oauth/config', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          clientKey: ttClientKey.trim(),
          clientSecret: ttClientSecret.trim(),
        }),
      });
      const data = (await res.json()) as TikTokDraftsStatus & { error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not save TikTok keys');
      setTtStatus(data);
      setTtClientKey('');
      setTtClientSecret('');
      setShowTtSetup(false);
      setTtMsg('Sandbox credentials saved securely. Tap Connect TikTok Account to link your first account.');
    } catch (err) {
      setTtMsg(err instanceof Error ? err.message : 'Failed to save TikTok keys');
    } finally {
      setTtBusy(false);
    }
  };

  const handleConnectTikTokAccount = async () => {
    setTtConnecting(true);
    setTtMsg(null);
    try {
      const res = await fetch('/api/v1/tiktok/oauth/url', { credentials: 'include' });
      const data = (await res.json()) as { url?: string; error?: string };
      if (!res.ok || !data.url) throw new Error(data.error || 'Could not start TikTok login');
      const popup = window.open(data.url, 'tiktok_oauth_popup', 'width=560,height=720');
      if (!popup) {
        setTtConnecting(false);
        setTtMsg('Popup blocked — please allow popups for this site and tap Connect again.');
        return;
      }
      ttPopupRef.current = popup;
      const timer = window.setInterval(() => {
        if (popup.closed) {
          window.clearInterval(timer);
          ttPopupRef.current = null;
          setTtConnecting(false);
          void loadTikTokStatus();
        }
      }, 600);
    } catch (err) {
      setTtConnecting(false);
      setTtMsg(err instanceof Error ? err.message : 'Failed to open TikTok login');
    }
  };

  const handleDisconnectTikTok = async (openId: string) => {
    setTtMsg(null);
    try {
      const res = await fetch(`/api/v1/tiktok/accounts/${encodeURIComponent(openId)}`, { method: 'DELETE' });
      if (!res.ok) throw new Error('Could not disconnect account');
      setTtMsg('Account disconnected.');
      void loadTikTokStatus();
    } catch (err) {
      setTtMsg(err instanceof Error ? err.message : 'Disconnect failed');
    }
  };

  const handleConnectSupabase = async (e: React.FormEvent) => {
    e.preventDefault();
    setSbConnecting(true);
    setSbMsg(null);
    try {
      const payload =
        sbMode === 'token'
          ? { managementToken: sbManagementToken.trim(), projectName: sbProjectName.trim() }
          : { supabaseUrl: sbUrl.trim(), serviceRoleKey: sbServiceKey.trim() };
      const res = await fetch('/api/v1/system/connect-supabase', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const data = (await res.json()) as {
        error?: string;
        apify?: { activeTokens?: number; totalTokens?: number };
        supabase?: { connected?: boolean; schema?: string; counts?: { profiles?: number } };
        credentialsSynced?: { bufferHydrated?: boolean; tiktokHydrated?: boolean; r2Hydrated?: boolean };
      };
      if (!res.ok) throw new Error(data.error || 'Failed to connect Supabase');
      setSbManagementToken('');
      setSbServiceKey('');
      setShowSupabaseSetup(false);
      const tokenCount = data.apify?.totalTokens ?? 0;
      const profileCount = data.supabase?.counts?.profiles ?? 0;
      const extra: string[] = [];
      if (data.credentialsSynced?.bufferHydrated) extra.push('Buffer');
      if (data.credentialsSynced?.tiktokHydrated) extra.push('TikTok');
      if (data.credentialsSynced?.r2Hydrated) extra.push('Cloudflare R2');
      const extraText = extra.length > 0 ? ` + ${extra.join(', ')}` : '';
      setSbMsg(
        `Connected! Auto-loaded ${tokenCount} Apify tokens, ${profileCount} saved profiles${extraText} from Supabase.`
      );
      await Promise.all([loadBufferStatus(), loadTikTokStatus(), loadVaultStatus()]);
      if (onSupabaseConnected) {
        await onSupabaseConnected();
      } else {
        onRefreshStatus();
      }
      window.setTimeout(() => setSbMsg(null), 6000);
    } catch (err) {
      setSbMsg(err instanceof Error ? err.message : 'Failed to connect Supabase');
    } finally {
      setSbConnecting(false);
    }
  };

  const handleAddToken = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newTokenInput.trim()) return;
    setSavingToken(true);
    setTokenSaveMsg(null);
    try {
      const res = await fetch('/api/v1/system/tokens', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ token: newTokenInput.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to add token');
      setNewTokenInput('');
      setTokenSaveMsg('Apify token added successfully!');
      onRefreshStatus();
      window.setTimeout(() => setTokenSaveMsg(null), 3000);
    } catch (err) {
      setTokenSaveMsg(err instanceof Error ? err.message : 'Failed to add token');
    } finally {
      setSavingToken(false);
    }
  };

  const tokens = systemStatus?.apify.tokens || [];
  const cookies = systemStatus?.ytdlp?.cookies;
  const anyCookiesConnected = Boolean(
    cookies && (cookies.youtube?.connected || cookies.tiktok?.connected || cookies.instagram?.connected)
  );
  const studioOrigin = typeof window !== 'undefined' ? window.location.origin : 'http://localhost:3000';

  const handleCopyOrigin = async () => {
    try {
      await navigator.clipboard.writeText(studioOrigin);
      setCopiedOrigin(true);
      window.setTimeout(() => setCopiedOrigin(false), 2000);
    } catch {
      // ignore clipboard restrictions
    }
  };

  return (
    <div className="space-y-6">
      <div>
        <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">
          Studio &amp; Engine Settings
        </h1>
        <p className="text-xs text-[var(--text-muted)]">
          Direct extraction runs automatically via yt-dlp &amp; FFmpeg, powered by Apify for profile and batch scraping.
        </p>
      </div>

      {/* Direct Engine status */}
      <section className="surface-card space-y-4 rounded-xl p-4 text-xs">
        <div className="flex items-center gap-2.5">
          <Cpu className="h-4 w-4 accent-text" />
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Direct Engine Capabilities
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              yt-dlp and FFmpeg muxing engines ready for high-resolution video and audio downloads.
            </p>
          </div>
        </div>

        <div className="grid gap-3 sm:grid-cols-2">
          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
              <Cpu className="h-3.5 w-3.5" />
              <span>yt-dlp Direct Core</span>
            </div>
            <p
              className={`mt-1 font-mono text-xs font-semibold ${
                systemStatus?.ytdlp?.available
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-[var(--text-muted)]'
              }`}
            >
              {systemStatus?.ytdlp?.available
                ? `v${systemStatus.ytdlp.version} ready`
                : 'Auto-bootstraps on first run'}
            </p>
          </div>

          <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            <div className="flex items-center gap-1.5 font-semibold text-[var(--text-secondary)]">
              <Server className="h-3.5 w-3.5" />
              <span>FFmpeg Mux Engine</span>
            </div>
            <p
              className={`mt-1 font-mono text-xs font-semibold ${
                systemStatus?.ffmpeg?.available
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {systemStatus?.ffmpeg?.available
                ? `v${systemStatus.ffmpeg.version} ready`
                : 'FFmpeg unavailable'}
            </p>
          </div>
        </div>
      </section>

      {/* Supabase Cloud Persistence */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Cross-Device Cloud Sync (Supabase)
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {systemStatus?.supabase?.connected
                  ? `Connected to isolated "${systemStatus.supabase.schema}" schema · ${systemStatus.supabase.counts?.profiles ?? 0} saved profile snapshots, ${systemStatus.supabase.counts?.bookmarks ?? 0} pinned creators, ${systemStatus.supabase.counts?.downloaded ?? 0} archived items.`
                  : systemStatus?.supabase?.configured
                    ? `Supabase error: ${systemStatus.supabase.error || 'Unable to connect'}`
                    : 'Not configured yet — set SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY in server Secrets / .env to persist fetched profiles across every device and import.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            <span
              className={`rounded-md px-2 py-1 font-mono text-[11px] font-semibold ${
                systemStatus?.supabase?.connected
                  ? 'bg-emerald-500/10 text-emerald-600 dark:text-emerald-400'
                  : systemStatus?.supabase?.configured
                    ? 'bg-amber-500/10 text-amber-600 dark:text-amber-400'
                    : 'bg-[var(--bg-subtle)] text-[var(--text-muted)]'
              }`}
            >
              {systemStatus?.supabase?.connected
                ? `Synced (${systemStatus.supabase.schema})`
                : systemStatus?.supabase?.configured
                  ? 'Reconnect Needed'
                  : 'Local IndexedDB Only'}
            </span>
            {onSyncNow && (
              <button
                type="button"
                disabled={syncBusy || !systemStatus?.supabase?.configured}
                onClick={() => void onSyncNow()}
                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent)] disabled:opacity-50"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${syncBusy ? 'animate-spin' : ''}`} />
                <span>Sync Now</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => setShowSupabaseSetup((v) => !v)}
              className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              {showSupabaseSetup ? 'Hide Setup' : systemStatus?.supabase?.connected ? 'Switch Project' : 'Connect'}
            </button>
          </div>
        </div>

        {sbMsg && (
          <p
            className={`text-xs font-medium ${
              sbMsg.startsWith('Connected!') ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'
            }`}
          >
            {sbMsg}
          </p>
        )}

        {(showSupabaseSetup || !systemStatus?.supabase?.connected) && (
          <form
            onSubmit={handleConnectSupabase}
            className="space-y-3 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="font-semibold text-[var(--text-primary)]">
                Quick Connect Supabase (Auto-loads saved profiles, history &amp; Apify tokens)
              </p>
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                <button
                  type="button"
                  onClick={() => setSbMode('token')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    sbMode === 'token' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Supabase Token
                </button>
                <button
                  type="button"
                  onClick={() => setSbMode('manual')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    sbMode === 'manual' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  URL + Service Key
                </button>
              </div>
            </div>

            {sbMode === 'token' ? (
              <div className="grid gap-2 sm:grid-cols-3">
                <input
                  type="password"
                  placeholder="Supabase Personal Access Token (sbp_...)"
                  value={sbManagementToken}
                  onChange={(e) => setSbManagementToken(e.target.value)}
                  className="sm:col-span-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
                <input
                  type="text"
                  placeholder="Project name (optional)"
                  value={sbProjectName}
                  onChange={(e) => setSbProjectName(e.target.value)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
              </div>
            ) : (
              <div className="grid gap-2 sm:grid-cols-2">
                <input
                  type="url"
                  placeholder="https://your-project.supabase.co"
                  value={sbUrl}
                  onChange={(e) => setSbUrl(e.target.value)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
                <input
                  type="password"
                  placeholder="SUPABASE_SERVICE_ROLE_KEY"
                  value={sbServiceKey}
                  onChange={(e) => setSbServiceKey(e.target.value)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
                />
              </div>
            )}

            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--text-muted)]">
                Tip: Add <code className="font-mono">SUPABASE_ACCESS_TOKEN</code> (or URL + Service Role Key) once in your host’s{' '}
                <strong>Secrets</strong> so fresh GitHub imports auto-restore Apify, Buffer, TikTok &amp; Cloud Vault on boot.
              </p>
              <button
                type="submit"
                disabled={
                  sbConnecting ||
                  (sbMode === 'token' ? !sbManagementToken.trim() : !sbUrl.trim() || !sbServiceKey.trim())
                }
                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold shadow-sm disabled:opacity-50"
              >
                {sbConnecting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
                <span>{sbConnecting ? 'Connecting…' : 'Connect & Auto-Hydrate'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Cloud Video Vault Storage */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Cloud className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Cloud Video Vault (Zero Phone Storage)
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {vaultStatus
                  ? vaultStatus.activeProvider === 'r2'
                    ? `Active: Cloudflare R2 (${vaultStatus.r2.bucket}) · ${vaultStatus.counts.ready} ready · ${((vaultStatus.counts.totalBytes || 0) / (1024 * 1024)).toFixed(1)} MB stored`
                    : vaultStatus.activeProvider === 'supabase'
                      ? `Active: Private Supabase Storage (${vaultStatus.supabase.bucket}) · ${vaultStatus.counts.ready} ready · ${((vaultStatus.counts.totalBytes || 0) / (1024 * 1024)).toFixed(1)} MB stored`
                      : 'Cloud storage not ready yet — configure Cloudflare R2 or Supabase Storage.'
                  : 'Checking cloud video storage status…'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadVaultStatus()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Check
            </button>
            <button
              type="button"
              disabled={cleanupBusy}
              onClick={() => void handleCleanupPosted()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <Trash2 className="h-3.5 w-3.5" />
              {cleanupBusy ? 'Cleaning…' : 'Clean Posted (7d+)'}
            </button>
            <button
              type="button"
              onClick={() => setShowCfSetup((v) => !v)}
              className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              {showCfSetup ? 'Hide R2 Setup' : 'Configure R2'}
            </button>
          </div>
        </div>

        {cfMsg && <p className="text-[11px] font-medium text-[var(--text-primary)]">{cfMsg}</p>}

        {showCfSetup && (
          <form
            onSubmit={handleConnectCloudflare}
            className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
          >
            <div className="grid gap-2 sm:grid-cols-3">
              <input
                type="password"
                placeholder="Cloudflare API Token (server-side only)"
                value={cfToken}
                onChange={(e) => setCfToken(e.target.value)}
                className="sm:col-span-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
              <input
                type="text"
                placeholder="Bucket (mba-cloud-vault)"
                value={cfBucket}
                onChange={(e) => setCfBucket(e.target.value)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <input
                type="text"
                placeholder="Account ID (optional — auto-detected)"
                value={cfAccountId}
                onChange={(e) => setCfAccountId(e.target.value)}
                className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={cfBusy || !cfToken.trim()}
                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {cfBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Cloud className="h-3.5 w-3.5" />}
                <span>{cfBusy ? 'Verifying…' : 'Connect R2'}</span>
              </button>
            </div>
          </form>
        )}
      </section>

      {/* Multi-Account TikTok Drafts Integration */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Send className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                TikTok Accounts (Send Direct to Drafts)
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {ttStatus?.configured
                  ? `${ttStatus.accounts.length} connected account${ttStatus.accounts.length === 1 ? '' : 's'} · Keys stored server-side (${ttStatus.clientKeyMasked})`
                  : 'Add your TikTok Sandbox Client Key & Secret to send videos straight from Cloud Vault to each account’s Drafts/Inbox.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => setShowTtSetup((v) => !v)}
              className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              {showTtSetup ? 'Hide Keys' : ttStatus?.configured ? 'Update Keys' : 'Add Sandbox Keys'}
            </button>
            <button
              type="button"
              disabled={!ttStatus?.configured || ttConnecting}
              onClick={() => void handleConnectTikTokAccount()}
              className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold disabled:opacity-50"
            >
              {ttConnecting ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Send className="h-3.5 w-3.5" />}
              <span>{ttConnecting ? 'Waiting for TikTok…' : 'Connect TikTok Account'}</span>
            </button>
          </div>
        </div>

        {/* Portable Redirect URI Display */}
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
          <div className="min-w-0">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Active Callback URL (Paste into TikTok Login Kit → Redirect URI)
            </p>
            <p className="truncate font-mono text-[11px] text-[var(--text-primary)]">{activeTtRedirectUri}</p>
          </div>
          <button
            type="button"
            onClick={() => void handleCopyTtRedirect()}
            className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
          >
            {copiedTtUri ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
            <span>{copiedTtUri ? 'Copied' : 'Copy'}</span>
          </button>
        </div>

        {ttMsg && <p className="text-[11px] font-medium text-[var(--text-primary)]">{ttMsg}</p>}

        {(showTtSetup || !ttStatus?.configured) && (
          <form
            onSubmit={handleSaveTikTokCreds}
            className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
          >
            <div className="grid gap-2 sm:grid-cols-2">
              <input
                type="text"
                placeholder="TikTok Sandbox Client Key"
                value={ttClientKey}
                onChange={(e) => setTtClientKey(e.target.value)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
              <input
                type="password"
                placeholder="TikTok Sandbox Client Secret"
                value={ttClientSecret}
                onChange={(e) => setTtClientSecret(e.target.value)}
                className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
            </div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <p className="text-[11px] text-[var(--text-muted)]">
                Stored server-side only in .env and Supabase (mba.credentials) so moving hosts restores them automatically.
              </p>
              <button
                type="submit"
                disabled={ttBusy || !ttClientKey.trim() || !ttClientSecret.trim()}
                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {ttBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>{ttBusy ? 'Saving…' : 'Save Sandbox Keys'}</span>
              </button>
            </div>
          </form>
        )}

        {ttStatus && ttStatus.accounts.length > 0 && (
          <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)]">
            {ttStatus.accounts.map((acc) => (
              <div key={acc.openId} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  {acc.avatarUrl ? (
                    <img
                      src={acc.avatarUrl}
                      alt={acc.displayName}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                      {acc.displayName.slice(0, 2)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text-primary)]">{acc.displayName}</p>
                    <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                      {acc.dailySentCount}/{ttStatus.dailySoftLimit} drafts sent today
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => void handleDisconnectTikTok(acc.openId)}
                  className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-500"
                >
                  <Trash2 className="h-3 w-3" />
                  Disconnect
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Buffer Auto-Publishing (Free 3-Channel Integration) */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <Send className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Buffer Auto-Publishing (Up to 3 Free Channels)
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {bufStatus?.configured
                  ? `${bufStatus.channels.length} connected channel${bufStatus.channels.length === 1 ? '' : 's'} · Key saved server-side (${bufStatus.apiKeyMasked})`
                  : 'Connect your Buffer API key (buffer.com → Settings → API) with channels:read, posts:write & assets:write to auto-schedule TikTok & Reels.'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              onClick={() => void loadBufferStatus()}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
            >
              <RefreshCw className="h-3.5 w-3.5" />
              Refresh Channels
            </button>
            <button
              type="button"
              onClick={() => setShowBufSetup((v) => !v)}
              className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3 py-1.5 font-semibold"
            >
              {showBufSetup ? 'Hide Key Form' : bufStatus?.configured ? 'Update Buffer Key' : 'Connect Buffer API'}
            </button>
          </div>
        </div>

        {bufStatus?.error && (
          <p className="text-[11px] font-medium text-amber-600 dark:text-amber-400">{bufStatus.error}</p>
        )}
        {bufMsg && <p className="text-[11px] font-medium text-[var(--text-primary)]">{bufMsg}</p>}

        {(showBufSetup || !bufStatus?.configured) && (
          <form
            onSubmit={handleSaveBufferKey}
            className="space-y-2.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3"
          >
            <div className="flex flex-wrap items-center gap-2">
              <input
                type="password"
                placeholder="Paste Buffer API Key (Bearer token)"
                value={bufKeyInput}
                onChange={(e) => setBufKeyInput(e.target.value)}
                className="min-w-[240px] flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
              />
              <button
                type="submit"
                disabled={bufBusy || !bufKeyInput.trim()}
                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold disabled:opacity-50"
              >
                {bufBusy ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : <Check className="h-3.5 w-3.5" />}
                <span>{bufBusy ? 'Verifying…' : 'Verify & Save Key'}</span>
              </button>
              {bufStatus?.configured && (
                <button
                  type="button"
                  disabled={bufBusy}
                  onClick={() => void handleDisconnectBuffer()}
                  className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-2 text-xs font-medium text-[var(--text-secondary)] hover:border-red-500/40 hover:text-red-500"
                >
                  Disconnect
                </button>
              )}
            </div>
            <p className="text-[11px] text-[var(--text-muted)]">
              Buffer Free supports up to 3 connected channels. Enable <strong>channels:read</strong>,{' '}
              <strong>posts:write</strong>, and <strong>assets:write</strong> when creating your key in Buffer Settings.
            </p>
          </form>
        )}

        {bufStatus && bufStatus.channels.length > 0 && (
          <div className="divide-y divide-[var(--border-hairline)] overflow-hidden rounded-lg border border-[var(--border-hairline)]">
            {bufStatus.channels.map((ch) => (
              <div key={ch.id} className="flex flex-wrap items-center justify-between gap-3 px-3 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  {ch.avatar ? (
                    <img
                      src={ch.avatar}
                      alt={ch.displayName}
                      referrerPolicy="no-referrer"
                      className="h-8 w-8 rounded-full object-cover"
                    />
                  ) : (
                    <span className="flex h-8 w-8 items-center justify-center rounded-full bg-[var(--bg-subtle)] text-[11px] font-bold uppercase text-[var(--text-secondary)]">
                      {ch.service.slice(0, 2)}
                    </span>
                  )}
                  <div className="min-w-0">
                    <p className="truncate font-semibold text-[var(--text-primary)]">{ch.displayName}</p>
                    <p className="text-[11px] uppercase text-[var(--text-muted)]">
                      {ch.service} · {ch.organizationName}
                    </p>
                  </div>
                </div>
                <span
                  className={`font-mono text-[11px] font-semibold ${
                    ch.isQueuePaused ? 'text-amber-600 dark:text-amber-400' : 'text-emerald-600 dark:text-emerald-400'
                  }`}
                >
                  {ch.isQueuePaused ? 'Queue Paused' : 'Ready'}
                </span>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Appearance */}
      <section className="surface-card flex flex-wrap items-center justify-between gap-4 rounded-xl p-4">
        <div>
          <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">Appearance</h2>
          <p className="text-xs text-[var(--text-muted)]">Accent palette and light/dark color mode.</p>
        </div>
        <ThemeControls
          theme={theme}
          mode={mode}
          onThemeChange={onThemeChange}
          onModeToggle={onModeToggle}
        />
      </section>

      {/* Saved Local Output Folder */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <FolderOpen className="h-4 w-4 accent-text" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Automatic Export Format &amp; Folder
              </h2>
              <p className="text-[11px] text-[var(--text-muted)]">
                {settings.defaultDestination === 'zip'
                  ? 'Batch selections automatically bundle into one organized .zip folder ready to extract anywhere (Desktop, Videos, etc.).'
                  : folderName
                    ? `Linked subfolder: "${folderName}" · Downloads write directly inside it automatically.`
                    : fsSupported
                      ? 'Direct mode saves individual files to Downloads, or pick a dedicated subfolder (Chrome blocks root Downloads, Desktop & Documents).'
                      : 'Auto-saves straight to your browser Downloads folder with zero prompts.'}
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2">
            {folderName && (
              <button
                type="button"
                onClick={() => void onClearFolder()}
                className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                <Trash2 className="h-3.5 w-3.5" />
                Forget
              </button>
            )}
            <button
              type="button"
              disabled={!fsSupported}
              onClick={() => void onPickFolder()}
              className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 font-semibold text-[var(--text-primary)] transition hover:border-[var(--accent)] disabled:opacity-50"
            >
              <HardDrive className="h-3.5 w-3.5" />
              {folderName ? 'Change Folder' : 'Choose Folder'}
            </button>
          </div>
        </div>
      </section>

      {/* Default Overlay Texts & Automatic Mastering */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Video Processing Engine (Opt-In)
            </h2>
            <p className="text-[var(--text-muted)]">
              Inactive by default so all media downloads at 100/100 original quality with voice/audio stripped (-an). Enable only when you explicitly want remastering or overlays.
            </p>
          </div>
          {systemStatus?.ffmpeg && (
            <span
              className={`font-mono text-[11px] font-semibold ${
                systemStatus.ffmpeg.available
                  ? 'text-emerald-600 dark:text-emerald-400'
                  : 'text-amber-600 dark:text-amber-400'
              }`}
            >
              {systemStatus.ffmpeg.available
                ? `FFmpeg ${systemStatus.ffmpeg.version} ready`
                : 'FFmpeg unavailable'}
            </span>
          )}
        </div>
        <MasteringControls
          value={settings.mastering}
          onChange={(mastering) => onChangeSettings({ ...settings, mastering })}
          compact
        />
      </section>

      {/* Collapsed Advanced Studio Overrides */}
      <section className="surface-card rounded-xl p-4 text-xs">
        <button
          type="button"
          onClick={() => setShowAdvanced((v) => !v)}
          className="flex w-full items-center justify-between text-left"
        >
          <div>
            <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
              Advanced Extraction &amp; Archive Overrides
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Locked defaults: Single Organized ZIP · Media files only · Skip duplicates · Metadata-First browse.
            </p>
          </div>
          <span className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)]">
            {showAdvanced ? (
              <>
                Hide <ChevronUp className="h-3.5 w-3.5" />
              </>
            ) : (
              <>
                Show <ChevronDown className="h-3.5 w-3.5" />
              </>
            )}
          </span>
        </button>

        {showAdvanced && (
          <div className="mt-4 space-y-4 border-t border-[var(--border-hairline)] pt-4">
            <div className="grid gap-3 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="font-semibold text-[var(--text-secondary)]">Destination</span>
                <select
                  value={settings.defaultDestination}
                  onChange={(e) =>
                    onChangeSettings({ ...settings, defaultDestination: e.target.value as ExportDestination })
                  }
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="zip">Single Organized ZIP (Default)</option>
                  <option value="cloud">Cloud Video Vault (Zero Phone Storage)</option>
                  <option value="folder">Direct Individual Files</option>
                  <option value="metadata">Metadata CSV / JSON</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-[var(--text-secondary)]">YouTube Format</span>
                <select
                  value={settings.ytFormat}
                  onChange={(e) => onChangeSettings({ ...settings, ytFormat: e.target.value as YouTubeFormat })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="mp4">MP4 Video</option>
                  <option value="webm">WebM Video</option>
                  <option value="mp3">MP3 Audio</option>
                  <option value="m4a">M4A Audio</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="font-semibold text-[var(--text-secondary)]">YouTube Quality</span>
                <select
                  value={settings.ytQuality}
                  onChange={(e) => onChangeSettings({ ...settings, ytQuality: e.target.value as YouTubeQuality })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                >
                  <option value="2160p">2160p (4K)</option>
                  <option value="1440p">1440p (2K)</option>
                  <option value="1080p">1080p HD</option>
                  <option value="720p">720p HD</option>
                  <option value="480p">480p</option>
                  <option value="360p">360p</option>
                </select>
              </label>
            </div>

            <label className="block space-y-1">
              <span className="font-semibold text-[var(--text-secondary)]">Default Path Template</span>
              <select
                value={
                  PATH_TEMPLATE_PRESETS.some((p) => p.template === settings.pathTemplate)
                    ? settings.pathTemplate
                    : '__custom__'
                }
                onChange={(e) => {
                  if (e.target.value !== '__custom__') {
                    onChangeSettings({ ...settings, pathTemplate: e.target.value });
                  }
                }}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
              >
                {PATH_TEMPLATE_PRESETS.map((p) => (
                  <option key={p.id} value={p.template}>
                    {p.label} — {p.template}
                  </option>
                ))}
                <option value="__custom__">Custom: {settings.pathTemplate}</option>
              </select>
            </label>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.skipDuplicates}
                  onChange={(e) => onChangeSettings({ ...settings, skipDuplicates: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Skip already-archived items</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.prefetchMedia}
                  onChange={(e) => onChangeSettings({ ...settings, prefetchMedia: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Prefetch media streams during search</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.includeCaptions}
                  onChange={(e) => onChangeSettings({ ...settings, includeCaptions: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Include captions in metadata.json</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.includeMetadata}
                  onChange={(e) => onChangeSettings({ ...settings, includeMetadata: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Include metrics in metadata.json</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.includeCsv}
                  onChange={(e) => onChangeSettings({ ...settings, includeCsv: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Include metadata.csv</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={settings.includeThumbnails}
                  onChange={(e) => onChangeSettings({ ...settings, includeThumbnails: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Save extra cover thumbnails</span>
              </label>
            </div>
          </div>
        )}
      </section>

      {/* Optional Apify Fallback Pool */}
      <section className="surface-card space-y-3 rounded-xl p-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Server className="h-4 w-4 text-[var(--text-muted)]" />
            <div>
              <h2 className="font-display text-sm font-bold text-[var(--text-primary)]">
                Optional Apify Fallback Pool
              </h2>
              <p className="text-[11px] text-[var(--text-muted)] tabular-nums">
                {systemStatus
                  ? `${systemStatus.apify.activeTokens} active / ${systemStatus.apify.totalTokens} total tokens · Auto-synced with Supabase across devices & fresh imports`
                  : 'Loading pool status…'}
              </p>
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={poolBusy}
              onClick={onRefreshStatus}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${poolBusy ? 'animate-spin' : ''}`} />
              Refresh
            </button>
            <button
              type="button"
              disabled={poolBusy}
              onClick={onReloadPool}
              className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
            >
              Reload Vault/Env
            </button>
            <button
              type="button"
              disabled={poolBusy}
              onClick={onResetPool}
              className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Reset Cooldowns
            </button>
          </div>
        </div>

        {systemStatus?.apify.vaultError && (
          <p className="rounded-lg border border-red-300 bg-red-50 px-3 py-2 text-red-700 dark:border-red-900 dark:bg-red-950/30 dark:text-red-300">
            Vault Error: {systemStatus.apify.vaultError}
          </p>
        )}

        <form onSubmit={handleAddToken} className="flex flex-wrap items-center gap-2 pt-1">
          <input
            type="password"
            placeholder="Paste Apify API token (apify_api_...)"
            value={newTokenInput}
            onChange={(e) => setNewTokenInput(e.target.value)}
            className="flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] placeholder-[var(--text-muted)] focus:outline-none focus:ring-1 focus:ring-[var(--accent)]"
          />
          <button
            type="submit"
            disabled={savingToken || !newTokenInput.trim()}
            className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-2 text-xs font-semibold shadow-sm disabled:opacity-50"
          >
            {savingToken ? <RefreshCw className="h-3.5 w-3.5 animate-spin" /> : null}
            Add Token
          </button>
        </form>
        {tokenSaveMsg && (
          <p className={`text-xs font-medium ${tokenSaveMsg.includes('success') ? 'text-emerald-600 dark:text-emerald-400' : 'text-red-600 dark:text-red-400'}`}>
            {tokenSaveMsg}
          </p>
        )}

        {tokens.length === 0 ? (
          <p className="rounded-lg bg-[var(--bg-subtle)] p-3 text-[var(--text-muted)]">
            No Apify tokens configured in environment variables or encrypted vault.
          </p>
        ) : (
          <div className="overflow-x-auto rounded-lg border border-[var(--border-hairline)]">
            <table className="w-full border-collapse text-left text-xs">
              <thead>
                <tr className="border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[11px] text-[var(--text-muted)]">
                  <th className="px-3 py-2">#</th>
                  <th className="px-3 py-2">Token</th>
                  <th className="px-3 py-2">Status</th>
                  <th className="px-3 py-2 text-right">Success</th>
                  <th className="px-3 py-2 text-right">Fail</th>
                  <th className="px-3 py-2">Notes</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[var(--border-hairline)]">
                {tokens.map((t) => (
                  <tr key={t.index} className="tabular-nums">
                    <td className="px-3 py-2 font-mono text-[var(--text-muted)]">{t.index}</td>
                    <td className="px-3 py-2 font-mono text-[var(--text-primary)]">{t.masked}</td>
                    <td className="px-3 py-2">
                      <span
                        className={`font-semibold uppercase ${
                          t.status === 'active'
                            ? 'text-emerald-600 dark:text-emerald-400'
                            : t.status === 'cooldown'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-red-600 dark:text-red-400'
                        }`}
                      >
                        {t.status}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-right font-mono">{t.successCount}</td>
                    <td className="px-3 py-2 text-right font-mono">{t.failCount}</td>
                    <td className="max-w-[240px] truncate px-3 py-2 text-[var(--text-muted)]">
                      {t.lastError || (t.cooldownUntil && t.cooldownUntil > Date.now() ? 'In temporary cooldown' : 'Ready')}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
