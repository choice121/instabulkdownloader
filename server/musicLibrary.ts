import fs from 'node:fs';
import path from 'node:path';

export type MusicMood = 'daytime' | 'evening';

export interface MusicTrackEntry {
  id: string;
  title: string;
  filename: string;
  mood: MusicMood;
  category: string;
  durationSec: number;
  license: string;
  source: string;
}

export interface SelectedMusicTrack {
  id: string;
  title: string;
  mood: MusicMood;
  category: string;
  filePath: string;
  durationSec: number;
  startOffsetSec: number;
}

interface MusicManifest {
  license: string;
  source: string;
  tracks: MusicTrackEntry[];
}

const MUSIC_DIR = path.resolve(process.cwd(), 'assets', 'music');
const MANIFEST_PATH = path.join(MUSIC_DIR, 'manifest.json');

let cachedTracks: MusicTrackEntry[] | null = null;

export function listMusicTracks(): MusicTrackEntry[] {
  if (cachedTracks) return cachedTracks;
  try {
    if (!fs.existsSync(MANIFEST_PATH)) {
      cachedTracks = [];
      return cachedTracks;
    }
    const raw = fs.readFileSync(MANIFEST_PATH, 'utf8');
    const parsed = JSON.parse(raw) as MusicManifest;
    const valid = (Array.isArray(parsed.tracks) ? parsed.tracks : []).filter((track) => {
      if (!track || !track.filename) return false;
      const safeName = path.basename(track.filename);
      return fs.existsSync(path.join(MUSIC_DIR, safeName));
    });
    cachedTracks = valid;
    return cachedTracks;
  } catch {
    cachedTracks = [];
    return cachedTracks;
  }
}

export function pickMusicTrack(options: {
  intent?: 'discovery' | 'second_chance' | 'auto_3_plus_2';
  seedHash: number;
  preferredTrackId?: string;
}): SelectedMusicTrack | null {
  const allTracks = listMusicTracks();
  if (allTracks.length === 0) return null;

  const seed = Math.abs(Math.floor(options.seedHash || 0));

  let chosen: MusicTrackEntry | undefined;
  if (options.preferredTrackId) {
    chosen = allTracks.find((t) => t.id === options.preferredTrackId);
  }

  if (!chosen) {
    const desiredMood: MusicMood | null =
      options.intent === 'second_chance'
        ? 'evening'
        : options.intent === 'discovery'
          ? 'daytime'
          : null;
    const pool = desiredMood ? allTracks.filter((t) => t.mood === desiredMood) : allTracks;
    const activePool = pool.length > 0 ? pool : allTracks;
    chosen = activePool[seed % activePool.length];
  }

  const safeName = path.basename(chosen.filename);
  const filePath = path.join(MUSIC_DIR, safeName);
  if (!fs.existsSync(filePath)) return null;

  // Deterministic subtle start offset (0–16s) so consecutive posts never sound identical on second 0
  const maxOffset = Math.max(0, Math.min(16, Math.floor((chosen.durationSec || 60) - 20)));
  const startOffsetSec = maxOffset > 0 ? ((seed >> 3) % (maxOffset + 1)) : 0;

  return {
    id: chosen.id,
    title: chosen.title,
    mood: chosen.mood,
    category: chosen.category,
    filePath,
    durationSec: chosen.durationSec || 60,
    startOffsetSec,
  };
}
