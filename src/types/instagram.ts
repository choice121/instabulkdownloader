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

export type ExportDestination = 'zip' | 'folder' | 'cloud' | 'metadata';

export type MasteringProfile =
  | 'passthrough'
  | 'sanitize'
  | 'remaster'
  | 'creative'
  | 'social'
  // Legacy aliases retained for backwards compatibility with saved settings
  | 'remix'
  | 'property-tour';
export type MasteringAspectRatio = 'original' | '9:16' | '16:9' | '1:1' | '4:5';
export type MasteringFramingMode = 'crop' | 'blur-pad';
export type MasteringColorGrade = 'none' | 'vivid' | 'warm' | 'cool' | 'noir';
export type MasteringAudioMode = 'original' | 'mute' | 'tempo-up' | 'tempo-down';
export type MasteringCodec = 'h264' | 'h265' | 'vp9';
export type MasteringPreset = 'veryfast' | 'faster' | 'fast' | 'medium' | 'slow';
export type MasteringDenoiseMode = 'off' | 'auto' | 'light' | 'moderate';
export type MasteringSharpenMode = 'off' | 'auto' | 'cas-light' | 'cas-crisp';
export type MasteringTransitionMode = 'none' | 'fade' | 'dissolve' | 'smoothleft' | 'smoothright';
export type MasteringAudioNormMode = 'off' | 'auto' | 'ebu-r128' | 'dynaudnorm';
export type MasteringAudioDenoiseMode = 'off' | 'auto' | 'light';
export type CtaPosition = 'auto' | 'top-safe' | 'lower-safe';
export type CtaStyle = 'auto' | 'frosted-dark' | 'crisp-light' | 'midnight-accent' | 'shadow-clean';
export type BrandWatermarkPosition = 'top-right' | 'top-left' | 'bottom-left' | 'bottom-right';

export interface MasteringOptions {
  /** Explicit opt-in gate: false/undefined = processing inactive (100% original video copy, optional audio drop) */
  enabled?: boolean;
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
  brandWatermarkPosition?: BrandWatermarkPosition;
  ctaEnabled?: boolean;
  ctaLine1?: string;
  ctaLine2?: string;
  ctaPosition?: CtaPosition;
  ctaStyle?: CtaStyle;
  ctaDelaySec?: number;
  autoVaryPerVideo?: boolean;
  // Professional adaptive processing controls
  adaptiveAnalysis?: boolean;
  allowPassthroughWhenClean?: boolean;
  codec?: MasteringCodec;
  preset?: MasteringPreset;
  denoise?: MasteringDenoiseMode;
  sharpen?: MasteringSharpenMode;
  audioNormMode?: MasteringAudioNormMode;
  audioDenoise?: MasteringAudioDenoiseMode;
  preserveChronology?: boolean;
  transitionStyle?: MasteringTransitionMode;
  targetFps?: number | null;
  maxResolutionHeight?: number | null;
  runQa?: boolean;
}

export interface MediaStreamProbe {
  hasVideo: boolean;
  hasAudio: boolean;
  formatName: string;
  fileSizeBytes: number;
  durationSec: number;
  bitRate: number;
  videoCodec: string;
  pixFmt: string;
  colorSpace: string;
  colorPrimaries: string;
  colorTransfer: string;
  width: number;
  height: number;
  fps: number;
  fpsNum: number;
  fpsDen: number;
  frameCount: number;
  rotation: number;
  audioCodec: string;
  sampleRate: number;
  channels: number;
}

export interface MediaAnalysisReport {
  probe: MediaStreamProbe;
  meanLuma: number | null;
  lumaMin: number | null;
  lumaMax: number | null;
  satAvg: number | null;
  estimatedNoise: number | null;
  isWellExposed: boolean;
  needsExposureCorrection: 'none' | 'lift' | 'pullback';
  needsDenoise: boolean;
  needsSharpen: boolean;
  blackBarCrop: string | null;
  integratedLufs: number | null;
  lra: number | null;
  truePeakDb: number | null;
  loudnessThresh: number | null;
  meanVolumeDb: number | null;
  maxVolumeDb: number | null;
  clippingDetected: boolean;
  needsLoudnessNorm: boolean;
  sceneBoundariesSec: number[];
  recommendations: string[];
  analyzedMs: number;
}

export interface MediaQaReport {
  passed: boolean;
  warnings: string[];
  errors: string[];
  source: MediaStreamProbe;
  output: MediaStreamProbe;
  durationDeltaSec: number;
  frameCountDelta: number | null;
  resolutionMatch: boolean;
  fpsDelta: number;
  ssim: number | null;
  psnrDb: number | null;
  vmafAvailable: boolean;
  blackFramesCount: number;
  frozenFramesCount: number;
  outputIntegratedLufs: number | null;
  outputTruePeakDb: number | null;
  audioClippingDetected: boolean;
  audioSyncOk: boolean;
  audioVideoDriftSec: number | null;
  fileSizeBytes: number;
  sizeDeltaPct: number;
  effectiveProfile: string;
  codecUsed: string;
  operationsApplied: string[];
  operationsSkipped: string[];
  processingMs: number;
}

