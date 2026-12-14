import type { InstagramMediaItem } from '../types/instagram';

export interface PathTemplatePreset {
  id: string;
  label: string;
  template: string;
  example: string;
}

export const PATH_TEMPLATE_PRESETS: PathTemplatePreset[] = [
  {
    id: 'creator-type',
    label: 'Creator / Type / Date + Title',
    template: '{username}/{type}/{date}_{index}_{title}',
    example: 'natgeo/reels/2026-04-12_0001_ocean_waves.mp4',
  },
  {
    id: 'platform-creator',
    label: 'Platform / Creator / Date + ID',
    template: '{platform}/{username}/{date}_{shortcode}',
    example: 'tiktok/charli/2026-04-12_734819204.mp4',
  },
  {
    id: 'type-only',
    label: 'Type Folder / Numbered Title',
    template: '{type}/{index}_{date}_{title}',
    example: 'videos/0001_2026-04-12_keynote_highlights.mp4',
  },
  {
    id: 'flat-dated',
    label: 'Flat Dated Files (No Subfolders)',
    template: '{date}_{username}_{title}_{shortcode}',
    example: '2026-04-12_mkbhd_pixel_review_dQw4w9WgXcQ.mp4',
  },
];

export const DEFAULT_PATH_TEMPLATE = '{username}/{type}/{date}_{index}_{title}';

export function sanitizePathSegment(raw: string, fallback = 'media'): string {
  const cleaned = String(raw || fallback)
    .replace(/[<>:"/\\|?*\x00-\x1F]+/g, '_')
    .replace(/\s+/g, '_')
    .replace(/_+/g, '_')
    .replace(/^[._]+|[._]+$/g, '')
    .slice(0, 72);
  return cleaned || fallback;
}

export function resolveTypeBucket(item: InstagramMediaItem, isAudio = false): string {
  if (isAudio) return item.platform === 'tiktok' ? 'sounds' : 'audio';
  if (item.platform === 'youtube') {
    return item.source === 'short' ? 'shorts' : 'videos';
  }
  if (item.platform === 'tiktok') {
    if (item.slides.length > 0) return 'slideshows';
    return item.source === 'repost' ? 'reposts' : 'videos';
  }
  if (item.source === 'story') return 'stories';
  if (item.source === 'highlight') return item.highlightTitle ? `highlights/${sanitizePathSegment(item.highlightTitle, 'highlight')}` : 'highlights';
  if (item.isReel) return 'reels';
  if (item.type === 'carousel') return 'carousels';
  if (item.type === 'video') return 'videos';
  return 'photos';
}

export function buildArchiveRelativePath(
  item: InstagramMediaItem,
  index: number,
  ext: string,
  options: {
    template?: string;
    organizeFolders?: boolean;
    slideIndex?: number;
    suffix?: string;
    isAudio?: boolean;
    typeOverride?: string;
  } = {}
): string {
  const platform = item.platform || 'instagram';
  const username = sanitizePathSegment(item.ownerUsername || item.channelName || platform, platform);
  const date = item.timestamp ? item.timestamp.slice(0, 10) : 'undated';
  const shortcode = sanitizePathSegment(item.shortcode || item.id, 'item');
  const rawTitle = item.title || item.caption?.split('\n')[0] || shortcode;
  const title = sanitizePathSegment(rawTitle, shortcode).slice(0, 44).replace(/_+$/g, '') || shortcode;
  const paddedIndex = String(index + 1).padStart(4, '0');
  const typeBucket = options.typeOverride || resolveTypeBucket(item, options.isAudio);

  const rawTemplate =
    options.organizeFolders === false
      ? '{index}_{date}_{title}_{shortcode}'
      : options.template?.trim() || DEFAULT_PATH_TEMPLATE;

  let rendered = rawTemplate
    .replace(/\{platform\}/gi, platform)
    .replace(/\{username\}/gi, username)
    .replace(/\{creator\}/gi, username)
    .replace(/\{type\}/gi, typeBucket)
    .replace(/\{date\}/gi, date)
    .replace(/\{index\}/gi, paddedIndex)
    .replace(/\{shortcode\}/gi, shortcode)
    .replace(/\{id\}/gi, sanitizePathSegment(item.id, shortcode))
    .replace(/\{title\}/gi, title);

  const segments = rendered
    .split('/')
    .map((s) => sanitizePathSegment(s, ''))
    .filter(Boolean);

  if (segments.length === 0) {
    segments.push(`${paddedIndex}_${date}_${shortcode}`);
  }

  let fileStem = segments.pop()!;
  if (typeof options.slideIndex === 'number') {
    fileStem = `${fileStem}_slide_${String(options.slideIndex + 1).padStart(2, '0')}`;
  }
  if (options.suffix) {
    fileStem = `${fileStem}_${sanitizePathSegment(options.suffix, 'extra')}`;
  }

  const safeExt = ext.replace(/^\.+/, '').toLowerCase() || 'bin';
  return [...segments, `${fileStem}.${safeExt}`].join('/');
}
