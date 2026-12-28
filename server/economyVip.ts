import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  ALLOWED_ANIM_CLASSES,
  ALLOWED_BG_CLASSES,
  ALLOWED_FRAME_CLASSES,
  ALLOWED_NICK_CLASSES,
  DEFAULT_HEART_ECONOMY_SETTINGS,
  DEFAULT_VIP_FEATURE_FLAGS,
  computeStackedVipExpiry,
  formatInsufficientEntryError,
  isVipActive,
  resolveLevelFromExp,
} from '../src/game/economy';
import type {
  AdminCosmeticsOverview,
  AdminEconomyOverview,
  AdminExpOverview,
  AdminTransactionItem,
  AdminVipOverview,
  CosmeticAccessType,
  CosmeticCategory,
  DrawRefundRule,
  ExpTransactionItem,
  HeartEconomySettings,
  LevelConfigItem,
  LevelUpPayload,
  ProfileCosmeticItem,
  UserCosmeticsOverview,
  UserProfile,
  VipFeatureFlags,
  VipPlanItem,
  VipSubscriptionRecord,
  VipTierId,
} from '../src/game/types';
import {
  COSMETIC_ASSETS_DIR,
  db,
  expireUserVipIfNeededSync,
  getAppConfig,
  getLevelConfigsFromDb,
  getUserById,
  getVipFeatureFlagsFromDb,
  mapUserRow,
  saveStoredAsset,
  setAppConfig,
} from './db';

const ALLOWED_VIP_TIERS = new Set<VipTierId>(['silver', 'gold', 'emerald', 'obsidian']);
const ALLOWED_COSMETIC_CATEGORIES = new Set<CosmeticCategory>([
  'frame',
  'background',
  'nick_effect',
  'title',
  'animation',
  'gift',
]);
const ALLOWED_COSMETIC_ACCESS = new Set<CosmeticAccessType>(['free', 'level', 'vip', 'hearts']);

function readIntConfig(key: string, fallback: number, min = 0, max = 1_000_000): number {
  const raw = getAppConfig(key);
  if (raw === null) return fallback;
  const parsed = Math.trunc(Number(raw));
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}

function readBoolConfig(key: string, fallback: boolean): boolean {
  const raw = getAppConfig(key);
  if (raw === null) return fallback;
  return raw !== '0' && raw !== 'false';
}

export function getHeartEconomySettings(): HeartEconomySettings {
  const drawRaw = getAppConfig('draw_rule');
  const drawRule: DrawRefundRule =
    drawRaw === 'no_refund' || drawRaw === 'custom_amount' || drawRaw === 'full_refund'
      ? drawRaw
      : DEFAULT_HEART_ECONOMY_SETTINGS.drawRule;

  return {
    entryFeeHearts: readIntConfig(
      'entry_fee_hearts',
      DEFAULT_HEART_ECONOMY_SETTINGS.entryFeeHearts,
      0,
      10000
    ),
    winnerTotalPayoutHearts: readIntConfig(
      'winner_total_payout_hearts',
      DEFAULT_HEART_ECONOMY_SETTINGS.winnerTotalPayoutHearts,
      0,
      50000
    ),
    loserPayoutHearts: readIntConfig(
      'loser_payout_hearts',
      DEFAULT_HEART_ECONOMY_SETTINGS.loserPayoutHearts,
      0,
      10000
    ),
    winExpReward: readIntConfig(
      'win_exp_reward',
      DEFAULT_HEART_ECONOMY_SETTINGS.winExpReward,
      0,
      1000
    ),
    drawRule,
    drawCustomHearts: readIntConfig(
      'draw_custom_hearts',
      DEFAULT_HEART_ECONOMY_SETTINGS.drawCustomHearts,
      0,
      10000
    ),
    refundOnRoomCancel: readBoolConfig(
      'refund_on_room_cancel',
      DEFAULT_HEART_ECONOMY_SETTINGS.refundOnRoomCancel
    ),
    useFreeGamesForEntry: readBoolConfig(
      'use_free_games_for_entry',
      DEFAULT_HEART_ECONOMY_SETTINGS.useFreeGamesForEntry
    ),
  };
}

export function updateHeartEconomySettings(
  patch: Partial<HeartEconomySettings>
): { ok: true; settings: HeartEconomySettings } | { ok: false; error: string } {
  const current = getHeartEconomySettings();

  const validateInt = (val: unknown, fallback: number, min: number, max: number, label: string) => {
    if (val === undefined) return { ok: true as const, value: fallback };
    const n = Number(val);
    if (!Number.isInteger(n) || n < min || n > max) {
      return {
        ok: false as const,
        error: `${label} ${min} dan ${max} gacha butun son bo‘lishi kerak.`,
      };
    }
    return { ok: true as const, value: n };
  };

  const entryRes = validateInt(patch.entryFeeHearts, current.entryFeeHearts, 0, 10000, 'Kirish narxi');
  if (!entryRes.ok) return entryRes;

  const winPayRes = validateInt(
    patch.winnerTotalPayoutHearts,
    current.winnerTotalPayoutHearts,
    0,
    50000,
    'G‘olib qaytimi'
  );
  if (!winPayRes.ok) return winPayRes;

  const losePayRes = validateInt(
    patch.loserPayoutHearts,
    current.loserPayoutHearts,
    0,
    10000,
    'Mag‘lub qaytimi'
  );
  if (!losePayRes.ok) return losePayRes;

  const expRes = validateInt(patch.winExpReward, current.winExpReward, 0, 1000, 'G‘alaba EXP');
  if (!expRes.ok) return expRes;

  const drawCustomRes = validateInt(
    patch.drawCustomHearts,
    current.drawCustomHearts,
    0,
    10000,
    'Durang qaytimi'
  );
  if (!drawCustomRes.ok) return drawCustomRes;

  const drawRule: DrawRefundRule =
    patch.drawRule === 'full_refund' ||
    patch.drawRule === 'no_refund' ||
    patch.drawRule === 'custom_amount'
      ? patch.drawRule
      : current.drawRule;

  const refundOnRoomCancel =
    typeof patch.refundOnRoomCancel === 'boolean'
      ? patch.refundOnRoomCancel
      : current.refundOnRoomCancel;
  const useFreeGamesForEntry =
    typeof patch.useFreeGamesForEntry === 'boolean'
      ? patch.useFreeGamesForEntry
      : current.useFreeGamesForEntry;

  const tx = db.transaction(() => {
    setAppConfig('entry_fee_hearts', String(entryRes.value));
    setAppConfig('winner_total_payout_hearts', String(winPayRes.value));
    setAppConfig('loser_payout_hearts', String(losePayRes.value));
    setAppConfig('win_exp_reward', String(expRes.value));
    setAppConfig('draw_rule', drawRule);
    setAppConfig('draw_custom_hearts', String(drawCustomRes.value));
    setAppConfig('refund_on_room_cancel', refundOnRoomCancel ? '1' : '0');
    setAppConfig('use_free_games_for_entry', useFreeGamesForEntry ? '1' : '0');
  });
  tx();

  return { ok: true, settings: getHeartEconomySettings() };
}

export function getAdminEconomyOverview(): AdminEconomyOverview {
  const settings = getHeartEconomySettings();
  const todayPrefix = new Date().toISOString().slice(0, 10);

  const recentMatchLedger = db
    .prepare(
      `SELECT
         ht.id,
         ht.user_id as userId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as displayName,
         ht.match_id as matchId,
         ht.amount,
         ht.reason,
         ht.created_at as createdAt
       FROM heart_transactions ht
       LEFT JOIN users u ON u.id = ht.user_id
       WHERE ht.match_id IS NOT NULL OR ht.reason LIKE '%Mafia%' OR ht.reason LIKE '%qaytim%'
       ORDER BY ht.created_at DESC
       LIMIT 40`
    )
    .all() as AdminTransactionItem[];

  const collectedRow = db
    .prepare(
      `SELECT COALESCE(SUM(ABS(amount)), 0) as total
       FROM heart_transactions
       WHERE amount < 0 AND created_at LIKE ? AND (reason LIKE '%kirish%' OR reason LIKE '%Mafia%')`
    )
    .get(`${todayPrefix}%`) as { total: number };

  const payoutRow = db
    .prepare(
      `SELECT COALESCE(SUM(amount), 0) as total
       FROM heart_transactions
       WHERE amount > 0 AND created_at LIKE ? AND (match_id IS NOT NULL OR reason LIKE '%qaytim%')`
    )
    .get(`${todayPrefix}%`) as { total: number };

  const escrowRow = db
    .prepare(
      `SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as hearts
       FROM room_entry_escrow
       WHERE status = 'held'`
    )
    .get() as { cnt: number; hearts: number };

  return {
    settings,
    recentMatchLedger,
    stats: {
      entryFeesCollectedToday: collectedRow?.total ?? 0,
      payoutsDistributedToday: payoutRow?.total ?? 0,
      activeEscrowCount: escrowRow?.cnt ?? 0,
      activeEscrowHearts: escrowRow?.hearts ?? 0,
    },
  };
}

