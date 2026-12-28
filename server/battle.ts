import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  computeBombDamage,
  computeModifiedPoints,
  normalizeGiftCategory,
  normalizeGiftEffectType,
  rollMysteryBoxOutcome,
} from '../src/battle/giftRules';
import { calculateRankProgress } from '../src/game/ranks';
import type {
  AvatarId,
  BattleAdminOverview,
  BattleCandidateUser,
  BattleGiftCategory,
  BattleGiftCollectionItem,
  BattleGiftEffectType,
  BattleGiftEvent,
  BattleGiftTier,
  BattleLeaderboardEntry,
  BattleLeaderboardPeriod,
  BattleLeaderboardResponse,
  BattlePlayerInfo,
  BattlePromoItem,
  BattleSettings,
  BattleSnapshot,
  BattleStatus,
  BattleSummary,
  BattleSuspiciousFlag,
  BattleUserStats,
  GiftCatalogItem,
} from '../src/game/types';
import {
  AVATARS_DIR,
  createNotification,
  db,
  getAppConfig,
  GIFT_ASSETS_DIR,
  getUserById,
  saveStoredAsset,
  setAppConfig,
} from './db';

const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const COUNTDOWN_DURATION_MS = 3500;
const GIFT_BATCH_INTERVAL_MS = 120;
const VIEWER_BROADCAST_THROTTLE_MS = 1500;
const VIEWER_STALE_MS = 45_000;

export function calculateBattleProgress(
  p1Score: number,
  p2Score: number
): { p1Pct: number; p2Pct: number; leader: 'player1' | 'player2' | 'draw' } {
  const s1 = Math.max(0, Math.trunc(p1Score || 0));
  const s2 = Math.max(0, Math.trunc(p2Score || 0));
  const total = s1 + s2;
  if (total === 0) {
    return { p1Pct: 50, p2Pct: 50, leader: 'draw' };
  }
  const leader: 'player1' | 'player2' | 'draw' =
    s1 > s2 ? 'player1' : s2 > s1 ? 'player2' : 'draw';
  const rawP1 = (s1 / total) * 100;
  const p1Pct = Math.round(rawP1 * 10) / 10;
  const p2Pct = Math.round((100 - p1Pct) * 10) / 10;
  return { p1Pct, p2Pct, leader };
}

export function isGiftAllowedAtTime(
  status: BattleStatus,
  endsAt: number | null,
  serverNow: number
): boolean {
  if (status !== 'ACTIVE') return false;
  if (typeof endsAt !== 'number' || !Number.isFinite(endsAt)) return false;
  return serverNow < endsAt;
}

export function getTashkentPeriodStartIso(
  period: BattleLeaderboardPeriod,
  now = new Date()
): string | null {
  if (period === 'all') return null;
  const tashkentMs = now.getTime() + TASHKENT_OFFSET_MS;
  const tDate = new Date(tashkentMs);
  const year = tDate.getUTCFullYear();
  const month = tDate.getUTCMonth();
  const day = tDate.getUTCDate();

  let startTashkentMs: number;
  if (period === 'daily') {
    startTashkentMs = Date.UTC(year, month, day, 0, 0, 0, 0);
  } else if (period === 'weekly') {
    // Monday as start of week (getUTCDay: 0 Sun..6 Sat)
    const dow = tDate.getUTCDay();
    const diffToMonday = dow === 0 ? 6 : dow - 1;
    startTashkentMs = Date.UTC(year, month, day - diffToMonday, 0, 0, 0, 0);
  } else {
    startTashkentMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  }

  return new Date(startTashkentMs - TASHKENT_OFFSET_MS).toISOString();
}

export function sanitizeSvgContent(rawSvg: string): string | null {
  const trimmed = rawSvg.trim();
  if (!/<svg[\s>]/i.test(trimmed) || !/<\/svg>/i.test(trimmed)) {
    return null;
  }
  const stripped = trimmed
    .replace(/<script[\s\S]*?<\/script>/gi, '')
    .replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, '')
    .replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, '')
    .replace(/javascript:/gi, '')
    .replace(/data:text\/html/gi, '');
  if (!/<svg[\s>]/i.test(stripped)) return null;
  return stripped;
}

export function validateGiftUploadBuffer(
  buffer: Buffer,
  kind: 'image' | 'animation',
  mimeHint?: string
):
  | { ok: true; ext: 'png' | 'jpg' | 'webp' | 'svg' | 'json'; cleanBuffer: Buffer }
  | { ok: false; error: string } {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    return { ok: false, error: 'Fayl bo‘sh yoki juda kichik.' };
  }
  if (kind === 'animation') {
    if (buffer.length > 200 * 1024) {
      return { ok: false, error: 'Animatsiya JSON hajmi 200 KB dan oshmasligi kerak.' };
    }
    try {
      const text = buffer.toString('utf8');
      const parsed = JSON.parse(text) as unknown;
      if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
        return { ok: false, error: 'Animatsiya JSON obyekt ko‘rinishida bo‘lishi kerak.' };
      }
      return { ok: true, ext: 'json', cleanBuffer: Buffer.from(JSON.stringify(parsed), 'utf8') };
    } catch {
      return { ok: false, error: 'Animatsiya fayli yaroqli JSON emas.' };
    }
  }

  if (buffer.length > 512 * 1024) {
    return { ok: false, error: 'Rasm hajmi 512 KB dan oshmasligi kerak.' };
  }

  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) {
    return { ok: true, ext: 'png', cleanBuffer: buffer };
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    return { ok: true, ext: 'jpg', cleanBuffer: buffer };
  }
  if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    return { ok: true, ext: 'webp', cleanBuffer: buffer };
  }
  const lowerMime = (mimeHint || '').toLowerCase();
  const textHead = buffer.subarray(0, 512).toString('utf8');
  if (lowerMime.includes('svg') || /<svg[\s>]/i.test(textHead)) {
    const cleanSvg = sanitizeSvgContent(buffer.toString('utf8'));
    if (!cleanSvg) {
      return { ok: false, error: 'SVG fayl formati yaroqsiz.' };
    }
    return { ok: true, ext: 'svg', cleanBuffer: Buffer.from(cleanSvg, 'utf8') };
  }

  return { ok: false, error: 'Faqat PNG, JPG, WEBP yoki SVG rasm qabul qilinadi.' };
}

export function saveGiftUploadedAsset(
  dataUrl: string,
  kind: 'image' | 'animation'
): { ok: true; url: string } | { ok: false; error: string } {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    return { ok: false, error: 'Fayl base64 formatida yuborilishi kerak.' };
  }
  const [, mimeType, b64] = match;
  const buf = Buffer.from(b64, 'base64');
  const validated = validateGiftUploadBuffer(buf, kind, mimeType);
  if (!validated.ok) return validated;

  const fileName = `${crypto.randomUUID()}.${validated.ext}`;
  const resolved = path.resolve(GIFT_ASSETS_DIR, fileName);
  if (!resolved.startsWith(GIFT_ASSETS_DIR + path.sep)) {
    return { ok: false, error: 'Noto‘g‘ri fayl manzili.' };
  }
  fs.writeFileSync(resolved, validated.cleanBuffer);
  const storedMime =
    validated.ext === 'png'
      ? 'image/png'
      : validated.ext === 'webp'
        ? 'image/webp'
        : validated.ext === 'svg'
          ? 'image/svg+xml'
          : validated.ext === 'json'
            ? 'application/json; charset=utf-8'
            : 'image/jpeg';
  saveStoredAsset(`gift-assets/${fileName}`, storedMime, validated.cleanBuffer);
  return { ok: true, url: `/api/battle/assets/${fileName}` };
}

export function resolveSafeBattleAssetPath(fileName: string): string | null {
  const base = path.basename(fileName);
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|json)$/i.test(base)) {
    return null;
  }
  const resolved = path.resolve(GIFT_ASSETS_DIR, base);
  if (!resolved.startsWith(GIFT_ASSETS_DIR + path.sep) || !fs.existsSync(resolved)) {
    return null;
  }
  return resolved;
}

export function getBattleSettings(): BattleSettings {
  const enabledRaw = getAppConfig('battle_enabled');
  const durationRaw = Number(getAppConfig('battle_duration_sec'));
  const inviteExpiryRaw = Number(getAppConfig('battle_invite_expiry_sec'));
  const viewerLimitRaw = Number(getAppConfig('battle_viewer_limit'));
  const giftRateRaw = Number(getAppConfig('battle_gift_rate_per_min'));
  const refundRaw = getAppConfig('battle_refund_on_cancel');
  const winnerBonusRaw = Number(getAppConfig('battle_winner_bonus_pct'));
  const graceRaw = Number(getAppConfig('battle_disconnect_grace_sec'));

  return {
    enabled: enabledRaw !== '0' && enabledRaw !== 'false',
    durationSec:
      Number.isFinite(durationRaw) && durationRaw >= 30 && durationRaw <= 1800
        ? Math.trunc(durationRaw)
        : 180,
    inviteExpirySec:
      Number.isFinite(inviteExpiryRaw) && inviteExpiryRaw >= 60 && inviteExpiryRaw <= 3600
        ? Math.trunc(inviteExpiryRaw)
        : 300,
    viewerLimit:
      Number.isFinite(viewerLimitRaw) && viewerLimitRaw >= 20 && viewerLimitRaw <= 5000
        ? Math.trunc(viewerLimitRaw)
        : 500,
    giftRatePerMin:
      Number.isFinite(giftRateRaw) && giftRateRaw >= 5 && giftRateRaw <= 600
        ? Math.trunc(giftRateRaw)
        : 60,
    refundOnCancel: refundRaw !== '0' && refundRaw !== 'false',
    winnerBonusPct:
      Number.isFinite(winnerBonusRaw) && winnerBonusRaw >= 0 && winnerBonusRaw <= 30
        ? Math.trunc(winnerBonusRaw)
        : 5,
    disconnectGraceSec:
      Number.isFinite(graceRaw) && graceRaw >= 10 && graceRaw <= 300
        ? Math.trunc(graceRaw)
        : 45,
  };
}

