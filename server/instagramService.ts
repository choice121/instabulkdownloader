import crypto from 'node:crypto';
import { apifyPool, type RunStartInfo } from './apifyPool';
import { isYouTubeInput, parseYouTubeInput, scrapeYouTubeTarget } from './youtubeService';
import { isTikTokInput, parseTikTokInput, scrapeTikTokTarget } from './tiktokService';
import { getCookieStatus, runYtdlpJson } from './ytdlpEngine';
import type {
  ContentSource,
  FetchResult,
  InspectJobStatus,
  InspectTab,
  InstagramMediaItem,
  InstagramProfile,
  MediaSlide,
  PlatformType,
} from '../src/types/instagram';

export interface ParsedInstagramTarget {
  kind: 'profile' | 'post' | 'story';
  username?: string;
  shortcode?: string;
  url: string;
}

const RESERVED_PATHS = new Set([
  'p',
  'reel',
  'reels',
  'tv',
  'igtv',
  'explore',
  'share',
  's',
  'direct',
  'accounts',
  'audio',
  'locations',
  'tags',
  'about',
  'legal',
  'developer',
  'web',
  'challenge',
]);

export function parseInstagramInput(raw: string): ParsedInstagramTarget {
  const cleaned = String(raw || '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060\uFEFF]/g, '')
    .trim();

  if (!cleaned) {
    throw new Error('Please enter an Instagram username, profile URL, or post/reel link.');
  }

  const postMatch = cleaned.match(
    /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]{5,64})/i
  );
  if (postMatch) {
    const kindSegment = postMatch[1].toLowerCase() === 'reels' ? 'reel' : postMatch[1].toLowerCase();
    const shortcode = postMatch[2];
    return {
      kind: 'post',
      shortcode,
      url: `https://www.instagram.com/${kindSegment}/${shortcode}/`,
    };
  }

  const storyMatch = cleaned.match(/instagram\.com\/stories\/([A-Za-z0-9._]{1,30})/i);
  if (storyMatch && storyMatch[1].toLowerCase() !== 'highlights') {
    const username = storyMatch[1].toLowerCase();
    return {
      kind: 'story',
      username,
      url: `https://www.instagram.com/${username}/`,
    };
  }

  const underscoreProfileMatch = cleaned.match(/(?:instagram\.com|instagr\.am)\/_u\/([A-Za-z0-9._]{1,30})/i);
  if (underscoreProfileMatch) {
    const handle = underscoreProfileMatch[1].toLowerCase();
    return {
      kind: 'profile',
      username: handle,
      url: `https://www.instagram.com/${handle}/`,
    };
  }

  const profileUrlMatch = cleaned.match(/(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]{1,30})/i);
  if (profileUrlMatch) {
    const handle = profileUrlMatch[1].toLowerCase();
    if (RESERVED_PATHS.has(handle)) {
      throw new Error('Please enter a valid profile URL or a direct post/reel link.');
    }
    return {
      kind: 'profile',
      username: handle,
      url: `https://www.instagram.com/${handle}/`,
    };
  }

  const username = cleaned.replace(/^@+/, '').replace(/\/+$/, '').trim().toLowerCase();
  if (!/^[a-z0-9._]{1,30}$/i.test(username) || RESERVED_PATHS.has(username)) {
    throw new Error('Invalid Instagram username or URL. Try @natgeo or https://www.instagram.com/p/...');
  }

  return {
    kind: 'profile',
    username,
    url: `https://www.instagram.com/${username}/`,
  };
}

function asNumber(val: unknown, fallback = 0): number {
  if (typeof val === 'number' && Number.isFinite(val)) return val;
  if (typeof val === 'string') {
    const parsed = Number(val);
    if (Number.isFinite(parsed)) return parsed;
  }
  return fallback;
}

function asTimestampSeconds(val: unknown): number {
  if (typeof val === 'number' && Number.isFinite(val)) {
    return val > 1e12 ? Math.floor(val / 1000) : Math.floor(val);
  }
  if (typeof val === 'string' && val) {
    const ms = Date.parse(val);
    if (!Number.isNaN(ms)) return Math.floor(ms / 1000);
  }
  return Math.floor(Date.now() / 1000);
}

