import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

// Isolate SQLite DB in temp dir so dev/prod data is never touched
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-battle-test-'));
const tempDbPath = path.join(tempDir, 'test-battle.db');
process.env.MAFIA_DB_PATH = tempDbPath;
const TEST_BOT_TOKEN = '123456789:TEST_SECRET_BOT_TOKEN_FOR_HMAC';
process.env.TELEGRAM_BOT_TOKEN = TEST_BOT_TOKEN;

const dbMod = await import('./db');
const battleMod = await import('./battle');
const authMod = await import('./auth');

const { db, getUserById } = dbMod;
const {
  BattleManager,
  calculateBattleProgress,
  getBattleSettings,
  getTashkentPeriodStartIso,
  isGiftAllowedAtTime,
  listGiftCatalog,
  sanitizeSvgContent,
  updateBattleSettings,
  validateGiftUploadBuffer,
} = battleMod;
const {
  authenticateTelegramUser,
  createUserSession,
  requireAdmin,
} = authMod;

function createManager() {
  const onlineSet = new Set<string>();
  const events: Array<{ battleId: string | null; ev: unknown }> = [];
  const mgr = new BattleManager({
    isUserOnline: (id) => onlineSet.has(id),
    emitBattleEvent: (battleId, ev) => {
      events.push({ battleId, ev });
    },
    syncUser: () => {},
  });
  return { mgr, onlineSet, events };
}

function seedUser(opts: {
  id: string;
  username: string;
  displayName?: string;
  hearts?: number;
  role?: 'user' | 'admin';
  telegramId?: string;
}): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       id, display_name, username, role, hearts, telegram_id, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    opts.id,
    opts.displayName ?? opts.username,
    opts.username,
    opts.role ?? 'user',
    opts.hearts ?? 500,
    opts.telegramId ?? null,
    nowIso,
    nowIso
  );
}

