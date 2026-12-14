import { QUOTES } from './cardQuotes';
import type { VisitorCardConfig, VisitorEntry } from '../types';

export type CardThemeId =
  | 'vintage-cream-gold'
  | 'royal-navy'
  | 'pastel-floral'
  | 'dark-neon'
  | 'sunset-memories'
  | 'botanical-friendship';

export type QuoteStyleId = 'warm' | 'playful' | 'poetic' | 'milestone';

export type TypographyVariantId = 'editorial-serif' | 'handwritten-letter' | 'storybook-classic';

export interface CardThemeMeta {
  id: CardThemeId;
  label: string;
  shortLabel: string;
  swatchPrimary: string;
  swatchAccent: string;
  borderStyleLabel: string;
}

export interface FriendshipEmblem {
  id: string;
  label: string;
  tagline: string;
}

export interface MoodHobbyEmblem {
  id: string;
  emoji: string;
  label: string;
}

export interface WaxSealStyle {
  id: string;
  emoji: string;
  label: string;
  monogram: string;
  tint: string;
}

export type SongLanguage = 'Tamil' | 'Malayalam' | 'English' | 'Telugu';

export interface SpotifyTrackDedication {
  trackId: string;
  url: string;
  title: string;
  artist: string;
  language?: SongLanguage;
  note?: string;
  artworkUrl?: string;
}

export const SONG_LANGUAGES: SongLanguage[] = ['Tamil', 'Malayalam', 'English', 'Telugu'];

export interface CardPersonalization {
  themeId: CardThemeId;
  emblemId: string;
  borderPatternIndex: number;
  illustrationIndex: number;
  typographyId: TypographyVariantId;
  quoteStyleId: QuoteStyleId;
  quoteIndex: number;
  moodId: string;
  sealId: string;
  threeWordTag: string;
  signatureDataUrl: string | null;
  spotifyTrack: SpotifyTrackDedication;
}

export const CARD_THEMES: CardThemeMeta[] = [
  {
    id: 'vintage-cream-gold',
    label: 'Vintage Cream & Gold',
    shortLabel: 'Cream & Gold',
    swatchPrimary: '#faf2df',
    swatchAccent: '#b8892c',
    borderStyleLabel: 'Heirloom Filigree',
  },
  {
    id: 'royal-navy',
    label: 'Royal Navy',
    shortLabel: 'Royal Navy',
    swatchPrimary: '#132647',
    swatchAccent: '#e2bb62',
    borderStyleLabel: 'Royal Crest Foil',
  },
  {
    id: 'pastel-floral',
    label: 'Pastel Floral',
    shortLabel: 'Pastel Floral',
    swatchPrimary: '#fff0f3',
    swatchAccent: '#c46482',
    borderStyleLabel: 'Pressed Petal Frame',
  },
  {
    id: 'dark-neon',
    label: 'Dark Neon',
    shortLabel: 'Dark Neon',
    swatchPrimary: '#11162b',
    swatchAccent: '#38e8ff',
    borderStyleLabel: 'Midnight Prism',
  },
  {
    id: 'sunset-memories',
    label: 'Sunset Memories',
    shortLabel: 'Sunset',
    swatchPrimary: '#ffefe0',
    swatchAccent: '#d96934',
    borderStyleLabel: 'Golden Horizon',
  },
  {
    id: 'botanical-friendship',
    label: 'Botanical Friendship',
    shortLabel: 'Botanical',
    swatchPrimary: '#eff6ee',
    swatchAccent: '#2b6a48',
    borderStyleLabel: 'Evergreen Vine',
  },
];

export const FRIENDSHIP_EMBLEMS: FriendshipEmblem[] = [
  { id: 'eternal-knot', label: 'Eternal Knot', tagline: 'Tied in shared memories' },
  { id: 'golden-compass', label: 'Golden Compass', tagline: 'Always finding our way back' },
  { id: 'twin-stars', label: 'Twin Stars', tagline: 'Bright even miles apart' },
  { id: 'heartbloom', label: 'Heartbloom Crest', tagline: 'Rooted in kindness' },
  { id: 'keepsake-key', label: 'Keepsake Key', tagline: 'Unlocked chapter of joy' },
  { id: 'sunrise-crest', label: 'Sunrise Emblem', tagline: 'New stories ahead' },
];

