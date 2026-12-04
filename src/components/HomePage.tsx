import {
  ArrowRight,
  CircleDashed,
  Clapperboard,
  Download,
  FileSpreadsheet,
  Film,
  Hash,
  Layers,
  Link2,
  Music,
  PlaySquare,
  ShieldCheck,
  Sparkles,
  UserCheck,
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
    path: '/tiktok-downloader',
    title: 'TikTok No-Watermark Downloader',
    desc: 'Save clean MP4 TikToks and photo slideshows with zero watermarks from links, @users, or short URLs.',
    icon: Clapperboard,
    tag: 'TikTok',
  },
  {
    path: '/tiktok-profile-downloader',
    title: 'TikTok Profile & Slideshow Saver',
    desc: 'Archive an entire TikTok creator account—videos, reposts, slideshows, and covers—into one ZIP.',
    icon: UserCheck,
    tag: 'TikTok',
  },
  {
    path: '/tiktok-mp3-downloader',
    title: 'TikTok Sounds & Hashtag Scraper',
    desc: 'Extract trending #hashtag videos, search clips, and background MP3 sounds in bulk.',
    icon: Hash,
    tag: 'TikTok',
  },
  {
    path: '/youtube-downloader',
    title: 'YouTube 4K & HD Downloader',
    desc: 'Save YouTube videos, channels, or searches in muxed 4K/1080p MP4 with thumbnails and SRT subtitles.',
    icon: PlaySquare,
    tag: 'YouTube',
  },
  {
    path: '/youtube-shorts-downloader',
    title: 'YouTube Shorts Bulk Saver',
    desc: 'Extract vertical Shorts from any creator channel or direct Shorts link in full MP4 quality.',
    icon: Film,
    tag: 'YouTube',
  },
  {
    path: '/youtube-mp3-extractor',
    title: 'YouTube MP3 & Playlist Archiver',
    desc: 'Convert single tracks or full YouTube playlists into MP3 / M4A audio files packaged cleanly in one ZIP.',
    icon: Music,
    tag: 'YouTube',
  },
  {
    path: '/instagram-downloader',
    title: 'Instagram Bulk Profile Downloader',
    desc: 'Load any public Instagram profile and download unlimited posts, videos, and carousels in one ZIP.',
    icon: Layers,
    tag: 'Instagram',
  },
  {
    path: '/instagram-story-downloader',
    title: 'IG Reels, Stories & Highlights',
    desc: 'Archive MP4 Reels, active 24-hour stories, and permanent highlights by @username or direct link.',
    icon: CircleDashed,
    tag: 'Instagram',
  },
  {
    path: '/instagram-scraper',
    title: 'CSV & JSON Metadata Scraper',
    desc: 'Export titles, captions, plays, views, likes, comments, sounds, and URLs to Excel-ready CSV/JSON.',
    icon: FileSpreadsheet,
    tag: 'All Platforms',
  },
];

const FAQS = [
  {
    q: 'Are TikTok downloads completely watermark-free?',
    a: 'Yes. TikTok videos are extracted directly from clean source streams via our multi-actor Apify pipeline so MP4s download without the TikTok logo watermark, and photo-mode posts save every crisp image slide.',
  },
  {
    q: 'What TikTok links, handles, and searches are supported?',
    a: 'Paste any @username, tiktok.com/@user URL, canonical video or /photo/ link, short link (vm.tiktok.com / vt.tiktok.com), #hashtag, or topic search query.',
  },
  {
    q: 'What YouTube and Instagram formats are supported?',
    a: 'YouTube supports 4K/1080p muxed MP4, WebM, MP3/M4A audio, playlists, Shorts, thumbnails, and .srt subtitles. Instagram supports bulk profiles, posts, reels, stories, highlights, carousels, and HD avatars.',
  },
  {
    q: 'Do I need an account, login, or credits?',
    a: 'Never. All three platforms work free and unlimited with zero logins, passwords, browser extensions, or credit caps.',
  },
];

