import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CityMarketPreset,
  OverlayLayoutCode,
  PropertyPostPlan,
  PropertyPostStyle,
  PropertyPostType,
} from '../src/types/instagram';
import { isSupabaseConfigured } from './supabaseSync';

export const APPROVED_CITY_MARKETS: CityMarketPreset[] = [
  {
    city: 'Oklahoma City',
    state: 'OK',
    stateFull: 'Oklahoma',
    executiveAllowed: true,
    defaultPrice2x2: 1195,
    defaultPrice3x2: 1495,
    defaultPrice3x3: 1750,
    defaultPrice4x2: 1695,
    executivePrice: 1795,
    cityTag: '#OklahomaCityRentals',
    altCityTag: '#OKCRentals',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#MidtownOKC', '#EdmondArea', '#MooreOK'],
  },
  {
    city: 'Tulsa',
    state: 'OK',
    stateFull: 'Oklahoma',
    defaultPrice2x2: 1145,
    defaultPrice3x2: 1450,
    defaultPrice3x3: 1650,
    defaultPrice4x2: 1625,
    executivePrice: 1725,
    cityTag: '#TulsaRentals',
    altCityTag: '#TulsaOK',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#BrooksideTulsa', '#MidtownTulsa'],
  },
  {
    city: 'Norman',
    state: 'OK',
    stateFull: 'Oklahoma',
    defaultPrice2x2: 1125,
    defaultPrice3x2: 1395,
    defaultPrice3x3: 1595,
    defaultPrice4x2: 1575,
    executivePrice: 1675,
    cityTag: '#NormanRentals',
    altCityTag: '#NormanOK',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#NormanHousing'],
  },
  {
    city: 'Broken Arrow',
    state: 'OK',
    stateFull: 'Oklahoma',
    defaultPrice2x2: 1150,
    defaultPrice3x2: 1425,
    defaultPrice3x3: 1625,
    defaultPrice4x2: 1595,
    executivePrice: 1695,
    cityTag: '#BrokenArrowRentals',
    altCityTag: '#BrokenArrowOK',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#TulsaMetro'],
  },
  {
    city: 'Edmond',
    state: 'OK',
    stateFull: 'Oklahoma',
    defaultPrice2x2: 1225,
    defaultPrice3x2: 1495,
    defaultPrice3x3: 1695,
    defaultPrice4x2: 1675,
    executivePrice: 1795,
    cityTag: '#EdmondRentals',
    altCityTag: '#EdmondOK',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#OKCMetro'],
  },
  {
    city: 'Yukon',
    state: 'OK',
    stateFull: 'Oklahoma',
    defaultPrice2x2: 1145,
    defaultPrice3x2: 1395,
    defaultPrice3x3: 1595,
    defaultPrice4x2: 1550,
    executivePrice: 1650,
    cityTag: '#YukonRentals',
    altCityTag: '#YukonOK',
    stateTag: '#OklahomaHomes',
    neighborhoods: ['#OKCMetro'],
  },
  {
    city: 'Cleveland',
    state: 'OH',
    stateFull: 'Ohio',
    defaultPrice2x2: 1125,
    defaultPrice3x2: 1395,
    defaultPrice3x3: 1575,
    defaultPrice4x2: 1550,
    executivePrice: 1675,
    cityTag: '#ClevelandRentals',
    altCityTag: '#ClevelandOH',
    stateTag: '#OhioHomes',
    neighborhoods: ['#ClevelandApartments', '#LakewoodOH'],
  },
  {
    city: 'Columbus',
    state: 'OH',
    stateFull: 'Ohio',
    defaultPrice2x2: 1295,
    defaultPrice3x2: 1650,
    defaultPrice3x3: 1850,
    defaultPrice4x2: 1825,
    executivePrice: 1950,
    cityTag: '#ColumbusRentals',
    altCityTag: '#ColumbusOH',
    stateTag: '#OhioHomes',
    neighborhoods: ['#ShortNorth', '#ColumbusApartments'],
  },
  {
    city: 'Cincinnati',
    state: 'OH',
    stateFull: 'Ohio',
    defaultPrice2x2: 1225,
    defaultPrice3x2: 1525,
    defaultPrice3x3: 1725,
    defaultPrice4x2: 1695,
    executivePrice: 1825,
    cityTag: '#CincinnatiRentals',
    altCityTag: '#CincinnatiOH',
    stateTag: '#OhioHomes',
    neighborhoods: ['#CincinnatiApartments'],
  },
  {
    city: 'Charlotte',
    state: 'NC',
    stateFull: 'NorthCarolina',
    executiveAllowed: true,
    defaultPrice2x2: 1495,
    defaultPrice3x2: 1850,
    defaultPrice3x3: 2050,
    defaultPrice4x2: 1995,
    executivePrice: 2095,
    cityTag: '#CharlotteRentals',
    altCityTag: '#CharlotteNC',
    stateTag: '#NorthCarolinaHomes',
    neighborhoods: ['#UptownCLT', '#SouthEndCLT', '#NoDaCLT'],
  },
  {
    city: 'Raleigh',
    state: 'NC',
    stateFull: 'NorthCarolina',
    defaultPrice2x2: 1425,
    defaultPrice3x2: 1750,
    defaultPrice3x3: 1950,
    defaultPrice4x2: 1925,
    executivePrice: 2025,
    cityTag: '#RaleighRentals',
    altCityTag: '#RaleighNC',
    stateTag: '#NorthCarolinaHomes',
    neighborhoods: ['#RaleighApartments'],
  },
  {
    city: 'Wilmington',
    state: 'NC',
    stateFull: 'NorthCarolina',
    defaultPrice2x2: 1375,
    defaultPrice3x2: 1675,
    defaultPrice3x3: 1875,
    defaultPrice4x2: 1850,
    executivePrice: 1950,
    cityTag: '#WilmingtonRentals',
    altCityTag: '#WilmingtonNC',
    stateTag: '#NorthCarolinaHomes',
    neighborhoods: ['#CoastalNC'],
  },
  {
    city: 'Houston',
    state: 'TX',
    stateFull: 'Texas',
    defaultPrice2x2: 1295,
    defaultPrice3x2: 1625,
    defaultPrice3x3: 1850,
    defaultPrice4x2: 1825,
    executivePrice: 1950,
    cityTag: '#HoustonRentals',
    altCityTag: '#HoustonTX',
    stateTag: '#TexasHomes',
    neighborhoods: ['#MidtownHouston', '#GalleriaHouston'],
  },
  {
    city: 'San Antonio',
    state: 'TX',
    stateFull: 'Texas',
    defaultPrice2x2: 1245,
    defaultPrice3x2: 1595,
    defaultPrice3x3: 1795,
    defaultPrice4x2: 1775,
    executivePrice: 1875,
    cityTag: '#SanAntonioRentals',
    altCityTag: '#SanAntonioTX',
    stateTag: '#TexasHomes',
    neighborhoods: ['#StoneOakSA', '#PearlSA'],
  },
  {
    city: 'Dallas',
    state: 'TX',
    stateFull: 'Texas',
    defaultPrice2x2: 1550,
    defaultPrice3x2: 1995,
    defaultPrice3x3: 2250,
    defaultPrice4x2: 2195,
    executivePrice: 2295,
    cityTag: '#DallasRentals',
    altCityTag: '#DallasTX',
    stateTag: '#TexasHomes',
    neighborhoods: ['#UptownDallas', '#OakCliffDallas', '#DeepEllum'],
  },
  {
    city: 'Fort Worth',
    state: 'TX',
    stateFull: 'Texas',
    defaultPrice2x2: 1350,
    defaultPrice3x2: 1695,
    defaultPrice3x3: 1895,
    defaultPrice4x2: 1875,
    executivePrice: 1995,
    cityTag: '#FortWorthRentals',
    altCityTag: '#FortWorthTX',
    stateTag: '#TexasHomes',
    neighborhoods: ['#West7thFW'],
  },
  {
    city: 'Austin',
    state: 'TX',
    stateFull: 'Texas',
    defaultPrice2x2: 1495,
    defaultPrice3x2: 1895,
    defaultPrice3x3: 2125,
    defaultPrice4x2: 2095,
    executivePrice: 2195,
    cityTag: '#AustinRentals',
    altCityTag: '#AustinTX',
    stateTag: '#TexasHomes',
    neighborhoods: ['#SouthCongress', '#EastAustin'],
  },
  {
    city: 'Knoxville',
    state: 'TN',
    stateFull: 'Tennessee',
    defaultPrice2x2: 1275,
    defaultPrice3x2: 1595,
    defaultPrice3x3: 1795,
    defaultPrice4x2: 1775,
    executivePrice: 1875,
    cityTag: '#KnoxvilleRentals',
    altCityTag: '#KnoxvilleTN',
    stateTag: '#TennesseeHomes',
    neighborhoods: ['#EastKnoxville'],
  },
  {
    city: 'Memphis',
    state: 'TN',
    stateFull: 'Tennessee',
    defaultPrice2x2: 1125,
    defaultPrice3x2: 1395,
    defaultPrice3x3: 1595,
    defaultPrice4x2: 1575,
    executivePrice: 1695,
    cityTag: '#MemphisRentals',
    altCityTag: '#MemphisTN',
    stateTag: '#TennesseeHomes',
    neighborhoods: ['#MidtownMemphis'],
  },
  {
    city: 'Kansas City',
    state: 'MO',
    stateFull: 'Missouri',
    defaultPrice2x2: 1225,
    defaultPrice3x2: 1525,
    defaultPrice3x3: 1725,
    defaultPrice4x2: 1695,
    executivePrice: 1825,
    cityTag: '#KansasCityRentals',
    altCityTag: '#KansasCityMO',
    stateTag: '#MissouriHomes',
    neighborhoods: ['#CrossroadsKC'],
  },
  {
    city: 'St. Louis',
    state: 'MO',
    stateFull: 'Missouri',
    defaultPrice2x2: 1175,
    defaultPrice3x2: 1475,
    defaultPrice3x3: 1675,
    defaultPrice4x2: 1650,
    executivePrice: 1775,
    cityTag: '#StLouisRentals',
    altCityTag: '#StLouisMO',
    stateTag: '#MissouriHomes',
    neighborhoods: ['#CentralWestEnd'],
  },
  {
    city: 'Louisville',
    state: 'KY',
    stateFull: 'Kentucky',
    defaultPrice2x2: 1175,
    defaultPrice3x2: 1475,
    defaultPrice3x3: 1675,
    defaultPrice4x2: 1650,
    executivePrice: 1750,
    cityTag: '#LouisvilleRentals',
    altCityTag: '#LouisvilleKY',
    stateTag: '#KentuckyHomes',
    neighborhoods: ['#HighlandsKY'],
  },
  {
    city: 'Lexington',
    state: 'KY',
    stateFull: 'Kentucky',
    defaultPrice2x2: 1195,
    defaultPrice3x2: 1495,
    defaultPrice3x3: 1695,
    defaultPrice4x2: 1675,
    executivePrice: 1775,
    cityTag: '#LexingtonRentals',
    altCityTag: '#LexingtonKY',
    stateTag: '#KentuckyHomes',
    neighborhoods: ['#LexingtonApartments'],
  },
  {
    city: 'Phoenix',
    state: 'AZ',
    stateFull: 'Arizona',
    defaultPrice2x2: 1450,
    defaultPrice3x2: 1825,
    defaultPrice3x3: 2025,
    defaultPrice4x2: 1995,
    executivePrice: 2125,
    cityTag: '#PhoenixRentals',
    altCityTag: '#PhoenixAZ',
    stateTag: '#ArizonaHomes',
    neighborhoods: ['#ArcadiaPHX', '#ScottsdaleArea'],
  },
  {
    city: 'Atlanta',
    state: 'GA',
    stateFull: 'Georgia',
    defaultPrice2x2: 1495,
    defaultPrice3x2: 1850,
    defaultPrice3x3: 2050,
    defaultPrice4x2: 1995,
    executivePrice: 2150,
    cityTag: '#AtlantaRentals',
    altCityTag: '#AtlantaGA',
    stateTag: '#GeorgiaHomes',
    neighborhoods: ['#MidtownATL', '#BuckheadATL'],
  },
  {
    city: 'Minneapolis',
    state: 'MN',
    stateFull: 'Minnesota',
    defaultPrice2x2: 1425,
    defaultPrice3x2: 1750,
    defaultPrice3x3: 1950,
    defaultPrice4x2: 1925,
    executivePrice: 2050,
    cityTag: '#MinneapolisRentals',
    altCityTag: '#MinneapolisMN',
    stateTag: '#MinnesotaHomes',
    neighborhoods: ['#NorthLoopMPLS'],
  },
];