// --- ROOM ENTRY ESCROW (SINGLE-CHARGE + SAFE REFUND) ---

export function checkUserCanAffordEntry(
  userId: string
):
  | { ok: true; requiredHearts: number; usesFreeGame: boolean }
  | { ok: false; error: string; requiredHearts: number } {
  const user = getUserById(userId);
  if (!user) {
    return { ok: false, error: 'Foydalanuvchi topilmadi.', requiredHearts: 0 };
  }
  if (user.is_banned) {
    return { ok: false, error: 'Hisobingiz bloklangan.', requiredHearts: 0 };
  }

  const settings = getHeartEconomySettings();
  if (settings.useFreeGamesForEntry && user.free_games_left > 0) {
    return { ok: true, requiredHearts: 0, usesFreeGame: true };
  }
  if (user.hearts < settings.entryFeeHearts) {
    return {
      ok: false,
      error: formatInsufficientEntryError(settings.entryFeeHearts),
      requiredHearts: settings.entryFeeHearts,
    };
  }
  return { ok: true, requiredHearts: settings.entryFeeHearts, usesFreeGame: false };
}

export function escrowRoomEntryFee(params: {
  roomId: string;
  attemptId: string;
  userId: string;
}):
  | { ok: true; amountCharged: number; alreadyEscrowed: boolean }
  | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const existing = db
      .prepare(
        `SELECT id, amount, status
         FROM room_entry_escrow
         WHERE room_id = ? AND attempt_id = ? AND user_id = ?`
      )
      .get(params.roomId, params.attemptId, params.userId) as
      | { id: string; amount: number; status: 'held' | 'settled' | 'refunded' }
      | undefined;

    if (existing && (existing.status === 'held' || existing.status === 'settled')) {
      return {
        ok: true as const,
        amountCharged: existing.amount,
        alreadyEscrowed: true,
      };
    }

    const user = getUserById(params.userId);
    if (!user) {
      return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    }
    if (user.is_banned) {
      return { ok: false as const, error: 'Hisobingiz bloklangan.' };
    }

    const settings = getHeartEconomySettings();
    const now = new Date().toISOString();
    let chargeAmount = settings.entryFeeHearts;
    let usedFree = false;

    if (settings.useFreeGamesForEntry && user.free_games_left > 0) {
      usedFree = true;
      chargeAmount = 0;
      db.prepare('UPDATE users SET free_games_left = free_games_left - 1 WHERE id = ?').run(
        params.userId
      );
    } else if (chargeAmount > 0) {
      if (user.hearts < chargeAmount) {
        return { ok: false as const, error: formatInsufficientEntryError(chargeAmount) };
      }
      db.prepare('UPDATE users SET hearts = hearts - ? WHERE id = ?').run(
        chargeAmount,
        params.userId
      );
    }

    if (existing && existing.status === 'refunded') {
      db.prepare(
        `UPDATE room_entry_escrow
         SET amount = ?, status = 'held', created_at = ?, resolved_at = NULL
         WHERE id = ?`
      ).run(chargeAmount, now, existing.id);
    } else {
      db.prepare(
        `INSERT INTO room_entry_escrow (id, room_id, attempt_id, user_id, amount, status, created_at)
         VALUES (?, ?, ?, ?, ?, 'held', ?)`
      ).run(
        crypto.randomUUID(),
        params.roomId,
        params.attemptId,
        params.userId,
        chargeAmount,
        now
      );
    }

    if (usedFree) {
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, 0, ?, ?)`
      ).run(crypto.randomUUID(), params.userId, 'Mafia xonasiga bepul kirish', now);
    } else if (chargeAmount > 0) {
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        params.userId,
        -chargeAmount,
        'Mafia o‘yiniga kirish to‘lovi',
        now
      );
    }

    return {
      ok: true as const,
      amountCharged: chargeAmount,
      alreadyEscrowed: false,
    };
  });

  return tx.immediate();
}

export function refundRoomPlayerEscrow(
  roomId: string,
  attemptId: string,
  userId: string,
  reason = 'O‘yin boshlanmasdan xona tark etildi (qaytim)'
): number {
  const tx = db.transaction(() => {
    const held = db
      .prepare(
        `SELECT id, amount
         FROM room_entry_escrow
         WHERE room_id = ? AND attempt_id = ? AND user_id = ? AND status = 'held'`
      )
      .get(roomId, attemptId, userId) as { id: string; amount: number } | undefined;

    if (!held) return 0;

    const now = new Date().toISOString();
    db.prepare(
      `UPDATE room_entry_escrow SET status = 'refunded', resolved_at = ? WHERE id = ?`
    ).run(now, held.id);

    if (held.amount > 0) {
      db.prepare('UPDATE users SET hearts = hearts + ? WHERE id = ?').run(held.amount, userId);
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(crypto.randomUUID(), userId, held.amount, reason, now);
    }

    return held.amount;
  });

  return tx.immediate();
}

export function refundAllRoomEscrows(
  roomId: string,
  options?: { attemptId?: string; reason?: string; respectCancelSetting?: boolean }
): { refundedUsers: string[]; totalRefunded: number } {
  if (options?.respectCancelSetting) {
    const cfg = getHeartEconomySettings();
    if (!cfg.refundOnRoomCancel) {
      // Still mark escrows as settled/closed without refunding when admin explicitly disabled cancel refunds
      db.prepare(
        `UPDATE room_entry_escrow
         SET status = 'settled', resolved_at = ?
         WHERE room_id = ? AND status = 'held'`
      ).run(new Date().toISOString(), roomId);
      return { refundedUsers: [], totalRefunded: 0 };
    }
  }

  const reason = options?.reason || 'Xona bekor qilindi — kirish to‘lovi qaytarildi';
  const tx = db.transaction(() => {
    const rows = options?.attemptId
      ? (db
          .prepare(
            `SELECT id, user_id, amount FROM room_entry_escrow
             WHERE room_id = ? AND attempt_id = ? AND status = 'held'`
          )
          .all(roomId, options.attemptId) as Array<{ id: string; user_id: string; amount: number }>)
      : (db
          .prepare(
            `SELECT id, user_id, amount FROM room_entry_escrow
             WHERE room_id = ? AND status = 'held'`
          )
          .all(roomId) as Array<{ id: string; user_id: string; amount: number }>);

    const now = new Date().toISOString();
    const refundedUsers: string[] = [];
    let totalRefunded = 0;

    for (const row of rows) {
      db.prepare(
        `UPDATE room_entry_escrow SET status = 'refunded', resolved_at = ? WHERE id = ?`
      ).run(now, row.id);

      if (row.amount > 0) {
        db.prepare('UPDATE users SET hearts = hearts + ? WHERE id = ?').run(row.amount, row.user_id);
        db.prepare(
          `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
           VALUES (?, ?, NULL, ?, ?, ?)`
        ).run(crypto.randomUUID(), row.user_id, row.amount, reason, now);
        db.prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'reward', 'Kirish to‘lovi qaytarildi', ?, 0, ?)`
        ).run(
          crypto.randomUUID(),
          row.user_id,
          `${reason}: +${row.amount} 🚬 balansingizga qaytarildi.`,
          now
        );
      }

      refundedUsers.push(row.user_id);
      totalRefunded += row.amount;
    }

    return { refundedUsers, totalRefunded };
  });

  return tx.immediate();
}

export function settleRoomEscrowsForMatchStart(roomId: string, attemptId: string): void {
  db.prepare(
    `UPDATE room_entry_escrow
     SET status = 'settled', resolved_at = ?
     WHERE room_id = ? AND attempt_id = ? AND status = 'held'`
  ).run(new Date().toISOString(), roomId, attemptId);
}