export const MOOD_HOBBY_EMBLEMS: MoodHobbyEmblem[] = [
  { id: 'coffee', emoji: '☕', label: 'Coffee Soul' },
  { id: 'music', emoji: '🎧', label: 'Music Vibe' },
  { id: 'sparkles', emoji: '✨', label: 'Starry Dreamer' },
  { id: 'camera', emoji: '📸', label: 'Memory Keeper' },
  { id: 'leaf', emoji: '🌿', label: 'Calm Spirit' },
  { id: 'book', emoji: '📖', label: 'Storyteller' },
  { id: 'sunshine', emoji: '🌻', label: 'Pure Sunshine' },
  { id: 'art', emoji: '🎨', label: 'Creative Heart' },
];

export const WAX_SEALS: WaxSealStyle[] = [
  { id: 'crimson-heart', emoji: '❤️', label: 'Crimson Heart Seal', monogram: '♥', tint: '#9e2634' },
  { id: 'gold-laurel', emoji: '🏅', label: 'Golden Laurel Stamp', monogram: '✦', tint: '#b58425' },
  { id: 'botanical-leaf', emoji: '🌿', label: 'Botanical Leaf Crest', monogram: '❀', tint: '#245b3d' },
  { id: 'midnight-star', emoji: '⭐', label: 'Midnight Star Seal', monogram: '★', tint: '#223d73' },
  { id: 'plum-butterfly', emoji: '🦋', label: 'Velvet Butterfly', monogram: '❖', tint: '#6f3b69' },
  { id: 'amber-infinity', emoji: '♾️', label: 'Amber Forever Seal', monogram: '∞', tint: '#b85324' },
];

export const TYPOGRAPHY_VARIANTS: TypographyVariantId[] = [
  'editorial-serif',
  'handwritten-letter',
  'storybook-classic',
];

export const QUOTE_STYLES: Array<{
  id: QuoteStyleId;
  label: string;
  quotes: string[];
}> = [
  {
    id: 'warm',
    label: 'Warm & Sentimental',
    quotes: [
      QUOTES[0],
      QUOTES[1],
      QUOTES[4],
      QUOTES[6],
    ],
  },
  {
    id: 'playful',
    label: 'Playful & Bright',
    quotes: [
      QUOTES[8],
      QUOTES[11],
      'Good laughs, inside jokes, and random chaos make the finest kind of friendship.',
      'No matter how grown-up we get, one smile brings those carefree days right back.',
    ],
  },
  {
    id: 'poetic',
    label: 'Deep & Poetic',
    quotes: [
      QUOTES[2],
      QUOTES[3],
      QUOTES[7],
      'Some souls cross our path quietly and end up leaving the brightest footprints.',
    ],
  },
  {
    id: 'milestone',
    label: 'Milestone & Future',
    quotes: [
      QUOTES[5],
      QUOTES[9],
      QUOTES[10],
      'Here is to every dream waiting for you ahead, and every memory we already kept.',
    ],
  },
];

export const DEFAULT_THREE_WORD_TAGS: string[] = [
  'Laughs, Trust, Forever',
  'Sunshine, Kindness, Memories',
  'Stories, Loyalty, Gold',
  'Smiles, Warmth, Unforgettable',
  'Spark, Honesty, Joy',
  'Carefree, Genuine, Timeless',
  'Moments, Laughter, Gratitude',
  'Heartfelt, Bright, Classic',
];