const OVERLAY_BRIDGE_POOL = [
  'Other cities available',
  'More rental options',
  'Other areas too',
  'More homes available',
  'More listings — we can help',
  'Looking for something else? We have more options',
];

const EXECUTIVE_BUDGET_POOL = [
  'Options for every budget',
  'Something for every budget',
  'Homes at every price point',
];

const CTA_WORDING_POOL = [
  "Hunting in another area? Drop your preferred location to the number in our profile and we'll send what's open.",
  "Wherever you're searching, message the profile number with your area and we'll reply with available rentals.",
  "Prefer a different city? Send your target area to the number in our profile and we'll share matching options.",
  "Your area not listed? Text the profile number with the location you want and we'll send what's available there.",
  "Tell the profile number which city you're after and we'll come back with rental options for that area.",
  "Searching outside this area? Text the number in our profile with your preferred location and we'll send available options.",
  "Prefer another city? Message the profile number with the area you want and we'll reply with what's available.",
  "Not seeing your area? Text the profile number with your preferred location and we'll share matching rentals.",
  "Looking in a different area? Send your preferred location to the number in our profile and we'll share what's open.",
  "Wherever you're looking, text the profile number with your area and we'll come back with available rentals.",
];

const PINNED_COMMENT_POOL = [
  'We consider different rental situations — evictions, broken leases, credit challenges, limited rental history, and more. Text the number in our profile with your preferred location and needs.',
  'Different rental backgrounds are welcome — including past rental challenges. Text the number in our profile with your preferred area and rental needs.',
  "Your rental search doesn't have to stop because of previous difficulties. We consider situations involving evictions, broken leases, credit challenges, and more. Text the number in our profile.",
  "Everyone's rental journey is different. Whether it's credit challenges, previous denials, or rental-history concerns, you're welcome to explore options. Text the number in our profile.",
  'Looking for a home in a different city? Reach out with your preferred location. We consider different rental backgrounds, including past rental challenges. Text the number in our profile.',
];

