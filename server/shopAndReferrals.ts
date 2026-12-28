import crypto from 'node:crypto';
import { resolveLevelFromExp } from '../src/game/economy';
import { calculateRankProgress } from '../src/game/ranks';
import { isMafiaRole } from '../src/game/roles';
import {
  DEFAULT_TABLE_THEME_ID,
  TABLE_THEMES,
  getTableTheme,
  isValidTableThemeId,
} from '../src/game/tableThemes';
import { parseStrictInteger } from '../src/utils/numberValidation';
import type {
  AdminReferralItem,
  AdminReferralOverview,
  AdminShopOverview,
  HeartPackage,
  HeartTopupOrder,
  LeaderboardEntry,
  LeaderboardFaction,
  LeaderboardPeriod,
  LeaderboardResponse,
  PlayerDossier,
  ReferralSummary,
  RoleId,
  ShopItemType,
  ShopProduct,
  ShopPurchaseItem,
  TableThemeDefinition,
  TableThemeId,
  TableThemesResponse,
  UserInventoryItem,
  VipTierId,
} from '../src/game/types';
import {
  createNotification,
  db,
  ensureUserReferralCode,
  expireUserVipIfNeededSync,
  getAppConfig,
  getLevelConfigsFromDb,
  getUserById,
  getUserItemCount,
  getUserProtectionCount,
  getVipFeatureFlagsFromDb,
  mapUserRow,
  resolveCosmeticSummaryForUser,
  setAppConfig,
} from './db';

export function hashClientIp(rawIp: string | undefined | null): string | null {
  if (!rawIp || typeof rawIp !== 'string') return null;
  const clean = rawIp.trim();
  if (!clean) return null;
  return crypto.createHash('sha256').update(`qs-ref-ip:${clean}`).digest('hex').slice(0, 24);
}

export function getReferralRewardHearts(): number {
  const raw = getAppConfig('referral_reward_hearts');
  if (raw === null) return 20;
  const parsed = Math.trunc(Number(raw));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1000 ? parsed : 20;
}

export function setReferralRewardHearts(amount: number): number {
  const safe = Math.max(0, Math.min(1000, Math.trunc(amount)));
  setAppConfig('referral_reward_hearts', String(safe));
  return safe;
}

export function generateRoomInviteToken(): string {
  return crypto.randomBytes(12).toString('base64url');
}

export function sanitizeCodeToken(raw: unknown, maxLen = 64): string {
  if (typeof raw !== 'string') return '';
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, maxLen);
}

export function parseStartParam(
  raw: unknown
): { type: 'referral' | 'room' | 'battle'; value: string } | null {
  const clean = sanitizeCodeToken(raw, 80);
  if (!clean) return null;
  if (clean.startsWith('ref_')) {
    const code = sanitizeCodeToken(clean.slice(4), 32).toUpperCase();
    return code.length >= 4 ? { type: 'referral', value: code } : null;
  }
  if (clean.startsWith('room_')) {
    const token = sanitizeCodeToken(clean.slice(5), 48);
    return token.length >= 8 ? { type: 'room', value: token } : null;
  }
  if (clean.startsWith('battle_')) {
    const token = sanitizeCodeToken(clean.slice(7), 48);
    return token.length >= 6 ? { type: 'battle', value: token } : null;
  }
  return null;
}

export function getPublicBaseUrl(reqHost?: string, proto?: string): string {
  const configured = (
    process.env.TELEGRAM_WEBAPP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    ''
  ).replace(/\/+$/, '');
  if (configured) return configured;
  if (reqHost) {
    const safeProto = proto === 'https' ? 'https' : 'http';
    return `${safeProto}://${reqHost}`;
  }
  return '';
}

export function buildShortInviteLink(
  kind: 'ref' | 'room' | 'battle',
  codeOrToken: string,
  baseUrl: string,
  botUsername?: string | null
): string {
  const cleanBot = (botUsername || '').trim().replace(/^@/, '');
  const cleanToken = sanitizeCodeToken(codeOrToken, 64);
  if (cleanBot && /^[a-zA-Z0-9_]{4,32}$/.test(cleanBot) && cleanToken) {
    return `https://t.me/${cleanBot}?start=${kind}_${cleanToken}`;
  }
  const invitePath =
    kind === 'ref'
      ? `/invite/${encodeURIComponent(cleanToken)}`
      : kind === 'battle'
        ? `/battle-invite/${encodeURIComponent(cleanToken)}`
        : `/room-invite/${encodeURIComponent(cleanToken)}`;
  return baseUrl ? `${baseUrl.replace(/\/+$/, '')}${invitePath}` : invitePath;
}

// --- SHOP PRODUCTS & INVENTORY ---

interface DbProductRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  item_type: string;
  price_hearts: number;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function normalizeShopItemType(raw: unknown): ShopItemType {
  if (raw === 'protection' || raw === 'documents' || raw === 'active_role') {
    return raw;
  }
  return 'other';
}

