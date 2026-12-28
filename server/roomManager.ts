import crypto from 'node:crypto';
import type { WebSocket } from 'ws';
import {
  areAllNightActionsCompleted,
  assignRoles,
  assignRolesWithActiveBoost,
  calculateMatchRewards,
  checkWinCondition,
  evaluateStartVotes,
  resolveConfirmationVote,
  resolveDayVoting,
  resolveNightPhase,
  validateNightAction,
  type EnginePlayer,
} from '../src/game/engine';
import { getRoleName, hasNightAction, isMafiaRole } from '../src/game/roles';
import type {
  AdminGameItem,
  AvatarId,
  BonusReceivedPayload,
  ChatMessage,
  GameEventLogItem,
  GamePhase,
  NightPrivateFeedback,
  PublicPlayer,
  RoleId,
  RoomInviteInfo,
  RoomStateSnapshot,
  RoomSummary,
  UserProfile,
  WinnerTeam,
} from '../src/game/types';
import {
  createNotification,
  deleteRoomSnapshot,
  expireUserVipIfNeededSync,
  getLevelConfigsFromDb,
  getPlatformNumericConfig,
  getUserById,
  getUserItemCount,
  getUserProtectionCount,
  getVipFeatureFlagsFromDb,
  loadRoomSnapshots,
  recordCompletedMatch,
  resolveCosmeticSummaryForUser,
  saveRoomSnapshot,
} from './db';
import {
  escrowRoomEntryFee,
  getHeartEconomySettings,
  refundAllRoomEscrows,
  refundRoomPlayerEscrow,
  settleRoomEscrowsForMatchStart,
} from './economyVip';
import { resolveLevelFromExp } from '../src/game/economy';
import type { LevelUpPayload } from '../src/game/types';
import {
  buildShortInviteLink,
  consumeActiveRoleItemForMatch,
  consumeDocumentsItemOnCheck,
  consumeProtectionItemForMatch,
  generateRoomInviteToken,
  markProtectionUsedResult,
} from './shopAndReferrals';
import {
  clampVoiceLevel,
  evaluateVoicePermission,
  validateVoiceSignalRelay,
} from './voiceRules';

const NIGHT_FAST_FINISH_MS = 5_000;
const MORNING_DURATION_MS = 8_000;
const DISCUSSION_DURATION_MS = 60_000;
const DISCUSSION_FAST_FINISH_MS = 5_000;
const VOTING_DURATION_MS = 45_000;
const VOTING_REVOTE_DURATION_MS = 30_000;
const CONFIRM_DURATION_MS = 20_000;
const START_COUNTDOWN_MS = 10_000;
const VETERAN_INITIAL_ALERTS = 3;

const BOT_PROFILES: Array<{ username: string; avatarId: AvatarId }> = [
  { username: 'Alisher', avatarId: 'elder' },
  { username: 'Zarina', avatarId: 'patroness' },
  { username: 'Temur', avatarId: 'investigator' },
  { username: 'Dilnoza', avatarId: 'lady' },
  { username: 'Javohir', avatarId: 'healer' },
  { username: 'Farrux', avatarId: 'gentleman' },
  { username: 'Madina', avatarId: 'detective' },
  { username: 'Sardor', avatarId: 'stranger' },
  { username: 'Kamola', avatarId: 'lady' },
  { username: 'Bekzod', avatarId: 'gentleman' },
  { username: 'Nodira', avatarId: 'patroness' },
  { username: 'Rustam', avatarId: 'elder' },
  { username: 'Nilufar', avatarId: 'healer' },
  { username: 'Otabek', avatarId: 'investigator' },
];

function secureRandomFloat(): number {
  return crypto.randomInt(0, 0x1_0000_0000) / 0x1_0000_0000;
}

interface SeatedPlayer {
  userId: string;
  displayName: string;
  username: string;
  avatarId: AvatarId;
  avatarUrl: string | null;
  seatIndex: number;
  isReady: boolean;
  hasVotedStart: boolean;
  isConnected: boolean;
  isBot: boolean;
  role: RoleId | null;
  isAlive: boolean;
  hasForfeited?: boolean;
  hasProtectionActive?: boolean;
  eliminationReason: 'killed' | 'exiled' | 'forfeit' | null;
  entryFeePaid: number;
  lastHealTargetId: string | null;
  lastBlockTargetId: string | null;
  lastGuardTargetId?: string | null;
  veteranAlertsLeft?: number;
  lastWords: string | null;
  lastChatAt: number;
  lastChatText: string;
  lastSpokeAt?: number;
}

interface RoomRuntime {
  id: string;
  attemptId?: string;
  code: string;
  inviteToken?: string | null;
  allowSpectators?: boolean;
  roomType: 'random' | 'private';
  name: string;
  hostId: string;
  maxPlayers: number;
  minPlayers: number;
  isPrivate: boolean;
  isPermanent: boolean;
  createdAt: string;
  phase: GamePhase;
  round: number;
  matchId: string | null;
  matchStartedAt: string | null;
  phaseEndsAt: number | null;
  countdownEndsAt: number | null;
  nightFastFinishTriggered?: boolean;
  nightResolvedRound?: number;
  discussionReadyIds?: string[];
  discussionFastFinishTriggered?: boolean;
  votingRevote?: boolean;
  votingCandidates?: string[];
  activeProtections?: Record<string, boolean>;
  usedProtectionUsers?: string[];
  players: SeatedPlayer[];
  spectators: Map<string, { userId: string; username: string; avatarId: AvatarId }>;
  nightActions: Record<string, string>;
  nightSecondaryActions?: Record<string, string>;
  dayVotes: Record<string, string>;
  confirmVotes: Record<string, 'yes' | 'no'>;
  confirmCandidateId: string | null;
  morningReport: RoomStateSnapshot['morningReport'];
  privateFeedbackByUser: Record<string, NightPrivateFeedback>;
  komissarCleanIdsByUser?: Record<string, string[]>;
  winnerTeam: WinnerTeam | null;
  matchSummary: RoomStateSnapshot['matchSummary'];
  messages: ChatMessage[];
  eventLog: GameEventLogItem[];
}

interface VoicePeerRuntime {
  micOn: boolean;
  speaking: boolean;
  level: number;
  updatedAt: number;
}

export class RoomManager {
  private rooms = new Map<string, RoomRuntime>();
  private clients = new Map<
    WebSocket,
    { userId: string; roomId: string | null; battleId: string | null }
  >();
  private voiceParticipants = new Map<string, Map<string, VoicePeerRuntime>>();
  private timer: NodeJS.Timeout | null = null;
  private battleConnectHook: ((userId: string) => void) | null = null;
  private battleDisconnectHook: ((userId: string) => void) | null = null;

  constructor() {
    this.hydrateFromDb();

    if (!this.rooms.has('qora-qasr-1')) {
      const starterId = 'qora-qasr-1';
      this.rooms.set(starterId, {
        id: starterId,
        attemptId: crypto.randomUUID(),
        code: '',
        inviteToken: generateRoomInviteToken(),
        allowSpectators: true,
        roomType: 'random',
        name: 'Mafiya 531 — Asosiy Zal',
        hostId: '',
        maxPlayers: 10,
        minPlayers: 6,
        isPrivate: false,
        isPermanent: true,
        createdAt: new Date().toISOString(),
        phase: 'lobby',
        round: 0,
        matchId: null,
        matchStartedAt: null,
        phaseEndsAt: null,
        countdownEndsAt: null,
        nightFastFinishTriggered: false,
        nightResolvedRound: 0,
        activeProtections: {},
        usedProtectionUsers: [],
        players: [],
        spectators: new Map(),
        nightActions: {},
        dayVotes: {},
        confirmVotes: {},
        confirmCandidateId: null,
        morningReport: null,
        privateFeedbackByUser: {},
        komissarCleanIdsByUser: {},
        winnerTeam: null,
        matchSummary: null,
        messages: [
          {
            id: crypto.randomUUID(),
            roomId: starterId,
            channel: 'system',
            userId: null,
            username: 'Shahar Kengashi',
            avatarId: null,
            text: 'Xush kelibsiz! O‘yin boshlanishi uchun kamida 6 nafar o‘yinchi jamlanishi kerak.',
            timestamp: new Date().toISOString(),
          },
        ],
        eventLog: [],
      });
    }
  }

  private hydrateFromDb(): void {
    try {
      const rows = loadRoomSnapshots();
      const now = Date.now();
      for (const row of rows) {
        const parsed = JSON.parse(row.dataJson) as Omit<RoomRuntime, 'spectators'> & {
          spectators?: Array<[string, { userId: string; username: string; avatarId: AvatarId }]>;
        };
        if (!parsed || !parsed.id) continue;
        // Skip empty non-permanent rooms on cold restart
        if (!parsed.isPermanent && (!parsed.players || parsed.players.length === 0)) {
          deleteRoomSnapshot(parsed.id);
          continue;
        }
        const room: RoomRuntime = {
          ...parsed,
          roomType:
            parsed.roomType === 'private' || parsed.isPrivate
              ? 'private'
              : 'random',
          spectators: new Map(parsed.spectators || []),
          eventLog: Array.isArray(parsed.eventLog) ? parsed.eventLog : [],
          players: (parsed.players || []).map((p) => ({
            ...p,
            displayName: p.displayName || p.username,
            avatarUrl: p.avatarUrl ?? null,
            isConnected: p.isBot ? true : false,
          })),
        };

        // Preserve fast-finish / round idempotency / invite / protection / attempt flags safely across restarts
        room.attemptId =
          typeof parsed.attemptId === 'string' && parsed.attemptId.trim()
            ? parsed.attemptId
            : crypto.randomUUID();
        room.inviteToken = parsed.inviteToken !== undefined ? parsed.inviteToken : generateRoomInviteToken();
        room.allowSpectators = parsed.allowSpectators !== false;
        room.activeProtections =
          parsed.activeProtections && typeof parsed.activeProtections === 'object'
            ? parsed.activeProtections
            : {};
        room.usedProtectionUsers = Array.isArray(parsed.usedProtectionUsers)
          ? parsed.usedProtectionUsers
          : [];
        room.nightFastFinishTriggered = Boolean(parsed.nightFastFinishTriggered);
        room.nightResolvedRound = Number(parsed.nightResolvedRound || 0);

        // Ensure timers don't instantly expire mid-boot before users reconnect
        if (room.phaseEndsAt && room.phaseEndsAt < now + 5000) {
          room.phaseEndsAt = now + (room.phase === 'night' && room.nightFastFinishTriggered ? 5000 : 10_000);
        }
        if (room.countdownEndsAt && room.countdownEndsAt < now + 3000) {
          room.countdownEndsAt = now + 5_000;
        }
        this.rooms.set(room.id, room);
      }
    } catch {
      // Ignore corrupt snapshots gracefully
    }
  }

  private persistRoom(room: RoomRuntime): void {
    try {
      const serializable = {
        ...room,
        spectators: Array.from(room.spectators.entries()),
      };
      saveRoomSnapshot(room.id, JSON.stringify(serializable));
    } catch {
      // Non-fatal persistence safeguard
    }
  }