export function refundOrphanEscrowsOnBoot(activeRoomIds: Set<string>): number {
  const heldRooms = db
    .prepare(`SELECT DISTINCT room_id FROM room_entry_escrow WHERE status = 'held'`)
    .all() as Array<{ room_id: string }>;

  let refundedTotal = 0;
  for (const r of heldRooms) {
    if (!activeRoomIds.has(r.room_id)) {
      const res = refundAllRoomEscrows(r.room_id, {
        reason: 'Server qayta ishga tushgani sababli boshlanmagan o‘yin qaytimi',
      });
      refundedTotal += res.totalRefunded;
    }
  }
  return refundedTotal;
}

// --- EXP & LEVEL MANAGEMENT ---

export function getAdminExpOverview(): AdminExpOverview {
  const settings = getHeartEconomySettings();
  const levels = getLevelConfigsFromDb();

  const recentTransactions = db
    .prepare(
      `SELECT
         et.id,
         et.user_id as userId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as displayName,
         et.match_id as matchId,
         et.amount,
         et.reason,
         et.created_at as createdAt
       FROM exp_transactions et
       LEFT JOIN users u ON u.id = et.user_id
       ORDER BY et.created_at DESC
       LIMIT 50`
    )
    .all() as ExpTransactionItem[];

  const topRows = db
    .prepare(
      `SELECT id, username, display_name, exp, wins, win_streak
       FROM users
       WHERE id NOT LIKE 'bot-%'
       ORDER BY exp DESC, wins DESC
       LIMIT 25`
    )
    .all() as Array<{
    id: string;
    username: string;
    display_name: string;
    exp: number;
    wins: number;
    win_streak: number;
  }>;

  const topExpUsers = topRows.map((r) => {
    const lvl = resolveLevelFromExp(r.exp ?? 0, levels);
    return {
      id: r.id,
      username: r.username,
      displayName: r.display_name?.trim() ? r.display_name : r.username,
      exp: lvl.exp,
      level: lvl.level,
      levelTitle: lvl.title,
      wins: r.wins ?? 0,
      winStreak: r.win_streak ?? 0,
    };
  });

  return {
    winExpReward: settings.winExpReward,
    levels,
    recentTransactions,
    topExpUsers,
  };
}

export function upsertLevelConfigAdmin(input: {
  id?: string;
  level: number;
  minExp: number;
  title: string;
  badgeIcon?: string;
  rewardCosmeticId?: string | null;
}): { ok: true; level: LevelConfigItem } | { ok: false; error: string } {
  const level = Math.trunc(Number(input.level));
  const minExp = Math.trunc(Number(input.minExp));
  const title = (input.title || '').trim().slice(0, 48);
  const badgeIcon = (input.badgeIcon || '🛡️').trim().slice(0, 8) || '🛡️';
  const rewardCosmeticId =
    typeof input.rewardCosmeticId === 'string' && input.rewardCosmeticId.trim()
      ? input.rewardCosmeticId.trim()
      : null;

  if (!Number.isInteger(level) || level < 1 || level > 1000) {
    return { ok: false, error: 'Daraja 1 dan 1000 gacha butun son bo‘lishi kerak.' };
  }
  if (!Number.isInteger(minExp) || minExp < 0 || minExp > 10_000_000) {
    return { ok: false, error: 'Minimal EXP 0 dan 10 000 000 gacha bo‘lishi kerak.' };
  }
  if (level === 1 && minExp !== 0) {
    return { ok: false, error: '1-daraja uchun minimal EXP 0 bo‘lishi shart.' };
  }
  if (title.length < 2) {
    return { ok: false, error: 'Unvon nomi kamida 2 ta belgi bo‘lsin.' };
  }

  const existingById = input.id
    ? (db.prepare('SELECT id FROM level_configs WHERE id = ?').get(input.id) as
        | { id: string }
        | undefined)
    : undefined;
  const conflictLevel = db
    .prepare('SELECT id FROM level_configs WHERE level = ?')
    .get(level) as { id: string } | undefined;
  if (conflictLevel && conflictLevel.id !== existingById?.id) {
    return { ok: false, error: `${level}-daraja allaqachon mavjud.` };
  }

  const targetId = existingById?.id || `lvl-${level}-${crypto.randomBytes(2).toString('hex')}`;
  if (existingById) {
    db.prepare(
      `UPDATE level_configs
       SET level = ?, min_exp = ?, title = ?, badge_icon = ?, reward_cosmetic_id = ?, sort_order = ?
       WHERE id = ?`
    ).run(level, minExp, title, badgeIcon, rewardCosmeticId, level, targetId);
  } else {
    db.prepare(
      `INSERT INTO level_configs (id, level, min_exp, title, badge_icon, reward_cosmetic_id, sort_order)
       VALUES (?, ?, ?, ?, ?, ?, ?)`
    ).run(targetId, level, minExp, title, badgeIcon, rewardCosmeticId, level);
  }

  const saved = db
    .prepare(
      `SELECT id, level, min_exp as minExp, title, badge_icon as badgeIcon,
              reward_cosmetic_id as rewardCosmeticId, sort_order as sortOrder
       FROM level_configs WHERE id = ?`
    )
    .get(targetId) as LevelConfigItem;
  return { ok: true, level: saved };
}

export function deleteLevelConfigAdmin(
  id: string
): { ok: true } | { ok: false; error: string } {
  const row = db
    .prepare('SELECT id, level FROM level_configs WHERE id = ?')
    .get(id) as { id: string; level: number } | undefined;
  if (!row) return { ok: false, error: 'Daraja topilmadi.' };
  if (row.level === 1) {
    return { ok: false, error: '1-darajani o‘chirib bo‘lmaydi.' };
  }
  db.prepare('DELETE FROM level_configs WHERE id = ?').run(id);
  return { ok: true };
}

export function adjustUserExpAdmin(
  userId: string,
  delta: number,
  reason: string
):
  | { ok: true; user: UserProfile; levelUp?: LevelUpPayload }
  | { ok: false; error: string } {
  const cleanDelta = Math.trunc(Number(delta));
  if (!Number.isInteger(cleanDelta) || cleanDelta === 0 || Math.abs(cleanDelta) > 100_000) {
    return { ok: false, error: 'EXP o‘zgarishi 0 dan farqli (-100 000..+100 000) bo‘lishi kerak.' };
  }
  const cleanReason = (reason || '').trim().slice(0, 120);
  if (cleanReason.length < 3) {
    return { ok: false, error: 'Sabab kamida 3 ta belgi bo‘lsin.' };
  }

  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };

    const levels = getLevelConfigsFromDb();
    const oldExp = Math.max(0, user.exp ?? 0);
    const oldLvl = resolveLevelFromExp(oldExp, levels);
    const nextExp = Math.max(0, oldExp + cleanDelta);
    const actualDelta = nextExp - oldExp;
    const newLvl = resolveLevelFromExp(nextExp, levels);
    const now = new Date().toISOString();

    db.prepare('UPDATE users SET exp = ?, level = ?, updated_at = ? WHERE id = ?').run(
      nextExp,
      newLvl.level,
      now,
      userId
    );
    db.prepare(
      `INSERT INTO exp_transactions (id, user_id, match_id, amount, reason, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`
    ).run(crypto.randomUUID(), userId, actualDelta, `Admin: ${cleanReason}`, now);

    let levelUp: LevelUpPayload | undefined;
    if (newLvl.level > oldLvl.level) {
      const unlockedCosmetics: LevelUpPayload['unlockedCosmetics'] = [];
      const eligible = db
        .prepare(
          `SELECT id, name, category FROM profile_cosmetics
           WHERE is_active = 1 AND access_type = 'level' AND required_level <= ?`
        )
        .all(newLvl.level) as Array<{ id: string; name: string; category: CosmeticCategory }>;
      const unlockStmt = db.prepare(
        `INSERT OR IGNORE INTO user_unlocked_cosmetics (user_id, cosmetic_id, source, unlocked_at)
         VALUES (?, ?, 'level_up', ?)`
      );
      for (const c of eligible) {
        const res = unlockStmt.run(userId, c.id, now);
        if (res.changes > 0) unlockedCosmetics.push(c);
      }
      levelUp = {
        userId,
        oldLevel: oldLvl.level,
        newLevel: newLvl.level,
        newTitle: newLvl.title,
        badgeIcon: newLvl.badgeIcon,
        expGained: actualDelta,
        totalExp: nextExp,
        unlockedCosmetics,
      };
    }

    const updated = getUserById(userId)!;
    return { ok: true as const, user: mapUserRow(updated), levelUp };
  });

  return tx.immediate();
}

// --- VIP PLANS, SUBSCRIPTIONS, FEATURE FLAGS & GIFTS ---

