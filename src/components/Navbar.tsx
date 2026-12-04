import { ChevronDown, Download, Menu, X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';

interface NavbarProps {
  currentPath: string;
  onNavigate: (path: string) => void;
}

const TOOL_ITEMS = [
  { path: '/instagram-downloader', label: 'Instagram Bulk Downloader', group: 'Instagram' },
  { path: '/instagram-reels-downloader', label: 'Instagram Reels Downloader', group: 'Instagram' },
  { path: '/instagram-story-downloader', label: 'Stories & Highlights', group: 'Instagram' },
  { path: '/instagram-carousel-downloader', label: 'Carousel Downloader', group: 'Instagram' },
  { path: '/instagram-profile-picture-downloader', label: 'HD Profile Picture', group: 'Instagram' },
  { path: '/instagram-scraper', label: 'Instagram CSV / JSON Scraper', group: 'Instagram' },
  { path: '/youtube-downloader', label: 'YouTube Video & 4K Downloader', group: 'YouTube' },
  { path: '/youtube-shorts-downloader', label: 'YouTube Shorts Downloader', group: 'YouTube' },
  { path: '/youtube-playlist-downloader', label: 'YouTube Playlist & Channel', group: 'YouTube' },
  { path: '/youtube-mp3-extractor', label: 'YouTube to MP3 / M4A Audio', group: 'YouTube' },
];

export function Navbar({ currentPath, onNavigate }: NavbarProps) {
  const [toolsOpen, setToolsOpen] = useState(false);
  const [mobileOpen, setMobileOpen] = useState(false);
  const dropdownRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const handleClickOutside = (e: MouseEvent) => {
      if (dropdownRef.current && !dropdownRef.current.contains(e.target as Node)) {
        setToolsOpen(false);
      }
    };
    document.addEventListener('mousedown', handleClickOutside);
    return () => document.removeEventListener('mousedown', handleClickOutside);
  }, []);

  const handleLink = (path: string) => {
    setToolsOpen(false);
    setMobileOpen(false);
    onNavigate(path);
  };

  const isInstagramRoute = currentPath.startsWith('/instagram-');
  const isYouTubeRoute = currentPath.startsWith('/youtube-');

  return (
    <header className="sticky top-0 z-40 border-b border-[var(--border-hairline)] bg-[var(--bg-surface)]/95 backdrop-blur-md">
      <div className="mx-auto flex h-16 max-w-6xl items-center justify-between gap-8 px-4 sm:px-6">
        {/* Zone 1: Single-line Brand Wordmark */}
        <button
          type="button"
          onClick={() => handleLink('/')}
          className="flex shrink-0 items-center gap-2.5 text-left whitespace-nowrap focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[var(--accent)]"
        >
          <span className="accent-gradient-bg flex h-8 w-8 items-center justify-center rounded-lg text-white shadow-sm">
            <Download className="h-4 w-4" strokeWidth={2.4} />
          </span>
          <span className="font-display text-base font-bold tracking-tight text-[var(--text-primary)]">
            Media<span className="accent-text">Bulk</span>Archiver
          </span>
        </button>

        {/* Zone 2: Concise single-line nav links */}
        <nav className="hidden items-center gap-6 md:flex" aria-label="Primary navigation">
          <button
            type="button"
            onClick={() => handleLink('/')}
            className={`whitespace-nowrap shrink-0 text-sm font-medium transition-colors ${
              currentPath === '/' ? 'accent-text' : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Home
          </button>
          <button
            type="button"
            onClick={() => handleLink('/instagram-downloader')}
            className={`whitespace-nowrap shrink-0 text-sm font-medium transition-colors ${
              isInstagramRoute && currentPath !== '/instagram-scraper'
                ? 'accent-text'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            Instagram
          </button>
          <button
            type="button"
            onClick={() => handleLink('/youtube-downloader')}
            className={`whitespace-nowrap shrink-0 text-sm font-medium transition-colors ${
              isYouTubeRoute
                ? 'accent-text'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            YouTube
          </button>
          <div className="relative" ref={dropdownRef}>
            <button
              type="button"
              onClick={() => setToolsOpen((v) => !v)}
              aria-expanded={toolsOpen}
              className="flex items-center gap-1 whitespace-nowrap shrink-0 text-sm font-medium text-[var(--text-secondary)] transition-colors hover:text-[var(--text-primary)]"
            >
              <span>Tools</span>
              <ChevronDown className={`h-3.5 w-3.5 transition-transform ${toolsOpen ? 'rotate-180' : ''}`} />
            </button>
            {toolsOpen && (
              <div className="surface-card absolute left-1/2 top-full mt-3 w-64 -translate-x-1/2 rounded-xl p-1.5 shadow-lg">
                <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  Instagram
                </p>
                {TOOL_ITEMS.filter((t) => t.group === 'Instagram').map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleLink(item.path)}
                    className={`block w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium transition-colors ${
                      currentPath === item.path
                        ? 'accent-soft-bg accent-text'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
                <div className="my-1.5 border-t border-[var(--border-hairline)]" />
                <p className="px-3 py-1 text-[10px] font-semibold uppercase tracking-wider text-[var(--text-muted)]">
                  YouTube
                </p>
                {TOOL_ITEMS.filter((t) => t.group === 'YouTube').map((item) => (
                  <button
                    key={item.path}
                    type="button"
                    onClick={() => handleLink(item.path)}
                    className={`block w-full rounded-lg px-3 py-1.5 text-left text-xs font-medium transition-colors ${
                      currentPath === item.path
                        ? 'accent-soft-bg accent-text'
                        : 'text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]'
                    }`}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button
            type="button"
            onClick={() => handleLink('/instagram-scraper')}
            className={`whitespace-nowrap shrink-0 text-sm font-medium transition-colors ${
              currentPath === '/instagram-scraper'
                ? 'accent-text'
                : 'text-[var(--text-secondary)] hover:text-[var(--text-primary)]'
            }`}
          >
            CSV Scraper
          </button>
        </nav>

        {/* Zone 3: Single primary action + mobile menu trigger */}
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            onClick={() => handleLink(isYouTubeRoute ? '/youtube-downloader' : '/instagram-downloader')}
            className="accent-btn hidden whitespace-nowrap shrink-0 rounded-lg px-4 py-2 text-sm font-semibold sm:inline-flex"
          >
            Bulk Download
          </button>
          <button
            type="button"
            onClick={() => setMobileOpen((v) => !v)}
            aria-label="Toggle navigation menu"
            className="inline-flex h-10 w-10 items-center justify-center rounded-lg border border-[var(--border-hairline)] text-[var(--text-primary)] md:hidden"
          >
            {mobileOpen ? <X className="h-5 w-5" /> : <Menu className="h-5 w-5" />}
          </button>
        </div>
      </div>

      {/* Mobile Navigation Drawer */}
      {mobileOpen && (
        <div className="border-t border-[var(--border-hairline)] bg-[var(--bg-surface)] px-4 py-3 md:hidden">
          <div className="flex flex-col gap-1">
            <button
              type="button"
              onClick={() => handleLink('/')}
              className="rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
            >
              Home
            </button>
            {TOOL_ITEMS.map((item) => (
              <button
                key={item.path}
                type="button"
                onClick={() => handleLink(item.path)}
                className="rounded-lg px-3 py-2 text-left text-sm font-medium text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                {item.label}
              </button>
            ))}
          </div>
        </div>
      )}
    </header>
  );
}
