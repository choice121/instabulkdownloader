import {
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Clock,
  Download,
  Eye,
  FileArchive,
  FileText,
  Heart,
  Image as ImageIcon,
  Loader2,
  MessageCircle,
  Music,
  Play,
  Share2,
} from 'lucide-react';
import { useEffect, useState } from 'react';
import { formatCount, proxyDownloadUrl, proxyMediaUrl } from '../lib/format';
import type {
  DownloadJobStatus,
  DownloadOptions,
  InstagramMediaItem,
  InstagramProfile,
  YouTubeFormat,
  YouTubeQuality,
} from '../types/instagram';

interface SinglePostViewProps {
  profile: InstagramProfile;
  item: InstagramMediaItem;
  onBrowseAllPosts: (target: string) => void;
  onStartJob: (items: InstagramMediaItem[], options: DownloadOptions) => Promise<void>;
  activeJob: DownloadJobStatus | null;
}

const YT_QUALITIES: Array<{ id: YouTubeQuality; label: string }> = [
  { id: '2160p', label: '2160p 4K' },
  { id: '1440p', label: '1440p QHD' },
  { id: '1080p', label: '1080p HD' },
  { id: '720p', label: '720p' },
  { id: '480p', label: '480p' },
  { id: '360p', label: '360p' },
];

const YT_FORMATS: Array<{ id: YouTubeFormat; label: string }> = [
  { id: 'mp4', label: 'MP4 Video' },
  { id: 'mp3', label: 'MP3 Audio' },
  { id: 'm4a', label: 'M4A Audio' },
  { id: 'webm', label: 'WebM' },
];