export const MULTILINGUAL_FRIENDSHIP_SONGS: SpotifyTrackDedication[] = [
  // Tamil
  {
    trackId: '3TK8FQoD34GjDnLJ3JYoj7',
    url: 'https://open.spotify.com/track/3TK8FQoD34GjDnLJ3JYoj7',
    title: 'Mustafa Mustafa',
    artist: 'A.R. Rahman',
    language: 'Tamil',
    note: 'Kadhal Desam • Evergreen friendship anthem',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02964d6b6215ac9d2c6ecdf2d0',
  },
  {
    trackId: '5J54BQaWDzM60dtBthIGy4',
    url: 'https://open.spotify.com/track/5J54BQaWDzM60dtBthIGy4',
    title: 'Natpe Thunai (Title Track) - From "Natpe Thunai"',
    artist: 'Hiphop Tamizha',
    language: 'Tamil',
    note: 'Natpe Thunai • Celebrating true friendship',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02d0f1de0fe90bb5a7100a7338',
  },
  {
    trackId: '0uVrPeEM1Q02sbGA3zJ3CC',
    url: 'https://open.spotify.com/track/0uVrPeEM1Q02sbGA3zJ3CC',
    title: 'Nanbane',
    artist: 'Yuvan Shankar Raja',
    language: 'Tamil',
    note: 'Soulful buddy bond',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02cc92b33fd12084aed031efb2',
  },
  {
    trackId: '2MTK4rVDnN4pjHkKt6HI44',
    url: 'https://open.spotify.com/track/2MTK4rVDnN4pjHkKt6HI44',
    title: 'Yaaro - From "Chennai-600028"',
    artist: 'Yuvan Shankar Raja, S.P.B.',
    language: 'Tamil',
    note: 'Chennai 600028 • Gang & nostalgia',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e021c11024ef299d9aa5b16512b',
  },
  {
    trackId: '0Re7QUBo5IgN9lUXcuz2Uo',
    url: 'https://open.spotify.com/track/0Re7QUBo5IgN9lUXcuz2Uo',
    title: 'Hey Goodbye Nanba',
    artist: 'A.R. Rahman, Karthik',
    language: 'Tamil',
    note: 'Aayitha Ezhuthu • Friends parting ways',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02eb44b020f67711a9ea2d596a',
  },
  {
    trackId: '3PPKGIG8FHOpJP5yArO5E9',
    url: 'https://open.spotify.com/track/3PPKGIG8FHOpJP5yArO5E9',
    title: 'Taxi Taxi',
    artist: 'A.R. Rahman',
    language: 'Tamil',
    note: 'Sakkarakatti • Carefree youth vibe',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e025daa7c973a544addb9d004ae',
  },
  // Malayalam
  {
    trackId: '1cWToyCkn5gg16WS18CNxu',
    url: 'https://open.spotify.com/track/1cWToyCkn5gg16WS18CNxu',
    title: 'Oru Naal Annorunaal (from "Four Friends")',
    artist: 'M. Jayachandran, Karthik',
    language: 'Malayalam',
    note: 'Four Friends • Warm memories together',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e026a2d18b312abfd1102d3e46a',
  },
  {
    trackId: '7wWyH292esGxe9QF7cOJJq',
    url: 'https://open.spotify.com/track/7wWyH292esGxe9QF7cOJJq',
    title: 'Thodakkam Mangalyam',
    artist: 'Gopi Sundar, Vijay Yesudas',
    language: 'Malayalam',
    note: 'Bangalore Days • Celebration with friends',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e021bf494b5d7ba3755887a8c45',
  },
  {
    trackId: '2n46SeXId7o9WvXTFgRO8B',
    url: 'https://open.spotify.com/track/2n46SeXId7o9WvXTFgRO8B',
    title: 'Entammede Jimikki Kammal',
    artist: 'Shaan Rahman, Vineeth Sreenivasan',
    language: 'Malayalam',
    note: 'College fun & campus energy',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e028c51da12e8d979791cfb7a95',
  },
  {
    trackId: '7zxHiMmVLt4LGWpOMqOpUh',
    url: 'https://open.spotify.com/track/7zxHiMmVLt4LGWpOMqOpUh',
    title: 'Aethu Kari Raavilum - From "Bangalore Days"',
    artist: 'Gopi Sundar',
    language: 'Malayalam',
    note: 'Bangalore Days • Late-night drive vibe',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e029777ef2c141fca3e78d0b1ff',
  },
  {
    trackId: '1a1xLj9W8libnO9PvJf6ao',
    url: 'https://open.spotify.com/track/1a1xLj9W8libnO9PvJf6ao',
    title: 'Illuminati',
    artist: 'Sushin Shyam, Dabzee',
    language: 'Malayalam',
    note: 'Aavesham • Hype squad anthem',
    artworkUrl: 'https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e021d93bb16bf3025587d001f45',
  },
  {
    trackId: '7zpXvT9cxrxPealCnxgUwN',
    url: 'https://open.spotify.com/track/7zpXvT9cxrxPealCnxgUwN',
    title: 'Uyiril Thodum',
    artist: 'Sushin Shyam',
    language: 'Malayalam',
    note: 'Kumbalangi Nights • Heartfelt connection',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e022218f3970ac9dd6a7ef85d37',
  },
  // English
  {
    trackId: '3B5UbSndRz907IZhhmUfLi',
    url: 'https://open.spotify.com/track/3B5UbSndRz907IZhhmUfLi',
    title: 'Count on Me',
    artist: 'Bruno Mars',
    language: 'English',
    note: 'True friends always show up',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e028a9eb5a1f701d1d367a5ea10',
  },
  {
    trackId: '2JzZzZUQj3Qff7wapcbKjc',
    url: 'https://open.spotify.com/track/2JzZzZUQj3Qff7wapcbKjc',
    title: 'See You Again (feat. Charlie Puth)',
    artist: 'Wiz Khalifa, Charlie Puth',
    language: 'English',
    note: 'Memories & lifelong journeys',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e024e5df11b17b2727da2b718d8',
  },
  {
    trackId: '1HNkqx9Ahdgi1Ixy2xkKkL',
    url: 'https://open.spotify.com/track/1HNkqx9Ahdgi1Ixy2xkKkL',
    title: 'Photograph',
    artist: 'Ed Sheeran',
    language: 'English',
    note: 'Keeping memories in frames',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e0213b3e37318a0c247b550bccd',
  },
  {
    trackId: '08bNPGLD8AhKpnnERrAc6G',
    url: 'https://open.spotify.com/track/08bNPGLD8AhKpnnERrAc6G',
    title: 'FRIENDS',
    artist: 'Marshmello, Anne-Marie',
    language: 'English',
    note: 'Upbeat friend energy',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02569f64493ca55cd96fdee412',
  },
  {
    trackId: '3AJwUDP919kvQ9QcozQPxg',
    url: 'https://open.spotify.com/track/3AJwUDP919kvQ9QcozQPxg',
    title: 'Yellow',
    artist: 'Coldplay',
    language: 'English',
    note: 'Warm nostalgic classic',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e029164bafe9aaa168d93f4816a',
  },
  {
    trackId: '6Qyc6fS4DsZjB2mRW9DsQs',
    url: 'https://open.spotify.com/track/6Qyc6fS4DsZjB2mRW9DsQs',
    title: 'Iris',
    artist: 'Goo Goo Dolls',
    language: 'English',
    note: 'Timeless emotional classic',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02eda9478c39a21e1cdc6609ca',
  },
  // Telugu
  {
    trackId: '6h5vL07MyGY6WdWPYK4IMG',
    url: 'https://open.spotify.com/track/6h5vL07MyGY6WdWPYK4IMG',
    title: 'Dosti (From "Rrr")',
    artist: 'M.M. Keeravaani, Hemachandra',
    language: 'Telugu',
    note: 'RRR • Iconic friendship celebration',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02c3492c58ad283ca245967344',
  },
  {
    trackId: '7BG1QTHxJk2pctOgMDDCXi',
    url: 'https://open.spotify.com/track/7BG1QTHxJk2pctOgMDDCXi',
    title: 'Oka Life (From “Oopiri”)',
    artist: 'Gopi Sundar, Karthik',
    language: 'Telugu',
    note: 'Oopiri • Living life together',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e025bf9f98327aaf9b5ddda8eea',
  },
  {
    trackId: '5SDDK2Gq4Ag9uCzbKiQZt0',
    url: 'https://open.spotify.com/track/5SDDK2Gq4Ag9uCzbKiQZt0',
    title: 'Happy',
    artist: 'Yuvan Shankar Raja, Karthik',
    language: 'Telugu',
    note: 'Happy • College days & joy',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e020f5dbc1af02bd63b5f7b8a32',
  },
  {
    trackId: '2wEwVATzTi0EVoLLdZ1sTC',
    url: 'https://open.spotify.com/track/2wEwVATzTi0EVoLLdZ1sTC',
    title: 'O My Brotheru',
    artist: 'Devi Sri Prasad',
    language: 'Telugu',
    note: 'Arya 2 • Brotherhood anthem',
    artworkUrl: 'https://image-cdn-fa.spotifycdn.com/image/ab67616d00001e02dd7d99aed76d6b7596564aa0',
  },
  {
    trackId: '30l29SaHTI40nJGb0B28Sg',
    url: 'https://open.spotify.com/track/30l29SaHTI40nJGb0B28Sg',
    title: 'Life Ante Itta Vundaala',
    artist: 'Devi Sri Prasad',
    language: 'Telugu',
    note: 'Carefree good-times celebration',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02ca7657b39be69ec8474228ca',
  },
  {
    trackId: '6WQcCaXK4B1MYEMiV90j1O',
    url: 'https://open.spotify.com/track/6WQcCaXK4B1MYEMiV90j1O',
    title: 'Vachindamma',
    artist: 'Gopi Sundar, Sid Sriram',
    language: 'Telugu',
    note: 'Warmth & fond memories',
    artworkUrl: 'https://image-cdn-ak.spotifycdn.com/image/ab67616d00001e02d36ad1902c1eb3edc2639e4b',
  },
];