function signTelegramInitData(userObj: Record<string, unknown>, authDateSec: number): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(authDateSec));
  params.set('query_id', 'AAHdF6IQAAAAAN0XohDhrOrc');
  params.set('user', JSON.stringify(userObj));
  const checkStr = [...params.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(TEST_BOT_TOKEN).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(checkStr).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

after(() => {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('1. Pure battle helpers: progress, ends_at boundaries, Tashkent periods, upload validation', () => {
  assert.deepEqual(calculateBattleProgress(0, 0), { p1Pct: 50, p2Pct: 50, leader: 'draw' });
  assert.deepEqual(calculateBattleProgress(100, 100), { p1Pct: 50, p2Pct: 50, leader: 'draw' });
  const p = calculateBattleProgress(300, 100);
  assert.equal(p.p1Pct, 75);
  assert.equal(p.p2Pct, 25);
  assert.equal(p.leader, 'player1');

  const endsAt = 1_780_000_000_000;
  assert.equal(isGiftAllowedAtTime('ACTIVE', endsAt, endsAt - 1), true);
  assert.equal(isGiftAllowedAtTime('ACTIVE', endsAt, endsAt), false);
  assert.equal(isGiftAllowedAtTime('ACTIVE', endsAt, endsAt + 1), false);
  assert.equal(isGiftAllowedAtTime('COUNTDOWN', endsAt, endsAt - 5000), false);
  assert.equal(isGiftAllowedAtTime('FINISHED', endsAt, endsAt - 5000), false);

  // Tashkent daily start check: 2026-06-15 21:00 UTC is 2026-06-16 02:00 Tashkent
  const sampleDate = new Date('2026-06-15T21:00:00.000Z');
  assert.equal(getTashkentPeriodStartIso('daily', sampleDate), '2026-06-15T19:00:00.000Z');
  assert.equal(getTashkentPeriodStartIso('all', sampleDate), null);

  // SVG sanitization removes XSS payloads
  const dirtySvg =
    '<svg viewBox="0 0 10 10"><script>alert(1)</script><circle onload="hack()" r="4"/></svg>';
  const cleanSvg = sanitizeSvgContent(dirtySvg);
  assert.ok(cleanSvg);
  assert.equal(cleanSvg.includes('<script'), false);
  assert.equal(cleanSvg.includes('onload='), false);

  // Upload buffer validation
  const pngHeader = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 0, 0, 0, 0, 0, 0, 0, 0]);
  const pngRes = validateGiftUploadBuffer(pngHeader, 'image');
  assert.equal(pngRes.ok, true);
  if (pngRes.ok) assert.equal(pngRes.ext, 'png');

  const invalidBuf = Buffer.from('not-an-image-or-json-at-all');
  assert.equal(validateGiftUploadBuffer(invalidBuf, 'image').ok, false);
  assert.equal(validateGiftUploadBuffer(invalidBuf, 'animation').ok, false);
});

test('2. Battle lifecycle, 1-active-battle guard, both-player confirm, and cancel refund policy', () => {
  seedUser({ id: 'u_p1', username: 'p1_fighter', hearts: 200 });
  seedUser({ id: 'u_p2', username: 'p2_fighter', hearts: 200 });
  seedUser({ id: 'u_p3', username: 'p3_extra', hearts: 200 });
  seedUser({ id: 'u_spec', username: 'generous_spec', hearts: 300 });

  const { mgr, onlineSet } = createManager();
  onlineSet.add('u_p1');
  onlineSet.add('u_p2');
  onlineSet.add('u_spec');

  const inv = mgr.createBattleInvite({ challengerId: 'u_p1', targetUserId: 'u_p2', durationSec: 90 });
  assert.equal(inv.ok, true);
  if (!inv.ok) return;
  const battleId = inv.battle.id;
  assert.equal(inv.battle.status, 'WAITING');

  // Cannot create second simultaneous active battle
  const dup = mgr.createBattleInvite({ challengerId: 'u_p1', targetUserId: 'u_p3' });
  assert.equal(dup.ok, false);

  // Target accepts -> moves to READY (requires both players to confirm!)
  const acc = mgr.acceptBattleInvite(battleId, 'u_p2');
  assert.equal(acc.ok, true);
  if (!acc.ok) return;
  assert.equal(acc.battle.status, 'READY');

  // Only P1 confirms -> stays READY
  const c1 = mgr.confirmBattleReady(battleId, 'u_p1');
  assert.equal(c1.ok, true);
  if (c1.ok) assert.equal(c1.battle.status, 'READY');

  // P2 confirms -> moves to COUNTDOWN
  const c2 = mgr.confirmBattleReady(battleId, 'u_p2');
  assert.equal(c2.ok, true);
  if (c2.ok) assert.equal(c2.battle.status, 'COUNTDOWN');

  // Force COUNTDOWN end and tick -> becomes ACTIVE
  const futureCountdownEnd = Date.now() - 10;
  db.prepare('UPDATE battles SET countdown_ends_at = ? WHERE id = ?').run(futureCountdownEnd, battleId);
  mgr.tick();

  const activeSnap = mgr.buildSnapshot(battleId, 'u_spec');
  assert.ok(activeSnap);
  assert.equal(activeSnap.status, 'ACTIVE');

  // Spectator sends a Rose (5 hearts) to P1
  const catalog = listGiftCatalog(false, false);
  const rose = catalog.find((g) => g.slug === 'rose')!;
  assert.ok(rose);

  const giftRes = mgr.sendBattleGift({
    battleId,
    senderId: 'u_spec',
    receiverId: 'u_p1',
    giftId: rose.id,
    idempotencyKey: 'refund-test-key-1',
    clientSource: 'webapp',
  });
  assert.equal(giftRes.ok, true);
  assert.equal(getUserById('u_spec')!.hearts, 300 - rose.heartPrice);

  // Cancel with refundOnCancel = true -> refunds spent hearts back to spectator!
  updateBattleSettings({ refundOnCancel: true });
  const cancelRes = mgr.cancelBattleByUserOrAdmin(battleId, 'u_p1', false);
  assert.equal(cancelRes.ok, true);
  assert.equal(getUserById('u_spec')!.hearts, 300);

  const cancelledSnap = mgr.buildSnapshot(battleId, 'u_spec');
  assert.ok(cancelledSnap);
  assert.equal(cancelledSnap.status, 'CANCELLED');
  assert.equal(cancelledSnap.refundApplied, true);
  mgr.stopLoop();
});

test('3. Concurrent Bot+WebApp gifts, idempotency, participant blocking, rate limit, and zero negative balance', async () => {
  seedUser({ id: 'c_p1', username: 'con_p1', hearts: 100 });
  seedUser({ id: 'c_p2', username: 'con_p2', hearts: 100 });
  seedUser({ id: 'c_rich', username: 'rich_donor', hearts: 80 }); // Can afford max 80 x 1❤️ hearts
  seedUser({ id: 'c_burst', username: 'burst_donor', hearts: 500 });

  updateBattleSettings({ giftRatePerMin: 300, winnerBonusPct: 10 });
  const { mgr } = createManager();

  // Create directly into ACTIVE battle
  const now = Date.now();
  const bId = `btl_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO battles (
       id, invite_token, player1_id, player2_id, status, duration,
       player1_confirmed, player2_confirmed, started_at, ends_at, created_at
     ) VALUES (?, ?, ?, ?, 'ACTIVE', 180, 1, 1, ?, ?, ?)`
  ).run(bId, `tok_${crypto.randomUUID().slice(0, 8)}`, 'c_p1', 'c_p2', new Date(now).toISOString(), now + 180_000, new Date(now).toISOString());

  const roseGift = listGiftCatalog().find((g) => g.slug === 'rose')!; // 1 tanga, +1 ball
  const heliGift = listGiftCatalog().find((g) => g.slug === 'helicopter')!; // 1000 tanga

  // Self-gift & participant-gift MUST fail
  const selfTry = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'c_p1',
    receiverId: 'c_p1',
    giftId: roseGift.id,
    idempotencyKey: 'self-1',
  });
  assert.equal(selfTry.ok, false);

  const oppTry = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'c_p1',
    receiverId: 'c_p2',
    giftId: roseGift.id,
    idempotencyKey: 'opp-1',
  });
  assert.equal(oppTry.ok, false);

  // Insufficient funds for Helicopter (1000 > 80) MUST fail
  const tooExpensive = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'c_rich',
    receiverId: 'c_p1',
    giftId: heliGift.id,
    idempotencyKey: 'heli-fail',
  });
  assert.equal(tooExpensive.ok, false);

  // Fire 120 parallel gifts from c_rich (only 80 hearts available!) mixing webapp & bot
  const parallel = Array.from({ length: 120 }, (_, i) =>
    Promise.resolve().then(() =>
      mgr.sendBattleGift({
        battleId: bId,
        senderId: 'c_rich',
        receiverId: 'c_p1',
        giftId: roseGift.id,
        idempotencyKey: `race-${i}`,
        clientSource: i % 2 === 0 ? 'webapp' : 'bot',
      })
    )
  );
  const outcomes = await Promise.all(parallel);
  const successes = outcomes.filter((r) => r.ok);
  assert.equal(successes.length, 80);
  assert.equal(getUserById('c_rich')!.hearts, 0);

  // Verify idempotent replay returns prior gift with duplicate=true and zero extra debit
  const replay = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'c_rich',
    receiverId: 'c_p1',
    giftId: roseGift.id,
    idempotencyKey: 'race-0',
    clientSource: 'bot',
  });
  assert.equal(replay.ok, true);
  if (replay.ok) {
    assert.equal(replay.duplicate, true);
    assert.equal(replay.newBalance, 0);
  }

  // Finalize battle -> checks score recomputation + winner_bonus (10% of 80 = +8 ❤️ to c_p1)
  const finalSnap = mgr.finalizeBattle(bId);
  assert.ok(finalSnap);
  assert.equal(finalSnap.status, 'FINISHED');
  assert.equal(finalSnap.winnerId, 'c_p1');
  assert.equal(finalSnap.player1.score, 80);
  assert.equal(getUserById('c_p1')!.hearts, 108);

  // Re-running finalizeBattle MUST NOT double award winner bonus
  mgr.finalizeBattle(bId);
  assert.equal(getUserById('c_p1')!.hearts, 108);

  // Feature flag off blocks new invites
  updateBattleSettings({ enabled: false });
  const disabledCreate = mgr.createBattleInvite({ challengerId: 'c_burst', targetUserId: 'c_p2' });
  assert.equal(disabledCreate.ok, false);
  updateBattleSettings({ enabled: true });

  // Rate limit check
  updateBattleSettings({ giftRatePerMin: 5 });
  const bId2 = `btl_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO battles (
       id, invite_token, player1_id, player2_id, status, duration,
       player1_confirmed, player2_confirmed, started_at, ends_at, created_at
     ) VALUES (?, ?, ?, ?, 'ACTIVE', 180, 1, 1, ?, ?, ?)`
  ).run(bId2, `tok_${crypto.randomUUID().slice(0, 8)}`, 'c_p1', 'c_p2', new Date(now).toISOString(), now + 180_000, new Date(now).toISOString());

  for (let i = 0; i < 5; i++) {
    const okR = mgr.sendBattleGift({
      battleId: bId2,
      senderId: 'c_burst',
      receiverId: 'c_p2',
      giftId: roseGift.id,
      idempotencyKey: `rl-${i}`,
    });
    assert.equal(okR.ok, true);
  }
  const rateBlocked = mgr.sendBattleGift({
    battleId: bId2,
    senderId: 'c_burst',
    receiverId: 'c_p2',
    giftId: roseGift.id,
    idempotencyKey: 'rl-blocked',
  });
  assert.equal(rateBlocked.ok, false);
  if (!rateBlocked.ok) assert.equal(rateBlocked.code, 'RATE_LIMIT');

  // Suspicious flag check for rapid burst
  const flagsCount = (
    db.prepare('SELECT COUNT(*) as c FROM battle_suspicious_flags WHERE battle_id = ?').get(bId) as {
      c: number;
    }
  ).c;
  assert.ok(flagsCount >= 1);

  assert.equal(getBattleSettings().enabled, true);
  mgr.stopLoop();
});