  startLoop(): void {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 500);
  }

  stopLoop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  getOnlineUserIds(): string[] {
    const ids = new Set<string>();
    for (const [ws, client] of this.clients.entries()) {
      if (ws.readyState === ws.OPEN) {
        ids.add(client.userId);
      }
    }
    return Array.from(ids);
  }

  getOnlineUsersCount(): number {
    return this.getOnlineUserIds().length;
  }

  setBattleLifecycleHooks(
    onConnect: (userId: string) => void,
    onDisconnect: (userId: string) => void
  ): void {
    this.battleConnectHook = onConnect;
    this.battleDisconnectHook = onDisconnect;
  }

  isUserConnected(userId: string): boolean {
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId && ws.readyState === ws.OPEN) {
        return true;
      }
    }
    return false;
  }

  private safeSend(ws: WebSocket, payload: string): boolean {
    if (ws.readyState !== ws.OPEN) return false;
    try {
      ws.send(payload);
      return true;
    } catch {
      // Isolate broken sockets so one dropped client never interrupts broadcasts.
      return false;
    }
  }

  private dedupeRoomPlayers(room: RoomRuntime): void {
    const seen = new Set<string>();
    const deduped: SeatedPlayer[] = [];
    for (const p of room.players) {
      if (seen.has(p.userId)) continue;
      seen.add(p.userId);
      deduped.push(p);
    }
    if (deduped.length !== room.players.length) {
      room.players = deduped;
    }
  }

  syncUserProfile(userId: string): void {
    const syncPayload = JSON.stringify({ type: 'profile:sync', userId });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId) {
        this.safeSend(ws, syncPayload);
      }
    }
  }

  emitLevelUp(levelUp: LevelUpPayload): void {
    const payload = JSON.stringify({ type: 'level:up', levelUp });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === levelUp.userId) {
        this.safeSend(ws, payload);
      }
    }
  }

  private ensureAttemptId(room: RoomRuntime): string {
    if (!room.attemptId) {
      room.attemptId = crypto.randomUUID();
    }
    return room.attemptId;
  }

  subscribeToBattle(ws: WebSocket, battleId: string | null): string | null {
    const info = this.clients.get(ws);
    if (!info) return null;
    info.battleId = battleId;
    return info.userId;
  }

  broadcastSystemEvent(payload: Record<string, unknown>): void {
    const raw = JSON.stringify(payload);
    for (const [ws] of this.clients.entries()) {
      this.safeSend(ws, raw);
    }
  }

  emitBattleEvent(
    battleId: string | null,
    payload: {
      type: string;
      battleId?: string;
      snapshot?: {
        player1?: { userId: string };
        player2?: { userId: string } | null;
        myRole?: 'player1' | 'player2' | 'spectator';
      };
      [key: string]: unknown;
    }
  ): void {
    if (!battleId) {
      const raw = JSON.stringify(payload);
      for (const [ws] of this.clients.entries()) {
        this.safeSend(ws, raw);
      }
      return;
    }

    for (const [ws, client] of this.clients.entries()) {
      if (client.battleId !== battleId || ws.readyState !== ws.OPEN) continue;
      if (payload.snapshot) {
        const p1Id = payload.snapshot.player1?.userId;
        const p2Id = payload.snapshot.player2?.userId ?? null;
        const role: 'player1' | 'player2' | 'spectator' =
          client.userId === p1Id
            ? 'player1'
            : p2Id && client.userId === p2Id
              ? 'player2'
              : 'spectator';
        this.safeSend(
          ws,
          JSON.stringify({
            ...payload,
            snapshot: { ...payload.snapshot, myRole: role },
          })
        );
      } else {
        this.safeSend(ws, JSON.stringify(payload));
      }
    }
  }

  notifyUserBonusReceived(userId: string, bonus: BonusReceivedPayload): void {
    const syncPayload = JSON.stringify({ type: 'profile:sync', userId });
    const bonusPayload = JSON.stringify({ type: 'bonus:received', bonus });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId) {
        this.safeSend(ws, syncPayload);
        this.safeSend(ws, bonusPayload);
      }
    }
  }

  registerClient(ws: WebSocket, userId: string): void {
    const activeRoom = this.findUserActiveRoom(userId);
    this.clients.set(ws, { userId, roomId: activeRoom?.id ?? null, battleId: null });
    this.battleConnectHook?.(userId);
    if (activeRoom) {
      const seat = activeRoom.players.find((p) => p.userId === userId);
      if (seat) {
        seat.isConnected = true;
      }
      this.sendRoomStateToSocket(ws, activeRoom, userId);
      this.broadcastRoomState(activeRoom.id);
    }
    this.sendRoomsListToSocket(ws);
  }

  syncPlayerIdentity(userId: string, username: string, displayName: string): void {
    let anyChanged = false;
    for (const room of this.rooms.values()) {
      let roomDirty = false;
      const seat = room.players.find((p) => p.userId === userId);
      if (seat && (seat.username !== username || seat.displayName !== displayName)) {
        seat.username = username;
        seat.displayName = displayName;
        roomDirty = true;
      }
      const spec = room.spectators.get(userId);
      if (spec && spec.username !== username) {
        spec.username = username;
        roomDirty = true;
      }
      if (roomDirty) {
        anyChanged = true;
        this.persistRoom(room);
        this.broadcastRoomState(room.id);
      }
    }
    if (anyChanged) {
      this.broadcastRoomsList();
    }
  }

  unregisterClient(ws: WebSocket): void {
    const info = this.clients.get(ws);
    this.clients.delete(ws);
    if (!info) return;

    const stillConnected = this.isUserConnected(info.userId);
    if (!stillConnected) {
      this.battleDisconnectHook?.(info.userId);
    }

    if (!info.roomId) return;

    const room = this.rooms.get(info.roomId);
    if (!room) return;

    if (!stillConnected) {
      this.removeUserFromVoice(info.roomId, info.userId, 'Aloqa uzildi');
      const player = room.players.find((p) => p.userId === info.userId);
      if (player) {
        player.isConnected = false;
        this.persistRoom(room);
        this.broadcastRoomState(room.id);
      }
    }
  }

  subscribeToRoom(ws: WebSocket, roomId: string | null): void {
    const info = this.clients.get(ws);
    if (!info) return;
    if (!roomId) {
      info.roomId = null;
      return;
    }
    const room = this.rooms.get(roomId);
    if (!room) {
      info.roomId = null;
      return;
    }
    const isParticipant =
      room.players.some((p) => p.userId === info.userId && !p.hasForfeited) ||
      room.spectators.has(info.userId);
    if (!isParticipant) {
      return;
    }
    info.roomId = roomId;
    this.sendRoomStateToSocket(ws, room, info.userId);
  }

  listRooms(includePrivate = false): RoomSummary[] {
    return Array.from(this.rooms.values())
      .filter((r) => includePrivate || !r.isPrivate)
      .map((r) => {
        const host = r.players.find((p) => p.userId === r.hostId);
        const roomType: 'random' | 'private' = r.roomType ?? (r.isPrivate ? 'private' : 'random');
        return {
          id: r.id,
          code: includePrivate && roomType === 'private' ? r.code : null,
          roomType,
          name: r.name,
          hostUsername: host?.username ?? 'bo‘sh',
          playerCount: r.players.length,
          maxPlayers: r.maxPlayers,
          spectatorCount: r.spectators.size,
          isPrivate: r.isPrivate,
          mode: 'classic',
          phase: r.phase,
          round: r.round,
          entryFee: getHeartEconomySettings().entryFeeHearts,
          createdAt: r.createdAt,
        };
      });
  }

  listActiveGamesForAdmin(): AdminGameItem[] {
    return Array.from(this.rooms.values())
      .filter((r) => r.phase !== 'lobby' && r.phase !== 'countdown' && r.phase !== 'ended')
      .map((r) => {
        const roomType: 'random' | 'private' = r.roomType ?? (r.isPrivate ? 'private' : 'random');
        const alive = r.players.filter((p) => p.isAlive).length;
        return {
          gameId: r.matchId || r.id,
          roomId: r.id,
          roomName: r.name,
          roomType,
          code: roomType === 'private' ? r.code : null,
          playerCount: r.players.length,
          maxPlayers: r.maxPlayers,
          spectatorCount: r.spectators.size,
          phase: r.phase,
          round: r.round,
          startedAt: r.matchStartedAt,
          phaseEndsAt: r.phaseEndsAt,
          nightFastFinishing: r.phase === 'night' && Boolean(r.nightFastFinishTriggered),
          status:
            r.phase === 'night' && r.nightFastFinishTriggered
              ? 'Tong yaqin (5s)'
              : `${alive} tirik`,
        };
      });
  }

  findUserActiveRoom(userId: string): RoomRuntime | null {
    for (const room of this.rooms.values()) {
      if (
        room.players.some((p) => p.userId === userId && !p.hasForfeited) ||
        room.spectators.has(userId)
      ) {
        return room;
      }
    }
    return null;
  }

  getRoomSnapshot(roomId: string, viewerId: string): RoomStateSnapshot | null {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return this.buildSnapshot(room, viewerId);
  }

  quickJoin(
    user: UserProfile
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const existing = this.findUserActiveRoom(user.id);
    if (existing && existing.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
      return this.joinRoom(user, existing.id);
    }

    const candidates = Array.from(this.rooms.values())
      .filter(
        (r) =>
          !r.isPrivate &&
          (r.phase === 'lobby' || r.phase === 'countdown') &&
          r.players.length < r.maxPlayers
      )
      .sort((a, b) => b.players.length - a.players.length);

    if (candidates.length > 0) {
      return this.joinRoom(user, candidates[0].id);
    }

    const tableNum = 532 + this.rooms.size;
    return this.createRoom(user, {
      name: `Mafiya ${tableNum}`,
      maxPlayers: 10,
      isPrivate: false,
      roomType: 'random',
    });
  }

  joinByCode(
    user: UserProfile,
    rawCode: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      return { ok: false, error: 'Stol kodini kiriting.' };
    }
    const target = Array.from(this.rooms.values()).find(
      (r) => r.roomType === 'private' && r.code && r.code.toUpperCase() === code
    );
    if (!target) {
      return { ok: false, error: 'Bunday kodli shaxsiy stol topilmadi.' };
    }
    if (target.phase !== 'lobby' && target.phase !== 'countdown' && target.phase !== 'ended') {
      if (!target.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
        return this.spectateRoom(user, target.id);
      }
    }
    return this.joinRoom(user, target.id);
  }

  spectateRoom(
    user: UserProfile,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, error: 'Xona topilmadi.' };
    }
    if (room.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
      return this.joinRoom(user, roomId);
    }
    if (room.allowSpectators === false) {
      return { ok: false, error: 'Bu xonada tomoshabin rejimi o‘chirilgan.' };
    }
    room.spectators.set(user.id, {
      userId: user.id,
      username: user.username,
      avatarId: user.avatarId,
    });
    this.updateUserSocketRoom(user.id, roomId);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, user.id) };
  }

  private buildRoomInviteInfo(
    room: RoomRuntime,
    viewerId: string,
    baseUrl: string,
    botUsername?: string | null
  ): RoomInviteInfo {
    const isSeated = room.players.some((p) => p.userId === viewerId && !p.hasForfeited);
    const isHost = room.hostId === viewerId;
    const roomType: 'random' | 'private' = room.roomType ?? (room.isPrivate ? 'private' : 'random');
    const isActiveGame =
      room.phase !== 'lobby' && room.phase !== 'countdown' && room.phase !== 'ended';
    const token = isSeated ? room.inviteToken ?? null : null;
    const invitePath = token ? `/room-invite/${encodeURIComponent(token)}` : null;
    const inviteUrl = token ? buildShortInviteLink('room', token, baseUrl, botUsername) : null;
    return {
      roomId: room.id,
      roomName: room.name,
      roomType,
      code: roomType === 'private' && isSeated && room.code ? room.code : null,
      inviteToken: token,
      invitePath,
      inviteUrl,
      allowSpectators: room.allowSpectators !== false,
      isActiveGame,
      canManage: isHost,
    };
  }

  getRoomInviteInfo(
    userId: string,
    roomId: string,
    baseUrl: string,
    botUsername?: string | null
  ): { ok: true; invite: RoomInviteInfo } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    const isSeated = room.players.some((p) => p.userId === userId && !p.hasForfeited);
    if (!isSeated) {
      return { ok: false, error: 'Taklif havolasini olish uchun xonada bo‘lishingiz kerak.' };
    }
    if (room.inviteToken === undefined) {
      room.inviteToken = generateRoomInviteToken();
      this.persistRoom(room);
    }
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }

  regenerateRoomInvite(
    userId: string,
    roomId: string,
    baseUrl: string,
    botUsername?: string | null
  ): { ok: true; invite: RoomInviteInfo } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.hostId !== userId) {
      return { ok: false, error: 'Faqat xona egasi taklif havolasini yangilashi mumkin.' };
    }
    room.inviteToken = generateRoomInviteToken();
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }

  revokeRoomInvite(
    userId: string,
    roomId: string
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.hostId !== userId) {
      return { ok: false, error: 'Faqat xona egasi taklif havolasini bekor qilishi mumkin.' };
    }
    room.inviteToken = null;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true };
  }

  setRoomAllowSpectators(
    userId: string,
    roomId: string,
    allow: boolean,
    baseUrl: string,
    botUsername?: string | null
  ): { ok: true; invite: RoomInviteInfo } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.hostId !== userId) {
      return { ok: false, error: 'Faqat xona egasi tomoshabin sozlamasini o‘zgartira oladi.' };
    }
    room.allowSpectators = allow;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }

  joinByInviteToken(
    user: UserProfile,
    rawToken: string
  ): { ok: true; room: RoomStateSnapshot; joinedAs: 'player' | 'spectator' } | { ok: false; error: string } {
    const token = rawToken.trim();
    if (!token || token.length < 8) {
      return { ok: false, error: 'Taklif havolasi noto‘g‘ri.' };
    }
    const target = Array.from(this.rooms.values()).find(
      (r) => r.inviteToken && r.inviteToken === token
    );
    if (!target) {
      return { ok: false, error: 'Taklif havolasi eskirgan yoki bekor qilingan.' };
    }

    const alreadySeated = target.players.some((p) => p.userId === user.id && !p.hasForfeited);
    if (alreadySeated) {
      const res = this.joinRoom(user, target.id);
      if (!res.ok) return res;
      return { ok: true, room: res.room, joinedAs: 'player' };
    }

    const isActiveGame =
      target.phase !== 'lobby' && target.phase !== 'countdown' && target.phase !== 'ended';
    if (isActiveGame) {
      // NEVER add invitee as a living player mid-match — spectator only if allowed
      if (target.allowSpectators === false) {
        return {
          ok: false,
          error: 'Bu xonada o‘yin allaqachon boshlangan va tomoshabin rejimi o‘chirilgan.',
        };
      }
      const specRes = this.spectateRoom(user, target.id);
      if (!specRes.ok) return specRes;
      return { ok: true, room: specRes.room, joinedAs: 'spectator' };
    }

    if (target.players.length >= target.maxPlayers) {
      return { ok: false, error: 'Xona to‘lgan — bo‘sh o‘rin qolmagan.' };
    }

    const joinRes = this.joinRoom(user, target.id);
    if (!joinRes.ok) return joinRes;
    return { ok: true, room: joinRes.room, joinedAs: 'player' };
  }

  activateProtection(
    userId: string,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot; remaining: number } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    const isActiveGame =
      room.phase === 'night' ||
      room.phase === 'morning' ||
      room.phase === 'discussion' ||
      room.phase === 'voting' ||
      room.phase === 'confirm';
    if (!isActiveGame || !room.matchId) {
      return { ok: false, error: 'Himoya faqat faol o‘yin davomida ishlatilishi mumkin.' };
    }
    const player = room.players.find((p) => p.userId === userId && !p.hasForfeited);
    if (!player) {
      return { ok: false, error: 'Faqat o‘yindagi ishtirokchilar Himoyadan foydalana oladi.' };
    }
    if (!player.isAlive) {
      return { ok: false, error: 'O‘yindan chiqqan o‘yinchi Himoya ishlata olmaydi.' };
    }
    if (room.activeProtections?.[userId] || player.hasProtectionActive) {
      return { ok: false, error: 'Himoya allaqachon faollashtirilgan.' };
    }
    if (room.usedProtectionUsers?.includes(userId)) {
      return { ok: false, error: 'Bir o‘yinda Himoya faqat bir marta ishlatilishi mumkin.' };
    }

    const consumed = consumeProtectionItemForMatch({
      userId,
      matchId: room.matchId,
      roomId: room.id,
      round: room.round,
    });
    if (!consumed.ok) return consumed;

    player.hasProtectionActive = true;
    room.activeProtections = { ...(room.activeProtections ?? {}), [userId]: true };
    room.usedProtectionUsers = Array.from(new Set([...(room.usedProtectionUsers ?? []), userId]));
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId), remaining: consumed.remaining };
  }

  createRoom(
    user: UserProfile,
    params: {
      name: string;
      maxPlayers: number;
      isPrivate?: boolean;
      roomType?: 'random' | 'private';
    }
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const cleanName = params.name.trim();
    if (cleanName.length < 3 || cleanName.length > 36) {
      return { ok: false, error: 'Xona nomi 3–36 ta belgi bo‘lishi kerak.' };
    }
    const maxPlayers = Math.min(15, Math.max(6, Math.floor(params.maxPlayers || 10)));
    const roomType: 'random' | 'private' =
      params.roomType ?? (params.isPrivate !== false ? 'private' : 'random');
    const isPrivate = roomType === 'private' ? Boolean(params.isPrivate ?? true) : false;

    const existing = this.findUserActiveRoom(user.id);
    if (existing) {
      if (
        existing.phase !== 'lobby' &&
        existing.phase !== 'ended' &&
        existing.players.some((p) => p.userId === user.id && !p.hasForfeited)
      ) {
        return { ok: false, error: 'Sizda faol o‘yin davom etmoqda. Avval undan chiqing.' };
      }
      this.leaveRoom(user.id, existing.id, false);
    }

    const roomId = crypto.randomUUID().slice(0, 8);
    const attemptId = crypto.randomUUID();
    const escrowRes = escrowRoomEntryFee({ roomId, attemptId, userId: user.id });
    if (!escrowRes.ok) {
      return { ok: false, error: escrowRes.error };
    }

    let code = '';
    if (roomType === 'private') {
      code = String(crypto.randomInt(1000, 9999));
      while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
        code = String(crypto.randomInt(1000, 9999));
      }
    }

    const room: RoomRuntime = {
      id: roomId,
      attemptId,
      code,
      inviteToken: generateRoomInviteToken(),
      allowSpectators: true,
      roomType,
      name: cleanName,
      hostId: user.id,
      maxPlayers,
      minPlayers: 6,
      isPrivate,
      isPermanent: false,
      createdAt: new Date().toISOString(),
      phase: 'lobby',
      round: 0,
      matchId: null,
      matchStartedAt: null,
      phaseEndsAt: null,
      countdownEndsAt: null,
      activeProtections: {},
      usedProtectionUsers: [],
      players: [
        {
          userId: user.id,
          displayName: user.displayName,
          username: user.username,
          avatarId: user.avatarId,
          avatarUrl: user.avatarUrl,
          seatIndex: 0,
          isReady: false,
          hasVotedStart: false,
          isConnected: true,
          isBot: false,
          role: null,
          isAlive: true,
          hasForfeited: false,
          eliminationReason: null,
          entryFeePaid: escrowRes.amountCharged,
          lastHealTargetId: null,
          lastBlockTargetId: null,
          lastWords: null,
          lastChatAt: 0,
          lastChatText: '',
          lastSpokeAt: 0,
        },
      ],
      spectators: new Map(),
      nightActions: {},
      dayVotes: {},
      confirmVotes: {},
      confirmCandidateId: null,
      morningReport: null,
      privateFeedbackByUser: {},
      komissarCleanIdsByUser: {},
      winnerTeam: null,
      matchSummary: null,
      messages: [
        {
          id: crypto.randomUUID(),
          roomId,
          channel: 'system',
          userId: null,
          username: 'Shahar Kengashi',
          avatarId: null,
          text:
            roomType === 'private'
              ? `${user.username} shaxsiy stol ochdi (${maxPlayers} o‘rin).`
              : `${user.username} yangi stol ochdi (${maxPlayers} o‘rin).`,
          timestamp: new Date().toISOString(),
        },
      ],
      eventLog: [],
    };

    this.rooms.set(roomId, room);
    this.persistRoom(room);
    this.updateUserSocketRoom(user.id, roomId);
    this.syncUserProfile(user.id);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, user.id) };
  }

  joinRoom(
    user: UserProfile,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, error: 'Xona topilmadi.' };
    }

    const alreadySeated = room.players.find((p) => p.userId === user.id && !p.hasForfeited);
    if (alreadySeated) {
      alreadySeated.isConnected = true;
      alreadySeated.avatarId = user.avatarId;
      alreadySeated.avatarUrl = user.avatarUrl;
      alreadySeated.displayName = user.displayName;
      this.updateUserSocketRoom(user.id, roomId);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true, room: this.buildSnapshot(room, user.id) };
    }

    const otherRoom = this.findUserActiveRoom(user.id);
    if (otherRoom && otherRoom.id !== roomId) {
      if (
        otherRoom.phase !== 'lobby' &&
        otherRoom.phase !== 'ended' &&
        otherRoom.players.some((p) => p.userId === user.id && !p.hasForfeited)
      ) {
        return {
          ok: false,
          error: 'Sizda boshqa xonada faol o‘yin bor. Qayta ulanishingiz mumkin.',
        };
      }
      this.leaveRoom(user.id, otherRoom.id, false);
    }

    if (room.phase !== 'lobby' && room.phase !== 'countdown') {
      if (room.phase === 'ended') {
        this.resetRoomToLobby(room);
      } else {
        return { ok: false, error: 'Bu xonada o‘yin allaqachon boshlangan.' };
      }
    }

    if (room.players.length >= room.maxPlayers) {
      return { ok: false, error: 'Xona to‘lgan.' };
    }

    const attemptId = this.ensureAttemptId(room);
    const escrowRes = escrowRoomEntryFee({ roomId: room.id, attemptId, userId: user.id });
    if (!escrowRes.ok) {
      return { ok: false, error: escrowRes.error };
    }

    room.spectators.delete(user.id);
    const usedSeats = new Set(room.players.map((p) => p.seatIndex));
    let seatIndex = 0;
    while (usedSeats.has(seatIndex)) seatIndex++;

    room.players.push({
      userId: user.id,
      displayName: user.displayName,
      username: user.username,
      avatarId: user.avatarId,
      avatarUrl: user.avatarUrl,
      seatIndex,
      isReady: false,
      hasVotedStart: false,
      isConnected: true,
      isBot: false,
      role: null,
      isAlive: true,
      hasForfeited: false,
      eliminationReason: null,
      entryFeePaid: escrowRes.amountCharged,
      lastHealTargetId: null,
      lastBlockTargetId: null,
      lastWords: null,
      lastChatAt: 0,
      lastChatText: '',
      lastSpokeAt: 0,
    });

    if (!room.hostId || !room.players.some((p) => p.userId === room.hostId && !p.isBot)) {
      room.hostId = user.id;
    }

    room.messages.push({
      id: crypto.randomUUID(),
      roomId,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: `${user.username} stolga o‘tirdi.`,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);

    this.recheckStartCountdown(room);
    this.persistRoom(room);
    this.updateUserSocketRoom(user.id, roomId);
    this.syncUserProfile(user.id);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, user.id) };
  }

  leaveRoom(
    userId: string,
    roomId: string,
    forfeit = false
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };

    if (room.spectators.has(userId)) {
      this.removeUserFromVoice(roomId, userId, 'Tomoshabin chiqdi');
      room.spectators.delete(userId);
      this.updateUserSocketRoom(userId, null);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true };
    }

    const idx = room.players.findIndex((p) => p.userId === userId);
    if (idx === -1) return { ok: true };

    const player = room.players[idx];
    if (room.phase !== 'lobby' && room.phase !== 'countdown' && room.phase !== 'ended') {
      if (player.isAlive) {
        if (forfeit) {
          player.isAlive = false;
          player.hasForfeited = true;
          player.eliminationReason = 'forfeit';
          player.isConnected = false;
          this.pushEventLog(room, `${player.username} o‘yinni tark etdi (jarima qo‘llandi).`);
          room.messages.push({
            id: crypto.randomUUID(),
            roomId,
            channel: 'system',
            userId: null,
            username: 'Shahar Kengashi',
            avatarId: null,
            text: `${player.username} o‘yinni muddatidan oldin tark etdi.`,
            timestamp: new Date().toISOString(),
          });
          this.trimMessages(room);
          this.removeUserFromVoice(roomId, userId, 'O‘yinni tark etdingiz');
          this.updateUserSocketRoom(userId, null);
          if (!this.checkAndFinishMatch(room)) {
            if (room.phase === 'night') {
              this.checkAndTriggerNightFastFinish(room);
            }
            this.persistRoom(room);
            this.broadcastRoomState(roomId);
          }
          return { ok: true };
        }

        player.isConnected = false;
        this.updateUserSocketRoom(userId, null);
        this.persistRoom(room);
        this.broadcastRoomState(roomId);
        return { ok: true };
      }

      // Already eliminated player leaving room view keeps match outcome intact
      this.removeUserFromVoice(roomId, userId, 'Xonadan chiqildi');
      player.isConnected = false;
      this.updateUserSocketRoom(userId, null);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true };
    }

    this.removeUserFromVoice(roomId, userId, 'Xonadan chiqildi');
    if ((room.phase === 'lobby' || room.phase === 'countdown') && !player.isBot) {
      const refunded = refundRoomPlayerEscrow(
        roomId,
        this.ensureAttemptId(room),
        userId,
        'O‘yin boshlanmasdan xonadan chiqildi (qaytim)'
      );
      if (refunded > 0) {
        this.syncUserProfile(userId);
      }
    }
    room.players.splice(idx, 1);
    this.updateUserSocketRoom(userId, null);

    if (room.players.every((p) => p.isBot)) {
      room.players = [];
      room.hostId = '';
    } else if (room.hostId === userId) {
      const nextHuman = room.players.find((p) => !p.isBot);
      room.hostId = nextHuman?.userId ?? '';
    }

    if (room.players.length === 0 && !room.isPermanent) {
      this.rooms.delete(roomId);
      deleteRoomSnapshot(roomId);
      this.broadcastRoomsList();
      return { ok: true };
    }

    room.messages.push({
      id: crypto.randomUUID(),
      roomId,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: `${player.username} xonani tark etdi.`,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);

    this.recheckStartCountdown(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true };
  }

  toggleReady(
    userId: string,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'lobby' && room.phase !== 'countdown') {
      return { ok: false, error: 'Tayyorlik holatini faqat lobbida o‘zgartirish mumkin.' };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: 'Siz bu xonada emassiz.' };

    player.isReady = !player.isReady;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  toggleStartVote(
    userId: string,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'lobby' && room.phase !== 'countdown') {
      return { ok: false, error: 'O‘yin allaqachon boshlangan.' };
    }

    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: 'Siz bu xonada emassiz.' };
    if (room.players.length < room.minPlayers) {
      return {
        ok: false,
        error: `O‘yin boshlash uchun kamida ${room.minPlayers} ta o‘yinchi kerak (hozir: ${room.players.length}).`,
      };
    }

    player.hasVotedStart = !player.hasVotedStart;
    if (player.hasVotedStart) player.isReady = true;

    const result = this.recheckStartCountdown(room);
    if (result && !result.ok) {
      player.hasVotedStart = false;
      return result;
    }

    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  fillBotsForPractice(
    userId: string,
    roomId: string,
    targetCount = 6
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.hostId !== userId) {
      return { ok: false, error: 'Faqat xona egasi mashq o‘yinchilarini qo‘sha oladi.' };
    }
    if (room.phase !== 'lobby' && room.phase !== 'countdown') {
      return { ok: false, error: 'Faqat lobbida qo‘shish mumkin.' };
    }

    const desired = Math.min(room.maxPlayers, Math.max(room.minPlayers, targetCount));
    const existingNames = new Set(room.players.map((p) => p.username));
    const usedSeats = new Set(room.players.map((p) => p.seatIndex));

    for (const botDef of BOT_PROFILES) {
      if (room.players.length >= desired) break;
      if (existingNames.has(`[Bot] ${botDef.username}`)) continue;
      let seatIndex = 0;
      while (usedSeats.has(seatIndex)) seatIndex++;
      usedSeats.add(seatIndex);
      existingNames.add(`[Bot] ${botDef.username}`);

      room.players.push({
        userId: `bot-${crypto.randomUUID().slice(0, 8)}`,
        displayName: `[Bot] ${botDef.username}`,
        username: `[Bot] ${botDef.username}`,
        avatarId: botDef.avatarId,
        avatarUrl: null,
        seatIndex,
        isReady: true,
        hasVotedStart: true,
        isConnected: true,
        isBot: true,
        role: null,
        isAlive: true,
        hasForfeited: false,
        eliminationReason: null,
        entryFeePaid: 0,
        lastHealTargetId: null,
        lastBlockTargetId: null,
        lastGuardTargetId: null,
        veteranAlertsLeft: VETERAN_INITIAL_ALERTS,
        lastWords: null,
        lastChatAt: 0,
        lastChatText: '',
        lastSpokeAt: 0,
      });
    }

    room.messages.push({
      id: crypto.randomUUID(),
      roomId,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: 'Mashq o‘yinchilari stolga qo‘shildi.',
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.recheckStartCountdown(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  resetLobbyAfterMatch(
    userId: string,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'ended') {
      return { ok: false, error: 'O‘yin hali yakunlanmagan.' };
    }
    if (room.hostId !== userId && !room.players.some((p) => p.userId === userId)) {
      return { ok: false, error: 'Siz bu xonada emassiz.' };
    }
    this.resetRoomToLobby(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  submitNightAction(
    userId: string,
    roomId: string,
    targetId: string,
    secondaryTargetId?: string | null
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'night') {
      return { ok: false, error: 'Tungi harakat faqat tun bosqichida mumkin.' };
    }

    const actor = room.players.find((p) => p.userId === userId);
    if (!actor || !actor.role) {
      return { ok: false, error: 'O‘yinchi topilmadi.' };
    }

    const enginePlayers = this.toEnginePlayers(room);
    const actorEngine = enginePlayers.find((p) => p.userId === userId)!;

    if (actor.role === 'jurnalist' && targetId !== 'none') {
      if (!secondaryTargetId || secondaryTargetId === targetId) {
        return { ok: false, error: 'Jurnalist ikki xil tirik o‘yinchini tanlashi kerak.' };
      }
      const validation = validateNightAction(actorEngine, targetId, enginePlayers, secondaryTargetId);
      if (!validation.valid) {
        return { ok: false, error: validation.reason || 'Harakat ruxsat etilmagan.' };
      }
      const encoded = `${targetId}|${secondaryTargetId}`;
      if (room.nightActions[userId] === encoded) {
        return { ok: true, room: this.buildSnapshot(room, userId) };
      }
      room.nightActions[userId] = encoded;
      room.nightSecondaryActions = {
        ...(room.nightSecondaryActions ?? {}),
        [userId]: secondaryTargetId,
      };
      this.checkAndTriggerNightFastFinish(room);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true, room: this.buildSnapshot(room, userId) };
    }

    const validation = validateNightAction(actorEngine, targetId, enginePlayers);
    if (!validation.valid) {
      return { ok: false, error: validation.reason || 'Harakat ruxsat etilmagan.' };
    }

    if (room.nightActions[userId] !== undefined && room.nightActions[userId] === targetId) {
      return { ok: true, room: this.buildSnapshot(room, userId) };
    }

    room.nightActions[userId] = targetId;
    if (room.nightSecondaryActions && room.nightSecondaryActions[userId]) {
      delete room.nightSecondaryActions[userId];
    }
    this.checkAndTriggerNightFastFinish(room);

    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  toggleDiscussionReady(
    userId: string,
    roomId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'discussion') {
      return { ok: false, error: 'Bu tugma faqat muhokama bosqichida ishlaydi.' };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player || !player.isAlive) {
      return { ok: false, error: 'Faqat tirik o‘yinchilar ovoz berishga o‘tishni tasdiqlay oladi.' };
    }

    const current = new Set(room.discussionReadyIds ?? []);
    if (current.has(userId)) {
      current.delete(userId);
    } else {
      current.add(userId);
    }
    room.discussionReadyIds = Array.from(current);

    const aliveHumans = room.players.filter((p) => p.isAlive && !p.isBot);
    const aliveAll = room.players.filter((p) => p.isAlive);
    // In bot practice rooms, treat bots as ready once all alive humans click the red button
    const allHumansReady =
      aliveHumans.length > 0 && aliveHumans.every((p) => current.has(p.userId));
    const allAliveReady =
      aliveAll.length > 0 && aliveAll.every((p) => current.has(p.userId));

    if ((allAliveReady || allHumansReady) && !room.discussionFastFinishTriggered) {
      room.discussionReadyIds = aliveAll.map((p) => p.userId);
      room.discussionFastFinishTriggered = true;
      const deadline = Date.now() + DISCUSSION_FAST_FINISH_MS;
      room.phaseEndsAt = room.phaseEndsAt ? Math.min(room.phaseEndsAt, deadline) : deadline;
      const msg = 'Barcha o‘yinchilar tayyor — 5 soniyadan so‘ng ovoz berish boshlanadi!';
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto.randomUUID(),
        roomId: room.id,
        channel: 'system',
        userId: null,
        username: 'Shahar Kengashi',
        avatarId: null,
        text: msg,
        timestamp: new Date().toISOString(),
      });
      this.trimMessages(room);
    }

    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  /**
   * Server-authoritative check: triggers the 5-second countdown ONCE when
   * every alive player with a night action has submitted a choice (including 'none').
   */
  private checkAndTriggerNightFastFinish(room: RoomRuntime, now = Date.now()): boolean {
    if (room.phase !== 'night') return false;
    if (room.nightFastFinishTriggered) return false;
    if (room.nightResolvedRound === room.round) return false;

    const allActed = areAllNightActionsCompleted(room.players, room.nightActions);
    if (!allActed) return false;

    room.nightFastFinishTriggered = true;
    const deadline = now + NIGHT_FAST_FINISH_MS;
    room.phaseEndsAt = room.phaseEndsAt ? Math.min(room.phaseEndsAt, deadline) : deadline;

    const msg = 'Barcha tungi harakatlar yakunlandi — 5 soniyadan so‘ng tong otadi!';
    this.pushEventLog(room, msg);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: msg,
      timestamp: new Date(now).toISOString(),
    });
    this.trimMessages(room);
    return true;
  }

  submitDayVote(
    userId: string,
    roomId: string,
    targetId: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'voting') {
      return { ok: false, error: 'Ovoz berish faqat ovoz berish bosqichida mumkin.' };
    }

    const voter = room.players.find((p) => p.userId === userId);
    if (!voter || !voter.isAlive) {
      return { ok: false, error: 'Faqat tirik o‘yinchilar ovoz bera oladi.' };
    }
    if (room.dayVotes[userId] !== undefined) {
      return { ok: false, error: 'Har bir o‘yinchi faqat bir marta ovoz bera oladi.' };
    }

    if (targetId !== 'none') {
      const target = room.players.find((p) => p.userId === targetId && p.isAlive);
      if (!target) {
        return { ok: false, error: 'Nomzod tirik emas.' };
      }
      if (
        room.votingRevote &&
        room.votingCandidates &&
        room.votingCandidates.length > 0 &&
        !room.votingCandidates.includes(targetId)
      ) {
        return { ok: false, error: 'Qayta ovoz berishda faqat teng kelgan nomzodlarga ovoz bering.' };
      }
    }

    room.dayVotes[userId] = targetId;

    const aliveCount = room.players.filter((p) => p.isAlive).length;
    if (Object.keys(room.dayVotes).length >= aliveCount && room.phaseEndsAt) {
      room.phaseEndsAt = Math.min(room.phaseEndsAt, Date.now() + 1800);
    }

    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  submitConfirmVote(
    userId: string,
    roomId: string,
    choice: 'yes' | 'no'
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.phase !== 'confirm') {
      return { ok: false, error: 'Tasdiqlash bosqichi faol emas.' };
    }

    const voter = room.players.find((p) => p.userId === userId);
    if (!voter || !voter.isAlive) {
      return { ok: false, error: 'Faqat tirik o‘yinchilar ovoz bera oladi.' };
    }
    if (room.confirmVotes[userId] !== undefined) {
      return { ok: false, error: 'Siz allaqachon tasdiqlash ovozini berdingiz.' };
    }

    room.confirmVotes[userId] = choice;

    const aliveCount = room.players.filter((p) => p.isAlive).length;
    if (Object.keys(room.confirmVotes).length >= aliveCount && room.phaseEndsAt) {
      room.phaseEndsAt = Math.min(room.phaseEndsAt, Date.now() + 1500);
    }

    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  submitLastWords(
    userId: string,
    roomId: string,
    text: string
  ): { ok: true; room: RoomStateSnapshot } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    const player = room.players.find((p) => p.userId === userId);
    if (!player || player.isAlive) {
      return { ok: false, error: 'Faqat o‘yindan chiqqan o‘yinchi so‘nggi so‘zini yozishi mumkin.' };
    }
    if (player.lastWords !== null) {
      return { ok: false, error: 'So‘nggi so‘z allaqachon yuborilgan.' };
    }
    const clean = text.trim().slice(0, 180);
    if (!clean) {
      return { ok: false, error: 'Xabar bo‘sh bo‘lmasligi kerak.' };
    }

    player.lastWords = clean;
    room.messages.push({
      id: crypto.randomUUID(),
      roomId,
      channel: 'system',
      userId: player.userId,
      username: `${player.username} (So‘nggi so‘z)`,
      avatarId: player.avatarId,
      avatarUrl: player.avatarUrl,
      text: clean,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }

  sendChatMessage(
    userId: string,
    roomId: string,
    text: string
  ): { ok: true; message: ChatMessage } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (room.spectators.has(userId)) {
      return { ok: false, error: 'Tomoshabinlar suhbatga yozishi mumkin emas — kuzatish rejimi faol.' };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: 'Siz bu xonada emassiz.' };

    const dbUser = getUserById(userId);
    if (dbUser?.muted_until && Date.now() < dbUser.muted_until) {
      const minsLeft = Math.max(1, Math.ceil((dbUser.muted_until - Date.now()) / 60_000));
      return {
        ok: false,
        error: `Sizga suhbat cheklovi qo‘yilgan (${minsLeft} daqiqa qoldi).`,
      };
    }

    const clean = text.trim().slice(0, 240);
    if (!clean) {
      return { ok: false, error: 'Xabar bo‘sh bo‘lishi mumkin emas.' };
    }

    const now = Date.now();
    if (now - player.lastChatAt < 1200) {
      return { ok: false, error: 'Juda tez yozmoqdasiz. Biroz kuting.' };
    }
    if (player.lastChatText === clean && now - player.lastChatAt < 8000) {
      return { ok: false, error: 'Bir xil xabarni takror yubormang.' };
    }

    let channel: ChatMessage['channel'] = 'lobby';
    if (room.phase === 'lobby' || room.phase === 'countdown' || room.phase === 'ended') {
      channel = 'lobby';
    } else if (!player.isAlive) {
      channel = 'dead';
    } else if (room.phase === 'night') {
      return { ok: false, error: 'Tunda shahar uxlaydi — kunduzgi muhokamani kuting.' };
    } else {
      channel = 'day';
    }

    player.lastChatAt = now;
    player.lastChatText = clean;
    player.lastSpokeAt = now;

    const msg: ChatMessage = {
      id: crypto.randomUUID(),
      roomId,
      channel,
      userId: player.userId,
      username: player.username,
      avatarId: player.avatarId,
      avatarUrl: player.avatarUrl,
      text: clean,
      timestamp: new Date().toISOString(),
    };
    room.messages.push(msg);
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, message: msg };
  }

  adminCloseRoom(roomId: string): boolean {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    this.clearRoomVoice(roomId, 'Xona administrator tomonidan yopildi.');
    const isPreStart = room.phase === 'lobby' || room.phase === 'countdown';
    const refundRes = refundAllRoomEscrows(roomId, {
      reason: 'Xona administrator tomonidan yopildi — kirish to‘lovi qaytarildi',
      respectCancelSetting: !isPreStart,
    });
    for (const uid of refundRes.refundedUsers) {
      this.syncUserProfile(uid);
    }
    if (room.isPermanent) {
      this.resetRoomToLobby(room);
      room.players = [];
      room.hostId = '';
      this.persistRoom(room);
    } else {
      this.rooms.delete(roomId);
      deleteRoomSnapshot(roomId);
    }
    this.broadcastRoomsList();
    return true;
  }

  adminCreateRoom(params: {
    name: string;
    maxPlayers?: number;
    roomType?: 'random' | 'private';
    isPermanent?: boolean;
  }): { ok: true; room: RoomSummary } | { ok: false; error: string } {
    const cleanName = params.name.trim().slice(0, 36);
    if (cleanName.length < 3) {
      return { ok: false, error: 'Xona nomi kamida 3 ta belgi bo‘lsin.' };
    }
    const maxPlayers = Math.min(15, Math.max(6, Math.trunc(Number(params.maxPlayers) || 10)));
    const roomType: 'random' | 'private' = params.roomType === 'private' ? 'private' : 'random';
    const isPrivate = roomType === 'private';
    const isPermanent = Boolean(params.isPermanent);

    const roomId = crypto.randomUUID().slice(0, 8);
    let code = '';
    if (isPrivate) {
      code = String(crypto.randomInt(1000, 9999));
      while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
        code = String(crypto.randomInt(1000, 9999));
      }
    }

    const room: RoomRuntime = {
      id: roomId,
      attemptId: crypto.randomUUID(),
      code,
      inviteToken: generateRoomInviteToken(),
      allowSpectators: true,
      roomType,
      name: cleanName,
      hostId: '',
      maxPlayers,
      minPlayers: 6,
      isPrivate,
      isPermanent,
      createdAt: new Date().toISOString(),
      phase: 'lobby',
      round: 0,
      matchId: null,
      matchStartedAt: null,
      phaseEndsAt: null,
      countdownEndsAt: null,
      activeProtections: {},
      usedProtectionUsers: [],
      players: [],
      spectators: new Map(),
      nightActions: {},
      dayVotes: {},
      confirmVotes: {},
      confirmCandidateId: null,
      morningReport: null,
      privateFeedbackByUser: {},
      komissarCleanIdsByUser: {},
      winnerTeam: null,
      matchSummary: null,
      messages: [
        {
          id: crypto.randomUUID(),
          roomId,
          channel: 'system',
          userId: null,
          username: 'Shahar Kengashi',
          avatarId: null,
          text: `Administrator «${cleanName}» xonasini ochdi (${maxPlayers} o‘rin).`,
          timestamp: new Date().toISOString(),
        },
      ],
      eventLog: [],
    };

    this.rooms.set(roomId, room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    return {
      ok: true,
      room: {
        id: room.id,
        code: room.isPrivate ? room.code : null,
        roomType: room.roomType,
        name: room.name,
        hostUsername: 'Administrator',
        playerCount: 0,
        maxPlayers: room.maxPlayers,
        spectatorCount: 0,
        isPrivate: room.isPrivate,
        mode: 'classic',
        phase: room.phase,
        round: room.round,
        entryFee: getHeartEconomySettings().entryFeeHearts,
        createdAt: room.createdAt,
      },
    };
  }

  adminUpdateRoom(
    roomId: string,
    params: { name?: string; maxPlayers?: number; isPrivate?: boolean }
  ): { ok: true; room: RoomSummary } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };

    if (params.name !== undefined) {
      const cleanName = params.name.trim().slice(0, 36);
      if (cleanName.length < 3) {
        return { ok: false, error: 'Xona nomi kamida 3 ta belgi bo‘lsin.' };
      }
      room.name = cleanName;
    }

    if (params.maxPlayers !== undefined) {
      const nextMax = Math.min(15, Math.max(6, Math.trunc(Number(params.maxPlayers))));
      if (nextMax < room.players.length) {
        return {
          ok: false,
          error: `Hozir xonada ${room.players.length} ta o‘yinchi bor — sig‘imni undan kamaytira olmaysiz.`,
        };
      }
      room.maxPlayers = nextMax;
    }

    if (params.isPrivate !== undefined) {
      room.isPrivate = Boolean(params.isPrivate);
      room.roomType = room.isPrivate ? 'private' : 'random';
      if (room.isPrivate && !room.code) {
        let code = String(crypto.randomInt(1000, 9999));
        while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
          code = String(crypto.randomInt(1000, 9999));
        }
        room.code = code;
      }
    }

    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    const host = room.players.find((p) => p.userId === room.hostId);
    return {
      ok: true,
      room: {
        id: room.id,
        code: room.isPrivate ? room.code : null,
        roomType: room.roomType,
        name: room.name,
        hostUsername: host?.username ?? 'Administrator',
        playerCount: room.players.length,
        maxPlayers: room.maxPlayers,
        spectatorCount: room.spectators.size,
        isPrivate: room.isPrivate,
        mode: 'classic',
        phase: room.phase,
        round: room.round,
        entryFee: getHeartEconomySettings().entryFeeHearts,
        createdAt: room.createdAt,
      },
    };
  }

  private pushEventLog(room: RoomRuntime, text: string): void {
    room.eventLog.push({
      id: crypto.randomUUID(),
      round: room.round,
      phase: room.phase,
      text,
      timestamp: new Date().toISOString(),
    });
    if (room.eventLog.length > 80) {
      room.eventLog = room.eventLog.slice(-80);
    }
  }

  private recheckStartCountdown(room: RoomRuntime): { ok: true } | { ok: false; error: string } | null {
    if (room.phase !== 'lobby' && room.phase !== 'countdown') return null;

    const voteCount = room.players.filter((p) => p.hasVotedStart).length;
    const evalRes = evaluateStartVotes(room.players.length, voteCount, room.minPlayers);

    if (evalRes === 'waiting') {
      room.phase = 'lobby';
      room.countdownEndsAt = null;
      return { ok: true };
    }

    if (evalRes === 'countdown') {
      if (room.phase !== 'countdown') {
        room.phase = 'countdown';
        room.countdownEndsAt = Date.now() + START_COUNTDOWN_MS;
        room.messages.push({
          id: crypto.randomUUID(),
          roomId: room.id,
          channel: 'system',
          userId: null,
          username: 'Shahar Kengashi',
          avatarId: null,
          text: 'Ko‘pchilik Boshlash tugmasini bosdi — 10 soniyalik sanoq boshlandi!',
          timestamp: new Date().toISOString(),
        });
        this.trimMessages(room);
      }
      return { ok: true };
    }

    return this.beginMatch(room);
  }

  private beginMatch(room: RoomRuntime): { ok: true } | { ok: false; error: string } {
    if (room.players.length < room.minPlayers) {
      room.phase = 'lobby';
      room.countdownEndsAt = null;
      return { ok: false, error: 'O‘yinchi yetarli emas.' };
    }

    const matchId = crypto.randomUUID();
    const attemptId = this.ensureAttemptId(room);
    const humanPlayers = room.players.filter((p) => !p.isBot);
    const chargedFees: Record<string, number> = {};
    const newlyEscrowedUsers: string[] = [];

    for (const hp of humanPlayers) {
      const es = escrowRoomEntryFee({ roomId: room.id, attemptId, userId: hp.userId });
      if (!es.ok) {
        // Roll back any brand-new escrows taken during this failed beginMatch attempt
        for (const uid of newlyEscrowedUsers) {
          refundRoomPlayerEscrow(room.id, attemptId, uid, 'O‘yin boshlanmadi — qaytim');
          this.syncUserProfile(uid);
        }
        room.phase = 'lobby';
        room.countdownEndsAt = null;
        room.messages.push({
          id: crypto.randomUUID(),
          roomId: room.id,
          channel: 'system',
          userId: null,
          username: 'Shahar Kengashi',
          avatarId: null,
          text: `${hp.username}: ${es.error}`,
          timestamp: new Date().toISOString(),
        });
        this.trimMessages(room);
        return { ok: false, error: es.error };
      }
      if (!es.alreadyEscrowed) {
        newlyEscrowedUsers.push(hp.userId);
        this.syncUserProfile(hp.userId);
      }
      chargedFees[hp.userId] = es.amountCharged;
    }

    // Settle escrows only once match actually proceeds
    settleRoomEscrowsForMatchStart(room.id, attemptId);

    // Cryptographically secure role assignment per match (with optional Faol rol priority)
    const boostedUserIds = room.players
      .filter((p) => !p.isBot && getUserItemCount(p.userId, 'active_role') > 0)
      .map((p) => p.userId);
    const allPlayerIds = room.players.map((p) => p.userId);

    let assigned: Record<string, RoleId>;
    if (boostedUserIds.length > 0) {
      const boostedResult = assignRolesWithActiveBoost(
        allPlayerIds,
        boostedUserIds,
        secureRandomFloat
      );
      assigned = boostedResult.roles;
      for (const uid of boostedResult.consumedBoostUserIds) {
        const res = consumeActiveRoleItemForMatch({
          userId: uid,
          matchId,
          roomId: room.id,
        });
        if (res.ok) {
          createNotification(
            uid,
            'info',
            'Faol rol ishga tushdi',
            `«${room.name}» xonasida sumkangizdagi 1 dona Faol rol ishlatildi — sizga maxsus rol berildi.`
          );
        }
      }
    } else {
      assigned = assignRoles(allPlayerIds, secureRandomFloat);
    }

    for (const p of room.players) {
      p.role = assigned[p.userId];
      p.isAlive = true;
      p.hasForfeited = false;
      p.hasProtectionActive = false;
      p.eliminationReason = null;
      p.entryFeePaid = chargedFees[p.userId] ?? 0;
      p.lastHealTargetId = null;
      p.lastBlockTargetId = null;
      p.lastGuardTargetId = null;
      p.veteranAlertsLeft = VETERAN_INITIAL_ALERTS;
      p.lastWords = null;
      p.hasVotedStart = false;
      p.isReady = false;
    }

    room.matchId = matchId;
    room.matchStartedAt = new Date().toISOString();
    room.round = 1;
    room.phase = 'night';
    room.countdownEndsAt = null;
    const nightDurationMs = getPlatformNumericConfig('night_duration_sec', 60) * 1000;
    room.phaseEndsAt = Date.now() + nightDurationMs;
    room.nightFastFinishTriggered = false;
    room.nightResolvedRound = 0;
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.votingRevote = false;
    room.votingCandidates = [];
    room.activeProtections = {};
    room.usedProtectionUsers = [];
    room.nightActions = {};
    room.nightSecondaryActions = {};
    room.dayVotes = {};
    room.confirmVotes = {};
    room.confirmCandidateId = null;
    room.morningReport = null;
    room.privateFeedbackByUser = {};
    room.komissarCleanIdsByUser = {};
    room.winnerTeam = null;
    room.matchSummary = null;
    room.eventLog = [];

    this.pushEventLog(room, `O‘yin boshlandi (${room.players.length} ishtirokchi). 1-tun.`);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: '1-tun boshlandi. Rollar server tomonidan maxfiy tarqatildi — shahar uyquga ketdi.',
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);

    this.scheduleBotNightActions(room);
    this.checkAndTriggerNightFastFinish(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(room.id);
    return { ok: true };
  }

  private tick(): void {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.phase === 'countdown' && room.countdownEndsAt && now >= room.countdownEndsAt) {
        const res = this.beginMatch(room);
        if (!res.ok) {
          this.broadcastRoomState(room.id);
        }
        continue;
      }

      if (!room.phaseEndsAt || now < room.phaseEndsAt) continue;

      if (room.phase === 'night') {
        this.transitionNightToMorning(room);
      } else if (room.phase === 'morning') {
        this.transitionMorningToDiscussion(room);
      } else if (room.phase === 'discussion') {
        this.transitionDiscussionToVoting(room);
      } else if (room.phase === 'voting') {
        this.transitionVotingToConfirmOrNight(room);
      } else if (room.phase === 'confirm') {
        this.transitionConfirmToNight(room);
      }
    }
  }

  private transitionNightToMorning(room: RoomRuntime): void {
    // Idempotency guard: guarantees morning never resolves or opens twice for the same round
    if (room.phase !== 'night' || room.nightResolvedRound === room.round) {
      return;
    }
    room.nightResolvedRound = room.round;
    room.nightFastFinishTriggered = false;

    const enginePlayers = this.toEnginePlayers(room);
    const resolution = resolveNightPhase(enginePlayers, room.nightActions);

    for (const d of resolution.deaths) {
      const p = room.players.find((pl) => pl.userId === d.userId);
      if (p) {
        p.isAlive = false;
        p.eliminationReason = 'killed';
      }
    }

    const doktor = room.players.find((p) => p.role === 'doktor');
    if (doktor) doktor.lastHealTargetId = resolution.nextLastHealTargetId;

    const mashuqa = room.players.find((p) => p.role === 'mashuqa');
    if (mashuqa) mashuqa.lastBlockTargetId = resolution.nextLastBlockTargetId;

    const tansoqchi = room.players.find((p) => p.role === 'tansoqchi');
    if (tansoqchi) tansoqchi.lastGuardTargetId = resolution.nextLastGuardTargetId;

    if (resolution.veteranAlertUserId) {
      const vet = room.players.find((p) => p.userId === resolution.veteranAlertUserId);
      if (vet) {
        vet.veteranAlertsLeft = Math.max(0, (vet.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS) - 1);
      }
    }

    room.privateFeedbackByUser = {};
    if (resolution.blockedPlayerId) {
      room.privateFeedbackByUser[resolution.blockedPlayerId] = {
        wasBlocked: true,
      };
    }
    if (resolution.veteranAlertUserId) {
      const killedNames = resolution.veteranKilledIds
        .map((id) => room.players.find((p) => p.userId === id)?.username)
        .filter((n): n is string => Boolean(n));
      const existing = room.privateFeedbackByUser[resolution.veteranAlertUserId] || {};
      room.privateFeedbackByUser[resolution.veteranAlertUserId] = {
        ...existing,
        veteranKills: killedNames,
      };
    }
    if (resolution.bodyguardSaved && resolution.guardedPlayerId) {
      const existing = room.privateFeedbackByUser[resolution.guardedPlayerId] || {};
      room.privateFeedbackByUser[resolution.guardedPlayerId] = {
        ...existing,
        bodyguardSaved: true,
      };
    }
    if (resolution.bodyguardSacrificedId) {
      const existing = room.privateFeedbackByUser[resolution.bodyguardSacrificedId] || {};
      room.privateFeedbackByUser[resolution.bodyguardSacrificedId] = {
        ...existing,
        bodyguardSacrificed: true,
      };
    }
    if (resolution.journalistCheck) {
      const jId = resolution.journalistCheck.journalistId;
      const existing = room.privateFeedbackByUser[jId] || {};
      room.privateFeedbackByUser[jId] = {
        ...existing,
        journalistResult: {
          targetAUsername: resolution.journalistCheck.targetAUsername,
          targetBUsername: resolution.journalistCheck.targetBUsername,
          sameTeam: resolution.journalistCheck.sameTeam,
        },
      };
    }
    if (resolution.komissarCheck) {
      if (!resolution.komissarCheck.isMafia) {
        if (!room.komissarCleanIdsByUser) room.komissarCleanIdsByUser = {};
        const kId = resolution.komissarCheck.komissarId;
        const list = room.komissarCleanIdsByUser[kId] || [];
        if (!list.includes(resolution.komissarCheck.targetId)) {
          list.push(resolution.komissarCheck.targetId);
        }
        room.komissarCleanIdsByUser[kId] = list;
      }
      const existing = room.privateFeedbackByUser[resolution.komissarCheck.komissarId] || {};
      room.privateFeedbackByUser[resolution.komissarCheck.komissarId] = {
        ...existing,
        inspectionResult: {
          targetId: resolution.komissarCheck.targetId,
          targetUsername: resolution.komissarCheck.targetUsername,
          isMafia: resolution.komissarCheck.isMafia,
        },
      };
      if (resolution.komissarBlockedByDocuments && room.matchId) {
        const spoofedTargetId = resolution.komissarCheck.targetId;
        const docConsumed = consumeDocumentsItemOnCheck({
          userId: spoofedTargetId,
          matchId: room.matchId,
          roomId: room.id,
          round: room.round,
        });
        if (docConsumed.ok) {
          const targetFb = room.privateFeedbackByUser[spoofedTargetId] || {};
          room.privateFeedbackByUser[spoofedTargetId] = {
            ...targetFb,
            documentsUsed: true,
          };
        }
      }
    }
    if (resolution.savedByDoctor && resolution.healedPlayerId) {
      const existing = room.privateFeedbackByUser[resolution.healedPlayerId] || {};
      room.privateFeedbackByUser[resolution.healedPlayerId] = {
        ...existing,
        wasSaved: true,
      };
    }

    const savedByProtection = resolution.protectionSavedIds || [];
    for (const savedUid of savedByProtection) {
      const existing = room.privateFeedbackByUser[savedUid] || {};
      room.privateFeedbackByUser[savedUid] = {
        ...existing,
        protectionSaved: true,
      };
      if (room.matchId) {
        markProtectionUsedResult({
          userId: savedUid,
          matchId: room.matchId,
          round: room.round,
          savedFrom: 'night_attack',
        });
      }
    }

    // Paid Protection shields last for a single night resolution
    for (const p of room.players) {
      p.hasProtectionActive = false;
    }
    room.activeProtections = {};

    let message = 'Tong otdi. Tunda hech kim halok bo‘lmadi.';
    if (resolution.deaths.length > 0) {
      const names = resolution.deaths
        .map((d) => `${d.username} (${getRoleName(d.role)})`)
        .join(', ');
      message = `Tong otdi. Tunda halok bo‘lganlar: ${names}.`;
      if (savedByProtection.length > 0) {
        message += ' Bir o‘yinchining Himoyasi tungi hujumni qaytardi!';
      }
    } else if (resolution.savedByDoctor && savedByProtection.length > 0) {
      message = 'Tong otdi. Doktor va shaxsiy Himoya tungi hujumlarni qaytardi!';
    } else if (resolution.savedByDoctor) {
      message = 'Tong otdi. Doktor o‘z vaqtida yetib kelib bir hayotni saqlab qoldi!';
    } else if (savedByProtection.length > 0) {
      message =
        savedByProtection.length > 1
          ? 'Tong otdi. Himoya buyumlari tungi hujumlarni qaytardi!'
          : 'Tong otdi. Bir o‘yinchining Himoyasi tungi hujumni qaytardi!';
    }

    room.morningReport = {
      round: room.round,
      deaths: resolution.deaths,
      savedByDoctor: resolution.savedByDoctor,
      message,
    };
    this.pushEventLog(room, message);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: message,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);

    if (this.checkAndFinishMatch(room)) return;

    room.phase = 'morning';
    room.phaseEndsAt = Date.now() + MORNING_DURATION_MS;
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }

  private transitionMorningToDiscussion(room: RoomRuntime): void {
    room.phase = 'discussion';
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.phaseEndsAt = Date.now() + DISCUSSION_DURATION_MS;
    this.pushEventLog(room, `${room.round}-kun muhokamasi boshlandi.`);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: `${room.round}-kun muhokamasi boshlandi (60 soniya). Tayyor bo‘lsangiz qizil tugmani bosing.`,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }

  private transitionDiscussionToVoting(room: RoomRuntime): void {
    room.phase = 'voting';
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.votingRevote = false;
    room.votingCandidates = [];
    room.dayVotes = {};
    room.phaseEndsAt = Date.now() + VOTING_DURATION_MS;
    this.pushEventLog(room, `${room.round}-kun ovoz berish bosqichi boshlandi.`);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: 'Ovoz berish boshlandi. Gumondorni tanlang yoki «Hech kim»ga bering.',
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.scheduleBotDayVotes(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }

  private getDayVoteWeights(room: RoomRuntime): Record<string, number> {
    const weights: Record<string, number> = {};
    for (const p of room.players) {
      if (p.isAlive && p.role === 'mer') {
        weights[p.userId] = 2;
      }
    }
    return weights;
  }

  private transitionVotingToConfirmOrNight(room: RoomRuntime): void {
    const aliveIds = room.players.filter((p) => p.isAlive).map((p) => p.userId);
    const voteWeights = this.getDayVoteWeights(room);
    const voteRes = resolveDayVoting(aliveIds, room.dayVotes, {
      voteWeights,
      allowedCandidateIds: room.votingRevote ? room.votingCandidates : undefined,
    });

    if (!voteRes.topCandidateId) {
      // First tie triggers a 30s revote among tied candidates
      if (voteRes.isTie && voteRes.tiedCandidateIds.length > 1 && !room.votingRevote) {
        room.votingRevote = true;
        room.votingCandidates = voteRes.tiedCandidateIds;
        room.dayVotes = {};
        room.phaseEndsAt = Date.now() + VOTING_REVOTE_DURATION_MS;
        const names = voteRes.tiedCandidateIds
          .map((id) => room.players.find((p) => p.userId === id)?.username ?? '')
          .filter(Boolean)
          .join(', ');
        const msg = `Ovozlar teng keldi (${names})! Qayta ovoz berish boshlandi (30 soniya).`;
        this.pushEventLog(room, msg);
        room.messages.push({
          id: crypto.randomUUID(),
          roomId: room.id,
          channel: 'system',
          userId: null,
          username: 'Shahar Kengashi',
          avatarId: null,
          text: msg,
          timestamp: new Date().toISOString(),
        });
        this.trimMessages(room);
        this.scheduleBotDayVotes(room);
        this.persistRoom(room);
        this.broadcastRoomState(room.id);
        return;
      }

      room.votingRevote = false;
      room.votingCandidates = [];
      const msg = voteRes.isTie
        ? 'Qayta ovoz berishda ham tenglik — bugun hech kim chiqarilmadi.'
        : 'Yetarli ovoz to‘planmadi — hech kim chiqarilmadi.';
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto.randomUUID(),
        roomId: room.id,
        channel: 'system',
        userId: null,
        username: 'Shahar Kengashi',
        avatarId: null,
        text: msg,
        timestamp: new Date().toISOString(),
      });
      this.trimMessages(room);
      this.advanceToNextNight(room);
      return;
    }

    room.votingRevote = false;
    room.votingCandidates = [];

    const candidate = room.players.find((p) => p.userId === voteRes.topCandidateId);
    room.confirmCandidateId = voteRes.topCandidateId;
    room.confirmVotes = {};
    room.phase = 'confirm';
    room.phaseEndsAt = Date.now() + CONFIRM_DURATION_MS;
    const msg = `Nomzod: ${candidate?.username ?? 'Noma’lum'}. Chiqarishni tasdiqlaysizmi? (20 soniya)`;
    this.pushEventLog(room, msg);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: msg,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.scheduleBotConfirmVotes(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }

  private transitionConfirmToNight(room: RoomRuntime): void {
    const aliveIds = room.players.filter((p) => p.isAlive).map((p) => p.userId);
    const confirmRes = resolveConfirmationVote(aliveIds, room.confirmVotes);
    const candidate = room.players.find((p) => p.userId === room.confirmCandidateId);

    if (confirmRes.eliminated && candidate) {
      candidate.isAlive = false;
      candidate.eliminationReason = 'exiled';
      const msg = `${candidate.username} shahar qarori bilan chiqarildi (${confirmRes.yesCount} Ha / ${confirmRes.noCount} Yo‘q). Roli: ${candidate.role ? getRoleName(candidate.role) : ''}.`;
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto.randomUUID(),
        roomId: room.id,
        channel: 'system',
        userId: null,
        username: 'Shahar Kengashi',
        avatarId: null,
        text: msg,
        timestamp: new Date().toISOString(),
      });
    } else {
      const msg = `${candidate?.username ?? 'Nomzod'} oqlandi (${confirmRes.yesCount} Ha / ${confirmRes.noCount} Yo‘q).`;
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto.randomUUID(),
        roomId: room.id,
        channel: 'system',
        userId: null,
        username: 'Shahar Kengashi',
        avatarId: null,
        text: msg,
        timestamp: new Date().toISOString(),
      });
    }
    this.trimMessages(room);

    if (this.checkAndFinishMatch(room)) return;
    this.advanceToNextNight(room);
  }

  private advanceToNextNight(room: RoomRuntime): void {
    room.round += 1;
    room.phase = 'night';
    const nightDurationMs = getPlatformNumericConfig('night_duration_sec', 60) * 1000;
    room.phaseEndsAt = Date.now() + nightDurationMs;
    room.nightFastFinishTriggered = false;
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.votingRevote = false;
    room.votingCandidates = [];
    room.nightActions = {};
    room.nightSecondaryActions = {};
    room.dayVotes = {};
    room.confirmVotes = {};
    room.confirmCandidateId = null;
    this.pushEventLog(room, `${room.round}-tun boshlandi.`);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: `${room.round}-tun boshlandi. Tungi rollar harakatga tushdi.`,
      timestamp: new Date().toISOString(),
    });
    this.trimMessages(room);
    this.scheduleBotNightActions(room);
    this.checkAndTriggerNightFastFinish(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }

  private checkAndFinishMatch(room: RoomRuntime): boolean {
    const validPlayers = room.players
      .filter((p) => p.role !== null)
      .map((p) => ({ role: p.role as RoleId, isAlive: p.isAlive }));
    const winCheck = checkWinCondition(validPlayers);
    if (!winCheck.finished || !winCheck.winner) return false;

    const winner = winCheck.winner;
    const enginePlayers = this.toEnginePlayers(room);
    const economy = getHeartEconomySettings();
    const rewards = calculateMatchRewards(enginePlayers, winner, {
      winnerTotalPayoutHearts: economy.winnerTotalPayoutHearts,
      loserPayoutHearts: economy.loserPayoutHearts,
      winExpReward: economy.winExpReward,
      drawRule: economy.drawRule,
      drawCustomHearts: economy.drawCustomHearts,
      configuredEntryFeeHearts: economy.entryFeeHearts,
    });
    const rewardMap = new Map(rewards.map((r) => [r.userId, r]));

    const endedAt = new Date().toISOString();
    let levelUps: LevelUpPayload[] = [];
    if (room.matchId) {
      const rec = recordCompletedMatch({
        matchId: room.matchId,
        roomName: room.name,
        winnerTeam: winner,
        playerCount: room.players.length,
        startedAt: room.matchStartedAt || endedAt,
        endedAt,
        outcomes: room.players.map((p) => {
          const rw = rewardMap.get(p.userId)!;
          return {
            userId: p.userId,
            isBot: p.isBot,
            role: p.role || 'aholi',
            isWinner: rw.isWinner,
            survived: rw.survived,
            forfeited: rw.forfeited,
            entryFeePaid: p.entryFeePaid,
            heartsDelta: rw.heartsDelta,
            ratingDelta: rw.ratingDelta,
            expDelta: rw.expDelta,
          };
        }),
      });
      levelUps = rec.levelUps;
    }

    room.phase = 'ended';
    room.phaseEndsAt = null;
    room.winnerTeam = winner;
    room.matchSummary = room.players.map((p) => {
      const rw = rewardMap.get(p.userId)!;
      return {
        userId: p.userId,
        username: p.username,
        role: p.role || 'aholi',
        isWinner: rw.isWinner,
        survived: rw.survived,
        forfeited: rw.forfeited,
        heartsDelta: rw.heartsDelta,
        ratingDelta: rw.ratingDelta,
        expDelta: rw.expDelta,
      };
    });

    for (const lu of levelUps) {
      this.emitLevelUp(lu);
    }

    const winnerTitle =
      winner === 'town'
        ? 'Tinch aholi g‘alaba qozondi!'
        : winner === 'mafia'
          ? 'Mafia shaharni egalladi!'
          : winner === 'manyak'
            ? 'Manyak yakka g‘alaba qozondi!'
            : 'O‘yin durang bilan yakunlandi!';

    this.pushEventLog(room, winnerTitle);
    room.messages.push({
      id: crypto.randomUUID(),
      roomId: room.id,
      channel: 'system',
      userId: null,
      username: 'Shahar Kengashi',
      avatarId: null,
      text: winnerTitle,
      timestamp: endedAt,
    });
    this.trimMessages(room);

    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === room.id) {
        const dbUser = getUserById(client.userId);
        if (dbUser) {
          this.safeSend(ws, JSON.stringify({ type: 'profile:sync', userId: dbUser.id }));
        }
      }
    }

    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(room.id);
    return true;
  }

  private resetRoomToLobby(room: RoomRuntime): void {
    const oldRefunds = refundAllRoomEscrows(room.id, {
      reason: 'Oldingi yig‘ilish yakunlandi — qaytim',
    });
    for (const uid of oldRefunds.refundedUsers) {
      this.syncUserProfile(uid);
    }

    const nextAttemptId = crypto.randomUUID();
    room.attemptId = nextAttemptId;
    room.phase = 'lobby';
    room.round = 0;
    room.matchId = null;
    room.matchStartedAt = null;
    room.phaseEndsAt = null;
    room.countdownEndsAt = null;
    room.nightFastFinishTriggered = false;
    room.nightResolvedRound = 0;
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.votingRevote = false;
    room.votingCandidates = [];
    room.activeProtections = {};
    room.usedProtectionUsers = [];
    room.nightActions = {};
    room.nightSecondaryActions = {};
    room.dayVotes = {};
    room.confirmVotes = {};
    room.confirmCandidateId = null;
    room.morningReport = null;
    room.privateFeedbackByUser = {};
    room.komissarCleanIdsByUser = {};
    room.winnerTeam = null;
    room.matchSummary = null;
    room.eventLog = [];

    const kept: SeatedPlayer[] = [];
    for (const p of room.players) {
      if (p.isBot) {
        p.role = null;
        p.isAlive = true;
        p.hasForfeited = false;
        p.hasProtectionActive = false;
        p.eliminationReason = null;
        p.isReady = true;
        p.hasVotedStart = true;
        p.entryFeePaid = 0;
        p.lastHealTargetId = null;
        p.lastBlockTargetId = null;
        p.lastGuardTargetId = null;
        p.veteranAlertsLeft = VETERAN_INITIAL_ALERTS;
        p.lastWords = null;
        kept.push(p);
        continue;
      }
      if (!p.isConnected || p.hasForfeited) continue;
      const es = escrowRoomEntryFee({
        roomId: room.id,
        attemptId: nextAttemptId,
        userId: p.userId,
      });
      if (!es.ok) {
        this.updateUserSocketRoom(p.userId, null);
        createNotification(p.userId, 'info', 'Yangi partiyaga kirish', es.error);
        this.syncUserProfile(p.userId);
        continue;
      }
      p.role = null;
      p.isAlive = true;
      p.hasForfeited = false;
      p.hasProtectionActive = false;
      p.eliminationReason = null;
      p.isReady = false;
      p.hasVotedStart = false;
      p.entryFeePaid = es.amountCharged;
      p.lastHealTargetId = null;
      p.lastBlockTargetId = null;
      p.lastGuardTargetId = null;
      p.veteranAlertsLeft = VETERAN_INITIAL_ALERTS;
      p.lastWords = null;
      this.syncUserProfile(p.userId);
      kept.push(p);
    }
    room.players = kept;
    if (!room.players.some((p) => p.userId === room.hostId && !p.isBot)) {
      const nextHost = room.players.find((p) => !p.isBot);
      room.hostId = nextHost?.userId ?? '';
    }
  }

  private scheduleBotNightActions(room: RoomRuntime): void {
    const aliveBots = room.players.filter(
      (p) => p.isBot && p.isAlive && p.role && hasNightAction(p.role)
    );
    if (aliveBots.length === 0) return;

    const enginePlayers = this.toEnginePlayers(room);
    for (const bot of aliveBots) {
      const botEngine = enginePlayers.find((e) => e.userId === bot.userId)!;
      if (bot.role === 'veteran') {
        const alerts = bot.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS;
        room.nightActions[bot.userId] =
          alerts > 0 && secureRandomFloat() > 0.45 ? bot.userId : 'none';
        continue;
      }
      if (bot.role === 'jurnalist') {
        const validOthers = enginePlayers.filter(
          (target) => target.isAlive && target.userId !== bot.userId
        );
        if (validOthers.length >= 2) {
          const iA = crypto.randomInt(0, validOthers.length);
          const pickA = validOthers[iA];
          const remaining = validOthers.filter((x) => x.userId !== pickA.userId);
          const pickB = remaining[crypto.randomInt(0, remaining.length)];
          room.nightActions[bot.userId] = `${pickA.userId}|${pickB.userId}`;
          room.nightSecondaryActions = {
            ...(room.nightSecondaryActions ?? {}),
            [bot.userId]: pickB.userId,
          };
        } else {
          room.nightActions[bot.userId] = 'none';
        }
        continue;
      }
      const candidates = enginePlayers.filter((target) => {
        if (!target.isAlive) return false;
        return validateNightAction(botEngine, target.userId, enginePlayers).valid;
      });
      if (candidates.length > 0) {
        const pick = candidates[crypto.randomInt(0, candidates.length)];
        room.nightActions[bot.userId] = pick.userId;
      } else {
        room.nightActions[bot.userId] = 'none';
      }
    }
  }

  private scheduleBotDayVotes(room: RoomRuntime): void {
    const alive = room.players.filter((p) => p.isAlive);
    const pool =
      room.votingRevote && room.votingCandidates && room.votingCandidates.length > 0
        ? alive.filter((p) => room.votingCandidates!.includes(p.userId))
        : alive;
    for (const bot of alive) {
      if (!bot.isBot) continue;
      const others = pool.filter((p) => p.userId !== bot.userId);
      if (others.length > 0 && secureRandomFloat() > 0.15) {
        const pick = others[crypto.randomInt(0, others.length)];
        room.dayVotes[bot.userId] = pick.userId;
      } else {
        room.dayVotes[bot.userId] = 'none';
      }
    }
  }

  private scheduleBotConfirmVotes(room: RoomRuntime): void {
    const aliveBots = room.players.filter((p) => p.isBot && p.isAlive);
    for (const bot of aliveBots) {
      if (bot.userId === room.confirmCandidateId) {
        room.confirmVotes[bot.userId] = 'no';
      } else {
        room.confirmVotes[bot.userId] = secureRandomFloat() > 0.35 ? 'yes' : 'no';
      }
    }
  }

  private toEnginePlayers(room: RoomRuntime): EnginePlayer[] {
    return room.players.map((p) => ({
      userId: p.userId,
      username: p.username,
      role: p.role || 'aholi',
      isAlive: p.isAlive,
      forfeited: p.hasForfeited,
      entryFeePaid: p.entryFeePaid,
      lastHealTargetId: p.lastHealTargetId,
      lastBlockTargetId: p.lastBlockTargetId,
      lastGuardTargetId: p.lastGuardTargetId ?? null,
      veteranAlertsLeft: p.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS,
      hasProtectionActive: Boolean(p.hasProtectionActive || room.activeProtections?.[p.userId]),
      hasFalseDocuments:
        !p.isBot &&
        p.role !== null &&
        isMafiaRole(p.role) &&
        getUserItemCount(p.userId, 'documents') > 0,
    }));
  }

  private buildSnapshot(room: RoomRuntime, viewerId: string): RoomStateSnapshot {
    this.dedupeRoomPlayers(room);
    const viewer = room.players.find((p) => p.userId === viewerId);
    const isSpectator = !viewer && room.spectators.has(viewerId);
    const viewerIsMafia = !isSpectator && viewer?.role ? isMafiaRole(viewer.role) : false;

    const voteWeights = this.getDayVoteWeights(room);
    const voteCounts: Record<string, number> = {};
    for (const [voterId, target] of Object.entries(room.dayVotes)) {
      if (target !== 'none') {
        const w = voteWeights[voterId] ?? 1;
        voteCounts[target] = (voteCounts[target] ?? 0) + w;
      }
    }

    const now = Date.now();
    const levels = getLevelConfigsFromDb();
    const vipFlags = getVipFeatureFlagsFromDb();
    const publicPlayers: PublicPlayer[] = room.players
      .slice()
      .sort((a, b) => a.seatIndex - b.seatIndex)
      .map((p) => {
        // Strict role privacy: Spectators NEVER see living players' roles;
        // Living players NEVER see other living players' roles unless both are Mafia.
        const reveal =
          room.phase === 'ended' ||
          !p.isAlive ||
          (!isSpectator && p.userId === viewerId) ||
          (viewerIsMafia && p.role !== null && isMafiaRole(p.role));

        let level: number | undefined;
        let levelTitle: string | undefined;
        let isVip = false;
        let vipTier: PublicPlayer['vipTier'] = null;
        let cosmetics: PublicPlayer['cosmetics'];
        if (!p.isBot) {
          const dbUser = getUserById(p.userId);
          if (dbUser) {
            isVip = expireUserVipIfNeededSync(dbUser);
            const expSum = resolveLevelFromExp(dbUser.exp ?? 0, levels);
            level = expSum.level;
            levelTitle = expSum.title;
            vipTier = isVip ? ((dbUser.vip_tier as PublicPlayer['vipTier']) || 'gold') : null;
            cosmetics = resolveCosmeticSummaryForUser(dbUser, isVip, vipFlags);
          }
        }

        return {
          userId: p.userId,
          displayName: p.displayName,
          username: p.username,
          avatarId: p.avatarId,
          avatarUrl: p.avatarUrl,
          seatIndex: p.seatIndex,
          isHost: p.userId === room.hostId,
          isReady: p.isReady,
          hasVotedStart: p.hasVotedStart,
          isAlive: p.isAlive,
          hasForfeited: p.hasForfeited,
          eliminationReason: p.eliminationReason,
          isConnected: p.isConnected,
          isBot: p.isBot,
          isSpeaking: Boolean(p.lastSpokeAt && now - p.lastSpokeAt < 6500),
          revealedRole: reveal ? p.role : null,
          verifiedClean:
            !isSpectator &&
            viewer?.role === 'komissar' &&
            Boolean(room.komissarCleanIdsByUser?.[viewerId]?.includes(p.userId)),
          voteCount: voteCounts[p.userId] ?? 0,
          hasVotedDay: room.dayVotes[p.userId] !== undefined,
          confirmChoice: room.confirmVotes[p.userId] ?? null,
          lastWords: p.lastWords,
          level,
          levelTitle,
          isVip,
          vipTier,
          cosmetics,
        };
      });

    const visibleMessages = room.messages.filter((m) => {
      if (m.channel !== 'dead') return true;
      return (!isSpectator && viewer ? !viewer.isAlive : false) || room.phase === 'ended';
    });

    const roomType: 'random' | 'private' = room.roomType ?? (room.isPrivate ? 'private' : 'random');
    const canSeeCode = roomType === 'private' && !isSpectator && Boolean(room.code);

    return {
      id: room.id,
      code: canSeeCode ? room.code : null,
      roomType,
      name: room.name,
      hostId: room.hostId,
      maxPlayers: room.maxPlayers,
      minPlayers: room.minPlayers,
      isPrivate: room.isPrivate,
      isSpectator,
      spectatorCount: room.spectators.size,
      mode: 'classic',
      phase: room.phase,
      round: room.round,
      phaseEndsAt: room.phaseEndsAt,
      countdownEndsAt: room.countdownEndsAt,
      nightFastFinishing: room.phase === 'night' && Boolean(room.nightFastFinishTriggered),
      nightDurationSec: getPlatformNumericConfig('night_duration_sec', 60),
      discussionDurationSec: DISCUSSION_DURATION_MS / 1000,
      discussionReadyIds: room.phase === 'discussion' ? room.discussionReadyIds ?? [] : [],
      discussionFastFinishing:
        room.phase === 'discussion' && Boolean(room.discussionFastFinishTriggered),
      votingRevote: room.phase === 'voting' && Boolean(room.votingRevote),
      votingCandidates: room.phase === 'voting' ? room.votingCandidates ?? [] : [],
      myVeteranAlertsLeft:
        !isSpectator && viewer?.role === 'veteran'
          ? viewer.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS
          : undefined,
      myLastGuardTarget: isSpectator ? null : viewer?.lastGuardTargetId ?? null,
      serverNow: now,
      players: publicPlayers,
      myRole: isSpectator ? null : viewer?.role ?? null,
      myEffectiveRole: isSpectator ? null : viewer?.role ?? null,
      myActionTarget: isSpectator
        ? null
        : (room.nightActions[viewerId]?.includes('|')
            ? room.nightActions[viewerId].split('|')[0]
            : room.nightActions[viewerId] ?? null),
      mySecondaryTarget: isSpectator
        ? null
        : room.nightSecondaryActions?.[viewerId] ??
          (room.nightActions[viewerId]?.includes('|')
            ? room.nightActions[viewerId].split('|')[1]
            : null),
      myLastHealTarget: isSpectator ? null : viewer?.lastHealTargetId ?? null,
      myLastBlockTarget: isSpectator ? null : viewer?.lastBlockTargetId ?? null,
      myVoteTarget: isSpectator ? null : room.dayVotes[viewerId] ?? null,
      myConfirmVote: isSpectator ? null : room.confirmVotes[viewerId] ?? null,
      confirmCandidateId: room.confirmCandidateId,
      morningReport: room.morningReport,
      privateFeedback: isSpectator ? null : room.privateFeedbackByUser[viewerId] ?? null,
      winnerTeam: room.winnerTeam,
      matchSummary: room.matchSummary,
      myProtectionActive: isSpectator
        ? false
        : Boolean(viewer?.hasProtectionActive || room.activeProtections?.[viewerId]),
      myProtectionUsedThisMatch: isSpectator
        ? false
        : Boolean(room.usedProtectionUsers?.includes(viewerId)),
      myProtectionCount: isSpectator || !viewer || viewer.isBot ? 0 : getUserProtectionCount(viewerId),
      allowSpectators: room.allowSpectators !== false,
      hasInviteLink: Boolean(room.inviteToken),
      messages: visibleMessages,
      eventLog: room.eventLog,
    };
  }

  private trimMessages(room: RoomRuntime): void {
    if (room.messages.length > 120) {
      room.messages = room.messages.slice(-120);
    }
  }

  private updateUserSocketRoom(userId: string, roomId: string | null): void {
    for (const [, client] of this.clients.entries()) {
      if (client.userId === userId) {
        client.roomId = roomId;
      }
    }
  }

  private sendRoomsListToSocket(ws: WebSocket): void {
    if (ws.readyState !== ws.OPEN) return;
    this.safeSend(ws, JSON.stringify({ type: 'rooms:list', rooms: this.listRooms() }));
  }

  private broadcastRoomsList(): void {
    const payload = JSON.stringify({ type: 'rooms:list', rooms: this.listRooms() });
    for (const ws of this.clients.keys()) {
      this.safeSend(ws, payload);
    }
  }

  private sendRoomStateToSocket(ws: WebSocket, room: RoomRuntime, userId: string): void {
    if (ws.readyState !== ws.OPEN) return;
    this.safeSend(
      ws,
      JSON.stringify({
        type: 'room:state',
        room: this.buildSnapshot(room, userId),
      })
    );
  }

  private broadcastRoomState(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    this.enforceRoomVoiceEligibility(room);
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === roomId) {
        this.sendRoomStateToSocket(ws, room, client.userId);
      }
    }
  }

  // --- SERVER-AUTHORITATIVE WEBRTC VOICE SIGNALING ---

  private getUserVoicePermission(room: RoomRuntime, userId: string) {
    const seat = room.players.find((p) => p.userId === userId && !p.hasForfeited);
    const isSpectator = !seat && room.spectators.has(userId);
    const dbUser = seat && !seat.isBot ? getUserById(userId) : null;
    const isMutedByAdmin = Boolean(dbUser?.muted_until && dbUser.muted_until > Date.now());
    return evaluateVoicePermission({
      phase: room.phase,
      isSeated: Boolean(seat),
      isAlive: Boolean(seat?.isAlive),
      isSpectator,
      isMutedByAdmin,
    });
  }

  private getVoiceRoomMap(roomId: string): Map<string, VoicePeerRuntime> {
    let map = this.voiceParticipants.get(roomId);
    if (!map) {
      map = new Map();
      this.voiceParticipants.set(roomId, map);
    }
    return map;
  }

  private sendToUserInRoom(roomId: string, targetUserId: string, payload: unknown): void {
    const raw = JSON.stringify(payload);
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === roomId && client.userId === targetUserId) {
        this.safeSend(ws, raw);
      }
    }
  }

  private broadcastVoiceState(roomId: string): void {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const map = this.voiceParticipants.get(roomId);
    const peers = map
      ? Array.from(map.entries()).map(([userId, st]) => ({
          userId,
          micOn: st.micOn,
          speaking: st.speaking,
          level: st.level,
        }))
      : [];
    const payload = JSON.stringify({
      type: 'voice:peers-state',
      roomId,
      peers,
    });
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === roomId) {
        this.safeSend(ws, payload);
      }
    }
  }

  private removeUserFromVoice(roomId: string, userId: string, reason: string): void {
    const map = this.voiceParticipants.get(roomId);
    if (!map || !map.has(userId)) return;
    map.delete(userId);
    this.sendToUserInRoom(roomId, userId, {
      type: 'voice:force-disconnect',
      roomId,
      reason,
    });
    for (const peerId of map.keys()) {
      this.sendToUserInRoom(roomId, peerId, {
        type: 'voice:peer-left',
        roomId,
        userId,
      });
    }
    this.broadcastVoiceState(roomId);
  }

  private clearRoomVoice(roomId: string, reason: string): void {
    const map = this.voiceParticipants.get(roomId);
    if (!map || map.size === 0) return;
    const userIds = Array.from(map.keys());
    map.clear();
    for (const userId of userIds) {
      this.sendToUserInRoom(roomId, userId, {
        type: 'voice:force-disconnect',
        roomId,
        reason,
      });
    }
    this.broadcastVoiceState(roomId);
  }

  private enforceRoomVoiceEligibility(room: RoomRuntime): void {
    const map = this.voiceParticipants.get(room.id);
    if (!map || map.size === 0) return;
    for (const userId of Array.from(map.keys())) {
      const perm = this.getUserVoicePermission(room, userId);
      if (!perm.allowed) {
        this.removeUserFromVoice(room.id, userId, perm.reason || 'Ovozli kanal yopildi.');
      } else if (!perm.canSpeak) {
        const entry = map.get(userId);
        if (entry && (entry.micOn || entry.speaking)) {
          entry.micOn = false;
          entry.speaking = false;
          entry.level = 0;
          this.broadcastVoiceState(room.id);
        }
      }
    }
  }

  handleVoiceJoin(
    ws: WebSocket,
    userId: string,
    roomId: string
  ): { ok: true } | { ok: false; error: string } {
    const client = this.clients.get(ws);
    if (!client || client.userId !== userId || client.roomId !== roomId) {
      return { ok: false, error: 'Siz ushbu xonaga ulanmagansiz.' };
    }
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };

    const perm = this.getUserVoicePermission(room, userId);
    if (!perm.allowed) {
      return { ok: false, error: perm.reason || 'Ovozli chat ruxsat etilmagan.' };
    }

    const map = this.getVoiceRoomMap(roomId);
    const existingPeers = Array.from(map.keys()).filter((id) => id !== userId);
    map.set(userId, {
      micOn: false,
      speaking: false,
      level: 0,
      updatedAt: Date.now(),
    });

    this.safeSend(
      ws,
      JSON.stringify({
        type: 'voice:peers',
        roomId,
        peers: existingPeers,
        canSpeak: perm.canSpeak,
      })
    );

    for (const peerId of existingPeers) {
      this.sendToUserInRoom(roomId, peerId, {
        type: 'voice:peer-joined',
        roomId,
        userId,
      });
    }
    this.broadcastVoiceState(roomId);
    return { ok: true };
  }

  handleVoiceLeave(userId: string, roomId: string): void {
    this.removeUserFromVoice(roomId, userId, 'Ovozli chatdan chiqildi');
  }

  handleVoiceStateUpdate(
    userId: string,
    roomId: string,
    payload: { micOn?: unknown; speaking?: unknown; level?: unknown }
  ): { ok: true } | { ok: false; error: string } {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    const map = this.voiceParticipants.get(roomId);
    const entry = map?.get(userId);
    if (!entry) return { ok: false, error: 'Avval ovozli kanalga ulaning.' };

    const now = Date.now();
    if (now - entry.updatedAt < 90) {
      return { ok: true }; // Throttle high-frequency audio meter spam
    }

    const perm = this.getUserVoicePermission(room, userId);
    if (!perm.allowed) {
      this.removeUserFromVoice(roomId, userId, perm.reason);
      return { ok: false, error: perm.reason };
    }

    const nextMicOn = perm.canSpeak ? Boolean(payload.micOn) : false;
    const nextLevel = nextMicOn ? clampVoiceLevel(payload.level) : 0;
    const nextSpeaking = nextMicOn && (Boolean(payload.speaking) || nextLevel > 0.08);

    entry.micOn = nextMicOn;
    entry.speaking = nextSpeaking;
    entry.level = nextLevel;
    entry.updatedAt = now;

    this.broadcastVoiceState(roomId);
    return { ok: true };
  }

  handleVoiceSignal(
    ws: WebSocket,
    senderUserId: string,
    requestedRoomId: string,
    toUserId: string,
    kind: 'offer' | 'answer' | 'ice',
    payload: unknown
  ): { ok: true } | { ok: false; error: string } {
    const senderClient = this.clients.get(ws);
    if (!senderClient || senderClient.userId !== senderUserId) {
      return { ok: false, error: 'Sessiya tasdiqlanmadi.' };
    }
    const room = this.rooms.get(requestedRoomId);
    if (!room) return { ok: false, error: 'Xona topilmadi.' };
    if (!toUserId || toUserId === senderUserId) {
      return { ok: false, error: 'Noto‘g‘ri qabul qiluvchi.' };
    }

    const voiceMap = this.voiceParticipants.get(requestedRoomId);
    if (!voiceMap?.has(senderUserId) || !voiceMap?.has(toUserId)) {
      return { ok: false, error: 'Ikki tomon ham ovozli kanalda bo‘lishi kerak.' };
    }

    const targetClientRoom = Array.from(this.clients.values()).find(
      (c) => c.userId === toUserId && c.roomId === requestedRoomId
    )?.roomId ?? null;

    const check = validateVoiceSignalRelay({
      senderRoomId: senderClient.roomId,
      targetRoomId: targetClientRoom,
      requestedRoomId,
      senderPerm: this.getUserVoicePermission(room, senderUserId),
      targetPerm: this.getUserVoicePermission(room, toUserId),
      kind,
      payload,
    });
    if (!check.ok) return check;

    this.sendToUserInRoom(requestedRoomId, toUserId, {
      type: `voice:${kind}`,
      roomId: requestedRoomId,
      fromUserId: senderUserId,
      payload,
    });
    return { ok: true };
  }
}
