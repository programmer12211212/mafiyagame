import type { BattleGiftCategory, BattleGiftEffectType, GiftCatalogItem } from '../game/types';

export interface MysteryBoxOutcome {
  id: string;
  probabilityPct: number;
  points: number;
  doubleDurationSec: number;
  label: string;
}

export const MYSTERY_BOX_OUTCOMES: ReadonlyArray<MysteryBoxOutcome> = [
  {
    id: 'luck_300',
    probabilityPct: 40,
    points: 300,
    doubleDurationSec: 0,
    label: '+300 ball',
  },
  {
    id: 'strong_550',
    probabilityPct: 30,
    points: 550,
    doubleDurationSec: 0,
    label: '+550 ball',
  },
  {
    id: 'big_1000',
    probabilityPct: 15,
    points: 1000,
    doubleDurationSec: 0,
    label: '+1 000 ball',
  },
  {
    id: 'combo_bolt',
    probabilityPct: 10,
    points: 250,
    doubleDurationSec: 15,
    label: '⚡ 15s 2× ball + 250 ball',
  },
  {
    id: 'jackpot_2500',
    probabilityPct: 5,
    points: 2500,
    doubleDurationSec: 0,
    label: '👑 +2 500 ball (Jekpot)',
  },
];

/**
 * Deterministic selection given a uniform integer roll in [0, 99].
 */
export function rollMysteryBoxOutcome(roll0To99: number): MysteryBoxOutcome {
  const safeRoll = Math.max(0, Math.min(99, Math.trunc(roll0To99)));
  let cumulative = 0;
  for (const outcome of MYSTERY_BOX_OUTCOMES) {
    cumulative += outcome.probabilityPct;
    if (safeRoll < cumulative) {
      return outcome;
    }
  }
  return MYSTERY_BOX_OUTCOMES[0];
}

export function computeModifiedPoints(
  basePoints: number,
  isDoubleActive: boolean,
  isFreezeActive: boolean
): number {
  const base = Math.max(0, Math.trunc(basePoints));
  if (base === 0) return 0;
  const multiplier = (isDoubleActive ? 2 : 1) * (isFreezeActive ? 0.5 : 1);
  return Math.max(1, Math.round(base * multiplier));
}

export function computeBombDamage(opponentScore: number): number {
  const safe = Math.max(0, Math.trunc(opponentScore));
  if (safe <= 0) return 0;
  return Math.max(1, Math.round(safe * 0.05));
}

export function isBigAnimationGift(
  gift: Pick<GiftCatalogItem, 'heartPrice' | 'tier' | 'category' | 'effectType'>
): boolean {
  return (
    gift.heartPrice >= 200 ||
    gift.tier === 'epic' ||
    gift.tier === 'legendary' ||
    gift.category === 'premium' ||
    gift.effectType !== 'points'
  );
}

export function formatGiftEffectShort(
  gift: Pick<GiftCatalogItem, 'basePoints' | 'heartPrice' | 'effectType' | 'effectDurationSec'>
): string {
  switch (gift.effectType) {
    case 'double_points_30s':
      return `${gift.effectDurationSec || 30}s 2× ball`;
    case 'shield_block':
      return 'Hujumdan himoya';
    case 'freeze_half_10s':
      return `Raqib ${gift.effectDurationSec || 10}s ½ ball`;
    case 'bomb_minus_5pct':
      return 'Raqib balidan -5%';
    case 'mystery_box':
      return 'Tasodifiy bonus';
    case 'points':
    default: {
      const pts = gift.basePoints > 0 ? gift.basePoints : gift.heartPrice;
      return `+${pts.toLocaleString('uz-UZ')} ball`;
    }
  }
}

export function normalizeGiftCategory(raw: unknown): BattleGiftCategory {
  return raw === 'premium' ? 'premium' : 'oddiy';
}

export function normalizeGiftEffectType(raw: unknown): BattleGiftEffectType {
  if (
    raw === 'double_points_30s' ||
    raw === 'shield_block' ||
    raw === 'freeze_half_10s' ||
    raw === 'bomb_minus_5pct' ||
    raw === 'mystery_box'
  ) {
    return raw;
  }
  return 'points';
}
