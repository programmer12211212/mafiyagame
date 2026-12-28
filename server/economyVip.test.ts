import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qora-shahar-econ-test-'));
process.env.MAFIA_DB_PATH = path.join(tmpDir, 'test.sqlite');

const {
  db,
  getUserById,
  mapUserRow,
  recordCompletedMatch,
  getLevelConfigsFromDb,
  expireUserVipIfNeededSync,
} = await import('./db');
const {
  DEFAULT_HEART_ECONOMY_SETTINGS,
  computeMatchEconomics,
  computeStackedVipExpiry,
  formatInsufficientEntryError,
  isVipActive,
  resolveLevelFromExp,
} = await import('../src/game/economy');
const {
  adminGrantOrExtendVip,
  checkUserCanAffordEntry,
  equipCosmetic,
  escrowRoomEntryFee,
  getHeartEconomySettings,
  listProfileCosmetics,
  listVipPlans,
  purchaseVipPlan,
  refundAllRoomEscrows,
  refundRoomPlayerEscrow,
  resolveSafeCosmeticAssetPath,
  saveCosmeticUploadedAsset,
  settleRoomEscrowsForMatchStart,
  unlockOrBuyCosmetic,
  updateHeartEconomySettings,
} = await import('./economyVip');

function createTestUser(opts: {
  username: string;
  hearts?: number;
  exp?: number;
  role?: 'user' | 'admin';
}) {
  const id = `u-${crypto.randomUUID()}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (id, display_name, username, role, hearts, free_games_left, rating, games_played, wins, losses, exp, level, created_at)
     VALUES (?, ?, ?, ?, ?, 0, 1000, 0, 0, 0, ?, 1, ?)`
  ).run(id, opts.username, opts.username, opts.role ?? 'user', opts.hearts ?? 100, opts.exp ?? 0, now);
  return getUserById(id)!;
}

test('pure economy: insufficient message and match economics', () => {
  assert.equal(
    formatInsufficientEntryError(55),
    'Mafia o‘yinida qatnashish uchun 55 ta yurakcha kerak'
  );

  const outcomes = computeMatchEconomics({
    players: [
      { userId: 'w', isWinner: true, survived: true, forfeited: false, entryFeePaid: 55 },
      { userId: 'l', isWinner: false, survived: false, forfeited: false, entryFeePaid: 55 },
    ],
    isDraw: false,
    settings: DEFAULT_HEART_ECONOMY_SETTINGS,
  });
  assert.equal(outcomes[0].heartsDelta, 60);
  assert.equal(outcomes[0].expDelta, 5);
  assert.equal(outcomes[0].resetWinStreak, false);
  assert.equal(outcomes[1].heartsDelta, 0);
  assert.equal(outcomes[1].expDelta, 0);
  assert.equal(outcomes[1].resetWinStreak, true);
});

test('pure economy: draw rules and stacked VIP expiry', () => {
  const fullDraw = computeMatchEconomics({
    players: [{ userId: 'a', isWinner: false, survived: true, forfeited: false, entryFeePaid: 55 }],
    isDraw: true,
    settings: { ...DEFAULT_HEART_ECONOMY_SETTINGS, drawRule: 'full_refund' },
  });
  assert.equal(fullDraw[0].heartsDelta, 55);

  const noDraw = computeMatchEconomics({
    players: [{ userId: 'a', isWinner: false, survived: true, forfeited: false, entryFeePaid: 55 }],
    isDraw: true,
    settings: { ...DEFAULT_HEART_ECONOMY_SETTINGS, drawRule: 'no_refund' },
  });
  assert.equal(noDraw[0].heartsDelta, 0);

  const now = Date.parse('2027-01-01T00:00:00.000Z');
  const first = computeStackedVipExpiry(null, 7, now);
  const stacked = computeStackedVipExpiry(first, 30, now);
  assert.equal(Math.round((Date.parse(stacked) - now) / 86_400_000), 37);
  assert.equal(isVipActive(first, now), true);
  assert.equal(isVipActive('2020-01-01T00:00:00.000Z', now), false);
});

test('pure level progression matches seeded thresholds', () => {
  const levels = getLevelConfigsFromDb();
  assert.equal(resolveLevelFromExp(0, levels).level, 1);
  assert.equal(resolveLevelFromExp(15, levels).level, 2);
  assert.equal(resolveLevelFromExp(35, levels).level, 3);
  assert.equal(resolveLevelFromExp(75, levels).level, 5);
  assert.equal(resolveLevelFromExp(180, levels).level, 10);
});

