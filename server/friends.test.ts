import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-friends-test-'));
process.env.MAFIA_DB_PATH = path.join(tempDir, 'test-friends.db');
process.env.TELEGRAM_BOT_TOKEN = '123456789:TEST_SECRET_BOT_TOKEN';

const dbMod = await import('./db');
const friendsMod = await import('./friends');
const battleMod = await import('./battle');
const botMod = await import('./telegramBot');
const pgSyncMod = await import('./pgSync');
const { default: Database } = await import('better-sqlite3');

const { db } = dbMod;
const {
  getFriendshipStatus,
  listFriendsForBattleNotification,
  listUserFriends,
  respondToFriendRequest,
  sendFriendRequest,
} = friendsMod;
const { BattleManager } = battleMod;
const {
  DEFAULT_NEWS_CHANNEL_URL,
  START_WELCOME_CAPTION,
  buildStartKeyboard,
  formatBattleStartedFriendMessage,
  resolveStartBannerPhotoPath,
} = botMod;

function seedUser(opts: {
  id: string;
  username: string;
  displayName?: string;
  telegramId?: string | null;
  isBanned?: number;
}) {
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       id, display_name, username, role, hearts, telegram_id, is_banned, created_at, updated_at
     ) VALUES (?, ?, ?, 'user', 500, ?, ?, ?, ?)`
  ).run(
    opts.id,
    opts.displayName ?? opts.username,
    opts.username,
    opts.telegramId === undefined ? null : opts.telegramId,
    opts.isBanned ?? 0,
    now,
    now
  );
}

after(() => {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('1. Friendship request guards, ownership checks, mutual friendship, and re-invite after reject', () => {
  seedUser({ id: 'f_u1', username: 'alpha_user', displayName: 'Alpha', telegramId: '100001' });
  seedUser({ id: 'f_u2', username: 'beta_user', displayName: 'Beta', telegramId: '100002' });
  seedUser({ id: 'f_u3', username: 'gamma_user', displayName: 'Gamma', telegramId: '100003' });

  // Self and bot checks
  const selfRes = sendFriendRequest('f_u1', 'f_u1');
  assert.equal(selfRes.ok, false);
  if (!selfRes.ok) assert.equal(selfRes.code, 'SELF');

  const botRes = sendFriendRequest('f_u1', 'bot-1');
  assert.equal(botRes.ok, false);

  // Send request f_u1 -> f_u2
  const req1 = sendFriendRequest('f_u1', 'f_u2');
  assert.equal(req1.ok, true);
  if (!req1.ok) return;

  assert.deepEqual(getFriendshipStatus('f_u1', 'f_u2'), {
    status: 'pending_outgoing',
    requestId: req1.payload.requestId,
  });
  assert.deepEqual(getFriendshipStatus('f_u2', 'f_u1'), {
    status: 'pending_incoming',
    requestId: req1.payload.requestId,
  });

  // Duplicate outgoing or reverse incoming blocked while pending
  const dupOut = sendFriendRequest('f_u1', 'f_u2');
  assert.equal(dupOut.ok, false);
  if (!dupOut.ok) assert.equal(dupOut.code, 'ALREADY_PENDING');

  const revIn = sendFriendRequest('f_u2', 'f_u1');
  assert.equal(revIn.ok, false);
  if (!revIn.ok) assert.equal(revIn.code, 'INCOMING_PENDING');

  // Sender and unrelated user cannot respond
  const senderAccept = respondToFriendRequest(req1.payload.requestId, 'f_u1', 'accept');
  assert.equal(senderAccept.ok, false);
  if (!senderAccept.ok) assert.equal(senderAccept.code, 'FORBIDDEN');

  const thirdAccept = respondToFriendRequest(req1.payload.requestId, 'f_u3', 'accept');
  assert.equal(thirdAccept.ok, false);
  if (!thirdAccept.ok) assert.equal(thirdAccept.code, 'FORBIDDEN');

  // Recipient rejects -> can later re-invite cleanly
  const rejectRes = respondToFriendRequest(req1.payload.requestId, 'f_u2', 'reject');
  assert.equal(rejectRes.ok, true);
  assert.deepEqual(getFriendshipStatus('f_u1', 'f_u2'), {
    status: 'none',
    requestId: null,
  });

  // Re-invite succeeds and recipient accepts
  const req2 = sendFriendRequest('f_u1', 'f_u2');
  assert.equal(req2.ok, true);
  if (!req2.ok) return;

  const acceptRes = respondToFriendRequest(req2.payload.requestId, 'f_u2', 'accept');
  assert.equal(acceptRes.ok, true);

  assert.deepEqual(getFriendshipStatus('f_u1', 'f_u2'), {
    status: 'friends',
    requestId: null,
  });
  assert.deepEqual(getFriendshipStatus('f_u2', 'f_u1'), {
    status: 'friends',
    requestId: null,
  });

  // Already-friends guard
  const dupFriend = sendFriendRequest('f_u2', 'f_u1');
  assert.equal(dupFriend.ok, false);
  if (!dupFriend.ok) assert.equal(dupFriend.code, 'ALREADY_FRIENDS');

  // listUserFriends returns clean data with zero Telegram PII
  const list1 = listUserFriends('f_u1');
  assert.equal(list1.friends.length, 1);
  assert.equal(list1.friends[0].userId, 'f_u2');
  assert.equal('telegramId' in list1.friends[0], false);
  assert.equal('telegram_id' in list1.friends[0], false);
});

test('2. Battle start friend notification fires once per battle and dedupes shared friends', () => {
  seedUser({ id: 'b_p1', username: 'don_zero', displayName: 'Don_<Zero>*', telegramId: '200001' });
  seedUser({ id: 'b_p2', username: 'shadow_9', displayName: '[Shadow] & Co', telegramId: '200002' });
  seedUser({ id: 'b_shared', username: 'shared_friend', telegramId: '200003' });
  seedUser({ id: 'b_p1_friend', username: 'p1_friend', telegramId: '200004' });
  seedUser({ id: 'b_no_tg', username: 'no_tg_friend', telegramId: null });
  seedUser({ id: 'b_banned', username: 'banned_friend', telegramId: '200005', isBanned: 0 });

  const pair = (a: string, b: string) => {
    const r = sendFriendRequest(a, b);
    assert.equal(r.ok, true);
    if (r.ok) {
      const acc = respondToFriendRequest(r.payload.requestId, b, 'accept');
      assert.equal(acc.ok, true);
    }
  };

  pair('b_p1', 'b_shared');
  pair('b_p2', 'b_shared');
  pair('b_p1', 'b_p1_friend');
  pair('b_p1', 'b_no_tg');
  pair('b_p1', 'b_banned');
  pair('b_p1', 'b_p2'); // fighters are friends too — should not self-notify for battle start
  db.prepare("UPDATE users SET is_banned = 1 WHERE id = 'b_banned'").run();

  const targets = listFriendsForBattleNotification('b_p1', 'b_p2');
  assert.deepEqual(
    targets.map((t) => t.recipientUserId).sort(),
    ['b_p1_friend', 'b_shared']
  );

  const startedEvents: Array<{ battleId: string; p1: string; p2: string }> = [];
  const onlineSet = new Set(['b_p1', 'b_p2']);
  const mgr = new BattleManager({
    isUserOnline: (id) => onlineSet.has(id),
    emitBattleEvent: () => {},
    syncUser: () => {},
    onBattleStarted: (info) => {
      startedEvents.push({
        battleId: info.battleId,
        p1: info.player1.displayName,
        p2: info.player2.displayName,
      });
    },
  });

  const inv = mgr.createBattleInvite({ challengerId: 'b_p1', targetUserId: 'b_p2', durationSec: 60 });
  assert.equal(inv.ok, true);
  if (!inv.ok) return;

  assert.equal(mgr.acceptBattleInvite(inv.battle.id, 'b_p2').ok, true);
  assert.equal(mgr.confirmBattleReady(inv.battle.id, 'b_p1').ok, true);
  assert.equal(mgr.confirmBattleReady(inv.battle.id, 'b_p2').ok, true);

  // Move countdown to past and run tick multiple times
  db.prepare('UPDATE battles SET countdown_ends_at = ? WHERE id = ?').run(Date.now() - 50, inv.battle.id);
  mgr.tick();
  mgr.tick();
  mgr.tick();

  assert.equal(startedEvents.length, 1);
  assert.equal(startedEvents[0].battleId, inv.battle.id);
  assert.equal(startedEvents[0].p1, 'Don_<Zero>*');
  assert.equal(startedEvents[0].p2, '[Shadow] & Co');

  mgr.stopLoop();
});

test('3. Battle friend message preserves special characters verbatim & /start keyboard + banner checks', () => {
  const msg = formatBattleStartedFriendMessage('Don_<Zero>*_1', '[Raqib] & "Boss"');
  assert.equal(
    msg,
    "⚔️ Do'stingiz Don_<Zero>*_1 battle ga chiqdi (raqibi — [Raqib] & \"Boss\")! Kiring va sovg'alar bilan qo'llab-quvvatlang."
  );

  assert.ok(START_WELCOME_CAPTION.includes('<b>QORA SHAHAR'));
  assert.ok(START_WELCOME_CAPTION.includes('<i>'));
  assert.ok(START_WELCOME_CAPTION.includes('<blockquote>'));
  assert.ok(START_WELCOME_CAPTION.length > 150 && START_WELCOME_CAPTION.length <= 1024);

  const bannerPath = resolveStartBannerPhotoPath();
  assert.ok(bannerPath, 'Expected fallback start banner photo to exist in repo');
  assert.equal(fs.existsSync(bannerPath), true);

  const kb = buildStartKeyboard('https://mafia-app.example.com');
  assert.equal(kb.inline_keyboard.length, 2, 'Yangiliklar tugmasi Oynash ostida alohida qatorda bo‘lishi kerak');
  assert.equal(kb.inline_keyboard[0].length, 1);
  assert.equal(kb.inline_keyboard[1].length, 1);

  const playBtn = kb.inline_keyboard[0][0];
  const newsBtn = kb.inline_keyboard[1][0];
  assert.equal(playBtn.text, "🎮 O'ynash");
  assert.equal('web_app' in playBtn, true);
  assert.equal(newsBtn.text, '📰 Yangiliklar');
  if ('url' in newsBtn) {
    assert.equal(newsBtn.url, DEFAULT_NEWS_CHANNEL_URL);
    assert.equal(newsBtn.url, 'https://t.me/MafiamizNews');
  } else {
    assert.fail('Expected Yangiliklar button to be a URL button');
  }
});

test('4. Friend request survives cold-container miss via PostgreSQL hydration & Telegram callback_data <= 64 bytes', async () => {
  const remote = new Database(':memory:');
  remote.exec('PRAGMA foreign_keys = OFF');
  const execSql = <T = Record<string, unknown>>(rawSql: string, values: unknown[] = []) => {
    const trimmed = rawSql.trim();
    const upper = trimmed.toUpperCase();
    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      remote.exec(upper);
      return { rows: [] as T[], rowCount: 0 };
    }
    if (upper.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')) {
      const cols = remote.prepare(`PRAGMA table_info("${String(values[0] || '')}")`).all() as Array<{ name: string }>;
      return { rows: cols.map((c) => ({ column_name: c.name })) as unknown as T[], rowCount: cols.length };
    }
    const alterMatch = /^ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN IF NOT EXISTS\s+"([^"]+)"\s+(.+)$/i.exec(trimmed);
    if (alterMatch) {
      const [, tbl, col, typeDef] = alterMatch;
      const cols = remote.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) {
        remote.exec(`ALTER TABLE "${tbl}" ADD COLUMN "${col}" ${typeDef}`);
      }
      return { rows: [] as T[], rowCount: 0 };
    }
    const sql = trimmed
      .replace(/::int\b/gi, '')
      .replace(/\bBIGINT\b/g, 'INTEGER')
      .replace(/\bDOUBLE PRECISION\b/g, 'REAL')
      .replace(/\bBYTEA\b/g, 'BLOB')
      .replace(/\bEXCLUDED\."([^"]+)"/g, 'excluded."$1"')
      .replace(/\$(\d+)/g, '?');
    if (upper.startsWith('CREATE TABLE')) {
      remote.exec(sql);
      return { rows: [] as T[], rowCount: 0 };
    }
    if (upper.startsWith('SELECT ')) {
      const rows = remote.prepare(sql).all(...values) as T[];
      return { rows, rowCount: rows.length };
    }
    const info = remote.prepare(sql).run(...values);
    return { rows: [] as T[], rowCount: info.changes };
  };
  const pool = {
    query: async <T = Record<string, unknown>>(t: string, v?: unknown[]) => execSql<T>(t, v),
    connect: async () => ({
      query: async <T = Record<string, unknown>>(t: string, v?: unknown[]) => execSql<T>(t, v),
      release() {},
    }),
    end: async () => {},
  };

  try {
    await pgSyncMod.initPostgresSync(db, process.env.MAFIA_DB_PATH!, {
      pgPoolOverride: pool,
      connectionStringOverride: 'postgresql://user:pw@ep-test.neon.tech/neondb?sslmode=require',
      pollIntervalMs: 60_000,
    });

    seedUser({ id: 'pg_fr_sender', username: 'sender_384775', displayName: 'zzz', telegramId: '300001' });
    seedUser({ id: 'pg_fr_recip', username: 'recip_main', displayName: 'Recip', telegramId: '300002' });

    const reqRes = sendFriendRequest('pg_fr_sender', 'pg_fr_recip');
    assert.equal(reqRes.ok, true);
    if (!reqRes.ok) return;

    const { requestId } = reqRes.payload;
    assert.ok(Buffer.byteLength(`fr_accept:${requestId}`, 'utf8') <= 64);
    assert.ok(Buffer.byteLength(`fr_reject:${requestId}`, 'utf8') <= 64);

    await pgSyncMod.flushPgChangesNow();

    // Simulate cold container miss (Telegram bot webhook hits a different instance without the local row)
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '1')").run();
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(requestId);
    db.prepare('DELETE FROM users WHERE id = ?').run('pg_fr_sender');
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '0')").run();
    db.exec('PRAGMA foreign_keys = ON');

    // Hydrate from PG before responding (same path as Telegram callback handler)
    assert.equal(await pgSyncMod.hydrateFriendRequestByIdFromPg(requestId), true);
    const acceptRes = respondToFriendRequest(requestId, 'pg_fr_recip', 'accept');
    assert.equal(acceptRes.ok, true);
    await pgSyncMod.flushPgChangesNow();

    // Verify cold hydrateUserFriendsFromPg restores accepted friendship on another instance
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '1')").run();
    db.prepare('DELETE FROM friendships WHERE user_a = ? OR user_b = ?').run('pg_fr_recip', 'pg_fr_recip');
    db.prepare('DELETE FROM friend_requests WHERE id = ?').run(requestId);
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '0')").run();
    db.exec('PRAGMA foreign_keys = ON');

    assert.equal(await pgSyncMod.hydrateUserFriendsFromPg('pg_fr_recip'), true);
    assert.deepEqual(getFriendshipStatus('pg_fr_recip', 'pg_fr_sender'), {
      status: 'friends',
      requestId: null,
    });
  } finally {
    await pgSyncMod.stopAndFlushPostgresSync();
    remote.close();
  }
});
