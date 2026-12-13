import { QUOTES } from './cardQuotes';
import type { VisitorEntry } from '../types';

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

export interface SpotifyTrackDedication {
  trackId: string;
  url: string;
  title: string;
  artist: string;
  artworkUrl?: string;
}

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

export const DEFAULT_SPOTIFY_SONGS: SpotifyTrackDedication[] = [
  {
    trackId: '2JzZzZUQj3Qff7wapcbKjc',
    url: 'https://open.spotify.com/track/2JzZzZUQj3Qff7wapcbKjc',
    title: 'See You Again',
    artist: 'Wiz Khalifa ft. Charlie Puth',
  },
  {
    trackId: '1HNkqx9DXdgi1COSRbLtqQ',
    url: 'https://open.spotify.com/track/1HNkqx9DXdgi1COSRbLtqQ',
    title: 'Photograph',
    artist: 'Ed Sheeran',
  },
  {
    trackId: '7lvDsmTRXFE3dK4OjvRiWB',
    url: 'https://open.spotify.com/track/7lvDsmTRXFE3dK4OjvRiWB',
    title: 'Count on Me',
    artist: 'Bruno Mars',
  },
  {
    trackId: '3AJwUDP919kvQ9QcozQPxg',
    url: 'https://open.spotify.com/track/3AJwUDP919kvQ9QcozQPxg',
    title: 'Yellow',
    artist: 'Coldplay',
  },
  {
    trackId: '6Qyc6fS4DsZjB2mRW9DsQs',
    url: 'https://open.spotify.com/track/6Qyc6fS4DsZjB2mRW9DsQs',
    title: 'Iris',
    artist: 'Goo Goo Dolls',
  },
];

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

export function loadCardPersonalization(visitorKey: string): CardPersonalization {
  const fallback = buildDefaultPersonalization(visitorKey || 'friend');
  if (typeof window === 'undefined' || !visitorKey) return fallback;
  try {
    const raw = window.localStorage.getItem(getStorageKey(visitorKey));
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<CardPersonalization>;
    const validTheme = CARD_THEMES.some((t) => t.id === parsed.themeId)
      ? (parsed.themeId as CardThemeId)
      : fallback.themeId;
    const validEmblem = FRIENDSHIP_EMBLEMS.some((e) => e.id === parsed.emblemId)
      ? (parsed.emblemId as string)
      : fallback.emblemId;
    const validStyle = QUOTE_STYLES.some((q) => q.id === parsed.quoteStyleId)
      ? (parsed.quoteStyleId as QuoteStyleId)
      : fallback.quoteStyleId;
    const validTypo = TYPOGRAPHY_VARIANTS.includes(parsed.typographyId as TypographyVariantId)
      ? (parsed.typographyId as TypographyVariantId)
      : fallback.typographyId;
    const validMood = MOOD_HOBBY_EMBLEMS.some((m) => m.id === parsed.moodId)
      ? (parsed.moodId as string)
      : fallback.moodId;
    const validSeal = WAX_SEALS.some((s) => s.id === parsed.sealId)
      ? (parsed.sealId as string)
      : fallback.sealId;

    return {
      themeId: validTheme,
      emblemId: validEmblem,
      borderPatternIndex:
        typeof parsed.borderPatternIndex === 'number'
          ? parsed.borderPatternIndex
          : fallback.borderPatternIndex,
      illustrationIndex:
        typeof parsed.illustrationIndex === 'number'
          ? parsed.illustrationIndex
          : fallback.illustrationIndex,
      typographyId: validTypo,
      quoteStyleId: validStyle,
      quoteIndex: typeof parsed.quoteIndex === 'number' ? parsed.quoteIndex : fallback.quoteIndex,
      moodId: validMood,
      sealId: validSeal,
      threeWordTag:
        typeof parsed.threeWordTag === 'string' && parsed.threeWordTag.trim()
          ? limitThreeWords(parsed.threeWordTag)
          : fallback.threeWordTag,
      signatureDataUrl:
        typeof parsed.signatureDataUrl === 'string' &&
        parsed.signatureDataUrl.startsWith('data:image/')
          ? parsed.signatureDataUrl
          : null,
      spotifyTrack:
        parsed.spotifyTrack &&
        typeof parsed.spotifyTrack.url === 'string' &&
        typeof parsed.spotifyTrack.title === 'string'
          ? parsed.spotifyTrack
          : fallback.spotifyTrack,
    };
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
    const match = /\/(?:intl-[a-z-]+\/)?track\/([A-Za-z0-9]{22})/i.exec(url.pathname);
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
