import crypto from 'node:crypto';
import type {
  CloudAutopilotJobStatus,
  CloudVaultAsset,
  PropertyIntentMode,
  PropertyPostPlan,
  PropertyPostStyle,
  PropertyPostType,
} from '../src/types/instagram';
import { getBufferStatus, scheduleBufferVideoPost } from './bufferService';
import { listCloudVaultAssets, updateCloudVaultAssetFields } from './cloudVault';
import {
  computeNextSpacedSlot,
  DEFAULT_SCHEDULE_TIMEZONE,
  generatePropertyPostPlan,
  getZonedDayKey,
  validatePropertyPostPlan,
} from './postComposer';
import { getTikTokDraftsStatus, scheduleCloudAssetForTikTokInbox } from './tiktokDrafts';
import { preparePropertyVideoAsset } from './videoPrep';

const autopilotJobs = new Map<string, CloudAutopilotJobStatus>();
const MAX_AUTOPILOT_JOBS = 30;

function pruneJobs(): void {
  if (autopilotJobs.size <= MAX_AUTOPILOT_JOBS) return;
  const sorted = Array.from(autopilotJobs.values()).sort((a, b) => b.createdAt - a.createdAt);
  for (const old of sorted.slice(MAX_AUTOPILOT_JOBS)) {
    autopilotJobs.delete(old.jobId);
  }
}

export function getCloudAutopilotJob(jobId: string): CloudAutopilotJobStatus | null {
  return autopilotJobs.get(jobId) || null;
}

export function listCloudAutopilotJobs(): CloudAutopilotJobStatus[] {
  return Array.from(autopilotJobs.values()).sort((a, b) => b.createdAt - a.createdAt);
}

export interface StartAutopilotInput {
  batchSize?: number;
  channel?: 'buffer' | 'tiktok_inbox';
  order?: 'oldest_source' | 'newest_source';
  intentMode?: PropertyIntentMode;
  timeZone?: string;
  owner?: string;
  assetIds?: string[];
  targetIds?: string[];
  okcWeighted?: boolean;
  mirrorVideo?: boolean;
  audioRemixMode?: 'library_music' | 'original' | 'unique_remix' | 'mute';
  postType?: PropertyPostType;
  style?: PropertyPostStyle;
  maxDailyPosts?: number;
  jitterEnabled?: boolean;
}

interface TargetAccount {
  id: string;
  label: string;
  organizationId?: string;
  staggerMinutes: number;
}