function detectPlatformFromInput(value: string): PlatformType | null {
  const s = value.toLowerCase();
  if (s.includes('tiktok.com') || s.includes('vm.tiktok.com') || s.includes('vt.tiktok.com')) return 'tiktok';
  if (s.includes('youtube.com') || s.includes('youtu.be')) return 'youtube';
  if (s.includes('instagram.com') || s.includes('instagr.am')) return 'instagram';
  return null;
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
    const detected = detectPlatformFromInput(val);
    if (detected) setPlatform(detected);
  };

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!heroInput.trim()) return;
    const detected = detectPlatformFromInput(heroInput) || platform;
    onLaunchSearch(heroInput.trim(), detected);
  };

  return (
    <div className="space-y-20 pb-20">
      {/* Hero Section */}
      <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-16 sm:px-6 lg:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider accent-text">
            Instagram · YouTube · TikTok No-Watermark
          </p>
          <h1 className="mt-3 font-display text-4xl font-extrabold tracking-tight text-[var(--text-primary)] [text-wrap:balance] sm:text-5xl">
            Bulk download <span className="accent-text">Instagram, YouTube &amp; TikTok</span> in one click
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-[var(--text-secondary)]">
            Archive watermark-free TikTok videos, slideshows &amp; MP3 sounds — plus YouTube 4K MP4 videos &amp; Shorts, and Instagram posts, reels, stories &amp; carousels in one organized ZIP.
          </p>

          {/* 3-Platform Toggle */}
          <div className="mt-8 flex justify-center">
            <div
              className="inline-flex rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1"
              role="tablist"
              aria-label="Target platform"
            >
              {(
                [
                  { id: 'instagram', label: 'Instagram' },
                  { id: 'youtube', label: 'YouTube' },
                  { id: 'tiktok', label: 'TikTok' },
                ] as const
              ).map((p) => (
                <button
                  key={p.id}
                  type="button"
                  role="tab"
                  aria-selected={platform === p.id}
                  onClick={() => setPlatform(p.id)}
                  className={`rounded-lg px-4 py-1.5 text-xs font-semibold transition whitespace-nowrap ${
                    platform === p.id
                      ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm'
                      : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
                  }`}
                >
                  {p.label}
                </button>
              ))}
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
                  platform === 'tiktok'
                    ? 'Paste TikTok video/short link, @username, #hashtag, or search topic'
                    : platform === 'youtube'
                      ? 'Paste YouTube video, Shorts, playlist, @channel URL, or search topic'
                      : 'Paste Instagram @username, profile URL, or post / reel / story link'
                }
                aria-label="Media URL, handle, hashtag, or search"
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
              <Clapperboard className="h-3.5 w-3.5 accent-text" /> TikTok No-Watermark &amp; Slideshows
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <PlaySquare className="h-3.5 w-3.5 accent-text" /> YouTube 4K MP4 &amp; Shorts
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Music className="h-3.5 w-3.5 accent-text" /> MP3 / Sounds
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 accent-text" /> IG Posts, Reels &amp; Stories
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
            Automatic detection for TikTok, YouTube, and Instagram — zero extensions or passwords.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">01. Paste Any Link or Handle</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Auto-detects all 3 platforms
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Drop any TikTok clip, vm.tiktok short link, @user, or #hashtag — or any YouTube or public Instagram profile, video, or story URL.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">02. Preview &amp; Filter Unlimited</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Clean streams, slides &amp; audio
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Sort by plays or newest, preview watermark-free TikToks and slideshows, pick YouTube resolutions up to 4K, or extract MP3 audio tracks.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">03. Save Single File or ZIP</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Organized folders + CSV/JSON
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Download single MP4s/MP3s immediately or let our concurrent server engine bundle entire accounts, playlists, and spreadsheets into one ZIP.
            </p>
          </article>
        </div>
      </section>

      {/* Specialized Tools Grid */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="tools">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
              Every TikTok, YouTube &amp; Instagram tool in one studio
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Jump directly into any platform or format workflow.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-4">
            <button
              type="button"
              onClick={() => onNavigate('/tiktok-downloader')}
              className="inline-flex items-center gap-1.5 text-sm font-semibold accent-text hover:underline"
            >
              <span>TikTok Studio</span>
              <ArrowRight className="h-4 w-4" />
            </button>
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
              Built for fast, watermark-free bulk archiving
            </h2>
            <p className="text-sm leading-relaxed text-[var(--text-secondary)]">
              Powered by multi-account Apify token failover, clean source-stream extraction for TikTok without watermarks, DASH muxing for YouTube 4K, and a concurrent ZIP pipeline.
            </p>
            <div className="space-y-3 pt-2 text-sm text-[var(--text-secondary)]">
              <div className="flex items-start gap-2.5">
                <Zap className="mt-0.5 h-4 w-4 shrink-0 accent-text" />
                <span>Parallel CDN fetching streams watermark-free TikTok MP4s, slideshows, YouTube 4K, and Instagram media into one ZIP.</span>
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