export const DEFAULT_SPOTIFY_SONGS: SpotifyTrackDedication[] = MULTILINGUAL_FRIENDSHIP_SONGS;

export function stableHash(input: string): number {
  const clean = input.trim();
  let hash = 2166136261;
  for (let i = 0; i < clean.length; i++) {
    hash ^= clean.charCodeAt(i);
    hash = Math.imul(hash, 16777619);
  }
  return hash >>> 0;
}

export function buildDefaultPersonalization(visitorSeed: string): CardPersonalization {
  const h1 = stableHash(`theme:${visitorSeed}`);
  const h2 = stableHash(`emblem:${visitorSeed}`);
  const h3 = stableHash(`seal:${visitorSeed}`);
  const h4 = stableHash(`quote:${visitorSeed}`);
  const h5 = stableHash(`song:${visitorSeed}`);

  const quoteStyle = QUOTE_STYLES[h4 % QUOTE_STYLES.length];
  const defaultSong = DEFAULT_SPOTIFY_SONGS[h5 % DEFAULT_SPOTIFY_SONGS.length];

  return {
    themeId: CARD_THEMES[h1 % CARD_THEMES.length].id,
    emblemId: FRIENDSHIP_EMBLEMS[h2 % FRIENDSHIP_EMBLEMS.length].id,
    borderPatternIndex: h2 % 4,
    illustrationIndex: h3 % 4,
    typographyId: TYPOGRAPHY_VARIANTS[(h1 + h2) % TYPOGRAPHY_VARIANTS.length],
    quoteStyleId: quoteStyle.id,
    quoteIndex: h4 % quoteStyle.quotes.length,
    moodId: MOOD_HOBBY_EMBLEMS[(h2 + h3) % MOOD_HOBBY_EMBLEMS.length].id,
    sealId: WAX_SEALS[h3 % WAX_SEALS.length].id,
    threeWordTag: DEFAULT_THREE_WORD_TAGS[(h1 + h4) % DEFAULT_THREE_WORD_TAGS.length],
    signatureDataUrl: null,
    spotifyTrack: { ...defaultSong },
  };
}

