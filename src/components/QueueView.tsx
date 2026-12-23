import {
  AlertTriangle,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  ExternalLink,
  FolderOpen,
  HardDrive,
  Loader2,
  Pause,
  RefreshCw,
  Share2,
  ShieldCheck,
  Smartphone,
  Trash2,
  X,
  XCircle,
} from 'lucide-react';
import { useMemo, useState } from 'react';
import {
  canShareFiles,
  canUseSaveFilePicker,
  isMobileDevice,
  MOBILE_MAX_IN_MEMORY_BYTES,
  MOBILE_SHARE_MAX_BYTES,
} from '../lib/folderSaver';
import { formatBytes, formatSpeed } from '../lib/format';
import type { BatchIntakeItem, DownloadJobStatus } from '../types/instagram';

export interface ArchiveEntry {
  index: number;
  name: string;
  fileName: string;
  size: number;
  url: string;
}

export interface ArchivePart {
  index: number;
  totalParts: number;
  fileName: string;
  entryCount: number;
  estimatedSize: number;
  url: string;
}

function formatEta(remainingBytes: number, speedBps?: number): string {
  if (!speedBps || speedBps <= 0 || remainingBytes <= 0) return '';
  const sec = Math.ceil(remainingBytes / speedBps);
  if (sec < 60) return `${sec}s left`;
  const mins = Math.floor(sec / 60);
  const rem = sec % 60;
  return `${mins}m ${rem}s left`;
}

interface QueueViewProps {
  downloadJobs: DownloadJobStatus[];
  batchQueue: BatchIntakeItem[];
  dlProgress: Record<string, { loaded: number; total: number; resumed?: boolean; speedBps?: number }>;
  cachedProgress: Record<string, { loaded: number; total: number }>;
  dlErrors: Record<string, string>;
  dlSavedKeys: Record<string, boolean>;
  readyShareKeys?: Record<string, boolean>;
  savingAllPartsJobId?: string | null;
  onStartChunkedSave: (
    key: string,
    url: string,
    fileName: string,
    expectedSize?: number,
    freshStart?: boolean
  ) => void;
  onShareFile?: (key: string, url: string, fileName: string, expectedSize?: number) => void;
  onSaveToDiskPicker?: (key: string, url: string, fileName: string, expectedSize?: number) => void;
  onSaveAllParts?: (
    jobId: string,
    parts: ArchivePart[],
    opts?: { modeKey?: string; onlyMissing?: boolean }
  ) => void;
  onCancelSaveAllParts?: () => void;
  onSaveAllEntries?: (jobId: string, entries: ArchiveEntry[]) => void;
  onPauseChunkedSave: (key: string) => void;
  onClearCachedDownload: (key: string, url: string) => void;
  onCancelDownload: (jobId: string) => void;
  onRetryFailed: (job: DownloadJobStatus) => void;
  onRemoveJob: (jobId: string) => void;
  onCancelBatch: () => void;
  onClearBatch: () => void;
  onOpenStudio: () => void;
}