function mapProduct(row: DbProductRow): ShopProduct {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    itemType: normalizeShopItemType(row.item_type),
    priceHearts: row.price_hearts,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listShopProducts(includeInactive = false): ShopProduct[] {
  const rows = (
    includeInactive
      ? db.prepare('SELECT * FROM shop_products ORDER BY created_at ASC').all()
      : db.prepare('SELECT * FROM shop_products WHERE is_active = 1 ORDER BY created_at ASC').all()
  ) as DbProductRow[];
  return rows.map(mapProduct);
}

export function getUserInventory(userId: string): UserInventoryItem[] {
  return db
    .prepare(
      `SELECT
         sp.id as productId,
         sp.slug,
         sp.name,
         sp.item_type as itemType,
         ui.quantity
       FROM user_inventory ui
       JOIN shop_products sp ON sp.id = ui.product_id
       WHERE ui.user_id = ? AND ui.quantity > 0
       ORDER BY sp.created_at ASC`
    )
    .all(userId) as UserInventoryItem[];
}

export function getUserShopPurchases(userId: string, limit = 30): ShopPurchaseItem[] {
  return db
    .prepare(
      `SELECT
         p.id,
         p.product_id as productId,
         COALESCE(sp.name, 'Mahsulot') as productName,
         p.quantity,
         p.unit_price as unitPrice,
         p.total_price as totalPrice,
         p.created_at as createdAt
       FROM shop_purchases p
       LEFT JOIN shop_products sp ON sp.id = p.product_id
       WHERE p.user_id = ?
       ORDER BY p.created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as ShopPurchaseItem[];
}

export function purchaseShopProduct(params: {
  userId: string;
  productId: string;
  quantity?: number;
  idempotencyKey?: string;
}):
  | {
      ok: true;
      duplicate: boolean;
      purchase: ShopPurchaseItem;
      user: ReturnType<typeof mapUserRow>;
      inventory: UserInventoryItem[];
    }
  | { ok: false; error: string } {
  const safeQty = Math.trunc(Number(params.quantity ?? 1));
  if (!Number.isFinite(safeQty) || safeQty < 1 || safeQty > 10) {
    return { ok: false, error: 'Xarid miqdori 1 dan 10 gacha bo‘lishi kerak.' };
  }

  const idemKey =
    typeof params.idempotencyKey === 'string' && params.idempotencyKey.trim().length >= 8
      ? params.idempotencyKey.trim().slice(0, 120)
      : `auto-${crypto.randomUUID()}`;

  const tx = db.transaction(() => {
    // Check idempotency key first so duplicate clicks/retries never double-charge
    const existingPurchase = db
      .prepare(
        `SELECT
           p.id,
           p.user_id as userId,
           p.product_id as productId,
           COALESCE(sp.name, 'Mahsulot') as productName,
           p.quantity,
           p.unit_price as unitPrice,
           p.total_price as totalPrice,
           p.created_at as createdAt
         FROM shop_purchases p
         LEFT JOIN shop_products sp ON sp.id = p.product_id
         WHERE p.idempotency_key = ?`
      )
      .get(idemKey) as (ShopPurchaseItem & { userId: string }) | undefined;

    if (existingPurchase) {
      if (existingPurchase.userId !== params.userId) {
        return { ok: false as const, error: 'Takroriy so‘rov kaliti yaroqsiz.' };
      }
      const u = getUserById(params.userId)!;
      return {
        ok: true as const,
        duplicate: true,
        purchase: {
          id: existingPurchase.id,
          productId: existingPurchase.productId,
          productName: existingPurchase.productName,
          quantity: existingPurchase.quantity,
          unitPrice: existingPurchase.unitPrice,
          totalPrice: existingPurchase.totalPrice,
          createdAt: existingPurchase.createdAt,
        },
        user: mapUserRow(u),
        inventory: getUserInventory(params.userId),
      };
    }

    const product = db
      .prepare('SELECT * FROM shop_products WHERE id = ? OR slug = ?')
      .get(params.productId, params.productId) as DbProductRow | undefined;
    if (!product || !product.is_active) {
      return { ok: false as const, error: 'Mahsulot topilmadi yoki hozir faol emas.' };
    }

    const user = getUserById(params.userId);
    if (!user) {
      return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    }
    if (user.is_banned) {
      return { ok: false as const, error: 'Bloklangan hisob xarid qila olmaydi.' };
    }

    // Price ALWAYS comes from server DB — never from frontend
    const totalPrice = product.price_hearts * safeQty;

    // Atomic balance check & deduction prevents negative balance race conditions
    const deductRes = db
      .prepare('UPDATE users SET hearts = hearts - ? WHERE id = ? AND hearts >= ?')
      .run(totalPrice, params.userId, totalPrice);
    if (deductRes.changes === 0) {
      return {
        ok: false as const,
        error: `Balans yetarli emas (${totalPrice} 🚬 kerak, hozir: ${user.hearts} 🚬).`,
      };
    }

    const now = new Date().toISOString();
    const purchaseId = crypto.randomUUID();
    db.prepare(
      `INSERT INTO shop_purchases (id, user_id, product_id, quantity, unit_price, total_price, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(purchaseId, params.userId, product.id, safeQty, product.price_hearts, totalPrice, idemKey, now);

    db.prepare(
      `INSERT INTO user_inventory (user_id, product_id, quantity, updated_at)
       VALUES (?, ?, ?, ?)
       ON CONFLICT(user_id, product_id)
       DO UPDATE SET quantity = quantity + excluded.quantity, updated_at = excluded.updated_at`
    ).run(params.userId, product.id, safeQty, now);

    db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(
      crypto.randomUUID(),
      params.userId,
      -totalPrice,
      `Do‘kon xaridi: ${product.name} (x${safeQty})`,
      now
    );

    createNotification(
      params.userId,
      'info',
      'Do‘kon xaridi',
      `${product.name} (x${safeQty}) inventaringizga qo‘shildi (-${totalPrice} 🚬).`
    );

    const updatedUser = getUserById(params.userId)!;
    return {
      ok: true as const,
      duplicate: false,
      purchase: {
        id: purchaseId,
        productId: product.id,
        productName: product.name,
        quantity: safeQty,
        unitPrice: product.price_hearts,
        totalPrice,
        createdAt: now,
      },
      user: mapUserRow(updatedUser),
      inventory: getUserInventory(params.userId),
    };
  });

  return tx.immediate();
}

export function consumeProtectionItemForMatch(params: {
  userId: string;
  matchId: string;
  roomId: string;
  round: number;
}): { ok: true; remaining: number } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const existing = db
      .prepare('SELECT id, status FROM protection_usages WHERE user_id = ? AND match_id = ?')
      .get(params.userId, params.matchId) as { id: string; status: string } | undefined;
    if (existing) {
      return {
        ok: false as const,
        error: 'Bir o‘yinda Himoya faqat bir marta ishlatilishi mumkin.',
      };
    }

    const row = db
      .prepare(
        `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'protection' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
      )
      .get(params.userId) as { productId: string; quantity: number } | undefined;

    if (!row) {
      return {
        ok: false as const,
        error: 'Inventaringizda Himoya yo‘q. Avval Do‘kondan xarid qiling.',
      };
    }

    const now = new Date().toISOString();
    const upd = db
      .prepare(
        'UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0'
      )
      .run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false as const, error: 'Himoya inventaridan yechishda xatolik yuz berdi.' };
    }

    db.prepare(
      `INSERT INTO protection_usages (id, user_id, match_id, room_id, round_activated, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    ).run(crypto.randomUUID(), params.userId, params.matchId, params.roomId, params.round, now);

    return { ok: true as const, remaining: getUserProtectionCount(params.userId) };
  });

  return tx.immediate();
}

export function markProtectionUsedResult(params: {
  userId: string;
  matchId: string;
  round: number;
  savedFrom: string;
}): void {
  db.prepare(
    `UPDATE protection_usages
     SET status = 'saved', round_resolved = ?, saved_from = ?, resolved_at = ?
     WHERE user_id = ? AND match_id = ? AND status = 'active'`
  ).run(params.round, params.savedFrom.slice(0, 80), new Date().toISOString(), params.userId, params.matchId);
}

export function consumeActiveRoleItemForMatch(params: {
  userId: string;
  matchId: string;
  roomId: string;
}): { ok: true; remaining: number } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const existing = db
      .prepare(
        "SELECT id FROM item_usages WHERE user_id = ? AND match_id = ? AND item_type = 'active_role'"
      )
      .get(params.userId, params.matchId);
    if (existing) {
      return { ok: false as const, error: 'Faol rol bu o‘yinda allaqachon ishlatilgan.' };
    }

    const row = db
      .prepare(
        `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'active_role' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
      )
      .get(params.userId) as { productId: string; quantity: number } | undefined;

    if (!row) {
      return { ok: false as const, error: 'Sumkada Faol rol yo‘q.' };
    }

    const now = new Date().toISOString();
    const upd = db
      .prepare(
        'UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0'
      )
      .run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false as const, error: 'Faol rol inventaridan yechilmadi.' };
    }

    db.prepare(
      `INSERT INTO item_usages (id, user_id, match_id, room_id, item_type, round, details, created_at)
       VALUES (?, ?, ?, ?, 'active_role', 0, 'match_start_active_role', ?)`
    ).run(crypto.randomUUID(), params.userId, params.matchId, params.roomId, now);

    return { ok: true as const, remaining: getUserItemCount(params.userId, 'active_role') };
  });

  return tx.immediate();
}

export function consumeDocumentsItemOnCheck(params: {
  userId: string;
  matchId: string;
  roomId: string;
  round: number;
}): { ok: true; remaining: number } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const existing = db
      .prepare(
        "SELECT id FROM item_usages WHERE user_id = ? AND match_id = ? AND item_type = 'documents' AND round = ?"
      )
      .get(params.userId, params.matchId, params.round);
    if (existing) {
      return { ok: false as const, error: 'Ushbu raundda Hujjatlar allaqachon ishlatilgan.' };
    }

    const row = db
      .prepare(
        `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'documents' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
      )
      .get(params.userId) as { productId: string; quantity: number } | undefined;

    if (!row) {
      return { ok: false as const, error: 'Sumkada Hujjatlar yo‘q.' };
    }

    const now = new Date().toISOString();
    const upd = db
      .prepare(
        'UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0'
      )
      .run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false as const, error: 'Hujjatlar inventaridan yechilmadi.' };
    }

    db.prepare(
      `INSERT INTO item_usages (id, user_id, match_id, room_id, item_type, round, details, created_at)
       VALUES (?, ?, ?, ?, 'documents', ?, 'komissar_check_spoofed', ?)`
    ).run(crypto.randomUUID(), params.userId, params.matchId, params.roomId, params.round, now);

    return { ok: true as const, remaining: getUserItemCount(params.userId, 'documents') };
  });

  return tx.immediate();
}

// --- HEART PACKAGES & TOP-UP ORDERS ---

interface DbHeartPackageRow {
  id: string;
  slug: string;
  title: string;
  hearts_amount: number;
  bonus_label: string | null;
  stars_price: number;
  uzs_price: number;
  is_active: number;
}

function mapHeartPackage(row: DbHeartPackageRow): HeartPackage {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    heartsAmount: row.hearts_amount,
    bonusLabel: row.bonus_label ?? null,
    starsPrice: row.stars_price,
    uzsPrice: row.uzs_price,
    isActive: Boolean(row.is_active),
  };
}

