import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';
import Database from 'better-sqlite3';
import { WebSocket, WebSocketServer } from 'ws';

const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'qs-battle-sync-test-'));
const dbPath = path.join(tempDir, 'battle-sync.db');
process.env.MAFIA_DB_PATH = dbPath;
process.env.TELEGRAM_BOT_TOKEN = '999888777:TEST_BOT_TOKEN_SECRET_XYZ';
process.env.WS_AUTH_SECRET = 'test-ws-signing-secret-for-isolated-tests';

const dbMod = await import('./db');
const authMod = await import('./auth');
const pgSyncMod = await import('./pgSync');
const battleMod = await import('./battle');
const roomMgrMod = await import('./roomManager');

const { db, getUserById } = dbMod;
const {
  createUserSession,
  hashToken,
  issueWsAuthToken,
  resolveSessionUser,
  resolveSessionUserWithPgFallback,
  revokeSession,
  upsertTelegramProfileAtomic,
  verifyWsAuthToken,
  verifyWsAuthTokenWithPgFallback,
} = authMod;
const {
  flushPgChangesNow,
  hydrateActiveBattleForUserFromPg,
  hydrateBattleByIdFromPg,
  hydrateUserByTelegramIdFromPg,
  initPostgresSync,
  stopAndFlushPostgresSync,
} = pgSyncMod;
const { BattleManager, listGiftCatalog } = battleMod;
const { RoomManager } = roomMgrMod;

/**
 * Independent in-memory relational harness mimicking PostgreSQL queries used by pgSync.ts.
 */
function createInMemoryPgHarness(): {
  pool: Parameters<typeof initPostgresSync>[2] extends infer O
    ? O extends { pgPoolOverride?: infer P }
      ? P
      : never
    : never;
  close: () => void;
} {
  const remoteDb = new Database(':memory:');
  remoteDb.exec('PRAGMA foreign_keys = OFF');

  const execSql = <T = Record<string, unknown>>(rawSql: string, values: unknown[] = []) => {
    const trimmed = rawSql.trim();
    const upper = trimmed.toUpperCase();

    if (upper === 'BEGIN' || upper === 'COMMIT' || upper === 'ROLLBACK') {
      remoteDb.exec(upper);
      return { rows: [] as T[], rowCount: 0 };
    }
    if (upper.startsWith('SELECT 1::INT AS ALIVE, CURRENT_DATABASE()')) {
      return { rows: [{ alive: 1, db_name: 'postgres' }] as unknown as T[], rowCount: 1 };
    }
    if (upper.startsWith('SELECT TABLE_NAME FROM INFORMATION_SCHEMA.TABLES')) {
      const rows = remoteDb
        .prepare(`SELECT name AS table_name FROM sqlite_master WHERE type='table' AND name NOT LIKE 'sqlite_%'`)
        .all() as unknown as T[];
      return { rows, rowCount: rows.length };
    }
    if (upper.startsWith('SELECT COLUMN_NAME FROM INFORMATION_SCHEMA.COLUMNS')) {
      const tbl = String(values[0] || '');
      const cols = remoteDb.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{ name: string }>;
      return {
        rows: cols.map((c) => ({ column_name: c.name })) as unknown as T[],
        rowCount: cols.length,
      };
    }
    const alterMatch = /^ALTER TABLE\s+"([^"]+)"\s+ADD COLUMN IF NOT EXISTS\s+"([^"]+)"\s+(.+)$/i.exec(trimmed);
    if (alterMatch) {
      const [, tbl, col, typeDef] = alterMatch;
      const cols = remoteDb.prepare(`PRAGMA table_info("${tbl}")`).all() as Array<{ name: string }>;
      if (!cols.some((c) => c.name === col)) {
        remoteDb.exec(`ALTER TABLE "${tbl}" ADD COLUMN "${col}" ${typeDef}`);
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
      remoteDb.exec(sql);
      return { rows: [] as T[], rowCount: 0 };
    }
    if (upper.startsWith('SELECT ')) {
      const rows = remoteDb.prepare(sql).all(...values) as T[];
      return { rows, rowCount: rows.length };
    }
    const info = remoteDb.prepare(sql).run(...values);
    return { rows: [] as T[], rowCount: info.changes };
  };

  const client = {
    async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
      return execSql<T>(text, values);
    },
    release() {},
  };

  return {
    pool: {
      async query<T = Record<string, unknown>>(text: string, values?: unknown[]) {
        return execSql<T>(text, values);
      },
      async connect() {
        return client;
      },
      async end() {},
    },
    close() {
      if (remoteDb.open) remoteDb.close();
    },
  };
}