export function QueueView({
  downloadJobs,
  batchQueue,
  dlProgress,
  cachedProgress,
  dlErrors,
  dlSavedKeys,
  readyShareKeys = {},
  savingAllPartsJobId = null,
  onStartChunkedSave,
  onShareFile,
  onSaveToDiskPicker,
  onSaveAllParts,
  onCancelSaveAllParts,
  onSaveAllEntries,
  onPauseChunkedSave,
  onClearCachedDownload,
  onCancelDownload,
  onRetryFailed,
  onRemoveJob,
  onCancelBatch,
  onClearBatch,
  onOpenStudio,
}: QueueViewProps) {
  const [expandedFailures, setExpandedFailures] = useState<Record<string, boolean>>({});
  const [expandedEntries, setExpandedEntries] = useState<Record<string, boolean>>({});
  const [entriesByJob, setEntriesByJob] = useState<Record<string, ArchiveEntry[]>>({});
  const [loadingEntries, setLoadingEntries] = useState<Record<string, boolean>>({});
  const [entryListErrors, setEntryListErrors] = useState<Record<string, string>>({});
  const [expandedParts, setExpandedParts] = useState<Record<string, boolean>>({});
  const [partsByJob, setPartsByJob] = useState<Record<string, ArchivePart[]>>({});
  const [partModeByJob, setPartModeByJob] = useState<Record<string, string>>({});
  const [loadingParts, setLoadingParts] = useState<Record<string, boolean>>({});
  const [partListErrors, setPartListErrors] = useState<Record<string, string>>({});
  const [copiedJobId, setCopiedJobId] = useState<string | null>(null);
  const mobile = useMemo(() => isMobileDevice(), []);
  const shareSupported = useMemo(() => canShareFiles(), []);
  const savePickerSupported = useMemo(() => canUseSaveFilePicker(), []);
  const batchRunning = batchQueue.some((b) => b.status === 'running' || b.status === 'queued');

  const toggleEntries = async (jobId: string) => {
    const nextOpen = !expandedEntries[jobId];
    setExpandedEntries((prev) => ({ ...prev, [jobId]: nextOpen }));
    if (nextOpen && !entriesByJob[jobId] && !loadingEntries[jobId]) {
      setLoadingEntries((prev) => ({ ...prev, [jobId]: true }));
      setEntryListErrors((prev) => {
        const next = { ...prev };
        delete next[jobId];
        return next;
      });
      try {
        const res = await fetch(`/api/v1/download/${jobId}/entries`, { credentials: 'include' });
        const data = (await res.json()) as { entries?: ArchiveEntry[]; error?: string };
        if (!res.ok) throw new Error(data.error || 'Could not inspect archive files.');
        setEntriesByJob((prev) => ({ ...prev, [jobId]: data.entries || [] }));
      } catch (err) {
        setEntryListErrors((prev) => ({
          ...prev,
          [jobId]: err instanceof Error ? err.message : 'Failed to list files inside archive.',
        }));
      } finally {
        setLoadingEntries((prev) => ({ ...prev, [jobId]: false }));
      }
    }
  };

  const loadPartsForJob = async (jobId: string, modeKey: string) => {
    setPartModeByJob((prev) => ({ ...prev, [jobId]: modeKey }));
    setLoadingParts((prev) => ({ ...prev, [jobId]: true }));
    setPartListErrors((prev) => {
      const next = { ...prev };
      delete next[jobId];
      return next;
    });
    try {
      const query =
        modeKey === '10v'
          ? 'entriesPerPart=10'
          : `maxMb=${modeKey.replace('mb', '')}`;
      const res = await fetch(`/api/v1/download/${jobId}/parts?${query}`, { credentials: 'include' });
      const data = (await res.json()) as { parts?: ArchivePart[]; error?: string };
      if (!res.ok) throw new Error(data.error || 'Could not split archive into parts.');
      setPartsByJob((prev) => ({ ...prev, [jobId]: data.parts || [] }));
    } catch (err) {
      setPartListErrors((prev) => ({
        ...prev,
        [jobId]: err instanceof Error ? err.message : 'Failed to load archive parts.',
      }));
    } finally {
      setLoadingParts((prev) => ({ ...prev, [jobId]: false }));
    }
  };

  const toggleParts = async (jobId: string) => {
    const nextOpen = !expandedParts[jobId];
    setExpandedParts((prev) => ({ ...prev, [jobId]: nextOpen }));
    if (nextOpen && !partsByJob[jobId] && !loadingParts[jobId]) {
      const modeKey = partModeByJob[jobId] || '10v';
      await loadPartsForJob(jobId, modeKey);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">
            Export &amp; Batch Queue
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Processing runs in the background and automatically downloads the finished ZIP straight to your Files / Downloads.
          </p>
        </div>
        <button
          type="button"
          onClick={onOpenStudio}
          className="rounded-lg border border-[var(--border-hairline)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
        >
          Back to Studio
        </button>
      </div>

      {/* Download / Export Jobs */}
      <section className="space-y-3">
        <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
          Export Jobs ({downloadJobs.length})
        </h2>

        {downloadJobs.length === 0 ? (
          <div className="surface-card rounded-xl p-6 text-center text-xs text-[var(--text-muted)]">
            No export jobs yet. Select items in the Studio and click Auto-Save ZIP to process and download straight to your device.
          </div>
        ) : (
          <div className="space-y-3">
            {downloadJobs.map((job) => {
              const isRunning = job.status === 'queued' || job.status === 'processing';
              const isServerJob = /^[a-f0-9-]+$/i.test(job.jobId);
              const failures = job.failures || [];
              const showFailures = Boolean(expandedFailures[job.jobId]);
              const showEntries = Boolean(expandedEntries[job.jobId]);
              const entries = entriesByJob[job.jobId] || [];
              const showParts = Boolean(expandedParts[job.jobId]);
              const parts = partsByJob[job.jobId] || [];
              const zipProg = dlProgress[job.jobId];
              const zipCached = cachedProgress[job.jobId];
              const isSaved = Boolean(dlSavedKeys[job.jobId]);
              const zipPct =
                zipProg && zipProg.total > 0
                  ? Math.round((zipProg.loaded / zipProg.total) * 100)
                  : 0;
              const cachedPct =
                zipCached && zipCached.total > 0
                  ? Math.round((zipCached.loaded / zipCached.total) * 100)
                  : 0;
              const canResumeJob =
                !isRunning &&
                ((job.status === 'error' && Boolean(job.canResume)) ||
                  (job.status === 'ready' && (job.canResume || failures.length > 0)) ||
                  failures.length > 0);
              const jobErrorMsg = dlErrors[job.jobId] || entryListErrors[job.jobId] || partListErrors[job.jobId];

              return (
                <div key={job.jobId} className="surface-card space-y-3 rounded-xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex flex-wrap items-center gap-2">
                        {isRunning || zipProg ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin accent-text" />
                        ) : job.status === 'ready' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-red-500" />
                        )}
                        <p className="truncate font-display text-sm font-bold text-[var(--text-primary)]">
                          {job.fileName}
                        </p>
                        {job.status === 'ready' && job.zipVerified && (
                          <span className="inline-flex shrink-0 items-center gap-1 rounded-md border border-emerald-500/30 bg-emerald-500/10 px-1.5 py-0.5 text-[10px] font-semibold text-emerald-700 dark:text-emerald-300">
                            <ShieldCheck className="h-3 w-3" />
                            Verified ZIP{job.zipEntryCount ? ` · ${job.zipEntryCount} files` : ''}
                          </span>
                        )}
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {zipProg
                          ? `Saving straight to Files / Downloads… ${zipPct}%${
                              zipProg.speedBps ? ` · ${formatSpeed(zipProg.speedBps)}` : ''
                            }${
                              zipProg.speedBps && zipProg.total > zipProg.loaded
                                ? ` · ${formatEta(zipProg.total - zipProg.loaded, zipProg.speedBps)}`
                                : ''
                            }`
                          : isSaved && job.status === 'ready'
                            ? 'Saved to Files / Downloads'
                            : job.currentLabel}{' '}
                        ·{' '}
                        <span className="font-mono tabular-nums">
                          {job.processedFiles}/{job.totalFiles} files
                        </span>
                        {job.bytesDownloaded > 0 && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            · {formatBytes(job.bytesDownloaded)}
                          </span>
                        )}
                        {(job.cacheHits ?? 0) > 0 && (
                          <span className="font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                            {' '}
                            · {job.cacheHits} cached
                          </span>
                        )}
                        {(job.skippedDuplicates ?? 0) > 0 && (
                          <span className="font-mono tabular-nums text-amber-600 dark:text-amber-400">
                            {' '}
                            · {job.skippedDuplicates} skipped (already archived)
                          </span>
                        )}
                        {isRunning && job.speedBps > 0 && (
                          <span className="font-mono tabular-nums"> · {formatSpeed(job.speedBps)}</span>
                        )}
                      </p>
                      {isRunning && isServerJob && (
                        <p className="text-[11px] font-medium text-emerald-600 dark:text-emerald-400">
                          Running on server — validates every video, heals expired URLs automatically, and logs finished items to Supabase.
                        </p>
                      )}
                    </div>

                    <div className="flex flex-wrap items-center gap-2">
                      {isRunning ? (
                        <button
                          type="button"
                          onClick={() => onCancelDownload(job.jobId)}
                          className="inline-flex items-center gap-1 rounded-lg border border-red-300 bg-red-50 px-3 py-1.5 text-xs font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                        >
                          <X className="h-3.5 w-3.5" />
                          Cancel
                        </button>
                      ) : (
                        <>
                          {job.status === 'ready' && job.downloadUrl && (
                            <>
                              {zipCached ? (
                                <button
                                  type="button"
                                  disabled={Boolean(zipProg)}
                                  onClick={() =>
                                    onStartChunkedSave(
                                      job.jobId,
                                      job.downloadUrl!,
                                      job.fileName,
                                      zipCached?.total || job.bytesDownloaded || undefined
                                    )
                                  }
                                  className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-70"
                                >
                                  {zipProg ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Download className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {zipProg
                                      ? `${zipProg.resumed ? 'Resuming' : 'Saving'} ${zipPct}% (${formatBytes(zipProg.loaded)})`
                                      : `Resume ZIP (${cachedPct}% - ${formatBytes(zipCached.loaded)})`}
                                  </span>
                                </button>
                              ) : (
                                <button
                                  type="button"
                                  disabled={Boolean(zipProg)}
                                  onClick={() =>
                                    onStartChunkedSave(
                                      job.jobId,
                                      job.downloadUrl!,
                                      job.fileName,
                                      job.bytesDownloaded || undefined
                                    )
                                  }
                                  className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold disabled:opacity-70"
                                >
                                  {zipProg ? (
                                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                                  ) : (
                                    <Download className="h-3.5 w-3.5" />
                                  )}
                                  <span>
                                    {zipProg
                                      ? `Saving ${zipPct}% (${formatBytes(zipProg.loaded)})`
                                      : `Download Full ZIP (${formatBytes(job.bytesDownloaded)})`}
                                  </span>
                                </button>
                              )}

                              {zipProg && (
                                <button
                                  type="button"
                                  onClick={() => onPauseChunkedSave(job.jobId)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                                >
                                  <Pause className="h-3.5 w-3.5" />
                                  Pause
                                </button>
                              )}

                              {!zipProg && zipCached && (
                                <button
                                  type="button"
                                  onClick={() => onClearCachedDownload(job.jobId, job.downloadUrl!)}
                                  className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1.5 text-[11px] font-medium text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                                >
                                  Restart
                                </button>
                              )}

                              {onSaveToDiskPicker && savePickerSupported && !mobile && job.bytesDownloaded > 20 * 1024 * 1024 && (
                                <button
                                  type="button"
                                  disabled={Boolean(zipProg)}
                                  onClick={() =>
                                    onSaveToDiskPicker(
                                      job.jobId,
                                      job.downloadUrl!,
                                      job.fileName,
                                      job.bytesDownloaded || undefined
                                    )
                                  }
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-70"
                                  title="Stream directly to a file on your computer with near-zero memory"
                                >
                                  <HardDrive className="h-3.5 w-3.5" />
                                  <span>Save to Disk</span>
                                </button>
                              )}

                              {onShareFile && shareSupported && job.bytesDownloaded > 0 && job.bytesDownloaded <= MOBILE_SHARE_MAX_BYTES && (
                                <button
                                  type="button"
                                  disabled={Boolean(zipProg)}
                                  onClick={() =>
                                    onShareFile(
                                      job.jobId,
                                      job.downloadUrl!,
                                      job.fileName,
                                      job.bytesDownloaded || undefined
                                    )
                                  }
                                  className={`inline-flex items-center gap-1.5 rounded-lg border px-3 py-1.5 text-xs font-semibold disabled:opacity-70 ${
                                    readyShareKeys[job.jobId]
                                      ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700'
                                      : 'border-[var(--border-hairline)] bg-[var(--bg-subtle)] text-[var(--text-primary)] hover:border-[var(--accent)]'
                                  }`}
                                >
                                  <Share2 className="h-3.5 w-3.5" />
                                  <span>{readyShareKeys[job.jobId] ? 'Tap to Open Share Sheet' : 'Share to Files'}</span>
                                </button>
                              )}

                              {job.fileName.toLowerCase().endsWith('.zip') &&
                                ((job.zipEntryCount || job.totalFiles) > 10 ||
                                  job.bytesDownloaded > 20 * 1024 * 1024) && (
                                  <button
                                    type="button"
                                    onClick={() => void toggleParts(job.jobId)}
                                    className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                                  >
                                    <FolderOpen className="h-3.5 w-3.5" />
                                    <span>{showParts ? 'Hide ZIP Parts' : '10-Video ZIP Parts'}</span>
                                  </button>
                                )}

                              {job.fileName.toLowerCase().endsWith('.zip') && (
                                <button
                                  type="button"
                                  onClick={() => void toggleEntries(job.jobId)}
                                  className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-3 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                  <span>{showEntries ? 'Hide Videos' : `Save Individually (${job.totalFiles} Videos)`}</span>
                                </button>
                              )}

                              <button
                                type="button"
                                onClick={() => {
                                  const fullUrl = new URL(job.downloadUrl!, window.location.href).href;
                                  void navigator.clipboard.writeText(fullUrl);
                                  setCopiedJobId(job.jobId);
                                  window.setTimeout(() => setCopiedJobId(null), 3000);
                                }}
                                className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1.5 text-xs font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                                title="Copy direct download link to paste into Safari"
                              >
                                {copiedJobId === job.jobId ? (
                                  <>
                                    <Check className="h-3.5 w-3.5 text-emerald-500" />
                                    <span>Link Copied!</span>
                                  </>
                                ) : (
                                  <>
                                    <Copy className="h-3.5 w-3.5" />
                                    <span>Copy Link</span>
                                  </>
                                )}
                              </button>
                            </>
                          )}
                          {canResumeJob && (
                            <button
                              type="button"
                              onClick={() => onRetryFailed(job)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/60 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-300"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              {job.status === 'error'
                                ? 'Resume Export'
                                : `Retry Failed (${failures.length})`}
                            </button>
                          )}
                          <button
                            type="button"
                            onClick={() => onRemoveJob(job.jobId)}
                            aria-label="Remove job from list"
                            className="rounded-lg p-1.5 text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                          >
                            <Trash2 className="h-3.5 w-3.5" />
                          </button>
                        </>
                      )}
                    </div>
                  </div>

                  {jobErrorMsg && (
                    <p className="text-xs font-medium text-amber-700 dark:text-amber-400">{jobErrorMsg}</p>
                  )}

                  {isRunning && isServerJob && job.readyFiles && job.readyFiles.length > 0 && (
                    <div className="rounded-lg border border-emerald-200/80 bg-emerald-50/60 p-2.5 dark:border-emerald-900/50 dark:bg-emerald-950/25">
                      <div className="mb-1.5 flex items-center justify-between gap-2 text-[11px]">
                        <span className="font-semibold text-emerald-800 dark:text-emerald-300">
                          Ready Now ({job.readyFiles.length}/{job.totalFiles}) — Save immediately while remaining clips finish
                        </span>
                      </div>
                      <ul className="max-h-44 space-y-1 overflow-y-auto">
                        {job.readyFiles.map((rf) => (
                          <li
                            key={`${job.jobId}-staged-${rf.index}`}
                            className="flex items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-xs"
                          >
                            <div className="min-w-0 flex-1">
                              <p className="truncate font-medium text-[var(--text-primary)]">{rf.fileName}</p>
                              <p className="font-mono text-[10px] text-[var(--text-muted)] tabular-nums">
                                {formatBytes(rf.size)}
                                {rf.cacheHit ? ' · cached' : ''}
                              </p>
                            </div>
                            <a
                              href={rf.url}
                              download={rf.fileName}
                              className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                            >
                              <Download className="h-3 w-3" />
                              <span>Save</span>
                            </a>
                          </li>
                        ))}
                      </ul>
                    </div>
                  )}

                  {job.status === 'ready' &&
                    job.downloadUrl &&
                    job.fileName.toLowerCase().endsWith('.zip') &&
                    (mobile || job.bytesDownloaded > 20 * 1024 * 1024) && (
                      <div className="rounded-lg border border-sky-200 bg-sky-50/80 p-3 text-xs text-sky-950 dark:border-sky-900/60 dark:bg-sky-950/40 dark:text-sky-200">
                        <div className="flex items-start gap-2">
                          <Smartphone className="mt-0.5 h-4 w-4 shrink-0 text-emerald-600 dark:text-emerald-400" />
                          <div className="min-w-0 flex-1 space-y-2">
                            <p className="font-semibold text-emerald-800 dark:text-emerald-300">
                              Ready to Save to Phone Files ({formatBytes(job.bytesDownloaded)}
                              {job.zipEntryCount ? ` · ${job.zipEntryCount} verified files` : ''})
                            </p>
                            <p className="text-[11px] leading-relaxed text-sky-900 dark:text-sky-200">
                              {job.bytesDownloaded > MOBILE_MAX_IN_MEMORY_BYTES
                                ? 'Large archive detected: tap ZIP Parts below so every video saves safely without hitting phone memory limits.'
                                : 'Tap Download Full ZIP (streams in verified 4 MB phone-safe chunks) or Share to Files (prepares first, then opens the native Save Sheet on your next tap).'}
                            </p>
                            <div className="flex flex-wrap items-center gap-2">
                              {(job.bytesDownloaded > 20 * 1024 * 1024 ||
                                (job.zipEntryCount || job.totalFiles) > 10) && (
                                <button
                                  type="button"
                                  onClick={() => {
                                    if (!expandedParts[job.jobId]) {
                                      void toggleParts(job.jobId);
                                    }
                                  }}
                                  className="accent-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1.5 text-[11px] font-semibold"
                                >
                                  <FolderOpen className="h-3.5 w-3.5" />
                                  <span>
                                    {(partModeByJob[job.jobId] || '10v') === '10v'
                                      ? 'Open 10-Video ZIP Parts'
                                      : `Open ~${(partModeByJob[job.jobId] || '20mb').replace('mb', '')} MB ZIP Parts`}
                                  </span>
                                </button>
                              )}
                              {onShareFile && shareSupported && job.bytesDownloaded <= MOBILE_SHARE_MAX_BYTES && (
                                <button
                                  type="button"
                                  disabled={Boolean(zipProg)}
                                  onClick={() =>
                                    onShareFile(
                                      job.jobId,
                                      job.downloadUrl!,
                                      job.fileName,
                                      job.bytesDownloaded || undefined
                                    )
                                  }
                                  className={`inline-flex items-center gap-1.5 rounded-md border px-2.5 py-1.5 text-[11px] font-semibold disabled:opacity-70 ${
                                    readyShareKeys[job.jobId]
                                      ? 'border-emerald-500 bg-emerald-600 text-white hover:bg-emerald-700'
                                      : 'border-sky-300 bg-white text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100'
                                  }`}
                                >
                                  <Share2 className="h-3.5 w-3.5" />
                                  <span>
                                    {readyShareKeys[job.jobId] ? 'Tap to Open Share Sheet' : 'Share / Save to Files'}
                                  </span>
                                </button>
                              )}
                              {job.bytesDownloaded <= 20 * 1024 * 1024 && (
                                <a
                                  href={job.downloadUrl}
                                  download={job.fileName}
                                  className="inline-flex items-center gap-1.5 rounded-md border border-sky-300 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-sky-900 hover:bg-sky-100 dark:border-sky-800 dark:bg-sky-950 dark:text-sky-100"
                                >
                                  <ExternalLink className="h-3.5 w-3.5" />
                                  <span>Direct Save</span>
                                </a>
                              )}
                            </div>
                          </div>
                        </div>
                      </div>
                    )}

                  {showParts && (() => {
                    const activeMode = partModeByJob[job.jobId] || '10v';
                    const isSavingThisBatch = savingAllPartsJobId === job.jobId;
                    const totalPartFiles = parts.reduce((sum, p) => sum + (p.entryCount || 0), 0);
                    const savedPartsCount = parts.filter(
                      (p) => dlSavedKeys[`${job.jobId}:part:${activeMode}:${p.index}`]
                    ).length;
                    const missingPartsCount = parts.length - savedPartsCount;

                    return (
                      <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-2.5">
                        <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                          <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                            Split mode:
                          </span>
                          <div className="inline-flex overflow-hidden rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] text-[11px]">
                            {[
                              { key: '10v', label: '10 Videos' },
                              { key: '10mb', label: '10 MB' },
                              { key: '20mb', label: '20 MB' },
                              { key: '50mb', label: '50 MB' },
                            ].map((opt) => {
                              const active = activeMode === opt.key;
                              return (
                                <button
                                  key={opt.key}
                                  type="button"
                                  disabled={isSavingThisBatch}
                                  onClick={() => void loadPartsForJob(job.jobId, opt.key)}
                                  className={`px-2 py-0.5 font-semibold transition disabled:opacity-60 ${
                                    active ? 'accent-btn' : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                                  }`}
                                >
                                  {opt.label}
                                </button>
                              );
                            })}
                          </div>
                        </div>
                        {loadingParts[job.jobId] ? (
                          <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                            <Loader2 className="h-3.5 w-3.5 animate-spin" />
                            {activeMode === '10v'
                              ? 'Grouping all files into verified 10-video ZIP parts…'
                              : `Preparing verified ~${activeMode.replace('mb', '')} MB ZIP parts…`}
                          </p>
                        ) : parts.length === 0 ? (
                          <p className="text-xs text-[var(--text-muted)]">No ZIP parts available.</p>
                        ) : (
                          <>
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                                {parts.length} verified ZIP parts · {totalPartFiles} files total ·{' '}
                                {savedPartsCount}/{parts.length} saved
                              </span>
                              <div className="flex flex-wrap items-center gap-1.5">
                                {isSavingThisBatch && onCancelSaveAllParts ? (
                                  <button
                                    type="button"
                                    onClick={onCancelSaveAllParts}
                                    className="inline-flex items-center gap-1 rounded-md border border-red-300 bg-red-50 px-2.5 py-1 text-[11px] font-semibold text-red-700 hover:bg-red-100 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300"
                                  >
                                    <Pause className="h-3 w-3" />
                                    <span>Pause Auto-Save</span>
                                  </button>
                                ) : (
                                  onSaveAllParts &&
                                  parts.length > 0 && (
                                    <button
                                      type="button"
                                      onClick={() =>
                                        onSaveAllParts(job.jobId, parts, {
                                          modeKey: activeMode,
                                          onlyMissing: savedPartsCount > 0 && missingPartsCount > 0,
                                        })
                                      }
                                      className="accent-btn inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-[11px] font-semibold"
                                    >
                                      <Download className="h-3 w-3" />
                                      <span>
                                        {savedPartsCount > 0 && missingPartsCount > 0
                                          ? `Retry Missing Parts (${missingPartsCount})`
                                          : activeMode === '10v'
                                            ? `Auto-Save All ${parts.length} Parts (10 Videos Each)`
                                            : `Auto-Save All ${parts.length} Parts`}
                                      </span>
                                    </button>
                                  )
                                )}
                              </div>
                            </div>
                            {mobile && parts.length > 1 && (
                              <p className="text-[11px] leading-snug text-sky-900 dark:text-sky-200">
                                One tap downloads and verifies every part in order with automatic retries. If iPhone Safari asks to allow downloads, tap Allow and keep this tab open until {parts.length}/{parts.length} are saved.
                              </p>
                            )}
                            <ul className="max-h-72 space-y-1.5 overflow-y-auto">
                              {parts.map((part) => {
                                const pKey = `${job.jobId}:part:${activeMode}:${part.index}`;
                                const pProg = dlProgress[pKey];
                                const pSaved = Boolean(dlSavedKeys[pKey]);
                                const pPct =
                                  pProg && pProg.total > 0 ? Math.round((pProg.loaded / pProg.total) * 100) : 0;
                                return (
                                  <li
                                    key={pKey}
                                    className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                                  >
                                    <div className="min-w-0 flex-1">
                                      <p className="truncate font-medium text-[var(--text-primary)]">{part.fileName}</p>
                                      <p className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                                        Part {part.index + 1}/{part.totalParts} · {part.entryCount} files · ~{formatBytes(part.estimatedSize)}
                                        {pSaved ? ' · Saved' : ''}
                                        {dlErrors[pKey] ? ` · ${dlErrors[pKey]}` : ''}
                                      </p>
                                    </div>
                                    <div className="flex items-center gap-1.5">
                                      <a
                                        href={part.url}
                                        download={part.fileName}
                                        title="Direct download link"
                                        className="inline-flex shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                                      >
                                        <ExternalLink className="h-3.5 w-3.5" />
                                      </a>
                                      <button
                                        type="button"
                                        disabled={Boolean(pProg)}
                                        onClick={() =>
                                          onStartChunkedSave(pKey, part.url, part.fileName, part.estimatedSize)
                                        }
                                        className="accent-btn inline-flex shrink-0 items-center gap-1 rounded-md px-2.5 py-1 text-[11px] font-semibold disabled:opacity-70"
                                      >
                                        {pProg ? (
                                          <Loader2 className="h-3 w-3 animate-spin" />
                                        ) : pSaved ? (
                                          <Check className="h-3 w-3" />
                                        ) : (
                                          <Download className="h-3 w-3" />
                                        )}
                                        <span>{pProg ? `Saving ${pPct}%` : pSaved ? 'Saved' : 'Save Part'}</span>
                                      </button>
                                    </div>
                                  </li>
                                );
                              })}
                            </ul>
                          </>
                        )}
                      </div>
                    );
                  })()}

                  {showEntries && (
                    <div className="space-y-2 rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)]/60 p-2.5">
                      {loadingEntries[job.jobId] ? (
                        <p className="flex items-center gap-1.5 text-xs text-[var(--text-muted)]">
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                          Loading files inside archive…
                        </p>
                      ) : entries.length === 0 ? (
                        <p className="text-xs text-[var(--text-muted)]">No individual files found in this archive.</p>
                      ) : (
                        <>
                          {onSaveAllEntries && entries.length > 1 && (
                            <div className="flex flex-wrap items-center justify-between gap-2 pb-1">
                              <span className="text-[11px] font-medium text-[var(--text-secondary)]">
                                {entries.length} files inside this archive
                              </span>
                              <button
                                type="button"
                                onClick={() => onSaveAllEntries(job.jobId, entries)}
                                className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)]"
                              >
                                <Download className="h-3 w-3" />
                                <span>Save All Videos ({entries.length})</span>
                              </button>
                            </div>
                          )}
                          <ul className="max-h-72 space-y-1.5 overflow-y-auto">
                            {entries.map((entry) => {
                              const eKey = `${job.jobId}:${entry.index}`;
                              const eProg = dlProgress[eKey];
                              const eSaved = Boolean(dlSavedKeys[eKey]);
                              const ePct =
                                eProg && eProg.total > 0 ? Math.round((eProg.loaded / eProg.total) * 100) : 0;
                              return (
                                <li
                                  key={eKey}
                                  className="flex flex-wrap items-center justify-between gap-2 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-2.5 py-2 text-xs"
                                >
                                  <div className="min-w-0 flex-1">
                                    <p className="truncate font-medium text-[var(--text-primary)]">{entry.fileName}</p>
                                    <p className="font-mono text-[11px] text-[var(--text-muted)] tabular-nums">
                                      {formatBytes(entry.size)}
                                      {eSaved ? ' · Saved' : ''}
                                      {dlErrors[eKey] ? ` · ${dlErrors[eKey]}` : ''}
                                    </p>
                                  </div>
                                  <div className="flex items-center gap-1.5">
                                    <a
                                      href={entry.url}
                                      download={entry.fileName}
                                      title="Direct download link"
                                      className="inline-flex shrink-0 items-center justify-center rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1 text-[var(--text-secondary)] hover:border-[var(--accent)] hover:text-[var(--text-primary)]"
                                    >
                                      <ExternalLink className="h-3.5 w-3.5" />
                                    </a>
                                    <button
                                      type="button"
                                      disabled={Boolean(eProg)}
                                      onClick={() =>
                                        onStartChunkedSave(eKey, entry.url, entry.fileName, entry.size)
                                      }
                                      className="inline-flex shrink-0 items-center gap-1 rounded-md border border-[var(--border-hairline)] bg-[var(--bg-subtle)] px-2.5 py-1 text-[11px] font-semibold text-[var(--text-primary)] hover:border-[var(--accent)] disabled:opacity-70"
                                    >
                                      {eProg ? (
                                        <Loader2 className="h-3 w-3 animate-spin" />
                                      ) : (
                                        <Download className="h-3 w-3" />
                                      )}
                                      <span>{eProg ? `${ePct}%` : eSaved ? 'Save Again' : 'Save Video'}</span>
                                    </button>
                                  </div>
                                </li>
                              );
                            })}
                          </ul>
                        </>
                      )}
                    </div>
                  )}

                  {/* Progress Track */}
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        job.status === 'error' || job.status === 'cancelled'
                          ? 'bg-red-500'
                          : zipProg
                            ? 'accent-gradient-bg'
                            : job.status === 'ready'
                              ? 'bg-emerald-500'
                              : 'accent-gradient-bg'
                      }`}
                      style={{
                        width: `${Math.max(2, Math.min(100, zipProg ? zipPct : job.percent))}%`,
                      }}
                    />
                  </div>

                  {job.error && (
                    <p className="text-xs font-medium text-red-600 dark:text-red-400">{job.error}</p>
                  )}

                  {/* Failure Manifest */}
                  {failures.length > 0 && (
                    <div className="border-t border-[var(--border-hairline)] pt-2">
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedFailures((prev) => ({ ...prev, [job.jobId]: !prev[job.jobId] }))
                        }
                        className="inline-flex items-center gap-1.5 text-xs font-semibold text-amber-600 dark:text-amber-400"
                      >
                        <AlertTriangle className="h-3.5 w-3.5" />
                        <span>{failures.length} files could not be saved</span>
                        {showFailures ? <ChevronUp className="h-3.5 w-3.5" /> : <ChevronDown className="h-3.5 w-3.5" />}
                      </button>

                      {showFailures && (
                        <ul className="mt-2 max-h-40 space-y-1 overflow-y-auto rounded-lg bg-[var(--bg-subtle)] p-2.5 font-mono text-[11px]">
                          {failures.map((f, idx) => (
                            <li key={`${f.itemId}-${idx}`} className="flex items-start justify-between gap-2">
                              <span className="truncate text-[var(--text-primary)]">{f.label}</span>
                              <span className="shrink-0 text-red-600 dark:text-red-400">{f.reason}</span>
                            </li>
                          ))}
                        </ul>
                      )}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Batch URL Intake Queue */}
      {batchQueue.length > 0 && (
        <section className="space-y-3">
          <div className="flex items-center justify-between">
            <h2 className="text-xs font-semibold uppercase tracking-wider text-[var(--text-muted)]">
              Batch URL Intake ({batchQueue.length})
            </h2>
            <div className="flex items-center gap-2">
              {batchRunning && (
                <button
                  type="button"
                  onClick={onCancelBatch}
                  className="rounded-lg border border-red-300 px-2.5 py-1 text-xs font-semibold text-red-600 hover:bg-red-50 dark:border-red-900 dark:text-red-400"
                >
                  Stop Batch
                </button>
              )}
              <button
                type="button"
                onClick={onClearBatch}
                className="rounded-lg border border-[var(--border-hairline)] px-2.5 py-1 text-xs font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]"
              >
                Clear List
              </button>
            </div>
          </div>

          <div className="surface-card divide-y divide-[var(--border-hairline)] overflow-hidden rounded-xl">
            {batchQueue.map((item) => (
              <div key={item.id} className="flex items-center justify-between gap-3 px-4 py-2.5 text-xs">
                <div className="min-w-0">
                  <p className="truncate font-mono text-[var(--text-primary)]">{item.query}</p>
                  <p className="text-[11px] text-[var(--text-muted)]">
                    {item.platform}
                    {item.error ? ` · ${item.error}` : ''}
                  </p>
                </div>
                <div className="shrink-0 font-mono text-[11px] tabular-nums">
                  {item.status === 'running' ? (
                    <span className="inline-flex items-center gap-1 accent-text font-semibold">
                      <Loader2 className="h-3 w-3 animate-spin" />
                      Fetching…
                    </span>
                  ) : item.status === 'done' ? (
                    <span className="font-semibold text-emerald-600 dark:text-emerald-400">
                      {item.itemsFound} items
                    </span>
                  ) : item.status === 'error' ? (
                    <span className="text-red-500">Failed</span>
                  ) : item.status === 'cancelled' ? (
                    <span className="text-[var(--text-muted)]">Cancelled</span>
                  ) : (
                    <span className="text-[var(--text-muted)]">Queued</span>
                  )}
                </div>
              </div>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}
