import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import path from 'node:path';
import { Readable } from 'node:stream';
import { createServer as createViteServer } from 'vite';
import { apifyPool } from './server/apifyPool';
import {
  fetchMediaByTab,
  fetchProfileWithApify,
  fetchSinglePostByUrl,
  getInspectJob,
  isAllowedInstagramMediaUrl,
  parseInstagramInput,
  startInspectJob,
} from './server/instagramService';
import { getDownloadJob, getDownloadJobFile, startDownloadJob } from './server/zipWorker';
import { resolveTikTokNoWatermarkUrls } from './server/tiktokService';
import { resolveYouTubeMediaUrls } from './server/youtubeService';
import type { DownloadOptions, InspectTab, InstagramMediaItem, PlatformType } from './src/types/instagram';

async function startServer() {
  await apifyPool.initVault();

  const app = express();
  const PORT = Number(process.env.PORT || 3000);

  app.use(express.json({ limit: '15mb' }));

  // Health & Apify token pool summary (never returns raw secrets)
  app.get('/api/v1/system/status', async (_req, res) => {
    await apifyPool.initVault();
    const summary = apifyPool.getSummary();
    res.json({
      ok: true,
      unlimited: true,
      apify: summary,
    });
  });

  // Non-blocking async inspect start (auto-detects Instagram vs YouTube vs TikTok, streams partial results)
  app.post('/api/v1/instagram/inspect/start', (req, res) => {
    try {
      const { query, limit = 50, tab = 'posts', existingProfile = null, platform } = req.body || {};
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
        reqPlatform
      );
      return res.json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Invalid Instagram, YouTube, or TikTok URL.';
      return res.status(400).json({ error: message });
    }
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

  app.get('/api/v1/instagram/inspect/:jobId', (req, res) => {
    const job = getInspectJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Inspect job not found or expired.' });
    }
    return res.json(job);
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

  // Dedicated profile endpoint (used by Profile Picture & Profile Downloader pages)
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

  // Tab / Load-more endpoint for posts, reels, stories, highlights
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

  // SSRF-safe proxy for Instagram images and MP4 videos
  app.get('/api/v1/image_proxy', async (req, res) => {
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

      const upstream = await fetch(parsed.toString(), { headers });
      if (!upstream.ok && upstream.status !== 206) {
        return res.status(upstream.status).end();
      }

      const contentType = upstream.headers.get('content-type') || 'application/octet-stream';
      res.status(upstream.status);
      res.setHeader('Content-Type', contentType);
      res.setHeader('Cache-Control', 'public, max-age=1800');
      if (req.query.download === '1') {
        const filename = String(req.query.filename || 'instagram_media')
          .replace(/[^a-zA-Z0-9._-]+/g, '_')
          .slice(0, 80);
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
      Readable.fromWeb(upstream.body as never).pipe(res);
    } catch {
      return res.status(400).json({ error: 'Invalid or disallowed media URL' });
    }
  });

  // Start unlimited bulk ZIP / CSV / JSON download job
  app.post('/api/v1/instagram/download', (req, res) => {
    try {
      const { items, options } = req.body as {
        items?: InstagramMediaItem[];
        options?: Partial<DownloadOptions>;
      };

      if (!Array.isArray(items) || items.length === 0) {
        return res.status(400).json({ error: 'Select at least one post, reel, or story to download.' });
      }

      const normalizedOptions: DownloadOptions = {
        platform: options?.platform,
        quality: options?.quality === 'hd' ? 'hd' : 'original',
        organizeFolders: options?.organizeFolders !== false,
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
      };

      const job = startDownloadJob(items, normalizedOptions);
      return res.json(job);
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Failed to start download job.';
      return res.status(500).json({ error: message });
    }
  });

  // Poll job status
  app.get('/api/v1/instagram/download/:jobId', (req, res) => {
    const job = getDownloadJob(req.params.jobId);
    if (!job) {
      return res.status(404).json({ error: 'Download job not found or expired.' });
    }
    return res.json(job);
  });

  // Download generated ZIP / JSON / CSV file
  app.get('/api/v1/instagram/download/:jobId/file', (req, res) => {
    const fileInfo = getDownloadJobFile(req.params.jobId);
    if (!fileInfo) {
      return res.status(404).json({ error: 'Archive file not ready or expired.' });
    }
    return res.download(fileInfo.filePath, fileInfo.fileName);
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

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`InstaBulkDownloader server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