function mapVipPlanRow(row: {
  id: string;
  slug: string;
  name: string;
  description: string;
  duration_days: number;
  price_hearts: number;
  tier: string;
  badge_label: string;
  perks_json: string;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}): VipPlanItem {
  let perks: string[] = [];
  try {
    const parsed = JSON.parse(row.perks_json);
    if (Array.isArray(parsed)) {
      perks = parsed.map((x) => String(x)).filter(Boolean);
    }
  } catch {
    perks = [];
  }
  const tier: VipTierId = ALLOWED_VIP_TIERS.has(row.tier as VipTierId)
    ? (row.tier as VipTierId)
    : 'gold';

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    durationDays: row.duration_days,
    priceHearts: row.price_hearts,
    tier,
    badgeLabel: row.badge_label,
    perks,
    isActive: Boolean(row.is_active),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listVipPlans(includeInactive = false): VipPlanItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM vip_plans ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY sort_order ASC, duration_days ASC`
    )
    .all() as Parameters<typeof mapVipPlanRow>[0][];
  return rows.map(mapVipPlanRow);
}

export function createVipPlanAdmin(input: {
  slug?: string;
  name: string;
  description?: string;
  durationDays: number;
  priceHearts: number;
  tier?: VipTierId;
  badgeLabel?: string;
  perks?: string[];
  isActive?: boolean;
  sortOrder?: number;
}): { ok: true; plan: VipPlanItem } | { ok: false; error: string } {
  const name = (input.name || '').trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: 'VIP tarif nomi kamida 2 ta belgi bo‘lsin.' };

  const durationDays = Math.trunc(Number(input.durationDays));
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    return { ok: false, error: 'Muddat 1 dan 3650 kungacha bo‘lishi kerak.' };
  }

  const priceHearts = Math.trunc(Number(input.priceHearts));
  if (!Number.isInteger(priceHearts) || priceHearts < 0 || priceHearts > 1_000_000) {
    return { ok: false, error: 'Narx 0 dan 1 000 000 🚬 gacha bo‘lishi kerak.' };
  }

  const tier: VipTierId =
    input.tier && ALLOWED_VIP_TIERS.has(input.tier) ? input.tier : 'gold';
  const rawSlug = (input.slug || `vip_${durationDays}_${Date.now()}`)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 48);
  if (!rawSlug) return { ok: false, error: 'Tarif slug noto‘g‘ri.' };

  const exists = db.prepare('SELECT id FROM vip_plans WHERE slug = ?').get(rawSlug);
  if (exists) return { ok: false, error: 'Bu slug bilan VIP tarif allaqachon mavjud.' };

  const id = `vip-${crypto.randomBytes(4).toString('hex')}`;
  const now = new Date().toISOString();
  const perks = Array.isArray(input.perks)
    ? input.perks.map((p) => String(p).trim().slice(0, 80)).filter(Boolean)
    : [];

  db.prepare(
    `INSERT INTO vip_plans
     (id, slug, name, description, duration_days, price_hearts, tier, badge_label, perks_json, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    rawSlug,
    name,
    (input.description || '').trim().slice(0, 240),
    durationDays,
    priceHearts,
    tier,
    (input.badgeLabel || `VIP ${tier.toUpperCase()}`).trim().slice(0, 24),
    JSON.stringify(perks),
    input.isActive === false ? 0 : 1,
    Math.trunc(Number(input.sortOrder ?? durationDays)),
    now,
    now
  );

  const row = db.prepare('SELECT * FROM vip_plans WHERE id = ?').get(id) as Parameters<
    typeof mapVipPlanRow
  >[0];
  return { ok: true, plan: mapVipPlanRow(row) };
}

