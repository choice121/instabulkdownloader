import { apifyPool, type RunStartInfo } from './apifyPool';
import type {
  InstagramMediaItem,
  InstagramProfile,
  YouTubeFormat,
  YouTubeQuality,
} from '../src/types/instagram';

export interface ParsedYouTubeTarget {
  kind: 'video' | 'short' | 'playlist' | 'channel' | 'search';
  id?: string;
  handle?: string;
  url: string;
  searchQuery?: string;
}

export function isYouTubeInput(raw: string): boolean {
  const s = String(raw || '').toLowerCase();
  return s.includes('youtube.com/') || s.includes('youtu.be/') || s.includes('youtube.com');
}

export function parseYouTubeInput(raw: string): ParsedYouTubeTarget {
  const cleaned = String(raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Please enter a YouTube video, Short, playlist, @channel URL, or search query.');
  }

  // Shorts URL: youtube.com/shorts/VIDEO_ID
  const shortsMatch = cleaned.match(/youtube\.com\/shorts\/([A-Za-z0-9_-]{6,20})/i);
  if (shortsMatch) {
    const id = shortsMatch[1];
    return {
      kind: 'short',
      id,
      url: `https://www.youtube.com/shorts/${id}`,
    };
  }

  const watchMatch =
    cleaned.match(/[?&]v=([A-Za-z0-9_-]{6,20})/i) ||
    cleaned.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/i) ||
    cleaned.match(/youtube\.com\/embed\/([A-Za-z0-9_-]{6,20})/i) ||
    cleaned.match(/youtube\.com\/live\/([A-Za-z0-9_-]{6,20})/i);

  const playlistMatch = cleaned.match(/[?&]list=([A-Za-z0-9_-]{10,60})/i);
  if (playlistMatch && (cleaned.includes('/playlist') || !watchMatch)) {
    const listId = playlistMatch[1];
    return {
      kind: 'playlist',
      id: listId,
      url: `https://www.youtube.com/playlist?list=${listId}`,
    };
  }

  if (watchMatch) {
    const id = watchMatch[1];
    return {
      kind: 'video',
      id,
      url: `https://www.youtube.com/watch?v=${id}`,
    };
  }

  const handleUrlMatch = cleaned.match(/youtube\.com\/(@[A-Za-z0-9._-]{2,60})/i);
  if (handleUrlMatch) {
    const handle = handleUrlMatch[1];
    return {
      kind: 'channel',
      handle: handle.replace(/^@/, ''),
      url: `https://www.youtube.com/${handle}`,
    };
  }

  const channelPathMatch = cleaned.match(/youtube\.com\/(channel|c|user)\/([A-Za-z0-9._-]{2,80})/i);
  if (channelPathMatch) {
    return {
      kind: 'channel',
      handle: channelPathMatch[2],
      url: `https://www.youtube.com/${channelPathMatch[1]}/${channelPathMatch[2]}`,
    };
  }

  if (/^@[A-Za-z0-9._-]{2,60}$/.test(cleaned)) {
    const handle = cleaned.slice(1);
    return {
      kind: 'channel',
      handle,
      url: `https://www.youtube.com/@${handle}`,
    };
  }

  if (/^[A-Za-z0-9._-]{2,40}$/.test(cleaned) && !cleaned.includes(' ')) {
    return {
      kind: 'channel',
      handle: cleaned,
      url: `https://www.youtube.com/@${cleaned}`,
    };
  }

  return {
    kind: 'search',
    searchQuery: cleaned,
    url: `https://www.youtube.com/results?search_query=${encodeURIComponent(cleaned)}`,
  };
}

