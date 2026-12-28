import 'dotenv/config';
import express from 'express';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import zlib from 'node:zlib';
import { WebSocketServer, type WebSocket } from 'ws';
import {
  authenticateTelegramUser,
  changeUserPassword,
  clearSessionCookie,
  confirmPasswordReset,
  inspectRequestSession,
  inspectRequestSessionWithPgFallback,
  issuePasswordResetCodeForUser,
  issueWsAuthToken,
  linkTelegramAccount,
  loginUser,
  normalizeEmail,
  registerUser,
  requestPasswordReset,
  requireAdmin,
  requireAuth,
  resolveSessionUser,
  resolveSessionUserWithPgFallback,
  revokeAllUserSessions,
  revokeSession,
  sanitizeAvatarId,
  saveCustomAvatarUpload,
  setSessionCookie,
  verifyWsAuthToken,
  verifyWsAuthTokenWithPgFallback,
  type AuthedRequest,
} from './server/auth';
import {
  adjustUserHeartsAdmin,
  adminCreateOrPromoteUser,
  adminDeleteUser,
  adminUpdateUser,
  AVATARS_DIR,
  changeUserUsernameAtomic,
  checkpointAndCloseDb,
  checkpointDb,
  COSMETIC_ASSETS_DIR,
  createNewsItem,
  createNotification,
  createReport,
  db,
  DB_PATH,
  deleteMatchLog,
  deleteNewsItem,
  deleteReport,
  getAdminAuditLogs,
  getAdminDashboardData,
  getAdminMatchLogs,
  getAppConfig,
  getDbAdminTelegramIds,
  getEnvAdminTelegramIds,
  getPlatformNumericConfig,
  getPublicPlatformStats,
  getStoredAsset,
  getUserByEmail,
  getUserById,
  getUserMatchHistory,
  getUserNotifications,
  getUserTransactions,
  getWinterThemeSettings,
  GIFT_ASSETS_DIR,
  listAdminTransactionsPaginated,
  listAdminUsersPaginated,
  listModerationRecords,
  listNewsItems,
  listReports,
  logAdminAction,
  mapAdminUserRow,
  mapUserRow,
  markAllNotificationsRead,
  markNotificationRead,
  parseTelegramIdList,
  resolveReport,
  sanitizeTelegramChannelUrl,
  setAppConfig,
  setDbAdminTelegramIds,
  setUserBanned,
  setUserMuted,
  updateNewsItem,
  updateUserProfileInfo,
  updateWinterThemeSettings,
  type DbUserRow,
} from './server/db';
import {
  checkPostgresHealth,
  flushPgChangesNow,
  hydrateActiveBattleForUserFromPg,
  hydrateBattleByIdFromPg,
  hydrateBattleByInviteTokenFromPg,
  hydrateFriendRequestByIdFromPg,
  hydrateUserByIdFromPg,
  hydrateUserByTelegramIdFromPg,
  hydrateUserFriendsFromPg,
  initPostgresSync,
  isPostgresRequiredInRuntime,
  isPostgresSyncActive,
  resolvePostgresConnectionString,
  schedulePgFlush,
  stopAndFlushPostgresSync,
} from './server/pgSync';
import { canActorViewTelegramPii } from './server/usernameRules';
import { createRateLimitMiddleware } from './server/rateLimit';
import {
  getFriendshipStatus,
  listUserFriends,
  respondToFriendRequest,
  sendFriendRequest,
} from './server/friends';
import { RoomManager } from './server/roomManager';
import {
  adminReviewHeartOrder,
  createHeartPackageAdmin,
  createHeartTopupOrder,
  createShopProductAdmin,
  deleteHeartPackageAdmin,
  deleteShopProductAdmin,
  equipTableTheme,
  getAdminReferralOverview,
  getAdminShopOverview,
  getLeaderboard,
  getPlayerDossier,
  getPublicBaseUrl,
  getUserHeartOrders,
  getUserInventory,
  getUserReferralSummary,
  getUserShopPurchases,
  getUserTableThemes,
  hashClientIp,
  listHeartPackages,
  listShopProducts,
  parseStartParam,
  purchaseShopProduct,
  purchaseTableTheme,
  setReferralRewardHearts,
  updateHeartPackageAdmin,
  updateShopProductAdmin,
  updateTableThemeAdmin,
} from './server/shopAndReferrals';
import {
  createHeartStarsInvoiceLink,
  initTelegramBotRuntime,
  resolveBotNewsConfig,
  validateTelegramWebAppUrl,
} from './server/telegramBot';
import {
  BonusScheduler,
  cancelScheduledBonus,
  createScheduledBonus,
  deleteScheduledBonus,
  executeBonusOccurrence,
  getAdminBonusesOverview,
  getBonusRunDetails,
  toggleScheduledBonus,
  updateScheduledBonus,
} from './server/bonuses';
import { buildVoiceConfigFromEnv } from './server/voiceRules';
import {
  BattleManager,
  createBattlePromoAdmin,
  createGiftCatalogItemAdmin,
  deleteBattlePromoAdmin,
  getBattleSettings,
  listGiftCatalog,
  resolveSafeBattleAssetPath,
  saveGiftUploadedAsset,
  softDeleteGiftCatalogItemAdmin,
  toggleBattlePromoAdmin,
  updateBattleSettings,
  updateGiftCatalogItemAdmin,
} from './server/battle';
import { buildShortInviteLink } from './server/shopAndReferrals';
import {
  adjustUserExpAdmin,
  adminGrantOrExtendVip,
  adminRevokeVip,
  createProfileCosmeticAdmin,
  createVipPlanAdmin,
  deleteLevelConfigAdmin,
  deleteProfileCosmeticAdmin,
  deleteVipPlanAdmin,
  equipCosmetic,
  expireAllExpiredVipsBatch,
  getAdminCosmeticsOverview,
  getAdminEconomyOverview,
  getAdminExpOverview,
  getAdminVipOverview,
  getHeartEconomySettings,
  getUserCosmeticsOverview,
  listVipPlans,
  purchaseVipPlan,
  refundOrphanEscrowsOnBoot,
  resolveSafeCosmeticAssetPath,
  saveCosmeticUploadedAsset,
  sendVipGiftToUser,
  unlockOrBuyCosmetic,
  updateHeartEconomySettings,
  updateProfileCosmeticAdmin,
  updateVipFeatureFlagsAdmin,
  updateVipPlanAdmin,
  upsertLevelConfigAdmin,
} from './server/economyVip';
import { isPresentInput, parseStrictInteger } from './src/utils/numberValidation';
import type {
  AdminOverview,
  AdminSettings,
  BattleGiftTier,
  BattleLeaderboardPeriod,
  BonusRecurrenceType,
  BonusTargetType,
  BotConfigSettings,
  CosmeticAccessType,
  CosmeticCategory,
  ShopItemType,
  VipTierId,
} from './src/game/types';

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  // Baseline security headers
  app.use((_req, res, next) => {
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
    next();
  });

  app.use(express.json({ limit: '512kb' }));

  const hasPostgresEnv = Boolean(resolvePostgresConnectionString());
  const postgresRequired = isPostgresRequiredInRuntime();
  let dbReady = !postgresRequired;
  let dbMode: 'postgres' | 'sqlite' = postgresRequired ? 'postgres' : 'sqlite';
  let dbInitError: string | null = null;
  let dbTargetLabel: string | null = null;
  let runtimeActivated = false;
  let serverListening = false;

  let roomManager!: RoomManager;
  let bonusScheduler!: BonusScheduler;
  let telegramBot!: ReturnType<typeof initTelegramBotRuntime>;
  let battleManager!: BattleManager;
  let vipExpiryTimer: ReturnType<typeof setInterval> | null = null;
  let pgRetryTimer: ReturnType<typeof setInterval> | null = null;

  const activateRuntimeServices = () => {
    if (runtimeActivated) return;
    runtimeActivated = true;
    roomManager = new RoomManager();
    refundOrphanEscrowsOnBoot(new Set(roomManager.listRooms(true).map((r) => r.id)));
    expireAllExpiredVipsBatch();
    vipExpiryTimer = setInterval(() => {
      try {
        expireAllExpiredVipsBatch();
      } catch {
        // Non-fatal periodic VIP expiry sweep
      }
    }, 60_000);
    roomManager.startLoop();
    bonusScheduler = new BonusScheduler({
      getOnlineUserIds: () => roomManager.getOnlineUserIds(),
      onUserBonusCredited: (userId, payload) => roomManager.notifyUserBonusReceived(userId, payload),
    });
    bonusScheduler.start(10_000);
    telegramBot = initTelegramBotRuntime();
    battleManager = new BattleManager({
      isUserOnline: (userId) => roomManager.isUserConnected(userId),
      emitBattleEvent: (battleId, ev) => roomManager.emitBattleEvent(battleId, ev),
      syncUser: (userId) => roomManager.syncUserProfile(userId),
      onInviteNotify: (info) => void telegramBot.notifyBattleInvite(info),
      onBattleStarted: (info) => void telegramBot.notifyBattleStartedToFriends(info),
      onMutation: () => schedulePgFlush(),
    });
    roomManager.setBattleLifecycleHooks(
      (userId) => battleManager.onUserConnected(userId),
      (userId) => battleManager.onUserDisconnected(userId)
    );
    telegramBot.setBattleManager(battleManager);
    battleManager.startLoop();
    if (serverListening) {
      void telegramBot.start();
    }
  };

  const tryInitDatabase = async (): Promise<boolean> => {
    if (!hasPostgresEnv && postgresRequired) {
      dbReady = false;
      dbMode = 'postgres';
      dbInitError =
        'Production muhitida DATABASE_URL (Prisma Postgres) sozlanmagan. Ma’lumotlar yo‘qolmasligi uchun bo‘sh SQLite rejimiga o‘tilmadi.';
      console.error(`[DB ERROR] ${dbInitError}`);
      return false;
    }
    try {
      const result = await initPostgresSync(db, DB_PATH);
      dbMode = result.dbMode;
      dbTargetLabel = result.target;
      dbInitError = null;
      dbReady = true;
      activateRuntimeServices();
      if (result.enabled) {
        console.log(
          `[DB READY] PostgreSQL active (${result.target}) | pgUsers=${result.pgUserCount} | localUsers=${result.sqliteUserCount}` +
            (result.migratedFromLocal
              ? ` | migrated local SQLite -> PostgreSQL (backup: ${result.backupPath})`
              : '')
        );
      } else {
        console.log(`[DB READY] Local SQLite active (${DB_PATH}) | users=${result.sqliteUserCount}`);
      }
      return true;
    } catch (err) {
      dbReady = false;
      dbInitError = err instanceof Error ? err.message : 'Database connection failed';
      console.error(`[DB ERROR] PostgreSQL initialization failed (fail-closed 503): ${dbInitError}`);
      return false;
    }
  };

  const initialOk = await tryInitDatabase();
  if (!initialOk && hasPostgresEnv) {
    pgRetryTimer = setInterval(() => {
      if (dbReady) {
        if (pgRetryTimer) {
          clearInterval(pgRetryTimer);
          pgRetryTimer = null;
        }
        return;
      }
      void tryInitDatabase().then((ok) => {
        if (ok && pgRetryTimer) {
          clearInterval(pgRetryTimer);
          pgRetryTimer = null;
        }
      });
    }, 5000);
    pgRetryTimer.unref?.();
  }

  // Fail-closed readiness gate + write-through flush on response finish
  app.use('/api', (req, res, next) => {
    if (req.path === '/health') {
      next();
      return;
    }
    if (!dbReady || !runtimeActivated) {
      res.status(503).json({
        error: 'Ma’lumotlar bazasi ulanmoqda. Iltimos, birozdan so‘ng qayta urinib ko‘ring.',
      });
      return;
    }
    res.on('finish', () => {
      schedulePgFlush();
    });
    next();
  });

  const server = http.createServer(app);
  // Use noServer + explicit pathname check so Vite dev HMR WebSockets are never intercepted
  const wss = new WebSocketServer({ noServer: true });

  server.on('upgrade', (req, socket, head) => {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      if (url.pathname === '/ws') {
        if (!dbReady || !runtimeActivated) {
          socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit('connection', ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });

  const wsAliveMap = new WeakMap<WebSocket, boolean>();
  const wsHeartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAliveMap.get(client) === false) {
        try {
          client.terminate();
        } catch {
          // Ignore terminate error
        }
        continue;
      }
      wsAliveMap.set(client, false);
      if (client.readyState === client.OPEN) {
        try {
          client.ping();
        } catch {
          // Ignore ping error
        }
      }
    }
  }, 20_000);
  wsHeartbeatTimer.unref?.();

  // WebSocket authentication, heartbeat & message dispatch
  wss.on('connection', (ws: WebSocket, req: http.IncomingMessage) => {
    wsAliveMap.set(ws, true);
    ws.on('pong', () => {
      wsAliveMap.set(ws, true);
    });

    const url = new URL(req.url || '/ws', `http://${req.headers.host || 'localhost'}`);
    const queryToken = url.searchParams.get('token');

    const handleAuthedMessage = async (userId: string, rawText: string) => {
      try {
        const msg = JSON.parse(rawText) as {
          type?: string;
          roomId?: string;
          battleId?: string | null;
          text?: string;
          toUserId?: string;
          payload?: unknown;
          micOn?: unknown;
          speaking?: unknown;
          level?: unknown;
          ts?: unknown;
        };
        if (msg.type === 'ping') {
          if (ws.readyState === ws.OPEN) {
            ws.send(
              JSON.stringify({
                type: 'pong',
                ts: typeof msg.ts === 'number' ? msg.ts : Date.now(),
                serverNow: Date.now(),
              })
            );
          }
          return;
        }
        if (msg.type === 'room:subscribe') {
          roomManager.subscribeToRoom(ws, msg.roomId ?? null);
        } else if (msg.type === 'battle:subscribe') {
          const targetBattleId = typeof msg.battleId === 'string' ? msg.battleId : null;
          const uid = roomManager.subscribeToBattle(ws, targetBattleId);
          if (targetBattleId && uid) {
            let snap = battleManager.buildSnapshot(targetBattleId, uid);
            if (!snap && isPostgresSyncActive()) {
              await hydrateBattleByIdFromPg(targetBattleId);
              snap = battleManager.buildSnapshot(targetBattleId, uid);
            }
            if (snap && ws.readyState === ws.OPEN) {
              ws.send(
                JSON.stringify({
                  type: 'battle:snapshot',
                  battleId: targetBattleId,
                  seq: snap.seq,
                  snapshot: snap,
                })
              );
            }
          }
        } else if (msg.type === 'chat:send' && msg.roomId && typeof msg.text === 'string') {
          const res = roomManager.sendChatMessage(userId, msg.roomId, msg.text);
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'error', error: res.error }));
          }
        } else if (msg.type === 'voice:join' && typeof msg.roomId === 'string') {
          const res = roomManager.handleVoiceJoin(ws, userId, msg.roomId);
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'voice:error', error: res.error }));
          }
        } else if (msg.type === 'voice:leave' && typeof msg.roomId === 'string') {
          roomManager.handleVoiceLeave(userId, msg.roomId);
        } else if (msg.type === 'voice:state' && typeof msg.roomId === 'string') {
          const res = roomManager.handleVoiceStateUpdate(userId, msg.roomId, {
            micOn: msg.micOn,
            speaking: msg.speaking,
            level: msg.level,
          });
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'voice:error', error: res.error }));
          }
        } else if (
          (msg.type === 'voice:offer' || msg.type === 'voice:answer' || msg.type === 'voice:ice') &&
          typeof msg.roomId === 'string' &&
          typeof msg.toUserId === 'string'
        ) {
          const kind = msg.type.slice(6) as 'offer' | 'answer' | 'ice';
          const res = roomManager.handleVoiceSignal(
            ws,
            userId,
            msg.roomId,
            msg.toUserId,
            kind,
            msg.payload
          );
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: 'voice:error', error: res.error }));
          }
        }
      } catch {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: 'error', error: 'Noto‘g‘ri xabar formati.' }));
        }
      }
    };

    const resolveSyncUser = () => {
      if (queryToken) {
        const u = resolveSessionUser(queryToken) ?? verifyWsAuthToken(queryToken);
        if (u) return u;
      }
      const inspection = inspectRequestSession(req as unknown as express.Request);
      return inspection.session?.user ?? null;
    };

    let authedUser = resolveSyncUser();
    let authPending = false;
    const queuedMessages: string[] = [];

    const finalizeAuthedSocket = (resolvedUserId: string) => {
      roomManager.registerClient(ws, resolvedUserId);
      while (queuedMessages.length > 0) {
        const nextRaw = queuedMessages.shift();
        if (nextRaw !== undefined) {
          void handleAuthedMessage(resolvedUserId, nextRaw);
        }
      }
    };

    ws.on('message', (raw) => {
      wsAliveMap.set(ws, true);
      const rawText = raw.toString();
      if (authPending) {
        if (queuedMessages.length < 25) {
          queuedMessages.push(rawText);
        }
        return;
      }
      if (!authedUser) return;
      void handleAuthedMessage(authedUser.id, rawText);
    });

    ws.on('close', () => {
      roomManager.unregisterClient(ws);
    });

    ws.on('error', () => {
      roomManager.unregisterClient(ws);
    });

    if (authedUser) {
      finalizeAuthedSocket(authedUser.id);
      return;
    }

    if (!isPostgresSyncActive()) {
      ws.close(4001, 'Avtorizatsiya talab qilinadi');
      return;
    }

    authPending = true;
    void (async () => {
      try {
        if (queryToken) {
          authedUser =
            (await resolveSessionUserWithPgFallback(queryToken)) ??
            (await verifyWsAuthTokenWithPgFallback(queryToken));
        }
        if (!authedUser) {
          const inspection = await inspectRequestSessionWithPgFallback(
            req as unknown as express.Request
          );
          authedUser = inspection.session?.user ?? null;
        }
      } catch {
        authedUser = null;
      } finally {
        authPending = false;
      }

      if (!authedUser || ws.readyState !== ws.OPEN) {
        if (ws.readyState === ws.OPEN || ws.readyState === ws.CONNECTING) {
          ws.close(4001, 'Avtorizatsiya talab qilinadi');
        }
        return;
      }
      finalizeAuthedSocket(authedUser.id);
    })();
  });

  const authRateLimit = createRateLimitMiddleware({
    bucket: 'auth',
    limit: 25,
    windowMs: 60_000,
  });

  const resetRateLimit = createRateLimitMiddleware({
    bucket: 'reset',
    limit: 8,
    windowMs: 5 * 60_000,
  });

  const webhookRateLimit = createRateLimitMiddleware({
    bucket: 'tg_webhook',
    limit: 120,
    windowMs: 60_000,
  });

  // --- TELEGRAM WEBHOOK & PUBLIC META ---
  app.post('/api/telegram/webhook', webhookRateLimit, (req, res) => {
    void telegramBot.webhookHandler(req, res);
  });

  const sanitizeAdminTgUsername = (raw?: string | null): string | null => {
    if (!raw || typeof raw !== 'string') return null;
    const cleaned = raw
      .trim()
      .replace(/^https?:\/\/(t\.me|telegram\.me)\//i, '')
      .replace(/^@+/, '')
      .split(/[/?#]/)[0]
      .trim();
    return /^[a-zA-Z0-9_]{5,32}$/.test(cleaned) ? cleaned : null;
  };

  const resolveAdminTelegramUsername = (): string | null => {
    const fromDb = sanitizeAdminTgUsername(getAppConfig('admin_telegram_username'));
    if (fromDb) return fromDb;
    const fromEnv = sanitizeAdminTgUsername(process.env.ADMIN_TELEGRAM_USERNAME);
    if (fromEnv) return fromEnv;
    const row = db
      .prepare(
        "SELECT telegram_username FROM users WHERE role = 'admin' AND telegram_username IS NOT NULL AND telegram_username != '' ORDER BY created_at ASC LIMIT 1"
      )
      .get() as { telegram_username: string } | undefined;
    return sanitizeAdminTgUsername(row?.telegram_username ?? null);
  };

  app.get('/api/telegram/config', (_req, res) => {
    const webAppCheck = validateTelegramWebAppUrl(telegramBot.config.webAppUrl);
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      botConfigured: Boolean(telegramBot.config.botToken),
      botUsername: telegramBot.config.botUsername || null,
      mode: telegramBot.mode,
      webAppUrlValid: webAppCheck.ok,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
    });
  });

  app.get('/api/news', (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      items: listNewsItems(false, 25),
    });
  });

  // --- HEALTH CHECK, VOICE CONFIG & PUBLIC STATS ---
  app.get('/api/health', async (_req, res) => {
    if (!dbReady || !runtimeActivated) {
      res.status(503).json({
        ok: false,
        ready: false,
        dbMode,
        postgresRequired,
        target: dbTargetLabel,
        error: dbInitError || 'Database is initializing',
      });
      return;
    }

    if (dbMode === 'postgres' || postgresRequired) {
      const pgHealth = await checkPostgresHealth();
      if (!pgHealth.ok) {
        res.status(503).json({
          ok: false,
          ready: false,
          dbMode: 'postgres',
          postgresRequired: true,
          target: pgHealth.target,
          database: pgHealth.database,
          tablesCount: pgHealth.tablesCount,
          missingTables: pgHealth.missingTables,
          latencyMs: pgHealth.latencyMs,
          error: pgHealth.error || 'PostgreSQL ulanishi yoki jadvallari tekshiruvdan o‘tmadi',
        });
        return;
      }
      res.json({
        ok: true,
        ready: true,
        dbMode: 'postgres',
        postgresRequired: true,
        target: pgHealth.target,
        database: pgHealth.database,
        tablesCount: pgHealth.tablesCount,
        requiredTablesPresent: true,
        usersCount: pgHealth.usersCount,
        latencyMs: pgHealth.latencyMs,
      });
      return;
    }

    try {
      const row = db.prepare('SELECT COUNT(*) AS c FROM users').get() as { c: number };
      res.json({
        ok: true,
        ready: true,
        dbMode: 'sqlite',
        postgresRequired: false,
        target: null,
        usersCount: row.c,
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        ready: false,
        dbMode: 'sqlite',
        postgresRequired: false,
        error: err instanceof Error ? err.message : 'SQLite check failed',
      });
    }
  });

  app.get('/api/voice/config', requireAuth, (_req, res) => {
    res.json(buildVoiceConfigFromEnv(process.env));
  });

  app.get('/api/theme', (_req, res) => {
    res.json({ winterTheme: getWinterThemeSettings() });
  });

  app.get('/api/public/stats', (_req, res) => {
    const stats = getPublicPlatformStats(
      roomManager.listRooms(false).length,
      roomManager.getOnlineUsersCount()
    );
    res.json({
      ...stats,
      winterTheme: getWinterThemeSettings(),
    });
  });

  app.get('/api/avatars/:fileName', (req, res) => {
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = path.resolve(AVATARS_DIR, safeName);
    if (resolved.startsWith(AVATARS_DIR + path.sep) && fs.existsSync(resolved)) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`avatars/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs.writeFileSync(resolved, stored.buffer);
    } catch {
      // Ephemeral disk fallback
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(stored.buffer);
  });

  app.get('/api/cosmetic-assets/:fileName', (req, res) => {
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!/^cosmetic-[a-zA-Z0-9_-]+\.(png|jpg|webp|svg|json)$/.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = resolveSafeCosmeticAssetPath(safeName);
    if (resolved) {
      const ext = path.extname(resolved).toLowerCase();
      const mimeMap: Record<string, string> = {
        '.png': 'image/png',
        '.jpg': 'image/jpeg',
        '.webp': 'image/webp',
        '.svg': 'image/svg+xml',
        '.json': 'application/json; charset=utf-8',
      };
      if (mimeMap[ext]) res.setHeader('Content-Type', mimeMap[ext]);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`cosmetic-assets/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs.writeFileSync(path.resolve(COSMETIC_ASSETS_DIR, safeName), stored.buffer);
    } catch {
      // Non-fatal cache write
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(stored.buffer);
  });

  // --- AUTH ROUTES (TELEGRAM ONLY) ---
  app.post('/api/auth/register', authRateLimit, (_req, res) => {
    res.status(403).json({
      error: 'Ro‘yxatdan o‘tish o‘chirilgan. Iltimos, faqat Telegram orqali kiring.',
    });
  });

  app.post('/api/auth/login', authRateLimit, (_req, res) => {
    res.status(403).json({
      error: 'Parol bilan kirish o‘chirilgan. Iltimos, faqat Telegram orqali kiring.',
    });
  });

  app.post('/api/auth/password-reset/request', resetRateLimit, (_req, res) => {
    res.status(403).json({
      error: 'Parol tiklash o‘chirilgan. Hisobingiz Telegram orqali himoyalangan.',
    });
  });

  app.post('/api/auth/password-reset/confirm', resetRateLimit, (_req, res) => {
    res.status(403).json({
      error: 'Parol tiklash o‘chirilgan. Hisobingiz Telegram orqali himoyalangan.',
    });
  });

  app.post('/api/auth/telegram', authRateLimit, async (req, res) => {
    const { initData, startParam, referralCode } = req.body ?? {};
    if (typeof initData !== 'string' || !initData) {
      res.status(400).json({ error: 'Telegram initData topilmadi.' });
      return;
    }
    if (isPostgresSyncActive()) {
      try {
        const params = new URLSearchParams(initData);
        const userJson = params.get('user');
        if (userJson) {
          const parsed = JSON.parse(userJson) as { id?: number | string };
          if (parsed?.id) {
            await hydrateUserByTelegramIdFromPg(String(parsed.id).trim());
          }
        }
      } catch {
        // Ignore malformed initData pre-check; verifyTelegramInitData handles strict verification below
      }
    }
    const parsedStart = parseStartParam(startParam);
    const resolvedRef =
      parsedStart?.type === 'referral'
        ? parsedStart.value
        : typeof referralCode === 'string'
          ? referralCode
          : null;
    const result = authenticateTelegramUser(initData, {
      referralCode: resolvedRef,
      clientIpHash: hashClientIp(req.ip),
    });
    if (!result.ok) {
      res.status(401).json({ error: result.error });
      return;
    }
    setSessionCookie(req, res, result.token);
    const activeRoom = roomManager.findUserActiveRoom(result.user.id);
    let activeBattle = battleManager.getActiveBattleForUser(result.user.id);
    if (!activeBattle && isPostgresSyncActive()) {
      await hydrateActiveBattleForUserFromPg(result.user.id);
      activeBattle = battleManager.getActiveBattleForUser(result.user.id);
    }
    if (
      result.isNewAccount &&
      result.referralOutcome?.applied &&
      result.referralOutcome.rewardHearts > 0 &&
      result.referralOutcome.referrerTelegramId &&
      result.referralOutcome.referredUsername
    ) {
      void telegramBot.notifyReferralReward({
        referrerTelegramId: result.referralOutcome.referrerTelegramId,
        referredUsername: result.referralOutcome.referredUsername,
        rewardAmount: result.referralOutcome.rewardHearts,
      });
    }
    schedulePgFlush();
    res.json({
      user: result.user,
      token: result.token,
      wsToken: issueWsAuthToken(result.user.id, result.token),
      isNewAccount: result.isNewAccount,
      activeRoomId: activeRoom?.id ?? null,
      activeBattleId: activeBattle?.id ?? null,
      battleEnabled: getBattleSettings().enabled,
    });
  });

  app.post('/api/auth/telegram/link', requireAuth, (req: AuthedRequest, res) => {
    const { initData } = req.body ?? {};
    if (typeof initData !== 'string' || !initData) {
      res.status(400).json({ error: 'Telegram initData topilmadi.' });
      return;
    }
    const result = linkTelegramAccount(req.user!.id, initData);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });

  app.post('/api/auth/logout', requireAuth, (req: AuthedRequest, res) => {
    if (req.authToken) revokeSession(req.authToken);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });

  app.post('/api/auth/sessions/revoke-all', requireAuth, (req: AuthedRequest, res) => {
    revokeAllUserSessions(req.user!.id, req.authToken);
    createNotification(
      req.user!.id,
      'info',
      'Boshqa sessiyalar yopildi',
      'Boshqa qurilmalardagi barcha faol sessiyalar yakunlandi.'
    );
    res.json({ ok: true });
  });

  app.get('/api/auth/me', async (req, res) => {
    const inspection = await inspectRequestSessionWithPgFallback(req);
    const sessionUser = inspection.session?.user ?? null;
    if (!sessionUser) {
      if (inspection.hadCookie && !inspection.hadBearer) {
        clearSessionCookie(req, res);
      }
      res.json({
        authenticated: false,
        user: null,
        activeRoomId: null,
      });
      return;
    }

    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(sessionUser.id);
    }
    const fresh = getUserById(sessionUser.id);
    if (!fresh) {
      if (inspection.hadCookie && !inspection.hadBearer) {
        clearSessionCookie(req, res);
      }
      res.json({
        authenticated: false,
        user: null,
        activeRoomId: null,
      });
      return;
    }

    if (inspection.session?.source === 'cookie' && inspection.session.hasDuplicateCookie) {
      setSessionCookie(req, res, inspection.session.token);
    }

    const activeRoom = roomManager.findUserActiveRoom(fresh.id);
    let activeBattle = battleManager.getActiveBattleForUser(fresh.id);
    if (!activeBattle && isPostgresSyncActive()) {
      await hydrateActiveBattleForUserFromPg(fresh.id);
      activeBattle = battleManager.getActiveBattleForUser(fresh.id);
    }
    const wsToken = inspection.session?.token
      ? issueWsAuthToken(fresh.id, inspection.session.token)
      : undefined;
    res.json({
      authenticated: true,
      user: mapUserRow(fresh),
      wsToken,
      activeRoomId: activeRoom?.id ?? null,
      activeBattleId: activeBattle?.id ?? null,
      battleEnabled: getBattleSettings().enabled,
    });
  });

  // --- PROFILE, SETTINGS & NOTIFICATIONS ---
  app.get('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user!.id);
    }
    const fresh = getUserById(req.user!.id);
    if (!fresh) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    res.json({
      user: mapUserRow(fresh),
      transactions: getUserTransactions(fresh.id),
      matches: getUserMatchHistory(fresh.id),
    });
  });

  app.patch('/api/profile', requireAuth, async (req: AuthedRequest, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user!.id, { force: true });
    }
    const { displayName, email, username } = req.body ?? {};
    let cleanDisplay: string | undefined;
    if (displayName !== undefined) {
      if (typeof displayName !== 'string' || displayName.trim().length < 2 || displayName.trim().length > 36) {
        res.status(400).json({ error: 'Ism 2–36 ta belgidan iborat bo‘lishi kerak.' });
        return;
      }
      cleanDisplay = displayName.trim();
    }

    let nextEmail: string | null | undefined;
    if (email !== undefined) {
      const check = normalizeEmail(email);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (check.email) {
        const owner = getUserByEmail(check.email);
        if (owner && owner.id !== req.user!.id) {
          res.status(400).json({ error: 'Bu email boshqa hisobga ulangan.' });
          return;
        }
      }
      nextEmail = check.email;
    }

    if (username !== undefined) {
      const usernameResult = changeUserUsernameAtomic(req.user!.id, username);
      if (!usernameResult.ok) {
        res.status(400).json({ error: usernameResult.error });
        return;
      }
    }

    const updated =
      cleanDisplay !== undefined || nextEmail !== undefined
        ? updateUserProfileInfo(req.user!.id, {
            displayName: cleanDisplay,
            email: nextEmail,
          })
        : (() => {
            const fresh = getUserById(req.user!.id);
            return fresh ? mapUserRow(fresh) : null;
          })();
    if (!updated) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }

    roomManager.syncPlayerIdentity(updated.id, updated.username, updated.displayName);
    await flushPgChangesNow().catch(() => {});
    res.json({ user: updated });
  });

  app.patch('/api/profile/avatar', requireAuth, async (req: AuthedRequest, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user!.id, { force: true });
    }
    const avatarId = sanitizeAvatarId(req.body?.avatarId);
    const updated = updateUserProfileInfo(req.user!.id, { avatarId, avatarUrl: null });
    if (!updated) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ user: updated });
  });

  app.post('/api/profile/avatar-upload', requireAuth, async (req: AuthedRequest, res) => {
    const dataUrl = req.body?.dataUrl;
    if (typeof dataUrl !== 'string') {
      res.status(400).json({ error: 'Rasm ma’lumoti yuborilmadi.' });
      return;
    }
    const result = saveCustomAvatarUpload(req.user!.id, dataUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ user: result.user });
  });

  app.post('/api/profile/password', requireAuth, (req: AuthedRequest, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof newPassword !== 'string') {
      res.status(400).json({ error: 'Yangi parol kiritilishi shart.' });
      return;
    }
    const result = changeUserPassword({
      userId: req.user!.id,
      currentPassword: typeof currentPassword === 'string' ? currentPassword : '',
      newPassword,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.get('/api/notifications', requireAuth, (req: AuthedRequest, res) => {
    res.json({ notifications: getUserNotifications(req.user!.id) });
  });

  app.post('/api/notifications/:id/read', requireAuth, (req: AuthedRequest, res) => {
    markNotificationRead(req.user!.id, String(req.params.id));
    res.json({ ok: true });
  });

  app.post('/api/notifications/read-all', requireAuth, (req: AuthedRequest, res) => {
    markAllNotificationsRead(req.user!.id);
    res.json({ ok: true });
  });

  // --- SHOP & INVENTORY ---
  const shopRateLimit = createRateLimitMiddleware({
    bucket: 'shop_purchase',
    limit: 15,
    windowMs: 60_000,
    keyFn: (req) => (req as AuthedRequest).user?.id || req.ip || 'anon',
  });

  app.get('/api/shop/products', requireAuth, (_req, res) => {
    res.json({ products: listShopProducts(false) });
  });

  app.get('/api/shop/inventory', requireAuth, (req: AuthedRequest, res) => {
    res.json({ inventory: getUserInventory(req.user!.id) });
  });

  app.get('/api/shop/purchases', requireAuth, (req: AuthedRequest, res) => {
    res.json({ purchases: getUserShopPurchases(req.user!.id) });
  });

  app.post('/api/shop/purchase', requireAuth, shopRateLimit, (req: AuthedRequest, res) => {
    const { productId, quantity, idempotencyKey } = req.body ?? {};
    if (typeof productId !== 'string' || !productId.trim()) {
      res.status(400).json({ error: 'Mahsulot tanlanishi shart.' });
      return;
    }
    let parsedQuantity = 1;
    if (quantity !== undefined) {
      const qVal = parseStrictInteger(quantity);
      if (qVal === null || qVal < 1 || qVal > 50) {
        res.status(400).json({ error: 'Miqdor 1 dan 50 gacha butun son bo‘lishi kerak.' });
        return;
      }
      parsedQuantity = qVal;
    }
    // Note: Price and balance are NEVER accepted from client
    const result = purchaseShopProduct({
      userId: req.user!.id,
      productId: productId.trim(),
      quantity: parsedQuantity,
      idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      duplicate: result.duplicate,
      purchase: result.purchase,
      user: result.user,
      inventory: result.inventory,
    });
  });

  app.get('/api/shop/heart-packages', requireAuth, (_req, res) => {
    res.json({
      packages: listHeartPackages(false),
      adminTelegramUsername: resolveAdminTelegramUsername(),
    });
  });

  app.get('/api/shop/heart-orders', requireAuth, (req: AuthedRequest, res) => {
    res.json({ orders: getUserHeartOrders(req.user!.id) });
  });

  app.post('/api/shop/hearts/order', requireAuth, shopRateLimit, (req: AuthedRequest, res) => {
    const { packageId, note } = req.body ?? {};
    if (typeof packageId !== 'string' || !packageId.trim()) {
      res.status(400).json({ error: 'Yurak to‘plami tanlanishi shart.' });
      return;
    }
    const result = createHeartTopupOrder({
      userId: req.user!.id,
      packageId: packageId.trim(),
      paymentMethod: 'manual_admin',
      note: typeof note === 'string' ? note : null,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ order: result.order, pkg: result.pkg });
  });

  app.post('/api/shop/hearts/stars-invoice', requireAuth, shopRateLimit, async (req: AuthedRequest, res) => {
    if (!telegramBot.bot) {
      res.status(400).json({ error: 'Telegram Stars to‘lovi uchun bot hozir faol emas.' });
      return;
    }
    const { packageId } = req.body ?? {};
    if (typeof packageId !== 'string' || !packageId.trim()) {
      res.status(400).json({ error: 'Yurak to‘plami tanlanishi shart.' });
      return;
    }
    const created = createHeartTopupOrder({
      userId: req.user!.id,
      packageId: packageId.trim(),
      paymentMethod: 'telegram_stars',
    });
    if (!created.ok) {
      res.status(400).json({ error: created.error });
      return;
    }
    try {
      const invoiceUrl = await createHeartStarsInvoiceLink(telegramBot, {
        orderId: created.order.id,
        userId: req.user!.id,
        title: created.pkg.title,
        description: `Qora Shahar klubi — hisobingizga +${created.pkg.heartsAmount} ❤️ qo‘shiladi.`,
        starsPrice: created.pkg.starsPrice,
      });
      res.json({ order: created.order, invoiceUrl });
    } catch {
      db.prepare("UPDATE heart_topup_orders SET status = 'rejected', admin_note = 'Invoice yaratilmadi' WHERE id = ?").run(
        created.order.id
      );
      res.status(502).json({ error: 'Telegram Stars hisob-fakturasini yaratib bo‘lmadi.' });
    }
  });

  app.get('/api/players/:userId/dossier', requireAuth, async (req: AuthedRequest, res) => {
    const targetId = String(req.params.userId || '').trim();
    if (!targetId) {
      res.status(400).json({ error: 'O‘yinchi ID si ko‘rsatilishi shart.' });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user!.id);
    }
    const avatarRaw = typeof req.query.avatarId === 'string' ? req.query.avatarId : undefined;
    const dossier = getPlayerDossier(targetId, {
      displayName: typeof req.query.displayName === 'string' ? req.query.displayName.slice(0, 48) : undefined,
      username: typeof req.query.username === 'string' ? req.query.username.slice(0, 48) : undefined,
      avatarId: avatarRaw ? sanitizeAvatarId(avatarRaw) : undefined,
      avatarUrl: null,
    });
    if (!dossier) {
      res.status(404).json({ error: 'O‘yinchi topilmadi.' });
      return;
    }
    const fsInfo = getFriendshipStatus(req.user!.id, targetId);
    res.json({
      dossier: {
        ...dossier,
        friendshipStatus: fsInfo.status,
        pendingRequestId: fsInfo.requestId,
      },
    });
  });

  // --- FRIENDSHIP SYSTEM (DO‘STLIK TIZIMI) ---
  app.get('/api/friends', requireAuth, async (req: AuthedRequest, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user!.id);
    }
    res.json(listUserFriends(req.user!.id));
  });

  app.post('/api/friends/request', requireAuth, shopRateLimit, async (req: AuthedRequest, res) => {
    const targetUserId = typeof req.body?.targetUserId === 'string' ? req.body.targetUserId.trim() : '';
    if (!targetUserId) {
      res.status(400).json({ error: 'O‘yinchi ID si ko‘rsatilishi shart.' });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user!.id);
    }
    const result = sendFriendRequest(req.user!.id, targetUserId);
    if (!result.ok) {
      const status = result.code === 'NOT_FOUND' ? 404 : result.code === 'ALREADY_FRIENDS' || result.code === 'ALREADY_PENDING' ? 409 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    void telegramBot.notifyFriendRequest(result.payload);
    res.json({
      ok: true,
      friendshipStatus: 'pending_outgoing',
      requestId: result.payload.requestId,
    });
  });

  app.post('/api/friends/requests/:requestId/respond', requireAuth, async (req: AuthedRequest, res) => {
    const requestId = String(req.params.requestId || '').trim();
    const action = req.body?.action === 'accept' ? 'accept' : req.body?.action === 'reject' ? 'reject' : null;
    if (!requestId || !action) {
      res.status(400).json({ error: 'Taklif ID va amal (accept/reject) ko‘rsatilishi shart.' });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateFriendRequestByIdFromPg(requestId);
    }
    const result = respondToFriendRequest(requestId, req.user!.id, action);
    if (!result.ok) {
      const status = result.code === 'FORBIDDEN' ? 403 : result.code === 'NOT_FOUND' ? 404 : 409;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    if (result.payload.action === 'accept') {
      void telegramBot.notifyFriendAccepted(result.payload);
    }
    res.json({
      ok: true,
      action: result.payload.action,
      friendshipStatus: result.payload.action === 'accept' ? 'friends' : 'none',
    });
  });

  // --- TABLE THEMES (STOL FONLARI) ---
  app.get('/api/table-themes', requireAuth, (req: AuthedRequest, res) => {
    res.json(getUserTableThemes(req.user!.id));
  });

  app.post('/api/table-themes/purchase', requireAuth, (req: AuthedRequest, res) => {
    const themeId = typeof req.body?.themeId === 'string' ? req.body.themeId.trim() : '';
    const equipNow = req.body?.equipNow !== false;
    const result = purchaseTableTheme({
      userId: req.user!.id,
      themeId,
      equipNow,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  app.post('/api/table-themes/equip', requireAuth, (req: AuthedRequest, res) => {
    const themeId = typeof req.body?.themeId === 'string' ? req.body.themeId.trim() : '';
    const result = equipTableTheme(req.user!.id, themeId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });

  // --- VIP MEMBERSHIP & PROFILE COSMETICS ---
  app.get('/api/vip/plans', requireAuth, (_req, res) => {
    res.json({
      plans: listVipPlans(false),
      economy: getHeartEconomySettings(),
    });
  });

  app.post('/api/vip/purchase', requireAuth, shopRateLimit, (req: AuthedRequest, res) => {
    const { planId, idempotencyKey } = req.body ?? {};
    if (typeof planId !== 'string' || !planId.trim()) {
      res.status(400).json({ error: 'VIP tarif tanlanishi shart.' });
      return;
    }
    const result = purchaseVipPlan(
      req.user!.id,
      planId.trim(),
      typeof idempotencyKey === 'string' ? idempotencyKey : undefined
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user!.id);
    res.json({ user: result.user, subscription: result.subscription });
  });

  app.post('/api/vip/gifts/send', requireAuth, shopRateLimit, (req: AuthedRequest, res) => {
    const { targetUsername, cosmeticId, message, idempotencyKey } = req.body ?? {};
    if (typeof targetUsername !== 'string' || typeof cosmeticId !== 'string') {
      res.status(400).json({ error: 'Qabul qiluvchi va sovg‘a tanlanishi shart.' });
      return;
    }
    const result = sendVipGiftToUser({
      senderId: req.user!.id,
      targetUsernameOrId: targetUsername,
      cosmeticId,
      message: typeof message === 'string' ? message : undefined,
      idempotencyKey: typeof idempotencyKey === 'string' ? idempotencyKey : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user!.id);
    const cleanTarget = targetUsername.trim().replace(/^@/, '');
    const targetRow = db
      .prepare('SELECT id FROM users WHERE id = ? OR username = ? COLLATE NOCASE')
      .get(cleanTarget, cleanTarget) as { id: string } | undefined;
    if (targetRow) roomManager.syncUserProfile(targetRow.id);
    res.json({ user: result.user });
  });

  app.get('/api/profile/cosmetics', requireAuth, (req: AuthedRequest, res) => {
    res.json(getUserCosmeticsOverview(req.user!.id));
  });

  app.post('/api/profile/cosmetics/unlock', requireAuth, shopRateLimit, (req: AuthedRequest, res) => {
    const cosmeticId = typeof req.body?.cosmeticId === 'string' ? req.body.cosmeticId.trim() : '';
    if (!cosmeticId) {
      res.status(400).json({ error: 'Bezak tanlanishi shart.' });
      return;
    }
    const result = unlockOrBuyCosmetic(req.user!.id, cosmeticId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user!.id);
    res.json({ user: result.user, cosmetic: result.cosmetic });
  });

  app.post('/api/profile/cosmetics/equip', requireAuth, (req: AuthedRequest, res) => {
    const category = typeof req.body?.category === 'string' ? (req.body.category as CosmeticCategory) : null;
    const cosmeticId =
      req.body?.cosmeticId === null || req.body?.cosmeticId === ''
        ? null
        : typeof req.body?.cosmeticId === 'string'
          ? req.body.cosmeticId.trim()
          : null;
    if (!category) {
      res.status(400).json({ error: 'Bezak kategoriyasi ko‘rsatilishi shart.' });
      return;
    }
    const result = equipCosmetic(req.user!.id, category, cosmeticId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user!.id);
    res.json({ user: result.user });
  });

  // --- WALL OF FAME (FAXR DEVORI) ---
  app.get('/api/leaderboard', requireAuth, (req: AuthedRequest, res) => {
    const periodRaw = typeof req.query.period === 'string' ? req.query.period : 'all';
    const factionRaw = typeof req.query.faction === 'string' ? req.query.faction : 'all';
    const period = periodRaw === 'week' || periodRaw === 'month' ? periodRaw : 'all';
    const faction = factionRaw === 'town' || factionRaw === 'mafia' ? factionRaw : 'all';
    res.json(
      getLeaderboard({
        period,
        faction,
        viewerUserId: req.user!.id,
        limit: 50,
      })
    );
  });

  // --- REFERRALS ---
  app.get('/api/referrals/me', requireAuth, (req: AuthedRequest, res) => {
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    res.json({
      referral: getUserReferralSummary(
        req.user!.id,
        baseUrl,
        telegramBot.config.botUsername
      ),
    });
  });

  // --- REPORTS ---
  const reportRateLimit = createRateLimitMiddleware({
    bucket: 'report',
    limit: 6,
    windowMs: 5 * 60_000,
    keyFn: (req) => (req as AuthedRequest).user?.id || req.ip || 'anon',
  });

  app.post('/api/reports', requireAuth, reportRateLimit, (req: AuthedRequest, res) => {
    const { targetUserId, roomId, reason, details } = req.body ?? {};
    if (typeof targetUserId !== 'string' || typeof reason !== 'string' || !reason.trim()) {
      res.status(400).json({ error: 'Shikoyat sababi va o‘yinchi ko‘rsatilishi shart.' });
      return;
    }
    if (targetUserId === req.user!.id) {
      res.status(400).json({ error: 'O‘zingiz ustingizdan shikoyat yubora olmaysiz.' });
      return;
    }
    if (!getUserById(targetUserId)) {
      res.status(404).json({ error: 'Ko‘rsatilgan foydalanuvchi topilmadi.' });
      return;
    }
    const report = createReport({
      roomId: typeof roomId === 'string' ? roomId : null,
      reporterId: req.user!.id,
      targetUserId,
      reason: reason.trim().slice(0, 80),
      details: typeof details === 'string' ? details.trim().slice(0, 400) : '',
    });
    res.json({ report });
  });

  // --- ROOMS & GAMEPLAY ---
  app.get('/api/rooms', requireAuth, (_req, res) => {
    res.json({ rooms: roomManager.listRooms() });
  });

  app.post('/api/rooms/quick-join', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.quickJoin(req.user!);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/join-code', requireAuth, (req: AuthedRequest, res) => {
    const code = typeof req.body?.code === 'string' ? req.body.code : '';
    const result = roomManager.joinByCode(req.user!, code);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/join-invite', requireAuth, (req: AuthedRequest, res) => {
    const token = typeof req.body?.token === 'string' ? req.body.token : '';
    const result = roomManager.joinByInviteToken(req.user!, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room, joinedAs: result.joinedAs });
  });

  app.post('/api/rooms', requireAuth, (req: AuthedRequest, res) => {
    const { name, maxPlayers, isPrivate } = req.body ?? {};
    if (typeof name !== 'string') {
      res.status(400).json({ error: 'Xona nomi kiritilishi shart.' });
      return;
    }
    const result = roomManager.createRoom(req.user!, {
      name,
      maxPlayers: Number(maxPlayers) || 8,
      isPrivate: Boolean(isPrivate),
      roomType: Boolean(isPrivate) ? 'private' : 'random',
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.get('/api/rooms/:id', requireAuth, (req: AuthedRequest, res) => {
    const snapshot = roomManager.getRoomSnapshot(String(req.params.id), req.user!.id);
    if (!snapshot) {
      res.status(404).json({ error: 'Xona topilmadi.' });
      return;
    }
    res.json({ room: snapshot });
  });

  app.post('/api/rooms/:id/join', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.joinRoom(req.user!, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/spectate', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.spectateRoom(req.user!, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/leave', requireAuth, (req: AuthedRequest, res) => {
    const forfeit = Boolean(req.body?.forfeit);
    const result = roomManager.leaveRoom(req.user!.id, String(req.params.id), forfeit);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.post('/api/rooms/:id/ready', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.toggleReady(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/start-vote', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.toggleStartVote(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/fill-bots', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.fillBotsForPractice(
      req.user!.id,
      String(req.params.id),
      Number(req.body?.targetCount) || 6
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/reset-lobby', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.resetLobbyAfterMatch(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/night-action', requireAuth, (req: AuthedRequest, res) => {
    const { targetId, secondaryTargetId } = req.body ?? {};
    if (typeof targetId !== 'string') {
      res.status(400).json({ error: 'Nishon tanlanishi shart.' });
      return;
    }
    const result = roomManager.submitNightAction(
      req.user!.id,
      String(req.params.id),
      targetId,
      typeof secondaryTargetId === 'string' ? secondaryTargetId : null
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/discussion-ready', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.toggleDiscussionReady(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/day-vote', requireAuth, (req: AuthedRequest, res) => {
    const { targetId } = req.body ?? {};
    if (typeof targetId !== 'string') {
      res.status(400).json({ error: 'Nomzod tanlanishi shart.' });
      return;
    }
    const result = roomManager.submitDayVote(req.user!.id, String(req.params.id), targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/confirm-vote', requireAuth, (req: AuthedRequest, res) => {
    const { choice } = req.body ?? {};
    if (choice !== 'yes' && choice !== 'no') {
      res.status(400).json({ error: 'Tanlov «yes» yoki «no» bo‘lishi kerak.' });
      return;
    }
    const result = roomManager.submitConfirmVote(req.user!.id, String(req.params.id), choice);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/last-words', requireAuth, (req: AuthedRequest, res) => {
    const { text } = req.body ?? {};
    if (typeof text !== 'string') {
      res.status(400).json({ error: 'Matn kiritilishi shart.' });
      return;
    }
    const result = roomManager.submitLastWords(req.user!.id, String(req.params.id), text);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });

  app.post('/api/rooms/:id/chat', requireAuth, (req: AuthedRequest, res) => {
    const { text } = req.body ?? {};
    if (typeof text !== 'string') {
      res.status(400).json({ error: 'Xabar kiritilishi shart.' });
      return;
    }
    const result = roomManager.sendChatMessage(req.user!.id, String(req.params.id), text);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ message: result.message });
  });

  app.post('/api/rooms/:id/protection', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.activateProtection(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room, remaining: result.remaining });
  });

  app.get('/api/rooms/:id/invite', requireAuth, (req: AuthedRequest, res) => {
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.getRoomInviteInfo(
      req.user!.id,
      String(req.params.id),
      baseUrl,
      telegramBot.config.botUsername
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ invite: result.invite });
  });

  app.post('/api/rooms/:id/invite/regenerate', requireAuth, (req: AuthedRequest, res) => {
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.regenerateRoomInvite(
      req.user!.id,
      String(req.params.id),
      baseUrl,
      telegramBot.config.botUsername
    );
    if (!result.ok) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({ invite: result.invite });
  });

  app.post('/api/rooms/:id/invite/revoke', requireAuth, (req: AuthedRequest, res) => {
    const result = roomManager.revokeRoomInvite(req.user!.id, String(req.params.id));
    if (!result.ok) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });

  app.patch('/api/rooms/:id/invite/settings', requireAuth, (req: AuthedRequest, res) => {
    const allowSpectators = Boolean(req.body?.allowSpectators);
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.setRoomAllowSpectators(
      req.user!.id,
      String(req.params.id),
      allowSpectators,
      baseUrl,
      telegramBot.config.botUsername
    );
    if (!result.ok) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({ invite: result.invite });
  });

  // --- LIVE BATTLE ROUTES ---
  app.get('/api/battle/assets/:fileName', (req, res) => {
    const safeName = path.basename(String(req.params.fileName || ''));
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|json)$/i.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = resolveSafeBattleAssetPath(safeName);
    if (resolved) {
      res.setHeader('Cache-Control', 'public, max-age=86400');
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`gift-assets/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs.writeFileSync(path.resolve(GIFT_ASSETS_DIR, safeName), stored.buffer);
    } catch {
      // Non-fatal cache write
    }
    res.setHeader('Content-Type', stored.mimeType);
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(stored.buffer);
  });

  app.get('/api/battle/config', requireAuth, (_req, res) => {
    res.json({
      settings: getBattleSettings(),
      gifts: listGiftCatalog(false, false),
    });
  });

  app.get('/api/battle/lobby', requireAuth, (req: AuthedRequest, res) => {
    const lobby = battleManager.listLobbyBattles(req.user!.id);
    const activeBattle = battleManager.getActiveBattleForUser(req.user!.id);
    res.json({
      ...lobby,
      activeBattle,
      settings: getBattleSettings(),
    });
  });

  app.get('/api/battle/candidates', requireAuth, (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    res.json({
      candidates: battleManager.listChallengerCandidates(req.user!.id, search),
    });
  });

  app.get('/api/battle/leaderboard', requireAuth, (req: AuthedRequest, res) => {
    const rawPeriod = typeof req.query.period === 'string' ? req.query.period : 'weekly';
    const period: BattleLeaderboardPeriod =
      rawPeriod === 'daily' || rawPeriod === 'weekly' || rawPeriod === 'monthly' || rawPeriod === 'all'
        ? rawPeriod
        : 'weekly';
    res.json(battleManager.getLeaderboard(period, req.user!.id));
  });

  app.get('/api/battle/my-stats', requireAuth, (req: AuthedRequest, res) => {
    res.json(battleManager.getUserBattleStats(req.user!.id));
  });

  const withBattleInviteUrl = <T extends { inviteToken: string }>(
    battle: T,
    req: express.Request
  ): T & { inviteUrl: string } => {
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const proto = (req.headers['x-forwarded-proto'] as string) || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const inviteUrl = buildShortInviteLink(
      'battle',
      battle.inviteToken,
      baseUrl,
      telegramBot.config.botUsername
    );
    return { ...battle, inviteUrl };
  };

  app.get('/api/battle/invite-token/:token', requireAuth, async (req, res) => {
    const token = String(req.params.token || '').trim();
    let battle = battleManager.getBattleByInviteToken(token);
    if (!battle && isPostgresSyncActive() && token) {
      await hydrateBattleByInviteTokenFromPg(token);
      battle = battleManager.getBattleByInviteToken(token);
    }
    if (!battle) {
      res.status(404).json({ error: 'Battle taklifi topilmadi.' });
      return;
    }
    res.json({ battle: withBattleInviteUrl(battle, req) });
  });

  app.post('/api/battle/queue/join', requireAuth, (req: AuthedRequest, res) => {
    const result = battleManager.joinMatchmakingQueue(req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    if (result.matched && result.battle) {
      res.json({ ...result, battle: withBattleInviteUrl(result.battle, req) });
      return;
    }
    res.json(result);
  });

  app.post('/api/battle/queue/leave', requireAuth, (req: AuthedRequest, res) => {
    battleManager.leaveMatchmakingQueue(req.user!.id);
    res.json({ ok: true });
  });

  app.post('/api/battle/create', requireAuth, async (req: AuthedRequest, res) => {
    const { targetUserId, durationSec } = req.body ?? {};
    const result = battleManager.createBattleInvite({
      challengerId: req.user!.id,
      targetUserId: typeof targetUserId === 'string' ? targetUserId : null,
      durationSec: durationSec !== undefined ? Number(durationSec) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    const enriched = withBattleInviteUrl(result.battle, req);
    res.json({ battle: enriched, inviteLink: enriched.inviteUrl });
  });

  app.post('/api/battle/:id/accept', requireAuth, async (req: AuthedRequest, res) => {
    const battleId = String(req.params.id);
    if (isPostgresSyncActive() && !battleManager.buildSnapshot(battleId, req.user!.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const result = battleManager.acceptBattleInvite(battleId, req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ battle: withBattleInviteUrl(result.battle, req) });
  });

  app.post('/api/battle/:id/reject', requireAuth, async (req: AuthedRequest, res) => {
    const result = battleManager.rejectBattleInvite(String(req.params.id), req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ ok: true });
  });

  app.post('/api/battle/:id/confirm', requireAuth, async (req: AuthedRequest, res) => {
    const result = battleManager.confirmBattleReady(String(req.params.id), req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ battle: withBattleInviteUrl(result.battle, req) });
  });

  app.post('/api/battle/:id/cancel', requireAuth, async (req: AuthedRequest, res) => {
    const result = battleManager.cancelBattleByUserOrAdmin(
      String(req.params.id),
      req.user!.id,
      req.user!.role === 'admin'
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({ ok: true });
  });

  app.post('/api/battle/:id/view/join', requireAuth, async (req: AuthedRequest, res) => {
    const battleId = String(req.params.id);
    if (isPostgresSyncActive() && !battleManager.buildSnapshot(battleId, req.user!.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const result = battleManager.joinAsViewer(battleId, req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    schedulePgFlush();
    res.json({ battle: withBattleInviteUrl(result.snapshot, req) });
  });

  app.post('/api/battle/:id/view/leave', requireAuth, (req: AuthedRequest, res) => {
    battleManager.leaveViewer(String(req.params.id), req.user!.id);
    schedulePgFlush();
    res.json({ ok: true });
  });

  app.get('/api/battle/:id', requireAuth, async (req: AuthedRequest, res) => {
    const battleId = String(req.params.id);
    let snap = battleManager.buildSnapshot(battleId, req.user!.id);
    if (!snap && isPostgresSyncActive()) {
      await hydrateBattleByIdFromPg(battleId);
      snap = battleManager.buildSnapshot(battleId, req.user!.id);
    }
    if (!snap) {
      res.status(404).json({ error: 'Battle topilmadi.' });
      return;
    }
    res.json({ battle: withBattleInviteUrl(snap, req) });
  });

  app.post('/api/battle/:id/gift', requireAuth, async (req: AuthedRequest, res) => {
    const { receiverId, giftId, idempotencyKey } = req.body ?? {};
    if (
      typeof receiverId !== 'string' ||
      typeof giftId !== 'string' ||
      typeof idempotencyKey !== 'string'
    ) {
      res.status(400).json({ error: 'Qabul qiluvchi, sovg‘a va idempotency kaliti majburiy.' });
      return;
    }
    const result = battleManager.sendBattleGift({
      battleId: String(req.params.id),
      senderId: req.user!.id,
      receiverId,
      giftId,
      idempotencyKey,
      clientSource: 'webapp',
    });
    if (!result.ok) {
      res.status(result.code === 'RATE_LIMIT' ? 429 : 400).json({
        error: result.error,
        code: result.code,
      });
      return;
    }
    await flushPgChangesNow().catch(() => {});
    res.json({
      duplicate: result.duplicate,
      giftEvent: result.giftEvent,
      newBalance: result.newBalance,
      battle: result.snapshot,
    });
  });

  // --- ADMIN ROUTES (STRICTLY PROTECTED, ZERO SELF-CLAIM) ---
  app.post('/api/admin/claim', (_req, res) => {
    res.status(403).json({ error: 'Ruxsat etilmagan.' });
  });

  const adminRouter = express.Router();
  adminRouter.use(requireAuth, requireAdmin);

  adminRouter.get('/dashboard', (_req, res) => {
    const allRooms = roomManager.listRooms(true);
    const data = getAdminDashboardData(allRooms, roomManager.getOnlineUsersCount());
    res.json(data);
  });

  adminRouter.get('/users', (req: AuthedRequest, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const statusRaw = typeof req.query.status === 'string' ? req.query.status : 'all';
    const status =
      statusRaw === 'active' ||
      statusRaw === 'banned' ||
      statusRaw === 'muted' ||
      statusRaw === 'admin'
        ? statusRaw
        : 'all';
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const canViewTelegramPii = canActorViewTelegramPii(req.user!);
    res.json({
      ...listAdminUsersPaginated({ search, status, page, limit, includeTelegramPii: canViewTelegramPii }),
      canViewTelegramPii,
    });
  });

  adminRouter.get('/games', (_req, res) => {
    res.json({ games: roomManager.listActiveGamesForAdmin() });
  });

  adminRouter.get('/rooms', (_req, res) => {
    res.json({ rooms: roomManager.listRooms(true) });
  });

  adminRouter.get('/transactions', (req, res) => {
    const search = typeof req.query.search === 'string' ? req.query.search : '';
    const typeRaw = typeof req.query.type === 'string' ? req.query.type : 'all';
    const type = typeRaw === 'in' || typeRaw === 'out' ? typeRaw : 'all';
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 25;
    res.json(listAdminTransactionsPaginated({ search, type, page, limit }));
  });

  adminRouter.get('/reports', (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    res.json({ reports: listReports(limit) });
  });

  adminRouter.get('/moderation', (_req, res) => {
    res.json(listModerationRecords());
  });

  adminRouter.get('/logs', (req, res) => {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 25;
    res.json({
      matches: getAdminMatchLogs({ page, limit }),
      auditLogs: getAdminAuditLogs(100),
    });
  });

  const buildBotConfigPayload = (): BotConfigSettings => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const webAppCheck = validateTelegramWebAppUrl(telegramBot.config.webAppUrl);
    return {
      adminTelegramIds: getDbAdminTelegramIds(),
      envAdminTelegramIds: getEnvAdminTelegramIds(),
      adminTelegramUsername: resolveAdminTelegramUsername(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      botWelcomeText: getAppConfig('bot_welcome_text') || '',
      botRulesText: getAppConfig('bot_rules_text') || '',
      botConfigured: Boolean(telegramBot.config.botToken),
      botMode: telegramBot.mode,
      botUsername: telegramBot.config.botUsername || null,
      webAppUrlValid: webAppCheck.ok,
    };
  };

  adminRouter.get('/settings', (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const settings: AdminSettings = {
      entryFeeHearts: getHeartEconomySettings().entryFeeHearts,
      minPlayers: 6,
      maxPlayersCap: 15,
      nightDurationSec: getPlatformNumericConfig('night_duration_sec', 60),
      nightFastFinishSec: 5,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      adminTelegramIds: getDbAdminTelegramIds(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      telegramBotConfigured: Boolean(telegramBot.config.botToken),
      telegramBotMode: telegramBot.mode,
      telegramBotUsername: telegramBot.config.botUsername || null,
      winterTheme: getWinterThemeSettings(),
    };
    res.json({ settings });
  });

  adminRouter.patch('/theme', (req: AuthedRequest, res) => {
    const { enabled, snowEnabled, snowIntensity } = req.body ?? {};
    const updates: {
      enabled?: boolean;
      snowEnabled?: boolean;
      snowIntensity?: 'low' | 'medium' | 'high';
    } = {};
    const changed: string[] = [];

    if (enabled !== undefined) {
      if (typeof enabled !== 'boolean') {
        res.status(400).json({ error: 'enabled boolean bo‘lishi kerak.' });
        return;
      }
      updates.enabled = enabled;
      changed.push(`qishki_rejim=${enabled ? 'ON' : 'OFF'}`);
    }
    if (snowEnabled !== undefined) {
      if (typeof snowEnabled !== 'boolean') {
        res.status(400).json({ error: 'snowEnabled boolean bo‘lishi kerak.' });
        return;
      }
      updates.snowEnabled = snowEnabled;
      changed.push(`qor=${snowEnabled ? 'ON' : 'OFF'}`);
    }
    if (snowIntensity !== undefined) {
      if (snowIntensity !== 'low' && snowIntensity !== 'medium' && snowIntensity !== 'high') {
        res.status(400).json({ error: 'Qor miqdori faqat low, medium yoki high bo‘lishi kerak.' });
        return;
      }
      updates.snowIntensity = snowIntensity;
      changed.push(`qor_miqdori=${snowIntensity}`);
    }

    const nextTheme = updateWinterThemeSettings(updates);
    if (changed.length > 0) {
      logAdminAction(req.user!.id, 'THEME_UPDATE', null, `Qishki dizayn yangilandi: ${changed.join(', ')}`);
      roomManager.broadcastSystemEvent({
        type: 'theme:winter-updated',
        winterTheme: nextTheme,
      });
    }
    res.json({ winterTheme: nextTheme });
  });

  adminRouter.patch('/settings', (req: AuthedRequest, res) => {
    const { entryFeeHearts, nightDurationSec, adminTelegramUsername, winterTheme } = req.body ?? {};
    const changed: string[] = [];
    if (entryFeeHearts !== undefined) {
      const val = parseStrictInteger(entryFeeHearts);
      if (val === null || val < 0 || val > 500) {
        res.status(400).json({ error: 'Kirish narxi 0–500 yurak oralig‘ida bo‘lishi kerak.' });
        return;
      }
      setAppConfig('entry_fee_hearts', String(val));
      changed.push(`kirish=${val}`);
    }
    if (nightDurationSec !== undefined) {
      const val = parseStrictInteger(nightDurationSec);
      if (val === null || val < 20 || val > 180) {
        res.status(400).json({ error: 'Tun davomiyligi 20–180 soniya oralig‘ida bo‘lishi kerak.' });
        return;
      }
      setAppConfig('night_duration_sec', String(val));
      changed.push(`tun=${val}s`);
    }
    if (adminTelegramUsername !== undefined) {
      const raw = typeof adminTelegramUsername === 'string' ? adminTelegramUsername.trim() : '';
      if (!raw) {
        setAppConfig('admin_telegram_username', '');
        changed.push('admin_tg=tozalandi');
      } else {
        const clean = sanitizeAdminTgUsername(raw);
        if (!clean) {
          res.status(400).json({ error: 'Admin Telegram username noto‘g‘ri (masalan: @admin_user).' });
          return;
        }
        setAppConfig('admin_telegram_username', clean);
        changed.push(`admin_tg=@${clean}`);
      }
    }
    let nextWinterTheme = getWinterThemeSettings();
    let winterChanged = false;
    if (winterTheme && typeof winterTheme === 'object') {
      const w = winterTheme as Record<string, unknown>;
      const wUpdates: {
        enabled?: boolean;
        snowEnabled?: boolean;
        snowIntensity?: 'low' | 'medium' | 'high';
      } = {};
      if (typeof w.enabled === 'boolean') {
        wUpdates.enabled = w.enabled;
        changed.push(`qishki_rejim=${w.enabled ? 'ON' : 'OFF'}`);
        winterChanged = true;
      }
      if (typeof w.snowEnabled === 'boolean') {
        wUpdates.snowEnabled = w.snowEnabled;
        changed.push(`qor=${w.snowEnabled ? 'ON' : 'OFF'}`);
        winterChanged = true;
      }
      if (w.snowIntensity === 'low' || w.snowIntensity === 'medium' || w.snowIntensity === 'high') {
        wUpdates.snowIntensity = w.snowIntensity;
        changed.push(`qor_miqdori=${w.snowIntensity}`);
        winterChanged = true;
      }
      nextWinterTheme = updateWinterThemeSettings(wUpdates);
    }
    if (changed.length > 0) {
      logAdminAction(req.user!.id, 'SETTINGS_UPDATE', null, `Sozlamalar yangilandi: ${changed.join(', ')}`);
    }
    if (winterChanged) {
      roomManager.broadcastSystemEvent({
        type: 'theme:winter-updated',
        winterTheme: nextWinterTheme,
      });
    }
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const settings: AdminSettings = {
      entryFeeHearts: getHeartEconomySettings().entryFeeHearts,
      minPlayers: 6,
      maxPlayersCap: 15,
      nightDurationSec: getPlatformNumericConfig('night_duration_sec', 60),
      nightFastFinishSec: 5,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      adminTelegramIds: getDbAdminTelegramIds(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      telegramBotConfigured: Boolean(telegramBot.config.botToken),
      telegramBotMode: telegramBot.mode,
      telegramBotUsername: telegramBot.config.botUsername || null,
      winterTheme: nextWinterTheme,
    };
    res.json({ settings });
  });

  // --- ADMIN BOT & NEWS MANAGEMENT ---
  adminRouter.get('/bot-config', (_req, res) => {
    res.json({ config: buildBotConfigPayload() });
  });

  adminRouter.patch('/bot-config', (req: AuthedRequest, res) => {
    const {
      adminTelegramIds,
      adminTelegramUsername,
      newsChannelUrl,
      newsChannelLabel,
      botWelcomeText,
      botRulesText,
    } = req.body ?? {};
    const changed: string[] = [];

    if (adminTelegramIds !== undefined) {
      const parsed = Array.isArray(adminTelegramIds)
        ? parseTelegramIdList(adminTelegramIds.map(String).join(','))
        : typeof adminTelegramIds === 'string'
          ? parseTelegramIdList(adminTelegramIds)
          : [];
      setDbAdminTelegramIds(parsed);
      changed.push(`admin_ids=${parsed.length}`);
    }

    if (adminTelegramUsername !== undefined) {
      const raw = typeof adminTelegramUsername === 'string' ? adminTelegramUsername.trim() : '';
      if (!raw) {
        setAppConfig('admin_telegram_username', '');
      } else {
        const clean = sanitizeAdminTgUsername(raw);
        if (!clean) {
          res.status(400).json({ error: 'Admin Telegram username noto‘g‘ri.' });
          return;
        }
        setAppConfig('admin_telegram_username', clean);
      }
      changed.push('admin_tg');
    }

    if (newsChannelUrl !== undefined) {
      const raw = typeof newsChannelUrl === 'string' ? newsChannelUrl.trim() : '';
      if (!raw) {
        setAppConfig('news_channel_url', '');
        changed.push('news_channel=tozalandi');
      } else {
        const clean = sanitizeTelegramChannelUrl(raw);
        if (!clean) {
          res.status(400).json({
            error: 'Yangiliklar kanali noto‘g‘ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews',
          });
          return;
        }
        setAppConfig('news_channel_url', clean);
        changed.push(`news_channel=${clean}`);
      }
    }

    if (newsChannelLabel !== undefined) {
      const cleanLabel =
        typeof newsChannelLabel === 'string' ? newsChannelLabel.trim().slice(0, 40) : '';
      setAppConfig('news_channel_label', cleanLabel || '📰 Yangiliklar');
      changed.push('news_label');
    }

    if (botWelcomeText !== undefined) {
      const cleanWelcome =
        typeof botWelcomeText === 'string' ? botWelcomeText.trim().slice(0, 1500) : '';
      setAppConfig('bot_welcome_text', cleanWelcome);
      changed.push('bot_welcome');
    }

    if (botRulesText !== undefined) {
      const cleanRules =
        typeof botRulesText === 'string' ? botRulesText.trim().slice(0, 2500) : '';
      setAppConfig('bot_rules_text', cleanRules);
      changed.push('bot_rules');
    }

    if (changed.length > 0) {
      logAdminAction(
        req.user!.id,
        'BOT_CONFIG_UPDATE',
        null,
        `Bot sozlamalari yangilandi: ${changed.join(', ')}`
      );
    }

    res.json({ config: buildBotConfigPayload() });
  });

  adminRouter.get('/news', (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      items: listNewsItems(true, 100),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
    });
  });

  adminRouter.post('/news', (req: AuthedRequest, res) => {
    const { title, body, channelUrl, isPublished } = req.body ?? {};
    if (typeof title !== 'string' || typeof body !== 'string') {
      res.status(400).json({ error: 'Sarlavha va matn kiritilishi shart.' });
      return;
    }
    const result = createNewsItem({
      title,
      body,
      channelUrl: typeof channelUrl === 'string' ? channelUrl : null,
      isPublished: isPublished !== false,
      createdBy: req.user!.id,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'NEWS_CREATE', result.item.id, `Yangilik: ${result.item.title}`);
    res.json({ item: result.item });
  });

  adminRouter.patch('/news/:id', (req: AuthedRequest, res) => {
    const { title, body, channelUrl, isPublished } = req.body ?? {};
    const result = updateNewsItem(String(req.params.id), {
      title: typeof title === 'string' ? title : undefined,
      body: typeof body === 'string' ? body : undefined,
      channelUrl: channelUrl !== undefined ? (typeof channelUrl === 'string' ? channelUrl : null) : undefined,
      isPublished: isPublished !== undefined ? Boolean(isPublished) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'NEWS_UPDATE', result.item.id, `Yangilik tahrirlandi: ${result.item.title}`);
    res.json({ item: result.item });
  });

  adminRouter.delete('/news/:id', (req: AuthedRequest, res) => {
    const ok = deleteNewsItem(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Yangilik topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'NEWS_DELETE', String(req.params.id), 'Yangilik o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.post('/bot/broadcast', async (req: AuthedRequest, res) => {
    const { title, body, includeNewsChannel } = req.body ?? {};
    if (typeof body !== 'string' || body.trim().length < 3) {
      res.status(400).json({ error: 'E’lon matni kamida 3 ta belgi bo‘lsin.' });
      return;
    }
    if (!telegramBot.config.botToken) {
      res.status(400).json({ error: 'Telegram bot tokeni ulanmagan.' });
      return;
    }
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const result = await telegramBot.broadcastAnnouncement({
      title: typeof title === 'string' ? title.slice(0, 100) : undefined,
      body: body.trim().slice(0, 2000),
      channelUrl: includeNewsChannel !== false ? newsUrl : null,
      channelLabel: newsLabel,
    });
    logAdminAction(
      req.user!.id,
      'BOT_BROADCAST',
      null,
      `Telegram xabarnoma: ${result.sent}/${result.total} yetkazildi`
    );
    res.json(result);
  });

  adminRouter.get('/overview', (req: AuthedRequest, res) => {
    const userRows = db
      .prepare('SELECT * FROM users ORDER BY created_at DESC LIMIT 120')
      .all() as DbUserRow[];
    const matchCount = (db.prepare('SELECT COUNT(*) as c FROM matches').get() as { c: number }).c;
    const totalHearts = (
      db.prepare('SELECT COALESCE(SUM(hearts), 0) as s FROM users').get() as { s: number }
    ).s;
    const recentMatches = db
      .prepare(
        'SELECT id, room_name as roomName, winner_team as winnerTeam, player_count as playerCount, ended_at as endedAt FROM matches ORDER BY ended_at DESC LIMIT 25'
      )
      .all() as AdminOverview['recentMatches'];
    const allRooms = roomManager.listRooms(true);
    const activeGames = allRooms.filter(
      (r) => r.phase !== 'lobby' && r.phase !== 'countdown' && r.phase !== 'ended'
    ).length;
    const reports = listReports(50);
    const openReports = reports.filter((r) => r.status === 'open').length;

    const overview: AdminOverview = {
      stats: {
        totalUsers: userRows.length,
        totalMatches: matchCount,
        activeRooms: allRooms.length,
        activeGames,
        totalHearts,
        openReports,
      },
      users: userRows.map((r) => mapAdminUserRow(r, canActorViewTelegramPii(req.user!))),
      rooms: allRooms,
      recentMatches,
      reports,
      auditLogs: getAdminAuditLogs(50),
    };

    res.json(overview);
  });

  // --- ADMIN USERS FULL CRUD ---
  adminRouter.post('/users', (req: AuthedRequest, res) => {
    const { telegramId, displayName, username, role, hearts, freeGamesLeft, rating } = req.body ?? {};
    if (typeof telegramId !== 'string' || !telegramId.trim()) {
      res.status(400).json({ error: 'Telegram ID kiritilishi shart.' });
      return;
    }
    const parsedHearts = isPresentInput(hearts) ? parseStrictInteger(hearts) : undefined;
    const parsedFreeGames = isPresentInput(freeGamesLeft) ? parseStrictInteger(freeGamesLeft) : undefined;
    const parsedRating = isPresentInput(rating) ? parseStrictInteger(rating) : undefined;
    if (parsedHearts === null || parsedFreeGames === null || parsedRating === null) {
      res.status(400).json({ error: 'Yuraklar, bepul o‘yinlar va reyting butun son bo‘lishi kerak.' });
      return;
    }
    const result = adminCreateOrPromoteUser({
      telegramId,
      displayName: typeof displayName === 'string' ? displayName : undefined,
      username: typeof username === 'string' ? username : undefined,
      role: role === 'admin' ? 'admin' : 'user',
      hearts: parsedHearts,
      freeGamesLeft: parsedFreeGames,
      rating: parsedRating,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const canViewTelegramPii = canActorViewTelegramPii(req.user!);
    const freshRow = getUserById(result.user.id);
    const responseUser = freshRow ? mapAdminUserRow(freshRow, canViewTelegramPii) : result.user;
    logAdminAction(
      req.user!.id,
      result.created ? 'USER_CREATE' : 'USER_PROMOTE',
      result.user.id,
      `@${result.user.username} (rol=${result.user.role})`
    );
    res.json({ user: responseUser, created: result.created });
  });

  adminRouter.patch('/users/:id', async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const canViewTelegramPii = canActorViewTelegramPii(req.user!);
    const { displayName, username, role, hearts, freeGamesLeft, rating, telegramId } = req.body ?? {};
    const parsedHearts = hearts !== undefined ? parseStrictInteger(hearts) : undefined;
    const parsedFreeGames = freeGamesLeft !== undefined ? parseStrictInteger(freeGamesLeft) : undefined;
    const parsedRating = rating !== undefined ? parseStrictInteger(rating) : undefined;
    if (parsedHearts === null || parsedFreeGames === null || parsedRating === null) {
      res.status(400).json({ error: 'Yuraklar, bepul o‘yinlar va reyting butun son bo‘lishi kerak.' });
      return;
    }
    const result = adminUpdateUser(targetId, req.user!.id, {
      displayName: typeof displayName === 'string' ? displayName : undefined,
      username: typeof username === 'string' ? username : undefined,
      role: role === 'admin' || role === 'user' ? role : undefined,
      hearts: parsedHearts,
      freeGamesLeft: parsedFreeGames,
      rating: parsedRating,
      telegramId:
        canViewTelegramPii && telegramId !== undefined
          ? telegramId === null
            ? null
            : String(telegramId)
          : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncPlayerIdentity(result.user.id, result.user.username, result.user.displayName);
    const freshRow = getUserById(result.user.id);
    const responseUser = freshRow ? mapAdminUserRow(freshRow, canViewTelegramPii) : result.user;
    logAdminAction(
      req.user!.id,
      'USER_UPDATE',
      targetId,
      `${result.user.username} (rol=${result.user.role}, ❤️=${result.user.hearts}, reyting=${result.user.rating})`
    );
    await flushPgChangesNow().catch(() => {});
    res.json({ user: responseUser });
  });

  adminRouter.delete('/users/:id', async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const result = adminDeleteUser(targetId, req.user!.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'USER_DELETE', targetId, `Foydalanuvchi o‘chirildi: @${result.username}`);
    await flushPgChangesNow().catch(() => {});
    res.json({ ok: true });
  });

  adminRouter.post('/users/:id/hearts', async (req: AuthedRequest, res) => {
    const amount = parseStrictInteger(req.body?.amount);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 120) : '';
    if (amount === null || amount === 0 || Math.abs(amount) > 50000) {
      res.status(400).json({ error: 'Yuraklar miqdori -50000 dan +50000 gacha butun son bo‘lishi kerak.' });
      return;
    }
    if (reason.length < 2) {
      res.status(400).json({ error: 'Sabab kamida 2 ta belgidan iborat bo‘lishi kerak.' });
      return;
    }
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const updated = adjustUserHeartsAdmin(targetId, amount, reason);
    if (!updated) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    logAdminAction(
      req.user!.id,
      'HEARTS_ADJUST',
      targetId,
      `${updated.username}: ${amount > 0 ? `+${amount}` : amount} ❤️ (${reason})`
    );
    await flushPgChangesNow().catch(() => {});
    res.json({ user: updated });
  });

  adminRouter.post('/users/:id/ban', async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    if (targetId === req.user!.id) {
      res.status(400).json({ error: 'O‘zingizni bloklay olmaysiz.' });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const isBanned = Boolean(req.body?.isBanned);
    const reason =
      typeof req.body?.reason === 'string' ? req.body.reason.trim().slice(0, 200) : null;
    const rawDuration = req.body?.durationMinutes;
    const durationMinutes =
      isPresentInput(rawDuration) ? parseStrictInteger(rawDuration) : null;
    if (isPresentInput(rawDuration) && (durationMinutes === null || durationMinutes < 0)) {
      res.status(400).json({ error: 'Blok muddati manfiy bo‘lmagan butun son bo‘lishi kerak.' });
      return;
    }

    const updated = setUserBanned(targetId, { isBanned, reason, durationMinutes });
    if (!updated) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    const durLabel =
      isBanned && durationMinutes && durationMinutes > 0 ? `${durationMinutes} daqiqa` : 'doimiy';
    logAdminAction(
      req.user!.id,
      isBanned ? 'USER_BAN' : 'USER_UNBAN',
      targetId,
      `${updated.username}: ${isBanned ? `bloklandi (${durLabel}${reason ? `, sabab: ${reason}` : ''})` : 'blokdan chiqarildi'}`
    );
    await flushPgChangesNow().catch(() => {});
    res.json({ ok: true, user: updated });
  });

  adminRouter.post('/users/:id/mute', async (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const rawMinutes = req.body?.minutes;
    const parsedMinutes = rawMinutes !== undefined ? parseStrictInteger(rawMinutes) : 0;
    if (parsedMinutes === null || parsedMinutes < 0) {
      res.status(400).json({ error: 'Mute muddati manfiy bo‘lmagan butun son bo‘lishi kerak.' });
      return;
    }
    const reason =
      typeof req.body?.reason === 'string' && req.body.reason.trim()
        ? req.body.reason.trim().slice(0, 200)
        : 'Suhbat qoidabuzarligi';
    const safeMinutes = parsedMinutes > 0 ? Math.min(parsedMinutes, 10080) : 0; // max 7 days
    const mutedUntil = safeMinutes > 0 ? Date.now() + safeMinutes * 60_000 : null;
    const updated = setUserMuted(targetId, mutedUntil, mutedUntil ? reason : null);
    if (!updated) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    createNotification(
      targetId,
      mutedUntil ? 'warning' : 'info',
      mutedUntil ? 'Chat cheklovi' : 'Chat cheklovi bekor qilindi',
      mutedUntil
        ? `Sizga ${safeMinutes} daqiqa muddatga suhbat cheklovi qo‘yildi. Sabab: ${reason}`
        : 'Endi stollarda suhbat yozishingiz mumkin.'
    );
    logAdminAction(
      req.user!.id,
      mutedUntil ? 'USER_MUTE' : 'USER_UNMUTE',
      targetId,
      `${updated.username}: ${mutedUntil ? `${safeMinutes} daqiqa mute (${reason})` : 'mute bekor qilindi'}`
    );
    await flushPgChangesNow().catch(() => {});
    res.json({ user: updated });
  });

  adminRouter.post('/users/:id/reset-token', (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const target = getUserById(targetId);
    if (!target) {
      res.status(404).json({ error: 'Foydalanuvchi topilmadi.' });
      return;
    }
    const code = issuePasswordResetCodeForUser(targetId);
    logAdminAction(
      req.user!.id,
      'ISSUE_RESET_CODE',
      targetId,
      `${target.username} uchun 15 daqiqalik tiklash kodi berildi`
    );
    res.json({ code, username: target.username, expiresMinutes: 15 });
  });

  adminRouter.post('/reports/:id', (req: AuthedRequest, res) => {
    const status = req.body?.status === 'dismissed' ? 'dismissed' : 'resolved';
    const note = typeof req.body?.adminNote === 'string' ? req.body.adminNote.trim().slice(0, 240) : '';
    const ok = resolveReport(String(req.params.id), status, note);
    if (!ok) {
      res.status(404).json({ error: 'Shikoyat topilmadi.' });
      return;
    }
    logAdminAction(
      req.user!.id,
      'REPORT_RESOLVE',
      String(req.params.id),
      `Shikoyat holati: ${status}${note ? ` (${note})` : ''}`
    );
    res.json({ ok: true });
  });

  adminRouter.delete('/reports/:id', (req: AuthedRequest, res) => {
    const ok = deleteReport(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Shikoyat topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'REPORT_DELETE', String(req.params.id), 'Shikoyat o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.delete('/matches/:id', (req: AuthedRequest, res) => {
    const ok = deleteMatchLog(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: 'Partiya logi topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'MATCH_LOG_DELETE', String(req.params.id), 'Partiya logi o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.post('/rooms', (req: AuthedRequest, res) => {
    const { name, maxPlayers, roomType, isPermanent } = req.body ?? {};
    if (typeof name !== 'string') {
      res.status(400).json({ error: 'Xona nomi kiritilishi shart.' });
      return;
    }
    const parsedMax = isPresentInput(maxPlayers) ? parseStrictInteger(maxPlayers) : 8;
    if (parsedMax === null) {
      res.status(400).json({ error: 'Maksimal o‘yinchilar soni butun son bo‘lishi kerak.' });
      return;
    }
    const result = roomManager.adminCreateRoom({
      name,
      maxPlayers: parsedMax,
      roomType: roomType === 'private' ? 'private' : 'random',
      isPermanent: Boolean(isPermanent),
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'ROOM_CREATE', result.room.id, `Yangi xona: ${result.room.name}`);
    res.json({ room: result.room });
  });

  adminRouter.patch('/rooms/:id', (req: AuthedRequest, res) => {
    const roomId = String(req.params.id);
    const { name, maxPlayers, isPrivate } = req.body ?? {};
    const parsedMax = maxPlayers !== undefined ? parseStrictInteger(maxPlayers) : undefined;
    if (parsedMax === null) {
      res.status(400).json({ error: 'Maksimal o‘yinchilar soni butun son bo‘lishi kerak.' });
      return;
    }
    const result = roomManager.adminUpdateRoom(roomId, {
      name: typeof name === 'string' ? name : undefined,
      maxPlayers: parsedMax,
      isPrivate: isPrivate !== undefined ? Boolean(isPrivate) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'ROOM_UPDATE', roomId, `Xona tahrirlandi: ${result.room.name}`);
    res.json({ room: result.room });
  });

  adminRouter.post('/rooms/:id/close', (req: AuthedRequest, res) => {
    const roomId = String(req.params.id);
    const closed = roomManager.adminCloseRoom(roomId);
    if (!closed) {
      res.status(404).json({ error: 'Xona topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'ROOM_CLOSE', roomId, `Xona yopildi / tozalandi`);
    res.json({ ok: true });
  });

  // --- ADMIN SHOP MANAGEMENT ---
  adminRouter.get('/shop', (_req, res) => {
    res.json(getAdminShopOverview());
  });

  adminRouter.post('/shop/products', (req: AuthedRequest, res) => {
    const { slug, name, description, itemType, priceHearts, isActive } = req.body ?? {};
    if (typeof slug !== 'string' || typeof name !== 'string') {
      res.status(400).json({ error: 'Slug va mahsulot nomi kiritilishi shart.' });
      return;
    }
    const parsedPrice = parseStrictInteger(priceHearts);
    if (parsedPrice === null) {
      res.status(400).json({ error: 'Mahsulot narxi butun son bo‘lishi kerak.' });
      return;
    }
    const safeItemType: ShopItemType =
      itemType === 'protection' || itemType === 'documents' || itemType === 'active_role'
        ? itemType
        : 'other';
    const result = createShopProductAdmin({
      slug,
      name,
      description: typeof description === 'string' ? description : '',
      itemType: safeItemType,
      priceHearts: parsedPrice,
      isActive: isActive !== false,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'SHOP_PRODUCT_CREATE',
      result.product.id,
      `${result.product.name} (${result.product.priceHearts} ❤️)`
    );
    res.json({ product: result.product });
  });

  adminRouter.patch('/shop/products/:id', (req: AuthedRequest, res) => {
    const productId = String(req.params.id);
    const { name, description, priceHearts, isActive } = req.body ?? {};
    const parsedPrice = priceHearts !== undefined ? parseStrictInteger(priceHearts) : undefined;
    if (parsedPrice === null) {
      res.status(400).json({ error: 'Mahsulot narxi butun son bo‘lishi kerak.' });
      return;
    }
    const result = updateShopProductAdmin(productId, {
      name: typeof name === 'string' ? name : undefined,
      description: typeof description === 'string' ? description : undefined,
      priceHearts: parsedPrice,
      isActive: isActive !== undefined ? Boolean(isActive) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'SHOP_PRODUCT_UPDATE',
      productId,
      `${result.product.name}: narx=${result.product.priceHearts} ❤️, faol=${result.product.isActive ? 'ha' : 'yo‘q'}`
    );
    res.json({ product: result.product });
  });

  adminRouter.delete('/shop/products/:id', (req: AuthedRequest, res) => {
    const productId = String(req.params.id);
    const result = deleteShopProductAdmin(productId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'SHOP_PRODUCT_DELETE', productId, 'Do‘kon mahsuloti o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.post('/shop/heart-packages', (req: AuthedRequest, res) => {
    const { slug, title, heartsAmount, bonusLabel, starsPrice, uzsPrice, sortOrder, isActive } =
      req.body ?? {};
    if (typeof title !== 'string') {
      res.status(400).json({ error: 'To‘plam nomi kiritilishi shart.' });
      return;
    }
    const parsedHearts = parseStrictInteger(heartsAmount);
    const parsedStars = parseStrictInteger(starsPrice);
    const parsedUzs = parseStrictInteger(uzsPrice);
    const parsedSort = isPresentInput(sortOrder) ? parseStrictInteger(sortOrder) : undefined;
    if (parsedHearts === null || parsedStars === null || parsedUzs === null || parsedSort === null) {
      res.status(400).json({ error: 'Yurak soni, Stars va so‘m narxlari butun son bo‘lishi kerak.' });
      return;
    }
    const result = createHeartPackageAdmin({
      slug: typeof slug === 'string' ? slug : undefined,
      title,
      heartsAmount: parsedHearts,
      bonusLabel: typeof bonusLabel === 'string' ? bonusLabel : null,
      starsPrice: parsedStars,
      uzsPrice: parsedUzs,
      sortOrder: parsedSort,
      isActive: isActive !== false,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'HEART_PACKAGE_CREATE',
      result.package.id,
      `${result.package.title} (${result.package.heartsAmount} ❤️)`
    );
    res.json({ package: result.package });
  });

  adminRouter.patch('/shop/heart-packages/:id', (req: AuthedRequest, res) => {
    const packageId = String(req.params.id);
    const { title, heartsAmount, bonusLabel, starsPrice, uzsPrice, sortOrder, isActive } =
      req.body ?? {};
    const parsedHearts = heartsAmount !== undefined ? parseStrictInteger(heartsAmount) : undefined;
    const parsedStars = starsPrice !== undefined ? parseStrictInteger(starsPrice) : undefined;
    const parsedUzs = uzsPrice !== undefined ? parseStrictInteger(uzsPrice) : undefined;
    const parsedSort = sortOrder !== undefined ? parseStrictInteger(sortOrder) : undefined;
    if (parsedHearts === null || parsedStars === null || parsedUzs === null || parsedSort === null) {
      res.status(400).json({ error: 'Yurak soni, Stars va so‘m narxlari butun son bo‘lishi kerak.' });
      return;
    }
    const result = updateHeartPackageAdmin(packageId, {
      title: typeof title === 'string' ? title : undefined,
      heartsAmount: parsedHearts,
      bonusLabel:
        bonusLabel !== undefined ? (typeof bonusLabel === 'string' ? bonusLabel : null) : undefined,
      starsPrice: parsedStars,
      uzsPrice: parsedUzs,
      sortOrder: parsedSort,
      isActive: isActive !== undefined ? Boolean(isActive) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'HEART_PACKAGE_UPDATE',
      packageId,
      `${result.package.title}: ${result.package.heartsAmount} ❤️ (${result.package.uzsPrice} so‘m / ${result.package.starsPrice} Stars)`
    );
    res.json({ package: result.package });
  });

  adminRouter.delete('/shop/heart-packages/:id', (req: AuthedRequest, res) => {
    const packageId = String(req.params.id);
    const result = deleteHeartPackageAdmin(packageId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'HEART_PACKAGE_DELETE', packageId, 'Yurak to‘plami o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.patch('/shop/table-themes/:id', (req: AuthedRequest, res) => {
    const themeId = String(req.params.id);
    const { name, description, priceHearts } = req.body ?? {};
    const parsedPrice = priceHearts !== undefined ? parseStrictInteger(priceHearts) : undefined;
    if (parsedPrice === null) {
      res.status(400).json({ error: 'Stol foni narxi butun son bo‘lishi kerak.' });
      return;
    }
    const result = updateTableThemeAdmin(themeId, {
      name: typeof name === 'string' ? name : undefined,
      description: typeof description === 'string' ? description : undefined,
      priceHearts: parsedPrice,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'TABLE_THEME_UPDATE',
      themeId,
      `${result.theme.name}: ${result.theme.priceHearts} ❤️`
    );
    res.json({ theme: result.theme });
  });

  adminRouter.post('/shop/heart-orders/:id/review', (req: AuthedRequest, res) => {
    const orderId = String(req.params.id);
    const action = req.body?.action;
    if (action !== 'approve' && action !== 'reject') {
      res.status(400).json({ error: 'Harakat «approve» yoki «reject» bo‘lishi kerak.' });
      return;
    }
    const adminNote = typeof req.body?.adminNote === 'string' ? req.body.adminNote : undefined;
    const result = adminReviewHeartOrder({ orderId, action, adminNote });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      action === 'approve' ? 'HEARTS_TOPUP_APPROVE' : 'HEARTS_TOPUP_REJECT',
      result.order.userId,
      `${result.order.packageTitle} (+${result.order.heartsAmount} ❤️): ${action}${adminNote ? ` (${adminNote})` : ''}`
    );
    res.json({ order: result.order, user: result.updatedUser });
  });

  // --- ADMIN REFERRAL MANAGEMENT ---
  adminRouter.get('/referrals', (_req, res) => {
    res.json(getAdminReferralOverview());
  });

  adminRouter.patch('/referrals/settings', (req: AuthedRequest, res) => {
    const raw = req.body?.rewardHeartsPerInvite;
    const parsed = parseStrictInteger(raw);
    if (parsed === null || parsed < 0 || parsed > 1000) {
      res.status(400).json({ error: 'Taklif mukofoti 0 dan 1000 yurakkacha bo‘lishi kerak.' });
      return;
    }
    const saved = setReferralRewardHearts(parsed);
    logAdminAction(
      req.user!.id,
      'REFERRAL_SETTINGS_UPDATE',
      null,
      `Referral mukofoti: ${saved} ❤️`
    );
    res.json({ rewardHeartsPerInvite: saved });
  });

  // --- ADMIN SCHEDULED BONUSES ---
  adminRouter.get('/bonuses', (_req, res) => {
    res.json(getAdminBonusesOverview(roomManager.getOnlineUserIds()));
  });

  adminRouter.get('/bonuses/runs/:runId', (req, res) => {
    const details = getBonusRunDetails(String(req.params.runId));
    if (!details) {
      res.status(404).json({ error: 'Bonus tarqatish yozuvi topilmadi.' });
      return;
    }
    res.json(details);
  });

  adminRouter.post('/bonuses', (req: AuthedRequest, res) => {
    const {
      title,
      amount,
      targetType,
      targetUserIds,
      recurrenceType,
      scheduledDate,
      scheduledTime,
      recurrenceWeekday,
      recurrenceMonthDay,
      message,
      isEnabled,
    } = req.body ?? {};

    if (typeof title !== 'string') {
      res.status(400).json({ error: 'Bonus nomi kiritilishi shart.' });
      return;
    }
    const parsedAmount = parseStrictInteger(amount);
    if (parsedAmount === null) {
      res.status(400).json({ error: 'Bonus miqdori butun son bo‘lishi kerak.' });
      return;
    }
    if (typeof scheduledTime !== 'string') {
      res.status(400).json({ error: 'Bonus beriladigan vaqt kiritilishi shart.' });
      return;
    }

    const safeTarget: BonusTargetType =
      targetType === 'online' || targetType === 'group' ? targetType : 'all';
    const safeRecurrence: BonusRecurrenceType =
      recurrenceType === 'daily' ||
      recurrenceType === 'weekly' ||
      recurrenceType === 'monthly'
        ? recurrenceType
        : 'once';

    const result = createScheduledBonus(
      {
        title,
        amount: parsedAmount,
        targetType: safeTarget,
        targetUserIds: Array.isArray(targetUserIds) ? targetUserIds : undefined,
        recurrenceType: safeRecurrence,
        scheduledDate: typeof scheduledDate === 'string' ? scheduledDate : undefined,
        scheduledTime,
        recurrenceWeekday:
          recurrenceWeekday !== undefined && recurrenceWeekday !== null
            ? Number(recurrenceWeekday)
            : null,
        recurrenceMonthDay:
          recurrenceMonthDay !== undefined && recurrenceMonthDay !== null
            ? Number(recurrenceMonthDay)
            : null,
        message: typeof message === 'string' ? message : null,
        isEnabled: isEnabled !== false,
      },
      req.user!.id
    );

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BONUS_CREATE',
      result.bonus.id,
      `${result.bonus.title}: ${result.bonus.amount} ❤️ (${result.bonus.targetType}, ${result.bonus.recurrenceType}, ${result.bonus.scheduledDate} ${result.bonus.scheduledTime})`
    );
    res.json({ bonus: result.bonus });
  });

  adminRouter.patch('/bonuses/:id', (req: AuthedRequest, res) => {
    const bonusId = String(req.params.id);
    const {
      title,
      amount,
      targetType,
      targetUserIds,
      recurrenceType,
      scheduledDate,
      scheduledTime,
      recurrenceWeekday,
      recurrenceMonthDay,
      message,
      isEnabled,
    } = req.body ?? {};

    const parsedAmount = amount !== undefined ? parseStrictInteger(amount) : undefined;
    if (parsedAmount === null) {
      res.status(400).json({ error: 'Bonus miqdori butun son bo‘lishi kerak.' });
      return;
    }

    const result = updateScheduledBonus(bonusId, {
      title: typeof title === 'string' ? title : undefined,
      amount: parsedAmount,
      targetType:
        targetType === 'all' || targetType === 'online' || targetType === 'group'
          ? targetType
          : undefined,
      targetUserIds: Array.isArray(targetUserIds) ? targetUserIds : undefined,
      recurrenceType:
        recurrenceType === 'once' ||
        recurrenceType === 'daily' ||
        recurrenceType === 'weekly' ||
        recurrenceType === 'monthly'
          ? recurrenceType
          : undefined,
      scheduledDate: typeof scheduledDate === 'string' ? scheduledDate : undefined,
      scheduledTime: typeof scheduledTime === 'string' ? scheduledTime : undefined,
      recurrenceWeekday:
        recurrenceWeekday !== undefined
          ? recurrenceWeekday === null
            ? null
            : Number(recurrenceWeekday)
          : undefined,
      recurrenceMonthDay:
        recurrenceMonthDay !== undefined
          ? recurrenceMonthDay === null
            ? null
            : Number(recurrenceMonthDay)
          : undefined,
      message: message !== undefined ? (typeof message === 'string' ? message : null) : undefined,
      isEnabled: isEnabled !== undefined ? Boolean(isEnabled) : undefined,
    });

    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BONUS_UPDATE',
      bonusId,
      `${result.bonus.title}: ${result.bonus.amount} ❤️ (${result.bonus.scheduledDate} ${result.bonus.scheduledTime})`
    );
    res.json({ bonus: result.bonus });
  });

  adminRouter.post('/bonuses/:id/toggle', (req: AuthedRequest, res) => {
    const bonusId = String(req.params.id);
    const isEnabled =
      req.body?.isEnabled !== undefined ? Boolean(req.body.isEnabled) : undefined;
    const result = toggleScheduledBonus(bonusId, isEnabled);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BONUS_TOGGLE',
      bonusId,
      `${result.bonus.title}: ${result.bonus.isEnabled ? 'yoqildi' : 'vaqtincha to‘xtatildi'}`
    );
    res.json({ bonus: result.bonus });
  });

  adminRouter.post('/bonuses/:id/cancel', (req: AuthedRequest, res) => {
    const bonusId = String(req.params.id);
    const result = cancelScheduledBonus(bonusId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'BONUS_CANCEL', bonusId, `${result.bonus.title} bekor qilindi`);
    res.json({ bonus: result.bonus });
  });

  adminRouter.post('/bonuses/:id/run-now', (req: AuthedRequest, res) => {
    const bonusId = String(req.params.id);
    const execRes = executeBonusOccurrence({
      bonusId,
      getOnlineUserIds: () => roomManager.getOnlineUserIds(),
      onUserBonusCredited: (userId, payload) => roomManager.notifyUserBonusReceived(userId, payload),
      manualNow: true,
    });
    if (!execRes.executed) {
      res.status(400).json({
        error:
          execRes.reason === 'not_found'
            ? 'Bonus topilmadi.'
            : execRes.reason === 'already_executed'
              ? 'Bu bonus allaqachon tarqatilgan.'
              : 'Bu bonusni hozir tarqatib bo‘lmaydi.',
      });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BONUS_RUN_NOW',
      bonusId,
      `${execRes.run.bonusTitle}: ${execRes.successCount} ta o‘yinchiga +${execRes.run.amountPerUser} ❤️ yuborildi`
    );
    res.json(execRes);
  });

  adminRouter.delete('/bonuses/:id', (req: AuthedRequest, res) => {
    const bonusId = String(req.params.id);
    const result = deleteScheduledBonus(bonusId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'BONUS_DELETE', bonusId, `Bonus o‘chirildi: ${result.title}`);
    res.json({ ok: true });
  });

  // --- ADMIN LIVE BATTLE MANAGEMENT ---
  adminRouter.get('/battle/overview', (_req, res) => {
    res.json(battleManager.getAdminOverview());
  });

  adminRouter.patch('/battle/settings', (req: AuthedRequest, res) => {
    const result = updateBattleSettings(req.body ?? {});
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BATTLE_SETTINGS_UPDATE',
      'battle',
      `enabled=${result.settings.enabled}, duration=${result.settings.durationSec}s, refund=${result.settings.refundOnCancel}`
    );
    battleManager.emitListUpdated();
    res.json({ settings: result.settings });
  });

  adminRouter.post('/battle/assets/upload', (req: AuthedRequest, res) => {
    const { dataUrl, kind } = req.body ?? {};
    if (typeof dataUrl !== 'string' || (kind !== 'image' && kind !== 'animation')) {
      res.status(400).json({ error: 'dataUrl va kind (image/animation) majburiy.' });
      return;
    }
    const result = saveGiftUploadedAsset(dataUrl, kind);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'BATTLE_ASSET_UPLOAD', result.url, `Sovg‘a ${kind} fayli yuklandi`);
    res.json({ url: result.url });
  });

  adminRouter.post('/battle/gifts', (req: AuthedRequest, res) => {
    const {
      slug,
      name,
      description,
      icon,
      category,
      image,
      animation,
      heartPrice,
      basePoints,
      effectType,
      effectDurationSec,
      tier,
      sortOrder,
      isActive,
    } = req.body ?? {};
    const price = parseStrictInteger(heartPrice);
    if (price === null || price <= 0) {
      res.status(400).json({ error: 'Sovg‘a narxi musbat butun son bo‘lishi kerak.' });
      return;
    }
    const result = createGiftCatalogItemAdmin({
      slug: typeof slug === 'string' ? slug : '',
      name: typeof name === 'string' ? name : '',
      description: typeof description === 'string' ? description : '',
      icon: typeof icon === 'string' ? icon : undefined,
      category: category === 'premium' ? 'premium' : category === 'oddiy' ? 'oddiy' : undefined,
      image: typeof image === 'string' ? image : '',
      animation: typeof animation === 'string' ? animation : '',
      heartPrice: price,
      basePoints: basePoints !== undefined ? Number(basePoints) : undefined,
      effectType: typeof effectType === 'string' ? (effectType as never) : undefined,
      effectDurationSec: effectDurationSec !== undefined ? Number(effectDurationSec) : undefined,
      tier: tier as BattleGiftTier,
      sortOrder: sortOrder !== undefined ? Number(sortOrder) : 100,
      isActive: isActive !== false,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BATTLE_GIFT_CREATE',
      result.gift.id,
      `${result.gift.icon} ${result.gift.name} (${result.gift.heartPrice} 🚬, ${result.gift.category})`
    );
    res.json({ gift: result.gift });
  });

  adminRouter.patch('/battle/gifts/:id', (req: AuthedRequest, res) => {
    const {
      name,
      description,
      icon,
      category,
      image,
      animation,
      heartPrice,
      basePoints,
      effectType,
      effectDurationSec,
      tier,
      sortOrder,
      isActive,
    } = req.body ?? {};
    const parsedPrice = heartPrice !== undefined ? parseStrictInteger(heartPrice) : undefined;
    if (parsedPrice === null) {
      res.status(400).json({ error: 'Sovg‘a narxi butun son bo‘lishi kerak.' });
      return;
    }
    const result = updateGiftCatalogItemAdmin(String(req.params.id), {
      name: typeof name === 'string' ? name : undefined,
      description: typeof description === 'string' ? description : undefined,
      icon: typeof icon === 'string' ? icon : undefined,
      category: category === 'premium' ? 'premium' : category === 'oddiy' ? 'oddiy' : undefined,
      image: typeof image === 'string' ? image : undefined,
      animation: typeof animation === 'string' ? animation : undefined,
      heartPrice: parsedPrice,
      basePoints: basePoints !== undefined ? Number(basePoints) : undefined,
      effectType: typeof effectType === 'string' ? (effectType as never) : undefined,
      effectDurationSec: effectDurationSec !== undefined ? Number(effectDurationSec) : undefined,
      tier: tier as BattleGiftTier | undefined,
      sortOrder: sortOrder !== undefined ? Number(sortOrder) : undefined,
      isActive: isActive !== undefined ? Boolean(isActive) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BATTLE_GIFT_UPDATE',
      result.gift.id,
      `${result.gift.icon} ${result.gift.name}: ${result.gift.heartPrice} 🚬 (active=${result.gift.isActive})`
    );
    res.json({ gift: result.gift });
  });

  adminRouter.delete('/battle/gifts/:id', (req: AuthedRequest, res) => {
    const giftId = String(req.params.id);
    const result = softDeleteGiftCatalogItemAdmin(giftId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'BATTLE_GIFT_DELETE', giftId, 'Sovg‘a katalogdan o‘chirildi (soft-delete)');
    res.json({ ok: true });
  });

  adminRouter.post('/battle/promos', (req: AuthedRequest, res) => {
    const {
      title,
      description,
      promoType,
      multiplier,
      bonusHearts,
      minGiftHearts,
      maxUsesTotal,
      maxUsesPerUser,
      startsAt,
      endsAt,
      isActive,
    } = req.body ?? {};
    const result = createBattlePromoAdmin({
      title: typeof title === 'string' ? title : '',
      description: typeof description === 'string' ? description : '',
      promoType: promoType === 'winner_bonus' || promoType === 'spectator_cashback' ? promoType : 'multiplier',
      multiplier: multiplier !== undefined ? Number(multiplier) : 2,
      bonusHearts: bonusHearts !== undefined ? Number(bonusHearts) : 0,
      minGiftHearts: minGiftHearts !== undefined ? Number(minGiftHearts) : 1,
      maxUsesTotal: maxUsesTotal !== undefined && maxUsesTotal !== null ? Number(maxUsesTotal) : null,
      maxUsesPerUser: maxUsesPerUser !== undefined ? Number(maxUsesPerUser) : 3,
      startsAt: typeof startsAt === 'string' && startsAt.trim() ? startsAt.trim() : null,
      endsAt: typeof endsAt === 'string' && endsAt.trim() ? endsAt.trim() : null,
      isActive: isActive !== false,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BATTLE_PROMO_CREATE',
      result.promo.id,
      `${result.promo.title} (x${result.promo.multiplier})`
    );
    res.json({ promo: result.promo });
  });

  adminRouter.post('/battle/promos/:id/toggle', (req: AuthedRequest, res) => {
    const result = toggleBattlePromoAdmin(
      String(req.params.id),
      req.body?.isActive !== undefined ? Boolean(req.body.isActive) : undefined
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'BATTLE_PROMO_TOGGLE',
      result.promo.id,
      `${result.promo.title}: ${result.promo.isActive ? 'yoqildi' : 'to‘xtatildi'}`
    );
    res.json({ promo: result.promo });
  });

  adminRouter.delete('/battle/promos/:id', (req: AuthedRequest, res) => {
    const promoId = String(req.params.id);
    if (!deleteBattlePromoAdmin(promoId)) {
      res.status(404).json({ error: 'Aksiya topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'BATTLE_PROMO_DELETE', promoId, 'Battle aksiyasi o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.post('/battle/:id/cancel', (req: AuthedRequest, res) => {
    const battleId = String(req.params.id);
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : undefined;
    const result = battleManager.cancelBattleByUserOrAdmin(battleId, req.user!.id, true, reason);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'BATTLE_ADMIN_CANCEL', battleId, reason || 'Battle admin tomonidan bekor qilindi');
    res.json({ ok: true });
  });

  // --- ADMIN HEART ECONOMY, EXP & LEVELS, VIP, PROFILE COSMETICS ---
  adminRouter.get('/economy', (_req, res) => {
    res.json(getAdminEconomyOverview());
  });

  adminRouter.patch('/economy/settings', (req: AuthedRequest, res) => {
    const result = updateHeartEconomySettings(req.body ?? {});
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'ECONOMY_SETTINGS_UPDATE',
      'economy',
      `kirish=${result.settings.entryFeeHearts}❤️, g‘olib=${result.settings.winnerTotalPayoutHearts}❤️, exp=${result.settings.winExpReward}, durang=${result.settings.drawRule}`
    );
    res.json({ settings: result.settings });
  });

  adminRouter.get('/exp', (_req, res) => {
    res.json(getAdminExpOverview());
  });

  adminRouter.post('/exp/levels', (req: AuthedRequest, res) => {
    const { id, level, minExp, title, badgeIcon, rewardCosmeticId } = req.body ?? {};
    const result = upsertLevelConfigAdmin({
      id: typeof id === 'string' ? id : undefined,
      level: Number(level),
      minExp: Number(minExp),
      title: typeof title === 'string' ? title : '',
      badgeIcon: typeof badgeIcon === 'string' ? badgeIcon : undefined,
      rewardCosmeticId: typeof rewardCosmeticId === 'string' ? rewardCosmeticId : null,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'LEVEL_CONFIG_UPSERT',
      result.level.id,
      `L${result.level.level} (${result.level.minExp} EXP) — ${result.level.title}`
    );
    res.json({ level: result.level });
  });

  adminRouter.delete('/exp/levels/:id', (req: AuthedRequest, res) => {
    const result = deleteLevelConfigAdmin(String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'LEVEL_CONFIG_DELETE', String(req.params.id), 'Daraja o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.post('/exp/users/:id/adjust', (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const { delta, reason } = req.body ?? {};
    const parsedDelta = parseStrictInteger(delta);
    if (parsedDelta === null) {
      res.status(400).json({ error: 'EXP o‘zgarishi butun son bo‘lishi kerak.' });
      return;
    }
    const result = adjustUserExpAdmin(targetId, parsedDelta, typeof reason === 'string' ? reason : '');
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    if (result.levelUp) {
      roomManager.emitLevelUp(result.levelUp);
    }
    logAdminAction(
      req.user!.id,
      'USER_EXP_ADJUST',
      targetId,
      `${result.user.username}: ${parsedDelta > 0 ? `+${parsedDelta}` : parsedDelta} EXP (${String(reason || '')})`
    );
    res.json({ user: result.user, levelUp: result.levelUp ?? null });
  });

  adminRouter.get('/vip', (_req, res) => {
    res.json(getAdminVipOverview());
  });

  adminRouter.post('/vip/plans', (req: AuthedRequest, res) => {
    const { slug, name, description, durationDays, priceHearts, tier, badgeLabel, perks, isActive, sortOrder } =
      req.body ?? {};
    const result = createVipPlanAdmin({
      slug: typeof slug === 'string' ? slug : undefined,
      name: typeof name === 'string' ? name : '',
      description: typeof description === 'string' ? description : '',
      durationDays: Number(durationDays),
      priceHearts: Number(priceHearts),
      tier: tier as VipTierId | undefined,
      badgeLabel: typeof badgeLabel === 'string' ? badgeLabel : undefined,
      perks: Array.isArray(perks) ? perks.map(String) : undefined,
      isActive: isActive !== false,
      sortOrder: sortOrder !== undefined ? Number(sortOrder) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'VIP_PLAN_CREATE',
      result.plan.id,
      `${result.plan.name} (${result.plan.durationDays} kun, ${result.plan.priceHearts} ❤️)`
    );
    res.json({ plan: result.plan });
  });

  adminRouter.patch('/vip/plans/:id', (req: AuthedRequest, res) => {
    const body = req.body ?? {};
    const result = updateVipPlanAdmin(String(req.params.id), {
      name: typeof body.name === 'string' ? body.name : undefined,
      description: typeof body.description === 'string' ? body.description : undefined,
      durationDays: body.durationDays !== undefined ? Number(body.durationDays) : undefined,
      priceHearts: body.priceHearts !== undefined ? Number(body.priceHearts) : undefined,
      tier: body.tier as VipTierId | undefined,
      badgeLabel: typeof body.badgeLabel === 'string' ? body.badgeLabel : undefined,
      perks: Array.isArray(body.perks) ? body.perks.map(String) : undefined,
      isActive: body.isActive !== undefined ? Boolean(body.isActive) : undefined,
      sortOrder: body.sortOrder !== undefined ? Number(body.sortOrder) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'VIP_PLAN_UPDATE',
      result.plan.id,
      `${result.plan.name}: ${result.plan.priceHearts} ❤️ (${result.plan.durationDays} kun)`
    );
    res.json({ plan: result.plan });
  });

  adminRouter.delete('/vip/plans/:id', (req: AuthedRequest, res) => {
    const planId = String(req.params.id);
    if (!deleteVipPlanAdmin(planId)) {
      res.status(404).json({ error: 'VIP tarif topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'VIP_PLAN_DELETE', planId, 'VIP tarif o‘chirildi');
    res.json({ ok: true });
  });

  adminRouter.patch('/vip/flags', (req: AuthedRequest, res) => {
    const flags = updateVipFeatureFlagsAdmin(req.body ?? {});
    logAdminAction(req.user!.id, 'VIP_FLAGS_UPDATE', 'vip', 'VIP imkoniyatlari yangilandi');
    res.json({ featureFlags: flags });
  });

  adminRouter.post('/vip/users/:id/grant', (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const { planId, durationDays, tier } = req.body ?? {};
    const result = adminGrantOrExtendVip({
      userId: targetId,
      planId: typeof planId === 'string' && planId.trim() ? planId.trim() : null,
      durationDays: Number(durationDays),
      tier: tier as VipTierId | undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    logAdminAction(
      req.user!.id,
      'VIP_USER_GRANT',
      targetId,
      `${result.user.username}: +${Number(durationDays)} kun VIP berildi`
    );
    res.json({ user: result.user });
  });

  adminRouter.post('/vip/users/:id/revoke', (req: AuthedRequest, res) => {
    const targetId = String(req.params.id);
    const result = adminRevokeVip(targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    logAdminAction(req.user!.id, 'VIP_USER_REVOKE', targetId, `${result.user.username} VIP bekor qilindi`);
    res.json({ user: result.user });
  });

  adminRouter.get('/cosmetics', (_req, res) => {
    res.json(getAdminCosmeticsOverview());
  });

  adminRouter.post('/cosmetics/assets/upload', (req: AuthedRequest, res) => {
    const dataUrl = typeof req.body?.dataUrl === 'string' ? req.body.dataUrl : '';
    const result = saveCosmeticUploadedAsset(dataUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'COSMETIC_ASSET_UPLOAD', result.assetUrl, 'Bezak fayli yuklandi');
    res.json({ assetUrl: result.assetUrl });
  });

  adminRouter.post('/cosmetics', (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    const result = createProfileCosmeticAdmin({
      slug: typeof b.slug === 'string' ? b.slug : undefined,
      name: typeof b.name === 'string' ? b.name : '',
      description: typeof b.description === 'string' ? b.description : '',
      category: b.category as CosmeticCategory,
      accessType: b.accessType as CosmeticAccessType,
      requiredLevel: b.requiredLevel !== undefined ? Number(b.requiredLevel) : 1,
      priceHearts: b.priceHearts !== undefined ? Number(b.priceHearts) : 0,
      cssClass: typeof b.cssClass === 'string' ? b.cssClass : undefined,
      previewValue: typeof b.previewValue === 'string' ? b.previewValue : undefined,
      assetUrl: typeof b.assetUrl === 'string' ? b.assetUrl : null,
      isAnimated: Boolean(b.isAnimated),
      isActive: b.isActive !== false,
      sortOrder: b.sortOrder !== undefined ? Number(b.sortOrder) : 50,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user!.id,
      'COSMETIC_CREATE',
      result.cosmetic.id,
      `${result.cosmetic.name} (${result.cosmetic.category}, ${result.cosmetic.accessType})`
    );
    res.json({ cosmetic: result.cosmetic });
  });

  adminRouter.patch('/cosmetics/:id', (req: AuthedRequest, res) => {
    const b = req.body ?? {};
    const result = updateProfileCosmeticAdmin(String(req.params.id), {
      name: typeof b.name === 'string' ? b.name : undefined,
      description: typeof b.description === 'string' ? b.description : undefined,
      accessType: b.accessType as CosmeticAccessType | undefined,
      requiredLevel: b.requiredLevel !== undefined ? Number(b.requiredLevel) : undefined,
      priceHearts: b.priceHearts !== undefined ? Number(b.priceHearts) : undefined,
      cssClass: typeof b.cssClass === 'string' ? b.cssClass : undefined,
      previewValue: typeof b.previewValue === 'string' ? b.previewValue : undefined,
      assetUrl: b.assetUrl !== undefined ? (typeof b.assetUrl === 'string' ? b.assetUrl : null) : undefined,
      isAnimated: b.isAnimated !== undefined ? Boolean(b.isAnimated) : undefined,
      isActive: b.isActive !== undefined ? Boolean(b.isActive) : undefined,
      sortOrder: b.sortOrder !== undefined ? Number(b.sortOrder) : undefined,
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user!.id, 'COSMETIC_UPDATE', result.cosmetic.id, `${result.cosmetic.name} yangilandi`);
    res.json({ cosmetic: result.cosmetic });
  });

  adminRouter.delete('/cosmetics/:id', (req: AuthedRequest, res) => {
    const id = String(req.params.id);
    if (!deleteProfileCosmeticAdmin(id)) {
      res.status(404).json({ error: 'Bezak topilmadi.' });
      return;
    }
    logAdminAction(req.user!.id, 'COSMETIC_DELETE', id, 'Bezak o‘chirildi');
    res.json({ ok: true });
  });

  app.use('/api/admin', adminRouter);

  // --- VITE / STATIC FRONTEND ---
  if (process.env.NODE_ENV !== 'production') {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const gzipAssetCache = new Map<string, { buf: Buffer; mime: string }>();
    const compressibleMimeByExt: Record<string, string> = {
      '.js': 'application/javascript; charset=utf-8',
      '.mjs': 'application/javascript; charset=utf-8',
      '.css': 'text/css; charset=utf-8',
      '.html': 'text/html; charset=utf-8',
      '.svg': 'image/svg+xml; charset=utf-8',
      '.json': 'application/json; charset=utf-8',
    };

    app.use((req, res, next) => {
      if (req.method !== 'GET' && req.method !== 'HEAD') {
        next();
        return;
      }
      if (req.path.startsWith('/api/') || req.path.startsWith('/ws')) {
        next();
        return;
      }
      const acceptEnc = String(req.headers['accept-encoding'] || '');
      if (!acceptEnc.includes('gzip')) {
        next();
        return;
      }
      const ext = path.extname(req.path).toLowerCase();
      const mime = compressibleMimeByExt[ext];
      if (!mime) {
        next();
        return;
      }
      const resolved = path.resolve(distDir, req.path.replace(/^\/+/, ''));
      if (!resolved.startsWith(distDir + path.sep)) {
        next();
        return;
      }
      let cached = gzipAssetCache.get(resolved);
      if (!cached) {
        if (!fs.existsSync(resolved)) {
          next();
          return;
        }
        try {
          const stat = fs.statSync(resolved);
          if (!stat.isFile() || stat.size < 1024 || stat.size > 5_000_000) {
            next();
            return;
          }
          const raw = fs.readFileSync(resolved);
          cached = { buf: zlib.gzipSync(raw, { level: 6 }), mime };
          gzipAssetCache.set(resolved, cached);
        } catch {
          next();
          return;
        }
      }
      res.setHeader('Content-Type', cached.mime);
      res.setHeader('Content-Encoding', 'gzip');
      res.setHeader('Vary', 'Accept-Encoding');
      res.setHeader(
        'Cache-Control',
        req.path.startsWith('/assets/') ? 'public, max-age=31536000, immutable' : 'no-cache'
      );
      res.status(200).end(req.method === 'HEAD' ? undefined : cached.buf);
    });

    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const rel = path.relative(distDir, filePath).replace(/\\/g, '/');
          if (rel.startsWith('assets/')) {
            res.setHeader('Cache-Control', 'public, max-age=31536000, immutable');
          } else if (/\.(jpg|jpeg|png|webp|ico|woff2?)$/i.test(rel)) {
            res.setHeader('Cache-Control', 'public, max-age=604800');
          } else if (rel === 'index.html') {
            res.setHeader('Cache-Control', 'no-cache');
          }
        },
      })
    );

    const indexPath = path.join(distDir, 'index.html');
    let indexHtmlRaw: Buffer | null = null;
    let indexHtmlGzip: Buffer | null = null;
    if (fs.existsSync(indexPath)) {
      try {
        indexHtmlRaw = fs.readFileSync(indexPath);
        indexHtmlGzip = zlib.gzipSync(indexHtmlRaw, { level: 6 });
      } catch {
        // Fallback to sendFile below
      }
    }

    app.get('*', (req, res) => {
      if (req.path.startsWith('/api/')) {
        res.status(404).json({ error: 'API yo‘li topilmadi.' });
        return;
      }
      res.setHeader('Cache-Control', 'no-cache');
      if (indexHtmlRaw) {
        res.setHeader('Content-Type', 'text/html; charset=utf-8');
        res.setHeader('Vary', 'Accept-Encoding');
        if (indexHtmlGzip && String(req.headers['accept-encoding'] || '').includes('gzip')) {
          res.setHeader('Content-Encoding', 'gzip');
          res.status(200).end(indexHtmlGzip);
          return;
        }
        res.status(200).end(indexHtmlRaw);
        return;
      }
      res.sendFile(indexPath);
    });
  }

  const port = Number(process.env.PORT) || 3000;
  server.listen(port, '0.0.0.0', () => {
    serverListening = true;
    console.log(`Qora Shahar Mafia server listening on http://localhost:${port}`);
    if (runtimeActivated) {
      void telegramBot.start();
    }
  });

  const walCheckpointTimer = setInterval(() => {
    checkpointDb('PASSIVE');
  }, 60_000);
  walCheckpointTimer.unref?.();

  let shuttingDown = false;
  const shutdown = () => {
    if (shuttingDown) return;
    shuttingDown = true;
    if (pgRetryTimer) clearInterval(pgRetryTimer);
    if (vipExpiryTimer) clearInterval(vipExpiryTimer);
    clearInterval(walCheckpointTimer);
    clearInterval(wsHeartbeatTimer);
    if (runtimeActivated) {
      void telegramBot.stop();
      battleManager.stopLoop();
      bonusScheduler.stop();
      roomManager.stopLoop();
    }
    wss.close();
    const finalizeDbExit = () => {
      void stopAndFlushPostgresSync()
        .catch(() => {})
        .finally(() => {
          checkpointAndCloseDb();
          process.exit(0);
        });
    };
    server.close(() => {
      finalizeDbExit();
    });
    // Force clean PG flush + SQLite checkpoint + exit if keep-alive connections linger
    setTimeout(() => {
      finalizeDbExit();
    }, 3000).unref?.();
  };
  process.on('SIGTERM', shutdown);
  process.on('SIGINT', shutdown);
}

startServer().catch((err) => {
  console.error('Failed to start Qora Shahar server:', err);
  process.exit(1);
});
