export type PlatformType = 'instagram' | 'youtube' | 'tiktok';
export type MediaType = 'photo' | 'video' | 'carousel' | 'short' | 'audio';
export type ContentSource =
  | 'post'
  | 'reel'
  | 'story'
  | 'highlight'
  | 'video'
  | 'short'
  | 'playlist'
  | 'tiktok'
  | 'slideshow'
  | 'repost';

export type YouTubeQuality = '2160p' | '1440p' | '1080p' | '720p' | '480p' | '360p';
export type YouTubeFormat = 'mp4' | 'mp3' | 'm4a' | 'webm';

export interface MediaSlide {
  id: string;
  index: number;
  isVideo: boolean;
  displayUrl: string;
  videoUrl?: string;
  width?: number;
  height?: number;
}

export interface InstagramMediaItem {
  id: string;
  shortcode: string;
  url: string;
  type: MediaType;
  source: ContentSource;
  isReel: boolean;
  caption: string;
  likes: number | null;
  comments: number;
  views?: number;
  timestamp: string;
  takenAt: number;
  displayUrl: string;
  videoUrl?: string;
  width?: number;
  height?: number;
  slides: MediaSlide[];
  highlightTitle?: string;
  ownerUsername?: string;
  // YouTube-specific metadata
  platform?: PlatformType;
  title?: string;
  duration?: string;
  channelName?: string;
  channelUrl?: string;
  subtitlesText?: string;
  downloadUrl?: string;
  // TikTok-specific metadata
  musicTitle?: string;
  musicAuthor?: string;
  audioUrl?: string;
  sharesCount?: number;
  savesCount?: number;
  isWatermarkFree?: boolean;
}

export interface InstagramProfile {
  username: string;
  fullName: string;
  biography: string;
  followersCount: number;
  followingCount: number;
  postsCount: number;
  profilePicUrl: string;
  profilePicUrlHd: string;
  isVerified: boolean;
  isPrivate: boolean;
  externalUrl?: string;
  platform?: PlatformType;
  subscribersCount?: number;
  channelUrl?: string;
}

export interface FetchResult {
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  source: ContentSource | 'all';
  hasMore: boolean;
  totalFetched: number;
}

export type ExportDestination = 'zip' | 'folder' | 'metadata';

export type MasteringProfile = 'passthrough' | 'sanitize' | 'remaster' | 'remix' | 'property-tour';
export type MasteringAspectRatio = 'original' | '9:16' | '16:9' | '1:1' | '4:5';
export type MasteringFramingMode = 'crop' | 'blur-pad';
export type MasteringColorGrade = 'none' | 'vivid' | 'warm' | 'cool' | 'noir';
export type MasteringAudioMode = 'original' | 'mute' | 'tempo-up' | 'tempo-down';
export type CtaPosition = 'auto' | 'top-safe' | 'lower-safe';
export type CtaStyle = 'auto' | 'frosted-dark' | 'crisp-light' | 'midnight-accent' | 'shadow-clean';

export interface MasteringOptions {
  profile: MasteringProfile;
  aspectRatio: MasteringAspectRatio;
  framingMode: MasteringFramingMode;
  colorGrade: MasteringColorGrade;
  normalizeLoudness: boolean;
  stabilize: boolean;
  trimEdgesSec: number;
  audioMode: MasteringAudioMode;
  burnSubtitles: boolean;
  overlayText: string;
  crf: number;
  brandWatermarkEnabled?: boolean;
  brandWatermarkText?: string;
  brandWatermarkOpacity?: number;
  ctaEnabled?: boolean;
  ctaLine1?: string;
  ctaLine2?: string;
  ctaPosition?: CtaPosition;
  ctaStyle?: CtaStyle;
  ctaDelaySec?: number;
  autoVaryPerVideo?: boolean;
}

export interface DownloadOptions {
  platform?: PlatformType;
  destination?: ExportDestination;
  quality: 'original' | 'hd';
  organizeFolders: boolean;
  pathTemplate?: string;
  slideSelections?: Record<string, number[]>;
  includeCaptions: boolean;
  includeMetadata: boolean;
  includeCsv: boolean;
  metadataOnly: boolean;
  zipName: string;
  ytQuality?: YouTubeQuality;
  ytFormat?: YouTubeFormat;
  includeThumbnails?: boolean;
  includeSubtitles?: boolean;
  tiktokAudioOnly?: boolean;
  includeSounds?: boolean;
  mastering?: MasteringOptions;
}

export interface FailedFileEntry {
  itemId: string;
  label: string;
  url: string;
  reason: string;
  archivePath: string;
}

