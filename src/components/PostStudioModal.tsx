import {
  AlertTriangle,
  Calendar,
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Film,
  Loader2,
  RefreshCw,
  Send,
  ShieldCheck,
  Sparkles,
  Wand2,
  X,
} from 'lucide-react';
import { useEffect, useMemo, useRef, useState } from 'react';
import type {
  BufferStatus,
  CityMarketPreset,
  CloudVaultAsset,
  OverlayLayoutCode,
  PropertyPostPlan,
  PropertyPostStyle,
  PropertyPostType,
  TikTokDraftsStatus,
} from '../types/instagram';

interface PostStudioModalProps {
  asset: CloudVaultAsset;
  markets: CityMarketPreset[];
  bufferStatus: BufferStatus | null;
  ttStatus: TikTokDraftsStatus | null;
  onClose: () => void;
  onAssetUpdated: (updated: CloudVaultAsset) => void;
  onToast: (text: string, tone?: 'info' | 'success' | 'error') => void;
}

function toDatetimeLocalValue(ms: number): string {
  const d = new Date(ms);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function formatReadableSlot(ms: number | null | undefined): string {
  if (!ms) return '';
  return new Date(ms).toLocaleString(undefined, {
    month: 'short',
    day: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

export function PostStudioModal({
  asset,
  markets,
  bufferStatus,
  ttStatus,
  onClose,
  onAssetUpdated,
  onToast,
}: PostStudioModalProps) {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [plan, setPlan] = useState<PropertyPostPlan | null>(asset.postPlan || null);
  const [postType, setPostType] = useState<PropertyPostType>(asset.postPlan?.postType || 'standard');
  const [style, setStyle] = useState<PropertyPostStyle>(asset.postPlan?.style || 'reach_v2');
  const [intentMode, setIntentMode] = useState<'discovery' | 'second_chance'>(
    asset.postPlan?.intentMode === 'second_chance' ? 'second_chance' : 'discovery'
  );
  const [cityInput, setCityInput] = useState<string>(asset.postPlan?.city || '');
  const [neighborhood, setNeighborhood] = useState<string>(asset.postPlan?.neighborhood || '');
  const [beds, setBeds] = useState<number>(asset.postPlan?.beds || 2);
  const [baths, setBaths] = useState<number>(asset.postPlan?.baths || 2);
  const [priceInput, setPriceInput] = useState<string>(
    asset.postPlan?.priceMonthly ? String(asset.postPlan.priceMonthly) : ''
  );
  const [layout, setLayout] = useState<OverlayLayoutCode>(asset.postPlan?.layout || 'A');
  const [okcWeighted, setOkcWeighted] = useState<boolean>(false);

  const [generating, setGenerating] = useState(false);
  const [savingPlan, setSavingPlan] = useState(false);
  const [renderingVideo, setRenderingVideo] = useState(false);
  const [scheduling, setScheduling] = useState(false);
  const [previewMode, setPreviewMode] = useState<'prepared' | 'raw'>(
    asset.preparedObjectKey ? 'prepared' : 'raw'
  );

  const bufferChannels = bufferStatus?.channels || [];
  const ttAccounts = ttStatus?.accounts || [];

  const [deliveryChannel, setDeliveryChannel] = useState<'buffer' | 'tiktok_inbox'>(() => {
    if (asset.publishChannel === 'buffer' && bufferChannels.length > 0) return 'buffer';
    if (asset.publishChannel === 'tiktok_inbox' && ttAccounts.length > 0) return 'tiktok_inbox';
    return bufferChannels.length > 0 ? 'buffer' : 'tiktok_inbox';
  });

  const [selectedTargetId, setSelectedTargetId] = useState<string>(() => {
    if (asset.targetAccountId) return asset.targetAccountId;
    if (bufferChannels[0]?.id) return bufferChannels[0].id;
    return ttAccounts[0]?.openId || '';
  });

  const [scheduledDatetime, setScheduledDatetime] = useState<string>(() => {
    const fallback = Date.now() + 2 * 60 * 60 * 1000;
    return toDatetimeLocalValue(asset.scheduledFor || fallback);
  });

  const [copiedField, setCopiedField] = useState<'caption' | 'comment' | 'overlay' | null>(null);

  useEffect(() => {
    if (!plan && !generating) {
      void handleGeneratePlan(true);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [asset.id]);

  useEffect(() => {
    if (deliveryChannel === 'buffer') {
      const valid = bufferChannels.some((c) => c.id === selectedTargetId);
      if (!valid && bufferChannels[0]?.id) {
        setSelectedTargetId(bufferChannels[0].id);
      }
    } else {
      const valid = ttAccounts.some((a) => a.openId === selectedTargetId);
      if (!valid && ttAccounts[0]?.openId) {
        setSelectedTargetId(ttAccounts[0].openId);
      }
    }
  }, [deliveryChannel, bufferChannels, ttAccounts, selectedTargetId]);

  const activeVideoSrc = useMemo(() => {
    if (previewMode === 'prepared' && asset.preparedObjectKey) {
      return `${asset.streamUrl}?t=${asset.preparedAt || 1}`;
    }
    return `${asset.streamUrl}?raw=1`;
  }, [asset.streamUrl, asset.preparedObjectKey, asset.preparedAt, previewMode]);

  const handleCopy = async (text: string, field: 'caption' | 'comment' | 'overlay') => {
    try {
      await navigator.clipboard.writeText(text);
      setCopiedField(field);
      window.setTimeout(() => setCopiedField(null), 1800);
    } catch {
      onToast('Clipboard permission denied on this browser.', 'error');
    }
  };

  const handleGeneratePlan = async (autoFillBlankFields = false) => {
    setGenerating(true);
    try {
      const selectedMarket = markets.find((m) => m.city === cityInput);
      const matchedBuffer = bufferChannels.find((c) => c.id === selectedTargetId);
      const matchedTt = ttAccounts.find((a) => a.openId === selectedTargetId);
      const resolvedAccountLabel =
        (deliveryChannel === 'buffer' ? matchedBuffer?.displayName : matchedTt?.displayName) ||
        asset.targetAccountLabel ||
        undefined;

      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/generate-plan`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          accountKey: selectedTargetId || 'default',
          accountLabel: resolvedAccountLabel,
          city: autoFillBlankFields ? undefined : selectedMarket?.city || undefined,
          state: autoFillBlankFields ? undefined : selectedMarket?.state || undefined,
          neighborhood: neighborhood.trim(),
          beds: autoFillBlankFields ? undefined : beds,
          baths: autoFillBlankFields ? undefined : baths,
          priceMonthly: !autoFillBlankFields && priceInput.trim() ? Number(priceInput) : undefined,
          postType,
          style,
          intentMode,
          layout: autoFillBlankFields ? undefined : layout,
          okcWeighted,
          burnOverlay: plan?.burnOverlay ?? true,
          muteAudio: plan?.muteAudio ?? false,
          refreshFingerprint: plan?.refreshFingerprint ?? true,
          trimStartSec: plan?.trimStartSec ?? 0,
          trimEndSec: plan?.trimEndSec ?? null,
          coverOffsetMs: plan?.coverOffsetMs ?? 3000,
          speedFactor: plan?.speedFactor ?? 1.04,
          zoomCropFactor: plan?.zoomCropFactor ?? 1.05,
          mirrorVideo: plan?.mirrorVideo ?? false,
          audioRemixMode: plan?.audioRemixMode || (plan?.muteAudio ? 'mute' : 'library_music'),
        }),
      });
      const data = (await res.json()) as {
        plan?: PropertyPostPlan;
        suggestedSlotMs?: number;
        asset?: CloudVaultAsset;
        error?: string;
      };
      if (!res.ok || !data.plan) throw new Error(data.error || 'Could not generate post plan.');
      setPlan(data.plan);
      if (data.plan.intentMode) setIntentMode(data.plan.intentMode);
      setCityInput(data.plan.city);
      setBeds(data.plan.beds);
      setBaths(data.plan.baths);
      setPriceInput(String(data.plan.priceMonthly));
      setLayout(data.plan.layout);
      if (data.suggestedSlotMs && !asset.scheduledFor) {
        setScheduledDatetime(toDatetimeLocalValue(data.suggestedSlotMs));
      }
      if (data.asset) onAssetUpdated(data.asset);
      if (!autoFillBlankFields) onToast(`Generated rotated ${data.plan.city} post.`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Failed to generate post.', 'error');
    } finally {
      setGenerating(false);
    }
  };

  const handleSavePlanEdits = async (rebuildFromMeta = false) => {
    if (!plan) return;
    setSavingPlan(true);
    try {
      const selectedMarket = markets.find((m) => m.city === cityInput);
      const nextDraft: PropertyPostPlan = {
        ...plan,
        postType,
        style,
        intentMode,
        city: selectedMarket?.city || cityInput || plan.city,
        state: selectedMarket?.state || plan.state,
        neighborhood: neighborhood.trim(),
        beds,
        baths,
        priceMonthly: Number(priceInput) || plan.priceMonthly,
        layout,
      };

      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/plan`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan: nextDraft, rebuildFromMeta }),
      });
      const data = (await res.json()) as {
        plan?: PropertyPostPlan;
        asset?: CloudVaultAsset;
        error?: string;
      };
      if (!res.ok || !data.plan) throw new Error(data.error || 'Could not save edits.');
      setPlan(data.plan);
      if (data.asset) onAssetUpdated(data.asset);
      onToast(rebuildFromMeta ? 'Rebuilt caption & overlays.' : 'Saved post edits.', 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Save failed.', 'error');
    } finally {
      setSavingPlan(false);
    }
  };

  const handleRenderVideo = async () => {
    if (!plan) return;
    setRenderingVideo(true);
    try {
      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/prepare-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ plan }),
      });
      const data = (await res.json()) as {
        asset?: CloudVaultAsset;
        durationSec?: number;
        preparedBytes?: number;
        error?: string;
      };
      if (!res.ok || !data.asset) throw new Error(data.error || 'Video render failed.');
      onAssetUpdated(data.asset);
      if (data.asset.postPlan) setPlan(data.asset.postPlan);
      setPreviewMode('prepared');
      const mb = ((data.preparedBytes || 0) / (1024 * 1024)).toFixed(1);
      onToast(`Rendered 1080x1920 clip (${data.durationSec}s, ${mb} MB).`, 'success');
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'FFmpeg render failed.', 'error');
    } finally {
      setRenderingVideo(false);
    }
  };

  const handleSchedulePost = async (forceBypassCompliance = false) => {
    if (!plan) return;
    if (!selectedTargetId) {
      onToast('Connect or select a target Buffer channel or TikTok account first.', 'error');
      return;
    }
    const dueMs = new Date(scheduledDatetime).getTime();
    if (!Number.isFinite(dueMs) || dueMs < Date.now() + 60_000) {
      onToast('Pick a scheduled time at least 2 minutes from now.', 'error');
      return;
    }

    setScheduling(true);
    try {
      const matchedBuffer = bufferChannels.find((c) => c.id === selectedTargetId);
      const matchedTt = ttAccounts.find((a) => a.openId === selectedTargetId);
      const targetLabel =
        deliveryChannel === 'buffer'
          ? matchedBuffer
            ? `${matchedBuffer.displayName} (${matchedBuffer.service})`
            : 'Buffer'
          : matchedTt?.displayName || 'TikTok';

      const res = await fetch(`/api/v1/vault/assets/${encodeURIComponent(asset.id)}/schedule`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          channel: deliveryChannel,
          targetId: selectedTargetId,
          targetLabel,
          organizationId: matchedBuffer?.organizationId,
          dueAtMs: dueMs,
          forceBypassCompliance,
          plan,
        }),
      });
      const data = (await res.json()) as { asset?: CloudVaultAsset; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not schedule post.');
      if (data.asset) onAssetUpdated(data.asset);
      onToast(
        deliveryChannel === 'buffer'
          ? `Scheduled auto-post to ${targetLabel} for ${formatReadableSlot(dueMs)}.`
          : `Queued for TikTok Inbox dispatch on ${formatReadableSlot(dueMs)}.`,
        'success'
      );
      onClose();
    } catch (err) {
      onToast(err instanceof Error ? err.message : 'Scheduling failed.', 'error');
    } finally {
      setScheduling(false);
    }
  };

  const handleSetCoverFromVideo = () => {
    if (!videoRef.current || !plan) return;
    const ms = Math.max(0, Math.round(videoRef.current.currentTime * 1000));
    setPlan({ ...plan, coverOffsetMs: ms });
    onToast(`Cover frame set at ${(ms / 1000).toFixed(1)}s.`, 'info');
  };

  const availableCities = useMemo(() => {
    if (postType === 'executive') return markets.filter((m) => m.executiveAllowed);
    return markets;
  }, [markets, postType]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-2 sm:p-4"
      onClick={onClose}
    >
      <div
        className="surface-card flex max-h-[94vh] w-full max-w-5xl flex-col overflow-hidden rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between gap-3 border-b border-[var(--border-hairline)] px-4 py-3">
          <div className="min-w-0">
            <h2 className="truncate font-display text-sm font-bold text-[var(--text-primary)]">
              Property Post Studio — @{asset.owner} · {asset.shortcode}
            </h2>
            <p className="text-[11px] text-[var(--text-muted)]">
              Edit video, burn Reach v2 overlays, verify rules, and schedule Buffer auto-posting or TikTok Inbox.
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close Post Studio"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        {/* Body */}
        <div className="grid flex-1 gap-5 overflow-y-auto p-4 lg:grid-cols-[340px_1fr]">
          {/* Left Column: Video Preview + FFmpeg Controls */}
          <div className="space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-0.5 text-[11px]">
                <button
                  type="button"
                  disabled={!asset.preparedObjectKey}
                  onClick={() => setPreviewMode('prepared')}
                  className={`rounded-md px-2.5 py-1 font-medium transition disabled:opacity-40 ${
                    previewMode === 'prepared' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Prepared MP4
                </button>
                <button
                  type="button"
                  onClick={() => setPreviewMode('raw')}
                  className={`rounded-md px-2.5 py-1 font-medium transition ${
                    previewMode === 'raw' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                  }`}
                >
                  Raw Clip
                </button>
              </div>
              {asset.preparedObjectKey && (
                <span className="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">
                  Rendered
                </span>
              )}
            </div>

            <div className="relative overflow-hidden rounded-xl border border-[var(--border-hairline)] bg-black">
              <video
                ref={videoRef}
                key={activeVideoSrc}
                src={activeVideoSrc}
                controls
                playsInline
                className="aspect-[9/16] max-h-[420px] w-full object-contain"
              />
            </div>

            {plan && (
              <div className="space-y-2.5 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 text-xs">
                <div className="flex items-center justify-between gap-2">
                  <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                    <Film className="h-3.5 w-3.5 accent-text" />
                    Video Prep &amp; Cut
                  </span>
                  <button
                    type="button"
                    onClick={handleSetCoverFromVideo}
                    className="rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    Cover = {((plan.coverOffsetMs || 0) / 1000).toFixed(1)}s
                  </button>
                </div>

                <div className="grid grid-cols-2 gap-2">
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium text-[var(--text-muted)]">Trim Start (sec)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={plan.trimStartSec}
                      onChange={(e) => setPlan({ ...plan, trimStartSec: Math.max(0, Number(e.target.value) || 0) })}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                  <label className="space-y-1">
                    <span className="text-[10px] font-medium text-[var(--text-muted)]">Trim End (sec, 0=full)</span>
                    <input
                      type="number"
                      min={0}
                      step={0.5}
                      value={plan.trimEndSec ?? ''}
                      placeholder="15"
                      onChange={(e) => {
                        const v = Number(e.target.value);
                        setPlan({ ...plan, trimEndSec: v > 0 ? v : null });
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] tabular-nums"
                    />
                  </label>
                </div>

                <div className="space-y-2 pt-1 text-[11px]">
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[var(--text-secondary)]">Burn 2-block safe overlay</span>
                    <input
                      type="checkbox"
                      checked={plan.burnOverlay}
                      onChange={(e) => setPlan({ ...plan, burnOverlay: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[var(--text-secondary)]">Originality Shield (1.05× crop · 1.04× pace)</span>
                    <input
                      type="checkbox"
                      checked={plan.refreshFingerprint}
                      onChange={(e) =>
                        setPlan({
                          ...plan,
                          refreshFingerprint: e.target.checked,
                          speedFactor: e.target.checked ? plan.speedFactor || 1.04 : 1,
                          zoomCropFactor: e.target.checked ? plan.zoomCropFactor || 1.05 : 1,
                        })
                      }
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                  </label>
                  <label className="flex items-center justify-between gap-2 cursor-pointer">
                    <span className="text-[var(--text-secondary)]">Mirror horizontal flip</span>
                    <input
                      type="checkbox"
                      checked={Boolean(plan.mirrorVideo)}
                      onChange={(e) => setPlan({ ...plan, mirrorVideo: e.target.checked })}
                      className="h-3.5 w-3.5 accent-[var(--accent)]"
                    />
                  </label>
                  <label className="block space-y-1">
                    <span className="text-[10px] font-medium text-[var(--text-muted)]">Audio Originality</span>
                    <select
                      value={plan.audioRemixMode || (plan.muteAudio ? 'mute' : 'library_music')}
                      onChange={(e) => {
                        const mode = e.target.value as 'library_music' | 'original' | 'unique_remix' | 'mute';
                        setPlan({
                          ...plan,
                          audioRemixMode: mode,
                          muteAudio: mode === 'mute',
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-[11px] text-[var(--text-primary)]"
                    >
                      <option value="library_music">Curated Royalty-Free Music (Recommended)</option>
                      <option value="unique_remix">Unique Audio Remix (+1.8% pitch/tempo)</option>
                      <option value="mute">Mute Audio (Add Trending Sound)</option>
                      <option value="original">Original Audio (Tempo-synced)</option>
                    </select>
                  </label>
                </div>

                <button
                  type="button"
                  disabled={renderingVideo}
                  onClick={() => void handleRenderVideo()}
                  className="accent-btn flex w-full items-center justify-center gap-1.5 rounded-lg px-3 py-2 text-xs font-semibold disabled:opacity-60"
                >
                  {renderingVideo ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" />
                      <span>Rendering 1080×1920…</span>
                    </>
                  ) : (
                    <>
                      <Wand2 className="h-3.5 w-3.5" />
                      <span>Render &amp; Preview Video</span>
                    </>
                  )}
                </button>
              </div>
            )}
          </div>

          {/* Right Column: Post Composer, Manual Edit & Schedule */}
          <div className="space-y-4 text-xs">
            {/* Generator Bar */}
            <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                  <Sparkles className="h-3.5 w-3.5 accent-text" />
                  Choice Properties Reach v2 Composer
                </span>
                <div className="flex items-center gap-1.5">
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void handleGeneratePlan(true)}
                    className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-50"
                  >
                    {generating ? <Loader2 className="h-3 w-3 animate-spin" /> : <RefreshCw className="h-3 w-3" />}
                    <span>Auto-Rotate Next</span>
                  </button>
                  <button
                    type="button"
                    disabled={generating}
                    onClick={() => void handleGeneratePlan(false)}
                    className="accent-btn inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-50"
                  >
                    <span>Generate From Fields</span>
                  </button>
                </div>
              </div>

              <div className="grid gap-2 sm:grid-cols-2 lg:grid-cols-4">
                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Post Type</span>
                  <select
                    value={postType}
                    onChange={(e) => setPostType(e.target.value as PropertyPostType)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="standard">Standard</option>
                    <option value="reach">Reach</option>
                    <option value="executive">Executive (OKC / Charlotte)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Intent Strategy</span>
                  <select
                    value={intentMode}
                    onChange={(e) => setIntentMode(e.target.value as 'discovery' | 'second_chance')}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="discovery">Discovery (Broad FYP)</option>
                    <option value="second_chance">Second-Chance (Flexible Screening)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Caption Style</span>
                  <select
                    value={style}
                    onChange={(e) => setStyle(e.target.value as PropertyPostStyle)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="reach_v2">Reach v2 Clean (Recommended)</option>
                    <option value="emoji_c">Variant C (Emojis)</option>
                    <option value="facebook_stripped">Facebook Reels (Stripped)</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Layout Cycle</span>
                  <select
                    value={layout}
                    onChange={(e) => setLayout(e.target.value as OverlayLayoutCode)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="A">A — Price First</option>
                    <option value="B">B — City First</option>
                    <option value="C">C — Question First</option>
                    <option value="D">D — Keyword First</option>
                    <option value="E">E — Specs & Rent</option>
                    <option value="F">F — Banner City</option>
                  </select>
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-5">
                <label className="sm:col-span-2 space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Market City</span>
                  <select
                    value={cityInput}
                    onChange={(e) => setCityInput(e.target.value)}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    {availableCities.map((m) => (
                      <option key={`${m.city}-${m.state}`} value={m.city}>
                        {m.city}, {m.state}
                      </option>
                    ))}
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Beds</span>
                  <select
                    value={beds}
                    onChange={(e) => setBeds(Number(e.target.value))}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value={2}>2 Bed</option>
                    <option value={3}>3 Bed</option>
                    <option value={4}>4 Bed</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Baths</span>
                  <select
                    value={baths}
                    onChange={(e) => setBaths(Number(e.target.value))}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value={1}>1 Bath</option>
                    <option value={2}>2 Bath</option>
                    <option value={3}>3 Bath</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[10px] font-medium text-[var(--text-muted)]">Monthly Rent ($)</span>
                  <input
                    type="number"
                    min={400}
                    step={25}
                    value={priceInput}
                    onChange={(e) => setPriceInput(e.target.value)}
                    placeholder="Auto"
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] tabular-nums"
                  />
                </label>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2">
                <input
                  type="text"
                  value={neighborhood}
                  onChange={(e) => setNeighborhood(e.target.value)}
                  placeholder="Verified neighborhood (optional — e.g. Midtown)"
                  className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
                <label className="inline-flex items-center gap-1.5 text-[11px] text-[var(--text-secondary)] cursor-pointer">
                  <input
                    type="checkbox"
                    checked={okcWeighted}
                    onChange={(e) => setOkcWeighted(e.target.checked)}
                    className="h-3.5 w-3.5 accent-[var(--accent)]"
                  />
                  Weight OKC 3×
                </label>
                <button
                  type="button"
                  disabled={savingPlan || !plan}
                  onClick={() => void handleSavePlanEdits(true)}
                  className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  Apply Field Changes
                </button>
              </div>
            </div>

            {plan && (
              <>
                {/* Overlay Text Editors */}
                <div className="grid gap-3 sm:grid-cols-2">
                  <div className="space-y-1">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-secondary)]">Video Top Hook (0.0s)</span>
                      <button
                        type="button"
                        onClick={() => void handleCopy(plan.overlayBlock, 'overlay')}
                        className="inline-flex items-center gap-1 text-[11px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                      >
                        {copiedField === 'overlay' ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                        Copy Block
                      </button>
                    </div>
                    <textarea
                      rows={3}
                      value={plan.overlayTopLines.join('\n')}
                      onChange={(e) => {
                        const top = e.target.value.split('\n');
                        setPlan({
                          ...plan,
                          overlayTopLines: top,
                          overlayBlock: [...top, '', ...plan.overlayBottomLines].join('\n'),
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>

                  <div className="space-y-1">
                    <span className="font-semibold text-[var(--text-secondary)]">Video Bottom Safe CTA</span>
                    <textarea
                      rows={3}
                      value={plan.overlayBottomLines.join('\n')}
                      onChange={(e) => {
                        const bottom = e.target.value.split('\n');
                        setPlan({
                          ...plan,
                          overlayBottomLines: bottom,
                          overlayBlock: [...plan.overlayTopLines, '', ...bottom].join('\n'),
                        });
                      }}
                      className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 font-mono text-[11px] text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                    />
                  </div>
                </div>

                {/* Main Caption & Hashtags */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      Post Caption (TikTok / Buffer Auto-Post)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(plan.fullCaption, 'caption')}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      {copiedField === 'caption' ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                      {copiedField === 'caption' ? 'Copied' : 'Copy Caption'}
                    </button>
                  </div>
                  <textarea
                    rows={4}
                    value={plan.fullCaption}
                    onChange={(e) => {
                      const text = e.target.value;
                      const foundTags = text.match(/#[A-Za-z0-9_]+/g) || plan.hashtags;
                      setPlan({ ...plan, fullCaption: text, hashtags: foundTags });
                    }}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                {/* Pinned Comment */}
                <div className="space-y-1">
                  <div className="flex items-center justify-between">
                    <span className="font-semibold text-[var(--text-secondary)]">
                      First Pinned Comment (Eviction / Second-Chance Safe Zone)
                    </span>
                    <button
                      type="button"
                      onClick={() => void handleCopy(plan.pinnedComment, 'comment')}
                      className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-primary)] hover:border-[var(--accent)]"
                    >
                      {copiedField === 'comment' ? <Check className="h-3 w-3 text-emerald-500" /> : <Copy className="h-3 w-3" />}
                      {copiedField === 'comment' ? 'Copied' : 'Copy Comment'}
                    </button>
                  </div>
                  <textarea
                    rows={2}
                    value={plan.pinnedComment}
                    onChange={(e) => setPlan({ ...plan, pinnedComment: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-2.5 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                  />
                </div>

                {/* Safety Gate & Compliance Check + Save Edits */}
                {plan.safetyReport && (
                  <div
                    className={`flex items-start gap-2 rounded-xl border px-3 py-2 text-[11px] ${
                      plan.safetyReport.quarantined
                        ? 'border-red-500/40 bg-red-500/10 text-red-800 dark:text-red-300'
                        : 'border-sky-500/35 bg-sky-500/10 text-sky-900 dark:text-sky-200'
                    }`}
                  >
                    <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0" />
                    <div className="space-y-0.5">
                      <p className="font-semibold">
                        {plan.safetyReport.quarantined
                          ? `Safety Gate Quarantined: ${
                              plan.safetyReport.visionBlockedReason ||
                              plan.safetyReport.notes[0] ||
                              'Realtor card or short duration'
                            }`
                          : `Safety Shield Verified${
                              plan.safetyReport.outroDetected && plan.safetyReport.outroCutSec
                                ? ` · Outro trimmed @ ${plan.safetyReport.outroCutSec.toFixed(1)}s`
                                : ''
                            }${plan.safetyReport.audioAction === 'muted_speech_guard' ? ' · Speech muted' : ''}${
                              plan.safetyReport.coverOpeningLowerThird ? ' · Intro card shielded' : ''
                            }`}
                      </p>
                      {plan.safetyReport.notes.length > 0 && (
                        <p className="text-[10px] opacity-85">{plan.safetyReport.notes.join(' · ')}</p>
                      )}
                    </div>
                  </div>
                )}

                <div
                  className={`flex flex-wrap items-start justify-between gap-2 rounded-xl border px-3 py-2.5 ${
                    plan.compliancePassed
                      ? 'border-emerald-500/35 bg-emerald-500/10 text-emerald-800 dark:text-emerald-300'
                      : 'border-amber-500/40 bg-amber-500/10 text-amber-800 dark:text-amber-300'
                  }`}
                >
                  <div className="flex items-start gap-2 min-w-0 flex-1">
                    {plan.compliancePassed ? (
                      <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0" />
                    ) : (
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                    )}
                    <div className="space-y-0.5 text-[11px]">
                      <p className="font-semibold">
                        {plan.compliancePassed
                          ? `Compliance Passed · Location Signal: ${plan.locationTag}${plan.geoPod ? ` (${plan.geoPod})` : ''}`
                          : `${plan.complianceIssues.length} Rule Check(s) Need Attention`}
                      </p>
                      {!plan.compliancePassed && (
                        <ul className="list-disc pl-4 space-y-0.5">
                          {plan.complianceIssues.map((iss, idx) => (
                            <li key={idx}>{iss}</li>
                          ))}
                        </ul>
                      )}
                    </div>
                  </div>
                  <button
                    type="button"
                    disabled={savingPlan}
                    onClick={() => void handleSavePlanEdits(false)}
                    className="shrink-0 rounded-lg border border-current/25 bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                  >
                    {savingPlan ? 'Saving…' : 'Save & Re-check'}
                  </button>
                </div>

                {/* Delivery & Schedule */}
                <div className="rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <span className="font-semibold text-[var(--text-primary)] flex items-center gap-1.5">
                      <Calendar className="h-3.5 w-3.5 accent-text" />
                      Schedule &amp; Auto-Publish
                    </span>

                    <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] p-0.5 text-[11px]">
                      <button
                        type="button"
                        onClick={() => setDeliveryChannel('buffer')}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          deliveryChannel === 'buffer' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        Buffer Auto-Post ({bufferChannels.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => setDeliveryChannel('tiktok_inbox')}
                        className={`rounded-md px-2.5 py-1 font-medium transition ${
                          deliveryChannel === 'tiktok_inbox' ? 'accent-btn' : 'text-[var(--text-secondary)]'
                        }`}
                      >
                        TikTok Inbox ({ttAccounts.length})
                      </button>
                    </div>
                  </div>

                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[10px] font-medium text-[var(--text-muted)]">
                        {deliveryChannel === 'buffer' ? 'Buffer Account / Channel' : 'TikTok Connected Account'}
                      </span>
                      <select
                        value={selectedTargetId}
                        onChange={(e) => setSelectedTargetId(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs text-[var(--text-primary)]"
                      >
                        {deliveryChannel === 'buffer' ? (
                          bufferChannels.length === 0 ? (
                            <option value="">No Buffer channels — add key in Settings</option>
                          ) : (
                            bufferChannels.map((ch) => (
                              <option key={ch.id} value={ch.id}>
                                {ch.displayName} ({ch.service})
                              </option>
                            ))
                          )
                        ) : ttAccounts.length === 0 ? (
                          <option value="">No TikTok accounts — connect in Settings</option>
                        ) : (
                          ttAccounts.map((acc) => (
                            <option key={acc.openId} value={acc.openId}>
                              {acc.displayName} ({acc.dailySentCount}/{ttStatus?.dailySoftLimit ?? 5} today)
                            </option>
                          ))
                        )}
                      </select>
                    </label>

                    <label className="space-y-1">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[10px] font-medium text-[var(--text-muted)]">
                          Publish Time (US Central 9:30 AM – 9:30 PM, Max 5/Day)
                        </span>
                        <button
                          type="button"
                          onClick={() => {
                            if (!selectedTargetId) return;
                            void fetch(`/api/v1/studio/next-slot?targetId=${encodeURIComponent(selectedTargetId)}`)
                              .then((r) => (r.ok ? r.json() : null))
                              .then((d: { dueAtMs?: number } | null) => {
                                if (d?.dueAtMs) setScheduledDatetime(toDatetimeLocalValue(d.dueAtMs));
                              })
                              .catch(() => {});
                          }}
                          className="text-[10px] font-semibold accent-text hover:underline"
                        >
                          Auto-Slot
                        </button>
                      </div>
                      <input
                        type="datetime-local"
                        value={scheduledDatetime}
                        onChange={(e) => setScheduledDatetime(e.target.value)}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] tabular-nums"
                      />
                    </label>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                    <p className="text-[11px] text-[var(--text-muted)] flex items-center gap-1">
                      <Clock className="h-3 w-3 shrink-0" />
                      {deliveryChannel === 'buffer'
                        ? 'Uploads clip + caption + cover frame to Buffer schedule automatically.'
                        : 'Dispatches to TikTok Drafts at this time so you can add Pin + trending sound.'}
                    </p>

                    <button
                      type="button"
                      disabled={scheduling || !selectedTargetId}
                      onClick={() => void handleSchedulePost(false)}
                      className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-xs font-semibold shadow-sm disabled:opacity-50 whitespace-nowrap"
                    >
                      {scheduling ? (
                        <>
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          <span>Scheduling…</span>
                        </>
                      ) : (
                        <>
                          <Send className="h-3.5 w-3.5" />
                          <span>
                            {deliveryChannel === 'buffer' ? 'Schedule on Buffer' : 'Schedule TikTok Inbox'}
                          </span>
                        </>
                      )}
                    </button>
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      </div>
    </div>
  );
}
