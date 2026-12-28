import type { BattleGiftTier } from '../game/types';

export type GiftMotionProfile =
  | 'float-up'
  | 'petal-fall'
  | 'diamond-burst'
  | 'crown-drop'
  | 'rocket-launch'
  | 'lion-roar';

export type GiftSoundCue =
  | 'strike-light'
  | 'strike-heavy'
  | 'coin-clink'
  | 'whoosh'
  | 'intro-slam'
  | 'countdown'
  | 'finisher'
  | 'stamp'
  | 'victory'
  | 'defeat'
  | 'pop'
  | 'chime'
  | 'sparkle'
  | 'fanfare'
  | 'rocket'
  | 'roar';

export interface GiftAnimationManifest {
  slug: string;
  tier: BattleGiftTier;
  motion: GiftMotionProfile;
  durationMs: number;
  particleCount: number;
  particleShape: 'heart' | 'petal' | 'shard' | 'star' | 'spark';
  colors: string[];
  glowColor: string;
  shockwaves: number;
  soundCue: GiftSoundCue;
}

// Restrained 1930s noir palette: warm tungsten amber, cold steel blue, dried crimson, archival ivory
const DEFAULT_MANIFEST_BY_TIER: Record<BattleGiftTier, GiftAnimationManifest> = {
  common: {
    slug: 'default-common',
    tier: 'common',
    motion: 'float-up',
    durationMs: 900,
    particleCount: 18,
    particleShape: 'spark',
    colors: ['#D8A858', '#E5DAC3', '#89A8C4'],
    glowColor: '#D8A858',
    shockwaves: 1,
    soundCue: 'strike-light',
  },
  rare: {
    slug: 'default-rare',
    tier: 'rare',
    motion: 'diamond-burst',
    durationMs: 1450,
    particleCount: 40,
    particleShape: 'shard',
    colors: ['#89A8C4', '#C8DDF0', '#D8A858'],
    glowColor: '#89A8C4',
    shockwaves: 2,
    soundCue: 'coin-clink',
  },
  epic: {
    slug: 'default-epic',
    tier: 'epic',
    motion: 'crown-drop',
    durationMs: 2100,
    particleCount: 68,
    particleShape: 'spark',
    colors: ['#D8A858', '#B52A2E', '#E5DAC3'],
    glowColor: '#D8A858',
    shockwaves: 2,
    soundCue: 'strike-heavy',
  },
  legendary: {
    slug: 'default-legendary',
    tier: 'legendary',
    motion: 'lion-roar',
    durationMs: 2800,
    particleCount: 105,
    particleShape: 'spark',
    colors: ['#E8BF73', '#B52A2E', '#F0E6D2', '#8A5E1F'],
    glowColor: '#B52A2E',
    shockwaves: 3,
    soundCue: 'finisher',
  },
};

const manifestCache = new Map<string, GiftAnimationManifest>();

export async function loadGiftManifest(
  url: string,
  fallbackTier: BattleGiftTier
): Promise<GiftAnimationManifest> {
  if (manifestCache.has(url)) {
    return manifestCache.get(url)!;
  }
  const fallback = DEFAULT_MANIFEST_BY_TIER[fallbackTier];
  if (!url || (!url.startsWith('/gifts/') && !url.startsWith('/api/battle/assets/'))) {
    return fallback;
  }
  try {
    const resp = await fetch(url);
    if (!resp.ok) throw new Error('manifest fetch failed');
    const raw = (await resp.json()) as Partial<GiftAnimationManifest>;
    const merged: GiftAnimationManifest = {
      ...fallback,
      ...raw,
      tier: fallbackTier,
      // Enforce noir palette harmony on remote manifests
      colors: fallback.colors,
      glowColor: fallback.glowColor,
      soundCue: fallback.soundCue,
      durationMs:
        typeof raw.durationMs === 'number' && raw.durationMs >= 400 && raw.durationMs <= 4200
          ? raw.durationMs
          : fallback.durationMs,
      particleCount:
        typeof raw.particleCount === 'number' && raw.particleCount >= 4 && raw.particleCount <= 140
          ? raw.particleCount
          : fallback.particleCount,
    };
    manifestCache.set(url, merged);
    return merged;
  } catch {
    manifestCache.set(url, fallback);
    return fallback;
  }
}

export function getFallbackManifest(tier: BattleGiftTier): GiftAnimationManifest {
  return DEFAULT_MANIFEST_BY_TIER[tier];
}