function getStorageKey(visitorKey: string): string {
  return `slambook_card_personalization_v1:${visitorKey.trim() || 'guest'}`;
}

export function mergeCardPersonalization(
  visitorSeed: string,
  parsed?: Partial<CardPersonalization> | VisitorCardConfig | null
): CardPersonalization {
  const fallback = buildDefaultPersonalization(visitorSeed || 'friend');
  if (!parsed || typeof parsed !== 'object') return fallback;

  const raw = parsed as Partial<CardPersonalization> & VisitorCardConfig;
  const rawEmblem = typeof raw.emblem === 'string' ? raw.emblem : raw.emblemId;
  const rawMood = typeof raw.mood === 'string' ? raw.mood : raw.moodId;
  const rawSeal = typeof raw.waxSeal === 'string' ? raw.waxSeal : raw.sealId;
  const rawQuoteStyle = typeof raw.quoteStyle === 'string' ? raw.quoteStyle : raw.quoteStyleId;
  const rawThreeWords =
    typeof raw.threeWordTag === 'string' && raw.threeWordTag.trim()
      ? raw.threeWordTag
      : typeof raw.threeWords === 'string'
        ? raw.threeWords
        : '';

  const validTheme = CARD_THEMES.some((t) => t.id === raw.themeId)
    ? (raw.themeId as CardThemeId)
    : fallback.themeId;
  const validEmblem = FRIENDSHIP_EMBLEMS.some((e) => e.id === rawEmblem)
    ? (rawEmblem as string)
    : fallback.emblemId;
  const validStyle = QUOTE_STYLES.some((q) => q.id === rawQuoteStyle)
    ? (rawQuoteStyle as QuoteStyleId)
    : fallback.quoteStyleId;
  const validTypo = TYPOGRAPHY_VARIANTS.includes(raw.typographyId as TypographyVariantId)
    ? (raw.typographyId as TypographyVariantId)
    : fallback.typographyId;
  const validMood = MOOD_HOBBY_EMBLEMS.some((m) => m.id === rawMood)
    ? (rawMood as string)
    : fallback.moodId;
  const validSeal = WAX_SEALS.some((s) => s.id === rawSeal)
    ? (rawSeal as string)
    : fallback.sealId;

  const track = raw.spotifyTrack;
  const validLang =
    track && SONG_LANGUAGES.includes(track.language as SongLanguage)
      ? (track.language as SongLanguage)
      : undefined;

  return {
    themeId: validTheme,
    emblemId: validEmblem,
    borderPatternIndex:
      typeof raw.borderPatternIndex === 'number'
        ? raw.borderPatternIndex
        : fallback.borderPatternIndex,
    illustrationIndex:
      typeof raw.illustrationIndex === 'number'
        ? raw.illustrationIndex
        : fallback.illustrationIndex,
    typographyId: validTypo,
    quoteStyleId: validStyle,
    quoteIndex: typeof raw.quoteIndex === 'number' ? raw.quoteIndex : fallback.quoteIndex,
    moodId: validMood,
    sealId: validSeal,
    threeWordTag: rawThreeWords.trim()
      ? limitThreeWords(rawThreeWords)
      : fallback.threeWordTag,
    signatureDataUrl:
      typeof raw.signatureDataUrl === 'string' &&
      raw.signatureDataUrl.startsWith('data:image/')
        ? raw.signatureDataUrl
        : null,
    spotifyTrack:
      track && typeof track.url === 'string' && track.url && typeof track.title === 'string'
        ? {
            trackId: String(track.trackId || extractSpotifyTrackId(track.url) || ''),
            url: track.url,
            title: track.title,
            artist: String(track.artist || ''),
            ...(validLang ? { language: validLang } : {}),
            ...(typeof track.note === 'string' && track.note ? { note: track.note } : {}),
            ...(typeof track.artworkUrl === 'string' && track.artworkUrl
              ? { artworkUrl: track.artworkUrl }
              : {}),
          }
        : fallback.spotifyTrack,
  };
}