function normalizeMediaItem(
  raw: Record<string, any>,
  defaultSource: ContentSource,
  fallbackUsername?: string
): InstagramMediaItem | null {
function pickHighestMediaUrl(list: unknown): string | undefined {
  if (!Array.isArray(list) || list.length === 0) return undefined;
  const sorted = [...list]
    .filter((entry): entry is { url?: string; width?: number; height?: number } => Boolean(entry && typeof entry === 'object' && (entry as { url?: unknown }).url))
    .sort((a, b) => {
      const areaA = (Number(a.width) || 0) * (Number(a.height) || 0);
      const areaB = (Number(b.width) || 0) * (Number(b.height) || 0);
      if (areaB !== areaA) return areaB - areaA;
      return (Number(b.width) || 0) - (Number(a.width) || 0);
    });
  return sorted[0]?.url ? String(sorted[0].url) : undefined;
}

  const childPosts: any[] = Array.isArray(raw.childPosts)
    ? raw.childPosts
    : Array.isArray(raw.carouselMedia)
      ? raw.carouselMedia
      : Array.isArray(raw.edge_sidecar_to_children?.edges)
        ? raw.edge_sidecar_to_children.edges.map((e: any) => e.node)
        : [];

  const displayUrl = String(
    raw.displayUrl ||
      raw.thumbnailUrl ||
      raw.imageUrl ||
      pickHighestMediaUrl(raw.image_versions2?.candidates) ||
      raw.thumbnail_src ||
      ''
  );

  const videoUrl = raw.videoUrl || pickHighestMediaUrl(raw.video_versions) || undefined;
  const rawType = String(raw.type || raw.mediaType || raw.productType || '').toLowerCase();

  const slides: MediaSlide[] = [];
  if (childPosts.length > 0) {
    childPosts.forEach((child, index) => {
      const childVideo = child.videoUrl || pickHighestMediaUrl(child.video_versions) || undefined;
      const childDisplay = String(
        child.displayUrl ||
          child.thumbnailUrl ||
          child.imageUrl ||
          pickHighestMediaUrl(child.image_versions2?.candidates) ||
          displayUrl
      );
      if (childDisplay || childVideo) {
        slides.push({
          id: String(child.id || child.shortCode || `${raw.id || 'item'}_slide_${index + 1}`),
          index,
          isVideo: Boolean(childVideo || String(child.type || '').toLowerCase().includes('video')),
          displayUrl: childDisplay,
          videoUrl: childVideo ? String(childVideo) : undefined,
          width: asNumber(child.dimensionsWidth || child.original_width || child.width) || undefined,
          height: asNumber(child.dimensionsHeight || child.original_height || child.height) || undefined,
        });
      }
    });
  }

  if (!displayUrl && !videoUrl && slides.length === 0) {
    return null;
  }

  const isCarousel = slides.length > 1 || rawType.includes('sidecar') || rawType.includes('carousel');
  const isVideo =
    !isCarousel &&
    (Boolean(videoUrl) || rawType.includes('video') || rawType.includes('reel') || rawType.includes('clips'));
  const isReel =
    defaultSource === 'reel' ||
    rawType.includes('reel') ||
    rawType.includes('clips') ||
    String(raw.productType || '').toLowerCase() === 'clips' ||
    String(raw.url || '').includes('/reel/');

  const type = isCarousel ? 'carousel' : isVideo ? 'video' : 'photo';
  const shortcode = String(raw.shortCode || raw.shortcode || raw.code || raw.id || `item_${Date.now()}`);
  const takenAt = asTimestampSeconds(raw.timestamp || raw.takenAt || raw.taken_at || raw.createdAt);

  const likesRaw = raw.likesCount ?? raw.like_count ?? raw.likes;
  const likes = likesRaw === null || likesRaw === -1 ? null : asNumber(likesRaw, 0);

  return {
    id: String(raw.id || shortcode),
    shortcode,
    url: String(
      raw.url ||
        (defaultSource === 'story' || defaultSource === 'highlight'
          ? `https://www.instagram.com/stories/${raw.ownerUsername || fallbackUsername || ''}/`
          : `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/`)
    ),
    type,
    source: isReel ? 'reel' : defaultSource,
    isReel,
    caption: String(raw.caption || raw.text || ''),
    likes,
    comments: asNumber(raw.commentsCount ?? raw.comment_count ?? raw.comments, 0),
    views: asNumber(raw.videoViewCount ?? raw.videoPlayCount ?? raw.playCount ?? raw.views, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl: displayUrl || slides[0]?.displayUrl || '',
    videoUrl: videoUrl ? String(videoUrl) : undefined,
    width: asNumber(raw.dimensionsWidth || raw.original_width || raw.width) || undefined,
    height: asNumber(raw.dimensionsHeight || raw.original_height || raw.height) || undefined,
    slides,
    highlightTitle: raw.highlightTitle ? String(raw.highlightTitle) : undefined,
    ownerUsername: String(raw.ownerUsername || raw.username || fallbackUsername || ''),
    platform: 'instagram',
  };
}

function normalizeProfile(raw: Record<string, any>, fallbackUsername: string): InstagramProfile {
  const username = String(raw.username || fallbackUsername || '').toLowerCase();
  return {
    username,
    fullName: String(raw.fullName || raw.full_name || username),
    biography: String(raw.biography || raw.bio || ''),
    followersCount: asNumber(raw.followersCount ?? raw.follower_count ?? raw.followers, 0),
    followingCount: asNumber(raw.followsCount ?? raw.followingCount ?? raw.following_count, 0),
    postsCount: asNumber(raw.postsCount ?? raw.mediaCount ?? raw.posts_count, 0),
    profilePicUrl: String(raw.profilePicUrl || raw.profile_pic_url || ''),
    profilePicUrlHd: String(raw.profilePicUrlHD || raw.profilePicUrl || raw.profile_pic_url_hd || ''),
    isVerified: Boolean(raw.verified ?? raw.isVerified ?? raw.is_verified),
    isPrivate: Boolean(raw.private ?? raw.isPrivate ?? raw.is_private),
    externalUrl: raw.externalUrl ? String(raw.externalUrl) : undefined,
    platform: 'instagram',
  };
}

export async function fetchProfileWithApify(
  username: string,
  options: { signal?: AbortSignal; onRunStart?: (info: RunStartInfo) => void } = {}
): Promise<{
  profile: InstagramProfile;
  initialPosts: InstagramMediaItem[];
}> {
  try {
    const items = await apifyPool.runActor<Record<string, any>>(
      'apify~instagram-profile-scraper',
      { usernames: [username], includeAboutSection: false },
      { timeoutSecs: 60, signal: options.signal, onRunStart: options.onRunStart }
    );

    if (items.length > 0) {
      const raw = items[0];
      if (raw.error) {
        throw new Error(String(raw.errorDescription || raw.error));
      }
      const profile = normalizeProfile(raw, username);
      const latestRaw: any[] = Array.isArray(raw.latestPosts) ? raw.latestPosts : [];
      const latestIgtv: any[] = Array.isArray(raw.latestIgtvVideos) ? raw.latestIgtvVideos : [];
      const combined = [...latestRaw, ...latestIgtv]
        .map((item) => normalizeMediaItem(item, 'post', profile.username))
        .filter((x): x is InstagramMediaItem => Boolean(x));

      return { profile, initialPosts: combined };
    }
  } catch (err) {
    if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.includes('APIFY_NOT_CONFIGURED')) throw err;
  }

  const details = await apifyPool.runActor<Record<string, any>>(
    'apify~instagram-scraper',
    {
      directUrls: [`https://www.instagram.com/${username}/`],
      resultsType: 'details',
      resultsLimit: 1,
    },
    { timeoutSecs: 60, signal: options.signal, onRunStart: options.onRunStart }
  );

  if (!details.length) {
    throw new Error(`Profile @${username} was not found or returned no public data.`);
  }

  const raw = details[0];
  const profile = normalizeProfile(raw, username);
  const latestRaw: any[] = Array.isArray(raw.latestPosts) ? raw.latestPosts : [];
  const initialPosts = latestRaw
    .map((item) => normalizeMediaItem(item, 'post', profile.username))
    .filter((x): x is InstagramMediaItem => Boolean(x));

  return { profile, initialPosts };
}

