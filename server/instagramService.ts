import crypto from 'node:crypto';
import { apifyPool } from './apifyPool';
import { isYouTubeInput, parseYouTubeInput, scrapeYouTubeTarget } from './youtubeService';
import { isTikTokInput, parseTikTokInput, scrapeTikTokTarget } from './tiktokService';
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

  // Profile _u link: instagram.com/_u/username
  const underscoreProfileMatch = cleaned.match(/(?:instagram\.com|instagr\.am)\/_u\/([A-Za-z0-9._]{1,30})/i);
  if (underscoreProfileMatch) {
    const handle = underscoreProfileMatch[1].toLowerCase();
    return {
      kind: 'profile',
      username: handle,
      url: `https://www.instagram.com/${handle}/`,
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
      { timeoutSecs: 60 }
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
    { timeoutSecs: 60 }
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
  onPartial?: (items: InstagramMediaItem[]) => void
): Promise<FetchResult> {
  const safeLimit = Math.max(1, Math.min(limit || 50, 1000));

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
          timeoutSecs: 150,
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
        timeoutSecs: 150,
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
      try {
        const rawStories = await apifyPool.runActor<Record<string, any>>(attempt.id, attempt.input, {
          timeoutSecs: 120,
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
    {
      timeoutSecs: 180,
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

// Async Streaming Inspection Job Registry
const inspectJobs = new Map<string, InspectJobStatus>();

setInterval(() => {
  const cutoff = Date.now() - 30 * 60 * 1000;
  for (const [id, job] of inspectJobs.entries()) {
    if (job.createdAt < cutoff) inspectJobs.delete(id);
  }
}, 10 * 60 * 1000).unref();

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
  requestedPlatform?: PlatformType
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
            ? `Searching TikTok #${ttParsed.hashtag}…`
            : ttParsed.kind === 'search'
              ? 'Searching TikTok videos…'
              : `Loading TikTok ${ttTab} for @${ttParsed.username}…`,
      percent: 12,
      profile: existingProfile,
      items: [],
      hasMore: false,
      createdAt: Date.now(),
    };

    inspectJobs.set(jobId, job);

    void (async () => {
      try {
        const result = await scrapeTikTokTarget(ttParsed, ttTab, desiredLimit, (partialProf, partialItems) => {
          if (partialProf && !job.profile) job.profile = partialProf;
          job.items = partialItems.slice(0, desiredLimit);
          job.percent = Math.min(92, 20 + Math.round((job.items.length / desiredLimit) * 72));
          job.stageLabel = `Loaded ${job.items.length} TikTok ${ttTab}…`;
        });

        if (result.profile) job.profile = result.profile;
        job.items = result.items.slice(0, desiredLimit);
        job.hasMore = result.hasMore;
        job.percent = 100;
        job.stageLabel = `Loaded ${job.items.length} TikTok ${ttTab}`;
        job.status = 'done';
      } catch (err) {
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Failed to load TikTok target.';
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
    const desiredLimit = Math.max(1, Math.min(Number(limit) || 50, 500));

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

    inspectJobs.set(jobId, job);

    void (async () => {
      try {
        const result = await scrapeYouTubeTarget(ytParsed, ytTab, desiredLimit, (partialProf, partialItems) => {
          if (partialProf && !job.profile) job.profile = partialProf;
          job.items = partialItems.slice(0, desiredLimit);
          job.percent = Math.min(92, 20 + Math.round((job.items.length / desiredLimit) * 72));
          job.stageLabel = `Loaded ${job.items.length} YouTube ${ytTab}…`;
        });

        if (result.profile) job.profile = result.profile;
        job.items = result.items.slice(0, desiredLimit);
        job.hasMore = result.hasMore;
        job.percent = 100;
        job.stageLabel = `Loaded ${job.items.length} YouTube ${ytTab}`;
        job.status = 'done';
      } catch (err) {
        job.status = 'error';
        job.error = err instanceof Error ? err.message : 'Failed to load YouTube target.';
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

  inspectJobs.set(jobId, job);

  void (async () => {
    try {
      if (parsed.kind === 'post') {
        const { profile, item } = await fetchSinglePostByUrl(parsed.url);
        job.profile = profile;
        job.items = [item];
        job.hasMore = false;
        job.percent = 100;
        job.stageLabel = 'Post ready';
        job.status = 'done';
        return;
      }

      const username = parsed.username!;
      let profile = existingProfile;
      let initialPosts: InstagramMediaItem[] = [];

      if (!profile) {
        const profResult = await fetchProfileWithApify(username);
        profile = profResult.profile;
        initialPosts = profResult.initialPosts;
        job.profile = profile;
      }

      if (profile.isPrivate) {
        job.status = 'error';
        job.error = `@${username} is a private Instagram account — only public profiles can be downloaded.`;
        return;
      }

      if (effectiveTab === 'posts' && initialPosts.length > 0) {
        job.items = initialPosts.slice(0, desiredLimit);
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
        return;
      }

      job.percent = 35;
      job.stageLabel =
        job.items.length > 0
          ? `Profile ready (${job.items.length} posts shown) — streaming up to ${desiredLimit} ${effectiveTab}…`
          : `Streaming ${effectiveTab} for @${username}…`;

      const mediaRes = await fetchMediaByTab(username, effectiveTab, desiredLimit, (partial) => {
        if (effectiveTab === 'posts') {
          job.items = mergeUniqueMedia(job.items, partial).slice(0, desiredLimit);
        } else {
          job.items = partial.slice(0, desiredLimit);
        }
        const pct = Math.min(92, 35 + Math.round((job.items.length / desiredLimit) * 57));
        job.percent = pct;
        job.stageLabel = `Loaded ${job.items.length} ${effectiveTab}…`;
      });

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
    } catch (err) {
      job.status = 'error';
      job.error = err instanceof Error ? err.message : 'Failed to inspect Instagram target.';
    }
  })();

  return job;
}

export function getInspectJob(jobId: string): InspectJobStatus | null {
  if (!/^[a-f0-9-]+$/i.test(jobId)) return null;
  return inspectJobs.get(jobId) || null;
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