const EMOJI_SERVICE_PARAGRAPH_POOL = [
  '🏡 Looking for a rental in another location or dealing with rental challenges? We consider different situations, including evictions, broken leases, credit challenges, limited rental history, and more.',
  '🏡 Searching for a home outside this advertised location? Contact us with your preferred area and rental needs. Different rental circumstances are considered.',
  "🏡 Everyone's rental journey is different. Whether you're dealing with credit challenges, previous denials, or rental-history concerns, you're welcome to explore available options.",
  "🏡 Your rental search doesn't have to stop because of previous rental difficulties. We consider situations involving evictions, broken leases, credit challenges, and more.",
  '🏡 Looking for a home in a different city? Reach out with your preferred location. We consider different rental backgrounds, including past rental challenges.',
];

const EMOJI_CTA_POOL = [
  '📲 Text the number in our profile with your preferred location and rental needs.',
  "📲 Text the number in our profile with your location and what you're looking for.",
  '📲 Text the number in our profile with your preferred area and rental needs.',
  '📲 Text the number in our profile with your location and rental needs.',
];

const FB_TRUST_SIGNALS = [
  'Pet-friendly.',
  'Parking included.',
  'Garage.',
  'Available options nearby.',
];

const DISCOVERY_TAGS_SLOT2 = ['#ApartmentTour', '#HouseHunting', '#HomeTour', '#ApartmentHunting'];
const INTENT_TAGS_SLOT3 = ['#HouseHunting', '#RentalHomes', '#ApartmentHunting', '#RentalLiving'];
const BROAD_TAGS_SLOT5 = ['#RentalHomes', '#ApartmentsForRent', '#Rentals', '#HomeSearch'];

