import { apifyPool, type RunStartInfo } from './apifyPool';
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

  // Short links (vm.tiktok.com/..., vt.tiktok.com/..., tiktok.com/t/...)
  if (/(?:vm|vt)\.tiktok\.com\/[A-Za-z0-9_-]+/i.test(cleaned) || /tiktok\.com\/t\/[A-Za-z0-9_-]+/i.test(cleaned)) {
    const withProto = cleaned.startsWith('http') ? cleaned : `https://${cleaned}`;
    return {
      kind: 'post',
      url: withProto.split('?')[0],
    };
  }

  // Canonical video or photo-mode post URL: tiktok.com/@user/video/12345 or /photo/12345
  const postMatch = cleaned.match(/tiktok\.com\/@?([A-Za-z0-9._-]+)\/(video|photo)\/(\d{6,25})/i);
  if (postMatch) {
    return {
      kind: 'post',
      username: postMatch[1],
      id: postMatch[3],
      url: `https://www.tiktok.com/@${postMatch[1]}/${postMatch[2].toLowerCase()}/${postMatch[3]}`,
    };
  }

  // Hashtag URL: tiktok.com/tag/name or #name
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

  // Profile URL: tiktok.com/@username
  const profUrlMatch = cleaned.match(/tiktok\.com\/@([A-Za-z0-9._-]{2,40})/i);
  if (profUrlMatch) {
    const username = profUrlMatch[1];
    return {
      kind: 'profile',
      username,
      url: `https://www.tiktok.com/@${username}`,
    };
  }

  // Explicit @username handle when TikTok platform is active
  if (/^@[A-Za-z0-9._-]{2,40}$/.test(cleaned)) {
    const username = cleaned.slice(1);
    return {
      kind: 'profile',
      username,
      url: `https://www.tiktok.com/@${username}`,
    };
  }

  // Plain single-token handle vs multi-word topic search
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
  // Metadata-first: only eagerly download binary videos into Apify KV if single post or prefetchMedia is explicitly enabled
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
  const batchSize = 15;
  let completed = 0;

  const extractUrlFromRow = (row: Record<string, any>): string | null => {
    if (row.status === 'failed' || row.status === 'unavailable' || row.status === 'invalidUrl') {
      return null;
    }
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

  for (let i = 0; i < items.length; i += batchSize) {
    if (options.signal?.aborted) break;
    const chunk = items.slice(i, i + batchSize);

    // Tier 1: epctex~tiktok-video-downloader
    try {
      const epRows = await apifyPool.runActor<Record<string, any>>(
        'epctex~tiktok-video-downloader',
        {
          startUrls: chunk.map((it) => it.url),
          storageType: 'apify',
        },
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
      console.warn('[TikTok resolve] epctex error:', err instanceof Error ? err.message : err);
    }

    // Tier 2: api-ninja~tiktok-video-downloader
    let missing = chunk.filter(
      (it) => !resolved.has(it.id) && !resolved.has(it.shortcode) && !resolved.has(matchTikTokId(it.url))
    );
    if (missing.length > 0 && !options.signal?.aborted) {
      try {
        const ninjaRows = await apifyPool.runActor<Record<string, any>>(
          'api-ninja~tiktok-video-downloader',
          { videoUrls: missing.map((m) => m.url) },
          { timeoutSecs: 180, signal: options.signal, onRunStart: options.onRunStart }
        );
        for (const row of ninjaRows) {
          const dl = extractUrlFromRow(row);
          if (!dl) continue;
          const vidId = matchTikTokId(String(row.id || row.videoId || row.url || row.webVideoUrl || ''));
          if (vidId) resolved.set(vidId, dl);
          if (missing.length === 1) {
            resolved.set(missing[0].id, dl);
            resolved.set(missing[0].shortcode, dl);
          }
        }
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        console.warn('[TikTok resolve] api-ninja error:', err instanceof Error ? err.message : err);
      }
    }

    // Tier 3: clockworks~tiktok-scraper with shouldDownloadVideos
    missing = chunk.filter(
      (it) => !resolved.has(it.id) && !resolved.has(it.shortcode) && !resolved.has(matchTikTokId(it.url))
    );
    if (missing.length > 0 && !options.signal?.aborted) {
      try {
        const cwRows = await apifyPool.runActor<Record<string, any>>(
          'clockworks~tiktok-scraper',
          {
            postURLs: missing.map((m) => m.url),
            shouldDownloadVideos: true,
            shouldDownloadSlideshowImages: true,
            shouldDownloadCovers: false,
          },
          { timeoutSecs: 180, signal: options.signal, onRunStart: options.onRunStart }
        );
        for (const row of cwRows) {
          const dl = extractUrlFromRow(row);
          if (!dl) continue;
          const vidId = matchTikTokId(String(row.id || row.webVideoUrl || ''));
          if (vidId) resolved.set(vidId, dl);
        }
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        console.warn('[TikTok resolve] clockworks fallback error:', err instanceof Error ? err.message : err);
      }
    }

    completed += chunk.length;
    onProgress?.(completed, items.length);
  }

  return resolved;
}