export async function startCloudAutopilotJob(input: StartAutopilotInput): Promise<CloudAutopilotJobStatus> {
  const channel: 'buffer' | 'tiktok_inbox' = input.channel === 'tiktok_inbox' ? 'tiktok_inbox' : 'buffer';
  const order: 'oldest_source' | 'newest_source' =
    input.order === 'newest_source' ? 'newest_source' : 'oldest_source';
  const intentMode: PropertyIntentMode =
    input.intentMode === 'discovery' || input.intentMode === 'second_chance'
      ? input.intentMode
      : 'auto_3_plus_2';
  const timeZone = input.timeZone || DEFAULT_SCHEDULE_TIMEZONE;
  const batchSize = Math.max(1, Math.min(30, Math.round(Number(input.batchSize) || 15)));
  const audioRemixMode: 'library_music' | 'original' | 'unique_remix' | 'mute' =
    input.audioRemixMode === 'mute' ||
    input.audioRemixMode === 'original' ||
    input.audioRemixMode === 'unique_remix'
      ? input.audioRemixMode
      : 'library_music';
  const mirrorVideo = Boolean(input.mirrorVideo);
  const okcWeighted = Boolean(input.okcWeighted);
  const postType: PropertyPostType =
    input.postType === 'executive' || input.postType === 'reach' ? input.postType : 'standard';
  const style: PropertyPostStyle =
    input.style === 'emoji_c' || input.style === 'facebook_stripped' ? input.style : 'reach_v2';
  const maxDailyPosts = Math.max(1, Math.min(5, Math.round(Number(input.maxDailyPosts) || 3)));
  const jitterEnabled = input.jitterEnabled !== false;

  // Resolve target accounts/channels with staggered 20-minute offsets so sibling accounts never collide
  const targets: TargetAccount[] = [];
  const requestedIds = Array.isArray(input.targetIds)
    ? new Set(input.targetIds.map((t) => String(t).trim()).filter(Boolean))
    : null;

  if (channel === 'buffer') {
    const buf = await getBufferStatus();
    if (!buf.configured || buf.channels.length === 0) {
      throw new Error('No Buffer channels connected. Verify Buffer API key in Settings first.');
    }
    const tiktokFirst = buf.channels.filter((c) => c.service === 'tiktok' && !c.isQueuePaused);
    const pool = tiktokFirst.length > 0 ? tiktokFirst : buf.channels.filter((c) => !c.isQueuePaused);
    const filtered =
      requestedIds && requestedIds.size > 0 ? pool.filter((c) => requestedIds.has(c.id)) : pool;
    const chosen = filtered.length > 0 ? filtered : pool;
    chosen.forEach((ch, idx) => {
      targets.push({
        id: ch.id,
        label: `${ch.displayName} (${ch.service})`,
        organizationId: ch.organizationId,
        staggerMinutes: (idx * 20) % 60,
      });
    });
  } else {
    const tt = await getTikTokDraftsStatus();
    if (!tt.accounts || tt.accounts.length === 0) {
      throw new Error('No TikTok OAuth accounts connected. Connect in Settings -> TikTok Accounts first.');
    }
    const filtered =
      requestedIds && requestedIds.size > 0
        ? tt.accounts.filter((a) => requestedIds.has(a.openId))
        : tt.accounts;
    const chosen = filtered.length > 0 ? filtered : tt.accounts;
    chosen.forEach((acc, idx) => {
      targets.push({
        id: acc.openId,
        label: acc.displayName || acc.username || 'TikTok Account',
        staggerMinutes: (idx * 20) % 60,
      });
    });
  }

  if (targets.length === 0) {
    throw new Error('No active target publishing channels found.');
  }

  // Pull all assets so we also know existing scheduled slots per account
  const allAssets = await listCloudVaultAssets({ sort: order });
  const assetIdSet =
    Array.isArray(input.assetIds) && input.assetIds.length > 0
      ? new Set(input.assetIds.map((id) => String(id).trim()))
      : null;

  const ownerFilter = input.owner ? input.owner.trim().toLowerCase() : '';
  const candidates: CloudVaultAsset[] = allAssets
    .filter((a) => {
      if (a.status !== 'ready' || !a.fileAvailable || a.scheduledFor) return false;
      if (!a.mimeType.startsWith('video/')) return false;
      if (ownerFilter && a.owner.toLowerCase() !== ownerFilter) return false;
      if (assetIdSet && !assetIdSet.has(a.id)) return false;
      return true;
    })
    .slice(0, batchSize);

  if (candidates.length === 0) {
    throw new Error(
      'No unscheduled ready videos available in Cloud Vault. Save a batch from Studio -> Select 15 Oldest New -> Save to Cloud first.'
    );
  }

  const existingSlotsByTarget = new Map<string, number[]>();
  for (const t of targets) {
    const existingTs = allAssets
      .filter((a) => a.scheduledFor && a.targetAccountId === t.id && a.status !== 'posted')
      .map((a) => Number(a.scheduledFor));
    existingSlotsByTarget.set(t.id, existingTs);
  }

  // Track source shortcodes scheduled or posted across sibling accounts within the last 72h
  const dedupWindowMs = 72 * 60 * 60 * 1000;
  const recentCrossAccountShortcodes = new Set<string>();
  const nowCheck = Date.now();
  for (const a of allAssets) {
    const refTs = a.scheduledFor || a.postedAt || a.sharedAt || 0;
    if (refTs && Math.abs(nowCheck - refTs) <= dedupWindowMs && a.shortcode) {
      recentCrossAccountShortcodes.add(a.shortcode.toLowerCase());
    }
  }

  const jobId = crypto.randomUUID();
  const job: CloudAutopilotJobStatus = {
    jobId,
    status: 'processing',
    channel,
    order,
    intentMode,
    totalItems: candidates.length,
    processedItems: 0,
    scheduledCount: 0,
    skippedQuarantined: 0,
    failedCount: 0,
    currentLabel: `Starting ${candidates.length}-clip batch across ${targets.length} account(s) (America/Chicago + 3+2 intent)…`,
    results: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  autopilotJobs.set(jobId, job);
  pruneJobs();

  void (async () => {
    try {
      for (let i = 0; i < candidates.length; i += 1) {
        const asset = candidates[i];
        const target = targets[i % targets.length];
        if (asset.shortcode && recentCrossAccountShortcodes.has(asset.shortcode.toLowerCase())) {
          job.skippedQuarantined = (job.skippedQuarantined || 0) + 1;
          job.results.push({
            assetId: asset.id,
            owner: asset.owner,
            city: asset.postPlan ? `${asset.postPlan.city}, ${asset.postPlan.state}` : '-',
            accountLabel: target.label,
            scheduledFor: 0,
            status: 'quarantined',
            error: 'Skipped: same source clip already scheduled/posted on another account within 72h.',
          });
          job.processedItems += 1;
          job.updatedAt = Date.now();
          continue;
        }
        const slotPool = existingSlotsByTarget.get(target.id) || [];
        const dueAtMs = computeNextSpacedSlot(slotPool, Date.now(), {
          timeZone,
          staggerMinutes: target.staggerMinutes,
          maxDailyPosts,
          jitterEnabled,
          seed: `${target.id}:${asset.shortcode || asset.id}`,
        });
        const targetDayKey = getZonedDayKey(dueAtMs, timeZone);
        const dayCount = slotPool.filter((ts) => getZonedDayKey(ts, timeZone) === targetDayKey).length;
        // In 3/day mode, slots 0-1 are discovery and slot 2 is second_chance; in 2/day, 0 discovery + 1 second_chance
        const slotIndexInDay =
          maxDailyPosts <= 2
            ? dayCount >= 1
              ? 3
              : 0
            : maxDailyPosts === 3
              ? dayCount >= 2
                ? 3
                : dayCount
              : dayCount;

        job.currentLabel = `Safety Scan & Remaster ${i + 1}/${candidates.length}: @${asset.owner} -> ${target.label}`;
        job.updatedAt = Date.now();

        try {
          let activePlan: PropertyPostPlan;
          if (asset.postPlan && asset.postPlan.compliancePassed) {
            activePlan = {
              ...asset.postPlan,
              refreshFingerprint: true,
              speedFactor: asset.postPlan.speedFactor || 1.04,
              zoomCropFactor: asset.postPlan.zoomCropFactor || 1.05,
              mirrorVideo,
              audioRemixMode,
              muteAudio: audioRemixMode === 'mute',
              updatedAt: Date.now(),
            };
          } else {
            activePlan = await generatePropertyPostPlan({
              accountKey: target.id,
              accountLabel: target.label,
              postType,
              style,
              intentMode,
              slotIndexInDay,
              sourceCaption: asset.caption,
              okcWeighted,
              burnOverlay: true,
              muteAudio: audioRemixMode === 'mute',
              refreshFingerprint: true,
              speedFactor: 1.04,
              zoomCropFactor: 1.05,
              mirrorVideo,
              audioRemixMode,
            });
          }

          const check = validatePropertyPostPlan(activePlan);
          if (!check.passed) {
            activePlan = await generatePropertyPostPlan({
              accountKey: target.id,
              accountLabel: target.label,
              postType,
              style,
              intentMode,
              slotIndexInDay,
              sourceCaption: '',
              okcWeighted,
              burnOverlay: true,
              muteAudio: audioRemixMode === 'mute',
              refreshFingerprint: true,
              speedFactor: 1.04,
              zoomCropFactor: 1.05,
              mirrorVideo,
              audioRemixMode,
            });
          }

          await updateCloudVaultAssetFields(asset.id, {
            target_account_id: target.id,
            target_account_label: target.label,
            post_plan_json: activePlan,
          });

          // Render unique remastered 1080x1920 MP4 with Hands-Off Realtor Outro Trimmer & Safety Audit
          const prepared = await preparePropertyVideoAsset({ assetId: asset.id, plan: activePlan });
          const finalSafety = prepared.asset.postPlan?.safetyReport;
          const safetyNote = finalSafety?.notes?.[0] || 'Safety Gate Verified';

          job.currentLabel = `Scheduling ${i + 1}/${candidates.length}: ${activePlan.city}, ${activePlan.state} (${activePlan.intentMode || 'discovery'}) -> ${target.label}`;
          job.updatedAt = Date.now();

          if (channel === 'buffer') {
            await scheduleBufferVideoPost({
              assetId: asset.id,
              channelId: target.id,
              organizationId: target.organizationId,
              channelLabel: target.label,
              dueAtMs,
              text: prepared.asset.postPlan?.fullCaption || activePlan.fullCaption,
              coverOffsetMs: activePlan.coverOffsetMs ?? 3000,
            });
          } else {
            await scheduleCloudAssetForTikTokInbox({
              assetId: asset.id,
              openId: target.id,
              dueAtMs,
              allowReassign: true,
            });
          }

          if (asset.shortcode) {
            recentCrossAccountShortcodes.add(asset.shortcode.toLowerCase());
          }
          slotPool.push(dueAtMs);
          existingSlotsByTarget.set(target.id, slotPool);

          job.scheduledCount += 1;
          job.results.push({
            assetId: asset.id,
            owner: asset.owner,
            city: `${activePlan.city}, ${activePlan.state}`,
            accountLabel: target.label,
            scheduledFor: dueAtMs,
            status: 'scheduled',
            intentMode: activePlan.intentMode,
            safetyNote,
          });
        } catch (err) {
          const reason = err instanceof Error ? err.message : 'Batch scheduling failed';
          const isQuarantine = /Safety Gate Quarantined|Post-render audit/i.test(reason);
          if (isQuarantine) {
            job.skippedQuarantined = (job.skippedQuarantined || 0) + 1;
          } else {
            job.failedCount += 1;
          }
          job.results.push({
            assetId: asset.id,
            owner: asset.owner,
            city: asset.postPlan ? `${asset.postPlan.city}, ${asset.postPlan.state}` : '-',
            accountLabel: target.label,
            scheduledFor: dueAtMs,
            status: isQuarantine ? 'quarantined' : 'failed',
            error: reason,
          });
        } finally {
          job.processedItems += 1;
          job.updatedAt = Date.now();
        }
      }

      job.status = 'done';
      job.currentLabel = `Scheduled ${job.scheduledCount}/${job.totalItems} posts${
        job.skippedQuarantined ? ` · ${job.skippedQuarantined} quarantined by safety gate` : ''
      }${job.failedCount ? ` · ${job.failedCount} failed` : ''}`;
      job.updatedAt = Date.now();
    } catch (err) {
      job.status = 'error';
      job.currentLabel = err instanceof Error ? err.message : 'Autopilot job failed';
      job.updatedAt = Date.now();
    }
  })();

  return job;
}
