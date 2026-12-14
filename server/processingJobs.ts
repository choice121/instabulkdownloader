import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { sanitizeProcessingError } from './mediaAnalyzer';
import { masterMediaFile, normalizeMasteringOptions } from './mediaMaster';
import type { MasteringOptions, ProcessingJobStatus } from '../src/types/instagram';

const JOBS_ROOT = path.join(os.tmpdir(), 'mba-proc-jobs');
const MAX_STORED_JOBS = 24;
const JOB_TTL_MS = 30 * 60 * 1000;

interface InternalProcessingJob {
  status: ProcessingJobStatus;
  dir: string;
  inputPath: string;
  outputPath: string;
  controller: AbortController;
}

const jobs = new Map<string, InternalProcessingJob>();

function ensureJobsRoot() {
  if (!fs.existsSync(JOBS_ROOT)) {
    fs.mkdirSync(JOBS_ROOT, { recursive: true, mode: 0o700 });
  }
}

function cleanupJobFiles(entry: InternalProcessingJob) {
  fs.promises.rm(entry.dir, { recursive: true, force: true }).catch(() => {});
}

function pruneOldJobs() {
  const now = Date.now();
  for (const [id, entry] of jobs.entries()) {
    const isTerminal =
      entry.status.status === 'ready' ||
      entry.status.status === 'error' ||
      entry.status.status === 'cancelled';
    if (isTerminal && now - entry.status.updatedAt > JOB_TTL_MS) {
      cleanupJobFiles(entry);
      jobs.delete(id);
    }
  }
  while (jobs.size > MAX_STORED_JOBS) {
    const oldest = Array.from(jobs.entries()).find(
      ([, e]) => e.status.status === 'ready' || e.status.status === 'error' || e.status.status === 'cancelled'
    );
    if (!oldest) break;
    cleanupJobFiles(oldest[1]);
    jobs.delete(oldest[0]);
  }
}

export function listProcessingJobs(): ProcessingJobStatus[] {
  pruneOldJobs();
  return Array.from(jobs.values())
    .map((e) => ({ ...e.status }))
    .sort((a, b) => b.createdAt - a.createdAt);
}

export function getProcessingJob(jobId: string): ProcessingJobStatus | null {
  if (!/^[a-f0-9-]{16,40}$/i.test(jobId)) return null;
  const entry = jobs.get(jobId);
  return entry ? { ...entry.status } : null;
}

export function getProcessingJobOutput(
  jobId: string
): { filePath: string; fileName: string; ext: string } | null {
  if (!/^[a-f0-9-]{16,40}$/i.test(jobId)) return null;
  const entry = jobs.get(jobId);
  if (!entry || entry.status.status !== 'ready') return null;

  const resolvedRoot = path.resolve(JOBS_ROOT);
  const resolvedOut = path.resolve(entry.outputPath);
  if (!resolvedOut.startsWith(resolvedRoot + path.sep)) return null;
  if (!fs.existsSync(resolvedOut)) return null;

  return {
    filePath: resolvedOut,
    fileName: entry.status.filename,
    ext: entry.status.ext,
  };
}

export function cancelProcessingJob(jobId: string): ProcessingJobStatus | null {
  if (!/^[a-f0-9-]{16,40}$/i.test(jobId)) return null;
  const entry = jobs.get(jobId);
  if (!entry) return null;
  if (
    entry.status.status === 'queued' ||
    entry.status.status === 'analyzing' ||
    entry.status.status === 'processing' ||
    entry.status.status === 'validating'
  ) {
    entry.controller.abort();
    entry.status.status = 'cancelled';
    entry.status.stageLabel = 'Cancelled';
    entry.status.updatedAt = Date.now();
    cleanupJobFiles(entry);
  }
  return { ...entry.status };
}

export function startProcessingJob(params: {
  sourceUrl: URL;
  referer?: string;
  ext: string;
  filename: string;
  subtitlesText?: string;
  mastering?: Partial<MasteringOptions>;
}): ProcessingJobStatus {
  ensureJobsRoot();
  pruneOldJobs();

  const jobId = crypto.randomUUID();
  const safeExt =
    params.ext.replace(/[^a-z0-9]/gi, '').toLowerCase().slice(0, 8) || 'mp4';
  const safeName =
    params.filename.replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96) || `processed.${safeExt}`;
  const mastering = normalizeMasteringOptions(params.mastering);
  const dir = path.join(JOBS_ROOT, jobId);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });

  const inputPath = path.join(dir, `source.${safeExt}`);
  const outputPath = path.join(dir, `output.${safeExt}`);
  const now = Date.now();

  const entry: InternalProcessingJob = {
    status: {
      jobId,
      status: 'queued',
      stageLabel: 'Queued for download & analysis',
      percent: 5,
      filename: safeName,
      ext: safeExt,
      profile: mastering.profile,
      analysis: null,
      qa: null,
      createdAt: now,
      updatedAt: now,
    },
    dir,
    inputPath,
    outputPath,
    controller: new AbortController(),
  };

  jobs.set(jobId, entry);

  void (async () => {
    try {
      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      };
      if (params.referer) headers.Referer = params.referer;

      const dlSignal = AbortSignal.any([entry.controller.signal, AbortSignal.timeout(90_000)]);
      entry.status.stageLabel = 'Fetching source media into isolated workspace';
      entry.status.percent = 10;
      entry.status.updatedAt = Date.now();

      const upstream = await fetch(params.sourceUrl.toString(), { headers, signal: dlSignal });
      if (!upstream.ok || !upstream.body) {
        throw new Error(`Upstream HTTP ${upstream.status}`);
      }
      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
        throw new Error('Upstream returned HTML instead of media.');
      }

      await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(inputPath), {
        signal: dlSignal,
      });

      if (entry.controller.signal.aborted) return;

      const result = await masterMediaFile(
        inputPath,
        outputPath,
        {
          ext: safeExt,
          subtitlesText: params.subtitlesText,
          mastering,
          onStage: (stage, label, percent) => {
            entry.status.status = stage;
            entry.status.stageLabel = label;
            entry.status.percent = percent;
            entry.status.updatedAt = Date.now();
          },
        },
        entry.controller.signal
      );

      // Remove raw source promptly to save container disk space
      await fs.promises.unlink(inputPath).catch(() => {});

      if (entry.controller.signal.aborted) return;

      entry.status.status = 'ready';
      entry.status.stageLabel = result.qa?.passed === false ? 'Completed with QA errors' : 'Completed & validated';
      entry.status.percent = 100;
      entry.status.analysis = result.analysis;
      entry.status.qa = result.qa;
      entry.status.outputUrl = `/api/v1/processing/jobs/${jobId}/output`;
      entry.status.updatedAt = Date.now();
    } catch (err) {
      await fs.promises.unlink(inputPath).catch(() => {});
      await fs.promises.unlink(outputPath).catch(() => {});
      if (entry.controller.signal.aborted || (err instanceof Error && err.name === 'AbortError')) {
        entry.status.status = 'cancelled';
        entry.status.stageLabel = 'Cancelled';
      } else {
        entry.status.status = 'error';
        entry.status.stageLabel = 'Failed';
        entry.status.error = sanitizeProcessingError(
          err instanceof Error ? err.message : 'Processing failed'
        );
      }
      entry.status.updatedAt = Date.now();
      cleanupJobFiles(entry);
    }
  })();

  return { ...entry.status };
}