export function updateVipPlanAdmin(
  id: string,
  patch: Partial<{
    name: string;
    description: string;
    durationDays: number;
    priceHearts: number;
    tier: VipTierId;
    badgeLabel: string;
    perks: string[];
    isActive: boolean;
    sortOrder: number;
  }>
): { ok: true; plan: VipPlanItem } | { ok: false; error: string } {
  const existing = db.prepare('SELECT * FROM vip_plans WHERE id = ?').get(id) as
    | Parameters<typeof mapVipPlanRow>[0]
    | undefined;
  if (!existing) return { ok: false, error: 'VIP tarif topilmadi.' };

  const name = patch.name !== undefined ? patch.name.trim().slice(0, 60) : existing.name;
  if (name.length < 2) return { ok: false, error: 'VIP tarif nomi kamida 2 ta belgi bo‘lsin.' };

  const durationDays =
    patch.durationDays !== undefined
      ? Math.trunc(Number(patch.durationDays))
      : existing.duration_days;
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    return { ok: false, error: 'Muddat 1 dan 3650 kungacha bo‘lishi kerak.' };
  }

  const priceHearts =
    patch.priceHearts !== undefined ? Math.trunc(Number(patch.priceHearts)) : existing.price_hearts;
  if (!Number.isInteger(priceHearts) || priceHearts < 0 || priceHearts > 1_000_000) {
    return { ok: false, error: 'Narx 0 dan 1 000 000 gacha bo‘lishi kerak.' };
  }

  const tier: VipTierId =
    patch.tier && ALLOWED_VIP_TIERS.has(patch.tier)
      ? patch.tier
      : (existing.tier as VipTierId);
  const badgeLabel =
    patch.badgeLabel !== undefined
      ? patch.badgeLabel.trim().slice(0, 24) || 'VIP'
      : existing.badge_label;
  const description =
    patch.description !== undefined ? patch.description.trim().slice(0, 240) : existing.description;
  const perksJson =
    patch.perks !== undefined
      ? JSON.stringify(
          patch.perks.map((p) => String(p).trim().slice(0, 80)).filter(Boolean)
        )
      : existing.perks_json;
  const isActive = patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : existing.is_active;
  const sortOrder =
    patch.sortOrder !== undefined ? Math.trunc(Number(patch.sortOrder)) : existing.sort_order;
  const now = new Date().toISOString();

  db.prepare(
    `UPDATE vip_plans
     SET name = ?, description = ?, duration_days = ?, price_hearts = ?, tier = ?,
         badge_label = ?, perks_json = ?, is_active = ?, sort_order = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    description,
    durationDays,
    priceHearts,
    tier,
    badgeLabel,
    perksJson,
    isActive,
    sortOrder,
    now,
    id
  );

  const updated = db.prepare('SELECT * FROM vip_plans WHERE id = ?').get(id) as Parameters<
    typeof mapVipPlanRow
  >[0];
  return { ok: true, plan: mapVipPlanRow(updated) };
}

export function deleteVipPlanAdmin(id: string): boolean {
  const res = db.prepare('DELETE FROM vip_plans WHERE id = ?').run(id);
  return res.changes > 0;
}

export function updateVipFeatureFlagsAdmin(patch: Partial<VipFeatureFlags>): VipFeatureFlags {
  const keys = Object.keys(DEFAULT_VIP_FEATURE_FLAGS) as Array<keyof VipFeatureFlags>;
  const tx = db.transaction(() => {
    for (const k of keys) {
      if (typeof patch[k] === 'boolean') {
        setAppConfig(`vip_flag_${k}`, patch[k] ? '1' : '0');
      }
    }
  });
  tx();
  return getVipFeatureFlagsFromDb();
}

export function expireAllExpiredVipsBatch(): number {
  const rows = db
    .prepare(
      `SELECT * FROM users WHERE vip_expires_at IS NOT NULL AND vip_expires_at <= ?`
    )
    .all(new Date().toISOString()) as Parameters<typeof expireUserVipIfNeededSync>[0][];
  let count = 0;
  for (const row of rows) {
    expireUserVipIfNeededSync(row);
    count += 1;
  }
  return count;
}

export function purchaseVipPlan(
  userId: string,
  planId: string,
  idempotencyKey?: string
):
  | { ok: true; user: UserProfile; subscription: VipSubscriptionRecord }
  | { ok: false; error: string } {
  const cleanKey =
    typeof idempotencyKey === 'string' && idempotencyKey.trim()
      ? idempotencyKey.trim().slice(0, 80)
      : null;

  const tx = db.transaction(() => {
    if (cleanKey) {
      const prev = db
        .prepare(
          `SELECT vs.*, u.username, u.display_name
           FROM vip_subscriptions vs
           JOIN users u ON u.id = vs.user_id
           WHERE vs.user_id = ? AND vs.idempotency_key = ?`
        )
        .get(userId, cleanKey) as
        | {
            id: string;
            user_id: string;
            username: string;
            display_name: string;
            plan_id: string | null;
            plan_name: string;
            tier: VipTierId;
            duration_days: number;
            price_paid_hearts: number;
            source: VipSubscriptionRecord['source'];
            started_at: string;
            expires_at: string;
            created_at: string;
          }
        | undefined;
      if (prev) {
        const u = getUserById(userId)!;
        return {
          ok: true as const,
          user: mapUserRow(u),
          subscription: {
            id: prev.id,
            userId: prev.user_id,
            username: prev.username,
            displayName: prev.display_name?.trim() ? prev.display_name : prev.username,
            planId: prev.plan_id,
            planName: prev.plan_name,
            tier: prev.tier,
            durationDays: prev.duration_days,
            pricePaidHearts: prev.price_paid_hearts,
            source: prev.source,
            startedAt: prev.started_at,
            expiresAt: prev.expires_at,
            createdAt: prev.created_at,
          },
        };
      }
    }

    const user = getUserById(userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    if (user.is_banned) return { ok: false as const, error: 'Hisobingiz bloklangan.' };

    expireUserVipIfNeededSync(user);

    const planRow = db
      .prepare('SELECT * FROM vip_plans WHERE id = ? AND is_active = 1')
      .get(planId) as Parameters<typeof mapVipPlanRow>[0] | undefined;
    if (!planRow) return { ok: false as const, error: 'Tanlangan VIP tarif faol emas yoki topilmadi.' };

    const plan = mapVipPlanRow(planRow);
    if (user.hearts < plan.priceHearts) {
      return {
        ok: false as const,
        error: `VIP olish uchun ${plan.priceHearts} 🚬 kerak (balans: ${user.hearts} 🚬).`,
      };
    }

    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const newExpiry = computeStackedVipExpiry(user.vip_expires_at, plan.durationDays, nowMs);

    if (plan.priceHearts > 0) {
      db.prepare('UPDATE users SET hearts = hearts - ? WHERE id = ?').run(plan.priceHearts, userId);
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        userId,
        -plan.priceHearts,
        `${plan.name} obunasi faollashtirildi`,
        nowIso
      );
    }

    db.prepare(
      `UPDATE users
       SET vip_plan_id = ?, vip_tier = ?, vip_expires_at = ?, updated_at = ?
       WHERE id = ?`
    ).run(plan.id, plan.tier, newExpiry, nowIso, userId);

    const subId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO vip_subscriptions
       (id, user_id, plan_id, plan_name, tier, duration_days, price_paid_hearts, source, idempotency_key, started_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, 'purchase', ?, ?, ?, ?)`
    ).run(
      subId,
      userId,
      plan.id,
      plan.name,
      plan.tier,
      plan.durationDays,
      plan.priceHearts,
      cleanKey,
      nowIso,
      newExpiry,
      nowIso
    );

    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
       VALUES (?, ?, 'reward', ?, ?, 0, ?)`
    ).run(
      crypto.randomUUID(),
      userId,
      `${plan.name} faollashtirildi!`,
      `VIP Premium maqomingiz ${new Date(newExpiry).toLocaleDateString('uz-UZ')} gacha amal qiladi.`,
      nowIso
    );

    const updatedUser = getUserById(userId)!;
    return {
      ok: true as const,
      user: mapUserRow(updatedUser),
      subscription: {
        id: subId,
        userId,
        username: updatedUser.username,
        displayName: updatedUser.display_name?.trim()
          ? updatedUser.display_name
          : updatedUser.username,
        planId: plan.id,
        planName: plan.name,
        tier: plan.tier,
        durationDays: plan.durationDays,
        pricePaidHearts: plan.priceHearts,
        source: 'purchase' as const,
        startedAt: nowIso,
        expiresAt: newExpiry,
        createdAt: nowIso,
      },
    };
  });

  return tx.immediate();
}

export function adminGrantOrExtendVip(params: {
  userId: string;
  planId?: string | null;
  durationDays: number;
  tier?: VipTierId;
}): { ok: true; user: UserProfile } | { ok: false; error: string } {
  const days = Math.trunc(Number(params.durationDays));
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return { ok: false, error: 'VIP muddati 1 dan 3650 kungacha bo‘lishi kerak.' };
  }

  const tx = db.transaction(() => {
    const user = getUserById(params.userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    const hadActive = expireUserVipIfNeededSync(user);

    let planName = `Admin VIP (${days} kun)`;
    let planId: string | null = null;
    let tier: VipTierId =
      params.tier && ALLOWED_VIP_TIERS.has(params.tier) ? params.tier : 'gold';

    if (params.planId) {
      const pRow = db.prepare('SELECT * FROM vip_plans WHERE id = ?').get(params.planId) as
        | Parameters<typeof mapVipPlanRow>[0]
        | undefined;
      if (pRow) {
        const mapped = mapVipPlanRow(pRow);
        planId = mapped.id;
        planName = mapped.name;
        tier = mapped.tier;
      }
    }

    const nowIso = new Date().toISOString();
    const newExpiry = computeStackedVipExpiry(user.vip_expires_at, days);

    db.prepare(
      `UPDATE users SET vip_plan_id = ?, vip_tier = ?, vip_expires_at = ?, updated_at = ? WHERE id = ?`
    ).run(planId, tier, newExpiry, nowIso, params.userId);

    db.prepare(
      `INSERT INTO vip_subscriptions
       (id, user_id, plan_id, plan_name, tier, duration_days, price_paid_hearts, source, idempotency_key, started_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      params.userId,
      planId,
      planName,
      tier,
      days,
      hadActive ? 'admin_extend' : 'admin_grant',
      nowIso,
      newExpiry,
      nowIso
    );

    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
       VALUES (?, ?, 'admin', 'VIP maqom berildi', ?, 0, ?)`
    ).run(
      crypto.randomUUID(),
      params.userId,
      `Administrator sizga ${days} kunlik ${planName} maqomini berdi.`,
      nowIso
    );

    const updated = getUserById(params.userId)!;
    return { ok: true as const, user: mapUserRow(updated) };
  });

  return tx.immediate();
}

export function adminRevokeVip(
  userId: string
): { ok: true; user: UserProfile } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    const nowIso = new Date().toISOString();
    // Force expiration timestamp to past and run standard expiry cleanup so non-VIP stats/level remain 100% intact
    db.prepare('UPDATE users SET vip_expires_at = ? WHERE id = ?').run(
      new Date(Date.now() - 1000).toISOString(),
      userId
    );
    const refreshed = getUserById(userId)!;
    expireUserVipIfNeededSync(refreshed);

    db.prepare(
      `INSERT INTO vip_subscriptions
       (id, user_id, plan_id, plan_name, tier, duration_days, price_paid_hearts, source, idempotency_key, started_at, expires_at, created_at)
       VALUES (?, ?, NULL, 'Admin bekor qildi', 'gold', 0, 0, 'revoke', NULL, ?, ?, ?)`
    ).run(crypto.randomUUID(), userId, nowIso, nowIso, nowIso);

    return { ok: true as const, user: mapUserRow(getUserById(userId)!) };
  });
  return tx.immediate();
}

export function getAdminVipOverview(): AdminVipOverview {
  expireAllExpiredVipsBatch();
  const plans = listVipPlans(true);
  const featureFlags = getVipFeatureFlagsFromDb();
  const nowIso = new Date().toISOString();

  const activeRows = db
    .prepare(
      `SELECT u.id, u.username, u.display_name, u.vip_tier, u.vip_expires_at,
              vp.name as vip_plan_name
       FROM users u
       LEFT JOIN vip_plans vp ON vp.id = u.vip_plan_id
       WHERE u.vip_expires_at IS NOT NULL AND u.vip_expires_at > ?
       ORDER BY u.vip_expires_at ASC`
    )
    .all(nowIso) as Array<{
    id: string;
    username: string;
    display_name: string;
    vip_tier: VipTierId | null;
    vip_expires_at: string;
    vip_plan_name: string | null;
  }>;

  const historyRows = db
    .prepare(
      `SELECT vs.id, vs.user_id as userId, COALESCE(u.username, 'Noma’lum') as username,
              COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as displayName,
              vs.plan_id as planId, vs.plan_name as planName, vs.tier,
              vs.duration_days as durationDays, vs.price_paid_hearts as pricePaidHearts,
              vs.source, vs.started_at as startedAt, vs.expires_at as expiresAt,
              vs.created_at as createdAt
       FROM vip_subscriptions vs
       LEFT JOIN users u ON u.id = vs.user_id
       ORDER BY vs.created_at DESC
       LIMIT 60`
    )
    .all() as VipSubscriptionRecord[];

  const revRow = db
    .prepare(
      `SELECT COUNT(*) as totalSubs, COALESCE(SUM(price_paid_hearts), 0) as revenue
       FROM vip_subscriptions WHERE source = 'purchase'`
    )
    .get() as { totalSubs: number; revenue: number };

  return {
    plans,
    featureFlags,
    activeVipUsers: activeRows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name?.trim() ? r.display_name : r.username,
      vipTier: r.vip_tier || 'gold',
      vipPlanName: r.vip_plan_name || (r.vip_tier ? `VIP ${r.vip_tier}` : 'VIP Premium'),
      vipExpiresAt: r.vip_expires_at,
    })),
    history: historyRows,
    stats: {
      activeVipCount: activeRows.length,
      totalSubscriptions: revRow?.totalSubs ?? 0,
      totalVipRevenueHearts: revRow?.revenue ?? 0,
    },
  };
}

// --- PROFILE COSMETICS, CUSTOMIZATION & ASSET UPLOAD ---

function mapCosmeticRow(row: {
  id: string;
  slug: string;
  name: string;
  description: string;
  category: string;
  access_type: string;
  required_level: number;
  price_hearts: number;
  css_class: string;
  preview_value: string;
  asset_url: string | null;
  is_animated: number;
  is_active: number;
  sort_order: number;
  created_at: string;
  updated_at: string;
}): ProfileCosmeticItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category as CosmeticCategory,
    accessType: row.access_type as CosmeticAccessType,
    requiredLevel: row.required_level,
    priceHearts: row.price_hearts,
    cssClass: row.css_class,
    previewValue: row.preview_value,
    assetUrl: row.asset_url,
    isAnimated: Boolean(row.is_animated),
    isActive: Boolean(row.is_active),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listProfileCosmetics(includeInactive = false): ProfileCosmeticItem[] {
  const rows = db
    .prepare(
      `SELECT * FROM profile_cosmetics ${includeInactive ? '' : 'WHERE is_active = 1'} ORDER BY category ASC, sort_order ASC, required_level ASC`
    )
    .all() as Parameters<typeof mapCosmeticRow>[0][];
  return rows.map(mapCosmeticRow);
}

export function getUserCosmeticsOverview(userId: string): UserCosmeticsOverview {
  const catalog = listProfileCosmetics(false);
  const unlockedRows = db
    .prepare('SELECT cosmetic_id FROM user_unlocked_cosmetics WHERE user_id = ?')
    .all(userId) as Array<{ cosmetic_id: string }>;

  const gifts = db
    .prepare(
      `SELECT vg.id, COALESCE(u.username, 'Noma’lum') as senderUsername,
              COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as senderDisplayName,
              vg.gift_name as giftName, vg.gift_asset_url as giftAssetUrl,
              vg.gift_preview_value as giftPreviewValue, vg.message, vg.created_at as createdAt
       FROM vip_gifts_sent vg
       LEFT JOIN users u ON u.id = vg.sender_id
       WHERE vg.receiver_id = ?
       ORDER BY vg.created_at DESC
       LIMIT 20`
    )
    .all(userId) as UserCosmeticsOverview['recentVipGifts'];

  return {
    catalog,
    unlockedIds: unlockedRows.map((r) => r.cosmetic_id),
    vipPlans: listVipPlans(false),
    vipFeatureFlags: getVipFeatureFlagsFromDb(),
    recentVipGifts: gifts,
  };
}

export function unlockOrBuyCosmetic(
  userId: string,
  cosmeticId: string
):
  | { ok: true; user: UserProfile; cosmetic: ProfileCosmeticItem }
  | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    if (user.is_banned) return { ok: false as const, error: 'Hisobingiz bloklangan.' };
    const vipActive = expireUserVipIfNeededSync(user);

    const row = db
      .prepare('SELECT * FROM profile_cosmetics WHERE id = ? AND is_active = 1')
      .get(cosmeticId) as Parameters<typeof mapCosmeticRow>[0] | undefined;
    if (!row) return { ok: false as const, error: 'Bezak topilmadi.' };
    const cosmetic = mapCosmeticRow(row);

    const already = db
      .prepare('SELECT 1 FROM user_unlocked_cosmetics WHERE user_id = ? AND cosmetic_id = ?')
      .get(userId, cosmeticId);
    if (already || cosmetic.accessType === 'free') {
      return { ok: true as const, user: mapUserRow(user), cosmetic };
    }

    const levels = getLevelConfigsFromDb();
    const lvl = resolveLevelFromExp(user.exp ?? 0, levels);
    const now = new Date().toISOString();

    if (cosmetic.accessType === 'level') {
      if (lvl.level < cosmetic.requiredLevel) {
        return {
          ok: false as const,
          error: `Bu bezak ${cosmetic.requiredLevel}-darajada ochiladi (sizda: ${lvl.level}-daraja).`,
        };
      }
      db.prepare(
        `INSERT OR IGNORE INTO user_unlocked_cosmetics (user_id, cosmetic_id, source, unlocked_at)
         VALUES (?, ?, 'level', ?)`
      ).run(userId, cosmeticId, now);
    } else if (cosmetic.accessType === 'vip') {
      if (!vipActive) {
        return { ok: false as const, error: 'Bu bezak faqat faol VIP foydalanuvchilar uchun.' };
      }
      return { ok: true as const, user: mapUserRow(user), cosmetic };
    } else if (cosmetic.accessType === 'hearts') {
      if (user.hearts < cosmetic.priceHearts) {
        return {
          ok: false as const,
          error: `Bu bezak uchun ${cosmetic.priceHearts} 🚬 kerak (balans: ${user.hearts} 🚬).`,
        };
      }
      if (cosmetic.priceHearts > 0) {
        db.prepare('UPDATE users SET hearts = hearts - ? WHERE id = ?').run(
          cosmetic.priceHearts,
          userId
        );
        db.prepare(
          `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
           VALUES (?, ?, NULL, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          userId,
          -cosmetic.priceHearts,
          `Profil bezagi xarid qilindi: ${cosmetic.name}`,
          now
        );
      }
      db.prepare(
        `INSERT OR IGNORE INTO user_unlocked_cosmetics (user_id, cosmetic_id, source, unlocked_at)
         VALUES (?, ?, 'purchase', ?)`
      ).run(userId, cosmeticId, now);
    }

    return { ok: true as const, user: mapUserRow(getUserById(userId)!), cosmetic };
  });

  return tx.immediate();
}