export interface DownloadJobStatus {
  jobId: string;
  status: 'queued' | 'processing' | 'ready' | 'error' | 'cancelled';
  destination?: ExportDestination;
  totalItems: number;
  processedItems: number;
  totalFiles: number;
  processedFiles: number;
  failedFiles: number;
  failures?: FailedFileEntry[];
  bytesDownloaded: number;
  speedBps: number;
  percent: number;
  currentLabel: string;
  fileName: string;
  isMetadataOnly?: boolean;
  downloadUrl?: string;
  error?: string;
  createdAt: number;
}

export type ThemeId = 'indigo' | 'sunset' | 'ocean' | 'emerald' | 'violet' | 'amber';
export type ColorMode = 'light' | 'dark';

export type InspectTab =
  | 'posts'
  | 'reels'
  | 'stories'
  | 'highlights'
  | 'videos'
  | 'shorts'
  | 'playlists'
  | 'tiktoks'
  | 'reposts';

export interface InspectJobStatus {
  jobId: string;
  status: 'running' | 'done' | 'error' | 'cancelled';
  platform: PlatformType;
  kind: 'profile' | 'post' | 'channel' | 'video' | 'playlist';
  tab: InspectTab;
  stageLabel: string;
  percent: number;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  error?: string;
  createdAt: number;
}

export type StudioView = 'studio' | 'queue' | 'history' | 'settings';
export type DisplayMode = 'grid' | 'table';
export type SortField = 'newest' | 'oldest' | 'views' | 'likes' | 'comments';
export type DateRangePreset = 'all' | '7d' | '30d' | '90d' | 'custom';

export interface FilterState {
  search: string;
  typeFilter: 'all' | 'photo' | 'video' | 'carousel' | 'short';
  sortBy: SortField;
  dateRange: DateRangePreset;
  customFrom: string;
  customTo: string;
  minViews: number;
  minLikes: number;
  hideDownloaded: boolean;
}

export interface StudioSettings {
  prefetchMedia: boolean;
  includeSubtitlesOnBrowse: boolean;
  defaultDestination: ExportDestination;
  pathTemplate: string;
  organizeFolders: boolean;
  ytFormat: YouTubeFormat;
  ytQuality: YouTubeQuality;
  tiktokAudioOnly: boolean;
  includeSounds: boolean;
  includeThumbnails: boolean;
  includeSubtitles: boolean;
  includeCaptions: boolean;
  includeMetadata: boolean;
  includeCsv: boolean;
  skipDuplicates: boolean;
  concurrency: number;
  mastering: MasteringOptions;
}

export interface HistoryEntry {
  id: string;
  query: string;
  platform: PlatformType;
  tab: InspectTab;
  username?: string;
  fullName?: string;
  avatarUrl?: string;
  itemCount: number;
  lastFetchedAt: number;
}

export interface RecentPastedLink {
  url: string;
  platform: PlatformType;
  label: string;
  pastedAt: number;
}

export interface SavedCreator {
  id: string;
  platform: PlatformType;
  query: string;
  username: string;
  fullName: string;
  avatarUrl?: string;
  followersCount?: number;
  pinnedAt: number;
}

export interface DownloadedRecord {
  key: string; // `${platform}:${id}`
  platform: PlatformType;
  itemId: string;
  shortcode: string;
  owner: string;
  title: string;
  type: MediaType;
  url: string;
  slidesDownloaded?: number[];
  downloadedAt: number;
  destination: ExportDestination | 'single';
}

export interface BatchIntakeItem {
  id: string;
  query: string;
  platform: PlatformType;
  status: 'queued' | 'running' | 'done' | 'error' | 'cancelled';
  itemsFound: number;
  error?: string;
}

export interface PoolTokenSummary {
  index: number;
  masked: string;
  status: 'active' | 'exhausted' | 'cooldown' | 'invalid';
  successCount: number;
  failCount: number;
  cooldownUntil?: number;
  lastError?: string;
}

export interface SystemStatusResponse {
  ok: boolean;
  unlimited: boolean;
  ffmpeg?: {
    available: boolean;
    version: string;
  };
  ytdlp?: {
    available: boolean;
    version: string;
    cookies: Record<
      PlatformType,
      {
        connected: boolean;
        count: number;
        updatedAt?: number;
      }
    >;
  };
  apify: {
    configured: boolean;
    vaultConfigured: boolean;
    vaultError: string | null;
    totalTokens: number;
    activeTokens: number;
    exhaustedTokens: number;
    tokens: PoolTokenSummary[];
  };
}
