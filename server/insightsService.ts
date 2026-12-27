import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { listBufferComments } from './bufferService';
import { isSupabaseConfigured } from './supabaseSync';

const SEO_STATE_ID = 'seo_insights_v1';

export interface SeoKeywordEntry {
  phrase: string;
  city: string | null;
  source: 'autocomplete' | 'comment_demand' | 'account_performance';
  score: number;
  tagSuggestion: string;
}

export interface AccountInsightRow {
  handle: string;
  recommendedDurationSec: string;
  bestIntentRatio: string;
  topPod: string;
  unrepliedComments: number;
  notes: string;
}

export interface SeoInsightsSnapshot {
  updatedAt: number;
  seedCities: string[];
  keywords: SeoKeywordEntry[];
  cityDemand: Array<{ city: string; count: number }>;
  accounts: AccountInsightRow[];
  sourceNote: string;
}

let cachedSnapshot: SeoInsightsSnapshot | null = null;

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

function getDb(): SupabaseClient<any, string> | null {
  if (!isSupabaseConfigured()) return null;
  return createClient<any, string>(
    process.env.SUPABASE_URL!.trim(),
    process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(),
    {
      db: { schema: getSchemaName() },
      auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
    }
  );
}

function phraseToHashtag(phrase: string): string {
  const words = phrase
    .replace(/[^a-zA-Z0-9\s]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 4);
  if (words.length === 0) return '#LocalRentals';
  return (
    '#' +
    words
      .map((w) => w.charAt(0).toUpperCase() + w.slice(1).toLowerCase())
      .join('')
  );
}