export function equipCosmetic(
  userId: string,
  category: CosmeticCategory,
  cosmeticId: string | null
): { ok: true; user: UserProfile } | { ok: false; error: string } {
  if (!ALLOWED_COSMETIC_CATEGORIES.has(category) || category === 'gift') {
    return { ok: false, error: 'Noto‘g‘ri bezak kategoriyasi.' };
  }

  const colMap: Record<Exclude<CosmeticCategory, 'gift'>, string> = {
    frame: 'equipped_frame_id',
    background: 'equipped_bg_id',
    nick_effect: 'equipped_nick_effect_id',
    title: 'equipped_title_id',
    animation: 'equipped_anim_id',
  };
  const column = colMap[category];

  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    const vipActive = expireUserVipIfNeededSync(user);
    const flags = getVipFeatureFlagsFromDb();

    if (!cosmeticId) {
      db.prepare(`UPDATE users SET ${column} = NULL, updated_at = ? WHERE id = ?`).run(
        new Date().toISOString(),
        userId
      );
      return { ok: true as const, user: mapUserRow(getUserById(userId)!) };
    }

    const row = db
      .prepare('SELECT * FROM profile_cosmetics WHERE id = ? AND is_active = 1')
      .get(cosmeticId) as Parameters<typeof mapCosmeticRow>[0] | undefined;
    if (!row) return { ok: false as const, error: 'Bezak topilmadi.' };
    const item = mapCosmeticRow(row);
    if (item.category !== category) {
      return { ok: false as const, error: 'Bezak kategoriyasi mos emas.' };
    }

    const levels = getLevelConfigsFromDb();
    const lvl = resolveLevelFromExp(user.exp ?? 0, levels);

    if (item.accessType === 'vip') {
      if (!vipActive) {
        return { ok: false as const, error: 'Bu VIP bezakni qo‘yish uchun faol VIP kerak.' };
      }
      if (category === 'frame' && !flags.avatarFrames) {
        return { ok: false as const, error: 'VIP avatar ramkalari hozir admin tomonidan o‘chirilgan.' };
      }
      if (category === 'frame' && item.isAnimated && !flags.animatedFrames) {
        return { ok: false as const, error: 'Animatsiyali VIP ramkalar hozir o‘chirilgan.' };
      }
      if (category === 'background' && !flags.profileBackgrounds) {
        return { ok: false as const, error: 'VIP profil fonlari hozir o‘chirilgan.' };
      }
      if (category === 'nick_effect' && !flags.nickColors) {
        return { ok: false as const, error: 'VIP nik ranglari hozir o‘chirilgan.' };
      }
      if (category === 'nick_effect' && item.isAnimated && !flags.animatedNickEffects) {
        return { ok: false as const, error: 'Animatsiyali VIP nik effektlari hozir o‘chirilgan.' };
      }
      if (category === 'title' && !flags.vipTitles) {
        return { ok: false as const, error: 'VIP unvonlar hozir o‘chirilgan.' };
      }
      if (category === 'animation' && !flags.profileAnimations) {
        return { ok: false as const, error: 'VIP profil animatsiyalari hozir o‘chirilgan.' };
      }
    } else if (item.accessType === 'level') {
      if (lvl.level < item.requiredLevel) {
        return {
          ok: false as const,
          error: `Bu bezak ${item.requiredLevel}-darajada ochiladi.`,
        };
      }
    } else if (item.accessType === 'hearts') {
      const unlocked = db
        .prepare('SELECT 1 FROM user_unlocked_cosmetics WHERE user_id = ? AND cosmetic_id = ?')
        .get(userId, item.id);
      if (!unlocked) {
        return { ok: false as const, error: 'Avval bu bezakni sotib oling.' };
      }
    }

    db.prepare(`UPDATE users SET ${column} = ?, updated_at = ? WHERE id = ?`).run(
      item.id,
      new Date().toISOString(),
      userId
    );

    return { ok: true as const, user: mapUserRow(getUserById(userId)!) };
  });

  return tx.immediate();
}

