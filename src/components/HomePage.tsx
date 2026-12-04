import {
  ArrowRight,
  CircleDashed,
  Download,
  FileSpreadsheet,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  ListVideo,
  Music,
  PlaySquare,
  ShieldCheck,
  Sparkles,
  Zap,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import type { ColorMode, PlatformType, ThemeId } from '../types/instagram';
import { ThemeControls } from './ThemeControls';

interface HomePageProps {
  onLaunchSearch: (query: string, platform: PlatformType) => void;
  onNavigate: (path: string) => void;
  theme: ThemeId;
  mode: ColorMode;
  onThemeChange: (t: ThemeId) => void;
  onModeToggle: () => void;
}

const TOOL_CARDS = [
  {
    path: '/youtube-downloader',
    title: 'YouTube 4K & HD Downloader',
    desc: 'Save YouTube videos, full channels, or search results in muxed 4K/1080p MP4 with thumbnails and SRT subtitles.',
    icon: PlaySquare,
    tag: 'YouTube',
  },
  {
    path: '/youtube-shorts-downloader',
    title: 'YouTube Shorts Bulk Saver',
    desc: 'Extract all vertical Shorts from any creator channel or single Shorts link in full MP4 quality.',
    icon: Film,
    tag: 'YouTube',
  },
  {
    path: '/youtube-mp3-extractor',
    title: 'YouTube MP3 & Playlist Archiver',
    desc: 'Convert videos or entire YouTube playlists into MP3 / M4A audio files packaged cleanly in one ZIP.',
    icon: Music,
    tag: 'YouTube',
  },
  {
    path: '/instagram-downloader',
    title: 'Instagram Bulk Profile Downloader',
    desc: 'Load an entire Instagram profile and download unlimited posts, videos, and carousels in one ZIP.',
    icon: Layers,
    tag: 'Instagram',
  },
  {
    path: '/instagram-story-downloader',
    title: 'Reels, Stories & Highlights',
    desc: 'Archive MP4 Reels, active 24-hour stories, and permanent highlights by @username or direct link.',
    icon: CircleDashed,
    tag: 'Instagram',
  },
  {
    path: '/instagram-scraper',
    title: 'CSV & JSON Metadata Scraper',
    desc: 'Export titles, captions, views, likes, comments, durations, and URLs from both platforms to CSV/JSON.',
    icon: FileSpreadsheet,
    tag: 'Both Platforms',
  },
];

const FAQS = [
  {
    q: 'Do I need an account, login, or credits?',
    a: 'No. Every Instagram and YouTube tool is completely free and unlimited—no signup, no passwords, and no credit limits.',
  },
  {
    q: 'What YouTube links and resolutions are supported?',
    a: 'Paste any YouTube watch URL, Shorts link, youtu.be link, playlist URL, @channel handle, or search topic. Download muxed MP4/WebM up to 2160p (4K), MP3/M4A audio, HD thumbnails, and .srt subtitles.',
  },
  {
    q: 'What Instagram links and inputs are supported?',
    a: 'Enter any public @username, profile URL (instagram.com/username), single post URL (/p/...), Reel URL (/reel/...), or Story URL (/stories/username/...).',
  },
  {
    q: 'How are bulk ZIP archives organized?',
    a: 'Instagram items group cleanly into photos/, videos/, reels/, carousels/, stories/. YouTube exports group into videos/, shorts/, audio/, thumbnails/, and subtitles/ alongside metadata.json and metadata.csv.',
  },
];

function looksLikeYouTube(value: string): boolean {
  const s = value.toLowerCase();
  return s.includes('youtube.com') || s.includes('youtu.be');
}

export function HomePage({
  onLaunchSearch,
  onNavigate,
  theme,
  mode,
  onThemeChange,
  onModeToggle,
}: HomePageProps) {
  const [heroInput, setHeroInput] = useState('');
  const [platform, setPlatform] = useState<PlatformType>('instagram');

  const handleInputChange = (val: string) => {
    setHeroInput(val);
    if (looksLikeYouTube(val)) {
      setPlatform('youtube');
    } else if (val.toLowerCase().includes('instagram.com') || val.toLowerCase().includes('instagr.am')) {
      setPlatform('instagram');
    }
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!heroInput.trim()) return;
    const detected = looksLikeYouTube(heroInput) ? 'youtube' : platform;
    onLaunchSearch(heroInput.trim(), detected);
  };

  return (
    <div className="space-y-20 pb-20">
      {/* Hero Section */}
      <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-16 sm:px-6 lg:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider accent-text">
            Instagram + YouTube · Free · Unlimited · No Login
          </p>
          <h1 className="mt-3 font-display text-4xl font-extrabold tracking-tight text-[var(--text-primary)] [text-wrap:balance] sm:text-5xl">
            Bulk download <span className="accent-text">Instagram &amp; YouTube</span> in one click
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-[var(--text-secondary)]">
            Archive Instagram posts, reels, stories, and carousels — plus YouTube 4K MP4 videos, Shorts, playlists, MP3 audio, and subtitles in one organized ZIP.
          </p>

          {/* Platform Toggle */}
          <div className="mt-8 flex justify-center">
            <div
              className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
              role="tablist"
              aria-label="Target platform"
            >
              <button
                type="button"
                role="tab"
                aria-selected={platform === 'instagram'}
                onClick={() => setPlatform('instagram')}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  platform === 'instagram'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                Instagram
              </button>
              <button
                type="button"
                role="tab"
                aria-selected={platform === 'youtube'}
                onClick={() => setPlatform('youtube')}
                className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition ${
                  platform === 'youtube'
                    ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                    : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                }`}
              >
                YouTube
              </button>
            </div>
          </div>

          <form
            onSubmit={handleSubmit}
            className="surface-subtle mx-auto mt-3 flex max-w-2xl flex-col gap-2 rounded-2xl p-2 shadow-sm sm:flex-row sm:items-center"
          >
            <div className="flex flex-1 items-center gap-2.5 px-3">
              <Link2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={heroInput}
                onChange={(e) => handleInputChange(e.target.value)}
                placeholder={
                  platform === 'youtube'
                    ? 'Paste YouTube video, Shorts, playlist, @channel URL, or search topic'
                    : 'Paste Instagram @username, profile URL, or post / reel / story link'
                }
                aria-label="Media URL or handle"
                className="w-full bg-transparent py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
              />
            </div>
            <button
              type="submit"
              disabled={!heroInput.trim()}
              className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-6 py-3 text-sm font-semibold whitespace-nowrap disabled:opacity-50"
            >
              <Download className="h-4 w-4" />
              <span>Fetch &amp; Download</span>
            </button>
          </form>

          <div className="mt-5 flex flex-wrap items-center justify-center gap-x-5 gap-y-2 text-xs font-medium text-[var(--text-secondary)]">
            <span className="inline-flex items-center gap-1.5">
              <PlaySquare className="h-3.5 w-3.5 accent-text" /> YouTube 4K MP4 &amp; Shorts
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Music className="h-3.5 w-3.5 accent-text" /> MP3 / M4A Audio
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ListVideo className="h-3.5 w-3.5 accent-text" /> Playlists &amp; Channels
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <ImageIcon className="h-3.5 w-3.5 accent-text" /> IG Posts, Reels &amp; Stories
            </span>
          </div>

          <div className="mt-8 flex justify-center">
            <ThemeControls
              theme={theme}
              mode={mode}
              onThemeChange={onThemeChange}
              onModeToggle={onModeToggle}
            />
          </div>
        </div>
      </section>

      {/* 3 Simple Steps */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="how">
        <div className="text-center">
          <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
            Download in 3 simple steps
          </h2>
          <p className="mt-2 text-sm text-[var(--text-secondary)]">
            Automatic platform detection for Instagram and YouTube — zero extensions, no passwords.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">01. Paste Any Link or Handle</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Auto-detects YouTube &amp; Instagram
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Drop any YouTube video, Short, playlist, @channel, or search keyword—or any public Instagram profile, reel, or story link.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">02. Choose Format &amp; Quality</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Filter, preview, and pick resolution
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Preview videos, carousels, and captions. Pick MP4 (up to 2160p 4K), MP3/M4A audio, WebM, HD thumbnails, or SRT subtitles.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">03. Save Single File or ZIP</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Muxed media + CSV/JSON metadata
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Grab single tracks instantly or let our parallel server engine package dozens of videos, slides, and spreadsheets into one ZIP.
            </p>
          </article>
        </div>
      </section>

      {/* Specialized Tools Grid */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="tools">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
              Every YouTube &amp; Instagram tool in one workspace
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Jump straight into a dedicated workflow for either platform.
            </p>
          </div>
          <div className="flex items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/youtube-downloader')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold accent-text hover:underline"
            >
              <span>YouTube Studio</span>
              <ArrowRight className="h-4 w-4" />
            </button>
            <button
              type="button"
              onClick={() => onNavigate('/instagram-downloader')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold accent-text hover:underline"
            >
              <span>Instagram Studio</span>
              <ArrowRight className="h-4 w-4" />
            </button>
          </div>
        </div>

        <div className="mt-8 grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {TOOL_CARDS.map((card) => {
            const Icon = card.icon;
            return (
              <button
                key={card.path}
                type="button"
                onClick={() => onNavigate(card.path)}
                className="surface-card group flex flex-col justify-between rounded-2xl p-6 text-left transition hover:border-[var(--accent)]"
              >
                <div>
                  <div className="flex items-center justify-between gap-2">
                    <div className="accent-soft-bg accent-text inline-flex h-10 w-10 items-center justify-center rounded-xl">
                      <Icon className="h-5 w-5" />
                    </div>
                    <span className="font-mono text-[11px] font-medium text-[var(--text-muted)]">
                      {card.tag}
                    </span>
                  </div>
                  <h3 className="mt-4 font-display text-base font-bold text-[var(--text-primary)]">
                    {card.title}
                  </h3>
                  <p className="mt-1.5 text-sm leading-relaxed text-[var(--text-secondary)]">{card.desc}</p>
                </div>
                <span className="mt-4 inline-flex items-center gap-1 text-xs font-semibold accent-text">
                  <span>Open tool</span>
                  <ArrowRight className="h-3.5 w-3.5 transition-transform group-hover:translate-x-0.5" />
                </span>
              </button>
            );
          })}
        </div>
      </section>

      {/* Capabilities & FAQ */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="faq">
        <div className="grid gap-10 lg:grid-cols-2">
          <div className="space-y-4">
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)]">
              Built for fast, uninterrupted bulk archiving
            </h2>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              Backed by multi-account Apify token failover, automatic DASH stream muxing for 1080p/4K YouTube, and a concurrent ZIP streaming pipeline.
            </p>
            <div className="space-y-3 pt-2 text-sm text-[var(--text-secondary)]">
              <div className="flex items-start gap-2.5">
                <Zap className="mt-0.5 h-4 w-4 shrink-0 accent-text" />
                <span>Parallel CDN fetching streams photos, muxed MP4 videos, and MP3 tracks straight into one ZIP archive.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <Sparkles className="mt-0.5 h-4 w-4 shrink-0 accent-text" />
                <span>Automatic multi-token Apify failover switches seamlessly if an account hits usage limits.</span>
              </div>
              <div className="flex items-start gap-2.5">
                <ShieldCheck className="mt-0.5 h-4 w-4 shrink-0 accent-text" />
                <span>Zero login, zero passwords, and temporary archives clean up automatically.</span>
              </div>
            </div>
          </div>

          <div className="space-y-3">
            {FAQS.map((item) => (
              <div key={item.q} className="surface-card rounded-xl p-4">
                <h3 className="font-display text-sm font-bold text-[var(--text-primary)]">{item.q}</h3>
                <p className="mt-1.5 text-xs leading-relaxed text-[var(--text-secondary)]">{item.a}</p>
              </div>
            ))}
          </div>
        </div>
      </section>
    </div>
  );
}
