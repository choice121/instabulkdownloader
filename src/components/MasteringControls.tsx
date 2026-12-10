import { Sparkles } from 'lucide-react';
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
  { id: 'remix', title: 'Creative Remix', subtitle: 'Reframe · grade · vary' },
];

export function MasteringControls({ value, onChange, compact = false }: MasteringControlsProps) {
  const patch = (partial: Partial<MasteringOptions>) => onChange({ ...value, ...partial });

  const watermarkOpacityPct = Math.round((value.brandWatermarkOpacity ?? 0.14) * 100);

  const applyChoicePropertiesPreset = () => {
    onChange({
      ...value,
      profile: 'remix',
      normalizeLoudness: true,
      brandWatermarkEnabled: true,
      brandWatermarkText: value.brandWatermarkText?.trim() || 'choice properties',
      brandWatermarkOpacity: value.brandWatermarkOpacity ?? 0.14,
      ctaEnabled: true,
      ctaLine1: value.ctaLine1?.trim() || 'Text the number in our bio for more properties',
      ctaLine2: value.ctaLine2?.trim() || 'No TikTok DMs',
      ctaPosition: 'auto',
      ctaStyle: 'auto',
      ctaDelaySec: 1.2,
      autoVaryPerVideo: true,
    });
  };

  return (
    <div className="space-y-3.5 rounded-xl border border-[var(--border-hairline)] p-3 text-xs">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="inline-flex items-center gap-1.5 font-semibold text-[var(--text-primary)]">
          <Sparkles className="h-3.5 w-3.5 accent-text" />
          FFmpeg Mastering &amp; Branding Pipeline
        </span>
        <button
          type="button"
          onClick={applyChoicePropertiesPreset}
          className="rounded-md border border-[var(--accent)]/50 accent-soft-bg px-2.5 py-1 text-[11px] font-semibold accent-text transition hover:border-[var(--accent)]"
        >
          Apply Brand + Unique Remix Preset
        </button>
      </div>

      <div className={`grid gap-2 ${compact ? 'grid-cols-2 sm:grid-cols-4' : 'grid-cols-2'}`}>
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

      {/* Brand Watermark, Safe-Zone CTA & Per-Video Variation */}
      <div className="space-y-3 border-t border-[var(--border-hairline)] pt-3">
        {/* Timed Subtle Brand Watermark */}
        <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 p-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 font-medium text-[var(--text-primary)]">
            <span>Timed Subtle Brand Watermark (fades in/out)</span>
            <input
              type="checkbox"
              checked={Boolean(value.brandWatermarkEnabled)}
              onChange={(e) => patch({ brandWatermarkEnabled: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          {value.brandWatermarkEnabled && (
            <div className="grid gap-2 pt-1 sm:grid-cols-2">
              <label className="space-y-1">
                <span className="text-[11px] text-[var(--text-secondary)]">Brand Text</span>
                <input
                  type="text"
                  maxLength={60}
                  value={value.brandWatermarkText ?? 'choice properties'}
                  onChange={(e) => patch({ brandWatermarkText: e.target.value })}
                  placeholder="choice properties"
                  className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                />
              </label>

              <label className="space-y-1">
                <div className="flex items-center justify-between text-[11px] text-[var(--text-secondary)]">
                  <span>Subtle Opacity</span>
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
          )}
        </div>

        {/* Safe-Zone Viewer CTA */}
        <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 p-2.5">
          <label className="flex cursor-pointer items-center justify-between gap-2 font-medium text-[var(--text-primary)]">
            <span>Viewer CTA Overlay (TikTok / Reels Safe Zone)</span>
            <input
              type="checkbox"
              checked={Boolean(value.ctaEnabled)}
              onChange={(e) => patch({ ctaEnabled: e.target.checked })}
              className="accent-[var(--accent)]"
            />
          </label>

          {value.ctaEnabled && (
            <div className="space-y-2 pt-1">
              <div className="grid gap-2 sm:grid-cols-2">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Main Line</span>
                  <input
                    type="text"
                    maxLength={90}
                    value={value.ctaLine1 ?? 'Text the number in our bio for more properties'}
                    onChange={(e) => patch({ ctaLine1: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                </label>
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Second Line (Subtext)</span>
                  <input
                    type="text"
                    maxLength={60}
                    value={value.ctaLine2 ?? 'No TikTok DMs'}
                    onChange={(e) => patch({ ctaLine2: e.target.value })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                  />
                </label>
              </div>

              <div className="grid gap-2 sm:grid-cols-3">
                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Safe Position</span>
                  <select
                    value={value.ctaPosition || 'auto'}
                    onChange={(e) => patch({ ctaPosition: e.target.value as CtaPosition })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="auto">Auto Rotate Top/Lower</option>
                    <option value="top-safe">Top Safe Zone</option>
                    <option value="lower-safe">Lower Safe Zone</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Card Style</span>
                  <select
                    value={value.ctaStyle || 'auto'}
                    onChange={(e) => patch({ ctaStyle: e.target.value as CtaStyle })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value="auto">Auto Vary Styles</option>
                    <option value="frosted-dark">Frosted Dark</option>
                    <option value="crisp-light">Crisp White Card</option>
                    <option value="midnight-accent">Midnight Accent</option>
                    <option value="shadow-clean">Clean Shadow Text</option>
                  </select>
                </label>

                <label className="space-y-1">
                  <span className="text-[11px] text-[var(--text-secondary)]">Entrance Delay</span>
                  <select
                    value={value.ctaDelaySec ?? 1.2}
                    onChange={(e) => patch({ ctaDelaySec: Number(e.target.value) })}
                    className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2 py-1.5 text-xs text-[var(--text-primary)]"
                  >
                    <option value={0}>Immediate (0s)</option>
                    <option value={1.2}>After 1.2s Hook</option>
                    <option value={2.5}>After 2.5s Hook</option>
                  </select>
                </label>
              </div>
            </div>
          )}
        </div>

        {/* Auto-Vary Look Per Video */}
        <label className="flex cursor-pointer items-center justify-between gap-3 rounded-lg border border-[var(--border-hairline)] p-2.5">
          <div>
            <p className="font-semibold text-[var(--text-primary)]">Auto-Vary Look Per Video</p>
            <p className="text-[11px] text-[var(--text-muted)]">
              Rotates CTA card styles, safe zones, subtle 1–3% crop framing, lighting mood, watermark timing, and micro-pacing across clips.
            </p>
          </div>
          <input
            type="checkbox"
            checked={value.autoVaryPerVideo !== false}
            onChange={(e) => patch({ autoVaryPerVideo: e.target.checked })}
            className="h-4 w-4 accent-[var(--accent)]"
          />
        </label>
      </div>

      {(value.profile === 'remaster' || value.profile === 'remix') && (
        <div className="grid gap-2.5 border-t border-[var(--border-hairline)] pt-2.5 sm:grid-cols-2">
          <label className="space-y-1">
            <span className="text-[11px] font-medium text-[var(--text-secondary)]">Video Quality (CRF)</span>
            <select
              value={value.crf}
              onChange={(e) => patch({ crf: Number(e.target.value) })}
              className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
            >
              <option value={16}>16 — Visually Lossless</option>
              <option value={18}>18 — Broadcast Master</option>
              <option value={21}>21 — Balanced HD</option>
              <option value={23}>23 — Compact Size</option>
            </select>
          </label>

          <label className="flex cursor-pointer items-center gap-2 self-end rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-[var(--text-secondary)]">
            <input
              type="checkbox"
              checked={value.normalizeLoudness}
              onChange={(e) => patch({ normalizeLoudness: e.target.checked })}
              className="accent-[var(--accent)]"
            />
            <span>Loudness Normalize (-14 LUFS)</span>
          </label>
        </div>
      )}

      {value.profile === 'remix' && (
        <div className="space-y-2.5 border-t border-[var(--border-hairline)] pt-2.5">
          <div className="grid gap-2 sm:grid-cols-2">
            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Aspect Ratio</span>
              <select
                value={value.aspectRatio}
                onChange={(e) => patch({ aspectRatio: e.target.value as MasteringAspectRatio })}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="original">Keep Original</option>
                <option value="9:16">9:16 Vertical (1080x1920)</option>
                <option value="16:9">16:9 Widescreen (1920x1080)</option>
                <option value="1:1">1:1 Square (1080x1080)</option>
                <option value="4:5">4:5 Portrait (1080x1350)</option>
              </select>
            </label>

            {value.aspectRatio !== 'original' && (
              <label className="space-y-1">
                <span className="text-[11px] font-medium text-[var(--text-secondary)]">Reframing Fit</span>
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
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Color Look</span>
              <select
                value={value.colorGrade}
                onChange={(e) => patch({ colorGrade: e.target.value as MasteringColorGrade })}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="none">{value.autoVaryPerVideo !== false ? 'Auto Vary Color Look' : 'Original Color'}</option>
                <option value="vivid">Vivid &amp; Crisp</option>
                <option value="warm">Warm Film</option>
                <option value="cool">Cool Studio</option>
                <option value="noir">Noir B&amp;W</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Audio Track</span>
              <select
                value={value.audioMode}
                onChange={(e) => patch({ audioMode: e.target.value as MasteringAudioMode })}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value="original">Keep Original Audio</option>
                <option value="mute">Mute / Strip Audio</option>
                <option value="tempo-up">Tempo +5% (Pitch-Locked)</option>
                <option value="tempo-down">Tempo -5% (Pitch-Locked)</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Trim Start &amp; End</span>
              <select
                value={value.trimEdgesSec}
                onChange={(e) => patch({ trimEdgesSec: Number(e.target.value) })}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
              >
                <option value={0}>{value.autoVaryPerVideo !== false ? 'Auto Micro-Trim (0–0.5s)' : 'No Edge Trim'}</option>
                <option value={0.5}>Trim 0.5s Edges</option>
                <option value={1}>Trim 1.0s Edges</option>
                <option value={2}>Trim 2.0s Edges</option>
              </select>
            </label>

            <label className="space-y-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">Static Corner Label</span>
              <input
                type="text"
                maxLength={60}
                value={value.overlayText}
                onChange={(e) => patch({ overlayText: e.target.value })}
                placeholder="Optional corner label…"
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] placeholder:text-[var(--text-muted)]"
              />
            </label>
          </div>

          <div className="flex flex-wrap gap-3 pt-1">
            <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={value.stabilize}
                onChange={(e) => patch({ stabilize: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>Camera stabilization</span>
            </label>
            <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={value.burnSubtitles}
                onChange={(e) => patch({ burnSubtitles: e.target.checked })}
                className="accent-[var(--accent)]"
              />
              <span>Burn in SRT captions when present</span>
            </label>
          </div>
        </div>
      )}
    </div>
  );
}