const OVERLAY_LAYOUTS: OverlayLayoutCode[] = ['A', 'B', 'C', 'D'];

interface RotationRow {
  account_key: string;
  last_city: string | null;
  last_layout: string | null;
  last_bridge: string | null;
  last_cta: string | null;
  last_cta_at: number | null;
  last_pinned_comment: string | null;
  last_service_paragraph: string | null;
  last_trust_signal: string | null;
  recent_cta_history: Array<{ text: string; at: number }>;
  recent_hashtag_sets: string[][];
  recent_cities: string[];
  okc_counter: number;
}

function getSchemaName(): string {
  const raw = (process.env.SUPABASE_SCHEMA || 'mba').trim();
  return /^[a-z_][a-z0-9_]*$/i.test(raw) ? raw : 'mba';
}

function getDb(): SupabaseClient<any, string> | null {
  if (!isSupabaseConfigured()) return null;
  return createClient<any, string>(process.env.SUPABASE_URL!.trim(), process.env.SUPABASE_SERVICE_ROLE_KEY!.trim(), {
    db: { schema: getSchemaName() },
    auth: { persistSession: false, autoRefreshToken: false, detectSessionInUrl: false },
  });
}

function formatPrice(num: number): string {
  return Math.max(400, Math.round(num)).toLocaleString('en-US');
}

export function findCityMarket(cityInput?: string | null, stateInput?: string | null): CityMarketPreset | null {
  const c = String(cityInput || '').trim().toLowerCase();
  const s = String(stateInput || '').trim().toLowerCase();
  if (!c) return null;
  return (
    APPROVED_CITY_MARKETS.find(
      (m) => m.city.toLowerCase() === c && (!s || m.state.toLowerCase() === s || m.stateFull.toLowerCase() === s)
    ) ||
    APPROVED_CITY_MARKETS.find((m) => m.city.toLowerCase() === c) ||
    null
  );
}

export function defaultPriceForMarket(market: CityMarketPreset, beds: number, baths: number, postType: PropertyPostType): number {
  if (postType === 'executive') return market.executivePrice;
  if (beds >= 4) return market.defaultPrice4x2;
  if (beds === 3 && baths >= 3) return market.defaultPrice3x3;
  if (beds >= 3) return market.defaultPrice3x2;
  return market.defaultPrice2x2;
}

async function getRotationState(accountKey: string): Promise<RotationRow> {
  const cleanKey = accountKey.trim() || 'default';
  const db = getDb();
  const fallback: RotationRow = {
    account_key: cleanKey,
    last_city: null,
    last_layout: null,
    last_bridge: null,
    last_cta: null,
    last_cta_at: null,
    last_pinned_comment: null,
    last_service_paragraph: null,
    last_trust_signal: null,
    recent_cta_history: [],
    recent_hashtag_sets: [],
    recent_cities: [],
    okc_counter: 0,
  };
  if (!db) return fallback;
  const { data } = await db.from('post_rotation_state').select('*').eq('account_key', cleanKey).maybeSingle();
  if (!data) return fallback;
  return {
    account_key: cleanKey,
    last_city: data.last_city || null,
    last_layout: data.last_layout || null,
    last_bridge: data.last_bridge || null,
    last_cta: data.last_cta || null,
    last_cta_at: data.last_cta_at ? Number(data.last_cta_at) : null,
    last_pinned_comment: data.last_pinned_comment || null,
    last_service_paragraph: data.last_service_paragraph || null,
    last_trust_signal: data.last_trust_signal || null,
    recent_cta_history: Array.isArray(data.recent_cta_history) ? data.recent_cta_history : [],
    recent_hashtag_sets: Array.isArray(data.recent_hashtag_sets) ? data.recent_hashtag_sets : [],
    recent_cities: Array.isArray(data.recent_cities) ? data.recent_cities : [],
    okc_counter: Number(data.okc_counter) || 0,
  };
}

export async function recordRotationUsed(accountKey: string, plan: PropertyPostPlan): Promise<void> {
  const cleanKey = accountKey.trim() || 'default';
  const db = getDb();
  if (!db) return;
  const existing = await getRotationState(cleanKey);
  const now = Date.now();
  const cutoff48h = now - 48 * 60 * 60 * 1000;
  const nextCtaHistory = [
    ...existing.recent_cta_history.filter((entry) => entry && entry.at >= cutoff48h),
    { text: plan.ctaLine, at: now },
  ].slice(-12);

  const nextHashtagHistory = [plan.hashtags, ...existing.recent_hashtag_sets].slice(0, 8);
  const nextRecentCities = [plan.city, ...existing.recent_cities.filter((c) => c !== plan.city)].slice(0, 10);

  await db.from('post_rotation_state').upsert(
    {
      account_key: cleanKey,
      last_city: plan.city,
      last_layout: plan.layout,
      last_bridge: plan.bridgeLine,
      last_cta: plan.ctaLine,
      last_cta_at: now,
      last_pinned_comment: plan.pinnedComment,
      recent_cta_history: nextCtaHistory,
      recent_hashtag_sets: nextHashtagHistory,
      recent_cities: nextRecentCities,
      okc_counter: plan.city === 'Oklahoma City' ? existing.okc_counter + 1 : 0,
      updated_at: new Date(now).toISOString(),
    },
    { onConflict: 'account_key' }
  );
}