export function updateBattleSettings(
  updates: Partial<BattleSettings>
): { ok: true; settings: BattleSettings } | { ok: false; error: string } {
  const current = getBattleSettings();
  if (updates.durationSec !== undefined) {
    const v = Math.trunc(Number(updates.durationSec));
    if (!Number.isFinite(v) || v < 30 || v > 1800) {
      return { ok: false, error: 'Battle davomiyligi 30 dan 1800 soniyagacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_duration_sec', String(v));
  }
  if (updates.inviteExpirySec !== undefined) {
    const v = Math.trunc(Number(updates.inviteExpirySec));
    if (!Number.isFinite(v) || v < 60 || v > 3600) {
      return { ok: false, error: 'Taklif muddati 60 dan 3600 soniyagacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_invite_expiry_sec', String(v));
  }
  if (updates.viewerLimit !== undefined) {
    const v = Math.trunc(Number(updates.viewerLimit));
    if (!Number.isFinite(v) || v < 20 || v > 5000) {
      return { ok: false, error: 'Tomoshabinlar limiti 20 dan 5000 gacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_viewer_limit', String(v));
  }
  if (updates.giftRatePerMin !== undefined) {
    const v = Math.trunc(Number(updates.giftRatePerMin));
    if (!Number.isFinite(v) || v < 5 || v > 600) {
      return { ok: false, error: 'Daqiqalik sovg‘a limiti 5 dan 600 gacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_gift_rate_per_min', String(v));
  }
  if (updates.winnerBonusPct !== undefined) {
    const v = Math.trunc(Number(updates.winnerBonusPct));
    if (!Number.isFinite(v) || v < 0 || v > 30) {
      return { ok: false, error: 'G‘olib bonusi 0% dan 30% gacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_winner_bonus_pct', String(v));
  }
  if (updates.disconnectGraceSec !== undefined) {
    const v = Math.trunc(Number(updates.disconnectGraceSec));
    if (!Number.isFinite(v) || v < 10 || v > 300) {
      return { ok: false, error: 'Uzilish kutish vaqti 10 dan 300 soniyagacha bo‘lishi kerak.' };
    }
    setAppConfig('battle_disconnect_grace_sec', String(v));
  }
  if (updates.enabled !== undefined) {
    setAppConfig('battle_enabled', updates.enabled ? '1' : '0');
  }
  if (updates.refundOnCancel !== undefined) {
    setAppConfig('battle_refund_on_cancel', updates.refundOnCancel ? '1' : '0');
  }
  void current;
  return { ok: true, settings: getBattleSettings() };
}

interface DbGiftRow {
  id: string;
  slug: string;
  name: string;
  description: string;
  icon: string;
  category: BattleGiftCategory;
  image: string;
  animation: string;
  heart_price: number;
  base_points: number;
  effect_type: BattleGiftEffectType;
  effect_duration_sec: number;
  tier: BattleGiftTier;
  sort_order: number;
  is_active: number;
  is_deleted: number;
  created_at: string;
  updated_at: string;
}

function mapGiftRow(row: DbGiftRow): GiftCatalogItem {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    icon: row.icon || '🎁',
    category: normalizeGiftCategory(row.category),
    image: row.image || '',
    animation: row.animation || '',
    heartPrice: row.heart_price,
    basePoints: Number.isFinite(row.base_points) ? row.base_points : row.heart_price,
    effectType: normalizeGiftEffectType(row.effect_type),
    effectDurationSec: Number.isFinite(row.effect_duration_sec) ? row.effect_duration_sec : 0,
    tier: row.tier,
    sortOrder: row.sort_order,
    isActive: Boolean(row.is_active),
    isDeleted: Boolean(row.is_deleted),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

export function listGiftCatalog(includeInactive = false, includeDeleted = false): GiftCatalogItem[] {
  const clauses: string[] = [];
  if (!includeDeleted) clauses.push('is_deleted = 0');
  if (!includeInactive) clauses.push('is_active = 1');
  const where = clauses.length > 0 ? `WHERE ${clauses.join(' AND ')}` : '';
  const rows = db
    .prepare(`SELECT * FROM gift_catalog ${where} ORDER BY sort_order ASC, heart_price ASC`)
    .all() as DbGiftRow[];
  return rows.map(mapGiftRow);
}

function isValidGiftAssetUrl(url: string): boolean {
  return url === '' || url.startsWith('/gifts/') || url.startsWith('/api/battle/assets/');
}

export function createGiftCatalogItemAdmin(params: {
  slug: string;
  name: string;
  description?: string;
  icon?: string;
  category?: BattleGiftCategory;
  image?: string;
  animation?: string;
  heartPrice: number;
  basePoints?: number;
  effectType?: BattleGiftEffectType;
  effectDurationSec?: number;
  tier: BattleGiftTier;
  sortOrder?: number;
  isActive?: boolean;
}): { ok: true; gift: GiftCatalogItem } | { ok: false; error: string } {
  const slug = params.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, '').slice(0, 32);
  const name = params.name.trim().slice(0, 48);
  const description = (params.description || '').trim().slice(0, 200);
  const icon = (params.icon || '🎁').trim().slice(0, 12) || '🎁';
  const category = normalizeGiftCategory(params.category);
  const image = (params.image ?? '').trim().slice(0, 240);
  const animation = (params.animation ?? '').trim().slice(0, 240);
  const heartPrice = Math.trunc(Number(params.heartPrice));
  const effectType = normalizeGiftEffectType(params.effectType);
  const basePoints =
    params.basePoints !== undefined
      ? Math.max(0, Math.min(500_000, Math.trunc(Number(params.basePoints))))
      : effectType === 'points'
        ? heartPrice
        : 0;
  const effectDurationSec =
    params.effectDurationSec !== undefined
      ? Math.max(0, Math.min(600, Math.trunc(Number(params.effectDurationSec))))
      : effectType === 'double_points_30s'
        ? 30
        : effectType === 'freeze_half_10s'
          ? 10
          : 0;
  const sortOrder = Math.trunc(Number(params.sortOrder ?? 100));
  const tier: BattleGiftTier =
    params.tier === 'common' ||
    params.tier === 'rare' ||
    params.tier === 'epic' ||
    params.tier === 'legendary'
      ? params.tier
      : 'common';

  if (slug.length < 2) return { ok: false, error: 'Sovg‘a slug kamida 2 ta belgi bo‘lsin.' };
  if (name.length < 2) return { ok: false, error: 'Sovg‘a nomi kamida 2 ta belgi bo‘lsin.' };
  if (!Number.isFinite(heartPrice) || heartPrice < 1 || heartPrice > 100_000) {
    return { ok: false, error: 'Narx 1 dan 100 000 🚬 gacha bo‘lishi kerak.' };
  }
  if (!isValidGiftAssetUrl(image)) {
    return { ok: false, error: 'Rasm manzili yaroqsiz.' };
  }
  if (!isValidGiftAssetUrl(animation)) {
    return { ok: false, error: 'Animatsiya manzili yaroqsiz.' };
  }

  const dup = db
    .prepare('SELECT id FROM gift_catalog WHERE LOWER(slug) = LOWER(?)')
    .get(slug) as { id: string } | undefined;
  if (dup) {
    return { ok: false, error: 'Bu slug bilan sovg‘a allaqachon mavjud.' };
  }

  const id = `gift-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO gift_catalog (
       id, slug, name, description, icon, category, image, animation,
       heart_price, base_points, effect_type, effect_duration_sec,
       tier, sort_order, is_active, is_deleted, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?)`
  ).run(
    id,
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
    Number.isFinite(sortOrder) ? sortOrder : 100,
    params.isActive === false ? 0 : 1,
    now,
    now
  );

  const created = db.prepare('SELECT * FROM gift_catalog WHERE id = ?').get(id) as DbGiftRow;
  return { ok: true, gift: mapGiftRow(created) };
}

export function updateGiftCatalogItemAdmin(
  giftId: string,
  updates: {
    name?: string;
    description?: string;
    icon?: string;
    category?: BattleGiftCategory;
    image?: string;
    animation?: string;
    heartPrice?: number;
    basePoints?: number;
    effectType?: BattleGiftEffectType;
    effectDurationSec?: number;
    tier?: BattleGiftTier;
    sortOrder?: number;
    isActive?: boolean;
  }
): { ok: true; gift: GiftCatalogItem } | { ok: false; error: string } {
  const existing = db.prepare('SELECT * FROM gift_catalog WHERE id = ? AND is_deleted = 0').get(giftId) as
    | DbGiftRow
    | undefined;
  if (!existing) return { ok: false, error: 'Sovg‘a topilmadi.' };

  const name = updates.name !== undefined ? updates.name.trim().slice(0, 48) : existing.name;
  const description =
    updates.description !== undefined ? updates.description.trim().slice(0, 200) : existing.description;
  const icon =
    updates.icon !== undefined ? updates.icon.trim().slice(0, 12) || '🎁' : existing.icon || '🎁';
  const category =
    updates.category !== undefined
      ? normalizeGiftCategory(updates.category)
      : normalizeGiftCategory(existing.category);
  const image = updates.image !== undefined ? updates.image.trim().slice(0, 240) : existing.image;
  const animation =
    updates.animation !== undefined ? updates.animation.trim().slice(0, 240) : existing.animation;
  const heartPrice =
    updates.heartPrice !== undefined ? Math.trunc(Number(updates.heartPrice)) : existing.heart_price;
  const effectType =
    updates.effectType !== undefined
      ? normalizeGiftEffectType(updates.effectType)
      : normalizeGiftEffectType(existing.effect_type);
  const basePoints =
    updates.basePoints !== undefined
      ? Math.max(0, Math.min(500_000, Math.trunc(Number(updates.basePoints))))
      : existing.base_points;
  const effectDurationSec =
    updates.effectDurationSec !== undefined
      ? Math.max(0, Math.min(600, Math.trunc(Number(updates.effectDurationSec))))
      : existing.effect_duration_sec;
  const tier: BattleGiftTier =
    updates.tier && ['common', 'rare', 'epic', 'legendary'].includes(updates.tier)
      ? updates.tier
      : existing.tier;
  const sortOrder =
    updates.sortOrder !== undefined ? Math.trunc(Number(updates.sortOrder)) : existing.sort_order;
  const isActive =
    updates.isActive !== undefined ? (updates.isActive ? 1 : 0) : existing.is_active;

  if (name.length < 2) return { ok: false, error: 'Sovg‘a nomi kamida 2 ta belgi bo‘lsin.' };
  if (!Number.isFinite(heartPrice) || heartPrice < 1 || heartPrice > 100_000) {
    return { ok: false, error: 'Narx 1 dan 100 000 🚬 gacha bo‘lishi kerak.' };
  }
  if (!isValidGiftAssetUrl(image)) {
    return { ok: false, error: 'Rasm manzili yaroqsiz.' };
  }
  if (!isValidGiftAssetUrl(animation)) {
    return { ok: false, error: 'Animatsiya manzili yaroqsiz.' };
  }

  const now = new Date().toISOString();
  db.prepare(
    `UPDATE gift_catalog
     SET name = ?, description = ?, icon = ?, category = ?, image = ?, animation = ?,
         heart_price = ?, base_points = ?, effect_type = ?, effect_duration_sec = ?,
         tier = ?, sort_order = ?, is_active = ?, updated_at = ?
     WHERE id = ?`
  ).run(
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
    now,
    giftId
  );

  const updated = db.prepare('SELECT * FROM gift_catalog WHERE id = ?').get(giftId) as DbGiftRow;
  return { ok: true, gift: mapGiftRow(updated) };
}

export function softDeleteGiftCatalogItemAdmin(giftId: string): { ok: true } | { ok: false; error: string } {
  const res = db
    .prepare('UPDATE gift_catalog SET is_deleted = 1, is_active = 0, updated_at = ? WHERE id = ? AND is_deleted = 0')
    .run(new Date().toISOString(), giftId);
  if (res.changes === 0) {
    return { ok: false, error: 'Sovg‘a topilmadi yoki allaqachon o‘chirilgan.' };
  }
  return { ok: true };
}

interface DbPromoRow {
  id: string;
  title: string;
  description: string;
  promo_type: 'multiplier' | 'winner_bonus' | 'spectator_cashback';
  multiplier: number;
  bonus_hearts: number;
  min_gift_hearts: number;
  max_uses_total: number | null;
  max_uses_per_user: number;
  used_count: number;
  starts_at: string | null;
  ends_at: string | null;
  is_active: number;
  created_at: string;
  updated_at: string;
}

function mapPromoRow(r: DbPromoRow): BattlePromoItem {
  return {
    id: r.id,
    title: r.title,
    description: r.description,
    promoType: r.promo_type,
    multiplier: r.multiplier,
    bonusHearts: r.bonus_hearts,
    minGiftHearts: r.min_gift_hearts,
    maxUsesTotal: r.max_uses_total,
    maxUsesPerUser: r.max_uses_per_user,
    usedCount: r.used_count,
    startsAt: r.starts_at,
    endsAt: r.ends_at,
    isActive: Boolean(r.is_active),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  };
}

export function listBattlePromos(onlyActive = false): BattlePromoItem[] {
  const rows = (
    onlyActive
      ? db.prepare('SELECT * FROM battle_promos WHERE is_active = 1 ORDER BY created_at DESC').all()
      : db.prepare('SELECT * FROM battle_promos ORDER BY created_at DESC').all()
  ) as DbPromoRow[];
  return rows.map(mapPromoRow);
}

export function createBattlePromoAdmin(params: {
  title: string;
  description?: string;
  promoType: 'multiplier' | 'winner_bonus' | 'spectator_cashback';
  multiplier?: number;
  bonusHearts?: number;
  minGiftHearts?: number;
  maxUsesTotal?: number | null;
  maxUsesPerUser?: number;
  startsAt?: string | null;
  endsAt?: string | null;
  isActive?: boolean;
}): { ok: true; promo: BattlePromoItem } | { ok: false; error: string } {
  const title = params.title.trim().slice(0, 80);
  const description = (params.description || '').trim().slice(0, 240);
  if (title.length < 2) return { ok: false, error: 'Aksiya nomi kamida 2 ta belgi bo‘lsin.' };
  const promoType =
    params.promoType === 'winner_bonus' || params.promoType === 'spectator_cashback'
      ? params.promoType
      : 'multiplier';
  const multiplier = Math.max(1, Math.min(10, Number(params.multiplier ?? 1.5)));
  const bonusHearts = Math.max(0, Math.min(10_000, Math.trunc(Number(params.bonusHearts ?? 0))));
  const minGiftHearts = Math.max(1, Math.min(10_000, Math.trunc(Number(params.minGiftHearts ?? 1))));
  const maxUsesTotal =
    params.maxUsesTotal !== undefined && params.maxUsesTotal !== null && Number(params.maxUsesTotal) > 0
      ? Math.trunc(Number(params.maxUsesTotal))
      : null;
  const maxUsesPerUser = Math.max(
    1,
    Math.min(1000, Math.trunc(Number(params.maxUsesPerUser ?? 1)))
  );

  const id = `promo-${crypto.randomUUID().slice(0, 12)}`;
  const now = new Date().toISOString();
  db.prepare(
    `INSERT INTO battle_promos (
       id, title, description, promo_type, multiplier, bonus_hearts, min_gift_hearts,
       max_uses_total, max_uses_per_user, used_count, starts_at, ends_at, is_active, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)`
  ).run(
    id,
    title,
    description,
    promoType,
    multiplier,
    bonusHearts,
    minGiftHearts,
    maxUsesTotal,
    maxUsesPerUser,
    params.startsAt || null,
    params.endsAt || null,
    params.isActive === false ? 0 : 1,
    now,
    now
  );

  const row = db.prepare('SELECT * FROM battle_promos WHERE id = ?').get(id) as DbPromoRow;
  return { ok: true, promo: mapPromoRow(row) };
}

export function toggleBattlePromoAdmin(
  promoId: string,
  isActive?: boolean
): { ok: true; promo: BattlePromoItem } | { ok: false; error: string } {
  const row = db.prepare('SELECT * FROM battle_promos WHERE id = ?').get(promoId) as
    | DbPromoRow
    | undefined;
  if (!row) return { ok: false, error: 'Aksiya topilmadi.' };
  const next = isActive !== undefined ? (isActive ? 1 : 0) : row.is_active ? 0 : 1;
  db.prepare('UPDATE battle_promos SET is_active = ?, updated_at = ? WHERE id = ?').run(
    next,
    new Date().toISOString(),
    promoId
  );
  const updated = db.prepare('SELECT * FROM battle_promos WHERE id = ?').get(promoId) as DbPromoRow;
  return { ok: true, promo: mapPromoRow(updated) };
}

export function deleteBattlePromoAdmin(promoId: string): boolean {
  const res = db.prepare('DELETE FROM battle_promos WHERE id = ?').run(promoId);
  return res.changes > 0;
}

interface DbBattleRow {
  id: string;
  invite_token: string;
  player1_id: string;
  player2_id: string | null;
  status: BattleStatus;
  player1_confirmed: number;
  player2_confirmed: number;
  invite_expires_at: number | null;
  started_at: string | null;
  countdown_ends_at: number | null;
  ends_at: number | null;
  finished_at: string | null;
  duration: number;
  winner_id: string | null;
  is_draw: number;
  player1_score: number;
  player2_score: number;
  p1_double_until?: number;
  p2_double_until?: number;
  p1_freeze_until?: number;
  p2_freeze_until?: number;
  p1_shields?: number;
  p2_shields?: number;
  cancel_reason: string | null;
  refund_applied: number;
  created_at: string;
}

export interface BattleBroadcastEvent {
  type:
    | 'battle:snapshot'
    | 'battle:state'
    | 'battle:gifts-batch'
    | 'battle:viewers'
    | 'battle:finished'
    | 'battle:cancelled'
    | 'battle:list-updated';
  battleId?: string;
  seq?: number;
  snapshot?: BattleSnapshot;
  gifts?: BattleGiftEvent[];
  viewerCount?: number;
  live?: BattleSummary[];
  enabled?: boolean;
  reason?: string | null;
  [key: string]: unknown;
}

export interface BattleInviteNotification {
  recipientUserId: string;
  recipientTelegramId: string | null;
  challengerName: string;
  challengerUsername: string;
  battleId: string;
  inviteToken: string;
}

export interface BattleStartedNotification {
  battleId: string;
  inviteToken: string;
  player1: { userId: string; displayName: string; username: string };
  player2: { userId: string; displayName: string; username: string };
}

export class BattleManager {
  private seqCounters = new Map<string, number>();
  private matchmakingQueue = new Map<string, { userId: string; queuedAt: number }>();
  private giftRateWindows = new Map<string, number[]>();
  private comboTracker = new Map<string, { count: number; lastAt: number }>();
  private giftBatchQueues = new Map<
    string,
    { gifts: BattleGiftEvent[]; timer: NodeJS.Timeout | null }
  >();
  private lastViewerBroadcast = new Map<string, number>();
  private lastListUpdateBroadcast = 0;
  private disconnectTimers = new Map<string, NodeJS.Timeout>();
  private tickTimer: NodeJS.Timeout | null = null;
  private isUserOnlineFn: (userId: string) => boolean;
  private emitBattleEventFn: (battleId: string | null, ev: BattleBroadcastEvent) => void;
  private syncUserFn: (userId: string) => void;
  private onInviteNotifyFn?: (info: BattleInviteNotification) => void;
  private onBattleStartedFn?: (info: BattleStartedNotification) => void;
  private onMutationFn?: () => void;

  constructor(deps: {
    isUserOnline: (userId: string) => boolean;
    emitBattleEvent: (battleId: string | null, ev: BattleBroadcastEvent) => void;
    syncUser: (userId: string) => void;
    onInviteNotify?: (info: BattleInviteNotification) => void;
    onBattleStarted?: (info: BattleStartedNotification) => void;
    onMutation?: () => void;
  }) {
    this.isUserOnlineFn = deps.isUserOnline;
    this.emitBattleEventFn = deps.emitBattleEvent;
    this.syncUserFn = deps.syncUser;
    this.onInviteNotifyFn = deps.onInviteNotify;
    this.onBattleStartedFn = deps.onBattleStarted;
    this.onMutationFn = deps.onMutation;
  }

  startLoop(): void {
    this.recoverOnStartup();
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), 250);
  }

  stopLoop(): void {
    if (this.tickTimer) {
      clearInterval(this.tickTimer);
      this.tickTimer = null;
    }
    for (const batch of this.giftBatchQueues.values()) {
      if (batch.timer) clearTimeout(batch.timer);
    }
    this.giftBatchQueues.clear();
    for (const timer of this.disconnectTimers.values()) {
      clearTimeout(timer);
    }
    this.disconnectTimers.clear();
  }

  private nextSeq(battleId: string): number {
    const next = (this.seqCounters.get(battleId) ?? 0) + 1;
    this.seqCounters.set(battleId, next);
    return next;
  }

  recoverOnStartup(): void {
    const now = Date.now();
    const pendingRows = db
      .prepare(
        "SELECT * FROM battles WHERE status IN ('WAITING','READY','COUNTDOWN','ACTIVE')"
      )
      .all() as DbBattleRow[];

    const settings = getBattleSettings();
    for (const row of pendingRows) {
      if (row.status === 'WAITING') {
        if (row.invite_expires_at && row.invite_expires_at <= now) {
          this.cancelBattleInternal(row.id, 'Taklif vaqti tugadi (server qayta tiklash).');
        }
      } else if (row.status === 'READY') {
        const createdMs = Date.parse(row.created_at) || now;
        if (now - createdMs > settings.inviteExpirySec * 2 * 1000) {
          this.cancelBattleInternal(row.id, 'Tayyorgarlik vaqti tugadi.');
        }
      } else if (row.status === 'COUNTDOWN') {
        const cdEnd = row.countdown_ends_at ?? now;
        if (now >= cdEnd) {
          const endsAt = cdEnd + row.duration * 1000;
          if (now >= endsAt) {
            db.prepare(
              "UPDATE battles SET status = 'ACTIVE', started_at = COALESCE(started_at, ?), ends_at = ? WHERE id = ?"
            ).run(new Date(cdEnd).toISOString(), endsAt, row.id);
            this.finalizeBattle(row.id);
          } else {
            db.prepare(
              "UPDATE battles SET status = 'ACTIVE', started_at = COALESCE(started_at, ?), ends_at = ? WHERE id = ?"
            ).run(new Date(cdEnd).toISOString(), endsAt, row.id);
          }
        }
      } else if (row.status === 'ACTIVE') {
        if (row.ends_at && now >= row.ends_at) {
          this.finalizeBattle(row.id);
        }
      }
    }
  }

  tick(): void {
    const now = Date.now();
    // 1. Check expired WAITING invites
    const expiredWaiting = db
      .prepare(
        "SELECT id FROM battles WHERE status = 'WAITING' AND invite_expires_at IS NOT NULL AND invite_expires_at <= ?"
      )
      .all(now) as Array<{ id: string }>;
    for (const b of expiredWaiting) {
      this.cancelBattleInternal(b.id, 'Taklif vaqti tugadi.');
    }

    // 2. Promote COUNTDOWN -> ACTIVE when server time crosses countdown_ends_at
    const readyToStart = db
      .prepare(
        "SELECT id, duration, countdown_ends_at FROM battles WHERE status = 'COUNTDOWN' AND countdown_ends_at IS NOT NULL AND countdown_ends_at <= ?"
      )
      .all(now) as Array<{ id: string; duration: number; countdown_ends_at: number }>;

    for (const b of readyToStart) {
      const startedIso = new Date(now).toISOString();
      const endsAt = now + b.duration * 1000;
      const res = db
        .prepare(
          "UPDATE battles SET status = 'ACTIVE', started_at = ?, ends_at = ? WHERE id = ? AND status = 'COUNTDOWN'"
        )
        .run(startedIso, endsAt, b.id);
      if (res.changes > 0) {
        const snap = this.buildSnapshot(b.id, '');
        if (snap) {
          const seq = this.nextSeq(b.id);
          snap.seq = seq;
          this.emitBattleEventFn(b.id, {
            type: 'battle:state',
            battleId: b.id,
            seq,
            snapshot: snap,
          });
          this.emitListUpdated();
          this.maybeNotifyBattleFriendsStarted(snap);
        }
        this.onMutationFn?.();
      }
    }

    // 3. Finalize expired ACTIVE battles
    const expiredActive = db
      .prepare(
        "SELECT id FROM battles WHERE status = 'ACTIVE' AND ends_at IS NOT NULL AND ends_at <= ?"
      )
      .all(now) as Array<{ id: string }>;
    for (const b of expiredActive) {
      this.finalizeBattle(b.id);
    }

    // 4. Clean stale viewers periodically (every ~5s via probabilistic or timestamp check)
    if (now % 5000 < 260) {
      db.prepare('DELETE FROM battle_viewers WHERE last_seen_at < ?').run(now - VIEWER_STALE_MS);
    }
  }

  maybeNotifyBattleFriendsStarted(snap: BattleSnapshot): void {
    if (!this.onBattleStartedFn || !snap.player2 || snap.status !== 'ACTIVE') return;
    const nowIso = new Date().toISOString();
    const claim = db
      .prepare(
        "UPDATE battles SET friends_notified_at = ? WHERE id = ? AND status = 'ACTIVE' AND friends_notified_at IS NULL"
      )
      .run(nowIso, snap.id);
    if (claim.changes === 0) return;

    this.onBattleStartedFn({
      battleId: snap.id,
      inviteToken: snap.inviteToken,
      player1: {
        userId: snap.player1.userId,
        displayName: snap.player1.displayName,
        username: snap.player1.username,
      },
      player2: {
        userId: snap.player2.userId,
        displayName: snap.player2.displayName,
        username: snap.player2.username,
      },
    });
  }

  onUserConnected(userId: string): void {
    const keyPrefix = `${userId}:`;
    const notifiedBattleIds = new Set<string>();
    for (const [k, timer] of this.disconnectTimers.entries()) {
      if (k.startsWith(keyPrefix)) {
        clearTimeout(timer);
        this.disconnectTimers.delete(k);
        notifiedBattleIds.add(k.slice(keyPrefix.length));
      }
    }

    const activeRow = db
      .prepare(
        "SELECT id FROM battles WHERE (player1_id = ? OR player2_id = ?) AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE') LIMIT 1"
      )
      .get(userId, userId) as { id: string } | undefined;
    if (activeRow) {
      notifiedBattleIds.add(activeRow.id);
    }

    for (const battleId of notifiedBattleIds) {
      const snap = this.buildSnapshot(battleId, '');
      if (snap) {
        const seq = this.nextSeq(battleId);
        snap.seq = seq;
        this.emitBattleEventFn(battleId, {
          type: 'battle:state',
          battleId,
          seq,
          snapshot: snap,
        });
      }
    }
  }

  onUserDisconnected(userId: string): void {
    this.matchmakingQueue.delete(userId);
    if (this.isUserOnlineFn(userId)) return;

    const activeRow = db
      .prepare(
        "SELECT id, status FROM battles WHERE (player1_id = ? OR player2_id = ?) AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE') LIMIT 1"
      )
      .get(userId, userId) as { id: string; status: BattleStatus } | undefined;
    if (!activeRow) return;

    const settings = getBattleSettings();
    const timerKey = `${userId}:${activeRow.id}`;
    if (this.disconnectTimers.has(timerKey)) return;

    if (activeRow.status === 'ACTIVE' || activeRow.status === 'READY' || activeRow.status === 'COUNTDOWN') {
      const snap = this.buildSnapshot(activeRow.id, '');
      if (snap) {
        const seq = this.nextSeq(activeRow.id);
        snap.seq = seq;
        this.emitBattleEventFn(activeRow.id, {
          type: 'battle:state',
          battleId: activeRow.id,
          seq,
          snapshot: snap,
        });
      }
    }

    const graceMs =
      activeRow.status === 'ACTIVE' ? settings.disconnectGraceSec * 1000 : 20_000;
    const t = setTimeout(() => {
      this.disconnectTimers.delete(timerKey);
      if (this.isUserOnlineFn(userId)) return;
      const latest = db
        .prepare('SELECT status, player1_id, player2_id FROM battles WHERE id = ?')
        .get(activeRow.id) as
        | { status: BattleStatus; player1_id: string; player2_id: string | null }
        | undefined;
      if (!latest) return;
      if (latest.status === 'READY' || latest.status === 'COUNTDOWN') {
        this.cancelBattleInternal(activeRow.id, 'Ishtirokchilardan biri aloqadan uzildi.');
      } else if (latest.status === 'ACTIVE') {
        const curSettings = getBattleSettings();
        if (curSettings.refundOnCancel) {
          this.cancelBattleInternal(
            activeRow.id,
            'O‘yinchi aloqadan uzilgani sababli battle bekor qilindi va sovg‘alar qaytarildi.'
          );
        } else {
          this.finalizeBattle(activeRow.id);
        }
      }
    }, graceMs);
    this.disconnectTimers.set(timerKey, t);
  }

  private buildPlayerInfo(
    userId: string,
    score: number,
    confirmed: boolean,
    buffs?: { doubleUntil: number; freezeUntil: number; shields: number }
  ): BattlePlayerInfo | null {
    const u = getUserById(userId);
    if (!u) return null;
    const rank = calculateRankProgress(u.rating);
    return {
      userId: u.id,
      displayName: u.display_name || u.username,
      username: u.username,
      avatarId: (u.avatar_id || 'gentleman') as AvatarId,
      avatarUrl: u.avatar_url ?? null,
      rating: u.rating,
      rankTitle: rank.currentRank.title,
      score,
      confirmed,
      isConnected: this.isUserOnlineFn(u.id),
      doubleUntil: buffs?.doubleUntil ?? 0,
      freezeUntil: buffs?.freezeUntil ?? 0,
      shields: buffs?.shields ?? 0,
    };
  }

  private mapBattleSummary(row: DbBattleRow): BattleSummary | null {
    const p1 = this.buildPlayerInfo(row.player1_id, row.player1_score, Boolean(row.player1_confirmed), {
      doubleUntil: row.p1_double_until ?? 0,
      freezeUntil: row.p1_freeze_until ?? 0,
      shields: row.p1_shields ?? 0,
    });
    if (!p1) return null;
    const p2 = row.player2_id
      ? this.buildPlayerInfo(row.player2_id, row.player2_score, Boolean(row.player2_confirmed), {
          doubleUntil: row.p2_double_until ?? 0,
          freezeUntil: row.p2_freeze_until ?? 0,
          shields: row.p2_shields ?? 0,
        })
      : null;

    const viewerCount = (
      db.prepare('SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?').get(row.id) as {
        c: number;
      }
    ).c;

    return {
      id: row.id,
      inviteToken: row.invite_token,
      status: row.status,
      player1: p1,
      player2: p2,
      durationSec: row.duration,
      viewerCount,
      startedAt: row.started_at,
      endsAt: row.ends_at,
      finishedAt: row.finished_at,
      countdownEndsAt: row.countdown_ends_at,
      inviteExpiresAt: row.invite_expires_at,
      winnerId: row.winner_id,
      isDraw: Boolean(row.is_draw),
      cancelReason: row.cancel_reason,
      createdAt: row.created_at,
    };
  }

  buildSnapshot(battleId: string, viewerUserId: string): BattleSnapshot | null {
    const row = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as
      | DbBattleRow
      | undefined;
    if (!row) return null;
    const summary = this.mapBattleSummary(row);
    if (!summary) return null;

    const myRole: 'player1' | 'player2' | 'spectator' =
      viewerUserId && row.player1_id === viewerUserId
        ? 'player1'
        : viewerUserId && row.player2_id === viewerUserId
          ? 'player2'
          : 'spectator';

    const recentRows = db
      .prepare(
        `SELECT bg.*, u.display_name, u.username, gc.slug as gift_slug, gc.name as gift_name,
                gc.icon as gift_icon, gc.category as gift_category, gc.effect_type as effect_type,
                gc.image as gift_image, gc.animation as gift_animation, gc.tier as gift_tier
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         JOIN gift_catalog gc ON gc.id = bg.gift_id
         WHERE bg.battle_id = ?
         ORDER BY bg.created_at DESC
         LIMIT 20`
      )
      .all(battleId) as Array<{
      id: string;
      battle_id: string;
      sender_id: string;
      display_name: string;
      username: string;
      receiver_id: string;
      gift_id: string;
      gift_slug: string;
      gift_name: string;
      gift_icon: string | null;
      gift_category: BattleGiftCategory | null;
      effect_type: BattleGiftEffectType | null;
      gift_image: string;
      gift_animation: string;
      gift_tier: BattleGiftTier;
      heart_cost: number;
      points_awarded: number;
      score_delta_p1: number | null;
      score_delta_p2: number | null;
      effect_summary: string | null;
      client_source: 'webapp' | 'bot';
      created_at: string;
    }>;

    const recentGifts: BattleGiftEvent[] = recentRows.map((g) => ({
      id: g.id,
      battleId: g.battle_id,
      senderId: g.sender_id,
      senderDisplayName: g.display_name || g.username,
      senderUsername: g.username,
      receiverId: g.receiver_id,
      giftId: g.gift_id,
      giftSlug: g.gift_slug,
      giftName: g.gift_name,
      giftIcon: g.gift_icon || '🎁',
      giftCategory: normalizeGiftCategory(g.gift_category),
      giftImage: g.gift_image,
      giftAnimation: g.gift_animation,
      giftTier: g.gift_tier,
      effectType: normalizeGiftEffectType(g.effect_type),
      effectSummary: g.effect_summary ?? null,
      heartCost: g.heart_cost,
      pointsAwarded: g.points_awarded,
      scoreDeltaP1: g.score_delta_p1 ?? (g.receiver_id === row.player1_id ? g.points_awarded : 0),
      scoreDeltaP2: g.score_delta_p2 ?? (g.receiver_id === row.player2_id ? g.points_awarded : 0),
      comboCount: 1,
      clientSource: g.client_source,
      createdAt: g.created_at,
    }));

    const topGiftRow = db
      .prepare(
        `SELECT gc.name as gift_name, gc.icon as gift_icon, gc.image as gift_image, gc.tier as gift_tier,
                bg.heart_cost, u.username as sender_username
         FROM battle_gifts bg
         JOIN gift_catalog gc ON gc.id = bg.gift_id
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.battle_id = ? AND bg.refunded_at IS NULL
         ORDER BY bg.heart_cost DESC, bg.created_at ASC
         LIMIT 1`
      )
      .get(battleId) as
      | {
          gift_name: string;
          gift_icon: string | null;
          gift_image: string;
          gift_tier: BattleGiftTier;
          heart_cost: number;
          sender_username: string;
        }
      | undefined;

    const topViewerRow = db
      .prepare(
        `SELECT bg.sender_id, u.display_name, u.username, SUM(bg.heart_cost) as total_spent
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.battle_id = ? AND bg.refunded_at IS NULL
         GROUP BY bg.sender_id
         ORDER BY total_spent DESC
         LIMIT 1`
      )
      .get(battleId) as
      | { sender_id: string; display_name: string; username: string; total_spent: number }
      | undefined;

    const totalsRow = db
      .prepare(
        `SELECT COALESCE(SUM(heart_cost), 0) as total_hearts, COUNT(*) as total_count
         FROM battle_gifts
         WHERE battle_id = ? AND refunded_at IS NULL`
      )
      .get(battleId) as { total_hearts: number; total_count: number };

    return {
      ...summary,
      seq: this.seqCounters.get(battleId) ?? 0,
      serverNow: Date.now(),
      myRole,
      recentGifts,
      topGift: topGiftRow
        ? {
            giftName: topGiftRow.gift_name,
            giftIcon: topGiftRow.gift_icon || '🎁',
            giftImage: topGiftRow.gift_image,
            giftTier: topGiftRow.gift_tier,
            heartCost: topGiftRow.heart_cost,
            senderUsername: topGiftRow.sender_username,
          }
        : null,
      mostGenerousViewer: topViewerRow
        ? {
            userId: topViewerRow.sender_id,
            displayName: topViewerRow.display_name || topViewerRow.username,
            username: topViewerRow.username,
            totalSpent: topViewerRow.total_spent,
          }
        : null,
      totalGiftHearts: totalsRow.total_hearts,
      totalGiftCount: totalsRow.total_count,
      refundApplied: Boolean(row.refund_applied),
    };
  }

  getActiveBattleForUser(userId: string): BattleSummary | null {
    const row = db
      .prepare(
        `SELECT * FROM battles
         WHERE (player1_id = ? OR player2_id = ?)
           AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE')
         ORDER BY created_at DESC LIMIT 1`
      )
      .get(userId, userId) as DbBattleRow | undefined;
    return row ? this.mapBattleSummary(row) : null;
  }

  getBattleByInviteToken(token: string): BattleSummary | null {
    const row = db
      .prepare('SELECT * FROM battles WHERE invite_token = ?')
      .get(token.trim()) as DbBattleRow | undefined;
    return row ? this.mapBattleSummary(row) : null;
  }

  emitListUpdated(): void {
    const enabled = getBattleSettings().enabled;
    const live = enabled ? this.listLobbyBattles().live : [];
    this.emitBattleEventFn(null, {
      type: 'battle:list-updated',
      live,
      enabled,
    });
  }

  listLobbyBattles(viewerId?: string): {
    live: BattleSummary[];
    myPendingInvites: BattleSummary[];
    recentFinished: BattleSummary[];
    queueCount: number;
    inQueue: boolean;
  } {
    const liveRows = db
      .prepare(
        "SELECT * FROM battles WHERE status IN ('READY','COUNTDOWN','ACTIVE') ORDER BY CASE WHEN status='ACTIVE' THEN 0 ELSE 1 END, created_at DESC LIMIT 30"
      )
      .all() as DbBattleRow[];

    const pendingRows = viewerId
      ? (db
          .prepare(
            "SELECT * FROM battles WHERE status = 'WAITING' AND (player1_id = ? OR player2_id = ? OR player2_id IS NULL) ORDER BY created_at DESC LIMIT 20"
          )
          .all(viewerId, viewerId) as DbBattleRow[])
      : [];

    const finishedRows = db
      .prepare(
        "SELECT * FROM battles WHERE status IN ('FINISHED','CANCELLED') ORDER BY COALESCE(finished_at, created_at) DESC LIMIT 15"
      )
      .all() as DbBattleRow[];

    return {
      live: liveRows
        .map((r) => this.mapBattleSummary(r))
        .filter((b): b is BattleSummary => b !== null),
      myPendingInvites: pendingRows
        .map((r) => this.mapBattleSummary(r))
        .filter((b): b is BattleSummary => b !== null),
      recentFinished: finishedRows
        .map((r) => this.mapBattleSummary(r))
        .filter((b): b is BattleSummary => b !== null),
      queueCount: this.matchmakingQueue.size,
      inQueue: viewerId ? this.matchmakingQueue.has(viewerId) : false,
    };
  }

  listChallengerCandidates(viewerId: string, search = ''): BattleCandidateUser[] {
    const cleanSearch = search.trim().toLowerCase();
    const busyRows = db
      .prepare(
        "SELECT player1_id, player2_id FROM battles WHERE status IN ('WAITING','READY','COUNTDOWN','ACTIVE')"
      )
      .all() as Array<{ player1_id: string; player2_id: string | null }>;
    const busySet = new Set<string>();
    for (const r of busyRows) {
      busySet.add(r.player1_id);
      if (r.player2_id) busySet.add(r.player2_id);
    }

    const rows = cleanSearch
      ? (db
          .prepare(
            `SELECT id, display_name, username, avatar_id, avatar_url, rating
             FROM users
             WHERE id != ? AND is_banned = 0 AND id NOT LIKE 'bot-%'
               AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
             ORDER BY rating DESC LIMIT 25`
          )
          .all(viewerId, `%${cleanSearch}%`, `%${cleanSearch}%`) as Array<{
          id: string;
          display_name: string;
          username: string;
          avatar_id: AvatarId;
          avatar_url: string | null;
          rating: number;
        }>)
      : (db
          .prepare(
            `SELECT id, display_name, username, avatar_id, avatar_url, rating
             FROM users
             WHERE id != ? AND is_banned = 0 AND id NOT LIKE 'bot-%'
             ORDER BY rating DESC LIMIT 25`
          )
          .all(viewerId) as Array<{
          id: string;
          display_name: string;
          username: string;
          avatar_id: AvatarId;
          avatar_url: string | null;
          rating: number;
        }>);

    return rows
      .map((u) => ({
        id: u.id,
        displayName: u.display_name || u.username,
        username: u.username,
        avatarId: u.avatar_id || 'gentleman',
        avatarUrl: u.avatar_url ?? null,
        rating: u.rating,
        rankTitle: calculateRankProgress(u.rating).currentRank.title,
        isOnline: this.isUserOnlineFn(u.id),
        inActiveBattle: busySet.has(u.id),
      }))
      .sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || b.rating - a.rating);
  }

  private assertNotInActiveBattle(userId: string, excludeBattleId?: string): boolean {
    const existing = db
      .prepare(
        `SELECT id FROM battles
         WHERE (player1_id = ? OR player2_id = ?)
           AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE')
           ${excludeBattleId ? 'AND id != ?' : ''}
         LIMIT 1`
      )
      .get(...(excludeBattleId ? [userId, userId, excludeBattleId] : [userId, userId])) as
      | { id: string }
      | undefined;
    return !existing;
  }

  createBattleInvite(params: {
    challengerId: string;
    targetUserId?: string | null;
    durationSec?: number;
  }): { ok: true; battle: BattleSummary } | { ok: false; error: string } {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: 'Live Battle tizimi vaqtincha o‘chirilgan.' };
    }

    const challenger = getUserById(params.challengerId);
    if (!challenger || challenger.is_banned) {
      return { ok: false, error: 'Foydalanuvchi faol emas.' };
    }
    if (!this.assertNotInActiveBattle(params.challengerId)) {
      return { ok: false, error: 'Siz allaqachon boshqa faol battle ichidasiz.' };
    }

    let targetId: string | null = null;
    let targetRow = null;
    if (params.targetUserId) {
      if (params.targetUserId === params.challengerId) {
        return { ok: false, error: 'O‘zingizni battle ga taklif qila olmaysiz.' };
      }
      targetRow = getUserById(params.targetUserId);
      if (!targetRow || targetRow.is_banned || targetRow.id.startsWith('bot-')) {
        return { ok: false, error: 'Tanlangan raqib topilmadi yoki faol emas.' };
      }
      if (!this.assertNotInActiveBattle(targetRow.id)) {
        return { ok: false, error: 'Bu foydalanuvchi hozir boshqa battle da band.' };
      }
      targetId = targetRow.id;
    }

    this.matchmakingQueue.delete(params.challengerId);
    const id = `btl-${crypto.randomUUID().slice(0, 12)}`;
    const inviteToken = crypto.randomBytes(8).toString('base64url');
    const duration =
      params.durationSec &&
      Number.isFinite(params.durationSec) &&
      params.durationSec >= 30 &&
      params.durationSec <= 1800
        ? Math.trunc(params.durationSec)
        : settings.durationSec;
    const now = Date.now();
    const expiresAt = now + settings.inviteExpirySec * 1000;

    db.prepare(
      `INSERT INTO battles (
         id, invite_token, player1_id, player2_id, status,
         player1_confirmed, player2_confirmed, invite_expires_at,
         duration, created_at
       ) VALUES (?, ?, ?, ?, 'WAITING', 0, 0, ?, ?, ?)`
    ).run(
      id,
      inviteToken,
      params.challengerId,
      targetId,
      expiresAt,
      duration,
      new Date(now).toISOString()
    );

    const summary = this.mapBattleSummary(
      db.prepare('SELECT * FROM battles WHERE id = ?').get(id) as DbBattleRow
    )!;

    if (targetRow) {
      createNotification(
        targetRow.id,
        'info',
        '⚔️ Live Battle taklifi!',
        `${challenger.display_name || challenger.username} (@${challenger.username}) sizni jonli Battle bellashuviga chorladi!`
      );
      this.syncUserFn(targetRow.id);
      this.onInviteNotifyFn?.({
        recipientUserId: targetRow.id,
        recipientTelegramId: targetRow.telegram_id,
        challengerName: challenger.display_name || challenger.username,
        challengerUsername: challenger.username,
        battleId: id,
        inviteToken,
      });
    }

    this.emitListUpdated();
    this.onMutationFn?.();
    return { ok: true, battle: summary };
  }

  joinMatchmakingQueue(userId: string):
    | { ok: true; matched: false; queueCount: number }
    | { ok: true; matched: true; battle: BattleSummary }
    | { ok: false; error: string } {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: 'Live Battle tizimi vaqtincha o‘chirilgan.' };
    }
    const user = getUserById(userId);
    if (!user || user.is_banned) {
      return { ok: false, error: 'Foydalanuvchi faol emas.' };
    }
    if (!this.assertNotInActiveBattle(userId)) {
      return { ok: false, error: 'Sizda allaqachon faol battle mavjud.' };
    }

    // Look for another valid queued opponent
    let opponentId: string | null = null;
    for (const [candidateId] of this.matchmakingQueue.entries()) {
      if (candidateId === userId) continue;
      if (!this.assertNotInActiveBattle(candidateId)) {
        this.matchmakingQueue.delete(candidateId);
        continue;
      }
      const cand = getUserById(candidateId);
      if (!cand || cand.is_banned) {
        this.matchmakingQueue.delete(candidateId);
        continue;
      }
      opponentId = candidateId;
      break;
    }

    if (!opponentId) {
      this.matchmakingQueue.set(userId, { userId, queuedAt: Date.now() });
      this.emitListUpdated();
      return { ok: true, matched: false, queueCount: this.matchmakingQueue.size };
    }

    this.matchmakingQueue.delete(opponentId);
    this.matchmakingQueue.delete(userId);

    const id = `btl-${crypto.randomUUID().slice(0, 12)}`;
    const inviteToken = crypto.randomBytes(8).toString('base64url');
    const now = Date.now();
    db.prepare(
      `INSERT INTO battles (
         id, invite_token, player1_id, player2_id, status,
         player1_confirmed, player2_confirmed, invite_expires_at, duration, created_at
       ) VALUES (?, ?, ?, ?, 'READY', 0, 0, ?, ?, ?)`
    ).run(
      id,
      inviteToken,
      opponentId,
      userId,
      now + settings.inviteExpirySec * 1000,
      settings.durationSec,
      new Date(now).toISOString()
    );

    const snap = this.buildSnapshot(id, userId)!;
    const seq = this.nextSeq(id);
    snap.seq = seq;
    this.emitBattleEventFn(id, {
      type: 'battle:state',
      battleId: id,
      seq,
      snapshot: snap,
    });
    this.emitListUpdated();
    this.onMutationFn?.();
    this.syncUserFn(opponentId);
    this.syncUserFn(userId);
    return { ok: true, matched: true, battle: snap };
  }

  leaveMatchmakingQueue(userId: string): void {
    if (this.matchmakingQueue.delete(userId)) {
      this.emitListUpdated();
    }
  }

  acceptBattleInvite(
    battleIdOrToken: string,
    userId: string
  ): { ok: true; battle: BattleSnapshot } | { ok: false; error: string } {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: 'Live Battle tizimi vaqtincha o‘chirilgan.' };
    }

    const tx = db.transaction(() => {
      const row = db
        .prepare('SELECT * FROM battles WHERE id = ? OR invite_token = ? LIMIT 1')
        .get(battleIdOrToken, battleIdOrToken) as DbBattleRow | undefined;
      if (!row) {
        return { ok: false as const, error: 'Battle taklifi topilmadi.' };
      }
      if (row.status !== 'WAITING') {
        if (row.player1_id === userId || row.player2_id === userId) {
          return { ok: true as const, battleId: row.id };
        }
        return { ok: false as const, error: 'Bu battle taklifi allaqachon qabul qilingan yoki yopilgan.' };
      }
      const now = Date.now();
      if (row.invite_expires_at && row.invite_expires_at <= now) {
        db.prepare(
          "UPDATE battles SET status = 'CANCELLED', cancel_reason = 'Taklif muddati tugagan.', finished_at = ? WHERE id = ?"
        ).run(new Date(now).toISOString(), row.id);
        return { ok: false as const, error: 'Taklif muddati tugagan.' };
      }
      if (row.player1_id === userId) {
        return { ok: false as const, error: 'O‘z taklifingizni raqib sifatida qabul qila olmaysiz.' };
      }
      if (row.player2_id && row.player2_id !== userId) {
        return { ok: false as const, error: 'Bu taklif boshqa o‘yinchiga yuborilgan.' };
      }
      const u = getUserById(userId);
      if (!u || u.is_banned) {
        return { ok: false as const, error: 'Foydalanuvchi faol emas.' };
      }
      if (!this.assertNotInActiveBattle(userId, row.id)) {
        return { ok: false as const, error: 'Sizda boshqa faol battle mavjud.' };
      }

      db.prepare(
        "UPDATE battles SET player2_id = ?, status = 'READY', player2_confirmed = 0 WHERE id = ? AND status = 'WAITING'"
      ).run(userId, row.id);
      return { ok: true as const, battleId: row.id };
    });

    const result = tx.immediate();
    if (!result.ok) return result;
    this.matchmakingQueue.delete(userId);
    const snap = this.buildSnapshot(result.battleId, userId)!;
    const seq = this.nextSeq(result.battleId);
    snap.seq = seq;
    this.emitBattleEventFn(result.battleId, {
      type: 'battle:state',
      battleId: result.battleId,
      seq,
      snapshot: snap,
    });
    this.emitListUpdated();
    this.onMutationFn?.();
    return { ok: true, battle: snap };
  }

  rejectBattleInvite(
    battleIdOrToken: string,
    userId: string
  ): { ok: true } | { ok: false; error: string } {
    const row = db
      .prepare('SELECT * FROM battles WHERE id = ? OR invite_token = ? LIMIT 1')
      .get(battleIdOrToken, battleIdOrToken) as DbBattleRow | undefined;
    if (!row) return { ok: false, error: 'Taklif topilmadi.' };
    if (row.player1_id !== userId && row.player2_id !== userId) {
      return { ok: false, error: 'Sizda bu taklifni rad etish huquqi yo‘q.' };
    }
    if (row.status !== 'WAITING' && row.status !== 'READY') {
      return { ok: false, error: 'Faol battle ni rad etib bo‘lmaydi.' };
    }
    this.cancelBattleInternal(
      row.id,
      row.player1_id === userId ? 'Taklif yaratuvchi tomonidan bekor qilindi.' : 'Raqib taklifni rad etdi.'
    );
    return { ok: true };
  }

  confirmBattleReady(
    battleId: string,
    userId: string
  ): { ok: true; battle: BattleSnapshot } | { ok: false; error: string } {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: 'Live Battle tizimi o‘chirilgan.' };
    }

    const tx = db.transaction(() => {
      const row = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as
        | DbBattleRow
        | undefined;
      if (!row) return { ok: false as const, error: 'Battle topilmadi.' };
      if (row.player1_id !== userId && row.player2_id !== userId) {
        return { ok: false as const, error: 'Faqat ishtirokchilar tayyorligini tasdiqlay oladi.' };
      }
      if (row.status !== 'READY' && row.status !== 'WAITING') {
        return { ok: false as const, error: 'Battle tayyorgarlik bosqichida emas.' };
      }

      const col = row.player1_id === userId ? 'player1_confirmed' : 'player2_confirmed';
      db.prepare(`UPDATE battles SET ${col} = 1 WHERE id = ?`).run(battleId);
      const updated = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as DbBattleRow;

      if (
        updated.status === 'READY' &&
        updated.player1_id &&
        updated.player2_id &&
        updated.player1_confirmed === 1 &&
        updated.player2_confirmed === 1
      ) {
        const countdownEndsAt = Date.now() + COUNTDOWN_DURATION_MS;
        db.prepare(
          "UPDATE battles SET status = 'COUNTDOWN', countdown_ends_at = ? WHERE id = ? AND status = 'READY'"
        ).run(countdownEndsAt, battleId);
      }
      return { ok: true as const };
    });

    const res = tx.immediate();
    if (!res.ok) return res;

    const snap = this.buildSnapshot(battleId, userId)!;
    const seq = this.nextSeq(battleId);
    snap.seq = seq;
    this.emitBattleEventFn(battleId, {
      type: 'battle:state',
      battleId,
      seq,
      snapshot: snap,
    });
    this.emitListUpdated();
    return { ok: true, battle: snap };
  }

  cancelBattleByUserOrAdmin(
    battleId: string,
    actorId: string,
    isAdmin: boolean,
    reason?: string
  ): { ok: true } | { ok: false; error: string } {
    const row = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as
      | DbBattleRow
      | undefined;
    if (!row) return { ok: false, error: 'Battle topilmadi.' };
    if (!isAdmin && row.player1_id !== actorId && row.player2_id !== actorId) {
      return { ok: false, error: 'Sizda bu battle ni bekor qilish huquqi yo‘q.' };
    }
    if (row.status === 'FINISHED' || row.status === 'CANCELLED') {
      return { ok: false, error: 'Battle allaqachon yakunlangan.' };
    }
    this.cancelBattleInternal(
      battleId,
      reason?.trim() ||
        (isAdmin
          ? 'Administrator tomonidan bekor qilindi.'
          : 'Ishtirokchi tomonidan bekor qilindi.')
    );
    return { ok: true };
  }

  private cancelBattleInternal(battleId: string, reason: string): void {
    const settings = getBattleSettings();
    const tx = db.transaction(() => {
      const row = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as
        | DbBattleRow
        | undefined;
      if (!row || row.status === 'FINISHED' || row.status === 'CANCELLED') {
        return { changed: false as const, refundedUserIds: [] as string[] };
      }

      const nowIso = new Date().toISOString();
      let refundApplied = 0;
      const refundedUserIds: string[] = [];

      if (settings.refundOnCancel) {
        const gifts = db
          .prepare(
            'SELECT id, sender_id, heart_cost FROM battle_gifts WHERE battle_id = ? AND refunded_at IS NULL'
          )
          .all(battleId) as Array<{ id: string; sender_id: string; heart_cost: number }>;

        if (gifts.length > 0) {
          refundApplied = 1;
          const bySender = new Map<string, number>();
          for (const g of gifts) {
            bySender.set(g.sender_id, (bySender.get(g.sender_id) ?? 0) + g.heart_cost);
          }
          const updateBal = db.prepare('UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ?');
          const insertTx = db.prepare(
            'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
          );
          for (const [senderId, totalRefund] of bySender.entries()) {
            updateBal.run(totalRefund, nowIso, senderId);
            insertTx.run(
              crypto.randomUUID(),
              senderId,
              totalRefund,
              `Bekor qilingan Battle (${battleId}) sovg‘asi qaytarildi`,
              nowIso
            );
            refundedUserIds.push(senderId);
          }
          db.prepare('UPDATE battle_gifts SET refunded_at = ? WHERE battle_id = ? AND refunded_at IS NULL').run(
            nowIso,
            battleId
          );
        }
      }

      db.prepare(
        `UPDATE battles
         SET status = 'CANCELLED', cancel_reason = ?, finished_at = COALESCE(finished_at, ?), refund_applied = ?
         WHERE id = ? AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE')`
      ).run(reason.slice(0, 220), nowIso, refundApplied, battleId);

      return { changed: true as const, refundedUserIds };
    });

    const res = tx.immediate();
    if (!res.changed) return;
    for (const uid of res.refundedUserIds) {
      this.syncUserFn(uid);
    }

    const snap = this.buildSnapshot(battleId, '');
    if (snap) {
      const seq = this.nextSeq(battleId);
      snap.seq = seq;
      this.emitBattleEventFn(battleId, {
        type: 'battle:cancelled',
        battleId,
        seq,
        snapshot: snap,
        reason: snap.cancelReason,
      });
    }
    this.emitListUpdated();
    this.onMutationFn?.();
  }

  finalizeBattle(battleId: string): BattleSnapshot | null {
    const settings = getBattleSettings();
    const tx = db.transaction(() => {
      const row = db.prepare('SELECT * FROM battles WHERE id = ?').get(battleId) as
        | DbBattleRow
        | undefined;
      if (!row) return { finalized: false as const, rewardUserIds: [] as string[] };
      if (row.status === 'FINISHED' || row.status === 'CANCELLED') {
        return { finalized: false as const, rewardUserIds: [] as string[] };
      }

      // Recompute authoritative final scores strictly from settled battle_gifts in chronological order
      const ledgerRows = db
        .prepare(
          `SELECT score_delta_p1, score_delta_p2, points_awarded, receiver_id
           FROM battle_gifts
           WHERE battle_id = ? AND refunded_at IS NULL
           ORDER BY created_at ASC, rowid ASC`
        )
        .all(battleId) as Array<{
        score_delta_p1: number | null;
        score_delta_p2: number | null;
        points_awarded: number;
        receiver_id: string;
      }>;

      let sumP1 = 0;
      let sumP2 = 0;
      for (const r of ledgerRows) {
        const d1 = r.score_delta_p1 ?? (r.receiver_id === row.player1_id ? r.points_awarded : 0);
        const d2 = r.score_delta_p2 ?? (row.player2_id && r.receiver_id === row.player2_id ? r.points_awarded : 0);
        sumP1 = Math.max(0, sumP1 + d1);
        sumP2 = Math.max(0, sumP2 + d2);
      }

      let winnerId: string | null = null;
      let isDraw = 0;
      if (sumP1 > sumP2) {
        winnerId = row.player1_id;
      } else if (row.player2_id && sumP2 > sumP1) {
        winnerId = row.player2_id;
      } else {
        isDraw = 1;
      }

      const finishedAt = new Date().toISOString();
      const updateRes = db
        .prepare(
          `UPDATE battles
           SET status = 'FINISHED',
               player1_score = ?,
               player2_score = ?,
               winner_id = ?,
               is_draw = ?,
               finished_at = ?
           WHERE id = ? AND status IN ('ACTIVE','COUNTDOWN')`
        )
        .run(sumP1, sumP2, winnerId, isDraw, finishedAt, battleId);

      if (updateRes.changes === 0) {
        return { finalized: false as const, rewardUserIds: [] as string[] };
      }

      const rewardUserIds: string[] = [];
      // Optional winner heart bonus (idempotent via battle_rewards UNIQUE(battle_id, user_id, reward_kind))
      if (winnerId && settings.winnerBonusPct > 0) {
        const totalBattleHearts = (
          db
            .prepare(
              'SELECT COALESCE(SUM(heart_cost), 0) as h FROM battle_gifts WHERE battle_id = ? AND refunded_at IS NULL'
            )
            .get(battleId) as { h: number }
        ).h;
        const winnerBonus = Math.min(
          5000,
          Math.floor((totalBattleHearts * settings.winnerBonusPct) / 100)
        );
        if (winnerBonus > 0) {
          const txId = crypto.randomUUID();
          const rewardIns = db
            .prepare(
              `INSERT OR IGNORE INTO battle_rewards (id, battle_id, user_id, reward_kind, hearts_awarded, transaction_id, created_at)
               VALUES (?, ?, ?, 'winner_bonus', ?, ?, ?)`
            )
            .run(crypto.randomUUID(), battleId, winnerId, winnerBonus, txId, finishedAt);
          if (rewardIns.changes > 0) {
            db.prepare('UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ?').run(
              winnerBonus,
              finishedAt,
              winnerId
            );
            db.prepare(
              'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
            ).run(txId, winnerId, winnerBonus, `Live Battle g‘alabasi bonusi (+${settings.winnerBonusPct}%)`, finishedAt);
            rewardUserIds.push(winnerId);
          }
        }
      }

      return { finalized: true as const, rewardUserIds, winnerId };
    });

    const result = tx.immediate();
    if (!result.finalized) {
      return this.buildSnapshot(battleId, '');
    }

    for (const uid of result.rewardUserIds) {
      this.syncUserFn(uid);
    }

    // Flush any remaining gift batch before sending final snapshot
    this.flushGiftBatch(battleId);
    const snap = this.buildSnapshot(battleId, '');
    if (snap) {
      const seq = this.nextSeq(battleId);
      snap.seq = seq;
      this.emitBattleEventFn(battleId, {
        type: 'battle:finished',
        battleId,
        seq,
        snapshot: snap,
      });
    }
    this.emitListUpdated();
    this.onMutationFn?.();
    return snap;
  }

  joinAsViewer(battleId: string, userId: string): { ok: true; snapshot: BattleSnapshot } | { ok: false; error: string } {
    const row = db.prepare('SELECT id FROM battles WHERE id = ?').get(battleId) as
      | { id: string }
      | undefined;
    if (!row) return { ok: false, error: 'Battle topilmadi.' };

    const settings = getBattleSettings();
    const now = Date.now();
    const existing = db
      .prepare('SELECT id FROM battle_viewers WHERE battle_id = ? AND user_id = ?')
      .get(battleId, userId) as { id: string } | undefined;

    if (!existing) {
      const curCount = (
        db.prepare('SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?').get(battleId) as {
          c: number;
        }
      ).c;
      if (curCount >= settings.viewerLimit) {
        return { ok: false, error: 'Ushbu battle tomoshabinlar limiti to‘lgan.' };
      }
      db.prepare(
        'INSERT OR IGNORE INTO battle_viewers (id, battle_id, user_id, joined_at, last_seen_at) VALUES (?, ?, ?, ?, ?)'
      ).run(crypto.randomUUID(), battleId, userId, new Date(now).toISOString(), now);
    } else {
      db.prepare('UPDATE battle_viewers SET last_seen_at = ? WHERE id = ?').run(now, existing.id);
    }

    this.maybeBroadcastViewerCount(battleId);
    const snap = this.buildSnapshot(battleId, userId)!;
    return { ok: true, snapshot: snap };
  }

  leaveViewer(battleId: string, userId: string): void {
    const res = db
      .prepare('DELETE FROM battle_viewers WHERE battle_id = ? AND user_id = ?')
      .run(battleId, userId);
    if (res.changes > 0) {
      this.maybeBroadcastViewerCount(battleId);
    }
  }

  private maybeBroadcastViewerCount(battleId: string): void {
    const now = Date.now();
    const last = this.lastViewerBroadcast.get(battleId) ?? 0;
    if (now - last < VIEWER_BROADCAST_THROTTLE_MS) return;
    this.lastViewerBroadcast.set(battleId, now);

    const viewerCount = (
      db.prepare('SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?').get(battleId) as {
        c: number;
      }
    ).c;
    const seq = this.nextSeq(battleId);
    this.emitBattleEventFn(battleId, {
      type: 'battle:viewers',
      battleId,
      seq,
      viewerCount,
    });
  }

  sendBattleGift(params: {
    battleId: string;
    senderId: string;
    receiverId: string;
    giftId: string;
    idempotencyKey: string;
    clientSource?: 'webapp' | 'bot';
  }):
    | {
        ok: true;
        duplicate: boolean;
        giftEvent: BattleGiftEvent;
        newBalance: number;
        snapshot: BattleSnapshot;
      }
    | { ok: false; error: string; code?: string } {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: 'Live Battle tizimi o‘chirilgan.', code: 'DISABLED' };
    }

    const cleanIdem = params.idempotencyKey.trim().slice(0, 80);
    if (cleanIdem.length < 4) {
      return { ok: false, error: 'Idempotency kaliti yaroqsiz.', code: 'BAD_REQUEST' };
    }
    const clientSource = params.clientSource === 'bot' ? 'bot' : 'webapp';

    // Rate limit per sender using configured sliding minute window
    const nowMs = Date.now();
    const windowArr = (this.giftRateWindows.get(params.senderId) || []).filter(
      (t) => nowMs - t < 60_000
    );
    if (windowArr.length >= settings.giftRatePerMin) {
      return {
        ok: false,
        error: 'Sovg‘a yuborish tezligi oshib ketdi. Biroz kuting.',
        code: 'RATE_LIMIT',
      };
    }

    const tx = db.transaction(() => {
      // 1. Idempotency check BEFORE any checks/mutations (returns exact prior result even if battle progressed)
      const prev = db
        .prepare(
          `SELECT bg.*, u.display_name, u.username, gc.slug as gift_slug, gc.name as gift_name,
                  gc.icon as gift_icon, gc.category as gift_category, gc.effect_type as effect_type,
                  gc.image as gift_image, gc.animation as gift_animation, gc.tier as gift_tier,
                  b.player1_id as b_p1_id, b.player2_id as b_p2_id
           FROM battle_gifts bg
           JOIN users u ON u.id = bg.sender_id
           JOIN gift_catalog gc ON gc.id = bg.gift_id
           JOIN battles b ON b.id = bg.battle_id
           WHERE bg.sender_id = ? AND bg.idempotency_key = ?
           LIMIT 1`
        )
        .get(params.senderId, cleanIdem) as
        | {
            id: string;
            battle_id: string;
            sender_id: string;
            display_name: string;
            username: string;
            receiver_id: string;
            gift_id: string;
            gift_slug: string;
            gift_name: string;
            gift_icon: string | null;
            gift_category: BattleGiftCategory | null;
            effect_type: BattleGiftEffectType | null;
            gift_image: string;
            gift_animation: string;
            gift_tier: BattleGiftTier;
            heart_cost: number;
            points_awarded: number;
            score_delta_p1: number | null;
            score_delta_p2: number | null;
            effect_summary: string | null;
            client_source: 'webapp' | 'bot';
            created_at: string;
            b_p1_id: string;
            b_p2_id: string | null;
          }
        | undefined;

      if (prev) {
        const senderBal = (
          db.prepare('SELECT hearts FROM users WHERE id = ?').get(params.senderId) as {
            hearts: number;
          }
        ).hearts;
        return {
          ok: true as const,
          duplicate: true,
          giftEvent: {
            id: prev.id,
            battleId: prev.battle_id,
            senderId: prev.sender_id,
            senderDisplayName: prev.display_name || prev.username,
            senderUsername: prev.username,
            receiverId: prev.receiver_id,
            giftId: prev.gift_id,
            giftSlug: prev.gift_slug,
            giftName: prev.gift_name,
            giftIcon: prev.gift_icon || '🎁',
            giftCategory: normalizeGiftCategory(prev.gift_category),
            giftImage: prev.gift_image,
            giftAnimation: prev.gift_animation,
            giftTier: prev.gift_tier,
            effectType: normalizeGiftEffectType(prev.effect_type),
            effectSummary: prev.effect_summary ?? null,
            heartCost: prev.heart_cost,
            pointsAwarded: prev.points_awarded,
            scoreDeltaP1:
              prev.score_delta_p1 ?? (prev.receiver_id === prev.b_p1_id ? prev.points_awarded : 0),
            scoreDeltaP2:
              prev.score_delta_p2 ??
              (prev.b_p2_id && prev.receiver_id === prev.b_p2_id ? prev.points_awarded : 0),
            comboCount: 1,
            clientSource: prev.client_source,
            createdAt: prev.created_at,
          },
          newBalance: senderBal,
        };
      }

      // 2. Validate battle state and server-authoritative clock
      const serverNow = Date.now();
      const battle = db.prepare('SELECT * FROM battles WHERE id = ?').get(params.battleId) as
        | DbBattleRow
        | undefined;
      if (!battle) {
        return { ok: false as const, error: 'Battle topilmadi.', code: 'NOT_FOUND' };
      }
      if (!isGiftAllowedAtTime(battle.status, battle.ends_at, serverNow)) {
        return {
          ok: false as const,
          error: 'Battle yakunlangan yoki faol emas — sovg‘a qabul qilinmaydi.',
          code: 'BATTLE_NOT_ACTIVE',
        };
      }

      // 3. Enforce receiver & non-participant rules
      if (params.senderId === params.receiverId) {
        return { ok: false as const, error: 'O‘zingizga sovg‘a yubora olmaysiz.', code: 'SELF_GIFT' };
      }
      if (
        params.senderId === battle.player1_id ||
        (battle.player2_id && params.senderId === battle.player2_id)
      ) {
        return {
          ok: false as const,
          error: 'Battle ishtirokchilari o‘z janglarida sovg‘a yubora olmaydi.',
          code: 'PARTICIPANT_FORBIDDEN',
        };
      }
      const isP1Target = params.receiverId === battle.player1_id;
      const isP2Target = Boolean(battle.player2_id && params.receiverId === battle.player2_id);
      if (!isP1Target && !isP2Target) {
        return {
          ok: false as const,
          error: 'Sovg‘a faqat battle ishtirokchilaridan biriga yuboriladi.',
          code: 'INVALID_RECEIVER',
        };
      }

      // 4. Authoritative gift price & effect type from catalog
      const gift = db
        .prepare(
          'SELECT * FROM gift_catalog WHERE (id = ? OR slug = ?) AND is_active = 1 AND is_deleted = 0 LIMIT 1'
        )
        .get(params.giftId, params.giftId) as DbGiftRow | undefined;
      if (!gift) {
        return { ok: false as const, error: 'Sovg‘a katalogda topilmadi yoki faol emas.', code: 'GIFT_NOT_FOUND' };
      }

      const heartCost = gift.heart_price;
      const effectType = normalizeGiftEffectType(gift.effect_type);
      const giftCategory = normalizeGiftCategory(gift.category);
      const giftIcon = gift.icon || '🎁';
      const nowIso = new Date(serverNow).toISOString();

      // 5. Check active multiplier promos safely
      let promoMultiplier = 1;
      const promo = db
        .prepare(
          `SELECT * FROM battle_promos
           WHERE is_active = 1
             AND promo_type = 'multiplier'
             AND min_gift_hearts <= ?
             AND (starts_at IS NULL OR starts_at <= ?)
             AND (ends_at IS NULL OR ends_at >= ?)
             AND (max_uses_total IS NULL OR used_count < max_uses_total)
           ORDER BY multiplier DESC LIMIT 1`
        )
        .get(heartCost, nowIso, nowIso) as DbPromoRow | undefined;
      if (promo) {
        const userUses = (
          db
            .prepare(
              'SELECT COUNT(*) as c FROM battle_promo_redemptions WHERE promo_id = ? AND user_id = ?'
            )
            .get(promo.id, params.senderId) as { c: number }
        ).c;
        if (userUses < promo.max_uses_per_user) {
          promoMultiplier = Math.max(1, promo.multiplier);
          db.prepare('UPDATE battle_promos SET used_count = used_count + 1 WHERE id = ?').run(promo.id);
          db.prepare(
            'INSERT INTO battle_promo_redemptions (id, promo_id, user_id, battle_id, created_at) VALUES (?, ?, ?, ?, ?)'
          ).run(crypto.randomUUID(), promo.id, params.senderId, battle.id, nowIso);
        }
      }

      // 6. Atomic balance check & debit (prevents negative balances across WebApp + Bot concurrency)
      const debitRes = db
        .prepare(
          'UPDATE users SET hearts = hearts - ?, updated_at = ? WHERE id = ? AND is_banned = 0 AND hearts >= ?'
        )
        .run(heartCost, nowIso, params.senderId, heartCost);

      if (debitRes.changes === 0) {
        const senderRow = getUserById(params.senderId);
        if (!senderRow || senderRow.is_banned) {
          return { ok: false as const, error: 'Hisob topilmadi yoki bloklangan.', code: 'FORBIDDEN' };
        }
        return {
          ok: false as const,
          error: `Balansingiz yetarli emas (${heartCost} 🚬 kerak, sizda ${senderRow.hearts} 🚬).`,
          code: 'INSUFFICIENT_HEARTS',
        };
      }

      const newBalance = (
        db.prepare('SELECT hearts FROM users WHERE id = ?').get(params.senderId) as { hearts: number }
      ).hearts;
      const senderUser = getUserById(params.senderId)!;

      // 7. Compute authoritative score deltas and buff/debuff state changes
      const targetDoubleUntil = isP1Target ? battle.p1_double_until ?? 0 : battle.p2_double_until ?? 0;
      const targetFreezeUntil = isP1Target ? battle.p1_freeze_until ?? 0 : battle.p2_freeze_until ?? 0;
      const targetShields = isP1Target ? battle.p1_shields ?? 0 : battle.p2_shields ?? 0;

      const oppFreezeUntil = isP1Target ? battle.p2_freeze_until ?? 0 : battle.p1_freeze_until ?? 0;
      const oppShields = isP1Target ? battle.p2_shields ?? 0 : battle.p1_shields ?? 0;
      const oppScore = isP1Target ? battle.player2_score : battle.player1_score;

      const targetDoubleCol = isP1Target ? 'p1_double_until' : 'p2_double_until';
      const targetShieldCol = isP1Target ? 'p1_shields' : 'p2_shields';
      const oppFreezeCol = isP1Target ? 'p2_freeze_until' : 'p1_freeze_until';
      const oppShieldCol = isP1Target ? 'p2_shields' : 'p1_shields';

      const isDoubleActive = targetDoubleUntil > serverNow;
      const isFreezeActive = targetFreezeUntil > serverNow;

      let pointsAwarded = 0;
      let scoreDeltaP1 = 0;
      let scoreDeltaP2 = 0;
      let effectSummary: string | null = null;

      if (effectType === 'double_points_30s') {
        const durSec = gift.effect_duration_sec > 0 ? gift.effect_duration_sec : 30;
        const nextDoubleUntil = Math.max(targetDoubleUntil, serverNow) + durSec * 1000;
        db.prepare(`UPDATE battles SET ${targetDoubleCol} = ? WHERE id = ?`).run(
          nextDoubleUntil,
          battle.id
        );
        effectSummary = `⚡ ${durSec}s 2× ball faol`;
      } else if (effectType === 'shield_block') {
        const nextShields = Math.min(5, targetShields + 1);
        db.prepare(`UPDATE battles SET ${targetShieldCol} = ? WHERE id = ?`).run(
          nextShields,
          battle.id
        );
        effectSummary = `🛡 Himoya (${nextShields}×)`;
      } else if (effectType === 'freeze_half_10s') {
        if (oppShields > 0) {
          db.prepare(`UPDATE battles SET ${oppShieldCol} = MAX(0, ${oppShieldCol} - 1) WHERE id = ?`).run(
            battle.id
          );
          effectSummary = '🛡 Raqib qalqoni Muzni to‘sdi!';
        } else {
          const durSec = gift.effect_duration_sec > 0 ? gift.effect_duration_sec : 10;
          const nextFreezeUntil = Math.max(oppFreezeUntil, serverNow) + durSec * 1000;
          db.prepare(`UPDATE battles SET ${oppFreezeCol} = ? WHERE id = ?`).run(
            nextFreezeUntil,
            battle.id
          );
          effectSummary = `🧊 Raqib ${durSec}s ½ ball`;
        }
      } else if (effectType === 'bomb_minus_5pct') {
        if (oppShields > 0) {
          db.prepare(`UPDATE battles SET ${oppShieldCol} = MAX(0, ${oppShieldCol} - 1) WHERE id = ?`).run(
            battle.id
          );
          effectSummary = '🛡 Raqib qalqoni Bombani to‘sdi!';
        } else {
          const dmg = computeBombDamage(oppScore);
          if (isP1Target) {
            scoreDeltaP2 = -dmg;
          } else {
            scoreDeltaP1 = -dmg;
          }
          effectSummary = dmg > 0 ? `💣 Raqibdan -${dmg} ball (-5%)` : '💣 -5% (raqib bali 0)';
        }
      } else if (effectType === 'mystery_box') {
        const outcome = rollMysteryBoxOutcome(crypto.randomInt(0, 100));
        const afterPromo =
          promoMultiplier > 1
            ? Math.max(outcome.points, Math.round(outcome.points * promoMultiplier))
            : outcome.points;
        pointsAwarded = computeModifiedPoints(afterPromo, isDoubleActive, isFreezeActive);
        if (isP1Target) scoreDeltaP1 = pointsAwarded;
        else scoreDeltaP2 = pointsAwarded;
        if (outcome.doubleDurationSec > 0) {
          const nextDoubleUntil =
            Math.max(targetDoubleUntil, serverNow) + outcome.doubleDurationSec * 1000;
          db.prepare(`UPDATE battles SET ${targetDoubleCol} = ? WHERE id = ?`).run(
            nextDoubleUntil,
            battle.id
          );
        }
        const modTag =
          isDoubleActive && !isFreezeActive
            ? ' (2×)'
            : !isDoubleActive && isFreezeActive
              ? ' (½)'
              : '';
        effectSummary = `🎁 ${outcome.label}${modTag}`;
      } else {
        const basePts = gift.base_points > 0 ? gift.base_points : heartCost;
        const afterPromo =
          promoMultiplier > 1 ? Math.max(basePts, Math.round(basePts * promoMultiplier)) : basePts;
        pointsAwarded = computeModifiedPoints(afterPromo, isDoubleActive, isFreezeActive);
        if (isP1Target) scoreDeltaP1 = pointsAwarded;
        else scoreDeltaP2 = pointsAwarded;
        if (isDoubleActive && !isFreezeActive) effectSummary = '⚡ 2× ball';
        else if (!isDoubleActive && isFreezeActive) effectSummary = '🧊 ½ ball';
      }

      // 8. Anomaly detection: rapid burst or paired reciprocal accounts
      let isSuspicious = 0;
      let suspiciousReason: string | null = null;
      const tenSecAgoIso = new Date(serverNow - 10_000).toISOString();
      const burstCount = (
        db
          .prepare(
            'SELECT COUNT(*) as c FROM battle_gifts WHERE sender_id = ? AND created_at >= ?'
          )
          .get(params.senderId, tenSecAgoIso) as { c: number }
      ).c;

      if (burstCount >= 8) {
        isSuspicious = 1;
        suspiciousReason = '10 soniya ichida g‘ayritabiiy tezlikda sovg‘alar yuborildi';
      } else {
        const dayAgoIso = new Date(serverNow - 24 * 60 * 60 * 1000).toISOString();
        const reciprocal = db
          .prepare(
            'SELECT COUNT(*) as c FROM battle_gifts WHERE sender_id = ? AND receiver_id = ? AND created_at >= ?'
          )
          .get(params.receiverId, params.senderId, dayAgoIso) as { c: number };
        if (reciprocal.c >= 5) {
          isSuspicious = 1;
          suspiciousReason = 'Juft akkauntlar o‘rtasida o‘zaro sovg‘a almashinuvi aniqlandi';
        }
      }

      const txId = crypto.randomUUID();
      const giftRowId = crypto.randomUUID();
      const receiverRow = getUserById(params.receiverId);
      const receiverName = receiverRow?.username || params.receiverId;

      db.prepare(
        'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
      ).run(
        txId,
        params.senderId,
        -heartCost,
        `Live Battle sovg‘asi: ${giftIcon} ${gift.name} → @${receiverName}`,
        nowIso
      );

      db.prepare(
        `INSERT INTO battle_gifts (
           id, battle_id, sender_id, receiver_id, gift_id, heart_cost, points_awarded,
           score_delta_p1, score_delta_p2, effect_summary,
           client_source, is_suspicious, suspicious_reason, created_at, transaction_id, idempotency_key
         ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        giftRowId,
        battle.id,
        params.senderId,
        params.receiverId,
        gift.id,
        heartCost,
        pointsAwarded,
        scoreDeltaP1,
        scoreDeltaP2,
        effectSummary,
        clientSource,
        isSuspicious,
        suspiciousReason,
        nowIso,
        txId,
        cleanIdem
      );

      if (isSuspicious && suspiciousReason) {
        db.prepare(
          `INSERT INTO battle_suspicious_flags (id, battle_id, sender_id, receiver_id, reason, severity, details, created_at)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        ).run(
          crypto.randomUUID(),
          battle.id,
          params.senderId,
          params.receiverId,
          suspiciousReason,
          burstCount >= 12 ? 'high' : 'medium',
          `Sovg‘a: ${giftIcon} ${gift.name} (${heartCost} 🚬) · Manba: ${clientSource}`,
          nowIso
        );
      }

      if (scoreDeltaP1 !== 0) {
        db.prepare(
          'UPDATE battles SET player1_score = MAX(0, player1_score + ?) WHERE id = ?'
        ).run(scoreDeltaP1, battle.id);
      }
      if (scoreDeltaP2 !== 0) {
        db.prepare(
          'UPDATE battles SET player2_score = MAX(0, player2_score + ?) WHERE id = ?'
        ).run(scoreDeltaP2, battle.id);
      }

      const giftEvent: BattleGiftEvent = {
        id: giftRowId,
        battleId: battle.id,
        senderId: params.senderId,
        senderDisplayName: senderUser.display_name || senderUser.username,
        senderUsername: senderUser.username,
        receiverId: params.receiverId,
        giftId: gift.id,
        giftSlug: gift.slug,
        giftName: gift.name,
        giftIcon,
        giftCategory,
        giftImage: gift.image,
        giftAnimation: gift.animation,
        giftTier: gift.tier,
        effectType,
        effectSummary,
        heartCost,
        pointsAwarded,
        scoreDeltaP1,
        scoreDeltaP2,
        comboCount: 1,
        clientSource,
        createdAt: nowIso,
      };

      return { ok: true as const, duplicate: false, giftEvent, newBalance };
    });

    const res = tx.immediate();
    if (!res.ok) return res;

    if (!res.duplicate) {
      windowArr.push(nowMs);
      this.giftRateWindows.set(params.senderId, windowArr);

      // Update combo counter for smooth visual combo streaks
      const comboKey = `${params.battleId}:${params.senderId}:${params.receiverId}:${res.giftEvent.giftId}`;
      const prevCombo = this.comboTracker.get(comboKey);
      const comboCount =
        prevCombo && nowMs - prevCombo.lastAt <= 4500 ? Math.min(99, prevCombo.count + 1) : 1;
      this.comboTracker.set(comboKey, { count: comboCount, lastAt: nowMs });
      res.giftEvent.comboCount = comboCount;

      this.syncUserFn(params.senderId);
      this.enqueueGiftBroadcast(params.battleId, res.giftEvent);
      this.onMutationFn?.();
    }

    const snapshot = this.buildSnapshot(params.battleId, params.senderId)!;
    return {
      ok: true,
      duplicate: res.duplicate,
      giftEvent: res.giftEvent,
      newBalance: res.newBalance,
      snapshot,
    };
  }

  private enqueueGiftBroadcast(battleId: string, giftEvent: BattleGiftEvent): void {
    let bucket = this.giftBatchQueues.get(battleId);
    if (!bucket) {
      bucket = { gifts: [], timer: null };
      this.giftBatchQueues.set(battleId, bucket);
    }
    bucket.gifts.push(giftEvent);
    if (!bucket.timer) {
      bucket.timer = setTimeout(() => this.flushGiftBatch(battleId), GIFT_BATCH_INTERVAL_MS);
    }
  }

  private flushGiftBatch(battleId: string): void {
    const bucket = this.giftBatchQueues.get(battleId);
    if (!bucket) return;
    if (bucket.timer) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }
    if (bucket.gifts.length === 0) return;

    const gifts = bucket.gifts.splice(0, bucket.gifts.length);
    const snap = this.buildSnapshot(battleId, '');
    if (!snap) return;
    const seq = this.nextSeq(battleId);
    snap.seq = seq;
    this.emitBattleEventFn(battleId, {
      type: 'battle:gifts-batch',
      battleId,
      seq,
      gifts,
      snapshot: snap,
    });
    const nowMs = Date.now();
    if (nowMs - this.lastListUpdateBroadcast >= 4000) {
      this.lastListUpdateBroadcast = nowMs;
      this.emitListUpdated();
    }
  }

  getLeaderboard(period: BattleLeaderboardPeriod, viewerId?: string): BattleLeaderboardResponse {
    const startIso = getTashkentPeriodStartIso(period);
    const dateClause = startIso ? 'AND b.finished_at >= ?' : '';
    const dateParams = startIso ? [startIso] : [];

    const rows = db
      .prepare(
        `SELECT u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating,
                COUNT(*) as battles_played,
                SUM(CASE WHEN b.winner_id = u.id THEN 1 ELSE 0 END) as wins,
                SUM(CASE WHEN b.is_draw = 1 THEN 1 ELSE 0 END) as draws,
                SUM(CASE WHEN b.winner_id IS NOT NULL AND b.winner_id != u.id AND b.is_draw = 0 THEN 1 ELSE 0 END) as losses,
                SUM(CASE WHEN b.player1_id = u.id THEN b.player1_score ELSE b.player2_score END) as total_score
         FROM battles b
         JOIN users u ON (u.id = b.player1_id OR u.id = b.player2_id)
         WHERE b.status = 'FINISHED' AND u.is_banned = 0 ${dateClause}
         GROUP BY u.id
         ORDER BY wins DESC, total_score DESC, u.rating DESC
         LIMIT 50`
      )
      .all(...dateParams) as Array<{
      id: string;
      display_name: string;
      username: string;
      avatar_id: AvatarId;
      avatar_url: string | null;
      rating: number;
      battles_played: number;
      wins: number;
      draws: number;
      losses: number;
      total_score: number;
    }>;

    const entries: BattleLeaderboardEntry[] = rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: r.avatar_id || 'gentleman',
      avatarUrl: r.avatar_url ?? null,
      rankTitle: calculateRankProgress(r.rating).currentRank.title,
      battlesPlayed: r.battles_played,
      wins: r.wins,
      draws: r.draws,
      losses: r.losses,
      totalScore: r.total_score,
      totalGiftsReceived: r.total_score,
    }));

    const giftDateClause = startIso ? 'AND bg.created_at >= ?' : '';
    const supporterRows = db
      .prepare(
        `SELECT u.id, u.display_name, u.username,
                COALESCE(SUM(bg.heart_cost), 0) as total_sent,
                COUNT(*) as gifts_count
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.refunded_at IS NULL AND u.is_banned = 0 ${giftDateClause}
         GROUP BY u.id
         ORDER BY total_sent DESC, gifts_count DESC
         LIMIT 10`
      )
      .all(...dateParams) as Array<{
      id: string;
      display_name: string;
      username: string;
      total_sent: number;
      gifts_count: number;
    }>;

    const me = viewerId ? entries.find((e) => e.userId === viewerId) ?? null : null;
    return {
      period,
      entries,
      me,
      topSupporters: supporterRows.map((s, idx) => ({
        rank: idx + 1,
        userId: s.id,
        displayName: s.display_name || s.username,
        username: s.username,
        totalHeartsSent: s.total_sent,
        giftsCount: s.gifts_count,
      })),
    };
  }

  getUserBattleStats(userId: string): BattleUserStats {
    const agg = db
      .prepare(
        `SELECT
           COUNT(*) as battles_played,
           SUM(CASE WHEN winner_id = ? THEN 1 ELSE 0 END) as wins,
           SUM(CASE WHEN is_draw = 1 THEN 1 ELSE 0 END) as draws,
           SUM(CASE WHEN winner_id IS NOT NULL AND winner_id != ? AND is_draw = 0 THEN 1 ELSE 0 END) as losses,
           COALESCE(SUM(CASE WHEN player1_id = ? THEN player1_score ELSE player2_score END), 0) as total_score
         FROM battles
         WHERE status = 'FINISHED' AND (player1_id = ? OR player2_id = ?)`
      )
      .get(userId, userId, userId, userId, userId) as {
      battles_played: number;
      wins: number | null;
      draws: number | null;
      losses: number | null;
      total_score: number;
    };

    const sentTotal = (
      db
        .prepare(
          'SELECT COALESCE(SUM(heart_cost), 0) as s FROM battle_gifts WHERE sender_id = ? AND refunded_at IS NULL'
        )
        .get(userId) as { s: number }
    ).s;

    const recvTotal = (
      db
        .prepare(
          'SELECT COALESCE(SUM(heart_cost), 0) as s FROM battle_gifts WHERE receiver_id = ? AND refunded_at IS NULL'
        )
        .get(userId) as { s: number }
    ).s;

    const recentRows = db
      .prepare(
        `SELECT b.*, u1.display_name as p1_name, u1.username as p1_user,
                u2.display_name as p2_name, u2.username as p2_user
         FROM battles b
         JOIN users u1 ON u1.id = b.player1_id
         LEFT JOIN users u2 ON u2.id = b.player2_id
         WHERE (b.player1_id = ? OR b.player2_id = ?) AND b.status IN ('FINISHED','CANCELLED')
         ORDER BY COALESCE(b.finished_at, b.created_at) DESC
         LIMIT 10`
      )
      .all(userId, userId) as Array<
      DbBattleRow & {
        p1_name: string;
        p1_user: string;
        p2_name: string | null;
        p2_user: string | null;
      }
    >;

    const collectionRows = db
      .prepare(
        `SELECT
           bg.gift_id,
           gc.slug,
           gc.name,
           gc.icon,
           gc.image,
           gc.category,
           gc.tier,
           gc.heart_price,
           gc.effect_type,
           COUNT(*) as count,
           COALESCE(SUM(bg.heart_cost), 0) as total_spent
         FROM battle_gifts bg
         JOIN gift_catalog gc ON gc.id = bg.gift_id
         WHERE bg.receiver_id = ? AND bg.refunded_at IS NULL
         GROUP BY bg.gift_id
         ORDER BY gc.heart_price DESC, count DESC, gc.name ASC`
      )
      .all(userId) as Array<{
      gift_id: string;
      slug: string;
      name: string;
      icon: string | null;
      image: string;
      category: BattleGiftCategory | null;
      tier: BattleGiftTier;
      heart_price: number;
      effect_type: BattleGiftEffectType | null;
      count: number;
      total_spent: number;
    }>;

    const giftCollection: BattleGiftCollectionItem[] = collectionRows.map((c) => ({
      giftId: c.gift_id,
      slug: c.slug,
      name: c.name,
      icon: c.icon || '🎁',
      image: c.image || '',
      category: normalizeGiftCategory(c.category),
      tier: c.tier,
      heartPrice: c.heart_price,
      effectType: normalizeGiftEffectType(c.effect_type),
      count: c.count,
      totalSpent: c.total_spent,
    }));

    const battlesPlayed = agg.battles_played || 0;
    const wins = agg.wins || 0;
    const draws = agg.draws || 0;
    const losses = agg.losses || 0;

    return {
      battlesPlayed,
      wins,
      draws,
      losses,
      winRate: battlesPlayed > 0 ? Math.round((wins / battlesPlayed) * 100) : 0,
      totalScoreEarned: agg.total_score || 0,
      totalGiftsSentHearts: sentTotal,
      totalGiftsReceivedHearts: recvTotal,
      giftCollection,
      recentBattles: recentRows.map((b) => {
        const amP1 = b.player1_id === userId;
        const myScore = amP1 ? b.player1_score : b.player2_score;
        const oppScore = amP1 ? b.player2_score : b.player1_score;
        const oppName = amP1 ? b.p2_name || b.p2_user || 'Raqib' : b.p1_name || b.p1_user;
        const oppUser = amP1 ? b.p2_user || '—' : b.p1_user;
        const outcome: 'win' | 'loss' | 'draw' | 'cancelled' =
          b.status === 'CANCELLED'
            ? 'cancelled'
            : b.is_draw
              ? 'draw'
              : b.winner_id === userId
                ? 'win'
                : 'loss';
        return {
          id: b.id,
          opponentName: oppName,
          opponentUsername: oppUser,
          myScore,
          opponentScore: oppScore,
          outcome,
          finishedAt: b.finished_at || b.created_at,
        };
      }),
    };
  }

  getAdminOverview(): BattleAdminOverview {
    const todayStart = getTashkentPeriodStartIso('daily')!;
    const activeBattles = (
      db
        .prepare("SELECT COUNT(*) as c FROM battles WHERE status IN ('READY','COUNTDOWN','ACTIVE')")
        .get() as { c: number }
    ).c;
    const waitingBattles = (
      db.prepare("SELECT COUNT(*) as c FROM battles WHERE status = 'WAITING'").get() as { c: number }
    ).c;
    const finishedToday = (
      db
        .prepare("SELECT COUNT(*) as c FROM battles WHERE status = 'FINISHED' AND finished_at >= ?")
        .get(todayStart) as { c: number }
    ).c;
    const totalBattles = (db.prepare('SELECT COUNT(*) as c FROM battles').get() as { c: number }).c;
    const giftStats = db
      .prepare(
        'SELECT COALESCE(SUM(heart_cost), 0) as vol, COUNT(*) as cnt FROM battle_gifts WHERE refunded_at IS NULL'
      )
      .get() as { vol: number; cnt: number };
    const suspiciousFlagsCount = (
      db.prepare('SELECT COUNT(*) as c FROM battle_suspicious_flags').get() as { c: number }
    ).c;
    const onlineSpectatorsCount = (
      db.prepare('SELECT COUNT(*) as c FROM battle_viewers').get() as { c: number }
    ).c;

    const recentBattleRows = db
      .prepare('SELECT * FROM battles ORDER BY created_at DESC LIMIT 30')
      .all() as DbBattleRow[];

    const flagRows = db
      .prepare(
        `SELECT f.*, u1.username as sender_username, u2.username as receiver_username
         FROM battle_suspicious_flags f
         JOIN users u1 ON u1.id = f.sender_id
         JOIN users u2 ON u2.id = f.receiver_id
         ORDER BY f.created_at DESC
         LIMIT 30`
      )
      .all() as Array<{
      id: string;
      battle_id: string;
      sender_id: string;
      sender_username: string;
      receiver_id: string;
      receiver_username: string;
      reason: string;
      severity: 'low' | 'medium' | 'high';
      details: string;
      created_at: string;
    }>;

    const suspiciousFlags: BattleSuspiciousFlag[] = flagRows.map((f) => ({
      id: f.id,
      battleId: f.battle_id,
      senderId: f.sender_id,
      senderUsername: f.sender_username,
      receiverId: f.receiver_id,
      receiverUsername: f.receiver_username,
      reason: f.reason,
      severity: f.severity,
      details: f.details,
      createdAt: f.created_at,
    }));

    return {
      settings: getBattleSettings(),
      gifts: listGiftCatalog(true, false),
      promos: listBattlePromos(false),
      kpis: {
        activeBattles,
        waitingBattles,
        finishedToday,
        totalBattles,
        totalGiftVolumeHearts: giftStats.vol,
        totalGiftCount: giftStats.cnt,
        suspiciousFlagsCount,
        onlineSpectatorsCount,
      },
      recentBattles: recentBattleRows
        .map((r) => this.mapBattleSummary(r))
        .filter((b): b is BattleSummary => b !== null),
      suspiciousFlags,
    };
  }
}

void AVATARS_DIR;
