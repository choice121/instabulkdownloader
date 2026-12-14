import { AlertTriangle, CheckCircle2, ChevronDown, ChevronUp, Download, Loader2, RefreshCw, Trash2, X, XCircle } from 'lucide-react';
import { useState } from 'react';
import { formatBytes, formatSpeed } from '../lib/format';
import type { BatchIntakeItem, DownloadJobStatus } from '../types/instagram';

interface QueueViewProps {
  downloadJobs: DownloadJobStatus[];
  batchQueue: BatchIntakeItem[];
  onDownloadFile?: (url: string, fileName: string) => void;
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
  onDownloadFile,
  onCancelDownload,
  onRetryFailed,
  onRemoveJob,
  onCancelBatch,
  onClearBatch,
  onOpenStudio,
}: QueueViewProps) {
  const [expandedFailures, setExpandedFailures] = useState<Record<string, boolean>>({});
  const batchRunning = batchQueue.some((b) => b.status === 'running' || b.status === 'queued');

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="font-display text-lg font-bold text-[var(--text-primary)]">
            Export &amp; Batch Queue
          </h1>
          <p className="text-xs text-[var(--text-muted)]">
            Live streaming ZIP builds, direct-to-folder writes, failed item manifests, and multi-URL intake queue.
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
            No export jobs yet. Select items in the Studio and click Auto-Save ZIP to build one organized archive ready to extract.
          </div>
        ) : (
          <div className="space-y-3">
            {downloadJobs.map((job) => {
              const isRunning = job.status === 'queued' || job.status === 'processing';
              const failures = job.failures || [];
              const showFailures = Boolean(expandedFailures[job.jobId]);

              return (
                <div key={job.jobId} className="surface-card space-y-3 rounded-xl p-4">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0 space-y-0.5">
                      <div className="flex items-center gap-2">
                        {isRunning ? (
                          <Loader2 className="h-4 w-4 shrink-0 animate-spin accent-text" />
                        ) : job.status === 'ready' ? (
                          <CheckCircle2 className="h-4 w-4 shrink-0 text-emerald-500" />
                        ) : (
                          <XCircle className="h-4 w-4 shrink-0 text-red-500" />
                        )}
                        <p className="truncate font-display text-sm font-bold text-[var(--text-primary)]">
                          {job.fileName}
                        </p>
                      </div>
                      <p className="text-xs text-[var(--text-secondary)]">
                        {job.currentLabel} ·{' '}
                        <span className="font-mono tabular-nums">
                          {job.processedFiles}/{job.totalFiles} files
                        </span>
                        {job.bytesDownloaded > 0 && (
                          <span className="font-mono tabular-nums">
                            {' '}
                            · {formatBytes(job.bytesDownloaded)}
                          </span>
                        )}
                        {isRunning && job.speedBps > 0 && (
                          <span className="font-mono tabular-nums"> · {formatSpeed(job.speedBps)}</span>
                        )}
                      </p>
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
                            onDownloadFile ? (
                              <button
                                type="button"
                                onClick={() => onDownloadFile(job.downloadUrl!, job.fileName)}
                                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download ZIP
                              </button>
                            ) : (
                              <a
                                href={job.downloadUrl}
                                download={job.fileName}
                                className="accent-btn inline-flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-xs font-semibold"
                              >
                                <Download className="h-3.5 w-3.5" />
                                Download ZIP
                              </a>
                            )
                          )}
                          {failures.length > 0 && (
                            <button
                              type="button"
                              onClick={() => onRetryFailed(job)}
                              className="inline-flex items-center gap-1 rounded-lg border border-amber-400/60 bg-amber-50 px-3 py-1.5 text-xs font-semibold text-amber-800 hover:bg-amber-100 dark:bg-amber-950/30 dark:text-amber-300"
                            >
                              <RefreshCw className="h-3.5 w-3.5" />
                              Retry Failed ({failures.length})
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

                  {/* Progress Track */}
                  <div className="h-2 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                    <div
                      className={`h-full transition-all duration-300 ${
                        job.status === 'error' || job.status === 'cancelled'
                          ? 'bg-red-500'
                          : job.status === 'ready'
                            ? 'bg-emerald-500'
                            : 'accent-gradient-bg'
                      }`}
                      style={{ width: `${Math.max(2, Math.min(100, job.percent))}%` }}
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
