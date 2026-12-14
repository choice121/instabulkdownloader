import {
  Archive,
  Check,
  ChevronDown,
  ChevronUp,
  Download,
  FileSpreadsheet,
  FolderOpen,
  HardDrive,
  X,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { MasteringControls } from './MasteringControls';
import { buildArchiveRelativePath, PATH_TEMPLATE_PRESETS } from '../lib/templates';
import type {
  DownloadOptions,
  ExportDestination,
  InstagramMediaItem,
  MasteringOptions,
  PlatformType,
  StudioSettings,
  YouTubeFormat,
  YouTubeQuality,
} from '../types/instagram';

interface ExportDrawerProps {
  open: boolean;
  onClose: () => void;
  platform: PlatformType;
  selectedItems: InstagramMediaItem[];
  slideSelections: Record<string, number[]>;
  settings: StudioSettings;
  folderName: string | null;
  fsSupported: boolean;
  alreadyDownloadedCount: number;
  defaultZipName: string;
  onPickFolder: () => Promise<boolean>;
  onSavePreset: (partial: Partial<StudioSettings>) => void;
  onStartExport: (options: DownloadOptions, skipDuplicates: boolean) => void;
}

export function ExportDrawer({
  open,
  onClose,
  platform,
  selectedItems,
  slideSelections,
  settings,
  folderName,
  fsSupported,
  alreadyDownloadedCount,
  defaultZipName,
  onPickFolder,
  onSavePreset,
  onStartExport,
}: ExportDrawerProps) {
  const [destination, setDestination] = useState<ExportDestination>(settings.defaultDestination);
  const [zipName, setZipName] = useState(defaultZipName);
  const [organizeFolders, setOrganizeFolders] = useState(settings.organizeFolders);
  const [pathTemplate, setPathTemplate] = useState(settings.pathTemplate);
  const [ytFormat, setYtFormat] = useState<YouTubeFormat>(settings.ytFormat);
  const [ytQuality, setYtQuality] = useState<YouTubeQuality>(settings.ytQuality);
  const [tiktokAudioOnly, setTiktokAudioOnly] = useState(settings.tiktokAudioOnly);
  const [includeSounds, setIncludeSounds] = useState(settings.includeSounds);
  const [includeThumbnails, setIncludeThumbnails] = useState(settings.includeThumbnails);
  const [includeSubtitles, setIncludeSubtitles] = useState(settings.includeSubtitles);
  const [includeCaptions, setIncludeCaptions] = useState(settings.includeCaptions);
  const [includeMetadata, setIncludeMetadata] = useState(settings.includeMetadata);
  const [includeCsv, setIncludeCsv] = useState(settings.includeCsv);
  const [skipDuplicates, setSkipDuplicates] = useState(settings.skipDuplicates);
  const [mastering, setMastering] = useState<MasteringOptions>(settings.mastering);
  const [showAdvancedOutput, setShowAdvancedOutput] = useState(false);

  useEffect(() => {
    if (open) {
      setZipName(defaultZipName);
      setDestination(settings.defaultDestination);
      setOrganizeFolders(settings.organizeFolders);
      setPathTemplate(settings.pathTemplate);
      setYtFormat(settings.ytFormat);
      setYtQuality(settings.ytQuality);
      setTiktokAudioOnly(settings.tiktokAudioOnly);
      setIncludeSounds(settings.includeSounds);
      setIncludeThumbnails(settings.includeThumbnails);
      setIncludeSubtitles(settings.includeSubtitles);
      setIncludeCaptions(settings.includeCaptions);
      setIncludeMetadata(settings.includeMetadata);
      setIncludeCsv(settings.includeCsv);
      setSkipDuplicates(settings.skipDuplicates);
      setMastering(settings.mastering);
      setShowAdvancedOutput(false);
    }
  }, [open, defaultZipName, settings]);

  if (!open) return null;

  const hasYouTube = selectedItems.some((i) => i.platform === 'youtube') || platform === 'youtube';
  const hasTikTok = selectedItems.some((i) => i.platform === 'tiktok') || platform === 'tiktok';

  const sampleItem = selectedItems[0];
  const sampleExt =
    sampleItem?.platform === 'youtube'
      ? ytFormat
      : sampleItem?.type === 'video' || sampleItem?.type === 'short'
        ? 'mp4'
        : 'jpg';
  const livePreviewPath = sampleItem
    ? buildArchiveRelativePath(sampleItem, 0, sampleExt, {
        template: pathTemplate,
        organizeFolders,
      })
    : 'creator/type/2026-04-12_0001_title.mp4';

  const effectiveCount = skipDuplicates
    ? Math.max(0, selectedItems.length - alreadyDownloadedCount)
    : selectedItems.length;

  const buildOptions = (): DownloadOptions => ({
    platform,
    destination,
    quality: 'original',
    organizeFolders,
    pathTemplate,
    slideSelections,
    includeCaptions,
    includeMetadata,
    includeCsv: destination === 'metadata' ? true : includeCsv,
    metadataOnly: destination === 'metadata',
    zipName: zipName.trim() || defaultZipName || 'media_archive',
    ytFormat,
    ytQuality,
    includeThumbnails,
    includeSubtitles,
    tiktokAudioOnly,
    includeSounds,
    mastering,
  });

  const handleSaveAsDefault = () => {
    onSavePreset({
      defaultDestination: destination,
      organizeFolders,
      pathTemplate,
      ytFormat,
      ytQuality,
      tiktokAudioOnly,
      includeSounds,
      includeThumbnails,
      includeSubtitles,
      includeCaptions,
      includeMetadata,
      includeCsv,
      skipDuplicates,
      mastering,
    });
  };

  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/50 backdrop-blur-xs"
      role="dialog"
      aria-modal="true"
      aria-label="Edit overlay text and save"
      onClick={onClose}
    >
      <div
        className="flex h-full w-full max-w-lg flex-col border-l border-[var(--border-hairline)] bg-[var(--bg-surface)] shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between border-b border-[var(--border-hairline)] px-5 py-4">
          <div>
            <h2 className="font-display text-base font-bold text-[var(--text-primary)]">
              Overlay Text &amp; Auto-Save
            </h2>
            <p className="text-xs text-[var(--text-muted)] tabular-nums">
              {selectedItems.length} selected · {effectiveCount} new ready to export
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close export drawer"
            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-4 overflow-y-auto px-5 py-4 text-xs">
          {/* Primary Editable Section: Watermark & CTA Text Content */}
          {destination !== 'metadata' && (
            <MasteringControls value={mastering} onChange={setMastering} />
          )}

          {/* Save Folder Target */}
          <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/50 p-3.5">
            <div className="flex items-center justify-between gap-2">
              <span className="font-semibold text-[var(--text-primary)]">Automatic Output Target</span>
              {fsSupported && destination === 'folder' && (
                <button
                  type="button"
                  onClick={() => void onPickFolder()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                >
                  <HardDrive className="h-3 w-3" />
                  {folderName ? 'Change Folder' : 'Choose Folder'}
                </button>
              )}
            </div>

            <p className="text-[11px] text-[var(--text-muted)]">
              {destination === 'folder'
                ? folderName
                  ? `Linked subfolder: ${folderName}/${zipName || 'archive'} · Media files only · Skip duplicates`
                  : 'Saves individual files to browser Downloads · Media files only · Skip duplicates'
                : destination === 'metadata'
                  ? 'Metadata CSV + JSON export only'
                  : 'Saves all selected items into one organized .zip archive with creator subfolders (ready to extract) · Media files only · Skip duplicates'}
            </p>

            <label className="block space-y-1 pt-1">
              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                {destination === 'folder' ? 'Subfolder Name' : 'Archive Filename'}
              </span>
              <input
                type="text"
                value={zipName}
                onChange={(e) => setZipName(e.target.value)}
                className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-3 py-1.5 font-mono text-xs text-[var(--text-primary)] focus:border-[var(--accent)] focus:outline-none"
              />
            </label>
          </div>

          {/* Optional Collapsed Output Overrides */}
          <div className="border-t border-[var(--border-hairline)] pt-2">
            <button
              type="button"
              onClick={() => setShowAdvancedOutput((v) => !v)}
              className="inline-flex items-center gap-1.5 text-[11px] font-medium text-[var(--text-muted)] transition hover:text-[var(--text-primary)]"
            >
              {showAdvancedOutput ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
              <span>{showAdvancedOutput ? 'Hide advanced output options' : 'Advanced output options'}</span>
            </button>

            {showAdvancedOutput && (
              <div className="mt-3 space-y-4">
                <div className="space-y-2">
                  <label className="font-semibold text-[var(--text-primary)]">Destination</label>
                  <div className="grid grid-cols-3 gap-2">
                    <button
                      type="button"
                      onClick={() => setDestination('folder')}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                        destination === 'folder'
                          ? 'border-[var(--accent)] accent-soft-bg'
                          : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <FolderOpen className="h-4 w-4 accent-text" />
                      <span className="font-semibold text-[var(--text-primary)]">Direct Folder</span>
                      <span className="text-[10px] text-[var(--text-muted)]">
                        {fsSupported ? 'Write straight to disk' : 'Auto ZIP fallback'}
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDestination('zip')}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                        destination === 'zip'
                          ? 'border-[var(--accent)] accent-soft-bg'
                          : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <Archive className="h-4 w-4 accent-text" />
                      <span className="font-semibold text-[var(--text-primary)]">Streaming ZIP</span>
                      <span className="text-[10px] text-[var(--text-muted)]">Zero-compression bundle</span>
                    </button>

                    <button
                      type="button"
                      onClick={() => setDestination('metadata')}
                      className={`flex flex-col items-start gap-1 rounded-xl border p-3 text-left transition ${
                        destination === 'metadata'
                          ? 'border-[var(--accent)] accent-soft-bg'
                          : 'border-[var(--border-hairline)] hover:bg-[var(--bg-subtle)]'
                      }`}
                    >
                      <FileSpreadsheet className="h-4 w-4 accent-text" />
                      <span className="font-semibold text-[var(--text-primary)]">Metadata Only</span>
                      <span className="text-[10px] text-[var(--text-muted)]">CSV + JSON export</span>
                    </button>
                  </div>
                </div>

                {destination !== 'metadata' && (
                  <div className="space-y-2">
                    <div className="flex items-center justify-between">
                      <span className="font-semibold text-[var(--text-primary)]">Path &amp; Filename Template</span>
                      <label className="inline-flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={organizeFolders}
                          onChange={(e) => setOrganizeFolders(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Use subfolders</span>
                      </label>
                    </div>

                    {organizeFolders && (
                      <>
                        <select
                          value={
                            PATH_TEMPLATE_PRESETS.some((p) => p.template === pathTemplate) ? pathTemplate : '__custom__'
                          }
                          onChange={(e) => {
                            if (e.target.value !== '__custom__') setPathTemplate(e.target.value);
                          }}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2 text-xs text-[var(--text-primary)]"
                        >
                          {PATH_TEMPLATE_PRESETS.map((preset) => (
                            <option key={preset.id} value={preset.template}>
                              {preset.label}
                            </option>
                          ))}
                          <option value="__custom__">Custom template…</option>
                        </select>

                        <input
                          type="text"
                          value={pathTemplate}
                          onChange={(e) => setPathTemplate(e.target.value)}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 font-mono text-[11px] text-[var(--text-primary)]"
                        />
                      </>
                    )}

                    <div className="rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-2">
                      <p className="text-[10px] uppercase tracking-wider text-[var(--text-muted)]">Live File Preview</p>
                      <p className="mt-0.5 truncate font-mono text-[11px] text-[var(--text-primary)]">
                        {livePreviewPath}
                      </p>
                    </div>
                  </div>
                )}

                {destination !== 'metadata' && hasYouTube && (
                  <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] p-3">
                    <p className="font-semibold text-[var(--text-primary)]">YouTube Stream Options</p>
                    <div className="grid grid-cols-2 gap-2">
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--text-muted)]">Format</span>
                        <select
                          value={ytFormat}
                          onChange={(e) => setYtFormat(e.target.value as YouTubeFormat)}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)]"
                        >
                          <option value="mp4">MP4 Video</option>
                          <option value="webm">WebM Video</option>
                          <option value="mp3">MP3 Audio</option>
                          <option value="m4a">M4A Audio</option>
                        </select>
                      </label>
                      <label className="space-y-1">
                        <span className="text-[11px] text-[var(--text-muted)]">Max Resolution</span>
                        <select
                          value={ytQuality}
                          onChange={(e) => setYtQuality(e.target.value as YouTubeQuality)}
                          disabled={ytFormat === 'mp3' || ytFormat === 'm4a'}
                          className="w-full rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs text-[var(--text-primary)] disabled:opacity-50"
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
                  </div>
                )}

                {destination !== 'metadata' && hasTikTok && (
                  <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] p-3">
                    <p className="font-semibold text-[var(--text-primary)]">TikTok Options</p>
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={tiktokAudioOnly}
                        onChange={(e) => setTiktokAudioOnly(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Audio Only (Extract original MP3 sounds instead of MP4s)</span>
                    </label>
                    {!tiktokAudioOnly && (
                      <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={includeSounds}
                          onChange={(e) => setIncludeSounds(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Also save separate MP3 sound alongside video</span>
                      </label>
                    )}
                  </div>
                )}

                <div className="space-y-2 rounded-xl border border-[var(--border-hairline)] p-3">
                  <p className="font-semibold text-[var(--text-primary)]">Sidecar Files &amp; Deduplication</p>
                  <div className="grid gap-2 sm:grid-cols-2">
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={includeCaptions}
                        onChange={(e) => setIncludeCaptions(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Include captions</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={includeMetadata}
                        onChange={(e) => setIncludeMetadata(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Include metadata.json</span>
                    </label>
                    <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                      <input
                        type="checkbox"
                        checked={includeCsv}
                        onChange={(e) => setIncludeCsv(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      <span>Include metadata.csv</span>
                    </label>
                    {(hasYouTube || hasTikTok) && destination !== 'metadata' && (
                      <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={includeThumbnails}
                          onChange={(e) => setIncludeThumbnails(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Save cover thumbnails</span>
                      </label>
                    )}
                    {hasYouTube && destination !== 'metadata' && (
                      <label className="flex cursor-pointer items-center gap-2 text-[var(--text-secondary)]">
                        <input
                          type="checkbox"
                          checked={includeSubtitles}
                          onChange={(e) => setIncludeSubtitles(e.target.checked)}
                          className="accent-[var(--accent)]"
                        />
                        <span>Save .srt transcripts</span>
                      </label>
                    )}
                  </div>

                  <label className="mt-2 flex cursor-pointer items-center justify-between gap-2 border-t border-[var(--border-hairline)] pt-2 text-[var(--text-primary)]">
                    <span className="flex items-center gap-2 font-medium">
                      <input
                        type="checkbox"
                        checked={skipDuplicates}
                        onChange={(e) => setSkipDuplicates(e.target.checked)}
                        className="accent-[var(--accent)]"
                      />
                      Skip items already in Archived Registry
                    </span>
                    {alreadyDownloadedCount > 0 && (
                      <span className="font-mono text-[11px] text-amber-600 dark:text-amber-400 tabular-nums">
                        {alreadyDownloadedCount} archived
                      </span>
                    )}
                  </label>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Footer Actions */}
        <div className="flex items-center justify-between gap-2 border-t border-[var(--border-hairline)] px-5 py-3.5">
          <button
            type="button"
            onClick={handleSaveAsDefault}
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3 py-2 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
          >
            <Check className="h-3.5 w-3.5" />
            Save Texts as Default
          </button>

          <button
            type="button"
            disabled={effectiveCount === 0}
            onClick={() => onStartExport(buildOptions(), skipDuplicates)}
            className="accent-btn inline-flex items-center gap-2 rounded-lg px-5 py-2 text-xs font-semibold disabled:opacity-50"
          >
            <Download className="h-3.5 w-3.5" />
            <span>
              {destination === 'folder'
                ? `Auto-Save (${effectiveCount})`
                : destination === 'metadata'
                  ? `Export ${effectiveCount} Rows`
                  : `Auto-Save ZIP (${effectiveCount})`}
            </span>
          </button>
        </div>
      </div>
    </div>
  );
}