interface WsMsg {
  type: string;
  battleId?: string;
  seq?: number;
  ts?: number;
  serverNow?: number;
  snapshot?: {
    id: string;
    status: string;
    seq: number;
    player1: { userId: string; score: number };
    player2: { userId: string; score: number } | null;
    winnerId: string | null;
    isDraw: boolean;
    myRole: string;
    recentGifts: Array<{ id: string; giftName: string; senderId: string }>;
  };
  gifts?: Array<{ id: string; heartCost: number; pointsAwarded: number }>;
  [key: string]: unknown;
}

function waitForEvent(
  messages: WsMsg[],
  predicate: (m: WsMsg) => boolean,
  timeoutMs = 3000
): Promise<WsMsg> {
  return new Promise((resolve, reject) => {
    const start = Date.now();
    const timer = setInterval(() => {
      const found = messages.find(predicate);
      if (found) {
        clearInterval(timer);
        resolve(found);
      } else if (Date.now() - start > timeoutMs) {
        clearInterval(timer);
        reject(new Error(`Timed out waiting for WS event. Received: ${JSON.stringify(messages.map((m) => m.type))}`));
      }
    }, 20);
  });
}

function connectWsClient(url: string, headers: Record<string, string> = {}) {
  const messages: WsMsg[] = [];
  const ws = new WebSocket(url, { headers });
  ws.on('message', (data) => {
    try {
      messages.push(JSON.parse(data.toString()) as WsMsg);
    } catch {
      // ignore
    }
  });
  return {
    ws,
    messages,
    waitOpen: () =>
      new Promise<void>((resolve, reject) => {
        ws.once('open', () => resolve());
        ws.once('error', reject);
      }),
    waitClose: () =>
      new Promise<{ code: number; reason: string }>((resolve) => {
        ws.once('close', (code, reason) => resolve({ code, reason: reason.toString() }));
      }),
  };
}

const pgHarness = createInMemoryPgHarness();