export function listHeartPackages(includeInactive = false): HeartPackage[] {
  const rows = (
    includeInactive
      ? db.prepare('SELECT * FROM shop_heart_packages ORDER BY sort_order ASC, hearts_amount ASC').all()
      : db
          .prepare(
            'SELECT * FROM shop_heart_packages WHERE is_active = 1 ORDER BY sort_order ASC, hearts_amount ASC'
          )
          .all()
  ) as DbHeartPackageRow[];
  return rows.map(mapHeartPackage);
}

export function getUserHeartOrders(userId: string, limit = 20): HeartTopupOrder[] {
  return db
    .prepare(
      `SELECT
         id,
         user_id as userId,
         package_id as packageId,
         package_title as packageTitle,
         hearts_amount as heartsAmount,
         payment_method as paymentMethod,
         stars_price as starsPrice,
         uzs_price as uzsPrice,
         status,
         note,
         admin_note as adminNote,
         created_at as createdAt,
         resolved_at as resolvedAt
       FROM heart_topup_orders
       WHERE user_id = ?
       ORDER BY created_at DESC
       LIMIT ?`
    )
    .all(userId, limit) as HeartTopupOrder[];
}

export function createHeartTopupOrder(params: {
  userId: string;
  packageId: string;
  paymentMethod: 'telegram_stars' | 'manual_admin';
  note?: string | null;
}): { ok: true; order: HeartTopupOrder; pkg: HeartPackage } | { ok: false; error: string } {
  const user = getUserById(params.userId);
  if (!user) return { ok: false, error: 'Foydalanuvchi topilmadi.' };
  if (user.is_banned) return { ok: false, error: 'Bloklangan hisob buyurtma bera olmaydi.' };

  const pkgRow = db
    .prepare('SELECT * FROM shop_heart_packages WHERE id = ? OR slug = ?')
    .get(params.packageId, params.packageId) as DbHeartPackageRow | undefined;
  if (!pkgRow || !pkgRow.is_active) {
    return { ok: false, error: '🚬 to‘plami topilmadi yoki hozir faol emas.' };
  }

  if (params.paymentMethod === 'manual_admin') {
    const pendingCount = (
      db
        .prepare(
          "SELECT COUNT(*) as c FROM heart_topup_orders WHERE user_id = ? AND payment_method = 'manual_admin' AND status = 'pending'"
        )
        .get(params.userId) as { c: number }
    ).c;
    if (pendingCount >= 3) {
      return {
        ok: false,
        error: 'Sizda 3 ta tasdiqlanmagan buyurtma bor. Admin ko‘rib chiqishini kuting.',
      };
    }
  }

  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const cleanNote =
    typeof params.note === 'string' && params.note.trim() ? params.note.trim().slice(0, 180) : null;

  db.prepare(
    `INSERT INTO heart_topup_orders
     (id, user_id, package_id, package_title, hearts_amount, payment_method, stars_price, uzs_price, status, note, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?)`
  ).run(
    id,
    params.userId,
    pkgRow.id,
    pkgRow.title,
    pkgRow.hearts_amount,
    params.paymentMethod,
    pkgRow.stars_price,
    pkgRow.uzs_price,
    cleanNote,
    now
  );

  const order: HeartTopupOrder = {
    id,
    userId: params.userId,
    username: user.username,
    displayName: user.display_name || user.username,
    packageId: pkgRow.id,
    packageTitle: pkgRow.title,
    heartsAmount: pkgRow.hearts_amount,
    paymentMethod: params.paymentMethod,
    starsPrice: pkgRow.stars_price,
    uzsPrice: pkgRow.uzs_price,
    status: 'pending',
    note: cleanNote,
    adminNote: null,
    createdAt: now,
    resolvedAt: null,
  };

  return { ok: true, order, pkg: mapHeartPackage(pkgRow) };
}

export function fulfillTelegramStarsOrder(params: {
  orderId: string;
  userId: string;
  telegramChargeId: string;
  currency: string;
  totalAmount: number;
}): { ok: true; duplicate: boolean; heartsCredited: number } | { ok: false; error: string } {
  const chargeId = params.telegramChargeId.trim();
  if (!chargeId) {
    return { ok: false, error: 'Telegram charge ID bo‘sh.' };
  }
  if (params.currency !== 'XTR') {
    return { ok: false, error: 'Valyuta XTR bo‘lishi shart.' };
  }

  const tx = db.transaction(() => {
    const alreadyCharge = db
      .prepare('SELECT id, hearts_amount FROM heart_topup_orders WHERE telegram_charge_id = ?')
      .get(chargeId) as { id: string; hearts_amount: number } | undefined;
    if (alreadyCharge) {
      return { ok: true as const, duplicate: true, heartsCredited: 0 };
    }

    const order = db
      .prepare('SELECT * FROM heart_topup_orders WHERE id = ?')
      .get(params.orderId) as
      | {
          id: string;
          user_id: string;
          package_title: string;
          hearts_amount: number;
          stars_price: number;
          status: string;
        }
      | undefined;

    if (!order) {
      return { ok: false as const, error: 'Buyurtma topilmadi.' };
    }
    if (order.user_id !== params.userId) {
      return { ok: false as const, error: 'Buyurtma egasi mos kelmadi.' };
    }
    if (order.status === 'paid') {
      return { ok: true as const, duplicate: true, heartsCredited: 0 };
    }
    if (order.status !== 'pending') {
      return { ok: false as const, error: 'Buyurtma allaqachon yopilgan.' };
    }
    if (Math.trunc(params.totalAmount) !== order.stars_price) {
      return { ok: false as const, error: 'Stars to‘lov summasi mos kelmadi.' };
    }

    const now = new Date().toISOString();
    const updOrder = db
      .prepare(
        "UPDATE heart_topup_orders SET status = 'paid', telegram_charge_id = ?, resolved_at = ? WHERE id = ? AND status = 'pending'"
      )
      .run(chargeId, now, order.id);
    if (updOrder.changes === 0) {
      return { ok: true as const, duplicate: true, heartsCredited: 0 };
    }

    db.prepare('UPDATE users SET hearts = hearts + ? WHERE id = ?').run(
      order.hearts_amount,
      order.user_id
    );
    db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(
      crypto.randomUUID(),
      order.user_id,
      order.hearts_amount,
      `Telegram Stars xaridi: ${order.package_title} (+${order.hearts_amount} 🚬)`,
      now
    );

    createNotification(
      order.user_id,
      'reward',
      'Balans to‘ldirildi!',
      `${order.package_title} xaridi tasdiqlandi: hisobingizga +${order.hearts_amount} 🚬 tushdi.`
    );

    return { ok: true as const, duplicate: false, heartsCredited: order.hearts_amount };
  });

  return tx.immediate();
}

export function getAdminHeartOrders(limit = 60): HeartTopupOrder[] {
  return db
    .prepare(
      `SELECT
         o.id,
         o.user_id as userId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as displayName,
         o.package_id as packageId,
         o.package_title as packageTitle,
         o.hearts_amount as heartsAmount,
         o.payment_method as paymentMethod,
         o.stars_price as starsPrice,
         o.uzs_price as uzsPrice,
         o.status,
         o.note,
         o.admin_note as adminNote,
         o.created_at as createdAt,
         o.resolved_at as resolvedAt
       FROM heart_topup_orders o
       LEFT JOIN users u ON u.id = o.user_id
       ORDER BY CASE WHEN o.status = 'pending' THEN 0 ELSE 1 END, o.created_at DESC
       LIMIT ?`
    )
    .all(limit) as HeartTopupOrder[];
}