export async function fetchMediaByTab(
  username: string,
  tab: 'posts' | 'reels' | 'stories' | 'highlights',
  limit: number,
  onPartial?: (items: InstagramMediaItem[]) => void,
  options: { signal?: AbortSignal; onRunStart?: (info: RunStartInfo) => void } = {}
): Promise<FetchResult> {
  const safeLimit = Math.max(1, Math.min(limit || 50, 1000));
  const dynamicTimeoutSecs = safeLimit > 300 ? 600 : safeLimit > 120 ? 360 : 180;
  const dynamicMemoryMbytes = safeLimit > 200 ? 2048 : 1024;

  if (tab === 'reels') {
    try {
      const rawReels = await apifyPool.runActor<Record<string, any>>(
        'apify~instagram-reel-scraper',
        {
          username: [username],
          resultsLimit: safeLimit,
          includeDownloadedVideo: false,
        },
        {
          timeoutSecs: dynamicTimeoutSecs,
          memoryMbytes: dynamicMemoryMbytes,
          signal: options.signal,
          onRunStart: options.onRunStart,
          onItems: (partial) => {
            if (!onPartial) return;
            const mapped = partial
              .map((r) => normalizeMediaItem(r, 'reel', username))
              .filter((x): x is InstagramMediaItem => Boolean(x));
            if (mapped.length) onPartial(mapped);
          },
        }
      );
      const items = rawReels
        .map((r) => normalizeMediaItem(r, 'reel', username))
        .filter((x): x is InstagramMediaItem => Boolean(x));
      if (items.length > 0) {
        return {
          profile: null,
          items,
          source: 'reel',
          hasMore: items.length >= safeLimit,
          totalFetched: items.length,
        };
      }
    } catch (err) {
      if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.includes('APIFY_NOT_CONFIGURED')) throw err;
    }

    const fallbackReels = await apifyPool.runActor<Record<string, any>>(
      'apify~instagram-scraper',
      {
        directUrls: [`https://www.instagram.com/${username}/`],
        resultsType: 'reels',
        resultsLimit: safeLimit,
      },
      {
        timeoutSecs: dynamicTimeoutSecs,
        memoryMbytes: dynamicMemoryMbytes,
        signal: options.signal,
        onRunStart: options.onRunStart,
        onItems: (partial) => {
          if (!onPartial) return;
          const mapped = partial
            .map((r) => normalizeMediaItem(r, 'reel', username))
            .filter((x): x is InstagramMediaItem => Boolean(x));
          if (mapped.length) onPartial(mapped);
        },
      }
    );
    const items = fallbackReels
      .map((r) => normalizeMediaItem(r, 'reel', username))
      .filter((x): x is InstagramMediaItem => Boolean(x));
    return {
      profile: null,
      items,
      source: 'reel',
      hasMore: items.length >= safeLimit,
      totalFetched: items.length,
    };
  }

  if (tab === 'stories' || tab === 'highlights') {
    const actorsToTry: Array<{ id: string; input: Record<string, unknown> }> = [
      { id: 'datavoyantlab~instagram-story-downloader', input: { usernames: [username] } },
      {
        id: 'apify~instagram-scraper',
        input: {
          directUrls: [`https://www.instagram.com/${username}/`],
          resultsType: 'stories',
          resultsLimit: safeLimit,
        },
      },
      { id: 'louisdeconinck~instagram-stories-scraper', input: { usernames: [username] } },
    ];

    let lastErr: Error | null = null;
    for (const attempt of actorsToTry) {
      if (options.signal?.aborted) break;
      try {
        const rawStories = await apifyPool.runActor<Record<string, any>>(attempt.id, attempt.input, {
          timeoutSecs: 120,
          signal: options.signal,
          onRunStart: options.onRunStart,
          onItems: (partial) => {
            if (!onPartial) return;
            const mapped = partial
              .map((s) => normalizeMediaItem(s, tab === 'highlights' ? 'highlight' : 'story', username))
              .filter((x): x is InstagramMediaItem => Boolean(x));
            if (mapped.length) onPartial(mapped);
          },
        });
        const items = rawStories
          .map((s) => normalizeMediaItem(s, tab === 'highlights' ? 'highlight' : 'story', username))
          .filter((x): x is InstagramMediaItem => Boolean(x));

        const filtered =
          tab === 'highlights'
            ? items.filter((item) => Boolean(item.highlightTitle) || item.source === 'highlight')
            : items;

        if (filtered.length > 0 || rawStories.length > 0) {
          return {
            profile: null,
            items: filtered.length > 0 ? filtered : items,
            source: tab === 'highlights' ? 'highlight' : 'story',
            hasMore: false,
            totalFetched: filtered.length > 0 ? filtered.length : items.length,
          };
        }
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        lastErr = err instanceof Error ? err : new Error(String(err));
        if (lastErr.message.includes('APIFY_NOT_CONFIGURED')) throw lastErr;
      }
    }

    if (lastErr) throw lastErr;
    return {
      profile: null,
      items: [],
      source: tab === 'highlights' ? 'highlight' : 'story',
      hasMore: false,
      totalFetched: 0,
    };
  }

  const rawPosts = await apifyPool.runActor<Record<string, any>>(
    'apify~instagram-scraper',
    {
      directUrls: [`https://www.instagram.com/${username}/`],
      resultsType: 'posts',
      resultsLimit: safeLimit,
    },
    {
      timeoutSecs: dynamicTimeoutSecs,
      memoryMbytes: dynamicMemoryMbytes,
      signal: options.signal,
      onRunStart: options.onRunStart,
      onItems: (partial) => {
        if (!onPartial) return;
        const mapped = partial
          .map((p) => normalizeMediaItem(p, 'post', username))
          .filter((x): x is InstagramMediaItem => Boolean(x));
        if (mapped.length) onPartial(mapped);
      },
    }
  );

  const items = rawPosts
    .map((p) => normalizeMediaItem(p, 'post', username))
    .filter((x): x is InstagramMediaItem => Boolean(x));

  return {
    profile: null,
    items,
    source: 'post',
    hasMore: items.length >= safeLimit,
    totalFetched: items.length,
  };
}