export function loadCardPersonalization(visitorKey: string): CardPersonalization {
  const fallback = buildDefaultPersonalization(visitorKey || 'friend');
  if (typeof window === 'undefined' || !visitorKey) return fallback;
  try {
    const raw = window.localStorage.getItem(getStorageKey(visitorKey));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CardPersonalization>;
    return mergeCardPersonalization(visitorKey, parsed);
  } catch {
    return fallback;
  }
}

export function saveCardPersonalization(visitorKey: string, state: CardPersonalization): void {
  if (typeof window === 'undefined' || !visitorKey) return;
  try {
    window.localStorage.setItem(getStorageKey(visitorKey), JSON.stringify(state));
  } catch {
    // Ignore storage quota / privacy mode failures
  }
}

export function limitThreeWords(raw: string): string {
  const words = raw.trim().replace(/\s+/g, ' ').split(' ').filter(Boolean).slice(0, 3);
  return words.join(' ').slice(0, 42);
}

export function formatSequentialPageNumber(num: number): string {
  const safe = Number.isFinite(num) && num > 0 ? Math.floor(num) : 1;
  return `#${String(safe).padStart(2, '0')}`;
}

export function formatIstSubmissionMeta(iso?: string | null): { date: string; time: string } {
  const parsed = iso ? new Date(iso) : new Date();
  const safeDate = Number.isNaN(parsed.getTime()) ? new Date() : parsed;

  try {
    const date = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    }).format(safeDate);

    const time = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: true,
    }).format(safeDate);

    return { date, time: `${time.toUpperCase()} IST` };
  } catch {
    return {
      date: safeDate.toLocaleDateString(),
      time: `${safeDate.toLocaleTimeString()} IST`,
    };
  }
}

