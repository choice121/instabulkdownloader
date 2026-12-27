import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import type {
  CityMarketPreset,
  OverlayLayoutCode,
  PropertyIntentMode,
  PropertyPostPlan,
  PropertyPostStyle,
  PropertyPostType,
} from '../src/types/instagram';
import { isSupabaseConfigured } from './supabaseSync';

export const MAX_DAILY_POSTS_PER_ACCOUNT = 5;
export const DEFAULT_SCHEDULE_TIMEZONE = 'America/Chicago';

// Permanent source blocklist: owner already posted clips from @therealtyinfluence_htx (36 posts)
export const BLOCKED_SOURCE_HANDLES = new Set(['therealtyinfluence_htx']);

export function isBlockedSourceHandle(handleOrUrl: string): boolean {
  const clean = String(handleOrUrl || '')
    .toLowerCase()
    .replace(/^https?:\/\/(?:www\.)?instagram\.com\//, '')
    .replace(/^@/, '')
    .split(/[/?#]/)[0]
    .trim();
  return BLOCKED_SOURCE_HANDLES.has(clean);
}

export const RENTAGAIN_SECOND_CHANCE_CITIES = [
  'Dallas',
  'Houston',
  'San Antonio',
  'Fort Worth',
  'Austin',
  'Charlotte',
  'Oklahoma City',
  'Columbus',
  'Cleveland',
  'Cincinnati',
];

const VALUE_TIER_PRICING: Record<string, { p2: number; p3: number; p33: number; p4: number; exec: number }> = {
  'Cleveland': { p2: 895, p3: 1095, p33: 1225, p4: 1275, exec: 1395 },
  'Cincinnati': { p2: 950, p3: 1150, p33: 1295, p4: 1350, exec: 1450 },
  'Oklahoma City': { p2: 975, p3: 1195, p33: 1350, p4: 1375, exec: 1495 },
  'Columbus': { p2: 1050, p3: 1275, p33: 1425, p4: 1450, exec: 1595 },
  'San Antonio': { p2: 1050, p3: 1275, p33: 1425, p4: 1450, exec: 1575 },
  'Houston': { p2: 1075, p3: 1295, p33: 1450, p4: 1495, exec: 1595 },
  'Fort Worth': { p2: 1095, p3: 1350, p33: 1495, p4: 1550, exec: 1650 },
  'Austin': { p2: 1195, p3: 1450, p33: 1595, p4: 1650, exec: 1795 },
  'Charlotte': { p2: 1225, p3: 1495, p33: 1650, p4: 1695, exec: 1795 },
  'Dallas': { p2: 1250, p3: 1550, p33: 1695, p4: 1750, exec: 1850 },
};

export const APPROVED_CITY_MARKETS: CityMarketPreset[] = [
  {
    city: 'Oklahoma City',
    state: 'OK',
    stateFull: 'Oklahoma',
    executiveAllowed: true,
    geoPod: 'ok_kc',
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
    geoPod: 'ok_kc',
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
    geoPod: 'ok_kc',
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
    geoPod: 'ok_kc',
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
    geoPod: 'ok_kc',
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
    geoPod: 'ok_kc',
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'sunbelt_se',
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
    geoPod: 'sunbelt_se',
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
    geoPod: 'sunbelt_se',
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
    geoPod: 'tx_okc',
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
    geoPod: 'tx_okc',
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
    executiveAllowed: true,
    geoPod: 'tx_okc',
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
    geoPod: 'tx_okc',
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
    geoPod: 'tx_okc',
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
    geoPod: 'sunbelt_se',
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
    geoPod: 'sunbelt_se',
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
    geoPod: 'ok_kc',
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
    geoPod: 'sunbelt_se',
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
    executiveAllowed: true,
    geoPod: 'sunbelt_se',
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
    geoPod: 'midwest_north',
    manualOnly: true,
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
  "Need a home in a different city? Send your target location to the number in our profile and we'll match what's open.",
  "Checking another market? Text the number in our bio with the city you want and we'll send open rentals.",
  "Want options in your city instead? Message the profile number with your area and we'll pull what's available.",
  "Ready to look in your area? Drop your city to the number in our profile and we'll send current openings.",
  "Save this tour for your move — or drop your city below and text the number in our profile for open rentals.",
  "Comparing areas? Save this walkthrough and message the profile number with the city you want to see next.",
  "Comment the city you're searching in, then text the number in our profile so we can send matching rentals.",
  "Bookmark this tour for later and text the number in our bio with your preferred city, beds, and timeline.",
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

const SECOND_CHANCE_BRIDGE_POOL = [
  'Second-chance homes available',
  'Dedicated fresh-start homes',
  'Rental homes — hurdles accepted',
  'Flexible rental history accepted',
];

const SECOND_CHANCE_CAPTION_POOL = [
  'Dedicated second-chance options accept past evictions and broken leases across Texas, Charlotte, OKC, and Ohio.',
  'We maintain dedicated rental homes for eviction histories, broken leases, and credit rebuilds — direct options open now.',
  'Past eviction or broken lease on your record? Dedicated second-chance options accept those situations across TX, NC, OKC, and OH.',
  'No guessing — dedicated second-chance housing options are open for past evictions, broken leases, and fresh starts.',
];

const INFO_AWARENESS_THEMES: Array<{
  title: string;
  bullets: string[];
  captionHook: string;
  tags: string[];
}> = [
  {
    title: 'Evictions & Broken Leases Accepted',
    bullets: [
      'Dedicated second-chance homes open now',
      'Texas, Charlotte, OKC & Ohio metros',
      'Direct options for credit rebuilds too',
    ],
    captionHook:
      'Evictions and broken leases are accepted through our dedicated second-chance rental options in Dallas, Houston, San Antonio, Austin, Charlotte, Oklahoma City, Columbus, Cleveland, and Cincinnati.',
    tags: ['#SecondChanceHousing', '#EvictionFriendly', '#BrokenLeaseHelp', '#SecondChanceRentals', '#FreshStartRentals'],
  },
  {
    title: 'Dedicated Options For Fresh Starts',
    bullets: [
      'Built for past eviction history',
      'Broken lease backgrounds accepted',
      'Multiple bedrooms & metro areas open',
    ],
    captionHook:
      'We do not guess on past evictions — dedicated second-chance options accept eviction and broken-lease backgrounds across TX, Charlotte, OKC, and OH.',
    tags: ['#SecondChanceLeasing', '#EvictionFriendlyHomes', '#HoustonRentals', '#DallasRentals', '#FlexibleLease'],
  },
  {
    title: 'Ready To Move After A Broken Lease?',
    bullets: [
      'Have income proof ready to go',
      'Know your target city & bedrooms',
      'Share your preferred move-in date',
    ],
    captionHook:
      'Moving forward after an eviction or broken lease? Dedicated housing options are open across Texas, Charlotte, Oklahoma City, Columbus, Cleveland, and Cincinnati.',
    tags: ['#BrokenLeaseRentals', '#SecondChanceHousing', '#CharlotteRentals', '#OKCRentals', '#FreshStartRentals'],
  },
  {
    title: 'Drop Your City Below',
    bullets: [
      'Dallas · Houston · San Antonio · Austin',
      'Charlotte · Oklahoma City',
      'Columbus · Cleveland · Cincinnati',
    ],
    captionHook:
      'Dedicated second-chance options accept past evictions and broken leases in TX, Charlotte, OKC, and Ohio. Comment your city below or reach out via the link in our profile.',
    tags: ['#SecondChanceRentals', '#ColumbusRentals', '#ClevelandRentals', '#CincinnatiRentals', '#SecondChanceHousing'],
  },
  {
    title: 'Real Second-Chance Housing Is Open',
    bullets: [
      'Eviction & broken-lease options ready',
      'Major TX, NC, OK & OH cities covered',
      'Reach out with your city & timeline',
    ],
    captionHook:
      'Past eviction or broken lease? Dedicated second-chance options accept those histories across Dallas, Houston, Fort Worth, Charlotte, OKC, and Ohio.',
    tags: ['#EvictionFriendly', '#FlexibleRentals', '#AustinRentals', '#SanAntonioRentals', '#SecondChanceLeasing'],
  },
];

const FB_TRUST_SIGNALS = [
  'Pet-friendly.',
  'Parking included.',
  'Garage.',
  'Available options nearby.',
];

const DISCOVERY_TAGS_SLOT2 = [
  '#HouseTour',
  '#ApartmentTour',
  '#HomeWalkthrough',
  '#PropertyTour',
  '#HomeTour',
];
const INTENT_TAGS_SLOT3 = [
  '#RentalProperty',
  '#HouseHunting',
  '#AvailableNow',
  '#RentalLiving',
  '#ApartmentHunting',
];
const BROAD_TAGS_SLOT5 = [
  '#LocalRentals',
  '#RentalHomes',
  '#ApartmentsForRent',
  '#CityLiving',
];
const SECOND_CHANCE_SEARCH_TAGS = [
  '#SecondChanceHousing',
  '#FlexibleLease',
  '#SecondChanceRentals',
  '#SecondChanceLeasing',
  '#FreshStartRentals',
  '#FlexibleRentals',
];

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

export interface ParsedPropertySpecs {
  rawBeds?: number;
  beds?: number;
  baths?: number;
  sqft?: number;
  hasAcreage?: boolean;
  isCustom?: boolean;
  hasBigYard?: boolean;
  hasPool?: boolean;
  isManufactured?: boolean;
}

export function parsePropertySpecsFromCaption(sourceCaption: string): ParsedPropertySpecs {
  const text = String(sourceCaption || '').replace(/\uFE0F/g, '');
  if (!text.trim()) return {};

  // Match "3 bed", "3-bedroom", "3br", "3bd", "3 🛏", etc.
  const bedMatch =
    text.match(/\b([1-6])\s*(?:\+\s*)?(?:-|\s)?(?:beds?|bedrooms?|br|bd)\b/i) ||
    text.match(/\b([1-6])\s*🛏/);
  // Match "2 bath", "2-bathroom", "2.5 bath", "2ba", "2 🛁", etc.
  const bathMatch =
    text.match(/\b([1-4](?:\.\d+)?)\s*(?:-|\s)?(?:baths?|bathrooms?|ba)\b/i) ||
    text.match(/\b([1-4](?:\.\d+)?)\s*🛁/);
  // Match "1,488 sqft", "1,400+ Sq Ft", "2,200 square feet"
  const sqftMatch = text.match(/\b(\d{1},?\d{3}|\d{3,4})\s*\+?\s*(?:sq\.?\s*ft\.?|sqft|square\s*feet)\b/i);

  const rawBedNum = bedMatch ? Number(bedMatch[1]) : NaN;
  const rawBeds = Number.isFinite(rawBedNum) && rawBedNum >= 1 ? rawBedNum : undefined;
  const beds =
    rawBeds !== undefined ? (rawBeds <= 2 ? 2 : rawBeds === 3 ? 3 : 4) : undefined;

  const rawBathNum = bathMatch ? Math.round(Number(bathMatch[1])) : NaN;
  const baths =
    Number.isFinite(rawBathNum) && rawBathNum >= 1
      ? Math.max(1, Math.min(3, rawBathNum))
      : undefined;

  const rawSqft = sqftMatch ? Number(sqftMatch[1].replace(/,/g, '')) : NaN;
  const sqft = Number.isFinite(rawSqft) && rawSqft >= 400 && rawSqft <= 12_000 ? rawSqft : undefined;

  return {
    rawBeds,
    beds,
    baths,
    sqft,
    hasAcreage: /\b(?:acre|acres)\b/i.test(text),
    isCustom: /\bcustom\s+home\b/i.test(text),
    hasBigYard: /\b(?:big|large|huge)\s+(?:back)?yard\b/i.test(text),
    hasPool: /\b(?:swimming\s+pool|in-?ground\s+pool|private\s+pool|pool\s+home|\bpool\b)\b/i.test(text),
    isManufactured: /\b(?:manufactured|mobile)\s+home\b/i.test(text),
  };
}

function roundToMeaningfulRent(price: number, minFloor = 1095): number {
  const clamped = Math.max(minFloor, price);
  const rounded25 = Math.round(clamped / 25) * 25;
  // Slightly prefer classic *95 / *75 / *50 / *25 rental price endings
  return rounded25 % 100 === 0 ? rounded25 - 5 : rounded25;
}

export function defaultPriceForMarket(
  market: CityMarketPreset,
  beds: number,
  baths: number,
  postType: PropertyPostType,
  specs?: ParsedPropertySpecs,
  pricingTier: 'standard' | 'value' = 'standard'
): number {
  const valuePreset = pricingTier === 'value' ? VALUE_TIER_PRICING[market.city] : undefined;
  if (postType === 'executive') return valuePreset ? valuePreset.exec : market.executivePrice;

  let price = valuePreset ? valuePreset.p2 : market.defaultPrice2x2;
  if (beds >= 4) price = valuePreset ? valuePreset.p4 : market.defaultPrice4x2;
  else if (beds === 3 && baths >= 3) price = valuePreset ? valuePreset.p33 : market.defaultPrice3x3;
  else if (beds >= 3) price = valuePreset ? valuePreset.p3 : market.defaultPrice3x2;

  const base3x2 = valuePreset ? valuePreset.p3 : market.defaultPrice3x2;
  const base4x2 = valuePreset ? valuePreset.p4 : market.defaultPrice4x2;

  // Adjust for 1-bath 3+ bed homes (extra realistic discount on rare 4bd/1ba layouts)
  if (beds >= 4 && baths === 1) {
    price -= base4x2 >= 1800 ? 250 : 175;
  } else if (beds >= 3 && baths === 1) {
    price -= base3x2 >= 1650 ? 150 : 100;
  }

  // Adjust for 5+ bedrooms capped to 4-bed display
  if (specs?.rawBeds && specs.rawBeds >= 5) {
    price += pricingTier === 'value' ? 125 : 175;
  }

  // Adjust for larger interior square footage so big homes don't look suspiciously underpriced
  if (specs?.sqft) {
    if (specs.sqft >= 2000) price += pricingTier === 'value' ? 125 : 200;
    else if (specs.sqft >= 1400 && beds <= 2) price += pricingTier === 'value' ? 100 : 150;
    else if (specs.sqft >= 1400 && beds >= 3) price += pricingTier === 'value' ? 75 : 100;
  }

  // Mild realistic tiering for acreage / custom build / big yard / pool / manufactured
  if (specs?.hasAcreage || specs?.isCustom) {
    price += specs.hasAcreage && specs.isCustom ? 150 : 100;
  } else if (specs?.hasBigYard) {
    price += 50;
  }
  if (specs?.hasPool) {
    price += 100;
  }
  if (specs?.isManufactured && !(specs?.rawBeds && specs.rawBeds >= 5)) {
    price -= 100;
  }

  return roundToMeaningfulRent(price, pricingTier === 'value' ? 895 : 1095);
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
  const trimmedCtas = existing.recent_cta_history.filter((entry) => entry && entry.at >= cutoff48h);
  const lastCtaEntry = trimmedCtas[trimmedCtas.length - 1];
  const isDuplicateBurst = Boolean(
    lastCtaEntry && lastCtaEntry.text === plan.ctaLine && now - lastCtaEntry.at < 60_000 && existing.last_city === plan.city
  );
  const nextCtaHistory = isDuplicateBurst
    ? [...trimmedCtas.slice(0, -1), { text: plan.ctaLine, at: now }].slice(-12)
    : [...trimmedCtas, { text: plan.ctaLine, at: now }].slice(-12);

  const incomingSig = plan.hashtags.map((t) => t.toLowerCase()).join('|');
  const dedupedHashtags = existing.recent_hashtag_sets.filter(
    (set) => Array.isArray(set) && set.map((t) => String(t).toLowerCase()).join('|') !== incomingSig
  );
  const nextHashtagHistory = [plan.hashtags, ...dedupedHashtags].slice(0, 8);
  const nextRecentCities = [plan.city, ...existing.recent_cities.filter((c) => c !== plan.city)].slice(0, 10);
  const nextOkcCounter =
    plan.city === 'Oklahoma City'
      ? isDuplicateBurst
        ? existing.okc_counter
        : existing.okc_counter + 1
      : 0;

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
      okc_counter: nextOkcCounter,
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

function resolveAccountGeoPod(accountKey: string, accountLabel?: string): {
  podId: 'tx_okc' | 'rentagain_sc' | 'sunbelt_se' | 'all_sunbelt';
  preferredOkc: boolean;
  defaultPricingTier: 'standard' | 'value';
} {
  const hint = `${accountKey} ${accountLabel || ''}`.toLowerCase();
  if (/rentagainwithchoi|6b2fa1f901be4a856c0648e8/.test(hint)) {
    return { podId: 'rentagain_sc', preferredOkc: false, defaultPricingTier: 'value' };
  }
  if (/choiceproperties|6b2f394001be4a856c00a007/.test(hint)) {
    return { podId: 'tx_okc', preferredOkc: true, defaultPricingTier: 'standard' };
  }
  if (/choicerentalsolutions|6b2fa15401be4a856c063fdb/.test(hint)) {
    return { podId: 'sunbelt_se', preferredOkc: false, defaultPricingTier: 'standard' };
  }
  return { podId: 'all_sunbelt', preferredOkc: false, defaultPricingTier: 'standard' };
}

function getActiveRotationMarkets(
  accountKey: string,
  accountLabel?: string,
  postType: PropertyPostType = 'standard'
): CityMarketPreset[] {
  const sunbeltSafe = APPROVED_CITY_MARKETS.filter((m) => !m.manualOnly);
  const { podId } = resolveAccountGeoPod(accountKey, accountLabel);

  let pool: CityMarketPreset[];
  if (podId === 'rentagain_sc') {
    // Dedicated Second-Chance lane: TX big cities + Charlotte + OKC + Columbus/Cleveland/Cincinnati
    pool = APPROVED_CITY_MARKETS.filter((m) => RENTAGAIN_SECOND_CHANCE_CITIES.includes(m.city));
  } else if (podId === 'tx_okc') {
    pool = sunbeltSafe.filter((m) => m.geoPod === 'tx_okc' || m.state === 'OK');
  } else if (podId === 'sunbelt_se') {
    pool = sunbeltSafe.filter((m) => m.geoPod === 'sunbelt_se' || m.city === 'Kansas City');
  } else {
    pool = sunbeltSafe;
  }

  if (postType === 'executive') {
    const execInPod = pool.filter((m) => m.executiveAllowed);
    if (execInPod.length > 0) return execInPod;
    return sunbeltSafe.filter((m) => m.executiveAllowed);
  }

  return pool.length > 0 ? pool : sunbeltSafe;
}

function pickNextCity(
  rot: RotationRow,
  postType: PropertyPostType,
  okcWeighted = false,
  accountKey = 'default',
  accountLabel?: string
): CityMarketPreset {
  const pool = getActiveRotationMarkets(accountKey, accountLabel, postType);
  const pod = resolveAccountGeoPod(accountKey, accountLabel);
  if (postType === 'executive') {
    return pool.find((m) => m.city !== rot.last_city) || pool[0];
  }
  if ((okcWeighted || pod.preferredOkc) && rot.okc_counter < 2 && rot.last_city !== 'Oklahoma City') {
    const okc = pool.find((m) => m.city === 'Oklahoma City');
    if (okc && rot.recent_cities[0] !== 'Oklahoma City') return okc;
  }
  const candidates = pool.filter((m) => m.city !== rot.last_city);
  const notRecentlyUsed = candidates.filter((m) => !rot.recent_cities.slice(0, 3).includes(m.city));
  return notRecentlyUsed[0] || candidates[0] || pool[0] || APPROVED_CITY_MARKETS[0];
}

function buildOverlayLines(input: {
  layout: OverlayLayoutCode;
  style: PropertyPostStyle;
  postType: PropertyPostType;
  intentMode?: 'discovery' | 'second_chance';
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
  recentSets: string[][],
  intentMode: 'discovery' | 'second_chance' = 'discovery',
  seedOffset = 0
): string[] {
  const prevKeys = new Set(recentSets.slice(0, 6).map((arr) => arr.join(' ').toLowerCase()));
  const lastSet = new Set((recentSets[0] || []).map((t) => t.toLowerCase()));
  const slot1 = market.cityTag;
  const customNeighTag = neighborhood
    ? `#${neighborhood.replace(/^#/, '').replace(/[^a-zA-Z0-9]+/g, '')}`
    : '';
  const slot4Options =
    customNeighTag && customNeighTag.length > 2
      ? [customNeighTag]
      : [...(market.neighborhoods || []), market.altCityTag, market.stateTag].filter(
          (t, i, arr) => Boolean(t) && t !== slot1 && arr.indexOf(t) === i
        );

  const cityHash = Array.from(market.city).reduce((acc, ch) => acc + ch.charCodeAt(0), 0);
  const startIdx = Math.abs(seedOffset + cityHash + recentSets.length);

  for (let offset = 0; offset < 24; offset += 1) {
    const idx = startIdx + offset;
    const s2Pool =
      offset < 12 ? DISCOVERY_TAGS_SLOT2.filter((t) => !lastSet.has(t.toLowerCase())) : DISCOVERY_TAGS_SLOT2;
    const slot2 = (s2Pool.length > 0 ? s2Pool : DISCOVERY_TAGS_SLOT2)[idx % Math.max(1, s2Pool.length || DISCOVERY_TAGS_SLOT2.length)];

    const s3Base = INTENT_TAGS_SLOT3.filter((t) => t !== slot2);
    const s3Pool = offset < 12 ? s3Base.filter((t) => !lastSet.has(t.toLowerCase())) : s3Base;
    const slot3 = (s3Pool.length > 0 ? s3Pool : s3Base)[(idx + offset * 2) % Math.max(1, s3Pool.length || s3Base.length)] || '#RentalProperty';

    const s4Pool = offset < 12 ? slot4Options.filter((t) => !lastSet.has(t.toLowerCase())) : slot4Options;
    const slot4 = (s4Pool.length > 0 ? s4Pool : slot4Options)[idx % Math.max(1, s4Pool.length || slot4Options.length)] || market.stateTag;

    const slot5Base = (
      intentMode === 'second_chance'
        ? SECOND_CHANCE_SEARCH_TAGS
        : [market.stateTag, ...BROAD_TAGS_SLOT5].filter((t, i, arr) => arr.indexOf(t) === i)
    ).filter((t) => t !== slot1 && t !== slot2 && t !== slot3 && t !== slot4);
    const s5Pool = offset < 12 ? slot5Base.filter((t) => !lastSet.has(t.toLowerCase())) : slot5Base;
    const slot5 = (s5Pool.length > 0 ? s5Pool : slot5Base)[idx % Math.max(1, s5Pool.length || slot5Base.length)] || slot5Base[0];

    const candidate = [slot1, slot2, slot3, slot4, slot5];
    if (!prevKeys.has(candidate.join(' ').toLowerCase())) {
      return candidate;
    }
  }

  return [
    slot1,
    '#HouseTour',
    '#RentalProperty',
    slot4Options[0] || market.altCityTag || market.stateTag,
    intentMode === 'second_chance' ? '#SecondChanceHousing' : '#LocalRentals',
  ];
}

export function validatePropertyPostPlan(
  plan: PropertyPostPlan,
  options?: { allowVerifiedAmenities?: boolean; sameDayScheduledCount?: number }
): { passed: boolean; issues: string[] } {
  const issues: string[] = [];
  const captionLower = plan.fullCaption.toLowerCase();
  const overlayLower = plan.overlayBlock.toLowerCase();
  const combinedMain = `${overlayLower}\n${captionLower}`;
  const effectiveIntent: 'discovery' | 'second_chance' =
    plan.intentMode === 'second_chance' ? 'second_chance' : 'discovery';

  const bannedAlways: Array<[RegExp, string]> = [
    [/\bguaranteed\b|\bguarantee\b/i, 'Remove "guaranteed" wording.'],
    [/\bcall\b/i, 'Remove "call" wording (text profile number only).'],
    [/choice\s*properties/i, 'Never include brand name "Choice Properties".'],
    [/\bfor\s+rent\b/i, 'Never write "for rent" (use "rental", "apartment", or "available").'],
    [/\bmove[\s-]?in\s+ready\b/i, 'Remove banned phrase "move-in ready".'],
    [/\bno\s+application\s+fee\b/i, 'Remove "no application fee".'],
    [/\bno\s+credit\s+check\b|\bbad\s+credit\s+ok\b/i, 'Avoid "no credit check" / "bad credit ok" spam triggers.'],
    [/\beveryone\s+qualifies\b|\bfast\s+approval\b/i, 'Remove approval guarantee claims.'],
    [/\b(?:below\s+market|cheap|discount(?:ed)?|affordable)\b/i, 'Avoid discount labels ("cheap", "below market", "affordable").'],
    [/#(?:fyp|foryou|viral|trending|pov)\b/i, 'Remove spam/viral-noise hashtags (#fyp, #viral, etc.).'],
    [/\bno\s+public\s+comments?\b/i, 'Remove disallowed public-comment restriction phrase.'],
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
    if (
      effectiveIntent === 'discovery' &&
      /\b(?:eviction|evictions|broken\s+lease|credit\s+check|no\s+credit|bad\s+credit|denials?)\b/i.test(combinedMain)
    ) {
      issues.push('Reach v2 discovery posts keep eviction/credit messaging ONLY in the Pinned Comment (use Second-Chance intent mode to include safe inquiry copy).');
    }
    if (
      effectiveIntent === 'second_chance' &&
      /\b(?:eviction|evictions|broken\s+lease|bad\s+credit)\b/i.test(overlayLower)
    ) {
      issues.push('Keep "eviction / broken lease / bad credit" out of burned-in video overlays; put safe flexible-screening text in caption only.');
    }
    if (/any\s+state[\s,]+any\s+city/i.test(combinedMain) && plan.postType !== 'executive') {
      issues.push('"Any state, any city" is restricted to Executive posts only.');
    }
    if (/[\u{1F300}-\u{1FAFF}]/u.test(plan.overlayBlock) || /[\u{1F300}-\u{1FAFF}]/u.test(plan.fullCaption)) {
      issues.push('Reach v2 prohibits emojis in the overlay and main caption.');
    }
  }

  if (plan.postType !== 'info_awareness') {
    if (!plan.city.trim() || !plan.state.trim()) {
      issues.push('City and State are required.');
    }
    if (!Number.isFinite(plan.priceMonthly) || plan.priceMonthly <= 0) {
      issues.push('Monthly rent price is required.');
    }
    if (!/\b(?:rental|apartment|available|properties|homes)\b/i.test(overlayLower)) {
      issues.push('Overlay must include a search keyword ("rental", "apartment", or "available").');
    }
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
  if ((options?.sameDayScheduledCount ?? 0) >= MAX_DAILY_POSTS_PER_ACCOUNT) {
    issues.push(
      `Spacing guardrail: this account already has ${MAX_DAILY_POSTS_PER_ACCOUNT} posts scheduled for this date.`
    );
  }

  return { passed: issues.length === 0, issues };
}

export async function generateInfoAwarenessPlan(input: {
  accountKey?: string;
  accountLabel?: string;
  themeIndex?: number;
  city?: string;
  state?: string;
}): Promise<PropertyPostPlan> {
  const accountKey = input.accountKey || 'rentagainwithchoi';
  const now = Date.now();
  const idx = Math.abs(input.themeIndex ?? Math.floor(now / 86_400_000)) % INFO_AWARENESS_THEMES.length;
  const theme = INFO_AWARENESS_THEMES[idx];
  const ctaLine = CTA_WORDING_POOL[idx % CTA_WORDING_POOL.length];
  const pinnedComment =
    'Dedicated second-chance housing options accept past evictions and broken leases in Dallas, Houston, San Antonio, Fort Worth, Austin, Charlotte, OKC, Columbus, Cleveland, and Cincinnati. Tap our profile link with your city, bedrooms, and move-in date.';
  const fullCaption = [theme.captionHook, ctaLine, theme.tags.join(' ')].join('\n');

  const plan: PropertyPostPlan = {
    postType: 'info_awareness',
    style: 'reach_v2',
    intentMode: 'second_chance',
    pricingTier: 'value',
    geoPod: 'rentagain_sc',
    infoCardTitle: theme.title,
    infoCardBullets: theme.bullets,
    city: input.city || 'Multi-City',
    state: input.state || 'US',
    neighborhood: '',
    beds: 0,
    baths: 0,
    priceMonthly: 0,
    isIllustrativePrice: false,
    layout: 'A',
    overlayTopLines: [theme.title],
    overlayBottomLines: theme.bullets,
    // Keep property-tour overlay compliance clean while card renderer draws infoCardTitle/Bullets directly
    overlayBlock: 'Second-chance housing options available across TX, Charlotte, OKC, and Ohio',
    bridgeLine: 'Second-chance options open',
    captionLine1: theme.captionHook,
    ctaLine,
    hashtags: theme.tags,
    fullCaption,
    pinnedComment,
    facebookCaption: fullCaption,
    locationTag: 'Texas, North Carolina, Oklahoma & Ohio',
    trimStartSec: 0,
    trimEndSec: null,
    coverOffsetMs: 2500,
    burnOverlay: true,
    muteAudio: false,
    refreshFingerprint: true,
    speedFactor: 1.0,
    zoomCropFactor: 1.04,
    mirrorVideo: false,
    audioRemixMode: 'library_music',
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

export async function generatePropertyPostPlan(input: {
  accountKey?: string;
  accountLabel?: string;
  city?: string;
  state?: string;
  neighborhood?: string;
  beds?: number;
  baths?: number;
  priceMonthly?: number | null;
  postType?: PropertyPostType;
  style?: PropertyPostStyle;
  intentMode?: PropertyIntentMode;
  pricingTier?: 'standard' | 'value';
  slotIndexInDay?: number;
  layout?: OverlayLayoutCode;
  sourceCaption?: string;
  okcWeighted?: boolean;
  burnOverlay?: boolean;
  muteAudio?: boolean;
  refreshFingerprint?: boolean;
  trimStartSec?: number;
  trimEndSec?: number | null;
  coverOffsetMs?: number;
  speedFactor?: number;
  zoomCropFactor?: number;
  mirrorVideo?: boolean;
  audioRemixMode?: 'library_music' | 'original' | 'unique_remix' | 'mute';
}): Promise<PropertyPostPlan> {
  const accountKey = input.accountKey || 'default';
  const postType: PropertyPostType =
    input.postType === 'executive' || input.postType === 'reach' ? input.postType : 'standard';
  const style: PropertyPostStyle =
    input.style === 'emoji_c' || input.style === 'facebook_stripped' ? input.style : 'reach_v2';

  const rot = await getRotationState(accountKey);

  // Resolve 3+2 daily intent cadence (slots 0,1,2 = discovery; slots 3,4 = second_chance)
  const resolvedIntent: 'discovery' | 'second_chance' =
    input.intentMode === 'second_chance'
      ? 'second_chance'
      : input.intentMode === 'discovery'
        ? 'discovery'
        : (typeof input.slotIndexInDay === 'number' ? input.slotIndexInDay % 5 >= 3 : rot.recent_hashtag_sets.length % 5 >= 3)
          ? 'second_chance'
          : 'discovery';

  const pod = resolveAccountGeoPod(accountKey, input.accountLabel);
  const pricingTier: 'standard' | 'value' = input.pricingTier || pod.defaultPricingTier;

  // Pick approved market anchored to account geo-pod
  let market = findCityMarket(input.city, input.state);
  if (!market) {
    market = pickNextCity(rot, postType, Boolean(input.okcWeighted), accountKey, input.accountLabel);
  }

  const parsedSpecs = parsePropertySpecsFromCaption(String(input.sourceCaption || ''));

  const beds = [2, 3, 4].includes(Number(input.beds))
    ? Number(input.beds)
    : parsedSpecs.beds ?? (postType === 'executive' ? 3 : 2);
  const baths = [1, 2, 3].includes(Number(input.baths)) ? Number(input.baths) : parsedSpecs.baths ?? 2;
  const hasExplicitPrice = Number.isFinite(Number(input.priceMonthly)) && Number(input.priceMonthly) > 0;
  const priceMonthly = hasExplicitPrice
    ? Math.round(Number(input.priceMonthly))
    : defaultPriceForMarket(market, beds, baths, postType, parsedSpecs, pricingTier);

  const layout: OverlayLayoutCode =
    input.layout && OVERLAY_LAYOUTS.includes(input.layout)
      ? input.layout
      : OVERLAY_LAYOUTS[(OVERLAY_LAYOUTS.indexOf((rot.last_layout as OverlayLayoutCode) || 'D') + 1) % OVERLAY_LAYOUTS.length];

  const bridgePool = resolvedIntent === 'second_chance' ? SECOND_CHANCE_BRIDGE_POOL : OVERLAY_BRIDGE_POOL;
  const bridgeLine = pickNextFromPool(bridgePool, rot.last_bridge);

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
  const tagSeed = (typeof input.slotIndexInDay === 'number' ? input.slotIndexInDay * 3 : 0) + (rot.okc_counter || 0);
  const hashtags = selectRotatedHashtags(market, neighborhood, rot.recent_hashtag_sets, resolvedIntent, tagSeed);

  const overlay = buildOverlayLines({
    layout,
    style,
    postType,
    intentMode: resolvedIntent,
    beds,
    baths,
    priceMonthly,
    city: market.city,
    state: market.state,
    bridgeLine,
  });

  const captionLine1 = `${beds} bed ${baths} bath rental in ${market.city}, ${market.state} — $${formatPrice(priceMonthly)}/month.`;
  const secondChanceLine = pickNextFromPool(SECOND_CHANCE_CAPTION_POOL, rot.last_service_paragraph);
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
    fullCaption =
      resolvedIntent === 'second_chance'
        ? [
            captionLine1,
            'We have properties for every budget — and options in other locations too.',
            secondChanceLine,
            ctaLine,
            hashtags.join(' '),
          ].join('\n')
        : [
            captionLine1,
            'We have properties for every budget — and options in other locations too.',
            ctaLine,
            hashtags.join(' '),
          ].join('\n');
  } else if (resolvedIntent === 'second_chance') {
    fullCaption = [captionLine1, secondChanceLine, ctaLine, hashtags.join(' ')].join('\n');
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
    intentMode: resolvedIntent,
    pricingTier,
    geoPod: pod.podId,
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
    muteAudio: input.audioRemixMode ? input.audioRemixMode === 'mute' : Boolean(input.muteAudio),
    refreshFingerprint: input.refreshFingerprint !== false,
    speedFactor:
      input.speedFactor && Number.isFinite(Number(input.speedFactor))
        ? Math.max(0.95, Math.min(1.12, Number(input.speedFactor)))
        : input.refreshFingerprint !== false
          ? 1.04
          : 1,
    zoomCropFactor:
      input.zoomCropFactor && Number.isFinite(Number(input.zoomCropFactor))
        ? Math.max(1, Math.min(1.15, Number(input.zoomCropFactor)))
        : input.refreshFingerprint !== false
          ? 1.05
          : 1,
    mirrorVideo: Boolean(input.mirrorVideo),
    audioRemixMode: input.audioRemixMode || (input.muteAudio ? 'mute' : 'library_music'),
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
  if (plan.postType === 'info_awareness') {
    const cleanTags = (plan.hashtags || []).slice(0, 5);
    const fullCaption = [plan.captionLine1, plan.ctaLine, cleanTags.join(' ')].filter(Boolean).join('\n');
    const next: PropertyPostPlan = {
      ...plan,
      intentMode: 'second_chance',
      pricingTier: 'value',
      hashtags: cleanTags,
      fullCaption,
      facebookCaption: fullCaption,
      updatedAt: Date.now(),
    };
    const v = validatePropertyPostPlan(next);
    next.compliancePassed = v.passed;
    next.complianceIssues = v.issues;
    return next;
  }
  const intentMode: 'discovery' | 'second_chance' =
    plan.intentMode === 'second_chance' ? 'second_chance' : 'discovery';
  const overlay = buildOverlayLines({
    layout: plan.layout,
    style: plan.style,
    postType: plan.postType,
    intentMode,
    beds: plan.beds,
    baths: plan.baths,
    priceMonthly: plan.priceMonthly,
    city: plan.city,
    state: plan.state,
    bridgeLine:
      plan.bridgeLine ||
      (intentMode === 'second_chance' ? SECOND_CHANCE_BRIDGE_POOL[0] : OVERLAY_BRIDGE_POOL[0]),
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
    fullCaption =
      intentMode === 'second_chance'
        ? [
            captionLine1,
            'We have properties for every budget — and options in other locations too.',
            SECOND_CHANCE_CAPTION_POOL[0],
            plan.ctaLine,
            cleanTags.join(' '),
          ].join('\n')
        : [
            captionLine1,
            'We have properties for every budget — and options in other locations too.',
            plan.ctaLine,
            cleanTags.join(' '),
          ].join('\n');
  } else if (intentMode === 'second_chance') {
    fullCaption = [captionLine1, SECOND_CHANCE_CAPTION_POOL[0], plan.ctaLine, cleanTags.join(' ')].join('\n');
  } else {
    fullCaption = [captionLine1, plan.ctaLine, cleanTags.join(' ')].join('\n');
  }

  const next: PropertyPostPlan = {
    ...plan,
    intentMode,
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

interface ZonedWallParts {
  year: number;
  month: number;
  day: number;
  hour: number;
  minute: number;
  second: number;
}

function getZonedParts(ms: number, timeZone: string): ZonedWallParts {
  const fmt = new Intl.DateTimeFormat('en-US', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hour12: false,
  });
  const parts = fmt.formatToParts(new Date(ms));
  const val = (type: string): number => Number(parts.find((p) => p.type === type)?.value || 0);
  const rawHour = val('hour');
  return {
    year: val('year'),
    month: val('month'),
    day: val('day'),
    hour: rawHour === 24 ? 0 : rawHour,
    minute: val('minute'),
    second: val('second'),
  };
}

export function getZonedDayKey(ms: number, timeZone = DEFAULT_SCHEDULE_TIMEZONE): string {
  const p = getZonedParts(ms, timeZone);
  return `${p.year}-${String(p.month).padStart(2, '0')}-${String(p.day).padStart(2, '0')}`;
}

function zonedWallTimeToUtcMs(
  year: number,
  month: number,
  day: number,
  hour: number,
  minute: number,
  timeZone = DEFAULT_SCHEDULE_TIMEZONE
): number {
  let guess = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
  for (let pass = 0; pass < 2; pass += 1) {
    const actual = getZonedParts(guess, timeZone);
    const actualUtc = Date.UTC(actual.year, actual.month - 1, actual.day, actual.hour, actual.minute, 0, 0);
    const desiredUtc = Date.UTC(year, month - 1, day, hour, minute, 0, 0);
    const diff = desiredUtc - actualUtc;
    if (diff === 0) break;
    guess += diff;
  }
  return guess;
}

/**
 * Computes the next spaced schedule slot between 9:15 AM and 9:45 PM in US Central (America/Chicago),
 * defaulting to a healthier 3 posts/day/account cadence (configurable 2–5) with organic ±18–35m jitter
 * so accounts never post on robotic :30/:50/:10 marks.
 */
export function computeNextSpacedSlot(
  existingScheduledMs: number[],
  nowMs = Date.now(),
  options?: {
    timeZone?: string;
    staggerMinutes?: number;
    maxDailyPosts?: number;
    jitterEnabled?: boolean;
    seed?: string;
  }
): number {
  const timeZone = options?.timeZone || DEFAULT_SCHEDULE_TIMEZONE;
  const staggerMinutes = Math.max(0, Math.min(55, Math.round(Number(options?.staggerMinutes) || 0)));
  const maxDaily = Math.max(1, Math.min(MAX_DAILY_POSTS_PER_ACCOUNT, Math.round(Number(options?.maxDailyPosts) || 3)));
  const jitterEnabled = options?.jitterEnabled !== false;

  const WINDOW_HOURS: Array<[number, number]> =
    maxDaily <= 2
      ? [
          [11, 15], // Midday discovery
          [18, 45], // Evening second-chance
        ]
      : maxDaily === 3
        ? [
            [10, 15], // Morning discovery
            [14, 30], // Afternoon discovery
            [19, 15], // Evening second-chance
          ]
        : [
            [9, 30],  // 9:30 AM US Central
            [12, 30], // 12:30 PM US Central
            [15, 30], // 3:30 PM US Central
            [18, 30], // 6:30 PM US Central
            [21, 30], // 9:30 PM US Central
          ];

  const minLeadMs = 15 * 60 * 1000;
  const minGapMs = 2.5 * 60 * 60 * 1000;

  const computeJitterMinutes = (dayKey: string, slotIdx: number): number => {
    if (!jitterEnabled) return 0;
    const key = `${dayKey}:${slotIdx}:${staggerMinutes}:${options?.seed || 'mba'}`;
    let h = 2166136261;
    for (let i = 0; i < key.length; i += 1) {
      h ^= key.charCodeAt(i);
      h = Math.imul(h, 16777619);
    }
    const u = Math.abs(h) % 1000;
    // Magnitude 18..35 min, deterministic random sign so schedule looks organic and stays repeatable
    const mag = 18 + (u % 18);
    return (u & 1) === 0 ? mag : -mag;
  };

  const baseParts = getZonedParts(nowMs, timeZone);
  for (let dayOffset = 0; dayOffset < 30; dayOffset += 1) {
    const utcDayProbe = new Date(Date.UTC(baseParts.year, baseParts.month - 1, baseParts.day + dayOffset, 12, 0, 0));
    const y = utcDayProbe.getUTCFullYear();
    const m = utcDayProbe.getUTCMonth() + 1;
    const d = utcDayProbe.getUTCDate();
    const targetDayKey = `${y}-${String(m).padStart(2, '0')}-${String(d).padStart(2, '0')}`;

    const onThisDay = existingScheduledMs.filter((ts) => getZonedDayKey(ts, timeZone) === targetDayKey);
    if (onThisDay.length >= maxDaily) continue;

    for (let slotIdx = 0; slotIdx < WINDOW_HOURS.length; slotIdx += 1) {
      const [hr, min] = WINDOW_HOURS[slotIdx];
      const jitterMs = computeJitterMinutes(targetDayKey, slotIdx) * 60 * 1000;
      const candidate =
        zonedWallTimeToUtcMs(y, m, d, hr, min, timeZone) + staggerMinutes * 60 * 1000 + jitterMs;
      if (candidate < nowMs + minLeadMs) continue;
      const tooClose = onThisDay.some((ts) => Math.abs(ts - candidate) < minGapMs);
      if (!tooClose) return candidate;
    }
  }
  return nowMs + 60 * 60 * 1000;
}