export function SinglePostView({
  profile,
  item,
  onBrowseAllPosts,
  onStartJob,
  activeJob,
}: SinglePostViewProps) {
  const isYouTube = item.platform === 'youtube';
  const isTikTok = item.platform === 'tiktok';

  const [slideIndex, setSlideIndex] = useState(0);
  const [scope, setScope] = useState<'all' | 'slide'>(item.slides.length > 1 ? 'all' : 'slide');
  const [quality, setQuality] = useState<'original' | 'hd'>('original');
  const [ytQuality, setYtQuality] = useState<YouTubeQuality>('1080p');
  const [ytFormat, setYtFormat] = useState<YouTubeFormat>('mp4');
  const [resolvedUrl, setResolvedUrl] = useState<string | null>(item.downloadUrl || item.videoUrl || null);
  const [resolving, setResolving] = useState(false);
  const [resolveError, setResolveError] = useState('');
  const [captionExpanded, setCaptionExpanded] = useState(false);
  const [activeTextTab, setActiveTextTab] = useState<'desc' | 'subs'>('desc');

  useEffect(() => {
    setResolvedUrl(item.downloadUrl || item.videoUrl || null);
    setResolveError('');
    setSlideIndex(0);
    setActiveTextTab('desc');
  }, [item.id, item.downloadUrl, item.videoUrl]);

  const hasSlides = !isYouTube && item.slides.length > 1;
  const activeSlide = !isYouTube && item.slides.length > 0 ? item.slides[slideIndex] || item.slides[0] : null;
  const isVideo = isYouTube
    ? Boolean(resolvedUrl)
    : isTikTok
      ? item.slides.length === 0 && Boolean(resolvedUrl || item.videoUrl)
      : activeSlide
        ? activeSlide.isVideo && Boolean(activeSlide.videoUrl)
        : item.type === 'video' && Boolean(item.videoUrl);

  const activeMediaUrl = isYouTube
    ? resolvedUrl || item.displayUrl
    : isTikTok
      ? item.slides.length > 0
        ? activeSlide?.displayUrl || item.displayUrl
        : resolvedUrl || item.videoUrl || item.displayUrl
      : activeSlide
        ? isVideo
          ? activeSlide.videoUrl!
          : activeSlide.displayUrl
        : isVideo
          ? item.videoUrl!
          : item.displayUrl;

  const cleanOwner = (item.channelName || profile.username || 'media').replace(/[^a-zA-Z0-9._-]+/g, '_');
  const directFileName = isYouTube
    ? `${cleanOwner}_${item.shortcode}_${ytQuality}.${ytFormat}`
    : isTikTok
      ? item.slides.length > 0
        ? `${cleanOwner}_${item.shortcode}_slide_${slideIndex + 1}.jpg`
        : `${cleanOwner}_${item.shortcode}_no_watermark.mp4`
      : `${cleanOwner}_${item.shortcode}${hasSlides ? `_slide_${slideIndex + 1}` : ''}.${isVideo ? 'mp4' : 'jpg'}`;

  const isAudioOutput = isYouTube && (ytFormat === 'mp3' || ytFormat === 'm4a');

  const resolveYouTubeStream = async (triggerDownload: boolean) => {
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch('/api/v1/youtube/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          item,
          quality: ytQuality,
          format: ytFormat,
        }),
      });
      const data = await res.json();
      if (!res.ok || !data.downloadUrl) {
        throw new Error(data.error || 'Could not extract stream. Try 720p or MP4.');
      }
      setResolvedUrl(data.downloadUrl);
      if (triggerDownload) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(data.downloadUrl, directFileName);
        a.download = directFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'Stream extraction failed.');
    } finally {
      setResolving(false);
    }
  };

  const resolveTikTokStream = async (triggerDownload: boolean) => {
    setResolving(true);
    setResolveError('');
    try {
      const res = await fetch('/api/v1/tiktok/resolve', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ item }),
      });
      const data = await res.json();
      if (!res.ok || !data.downloadUrl) {
        throw new Error(data.error || 'Could not extract clean TikTok stream.');
      }
      setResolvedUrl(data.downloadUrl);
      if (triggerDownload) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(data.downloadUrl, directFileName);
        a.download = directFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
      }
    } catch (err) {
      setResolveError(err instanceof Error ? err.message : 'TikTok extraction failed.');
    } finally {
      setResolving(false);
    }
  };

  const handleDownload = async () => {
    if (isYouTube) {
      if (resolvedUrl) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(resolvedUrl, directFileName);
        a.download = directFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      await resolveYouTubeStream(true);
      return;
    }

    if (isTikTok && item.slides.length === 0) {
      if (resolvedUrl) {
        const a = document.createElement('a');
        a.href = proxyDownloadUrl(resolvedUrl, directFileName);
        a.download = directFileName;
        document.body.appendChild(a);
        a.click();
        a.remove();
        return;
      }
      await resolveTikTokStream(true);
      return;
    }

    if (!hasSlides || scope === 'slide') {
      const a = document.createElement('a');
      a.href = proxyDownloadUrl(activeMediaUrl, directFileName);
      a.download = directFileName;
      document.body.appendChild(a);
      a.click();
      a.remove();
      return;
    }

    await onStartJob([item], {
      platform: item.platform,
      quality,
      organizeFolders: false,
      includeCaptions: true,
      includeMetadata: true,
      includeCsv: false,
      metadataOnly: false,
      zipName: `${profile.username}_${item.shortcode}`,
    });
  };

  const handleZipPackage = async () => {
    const itemWithUrl = resolvedUrl ? { ...item, downloadUrl: resolvedUrl, videoUrl: resolvedUrl } : item;
    await onStartJob([itemWithUrl], {
      platform: item.platform,
      quality: 'original',
      organizeFolders: true,
      includeCaptions: true,
      includeMetadata: true,
      includeCsv: true,
      metadataOnly: false,
      zipName: `${cleanOwner}_${item.shortcode}_bundle`,
      ytQuality,
      ytFormat,
      includeThumbnails: true,
      includeSubtitles: Boolean(item.subtitlesText),
      includeSounds: isTikTok && Boolean(item.audioUrl),
    });
  };

  const handleDownloadSrt = () => {
    if (!item.subtitlesText) return;
    const blob = new Blob([item.subtitlesText], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${cleanOwner}_${item.shortcode}.srt`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  };

  const isBusy = activeJob?.status === 'processing' || activeJob?.status === 'queued';

  return (
    <section className="mx-auto max-w-4xl space-y-6">
      <div className="surface-card overflow-hidden rounded-2xl">
        {/* Owner / Channel Header */}
        <div className="flex flex-wrap items-center justify-between gap-4 border-b border-[var(--border-hairline)] px-5 py-4">
          <div className="flex items-center gap-3">
            {profile.profilePicUrl ? (
              <img
                src={proxyMediaUrl(profile.profilePicUrl)}
                alt={profile.username}
                referrerPolicy="no-referrer"
                className="h-11 w-11 rounded-full border border-[var(--border-hairline)] object-cover"
              />
            ) : (
              <div className="accent-soft-bg accent-text flex h-11 w-11 items-center justify-center rounded-full font-display font-bold uppercase">
                {(item.channelName || profile.username).slice(0, 2)}
              </div>
            )}
            <div>
              <div className="flex items-center gap-1.5">
                <span className="font-display text-sm font-bold text-[var(--text-primary)]">
                  {item.channelName || profile.fullName || profile.username}
                </span>
                {profile.isVerified && (
                  <CheckCircle2 className="h-4 w-4 accent-text" aria-label="Verified" />
                )}
              </div>
              <p className="text-xs text-[var(--text-muted)]">
                {isYouTube ? (
                  <>
                    {item.source === 'short' ? 'YouTube Short' : 'YouTube Video'}
                    {item.duration ? ` · ${item.duration}` : ''}
                    {profile.subscribersCount ? ` · ${formatCount(profile.subscribersCount)} subscribers` : ''}
                  </>
                ) : isTikTok ? (
                  <>
                    @{profile.username} · {item.slides.length > 0 ? `TikTok Slideshow (${item.slides.length} slides)` : 'TikTok No-Watermark MP4'}
                    {item.duration ? ` · ${item.duration}` : ''}
                  </>
                ) : (
                  <>
                    @{profile.username} ·{' '}
                    {hasSlides
                      ? `Carousel (${item.slides.length} slides)`
                      : item.isReel
                        ? 'Reel'
                        : item.type === 'video'
                          ? 'Video'
                          : 'Photo'}
                  </>
                )}
              </p>
            </div>
          </div>

          <button
            type="button"
            onClick={() =>
              onBrowseAllPosts(
                isYouTube
                  ? item.channelUrl || profile.channelUrl || `@${profile.username}`
                  : isTikTok
                    ? `@${profile.username}`
                    : profile.username
              )
            }
            className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--border-hairline)] px-3.5 py-2 text-xs font-semibold text-[var(--text-primary)] transition hover:bg-[var(--bg-subtle)]"
          >
            <span>
              {isYouTube
                ? 'Browse channel videos'
                : isTikTok
                  ? `Browse all TikToks by @${profile.username}`
                  : `Browse all posts by @${profile.username}`}
            </span>
            <ArrowRight className="h-3.5 w-3.5" />
          </button>
        </div>

        {/* Media Stage */}
        <div className="relative flex min-h-[360px] items-center justify-center bg-black">
          {isYouTube ? (
            resolvedUrl ? (
              isAudioOutput ? (
                <div className="flex w-full flex-col items-center gap-5 p-8">
                  <img
                    src={proxyMediaUrl(item.displayUrl)}
                    alt={item.title || item.shortcode}
                    referrerPolicy="no-referrer"
                    className="max-h-72 rounded-xl object-contain shadow-lg"
                  />
                  <audio key={resolvedUrl} src={proxyMediaUrl(resolvedUrl)} controls className="w-full max-w-lg" />
                </div>
              ) : (
                <video
                  key={resolvedUrl}
                  src={proxyMediaUrl(resolvedUrl)}
                  poster={proxyMediaUrl(item.displayUrl)}
                  controls
                  playsInline
                  autoPlay
                  className="max-h-[540px] w-full object-contain"
                />
              )
            ) : (
              <div className="relative flex w-full items-center justify-center">
                <img
                  src={proxyMediaUrl(item.displayUrl)}
                  alt={item.title || item.shortcode}
                  referrerPolicy="no-referrer"
                  className="max-h-[540px] w-full object-contain opacity-90"
                />
                <button
                  type="button"
                  onClick={() => void resolveYouTubeStream(false)}
                  disabled={resolving}
                  className="absolute inline-flex items-center gap-2 rounded-full bg-black/80 px-6 py-3 text-sm font-semibold text-white shadow-xl transition hover:bg-black disabled:opacity-60"
                >
                  {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                  <span>{resolving ? `Preparing ${ytQuality} ${ytFormat.toUpperCase()}…` : 'Preview Stream'}</span>
                </button>
              </div>
            )
          ) : isTikTok && item.slides.length === 0 && !resolvedUrl ? (
            <div className="relative flex w-full items-center justify-center">
              <img
                src={proxyMediaUrl(item.displayUrl)}
                alt={item.caption || item.shortcode}
                referrerPolicy="no-referrer"
                className="max-h-[540px] w-full object-contain opacity-90"
              />
              <button
                type="button"
                onClick={() => void resolveTikTokStream(false)}
                disabled={resolving}
                className="absolute inline-flex items-center gap-2 rounded-full bg-black/80 px-6 py-3 text-sm font-semibold text-white shadow-xl transition hover:bg-black disabled:opacity-60"
              >
                {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Play className="h-4 w-4" />}
                <span>{resolving ? 'Extracting clean MP4…' : 'Load Watermark-Free MP4'}</span>
              </button>
            </div>
          ) : isVideo ? (
            <video
              key={activeMediaUrl}
              src={proxyMediaUrl(activeMediaUrl)}
              poster={proxyMediaUrl(activeSlide?.displayUrl || item.displayUrl)}
              controls
              playsInline
              className="max-h-[540px] w-full object-contain"
            />
          ) : (
            <img
              src={proxyMediaUrl(activeMediaUrl)}
              alt={item.caption || item.shortcode}
              referrerPolicy="no-referrer"
              className="max-h-[540px] w-full object-contain"
            />
          )}

          {hasSlides && (
            <>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.max(0, i - 1))}
                disabled={slideIndex === 0}
                aria-label="Previous slide"
                className="absolute left-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronLeft className="h-5 w-5" />
              </button>
              <button
                type="button"
                onClick={() => setSlideIndex((i) => Math.min(item.slides.length - 1, i + 1))}
                disabled={slideIndex >= item.slides.length - 1}
                aria-label="Next slide"
                className="absolute right-3 top-1/2 -translate-y-1/2 rounded-full bg-black/65 p-2 text-white transition hover:bg-black/85 disabled:opacity-30"
              >
                <ChevronRight className="h-5 w-5" />
              </button>
              <span className="absolute bottom-3 right-3 rounded-md bg-black/70 px-2.5 py-1 font-mono text-xs text-white tabular-nums">
                {slideIndex + 1} / {item.slides.length}
              </span>
            </>
          )}
        </div>

        {/* Carousel Thumbnails */}
        {hasSlides && (
          <div className="flex gap-2 overflow-x-auto border-b border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3">
            {item.slides.map((s, idx) => (
              <button
                key={s.id}
                type="button"
                onClick={() => setSlideIndex(idx)}
                className={`h-14 w-14 shrink-0 overflow-hidden rounded-lg border-2 transition ${
                  idx === slideIndex ? 'border-[var(--accent)]' : 'border-transparent opacity-70 hover:opacity-100'
                }`}
              >
                <img
                  src={proxyMediaUrl(s.displayUrl)}
                  alt={`Slide ${idx + 1}`}
                  referrerPolicy="no-referrer"
                  className="h-full w-full object-cover"
                />
              </button>
            ))}
          </div>
        )}

        {/* Title, Stats, Caption & Download Controls */}
        <div className="space-y-4 p-5">
          {isYouTube && item.title && (
            <h2 className="font-display text-lg font-bold text-[var(--text-primary)]">{item.title}</h2>
          )}

          <div className="flex flex-wrap items-center gap-5 text-xs font-medium text-[var(--text-secondary)] tabular-nums">
            {item.views ? (
              <span className="inline-flex items-center gap-1.5">
                <Eye className="h-4 w-4" />
                {formatCount(item.views)} {isTikTok ? 'plays' : 'views'}
              </span>
            ) : null}
            <span className="inline-flex items-center gap-1.5">
              <Heart className="h-4 w-4" />
              {formatCount(item.likes)} likes
            </span>
            <span className="inline-flex items-center gap-1.5">
              <MessageCircle className="h-4 w-4" />
              {formatCount(item.comments)} comments
            </span>
            {item.sharesCount ? (
              <span className="inline-flex items-center gap-1.5">
                <Share2 className="h-4 w-4" />
                {formatCount(item.sharesCount)} shares
              </span>
            ) : null}
            {item.duration && (
              <span className="inline-flex items-center gap-1.5">
                <Clock className="h-4 w-4" />
                {item.duration}
              </span>
            )}
          </div>

          {isTikTok && item.musicTitle && (
            <div className="flex items-center gap-2 text-xs text-[var(--text-secondary)]">
              <Music className="h-3.5 w-3.5 shrink-0 accent-text" />
              <span>
                Sound: <strong className="text-[var(--text-primary)]">{item.musicTitle}</strong>
                {item.musicAuthor ? ` — ${item.musicAuthor}` : ''}
              </span>
            </div>
          )}

          {(isYouTube || isTikTok) && item.subtitlesText && (
            <div className="flex gap-4 border-b border-[var(--border-hairline)] pb-2 text-xs font-semibold">
              <button
                type="button"
                onClick={() => setActiveTextTab('desc')}
                className={activeTextTab === 'desc' ? 'accent-text' : 'text-[var(--text-muted)]'}
              >
                Caption
              </button>
              <button
                type="button"
                onClick={() => setActiveTextTab('subs')}
                className={activeTextTab === 'subs' ? 'accent-text' : 'text-[var(--text-muted)]'}
              >
                Subtitles (.srt)
              </button>
            </div>
          )}

          {(activeTextTab === 'subs' && item.subtitlesText) ? (
            <pre className="max-h-48 overflow-y-auto whitespace-pre-wrap rounded-xl border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-3 font-mono text-xs text-[var(--text-secondary)]">
              {item.subtitlesText}
            </pre>
          ) : item.caption ? (
            <div>
              <p
                className={`whitespace-pre-wrap text-sm leading-relaxed text-[var(--text-secondary)] ${
                  captionExpanded ? '' : 'line-clamp-3'
                }`}
              >
                {item.caption}
              </p>
              {item.caption.length > 160 && (
                <button
                  type="button"
                  onClick={() => setCaptionExpanded((v) => !v)}
                  className="mt-1 text-xs font-semibold accent-text"
                >
                  {captionExpanded ? 'Show less' : 'Read full caption'}
                </button>
              )}
            </div>
          ) : null}

          {resolveError && (
            <div className="rounded-xl border border-red-300 bg-red-50 px-3.5 py-2.5 text-xs text-red-700 dark:border-red-900/60 dark:bg-red-950/40 dark:text-red-300">
              {resolveError}
            </div>
          )}

          {isYouTube ? (
            <div className="space-y-4 border-t border-[var(--border-hairline)] pt-4">
              <div className="grid gap-3 sm:grid-cols-2">
                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">Format</span>
                  <div className="flex flex-wrap gap-1.5">
                    {YT_FORMATS.map((f) => (
                      <button
                        key={f.id}
                        type="button"
                        onClick={() => {
                          setYtFormat(f.id);
                          setResolvedUrl(null);
                        }}
                        className={`rounded-lg border px-3 py-1.5 text-xs font-semibold transition ${
                          ytFormat === f.id
                            ? 'border-[var(--accent)] accent-soft-bg accent-text'
                            : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        {f.label}
                      </button>
                    ))}
                  </div>
                </div>

                <div className="space-y-1.5">
                  <span className="text-xs font-semibold text-[var(--text-primary)]">Resolution</span>
                  <div className="flex flex-wrap gap-1.5">
                    {YT_QUALITIES.map((q) => (
                      <button
                        key={q.id}
                        type="button"
                        disabled={isAudioOutput}
                        onClick={() => {
                          setYtQuality(q.id);
                          setResolvedUrl(null);
                        }}
                        className={`rounded-lg border px-2.5 py-1.5 text-xs font-semibold transition disabled:opacity-40 ${
                          ytQuality === q.id && !isAudioOutput
                            ? 'border-[var(--accent)] accent-soft-bg accent-text'
                            : 'border-[var(--border-hairline)] text-[var(--text-secondary)] hover:bg-[var(--bg-subtle)]'
                        }`}
                      >
                        {q.label}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
                <div className="flex flex-wrap gap-2">
                  {item.displayUrl && (
                    <a
                      href={proxyDownloadUrl(item.displayUrl, `${cleanOwner}_${item.shortcode}_thumb.jpg`)}
                      download={`${cleanOwner}_${item.shortcode}_thumb.jpg`}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <ImageIcon className="h-3.5 w-3.5" />
                      <span>HD Thumbnail</span>
                    </a>
                  )}
                  {item.subtitlesText && (
                    <button
                      type="button"
                      onClick={handleDownloadSrt}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                    >
                      <FileText className="h-3.5 w-3.5" />
                      <span>Subtitles (.srt)</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={handleZipPackage}
                    disabled={isBusy}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                  >
                    <FileArchive className="h-3.5 w-3.5" />
                    <span>Full ZIP Bundle</span>
                  </button>
                </div>

                <button
                  type="button"
                  onClick={handleDownload}
                  disabled={resolving || isBusy}
                  className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
                >
                  {resolving ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                  <span>
                    {resolving
                      ? 'Extracting Stream…'
                      : `Download ${ytFormat.toUpperCase()}${isAudioOutput ? '' : ` (${ytQuality})`}`}
                  </span>
                </button>
              </div>
            </div>
          ) : isTikTok ? (
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-[var(--border-hairline)] pt-4">
              <div className="flex flex-wrap gap-2">
                {item.audioUrl && (
                  <a
                    href={proxyDownloadUrl(item.audioUrl, `${cleanOwner}_${item.shortcode}_sound.mp3`)}
                    download={`${cleanOwner}_${item.shortcode}_sound.mp3`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <Music className="h-3.5 w-3.5" />
                    <span>Download Sound (MP3)</span>
                  </a>
                )}
                {item.displayUrl && (
                  <a
                    href={proxyDownloadUrl(item.displayUrl, `${cleanOwner}_${item.shortcode}_cover.jpg`)}
                    download={`${cleanOwner}_${item.shortcode}_cover.jpg`}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <ImageIcon className="h-3.5 w-3.5" />
                    <span>Cover JPG</span>
                  </a>
                )}
                {item.subtitlesText && (
                  <button
                    type="button"
                    onClick={handleDownloadSrt}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)]"
                  >
                    <FileText className="h-3.5 w-3.5" />
                    <span>Subtitles</span>
                  </button>
                )}
                <button
                  type="button"
                  onClick={handleZipPackage}
                  disabled={isBusy}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-[var(--border-hairline)] px-3.5 py-2.5 text-xs font-semibold text-[var(--text-primary)] hover:bg-[var(--bg-subtle)] disabled:opacity-50"
                >
                  <FileArchive className="h-3.5 w-3.5" />
                  <span>Full ZIP Bundle</span>
                </button>
              </div>

              <button
                type="button"
                onClick={handleDownload}
                disabled={resolving || isBusy}
                className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-2.5 text-sm font-semibold disabled:opacity-60"
              >
                {resolving || isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                <span>
                  {hasSlides && scope === 'all'
                    ? `Download All ${item.slides.length} Slides (.zip)`
                    : hasSlides
                      ? `Download Slide ${slideIndex + 1} (JPG)`
                      : resolving
                        ? 'Extracting Clean MP4…'
                        : 'Download No-Watermark MP4'}
                </span>
              </button>
            </div>
          ) : (
            <div className="flex flex-col gap-3 pt-2 sm:flex-row sm:items-center sm:justify-between">
              <div className="flex flex-wrap items-center gap-2">
                {hasSlides && (
                  <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                    <button
                      type="button"
                      onClick={() => setScope('all')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        scope === 'all' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      All {item.slides.length} slides (ZIP)
                    </button>
                    <button
                      type="button"
                      onClick={() => setScope('slide')}
                      className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                        scope === 'slide' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                      }`}
                    >
                      Slide {slideIndex + 1} only
                    </button>
                  </div>
                )}

                <div className="inline-flex rounded-lg border border-[var(--border-hairline)] bg-[var(--bg-subtle)] p-1">
                  <button
                    type="button"
                    onClick={() => setQuality('original')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      quality === 'original' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    Original Quality
                  </button>
                  <button
                    type="button"
                    onClick={() => setQuality('hd')}
                    className={`rounded-md px-3 py-1.5 text-xs font-medium transition ${
                      quality === 'hd' ? 'bg-[var(--bg-surface)] text-[var(--text-primary)] shadow-sm' : 'text-[var(--text-secondary)]'
                    }`}
                  >
                    HD
                  </button>
                </div>
              </div>

              <button
                type="button"
                onClick={handleDownload}
                disabled={isBusy}
                className="accent-btn inline-flex items-center justify-center gap-2 rounded-xl px-5 py-3 text-sm font-semibold disabled:opacity-60"
              >
                {isBusy ? <Loader2 className="h-4 w-4 animate-spin" /> : <Download className="h-4 w-4" />}
                <span>
                  {hasSlides && scope === 'all'
                    ? `Download All ${item.slides.length} Slides (.zip)`
                    : `Download ${isVideo ? 'Video (MP4)' : 'Photo (JPG)'}`}
                </span>
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  );
}
