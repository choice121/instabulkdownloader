import {
  ArrowRight,
  CircleDashed,
  Download,
  FileArchive,
  FileSpreadsheet,
  Film,
  Image as ImageIcon,
  Layers,
  Link2,
  ShieldCheck,
  Sparkles,
  UserCircle2,
  Zap,
} from 'lucide-react';
import { FormEvent, useState } from 'react';
import type { ColorMode, ThemeId } from '../types/instagram';
import { ThemeControls } from './ThemeControls';

interface HomePageProps {
  onLaunchSearch: (query: string) => void;
  onNavigate: (path: string) => void;
  theme: ThemeId;
  mode: ColorMode;
  onThemeChange: (t: ThemeId) => void;
  onModeToggle: () => void;
}

const TOOL_CARDS = [
  {
    path: '/instagram-downloader',
    title: 'Bulk Profile Downloader',
    desc: 'Load an entire profile and download unlimited posts, videos, and carousels in one ZIP.',
    icon: Layers,
  },
  {
    path: '/instagram-reels-downloader',
    title: 'Reels Downloader',
    desc: 'Save MP4 Instagram Reels with original audio and zero watermarks in bulk.',
    icon: Film,
  },
  {
    path: '/instagram-story-downloader',
    title: 'Stories & Highlights',
    desc: 'Archive active 24-hour stories and permanent profile highlights by username or link.',
    icon: CircleDashed,
  },
  {
    path: '/instagram-carousel-downloader',
    title: 'Carousel Downloader',
    desc: 'Preview and grab every slide from multi-photo and multi-video carousel posts.',
    icon: FileArchive,
  },
  {
    path: '/instagram-profile-picture-downloader',
    title: 'HD Profile Picture',
    desc: 'View and save any Instagram avatar at maximum original resolution.',
    icon: UserCircle2,
  },
  {
    path: '/instagram-scraper',
    title: 'CSV & JSON Metadata Scraper',
    desc: 'Export captions, likes, comment counts, dates, and media links to Excel or Sheets.',
    icon: FileSpreadsheet,
  },
];

const FAQS = [
  {
    q: 'Do I need an account, login, or credits?',
    a: 'No. Every tool is completely free and unlimited—no signup, no Instagram password, and no credit limits. Paste a username or URL and download immediately.',
  },
  {
    q: 'What links and inputs are supported?',
    a: 'You can enter any public @username, full profile URL (instagram.com/username), single post URL (/p/...), Reel URL (/reel/...), or Story URL (/stories/username/...).',
  },
  {
    q: 'Can I download Stories, Reels, Videos, and Carousels?',
    a: 'Yes. Switch between Posts, Reels, Stories, and Highlights inside the workspace, filter by Photos, Videos, or Carousels, and bundle everything into one organized ZIP.',
  },
  {
    q: 'How are files packaged and named?',
    a: 'All selected media is downloaded concurrently in full original quality and organized cleanly into folders (photos/, videos/, reels/, carousels/, stories/) with optional metadata.json and metadata.csv.',
  },
];

