import { apifyPool, type RunStartInfo } from './apifyPool';
import { getCookieStatus, runYtdlpJson } from './ytdlpEngine';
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
  if (typeof val === 'number' && Number.isFinite(val) && val > 1e8) {
    return Math.floor(val);
  }
  if (typeof val === 'string' && val) {
    // yt-dlp upload_date format: YYYYMMDD
    if (/^\d{8}$/.test(val)) {
      const iso = `${val.slice(0, 4)}-${val.slice(4, 6)}-${val.slice(6, 8)}T00:00:00Z`;
      const parsed = Date.parse(iso);
      if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
    }
    const parsed = Date.parse(val);
    if (!Number.isNaN(parsed)) return Math.floor(parsed / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function formatDurationSecs(secs: unknown): string | undefined {
  if (typeof secs === 'string' && secs.includes(':')) return secs;
  const n = asNum(secs, 0);
  if (n <= 0) return undefined;
  const total = Math.round(n);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  return h > 0
    ? `${h}:${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`
    : `${m}:${String(s).padStart(2, '0')}`;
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

function pickBestThumb(raw: Record<string, any>, videoId?: string): string {
  if (typeof raw.thumbnail === 'string' && raw.thumbnail.startsWith('http')) return raw.thumbnail;
  if (typeof raw.thumbnailUrl === 'string' && raw.thumbnailUrl.startsWith('http')) return raw.thumbnailUrl;
  if (Array.isArray(raw.thumbnails) && raw.thumbnails.length > 0) {
    const sorted = [...raw.thumbnails]
      .filter((t) => typeof t?.url === 'string' && t.url.startsWith('http'))
      .sort((a, b) => (b.width || 0) - (a.width || 0));
    if (sorted[0]?.url) return sorted[0].url;
  }
  return videoId ? `https://i.ytimg.com/vi/${videoId}/hqdefault.jpg` : '';
}

function normalizeYouTubeItem(raw: Record<string, any>, fallbackChannel?: string): InstagramMediaItem | null {
  const id = String(raw.id || raw.videoId || '');
  const rawUrl = String(raw.webpage_url || raw.url || '');
  const url = rawUrl.startsWith('http')
    ? rawUrl
    : id
      ? `https://www.youtube.com/watch?v=${id}`
      : '';
  if (!id && !url) return null;

  const isShort =
    Boolean(raw.isShort) ||
    String(raw.type || '').toLowerCase() === 'shorts' ||
    url.includes('/shorts/');

  const thumb = pickBestThumb(raw, id);
  const takenAt = asTakenAt(raw.timestamp || raw.release_timestamp || raw.upload_date || raw.date || raw.uploadDate || raw.publishedAt);
  const title = String(raw.title || raw.name || 'YouTube Video');
  const description = String(raw.description || raw.text || title);
  const channelName = String(
    raw.channel || raw.uploader || raw.channelName || raw.author || fallbackChannel || 'YouTube Channel'
  );
  const channelUrl = raw.channel_url || raw.uploader_url || raw.channelUrl;

  return {
    id: id || url,
    shortcode: id || url.slice(-11),
    url,
    type: isShort ? 'short' : 'video',
    source: isShort ? 'short' : 'video',
    isReel: isShort,
    caption: description && description !== title ? `${title}\n\n${description}` : title,
    title,
    likes: raw.likes === null ? null : asNum(raw.like_count ?? raw.likes ?? raw.likeCount, 0),
    comments: asNum(raw.comment_count ?? raw.commentsCount ?? raw.commentCount, 0),
    views: asNum(raw.view_count ?? raw.viewCount ?? raw.views, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl: thumb,
    slides: [],
    ownerUsername: channelName,
    platform: 'youtube',
    duration: formatDurationSecs(raw.duration_string ?? raw.duration),
    channelName,
    channelUrl: channelUrl ? String(channelUrl) : undefined,
    subtitlesText: extractSubtitlesText(raw),
  };
}

function extractYouTubeProfile(items: Record<string, any>[], parsed: ParsedYouTubeTarget): InstagramProfile | null {
  if (!items.length) return null;
  const first = items.find((x) => x.channel || x.uploader || x.channelName || x.channelUrl || x.numberOfSubscribers) || items[0];
  const channelName = String(first.channel || first.uploader || first.channelName || parsed.handle || 'YouTube');
  const channelUrl = String(first.channel_url || first.uploader_url || first.channelUrl || parsed.url || '');
  const handle =
    parsed.handle ||
    String(first.uploader_id || '').replace(/^@/, '') ||
    channelUrl.match(/@([A-Za-z0-9._-]+)/)?.[1] ||
    channelName.toLowerCase().replace(/[^a-z0-9._-]+/g, '');

  const subs = asNum(first.channel_follower_count ?? first.numberOfSubscribers ?? first.subscriberCount, 0);
  const avatar = String(
    first.channelAvatarUrl || first.channelThumbnailUrl || pickBestThumb(first) || ''
  );

  return {
    username: handle || 'youtube_channel',
    fullName: channelName,
    biography: String(first.channelDescription || first.description || ''),
    followersCount: subs,
    subscribersCount: subs,
    followingCount: 0,
    postsCount: asNum(first.channelTotalVideos ?? first.playlist_count, items.length),
    profilePicUrl: avatar,
    profilePicUrlHd: avatar,
    isVerified: Boolean(first.isChannelVerified || first.channel_is_verified),
    isPrivate: false,
    platform: 'youtube',
    channelUrl,
  };
}

async function fetchYouTubeOembedFallback(
  target: ParsedYouTubeTarget,
  signal?: AbortSignal
): Promise<{ profile: InstagramProfile | null; items: InstagramMediaItem[] } | null> {
  try {
    const res = await fetch(
      `https://www.youtube.com/oembed?url=${encodeURIComponent(target.url)}&format=json`,
      { signal }
    );
    if (!res.ok) return null;
    const data = (await res.json()) as {
      title?: string;
      author_name?: string;
      author_url?: string;
      thumbnail_url?: string;
    };
    const id = target.id || target.url.slice(-11);
    const channelName = data.author_name || 'YouTube Creator';
    const handle = data.author_url?.match(/@([A-Za-z0-9._-]+)/)?.[1] || channelName.toLowerCase().replace(/[^a-z0-9._-]+/g, '');
    const thumb = data.thumbnail_url || `https://i.ytimg.com/vi/${id}/hqdefault.jpg`;

    const profile: InstagramProfile = {
      username: handle || 'youtube',
      fullName: channelName,
      biography: '',
      followersCount: 0,
      subscribersCount: 0,
      followingCount: 0,
      postsCount: 1,
      profilePicUrl: thumb,
      profilePicUrlHd: thumb,
      isVerified: false,
      isPrivate: false,
      platform: 'youtube',
      channelUrl: data.author_url,
    };

    const item: InstagramMediaItem = {
      id,
      shortcode: id,
      url: target.url,
      type: target.kind === 'short' ? 'short' : 'video',
      source: target.kind === 'short' ? 'short' : 'video',
      isReel: target.kind === 'short',
      caption: data.title || 'YouTube Video',
      title: data.title || 'YouTube Video',
      likes: null,
      comments: 0,
      timestamp: new Date().toISOString(),
      takenAt: Math.floor(Date.now() / 1000),
      displayUrl: thumb,
      slides: [],
      ownerUsername: channelName,
      platform: 'youtube',
      channelName,
      channelUrl: data.author_url,
    };

    return { profile, items: [item] };
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    return null;
  }
}

async function scrapeYouTubeDirect(
  target: ParsedYouTubeTarget,
  tab: 'videos' | 'shorts' | 'playlists',
  safeLimit: number,
  onPartial?: (profile: InstagramProfile | null, items: InstagramMediaItem[]) => void,
  signal?: AbortSignal
): Promise<{ profile: InstagramProfile | null; items: InstagramMediaItem[]; hasMore: boolean }> {
  if (target.kind === 'video' || target.kind === 'short') {
    try {
      const info = await runYtdlpJson<Record<string, any>>(
        target.url,
        ['--extractor-args', 'youtube:player_client=ios,android,web'],
        { platform: 'youtube', signal, timeoutMs: 25_000 }
      );
      const item = normalizeYouTubeItem(info, target.handle);
      if (item) {
        const prof = extractYouTubeProfile([info], target);
        onPartial?.(prof, [item]);
        return { profile: prof, items: [item], hasMore: false };
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
      // Fast oEmbed metadata fallback so single video loads in <0.5s even if cloud IP is bot-checked
      const oembed = await fetchYouTubeOembedFallback(target, signal);
      if (oembed) {
        onPartial?.(oembed.profile, oembed.items);
        return { profile: oembed.profile, items: oembed.items, hasMore: false };
      }
      throw err;
    }
  }

  let fetchTarget = target.url;
  if (target.kind === 'search') {
    fetchTarget = `ytsearch${safeLimit}:${target.searchQuery || ''}`;
  } else if (target.kind === 'channel') {
    const base = target.url.replace(/\/+(videos|shorts|streams|playlists|about)\/?$/i, '');
    fetchTarget = tab === 'shorts' ? `${base}/shorts` : tab === 'playlists' ? `${base}/playlists` : `${base}/videos`;
  }

  const rawList = await runYtdlpJson<Record<string, any>>(
    fetchTarget,
    ['--flat-playlist', '--playlist-items', `1:${safeLimit}`],
    { platform: 'youtube', signal, timeoutMs: safeLimit > 500 ? 120_000 : 45_000 }
  );

  const entries: Record<string, any>[] = Array.isArray(rawList.entries) ? rawList.entries : [rawList];
  const channelName = String(rawList.channel || rawList.uploader || rawList.title || target.handle || 'YouTube');
  const channelUrl = String(rawList.channel_url || rawList.uploader_url || rawList.webpage_url || target.url || '');
  const handle =
    target.handle ||
    String(rawList.uploader_id || '').replace(/^@/, '') ||
    channelUrl.match(/@([A-Za-z0-9._-]+)/)?.[1] ||
    channelName.toLowerCase().replace(/[^a-z0-9._-]+/g, '');

  const thumbAvatar = pickBestThumb(rawList);
  const profile: InstagramProfile | null =
    target.kind === 'search'
      ? null
      : {
          username: handle || 'youtube_channel',
          fullName: channelName.replace(/\s*-\s*(Videos|Shorts|Playlists)$/i, ''),
          biography: String(rawList.description || ''),
          followersCount: asNum(rawList.channel_follower_count, 0),
          subscribersCount: asNum(rawList.channel_follower_count, 0),
          followingCount: 0,
          postsCount: asNum(rawList.playlist_count, entries.length),
          profilePicUrl: thumbAvatar,
          profilePicUrlHd: thumbAvatar,
          isVerified: false,
          isPrivate: false,
          platform: 'youtube',
          channelUrl,
        };

  const baseEpoch = Math.floor(Date.now() / 1000);
  const items = entries
    .map((entry, idx) => {
      const hasTimestamp = Boolean(
        entry.timestamp || entry.release_timestamp || entry.upload_date || entry.date || entry.uploadDate || entry.publishedAt
      );
      const normalized = normalizeYouTubeItem(
        {
          ...entry,
          timestamp: hasTimestamp ? entry.timestamp : baseEpoch - idx,
          channel: entry.channel || entry.uploader || profile?.fullName,
          channel_url: entry.channel_url || entry.uploader_url || channelUrl,
          isShort: tab === 'shorts' || String(entry.url || '').includes('/shorts/'),
        },
        profile?.fullName || target.handle
      );
      return normalized;
    })
    .filter((x): x is InstagramMediaItem => Boolean(x));

  if (items.length > 0) {
    onPartial?.(profile, items);
  }

  return {
    profile,
    items,
    hasMore: items.length >= safeLimit,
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
  const safeLimit = Math.max(1, Math.min(limit || 50, 2500));

  // Tier 1: Ultra-fast zero-Apify direct yt-dlp engine (~1-2s)
  try {
    const directRes = await scrapeYouTubeDirect(target, tab, safeLimit, onPartial, options.signal);
    if (directRes.items.length > 0) {
      return directRes;
    }
  } catch (err) {
    if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    console.warn('[YouTube direct] fallback check:', err instanceof Error ? err.message : err);
    if (!apifyPool.hasTokens()) {
      throw err;
    }
  }

  // Tier 2: Optional Apify cloud fallback (only if Apify tokens exist)
  if (!apifyPool.hasTokens()) {
    throw new Error('Could not load YouTube target directly. Connect the Companion Extension (or sync YouTube cookies) for protected targets.');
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
  const cookieState = getCookieStatus().youtube;

  // Tier 1: Direct yt-dlp + FFmpeg stream resolution
  // Probe a single item to verify yt-dlp isn't blocked by cloud IP bot-check, then assign
  // native streaming routes to the batch without wasting N sequential extractions.
  let botCheckHit = false;
  let ytdlpReady = false;
  let completed = 0;

  if (items.length > 0) {
    const buildStreamPath = (url: string) =>
      `/api/v1/ytdlp/stream?url=${encodeURIComponent(url)}&platform=youtube&quality=${encodeURIComponent(quality)}&format=${encodeURIComponent(format)}`;

    const maxProbes = cookieState.connected ? 1 : Math.min(2, items.length);
    for (let i = 0; i < maxProbes; i++) {
      const probeItem = items[i];
      if (options.signal?.aborted) {
        const err = new Error('Job cancelled');
        err.name = 'AbortError';
        throw err;
      }
      try {
        await runYtdlpJson<Record<string, any>>(
          probeItem.url,
          ['--extractor-args', 'youtube:player_client=ios,android,web'],
          { platform: 'youtube', signal: options.signal, timeoutMs: 20_000 }
        );
        ytdlpReady = true;
        break;
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        const msg = err instanceof Error ? err.message : String(err);
        if (/sign in to confirm|not a bot|cookies/i.test(msg)) {
          botCheckHit = true;
          break;
        }
        console.warn('[YouTube direct resolve probe]', msg);
      }
    }

    if (ytdlpReady) {
      for (const it of items) {
        const streamPath = buildStreamPath(it.url);
        resolved.set(it.id, streamPath);
        resolved.set(it.shortcode, streamPath);
        completed += 1;
      }
      onProgress?.(completed, items.length);
    }
  }

  const missingAll = items.filter((it) => !resolved.has(it.id) && !resolved.has(it.shortcode));
  if (missingAll.length === 0) {
    return resolved;
  }

  // Tier 2: Optional Apify fallback if Apify tokens are configured
  if (!apifyPool.hasTokens()) {
    if (botCheckHit && !cookieState.connected) {
      throw new Error(
        'YouTube asked to verify this cloud server IP ("not a bot"). Click "Sync Browser Session" in the Companion Extension (or run locally on your PC) for instant 4K/MP3 downloads without Apify.'
      );
    }
    return resolved;
  }

  const batchSize = 10;
  const isAudio = format === 'mp3' || format === 'm4a';
  const qualityNum = quality.replace('p', '');

  const ingestRows = (rows: Record<string, any>[], chunk: InstagramMediaItem[]) => {
    for (const row of rows) {
      if (row.ok === false || row.status === 'failed') continue;
      const dl = extractResolvedUrl(row);
      if (!dl) continue;
      const vidId = matchKeyForVideo(String(row.videoId || row.id || row.originalUrl || row.url || ''));
      if (vidId) resolved.set(vidId, dl);
      if (!vidId && chunk.length === 1) {
        resolved.set(chunk[0].id, dl);
        resolved.set(chunk[0].shortcode, dl);
      }
    }
  };

  for (let i = 0; i < missingAll.length; i += batchSize) {
    if (options.signal?.aborted) {
      const err = new Error('Job cancelled');
      err.name = 'AbortError';
      throw err;
    }
    const chunk = missingAll.slice(i, i + batchSize);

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
    }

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
      }
    }

    completed += chunk.length;
    onProgress?.(Math.min(items.length, completed), items.length);
  }

  return resolved;
}