export function sendVipGiftToUser(params: {
  senderId: string;
  targetUsernameOrId: string;
  cosmeticId: string;
  message?: string;
  idempotencyKey?: string;
}): { ok: true; user: UserProfile } | { ok: false; error: string } {
  const flags = getVipFeatureFlagsFromDb();
  if (!flags.vipGifts) {
    return { ok: false, error: 'VIP sovg‘alar hozir administrator tomonidan o‘chirilgan.' };
  }

  const key =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim()
      ? params.idempotencyKey.trim().slice(0, 80)
      : crypto.randomUUID();
  const cleanTarget = (params.targetUsernameOrId || '').trim().replace(/^@/, '');
  if (!cleanTarget) return { ok: false, error: 'Qabul qiluvchi username kiritilmadi.' };
  const cleanMsg =
    typeof params.message === 'string' && params.message.trim()
      ? params.message.trim().slice(0, 140)
      : null;

  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id FROM vip_gifts_sent WHERE sender_id = ? AND idempotency_key = ?')
      .get(params.senderId, key);
    if (existing) {
      return { ok: true as const, user: mapUserRow(getUserById(params.senderId)!) };
    }

    const sender = getUserById(params.senderId);
    if (!sender) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    if (sender.is_banned) return { ok: false as const, error: 'Hisobingiz bloklangan.' };
    const senderVip = expireUserVipIfNeededSync(sender);
    if (!senderVip) {
      return { ok: false as const, error: 'VIP sovg‘a yuborish uchun faol VIP maqomi kerak.' };
    }

    const target =
      (db
        .prepare('SELECT * FROM users WHERE id = ? OR username = ? COLLATE NOCASE')
        .get(cleanTarget, cleanTarget) as Parameters<typeof mapUserRow>[0] | undefined) ?? null;
    if (!target) {
      return { ok: false as const, error: `@${cleanTarget} foydalanuvchisi topilmadi.` };
    }
    if (target.id === sender.id) {
      return { ok: false as const, error: 'O‘zingizga VIP sovg‘a yubora olmaysiz.' };
    }

    const giftRow = db
      .prepare(
        `SELECT * FROM profile_cosmetics WHERE id = ? AND category = 'gift' AND is_active = 1`
      )
      .get(params.cosmeticId) as Parameters<typeof mapCosmeticRow>[0] | undefined;
    if (!giftRow) return { ok: false as const, error: 'VIP sovg‘a topilmadi.' };
    const gift = mapCosmeticRow(giftRow);

    if (sender.hearts < gift.priceHearts) {
      return {
        ok: false as const,
        error: `Sovg‘a uchun ${gift.priceHearts} 🚬 kerak (balans: ${sender.hearts} 🚬).`,
      };
    }

    const now = new Date().toISOString();
    if (gift.priceHearts > 0) {
      db.prepare('UPDATE users SET hearts = hearts - ? WHERE id = ?').run(
        gift.priceHearts,
        sender.id
      );
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto.randomUUID(),
        sender.id,
        -gift.priceHearts,
        `@${target.username} ga VIP sovg‘a: ${gift.name}`,
        now
      );
    }

    db.prepare(
      `INSERT INTO vip_gifts_sent
       (id, sender_id, receiver_id, cosmetic_id, gift_name, gift_asset_url, gift_preview_value, price_hearts, message, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      sender.id,
      target.id,
      gift.id,
      gift.name,
      gift.assetUrl,
      gift.previewValue || '👑',
      gift.priceHearts,
      cleanMsg,
      key,
      now
    );

    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
       VALUES (?, ?, 'reward', 'Sizga VIP sovg‘a keldi!', ?, 0, ?)`
    ).run(
      crypto.randomUUID(),
      target.id,
      `@${sender.username} sizga ${gift.name} yubordi${cleanMsg ? `: "${cleanMsg}"` : '.'}`,
      now
    );

    return { ok: true as const, user: mapUserRow(getUserById(sender.id)!) };
  });

  return tx.immediate();
}

export function saveCosmeticUploadedAsset(
  dataUrl: string
): { ok: true; assetUrl: string } | { ok: false; error: string } {
  const match =
    /^data:(image\/png|image\/jpeg|image\/webp|image\/svg\+xml|application\/json);base64,([A-Za-z0-9+/=]+)$/i.exec(
      (dataUrl || '').trim()
    );
  if (!match) {
    return {
      ok: false,
      error: 'Faqat PNG, JPG, WEBP, SVG yoki Lottie JSON fayl yuklash mumkin.',
    };
  }
  const mime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length === 0 || buffer.length > 1_500_000) {
    return { ok: false, error: 'Fayl hajmi 1.5 MB dan oshmasligi kerak.' };
  }

  let ext = 'png';
  if (mime === 'image/jpeg') ext = 'jpg';
  else if (mime === 'image/webp') ext = 'webp';
  else if (mime === 'image/svg+xml') {
    const svgText = buffer.toString('utf8');
    if (/<script|on\w+\s*=|javascript:/i.test(svgText)) {
      return { ok: false, error: 'SVG faylda ruxsat etilmagan skript bor.' };
    }
    ext = 'svg';
  } else if (mime === 'application/json') {
    try {
      const parsed = JSON.parse(buffer.toString('utf8'));
      if (!parsed || typeof parsed !== 'object') {
        return { ok: false, error: 'Noto‘g‘ri JSON formati.' };
      }
    } catch {
      return { ok: false, error: 'JSON faylni o‘qib bo‘lmadi.' };
    }
    ext = 'json';
  }

  const fileName = `cosmetic-${Date.now()}-${crypto.randomBytes(6).toString('hex')}.${ext}`;
  const fullPath = path.join(COSMETIC_ASSETS_DIR, fileName);
  fs.writeFileSync(fullPath, buffer);
  const storedMime = mime === 'application/json' ? 'application/json; charset=utf-8' : mime;
  saveStoredAsset(`cosmetic-assets/${fileName}`, storedMime, buffer);
  return { ok: true, assetUrl: `/api/cosmetic-assets/${fileName}` };
}