function pickNextFromPool<T extends string>(pool: T[], lastValue: string | null | undefined, cooldownValues?: Set<string>): T {
  const nonCooldown = pool.filter((item) => item !== lastValue && (!cooldownValues || !cooldownValues.has(item)));
  if (nonCooldown.length > 0) return nonCooldown[0];
  const nonLast = pool.filter((item) => item !== lastValue);
  if (nonLast.length > 0) return nonLast[0];
  return pool[0];
}

function pickNextCity(
  rot: RotationRow,
  postType: PropertyPostType,
  okcWeighted = false
): CityMarketPreset {
  if (postType === 'executive') {
    const execPool = APPROVED_CITY_MARKETS.filter((m) => m.executiveAllowed);
    return execPool.find((m) => m.city !== rot.last_city) || execPool[0];
  }
  if (okcWeighted && rot.okc_counter < 2 && rot.last_city !== 'Oklahoma City') {
    const okc = findCityMarket('Oklahoma City', 'OK');
    if (okc && rot.recent_cities[0] !== 'Oklahoma City') return okc;
  }
  const candidates = APPROVED_CITY_MARKETS.filter((m) => m.city !== rot.last_city);
  const notRecentlyUsed = candidates.filter((m) => !rot.recent_cities.slice(0, 4).includes(m.city));
  return notRecentlyUsed[0] || candidates[0] || APPROVED_CITY_MARKETS[0];
}

function buildOverlayLines(input: {
  layout: OverlayLayoutCode;
  style: PropertyPostStyle;
  postType: PropertyPostType;
  beds: number;
  baths: number;
  priceMonthly: number;
  city: string;
  state: string;
  bridgeLine: string;
}): { top: string[]; bottom: string[]; block: string } {
  const priceStr = `$${formatPrice(input.priceMonthly)}/month`;
  const specStr = `${input.beds} bed | ${input.baths} bath`;
  const cityState = `${input.city}, ${input.state}`;

  let top: string[];
  let bottom: string[];

  if (input.style === 'emoji_c') {
    top = [specStr, `📍 ${cityState}`, `💰 ${priceStr}`];
    bottom = [input.bridgeLine, 'Text your location', 'Number in profile • No TikTok DMs'];
  } else if (input.style === 'facebook_stripped') {
    top = [priceStr, specStr, cityState];
    bottom = [input.bridgeLine || 'Rental home available'];
  } else {
    switch (input.layout) {
      case 'B':
        top = [cityState, specStr, priceStr];
        bottom = [input.bridgeLine, 'Send us your location', 'Number in profile • No TikTok DMs'];
        break;
      case 'C':
        top = ['Looking for a rental?', specStr, cityState, priceStr];
        bottom = [input.bridgeLine, 'Text your location', 'Number in profile • No TikTok DMs'];
        break;
      case 'D':
        top = [`${input.city} rental`, specStr, priceStr];
        bottom = [input.bridgeLine, "Tell us where you're looking", 'Text the number in our profile'];
        break;
      case 'A':
      default:
        top = [priceStr, specStr, cityState];
        bottom = [input.bridgeLine, 'Text your location', 'Number in profile • No TikTok DMs'];
        break;
    }
    if (input.postType === 'executive') {
      const idx = OVERLAY_LAYOUTS.indexOf(input.layout);
      const budgetLine = EXECUTIVE_BUDGET_POOL[Math.max(0, idx) % EXECUTIVE_BUDGET_POOL.length];
      bottom = [input.bridgeLine, budgetLine, bottom[1], bottom[2]];
    }
  }

  return {
    top,
    bottom,
    block: [...top, '', ...bottom].join('\n'),
  };
}

function selectRotatedHashtags(
  market: CityMarketPreset,
  neighborhood: string,
  recentSets: string[][]
): string[] {
  const prevKeys = new Set(recentSets.slice(0, 6).map((arr) => arr.join(' ').toLowerCase()));
  const slot1 = market.cityTag;
  const neighTag = neighborhood
    ? `#${neighborhood.replace(/^#/, '').replace(/[^a-zA-Z0-9]+/g, '')}`
    : '';

  for (let offset = 0; offset < 12; offset += 1) {
    const slot2 = DISCOVERY_TAGS_SLOT2[(recentSets.length + offset) % DISCOVERY_TAGS_SLOT2.length];
    const slot3Pool = INTENT_TAGS_SLOT3.filter((t) => t !== slot2);
    const slot3 = slot3Pool[(recentSets.length + offset) % slot3Pool.length] || '#RentalHomes';
    const slot4 = neighTag && neighTag.length > 2 ? neighTag : offset % 3 === 1 ? market.altCityTag : market.stateTag;
    const slot5Pool = BROAD_TAGS_SLOT5.filter((t) => t !== slot2 && t !== slot3 && t !== slot4);
    const slot5 = slot5Pool[(recentSets.length + offset) % slot5Pool.length] || '#RentalHomes';
    const candidate = [slot1, slot2, slot3, slot4, slot5];
    if (!prevKeys.has(candidate.join(' ').toLowerCase())) {
      return candidate;
    }
  }

  return [slot1, '#ApartmentTour', '#HouseHunting', neighTag || market.stateTag, '#RentalHomes'];
}