export function HomePage({
  onLaunchSearch,
  onNavigate,
  theme,
  mode,
  onThemeChange,
  onModeToggle,
}: HomePageProps) {
  const [heroInput, setHeroInput] = useState('');

  const handleSubmit = (e: FormEvent) => {
    e.preventDefault();
    if (!heroInput.trim()) return;
    onLaunchSearch(heroInput.trim());
  };

  return (
    <div className="space-y-20 pb-20">
      {/* Hero Section */}
      <section className="border-b border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-16 sm:px-6 lg:py-24">
        <div className="mx-auto max-w-4xl text-center">
          <p className="text-xs font-semibold uppercase tracking-wider accent-text">
            Free · Unlimited · No Login Required
          </p>
          <h1 className="mt-3 font-display text-4xl font-extrabold tracking-tight text-[var(--text-primary)] [text-wrap:balance] sm:text-5xl">
            Instagram bulk downloader — <span className="accent-text">save an entire profile in one click</span>
          </h1>
          <p className="mx-auto mt-4 max-w-2xl text-base leading-relaxed text-[var(--text-secondary)]">
            Posts, reels, videos, carousels, stories, and highlights in full original quality. Paste any @username or Instagram link and download unlimited items as a single organized ZIP.
          </p>

          <form
            onSubmit={handleSubmit}
            className="surface-subtle mx-auto mt-8 flex max-w-2xl flex-col gap-2 rounded-2xl p-2 shadow-sm sm:flex-row sm:items-center"
          >
            <div className="flex flex-1 items-center gap-2.5 px-3">
              <Link2 className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
              <input
                type="text"
                value={heroInput}
                onChange={(e) => setHeroInput(e.target.value)}
                placeholder="Paste profile URL, @username, or post / reel link"
                aria-label="Instagram profile URL or username"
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
              <ImageIcon className="h-3.5 w-3.5 accent-text" /> Photos
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Film className="h-3.5 w-3.5 accent-text" /> Reels &amp; Videos
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <Layers className="h-3.5 w-3.5 accent-text" /> Carousels
            </span>
            <span aria-hidden="true">·</span>
            <span className="inline-flex items-center gap-1.5">
              <CircleDashed className="h-3.5 w-3.5 accent-text" /> Stories &amp; Highlights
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
            No extensions, no passwords, and no post limits.
          </p>
        </div>

        <div className="mt-10 grid gap-6 md:grid-cols-3">
          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">01. Paste Username or Link</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Instant profile &amp; URL detection
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Drop any public @username, profile link, reel URL, or story link into the bar above to load its media immediately.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">02. Select Unlimited Content</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Filter &amp; preview before saving
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Switch between Posts, Reels, Stories, and Highlights. Inspect carousel slides in the lightbox, select any number of posts, or hit Select All.
            </p>
          </article>

          <article className="surface-card rounded-2xl p-6">
            <p className="font-mono text-xs font-semibold accent-text">03. Download Organized ZIP</p>
            <h3 className="mt-2 font-display text-lg font-bold text-[var(--text-primary)]">
              Full resolution + CSV/JSON metadata
            </h3>
            <p className="mt-2 text-sm leading-relaxed text-[var(--text-secondary)]">
              Our parallel server engine packages every selected photo, video, and carousel slide into a clean ZIP archive with optional captions and CSV spreadsheets.
            </p>
          </article>
        </div>
      </section>

      {/* Specialized Tools Grid */}
      <section className="mx-auto max-w-6xl px-4 sm:px-6" id="tools">
        <div className="flex flex-col justify-between gap-4 sm:flex-row sm:items-end">
          <div>
            <h2 className="font-display text-2xl font-bold tracking-tight text-[var(--text-primary)] sm:text-3xl">
              Every Instagram downloader tool in one workspace
            </h2>
            <p className="mt-2 text-sm text-[var(--text-secondary)]">
              Jump directly into any specialized format mode.
            </p>
          </div>
          <button
            type="button"
            onClick={() => onNavigate('/instagram-downloader')}
            className="inline-flex items-center gap-1.5 text-sm font-semibold accent-text hover:underline"
          >
            <span>Open Full Downloader</span>
            <ArrowRight className="h-4 w-4" />
          </button>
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
                  <div className="accent-soft-bg accent-text inline-flex h-10 w-10 items-center justify-center rounded-xl">
                    <Icon className="h-5 w-5" />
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
              Backed by multi-account Apify token failover and a concurrent ZIP streaming pipeline, the downloader keeps running smoothly across large profiles, reels, and active stories.
            </p>
            <div className="space-y-3 pt-2 text-sm text-[var(--text-secondary)]">
              <div className="flex items-start gap-2.5">
                <Zap className="mt-0.5 h-4 w-4 shrink-0 accent-text" />
                <span>Parallel CDN fetching streams photos and MP4 videos straight into one ZIP archive.</span>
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