test('room entry escrow: enforces 55 hearts, single charge, and pre-start refund', () => {
  const poor = createTestUser({ username: `poor_${Date.now()}`, hearts: 54 });
  const affordCheck = checkUserCanAffordEntry(poor.id);
  assert.equal(affordCheck.ok, false);
  if (!affordCheck.ok) {
    assert.equal(affordCheck.error, 'Mafia o‘yinida qatnashish uchun 55 ta yurakcha kerak');
  }

  const denied = escrowRoomEntryFee({ roomId: 'room-1', attemptId: 'att-1', userId: poor.id });
  assert.equal(denied.ok, false);
  if (!denied.ok) {
    assert.equal(denied.error, 'Mafia o‘yinida qatnashish uchun 55 ta yurakcha kerak');
  }

  const rich = createTestUser({ username: `rich_${Date.now()}`, hearts: 120 });
  const first = escrowRoomEntryFee({ roomId: 'room-1', attemptId: 'att-1', userId: rich.id });
  assert.equal(first.ok, true);
  if (first.ok) {
    assert.equal(first.amountCharged, 55);
    assert.equal(first.alreadyEscrowed, false);
  }
  assert.equal(getUserById(rich.id)!.hearts, 65);

  // Idempotent second call for same (room, attempt, user) must NOT double-charge
  const second = escrowRoomEntryFee({ roomId: 'room-1', attemptId: 'att-1', userId: rich.id });
  assert.equal(second.ok, true);
  if (second.ok) {
    assert.equal(second.alreadyEscrowed, true);
  }
  assert.equal(getUserById(rich.id)!.hearts, 65);

  // Pre-start leave refunds full 55
  const refundedAmt = refundRoomPlayerEscrow('room-1', 'att-1', rich.id, 'Chiqish');
  assert.equal(refundedAmt, 55);
  assert.equal(getUserById(rich.id)!.hearts, 120);

  // Cancel-all refund flow
  escrowRoomEntryFee({ roomId: 'room-2', attemptId: 'att-2', userId: rich.id });
  assert.equal(getUserById(rich.id)!.hearts, 65);
  const cancelRes = refundAllRoomEscrows('room-2', { attemptId: 'att-2', reason: 'Bekor' });
  assert.equal(cancelRes.totalRefunded, 55);
  assert.equal(getUserById(rich.id)!.hearts, 120);

  // Settle on match start marks escrow non-refundable
  escrowRoomEntryFee({ roomId: 'room-3', attemptId: 'att-3', userId: rich.id });
  settleRoomEscrowsForMatchStart('room-3', 'att-3');
  const afterStart = refundRoomPlayerEscrow('room-3', 'att-3', rich.id, 'Post-start');
  assert.equal(afterStart, 0);
});

test('completed match payout: winner gets 60 (+5 net) + 5 EXP + level up + idempotency', () => {
  const winner = createTestUser({ username: `win_${Date.now()}`, hearts: 100, exp: 12 });
  const loser = createTestUser({ username: `lose_${Date.now()}`, hearts: 100, exp: 0 });

  // Simulate entry fee escrow deducted
  escrowRoomEntryFee({ roomId: 'r-m1', attemptId: 'a-m1', userId: winner.id });
  escrowRoomEntryFee({ roomId: 'r-m1', attemptId: 'a-m1', userId: loser.id });
  assert.equal(getUserById(winner.id)!.hearts, 45);
  assert.equal(getUserById(loser.id)!.hearts, 45);

  const res = recordCompletedMatch({
    matchId: 'match-econ-1',
    roomName: 'Sinov Xona',
    winnerTeam: 'town',
    playerCount: 2,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    outcomes: [
      {
        userId: winner.id,
        role: 'aholi',
        isWinner: true,
        survived: true,
        entryFeePaid: 55,
        heartsDelta: 60,
        ratingDelta: 25,
        expDelta: 5,
        isBot: false,
      },
      {
        userId: loser.id,
        role: 'mafia',
        isWinner: false,
        survived: false,
        entryFeePaid: 55,
        heartsDelta: 0,
        ratingDelta: -10,
        expDelta: 0,
        isBot: false,
      },
    ],
  });

  const wAfter = getUserById(winner.id)!;
  const lAfter = getUserById(loser.id)!;
  assert.equal(wAfter.hearts, 105); // 100 - 55 + 60 = 105 (+5 net profit)
  assert.equal(wAfter.exp, 17);
  assert.equal(wAfter.level, 2); // crossed 15 EXP threshold
  assert.equal(wAfter.win_streak, 1);
  assert.equal(res.levelUps.length, 1);
  assert.equal(res.levelUps[0].newLevel, 2);

  assert.equal(lAfter.hearts, 45);
  assert.equal(lAfter.exp, 0);
  assert.equal(lAfter.win_streak, 0);

  // Double-reward prevention: calling recordCompletedMatch with same matchId is a no-op
  recordCompletedMatch({
    matchId: 'match-econ-1',
    roomName: 'Sinov Xona',
    winnerTeam: 'town',
    playerCount: 2,
    startedAt: new Date().toISOString(),
    endedAt: new Date().toISOString(),
    outcomes: [
      {
        userId: winner.id,
        role: 'aholi',
        isWinner: true,
        survived: true,
        entryFeePaid: 55,
        heartsDelta: 60,
        ratingDelta: 25,
        expDelta: 5,
        isBot: false,
      },
    ],
  });
  assert.equal(getUserById(winner.id)!.hearts, 105);
  assert.equal(getUserById(winner.id)!.exp, 17);
});