test('4. Server startup recovery & Telegram HMAC + Admin RBAC enforcement', () => {
  const { mgr } = createManager();
  seedUser({ id: 'rec_p1', username: 'rec1', hearts: 100 });
  seedUser({ id: 'rec_p2', username: 'rec2', hearts: 100 });

  const pastEndsAt = Date.now() - 5_000;
  const pastId = `btl_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO battles (
       id, invite_token, player1_id, player2_id, status, duration,
       player1_confirmed, player2_confirmed, started_at, ends_at, player1_score, player2_score, created_at
     ) VALUES (?, ?, ?, ?, 'ACTIVE', 180, 1, 1, ?, ?, 55, 20, ?)`
  ).run(
    pastId,
    `tok_${crypto.randomUUID().slice(0, 8)}`,
    'rec_p1',
    'rec_p2',
    new Date(pastEndsAt - 180_000).toISOString(),
    pastEndsAt,
    new Date(pastEndsAt - 185_000).toISOString()
  );

  mgr.recoverOnStartup();
  const recovered = mgr.buildSnapshot(pastId, 'rec_p1');
  assert.ok(recovered);
  assert.equal(recovered.status, 'FINISHED');
  assert.equal(recovered.isDraw, true); // Server re-verifies sums from battle_gifts (0 == 0)

  // Telegram HMAC verification
  const nowSec = Math.floor(Date.now() / 1000);
  const validInit = signTelegramInitData(
    { id: 777000111, first_name: 'Otabek', username: 'otabek_test' },
    nowSec
  );
  const validAuth = authenticateTelegramUser(validInit);
  assert.equal(validAuth.ok, true);

  const forgedInit = validInit.replace(/otabek_test/, 'hacker_spoof');
  const forgedAuth = authenticateTelegramUser(forgedInit);
  assert.equal(forgedAuth.ok, false);

  const expiredInit = signTelegramInitData(
    { id: 777000112, first_name: 'Old', username: 'expired_user' },
    nowSec - 100_000
  );
  const expiredAuth = authenticateTelegramUser(expiredInit);
  assert.equal(expiredAuth.ok, false);

  // Admin RBAC enforcement
  seedUser({ id: 'rbac_user', username: 'regular_u', role: 'user' });
  seedUser({ id: 'rbac_admin', username: 'super_u', role: 'admin' });
  const uProfile = getUserById('rbac_user')!;
  const aProfile = getUserById('rbac_admin')!;

  let statusCode = 0;
  let nextCalled = false;
  requireAdmin(
    { user: uProfile } as unknown as Parameters<typeof requireAdmin>[0],
    {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Parameters<typeof requireAdmin>[1],
    () => {
      nextCalled = true;
    }
  );
  assert.equal(statusCode, 403);
  assert.equal(nextCalled, false);

  let adminNextCalled = false;
  requireAdmin(
    { user: aProfile } as unknown as Parameters<typeof requireAdmin>[0],
    {
      status() {
        return this;
      },
      json() {
        return this;
      },
    } as unknown as Parameters<typeof requireAdmin>[1],
    () => {
      adminNextCalled = true;
    }
  );
  assert.equal(adminNextCalled, true);

  // Ensure session helper still works cleanly
  const sess = createUserSession('rbac_admin');
  assert.ok(sess.length >= 24);
  mgr.stopLoop();
});