export interface ProcessingCapabilities {
  ffmpegAvailable: boolean;
  ffmpegVersion: string;
  ffprobeAvailable: boolean;
  encoders: {
    libx264: boolean;
    libx265: boolean;
    libvpxVp9: boolean;
    aac: boolean;
    libmp3lame: boolean;
    libopus: boolean;
  };
  filters: {
    cas: boolean;
    hqdn3d: boolean;
    nlmeans: boolean;
    deshake: boolean;
    loudnorm: boolean;
    dynaudnorm: boolean;
    alimiter: boolean;
    anlmdn: boolean;
    xfade: boolean;
    acrossfade: boolean;
    drawtext: boolean;
    subtitles: boolean;
    ssim: boolean;
    psnr: boolean;
    ebur128: boolean;
    blackdetect: boolean;
    freezedetect: boolean;
    signalstats: boolean;
  };
  hwAccelAvailable: boolean;
  vmafAvailable: boolean;
  openCvAvailable: boolean;
  pool: {
    activeWorkers: number;
    queuedJobs: number;
    maxConcurrent: number;
    maxQueueDepth: number;
  };
}

export interface ProcessingJobStatus {
  jobId: string;
  status: 'queued' | 'analyzing' | 'processing' | 'validating' | 'ready' | 'error' | 'cancelled';
  stageLabel: string;
  percent: number;
  filename: string;
  ext: string;
  profile: MasteringProfile;
  outputUrl?: string;
  analysis?: MediaAnalysisReport | null;
  qa?: MediaQaReport | null;
  error?: string;
  createdAt: number;
  updatedAt: number;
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
  skipDuplicates?: boolean;
  mastering?: MasteringOptions;
}

export interface FailedFileEntry {
  itemId: string;
  label: string;
  url: string;
  reason: string;
  archivePath: string;
}