export function adminReviewHeartOrder(params: {
  orderId: string;
  action: 'approve' | 'reject';
  adminNote?: string;
}):
  | { ok: true; order: HeartTopupOrder; updatedUser: ReturnType<typeof mapUserRow> | null }
  | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const order = db
      .prepare('SELECT * FROM heart_topup_orders WHERE id = ?')
      .get(params.orderId) as
      | {
          id: string;
          user_id: string;
          package_id: string;
          package_title: string;
          hearts_amount: number;
          payment_method: 'telegram_stars' | 'manual_admin';
          stars_price: number;
          uzs_price: number;
          status: string;
          note: string | null;
          created_at: string;
        }
      | undefined;

    if (!order) {
      return { ok: false as const, error: 'Buyurtma topilmadi.' };
    }
    if (order.status !== 'pending') {
      return { ok: false as const, error: 'Ushbu buyurtma allaqachon ko‘rib chiqilgan.' };
    }

    const now = new Date().toISOString();
    const cleanAdminNote =
      typeof params.adminNote === 'string' && params.adminNote.trim()
        ? params.adminNote.trim().slice(0, 180)
        : null;
    const nextStatus = params.action === 'approve' ? 'paid' : 'rejected';

    const upd = db
      .prepare(
        "UPDATE heart_topup_orders SET status = ?, admin_note = ?, resolved_at = ? WHERE id = ? AND status = 'pending'"
      )
      .run(nextStatus, cleanAdminNote, now, order.id);

    if (upd.changes === 0) {
      return { ok: false as const, error: 'Buyurtma holatini yangilab bo‘lmadi.' };
    }

    if (params.action === 'approve') {
      db.prepare('UPDATE users SET hearts = hearts + ? WHERE id = ?').run(
        order.hearts_amount,
        order.user_id
      );
      db.prepare(
        'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
      ).run(
        crypto.randomUUID(),
        order.user_id,
        order.hearts_amount,
        `Do‘kon to‘ldirish tasdiqlandi: ${order.package_title} (+${order.hearts_amount} 🚬)`,
        now
      );
      createNotification(
        order.user_id,
        'reward',
        'Balans to‘ldirildi!',
        `${order.package_title} (+${order.hearts_amount} 🚬) buyurtmangiz administrator tomonidan tasdiqlandi.`
      );
    } else {
      createNotification(
        order.user_id,
        'warning',
        'Buyurtma rad etildi',
        `${order.package_title} buyurtmangiz rad etildi.${cleanAdminNote ? ` Izoh: ${cleanAdminNote}` : ''}`
      );
    }

    const owner = getUserById(order.user_id);
    const resultOrder: HeartTopupOrder = {
      id: order.id,
      userId: order.user_id,
      username: owner?.username,
      displayName: owner ? owner.display_name || owner.username : undefined,
      packageId: order.package_id,
      packageTitle: order.package_title,
      heartsAmount: order.hearts_amount,
      paymentMethod: order.payment_method,
      starsPrice: order.stars_price,
      uzsPrice: order.uzs_price,
      status: nextStatus,
      note: order.note,
      adminNote: cleanAdminNote,
      createdAt: order.created_at,
      resolvedAt: now,
    };

    return {
      ok: true as const,
      order: resultOrder,
      updatedUser: owner ? mapUserRow(owner) : null,
    };
  });

  return tx.immediate();
}

// --- PLAYER DOSSIER (O‘YINCHI ISHI) ---

export function getPlayerDossier(
  userId: string,
  fallback?: { displayName?: string; username?: string; avatarId?: PlayerDossier['avatarId']; avatarUrl?: string | null }
): PlayerDossier | null {
  if (userId.startsWith('bot-')) {
    const rankProgress = calculateRankProgress(0);
    const cleanName = (fallback?.displayName || fallback?.username || 'Mashq o‘yinchisi').replace(
      /^\[Bot\]\s*/,
      ''
    );
    return {
      userId,
      displayName: cleanName,
      username: (fallback?.username || cleanName).replace(/^\[Bot\]\s*/, ''),
      avatarId: fallback?.avatarId || 'gentleman',
      avatarUrl: fallback?.avatarUrl ?? null,
      isBot: true,
      isAdmin: false,
      rating: 0,
      currentRankTitle: rankProgress.currentRank.title,
      nextRankTitle: rankProgress.nextRank?.title ?? null,
      nextThreshold: rankProgress.nextThreshold,
      pointsRemaining: rankProgress.pointsRemaining,
      progressPercent: 0,
      weeklyPoints: 0,
      weeklyRank: 0,
      gamesPlayed: 0,
      wins: 0,
      survivedCount: 0,
      factionStats: {
        town: { games: 0, wins: 0 },
        mafia: { games: 0, wins: 0 },
        manyak: { games: 0, wins: 0 },
      },
      bestRole: null,
    };
  }

  const user = getUserById(userId);
  if (!user) return null;

  const rankProgress = calculateRankProgress(user.rating);

  const mpRows = db
    .prepare(
      `SELECT mp.role, mp.is_winner as isWinner, mp.survived, mp.rating_delta as ratingDelta, m.ended_at as endedAt
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.user_id = ?`
    )
    .all(userId) as Array<{
    role: RoleId;
    isWinner: number;
    survived: number;
    ratingDelta: number;
    endedAt: string;
  }>;

  let survivedCount = 0;
  const factionStats = {
    town: { games: 0, wins: 0 },
    mafia: { games: 0, wins: 0 },
    manyak: { games: 0, wins: 0 },
  };
  const roleAgg = new Map<RoleId, { games: number; wins: number }>();

  for (const row of mpRows) {
    if (row.survived) survivedCount += 1;
    const isWin = Boolean(row.isWinner);
    if (row.role === 'manyak') {
      factionStats.manyak.games += 1;
      if (isWin) factionStats.manyak.wins += 1;
    } else if (isMafiaRole(row.role)) {
      factionStats.mafia.games += 1;
      if (isWin) factionStats.mafia.wins += 1;
    } else {
      factionStats.town.games += 1;
      if (isWin) factionStats.town.wins += 1;
    }

    const cur = roleAgg.get(row.role) ?? { games: 0, wins: 0 };
    cur.games += 1;
    if (isWin) cur.wins += 1;
    roleAgg.set(row.role, cur);
  }

  let bestRole: PlayerDossier['bestRole'] = null;
  for (const [role, agg] of roleAgg.entries()) {
    if (
      !bestRole ||
      agg.wins > bestRole.wins ||
      (agg.wins === bestRole.wins && agg.games > bestRole.games)
    ) {
      bestRole = { role, games: agg.games, wins: agg.wins };
    }
  }

  const weekAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();
  const weeklyRow = db
    .prepare(
      `SELECT COALESCE(SUM(mp.rating_delta), 0) as pts
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.user_id = ? AND m.ended_at >= ?`
    )
    .get(userId, weekAgoIso) as { pts: number } | undefined;
  const weeklyPoints = Math.max(0, weeklyRow?.pts ?? 0);

  const weeklyRankRows = db
    .prepare(
      `SELECT u.id as userId,
              COALESCE(SUM(CASE WHEN m.ended_at >= ? THEN mp.rating_delta ELSE 0 END), 0) as pts,
              u.rating as rating
       FROM users u
       LEFT JOIN match_players mp ON mp.user_id = u.id
       LEFT JOIN matches m ON m.id = mp.match_id
       GROUP BY u.id
       ORDER BY pts DESC, u.rating DESC, u.wins DESC, u.created_at ASC`
    )
    .all(weekAgoIso) as Array<{ userId: string; pts: number; rating: number }>;

  const idx = weeklyRankRows.findIndex((r) => r.userId === userId);
  const weeklyRank = idx >= 0 ? idx + 1 : 1;

  const vipActive = expireUserVipIfNeededSync(user);
  const levels = getLevelConfigsFromDb();
  const flags = getVipFeatureFlagsFromDb();
  const expSum = resolveLevelFromExp(user.exp ?? 0, levels);
  const cosmetics = resolveCosmeticSummaryForUser(user, vipActive, flags);

  return {
    userId: user.id,
    displayName: user.display_name?.trim() ? user.display_name : user.username,
    username: user.username,
    avatarId: user.avatar_id,
    avatarUrl: user.avatar_url ?? null,
    isBot: false,
    isAdmin: user.role === 'admin',
    rating: user.rating,
    currentRankTitle: rankProgress.currentRank.title,
    nextRankTitle: rankProgress.nextRank?.title ?? null,
    nextThreshold: rankProgress.nextThreshold,
    pointsRemaining: rankProgress.pointsRemaining,
    progressPercent: rankProgress.progressPercent,
    weeklyPoints,
    weeklyRank,
    gamesPlayed: Math.max(user.games_played, mpRows.length),
    wins: user.wins,
    survivedCount,
    factionStats,
    bestRole,
    exp: expSum.exp,
    level: expSum.level,
    levelTitle: expSum.title,
    nextLevelExp: expSum.nextLevelMinExp,
    expProgressPercent: expSum.progressPercent,
    winStreak: user.win_streak ?? 0,
    bestWinStreak: user.best_win_streak ?? 0,
    isVip: vipActive,
    vipTier: vipActive ? ((user.vip_tier as VipTierId | null) || 'gold') : null,
    vipExpiresAt: vipActive ? user.vip_expires_at ?? null : null,
    cosmetics,
  };
}

