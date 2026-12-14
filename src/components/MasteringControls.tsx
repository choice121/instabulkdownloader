import { ChevronDown, ChevronUp, RotateCcw, Sparkles } from 'lucide-react';
import { useState } from 'react';
import type {
  CtaPosition,
  CtaStyle,
  MasteringAspectRatio,
  MasteringAudioMode,
  MasteringColorGrade,
  MasteringFramingMode,
  MasteringOptions,
  MasteringProfile,
} from '../types/instagram';

interface MasteringControlsProps {
  value: MasteringOptions;
  onChange: (next: MasteringOptions) => void;
  compact?: boolean;
}

const PROFILES: Array<{ id: MasteringProfile; title: string; subtitle: string }> = [
  { id: 'passthrough', title: 'Original', subtitle: 'Raw source stream' },
  { id: 'sanitize', title: 'Clean Metadata', subtitle: 'Instant strip · 0 re-encode' },
  { id: 'remaster', title: 'Remaster', subtitle: 'CFR · -14 LUFS loudness' },
  { id: 'remix', title: 'Stealth Remaster', subtitle: 'Lossless look · fresh DNA' },
  { id: 'property-tour', title: 'Property Tour Pro', subtitle: 'Scene hook · Gimbal · HDR' },
];

export function MasteringControls({ value, onChange, compact = false }: MasteringControlsProps) {
  const [showTechnical, setShowTechnical] = useState(false);

  const patch = (partial: Partial<MasteringOptions>) => onChange({ ...value, ...partial });
  const watermarkOpacityPct = Math.round((value.brandWatermarkOpacity ?? 0.14) * 100);
  const hasOverlayTexts = Boolean(
    value.brandWatermarkText?.trim() || value.ctaLine1?.trim() || value.ctaLine2?.trim()
  );

  const handleClearTexts = () => {
    patch({
      brandWatermarkEnabled: false,
      brandWatermarkText: '',
      ctaEnabled: false,
      ctaLine1: '',
      ctaLine2: '',
    });
  };

  return (
    <div className="space-y-3 rounded-xl border border-[var(--border-hairline)] p-3.5 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div>
          <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
            <Sparkles className="h-3.5 w-3.5 accent-text" />
            Property Tour Pro &amp; Automatic Stealth Remaster
          </span>
          <p className="mt-0.5 text-[11px] text-[var(--text-muted)]">
            Auto-runs on every download: scene hook reorder · gimbal push-in · HDR pop · un-mirrored crisp detail · independent pitch/tempo · -14 LUFS audio.
          </p>
        </div>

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

      {/* Optional Editable Overlay Texts (Blank = Pure Stealth Remaster) */}
      <div className="space-y-2.5 pt-1">
        <label className="block space-y-1">
          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
            Optional Timed Brand Watermark ({watermarkOpacityPct}% fade · leave blank for pure clean video)
          </span>
          <input
            type="text"
            maxLength={60}
            value={value.brandWatermarkText ?? ''}
            onChange={(e) => patch({ brandWatermarkText: e.target.value, brandWatermarkEnabled: e.target.value.trim().length > 0 })}
            placeholder="Optional @yourhandle watermark (blank = none)"
            className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
          />
        </label>

        <div className="grid gap-2.5 sm:grid-cols-2">
          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Optional Viewer CTA Main Line (after {value.ctaDelaySec ?? 1.2}s)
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
              placeholder="Optional hook / CTA line (blank = none)"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>

          <label className="block space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">
              Optional Viewer CTA Subtext Line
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
              placeholder="Optional subtext (blank = none)"
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
            />
          </label>
        </div>
      </div>

      {/* Optional Collapsed Technical Overrides */}
      <div className="border-t border-[var(--border-hairline)] pt-2">
        <button
          type="button"
          onClick={() => setShowTechnical((v) => !v)}
          className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
        >
          {showTechnical ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
          <span>{showTechnical ? 'Hide automatic pipeline settings' : 'View automatic pipeline settings'}</span>
        </button>

        {showTechnical && (
          <div className="mt-3 space-y-3 border-t border-[var(--border-hairline)] pt-3">
            <div className={`grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-5' : 'grid-cols-2'}`}>
              {PROFILES.map((p) => (
                <button
                  key={p.id}
                  type="button"
                  onClick={() => patch({ profile: p.id })}
                  className={`rounded-lg border px-2.5 py-2 text-left transition ${
                    value.profile === p.id
                      ? 'border-[var(--accent)] accent-soft-bg'
                      : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                  }`}
                >
                  <p className="font-semibold text-[var(--text-primary)]">{p.title}</p>
                  <p className="text-[10px] text-[var(--text-muted)]">{p.subtitle}</p>
                </button>
              ))}
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="flex cursor-pointer items-center justify-between gap-2 rounded-lg border border-[var(--border-hairline)] px-2.5 py-2">
                <span>Timed Brand Watermark</span>
                <input
                  type="checkbox"
                  checked={Boolean(value.brandWatermarkEnabled)}
                  onChange={(e) => patch({ brandWatermarkEnabled: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
              </label>
              <label className="space-y-1 rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Watermark Opacity</span>
                  <span className="font-mono font-semibold tabular-nums">{watermarkOpacityPct}%</span>
                </div>
                <input
                  type="range"
                  min={5}
                  max={35}
                  step={1}
                  value={watermarkOpacityPct}
                  onChange={(e) => patch({ brandWatermarkOpacity: Number(e.target.value) / 100 })}
                  className="w-full accent-[var(--accent)]"
                />
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-3">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">CTA Safe Zone</span>
                <select
                  value={value.ctaPosition || 'auto'}
                  onChange={(e) => patch({ ctaPosition: e.target.value as CtaPosition })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="auto">Auto Rotate Top/Lower</option>
                  <option value="top-safe">Top Safe Zone</option>
                  <option value="lower-safe">Lower Safe Zone</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">CTA Card Style</span>
                <select
                  value={value.ctaStyle || 'auto'}
                  onChange={(e) => patch({ ctaStyle: e.target.value as CtaStyle })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="auto">Auto Vary Styles</option>
                  <option value="frosted-dark">Frosted Dark</option>
                  <option value="crisp-light">Crisp White Card</option>
                  <option value="midnight-accent">Midnight Accent</option>
                  <option value="shadow-clean">Clean Shadow Text</option>
                </select>
              </label>
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">CTA Delay</span>
                <select
                  value={value.ctaDelaySec ?? 1.2}
                  onChange={(e) => patch({ ctaDelaySec: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value={0}>Immediate (0s)</option>
                  <option value={1.2}>After 1.2s</option>
                  <option value={2.5}>After 2.5s</option>
                </select>
              </label>
            </div>

            <div className="grid gap-2 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Aspect Ratio</span>
                <select
                  value={value.aspectRatio}
                  onChange={(e) => patch({ aspectRatio: e.target.value as MasteringAspectRatio })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="original">Keep Original + Micro-Crop</option>
                  <option value="9:16">9:16 Vertical (1080x1920)</option>
                  <option value="16:9">16:9 Widescreen (1920x1080)</option>
                  <option value="1:1">1:1 Square (1080x1080)</option>
                  <option value="4:5">4:5 Portrait (1080x1350)</option>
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
                    <option value="blur-pad">Blurred Ambient Backdrop</option>
                    <option value="crop">Smart Center Crop</option>
                  </select>
                </label>
              )}

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Color Look</span>
                <select
                  value={value.colorGrade}
                  onChange={(e) => patch({ colorGrade: e.target.value as MasteringColorGrade })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="none">Auto Vary Color Look</option>
                  <option value="vivid">Vivid &amp; Crisp</option>
                  <option value="warm">Warm Film</option>
                  <option value="cool">Cool Studio</option>
                  <option value="noir">Noir B&amp;W</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Audio Track</span>
                <select
                  value={value.audioMode}
                  onChange={(e) => patch({ audioMode: e.target.value as MasteringAudioMode })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value="original">Auto Micro-Tempo (-1.5% to +2%)</option>
                  <option value="mute">Mute Audio</option>
                  <option value="tempo-up">Tempo +5%</option>
                  <option value="tempo-down">Tempo -5%</option>
                </select>
              </label>

              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Video Quality (CRF)</span>
                <select
                  value={value.crf}
                  onChange={(e) => patch({ crf: Number(e.target.value) })}
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                >
                  <option value={16}>16 — Property Tour Lossless (Default)</option>
                  <option value={17}>17 — Stealth Ultra-Crisp</option>
                  <option value={18}>18 — Broadcast Master</option>
                  <option value={21}>21 — Balanced HD</option>
                  <option value={23}>23 — Compact Size</option>
                </select>
              </label>
            </div>

            <div className="flex flex-wrap gap-3">
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={value.autoVaryPerVideo !== false}
                  onChange={(e) => patch({ autoVaryPerVideo: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Auto-vary look per video</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={value.normalizeLoudness}
                  onChange={(e) => patch({ normalizeLoudness: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>-14 LUFS loudness</span>
              </label>
              <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                <input
                  type="checkbox"
                  checked={value.stabilize}
                  onChange={(e) => patch({ stabilize: e.target.checked })}
                  className="accent-[var(--accent)]"
                />
                <span>Stabilization</span>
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
    </div>
  );
}