after(async () => {
  await stopAndFlushPostgresSync();
  pgHarness.close();
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

test('1. WebSocket auth modes (cookie, bearer, wsToken), rejection, heartbeat, Battle live sync, idempotency, multi-room isolation, and PG cold hydration', async () => {
  const initRes = await initPostgresSync(db, dbPath, {
    pgPoolOverride: pgHarness.pool,
    connectionStringOverride: 'postgresql://user:pw@ep-test.neon.tech/neondb?sslmode=require',
    pollIntervalMs: 60_000,
  });
  assert.equal(initRes.enabled, true);

  // Seed 4 Telegram players via atomic upsert
  const tgP1 = upsertTelegramProfileAtomic(
    { id: 700001, first_name: 'Aziz', username: 'aziz_p1' },
    { markLogin: true }
  ).user;
  const tgP2 = upsertTelegramProfileAtomic(
    { id: 700002, first_name: 'Bek', username: 'bek_p2' },
    { markLogin: true }
  ).user;
  const tgSupporter = upsertTelegramProfileAtomic(
    { id: 700003, first_name: 'Supporter', username: 'sup_p3' },
    { markLogin: true }
  ).user;
  const tgOther = upsertTelegramProfileAtomic(
    { id: 700004, first_name: 'Other', username: 'oth_p4' },
    { markLogin: true }
  ).user;

  // Give realistic progress & balances (hearts, EXP, level, VIP)
  const vipUntil = new Date(Date.now() + 7 * 86_400_000).toISOString();
  db.prepare(
    `UPDATE users SET hearts = 1200, exp = 480, level = 8, vip_tier = 'gold', vip_expires_at = ?, wins = 11, losses = 3, games_played = 14 WHERE id = ?`
  ).run(vipUntil, tgP1.id);
  db.prepare('UPDATE users SET hearts = 900, exp = 210, level = 4 WHERE id = ?').run(tgP2.id);
  db.prepare('UPDATE users SET hearts = 2500 WHERE id = ?').run(tgSupporter.id);
  db.prepare('UPDATE users SET hearts = 500 WHERE id = ?').run(tgOther.id);

  const tok1 = createUserSession(tgP1.id);
  const tok2 = createUserSession(tgP2.id);
  const tokSup = createUserSession(tgSupporter.id);
  const tokOther = createUserSession(tgOther.id);
  const wsTok1 = issueWsAuthToken(tgP1.id, tok1);

  await flushPgChangesNow();

  // Start isolated HTTP + WS server matching production auth/heartbeat logic
  const roomManager = new RoomManager();
  const battleManager = new BattleManager({
    isUserOnline: (userId) => roomManager.isUserConnected(userId),
    emitBattleEvent: (battleId, ev) => roomManager.emitBattleEvent(battleId, ev),
    syncUser: (userId) => roomManager.syncUserProfile(userId),
    onMutation: () => {
      void flushPgChangesNow().catch(() => {});
    },
  });
  roomManager.setBattleLifecycleHooks(
    (userId) => battleManager.onUserConnected(userId),
    (userId) => battleManager.onUserDisconnected(userId)
  );

  const server = http.createServer((_req, res) => {
    res.writeHead(200);
    res.end('ok');
  });
  const wss = new WebSocketServer({ noServer: true });
  server.on('upgrade', (req, socket, head) => {
    const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
    if (url.pathname === '/ws') {
      wss.handleUpgrade(req, socket, head, (ws) => wss.emit('connection', ws, req));
    }
  });
  wss.on('connection', (ws, req) => {
    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const qTok = url.searchParams.get('token');
    let user = qTok ? resolveSessionUser(qTok) ?? verifyWsAuthToken(qTok) : null;
    if (!user && req.headers.cookie) {
      const m = /qs_session=([^;]+)/.exec(req.headers.cookie);
      if (m?.[1]) user = resolveSessionUser(decodeURIComponent(m[1]));
    }
    if (!user) {
      ws.close(4001, 'Avtorizatsiya talab qilinadi');
      return;
    }
    const uid = user.id;
    roomManager.registerClient(ws, uid);
    ws.on('message', async (raw) => {
      const msg = JSON.parse(raw.toString()) as { type?: string; battleId?: string | null; ts?: number };
      if (msg.type === 'ping') {
        ws.send(JSON.stringify({ type: 'pong', ts: msg.ts ?? Date.now(), serverNow: Date.now() }));
      } else if (msg.type === 'battle:subscribe') {
        const bid = typeof msg.battleId === 'string' ? msg.battleId : null;
        roomManager.subscribeToBattle(ws, bid);
        if (bid) {
          const snap = battleManager.buildSnapshot(bid, uid);
          if (snap) {
            ws.send(JSON.stringify({ type: 'battle:snapshot', battleId: bid, seq: snap.seq, snapshot: snap }));
          }
        }
      }
    });
    ws.on('close', () => roomManager.unregisterClient(ws));
  });

  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const addr = server.address();
  assert.ok(addr && typeof addr === 'object');
  const wsBase = `ws://127.0.0.1:${addr.port}/ws`;

  try {
    // 1a. Reject missing & forged wsToken
    const badClient = connectWsClient(`${wsBase}?token=invalid.token.here.sig`);
    const badClose = await badClient.waitClose();
    assert.equal(badClose.code, 4001);

    // 1b. Connect P1 with scoped wsToken (NO cookie!), P2 with cookie, Supporter with bearer query token
    const c1 = connectWsClient(`${wsBase}?token=${encodeURIComponent(wsTok1)}`);
    const c2 = connectWsClient(wsBase, { Cookie: `qs_session=${encodeURIComponent(tok2)}` });
    const cSup = connectWsClient(`${wsBase}?token=${encodeURIComponent(tokSup)}`);
    const cOther = connectWsClient(`${wsBase}?token=${encodeURIComponent(tokOther)}`);
    await Promise.all([c1.waitOpen(), c2.waitOpen(), cSup.waitOpen(), cOther.waitOpen()]);

    // 1c. Verify bidirectional ping/pong heartbeat
    const pingTs = Date.now();
    c1.ws.send(JSON.stringify({ type: 'ping', ts: pingTs }));
    const pong = await waitForEvent(c1.messages, (m) => m.type === 'pong' && m.ts === pingTs);
    assert.equal(typeof pong.serverNow, 'number');

    // 2. Create Battle A (P1 vs P2) and Battle B (Other vs open slot) for multi-room isolation
    const invA = battleManager.createBattleInvite({ challengerId: tgP1.id, targetUserId: tgP2.id, durationSec: 60 });
    assert.equal(invA.ok, true);
    if (!invA.ok) return;
    const battleA = invA.battle.id;

    const invB = battleManager.createBattleInvite({ challengerId: tgOther.id, durationSec: 60 });
    assert.equal(invB.ok, true);
    if (!invB.ok) return;
    const battleB = invB.battle.id;

    c1.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId: battleA }));
    c2.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId: battleA }));
    cSup.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId: battleA }));
    cOther.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId: battleB }));

    const snapA1 = await waitForEvent(c1.messages, (m) => m.type === 'battle:snapshot' && m.battleId === battleA);
    assert.equal(snapA1.snapshot?.myRole, 'player1');

    // 2a. Transition WAITING -> READY -> COUNTDOWN -> ACTIVE and verify monotonic seq
    assert.equal(battleManager.acceptBattleInvite(battleA, tgP2.id).ok, true);
    assert.equal(battleManager.confirmBattleReady(battleA, tgP1.id).ok, true);
    assert.equal(battleManager.confirmBattleReady(battleA, tgP2.id).ok, true);
    const cdEv = await waitForEvent(c2.messages, (m) => m.type === 'battle:state' && m.snapshot?.status === 'COUNTDOWN');
    assert.ok((cdEv.seq ?? 0) > 0);

    db.prepare('UPDATE battles SET countdown_ends_at = ? WHERE id = ?').run(Date.now() - 10, battleA);
    battleManager.tick();
    const activeEv1 = await waitForEvent(c1.messages, (m) => m.type === 'battle:state' && m.snapshot?.status === 'ACTIVE');
    const activeEv2 = await waitForEvent(c2.messages, (m) => m.type === 'battle:state' && m.snapshot?.status === 'ACTIVE');
    assert.ok((activeEv1.seq ?? 0) > (cdEv.seq ?? 0), 'COUNTDOWN -> ACTIVE must advance monotonic seq');
    assert.equal(activeEv1.snapshot?.myRole, 'player1');
    assert.equal(activeEv2.snapshot?.myRole, 'player2');

    // 3. Pick a simple positive boost gift from catalog
    const catalog = listGiftCatalog(false, false);
    const boostGift = catalog.find((g) => g.effectType === 'points') ?? catalog[0];
    assert.ok(boostGift, 'Gift catalog must contain at least one gift');

    // Participant cannot gift themselves
    const selfGift = battleManager.sendBattleGift({
      battleId: battleA,
      senderId: tgP1.id,
      receiverId: tgP1.id,
      giftId: boostGift.id,
      idempotencyKey: `self-${crypto.randomUUID()}`,
    });
    assert.equal(selfGift.ok, false);

    // Send gift from Supporter to Player 1 twice with SAME idempotencyKey
    const supBalBefore = getUserById(tgSupporter.id)!.hearts;
    const idemKey = `idem-${crypto.randomUUID()}`;
    const g1 = battleManager.sendBattleGift({
      battleId: battleA,
      senderId: tgSupporter.id,
      receiverId: tgP1.id,
      giftId: boostGift.id,
      idempotencyKey: idemKey,
    });
    assert.equal(g1.ok, true);
    if (!g1.ok) return;
    assert.equal(g1.duplicate, false);

    const g1Dup = battleManager.sendBattleGift({
      battleId: battleA,
      senderId: tgSupporter.id,
      receiverId: tgP1.id,
      giftId: boostGift.id,
      idempotencyKey: idemKey,
    });
    assert.equal(g1Dup.ok, true);
    if (!g1Dup.ok) return;
    assert.equal(g1Dup.duplicate, true);
    assert.equal(getUserById(tgSupporter.id)!.hearts, supBalBefore - boostGift.heartPrice, 'Duplicate gift must never double-debit');

    const batchEv1 = await waitForEvent(c1.messages, (m) => m.type === 'battle:gifts-batch' && m.battleId === battleA);
    const batchEv2 = await waitForEvent(c2.messages, (m) => m.type === 'battle:gifts-batch' && m.battleId === battleA);
    assert.equal(batchEv1.gifts?.length, 1);
    assert.ok((batchEv1.seq ?? 0) > (activeEv1.seq ?? 0));
    assert.ok((batchEv2.snapshot?.player1.score ?? 0) > 0);

    // Confirm multi-room isolation: Battle B subscriber never received Battle A events
    assert.equal(
      cOther.messages.some((m) => m.battleId === battleA),
      false,
      'Battle A events must NEVER leak to Battle B subscribers'
    );

    // 4. Simulate Player 2 disconnect -> missed gift arrives -> Player 2 reconnects and resyncs via battle:snapshot
    const c2Closed = c2.waitClose();
    c2.ws.close();
    await c2Closed;
    await new Promise((r) => setTimeout(r, 80));

    const g2 = battleManager.sendBattleGift({
      battleId: battleA,
      senderId: tgSupporter.id,
      receiverId: tgP2.id,
      giftId: boostGift.id,
      idempotencyKey: `missed-${crypto.randomUUID()}`,
    });
    assert.equal(g2.ok, true);
    await new Promise((r) => setTimeout(r, 180));

    const c2Re = connectWsClient(`${wsBase}?token=${encodeURIComponent(issueWsAuthToken(tgP2.id, tok2))}`);
    await c2Re.waitOpen();
    c2Re.ws.send(JSON.stringify({ type: 'battle:subscribe', battleId: battleA }));
    const reSnap = await waitForEvent(c2Re.messages, (m) => m.type === 'battle:snapshot' && m.battleId === battleA);
    assert.ok((reSnap.snapshot?.player2?.score ?? 0) > 0, 'Reconnected player must receive missed gift score');
    assert.equal(reSnap.snapshot?.recentGifts.length, 2);

    await flushPgChangesNow();

    // 5. Simulate COLD CONTAINER MISS: delete user/session/battle rows from LOCAL SQLite ONLY (triggers paused!)
    db.exec('PRAGMA foreign_keys = OFF');
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '1')").run();
    db.prepare('DELETE FROM battle_gifts WHERE battle_id = ?').run(battleA);
    db.prepare('DELETE FROM battles WHERE id = ?').run(battleA);
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(hashToken(tok1));
    db.prepare('DELETE FROM users WHERE id = ?').run(tgP1.id);
    db.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '0')").run();
    db.exec('PRAGMA foreign_keys = ON');

    assert.equal(getUserById(tgP1.id), undefined, 'Precondition: user removed from local cache');
    assert.equal(resolveSessionUser(tok1), null, 'Precondition: session removed from local cache');
    assert.equal(verifyWsAuthToken(wsTok1), null, 'Precondition: local wsToken check misses');

    // 5a. Cold WS token fallback MUST verify signature FIRST and hydrate both user + session from PG
    const forgedWs = await verifyWsAuthTokenWithPgFallback(`${tgP1.id}.${Date.now() + 60_000}.deadbeefdeadbeef.fakesig`);
    assert.equal(forgedWs, null, 'Forged wsToken must fail without authenticating');

    const hydratedWsUser = await verifyWsAuthTokenWithPgFallback(wsTok1);
    assert.ok(hydratedWsUser, 'Valid wsToken must hydrate user+session from PG on cold container');
    assert.equal(hydratedWsUser.id, tgP1.id);
    assert.equal(hydratedWsUser.hearts, 1200);
    assert.equal(hydratedWsUser.exp, 480);
    assert.ok(hydratedWsUser.level >= 2, 'Level must be preserved and computed from EXP');
    assert.equal(hydratedWsUser.vipTier, 'gold');

    // 5b. Cold session fallback preserves user data
    const hydratedSessUser = await resolveSessionUserWithPgFallback(tok1);
    assert.equal(hydratedSessUser?.hearts, 1200);

    // 5c. Cold active battle hydration restores Battle A + both gifts + scores
    const battleHydrated = await hydrateActiveBattleForUserFromPg(tgP1.id);
    assert.equal(battleHydrated, true);
    const activeAfterCold = battleManager.getActiveBattleForUser(tgP1.id);
    assert.equal(activeAfterCold?.id, battleA);
    assert.ok((activeAfterCold?.player1.score ?? 0) > 0);
    assert.ok((activeAfterCold?.player2?.score ?? 0) > 0);

    // Also test direct hydrateBattleByIdFromPg and hydrateUserByTelegramIdFromPg
    assert.equal(await hydrateBattleByIdFromPg(battleA), true);
    assert.equal(await hydrateUserByTelegramIdFromPg('700001'), true);
    const reAuth = upsertTelegramProfileAtomic({ id: 700001, first_name: 'Aziz' }, { markLogin: true });
    assert.equal(reAuth.isNewAccount, false, 'Must reuse existing account, never create duplicate');
    assert.equal(reAuth.user.id, tgP1.id);
    assert.equal(reAuth.user.hearts, 1200);

    // 6. Finalize battle + winner bonus idempotency
    db.prepare('UPDATE battles SET ends_at = ? WHERE id = ?').run(Date.now() - 10, battleA);
    battleManager.tick();
    battleManager.tick(); // calling twice must never award double winner bonus
    const finEv = await waitForEvent(c1.messages, (m) => m.type === 'battle:finished' && m.battleId === battleA);
    assert.equal(finEv.snapshot?.status, 'FINISHED');
    const rewardRows = db
      .prepare('SELECT * FROM battle_rewards WHERE battle_id = ?')
      .all(battleA);
    assert.ok(rewardRows.length <= 1, 'Winner bonus must be awarded at most once');

    // 7. Revoking session immediately invalidates wsToken
    revokeSession(tok1);
    assert.equal(verifyWsAuthToken(wsTok1), null);
  } finally {
    for (const client of wss.clients) {
      try {
        client.terminate();
      } catch {
        // ignore
      }
    }
    await new Promise<void>((resolve) => wss.close(() => resolve()));
    battleManager.stopLoop();
    await new Promise<void>((resolve) => server.close(() => resolve()));
  }
});
