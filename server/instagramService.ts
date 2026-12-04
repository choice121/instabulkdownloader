import { apifyPool } from './apifyPool';
import type { ContentSource, FetchResult, InstagramMediaItem, InstagramProfile, MediaSlide } from '../src/types/instagram';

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

  // Direct post/reel/igtv URL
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

  // Stories URL: instagram.com/stories/username/...
  const storyMatch = cleaned.match(/instagram\.com\/stories\/([A-Za-z0-9._]{1,30})/i);
  if (storyMatch && storyMatch[1].toLowerCase() !== 'highlights') {
    const username = storyMatch[1].toLowerCase();
    return {
      kind: 'story',
      username,
      url: `https://www.instagram.com/${username}/`,
    };
  }

  // Profile URL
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

  // Plain @username or username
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
      raw.image_versions2?.candidates?.[0]?.url ||
      raw.thumbnail_src ||
      ''
  );

  const videoUrl = raw.videoUrl || raw.video_versions?.[0]?.url || undefined;
  const rawType = String(raw.type || raw.mediaType || raw.productType || '').toLowerCase();

  const slides: MediaSlide[] = [];
  if (childPosts.length > 0) {
    childPosts.forEach((child, index) => {
      const childVideo = child.videoUrl || child.video_versions?.[0]?.url || undefined;
      const childDisplay = String(
        child.displayUrl ||
          child.thumbnailUrl ||
          child.imageUrl ||
          child.image_versions2?.candidates?.[0]?.url ||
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
  };
}

export async function fetchProfileWithApify(username: string): Promise<{
  profile: InstagramProfile;
  initialPosts: InstagramMediaItem[];
}> {
  try {
    const items = await apifyPool.runActor<Record<string, any>>(
      'apify~instagram-profile-scraper',
      { usernames: [username], includeAboutSection: false },
      { timeoutSecs: 90 }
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
    // If profile scraper fails for a non-quota reason or returns empty, fallback to instagram-scraper details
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
    { timeoutSecs: 90 }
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
  limit: number
): Promise<FetchResult> {
  const safeLimit = Math.max(1, Math.min(limit || 100, 1000));

  if (tab === 'reels') {
    try {
      const rawReels = await apifyPool.runActor<Record<string, any>>(
        'apify~instagram-reel-scraper',
        {
          username: [username],
          resultsLimit: safeLimit,
          includeDownloadedVideo: false,
        },
        { timeoutSecs: 150 }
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
      { timeoutSecs: 150 }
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
      try {
        const rawStories = await apifyPool.runActor<Record<string, any>>(attempt.id, attempt.input, {
          timeoutSecs: 120,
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

  // Default: posts (photos, videos, carousels, and embedded reels)
  const rawPosts = await apifyPool.runActor<Record<string, any>>(
    'apify~instagram-scraper',
    {
      directUrls: [`https://www.instagram.com/${username}/`],
      resultsType: 'posts',
      resultsLimit: safeLimit,
    },
    { timeoutSecs: 180 }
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

export async function fetchSinglePostByUrl(postUrl: string): Promise<{
  profile: InstagramProfile;
  item: InstagramMediaItem;
}> {
  const rawPosts = await apifyPool.runActor<Record<string, any>>(
    'apify~instagram-scraper',
    {
      directUrls: [postUrl],
      resultsType: 'posts',
      resultsLimit: 1,
    },
    { timeoutSecs: 90 }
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
  };

  return { profile, item };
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
  // Block loopback, private IPv4/IPv6, link-local metadata endpoints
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
  ];

  const isAllowed = allowedSuffixes.some((suffix) => host === suffix.slice(1) || host.endsWith(suffix));
  if (!isAllowed) {
    throw new Error('Host not in Instagram/CDN allowlist');
  }

  return parsed;
}
