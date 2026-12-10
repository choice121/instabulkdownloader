import { cleanHandlePreview, detectPlatformFromInput } from './format';
import type { HistoryEntry, PlatformType, RecentPastedLink } from '../types/instagram';

const RECENT_PASTED_LINKS_KEY = 'mba-recent-pasted-links-v1';
const MAX_RECENT_LINKS = 20;

const URL_EXTRACT_RE =
  /(?:https?:\/\/[^\s<>"'`]+|(?:www\.)?(?:instagram\.com|instagr\.am|youtube\.com|youtu\.be|vm\.tiktok\.com|vt\.tiktok\.com|tiktok\.com)\/[^\s<>"'`]+)/gi;

function normalizeSocialUrl(raw: string): { url: string; platform: PlatformType } | null {
  const cleaned = raw.trim().replace(/[.,;:!?)\]}'"]+$/g, '');
  if (!cleaned) return null;
  const withScheme = /^https?:\/\//i.test(cleaned) ? cleaned : `https://${cleaned}`;
  const platform = detectPlatformFromInput(withScheme);
  if (!platform) return null;

  try {
    const parsed = new URL(withScheme);
    if (!parsed.hostname || !parsed.hostname.includes('.')) return null;
    return { url: parsed.toString(), platform };
  } catch {
    return null;
  }
}

function dedupeKey(url: string): string {
  try {
    const u = new URL(url);
    return `${u.hostname.replace(/^www\./, '').toLowerCase()}${u.pathname.replace(/\/+$/, '')}${u.search}`;
  } catch {
    return url.trim().replace(/\/+$/, '').toLowerCase();
  }
}

export function buildSocialLinkLabel(url: string, platform: PlatformType): string {
  try {
    const parsed = new URL(url);
    const parts = parsed.pathname.split('/').filter(Boolean);

    if (platform === 'instagram') {
      const handle = cleanHandlePreview(url);
      if (/\/(reel|reels)\//i.test(parsed.pathname)) {
        return handle ? `IG Reel · ${handle}` : 'Instagram Reel';
      }
      if (/\/(p|tv)\//i.test(parsed.pathname)) {
        return handle ? `IG Post · ${handle}` : 'Instagram Post';
      }
      if (/\/stories\//i.test(parsed.pathname)) {
        return parts[1] ? `IG Story · @${parts[1]}` : 'Instagram Story';
      }
      return handle ? `@${handle.replace(/^@+/, '')}` : parsed.hostname;
    }

    if (platform === 'tiktok') {
      const userPart = parts.find((p) => p.startsWith('@'));
      if (userPart && parts.includes('video')) {
        return `${userPart} · TikTok video`;
      }
      if (userPart) {
        return `${userPart} · TikTok`;
      }
      return `${parsed.hostname}/${parts.join('/')}`.slice(0, 48);
    }

    if (platform === 'youtube') {
      if (parsed.pathname.includes('/shorts/') && parts[1]) {
        return `YouTube Short · ${parts[1]}`;
      }
      const vParam = parsed.searchParams.get('v');
      if (vParam) {
        return `YouTube Video · ${vParam}`;
      }
      const listParam = parsed.searchParams.get('list');
      if (listParam) {
        return `YouTube Playlist · ${listParam}`;
      }
      const handlePart = parts.find((p) => p.startsWith('@'));
      if (handlePart) {
        return `${handlePart} · YouTube`;
      }
      return `${parsed.hostname}${parsed.pathname}`.slice(0, 48);
    }
  } catch {
    // fallback below
  }
  return url.slice(0, 48);
}

export function extractSocialLinksFromText(text: string): Array<{
  url: string;
  platform: PlatformType;
  label: string;
}> {
  if (!text || !text.trim()) return [];
  const matches = text.match(URL_EXTRACT_RE) || [];
  const seen = new Set<string>();
  const results: Array<{ url: string; platform: PlatformType; label: string }> = [];

  for (const raw of matches) {
    const normalized = normalizeSocialUrl(raw);
    if (!normalized) continue;
    const key = dedupeKey(normalized.url);
    if (seen.has(key)) continue;
    seen.add(key);
    results.push({
      url: normalized.url,
      platform: normalized.platform,
      label: buildSocialLinkLabel(normalized.url, normalized.platform),
    });
  }

  return results;
}

function saveRecentPastedLinks(links: RecentPastedLink[]): RecentPastedLink[] {
  const sliced = links.slice(0, MAX_RECENT_LINKS);
  try {
    localStorage.setItem(RECENT_PASTED_LINKS_KEY, JSON.stringify(sliced));
  } catch {
    // ignore storage errors
  }
  return sliced;
}

export function loadRecentPastedLinks(): RecentPastedLink[] {
  try {
    const raw = localStorage.getItem(RECENT_PASTED_LINKS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is RecentPastedLink =>
          Boolean(item) &&
          typeof item.url === 'string' &&
          typeof item.platform === 'string' &&
          typeof item.pastedAt === 'number'
      )
      .slice(0, MAX_RECENT_LINKS);
  } catch {
    return [];
  }
}

export function mergeLinksIntoRecentPasted(
  incoming: Array<{ url: string; platform: PlatformType; label?: string; pastedAt?: number }>,
  existing?: RecentPastedLink[]
): RecentPastedLink[] {
  const base = existing ?? loadRecentPastedLinks();
  if (incoming.length === 0) return base;

  const byKey = new Map<string, RecentPastedLink>();
  for (const item of base) {
    byKey.set(dedupeKey(item.url), item);
  }

  const now = Date.now();
  incoming.forEach((item, idx) => {
    const normalized = normalizeSocialUrl(item.url);
    if (!normalized) return;
    const key = dedupeKey(normalized.url);
    const prev = byKey.get(key);
    const timestamp = item.pastedAt ?? now + (incoming.length - idx);
    byKey.set(key, {
      url: normalized.url,
      platform: normalized.platform,
      label: item.label || buildSocialLinkLabel(normalized.url, normalized.platform),
      pastedAt: prev ? Math.max(prev.pastedAt, timestamp) : timestamp,
    });
  });

  const sorted = Array.from(byKey.values()).sort((a, b) => b.pastedAt - a.pastedAt);
  return saveRecentPastedLinks(sorted);
}

export function recordPastedLinksFromText(text: string, existing?: RecentPastedLink[]): {
  links: RecentPastedLink[];
  detectedCount: number;
  firstDetected: RecentPastedLink | null;
} {
  const extracted = extractSocialLinksFromText(text);
  const current = existing ?? loadRecentPastedLinks();
  if (extracted.length === 0) {
    return { links: current, detectedCount: 0, firstDetected: null };
  }
  const now = Date.now();
  const next = mergeLinksIntoRecentPasted(
    extracted.map((e, i) => ({
      ...e,
      pastedAt: now + (extracted.length - i),
    })),
    current
  );
  return {
    links: next,
    detectedCount: extracted.length,
    firstDetected: next[0] || null,
  };
}

export function seedPastedLinksFromHistory(
  history: HistoryEntry[],
  existing?: RecentPastedLink[]
): RecentPastedLink[] {
  const current = existing ?? loadRecentPastedLinks();
  const seen = new Set(current.map((item) => dedupeKey(item.url)));
  const candidates: Array<{ url: string; platform: PlatformType; label: string; pastedAt: number }> = [];

  for (const entry of history) {
    const extracted = extractSocialLinksFromText(entry.query);
    for (const link of extracted) {
      const key = dedupeKey(link.url);
      if (seen.has(key)) continue;
      seen.add(key);
      candidates.push({
        url: link.url,
        platform: link.platform,
        label: entry.username ? `@${entry.username} · ${link.label}` : link.label,
        pastedAt: entry.lastFetchedAt,
      });
    }
  }

  if (candidates.length === 0) return current;
  return mergeLinksIntoRecentPasted(candidates, current);
}

export function removeRecentPastedLink(url: string): RecentPastedLink[] {
  const targetKey = dedupeKey(url);
  const next = loadRecentPastedLinks().filter((item) => dedupeKey(item.url) !== targetKey);
  return saveRecentPastedLinks(next);
}

export function clearRecentPastedLinks(): RecentPastedLink[] {
  try {
    localStorage.removeItem(RECENT_PASTED_LINKS_KEY);
  } catch {
    // ignore
  }
  return [];
}