function normalizeYtdlpInstagramItem(raw: Record<string, any>, fallbackUrl: string): InstagramMediaItem | null {
  const id = String(raw.id || raw.display_id || '');
  const webUrl = String(raw.webpage_url || raw.original_url || fallbackUrl || '');
  const formats: any[] = Array.isArray(raw.formats) ? raw.formats : [];
  const videoFmt = formats
    .filter((f) => typeof f?.url === 'string' && f.url.startsWith('http') && f.vcodec && f.vcodec !== 'none')
    .sort((a, b) => (b.height || 0) - (a.height || 0) || (b.tbr || 0) - (a.tbr || 0))[0];
  const videoUrl =
    videoFmt?.url ||
    (typeof raw.url === 'string' && raw.url.startsWith('http') && !raw.url.includes('instagram.com/') ? raw.url : undefined);
  const displayUrl = String(raw.thumbnail || '');
  if (!videoUrl && !displayUrl) return null;

  const shortcode = String(raw.display_id || id || webUrl.match(/\/(?:p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i)?.[1] || `ig_${Date.now()}`);
  const isReel = webUrl.includes('/reel/') || Boolean(videoUrl);
  const takenAt = asTimestampSeconds(raw.timestamp);
  const owner = String(raw.uploader_id || raw.channel || raw.uploader || 'instagram_user').replace(/^@/, '');

  return {
    id: id || shortcode,
    shortcode,
    url: webUrl || `https://www.instagram.com/${isReel ? 'reel' : 'p'}/${shortcode}/`,
    type: videoUrl ? 'video' : 'photo',
    source: isReel ? 'reel' : 'post',
    isReel,
    caption: String(raw.description || raw.title || ''),
    likes: typeof raw.like_count === 'number' ? raw.like_count : null,
    comments: asNumber(raw.comment_count, 0),
    views: asNumber(raw.view_count, 0) || undefined,
    timestamp: new Date(takenAt * 1000).toISOString(),
    takenAt,
    displayUrl,
    videoUrl,
    width: asNumber(raw.width, 0) || undefined,
    height: asNumber(raw.height, 0) || undefined,
    slides: [],
    ownerUsername: owner,
    platform: 'instagram',
  };
}

async function fetchSinglePostDirect(
  postUrl: string,
  signal?: AbortSignal
): Promise<{ profile: InstagramProfile; item: InstagramMediaItem } | null> {
  // 1. Try yt-dlp (fast & supports carousel/reels/posts especially with synced IG cookies)
  try {
    const raw = await runYtdlpJson<Record<string, any>>(postUrl, [], {
      platform: 'instagram',
      signal,
      timeoutMs: 25_000,
    });
    const entries: Record<string, any>[] = Array.isArray(raw.entries) ? raw.entries : [raw];
    const items = entries
      .map((e) => normalizeYtdlpInstagramItem(e, postUrl))
      .filter((x): x is InstagramMediaItem => Boolean(x));

    if (items.length > 0) {
      const first = items[0];
      const finalItem: InstagramMediaItem =
        items.length > 1
          ? {
              ...first,
              type: 'carousel',
              slides: items.map((it, idx) => ({
                id: `${first.shortcode}_slide_${idx}`,
                index: idx,
                isVideo: it.type === 'video' && Boolean(it.videoUrl),
                displayUrl: it.displayUrl,
                videoUrl: it.videoUrl,
                width: it.width,
                height: it.height,
              })),
            }
          : first;

      const ownerUsername = finalItem.ownerUsername || 'instagram_user';
      const profile: InstagramProfile = {
        username: ownerUsername,
        fullName: String(raw.uploader || raw.channel || ownerUsername),
        biography: '',
        followersCount: 0,
        followingCount: 0,
        postsCount: 1,
        profilePicUrl: '',
        profilePicUrlHd: '',
        isVerified: false,
        isPrivate: false,
        platform: 'instagram',
      };
      return { profile, item: finalItem };
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
  }

  // 2. Public Instagram embed HTML fallback (works for public posts/images without login)
  try {
    const cleanUrl = postUrl.split('?')[0].replace(/\/+$/, '');
    const embedUrl = `${cleanUrl}/embed/captioned/`;
    const res = await fetch(embedUrl, {
      headers: {
        'User-Agent':
          'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Safari/537.36',
      },
      signal,
    });
    if (res.ok) {
      const html = await res.text();
      const videoMatch = html.match(/"video_url":"(https:[^"]+)"/);
      const imgMatch =
        html.match(/class="EmbeddedMediaImage"[^>]*src="([^"]+)"/i) ||
        html.match(/"display_url":"(https:[^"]+)"/);
      const userMatch = html.match(/class="UsernameText"[^>]*>([^<]+)</i);

      const decodeEscaped = (s: string) => s.replace(/\\u0026/g, '&').replace(/\\\//g, '/').replace(/&amp;/g, '&');
      const videoUrl = videoMatch ? decodeEscaped(videoMatch[1]) : undefined;
      const displayUrl = imgMatch ? decodeEscaped(imgMatch[1]) : '';
      if (videoUrl || displayUrl) {
        const shortcode = cleanUrl.split('/').pop() || `ig_${Date.now()}`;
        const owner = userMatch ? userMatch[1].trim().replace(/^@/, '') : 'instagram_user';
        const isReel = cleanUrl.includes('/reel/') || Boolean(videoUrl);
        return {
          profile: {
            username: owner,
            fullName: owner,
            biography: '',
            followersCount: 0,
            followingCount: 0,
            postsCount: 1,
            profilePicUrl: '',
            profilePicUrlHd: '',
            isVerified: false,
            isPrivate: false,
            platform: 'instagram',
          },
          item: {
            id: shortcode,
            shortcode,
            url: `${cleanUrl}/`,
            type: videoUrl ? 'video' : 'photo',
            source: isReel ? 'reel' : 'post',
            isReel,
            caption: '',
            likes: null,
            comments: 0,
            timestamp: new Date().toISOString(),
            takenAt: Math.floor(Date.now() / 1000),
            displayUrl,
            videoUrl,
            slides: [],
            ownerUsername: owner,
            platform: 'instagram',
          },
        };
      }
    }
  } catch (err) {
    if (signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
    // ignore embed parse errors
  }

  return null;
}

export async function fetchSinglePostByUrl(
  postUrl: string,
  options: { signal?: AbortSignal; onRunStart?: (info: RunStartInfo) => void } = {}
): Promise<{
  profile: InstagramProfile;
  item: InstagramMediaItem;
}> {
  // Tier 1: Direct yt-dlp + embed extraction (~1-2s, zero Apify)
  const direct = await fetchSinglePostDirect(postUrl, options.signal);
  if (direct) {
    return direct;
  }

  if (!apifyPool.hasTokens()) {
    throw new Error(
      'Could not extract this Instagram post anonymously. Sync your Instagram session in the Companion Extension (or configure Apify tokens for anonymous fallback).'
    );
  }

  const rawPosts = await apifyPool.runActor<Record<string, any>>(
    'apify~instagram-scraper',
    {
      directUrls: [postUrl],
      resultsType: 'posts',
      resultsLimit: 1,
    },
    { timeoutSecs: 90, signal: options.signal, onRunStart: options.onRunStart }
  );

  if (!rawPosts.length) {
    throw new Error('Could not find that Instagram post or reel. Make sure the account is public.');
  }

  const raw = rawPosts[0];
  const ownerUsername = String(raw.ownerUsername || raw.username || 'instagram_user').toLowerCase();
  const item = normalizeMediaItem(raw, postUrl.includes('/reel/') ? 'reel' : 'post', ownerUsername);

  if (!item) {
    throw new Error('This post contains no downloadable media.');
  }

  const profile: InstagramProfile = {
    username: ownerUsername,
    fullName: String(raw.ownerFullName || raw.fullName || ownerUsername),
    biography: '',
    followersCount: 0,
    followingCount: 0,
    postsCount: 0,
    profilePicUrl: String(raw.ownerProfilePicUrl || ''),
    profilePicUrlHd: String(raw.ownerProfilePicUrl || ''),
    isVerified: Boolean(raw.ownerIsVerified),
    isPrivate: false,
    platform: 'instagram',
  };

  return { profile, item };
}

export async function resolveInstagramItemsMedia(
  items: InstagramMediaItem[],
  onProgress?: (resolved: number, total: number) => void,
  options: { signal?: AbortSignal; onRunStart?: (info: RunStartInfo) => void } = {}
): Promise<Map<string, InstagramMediaItem>> {
  const results = new Map<string, InstagramMediaItem>();
  const targets = items.filter(
    (it) =>
      (it.platform === 'instagram' || !it.platform) &&
      !it.videoUrl &&
      it.slides.length === 0 &&
      /(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(?:p|reel|reels|tv)\//i.test(it.url)
  );
  if (targets.length === 0) return results;

  let completed = 0;
  let cursor = 0;
  const concurrency = Math.min(3, targets.length);

  const worker = async () => {
    while (cursor < targets.length && !options.signal?.aborted) {
      const idx = cursor++;
      const item = targets[idx];
      try {
        const res = await fetchSinglePostByUrl(item.url, options);
        results.set(item.id, {
          ...item,
          ...res.item,
          id: item.id,
          shortcode: item.shortcode || res.item.shortcode,
          displayUrl: res.item.displayUrl || item.displayUrl,
          caption: res.item.caption || item.caption,
          ownerUsername: res.item.ownerUsername || item.ownerUsername,
        });
      } catch (err) {
        if (options.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) throw err;
        // Leave unresolved so caller falls back gracefully to thumbnail/failure log
      } finally {
        completed += 1;
        onProgress?.(completed, targets.length);
      }
    }
  };

  await Promise.all(Array.from({ length: concurrency }, () => worker()));
  return results;
}

interface InternalInspectControl {
  job: InspectJobStatus;
  controller: AbortController;
  runs: RunStartInfo[];
  listeners: Set<(job: InspectJobStatus) => void>;
}

const inspectRegistry = new Map<string, InternalInspectControl>();

setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, entry] of inspectRegistry.entries()) {
    if (entry.job.createdAt < cutoff) inspectRegistry.delete(id);
  }
}, 10 * 60 * 1000).unref();

