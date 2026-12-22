import { ChevronDown, ChevronUp, Power, RotateCcw, ShieldCheck, SlidersHorizontal, Sparkles, VolumeX } from 'lucide-react';
import { useState } from 'react';
import type {
  BrandWatermarkPosition,
  CtaPosition,
  CtaStyle,
  MasteringAspectRatio,
  MasteringAudioDenoiseMode,
  MasteringAudioMode,
  MasteringAudioNormMode,
  MasteringCodec,
  MasteringColorGrade,
  MasteringDenoiseMode,
  MasteringFramingMode,
  MasteringOptions,
  MasteringPreset,
  MasteringProfile,
  MasteringSharpenMode,
  MasteringTransitionMode,
} from '../types/instagram';

interface MasteringControlsProps {
  value: MasteringOptions;
  onChange: (next: MasteringOptions) => void;
  compact?: boolean;
}

const PROFILES: Array<{ id: MasteringProfile; title: string; subtitle: string }> = [
  { id: 'sanitize', title: 'Clean Metadata', subtitle: 'Lossless · no tags' },
  { id: 'remaster', title: 'Pro Remaster', subtitle: 'Adaptive · sharp MP4' },
  { id: 'creative', title: 'Creative Edit', subtitle: 'Scenes · looks · overlays' },
  { id: 'social', title: 'Social Ready', subtitle: 'Reframe · compact MP4' },
];

function normalizeDisplayProfile(profile: MasteringProfile): MasteringProfile {
  if (profile === 'property-tour') return 'remaster';
  if (profile === 'remix') return 'creative';
  return profile;
}

