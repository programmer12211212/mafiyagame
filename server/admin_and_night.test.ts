import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';
import { areAllNightActionsCompleted } from '../src/game/engine';
import type { RoleId } from '../src/game/types';
import { isTelegramIdInAdminAllowlist, requireAdmin, type AuthedRequest } from './auth';
import {
  db,
  getAdminDashboardData,
  getUserById,
  isUserCurrentlyBanned,
  listAdminTransactionsPaginated,
  listAdminUsersPaginated,
  setUserBanned,
} from './db';
import { RoomManager } from './roomManager';

const createdUserIds: string[] = [];

function createTestUser(overrides: {
  username?: string;
  role?: 'user' | 'admin';
  hearts?: number;
  telegramId?: string | null;
} = {}) {
  const id = `test-${crypto.randomUUID()}`;
  const username = overrides.username || `u_${id.slice(5, 13)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users
      (id, display_name, username, email, password_hash, telegram_id, avatar_id, role, hearts, free_games_left, rating, games_played, wins, losses, is_banned, created_at)
     VALUES (?, ?, ?, NULL, NULL, ?, 'gentleman', ?, ?, 3, 1000, 0, 0, 0, 0, ?)`
  ).run(
    id,
    username,
    username,
    overrides.telegramId ?? null,
    overrides.role ?? 'user',
    overrides.hearts ?? 100,
    now
  );
  createdUserIds.push(id);
  return getUserById(id)!;
}

function makeMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  return {
    res: {
      status(code: number) {
        statusCode = code;
        return this;
      },
      json(data: unknown) {
        body = data;
        return this;
      },
    } as unknown as Parameters<typeof requireAdmin>[1],
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

after(() => {
  for (const id of createdUserIds) {
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
});

describe('Night 5-second fast-finish logic', () => {
  it('returns false when at least one alive active role has not acted', () => {
    const players: Array<{ userId: string; role: RoleId | null; isAlive: boolean }> = [
      { userId: 'don', role: 'don', isAlive: true },
      { userId: 'doc', role: 'doktor', isAlive: true },
      { userId: 'cit', role: 'aholi', isAlive: true },
    ];
    assert.equal(areAllNightActionsCompleted(players, { don: 'cit' }), false);
  });

  it('returns true when all alive active roles submitted (including "none"), ignoring aholi and dead players', () => {
    const players: Array<{ userId: string; role: RoleId | null; isAlive: boolean }> = [
      { userId: 'don', role: 'don', isAlive: true },
      { userId: 'doc', role: 'doktor', isAlive: true },
      { userId: 'dead-kom', role: 'komissar', isAlive: false },
      { userId: 'cit', role: 'aholi', isAlive: true },
    ];
    assert.equal(areAllNightActionsCompleted(players, { don: 'cit', doc: 'none' }), true);
  });

  it('checks multiple alive players with the same night role individually by userId', () => {
    const players: Array<{ userId: string; role: RoleId | null; isAlive: boolean }> = [
      { userId: 'maf1', role: 'mafia', isAlive: true },
      { userId: 'maf2', role: 'mafia', isAlive: true },
      { userId: 'cit', role: 'aholi', isAlive: true },
    ];
    assert.equal(areAllNightActionsCompleted(players, { maf1: 'cit' }), false);
    assert.equal(areAllNightActionsCompleted(players, { maf1: 'cit', maf2: 'cit' }), true);
  });

  it('triggers single-fire 5s countdown on RoomManager when all alive roles act, stays idempotent on duplicate/extra actions, and transitions to morning once', () => {
    const rm = new RoomManager();
    const hostRow = createTestUser({ username: `night_${Date.now().toString().slice(-6)}` });
    const hostProfile = {
      id: hostRow.id,
      displayName: hostRow.display_name,
      username: hostRow.username,
      email: null,
      avatarId: hostRow.avatar_id,
      avatarUrl: null,
      role: 'user' as const,
      hearts: 200,
      freeGamesLeft: 3,
      rating: 1000,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      telegramId: null,
      mutedUntil: null,
      createdAt: hostRow.created_at,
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

    const created = rm.createRoom(hostProfile, { name: 'Night Test Room', maxPlayers: 6, isPrivate: true });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;
    try {
      rm.fillBotsForPractice(hostProfile.id, roomId, 6);
      // Access internal room safely via bracket notation for deterministic unit verification
      const roomMap = (rm as unknown as { rooms: Map<string, Record<string, unknown>> }).rooms;
      const room = roomMap.get(roomId)!;

      // Force start into night with deterministic roles: 1 human don + 5 bots (1 doctor + 4 aholi)
      const players = room.players as Array<{
        userId: string;
        username: string;
        isBot: boolean;
        role: RoleId | null;
        isAlive: boolean;
        entryFeePaid: number;
      }>;
      players[0].role = 'don';
      players[1].role = 'doktor';
      for (let i = 2; i < players.length; i++) players[i].role = 'aholi';
      room.phase = 'night';
      room.round = 1;
      room.nightFastFinishTriggered = false;
      room.nightResolvedRound = 0;
      room.nightActions = {};
      const origDeadline = Date.now() + 60_000;
      room.phaseEndsAt = origDeadline;

      // Only bot doctor acted -> still waiting full 60s
      const act1 = rm.submitNightAction(players[1].userId, roomId, players[2].userId);
      assert.equal(act1.ok, true);
      assert.equal(room.nightFastFinishTriggered, false);
      assert.equal(room.phaseEndsAt, origDeadline);

      // Human don submits 'none' -> triggers exact 5s countdown
      const before = Date.now();
      const act2 = rm.submitNightAction(players[0].userId, roomId, 'none');
      assert.equal(act2.ok, true);
      assert.equal(act2.room.nightFastFinishing, true);
      assert.equal(room.nightFastFinishTriggered, true);
      const fastDeadline = room.phaseEndsAt as number;
      assert.ok(fastDeadline - before >= 4000 && fastDeadline - before <= 5500);

      // Duplicate submission must NOT reset or break countdown
      const actDup = rm.submitNightAction(players[0].userId, roomId, 'none');
      assert.equal(actDup.ok, true);
      assert.equal(room.phaseEndsAt, fastDeadline);

      // Simulate timeout -> transitionNightToMorning opens morning exactly ONCE
      const transitionFn = (rm as unknown as { transitionNightToMorning: (r: unknown) => void })
        .transitionNightToMorning.bind(rm);
      transitionFn(room);
      assert.equal(room.phase, 'morning');
      const msgsAfterFirst = (room.messages as unknown[]).length;

      // Calling again for same round must be a strict no-op
      transitionFn(room);
      assert.equal((room.messages as unknown[]).length, msgsAfterFirst);
    } finally {
      rm.adminCloseRoom(roomId);
    }
  });

  it('re-evaluates night completion when a missing living player forfeits mid-night', () => {
    const rm = new RoomManager();
    const hostRow = createTestUser({ username: `forf_${Date.now().toString().slice(-6)}` });
    const hostProfile = {
      id: hostRow.id,
      displayName: hostRow.display_name,
      username: hostRow.username,
      email: null,
      avatarId: hostRow.avatar_id,
      avatarUrl: null,
      role: 'user' as const,
      hearts: 200,
      freeGamesLeft: 3,
      rating: 1000,
      gamesPlayed: 0,
      wins: 0,
      losses: 0,
      telegramId: null,
      mutedUntil: null,
      createdAt: hostRow.created_at,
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

    const created = rm.createRoom(hostProfile, { name: 'Forfeit Night Room', maxPlayers: 6, isPrivate: true });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;
    try {
      rm.fillBotsForPractice(hostProfile.id, roomId, 6);

      const roomMap = (rm as unknown as { rooms: Map<string, Record<string, unknown>> }).rooms;
      const room = roomMap.get(roomId)!;
      const players = room.players as Array<{
        userId: string;
        role: RoleId | null;
        isAlive: boolean;
      }>;
      // Human is doktor, bot1 is don, bot2 is mafia, rest aholi (so game doesn't finish when doktor forfeits)
      players[0].role = 'doktor';
      players[1].role = 'don';
      players[2].role = 'mafia';
      for (let i = 3; i < players.length; i++) players[i].role = 'aholi';
      room.phase = 'night';
      room.round = 1;
      room.nightFastFinishTriggered = false;
      room.nightResolvedRound = 0;
      room.nightActions = {
        [players[1].userId]: players[3].userId,
        [players[2].userId]: players[3].userId,
      };
      room.phaseEndsAt = Date.now() + 60_000;

      // Human doktor forfeits mid-night -> remaining mafia already acted -> 5s countdown starts
      const left = rm.leaveRoom(hostProfile.id, roomId, true);
      assert.equal(left.ok, true);
      assert.equal(room.nightFastFinishTriggered, true);
    } finally {
      rm.adminCloseRoom(roomId);
    }
  });
});

describe('Admin RBAC, temp-ban expiry, and real DB analytics', () => {
  it('requireAdmin returns 403 for regular user and allows verified DB admin', () => {
    const regular = createTestUser({ role: 'user' });
    const admin = createTestUser({ role: 'admin' });

    const reqReg = {
      user: { id: regular.id, role: 'admin' }, // Forged client/stale role must NOT bypass fresh DB check!
    } as AuthedRequest;
    const mReg = makeMockRes();
    let regNext = false;
    requireAdmin(reqReg, mReg.res, () => {
      regNext = true;
    });
    assert.equal(regNext, false);
    assert.equal(mReg.getStatus(), 403);

    const reqAdmin = {
      user: { id: admin.id, role: 'user' },
    } as AuthedRequest;
    const mAdmin = makeMockRes();
    let adminNext = false;
    requireAdmin(reqAdmin, mAdmin.res, () => {
      adminNext = true;
    });
    assert.equal(adminNext, true);
    assert.equal(mAdmin.getStatus(), 200);
  });

  it('auto-clears expired temporary bans and enforces active bans', () => {
    const u = createTestUser({ role: 'user' });
    setUserBanned(u.id, { isBanned: true, reason: 'Sinov', durationMinutes: 60 });
    let row = getUserById(u.id)!;
    assert.equal(isUserCurrentlyBanned(row), true);
    assert.equal(row.ban_reason, 'Sinov');

    // Expire manually
    db.prepare('UPDATE users SET banned_until = ? WHERE id = ?').run(Date.now() - 1000, u.id);
    row = getUserById(u.id)!;
    assert.equal(isUserCurrentlyBanned(row), false);
    assert.equal(getUserById(u.id)!.is_banned, 0);
  });

  it('supports ADMIN_TELEGRAM_IDS env allowlist parsing', () => {
    const prev = process.env.ADMIN_TELEGRAM_IDS;
    process.env.ADMIN_TELEGRAM_IDS = '123456, 789012';
    try {
      assert.equal(isTelegramIdInAdminAllowlist('123456'), true);
      assert.equal(isTelegramIdInAdminAllowlist('789012'), true);
      assert.equal(isTelegramIdInAdminAllowlist('999999'), false);
    } finally {
      if (prev === undefined) delete process.env.ADMIN_TELEGRAM_IDS;
      else process.env.ADMIN_TELEGRAM_IDS = prev;
    }
  });

  it('paginates/filters users, transactions, and builds real dashboard charts', () => {
    const marker = `adm_q_${Date.now().toString().slice(-5)}`;
    const u = createTestUser({ username: marker, hearts: 120, telegramId: `99${Date.now().toString().slice(-7)}` });
    db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(crypto.randomUUID(), u.id, 75, `${marker} bonus`, new Date().toISOString());

    const found = listAdminUsersPaginated({ search: marker, status: 'active', page: 1, limit: 10 });
    assert.equal(found.total, 1);
    assert.equal(found.items[0].username, marker);
    assert.equal(found.items[0].telegramId, null);
    assert.equal(found.items[0].telegramLinked, true);

    const foundSuper = listAdminUsersPaginated({
      search: marker,
      status: 'active',
      page: 1,
      limit: 10,
      includeTelegramPii: true,
    });
    assert.equal(foundSuper.total, 1);
    assert.equal(foundSuper.items[0].telegramId, u.telegram_id);

    const txIn = listAdminTransactionsPaginated({ search: marker, type: 'in', page: 1, limit: 10 });
    assert.equal(txIn.total, 1);
    assert.equal(txIn.items[0].amount, 75);

    const txOut = listAdminTransactionsPaginated({ search: marker, type: 'out', page: 1, limit: 10 });
    assert.equal(txOut.total, 0);

    const dash = getAdminDashboardData([], 2);
    assert.ok(dash.stats.totalUsers >= 1);
    assert.equal(dash.stats.onlineUsers, 2);
    assert.equal(dash.dailyChart.length, 7);
    assert.equal(dash.weeklyChart.length, 4);
  });
});