async function fetchAutocompleteSuggestions(query: string): Promise<string[]> {
  try {
    const url = `https://suggestqueries.google.com/complete/search?client=firefox&q=${encodeURIComponent(query)}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': 'Mozilla/5.0 (compatible; MediaBulkArchiver/2.0)' },
      signal: AbortSignal.timeout(5000),
    });
    if (!res.ok) return [];
    const data = (await res.json()) as unknown;
    if (Array.isArray(data) && Array.isArray(data[1])) {
      return (data[1] as unknown[])
        .map((s) => String(s || '').trim())
        .filter((s) => s.length >= 6 && s.length <= 64)
        .filter((s) => !/\b(cheap|free|guaranteed|scam|lawsuit|reddit|zillow|craigslist)\b/i.test(s))
        .slice(0, 6);
    }
    return [];
  } catch {
    return [];
  }
}

export async function getSeoInsights(): Promise<SeoInsightsSnapshot | null> {
  if (cachedSnapshot && Date.now() - cachedSnapshot.updatedAt < 10 * 60_000) {
    return cachedSnapshot;
  }
  const db = getDb();
  if (db) {
    const { data } = await db
      .from('studio_state')
      .select('settings_json')
      .eq('id', SEO_STATE_ID)
      .maybeSingle();
    if (data?.settings_json && typeof data.settings_json === 'object') {
      cachedSnapshot = data.settings_json as SeoInsightsSnapshot;
      return cachedSnapshot;
    }
  }
  return cachedSnapshot;
}

export async function syncSeoInsights(options?: {
  seedCities?: string[];
}): Promise<SeoInsightsSnapshot> {
  const seedCities =
    Array.isArray(options?.seedCities) && options.seedCities.length > 0
      ? options.seedCities.slice(0, 8)
      : ['Oklahoma City', 'Dallas', 'Charlotte', 'Houston', 'Tulsa', 'San Antonio'];

  // 1. Pull real live renter demand from Buffer's TikTok comment inbox across all 3 channels
  const commentInbox = await listBufferComments({ status: 'unreplied', limit: 50 }).catch(() => null);
  const cityDemand = commentInbox?.cityDemand || [];
  const countsByChannel = commentInbox?.countsByChannel || [];

  const keywordMap = new Map<string, SeoKeywordEntry>();
  const addKeyword = (entry: SeoKeywordEntry) => {
    const key = entry.phrase.toLowerCase();
    const existing = keywordMap.get(key);
    if (!existing || entry.score > existing.score) {
      keywordMap.set(key, entry);
    }
  };

  // High-weight demand straight from real viewers commenting on your videos
  for (const row of cityDemand) {
    addKeyword({
      phrase: `${row.city} second chance rentals`,
      city: row.city,
      source: 'comment_demand',
      score: Math.min(100, 75 + row.count * 6),
      tagSuggestion: phraseToHashtag(`${row.city} Rentals`),
    });
    addKeyword({
      phrase: `${row.city} rental tour`,
      city: row.city,
      source: 'comment_demand',
      score: Math.min(96, 68 + row.count * 5),
      tagSuggestion: phraseToHashtag(`${row.city} House Tour`),
    });
  }

  // 2. Pull public search autocomplete phrases (no TikTok private dashboard scraping, zero API key needed)
  const queries = seedCities.slice(0, 5).flatMap((city) => [
    `second chance apartments ${city.toLowerCase()}`,
    `house tour rentals ${city.toLowerCase()}`,
  ]);
  const results = await Promise.all(
    queries.map(async (q) => ({ q, suggestions: await fetchAutocompleteSuggestions(q) }))
  );

  for (const { q, suggestions } of results) {
    const matchedCity = seedCities.find((c) => q.includes(c.toLowerCase())) || null;
    suggestions.forEach((phrase, idx) => {
      addKeyword({
        phrase,
        city: matchedCity,
        source: 'autocomplete',
        score: Math.max(40, 72 - idx * 5),
        tagSuggestion: phraseToHashtag(phrase),
      });
    });
  }

  // 3. Account strategy benchmarks anchored to live Buffer comment counts + channel performance audit
  const countFor = (needle: string): number => {
    const hit = countsByChannel.find((c) => c.channelName.toLowerCase().includes(needle));
    return hit ? hit.unrepliedCount : 0;
  };

  const accounts: AccountInsightRow[] = [
    {
      handle: '@rentagainwithchoi',
      recommendedDurationSec: '40–54s',
      bestIntentRatio: '2 discovery + 1 second-chance / day',
      topPod: 'ok_kc (OKC weighted)',
      unrepliedComments: countFor('rentagain'),
      notes: 'Strongest reach & ER (5.30%). Prioritize 40–54s tours and Oklahoma City demand.',
    },
    {
      handle: '@choiceproperties0',
      recommendedDurationSec: '25–39s',
      bestIntentRatio: '2 discovery + 1 second-chance / day',
      topPod: 'tx_okc',
      unrepliedComments: countFor('choiceproperties'),
      notes: 'Near 1,000 followers (bio link milestone). Keep pacing at 2–3/day with jitter.',
    },
    {
      handle: '@choicerentalsolutions1',
      recommendedDurationSec: '25–39s',
      bestIntentRatio: '2 discovery + 1 second-chance / day',
      topPod: 'sunbelt_se',
      unrepliedComments: countFor('solutions'),
      notes: 'Steady engagement (2.96% ER). Avoid repeating identical clips from sibling accounts.',
    },
  ];

  const snapshot: SeoInsightsSnapshot = {
    updatedAt: Date.now(),
    seedCities,
    keywords: Array.from(keywordMap.values())
      .sort((a, b) => b.score - a.score)
      .slice(0, 30),
    cityDemand,
    accounts,
    sourceNote:
      'Combines live Buffer TikTok comment demand + public search autocomplete (no unofficial dashboard scraping).',
  };

  cachedSnapshot = snapshot;
  const db = getDb();
  if (db) {
    await db.from('studio_state').upsert(
      {
        id: SEO_STATE_ID,
        settings_json: snapshot,
        updated_at: new Date(snapshot.updatedAt).toISOString(),
      },
      { onConflict: 'id' }
    );
  }

  return snapshot;
}
