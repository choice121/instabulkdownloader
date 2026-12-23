import { apifyPool, type RunStartInfo } from './apifyPool';
import { runYtdlpJson } from './ytdlpEngine';
import type { InstagramMediaItem, InstagramProfile, MediaSlide } from '../src/types/instagram';

export interface ParsedTikTokTarget {
  kind: 'post' | 'profile' | 'hashtag' | 'search';
  id?: string;
  username?: string;
  hashtag?: string;
  searchQuery?: string;
  url: string;
}

export function isTikTokInput(raw: string): boolean {
  const s = String(raw || '').toLowerCase();
  return (
    s.includes('tiktok.com/') ||
    s.includes('vm.tiktok.com') ||
    s.includes('vt.tiktok.com') ||
    s.includes('tiktok.com')
  );
}

export function parseTikTokInput(raw: string): ParsedTikTokTarget {
  const cleaned = String(raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Please enter a TikTok @username, video URL, short link, #hashtag, or search query.');
  }

  if (/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9_-]+/i.test(cleaned) || /tiktok\.com\/t\/[A-Za-z0-9_-]+/i.test(cleaned)) {
    const withProto = cleaned.startsWith('http') ? cleaned : `https://${cleaned}`;
    return {
      kind: 'post',
      url: withProto.split('?')[0],
    };
  }

  const postMatch = cleaned.match(/tiktok\.com\/@?([A-Za-z0-9._-]+)\/(video|photo)\/(\d{6,25})/i);
  if (postMatch) {
    return {
      kind: 'post',
      username: postMatch[1],
      id: postMatch[3],
      url: `https://www.tiktok.com/@${postMatch[1]}/${postMatch[2].toLowerCase()}/${postMatch[3]}`,
    };
  }

  const tagUrlMatch = cleaned.match(/tiktok\.com\/tag\/([^/?#]+)/i);
  if (tagUrlMatch) {
    const tag = decodeURIComponent(tagUrlMatch[1]).replace(/^#+/, '');
    return {
      kind: 'hashtag',
      hashtag: tag,
      url: `https://www.tiktok.com/tag/${encodeURIComponent(tag)}`,
    };
  }
  if (/^#[A-Za-z0-9._-]{1,60}$/.test(cleaned)) {
    const tag = cleaned.slice(1);
    return {
      kind: 'hashtag',
      hashtag: tag,
      url: `https://www.tiktok.com/tag/${encodeURIComponent(tag)}`,
    };
  }

  const profUrlMatch = cleaned.match(/tiktok\.com\/@([A-Za-z0-9._-]{2,40})/i);
  if (profUrlMatch) {
    const username = profUrlMatch[1];
    return {
      kind: 'profile',
      username,
      url: `https://www.tiktok.com/@${username}`,
    };
  }

  if (/^@[A-Za-z0-9._-]{2,40}$/.test(cleaned)) {
    const username = cleaned.slice(1);
    return {
      kind: 'profile',
      username,
      url: `https://www.tiktok.com/@${username}`,
    };
  }

  if (/^[A-Za-z0-9._-]{2,32}$/.test(cleaned) && !cleaned.includes(' ')) {
    return {
      kind: 'profile',
      username: cleaned,
      url: `https://www.tiktok.com/@${cleaned}`,
    };
  }

  return {
    kind: 'search',
    searchQuery: cleaned,
    url: `https://www.tiktok.com/search?q=${encodeURIComponent(cleaned)}`,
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

function formatDurationSeconds(secs: unknown): string | undefined {
  const n = asNum(secs, 0);
  if (n <= 0) return undefined;
  const total = Math.round(n);
  const mins = Math.floor(total / 60);
  const rem = total % 60;
  return `${mins}:${String(rem).padStart(2, '0')}`;
}

function extractTikTokSubtitles(raw: Record<string, any>): string | undefined {
  const links = raw.videoMeta?.subtitleLinks;
  if (Array.isArray(links) && links.length > 0) {
    const withText = links.find((s: any) => s?.text || s?.srt || s?.content);
    if (withText) return String(withText.srt || withText.text || withText.content);
  }
  if (typeof raw.subtitlesText === 'string' && raw.subtitlesText.trim()) {
    return raw.subtitlesText;
  }
  return undefined;
}

function normalizeTikwmItem(
  v: Record<string, any>,
  tab: 'tiktoks' | 'reposts',
  fallbackUsername?: string
): InstagramMediaItem | null {
  const id = String(v.video_id || v.id || '');
  const author = (v.author && typeof v.author === 'object' ? v.author : {}) as Record<string, any>;
  const username = String(author.unique_id || fallbackUsername || 'tiktok_user').replace(/^@/, '');
  if (!id) return null;

  const url = `https://www.tiktok.com/@${username}/video/${id}`;
  const images: string[] = Array.isArray(v.images)
    ? v.images.filter((u: unknown): u is string => typeof u === 'string' && u.startsWith('http'))
    : [];
  const isSlideshow = images.length > 0;

  const slides: MediaSlide[] = isSlideshow
    ? images.map((imgUrl, idx) => ({
        id: `${id}_slide_${idx}`,
        index: idx,
        isVideo: false,
        displayUrl: imgUrl,
      }))
    : [];

  const cleanVideoUrl = !isSlideshow
    ? [v.hdplay, v.play, v.wmplay].find((u) => typeof u === 'string' && u.startsWith('http'))
    : undefined;

  const takenAt = asNum(v.create_time, Math.floor(Date.now() / 1000));
  const caption = String(v.title || '');
  const musicInfo = (v.music_info && typeof v.music_info === 'object' ? v.music_info : {}) as Record<string, any>;
  const audioUrl = [musicInfo.play, v.music].find((u) => typeof u === 'string' && u.startsWith('http'));

  return {
    id,
    shortcode: id,
    url,
    type: isSlideshow ? 'carousel' : 'video',
    source: tab === 'reposts' ? 'repost' : isSlideshow ? 'slideshow' : 'tiktok',
    isReel: !isSlideshow,
    caption,
    title: caption.split('\n')[0]?.trim().slice(0, 90) || `TikTok by @${username}`,
    likes: asNum(v.digg_count, 0),
    comments: asNum(v.comment_count, 0),
    views: asNum(v.play_count, 0) || undefined,
    sharesCount: asNum(v.share_count, 0) || undefined,
    savesCount: asNum(v.collect_count, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl: String(v.origin_cover || v.cover || images[0] || ''),
    videoUrl: cleanVideoUrl,
    downloadUrl: cleanVideoUrl,
    slides,
    ownerUsername: username,
    channelName: String(author.nickname || username),
    channelUrl: `https://www.tiktok.com/@${username}`,
    platform: 'tiktok',
    duration: formatDurationSeconds(v.duration),
    musicTitle: musicInfo.title ? String(musicInfo.title) : undefined,
    musicAuthor: musicInfo.author ? String(musicInfo.author) : undefined,
    audioUrl,
    isWatermarkFree: Boolean(cleanVideoUrl),
  };
}

function normalizeYtdlpTikTokItem(
  raw: Record<string, any>,
  tab: 'tiktoks' | 'reposts',
  fallbackUsername?: string
): InstagramMediaItem | null {
  const id = String(raw.id || '');
  const webUrl = String(raw.webpage_url || raw.url || '');
  if (!id && !webUrl) return null;

  const username = String(raw.uploader_id || raw.uploader || raw.creator || fallbackUsername || 'tiktok_user').replace(/^@/, '');
  const formats: any[] = Array.isArray(raw.formats) ? raw.formats : [];
  // Prefer direct mp4 video format without watermark (`download` or `h264` with highest bitrate/height)
  const mp4Formats = formats
    .filter((f) => typeof f?.url === 'string' && f.url.startsWith('http') && f.vcodec && f.vcodec !== 'none')
    .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.tbr || 0) - (a.tbr || 0));
  const bestNoWm =
    mp4Formats.find((f) => !String(f.format_id || '').includes('watermark'))?.url ||
    mp4Formats[0]?.url ||
    (typeof raw.url === 'string' && raw.url.startsWith('http') && !raw.url.includes('tiktok.com/@') ? raw.url : undefined);

  const audioFormat = formats.find((f) => f?.vcodec === 'none' && f?.acodec && f.acodec !== 'none' && typeof f?.url === 'string');
  const takenAt = asNum(raw.timestamp, Math.floor(Date.now() / 1000));
  const caption = String(raw.description || raw.title || '');

  return {
    id: id || webUrl,
    shortcode: id || webUrl.slice(-12),
    url: webUrl || `https://www.tiktok.com/@${username}/video/${id}`,
    type: 'video',
    source: tab === 'reposts' ? 'repost' : 'tiktok',
    isReel: true,
    caption,
    title: caption.split('\n')[0]?.trim().slice(0, 90) || `TikTok by @${username}`,
    likes: asNum(raw.like_count, 0),
    comments: asNum(raw.comment_count, 0),
    views: asNum(raw.view_count, 0) || undefined,
    sharesCount: asNum(raw.repost_count, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl: String(raw.thumbnail || ''),
    videoUrl: bestNoWm,
    downloadUrl: bestNoWm,
    width: asNum(raw.width, 0) || undefined,
    height: asNum(raw.height, 0) || undefined,
    slides: [],
    ownerUsername: username,
    channelName: String(raw.uploader || username),
    channelUrl: `https://www.tiktok.com/@${username}`,
    platform: 'tiktok',
    duration: formatDurationSeconds(raw.duration),
    musicTitle: raw.track ? String(raw.track) : undefined,
    musicAuthor: raw.artist ? String(raw.artist) : undefined,
    audioUrl: audioFormat?.url,
    isWatermarkFree: Boolean(bestNoWm),
  };
}

function normalizeTikTokItem(
  raw: Record<string, any>,
  tab: 'tiktoks' | 'reposts',
  fallbackUsername?: string
): InstagramMediaItem | null {
  const id = String(raw.id || raw.videoId || '');
  const webUrl = String(raw.webVideoUrl || raw.url || '');
  if (!id && !webUrl) return null;

  const authorMeta = (raw.authorMeta && typeof raw.authorMeta === 'object' ? raw.authorMeta : {}) as Record<string, any>;
  const videoMeta = (raw.videoMeta && typeof raw.videoMeta === 'object' ? raw.videoMeta : {}) as Record<string, any>;
  const musicMeta = (raw.musicMeta && typeof raw.musicMeta === 'object' ? raw.musicMeta : {}) as Record<string, any>;

  const username = String(
    authorMeta.name || raw['authorMeta.name'] || fallbackUsername || 'tiktok_user'
  ).replace(/^@/, '');

  const url = webUrl || `https://www.tiktok.com/@${username}/video/${id}`;

  const mediaUrls: string[] = Array.isArray(raw.mediaUrls)
    ? raw.mediaUrls.filter((u: unknown): u is string => typeof u === 'string' && u.startsWith('http'))
    : [];

  const slideshowLinks: string[] = Array.isArray(raw.slideshowImageLinks)
    ? raw.slideshowImageLinks
        .map((s: any) => (typeof s === 'string' ? s : s?.tiktokLink || s?.downloadLink || s?.url))
        .filter((u: unknown): u is string => typeof u === 'string' && u.startsWith('http'))
    : [];

  const imageMediaUrls = mediaUrls.filter((u) => /\.(jpe?g|png|webp)(\?|$)/i.test(u));
  const videoMediaUrl = mediaUrls.find((u) => /\.mp4(\?|$)/i.test(u)) || mediaUrls[0];

  const isSlideshow =
    Boolean(raw.isSlideshow) ||
    slideshowLinks.length > 0 ||
    imageMediaUrls.length > 1 ||
    url.includes('/photo/');

  const slideUrls = imageMediaUrls.length > 0 ? imageMediaUrls : slideshowLinks;
  const slides: MediaSlide[] = isSlideshow
    ? slideUrls.map((imgUrl, idx) => ({
        id: `${id || 'tt'}_slide_${idx}`,
        index: idx,
        isVideo: false,
        displayUrl: imgUrl,
        width: asNum(videoMeta.width, 0) || undefined,
        height: asNum(videoMeta.height, 0) || undefined,
      }))
    : [];

  const coverUrl = String(
    videoMeta.originalCoverUrl ||
      videoMeta.coverUrl ||
      raw.cover ||
      slideUrls[0] ||
      ''
  );

  const cleanVideoUrl = !isSlideshow
    ? videoMediaUrl ||
      (typeof videoMeta.downloadAddr === 'string' && videoMeta.downloadAddr.startsWith('http')
        ? videoMeta.downloadAddr
        : undefined)
    : undefined;

  const takenAtRaw = raw.createTime ? asNum(raw.createTime, 0) : 0;
  const takenAt =
    takenAtRaw > 0
      ? takenAtRaw
      : raw.createTimeISO
        ? Math.floor(Date.parse(String(raw.createTimeISO)) / 1000) || Math.floor(Date.now() / 1000)
        : Math.floor(Date.now() / 1000);

  const caption = String(raw.text || raw.desc || '');
  const shortTitle = caption.split('\n')[0]?.trim().slice(0, 90) || `TikTok by @${username}`;

  return {
    id: id || url,
    shortcode: id || url.slice(-12),
    url,
    type: isSlideshow ? 'carousel' : 'video',
    source: tab === 'reposts' ? 'repost' : isSlideshow ? 'slideshow' : 'tiktok',
    isReel: !isSlideshow,
    caption,
    title: shortTitle,
    likes: asNum(raw.diggCount ?? raw.likesCount, 0),
    comments: asNum(raw.commentCount, 0),
    views: asNum(raw.playCount, 0) || undefined,
    sharesCount: asNum(raw.shareCount, 0) || undefined,
    savesCount: asNum(raw.collectCount, 0) || undefined,
    timestamp: String(raw.createTimeISO || new Date(takenAt * 1000).toISOString()),
    takenAt,
    displayUrl: coverUrl,
    videoUrl: cleanVideoUrl,
    downloadUrl: cleanVideoUrl,
    width: asNum(videoMeta.width, 0) || undefined,
    height: asNum(videoMeta.height, 0) || undefined,
    slides,
    ownerUsername: username,
    channelName: String(authorMeta.nickName || username),
    channelUrl: String(authorMeta.profileUrl || `https://www.tiktok.com/@${username}`),
    platform: 'tiktok',
    duration: formatDurationSeconds(videoMeta.duration ?? raw['videoMeta.duration']),
    musicTitle: musicMeta.musicName ? String(musicMeta.musicName) : undefined,
    musicAuthor: musicMeta.musicAuthor ? String(musicMeta.musicAuthor) : undefined,
    audioUrl:
      typeof musicMeta.playUrl === 'string' && musicMeta.playUrl.startsWith('http')
        ? musicMeta.playUrl
        : undefined,
    subtitlesText: extractTikTokSubtitles(raw),
    isWatermarkFree: Boolean(mediaUrls.length > 0 || cleanVideoUrl),
  };
}

function extractTikTokProfile(
  rawItems: Record<string, any>[],
  parsed: ParsedTikTokTarget
): InstagramProfile | null {
  if (!rawItems.length) {
    if (parsed.username) {
      return {
        username: parsed.username,
        fullName: parsed.username,
        biography: '',
        followersCount: 0,
        followingCount: 0,
        postsCount: 0,
        profilePicUrl: '',
        profilePicUrlHd: '',
        isVerified: false,
        isPrivate: false,
        platform: 'tiktok',
        channelUrl: `https://www.tiktok.com/@${parsed.username}`,
      };
    }
    return null;
  }

  const first = rawItems.find((x) => x.authorMeta || x['authorMeta.name']) || rawItems[0];
  const author = (first.authorMeta && typeof first.authorMeta === 'object' ? first.authorMeta : {}) as Record<string, any>;
  const username = String(author.name || first['authorMeta.name'] || parsed.username || 'tiktok').replace(/^@/, '');
  const avatar = String(author.originalAvatarUrl || author.avatar || first['authorMeta.avatar'] || '');

  return {
    username,
    fullName: String(author.nickName || username),
    biography: String(author.signature || ''),
    followersCount: asNum(author.fans, 0),
    followingCount: asNum(author.following, 0),
    postsCount: asNum(author.video, rawItems.length),
    profilePicUrl: avatar,
    profilePicUrlHd: avatar,
    isVerified: Boolean(author.verified),
    isPrivate: Boolean(author.privateAccount),
    externalUrl: author.bioLink ? String(author.bioLink) : undefined,
    platform: 'tiktok',
    channelUrl: String(author.profileUrl || `https://www.tiktok.com/@${username}`),
  };
}

function combineTimeoutSignal(parent: AbortSignal | undefined, timeoutMs: number): {
  signal: AbortSignal;
  cleanup: () => void;
} {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(new Error('Request timed out')), timeoutMs);
  const onAbort = () => ctrl.abort(parent?.reason);
  if (parent) {
    if (parent.aborted) ctrl.abort(parent.reason);
    else parent.addEventListener('abort', onAbort, { once: true });
  }
  return {
    signal: ctrl.signal,
    cleanup: () => {
      clearTimeout(timer);
      parent?.removeEventListener('abort', onAbort);
    },
  };
}

async function isHttpUrlReachable(url: string, parentSignal?: AbortSignal): Promise<boolean> {
  const { signal, cleanup } = combineTimeoutSignal(parentSignal, 4_500);
  try {
    const res = await fetch(url, {
      method: 'HEAD',
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Referer: 'https://www.tiktok.com/',
      },
      signal,
    });
    if (res.ok || res.status === 206) return true;
    // Some TikTok CDNs reject HEAD with 405 — allow caller to try GET
    return res.status === 405;
  } catch (err) {
    if (parentSignal?.aborted) throw err;
    return false;
  } finally {
    cleanup();
  }
}

async function fetchTikwmJson<T = any>(endpoint: string, signal?: AbortSignal): Promise<T | null> {
  const combined = combineTimeoutSignal(signal, 12_000);
  try {
    const res = await fetch(endpoint, {
      headers: {
        'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        Accept: 'application/json',
      },
      signal: combined.signal,
    });
    if (!res.ok) return null;
    const json = (await res.json()) as { code?: number; data?: T };
    if (json.code !== 0 || !json.data) return null;
    return json.data;
  } catch (err) {
    if (signal?.aborted) throw err;
    return null;
  } finally {
    combined.cleanup();
  }
}

async function scrapeTikTokDirect(
  target: ParsedTikTokTarget,
  tab: 'tiktoks' | 'reposts',
  safeLimit: number,
  onPartial?: (profile: InstagramProfile | null, items: InstagramMediaItem[]) => void,
  signal?: AbortSignal
): Promise<{ profile: InstagramProfile | null; items: InstagramMediaItem[]; hasMore: boolean } | null> {
  // Single video / photo slideshow / short URL -> instant (~1s) via TikWM + yt-dlp
  if (target.kind === 'post') {
    const tikwmData = await fetchTikwmJson<Record<string, any>>(
      `https://www.tikwm.com/api/?url=${encodeURIComponent(target.url)}&hd=1`,
      signal
    );
    if (tikwmData) {
      const item = normalizeTikwmItem(tikwmData, tab, target.username);
      if (item) {
        const author = (tikwmData.author && typeof tikwmData.author === 'object' ? tikwmData.author : {}) as Record<string, any>;
        const profile: InstagramProfile = {
          username: item.ownerUsername || 'tiktok_user',
          fullName: String(author.nickname || item.ownerUsername || 'TikTok'),
          biography: '',
          followersCount: 0,
          followingCount: 0,
          postsCount: 1,
          profilePicUrl: String(author.avatar || ''),
          profilePicUrlHd: String(author.avatar || ''),
          isVerified: false,
          isPrivate: false,
          platform: 'tiktok',
          channelUrl: item.channelUrl,
        };
        onPartial?.(profile, [item]);
        return { profile, items: [item], hasMore: false };
      }
    }

    try {
      const ytJson = await runYtdlpJson<Record<string, any>>(target.url, [], {
        platform: 'tiktok',
        signal,
        timeoutMs: 25_000,
      });
      const item = normalizeYtdlpTikTokItem(ytJson, tab, target.username);
      if (item) {
        const profile: InstagramProfile = {
          username: item.ownerUsername || 'tiktok_user',
          fullName: item.channelName || item.ownerUsername || 'TikTok',
          biography: '',
          followersCount: 0,
          followingCount: 0,
          postsCount: 1,
          profilePicUrl: '',
          profilePicUrlHd: '',
          isVerified: false,
          isPrivate: false,
          platform: 'tiktok',
          channelUrl: item.channelUrl,
        };
        onPartial?.(profile, [item]);
        return { profile, items: [item], hasMore: false };
      }
    } catch (err) {
      if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    }
    return null;
  }

  // Profile / Search / Hashtag direct attempt via TikWM + yt-dlp (reposts require Apify/extension)
  if (target.kind === 'profile' && tab !== 'reposts' && target.username) {
    const userPosts = await fetchTikwmJson<{ videos?: Record<string, any>[]; hasMore?: boolean }>(
      `https://www.tikwm.com/api/user/posts?unique_id=${encodeURIComponent(target.username)}&count=${Math.min(35, safeLimit)}`,
      signal
    );
    const videos = Array.isArray(userPosts?.videos) ? userPosts!.videos : [];
    if (videos.length > 0) {
      const items = videos
        .map((v) => normalizeTikwmItem(v, tab, target.username))
        .filter((x): x is InstagramMediaItem => Boolean(x));
      if (items.length > 0) {
        const firstAuthor = (videos[0].author && typeof videos[0].author === 'object' ? videos[0].author : {}) as Record<string, any>;
        const profile: InstagramProfile = {
          username: target.username,
          fullName: String(firstAuthor.nickname || target.username),
          biography: '',
          followersCount: 0,
          followingCount: 0,
          postsCount: items.length,
          profilePicUrl: String(firstAuthor.avatar || ''),
          profilePicUrlHd: String(firstAuthor.avatar || ''),
          isVerified: false,
          isPrivate: false,
          platform: 'tiktok',
          channelUrl: `https://www.tiktok.com/@${target.username}`,
        };
        onPartial?.(profile, items);
        return { profile, items, hasMore: Boolean(userPosts?.hasMore) };
      }
    }
  }

  if (target.kind === 'search' || target.kind === 'hashtag') {
    const q = target.kind === 'hashtag' ? `#${target.hashtag || ''}` : target.searchQuery || '';
    const searchData = await fetchTikwmJson<{ videos?: Record<string, any>[]; hasMore?: boolean }>(
      `https://www.tikwm.com/api/feed/search?keywords=${encodeURIComponent(q)}&count=${Math.min(30, safeLimit)}`,
      signal
    );
    const videos = Array.isArray(searchData?.videos) ? searchData!.videos : [];
    if (videos.length > 0) {
      const items = videos
        .map((v) => normalizeTikwmItem(v, tab))
        .filter((x): x is InstagramMediaItem => Boolean(x));
      if (items.length > 0) {
        onPartial?.(null, items);
        return { profile: null, items, hasMore: Boolean(searchData?.hasMore) };
      }
    }
  }

  return null;
}

export async function scrapeTikTokTarget(
  target: ParsedTikTokTarget,
  tab: 'tiktoks' | 'reposts',
  limit: number,
  onPartial?: (profile: InstagramProfile | null, items: InstagramMediaItem[]) => void,
  options: {
    prefetchMedia?: boolean;
    includeSubtitles?: boolean;
    signal?: AbortSignal;
    onRunStart?: (info: RunStartInfo) => void;
  } = {}
): Promise<{ profile: InstagramProfile | null; items: InstagramMediaItem[]; hasMore: boolean }> {
  const safeLimit = Math.max(1, Math.min(limit || 30, 500));

  // Tier 1: Zero-Apify instant direct extraction (~1-2s)
  const direct = await scrapeTikTokDirect(target, tab, safeLimit, onPartial, options.signal);
  if (direct && direct.items.length > 0) {
    return direct;
  }

  // Tier 2: Optional Apify fallback (used only if Apify tokens are configured & Tier 1 couldn't paginate)
  if (!apifyPool.hasTokens()) {
    throw new Error(
      target.kind === 'profile'
        ? `Could not fetch @${target.username} feed anonymously without Apify. Open the profile in your browser and click "Grab Loaded Media" in the Companion Extension (or configure Apify tokens for anonymous bulk profiles).`
        : 'Could not extract TikTok media directly. Try again or use the Companion Extension.'
    );
  }

  const shouldPrefetch = Boolean(options.prefetchMedia) || target.kind === 'post';

  const input: Record<string, unknown> = {
    shouldDownloadVideos: shouldPrefetch,
    shouldDownloadSlideshowImages: shouldPrefetch,
    shouldDownloadCovers: false,
    shouldDownloadAvatars: false,
    shouldDownloadMusicCovers: false,
    downloadSubtitlesOptions: options.includeSubtitles ? 'DOWNLOAD_SUBTITLES' : 'NEVER_DOWNLOAD_SUBTITLES',
    excludePinnedPosts: false,
  };

  if (target.kind === 'post') {
    input.postURLs = [target.url];
    input.resultsPerPage = 1;
  } else if (target.kind === 'hashtag') {
    input.hashtags = [target.hashtag || ''];
    input.resultsPerPage = safeLimit;
  } else if (target.kind === 'search') {
    input.searchQueries = [target.searchQuery || ''];
    input.searchSection = '/video';
    input.resultsPerPage = safeLimit;
  } else {
    input.profiles = [target.username || target.url];
    input.profileScrapeSections = [tab === 'reposts' ? 'reposts' : 'videos'];
    input.profileSorting = 'latest';
    input.resultsPerPage = safeLimit;
  }

  let rawItems: Record<string, any>[] = [];
  let lastErr: Error | null = null;

  for (const actorId of ['clockworks~tiktok-scraper', 'clockworks~free-tiktok-scraper']) {
    if (options.signal?.aborted) break;
    try {
      rawItems = await apifyPool.runActor<Record<string, any>>(actorId, input, {
        timeoutSecs: 180,
        signal: options.signal,
        onRunStart: options.onRunStart,
        onItems: (partial) => {
          if (!onPartial) return;
          const prof = target.kind === 'search' || target.kind === 'hashtag' ? null : extractTikTokProfile(partial, target);
          const mapped = partial
            .map((row) => normalizeTikTokItem(row, tab, target.username))
            .filter((x): x is InstagramMediaItem => Boolean(x));
          if (mapped.length > 0) onPartial(prof, mapped);
        },
      });
      if (rawItems.length > 0) break;
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
      lastErr = err instanceof Error ? err : new Error(String(err));
      if (lastErr.message.includes('APIFY_NOT_CONFIGURED')) throw lastErr;
    }
  }

  if (rawItems.length === 0 && lastErr) {
    throw lastErr;
  }

  const profile = target.kind === 'search' || target.kind === 'hashtag' ? null : extractTikTokProfile(rawItems, target);
  const items = rawItems
    .map((row) => normalizeTikTokItem(row, tab, target.username))
    .filter((x): x is InstagramMediaItem => Boolean(x));

  return {
    profile,
    items,
    hasMore: target.kind !== 'post' && items.length >= safeLimit,
  };
}

function matchTikTokId(urlOrId: string): string {
  const s = String(urlOrId || '');
  const m = s.match(/\/(?:video|photo)\/(\d{6,25})/i);
  return m ? m[1] : s;
}

export async function resolveTikTokNoWatermarkUrls(
  items: InstagramMediaItem[],
  onProgress?: (resolvedCount: number, total: number) => void,
  options: {
    signal?: AbortSignal;
    onRunStart?: (info: RunStartInfo) => void;
  } = {}
): Promise<Map<string, string>> {
  const resolved = new Map<string, string>();
  let completed = 0;

  // Tier 1: Ultra-fast parallel TikWM + yt-dlp watermark-free resolution (zero Apify!)
  const concurrency = 4;
  let cursor = 0;
  const worker = async () => {
    while (cursor < items.length) {
      if (options.signal?.aborted) return;
      const it = items[cursor++];
      let resolvedUrl: string | undefined;

      const tikwm = await fetchTikwmJson<Record<string, any>>(
        `https://www.tikwm.com/api/?url=${encodeURIComponent(it.url)}&hd=1`,
        options.signal
      );
      if (tikwm) {
        const candidates = [tikwm.hdplay, tikwm.play].filter(
          (u): u is string => typeof u === 'string' && u.startsWith('http')
        );
        for (const candidate of candidates) {
          if (candidates.length === 1 || (await isHttpUrlReachable(candidate, options.signal))) {
            resolvedUrl = candidate;
            break;
          }
        }
        if (!resolvedUrl && candidates[0]) {
          resolvedUrl = candidates[0];
        }
      }

      if (!resolvedUrl && !options.signal?.aborted) {
        try {
          const ytJson = await runYtdlpJson<Record<string, any>>(it.url, [], {
            platform: 'tiktok',
            signal: options.signal,
            timeoutMs: 25_000,
          });
          const normalized = normalizeYtdlpTikTokItem(ytJson, 'tiktoks', it.ownerUsername);
          resolvedUrl = normalized?.downloadUrl || normalized?.videoUrl;
        } catch (err) {
          if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
          // fall through to Tier 2 if Apify exists
        }
      }

      if (resolvedUrl) {
        resolved.set(it.id, resolvedUrl);
        resolved.set(it.shortcode, resolvedUrl);
      }
      completed += 1;
      onProgress?.(completed, items.length);
    }
  };

  await Promise.all(Array.from({ length: Math.min(concurrency, Math.max(1, items.length)) }, () => worker()));

  if (options.signal?.aborted) {
    const err = new Error('Job cancelled');
    err.name = 'AbortError';
    throw err;
  }

  const remaining = items.filter((it) => !resolved.has(it.id) && !resolved.has(it.shortcode));
  if (remaining.length === 0 || !apifyPool.hasTokens()) {
    return resolved;
  }

  // Tier 2: Optional Apify fallback for any remaining items
  const batchSize = 15;
  const extractUrlFromRow = (row: Record<string, any>): string | null => {
    if (row.status === 'failed' || row.status === 'unavailable' || row.status === 'invalidUrl') return null;
    const candidates = [
      row.downloadUrl,
      row.mediaUrl,
      row.videoUrl,
      row.noWatermarkUrl,
      row.playUrl,
      ...(Array.isArray(row.mediaUrls) ? row.mediaUrls : []),
      row.videoMeta?.downloadAddr,
    ];
    for (const c of candidates) {
      if (typeof c === 'string' && c.startsWith('http')) return c;
    }
    return null;
  };

  for (let i = 0; i < remaining.length; i += batchSize) {
    if (options.signal?.aborted) break;
    const chunk = remaining.slice(i, i + batchSize);

    try {
      const epRows = await apifyPool.runActor<Record<string, any>>(
        'epctex~tiktok-video-downloader',
        { startUrls: chunk.map((it) => it.url), storageType: 'apify' },
        { timeoutSecs: 180, signal: options.signal, onRunStart: options.onRunStart }
      );
      for (const row of epRows) {
        const dl = extractUrlFromRow(row);
        if (!dl) continue;
        const vidId = matchTikTokId(String(row.sourceUrl || row.inputSource?.url || row.id || ''));
        if (vidId) resolved.set(vidId, dl);
        if (chunk.length === 1) {
          resolved.set(chunk[0].id, dl);
          resolved.set(chunk[0].shortcode, dl);
        }
      }
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    }
  }

  return resolved;
}

/**
 * Re-resolves a single TikTok item's fresh media URLs (watermark-free video, MP3 audio,
 * cover thumbnail, or photo-mode slideshow images) so expired-link auto-heal works for
 * every TikTok media type.
 */
export async function resolveTikTokItemFresh(
  item: InstagramMediaItem,
  signal?: AbortSignal
): Promise<{ videoUrl?: string; audioUrl?: string; displayUrl?: string; slides?: string[] } | null> {
  if (!item?.url || signal?.aborted) return null;
  const tikwm = await fetchTikwmJson<Record<string, any>>(
    `https://www.tikwm.com/api/?url=${encodeURIComponent(item.url)}&hd=1`,
    signal
  );
  if (tikwm) {
    const musicInfo = (tikwm.music_info && typeof tikwm.music_info === 'object' ? tikwm.music_info : {}) as Record<string, any>;
    const videoCandidates = [tikwm.hdplay, tikwm.play].filter(
      (u): u is string => typeof u === 'string' && u.startsWith('http')
    );
    let videoUrl: string | undefined;
    for (const c of videoCandidates) {
      if (await isHttpUrlReachable(c, signal)) {
        videoUrl = c;
        break;
      }
    }
    const audioUrl = [musicInfo.play, tikwm.music].find(
      (u): u is string => typeof u === 'string' && u.startsWith('http')
    );
    const displayUrl = [tikwm.origin_cover, tikwm.cover].find(
      (u): u is string => typeof u === 'string' && u.startsWith('http')
    );
    const slides = Array.isArray(tikwm.images)
      ? tikwm.images.filter((u: unknown): u is string => typeof u === 'string' && u.startsWith('http'))
      : undefined;
    if (videoUrl || audioUrl || displayUrl || (slides && slides.length > 0)) {
      return { videoUrl, audioUrl, displayUrl, slides };
    }
  }

  // Fallback to internal yt-dlp stream URL so TikTok downloads use yt-dlp's own session cookies
  // instead of returning cookie-gated v16-webapp-prime.*.tiktok.com URLs that HTTP 403 on plain fetch.
  const ytdlpStreamUrl = `/api/v1/ytdlp/stream?url=${encodeURIComponent(item.url)}&platform=tiktok&quality=2160p&format=mp4`;
  try {
    const ytJson = await runYtdlpJson<Record<string, any>>(item.url, [], {
      platform: 'tiktok',
      signal,
      timeoutMs: 25_000,
    });
    const normalized = normalizeYtdlpTikTokItem(ytJson, 'tiktoks', item.ownerUsername);
    if (normalized) {
      const candidate = normalized.downloadUrl || normalized.videoUrl;
      const isCookieGated = Boolean(
        candidate && /v\d+-webapp-prime|tk=tt_chain_token/i.test(candidate)
      );
      return {
        videoUrl: isCookieGated || !candidate ? ytdlpStreamUrl : candidate,
        audioUrl: normalized.audioUrl,
        displayUrl: normalized.displayUrl,
      };
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
  }
  return { videoUrl: ytdlpStreamUrl };
}
