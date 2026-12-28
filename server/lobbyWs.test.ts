import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { WebSocket } from 'ws';

const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-lobby-ws-test-'));
process.env.MAFIA_DB_PATH = path.join(tmpDir, 'test.db');

const { hashPassword } = await import('./auth');
const { db } = await import('./db');
const { RoomManager } = await import('./roomManager');
import type { RoomStateSnapshot, UserProfile } from '../src/game/types';

interface FakeSocket {
  readyState: number;
  OPEN: number;
  messages: Array<{ type: string; room?: RoomStateSnapshot; rooms?: unknown[] }>;
  throwOnSend: boolean;
  send: (raw: string) => void;
}

function makeFakeSocket(throwOnSend = false): FakeSocket {
  const sock: FakeSocket = {
    readyState: 1,
    OPEN: 1,
    messages: [],
    throwOnSend,
    send(raw: string) {
      if (this.throwOnSend) {
        throw new Error('EPIPE simulated broken socket');
      }
      this.messages.push(JSON.parse(raw));
    },
  };
  return sock;
}

function latestRoomState(sock: FakeSocket, roomId: string): RoomStateSnapshot | undefined {
  for (let i = sock.messages.length - 1; i >= 0; i -= 1) {
    const m = sock.messages[i];
    if (m.type === 'room:state' && m.room?.id === roomId) {
      return m.room;
    }
  }
  return undefined;
}