test('5. Two-tier catalog (8 Oddiy + 9 Premium), special effects, finalizeBattle replay, and Kolleksiyalar aggregation', () => {
  const catalog = listGiftCatalog(false, false);
  const oddiy = catalog.filter((g) => g.category === 'oddiy');
  const premium = catalog.filter((g) => g.category === 'premium');
  assert.equal(oddiy.length, 8);
  assert.equal(premium.length, 9);

  const bySlug = new Map(catalog.map((g) => [g.slug, g]));
  assert.equal(bySlug.get('rose')?.heartPrice, 1);
  assert.equal(bySlug.get('rose')?.basePoints, 1);
  assert.equal(bySlug.get('mafia_hat')?.heartPrice, 150);
  assert.equal(bySlug.get('mafia_hat')?.basePoints, 185);
  assert.equal(bySlug.get('don_crown')?.heartPrice, 5000);
  assert.equal(bySlug.get('don_crown')?.basePoints, 7500);
  assert.equal(bySlug.get('lightning')?.effectType, 'double_points_30s');
  assert.equal(bySlug.get('shield')?.effectType, 'shield_block');
  assert.equal(bySlug.get('ice')?.effectType, 'freeze_half_10s');
  assert.equal(bySlug.get('bomb')?.effectType, 'bomb_minus_5pct');
  assert.equal(bySlug.get('mystery_box')?.effectType, 'mystery_box');

  seedUser({ id: 'fx_p1', username: 'fx_player_1', hearts: 100 });
  seedUser({ id: 'fx_p2', username: 'fx_player_2', hearts: 100 });
  seedUser({ id: 'fx_vip', username: 'fx_donor', hearts: 25_000 });
  seedUser({ id: 'fx_poor', username: 'fx_poor', hearts: 10 });

  updateBattleSettings({ giftRatePerMin: 120, winnerBonusPct: 0 });
  const { mgr } = createManager();

  const now = Date.now();
  const bId = `btl_fx_${crypto.randomUUID()}`;
  db.prepare(
    `INSERT INTO battles (
       id, invite_token, player1_id, player2_id, status, duration,
       player1_confirmed, player2_confirmed, started_at, ends_at, created_at
     ) VALUES (?, ?, ?, ?, 'ACTIVE', 180, 1, 1, ?, ?, ?)`
  ).run(
    bId,
    `tok_${crypto.randomUUID().slice(0, 8)}`,
    'fx_p1',
    'fx_p2',
    new Date(now).toISOString(),
    now + 180_000,
    new Date(now).toISOString()
  );

  // Insufficient balance guard returns explicit error without mutating balance
  const lowBal = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_poor',
    receiverId: 'fx_p1',
    giftId: bySlug.get('don_crown')!.id,
    idempotencyKey: 'fx-low-bal',
  });
  assert.equal(lowBal.ok, false);
  if (!lowBal.ok) assert.equal(lowBal.code, 'INSUFFICIENT_HEARTS');
  assert.equal(getUserById('fx_poor')!.hearts, 10);

  // 1) Chaqmoq on P1 -> doubles Mafia Hat (185 -> 370)
  const resLight = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('lightning')!.id,
    idempotencyKey: 'fx-light-1',
  });
  assert.equal(resLight.ok, true);
  const resHat = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('mafia_hat')!.id,
    idempotencyKey: 'fx-hat-1',
  });
  assert.equal(resHat.ok, true);
  if (resHat.ok) {
    assert.equal(resHat.giftEvent.pointsAwarded, 370);
    assert.equal(resHat.snapshot.player1.score, 370);
  }

  // 2) Qalqon on P1 blocks opponent Muz (Ice) sent via P2
  const resShield = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('shield')!.id,
    idempotencyKey: 'fx-shield-1',
  });
  assert.equal(resShield.ok, true);
  if (resShield.ok) assert.equal(resShield.snapshot.player1.shields, 1);

  const resIceBlocked = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p2',
    giftId: bySlug.get('ice')!.id,
    idempotencyKey: 'fx-ice-blocked',
  });
  assert.equal(resIceBlocked.ok, true);
  if (resIceBlocked.ok) {
    // Shield consumed, P1 not frozen
    assert.equal(resIceBlocked.snapshot.player1.shields, 0);
    assert.equal(resIceBlocked.snapshot.player1.freezeUntil, 0);
  }

  // 3) Unshielded Muz via P1 halves P2's Xanjar (+60 -> +30)
  const resIceP2 = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('ice')!.id,
    idempotencyKey: 'fx-ice-p2',
  });
  assert.equal(resIceP2.ok, true);

  const resDaggerP2 = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p2',
    giftId: bySlug.get('dagger')!.id,
    idempotencyKey: 'fx-dagger-p2',
  });
  assert.equal(resDaggerP2.ok, true);
  if (resDaggerP2.ok) {
    assert.equal(resDaggerP2.giftEvent.pointsAwarded, 30);
    assert.equal(resDaggerP2.snapshot.player2?.score, 30);
  }

  // 4) Bomba via P2 removes 5% of P1's score (ceil/round(370 * 0.05) = 19 => 370 - 19 = 351)
  const resBomb = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p2',
    giftId: bySlug.get('bomb')!.id,
    idempotencyKey: 'fx-bomb-1',
  });
  assert.equal(resBomb.ok, true);
  if (resBomb.ok) {
    assert.equal(resBomb.giftEvent.scoreDeltaP1, -19);
    assert.equal(resBomb.snapshot.player1.score, 351);
  }

  // 5) Sirli quti & multiple Don Toji (👑 × 2) for Kolleksiyalar verification
  const resMystery = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('mystery_box')!.id,
    idempotencyKey: 'fx-mystery-1',
  });
  assert.equal(resMystery.ok, true);

  const resCrown1 = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('don_crown')!.id,
    idempotencyKey: 'fx-crown-1',
  });
  const resCrown2 = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('don_crown')!.id,
    idempotencyKey: 'fx-crown-2',
  });
  const resRose = mgr.sendBattleGift({
    battleId: bId,
    senderId: 'fx_vip',
    receiverId: 'fx_p1',
    giftId: bySlug.get('rose')!.id,
    idempotencyKey: 'fx-rose-1',
  });
  assert.equal(resCrown1.ok, true);
  assert.equal(resCrown2.ok, true);
  assert.equal(resRose.ok, true);

  const liveP1Score = mgr.buildSnapshot(bId, 'fx_p1')!.player1.score;

  // Finalize battle and ensure signed delta replay reproduces live P1 score accurately
  const finalized = mgr.finalizeBattle(bId);
  assert.ok(finalized);
  assert.equal(finalized.player1.score, liveP1Score);
  assert.equal(finalized.player2?.score, 30);

  // Kolleksiyalar: ordered expensive -> cheap, Don Toji × 2 at index 0 and Atirgul × 1 at the end
  const stats = mgr.getUserBattleStats('fx_p1');
  assert.ok(stats.giftCollection.length >= 2);
  assert.equal(stats.giftCollection[0].slug, 'don_crown');
  assert.equal(stats.giftCollection[0].count, 2);
  assert.equal(stats.giftCollection[0].icon, '👑');
  for (let i = 1; i < stats.giftCollection.length; i++) {
    assert.ok(
      stats.giftCollection[i - 1].heartPrice >= stats.giftCollection[i].heartPrice,
      'Kolleksiyalar must be sorted descending by heartPrice'
    );
  }
  const lastGift = stats.giftCollection[stats.giftCollection.length - 1];
  assert.equal(lastGift.slug, 'rose');
  assert.equal(lastGift.count, 1);

  mgr.stopLoop();
});