function emitInspectUpdate(entry: InternalInspectControl) {
  for (const listener of entry.listeners) {
    try {
      listener(entry.job);
    } catch {
      // ignore subscriber errors
    }
  }
}

function mergeUniqueMedia(existing: InstagramMediaItem[], incoming: InstagramMediaItem[]): InstagramMediaItem[] {
  const map = new Map<string, InstagramMediaItem>();
  for (const item of incoming) map.set(item.shortcode || item.id, item);
  for (const item of existing) {
    const key = item.shortcode || item.id;
    if (!map.has(key)) map.set(key, item);
  }
  return Array.from(map.values()).sort((a, b) => b.takenAt - a.takenAt);
}

export function startInspectJob(
  query: string,
  tab: InspectTab = 'posts',
  limit = 50,
  existingProfile: InstagramProfile | null = null,
  requestedPlatform?: PlatformType,
  options: { prefetchMedia?: boolean; includeSubtitles?: boolean } = {}
): InspectJobStatus {
  const detectedPlatform: PlatformType = isTikTokInput(query)
    ? 'tiktok'
    : isYouTubeInput(query)
      ? 'youtube'
      : requestedPlatform === 'tiktok'
        ? 'tiktok'
        : requestedPlatform === 'youtube'
          ? 'youtube'
          : 'instagram';

  const controller = new AbortController();
  const runs: RunStartInfo[] = [];
  const listeners = new Set<(job: InspectJobStatus) => void>();
  const onRunStart = (info: RunStartInfo) => {
    runs.push(info);
    if (controller.signal.aborted) {
      void apifyPool.abortRun(info.runId, info.token);
    }
  };

  if (detectedPlatform === 'tiktok') {
    const ttParsed = parseTikTokInput(query);
    const ttTab: 'tiktoks' | 'reposts' = tab === 'reposts' ? 'reposts' : 'tiktoks';
    const desiredLimit = Math.max(1, Math.min(Number(limit) || 30, 500));

    const jobId = crypto.randomUUID();
    const job: InspectJobStatus = {
      jobId,
      status: 'running',
      platform: 'tiktok',
      kind: ttParsed.kind === 'post' ? 'post' : 'profile',
      tab: ttTab,
      stageLabel:
        ttParsed.kind === 'post'
          ? 'Extracting watermark-free TikTok…'
          : ttParsed.kind === 'hashtag'
            ? `Fetching TikTok #${ttParsed.hashtag} metadata…`
            : ttParsed.kind === 'search'
              ? 'Searching TikTok metadata…'
              : `Loading TikTok ${ttTab} metadata for @${ttParsed.username}…`,
      percent: 12,
      profile: existingProfile,
      items: [],
      hasMore: false,
      createdAt: Date.now(),
    };

    const entry: InternalInspectControl = { job, controller, runs, listeners };
    inspectRegistry.set(jobId, entry);

    void (async () => {
      try {
        const result = await scrapeTikTokTarget(
          ttParsed,
          ttTab,
          desiredLimit,
          (partialProf, partialItems) => {
            if (controller.signal.aborted) return;
            if (partialProf && !job.profile) job.profile = partialProf;
            job.items = partialItems.slice(0, desiredLimit);
            job.percent = Math.min(92, 20 + Math.round((job.items.length / desiredLimit) * 72));
            job.stageLabel = `Loaded ${job.items.length} TikTok ${ttTab}…`;
            emitInspectUpdate(entry);
          },
          {
            prefetchMedia: options.prefetchMedia,
            includeSubtitles: options.includeSubtitles,
            signal: controller.signal,
            onRunStart,
          }
        );

        if (controller.signal.aborted || job.status === 'cancelled') return;
        if (result.profile) job.profile = result.profile;
        job.items = result.items.slice(0, desiredLimit);
        job.hasMore = result.hasMore;
        job.percent = 100;
        job.stageLabel = `Loaded ${job.items.length} TikTok ${ttTab}`;
        job.status = 'done';
        emitInspectUpdate(entry);
      } catch (err) {
        if (controller.signal.aborted || job.status === 'cancelled' || (err instanceof Error && err.name === 'AbortError')) {
          if (job.status !== 'cancelled') {
            job.status = 'cancelled';
            job.stageLabel = 'Fetch cancelled';
            emitInspectUpdate(entry);
          }
          return;
        }
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Failed to load TikTok target.';
        emitInspectUpdate(entry);
      }
    })();

    return job;
  }

  if (detectedPlatform === 'youtube') {
    const ytParsed = parseYouTubeInput(query);
    const ytTab: 'videos' | 'shorts' | 'playlists' =
      ytParsed.kind === 'short' || tab === 'shorts'
        ? 'shorts'
        : ytParsed.kind === 'playlist' || tab === 'playlists'
          ? 'playlists'
          : 'videos';
    const desiredLimit = Math.max(1, Math.min(Number(limit) || 50, 2500));

    const jobId = crypto.randomUUID();
    const job: InspectJobStatus = {
      jobId,
      status: 'running',
      platform: 'youtube',
      kind:
        ytParsed.kind === 'video' || ytParsed.kind === 'short'
          ? 'video'
          : ytParsed.kind === 'playlist'
            ? 'playlist'
            : 'channel',
      tab: ytTab,
      stageLabel:
        ytParsed.kind === 'video' || ytParsed.kind === 'short'
          ? 'Fetching YouTube video details…'
          : ytParsed.kind === 'playlist'
            ? 'Loading YouTube playlist…'
            : `Loading YouTube ${ytTab}…`,
      percent: 12,
      profile: existingProfile,
      items: [],
      hasMore: false,
      createdAt: Date.now(),
    };

    const entry: InternalInspectControl = { job, controller, runs, listeners };
    inspectRegistry.set(jobId, entry);

    void (async () => {
      try {
        const result = await scrapeYouTubeTarget(
          ytParsed,
          ytTab,
          desiredLimit,
          (partialProf, partialItems) => {
            if (controller.signal.aborted) return;
            if (partialProf && !job.profile) job.profile = partialProf;
            job.items = partialItems.slice(0, desiredLimit);
            job.percent = Math.min(92, 20 + Math.round((job.items.length / desiredLimit) * 72));
            job.stageLabel = `Loaded ${job.items.length} YouTube ${ytTab}…`;
            emitInspectUpdate(entry);
          },
          {
            includeSubtitles: options.includeSubtitles,
            signal: controller.signal,
            onRunStart,
          }
        );

        if (controller.signal.aborted || job.status === 'cancelled') return;
        if (result.profile) job.profile = result.profile;
        job.items = result.items.slice(0, desiredLimit);
        job.hasMore = result.hasMore;
        job.percent = 100;
        job.stageLabel = `Loaded ${job.items.length} YouTube ${ytTab}`;
        job.status = 'done';
        emitInspectUpdate(entry);
      } catch (err) {
        if (controller.signal.aborted || job.status === 'cancelled' || (err instanceof Error && err.name === 'AbortError')) {
          if (job.status !== 'cancelled') {
            job.status = 'cancelled';
            job.stageLabel = 'Fetch cancelled';
            emitInspectUpdate(entry);
          }
          return;
        }
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Failed to load YouTube target.';
        emitInspectUpdate(entry);
      }
    })();

    return job;
  }

  const parsed = parseInstagramInput(query);
  const effectiveTab: 'posts' | 'reels' | 'stories' | 'highlights' =
    parsed.kind === 'story'
      ? 'stories'
      : tab === 'reels' || tab === 'stories' || tab === 'highlights'
        ? tab
        : 'posts';
  const desiredLimit = Math.max(1, Math.min(Number(limit) || 50, 1000));

  const jobId = crypto.randomUUID();
  const job: InspectJobStatus = {
    jobId,
    status: 'running',
    platform: 'instagram',
    kind: parsed.kind === 'post' ? 'post' : 'profile',
    tab: effectiveTab,
    stageLabel:
      parsed.kind === 'post'
        ? 'Fetching post details…'
        : existingProfile
          ? `Fetching ${effectiveTab} for @${parsed.username}…`
          : `Loading @${parsed.username} profile…`,
    percent: existingProfile ? 30 : 12,
    profile: existingProfile,
    items: [],
    hasMore: false,
    createdAt: Date.now(),
  };

  const entry: InternalInspectControl = { job, controller, runs, listeners };
  inspectRegistry.set(jobId, entry);

  void (async () => {
    try {
      if (parsed.kind === 'post') {
        const { profile, item } = await fetchSinglePostByUrl(parsed.url, {
          signal: controller.signal,
          onRunStart,
        });
        if (controller.signal.aborted) return;
        job.profile = profile;
        job.items = [item];
        job.hasMore = false;
        job.percent = 100;
        job.stageLabel = 'Post ready';
        job.status = 'done';
        emitInspectUpdate(entry);
        return;
      }

      const username = parsed.username!;
      let profile = existingProfile;
      let initialPosts: InstagramMediaItem[] = [];

       if (!apifyPool.hasTokens()) {
         throw new Error(
           `Instagram @${username} (${effectiveTab}) requires an Apify API token. Configure your Apify token in Settings.`
         );
       }

      if (!profile) {
        const profResult = await fetchProfileWithApify(username, {
          signal: controller.signal,
          onRunStart,
        });
        if (controller.signal.aborted) return;
        profile = profResult.profile;
        initialPosts = profResult.initialPosts;
        job.profile = profile;
        emitInspectUpdate(entry);
      }

      if (profile.isPrivate) {
        job.status = 'error';
        job.error = `@${username} is a private Instagram account — only public profiles can be downloaded.`;
        emitInspectUpdate(entry);
        return;
      }

      if (effectiveTab === 'posts' && initialPosts.length > 0) {
        job.items = initialPosts.slice(0, desiredLimit);
        emitInspectUpdate(entry);
      }

      if (
        !existingProfile &&
        effectiveTab === 'posts' &&
        (initialPosts.length >= desiredLimit || (profile.postsCount > 0 && initialPosts.length >= profile.postsCount))
      ) {
        job.hasMore = profile.postsCount > job.items.length;
        job.percent = 100;
        job.stageLabel = `Loaded ${job.items.length} posts`;
        job.status = 'done';
        emitInspectUpdate(entry);
        return;
      }

      job.percent = 35;
      job.stageLabel =
        job.items.length > 0
          ? `Profile ready (${job.items.length} posts shown) — streaming up to ${desiredLimit} ${effectiveTab}…`
          : `Streaming ${effectiveTab} for @${username}…`;
      emitInspectUpdate(entry);

      const mediaRes = await fetchMediaByTab(
        username,
        effectiveTab,
        desiredLimit,
        (partial) => {
          if (controller.signal.aborted) return;
          if (effectiveTab === 'posts') {
            job.items = mergeUniqueMedia(job.items, partial).slice(0, desiredLimit);
          } else {
            job.items = partial.slice(0, desiredLimit);
          }
          const pct = Math.min(92, 35 + Math.round((job.items.length / desiredLimit) * 57));
          job.percent = pct;
          job.stageLabel = `Loaded ${job.items.length} ${effectiveTab}…`;
          emitInspectUpdate(entry);
        },
        { signal: controller.signal, onRunStart }
      );

      if (controller.signal.aborted || job.status === 'cancelled') return;

      if (effectiveTab === 'posts') {
        job.items = mergeUniqueMedia(initialPosts, mediaRes.items).slice(0, desiredLimit);
      } else {
        job.items = mediaRes.items;
      }

      job.hasMore =
        effectiveTab === 'posts'
          ? profile.postsCount > job.items.length || mediaRes.hasMore
          : mediaRes.hasMore;
      job.percent = 100;
      job.stageLabel = `Loaded ${job.items.length} ${effectiveTab}`;
      job.status = 'done';
      emitInspectUpdate(entry);
    } catch (err) {
      if (controller.signal.aborted || job.status === 'cancelled' || (err instanceof Error && err.name === 'AbortError')) {
        if (job.status !== 'cancelled') {
          job.status = 'cancelled';
          job.stageLabel = 'Fetch cancelled';
          emitInspectUpdate(entry);
        }
        return;
      }
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Failed to inspect Instagram target.';
      emitInspectUpdate(entry);
    }
  })();

  return job;
}