export function extractSpotifyTrackId(rawInput: string): string | null {
  const trimmed = rawInput.trim();
  if (!trimmed) return null;

  if (/^[A-Za-z0-9]{22}$/.test(trimmed)) {
    return trimmed;
  }

  const uriMatch = /^spotify:track:([A-Za-z0-9]{22})$/i.exec(trimmed);
  if (uriMatch) return uriMatch[1];

  try {
    const url = new URL(trimmed);
    if (!/open\.spotify\.com$/i.test(url.hostname)) return null;
    const match = /\/(?:intl-[a-z-]+\/)?(?:embed\/)?track\/([A-Za-z0-9]{22})/i.exec(url.pathname);
    return match ? match[1] : null;
  } catch {
    return null;
  }
}

export async function lookupSpotifyTrack(rawInput: string): Promise<SpotifyTrackDedication | null> {
  const trackId = extractSpotifyTrackId(rawInput);
  if (!trackId) return null;
  const canonicalUrl = `https://open.spotify.com/track/${trackId}`;

  try {
    const controller = new AbortController();
    const timer = window.setTimeout(() => controller.abort(), 3200);
    const res = await fetch(
      `https://open.spotify.com/oembed?url=${encodeURIComponent(canonicalUrl)}`,
      { signal: controller.signal }
    );
    window.clearTimeout(timer);
    if (res.ok) {
      const data = (await res.json()) as {
        title?: string;
        author_name?: string;
        thumbnail_url?: string;
      };
      const rawTitle = (data.title || '').trim();
      const rawArtist = (data.author_name || '').trim();
      return {
        trackId,
        url: canonicalUrl,
        title: rawTitle || 'Dedicated Spotify Track',
        artist: rawArtist || 'Shared via Spotify',
        artworkUrl:
          typeof data.thumbnail_url === 'string' && data.thumbnail_url.startsWith('https://')
            ? data.thumbnail_url
            : undefined,
      };
    }
  } catch {
    // Offline or blocked CORS/oEmbed -> graceful metadata fallback below
  }

  return {
    trackId,
    url: canonicalUrl,
    title: 'Dedicated Spotify Track',
    artist: 'Tap Open on Spotify to listen',
  };
}

