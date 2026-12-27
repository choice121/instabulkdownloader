import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { Readable } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { ZipArchive } from 'archiver';
import { createServer as createViteServer } from 'vite';
import { apifyPool } from './server/apifyPool';
import { renderPrivacyPolicyHtml, renderTermsOfServiceHtml } from './server/legalPages';
import {
  abortInspectJob,
  fetchMediaByTab,
  fetchProfileWithApify,
  fetchSinglePostByUrl,
  getInspectJob,
  isAllowedInstagramMediaUrl,
  parseInstagramInput,
  resolveInstagramItemsMedia,
  startInspectJob,
  subscribeInspectJob,
} from './server/instagramService';
import {
  analyzeMedia,
  getProcessingCapabilities,
  sanitizeProcessingError,
} from './server/mediaAnalyzer';
import {
  getFfmpegStatus,
  getWorkerPoolStats,
  masterMediaFile,
  normalizeMasteringOptions,
  ORIGINAL_MUTE_DEFAULTS,
  PROFESSIONAL_REMASTER_DEFAULTS,
} from './server/mediaMaster';
import {
  buildMasterCacheKey,
  getCachedMasterFile,
  storeMasterCacheFile,
} from './server/masterCache';
import {
  cancelProcessingJob,
  getProcessingJob,
  getProcessingJobOutput,
  listProcessingJobs,
  startProcessingJob,
} from './server/processingJobs';
import {
  abortDownloadJob,
  buildOrGetDownloadJobPartFile,
  deleteDownloadJob,
  getDownloadJob,
  getDownloadJobEntryLocation,
  getDownloadJobFile,
  getDownloadJobStagedFile,
  listDownloadJobEntries,
  listDownloadJobParts,
  listDownloadJobs,
  resumeDownloadJob,
  SAFE_DEFAULT_PART_BYTES,
  startDownloadJob,
  subscribeDownloadJob,
  verifyDownloadJobArchive,
} from './server/zipWorker';
import { resolveTikTokNoWatermarkUrls } from './server/tiktokService';
import { resolveYouTubeMediaUrls } from './server/youtubeService';
import {
  clearPlatformSessionCookies,
  downloadWithYtdlpToFile,
  getYtdlpStatus,
  setPlatformSessionCookies,
  validateExternalMediaTargetUrl,
} from './server/ytdlpEngine';
import {
  autoBootstrapCloudEnv,
  clearDownloadedInCloud,
  deleteBookmarkInCloud,
  deleteDownloadedInCloud,
  deleteFetchedProfileSnapshot,
  getFetchedProfileSnapshot,
  getSupabaseSyncStatus,
  isSupabaseConfigured,
  pullFullCloudBootstrap,
  resolveAndConnectSupabase,
  saveStudioStateInCloud,
  syncCredentialsWithCloud,
  upsertBookmarkInCloud,
  upsertDownloadedInCloud,
  upsertFetchedProfileSnapshot,
  type CloudWorkspaceMeta,
} from './server/supabaseSync';
import {
  assignCloudVaultAssetAccount,
  cleanupPostedCloudVaultFiles,
  deleteCloudVaultAssetFile,
  fetchCloudVaultObjectStream,
  getCloudVaultAssetById,
  getCloudVaultJob,
  getCloudVaultStatus,
  listCloudVaultAssets,
  listCloudVaultJobs,
  markLegacyItemsUsed,
  startCloudVaultSaveJob,
  updateCloudVaultAssetFields,
  updateCloudVaultAssetStatus,
} from './server/cloudVault';
import {
  getCloudAutopilotJob,
  listCloudAutopilotJobs,
  startCloudAutopilotJob,
} from './server/autopilotService';
import {
  clearBufferApiKey,
  getBufferStatus,
  dismissBufferComment,
  listBufferComments,
  replyToBufferComment,
  saveBufferApiKey,
  scheduleBufferVideoPost,
} from './server/bufferService';
import { getSeoInsights, syncSeoInsights } from './server/insightsService';
import {
  bulkUpdateCommentReviewStatus,
  dismissReviewedComment,
  sendSingleReviewedReply,
  syncCommentReviewQueue,
  updateCommentAutomationSettings,
  updateCommentReviewItem,
  type ReviewItemStatus,
} from './server/commentReviewService';
import {
  getPinAlertsState,
  markPinAlertDone,
  saveResendApiKey,
  sendTestPinAlertEmail,
  updatePinAlertConfig,
} from './server/pinAlertService';
import {
  getAutoRefillConfig,
  runQueueRefillCheck,
  updateAutoRefillConfig,
} from './server/autoRefillService';
import {
  APPROVED_CITY_MARKETS,
  DEFAULT_SCHEDULE_TIMEZONE,
  MAX_DAILY_POSTS_PER_ACCOUNT,
  computeNextSpacedSlot,
  generatePropertyPostPlan,
  getZonedDayKey,
  rebuildPlanText,
  validatePropertyPostPlan,
} from './server/postComposer';
import { preparePropertyVideoAsset } from './server/videoPrep';
import {
  TIKTOK_CALLBACK_PATH,
  TIKTOK_STATE_COOKIE_NAME,
  buildTikTokAuthorizeUrl,
  completeTikTokOAuthCallback,
  disconnectTikTokAccount,
  fetchTikTokPublishStatus,
  getTikTokDraftsStatus,
  parseCookieHeader,
  renderTikTokOAuthCallbackHtml,
  saveTikTokCredentials,
  scheduleCloudAssetForTikTokInbox,
  sendCloudAssetToTikTokDrafts,
  startVaultScheduleDispatcher,
} from './server/tiktokDrafts';
import type {
  CloudAssetStatus,
  DownloadOptions,
  InspectTab,
  InstagramMediaItem,
  MasteringOptions,
  PlatformType,
  PropertyPostPlan,
  YouTubeFormat,
  YouTubeQuality,
} from './src/types/instagram';