export function resolveSafeCosmeticAssetPath(fileName: string): string | null {
  const safeName = path.basename(fileName || '');
  if (!/^cosmetic-[a-zA-Z0-9_-]+\.(png|jpg|webp|svg|json)$/.test(safeName)) {
    return null;
  }
  const resolved = path.resolve(COSMETIC_ASSETS_DIR, safeName);
  const root = path.resolve(COSMETIC_ASSETS_DIR);
  if (!resolved.startsWith(`${root}${path.sep}`)) return null;
  if (!fs.existsSync(resolved)) return null;
  return resolved;
}

function sanitizeCosmeticCssClass(category: CosmeticCategory, rawClass: string | undefined): string {
  const clean = (rawClass || '').trim();
  if (category === 'frame') return ALLOWED_FRAME_CLASSES.has(clean) ? clean : 'frame-vip-gold-pulse';
  if (category === 'background') return ALLOWED_BG_CLASSES.has(clean) ? clean : 'bg-profile-vip-nebula';
  if (category === 'nick_effect') return ALLOWED_NICK_CLASSES.has(clean) ? clean : 'nick-vip-gold-shimmer';
  if (category === 'animation') return ALLOWED_ANIM_CLASSES.has(clean) ? clean : 'anim-vip-aurora';
  return clean.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 48);
}

export function getAdminCosmeticsOverview(): AdminCosmeticsOverview {
  const cosmetics = listProfileCosmetics(true);
  const unlockedRow = db
    .prepare('SELECT COUNT(*) as cnt FROM user_unlocked_cosmetics')
    .get() as { cnt: number };

  return {
    cosmetics,
    stats: {
      totalCosmetics: cosmetics.length,
      activeCosmetics: cosmetics.filter((c) => c.isActive).length,
      vipCosmetics: cosmetics.filter((c) => c.accessType === 'vip').length,
      unlockedCount: unlockedRow?.cnt ?? 0,
    },
  };
}

export function createProfileCosmeticAdmin(input: {
  slug?: string;
  name: string;
  description?: string;
  category: CosmeticCategory;
  accessType: CosmeticAccessType;
  requiredLevel?: number;
  priceHearts?: number;
  cssClass?: string;
  previewValue?: string;
  assetUrl?: string | null;
  isAnimated?: boolean;
  isActive?: boolean;
  sortOrder?: number;
}): { ok: true; cosmetic: ProfileCosmeticItem } | { ok: false; error: string } {
  const name = (input.name || '').trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: 'Bezak nomi kamida 2 ta belgi bo‘lsin.' };
  if (!ALLOWED_COSMETIC_CATEGORIES.has(input.category)) {
    return { ok: false, error: 'Noto‘g‘ri kategoriya.' };
  }
  if (!ALLOWED_COSMETIC_ACCESS.has(input.accessType)) {
    return { ok: false, error: 'Noto‘g‘ri kirish turi.' };
  }

  const requiredLevel = Math.max(1, Math.min(1000, Math.trunc(Number(input.requiredLevel ?? 1))));
  const priceHearts = Math.max(0, Math.min(1_000_000, Math.trunc(Number(input.priceHearts ?? 0))));
  const slug = (input.slug || `${input.category}_${Date.now()}`)
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]/g, '_')
    .slice(0, 48);
  if (!slug) return { ok: false, error: 'Slug noto‘g‘ri.' };
  const exists = db.prepare('SELECT id FROM profile_cosmetics WHERE slug = ?').get(slug);
  if (exists) return { ok: false, error: 'Bu slug bilan bezak mavjud.' };

  const id = `cos-${crypto.randomBytes(5).toString('hex')}`;
  const now = new Date().toISOString();
  const cssClass = sanitizeCosmeticCssClass(input.category, input.cssClass);

  let safeAssetUrl: string | null = null;
  if (typeof input.assetUrl === 'string' && input.assetUrl.trim()) {
    const trimmed = input.assetUrl.trim();
    if (trimmed.startsWith('data:')) {
      const uploaded = saveCosmeticUploadedAsset(trimmed);
      if (!uploaded.ok) return uploaded;
      safeAssetUrl = uploaded.assetUrl;
    } else if (/^\/api\/cosmetic-assets\/cosmetic-[a-zA-Z0-9_.-]+$/.test(trimmed)) {
      safeAssetUrl = trimmed;
    }
  }

  db.prepare(
    `INSERT INTO profile_cosmetics
     (id, slug, name, description, category, access_type, required_level, price_hearts, css_class, preview_value, asset_url, is_animated, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    slug,
    name,
    (input.description || '').trim().slice(0, 240),
    input.category,
    input.accessType,
    requiredLevel,
    priceHearts,
    cssClass,
    (input.previewValue || '').trim().slice(0, 48),
    safeAssetUrl,
    input.isAnimated ? 1 : 0,
    input.isActive === false ? 0 : 1,
    Math.trunc(Number(input.sortOrder ?? 50)),
    now,
    now
  );

  const row = db.prepare('SELECT * FROM profile_cosmetics WHERE id = ?').get(id) as Parameters<
    typeof mapCosmeticRow
  >[0];
  return { ok: true, cosmetic: mapCosmeticRow(row) };
}

export function updateProfileCosmeticAdmin(
  id: string,
  patch: Partial<{
    name: string;
    description: string;
    accessType: CosmeticAccessType;
    requiredLevel: number;
    priceHearts: number;
    cssClass: string;
    previewValue: string;
    assetUrl: string | null;
    isAnimated: boolean;
    isActive: boolean;
    sortOrder: number;
  }>
): { ok: true; cosmetic: ProfileCosmeticItem } | { ok: false; error: string } {
  const existing = db.prepare('SELECT * FROM profile_cosmetics WHERE id = ?').get(id) as
    | Parameters<typeof mapCosmeticRow>[0]
    | undefined;
  if (!existing) return { ok: false, error: 'Bezak topilmadi.' };

  const name = patch.name !== undefined ? patch.name.trim().slice(0, 60) : existing.name;
  if (name.length < 2) return { ok: false, error: 'Bezak nomi kamida 2 ta belgi bo‘lsin.' };

  const accessType =
    patch.accessType && ALLOWED_COSMETIC_ACCESS.has(patch.accessType)
      ? patch.accessType
      : (existing.access_type as CosmeticAccessType);
  const requiredLevel =
    patch.requiredLevel !== undefined
      ? Math.max(1, Math.min(1000, Math.trunc(Number(patch.requiredLevel))))
      : existing.required_level;
  const priceHearts =
    patch.priceHearts !== undefined
      ? Math.max(0, Math.min(1_000_000, Math.trunc(Number(patch.priceHearts))))
      : existing.price_hearts;
  const cssClass =
    patch.cssClass !== undefined
      ? sanitizeCosmeticCssClass(existing.category as CosmeticCategory, patch.cssClass)
      : existing.css_class;

  let assetUrl = existing.asset_url;
  if (patch.assetUrl !== undefined) {
    if (!patch.assetUrl) {
      assetUrl = null;
    } else if (patch.assetUrl.startsWith('data:')) {
      const uploaded = saveCosmeticUploadedAsset(patch.assetUrl);
      if (!uploaded.ok) return uploaded;
      assetUrl = uploaded.assetUrl;
    } else if (/^\/api\/cosmetic-assets\/cosmetic-[a-zA-Z0-9_.-]+$/.test(patch.assetUrl)) {
      assetUrl = patch.assetUrl;
    }
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE profile_cosmetics
     SET name = ?, description = ?, access_type = ?, required_level = ?, price_hearts = ?,
         css_class = ?, preview_value = ?, asset_url = ?, is_animated = ?, is_active = ?,
         sort_order = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    patch.description !== undefined ? patch.description.trim().slice(0, 240) : existing.description,
    accessType,
    requiredLevel,
    priceHearts,
    cssClass,
    patch.previewValue !== undefined
      ? patch.previewValue.trim().slice(0, 48)
      : existing.preview_value,
    assetUrl,
    patch.isAnimated !== undefined ? (patch.isAnimated ? 1 : 0) : existing.is_animated,
    patch.isActive !== undefined ? (patch.isActive ? 1 : 0) : existing.is_active,
    patch.sortOrder !== undefined ? Math.trunc(Number(patch.sortOrder)) : existing.sort_order,
    now,
    id
  );

  const updated = db.prepare('SELECT * FROM profile_cosmetics WHERE id = ?').get(id) as Parameters<
    typeof mapCosmeticRow
  >[0];
  return { ok: true, cosmetic: mapCosmeticRow(updated) };
}

export function deleteProfileCosmeticAdmin(id: string): boolean {
  const res = db.prepare('DELETE FROM profile_cosmetics WHERE id = ?').run(id);
  return res.changes > 0;
}