export function createInspectJobFromExtension(payload: {
  platform: PlatformType;
  query: string;
  tab?: InspectTab;
  profile?: InstagramProfile | null;
  items: InstagramMediaItem[];
}): InspectJobStatus {
  const jobId = crypto.randomUUID();
  const platform: PlatformType =
    payload.platform === 'youtube' || payload.platform === 'tiktok' ? payload.platform : 'instagram';
  const defaultTab: InspectTab =
    payload.tab || (platform === 'youtube' ? 'videos' : platform === 'tiktok' ? 'tiktoks' : 'posts');

  const safeItems = (Array.isArray(payload.items) ? payload.items : [])
    .filter((it) => it && typeof it.url === 'string' && it.url.startsWith('http'))
    .slice(0, 500)
    .map((it, idx) => ({
      ...it,
      id: String(it.id || it.shortcode || `ext_${idx}_${Date.now()}`),
      shortcode: String(it.shortcode || it.id || `ext_${idx}`).slice(0, 40),
      platform,
      slides: Array.isArray(it.slides) ? it.slides : [],
      likes: typeof it.likes === 'number' ? it.likes : null,
      comments: typeof it.comments === 'number' ? it.comments : 0,
      takenAt: typeof it.takenAt === 'number' ? it.takenAt : Math.floor(Date.now() / 1000),
      timestamp: it.timestamp || new Date().toISOString(),
      caption: String(it.caption || it.title || ''),
      displayUrl: String(it.displayUrl || ''),
    }));

  const job: InspectJobStatus = {
    jobId,
    status: 'done',
    platform,
    kind: safeItems.length === 1 ? (platform === 'youtube' ? 'video' : 'post') : 'profile',
    tab: defaultTab,
    stageLabel: `Captured ${safeItems.length} ${platform} items from browser tab`,
    percent: 100,
    profile: payload.profile || null,
    items: safeItems,
    hasMore: false,
    createdAt: Date.now(),
  };

  inspectRegistry.set(jobId, {
    job,
    controller: new AbortController(),
    runs: [],
    listeners: new Set(),
  });
  return job;
}