async function startServer() {
  await autoBootstrapCloudEnv();
  await apifyPool.initVault();

  const app = express();
  app.set('trust proxy', 1);
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '25mb' }));

  // Allow Companion Browser Extension & supported social origins to talk to /api/v1/*
  app.use('/api/v1', (req, res, next) => {
    const origin = req.headers.origin || '';
    if (
      origin.startsWith('chrome-extension://') ||
      origin.startsWith('moz-extension://') ||
      origin.startsWith('edge-extension://') ||
      /^https:\/\/(?:www\.)?(youtube\.com|tiktok\.com|instagram\.com)$/i.test(origin) ||
      /^http:\/\/localhost:\d+$/i.test(origin)
    ) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PATCH, DELETE, OPTIONS');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type');
    }
    if (req.method === 'OPTIONS') {
      return res.status(204).end();
    }
    next();
  });

  // Health & Direct Engine + Apify token pool + Supabase cloud sync summary (never returns raw secrets)
  app.get('/api/v1/system/status', async (_req, res) => {
    await apifyPool.initVault();
    const [summary, ffmpeg, ytdlp, processing, supabase] = await Promise.all([
      Promise.resolve(apifyPool.getSummary()),
      getFfmpegStatus(),
      getYtdlpStatus(),
      getProcessingCapabilities(getWorkerPoolStats()),
      getSupabaseSyncStatus(),
    ]);
    res.json({
      ok: true,
      unlimited: true,
      ffmpeg,
      ytdlp,
      processing,
      supabase,
      apify: summary,
    });
  });

  // Cloud Sync (Supabase isolated `mba` schema) endpoints
  app.get('/api/v1/sync/status', async (_req, res) => {
    const status = await getSupabaseSyncStatus();
    res.json(status);
  });

  app.get('/api/v1/sync/bootstrap', async (_req, res) => {
    const data = await pullFullCloudBootstrap();
    res.json(data);
  });

  app.get('/api/v1/sync/profile', async (req, res) => {
    try {
      const cacheKey = typeof req.query.cacheKey === 'string' ? req.query.cacheKey : undefined;
      const platform = typeof req.query.platform === 'string' ? (req.query.platform as PlatformType) : undefined;
      const query = typeof req.query.query === 'string' ? req.query.query : undefined;
      const tab = typeof req.query.tab === 'string' ? (req.query.tab as InspectTab) : undefined;

      const snapshot = await getFetchedProfileSnapshot({ cacheKey, platform, query, tab });
      if (!snapshot) {
        return res.status(404).json({ error: 'Saved profile snapshot not found.' });
      }
      return res.json(snapshot);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load profile snapshot.' });
    }
  });

  app.post('/api/v1/sync/profile', async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        return res.json({ ok: false, configured: false });
      }
      const { platform, query, tab = 'posts', profile = null, items = [], hasMore = false, fetchedAt } =
        (req.body || {}) as {
          platform?: PlatformType;
          query?: string;
          tab?: InspectTab;
          profile?: import('./src/types/instagram').InstagramProfile | null;
          items?: InstagramMediaItem[];
          hasMore?: boolean;
          fetchedAt?: number;
        };
      const snapshot = await upsertFetchedProfileSnapshot({
        platform: platform === 'youtube' || platform === 'tiktok' ? platform : 'instagram',
        query: String(query || ''),
        tab,
        profile,
        items: Array.isArray(items) ? items : [],
        hasMore: Boolean(hasMore),
        fetchedAt,
      });
      return res.json({ ok: true, configured: true, snapshot });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save profile snapshot.' });
    }
  });

  app.delete('/api/v1/sync/history/:id', async (req, res) => {
    try {
      await deleteFetchedProfileSnapshot(req.params.id);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete history entry.' });
    }
  });

  app.post('/api/v1/sync/bookmark', async (req, res) => {
    try {
      const { creator, remove } = (req.body || {}) as {
        creator?: import('./src/types/instagram').SavedCreator;
        remove?: boolean;
      };
      if (!creator?.id) {
        return res.status(400).json({ error: 'Missing creator payload.' });
      }
      if (remove) {
        await deleteBookmarkInCloud(creator.id);
      } else {
        await upsertBookmarkInCloud(creator);
      }
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sync bookmark.' });
    }
  });

  app.post('/api/v1/sync/downloaded', async (req, res) => {
    try {
      const { records } = (req.body || {}) as {
        records?: import('./src/types/instagram').DownloadedRecord[];
      };
      if (Array.isArray(records) && records.length > 0) {
        await upsertDownloadedInCloud(records);
      }
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to sync downloaded records.' });
    }
  });

  app.delete('/api/v1/sync/downloaded/:key', async (req, res) => {
    try {
      await deleteDownloadedInCloud(req.params.key);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to delete downloaded record.' });
    }
  });

  app.delete('/api/v1/sync/downloaded', async (_req, res) => {
    try {
      await clearDownloadedInCloud();
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to clear downloaded records.' });
    }
  });

  app.post('/api/v1/sync/state', async (req, res) => {
    try {
      if (!isSupabaseConfigured()) {
        return res.json({ ok: false, configured: false });
      }
      const { settings, workspaceMeta } = (req.body || {}) as {
        settings?: import('./src/types/instagram').StudioSettings;
        workspaceMeta?: CloudWorkspaceMeta;
      };
      await saveStudioStateInCloud({ settings, workspaceMeta });
      return res.json({ ok: true, configured: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to save studio state.' });
    }
  });

  // Cloud Video Vault endpoints (isolated private Supabase Storage)
  app.get('/api/v1/vault/status', async (_req, res) => {
    try {
      const status = await getCloudVaultStatus(false);
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to check Cloud Vault status.' });
    }
  });

  app.get('/api/v1/vault/assets', async (req, res) => {
    try {
      const status = typeof req.query.status === 'string' ? req.query.status : undefined;
      const platform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
      const owner = typeof req.query.owner === 'string' ? req.query.owner : undefined;
      const search = typeof req.query.search === 'string' ? req.query.search : undefined;
      const rawSort = typeof req.query.sort === 'string' ? req.query.sort : undefined;
      const sort =
        rawSort === 'oldest_source' || rawSort === 'newest_source' || rawSort === 'newest_archived'
          ? rawSort
          : undefined;
      const includeDeletedFiles = req.query.includeDeletedFiles !== '0';
      const assets = await listCloudVaultAssets({ status, platform, owner, search, includeDeletedFiles, sort });
      return res.json({ assets });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to list Cloud Vault assets.' });
    }
  });

  app.post('/api/v1/vault/save', async (req, res) => {
    try {
      const { items = [], skipDuplicates = true, ytQuality, ytFormat, mastering } = (req.body || {}) as {
        items?: InstagramMediaItem[];
        skipDuplicates?: boolean;
        ytQuality?: YouTubeQuality;
        ytFormat?: YouTubeFormat;
        mastering?: Partial<MasteringOptions>;
      };
      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Select at least one media item to save to Cloud Vault.' });
      }
      const job = await startCloudVaultSaveJob(items, {
        skipDuplicates: Boolean(skipDuplicates),
        ytQuality,
        ytFormat,
        mastering,
      });
      return res.status(202).json(job);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to start Cloud Vault save.' });
    }
  });

  app.get('/api/v1/vault/jobs', (_req, res) => {
    return res.json({ jobs: listCloudVaultJobs() });
  });

  app.get('/api/v1/vault/jobs/:jobId', (req, res) => {
    const job = getCloudVaultJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Cloud Vault job not found.' });
    }
    return res.json(job);
  });

  app.get('/api/v1/vault/assets/:id/stream', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const asset = await getCloudVaultAssetById(id);
      if (!asset) {
        return res.status(404).json({ error: 'Cloud Vault asset not found.' });
      }
      if (!asset.fileAvailable) {
        return res.status(410).json({ error: 'Video file was removed to save cloud space (duplicate protection remains active).' });
      }
      const rangeHeader = typeof req.headers.range === 'string' ? req.headers.range : undefined;
      const useRaw = req.query.raw === '1';
      const upstream = await fetchCloudVaultObjectStream(asset, rangeHeader, { useRaw });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status || 502).json({ error: `Cloud storage returned HTTP ${upstream.status}` });
      }

      const ext = path.extname(asset.objectKey).replace(/^\./, '') || 'mp4';
      const safeName = `${asset.owner}_${asset.shortcode}.${ext}`
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 96);

      res.status(upstream.status);
      res.setHeader('Content-Type', asset.mimeType || upstream.headers.get('content-type') || 'video/mp4');
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Accept-Ranges', 'bytes');
      res.setHeader('Cache-Control', 'private, max-age=3600');
      if (req.query.download === '1') {
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      } else {
        res.setHeader('Content-Disposition', `inline; filename="${safeName}"`);
      }
      const len = upstream.headers.get('content-length');
      if (len) res.setHeader('Content-Length', len);
      const cr = upstream.headers.get('content-range');
      if (cr) res.setHeader('Content-Range', cr);

      if (!upstream.body) {
        return res.end();
      }
      const nodeStream = Readable.fromWeb(upstream.body as never);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      return nodeStream.pipe(res);
    } catch (err) {
      if (res.headersSent) return;
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to stream Cloud Vault asset.' });
    }
  });

  app.patch('/api/v1/vault/assets/:id/status', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const { status, deleteFile = false } = (req.body || {}) as {
        status?: CloudAssetStatus;
        deleteFile?: boolean;
      };
      if (!status || !['ready', 'shared', 'posted'].includes(status)) {
        return res.status(400).json({ error: 'Invalid status. Use ready, shared, or posted.' });
      }
      const updated = await updateCloudVaultAssetStatus(id, status, { deleteFile: Boolean(deleteFile) });
      if (!updated) {
        return res.status(404).json({ error: 'Cloud Vault asset not found.' });
      }
      return res.json({ ok: true, asset: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to update asset status.' });
    }
  });

  app.delete('/api/v1/vault/assets/:id/file', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const updated = await deleteCloudVaultAssetFile(id);
      if (!updated) {
        return res.status(404).json({ error: 'Cloud Vault asset not found.' });
      }
      return res.json({ ok: true, asset: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to remove cloud file.' });
    }
  });

  app.post('/api/v1/vault/cleanup', async (req, res) => {
    try {
      const { olderThanDays = 7 } = (req.body || {}) as { olderThanDays?: number };
      const result = await cleanupPostedCloudVaultFiles(Number(olderThanDays));
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to run cloud cleanup.' });
    }
  });

  app.patch('/api/v1/vault/assets/:id/assign', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const { targetAccountId = null, targetAccountLabel = null } = (req.body || {}) as {
        targetAccountId?: string | null;
        targetAccountLabel?: string | null;
      };
      const updated = await assignCloudVaultAssetAccount(
        id,
        targetAccountId ? String(targetAccountId).trim() : null,
        targetAccountLabel ? String(targetAccountLabel).trim() : null
      );
      if (!updated) return res.status(404).json({ error: 'Cloud Vault asset not found.' });
      return res.json({ ok: true, asset: updated });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to assign account.' });
    }
  });

  app.post('/api/v1/vault/assets/:id/send-tiktok-draft', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const { openId, allowReassign = false } = (req.body || {}) as {
        openId?: string;
        allowReassign?: boolean;
      };
      if (!openId || !String(openId).trim()) {
        return res.status(400).json({ error: 'Select a connected TikTok account first.' });
      }
      const result = await sendCloudAssetToTikTokDrafts({
        assetId: id,
        openId: String(openId).trim(),
        allowReassign: Boolean(allowReassign),
      });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to send draft to TikTok.' });
    }
  });

  app.post('/api/v1/vault/assets/:id/check-tiktok-status', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const result = await fetchTikTokPublishStatus(id);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not check TikTok status.' });
    }
  });

  // Choice Properties Reach v2 Composer, FFmpeg Prep & Multi-Account Scheduler API
  app.get('/api/v1/studio/markets', (_req, res) => {
    return res.json({ markets: APPROVED_CITY_MARKETS, maxDailyPerAccount: MAX_DAILY_POSTS_PER_ACCOUNT });
  });

  app.get('/api/v1/studio/next-slot', async (req, res) => {
    try {
      const targetId = typeof req.query.targetId === 'string' ? req.query.targetId.trim() : '';
      const staggerMinutes = Number(req.query.staggerMinutes || 0);
      const allAssets = await listCloudVaultAssets({});
      const existing = allAssets
        .filter((a) => a.scheduledFor && (!targetId || a.targetAccountId === targetId) && a.status !== 'posted')
        .map((a) => Number(a.scheduledFor));
      return res.json({
        dueAtMs: computeNextSpacedSlot(existing, Date.now(), {
          timeZone: DEFAULT_SCHEDULE_TIMEZONE,
          staggerMinutes: Number.isFinite(staggerMinutes) ? staggerMinutes : 0,
        }),
        timeZone: DEFAULT_SCHEDULE_TIMEZONE,
        maxDailyPerAccount: MAX_DAILY_POSTS_PER_ACCOUNT,
      });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to compute next slot.' });
    }
  });

  app.post('/api/v1/vault/assets/:id/generate-plan', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const asset = await getCloudVaultAssetById(id);
      if (!asset) return res.status(404).json({ error: 'Cloud Vault asset not found.' });

      const body = (req.body || {}) as Record<string, any>;
      const accountKey = String(body.accountKey || asset.targetAccountId || 'default');
      const accountLabel =
        typeof body.accountLabel === 'string' && body.accountLabel.trim()
          ? body.accountLabel.trim()
          : asset.targetAccountLabel || undefined;

      const allAssets = await listCloudVaultAssets({});
      const existingScheduled = allAssets
        .filter(
          (a) =>
            a.scheduledFor &&
            a.status !== 'posted' &&
            (!accountKey || accountKey === 'default' || a.targetAccountId === accountKey)
        )
        .map((a) => Number(a.scheduledFor));
      const suggestedSlotMs = computeNextSpacedSlot(existingScheduled, Date.now(), {
        timeZone: DEFAULT_SCHEDULE_TIMEZONE,
      });
      const targetDayKey = getZonedDayKey(suggestedSlotMs, DEFAULT_SCHEDULE_TIMEZONE);
      const inferredSlotIndex = existingScheduled.filter(
        (ts) => getZonedDayKey(ts, DEFAULT_SCHEDULE_TIMEZONE) === targetDayKey
      ).length;
      const slotIndexInDay =
        typeof body.slotIndexInDay === 'number' && Number.isFinite(body.slotIndexInDay)
          ? body.slotIndexInDay
          : inferredSlotIndex;

      const plan = await generatePropertyPostPlan({
        accountKey,
        accountLabel,
        city: body.city,
        state: body.state,
        neighborhood: body.neighborhood,
        beds: body.beds,
        baths: body.baths,
        priceMonthly: body.priceMonthly,
        postType: body.postType,
        style: body.style,
        intentMode: body.intentMode,
        slotIndexInDay,
        layout: body.layout,
        sourceCaption: asset.caption,
        okcWeighted: Boolean(body.okcWeighted),
        burnOverlay: body.burnOverlay !== false,
        muteAudio: Boolean(body.muteAudio),
        refreshFingerprint: body.refreshFingerprint !== false,
        trimStartSec: body.trimStartSec,
        trimEndSec: body.trimEndSec,
        coverOffsetMs: body.coverOffsetMs,
        speedFactor: body.speedFactor,
        zoomCropFactor: body.zoomCropFactor,
        mirrorVideo: Boolean(body.mirrorVideo),
        audioRemixMode: body.audioRemixMode,
      });

      const updated = await updateCloudVaultAssetFields(id, {
        post_plan_json: plan,
      });

      return res.json({
        ok: true,
        plan,
        suggestedSlotMs,
        timeZone: DEFAULT_SCHEDULE_TIMEZONE,
        asset: updated || asset,
      });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to generate property post plan.' });
    }
  });

  // Cloud Autopilot Batch Remaster & Spaced Scheduler (Oldest -> Newest, 5/day/account)
  app.post('/api/v1/vault/autopilot/start', async (req, res) => {
    try {
      const body = (req.body || {}) as Record<string, any>;
      const intentMode =
        body.intentMode === 'discovery' || body.intentMode === 'second_chance'
          ? body.intentMode
          : 'auto_3_plus_2';
      const job = await startCloudAutopilotJob({
        batchSize: body.batchSize ? Number(body.batchSize) : 15,
        channel: body.channel === 'tiktok_inbox' ? 'tiktok_inbox' : 'buffer',
        order: body.order === 'newest_source' ? 'newest_source' : 'oldest_source',
        intentMode,
        timeZone:
          typeof body.timeZone === 'string' && body.timeZone.trim()
            ? body.timeZone.trim()
            : DEFAULT_SCHEDULE_TIMEZONE,
        owner: typeof body.owner === 'string' ? body.owner : undefined,
        assetIds: Array.isArray(body.assetIds) ? body.assetIds : undefined,
        targetIds: Array.isArray(body.targetIds) ? body.targetIds : undefined,
        okcWeighted: Boolean(body.okcWeighted),
        mirrorVideo: Boolean(body.mirrorVideo),
        audioRemixMode:
          body.audioRemixMode === 'mute' ||
          body.audioRemixMode === 'original' ||
          body.audioRemixMode === 'unique_remix'
            ? body.audioRemixMode
            : 'library_music',
        postType: body.postType,
        style: body.style,
        maxDailyPosts: body.maxDailyPosts ? Number(body.maxDailyPosts) : 3,
        jitterEnabled: body.jitterEnabled !== false,
      });
      return res.status(202).json(job);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to start Cloud Autopilot batch.',
      });
    }
  });

  app.get('/api/v1/vault/autopilot/jobs', (_req, res) => {
    return res.json({ jobs: listCloudAutopilotJobs() });
  });

  app.get('/api/v1/vault/autopilot/:jobId', (req, res) => {
    const job = getCloudAutopilotJob(req.params.jobId);
    if (!job) return res.status(404).json({ error: 'Autopilot job not found.' });
    return res.json(job);
  });

  app.post('/api/v1/vault/mark-legacy-used', async (req, res) => {
    try {
      const body = (req.body || {}) as { items?: InstagramMediaItem[]; assetIds?: string[] };
      let markedCount = 0;

      if (Array.isArray(body.items) && body.items.length > 0) {
        const resItems = await markLegacyItemsUsed(body.items);
        markedCount += resItems.markedCount;
      }

      if (Array.isArray(body.assetIds) && body.assetIds.length > 0) {
        for (const id of body.assetIds) {
          const updated = await updateCloudVaultAssetStatus(String(id), 'posted', { deleteFile: true }).catch(
            () => null
          );
          if (updated) markedCount += 1;
        }
      }

      if (markedCount === 0) {
        return res.status(400).json({ error: 'Select at least one post or vault video to mark as legacy-used.' });
      }
      return res.json({ ok: true, markedCount });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to mark legacy items as used.',
      });
    }
  });

  app.patch('/api/v1/vault/assets/:id/plan', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const asset = await getCloudVaultAssetById(id);
      if (!asset) return res.status(404).json({ error: 'Cloud Vault asset not found.' });

      const body = (req.body || {}) as { plan?: PropertyPostPlan; rebuildFromMeta?: boolean };
      if (!body.plan) return res.status(400).json({ error: 'Missing plan payload.' });

      let nextPlan: PropertyPostPlan = {
        ...body.plan,
        updatedAt: Date.now(),
      };
      if (body.rebuildFromMeta) {
        nextPlan = rebuildPlanText(nextPlan);
      } else {
        const validation = validatePropertyPostPlan(nextPlan);
        nextPlan.compliancePassed = validation.passed;
        nextPlan.complianceIssues = validation.issues;
      }

      const updated = await updateCloudVaultAssetFields(id, {
        post_plan_json: nextPlan,
      });
      return res.json({ ok: true, plan: nextPlan, asset: updated || asset });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save post plan.' });
    }
  });

  app.post('/api/v1/vault/assets/:id/prepare-video', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const asset = await getCloudVaultAssetById(id);
      if (!asset) return res.status(404).json({ error: 'Cloud Vault asset not found.' });

      const body = (req.body || {}) as { plan?: PropertyPostPlan };
      const plan = body.plan || asset.postPlan || (await generatePropertyPostPlan({ sourceCaption: asset.caption }));

      const result = await preparePropertyVideoAsset({ assetId: id, plan });
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to render prepared video.' });
    }
  });

  app.post('/api/v1/vault/assets/:id/schedule', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const asset = await getCloudVaultAssetById(id);
      if (!asset) return res.status(404).json({ error: 'Cloud Vault asset not found.' });

      const body = (req.body || {}) as {
        channel?: 'buffer' | 'tiktok_inbox';
        targetId?: string;
        targetLabel?: string;
        organizationId?: string;
        dueAtMs?: number;
        allowReassign?: boolean;
        forceBypassCompliance?: boolean;
        plan?: PropertyPostPlan;
      };

      const channel = body.channel === 'buffer' ? 'buffer' : 'tiktok_inbox';
      const targetId = String(body.targetId || asset.targetAccountId || '').trim();
      if (!targetId) {
        return res.status(400).json({ error: 'Select a target account or Buffer channel first.' });
      }

      let activePlan = body.plan || asset.postPlan;
      if (activePlan) {
        const validation = validatePropertyPostPlan(activePlan);
        activePlan = {
          ...activePlan,
          compliancePassed: validation.passed,
          complianceIssues: validation.issues,
          updatedAt: Date.now(),
        };
        await updateCloudVaultAssetFields(id, { post_plan_json: activePlan });
        if (!validation.passed && !body.forceBypassCompliance) {
          return res.status(400).json({
            error: `Compliance check failed: ${validation.issues[0] || 'Fix issues before scheduling.'}`,
            issues: validation.issues,
          });
        }
      }

      // Compute spaced slot in America/Chicago if none provided
      const allAssets = await listCloudVaultAssets({});
      const existingForAccount = allAssets
        .filter((a) => a.id !== id && a.scheduledFor && a.status !== 'posted' && a.targetAccountId === targetId)
        .map((a) => Number(a.scheduledFor));

      const dueAtMs =
        body.dueAtMs && Number.isFinite(Number(body.dueAtMs)) && Number(body.dueAtMs) > Date.now()
          ? Number(body.dueAtMs)
          : computeNextSpacedSlot(existingForAccount, Date.now(), { timeZone: DEFAULT_SCHEDULE_TIMEZONE });

      // Guardrail: enforce 5/day limit using US Central (America/Chicago) calendar dates
      const targetDayKey = getZonedDayKey(dueAtMs, DEFAULT_SCHEDULE_TIMEZONE);
      const sameDayCount = existingForAccount.filter(
        (ts) => getZonedDayKey(ts, DEFAULT_SCHEDULE_TIMEZONE) === targetDayKey
      ).length;
      if (sameDayCount >= MAX_DAILY_POSTS_PER_ACCOUNT && !body.forceBypassCompliance) {
        return res.status(400).json({
          error: `Spacing guardrail: this account already has ${MAX_DAILY_POSTS_PER_ACCOUNT} scheduled posts on ${targetDayKey} (US Central). Pick another day or click Auto-Slot.`,
        });
      }

      if (channel === 'buffer') {
        const captionText =
          activePlan?.fullCaption ||
          asset.caption ||
          'Check out our available rentals. Text the number in our profile.';
        const result = await scheduleBufferVideoPost({
          assetId: id,
          channelId: targetId,
          organizationId: body.organizationId,
          channelLabel: body.targetLabel,
          dueAtMs,
          text: captionText,
          coverOffsetMs: activePlan?.coverOffsetMs ?? 3000,
        });
        return res.json({ ok: true, mode: 'buffer', dueAtMs, ...result });
      }

      // TikTok Inbox scheduled dispatch
      const updated = await scheduleCloudAssetForTikTokInbox({
        assetId: id,
        openId: targetId,
        dueAtMs,
        allowReassign: Boolean(body.allowReassign),
      });
      return res.json({ ok: true, mode: 'tiktok_inbox', dueAtMs, asset: updated });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to schedule post.' });
    }
  });

  // Buffer Auto-Publishing Integration Routes
  app.get('/api/v1/buffer/status', async (_req, res) => {
    try {
      const status = await getBufferStatus();
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load Buffer status.' });
    }
  });

  app.post('/api/v1/buffer/config', async (req, res) => {
    try {
      const { apiKey } = (req.body || {}) as { apiKey?: string };
      const status = await saveBufferApiKey(String(apiKey || ''));
      return res.json(status);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not verify Buffer API key.' });
    }
  });

  app.delete('/api/v1/buffer/config', async (_req, res) => {
    try {
      const status = await clearBufferApiKey();
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to disconnect Buffer.' });
    }
  });

  // Official Buffer Engagement / Comment Hub (Live TikTok Comments + Direct Replies)
  app.get('/api/v1/buffer/comments', async (req, res) => {
    try {
      const statusParam = String(req.query.status || 'unreplied');
      const status =
        statusParam === 'replied' || statusParam === 'dismissed' || statusParam === 'all'
          ? statusParam
          : 'unreplied';
      const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 35;
      const inbox = await listBufferComments({ status, channelId, limit });
      return res.json(inbox);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load Buffer TikTok comments.',
      });
    }
  });

  app.post('/api/v1/buffer/comments/reply', async (req, res) => {
    try {
      const { engagementId, text } = (req.body || {}) as { engagementId?: string; text?: string };
      const result = await replyToBufferComment({
        engagementId: String(engagementId || ''),
        text: String(text || ''),
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not send reply to TikTok via Buffer.',
      });
    }
  });

  app.post('/api/v1/buffer/comments/dismiss', async (req, res) => {
    try {
      const { engagementId, dismiss } = (req.body || {}) as { engagementId?: string; dismiss?: boolean };
      const result = await dismissBufferComment({
        engagementId: String(engagementId || ''),
        dismiss: dismiss !== false,
      });
      return res.json(result);
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not update comment status.',
      });
    }
  });

  // Automated SEO Keyword & Account Insights Loop
  app.get('/api/v1/insights/seo', async (_req, res) => {
    try {
      const snapshot = await getSeoInsights();
      return res.json({ snapshot });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load SEO insights.',
      });
    }
  });

  app.post('/api/v1/insights/seo/sync', async (req, res) => {
    try {
      const { seedCities } = (req.body || {}) as { seedCities?: string[] };
      const snapshot = await syncSeoInsights({ seedCities });
      return res.json({ snapshot });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to sync SEO insights.',
      });
    }
  });

  // Per-Person Comment Review Queue & Hard-Locked Safe Auto-Reply Settings
  app.get('/api/v1/comments/review', async (req, res) => {
    try {
      const channelId = typeof req.query.channelId === 'string' ? req.query.channelId : undefined;
      const limit = req.query.limit ? Number(req.query.limit) : 50;
      const data = await syncCommentReviewQueue({ channelId, limit });
      return res.json(data);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load comment review queue.',
      });
    }
  });

  app.patch('/api/v1/comments/review/:id', async (req, res) => {
    try {
      const engagementId = decodeURIComponent(req.params.id);
      const { draftReply, reviewStatus, notes } = (req.body || {}) as {
        draftReply?: string;
        reviewStatus?: ReviewItemStatus;
        notes?: string;
      };
      const item = await updateCommentReviewItem({ engagementId, draftReply, reviewStatus, notes });
      return res.json({ ok: true, item });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update comment draft.',
      });
    }
  });

  app.post('/api/v1/comments/review/bulk', async (req, res) => {
    try {
      const { engagementIds, reviewStatus } = (req.body || {}) as {
        engagementIds?: string[];
        reviewStatus?: ReviewItemStatus;
      };
      if (!Array.isArray(engagementIds) || !reviewStatus) {
        return res.status(400).json({ error: 'engagementIds and reviewStatus are required.' });
      }
      const allowed: ReviewItemStatus[] = ['pending_review', 'approved', 'held', 'sent', 'dismissed'];
      if (!allowed.includes(reviewStatus)) {
        return res.status(400).json({ error: 'Invalid reviewStatus value.' });
      }
      const result = await bulkUpdateCommentReviewStatus(engagementIds, reviewStatus);
      return res.json({ ok: true, ...result });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Bulk update failed.',
      });
    }
  });

  app.post('/api/v1/comments/review/:id/send', async (req, res) => {
    try {
      const engagementId = decodeURIComponent(req.params.id);
      const { textOverride } = (req.body || {}) as { textOverride?: string };
      const item = await sendSingleReviewedReply({ engagementId, textOverride });
      return res.json({ ok: true, item });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not send comment reply.',
      });
    }
  });

  app.post('/api/v1/comments/review/:id/dismiss', async (req, res) => {
    try {
      const engagementId = decodeURIComponent(req.params.id);
      const item = await dismissReviewedComment(engagementId);
      return res.json({ ok: true, item });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not dismiss comment.',
      });
    }
  });

  app.patch('/api/v1/comments/automation', async (req, res) => {
    try {
      const { autoReplyEnabled, trainingApproved, trainingNotes, maxRepliesPerHourPerAccount } = (req.body || {}) as {
        autoReplyEnabled?: boolean;
        trainingApproved?: boolean;
        trainingNotes?: string;
        maxRepliesPerHourPerAccount?: number;
      };
      const state = await updateCommentAutomationSettings({
        autoReplyEnabled,
        trainingApproved,
        trainingNotes,
        maxRepliesPerHourPerAccount,
      });
      return res.json({ ok: true, state });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Could not update comment automation settings.',
      });
    }
  });

  // Live Pinned-Comment Email Alerts (pollockjames50@gmail.com)
  app.get('/api/v1/pins/alerts', async (_req, res) => {
    try {
      const state = await getPinAlertsState();
      return res.json(state);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load pin alerts.',
      });
    }
  });

  app.patch('/api/v1/pins/alerts/config', async (req, res) => {
    try {
      const { alertEmail, emailAlertsEnabled } = (req.body || {}) as {
        alertEmail?: string;
        emailAlertsEnabled?: boolean;
      };
      const state = await updatePinAlertConfig({ alertEmail, emailAlertsEnabled });
      return res.json({ ok: true, ...state });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save email alert settings.',
      });
    }
  });

  app.post('/api/v1/pins/alerts/resend-key', async (req, res) => {
    try {
      const { apiKey } = (req.body || {}) as { apiKey?: string };
      const result = await saveResendApiKey(String(apiKey || ''));
      // Never return the raw key in any response
      return res.json({ ok: true, emailConfigured: result.configured });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to save Resend API key.',
      });
    }
  });

  app.post('/api/v1/pins/alerts/test', async (_req, res) => {
    try {
      const result = await sendTestPinAlertEmail();
      return res.status(result.ok ? 200 : 400).json(result);
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Test email failed.',
      });
    }
  });

  app.patch('/api/v1/pins/alerts/:id', async (req, res) => {
    try {
      const id = decodeURIComponent(req.params.id);
      const { done } = (req.body || {}) as { done?: boolean };
      const state = await markPinAlertDone(id, done !== false);
      return res.json({ ok: true, ...state });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update pin alert status.',
      });
    }
  });

  // Queue-Depth Auto-Refill Controls (defaults paused)
  app.get('/api/v1/automation/refill', async (_req, res) => {
    try {
      const config = await getAutoRefillConfig();
      return res.json({ config });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Failed to load auto-refill settings.',
      });
    }
  });

  app.patch('/api/v1/automation/refill', async (req, res) => {
    try {
      const patch = (req.body || {}) as {
        autoRefillEnabled?: boolean;
        sourceHandle?: string;
        minQueuePerChannel?: number;
        targetMaxDailyPosts?: number;
      };
      const config = await updateAutoRefillConfig(patch);
      return res.json({ ok: true, config });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to update auto-refill settings.',
      });
    }
  });

  app.post('/api/v1/automation/refill/run', async (_req, res) => {
    try {
      const result = await runQueueRefillCheck({ force: true });
      const config = await getAutoRefillConfig();
      return res.json({ ok: true, ...result, config });
    } catch (err) {
      return res.status(500).json({
        error: err instanceof Error ? err.message : 'Manual refill run failed.',
      });
    }
  });

  // Multi-Account TikTok OAuth & Direct-to-Drafts API (portable across hosts)
  app.get('/api/v1/tiktok/oauth/status', async (_req, res) => {
    try {
      const status = await getTikTokDraftsStatus();
      return res.json(status);
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to load TikTok status.' });
    }
  });

  app.post('/api/v1/tiktok/oauth/config', async (req, res) => {
    try {
      const { clientKey, clientSecret } = (req.body || {}) as {
        clientKey?: string;
        clientSecret?: string;
      };
      const status = await saveTikTokCredentials({
        clientKey: String(clientKey || ''),
        clientSecret: String(clientSecret || ''),
      });
      return res.json(status);
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to save TikTok credentials.' });
    }
  });

  app.get('/api/v1/tiktok/oauth/url', async (_req, res) => {
    try {
      const { url, nonce } = await buildTikTokAuthorizeUrl();
      res.cookie(TIKTOK_STATE_COOKIE_NAME, nonce, {
        httpOnly: true,
        secure: true,
        sameSite: 'none',
        path: TIKTOK_CALLBACK_PATH,
        maxAge: 10 * 60 * 1000,
      });
      return res.json({ url });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Could not start TikTok login.' });
    }
  });

  app.get([TIKTOK_CALLBACK_PATH, `${TIKTOK_CALLBACK_PATH}/`], async (req, res) => {
    const cookies = parseCookieHeader(req.headers.cookie);
    const cookieNonce = cookies[TIKTOK_STATE_COOKIE_NAME];
    res.clearCookie(TIKTOK_STATE_COOKIE_NAME, {
      httpOnly: true,
      secure: true,
      sameSite: 'none',
      path: TIKTOK_CALLBACK_PATH,
    });
    const result = await completeTikTokOAuthCallback({
      code: typeof req.query.code === 'string' ? req.query.code : undefined,
      state: typeof req.query.state === 'string' ? req.query.state : undefined,
      error: typeof req.query.error === 'string' ? req.query.error : undefined,
      errorDescription:
        typeof req.query.error_description === 'string' ? req.query.error_description : undefined,
      cookieNonce,
    });
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.status(result.status).send(renderTikTokOAuthCallbackHtml(result.ok, result.message));
  });

  app.delete('/api/v1/tiktok/accounts/:openId', async (req, res) => {
    try {
      const openId = decodeURIComponent(req.params.openId);
      await disconnectTikTokAccount(openId);
      return res.json({ ok: true });
    } catch (err) {
      return res.status(500).json({ error: err instanceof Error ? err.message : 'Failed to disconnect account.' });
    }
  });

  // Live video-processing engine capabilities & worker pool state
  app.get('/api/v1/processing/capabilities', async (_req, res) => {
    const capabilities = await getProcessingCapabilities(getWorkerPoolStats());
    res.json(capabilities);
  });

  // Direct yt-dlp + FFmpeg copy-mux streaming endpoint for 4K/1080p/MP3/WebM (with optional &remaster=1)
  app.get('/api/v1/ytdlp/stream', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    const tempDir = os.tmpdir();
    const stamp = `${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    let rawPath = '';
    let outPath = '';
    const cleanup = () => {
      if (rawPath && fs.existsSync(rawPath)) fs.unlink(rawPath, () => {});
      if (outPath && outPath !== rawPath && fs.existsSync(outPath)) fs.unlink(outPath, () => {});
    };

    try {
      const rawUrl = String(req.query.url || '');
      const safeUrl = validateExternalMediaTargetUrl(rawUrl);
      const platform = (String(req.query.platform || 'youtube') as PlatformType);
      const quality = (String(req.query.quality || '1080p') as YouTubeQuality);
      const format = (String(req.query.format || 'mp4') as YouTubeFormat);
      const safeFormat: YouTubeFormat = ['mp4', 'webm', 'mp3', 'm4a'].includes(format) ? format : 'mp4';
      const isVideoFormat = safeFormat === 'mp4' || safeFormat === 'webm';
      const shouldRemaster = req.query.remaster === '1' || req.query.remaster === 'true';
      const shouldDropAudio =
        isVideoFormat &&
        req.query.keepAudio !== '1' &&
        (req.query.dropAudio === '1' || req.query.download === '1' || shouldRemaster);

      const targetPath = path.join(tempDir, `mba_yt_${stamp}.${safeFormat}`);
      rawPath = await downloadWithYtdlpToFile(safeUrl, targetPath, {
        platform,
        quality,
        format: safeFormat,
        signal: controller.signal,
      });

      if (controller.signal.aborted) {
        cleanup();
        return;
      }

      if (shouldRemaster || shouldDropAudio) {
        const masteredPath = path.join(tempDir, `mba_yt_rem_${stamp}.${safeFormat}`);
        await masterMediaFile(
          rawPath,
          masteredPath,
          {
            ext: safeFormat,
            mastering: shouldRemaster
              ? PROFESSIONAL_REMASTER_DEFAULTS
              : {
                  ...ORIGINAL_MUTE_DEFAULTS,
                  enabled: false,
                  profile: 'passthrough',
                  audioMode: 'mute',
                  maxResolutionHeight: null,
                },
            seedIndex: Math.floor(Math.random() * 10_000),
          },
          controller.signal
        );
        outPath = masteredPath;
        if (fs.existsSync(rawPath)) fs.unlink(rawPath, () => {});
      } else {
        outPath = rawPath;
      }

      if (controller.signal.aborted) {
        cleanup();
        return;
      }

      const stat = await fs.promises.stat(outPath);
      const mimeMap: Record<string, string> = {
        mp4: 'video/mp4',
        webm: 'video/webm',
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
      };
      res.setHeader('Content-Type', mimeMap[safeFormat] || 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('Cache-Control', 'no-store');
      if (req.query.download === '1') {
        const fname = String(req.query.filename || `media.${safeFormat}`)
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(0, 96);
        res.setHeader('Content-Disposition', `attachment; filename="${fname}"`);
      }

      const stream = fs.createReadStream(outPath);
      stream.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    } catch (err) {
      cleanup();
      if (controller.signal.aborted || res.headersSent) return;
      const msg = err instanceof Error ? err.message : 'Failed to stream media';
      return res.status(502).json({ error: msg });
    }
  });

  app.post('/api/v1/system/tokens', async (req, res) => {
    try {
      const { token, tokens } = (req.body || {}) as { token?: string; tokens?: string[] };
      const list = tokens || (token ? [token] : []);
      if (list.length === 0) {
        return res.status(400).json({ error: 'No token provided' });
      }
      for (const t of list) {
        if (typeof t === 'string' && t.trim()) {
          await apifyPool.addRuntimeToken(t.trim());
        }
      }
      const summary = apifyPool.getSummary();
      return res.json({ ok: true, apify: summary });
    } catch (err) {
      return res.status(400).json({ error: err instanceof Error ? err.message : 'Failed to add token' });
    }
  });

  app.post('/api/v1/system/pool/reset', (_req, res) => {
    apifyPool.resetPoolStatuses();
    res.json({ ok: true, apify: apifyPool.getSummary() });
  });

  app.post('/api/v1/system/pool/reload', async (_req, res) => {
    await apifyPool.initVault(true);
    apifyPool.reloadFromEnv();
    res.json({ ok: true, apify: apifyPool.getSummary() });
  });

  app.post('/api/v1/system/cookies', async (req, res) => {
    const { platform, netscapeText } = (req.body || {}) as {
      platform?: PlatformType;
      netscapeText?: string;
    };
    const validPlatform: PlatformType =
      platform === 'youtube' || platform === 'tiktok' ? platform : 'instagram';
    const result = setPlatformSessionCookies(validPlatform, String(netscapeText || ''));
    const ytdlp = await getYtdlpStatus();
    res.json({ ok: true, ...result, ytdlp });
  });

  app.delete('/api/v1/system/cookies', async (req, res) => {
    const rawPlatform = typeof req.query.platform === 'string' ? req.query.platform : undefined;
    const validPlatform: PlatformType | undefined =
      rawPlatform === 'youtube' || rawPlatform === 'tiktok' || rawPlatform === 'instagram'
        ? rawPlatform
        : undefined;
    clearPlatformSessionCookies(validPlatform);
    const ytdlp = await getYtdlpStatus();
    res.json({ ok: true, ytdlp });
  });

  // One-step Supabase connection + automatic credential/schema hydration for fresh imports
  app.post('/api/v1/system/connect-supabase', async (req, res) => {
    try {
      const {
        managementToken,
        projectName = process.env.SUPABASE_PROJECT_NAME || '',
        supabaseUrl: rawUrl,
        serviceRoleKey: rawKey,
        schema: rawSchema,
      } = (req.body || {}) as {
        managementToken?: string;
        projectName?: string;
        supabaseUrl?: string;
        serviceRoleKey?: string;
        schema?: string;
      };

      await resolveAndConnectSupabase({
        managementToken,
        projectName,
        supabaseUrl: rawUrl,
        serviceRoleKey: rawKey,
        schema: rawSchema,
      });

      const credentialsSynced = await syncCredentialsWithCloud();
      await apifyPool.initVault(true);
      const [supabase, apify] = await Promise.all([
        getSupabaseSyncStatus(),
        Promise.resolve(apifyPool.getSummary()),
      ]);
      return res.json({ ok: true, supabase, apify, credentialsSynced });
    } catch (err) {
      return res.status(400).json({
        error: err instanceof Error ? err.message : 'Failed to configure Supabase connection.',
      });
    }
  });

  // Non-blocking async inspect start (auto-detects Instagram vs YouTube vs TikTok)
  const handleInspectStart = (req: express.Request, res: express.Response) => {
    try {
      const {
        query,
        limit = 50,
        tab = 'posts',
        existingProfile = null,
        platform,
        prefetchMedia = false,
        includeSubtitles = false,
      } = req.body || {};

      const validTabs: InspectTab[] = [
        'posts',
        'reels',
        'stories',
        'highlights',
        'videos',
        'shorts',
        'playlists',
        'tiktoks',
        'reposts',
      ];
      const validTab: InspectTab = validTabs.includes(tab) ? tab : 'posts';
      const reqPlatform: PlatformType | undefined =
        platform === 'tiktok'
          ? 'tiktok'
          : platform === 'youtube'
            ? 'youtube'
            : platform === 'instagram'
              ? 'instagram'
              : undefined;

      const job = startInspectJob(
        String(query || ''),
        validTab,
        Number(limit) || 50,
        existingProfile || null,
        reqPlatform,
        {
          prefetchMedia: Boolean(prefetchMedia),
          includeSubtitles: Boolean(includeSubtitles),
        }
      );

      if (isSupabaseConfigured()) {
        const unsub = subscribeInspectJob(job.jobId, (updated) => {
          if (updated.status === 'done') {
            unsub();
            void upsertFetchedProfileSnapshot({
              platform: updated.platform,
              query: String(query || ''),
              tab: updated.tab,
              profile: updated.profile,
              items: updated.items,
              hasMore: updated.hasMore,
            }).catch((err) => {
              console.warn(
                '[supabase] Failed to persist profile snapshot:',
                err instanceof Error ? err.message : err
              );
            });
          } else if (updated.status !== 'running') {
            unsub();
          }
        });
      }

      return res.json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid Instagram, YouTube, or TikTok URL.';
      return res.status(400).json({ error: message });
    }
  };

  app.post('/api/v1/inspect/start', handleInspectStart);
  app.post('/api/v1/instagram/inspect/start', handleInspectStart);

  app.get(['/api/v1/inspect/:jobId', '/api/v1/instagram/inspect/:jobId'], (req, res) => {
    const job = getInspectJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Inspect job not found or expired.' });
    }
    return res.json(job);
  });

  // SSE stream for real-time inspect progress & streamed items
  app.get('/api/v1/inspect/:jobId/events', (req, res) => {
    const initial = getInspectJob(req.params.jobId);
    if (!initial) {
      return res.status(404).json({ error: 'Inspect job not found or expired.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send(initial);
    if (initial.status !== 'running') {
      res.end();
      return;
    }

    const unsubscribe = subscribeInspectJob(req.params.jobId, (job) => {
      send(job);
      if (job.status !== 'running') {
        unsubscribe();
        res.end();
      }
    });

    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  // True server-side cancellation (aborts fetches + Apify actor run)
  app.post('/api/v1/inspect/:jobId/cancel', async (req, res) => {
    const job = await abortInspectJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Inspect job not found.' });
    }
    return res.json(job);
  });

  // Resolve a single TikTok video into a clean no-watermark MP4 stream URL
  app.post('/api/v1/tiktok/resolve', async (req, res) => {
    try {
      const { item, url: directUrl } = req.body || {};
      const targetItem: InstagramMediaItem | null = item?.url
        ? (item as InstagramMediaItem)
        : typeof directUrl === 'string' && directUrl.trim()
          ? {
              id: directUrl.trim(),
              shortcode: directUrl.trim().slice(-12),
              url: directUrl.trim(),
              type: 'video',
              source: 'tiktok',
              isReel: true,
              caption: '',
              likes: 0,
              comments: 0,
              timestamp: new Date().toISOString(),
              takenAt: Math.floor(Date.now() / 1000),
              displayUrl: '',
              slides: [],
              platform: 'tiktok',
            }
          : null;

      if (!targetItem) {
        return res.status(400).json({ error: 'Missing TikTok item URL.' });
      }
      const resolved = await resolveTikTokNoWatermarkUrls([targetItem]);
      const resolvedUrl =
        resolved.get(targetItem.id) ||
        resolved.get(targetItem.shortcode) ||
        Array.from(resolved.values())[0];
      if (!resolvedUrl) {
        return res.status(502).json({ error: 'Could not extract watermark-free TikTok stream. Try again shortly.' });
      }
      return res.json({ downloadUrl: resolvedUrl });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to resolve TikTok stream.';
      return res.status(500).json({ error: message });
    }
  });

  // Resolve a single YouTube video/short into a direct muxed MP4/MP3 stream URL
  app.post('/api/v1/youtube/resolve', async (req, res) => {
    try {
      const { item, quality = '1080p', format = 'mp4' } = req.body || {};
      if (!item?.url) {
        return res.status(400).json({ error: 'Missing YouTube item URL.' });
      }
      const resolved = await resolveYouTubeMediaUrls([item as InstagramMediaItem], quality, format);
      const url = resolved.get(item.id) || resolved.get(item.shortcode);
      if (!url) {
        return res.status(502).json({ error: 'Could not resolve downloadable YouTube stream. Try 720p or another format.' });
      }
      return res.json({ downloadUrl: url });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to resolve YouTube stream.';
      return res.status(500).json({ error: message });
    }
  });

  // Batch stream resolution endpoint for Direct-to-Folder saving
  app.post('/api/v1/media/resolve-batch', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const {
        items = [],
        ytQuality = '1080p',
        ytFormat = 'mp4',
        tiktokAudioOnly = false,
      } = req.body as {
        items?: InstagramMediaItem[];
        ytQuality?: YouTubeQuality;
        ytFormat?: YouTubeFormat;
        tiktokAudioOnly?: boolean;
      };

      if (!Array.isArray(items) || items.length === 0) {
        return res.json({ resolved: {}, errors: {} });
      }

      const resolvedOut: Record<string, string> = {};
      const errorsOut: Record<string, string> = {};

      const ytItems = items.filter((i) => i.platform === 'youtube' && !i.downloadUrl);
      const ttItems = tiktokAudioOnly
        ? []
        : items.filter((i) => i.platform === 'tiktok' && i.slides.length === 0 && !i.downloadUrl && !i.videoUrl);

      if (ytItems.length > 0) {
        const ytMap = await resolveYouTubeMediaUrls(ytItems, ytQuality, ytFormat, undefined, {
          signal: controller.signal,
        });
        for (const it of ytItems) {
          const url = ytMap.get(it.id) || ytMap.get(it.shortcode);
          if (url) resolvedOut[it.id] = url;
          else errorsOut[it.id] = 'Could not resolve YouTube stream';
        }
      }

      if (ttItems.length > 0 && !controller.signal.aborted) {
        const ttMap = await resolveTikTokNoWatermarkUrls(ttItems, undefined, {
          signal: controller.signal,
        });
        for (const it of ttItems) {
          const url = ttMap.get(it.id) || ttMap.get(it.shortcode);
          if (url) resolvedOut[it.id] = url;
          else errorsOut[it.id] = 'Could not resolve watermark-free TikTok stream';
        }
      }

      const igItems = items.filter(
        (i) =>
          (i.platform === 'instagram' || !i.platform) &&
          i.slides.length === 0 &&
          !i.videoUrl &&
          /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(i.url)
      );
      if (igItems.length > 0 && !controller.signal.aborted) {
        const igMap = await resolveInstagramItemsMedia(igItems, undefined, {
          signal: controller.signal,
        });
        for (const it of igItems) {
          const resolvedItem = igMap.get(it.id);
          const url = resolvedItem?.videoUrl || resolvedItem?.slides?.[0]?.videoUrl;
          if (url) resolvedOut[it.id] = url;
        }
      }

      return res.json({ resolved: resolvedOut, errors: errorsOut });
    } catch (err) {
      if (controller.signal.aborted) {
        return res.status(499).json({ error: 'Resolution aborted' });
      }
      const message = err instanceof Error ? err.message : 'Batch resolution failed.';
      return res.status(500).json({ error: message });
    }
  });

  // Legacy synchronous lookup kept for direct API callers
  app.post('/api/v1/instagram/inspect', async (req, res) => {
    try {
      const { query, limit = 50, tab = 'posts' } = req.body || {};
      const parsed = parseInstagramInput(String(query || ''));

      if (parsed.kind === 'post') {
        const { profile, item } = await fetchSinglePostByUrl(parsed.url);
        return res.json({
          kind: 'post',
          profile,
          items: [item],
          hasMore: false,
        });
      }

      const username = parsed.username!;
      const requestedTab = parsed.kind === 'story' ? 'stories' : tab;

      const { profile, initialPosts } = await fetchProfileWithApify(username);

      if (requestedTab === 'stories' || requestedTab === 'highlights' || requestedTab === 'reels') {
        const mediaRes = await fetchMediaByTab(username, requestedTab, Number(limit) || 50);
        return res.json({
          kind: 'profile',
          profile,
          items: mediaRes.items,
          tab: requestedTab,
          hasMore: mediaRes.hasMore,
        });
      }

      const desiredLimit = Math.max(1, Math.min(Number(limit) || 50, 1000));
      if (initialPosts.length >= desiredLimit || (profile.postsCount > 0 && initialPosts.length >= profile.postsCount)) {
        return res.json({
          kind: 'profile',
          profile,
          items: initialPosts.slice(0, desiredLimit),
          tab: 'posts',
          hasMore: profile.postsCount > initialPosts.length,
        });
      }

      const mediaRes = await fetchMediaByTab(username, 'posts', desiredLimit);
      const items = mediaRes.items.length > 0 ? mediaRes.items : initialPosts;
      return res.json({
        kind: 'profile',
        profile,
        items,
        tab: 'posts',
        hasMore: profile.postsCount > items.length || mediaRes.hasMore,
      });
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to inspect Instagram target.';
      const status = message.includes('APIFY_NOT_CONFIGURED') ? 503 : 400;
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/v1/instagram/profile', async (req, res) => {
    try {
      const { username: rawInput } = req.body || {};
      const parsed = parseInstagramInput(String(rawInput || ''));
      if (!parsed.username) {
        return res.status(400).json({ error: 'Please enter a valid Instagram @username or profile URL.' });
      }
      const result = await fetchProfileWithApify(parsed.username);
      return res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load profile.';
      const status = message.includes('APIFY_NOT_CONFIGURED') ? 503 : 400;
      return res.status(status).json({ error: message });
    }
  });

  app.post('/api/v1/instagram/media', async (req, res) => {
    try {
      const { username: rawInput, tab = 'posts', limit = 100 } = req.body || {};
      const parsed = parseInstagramInput(String(rawInput || ''));
      if (!parsed.username) {
        return res.status(400).json({ error: 'Invalid Instagram username.' });
      }
      const validTab = ['posts', 'reels', 'stories', 'highlights'].includes(tab)
        ? (tab as 'posts' | 'reels' | 'stories' | 'highlights')
        : 'posts';
      const result = await fetchMediaByTab(parsed.username, validTab, Number(limit) || 100);
      return res.json(result);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to load media.';
      const status = message.includes('APIFY_NOT_CONFIGURED') ? 503 : 400;
      return res.status(status).json({ error: message });
    }
  });

  // SSRF-safe proxy for Instagram, YouTube, TikTok, and Apify CDN media with abort cleanup
  app.get('/api/v1/image_proxy', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    try {
      const rawUrl = String(req.query.url || '');
      const parsed = isAllowedInstagramMediaUrl(rawUrl);

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      };
      if (
        /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
          parsed.hostname
        )
      ) {
        headers.Referer = 'https://www.tiktok.com/';
      }
      if (req.headers.range) {
        headers.Range = String(req.headers.range);
      }

      const upstream = await fetch(parsed.toString(), { headers, signal: controller.signal });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).end();
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=3600');
      if (req.query.download === '1') {
        const filename = String(req.query.filename || 'media_file')
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(0, 96);
        res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
      }

      const contentLength = upstream.headers.get('content-length');
      if (contentLength) res.setHeader('Content-Length', contentLength);
      const acceptRanges = upstream.headers.get('accept-ranges');
      if (acceptRanges) res.setHeader('Accept-Ranges', acceptRanges);
      const contentRange = upstream.headers.get('content-range');
      if (contentRange) res.setHeader('Content-Range', contentRange);

      if (!upstream.body) {
        return res.status(502).end();
      }
      const nodeStream = Readable.fromWeb(upstream.body as never);
      nodeStream.on('error', () => {
        if (!res.writableEnded) res.end();
      });
      nodeStream.pipe(res);
    } catch {
      if (controller.signal.aborted || res.headersSent) return;
      return res.status(400).json({ error: 'Invalid or disallowed media URL' });
    }
  });

  // Server-side FFmpeg adaptive media analysis endpoint
  app.post('/api/v1/media/analyze', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let workDir = '';
    const cleanup = () => {
      if (workDir) {
        fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    };

    try {
      const { url, ext = 'mp4', detectScenes = true } = (req.body || {}) as {
        url?: string;
        ext?: string;
        detectScenes?: boolean;
      };
      const parsed = isAllowedInstagramMediaUrl(String(url || ''));
      const safeExt =
        String(ext || 'mp4')
          .replace(/[^a-z0-9]/gi, '')
          .toLowerCase()
          .slice(0, 8) || 'mp4';

      workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-anl-'));
      await fs.promises.chmod(workDir, 0o700).catch(() => {});
      const inPath = path.join(workDir, `source.${safeExt}`);

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      };
      if (
        /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
          parsed.hostname
        )
      ) {
        headers.Referer = 'https://www.tiktok.com/';
      }

      const dlSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(45_000)]);
      const upstream = await fetch(parsed.toString(), { headers, signal: dlSignal });
      if (!upstream.ok || !upstream.body) {
        cleanup();
        return res.status(upstream.status || 502).json({ error: `Upstream HTTP ${upstream.status}` });
      }
      const ctype = (upstream.headers.get('content-type') || '').toLowerCase();
      if (ctype.includes('text/html') || ctype.includes('application/xhtml')) {
        cleanup();
        return res.status(502).json({ error: 'Upstream returned HTML instead of media' });
      }
      await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(inPath), {
        signal: dlSignal,
      });

      const report = await analyzeMedia(inPath, controller.signal, {
        detectScenes: Boolean(detectScenes),
        sampleSeconds: 15,
      });
      cleanup();
      return res.json(report);
    } catch (err) {
      cleanup();
      if (controller.signal.aborted || res.headersSent) return;
      const msg = sanitizeProcessingError(err instanceof Error ? err.message : 'Analysis failed');
      return res.status(500).json({ error: msg });
    }
  });

  // Async background processing job endpoints (progress, analysis, QA reports, Range-enabled output preview)
  app.get('/api/v1/processing/jobs', (_req, res) => {
    res.json({ jobs: listProcessingJobs(), pool: getWorkerPoolStats() });
  });

  app.post('/api/v1/processing/jobs', (req, res) => {
    try {
      const { url, ext = 'mp4', filename = 'processed.mp4', subtitlesText, mastering } = (req.body || {}) as {
        url?: string;
        ext?: string;
        filename?: string;
        subtitlesText?: string;
        mastering?: Partial<MasteringOptions>;
      };
      const parsed = isAllowedInstagramMediaUrl(String(url || ''));
      const referer = /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
        parsed.hostname
      )
        ? 'https://www.tiktok.com/'
        : undefined;

      const job = startProcessingJob({
        sourceUrl: parsed,
        referer,
        ext: String(ext || 'mp4'),
        filename: String(filename || 'processed.mp4'),
        subtitlesText: typeof subtitlesText === 'string' ? subtitlesText.slice(0, 512 * 1024) : undefined,
        mastering,
      });
      return res.status(202).json(job);
    } catch (err) {
      const msg = sanitizeProcessingError(err instanceof Error ? err.message : 'Invalid processing job request');
      return res.status(400).json({ error: msg });
    }
  });

  app.get('/api/v1/processing/jobs/:jobId', (req, res) => {
    const job = getProcessingJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Processing job not found or expired.' });
    }
    return res.json(job);
  });

  app.post('/api/v1/processing/jobs/:jobId/cancel', (req, res) => {
    const job = cancelProcessingJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Processing job not found.' });
    }
    return res.json(job);
  });

  app.get('/api/v1/processing/jobs/:jobId/output', async (req, res) => {
    const info = getProcessingJobOutput(req.params.jobId);
    if (!info) {
      return res.status(404).json({ error: 'Processed output not ready or expired.' });
    }
    const stat = await fs.promises.stat(info.filePath);
    const mimeMap: Record<string, string> = {
      mp4: 'video/mp4',
      webm: 'video/webm',
      mp3: 'audio/mpeg',
      m4a: 'audio/mp4',
      jpg: 'image/jpeg',
      jpeg: 'image/jpeg',
      png: 'image/png',
      webp: 'image/webp',
    };
    const contentType = mimeMap[info.ext] || 'application/octet-stream';
    const isDownload = req.query.download === '1';
    return streamFileSliceWithRange(req, res, {
      filePath: info.filePath,
      fileName: info.fileName,
      contentType,
      totalSize: stat.size,
      etag: `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
      lastModified: stat.mtime.toUTCString(),
      extraHeaders: isDownload ? {} : { 'Content-Disposition': 'inline' },
    });
  });

  // Server-side FFmpeg single-file mastering endpoint (used by Direct Folder Save & 1-click mastered downloads)
  app.post('/api/v1/media/master', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let workDir = '';
    const cleanup = () => {
      if (workDir) {
        fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    };

    try {
      const {
        url,
        ext = 'mp4',
        filename,
        subtitlesText,
        mastering,
        seedIndex,
      } = req.body as {
        url?: string;
        ext?: string;
        filename?: string;
        subtitlesText?: string;
        mastering?: Partial<MasteringOptions>;
        seedIndex?: number;
      };

      const rawTarget = String(url || '');
      if (!rawTarget.startsWith('/api/v1/ytdlp/stream?')) {
        try {
          isAllowedInstagramMediaUrl(rawTarget);
        } catch {
          return res.status(400).json({ error: 'Invalid or disallowed media URL' });
        }
      }
      const safeExt =
        String(ext || 'mp4')
          .replace(/[^a-z0-9]/gi, '')
          .toLowerCase()
          .slice(0, 8) || 'mp4';

      const activeMastering = normalizeMasteringOptions(mastering);
      const safeSubtitles = typeof subtitlesText === 'string' ? subtitlesText.slice(0, 512 * 1024) : undefined;
      const cacheKey = buildMasterCacheKey({
        url: rawTarget,
        ext: safeExt,
        mastering: activeMastering,
        subtitlesText: safeSubtitles,
      });

      const mimeMap: Record<string, string> = {
        mp4: 'video/mp4',
        webm: 'video/webm',
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
      };

      const cacheHit = await getCachedMasterFile(cacheKey, safeExt);
      if (cacheHit) {
        res.setHeader('Content-Type', mimeMap[safeExt] || 'application/octet-stream');
        res.setHeader('Content-Length', String(cacheHit.size));
        res.setHeader('X-Master-Cache', 'HIT');
        res.setHeader('Accept-Ranges', 'bytes');
        if (filename) {
          const safeName = String(filename).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96);
          res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        }
        const stream = fs.createReadStream(cacheHit.filePath);
        stream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        stream.pipe(res);
        return;
      }

      workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-req-'));
      await fs.promises.chmod(workDir, 0o700).catch(() => {});
      const inPath = path.join(workDir, `in.${safeExt}`);
      const outPath = path.join(workDir, `out.${safeExt}`);

      if (rawTarget.startsWith('/api/v1/ytdlp/stream?')) {
        const q = new URLSearchParams(rawTarget.split('?')[1] || '');
        const downloaded = await downloadWithYtdlpToFile(q.get('url') || '', inPath, {
          platform: (q.get('platform') || 'youtube') as PlatformType,
          quality: (q.get('quality') || '1080p') as YouTubeQuality,
          format: (q.get('format') || safeExt) as YouTubeFormat,
          signal: controller.signal,
        });
        if (downloaded !== inPath && fs.existsSync(downloaded)) {
          await fs.promises.rename(downloaded, inPath);
        }
      } else {
        const parsed = isAllowedInstagramMediaUrl(rawTarget);
        const headers: Record<string, string> = {
          'User-Agent':
            'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
        };
        if (
          /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
            parsed.hostname
          )
        ) {
          headers.Referer = 'https://www.tiktok.com/';
        }

        const upstreamSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
        const upstream = await fetch(parsed.toString(), { headers, signal: upstreamSignal });
        if (!upstream.ok || !upstream.body) {
          cleanup();
          return res.status(upstream.status || 502).json({ error: `Upstream HTTP ${upstream.status}` });
        }
        const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
        if (upstreamType.includes('text/html') || upstreamType.includes('application/xhtml')) {
          cleanup();
          return res.status(502).json({ error: 'Upstream returned HTML instead of media' });
        }

        await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(inPath), {
          signal: upstreamSignal,
        });
      }

      const result = await masterMediaFile(
        inPath,
        outPath,
        { ext: safeExt, subtitlesText: safeSubtitles, mastering: activeMastering, seedIndex },
        controller.signal
      );

      if (controller.signal.aborted) {
        cleanup();
        return;
      }

      await storeMasterCacheFile(cacheKey, safeExt, outPath);

      const stat = await fs.promises.stat(outPath);
      res.setHeader('Content-Type', mimeMap[safeExt] || 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Master-Cache', 'MISS');
      res.setHeader('X-Processing-Profile', result.effectiveProfile);
      res.setHeader('X-Processing-Codec', result.codecUsed);
      res.setHeader('X-Processing-Video-Copied', result.videoStreamCopied ? '1' : '0');
      if (result.qa) {
        res.setHeader('X-Media-QA-Passed', result.qa.passed ? '1' : '0');
        if (result.qa.ssim !== null) res.setHeader('X-Media-QA-SSIM', String(result.qa.ssim));
        if (result.qa.psnrDb !== null) res.setHeader('X-Media-QA-PSNR', String(result.qa.psnrDb));
      }
      if (filename) {
        const safeName = String(filename).replace(/[^a-zA-Z0-9._-]+/g, '_').slice(0, 96);
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
      }

      const stream = fs.createReadStream(outPath);
      stream.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    } catch (err) {
      cleanup();
      if (controller.signal.aborted || res.headersSent) return;
      const status = (err as { code?: string })?.code === 'QUEUE_FULL' ? 503 : 500;
      const msg = sanitizeProcessingError(err instanceof Error ? err.message : 'Mastering failed');
      res.status(status).json({ error: msg });
    }
  });

  // Direct GET professional remaster download endpoint (used by Chrome Extension 1-click downloads)
  app.get('/api/v1/media/master-download', async (req, res) => {
    const controller = new AbortController();
    req.on('close', () => {
      if (!res.writableEnded) controller.abort();
    });

    let workDir = '';
    const cleanup = () => {
      if (workDir) {
        fs.promises.rm(workDir, { recursive: true, force: true }).catch(() => {});
      }
    };

    try {
      const rawTarget = String(req.query.url || '');
      const safeExt =
        String(req.query.ext || 'mp4')
          .replace(/[^a-z0-9]/gi, '')
          .toLowerCase()
          .slice(0, 8) || 'mp4';
      let parsed: URL;
      try {
        parsed = isAllowedInstagramMediaUrl(rawTarget);
      } catch {
        return res.status(400).json({ error: 'Invalid or disallowed media URL' });
      }
      const shouldRemaster = req.query.remaster === '1' || req.query.remaster === 'true';
      const keepAudio = req.query.keepAudio === '1' || req.query.keepAudio === 'true';
      const targetMastering = shouldRemaster
        ? PROFESSIONAL_REMASTER_DEFAULTS
        : {
            ...ORIGINAL_MUTE_DEFAULTS,
            enabled: false,
            profile: 'passthrough' as const,
            audioMode: keepAudio ? ('original' as const) : ('mute' as const),
          };
      const cacheKey = buildMasterCacheKey({
        url: parsed.toString(),
        ext: safeExt,
        mastering: targetMastering,
      });

      const mimeMap: Record<string, string> = {
        mp4: 'video/mp4',
        webm: 'video/webm',
        mp3: 'audio/mpeg',
        m4a: 'audio/mp4',
        jpg: 'image/jpeg',
        jpeg: 'image/jpeg',
        png: 'image/png',
        webp: 'image/webp',
      };
      const safeName = String(req.query.filename || `remastered.${safeExt}`)
        .replace(/[^a-zA-Z0-9._-]+/g, '_')
        .slice(0, 96);

      const cacheHit = await getCachedMasterFile(cacheKey, safeExt);
      if (cacheHit) {
        res.setHeader('Content-Type', mimeMap[safeExt] || 'application/octet-stream');
        res.setHeader('Content-Length', String(cacheHit.size));
        res.setHeader('X-Master-Cache', 'HIT');
        res.setHeader('Cache-Control', 'no-store');
        res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);
        const stream = fs.createReadStream(cacheHit.filePath);
        stream.on('error', () => {
          if (!res.writableEnded) res.end();
        });
        stream.pipe(res);
        return;
      }

      workDir = await fs.promises.mkdtemp(path.join(os.tmpdir(), 'mba-get-'));
      await fs.promises.chmod(workDir, 0o700).catch(() => {});
      const inPath = path.join(workDir, `in.${safeExt}`);
      const outPath = path.join(workDir, `out.${safeExt}`);

      const headers: Record<string, string> = {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      };
      if (
        /(?:tiktokcdn|tiktokcdn-us|tiktokcdn-eu|tiktokv|tiktok|byteoversea|ibytedtos|ibyteimg|muscdn|musical\.ly)/i.test(
          parsed.hostname
        )
      ) {
        headers.Referer = 'https://www.tiktok.com/';
      }

      const upstreamSignal = AbortSignal.any([controller.signal, AbortSignal.timeout(60_000)]);
      const upstream = await fetch(parsed.toString(), { headers, signal: upstreamSignal });
      if (!upstream.ok || !upstream.body) {
        cleanup();
        return res.status(upstream.status || 502).json({ error: `Upstream HTTP ${upstream.status}` });
      }
      const upstreamType = (upstream.headers.get('content-type') || '').toLowerCase();
      if (upstreamType.includes('text/html') || upstreamType.includes('application/xhtml')) {
        cleanup();
        return res.status(502).json({ error: 'Upstream returned HTML instead of media' });
      }

      await pipeline(Readable.fromWeb(upstream.body as never), fs.createWriteStream(inPath), {
        signal: upstreamSignal,
      });

      await masterMediaFile(
        inPath,
        outPath,
        {
          ext: safeExt,
          mastering: targetMastering,
          seedIndex: Math.floor(Math.random() * 10_000),
        },
        controller.signal
      );

      if (controller.signal.aborted) {
        cleanup();
        return;
      }

      await storeMasterCacheFile(cacheKey, safeExt, outPath);

      const stat = await fs.promises.stat(outPath);
      res.setHeader('Content-Type', mimeMap[safeExt] || 'application/octet-stream');
      res.setHeader('Content-Length', String(stat.size));
      res.setHeader('X-Master-Cache', 'MISS');
      res.setHeader('Cache-Control', 'no-store');
      res.setHeader('Content-Disposition', `attachment; filename="${safeName}"`);

      const stream = fs.createReadStream(outPath);
      stream.on('close', cleanup);
      stream.on('error', () => {
        cleanup();
        if (!res.writableEnded) res.end();
      });
      stream.pipe(res);
    } catch (err) {
      cleanup();
      if (controller.signal.aborted || res.headersSent) return;
      const status = (err as { code?: string })?.code === 'QUEUE_FULL' ? 503 : 500;
      const msg = sanitizeProcessingError(
        err instanceof Error ? err.message : 'Professional remaster download failed'
      );
      return res.status(status).json({ error: msg });
    }
  });

  // Start unlimited bulk ZIP / CSV / JSON download job
  const handleDownloadStart = async (req: express.Request, res: express.Response) => {
    try {
      const { items, options } = req.body as {
        items?: InstagramMediaItem[];
        options?: Partial<DownloadOptions>;
      };

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Select at least one media item to download.' });
      }

      const normalizedOptions: DownloadOptions = {
        platform: options?.platform,
        destination: options?.destination || 'zip',
        quality: options?.quality === 'hd' ? 'hd' : 'original',
        organizeFolders: options?.organizeFolders !== false,
        pathTemplate: options?.pathTemplate,
        slideSelections: options?.slideSelections,
        includeCaptions: Boolean(options?.includeCaptions),
        includeMetadata: Boolean(options?.includeMetadata),
        includeCsv: Boolean(options?.includeCsv),
        metadataOnly: Boolean(options?.metadataOnly),
        zipName: String(options?.zipName || 'media_archive'),
        ytQuality: options?.ytQuality || '1080p',
        ytFormat: options?.ytFormat || 'mp4',
        includeThumbnails: Boolean(options?.includeThumbnails),
        includeSubtitles: Boolean(options?.includeSubtitles),
        tiktokAudioOnly: Boolean(options?.tiktokAudioOnly),
        includeSounds: Boolean(options?.includeSounds),
        skipDuplicates: options?.skipDuplicates !== false,
        mastering: options?.mastering,
      };

      const job = await startDownloadJob(items, normalizedOptions);
      return res.json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start download job.';
      return res.status(500).json({ error: message });
    }
  };

  app.post('/api/v1/download/start', handleDownloadStart);
  app.post('/api/v1/instagram/download', handleDownloadStart);

  app.get('/api/v1/downloads', (_req, res) => {
    return res.json({ jobs: listDownloadJobs() });
  });

  app.get(['/api/v1/download/:jobId', '/api/v1/instagram/download/:jobId'], (req, res) => {
    const job = getDownloadJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Download job not found or expired.' });
    }
    return res.json(job);
  });

  app.delete('/api/v1/download/:jobId', (req, res) => {
    const ok = deleteDownloadJob(req.params.jobId);
    return res.json({ ok });
  });

  // SSE live updates for ZIP packaging progress
  app.get('/api/v1/download/:jobId/events', (req, res) => {
    const initial = getDownloadJob(req.params.jobId);
    if (!initial) {
      return res.status(404).json({ error: 'Download job not found or expired.' });
    }

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();

    const send = (payload: unknown) => {
      res.write(`data: ${JSON.stringify(payload)}\n\n`);
    };

    send(initial);
    if (initial.status === 'ready' || initial.status === 'error' || initial.status === 'cancelled') {
      res.end();
      return;
    }

    const unsubscribe = subscribeDownloadJob(req.params.jobId, (job) => {
      send(job);
      if (job.status === 'ready' || job.status === 'error' || job.status === 'cancelled') {
        unsubscribe();
        res.end();
      }
    });

    const heartbeat = setInterval(() => {
      res.write(': keep-alive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      unsubscribe();
    });
  });

  app.post('/api/v1/download/:jobId/cancel', async (req, res) => {
    const job = await abortDownloadJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Download job not found.' });
    }
    return res.json(job);
  });

  app.post('/api/v1/download/:jobId/resume', (req, res) => {
    const job = resumeDownloadJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({
        error: 'This export cannot be resumed from disk (saved progress expired or not found).',
      });
    }
    return res.json(job);
  });

  app.get('/api/v1/download/:jobId/entries', (req, res) => {
    const entries = listDownloadJobEntries(req.params.jobId);
    if (!entries) {
      return res.status(404).json({ error: 'Archive not found or unreadable.' });
    }
    return res.json({
      entries: entries.map((e) => ({
        index: e.index,
        name: e.name,
        fileName: e.fileName,
        size: e.size,
        url: `/api/v1/download/${req.params.jobId}/entry/${e.index}`,
      })),
    });
  });

  const buildContentDisposition = (rawName: string): string => {
    const clean = String(rawName || 'download').replace(/[\r\n]/g, '_');
    const ascii = clean
      .normalize('NFKD')
      .replace(/[^\x20-\x7E]/g, '_')
      .replace(/["\\]/g, '_')
      .slice(0, 120) || 'download';
    const utf8 = encodeURIComponent(clean).replace(/['()*]/g, (c) =>
      `%${c.charCodeAt(0).toString(16).toUpperCase()}`
    );
    return `attachment; filename="${ascii}"; filename*=UTF-8''${utf8}`;
  };

  const streamFileSliceWithRange = (
    req: express.Request,
    res: express.Response,
    opts: {
      filePath: string;
      fileName: string;
      contentType: string;
      baseOffset?: number;
      totalSize: number;
      etag?: string;
      lastModified?: string;
      extraHeaders?: Record<string, string>;
    }
  ) => {
    const baseOffset = opts.baseOffset ?? 0;
    const total = Math.max(0, opts.totalSize);

    res.setHeader('Content-Type', opts.contentType);
    res.setHeader('Content-Disposition', buildContentDisposition(opts.fileName));
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Accept-Ranges', 'bytes');
    // Private, must-revalidate enables resumeData on WebKit/iOS while blocking shared proxy caching
    res.setHeader('Cache-Control', 'private, max-age=0, must-revalidate');
    if (opts.etag) res.setHeader('ETag', opts.etag);
    if (opts.lastModified) res.setHeader('Last-Modified', opts.lastModified);
    if (opts.extraHeaders) {
      for (const [k, v] of Object.entries(opts.extraHeaders)) {
        res.setHeader(k, v);
      }
    }

    if (total === 0) {
      res.setHeader('Content-Length', '0');
      return res.end();
    }

    const pipeSlice = (start: number, end: number) => {
      if (req.method === 'HEAD') {
        return res.end();
      }
      const stream = fs.createReadStream(opts.filePath, {
        start: baseOffset + start,
        end: baseOffset + end,
        highWaterMark: 256 * 1024,
      });
      const cleanupStream = () => {
        if (!stream.destroyed) stream.destroy();
      };
      res.on('close', cleanupStream);
      stream.on('error', () => {
        cleanupStream();
        if (!res.headersSent) {
          res.status(500).json({ error: 'Stream read error.' });
        } else if (!res.writableEnded) {
          res.end();
        }
      });
      return stream.pipe(res);
    };

    const rangeHeader = req.headers.range;
    if (rangeHeader) {
      const m = /^bytes=(\d*)-(\d*)$/.exec(String(rangeHeader).trim());
      if (m && (m[1] !== '' || m[2] !== '')) {
        let start: number;
        let end: number;
        if (m[1] === '' && m[2] !== '') {
          // Suffix byte range: bytes=-N
          const suffix = Number.parseInt(m[2], 10);
          if (!Number.isFinite(suffix) || suffix <= 0) {
            res.setHeader('Content-Range', `bytes */${total}`);
            return res.status(416).end();
          }
          start = Math.max(0, total - suffix);
          end = total - 1;
        } else {
          start = Number.parseInt(m[1], 10);
          end = m[2] !== '' ? Math.min(total - 1, Number.parseInt(m[2], 10)) : total - 1;
        }
        if (Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end >= start && start < total) {
          res.status(206);
          res.setHeader('Content-Range', `bytes ${start}-${end}/${total}`);
          res.setHeader('Content-Length', String(end - start + 1));
          return pipeSlice(start, end);
        }
      }
      res.setHeader('Content-Range', `bytes */${total}`);
      return res.status(416).end();
    }

    res.setHeader('Content-Length', String(total));
    return pipeSlice(0, total - 1);
  };

  const resolveMaxPartBytes = (rawMaxMb: unknown): number => {
    if (typeof rawMaxMb !== 'string' || !rawMaxMb.trim()) return SAFE_DEFAULT_PART_BYTES;
    const mb = Number.parseFloat(rawMaxMb);
    if (!Number.isFinite(mb)) return SAFE_DEFAULT_PART_BYTES;
    const clampedMb = Math.max(5, Math.min(50, Math.round(mb)));
    return clampedMb * 1024 * 1024;
  };

  const ARCHIVE_MIME_MAP: Record<string, string> = {
    '.zip': 'application/zip',
    '.mp4': 'video/mp4',
    '.mov': 'video/quicktime',
    '.webm': 'video/webm',
    '.mp3': 'audio/mpeg',
    '.m4a': 'audio/mp4',
    '.jpg': 'image/jpeg',
    '.jpeg': 'image/jpeg',
    '.png': 'image/png',
    '.webp': 'image/webp',
    '.json': 'application/json',
    '.csv': 'text/csv; charset=utf-8',
    '.srt': 'text/plain; charset=utf-8',
    '.txt': 'text/plain; charset=utf-8',
  };

  app.get('/api/v1/download/:jobId/verify', (req, res) => {
    const result = verifyDownloadJobArchive(req.params.jobId);
    if (!result) {
      return res.status(404).json({ error: 'Archive not found or not a ZIP.' });
    }
    return res.json(result);
  });

  const resolveEntriesPerPart = (raw: unknown): number | undefined => {
    if (typeof raw !== 'string' || !raw.trim()) return undefined;
    const n = Number.parseInt(raw, 10);
    if (!Number.isFinite(n) || n <= 0) return undefined;
    return Math.max(1, Math.min(100, n));
  };

  app.get('/api/v1/download/:jobId/parts', (req, res) => {
    const entriesPerPart = resolveEntriesPerPart(req.query.entriesPerPart);
    const hasExplicitMaxMb = typeof req.query.maxMb === 'string' && req.query.maxMb.trim().length > 0;
    const maxPartBytes =
      entriesPerPart && !hasExplicitMaxMb ? 120 * 1024 * 1024 : resolveMaxPartBytes(req.query.maxMb);
    const maxMb = Math.round(maxPartBytes / (1024 * 1024));
    const parts = listDownloadJobParts(req.params.jobId, maxPartBytes, entriesPerPart);
    if (!parts) {
      return res.status(404).json({ error: 'Archive not found or unreadable.' });
    }
    const totalEntries = parts.reduce((sum, p) => sum + p.entryCount, 0);
    const querySuffix = entriesPerPart
      ? `?entriesPerPart=${entriesPerPart}${hasExplicitMaxMb ? `&maxMb=${maxMb}` : ''}`
      : `?maxMb=${maxMb}`;
    return res.json({
      maxPartBytes,
      entriesPerPart: entriesPerPart || null,
      totalEntries,
      parts: parts.map((p) => ({
        index: p.index,
        totalParts: p.totalParts,
        fileName: p.fileName,
        entryCount: p.entryCount,
        estimatedSize: p.estimatedSize,
        url: `/api/v1/download/${req.params.jobId}/part/${p.index}${querySuffix}`,
      })),
    });
  });

  app.get('/api/v1/download/:jobId/part/:partIndex', async (req, res) => {
    const partIdx = Number.parseInt(req.params.partIndex, 10);
    if (!Number.isFinite(partIdx) || partIdx < 0) {
      return res.status(400).json({ error: 'Invalid part index.' });
    }
    const entriesPerPart = resolveEntriesPerPart(req.query.entriesPerPart);
    const hasExplicitMaxMb = typeof req.query.maxMb === 'string' && req.query.maxMb.trim().length > 0;
    const maxPartBytes =
      entriesPerPart && !hasExplicitMaxMb ? 120 * 1024 * 1024 : resolveMaxPartBytes(req.query.maxMb);
    const partInfo = await buildOrGetDownloadJobPartFile(
      req.params.jobId,
      partIdx,
      maxPartBytes,
      entriesPerPart
    );
    if (!partInfo) {
      return res.status(404).json({ error: 'Archive part not found or unreadable.' });
    }
    const stat = fs.statSync(partInfo.filePath);
    return streamFileSliceWithRange(req, res, {
      filePath: partInfo.filePath,
      fileName: partInfo.fileName,
      contentType: 'application/zip',
      totalSize: partInfo.size,
      etag: `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
      lastModified: stat.mtime.toUTCString(),
      extraHeaders: { 'X-Archive-Verified': '1' },
    });
  });

  // Progressive staged individual file download (available immediately as each video finishes mastering!)
  app.get('/api/v1/download/:jobId/staged/:index', (req, res) => {
    const idx = Number.parseInt(req.params.index, 10);
    if (!Number.isFinite(idx) || idx < 0) {
      return res.status(400).json({ error: 'Invalid staged index.' });
    }

    const staged = getDownloadJobStagedFile(req.params.jobId, idx);
    if (staged) {
      return streamFileSliceWithRange(req, res, {
        filePath: staged.filePath,
        fileName: staged.fileName,
        contentType: ARCHIVE_MIME_MAP[`.${staged.ext}`] || 'application/octet-stream',
        totalSize: staged.size,
      });
    }

    // Fallback: if stage folder was cleaned up after ZIP completion, serve from the completed ZIP entry
    const entries = listDownloadJobEntries(req.params.jobId);
    const job = getDownloadJob(req.params.jobId);
    const readyMatch = job?.readyFiles?.find((f) => f.index === idx);
    const matchedEntry =
      entries?.find(
        (e) =>
          (readyMatch && e.name === readyMatch.archivePath) ||
          (readyMatch && e.fileName === readyMatch.fileName)
      ) || entries?.[idx];

    if (!matchedEntry) {
      return res.status(404).json({ error: 'Staged file not ready or expired.' });
    }
    const loc = getDownloadJobEntryLocation(req.params.jobId, matchedEntry.index);
    if (!loc || loc.entry.compressMethod !== 0) {
      return res.status(404).json({ error: 'Archive entry not found.' });
    }
    const ext = path.extname(loc.entry.fileName).toLowerCase();
    return streamFileSliceWithRange(req, res, {
      filePath: loc.zipPath,
      fileName: loc.entry.fileName,
      contentType: ARCHIVE_MIME_MAP[ext] || 'application/octet-stream',
      baseOffset: loc.dataOffset,
      totalSize: loc.entry.size,
    });
  });

  app.get('/api/v1/download/:jobId/entry/:index', (req, res) => {
    const idx = Number.parseInt(req.params.index, 10);
    if (!Number.isFinite(idx) || idx < 0) {
      return res.status(400).json({ error: 'Invalid entry index.' });
    }
    const loc = getDownloadJobEntryLocation(req.params.jobId, idx);
    if (!loc) {
      return res.status(404).json({ error: 'Archive entry not found.' });
    }
    const { zipPath, entry, dataOffset } = loc;
    if (entry.compressMethod !== 0) {
      return res.status(415).json({ error: 'Compressed entry streaming unsupported; download the ZIP.' });
    }
    const ext = path.extname(entry.fileName).toLowerCase();
    return streamFileSliceWithRange(req, res, {
      filePath: zipPath,
      fileName: entry.fileName,
      contentType: ARCHIVE_MIME_MAP[ext] || 'application/octet-stream',
      baseOffset: dataOffset,
      totalSize: entry.size,
    });
  });

  app.get(['/api/v1/download/:jobId/file', '/api/v1/instagram/download/:jobId/file'], (req, res) => {
    const fileInfo = getDownloadJobFile(req.params.jobId);
    if (!fileInfo) {
      return res.status(404).json({ error: 'Archive file not ready or expired.' });
    }
    const job = getDownloadJob(req.params.jobId);
    const ext = path.extname(fileInfo.fileName).toLowerCase();
    let stat: fs.Stats;
    try {
      stat = fs.statSync(fileInfo.filePath);
    } catch {
      return res.status(404).json({ error: 'Archive file missing on disk.' });
    }
    const extraHeaders: Record<string, string> = {
      'X-Archive-Size': String(stat.size),
    };
    if (job?.zipVerified) {
      extraHeaders['X-Archive-Verified'] = '1';
    }
    if (typeof job?.zipEntryCount === 'number') {
      extraHeaders['X-Archive-Entries'] = String(job.zipEntryCount);
    }
    return streamFileSliceWithRange(req, res, {
      filePath: fileInfo.filePath,
      fileName: fileInfo.fileName,
      contentType: ARCHIVE_MIME_MAP[ext] || 'application/octet-stream',
      totalSize: stat.size,
      etag: `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`,
      lastModified: stat.mtime.toUTCString(),
      extraHeaders,
    });
  });

  // Public legal pages (server-rendered for OAuth providers like TikTok)
  app.get('/terms', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(renderTermsOfServiceHtml());
  });

  app.get('/privacy', (_req, res) => {
    res.setHeader('Content-Type', 'text/html; charset=utf-8');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    return res.send(renderPrivacyPolicyHtml());
  });

  // Vite dev middleware vs production static dist
  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  const server = app.listen(PORT, '0.0.0.0', () => {
    console.log(`MediaBulkArchiver Studio server listening on http://0.0.0.0:${PORT}`);
    startVaultScheduleDispatcher();
  });
  server.timeout = 10 * 60 * 1000;
  server.keepAliveTimeout = 65 * 1000;
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