// --- ADMIN SHOP MANAGEMENT ---

export function getAdminShopOverview(): AdminShopOverview {
  const products = listShopProducts(true).map((p) => {
    const agg = db
      .prepare(
        'SELECT COALESCE(SUM(quantity), 0) as sold, COALESCE(SUM(total_price), 0) as rev FROM shop_purchases WHERE product_id = ?'
      )
      .get(p.id) as { sold: number; rev: number };
    return {
      ...p,
      totalSold: agg.sold,
      totalRevenueHearts: agg.rev,
    };
  });

  const recentPurchases = db
    .prepare(
      `SELECT
         p.id,
         p.user_id as userId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(sp.name, 'Mahsulot') as productName,
         p.quantity,
         p.total_price as totalPrice,
         p.created_at as createdAt
       FROM shop_purchases p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN shop_products sp ON sp.id = p.product_id
       ORDER BY p.created_at DESC
       LIMIT 40`
    )
    .all() as AdminShopOverview['recentPurchases'];

  const heartOrders = getAdminHeartOrders(60);
  const heartPackages = listHeartPackages(true);
  const tableThemes = getEffectiveTableThemes();

  return { products, heartPackages, tableThemes, recentPurchases, heartOrders };
}

export function createShopProductAdmin(params: {
  slug: string;
  name: string;
  description: string;
  itemType: ShopItemType;
  priceHearts: number;
  isActive?: boolean;
}): { ok: true; product: ShopProduct } | { ok: false; error: string } {
  const slug = sanitizeCodeToken(params.slug, 40).toLowerCase();
  const name = params.name.trim().slice(0, 60);
  const description = params.description.trim().slice(0, 240);
  const price = parseStrictInteger(params.priceHearts);

  if (slug.length < 2) return { ok: false, error: 'Mahsulot kodi (slug) kamida 2 ta belgi bo‘lsin.' };
  if (name.length < 2) return { ok: false, error: 'Mahsulot nomi kamida 2 ta belgi bo‘lsin.' };
  if (price === null || price < 0 || price > 100000) {
    return { ok: false, error: 'Narx 0 dan 100000 gacha bo‘lishi kerak.' };
  }

  const dup = db.prepare('SELECT 1 FROM shop_products WHERE slug = ?').get(slug);
  if (dup) return { ok: false, error: 'Bunday slug bilan mahsulot allaqachon mavjud.' };

  const id = `prod-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const isActive = params.isActive === false ? 0 : 1;
  const safeType = normalizeShopItemType(params.itemType);
  db.prepare(
    `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, slug, name, description, safeType, price, isActive, now, now);

  const row = db.prepare('SELECT * FROM shop_products WHERE id = ?').get(id) as DbProductRow;
  return { ok: true, product: mapProduct(row) };
}

export function updateShopProductAdmin(
  productId: string,
  params: {
    name?: string;
    description?: string;
    priceHearts?: number;
    isActive?: boolean;
  }
): { ok: true; product: ShopProduct } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT * FROM shop_products WHERE id = ?')
    .get(productId) as DbProductRow | undefined;
  if (!existing) return { ok: false, error: 'Mahsulot topilmadi.' };

  const nextName =
    params.name !== undefined ? params.name.trim().slice(0, 60) : existing.name;
  const nextDesc =
    params.description !== undefined ? params.description.trim().slice(0, 240) : existing.description;
  const nextPrice =
    params.priceHearts !== undefined ? parseStrictInteger(params.priceHearts) : existing.price_hearts;
  const nextActive =
    params.isActive !== undefined ? (params.isActive ? 1 : 0) : existing.is_active;

  if (nextName.length < 2) return { ok: false, error: 'Mahsulot nomi kamida 2 ta belgi bo‘lsin.' };
  if (nextPrice === null || nextPrice < 0 || nextPrice > 100000) {
    return { ok: false, error: 'Narx 0 dan 100000 gacha bo‘lishi kerak.' };
  }

  db.prepare(
    'UPDATE shop_products SET name = ?, description = ?, price_hearts = ?, is_active = ?, updated_at = ? WHERE id = ?'
  ).run(nextName, nextDesc, nextPrice, nextActive, new Date().toISOString(), productId);

  const updated = db.prepare('SELECT * FROM shop_products WHERE id = ?').get(productId) as DbProductRow;
  return { ok: true, product: mapProduct(updated) };
}

export function deleteShopProductAdmin(productId: string): { ok: true } | { ok: false; error: string } {
  const existing = db.prepare('SELECT id, name FROM shop_products WHERE id = ?').get(productId) as
    | { id: string; name: string }
    | undefined;
  if (!existing) return { ok: false, error: 'Mahsulot topilmadi.' };

  const purchaseCnt = (
    db.prepare('SELECT COUNT(*) as c FROM shop_purchases WHERE product_id = ?').get(productId) as {
      c: number;
    }
  ).c;
  if (purchaseCnt > 0) {
    return {
      ok: false,
      error: `«${existing.name}» bo‘yicha ${purchaseCnt} ta xarid tarixi bor. Uni o‘chirish o‘rniga «Nofaol» (O‘chirish) holatiga o‘tkazing.`,
    };
  }

  db.prepare('DELETE FROM user_inventory WHERE product_id = ?').run(productId);
  db.prepare('DELETE FROM shop_products WHERE id = ?').run(productId);
  return { ok: true };
}