export function validatePropertyPostPlan(
  plan: PropertyPostPlan,
  options?: { allowVerifiedAmenities?: boolean; sameDayScheduledCount?: number }
): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const captionLower = plan.fullCaption.toLowerCase();
  const overlayLower = plan.overlayBlock.toLowerCase();
  const combinedMain = `${overlayLower}\n${captionLower}`;

  const bannedAlways: Array<[RegExp, string]> = [
    [/\bguaranteed\b|\bguarantee\b/i, 'Remove "guaranteed" wording.'],
    [/\bcall\b/i, 'Remove "call" wording (text profile number only).'],
    [/choice\s*properties/i, 'Never include brand name "Choice Properties".'],
    [/\bfor\s+rent\b/i, 'Never write "for rent" (use "rental", "apartment", or "available").'],
    [/\bmove[\s-]?in\s+ready\b/i, 'Remove banned phrase "move-in ready".'],
    [/\bno\s+application\s+fee\b/i, 'Remove "no application fee".'],
    [/\beveryone\s+qualifies\b|\bfast\s+approval\b/i, 'Remove approval guarantee claims.'],
    [/\b(?:below\s+market|cheap|discount(?:ed)?|affordable)\b/i, 'Avoid discount labels ("cheap", "below market", "affordable").'],
    [/#(?:fyp|foryou|viral|trending|pov)\b/i, 'Remove spam/viral-noise hashtags (#fyp, #viral, etc.).'],
    [/\b(?:\+?1[-.\s]?)?\(?\d{3}\)?[-.\s]\d{3}[-.\s]\d{4}\b/, 'Never include literal phone digits (use "number in our profile").'],
  ];

  for (const [regex, msg] of bannedAlways) {
    if (regex.test(combinedMain)) issues.push(msg);
  }

  if (!options?.allowVerifiedAmenities) {
    if (/\b(?:sq\s*ft|square\s*feet|brick|updated\s+kitchen|gym|pool)\b/i.test(combinedMain)) {
      issues.push('Remove unverified property claims (sq ft, brick, gym, pool, updated kitchen).');
    }
  }

  if (plan.style === 'reach_v2') {
    if (/\b(?:eviction|evictions|broken\s+lease|credit\s+check|no\s+credit|bad\s+credit|denials?)\b/i.test(combinedMain)) {
      issues.push('Reach v2 keeps eviction/credit messaging ONLY in the Pinned Comment, not in caption/overlay.');
    }
    if (/any\s+state[\s,]+any\s+city/i.test(combinedMain) && plan.postType !== 'executive') {
      issues.push('"Any state, any city" is restricted to Executive posts only.');
    }
    if (/[\u{1F300}-\u{1FAFF}]/u.test(plan.overlayBlock) || /[\u{1F300}-\u{1FAFF}]/u.test(plan.fullCaption)) {
      issues.push('Reach v2 prohibits emojis in the overlay and main caption.');
    }
  }

  if (!plan.city.trim() || !plan.state.trim()) {
    issues.push('City and State are required.');
  }
  if (!Number.isFinite(plan.priceMonthly) || plan.priceMonthly <= 0) {
    issues.push('Monthly rent price is required.');
  }
  if (!/\b(?:rental|apartment|available|properties|homes)\b/i.test(overlayLower)) {
    issues.push('Overlay must include a search keyword ("rental", "apartment", or "available").');
  }
  if (plan.style !== 'facebook_stripped' && !/\b(?:profile|bio)\b/i.test(captionLower)) {
    issues.push('Caption must redirect viewers to the number in your profile/bio.');
  }
  if (plan.style === 'facebook_stripped' && (!Array.isArray(plan.hashtags) || plan.hashtags.length > 5 || plan.hashtags.length < 3)) {
    issues.push('Facebook style uses 3-5 local hashtags.');
  } else if (plan.style !== 'facebook_stripped' && (!Array.isArray(plan.hashtags) || plan.hashtags.length !== 5)) {
    issues.push('Caption must include exactly 5 hashtags.');
  }
  if (!plan.pinnedComment.trim()) {
    issues.push('Pinned comment should be prepared for post-publish.');
  }
  if ((options?.sameDayScheduledCount ?? 0) >= 2) {
    issues.push('Spacing guardrail: this account already has 2 posts scheduled for this date.');
  }

  return { passed: issues.length === 0, issues };
}