function asNum(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const clean = val.replace(/,/g, '').trim();
    const parsed = Number(clean);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asTakenAt(val: unknown): number {
  if (typeof val === 'string' && val) {
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function extractSubtitlesText(raw: Record<string, any>): string | undefined {
  if (typeof raw.subtitlesText === 'string' && raw.subtitlesText.trim()) {
    return raw.subtitlesText;
  }
  if (Array.isArray(raw.subtitles) && raw.subtitles.length > 0) {
    const first = raw.subtitles.find((s: any) => s?.srt || s?.plaintext || s?.text) || raw.subtitles[0];
    if (typeof first === 'string') return first;
    if (first?.srt) return String(first.srt);
    if (first?.plaintext) return String(first.plaintext);
    if (first?.text) return String(first.text);
  }
  return undefined;
}

function normalizeYouTubeItem(raw: Record<string, any>, fallbackChannel?: string): InstagramMediaItem | null {
  const id = String(raw.id || raw.videoId || '');
  const url = String(raw.url || (id ? `https://www.youtube.com/watch?v=${id}` : ''));
  if (!id && !url) return null;

  const isShort =
    Boolean(raw.isShort) ||
    String(raw.type || '').toLowerCase() === 'shorts' ||
    url.includes('/shorts/');

  const thumb = String(
    raw.thumbnailUrl ||
      raw.thumbnail ||
      (id ? `https://i.ytimg.com/vi/${id}/maxresdefault.jpg` : '')
  );

  const takenAt = asTakenAt(raw.date || raw.uploadDate || raw.publishedAt);
  const title = String(raw.title || raw.name || 'YouTube Video');
  const description = String(raw.text || raw.description || title);
  const channelName = String(raw.channelName || raw.author || fallbackChannel || 'YouTube Channel');

  return {
    id: id || url,
    shortcode: id || url.slice(-11),
    url,
    type: isShort ? 'short' : 'video',
    source: isShort ? 'short' : 'video',
    isReel: isShort,
    caption: title,
    title,
    likes: raw.likes === null ? null : asNum(raw.likes ?? raw.likeCount, 0),
    comments: asNum(raw.commentsCount ?? raw.commentCount, 0),
    views: asNum(raw.viewCount ?? raw.views, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl: thumb,
    slides: [],
    ownerUsername: channelName,
    platform: 'youtube',
    duration: raw.duration ? String(raw.duration) : undefined,
    channelName,
    channelUrl: raw.channelUrl ? String(raw.channelUrl) : undefined,
    subtitlesText: extractSubtitlesText(raw),
    ...(description && description !== title ? { caption: `${title}\n\n${description}` } : {}),
  };
}

function extractYouTubeProfile(items: Record<string, any>[], parsed: ParsedYouTubeTarget): InstagramProfile | null {
  if (!items.length) return null;
  const first = items.find((x) => x.channelName || x.channelUrl || x.numberOfSubscribers) || items[0];
  const channelName = String(first.channelName || parsed.handle || 'YouTube');
  const channelUrl = String(first.channelUrl || parsed.url || '');
  const handle =
    parsed.handle ||
    channelUrl.match(/@([A-Za-z0-9._-]+)/)?.[1] ||
    channelName.toLowerCase().replace(/[^a-z0-9._-]+/g, '');

  const subs = asNum(first.numberOfSubscribers ?? first.subscriberCount, 0);

  return {
    username: handle || 'youtube_channel',
    fullName: channelName,
    biography: String(first.channelDescription || ''),
    followersCount: subs,
    subscribersCount: subs,
    followingCount: 0,
    postsCount: asNum(first.channelTotalVideos, items.length),
    profilePicUrl: String(first.channelAvatarUrl || first.channelThumbnailUrl || first.thumbnailUrl || ''),
    profilePicUrlHd: String(first.channelAvatarUrl || first.channelThumbnailUrl || first.thumbnailUrl || ''),
    isVerified: Boolean(first.isChannelVerified),
    isPrivate: false,
    platform: 'youtube',
    channelUrl,
  };
}

export async function scrapeYouTubeTarget(
  target: ParsedYouTubeTarget,
  tab: 'videos' | 'shorts' | 'playlists',
  limit: number,
  onPartial?: (profile: InstagramProfile | null, items: InstagramMediaItem[]) => void,
  options: {
    includeSubtitles?: boolean;
    signal?: AbortSignal;
    onRunStart?: (info: RunStartInfo) => void;
  } = {}
): Promise<{ profile: InstagramProfile | null; items: InstagramMediaItem[]; hasMore: boolean }> {
  const safeLimit = Math.max(1, Math.min(limit || 50, 500));

  if (tab === 'shorts' && target.kind === 'channel') {
    try {
      const rawShorts = await apifyPool.runActor<Record<string, any>>(
        'streamers~youtube-shorts-scraper',
        {
          channels: [target.url],
          maxResultsShorts: safeLimit,
        },
        {
          timeoutSecs: 150,
          signal: options.signal,
          onRunStart: options.onRunStart,
          onItems: (partial) => {
            if (!onPartial) return;
            const prof = extractYouTubeProfile(partial, target);
            const mapped = partial
              .map((item) => normalizeYouTubeItem({ ...item, isShort: true }, target.handle))
              .filter((x): x is InstagramMediaItem => Boolean(x));
            if (mapped.length) onPartial(prof, mapped);
          },
        }
      );

      if (rawShorts.length > 0) {
        const profile = extractYouTubeProfile(rawShorts, target);
        const items = rawShorts
          .map((item) => normalizeYouTubeItem({ ...item, isShort: true }, target.handle))
          .filter((x): x is InstagramMediaItem => Boolean(x));
        return { profile, items, hasMore: items.length >= safeLimit };
      }
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('APIFY_NOT_CONFIGURED')) throw err;
    }
  }

  const input: Record<string, unknown> = {};
  if (options.includeSubtitles || target.kind === 'video' || target.kind === 'short') {
    input.subtitlesLanguage = 'en';
    input.subtitlesFormat = 'srt';
    input.transcriptionAndSubtitle = 'ALWAYS_SUBTITLES';
  }

  if (target.kind === 'search') {
    input.searchQueries = [target.searchQuery || target.url];
    input.maxResults = tab === 'shorts' ? 0 : safeLimit;
    input.maxResultsShorts = tab === 'shorts' ? safeLimit : Math.min(10, safeLimit);
  } else {
    let startUrl = target.url;
    if (target.kind === 'channel') {
      const base = target.url.replace(/\/+(videos|shorts|streams|playlists|about)\/?$/i, '');
      startUrl = tab === 'shorts' ? `${base}/shorts` : tab === 'playlists' ? `${base}/playlists` : `${base}/videos`;
    }
    input.startUrls = [{ url: startUrl }];
    if (target.kind === 'video') {
      input.maxResults = 1;
      input.maxResultsShorts = 0;
    } else if (target.kind === 'short') {
      input.maxResults = 0;
      input.maxResultsShorts = 1;
    } else if (tab === 'shorts') {
      input.maxResults = 0;
      input.maxResultsShorts = safeLimit;
    } else {
      input.maxResults = safeLimit;
      input.maxResultsShorts = target.kind === 'playlist' ? safeLimit : 0;
    }
  }

  const rawItems = await apifyPool.runActor<Record<string, any>>('streamers~youtube-scraper', input, {
    timeoutSecs: 180,
    signal: options.signal,
    onRunStart: options.onRunStart,
    onItems: (partial) => {
      if (!onPartial) return;
      const prof = extractYouTubeProfile(partial, target);
      const mapped = partial
        .map((item) => normalizeYouTubeItem(item, target.handle))
        .filter((x): x is InstagramMediaItem => Boolean(x));
      if (mapped.length) onPartial(prof, mapped);
    },
  });

  const profile = extractYouTubeProfile(rawItems, target);
  const items = rawItems
    .map((item) => normalizeYouTubeItem(item, target.handle))
    .filter((x): x is InstagramMediaItem => Boolean(x));

  return {
    profile,
    items,
    hasMore: target.kind !== 'video' && target.kind !== 'short' && items.length >= safeLimit,
  };
}

function extractResolvedUrl(row: Record<string, any>): string | null {
  const candidates = [
    row.mediaUrl,
    row.downloadUrl,
    row.download_url,
    row.media_url,
    row.fileUrl,
    row.videoUrl,
    row.audioUrl,
    row.outputUrl,
    row.link,
    row.kvUrl,
  ];
  for (const c of candidates) {
    if (typeof c === 'string' && c.startsWith('http')) return c;
  }
  return null;
}

function matchKeyForVideo(urlOrId: string): string {
  const s = String(urlOrId || '');
  const m =
    s.match(/[?&]v=([A-Za-z0-9_-]{6,20})/i) ||
    s.match(/youtu\.be\/([A-Za-z0-9_-]{6,20})/i) ||
    s.match(/\/shorts\/([A-Za-z0-9_-]{6,20})/i);
  return m ? m[1] : s;
}

export async function resolveYouTubeMediaUrls(
  items: InstagramMediaItem[],
  quality: YouTubeQuality = '1080p',
  format: YouTubeFormat = 'mp4',
  onProgress?: (resolvedCount: number, total: number) => void,
  options: {
    signal?: AbortSignal;
    onRunStart?: (info: RunStartInfo) => void;
  } = {}
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  const batchSize = 10;
  let completed = 0;

  const isAudio = format === 'mp3' || format === 'm4a';
  const qualityNum = quality.replace('p', '');

  const ingestRows = (rows: Record<string, any>[], chunk: InstagramMediaItem[]) => {
    for (const row of rows) {
      if (row.ok === false || row.status === 'failed') {
        if (row.error) console.warn('[YouTube resolve] item failed:', row.errorCode || '', row.error);
        continue;
      }
      const dl = extractResolvedUrl(row);
      if (!dl) continue;
      const vidId = matchKeyForVideo(String(row.videoId || row.id || row.originalUrl || row.url || ''));
      if (vidId) {
        resolved.set(vidId, dl);
      }
      if (!vidId && chunk.length === 1) {
        resolved.set(chunk[0].id, dl);
        resolved.set(chunk[0].shortcode, dl);
      }
    }
  };

  for (let i = 0; i < items.length; i += batchSize) {
    if (options.signal?.aborted) break;
    const chunk = items.slice(i, i + batchSize);

    // Tier 1: dami_studio~youtube-video-downloader
    try {
      const damiRows = await apifyPool.runActor<Record<string, any>>(
        'dami_studio~youtube-video-downloader',
        {
          urls: chunk.map((it) => it.url),
          quality: isAudio ? 'audio' : qualityNum,
          audioOnly: isAudio,
          audioFormat: format === 'm4a' ? 'm4a' : 'mp3',
          videoCodec: format === 'mp4' ? 'h264' : 'any',
        },
        { timeoutSecs: 240, signal: options.signal, onRunStart: options.onRunStart }
      );
      ingestRows(damiRows, chunk);
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
      console.warn('[YouTube resolve] dami_studio error:', err instanceof Error ? err.message : err);
    }

    // Tier 2: epctex~youtube-video-downloader
    let missing = chunk.filter(
      (it) => !resolved.has(it.id) && !resolved.has(it.shortcode) && !resolved.has(matchKeyForVideo(it.url))
    );
    if (missing.length > 0 && !isAudio && !options.signal?.aborted) {
      try {
        const allowedEpctex = ['360', '480', '720', '1080', '1440', '2160'].includes(qualityNum) ? qualityNum : '720';
        const epctexRows = await apifyPool.runActor<Record<string, any>>(
          'epctex~youtube-video-downloader',
          {
            startUrls: missing.map((m) => m.url),
            quality: allowedEpctex,
            storageType: 'apify',
            apifyAutoDelete: true,
          },
          { timeoutSecs: 240, signal: options.signal, onRunStart: options.onRunStart }
        );
        ingestRows(epctexRows, missing);
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        console.warn('[YouTube resolve] epctex error:', err instanceof Error ? err.message : err);
      }
    }

    // Tier 3: marielise.dev~youtube-video-downloader
    missing = chunk.filter(
      (it) => !resolved.has(it.id) && !resolved.has(it.shortcode) && !resolved.has(matchKeyForVideo(it.url))
    );
    if (missing.length > 0 && !options.signal?.aborted) {
      try {
        const allowedMarielise = ['360', '480', '720', '1080'].includes(qualityNum) ? qualityNum : '1080';
        const fallbackRows = await apifyPool.runActor<Record<string, any>>(
          'marielise.dev~youtube-video-downloader',
          {
            urls: missing.map((m) => ({ url: m.url })),
            quality: allowedMarielise,
            format: isAudio ? 'mp3' : 'default',
          },
          { timeoutSecs: 240, signal: options.signal, onRunStart: options.onRunStart }
        );
        ingestRows(fallbackRows, missing);
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        console.warn('[YouTube resolve] marielise.dev error:', err instanceof Error ? err.message : err);
      }
    }

    completed += chunk.length;
    onProgress?.(completed, items.length);
  }

  return resolved;
}