export function MasteringControls({ value, onChange, compact = false }: MasteringControlsProps) {
  const [showAdvanced, setShowAdvanced] = useState(false);

  const isEnabled = value.enabled === true;
  const patch = (partial: Partial<MasteringOptions>) => onChange({ ...value, ...partial });
  const activeProfile = normalizeDisplayProfile(value.profile);
  const watermarkOpacityPct = Math.round((value.brandWatermarkOpacity ?? 0.45) * 100);
  const watermarkPosLabel = (value.brandWatermarkPosition || 'bottom-left').replace('-', ' ');
  const hasOverlayTexts = Boolean(
    value.brandWatermarkText?.trim() || value.ctaLine1?.trim() || value.ctaLine2?.trim() || value.overlayText?.trim()
  );

  const handleToggleEnabled = () => {
    if (isEnabled) {
      patch({
        enabled: false,
        profile: 'passthrough',
        aspectRatio: 'original',
        colorGrade: 'none',
        normalizeLoudness: false,
        stabilize: false,
        trimEdgesSec: 0,
        burnSubtitles: false,
        maxResolutionHeight: null,
        brandWatermarkEnabled: false,
        ctaEnabled: false,
      });
    } else {
      patch({
        enabled: true,
        profile: activeProfile === 'passthrough' ? 'remaster' : activeProfile,
        maxResolutionHeight: value.maxResolutionHeight ?? null,
      });
    }
  };

  const handleSelectProfile = (profile: MasteringProfile) => {
    if (profile === 'social') {
      patch({
        enabled: true,
        profile,
        aspectRatio: value.aspectRatio === 'original' ? '9:16' : value.aspectRatio,
        adaptiveAnalysis: false,
        runQa: false,
      });
      return;
    }
    if (profile === 'creative') {
      patch({
        enabled: true,
        profile,
        preserveChronology: true,
        adaptiveAnalysis: true,
        runQa: false,
      });
      return;
    }
    if (profile === 'remaster') {
      patch({
        enabled: true,
        profile,
        adaptiveAnalysis: false,
        allowPassthroughWhenClean: true,
        runQa: false,
      });
      return;
    }
    patch({ enabled: true, profile });
  };

  const handleClearTexts = () => {
    patch({
      brandWatermarkEnabled: false,
      brandWatermarkText: '',
      ctaEnabled: false,
      ctaLine1: '',
      ctaLine2: '',
      overlayText: '',
    });
  };

  const isProcessingProfile =
    isEnabled && (activeProfile === 'remaster' || activeProfile === 'creative' || activeProfile === 'social');

  return (
    <div
      className={`space-y-3 rounded-xl border p-3.5 text-xs transition ${
        isEnabled
          ? 'border-[var(--accent)] bg-[var(--accent)]/[0.04]'
          : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]/35'
      }`}
    >
      {/* Master Opt-In Toggle Header */}
      <div className="flex items-start justify-between gap-3">
        <div className="space-y-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
              <Sparkles className={`h-3.5 w-3.5 ${isEnabled ? 'accent-text' : 'text-[var(--text-muted)]'}`} />
              Video Remastering &amp; Processing
            </span>
            <span
              className={`rounded-md px-2 py-0.5 font-mono text-[10px] font-semibold uppercase tracking-wide ${
                isEnabled
                  ? 'bg-amber-500/15 text-amber-700 dark:text-amber-300'
                  : 'bg-emerald-500/15 text-emerald-700 dark:text-emerald-300'
              }`}
            >
              {isEnabled ? 'Active for this batch' : 'OFF · Inactive'}
            </span>
          </div>
          <p className="text-[11px] leading-relaxed text-[var(--text-muted)]">
            {isEnabled
              ? 'Processing is ON for this batch. Selected filters, reframing, or overlays will apply before saving.'
              : '100/100 Original Quality (-c:v copy). Videos are completely untouched with zero re-encoding, scaling, or overlays.'}
          </p>
        </div>

        <button
          type="button"
          role="switch"
          aria-checked={isEnabled}
          aria-label="Toggle video remastering and processing"
          onClick={handleToggleEnabled}
          className={`relative inline-flex h-6 w-11 shrink-0 cursor-pointer items-center rounded-full border transition ${
            isEnabled
              ? 'border-[var(--accent)] bg-[var(--accent)]'
              : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)]'
          }`}
        >
          <span
            className={`inline-flex h-4 w-4 transform items-center justify-center rounded-full bg-white shadow-sm transition ${
              isEnabled ? 'translate-x-6' : 'translate-x-1'
            }`}
          >
            <Power className={`h-2.5 w-2.5 ${isEnabled ? 'text-[var(--accent)]' : 'text-slate-400'}`} />
          </span>
        </button>
      </div>

      {/* Audio / Voice Strip Control (always visible, defaults to ON so audio is dropped to save resources) */}
      <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2">
        <label className="flex cursor-pointer items-center gap-2 font-medium text-[var(--text-primary)]">
          <input
            type="checkbox"
            checked={value.audioMode !== 'original'}
            onChange={(e) =>
              patch({
                audioMode: e.target.checked ? 'mute' : 'original',
                normalizeLoudness: e.target.checked ? false : value.normalizeLoudness,
                audioNormMode: e.target.checked ? 'off' : value.audioNormMode,
              })
            }
            className="accent-[var(--accent)]"
          />
          <VolumeX className="h-3.5 w-3.5 text-emerald-600 dark:text-emerald-400" />
          <span>Download Without Voice / Audio (-an)</span>
        </label>
        <span className="font-mono text-[10px] text-[var(--text-muted)]">
          {value.audioMode !== 'original' ? 'Audio stripped · video untouched' : 'Original audio kept'}
        </span>
      </div>

      {/* Only render Processing Profiles, Overlays & Encoding Options when explicitly toggled ON */}
      {isEnabled && (
        <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
          <div className="flex items-center justify-between gap-2">
            <span className="text-[11px] font-semibold text-[var(--text-secondary)]">Processing Mode</span>
            {hasOverlayTexts && (
              <button
                type="button"
                onClick={handleClearTexts}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-medium text-[var(--text-secondary)] transition hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw className="h-3 w-3" />
                Clear Overlays
              </button>
            )}
          </div>

          <div className={`grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
            {PROFILES.map((p) => (
              <button
                key={p.id}
                type="button"
                onClick={() => handleSelectProfile(p.id)}
                className={`rounded-lg border px-2.5 py-2 text-left transition ${
                  activeProfile === p.id
                    ? 'border-[var(--accent)] accent-soft-bg'
                    : 'border-[var(--border-hairline)] bg-[var(--bg-surface)] hover:bg-[var(--bg-subtle)]'
                }`}
              >
                <p className="font-semibold text-[var(--text-primary)]">{p.title}</p>
                <p className="text-[10px] text-[var(--text-muted)]">{p.subtitle}</p>
              </button>
            ))}
          </div>

          {isProcessingProfile && (
            <div className="flex flex-wrap gap-x-4 gap-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 px-3 py-2">
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={Boolean(value.adaptiveAnalysis)}
                  onChange={(e) => patch({ adaptiveAnalysis: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>2-pass analysis</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={value.allowPassthroughWhenClean !== false}
                  onChange={(e) => patch({ allowPassthroughWhenClean: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Lossless copy when clean</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={Boolean(value.runQa)}
                  onChange={(e) => patch({ runQa: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span className="inline-flex items-center gap-1">
                  <ShieldCheck className="h-3 w-3 text-emerald-600 dark:text-emerald-400" />
                  QA check
                </span>
              </label>
            </div>
          )}

          {/* Optional Editable Overlay Texts */}
          <div className="space-y-2.5 pt-0.5">
            <label className="block space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                Brand Watermark ({watermarkOpacityPct}% opacity · {watermarkPosLabel} · leave blank for none)
              </span>
              <input
                type="text"
                maxLength={60}
                value={value.brandWatermarkText ?? ''}
                onChange={(e) =>
                  patch({
                    brandWatermarkText: e.target.value,
                    brandWatermarkEnabled: e.target.value.trim().length > 0,
                  })
                }
                placeholder="Optional @yourhandle watermark (blank = none)"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>

            <div className="grid gap-2.5 sm:grid-cols-2">
              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Optional Title / CTA Line (after {value.ctaDelaySec ?? 1.0}s)
                </span>
                <input
                  type="text"
                  maxLength={90}
                  value={value.ctaLine1 ?? ''}
                  onChange={(e) =>
                    patch({
                      ctaLine1: e.target.value,
                      ctaEnabled: e.target.value.trim().length > 0 || Boolean(value.ctaLine2?.trim()),
                    })
                  }
                  placeholder="Optional main overlay line"
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>

              <label className="block space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                  Optional Subtitle / Subtext Line
                </span>
                <input
                  type="text"
                  maxLength={60}
                  value={value.ctaLine2 ?? ''}
                  onChange={(e) =>
                    patch({
                      ctaLine2: e.target.value,
                      ctaEnabled: e.target.value.trim().length > 0 || Boolean(value.ctaLine1?.trim()),
                    })
                  }
                  placeholder="Optional subtext line"
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
                />
              </label>
            </div>
          </div>

          {/* Advanced Encoding, Visual, Creative & Audio Settings */}
          {isProcessingProfile && (
            <div className="border-t border-[var(--border-hairline)] pt-2">
              <button
                type="button"
                onClick={() => setShowAdvanced((v) => !v)}
                className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
              >
                <SlidersHorizontal className="h-3 w-3" />
                <span>{showAdvanced ? 'Hide advanced processing settings' : 'Advanced processing settings'}</span>
                {showAdvanced ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              </button>

              {showAdvanced && (
                <div className="mt-3 space-y-3 border-t border-[var(--border-hairline)] pt-3">
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Aspect Ratio</span>
                      <select
                        value={value.aspectRatio}
                        onChange={(e) => patch({ aspectRatio: e.target.value as MasteringAspectRatio })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="original">Preserve Original Aspect</option>
                        <option value="9:16">9:16 Vertical (1080×1920)</option>
                        <option value="16:9">16:9 Widescreen (1920×1080)</option>
                        <option value="1:1">1:1 Square (1080×1080)</option>
                        <option value="4:5">4:5 Portrait (1080×1350)</option>
                      </select>
                    </label>

                    {value.aspectRatio !== 'original' && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--text-secondary)]">Reframing Fit</span>
                        <select
                          value={value.framingMode}
                          onChange={(e) => patch({ framingMode: e.target.value as MasteringFramingMode })}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="blur-pad">Ambient Blur Pad</option>
                          <option value="crop">Center Fill Crop</option>
                        </select>
                      </label>
                    )}

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Video Codec</span>
                      <select
                        value={value.codec || 'h264'}
                        onChange={(e) => patch({ codec: e.target.value as MasteringCodec })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="h264">H.264 / AVC (Universal)</option>
                        <option value="h265">H.265 / HEVC (hvc1 · Compact)</option>
                        <option value="vp9">VP9 (WebM)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Encoding Preset</span>
                      <select
                        value={value.preset || 'veryfast'}
                        onChange={(e) => patch({ preset: e.target.value as MasteringPreset })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="veryfast">Very Fast (Default)</option>
                        <option value="faster">Faster</option>
                        <option value="fast">Fast (Balanced)</option>
                        <option value="medium">Medium (Higher Efficiency)</option>
                        <option value="slow">Slow (Best Compression)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Quality (CRF)</span>
                      <select
                        value={value.crf}
                        onChange={(e) => patch({ crf: Number(e.target.value) })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value={18}>18 — High Master (Default)</option>
                        <option value={21}>21 — Crisp Web HD</option>
                        <option value={23}>23 — Fast &amp; Compact</option>
                        <option value={25}>25 — Mobile Data Saver</option>
                        <option value={27}>27 — Ultra Compact</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Max Resolution</span>
                      <select
                        value={value.maxResolutionHeight ?? ''}
                        onChange={(e) =>
                          patch({ maxResolutionHeight: e.target.value ? Number(e.target.value) : null })
                        }
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="">Original Source Resolution (100%)</option>
                        <option value={1080}>1080p HD Max</option>
                        <option value={720}>720p Compact Mobile Data</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Color Look</span>
                      <select
                        value={value.colorGrade}
                        onChange={(e) => patch({ colorGrade: e.target.value as MasteringColorGrade })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="none">Natural (Original)</option>
                        <option value="vivid">Vivid &amp; Crisp</option>
                        <option value="warm">Warm Film</option>
                        <option value="cool">Cool Studio</option>
                        <option value="noir">Noir B&amp;W</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Noise Reduction</span>
                      <select
                        value={value.denoise || 'off'}
                        onChange={(e) => patch({ denoise: e.target.value as MasteringDenoiseMode })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="off">Off (Fastest)</option>
                        <option value="auto">Auto (Only When Noisy)</option>
                        <option value="light">Light (hqdn3d)</option>
                        <option value="moderate">Moderate (hqdn3d)</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Sharpening (CAS)</span>
                      <select
                        value={value.sharpen || 'off'}
                        onChange={(e) => patch({ sharpen: e.target.value as MasteringSharpenMode })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="off">Off (Fastest)</option>
                        <option value="auto">Auto (Adaptive CAS)</option>
                        <option value="cas-light">CAS Light</option>
                        <option value="cas-crisp">CAS Crisp</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Audio Loudness</span>
                      <select
                        value={value.audioNormMode || (value.normalizeLoudness ? 'auto' : 'off')}
                        onChange={(e) =>
                          patch({
                            audioNormMode: e.target.value as MasteringAudioNormMode,
                            normalizeLoudness: e.target.value !== 'off',
                          })
                        }
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="off">Off (Audio Dropped / Fastest)</option>
                        <option value="auto">Auto Two-Pass EBU R128</option>
                        <option value="ebu-r128">Always Two-Pass (-14 LUFS)</option>
                        <option value="dynaudnorm">Dynamic Normalizer</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Audio Track</span>
                      <select
                        value={value.audioMode}
                        onChange={(e) => patch({ audioMode: e.target.value as MasteringAudioMode })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="mute">Drop Audio Completely (-an · Default)</option>
                        <option value="original">Keep Original Audio</option>
                        <option value="tempo-up">Tempo +5%</option>
                        <option value="tempo-down">Tempo -5%</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Audio Denoise</span>
                      <select
                        value={value.audioDenoise || 'off'}
                        onChange={(e) => patch({ audioDenoise: e.target.value as MasteringAudioDenoiseMode })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="off">Off</option>
                        <option value="light">Light Broadband (anlmdn)</option>
                      </select>
                    </label>

                    {activeProfile === 'creative' && (
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--text-secondary)]">Scene Transitions</span>
                        <select
                          value={value.transitionStyle || 'none'}
                          onChange={(e) => patch({ transitionStyle: e.target.value as MasteringTransitionMode })}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="none">None (Hard Cuts Preserved)</option>
                          <option value="dissolve">Dissolve</option>
                          <option value="fade">Fade</option>
                          <option value="smoothleft">Smooth Left</option>
                          <option value="smoothright">Smooth Right</option>
                        </select>
                      </label>
                    )}

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">CTA Position</span>
                      <select
                        value={value.ctaPosition || 'top-safe'}
                        onChange={(e) => patch({ ctaPosition: e.target.value as CtaPosition })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="top-safe">Top Safe Zone</option>
                        <option value="lower-safe">Lower Safe Zone</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">CTA Card Style</span>
                      <select
                        value={value.ctaStyle || 'frosted-dark'}
                        onChange={(e) => patch({ ctaStyle: e.target.value as CtaStyle })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="frosted-dark">Frosted Dark</option>
                        <option value="crisp-light">Crisp White Card</option>
                        <option value="midnight-accent">Midnight Accent</option>
                        <option value="shadow-clean">Clean Shadow Text</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Watermark Corner</span>
                      <select
                        value={value.brandWatermarkPosition || 'bottom-left'}
                        onChange={(e) => patch({ brandWatermarkPosition: e.target.value as BrandWatermarkPosition })}
                        className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                      >
                        <option value="bottom-left">Bottom Left (Reels/TikTok Safe)</option>
                        <option value="bottom-right">Bottom Right</option>
                        <option value="top-right">Top Right</option>
                        <option value="top-left">Top Left</option>
                      </select>
                    </label>

                    <label className="space-y-1">
                      <span className="text-[11px] text-[var(--text-secondary)]">Watermark Opacity</span>
                      <div className="flex items-center gap-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1">
                        <input
                          type="range"
                          min={5}
                          max={60}
                          step={1}
                          value={watermarkOpacityPct}
                          onChange={(e) => patch({ brandWatermarkOpacity: Number(e.target.value) / 100 })}
                          className="w-full accent-[var(--accent)]"
                        />
                        <span className="font-mono text-[11px] tabular-nums">{watermarkOpacityPct}%</span>
                      </div>
                    </label>
                  </div>

                  <div className="flex flex-wrap gap-x-4 gap-y-2 pt-1">
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={value.stabilize}
                        onChange={(e) => patch({ stabilize: e.target.checked })}
                        className="accent-[var(--accent)]"
                      />
                      <span>Stabilization (deshake)</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={value.burnSubtitles}
                        onChange={(e) => patch({ burnSubtitles: e.target.checked })}
                        className="accent-[var(--accent)]"
                      />
                      <span>Burn SRT captions</span>
                    </label>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