export async function generatePropertyPostPlan(input: {
  accountKey?: string;
  city?: string;
  state?: string;
  neighborhood?: string;
  beds?: number;
  baths?: number;
  priceMonthly?: number | null;
  postType?: PropertyPostType;
  style?: PropertyPostStyle;
  layout?: OverlayLayoutCode;
  sourceCaption?: string;
  okcWeighted?: boolean;
  burnOverlay?: boolean;
  muteAudio?: boolean;
  refreshFingerprint?: boolean;
  trimStartSec?: number;
  trimEndSec?: number | null;
  coverOffsetMs?: number;
}): Promise<PropertyPostPlan> {
  const accountKey = input.accountKey || 'default';
  const postType: PropertyPostType =
    input.postType === 'executive' || input.postType === 'reach' ? input.postType : 'standard';
  const style: PropertyPostStyle =
    input.style === 'emoji_c' || input.style === 'facebook_stripped' ? input.style : 'reach_v2';

  const rot = await getRotationState(accountKey);

  // Pick approved market
  let market = findCityMarket(input.city, input.state);
  if (!market) {
    market = pickNextCity(rot, postType, Boolean(input.okcWeighted));
  }

  const captionText = String(input.sourceCaption || '');
  const parsedBedMatch = captionText.match(/\b([1-6])\s*(?:\+\s*)?(?:beds?|bedrooms?|br)\b/i);
  const parsedBathMatch = captionText.match(/\b([1-4](?:\.\d+)?)\s*(?:baths?|bathrooms?|ba)\b/i);
  const inferredBedRaw = parsedBedMatch ? Number(parsedBedMatch[1]) : NaN;
  const inferredBeds = Number.isFinite(inferredBedRaw)
    ? inferredBedRaw <= 2
      ? 2
      : inferredBedRaw === 3
        ? 3
        : 4
    : undefined;
  const inferredBathRaw = parsedBathMatch ? Math.round(Number(parsedBathMatch[1])) : NaN;
  const inferredBaths = Number.isFinite(inferredBathRaw)
    ? Math.max(1, Math.min(3, inferredBathRaw))
    : undefined;

  const beds = [2, 3, 4].includes(Number(input.beds))
    ? Number(input.beds)
    : inferredBeds ?? (postType === 'executive' ? 3 : 2);
  const baths = [1, 2, 3].includes(Number(input.baths)) ? Number(input.baths) : inferredBaths ?? 2;
  const hasExplicitPrice = Number.isFinite(Number(input.priceMonthly)) && Number(input.priceMonthly) > 0;
  const priceMonthly = hasExplicitPrice
    ? Math.round(Number(input.priceMonthly))
    : defaultPriceForMarket(market, beds, baths, postType);

  const layout: OverlayLayoutCode =
    input.layout && OVERLAY_LAYOUTS.includes(input.layout)
      ? input.layout
      : OVERLAY_LAYOUTS[(OVERLAY_LAYOUTS.indexOf((rot.last_layout as OverlayLayoutCode) || 'D') + 1) % OVERLAY_LAYOUTS.length];

  const bridgeLine = pickNextFromPool(OVERLAY_BRIDGE_POOL, rot.last_bridge);

  const now = Date.now();
  const cutoff48h = now - 48 * 60 * 60 * 1000;
  const recentCtaSet = new Set(
    rot.recent_cta_history.filter((c) => c && c.at >= cutoff48h).map((c) => c.text)
  );
  const ctaLine =
    style === 'emoji_c'
      ? pickNextFromPool(EMOJI_CTA_POOL, rot.last_cta, recentCtaSet)
      : pickNextFromPool(CTA_WORDING_POOL, rot.last_cta, recentCtaSet);

  const pinnedComment = pickNextFromPool(PINNED_COMMENT_POOL, rot.last_pinned_comment);
  const neighborhood = String(input.neighborhood || '').trim();
  const hashtags = selectRotatedHashtags(market, neighborhood, rot.recent_hashtag_sets);

  const overlay = buildOverlayLines({
    layout,
    style,
    postType,
    beds,
    baths,
    priceMonthly,
    city: market.city,
    state: market.state,
    bridgeLine,
  });

  const captionLine1 = `${beds} bed ${baths} bath rental in ${market.city}, ${market.state} — $${formatPrice(priceMonthly)}/month.`;
  let fullCaption = '';
  if (style === 'emoji_c') {
    const emojiService = pickNextFromPool(EMOJI_SERVICE_PARAGRAPH_POOL, rot.last_service_paragraph);
    fullCaption = [
      `🛏️ ${beds} Beds | 🛁 ${baths} Baths`,
      `📍 ${market.city}, ${market.state}`,
      `💰 $${formatPrice(priceMonthly)}/month`,
      '',
      emojiService,
      '',
      ctaLine,
      '',
      hashtags.join(' '),
    ].join('\n');
  } else if (postType === 'executive') {
    fullCaption = [
      captionLine1,
      'We have properties for every budget — and options in other locations too.',
      ctaLine,
      hashtags.join(' '),
    ].join('\n');
  } else {
    fullCaption = [captionLine1, ctaLine, hashtags.join(' ')].join('\n');
  }

  const fbTrust = pickNextFromPool(FB_TRUST_SIGNALS, rot.last_trust_signal);
  const facebookCaption = [
    `${beds} Beds | ${baths} Baths | $${formatPrice(priceMonthly)}/month | ${market.city}, ${market.state}`,
    '',
    `Rental home in ${market.city}. ${fbTrust}`,
    '',
    hashtags.slice(0, 5).join(' '),
  ].join('\n');

  if (style === 'facebook_stripped') {
    fullCaption = facebookCaption;
  }

  const plan: PropertyPostPlan = {
    postType,
    style,
    city: market.city,
    state: market.state,
    neighborhood,
    beds,
    baths,
    priceMonthly,
    isIllustrativePrice: !hasExplicitPrice,
    layout,
    overlayTopLines: overlay.top,
    overlayBottomLines: overlay.bottom,
    overlayBlock: overlay.block,
    bridgeLine,
    captionLine1,
    ctaLine,
    hashtags,
    fullCaption,
    pinnedComment,
    facebookCaption,
    locationTag: `${market.city}, ${market.state}`,
    trimStartSec: Math.max(0, Number(input.trimStartSec) || 0),
    trimEndSec: input.trimEndSec && Number(input.trimEndSec) > 0 ? Number(input.trimEndSec) : null,
    coverOffsetMs: Math.max(0, Math.round(Number(input.coverOffsetMs ?? 3000))),
    burnOverlay: input.burnOverlay !== false,
    muteAudio: Boolean(input.muteAudio),
    refreshFingerprint: input.refreshFingerprint !== false,
    compliancePassed: true,
    complianceIssues: [],
    reviewStatus: 'draft',
    updatedAt: now,
  };

  const validation = validatePropertyPostPlan(plan);
  plan.compliancePassed = validation.passed;
  plan.complianceIssues = validation.issues;
  return plan;
}

