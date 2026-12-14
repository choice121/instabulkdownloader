import type { PlatformType } from '../types/instagram';

export function proxyMediaUrl(url?: string): string {
  if (!url) return '';
  if (url.startsWith('/api/')) return url;
  return `/api/v1/image_proxy?url=${encodeURIComponent(url)}`;
}

export function proxyDownloadUrl(url: string, filename: string): string {
  if (url.startsWith('/api/')) {
    const [pathPart, queryPart = ''] = url.split('?');
    const params = new URLSearchParams(queryPart);
    params.set('download', '1');
    params.set('filename', filename);
    return `${pathPart}?${params.toString()}`;
  }
  return `/api/v1/image_proxy?url=${encodeURIComponent(url)}&download=1&filename=${encodeURIComponent(filename)}`;
}

export function detectPlatformFromInput(value: string): PlatformType | null {
  const s = value.toLowerCase();
  if (s.includes('tiktok.com') || s.includes('vm.tiktok.com') || s.includes('vt.tiktok.com')) return 'tiktok';
  if (s.includes('youtube.com') || s.includes('youtu.be')) return 'youtube';
  if (s.includes('instagram.com') || s.includes('instagr.am')) return 'instagram';
  return null;
}

export function formatCount(value: number | null | undefined): string {
  if (value === null || value === undefined) return 'Hidden';
  if (value >= 1_000_000) return `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M`;
  if (value >= 1_000) return `${(value / 1_000).toFixed(1).replace(/\.0$/, '')}K`;
  return value.toLocaleString('en-US');
}

export function formatBytes(bytes: number): string {
  if (!bytes || bytes <= 0) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  let idx = 0;
  let val = bytes;
  while (val >= 1024 && idx < units.length - 1) {
    val /= 1024;
    idx += 1;
  }
  return `${val.toFixed(idx === 0 ? 0 : 1)} ${units[idx]}`;
}

export function formatSpeed(bps: number): string {
  if (!bps || bps <= 0) return '0 KB/s';
  return `${formatBytes(bps)}/s`;
}

export function formatRelativeTime(timestampMs: number): string {
  const diffSecs = Math.max(0, Math.floor((Date.now() - timestampMs) / 1000));
  if (diffSecs < 60) return 'just now';
  const mins = Math.floor(diffSecs / 60);
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  const days = Math.floor(hrs / 24);
  if (days < 30) return `${days}d ago`;
  return new Date(timestampMs).toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
}

export function cleanHandlePreview(raw: string): string {
  const s = raw.trim();
  const postMatch = s.match(/(?:instagram\.com|instagr\.am)\/(?:[A-Za-z0-9._]+\/)?(p|reel|reels|tv)\/([A-Za-z0-9_-]+)/i);
  if (postMatch) return postMatch[2];
  const profMatch = s.match(/(?:instagram\.com|instagr\.am)\/([A-Za-z0-9._]+)/i);
  if (profMatch) return profMatch[1];
  return s.replace(/^@+/, '').replace(/\/+$/, '');
}
