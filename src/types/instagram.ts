export type MediaType = 'photo' | 'video' | 'carousel';
export type ContentSource = 'post' | 'reel' | 'story' | 'highlight';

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
}

export interface FetchResult {
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  source: ContentSource | 'all';
  hasMore: boolean;
  totalFetched: number;
}

export interface DownloadOptions {
  quality: 'original' | 'hd';
  organizeFolders: boolean;
  includeCaptions: boolean;
  includeMetadata: boolean;
  includeCsv: boolean;
  metadataOnly: boolean;
  zipName: string;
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

export interface InspectJobStatus {
  jobId: string;
  status: 'running' | 'done' | 'error';
  kind: 'profile' | 'post';
  tab: 'posts' | 'reels' | 'stories' | 'highlights';
  stageLabel: string;
  percent: number;
  profile: InstagramProfile | null;
  items: InstagramMediaItem[];
  hasMore: boolean;
  error?: string;
  createdAt: number;
}
