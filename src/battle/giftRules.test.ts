import assert from 'node:assert/strict';
import test from 'node:test';
import {
  MYSTERY_BOX_OUTCOMES,
  computeBombDamage,
  computeModifiedPoints,
  formatGiftEffectShort,
  isBigAnimationGift,
  rollMysteryBoxOutcome,
} from './giftRules';

test('Mystery box outcomes probabilities sum to 100% and roll valid buckets', () => {
  const totalPct = MYSTERY_BOX_OUTCOMES.reduce((acc, item) => acc + item.probabilityPct, 0);
  assert.equal(totalPct, 100);

  assert.equal(rollMysteryBoxOutcome(0).id, 'luck_300');
  assert.equal(rollMysteryBoxOutcome(39).id, 'luck_300');
  assert.equal(rollMysteryBoxOutcome(40).id, 'strong_550');
  assert.equal(rollMysteryBoxOutcome(69).id, 'strong_550');
  assert.equal(rollMysteryBoxOutcome(70).id, 'big_1000');
  assert.equal(rollMysteryBoxOutcome(84).id, 'big_1000');
  assert.equal(rollMysteryBoxOutcome(85).id, 'combo_bolt');
  assert.equal(rollMysteryBoxOutcome(94).id, 'combo_bolt');
  assert.equal(rollMysteryBoxOutcome(95).id, 'jackpot_2500');
  assert.equal(rollMysteryBoxOutcome(99).id, 'jackpot_2500');
});

test('Point multipliers, bomb 5% damage, and big animation thresholds', () => {
  assert.equal(computeModifiedPoints(185, true, false), 370);
  assert.equal(computeModifiedPoints(60, false, true), 30);
  assert.equal(computeModifiedPoints(100, true, true), 100);
  assert.equal(computeBombDamage(0), 0);
  assert.equal(computeBombDamage(370), 19);
  assert.equal(computeBombDamage(1000), 50);

  assert.equal(
    isBigAnimationGift({ heartPrice: 1, tier: 'common', category: 'oddiy', effectType: 'points' }),
    false
  );
  assert.equal(
    isBigAnimationGift({ heartPrice: 150, tier: 'rare', category: 'oddiy', effectType: 'points' }),
    false
  );
  assert.equal(
    isBigAnimationGift({ heartPrice: 250, tier: 'epic', category: 'oddiy', effectType: 'points' }),
    true
  );
  assert.equal(
    isBigAnimationGift({ heartPrice: 200, tier: 'epic', category: 'premium', effectType: 'shield_block' }),
    true
  );
  assert.equal(
    formatGiftEffectShort({
      basePoints: 0,
      heartPrice: 800,
      effectType: 'bomb_minus_5pct',
      effectDurationSec: 0,
    }),
    'Raqib balidan -5%'
  );
});