test('VIP purchase, stacking, cosmetic gating, and expiry preserving regular stats/EXP', () => {
  const user = createTestUser({ username: `vip_${Date.now()}`, hearts: 1500, exp: 40 });
  const plans = listVipPlans();
  const plan7 = plans.find((p) => p.durationDays === 7)!;
  assert.ok(plan7);

  const p1 = purchaseVipPlan(user.id, plan7.id, 'idem-vip-1');
  assert.equal(p1.ok, true);
  if (!p1.ok) return;
  assert.equal(p1.user.isVip, true);
  assert.equal(p1.user.hearts, 1500 - plan7.priceHearts);

  // Duplicate idempotency key does not charge twice
  const p1Dup = purchaseVipPlan(user.id, plan7.id, 'idem-vip-1');
  assert.equal(p1Dup.ok, true);
  if (p1Dup.ok) {
    assert.equal(p1Dup.user.hearts, p1.user.hearts);
  }

  // Equip a VIP cosmetic while active
  const vipFrame = listProfileCosmetics().find((c) => c.category === 'frame' && c.accessType === 'vip');
  assert.ok(vipFrame);
  const equipped = equipCosmetic(user.id, 'frame', vipFrame.id);
  assert.equal(equipped.ok, true);
  if (equipped.ok) {
    assert.equal(equipped.user.equippedFrameId, vipFrame.id);
  }

  // Force VIP expiry in DB and trigger expiry sync
  db.prepare(`UPDATE users SET vip_expires_at = ? WHERE id = ?`).run('2020-01-01T00:00:00.000Z', user.id);
  const userRowBeforeExpiry = getUserById(user.id)!;
  const hadActive = expireUserVipIfNeededSync(userRowBeforeExpiry);
  assert.equal(hadActive, false);

  const afterRow = getUserById(user.id)!;
  const afterProfile = mapUserRow(afterRow);
  assert.equal(afterProfile.isVip, false);
  assert.equal(afterProfile.equippedFrameId, null); // VIP-only frame reverted
  assert.equal(afterProfile.exp, 40); // EXP preserved

  // Non-VIP user cannot equip VIP cosmetic
  const deniedEquip = equipCosmetic(user.id, 'frame', vipFrame.id);
  assert.equal(deniedEquip.ok, false);

  // Admin grant VIP & economy settings check
  const granted = adminGrantOrExtendVip({
    userId: user.id,
    durationDays: 14,
    tier: 'gold',
  });
  assert.equal(granted.ok, true);
  if (granted.ok) {
    assert.equal(granted.user.isVip, true);
  }

  const updatedEco = updateHeartEconomySettings({ entryFeeHearts: 55, winnerTotalPayoutHearts: 60 });
  assert.equal(updatedEco.ok, true);
  if (updatedEco.ok) {
    assert.equal(updatedEco.settings.entryFeeHearts, 55);
  }
  assert.equal(getHeartEconomySettings().winnerTotalPayoutHearts, 60);

  // Hearts-buy cosmetic unlock
  const buyItem = listProfileCosmetics().find((c) => c.accessType === 'hearts' && c.category !== 'gift');
  if (buyItem && afterProfile.hearts >= buyItem.priceHearts) {
    const unlocked = unlockOrBuyCosmetic(user.id, buyItem.id);
    assert.equal(unlocked.ok, true);
    if (unlocked.ok) {
      assert.ok(unlocked.user.hearts <= afterProfile.hearts);
    }
  }
});

test('cosmetic asset upload rejects unsafe SVG scripts and blocks path traversal', () => {
  const maliciousSvg = `data:image/svg+xml;base64,${Buffer.from('<svg><script>alert(1)</script></svg>').toString('base64')}`;
  const bad = saveCosmeticUploadedAsset(maliciousSvg);
  assert.equal(bad.ok, false);

  const validPng =
    'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8BQDwAEhQGAhKmMIQAAAABJRU5ErkJggg==';
  const saved = saveCosmeticUploadedAsset(validPng);
  assert.equal(saved.ok, true);
  if (!saved.ok) return;
  assert.ok(saved.assetUrl.startsWith('/api/cosmetic-assets/'));
  const fileName = saved.assetUrl.split('/').pop()!;
  assert.ok(resolveSafeCosmeticAssetPath(fileName));
  assert.equal(resolveSafeCosmeticAssetPath('../secret.sqlite'), null);
});