export interface StagedReadyFile {
  index: number;
  fileName: string;
  archivePath: string;
  size: number;
  url: string;
  ext: string;
  cacheHit?: boolean;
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
  skippedDuplicates?: number;
  failures?: FailedFileEntry[];
  readyFiles?: StagedReadyFile[];
  cacheHits?: number;
  bytesDownloaded: number;
  speedBps: number;
  percent: number;
  currentLabel: string;
  fileName: string;
  isMetadataOnly?: boolean;
  downloadUrl?: string;
  error?: string;
  createdAt: number;
  canResume?: boolean;
  resumedFromFiles?: number;
  zipEntryCount?: number;
  zipVerified?: boolean;
  zipSha256?: string;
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

export type StudioView = 'studio' | 'vault' | 'queue' | 'history' | 'settings';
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
  cacheKey?: string;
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
  supabase?: {
    configured: boolean;
    connected: boolean;
    schema: string;
    error?: string | null;
    counts?: {
      profiles: number;
      bookmarks: number;
      downloaded: number;
    };
    lastUpdatedAt?: string | null;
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

export type CloudVaultProvider = 'supabase' | 'none';
export type CloudAssetStatus = 'ready' | 'shared' | 'posted';

export interface CloudVaultAsset {
  id: string;
  platform: PlatformType;
  itemId: string;
  shortcode: string;
  owner: string;
  title: string;
  caption: string;
  sourceUrl: string;
  thumbnailUrl: string;
  storageProvider: 'supabase';
  storageBucket: string;
  objectKey: string;
  mimeType: string;
  fileSizeBytes: number;
  sha256Hash: string | null;
  status: CloudAssetStatus;
  originalPostedAt: number | null;
  archivedAt: number;
  sharedAt: number | null;
  postedAt: number | null;
  fileDeletedAt: number | null;
  fileAvailable: boolean;
  streamUrl: string;
  downloadUrl: string;
  targetAccountId?: string | null;
  targetAccountLabel?: string | null;
  tiktokPublishId?: string | null;
  tiktokSentAt?: number | null;
  tiktokSendStatus?: 'idle' | 'sending' | 'sent' | 'error' | null;
  tiktokLastError?: string | null;
  preparedObjectKey?: string | null;
  preparedAt?: number | null;
  scheduledFor?: number | null;
  publishChannel?: 'buffer' | 'tiktok_inbox' | null;
  bufferPostId?: string | null;
  bufferChannelId?: string | null;
  bufferStatus?: 'scheduled' | 'sent' | 'error' | null;
  bufferError?: string | null;
  postPlan?: PropertyPostPlan | null;
}

export type PropertyPostType = 'standard' | 'executive' | 'reach' | 'info_awareness';
export type PropertyPostStyle = 'reach_v2' | 'emoji_c' | 'facebook_stripped';
export type PropertyIntentMode = 'auto_3_plus_2' | 'discovery' | 'second_chance';
export type OverlayLayoutCode = 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
export type OverlayFontFamily =
  | 'poppins'
  | 'montserrat'
  | 'jakarta'
  | 'dmsans'
  | 'spacegrotesk'
  | 'playfair';
export type PostReviewStatus = 'draft' | 'approved' | 'scheduled' | 'published';

export interface VideoSafetyReport {
  outroDetected: boolean;
  outroCutSec: number | null;
  headCutSec: number | null;
  openingTextRisk: boolean;
  coverOpeningLowerThird: boolean;
  speechDetected: boolean;
  audioAction: 'kept' | 'remixed' | 'muted_speech_guard';
  visionScanned: boolean;
  visionBlockedReason?: string | null;
  quarantined: boolean;
  notes: string[];
  verifiedAt: number;
}

export interface CityMarketPreset {
  city: string;
  state: string;
  stateFull: string;
  executiveAllowed?: boolean;
  geoPod?: 'tx_okc' | 'ok_kc' | 'sunbelt_se' | 'midwest_north';
  manualOnly?: boolean;
  defaultPrice2x2: number;
  defaultPrice3x2: number;
  defaultPrice3x3: number;
  defaultPrice4x2: number;
  executivePrice: number;
  cityTag: string;
  altCityTag: string;
  stateTag: string;
  neighborhoods: string[];
}

export interface PropertyPostPlan {
  postType: PropertyPostType;
  style: PropertyPostStyle;
  intentMode?: 'discovery' | 'second_chance';
  pricingTier?: 'standard' | 'value';
  fontFamilyId?: OverlayFontFamily;
  visualThemeId?: string;
  infoEyebrow?: string;
  infoCardTitle?: string;
  infoCardBullets?: string[];
  geoPod?: string;
  city: string;
  state: string;
  neighborhood: string;
  beds: number;
  baths: number;
  priceMonthly: number;
  isIllustrativePrice: boolean;
  layout: OverlayLayoutCode;
  overlayTopLines: string[];
  overlayBottomLines: string[];
  overlayBlock: string;
  bridgeLine: string;
  captionLine1: string;
  ctaLine: string;
  hashtags: string[];
  fullCaption: string;
  pinnedComment: string;
  facebookCaption: string;
  locationTag: string;
  // Video prep / editing & originality shield settings
  trimStartSec: number;
  trimEndSec: number | null;
  coverOffsetMs: number;
  burnOverlay: boolean;
  muteAudio: boolean;
  refreshFingerprint: boolean;
  speedFactor?: number;
  zoomCropFactor?: number;
  mirrorVideo?: boolean;
  audioRemixMode?: 'library_music' | 'original' | 'unique_remix' | 'mute';
  selectedMusicTrackId?: string;
  selectedMusicTitle?: string;
  // Compliance & review state
  compliancePassed: boolean;
  complianceIssues: string[];
  reviewStatus: PostReviewStatus;
  safetyReport?: VideoSafetyReport | null;
  updatedAt: number;
}

export interface BufferChannel {
  id: string;
  organizationId: string;
  organizationName: string;
  name: string;
  displayName: string;
  service: string;
  avatar: string | null;
  isQueuePaused: boolean;
}

export interface BufferStatus {
  configured: boolean;
  apiKeyMasked: string | null;
  source: 'env' | 'supabase' | 'none';
  channels: BufferChannel[];
  error: string | null;
}

export interface CloudVaultStatus {
  activeProvider: CloudVaultProvider;
  bucket: string;
  supabase: {
    configured: boolean;
    bucket: string;
    ready: boolean;
    error: string | null;
  };
  counts: {
    total: number;
    ready: number;
    shared: number;
    posted: number;
    withFile: number;
    totalBytes: number;
  };
}

export interface CloudVaultJobStatus {
  jobId: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  totalItems: number;
  processedItems: number;
  savedCount: number;
  skippedDuplicates: number;
  failedCount: number;
  totalBytesSaved: number;
  provider: CloudVaultProvider;
  currentLabel: string;
  failures: Array<{ itemId: string; label: string; reason: string }>;
  savedAssetIds: string[];
  createdAt: number;
  updatedAt: number;
}

export interface CloudAutopilotResultItem {
  assetId: string;
  owner: string;
  city: string;
  accountLabel: string;
  scheduledFor: number;
  status: 'scheduled' | 'failed' | 'quarantined';
  intentMode?: 'discovery' | 'second_chance';
  safetyNote?: string;
  error?: string;
}

export interface CloudAutopilotJobStatus {
  jobId: string;
  status: 'queued' | 'processing' | 'done' | 'error';
  channel: 'buffer' | 'tiktok_inbox';
  order: 'oldest_source' | 'newest_source';
  intentMode?: PropertyIntentMode;
  totalItems: number;
  processedItems: number;
  scheduledCount: number;
  skippedQuarantined?: number;
  failedCount: number;
  currentLabel: string;
  results: CloudAutopilotResultItem[];
  createdAt: number;
  updatedAt: number;
}

export interface TikTokConnectedAccount {
  openId: string;
  username: string;
  displayName: string;
  avatarUrl: string;
  scope: string;
  accessExpiresAt: number;
  refreshExpiresAt: number;
  dailySentCount: number;
  dailySentDate: string;
  connectedAt: number;
}

export interface TikTokDraftsStatus {
  configured: boolean;
  clientKeyMasked: string | null;
  redirectUri: string;
  callbackPath: string;
  source: 'env' | 'supabase' | 'none';
  accounts: TikTokConnectedAccount[];
  dailySoftLimit: number;
}