export function getInspectJob(jobId: string): InspectJobStatus | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  return inspectRegistry.get(jobId)?.job || null;
}

export async function abortInspectJob(jobId: string): Promise<InspectJobStatus | null> {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  const entry = inspectRegistry.get(jobId);
  if (!entry) return null;

  entry.controller.abort();
  if (entry.job.status === 'running') {
    entry.job.status = 'cancelled';
    entry.job.stageLabel = 'Cancelled by user';
    emitInspectUpdate(entry);
  }
  await Promise.all(entry.runs.map((r) => apifyPool.abortRun(r.runId, r.token)));
  return entry.job;
}

export function subscribeInspectJob(jobId: string, listener: (job: InspectJobStatus) => void): () => void {
  const entry = inspectRegistry.get(jobId);
  if (!entry) return () => {};
  entry.listeners.add(listener);
  return () => {
    entry.listeners.delete(listener);
  };
}

export function isAllowedInstagramMediaUrl(rawUrl: string): URL {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl);
  } catch {
    throw new Error('Invalid media URL');
  }

  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Unsupported URL protocol');
  }

  const host = parsed.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '::1' ||
    /^127\./.test(host) ||
    /^10\./.test(host) ||
    /^192\.168\./.test(host) ||
    /^169\.254\./.test(host) ||
    /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
    /^fc|^fd|^fe80/i.test(host)
  ) {
    throw new Error('Blocked internal host');
  }

  const allowedSuffixes = [
    '.cdninstagram.com',
    '.fbcdn.net',
    '.instagram.com',
    '.apify.com',
    '.apifyusercontent.com',
    '.ytimg.com',
    '.ggpht.com',
    '.googleusercontent.com',
    '.googlevideo.com',
    '.youtube.com',
    '.r2.cloudflarestorage.com',
    '.cloudflarestorage.com',
    '.tiktokcdn.com',
    '.tiktokcdn-us.com',
    '.tiktokcdn-eu.com',
    '.tiktokv.com',
    '.tiktok.com',
    '.tikwm.com',
    '.byteoversea.com',
    '.ibytedtos.com',
    '.ibyteimg.com',
    '.muscdn.com',
    '.musical.ly',
  ];

  const isAllowed = allowedSuffixes.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
  if (!isAllowed) {
    throw new Error('Host not in allowed media CDN allowlist');
  }

  return parsed;
}
