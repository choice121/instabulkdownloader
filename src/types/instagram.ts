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

export interface DownloadOptions {
  platform?: PlatformType;
  quality: 'original' | 'hd';
  organizeFolders: boolean;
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
}

export interface DownloadJobStatus {
  jobId: string;
  status: 'queued' | 'processing' | 'ready' | 'error';
  totalItems: number;
  processedItems: number;
  totalFiles: number;
  processedFiles: number;
  failedFiles: number;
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
  status: 'running' | 'done' | 'error';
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