export function rebuildPlanText(plan: PropertyPostPlan): PropertyPostPlan {
  const overlay = buildOverlayLines({
    layout: plan.layout,
    style: plan.style,
    postType: plan.postType,
    beds: plan.beds,
    baths: plan.baths,
    priceMonthly: plan.priceMonthly,
    city: plan.city,
    state: plan.state,
    bridgeLine: plan.bridgeLine || OVERLAY_BRIDGE_POOL[0],
  });
  const market = findCityMarket(plan.city, plan.state);
  const captionLine1 = `${plan.beds} bed ${plan.baths} bath rental in ${plan.city}, ${plan.state} — $${formatPrice(plan.priceMonthly)}/month.`;
  const cleanTags = (plan.hashtags || []).slice(0, 5);
  while (cleanTags.length < 5 && market) {
    const extra = ['#RentalHomes', '#ApartmentTour', '#HouseHunting', market.stateTag, market.cityTag].find(
      (t) => !cleanTags.includes(t)
    );
    if (!extra) break;
    cleanTags.push(extra);
  }

  let fullCaption = plan.fullCaption;
  if (plan.style === 'facebook_stripped') {
    fullCaption = [
      `${plan.beds} Beds | ${plan.baths} Baths | $${formatPrice(plan.priceMonthly)}/month | ${plan.city}, ${plan.state}`,
      '',
      `Rental home in ${plan.city}. Available options nearby.`,
      '',
      cleanTags.slice(0, 5).join(' '),
    ].join('\n');
  } else if (plan.style === 'emoji_c') {
    fullCaption = [
      `🛏️ ${plan.beds} Beds | 🛁 ${plan.baths} Baths`,
      `📍 ${plan.city}, ${plan.state}`,
      `💰 $${formatPrice(plan.priceMonthly)}/month`,
      '',
      EMOJI_SERVICE_PARAGRAPH_POOL[0],
      '',
      plan.ctaLine.startsWith('📲') ? plan.ctaLine : `📲 ${plan.ctaLine}`,
      '',
      cleanTags.join(' '),
    ].join('\n');
  } else if (plan.postType === 'executive') {
    fullCaption = [
      captionLine1,
      'We have properties for every budget — and options in other locations too.',
      plan.ctaLine,
      cleanTags.join(' '),
    ].join('\n');
  } else {
    fullCaption = [captionLine1, plan.ctaLine, cleanTags.join(' ')].join('\n');
  }

  const next: PropertyPostPlan = {
    ...plan,
    overlayTopLines: overlay.top,
    overlayBottomLines: overlay.bottom,
    overlayBlock: overlay.block,
    captionLine1,
    hashtags: cleanTags,
    fullCaption,
    locationTag: `${plan.city}, ${plan.state}`,
    updatedAt: Date.now(),
  };
  const v = validatePropertyPostPlan(next);
  next.compliancePassed = v.passed;
  next.complianceIssues = v.issues;
  return next;
}

/**
 * Computes the next spaced schedule slot between 6:00 PM and 10:00 PM local,
 * capping at 2 posts per day per account (spaced ~3.5h apart, e.g. 6:15 PM & 9:35 PM).
 */
export function computeNextSpacedSlot(existingScheduledMs: number[], nowMs = Date.now()): number {
  const WINDOW_HOURS: Array<[number, number]> = [
    [18, 15], // 6:15 PM
    [21, 35], // 9:35 PM
  ];
  const minLeadMs = 15 * 60 * 1000;
  const minGapMs = 3 * 60 * 60 * 1000;

  const base = new Date(nowMs);
  for (let dayOffset = 0; dayOffset < 30; dayOffset += 1) {
    const dayStart = new Date(base.getFullYear(), base.getMonth(), base.getDate() + dayOffset, 0, 0, 0, 0);
    const dayEnd = dayStart.getTime() + 24 * 60 * 60 * 1000;
    const onThisDay = existingScheduledMs.filter((ts) => ts >= dayStart.getTime() && ts < dayEnd);
    if (onThisDay.length >= 2) continue;

    for (const [hr, min] of WINDOW_HOURS) {
      const candidate = new Date(
        dayStart.getFullYear(),
        dayStart.getMonth(),
        dayStart.getDate(),
        hr,
        min,
        0,
        0
      ).getTime();
      if (candidate < nowMs + minLeadMs) continue;
      const tooClose = onThisDay.some((ts) => Math.abs(ts - candidate) < minGapMs);
      if (!tooClose) return candidate;
    }
  }
  return nowMs + 60 * 60 * 1000;
}