function createTempUser(label: string, hearts = 500): UserProfile {
  const id = `lobbytest-${label}-${crypto.randomUUID().slice(0, 8)}`;
  const username = `${label}_${crypto.randomInt(1000, 9999)}`;
  const createdAt = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
      id, display_name, username, email, avatar_id, avatar_url, password_hash, role, hearts, free_games_left, rating, created_at
    ) VALUES (?, ?, ?, NULL, 'gentleman', NULL, ?, 'user', ?, 0, 1000, ?)`
  ).run(id, username, username, hashPassword('Pass12345!'), hearts, createdAt);

  return {
    id,
    displayName: username,
    username,
    email: null,
    avatarId: 'gentleman',
    avatarUrl: null,
    role: 'user',
    hearts,
    freeGamesLeft: 0,
    rating: 1000,
    gamesPlayed: 0,
    wins: 0,
    losses: 0,
    telegramId: null,
    telegramUsername: null,
    referralCode: `ref_${id.slice(-6)}`,
    equippedTableTheme: 'classic-emerald',
    mutedUntil: null,
    createdAt,
    exp: 0,
    level: 1,
    levelTitle: 'Yangi O‘yinchi',
    nextLevel: 2,
    nextLevelExp: 20,
    expIntoLevel: 0,
    expNeededForNext: 20,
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

test('6 players join: exact count, zero duplicates, live ready broadcast, broken socket isolated', () => {
  const rm = new RoomManager();
  const users = Array.from({ length: 6 }, (_, i) => createTempUser(`p${i + 1}`));
  const sockets = users.map(() => makeFakeSocket());

  users.forEach((u, i) => rm.registerClient(sockets[i] as unknown as WebSocket, u.id));

  const created = rm.createRoom(users[0], {
    name: 'Test Lobby',
    maxPlayers: 8,
    isPrivate: false,
  });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const roomId = created.room.id;

  // Joining again must NOT duplicate host
  const dupHost = rm.joinRoom(users[0], roomId);
  assert.equal(dupHost.ok, true);
  if (dupHost.ok) {
    assert.equal(dupHost.room.players.length, 1);
  }

  for (let i = 1; i < users.length; i += 1) {
    const joined = rm.joinRoom(users[i], roomId);
    assert.equal(joined.ok, true);
    rm.subscribeToRoom(sockets[i] as unknown as WebSocket, roomId);
  }

  // Re-join user 3 twice -> still exactly 6 unique players & seats
  const reJoin = rm.joinRoom(users[2], roomId);
  assert.equal(reJoin.ok, true);
  const snap = rm.getRoomSnapshot(roomId, users[0].id);
  assert.ok(snap);
  assert.equal(snap.players.length, 6);
  assert.equal(new Set(snap.players.map((p) => p.userId)).size, 6);
  assert.equal(new Set(snap.players.map((p) => p.seatIndex)).size, 6);

  // Every socket receives exact 6-player state
  for (const s of sockets) {
    const st = latestRoomState(s, roomId);
    assert.ok(st);
    assert.equal(st.players.length, 6);
  }

  // Simulate socket[1] throwing EPIPE during broadcast — sockets[2..5] must STILL update!
  sockets[1].throwOnSend = true;
  const readyRes = rm.toggleReady(users[0].id, roomId);
  assert.equal(readyRes.ok, true);

  for (let i = 0; i < sockets.length; i += 1) {
    if (i === 1) continue;
    const st = latestRoomState(sockets[i], roomId);
    assert.ok(st, `socket ${i} missing room:state`);
    assert.equal(st.players.find((p) => p.userId === users[0].id)?.isReady, true);
  }

  // Outsider socket subscribing to unjoined room must NOT steal updates
  const outsider = createTempUser('outsider');
  const outsiderSock = makeFakeSocket();
  rm.registerClient(outsiderSock as unknown as WebSocket, outsider.id);
  rm.subscribeToRoom(outsiderSock as unknown as WebSocket, roomId);
  const outsiderGotRoom = outsiderSock.messages.some(
    (m) => m.type === 'room:state' && m.room?.id === roomId
  );
  assert.equal(outsiderGotRoom, false);
});

test('disconnect keeps player in Lobby, reconnect resyncs seat/ready/countdown, server starts once', () => {
  const rm = new RoomManager();
  const users = Array.from({ length: 6 }, (_, i) => createTempUser(`rc${i + 1}`));
  const sockets = users.map(() => makeFakeSocket());

  users.forEach((u, i) => rm.registerClient(sockets[i] as unknown as WebSocket, u.id));
  const created = rm.createRoom(users[0], { name: 'Reconnect Table', maxPlayers: 8, isPrivate: false });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const roomId = created.room.id;

  for (let i = 1; i < users.length; i += 1) {
    assert.equal(rm.joinRoom(users[i], roomId).ok, true);
  }

  // Player 2 toggles ready & disconnects abruptly
  assert.equal(rm.toggleReady(users[1].id, roomId).ok, true);
  rm.unregisterClient(sockets[1] as unknown as WebSocket);

  // Player 2 must NOT be kicked from Lobby; others see isConnected = false and count still 6
  const afterDrop = rm.getRoomSnapshot(roomId, users[0].id);
  assert.ok(afterDrop);
  assert.equal(afterDrop.players.length, 6);
  const p2AfterDrop = afterDrop.players.find((p) => p.userId === users[1].id);
  assert.ok(p2AfterDrop);
  assert.equal(p2AfterDrop.isConnected, false);
  assert.equal(p2AfterDrop.isReady, true);

  // 4 out of 6 vote start (> half) -> server-driven 10s countdown begins while player 2 is offline
  for (let i = 0; i < 4; i += 1) {
    const uid = i === 1 ? users[4].id : users[i].id;
    assert.equal(rm.toggleStartVote(uid, roomId).ok, true);
  }
  const duringCountdown = rm.getRoomSnapshot(roomId, users[0].id);
  assert.ok(duringCountdown);
  assert.equal(duringCountdown.phase, 'countdown');
  assert.ok(duringCountdown.countdownEndsAt && duringCountdown.countdownEndsAt > Date.now());

  // Player 2 reconnects with a brand-new WebSocket and subscribes -> immediately resynced
  const p2NewSock = makeFakeSocket();
  rm.registerClient(p2NewSock as unknown as WebSocket, users[1].id);
  rm.subscribeToRoom(p2NewSock as unknown as WebSocket, roomId);
  const p2Resynced = latestRoomState(p2NewSock, roomId);
  assert.ok(p2Resynced);
  assert.equal(p2Resynced.phase, 'countdown');
  assert.equal(p2Resynced.players.length, 6);
  assert.equal(p2Resynced.players.find((p) => p.userId === users[1].id)?.isConnected, true);
  assert.equal(p2Resynced.players.find((p) => p.userId === users[1].id)?.isReady, true);
  assert.ok(p2Resynced.countdownEndsAt);

  // Force countdown expiry and call tick() twice -> match must start EXACTLY ONCE
  const internalRooms = (rm as unknown as { rooms: Map<string, { countdownEndsAt: number | null; matchId: string | null }> }).rooms;
  const internalRoom = internalRooms.get(roomId)!;
  internalRoom.countdownEndsAt = Date.now() - 1000;

  const tickFn = (rm as unknown as { tick: () => void }).tick.bind(rm);
  tickFn();
  const firstMatchId = internalRoom.matchId;
  assert.ok(firstMatchId);

  // Second tick and late start-vote attempt must NOT restart or overwrite matchId
  tickFn();
  const lateVote = rm.toggleStartVote(users[5].id, roomId);
  assert.equal(lateVote.ok, false);
  assert.equal(internalRoom.matchId, firstMatchId);

  const startedSnap = rm.getRoomSnapshot(roomId, users[0].id);
  assert.ok(startedSnap);
  assert.equal(startedSnap.phase, 'night');
  assert.equal(startedSnap.players.length, 6);
});

test('countdown completes and starts match even if a seated player stays disconnected', () => {
  const rm = new RoomManager();
  const users = Array.from({ length: 6 }, (_, i) => createTempUser(`dc${i + 1}`));
  const sockets = users.map(() => makeFakeSocket());

  users.forEach((u, i) => rm.registerClient(sockets[i] as unknown as WebSocket, u.id));
  const created = rm.createRoom(users[0], { name: 'Offline Start Table', maxPlayers: 6, isPrivate: false });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const roomId = created.room.id;

  for (let i = 1; i < users.length; i += 1) {
    assert.equal(rm.joinRoom(users[i], roomId).ok, true);
  }

  for (let i = 0; i < 4; i += 1) {
    assert.equal(rm.toggleStartVote(users[i].id, roomId).ok, true);
  }

  // Player 5 disconnects right before countdown ends
  rm.unregisterClient(sockets[4] as unknown as WebSocket);
  const internalRooms = (rm as unknown as { rooms: Map<string, { countdownEndsAt: number | null; phase: string }> }).rooms;
  const internalRoom = internalRooms.get(roomId)!;
  assert.equal(internalRoom.phase, 'countdown');
  internalRoom.countdownEndsAt = Date.now() - 500;

  (rm as unknown as { tick: () => void }).tick.call(rm);
  assert.equal(internalRoom.phase, 'night');

  // Connected players automatically transition via broadcast
  const hostState = latestRoomState(sockets[0], roomId);
  assert.ok(hostState);
  assert.equal(hostState.phase, 'night');
  assert.ok(hostState.myRole);
});

test('dedupeRoomPlayers collapses duplicate entries safely', () => {
  const rm = new RoomManager();
  const host = createTempUser('dedupe_host');
  const created = rm.createRoom(host, { name: 'Dedupe Check', maxPlayers: 6, isPrivate: false });
  assert.equal(created.ok, true);
  if (!created.ok) return;
  const roomId = created.room.id;

  const internalRooms = (rm as unknown as { rooms: Map<string, { players: Array<Record<string, unknown>> }> }).rooms;
  const internalRoom = internalRooms.get(roomId)!;
  // Inject a duplicate player row as could happen from a corrupted snapshot
  internalRoom.players.push({ ...internalRoom.players[0], seatIndex: 3 });
  assert.equal(internalRoom.players.length, 2);

  const snap = rm.getRoomSnapshot(roomId, host.id);
  assert.ok(snap);
  assert.equal(snap.players.length, 1);
  assert.equal(snap.players[0].userId, host.id);
});

test.after(() => {
  try {
    db.close();
  } catch {
    // Ignore close errors
  }
  fs.rmSync(tmpDir, { recursive: true, force: true });
});