export function createHeartPackageAdmin(params: {
  slug?: string;
  title: string;
  heartsAmount: number;
  bonusLabel?: string | null;
  starsPrice: number;
  uzsPrice: number;
  sortOrder?: number;
  isActive?: boolean;
}): { ok: true; package: HeartPackage } | { ok: false; error: string } {
  const title = params.title.trim().slice(0, 60);
  const heartsAmount = parseStrictInteger(params.heartsAmount);
  const starsPrice = parseStrictInteger(params.starsPrice);
  const uzsPrice = parseStrictInteger(params.uzsPrice);
  const sortOrder = params.sortOrder !== undefined ? parseStrictInteger(params.sortOrder) : 10;
  const bonusLabel =
    typeof params.bonusLabel === 'string' && params.bonusLabel.trim()
      ? params.bonusLabel.trim().slice(0, 40)
      : null;

  if (title.length < 2) return { ok: false, error: 'To‘plam nomi kamida 2 ta belgi bo‘lsin.' };
  if (heartsAmount === null || heartsAmount < 1 || heartsAmount > 1_000_000) {
    return { ok: false, error: '🚬 miqdori 1 dan 1 000 000 gacha bo‘lishi kerak.' };
  }
  if (starsPrice === null || starsPrice < 1 || starsPrice > 100_000) {
    return { ok: false, error: 'Stars narxi 1 dan 100 000 gacha bo‘lishi kerak.' };
  }
  if (uzsPrice === null || uzsPrice < 0 || uzsPrice > 100_000_000) {
    return { ok: false, error: 'So‘m narxi noto‘g‘ri.' };
  }
  if (sortOrder === null) {
    return { ok: false, error: 'Tartib raqami butun son bo‘lishi kerak.' };
  }

  const rawSlug = params.slug ? sanitizeCodeToken(params.slug, 40).toLowerCase() : `hearts_${heartsAmount}`;
  let slug = rawSlug.length >= 2 ? rawSlug : `hearts_${heartsAmount}`;
  let suffix = 1;
  while (db.prepare('SELECT 1 FROM shop_heart_packages WHERE slug = ?').get(slug)) {
    slug = `${rawSlug.slice(0, 32)}_${suffix++}`;
  }

  const id = `pkg-${crypto.randomUUID().slice(0, 8)}`;
  const now = new Date().toISOString();
  const isActive = params.isActive === false ? 0 : 1;

  db.prepare(
    `INSERT INTO shop_heart_packages
     (id, slug, title, hearts_amount, bonus_label, stars_price, uzs_price, is_active, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, slug, title, heartsAmount, bonusLabel, starsPrice, uzsPrice, isActive, sortOrder, now);

  const row = db.prepare('SELECT * FROM shop_heart_packages WHERE id = ?').get(id) as DbHeartPackageRow;
  return { ok: true, package: mapHeartPackage(row) };
}

export function updateHeartPackageAdmin(
  packageId: string,
  params: {
    title?: string;
    heartsAmount?: number;
    bonusLabel?: string | null;
    starsPrice?: number;
    uzsPrice?: number;
    sortOrder?: number;
    isActive?: boolean;
  }
): { ok: true; package: HeartPackage } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT * FROM shop_heart_packages WHERE id = ?')
    .get(packageId) as (DbHeartPackageRow & { sort_order: number }) | undefined;
  if (!existing) return { ok: false, error: '🚬 to‘plami topilmadi.' };

  const title = params.title !== undefined ? params.title.trim().slice(0, 60) : existing.title;
  const heartsAmount =
    params.heartsAmount !== undefined
      ? parseStrictInteger(params.heartsAmount)
      : existing.hearts_amount;
  const starsPrice =
    params.starsPrice !== undefined ? parseStrictInteger(params.starsPrice) : existing.stars_price;
  const uzsPrice =
    params.uzsPrice !== undefined ? parseStrictInteger(params.uzsPrice) : existing.uzs_price;
  const sortOrder =
    params.sortOrder !== undefined ? parseStrictInteger(params.sortOrder) : existing.sort_order;
  const isActive =
    params.isActive !== undefined ? (params.isActive ? 1 : 0) : existing.is_active;
  const bonusLabel =
    params.bonusLabel !== undefined
      ? params.bonusLabel && params.bonusLabel.trim()
        ? params.bonusLabel.trim().slice(0, 40)
        : null
      : existing.bonus_label;

  if (title.length < 2) return { ok: false, error: 'To‘plam nomi kamida 2 ta belgi bo‘lsin.' };
  if (heartsAmount === null || heartsAmount < 1 || heartsAmount > 1_000_000) {
    return { ok: false, error: '🚬 miqdori 1 dan 1 000 000 gacha bo‘lishi kerak.' };
  }
  if (starsPrice === null || starsPrice < 1 || starsPrice > 100_000) {
    return { ok: false, error: 'Stars narxi 1 dan 100 000 gacha bo‘lishi kerak.' };
  }
  if (uzsPrice === null || uzsPrice < 0 || uzsPrice > 100_000_000) {
    return { ok: false, error: 'So‘m narxi noto‘g‘ri.' };
  }
  if (sortOrder === null) {
    return { ok: false, error: 'Tartib raqami butun son bo‘lishi kerak.' };
  }

  db.prepare(
    `UPDATE shop_heart_packages
     SET title = ?, hearts_amount = ?, bonus_label = ?, stars_price = ?, uzs_price = ?, is_active = ?, sort_order = ?
     WHERE id = ?`
  ).run(title, heartsAmount, bonusLabel, starsPrice, uzsPrice, isActive, sortOrder, packageId);

  const row = db
    .prepare('SELECT * FROM shop_heart_packages WHERE id = ?')
    .get(packageId) as DbHeartPackageRow;
  return { ok: true, package: mapHeartPackage(row) };
}

export function deleteHeartPackageAdmin(packageId: string): { ok: true } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT id, title FROM shop_heart_packages WHERE id = ?')
    .get(packageId) as { id: string; title: string } | undefined;
  if (!existing) return { ok: false, error: '🚬 to‘plami topilmadi.' };

  const orderCnt = (
    db.prepare('SELECT COUNT(*) as c FROM heart_topup_orders WHERE package_id = ?').get(packageId) as {
      c: number;
    }
  ).c;
  if (orderCnt > 0) {
    return {
      ok: false,
      error: `«${existing.title}» bo‘yicha ${orderCnt} ta buyurtma tarixi bor. Uni o‘chirish o‘rniga nofaol qiling.`,
    };
  }

  db.prepare('DELETE FROM shop_heart_packages WHERE id = ?').run(packageId);
  return { ok: true };
}

// --- REFERRAL SYSTEM ---

export interface ReferralApplyResult {
  applied: boolean;
  rewardHearts: number;
  suspicious: boolean;
  reason?: string;
  referrerId?: string;
  referrerTelegramId?: string | null;
  referredUsername?: string;
}

export function applyReferralOnNewUser(params: {
  newUserId: string;
  referralCode?: string | null;
  ipHash?: string | null;
}): ReferralApplyResult {
  const code = sanitizeCodeToken(params.referralCode, 32).toUpperCase();
  if (!code) return { applied: false, rewardHearts: 0, suspicious: false };

  const tx = db.transaction((): ReferralApplyResult => {
    const referrer = db
      .prepare('SELECT id, username, telegram_id, is_banned FROM users WHERE referral_code = ?')
      .get(code) as
      | { id: string; username: string; telegram_id: string | null; is_banned: number }
      | undefined;
    if (!referrer) {
      return { applied: false, rewardHearts: 0, suspicious: false };
    }
    if (referrer.id === params.newUserId) {
      return { applied: false, rewardHearts: 0, suspicious: true, reason: 'O‘zini o‘zi taklif qilish' };
    }
    if (referrer.is_banned) {
      return { applied: false, rewardHearts: 0, suspicious: true, reason: 'Taklif qiluvchi bloklangan' };
    }

    const alreadyReferred = db
      .prepare('SELECT 1 FROM referrals WHERE referred_user_id = ?')
      .get(params.newUserId);
    if (alreadyReferred) {
      return { applied: false, rewardHearts: 0, suspicious: false };
    }

    // Basic anti-abuse checks: same IP burst (>=2 referrals from same IP hash in last 24h)
    let isSuspicious = false;
    let suspiciousReason: string | null = null;
    if (params.ipHash) {
      const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const sameIpCount = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM referrals WHERE ip_hash = ? AND created_at >= ?'
          )
          .get(params.ipHash, sinceIso) as { c: number }
      ).c;
      if (sameIpCount >= 2) {
        isSuspicious = true;
        suspiciousReason = 'Bir xil tarmoqdan (IP) bir nechta tezkor ro‘yxatdan o‘tish';
      }
    }

    // Rapid invite burst check (>10 invites in 1 hour to same referrer)
    if (!isSuspicious) {
      const hourAgoIso = new Date(Date.now() - 60 * 60 * 1000).toISOString();
      const burstCount = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM referrals WHERE referrer_id = ? AND created_at >= ?'
          )
          .get(referrer.id, hourAgoIso) as { c: number }
      ).c;
      if (burstCount >= 10) {
        isSuspicious = true;
        suspiciousReason = '1 soat ichida juda ko‘p takliflar';
      }
    }

    const configuredReward = getReferralRewardHearts();
    const rewardGranted = !isSuspicious && configuredReward > 0;
    const rewardHearts = rewardGranted ? configuredReward : 0;
    const now = new Date().toISOString();

    db.prepare(
      `INSERT INTO referrals (id, referrer_id, referred_user_id, code_used, reward_hearts, reward_granted, is_suspicious, suspicious_reason, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto.randomUUID(),
      referrer.id,
      params.newUserId,
      code,
      rewardHearts,
      rewardGranted ? 1 : 0,
      isSuspicious ? 1 : 0,
      suspiciousReason,
      params.ipHash ?? null,
      now
    );

    db.prepare('UPDATE users SET referred_by_user_id = ? WHERE id = ?').run(
      referrer.id,
      params.newUserId
    );

    const referredRow = db
      .prepare('SELECT username FROM users WHERE id = ?')
      .get(params.newUserId) as { username: string } | undefined;
    const referredUsername = referredRow?.username || 'yangi_oyinchi';

    if (rewardGranted) {
      db.prepare('UPDATE users SET hearts = hearts + ? WHERE id = ?').run(
        rewardHearts,
        referrer.id
      );
      db.prepare(
        'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
      ).run(
        crypto.randomUUID(),
        referrer.id,
        rewardHearts,
        'Do‘st taklif qilish mukofoti',
        now
      );
      createNotification(
        referrer.id,
        'reward',
        'Yangi do‘st qo‘shildi!',
        `Sizning do‘stingiz: @${referredUsername} botdan ro‘yxatdan o‘tdi va sizga ${rewardHearts} 🚬 berildi!`
      );
    }

    return {
      applied: true,
      rewardHearts,
      suspicious: isSuspicious,
      reason: suspiciousReason ?? undefined,
      referrerId: referrer.id,
      referrerTelegramId: referrer.telegram_id ?? null,
      referredUsername,
    };
  });

  return tx.immediate();
}

