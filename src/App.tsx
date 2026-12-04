import { Download, Loader2, X } from 'lucide-react';
import { useCallback, useEffect, useRef, useState } from 'react';
import { DownloaderWorkspace, type SourceTab, type TypeFilter } from './components/DownloaderWorkspace';
import { HomePage } from './components/HomePage';
import { Navbar } from './components/Navbar';
import { ProfilePicturePage } from './components/ProfilePicturePage';
import { ThemeControls, useThemeState } from './components/ThemeControls';
import type {
  DownloadJobStatus,
  DownloadOptions,
  InstagramMediaItem,
  InstagramProfile,
  PlatformType,
  YouTubeFormat,
  YouTubeQuality,
} from './types/instagram';

interface ToastMessage {
  id: number;
  text: string;
  tone: 'info' | 'success' | 'error';
}

interface RouteConfig {
  platform: PlatformType;
  tab: SourceTab;
  filter: TypeFilter;
  ytFormat?: YouTubeFormat;
  ytQuality?: YouTubeQuality;
  tiktokAudioOnly?: boolean;
  metadataOnly: boolean;
  includeCsv: boolean;
  title: string;
  subtitle: string;
}

const ROUTE_CONFIGS: Record<string, RouteConfig> = {
  '/instagram-downloader': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Bulk Downloader',
    subtitle:
      'Paste any public @username, profile URL, or post/reel/story link. Select unlimited items and download everything in full quality.',
  },
  '/instagram-profile-downloader': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Profile Downloader',
    subtitle: 'Archive an entire public Instagram profile—posts, reels, carousels, and HD profile picture—in one ZIP.',
  },
  '/instagram-reels-downloader': {
    platform: 'instagram',
    tab: 'reels',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Reels Downloader',
    subtitle: 'Download Instagram Reels in bulk with original audio and full MP4 resolution—no watermarks.',
  },
  '/instagram-photo-downloader': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'photo',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Photo Downloader',
    subtitle: 'Extract and save every high-resolution JPG photo from any public profile in one click.',
  },
  '/instagram-video-downloader': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'video',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Video Downloader',
    subtitle: 'Bulk download feed videos and clips as original MP4 files bundled into one organized ZIP.',
  },
  '/instagram-story-downloader': {
    platform: 'instagram',
    tab: 'stories',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Story Downloader',
    subtitle: 'Fetch and save active 24-hour Instagram Stories from any public username or story link.',
  },
  '/instagram-highlights-downloader': {
    platform: 'instagram',
    tab: 'highlights',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Highlights Downloader',
    subtitle: 'Download Story Highlights by username in full original quality.',
  },
  '/instagram-carousel-downloader': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'carousel',
    metadataOnly: false,
    includeCsv: false,
    title: 'Instagram Carousel Downloader',
    subtitle: 'Preview and bulk download every slide of multi-image and multi-video carousel posts.',
  },
  '/instagram-scraper': {
    platform: 'instagram',
    tab: 'posts',
    filter: 'all',
    metadataOnly: true,
    includeCsv: true,
    title: 'Instagram, YouTube & TikTok Metadata Scraper',
    subtitle: 'Extract titles, captions, plays, views, likes, comments, sounds, and links to CSV and JSON spreadsheets.',
  },
  '/youtube-downloader': {
    platform: 'youtube',
    tab: 'videos',
    filter: 'all',
    ytFormat: 'mp4',
    ytQuality: '1080p',
    metadataOnly: false,
    includeCsv: false,
    title: 'YouTube Video & 4K Downloader',
    subtitle:
      'Paste any YouTube video, Shorts, playlist, @channel URL, or search query. Save muxed MP4 up to 2160p 4K, thumbnails, and SRT subtitles.',
  },
  '/youtube-shorts-downloader': {
    platform: 'youtube',
    tab: 'shorts',
    filter: 'short',
    ytFormat: 'mp4',
    ytQuality: '1080p',
    metadataOnly: false,
    includeCsv: false,
    title: 'YouTube Shorts Bulk Downloader',
    subtitle: 'Extract and save vertical YouTube Shorts from any creator channel or direct Shorts URL in full MP4 quality.',
  },
  '/youtube-playlist-downloader': {
    platform: 'youtube',
    tab: 'playlists',
    filter: 'all',
    ytFormat: 'mp4',
    ytQuality: '1080p',
    metadataOnly: false,
    includeCsv: false,
    title: 'YouTube Playlist & Channel Archiver',
    subtitle: 'Load entire YouTube playlists or creator channels and archive every video, thumbnail, and transcript in one ZIP.',
  },
  '/youtube-mp3-extractor': {
    platform: 'youtube',
    tab: 'videos',
    filter: 'all',
    ytFormat: 'mp3',
    ytQuality: '1080p',
    metadataOnly: false,
    includeCsv: false,
    title: 'YouTube to MP3 / M4A Audio Extractor',
    subtitle: 'Convert single YouTube tracks, channels, or playlists directly into MP3 or M4A audio files.',
  },
  '/youtube-channel-downloader': {
    platform: 'youtube',
    tab: 'videos',
    filter: 'all',
    ytFormat: 'mp4',
    ytQuality: '1080p',
    metadataOnly: false,
    includeCsv: false,
    title: 'YouTube Channel Bulk Downloader',
    subtitle: 'Archive full YouTube channels—videos, Shorts, playlists, thumbnails, and CSV/JSON metadata.',
  },
  '/tiktok-downloader': {
    platform: 'tiktok',
    tab: 'tiktoks',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'TikTok No-Watermark Downloader',
    subtitle:
      'Paste any TikTok video or short link (vm.tiktok / vt.tiktok), @username, #hashtag, or search query for clean watermark-free MP4s and slideshows.',
  },
  '/tiktok-profile-downloader': {
    platform: 'tiktok',
    tab: 'tiktoks',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'TikTok Profile Bulk Downloader',
    subtitle: 'Archive an entire TikTok profile—videos, reposts, photo slideshows, covers, and MP3 sounds—into one ZIP.',
  },
  '/tiktok-mp3-downloader': {
    platform: 'tiktok',
    tab: 'tiktoks',
    filter: 'all',
    tiktokAudioOnly: true,
    metadataOnly: false,
    includeCsv: false,
    title: 'TikTok Sounds & MP3 Extractor',
    subtitle: 'Extract original audio tracks and trending sounds from TikTok posts, creators, or #hashtags in MP3.',
  },
  '/tiktok-hashtag-downloader': {
    platform: 'tiktok',
    tab: 'tiktoks',
    filter: 'all',
    metadataOnly: false,
    includeCsv: false,
    title: 'TikTok Hashtag & Search Downloader',
    subtitle: 'Enter any #hashtag or topic keyword to fetch and bulk download watermark-free TikTok videos and metadata.',
  },
};

