import crypto from 'node:crypto';
import type { Request } from 'express';
import test from 'node:test';
import assert from 'node:assert/strict';
import { assignRoles } from '../src/game/engine';
import {
  createUserSession,
  extractCookies,
  hashPassword,
  inspectRequestSession,
  resolveSessionUser,
  sanitizeAvatarId,
  SESSION_COOKIE_NAME,
  verifyPassword,
} from './auth';
import { db } from './db';
import { RateLimiter } from './rateLimit';
import { RoomManager } from './roomManager';
import type { UserProfile } from '../src/game/types';

function makeTempDbUser(prefix: string): UserProfile {
  const id = `test-${prefix}-${crypto.randomUUID().slice(0, 8)}`;
  const username = `${prefix}_${crypto.randomInt(1000, 9999)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
      id, display_name, username, email, avatar_id, avatar_url, password_hash, role, hearts, free_games_left, rating, created_at
    ) VALUES (?, ?, ?, NULL, 'gentleman', NULL, ?, 'user', 500, 3, 1000, ?)`
  ).run(id, username, username, hashPassword('TestPass123!'), createdAt);

  return {
    id,
    displayName: username,
    username,
    email: null,
    avatarId: 'gentleman',
    avatarUrl: null,
    role: 'user',
    hearts: 500,
    freeGamesLeft: 3,
    rating: 1000,
    gamesPlayed: 0,
    wins: 0,
    losses: 0,
    telegramId: null,
    mutedUntil: null,
    createdAt,
    exp: 0,
    level: 1,
    levelTitle: 'Yangi o‘yinchi',
    nextLevel: 2,
    nextLevelExp: 15,
    expIntoLevel: 0,
    expNeededForNext: 15,
    expProgressPercent: 0,
    winStreak: 0,
    bestWinStreak: 0,
    isVip: false,
    vipTier: null,
    vipPlanId: null,
    vipPlanName: null,
    vipExpiresAt: null,
    equippedFrameId: null,
    equippedBgId: null,
    equippedNickEffectId: null,
    equippedTitleId: null,
    equippedAnimId: null,
  };
}