export function getUserReferralSummary(
  userId: string,
  baseUrl: string,
  botUsername?: string | null
): ReferralSummary {
  const code = ensureUserReferralCode(userId);
  const invitePath = `/invite/${encodeURIComponent(code)}`;
  const inviteUrl = buildShortInviteLink('ref', code, baseUrl, botUsername);

  const rows = db
    .prepare(
      `SELECT
         r.id,
         r.referred_user_id as referredUserId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma’lum')) as displayName,
         r.reward_hearts as rewardHearts,
         r.reward_granted as rewardGranted,
         r.is_suspicious as isSuspicious,
         r.created_at as createdAt
       FROM referrals r
       LEFT JOIN users u ON u.id = r.referred_user_id
       WHERE r.referrer_id = ?
       ORDER BY r.created_at DESC
       LIMIT 100`
    )
    .all(userId) as Array<{
    id: string;
    referredUserId: string;
    username: string;
    displayName: string;
    rewardHearts: number;
    rewardGranted: number;
    isSuspicious: number;
    createdAt: string;
  }>;

  const invitedUsers = rows.map((r) => ({
    ...r,
    rewardGranted: Boolean(r.rewardGranted),
    isSuspicious: Boolean(r.isSuspicious),
  }));

  const totals = db
    .prepare(
      'SELECT COUNT(*) as cnt, COALESCE(SUM(CASE WHEN reward_granted = 1 THEN reward_hearts ELSE 0 END), 0) as earned FROM referrals WHERE referrer_id = ?'
    )
    .get(userId) as { cnt: number; earned: number };

  return {
    referralCode: code,
    invitePath,
    inviteUrl,
    rewardHeartsPerInvite: getReferralRewardHearts(),
    invitedCount: totals.cnt,
    totalHeartsEarned: totals.earned,
    invitedUsers,
    rewardHistory: invitedUsers.map((u) => ({
      id: u.id,
      referredUsername: u.username,
      amount: u.rewardHearts,
      granted: u.rewardGranted,
      isSuspicious: u.isSuspicious,
      createdAt: u.createdAt,
    })),
  };
}

export function getAdminReferralOverview(): AdminReferralOverview {
  const stats = db
    .prepare(
      `SELECT
         COUNT(*) as totalReferrals,
         COALESCE(SUM(CASE WHEN reward_granted = 1 THEN 1 ELSE 0 END), 0) as grantedReferrals,
         COALESCE(SUM(CASE WHEN is_suspicious = 1 THEN 1 ELSE 0 END), 0) as suspiciousReferrals,
         COALESCE(SUM(CASE WHEN reward_granted = 1 THEN reward_hearts ELSE 0 END), 0) as totalRewardsPaid
       FROM referrals`
    )
    .get() as AdminReferralOverview['stats'];

  const rows = db
    .prepare(
      `SELECT
         r.id,
         r.referrer_id as referrerId,
         COALESCE(ref.username, 'Noma’lum') as referrerUsername,
         r.referred_user_id as referredUserId,
         COALESCE(tgt.username, 'Noma’lum') as referredUsername,
         r.code_used as codeUsed,
         r.reward_hearts as rewardHearts,
         r.reward_granted as rewardGranted,
         r.is_suspicious as isSuspicious,
         r.suspicious_reason as suspiciousReason,
         r.created_at as createdAt
       FROM referrals r
       LEFT JOIN users ref ON ref.id = r.referrer_id
       LEFT JOIN users tgt ON tgt.id = r.referred_user_id
       ORDER BY r.is_suspicious DESC, r.created_at DESC
       LIMIT 120`
    )
    .all() as Array<
    Omit<AdminReferralItem, 'rewardGranted' | 'isSuspicious'> & {
      rewardGranted: number;
      isSuspicious: number;
    }
  >;

  return {
    rewardHeartsPerInvite: getReferralRewardHearts(),
    stats,
    items: rows.map((r) => ({
      ...r,
      rewardGranted: Boolean(r.rewardGranted),
      isSuspicious: Boolean(r.isSuspicious),
    })),
  };
}

// --- TABLE THEMES (STOL FONLARI) ---

type TableThemeOverride = { name?: string; description?: string; priceHearts?: number };

function loadTableThemeOverrides(): Record<string, TableThemeOverride> {
  const raw = getAppConfig('table_themes_overrides');
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, TableThemeOverride>) : {};
  } catch {
    return {};
  }
}

export function getEffectiveTableThemes(): TableThemeDefinition[] {
  const overrides = loadTableThemeOverrides();
  return TABLE_THEMES.map((base) => {
    const ov = overrides[base.id];
    if (!ov) return base;
    return {
      ...base,
      name: typeof ov.name === 'string' && ov.name.trim().length >= 2 ? ov.name.trim().slice(0, 60) : base.name,
      description:
        typeof ov.description === 'string' && ov.description.trim().length >= 4
          ? ov.description.trim().slice(0, 220)
          : base.description,
      priceHearts:
        typeof ov.priceHearts === 'number' && Number.isFinite(ov.priceHearts) && ov.priceHearts >= 0
          ? Math.trunc(ov.priceHearts)
          : base.priceHearts,
    };
  });
}

export function getEffectiveTableTheme(themeId: TableThemeId): TableThemeDefinition {
  const found = getEffectiveTableThemes().find((t) => t.id === themeId);
  return found ?? getTableTheme(themeId);
}

export function updateTableThemeAdmin(
  themeId: string,
  params: { name?: string; description?: string; priceHearts?: number }
): { ok: true; theme: TableThemeDefinition } | { ok: false; error: string } {
  if (!isValidTableThemeId(themeId)) {
    return { ok: false, error: 'Bunday stol foni topilmadi.' };
  }
  const overrides = loadTableThemeOverrides();
  const current = getEffectiveTableTheme(themeId);
  const nextName = params.name !== undefined ? params.name.trim().slice(0, 60) : current.name;
  const nextDesc =
    params.description !== undefined ? params.description.trim().slice(0, 220) : current.description;
  const nextPrice =
    params.priceHearts !== undefined ? parseStrictInteger(params.priceHearts) : current.priceHearts;

  if (nextName.length < 2) return { ok: false, error: 'Stol nomi kamida 2 ta belgi bo‘lsin.' };
  if (nextPrice === null || nextPrice < 0 || nextPrice > 100_000) {
    return { ok: false, error: 'Narx 0 dan 100 000 gacha bo‘lishi kerak.' };
  }

  overrides[themeId] = { name: nextName, description: nextDesc, priceHearts: nextPrice };
  setAppConfig('table_themes_overrides', JSON.stringify(overrides));
  return { ok: true, theme: getEffectiveTableTheme(themeId) };
}

export function getUserTableThemes(userId: string): TableThemesResponse {
  const user = getUserById(userId);
  const ownedRows = db
    .prepare('SELECT theme_id FROM user_table_themes WHERE user_id = ?')
    .all(userId) as Array<{ theme_id: string }>;

  const effectiveThemes = getEffectiveTableThemes();
  const ownedSet = new Set<TableThemeId>([DEFAULT_TABLE_THEME_ID]);
  for (const t of effectiveThemes) {
    if (t.priceHearts === 0) ownedSet.add(t.id);
  }
  for (const row of ownedRows) {
    if (isValidTableThemeId(row.theme_id)) {
      ownedSet.add(row.theme_id);
    }
  }

  const rawEquipped = user?.equipped_table_theme;
  const equippedThemeId: TableThemeId =
    isValidTableThemeId(rawEquipped) && ownedSet.has(rawEquipped)
      ? rawEquipped
      : DEFAULT_TABLE_THEME_ID;

  return {
    themes: effectiveThemes,
    ownedThemeIds: Array.from(ownedSet),
    equippedThemeId,
  };
}