export default function App() {
  const [currentPath, setCurrentPath] = useState<string>(() => window.location.pathname || '/');
  const [launchQuery, setLaunchQuery] = useState<string>(() => {
    const params = new URLSearchParams(window.location.search);
    return params.get('u') || '';
  });
  const [launchPlatform, setLaunchPlatform] = useState<PlatformType>(() => {
    const params = new URLSearchParams(window.location.search);
    const u = (params.get('u') || '').toLowerCase();
    if (u.includes('tiktok.com')) return 'tiktok';
    if (u.includes('youtube.com') || u.includes('youtu.be')) return 'youtube';
    return 'instagram';
  });
  const [prefetched, setPrefetched] = useState<{ profile: InstagramProfile; items: InstagramMediaItem[] } | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [activeJob, setActiveJob] = useState<DownloadJobStatus | null>(null);

  const { theme, setTheme, mode, setMode } = useThemeState();
  const pollTimerRef = useRef<number | null>(null);

  useEffect(() => {
    const onPopState = () => {
      setCurrentPath(window.location.pathname || '/');
    };
    window.addEventListener('popstate', onPopState);
    return () => window.removeEventListener('popstate', onPopState);
  }, []);

  const addToast = useCallback((text: string, tone: 'info' | 'success' | 'error' = 'info') => {
    const id = Date.now() + Math.floor(Math.random() * 1000);
    setToasts((prev) => [...prev.slice(-3), { id, text, tone }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4500);
  }, []);

  const navigate = useCallback((path: string) => {
    if (path !== window.location.pathname) {
      window.history.pushState({}, '', path);
      setCurrentPath(path);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }
  }, []);

  const handleLaunchSearch = useCallback(
    (query: string, targetPlatform: PlatformType) => {
      setLaunchQuery(query);
      setLaunchPlatform(targetPlatform);
      navigate(
        targetPlatform === 'tiktok'
          ? '/tiktok-downloader'
          : targetPlatform === 'youtube'
            ? '/youtube-downloader'
            : '/instagram-downloader'
      );
    },
    [navigate]
  );

  // Poll active ZIP job in background across page navigation
  useEffect(() => {
    if (!activeJob || activeJob.status === 'ready' || activeJob.status === 'error') {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
      return;
    }

    const poll = async () => {
      try {
        const res = await fetch(`/api/v1/instagram/download/${activeJob.jobId}`);
        if (!res.ok) return;
        const data = (await res.json()) as DownloadJobStatus;
        setActiveJob(data);
        if (data.status === 'ready') {
          addToast(`${data.fileName} is ready to download!`, 'success');
        } else if (data.status === 'error') {
          addToast(data.error || 'Archive creation failed.', 'error');
        }
      } catch {
        // ignore transient poll errors
      }
    };

    pollTimerRef.current = window.setInterval(poll, 750);
    return () => {
      if (pollTimerRef.current) {
        window.clearInterval(pollTimerRef.current);
        pollTimerRef.current = null;
      }
    };
  }, [activeJob?.jobId, activeJob?.status, addToast]);

  const startDownloadJob = useCallback(
    async (items: InstagramMediaItem[], options: DownloadOptions) => {
      try {
        const res = await fetch('/api/v1/instagram/download', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ items, options }),
        });
        const data = await res.json();
        if (!res.ok) {
          throw new Error(data.error || 'Failed to start download.');
        }
        setActiveJob(data as DownloadJobStatus);
        if (data.status === 'ready' && data.downloadUrl) {
          addToast(`${data.fileName} is ready!`, 'success');
        } else {
          addToast(`Packaging ${items.length} items into ${data.fileName}…`, 'info');
        }
      } catch (err) {
        addToast(err instanceof Error ? err.message : 'Download failed.', 'error');
      }
    },
    [addToast]
  );

  const routeConfig = ROUTE_CONFIGS[currentPath];
  const isProfilePicRoute = currentPath === '/instagram-profile-picture-downloader';
  const isHome = currentPath === '/' || (!routeConfig && !isProfilePicRoute);

  return (
    <div className="flex min-h-screen flex-col bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <Navbar currentPath={currentPath} onNavigate={navigate} />

      <main className="flex-1">
        {isProfilePicRoute ? (
          <ProfilePicturePage
            onToast={addToast}
            onOpenBulkDownloader={(username, data) => {
              if (data) setPrefetched(data);
              else setLaunchQuery(`@${username}`);
              setLaunchPlatform('instagram');
              navigate('/instagram-downloader');
            }}
          />
        ) : routeConfig ? (
          <DownloaderWorkspace
            initialQuery={launchQuery}
            initialPlatform={launchQuery ? launchPlatform : routeConfig.platform}
            initialTab={routeConfig.tab}
            initialFilter={routeConfig.filter}
            initialYtFormat={routeConfig.ytFormat || 'mp4'}
            initialYtQuality={routeConfig.ytQuality || '1080p'}
            initialTiktokAudioOnly={Boolean(routeConfig.tiktokAudioOnly)}
            initialMetadataOnly={routeConfig.metadataOnly}
            initialIncludeCsv={routeConfig.includeCsv}
            pageTitle={routeConfig.title}
            pageSubtitle={routeConfig.subtitle}
            prefetched={prefetched}
            onClearPrefetched={() => setPrefetched(null)}
            activeJob={activeJob}
            onStartJob={startDownloadJob}
            onResetJob={() => setActiveJob(null)}
            onToast={addToast}
            theme={theme}
            mode={mode}
            onThemeChange={setTheme}
            onModeToggle={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          />
        ) : (
          <HomePage
            onLaunchSearch={handleLaunchSearch}
            onNavigate={navigate}
            theme={theme}
            mode={mode}
            onThemeChange={setTheme}
            onModeToggle={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}
          />
        )}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-8 sm:px-6">
        <div className="mx-auto flex max-w-6xl flex-col items-center justify-between gap-4 sm:flex-row">
          <div className="text-center sm:text-left">
            <p className="font-display text-sm font-bold text-[var(--text-primary)]">
              MediaBulkArchiver
            </p>
            <p className="mt-0.5 text-xs text-[var(--text-muted)]">
              Free unlimited public Instagram, YouTube &amp; TikTok archiver. Not affiliated with Instagram, Meta, YouTube, or TikTok.
            </p>
          </div>
          <ThemeControls
            theme={theme}
            mode={mode}
            onThemeChange={setTheme}
            onModeToggle={() => setMode((m) => (m === 'dark' ? 'light' : 'dark'))}
            compact
          />
        </div>
      </footer>

      {/* Background Job Bar (shown when navigating away while a ZIP finishes) */}
      {activeJob && isHome && (
        <div className="fixed bottom-4 left-4 z-40 flex items-center gap-3 rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 shadow-lg">
          {activeJob.status === 'processing' ? (
            <Loader2 className="h-4 w-4 animate-spin accent-text" />
          ) : (
            <Download className="h-4 w-4 accent-text" />
          )}
          <div className="text-xs">
            <p className="font-semibold text-[var(--text-primary)]">{activeJob.fileName}</p>
            <p className="text-[var(--text-muted)] tabular-nums">
              {activeJob.status === 'ready' ? 'Ready to save' : `${activeJob.percent}% complete`}
            </p>
          </div>
          {activeJob.status === 'ready' && activeJob.downloadUrl && (
            <a
              href={activeJob.downloadUrl}
              download={activeJob.fileName}
              className="accent-btn rounded-lg px-3 py-1.5 text-xs font-semibold"
            >
              Download
            </a>
          )}
          <button
            type="button"
            onClick={() => setActiveJob(null)}
            aria-label="Dismiss"
            className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      )}

      {/* Toast Stack */}
      <div className="fixed bottom-4 right-4 z-50 flex flex-col gap-2" aria-live="polite">
        {toasts.map((toast) => (
          <div
            key={toast.id}
            className={`surface-card flex items-center gap-2 rounded-xl px-4 py-2.5 text-xs font-medium shadow-lg ${
              toast.tone === 'error'
                ? 'border-red-400 text-red-700 dark:border-red-800 dark:text-red-300'
                : toast.tone === 'success'
                  ? 'border-emerald-400 text-emerald-700 dark:border-emerald-800 dark:text-emerald-300'
                  : 'text-[var(--text-primary)]'
            }`}
          >
            <span>{toast.text}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