function cleanupTempDbUser(userId: string): void {
  db.prepare('DELETE FROM heart_transactions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

test('CSPRNG assignRoles produces exact team counts and non-deterministic permutations', () => {
  const playerIds = ['p1', 'p2', 'p3', 'p4', 'p5', 'p6', 'p7', 'p8'];
  const secureRandom = () => crypto.randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;

  const seenLayouts = new Set<string>();
  for (let i = 0; i < 12; i++) {
    const roles = assignRoles(playerIds, secureRandom);
    assert.equal(Object.keys(roles).length, 8);
    const values = Object.values(roles);
    assert.equal(values.filter((r) => r === 'don').length, 1);
    assert.equal(values.filter((r) => r === 'mafia').length, 1);
    assert.equal(values.filter((r) => r === 'komissar').length, 1);
    assert.equal(values.filter((r) => r === 'doktor').length, 1);
    seenLayouts.add(playerIds.map((id) => roles[id]).join(','));
  }

  assert.ok(seenLayouts.size > 1, 'Expected randomized role permutations across matches');
});

test('password hashing uses scrypt salt and timing-safe verification', () => {
  const hash = hashPassword('QoraShahar#2026');
  assert.ok(hash.includes(':'));
  assert.equal(verifyPassword('QoraShahar#2026', hash), true);
  assert.equal(verifyPassword('wrong-password', hash), false);
  assert.equal(verifyPassword('QoraShahar#2026', 'malformed-hash'), false);
});

test('RateLimiter enforces sliding window and brute-force login lockout', () => {
  const limiter = new RateLimiter();
  const baseTime = 1_700_000_000_000;

  assert.equal(limiter.consume('ip:1.2.3.4', 2, 10_000, baseTime).allowed, true);
  assert.equal(limiter.consume('ip:1.2.3.4', 2, 10_000, baseTime + 100).allowed, true);
  const blocked = limiter.consume('ip:1.2.3.4', 2, 10_000, baseTime + 200);
  assert.equal(blocked.allowed, false);
  assert.ok(blocked.retryAfterSec >= 1);

  assert.equal(limiter.consume('ip:1.2.3.4', 2, 10_000, baseTime + 11_000).allowed, true);

  for (let i = 0; i < 4; i++) {
    const attempt = limiter.recordLoginFailure('Akbar', 5, 60_000, baseTime + i * 1000);
    assert.equal(attempt.locked, false);
  }
  const locked = limiter.recordLoginFailure('akbar', 5, 60_000, baseTime + 5000);
  assert.equal(locked.locked, true);
  assert.equal(limiter.checkLoginLockout('AKBAR', baseTime + 6000).locked, true);

  limiter.clearLoginFailures('akbar');
  assert.equal(limiter.checkLoginLockout('akbar', baseTime + 6000).locked, false);
});

test('sanitizeAvatarId maps legacy role-named avatars strictly to neutral personas', () => {
  assert.equal(sanitizeAvatarId('don'), 'elder');
  assert.equal(sanitizeAvatarId('komissar'), 'investigator');
  assert.equal(sanitizeAvatarId('doktor'), 'healer');
  assert.equal(sanitizeAvatarId('mashuqa'), 'patroness');
  assert.equal(sanitizeAvatarId('manyak'), 'stranger');
  assert.equal(sanitizeAvatarId('lady'), 'lady');
  assert.equal(sanitizeAvatarId('unknown_value'), 'gentleman');
});

test('RoomManager strips all hidden role fields from spectator and living-opponent snapshots', () => {
  const manager = new RoomManager();
  const host = makeTempDbUser('host');
  const spec = makeTempDbUser('spec');
  let roomId = '';

  try {
    const created = manager.createRoom(host, {
      name: 'Maxfiy test xonasi',
      maxPlayers: 8,
      isPrivate: true,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    roomId = created.room.id;

    const botsAdded = manager.fillBotsForPractice(host.id, roomId, 6);
    assert.equal(botsAdded.ok, true);

    const voteRes = manager.toggleStartVote(host.id, roomId);
    assert.equal(voteRes.ok, true);
    if (!voteRes.ok) return;
    assert.equal(voteRes.room.phase, 'night');

    const specJoin = manager.spectateRoom(spec, roomId);
    assert.equal(specJoin.ok, true);

    const specSnap = manager.getRoomSnapshot(roomId, spec.id);
    assert.ok(specSnap);
    assert.equal(specSnap.isSpectator, true);
    assert.equal(specSnap.myRole, null);
    assert.equal(specSnap.myEffectiveRole, null);
    assert.equal(specSnap.privateFeedback, null);
    for (const p of specSnap.players) {
      if (p.isAlive) {
        assert.equal(p.revealedRole, null, `Living player ${p.username} role leaked to spectator`);
      }
    }

    const hostSnap = manager.getRoomSnapshot(roomId, host.id);
    assert.ok(hostSnap);
    assert.ok(hostSnap.myRole !== null);
    const hostIsMafia = hostSnap.myRole === 'don' || hostSnap.myRole === 'mafia';
    for (const p of hostSnap.players) {
      if (p.userId !== host.id && p.isAlive && !hostIsMafia) {
        assert.equal(p.revealedRole, null, `Non-mafia host saw living player ${p.username} role`);
      }
    }
  } finally {
    if (roomId) manager.adminCloseRoom(roomId);
    manager.stopLoop();
    cleanupTempDbUser(host.id);
    cleanupTempDbUser(spec.id);
  }
});

test('random rooms never expose codes while private rooms show codes only to seated players', () => {
  const manager = new RoomManager();
  const alice = makeTempDbUser('alice');
  const bob = makeTempDbUser('bob');
  const watcher = makeTempDbUser('watcher');
  let privateRoomId = '';
  let randomRoomId = '';

  try {
    // 1. Random / quickJoin room MUST hide code everywhere
    const quick = manager.quickJoin(alice);
    assert.equal(quick.ok, true);
    if (!quick.ok) return;
    randomRoomId = quick.room.id;
    assert.equal(quick.room.roomType, 'random');
    assert.equal(quick.room.code, null);
    for (const msg of quick.room.messages) {
      assert.equal(/Kod:/i.test(msg.text), false, `Random room leaked code in message: ${msg.text}`);
    }
    const publicList = manager.listRooms(false);
    for (const r of publicList) {
      assert.equal(r.code, null, `Public room list leaked code on ${r.name}`);
    }

    // 2. Private room MUST expose 4-digit code to host/seated player, hide from spectator & public list
    const priv = manager.createRoom(bob, {
      name: 'Maxfiy klub',
      maxPlayers: 8,
      isPrivate: true,
      roomType: 'private',
    });
    assert.equal(priv.ok, true);
    if (!priv.ok) return;
    privateRoomId = priv.room.id;
    assert.equal(priv.room.roomType, 'private');
    assert.ok(priv.room.code && /^\d{4}$/.test(priv.room.code));

    const privateCode = priv.room.code!;
    assert.equal(
      manager.listRooms(false).some((r) => r.id === privateRoomId),
      false
    );

    const specJoin = manager.spectateRoom(watcher, privateRoomId);
    assert.equal(specJoin.ok, true);
    if (!specJoin.ok) return;
    assert.equal(specJoin.room.code, null, 'Spectator must not see private room invite code');

    // Join by code works for private rooms
    const byCode = manager.joinByCode(alice, privateCode);
    assert.equal(byCode.ok, true);
    if (byCode.ok) {
      assert.equal(byCode.room.id, privateRoomId);
      assert.equal(byCode.room.code, privateCode);
    }
  } finally {
    if (privateRoomId) manager.adminCloseRoom(privateRoomId);
    if (randomRoomId) manager.adminCloseRoom(randomRoomId);
    manager.stopLoop();
    cleanupTempDbUser(alice.id);
    cleanupTempDbUser(bob.id);
    cleanupTempDbUser(watcher.id);
  }
});

test('inspectRequestSession resolves valid cookie across duplicate stale cookies while keeping Bearer strict', () => {
  const user = makeTempDbUser('sess');
  try {
    const validToken = createUserSession(user.id);
    const deadToken = 'dead_' + crypto.randomBytes(16).toString('hex');

    const mockReqDuplicate = {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=%E0%A4%A; ${SESSION_COOKIE_NAME}=${encodeURIComponent(deadToken)}; ${SESSION_COOKIE_NAME}=${encodeURIComponent(validToken)}`,
      },
    } as unknown as Request;

    const extracted = extractCookies(mockReqDuplicate, SESSION_COOKIE_NAME);
    assert.deepEqual(extracted, [deadToken, validToken]);

    const inspection = inspectRequestSession(mockReqDuplicate);
    assert.ok(inspection.session);
    assert.equal(inspection.session.user.id, user.id);
    assert.equal(inspection.session.token, validToken);
    assert.equal(inspection.session.source, 'cookie');
    assert.equal(inspection.session.hasDuplicateCookie, true);

    // Older cookie valid while newer cookie expired/revoked
    const mockReqReverse = {
      headers: {
        cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validToken)}; ${SESSION_COOKIE_NAME}=${encodeURIComponent(deadToken)}`,
      },
    } as unknown as Request;
    const revInspection = inspectRequestSession(mockReqReverse);
    assert.ok(revInspection.session);
    assert.equal(revInspection.session.user.id, user.id);
    assert.equal(revInspection.session.token, validToken);

    // Explicit invalid Bearer MUST NOT silently fall back to ambient valid cookie
    const mockReqBadBearer = {
      headers: {
        authorization: `Bearer ${deadToken}`,
        cookie: `${SESSION_COOKIE_NAME}=${encodeURIComponent(validToken)}`,
      },
    } as unknown as Request;
    const bearerInspection = inspectRequestSession(mockReqBadBearer);
    assert.equal(bearerInspection.hadBearer, true);
    assert.equal(bearerInspection.session, null);

    // Sliding renewal extends expires_at when < 50% TTL left
    const tokenHash = crypto.createHash('sha256').update(validToken).digest('hex');
    const nearExpiry = Date.now() + 2 * 24 * 60 * 60 * 1000;
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(nearExpiry, tokenHash);
    const renewedUser = resolveSessionUser(validToken);
    assert.ok(renewedUser);
    const row = db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { expires_at: number };
    assert.ok(row.expires_at > nearExpiry + 20 * 24 * 60 * 60 * 1000);
  } finally {
    cleanupTempDbUser(user.id);
  }
});