export function purchaseTableTheme(params: {
  userId: string;
  themeId: string;
  equipNow?: boolean;
}):
  | {
      ok: true;
      duplicate: boolean;
      user: ReturnType<typeof mapUserRow>;
      ownedThemeIds: TableThemeId[];
      equippedThemeId: TableThemeId;
    }
  | { ok: false; error: string } {
  if (!isValidTableThemeId(params.themeId)) {
    return { ok: false, error: 'Bunday stol foni topilmadi.' };
  }
  const theme = getEffectiveTableTheme(params.themeId);

  const tx = db.transaction(() => {
    const user = getUserById(params.userId);
    if (!user) return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };

    const alreadyOwned =
      theme.priceHearts === 0 ||
      Boolean(
        db
          .prepare('SELECT 1 FROM user_table_themes WHERE user_id = ? AND theme_id = ?')
          .get(params.userId, theme.id)
      );

    if (alreadyOwned) {
      if (params.equipNow !== false) {
        db.prepare('UPDATE users SET equipped_table_theme = ? WHERE id = ?').run(
          theme.id,
          params.userId
        );
      }
      const updated = getUserById(params.userId)!;
      const info = getUserTableThemes(params.userId);
      return {
        ok: true as const,
        duplicate: true,
        user: mapUserRow(updated),
        ownedThemeIds: info.ownedThemeIds,
        equippedThemeId: info.equippedThemeId,
      };
    }

    const deducted = db
      .prepare('UPDATE users SET hearts = hearts - ? WHERE id = ? AND hearts >= ?')
      .run(theme.priceHearts, params.userId, theme.priceHearts);
    if (deducted.changes !== 1) {
      return {
        ok: false as const,
        error: `Balans yetarli emas (${theme.priceHearts} 🚬 kerak).`,
      };
    }

    const nowIso = new Date().toISOString();
    db.prepare(
      'INSERT INTO user_table_themes (user_id, theme_id, price_paid, purchased_at) VALUES (?, ?, ?, ?)'
    ).run(params.userId, theme.id, theme.priceHearts, nowIso);

    db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(
      crypto.randomUUID(),
      params.userId,
      -theme.priceHearts,
      `Stol foni: ${theme.name}`,
      nowIso
    );

    if (params.equipNow !== false) {
      db.prepare('UPDATE users SET equipped_table_theme = ? WHERE id = ?').run(
        theme.id,
        params.userId
      );
    }

    createNotification(
      params.userId,
      'reward',
      'Yangi stol foni olindi!',
      `«${theme.name}» stol foni sizning kolleksiyangizga qo‘shildi.`
    );

    const updated = getUserById(params.userId)!;
    const info = getUserTableThemes(params.userId);
    return {
      ok: true as const,
      duplicate: false,
      user: mapUserRow(updated),
      ownedThemeIds: info.ownedThemeIds,
      equippedThemeId: info.equippedThemeId,
    };
  });

  return tx.immediate();
}

export function equipTableTheme(
  userId: string,
  themeId: string
):
  | {
      ok: true;
      user: ReturnType<typeof mapUserRow>;
      equippedThemeId: TableThemeId;
    }
  | { ok: false; error: string } {
  if (!isValidTableThemeId(themeId)) {
    return { ok: false, error: 'Bunday stol foni topilmadi.' };
  }
  const info = getUserTableThemes(userId);
  if (!info.ownedThemeIds.includes(themeId)) {
    return { ok: false, error: 'Bu stol fonini avval sotib oling.' };
  }
  db.prepare('UPDATE users SET equipped_table_theme = ? WHERE id = ?').run(themeId, userId);
  const updated = getUserById(userId);
  if (!updated) return { ok: false, error: 'Foydalanuvchi topilmadi.' };
  return {
    ok: true,
    user: mapUserRow(updated),
    equippedThemeId: themeId,
  };
}

// --- WALL OF FAME (FAXR DEVORI) ---

export function getLeaderboard(params: {
  period: LeaderboardPeriod;
  faction: LeaderboardFaction;
  viewerUserId: string;
  limit?: number;
}): LeaderboardResponse {
  const safePeriod: LeaderboardPeriod =
    params.period === 'week' || params.period === 'month' ? params.period : 'all';
  const safeFaction: LeaderboardFaction =
    params.faction === 'town' || params.faction === 'mafia' ? params.faction : 'all';
  const safeLimit = Math.max(10, Math.min(100, Math.trunc(params.limit ?? 50)));

  const cutoffIso =
    safePeriod === 'week'
      ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString()
      : safePeriod === 'month'
        ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString()
        : null;

  const users = db
    .prepare(
      `SELECT id, display_name, username, avatar_id, avatar_url, rating, wins, games_played, created_at
       FROM users
       WHERE is_banned = 0 AND username NOT LIKE '[Bot]%' AND id NOT LIKE 'bot-%'`
    )
    .all() as Array<{
    id: string;
    display_name: string;
    username: string;
    avatar_id: LeaderboardEntry['avatarId'];
    avatar_url: string | null;
    rating: number;
    wins: number;
    games_played: number;
    created_at: string;
  }>;

  const matchSql = cutoffIso
    ? `SELECT mp.user_id as userId, mp.role, mp.is_winner as isWinner, mp.rating_delta as ratingDelta
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE m.ended_at >= ?`
    : `SELECT mp.user_id as userId, mp.role, mp.is_winner as isWinner, mp.rating_delta as ratingDelta
       FROM match_players mp`;

  const mpRows = (cutoffIso
    ? db.prepare(matchSql).all(cutoffIso)
    : db.prepare(matchSql).all()) as Array<{
    userId: string;
    role: RoleId;
    isWinner: number;
    ratingDelta: number;
  }>;

  const aggMap = new Map<string, { games: number; wins: number; deltaSum: number }>();
  for (const row of mpRows) {
    if (safeFaction === 'mafia' && !isMafiaRole(row.role)) continue;
    if (safeFaction === 'town' && (isMafiaRole(row.role) || row.role === 'manyak')) continue;

    const cur = aggMap.get(row.userId) ?? { games: 0, wins: 0, deltaSum: 0 };
    cur.games += 1;
    if (row.isWinner) cur.wins += 1;
    cur.deltaSum += row.ratingDelta;
    aggMap.set(row.userId, cur);
  }

  const rankedRaw = users.map((u) => {
    const agg = aggMap.get(u.id) ?? { games: 0, wins: 0, deltaSum: 0 };
    const gamesPlayed = safePeriod === 'all' && safeFaction === 'all' ? Math.max(u.games_played, agg.games) : agg.games;
    const wins = safePeriod === 'all' && safeFaction === 'all' ? Math.max(u.wins, agg.wins) : agg.wins;
    const points =
      safePeriod === 'all' && safeFaction === 'all'
        ? Math.max(0, u.rating)
        : Math.max(0, agg.deltaSum + wins * 20);
    const winRate = gamesPlayed > 0 ? Math.round((wins / gamesPlayed) * 100) : 0;
    const rankProgress = calculateRankProgress(u.rating);

    return {
      userId: u.id,
      displayName: u.display_name?.trim() ? u.display_name : u.username,
      username: u.username,
      avatarId: u.avatar_id,
      avatarUrl: u.avatar_url ?? null,
      points,
      wins,
      gamesPlayed,
      winRate,
      rating: u.rating,
      rankTitle: rankProgress.currentRank.title,
      createdAt: u.created_at,
    };
  });

  rankedRaw.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.createdAt.localeCompare(b.createdAt);
  });

  const rankedEntries: LeaderboardEntry[] = rankedRaw.map((item, idx) => ({
    rank: idx + 1,
    userId: item.userId,
    displayName: item.displayName,
    username: item.username,
    avatarId: item.avatarId,
    avatarUrl: item.avatarUrl,
    points: item.points,
    wins: item.wins,
    gamesPlayed: item.gamesPlayed,
    winRate: item.winRate,
    rating: item.rating,
    rankTitle: item.rankTitle,
  }));

  const me = rankedEntries.find((e) => e.userId === params.viewerUserId) ?? null;
  const tenthPoints = rankedEntries.length >= 10 ? rankedEntries[9].points : 0;
  const pointsToTopTen =
    me && me.rank > 10 ? Math.max(0, tenthPoints - me.points + 1) : 0;

  return {
    period: safePeriod,
    faction: safeFaction,
    entries: rankedEntries.slice(0, safeLimit),
    me,
    pointsToTopTen,
    totalPlayers: rankedEntries.length,
  };
}

