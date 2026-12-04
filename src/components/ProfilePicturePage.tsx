import { ArrowRight, CheckCircle2, Download, Loader2, Search, User } from 'lucide-react';
import { FormEvent, useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type { InstagramMediaItem, InstagramProfile } from '../types/instagram';

interface ProfilePicturePageProps {
  onOpenBulkDownloader: (username: string, prefetched?: { profile: InstagramProfile; items: InstagramMediaItem[] }) => void;
  onToast: (message: string, tone?: 'info' | 'success' | 'error') => void;
}

export function ProfilePicturePage({ onOpenBulkDownloader, onToast }: ProfilePicturePageProps) {
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState('');
  const [profile, setProfile] = useState<InstagramProfile | null>(null);
  const [initialPosts, setInitialPosts] = useState<InstagramMediaItem[]>([]);

  const handleSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!input.trim() || loading) return;

    setLoading(true);
    setError('');
    try {
      const res = await fetch('/api/v1/instagram/profile', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ username: input.trim() }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Could not load profile.');
      }
      setProfile(data.profile);
      setInitialPosts(data.initialPosts || []);
      onToast(`Loaded @${data.profile.username}`, 'success');
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Something went wrong.';
      setError(msg);
      onToast(msg, 'error');
    } finally {
      setLoading(false);
    }
  };

  const picUrl = profile?.profilePicUrlHd || profile?.profilePicUrl || '';

  return (
    <div className="mx-auto max-w-4xl px-4 py-12 sm:px-6">
      <div className="text-center">
        <p className="text-xs font-semibold uppercase tracking-wider accent-text">HD Avatar &amp; Profile Inspector</p>
        <h1 className="mt-2 font-display text-3xl font-bold tracking-tight text-[var(--text-primary)] sm:text-4xl">
          Instagram Profile Picture Downloader
        </h1>
        <p className="mx-auto mt-3 max-w-xl text-sm text-[var(--text-secondary)]">
          View and download any public Instagram profile picture in full HD resolution, inspect live stats, or load every post into the bulk downloader.
        </p>
      </div>

      <form onSubmit={handleSubmit} className="surface-card mx-auto mt-8 flex max-w-2xl flex-col gap-2 rounded-2xl p-2 sm:flex-row sm:items-center">
        <div className="flex flex-1 items-center gap-2.5 px-3">
          <Search className="h-4 w-4 shrink-0 text-[var(--text-muted)]" />
          <input
            type="text"
            value={input}
            onChange={(e) => setInput(e.target.value)}
            placeholder="Paste @username or instagram.com/username"
            className="w-full bg-transparent py-2.5 text-sm text-[var(--text-primary)] placeholder:text-[var(--text-muted)] focus:outline-none"
          />
        </div>
        <button
          type="submit"
          disabled={loading || !input.trim()}
          className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : <User className="h-4 w-4" />}
          <span>{loading ? 'Loading…' : 'Get HD Picture'}</span>
        </button>
      </form>

      {error && (
        <p className="mx-auto mt-3 max-w-2xl rounded-xl border border-red-300 bg-red-50 px-4 py-2.5 text-sm text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
          {error}
        </p>
      )}

      {profile && (
        <div className="surface-card mx-auto mt-10 max-w-2xl overflow-hidden rounded-2xl p-6">
          <div className="flex flex-col items-center gap-6 sm:flex-row sm:items-start">
            <div className="h-44 w-44 shrink-0 overflow-hidden rounded-2xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)]">
              {picUrl ? (
                <img
                  src={proxyMediaUrl(picUrl)}
                  alt={`${profile.username} HD avatar`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              ) : (
                <div className="flex h-full w-full items-center justify-center text-[var(--text-muted)]">
                  <User className="h-12 w-12" />
                </div>
              )}
            </div>

            <div className="flex-1 text-center sm:text-left">
              <div className="flex items-center justify-center gap-2 sm:justify-start">
                <h2 className="font-display text-xl font-bold text-[var(--text-primary)]">
                  {profile.fullName || profile.username}
                </h2>
                {profile.isVerified && <CheckCircle2 className="h-5 w-5 accent-text" />}
              </div>
              <p className="text-sm text-[var(--text-muted)]">@{profile.username}</p>

              <div className="mt-4 flex justify-center gap-6 border-y border-[var(--border-hairline)] py-3 text-sm tabular-nums sm:justify-start">
                <div>
                  <span className="font-bold text-[var(--text-primary)]">{formatCount(profile.postsCount)}</span>{' '}
                  <span className="text-[var(--text-muted)]">posts</span>
                </div>
                <div>
                  <span className="font-bold text-[var(--text-primary)]">{formatCount(profile.followersCount)}</span>{' '}
                  <span className="text-[var(--text-muted)]">followers</span>
                </div>
                <div>
                  <span className="font-bold text-[var(--text-primary)]">{formatCount(profile.followingCount)}</span>{' '}
                  <span className="text-[var(--text-muted)]">following</span>
                </div>
              </div>

              {profile.biography && (
                <p className="mt-3 whitespace-pre-wrap text-xs leading-relaxed text-[var(--text-secondary)]">
                  {profile.biography}
                </p>
              )}

              <div className="mt-5 flex flex-wrap justify-center gap-3 sm:justify-start">
                {picUrl && (
                  <a
                    href={proxyDownloadUrl(picUrl, `${profile.username}_profile_pic_hd.jpg`)}
                    download={`${profile.username}_profile_pic_hd.jpg`}
                    className="accent-btn inline-flex items-center gap-2 rounded-xl px-4 py-2.5 text-sm font-semibold"
                  >
                    <Download className="h-4 w-4" />
                    <span>Download HD Picture</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => onOpenBulkDownloader(profile.username, { profile, items: initialPosts })}
                  className="inline-flex items-center gap-2 rounded-xl border border-[var(--border-hairline)] px-4 py-2.5 text-sm font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
                >
                  <span>Download All {profile.postsCount ? formatCount(profile.postsCount) : ''} Posts</span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