export interface NormalizedGreetingCardRecord {
  id: string;
  name: string;
  editionNumber: string;
  sequentialNumber: number;
  timestamp: {
    iso: string;
    date: string;
    time: string;
  };
  themeId: CardThemeId;
  typographyId: TypographyVariantId;
  borderPatternIndex: number;
  illustrationIndex: number;
  emblem: FriendshipEmblem;
  mood: MoodHobbyEmblem;
  waxSeal: WaxSealStyle;
  threeWords: string;
  quoteStyle: {
    id: QuoteStyleId;
    label: string;
    quotes: string[];
  };
  quoteIndex: number;
  quoteText: string;
  spotifyTrack: SpotifyTrackDedication;
  signatureDataUrl: string | null;
  specialMemory: string;
  personalWishes: string;
  finalMessage: string;
}

/**
 * Normalizes a persisted VisitorEntry (from POST lock/card or GET /api/book) into
 * one canonical keepsake record shared identically by User and Owner PDF downloads.
 */
export function normalizeGreetingCardRecord(
  entry?: VisitorEntry | null,
  sequentialNumber = 1,
  fallbackVisitorName = 'Friend',
  localOverride?: Partial<CardPersonalization> | VisitorCardConfig | null
): NormalizedGreetingCardRecord {
  const safeName = (entry?.name || fallbackVisitorName || 'Friend').trim() || 'Friend';
  const seedKey = (entry?.id || safeName || 'friend').trim();
  const merged = mergeCardPersonalization(seedKey, entry?.cardConfig || localOverride);
  const seq = Number.isFinite(sequentialNumber) && sequentialNumber > 0 ? Math.floor(sequentialNumber) : 1;
  const ist = formatIstSubmissionMeta(entry?.createdAt);
  const highlights = extractVisitorHighlights(entry);

  const emblem = FRIENDSHIP_EMBLEMS.find((e) => e.id === merged.emblemId) || FRIENDSHIP_EMBLEMS[0];
  const mood = MOOD_HOBBY_EMBLEMS.find((m) => m.id === merged.moodId) || MOOD_HOBBY_EMBLEMS[0];
  const waxSeal = WAX_SEALS.find((s) => s.id === merged.sealId) || WAX_SEALS[0];
  const quoteStyle = QUOTE_STYLES.find((q) => q.id === merged.quoteStyleId) || QUOTE_STYLES[0];
  const qList = quoteStyle.quotes;
  const quoteText = qList[((merged.quoteIndex % qList.length) + qList.length) % qList.length];

  return {
    id: entry?.id || seedKey,
    name: safeName,
    editionNumber: formatSequentialPageNumber(seq),
    sequentialNumber: seq,
    timestamp: {
      iso: entry?.createdAt || new Date().toISOString(),
      date: ist.date,
      time: ist.time,
    },
    themeId: merged.themeId,
    typographyId: merged.typographyId,
    borderPatternIndex: merged.borderPatternIndex,
    illustrationIndex: merged.illustrationIndex,
    emblem,
    mood,
    waxSeal,
    threeWords: merged.threeWordTag,
    quoteStyle,
    quoteIndex: merged.quoteIndex,
    quoteText,
    spotifyTrack: merged.spotifyTrack,
    signatureDataUrl: merged.signatureDataUrl,
    specialMemory: highlights.specialMemory,
    personalWishes: highlights.personalWish,
    finalMessage: highlights.finalMessage,
  };
}

export function extractVisitorHighlights(entry?: VisitorEntry | null): {
  specialMemory: string;
  personalWish: string;
  finalMessage: string;
} {
  const pages = entry?.pages || [];
  let specialMemory = '';
  let personalWish = '';
  let finalMessage = '';

  for (const p of pages) {
    if (!specialMemory && p.memory?.trim()) specialMemory = p.memory.trim();
    if (!personalWish && p.wish?.trim()) personalWish = p.wish.trim();
    if (!finalMessage && p.content?.trim()) finalMessage = p.content.trim();
  }

  return {
    specialMemory:
      specialMemory || 'Every laugh, quiet chat, and shared moment between these pages.',
    personalWish:
      personalWish || 'Wishing you endless joy, growth, and unforgettable adventures ahead!',
    finalMessage:
      finalMessage ||
      'Thank you for leaving your warmth in this Slam Book — this chapter stays close to heart.',
  };
}
