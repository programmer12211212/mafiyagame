// server.ts
import "dotenv/config";
import express from "express";
import fs7 from "node:fs";
import http from "node:http";
import path7 from "node:path";
import zlib from "node:zlib";
import { WebSocketServer } from "ws";

// server/auth.ts
import crypto4 from "node:crypto";
import fs3 from "node:fs";
import path3 from "node:path";

// server/db.ts
import Database from "better-sqlite3";
import crypto2 from "node:crypto";
import fs from "node:fs";
import path from "node:path";

// src/game/economy.ts
var DEFAULT_HEART_ECONOMY_SETTINGS = {
  entryFeeHearts: 55,
  winnerTotalPayoutHearts: 60,
  loserPayoutHearts: 0,
  winExpReward: 5,
  drawRule: "full_refund",
  drawCustomHearts: 55,
  refundOnRoomCancel: true,
  useFreeGamesForEntry: false
};
var DEFAULT_VIP_FEATURE_FLAGS = {
  vipBadge: true,
  avatarFrames: true,
  animatedFrames: true,
  nickColors: true,
  animatedNickEffects: true,
  profileBackgrounds: true,
  profileAnimations: true,
  vipTitles: true,
  vipGifts: true,
  profileDecorations: true
};
var DEFAULT_LEVEL_CONFIGS = [
  { id: "lvl-1", level: 1, minExp: 0, title: "Yangi o\u2018yinchi", badgeIcon: "\u{1F6E1}\uFE0F", rewardCosmeticId: null, sortOrder: 1 },
  { id: "lvl-2", level: 2, minExp: 15, title: "Havaskor", badgeIcon: "\u2694\uFE0F", rewardCosmeticId: "cos-frame-neon-ice", sortOrder: 2 },
  { id: "lvl-3", level: 3, minExp: 35, title: "Tajribali", badgeIcon: "\u{1F3AF}", rewardCosmeticId: "cos-nick-cyan-glow", sortOrder: 3 },
  { id: "lvl-5", level: 5, minExp: 75, title: "Professional", badgeIcon: "\u{1F48E}", rewardCosmeticId: "cos-bg-cyber-noir", sortOrder: 4 },
  { id: "lvl-10", level: 10, minExp: 180, title: "Usta", badgeIcon: "\u{1F525}", rewardCosmeticId: "cos-title-master", sortOrder: 5 },
  { id: "lvl-20", level: 20, minExp: 400, title: "Afsona", badgeIcon: "\u{1F451}", rewardCosmeticId: "cos-frame-royal-plasma", sortOrder: 6 },
  { id: "lvl-50", level: 50, minExp: 1200, title: "Mafia Qiroli", badgeIcon: "\u{1F981}", rewardCosmeticId: "cos-title-mafia-king", sortOrder: 7 }
];
var ALLOWED_FRAME_CLASSES = /* @__PURE__ */ new Set([
  "frame-default",
  "frame-neon-ice",
  "frame-royal-plasma",
  "frame-vip-gold-pulse",
  "frame-vip-cyber-aura",
  "frame-vip-crown-orbit"
]);
var ALLOWED_BG_CLASSES = /* @__PURE__ */ new Set([
  "bg-profile-obsidian",
  "bg-profile-cyber-noir",
  "bg-profile-emerald-velvet",
  "bg-profile-vip-nebula",
  "bg-profile-vip-royal-gold",
  "bg-profile-vip-plasma-grid"
]);
var ALLOWED_NICK_CLASSES = /* @__PURE__ */ new Set([
  "nick-standard",
  "nick-cyan-glow",
  "nick-violet-flare",
  "nick-vip-gold-shimmer",
  "nick-vip-neon-wave",
  "nick-vip-obsidian-flame"
]);
var ALLOWED_ANIM_CLASSES = /* @__PURE__ */ new Set([
  "anim-none",
  "anim-soft-aura",
  "anim-vip-aurora",
  "anim-vip-particles",
  "anim-vip-lightning"
]);
function formatInsufficientEntryError(entryFeeHearts) {
  const safeFee = Math.max(0, Math.trunc(entryFeeHearts));
  return `Mafia o\u2018yinida qatnashish uchun ${safeFee} ta yurakcha kerak`;
}
function resolveLevelFromExp(rawExp, levels = DEFAULT_LEVEL_CONFIGS) {
  const exp = Math.max(0, Math.trunc(Number.isFinite(rawExp) ? rawExp : 0));
  const sorted = [...levels.length > 0 ? levels : DEFAULT_LEVEL_CONFIGS].sort(
    (a, b) => a.minExp - b.minExp || a.level - b.level
  );
  let current = sorted[0];
  let next = null;
  for (let i = 0; i < sorted.length; i++) {
    if (exp >= sorted[i].minExp) {
      current = sorted[i];
      next = sorted[i + 1] ?? null;
    } else {
      if (!next) next = sorted[i];
      break;
    }
  }
  const expIntoLevel = Math.max(0, exp - current.minExp);
  const expNeededForNext = next ? Math.max(1, next.minExp - current.minExp) : 0;
  const progressPercent = next ? Math.max(0, Math.min(100, Math.round(expIntoLevel / expNeededForNext * 100))) : 100;
  return {
    exp,
    level: current.level,
    title: current.title,
    badgeIcon: current.badgeIcon || "\u{1F6E1}\uFE0F",
    currentLevelMinExp: current.minExp,
    nextLevel: next ? next.level : null,
    nextLevelTitle: next ? next.title : null,
    nextLevelMinExp: next ? next.minExp : null,
    expIntoLevel,
    expNeededForNext,
    progressPercent
  };
}
function isVipActive(vipExpiresAt, nowMs = Date.now()) {
  if (!vipExpiresAt) return false;
  const ms = typeof vipExpiresAt === "number" ? vipExpiresAt : Date.parse(vipExpiresAt);
  return Number.isFinite(ms) && ms > nowMs;
}
function computeStackedVipExpiry(currentExpiresAt, durationDays, nowMs = Date.now()) {
  const safeDays = Math.max(1, Math.min(3650, Math.trunc(durationDays)));
  const currentMs = currentExpiresAt ? Date.parse(currentExpiresAt) : 0;
  const baseMs = Number.isFinite(currentMs) && currentMs > nowMs ? currentMs : nowMs;
  return new Date(baseMs + safeDays * 864e5).toISOString();
}
function formatVipRemaining(vipExpiresAt, nowMs = Date.now()) {
  if (!vipExpiresAt) return null;
  const expMs = Date.parse(vipExpiresAt);
  if (!Number.isFinite(expMs) || expMs <= nowMs) return null;
  const diffSec = Math.floor((expMs - nowMs) / 1e3);
  const days = Math.floor(diffSec / 86400);
  const hours = Math.floor(diffSec % 86400 / 3600);
  const minutes = Math.floor(diffSec % 3600 / 60);
  if (days > 0) return `${days} kun ${hours} soat`;
  if (hours > 0) return `${hours} soat ${minutes} daqiqa`;
  return `${Math.max(1, minutes)} daqiqa`;
}

// server/usernameRules.ts
import crypto from "node:crypto";
var USERNAME_MIN_LEN = 3;
var USERNAME_MAX_LEN = 20;
var USERNAME_REGEX = /^[a-zA-Z0-9_]+$/;
var AUTO_USERNAME_REGEX = /^user_\d{6,10}$/i;
function isAutoGameUsername(username) {
  return AUTO_USERNAME_REGEX.test(username.trim());
}
function validateCustomUsername(raw) {
  if (typeof raw !== "string") {
    return { ok: false, error: "Username matn ko\u2018rinishida bo\u2018lishi kerak." };
  }
  const trimmed = raw.trim().replace(/^@+/, "");
  if (trimmed.length < USERNAME_MIN_LEN || trimmed.length > USERNAME_MAX_LEN) {
    return {
      ok: false,
      error: `Username ${USERNAME_MIN_LEN}\u2013${USERNAME_MAX_LEN} ta belgidan iborat bo\u2018lishi kerak.`
    };
  }
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: "Faqat lotin harflari (a\u2013z), raqamlar (0\u20139) va pastki chiziq (_) ruxsat etiladi."
    };
  }
  return { ok: true, username: trimmed };
}
function generateRandomGameUsername(exists) {
  for (let i = 0; i < 64; i++) {
    const candidate = `user_${crypto.randomInt(1e5, 1e6)}`;
    if (!exists(candidate)) return candidate;
  }
  for (let digits = 7; digits <= 9; digits++) {
    const min = 10 ** (digits - 1);
    const max = 10 ** digits;
    for (let i = 0; i < 64; i++) {
      const candidate = `user_${crypto.randomInt(min, max)}`;
      if (!exists(candidate)) return candidate;
    }
  }
  return `user_${crypto.randomInt(1e9, 9999999999)}`;
}
function parseNumericIdList(raw) {
  if (!raw || typeof raw !== "string") return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (/^\d{4,20}$/.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}
function canActorViewTelegramPii(actor) {
  if (actor.role !== "admin") return false;
  const superRaw = process.env.SUPER_ADMIN_TELEGRAM_IDS?.trim();
  const superIds = parseNumericIdList(superRaw);
  if (superIds.length === 0) {
    return false;
  }
  const actorTg = typeof actor.telegramId === "string" ? actor.telegramId.trim() : "";
  return Boolean(actorTg && superIds.includes(actorTg));
}

// server/db.ts
var DATA_DIR = path.resolve(process.cwd(), "data");
var AVATARS_DIR = path.join(DATA_DIR, "avatars");
var GIFT_ASSETS_DIR = path.join(DATA_DIR, "gift-assets");
var COSMETIC_ASSETS_DIR = path.join(DATA_DIR, "cosmetic-assets");
if (!fs.existsSync(DATA_DIR)) {
  fs.mkdirSync(DATA_DIR, { recursive: true });
}
if (!fs.existsSync(AVATARS_DIR)) {
  fs.mkdirSync(AVATARS_DIR, { recursive: true });
}
if (!fs.existsSync(GIFT_ASSETS_DIR)) {
  fs.mkdirSync(GIFT_ASSETS_DIR, { recursive: true });
}
if (!fs.existsSync(COSMETIC_ASSETS_DIR)) {
  fs.mkdirSync(COSMETIC_ASSETS_DIR, { recursive: true });
}
var DB_PATH = process.env.MAFIA_DB_PATH ? path.resolve(process.env.MAFIA_DB_PATH) : path.join(DATA_DIR, "mafia.db");
var dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}
var db = new Database(DB_PATH);
db.pragma("busy_timeout = 5000");
db.pragma("journal_mode = WAL");
db.pragma("synchronous = FULL");
db.pragma("wal_autocheckpoint = 100");
db.pragma("foreign_keys = ON");
var hasPostgresEnv = Boolean(
  (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || process.env.POSTGRES_URL || "").trim()
);
if (process.env.K_SERVICE && !process.env.MAFIA_DB_PATH && !hasPostgresEnv) {
  console.warn(
    `[DB WARNING] Running on Cloud Run (K_SERVICE=${process.env.K_SERVICE}) with container-local SQLite (${DB_PATH}) and no DATABASE_URL configured. Local disk is ephemeral and will reset on Publish/redeploy. Set Neon PostgreSQL DATABASE_URL in Cloud Run / AI Studio Secrets for persistent storage.`
  );
}
function checkpointDb(mode = "PASSIVE") {
  try {
    if (db.open) {
      db.pragma(`wal_checkpoint(${mode})`);
    }
  } catch (err) {
    console.warn("[DB WARNING] WAL checkpoint failed:", err);
  }
}
function checkpointAndCloseDb() {
  try {
    if (db.open) {
      db.pragma("wal_checkpoint(TRUNCATE)");
      db.close();
    }
  } catch (err) {
    console.warn("[DB WARNING] Clean DB shutdown failed:", err);
  }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS users (
    id TEXT PRIMARY KEY,
    display_name TEXT NOT NULL DEFAULT '',
    username TEXT UNIQUE NOT NULL COLLATE NOCASE,
    email TEXT UNIQUE COLLATE NOCASE,
    password_hash TEXT,
    telegram_id TEXT UNIQUE,
    avatar_id TEXT NOT NULL DEFAULT 'gentleman',
    avatar_url TEXT,
    role TEXT NOT NULL DEFAULT 'user',
    hearts INTEGER NOT NULL DEFAULT 50,
    free_games_left INTEGER NOT NULL DEFAULT 3,
    rating INTEGER NOT NULL DEFAULT 1000,
    games_played INTEGER NOT NULL DEFAULT 0,
    wins INTEGER NOT NULL DEFAULT 0,
    losses INTEGER NOT NULL DEFAULT 0,
    is_banned INTEGER NOT NULL DEFAULT 0,
    muted_until INTEGER,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_sessions_user_id
    ON sessions(user_id);

  CREATE TABLE IF NOT EXISTS password_resets (
    token_hash TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    expires_at INTEGER NOT NULL,
    used_at INTEGER
  );

  CREATE TABLE IF NOT EXISTS matches (
    id TEXT PRIMARY KEY,
    room_name TEXT NOT NULL,
    winner_team TEXT NOT NULL,
    player_count INTEGER NOT NULL,
    started_at TEXT NOT NULL,
    ended_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS match_players (
    match_id TEXT NOT NULL REFERENCES matches(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    role TEXT NOT NULL,
    is_winner INTEGER NOT NULL,
    survived INTEGER NOT NULL,
    entry_fee_paid INTEGER NOT NULL,
    hearts_delta INTEGER NOT NULL,
    rating_delta INTEGER NOT NULL,
    PRIMARY KEY (match_id, user_id)
  );

  CREATE TABLE IF NOT EXISTS heart_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id TEXT,
    amount INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_heart_tx_user_created
    ON heart_transactions(user_id, created_at DESC);

  CREATE UNIQUE INDEX IF NOT EXISTS idx_heart_tx_idempotent
    ON heart_transactions(user_id, match_id, reason)
    WHERE match_id IS NOT NULL;

  CREATE TABLE IF NOT EXISTS notifications (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type TEXT NOT NULL,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    is_read INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_notifications_user
    ON notifications(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS reports (
    id TEXT PRIMARY KEY,
    room_id TEXT,
    reporter_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    target_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    details TEXT NOT NULL,
    status TEXT NOT NULL DEFAULT 'open',
    admin_note TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE TABLE IF NOT EXISTS admin_audit_logs (
    id TEXT PRIMARY KEY,
    admin_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    action TEXT NOT NULL,
    target_id TEXT,
    details TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS room_snapshots (
    room_id TEXT PRIMARY KEY,
    data_json TEXT NOT NULL,
    updated_at INTEGER NOT NULL
  );

  CREATE TABLE IF NOT EXISTS app_config (
    key TEXT PRIMARY KEY,
    value TEXT NOT NULL
  );
`);
var userColumns = db.prepare("PRAGMA table_info(users)").all();
var existingCols = new Set(userColumns.map((c) => c.name));
if (!existingCols.has("display_name")) {
  db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
}
if (!existingCols.has("email")) {
  db.exec("ALTER TABLE users ADD COLUMN email TEXT");
  db.exec("CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE) WHERE email IS NOT NULL");
}
if (!existingCols.has("avatar_url")) {
  db.exec("ALTER TABLE users ADD COLUMN avatar_url TEXT");
}
if (!existingCols.has("muted_until")) {
  db.exec("ALTER TABLE users ADD COLUMN muted_until INTEGER");
}
if (!existingCols.has("first_name")) {
  db.exec("ALTER TABLE users ADD COLUMN first_name TEXT");
}
if (!existingCols.has("last_name")) {
  db.exec("ALTER TABLE users ADD COLUMN last_name TEXT");
}
if (!existingCols.has("telegram_username")) {
  db.exec("ALTER TABLE users ADD COLUMN telegram_username TEXT");
}
if (!existingCols.has("telegram_photo_url")) {
  db.exec("ALTER TABLE users ADD COLUMN telegram_photo_url TEXT");
}
if (!existingCols.has("language_code")) {
  db.exec("ALTER TABLE users ADD COLUMN language_code TEXT");
}
if (!existingCols.has("updated_at")) {
  db.exec("ALTER TABLE users ADD COLUMN updated_at TEXT");
}
if (!existingCols.has("last_login_at")) {
  db.exec("ALTER TABLE users ADD COLUMN last_login_at TEXT");
}
if (!existingCols.has("ban_reason")) {
  db.exec("ALTER TABLE users ADD COLUMN ban_reason TEXT");
}
if (!existingCols.has("banned_until")) {
  db.exec("ALTER TABLE users ADD COLUMN banned_until INTEGER");
}
if (!existingCols.has("mute_reason")) {
  db.exec("ALTER TABLE users ADD COLUMN mute_reason TEXT");
}
if (!existingCols.has("referral_code")) {
  db.exec("ALTER TABLE users ADD COLUMN referral_code TEXT");
}
if (!existingCols.has("referred_by_user_id")) {
  db.exec("ALTER TABLE users ADD COLUMN referred_by_user_id TEXT");
}
if (!existingCols.has("equipped_table_theme")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_table_theme TEXT NOT NULL DEFAULT 'classic-emerald'");
}
if (!existingCols.has("exp")) {
  db.exec("ALTER TABLE users ADD COLUMN exp INTEGER NOT NULL DEFAULT 0");
}
if (!existingCols.has("level")) {
  db.exec("ALTER TABLE users ADD COLUMN level INTEGER NOT NULL DEFAULT 1");
}
if (!existingCols.has("win_streak")) {
  db.exec("ALTER TABLE users ADD COLUMN win_streak INTEGER NOT NULL DEFAULT 0");
}
if (!existingCols.has("best_win_streak")) {
  db.exec("ALTER TABLE users ADD COLUMN best_win_streak INTEGER NOT NULL DEFAULT 0");
}
if (!existingCols.has("vip_plan_id")) {
  db.exec("ALTER TABLE users ADD COLUMN vip_plan_id TEXT");
}
if (!existingCols.has("vip_tier")) {
  db.exec("ALTER TABLE users ADD COLUMN vip_tier TEXT");
}
if (!existingCols.has("vip_expires_at")) {
  db.exec("ALTER TABLE users ADD COLUMN vip_expires_at TEXT");
}
if (!existingCols.has("equipped_frame_id")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_frame_id TEXT");
}
if (!existingCols.has("equipped_bg_id")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_bg_id TEXT");
}
if (!existingCols.has("equipped_nick_effect_id")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_nick_effect_id TEXT");
}
if (!existingCols.has("equipped_title_id")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_title_id TEXT");
}
if (!existingCols.has("equipped_anim_id")) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_anim_id TEXT");
}
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id_unique ON users(telegram_id) WHERE telegram_id IS NOT NULL"
);
db.exec(
  "CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code_unique ON users(referral_code) WHERE referral_code IS NOT NULL"
);
db.exec(
  "CREATE INDEX IF NOT EXISTS idx_users_exp_desc ON users(exp DESC)"
);
db.exec(
  "CREATE INDEX IF NOT EXISTS idx_users_vip_expires ON users(vip_expires_at)"
);
db.exec(`
  CREATE TABLE IF NOT EXISTS shop_products (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL,
    item_type TEXT NOT NULL DEFAULT 'other',
    price_hearts INTEGER NOT NULL CHECK(price_hearts >= 0),
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_inventory (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES shop_products(id) ON DELETE CASCADE,
    quantity INTEGER NOT NULL DEFAULT 0 CHECK(quantity >= 0),
    updated_at TEXT NOT NULL,
    PRIMARY KEY (user_id, product_id)
  );

  CREATE TABLE IF NOT EXISTS shop_purchases (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    product_id TEXT NOT NULL REFERENCES shop_products(id) ON DELETE RESTRICT,
    quantity INTEGER NOT NULL CHECK(quantity > 0),
    unit_price INTEGER NOT NULL CHECK(unit_price >= 0),
    total_price INTEGER NOT NULL CHECK(total_price >= 0),
    idempotency_key TEXT UNIQUE NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_shop_purchases_user
    ON shop_purchases(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS protection_usages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    round_activated INTEGER NOT NULL,
    round_resolved INTEGER,
    status TEXT NOT NULL DEFAULT 'active',
    saved_from TEXT,
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    UNIQUE(user_id, match_id)
  );

  CREATE TABLE IF NOT EXISTS referrals (
    id TEXT PRIMARY KEY,
    referrer_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    referred_user_id TEXT UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    code_used TEXT NOT NULL,
    reward_hearts INTEGER NOT NULL DEFAULT 0,
    reward_granted INTEGER NOT NULL DEFAULT 0,
    is_suspicious INTEGER NOT NULL DEFAULT 0,
    suspicious_reason TEXT,
    ip_hash TEXT,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_referrals_referrer
    ON referrals(referrer_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS shop_heart_packages (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
    title TEXT NOT NULL,
    hearts_amount INTEGER NOT NULL CHECK(hearts_amount > 0),
    bonus_label TEXT,
    stars_price INTEGER NOT NULL CHECK(stars_price > 0),
    uzs_price INTEGER NOT NULL CHECK(uzs_price >= 0),
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS heart_topup_orders (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    package_id TEXT NOT NULL REFERENCES shop_heart_packages(id) ON DELETE RESTRICT,
    package_title TEXT NOT NULL,
    hearts_amount INTEGER NOT NULL CHECK(hearts_amount > 0),
    payment_method TEXT NOT NULL,
    stars_price INTEGER NOT NULL DEFAULT 0,
    uzs_price INTEGER NOT NULL DEFAULT 0,
    status TEXT NOT NULL DEFAULT 'pending',
    note TEXT,
    admin_note TEXT,
    telegram_charge_id TEXT UNIQUE,
    created_at TEXT NOT NULL,
    resolved_at TEXT
  );

  CREATE INDEX IF NOT EXISTS idx_heart_topup_orders_user
    ON heart_topup_orders(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS item_usages (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id TEXT NOT NULL,
    room_id TEXT NOT NULL,
    item_type TEXT NOT NULL,
    round INTEGER NOT NULL DEFAULT 0,
    details TEXT,
    created_at TEXT NOT NULL,
    UNIQUE(user_id, match_id, item_type, round)
  );

  CREATE TABLE IF NOT EXISTS user_table_themes (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    theme_id TEXT NOT NULL,
    price_paid INTEGER NOT NULL DEFAULT 0,
    purchased_at TEXT NOT NULL,
    PRIMARY KEY (user_id, theme_id)
  );

  CREATE TABLE IF NOT EXISTS news_items (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    body TEXT NOT NULL,
    channel_url TEXT,
    is_published INTEGER NOT NULL DEFAULT 1,
    created_by TEXT,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_news_items_published
    ON news_items(is_published, created_at DESC);

  CREATE TABLE IF NOT EXISTS scheduled_bonuses (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    amount INTEGER NOT NULL CHECK(amount > 0),
    target_type TEXT NOT NULL CHECK(target_type IN ('all', 'online', 'group')),
    target_user_ids_json TEXT,
    recurrence_type TEXT NOT NULL DEFAULT 'once' CHECK(recurrence_type IN ('once', 'daily', 'weekly', 'monthly')),
    scheduled_date TEXT NOT NULL,
    scheduled_time TEXT NOT NULL,
    recurrence_weekday INTEGER,
    recurrence_month_day INTEGER,
    timezone TEXT NOT NULL DEFAULT 'Asia/Tashkent',
    message TEXT,
    is_enabled INTEGER NOT NULL DEFAULT 1,
    status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending', 'processing', 'completed', 'cancelled')),
    next_run_at TEXT,
    last_run_at TEXT,
    created_by TEXT REFERENCES users(id) ON DELETE SET NULL,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_scheduled_bonuses_due
    ON scheduled_bonuses(status, is_enabled, next_run_at);

  CREATE TABLE IF NOT EXISTS bonus_runs (
    id TEXT PRIMARY KEY,
    bonus_id TEXT REFERENCES scheduled_bonuses(id) ON DELETE SET NULL,
    occurrence_key TEXT NOT NULL,
    bonus_title TEXT NOT NULL,
    amount_per_user INTEGER NOT NULL CHECK(amount_per_user > 0),
    target_type TEXT NOT NULL,
    status TEXT NOT NULL CHECK(status IN ('processing', 'completed', 'cancelled', 'failed')),
    eligible_count INTEGER NOT NULL DEFAULT 0,
    success_count INTEGER NOT NULL DEFAULT 0,
    failed_count INTEGER NOT NULL DEFAULT 0,
    total_hearts_distributed INTEGER NOT NULL DEFAULT 0,
    error_summary TEXT,
    scheduled_for TEXT NOT NULL,
    started_at TEXT NOT NULL,
    completed_at TEXT,
    UNIQUE(bonus_id, occurrence_key)
  );

  CREATE INDEX IF NOT EXISTS idx_bonus_runs_started
    ON bonus_runs(started_at DESC);

  CREATE TABLE IF NOT EXISTS bonus_deliveries (
    id TEXT PRIMARY KEY,
    run_id TEXT NOT NULL REFERENCES bonus_runs(id) ON DELETE CASCADE,
    bonus_id TEXT REFERENCES scheduled_bonuses(id) ON DELETE SET NULL,
    occurrence_key TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK(amount > 0),
    status TEXT NOT NULL CHECK(status IN ('success', 'failed')),
    error_message TEXT,
    delivered_at TEXT NOT NULL,
    UNIQUE(bonus_id, occurrence_key, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_bonus_deliveries_run
    ON bonus_deliveries(run_id, status);

  -- --- LIVE BATTLE SYSTEM TABLES (additive & reversible) ---
  CREATE TABLE IF NOT EXISTS battles (
    id TEXT PRIMARY KEY,
    invite_token TEXT UNIQUE NOT NULL,
    player1_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    player2_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    status TEXT NOT NULL DEFAULT 'WAITING' CHECK(status IN ('WAITING','READY','COUNTDOWN','ACTIVE','FINISHED','CANCELLED')),
    player1_confirmed INTEGER NOT NULL DEFAULT 0,
    player2_confirmed INTEGER NOT NULL DEFAULT 0,
    invite_expires_at INTEGER,
    started_at TEXT,
    countdown_ends_at INTEGER,
    ends_at INTEGER,
    finished_at TEXT,
    duration INTEGER NOT NULL DEFAULT 180 CHECK(duration >= 30 AND duration <= 1800),
    winner_id TEXT REFERENCES users(id) ON DELETE SET NULL,
    is_draw INTEGER NOT NULL DEFAULT 0,
    player1_score INTEGER NOT NULL DEFAULT 0 CHECK(player1_score >= 0),
    player2_score INTEGER NOT NULL DEFAULT 0 CHECK(player2_score >= 0),
    p1_double_until INTEGER NOT NULL DEFAULT 0,
    p2_double_until INTEGER NOT NULL DEFAULT 0,
    p1_freeze_until INTEGER NOT NULL DEFAULT 0,
    p2_freeze_until INTEGER NOT NULL DEFAULT 0,
    p1_shields INTEGER NOT NULL DEFAULT 0,
    p2_shields INTEGER NOT NULL DEFAULT 0,
    cancel_reason TEXT,
    refund_applied INTEGER NOT NULL DEFAULT 0,
    friends_notified_at TEXT,
    created_at TEXT NOT NULL,
    CHECK(player2_id IS NULL OR player1_id != player2_id)
  );

  CREATE INDEX IF NOT EXISTS idx_battles_status_ends
    ON battles(status, ends_at);
  CREATE INDEX IF NOT EXISTS idx_battles_players
    ON battles(player1_id, player2_id, status);
  CREATE INDEX IF NOT EXISTS idx_battles_finished
    ON battles(finished_at DESC);

  CREATE TABLE IF NOT EXISTS gift_catalog (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    icon TEXT NOT NULL DEFAULT '\u{1F381}',
    category TEXT NOT NULL DEFAULT 'oddiy' CHECK(category IN ('oddiy','premium')),
    image TEXT NOT NULL DEFAULT '',
    animation TEXT NOT NULL DEFAULT '',
    heart_price INTEGER NOT NULL CHECK(heart_price > 0),
    base_points INTEGER NOT NULL DEFAULT 1 CHECK(base_points >= 0),
    effect_type TEXT NOT NULL DEFAULT 'points' CHECK(effect_type IN ('points','double_points_30s','shield_block','freeze_half_10s','bomb_minus_5pct','mystery_box')),
    effect_duration_sec INTEGER NOT NULL DEFAULT 0 CHECK(effect_duration_sec >= 0),
    tier TEXT NOT NULL DEFAULT 'common' CHECK(tier IN ('common','rare','epic','legendary')),
    sort_order INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    is_deleted INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS battle_gifts (
    id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    gift_id TEXT NOT NULL REFERENCES gift_catalog(id) ON DELETE RESTRICT,
    heart_cost INTEGER NOT NULL CHECK(heart_cost > 0),
    points_awarded INTEGER NOT NULL DEFAULT 0 CHECK(points_awarded >= 0),
    score_delta_p1 INTEGER NOT NULL DEFAULT 0,
    score_delta_p2 INTEGER NOT NULL DEFAULT 0,
    effect_summary TEXT,
    client_source TEXT NOT NULL DEFAULT 'webapp' CHECK(client_source IN ('webapp','bot')),
    is_suspicious INTEGER NOT NULL DEFAULT 0,
    suspicious_reason TEXT,
    refunded_at TEXT,
    created_at TEXT NOT NULL,
    transaction_id TEXT NOT NULL,
    idempotency_key TEXT NOT NULL,
    UNIQUE(sender_id, idempotency_key),
    CHECK(sender_id != receiver_id)
  );

  CREATE INDEX IF NOT EXISTS idx_battle_gifts_battle_created
    ON battle_gifts(battle_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_battle_gifts_sender_created
    ON battle_gifts(sender_id, created_at DESC);
  CREATE INDEX IF NOT EXISTS idx_battle_gifts_receiver_created
    ON battle_gifts(receiver_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS battle_viewers (
    id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    joined_at TEXT NOT NULL,
    last_seen_at INTEGER NOT NULL,
    UNIQUE(battle_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_battle_viewers_battle
    ON battle_viewers(battle_id, last_seen_at DESC);

  CREATE TABLE IF NOT EXISTS battle_promos (
    id TEXT PRIMARY KEY,
    title TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    promo_type TEXT NOT NULL DEFAULT 'multiplier' CHECK(promo_type IN ('multiplier','winner_bonus','spectator_cashback')),
    multiplier REAL NOT NULL DEFAULT 1 CHECK(multiplier >= 1 AND multiplier <= 10),
    bonus_hearts INTEGER NOT NULL DEFAULT 0 CHECK(bonus_hearts >= 0),
    min_gift_hearts INTEGER NOT NULL DEFAULT 1 CHECK(min_gift_hearts >= 1),
    max_uses_total INTEGER,
    max_uses_per_user INTEGER NOT NULL DEFAULT 1 CHECK(max_uses_per_user >= 1),
    used_count INTEGER NOT NULL DEFAULT 0 CHECK(used_count >= 0),
    starts_at TEXT,
    ends_at TEXT,
    is_active INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS battle_promo_redemptions (
    id TEXT PRIMARY KEY,
    promo_id TEXT NOT NULL REFERENCES battle_promos(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_battle_promo_redemptions_user
    ON battle_promo_redemptions(promo_id, user_id);

  CREATE TABLE IF NOT EXISTS battle_rewards (
    id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reward_kind TEXT NOT NULL,
    hearts_awarded INTEGER NOT NULL CHECK(hearts_awarded >= 0),
    transaction_id TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(battle_id, user_id, reward_kind)
  );

  CREATE TABLE IF NOT EXISTS battle_suspicious_flags (
    id TEXT PRIMARY KEY,
    battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    reason TEXT NOT NULL,
    severity TEXT NOT NULL DEFAULT 'medium' CHECK(severity IN ('low','medium','high')),
    details TEXT NOT NULL DEFAULT '',
    created_at TEXT NOT NULL
  );

  CREATE INDEX IF NOT EXISTS idx_battle_suspicious_created
    ON battle_suspicious_flags(created_at DESC);

  CREATE VIEW IF NOT EXISTS battle_history AS
    SELECT
      id AS battle_id,
      player1_id,
      player2_id,
      winner_id,
      is_draw,
      player1_score,
      player2_score,
      status,
      duration,
      started_at,
      finished_at
    FROM battles
    WHERE status IN ('FINISHED', 'CANCELLED');
`);
{
  const battleCols = new Set(
    db.prepare("PRAGMA table_info(battles)").all().map((c) => c.name)
  );
  if (!battleCols.has("p1_double_until")) db.exec("ALTER TABLE battles ADD COLUMN p1_double_until INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("p2_double_until")) db.exec("ALTER TABLE battles ADD COLUMN p2_double_until INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("p1_freeze_until")) db.exec("ALTER TABLE battles ADD COLUMN p1_freeze_until INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("p2_freeze_until")) db.exec("ALTER TABLE battles ADD COLUMN p2_freeze_until INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("p1_shields")) db.exec("ALTER TABLE battles ADD COLUMN p1_shields INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("p2_shields")) db.exec("ALTER TABLE battles ADD COLUMN p2_shields INTEGER NOT NULL DEFAULT 0");
  if (!battleCols.has("friends_notified_at")) db.exec("ALTER TABLE battles ADD COLUMN friends_notified_at TEXT");
  db.exec(`
    CREATE TABLE IF NOT EXISTS friend_requests (
      id TEXT PRIMARY KEY,
      sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      recipient_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      pair_low TEXT NOT NULL,
      pair_high TEXT NOT NULL,
      status TEXT NOT NULL DEFAULT 'pending' CHECK(status IN ('pending','accepted','rejected','cancelled')),
      created_at TEXT NOT NULL,
      responded_at TEXT,
      CHECK(sender_id != recipient_id)
    );

    CREATE UNIQUE INDEX IF NOT EXISTS idx_friend_requests_pending_pair
      ON friend_requests(pair_low, pair_high)
      WHERE status = 'pending';

    CREATE INDEX IF NOT EXISTS idx_friend_requests_recipient_status
      ON friend_requests(recipient_id, status, created_at DESC);

    CREATE INDEX IF NOT EXISTS idx_friend_requests_sender_status
      ON friend_requests(sender_id, status, created_at DESC);

    CREATE TABLE IF NOT EXISTS friendships (
      id TEXT PRIMARY KEY,
      user_a TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      user_b TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      created_at TEXT NOT NULL,
      CHECK(user_a < user_b),
      UNIQUE(user_a, user_b)
    );

    CREATE INDEX IF NOT EXISTS idx_friendships_user_a
      ON friendships(user_a);

    CREATE INDEX IF NOT EXISTS idx_friendships_user_b
      ON friendships(user_b);

    CREATE TABLE IF NOT EXISTS battle_friend_notifications (
      id TEXT PRIMARY KEY,
      battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
      recipient_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      fighter_user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
      sent_at TEXT NOT NULL,
      UNIQUE(battle_id, recipient_user_id)
    );
  `);
  const gcCols = new Set(
    db.prepare("PRAGMA table_info(gift_catalog)").all().map((c) => c.name)
  );
  if (!gcCols.has("icon")) db.exec("ALTER TABLE gift_catalog ADD COLUMN icon TEXT NOT NULL DEFAULT '\u{1F381}'");
  if (!gcCols.has("category")) db.exec("ALTER TABLE gift_catalog ADD COLUMN category TEXT NOT NULL DEFAULT 'oddiy'");
  if (!gcCols.has("base_points")) db.exec("ALTER TABLE gift_catalog ADD COLUMN base_points INTEGER NOT NULL DEFAULT 1");
  if (!gcCols.has("effect_type")) db.exec("ALTER TABLE gift_catalog ADD COLUMN effect_type TEXT NOT NULL DEFAULT 'points'");
  if (!gcCols.has("effect_duration_sec")) db.exec("ALTER TABLE gift_catalog ADD COLUMN effect_duration_sec INTEGER NOT NULL DEFAULT 0");
  const bgSchemaRow = db.prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'battle_gifts'").get();
  const bgCols = new Set(
    db.prepare("PRAGMA table_info(battle_gifts)").all().map((c) => c.name)
  );
  const needsBattleGiftsRebuild = Boolean(bgSchemaRow?.sql && /points_awarded\s*>\s*0/i.test(bgSchemaRow.sql)) || !bgCols.has("score_delta_p1") || !bgCols.has("score_delta_p2") || !bgCols.has("effect_summary");
  if (needsBattleGiftsRebuild) {
    const hasScoreDelta = bgCols.has("score_delta_p1") && bgCols.has("score_delta_p2");
    const hasEffectSummary = bgCols.has("effect_summary");
    db.exec("PRAGMA foreign_keys = OFF");
    try {
      const rebuildTx = db.transaction(() => {
        db.exec(`
          CREATE TABLE battle_gifts_new (
            id TEXT PRIMARY KEY,
            battle_id TEXT NOT NULL REFERENCES battles(id) ON DELETE CASCADE,
            sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
            gift_id TEXT NOT NULL REFERENCES gift_catalog(id) ON DELETE RESTRICT,
            heart_cost INTEGER NOT NULL CHECK(heart_cost > 0),
            points_awarded INTEGER NOT NULL DEFAULT 0 CHECK(points_awarded >= 0),
            score_delta_p1 INTEGER NOT NULL DEFAULT 0,
            score_delta_p2 INTEGER NOT NULL DEFAULT 0,
            effect_summary TEXT,
            client_source TEXT NOT NULL DEFAULT 'webapp' CHECK(client_source IN ('webapp','bot')),
            is_suspicious INTEGER NOT NULL DEFAULT 0,
            suspicious_reason TEXT,
            refunded_at TEXT,
            created_at TEXT NOT NULL,
            transaction_id TEXT NOT NULL,
            idempotency_key TEXT NOT NULL,
            UNIQUE(sender_id, idempotency_key),
            CHECK(sender_id != receiver_id)
          );
          INSERT INTO battle_gifts_new (
            id, battle_id, sender_id, receiver_id, gift_id, heart_cost, points_awarded,
            score_delta_p1, score_delta_p2, effect_summary,
            client_source, is_suspicious, suspicious_reason, refunded_at, created_at, transaction_id, idempotency_key
          )
          SELECT
            bg.id, bg.battle_id, bg.sender_id, bg.receiver_id, bg.gift_id, bg.heart_cost, bg.points_awarded,
            ${hasScoreDelta ? "bg.score_delta_p1" : "CASE WHEN bg.receiver_id = b.player1_id THEN bg.points_awarded ELSE 0 END"},
            ${hasScoreDelta ? "bg.score_delta_p2" : "CASE WHEN bg.receiver_id = b.player2_id THEN bg.points_awarded ELSE 0 END"},
            ${hasEffectSummary ? "bg.effect_summary" : "NULL"},
            bg.client_source, bg.is_suspicious, bg.suspicious_reason, bg.refunded_at, bg.created_at, bg.transaction_id, bg.idempotency_key
          FROM battle_gifts bg
          LEFT JOIN battles b ON b.id = bg.battle_id;
          DROP TABLE battle_gifts;
          ALTER TABLE battle_gifts_new RENAME TO battle_gifts;
          CREATE INDEX IF NOT EXISTS idx_battle_gifts_battle_created
            ON battle_gifts(battle_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_battle_gifts_sender_created
            ON battle_gifts(sender_id, created_at DESC);
          CREATE INDEX IF NOT EXISTS idx_battle_gifts_receiver_created
            ON battle_gifts(receiver_id, created_at DESC);
        `);
      });
      rebuildTx();
    } finally {
      db.exec("PRAGMA foreign_keys = ON");
    }
  }
}
{
  const battleConfigDefaults = [
    ["battle_enabled", "1"],
    ["battle_duration_sec", "180"],
    ["battle_invite_expiry_sec", "300"],
    ["battle_viewer_limit", "500"],
    ["battle_gift_rate_per_min", "60"],
    ["battle_refund_on_cancel", "1"],
    ["battle_winner_bonus_pct", "5"],
    ["battle_disconnect_grace_sec", "45"]
  ];
  const insertConfigIfMissing = db.prepare(
    "INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)"
  );
  for (const [k, v] of battleConfigDefaults) {
    insertConfigIfMissing.run(k, v);
  }
  const giftSeedTime = (/* @__PURE__ */ new Date()).toISOString();
  const defaultBattleGifts = [
    // Oddiy bo'lim (8 ta)
    {
      id: "gift-rose",
      slug: "rose",
      name: "Atirgul",
      description: "1 tanga \xB7 +1 ball qo\u2018llovchi atirgul.",
      icon: "\u{1F339}",
      category: "oddiy",
      image: "/gifts/rose.svg",
      animation: "/gifts/rose.json",
      heartPrice: 1,
      basePoints: 1,
      effectType: "points",
      effectDurationSec: 0,
      tier: "common",
      sortOrder: 10
    },
    {
      id: "gift-donut",
      slug: "donut",
      name: "Ponchik",
      description: "5 tanga \xB7 +5 ball issiq ponchik.",
      icon: "\u{1F369}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 5,
      basePoints: 5,
      effectType: "points",
      effectDurationSec: 0,
      tier: "common",
      sortOrder: 20
    },
    {
      id: "gift-coffee",
      slug: "coffee",
      name: "Qahva",
      description: "10 tanga \xB7 +10 ball tungi espresso.",
      icon: "\u2615",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 10,
      basePoints: 10,
      effectType: "points",
      effectDurationSec: 0,
      tier: "common",
      sortOrder: 30
    },
    {
      id: "gift-fire",
      slug: "fire",
      name: "Olov",
      description: "20 tanga \xB7 +22 ball shiddatli olov.",
      icon: "\u{1F525}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 20,
      basePoints: 22,
      effectType: "points",
      effectDurationSec: 0,
      tier: "rare",
      sortOrder: 40
    },
    {
      id: "gift-dagger",
      slug: "dagger",
      name: "Xanjar",
      description: "50 tanga \xB7 +60 ball po\u2018lat xanjar zarbasi.",
      icon: "\u{1F5E1}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 50,
      basePoints: 60,
      effectType: "points",
      effectDurationSec: 0,
      tier: "rare",
      sortOrder: 50
    },
    {
      id: "gift-sunglasses",
      slug: "sunglasses",
      name: "Don ko\u2018zoynagi",
      description: "99 tanga \xB7 +120 ball sovuqqon uslub.",
      icon: "\u{1F576}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 99,
      basePoints: 120,
      effectType: "points",
      effectDurationSec: 0,
      tier: "rare",
      sortOrder: 60
    },
    {
      id: "gift-mafia-hat",
      slug: "mafia_hat",
      name: "Mafiya shlyapasi",
      description: "150 tanga \xB7 +185 ball klassik fedora obro\u2018si.",
      icon: "\u{1F3A9}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 150,
      basePoints: 185,
      effectType: "points",
      effectDurationSec: 0,
      tier: "epic",
      sortOrder: 70
    },
    {
      id: "gift-briefcase",
      slug: "briefcase",
      name: "Pulli chemodan",
      description: "250 tanga \xB7 +320 ball naqd qo\u2018llab-quvvatlov.",
      icon: "\u{1F4BC}",
      category: "oddiy",
      image: "",
      animation: "",
      heartPrice: 250,
      basePoints: 320,
      effectType: "points",
      effectDurationSec: 0,
      tier: "epic",
      sortOrder: 80
    },
    // Premium bo'lim (9 ta)
    {
      id: "gift-sports-car",
      slug: "sports_car",
      name: "Sport mashina",
      description: "500 tanga \xB7 +650 ball katta sahna kirishi.",
      icon: "\u{1F3CE}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 500,
      basePoints: 650,
      effectType: "points",
      effectDurationSec: 0,
      tier: "epic",
      sortOrder: 110
    },
    {
      id: "gift-helicopter",
      slug: "helicopter",
      name: "Vertolyot",
      description: "1000 tanga \xB7 +1350 ball tungi havo hujumi.",
      icon: "\u{1F681}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 1e3,
      basePoints: 1350,
      effectType: "points",
      effectDurationSec: 0,
      tier: "legendary",
      sortOrder: 120
    },
    {
      id: "gift-castle",
      slug: "castle",
      name: "Qasr",
      description: "2500 tanga \xB7 +3500 ball oila qo\u2018rg\u2018oni qudrati.",
      icon: "\u{1F3F0}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 2500,
      basePoints: 3500,
      effectType: "points",
      effectDurationSec: 0,
      tier: "legendary",
      sortOrder: 130
    },
    {
      id: "gift-don-crown",
      slug: "don_crown",
      name: "Don toji",
      description: "5000 tanga \xB7 +7500 ball Qora Shahar hukmdori.",
      icon: "\u{1F451}",
      category: "premium",
      image: "/gifts/crown.svg",
      animation: "/gifts/crown.json",
      heartPrice: 5e3,
      basePoints: 7500,
      effectType: "points",
      effectDurationSec: 0,
      tier: "legendary",
      sortOrder: 140
    },
    {
      id: "gift-lightning",
      slug: "lightning",
      name: "Chaqmoq",
      description: "30 soniya davomida tanlangan o\u2018yinchi ballari 2 barobar hisoblanadi.",
      icon: "\u26A1",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 300,
      basePoints: 0,
      effectType: "double_points_30s",
      effectDurationSec: 30,
      tier: "epic",
      sortOrder: 150
    },
    {
      id: "gift-shield",
      slug: "shield",
      name: "Qalqon",
      description: "Raqibning navbatdagi hujumidan (Muz yoki Bomba) himoya qiladi.",
      icon: "\u{1F6E1}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 200,
      basePoints: 0,
      effectType: "shield_block",
      effectDurationSec: 0,
      tier: "rare",
      sortOrder: 160
    },
    {
      id: "gift-ice",
      slug: "ice",
      name: "Muz",
      description: "Raqibning sovg\u2018a ballari 10 soniya davomida yarim hisoblanadi.",
      icon: "\u{1F9CA}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 250,
      basePoints: 0,
      effectType: "freeze_half_10s",
      effectDurationSec: 10,
      tier: "epic",
      sortOrder: 170
    },
    {
      id: "gift-bomb",
      slug: "bomb",
      name: "Bomba",
      description: "Raqib to\u2018plagan umumiy balining 5 foizini olib tashlaydi.",
      icon: "\u{1F4A3}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 800,
      basePoints: 0,
      effectType: "bomb_minus_5pct",
      effectDurationSec: 0,
      tier: "legendary",
      sortOrder: 180
    },
    {
      id: "gift-mystery-box",
      slug: "mystery_box",
      name: "Sirli quti",
      description: "Tasodifiy bonus ochiladi \u2014 barcha ehtimollar ochiq ko\u2018rsatilgan.",
      icon: "\u{1F381}",
      category: "premium",
      image: "",
      animation: "",
      heartPrice: 400,
      basePoints: 0,
      effectType: "mystery_box",
      effectDurationSec: 0,
      tier: "epic",
      sortOrder: 190
    }
  ];
  const seedGiftCatalogStmt = db.prepare(
    `INSERT OR IGNORE INTO gift_catalog (
      id, slug, name, description, icon, category, image, animation,
      heart_price, base_points, effect_type, effect_duration_sec,
      tier, sort_order, is_active, is_deleted, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)`
  );
  for (const g of defaultBattleGifts) {
    seedGiftCatalogStmt.run(
      g.id,
      g.slug,
      g.name,
      g.description,
      g.icon,
      g.category,
      g.image,
      g.animation,
      g.heartPrice,
      g.basePoints,
      g.effectType,
      g.effectDurationSec,
      g.tier,
      g.sortOrder,
      giftSeedTime,
      giftSeedTime
    );
  }
  const migratedV2 = db.prepare("SELECT value FROM app_config WHERE key = ?").get("migration_battle_gifts_v2");
  if (!migratedV2) {
    const migrateTx = db.transaction(() => {
      db.prepare(
        `UPDATE gift_catalog
         SET is_active = 0, updated_at = ?
         WHERE id IN ('gift-heart','gift-diamond','gift-crown','gift-rocket','gift-lion')`
      ).run(giftSeedTime);
      const upsertGiftStmt = db.prepare(
        `INSERT INTO gift_catalog (
          id, slug, name, description, icon, category, image, animation,
          heart_price, base_points, effect_type, effect_duration_sec,
          tier, sort_order, is_active, is_deleted, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 1, 0, ?, ?)
        ON CONFLICT(id) DO UPDATE SET
          slug = excluded.slug,
          name = excluded.name,
          description = excluded.description,
          icon = excluded.icon,
          category = excluded.category,
          image = excluded.image,
          animation = excluded.animation,
          heart_price = excluded.heart_price,
          base_points = excluded.base_points,
          effect_type = excluded.effect_type,
          effect_duration_sec = excluded.effect_duration_sec,
          tier = excluded.tier,
          sort_order = excluded.sort_order,
          is_active = 1,
          is_deleted = 0,
          updated_at = excluded.updated_at`
      );
      for (const g of defaultBattleGifts) {
        upsertGiftStmt.run(
          g.id,
          g.slug,
          g.name,
          g.description,
          g.icon,
          g.category,
          g.image,
          g.animation,
          g.heartPrice,
          g.basePoints,
          g.effectType,
          g.effectDurationSec,
          g.tier,
          g.sortOrder,
          giftSeedTime,
          giftSeedTime
        );
      }
      db.prepare("INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)").run(
        "migration_battle_gifts_v2",
        "1"
      );
    });
    migrateTx();
  }
}
function generateUniqueReferralCode() {
  for (let i = 0; i < 20; i++) {
    const code = `QS${crypto2.randomBytes(4).toString("hex").toUpperCase()}`;
    const exists = db.prepare("SELECT 1 FROM users WHERE referral_code = ?").get(code);
    if (!exists) return code;
  }
  return `QS${crypto2.randomUUID().replace(/-/g, "").slice(0, 10).toUpperCase()}`;
}
{
  const missingRef = db.prepare("SELECT id FROM users WHERE referral_code IS NULL OR referral_code = ?").all("");
  const updateRef = db.prepare("UPDATE users SET referral_code = ? WHERE id = ?");
  for (const row of missingRef) {
    updateRef.run(generateUniqueReferralCode(), row.id);
  }
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const existingHimoya = db.prepare("SELECT id, price_hearts FROM shop_products WHERE slug = ?").get("himoya");
  if (!existingHimoya) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'himoya', 'Himoya', 'Mafia yoki Manyakning bitta tungi zarbasidan qutqaradi. Ovoz berishdan qutqarmaydi.', 'protection', 500, 1, ?, ?)`
    ).run("prod-himoya", nowIso, nowIso);
  } else if (existingHimoya.price_hearts === 100) {
    db.prepare(
      `UPDATE shop_products
       SET price_hearts = 500,
           description = 'Mafia yoki Manyakning bitta tungi zarbasidan qutqaradi. Ovoz berishdan qutqarmaydi.',
           updated_at = ?
       WHERE id = ?`
    ).run(nowIso, existingHimoya.id);
  }
  const existingHujjatlar = db.prepare("SELECT id FROM shop_products WHERE slug = ?").get("hujjatlar");
  if (!existingHujjatlar) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'hujjatlar', 'Hujjatlar', 'Siz mafiyasiz, Komissar sizni tekshirdi \u2014 \xABmafiya emas\xBB deb ko\u2018radi. Tinch aholida sarflanmaydi.', 'documents', 500, 1, ?, ?)`
    ).run("prod-hujjatlar", nowIso, nowIso);
  }
  const existingFaolRol = db.prepare("SELECT id FROM shop_products WHERE slug = ?").get("faol_rol");
  if (!existingFaolRol) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'faol_rol', 'Faol rol', 'O\u2018yinda tungi yurishli rol tushadi. Rollar yetmasa \u2014 narsa o\u2018zingizda qoladi.', 'active_role', 500, 1, ?, ?)`
    ).run("prod-faol-rol", nowIso, nowIso);
  }
  const defaultPackages = [
    { id: "pkg-300", slug: "hearts_300", title: "Boshlang\u2018ich to\u2018plam", hearts: 300, bonus: null, stars: 50, uzs: 15e3, sort: 1 },
    { id: "pkg-750", slug: "hearts_750", title: "Klub to\u2018plami", hearts: 750, bonus: "+15% bonus", stars: 115, uzs: 34e3, sort: 2 },
    { id: "pkg-1500", slug: "hearts_1500", title: "Don xazinasi", hearts: 1500, bonus: "+25% bonus", stars: 220, uzs: 65e3, sort: 3 },
    { id: "pkg-3500", slug: "hearts_3500", title: "Shahar banki", hearts: 3500, bonus: "+40% bonus", stars: 490, uzs: 14e4, sort: 4 }
  ];
  const insertPkg = db.prepare(
    `INSERT OR IGNORE INTO shop_heart_packages
     (id, slug, title, hearts_amount, bonus_label, stars_price, uzs_price, is_active, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  for (const pkg of defaultPackages) {
    insertPkg.run(pkg.id, pkg.slug, pkg.title, pkg.hearts, pkg.bonus, pkg.stars, pkg.uzs, pkg.sort, nowIso);
  }
  const existingRewardCfg = db.prepare("SELECT value FROM app_config WHERE key = ?").get("referral_reward_hearts");
  if (!existingRewardCfg) {
    db.prepare("INSERT INTO app_config (key, value) VALUES (?, ?)").run(
      "referral_reward_hearts",
      "25"
    );
  }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS level_configs (
    id TEXT PRIMARY KEY,
    level INTEGER UNIQUE NOT NULL CHECK(level >= 1),
    min_exp INTEGER NOT NULL CHECK(min_exp >= 0),
    title TEXT NOT NULL,
    badge_icon TEXT NOT NULL DEFAULT '\u{1F6E1}\uFE0F',
    reward_cosmetic_id TEXT,
    sort_order INTEGER NOT NULL DEFAULT 0
  );

  CREATE TABLE IF NOT EXISTS exp_transactions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    match_id TEXT,
    amount INTEGER NOT NULL,
    reason TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_exp_tx_idempotent
    ON exp_transactions(user_id, match_id, reason)
    WHERE match_id IS NOT NULL;

  CREATE INDEX IF NOT EXISTS idx_exp_tx_user_created
    ON exp_transactions(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS vip_plans (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    duration_days INTEGER NOT NULL CHECK(duration_days >= 1 AND duration_days <= 3650),
    price_hearts INTEGER NOT NULL CHECK(price_hearts >= 0),
    tier TEXT NOT NULL DEFAULT 'gold' CHECK(tier IN ('silver','gold','emerald','obsidian')),
    badge_label TEXT NOT NULL DEFAULT 'VIP',
    perks_json TEXT NOT NULL DEFAULT '[]',
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS vip_subscriptions (
    id TEXT PRIMARY KEY,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    plan_id TEXT,
    plan_name TEXT NOT NULL,
    tier TEXT NOT NULL DEFAULT 'gold',
    duration_days INTEGER NOT NULL DEFAULT 0,
    price_paid_hearts INTEGER NOT NULL DEFAULT 0,
    source TEXT NOT NULL CHECK(source IN ('purchase','admin_grant','admin_extend','revoke')),
    idempotency_key TEXT,
    started_at TEXT NOT NULL,
    expires_at TEXT NOT NULL,
    created_at TEXT NOT NULL
  );

  CREATE UNIQUE INDEX IF NOT EXISTS idx_vip_sub_idempotency
    ON vip_subscriptions(user_id, idempotency_key)
    WHERE idempotency_key IS NOT NULL;

  CREATE INDEX IF NOT EXISTS idx_vip_sub_user_created
    ON vip_subscriptions(user_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS profile_cosmetics (
    id TEXT PRIMARY KEY,
    slug TEXT UNIQUE NOT NULL COLLATE NOCASE,
    name TEXT NOT NULL,
    description TEXT NOT NULL DEFAULT '',
    category TEXT NOT NULL CHECK(category IN ('frame','background','nick_effect','title','animation','gift')),
    access_type TEXT NOT NULL CHECK(access_type IN ('free','level','vip','hearts')),
    required_level INTEGER NOT NULL DEFAULT 1 CHECK(required_level >= 1),
    price_hearts INTEGER NOT NULL DEFAULT 0 CHECK(price_hearts >= 0),
    css_class TEXT NOT NULL DEFAULT '',
    preview_value TEXT NOT NULL DEFAULT '',
    asset_url TEXT,
    is_animated INTEGER NOT NULL DEFAULT 0,
    is_active INTEGER NOT NULL DEFAULT 1,
    sort_order INTEGER NOT NULL DEFAULT 0,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );

  CREATE TABLE IF NOT EXISTS user_unlocked_cosmetics (
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cosmetic_id TEXT NOT NULL REFERENCES profile_cosmetics(id) ON DELETE CASCADE,
    source TEXT NOT NULL DEFAULT 'unlock',
    unlocked_at TEXT NOT NULL,
    PRIMARY KEY (user_id, cosmetic_id)
  );

  CREATE TABLE IF NOT EXISTS vip_gifts_sent (
    id TEXT PRIMARY KEY,
    sender_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    receiver_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    cosmetic_id TEXT REFERENCES profile_cosmetics(id) ON DELETE SET NULL,
    gift_name TEXT NOT NULL,
    gift_asset_url TEXT,
    gift_preview_value TEXT NOT NULL DEFAULT '\u{1F451}',
    price_hearts INTEGER NOT NULL DEFAULT 0,
    message TEXT,
    idempotency_key TEXT NOT NULL,
    created_at TEXT NOT NULL,
    UNIQUE(sender_id, idempotency_key)
  );

  CREATE INDEX IF NOT EXISTS idx_vip_gifts_receiver
    ON vip_gifts_sent(receiver_id, created_at DESC);

  CREATE TABLE IF NOT EXISTS room_entry_escrow (
    id TEXT PRIMARY KEY,
    room_id TEXT NOT NULL,
    attempt_id TEXT NOT NULL,
    user_id TEXT NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    amount INTEGER NOT NULL CHECK(amount >= 0),
    status TEXT NOT NULL DEFAULT 'held' CHECK(status IN ('held','settled','refunded')),
    created_at TEXT NOT NULL,
    resolved_at TEXT,
    UNIQUE(room_id, attempt_id, user_id)
  );

  CREATE INDEX IF NOT EXISTS idx_room_escrow_status
    ON room_entry_escrow(room_id, status);
`);
{
  const seedNow = (/* @__PURE__ */ new Date()).toISOString();
  const economyMigrated = db.prepare("SELECT value FROM app_config WHERE key = ?").get("economy_v2_defaults_applied");
  if (!economyMigrated) {
    const existingEntry = db.prepare("SELECT value FROM app_config WHERE key = ?").get("entry_fee_hearts");
    if (!existingEntry || existingEntry.value === "50") {
      db.prepare(
        "INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
      ).run("entry_fee_hearts", "55");
    }
    const defaults = [
      ["winner_total_payout_hearts", "60"],
      ["loser_payout_hearts", "0"],
      ["win_exp_reward", "5"],
      ["draw_rule", "full_refund"],
      ["draw_custom_hearts", "55"],
      ["refund_on_room_cancel", "1"],
      ["use_free_games_for_entry", "0"],
      ["economy_v2_defaults_applied", "1"]
    ];
    const insertCfg = db.prepare("INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)");
    for (const [k, v] of defaults) {
      insertCfg.run(k, v);
    }
  }
  const insertFlag = db.prepare("INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)");
  for (const [flagKey, flagVal] of Object.entries(DEFAULT_VIP_FEATURE_FLAGS)) {
    insertFlag.run(`vip_flag_${flagKey}`, flagVal ? "1" : "0");
  }
  const insertLevel = db.prepare(
    `INSERT OR IGNORE INTO level_configs (id, level, min_exp, title, badge_icon, reward_cosmetic_id, sort_order)
     VALUES (?, ?, ?, ?, ?, ?, ?)`
  );
  for (const lvl of DEFAULT_LEVEL_CONFIGS) {
    insertLevel.run(
      lvl.id,
      lvl.level,
      lvl.minExp,
      lvl.title,
      lvl.badgeIcon,
      lvl.rewardCosmeticId,
      lvl.sortOrder
    );
  }
  const insertVipPlan = db.prepare(
    `INSERT OR IGNORE INTO vip_plans
     (id, slug, name, description, duration_days, price_hearts, tier, badge_label, perks_json, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );
  const defaultVipPlans = [
    {
      id: "vip-7",
      slug: "vip_7_days",
      name: "VIP 7 kun",
      description: "Haftalik elit maqom: maxsus ramka, nik effekti va VIP profil foni.",
      days: 7,
      price: 250,
      tier: "silver",
      badge: "VIP SILVER",
      perks: ["VIP belgi", "Maxsus avatar ramkasi", "Yaltiroq nik effekti", "VIP profil foni"],
      sort: 10
    },
    {
      id: "vip-30",
      slug: "vip_30_days",
      name: "VIP 30 kun",
      description: "Oylik Premium paket: animatsiyali ramkalar, fon va VIP sovg\u2018alar.",
      days: 30,
      price: 800,
      tier: "gold",
      badge: "VIP GOLD",
      perks: ["Barcha VIP ramkalar va animatsiyalar", "Oltin nik shimeri", "VIP sovg\u2018alar yuborish", "Noyob VIP unvonlar"],
      sort: 20
    },
    {
      id: "vip-90",
      slug: "vip_90_days",
      name: "VIP 90 kun",
      description: "Uch oylik Emerald klub maqomi \u2014 maksimal hashamat va tejamkorlik.",
      days: 90,
      price: 2100,
      tier: "emerald",
      badge: "VIP EMERALD",
      perks: ["To\u2018liq VIP bezaklar to\u2018plami", "Animatsiyali profil aurasi", "VIP sovg\u2018alar katalogi", "Cheksiz uslub almashtirish"],
      sort: 30
    },
    {
      id: "vip-365",
      slug: "vip_365_days",
      name: "VIP 365 kun",
      description: "Yillik Obsidian imperator maqomi \u2014 Qora Shahar elitasining oliy belgisi.",
      days: 365,
      price: 7e3,
      tier: "obsidian",
      badge: "VIP OBSIDIAN",
      perks: ["Yillik Obsidian maqom", "Barcha VIP animatsiya va ramkalar", "Oliy VIP unvonlar va bezaklar", "VIP sovg\u2018alar imkoniyati"],
      sort: 40
    }
  ];
  for (const p of defaultVipPlans) {
    insertVipPlan.run(
      p.id,
      p.slug,
      p.name,
      p.description,
      p.days,
      p.price,
      p.tier,
      p.badge,
      JSON.stringify(p.perks),
      p.sort,
      seedNow,
      seedNow
    );
  }
  const insertCosmetic = db.prepare(
    `INSERT OR IGNORE INTO profile_cosmetics
     (id, slug, name, description, category, access_type, required_level, price_hearts, css_class, preview_value, asset_url, is_animated, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?)`
  );
  const starterCosmetics = [
    // Frames
    { id: "cos-frame-default", slug: "frame_default", name: "Klassik hoshiya", description: "Standart toza oltin-kumush ramka.", category: "frame", accessType: "free", reqLvl: 1, price: 0, cssClass: "frame-default", preview: "#94A3B8", animated: 0, sort: 10 },
    { id: "cos-frame-neon-ice", slug: "frame_neon_ice", name: "Neon Muz Ramka", description: "2-darajada ochiladigan moviy neon hoshiya.", category: "frame", accessType: "level", reqLvl: 2, price: 0, cssClass: "frame-neon-ice", preview: "#38BDF8", animated: 1, sort: 20 },
    { id: "cos-frame-royal-plasma", slug: "frame_royal_plasma", name: "Qirollik Plazma", description: "20-daraja afsonalari uchun binafsha-oltin ramka.", category: "frame", accessType: "level", reqLvl: 20, price: 0, cssClass: "frame-royal-plasma", preview: "#A855F7", animated: 1, sort: 30 },
    { id: "cos-frame-vip-gold", slug: "frame_vip_gold_pulse", name: "VIP Oltin Puls", description: "VIP a\u2019zolar uchun jonli oltin nurli ramka.", category: "frame", accessType: "vip", reqLvl: 1, price: 0, cssClass: "frame-vip-gold-pulse", preview: "#E2C58D", animated: 1, sort: 40 },
    { id: "cos-frame-vip-cyber", slug: "frame_vip_cyber_aura", name: "VIP Kiber Aura", description: "Moviy va binafsha aylanma VIP ramka.", category: "frame", accessType: "vip", reqLvl: 1, price: 0, cssClass: "frame-vip-cyber-aura", preview: "#38BDF8", animated: 1, sort: 50 },
    { id: "cos-frame-crown-orbit", slug: "frame_vip_crown_orbit", name: "Toj Orbitasi", description: "\u{1F6AC} evaziga ochiladigan hashamatli ramka.", category: "frame", accessType: "hearts", reqLvl: 1, price: 350, cssClass: "frame-vip-crown-orbit", preview: "#F59E0B", animated: 1, sort: 60 },
    // Backgrounds
    { id: "cos-bg-obsidian", slug: "bg_obsidian", name: "Qora Shahar Tuni", description: "Standart chuqur obsidian profil foni.", category: "background", accessType: "free", reqLvl: 1, price: 0, cssClass: "bg-profile-obsidian", preview: "#0B100E", animated: 0, sort: 10 },
    { id: "cos-bg-cyber-noir", slug: "bg_cyber_noir", name: "Kiber Nuor", description: "5-darajada ochiladigan neon ko\u2018k to\u2018r fon.", category: "background", accessType: "level", reqLvl: 5, price: 0, cssClass: "bg-profile-cyber-noir", preview: "#1D4ED8", animated: 1, sort: 20 },
    { id: "cos-bg-emerald", slug: "bg_emerald_velvet", name: "Zumrad Baxmal", description: "Klub kolleksiyasidagi zumrad gradient fon.", category: "background", accessType: "hearts", reqLvl: 1, price: 300, cssClass: "bg-profile-emerald-velvet", preview: "#10B981", animated: 0, sort: 30 },
    { id: "cos-bg-vip-nebula", slug: "bg_vip_nebula", name: "VIP Tumanlik", description: "Ko\u2018k-binafsha koinot aurasi (VIP).", category: "background", accessType: "vip", reqLvl: 1, price: 0, cssClass: "bg-profile-vip-nebula", preview: "#7C3AED", animated: 1, sort: 40 },
    { id: "cos-bg-vip-royal", slug: "bg_vip_royal_gold", name: "VIP Qirollik Oltini", description: "Oltin zarrachali hashamatli VIP profil foni.", category: "background", accessType: "vip", reqLvl: 1, price: 0, cssClass: "bg-profile-vip-royal-gold", preview: "#E2C58D", animated: 1, sort: 50 },
    // Nick effects
    { id: "cos-nick-standard", slug: "nick_standard", name: "Standart Nik", description: "Oddiy o\u2018qishli oq-krem yozuv.", category: "nick_effect", accessType: "free", reqLvl: 1, price: 0, cssClass: "nick-standard", preview: "#E9E0CE", animated: 0, sort: 10 },
    { id: "cos-nick-cyan-glow", slug: "nick_cyan_glow", name: "Moviy Nur", description: "3-darajada ochiladigan neon ko\u2018k yorug\u2018lik.", category: "nick_effect", accessType: "level", reqLvl: 3, price: 0, cssClass: "nick-cyan-glow", preview: "#38BDF8", animated: 0, sort: 20 },
    { id: "cos-nick-violet-flare", slug: "nick_violet_flare", name: "Binafsha Shu\u2019la", description: "\u{1F6AC} bilan ochiladigan qirollik binafsha rang.", category: "nick_effect", accessType: "hearts", reqLvl: 1, price: 200, cssClass: "nick-violet-flare", preview: "#C084FC", animated: 0, sort: 30 },
    { id: "cos-nick-vip-gold", slug: "nick_vip_gold_shimmer", name: "VIP Oltin Shimer", description: "Harakatlanuvchi oltin nurli nik effekti.", category: "nick_effect", accessType: "vip", reqLvl: 1, price: 0, cssClass: "nick-vip-gold-shimmer", preview: "#FDE68A", animated: 1, sort: 40 },
    { id: "cos-nick-vip-neon", slug: "nick_vip_neon_wave", name: "VIP Neon To\u2018lqin", description: "Ko\u2018k-binafsha to\u2018lqinli VIP nik effekti.", category: "nick_effect", accessType: "vip", reqLvl: 1, price: 0, cssClass: "nick-vip-neon-wave", preview: "#60A5FA", animated: 1, sort: 50 },
    // Titles
    { id: "cos-title-citizen", slug: "title_citizen", name: "Shahar Fuqarosi", description: "Boshlang\u2018ich rasmiy unvon.", category: "title", accessType: "free", reqLvl: 1, price: 0, cssClass: "title-citizen", preview: "Shahar Fuqarosi", animated: 0, sort: 10 },
    { id: "cos-title-master", slug: "title_master", name: "Taktika Ustasi", description: "10-daraja o\u2018yinchilari uchun faxriy unvon.", category: "title", accessType: "level", reqLvl: 10, price: 0, cssClass: "title-master", preview: "Taktika Ustasi", animated: 0, sort: 20 },
    { id: "cos-title-mafia-king", slug: "title_mafia_king", name: "Mafia Qiroli", description: "50-daraja oliy unvoni.", category: "title", accessType: "level", reqLvl: 50, price: 0, cssClass: "title-mafia-king", preview: "Mafia Qiroli", animated: 0, sort: 30 },
    { id: "cos-title-vip-patron", slug: "title_vip_patron", name: "VIP Homiy", description: "VIP a\u2019zolar uchun maxsus unvon.", category: "title", accessType: "vip", reqLvl: 1, price: 0, cssClass: "title-vip-patron", preview: "VIP Homiy", animated: 0, sort: 40 },
    { id: "cos-title-vip-shadow", slug: "title_vip_shadow_lord", name: "Soya Hukmdori", description: "VIP elita unvoni.", category: "title", accessType: "vip", reqLvl: 1, price: 0, cssClass: "title-vip-shadow-lord", preview: "Soya Hukmdori", animated: 0, sort: 50 },
    // Animations
    { id: "cos-anim-none", slug: "anim_none", name: "Animatsiyasiz", description: "Tinch klassik ko\u2018rinish.", category: "animation", accessType: "free", reqLvl: 1, price: 0, cssClass: "anim-none", preview: "\u2014", animated: 0, sort: 10 },
    { id: "cos-anim-soft", slug: "anim_soft_aura", name: "Yumshoq Aura", description: "5-darajada ochiladigan sokin nafas oluvchi nur.", category: "animation", accessType: "level", reqLvl: 5, price: 0, cssClass: "anim-soft-aura", preview: "\u2728", animated: 1, sort: 20 },
    { id: "cos-anim-vip-aurora", slug: "anim_vip_aurora", name: "VIP Aurora", description: "Profil chetlarida ko\u2018k-binafsha shimoliy yog\u2018du.", category: "animation", accessType: "vip", reqLvl: 1, price: 0, cssClass: "anim-vip-aurora", preview: "\u{1F30C}", animated: 1, sort: 30 },
    { id: "cos-anim-vip-particles", slug: "anim_vip_particles", name: "VIP Oltin Uchqun", description: "Profil bo\u2018ylab suzuvchi oltin uchqunlar.", category: "animation", accessType: "vip", reqLvl: 1, price: 0, cssClass: "anim-vip-particles", preview: "\u26A1", animated: 1, sort: 40 },
    // VIP Gifts
    { id: "cos-gift-vip-crown", slug: "gift_vip_crown_card", name: "VIP Oltin Toj", description: "Do\u2018st profiliga yuboriladigan VIP toj sovg\u2018asi.", category: "gift", accessType: "vip", reqLvl: 1, price: 120, cssClass: "gift-vip", preview: "\u{1F451}", animated: 1, sort: 10 },
    { id: "cos-gift-vip-rose", slug: "gift_vip_diamond_rose", name: "Billur Atirgul", description: "VIP a\u2019zolar uchun nafis billur atirgul sovg\u2018asi.", category: "gift", accessType: "vip", reqLvl: 1, price: 250, cssClass: "gift-vip", preview: "\u{1F4A0}", animated: 1, sort: 20 },
    { id: "cos-gift-vip-trophy", slug: "gift_vip_royal_trophy", name: "Imperator Kubogi", description: "Eng oliy VIP sovg\u2018a va profil faxri.", category: "gift", accessType: "vip", reqLvl: 1, price: 500, cssClass: "gift-vip", preview: "\u{1F3C6}", animated: 1, sort: 30 }
  ];
  for (const c of starterCosmetics) {
    insertCosmetic.run(
      c.id,
      c.slug,
      c.name,
      c.description,
      c.category,
      c.accessType,
      c.reqLvl,
      c.price,
      c.cssClass,
      c.preview,
      c.animated,
      c.sort,
      seedNow,
      seedNow
    );
  }
}
function getLevelConfigsFromDb() {
  const rows = db.prepare(
    `SELECT id, level, min_exp as minExp, title, badge_icon as badgeIcon,
              reward_cosmetic_id as rewardCosmeticId, sort_order as sortOrder
       FROM level_configs
       ORDER BY min_exp ASC, level ASC`
  ).all();
  return rows.length > 0 ? rows : DEFAULT_LEVEL_CONFIGS;
}
function getVipFeatureFlagsFromDb() {
  const keys = Object.keys(DEFAULT_VIP_FEATURE_FLAGS);
  const flags = { ...DEFAULT_VIP_FEATURE_FLAGS };
  const stmt = db.prepare("SELECT value FROM app_config WHERE key = ?");
  for (const key of keys) {
    const row = stmt.get(`vip_flag_${key}`);
    if (row) {
      flags[key] = row.value !== "0" && row.value !== "false";
    }
  }
  return flags;
}
function expireUserVipIfNeededSync(row) {
  if (!row.vip_expires_at) return false;
  if (isVipActive(row.vip_expires_at)) return true;
  const isVipCosmetic = (cosmeticId) => {
    if (!cosmeticId) return false;
    const c = db.prepare("SELECT access_type FROM profile_cosmetics WHERE id = ?").get(cosmeticId);
    return c?.access_type === "vip";
  };
  const nextFrame = isVipCosmetic(row.equipped_frame_id) ? null : row.equipped_frame_id ?? null;
  const nextBg = isVipCosmetic(row.equipped_bg_id) ? null : row.equipped_bg_id ?? null;
  const nextNick = isVipCosmetic(row.equipped_nick_effect_id) ? null : row.equipped_nick_effect_id ?? null;
  const nextTitle = isVipCosmetic(row.equipped_title_id) ? null : row.equipped_title_id ?? null;
  const nextAnim = isVipCosmetic(row.equipped_anim_id) ? null : row.equipped_anim_id ?? null;
  db.prepare(
    `UPDATE users
     SET vip_plan_id = NULL,
         vip_tier = NULL,
         vip_expires_at = NULL,
         equipped_frame_id = ?,
         equipped_bg_id = ?,
         equipped_nick_effect_id = ?,
         equipped_title_id = ?,
         equipped_anim_id = ?
     WHERE id = ?`
  ).run(nextFrame, nextBg, nextNick, nextTitle, nextAnim, row.id);
  row.vip_plan_id = null;
  row.vip_tier = null;
  row.vip_expires_at = null;
  row.equipped_frame_id = nextFrame;
  row.equipped_bg_id = nextBg;
  row.equipped_nick_effect_id = nextNick;
  row.equipped_title_id = nextTitle;
  row.equipped_anim_id = nextAnim;
  return false;
}
function resolveCosmeticSummaryForUser(row, vipActive, flags) {
  const fetchActive = (id) => {
    if (!id) return null;
    return db.prepare(
      `SELECT id, name, category, access_type, css_class, preview_value, asset_url, is_animated
         FROM profile_cosmetics
         WHERE id = ? AND is_active = 1`
    ).get(id) ?? null;
  };
  const canUse = (item) => {
    if (!item) return false;
    if (item.access_type === "vip" && !vipActive) return false;
    if (item.access_type === "vip") {
      if (item.category === "frame") {
        if (!flags.avatarFrames) return false;
        if (item.is_animated && !flags.animatedFrames) return false;
      }
      if (item.category === "background" && !flags.profileBackgrounds) return false;
      if (item.category === "nick_effect") {
        if (!flags.nickColors) return false;
        if (item.is_animated && !flags.animatedNickEffects) return false;
      }
      if (item.category === "title" && !flags.vipTitles) return false;
      if (item.category === "animation" && !flags.profileAnimations) return false;
    }
    return true;
  };
  const frame = fetchActive(row.equipped_frame_id);
  const bg = fetchActive(row.equipped_bg_id);
  const nick = fetchActive(row.equipped_nick_effect_id);
  const title = fetchActive(row.equipped_title_id);
  const anim = fetchActive(row.equipped_anim_id);
  return {
    frameClass: canUse(frame) ? frame.css_class || null : null,
    frameAssetUrl: canUse(frame) ? frame.asset_url || null : null,
    frameName: canUse(frame) ? frame.name : null,
    bgClass: canUse(bg) ? bg.css_class || null : null,
    bgAssetUrl: canUse(bg) ? bg.asset_url || null : null,
    bgName: canUse(bg) ? bg.name : null,
    nickClass: canUse(nick) ? nick.css_class || null : null,
    nickName: canUse(nick) ? nick.name : null,
    customTitle: canUse(title) ? title.preview_value || title.name : null,
    animClass: canUse(anim) ? anim.css_class || null : null,
    animName: canUse(anim) ? anim.name : null
  };
}
function getUserItemCount(userId, itemType) {
  const row = db.prepare(
    `SELECT COALESCE(SUM(ui.quantity), 0) as qty
       FROM user_inventory ui
       JOIN shop_products sp ON sp.id = ui.product_id
       WHERE ui.user_id = ? AND sp.item_type = ?`
  ).get(userId, itemType);
  return row?.qty ?? 0;
}
function getUserProtectionCount(userId) {
  return getUserItemCount(userId, "protection");
}
function ensureUserReferralCode(userId) {
  const existing = db.prepare("SELECT referral_code FROM users WHERE id = ?").get(userId);
  if (existing?.referral_code) return existing.referral_code;
  const code = generateUniqueReferralCode();
  db.prepare("UPDATE users SET referral_code = ? WHERE id = ?").run(code, userId);
  return code;
}
function mapUserRow(row) {
  const vipActive = expireUserVipIfNeededSync(row);
  const levels = getLevelConfigsFromDb();
  const flags = getVipFeatureFlagsFromDb();
  const expSummary = resolveLevelFromExp(row.exp ?? 0, levels);
  const vipPlanRow = vipActive && row.vip_plan_id ? db.prepare("SELECT name FROM vip_plans WHERE id = ?").get(row.vip_plan_id) : void 0;
  const cosmetics = resolveCosmeticSummaryForUser(row, vipActive, flags);
  return {
    id: row.id,
    displayName: row.display_name?.trim() ? row.display_name : row.username,
    username: row.username,
    email: row.email ?? null,
    avatarId: row.avatar_id,
    avatarUrl: row.avatar_url ?? null,
    role: row.role,
    hearts: row.hearts,
    freeGamesLeft: row.free_games_left,
    rating: row.rating,
    gamesPlayed: row.games_played,
    wins: row.wins,
    losses: row.losses,
    telegramId: row.telegram_id,
    telegramLinked: Boolean(row.telegram_id),
    languageCode: row.language_code ?? null,
    mutedUntil: row.muted_until ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at ?? null,
    lastLoginAt: row.last_login_at ?? null,
    referralCode: row.referral_code ?? void 0,
    protectionCount: getUserItemCount(row.id, "protection"),
    documentsCount: getUserItemCount(row.id, "documents"),
    activeRoleCount: getUserItemCount(row.id, "active_role"),
    equippedTableTheme: row.equipped_table_theme || "classic-emerald",
    exp: expSummary.exp,
    level: expSummary.level,
    levelTitle: expSummary.title,
    levelBadgeIcon: expSummary.badgeIcon,
    nextLevel: expSummary.nextLevel,
    nextLevelExp: expSummary.nextLevelMinExp,
    expIntoLevel: expSummary.expIntoLevel,
    expNeededForNext: expSummary.expNeededForNext,
    expProgressPercent: expSummary.progressPercent,
    winStreak: row.win_streak ?? 0,
    bestWinStreak: row.best_win_streak ?? 0,
    isVip: vipActive,
    vipTier: vipActive ? row.vip_tier || "gold" : null,
    vipPlanId: vipActive ? row.vip_plan_id ?? null : null,
    vipPlanName: vipActive ? vipPlanRow?.name ?? (row.vip_tier ? `VIP ${row.vip_tier}` : "VIP Premium") : null,
    vipExpiresAt: vipActive ? row.vip_expires_at ?? null : null,
    vipFeatureFlags: flags,
    equippedFrameId: row.equipped_frame_id ?? null,
    equippedBgId: row.equipped_bg_id ?? null,
    equippedNickEffectId: row.equipped_nick_effect_id ?? null,
    equippedTitleId: row.equipped_title_id ?? null,
    equippedAnimId: row.equipped_anim_id ?? null,
    cosmetics
  };
}
function getUserById(id) {
  return db.prepare("SELECT * FROM users WHERE id = ?").get(id);
}
function getUserByUsername(username) {
  return db.prepare("SELECT * FROM users WHERE username = ?").get(username);
}
function getUserByEmail(email) {
  return db.prepare("SELECT * FROM users WHERE email = ? COLLATE NOCASE").get(email.trim());
}
function getUserByTelegramId(telegramId) {
  const clean = typeof telegramId === "string" ? telegramId.trim() : String(telegramId ?? "").trim();
  if (!clean) return void 0;
  return db.prepare("SELECT * FROM users WHERE telegram_id = ?").get(clean);
}
function countUsers() {
  const row = db.prepare("SELECT COUNT(*) as count FROM users").get();
  return row.count;
}
function updateUserProfileInfo(userId, updates) {
  const current = getUserById(userId);
  if (!current) return null;
  const nextUsername = updates.username !== void 0 ? updates.username : current.username;
  const displayMirroredUsername = !current.display_name?.trim() || current.display_name.trim() === current.username;
  const nextDisplayName = updates.displayName !== void 0 ? updates.displayName.trim() : updates.username !== void 0 && displayMirroredUsername ? nextUsername : current.display_name;
  const nextEmail = updates.email !== void 0 ? updates.email : current.email;
  const nextAvatarId = updates.avatarId !== void 0 ? updates.avatarId : current.avatar_id;
  const nextAvatarUrl = updates.avatarUrl !== void 0 ? updates.avatarUrl : current.avatar_url;
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    "UPDATE users SET username = ?, display_name = ?, email = ?, avatar_id = ?, avatar_url = ?, updated_at = ? WHERE id = ?"
  ).run(nextUsername, nextDisplayName, nextEmail, nextAvatarId, nextAvatarUrl, updatedAt, userId);
  const updated = getUserById(userId);
  return updated ? mapUserRow(updated) : null;
}
function changeUserUsernameAtomic(userId, rawUsername) {
  const check = validateCustomUsername(rawUsername);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  const desired = check.username;
  const tx = db.transaction(() => {
    const current = getUserById(userId);
    if (!current) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    if (current.username === desired) {
      return { ok: true, user: mapUserRow(current), changed: false };
    }
    const existing = getUserByUsername(desired);
    if (existing && existing.id !== userId) {
      return {
        ok: false,
        error: "Bu username allaqachon band. Boshqa username tanlang."
      };
    }
    const displayMirroredUsername = !current.display_name?.trim() || current.display_name.trim() === current.username;
    const nextDisplayName = displayMirroredUsername ? desired : current.display_name;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      "UPDATE users SET username = ?, display_name = ?, updated_at = ? WHERE id = ?"
    ).run(desired, nextDisplayName, now, userId);
    const updated = getUserById(userId);
    return { ok: true, user: mapUserRow(updated), changed: true };
  });
  try {
    return tx.immediate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint/i.test(msg)) {
      return {
        ok: false,
        error: "Bu username allaqachon band. Boshqa username tanlang."
      };
    }
    throw err;
  }
}
function isUserCurrentlyBanned(row) {
  if (!row.is_banned) return false;
  if (row.banned_until && row.banned_until <= Date.now()) {
    db.prepare(
      "UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE id = ?"
    ).run((/* @__PURE__ */ new Date()).toISOString(), row.id);
    row.is_banned = 0;
    row.ban_reason = null;
    row.banned_until = null;
    return false;
  }
  return true;
}
function clearExpiredBans() {
  db.prepare(
    "UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE is_banned = 1 AND banned_until IS NOT NULL AND banned_until <= ?"
  ).run((/* @__PURE__ */ new Date()).toISOString(), Date.now());
}
function setUserBanned(userId, params) {
  const target = getUserById(userId);
  if (!target) return null;
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  if (!params.isBanned) {
    db.prepare(
      "UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE id = ?"
    ).run(nowIso, userId);
  } else {
    const cleanReason = typeof params.reason === "string" && params.reason.trim() ? params.reason.trim().slice(0, 200) : "Qoidabuzarlik";
    const duration = typeof params.durationMinutes === "number" && Number.isFinite(params.durationMinutes) && params.durationMinutes > 0 ? Math.min(Math.trunc(params.durationMinutes), 525600) : null;
    const bannedUntil = duration ? Date.now() + duration * 6e4 : null;
    db.prepare(
      "UPDATE users SET is_banned = 1, ban_reason = ?, banned_until = ?, updated_at = ? WHERE id = ?"
    ).run(cleanReason, bannedUntil, nowIso, userId);
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  }
  const updated = getUserById(userId);
  return updated ? mapAdminUserRow(updated) : null;
}
function setUserMuted(userId, mutedUntil, reason = null) {
  const cleanReason = mutedUntil && typeof reason === "string" && reason.trim() ? reason.trim().slice(0, 200) : null;
  db.prepare("UPDATE users SET muted_until = ?, mute_reason = ?, updated_at = ? WHERE id = ?").run(
    mutedUntil,
    cleanReason,
    (/* @__PURE__ */ new Date()).toISOString(),
    userId
  );
  const updated = getUserById(userId);
  return updated ? mapUserRow(updated) : null;
}
function mapAdminUserRow(row, includeTelegramPii = false) {
  const isBanned = isUserCurrentlyBanned(row);
  const vipActive = expireUserVipIfNeededSync(row);
  const levels = getLevelConfigsFromDb();
  const expSummary = resolveLevelFromExp(row.exp ?? 0, levels);
  const vipPlanRow = vipActive && row.vip_plan_id ? db.prepare("SELECT name FROM vip_plans WHERE id = ?").get(row.vip_plan_id) : void 0;
  return {
    id: row.id,
    displayName: row.display_name?.trim() ? row.display_name : row.username,
    username: row.username,
    email: row.email ?? null,
    avatarId: row.avatar_id,
    avatarUrl: row.avatar_url ?? null,
    telegramId: includeTelegramPii ? row.telegram_id ?? null : null,
    telegramUsername: includeTelegramPii ? row.telegram_username ?? null : null,
    telegramLinked: Boolean(row.telegram_id),
    role: row.role,
    hearts: row.hearts,
    freeGamesLeft: row.free_games_left,
    rating: row.rating,
    gamesPlayed: row.games_played,
    wins: row.wins,
    losses: row.losses,
    isBanned,
    banReason: isBanned ? row.ban_reason ?? null : null,
    bannedUntil: isBanned ? row.banned_until ?? null : null,
    mutedUntil: row.muted_until && row.muted_until > Date.now() ? row.muted_until : null,
    muteReason: row.muted_until && row.muted_until > Date.now() ? row.mute_reason ?? null : null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at ?? null,
    exp: expSummary.exp,
    level: expSummary.level,
    levelTitle: expSummary.title,
    winStreak: row.win_streak ?? 0,
    isVip: vipActive,
    vipTier: vipActive ? row.vip_tier || "gold" : null,
    vipPlanName: vipActive ? vipPlanRow?.name ?? (row.vip_tier ? `VIP ${row.vip_tier}` : "VIP") : null,
    vipExpiresAt: vipActive ? row.vip_expires_at ?? null : null
  };
}
function getUserTransactions(userId, limit = 40) {
  return db.prepare(
    "SELECT id, amount, reason, match_id as matchId, created_at as createdAt FROM heart_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?"
  ).all(userId, limit);
}
function getUserMatchHistory(userId, limit = 30) {
  const rows = db.prepare(
    `SELECT
         mp.match_id as matchId,
         m.room_name as roomName,
         mp.role as role,
         m.winner_team as winnerTeam,
         mp.is_winner as isWinner,
         mp.survived as survived,
         mp.entry_fee_paid as entryFeePaid,
         mp.hearts_delta as heartsDelta,
         mp.rating_delta as ratingDelta,
         m.ended_at as endedAt
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.user_id = ?
       ORDER BY m.ended_at DESC
       LIMIT ?`
  ).all(userId, limit);
  return rows.map((r) => ({
    ...r,
    isWinner: Boolean(r.isWinner),
    survived: Boolean(r.survived)
  }));
}
function createNotification(userId, type, title, body) {
  const notif = {
    id: crypto2.randomUUID(),
    type,
    title,
    body,
    isRead: false,
    createdAt: (/* @__PURE__ */ new Date()).toISOString()
  };
  db.prepare(
    "INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
  ).run(notif.id, userId, type, title, body, notif.createdAt);
  return notif;
}
function getUserNotifications(userId, limit = 30) {
  const rows = db.prepare(
    "SELECT id, type, title, body, is_read as isRead, created_at as createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?"
  ).all(userId, limit);
  return rows.map((r) => ({ ...r, isRead: Boolean(r.isRead) }));
}
function markNotificationRead(userId, notificationId) {
  db.prepare("UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?").run(
    notificationId,
    userId
  );
}
function markAllNotificationsRead(userId) {
  db.prepare("UPDATE notifications SET is_read = 1 WHERE user_id = ?").run(userId);
}
function recordCompletedMatch(params) {
  const tx = db.transaction(() => {
    const levelUps = [];
    const existingMatch = db.prepare("SELECT id FROM matches WHERE id = ?").get(params.matchId);
    if (existingMatch) {
      return { levelUps };
    }
    db.prepare(
      "INSERT INTO matches (id, room_name, winner_team, player_count, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)"
    ).run(
      params.matchId,
      params.roomName,
      params.winnerTeam,
      params.playerCount,
      params.startedAt,
      params.endedAt
    );
    const levels = getLevelConfigsFromDb();
    for (const outcome of params.outcomes) {
      if (outcome.isBot) continue;
      db.prepare(
        `INSERT INTO match_players
          (match_id, user_id, role, is_winner, survived, entry_fee_paid, hearts_delta, rating_delta)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      ).run(
        params.matchId,
        outcome.userId,
        outcome.role,
        outcome.isWinner ? 1 : 0,
        outcome.survived ? 1 : 0,
        outcome.entryFeePaid,
        outcome.heartsDelta,
        outcome.ratingDelta
      );
      const user = getUserById(outcome.userId);
      if (!user) continue;
      const oldExp = Math.max(0, user.exp ?? 0);
      const oldProgress = resolveLevelFromExp(oldExp, levels);
      const expGain = outcome.isWinner && !outcome.forfeited && params.winnerTeam !== "draw" ? Math.max(0, Math.trunc(outcome.expDelta ?? 0)) : 0;
      const nextExp = oldExp + expGain;
      const newProgress = resolveLevelFromExp(nextExp, levels);
      const nextRating = Math.max(100, user.rating + outcome.ratingDelta);
      const nextWins = user.wins + (outcome.isWinner ? 1 : 0);
      const nextLosses = user.losses + (!outcome.isWinner && params.winnerTeam !== "draw" ? 1 : 0);
      const nextStreak = params.winnerTeam === "draw" ? user.win_streak ?? 0 : outcome.isWinner && !outcome.forfeited ? (user.win_streak ?? 0) + 1 : 0;
      const nextBestStreak = Math.max(user.best_win_streak ?? 0, nextStreak);
      db.prepare(
        `UPDATE users
         SET hearts = hearts + ?,
             rating = ?,
             games_played = games_played + 1,
             wins = ?,
             losses = ?,
             exp = ?,
             level = ?,
             win_streak = ?,
             best_win_streak = ?
         WHERE id = ?`
      ).run(
        outcome.heartsDelta,
        nextRating,
        nextWins,
        nextLosses,
        nextExp,
        newProgress.level,
        nextStreak,
        nextBestStreak,
        outcome.userId
      );
      if (expGain > 0) {
        db.prepare(
          "INSERT OR IGNORE INTO exp_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(
          crypto2.randomUUID(),
          outcome.userId,
          params.matchId,
          expGain,
          `Mafia g\u2018alabasi (+${expGain} EXP)`,
          params.endedAt
        );
      }
      const unlockedCosmetics = [];
      if (newProgress.level > oldProgress.level) {
        const eligibleCosmetics = db.prepare(
          `SELECT id, name, category FROM profile_cosmetics
             WHERE is_active = 1 AND access_type = 'level' AND required_level <= ?`
        ).all(newProgress.level);
        const unlockStmt = db.prepare(
          `INSERT OR IGNORE INTO user_unlocked_cosmetics (user_id, cosmetic_id, source, unlocked_at)
           VALUES (?, ?, 'level_up', ?)`
        );
        for (const c of eligibleCosmetics) {
          const ins = unlockStmt.run(outcome.userId, c.id, params.endedAt);
          if (ins.changes > 0) {
            unlockedCosmetics.push(c);
          }
        }
        levelUps.push({
          userId: outcome.userId,
          oldLevel: oldProgress.level,
          newLevel: newProgress.level,
          newTitle: newProgress.title,
          badgeIcon: newProgress.badgeIcon,
          expGained: expGain,
          totalExp: nextExp,
          unlockedCosmetics
        });
      }
      if (outcome.heartsDelta > 0) {
        const reason = params.winnerTeam === "draw" ? "Durang qaytimi" : outcome.isWinner ? "Mafia g\u2018alabasi mukofoti" : "O\u2018yin qaytimi";
        db.prepare(
          "INSERT OR IGNORE INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)"
        ).run(
          crypto2.randomUUID(),
          outcome.userId,
          params.matchId,
          outcome.heartsDelta,
          reason,
          params.endedAt
        );
      }
      const notifTitle = outcome.forfeited ? `${params.roomName}: O\u2018yindan chiqish` : outcome.isWinner ? `${params.roomName}: G\u2018alaba!` : params.winnerTeam === "draw" ? `${params.roomName}: Durang` : `${params.roomName}: O\u2018yin yakunlandi`;
      const notifBody = outcome.forfeited ? "O\u2018yinni tark etganingiz uchun kirish to\u2018lovi qaytarilmadi." : outcome.isWinner ? `${outcome.heartsDelta > 0 ? `+${outcome.heartsDelta} \u{1F6AC}` : "0 \u{1F6AC}"}${expGain > 0 ? ` \xB7 +${expGain} EXP` : ""} mukofot olindi.` : params.winnerTeam === "draw" ? `Durang \xB7 ${outcome.heartsDelta > 0 ? `+${outcome.heartsDelta} \u{1F6AC}` : "0 \u{1F6AC}"} qaytarildi.` : "Keyingi partiyada omad!";
      db.prepare(
        "INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
      ).run(crypto2.randomUUID(), outcome.userId, outcome.isWinner ? "reward" : "match", notifTitle, notifBody, params.endedAt);
    }
    return { levelUps };
  });
  return tx();
}
function adjustUserHeartsAdmin(userId, amount, reason) {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return null;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const nextHearts = Math.max(0, user.hearts + amount);
    const actualDelta = nextHearts - user.hearts;
    db.prepare("UPDATE users SET hearts = ?, updated_at = ? WHERE id = ?").run(nextHearts, nowIso, userId);
    db.prepare(
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).run(crypto2.randomUUID(), userId, actualDelta, reason, nowIso);
    db.prepare(
      "INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
    ).run(
      crypto2.randomUUID(),
      userId,
      "reward",
      "Balans yangilandi",
      `${actualDelta >= 0 ? `+${actualDelta}` : actualDelta} \u{1F6AC} (${reason})`,
      nowIso
    );
    const updated = getUserById(userId);
    return updated ? mapUserRow(updated) : null;
  });
  return tx();
}
function createReport(params) {
  const id = crypto2.randomUUID();
  const createdAt = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    `INSERT INTO reports (id, room_id, reporter_id, target_user_id, reason, details, status, created_at)
     VALUES (?, ?, ?, ?, ?, ?, 'open', ?)`
  ).run(id, params.roomId, params.reporterId, params.targetUserId, params.reason, params.details, createdAt);
  const reporter = getUserById(params.reporterId);
  const target = getUserById(params.targetUserId);
  return {
    id,
    roomId: params.roomId,
    reporterId: params.reporterId,
    reporterUsername: reporter?.username ?? "Noma\u2019lum",
    targetUserId: params.targetUserId,
    targetUsername: target?.username ?? "Noma\u2019lum",
    reason: params.reason,
    details: params.details,
    status: "open",
    adminNote: null,
    createdAt,
    resolvedAt: null
  };
}
function listReports(limit = 50) {
  return db.prepare(
    `SELECT
         r.id,
         r.room_id as roomId,
         r.reporter_id as reporterId,
         COALESCE(rep.username, 'Noma\u2019lum') as reporterUsername,
         r.target_user_id as targetUserId,
         COALESCE(tgt.username, 'Noma\u2019lum') as targetUsername,
         r.reason,
         r.details,
         r.status,
         r.admin_note as adminNote,
         r.created_at as createdAt,
         r.resolved_at as resolvedAt
       FROM reports r
       LEFT JOIN users rep ON rep.id = r.reporter_id
       LEFT JOIN users tgt ON tgt.id = r.target_user_id
       ORDER BY CASE WHEN r.status = 'open' THEN 0 ELSE 1 END, r.created_at DESC
       LIMIT ?`
  ).all(limit);
}
function resolveReport(reportId, status, adminNote) {
  const res = db.prepare("UPDATE reports SET status = ?, admin_note = ?, resolved_at = ? WHERE id = ?").run(status, adminNote.slice(0, 240), (/* @__PURE__ */ new Date()).toISOString(), reportId);
  return res.changes > 0;
}
function logAdminAction(adminId, action, targetId, details) {
  db.prepare(
    "INSERT INTO admin_audit_logs (id, admin_id, action, target_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)"
  ).run(crypto2.randomUUID(), adminId, action, targetId, details.slice(0, 300), (/* @__PURE__ */ new Date()).toISOString());
}
function getAdminAuditLogs(limit = 50) {
  return db.prepare(
    `SELECT
         l.id,
         l.admin_id as adminId,
         COALESCE(u.username, 'Admin') as adminUsername,
         l.action,
         l.target_id as targetId,
         l.details,
         l.created_at as createdAt
       FROM admin_audit_logs l
       LEFT JOIN users u ON u.id = l.admin_id
       ORDER BY l.created_at DESC
       LIMIT ?`
  ).all(limit);
}
function saveRoomSnapshot(roomId, dataJson) {
  db.prepare(
    "INSERT INTO room_snapshots (room_id, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(room_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at"
  ).run(roomId, dataJson, Date.now());
}
function loadRoomSnapshots() {
  return db.prepare("SELECT room_id as roomId, data_json as dataJson, updated_at as updatedAt FROM room_snapshots").all();
}
function deleteRoomSnapshot(roomId) {
  db.prepare("DELETE FROM room_snapshots WHERE room_id = ?").run(roomId);
}
function getPublicPlatformStats(activeRoomsCount, onlinePlayersCount) {
  const totalPlayers = countUsers();
  const totalMatches = db.prepare("SELECT COUNT(*) as c FROM matches").get().c;
  return {
    totalPlayers,
    totalMatches,
    activeRooms: activeRoomsCount,
    onlinePlayers: onlinePlayersCount
  };
}
function getAppConfig(key) {
  const row = db.prepare("SELECT value FROM app_config WHERE key = ?").get(key);
  return row ? row.value : null;
}
function setAppConfig(key, value) {
  db.prepare(
    "INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value"
  ).run(key, value);
}
function getPlatformNumericConfig(key, fallback) {
  const raw = getAppConfig(key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}
function listAdminUsersPaginated(params) {
  clearExpiredBans();
  const includeTelegramPii = Boolean(params.includeTelegramPii);
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 20)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const where = [];
  const args = [];
  const q = (params.search || "").trim();
  if (q) {
    const like = `%${q}%`;
    if (includeTelegramPii) {
      where.push(
        "(username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE OR COALESCE(email, '') LIKE ? COLLATE NOCASE OR COALESCE(telegram_id, '') LIKE ? OR COALESCE(telegram_username, '') LIKE ? COLLATE NOCASE)"
      );
      args.push(like, like, like, like, like);
    } else {
      where.push(
        "(username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE OR COALESCE(email, '') LIKE ? COLLATE NOCASE)"
      );
      args.push(like, like, like);
    }
  }
  const status = params.status || "all";
  if (status === "active") {
    where.push("is_banned = 0");
  } else if (status === "banned") {
    where.push("is_banned = 1");
  } else if (status === "muted") {
    where.push("muted_until IS NOT NULL AND muted_until > ?");
    args.push(Date.now());
  } else if (status === "admin") {
    where.push("role = 'admin'");
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db.prepare(`SELECT COUNT(*) as c FROM users ${whereSql}`).get(...args);
  const total = totalRow.c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;
  const rows = db.prepare(`SELECT * FROM users ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`).all(...args, limit, offset);
  return {
    items: rows.map((r) => mapAdminUserRow(r, includeTelegramPii)),
    total,
    page: safePage,
    limit,
    totalPages
  };
}
function listAdminTransactionsPaginated(params) {
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 25)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const where = [];
  const args = [];
  const q = (params.search || "").trim();
  if (q) {
    const like = `%${q}%`;
    where.push(
      "(COALESCE(u.username, '') LIKE ? COLLATE NOCASE OR COALESCE(u.display_name, '') LIKE ? COLLATE NOCASE OR ht.reason LIKE ? COLLATE NOCASE)"
    );
    args.push(like, like, like);
  }
  if (params.type === "in") {
    where.push("ht.amount > 0");
  } else if (params.type === "out") {
    where.push("ht.amount < 0");
  }
  const whereSql = where.length > 0 ? `WHERE ${where.join(" AND ")}` : "";
  const totalRow = db.prepare(
    `SELECT COUNT(*) as c FROM heart_transactions ht LEFT JOIN users u ON u.id = ht.user_id ${whereSql}`
  ).get(...args);
  const total = totalRow.c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;
  const rows = db.prepare(
    `SELECT
         ht.id,
         ht.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
         ht.match_id as matchId,
         ht.amount,
         ht.reason,
         ht.created_at as createdAt
       FROM heart_transactions ht
       LEFT JOIN users u ON u.id = ht.user_id
       ${whereSql}
       ORDER BY ht.created_at DESC
       LIMIT ? OFFSET ?`
  ).all(...args, limit, offset);
  return {
    items: rows,
    total,
    page: safePage,
    limit,
    totalPages
  };
}
function listModerationRecords() {
  clearExpiredBans();
  const bannedRows = db.prepare("SELECT * FROM users WHERE is_banned = 1 ORDER BY created_at DESC LIMIT 100").all();
  const mutedRows = db.prepare(
    "SELECT * FROM users WHERE muted_until IS NOT NULL AND muted_until > ? ORDER BY muted_until DESC LIMIT 100"
  ).all(Date.now());
  return {
    banned: bannedRows.map((r) => mapAdminUserRow(r, false)),
    muted: mutedRows.map((r) => mapAdminUserRow(r, false))
  };
}
function getAdminMatchLogs(params = {}) {
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 25)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const total = db.prepare("SELECT COUNT(*) as c FROM matches").get().c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;
  const items = db.prepare(
    `SELECT
         id,
         room_name as roomName,
         winner_team as winnerTeam,
         player_count as playerCount,
         started_at as startedAt,
         ended_at as endedAt
       FROM matches
       ORDER BY ended_at DESC
       LIMIT ? OFFSET ?`
  ).all(limit, offset);
  return { items, total, page: safePage, limit, totalPages };
}
function getAdminDashboardData(activeRooms, onlineUsers) {
  clearExpiredBans();
  const totalUsers = countUsers();
  const totalMatches = db.prepare("SELECT COUNT(*) as c FROM matches").get().c;
  const totalHeartsBalance = db.prepare("SELECT COALESCE(SUM(hearts), 0) as s FROM users").get().s;
  const totalHeartsVolume = db.prepare("SELECT COALESCE(SUM(ABS(amount)), 0) as s FROM heart_transactions").get().s;
  const openReports = db.prepare("SELECT COUNT(*) as c FROM reports WHERE status = 'open'").get().c;
  const now = /* @__PURE__ */ new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayIso = startOfToday.toISOString();
  const todayMatches = db.prepare("SELECT COUNT(*) as c FROM matches WHERE ended_at >= ?").get(todayIso).c;
  const newUsersToday = db.prepare("SELECT COUNT(*) as c FROM users WHERE created_at >= ?").get(todayIso).c;
  const activeGames = activeRooms.filter(
    (r) => r.phase !== "lobby" && r.phase !== "countdown" && r.phase !== "ended"
  ).length;
  const dailyChart = [];
  for (let i = 6; i >= 0; i--) {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
    const mCount = db.prepare("SELECT COUNT(*) as c FROM matches WHERE ended_at >= ? AND ended_at < ?").get(dayStart.toISOString(), dayEnd.toISOString()).c;
    const uCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?").get(dayStart.toISOString(), dayEnd.toISOString()).c;
    const label = `${String(dayStart.getDate()).padStart(2, "0")}.${String(dayStart.getMonth() + 1).padStart(2, "0")}`;
    dailyChart.push({ label, matches: mCount, users: uCount });
  }
  const weeklyChart = [];
  for (let w = 3; w >= 0; w--) {
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (w + 1) * 7 + 1);
    const weekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - w * 7 + 1);
    const mCount = db.prepare("SELECT COUNT(*) as c FROM matches WHERE ended_at >= ? AND ended_at < ?").get(weekStart.toISOString(), weekEnd.toISOString()).c;
    const uCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?").get(weekStart.toISOString(), weekEnd.toISOString()).c;
    weeklyChart.push({ label: `${4 - w}-hafta`, matches: mCount, users: uCount });
  }
  return {
    stats: {
      totalUsers,
      onlineUsers,
      activeRooms: activeRooms.length,
      activeGames,
      todayMatches,
      totalMatches,
      totalHeartsVolume,
      totalHeartsBalance,
      newUsersToday,
      openReports
    },
    dailyChart,
    weeklyChart,
    recentAuditLogs: getAdminAuditLogs(12),
    activeRooms
  };
}
function parseTelegramIdList(raw) {
  if (!raw || typeof raw !== "string") return [];
  const seen = /* @__PURE__ */ new Set();
  const out = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (/^\d{4,20}$/.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}
function getEnvAdminTelegramIds() {
  return parseTelegramIdList(process.env.ADMIN_TELEGRAM_IDS);
}
function getDbAdminTelegramIds() {
  return parseTelegramIdList(getAppConfig("admin_telegram_ids"));
}
function getAllAdminTelegramIds() {
  const combined = /* @__PURE__ */ new Set([
    ...getEnvAdminTelegramIds(),
    ...getDbAdminTelegramIds()
  ]);
  return Array.from(combined);
}
function setDbAdminTelegramIds(ids) {
  const clean = parseTelegramIdList(ids.join(","));
  setAppConfig("admin_telegram_ids", clean.join(","));
  for (const tgId of clean) {
    db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE telegram_id = ? AND role != 'admin'").run(
      (/* @__PURE__ */ new Date()).toISOString(),
      tgId
    );
  }
  return getDbAdminTelegramIds();
}
function getWinterThemeSettings() {
  const enabled = getAppConfig("winter_theme_enabled") === "1";
  const snowRaw = getAppConfig("winter_snow_enabled");
  const snowEnabled = snowRaw === null || snowRaw === "" ? true : snowRaw === "1";
  const intensityRaw = getAppConfig("winter_snow_intensity");
  const snowIntensity = intensityRaw === "low" || intensityRaw === "high" ? intensityRaw : "medium";
  return { enabled, snowEnabled, snowIntensity };
}
function updateWinterThemeSettings(updates) {
  if (typeof updates.enabled === "boolean") {
    setAppConfig("winter_theme_enabled", updates.enabled ? "1" : "0");
  }
  if (typeof updates.snowEnabled === "boolean") {
    setAppConfig("winter_snow_enabled", updates.snowEnabled ? "1" : "0");
  }
  if (updates.snowIntensity === "low" || updates.snowIntensity === "medium" || updates.snowIntensity === "high") {
    setAppConfig("winter_snow_intensity", updates.snowIntensity);
  }
  return getWinterThemeSettings();
}
function sanitizeTelegramChannelUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith("@")) {
    const slug = trimmed.slice(1).trim();
    return /^[a-zA-Z0-9_]{4,64}$/.test(slug) ? `https://t.me/${slug}` : null;
  }
  const withScheme = /^(t\.me|telegram\.me)\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== "https:") return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== "t.me" && host !== "telegram.me") return null;
    const pathClean = parsed.pathname.replace(/\/+$/, "");
    if (!pathClean || pathClean === "/") return null;
    if (!/^\/(\+[a-zA-Z0-9_-]{6,}|joinchat\/[a-zA-Z0-9_-]{6,}|[a-zA-Z0-9_]{4,64}(\/\d+)?)$/.test(pathClean)) {
      return null;
    }
    return `https://t.me${pathClean}`;
  } catch {
    return null;
  }
}
function listNewsItems(includeUnpublished = false, limit = 50) {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = includeUnpublished ? db.prepare("SELECT * FROM news_items ORDER BY created_at DESC LIMIT ?").all(safeLimit) : db.prepare("SELECT * FROM news_items WHERE is_published = 1 ORDER BY created_at DESC LIMIT ?").all(safeLimit);
  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    channelUrl: r.channel_url ?? null,
    isPublished: Boolean(r.is_published),
    createdAt: r.created_at,
    updatedAt: r.updated_at
  }));
}
function createNewsItem(params) {
  const title = params.title.trim().slice(0, 120);
  const body = params.body.trim().slice(0, 2e3);
  if (title.length < 2) {
    return { ok: false, error: "Yangilik sarlavhasi kamida 2 ta belgi bo\u2018lsin." };
  }
  if (body.length < 3) {
    return { ok: false, error: "Yangilik matni kamida 3 ta belgi bo\u2018lsin." };
  }
  let safeChannelUrl = null;
  if (typeof params.channelUrl === "string" && params.channelUrl.trim()) {
    safeChannelUrl = sanitizeTelegramChannelUrl(params.channelUrl);
    if (!safeChannelUrl) {
      return {
        ok: false,
        error: "Kanal havolasi noto\u2018g\u2018ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews"
      };
    }
  }
  const id = crypto2.randomUUID();
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const isPublished = params.isPublished === false ? 0 : 1;
  db.prepare(
    `INSERT INTO news_items (id, title, body, channel_url, is_published, created_by, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, title, body, safeChannelUrl, isPublished, params.createdBy ?? null, now, now);
  return {
    ok: true,
    item: {
      id,
      title,
      body,
      channelUrl: safeChannelUrl,
      isPublished: Boolean(isPublished),
      createdAt: now,
      updatedAt: now
    }
  };
}
function updateNewsItem(newsId, params) {
  const existing = db.prepare("SELECT * FROM news_items WHERE id = ?").get(newsId);
  if (!existing) return { ok: false, error: "Yangilik topilmadi." };
  const title = params.title !== void 0 ? params.title.trim().slice(0, 120) : existing.title;
  const body = params.body !== void 0 ? params.body.trim().slice(0, 2e3) : existing.body;
  if (title.length < 2) return { ok: false, error: "Sarlavha kamida 2 ta belgi bo\u2018lsin." };
  if (body.length < 3) return { ok: false, error: "Matn kamida 3 ta belgi bo\u2018lsin." };
  let channelUrl = existing.channel_url;
  if (params.channelUrl !== void 0) {
    if (!params.channelUrl || !params.channelUrl.trim()) {
      channelUrl = null;
    } else {
      const sanitized = sanitizeTelegramChannelUrl(params.channelUrl);
      if (!sanitized) {
        return {
          ok: false,
          error: "Kanal havolasi noto\u2018g\u2018ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews"
        };
      }
      channelUrl = sanitized;
    }
  }
  const isPublished = params.isPublished !== void 0 ? params.isPublished ? 1 : 0 : existing.is_published;
  const updatedAt = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    "UPDATE news_items SET title = ?, body = ?, channel_url = ?, is_published = ?, updated_at = ? WHERE id = ?"
  ).run(title, body, channelUrl, isPublished, updatedAt, newsId);
  return {
    ok: true,
    item: {
      id: newsId,
      title,
      body,
      channelUrl,
      isPublished: Boolean(isPublished),
      createdAt: existing.created_at,
      updatedAt
    }
  };
}
function deleteNewsItem(newsId) {
  const res = db.prepare("DELETE FROM news_items WHERE id = ?").run(newsId);
  return res.changes > 0;
}
function deleteReport(reportId) {
  const res = db.prepare("DELETE FROM reports WHERE id = ?").run(reportId);
  return res.changes > 0;
}
function deleteMatchLog(matchId) {
  const res = db.prepare("DELETE FROM matches WHERE id = ?").run(matchId);
  return res.changes > 0;
}
function listTelegramReachableChatIds() {
  const rows = db.prepare(
    "SELECT telegram_id FROM users WHERE is_banned = 0 AND telegram_id IS NOT NULL AND telegram_id != '' AND id NOT LIKE 'bot-%'"
  ).all();
  return rows.map((r) => r.telegram_id).filter((id) => /^\d+$/.test(id));
}
function adminCreateOrPromoteUser(params) {
  const tgId = params.telegramId.trim();
  if (!/^\d{4,20}$/.test(tgId)) {
    return { ok: false, error: "Telegram ID 4\u201320 ta raqamdan iborat bo\u2018lishi kerak." };
  }
  const nextRole = params.role === "admin" ? "admin" : "user";
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const existing = getUserByTelegramId(tgId);
  if (existing) {
    const cleanDisplay = typeof params.displayName === "string" && params.displayName.trim().length >= 2 ? params.displayName.trim().slice(0, 36) : existing.display_name;
    const nextHearts = params.hearts !== void 0 && Number.isFinite(Number(params.hearts)) ? Math.max(0, Math.min(1e6, Math.trunc(Number(params.hearts)))) : existing.hearts;
    const nextFreeGames = params.freeGamesLeft !== void 0 && Number.isFinite(Number(params.freeGamesLeft)) ? Math.max(0, Math.min(1e3, Math.trunc(Number(params.freeGamesLeft)))) : existing.free_games_left;
    const nextRating = params.rating !== void 0 && Number.isFinite(Number(params.rating)) ? Math.max(100, Math.min(1e5, Math.trunc(Number(params.rating)))) : existing.rating;
    db.prepare(
      "UPDATE users SET display_name = ?, role = ?, hearts = ?, free_games_left = ?, rating = ?, updated_at = ? WHERE id = ?"
    ).run(cleanDisplay, nextRole, nextHearts, nextFreeGames, nextRating, now, existing.id);
    const updated = getUserById(existing.id);
    return { ok: true, user: mapAdminUserRow(updated), created: false };
  }
  let username;
  if (typeof params.username === "string" && params.username.trim()) {
    const check = validateCustomUsername(params.username);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    if (getUserByUsername(check.username)) {
      return { ok: false, error: "Bu username allaqachon band. Boshqa username tanlang." };
    }
    username = check.username;
  } else {
    username = generateRandomGameUsername((cand) => Boolean(getUserByUsername(cand)));
  }
  const displayName = typeof params.displayName === "string" && params.displayName.trim().length >= 2 ? params.displayName.trim().slice(0, 36) : username;
  const hearts = params.hearts !== void 0 && Number.isFinite(Number(params.hearts)) ? Math.max(0, Math.min(1e6, Math.trunc(Number(params.hearts)))) : 50;
  const freeGamesLeft = params.freeGamesLeft !== void 0 && Number.isFinite(Number(params.freeGamesLeft)) ? Math.max(0, Math.min(1e3, Math.trunc(Number(params.freeGamesLeft)))) : 3;
  const rating = params.rating !== void 0 && Number.isFinite(Number(params.rating)) ? Math.max(100, Math.min(1e5, Math.trunc(Number(params.rating)))) : 1e3;
  const id = crypto2.randomUUID();
  const refCode = generateUniqueReferralCode();
  db.prepare(
    `INSERT INTO users (
       id, display_name, username, telegram_id, avatar_id, role,
       hearts, free_games_left, rating, games_played, wins, losses,
       is_banned, created_at, updated_at, referral_code
     ) VALUES (?, ?, ?, ?, 'gentleman', ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
  ).run(id, displayName, username, tgId, nextRole, hearts, freeGamesLeft, rating, now, now, refCode);
  const created = getUserById(id);
  return { ok: true, user: mapAdminUserRow(created), created: true };
}
function adminUpdateUser(targetUserId, actingAdminId, updates) {
  const tx = db.transaction(() => {
    const target = getUserById(targetUserId);
    if (!target) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    let nextDisplay = target.display_name;
    if (updates.displayName !== void 0) {
      const clean = updates.displayName.trim().slice(0, 36);
      if (clean.length < 2) {
        return { ok: false, error: "Ism kamida 2 ta belgi bo\u2018lsin." };
      }
      nextDisplay = clean;
    }
    let nextUsername = target.username;
    if (updates.username !== void 0) {
      const check = validateCustomUsername(updates.username);
      if (!check.ok) {
        return { ok: false, error: check.error };
      }
      const existingU = getUserByUsername(check.username);
      if (existingU && existingU.id !== targetUserId) {
        return { ok: false, error: "Bu username boshqa foydalanuvchida band." };
      }
      nextUsername = check.username;
    }
    let nextRole = target.role;
    if (updates.role !== void 0) {
      nextRole = updates.role === "admin" ? "admin" : "user";
      if (targetUserId === actingAdminId && nextRole !== "admin") {
        return { ok: false, error: "O\u2018zingizning admin huquqingizni olib tashlay olmaysiz." };
      }
      if (target.role === "admin" && nextRole !== "admin") {
        const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
        if (adminCount <= 1) {
          return { ok: false, error: "Kamida bitta administrator qolishi shart." };
        }
      }
    }
    let nextTelegramId = target.telegram_id;
    if (updates.telegramId !== void 0) {
      const trimmed = typeof updates.telegramId === "string" ? updates.telegramId.trim() : "";
      if (!trimmed) {
        nextTelegramId = null;
      } else if (!/^\d{4,20}$/.test(trimmed)) {
        return { ok: false, error: "Telegram ID faqat 4\u201320 ta raqamdan iborat bo\u2018lsin." };
      } else {
        const owner = getUserByTelegramId(trimmed);
        if (owner && owner.id !== targetUserId) {
          return { ok: false, error: "Bu Telegram ID boshqa hisobga ulangan." };
        }
        nextTelegramId = trimmed;
      }
    }
    let nextHearts = target.hearts;
    if (updates.hearts !== void 0) {
      const val = Math.trunc(Number(updates.hearts));
      if (!Number.isFinite(val) || val < 0 || val > 1e6) {
        return { ok: false, error: "Balans (\u{1F6AC}) 0 dan 1 000 000 gacha bo\u2018lishi kerak." };
      }
      nextHearts = val;
    }
    let nextFreeGames = target.free_games_left;
    if (updates.freeGamesLeft !== void 0) {
      const val = Math.trunc(Number(updates.freeGamesLeft));
      if (!Number.isFinite(val) || val < 0 || val > 1e3) {
        return { ok: false, error: "Bepul o\u2018yinlar 0 dan 1000 gacha bo\u2018lishi kerak." };
      }
      nextFreeGames = val;
    }
    let nextRating = target.rating;
    if (updates.rating !== void 0) {
      const val = Math.trunc(Number(updates.rating));
      if (!Number.isFinite(val) || val < 100 || val > 1e5) {
        return { ok: false, error: "Reyting 100 dan 100 000 gacha bo\u2018lishi kerak." };
      }
      nextRating = val;
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE users
       SET display_name = ?,
           username = ?,
           role = ?,
           hearts = ?,
           free_games_left = ?,
           rating = ?,
           telegram_id = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      nextDisplay,
      nextUsername,
      nextRole,
      nextHearts,
      nextFreeGames,
      nextRating,
      nextTelegramId,
      now,
      targetUserId
    );
    const heartsDiff = nextHearts - target.hearts;
    if (heartsDiff !== 0) {
      db.prepare(
        "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
      ).run(crypto2.randomUUID(), targetUserId, heartsDiff, "Admin tomonidan balans tahrirlandi", now);
    }
    const updated = getUserById(targetUserId);
    return { ok: true, user: mapAdminUserRow(updated) };
  });
  return tx.immediate();
}
function adminDeleteUser(targetUserId, actingAdminId) {
  if (targetUserId === actingAdminId) {
    return { ok: false, error: "O\u2018z hisobingizni o\u2018chira olmaysiz." };
  }
  const tx = db.transaction(() => {
    const target = getUserById(targetUserId);
    if (!target) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    if (target.role === "admin") {
      const adminCount = db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get().c;
      if (adminCount <= 1) {
        return { ok: false, error: "Oxirgi administratorni o\u2018chirib bo\u2018lmaydi." };
      }
    }
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(targetUserId);
    db.prepare("DELETE FROM users WHERE id = ?").run(targetUserId);
    return { ok: true, username: target.username };
  });
  return tx.immediate();
}
function migrateExistingUsersToRandomUsernames() {
  const migrationKey = "migration_random_game_usernames_v1";
  if (getAppConfig(migrationKey) === "1") {
    return { migratedCount: 0 };
  }
  const tx = db.transaction(() => {
    const rows = db.prepare("SELECT id, username, display_name FROM users WHERE id NOT LIKE 'bot-%'").all();
    const updateStmt = db.prepare(
      "UPDATE users SET username = ?, display_name = ?, updated_at = ? WHERE id = ?"
    );
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let migratedCount = 0;
    for (const row of rows) {
      if (isAutoGameUsername(row.username)) {
        continue;
      }
      const nextUsername = generateRandomGameUsername((cand) => Boolean(getUserByUsername(cand)));
      updateStmt.run(nextUsername, nextUsername, now, row.id);
      migratedCount += 1;
    }
    setAppConfig(migrationKey, "1");
    return { migratedCount };
  });
  return tx.immediate();
}
migrateExistingUsersToRandomUsernames();
{
  const refMigKey = "migration_referral_reward_20_v1";
  if (getAppConfig(refMigKey) !== "1") {
    const curRefReward = getAppConfig("referral_reward_hearts");
    if (curRefReward === null || curRefReward === "25") {
      setAppConfig("referral_reward_hearts", "20");
    }
    setAppConfig(refMigKey, "1");
  }
}
{
  const cigMigKey = "migration_currency_cig_copy_v1";
  if (getAppConfig(cigMigKey) !== "1") {
    db.transaction(() => {
      db.prepare(
        `UPDATE profile_cosmetics
         SET description = '\u{1F6AC} evaziga ochiladigan hashamatli ramka.'
         WHERE id = 'cos-frame-crown-orbit' AND description LIKE 'Yurakcha%'`
      ).run();
      db.prepare(
        `UPDATE profile_cosmetics
         SET description = '\u{1F6AC} bilan ochiladigan qirollik binafsha rang.'
         WHERE id = 'cos-nick-violet-flare' AND description LIKE 'Yurakcha%'`
      ).run();
      db.prepare(
        `UPDATE notifications
         SET title = REPLACE(title, '\u2764\uFE0F', '\u{1F6AC}'),
             body = REPLACE(body, '\u2764\uFE0F', '\u{1F6AC}')
         WHERE title LIKE '%\u2764\uFE0F%' OR body LIKE '%\u2764\uFE0F%'`
      ).run();
      db.prepare(
        `UPDATE heart_transactions
         SET reason = REPLACE(reason, '\u2764\uFE0F', '\u{1F6AC}')
         WHERE reason LIKE '%\u2764\uFE0F%'`
      ).run();
      db.prepare(
        `UPDATE scheduled_bonuses
         SET title = REPLACE(title, '\u2764\uFE0F', '\u{1F6AC}'),
             message = REPLACE(message, '\u2764\uFE0F', '\u{1F6AC}')
         WHERE title LIKE '%\u2764\uFE0F%' OR message LIKE '%\u2764\uFE0F%'`
      ).run();
      setAppConfig(cigMigKey, "1");
    })();
  }
}
db.exec(`
  CREATE TABLE IF NOT EXISTS stored_assets (
    asset_key TEXT PRIMARY KEY,
    mime_type TEXT NOT NULL,
    data_base64 TEXT NOT NULL,
    updated_at TEXT NOT NULL
  );
`);
function saveStoredAsset(assetKey, mimeType, buffer) {
  const cleanKey = assetKey.replace(/^\/+/, "").trim();
  if (!cleanKey || !buffer || buffer.length === 0) return;
  db.prepare(
    `INSERT INTO stored_assets (asset_key, mime_type, data_base64, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(asset_key) DO UPDATE SET
       mime_type = excluded.mime_type,
       data_base64 = excluded.data_base64,
       updated_at = excluded.updated_at`
  ).run(cleanKey, mimeType, buffer.toString("base64"), (/* @__PURE__ */ new Date()).toISOString());
}
function getStoredAsset(assetKey) {
  const cleanKey = assetKey.replace(/^\/+/, "").trim();
  if (!cleanKey) return null;
  const row = db.prepare("SELECT mime_type, data_base64 FROM stored_assets WHERE asset_key = ?").get(cleanKey);
  if (!row) return null;
  try {
    return {
      mimeType: row.mime_type,
      buffer: Buffer.from(row.data_base64, "base64")
    };
  } catch {
    return null;
  }
}
function deleteStoredAsset(assetKey) {
  const cleanKey = assetKey.replace(/^\/+/, "").trim();
  if (!cleanKey) return;
  db.prepare("DELETE FROM stored_assets WHERE asset_key = ?").run(cleanKey);
}

// server/rateLimit.ts
var RateLimiter = class {
  constructor(maxEntries = 5e3) {
    this.maxEntries = maxEntries;
    this.buckets = /* @__PURE__ */ new Map();
    this.lockouts = /* @__PURE__ */ new Map();
  }
  consume(key, limit, windowMs, now = Date.now()) {
    if (this.buckets.size > this.maxEntries) {
      this.prune(now, windowMs);
    }
    const bucket = this.buckets.get(key) ?? { timestamps: [] };
    const cutoff = now - windowMs;
    bucket.timestamps = bucket.timestamps.filter((ts) => ts > cutoff);
    if (bucket.timestamps.length >= limit) {
      const oldest = bucket.timestamps[0] ?? now;
      const retryAfterSec = Math.max(1, Math.ceil((oldest + windowMs - now) / 1e3));
      this.buckets.set(key, bucket);
      return { allowed: false, remaining: 0, retryAfterSec };
    }
    bucket.timestamps.push(now);
    this.buckets.set(key, bucket);
    return {
      allowed: true,
      remaining: Math.max(0, limit - bucket.timestamps.length),
      retryAfterSec: 0
    };
  }
  checkLoginLockout(accountKey, now = Date.now()) {
    const entry = this.lockouts.get(accountKey.toLowerCase());
    if (!entry) return { locked: false, retryAfterSec: 0 };
    if (entry.lockedUntil > now) {
      return {
        locked: true,
        retryAfterSec: Math.max(1, Math.ceil((entry.lockedUntil - now) / 1e3))
      };
    }
    if (now - entry.firstFailureAt > 15 * 6e4) {
      this.lockouts.delete(accountKey.toLowerCase());
    }
    return { locked: false, retryAfterSec: 0 };
  }
  recordLoginFailure(accountKey, maxFailures = 5, lockoutMs = 10 * 6e4, now = Date.now()) {
    const normalized = accountKey.toLowerCase();
    const existing = this.lockouts.get(normalized);
    if (!existing || now - existing.firstFailureAt > 15 * 6e4) {
      this.lockouts.set(normalized, {
        failures: 1,
        firstFailureAt: now,
        lockedUntil: 0
      });
      return { locked: false, retryAfterSec: 0, attemptsLeft: maxFailures - 1 };
    }
    existing.failures += 1;
    if (existing.failures >= maxFailures) {
      existing.lockedUntil = now + lockoutMs;
      this.lockouts.set(normalized, existing);
      return {
        locked: true,
        retryAfterSec: Math.ceil(lockoutMs / 1e3),
        attemptsLeft: 0
      };
    }
    this.lockouts.set(normalized, existing);
    return {
      locked: false,
      retryAfterSec: 0,
      attemptsLeft: Math.max(0, maxFailures - existing.failures)
    };
  }
  clearLoginFailures(accountKey) {
    this.lockouts.delete(accountKey.toLowerCase());
  }
  prune(now, maxWindowMs) {
    const cutoff = now - Math.max(maxWindowMs, 60 * 6e4);
    for (const [key, bucket] of this.buckets.entries()) {
      const recent = bucket.timestamps.filter((t) => t > cutoff);
      if (recent.length === 0) {
        this.buckets.delete(key);
      } else {
        bucket.timestamps = recent;
      }
    }
  }
};
var sharedRateLimiter = new RateLimiter();
function getClientIp(req) {
  return req.ip || req.socket.remoteAddress || "unknown";
}
function createRateLimitMiddleware(options) {
  return (req, res, next) => {
    const keyPart = options.keyFn ? options.keyFn(req) : getClientIp(req);
    const result = sharedRateLimiter.consume(
      `${options.bucket}:${keyPart}`,
      options.limit,
      options.windowMs
    );
    if (!result.allowed) {
      res.setHeader("Retry-After", String(result.retryAfterSec));
      res.status(429).json({
        error: options.message || `Juda ko\u2018p so\u2018rov yuborildi. ${result.retryAfterSec} soniyadan keyin urinib ko\u2018ring.`
      });
      return;
    }
    next();
  };
}

// server/pgSync.ts
import fs2 from "node:fs";
import path2 from "node:path";
import pg from "pg";
var CATALOG_SEED_TABLES = /* @__PURE__ */ new Set([
  "app_config",
  "gift_catalog",
  "shop_products",
  "vip_plans",
  "level_configs",
  "profile_cosmetics",
  "shop_heart_packages"
]);
var IDENTIFIER_RE = /^[a-zA-Z_][a-zA-Z0-9_]*$/;
function assertIdentifier(ident) {
  if (!IDENTIFIER_RE.test(ident)) {
    throw new Error(`Invalid SQL identifier: ${ident}`);
  }
  return ident;
}
function quoteIdent(ident) {
  return `"${assertIdentifier(ident)}"`;
}
var REQUIRED_PRODUCTION_TABLES = [
  "users",
  "sessions",
  "heart_transactions",
  "exp_transactions",
  "vip_subscriptions",
  "vip_plans",
  "level_configs",
  "matches",
  "match_players",
  "battles",
  "battle_gifts",
  "friendships",
  "friend_requests",
  "notifications",
  "stored_assets",
  "app_config"
];
function resolvePostgresConnectionString(env = process.env) {
  const candidates = [
    env.DATABASE_URL,
    env.POSTGRES_PRISMA_URL,
    env.PRISMA_DATABASE_URL,
    env.NEON_DATABASE_URL,
    env.POSTGRES_URL
  ];
  for (const raw of candidates) {
    if (typeof raw === "string" && raw.trim().length > 0) {
      return raw.trim();
    }
  }
  return null;
}
function isPostgresRequiredInRuntime(env = process.env) {
  if (resolvePostgresConnectionString(env)) {
    return true;
  }
  return env.NODE_ENV === "production" && !env.MAFIA_DB_PATH && env.ALLOW_EPHEMERAL_SQLITE !== "1";
}
function sanitizePostgresTargetForLog(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const dbName = parsed.pathname.replace(/^\/+/, "") || "postgres";
    const host = parsed.hostname || "unknown-host";
    const port = parsed.port ? `:${parsed.port}` : "";
    return `${parsed.protocol}//***@${host}${port}/${dbName}`;
  } catch {
    return "postgresql://***";
  }
}
function buildPostgresSslConfig(connectionString) {
  try {
    const parsed = new URL(connectionString);
    const host = parsed.hostname.toLowerCase();
    const sslMode = parsed.searchParams.get("sslmode")?.toLowerCase() ?? "";
    if (sslMode === "disable" || host === "localhost" || host === "127.0.0.1" || host === "::1") {
      return false;
    }
    return { rejectUnauthorized: false };
  } catch {
    return { rejectUnauthorized: false };
  }
}
function mapSqliteColumnToPgType(sqliteType) {
  const upper = (sqliteType || "").trim().toUpperCase();
  if (upper.includes("INT")) return "BIGINT";
  if (upper.includes("REAL") || upper.includes("FLOA") || upper.includes("DOUB")) {
    return "DOUBLE PRECISION";
  }
  if (upper.includes("BLOB")) return "BYTEA";
  return "TEXT";
}
function getSqliteAppTables(sqliteDb) {
  const rows = sqliteDb.prepare(
    `SELECT name FROM sqlite_master
       WHERE type = 'table'
         AND name NOT LIKE 'sqlite_%'
         AND name NOT LIKE '_pg_%'
       ORDER BY name ASC`
  ).all();
  return rows.map((r) => assertIdentifier(r.name));
}
function getTopologicalTableOrder(sqliteDb) {
  const tables = getSqliteAppTables(sqliteDb);
  const tableSet = new Set(tables);
  const deps = /* @__PURE__ */ new Map();
  const children = /* @__PURE__ */ new Map();
  for (const t of tables) {
    deps.set(t, /* @__PURE__ */ new Set());
    children.set(t, /* @__PURE__ */ new Set());
  }
  for (const t of tables) {
    const fks = sqliteDb.prepare(`PRAGMA foreign_key_list(${quoteIdent(t)})`).all();
    for (const fk of fks) {
      if (fk.table && fk.table !== t && tableSet.has(fk.table)) {
        deps.get(t).add(fk.table);
        children.get(fk.table).add(t);
      }
    }
  }
  const ordered = [];
  const ready = tables.filter((t) => deps.get(t).size === 0).sort();
  while (ready.length > 0) {
    const current = ready.shift();
    ordered.push(current);
    for (const child of children.get(current) ?? []) {
      const childDeps = deps.get(child);
      childDeps.delete(current);
      if (childDeps.size === 0) {
        ready.push(child);
        ready.sort();
      }
    }
  }
  if (ordered.length < tables.length) {
    const seen = new Set(ordered);
    for (const t of tables) {
      if (!seen.has(t)) ordered.push(t);
    }
  }
  return ordered;
}
function readTableSchemas(sqliteDb, orderedTables) {
  const map = /* @__PURE__ */ new Map();
  for (const tbl of orderedTables) {
    const cols = sqliteDb.prepare(`PRAGMA table_info(${quoteIdent(tbl)})`).all();
    const pkCols = cols.filter((c) => c.pk > 0).sort((a, b) => a.pk - b.pk).map((c) => assertIdentifier(c.name));
    if (pkCols.length === 0 && cols.length > 0) {
      pkCols.push(assertIdentifier(cols[0].name));
    }
    map.set(tbl, {
      name: tbl,
      columns: cols.map((c) => ({ ...c, name: assertIdentifier(c.name) })),
      pkColumns: pkCols
    });
  }
  return map;
}
async function ensurePostgresSchema(client, sqliteDb, orderedTables) {
  const schemas = readTableSchemas(sqliteDb, orderedTables);
  for (const tbl of orderedTables) {
    const meta = schemas.get(tbl);
    const colDefs = meta.columns.map((c) => `${quoteIdent(c.name)} ${mapSqliteColumnToPgType(c.type)}`);
    const pkDef = `PRIMARY KEY (${meta.pkColumns.map(quoteIdent).join(", ")})`;
    await client.query(
      `CREATE TABLE IF NOT EXISTS ${quoteIdent(tbl)} (
  ${[...colDefs, pkDef].join(",\n  ")}
)`
    );
    const existingPgColsRes = await client.query(
      `SELECT column_name FROM information_schema.columns WHERE table_schema = current_schema() AND table_name = $1`,
      [tbl]
    );
    const existingPgCols = new Set(existingPgColsRes.rows.map((r) => r.column_name));
    for (const c of meta.columns) {
      if (!existingPgCols.has(c.name)) {
        await client.query(
          `ALTER TABLE ${quoteIdent(tbl)} ADD COLUMN IF NOT EXISTS ${quoteIdent(c.name)} ${mapSqliteColumnToPgType(c.type)}`
        );
      }
    }
  }
  return schemas;
}
function resolveSqliteDefaultValue(col) {
  const rawDefault = col.dflt_value;
  if (rawDefault !== null && rawDefault !== void 0) {
    const trimmed = String(rawDefault).trim();
    if (trimmed === "''") return "";
    const strMatch = /^'(.*)'$/.exec(trimmed);
    if (strMatch) return strMatch[1].replace(/''/g, "'");
    if (/^-?\d+$/.test(trimmed)) return Number(trimmed);
    if (/^-?\d+\.\d+$/.test(trimmed)) return Number(trimmed);
  }
  const upper = (col.type || "").toUpperCase();
  if (upper.includes("INT") || upper.includes("REAL") || upper.includes("FLOA") || upper.includes("DOUB")) {
    return 0;
  }
  return "";
}
function normalizeValueForSqlite(val, col) {
  if (val === void 0 || val === null) {
    return col.notnull === 1 ? resolveSqliteDefaultValue(col) : null;
  }
  if (val instanceof Date) return val.toISOString();
  if (Buffer.isBuffer(val)) return val;
  const upper = (col.type || "").toUpperCase();
  if (upper.includes("INT")) {
    if (typeof val === "number") return Number.isFinite(val) ? Math.trunc(val) : null;
    if (typeof val === "bigint") return Number(val);
    if (typeof val === "string" && /^-?\d+$/.test(val.trim())) {
      const n = Number(val.trim());
      return Number.isSafeInteger(n) ? n : val.trim();
    }
  }
  if (upper.includes("REAL") || upper.includes("FLOA") || upper.includes("DOUB")) {
    if (typeof val === "string" && val.trim() !== "" && !Number.isNaN(Number(val))) {
      return Number(val);
    }
  }
  if (typeof val === "boolean") return val ? 1 : 0;
  return val;
}
function normalizeValueForPg(val, sqliteType) {
  if (val === void 0 || val === null) return null;
  if (typeof val === "bigint") return val.toString();
  const upper = (sqliteType || "").toUpperCase();
  if (upper.includes("INT")) {
    if (typeof val === "boolean") return val ? 1 : 0;
    if (typeof val === "number" && Number.isFinite(val)) return Math.trunc(val);
  }
  return val;
}
async function upsertSqliteRowsIntoPg(client, meta, rows, mode) {
  if (rows.length === 0) return;
  const colNames = meta.columns.map((c) => c.name);
  const quotedCols = colNames.map(quoteIdent).join(", ");
  const quotedPks = meta.pkColumns.map(quoteIdent).join(", ");
  const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
  const conflictClause = mode === "do_nothing" || nonPkCols.length === 0 ? `ON CONFLICT (${quotedPks}) DO NOTHING` : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols.map((c) => `${quoteIdent(c)} = EXCLUDED.${quoteIdent(c)}`).join(", ")}`;
  const chunkSize = Math.max(1, Math.floor(400 / Math.max(1, colNames.length)));
  for (let offset = 0; offset < rows.length; offset += chunkSize) {
    const chunk = rows.slice(offset, offset + chunkSize);
    const values = [];
    const tuples = [];
    for (const row of chunk) {
      const placeholders = [];
      for (const col of meta.columns) {
        values.push(normalizeValueForPg(row[col.name], col.type));
        placeholders.push(`$${values.length}`);
      }
      tuples.push(`(${placeholders.join(", ")})`);
    }
    const sql = `INSERT INTO ${quoteIdent(meta.name)} (${quotedCols}) VALUES ${tuples.join(", ")} ${conflictClause}`;
    await client.query(sql, values);
  }
}
function syncExistingLocalAssetsToStoredAssets() {
  let added = 0;
  const dirs = [
    { dir: AVATARS_DIR, prefix: "avatars" },
    { dir: GIFT_ASSETS_DIR, prefix: "gift-assets" },
    { dir: COSMETIC_ASSETS_DIR, prefix: "cosmetic-assets" }
  ];
  const mimeMap = {
    ".png": "image/png",
    ".jpg": "image/jpeg",
    ".jpeg": "image/jpeg",
    ".webp": "image/webp",
    ".svg": "image/svg+xml",
    ".json": "application/json; charset=utf-8"
  };
  for (const { dir, prefix } of dirs) {
    if (!fs2.existsSync(dir)) continue;
    for (const fileName of fs2.readdirSync(dir)) {
      const fullPath = path2.join(dir, fileName);
      let stat;
      try {
        stat = fs2.statSync(fullPath);
      } catch {
        continue;
      }
      if (!stat.isFile() || stat.size === 0 || stat.size > 2e6) continue;
      const ext = path2.extname(fileName).toLowerCase();
      const mime = mimeMap[ext];
      if (!mime) continue;
      try {
        const buf = fs2.readFileSync(fullPath);
        saveStoredAsset(`${prefix}/${fileName}`, mime, buf);
        added += 1;
      } catch {
      }
    }
  }
  return added;
}
function hydrateSqliteFromPostgresSnapshot(sqliteDb, orderedTables, schemas, pgRowsByTable) {
  sqliteDb.exec("PRAGMA foreign_keys = OFF");
  try {
    const tx = sqliteDb.transaction(() => {
      for (const tbl of orderedTables) {
        const meta = schemas.get(tbl);
        const rows = pgRowsByTable.get(tbl) ?? [];
        if (!CATALOG_SEED_TABLES.has(tbl)) {
          sqliteDb.prepare(`DELETE FROM ${quoteIdent(tbl)}`).run();
        }
        if (rows.length === 0) continue;
        const colNames = meta.columns.map((c) => c.name);
        const quotedCols = colNames.map(quoteIdent).join(", ");
        const placeholders = colNames.map(() => "?").join(", ");
        const quotedPks = meta.pkColumns.map(quoteIdent).join(", ");
        const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
        const updateClause = nonPkCols.length === 0 ? `ON CONFLICT (${quotedPks}) DO NOTHING` : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(", ")}`;
        const stmt = sqliteDb.prepare(
          `INSERT INTO ${quoteIdent(tbl)} (${quotedCols}) VALUES (${placeholders}) ${updateClause}`
        );
        for (const row of rows) {
          const vals = meta.columns.map((c) => normalizeValueForSqlite(row[c.name], c));
          stmt.run(...vals);
        }
      }
    });
    tx();
  } finally {
    sqliteDb.exec("PRAGMA foreign_keys = ON");
  }
}
function installSqliteChangelogTriggers(sqliteDb, orderedTables, schemas) {
  sqliteDb.exec(`
    CREATE TABLE IF NOT EXISTS _pg_sync_meta (
      key TEXT PRIMARY KEY,
      value TEXT NOT NULL
    );
    INSERT OR IGNORE INTO _pg_sync_meta (key, value) VALUES ('paused', '0');

    CREATE TABLE IF NOT EXISTS _pg_changelog (
      seq INTEGER PRIMARY KEY AUTOINCREMENT,
      tbl TEXT NOT NULL,
      pk_json TEXT NOT NULL,
      op TEXT NOT NULL CHECK(op IN ('UPSERT','DELETE')),
      changed_cols TEXT,
      created_at INTEGER NOT NULL
    );
  `);
  const changelogCols = sqliteDb.prepare("PRAGMA table_info(_pg_changelog)").all();
  if (!changelogCols.some((c) => c.name === "changed_cols")) {
    sqliteDb.exec("ALTER TABLE _pg_changelog ADD COLUMN changed_cols TEXT");
  }
  for (const tbl of orderedTables) {
    const meta = schemas.get(tbl);
    const newPkArgs = meta.pkColumns.map((pk) => `'${pk}', NEW.${quoteIdent(pk)}`).join(", ");
    const oldPkArgs = meta.pkColumns.map((pk) => `'${pk}', OLD.${quoteIdent(pk)}`).join(", ");
    const newPkJson = `json_object(${newPkArgs})`;
    const oldPkJson = `json_object(${oldPkArgs})`;
    const pkChangedExpr = meta.pkColumns.map((pk) => `OLD.${quoteIdent(pk)} IS NOT NEW.${quoteIdent(pk)}`).join(" OR ");
    const nonPkCols = meta.columns.map((c) => c.name).filter((c) => !meta.pkColumns.includes(c));
    const updateBodySql = nonPkCols.length === 0 ? `
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};` : (() => {
      const changedSelects = nonPkCols.map((c) => `SELECT '${c}' AS col WHERE OLD.${quoteIdent(c)} IS NOT NEW.${quoteIdent(c)}`).join("\n          UNION ALL ");
      const anyColChangedExpr = nonPkCols.map((c) => `(OLD.${quoteIdent(c)} IS NOT NEW.${quoteIdent(c)})`).join(" OR ");
      return `
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};

        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT
          '${tbl}',
          ${newPkJson},
          'UPSERT',
          (SELECT json_group_array(col) FROM (
            ${changedSelects}
          )),
          CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE NOT (${pkChangedExpr}) AND (${anyColChangedExpr});`;
    })();
    sqliteDb.exec(`
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_ins_${tbl}`)};
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_upd_${tbl}`)};
      DROP TRIGGER IF EXISTS ${quoteIdent(`_pg_trg_del_${tbl}`)};

      CREATE TRIGGER ${quoteIdent(`_pg_trg_ins_${tbl}`)}
      AFTER INSERT ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        VALUES ('${tbl}', ${newPkJson}, 'UPSERT', '*', CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
      END;

      CREATE TRIGGER ${quoteIdent(`_pg_trg_upd_${tbl}`)}
      AFTER UPDATE ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        SELECT '${tbl}', ${oldPkJson}, 'DELETE', NULL, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER)
        WHERE ${pkChangedExpr};
        ${updateBodySql}
      END;

      CREATE TRIGGER ${quoteIdent(`_pg_trg_del_${tbl}`)}
      AFTER DELETE ON ${quoteIdent(tbl)}
      WHEN COALESCE((SELECT value FROM _pg_sync_meta WHERE key = 'paused'), '0') = '0'
      BEGIN
        INSERT INTO _pg_changelog (tbl, pk_json, op, changed_cols, created_at)
        VALUES ('${tbl}', ${oldPkJson}, 'DELETE', NULL, CAST((julianday('now') - 2440587.5) * 86400000 AS INTEGER));
      END;
    `);
  }
}
var PostgresSyncRuntime = class _PostgresSyncRuntime {
  constructor() {
    this.pool = null;
    this.sqliteDb = null;
    this.orderedTables = [];
    this.schemas = /* @__PURE__ */ new Map();
    this.tableRank = /* @__PURE__ */ new Map();
    this.flushTimer = null;
    this.inFlightFlush = null;
    this.initialized = false;
    this.targetLabel = null;
    this.recentUserHydratedAt = /* @__PURE__ */ new Map();
    this.recentTgHydratedAt = /* @__PURE__ */ new Map();
  }
  static {
    this.HYDRATE_TTL_MS = 2500;
  }
  isEnabled() {
    return this.initialized && this.pool !== null;
  }
  getTargetLabel() {
    return this.targetLabel;
  }
  async init(sqliteDb, dbFilePath, options) {
    const connStr = options?.connectionStringOverride !== void 0 ? options.connectionStringOverride : resolvePostgresConnectionString();
    const localUsers = sqliteDb.prepare("SELECT COUNT(*) as c FROM users").get().c;
    if (!connStr && !options?.pgPoolOverride) {
      this.initialized = false;
      this.pool = null;
      this.sqliteDb = sqliteDb;
      return {
        enabled: false,
        dbMode: "sqlite",
        target: null,
        pgUserCount: 0,
        sqliteUserCount: localUsers,
        migratedFromLocal: false,
        backupPath: null
      };
    }
    let pool;
    if (options?.pgPoolOverride) {
      pool = options.pgPoolOverride;
    } else {
      const realPool = new pg.Pool({
        connectionString: connStr,
        ssl: buildPostgresSslConfig(connStr),
        max: 10,
        idleTimeoutMillis: 3e4,
        connectionTimeoutMillis: 15e3
      });
      realPool.on("error", (err) => {
        console.warn("[PG POOL WARNING]", err instanceof Error ? err.message : err);
      });
      pool = realPool;
    }
    this.targetLabel = connStr ? sanitizePostgresTargetForLog(connStr) : "custom-pg-pool";
    const orderedTables = getTopologicalTableOrder(sqliteDb);
    const schemas = await ensurePostgresSchema(pool, sqliteDb, orderedTables);
    syncExistingLocalAssetsToStoredAssets();
    const pgCountRes = await pool.query('SELECT COUNT(*)::int AS c FROM "users"');
    const pgUserCountBefore = Number(pgCountRes.rows[0]?.c ?? 0);
    let migratedFromLocal = false;
    let backupPath = null;
    if (pgUserCountBefore > 0) {
      const pgRowsByTable = /* @__PURE__ */ new Map();
      for (const tbl of orderedTables) {
        const res = await pool.query(`SELECT * FROM ${quoteIdent(tbl)}`);
        pgRowsByTable.set(tbl, res.rows);
      }
      hydrateSqliteFromPostgresSnapshot(sqliteDb, orderedTables, schemas, pgRowsByTable);
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const tbl of orderedTables) {
          if (!CATALOG_SEED_TABLES.has(tbl)) continue;
          const meta = schemas.get(tbl);
          const pgRows = pgRowsByTable.get(tbl) ?? [];
          const pgKeySet = new Set(
            pgRows.map((r) => JSON.stringify(meta.pkColumns.map((pk) => String(r[pk] ?? ""))))
          );
          const localRows = sqliteDb.prepare(`SELECT * FROM ${quoteIdent(tbl)}`).all();
          const missingRows = localRows.filter(
            (r) => !pgKeySet.has(JSON.stringify(meta.pkColumns.map((pk) => String(r[pk] ?? ""))))
          );
          await upsertSqliteRowsIntoPg(client, meta, missingRows, "do_nothing");
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {
        });
        throw err;
      } finally {
        client.release?.();
      }
    } else if (localUsers > 0) {
      checkpointDb("TRUNCATE");
      if (fs2.existsSync(dbFilePath)) {
        const stamp = (/* @__PURE__ */ new Date()).toISOString().replace(/[:.]/g, "-");
        backupPath = `${dbFilePath}.backup-${stamp}`;
        fs2.copyFileSync(dbFilePath, backupPath);
      }
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const tbl of orderedTables) {
          const meta = schemas.get(tbl);
          const rows = sqliteDb.prepare(`SELECT * FROM ${quoteIdent(tbl)}`).all();
          await upsertSqliteRowsIntoPg(client, meta, rows, "do_nothing");
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {
        });
        throw err;
      } finally {
        client.release?.();
      }
      const verifyRes = await pool.query('SELECT COUNT(*)::int AS c FROM "users"');
      const verifiedCount = Number(verifyRes.rows[0]?.c ?? 0);
      if (verifiedCount < localUsers) {
        throw new Error(
          `PostgreSQL migration verification failed: expected >= ${localUsers} users, got ${verifiedCount}`
        );
      }
      migratedFromLocal = true;
    } else {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        for (const tbl of orderedTables) {
          const meta = schemas.get(tbl);
          const rows = sqliteDb.prepare(`SELECT * FROM ${quoteIdent(tbl)}`).all();
          await upsertSqliteRowsIntoPg(client, meta, rows, "do_nothing");
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {
        });
        throw err;
      } finally {
        client.release?.();
      }
    }
    installSqliteChangelogTriggers(sqliteDb, orderedTables, schemas);
    this.pool = pool;
    this.sqliteDb = sqliteDb;
    this.orderedTables = orderedTables;
    this.schemas = schemas;
    this.tableRank = new Map(orderedTables.map((t, idx) => [t, idx]));
    this.initialized = true;
    const finalPgUsers = Number(
      (await pool.query('SELECT COUNT(*)::int AS c FROM "users"')).rows[0]?.c ?? 0
    );
    const finalSqliteUsers = sqliteDb.prepare("SELECT COUNT(*) as c FROM users").get().c;
    if (this.flushTimer) clearInterval(this.flushTimer);
    const pollMs = options?.pollIntervalMs ?? 250;
    this.flushTimer = setInterval(() => {
      void this.flushNow().catch((err) => {
        console.warn("[PG SYNC WARNING] Background flush failed (will retry):", err instanceof Error ? err.message : err);
      });
    }, pollMs);
    this.flushTimer.unref?.();
    return {
      enabled: true,
      dbMode: "postgres",
      target: this.targetLabel,
      pgUserCount: finalPgUsers,
      sqliteUserCount: finalSqliteUsers,
      migratedFromLocal,
      backupPath
    };
  }
  scheduleFlush() {
    if (!this.isEnabled()) return;
    queueMicrotask(() => {
      void this.flushNow().catch((err) => {
        console.warn(
          "[PG SYNC WARNING] Scheduled flush failed (will retry):",
          err instanceof Error ? err.message : err
        );
      });
    });
  }
  async flushNow() {
    if (!this.initialized || !this.pool || !this.sqliteDb || !this.sqliteDb.open) {
      return 0;
    }
    if (this.inFlightFlush) {
      return this.inFlightFlush;
    }
    const run = this.performFlush().finally(() => {
      this.inFlightFlush = null;
    });
    this.inFlightFlush = run;
    return run;
  }
  async performFlush() {
    if (!this.pool || !this.sqliteDb || !this.sqliteDb.open) return 0;
    let totalSynced = 0;
    while (true) {
      const entries = this.sqliteDb.prepare("SELECT seq, tbl, pk_json, op, changed_cols FROM _pg_changelog ORDER BY seq ASC LIMIT 400").all();
      if (entries.length === 0) break;
      const maxSeq = entries[entries.length - 1].seq;
      const latestOpByKey = /* @__PURE__ */ new Map();
      for (const entry of entries) {
        if (!this.schemas.has(entry.tbl)) continue;
        let pkObj;
        try {
          pkObj = JSON.parse(entry.pk_json);
        } catch {
          continue;
        }
        const key = `${entry.tbl}\0${entry.pk_json}`;
        if (entry.op === "DELETE") {
          latestOpByKey.set(key, {
            tbl: entry.tbl,
            pk: pkObj,
            op: "DELETE",
            fullRow: false,
            changedCols: /* @__PURE__ */ new Set()
          });
          continue;
        }
        const prev = latestOpByKey.get(key);
        const rawCols = entry.changed_cols;
        let isFull = !rawCols || rawCols === "*";
        const parsedCols = [];
        if (!isFull && rawCols) {
          try {
            const arr = JSON.parse(rawCols);
            if (Array.isArray(arr)) {
              for (const item of arr) {
                if (typeof item === "string" && IDENTIFIER_RE.test(item)) {
                  parsedCols.push(item);
                }
              }
            } else {
              isFull = true;
            }
          } catch {
            isFull = true;
          }
        }
        if (prev && prev.op === "UPSERT") {
          if (isFull) {
            prev.fullRow = true;
          } else if (!prev.fullRow) {
            for (const c of parsedCols) prev.changedCols.add(c);
          }
        } else {
          latestOpByKey.set(key, {
            tbl: entry.tbl,
            pk: pkObj,
            op: "UPSERT",
            fullRow: isFull,
            changedCols: new Set(parsedCols)
          });
        }
      }
      const deletes = [];
      const fullUpsertsByTable = /* @__PURE__ */ new Map();
      const partialUpdatesByTable = /* @__PURE__ */ new Map();
      for (const item of latestOpByKey.values()) {
        const meta = this.schemas.get(item.tbl);
        if (!meta) continue;
        if (item.op === "DELETE") {
          deletes.push({ tbl: item.tbl, pk: item.pk });
          continue;
        }
        const whereClause = meta.pkColumns.map((pk) => `${quoteIdent(pk)} = ?`).join(" AND ");
        const pkVals = meta.pkColumns.map((pk) => item.pk[pk]);
        const liveRow = this.sqliteDb.prepare(`SELECT * FROM ${quoteIdent(item.tbl)} WHERE ${whereClause}`).get(...pkVals);
        if (!liveRow) {
          deletes.push({ tbl: item.tbl, pk: item.pk });
        } else if (item.fullRow) {
          const list = fullUpsertsByTable.get(item.tbl) ?? [];
          list.push(liveRow);
          fullUpsertsByTable.set(item.tbl, list);
        } else {
          const validColSet = new Set(meta.columns.map((c) => c.name));
          const cols = Array.from(item.changedCols).filter(
            (c) => validColSet.has(c) && !meta.pkColumns.includes(c)
          );
          if (cols.length === 0) continue;
          const list = partialUpdatesByTable.get(item.tbl) ?? [];
          list.push({ row: liveRow, cols });
          partialUpdatesByTable.set(item.tbl, list);
        }
      }
      deletes.sort((a, b) => (this.tableRank.get(b.tbl) ?? 0) - (this.tableRank.get(a.tbl) ?? 0));
      const client = await this.pool.connect();
      try {
        await client.query("BEGIN");
        for (const del of deletes) {
          const meta = this.schemas.get(del.tbl);
          const whereClause = meta.pkColumns.map((pk, i) => `${quoteIdent(pk)} = $${i + 1}`).join(" AND ");
          const pkVals = meta.pkColumns.map((pk) => {
            const colMeta = meta.columns.find((c) => c.name === pk);
            return normalizeValueForPg(del.pk[pk], colMeta?.type ?? "TEXT");
          });
          await client.query(`DELETE FROM ${quoteIdent(del.tbl)} WHERE ${whereClause}`, pkVals);
        }
        for (const tbl of this.orderedTables) {
          const meta = this.schemas.get(tbl);
          const fullRows = fullUpsertsByTable.get(tbl);
          if (fullRows && fullRows.length > 0) {
            await upsertSqliteRowsIntoPg(client, meta, fullRows, "do_update");
          }
          const partials = partialUpdatesByTable.get(tbl);
          if (partials && partials.length > 0) {
            const colByName = new Map(meta.columns.map((c) => [c.name, c]));
            for (const { row, cols } of partials) {
              const values = [];
              const setClauses = cols.map((c) => {
                values.push(normalizeValueForPg(row[c], colByName.get(c)?.type ?? "TEXT"));
                return `${quoteIdent(c)} = $${values.length}`;
              });
              const whereClauses = meta.pkColumns.map((pk) => {
                values.push(normalizeValueForPg(row[pk], colByName.get(pk)?.type ?? "TEXT"));
                return `${quoteIdent(pk)} = $${values.length}`;
              });
              const updRes = await client.query(
                `UPDATE ${quoteIdent(tbl)} SET ${setClauses.join(", ")} WHERE ${whereClauses.join(" AND ")}`,
                values
              );
              if (updRes.rowCount === 0) {
                await upsertSqliteRowsIntoPg(client, meta, [row], "do_nothing");
              }
            }
          }
        }
        await client.query("COMMIT");
      } catch (err) {
        await client.query("ROLLBACK").catch(() => {
        });
        throw err;
      } finally {
        client.release?.();
      }
      this.sqliteDb.prepare("DELETE FROM _pg_changelog WHERE seq <= ?").run(maxSeq);
      totalSynced += entries.length;
      if (entries.length < 400) break;
    }
    return totalSynced;
  }
  upsertPgRowsIntoLocalSqlite(tableName, rows) {
    if (!this.sqliteDb || !this.sqliteDb.open || rows.length === 0) return;
    const meta = this.schemas.get(tableName);
    if (!meta || meta.columns.length === 0 || meta.pkColumns.length === 0) return;
    const colNames = meta.columns.map((c) => c.name);
    const hasUpdatedAt = colNames.includes("updated_at");
    const quotedCols = colNames.map(quoteIdent).join(", ");
    const placeholders = colNames.map(() => "?").join(", ");
    const quotedPks = meta.pkColumns.map(quoteIdent).join(", ");
    const nonPkCols = colNames.filter((c) => !meta.pkColumns.includes(c));
    const updateClause = nonPkCols.length === 0 ? `ON CONFLICT (${quotedPks}) DO NOTHING` : `ON CONFLICT (${quotedPks}) DO UPDATE SET ${nonPkCols.map((c) => `${quoteIdent(c)} = excluded.${quoteIdent(c)}`).join(", ")}`;
    const wherePkSql = meta.pkColumns.map((pk) => `${quoteIdent(pk)} = ?`).join(" AND ");
    const isTimestampNewer = (localVal, incomingVal) => {
      if (typeof localVal !== "string" || !localVal) return false;
      if (typeof incomingVal !== "string" || !incomingVal) return true;
      const localMs = Date.parse(localVal);
      const incomingMs = Date.parse(incomingVal);
      if (Number.isFinite(localMs) && Number.isFinite(incomingMs)) {
        return localMs > incomingMs;
      }
      return localVal > incomingVal;
    };
    const sqliteDb = this.sqliteDb;
    sqliteDb.exec("PRAGMA foreign_keys = OFF");
    try {
      const tx = sqliteDb.transaction(() => {
        sqliteDb.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '1')").run();
        try {
          const checkPendingStmt = sqliteDb.prepare(
            "SELECT 1 FROM _pg_changelog WHERE tbl = ? AND pk_json = ? LIMIT 1"
          );
          const readLocalUpdatedAtStmt = hasUpdatedAt ? sqliteDb.prepare(`SELECT "updated_at" FROM ${quoteIdent(tableName)} WHERE ${wherePkSql} LIMIT 1`) : null;
          const stmt = sqliteDb.prepare(
            `INSERT INTO ${quoteIdent(tableName)} (${quotedCols}) VALUES (${placeholders}) ${updateClause}`
          );
          for (const row of rows) {
            const pkObj = {};
            const pkVals = [];
            for (const pk of meta.pkColumns) {
              const colMeta = meta.columns.find((c) => c.name === pk);
              const normalizedPk = normalizeValueForSqlite(row[pk], colMeta);
              pkObj[pk] = normalizedPk;
              pkVals.push(normalizedPk);
            }
            const pkJson = JSON.stringify(pkObj);
            if (checkPendingStmt.get(tableName, pkJson)) {
              continue;
            }
            if (readLocalUpdatedAtStmt) {
              const existingLocal = readLocalUpdatedAtStmt.get(...pkVals);
              const incomingCol = meta.columns.find((c) => c.name === "updated_at");
              const incomingUpdatedAt = normalizeValueForSqlite(row.updated_at, incomingCol);
              if (existingLocal && isTimestampNewer(existingLocal.updated_at, incomingUpdatedAt)) {
                continue;
              }
            }
            const vals = meta.columns.map((c) => normalizeValueForSqlite(row[c.name], c));
            stmt.run(...vals);
          }
        } finally {
          sqliteDb.prepare("INSERT OR REPLACE INTO _pg_sync_meta (key, value) VALUES ('paused', '0')").run();
        }
      });
      tx();
    } finally {
      sqliteDb.exec("PRAGMA foreign_keys = ON");
    }
  }
  hasPendingChangelog() {
    if (!this.sqliteDb || !this.sqliteDb.open) return false;
    try {
      return Boolean(this.sqliteDb.prepare("SELECT 1 FROM _pg_changelog LIMIT 1").get());
    } catch {
      return false;
    }
  }
  async flushBeforeHydrate() {
    if (!this.hasPendingChangelog()) return;
    try {
      await this.flushNow();
    } catch (err) {
      console.warn(
        "[PG SYNC WARNING] Pre-hydrate flush failed (keeping local pending rows safe):",
        err instanceof Error ? err.message : err
      );
    }
  }
  markUserHydrated(row) {
    const now = Date.now();
    if (typeof row.id === "string" && row.id) {
      this.recentUserHydratedAt.set(row.id, now);
    }
    if (typeof row.telegram_id === "string" && row.telegram_id) {
      this.recentTgHydratedAt.set(row.telegram_id, now);
    }
  }
  async batchHydrateUsersByIds(userIds) {
    if (!this.pool) return;
    const uniqueIds = Array.from(new Set(userIds)).filter((id) => typeof id === "string" && id.length > 0);
    if (uniqueIds.length === 0) return;
    const placeholders = uniqueIds.map((_, i) => `$${i + 1}`).join(", ");
    const uRes = await this.pool.query(
      `SELECT * FROM "users" WHERE "id" IN (${placeholders})`,
      uniqueIds
    );
    if (uRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite("users", uRes.rows);
      for (const r of uRes.rows) this.markUserHydrated(r);
    }
  }
  async hydrateSessionByHash(tokenHash) {
    if (!this.isEnabled() || !this.pool || !tokenHash) return false;
    try {
      await this.flushBeforeHydrate();
      const sessRes = await this.pool.query(
        'SELECT * FROM "sessions" WHERE "token_hash" = $1 LIMIT 1',
        [tokenHash]
      );
      const sessRow = sessRes.rows[0];
      if (!sessRow) return false;
      const expiresAt = Number(sessRow.expires_at ?? 0);
      if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return false;
      const userId = typeof sessRow.user_id === "string" ? sessRow.user_id : "";
      if (!userId) return false;
      const userRes = await this.pool.query(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite("users", userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      this.upsertPgRowsIntoLocalSqlite("sessions", [sessRow]);
      return true;
    } catch {
      return false;
    }
  }
  async hydrateUserById(userId, options) {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    if (!options?.force && !this.hasPendingChangelog()) {
      const last = this.recentUserHydratedAt.get(userId);
      if (last && Date.now() - last < _PostgresSyncRuntime.HYDRATE_TTL_MS) {
        return true;
      }
    }
    try {
      await this.flushBeforeHydrate();
      const userRes = await this.pool.query(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite("users", userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      return true;
    } catch {
      return false;
    }
  }
  async hydrateSessionByUserAndPrefix(userId, tokenHashPrefix) {
    if (!this.isEnabled() || !this.pool || !userId || !tokenHashPrefix) return false;
    if (!/^[0-9a-f]{16}$/i.test(tokenHashPrefix)) return false;
    try {
      await this.flushBeforeHydrate();
      const now = Date.now();
      const sessRes = await this.pool.query(
        'SELECT * FROM "sessions" WHERE "user_id" = $1 AND "expires_at" > $2 AND "token_hash" LIKE $3 LIMIT 1',
        [userId, now, `${tokenHashPrefix}%`]
      );
      const sessRow = sessRes.rows[0];
      if (!sessRow) return false;
      const userRes = await this.pool.query(
        'SELECT * FROM "users" WHERE "id" = $1 LIMIT 1',
        [userId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite("users", userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      this.upsertPgRowsIntoLocalSqlite("sessions", [sessRow]);
      return true;
    } catch {
      return false;
    }
  }
  async hydrateUserByTelegramId(telegramId, options) {
    if (!this.isEnabled() || !this.pool || !telegramId) return false;
    if (!options?.force && !this.hasPendingChangelog()) {
      const last = this.recentTgHydratedAt.get(telegramId);
      if (last && Date.now() - last < _PostgresSyncRuntime.HYDRATE_TTL_MS) {
        return true;
      }
    }
    try {
      await this.flushBeforeHydrate();
      const userRes = await this.pool.query(
        'SELECT * FROM "users" WHERE "telegram_id" = $1 LIMIT 1',
        [telegramId]
      );
      if (userRes.rows.length === 0) return false;
      this.upsertPgRowsIntoLocalSqlite("users", userRes.rows);
      this.markUserHydrated(userRes.rows[0]);
      return true;
    } catch {
      return false;
    }
  }
  async hydrateBattleRow(bRow) {
    const battleId = typeof bRow.id === "string" ? bRow.id : "";
    if (!this.pool || !battleId) return false;
    const [giftsRes, viewersRes] = await Promise.all([
      this.pool.query(
        'SELECT * FROM "battle_gifts" WHERE "battle_id" = $1',
        [battleId]
      ),
      this.pool.query(
        'SELECT * FROM "battle_viewers" WHERE "battle_id" = $1',
        [battleId]
      )
    ]);
    const userIds = /* @__PURE__ */ new Set();
    if (typeof bRow.player1_id === "string") userIds.add(bRow.player1_id);
    if (typeof bRow.player2_id === "string") userIds.add(bRow.player2_id);
    for (const g of giftsRes.rows) {
      if (typeof g.sender_id === "string") userIds.add(g.sender_id);
      if (typeof g.receiver_id === "string") userIds.add(g.receiver_id);
    }
    await this.batchHydrateUsersByIds(userIds);
    this.upsertPgRowsIntoLocalSqlite("battles", [bRow]);
    if (giftsRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite("battle_gifts", giftsRes.rows);
    }
    if (viewersRes.rows.length > 0) {
      this.upsertPgRowsIntoLocalSqlite("battle_viewers", viewersRes.rows);
    }
    return true;
  }
  async hydrateBattleById(battleId) {
    if (!this.isEnabled() || !this.pool || !battleId) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query(
        'SELECT * FROM "battles" WHERE "id" = $1 LIMIT 1',
        [battleId]
      );
      const bRow = bRes.rows[0];
      if (!bRow) return false;
      return this.hydrateBattleRow(bRow);
    } catch {
      return false;
    }
  }
  async hydrateBattleByInviteToken(inviteToken) {
    const cleanToken = (inviteToken || "").trim();
    if (!this.isEnabled() || !this.pool || !cleanToken) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query(
        'SELECT * FROM "battles" WHERE "invite_token" = $1 LIMIT 1',
        [cleanToken]
      );
      const bRow = bRes.rows[0];
      if (!bRow) return false;
      return this.hydrateBattleRow(bRow);
    } catch {
      return false;
    }
  }
  async hydrateActiveBattleForUser(userId) {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    try {
      await this.flushBeforeHydrate();
      const bRes = await this.pool.query(
        `SELECT "id" FROM "battles"
         WHERE ("player1_id" = $1 OR "player2_id" = $2)
           AND "status" IN ('WAITING','READY','COUNTDOWN','ACTIVE')
         ORDER BY "created_at" DESC LIMIT 1`,
        [userId, userId]
      );
      const battleId = bRes.rows[0]?.id;
      if (!battleId) return false;
      return this.hydrateBattleById(battleId);
    } catch {
      return false;
    }
  }
  async hydrateFriendRequestById(requestId) {
    if (!this.isEnabled() || !this.pool || !requestId) return false;
    try {
      await this.flushBeforeHydrate();
      const frRes = await this.pool.query(
        'SELECT * FROM "friend_requests" WHERE "id" = $1 LIMIT 1',
        [requestId]
      );
      const frRow = frRes.rows[0];
      if (!frRow) return false;
      const userIds = /* @__PURE__ */ new Set();
      if (typeof frRow.sender_id === "string") userIds.add(frRow.sender_id);
      if (typeof frRow.recipient_id === "string") userIds.add(frRow.recipient_id);
      const shipPromise = typeof frRow.pair_low === "string" && typeof frRow.pair_high === "string" ? this.pool.query(
        'SELECT * FROM "friendships" WHERE "user_a" = $1 AND "user_b" = $2 LIMIT 1',
        [frRow.pair_low, frRow.pair_high]
      ) : Promise.resolve(null);
      const [, shipRes] = await Promise.all([
        this.batchHydrateUsersByIds(userIds),
        shipPromise
      ]);
      this.upsertPgRowsIntoLocalSqlite("friend_requests", [frRow]);
      if (shipRes && shipRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite("friendships", shipRes.rows);
      }
      return true;
    } catch {
      return false;
    }
  }
  async hydrateUserFriends(userId) {
    if (!this.isEnabled() || !this.pool || !userId) return false;
    try {
      await this.flushBeforeHydrate();
      const [shipRes, reqRes] = await Promise.all([
        this.pool.query(
          'SELECT * FROM "friendships" WHERE "user_a" = $1 OR "user_b" = $2',
          [userId, userId]
        ),
        this.pool.query(
          'SELECT * FROM "friend_requests" WHERE "sender_id" = $1 OR "recipient_id" = $2',
          [userId, userId]
        )
      ]);
      const userIds = /* @__PURE__ */ new Set();
      for (const s of shipRes.rows) {
        if (typeof s.user_a === "string" && s.user_a !== userId) userIds.add(s.user_a);
        if (typeof s.user_b === "string" && s.user_b !== userId) userIds.add(s.user_b);
      }
      for (const r of reqRes.rows) {
        if (typeof r.sender_id === "string" && r.sender_id !== userId) userIds.add(r.sender_id);
        if (typeof r.recipient_id === "string" && r.recipient_id !== userId) userIds.add(r.recipient_id);
      }
      await this.batchHydrateUsersByIds(userIds);
      if (shipRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite("friendships", shipRes.rows);
      }
      if (reqRes.rows.length > 0) {
        this.upsertPgRowsIntoLocalSqlite("friend_requests", reqRes.rows);
      }
      return true;
    } catch {
      return false;
    }
  }
  async stopAndFlush() {
    if (this.flushTimer) {
      clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
    try {
      await this.flushNow();
    } catch (err) {
      console.warn("[PG SYNC WARNING] Final shutdown flush failed:", err instanceof Error ? err.message : err);
    }
    if (this.pool) {
      try {
        await this.pool.end();
      } catch {
      }
      this.pool = null;
    }
    this.initialized = false;
  }
  async checkHealth() {
    const started = Date.now();
    if (!this.initialized || !this.pool) {
      return {
        ok: false,
        dbMode: "postgres",
        target: this.targetLabel,
        database: null,
        tablesCount: 0,
        missingTables: [...REQUIRED_PRODUCTION_TABLES],
        usersCount: null,
        latencyMs: Date.now() - started,
        error: "PostgreSQL ulanishi faol emas."
      };
    }
    try {
      const pingRes = await this.pool.query(
        "SELECT 1::int AS alive, current_database() AS db_name"
      );
      const dbName = pingRes.rows[0]?.db_name ?? "postgres";
      const tablesRes = await this.pool.query(
        `SELECT table_name FROM information_schema.tables WHERE table_schema = current_schema()`
      );
      const tableSet = new Set(tablesRes.rows.map((r) => r.table_name));
      const missingTables = REQUIRED_PRODUCTION_TABLES.filter((t) => !tableSet.has(t));
      const countRes = await this.pool.query('SELECT COUNT(*)::int AS c FROM "users"');
      const usersCount = Number(countRes.rows[0]?.c ?? 0);
      if (missingTables.length > 0) {
        return {
          ok: false,
          dbMode: "postgres",
          target: this.targetLabel,
          database: dbName,
          tablesCount: tableSet.size,
          missingTables,
          usersCount,
          latencyMs: Date.now() - started,
          error: `PostgreSQL bazasida yetishmayotgan jadvallar: ${missingTables.join(", ")}`
        };
      }
      return {
        ok: true,
        dbMode: "postgres",
        target: this.targetLabel,
        database: dbName,
        tablesCount: tableSet.size,
        missingTables: [],
        usersCount,
        latencyMs: Date.now() - started
      };
    } catch (err) {
      return {
        ok: false,
        dbMode: "postgres",
        target: this.targetLabel,
        database: null,
        tablesCount: 0,
        missingTables: [],
        usersCount: null,
        latencyMs: Date.now() - started,
        error: err instanceof Error ? err.message : "PostgreSQL health check failed"
      };
    }
  }
};
var pgSyncRuntime = new PostgresSyncRuntime();
async function initPostgresSync(sqliteDb, dbFilePath, options) {
  return pgSyncRuntime.init(sqliteDb, dbFilePath, options);
}
function isPostgresSyncActive() {
  return pgSyncRuntime.isEnabled();
}
async function hydrateSessionByHashFromPg(tokenHash) {
  return pgSyncRuntime.hydrateSessionByHash(tokenHash);
}
async function hydrateSessionByUserAndPrefixFromPg(userId, tokenHashPrefix) {
  return pgSyncRuntime.hydrateSessionByUserAndPrefix(userId, tokenHashPrefix);
}
async function hydrateUserByIdFromPg(userId, options) {
  return pgSyncRuntime.hydrateUserById(userId, options);
}
async function hydrateUserByTelegramIdFromPg(telegramId, options) {
  return pgSyncRuntime.hydrateUserByTelegramId(telegramId, options);
}
async function hydrateBattleByIdFromPg(battleId) {
  return pgSyncRuntime.hydrateBattleById(battleId);
}
async function hydrateBattleByInviteTokenFromPg(inviteToken) {
  return pgSyncRuntime.hydrateBattleByInviteToken(inviteToken);
}
async function hydrateActiveBattleForUserFromPg(userId) {
  return pgSyncRuntime.hydrateActiveBattleForUser(userId);
}
async function hydrateFriendRequestByIdFromPg(requestId) {
  return pgSyncRuntime.hydrateFriendRequestById(requestId);
}
async function hydrateUserFriendsFromPg(userId) {
  return pgSyncRuntime.hydrateUserFriends(userId);
}
async function checkPostgresHealth() {
  return pgSyncRuntime.checkHealth();
}
async function flushPgChangesNow() {
  return pgSyncRuntime.flushNow();
}
function schedulePgFlush() {
  pgSyncRuntime.scheduleFlush();
}
async function stopAndFlushPostgresSync() {
  return pgSyncRuntime.stopAndFlush();
}

// server/shopAndReferrals.ts
import crypto3 from "node:crypto";

// src/game/ranks.ts
var RANK_LADDER = [
  { id: "yangi_kelgan", title: "Yangi kelgan", minRating: 0 },
  { id: "kuzatuvchi", title: "Kuzatuvchi", minRating: 500 },
  { id: "oz_odamimiz", title: "O\u2018z odamimiz", minRating: 1e3 },
  { id: "ong_qol", title: "O\u2018ng qo\u2018l", minRating: 2e3 },
  { id: "kulrang_kardinal", title: "Kulrang kardinal", minRating: 5e3 },
  { id: "konsilyeri", title: "Konsilyeri", minRating: 9e3 },
  { id: "shahar_afsonasi", title: "Shahar afsonasi", minRating: 15e3 }
];
function calculateRankProgress(rawRating) {
  const rating = Number.isFinite(rawRating) ? Math.max(0, Math.round(rawRating)) : 0;
  let currentIndex = 0;
  for (let i = 0; i < RANK_LADDER.length; i++) {
    if (rating >= RANK_LADDER[i].minRating) {
      currentIndex = i;
    }
  }
  const currentRank = RANK_LADDER[currentIndex];
  const nextRank = RANK_LADDER[currentIndex + 1] ?? null;
  if (!nextRank) {
    return {
      rating,
      currentRank,
      nextRank: null,
      minThreshold: currentRank.minRating,
      nextThreshold: currentRank.minRating,
      pointsRemaining: 0,
      progressPercent: 100
    };
  }
  const nextThreshold = nextRank.minRating;
  const pointsRemaining = Math.max(0, nextThreshold - rating);
  const ratio = nextThreshold > 0 ? rating / nextThreshold : 0;
  const progressPercent = Math.max(0, Math.min(100, Math.round(ratio * 100)));
  return {
    rating,
    currentRank,
    nextRank,
    minThreshold: currentRank.minRating,
    nextThreshold,
    pointsRemaining,
    progressPercent
  };
}

// src/game/roles.ts
var ROLE_DEFINITIONS = {
  don: {
    id: "don",
    name: "Don (Mafia Boshlig\u2018i)",
    team: "mafia",
    summary: "Mafia oilasining rahbari. Barcha mafiozlarni taniydi va tunda yakuniy qarorni beradi.",
    nightRule: "Mafia a\u2019zolari bilan kelishib bir o\u2018yinchini nishonga oladi. Donning tanlovi yakuniy hisoblanadi.",
    isImplemented: true
  },
  mafia: {
    id: "mafia",
    name: "Mafia",
    team: "mafia",
    summary: "Shahar ustidan nazorat o\u2018rnatishga intiluvchi yashirin jinoyatchi.",
    nightRule: "Don va sheriklarini ko\u2018radi. Tunda qurbon tanlashda qatnashadi; Don halok bo\u2018lsa qarorni o\u2018zi yakunlaydi.",
    isImplemented: true
  },
  komissar: {
    id: "komissar",
    name: "Komissar",
    team: "town",
    summary: "Tinch aholining bosh tergovchisi.",
    nightRule: "Har tun bir o\u2018yinchini tekshiradi va uning Mafia ekanini yoki yo\u2018qligini bilib oladi.",
    isImplemented: true
  },
  doktor: {
    id: "doktor",
    name: "Doktor",
    team: "town",
    summary: "Shahar shifokori, begunohlarni o\u2018limdan saqlab qoladi.",
    nightRule: "Har tun bir kishini (o\u2018zini ham) davolaydi. Ketma-ket ikki tun bir xil odamni davolash mumkin emas.",
    isImplemented: true
  },
  tansoqchi: {
    id: "tansoqchi",
    name: "Tansoqchi",
    team: "town",
    summary: "Vafodor himoyachi \u2014 o\u2018z jonini fido qilib muhim odamni qutqaradi.",
    nightRule: "Har tun bir o\u2018yinchini (o\u2018zidan tashqari) qo\u2018riqlaydi. Hujum bo\u2018lsa, nishon omon qolib Tansoqchi zarbani o\u2018ziga oladi. Ketma-ket ikki tun bir odamni qo\u2018riqlab bo\u2018lmaydi.",
    isImplemented: true
  },
  jurnalist: {
    id: "jurnalist",
    name: "Jurnalist",
    team: "town",
    summary: "O\u2018tkir tergovchi jurnalist \u2014 o\u2018yinchilar orasidagi bog\u2018liqlikni ochadi.",
    nightRule: "Har tun ikki nafar boshqa o\u2018yinchini solishtirib, ular bir jamoadami yoki turli jamoalardami \u2014 bilib oladi.",
    isImplemented: true
  },
  mer: {
    id: "mer",
    name: "Mer",
    team: "town",
    summary: "Shahar hokimi. Tunda uxlaydi, ammo kunduzgi ovoz berishda obro\u2018si baland.",
    nightRule: "Tungi harakati yo\u2018q. Kunduzgi ovoz berishda uning ovozi 2 ta ovoz sifatida hisoblanadi.",
    isImplemented: true
  },
  veteran: {
    id: "veteran",
    name: "Veteran",
    team: "town",
    summary: "Tajribali faxriy \u2014 tungi hushyorlik bilan hujumchilarni tuzoqqa tushiradi.",
    nightRule: "O\u2018yin davomida 3 marta hushyor turishi (o\u2018zini tanlash) mumkin. Shu tunda unga kelgan barcha tungi mehmonlar yo\u2018q qilinadi, o\u2018zi omon qoladi.",
    isImplemented: true
  },
  manyak: {
    id: "manyak",
    name: "Manyak",
    team: "solo",
    summary: "Hech qaysi guruhga bo\u2018ysunmaydigan mustaqil tungi ovchi.",
    nightRule: "Har tun mustaqil ravishda bir o\u2018yinchini yo\u2018q qiladi. Oxirgi ikki tirikdan biri bo\u2018lsa (mafiasiz) yakka g\u2018olib chiqadi.",
    isImplemented: true
  },
  aholi: {
    id: "aholi",
    name: "Oddiy fuqaro",
    team: "town",
    summary: "Shaharning halol fuqarosi.",
    nightRule: "Tunda uxlaydi. Kunduzi muhokama va ovoz berish orqali Mafiani fosh qiladi.",
    isImplemented: true
  },
  mashuqa: {
    id: "mashuqa",
    name: "Ma\u2019shuqa",
    team: "town",
    summary: "Sirli qahramon (eski klassik partiyalar bilan moslik uchun saqlangan).",
    nightRule: "Bir o\u2018yinchining tungi harakatini bloklaydi.",
    isImplemented: false
  },
  advokat: {
    id: "advokat",
    name: "Advokat",
    team: "mafia",
    summary: "Mafia tarafdori; himoyalagan o\u2018yinchisi Komissar tekshiruvida toza ko\u2018rinadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  soxtakor: {
    id: "soxtakor",
    name: "Soxtakor",
    team: "mafia",
    summary: "Hujjat va rollarni soxtalashtirib tergovni chalg\u2018itadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  shantajchi: {
    id: "shantajchi",
    name: "Shantajchi",
    team: "mafia",
    summary: "O\u2018yinchini kunduzi jim turishga majbur qiladi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  gipnozchi: {
    id: "gipnozchi",
    name: "Gipnozchi",
    team: "mafia",
    summary: "Nishonning tungi qarorini boshqa tomonga yo\u2018naltiradi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  tozalovchi: {
    id: "tozalovchi",
    name: "Tozalovchi",
    team: "mafia",
    summary: "Qurbonning rolini tongda yashirib qo\u2018yadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  masxaraboz: {
    id: "masxaraboz",
    name: "Masxaraboz",
    team: "solo",
    summary: "Kunduzgi ovoz berishda haydalsa yakka g\u2018olib chiqadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  omon_qoluvchi: {
    id: "omon_qoluvchi",
    name: "Omon qoluvchi",
    team: "solo",
    summary: "Kim g\u2018olib bo\u2018lishidan qat\u2019i nazar tirik qolsa yutadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  ot_qoyuvchi: {
    id: "ot_qoyuvchi",
    name: "O\u2018t qo\u2018yuvchi",
    team: "solo",
    summary: "O\u2018yinchilarni benzin bilan belgilab, bir tunda hammasini yoqib yuboradi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  jodugar: {
    id: "jodugar",
    name: "Jodugar",
    team: "solo",
    summary: "Tungi rollarni boshqarib, boshqa o\u2018yinchilarga sehr tashlaydi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  xotirasiz: {
    id: "xotirasiz",
    name: "Xotirasiz",
    team: "solo",
    summary: "Halok bo\u2018lgan o\u2018yinchining rolini o\u2018zlashtiradi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  qorovul: {
    id: "qorovul",
    name: "Qorovul",
    team: "town",
    summary: "Bir o\u2018yinchini tunda qamoqqa olib himoya qiladi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  bloklovchi: {
    id: "bloklovchi",
    name: "Bloklovchi",
    team: "town",
    summary: "Nishonning tungi harakatini to\u2018xtatadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  ogri: {
    id: "ogri",
    name: "O\u2018g\u2018ri",
    team: "solo",
    summary: "Boshqa o\u2018yinchining tungi imkoniyatini o\u2018g\u2018irlaydi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  bomba: {
    id: "bomba",
    name: "Bomba",
    team: "town",
    summary: "Tunda hujumga uchrasa, hujumchini ham o\u2018zi bilan olib ketadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  qoriqchi: {
    id: "qoriqchi",
    name: "Qo\u2018riqchi",
    team: "town",
    summary: "Shahar darvozasini qo\u2018riqlab tungi kirish-chiqishni qayd etadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  kuzatuvchi: {
    id: "kuzatuvchi",
    name: "Kuzatuvchi",
    team: "town",
    summary: "Bir uyga tunda kimlar kelganini ko\u2018radi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  kamikadze: {
    id: "kamikadze",
    name: "Kamikadze",
    team: "town",
    summary: "Ovoz berishda chiqarilsa, o\u2018zi bilan birga bitta gumondorni olib ketadi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  serjant: {
    id: "serjant",
    name: "Serjant",
    team: "town",
    summary: "Komissarning yordamchisi; Komissar halok bo\u2018lganda uning o\u2018rnini egallaydi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  daydi: {
    id: "daydi",
    name: "Daydi",
    team: "town",
    summary: "Tunda birovning uyiga kim kelganini kuzatuvchi guvoh.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  josus: {
    id: "josus",
    name: "Josus",
    team: "mafia",
    summary: "Tinch aholi orasida yashirin ma\u2019lumot to\u2018playdi.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  },
  sudya: {
    id: "sudya",
    name: "Sudya",
    team: "town",
    summary: "Kunduzgi ovoz berishda hal qiluvchi imtiyozga ega.",
    nightRule: "Keyingi bosqichda qo\u2018shiladi.",
    isImplemented: false
  }
};
function getRoleName(role) {
  return ROLE_DEFINITIONS[role]?.name ?? role;
}
function isMafiaRole(role) {
  return role === "don" || role === "mafia";
}
function getRoleTeam(role) {
  return ROLE_DEFINITIONS[role]?.team ?? "town";
}
function hasNightAction(role) {
  return role !== "aholi" && role !== "mer";
}

// src/game/tableThemes.ts
var DEFAULT_TABLE_THEME_ID = "classic-emerald";
var TABLE_THEMES = [
  {
    id: "classic-emerald",
    name: "Klassik Zumrad",
    description: "An\u2019anaviy yashil movut stol \u2014 qulay va ko\u2018zni charchatmaydigan klassik ko\u2018rinish.",
    priceHearts: 0,
    cssClass: "felt-theme-classic-emerald",
    accentColor: "#C7A66A",
    previewGradient: "radial-gradient(circle at 50% 40%, #246044 0%, #143023 62%, #0a1711 100%)",
    borderColor: "#C7A66A"
  },
  {
    id: "crimson-velvet",
    name: "Bordo Baxmal",
    description: "To\u2018q yoqut baxmal stol \u2014 Don va qirollik ziyofatlariga mos hashamatli muhit.",
    priceHearts: 450,
    cssClass: "felt-theme-crimson-velvet",
    accentColor: "#E2C58D",
    previewGradient: "radial-gradient(circle at 50% 40%, #6d1f28 0%, #3d1117 62%, #1d080c 100%)",
    borderColor: "#D6A462"
  },
  {
    id: "royal-sapphire",
    name: "Qirollik Sapfiri",
    description: "Tun osmonidek moviy sapfir stol \u2014 sovuqqon strateglar va tergovchilar tanlovi.",
    priceHearts: 550,
    cssClass: "felt-theme-royal-sapphire",
    accentColor: "#E2C58D",
    previewGradient: "radial-gradient(circle at 50% 40%, #1f416c 0%, #112541 62%, #091321 100%)",
    borderColor: "#B8C4D9"
  },
  {
    id: "obsidian-gold",
    name: "Obsidian va Oltin",
    description: "Qora marmar-baxmal yuzaga tushgan oltin shu\u2019la \u2014 Qora Shahar afsonalari uchun.",
    priceHearts: 750,
    cssClass: "felt-theme-obsidian-gold",
    accentColor: "#F0D394",
    previewGradient: "radial-gradient(circle at 50% 38%, #353024 0%, #1c1914 60%, #0b0a08 100%)",
    borderColor: "#E2C58D"
  },
  {
    id: "mahogany-club",
    name: "Qirollik Klub",
    description: "Issiq konyak va qahrabo rangli eksklyuziv klub stoli \u2014 oltin chiroq ostidagi o\u2018yin.",
    priceHearts: 900,
    cssClass: "felt-theme-mahogany-club",
    accentColor: "#F3D69A",
    previewGradient: "radial-gradient(circle at 50% 38%, #6c4022 0%, #3d2212 60%, #1c0f08 100%)",
    borderColor: "#E8B86A"
  }
];
var THEME_MAP = new Map(
  TABLE_THEMES.map((t) => [t.id, t])
);
function isValidTableThemeId(raw) {
  return typeof raw === "string" && THEME_MAP.has(raw);
}
function getTableTheme(themeId) {
  if (themeId && THEME_MAP.has(themeId)) {
    return THEME_MAP.get(themeId);
  }
  return TABLE_THEMES[0];
}

// src/utils/numberValidation.ts
function parseStrictInteger(value) {
  if (typeof value === "number") {
    if (!Number.isFinite(value) || !Number.isInteger(value)) {
      return null;
    }
    return value;
  }
  if (typeof value === "string") {
    const trimmed = value.trim();
    if (!trimmed || !/^[+-]?\d+$/.test(trimmed)) {
      return null;
    }
    const parsed = Number(trimmed);
    if (!Number.isSafeInteger(parsed)) {
      return null;
    }
    return parsed;
  }
  return null;
}
function isPresentInput(value) {
  if (value === void 0 || value === null) return false;
  if (typeof value === "string") return value.trim().length > 0;
  return true;
}

// server/shopAndReferrals.ts
function hashClientIp(rawIp) {
  if (!rawIp || typeof rawIp !== "string") return null;
  const clean = rawIp.trim();
  if (!clean) return null;
  return crypto3.createHash("sha256").update(`qs-ref-ip:${clean}`).digest("hex").slice(0, 24);
}
function getReferralRewardHearts() {
  const raw = getAppConfig("referral_reward_hearts");
  if (raw === null) return 20;
  const parsed = Math.trunc(Number(raw));
  return Number.isFinite(parsed) && parsed >= 0 && parsed <= 1e3 ? parsed : 20;
}
function setReferralRewardHearts(amount) {
  const safe = Math.max(0, Math.min(1e3, Math.trunc(amount)));
  setAppConfig("referral_reward_hearts", String(safe));
  return safe;
}
function generateRoomInviteToken() {
  return crypto3.randomBytes(12).toString("base64url");
}
function sanitizeCodeToken(raw, maxLen = 64) {
  if (typeof raw !== "string") return "";
  return raw.trim().replace(/[^a-zA-Z0-9_-]/g, "").slice(0, maxLen);
}
function parseStartParam(raw) {
  const clean = sanitizeCodeToken(raw, 80);
  if (!clean) return null;
  if (clean.startsWith("ref_")) {
    const code = sanitizeCodeToken(clean.slice(4), 32).toUpperCase();
    return code.length >= 4 ? { type: "referral", value: code } : null;
  }
  if (clean.startsWith("room_")) {
    const token = sanitizeCodeToken(clean.slice(5), 48);
    return token.length >= 8 ? { type: "room", value: token } : null;
  }
  if (clean.startsWith("battle_")) {
    const token = sanitizeCodeToken(clean.slice(7), 48);
    return token.length >= 6 ? { type: "battle", value: token } : null;
  }
  return null;
}
function getPublicBaseUrl(reqHost, proto) {
  const configured = (process.env.TELEGRAM_WEBAPP_URL?.trim() || process.env.APP_URL?.trim() || "").replace(/\/+$/, "");
  if (configured) return configured;
  if (reqHost) {
    const safeProto = proto === "https" ? "https" : "http";
    return `${safeProto}://${reqHost}`;
  }
  return "";
}
function buildShortInviteLink(kind, codeOrToken, baseUrl, botUsername) {
  const cleanBot = (botUsername || "").trim().replace(/^@/, "");
  const cleanToken = sanitizeCodeToken(codeOrToken, 64);
  if (cleanBot && /^[a-zA-Z0-9_]{4,32}$/.test(cleanBot) && cleanToken) {
    return `https://t.me/${cleanBot}?start=${kind}_${cleanToken}`;
  }
  const invitePath = kind === "ref" ? `/invite/${encodeURIComponent(cleanToken)}` : kind === "battle" ? `/battle-invite/${encodeURIComponent(cleanToken)}` : `/room-invite/${encodeURIComponent(cleanToken)}`;
  return baseUrl ? `${baseUrl.replace(/\/+$/, "")}${invitePath}` : invitePath;
}
function normalizeShopItemType(raw) {
  if (raw === "protection" || raw === "documents" || raw === "active_role") {
    return raw;
  }
  return "other";
}
function mapProduct(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    itemType: normalizeShopItemType(row.item_type),
    priceHearts: row.price_hearts,
    isActive: Boolean(row.is_active),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function listShopProducts(includeInactive = false) {
  const rows = includeInactive ? db.prepare("SELECT * FROM shop_products ORDER BY created_at ASC").all() : db.prepare("SELECT * FROM shop_products WHERE is_active = 1 ORDER BY created_at ASC").all();
  return rows.map(mapProduct);
}
function getUserInventory(userId) {
  return db.prepare(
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
  ).all(userId);
}
function getUserShopPurchases(userId, limit = 30) {
  return db.prepare(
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
  ).all(userId, limit);
}
function purchaseShopProduct(params) {
  const safeQty = Math.trunc(Number(params.quantity ?? 1));
  if (!Number.isFinite(safeQty) || safeQty < 1 || safeQty > 10) {
    return { ok: false, error: "Xarid miqdori 1 dan 10 gacha bo\u2018lishi kerak." };
  }
  const idemKey = typeof params.idempotencyKey === "string" && params.idempotencyKey.trim().length >= 8 ? params.idempotencyKey.trim().slice(0, 120) : `auto-${crypto3.randomUUID()}`;
  const tx = db.transaction(() => {
    const existingPurchase = db.prepare(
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
    ).get(idemKey);
    if (existingPurchase) {
      if (existingPurchase.userId !== params.userId) {
        return { ok: false, error: "Takroriy so\u2018rov kaliti yaroqsiz." };
      }
      const u = getUserById(params.userId);
      return {
        ok: true,
        duplicate: true,
        purchase: {
          id: existingPurchase.id,
          productId: existingPurchase.productId,
          productName: existingPurchase.productName,
          quantity: existingPurchase.quantity,
          unitPrice: existingPurchase.unitPrice,
          totalPrice: existingPurchase.totalPrice,
          createdAt: existingPurchase.createdAt
        },
        user: mapUserRow(u),
        inventory: getUserInventory(params.userId)
      };
    }
    const product = db.prepare("SELECT * FROM shop_products WHERE id = ? OR slug = ?").get(params.productId, params.productId);
    if (!product || !product.is_active) {
      return { ok: false, error: "Mahsulot topilmadi yoki hozir faol emas." };
    }
    const user = getUserById(params.userId);
    if (!user) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    if (user.is_banned) {
      return { ok: false, error: "Bloklangan hisob xarid qila olmaydi." };
    }
    const totalPrice = product.price_hearts * safeQty;
    const deductRes = db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ? AND hearts >= ?").run(totalPrice, params.userId, totalPrice);
    if (deductRes.changes === 0) {
      return {
        ok: false,
        error: `Balans yetarli emas (${totalPrice} \u{1F6AC} kerak, hozir: ${user.hearts} \u{1F6AC}).`
      };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const purchaseId = crypto3.randomUUID();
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
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).run(
      crypto3.randomUUID(),
      params.userId,
      -totalPrice,
      `Do\u2018kon xaridi: ${product.name} (x${safeQty})`,
      now
    );
    createNotification(
      params.userId,
      "info",
      "Do\u2018kon xaridi",
      `${product.name} (x${safeQty}) inventaringizga qo\u2018shildi (-${totalPrice} \u{1F6AC}).`
    );
    const updatedUser = getUserById(params.userId);
    return {
      ok: true,
      duplicate: false,
      purchase: {
        id: purchaseId,
        productId: product.id,
        productName: product.name,
        quantity: safeQty,
        unitPrice: product.price_hearts,
        totalPrice,
        createdAt: now
      },
      user: mapUserRow(updatedUser),
      inventory: getUserInventory(params.userId)
    };
  });
  return tx.immediate();
}
function consumeProtectionItemForMatch(params) {
  const tx = db.transaction(() => {
    const existing = db.prepare("SELECT id, status FROM protection_usages WHERE user_id = ? AND match_id = ?").get(params.userId, params.matchId);
    if (existing) {
      return {
        ok: false,
        error: "Bir o\u2018yinda Himoya faqat bir marta ishlatilishi mumkin."
      };
    }
    const row = db.prepare(
      `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'protection' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
    ).get(params.userId);
    if (!row) {
      return {
        ok: false,
        error: "Inventaringizda Himoya yo\u2018q. Avval Do\u2018kondan xarid qiling."
      };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const upd = db.prepare(
      "UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0"
    ).run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false, error: "Himoya inventaridan yechishda xatolik yuz berdi." };
    }
    db.prepare(
      `INSERT INTO protection_usages (id, user_id, match_id, room_id, round_activated, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'active', ?)`
    ).run(crypto3.randomUUID(), params.userId, params.matchId, params.roomId, params.round, now);
    return { ok: true, remaining: getUserProtectionCount(params.userId) };
  });
  return tx.immediate();
}
function markProtectionUsedResult(params) {
  db.prepare(
    `UPDATE protection_usages
     SET status = 'saved', round_resolved = ?, saved_from = ?, resolved_at = ?
     WHERE user_id = ? AND match_id = ? AND status = 'active'`
  ).run(params.round, params.savedFrom.slice(0, 80), (/* @__PURE__ */ new Date()).toISOString(), params.userId, params.matchId);
}
function consumeActiveRoleItemForMatch(params) {
  const tx = db.transaction(() => {
    const existing = db.prepare(
      "SELECT id FROM item_usages WHERE user_id = ? AND match_id = ? AND item_type = 'active_role'"
    ).get(params.userId, params.matchId);
    if (existing) {
      return { ok: false, error: "Faol rol bu o\u2018yinda allaqachon ishlatilgan." };
    }
    const row = db.prepare(
      `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'active_role' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
    ).get(params.userId);
    if (!row) {
      return { ok: false, error: "Sumkada Faol rol yo\u2018q." };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const upd = db.prepare(
      "UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0"
    ).run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false, error: "Faol rol inventaridan yechilmadi." };
    }
    db.prepare(
      `INSERT INTO item_usages (id, user_id, match_id, room_id, item_type, round, details, created_at)
       VALUES (?, ?, ?, ?, 'active_role', 0, 'match_start_active_role', ?)`
    ).run(crypto3.randomUUID(), params.userId, params.matchId, params.roomId, now);
    return { ok: true, remaining: getUserItemCount(params.userId, "active_role") };
  });
  return tx.immediate();
}
function consumeDocumentsItemOnCheck(params) {
  const tx = db.transaction(() => {
    const existing = db.prepare(
      "SELECT id FROM item_usages WHERE user_id = ? AND match_id = ? AND item_type = 'documents' AND round = ?"
    ).get(params.userId, params.matchId, params.round);
    if (existing) {
      return { ok: false, error: "Ushbu raundda Hujjatlar allaqachon ishlatilgan." };
    }
    const row = db.prepare(
      `SELECT ui.product_id as productId, ui.quantity
         FROM user_inventory ui
         JOIN shop_products sp ON sp.id = ui.product_id
         WHERE ui.user_id = ? AND sp.item_type = 'documents' AND ui.quantity > 0
         ORDER BY ui.quantity DESC
         LIMIT 1`
    ).get(params.userId);
    if (!row) {
      return { ok: false, error: "Sumkada Hujjatlar yo\u2018q." };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const upd = db.prepare(
      "UPDATE user_inventory SET quantity = quantity - 1, updated_at = ? WHERE user_id = ? AND product_id = ? AND quantity > 0"
    ).run(now, params.userId, row.productId);
    if (upd.changes === 0) {
      return { ok: false, error: "Hujjatlar inventaridan yechilmadi." };
    }
    db.prepare(
      `INSERT INTO item_usages (id, user_id, match_id, room_id, item_type, round, details, created_at)
       VALUES (?, ?, ?, ?, 'documents', ?, 'komissar_check_spoofed', ?)`
    ).run(crypto3.randomUUID(), params.userId, params.matchId, params.roomId, params.round, now);
    return { ok: true, remaining: getUserItemCount(params.userId, "documents") };
  });
  return tx.immediate();
}
function mapHeartPackage(row) {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    heartsAmount: row.hearts_amount,
    bonusLabel: row.bonus_label ?? null,
    starsPrice: row.stars_price,
    uzsPrice: row.uzs_price,
    isActive: Boolean(row.is_active)
  };
}
function listHeartPackages(includeInactive = false) {
  const rows = includeInactive ? db.prepare("SELECT * FROM shop_heart_packages ORDER BY sort_order ASC, hearts_amount ASC").all() : db.prepare(
    "SELECT * FROM shop_heart_packages WHERE is_active = 1 ORDER BY sort_order ASC, hearts_amount ASC"
  ).all();
  return rows.map(mapHeartPackage);
}
function getUserHeartOrders(userId, limit = 20) {
  return db.prepare(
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
  ).all(userId, limit);
}
function createHeartTopupOrder(params) {
  const user = getUserById(params.userId);
  if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
  if (user.is_banned) return { ok: false, error: "Bloklangan hisob buyurtma bera olmaydi." };
  const pkgRow = db.prepare("SELECT * FROM shop_heart_packages WHERE id = ? OR slug = ?").get(params.packageId, params.packageId);
  if (!pkgRow || !pkgRow.is_active) {
    return { ok: false, error: "\u{1F6AC} to\u2018plami topilmadi yoki hozir faol emas." };
  }
  if (params.paymentMethod === "manual_admin") {
    const pendingCount = db.prepare(
      "SELECT COUNT(*) as c FROM heart_topup_orders WHERE user_id = ? AND payment_method = 'manual_admin' AND status = 'pending'"
    ).get(params.userId).c;
    if (pendingCount >= 3) {
      return {
        ok: false,
        error: "Sizda 3 ta tasdiqlanmagan buyurtma bor. Admin ko\u2018rib chiqishini kuting."
      };
    }
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const id = crypto3.randomUUID();
  const cleanNote = typeof params.note === "string" && params.note.trim() ? params.note.trim().slice(0, 180) : null;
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
  const order = {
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
    status: "pending",
    note: cleanNote,
    adminNote: null,
    createdAt: now,
    resolvedAt: null
  };
  return { ok: true, order, pkg: mapHeartPackage(pkgRow) };
}
function fulfillTelegramStarsOrder(params) {
  const chargeId = params.telegramChargeId.trim();
  if (!chargeId) {
    return { ok: false, error: "Telegram charge ID bo\u2018sh." };
  }
  if (params.currency !== "XTR") {
    return { ok: false, error: "Valyuta XTR bo\u2018lishi shart." };
  }
  const tx = db.transaction(() => {
    const alreadyCharge = db.prepare("SELECT id, hearts_amount FROM heart_topup_orders WHERE telegram_charge_id = ?").get(chargeId);
    if (alreadyCharge) {
      return { ok: true, duplicate: true, heartsCredited: 0 };
    }
    const order = db.prepare("SELECT * FROM heart_topup_orders WHERE id = ?").get(params.orderId);
    if (!order) {
      return { ok: false, error: "Buyurtma topilmadi." };
    }
    if (order.user_id !== params.userId) {
      return { ok: false, error: "Buyurtma egasi mos kelmadi." };
    }
    if (order.status === "paid") {
      return { ok: true, duplicate: true, heartsCredited: 0 };
    }
    if (order.status !== "pending") {
      return { ok: false, error: "Buyurtma allaqachon yopilgan." };
    }
    if (Math.trunc(params.totalAmount) !== order.stars_price) {
      return { ok: false, error: "Stars to\u2018lov summasi mos kelmadi." };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const updOrder = db.prepare(
      "UPDATE heart_topup_orders SET status = 'paid', telegram_charge_id = ?, resolved_at = ? WHERE id = ? AND status = 'pending'"
    ).run(chargeId, now, order.id);
    if (updOrder.changes === 0) {
      return { ok: true, duplicate: true, heartsCredited: 0 };
    }
    db.prepare("UPDATE users SET hearts = hearts + ? WHERE id = ?").run(
      order.hearts_amount,
      order.user_id
    );
    db.prepare(
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).run(
      crypto3.randomUUID(),
      order.user_id,
      order.hearts_amount,
      `Telegram Stars xaridi: ${order.package_title} (+${order.hearts_amount} \u{1F6AC})`,
      now
    );
    createNotification(
      order.user_id,
      "reward",
      "Balans to\u2018ldirildi!",
      `${order.package_title} xaridi tasdiqlandi: hisobingizga +${order.hearts_amount} \u{1F6AC} tushdi.`
    );
    return { ok: true, duplicate: false, heartsCredited: order.hearts_amount };
  });
  return tx.immediate();
}
function getAdminHeartOrders(limit = 60) {
  return db.prepare(
    `SELECT
         o.id,
         o.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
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
  ).all(limit);
}
function adminReviewHeartOrder(params) {
  const tx = db.transaction(() => {
    const order = db.prepare("SELECT * FROM heart_topup_orders WHERE id = ?").get(params.orderId);
    if (!order) {
      return { ok: false, error: "Buyurtma topilmadi." };
    }
    if (order.status !== "pending") {
      return { ok: false, error: "Ushbu buyurtma allaqachon ko\u2018rib chiqilgan." };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const cleanAdminNote = typeof params.adminNote === "string" && params.adminNote.trim() ? params.adminNote.trim().slice(0, 180) : null;
    const nextStatus = params.action === "approve" ? "paid" : "rejected";
    const upd = db.prepare(
      "UPDATE heart_topup_orders SET status = ?, admin_note = ?, resolved_at = ? WHERE id = ? AND status = 'pending'"
    ).run(nextStatus, cleanAdminNote, now, order.id);
    if (upd.changes === 0) {
      return { ok: false, error: "Buyurtma holatini yangilab bo\u2018lmadi." };
    }
    if (params.action === "approve") {
      db.prepare("UPDATE users SET hearts = hearts + ? WHERE id = ?").run(
        order.hearts_amount,
        order.user_id
      );
      db.prepare(
        "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
      ).run(
        crypto3.randomUUID(),
        order.user_id,
        order.hearts_amount,
        `Do\u2018kon to\u2018ldirish tasdiqlandi: ${order.package_title} (+${order.hearts_amount} \u{1F6AC})`,
        now
      );
      createNotification(
        order.user_id,
        "reward",
        "Balans to\u2018ldirildi!",
        `${order.package_title} (+${order.hearts_amount} \u{1F6AC}) buyurtmangiz administrator tomonidan tasdiqlandi.`
      );
    } else {
      createNotification(
        order.user_id,
        "warning",
        "Buyurtma rad etildi",
        `${order.package_title} buyurtmangiz rad etildi.${cleanAdminNote ? ` Izoh: ${cleanAdminNote}` : ""}`
      );
    }
    const owner = getUserById(order.user_id);
    const resultOrder = {
      id: order.id,
      userId: order.user_id,
      username: owner?.username,
      displayName: owner ? owner.display_name || owner.username : void 0,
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
      resolvedAt: now
    };
    return {
      ok: true,
      order: resultOrder,
      updatedUser: owner ? mapUserRow(owner) : null
    };
  });
  return tx.immediate();
}
function getPlayerDossier(userId, fallback) {
  if (userId.startsWith("bot-")) {
    const rankProgress2 = calculateRankProgress(0);
    const cleanName = (fallback?.displayName || fallback?.username || "Mashq o\u2018yinchisi").replace(
      /^\[Bot\]\s*/,
      ""
    );
    return {
      userId,
      displayName: cleanName,
      username: (fallback?.username || cleanName).replace(/^\[Bot\]\s*/, ""),
      avatarId: fallback?.avatarId || "gentleman",
      avatarUrl: fallback?.avatarUrl ?? null,
      isBot: true,
      isAdmin: false,
      rating: 0,
      currentRankTitle: rankProgress2.currentRank.title,
      nextRankTitle: rankProgress2.nextRank?.title ?? null,
      nextThreshold: rankProgress2.nextThreshold,
      pointsRemaining: rankProgress2.pointsRemaining,
      progressPercent: 0,
      weeklyPoints: 0,
      weeklyRank: 0,
      gamesPlayed: 0,
      wins: 0,
      survivedCount: 0,
      factionStats: {
        town: { games: 0, wins: 0 },
        mafia: { games: 0, wins: 0 },
        manyak: { games: 0, wins: 0 }
      },
      bestRole: null
    };
  }
  const user = getUserById(userId);
  if (!user) return null;
  const rankProgress = calculateRankProgress(user.rating);
  const mpRows = db.prepare(
    `SELECT mp.role, mp.is_winner as isWinner, mp.survived, mp.rating_delta as ratingDelta, m.ended_at as endedAt
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.user_id = ?`
  ).all(userId);
  let survivedCount = 0;
  const factionStats = {
    town: { games: 0, wins: 0 },
    mafia: { games: 0, wins: 0 },
    manyak: { games: 0, wins: 0 }
  };
  const roleAgg = /* @__PURE__ */ new Map();
  for (const row of mpRows) {
    if (row.survived) survivedCount += 1;
    const isWin = Boolean(row.isWinner);
    if (row.role === "manyak") {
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
  let bestRole = null;
  for (const [role, agg] of roleAgg.entries()) {
    if (!bestRole || agg.wins > bestRole.wins || agg.wins === bestRole.wins && agg.games > bestRole.games) {
      bestRole = { role, games: agg.games, wins: agg.wins };
    }
  }
  const weekAgoIso = new Date(Date.now() - 7 * 24 * 60 * 60 * 1e3).toISOString();
  const weeklyRow = db.prepare(
    `SELECT COALESCE(SUM(mp.rating_delta), 0) as pts
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE mp.user_id = ? AND m.ended_at >= ?`
  ).get(userId, weekAgoIso);
  const weeklyPoints = Math.max(0, weeklyRow?.pts ?? 0);
  const weeklyRankRows = db.prepare(
    `SELECT u.id as userId,
              COALESCE(SUM(CASE WHEN m.ended_at >= ? THEN mp.rating_delta ELSE 0 END), 0) as pts,
              u.rating as rating
       FROM users u
       LEFT JOIN match_players mp ON mp.user_id = u.id
       LEFT JOIN matches m ON m.id = mp.match_id
       GROUP BY u.id
       ORDER BY pts DESC, u.rating DESC, u.wins DESC, u.created_at ASC`
  ).all(weekAgoIso);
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
    isAdmin: user.role === "admin",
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
    vipTier: vipActive ? user.vip_tier || "gold" : null,
    vipExpiresAt: vipActive ? user.vip_expires_at ?? null : null,
    cosmetics
  };
}
function getAdminShopOverview() {
  const products = listShopProducts(true).map((p) => {
    const agg = db.prepare(
      "SELECT COALESCE(SUM(quantity), 0) as sold, COALESCE(SUM(total_price), 0) as rev FROM shop_purchases WHERE product_id = ?"
    ).get(p.id);
    return {
      ...p,
      totalSold: agg.sold,
      totalRevenueHearts: agg.rev
    };
  });
  const recentPurchases = db.prepare(
    `SELECT
         p.id,
         p.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(sp.name, 'Mahsulot') as productName,
         p.quantity,
         p.total_price as totalPrice,
         p.created_at as createdAt
       FROM shop_purchases p
       LEFT JOIN users u ON u.id = p.user_id
       LEFT JOIN shop_products sp ON sp.id = p.product_id
       ORDER BY p.created_at DESC
       LIMIT 40`
  ).all();
  const heartOrders = getAdminHeartOrders(60);
  const heartPackages = listHeartPackages(true);
  const tableThemes = getEffectiveTableThemes();
  return { products, heartPackages, tableThemes, recentPurchases, heartOrders };
}
function createShopProductAdmin(params) {
  const slug = sanitizeCodeToken(params.slug, 40).toLowerCase();
  const name = params.name.trim().slice(0, 60);
  const description = params.description.trim().slice(0, 240);
  const price = parseStrictInteger(params.priceHearts);
  if (slug.length < 2) return { ok: false, error: "Mahsulot kodi (slug) kamida 2 ta belgi bo\u2018lsin." };
  if (name.length < 2) return { ok: false, error: "Mahsulot nomi kamida 2 ta belgi bo\u2018lsin." };
  if (price === null || price < 0 || price > 1e5) {
    return { ok: false, error: "Narx 0 dan 100000 gacha bo\u2018lishi kerak." };
  }
  const dup = db.prepare("SELECT 1 FROM shop_products WHERE slug = ?").get(slug);
  if (dup) return { ok: false, error: "Bunday slug bilan mahsulot allaqachon mavjud." };
  const id = `prod-${crypto3.randomUUID().slice(0, 8)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const isActive = params.isActive === false ? 0 : 1;
  const safeType = normalizeShopItemType(params.itemType);
  db.prepare(
    `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, slug, name, description, safeType, price, isActive, now, now);
  const row = db.prepare("SELECT * FROM shop_products WHERE id = ?").get(id);
  return { ok: true, product: mapProduct(row) };
}
function updateShopProductAdmin(productId, params) {
  const existing = db.prepare("SELECT * FROM shop_products WHERE id = ?").get(productId);
  if (!existing) return { ok: false, error: "Mahsulot topilmadi." };
  const nextName = params.name !== void 0 ? params.name.trim().slice(0, 60) : existing.name;
  const nextDesc = params.description !== void 0 ? params.description.trim().slice(0, 240) : existing.description;
  const nextPrice = params.priceHearts !== void 0 ? parseStrictInteger(params.priceHearts) : existing.price_hearts;
  const nextActive = params.isActive !== void 0 ? params.isActive ? 1 : 0 : existing.is_active;
  if (nextName.length < 2) return { ok: false, error: "Mahsulot nomi kamida 2 ta belgi bo\u2018lsin." };
  if (nextPrice === null || nextPrice < 0 || nextPrice > 1e5) {
    return { ok: false, error: "Narx 0 dan 100000 gacha bo\u2018lishi kerak." };
  }
  db.prepare(
    "UPDATE shop_products SET name = ?, description = ?, price_hearts = ?, is_active = ?, updated_at = ? WHERE id = ?"
  ).run(nextName, nextDesc, nextPrice, nextActive, (/* @__PURE__ */ new Date()).toISOString(), productId);
  const updated = db.prepare("SELECT * FROM shop_products WHERE id = ?").get(productId);
  return { ok: true, product: mapProduct(updated) };
}
function deleteShopProductAdmin(productId) {
  const existing = db.prepare("SELECT id, name FROM shop_products WHERE id = ?").get(productId);
  if (!existing) return { ok: false, error: "Mahsulot topilmadi." };
  const purchaseCnt = db.prepare("SELECT COUNT(*) as c FROM shop_purchases WHERE product_id = ?").get(productId).c;
  if (purchaseCnt > 0) {
    return {
      ok: false,
      error: `\xAB${existing.name}\xBB bo\u2018yicha ${purchaseCnt} ta xarid tarixi bor. Uni o\u2018chirish o\u2018rniga \xABNofaol\xBB (O\u2018chirish) holatiga o\u2018tkazing.`
    };
  }
  db.prepare("DELETE FROM user_inventory WHERE product_id = ?").run(productId);
  db.prepare("DELETE FROM shop_products WHERE id = ?").run(productId);
  return { ok: true };
}
function createHeartPackageAdmin(params) {
  const title = params.title.trim().slice(0, 60);
  const heartsAmount = parseStrictInteger(params.heartsAmount);
  const starsPrice = parseStrictInteger(params.starsPrice);
  const uzsPrice = parseStrictInteger(params.uzsPrice);
  const sortOrder = params.sortOrder !== void 0 ? parseStrictInteger(params.sortOrder) : 10;
  const bonusLabel = typeof params.bonusLabel === "string" && params.bonusLabel.trim() ? params.bonusLabel.trim().slice(0, 40) : null;
  if (title.length < 2) return { ok: false, error: "To\u2018plam nomi kamida 2 ta belgi bo\u2018lsin." };
  if (heartsAmount === null || heartsAmount < 1 || heartsAmount > 1e6) {
    return { ok: false, error: "\u{1F6AC} miqdori 1 dan 1 000 000 gacha bo\u2018lishi kerak." };
  }
  if (starsPrice === null || starsPrice < 1 || starsPrice > 1e5) {
    return { ok: false, error: "Stars narxi 1 dan 100 000 gacha bo\u2018lishi kerak." };
  }
  if (uzsPrice === null || uzsPrice < 0 || uzsPrice > 1e8) {
    return { ok: false, error: "So\u2018m narxi noto\u2018g\u2018ri." };
  }
  if (sortOrder === null) {
    return { ok: false, error: "Tartib raqami butun son bo\u2018lishi kerak." };
  }
  const rawSlug = params.slug ? sanitizeCodeToken(params.slug, 40).toLowerCase() : `hearts_${heartsAmount}`;
  let slug = rawSlug.length >= 2 ? rawSlug : `hearts_${heartsAmount}`;
  let suffix = 1;
  while (db.prepare("SELECT 1 FROM shop_heart_packages WHERE slug = ?").get(slug)) {
    slug = `${rawSlug.slice(0, 32)}_${suffix++}`;
  }
  const id = `pkg-${crypto3.randomUUID().slice(0, 8)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const isActive = params.isActive === false ? 0 : 1;
  db.prepare(
    `INSERT INTO shop_heart_packages
     (id, slug, title, hearts_amount, bonus_label, stars_price, uzs_price, is_active, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(id, slug, title, heartsAmount, bonusLabel, starsPrice, uzsPrice, isActive, sortOrder, now);
  const row = db.prepare("SELECT * FROM shop_heart_packages WHERE id = ?").get(id);
  return { ok: true, package: mapHeartPackage(row) };
}
function updateHeartPackageAdmin(packageId, params) {
  const existing = db.prepare("SELECT * FROM shop_heart_packages WHERE id = ?").get(packageId);
  if (!existing) return { ok: false, error: "\u{1F6AC} to\u2018plami topilmadi." };
  const title = params.title !== void 0 ? params.title.trim().slice(0, 60) : existing.title;
  const heartsAmount = params.heartsAmount !== void 0 ? parseStrictInteger(params.heartsAmount) : existing.hearts_amount;
  const starsPrice = params.starsPrice !== void 0 ? parseStrictInteger(params.starsPrice) : existing.stars_price;
  const uzsPrice = params.uzsPrice !== void 0 ? parseStrictInteger(params.uzsPrice) : existing.uzs_price;
  const sortOrder = params.sortOrder !== void 0 ? parseStrictInteger(params.sortOrder) : existing.sort_order;
  const isActive = params.isActive !== void 0 ? params.isActive ? 1 : 0 : existing.is_active;
  const bonusLabel = params.bonusLabel !== void 0 ? params.bonusLabel && params.bonusLabel.trim() ? params.bonusLabel.trim().slice(0, 40) : null : existing.bonus_label;
  if (title.length < 2) return { ok: false, error: "To\u2018plam nomi kamida 2 ta belgi bo\u2018lsin." };
  if (heartsAmount === null || heartsAmount < 1 || heartsAmount > 1e6) {
    return { ok: false, error: "\u{1F6AC} miqdori 1 dan 1 000 000 gacha bo\u2018lishi kerak." };
  }
  if (starsPrice === null || starsPrice < 1 || starsPrice > 1e5) {
    return { ok: false, error: "Stars narxi 1 dan 100 000 gacha bo\u2018lishi kerak." };
  }
  if (uzsPrice === null || uzsPrice < 0 || uzsPrice > 1e8) {
    return { ok: false, error: "So\u2018m narxi noto\u2018g\u2018ri." };
  }
  if (sortOrder === null) {
    return { ok: false, error: "Tartib raqami butun son bo\u2018lishi kerak." };
  }
  db.prepare(
    `UPDATE shop_heart_packages
     SET title = ?, hearts_amount = ?, bonus_label = ?, stars_price = ?, uzs_price = ?, is_active = ?, sort_order = ?
     WHERE id = ?`
  ).run(title, heartsAmount, bonusLabel, starsPrice, uzsPrice, isActive, sortOrder, packageId);
  const row = db.prepare("SELECT * FROM shop_heart_packages WHERE id = ?").get(packageId);
  return { ok: true, package: mapHeartPackage(row) };
}
function deleteHeartPackageAdmin(packageId) {
  const existing = db.prepare("SELECT id, title FROM shop_heart_packages WHERE id = ?").get(packageId);
  if (!existing) return { ok: false, error: "\u{1F6AC} to\u2018plami topilmadi." };
  const orderCnt = db.prepare("SELECT COUNT(*) as c FROM heart_topup_orders WHERE package_id = ?").get(packageId).c;
  if (orderCnt > 0) {
    return {
      ok: false,
      error: `\xAB${existing.title}\xBB bo\u2018yicha ${orderCnt} ta buyurtma tarixi bor. Uni o\u2018chirish o\u2018rniga nofaol qiling.`
    };
  }
  db.prepare("DELETE FROM shop_heart_packages WHERE id = ?").run(packageId);
  return { ok: true };
}
function applyReferralOnNewUser(params) {
  const code = sanitizeCodeToken(params.referralCode, 32).toUpperCase();
  if (!code) return { applied: false, rewardHearts: 0, suspicious: false };
  const tx = db.transaction(() => {
    const referrer = db.prepare("SELECT id, username, telegram_id, is_banned FROM users WHERE referral_code = ?").get(code);
    if (!referrer) {
      return { applied: false, rewardHearts: 0, suspicious: false };
    }
    if (referrer.id === params.newUserId) {
      return { applied: false, rewardHearts: 0, suspicious: true, reason: "O\u2018zini o\u2018zi taklif qilish" };
    }
    if (referrer.is_banned) {
      return { applied: false, rewardHearts: 0, suspicious: true, reason: "Taklif qiluvchi bloklangan" };
    }
    const alreadyReferred = db.prepare("SELECT 1 FROM referrals WHERE referred_user_id = ?").get(params.newUserId);
    if (alreadyReferred) {
      return { applied: false, rewardHearts: 0, suspicious: false };
    }
    let isSuspicious = false;
    let suspiciousReason = null;
    if (params.ipHash) {
      const sinceIso = new Date(Date.now() - 24 * 60 * 60 * 1e3).toISOString();
      const sameIpCount = db.prepare(
        "SELECT COUNT(*) as c FROM referrals WHERE ip_hash = ? AND created_at >= ?"
      ).get(params.ipHash, sinceIso).c;
      if (sameIpCount >= 2) {
        isSuspicious = true;
        suspiciousReason = "Bir xil tarmoqdan (IP) bir nechta tezkor ro\u2018yxatdan o\u2018tish";
      }
    }
    if (!isSuspicious) {
      const hourAgoIso = new Date(Date.now() - 60 * 60 * 1e3).toISOString();
      const burstCount = db.prepare(
        "SELECT COUNT(*) as c FROM referrals WHERE referrer_id = ? AND created_at >= ?"
      ).get(referrer.id, hourAgoIso).c;
      if (burstCount >= 10) {
        isSuspicious = true;
        suspiciousReason = "1 soat ichida juda ko\u2018p takliflar";
      }
    }
    const configuredReward = getReferralRewardHearts();
    const rewardGranted = !isSuspicious && configuredReward > 0;
    const rewardHearts = rewardGranted ? configuredReward : 0;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `INSERT INTO referrals (id, referrer_id, referred_user_id, code_used, reward_hearts, reward_granted, is_suspicious, suspicious_reason, ip_hash, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto3.randomUUID(),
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
    db.prepare("UPDATE users SET referred_by_user_id = ? WHERE id = ?").run(
      referrer.id,
      params.newUserId
    );
    const referredRow = db.prepare("SELECT username FROM users WHERE id = ?").get(params.newUserId);
    const referredUsername = referredRow?.username || "yangi_oyinchi";
    if (rewardGranted) {
      db.prepare("UPDATE users SET hearts = hearts + ? WHERE id = ?").run(
        rewardHearts,
        referrer.id
      );
      db.prepare(
        "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
      ).run(
        crypto3.randomUUID(),
        referrer.id,
        rewardHearts,
        "Do\u2018st taklif qilish mukofoti",
        now
      );
      createNotification(
        referrer.id,
        "reward",
        "Yangi do\u2018st qo\u2018shildi!",
        `Sizning do\u2018stingiz: @${referredUsername} botdan ro\u2018yxatdan o\u2018tdi va sizga ${rewardHearts} \u{1F6AC} berildi!`
      );
    }
    return {
      applied: true,
      rewardHearts,
      suspicious: isSuspicious,
      reason: suspiciousReason ?? void 0,
      referrerId: referrer.id,
      referrerTelegramId: referrer.telegram_id ?? null,
      referredUsername
    };
  });
  return tx.immediate();
}
function getUserReferralSummary(userId, baseUrl, botUsername) {
  const code = ensureUserReferralCode(userId);
  const invitePath = `/invite/${encodeURIComponent(code)}`;
  const inviteUrl = buildShortInviteLink("ref", code, baseUrl, botUsername);
  const rows = db.prepare(
    `SELECT
         r.id,
         r.referred_user_id as referredUserId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
         r.reward_hearts as rewardHearts,
         r.reward_granted as rewardGranted,
         r.is_suspicious as isSuspicious,
         r.created_at as createdAt
       FROM referrals r
       LEFT JOIN users u ON u.id = r.referred_user_id
       WHERE r.referrer_id = ?
       ORDER BY r.created_at DESC
       LIMIT 100`
  ).all(userId);
  const invitedUsers = rows.map((r) => ({
    ...r,
    rewardGranted: Boolean(r.rewardGranted),
    isSuspicious: Boolean(r.isSuspicious)
  }));
  const totals = db.prepare(
    "SELECT COUNT(*) as cnt, COALESCE(SUM(CASE WHEN reward_granted = 1 THEN reward_hearts ELSE 0 END), 0) as earned FROM referrals WHERE referrer_id = ?"
  ).get(userId);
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
      createdAt: u.createdAt
    }))
  };
}
function getAdminReferralOverview() {
  const stats = db.prepare(
    `SELECT
         COUNT(*) as totalReferrals,
         COALESCE(SUM(CASE WHEN reward_granted = 1 THEN 1 ELSE 0 END), 0) as grantedReferrals,
         COALESCE(SUM(CASE WHEN is_suspicious = 1 THEN 1 ELSE 0 END), 0) as suspiciousReferrals,
         COALESCE(SUM(CASE WHEN reward_granted = 1 THEN reward_hearts ELSE 0 END), 0) as totalRewardsPaid
       FROM referrals`
  ).get();
  const rows = db.prepare(
    `SELECT
         r.id,
         r.referrer_id as referrerId,
         COALESCE(ref.username, 'Noma\u2019lum') as referrerUsername,
         r.referred_user_id as referredUserId,
         COALESCE(tgt.username, 'Noma\u2019lum') as referredUsername,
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
  ).all();
  return {
    rewardHeartsPerInvite: getReferralRewardHearts(),
    stats,
    items: rows.map((r) => ({
      ...r,
      rewardGranted: Boolean(r.rewardGranted),
      isSuspicious: Boolean(r.isSuspicious)
    }))
  };
}
function loadTableThemeOverrides() {
  const raw = getAppConfig("table_themes_overrides");
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw);
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}
function getEffectiveTableThemes() {
  const overrides = loadTableThemeOverrides();
  return TABLE_THEMES.map((base) => {
    const ov = overrides[base.id];
    if (!ov) return base;
    return {
      ...base,
      name: typeof ov.name === "string" && ov.name.trim().length >= 2 ? ov.name.trim().slice(0, 60) : base.name,
      description: typeof ov.description === "string" && ov.description.trim().length >= 4 ? ov.description.trim().slice(0, 220) : base.description,
      priceHearts: typeof ov.priceHearts === "number" && Number.isFinite(ov.priceHearts) && ov.priceHearts >= 0 ? Math.trunc(ov.priceHearts) : base.priceHearts
    };
  });
}
function getEffectiveTableTheme(themeId) {
  const found = getEffectiveTableThemes().find((t) => t.id === themeId);
  return found ?? getTableTheme(themeId);
}
function updateTableThemeAdmin(themeId, params) {
  if (!isValidTableThemeId(themeId)) {
    return { ok: false, error: "Bunday stol foni topilmadi." };
  }
  const overrides = loadTableThemeOverrides();
  const current = getEffectiveTableTheme(themeId);
  const nextName = params.name !== void 0 ? params.name.trim().slice(0, 60) : current.name;
  const nextDesc = params.description !== void 0 ? params.description.trim().slice(0, 220) : current.description;
  const nextPrice = params.priceHearts !== void 0 ? parseStrictInteger(params.priceHearts) : current.priceHearts;
  if (nextName.length < 2) return { ok: false, error: "Stol nomi kamida 2 ta belgi bo\u2018lsin." };
  if (nextPrice === null || nextPrice < 0 || nextPrice > 1e5) {
    return { ok: false, error: "Narx 0 dan 100 000 gacha bo\u2018lishi kerak." };
  }
  overrides[themeId] = { name: nextName, description: nextDesc, priceHearts: nextPrice };
  setAppConfig("table_themes_overrides", JSON.stringify(overrides));
  return { ok: true, theme: getEffectiveTableTheme(themeId) };
}
function getUserTableThemes(userId) {
  const user = getUserById(userId);
  const ownedRows = db.prepare("SELECT theme_id FROM user_table_themes WHERE user_id = ?").all(userId);
  const effectiveThemes = getEffectiveTableThemes();
  const ownedSet = /* @__PURE__ */ new Set([DEFAULT_TABLE_THEME_ID]);
  for (const t of effectiveThemes) {
    if (t.priceHearts === 0) ownedSet.add(t.id);
  }
  for (const row of ownedRows) {
    if (isValidTableThemeId(row.theme_id)) {
      ownedSet.add(row.theme_id);
    }
  }
  const rawEquipped = user?.equipped_table_theme;
  const equippedThemeId = isValidTableThemeId(rawEquipped) && ownedSet.has(rawEquipped) ? rawEquipped : DEFAULT_TABLE_THEME_ID;
  return {
    themes: effectiveThemes,
    ownedThemeIds: Array.from(ownedSet),
    equippedThemeId
  };
}
function purchaseTableTheme(params) {
  if (!isValidTableThemeId(params.themeId)) {
    return { ok: false, error: "Bunday stol foni topilmadi." };
  }
  const theme = getEffectiveTableTheme(params.themeId);
  const tx = db.transaction(() => {
    const user = getUserById(params.userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    const alreadyOwned = theme.priceHearts === 0 || Boolean(
      db.prepare("SELECT 1 FROM user_table_themes WHERE user_id = ? AND theme_id = ?").get(params.userId, theme.id)
    );
    if (alreadyOwned) {
      if (params.equipNow !== false) {
        db.prepare("UPDATE users SET equipped_table_theme = ? WHERE id = ?").run(
          theme.id,
          params.userId
        );
      }
      const updated2 = getUserById(params.userId);
      const info2 = getUserTableThemes(params.userId);
      return {
        ok: true,
        duplicate: true,
        user: mapUserRow(updated2),
        ownedThemeIds: info2.ownedThemeIds,
        equippedThemeId: info2.equippedThemeId
      };
    }
    const deducted = db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ? AND hearts >= ?").run(theme.priceHearts, params.userId, theme.priceHearts);
    if (deducted.changes !== 1) {
      return {
        ok: false,
        error: `Balans yetarli emas (${theme.priceHearts} \u{1F6AC} kerak).`
      };
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      "INSERT INTO user_table_themes (user_id, theme_id, price_paid, purchased_at) VALUES (?, ?, ?, ?)"
    ).run(params.userId, theme.id, theme.priceHearts, nowIso);
    db.prepare(
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).run(
      crypto3.randomUUID(),
      params.userId,
      -theme.priceHearts,
      `Stol foni: ${theme.name}`,
      nowIso
    );
    if (params.equipNow !== false) {
      db.prepare("UPDATE users SET equipped_table_theme = ? WHERE id = ?").run(
        theme.id,
        params.userId
      );
    }
    createNotification(
      params.userId,
      "reward",
      "Yangi stol foni olindi!",
      `\xAB${theme.name}\xBB stol foni sizning kolleksiyangizga qo\u2018shildi.`
    );
    const updated = getUserById(params.userId);
    const info = getUserTableThemes(params.userId);
    return {
      ok: true,
      duplicate: false,
      user: mapUserRow(updated),
      ownedThemeIds: info.ownedThemeIds,
      equippedThemeId: info.equippedThemeId
    };
  });
  return tx.immediate();
}
function equipTableTheme(userId, themeId) {
  if (!isValidTableThemeId(themeId)) {
    return { ok: false, error: "Bunday stol foni topilmadi." };
  }
  const info = getUserTableThemes(userId);
  if (!info.ownedThemeIds.includes(themeId)) {
    return { ok: false, error: "Bu stol fonini avval sotib oling." };
  }
  db.prepare("UPDATE users SET equipped_table_theme = ? WHERE id = ?").run(themeId, userId);
  const updated = getUserById(userId);
  if (!updated) return { ok: false, error: "Foydalanuvchi topilmadi." };
  return {
    ok: true,
    user: mapUserRow(updated),
    equippedThemeId: themeId
  };
}
function getLeaderboard(params) {
  const safePeriod = params.period === "week" || params.period === "month" ? params.period : "all";
  const safeFaction = params.faction === "town" || params.faction === "mafia" ? params.faction : "all";
  const safeLimit = Math.max(10, Math.min(100, Math.trunc(params.limit ?? 50)));
  const cutoffIso = safePeriod === "week" ? new Date(Date.now() - 7 * 24 * 60 * 60 * 1e3).toISOString() : safePeriod === "month" ? new Date(Date.now() - 30 * 24 * 60 * 60 * 1e3).toISOString() : null;
  const users = db.prepare(
    `SELECT id, display_name, username, avatar_id, avatar_url, rating, wins, games_played, created_at
       FROM users
       WHERE is_banned = 0 AND username NOT LIKE '[Bot]%' AND id NOT LIKE 'bot-%'`
  ).all();
  const matchSql = cutoffIso ? `SELECT mp.user_id as userId, mp.role, mp.is_winner as isWinner, mp.rating_delta as ratingDelta
       FROM match_players mp
       JOIN matches m ON m.id = mp.match_id
       WHERE m.ended_at >= ?` : `SELECT mp.user_id as userId, mp.role, mp.is_winner as isWinner, mp.rating_delta as ratingDelta
       FROM match_players mp`;
  const mpRows = cutoffIso ? db.prepare(matchSql).all(cutoffIso) : db.prepare(matchSql).all();
  const aggMap = /* @__PURE__ */ new Map();
  for (const row of mpRows) {
    if (safeFaction === "mafia" && !isMafiaRole(row.role)) continue;
    if (safeFaction === "town" && (isMafiaRole(row.role) || row.role === "manyak")) continue;
    const cur = aggMap.get(row.userId) ?? { games: 0, wins: 0, deltaSum: 0 };
    cur.games += 1;
    if (row.isWinner) cur.wins += 1;
    cur.deltaSum += row.ratingDelta;
    aggMap.set(row.userId, cur);
  }
  const rankedRaw = users.map((u) => {
    const agg = aggMap.get(u.id) ?? { games: 0, wins: 0, deltaSum: 0 };
    const gamesPlayed = safePeriod === "all" && safeFaction === "all" ? Math.max(u.games_played, agg.games) : agg.games;
    const wins = safePeriod === "all" && safeFaction === "all" ? Math.max(u.wins, agg.wins) : agg.wins;
    const points = safePeriod === "all" && safeFaction === "all" ? Math.max(0, u.rating) : Math.max(0, agg.deltaSum + wins * 20);
    const winRate = gamesPlayed > 0 ? Math.round(wins / gamesPlayed * 100) : 0;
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
      createdAt: u.created_at
    };
  });
  rankedRaw.sort((a, b) => {
    if (b.points !== a.points) return b.points - a.points;
    if (b.wins !== a.wins) return b.wins - a.wins;
    if (b.rating !== a.rating) return b.rating - a.rating;
    return a.createdAt.localeCompare(b.createdAt);
  });
  const rankedEntries = rankedRaw.map((item, idx) => ({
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
    rankTitle: item.rankTitle
  }));
  const me = rankedEntries.find((e) => e.userId === params.viewerUserId) ?? null;
  const tenthPoints = rankedEntries.length >= 10 ? rankedEntries[9].points : 0;
  const pointsToTopTen = me && me.rank > 10 ? Math.max(0, tenthPoints - me.points + 1) : 0;
  return {
    period: safePeriod,
    faction: safeFaction,
    entries: rankedEntries.slice(0, safeLimit),
    me,
    pointsToTopTen,
    totalPlayers: rankedEntries.length
  };
}

// server/auth.ts
var SESSION_COOKIE_NAME = "qs_session";
var SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1e3;
var RESET_TTL_MS = 15 * 60 * 1e3;
var NEUTRAL_AVATARS = [
  "gentleman",
  "lady",
  "detective",
  "elder",
  "investigator",
  "healer",
  "patroness",
  "stranger"
];
var LEGACY_TO_NEUTRAL = {
  don: "elder",
  komissar: "investigator",
  doktor: "healer",
  mashuqa: "patroness",
  manyak: "stranger"
};
function sanitizeAvatarId(avatarId) {
  if (typeof avatarId === "string") {
    if (NEUTRAL_AVATARS.includes(avatarId)) {
      return avatarId;
    }
    if (LEGACY_TO_NEUTRAL[avatarId]) {
      return LEGACY_TO_NEUTRAL[avatarId];
    }
  }
  return "gentleman";
}
function hashPassword(password) {
  const salt = crypto4.randomBytes(16).toString("hex");
  const derived = crypto4.scryptSync(password, salt, 64).toString("hex");
  return `${salt}:${derived}`;
}
function verifyPassword(password, stored) {
  const parts = stored.split(":");
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto4.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, "hex");
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto4.timingSafeEqual(actualBuf, expectedBuf);
}
var WS_FALLBACK_KEY = crypto4.randomBytes(32).toString("hex");
function getWsSigningKey() {
  const base = process.env.WS_AUTH_SECRET?.trim() || process.env.SESSION_SECRET?.trim() || process.env.TELEGRAM_BOT_TOKEN?.trim() || WS_FALLBACK_KEY;
  return crypto4.createHmac("sha256", base).update("qora-shahar-ws-auth-v1").digest();
}
function hashToken(rawToken) {
  return crypto4.createHash("sha256").update(rawToken).digest("hex");
}
function issueWsAuthToken(userId, sessionRawToken, ttlMs = 15 * 60 * 1e3) {
  const sessTag = hashToken(sessionRawToken).slice(0, 16);
  const expiresAt = Date.now() + Math.max(3e4, ttlMs);
  const payload = `${userId}.${expiresAt}.${sessTag}`;
  const sig = crypto4.createHmac("sha256", getWsSigningKey()).update(payload).digest("base64url");
  return `${payload}.${sig}`;
}
function verifyWsAuthToken(wsToken) {
  if (!wsToken || typeof wsToken !== "string") return null;
  const parts = wsToken.trim().split(".");
  if (parts.length !== 4) return null;
  const [userId, expRaw, sessTag, providedSig] = parts;
  if (!userId || !expRaw || !sessTag || !providedSig) return null;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const payload = `${userId}.${expRaw}.${sessTag}`;
  const expectedSig = crypto4.createHmac("sha256", getWsSigningKey()).update(payload).digest("base64url");
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto4.timingSafeEqual(a, b)) return null;
  const now = Date.now();
  const activeSession = db.prepare(
    "SELECT token_hash FROM sessions WHERE user_id = ? AND expires_at > ? AND substr(token_hash, 1, 16) = ? LIMIT 1"
  ).get(userId, now, sessTag);
  if (!activeSession) return null;
  const user = getUserById(userId);
  if (!user || isUserCurrentlyBanned(user)) return null;
  return mapUserRow(user);
}
async function verifyWsAuthTokenWithPgFallback(wsToken) {
  const local = verifyWsAuthToken(wsToken);
  if (local || !isPostgresSyncActive()) return local;
  if (!wsToken || typeof wsToken !== "string") return null;
  const parts = wsToken.trim().split(".");
  if (parts.length !== 4) return null;
  const [userId, expRaw, sessTag, providedSig] = parts;
  if (!userId || !expRaw || !sessTag || !providedSig) return null;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;
  const payload = `${userId}.${expRaw}.${sessTag}`;
  const expectedSig = crypto4.createHmac("sha256", getWsSigningKey()).update(payload).digest("base64url");
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto4.timingSafeEqual(a, b)) return null;
  await hydrateSessionByUserAndPrefixFromPg(userId, sessTag);
  return verifyWsAuthToken(wsToken);
}
function createUserSession(userId) {
  const rawToken = crypto4.randomBytes(32).toString("hex");
  const tokenHash = hashToken(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare("INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)").run(
    tokenHash,
    userId,
    expiresAt
  );
  return rawToken;
}
function revokeSession(rawToken) {
  const tokenHash = hashToken(rawToken);
  db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
}
function revokeAllUserSessions(userId, exceptRawToken) {
  if (exceptRawToken) {
    const keepHash = hashToken(exceptRawToken);
    db.prepare("DELETE FROM sessions WHERE user_id = ? AND token_hash != ?").run(userId, keepHash);
  } else {
    db.prepare("DELETE FROM sessions WHERE user_id = ?").run(userId);
  }
}
function resolveSessionUser(rawToken) {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const session = db.prepare("SELECT user_id, expires_at FROM sessions WHERE token_hash = ?").get(tokenHash);
  if (!session) return null;
  const now = Date.now();
  if (now > session.expires_at) {
    db.prepare("DELETE FROM sessions WHERE token_hash = ?").run(tokenHash);
    return null;
  }
  const user = getUserById(session.user_id);
  if (!user || isUserCurrentlyBanned(user)) return null;
  if (session.expires_at - now < SESSION_TTL_MS / 2) {
    db.prepare("UPDATE sessions SET expires_at = ? WHERE token_hash = ?").run(
      now + SESSION_TTL_MS,
      tokenHash
    );
  }
  return mapUserRow(user);
}
function extractCookies(req, name) {
  const raw = req.headers.cookie;
  if (!raw) return [];
  const results = [];
  const parts = raw.split(";");
  for (const part of parts) {
    const idx = part.indexOf("=");
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      if (!val) continue;
      try {
        results.push(decodeURIComponent(val));
      } catch {
      }
    }
  }
  return results;
}
function inspectRequestSession(req) {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith("Bearer ")) {
    const bearerToken = authHeader.slice(7).trim();
    const user = bearerToken ? resolveSessionUser(bearerToken) : null;
    return {
      session: user ? { user, token: bearerToken, source: "bearer", hasDuplicateCookie: false } : null,
      hadBearer: true,
      hadCookie: false,
      cookieCount: 0
    };
  }
  const cookieTokens = extractCookies(req, SESSION_COOKIE_NAME);
  if (cookieTokens.length === 0) {
    return { session: null, hadBearer: false, hadCookie: false, cookieCount: 0 };
  }
  for (let i = cookieTokens.length - 1; i >= 0; i -= 1) {
    const token = cookieTokens[i];
    const user = resolveSessionUser(token);
    if (user) {
      return {
        session: {
          user,
          token,
          source: "cookie",
          hasDuplicateCookie: cookieTokens.length > 1
        },
        hadBearer: false,
        hadCookie: true,
        cookieCount: cookieTokens.length
      };
    }
  }
  return {
    session: null,
    hadBearer: false,
    hadCookie: true,
    cookieCount: cookieTokens.length
  };
}
function setSessionCookie(req, res, token) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1e3)}`
  ];
  if (isHttps) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}
function clearSessionCookie(req, res) {
  const isHttps = req.secure || req.headers["x-forwarded-proto"] === "https";
  const parts = [`${SESSION_COOKIE_NAME}=`, "Path=/", "HttpOnly", "Max-Age=0"];
  if (isHttps) {
    parts.push("SameSite=None", "Secure", "Partitioned");
  } else {
    parts.push("SameSite=Lax");
  }
  res.setHeader("Set-Cookie", parts.join("; "));
}
async function resolveSessionUserWithPgFallback(rawToken) {
  const local = resolveSessionUser(rawToken);
  if (local || !isPostgresSyncActive() || !rawToken || rawToken.length < 16) {
    return local;
  }
  const hydrated = await hydrateSessionByHashFromPg(hashToken(rawToken));
  if (!hydrated) return null;
  return resolveSessionUser(rawToken);
}
async function inspectRequestSessionWithPgFallback(req) {
  const local = inspectRequestSession(req);
  if (local.session || !isPostgresSyncActive() || !local.hadBearer && !local.hadCookie) {
    return local;
  }
  if (local.hadBearer) {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith("Bearer ") ? authHeader.slice(7).trim() : "";
    if (bearerToken && bearerToken.length >= 16) {
      await hydrateSessionByHashFromPg(hashToken(bearerToken));
      return inspectRequestSession(req);
    }
    return local;
  }
  const cookieTokens = extractCookies(req, SESSION_COOKIE_NAME);
  for (let i = cookieTokens.length - 1; i >= 0; i -= 1) {
    const tok = cookieTokens[i];
    if (!tok || tok.length < 16) continue;
    const hydrated = await hydrateSessionByHashFromPg(hashToken(tok));
    if (hydrated) {
      return inspectRequestSession(req);
    }
  }
  return local;
}
function requireAuth(req, res, next) {
  const hasBearer = Boolean(req.headers.authorization?.startsWith("Bearer "));
  if (!hasBearer && !["GET", "HEAD", "OPTIONS"].includes(req.method)) {
    const origin = req.headers.origin;
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const hasCustomHeader = req.headers["x-requested-with"] === "XMLHttpRequest";
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host && !hasCustomHeader) {
          res.status(403).json({ error: "So\u2018rov manbasi tasdiqlanmadi." });
          return;
        }
      } catch {
        res.status(403).json({ error: "Noto\u2018g\u2018ri Origin sarlavhasi." });
        return;
      }
    } else if (!hasCustomHeader) {
      res.status(403).json({ error: "Xavfsizlik tekshiruvi bajarilmadi." });
      return;
    }
  }
  const finishAuth = (inspection2) => {
    if (!inspection2.hadBearer && !inspection2.hadCookie) {
      res.status(401).json({ error: "Avtorizatsiya talab qilinadi." });
      return;
    }
    if (!inspection2.session) {
      if (inspection2.hadCookie && !inspection2.hadBearer) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({ error: "Sessiya muddati tugagan yoki hisob bloklangan." });
      return;
    }
    if (inspection2.session.source === "cookie" && inspection2.session.hasDuplicateCookie) {
      setSessionCookie(req, res, inspection2.session.token);
    }
    req.user = inspection2.session.user;
    req.authToken = inspection2.session.token;
    next();
  };
  const inspection = inspectRequestSession(req);
  if (inspection.session || !isPostgresSyncActive() || !inspection.hadBearer && !inspection.hadCookie) {
    finishAuth(inspection);
    return;
  }
  void inspectRequestSessionWithPgFallback(req).then(finishAuth).catch(() => {
    finishAuth(inspection);
  });
}
function requireAdmin(req, res, next) {
  if (!req.user) {
    res.status(401).json({ error: "Avtorizatsiya talab qilinadi." });
    return;
  }
  const fresh = getUserById(req.user.id);
  if (!fresh || isUserCurrentlyBanned(fresh) || fresh.role !== "admin") {
    res.status(403).json({ error: "Bu amal faqat administrator uchun ruxsat etilgan." });
    return;
  }
  req.user = mapUserRow(fresh);
  next();
}
function normalizeEmail(raw) {
  if (raw === void 0 || raw === null || raw === "") {
    return { ok: true, email: null };
  }
  if (typeof raw !== "string") {
    return { ok: false, error: "Email formati noto\u2018g\u2018ri." };
  }
  const clean = raw.trim().toLowerCase();
  if (!clean) return { ok: true, email: null };
  if (clean.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { ok: false, error: "Haqiqiy email manzilini kiriting." };
  }
  return { ok: true, email: clean };
}
function changeUserPassword(params) {
  const user = getUserById(params.userId);
  if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
  if (params.newPassword.length < 6 || params.newPassword.length > 100) {
    return { ok: false, error: "Yangi parol kamida 6 ta belgi bo\u2018lishi kerak." };
  }
  if (user.password_hash) {
    if (!verifyPassword(params.currentPassword, user.password_hash)) {
      return { ok: false, error: "Amaldagi parol noto\u2018g\u2018ri." };
    }
  }
  db.prepare("UPDATE users SET password_hash = ? WHERE id = ?").run(
    hashPassword(params.newPassword),
    params.userId
  );
  createNotification(
    params.userId,
    "info",
    "Parol yangilandi",
    "Hisobingiz paroli muvaffaqiyatli o\u2018zgartirildi."
  );
  return { ok: true };
}
function issuePasswordResetCodeForUser(userId) {
  const code = String(crypto4.randomInt(1e5, 999999));
  const tokenHash = hashToken(`${userId}:${code}`);
  const expiresAt = Date.now() + RESET_TTL_MS;
  db.prepare("DELETE FROM password_resets WHERE user_id = ?").run(userId);
  db.prepare(
    "INSERT INTO password_resets (token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, NULL)"
  ).run(tokenHash, userId, expiresAt);
  return code;
}
function saveCustomAvatarUpload(userId, dataUrl) {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    return {
      ok: false,
      error: "Faqat PNG, JPEG yoki WEBP rasm yuklash mumkin."
    };
  }
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length < 32 || buffer.length > 260 * 1024) {
    return {
      ok: false,
      error: "Rasm hajmi 250 KB dan oshmasligi kerak."
    };
  }
  let ext = null;
  if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71) {
    ext = "png";
  } else if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
    ext = "jpg";
  } else if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    ext = "webp";
  }
  if (!ext) {
    return { ok: false, error: "Rasm fayli haqiqiy PNG/JPEG/WEBP formatida emas." };
  }
  const current = getUserById(userId);
  if (!current) return { ok: false, error: "Foydalanuvchi topilmadi." };
  const fileName = `${crypto4.randomUUID()}.${ext}`;
  const resolved = path3.resolve(AVATARS_DIR, fileName);
  if (!resolved.startsWith(AVATARS_DIR + path3.sep)) {
    return { ok: false, error: "Rasm manzili xavfsizlik tekshiruvidan o\u2018tmadi." };
  }
  fs3.writeFileSync(resolved, buffer);
  const avatarMime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
  saveStoredAsset(`avatars/${fileName}`, avatarMime, buffer);
  if (current.avatar_url && current.avatar_url.startsWith("/api/avatars/")) {
    const oldFile = path3.basename(current.avatar_url);
    const oldResolved = path3.resolve(AVATARS_DIR, oldFile);
    if (oldResolved.startsWith(AVATARS_DIR + path3.sep) && fs3.existsSync(oldResolved)) {
      fs3.unlinkSync(oldResolved);
    }
    deleteStoredAsset(`avatars/${oldFile}`);
  }
  const updated = updateUserProfileInfo(userId, { avatarUrl: `/api/avatars/${fileName}` });
  if (!updated) return { ok: false, error: "Profil yangilanmadi." };
  return { ok: true, user: updated };
}
function sanitizeTelegramPhotoUrl(raw) {
  if (typeof raw !== "string") return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.startsWith("/api/avatars/")) {
    return /^\/api\/avatars\/[a-f0-9-]+\.(png|jpg|webp)$/i.test(trimmed) ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== "https:") return null;
    if (parsed.hostname.toLowerCase() === "api.telegram.org" && parsed.pathname.toLowerCase().includes("/file/bot")) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}
function verifyWebhookSecret(receivedSecret, expectedSecret) {
  const expected = expectedSecret?.trim() || "";
  const received = typeof receivedSecret === "string" ? receivedSecret.trim() : "";
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto4.timingSafeEqual(a, b);
}
function verifyTelegramInitData(initData, botToken, maxAgeSeconds = 86400) {
  if (typeof initData !== "string" || !initData || initData.length > 16384 || !botToken) {
    return { valid: false, error: "Telegram initData noto\u2018g\u2018ri." };
  }
  const params = new URLSearchParams(initData);
  const hash = params.get("hash");
  if (!hash || !/^[0-9a-fA-F]{64}$/.test(hash)) {
    return { valid: false, error: "Telegram imzosi topilmadi yoki noto\u2018g\u2018ri formatda." };
  }
  params.delete("hash");
  const entries = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join("\n");
  const secretKey = crypto4.createHmac("sha256", "WebAppData").update(botToken).digest();
  const computedHash = crypto4.createHmac("sha256", secretKey).update(dataCheckString).digest("hex");
  const hashBuf = Buffer.from(hash, "hex");
  const computedBuf = Buffer.from(computedHash, "hex");
  if (hashBuf.length !== computedBuf.length || !crypto4.timingSafeEqual(hashBuf, computedBuf)) {
    return { valid: false, error: "Telegram imzosi tasdiqlanmadi." };
  }
  const authDateRaw = params.get("auth_date");
  const authDate = Number(authDateRaw);
  const nowSec = Math.floor(Date.now() / 1e3);
  if (!authDateRaw || !Number.isFinite(authDate) || authDate <= 0) {
    return { valid: false, error: "Telegram auth_date mavjud emas." };
  }
  if (nowSec - authDate > maxAgeSeconds) {
    return { valid: false, error: "Telegram sessiya ma\u2019lumotining muddati tugagan." };
  }
  if (authDate - nowSec > 300) {
    return { valid: false, error: "Telegram auth_date noto\u2018g\u2018ri." };
  }
  const userJson = params.get("user");
  if (!userJson) {
    return { valid: false, error: "Telegram foydalanuvchi ma\u2019lumoti topilmadi." };
  }
  try {
    const parsed = JSON.parse(userJson);
    if (!parsed || typeof parsed.id !== "number" || !Number.isSafeInteger(parsed.id) || parsed.id <= 0) {
      return { valid: false, error: "Telegram foydalanuvchi ID noto\u2018g\u2018ri." };
    }
    const safeUser = {
      id: parsed.id,
      first_name: typeof parsed.first_name === "string" ? parsed.first_name.trim().slice(0, 64) : void 0,
      last_name: typeof parsed.last_name === "string" ? parsed.last_name.trim().slice(0, 64) : void 0,
      username: typeof parsed.username === "string" ? parsed.username.trim().slice(0, 32) : void 0,
      photo_url: sanitizeTelegramPhotoUrl(parsed.photo_url) ?? void 0,
      language_code: typeof parsed.language_code === "string" ? parsed.language_code.trim().slice(0, 12) : void 0
    };
    return { valid: true, telegramUser: safeUser, authDate };
  } catch {
    return { valid: false, error: "Telegram foydalanuvchi JSON noto\u2018g\u2018ri." };
  }
}
function generateUniqueGameUsername() {
  return generateRandomGameUsername((candidate) => Boolean(getUserByUsername(candidate)));
}
function isTelegramIdInAdminAllowlist(telegramId) {
  const clean = telegramId.trim();
  if (!clean) return false;
  return getAllAdminTelegramIds().includes(clean);
}
function upsertTelegramProfileAtomic(tgUser, options = {}) {
  const tgId = String(tgUser.id).trim();
  if (!tgId || !/^\d+$/.test(tgId)) {
    throw new Error("Noto\u2018g\u2018ri Telegram foydalanuvchi ID.");
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const safePhotoUrl = sanitizeTelegramPhotoUrl(
    options.localAvatarPath ?? tgUser.photo_url ?? null
  );
  const tx = db.transaction(() => {
    const existing = getUserByTelegramId(tgId);
    if (existing) {
      const nextFirstName = tgUser.first_name !== void 0 ? tgUser.first_name : existing.first_name;
      const nextLastName = tgUser.last_name !== void 0 ? tgUser.last_name : existing.last_name;
      const nextTgUsername = tgUser.username !== void 0 ? tgUser.username : existing.telegram_username;
      const nextLang = tgUser.language_code !== void 0 ? tgUser.language_code : existing.language_code;
      const hasCustomLocalUpload = Boolean(existing.avatar_url) && existing.avatar_url.startsWith("/api/avatars/") && !options.localAvatarPath;
      const nextTgPhotoUrl = safePhotoUrl ?? existing.telegram_photo_url;
      let nextAvatarUrl = existing.avatar_url;
      if (!hasCustomLocalUpload) {
        if (options.localAvatarPath) {
          nextAvatarUrl = options.localAvatarPath;
        } else if (safePhotoUrl) {
          if (!existing.avatar_url || existing.avatar_url === existing.telegram_photo_url) {
            nextAvatarUrl = safePhotoUrl;
          }
        }
      }
      const allowlistAdmin = isTelegramIdInAdminAllowlist(tgId);
      const nextRole = allowlistAdmin ? "admin" : existing.role;
      const nextLastLogin = options.markLogin ? now : existing.last_login_at;
      db.prepare(
        `UPDATE users
         SET first_name = ?,
             last_name = ?,
             telegram_username = ?,
             telegram_photo_url = ?,
             language_code = ?,
             avatar_url = ?,
             role = ?,
             updated_at = ?,
             last_login_at = ?
         WHERE id = ?`
      ).run(
        nextFirstName,
        nextLastName,
        nextTgUsername,
        nextTgPhotoUrl,
        nextLang,
        nextAvatarUrl,
        nextRole,
        now,
        nextLastLogin,
        existing.id
      );
      return { user: getUserById(existing.id), isNewAccount: false };
    }
    const username = generateUniqueGameUsername();
    const displayName = username;
    const id = crypto4.randomUUID();
    const isFirstUser = countUsers() === 0;
    const role = isFirstUser || isTelegramIdInAdminAllowlist(tgId) ? "admin" : "user";
    const referralCode = generateUniqueReferralCode();
    db.prepare(
      `INSERT INTO users (
        id, display_name, username, email, password_hash,
        telegram_id, first_name, last_name, telegram_username, telegram_photo_url, language_code,
        avatar_id, avatar_url, role, hearts, free_games_left, rating,
        games_played, wins, losses, is_banned, created_at, updated_at, last_login_at, referral_code
      ) VALUES (?, ?, ?, NULL, NULL, ?, ?, ?, ?, ?, ?, 'gentleman', ?, ?, 50, 3, 1000, 0, 0, 0, 0, ?, ?, ?, ?)`
    ).run(
      id,
      displayName,
      username,
      tgId,
      tgUser.first_name ?? null,
      tgUser.last_name ?? null,
      tgUser.username ?? null,
      safePhotoUrl,
      tgUser.language_code ?? null,
      safePhotoUrl,
      role,
      now,
      now,
      options.markLogin ? now : null,
      referralCode
    );
    db.prepare(
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    ).run(crypto4.randomUUID(), id, 50, "Boshlang\u2018ich xush kelibsiz bonusi (Telegram)", now);
    createNotification(
      id,
      "info",
      "Qora Shaharga xush kelibsiz!",
      "Telegram orqali hisobingiz yaratildi. Sizga 3 ta bepul o\u2018yin va 50 \u{1F6AC} boshlang\u2018ich zaxira taqdim etildi."
    );
    return { user: getUserById(id), isNewAccount: true };
  });
  try {
    const res = tx.immediate();
    if (res.isNewAccount && options.referralCode) {
      const referralOutcome = applyReferralOnNewUser({
        newUserId: res.user.id,
        referralCode: options.referralCode,
        ipHash: options.clientIpHash ?? null
      });
      return {
        user: getUserById(res.user.id) ?? res.user,
        isNewAccount: true,
        referralOutcome
      };
    }
    return { ...res, referralOutcome: null };
  } catch (err) {
    const message = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint/i.test(message)) {
      const existing = getUserByTelegramId(tgId);
      if (existing) {
        return { user: existing, isNewAccount: false, referralOutcome: null };
      }
    }
    throw err;
  }
}
function authenticateTelegramUser(initData, options = {}) {
  const botToken = options.botToken?.trim() ?? process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      ok: false,
      error: "Serverda TELEGRAM_BOT_TOKEN sozlanmagan. Oddiy kirishdan foydalaning."
    };
  }
  const verified = verifyTelegramInitData(initData, botToken, options.maxAgeSeconds ?? 86400);
  if (!verified.valid || !verified.telegramUser) {
    return { ok: false, error: verified.error || "Telegram imzosi tasdiqlanmadi." };
  }
  const { user: row, isNewAccount, referralOutcome } = upsertTelegramProfileAtomic(
    verified.telegramUser,
    {
      markLogin: true,
      referralCode: options.referralCode ?? null,
      clientIpHash: options.clientIpHash ?? null
    }
  );
  if (isUserCurrentlyBanned(row)) {
    return {
      ok: false,
      error: row.ban_reason ? `Hisobingiz bloklangan. Sabab: ${row.ban_reason}` : "Hisobingiz bloklangan."
    };
  }
  const token = createUserSession(row.id);
  return { ok: true, user: mapUserRow(row), token, isNewAccount, referralOutcome };
}
function linkTelegramAccount(userId, initData, options = {}) {
  const botToken = options.botToken?.trim() ?? process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      ok: false,
      error: "Serverda TELEGRAM_BOT_TOKEN sozlanmagan."
    };
  }
  const verified = verifyTelegramInitData(initData, botToken, options.maxAgeSeconds ?? 86400);
  if (!verified.valid || !verified.telegramUser) {
    return { ok: false, error: verified.error || "Telegram imzosi tasdiqlanmadi." };
  }
  const tgUser = verified.telegramUser;
  const tgId = String(tgUser.id).trim();
  if (!tgId || !/^\d+$/.test(tgId)) {
    return { ok: false, error: "Telegram foydalanuvchi ID noto\u2018g\u2018ri." };
  }
  const safePhotoUrl = sanitizeTelegramPhotoUrl(tgUser.photo_url ?? null);
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const tx = db.transaction(() => {
    const current = getUserById(userId);
    if (!current) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    if (current.telegram_id && current.telegram_id !== tgId) {
      return {
        ok: false,
        error: "Bu hisob allaqachon boshqa Telegram ID bilan bog\u2018langan."
      };
    }
    const existing = getUserByTelegramId(tgId);
    if (existing && existing.id !== userId) {
      return {
        ok: false,
        error: "Bu Telegram hisobi boshqa foydalanuvchiga ulangan."
      };
    }
    const nextAvatarUrl = current.avatar_url && current.avatar_url.startsWith("/api/avatars/") ? current.avatar_url : current.avatar_url || safePhotoUrl;
    db.prepare(
      `UPDATE users
       SET telegram_id = ?,
           first_name = ?,
           last_name = ?,
           telegram_username = ?,
           telegram_photo_url = ?,
           language_code = ?,
           avatar_url = ?,
           updated_at = ?
       WHERE id = ?`
    ).run(
      tgId,
      tgUser.first_name ?? current.first_name,
      tgUser.last_name ?? current.last_name,
      tgUser.username ?? current.telegram_username,
      safePhotoUrl ?? current.telegram_photo_url,
      tgUser.language_code ?? current.language_code,
      nextAvatarUrl,
      now,
      userId
    );
    const updated = getUserById(userId);
    return { ok: true, user: mapUserRow(updated) };
  });
  return tx.immediate();
}

// server/friends.ts
import crypto5 from "node:crypto";
function canonicalPair(a, b) {
  return a < b ? [a, b] : [b, a];
}
function getFriendshipStatus(viewerId, targetId) {
  if (!viewerId || !targetId) return { status: "none", requestId: null };
  if (viewerId === targetId) return { status: "self", requestId: null };
  if (targetId.startsWith("bot-")) return { status: "none", requestId: null };
  const [low, high] = canonicalPair(viewerId, targetId);
  const friendRow = db.prepare("SELECT id FROM friendships WHERE user_a = ? AND user_b = ?").get(low, high);
  if (friendRow) {
    return { status: "friends", requestId: null };
  }
  const pending = db.prepare(
    `SELECT id, sender_id, recipient_id
       FROM friend_requests
       WHERE pair_low = ? AND pair_high = ? AND status = 'pending'
       LIMIT 1`
  ).get(low, high);
  if (pending) {
    return {
      status: pending.sender_id === viewerId ? "pending_outgoing" : "pending_incoming",
      requestId: pending.id
    };
  }
  return { status: "none", requestId: null };
}
function sendFriendRequest(senderId, recipientId) {
  const cleanSender = senderId.trim();
  const cleanRecipient = recipientId.trim();
  if (!cleanSender || !cleanRecipient || cleanSender === cleanRecipient) {
    return {
      ok: false,
      code: "SELF",
      error: "O\u2018zingizga do\u2018stlik taklifi yubora olmaysiz."
    };
  }
  if (cleanRecipient.startsWith("bot-")) {
    return {
      ok: false,
      code: "NOT_FOUND",
      error: "Bot o\u2018yinchilariga do\u2018stlik taklifi yuborilmaydi."
    };
  }
  const tx = db.transaction(() => {
    const sender = getUserById(cleanSender);
    const recipient = getUserById(cleanRecipient);
    if (!sender || !recipient || recipient.is_banned) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "O\u2018yinchi topilmadi."
      };
    }
    const [low, high] = canonicalPair(cleanSender, cleanRecipient);
    const existingFriend = db.prepare("SELECT id FROM friendships WHERE user_a = ? AND user_b = ?").get(low, high);
    if (existingFriend) {
      return {
        ok: false,
        code: "ALREADY_FRIENDS",
        error: "Siz allaqachon do\u2018stsiz."
      };
    }
    const pending = db.prepare(
      `SELECT id, sender_id FROM friend_requests
         WHERE pair_low = ? AND pair_high = ? AND status = 'pending'
         LIMIT 1`
    ).get(low, high);
    if (pending) {
      if (pending.sender_id === cleanSender) {
        return {
          ok: false,
          code: "ALREADY_PENDING",
          error: "Taklif allaqachon yuborilgan, javob kutilmoqda."
        };
      }
      return {
        ok: false,
        code: "INCOMING_PENDING",
        error: "Bu o\u2018yinchidan sizga do\u2018stlik taklifi kelgan \u2014 uni qabul qilishingiz mumkin."
      };
    }
    const requestId = `fr_${crypto5.randomUUID()}`;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `INSERT INTO friend_requests (id, sender_id, recipient_id, pair_low, pair_high, status, created_at)
       VALUES (?, ?, ?, ?, ?, 'pending', ?)`
    ).run(requestId, cleanSender, cleanRecipient, low, high, now);
    const senderDisplay = sender.display_name || sender.username;
    const recipientDisplay = recipient.display_name || recipient.username;
    createNotification(
      cleanRecipient,
      "info",
      "\u{1F91D} Yangi do\u2018stlik taklifi",
      `${senderDisplay} (@${sender.username}) sizga do\u2018stlik taklifini yubordi.`
    );
    return {
      ok: true,
      payload: {
        requestId,
        senderId: sender.id,
        senderDisplayName: senderDisplay,
        senderUsername: sender.username,
        recipientId: recipient.id,
        recipientDisplayName: recipientDisplay,
        recipientUsername: recipient.username,
        recipientTelegramId: recipient.telegram_id ?? null
      }
    };
  });
  try {
    return tx.immediate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : "";
    if (/UNIQUE constraint/i.test(msg)) {
      return {
        ok: false,
        code: "ALREADY_PENDING",
        error: "Taklif allaqachon yuborilgan, javob kutilmoqda."
      };
    }
    throw err;
  }
}
function respondToFriendRequest(requestId, actingUserId, action) {
  const cleanReqId = requestId.trim();
  const cleanActor = actingUserId.trim();
  const tx = db.transaction(() => {
    const req = db.prepare("SELECT * FROM friend_requests WHERE id = ?").get(cleanReqId);
    if (!req) {
      return {
        ok: false,
        code: "NOT_FOUND",
        error: "Do\u2018stlik taklifi topilmadi."
      };
    }
    if (req.recipient_id !== cleanActor) {
      return {
        ok: false,
        code: "FORBIDDEN",
        error: "Bu taklifga faqat qabul qiluvchi javob bera oladi."
      };
    }
    if (req.status !== "pending") {
      return {
        ok: false,
        code: "ALREADY_HANDLED",
        error: req.status === "accepted" ? "Bu do\u2018stlik taklifi allaqachon qabul qilingan." : "Bu do\u2018stlik taklifi allaqachon yopilgan."
      };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const nextStatus = action === "accept" ? "accepted" : "rejected";
    const upd = db.prepare("UPDATE friend_requests SET status = ?, responded_at = ? WHERE id = ? AND status = 'pending'").run(nextStatus, now, req.id);
    if (upd.changes === 0) {
      return {
        ok: false,
        code: "ALREADY_HANDLED",
        error: "Bu taklif allaqachon ko\u2018rib chiqilgan."
      };
    }
    const sender = getUserById(req.sender_id);
    const recipient = getUserById(req.recipient_id);
    if (action === "accept") {
      const [low, high] = canonicalPair(req.sender_id, req.recipient_id);
      db.prepare(
        `INSERT OR IGNORE INTO friendships (id, user_a, user_b, created_at)
         VALUES (?, ?, ?, ?)`
      ).run(`frsh_${crypto5.randomUUID()}`, low, high, now);
      if (sender && recipient) {
        const senderName = sender.display_name || sender.username;
        const recipientName = recipient.display_name || recipient.username;
        createNotification(
          sender.id,
          "info",
          "\u{1F91D} Do\u2018stlik qabul qilindi",
          `${recipientName} (@${recipient.username}) sizning do\u2018stlik taklifingizni qabul qildi.`
        );
        createNotification(
          recipient.id,
          "info",
          "\u{1F91D} Yangi do\u2018st",
          `Siz ${senderName} (@${sender.username}) bilan do\u2018st bo\u2018ldingiz.`
        );
      }
    }
    return {
      ok: true,
      payload: {
        requestId: req.id,
        action,
        senderId: req.sender_id,
        senderDisplayName: sender ? sender.display_name || sender.username : "O\u2018yinchi",
        senderUsername: sender?.username || "player",
        senderTelegramId: sender?.telegram_id ?? null,
        recipientId: req.recipient_id,
        recipientDisplayName: recipient ? recipient.display_name || recipient.username : "O\u2018yinchi",
        recipientUsername: recipient?.username || "player",
        recipientTelegramId: recipient?.telegram_id ?? null
      }
    };
  });
  return tx.immediate();
}
function listUserFriends(userId) {
  const friendRows = db.prepare(
    `SELECT
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at,
         f.created_at as friends_since
       FROM friendships f
       JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
       WHERE (f.user_a = ? OR f.user_b = ?) AND u.is_banned = 0
       ORDER BY u.rating DESC, u.display_name ASC`
  ).all(userId, userId, userId);
  const incomingRows = db.prepare(
    `SELECT
         fr.id as request_id, fr.created_at,
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.sender_id
       WHERE fr.recipient_id = ? AND fr.status = 'pending' AND u.is_banned = 0
       ORDER BY fr.created_at DESC`
  ).all(userId);
  const outgoingRows = db.prepare(
    `SELECT
         fr.id as request_id, fr.created_at,
         u.id, u.display_name, u.username, u.avatar_id, u.avatar_url, u.rating, u.vip_expires_at
       FROM friend_requests fr
       JOIN users u ON u.id = fr.recipient_id
       WHERE fr.sender_id = ? AND fr.status = 'pending' AND u.is_banned = 0
       ORDER BY fr.created_at DESC`
  ).all(userId);
  const nowMs = Date.now();
  const isVipActive3 = (expiresAt) => Boolean(expiresAt && Date.parse(expiresAt) > nowMs);
  return {
    friends: friendRows.map((r) => ({
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id),
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive3(r.vip_expires_at),
      friendsSince: r.friends_since
    })),
    incomingRequests: incomingRows.map((r) => ({
      requestId: r.request_id,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id),
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive3(r.vip_expires_at),
      createdAt: r.created_at
    })),
    outgoingRequests: outgoingRows.map((r) => ({
      requestId: r.request_id,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: sanitizeAvatarId(r.avatar_id),
      avatarUrl: r.avatar_url ?? null,
      rating: r.rating,
      isVip: isVipActive3(r.vip_expires_at),
      createdAt: r.created_at
    }))
  };
}
function listFriendsForBattleNotification(fighter1Id, fighter2Id) {
  const byRecipient = /* @__PURE__ */ new Map();
  const loadForFighter = (fighterId, slot) => {
    const rows = db.prepare(
      `SELECT u.id, u.telegram_id
         FROM friendships f
         JOIN users u ON u.id = CASE WHEN f.user_a = ? THEN f.user_b ELSE f.user_a END
         WHERE (f.user_a = ? OR f.user_b = ?)
           AND u.is_banned = 0
           AND u.telegram_id IS NOT NULL
           AND u.telegram_id != ''`
    ).all(fighterId, fighterId, fighterId);
    for (const r of rows) {
      if (r.id === fighter1Id || r.id === fighter2Id) continue;
      if (!/^\d+$/.test(r.telegram_id)) continue;
      if (!byRecipient.has(r.id)) {
        byRecipient.set(r.id, {
          recipientUserId: r.id,
          recipientTelegramId: r.telegram_id,
          friendFighterSlot: slot
        });
      }
    }
  };
  loadForFighter(fighter1Id, 1);
  loadForFighter(fighter2Id, 2);
  return [...byRecipient.values()];
}

// server/roomManager.ts
import crypto7 from "node:crypto";

// src/game/engine.ts
function evaluateStartVotes(seatedCount, startVotesCount, minPlayers = 6) {
  if (seatedCount < minPlayers) {
    return "waiting";
  }
  if (startVotesCount >= seatedCount) {
    return "start_now";
  }
  if (startVotesCount > seatedCount / 2) {
    return "countdown";
  }
  return "waiting";
}
function buildRolePool(playerCount) {
  if (playerCount < 6 || playerCount > 15) {
    throw new Error(`O'yinchilar soni 6 dan 15 gacha bo'lishi kerak (hozir: ${playerCount})`);
  }
  const mafiaCount = playerCount <= 7 ? 1 : playerCount <= 11 ? 2 : playerCount <= 14 ? 3 : 4;
  const roles = ["don"];
  for (let i = 1; i < mafiaCount; i++) {
    roles.push("mafia");
  }
  roles.push("komissar", "doktor");
  if (playerCount >= 8) roles.push("tansoqchi");
  if (playerCount >= 10) roles.push("jurnalist");
  if (playerCount >= 11) roles.push("mer");
  if (playerCount >= 12) roles.push("veteran");
  if (playerCount >= 7) roles.push("manyak");
  while (roles.length < playerCount) {
    roles.push("aholi");
  }
  return roles;
}
function assignRoles(playerIds, rng = Math.random) {
  const pool = buildRolePool(playerIds.length);
  for (let i = pool.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [pool[i], pool[j]] = [pool[j], pool[i]];
  }
  const result = {};
  playerIds.forEach((id, index) => {
    result[id] = pool[index];
  });
  return result;
}
function shuffleInPlace(arr, rng) {
  for (let i = arr.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1));
    [arr[i], arr[j]] = [arr[j], arr[i]];
  }
  return arr;
}
function assignRolesWithActiveBoost(playerIds, boostedUserIds, rng = Math.random) {
  const pool = buildRolePool(playerIds.length);
  const activeRoles = shuffleInPlace(
    pool.filter((r) => hasNightAction(r)),
    rng
  );
  const passiveRoles = shuffleInPlace(
    pool.filter((r) => !hasNightAction(r)),
    rng
  );
  const boostedSet = new Set(boostedUserIds);
  const boostedPlayers = shuffleInPlace(
    playerIds.filter((id) => boostedSet.has(id)),
    rng
  );
  const normalPlayers = shuffleInPlace(
    playerIds.filter((id) => !boostedSet.has(id)),
    rng
  );
  const roles = {};
  const consumedBoostUserIds = [];
  for (const id of boostedPlayers) {
    const role = activeRoles.pop();
    if (role) {
      roles[id] = role;
      consumedBoostUserIds.push(id);
    } else {
      roles[id] = passiveRoles.pop() ?? "aholi";
    }
  }
  const remainingRoles = shuffleInPlace([...activeRoles, ...passiveRoles], rng);
  for (const id of normalPlayers) {
    roles[id] = remainingRoles.pop() ?? "aholi";
  }
  return { roles, consumedBoostUserIds };
}
function validateNightAction(actor, targetId, players, secondaryTargetId) {
  if (!actor.isAlive) {
    return { valid: false, reason: "Halok bo\u2018lgan o\u2018yinchi harakat qila olmaydi." };
  }
  if (!hasNightAction(actor.role)) {
    return { valid: false, reason: "Bu rol tunda harakat qilmaydi." };
  }
  if (targetId === "none") {
    return { valid: true };
  }
  if (actor.role === "veteran") {
    const alertsLeft = actor.veteranAlertsLeft ?? 3;
    if (targetId !== actor.userId && targetId !== "alert") {
      return { valid: false, reason: "Veteran faqat hushyor turishi (o\u2018zi) yoki o\u2018tkazib yuborishi mumkin." };
    }
    if (alertsLeft <= 0) {
      return { valid: false, reason: "Veteran hushyorlik imkoniyati tugagan." };
    }
    return { valid: true };
  }
  const target = players.find((p) => p.userId === targetId);
  if (!target || !target.isAlive) {
    return { valid: false, reason: "Tanlangan o\u2018yinchi tirik emas." };
  }
  if (actor.role === "jurnalist") {
    if (target.userId === actor.userId) {
      return { valid: false, reason: "Jurnalist o\u2018zini solishtira olmaydi." };
    }
    if (secondaryTargetId) {
      const targetB = players.find((p) => p.userId === secondaryTargetId);
      if (!targetB || !targetB.isAlive) {
        return { valid: false, reason: "Ikkinchi tanlangan o\u2018yinchi tirik emas." };
      }
      if (targetB.userId === actor.userId) {
        return { valid: false, reason: "Jurnalist o\u2018zini solishtira olmaydi." };
      }
      if (targetB.userId === target.userId) {
        return { valid: false, reason: "Ikki xil o\u2018yinchini tanlang." };
      }
    }
    return { valid: true };
  }
  if (actor.role === "tansoqchi") {
    if (target.userId === actor.userId) {
      return { valid: false, reason: "Tansoqchi o\u2018zini qo\u2018riqlay olmaydi." };
    }
    if (actor.lastGuardTargetId && actor.lastGuardTargetId === target.userId) {
      return { valid: false, reason: "Ketma-ket ikki tun bir xil odamni qo\u2018riqlab bo\u2018lmaydi." };
    }
    return { valid: true };
  }
  if (actor.role === "komissar" && target.userId === actor.userId) {
    return { valid: false, reason: "Komissar o\u2018zini tekshira olmaydi." };
  }
  if (actor.role === "mashuqa") {
    if (target.userId === actor.userId) {
      return { valid: false, reason: "Ma\u2019shuqa o\u2018zini bloklay olmaydi." };
    }
    if (actor.lastBlockTargetId && actor.lastBlockTargetId === target.userId) {
      return { valid: false, reason: "Ketma-ket ikki tun bir xil odamni bloklab bo\u2018lmaydi." };
    }
  }
  if (actor.role === "doktor") {
    if (actor.lastHealTargetId && actor.lastHealTargetId === target.userId) {
      return { valid: false, reason: "Doktor ketma-ket ikki tun bir xil odamni davolay olmaydi." };
    }
  }
  if (isMafiaRole(actor.role) && isMafiaRole(target.role)) {
    return { valid: false, reason: "Mafia o\u2018z sherigiga hujum qila olmaydi." };
  }
  if (actor.role === "manyak" && target.userId === actor.userId) {
    return { valid: false, reason: "Manyak o\u2018ziga hujum qila olmaydi." };
  }
  return { valid: true };
}
function areAllNightActionsCompleted(players, nightActions) {
  const requiredActors = players.filter((p) => {
    if (!p.isAlive || p.role === null || !hasNightAction(p.role)) return false;
    if (p.role === "veteran" && (p.veteranAlertsLeft ?? 3) <= 0) return false;
    return true;
  });
  if (requiredActors.length === 0) return true;
  return requiredActors.every((p) => {
    const val = nightActions[p.userId];
    return typeof val === "string" && val.length > 0;
  });
}
function resolveNightPhase(players, actions) {
  const alive = players.filter((p) => p.isAlive);
  const byId = new Map(players.map((p) => [p.userId, p]));
  const mashuqa = alive.find((p) => p.role === "mashuqa");
  const mashuqaRaw = mashuqa ? actions[mashuqa.userId] : void 0;
  const blockedPlayerId = mashuqaRaw && mashuqaRaw !== "none" && byId.get(mashuqaRaw)?.isAlive ? mashuqaRaw : null;
  const veteran = alive.find((p) => p.role === "veteran");
  const veteranBlocked = veteran ? blockedPlayerId === veteran.userId : false;
  const veteranRaw = veteran && !veteranBlocked ? actions[veteran.userId] : void 0;
  const veteranOnAlert = Boolean(
    veteran && (veteran.veteranAlertsLeft ?? 3) > 0 && (veteranRaw === veteran.userId || veteranRaw === "alert")
  );
  const veteranAlertUserId = veteranOnAlert && veteran ? veteran.userId : null;
  const doktor = alive.find((p) => p.role === "doktor");
  const doktorBlocked = doktor ? blockedPlayerId === doktor.userId : false;
  const doktorRaw = doktor && !doktorBlocked ? actions[doktor.userId] : void 0;
  const healedPlayerId = doktorRaw && doktorRaw !== "none" && byId.get(doktorRaw)?.isAlive ? doktorRaw : null;
  const tansoqchi = alive.find((p) => p.role === "tansoqchi");
  const tansoqchiBlocked = tansoqchi ? blockedPlayerId === tansoqchi.userId : false;
  const tansoqchiRaw = tansoqchi && !tansoqchiBlocked ? actions[tansoqchi.userId] : void 0;
  const guardedPlayerId = tansoqchi && tansoqchiRaw && tansoqchiRaw !== "none" && tansoqchiRaw !== tansoqchi.userId && byId.get(tansoqchiRaw)?.isAlive ? tansoqchiRaw : null;
  const komissar = alive.find((p) => p.role === "komissar");
  const komissarBlocked = komissar ? blockedPlayerId === komissar.userId : false;
  const komissarRaw = komissar && !komissarBlocked ? actions[komissar.userId] : void 0;
  let komissarCheck = null;
  let komissarBlockedByDocuments = false;
  if (komissar && komissarRaw && komissarRaw !== "none") {
    const inspected = byId.get(komissarRaw);
    if (inspected && inspected.isAlive) {
      const rawIsMafia = isMafiaRole(inspected.role);
      const spoofed = Boolean(rawIsMafia && inspected.hasFalseDocuments);
      if (spoofed) {
        komissarBlockedByDocuments = true;
      }
      komissarCheck = {
        komissarId: komissar.userId,
        targetId: inspected.userId,
        targetUsername: inspected.username,
        isMafia: spoofed ? false : rawIsMafia
      };
    }
  }
  const jurnalist = alive.find((p) => p.role === "jurnalist");
  const jurnalistBlocked = jurnalist ? blockedPlayerId === jurnalist.userId : false;
  const jurnalistRaw = jurnalist && !jurnalistBlocked ? actions[jurnalist.userId] : void 0;
  let journalistCheck = null;
  let jurnalistTargets = [];
  if (jurnalist && jurnalistRaw && jurnalistRaw !== "none" && jurnalistRaw.includes("|")) {
    const [aId, bId] = jurnalistRaw.split("|");
    const a = byId.get(aId);
    const b = byId.get(bId);
    if (a && b && a.isAlive && b.isAlive && a.userId !== b.userId && a.userId !== jurnalist.userId && b.userId !== jurnalist.userId) {
      jurnalistTargets = [a.userId, b.userId];
      const teamA = getRoleTeam(a.role);
      const teamB = getRoleTeam(b.role);
      journalistCheck = {
        journalistId: jurnalist.userId,
        targetAId: a.userId,
        targetBId: b.userId,
        targetAUsername: a.username,
        targetBUsername: b.username,
        sameTeam: teamA === teamB
      };
    }
  }
  const aliveDon = alive.find((p) => p.role === "don");
  const aliveMafias = alive.filter((p) => isMafiaRole(p.role));
  let mafiaTargetId = null;
  let mafiaActorId = null;
  if (aliveDon) {
    const donBlocked = blockedPlayerId === aliveDon.userId;
    if (!donBlocked) {
      const donChoice = actions[aliveDon.userId];
      if (donChoice && donChoice !== "none" && byId.get(donChoice)?.isAlive) {
        mafiaTargetId = donChoice;
        mafiaActorId = aliveDon.userId;
      } else if (donChoice === void 0) {
        for (const m of aliveMafias) {
          const choice = actions[m.userId];
          if (choice && choice !== "none" && byId.get(choice)?.isAlive) {
            mafiaTargetId = choice;
            mafiaActorId = m.userId;
            break;
          }
        }
      }
    }
  } else if (aliveMafias.length > 0) {
    const counts = /* @__PURE__ */ new Map();
    const lastVoterByTarget = /* @__PURE__ */ new Map();
    for (const m of aliveMafias) {
      if (blockedPlayerId === m.userId) continue;
      const choice = actions[m.userId];
      if (choice && choice !== "none" && byId.get(choice)?.isAlive) {
        counts.set(choice, (counts.get(choice) ?? 0) + 1);
        lastVoterByTarget.set(choice, m.userId);
      }
    }
    let bestTarget = null;
    let bestVotes = 0;
    for (const [targetId, count] of counts.entries()) {
      if (count > bestVotes) {
        bestVotes = count;
        bestTarget = targetId;
      }
    }
    mafiaTargetId = bestTarget;
    if (bestTarget) {
      mafiaActorId = lastVoterByTarget.get(bestTarget) ?? aliveMafias[0].userId;
    }
  }
  const manyak = alive.find((p) => p.role === "manyak");
  const manyakBlocked = manyak ? blockedPlayerId === manyak.userId : false;
  const manyakRaw = manyak && !manyakBlocked ? actions[manyak.userId] : void 0;
  const manyakTargetId = manyakRaw && manyakRaw !== "none" && byId.get(manyakRaw)?.isAlive ? manyakRaw : null;
  const targetedIds = /* @__PURE__ */ new Set();
  if (mafiaTargetId) targetedIds.add(mafiaTargetId);
  if (manyakTargetId) targetedIds.add(manyakTargetId);
  const veteranKilledIds = [];
  if (veteranAlertUserId) {
    targetedIds.delete(veteranAlertUserId);
    const visitors = /* @__PURE__ */ new Set();
    if (mashuqa && blockedPlayerId === veteranAlertUserId) visitors.add(mashuqa.userId);
    if (doktor && healedPlayerId === veteranAlertUserId) visitors.add(doktor.userId);
    if (tansoqchi && guardedPlayerId === veteranAlertUserId) visitors.add(tansoqchi.userId);
    if (komissar && komissarCheck?.targetId === veteranAlertUserId) visitors.add(komissar.userId);
    if (jurnalist && jurnalistTargets.includes(veteranAlertUserId)) visitors.add(jurnalist.userId);
    if (mafiaActorId && mafiaTargetId === veteranAlertUserId) visitors.add(mafiaActorId);
    if (manyak && manyakTargetId === veteranAlertUserId) visitors.add(manyak.userId);
    for (const vid of visitors) {
      if (vid !== veteranAlertUserId && byId.get(vid)?.isAlive) {
        targetedIds.add(vid);
        veteranKilledIds.push(vid);
      }
    }
  }
  let bodyguardSaved = false;
  let bodyguardSacrificedId = null;
  if (tansoqchi && guardedPlayerId && targetedIds.has(guardedPlayerId)) {
    targetedIds.delete(guardedPlayerId);
    bodyguardSaved = true;
    targetedIds.add(tansoqchi.userId);
    bodyguardSacrificedId = tansoqchi.userId;
  }
  let savedByDoctor = false;
  if (healedPlayerId && targetedIds.has(healedPlayerId)) {
    targetedIds.delete(healedPlayerId);
    savedByDoctor = true;
  }
  const protectionSavedIds = [];
  for (const id of Array.from(targetedIds)) {
    const targetPlayer = byId.get(id);
    if (targetPlayer?.hasProtectionActive) {
      targetedIds.delete(id);
      protectionSavedIds.push(id);
    }
  }
  const deaths = [];
  for (const id of targetedIds) {
    const victim = byId.get(id);
    if (victim) {
      deaths.push({
        userId: victim.userId,
        username: victim.username,
        role: victim.role
      });
    }
  }
  return {
    blockedPlayerId,
    healedPlayerId,
    guardedPlayerId,
    bodyguardSaved,
    bodyguardSacrificedId,
    veteranAlertUserId,
    veteranKilledIds,
    mafiaTargetId,
    manyakTargetId,
    deaths,
    savedByDoctor,
    protectionSavedIds,
    komissarCheck,
    komissarBlockedByDocuments,
    journalistCheck,
    nextLastHealTargetId: healedPlayerId,
    nextLastBlockTargetId: blockedPlayerId,
    nextLastGuardTargetId: guardedPlayerId
  };
}
function resolveDayVoting(alivePlayerIds, votes, options) {
  const aliveSet = new Set(alivePlayerIds);
  const allowedSet = options?.allowedCandidateIds && options.allowedCandidateIds.length > 0 ? new Set(options.allowedCandidateIds) : null;
  const weights = options?.voteWeights;
  const tallies = {};
  let noneVotes = 0;
  for (const [voterId, targetId] of Object.entries(votes)) {
    if (!aliveSet.has(voterId)) continue;
    const weight = Math.max(1, Math.trunc(weights?.[voterId] ?? 1));
    if (targetId === "none") {
      noneVotes += weight;
      continue;
    }
    if (!aliveSet.has(targetId)) continue;
    if (allowedSet && !allowedSet.has(targetId)) continue;
    tallies[targetId] = (tallies[targetId] ?? 0) + weight;
  }
  let maxVotes = 0;
  let leaders = [];
  for (const [candidateId, count] of Object.entries(tallies)) {
    if (count > maxVotes) {
      maxVotes = count;
      leaders = [candidateId];
    } else if (count === maxVotes) {
      leaders.push(candidateId);
    }
  }
  if (maxVotes === 0 || leaders.length !== 1 || noneVotes >= maxVotes) {
    const isTie = leaders.length > 1 && maxVotes > 0 && noneVotes < maxVotes;
    return {
      tallies,
      noneVotes,
      topCandidateId: null,
      isTie,
      tiedCandidateIds: isTie ? leaders : []
    };
  }
  return {
    tallies,
    noneVotes,
    topCandidateId: leaders[0],
    isTie: false,
    tiedCandidateIds: []
  };
}
function resolveConfirmationVote(alivePlayerIds, votes) {
  const aliveSet = new Set(alivePlayerIds);
  let yesCount = 0;
  let noCount = 0;
  for (const [voterId, choice] of Object.entries(votes)) {
    if (!aliveSet.has(voterId)) continue;
    if (choice === "yes") yesCount += 1;
    else if (choice === "no") noCount += 1;
  }
  return {
    yesCount,
    noCount,
    eliminated: yesCount > noCount
  };
}
function checkWinCondition(players) {
  const alive = players.filter((p) => p.isAlive);
  if (alive.length === 0) {
    return { finished: true, winner: "draw" };
  }
  const aliveMafia = alive.filter((p) => isMafiaRole(p.role)).length;
  const aliveManyak = alive.filter((p) => p.role === "manyak").length;
  const aliveTown = alive.length - aliveMafia - aliveManyak;
  if (aliveMafia === 0 && aliveManyak === 0) {
    return { finished: true, winner: "town" };
  }
  if (alive.length === 2 && aliveManyak === 1 && aliveMafia === 1) {
    return { finished: true, winner: "draw" };
  }
  if (alive.length <= 2 && aliveManyak === 1 && aliveMafia === 0) {
    return { finished: true, winner: "manyak" };
  }
  if (aliveMafia >= aliveTown + aliveManyak) {
    return { finished: true, winner: "mafia" };
  }
  return { finished: false, winner: null };
}
function calculateMatchRewards(players, winner, economy) {
  return players.map((p) => {
    if (p.forfeited) {
      return {
        userId: p.userId,
        isWinner: false,
        survived: false,
        forfeited: true,
        heartsDelta: 0,
        ratingDelta: -15,
        expDelta: 0
      };
    }
    let isWinner = false;
    if (winner === "town") {
      isWinner = !isMafiaRole(p.role) && p.role !== "manyak";
    } else if (winner === "mafia") {
      isWinner = isMafiaRole(p.role);
    } else if (winner === "manyak") {
      isWinner = p.role === "manyak";
    }
    let heartsDelta = 0;
    let expDelta = 0;
    if (economy) {
      if (winner === "draw") {
        if (economy.drawRule === "full_refund") {
          heartsDelta = Math.max(0, Math.trunc(p.entryFeePaid));
        } else if (economy.drawRule === "custom_amount") {
          heartsDelta = p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.drawCustomHearts)) : 0;
        } else {
          heartsDelta = 0;
        }
      } else if (isWinner) {
        const netProfit = Math.max(
          0,
          Math.trunc(economy.winnerTotalPayoutHearts) - Math.max(0, Math.trunc(economy.configuredEntryFeeHearts))
        );
        heartsDelta = p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.winnerTotalPayoutHearts)) : netProfit;
        expDelta = Math.max(0, Math.trunc(economy.winExpReward));
      } else {
        heartsDelta = p.entryFeePaid > 0 ? Math.max(0, Math.trunc(economy.loserPayoutHearts)) : 0;
      }
    } else {
      if (winner === "draw") {
        heartsDelta += p.entryFeePaid;
        if (p.isAlive) heartsDelta += 10;
      } else if (isWinner) {
        heartsDelta += p.entryFeePaid + 20;
        if (p.isAlive) heartsDelta += 10;
      } else {
        heartsDelta = 0;
      }
    }
    const ratingDelta = winner === "draw" ? 5 : isWinner ? p.isAlive ? 30 : 20 : -10;
    return {
      userId: p.userId,
      isWinner,
      survived: p.isAlive,
      forfeited: false,
      heartsDelta,
      ratingDelta,
      expDelta
    };
  });
}

// server/economyVip.ts
import crypto6 from "node:crypto";
import fs4 from "node:fs";
import path4 from "node:path";
var ALLOWED_VIP_TIERS = /* @__PURE__ */ new Set(["silver", "gold", "emerald", "obsidian"]);
var ALLOWED_COSMETIC_CATEGORIES = /* @__PURE__ */ new Set([
  "frame",
  "background",
  "nick_effect",
  "title",
  "animation",
  "gift"
]);
var ALLOWED_COSMETIC_ACCESS = /* @__PURE__ */ new Set(["free", "level", "vip", "hearts"]);
function readIntConfig(key, fallback, min = 0, max = 1e6) {
  const raw = getAppConfig(key);
  if (raw === null) return fallback;
  const parsed = Math.trunc(Number(raw));
  if (!Number.isFinite(parsed) || parsed < min || parsed > max) return fallback;
  return parsed;
}
function readBoolConfig(key, fallback) {
  const raw = getAppConfig(key);
  if (raw === null) return fallback;
  return raw !== "0" && raw !== "false";
}
function getHeartEconomySettings() {
  const drawRaw = getAppConfig("draw_rule");
  const drawRule = drawRaw === "no_refund" || drawRaw === "custom_amount" || drawRaw === "full_refund" ? drawRaw : DEFAULT_HEART_ECONOMY_SETTINGS.drawRule;
  return {
    entryFeeHearts: readIntConfig(
      "entry_fee_hearts",
      DEFAULT_HEART_ECONOMY_SETTINGS.entryFeeHearts,
      0,
      1e4
    ),
    winnerTotalPayoutHearts: readIntConfig(
      "winner_total_payout_hearts",
      DEFAULT_HEART_ECONOMY_SETTINGS.winnerTotalPayoutHearts,
      0,
      5e4
    ),
    loserPayoutHearts: readIntConfig(
      "loser_payout_hearts",
      DEFAULT_HEART_ECONOMY_SETTINGS.loserPayoutHearts,
      0,
      1e4
    ),
    winExpReward: readIntConfig(
      "win_exp_reward",
      DEFAULT_HEART_ECONOMY_SETTINGS.winExpReward,
      0,
      1e3
    ),
    drawRule,
    drawCustomHearts: readIntConfig(
      "draw_custom_hearts",
      DEFAULT_HEART_ECONOMY_SETTINGS.drawCustomHearts,
      0,
      1e4
    ),
    refundOnRoomCancel: readBoolConfig(
      "refund_on_room_cancel",
      DEFAULT_HEART_ECONOMY_SETTINGS.refundOnRoomCancel
    ),
    useFreeGamesForEntry: readBoolConfig(
      "use_free_games_for_entry",
      DEFAULT_HEART_ECONOMY_SETTINGS.useFreeGamesForEntry
    )
  };
}
function updateHeartEconomySettings(patch) {
  const current = getHeartEconomySettings();
  const validateInt = (val, fallback, min, max, label) => {
    if (val === void 0) return { ok: true, value: fallback };
    const n = Number(val);
    if (!Number.isInteger(n) || n < min || n > max) {
      return {
        ok: false,
        error: `${label} ${min} dan ${max} gacha butun son bo\u2018lishi kerak.`
      };
    }
    return { ok: true, value: n };
  };
  const entryRes = validateInt(patch.entryFeeHearts, current.entryFeeHearts, 0, 1e4, "Kirish narxi");
  if (!entryRes.ok) return entryRes;
  const winPayRes = validateInt(
    patch.winnerTotalPayoutHearts,
    current.winnerTotalPayoutHearts,
    0,
    5e4,
    "G\u2018olib qaytimi"
  );
  if (!winPayRes.ok) return winPayRes;
  const losePayRes = validateInt(
    patch.loserPayoutHearts,
    current.loserPayoutHearts,
    0,
    1e4,
    "Mag\u2018lub qaytimi"
  );
  if (!losePayRes.ok) return losePayRes;
  const expRes = validateInt(patch.winExpReward, current.winExpReward, 0, 1e3, "G\u2018alaba EXP");
  if (!expRes.ok) return expRes;
  const drawCustomRes = validateInt(
    patch.drawCustomHearts,
    current.drawCustomHearts,
    0,
    1e4,
    "Durang qaytimi"
  );
  if (!drawCustomRes.ok) return drawCustomRes;
  const drawRule = patch.drawRule === "full_refund" || patch.drawRule === "no_refund" || patch.drawRule === "custom_amount" ? patch.drawRule : current.drawRule;
  const refundOnRoomCancel = typeof patch.refundOnRoomCancel === "boolean" ? patch.refundOnRoomCancel : current.refundOnRoomCancel;
  const useFreeGamesForEntry = typeof patch.useFreeGamesForEntry === "boolean" ? patch.useFreeGamesForEntry : current.useFreeGamesForEntry;
  const tx = db.transaction(() => {
    setAppConfig("entry_fee_hearts", String(entryRes.value));
    setAppConfig("winner_total_payout_hearts", String(winPayRes.value));
    setAppConfig("loser_payout_hearts", String(losePayRes.value));
    setAppConfig("win_exp_reward", String(expRes.value));
    setAppConfig("draw_rule", drawRule);
    setAppConfig("draw_custom_hearts", String(drawCustomRes.value));
    setAppConfig("refund_on_room_cancel", refundOnRoomCancel ? "1" : "0");
    setAppConfig("use_free_games_for_entry", useFreeGamesForEntry ? "1" : "0");
  });
  tx();
  return { ok: true, settings: getHeartEconomySettings() };
}
function getAdminEconomyOverview() {
  const settings = getHeartEconomySettings();
  const todayPrefix = (/* @__PURE__ */ new Date()).toISOString().slice(0, 10);
  const recentMatchLedger = db.prepare(
    `SELECT
         ht.id,
         ht.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
         ht.match_id as matchId,
         ht.amount,
         ht.reason,
         ht.created_at as createdAt
       FROM heart_transactions ht
       LEFT JOIN users u ON u.id = ht.user_id
       WHERE ht.match_id IS NOT NULL OR ht.reason LIKE '%Mafia%' OR ht.reason LIKE '%qaytim%'
       ORDER BY ht.created_at DESC
       LIMIT 40`
  ).all();
  const collectedRow = db.prepare(
    `SELECT COALESCE(SUM(ABS(amount)), 0) as total
       FROM heart_transactions
       WHERE amount < 0 AND created_at LIKE ? AND (reason LIKE '%kirish%' OR reason LIKE '%Mafia%')`
  ).get(`${todayPrefix}%`);
  const payoutRow = db.prepare(
    `SELECT COALESCE(SUM(amount), 0) as total
       FROM heart_transactions
       WHERE amount > 0 AND created_at LIKE ? AND (match_id IS NOT NULL OR reason LIKE '%qaytim%')`
  ).get(`${todayPrefix}%`);
  const escrowRow = db.prepare(
    `SELECT COUNT(*) as cnt, COALESCE(SUM(amount), 0) as hearts
       FROM room_entry_escrow
       WHERE status = 'held'`
  ).get();
  return {
    settings,
    recentMatchLedger,
    stats: {
      entryFeesCollectedToday: collectedRow?.total ?? 0,
      payoutsDistributedToday: payoutRow?.total ?? 0,
      activeEscrowCount: escrowRow?.cnt ?? 0,
      activeEscrowHearts: escrowRow?.hearts ?? 0
    }
  };
}
function escrowRoomEntryFee(params) {
  const tx = db.transaction(() => {
    const existing = db.prepare(
      `SELECT id, amount, status
         FROM room_entry_escrow
         WHERE room_id = ? AND attempt_id = ? AND user_id = ?`
    ).get(params.roomId, params.attemptId, params.userId);
    if (existing && (existing.status === "held" || existing.status === "settled")) {
      return {
        ok: true,
        amountCharged: existing.amount,
        alreadyEscrowed: true
      };
    }
    const user = getUserById(params.userId);
    if (!user) {
      return { ok: false, error: "Foydalanuvchi topilmadi." };
    }
    if (user.is_banned) {
      return { ok: false, error: "Hisobingiz bloklangan." };
    }
    const settings = getHeartEconomySettings();
    const now = (/* @__PURE__ */ new Date()).toISOString();
    let chargeAmount = settings.entryFeeHearts;
    let usedFree = false;
    if (settings.useFreeGamesForEntry && user.free_games_left > 0) {
      usedFree = true;
      chargeAmount = 0;
      db.prepare("UPDATE users SET free_games_left = free_games_left - 1 WHERE id = ?").run(
        params.userId
      );
    } else if (chargeAmount > 0) {
      if (user.hearts < chargeAmount) {
        return { ok: false, error: formatInsufficientEntryError(chargeAmount) };
      }
      db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ?").run(
        chargeAmount,
        params.userId
      );
    }
    if (existing && existing.status === "refunded") {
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
        crypto6.randomUUID(),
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
      ).run(crypto6.randomUUID(), params.userId, "Mafia xonasiga bepul kirish", now);
    } else if (chargeAmount > 0) {
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto6.randomUUID(),
        params.userId,
        -chargeAmount,
        "Mafia o\u2018yiniga kirish to\u2018lovi",
        now
      );
    }
    return {
      ok: true,
      amountCharged: chargeAmount,
      alreadyEscrowed: false
    };
  });
  return tx.immediate();
}
function refundRoomPlayerEscrow(roomId, attemptId, userId, reason = "O\u2018yin boshlanmasdan xona tark etildi (qaytim)") {
  const tx = db.transaction(() => {
    const held = db.prepare(
      `SELECT id, amount
         FROM room_entry_escrow
         WHERE room_id = ? AND attempt_id = ? AND user_id = ? AND status = 'held'`
    ).get(roomId, attemptId, userId);
    if (!held) return 0;
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE room_entry_escrow SET status = 'refunded', resolved_at = ? WHERE id = ?`
    ).run(now, held.id);
    if (held.amount > 0) {
      db.prepare("UPDATE users SET hearts = hearts + ? WHERE id = ?").run(held.amount, userId);
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(crypto6.randomUUID(), userId, held.amount, reason, now);
    }
    return held.amount;
  });
  return tx.immediate();
}
function refundAllRoomEscrows(roomId, options) {
  if (options?.respectCancelSetting) {
    const cfg = getHeartEconomySettings();
    if (!cfg.refundOnRoomCancel) {
      db.prepare(
        `UPDATE room_entry_escrow
         SET status = 'settled', resolved_at = ?
         WHERE room_id = ? AND status = 'held'`
      ).run((/* @__PURE__ */ new Date()).toISOString(), roomId);
      return { refundedUsers: [], totalRefunded: 0 };
    }
  }
  const reason = options?.reason || "Xona bekor qilindi \u2014 kirish to\u2018lovi qaytarildi";
  const tx = db.transaction(() => {
    const rows = options?.attemptId ? db.prepare(
      `SELECT id, user_id, amount FROM room_entry_escrow
             WHERE room_id = ? AND attempt_id = ? AND status = 'held'`
    ).all(roomId, options.attemptId) : db.prepare(
      `SELECT id, user_id, amount FROM room_entry_escrow
             WHERE room_id = ? AND status = 'held'`
    ).all(roomId);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    const refundedUsers = [];
    let totalRefunded = 0;
    for (const row of rows) {
      db.prepare(
        `UPDATE room_entry_escrow SET status = 'refunded', resolved_at = ? WHERE id = ?`
      ).run(now, row.id);
      if (row.amount > 0) {
        db.prepare("UPDATE users SET hearts = hearts + ? WHERE id = ?").run(row.amount, row.user_id);
        db.prepare(
          `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
           VALUES (?, ?, NULL, ?, ?, ?)`
        ).run(crypto6.randomUUID(), row.user_id, row.amount, reason, now);
        db.prepare(
          `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
           VALUES (?, ?, 'reward', 'Kirish to\u2018lovi qaytarildi', ?, 0, ?)`
        ).run(
          crypto6.randomUUID(),
          row.user_id,
          `${reason}: +${row.amount} \u{1F6AC} balansingizga qaytarildi.`,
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
function settleRoomEscrowsForMatchStart(roomId, attemptId) {
  db.prepare(
    `UPDATE room_entry_escrow
     SET status = 'settled', resolved_at = ?
     WHERE room_id = ? AND attempt_id = ? AND status = 'held'`
  ).run((/* @__PURE__ */ new Date()).toISOString(), roomId, attemptId);
}
function refundOrphanEscrowsOnBoot(activeRoomIds) {
  const heldRooms = db.prepare(`SELECT DISTINCT room_id FROM room_entry_escrow WHERE status = 'held'`).all();
  let refundedTotal = 0;
  for (const r of heldRooms) {
    if (!activeRoomIds.has(r.room_id)) {
      const res = refundAllRoomEscrows(r.room_id, {
        reason: "Server qayta ishga tushgani sababli boshlanmagan o\u2018yin qaytimi"
      });
      refundedTotal += res.totalRefunded;
    }
  }
  return refundedTotal;
}
function getAdminExpOverview() {
  const settings = getHeartEconomySettings();
  const levels = getLevelConfigsFromDb();
  const recentTransactions = db.prepare(
    `SELECT
         et.id,
         et.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
         et.match_id as matchId,
         et.amount,
         et.reason,
         et.created_at as createdAt
       FROM exp_transactions et
       LEFT JOIN users u ON u.id = et.user_id
       ORDER BY et.created_at DESC
       LIMIT 50`
  ).all();
  const topRows = db.prepare(
    `SELECT id, username, display_name, exp, wins, win_streak
       FROM users
       WHERE id NOT LIKE 'bot-%'
       ORDER BY exp DESC, wins DESC
       LIMIT 25`
  ).all();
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
      winStreak: r.win_streak ?? 0
    };
  });
  return {
    winExpReward: settings.winExpReward,
    levels,
    recentTransactions,
    topExpUsers
  };
}
function upsertLevelConfigAdmin(input) {
  const level = Math.trunc(Number(input.level));
  const minExp = Math.trunc(Number(input.minExp));
  const title = (input.title || "").trim().slice(0, 48);
  const badgeIcon = (input.badgeIcon || "\u{1F6E1}\uFE0F").trim().slice(0, 8) || "\u{1F6E1}\uFE0F";
  const rewardCosmeticId = typeof input.rewardCosmeticId === "string" && input.rewardCosmeticId.trim() ? input.rewardCosmeticId.trim() : null;
  if (!Number.isInteger(level) || level < 1 || level > 1e3) {
    return { ok: false, error: "Daraja 1 dan 1000 gacha butun son bo\u2018lishi kerak." };
  }
  if (!Number.isInteger(minExp) || minExp < 0 || minExp > 1e7) {
    return { ok: false, error: "Minimal EXP 0 dan 10 000 000 gacha bo\u2018lishi kerak." };
  }
  if (level === 1 && minExp !== 0) {
    return { ok: false, error: "1-daraja uchun minimal EXP 0 bo\u2018lishi shart." };
  }
  if (title.length < 2) {
    return { ok: false, error: "Unvon nomi kamida 2 ta belgi bo\u2018lsin." };
  }
  const existingById = input.id ? db.prepare("SELECT id FROM level_configs WHERE id = ?").get(input.id) : void 0;
  const conflictLevel = db.prepare("SELECT id FROM level_configs WHERE level = ?").get(level);
  if (conflictLevel && conflictLevel.id !== existingById?.id) {
    return { ok: false, error: `${level}-daraja allaqachon mavjud.` };
  }
  const targetId = existingById?.id || `lvl-${level}-${crypto6.randomBytes(2).toString("hex")}`;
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
  const saved = db.prepare(
    `SELECT id, level, min_exp as minExp, title, badge_icon as badgeIcon,
              reward_cosmetic_id as rewardCosmeticId, sort_order as sortOrder
       FROM level_configs WHERE id = ?`
  ).get(targetId);
  return { ok: true, level: saved };
}
function deleteLevelConfigAdmin(id) {
  const row = db.prepare("SELECT id, level FROM level_configs WHERE id = ?").get(id);
  if (!row) return { ok: false, error: "Daraja topilmadi." };
  if (row.level === 1) {
    return { ok: false, error: "1-darajani o\u2018chirib bo\u2018lmaydi." };
  }
  db.prepare("DELETE FROM level_configs WHERE id = ?").run(id);
  return { ok: true };
}
function adjustUserExpAdmin(userId, delta, reason) {
  const cleanDelta = Math.trunc(Number(delta));
  if (!Number.isInteger(cleanDelta) || cleanDelta === 0 || Math.abs(cleanDelta) > 1e5) {
    return { ok: false, error: "EXP o\u2018zgarishi 0 dan farqli (-100 000..+100 000) bo\u2018lishi kerak." };
  }
  const cleanReason = (reason || "").trim().slice(0, 120);
  if (cleanReason.length < 3) {
    return { ok: false, error: "Sabab kamida 3 ta belgi bo\u2018lsin." };
  }
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    const levels = getLevelConfigsFromDb();
    const oldExp = Math.max(0, user.exp ?? 0);
    const oldLvl = resolveLevelFromExp(oldExp, levels);
    const nextExp = Math.max(0, oldExp + cleanDelta);
    const actualDelta = nextExp - oldExp;
    const newLvl = resolveLevelFromExp(nextExp, levels);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET exp = ?, level = ?, updated_at = ? WHERE id = ?").run(
      nextExp,
      newLvl.level,
      now,
      userId
    );
    db.prepare(
      `INSERT INTO exp_transactions (id, user_id, match_id, amount, reason, created_at)
       VALUES (?, ?, NULL, ?, ?, ?)`
    ).run(crypto6.randomUUID(), userId, actualDelta, `Admin: ${cleanReason}`, now);
    let levelUp;
    if (newLvl.level > oldLvl.level) {
      const unlockedCosmetics = [];
      const eligible = db.prepare(
        `SELECT id, name, category FROM profile_cosmetics
           WHERE is_active = 1 AND access_type = 'level' AND required_level <= ?`
      ).all(newLvl.level);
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
        unlockedCosmetics
      };
    }
    const updated = getUserById(userId);
    return { ok: true, user: mapUserRow(updated), levelUp };
  });
  return tx.immediate();
}
function mapVipPlanRow(row) {
  let perks = [];
  try {
    const parsed = JSON.parse(row.perks_json);
    if (Array.isArray(parsed)) {
      perks = parsed.map((x) => String(x)).filter(Boolean);
    }
  } catch {
    perks = [];
  }
  const tier = ALLOWED_VIP_TIERS.has(row.tier) ? row.tier : "gold";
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
    updatedAt: row.updated_at
  };
}
function listVipPlans(includeInactive = false) {
  const rows = db.prepare(
    `SELECT * FROM vip_plans ${includeInactive ? "" : "WHERE is_active = 1"} ORDER BY sort_order ASC, duration_days ASC`
  ).all();
  return rows.map(mapVipPlanRow);
}
function createVipPlanAdmin(input) {
  const name = (input.name || "").trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: "VIP tarif nomi kamida 2 ta belgi bo\u2018lsin." };
  const durationDays = Math.trunc(Number(input.durationDays));
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    return { ok: false, error: "Muddat 1 dan 3650 kungacha bo\u2018lishi kerak." };
  }
  const priceHearts = Math.trunc(Number(input.priceHearts));
  if (!Number.isInteger(priceHearts) || priceHearts < 0 || priceHearts > 1e6) {
    return { ok: false, error: "Narx 0 dan 1 000 000 \u{1F6AC} gacha bo\u2018lishi kerak." };
  }
  const tier = input.tier && ALLOWED_VIP_TIERS.has(input.tier) ? input.tier : "gold";
  const rawSlug = (input.slug || `vip_${durationDays}_${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 48);
  if (!rawSlug) return { ok: false, error: "Tarif slug noto\u2018g\u2018ri." };
  const exists = db.prepare("SELECT id FROM vip_plans WHERE slug = ?").get(rawSlug);
  if (exists) return { ok: false, error: "Bu slug bilan VIP tarif allaqachon mavjud." };
  const id = `vip-${crypto6.randomBytes(4).toString("hex")}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const perks = Array.isArray(input.perks) ? input.perks.map((p) => String(p).trim().slice(0, 80)).filter(Boolean) : [];
  db.prepare(
    `INSERT INTO vip_plans
     (id, slug, name, description, duration_days, price_hearts, tier, badge_label, perks_json, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    id,
    rawSlug,
    name,
    (input.description || "").trim().slice(0, 240),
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
  const row = db.prepare("SELECT * FROM vip_plans WHERE id = ?").get(id);
  return { ok: true, plan: mapVipPlanRow(row) };
}
function updateVipPlanAdmin(id, patch) {
  const existing = db.prepare("SELECT * FROM vip_plans WHERE id = ?").get(id);
  if (!existing) return { ok: false, error: "VIP tarif topilmadi." };
  const name = patch.name !== void 0 ? patch.name.trim().slice(0, 60) : existing.name;
  if (name.length < 2) return { ok: false, error: "VIP tarif nomi kamida 2 ta belgi bo\u2018lsin." };
  const durationDays = patch.durationDays !== void 0 ? Math.trunc(Number(patch.durationDays)) : existing.duration_days;
  if (!Number.isInteger(durationDays) || durationDays < 1 || durationDays > 3650) {
    return { ok: false, error: "Muddat 1 dan 3650 kungacha bo\u2018lishi kerak." };
  }
  const priceHearts = patch.priceHearts !== void 0 ? Math.trunc(Number(patch.priceHearts)) : existing.price_hearts;
  if (!Number.isInteger(priceHearts) || priceHearts < 0 || priceHearts > 1e6) {
    return { ok: false, error: "Narx 0 dan 1 000 000 gacha bo\u2018lishi kerak." };
  }
  const tier = patch.tier && ALLOWED_VIP_TIERS.has(patch.tier) ? patch.tier : existing.tier;
  const badgeLabel = patch.badgeLabel !== void 0 ? patch.badgeLabel.trim().slice(0, 24) || "VIP" : existing.badge_label;
  const description = patch.description !== void 0 ? patch.description.trim().slice(0, 240) : existing.description;
  const perksJson = patch.perks !== void 0 ? JSON.stringify(
    patch.perks.map((p) => String(p).trim().slice(0, 80)).filter(Boolean)
  ) : existing.perks_json;
  const isActive = patch.isActive !== void 0 ? patch.isActive ? 1 : 0 : existing.is_active;
  const sortOrder = patch.sortOrder !== void 0 ? Math.trunc(Number(patch.sortOrder)) : existing.sort_order;
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  const updated = db.prepare("SELECT * FROM vip_plans WHERE id = ?").get(id);
  return { ok: true, plan: mapVipPlanRow(updated) };
}
function deleteVipPlanAdmin(id) {
  const res = db.prepare("DELETE FROM vip_plans WHERE id = ?").run(id);
  return res.changes > 0;
}
function updateVipFeatureFlagsAdmin(patch) {
  const keys = Object.keys(DEFAULT_VIP_FEATURE_FLAGS);
  const tx = db.transaction(() => {
    for (const k of keys) {
      if (typeof patch[k] === "boolean") {
        setAppConfig(`vip_flag_${k}`, patch[k] ? "1" : "0");
      }
    }
  });
  tx();
  return getVipFeatureFlagsFromDb();
}
function expireAllExpiredVipsBatch() {
  const rows = db.prepare(
    `SELECT * FROM users WHERE vip_expires_at IS NOT NULL AND vip_expires_at <= ?`
  ).all((/* @__PURE__ */ new Date()).toISOString());
  let count = 0;
  for (const row of rows) {
    expireUserVipIfNeededSync(row);
    count += 1;
  }
  return count;
}
function purchaseVipPlan(userId, planId, idempotencyKey) {
  const cleanKey = typeof idempotencyKey === "string" && idempotencyKey.trim() ? idempotencyKey.trim().slice(0, 80) : null;
  const tx = db.transaction(() => {
    if (cleanKey) {
      const prev = db.prepare(
        `SELECT vs.*, u.username, u.display_name
           FROM vip_subscriptions vs
           JOIN users u ON u.id = vs.user_id
           WHERE vs.user_id = ? AND vs.idempotency_key = ?`
      ).get(userId, cleanKey);
      if (prev) {
        const u = getUserById(userId);
        return {
          ok: true,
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
            createdAt: prev.created_at
          }
        };
      }
    }
    const user = getUserById(userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    if (user.is_banned) return { ok: false, error: "Hisobingiz bloklangan." };
    expireUserVipIfNeededSync(user);
    const planRow = db.prepare("SELECT * FROM vip_plans WHERE id = ? AND is_active = 1").get(planId);
    if (!planRow) return { ok: false, error: "Tanlangan VIP tarif faol emas yoki topilmadi." };
    const plan = mapVipPlanRow(planRow);
    if (user.hearts < plan.priceHearts) {
      return {
        ok: false,
        error: `VIP olish uchun ${plan.priceHearts} \u{1F6AC} kerak (balans: ${user.hearts} \u{1F6AC}).`
      };
    }
    const nowMs = Date.now();
    const nowIso = new Date(nowMs).toISOString();
    const newExpiry = computeStackedVipExpiry(user.vip_expires_at, plan.durationDays, nowMs);
    if (plan.priceHearts > 0) {
      db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ?").run(plan.priceHearts, userId);
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto6.randomUUID(),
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
    const subId = crypto6.randomUUID();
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
      crypto6.randomUUID(),
      userId,
      `${plan.name} faollashtirildi!`,
      `VIP Premium maqomingiz ${new Date(newExpiry).toLocaleDateString("uz-UZ")} gacha amal qiladi.`,
      nowIso
    );
    const updatedUser = getUserById(userId);
    return {
      ok: true,
      user: mapUserRow(updatedUser),
      subscription: {
        id: subId,
        userId,
        username: updatedUser.username,
        displayName: updatedUser.display_name?.trim() ? updatedUser.display_name : updatedUser.username,
        planId: plan.id,
        planName: plan.name,
        tier: plan.tier,
        durationDays: plan.durationDays,
        pricePaidHearts: plan.priceHearts,
        source: "purchase",
        startedAt: nowIso,
        expiresAt: newExpiry,
        createdAt: nowIso
      }
    };
  });
  return tx.immediate();
}
function adminGrantOrExtendVip(params) {
  const days = Math.trunc(Number(params.durationDays));
  if (!Number.isInteger(days) || days < 1 || days > 3650) {
    return { ok: false, error: "VIP muddati 1 dan 3650 kungacha bo\u2018lishi kerak." };
  }
  const tx = db.transaction(() => {
    const user = getUserById(params.userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    const hadActive = expireUserVipIfNeededSync(user);
    let planName = `Admin VIP (${days} kun)`;
    let planId = null;
    let tier = params.tier && ALLOWED_VIP_TIERS.has(params.tier) ? params.tier : "gold";
    if (params.planId) {
      const pRow = db.prepare("SELECT * FROM vip_plans WHERE id = ?").get(params.planId);
      if (pRow) {
        const mapped = mapVipPlanRow(pRow);
        planId = mapped.id;
        planName = mapped.name;
        tier = mapped.tier;
      }
    }
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const newExpiry = computeStackedVipExpiry(user.vip_expires_at, days);
    db.prepare(
      `UPDATE users SET vip_plan_id = ?, vip_tier = ?, vip_expires_at = ?, updated_at = ? WHERE id = ?`
    ).run(planId, tier, newExpiry, nowIso, params.userId);
    db.prepare(
      `INSERT INTO vip_subscriptions
       (id, user_id, plan_id, plan_name, tier, duration_days, price_paid_hearts, source, idempotency_key, started_at, expires_at, created_at)
       VALUES (?, ?, ?, ?, ?, ?, 0, ?, NULL, ?, ?, ?)`
    ).run(
      crypto6.randomUUID(),
      params.userId,
      planId,
      planName,
      tier,
      days,
      hadActive ? "admin_extend" : "admin_grant",
      nowIso,
      newExpiry,
      nowIso
    );
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
       VALUES (?, ?, 'admin', 'VIP maqom berildi', ?, 0, ?)`
    ).run(
      crypto6.randomUUID(),
      params.userId,
      `Administrator sizga ${days} kunlik ${planName} maqomini berdi.`,
      nowIso
    );
    const updated = getUserById(params.userId);
    return { ok: true, user: mapUserRow(updated) };
  });
  return tx.immediate();
}
function adminRevokeVip(userId) {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare("UPDATE users SET vip_expires_at = ? WHERE id = ?").run(
      new Date(Date.now() - 1e3).toISOString(),
      userId
    );
    const refreshed = getUserById(userId);
    expireUserVipIfNeededSync(refreshed);
    db.prepare(
      `INSERT INTO vip_subscriptions
       (id, user_id, plan_id, plan_name, tier, duration_days, price_paid_hearts, source, idempotency_key, started_at, expires_at, created_at)
       VALUES (?, ?, NULL, 'Admin bekor qildi', 'gold', 0, 0, 'revoke', NULL, ?, ?, ?)`
    ).run(crypto6.randomUUID(), userId, nowIso, nowIso, nowIso);
    return { ok: true, user: mapUserRow(getUserById(userId)) };
  });
  return tx.immediate();
}
function getAdminVipOverview() {
  expireAllExpiredVipsBatch();
  const plans = listVipPlans(true);
  const featureFlags = getVipFeatureFlagsFromDb();
  const nowIso = (/* @__PURE__ */ new Date()).toISOString();
  const activeRows = db.prepare(
    `SELECT u.id, u.username, u.display_name, u.vip_tier, u.vip_expires_at,
              vp.name as vip_plan_name
       FROM users u
       LEFT JOIN vip_plans vp ON vp.id = u.vip_plan_id
       WHERE u.vip_expires_at IS NOT NULL AND u.vip_expires_at > ?
       ORDER BY u.vip_expires_at ASC`
  ).all(nowIso);
  const historyRows = db.prepare(
    `SELECT vs.id, vs.user_id as userId, COALESCE(u.username, 'Noma\u2019lum') as username,
              COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as displayName,
              vs.plan_id as planId, vs.plan_name as planName, vs.tier,
              vs.duration_days as durationDays, vs.price_paid_hearts as pricePaidHearts,
              vs.source, vs.started_at as startedAt, vs.expires_at as expiresAt,
              vs.created_at as createdAt
       FROM vip_subscriptions vs
       LEFT JOIN users u ON u.id = vs.user_id
       ORDER BY vs.created_at DESC
       LIMIT 60`
  ).all();
  const revRow = db.prepare(
    `SELECT COUNT(*) as totalSubs, COALESCE(SUM(price_paid_hearts), 0) as revenue
       FROM vip_subscriptions WHERE source = 'purchase'`
  ).get();
  return {
    plans,
    featureFlags,
    activeVipUsers: activeRows.map((r) => ({
      id: r.id,
      username: r.username,
      displayName: r.display_name?.trim() ? r.display_name : r.username,
      vipTier: r.vip_tier || "gold",
      vipPlanName: r.vip_plan_name || (r.vip_tier ? `VIP ${r.vip_tier}` : "VIP Premium"),
      vipExpiresAt: r.vip_expires_at
    })),
    history: historyRows,
    stats: {
      activeVipCount: activeRows.length,
      totalSubscriptions: revRow?.totalSubs ?? 0,
      totalVipRevenueHearts: revRow?.revenue ?? 0
    }
  };
}
function mapCosmeticRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    category: row.category,
    accessType: row.access_type,
    requiredLevel: row.required_level,
    priceHearts: row.price_hearts,
    cssClass: row.css_class,
    previewValue: row.preview_value,
    assetUrl: row.asset_url,
    isAnimated: Boolean(row.is_animated),
    isActive: Boolean(row.is_active),
    sortOrder: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function listProfileCosmetics(includeInactive = false) {
  const rows = db.prepare(
    `SELECT * FROM profile_cosmetics ${includeInactive ? "" : "WHERE is_active = 1"} ORDER BY category ASC, sort_order ASC, required_level ASC`
  ).all();
  return rows.map(mapCosmeticRow);
}
function getUserCosmeticsOverview(userId) {
  const catalog = listProfileCosmetics(false);
  const unlockedRows = db.prepare("SELECT cosmetic_id FROM user_unlocked_cosmetics WHERE user_id = ?").all(userId);
  const gifts = db.prepare(
    `SELECT vg.id, COALESCE(u.username, 'Noma\u2019lum') as senderUsername,
              COALESCE(u.display_name, COALESCE(u.username, 'Noma\u2019lum')) as senderDisplayName,
              vg.gift_name as giftName, vg.gift_asset_url as giftAssetUrl,
              vg.gift_preview_value as giftPreviewValue, vg.message, vg.created_at as createdAt
       FROM vip_gifts_sent vg
       LEFT JOIN users u ON u.id = vg.sender_id
       WHERE vg.receiver_id = ?
       ORDER BY vg.created_at DESC
       LIMIT 20`
  ).all(userId);
  return {
    catalog,
    unlockedIds: unlockedRows.map((r) => r.cosmetic_id),
    vipPlans: listVipPlans(false),
    vipFeatureFlags: getVipFeatureFlagsFromDb(),
    recentVipGifts: gifts
  };
}
function unlockOrBuyCosmetic(userId, cosmeticId) {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    if (user.is_banned) return { ok: false, error: "Hisobingiz bloklangan." };
    const vipActive = expireUserVipIfNeededSync(user);
    const row = db.prepare("SELECT * FROM profile_cosmetics WHERE id = ? AND is_active = 1").get(cosmeticId);
    if (!row) return { ok: false, error: "Bezak topilmadi." };
    const cosmetic = mapCosmeticRow(row);
    const already = db.prepare("SELECT 1 FROM user_unlocked_cosmetics WHERE user_id = ? AND cosmetic_id = ?").get(userId, cosmeticId);
    if (already || cosmetic.accessType === "free") {
      return { ok: true, user: mapUserRow(user), cosmetic };
    }
    const levels = getLevelConfigsFromDb();
    const lvl = resolveLevelFromExp(user.exp ?? 0, levels);
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (cosmetic.accessType === "level") {
      if (lvl.level < cosmetic.requiredLevel) {
        return {
          ok: false,
          error: `Bu bezak ${cosmetic.requiredLevel}-darajada ochiladi (sizda: ${lvl.level}-daraja).`
        };
      }
      db.prepare(
        `INSERT OR IGNORE INTO user_unlocked_cosmetics (user_id, cosmetic_id, source, unlocked_at)
         VALUES (?, ?, 'level', ?)`
      ).run(userId, cosmeticId, now);
    } else if (cosmetic.accessType === "vip") {
      if (!vipActive) {
        return { ok: false, error: "Bu bezak faqat faol VIP foydalanuvchilar uchun." };
      }
      return { ok: true, user: mapUserRow(user), cosmetic };
    } else if (cosmetic.accessType === "hearts") {
      if (user.hearts < cosmetic.priceHearts) {
        return {
          ok: false,
          error: `Bu bezak uchun ${cosmetic.priceHearts} \u{1F6AC} kerak (balans: ${user.hearts} \u{1F6AC}).`
        };
      }
      if (cosmetic.priceHearts > 0) {
        db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ?").run(
          cosmetic.priceHearts,
          userId
        );
        db.prepare(
          `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
           VALUES (?, ?, NULL, ?, ?, ?)`
        ).run(
          crypto6.randomUUID(),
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
    return { ok: true, user: mapUserRow(getUserById(userId)), cosmetic };
  });
  return tx.immediate();
}
function equipCosmetic(userId, category, cosmeticId) {
  if (!ALLOWED_COSMETIC_CATEGORIES.has(category) || category === "gift") {
    return { ok: false, error: "Noto\u2018g\u2018ri bezak kategoriyasi." };
  }
  const colMap = {
    frame: "equipped_frame_id",
    background: "equipped_bg_id",
    nick_effect: "equipped_nick_effect_id",
    title: "equipped_title_id",
    animation: "equipped_anim_id"
  };
  const column = colMap[category];
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return { ok: false, error: "Foydalanuvchi topilmadi." };
    const vipActive = expireUserVipIfNeededSync(user);
    const flags = getVipFeatureFlagsFromDb();
    if (!cosmeticId) {
      db.prepare(`UPDATE users SET ${column} = NULL, updated_at = ? WHERE id = ?`).run(
        (/* @__PURE__ */ new Date()).toISOString(),
        userId
      );
      return { ok: true, user: mapUserRow(getUserById(userId)) };
    }
    const row = db.prepare("SELECT * FROM profile_cosmetics WHERE id = ? AND is_active = 1").get(cosmeticId);
    if (!row) return { ok: false, error: "Bezak topilmadi." };
    const item = mapCosmeticRow(row);
    if (item.category !== category) {
      return { ok: false, error: "Bezak kategoriyasi mos emas." };
    }
    const levels = getLevelConfigsFromDb();
    const lvl = resolveLevelFromExp(user.exp ?? 0, levels);
    if (item.accessType === "vip") {
      if (!vipActive) {
        return { ok: false, error: "Bu VIP bezakni qo\u2018yish uchun faol VIP kerak." };
      }
      if (category === "frame" && !flags.avatarFrames) {
        return { ok: false, error: "VIP avatar ramkalari hozir admin tomonidan o\u2018chirilgan." };
      }
      if (category === "frame" && item.isAnimated && !flags.animatedFrames) {
        return { ok: false, error: "Animatsiyali VIP ramkalar hozir o\u2018chirilgan." };
      }
      if (category === "background" && !flags.profileBackgrounds) {
        return { ok: false, error: "VIP profil fonlari hozir o\u2018chirilgan." };
      }
      if (category === "nick_effect" && !flags.nickColors) {
        return { ok: false, error: "VIP nik ranglari hozir o\u2018chirilgan." };
      }
      if (category === "nick_effect" && item.isAnimated && !flags.animatedNickEffects) {
        return { ok: false, error: "Animatsiyali VIP nik effektlari hozir o\u2018chirilgan." };
      }
      if (category === "title" && !flags.vipTitles) {
        return { ok: false, error: "VIP unvonlar hozir o\u2018chirilgan." };
      }
      if (category === "animation" && !flags.profileAnimations) {
        return { ok: false, error: "VIP profil animatsiyalari hozir o\u2018chirilgan." };
      }
    } else if (item.accessType === "level") {
      if (lvl.level < item.requiredLevel) {
        return {
          ok: false,
          error: `Bu bezak ${item.requiredLevel}-darajada ochiladi.`
        };
      }
    } else if (item.accessType === "hearts") {
      const unlocked = db.prepare("SELECT 1 FROM user_unlocked_cosmetics WHERE user_id = ? AND cosmetic_id = ?").get(userId, item.id);
      if (!unlocked) {
        return { ok: false, error: "Avval bu bezakni sotib oling." };
      }
    }
    db.prepare(`UPDATE users SET ${column} = ?, updated_at = ? WHERE id = ?`).run(
      item.id,
      (/* @__PURE__ */ new Date()).toISOString(),
      userId
    );
    return { ok: true, user: mapUserRow(getUserById(userId)) };
  });
  return tx.immediate();
}
function sendVipGiftToUser(params) {
  const flags = getVipFeatureFlagsFromDb();
  if (!flags.vipGifts) {
    return { ok: false, error: "VIP sovg\u2018alar hozir administrator tomonidan o\u2018chirilgan." };
  }
  const key = typeof params.idempotencyKey === "string" && params.idempotencyKey.trim() ? params.idempotencyKey.trim().slice(0, 80) : crypto6.randomUUID();
  const cleanTarget = (params.targetUsernameOrId || "").trim().replace(/^@/, "");
  if (!cleanTarget) return { ok: false, error: "Qabul qiluvchi username kiritilmadi." };
  const cleanMsg = typeof params.message === "string" && params.message.trim() ? params.message.trim().slice(0, 140) : null;
  const tx = db.transaction(() => {
    const existing = db.prepare("SELECT id FROM vip_gifts_sent WHERE sender_id = ? AND idempotency_key = ?").get(params.senderId, key);
    if (existing) {
      return { ok: true, user: mapUserRow(getUserById(params.senderId)) };
    }
    const sender = getUserById(params.senderId);
    if (!sender) return { ok: false, error: "Foydalanuvchi topilmadi." };
    if (sender.is_banned) return { ok: false, error: "Hisobingiz bloklangan." };
    const senderVip = expireUserVipIfNeededSync(sender);
    if (!senderVip) {
      return { ok: false, error: "VIP sovg\u2018a yuborish uchun faol VIP maqomi kerak." };
    }
    const target = db.prepare("SELECT * FROM users WHERE id = ? OR username = ? COLLATE NOCASE").get(cleanTarget, cleanTarget) ?? null;
    if (!target) {
      return { ok: false, error: `@${cleanTarget} foydalanuvchisi topilmadi.` };
    }
    if (target.id === sender.id) {
      return { ok: false, error: "O\u2018zingizga VIP sovg\u2018a yubora olmaysiz." };
    }
    const giftRow = db.prepare(
      `SELECT * FROM profile_cosmetics WHERE id = ? AND category = 'gift' AND is_active = 1`
    ).get(params.cosmeticId);
    if (!giftRow) return { ok: false, error: "VIP sovg\u2018a topilmadi." };
    const gift = mapCosmeticRow(giftRow);
    if (sender.hearts < gift.priceHearts) {
      return {
        ok: false,
        error: `Sovg\u2018a uchun ${gift.priceHearts} \u{1F6AC} kerak (balans: ${sender.hearts} \u{1F6AC}).`
      };
    }
    const now = (/* @__PURE__ */ new Date()).toISOString();
    if (gift.priceHearts > 0) {
      db.prepare("UPDATE users SET hearts = hearts - ? WHERE id = ?").run(
        gift.priceHearts,
        sender.id
      );
      db.prepare(
        `INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at)
         VALUES (?, ?, NULL, ?, ?, ?)`
      ).run(
        crypto6.randomUUID(),
        sender.id,
        -gift.priceHearts,
        `@${target.username} ga VIP sovg\u2018a: ${gift.name}`,
        now
      );
    }
    db.prepare(
      `INSERT INTO vip_gifts_sent
       (id, sender_id, receiver_id, cosmetic_id, gift_name, gift_asset_url, gift_preview_value, price_hearts, message, idempotency_key, created_at)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`
    ).run(
      crypto6.randomUUID(),
      sender.id,
      target.id,
      gift.id,
      gift.name,
      gift.assetUrl,
      gift.previewValue || "\u{1F451}",
      gift.priceHearts,
      cleanMsg,
      key,
      now
    );
    db.prepare(
      `INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at)
       VALUES (?, ?, 'reward', 'Sizga VIP sovg\u2018a keldi!', ?, 0, ?)`
    ).run(
      crypto6.randomUUID(),
      target.id,
      `@${sender.username} sizga ${gift.name} yubordi${cleanMsg ? `: "${cleanMsg}"` : "."}`,
      now
    );
    return { ok: true, user: mapUserRow(getUserById(sender.id)) };
  });
  return tx.immediate();
}
function saveCosmeticUploadedAsset(dataUrl) {
  const match = /^data:(image\/png|image\/jpeg|image\/webp|image\/svg\+xml|application\/json);base64,([A-Za-z0-9+/=]+)$/i.exec(
    (dataUrl || "").trim()
  );
  if (!match) {
    return {
      ok: false,
      error: "Faqat PNG, JPG, WEBP, SVG yoki Lottie JSON fayl yuklash mumkin."
    };
  }
  const mime = match[1].toLowerCase();
  const buffer = Buffer.from(match[2], "base64");
  if (buffer.length === 0 || buffer.length > 15e5) {
    return { ok: false, error: "Fayl hajmi 1.5 MB dan oshmasligi kerak." };
  }
  let ext = "png";
  if (mime === "image/jpeg") ext = "jpg";
  else if (mime === "image/webp") ext = "webp";
  else if (mime === "image/svg+xml") {
    const svgText = buffer.toString("utf8");
    if (/<script|on\w+\s*=|javascript:/i.test(svgText)) {
      return { ok: false, error: "SVG faylda ruxsat etilmagan skript bor." };
    }
    ext = "svg";
  } else if (mime === "application/json") {
    try {
      const parsed = JSON.parse(buffer.toString("utf8"));
      if (!parsed || typeof parsed !== "object") {
        return { ok: false, error: "Noto\u2018g\u2018ri JSON formati." };
      }
    } catch {
      return { ok: false, error: "JSON faylni o\u2018qib bo\u2018lmadi." };
    }
    ext = "json";
  }
  const fileName = `cosmetic-${Date.now()}-${crypto6.randomBytes(6).toString("hex")}.${ext}`;
  const fullPath = path4.join(COSMETIC_ASSETS_DIR, fileName);
  fs4.writeFileSync(fullPath, buffer);
  const storedMime = mime === "application/json" ? "application/json; charset=utf-8" : mime;
  saveStoredAsset(`cosmetic-assets/${fileName}`, storedMime, buffer);
  return { ok: true, assetUrl: `/api/cosmetic-assets/${fileName}` };
}
function resolveSafeCosmeticAssetPath(fileName) {
  const safeName = path4.basename(fileName || "");
  if (!/^cosmetic-[a-zA-Z0-9_-]+\.(png|jpg|webp|svg|json)$/.test(safeName)) {
    return null;
  }
  const resolved = path4.resolve(COSMETIC_ASSETS_DIR, safeName);
  const root = path4.resolve(COSMETIC_ASSETS_DIR);
  if (!resolved.startsWith(`${root}${path4.sep}`)) return null;
  if (!fs4.existsSync(resolved)) return null;
  return resolved;
}
function sanitizeCosmeticCssClass(category, rawClass) {
  const clean = (rawClass || "").trim();
  if (category === "frame") return ALLOWED_FRAME_CLASSES.has(clean) ? clean : "frame-vip-gold-pulse";
  if (category === "background") return ALLOWED_BG_CLASSES.has(clean) ? clean : "bg-profile-vip-nebula";
  if (category === "nick_effect") return ALLOWED_NICK_CLASSES.has(clean) ? clean : "nick-vip-gold-shimmer";
  if (category === "animation") return ALLOWED_ANIM_CLASSES.has(clean) ? clean : "anim-vip-aurora";
  return clean.replace(/[^a-zA-Z0-9_-]/g, "").slice(0, 48);
}
function getAdminCosmeticsOverview() {
  const cosmetics = listProfileCosmetics(true);
  const unlockedRow = db.prepare("SELECT COUNT(*) as cnt FROM user_unlocked_cosmetics").get();
  return {
    cosmetics,
    stats: {
      totalCosmetics: cosmetics.length,
      activeCosmetics: cosmetics.filter((c) => c.isActive).length,
      vipCosmetics: cosmetics.filter((c) => c.accessType === "vip").length,
      unlockedCount: unlockedRow?.cnt ?? 0
    }
  };
}
function createProfileCosmeticAdmin(input) {
  const name = (input.name || "").trim().slice(0, 60);
  if (name.length < 2) return { ok: false, error: "Bezak nomi kamida 2 ta belgi bo\u2018lsin." };
  if (!ALLOWED_COSMETIC_CATEGORIES.has(input.category)) {
    return { ok: false, error: "Noto\u2018g\u2018ri kategoriya." };
  }
  if (!ALLOWED_COSMETIC_ACCESS.has(input.accessType)) {
    return { ok: false, error: "Noto\u2018g\u2018ri kirish turi." };
  }
  const requiredLevel = Math.max(1, Math.min(1e3, Math.trunc(Number(input.requiredLevel ?? 1))));
  const priceHearts = Math.max(0, Math.min(1e6, Math.trunc(Number(input.priceHearts ?? 0))));
  const slug = (input.slug || `${input.category}_${Date.now()}`).trim().toLowerCase().replace(/[^a-z0-9_-]/g, "_").slice(0, 48);
  if (!slug) return { ok: false, error: "Slug noto\u2018g\u2018ri." };
  const exists = db.prepare("SELECT id FROM profile_cosmetics WHERE slug = ?").get(slug);
  if (exists) return { ok: false, error: "Bu slug bilan bezak mavjud." };
  const id = `cos-${crypto6.randomBytes(5).toString("hex")}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
  const cssClass = sanitizeCosmeticCssClass(input.category, input.cssClass);
  let safeAssetUrl = null;
  if (typeof input.assetUrl === "string" && input.assetUrl.trim()) {
    const trimmed = input.assetUrl.trim();
    if (trimmed.startsWith("data:")) {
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
    (input.description || "").trim().slice(0, 240),
    input.category,
    input.accessType,
    requiredLevel,
    priceHearts,
    cssClass,
    (input.previewValue || "").trim().slice(0, 48),
    safeAssetUrl,
    input.isAnimated ? 1 : 0,
    input.isActive === false ? 0 : 1,
    Math.trunc(Number(input.sortOrder ?? 50)),
    now,
    now
  );
  const row = db.prepare("SELECT * FROM profile_cosmetics WHERE id = ?").get(id);
  return { ok: true, cosmetic: mapCosmeticRow(row) };
}
function updateProfileCosmeticAdmin(id, patch) {
  const existing = db.prepare("SELECT * FROM profile_cosmetics WHERE id = ?").get(id);
  if (!existing) return { ok: false, error: "Bezak topilmadi." };
  const name = patch.name !== void 0 ? patch.name.trim().slice(0, 60) : existing.name;
  if (name.length < 2) return { ok: false, error: "Bezak nomi kamida 2 ta belgi bo\u2018lsin." };
  const accessType = patch.accessType && ALLOWED_COSMETIC_ACCESS.has(patch.accessType) ? patch.accessType : existing.access_type;
  const requiredLevel = patch.requiredLevel !== void 0 ? Math.max(1, Math.min(1e3, Math.trunc(Number(patch.requiredLevel)))) : existing.required_level;
  const priceHearts = patch.priceHearts !== void 0 ? Math.max(0, Math.min(1e6, Math.trunc(Number(patch.priceHearts)))) : existing.price_hearts;
  const cssClass = patch.cssClass !== void 0 ? sanitizeCosmeticCssClass(existing.category, patch.cssClass) : existing.css_class;
  let assetUrl = existing.asset_url;
  if (patch.assetUrl !== void 0) {
    if (!patch.assetUrl) {
      assetUrl = null;
    } else if (patch.assetUrl.startsWith("data:")) {
      const uploaded = saveCosmeticUploadedAsset(patch.assetUrl);
      if (!uploaded.ok) return uploaded;
      assetUrl = uploaded.assetUrl;
    } else if (/^\/api\/cosmetic-assets\/cosmetic-[a-zA-Z0-9_.-]+$/.test(patch.assetUrl)) {
      assetUrl = patch.assetUrl;
    }
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
  db.prepare(
    `UPDATE profile_cosmetics
     SET name = ?, description = ?, access_type = ?, required_level = ?, price_hearts = ?,
         css_class = ?, preview_value = ?, asset_url = ?, is_animated = ?, is_active = ?,
         sort_order = ?, updated_at = ?
     WHERE id = ?`
  ).run(
    name,
    patch.description !== void 0 ? patch.description.trim().slice(0, 240) : existing.description,
    accessType,
    requiredLevel,
    priceHearts,
    cssClass,
    patch.previewValue !== void 0 ? patch.previewValue.trim().slice(0, 48) : existing.preview_value,
    assetUrl,
    patch.isAnimated !== void 0 ? patch.isAnimated ? 1 : 0 : existing.is_animated,
    patch.isActive !== void 0 ? patch.isActive ? 1 : 0 : existing.is_active,
    patch.sortOrder !== void 0 ? Math.trunc(Number(patch.sortOrder)) : existing.sort_order,
    now,
    id
  );
  const updated = db.prepare("SELECT * FROM profile_cosmetics WHERE id = ?").get(id);
  return { ok: true, cosmetic: mapCosmeticRow(updated) };
}
function deleteProfileCosmeticAdmin(id) {
  const res = db.prepare("DELETE FROM profile_cosmetics WHERE id = ?").run(id);
  return res.changes > 0;
}

// server/voiceRules.ts
function evaluateVoicePermission(params) {
  const { phase, isSeated, isAlive, isSpectator, isMutedByAdmin = false } = params;
  if (isSpectator || !isSeated) {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "Tomoshabinlar ovozli chatga ulana olmaydi."
    };
  }
  if (!isAlive) {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "O\u2018lgan o\u2018yinchilar ovozli chatdan uziladi."
    };
  }
  if (phase === "night") {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "Tungi bosqichda ovozli chat o\u2018chiriladi."
    };
  }
  if (phase === "voting") {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "Ovoz berish bosqichida ovozli chat o\u2018chiriladi."
    };
  }
  if (phase === "confirm") {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "Tasdiqlash bosqichida ovozli chat o\u2018chiriladi."
    };
  }
  if (phase === "morning") {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "Tong natijalari e\u2019lon qilinmoqda \u2014 ovoz kuting."
    };
  }
  if (phase === "ended") {
    return {
      allowed: false,
      canSpeak: false,
      canListen: false,
      reason: "O\u2018yin yakunlandi \u2014 ovozli aloqa to\u2018xtatildi."
    };
  }
  if (isMutedByAdmin) {
    return {
      allowed: true,
      canSpeak: false,
      canListen: true,
      reason: "Sizga administrator tomonidan ovoz cheklovi qo\u2018yilgan."
    };
  }
  return {
    allowed: true,
    canSpeak: true,
    canListen: true,
    reason: ""
  };
}
function validateVoiceSignalRelay(params) {
  const {
    senderRoomId,
    targetRoomId,
    requestedRoomId,
    senderPerm,
    targetPerm,
    kind,
    payload
  } = params;
  if (!requestedRoomId || senderRoomId !== requestedRoomId) {
    return { ok: false, error: "Boshqa xona ovozli kanaliga kirish taqiqlangan." };
  }
  if (!senderPerm.allowed) {
    return { ok: false, error: senderPerm.reason || "Ovozli aloqa ruxsat etilmagan." };
  }
  if (!targetRoomId || targetRoomId !== requestedRoomId || !targetPerm.allowed) {
    return { ok: false, error: "Qabul qiluvchi o\u2018yinchi hozir ovozli kanalda emas." };
  }
  if (!payload || typeof payload !== "object") {
    return { ok: false, error: "Noto\u2018g\u2018ri WebRTC signali." };
  }
  const serializedLen = (() => {
    try {
      return JSON.stringify(payload).length;
    } catch {
      return Infinity;
    }
  })();
  if (kind === "ice" && serializedLen > 4096) {
    return { ok: false, error: "ICE nomzodi hajmi juda katta." };
  }
  if ((kind === "offer" || kind === "answer") && serializedLen > 24576) {
    return { ok: false, error: "SDP ma\u2019lumoti hajmi juda katta." };
  }
  return { ok: true };
}
function buildVoiceConfigFromEnv(env = process.env) {
  const stunRaw = (env.VOICE_STUN_URLS || "").trim();
  const stunList = stunRaw ? stunRaw.split(",").map((s) => s.trim()).filter((s) => /^stuns?:/i.test(s)) : ["stun:stun.l.google.com:19302", "stun:stun1.l.google.com:19302"];
  const iceServers = [];
  if (stunList.length > 0) {
    iceServers.push({ urls: stunList });
  }
  const turnRaw = (env.VOICE_TURN_URLS || "").trim();
  const turnList = turnRaw ? turnRaw.split(",").map((s) => s.trim()).filter((s) => /^turns?:/i.test(s)) : [];
  const turnUser = (env.VOICE_TURN_USERNAME || "").trim();
  const turnCred = (env.VOICE_TURN_CREDENTIAL || "").trim();
  const turnConfigured = Boolean(turnList.length > 0 && turnUser && turnCred);
  if (turnConfigured) {
    iceServers.push({
      urls: turnList,
      username: turnUser,
      credential: turnCred
    });
  }
  const livekitUrl = (env.LIVEKIT_URL || "").trim();
  const livekitKey = (env.LIVEKIT_API_KEY || "").trim();
  const livekitSecret = (env.LIVEKIT_API_SECRET || "").trim();
  const sfuConfigured = Boolean(livekitUrl && livekitKey && livekitSecret);
  return {
    mode: sfuConfigured ? "livekit" : "webrtc-mesh",
    sfuConfigured,
    turnConfigured,
    iceServers,
    maxPeersPerRoom: 12
  };
}
function clampVoiceLevel(raw) {
  const num = Number(raw);
  if (!Number.isFinite(num) || num <= 0) return 0;
  if (num >= 1) return 1;
  return Math.round(num * 100) / 100;
}

// server/roomManager.ts
var NIGHT_FAST_FINISH_MS = 5e3;
var MORNING_DURATION_MS = 8e3;
var DISCUSSION_DURATION_MS = 6e4;
var DISCUSSION_FAST_FINISH_MS = 5e3;
var VOTING_DURATION_MS = 45e3;
var VOTING_REVOTE_DURATION_MS = 3e4;
var CONFIRM_DURATION_MS = 2e4;
var START_COUNTDOWN_MS = 1e4;
var VETERAN_INITIAL_ALERTS = 3;
var BOT_PROFILES = [
  { username: "Alisher", avatarId: "elder" },
  { username: "Zarina", avatarId: "patroness" },
  { username: "Temur", avatarId: "investigator" },
  { username: "Dilnoza", avatarId: "lady" },
  { username: "Javohir", avatarId: "healer" },
  { username: "Farrux", avatarId: "gentleman" },
  { username: "Madina", avatarId: "detective" },
  { username: "Sardor", avatarId: "stranger" },
  { username: "Kamola", avatarId: "lady" },
  { username: "Bekzod", avatarId: "gentleman" },
  { username: "Nodira", avatarId: "patroness" },
  { username: "Rustam", avatarId: "elder" },
  { username: "Nilufar", avatarId: "healer" },
  { username: "Otabek", avatarId: "investigator" }
];
function secureRandomFloat() {
  return crypto7.randomInt(0, 4294967296) / 4294967296;
}
var RoomManager = class {
  constructor() {
    this.rooms = /* @__PURE__ */ new Map();
    this.clients = /* @__PURE__ */ new Map();
    this.voiceParticipants = /* @__PURE__ */ new Map();
    this.timer = null;
    this.battleConnectHook = null;
    this.battleDisconnectHook = null;
    this.hydrateFromDb();
    if (!this.rooms.has("qora-qasr-1")) {
      const starterId = "qora-qasr-1";
      this.rooms.set(starterId, {
        id: starterId,
        attemptId: crypto7.randomUUID(),
        code: "",
        inviteToken: generateRoomInviteToken(),
        allowSpectators: true,
        roomType: "random",
        name: "Mafiya 531 \u2014 Asosiy Zal",
        hostId: "",
        maxPlayers: 10,
        minPlayers: 6,
        isPrivate: false,
        isPermanent: true,
        createdAt: (/* @__PURE__ */ new Date()).toISOString(),
        phase: "lobby",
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
        spectators: /* @__PURE__ */ new Map(),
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
            id: crypto7.randomUUID(),
            roomId: starterId,
            channel: "system",
            userId: null,
            username: "Shahar Kengashi",
            avatarId: null,
            text: "Xush kelibsiz! O\u2018yin boshlanishi uchun kamida 6 nafar o\u2018yinchi jamlanishi kerak.",
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          }
        ],
        eventLog: []
      });
    }
  }
  hydrateFromDb() {
    try {
      const rows = loadRoomSnapshots();
      const now = Date.now();
      for (const row of rows) {
        const parsed = JSON.parse(row.dataJson);
        if (!parsed || !parsed.id) continue;
        if (!parsed.isPermanent && (!parsed.players || parsed.players.length === 0)) {
          deleteRoomSnapshot(parsed.id);
          continue;
        }
        const room = {
          ...parsed,
          roomType: parsed.roomType === "private" || parsed.isPrivate ? "private" : "random",
          spectators: new Map(parsed.spectators || []),
          eventLog: Array.isArray(parsed.eventLog) ? parsed.eventLog : [],
          players: (parsed.players || []).map((p) => ({
            ...p,
            displayName: p.displayName || p.username,
            avatarUrl: p.avatarUrl ?? null,
            isConnected: p.isBot ? true : false
          }))
        };
        room.attemptId = typeof parsed.attemptId === "string" && parsed.attemptId.trim() ? parsed.attemptId : crypto7.randomUUID();
        room.inviteToken = parsed.inviteToken !== void 0 ? parsed.inviteToken : generateRoomInviteToken();
        room.allowSpectators = parsed.allowSpectators !== false;
        room.activeProtections = parsed.activeProtections && typeof parsed.activeProtections === "object" ? parsed.activeProtections : {};
        room.usedProtectionUsers = Array.isArray(parsed.usedProtectionUsers) ? parsed.usedProtectionUsers : [];
        room.nightFastFinishTriggered = Boolean(parsed.nightFastFinishTriggered);
        room.nightResolvedRound = Number(parsed.nightResolvedRound || 0);
        if (room.phaseEndsAt && room.phaseEndsAt < now + 5e3) {
          room.phaseEndsAt = now + (room.phase === "night" && room.nightFastFinishTriggered ? 5e3 : 1e4);
        }
        if (room.countdownEndsAt && room.countdownEndsAt < now + 3e3) {
          room.countdownEndsAt = now + 5e3;
        }
        this.rooms.set(room.id, room);
      }
    } catch {
    }
  }
  persistRoom(room) {
    try {
      const serializable = {
        ...room,
        spectators: Array.from(room.spectators.entries())
      };
      saveRoomSnapshot(room.id, JSON.stringify(serializable));
    } catch {
    }
  }
  startLoop() {
    if (this.timer) return;
    this.timer = setInterval(() => this.tick(), 500);
  }
  stopLoop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  getOnlineUserIds() {
    const ids = /* @__PURE__ */ new Set();
    for (const [ws, client] of this.clients.entries()) {
      if (ws.readyState === ws.OPEN) {
        ids.add(client.userId);
      }
    }
    return Array.from(ids);
  }
  getOnlineUsersCount() {
    return this.getOnlineUserIds().length;
  }
  setBattleLifecycleHooks(onConnect, onDisconnect) {
    this.battleConnectHook = onConnect;
    this.battleDisconnectHook = onDisconnect;
  }
  isUserConnected(userId) {
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId && ws.readyState === ws.OPEN) {
        return true;
      }
    }
    return false;
  }
  safeSend(ws, payload) {
    if (ws.readyState !== ws.OPEN) return false;
    try {
      ws.send(payload);
      return true;
    } catch {
      return false;
    }
  }
  dedupeRoomPlayers(room) {
    const seen = /* @__PURE__ */ new Set();
    const deduped = [];
    for (const p of room.players) {
      if (seen.has(p.userId)) continue;
      seen.add(p.userId);
      deduped.push(p);
    }
    if (deduped.length !== room.players.length) {
      room.players = deduped;
    }
  }
  syncUserProfile(userId) {
    const syncPayload = JSON.stringify({ type: "profile:sync", userId });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId) {
        this.safeSend(ws, syncPayload);
      }
    }
  }
  emitLevelUp(levelUp) {
    const payload = JSON.stringify({ type: "level:up", levelUp });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === levelUp.userId) {
        this.safeSend(ws, payload);
      }
    }
  }
  ensureAttemptId(room) {
    if (!room.attemptId) {
      room.attemptId = crypto7.randomUUID();
    }
    return room.attemptId;
  }
  subscribeToBattle(ws, battleId) {
    const info = this.clients.get(ws);
    if (!info) return null;
    info.battleId = battleId;
    return info.userId;
  }
  broadcastSystemEvent(payload) {
    const raw = JSON.stringify(payload);
    for (const [ws] of this.clients.entries()) {
      this.safeSend(ws, raw);
    }
  }
  emitBattleEvent(battleId, payload) {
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
        const role = client.userId === p1Id ? "player1" : p2Id && client.userId === p2Id ? "player2" : "spectator";
        this.safeSend(
          ws,
          JSON.stringify({
            ...payload,
            snapshot: { ...payload.snapshot, myRole: role }
          })
        );
      } else {
        this.safeSend(ws, JSON.stringify(payload));
      }
    }
  }
  notifyUserBonusReceived(userId, bonus) {
    const syncPayload = JSON.stringify({ type: "profile:sync", userId });
    const bonusPayload = JSON.stringify({ type: "bonus:received", bonus });
    for (const [ws, client] of this.clients.entries()) {
      if (client.userId === userId) {
        this.safeSend(ws, syncPayload);
        this.safeSend(ws, bonusPayload);
      }
    }
  }
  registerClient(ws, userId) {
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
  syncPlayerIdentity(userId, username, displayName) {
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
  unregisterClient(ws) {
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
      this.removeUserFromVoice(info.roomId, info.userId, "Aloqa uzildi");
      const player = room.players.find((p) => p.userId === info.userId);
      if (player) {
        player.isConnected = false;
        this.persistRoom(room);
        this.broadcastRoomState(room.id);
      }
    }
  }
  subscribeToRoom(ws, roomId) {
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
    const isParticipant = room.players.some((p) => p.userId === info.userId && !p.hasForfeited) || room.spectators.has(info.userId);
    if (!isParticipant) {
      return;
    }
    info.roomId = roomId;
    this.sendRoomStateToSocket(ws, room, info.userId);
  }
  listRooms(includePrivate = false) {
    return Array.from(this.rooms.values()).filter((r) => includePrivate || !r.isPrivate).map((r) => {
      const host = r.players.find((p) => p.userId === r.hostId);
      const roomType = r.roomType ?? (r.isPrivate ? "private" : "random");
      return {
        id: r.id,
        code: includePrivate && roomType === "private" ? r.code : null,
        roomType,
        name: r.name,
        hostUsername: host?.username ?? "bo\u2018sh",
        playerCount: r.players.length,
        maxPlayers: r.maxPlayers,
        spectatorCount: r.spectators.size,
        isPrivate: r.isPrivate,
        mode: "classic",
        phase: r.phase,
        round: r.round,
        entryFee: getHeartEconomySettings().entryFeeHearts,
        createdAt: r.createdAt
      };
    });
  }
  listActiveGamesForAdmin() {
    return Array.from(this.rooms.values()).filter((r) => r.phase !== "lobby" && r.phase !== "countdown" && r.phase !== "ended").map((r) => {
      const roomType = r.roomType ?? (r.isPrivate ? "private" : "random");
      const alive = r.players.filter((p) => p.isAlive).length;
      return {
        gameId: r.matchId || r.id,
        roomId: r.id,
        roomName: r.name,
        roomType,
        code: roomType === "private" ? r.code : null,
        playerCount: r.players.length,
        maxPlayers: r.maxPlayers,
        spectatorCount: r.spectators.size,
        phase: r.phase,
        round: r.round,
        startedAt: r.matchStartedAt,
        phaseEndsAt: r.phaseEndsAt,
        nightFastFinishing: r.phase === "night" && Boolean(r.nightFastFinishTriggered),
        status: r.phase === "night" && r.nightFastFinishTriggered ? "Tong yaqin (5s)" : `${alive} tirik`
      };
    });
  }
  findUserActiveRoom(userId) {
    for (const room of this.rooms.values()) {
      if (room.players.some((p) => p.userId === userId && !p.hasForfeited) || room.spectators.has(userId)) {
        return room;
      }
    }
    return null;
  }
  getRoomSnapshot(roomId, viewerId) {
    const room = this.rooms.get(roomId);
    if (!room) return null;
    return this.buildSnapshot(room, viewerId);
  }
  quickJoin(user) {
    const existing = this.findUserActiveRoom(user.id);
    if (existing && existing.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
      return this.joinRoom(user, existing.id);
    }
    const candidates = Array.from(this.rooms.values()).filter(
      (r) => !r.isPrivate && (r.phase === "lobby" || r.phase === "countdown") && r.players.length < r.maxPlayers
    ).sort((a, b) => b.players.length - a.players.length);
    if (candidates.length > 0) {
      return this.joinRoom(user, candidates[0].id);
    }
    const tableNum = 532 + this.rooms.size;
    return this.createRoom(user, {
      name: `Mafiya ${tableNum}`,
      maxPlayers: 10,
      isPrivate: false,
      roomType: "random"
    });
  }
  joinByCode(user, rawCode) {
    const code = rawCode.trim().toUpperCase();
    if (!code) {
      return { ok: false, error: "Stol kodini kiriting." };
    }
    const target = Array.from(this.rooms.values()).find(
      (r) => r.roomType === "private" && r.code && r.code.toUpperCase() === code
    );
    if (!target) {
      return { ok: false, error: "Bunday kodli shaxsiy stol topilmadi." };
    }
    if (target.phase !== "lobby" && target.phase !== "countdown" && target.phase !== "ended") {
      if (!target.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
        return this.spectateRoom(user, target.id);
      }
    }
    return this.joinRoom(user, target.id);
  }
  spectateRoom(user, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, error: "Xona topilmadi." };
    }
    if (room.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
      return this.joinRoom(user, roomId);
    }
    if (room.allowSpectators === false) {
      return { ok: false, error: "Bu xonada tomoshabin rejimi o\u2018chirilgan." };
    }
    room.spectators.set(user.id, {
      userId: user.id,
      username: user.username,
      avatarId: user.avatarId
    });
    this.updateUserSocketRoom(user.id, roomId);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, user.id) };
  }
  buildRoomInviteInfo(room, viewerId, baseUrl, botUsername) {
    const isSeated = room.players.some((p) => p.userId === viewerId && !p.hasForfeited);
    const isHost = room.hostId === viewerId;
    const roomType = room.roomType ?? (room.isPrivate ? "private" : "random");
    const isActiveGame = room.phase !== "lobby" && room.phase !== "countdown" && room.phase !== "ended";
    const token = isSeated ? room.inviteToken ?? null : null;
    const invitePath = token ? `/room-invite/${encodeURIComponent(token)}` : null;
    const inviteUrl = token ? buildShortInviteLink("room", token, baseUrl, botUsername) : null;
    return {
      roomId: room.id,
      roomName: room.name,
      roomType,
      code: roomType === "private" && isSeated && room.code ? room.code : null,
      inviteToken: token,
      invitePath,
      inviteUrl,
      allowSpectators: room.allowSpectators !== false,
      isActiveGame,
      canManage: isHost
    };
  }
  getRoomInviteInfo(userId, roomId, baseUrl, botUsername) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    const isSeated = room.players.some((p) => p.userId === userId && !p.hasForfeited);
    if (!isSeated) {
      return { ok: false, error: "Taklif havolasini olish uchun xonada bo\u2018lishingiz kerak." };
    }
    if (room.inviteToken === void 0) {
      room.inviteToken = generateRoomInviteToken();
      this.persistRoom(room);
    }
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }
  regenerateRoomInvite(userId, roomId, baseUrl, botUsername) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.hostId !== userId) {
      return { ok: false, error: "Faqat xona egasi taklif havolasini yangilashi mumkin." };
    }
    room.inviteToken = generateRoomInviteToken();
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }
  revokeRoomInvite(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.hostId !== userId) {
      return { ok: false, error: "Faqat xona egasi taklif havolasini bekor qilishi mumkin." };
    }
    room.inviteToken = null;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true };
  }
  setRoomAllowSpectators(userId, roomId, allow, baseUrl, botUsername) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.hostId !== userId) {
      return { ok: false, error: "Faqat xona egasi tomoshabin sozlamasini o\u2018zgartira oladi." };
    }
    room.allowSpectators = allow;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, invite: this.buildRoomInviteInfo(room, userId, baseUrl, botUsername) };
  }
  joinByInviteToken(user, rawToken) {
    const token = rawToken.trim();
    if (!token || token.length < 8) {
      return { ok: false, error: "Taklif havolasi noto\u2018g\u2018ri." };
    }
    const target = Array.from(this.rooms.values()).find(
      (r) => r.inviteToken && r.inviteToken === token
    );
    if (!target) {
      return { ok: false, error: "Taklif havolasi eskirgan yoki bekor qilingan." };
    }
    const alreadySeated = target.players.some((p) => p.userId === user.id && !p.hasForfeited);
    if (alreadySeated) {
      const res = this.joinRoom(user, target.id);
      if (!res.ok) return res;
      return { ok: true, room: res.room, joinedAs: "player" };
    }
    const isActiveGame = target.phase !== "lobby" && target.phase !== "countdown" && target.phase !== "ended";
    if (isActiveGame) {
      if (target.allowSpectators === false) {
        return {
          ok: false,
          error: "Bu xonada o\u2018yin allaqachon boshlangan va tomoshabin rejimi o\u2018chirilgan."
        };
      }
      const specRes = this.spectateRoom(user, target.id);
      if (!specRes.ok) return specRes;
      return { ok: true, room: specRes.room, joinedAs: "spectator" };
    }
    if (target.players.length >= target.maxPlayers) {
      return { ok: false, error: "Xona to\u2018lgan \u2014 bo\u2018sh o\u2018rin qolmagan." };
    }
    const joinRes = this.joinRoom(user, target.id);
    if (!joinRes.ok) return joinRes;
    return { ok: true, room: joinRes.room, joinedAs: "player" };
  }
  activateProtection(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    const isActiveGame = room.phase === "night" || room.phase === "morning" || room.phase === "discussion" || room.phase === "voting" || room.phase === "confirm";
    if (!isActiveGame || !room.matchId) {
      return { ok: false, error: "Himoya faqat faol o\u2018yin davomida ishlatilishi mumkin." };
    }
    const player = room.players.find((p) => p.userId === userId && !p.hasForfeited);
    if (!player) {
      return { ok: false, error: "Faqat o\u2018yindagi ishtirokchilar Himoyadan foydalana oladi." };
    }
    if (!player.isAlive) {
      return { ok: false, error: "O\u2018yindan chiqqan o\u2018yinchi Himoya ishlata olmaydi." };
    }
    if (room.activeProtections?.[userId] || player.hasProtectionActive) {
      return { ok: false, error: "Himoya allaqachon faollashtirilgan." };
    }
    if (room.usedProtectionUsers?.includes(userId)) {
      return { ok: false, error: "Bir o\u2018yinda Himoya faqat bir marta ishlatilishi mumkin." };
    }
    const consumed = consumeProtectionItemForMatch({
      userId,
      matchId: room.matchId,
      roomId: room.id,
      round: room.round
    });
    if (!consumed.ok) return consumed;
    player.hasProtectionActive = true;
    room.activeProtections = { ...room.activeProtections ?? {}, [userId]: true };
    room.usedProtectionUsers = Array.from(/* @__PURE__ */ new Set([...room.usedProtectionUsers ?? [], userId]));
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId), remaining: consumed.remaining };
  }
  createRoom(user, params) {
    const cleanName = params.name.trim();
    if (cleanName.length < 3 || cleanName.length > 36) {
      return { ok: false, error: "Xona nomi 3\u201336 ta belgi bo\u2018lishi kerak." };
    }
    const maxPlayers = Math.min(15, Math.max(6, Math.floor(params.maxPlayers || 10)));
    const roomType = params.roomType ?? (params.isPrivate !== false ? "private" : "random");
    const isPrivate = roomType === "private" ? Boolean(params.isPrivate ?? true) : false;
    const existing = this.findUserActiveRoom(user.id);
    if (existing) {
      if (existing.phase !== "lobby" && existing.phase !== "ended" && existing.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
        return { ok: false, error: "Sizda faol o\u2018yin davom etmoqda. Avval undan chiqing." };
      }
      this.leaveRoom(user.id, existing.id, false);
    }
    const roomId = crypto7.randomUUID().slice(0, 8);
    const attemptId = crypto7.randomUUID();
    const escrowRes = escrowRoomEntryFee({ roomId, attemptId, userId: user.id });
    if (!escrowRes.ok) {
      return { ok: false, error: escrowRes.error };
    }
    let code = "";
    if (roomType === "private") {
      code = String(crypto7.randomInt(1e3, 9999));
      while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
        code = String(crypto7.randomInt(1e3, 9999));
      }
    }
    const room = {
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
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      phase: "lobby",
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
          lastChatText: "",
          lastSpokeAt: 0
        }
      ],
      spectators: /* @__PURE__ */ new Map(),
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
          id: crypto7.randomUUID(),
          roomId,
          channel: "system",
          userId: null,
          username: "Shahar Kengashi",
          avatarId: null,
          text: roomType === "private" ? `${user.username} shaxsiy stol ochdi (${maxPlayers} o\u2018rin).` : `${user.username} yangi stol ochdi (${maxPlayers} o\u2018rin).`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }
      ],
      eventLog: []
    };
    this.rooms.set(roomId, room);
    this.persistRoom(room);
    this.updateUserSocketRoom(user.id, roomId);
    this.syncUserProfile(user.id);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, user.id) };
  }
  joinRoom(user, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) {
      return { ok: false, error: "Xona topilmadi." };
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
      if (otherRoom.phase !== "lobby" && otherRoom.phase !== "ended" && otherRoom.players.some((p) => p.userId === user.id && !p.hasForfeited)) {
        return {
          ok: false,
          error: "Sizda boshqa xonada faol o\u2018yin bor. Qayta ulanishingiz mumkin."
        };
      }
      this.leaveRoom(user.id, otherRoom.id, false);
    }
    if (room.phase !== "lobby" && room.phase !== "countdown") {
      if (room.phase === "ended") {
        this.resetRoomToLobby(room);
      } else {
        return { ok: false, error: "Bu xonada o\u2018yin allaqachon boshlangan." };
      }
    }
    if (room.players.length >= room.maxPlayers) {
      return { ok: false, error: "Xona to\u2018lgan." };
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
      lastChatText: "",
      lastSpokeAt: 0
    });
    if (!room.hostId || !room.players.some((p) => p.userId === room.hostId && !p.isBot)) {
      room.hostId = user.id;
    }
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: `${user.username} stolga o\u2018tirdi.`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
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
  leaveRoom(userId, roomId, forfeit = false) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.spectators.has(userId)) {
      this.removeUserFromVoice(roomId, userId, "Tomoshabin chiqdi");
      room.spectators.delete(userId);
      this.updateUserSocketRoom(userId, null);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true };
    }
    const idx = room.players.findIndex((p) => p.userId === userId);
    if (idx === -1) return { ok: true };
    const player = room.players[idx];
    if (room.phase !== "lobby" && room.phase !== "countdown" && room.phase !== "ended") {
      if (player.isAlive) {
        if (forfeit) {
          player.isAlive = false;
          player.hasForfeited = true;
          player.eliminationReason = "forfeit";
          player.isConnected = false;
          this.pushEventLog(room, `${player.username} o\u2018yinni tark etdi (jarima qo\u2018llandi).`);
          room.messages.push({
            id: crypto7.randomUUID(),
            roomId,
            channel: "system",
            userId: null,
            username: "Shahar Kengashi",
            avatarId: null,
            text: `${player.username} o\u2018yinni muddatidan oldin tark etdi.`,
            timestamp: (/* @__PURE__ */ new Date()).toISOString()
          });
          this.trimMessages(room);
          this.removeUserFromVoice(roomId, userId, "O\u2018yinni tark etdingiz");
          this.updateUserSocketRoom(userId, null);
          if (!this.checkAndFinishMatch(room)) {
            if (room.phase === "night") {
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
      this.removeUserFromVoice(roomId, userId, "Xonadan chiqildi");
      player.isConnected = false;
      this.updateUserSocketRoom(userId, null);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true };
    }
    this.removeUserFromVoice(roomId, userId, "Xonadan chiqildi");
    if ((room.phase === "lobby" || room.phase === "countdown") && !player.isBot) {
      const refunded = refundRoomPlayerEscrow(
        roomId,
        this.ensureAttemptId(room),
        userId,
        "O\u2018yin boshlanmasdan xonadan chiqildi (qaytim)"
      );
      if (refunded > 0) {
        this.syncUserProfile(userId);
      }
    }
    room.players.splice(idx, 1);
    this.updateUserSocketRoom(userId, null);
    if (room.players.every((p) => p.isBot)) {
      room.players = [];
      room.hostId = "";
    } else if (room.hostId === userId) {
      const nextHuman = room.players.find((p) => !p.isBot);
      room.hostId = nextHuman?.userId ?? "";
    }
    if (room.players.length === 0 && !room.isPermanent) {
      this.rooms.delete(roomId);
      deleteRoomSnapshot(roomId);
      this.broadcastRoomsList();
      return { ok: true };
    }
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: `${player.username} xonani tark etdi.`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.recheckStartCountdown(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true };
  }
  toggleReady(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "lobby" && room.phase !== "countdown") {
      return { ok: false, error: "Tayyorlik holatini faqat lobbida o\u2018zgartirish mumkin." };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: "Siz bu xonada emassiz." };
    player.isReady = !player.isReady;
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }
  toggleStartVote(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "lobby" && room.phase !== "countdown") {
      return { ok: false, error: "O\u2018yin allaqachon boshlangan." };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: "Siz bu xonada emassiz." };
    if (room.players.length < room.minPlayers) {
      return {
        ok: false,
        error: `O\u2018yin boshlash uchun kamida ${room.minPlayers} ta o\u2018yinchi kerak (hozir: ${room.players.length}).`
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
  fillBotsForPractice(userId, roomId, targetCount = 6) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.hostId !== userId) {
      return { ok: false, error: "Faqat xona egasi mashq o\u2018yinchilarini qo\u2018sha oladi." };
    }
    if (room.phase !== "lobby" && room.phase !== "countdown") {
      return { ok: false, error: "Faqat lobbida qo\u2018shish mumkin." };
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
        userId: `bot-${crypto7.randomUUID().slice(0, 8)}`,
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
        lastChatText: "",
        lastSpokeAt: 0
      });
    }
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: "Mashq o\u2018yinchilari stolga qo\u2018shildi.",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.recheckStartCountdown(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }
  resetLobbyAfterMatch(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "ended") {
      return { ok: false, error: "O\u2018yin hali yakunlanmagan." };
    }
    if (room.hostId !== userId && !room.players.some((p) => p.userId === userId)) {
      return { ok: false, error: "Siz bu xonada emassiz." };
    }
    this.resetRoomToLobby(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }
  submitNightAction(userId, roomId, targetId, secondaryTargetId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "night") {
      return { ok: false, error: "Tungi harakat faqat tun bosqichida mumkin." };
    }
    const actor = room.players.find((p) => p.userId === userId);
    if (!actor || !actor.role) {
      return { ok: false, error: "O\u2018yinchi topilmadi." };
    }
    const enginePlayers = this.toEnginePlayers(room);
    const actorEngine = enginePlayers.find((p) => p.userId === userId);
    if (actor.role === "jurnalist" && targetId !== "none") {
      if (!secondaryTargetId || secondaryTargetId === targetId) {
        return { ok: false, error: "Jurnalist ikki xil tirik o\u2018yinchini tanlashi kerak." };
      }
      const validation2 = validateNightAction(actorEngine, targetId, enginePlayers, secondaryTargetId);
      if (!validation2.valid) {
        return { ok: false, error: validation2.reason || "Harakat ruxsat etilmagan." };
      }
      const encoded = `${targetId}|${secondaryTargetId}`;
      if (room.nightActions[userId] === encoded) {
        return { ok: true, room: this.buildSnapshot(room, userId) };
      }
      room.nightActions[userId] = encoded;
      room.nightSecondaryActions = {
        ...room.nightSecondaryActions ?? {},
        [userId]: secondaryTargetId
      };
      this.checkAndTriggerNightFastFinish(room);
      this.persistRoom(room);
      this.broadcastRoomState(roomId);
      return { ok: true, room: this.buildSnapshot(room, userId) };
    }
    const validation = validateNightAction(actorEngine, targetId, enginePlayers);
    if (!validation.valid) {
      return { ok: false, error: validation.reason || "Harakat ruxsat etilmagan." };
    }
    if (room.nightActions[userId] !== void 0 && room.nightActions[userId] === targetId) {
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
  toggleDiscussionReady(userId, roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "discussion") {
      return { ok: false, error: "Bu tugma faqat muhokama bosqichida ishlaydi." };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player || !player.isAlive) {
      return { ok: false, error: "Faqat tirik o\u2018yinchilar ovoz berishga o\u2018tishni tasdiqlay oladi." };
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
    const allHumansReady = aliveHumans.length > 0 && aliveHumans.every((p) => current.has(p.userId));
    const allAliveReady = aliveAll.length > 0 && aliveAll.every((p) => current.has(p.userId));
    if ((allAliveReady || allHumansReady) && !room.discussionFastFinishTriggered) {
      room.discussionReadyIds = aliveAll.map((p) => p.userId);
      room.discussionFastFinishTriggered = true;
      const deadline = Date.now() + DISCUSSION_FAST_FINISH_MS;
      room.phaseEndsAt = room.phaseEndsAt ? Math.min(room.phaseEndsAt, deadline) : deadline;
      const msg = "Barcha o\u2018yinchilar tayyor \u2014 5 soniyadan so\u2018ng ovoz berish boshlanadi!";
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto7.randomUUID(),
        roomId: room.id,
        channel: "system",
        userId: null,
        username: "Shahar Kengashi",
        avatarId: null,
        text: msg,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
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
  checkAndTriggerNightFastFinish(room, now = Date.now()) {
    if (room.phase !== "night") return false;
    if (room.nightFastFinishTriggered) return false;
    if (room.nightResolvedRound === room.round) return false;
    const allActed = areAllNightActionsCompleted(room.players, room.nightActions);
    if (!allActed) return false;
    room.nightFastFinishTriggered = true;
    const deadline = now + NIGHT_FAST_FINISH_MS;
    room.phaseEndsAt = room.phaseEndsAt ? Math.min(room.phaseEndsAt, deadline) : deadline;
    const msg = "Barcha tungi harakatlar yakunlandi \u2014 5 soniyadan so\u2018ng tong otadi!";
    this.pushEventLog(room, msg);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: msg,
      timestamp: new Date(now).toISOString()
    });
    this.trimMessages(room);
    return true;
  }
  submitDayVote(userId, roomId, targetId) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "voting") {
      return { ok: false, error: "Ovoz berish faqat ovoz berish bosqichida mumkin." };
    }
    const voter = room.players.find((p) => p.userId === userId);
    if (!voter || !voter.isAlive) {
      return { ok: false, error: "Faqat tirik o\u2018yinchilar ovoz bera oladi." };
    }
    if (room.dayVotes[userId] !== void 0) {
      return { ok: false, error: "Har bir o\u2018yinchi faqat bir marta ovoz bera oladi." };
    }
    if (targetId !== "none") {
      const target = room.players.find((p) => p.userId === targetId && p.isAlive);
      if (!target) {
        return { ok: false, error: "Nomzod tirik emas." };
      }
      if (room.votingRevote && room.votingCandidates && room.votingCandidates.length > 0 && !room.votingCandidates.includes(targetId)) {
        return { ok: false, error: "Qayta ovoz berishda faqat teng kelgan nomzodlarga ovoz bering." };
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
  submitConfirmVote(userId, roomId, choice) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.phase !== "confirm") {
      return { ok: false, error: "Tasdiqlash bosqichi faol emas." };
    }
    const voter = room.players.find((p) => p.userId === userId);
    if (!voter || !voter.isAlive) {
      return { ok: false, error: "Faqat tirik o\u2018yinchilar ovoz bera oladi." };
    }
    if (room.confirmVotes[userId] !== void 0) {
      return { ok: false, error: "Siz allaqachon tasdiqlash ovozini berdingiz." };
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
  submitLastWords(userId, roomId, text) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    const player = room.players.find((p) => p.userId === userId);
    if (!player || player.isAlive) {
      return { ok: false, error: "Faqat o\u2018yindan chiqqan o\u2018yinchi so\u2018nggi so\u2018zini yozishi mumkin." };
    }
    if (player.lastWords !== null) {
      return { ok: false, error: "So\u2018nggi so\u2018z allaqachon yuborilgan." };
    }
    const clean = text.trim().slice(0, 180);
    if (!clean) {
      return { ok: false, error: "Xabar bo\u2018sh bo\u2018lmasligi kerak." };
    }
    player.lastWords = clean;
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId,
      channel: "system",
      userId: player.userId,
      username: `${player.username} (So\u2018nggi so\u2018z)`,
      avatarId: player.avatarId,
      avatarUrl: player.avatarUrl,
      text: clean,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, room: this.buildSnapshot(room, userId) };
  }
  sendChatMessage(userId, roomId, text) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (room.spectators.has(userId)) {
      return { ok: false, error: "Tomoshabinlar suhbatga yozishi mumkin emas \u2014 kuzatish rejimi faol." };
    }
    const player = room.players.find((p) => p.userId === userId);
    if (!player) return { ok: false, error: "Siz bu xonada emassiz." };
    const dbUser = getUserById(userId);
    if (dbUser?.muted_until && Date.now() < dbUser.muted_until) {
      const minsLeft = Math.max(1, Math.ceil((dbUser.muted_until - Date.now()) / 6e4));
      return {
        ok: false,
        error: `Sizga suhbat cheklovi qo\u2018yilgan (${minsLeft} daqiqa qoldi).`
      };
    }
    const clean = text.trim().slice(0, 240);
    if (!clean) {
      return { ok: false, error: "Xabar bo\u2018sh bo\u2018lishi mumkin emas." };
    }
    const now = Date.now();
    if (now - player.lastChatAt < 1200) {
      return { ok: false, error: "Juda tez yozmoqdasiz. Biroz kuting." };
    }
    if (player.lastChatText === clean && now - player.lastChatAt < 8e3) {
      return { ok: false, error: "Bir xil xabarni takror yubormang." };
    }
    let channel = "lobby";
    if (room.phase === "lobby" || room.phase === "countdown" || room.phase === "ended") {
      channel = "lobby";
    } else if (!player.isAlive) {
      channel = "dead";
    } else if (room.phase === "night") {
      return { ok: false, error: "Tunda shahar uxlaydi \u2014 kunduzgi muhokamani kuting." };
    } else {
      channel = "day";
    }
    player.lastChatAt = now;
    player.lastChatText = clean;
    player.lastSpokeAt = now;
    const msg = {
      id: crypto7.randomUUID(),
      roomId,
      channel,
      userId: player.userId,
      username: player.username,
      avatarId: player.avatarId,
      avatarUrl: player.avatarUrl,
      text: clean,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    };
    room.messages.push(msg);
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(roomId);
    return { ok: true, message: msg };
  }
  adminCloseRoom(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return false;
    this.clearRoomVoice(roomId, "Xona administrator tomonidan yopildi.");
    const isPreStart = room.phase === "lobby" || room.phase === "countdown";
    const refundRes = refundAllRoomEscrows(roomId, {
      reason: "Xona administrator tomonidan yopildi \u2014 kirish to\u2018lovi qaytarildi",
      respectCancelSetting: !isPreStart
    });
    for (const uid of refundRes.refundedUsers) {
      this.syncUserProfile(uid);
    }
    if (room.isPermanent) {
      this.resetRoomToLobby(room);
      room.players = [];
      room.hostId = "";
      this.persistRoom(room);
    } else {
      this.rooms.delete(roomId);
      deleteRoomSnapshot(roomId);
    }
    this.broadcastRoomsList();
    return true;
  }
  adminCreateRoom(params) {
    const cleanName = params.name.trim().slice(0, 36);
    if (cleanName.length < 3) {
      return { ok: false, error: "Xona nomi kamida 3 ta belgi bo\u2018lsin." };
    }
    const maxPlayers = Math.min(15, Math.max(6, Math.trunc(Number(params.maxPlayers) || 10)));
    const roomType = params.roomType === "private" ? "private" : "random";
    const isPrivate = roomType === "private";
    const isPermanent = Boolean(params.isPermanent);
    const roomId = crypto7.randomUUID().slice(0, 8);
    let code = "";
    if (isPrivate) {
      code = String(crypto7.randomInt(1e3, 9999));
      while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
        code = String(crypto7.randomInt(1e3, 9999));
      }
    }
    const room = {
      id: roomId,
      attemptId: crypto7.randomUUID(),
      code,
      inviteToken: generateRoomInviteToken(),
      allowSpectators: true,
      roomType,
      name: cleanName,
      hostId: "",
      maxPlayers,
      minPlayers: 6,
      isPrivate,
      isPermanent,
      createdAt: (/* @__PURE__ */ new Date()).toISOString(),
      phase: "lobby",
      round: 0,
      matchId: null,
      matchStartedAt: null,
      phaseEndsAt: null,
      countdownEndsAt: null,
      activeProtections: {},
      usedProtectionUsers: [],
      players: [],
      spectators: /* @__PURE__ */ new Map(),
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
          id: crypto7.randomUUID(),
          roomId,
          channel: "system",
          userId: null,
          username: "Shahar Kengashi",
          avatarId: null,
          text: `Administrator \xAB${cleanName}\xBB xonasini ochdi (${maxPlayers} o\u2018rin).`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        }
      ],
      eventLog: []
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
        hostUsername: "Administrator",
        playerCount: 0,
        maxPlayers: room.maxPlayers,
        spectatorCount: 0,
        isPrivate: room.isPrivate,
        mode: "classic",
        phase: room.phase,
        round: room.round,
        entryFee: getHeartEconomySettings().entryFeeHearts,
        createdAt: room.createdAt
      }
    };
  }
  adminUpdateRoom(roomId, params) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (params.name !== void 0) {
      const cleanName = params.name.trim().slice(0, 36);
      if (cleanName.length < 3) {
        return { ok: false, error: "Xona nomi kamida 3 ta belgi bo\u2018lsin." };
      }
      room.name = cleanName;
    }
    if (params.maxPlayers !== void 0) {
      const nextMax = Math.min(15, Math.max(6, Math.trunc(Number(params.maxPlayers))));
      if (nextMax < room.players.length) {
        return {
          ok: false,
          error: `Hozir xonada ${room.players.length} ta o\u2018yinchi bor \u2014 sig\u2018imni undan kamaytira olmaysiz.`
        };
      }
      room.maxPlayers = nextMax;
    }
    if (params.isPrivate !== void 0) {
      room.isPrivate = Boolean(params.isPrivate);
      room.roomType = room.isPrivate ? "private" : "random";
      if (room.isPrivate && !room.code) {
        let code = String(crypto7.randomInt(1e3, 9999));
        while (Array.from(this.rooms.values()).some((r) => r.code === code)) {
          code = String(crypto7.randomInt(1e3, 9999));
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
        hostUsername: host?.username ?? "Administrator",
        playerCount: room.players.length,
        maxPlayers: room.maxPlayers,
        spectatorCount: room.spectators.size,
        isPrivate: room.isPrivate,
        mode: "classic",
        phase: room.phase,
        round: room.round,
        entryFee: getHeartEconomySettings().entryFeeHearts,
        createdAt: room.createdAt
      }
    };
  }
  pushEventLog(room, text) {
    room.eventLog.push({
      id: crypto7.randomUUID(),
      round: room.round,
      phase: room.phase,
      text,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    if (room.eventLog.length > 80) {
      room.eventLog = room.eventLog.slice(-80);
    }
  }
  recheckStartCountdown(room) {
    if (room.phase !== "lobby" && room.phase !== "countdown") return null;
    const voteCount = room.players.filter((p) => p.hasVotedStart).length;
    const evalRes = evaluateStartVotes(room.players.length, voteCount, room.minPlayers);
    if (evalRes === "waiting") {
      room.phase = "lobby";
      room.countdownEndsAt = null;
      return { ok: true };
    }
    if (evalRes === "countdown") {
      if (room.phase !== "countdown") {
        room.phase = "countdown";
        room.countdownEndsAt = Date.now() + START_COUNTDOWN_MS;
        room.messages.push({
          id: crypto7.randomUUID(),
          roomId: room.id,
          channel: "system",
          userId: null,
          username: "Shahar Kengashi",
          avatarId: null,
          text: "Ko\u2018pchilik Boshlash tugmasini bosdi \u2014 10 soniyalik sanoq boshlandi!",
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        });
        this.trimMessages(room);
      }
      return { ok: true };
    }
    return this.beginMatch(room);
  }
  beginMatch(room) {
    if (room.players.length < room.minPlayers) {
      room.phase = "lobby";
      room.countdownEndsAt = null;
      return { ok: false, error: "O\u2018yinchi yetarli emas." };
    }
    const matchId = crypto7.randomUUID();
    const attemptId = this.ensureAttemptId(room);
    const humanPlayers = room.players.filter((p) => !p.isBot);
    const chargedFees = {};
    const newlyEscrowedUsers = [];
    for (const hp of humanPlayers) {
      const es = escrowRoomEntryFee({ roomId: room.id, attemptId, userId: hp.userId });
      if (!es.ok) {
        for (const uid of newlyEscrowedUsers) {
          refundRoomPlayerEscrow(room.id, attemptId, uid, "O\u2018yin boshlanmadi \u2014 qaytim");
          this.syncUserProfile(uid);
        }
        room.phase = "lobby";
        room.countdownEndsAt = null;
        room.messages.push({
          id: crypto7.randomUUID(),
          roomId: room.id,
          channel: "system",
          userId: null,
          username: "Shahar Kengashi",
          avatarId: null,
          text: `${hp.username}: ${es.error}`,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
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
    settleRoomEscrowsForMatchStart(room.id, attemptId);
    const boostedUserIds = room.players.filter((p) => !p.isBot && getUserItemCount(p.userId, "active_role") > 0).map((p) => p.userId);
    const allPlayerIds = room.players.map((p) => p.userId);
    let assigned;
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
          roomId: room.id
        });
        if (res.ok) {
          createNotification(
            uid,
            "info",
            "Faol rol ishga tushdi",
            `\xAB${room.name}\xBB xonasida sumkangizdagi 1 dona Faol rol ishlatildi \u2014 sizga maxsus rol berildi.`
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
    room.matchStartedAt = (/* @__PURE__ */ new Date()).toISOString();
    room.round = 1;
    room.phase = "night";
    room.countdownEndsAt = null;
    const nightDurationMs = getPlatformNumericConfig("night_duration_sec", 60) * 1e3;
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
    this.pushEventLog(room, `O\u2018yin boshlandi (${room.players.length} ishtirokchi). 1-tun.`);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: "1-tun boshlandi. Rollar server tomonidan maxfiy tarqatildi \u2014 shahar uyquga ketdi.",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.scheduleBotNightActions(room);
    this.checkAndTriggerNightFastFinish(room);
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(room.id);
    return { ok: true };
  }
  tick() {
    const now = Date.now();
    for (const room of this.rooms.values()) {
      if (room.phase === "countdown" && room.countdownEndsAt && now >= room.countdownEndsAt) {
        const res = this.beginMatch(room);
        if (!res.ok) {
          this.broadcastRoomState(room.id);
        }
        continue;
      }
      if (!room.phaseEndsAt || now < room.phaseEndsAt) continue;
      if (room.phase === "night") {
        this.transitionNightToMorning(room);
      } else if (room.phase === "morning") {
        this.transitionMorningToDiscussion(room);
      } else if (room.phase === "discussion") {
        this.transitionDiscussionToVoting(room);
      } else if (room.phase === "voting") {
        this.transitionVotingToConfirmOrNight(room);
      } else if (room.phase === "confirm") {
        this.transitionConfirmToNight(room);
      }
    }
  }
  transitionNightToMorning(room) {
    if (room.phase !== "night" || room.nightResolvedRound === room.round) {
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
        p.eliminationReason = "killed";
      }
    }
    const doktor = room.players.find((p) => p.role === "doktor");
    if (doktor) doktor.lastHealTargetId = resolution.nextLastHealTargetId;
    const mashuqa = room.players.find((p) => p.role === "mashuqa");
    if (mashuqa) mashuqa.lastBlockTargetId = resolution.nextLastBlockTargetId;
    const tansoqchi = room.players.find((p) => p.role === "tansoqchi");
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
        wasBlocked: true
      };
    }
    if (resolution.veteranAlertUserId) {
      const killedNames = resolution.veteranKilledIds.map((id) => room.players.find((p) => p.userId === id)?.username).filter((n) => Boolean(n));
      const existing = room.privateFeedbackByUser[resolution.veteranAlertUserId] || {};
      room.privateFeedbackByUser[resolution.veteranAlertUserId] = {
        ...existing,
        veteranKills: killedNames
      };
    }
    if (resolution.bodyguardSaved && resolution.guardedPlayerId) {
      const existing = room.privateFeedbackByUser[resolution.guardedPlayerId] || {};
      room.privateFeedbackByUser[resolution.guardedPlayerId] = {
        ...existing,
        bodyguardSaved: true
      };
    }
    if (resolution.bodyguardSacrificedId) {
      const existing = room.privateFeedbackByUser[resolution.bodyguardSacrificedId] || {};
      room.privateFeedbackByUser[resolution.bodyguardSacrificedId] = {
        ...existing,
        bodyguardSacrificed: true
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
          sameTeam: resolution.journalistCheck.sameTeam
        }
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
          isMafia: resolution.komissarCheck.isMafia
        }
      };
      if (resolution.komissarBlockedByDocuments && room.matchId) {
        const spoofedTargetId = resolution.komissarCheck.targetId;
        const docConsumed = consumeDocumentsItemOnCheck({
          userId: spoofedTargetId,
          matchId: room.matchId,
          roomId: room.id,
          round: room.round
        });
        if (docConsumed.ok) {
          const targetFb = room.privateFeedbackByUser[spoofedTargetId] || {};
          room.privateFeedbackByUser[spoofedTargetId] = {
            ...targetFb,
            documentsUsed: true
          };
        }
      }
    }
    if (resolution.savedByDoctor && resolution.healedPlayerId) {
      const existing = room.privateFeedbackByUser[resolution.healedPlayerId] || {};
      room.privateFeedbackByUser[resolution.healedPlayerId] = {
        ...existing,
        wasSaved: true
      };
    }
    const savedByProtection = resolution.protectionSavedIds || [];
    for (const savedUid of savedByProtection) {
      const existing = room.privateFeedbackByUser[savedUid] || {};
      room.privateFeedbackByUser[savedUid] = {
        ...existing,
        protectionSaved: true
      };
      if (room.matchId) {
        markProtectionUsedResult({
          userId: savedUid,
          matchId: room.matchId,
          round: room.round,
          savedFrom: "night_attack"
        });
      }
    }
    for (const p of room.players) {
      p.hasProtectionActive = false;
    }
    room.activeProtections = {};
    let message = "Tong otdi. Tunda hech kim halok bo\u2018lmadi.";
    if (resolution.deaths.length > 0) {
      const names = resolution.deaths.map((d) => `${d.username} (${getRoleName(d.role)})`).join(", ");
      message = `Tong otdi. Tunda halok bo\u2018lganlar: ${names}.`;
      if (savedByProtection.length > 0) {
        message += " Bir o\u2018yinchining Himoyasi tungi hujumni qaytardi!";
      }
    } else if (resolution.savedByDoctor && savedByProtection.length > 0) {
      message = "Tong otdi. Doktor va shaxsiy Himoya tungi hujumlarni qaytardi!";
    } else if (resolution.savedByDoctor) {
      message = "Tong otdi. Doktor o\u2018z vaqtida yetib kelib bir hayotni saqlab qoldi!";
    } else if (savedByProtection.length > 0) {
      message = savedByProtection.length > 1 ? "Tong otdi. Himoya buyumlari tungi hujumlarni qaytardi!" : "Tong otdi. Bir o\u2018yinchining Himoyasi tungi hujumni qaytardi!";
    }
    room.morningReport = {
      round: room.round,
      deaths: resolution.deaths,
      savedByDoctor: resolution.savedByDoctor,
      message
    };
    this.pushEventLog(room, message);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: message,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    if (this.checkAndFinishMatch(room)) return;
    room.phase = "morning";
    room.phaseEndsAt = Date.now() + MORNING_DURATION_MS;
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }
  transitionMorningToDiscussion(room) {
    room.phase = "discussion";
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.phaseEndsAt = Date.now() + DISCUSSION_DURATION_MS;
    this.pushEventLog(room, `${room.round}-kun muhokamasi boshlandi.`);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: `${room.round}-kun muhokamasi boshlandi (60 soniya). Tayyor bo\u2018lsangiz qizil tugmani bosing.`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }
  transitionDiscussionToVoting(room) {
    room.phase = "voting";
    room.discussionReadyIds = [];
    room.discussionFastFinishTriggered = false;
    room.votingRevote = false;
    room.votingCandidates = [];
    room.dayVotes = {};
    room.phaseEndsAt = Date.now() + VOTING_DURATION_MS;
    this.pushEventLog(room, `${room.round}-kun ovoz berish bosqichi boshlandi.`);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: "Ovoz berish boshlandi. Gumondorni tanlang yoki \xABHech kim\xBBga bering.",
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.scheduleBotDayVotes(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }
  getDayVoteWeights(room) {
    const weights = {};
    for (const p of room.players) {
      if (p.isAlive && p.role === "mer") {
        weights[p.userId] = 2;
      }
    }
    return weights;
  }
  transitionVotingToConfirmOrNight(room) {
    const aliveIds = room.players.filter((p) => p.isAlive).map((p) => p.userId);
    const voteWeights = this.getDayVoteWeights(room);
    const voteRes = resolveDayVoting(aliveIds, room.dayVotes, {
      voteWeights,
      allowedCandidateIds: room.votingRevote ? room.votingCandidates : void 0
    });
    if (!voteRes.topCandidateId) {
      if (voteRes.isTie && voteRes.tiedCandidateIds.length > 1 && !room.votingRevote) {
        room.votingRevote = true;
        room.votingCandidates = voteRes.tiedCandidateIds;
        room.dayVotes = {};
        room.phaseEndsAt = Date.now() + VOTING_REVOTE_DURATION_MS;
        const names = voteRes.tiedCandidateIds.map((id) => room.players.find((p) => p.userId === id)?.username ?? "").filter(Boolean).join(", ");
        const msg3 = `Ovozlar teng keldi (${names})! Qayta ovoz berish boshlandi (30 soniya).`;
        this.pushEventLog(room, msg3);
        room.messages.push({
          id: crypto7.randomUUID(),
          roomId: room.id,
          channel: "system",
          userId: null,
          username: "Shahar Kengashi",
          avatarId: null,
          text: msg3,
          timestamp: (/* @__PURE__ */ new Date()).toISOString()
        });
        this.trimMessages(room);
        this.scheduleBotDayVotes(room);
        this.persistRoom(room);
        this.broadcastRoomState(room.id);
        return;
      }
      room.votingRevote = false;
      room.votingCandidates = [];
      const msg2 = voteRes.isTie ? "Qayta ovoz berishda ham tenglik \u2014 bugun hech kim chiqarilmadi." : "Yetarli ovoz to\u2018planmadi \u2014 hech kim chiqarilmadi.";
      this.pushEventLog(room, msg2);
      room.messages.push({
        id: crypto7.randomUUID(),
        roomId: room.id,
        channel: "system",
        userId: null,
        username: "Shahar Kengashi",
        avatarId: null,
        text: msg2,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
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
    room.phase = "confirm";
    room.phaseEndsAt = Date.now() + CONFIRM_DURATION_MS;
    const msg = `Nomzod: ${candidate?.username ?? "Noma\u2019lum"}. Chiqarishni tasdiqlaysizmi? (20 soniya)`;
    this.pushEventLog(room, msg);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: msg,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.scheduleBotConfirmVotes(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }
  transitionConfirmToNight(room) {
    const aliveIds = room.players.filter((p) => p.isAlive).map((p) => p.userId);
    const confirmRes = resolveConfirmationVote(aliveIds, room.confirmVotes);
    const candidate = room.players.find((p) => p.userId === room.confirmCandidateId);
    if (confirmRes.eliminated && candidate) {
      candidate.isAlive = false;
      candidate.eliminationReason = "exiled";
      const msg = `${candidate.username} shahar qarori bilan chiqarildi (${confirmRes.yesCount} Ha / ${confirmRes.noCount} Yo\u2018q). Roli: ${candidate.role ? getRoleName(candidate.role) : ""}.`;
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto7.randomUUID(),
        roomId: room.id,
        channel: "system",
        userId: null,
        username: "Shahar Kengashi",
        avatarId: null,
        text: msg,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    } else {
      const msg = `${candidate?.username ?? "Nomzod"} oqlandi (${confirmRes.yesCount} Ha / ${confirmRes.noCount} Yo\u2018q).`;
      this.pushEventLog(room, msg);
      room.messages.push({
        id: crypto7.randomUUID(),
        roomId: room.id,
        channel: "system",
        userId: null,
        username: "Shahar Kengashi",
        avatarId: null,
        text: msg,
        timestamp: (/* @__PURE__ */ new Date()).toISOString()
      });
    }
    this.trimMessages(room);
    if (this.checkAndFinishMatch(room)) return;
    this.advanceToNextNight(room);
  }
  advanceToNextNight(room) {
    room.round += 1;
    room.phase = "night";
    const nightDurationMs = getPlatformNumericConfig("night_duration_sec", 60) * 1e3;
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
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: `${room.round}-tun boshlandi. Tungi rollar harakatga tushdi.`,
      timestamp: (/* @__PURE__ */ new Date()).toISOString()
    });
    this.trimMessages(room);
    this.scheduleBotNightActions(room);
    this.checkAndTriggerNightFastFinish(room);
    this.persistRoom(room);
    this.broadcastRoomState(room.id);
  }
  checkAndFinishMatch(room) {
    const validPlayers = room.players.filter((p) => p.role !== null).map((p) => ({ role: p.role, isAlive: p.isAlive }));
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
      configuredEntryFeeHearts: economy.entryFeeHearts
    });
    const rewardMap = new Map(rewards.map((r) => [r.userId, r]));
    const endedAt = (/* @__PURE__ */ new Date()).toISOString();
    let levelUps = [];
    if (room.matchId) {
      const rec = recordCompletedMatch({
        matchId: room.matchId,
        roomName: room.name,
        winnerTeam: winner,
        playerCount: room.players.length,
        startedAt: room.matchStartedAt || endedAt,
        endedAt,
        outcomes: room.players.map((p) => {
          const rw = rewardMap.get(p.userId);
          return {
            userId: p.userId,
            isBot: p.isBot,
            role: p.role || "aholi",
            isWinner: rw.isWinner,
            survived: rw.survived,
            forfeited: rw.forfeited,
            entryFeePaid: p.entryFeePaid,
            heartsDelta: rw.heartsDelta,
            ratingDelta: rw.ratingDelta,
            expDelta: rw.expDelta
          };
        })
      });
      levelUps = rec.levelUps;
    }
    room.phase = "ended";
    room.phaseEndsAt = null;
    room.winnerTeam = winner;
    room.matchSummary = room.players.map((p) => {
      const rw = rewardMap.get(p.userId);
      return {
        userId: p.userId,
        username: p.username,
        role: p.role || "aholi",
        isWinner: rw.isWinner,
        survived: rw.survived,
        forfeited: rw.forfeited,
        heartsDelta: rw.heartsDelta,
        ratingDelta: rw.ratingDelta,
        expDelta: rw.expDelta
      };
    });
    for (const lu of levelUps) {
      this.emitLevelUp(lu);
    }
    const winnerTitle = winner === "town" ? "Tinch aholi g\u2018alaba qozondi!" : winner === "mafia" ? "Mafia shaharni egalladi!" : winner === "manyak" ? "Manyak yakka g\u2018alaba qozondi!" : "O\u2018yin durang bilan yakunlandi!";
    this.pushEventLog(room, winnerTitle);
    room.messages.push({
      id: crypto7.randomUUID(),
      roomId: room.id,
      channel: "system",
      userId: null,
      username: "Shahar Kengashi",
      avatarId: null,
      text: winnerTitle,
      timestamp: endedAt
    });
    this.trimMessages(room);
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === room.id) {
        const dbUser = getUserById(client.userId);
        if (dbUser) {
          this.safeSend(ws, JSON.stringify({ type: "profile:sync", userId: dbUser.id }));
        }
      }
    }
    this.persistRoom(room);
    this.broadcastRoomsList();
    this.broadcastRoomState(room.id);
    return true;
  }
  resetRoomToLobby(room) {
    const oldRefunds = refundAllRoomEscrows(room.id, {
      reason: "Oldingi yig\u2018ilish yakunlandi \u2014 qaytim"
    });
    for (const uid of oldRefunds.refundedUsers) {
      this.syncUserProfile(uid);
    }
    const nextAttemptId = crypto7.randomUUID();
    room.attemptId = nextAttemptId;
    room.phase = "lobby";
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
    const kept = [];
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
        userId: p.userId
      });
      if (!es.ok) {
        this.updateUserSocketRoom(p.userId, null);
        createNotification(p.userId, "info", "Yangi partiyaga kirish", es.error);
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
      room.hostId = nextHost?.userId ?? "";
    }
  }
  scheduleBotNightActions(room) {
    const aliveBots = room.players.filter(
      (p) => p.isBot && p.isAlive && p.role && hasNightAction(p.role)
    );
    if (aliveBots.length === 0) return;
    const enginePlayers = this.toEnginePlayers(room);
    for (const bot of aliveBots) {
      const botEngine = enginePlayers.find((e) => e.userId === bot.userId);
      if (bot.role === "veteran") {
        const alerts = bot.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS;
        room.nightActions[bot.userId] = alerts > 0 && secureRandomFloat() > 0.45 ? bot.userId : "none";
        continue;
      }
      if (bot.role === "jurnalist") {
        const validOthers = enginePlayers.filter(
          (target) => target.isAlive && target.userId !== bot.userId
        );
        if (validOthers.length >= 2) {
          const iA = crypto7.randomInt(0, validOthers.length);
          const pickA = validOthers[iA];
          const remaining = validOthers.filter((x) => x.userId !== pickA.userId);
          const pickB = remaining[crypto7.randomInt(0, remaining.length)];
          room.nightActions[bot.userId] = `${pickA.userId}|${pickB.userId}`;
          room.nightSecondaryActions = {
            ...room.nightSecondaryActions ?? {},
            [bot.userId]: pickB.userId
          };
        } else {
          room.nightActions[bot.userId] = "none";
        }
        continue;
      }
      const candidates = enginePlayers.filter((target) => {
        if (!target.isAlive) return false;
        return validateNightAction(botEngine, target.userId, enginePlayers).valid;
      });
      if (candidates.length > 0) {
        const pick = candidates[crypto7.randomInt(0, candidates.length)];
        room.nightActions[bot.userId] = pick.userId;
      } else {
        room.nightActions[bot.userId] = "none";
      }
    }
  }
  scheduleBotDayVotes(room) {
    const alive = room.players.filter((p) => p.isAlive);
    const pool = room.votingRevote && room.votingCandidates && room.votingCandidates.length > 0 ? alive.filter((p) => room.votingCandidates.includes(p.userId)) : alive;
    for (const bot of alive) {
      if (!bot.isBot) continue;
      const others = pool.filter((p) => p.userId !== bot.userId);
      if (others.length > 0 && secureRandomFloat() > 0.15) {
        const pick = others[crypto7.randomInt(0, others.length)];
        room.dayVotes[bot.userId] = pick.userId;
      } else {
        room.dayVotes[bot.userId] = "none";
      }
    }
  }
  scheduleBotConfirmVotes(room) {
    const aliveBots = room.players.filter((p) => p.isBot && p.isAlive);
    for (const bot of aliveBots) {
      if (bot.userId === room.confirmCandidateId) {
        room.confirmVotes[bot.userId] = "no";
      } else {
        room.confirmVotes[bot.userId] = secureRandomFloat() > 0.35 ? "yes" : "no";
      }
    }
  }
  toEnginePlayers(room) {
    return room.players.map((p) => ({
      userId: p.userId,
      username: p.username,
      role: p.role || "aholi",
      isAlive: p.isAlive,
      forfeited: p.hasForfeited,
      entryFeePaid: p.entryFeePaid,
      lastHealTargetId: p.lastHealTargetId,
      lastBlockTargetId: p.lastBlockTargetId,
      lastGuardTargetId: p.lastGuardTargetId ?? null,
      veteranAlertsLeft: p.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS,
      hasProtectionActive: Boolean(p.hasProtectionActive || room.activeProtections?.[p.userId]),
      hasFalseDocuments: !p.isBot && p.role !== null && isMafiaRole(p.role) && getUserItemCount(p.userId, "documents") > 0
    }));
  }
  buildSnapshot(room, viewerId) {
    this.dedupeRoomPlayers(room);
    const viewer = room.players.find((p) => p.userId === viewerId);
    const isSpectator = !viewer && room.spectators.has(viewerId);
    const viewerIsMafia = !isSpectator && viewer?.role ? isMafiaRole(viewer.role) : false;
    const voteWeights = this.getDayVoteWeights(room);
    const voteCounts = {};
    for (const [voterId, target] of Object.entries(room.dayVotes)) {
      if (target !== "none") {
        const w = voteWeights[voterId] ?? 1;
        voteCounts[target] = (voteCounts[target] ?? 0) + w;
      }
    }
    const now = Date.now();
    const levels = getLevelConfigsFromDb();
    const vipFlags = getVipFeatureFlagsFromDb();
    const publicPlayers = room.players.slice().sort((a, b) => a.seatIndex - b.seatIndex).map((p) => {
      const reveal = room.phase === "ended" || !p.isAlive || !isSpectator && p.userId === viewerId || viewerIsMafia && p.role !== null && isMafiaRole(p.role);
      let level;
      let levelTitle;
      let isVip = false;
      let vipTier = null;
      let cosmetics;
      if (!p.isBot) {
        const dbUser = getUserById(p.userId);
        if (dbUser) {
          isVip = expireUserVipIfNeededSync(dbUser);
          const expSum = resolveLevelFromExp(dbUser.exp ?? 0, levels);
          level = expSum.level;
          levelTitle = expSum.title;
          vipTier = isVip ? dbUser.vip_tier || "gold" : null;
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
        verifiedClean: !isSpectator && viewer?.role === "komissar" && Boolean(room.komissarCleanIdsByUser?.[viewerId]?.includes(p.userId)),
        voteCount: voteCounts[p.userId] ?? 0,
        hasVotedDay: room.dayVotes[p.userId] !== void 0,
        confirmChoice: room.confirmVotes[p.userId] ?? null,
        lastWords: p.lastWords,
        level,
        levelTitle,
        isVip,
        vipTier,
        cosmetics
      };
    });
    const visibleMessages = room.messages.filter((m) => {
      if (m.channel !== "dead") return true;
      return (!isSpectator && viewer ? !viewer.isAlive : false) || room.phase === "ended";
    });
    const roomType = room.roomType ?? (room.isPrivate ? "private" : "random");
    const canSeeCode = roomType === "private" && !isSpectator && Boolean(room.code);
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
      mode: "classic",
      phase: room.phase,
      round: room.round,
      phaseEndsAt: room.phaseEndsAt,
      countdownEndsAt: room.countdownEndsAt,
      nightFastFinishing: room.phase === "night" && Boolean(room.nightFastFinishTriggered),
      nightDurationSec: getPlatformNumericConfig("night_duration_sec", 60),
      discussionDurationSec: DISCUSSION_DURATION_MS / 1e3,
      discussionReadyIds: room.phase === "discussion" ? room.discussionReadyIds ?? [] : [],
      discussionFastFinishing: room.phase === "discussion" && Boolean(room.discussionFastFinishTriggered),
      votingRevote: room.phase === "voting" && Boolean(room.votingRevote),
      votingCandidates: room.phase === "voting" ? room.votingCandidates ?? [] : [],
      myVeteranAlertsLeft: !isSpectator && viewer?.role === "veteran" ? viewer.veteranAlertsLeft ?? VETERAN_INITIAL_ALERTS : void 0,
      myLastGuardTarget: isSpectator ? null : viewer?.lastGuardTargetId ?? null,
      serverNow: now,
      players: publicPlayers,
      myRole: isSpectator ? null : viewer?.role ?? null,
      myEffectiveRole: isSpectator ? null : viewer?.role ?? null,
      myActionTarget: isSpectator ? null : room.nightActions[viewerId]?.includes("|") ? room.nightActions[viewerId].split("|")[0] : room.nightActions[viewerId] ?? null,
      mySecondaryTarget: isSpectator ? null : room.nightSecondaryActions?.[viewerId] ?? (room.nightActions[viewerId]?.includes("|") ? room.nightActions[viewerId].split("|")[1] : null),
      myLastHealTarget: isSpectator ? null : viewer?.lastHealTargetId ?? null,
      myLastBlockTarget: isSpectator ? null : viewer?.lastBlockTargetId ?? null,
      myVoteTarget: isSpectator ? null : room.dayVotes[viewerId] ?? null,
      myConfirmVote: isSpectator ? null : room.confirmVotes[viewerId] ?? null,
      confirmCandidateId: room.confirmCandidateId,
      morningReport: room.morningReport,
      privateFeedback: isSpectator ? null : room.privateFeedbackByUser[viewerId] ?? null,
      winnerTeam: room.winnerTeam,
      matchSummary: room.matchSummary,
      myProtectionActive: isSpectator ? false : Boolean(viewer?.hasProtectionActive || room.activeProtections?.[viewerId]),
      myProtectionUsedThisMatch: isSpectator ? false : Boolean(room.usedProtectionUsers?.includes(viewerId)),
      myProtectionCount: isSpectator || !viewer || viewer.isBot ? 0 : getUserProtectionCount(viewerId),
      allowSpectators: room.allowSpectators !== false,
      hasInviteLink: Boolean(room.inviteToken),
      messages: visibleMessages,
      eventLog: room.eventLog
    };
  }
  trimMessages(room) {
    if (room.messages.length > 120) {
      room.messages = room.messages.slice(-120);
    }
  }
  updateUserSocketRoom(userId, roomId) {
    for (const [, client] of this.clients.entries()) {
      if (client.userId === userId) {
        client.roomId = roomId;
      }
    }
  }
  sendRoomsListToSocket(ws) {
    if (ws.readyState !== ws.OPEN) return;
    this.safeSend(ws, JSON.stringify({ type: "rooms:list", rooms: this.listRooms() }));
  }
  broadcastRoomsList() {
    const payload = JSON.stringify({ type: "rooms:list", rooms: this.listRooms() });
    for (const ws of this.clients.keys()) {
      this.safeSend(ws, payload);
    }
  }
  sendRoomStateToSocket(ws, room, userId) {
    if (ws.readyState !== ws.OPEN) return;
    this.safeSend(
      ws,
      JSON.stringify({
        type: "room:state",
        room: this.buildSnapshot(room, userId)
      })
    );
  }
  broadcastRoomState(roomId) {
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
  getUserVoicePermission(room, userId) {
    const seat = room.players.find((p) => p.userId === userId && !p.hasForfeited);
    const isSpectator = !seat && room.spectators.has(userId);
    const dbUser = seat && !seat.isBot ? getUserById(userId) : null;
    const isMutedByAdmin = Boolean(dbUser?.muted_until && dbUser.muted_until > Date.now());
    return evaluateVoicePermission({
      phase: room.phase,
      isSeated: Boolean(seat),
      isAlive: Boolean(seat?.isAlive),
      isSpectator,
      isMutedByAdmin
    });
  }
  getVoiceRoomMap(roomId) {
    let map = this.voiceParticipants.get(roomId);
    if (!map) {
      map = /* @__PURE__ */ new Map();
      this.voiceParticipants.set(roomId, map);
    }
    return map;
  }
  sendToUserInRoom(roomId, targetUserId, payload) {
    const raw = JSON.stringify(payload);
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === roomId && client.userId === targetUserId) {
        this.safeSend(ws, raw);
      }
    }
  }
  broadcastVoiceState(roomId) {
    const room = this.rooms.get(roomId);
    if (!room) return;
    const map = this.voiceParticipants.get(roomId);
    const peers = map ? Array.from(map.entries()).map(([userId, st]) => ({
      userId,
      micOn: st.micOn,
      speaking: st.speaking,
      level: st.level
    })) : [];
    const payload = JSON.stringify({
      type: "voice:peers-state",
      roomId,
      peers
    });
    for (const [ws, client] of this.clients.entries()) {
      if (client.roomId === roomId) {
        this.safeSend(ws, payload);
      }
    }
  }
  removeUserFromVoice(roomId, userId, reason) {
    const map = this.voiceParticipants.get(roomId);
    if (!map || !map.has(userId)) return;
    map.delete(userId);
    this.sendToUserInRoom(roomId, userId, {
      type: "voice:force-disconnect",
      roomId,
      reason
    });
    for (const peerId of map.keys()) {
      this.sendToUserInRoom(roomId, peerId, {
        type: "voice:peer-left",
        roomId,
        userId
      });
    }
    this.broadcastVoiceState(roomId);
  }
  clearRoomVoice(roomId, reason) {
    const map = this.voiceParticipants.get(roomId);
    if (!map || map.size === 0) return;
    const userIds = Array.from(map.keys());
    map.clear();
    for (const userId of userIds) {
      this.sendToUserInRoom(roomId, userId, {
        type: "voice:force-disconnect",
        roomId,
        reason
      });
    }
    this.broadcastVoiceState(roomId);
  }
  enforceRoomVoiceEligibility(room) {
    const map = this.voiceParticipants.get(room.id);
    if (!map || map.size === 0) return;
    for (const userId of Array.from(map.keys())) {
      const perm = this.getUserVoicePermission(room, userId);
      if (!perm.allowed) {
        this.removeUserFromVoice(room.id, userId, perm.reason || "Ovozli kanal yopildi.");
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
  handleVoiceJoin(ws, userId, roomId) {
    const client = this.clients.get(ws);
    if (!client || client.userId !== userId || client.roomId !== roomId) {
      return { ok: false, error: "Siz ushbu xonaga ulanmagansiz." };
    }
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    const perm = this.getUserVoicePermission(room, userId);
    if (!perm.allowed) {
      return { ok: false, error: perm.reason || "Ovozli chat ruxsat etilmagan." };
    }
    const map = this.getVoiceRoomMap(roomId);
    const existingPeers = Array.from(map.keys()).filter((id) => id !== userId);
    map.set(userId, {
      micOn: false,
      speaking: false,
      level: 0,
      updatedAt: Date.now()
    });
    this.safeSend(
      ws,
      JSON.stringify({
        type: "voice:peers",
        roomId,
        peers: existingPeers,
        canSpeak: perm.canSpeak
      })
    );
    for (const peerId of existingPeers) {
      this.sendToUserInRoom(roomId, peerId, {
        type: "voice:peer-joined",
        roomId,
        userId
      });
    }
    this.broadcastVoiceState(roomId);
    return { ok: true };
  }
  handleVoiceLeave(userId, roomId) {
    this.removeUserFromVoice(roomId, userId, "Ovozli chatdan chiqildi");
  }
  handleVoiceStateUpdate(userId, roomId, payload) {
    const room = this.rooms.get(roomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    const map = this.voiceParticipants.get(roomId);
    const entry = map?.get(userId);
    if (!entry) return { ok: false, error: "Avval ovozli kanalga ulaning." };
    const now = Date.now();
    if (now - entry.updatedAt < 90) {
      return { ok: true };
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
  handleVoiceSignal(ws, senderUserId, requestedRoomId, toUserId, kind, payload) {
    const senderClient = this.clients.get(ws);
    if (!senderClient || senderClient.userId !== senderUserId) {
      return { ok: false, error: "Sessiya tasdiqlanmadi." };
    }
    const room = this.rooms.get(requestedRoomId);
    if (!room) return { ok: false, error: "Xona topilmadi." };
    if (!toUserId || toUserId === senderUserId) {
      return { ok: false, error: "Noto\u2018g\u2018ri qabul qiluvchi." };
    }
    const voiceMap = this.voiceParticipants.get(requestedRoomId);
    if (!voiceMap?.has(senderUserId) || !voiceMap?.has(toUserId)) {
      return { ok: false, error: "Ikki tomon ham ovozli kanalda bo\u2018lishi kerak." };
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
      payload
    });
    if (!check.ok) return check;
    this.sendToUserInRoom(requestedRoomId, toUserId, {
      type: `voice:${kind}`,
      roomId: requestedRoomId,
      fromUserId: senderUserId,
      payload
    });
    return { ok: true };
  }
};

// server/telegramBot.ts
import { Bot, InlineKeyboard, InputFile } from "grammy";
import crypto9 from "node:crypto";
import fs6 from "node:fs";
import path6 from "node:path";

// server/battle.ts
import crypto8 from "node:crypto";
import fs5 from "node:fs";
import path5 from "node:path";

// src/battle/giftRules.ts
var MYSTERY_BOX_OUTCOMES = [
  {
    id: "luck_300",
    probabilityPct: 40,
    points: 300,
    doubleDurationSec: 0,
    label: "+300 ball"
  },
  {
    id: "strong_550",
    probabilityPct: 30,
    points: 550,
    doubleDurationSec: 0,
    label: "+550 ball"
  },
  {
    id: "big_1000",
    probabilityPct: 15,
    points: 1e3,
    doubleDurationSec: 0,
    label: "+1 000 ball"
  },
  {
    id: "combo_bolt",
    probabilityPct: 10,
    points: 250,
    doubleDurationSec: 15,
    label: "\u26A1 15s 2\xD7 ball + 250 ball"
  },
  {
    id: "jackpot_2500",
    probabilityPct: 5,
    points: 2500,
    doubleDurationSec: 0,
    label: "\u{1F451} +2 500 ball (Jekpot)"
  }
];
function rollMysteryBoxOutcome(roll0To99) {
  const safeRoll = Math.max(0, Math.min(99, Math.trunc(roll0To99)));
  let cumulative = 0;
  for (const outcome of MYSTERY_BOX_OUTCOMES) {
    cumulative += outcome.probabilityPct;
    if (safeRoll < cumulative) {
      return outcome;
    }
  }
  return MYSTERY_BOX_OUTCOMES[0];
}
function computeModifiedPoints(basePoints, isDoubleActive, isFreezeActive) {
  const base = Math.max(0, Math.trunc(basePoints));
  if (base === 0) return 0;
  const multiplier = (isDoubleActive ? 2 : 1) * (isFreezeActive ? 0.5 : 1);
  return Math.max(1, Math.round(base * multiplier));
}
function computeBombDamage(opponentScore) {
  const safe = Math.max(0, Math.trunc(opponentScore));
  if (safe <= 0) return 0;
  return Math.max(1, Math.round(safe * 0.05));
}
function formatGiftEffectShort(gift) {
  switch (gift.effectType) {
    case "double_points_30s":
      return `${gift.effectDurationSec || 30}s 2\xD7 ball`;
    case "shield_block":
      return "Hujumdan himoya";
    case "freeze_half_10s":
      return `Raqib ${gift.effectDurationSec || 10}s \xBD ball`;
    case "bomb_minus_5pct":
      return "Raqib balidan -5%";
    case "mystery_box":
      return "Tasodifiy bonus";
    case "points":
    default: {
      const pts = gift.basePoints > 0 ? gift.basePoints : gift.heartPrice;
      return `+${pts.toLocaleString("uz-UZ")} ball`;
    }
  }
}
function normalizeGiftCategory(raw) {
  return raw === "premium" ? "premium" : "oddiy";
}
function normalizeGiftEffectType(raw) {
  if (raw === "double_points_30s" || raw === "shield_block" || raw === "freeze_half_10s" || raw === "bomb_minus_5pct" || raw === "mystery_box") {
    return raw;
  }
  return "points";
}

// server/battle.ts
var TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1e3;
var COUNTDOWN_DURATION_MS = 3500;
var GIFT_BATCH_INTERVAL_MS = 120;
var VIEWER_BROADCAST_THROTTLE_MS = 1500;
var VIEWER_STALE_MS = 45e3;
function isGiftAllowedAtTime(status, endsAt, serverNow) {
  if (status !== "ACTIVE") return false;
  if (typeof endsAt !== "number" || !Number.isFinite(endsAt)) return false;
  return serverNow < endsAt;
}
function getTashkentPeriodStartIso(period, now = /* @__PURE__ */ new Date()) {
  if (period === "all") return null;
  const tashkentMs = now.getTime() + TASHKENT_OFFSET_MS;
  const tDate = new Date(tashkentMs);
  const year = tDate.getUTCFullYear();
  const month = tDate.getUTCMonth();
  const day = tDate.getUTCDate();
  let startTashkentMs;
  if (period === "daily") {
    startTashkentMs = Date.UTC(year, month, day, 0, 0, 0, 0);
  } else if (period === "weekly") {
    const dow = tDate.getUTCDay();
    const diffToMonday = dow === 0 ? 6 : dow - 1;
    startTashkentMs = Date.UTC(year, month, day - diffToMonday, 0, 0, 0, 0);
  } else {
    startTashkentMs = Date.UTC(year, month, 1, 0, 0, 0, 0);
  }
  return new Date(startTashkentMs - TASHKENT_OFFSET_MS).toISOString();
}
function sanitizeSvgContent(rawSvg) {
  const trimmed = rawSvg.trim();
  if (!/<svg[\s>]/i.test(trimmed) || !/<\/svg>/i.test(trimmed)) {
    return null;
  }
  const stripped = trimmed.replace(/<script[\s\S]*?<\/script>/gi, "").replace(/<foreignObject[\s\S]*?<\/foreignObject>/gi, "").replace(/\son[a-z]+\s*=\s*("[^"]*"|'[^']*'|[^\s>]+)/gi, "").replace(/javascript:/gi, "").replace(/data:text\/html/gi, "");
  if (!/<svg[\s>]/i.test(stripped)) return null;
  return stripped;
}
function validateGiftUploadBuffer(buffer, kind, mimeHint) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 16) {
    return { ok: false, error: "Fayl bo\u2018sh yoki juda kichik." };
  }
  if (kind === "animation") {
    if (buffer.length > 200 * 1024) {
      return { ok: false, error: "Animatsiya JSON hajmi 200 KB dan oshmasligi kerak." };
    }
    try {
      const text = buffer.toString("utf8");
      const parsed = JSON.parse(text);
      if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) {
        return { ok: false, error: "Animatsiya JSON obyekt ko\u2018rinishida bo\u2018lishi kerak." };
      }
      return { ok: true, ext: "json", cleanBuffer: Buffer.from(JSON.stringify(parsed), "utf8") };
    } catch {
      return { ok: false, error: "Animatsiya fayli yaroqli JSON emas." };
    }
  }
  if (buffer.length > 512 * 1024) {
    return { ok: false, error: "Rasm hajmi 512 KB dan oshmasligi kerak." };
  }
  if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71) {
    return { ok: true, ext: "png", cleanBuffer: buffer };
  }
  if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
    return { ok: true, ext: "jpg", cleanBuffer: buffer };
  }
  if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ok: true, ext: "webp", cleanBuffer: buffer };
  }
  const lowerMime = (mimeHint || "").toLowerCase();
  const textHead = buffer.subarray(0, 512).toString("utf8");
  if (lowerMime.includes("svg") || /<svg[\s>]/i.test(textHead)) {
    const cleanSvg = sanitizeSvgContent(buffer.toString("utf8"));
    if (!cleanSvg) {
      return { ok: false, error: "SVG fayl formati yaroqsiz." };
    }
    return { ok: true, ext: "svg", cleanBuffer: Buffer.from(cleanSvg, "utf8") };
  }
  return { ok: false, error: "Faqat PNG, JPG, WEBP yoki SVG rasm qabul qilinadi." };
}
function saveGiftUploadedAsset(dataUrl, kind) {
  const match = /^data:([a-zA-Z0-9/+.-]+);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    return { ok: false, error: "Fayl base64 formatida yuborilishi kerak." };
  }
  const [, mimeType, b64] = match;
  const buf = Buffer.from(b64, "base64");
  const validated = validateGiftUploadBuffer(buf, kind, mimeType);
  if (!validated.ok) return validated;
  const fileName = `${crypto8.randomUUID()}.${validated.ext}`;
  const resolved = path5.resolve(GIFT_ASSETS_DIR, fileName);
  if (!resolved.startsWith(GIFT_ASSETS_DIR + path5.sep)) {
    return { ok: false, error: "Noto\u2018g\u2018ri fayl manzili." };
  }
  fs5.writeFileSync(resolved, validated.cleanBuffer);
  const storedMime = validated.ext === "png" ? "image/png" : validated.ext === "webp" ? "image/webp" : validated.ext === "svg" ? "image/svg+xml" : validated.ext === "json" ? "application/json; charset=utf-8" : "image/jpeg";
  saveStoredAsset(`gift-assets/${fileName}`, storedMime, validated.cleanBuffer);
  return { ok: true, url: `/api/battle/assets/${fileName}` };
}
function resolveSafeBattleAssetPath(fileName) {
  const base = path5.basename(fileName);
  if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|json)$/i.test(base)) {
    return null;
  }
  const resolved = path5.resolve(GIFT_ASSETS_DIR, base);
  if (!resolved.startsWith(GIFT_ASSETS_DIR + path5.sep) || !fs5.existsSync(resolved)) {
    return null;
  }
  return resolved;
}
function getBattleSettings() {
  const enabledRaw = getAppConfig("battle_enabled");
  const durationRaw = Number(getAppConfig("battle_duration_sec"));
  const inviteExpiryRaw = Number(getAppConfig("battle_invite_expiry_sec"));
  const viewerLimitRaw = Number(getAppConfig("battle_viewer_limit"));
  const giftRateRaw = Number(getAppConfig("battle_gift_rate_per_min"));
  const refundRaw = getAppConfig("battle_refund_on_cancel");
  const winnerBonusRaw = Number(getAppConfig("battle_winner_bonus_pct"));
  const graceRaw = Number(getAppConfig("battle_disconnect_grace_sec"));
  return {
    enabled: enabledRaw !== "0" && enabledRaw !== "false",
    durationSec: Number.isFinite(durationRaw) && durationRaw >= 30 && durationRaw <= 1800 ? Math.trunc(durationRaw) : 180,
    inviteExpirySec: Number.isFinite(inviteExpiryRaw) && inviteExpiryRaw >= 60 && inviteExpiryRaw <= 3600 ? Math.trunc(inviteExpiryRaw) : 300,
    viewerLimit: Number.isFinite(viewerLimitRaw) && viewerLimitRaw >= 20 && viewerLimitRaw <= 5e3 ? Math.trunc(viewerLimitRaw) : 500,
    giftRatePerMin: Number.isFinite(giftRateRaw) && giftRateRaw >= 5 && giftRateRaw <= 600 ? Math.trunc(giftRateRaw) : 60,
    refundOnCancel: refundRaw !== "0" && refundRaw !== "false",
    winnerBonusPct: Number.isFinite(winnerBonusRaw) && winnerBonusRaw >= 0 && winnerBonusRaw <= 30 ? Math.trunc(winnerBonusRaw) : 5,
    disconnectGraceSec: Number.isFinite(graceRaw) && graceRaw >= 10 && graceRaw <= 300 ? Math.trunc(graceRaw) : 45
  };
}
function updateBattleSettings(updates) {
  const current = getBattleSettings();
  if (updates.durationSec !== void 0) {
    const v = Math.trunc(Number(updates.durationSec));
    if (!Number.isFinite(v) || v < 30 || v > 1800) {
      return { ok: false, error: "Battle davomiyligi 30 dan 1800 soniyagacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_duration_sec", String(v));
  }
  if (updates.inviteExpirySec !== void 0) {
    const v = Math.trunc(Number(updates.inviteExpirySec));
    if (!Number.isFinite(v) || v < 60 || v > 3600) {
      return { ok: false, error: "Taklif muddati 60 dan 3600 soniyagacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_invite_expiry_sec", String(v));
  }
  if (updates.viewerLimit !== void 0) {
    const v = Math.trunc(Number(updates.viewerLimit));
    if (!Number.isFinite(v) || v < 20 || v > 5e3) {
      return { ok: false, error: "Tomoshabinlar limiti 20 dan 5000 gacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_viewer_limit", String(v));
  }
  if (updates.giftRatePerMin !== void 0) {
    const v = Math.trunc(Number(updates.giftRatePerMin));
    if (!Number.isFinite(v) || v < 5 || v > 600) {
      return { ok: false, error: "Daqiqalik sovg\u2018a limiti 5 dan 600 gacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_gift_rate_per_min", String(v));
  }
  if (updates.winnerBonusPct !== void 0) {
    const v = Math.trunc(Number(updates.winnerBonusPct));
    if (!Number.isFinite(v) || v < 0 || v > 30) {
      return { ok: false, error: "G\u2018olib bonusi 0% dan 30% gacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_winner_bonus_pct", String(v));
  }
  if (updates.disconnectGraceSec !== void 0) {
    const v = Math.trunc(Number(updates.disconnectGraceSec));
    if (!Number.isFinite(v) || v < 10 || v > 300) {
      return { ok: false, error: "Uzilish kutish vaqti 10 dan 300 soniyagacha bo\u2018lishi kerak." };
    }
    setAppConfig("battle_disconnect_grace_sec", String(v));
  }
  if (updates.enabled !== void 0) {
    setAppConfig("battle_enabled", updates.enabled ? "1" : "0");
  }
  if (updates.refundOnCancel !== void 0) {
    setAppConfig("battle_refund_on_cancel", updates.refundOnCancel ? "1" : "0");
  }
  void current;
  return { ok: true, settings: getBattleSettings() };
}
function mapGiftRow(row) {
  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    icon: row.icon || "\u{1F381}",
    category: normalizeGiftCategory(row.category),
    image: row.image || "",
    animation: row.animation || "",
    heartPrice: row.heart_price,
    basePoints: Number.isFinite(row.base_points) ? row.base_points : row.heart_price,
    effectType: normalizeGiftEffectType(row.effect_type),
    effectDurationSec: Number.isFinite(row.effect_duration_sec) ? row.effect_duration_sec : 0,
    tier: row.tier,
    sortOrder: row.sort_order,
    isActive: Boolean(row.is_active),
    isDeleted: Boolean(row.is_deleted),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function listGiftCatalog(includeInactive = false, includeDeleted = false) {
  const clauses = [];
  if (!includeDeleted) clauses.push("is_deleted = 0");
  if (!includeInactive) clauses.push("is_active = 1");
  const where = clauses.length > 0 ? `WHERE ${clauses.join(" AND ")}` : "";
  const rows = db.prepare(`SELECT * FROM gift_catalog ${where} ORDER BY sort_order ASC, heart_price ASC`).all();
  return rows.map(mapGiftRow);
}
function isValidGiftAssetUrl(url) {
  return url === "" || url.startsWith("/gifts/") || url.startsWith("/api/battle/assets/");
}
function createGiftCatalogItemAdmin(params) {
  const slug = params.slug.trim().toLowerCase().replace(/[^a-z0-9_-]/g, "").slice(0, 32);
  const name = params.name.trim().slice(0, 48);
  const description = (params.description || "").trim().slice(0, 200);
  const icon = (params.icon || "\u{1F381}").trim().slice(0, 12) || "\u{1F381}";
  const category = normalizeGiftCategory(params.category);
  const image = (params.image ?? "").trim().slice(0, 240);
  const animation = (params.animation ?? "").trim().slice(0, 240);
  const heartPrice = Math.trunc(Number(params.heartPrice));
  const effectType = normalizeGiftEffectType(params.effectType);
  const basePoints = params.basePoints !== void 0 ? Math.max(0, Math.min(5e5, Math.trunc(Number(params.basePoints)))) : effectType === "points" ? heartPrice : 0;
  const effectDurationSec = params.effectDurationSec !== void 0 ? Math.max(0, Math.min(600, Math.trunc(Number(params.effectDurationSec)))) : effectType === "double_points_30s" ? 30 : effectType === "freeze_half_10s" ? 10 : 0;
  const sortOrder = Math.trunc(Number(params.sortOrder ?? 100));
  const tier = params.tier === "common" || params.tier === "rare" || params.tier === "epic" || params.tier === "legendary" ? params.tier : "common";
  if (slug.length < 2) return { ok: false, error: "Sovg\u2018a slug kamida 2 ta belgi bo\u2018lsin." };
  if (name.length < 2) return { ok: false, error: "Sovg\u2018a nomi kamida 2 ta belgi bo\u2018lsin." };
  if (!Number.isFinite(heartPrice) || heartPrice < 1 || heartPrice > 1e5) {
    return { ok: false, error: "Narx 1 dan 100 000 \u{1F6AC} gacha bo\u2018lishi kerak." };
  }
  if (!isValidGiftAssetUrl(image)) {
    return { ok: false, error: "Rasm manzili yaroqsiz." };
  }
  if (!isValidGiftAssetUrl(animation)) {
    return { ok: false, error: "Animatsiya manzili yaroqsiz." };
  }
  const dup = db.prepare("SELECT id FROM gift_catalog WHERE LOWER(slug) = LOWER(?)").get(slug);
  if (dup) {
    return { ok: false, error: "Bu slug bilan sovg\u2018a allaqachon mavjud." };
  }
  const id = `gift-${crypto8.randomUUID().slice(0, 12)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  const created = db.prepare("SELECT * FROM gift_catalog WHERE id = ?").get(id);
  return { ok: true, gift: mapGiftRow(created) };
}
function updateGiftCatalogItemAdmin(giftId, updates) {
  const existing = db.prepare("SELECT * FROM gift_catalog WHERE id = ? AND is_deleted = 0").get(giftId);
  if (!existing) return { ok: false, error: "Sovg\u2018a topilmadi." };
  const name = updates.name !== void 0 ? updates.name.trim().slice(0, 48) : existing.name;
  const description = updates.description !== void 0 ? updates.description.trim().slice(0, 200) : existing.description;
  const icon = updates.icon !== void 0 ? updates.icon.trim().slice(0, 12) || "\u{1F381}" : existing.icon || "\u{1F381}";
  const category = updates.category !== void 0 ? normalizeGiftCategory(updates.category) : normalizeGiftCategory(existing.category);
  const image = updates.image !== void 0 ? updates.image.trim().slice(0, 240) : existing.image;
  const animation = updates.animation !== void 0 ? updates.animation.trim().slice(0, 240) : existing.animation;
  const heartPrice = updates.heartPrice !== void 0 ? Math.trunc(Number(updates.heartPrice)) : existing.heart_price;
  const effectType = updates.effectType !== void 0 ? normalizeGiftEffectType(updates.effectType) : normalizeGiftEffectType(existing.effect_type);
  const basePoints = updates.basePoints !== void 0 ? Math.max(0, Math.min(5e5, Math.trunc(Number(updates.basePoints)))) : existing.base_points;
  const effectDurationSec = updates.effectDurationSec !== void 0 ? Math.max(0, Math.min(600, Math.trunc(Number(updates.effectDurationSec)))) : existing.effect_duration_sec;
  const tier = updates.tier && ["common", "rare", "epic", "legendary"].includes(updates.tier) ? updates.tier : existing.tier;
  const sortOrder = updates.sortOrder !== void 0 ? Math.trunc(Number(updates.sortOrder)) : existing.sort_order;
  const isActive = updates.isActive !== void 0 ? updates.isActive ? 1 : 0 : existing.is_active;
  if (name.length < 2) return { ok: false, error: "Sovg\u2018a nomi kamida 2 ta belgi bo\u2018lsin." };
  if (!Number.isFinite(heartPrice) || heartPrice < 1 || heartPrice > 1e5) {
    return { ok: false, error: "Narx 1 dan 100 000 \u{1F6AC} gacha bo\u2018lishi kerak." };
  }
  if (!isValidGiftAssetUrl(image)) {
    return { ok: false, error: "Rasm manzili yaroqsiz." };
  }
  if (!isValidGiftAssetUrl(animation)) {
    return { ok: false, error: "Animatsiya manzili yaroqsiz." };
  }
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  const updated = db.prepare("SELECT * FROM gift_catalog WHERE id = ?").get(giftId);
  return { ok: true, gift: mapGiftRow(updated) };
}
function softDeleteGiftCatalogItemAdmin(giftId) {
  const res = db.prepare("UPDATE gift_catalog SET is_deleted = 1, is_active = 0, updated_at = ? WHERE id = ? AND is_deleted = 0").run((/* @__PURE__ */ new Date()).toISOString(), giftId);
  if (res.changes === 0) {
    return { ok: false, error: "Sovg\u2018a topilmadi yoki allaqachon o\u2018chirilgan." };
  }
  return { ok: true };
}
function mapPromoRow(r) {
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
    updatedAt: r.updated_at
  };
}
function listBattlePromos(onlyActive = false) {
  const rows = onlyActive ? db.prepare("SELECT * FROM battle_promos WHERE is_active = 1 ORDER BY created_at DESC").all() : db.prepare("SELECT * FROM battle_promos ORDER BY created_at DESC").all();
  return rows.map(mapPromoRow);
}
function createBattlePromoAdmin(params) {
  const title = params.title.trim().slice(0, 80);
  const description = (params.description || "").trim().slice(0, 240);
  if (title.length < 2) return { ok: false, error: "Aksiya nomi kamida 2 ta belgi bo\u2018lsin." };
  const promoType = params.promoType === "winner_bonus" || params.promoType === "spectator_cashback" ? params.promoType : "multiplier";
  const multiplier = Math.max(1, Math.min(10, Number(params.multiplier ?? 1.5)));
  const bonusHearts = Math.max(0, Math.min(1e4, Math.trunc(Number(params.bonusHearts ?? 0))));
  const minGiftHearts = Math.max(1, Math.min(1e4, Math.trunc(Number(params.minGiftHearts ?? 1))));
  const maxUsesTotal = params.maxUsesTotal !== void 0 && params.maxUsesTotal !== null && Number(params.maxUsesTotal) > 0 ? Math.trunc(Number(params.maxUsesTotal)) : null;
  const maxUsesPerUser = Math.max(
    1,
    Math.min(1e3, Math.trunc(Number(params.maxUsesPerUser ?? 1)))
  );
  const id = `promo-${crypto8.randomUUID().slice(0, 12)}`;
  const now = (/* @__PURE__ */ new Date()).toISOString();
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
  const row = db.prepare("SELECT * FROM battle_promos WHERE id = ?").get(id);
  return { ok: true, promo: mapPromoRow(row) };
}
function toggleBattlePromoAdmin(promoId, isActive) {
  const row = db.prepare("SELECT * FROM battle_promos WHERE id = ?").get(promoId);
  if (!row) return { ok: false, error: "Aksiya topilmadi." };
  const next = isActive !== void 0 ? isActive ? 1 : 0 : row.is_active ? 0 : 1;
  db.prepare("UPDATE battle_promos SET is_active = ?, updated_at = ? WHERE id = ?").run(
    next,
    (/* @__PURE__ */ new Date()).toISOString(),
    promoId
  );
  const updated = db.prepare("SELECT * FROM battle_promos WHERE id = ?").get(promoId);
  return { ok: true, promo: mapPromoRow(updated) };
}
function deleteBattlePromoAdmin(promoId) {
  const res = db.prepare("DELETE FROM battle_promos WHERE id = ?").run(promoId);
  return res.changes > 0;
}
var BattleManager = class {
  constructor(deps) {
    this.seqCounters = /* @__PURE__ */ new Map();
    this.matchmakingQueue = /* @__PURE__ */ new Map();
    this.giftRateWindows = /* @__PURE__ */ new Map();
    this.comboTracker = /* @__PURE__ */ new Map();
    this.giftBatchQueues = /* @__PURE__ */ new Map();
    this.lastViewerBroadcast = /* @__PURE__ */ new Map();
    this.lastListUpdateBroadcast = 0;
    this.disconnectTimers = /* @__PURE__ */ new Map();
    this.tickTimer = null;
    this.isUserOnlineFn = deps.isUserOnline;
    this.emitBattleEventFn = deps.emitBattleEvent;
    this.syncUserFn = deps.syncUser;
    this.onInviteNotifyFn = deps.onInviteNotify;
    this.onBattleStartedFn = deps.onBattleStarted;
    this.onMutationFn = deps.onMutation;
  }
  startLoop() {
    this.recoverOnStartup();
    if (this.tickTimer) return;
    this.tickTimer = setInterval(() => this.tick(), 250);
  }
  stopLoop() {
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
  nextSeq(battleId) {
    const next = (this.seqCounters.get(battleId) ?? 0) + 1;
    this.seqCounters.set(battleId, next);
    return next;
  }
  recoverOnStartup() {
    const now = Date.now();
    const pendingRows = db.prepare(
      "SELECT * FROM battles WHERE status IN ('WAITING','READY','COUNTDOWN','ACTIVE')"
    ).all();
    const settings = getBattleSettings();
    for (const row of pendingRows) {
      if (row.status === "WAITING") {
        if (row.invite_expires_at && row.invite_expires_at <= now) {
          this.cancelBattleInternal(row.id, "Taklif vaqti tugadi (server qayta tiklash).");
        }
      } else if (row.status === "READY") {
        const createdMs = Date.parse(row.created_at) || now;
        if (now - createdMs > settings.inviteExpirySec * 2 * 1e3) {
          this.cancelBattleInternal(row.id, "Tayyorgarlik vaqti tugadi.");
        }
      } else if (row.status === "COUNTDOWN") {
        const cdEnd = row.countdown_ends_at ?? now;
        if (now >= cdEnd) {
          const endsAt = cdEnd + row.duration * 1e3;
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
      } else if (row.status === "ACTIVE") {
        if (row.ends_at && now >= row.ends_at) {
          this.finalizeBattle(row.id);
        }
      }
    }
  }
  tick() {
    const now = Date.now();
    const expiredWaiting = db.prepare(
      "SELECT id FROM battles WHERE status = 'WAITING' AND invite_expires_at IS NOT NULL AND invite_expires_at <= ?"
    ).all(now);
    for (const b of expiredWaiting) {
      this.cancelBattleInternal(b.id, "Taklif vaqti tugadi.");
    }
    const readyToStart = db.prepare(
      "SELECT id, duration, countdown_ends_at FROM battles WHERE status = 'COUNTDOWN' AND countdown_ends_at IS NOT NULL AND countdown_ends_at <= ?"
    ).all(now);
    for (const b of readyToStart) {
      const startedIso = new Date(now).toISOString();
      const endsAt = now + b.duration * 1e3;
      const res = db.prepare(
        "UPDATE battles SET status = 'ACTIVE', started_at = ?, ends_at = ? WHERE id = ? AND status = 'COUNTDOWN'"
      ).run(startedIso, endsAt, b.id);
      if (res.changes > 0) {
        const snap = this.buildSnapshot(b.id, "");
        if (snap) {
          const seq = this.nextSeq(b.id);
          snap.seq = seq;
          this.emitBattleEventFn(b.id, {
            type: "battle:state",
            battleId: b.id,
            seq,
            snapshot: snap
          });
          this.emitListUpdated();
          this.maybeNotifyBattleFriendsStarted(snap);
        }
        this.onMutationFn?.();
      }
    }
    const expiredActive = db.prepare(
      "SELECT id FROM battles WHERE status = 'ACTIVE' AND ends_at IS NOT NULL AND ends_at <= ?"
    ).all(now);
    for (const b of expiredActive) {
      this.finalizeBattle(b.id);
    }
    if (now % 5e3 < 260) {
      db.prepare("DELETE FROM battle_viewers WHERE last_seen_at < ?").run(now - VIEWER_STALE_MS);
    }
  }
  maybeNotifyBattleFriendsStarted(snap) {
    if (!this.onBattleStartedFn || !snap.player2 || snap.status !== "ACTIVE") return;
    const nowIso = (/* @__PURE__ */ new Date()).toISOString();
    const claim = db.prepare(
      "UPDATE battles SET friends_notified_at = ? WHERE id = ? AND status = 'ACTIVE' AND friends_notified_at IS NULL"
    ).run(nowIso, snap.id);
    if (claim.changes === 0) return;
    this.onBattleStartedFn({
      battleId: snap.id,
      inviteToken: snap.inviteToken,
      player1: {
        userId: snap.player1.userId,
        displayName: snap.player1.displayName,
        username: snap.player1.username
      },
      player2: {
        userId: snap.player2.userId,
        displayName: snap.player2.displayName,
        username: snap.player2.username
      }
    });
  }
  onUserConnected(userId) {
    const keyPrefix = `${userId}:`;
    const notifiedBattleIds = /* @__PURE__ */ new Set();
    for (const [k, timer] of this.disconnectTimers.entries()) {
      if (k.startsWith(keyPrefix)) {
        clearTimeout(timer);
        this.disconnectTimers.delete(k);
        notifiedBattleIds.add(k.slice(keyPrefix.length));
      }
    }
    const activeRow = db.prepare(
      "SELECT id FROM battles WHERE (player1_id = ? OR player2_id = ?) AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE') LIMIT 1"
    ).get(userId, userId);
    if (activeRow) {
      notifiedBattleIds.add(activeRow.id);
    }
    for (const battleId of notifiedBattleIds) {
      const snap = this.buildSnapshot(battleId, "");
      if (snap) {
        const seq = this.nextSeq(battleId);
        snap.seq = seq;
        this.emitBattleEventFn(battleId, {
          type: "battle:state",
          battleId,
          seq,
          snapshot: snap
        });
      }
    }
  }
  onUserDisconnected(userId) {
    this.matchmakingQueue.delete(userId);
    if (this.isUserOnlineFn(userId)) return;
    const activeRow = db.prepare(
      "SELECT id, status FROM battles WHERE (player1_id = ? OR player2_id = ?) AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE') LIMIT 1"
    ).get(userId, userId);
    if (!activeRow) return;
    const settings = getBattleSettings();
    const timerKey = `${userId}:${activeRow.id}`;
    if (this.disconnectTimers.has(timerKey)) return;
    if (activeRow.status === "ACTIVE" || activeRow.status === "READY" || activeRow.status === "COUNTDOWN") {
      const snap = this.buildSnapshot(activeRow.id, "");
      if (snap) {
        const seq = this.nextSeq(activeRow.id);
        snap.seq = seq;
        this.emitBattleEventFn(activeRow.id, {
          type: "battle:state",
          battleId: activeRow.id,
          seq,
          snapshot: snap
        });
      }
    }
    const graceMs = activeRow.status === "ACTIVE" ? settings.disconnectGraceSec * 1e3 : 2e4;
    const t = setTimeout(() => {
      this.disconnectTimers.delete(timerKey);
      if (this.isUserOnlineFn(userId)) return;
      const latest = db.prepare("SELECT status, player1_id, player2_id FROM battles WHERE id = ?").get(activeRow.id);
      if (!latest) return;
      if (latest.status === "READY" || latest.status === "COUNTDOWN") {
        this.cancelBattleInternal(activeRow.id, "Ishtirokchilardan biri aloqadan uzildi.");
      } else if (latest.status === "ACTIVE") {
        const curSettings = getBattleSettings();
        if (curSettings.refundOnCancel) {
          this.cancelBattleInternal(
            activeRow.id,
            "O\u2018yinchi aloqadan uzilgani sababli battle bekor qilindi va sovg\u2018alar qaytarildi."
          );
        } else {
          this.finalizeBattle(activeRow.id);
        }
      }
    }, graceMs);
    this.disconnectTimers.set(timerKey, t);
  }
  buildPlayerInfo(userId, score, confirmed, buffs) {
    const u = getUserById(userId);
    if (!u) return null;
    const rank = calculateRankProgress(u.rating);
    return {
      userId: u.id,
      displayName: u.display_name || u.username,
      username: u.username,
      avatarId: u.avatar_id || "gentleman",
      avatarUrl: u.avatar_url ?? null,
      rating: u.rating,
      rankTitle: rank.currentRank.title,
      score,
      confirmed,
      isConnected: this.isUserOnlineFn(u.id),
      doubleUntil: buffs?.doubleUntil ?? 0,
      freezeUntil: buffs?.freezeUntil ?? 0,
      shields: buffs?.shields ?? 0
    };
  }
  mapBattleSummary(row) {
    const p1 = this.buildPlayerInfo(row.player1_id, row.player1_score, Boolean(row.player1_confirmed), {
      doubleUntil: row.p1_double_until ?? 0,
      freezeUntil: row.p1_freeze_until ?? 0,
      shields: row.p1_shields ?? 0
    });
    if (!p1) return null;
    const p2 = row.player2_id ? this.buildPlayerInfo(row.player2_id, row.player2_score, Boolean(row.player2_confirmed), {
      doubleUntil: row.p2_double_until ?? 0,
      freezeUntil: row.p2_freeze_until ?? 0,
      shields: row.p2_shields ?? 0
    }) : null;
    const viewerCount = db.prepare("SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?").get(row.id).c;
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
      createdAt: row.created_at
    };
  }
  buildSnapshot(battleId, viewerUserId) {
    const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
    if (!row) return null;
    const summary = this.mapBattleSummary(row);
    if (!summary) return null;
    const myRole = viewerUserId && row.player1_id === viewerUserId ? "player1" : viewerUserId && row.player2_id === viewerUserId ? "player2" : "spectator";
    const recentRows = db.prepare(
      `SELECT bg.*, u.display_name, u.username, gc.slug as gift_slug, gc.name as gift_name,
                gc.icon as gift_icon, gc.category as gift_category, gc.effect_type as effect_type,
                gc.image as gift_image, gc.animation as gift_animation, gc.tier as gift_tier
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         JOIN gift_catalog gc ON gc.id = bg.gift_id
         WHERE bg.battle_id = ?
         ORDER BY bg.created_at DESC
         LIMIT 20`
    ).all(battleId);
    const recentGifts = recentRows.map((g) => ({
      id: g.id,
      battleId: g.battle_id,
      senderId: g.sender_id,
      senderDisplayName: g.display_name || g.username,
      senderUsername: g.username,
      receiverId: g.receiver_id,
      giftId: g.gift_id,
      giftSlug: g.gift_slug,
      giftName: g.gift_name,
      giftIcon: g.gift_icon || "\u{1F381}",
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
      createdAt: g.created_at
    }));
    const topGiftRow = db.prepare(
      `SELECT gc.name as gift_name, gc.icon as gift_icon, gc.image as gift_image, gc.tier as gift_tier,
                bg.heart_cost, u.username as sender_username
         FROM battle_gifts bg
         JOIN gift_catalog gc ON gc.id = bg.gift_id
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.battle_id = ? AND bg.refunded_at IS NULL
         ORDER BY bg.heart_cost DESC, bg.created_at ASC
         LIMIT 1`
    ).get(battleId);
    const topViewerRow = db.prepare(
      `SELECT bg.sender_id, u.display_name, u.username, SUM(bg.heart_cost) as total_spent
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.battle_id = ? AND bg.refunded_at IS NULL
         GROUP BY bg.sender_id
         ORDER BY total_spent DESC
         LIMIT 1`
    ).get(battleId);
    const totalsRow = db.prepare(
      `SELECT COALESCE(SUM(heart_cost), 0) as total_hearts, COUNT(*) as total_count
         FROM battle_gifts
         WHERE battle_id = ? AND refunded_at IS NULL`
    ).get(battleId);
    return {
      ...summary,
      seq: this.seqCounters.get(battleId) ?? 0,
      serverNow: Date.now(),
      myRole,
      recentGifts,
      topGift: topGiftRow ? {
        giftName: topGiftRow.gift_name,
        giftIcon: topGiftRow.gift_icon || "\u{1F381}",
        giftImage: topGiftRow.gift_image,
        giftTier: topGiftRow.gift_tier,
        heartCost: topGiftRow.heart_cost,
        senderUsername: topGiftRow.sender_username
      } : null,
      mostGenerousViewer: topViewerRow ? {
        userId: topViewerRow.sender_id,
        displayName: topViewerRow.display_name || topViewerRow.username,
        username: topViewerRow.username,
        totalSpent: topViewerRow.total_spent
      } : null,
      totalGiftHearts: totalsRow.total_hearts,
      totalGiftCount: totalsRow.total_count,
      refundApplied: Boolean(row.refund_applied)
    };
  }
  getActiveBattleForUser(userId) {
    const row = db.prepare(
      `SELECT * FROM battles
         WHERE (player1_id = ? OR player2_id = ?)
           AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE')
         ORDER BY created_at DESC LIMIT 1`
    ).get(userId, userId);
    return row ? this.mapBattleSummary(row) : null;
  }
  getBattleByInviteToken(token) {
    const row = db.prepare("SELECT * FROM battles WHERE invite_token = ?").get(token.trim());
    return row ? this.mapBattleSummary(row) : null;
  }
  emitListUpdated() {
    const enabled = getBattleSettings().enabled;
    const live = enabled ? this.listLobbyBattles().live : [];
    this.emitBattleEventFn(null, {
      type: "battle:list-updated",
      live,
      enabled
    });
  }
  listLobbyBattles(viewerId) {
    const liveRows = db.prepare(
      "SELECT * FROM battles WHERE status IN ('READY','COUNTDOWN','ACTIVE') ORDER BY CASE WHEN status='ACTIVE' THEN 0 ELSE 1 END, created_at DESC LIMIT 30"
    ).all();
    const pendingRows = viewerId ? db.prepare(
      "SELECT * FROM battles WHERE status = 'WAITING' AND (player1_id = ? OR player2_id = ? OR player2_id IS NULL) ORDER BY created_at DESC LIMIT 20"
    ).all(viewerId, viewerId) : [];
    const finishedRows = db.prepare(
      "SELECT * FROM battles WHERE status IN ('FINISHED','CANCELLED') ORDER BY COALESCE(finished_at, created_at) DESC LIMIT 15"
    ).all();
    return {
      live: liveRows.map((r) => this.mapBattleSummary(r)).filter((b) => b !== null),
      myPendingInvites: pendingRows.map((r) => this.mapBattleSummary(r)).filter((b) => b !== null),
      recentFinished: finishedRows.map((r) => this.mapBattleSummary(r)).filter((b) => b !== null),
      queueCount: this.matchmakingQueue.size,
      inQueue: viewerId ? this.matchmakingQueue.has(viewerId) : false
    };
  }
  listChallengerCandidates(viewerId, search = "") {
    const cleanSearch = search.trim().toLowerCase();
    const busyRows = db.prepare(
      "SELECT player1_id, player2_id FROM battles WHERE status IN ('WAITING','READY','COUNTDOWN','ACTIVE')"
    ).all();
    const busySet = /* @__PURE__ */ new Set();
    for (const r of busyRows) {
      busySet.add(r.player1_id);
      if (r.player2_id) busySet.add(r.player2_id);
    }
    const rows = cleanSearch ? db.prepare(
      `SELECT id, display_name, username, avatar_id, avatar_url, rating
             FROM users
             WHERE id != ? AND is_banned = 0 AND id NOT LIKE 'bot-%'
               AND (LOWER(username) LIKE ? OR LOWER(display_name) LIKE ?)
             ORDER BY rating DESC LIMIT 25`
    ).all(viewerId, `%${cleanSearch}%`, `%${cleanSearch}%`) : db.prepare(
      `SELECT id, display_name, username, avatar_id, avatar_url, rating
             FROM users
             WHERE id != ? AND is_banned = 0 AND id NOT LIKE 'bot-%'
             ORDER BY rating DESC LIMIT 25`
    ).all(viewerId);
    return rows.map((u) => ({
      id: u.id,
      displayName: u.display_name || u.username,
      username: u.username,
      avatarId: u.avatar_id || "gentleman",
      avatarUrl: u.avatar_url ?? null,
      rating: u.rating,
      rankTitle: calculateRankProgress(u.rating).currentRank.title,
      isOnline: this.isUserOnlineFn(u.id),
      inActiveBattle: busySet.has(u.id)
    })).sort((a, b) => Number(b.isOnline) - Number(a.isOnline) || b.rating - a.rating);
  }
  assertNotInActiveBattle(userId, excludeBattleId) {
    const existing = db.prepare(
      `SELECT id FROM battles
         WHERE (player1_id = ? OR player2_id = ?)
           AND status IN ('WAITING','READY','COUNTDOWN','ACTIVE')
           ${excludeBattleId ? "AND id != ?" : ""}
         LIMIT 1`
    ).get(...excludeBattleId ? [userId, userId, excludeBattleId] : [userId, userId]);
    return !existing;
  }
  createBattleInvite(params) {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: "Live Battle tizimi vaqtincha o\u2018chirilgan." };
    }
    const challenger = getUserById(params.challengerId);
    if (!challenger || challenger.is_banned) {
      return { ok: false, error: "Foydalanuvchi faol emas." };
    }
    if (!this.assertNotInActiveBattle(params.challengerId)) {
      return { ok: false, error: "Siz allaqachon boshqa faol battle ichidasiz." };
    }
    let targetId = null;
    let targetRow = null;
    if (params.targetUserId) {
      if (params.targetUserId === params.challengerId) {
        return { ok: false, error: "O\u2018zingizni battle ga taklif qila olmaysiz." };
      }
      targetRow = getUserById(params.targetUserId);
      if (!targetRow || targetRow.is_banned || targetRow.id.startsWith("bot-")) {
        return { ok: false, error: "Tanlangan raqib topilmadi yoki faol emas." };
      }
      if (!this.assertNotInActiveBattle(targetRow.id)) {
        return { ok: false, error: "Bu foydalanuvchi hozir boshqa battle da band." };
      }
      targetId = targetRow.id;
    }
    this.matchmakingQueue.delete(params.challengerId);
    const id = `btl-${crypto8.randomUUID().slice(0, 12)}`;
    const inviteToken = crypto8.randomBytes(8).toString("base64url");
    const duration = params.durationSec && Number.isFinite(params.durationSec) && params.durationSec >= 30 && params.durationSec <= 1800 ? Math.trunc(params.durationSec) : settings.durationSec;
    const now = Date.now();
    const expiresAt = now + settings.inviteExpirySec * 1e3;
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
      db.prepare("SELECT * FROM battles WHERE id = ?").get(id)
    );
    if (targetRow) {
      createNotification(
        targetRow.id,
        "info",
        "\u2694\uFE0F Live Battle taklifi!",
        `${challenger.display_name || challenger.username} (@${challenger.username}) sizni jonli Battle bellashuviga chorladi!`
      );
      this.syncUserFn(targetRow.id);
      this.onInviteNotifyFn?.({
        recipientUserId: targetRow.id,
        recipientTelegramId: targetRow.telegram_id,
        challengerName: challenger.display_name || challenger.username,
        challengerUsername: challenger.username,
        battleId: id,
        inviteToken
      });
    }
    this.emitListUpdated();
    this.onMutationFn?.();
    return { ok: true, battle: summary };
  }
  joinMatchmakingQueue(userId) {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: "Live Battle tizimi vaqtincha o\u2018chirilgan." };
    }
    const user = getUserById(userId);
    if (!user || user.is_banned) {
      return { ok: false, error: "Foydalanuvchi faol emas." };
    }
    if (!this.assertNotInActiveBattle(userId)) {
      return { ok: false, error: "Sizda allaqachon faol battle mavjud." };
    }
    let opponentId = null;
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
    const id = `btl-${crypto8.randomUUID().slice(0, 12)}`;
    const inviteToken = crypto8.randomBytes(8).toString("base64url");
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
      now + settings.inviteExpirySec * 1e3,
      settings.durationSec,
      new Date(now).toISOString()
    );
    const snap = this.buildSnapshot(id, userId);
    const seq = this.nextSeq(id);
    snap.seq = seq;
    this.emitBattleEventFn(id, {
      type: "battle:state",
      battleId: id,
      seq,
      snapshot: snap
    });
    this.emitListUpdated();
    this.onMutationFn?.();
    this.syncUserFn(opponentId);
    this.syncUserFn(userId);
    return { ok: true, matched: true, battle: snap };
  }
  leaveMatchmakingQueue(userId) {
    if (this.matchmakingQueue.delete(userId)) {
      this.emitListUpdated();
    }
  }
  acceptBattleInvite(battleIdOrToken, userId) {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: "Live Battle tizimi vaqtincha o\u2018chirilgan." };
    }
    const tx = db.transaction(() => {
      const row = db.prepare("SELECT * FROM battles WHERE id = ? OR invite_token = ? LIMIT 1").get(battleIdOrToken, battleIdOrToken);
      if (!row) {
        return { ok: false, error: "Battle taklifi topilmadi." };
      }
      if (row.status !== "WAITING") {
        if (row.player1_id === userId || row.player2_id === userId) {
          return { ok: true, battleId: row.id };
        }
        return { ok: false, error: "Bu battle taklifi allaqachon qabul qilingan yoki yopilgan." };
      }
      const now = Date.now();
      if (row.invite_expires_at && row.invite_expires_at <= now) {
        db.prepare(
          "UPDATE battles SET status = 'CANCELLED', cancel_reason = 'Taklif muddati tugagan.', finished_at = ? WHERE id = ?"
        ).run(new Date(now).toISOString(), row.id);
        return { ok: false, error: "Taklif muddati tugagan." };
      }
      if (row.player1_id === userId) {
        return { ok: false, error: "O\u2018z taklifingizni raqib sifatida qabul qila olmaysiz." };
      }
      if (row.player2_id && row.player2_id !== userId) {
        return { ok: false, error: "Bu taklif boshqa o\u2018yinchiga yuborilgan." };
      }
      const u = getUserById(userId);
      if (!u || u.is_banned) {
        return { ok: false, error: "Foydalanuvchi faol emas." };
      }
      if (!this.assertNotInActiveBattle(userId, row.id)) {
        return { ok: false, error: "Sizda boshqa faol battle mavjud." };
      }
      db.prepare(
        "UPDATE battles SET player2_id = ?, status = 'READY', player2_confirmed = 0 WHERE id = ? AND status = 'WAITING'"
      ).run(userId, row.id);
      return { ok: true, battleId: row.id };
    });
    const result = tx.immediate();
    if (!result.ok) return result;
    this.matchmakingQueue.delete(userId);
    const snap = this.buildSnapshot(result.battleId, userId);
    const seq = this.nextSeq(result.battleId);
    snap.seq = seq;
    this.emitBattleEventFn(result.battleId, {
      type: "battle:state",
      battleId: result.battleId,
      seq,
      snapshot: snap
    });
    this.emitListUpdated();
    this.onMutationFn?.();
    return { ok: true, battle: snap };
  }
  rejectBattleInvite(battleIdOrToken, userId) {
    const row = db.prepare("SELECT * FROM battles WHERE id = ? OR invite_token = ? LIMIT 1").get(battleIdOrToken, battleIdOrToken);
    if (!row) return { ok: false, error: "Taklif topilmadi." };
    if (row.player1_id !== userId && row.player2_id !== userId) {
      return { ok: false, error: "Sizda bu taklifni rad etish huquqi yo\u2018q." };
    }
    if (row.status !== "WAITING" && row.status !== "READY") {
      return { ok: false, error: "Faol battle ni rad etib bo\u2018lmaydi." };
    }
    this.cancelBattleInternal(
      row.id,
      row.player1_id === userId ? "Taklif yaratuvchi tomonidan bekor qilindi." : "Raqib taklifni rad etdi."
    );
    return { ok: true };
  }
  confirmBattleReady(battleId, userId) {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: "Live Battle tizimi o\u2018chirilgan." };
    }
    const tx = db.transaction(() => {
      const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      if (!row) return { ok: false, error: "Battle topilmadi." };
      if (row.player1_id !== userId && row.player2_id !== userId) {
        return { ok: false, error: "Faqat ishtirokchilar tayyorligini tasdiqlay oladi." };
      }
      if (row.status !== "READY" && row.status !== "WAITING") {
        return { ok: false, error: "Battle tayyorgarlik bosqichida emas." };
      }
      const col = row.player1_id === userId ? "player1_confirmed" : "player2_confirmed";
      db.prepare(`UPDATE battles SET ${col} = 1 WHERE id = ?`).run(battleId);
      const updated = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      if (updated.status === "READY" && updated.player1_id && updated.player2_id && updated.player1_confirmed === 1 && updated.player2_confirmed === 1) {
        const countdownEndsAt = Date.now() + COUNTDOWN_DURATION_MS;
        db.prepare(
          "UPDATE battles SET status = 'COUNTDOWN', countdown_ends_at = ? WHERE id = ? AND status = 'READY'"
        ).run(countdownEndsAt, battleId);
      }
      return { ok: true };
    });
    const res = tx.immediate();
    if (!res.ok) return res;
    const snap = this.buildSnapshot(battleId, userId);
    const seq = this.nextSeq(battleId);
    snap.seq = seq;
    this.emitBattleEventFn(battleId, {
      type: "battle:state",
      battleId,
      seq,
      snapshot: snap
    });
    this.emitListUpdated();
    return { ok: true, battle: snap };
  }
  cancelBattleByUserOrAdmin(battleId, actorId, isAdmin, reason) {
    const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
    if (!row) return { ok: false, error: "Battle topilmadi." };
    if (!isAdmin && row.player1_id !== actorId && row.player2_id !== actorId) {
      return { ok: false, error: "Sizda bu battle ni bekor qilish huquqi yo\u2018q." };
    }
    if (row.status === "FINISHED" || row.status === "CANCELLED") {
      return { ok: false, error: "Battle allaqachon yakunlangan." };
    }
    this.cancelBattleInternal(
      battleId,
      reason?.trim() || (isAdmin ? "Administrator tomonidan bekor qilindi." : "Ishtirokchi tomonidan bekor qilindi.")
    );
    return { ok: true };
  }
  cancelBattleInternal(battleId, reason) {
    const settings = getBattleSettings();
    const tx = db.transaction(() => {
      const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      if (!row || row.status === "FINISHED" || row.status === "CANCELLED") {
        return { changed: false, refundedUserIds: [] };
      }
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      let refundApplied = 0;
      const refundedUserIds = [];
      if (settings.refundOnCancel) {
        const gifts = db.prepare(
          "SELECT id, sender_id, heart_cost FROM battle_gifts WHERE battle_id = ? AND refunded_at IS NULL"
        ).all(battleId);
        if (gifts.length > 0) {
          refundApplied = 1;
          const bySender = /* @__PURE__ */ new Map();
          for (const g of gifts) {
            bySender.set(g.sender_id, (bySender.get(g.sender_id) ?? 0) + g.heart_cost);
          }
          const updateBal = db.prepare("UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ?");
          const insertTx = db.prepare(
            "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
          );
          for (const [senderId, totalRefund] of bySender.entries()) {
            updateBal.run(totalRefund, nowIso, senderId);
            insertTx.run(
              crypto8.randomUUID(),
              senderId,
              totalRefund,
              `Bekor qilingan Battle (${battleId}) sovg\u2018asi qaytarildi`,
              nowIso
            );
            refundedUserIds.push(senderId);
          }
          db.prepare("UPDATE battle_gifts SET refunded_at = ? WHERE battle_id = ? AND refunded_at IS NULL").run(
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
      return { changed: true, refundedUserIds };
    });
    const res = tx.immediate();
    if (!res.changed) return;
    for (const uid of res.refundedUserIds) {
      this.syncUserFn(uid);
    }
    const snap = this.buildSnapshot(battleId, "");
    if (snap) {
      const seq = this.nextSeq(battleId);
      snap.seq = seq;
      this.emitBattleEventFn(battleId, {
        type: "battle:cancelled",
        battleId,
        seq,
        snapshot: snap,
        reason: snap.cancelReason
      });
    }
    this.emitListUpdated();
    this.onMutationFn?.();
  }
  finalizeBattle(battleId) {
    const settings = getBattleSettings();
    const tx = db.transaction(() => {
      const row = db.prepare("SELECT * FROM battles WHERE id = ?").get(battleId);
      if (!row) return { finalized: false, rewardUserIds: [] };
      if (row.status === "FINISHED" || row.status === "CANCELLED") {
        return { finalized: false, rewardUserIds: [] };
      }
      const ledgerRows = db.prepare(
        `SELECT score_delta_p1, score_delta_p2, points_awarded, receiver_id
           FROM battle_gifts
           WHERE battle_id = ? AND refunded_at IS NULL
           ORDER BY created_at ASC, rowid ASC`
      ).all(battleId);
      let sumP1 = 0;
      let sumP2 = 0;
      for (const r of ledgerRows) {
        const d1 = r.score_delta_p1 ?? (r.receiver_id === row.player1_id ? r.points_awarded : 0);
        const d2 = r.score_delta_p2 ?? (row.player2_id && r.receiver_id === row.player2_id ? r.points_awarded : 0);
        sumP1 = Math.max(0, sumP1 + d1);
        sumP2 = Math.max(0, sumP2 + d2);
      }
      let winnerId = null;
      let isDraw = 0;
      if (sumP1 > sumP2) {
        winnerId = row.player1_id;
      } else if (row.player2_id && sumP2 > sumP1) {
        winnerId = row.player2_id;
      } else {
        isDraw = 1;
      }
      const finishedAt = (/* @__PURE__ */ new Date()).toISOString();
      const updateRes = db.prepare(
        `UPDATE battles
           SET status = 'FINISHED',
               player1_score = ?,
               player2_score = ?,
               winner_id = ?,
               is_draw = ?,
               finished_at = ?
           WHERE id = ? AND status IN ('ACTIVE','COUNTDOWN')`
      ).run(sumP1, sumP2, winnerId, isDraw, finishedAt, battleId);
      if (updateRes.changes === 0) {
        return { finalized: false, rewardUserIds: [] };
      }
      const rewardUserIds = [];
      if (winnerId && settings.winnerBonusPct > 0) {
        const totalBattleHearts = db.prepare(
          "SELECT COALESCE(SUM(heart_cost), 0) as h FROM battle_gifts WHERE battle_id = ? AND refunded_at IS NULL"
        ).get(battleId).h;
        const winnerBonus = Math.min(
          5e3,
          Math.floor(totalBattleHearts * settings.winnerBonusPct / 100)
        );
        if (winnerBonus > 0) {
          const txId = crypto8.randomUUID();
          const rewardIns = db.prepare(
            `INSERT OR IGNORE INTO battle_rewards (id, battle_id, user_id, reward_kind, hearts_awarded, transaction_id, created_at)
               VALUES (?, ?, ?, 'winner_bonus', ?, ?, ?)`
          ).run(crypto8.randomUUID(), battleId, winnerId, winnerBonus, txId, finishedAt);
          if (rewardIns.changes > 0) {
            db.prepare("UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ?").run(
              winnerBonus,
              finishedAt,
              winnerId
            );
            db.prepare(
              "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
            ).run(txId, winnerId, winnerBonus, `Live Battle g\u2018alabasi bonusi (+${settings.winnerBonusPct}%)`, finishedAt);
            rewardUserIds.push(winnerId);
          }
        }
      }
      return { finalized: true, rewardUserIds, winnerId };
    });
    const result = tx.immediate();
    if (!result.finalized) {
      return this.buildSnapshot(battleId, "");
    }
    for (const uid of result.rewardUserIds) {
      this.syncUserFn(uid);
    }
    this.flushGiftBatch(battleId);
    const snap = this.buildSnapshot(battleId, "");
    if (snap) {
      const seq = this.nextSeq(battleId);
      snap.seq = seq;
      this.emitBattleEventFn(battleId, {
        type: "battle:finished",
        battleId,
        seq,
        snapshot: snap
      });
    }
    this.emitListUpdated();
    this.onMutationFn?.();
    return snap;
  }
  joinAsViewer(battleId, userId) {
    const row = db.prepare("SELECT id FROM battles WHERE id = ?").get(battleId);
    if (!row) return { ok: false, error: "Battle topilmadi." };
    const settings = getBattleSettings();
    const now = Date.now();
    const existing = db.prepare("SELECT id FROM battle_viewers WHERE battle_id = ? AND user_id = ?").get(battleId, userId);
    if (!existing) {
      const curCount = db.prepare("SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?").get(battleId).c;
      if (curCount >= settings.viewerLimit) {
        return { ok: false, error: "Ushbu battle tomoshabinlar limiti to\u2018lgan." };
      }
      db.prepare(
        "INSERT OR IGNORE INTO battle_viewers (id, battle_id, user_id, joined_at, last_seen_at) VALUES (?, ?, ?, ?, ?)"
      ).run(crypto8.randomUUID(), battleId, userId, new Date(now).toISOString(), now);
    } else {
      db.prepare("UPDATE battle_viewers SET last_seen_at = ? WHERE id = ?").run(now, existing.id);
    }
    this.maybeBroadcastViewerCount(battleId);
    const snap = this.buildSnapshot(battleId, userId);
    return { ok: true, snapshot: snap };
  }
  leaveViewer(battleId, userId) {
    const res = db.prepare("DELETE FROM battle_viewers WHERE battle_id = ? AND user_id = ?").run(battleId, userId);
    if (res.changes > 0) {
      this.maybeBroadcastViewerCount(battleId);
    }
  }
  maybeBroadcastViewerCount(battleId) {
    const now = Date.now();
    const last = this.lastViewerBroadcast.get(battleId) ?? 0;
    if (now - last < VIEWER_BROADCAST_THROTTLE_MS) return;
    this.lastViewerBroadcast.set(battleId, now);
    const viewerCount = db.prepare("SELECT COUNT(*) as c FROM battle_viewers WHERE battle_id = ?").get(battleId).c;
    const seq = this.nextSeq(battleId);
    this.emitBattleEventFn(battleId, {
      type: "battle:viewers",
      battleId,
      seq,
      viewerCount
    });
  }
  sendBattleGift(params) {
    const settings = getBattleSettings();
    if (!settings.enabled) {
      return { ok: false, error: "Live Battle tizimi o\u2018chirilgan.", code: "DISABLED" };
    }
    const cleanIdem = params.idempotencyKey.trim().slice(0, 80);
    if (cleanIdem.length < 4) {
      return { ok: false, error: "Idempotency kaliti yaroqsiz.", code: "BAD_REQUEST" };
    }
    const clientSource = params.clientSource === "bot" ? "bot" : "webapp";
    const nowMs = Date.now();
    const windowArr = (this.giftRateWindows.get(params.senderId) || []).filter(
      (t) => nowMs - t < 6e4
    );
    if (windowArr.length >= settings.giftRatePerMin) {
      return {
        ok: false,
        error: "Sovg\u2018a yuborish tezligi oshib ketdi. Biroz kuting.",
        code: "RATE_LIMIT"
      };
    }
    const tx = db.transaction(() => {
      const prev = db.prepare(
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
      ).get(params.senderId, cleanIdem);
      if (prev) {
        const senderBal = db.prepare("SELECT hearts FROM users WHERE id = ?").get(params.senderId).hearts;
        return {
          ok: true,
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
            giftIcon: prev.gift_icon || "\u{1F381}",
            giftCategory: normalizeGiftCategory(prev.gift_category),
            giftImage: prev.gift_image,
            giftAnimation: prev.gift_animation,
            giftTier: prev.gift_tier,
            effectType: normalizeGiftEffectType(prev.effect_type),
            effectSummary: prev.effect_summary ?? null,
            heartCost: prev.heart_cost,
            pointsAwarded: prev.points_awarded,
            scoreDeltaP1: prev.score_delta_p1 ?? (prev.receiver_id === prev.b_p1_id ? prev.points_awarded : 0),
            scoreDeltaP2: prev.score_delta_p2 ?? (prev.b_p2_id && prev.receiver_id === prev.b_p2_id ? prev.points_awarded : 0),
            comboCount: 1,
            clientSource: prev.client_source,
            createdAt: prev.created_at
          },
          newBalance: senderBal
        };
      }
      const serverNow = Date.now();
      const battle = db.prepare("SELECT * FROM battles WHERE id = ?").get(params.battleId);
      if (!battle) {
        return { ok: false, error: "Battle topilmadi.", code: "NOT_FOUND" };
      }
      if (!isGiftAllowedAtTime(battle.status, battle.ends_at, serverNow)) {
        return {
          ok: false,
          error: "Battle yakunlangan yoki faol emas \u2014 sovg\u2018a qabul qilinmaydi.",
          code: "BATTLE_NOT_ACTIVE"
        };
      }
      if (params.senderId === params.receiverId) {
        return { ok: false, error: "O\u2018zingizga sovg\u2018a yubora olmaysiz.", code: "SELF_GIFT" };
      }
      if (params.senderId === battle.player1_id || battle.player2_id && params.senderId === battle.player2_id) {
        return {
          ok: false,
          error: "Battle ishtirokchilari o\u2018z janglarida sovg\u2018a yubora olmaydi.",
          code: "PARTICIPANT_FORBIDDEN"
        };
      }
      const isP1Target = params.receiverId === battle.player1_id;
      const isP2Target = Boolean(battle.player2_id && params.receiverId === battle.player2_id);
      if (!isP1Target && !isP2Target) {
        return {
          ok: false,
          error: "Sovg\u2018a faqat battle ishtirokchilaridan biriga yuboriladi.",
          code: "INVALID_RECEIVER"
        };
      }
      const gift = db.prepare(
        "SELECT * FROM gift_catalog WHERE (id = ? OR slug = ?) AND is_active = 1 AND is_deleted = 0 LIMIT 1"
      ).get(params.giftId, params.giftId);
      if (!gift) {
        return { ok: false, error: "Sovg\u2018a katalogda topilmadi yoki faol emas.", code: "GIFT_NOT_FOUND" };
      }
      const heartCost = gift.heart_price;
      const effectType = normalizeGiftEffectType(gift.effect_type);
      const giftCategory = normalizeGiftCategory(gift.category);
      const giftIcon = gift.icon || "\u{1F381}";
      const nowIso = new Date(serverNow).toISOString();
      let promoMultiplier = 1;
      const promo = db.prepare(
        `SELECT * FROM battle_promos
           WHERE is_active = 1
             AND promo_type = 'multiplier'
             AND min_gift_hearts <= ?
             AND (starts_at IS NULL OR starts_at <= ?)
             AND (ends_at IS NULL OR ends_at >= ?)
             AND (max_uses_total IS NULL OR used_count < max_uses_total)
           ORDER BY multiplier DESC LIMIT 1`
      ).get(heartCost, nowIso, nowIso);
      if (promo) {
        const userUses = db.prepare(
          "SELECT COUNT(*) as c FROM battle_promo_redemptions WHERE promo_id = ? AND user_id = ?"
        ).get(promo.id, params.senderId).c;
        if (userUses < promo.max_uses_per_user) {
          promoMultiplier = Math.max(1, promo.multiplier);
          db.prepare("UPDATE battle_promos SET used_count = used_count + 1 WHERE id = ?").run(promo.id);
          db.prepare(
            "INSERT INTO battle_promo_redemptions (id, promo_id, user_id, battle_id, created_at) VALUES (?, ?, ?, ?, ?)"
          ).run(crypto8.randomUUID(), promo.id, params.senderId, battle.id, nowIso);
        }
      }
      const debitRes = db.prepare(
        "UPDATE users SET hearts = hearts - ?, updated_at = ? WHERE id = ? AND is_banned = 0 AND hearts >= ?"
      ).run(heartCost, nowIso, params.senderId, heartCost);
      if (debitRes.changes === 0) {
        const senderRow = getUserById(params.senderId);
        if (!senderRow || senderRow.is_banned) {
          return { ok: false, error: "Hisob topilmadi yoki bloklangan.", code: "FORBIDDEN" };
        }
        return {
          ok: false,
          error: `Balansingiz yetarli emas (${heartCost} \u{1F6AC} kerak, sizda ${senderRow.hearts} \u{1F6AC}).`,
          code: "INSUFFICIENT_HEARTS"
        };
      }
      const newBalance = db.prepare("SELECT hearts FROM users WHERE id = ?").get(params.senderId).hearts;
      const senderUser = getUserById(params.senderId);
      const targetDoubleUntil = isP1Target ? battle.p1_double_until ?? 0 : battle.p2_double_until ?? 0;
      const targetFreezeUntil = isP1Target ? battle.p1_freeze_until ?? 0 : battle.p2_freeze_until ?? 0;
      const targetShields = isP1Target ? battle.p1_shields ?? 0 : battle.p2_shields ?? 0;
      const oppFreezeUntil = isP1Target ? battle.p2_freeze_until ?? 0 : battle.p1_freeze_until ?? 0;
      const oppShields = isP1Target ? battle.p2_shields ?? 0 : battle.p1_shields ?? 0;
      const oppScore = isP1Target ? battle.player2_score : battle.player1_score;
      const targetDoubleCol = isP1Target ? "p1_double_until" : "p2_double_until";
      const targetShieldCol = isP1Target ? "p1_shields" : "p2_shields";
      const oppFreezeCol = isP1Target ? "p2_freeze_until" : "p1_freeze_until";
      const oppShieldCol = isP1Target ? "p2_shields" : "p1_shields";
      const isDoubleActive = targetDoubleUntil > serverNow;
      const isFreezeActive = targetFreezeUntil > serverNow;
      let pointsAwarded = 0;
      let scoreDeltaP1 = 0;
      let scoreDeltaP2 = 0;
      let effectSummary = null;
      if (effectType === "double_points_30s") {
        const durSec = gift.effect_duration_sec > 0 ? gift.effect_duration_sec : 30;
        const nextDoubleUntil = Math.max(targetDoubleUntil, serverNow) + durSec * 1e3;
        db.prepare(`UPDATE battles SET ${targetDoubleCol} = ? WHERE id = ?`).run(
          nextDoubleUntil,
          battle.id
        );
        effectSummary = `\u26A1 ${durSec}s 2\xD7 ball faol`;
      } else if (effectType === "shield_block") {
        const nextShields = Math.min(5, targetShields + 1);
        db.prepare(`UPDATE battles SET ${targetShieldCol} = ? WHERE id = ?`).run(
          nextShields,
          battle.id
        );
        effectSummary = `\u{1F6E1} Himoya (${nextShields}\xD7)`;
      } else if (effectType === "freeze_half_10s") {
        if (oppShields > 0) {
          db.prepare(`UPDATE battles SET ${oppShieldCol} = MAX(0, ${oppShieldCol} - 1) WHERE id = ?`).run(
            battle.id
          );
          effectSummary = "\u{1F6E1} Raqib qalqoni Muzni to\u2018sdi!";
        } else {
          const durSec = gift.effect_duration_sec > 0 ? gift.effect_duration_sec : 10;
          const nextFreezeUntil = Math.max(oppFreezeUntil, serverNow) + durSec * 1e3;
          db.prepare(`UPDATE battles SET ${oppFreezeCol} = ? WHERE id = ?`).run(
            nextFreezeUntil,
            battle.id
          );
          effectSummary = `\u{1F9CA} Raqib ${durSec}s \xBD ball`;
        }
      } else if (effectType === "bomb_minus_5pct") {
        if (oppShields > 0) {
          db.prepare(`UPDATE battles SET ${oppShieldCol} = MAX(0, ${oppShieldCol} - 1) WHERE id = ?`).run(
            battle.id
          );
          effectSummary = "\u{1F6E1} Raqib qalqoni Bombani to\u2018sdi!";
        } else {
          const dmg = computeBombDamage(oppScore);
          if (isP1Target) {
            scoreDeltaP2 = -dmg;
          } else {
            scoreDeltaP1 = -dmg;
          }
          effectSummary = dmg > 0 ? `\u{1F4A3} Raqibdan -${dmg} ball (-5%)` : "\u{1F4A3} -5% (raqib bali 0)";
        }
      } else if (effectType === "mystery_box") {
        const outcome = rollMysteryBoxOutcome(crypto8.randomInt(0, 100));
        const afterPromo = promoMultiplier > 1 ? Math.max(outcome.points, Math.round(outcome.points * promoMultiplier)) : outcome.points;
        pointsAwarded = computeModifiedPoints(afterPromo, isDoubleActive, isFreezeActive);
        if (isP1Target) scoreDeltaP1 = pointsAwarded;
        else scoreDeltaP2 = pointsAwarded;
        if (outcome.doubleDurationSec > 0) {
          const nextDoubleUntil = Math.max(targetDoubleUntil, serverNow) + outcome.doubleDurationSec * 1e3;
          db.prepare(`UPDATE battles SET ${targetDoubleCol} = ? WHERE id = ?`).run(
            nextDoubleUntil,
            battle.id
          );
        }
        const modTag = isDoubleActive && !isFreezeActive ? " (2\xD7)" : !isDoubleActive && isFreezeActive ? " (\xBD)" : "";
        effectSummary = `\u{1F381} ${outcome.label}${modTag}`;
      } else {
        const basePts = gift.base_points > 0 ? gift.base_points : heartCost;
        const afterPromo = promoMultiplier > 1 ? Math.max(basePts, Math.round(basePts * promoMultiplier)) : basePts;
        pointsAwarded = computeModifiedPoints(afterPromo, isDoubleActive, isFreezeActive);
        if (isP1Target) scoreDeltaP1 = pointsAwarded;
        else scoreDeltaP2 = pointsAwarded;
        if (isDoubleActive && !isFreezeActive) effectSummary = "\u26A1 2\xD7 ball";
        else if (!isDoubleActive && isFreezeActive) effectSummary = "\u{1F9CA} \xBD ball";
      }
      let isSuspicious = 0;
      let suspiciousReason = null;
      const tenSecAgoIso = new Date(serverNow - 1e4).toISOString();
      const burstCount = db.prepare(
        "SELECT COUNT(*) as c FROM battle_gifts WHERE sender_id = ? AND created_at >= ?"
      ).get(params.senderId, tenSecAgoIso).c;
      if (burstCount >= 8) {
        isSuspicious = 1;
        suspiciousReason = "10 soniya ichida g\u2018ayritabiiy tezlikda sovg\u2018alar yuborildi";
      } else {
        const dayAgoIso = new Date(serverNow - 24 * 60 * 60 * 1e3).toISOString();
        const reciprocal = db.prepare(
          "SELECT COUNT(*) as c FROM battle_gifts WHERE sender_id = ? AND receiver_id = ? AND created_at >= ?"
        ).get(params.receiverId, params.senderId, dayAgoIso);
        if (reciprocal.c >= 5) {
          isSuspicious = 1;
          suspiciousReason = "Juft akkauntlar o\u2018rtasida o\u2018zaro sovg\u2018a almashinuvi aniqlandi";
        }
      }
      const txId = crypto8.randomUUID();
      const giftRowId = crypto8.randomUUID();
      const receiverRow = getUserById(params.receiverId);
      const receiverName = receiverRow?.username || params.receiverId;
      db.prepare(
        "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
      ).run(
        txId,
        params.senderId,
        -heartCost,
        `Live Battle sovg\u2018asi: ${giftIcon} ${gift.name} \u2192 @${receiverName}`,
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
          crypto8.randomUUID(),
          battle.id,
          params.senderId,
          params.receiverId,
          suspiciousReason,
          burstCount >= 12 ? "high" : "medium",
          `Sovg\u2018a: ${giftIcon} ${gift.name} (${heartCost} \u{1F6AC}) \xB7 Manba: ${clientSource}`,
          nowIso
        );
      }
      if (scoreDeltaP1 !== 0) {
        db.prepare(
          "UPDATE battles SET player1_score = MAX(0, player1_score + ?) WHERE id = ?"
        ).run(scoreDeltaP1, battle.id);
      }
      if (scoreDeltaP2 !== 0) {
        db.prepare(
          "UPDATE battles SET player2_score = MAX(0, player2_score + ?) WHERE id = ?"
        ).run(scoreDeltaP2, battle.id);
      }
      const giftEvent = {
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
        createdAt: nowIso
      };
      return { ok: true, duplicate: false, giftEvent, newBalance };
    });
    const res = tx.immediate();
    if (!res.ok) return res;
    if (!res.duplicate) {
      windowArr.push(nowMs);
      this.giftRateWindows.set(params.senderId, windowArr);
      const comboKey = `${params.battleId}:${params.senderId}:${params.receiverId}:${res.giftEvent.giftId}`;
      const prevCombo = this.comboTracker.get(comboKey);
      const comboCount = prevCombo && nowMs - prevCombo.lastAt <= 4500 ? Math.min(99, prevCombo.count + 1) : 1;
      this.comboTracker.set(comboKey, { count: comboCount, lastAt: nowMs });
      res.giftEvent.comboCount = comboCount;
      this.syncUserFn(params.senderId);
      this.enqueueGiftBroadcast(params.battleId, res.giftEvent);
      this.onMutationFn?.();
    }
    const snapshot = this.buildSnapshot(params.battleId, params.senderId);
    return {
      ok: true,
      duplicate: res.duplicate,
      giftEvent: res.giftEvent,
      newBalance: res.newBalance,
      snapshot
    };
  }
  enqueueGiftBroadcast(battleId, giftEvent) {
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
  flushGiftBatch(battleId) {
    const bucket = this.giftBatchQueues.get(battleId);
    if (!bucket) return;
    if (bucket.timer) {
      clearTimeout(bucket.timer);
      bucket.timer = null;
    }
    if (bucket.gifts.length === 0) return;
    const gifts = bucket.gifts.splice(0, bucket.gifts.length);
    const snap = this.buildSnapshot(battleId, "");
    if (!snap) return;
    const seq = this.nextSeq(battleId);
    snap.seq = seq;
    this.emitBattleEventFn(battleId, {
      type: "battle:gifts-batch",
      battleId,
      seq,
      gifts,
      snapshot: snap
    });
    const nowMs = Date.now();
    if (nowMs - this.lastListUpdateBroadcast >= 4e3) {
      this.lastListUpdateBroadcast = nowMs;
      this.emitListUpdated();
    }
  }
  getLeaderboard(period, viewerId) {
    const startIso = getTashkentPeriodStartIso(period);
    const dateClause = startIso ? "AND b.finished_at >= ?" : "";
    const dateParams = startIso ? [startIso] : [];
    const rows = db.prepare(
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
    ).all(...dateParams);
    const entries = rows.map((r, idx) => ({
      rank: idx + 1,
      userId: r.id,
      displayName: r.display_name || r.username,
      username: r.username,
      avatarId: r.avatar_id || "gentleman",
      avatarUrl: r.avatar_url ?? null,
      rankTitle: calculateRankProgress(r.rating).currentRank.title,
      battlesPlayed: r.battles_played,
      wins: r.wins,
      draws: r.draws,
      losses: r.losses,
      totalScore: r.total_score,
      totalGiftsReceived: r.total_score
    }));
    const giftDateClause = startIso ? "AND bg.created_at >= ?" : "";
    const supporterRows = db.prepare(
      `SELECT u.id, u.display_name, u.username,
                COALESCE(SUM(bg.heart_cost), 0) as total_sent,
                COUNT(*) as gifts_count
         FROM battle_gifts bg
         JOIN users u ON u.id = bg.sender_id
         WHERE bg.refunded_at IS NULL AND u.is_banned = 0 ${giftDateClause}
         GROUP BY u.id
         ORDER BY total_sent DESC, gifts_count DESC
         LIMIT 10`
    ).all(...dateParams);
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
        giftsCount: s.gifts_count
      }))
    };
  }
  getUserBattleStats(userId) {
    const agg = db.prepare(
      `SELECT
           COUNT(*) as battles_played,
           SUM(CASE WHEN winner_id = ? THEN 1 ELSE 0 END) as wins,
           SUM(CASE WHEN is_draw = 1 THEN 1 ELSE 0 END) as draws,
           SUM(CASE WHEN winner_id IS NOT NULL AND winner_id != ? AND is_draw = 0 THEN 1 ELSE 0 END) as losses,
           COALESCE(SUM(CASE WHEN player1_id = ? THEN player1_score ELSE player2_score END), 0) as total_score
         FROM battles
         WHERE status = 'FINISHED' AND (player1_id = ? OR player2_id = ?)`
    ).get(userId, userId, userId, userId, userId);
    const sentTotal = db.prepare(
      "SELECT COALESCE(SUM(heart_cost), 0) as s FROM battle_gifts WHERE sender_id = ? AND refunded_at IS NULL"
    ).get(userId).s;
    const recvTotal = db.prepare(
      "SELECT COALESCE(SUM(heart_cost), 0) as s FROM battle_gifts WHERE receiver_id = ? AND refunded_at IS NULL"
    ).get(userId).s;
    const recentRows = db.prepare(
      `SELECT b.*, u1.display_name as p1_name, u1.username as p1_user,
                u2.display_name as p2_name, u2.username as p2_user
         FROM battles b
         JOIN users u1 ON u1.id = b.player1_id
         LEFT JOIN users u2 ON u2.id = b.player2_id
         WHERE (b.player1_id = ? OR b.player2_id = ?) AND b.status IN ('FINISHED','CANCELLED')
         ORDER BY COALESCE(b.finished_at, b.created_at) DESC
         LIMIT 10`
    ).all(userId, userId);
    const collectionRows = db.prepare(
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
    ).all(userId);
    const giftCollection = collectionRows.map((c) => ({
      giftId: c.gift_id,
      slug: c.slug,
      name: c.name,
      icon: c.icon || "\u{1F381}",
      image: c.image || "",
      category: normalizeGiftCategory(c.category),
      tier: c.tier,
      heartPrice: c.heart_price,
      effectType: normalizeGiftEffectType(c.effect_type),
      count: c.count,
      totalSpent: c.total_spent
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
      winRate: battlesPlayed > 0 ? Math.round(wins / battlesPlayed * 100) : 0,
      totalScoreEarned: agg.total_score || 0,
      totalGiftsSentHearts: sentTotal,
      totalGiftsReceivedHearts: recvTotal,
      giftCollection,
      recentBattles: recentRows.map((b) => {
        const amP1 = b.player1_id === userId;
        const myScore = amP1 ? b.player1_score : b.player2_score;
        const oppScore = amP1 ? b.player2_score : b.player1_score;
        const oppName = amP1 ? b.p2_name || b.p2_user || "Raqib" : b.p1_name || b.p1_user;
        const oppUser = amP1 ? b.p2_user || "\u2014" : b.p1_user;
        const outcome = b.status === "CANCELLED" ? "cancelled" : b.is_draw ? "draw" : b.winner_id === userId ? "win" : "loss";
        return {
          id: b.id,
          opponentName: oppName,
          opponentUsername: oppUser,
          myScore,
          opponentScore: oppScore,
          outcome,
          finishedAt: b.finished_at || b.created_at
        };
      })
    };
  }
  getAdminOverview() {
    const todayStart = getTashkentPeriodStartIso("daily");
    const activeBattles = db.prepare("SELECT COUNT(*) as c FROM battles WHERE status IN ('READY','COUNTDOWN','ACTIVE')").get().c;
    const waitingBattles = db.prepare("SELECT COUNT(*) as c FROM battles WHERE status = 'WAITING'").get().c;
    const finishedToday = db.prepare("SELECT COUNT(*) as c FROM battles WHERE status = 'FINISHED' AND finished_at >= ?").get(todayStart).c;
    const totalBattles = db.prepare("SELECT COUNT(*) as c FROM battles").get().c;
    const giftStats = db.prepare(
      "SELECT COALESCE(SUM(heart_cost), 0) as vol, COUNT(*) as cnt FROM battle_gifts WHERE refunded_at IS NULL"
    ).get();
    const suspiciousFlagsCount = db.prepare("SELECT COUNT(*) as c FROM battle_suspicious_flags").get().c;
    const onlineSpectatorsCount = db.prepare("SELECT COUNT(*) as c FROM battle_viewers").get().c;
    const recentBattleRows = db.prepare("SELECT * FROM battles ORDER BY created_at DESC LIMIT 30").all();
    const flagRows = db.prepare(
      `SELECT f.*, u1.username as sender_username, u2.username as receiver_username
         FROM battle_suspicious_flags f
         JOIN users u1 ON u1.id = f.sender_id
         JOIN users u2 ON u2.id = f.receiver_id
         ORDER BY f.created_at DESC
         LIMIT 30`
    ).all();
    const suspiciousFlags = flagRows.map((f) => ({
      id: f.id,
      battleId: f.battle_id,
      senderId: f.sender_id,
      senderUsername: f.sender_username,
      receiverId: f.receiver_id,
      receiverUsername: f.receiver_username,
      reason: f.reason,
      severity: f.severity,
      details: f.details,
      createdAt: f.created_at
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
        onlineSpectatorsCount
      },
      recentBattles: recentBattleRows.map((r) => this.mapBattleSummary(r)).filter((b) => b !== null),
      suspiciousFlags
    };
  }
};

// server/telegramBot.ts
function isPrivateAiStudioDevUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.hostname.toLowerCase().startsWith("ais-dev-") && parsed.hostname.toLowerCase().endsWith(".run.app");
  } catch {
    return false;
  }
}
function validateTelegramWebAppUrl(url) {
  if (!url) {
    return {
      ok: false,
      isAiStudioDevUrl: false,
      reason: "TELEGRAM_WEBAPP_URL sozlanmagan."
    };
  }
  if (!isHttpsUrl(url)) {
    return {
      ok: false,
      isAiStudioDevUrl: false,
      reason: "TELEGRAM_WEBAPP_URL faqat https:// bilan boshlanishi shart."
    };
  }
  if (isPrivateAiStudioDevUrl(url)) {
    return {
      ok: false,
      isAiStudioDevUrl: true,
      reason: "ais-dev-* manzili Google akkauntga kirishni talab qiladi va Telegram WebApp ichida ochilmaydi. Ommaviy ais-pre-* yoki deploy qilingan HTTPS domenni ishlating."
    };
  }
  return { ok: true, isAiStudioDevUrl: false, reason: null };
}
function loadTelegramBotConfig() {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || "";
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME?.trim() || "").replace(/^@/, "");
  const webAppUrl = (process.env.TELEGRAM_WEBAPP_URL?.trim() || process.env.APP_URL?.trim() || "").replace(/\/+$/, "");
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || "";
  const isProduction = process.env.NODE_ENV === "production";
  return { botToken, botUsername, webAppUrl, webhookSecret, isProduction };
}
function escapeHtml(value) {
  return value.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}
function isHttpsUrl(url) {
  try {
    const parsed = new URL(url);
    return parsed.protocol === "https:";
  } catch {
    return false;
  }
}
function appendStartAppParam(webAppUrl, startParam) {
  if (!startParam || !webAppUrl) return webAppUrl;
  try {
    const parsed = new URL(webAppUrl);
    parsed.searchParams.set("startapp", startParam);
    return parsed.toString();
  } catch {
    return webAppUrl;
  }
}
function isBotAdminUser(telegramUserId, userRow) {
  if (userRow?.role === "admin" && !userRow.is_banned) return true;
  if (telegramUserId !== void 0 && telegramUserId !== null) {
    return isTelegramIdInAdminAllowlist(String(telegramUserId));
  }
  return false;
}
function resolveBotNewsConfig() {
  const rawUrl = getAppConfig("news_channel_url");
  const newsUrl = sanitizeTelegramChannelUrl(rawUrl);
  const rawLabel = (getAppConfig("news_channel_label") || "").trim().slice(0, 40);
  const newsLabel = rawLabel || "\u{1F4F0} Yangiliklar";
  return { newsUrl, newsLabel };
}
function buildMainKeyboard(webAppUrl, startParam, options = {}) {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    const targetUrl = appendStartAppParam(webAppUrl, startParam);
    const label = startParam && startParam.startsWith("battle_") ? "\u2694\uFE0F Battle arenasiga kirish" : startParam && startParam.startsWith("room_") ? "\u{1F6AA} Xonaga kirish" : "\u{1F3AD} O\u2018ynash";
    kb.webApp(label, targetUrl).row();
  } else {
    kb.text("\u{1F3AD} O\u2018ynash", "play").row();
  }
  const newsLabel = (options.newsLabel || "\u{1F4F0} Yangiliklar").trim() || "\u{1F4F0} Yangiliklar";
  const safeNewsUrl = options.newsUrl ? sanitizeTelegramChannelUrl(options.newsUrl) : null;
  if (safeNewsUrl) {
    kb.url(newsLabel, safeNewsUrl);
  } else {
    kb.text(newsLabel, "news");
  }
  kb.text("\u{1F91D} Do\u2018st taklif qilish", "referral");
  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(webAppUrl).ok) {
      kb.webApp("\u{1F6E1} Admin panel", appendStartAppParam(webAppUrl, "admin"));
    } else {
      kb.text("\u{1F6E1} Admin panel", "admin_panel");
    }
  }
  return kb;
}
var DEFAULT_NEWS_CHANNEL_URL = "https://t.me/MafiamizNews";
var START_WELCOME_CAPTION = [
  "\u{1F3A9} <b>QORA SHAHAR \u2014 RASMIY MAFIA KLUBI</b>",
  "",
  "<i>Shahar uxlamoqda, mafiya esa uyg\u2018oq... Kimga ishonasiz?</i>",
  "",
  "<blockquote>\u{1F575}\uFE0F\u200D\u2642\uFE0F <b>Tungi strategiya va jonli muhokama</b>\n\u2022 6\u201315 o\u2018yinchi, maxfiy rollar va adolatli taqsimot\n\u2022 \u{1F399} Ovozli va matnli bahslar, keskin ovoz berishlar\n\u2022 \u2694\uFE0F 1v1 Live Battle, sovg\u2018alar, VIP darajalar va reyting\n\u2022 \u{1F6AC} Ro\u2018yxatdan o\u2018tish va do\u2018st taklif qilish uchun bonuslar</blockquote>",
  "",
  "\u{1F447} <i>O\u2018yinni boshlash uchun pastdagi tugmani bosing!</i>"
].join("\n");
function resolveStartBannerPhotoPath() {
  const cwd = process.cwd();
  const candidates = [];
  const envPath = process.env.TELEGRAM_START_IMAGE_PATH?.trim();
  const configPath = getAppConfig("bot_start_image_path")?.trim();
  for (const raw of [envPath, configPath]) {
    if (!raw) continue;
    const resolved = path6.resolve(cwd, raw);
    if (resolved.startsWith(cwd + path6.sep) && fs6.existsSync(resolved) && fs6.statSync(resolved).isFile()) {
      candidates.push(resolved);
    }
  }
  for (const rel of [
    "public/assets/start-banner.jpg",
    "public/assets/start-banner.jpeg",
    "public/assets/start-banner.png",
    "public/assets/start-banner.webp",
    "public/assets/mafia-start.jpg",
    "public/assets/mafia-start.jpeg",
    "public/assets/mafia-start.png",
    "public/assets/mafia-start.webp",
    "src/assets/images/noir_mafia_hero_1798052182317.jpg"
  ]) {
    const resolved = path6.resolve(cwd, rel);
    if (resolved.startsWith(cwd + path6.sep) && fs6.existsSync(resolved) && fs6.statSync(resolved).isFile()) {
      candidates.push(resolved);
    }
  }
  return candidates[0] ?? null;
}
function buildStartKeyboard(webAppUrl, startParam, newsUrl) {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp("\u{1F3AE} O'ynash", appendStartAppParam(webAppUrl, startParam)).row();
  } else {
    kb.text("\u{1F3AE} O'ynash", "play").row();
  }
  const safeNewsUrl = sanitizeTelegramChannelUrl(newsUrl) || DEFAULT_NEWS_CHANNEL_URL;
  kb.url("\u{1F4F0} Yangiliklar", safeNewsUrl);
  return kb;
}
function formatBattleStartedFriendMessage(dostName, raqibName) {
  const sanitizeDisplay = (raw) => raw.replace(/[\r\n\t]+/g, " ").trim() || "O\u2018yinchi";
  const safeDost = sanitizeDisplay(dostName);
  const safeRaqib = sanitizeDisplay(raqibName);
  return `\u2694\uFE0F Do'stingiz ${safeDost} battle ga chiqdi (raqibi \u2014 ${safeRaqib})! Kiring va sovg'alar bilan qo'llab-quvvatlang.`;
}
function buildPlayKeyboard(webAppUrl, options = {}) {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp("\u{1F3AD} O\u2018ynash", webAppUrl).row();
  } else {
    kb.text("\u{1F3AD} O\u2018ynash", "play").row();
  }
  const newsLabel = (options.newsLabel || "\u{1F4F0} Yangiliklar").trim() || "\u{1F4F0} Yangiliklar";
  const safeNewsUrl = options.newsUrl ? sanitizeTelegramChannelUrl(options.newsUrl) : null;
  if (safeNewsUrl) {
    kb.url(newsLabel, safeNewsUrl);
  } else {
    kb.text(newsLabel, "news");
  }
  kb.text("\u{1F91D} Do\u2018st taklif qilish", "referral");
  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(webAppUrl).ok) {
      kb.webApp("\u{1F6E1} Admin panel", appendStartAppParam(webAppUrl, "admin"));
    } else {
      kb.text("\u{1F6E1} Admin panel", "admin_panel");
    }
  }
  return kb;
}
var AVATAR_SYNC_TTL_MS = 6 * 60 * 60 * 1e3;
var avatarSyncCache = /* @__PURE__ */ new Map();
function shouldSyncAvatar(telegramUserId, existingRow) {
  const last = avatarSyncCache.get(telegramUserId);
  if (last && Date.now() - last < AVATAR_SYNC_TTL_MS && existingRow?.telegram_photo_url) {
    return false;
  }
  return true;
}
async function syncTelegramAvatarLocally(bot, telegramUserId, existingRow) {
  if (existingRow?.avatar_url && existingRow.avatar_url.startsWith("/api/avatars/") && existingRow.telegram_photo_url !== existingRow.avatar_url) {
    return null;
  }
  try {
    const photos = await bot.api.getUserProfilePhotos(telegramUserId, { limit: 1 });
    const sizes = photos.photos?.[0];
    if (!sizes || sizes.length === 0) return null;
    const chosen = sizes.length >= 2 ? sizes[1] : sizes[0];
    if (!chosen.file_id) return null;
    const file = await bot.api.getFile(chosen.file_id);
    if (!file.file_path) return null;
    if (!/^[a-zA-Z0-9_./-]+$/.test(file.file_path) || file.file_path.includes("..")) {
      return null;
    }
    const downloadUrl = `https://api.telegram.org/file/bot${encodeURIComponent(bot.token)}/${file.file_path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5e3);
    let buffer;
    try {
      const resp = await fetch(downloadUrl, { signal: controller.signal });
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      buffer = Buffer.from(arr);
    } finally {
      clearTimeout(timer);
    }
    if (buffer.length < 32 || buffer.length > 260 * 1024) return null;
    let ext = null;
    if (buffer[0] === 255 && buffer[1] === 216 && buffer[2] === 255) {
      ext = "jpg";
    } else if (buffer[0] === 137 && buffer[1] === 80 && buffer[2] === 78 && buffer[3] === 71) {
      ext = "png";
    } else if (buffer.subarray(0, 4).toString("ascii") === "RIFF" && buffer.subarray(8, 12).toString("ascii") === "WEBP") {
      ext = "webp";
    }
    if (!ext) return null;
    const fileName = `${crypto9.randomUUID()}.${ext}`;
    const resolved = path6.resolve(AVATARS_DIR, fileName);
    if (!resolved.startsWith(AVATARS_DIR + path6.sep)) return null;
    fs6.writeFileSync(resolved, buffer);
    const mime = ext === "png" ? "image/png" : ext === "webp" ? "image/webp" : "image/jpeg";
    saveStoredAsset(`avatars/${fileName}`, mime, buffer);
    if (existingRow?.telegram_photo_url && existingRow.telegram_photo_url.startsWith("/api/avatars/")) {
      const oldFile = path6.basename(existingRow.telegram_photo_url);
      const oldResolved = path6.resolve(AVATARS_DIR, oldFile);
      if (oldResolved.startsWith(AVATARS_DIR + path6.sep) && fs6.existsSync(oldResolved)) {
        fs6.unlinkSync(oldResolved);
      }
      deleteStoredAsset(`avatars/${oldFile}`);
    }
    return `/api/avatars/${fileName}`;
  } catch {
    return null;
  }
}
function toVerifiedUserFromContext(ctx) {
  const from = ctx.from;
  if (!from || from.is_bot) return null;
  return {
    id: from.id,
    first_name: from.first_name?.trim().slice(0, 64),
    last_name: from.last_name?.trim().slice(0, 64),
    username: from.username?.trim().slice(0, 32),
    language_code: from.language_code?.trim().slice(0, 12)
  };
}
function ensureBotUserWithOutcome(ctx, referralCode) {
  const tgUser = toVerifiedUserFromContext(ctx);
  if (!tgUser) return { user: null, isNewAccount: false, referralOutcome: null };
  const { user, isNewAccount, referralOutcome } = upsertTelegramProfileAtomic(tgUser, {
    markLogin: false,
    localAvatarPath: null,
    referralCode: referralCode ?? null
  });
  schedulePgFlush();
  return { user, isNewAccount, referralOutcome: referralOutcome ?? null };
}
function ensureBotUserSync(ctx, referralCode) {
  return ensureBotUserWithOutcome(ctx, referralCode).user;
}
var startBannerFileIdCache = /* @__PURE__ */ new Map();
async function ensureBotUserAsync(ctx, referralCode) {
  const tgUser = toVerifiedUserFromContext(ctx);
  if (tgUser && isPostgresSyncActive()) {
    const localExisting = getUserByTelegramId(String(tgUser.id));
    if (!localExisting) {
      await hydrateUserByTelegramIdFromPg(String(tgUser.id));
    }
  }
  return ensureBotUserWithOutcome(ctx, referralCode).user;
}
function scheduleBackgroundAvatarSync(bot, ctx, existingRow) {
  const tgUser = toVerifiedUserFromContext(ctx);
  if (!tgUser || !shouldSyncAvatar(tgUser.id, existingRow)) return;
  avatarSyncCache.set(tgUser.id, Date.now());
  void (async () => {
    try {
      const localAvatarPath = await syncTelegramAvatarLocally(bot, tgUser.id, existingRow);
      if (localAvatarPath) {
        if (isPostgresSyncActive()) {
          await hydrateUserByTelegramIdFromPg(String(tgUser.id));
        }
        upsertTelegramProfileAtomic(tgUser, {
          markLogin: false,
          localAvatarPath
        });
        schedulePgFlush();
      }
    } catch {
      avatarSyncCache.delete(tgUser.id);
    }
  })();
}
function formatProfileMessage(user) {
  const vipActive = expireUserVipIfNeededSync(user);
  const lvl = resolveLevelFromExp(user.exp ?? 0, getLevelConfigsFromDb());
  const gameUsername = escapeHtml(user.username);
  const joinedDate = new Date(user.created_at).toLocaleDateString("uz-UZ");
  const vipLine = vipActive ? `\u{1F451} VIP (${escapeHtml((user.vip_tier || "gold").toUpperCase())}) \u2014 ${escapeHtml(formatVipRemaining(user.vip_expires_at) || "Faol")}` : "Oddiy";
  return [
    "<b>\u{1F464} \xABQORA SHAHAR\xBB PROFILI</b>",
    "",
    `\u25AA\uFE0F <b>Username:</b> @${gameUsername}`,
    `\u25AA\uFE0F <b>Daraja:</b> L${lvl.level} \u2014 ${escapeHtml(lvl.title)} (${lvl.exp} EXP)`,
    `\u25AA\uFE0F <b>Maqom:</b> ${vipLine}`,
    `\u25AA\uFE0F <b>Balans:</b> ${user.hearts} \u{1F6AC}`,
    `\u25AA\uFE0F <b>Ketma-ket g\u2018alaba:</b> ${user.win_streak ?? 0}`,
    `\u25AA\uFE0F <b>A\u2019zo bo\u2018lgan sana:</b> ${escapeHtml(joinedDate)}`,
    "",
    "<i>Profil, EXP, daraja va VIP maqomingiz o\u2018yin bilan real vaqtda sinxronlanadi.</i>"
  ].join("\n");
}
function formatStatsMessage(user) {
  const vipActive = expireUserVipIfNeededSync(user);
  const lvl = resolveLevelFromExp(user.exp ?? 0, getLevelConfigsFromDb());
  const winRate = user.games_played > 0 ? Math.round(user.wins / user.games_played * 100) : 0;
  const nextExpText = lvl.nextLevelMinExp !== null ? `${lvl.exp} / ${lvl.nextLevelMinExp} EXP` : `${lvl.exp} EXP (Maksimal)`;
  return [
    "<b>\u{1F4CA} \xABQORA SHAHAR\xBB STATISTIKASI</b>",
    "",
    `\u25AA\uFE0F <b>O\u2018yinchi:</b> @${escapeHtml(user.username)}`,
    `\u25AA\uFE0F <b>Daraja:</b> L${lvl.level} \xB7 ${escapeHtml(lvl.title)} (${escapeHtml(nextExpText)})`,
    `\u25AA\uFE0F <b>VIP:</b> ${vipActive ? "Faol \u{1F451}" : "Faol emas"}`,
    `\u25AA\uFE0F <b>O\u2018ynalgan partiyalar:</b> ${user.games_played}`,
    `\u25AA\uFE0F <b>G\u2018alabalar:</b> ${user.wins}`,
    `\u25AA\uFE0F <b>Mag\u2018lubiyatlar:</b> ${user.losses}`,
    `\u25AA\uFE0F <b>Ketma-ket g\u2018alaba:</b> ${user.win_streak ?? 0} (rekord: ${user.best_win_streak ?? 0})`,
    `\u25AA\uFE0F <b>G\u2018alaba foizi:</b> ${winRate}%`,
    `\u25AA\uFE0F <b>Balans:</b> ${user.hearts} \u{1F6AC}`
  ].join("\n");
}
function formatVipMessage(user) {
  const vipActive = expireUserVipIfNeededSync(user);
  const plans = listVipPlans(false);
  const lines = ["<b>\u{1F451} \xABQORA SHAHAR\xBB \u2014 VIP PREMIUM</b>", ""];
  if (vipActive) {
    lines.push(
      `\u2705 <b>Sizning VIP maqomingiz faol!</b>`,
      `\u25AA\uFE0F <b>Daraja:</b> ${escapeHtml((user.vip_tier || "gold").toUpperCase())}`,
      `\u25AA\uFE0F <b>Qolgan muddat:</b> ${escapeHtml(formatVipRemaining(user.vip_expires_at) || "Faol")}`,
      ""
    );
  } else {
    lines.push("Hozircha sizda faol VIP obuna yo\u2018q.", "");
  }
  lines.push("<b>Mavjud VIP tariflar:</b>");
  for (const plan of plans) {
    lines.push(`\u2022 <b>${escapeHtml(plan.name)}</b> \u2014 ${plan.priceHearts} \u{1F6AC} (${plan.durationDays} kun)`);
  }
  lines.push(
    "",
    "<i>VIP faqat vizual bezaklar, ramkalar, fonlar va sovg\u2018alarni ochadi. O\u2018yin natijalariga ta\u2019sir qilmaydi.</i>"
  );
  return lines.join("\n");
}
function formatReferralInviteReply(user, config, botUsername, options = {}) {
  const summary = getUserReferralSummary(
    user.id,
    config.webAppUrl,
    botUsername || config.botUsername
  );
  const lines = [
    "<b>\u{1F91D} \xABQORA SHAHAR\xBB \u2014 DO\u2018ST TAKLIF QILISH</b>",
    "",
    `Har bir yangi ro\u2018yxatdan o\u2018tgan do\u2018stingiz uchun hisobingizga <b>+${summary.rewardHeartsPerInvite} \u{1F6AC}</b> beriladi va bot orqali xabar yuboriladi!`,
    "",
    `\u25AA\uFE0F <b>Sizning taklif havolangiz:</b>`,
    `<code>${escapeHtml(summary.inviteUrl)}</code>`,
    "",
    `\u25AA\uFE0F <b>Taklif qilingan do\u2018stlar:</b> ${summary.invitedCount} ta`,
    `\u25AA\uFE0F <b>Jami ishlab topilgan:</b> +${summary.totalHeartsEarned} \u{1F6AC}`
  ];
  const kb = new InlineKeyboard();
  const shareParams = new URLSearchParams({
    url: summary.inviteUrl,
    text: "\xABQora Shahar\xBB Mafia o\u2018yiniga mening havolam orqali qo\u2018shiling va 50 \u{1F6AC} bonus oling!"
  });
  kb.url("\u{1F4E4} Do\u2018stga yuborish", `https://t.me/share/url?${shareParams.toString()}`).row();
  if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
    kb.webApp("\u{1F3AD} O\u2018ynash", config.webAppUrl);
  } else {
    kb.text("\u{1F3AD} O\u2018ynash", "play");
  }
  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp("\u{1F6E1} Admin panel", appendStartAppParam(config.webAppUrl, "admin"));
    } else {
      kb.text("\u{1F6E1} Admin panel", "admin_panel");
    }
  }
  return { text: lines.join("\n"), replyMarkup: kb };
}
async function sendReferralRewardTelegramMessage(bot, config, info) {
  if (!info.referrerTelegramId || !/^\d+$/.test(info.referrerTelegramId)) return;
  try {
    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp("\u{1F3AD} O\u2018ynash", config.webAppUrl).row();
    }
    kb.text("\u{1F91D} Yana do\u2018st taklif qilish", "referral");
    await bot.api.sendMessage(
      info.referrerTelegramId,
      `\u{1F389} <b>Sizning do\u2018stingiz:</b> @${escapeHtml(info.referredUsername)} botdan ro\u2018yxatdan o\u2018tdi va sizga <b>${info.rewardAmount} \u{1F6AC}</b> berildi!`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  } catch {
  }
}
function formatHelpMessage(config) {
  const lines = [
    "<b>\u2139\uFE0F YORDAM \u2014 \xABQORA SHAHAR\xBB</b>",
    "",
    "\u{1F3AD} <b>Qanday boshlash kerak?</b>",
    "1. Pastdagi <b>\xAB\u{1F3AD} O\u2018ynash\xBB</b> tugmasini bosing.",
    "2. Telegram hisobingiz orqali avtomatik profilingiz ochiladi \u2014 parol kerak emas.",
    "3. Istalgan stoldan joy oling yoki do\u2018stlar uchun shaxsiy stol yarating.",
    "",
    "<b>Mavjud buyruqlar:</b>",
    "/start \u2014 Botni boshlash va o\u2018yinni ochish",
    "/invite \u2014 Do\u2018st taklif qilish havolasi (+\u{1F6AC})",
    "/battle \u2014 \u2694\uFE0F Live Battle arenasi",
    "/vip \u2014 VIP Premium holati va tariflar",
    "/news \u2014 Yangiliklar va rasmiy kanal",
    "/profile \u2014 Profilingiz ma\u2019lumotlari",
    "/stats \u2014 O\u2018yin statistikangiz",
    "/rules \u2014 Mafia qoidalari va rollar",
    "/help \u2014 Ushbu yordam oynasi"
  ];
  const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
  if (!urlCheck.ok) {
    lines.push(
      "",
      `<i>Eslatma: ${escapeHtml(urlCheck.reason || "WebApp tugmasi ommaviy HTTPS manzil sozlanganda faollashadi.")}</i>`
    );
  }
  return lines.join("\n");
}
function formatRulesMessage() {
  const customRules = (getAppConfig("bot_rules_text") || "").trim();
  if (customRules) {
    return `<b>\u{1F4DC} \xABQORA SHAHAR\xBB \u2014 QOIDALAR</b>

${escapeHtml(customRules)}`;
  }
  const activeRoles = Object.values(ROLE_DEFINITIONS).filter((r) => r.isImplemented);
  const roleLines = activeRoles.map(
    (r) => `\u2022 <b>${escapeHtml(r.name)}:</b> ${escapeHtml(r.summary)}`
  );
  return [
    "<b>\u{1F4DC} \xABQORA SHAHAR\xBB \u2014 QOIDALAR</b>",
    "",
    "Har bir partiya boshida rollar serverda <b>mutlaqo tasodifiy</b> (CSPRNG) taqsimlanadi.",
    "\u2022 <b>Tun:</b> Maxfiy rollar o\u2018z harakatini bajaradi.",
    "\u2022 <b>Tong va muhokama:</b> Shahar dalillarni tahlil qiladi.",
    "\u2022 <b>Ovoz berish:</b> Gumondor shahar qarori bilan chetlatiladi.",
    "\u2022 <b>G\u2018alaba:</b> Tinch aholi barcha Mafia a\u2019zolarini fosh qiladi, yoki Mafia son jihatdan ustun keladi.",
    "",
    "<b>Faol rollar:</b>",
    ...roleLines
  ].join("\n");
}
function formatNewsBroadcastReply(webAppUrl, isAdmin) {
  const { newsUrl, newsLabel } = resolveBotNewsConfig();
  const posts = listNewsItems(false, 4);
  const lines = ["<b>\u{1F4F0} \xABQORA SHAHAR\xBB YANGILIKLARI</b>"];
  if (posts.length > 0) {
    lines.push("");
    for (const post of posts) {
      lines.push(`<b>\u25AA\uFE0F ${escapeHtml(post.title)}</b>`);
      lines.push(escapeHtml(post.body));
      lines.push("");
    }
  } else if (newsUrl) {
    lines.push("", "Eng so\u2018nggi yangiliklar, turnirlar va e\u2019lonlarni rasmiy kanalimizda kuzatib boring.");
  } else {
    lines.push("", "Hozircha yangi e\u2019lonlar joylanmagan.");
  }
  const kb = new InlineKeyboard();
  if (newsUrl) {
    kb.url(newsLabel, newsUrl).row();
  }
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp("\u{1F3AD} O\u2018ynash", webAppUrl);
  } else {
    kb.text("\u{1F3AD} O\u2018ynash", "play");
  }
  if (isAdmin && validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.row().webApp("\u{1F6E1} Admin panel", appendStartAppParam(webAppUrl, "admin"));
  }
  return { text: lines.join("\n").trim(), replyMarkup: kb };
}
async function sendFriendRequestTelegramMessage(bot, payload) {
  if (!payload.recipientTelegramId || !/^\d+$/.test(payload.recipientTelegramId)) return;
  try {
    const kb = new InlineKeyboard().text("\u2705 Qabul qilish", `fr_accept:${payload.requestId}`).text("\u274C Rad etish", `fr_reject:${payload.requestId}`);
    const senderLabel = escapeHtml(payload.senderDisplayName || payload.senderUsername);
    const handlePart = payload.senderUsername && payload.senderDisplayName !== payload.senderUsername ? ` (@${escapeHtml(payload.senderUsername)})` : "";
    await bot.api.sendMessage(
      payload.recipientTelegramId,
      `\u{1F91D} <b>Yangi do\u2018stlik taklifi!</b>

<b>${senderLabel}</b>${handlePart} sizga do\u2018st bo\u2018lish taklifini yubordi.`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  } catch {
  }
}
async function sendFriendAcceptedTelegramMessages(bot, config, payload) {
  if (payload.action !== "accept") return;
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
    kb.webApp("\u{1F3AD} O\u2018ynash", config.webAppUrl);
  }
  if (payload.senderTelegramId && /^\d+$/.test(payload.senderTelegramId)) {
    try {
      const recLabel = escapeHtml(payload.recipientDisplayName || payload.recipientUsername);
      await bot.api.sendMessage(
        payload.senderTelegramId,
        `\u2705 <b>${recLabel}</b> (@${escapeHtml(payload.recipientUsername)}) do\u2018stlik taklifingizni qabul qildi! Endi siz do\u2018stsiz.`,
        { parse_mode: "HTML", reply_markup: kb }
      );
    } catch {
    }
  }
  if (payload.recipientTelegramId && /^\d+$/.test(payload.recipientTelegramId)) {
    try {
      const sendLabel = escapeHtml(payload.senderDisplayName || payload.senderUsername);
      await bot.api.sendMessage(
        payload.recipientTelegramId,
        `\u{1F389} Siz va <b>${sendLabel}</b> (@${escapeHtml(payload.senderUsername)}) endi do\u2018st bo\u2018ldingiz!`,
        { parse_mode: "HTML", reply_markup: kb }
      );
    } catch {
    }
  }
}
function createTelegramBot(config, getBattleManager) {
  const bot = new Bot(config.botToken);
  bot.catch((err) => {
    console.error("[TelegramBot] Error handling update:", err.error instanceof Error ? err.error.message : "Unknown error");
  });
  const getKeyboardOptions = (ctx, userRow) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    return {
      isAdmin: isBotAdminUser(ctx.from?.id, userRow),
      newsUrl,
      newsLabel
    };
  };
  bot.command("start", async (ctx) => {
    const rawPayload = typeof ctx.match === "string" ? ctx.match.trim() : "";
    const parsedStart = parseStartParam(rawPayload);
    const referralCode = parsedStart?.type === "referral" ? parsedStart.value : null;
    const startParam = parsedStart ? parsedStart.type === "referral" ? `ref_${parsedStart.value}` : parsedStart.type === "battle" ? `battle_${parsedStart.value}` : `room_${parsedStart.value}` : null;
    if (parsedStart?.type === "battle" && isPostgresSyncActive()) {
      const tgUser = toVerifiedUserFromContext(ctx);
      if (tgUser && !getUserByTelegramId(String(tgUser.id))) {
        await hydrateUserByTelegramIdFromPg(String(tgUser.id));
      }
    }
    const { user, isNewAccount, referralOutcome } = ensureBotUserWithOutcome(ctx, referralCode);
    let welcomeText = START_WELCOME_CAPTION;
    let usePlainStartKeyboard = true;
    if (parsedStart?.type === "battle") {
      usePlainStartKeyboard = false;
      const bm = getBattleManager();
      const inviteToken = parsedStart.value;
      if (bm && user) {
        let battleSummary = bm.getBattleByInviteToken(inviteToken);
        if (!battleSummary && isPostgresSyncActive()) {
          await hydrateBattleByInviteTokenFromPg(inviteToken);
          battleSummary = bm.getBattleByInviteToken(inviteToken);
        }
        if (!battleSummary) {
          welcomeText = [
            "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE TAKLIFI</b>",
            "",
            "Bu battle taklifi topilmadi yoki o\u2018chirilgan.",
            "Yangi jang boshlash uchun pastdagi tugma orqali ilovaga kiring."
          ].join("\n");
        } else if (battleSummary.player1.userId === user.id) {
          welcomeText = [
            "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 SIZNING BATTLE TAKLIFINGIZ</b>",
            "",
            battleSummary.status === "WAITING" ? "Raqib ushbu bot havolasi orqali <b>Start</b> bosishini kuting." : battleSummary.player2 ? `Raqib qo\u2018shildi: <b>${escapeHtml(battleSummary.player2.displayName)}</b>!` : "Battle holatini ko\u2018rish uchun arenaga kiring.",
            "Pastdagi tugmani bosib arenani oching."
          ].join("\n");
        } else if (battleSummary.player2?.userId === user.id && battleSummary.status !== "WAITING") {
          welcomeText = [
            "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 SIZ ALLAQACHON RAQIBSIZ!</b>",
            "",
            `Raqibingiz: <b>${escapeHtml(battleSummary.player1.displayName)}</b>`,
            "Arenaga kirib <b>\xABTayyorman\xBB</b> tugmasini bosing va jangni boshlang."
          ].join("\n");
        } else if (battleSummary.status === "WAITING") {
          const joinRes = bm.acceptBattleInvite(battleSummary.id, user.id);
          if (joinRes.ok) {
            void flushPgChangesNow().catch(() => {
            });
            const opponentName = joinRes.battle.player1.displayName;
            welcomeText = [
              "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 SIZ RAQIB SIFATIDA QO\u2018SHILDINGIZ!</b>",
              "",
              `Raqibingiz: <b>${escapeHtml(opponentName)}</b>`,
              "Pastdagi tugmani bosib arenaga kiring va <b>\xABTayyorman\xBB</b> tugmasini bosing!"
            ].join("\n");
            const creatorRow = getUserById(joinRes.battle.player1.userId);
            if (creatorRow?.telegram_id && /^\d+$/.test(creatorRow.telegram_id) && creatorRow.id !== user.id) {
              const creatorKb = new InlineKeyboard();
              if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
                creatorKb.webApp(
                  "\u2694\uFE0F Battle arenasiga kirish",
                  appendStartAppParam(config.webAppUrl, `battle_${joinRes.battle.inviteToken}`)
                );
              }
              const joinerLabel = user.display_name || user.username;
              void bot.api.sendMessage(
                creatorRow.telegram_id,
                `\u2694\uFE0F <b>${escapeHtml(joinerLabel)}</b> (@${escapeHtml(user.username)}) sizning havolangiz orqali Battle\u2019ga <b>raqib</b> sifatida qo\u2018shildi!

Arenaga kirib \xABTayyorman\xBB tugmasini bosing.`,
                { parse_mode: "HTML", reply_markup: creatorKb }
              ).catch(() => {
              });
            }
          } else {
            welcomeText = [
              "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE TAKLIFI</b>",
              "",
              `\u26A0\uFE0F ${escapeHtml(joinRes.error)}`,
              "Arenani ochish yoki boshqa jang topish uchun pastdagi tugmani bosing."
            ].join("\n");
          }
        } else if (battleSummary.status === "FINISHED" || battleSummary.status === "CANCELLED") {
          welcomeText = [
            "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE</b>",
            "",
            "Bu battle yakunlangan yoki bekor qilingan.",
            "Yangi duel boshlash uchun pastdagi tugmani bosing!"
          ].join("\n");
        } else {
          welcomeText = [
            "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE TAKLIFI</b>",
            "",
            "Bu battle\u2019ga raqib allaqachon qo\u2018shilgan.",
            "Pastdagi tugmani bosib arenani <b>tomoshabin</b> sifatida kuzatishingiz mumkin."
          ].join("\n");
        }
      } else {
        welcomeText = [
          "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE TAKLIFI</b>",
          "",
          "Sizni jonli 1v1 Battle arenasiga taklif qilishdi!",
          "Pastdagi tugmani bosib arenaga kiring, tomoshabin bo\u2018ling yoki bellashuvni boshlang."
        ].join("\n");
      }
    } else if (parsedStart?.type === "room") {
      usePlainStartKeyboard = false;
      welcomeText = [
        "<b>\xABQORA SHAHAR\xBB \u2014 XONA TAKLIFI</b>",
        "",
        "Sizni do\u2018stingiz Mafia o\u2018yin xonasiga taklif qildi!",
        "Pastdagi tugmani bosib to\u2018g\u2018ridan-to\u2018g\u2018ri xonaga kiring."
      ].join("\n");
    } else if (parsedStart?.type === "referral") {
      usePlainStartKeyboard = false;
      welcomeText = [
        "<b>\xABQORA SHAHAR\xBB</b>",
        "",
        "Siz do\u2018stingizning taklif havolasi orqali keldingiz.",
        isNewAccount ? "Hisobingiz yaratildi: sizga <b>3 ta bepul o\u2018yin</b> va <b>50 \u{1F6AC}</b> boshlang\u2018ich bonus berildi!" : "O\u2018yinni boshlash uchun quyidagi tugmani bosing!"
      ].join("\n");
    }
    const kbOptions = getKeyboardOptions(ctx, user);
    const replyMarkup = usePlainStartKeyboard ? buildStartKeyboard(config.webAppUrl, startParam, kbOptions.newsUrl) : buildMainKeyboard(config.webAppUrl, startParam, kbOptions);
    const startPhotoPath = resolveStartBannerPhotoPath();
    if (startPhotoPath) {
      let cacheKey = "";
      try {
        const st = fs6.statSync(startPhotoPath);
        cacheKey = `${startPhotoPath}:${st.size}:${st.mtimeMs}`;
      } catch {
        cacheKey = startPhotoPath;
      }
      const cachedFileId = startBannerFileIdCache.get(cacheKey);
      try {
        const sent = await ctx.replyWithPhoto(
          cachedFileId ? cachedFileId : new InputFile(startPhotoPath),
          {
            caption: welcomeText,
            parse_mode: "HTML",
            reply_markup: replyMarkup
          }
        );
        if (!cachedFileId) {
          const biggest = sent.photo?.[sent.photo.length - 1];
          if (biggest?.file_id) {
            startBannerFileIdCache.set(cacheKey, biggest.file_id);
          }
        }
      } catch {
        if (cachedFileId) {
          startBannerFileIdCache.delete(cacheKey);
          try {
            const sent = await ctx.replyWithPhoto(new InputFile(startPhotoPath), {
              caption: welcomeText,
              parse_mode: "HTML",
              reply_markup: replyMarkup
            });
            const biggest = sent.photo?.[sent.photo.length - 1];
            if (biggest?.file_id) {
              startBannerFileIdCache.set(cacheKey, biggest.file_id);
            }
          } catch {
            await ctx.reply(welcomeText, {
              parse_mode: "HTML",
              reply_markup: replyMarkup
            });
          }
        } else {
          await ctx.reply(welcomeText, {
            parse_mode: "HTML",
            reply_markup: replyMarkup
          });
        }
      }
    } else {
      await ctx.reply(welcomeText, {
        parse_mode: "HTML",
        reply_markup: replyMarkup
      });
    }
    if (isNewAccount && referralOutcome?.applied && referralOutcome.rewardHearts > 0 && referralOutcome.referrerTelegramId && referralOutcome.referredUsername) {
      void sendReferralRewardTelegramMessage(bot, config, {
        referrerTelegramId: referralOutcome.referrerTelegramId,
        referredUsername: referralOutcome.referredUsername,
        rewardAmount: referralOutcome.rewardHearts
      });
    }
    if (user) {
      scheduleBackgroundAvatarSync(bot, ctx, user);
    }
  });
  const buildBotBattleGiftMessage = (userHearts, snap, slot, catChar) => {
    const p1 = snap.player1;
    const p2 = snap.player2;
    const target = slot === "p2" && p2 ? p2 : p1;
    const category = catChar === "p" ? "premium" : "oddiy";
    const gifts = listGiftCatalog(false, false).filter((g) => g.category === category);
    const lines = [
      "<b>\u2694\uFE0F LIVE BATTLE \u2014 SOVG\u2018A YUBORISH</b>",
      "",
      `\u{1F464} <b>${escapeHtml(p1.displayName)}</b> (@${escapeHtml(p1.username)}): <b>${p1.score}</b> ball`,
      `\u{1F464} <b>${escapeHtml(p2?.displayName || "Raqib")}</b> (@${escapeHtml(p2?.username || "")}): <b>${p2?.score ?? 0}</b> ball`,
      "",
      `\u{1F3AF} <b>Kimga yuborish:</b> ${escapeHtml(target.displayName)} (@${escapeHtml(target.username)})`,
      `\u{1F4C2} <b>Bo\u2018lim:</b> ${category === "premium" ? "\u{1F451} Premium" : "\u{1F339} Oddiy"}`,
      `\u{1F6AC} <b>Balansingiz:</b> ${userHearts} \u{1F6AC}`
    ];
    if (category === "premium") {
      lines.push(
        "",
        "\u{1F381} <b>Sirli quti (400 \u{1F6AC}) ehtimollari:</b>",
        ...MYSTERY_BOX_OUTCOMES.map((o) => `\u2022 ${o.probabilityPct}% \u2014 ${o.label}`)
      );
    }
    const kb = new InlineKeyboard();
    if (p2) {
      kb.text(
        `${slot === "p1" ? "\u2705 " : ""}\u{1F3AF} ${p1.username.slice(0, 14)}`,
        `btl_cat:${snap.id}:p1:${catChar}`
      ).text(
        `${slot === "p2" ? "\u2705 " : ""}\u{1F3AF} ${p2.username.slice(0, 14)}`,
        `btl_cat:${snap.id}:p2:${catChar}`
      ).row();
    }
    kb.text(`${catChar === "o" ? "\u2705 " : ""}\u{1F339} Oddiy`, `btl_cat:${snap.id}:${slot}:o`).text(`${catChar === "p" ? "\u2705 " : ""}\u{1F451} Premium`, `btl_cat:${snap.id}:${slot}:p`).row();
    for (let i = 0; i < gifts.length; i += 2) {
      const g1 = gifts[i];
      const g2 = gifts[i + 1];
      kb.text(
        `${g1.icon} ${g1.name} \xB7 ${g1.heartPrice} \u{1F6AC}`,
        `btl_send:${snap.id}:${slot}:${g1.slug}`
      );
      if (g2) {
        kb.text(
          `${g2.icon} ${g2.name} \xB7 ${g2.heartPrice} \u{1F6AC}`,
          `btl_send:${snap.id}:${slot}:${g2.slug}`
        );
      }
      kb.row();
    }
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp(
        "\u2694\uFE0F WebApp arenani ochish",
        appendStartAppParam(config.webAppUrl, `battle_${snap.inviteToken}`)
      ).row();
    }
    return { text: lines.join("\n"), kb };
  };
  bot.command("battle", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    if (!getBattleSettings().enabled) {
      await ctx.reply("\u2694\uFE0F Live Battle bo\u2018limi hozircha administrator tomonidan vaqtincha to\u2018xtatilgan.");
      return;
    }
    const bm = getBattleManager();
    const lobby = bm ? bm.listLobbyBattles(user.id) : { live: [], myPendingInvites: [], recentFinished: [], queueCount: 0, inQueue: false };
    const activeFirst = lobby.live.find((b) => b.status === "ACTIVE");
    if (bm && activeFirst && activeFirst.player2 && activeFirst.player1.userId !== user.id && activeFirst.player2.userId !== user.id) {
      const snap = bm.buildSnapshot(activeFirst.id, user.id);
      if (snap) {
        const picker = buildBotBattleGiftMessage(user.hearts, snap, "p1", "o");
        await ctx.reply(picker.text, {
          parse_mode: "HTML",
          reply_markup: picker.kb
        });
        return;
      }
    }
    const lines = [
      "<b>\u2694\uFE0F \xABQORA SHAHAR\xBB \u2014 LIVE BATTLE ARENA</b>",
      "",
      `\u{1F6AC} <b>Balansingiz:</b> ${user.hearts} \u{1F6AC}`,
      `\u{1F525} <b>Jonli bellashuvlar:</b> ${lobby.live.length}`
    ];
    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp("\u2694\uFE0F Battle arenasini ochish", appendStartAppParam(config.webAppUrl, "battle")).row();
    }
    const pending = lobby.myPendingInvites.find((b) => b.player2?.userId === user.id);
    if (pending) {
      lines.push("", `\u{1F4E9} <b>Sizga taklif bor:</b> @${escapeHtml(pending.player1.username)}`);
      kb.text("\u2705 Qabul qilish", `btl_accept:${pending.id}`).text("\u274C Rad etish", `btl_reject:${pending.id}`).row();
    }
    await ctx.reply(lines.join("\n"), {
      parse_mode: "HTML",
      reply_markup: kb
    });
  });
  bot.command("admin", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!isBotAdminUser(ctx.from?.id, user)) {
      await ctx.reply("\u26D4 Sizda administrator huquqi mavjud emas.");
      return;
    }
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      await ctx.reply(
        "\u{1F6E1} <b>\xABQORA SHAHAR\xBB \u2014 ADMIN PANEL</b>\n\nBoshqaruv panelini ochish uchun quyidagi tugmani bosing:",
        {
          parse_mode: "HTML",
          reply_markup: new InlineKeyboard().webApp(
            "\u{1F6E1} Admin panel",
            appendStartAppParam(config.webAppUrl, "admin")
          )
        }
      );
    } else {
      await ctx.reply(
        "\u{1F6E1} Admin panel WebApp tugmasi uchun ommaviy HTTPS TELEGRAM_WEBAPP_URL talab qilinadi."
      );
    }
  });
  bot.command("news", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const { text, replyMarkup } = formatNewsBroadcastReply(
      config.webAppUrl,
      isBotAdminUser(ctx.from?.id, user)
    );
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup
    });
  });
  bot.command("profile", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatProfileMessage(user), {
      parse_mode: "HTML",
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user))
    });
  });
  bot.command("stats", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatStatsMessage(user), {
      parse_mode: "HTML",
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user))
    });
  });
  bot.command("vip", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatVipMessage(user), {
      parse_mode: "HTML",
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user))
    });
  });
  bot.command(["invite", "referral"], async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    const { text, replyMarkup } = formatReferralInviteReply(
      user,
      config,
      ctx.me?.username || config.botUsername,
      getKeyboardOptions(ctx, user)
    );
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup
    });
  });
  bot.command("help", async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : void 0;
    await ctx.reply(formatHelpMessage(config), {
      parse_mode: "HTML",
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing))
    });
  });
  bot.command("rules", async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : void 0;
    await ctx.reply(formatRulesMessage(), {
      parse_mode: "HTML",
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing))
    });
  });
  bot.callbackQuery("play", async (ctx) => {
    const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
    await Promise.all([
      ctx.answerCallbackQuery(),
      urlCheck.ok ? ctx.reply("O\u2018yinga kirish uchun tugmani bosing:", {
        reply_markup: new InlineKeyboard().webApp("\u{1F3AD} O\u2018ynash", config.webAppUrl)
      }) : ctx.reply(
        "\u{1F3AD} <b>\xABQORA SHAHAR\xBB</b>\n\nO\u2018yinga kirish uchun pastki chap burchakdagi <b>\xAB\u{1F3AD} O\u2018ynash\xBB</b> menyu tugmasini bosing.\n\n<i>(Agar tugma ko\u2018rinmasa, administrator BotFather yoki server sozlamalarida ommaviy HTTPS TELEGRAM_WEBAPP_URL manzilini belgilashi kerak.)</i>",
        { parse_mode: "HTML" }
      )
    ]);
  });
  bot.callbackQuery("admin_panel", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await ctx.answerCallbackQuery();
    if (!isBotAdminUser(ctx.from?.id, user)) {
      await ctx.reply("\u26D4 Sizda administrator huquqi mavjud emas.");
      return;
    }
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      await ctx.reply("\u{1F6E1} Admin panelni ochish:", {
        reply_markup: new InlineKeyboard().webApp(
          "\u{1F6E1} Admin panel",
          appendStartAppParam(config.webAppUrl, "admin")
        )
      });
    } else {
      await ctx.reply(
        "\u{1F6E1} Admin panel WebApp tugmasi ommaviy HTTPS TELEGRAM_WEBAPP_URL sozlanganda ochiladi."
      );
    }
  });
  bot.callbackQuery("news", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const { text, replyMarkup } = formatNewsBroadcastReply(
      config.webAppUrl,
      isBotAdminUser(ctx.from?.id, user)
    );
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(text, {
        parse_mode: "HTML",
        reply_markup: replyMarkup
      })
    ]);
  });
  bot.callbackQuery("profile", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await Promise.all([
      ctx.answerCallbackQuery(),
      user ? ctx.reply(formatProfileMessage(user), {
        parse_mode: "HTML",
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user))
      }) : Promise.resolve()
    ]);
  });
  bot.callbackQuery("stats", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await Promise.all([
      ctx.answerCallbackQuery(),
      user ? ctx.reply(formatStatsMessage(user), {
        parse_mode: "HTML",
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user))
      }) : Promise.resolve()
    ]);
  });
  bot.callbackQuery("referral", async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await ctx.answerCallbackQuery();
    if (!user) return;
    const { text, replyMarkup } = formatReferralInviteReply(
      user,
      config,
      ctx.me?.username || config.botUsername,
      getKeyboardOptions(ctx, user)
    );
    await ctx.reply(text, {
      parse_mode: "HTML",
      reply_markup: replyMarkup
    });
  });
  bot.callbackQuery("help", async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : void 0;
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(formatHelpMessage(config), {
        parse_mode: "HTML",
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing))
      })
    ]);
  });
  bot.callbackQuery(/^btl_accept:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: "Battle tizimi tayyor emas.", show_alert: true });
      return;
    }
    const battleId = ctx.match[1];
    if (isPostgresSyncActive() && !bm.buildSnapshot(battleId, user.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const res = bm.acceptBattleInvite(battleId, user.id);
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      return;
    }
    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp("\u2694\uFE0F Arenani ochish", appendStartAppParam(config.webAppUrl, `battle_${res.battle.inviteToken}`));
    }
    await Promise.all([
      ctx.answerCallbackQuery({ text: "Taklif qabul qilindi!" }),
      ctx.reply("\u2705 Battle taklifini qabul qildingiz! WebApp ichida \xABTayyorman\xBB tugmasini bosing.", {
        reply_markup: kb
      }),
      flushPgChangesNow().catch(() => {
      })
    ]);
  });
  bot.callbackQuery(/^btl_reject:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery();
      return;
    }
    const battleId = ctx.match[1];
    if (isPostgresSyncActive() && !bm.buildSnapshot(battleId, user.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const res = bm.rejectBattleInvite(battleId, user.id);
    await Promise.all([
      ctx.answerCallbackQuery({
        text: res.ok ? "Taklif rad etildi." : res.error.slice(0, 160),
        show_alert: !res.ok
      }),
      res.ok ? flushPgChangesNow().catch(() => {
      }) : Promise.resolve()
    ]);
  });
  bot.callbackQuery(/^fr_(accept|reject):([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    if (!user) {
      await ctx.answerCallbackQuery({ text: "Foydalanuvchi topilmadi.", show_alert: true });
      return;
    }
    const actionRaw = ctx.match[1] === "accept" ? "accept" : "reject";
    const requestId = ctx.match[2];
    if (isPostgresSyncActive()) {
      const localReq = db.prepare("SELECT id FROM friend_requests WHERE id = ? LIMIT 1").get(requestId);
      if (!localReq) {
        await hydrateFriendRequestByIdFromPg(requestId);
      }
    }
    const res = respondToFriendRequest(requestId, user.id, actionRaw);
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      if (res.code === "ALREADY_HANDLED") {
        try {
          await ctx.editMessageReplyMarkup({ reply_markup: void 0 });
        } catch {
        }
      }
      return;
    }
    if (res.payload.action === "accept") {
      await Promise.all([
        ctx.answerCallbackQuery({ text: "\u2705 Do\u2018stlik qabul qilindi!" }),
        ctx.editMessageText(
          `\u2705 <b>${escapeHtml(res.payload.senderDisplayName)}</b> (@${escapeHtml(res.payload.senderUsername)}) bilan do\u2018stlik taklifi qabul qilindi!`,
          { parse_mode: "HTML" }
        ).catch(() => {
        }),
        flushPgChangesNow().catch(() => {
        })
      ]);
      void sendFriendAcceptedTelegramMessages(bot, config, res.payload);
    } else {
      await Promise.all([
        ctx.answerCallbackQuery({ text: "\u274C Do\u2018stlik taklifi rad etildi." }),
        ctx.editMessageText(
          `\u274C <b>${escapeHtml(res.payload.senderDisplayName)}</b> (@${escapeHtml(res.payload.senderUsername)}) ning do\u2018stlik taklifi rad etildi.`,
          { parse_mode: "HTML" }
        ).catch(() => {
        }),
        flushPgChangesNow().catch(() => {
        })
      ]);
    }
  });
  bot.callbackQuery(/^btl_open:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: "Battle tizimi tayyor emas.", show_alert: true });
      return;
    }
    const battleId = ctx.match[1];
    let snap = bm.buildSnapshot(battleId, user.id);
    if (!snap && isPostgresSyncActive()) {
      await hydrateBattleByIdFromPg(battleId);
      snap = bm.buildSnapshot(battleId, user.id);
    }
    if (!snap || snap.status === "FINISHED" || snap.status === "CANCELLED") {
      await ctx.answerCallbackQuery({ text: "Bu battle yakunlangan", show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery();
    if (snap.status === "ACTIVE" && snap.player2 && snap.player1.userId !== user.id && snap.player2.userId !== user.id) {
      const picker = buildBotBattleGiftMessage(user.hearts, snap, "p1", "o");
      await ctx.reply(picker.text, {
        parse_mode: "HTML",
        reply_markup: picker.kb
      });
      return;
    }
    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp(
        "\u2694\uFE0F Battle'ni ochish",
        appendStartAppParam(config.webAppUrl, `battle_${snap.inviteToken}`)
      );
    }
    await ctx.reply(
      `\u2694\uFE0F <b>${escapeHtml(snap.player1.displayName)}</b> vs <b>${escapeHtml(snap.player2?.displayName || "Raqib")}</b>

Battle holati: ${snap.status === "ACTIVE" ? "Jonli" : "Boshlanmoqda"}`,
      { parse_mode: "HTML", reply_markup: kb }
    );
  });
  bot.callbackQuery(/^btl_cat:([a-zA-Z0-9_-]+):(p1|p2):(o|p)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: "Battle tizimi tayyor emas.", show_alert: true });
      return;
    }
    const [, battleId, slotRaw, catRaw] = ctx.match;
    const snap = bm.buildSnapshot(battleId, user.id);
    if (!snap || snap.status !== "ACTIVE" || !snap.player2) {
      await ctx.answerCallbackQuery({ text: "Bu battle hozir faol emas.", show_alert: true });
      return;
    }
    const slot = slotRaw === "p2" ? "p2" : "p1";
    const catChar = catRaw === "p" ? "p" : "o";
    const picker = buildBotBattleGiftMessage(user.hearts, snap, slot, catChar);
    await ctx.answerCallbackQuery();
    try {
      await ctx.editMessageText(picker.text, {
        parse_mode: "HTML",
        reply_markup: picker.kb
      });
    } catch {
      await ctx.reply(picker.text, {
        parse_mode: "HTML",
        reply_markup: picker.kb
      });
    }
  });
  bot.callbackQuery(/^btl_send:([a-zA-Z0-9_-]+):(p1|p2):([a-z0-9_-]+)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: "Battle tizimi tayyor emas.", show_alert: true });
      return;
    }
    const [, battleId, slot, giftSlug] = ctx.match;
    const snap = bm.buildSnapshot(battleId, user.id);
    if (!snap || snap.status !== "ACTIVE" || !snap.player2) {
      await ctx.answerCallbackQuery({ text: "Battle yakunlangan yoki faol emas.", show_alert: true });
      return;
    }
    const receiverId = slot === "p2" ? snap.player2.userId : snap.player1.userId;
    const idemKey = `tgcb_${ctx.callbackQuery.id}`;
    const res = bm.sendBattleGift({
      battleId,
      senderId: user.id,
      receiverId,
      giftId: giftSlug,
      idempotencyKey: idemKey,
      clientSource: "bot"
    });
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      return;
    }
    const effectText = res.giftEvent.effectSummary || formatGiftEffectShort({
      basePoints: res.giftEvent.pointsAwarded,
      heartPrice: res.giftEvent.heartCost,
      effectType: res.giftEvent.effectType,
      effectDurationSec: 0
    });
    await ctx.answerCallbackQuery({
      text: `${res.giftEvent.giftIcon} ${res.giftEvent.giftName}: ${effectText} \xB7 Balans: ${res.newBalance} \u{1F6AC}`.slice(
        0,
        190
      ),
      show_alert: res.giftEvent.effectType !== "points"
    });
    const catChar = res.giftEvent.giftCategory === "premium" ? "p" : "o";
    const picker = buildBotBattleGiftMessage(res.newBalance, res.snapshot, slot === "p2" ? "p2" : "p1", catChar);
    try {
      await ctx.editMessageText(picker.text, {
        parse_mode: "HTML",
        reply_markup: picker.kb
      });
    } catch {
    }
  });
  bot.callbackQuery(/^btl_gift:([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: "Battle tizimi tayyor emas.", show_alert: true });
      return;
    }
    const [, battleId, receiverId, giftId] = ctx.match;
    const idemKey = `tgcb_${ctx.callbackQuery.id}`;
    const res = bm.sendBattleGift({
      battleId,
      senderId: user.id,
      receiverId,
      giftId,
      idempotencyKey: idemKey,
      clientSource: "bot"
    });
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({
      text: `${res.giftEvent.giftIcon} ${res.giftEvent.giftName} yuborildi! Yangi balans: ${res.newBalance} \u{1F6AC}`
    });
  });
  bot.callbackQuery("rules", async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : void 0;
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(formatRulesMessage(), {
        parse_mode: "HTML",
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing))
      })
    ]);
  });
  bot.on("pre_checkout_query", async (ctx) => {
    try {
      const q = ctx.preCheckoutQuery;
      const parts = q.invoice_payload.split(":");
      if (parts.length !== 3 || parts[0] !== "ht" || q.currency !== "XTR") {
        await ctx.answerPreCheckoutQuery(false, {
          error_message: "Buyurtma ma\u2019lumotlari yaroqsiz."
        });
        return;
      }
      const [, orderId, userId] = parts;
      const order = db.prepare(
        "SELECT id, user_id, stars_price, status, payment_method FROM heart_topup_orders WHERE id = ?"
      ).get(orderId);
      if (!order || order.user_id !== userId || order.payment_method !== "telegram_stars" || order.status !== "pending" || order.stars_price !== q.total_amount) {
        await ctx.answerPreCheckoutQuery(false, {
          error_message: "Buyurtma allaqachon yopilgan yoki summasi mos kelmadi."
        });
        return;
      }
      if (ctx.from?.id) {
        const tgOwner = getUserByTelegramId(String(ctx.from.id));
        if (tgOwner && tgOwner.id !== userId) {
          await ctx.answerPreCheckoutQuery(false, {
            error_message: "Bu to\u2018lov boshqa hisobga tegishli."
          });
          return;
        }
      }
      await ctx.answerPreCheckoutQuery(true);
    } catch {
      await ctx.answerPreCheckoutQuery(false, {
        error_message: "To\u2018lovni tekshirishda vaqtinchalik xatolik."
      });
    }
  });
  bot.on("message:successful_payment", async (ctx) => {
    const sp = ctx.message.successful_payment;
    if (!sp) return;
    const parts = sp.invoice_payload.split(":");
    if (parts.length !== 3 || parts[0] !== "ht") return;
    const [, orderId, userId] = parts;
    const result = fulfillTelegramStarsOrder({
      orderId,
      userId,
      telegramChargeId: sp.telegram_payment_charge_id,
      currency: sp.currency,
      totalAmount: sp.total_amount
    });
    if (result.ok && !result.duplicate) {
      await ctx.reply(
        `\u{1F6AC} <b>To\u2018lov tasdiqlandi!</b>

Hisobingizga <b>+${result.heartsCredited} \u{1F6AC}</b> qo\u2018shildi. O\u2018yinda omad tilaymiz!`,
        {
          parse_mode: "HTML",
          reply_markup: buildPlayKeyboard(config.webAppUrl)
        }
      );
    }
  });
  return bot;
}
async function createHeartStarsInvoiceLink(runtime, params) {
  if (!runtime.bot) {
    throw new Error("Telegram bot sozlanmagan.");
  }
  const payload = `ht:${params.orderId}:${params.userId}`;
  return runtime.bot.api.createInvoiceLink(
    params.title.slice(0, 32),
    params.description.slice(0, 255),
    payload,
    "",
    "XTR",
    [{ label: params.title.slice(0, 32), amount: Math.max(1, Math.trunc(params.starsPrice)) }]
  );
}
function createTelegramWebhookHandler(bot, expectedSecret) {
  return async (req, res) => {
    if (!expectedSecret.trim()) {
      res.status(503).json({ error: "Telegram webhook secret sozlanmagan." });
      return;
    }
    const received = req.header("x-telegram-bot-api-secret-token");
    if (!verifyWebhookSecret(received, expectedSecret)) {
      res.status(401).json({ error: "Webhook secret noto\u2018g\u2018ri." });
      return;
    }
    if (!bot) {
      res.status(503).json({ error: "Telegram bot faol emas." });
      return;
    }
    if (!req.body || typeof req.body !== "object" || typeof req.body.update_id !== "number") {
      res.status(400).json({ error: "Noto\u2018g\u2018ri Telegram update formati." });
      return;
    }
    try {
      await bot.handleUpdate(req.body);
      schedulePgFlush();
      res.status(200).json({ ok: true });
    } catch {
      res.status(500).json({ error: "Telegram yangilanishini qayta ishlashda xatolik." });
    }
  };
}
function initTelegramBotRuntime() {
  const config = loadTelegramBotConfig();
  let battleManagerRef = null;
  if (!config.botToken) {
    return {
      bot: null,
      mode: "disabled",
      config,
      webhookHandler: createTelegramWebhookHandler(null, config.webhookSecret),
      setBattleManager: (manager) => {
        battleManagerRef = manager;
      },
      notifyBattleInvite: async () => {
      },
      notifyBattleStartedToFriends: async () => {
      },
      notifyFriendRequest: async () => {
      },
      notifyFriendAccepted: async () => {
      },
      notifyReferralReward: async () => {
      },
      broadcastAnnouncement: async () => ({ sent: 0, failed: 0, total: 0 }),
      start: async () => {
        console.log("[TelegramBot] TELEGRAM_BOT_TOKEN not set \u2014 bot disabled (web app runs normally).");
      },
      stop: async () => {
      }
    };
  }
  const bot = createTelegramBot(config, () => battleManagerRef);
  const useWebhook = config.isProduction || process.env.TELEGRAM_USE_WEBHOOK === "true";
  const mode = useWebhook ? "webhook" : "polling";
  let pollingStarted = false;
  const registerCommands = async () => {
    try {
      const tasks = [
        bot.api.setMyCommands([
          { command: "start", description: "Botni boshlash va o\u2018yinni ochish" },
          { command: "invite", description: "\u{1F91D} Do\u2018st taklif qilish (+\u{1F6AC})" },
          { command: "battle", description: "\u2694\uFE0F Live Battle arenasi" },
          { command: "vip", description: "\u{1F451} VIP Premium holati va tariflar" },
          { command: "news", description: "Yangiliklar va rasmiy kanal" },
          { command: "profile", description: "Profilim, daraja va balans (\u{1F6AC})" },
          { command: "stats", description: "O\u2018yin statistikam" },
          { command: "rules", description: "Mafia qoidalari va rollar" },
          { command: "help", description: "Yordam va qo\u2018llanma" },
          { command: "admin", description: "Admin panel (faqat adminlar)" }
        ])
      ];
      const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
      if (urlCheck.ok) {
        tasks.push(
          bot.api.setChatMenuButton({
            menu_button: {
              type: "web_app",
              text: "\u{1F3AD} O\u2018ynash",
              web_app: { url: config.webAppUrl }
            }
          })
        );
      } else {
        console.warn(`[TelegramBot] WebApp menu button not updated: ${urlCheck.reason}`);
      }
      await Promise.allSettled(tasks);
    } catch (err) {
      console.warn(
        "[TelegramBot] Failed to sync bot commands/menu:",
        err instanceof Error ? err.message : "Unknown error"
      );
    }
  };
  return {
    bot,
    mode,
    config,
    webhookHandler: createTelegramWebhookHandler(bot, config.webhookSecret),
    setBattleManager: (manager) => {
      battleManagerRef = manager;
    },
    notifyBattleInvite: async (info) => {
      if (!info.recipientTelegramId || !/^\d+$/.test(info.recipientTelegramId)) return;
      try {
        const kb = new InlineKeyboard().text("\u2705 Qabul qilish", `btl_accept:${info.battleId}`).text("\u274C Rad etish", `btl_reject:${info.battleId}`);
        if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
          kb.row().webApp(
            "\u2694\uFE0F Arenaga kirish",
            appendStartAppParam(config.webAppUrl, `battle_${info.inviteToken}`)
          );
        }
        await bot.api.sendMessage(
          info.recipientTelegramId,
          `\u2694\uFE0F <b>LIVE BATTLE TAKLIFI!</b>

<b>${escapeHtml(info.challengerName)}</b> (@${escapeHtml(info.challengerUsername)}) sizni jonli Battle bellashuviga chorladi!`,
          { parse_mode: "HTML", reply_markup: kb }
        );
      } catch {
      }
    },
    notifyBattleStartedToFriends: async (info) => {
      const recipients = listFriendsForBattleNotification(
        info.player1.userId,
        info.player2.userId
      );
      if (recipients.length === 0) return;
      const insLog = db.prepare(
        `INSERT OR IGNORE INTO battle_friend_notifications
         (id, battle_id, recipient_user_id, fighter_user_id, sent_at)
         VALUES (?, ?, ?, ?, ?)`
      );
      const kb = new InlineKeyboard().text("\u2694\uFE0F Battle'ni ochish", `btl_open:${info.battleId}`);
      const nowIso = (/* @__PURE__ */ new Date()).toISOString();
      let sentInBatch = 0;
      for (const rec of recipients) {
        const fighter = rec.friendFighterSlot === 1 ? info.player1 : info.player2;
        const opponent = rec.friendFighterSlot === 1 ? info.player2 : info.player1;
        const claim = insLog.run(
          `bfn_${crypto9.randomUUID()}`,
          info.battleId,
          rec.recipientUserId,
          fighter.userId,
          nowIso
        );
        if (claim.changes === 0) continue;
        const text = formatBattleStartedFriendMessage(
          fighter.displayName || fighter.username,
          opponent.displayName || opponent.username
        );
        try {
          await bot.api.sendMessage(rec.recipientTelegramId, text, { reply_markup: kb });
          sentInBatch += 1;
        } catch {
        }
        if (sentInBatch > 0 && sentInBatch % 20 === 0) {
          await new Promise((r) => setTimeout(r, 1e3));
        }
      }
    },
    notifyFriendRequest: async (info) => {
      await sendFriendRequestTelegramMessage(bot, info);
    },
    notifyFriendAccepted: async (info) => {
      await sendFriendAcceptedTelegramMessages(bot, config, info);
    },
    notifyReferralReward: async (info) => {
      await sendReferralRewardTelegramMessage(bot, config, info);
    },
    broadcastAnnouncement: async (params) => {
      const chatIds = listTelegramReachableChatIds();
      if (chatIds.length === 0) return { sent: 0, failed: 0, total: 0 };
      const header = params.title?.trim() ? `<b>\u{1F4E2} ${escapeHtml(params.title.trim())}</b>

` : "";
      const htmlText = `${header}${escapeHtml(params.body.trim())}`;
      const kb = new InlineKeyboard();
      const safeChannel = sanitizeTelegramChannelUrl(params.channelUrl);
      if (safeChannel) {
        kb.url(params.channelLabel?.trim() || "\u{1F4F0} Yangiliklar kanali", safeChannel).row();
      }
      if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
        kb.webApp("\u{1F3AD} O\u2018ynash", config.webAppUrl);
      }
      let sent = 0;
      let failed = 0;
      for (let i = 0; i < chatIds.length; i++) {
        try {
          await bot.api.sendMessage(chatIds[i], htmlText, {
            parse_mode: "HTML",
            reply_markup: kb
          });
          sent += 1;
        } catch {
          failed += 1;
        }
        if ((i + 1) % 20 === 0) {
          await new Promise((r) => setTimeout(r, 1e3));
        }
      }
      return { sent, failed, total: chatIds.length };
    },
    start: async () => {
      try {
        await bot.init();
        if (bot.botInfo?.username) {
          config.botUsername = bot.botInfo.username.replace(/^@/, "");
        }
        if (!validateTelegramWebAppUrl(config.webAppUrl).ok) {
          try {
            const btn = await bot.api.getChatMenuButton();
            if (btn && btn.type === "web_app" && btn.web_app?.url && validateTelegramWebAppUrl(btn.web_app.url).ok) {
              config.webAppUrl = btn.web_app.url.replace(/\/+$/, "");
              console.log("[TelegramBot] Auto-discovered public WebApp URL from menu button.");
            }
          } catch {
          }
        }
      } catch (err) {
        console.error(
          "[TelegramBot] bot.init() failed \u2014 verify TELEGRAM_BOT_TOKEN:",
          err instanceof Error ? err.message : "Unknown error"
        );
        return;
      }
      void registerCommands();
      if (mode === "webhook") {
        const baseUrl = config.webAppUrl || (process.env.APP_URL?.trim() || "").replace(/\/+$/, "");
        if (!config.webhookSecret) {
          console.warn(
            "[TelegramBot] Production mode requires TELEGRAM_WEBHOOK_SECRET before registering webhook."
          );
          return;
        }
        if (!baseUrl || !isHttpsUrl(baseUrl)) {
          console.warn(
            "[TelegramBot] Production webhook requires an HTTPS TELEGRAM_WEBAPP_URL or APP_URL."
          );
          return;
        }
        const webhookUrl = `${baseUrl}/api/telegram/webhook`;
        try {
          await bot.api.setWebhook(webhookUrl, {
            secret_token: config.webhookSecret,
            allowed_updates: ["message", "callback_query", "pre_checkout_query"],
            drop_pending_updates: false
          });
          console.log(`[TelegramBot] Webhook configured at ${webhookUrl}`);
        } catch (err) {
          console.error(
            "[TelegramBot] setWebhook failed:",
            err instanceof Error ? err.message : "Unknown error"
          );
        }
      } else {
        try {
          await bot.api.deleteWebhook({ drop_pending_updates: false });
          pollingStarted = true;
          bot.start({
            allowed_updates: ["message", "callback_query", "pre_checkout_query"],
            onStart: (me) => {
              console.log(`[TelegramBot] Polling started as @${me.username}`);
            }
          });
        } catch (err) {
          console.error(
            "[TelegramBot] Polling startup failed:",
            err instanceof Error ? err.message : "Unknown error"
          );
        }
      }
    },
    stop: async () => {
      if (pollingStarted) {
        pollingStarted = false;
        try {
          await bot.stop();
        } catch {
        }
      }
    }
  };
}

// server/bonuses.ts
import crypto10 from "node:crypto";
var TASHKENT_TIMEZONE = "Asia/Tashkent";
var TASHKENT_OFFSET_MS2 = 5 * 60 * 60 * 1e3;
var RECURRING_GRACE_MS = 15 * 60 * 1e3;
function pad2(n) {
  return String(n).padStart(2, "0");
}
function daysInMonth(year, month) {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}
function isValidDateStr(dateStr) {
  if (typeof dateStr !== "string") return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return d.getUTCFullYear() === year && d.getUTCMonth() + 1 === month && d.getUTCDate() === day;
}
function isValidTimeStr(timeStr) {
  if (typeof timeStr !== "string") return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}
function tashkentDateTimeToUtcMs(dateStr, timeStr) {
  if (!isValidDateStr(dateStr)) {
    throw new Error(`Noto\u2018g\u2018ri sana formati: ${dateStr}`);
  }
  if (!isValidTimeStr(timeStr)) {
    throw new Error(`Noto\u2018g\u2018ri vaqt formati: ${timeStr}`);
  }
  const [y, m, d] = dateStr.trim().split("-").map(Number);
  const [hh, mm] = timeStr.trim().split(":").map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - TASHKENT_OFFSET_MS2;
}
function getTashkentParts(utcMs = Date.now()) {
  const shifted = new Date(utcMs + TASHKENT_OFFSET_MS2);
  const year = shifted.getUTCFullYear();
  const month = shifted.getUTCMonth() + 1;
  const day = shifted.getUTCDate();
  const weekday = shifted.getUTCDay();
  const hour = shifted.getUTCHours();
  const minute = shifted.getUTCMinutes();
  const second = shifted.getUTCSeconds();
  return {
    year,
    month,
    day,
    weekday,
    hour,
    minute,
    second,
    dateStr: `${year}-${pad2(month)}-${pad2(day)}`,
    timeStr: `${pad2(hour)}:${pad2(minute)}`
  };
}
function addDaysToDateStr(dateStr, deltaDays) {
  const [y, m, d] = dateStr.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}
function computeNextRunAtMs(params, fromUtcMs) {
  const startFloorMs = tashkentDateTimeToUtcMs(params.scheduledDate, params.scheduledTime);
  if (params.recurrenceType === "once") {
    return startFloorMs;
  }
  const minAllowedMs = Math.max(fromUtcMs, startFloorMs);
  const minParts = getTashkentParts(minAllowedMs);
  if (params.recurrenceType === "daily") {
    let candidate = tashkentDateTimeToUtcMs(minParts.dateStr, params.scheduledTime);
    if (candidate < minAllowedMs) {
      candidate = tashkentDateTimeToUtcMs(
        addDaysToDateStr(minParts.dateStr, 1),
        params.scheduledTime
      );
    }
    return candidate;
  }
  if (params.recurrenceType === "weekly") {
    const startWeekday = getTashkentParts(startFloorMs).weekday;
    const targetWeekday = params.recurrenceWeekday !== null && params.recurrenceWeekday >= 0 && params.recurrenceWeekday <= 6 ? params.recurrenceWeekday : startWeekday;
    for (let offset = 0; offset <= 14; offset++) {
      const dateCandidate = addDaysToDateStr(minParts.dateStr, offset);
      const ms = tashkentDateTimeToUtcMs(dateCandidate, params.scheduledTime);
      if (ms < minAllowedMs) continue;
      if (getTashkentParts(ms).weekday === targetWeekday) {
        return ms;
      }
    }
    return tashkentDateTimeToUtcMs(addDaysToDateStr(minParts.dateStr, 7), params.scheduledTime);
  }
  const startDay = Number(params.scheduledDate.split("-")[2]);
  const targetDay = params.recurrenceMonthDay !== null && params.recurrenceMonthDay >= 1 && params.recurrenceMonthDay <= 31 ? params.recurrenceMonthDay : startDay;
  let year = minParts.year;
  let month = minParts.month;
  for (let i = 0; i < 24; i++) {
    const clampedDay = Math.min(targetDay, daysInMonth(year, month));
    const dateCandidate = `${year}-${pad2(month)}-${pad2(clampedDay)}`;
    const ms = tashkentDateTimeToUtcMs(dateCandidate, params.scheduledTime);
    if (ms >= minAllowedMs) {
      return ms;
    }
    month += 1;
    if (month > 12) {
      month = 1;
      year += 1;
    }
  }
  return startFloorMs;
}
function buildBonusNotificationContent(params) {
  const cleanCustom = typeof params.customMessage === "string" && params.customMessage.trim() ? params.customMessage.trim() : null;
  const lines = [
    `${params.bonusTitle}!`,
    ...cleanCustom ? [cleanCustom] : [],
    `Hisobingizga ${params.amount} \u{1F6AC} qo\u2018shildi.`,
    "O\u2018yinni davom ettiring va maroqli vaqt o\u2018tkazing!"
  ];
  return {
    title: "\u{1F381} Sizga sovg\u2018a bor!",
    body: lines.join("\n")
  };
}
function parseTargetUserIds(raw) {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed.filter((v) => typeof v === "string" && v.trim().length > 0).map((v) => v.trim())
      )
    );
  } catch {
    return [];
  }
}
function mapScheduledBonusRow(row) {
  return {
    id: row.id,
    title: row.title,
    amount: row.amount,
    targetType: row.target_type,
    targetUserIds: parseTargetUserIds(row.target_user_ids_json),
    recurrenceType: row.recurrence_type,
    scheduledDate: row.scheduled_date,
    scheduledTime: row.scheduled_time,
    recurrenceWeekday: row.recurrence_weekday,
    recurrenceMonthDay: row.recurrence_month_day,
    timezone: "Asia/Tashkent",
    message: row.message ?? null,
    isEnabled: Boolean(row.is_enabled),
    status: row.status,
    nextRunAt: row.next_run_at ?? null,
    lastRunAt: row.last_run_at ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}
function mapBonusRunRow(row) {
  return {
    id: row.id,
    bonusId: row.bonus_id ?? null,
    occurrenceKey: row.occurrence_key,
    bonusTitle: row.bonus_title,
    amountPerUser: row.amount_per_user,
    targetType: row.target_type,
    status: row.status,
    eligibleCount: row.eligible_count,
    successCount: row.success_count,
    failedCount: row.failed_count,
    totalHeartsDistributed: row.total_hearts_distributed,
    errorSummary: row.error_summary ?? null,
    scheduledFor: row.scheduled_for,
    startedAt: row.started_at,
    completedAt: row.completed_at ?? null
  };
}
function listRealActiveUsers() {
  clearExpiredBans();
  return db.prepare(
    `SELECT id, username, COALESCE(NULLIF(TRIM(display_name), ''), username) as displayName, telegram_id as telegramId
       FROM users
       WHERE is_banned = 0
         AND id NOT LIKE 'bot-%'
         AND username NOT LIKE 'bot_%' COLLATE NOCASE
       ORDER BY created_at DESC`
  ).all();
}
function validateAndNormalizeBonusInput(raw, nowMs) {
  const title = typeof raw.title === "string" ? raw.title.trim().slice(0, 100) : "";
  if (title.length < 2) {
    return { ok: false, error: "Bonus nomi kamida 2 ta belgidan iborat bo\u2018lishi kerak." };
  }
  const parsedAmount = parseStrictInteger(raw.amount);
  if (parsedAmount === null || parsedAmount < 1 || parsedAmount > 1e5) {
    return {
      ok: false,
      error: "Bonus miqdori 1 dan 100 000 \u{1F6AC} gacha butun son bo\u2018lishi kerak."
    };
  }
  const targetType = raw.targetType === "online" || raw.targetType === "group" ? raw.targetType : "all";
  let targetUserIds = [];
  if (targetType === "group") {
    const candidateIds = Array.isArray(raw.targetUserIds) ? Array.from(
      new Set(
        raw.targetUserIds.filter((id) => typeof id === "string" && id.trim().length > 0).map((id) => id.trim())
      )
    ) : [];
    const realIds = new Set(listRealActiveUsers().map((u) => u.id));
    targetUserIds = candidateIds.filter((id) => realIds.has(id));
    if (targetUserIds.length === 0) {
      return {
        ok: false,
        error: "Guruh bonusi uchun kamida 1 ta haqiqiy foydalanuvchi tanlanishi kerak."
      };
    }
  }
  const recurrenceType = raw.recurrenceType === "daily" || raw.recurrenceType === "weekly" || raw.recurrenceType === "monthly" ? raw.recurrenceType : "once";
  const todayTashkent = getTashkentParts(nowMs).dateStr;
  const scheduledDate = raw.scheduledDate && raw.scheduledDate.trim() ? raw.scheduledDate.trim() : todayTashkent;
  if (!isValidDateStr(scheduledDate)) {
    return { ok: false, error: "Bonus sanasi YYYY-MM-DD formatida to\u2018g\u2018ri kiritilishi kerak." };
  }
  const scheduledTime = typeof raw.scheduledTime === "string" ? raw.scheduledTime.trim() : "";
  if (!isValidTimeStr(scheduledTime)) {
    return { ok: false, error: "Bonus vaqti HH:MM formatida (00:00\u201323:59) kiritilishi kerak." };
  }
  let recurrenceWeekday = null;
  if (recurrenceType === "weekly") {
    const parsedDay = raw.recurrenceWeekday !== void 0 && raw.recurrenceWeekday !== null ? parseStrictInteger(raw.recurrenceWeekday) : getTashkentParts(tashkentDateTimeToUtcMs(scheduledDate, scheduledTime)).weekday;
    if (parsedDay === null || parsedDay < 0 || parsedDay > 6) {
      return { ok: false, error: "Hafta kuni 0 dan 6 gacha bo\u2018lishi kerak (5 = Juma)." };
    }
    recurrenceWeekday = parsedDay;
  }
  let recurrenceMonthDay = null;
  if (recurrenceType === "monthly") {
    const fallbackDay = Number(scheduledDate.split("-")[2]);
    const parsedMonthDay = raw.recurrenceMonthDay !== void 0 && raw.recurrenceMonthDay !== null ? parseStrictInteger(raw.recurrenceMonthDay) : fallbackDay;
    if (parsedMonthDay === null || parsedMonthDay < 1 || parsedMonthDay > 31) {
      return { ok: false, error: "Oy kuni 1 dan 31 gacha butun son bo\u2018lishi kerak." };
    }
    recurrenceMonthDay = parsedMonthDay;
  }
  const nextRunAtMs = computeNextRunAtMs(
    {
      recurrenceType,
      scheduledDate,
      scheduledTime,
      recurrenceWeekday,
      recurrenceMonthDay
    },
    nowMs
  );
  if (recurrenceType === "once" && nextRunAtMs < nowMs - 2 * 6e4) {
    return {
      ok: false,
      error: "Bir martalik bonus vaqti o\u2018tib ketgan (Asia/Tashkent). Kelajakdagi sana va vaqtni tanlang."
    };
  }
  const cleanMessage = typeof raw.message === "string" && raw.message.trim() ? raw.message.trim().slice(0, 400) : null;
  return {
    ok: true,
    data: {
      title,
      amount: parsedAmount,
      targetType,
      targetUserIds,
      recurrenceType,
      scheduledDate,
      scheduledTime,
      recurrenceWeekday,
      recurrenceMonthDay,
      message: cleanMessage,
      isEnabled: raw.isEnabled !== false,
      nextRunAtMs
    }
  };
}
function createScheduledBonus(input, createdBy, nowMs = Date.now()) {
  const checked = validateAndNormalizeBonusInput(input, nowMs);
  if (!checked.ok) return checked;
  const d = checked.data;
  const id = crypto10.randomUUID();
  const nowIso = new Date(nowMs).toISOString();
  const nextRunIso = new Date(d.nextRunAtMs).toISOString();
  db.prepare(
    `INSERT INTO scheduled_bonuses (
      id, title, amount, target_type, target_user_ids_json,
      recurrence_type, scheduled_date, scheduled_time,
      recurrence_weekday, recurrence_month_day, timezone,
      message, is_enabled, status, next_run_at, last_run_at,
      created_by, created_at, updated_at
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, NULL, ?, ?, ?)`
  ).run(
    id,
    d.title,
    d.amount,
    d.targetType,
    d.targetType === "group" ? JSON.stringify(d.targetUserIds) : null,
    d.recurrenceType,
    d.scheduledDate,
    d.scheduledTime,
    d.recurrenceWeekday,
    d.recurrenceMonthDay,
    TASHKENT_TIMEZONE,
    d.message,
    d.isEnabled ? 1 : 0,
    nextRunIso,
    createdBy,
    nowIso,
    nowIso
  );
  const row = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(id);
  return { ok: true, bonus: mapScheduledBonusRow(row) };
}
function updateScheduledBonus(bonusId, input, nowMs = Date.now()) {
  const existing = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  if (!existing) {
    return { ok: false, error: "Bonus topilmadi." };
  }
  if (existing.status === "processing") {
    return { ok: false, error: "Bonus hozir tarqatilmoqda, biroz kuting." };
  }
  if (existing.status === "completed" || existing.status === "cancelled") {
    return {
      ok: false,
      error: "Yakunlangan yoki bekor qilingan bonusni tahrirlab bo\u2018lmaydi. Yangi bonus yarating."
    };
  }
  const merged = {
    title: input.title !== void 0 ? input.title : existing.title,
    amount: input.amount !== void 0 ? input.amount : existing.amount,
    targetType: input.targetType !== void 0 ? input.targetType : existing.target_type,
    targetUserIds: input.targetUserIds !== void 0 ? input.targetUserIds : parseTargetUserIds(existing.target_user_ids_json),
    recurrenceType: input.recurrenceType !== void 0 ? input.recurrenceType : existing.recurrence_type,
    scheduledDate: input.scheduledDate !== void 0 ? input.scheduledDate : existing.scheduled_date,
    scheduledTime: input.scheduledTime !== void 0 ? input.scheduledTime : existing.scheduled_time,
    recurrenceWeekday: input.recurrenceWeekday !== void 0 ? input.recurrenceWeekday : existing.recurrence_weekday,
    recurrenceMonthDay: input.recurrenceMonthDay !== void 0 ? input.recurrenceMonthDay : existing.recurrence_month_day,
    message: input.message !== void 0 ? input.message : existing.message,
    isEnabled: input.isEnabled !== void 0 ? input.isEnabled : Boolean(existing.is_enabled)
  };
  const checked = validateAndNormalizeBonusInput(merged, nowMs);
  if (!checked.ok) return checked;
  const d = checked.data;
  const nowIso = new Date(nowMs).toISOString();
  const nextRunIso = new Date(d.nextRunAtMs).toISOString();
  db.prepare(
    `UPDATE scheduled_bonuses
     SET title = ?,
         amount = ?,
         target_type = ?,
         target_user_ids_json = ?,
         recurrence_type = ?,
         scheduled_date = ?,
         scheduled_time = ?,
         recurrence_weekday = ?,
         recurrence_month_day = ?,
         message = ?,
         is_enabled = ?,
         next_run_at = ?,
         updated_at = ?
     WHERE id = ?`
  ).run(
    d.title,
    d.amount,
    d.targetType,
    d.targetType === "group" ? JSON.stringify(d.targetUserIds) : null,
    d.recurrenceType,
    d.scheduledDate,
    d.scheduledTime,
    d.recurrenceWeekday,
    d.recurrenceMonthDay,
    d.message,
    d.isEnabled ? 1 : 0,
    nextRunIso,
    nowIso,
    bonusId
  );
  const updated = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}
function toggleScheduledBonus(bonusId, isEnabled, nowMs = Date.now()) {
  const existing = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  if (!existing) {
    return { ok: false, error: "Bonus topilmadi." };
  }
  if (existing.status === "processing") {
    return { ok: false, error: "Bonus hozir tarqatilmoqda." };
  }
  if (existing.status === "completed" || existing.status === "cancelled") {
    return {
      ok: false,
      error: "Yakunlangan yoki bekor qilingan bonus holatini o\u2018zgartirib bo\u2018lmaydi."
    };
  }
  const nextEnabled = isEnabled !== void 0 ? isEnabled : !Boolean(existing.is_enabled);
  const nowIso = new Date(nowMs).toISOString();
  let nextRunAt = existing.next_run_at;
  if (nextEnabled) {
    if (existing.recurrence_type === "once") {
      const targetMs = tashkentDateTimeToUtcMs(existing.scheduled_date, existing.scheduled_time);
      if (targetMs < nowMs - 2 * 6e4) {
        return {
          ok: false,
          error: "Bir martalik bonus vaqti o\u2018tib ketgan. Avval sanani yoki vaqtni yangilab tahrirlang."
        };
      }
      nextRunAt = new Date(targetMs).toISOString();
    } else {
      const recomputed = computeNextRunAtMs(
        {
          recurrenceType: existing.recurrence_type,
          scheduledDate: existing.scheduled_date,
          scheduledTime: existing.scheduled_time,
          recurrenceWeekday: existing.recurrence_weekday,
          recurrenceMonthDay: existing.recurrence_month_day
        },
        nowMs
      );
      nextRunAt = new Date(recomputed).toISOString();
    }
  }
  db.prepare(
    "UPDATE scheduled_bonuses SET is_enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?"
  ).run(nextEnabled ? 1 : 0, nextRunAt, nowIso, bonusId);
  const updated = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}
function cancelScheduledBonus(bonusId, nowMs = Date.now()) {
  const existing = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  if (!existing) {
    return { ok: false, error: "Bonus topilmadi." };
  }
  if (existing.status === "processing") {
    return { ok: false, error: "Tarqatish jarayoni yakunlanishini kuting." };
  }
  if (existing.status === "completed") {
    return { ok: false, error: "Allaqachon yakunlangan bonusni bekor qilib bo\u2018lmaydi." };
  }
  const nowIso = new Date(nowMs).toISOString();
  const tx = db.transaction(() => {
    db.prepare(
      "UPDATE scheduled_bonuses SET status = 'cancelled', is_enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?"
    ).run(nowIso, bonusId);
    const cancelKey = `cancelled-${nowMs}`;
    db.prepare(
      `INSERT OR IGNORE INTO bonus_runs (
        id, bonus_id, occurrence_key, bonus_title, amount_per_user, target_type,
        status, eligible_count, success_count, failed_count, total_hearts_distributed,
        error_summary, scheduled_for, started_at, completed_at
      ) VALUES (?, ?, ?, ?, ?, ?, 'cancelled', 0, 0, 0, 0, 'Administrator tomonidan bekor qilindi', ?, ?, ?)`
    ).run(
      crypto10.randomUUID(),
      existing.id,
      cancelKey,
      existing.title,
      existing.amount,
      existing.target_type,
      existing.next_run_at ?? nowIso,
      nowIso,
      nowIso
    );
  });
  tx.immediate();
  const updated = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}
function deleteScheduledBonus(bonusId) {
  const existing = db.prepare("SELECT id, title, status FROM scheduled_bonuses WHERE id = ?").get(bonusId);
  if (!existing) {
    return { ok: false, error: "Bonus topilmadi." };
  }
  if (existing.status === "processing") {
    return { ok: false, error: "Hozir tarqatilayotgan bonusni o\u2018chirib bo\u2018lmaydi." };
  }
  db.prepare("DELETE FROM scheduled_bonuses WHERE id = ?").run(bonusId);
  return { ok: true, title: existing.title };
}
function getAdminBonusesOverview(onlineUserIds) {
  const bonusRows = db.prepare(
    `SELECT * FROM scheduled_bonuses
       ORDER BY CASE WHEN status = 'pending' AND is_enabled = 1 THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END,
                COALESCE(next_run_at, updated_at) ASC,
                created_at DESC
       LIMIT 200`
  ).all();
  const bonuses = bonusRows.map(mapScheduledBonusRow);
  const upcoming = bonuses.filter((b) => b.status === "pending" && b.nextRunAt).sort((a, b) => (a.nextRunAt || "").localeCompare(b.nextRunAt || ""));
  const historyRows = db.prepare("SELECT * FROM bonus_runs ORDER BY started_at DESC LIMIT 120").all();
  const history = historyRows.map(mapBonusRunRow);
  const agg = db.prepare(
    `SELECT
         COUNT(*) as totalRuns,
         COALESCE(SUM(success_count), 0) as totalSuccessDeliveries,
         COALESCE(SUM(failed_count), 0) as totalFailedDeliveries,
         COALESCE(SUM(total_hearts_distributed), 0) as totalHeartsDistributed
       FROM bonus_runs`
  ).get();
  const onlineSet = new Set(onlineUserIds);
  const realUsers = listRealActiveUsers();
  const selectableUsers = realUsers.slice(0, 300).map((u) => ({
    ...u,
    isOnline: onlineSet.has(u.id)
  }));
  const tp = getTashkentParts(Date.now());
  return {
    bonuses,
    upcoming,
    history,
    stats: {
      totalBonuses: bonuses.length,
      activeScheduledCount: bonuses.filter((b) => b.status === "pending" && b.isEnabled).length,
      totalRuns: agg.totalRuns,
      totalSuccessDeliveries: agg.totalSuccessDeliveries,
      totalFailedDeliveries: agg.totalFailedDeliveries,
      totalHeartsDistributed: agg.totalHeartsDistributed,
      onlineUsersCount: realUsers.filter((u) => onlineSet.has(u.id)).length
    },
    selectableUsers,
    serverTashkentNow: `${tp.dateStr} ${tp.timeStr} (Asia/Tashkent)`
  };
}
function getBonusRunDetails(runId) {
  const row = db.prepare("SELECT * FROM bonus_runs WHERE id = ?").get(runId);
  if (!row) return null;
  const deliveries = db.prepare(
    `SELECT
         bd.id,
         bd.run_id as runId,
         bd.user_id as userId,
         COALESCE(u.username, 'Noma\u2019lum') as username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), COALESCE(u.username, 'Noma\u2019lum')) as displayName,
         bd.amount,
         bd.status,
         bd.error_message as errorMessage,
         bd.delivered_at as deliveredAt
       FROM bonus_deliveries bd
       LEFT JOIN users u ON u.id = bd.user_id
       WHERE bd.run_id = ?
       ORDER BY CASE WHEN bd.status = 'failed' THEN 0 ELSE 1 END, bd.delivered_at DESC
       LIMIT 300`
  ).all(runId);
  return {
    run: mapBonusRunRow(row),
    deliveries
  };
}
function executeBonusOccurrence(opts) {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const initialRow = db.prepare("SELECT * FROM scheduled_bonuses WHERE id = ?").get(opts.bonusId);
  if (!initialRow) {
    return { executed: false, reason: "not_found" };
  }
  if (initialRow.status !== "pending") {
    return { executed: false, reason: "not_eligible_state" };
  }
  if (!opts.manualNow && !initialRow.is_enabled) {
    return { executed: false, reason: "not_eligible_state" };
  }
  const scheduledForMs = initialRow.next_run_at ? Date.parse(initialRow.next_run_at) : nowMs;
  if (!opts.manualNow) {
    if (!Number.isFinite(scheduledForMs) || scheduledForMs > nowMs) {
      return { executed: false, reason: "not_due_yet" };
    }
    if (initialRow.recurrence_type !== "once" && nowMs - scheduledForMs > RECURRING_GRACE_MS) {
      const nextAfterNowMs = computeNextRunAtMs(
        {
          recurrenceType: initialRow.recurrence_type,
          scheduledDate: initialRow.scheduled_date,
          scheduledTime: initialRow.scheduled_time,
          recurrenceWeekday: initialRow.recurrence_weekday,
          recurrenceMonthDay: initialRow.recurrence_month_day
        },
        nowMs + 1e3
      );
      db.prepare(
        "UPDATE scheduled_bonuses SET next_run_at = ?, updated_at = ? WHERE id = ? AND status = ?"
      ).run(new Date(nextAfterNowMs).toISOString(), nowIso, initialRow.id, "pending");
      return { executed: false, reason: "missed_window_skipped" };
    }
  }
  const scheduledDateKey = getTashkentParts(scheduledForMs).dateStr;
  const occurrenceKey = initialRow.recurrence_type === "once" ? "once" : opts.manualNow ? `manual-${getTashkentParts(nowMs).dateStr}-${nowMs}` : scheduledDateKey;
  const runId = crypto10.randomUUID();
  const scheduledForIso = opts.manualNow ? nowIso : new Date(scheduledForMs).toISOString();
  const claimTx = db.transaction(() => {
    const fresh = db.prepare("SELECT status, is_enabled FROM scheduled_bonuses WHERE id = ?").get(initialRow.id);
    if (!fresh || fresh.status !== "pending" || !opts.manualNow && !fresh.is_enabled) {
      return false;
    }
    const insertRun = db.prepare(
      `INSERT OR IGNORE INTO bonus_runs (
          id, bonus_id, occurrence_key, bonus_title, amount_per_user, target_type,
          status, eligible_count, success_count, failed_count, total_hearts_distributed,
          scheduled_for, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'processing', 0, 0, 0, 0, ?, ?)`
    ).run(
      runId,
      initialRow.id,
      occurrenceKey,
      initialRow.title,
      initialRow.amount,
      initialRow.target_type,
      scheduledForIso,
      nowIso
    );
    if (insertRun.changes === 0) {
      return false;
    }
    db.prepare("UPDATE scheduled_bonuses SET status = 'processing', updated_at = ? WHERE id = ?").run(
      nowIso,
      initialRow.id
    );
    return true;
  });
  if (!claimTx.immediate()) {
    return { executed: false, reason: "already_executed" };
  }
  const realUsers = listRealActiveUsers();
  const realUserIdSet = new Set(realUsers.map((u) => u.id));
  let recipientIds = [];
  if (initialRow.target_type === "all") {
    recipientIds = realUsers.map((u) => u.id);
  } else if (initialRow.target_type === "online") {
    const onlineIds = Array.from(new Set(opts.getOnlineUserIds()));
    recipientIds = onlineIds.filter((id) => realUserIdSet.has(id));
  } else if (initialRow.target_type === "group") {
    const groupIds = parseTargetUserIds(initialRow.target_user_ids_json);
    recipientIds = groupIds.filter((id) => realUserIdSet.has(id));
  }
  const notifContent = buildBonusNotificationContent({
    bonusTitle: initialRow.title,
    amount: initialRow.amount,
    customMessage: initialRow.message
  });
  const creditedPayloads = [];
  const distributeTx = db.transaction(() => {
    let successCount = 0;
    let failedCount = 0;
    const errors = [];
    const insertDelivery = db.prepare(
      `INSERT OR IGNORE INTO bonus_deliveries (
         id, run_id, bonus_id, occurrence_key, user_id, amount, status, error_message, delivered_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateUserHearts = db.prepare(
      "UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ? AND is_banned = 0"
    );
    const insertHeartTx = db.prepare(
      "INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)"
    );
    const insertNotif = db.prepare(
      "INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)"
    );
    for (let idx = 0; idx < recipientIds.length; idx++) {
      const userId = recipientIds[idx];
      const spName = `sp_bonus_u_${idx}`;
      db.exec(`SAVEPOINT ${spName}`);
      try {
        opts.testBeforeUserCredit?.(userId);
        const deliveryRes = insertDelivery.run(
          crypto10.randomUUID(),
          runId,
          initialRow.id,
          occurrenceKey,
          userId,
          initialRow.amount,
          "success",
          null,
          nowIso
        );
        if (deliveryRes.changes === 0) {
          db.exec(`RELEASE SAVEPOINT ${spName}`);
          continue;
        }
        const updRes = updateUserHearts.run(initialRow.amount, nowIso, userId);
        if (updRes.changes === 0) {
          throw new Error("Foydalanuvchi faol holatda emas yoki topilmadi.");
        }
        insertHeartTx.run(
          crypto10.randomUUID(),
          userId,
          initialRow.amount,
          `Bonus: ${initialRow.title}`,
          nowIso
        );
        const notifId = crypto10.randomUUID();
        insertNotif.run(notifId, userId, "reward", notifContent.title, notifContent.body, nowIso);
        creditedPayloads.push({
          userId,
          payload: {
            notificationId: notifId,
            title: notifContent.title,
            bonusTitle: initialRow.title,
            amount: initialRow.amount,
            message: initialRow.message ?? null
          }
        });
        successCount += 1;
        db.exec(`RELEASE SAVEPOINT ${spName}`);
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        db.exec(`RELEASE SAVEPOINT ${spName}`);
        const errMsg = err instanceof Error ? err.message.slice(0, 220) : "Noma\u2018lum xatolik";
        errors.push(`${userId}: ${errMsg}`);
        failedCount += 1;
        insertDelivery.run(
          crypto10.randomUUID(),
          runId,
          initialRow.id,
          occurrenceKey,
          userId,
          initialRow.amount,
          "failed",
          errMsg,
          nowIso
        );
      }
    }
    const totalDistributed = successCount * initialRow.amount;
    const finalRunStatus = recipientIds.length > 0 && successCount === 0 && failedCount > 0 ? "failed" : "completed";
    const completedAt = (/* @__PURE__ */ new Date()).toISOString();
    db.prepare(
      `UPDATE bonus_runs
       SET status = ?,
           eligible_count = ?,
           success_count = ?,
           failed_count = ?,
           total_hearts_distributed = ?,
           error_summary = ?,
           completed_at = ?
       WHERE id = ?`
    ).run(
      finalRunStatus,
      recipientIds.length,
      successCount,
      failedCount,
      totalDistributed,
      errors.length > 0 ? errors.slice(0, 3).join(" | ").slice(0, 400) : null,
      completedAt,
      runId
    );
    if (initialRow.recurrence_type === "once") {
      db.prepare(
        `UPDATE scheduled_bonuses
         SET status = 'completed',
             is_enabled = 0,
             next_run_at = NULL,
             last_run_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(completedAt, completedAt, initialRow.id);
    } else if (opts.manualNow) {
      db.prepare(
        `UPDATE scheduled_bonuses
         SET status = 'pending',
             last_run_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(completedAt, completedAt, initialRow.id);
    } else {
      const nextMs = computeNextRunAtMs(
        {
          recurrenceType: initialRow.recurrence_type,
          scheduledDate: initialRow.scheduled_date,
          scheduledTime: initialRow.scheduled_time,
          recurrenceWeekday: initialRow.recurrence_weekday,
          recurrenceMonthDay: initialRow.recurrence_month_day
        },
        scheduledForMs + 6e4
      );
      db.prepare(
        `UPDATE scheduled_bonuses
         SET status = 'pending',
             next_run_at = ?,
             last_run_at = ?,
             updated_at = ?
         WHERE id = ?`
      ).run(new Date(nextMs).toISOString(), completedAt, completedAt, initialRow.id);
    }
    return { successCount, failedCount };
  });
  const resultCounts = distributeTx.immediate();
  if (opts.onUserBonusCredited) {
    for (const item of creditedPayloads) {
      try {
        opts.onUserBonusCredited(item.userId, item.payload);
      } catch {
      }
    }
  }
  const finalRunRow = db.prepare("SELECT * FROM bonus_runs WHERE id = ?").get(runId);
  return {
    executed: true,
    run: mapBonusRunRow(finalRunRow),
    successCount: resultCounts.successCount,
    failedCount: resultCounts.failedCount
  };
}
function recoverStaleProcessingBonuses(nowMs = Date.now()) {
  const nowIso = new Date(nowMs).toISOString();
  const stuckRows = db.prepare("SELECT * FROM scheduled_bonuses WHERE status = 'processing'").all();
  for (const row of stuckRows) {
    const staleRun = db.prepare(
      "SELECT * FROM bonus_runs WHERE bonus_id = ? AND status = 'processing' ORDER BY started_at DESC LIMIT 1"
    ).get(row.id);
    if (staleRun) {
      const counts = db.prepare(
        `SELECT
             SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as okCount,
             SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failCount
           FROM bonus_deliveries WHERE run_id = ?`
      ).get(staleRun.id);
      const okCount = counts?.okCount ?? 0;
      const failCount = counts?.failCount ?? 0;
      db.prepare(
        `UPDATE bonus_runs
         SET status = ?,
             success_count = ?,
             failed_count = ?,
             total_hearts_distributed = ?,
             error_summary = COALESCE(error_summary, 'Server qayta ishga tushganda yakunlandi'),
             completed_at = ?
         WHERE id = ?`
      ).run(
        okCount > 0 || failCount === 0 ? "completed" : "failed",
        okCount,
        failCount,
        okCount * staleRun.amount_per_user,
        nowIso,
        staleRun.id
      );
    }
    if (row.recurrence_type === "once") {
      db.prepare(
        "UPDATE scheduled_bonuses SET status = 'completed', is_enabled = 0, next_run_at = NULL, updated_at = ? WHERE id = ?"
      ).run(nowIso, row.id);
    } else {
      const nextMs = computeNextRunAtMs(
        {
          recurrenceType: row.recurrence_type,
          scheduledDate: row.scheduled_date,
          scheduledTime: row.scheduled_time,
          recurrenceWeekday: row.recurrence_weekday,
          recurrenceMonthDay: row.recurrence_month_day
        },
        nowMs + 1e3
      );
      db.prepare(
        "UPDATE scheduled_bonuses SET status = 'pending', next_run_at = ?, updated_at = ? WHERE id = ?"
      ).run(new Date(nextMs).toISOString(), nowIso, row.id);
    }
  }
}
var BonusScheduler = class {
  constructor(deps) {
    this.timer = null;
    this.isTicking = false;
    this.getOnlineUserIds = deps.getOnlineUserIds;
    this.onUserBonusCredited = deps.onUserBonusCredited;
    recoverStaleProcessingBonuses();
  }
  start(intervalMs = 1e4) {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), intervalMs);
  }
  stop() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }
  tick(nowMs = Date.now()) {
    if (this.isTicking) return [];
    this.isTicking = true;
    const results = [];
    try {
      const nowIso = new Date(nowMs).toISOString();
      const dueRows = db.prepare(
        `SELECT id FROM scheduled_bonuses
           WHERE status = 'pending'
             AND is_enabled = 1
             AND next_run_at IS NOT NULL
             AND next_run_at <= ?
           ORDER BY next_run_at ASC
           LIMIT 25`
      ).all(nowIso);
      for (const row of dueRows) {
        const res = executeBonusOccurrence({
          bonusId: row.id,
          nowMs,
          getOnlineUserIds: this.getOnlineUserIds,
          onUserBonusCredited: this.onUserBonusCredited
        });
        results.push(res);
      }
    } finally {
      this.isTicking = false;
    }
    return results;
  }
};

// server.ts
async function startServer() {
  const app = express();
  app.set("trust proxy", 1);
  app.use((_req, res, next) => {
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Referrer-Policy", "strict-origin-when-cross-origin");
    next();
  });
  app.use(express.json({ limit: "512kb" }));
  const hasPostgresEnv2 = Boolean(resolvePostgresConnectionString());
  const postgresRequired = isPostgresRequiredInRuntime();
  let dbReady = !postgresRequired;
  let dbMode = postgresRequired ? "postgres" : "sqlite";
  let dbInitError = null;
  let dbTargetLabel = null;
  let runtimeActivated = false;
  let serverListening = false;
  let roomManager;
  let bonusScheduler;
  let telegramBot;
  let battleManager;
  let vipExpiryTimer = null;
  let pgRetryTimer = null;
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
      }
    }, 6e4);
    roomManager.startLoop();
    bonusScheduler = new BonusScheduler({
      getOnlineUserIds: () => roomManager.getOnlineUserIds(),
      onUserBonusCredited: (userId, payload) => roomManager.notifyUserBonusReceived(userId, payload)
    });
    bonusScheduler.start(1e4);
    telegramBot = initTelegramBotRuntime();
    battleManager = new BattleManager({
      isUserOnline: (userId) => roomManager.isUserConnected(userId),
      emitBattleEvent: (battleId, ev) => roomManager.emitBattleEvent(battleId, ev),
      syncUser: (userId) => roomManager.syncUserProfile(userId),
      onInviteNotify: (info) => void telegramBot.notifyBattleInvite(info),
      onBattleStarted: (info) => void telegramBot.notifyBattleStartedToFriends(info),
      onMutation: () => schedulePgFlush()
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
  const tryInitDatabase = async () => {
    if (!hasPostgresEnv2 && postgresRequired) {
      dbReady = false;
      dbMode = "postgres";
      dbInitError = "Production muhitida DATABASE_URL (Prisma Postgres) sozlanmagan. Ma\u2019lumotlar yo\u2018qolmasligi uchun bo\u2018sh SQLite rejimiga o\u2018tilmadi.";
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
          `[DB READY] PostgreSQL active (${result.target}) | pgUsers=${result.pgUserCount} | localUsers=${result.sqliteUserCount}` + (result.migratedFromLocal ? ` | migrated local SQLite -> PostgreSQL (backup: ${result.backupPath})` : "")
        );
      } else {
        console.log(`[DB READY] Local SQLite active (${DB_PATH}) | users=${result.sqliteUserCount}`);
      }
      return true;
    } catch (err) {
      dbReady = false;
      dbInitError = err instanceof Error ? err.message : "Database connection failed";
      console.error(`[DB ERROR] PostgreSQL initialization failed (fail-closed 503): ${dbInitError}`);
      return false;
    }
  };
  const initialOk = await tryInitDatabase();
  if (!initialOk && hasPostgresEnv2) {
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
    }, 5e3);
    pgRetryTimer.unref?.();
  }
  app.use("/api", (req, res, next) => {
    if (req.path === "/health") {
      next();
      return;
    }
    if (!dbReady || !runtimeActivated) {
      res.status(503).json({
        error: "Ma\u2019lumotlar bazasi ulanmoqda. Iltimos, birozdan so\u2018ng qayta urinib ko\u2018ring."
      });
      return;
    }
    res.on("finish", () => {
      schedulePgFlush();
    });
    next();
  });
  const server = http.createServer(app);
  const wss = new WebSocketServer({ noServer: true });
  server.on("upgrade", (req, socket, head) => {
    try {
      const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);
      if (url.pathname === "/ws") {
        if (!dbReady || !runtimeActivated) {
          socket.write("HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n");
          socket.destroy();
          return;
        }
        wss.handleUpgrade(req, socket, head, (ws) => {
          wss.emit("connection", ws, req);
        });
      }
    } catch {
      socket.destroy();
    }
  });
  const wsAliveMap = /* @__PURE__ */ new WeakMap();
  const wsHeartbeatTimer = setInterval(() => {
    for (const client of wss.clients) {
      if (wsAliveMap.get(client) === false) {
        try {
          client.terminate();
        } catch {
        }
        continue;
      }
      wsAliveMap.set(client, false);
      if (client.readyState === client.OPEN) {
        try {
          client.ping();
        } catch {
        }
      }
    }
  }, 2e4);
  wsHeartbeatTimer.unref?.();
  wss.on("connection", (ws, req) => {
    wsAliveMap.set(ws, true);
    ws.on("pong", () => {
      wsAliveMap.set(ws, true);
    });
    const url = new URL(req.url || "/ws", `http://${req.headers.host || "localhost"}`);
    const queryToken = url.searchParams.get("token");
    const handleAuthedMessage = async (userId, rawText) => {
      try {
        const msg = JSON.parse(rawText);
        if (msg.type === "ping") {
          if (ws.readyState === ws.OPEN) {
            ws.send(
              JSON.stringify({
                type: "pong",
                ts: typeof msg.ts === "number" ? msg.ts : Date.now(),
                serverNow: Date.now()
              })
            );
          }
          return;
        }
        if (msg.type === "room:subscribe") {
          roomManager.subscribeToRoom(ws, msg.roomId ?? null);
        } else if (msg.type === "battle:subscribe") {
          const targetBattleId = typeof msg.battleId === "string" ? msg.battleId : null;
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
                  type: "battle:snapshot",
                  battleId: targetBattleId,
                  seq: snap.seq,
                  snapshot: snap
                })
              );
            }
          }
        } else if (msg.type === "chat:send" && msg.roomId && typeof msg.text === "string") {
          const res = roomManager.sendChatMessage(userId, msg.roomId, msg.text);
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: "error", error: res.error }));
          }
        } else if (msg.type === "voice:join" && typeof msg.roomId === "string") {
          const res = roomManager.handleVoiceJoin(ws, userId, msg.roomId);
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: "voice:error", error: res.error }));
          }
        } else if (msg.type === "voice:leave" && typeof msg.roomId === "string") {
          roomManager.handleVoiceLeave(userId, msg.roomId);
        } else if (msg.type === "voice:state" && typeof msg.roomId === "string") {
          const res = roomManager.handleVoiceStateUpdate(userId, msg.roomId, {
            micOn: msg.micOn,
            speaking: msg.speaking,
            level: msg.level
          });
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: "voice:error", error: res.error }));
          }
        } else if ((msg.type === "voice:offer" || msg.type === "voice:answer" || msg.type === "voice:ice") && typeof msg.roomId === "string" && typeof msg.toUserId === "string") {
          const kind = msg.type.slice(6);
          const res = roomManager.handleVoiceSignal(
            ws,
            userId,
            msg.roomId,
            msg.toUserId,
            kind,
            msg.payload
          );
          if (!res.ok && ws.readyState === ws.OPEN) {
            ws.send(JSON.stringify({ type: "voice:error", error: res.error }));
          }
        }
      } catch {
        if (ws.readyState === ws.OPEN) {
          ws.send(JSON.stringify({ type: "error", error: "Noto\u2018g\u2018ri xabar formati." }));
        }
      }
    };
    const resolveSyncUser = () => {
      if (queryToken) {
        const u = resolveSessionUser(queryToken) ?? verifyWsAuthToken(queryToken);
        if (u) return u;
      }
      const inspection = inspectRequestSession(req);
      return inspection.session?.user ?? null;
    };
    let authedUser = resolveSyncUser();
    let authPending = false;
    const queuedMessages = [];
    const finalizeAuthedSocket = (resolvedUserId) => {
      roomManager.registerClient(ws, resolvedUserId);
      while (queuedMessages.length > 0) {
        const nextRaw = queuedMessages.shift();
        if (nextRaw !== void 0) {
          void handleAuthedMessage(resolvedUserId, nextRaw);
        }
      }
    };
    ws.on("message", (raw) => {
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
    ws.on("close", () => {
      roomManager.unregisterClient(ws);
    });
    ws.on("error", () => {
      roomManager.unregisterClient(ws);
    });
    if (authedUser) {
      finalizeAuthedSocket(authedUser.id);
      return;
    }
    if (!isPostgresSyncActive()) {
      ws.close(4001, "Avtorizatsiya talab qilinadi");
      return;
    }
    authPending = true;
    void (async () => {
      try {
        if (queryToken) {
          authedUser = await resolveSessionUserWithPgFallback(queryToken) ?? await verifyWsAuthTokenWithPgFallback(queryToken);
        }
        if (!authedUser) {
          const inspection = await inspectRequestSessionWithPgFallback(
            req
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
          ws.close(4001, "Avtorizatsiya talab qilinadi");
        }
        return;
      }
      finalizeAuthedSocket(authedUser.id);
    })();
  });
  const authRateLimit = createRateLimitMiddleware({
    bucket: "auth",
    limit: 25,
    windowMs: 6e4
  });
  const resetRateLimit = createRateLimitMiddleware({
    bucket: "reset",
    limit: 8,
    windowMs: 5 * 6e4
  });
  const webhookRateLimit = createRateLimitMiddleware({
    bucket: "tg_webhook",
    limit: 120,
    windowMs: 6e4
  });
  app.post("/api/telegram/webhook", webhookRateLimit, (req, res) => {
    void telegramBot.webhookHandler(req, res);
  });
  const sanitizeAdminTgUsername = (raw) => {
    if (!raw || typeof raw !== "string") return null;
    const cleaned = raw.trim().replace(/^https?:\/\/(t\.me|telegram\.me)\//i, "").replace(/^@+/, "").split(/[/?#]/)[0].trim();
    return /^[a-zA-Z0-9_]{5,32}$/.test(cleaned) ? cleaned : null;
  };
  const resolveAdminTelegramUsername = () => {
    const fromDb = sanitizeAdminTgUsername(getAppConfig("admin_telegram_username"));
    if (fromDb) return fromDb;
    const fromEnv = sanitizeAdminTgUsername(process.env.ADMIN_TELEGRAM_USERNAME);
    if (fromEnv) return fromEnv;
    const row = db.prepare(
      "SELECT telegram_username FROM users WHERE role = 'admin' AND telegram_username IS NOT NULL AND telegram_username != '' ORDER BY created_at ASC LIMIT 1"
    ).get();
    return sanitizeAdminTgUsername(row?.telegram_username ?? null);
  };
  app.get("/api/telegram/config", (_req, res) => {
    const webAppCheck = validateTelegramWebAppUrl(telegramBot.config.webAppUrl);
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      botConfigured: Boolean(telegramBot.config.botToken),
      botUsername: telegramBot.config.botUsername || null,
      mode: telegramBot.mode,
      webAppUrlValid: webAppCheck.ok,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel
    });
  });
  app.get("/api/news", (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      items: listNewsItems(false, 25)
    });
  });
  app.get("/api/health", async (_req, res) => {
    if (!dbReady || !runtimeActivated) {
      res.status(503).json({
        ok: false,
        ready: false,
        dbMode,
        postgresRequired,
        target: dbTargetLabel,
        error: dbInitError || "Database is initializing"
      });
      return;
    }
    if (dbMode === "postgres" || postgresRequired) {
      const pgHealth = await checkPostgresHealth();
      if (!pgHealth.ok) {
        res.status(503).json({
          ok: false,
          ready: false,
          dbMode: "postgres",
          postgresRequired: true,
          target: pgHealth.target,
          database: pgHealth.database,
          tablesCount: pgHealth.tablesCount,
          missingTables: pgHealth.missingTables,
          latencyMs: pgHealth.latencyMs,
          error: pgHealth.error || "PostgreSQL ulanishi yoki jadvallari tekshiruvdan o\u2018tmadi"
        });
        return;
      }
      res.json({
        ok: true,
        ready: true,
        dbMode: "postgres",
        postgresRequired: true,
        target: pgHealth.target,
        database: pgHealth.database,
        tablesCount: pgHealth.tablesCount,
        requiredTablesPresent: true,
        usersCount: pgHealth.usersCount,
        latencyMs: pgHealth.latencyMs
      });
      return;
    }
    try {
      const row = db.prepare("SELECT COUNT(*) AS c FROM users").get();
      res.json({
        ok: true,
        ready: true,
        dbMode: "sqlite",
        postgresRequired: false,
        target: null,
        usersCount: row.c
      });
    } catch (err) {
      res.status(503).json({
        ok: false,
        ready: false,
        dbMode: "sqlite",
        postgresRequired: false,
        error: err instanceof Error ? err.message : "SQLite check failed"
      });
    }
  });
  app.get("/api/voice/config", requireAuth, (_req, res) => {
    res.json(buildVoiceConfigFromEnv(process.env));
  });
  app.get("/api/theme", (_req, res) => {
    res.json({ winterTheme: getWinterThemeSettings() });
  });
  app.get("/api/public/stats", (_req, res) => {
    const stats = getPublicPlatformStats(
      roomManager.listRooms(false).length,
      roomManager.getOnlineUsersCount()
    );
    res.json({
      ...stats,
      winterTheme: getWinterThemeSettings()
    });
  });
  app.get("/api/avatars/:fileName", (req, res) => {
    const safeName = path7.basename(String(req.params.fileName || ""));
    if (!/^[a-f0-9-]+\.(png|jpg|webp)$/i.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = path7.resolve(AVATARS_DIR, safeName);
    if (resolved.startsWith(AVATARS_DIR + path7.sep) && fs7.existsSync(resolved)) {
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`avatars/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs7.writeFileSync(resolved, stored.buffer);
    } catch {
    }
    res.setHeader("Content-Type", stored.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(stored.buffer);
  });
  app.get("/api/cosmetic-assets/:fileName", (req, res) => {
    const safeName = path7.basename(String(req.params.fileName || ""));
    if (!/^cosmetic-[a-zA-Z0-9_-]+\.(png|jpg|webp|svg|json)$/.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = resolveSafeCosmeticAssetPath(safeName);
    if (resolved) {
      const ext = path7.extname(resolved).toLowerCase();
      const mimeMap = {
        ".png": "image/png",
        ".jpg": "image/jpeg",
        ".webp": "image/webp",
        ".svg": "image/svg+xml",
        ".json": "application/json; charset=utf-8"
      };
      if (mimeMap[ext]) res.setHeader("Content-Type", mimeMap[ext]);
      res.setHeader("X-Content-Type-Options", "nosniff");
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`cosmetic-assets/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs7.writeFileSync(path7.resolve(COSMETIC_ASSETS_DIR, safeName), stored.buffer);
    } catch {
    }
    res.setHeader("Content-Type", stored.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(stored.buffer);
  });
  app.post("/api/auth/register", authRateLimit, (_req, res) => {
    res.status(403).json({
      error: "Ro\u2018yxatdan o\u2018tish o\u2018chirilgan. Iltimos, faqat Telegram orqali kiring."
    });
  });
  app.post("/api/auth/login", authRateLimit, (_req, res) => {
    res.status(403).json({
      error: "Parol bilan kirish o\u2018chirilgan. Iltimos, faqat Telegram orqali kiring."
    });
  });
  app.post("/api/auth/password-reset/request", resetRateLimit, (_req, res) => {
    res.status(403).json({
      error: "Parol tiklash o\u2018chirilgan. Hisobingiz Telegram orqali himoyalangan."
    });
  });
  app.post("/api/auth/password-reset/confirm", resetRateLimit, (_req, res) => {
    res.status(403).json({
      error: "Parol tiklash o\u2018chirilgan. Hisobingiz Telegram orqali himoyalangan."
    });
  });
  app.post("/api/auth/telegram", authRateLimit, async (req, res) => {
    const { initData, startParam, referralCode } = req.body ?? {};
    if (typeof initData !== "string" || !initData) {
      res.status(400).json({ error: "Telegram initData topilmadi." });
      return;
    }
    if (isPostgresSyncActive()) {
      try {
        const params = new URLSearchParams(initData);
        const userJson = params.get("user");
        if (userJson) {
          const parsed = JSON.parse(userJson);
          if (parsed?.id) {
            await hydrateUserByTelegramIdFromPg(String(parsed.id).trim());
          }
        }
      } catch {
      }
    }
    const parsedStart = parseStartParam(startParam);
    const resolvedRef = parsedStart?.type === "referral" ? parsedStart.value : typeof referralCode === "string" ? referralCode : null;
    const result = authenticateTelegramUser(initData, {
      referralCode: resolvedRef,
      clientIpHash: hashClientIp(req.ip)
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
    if (result.isNewAccount && result.referralOutcome?.applied && result.referralOutcome.rewardHearts > 0 && result.referralOutcome.referrerTelegramId && result.referralOutcome.referredUsername) {
      void telegramBot.notifyReferralReward({
        referrerTelegramId: result.referralOutcome.referrerTelegramId,
        referredUsername: result.referralOutcome.referredUsername,
        rewardAmount: result.referralOutcome.rewardHearts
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
      battleEnabled: getBattleSettings().enabled
    });
  });
  app.post("/api/auth/telegram/link", requireAuth, (req, res) => {
    const { initData } = req.body ?? {};
    if (typeof initData !== "string" || !initData) {
      res.status(400).json({ error: "Telegram initData topilmadi." });
      return;
    }
    const result = linkTelegramAccount(req.user.id, initData);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ user: result.user });
  });
  app.post("/api/auth/logout", requireAuth, (req, res) => {
    if (req.authToken) revokeSession(req.authToken);
    clearSessionCookie(req, res);
    res.json({ ok: true });
  });
  app.post("/api/auth/sessions/revoke-all", requireAuth, (req, res) => {
    revokeAllUserSessions(req.user.id, req.authToken);
    createNotification(
      req.user.id,
      "info",
      "Boshqa sessiyalar yopildi",
      "Boshqa qurilmalardagi barcha faol sessiyalar yakunlandi."
    );
    res.json({ ok: true });
  });
  app.get("/api/auth/me", async (req, res) => {
    const inspection = await inspectRequestSessionWithPgFallback(req);
    const sessionUser = inspection.session?.user ?? null;
    if (!sessionUser) {
      if (inspection.hadCookie && !inspection.hadBearer) {
        clearSessionCookie(req, res);
      }
      res.json({
        authenticated: false,
        user: null,
        activeRoomId: null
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
        activeRoomId: null
      });
      return;
    }
    if (inspection.session?.source === "cookie" && inspection.session.hasDuplicateCookie) {
      setSessionCookie(req, res, inspection.session.token);
    }
    const activeRoom = roomManager.findUserActiveRoom(fresh.id);
    let activeBattle = battleManager.getActiveBattleForUser(fresh.id);
    if (!activeBattle && isPostgresSyncActive()) {
      await hydrateActiveBattleForUserFromPg(fresh.id);
      activeBattle = battleManager.getActiveBattleForUser(fresh.id);
    }
    const wsToken = inspection.session?.token ? issueWsAuthToken(fresh.id, inspection.session.token) : void 0;
    res.json({
      authenticated: true,
      user: mapUserRow(fresh),
      wsToken,
      activeRoomId: activeRoom?.id ?? null,
      activeBattleId: activeBattle?.id ?? null,
      battleEnabled: getBattleSettings().enabled
    });
  });
  app.get("/api/profile", requireAuth, async (req, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user.id);
    }
    const fresh = getUserById(req.user.id);
    if (!fresh) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    res.json({
      user: mapUserRow(fresh),
      transactions: getUserTransactions(fresh.id),
      matches: getUserMatchHistory(fresh.id)
    });
  });
  app.patch("/api/profile", requireAuth, async (req, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user.id, { force: true });
    }
    const { displayName, email, username } = req.body ?? {};
    let cleanDisplay;
    if (displayName !== void 0) {
      if (typeof displayName !== "string" || displayName.trim().length < 2 || displayName.trim().length > 36) {
        res.status(400).json({ error: "Ism 2\u201336 ta belgidan iborat bo\u2018lishi kerak." });
        return;
      }
      cleanDisplay = displayName.trim();
    }
    let nextEmail;
    if (email !== void 0) {
      const check = normalizeEmail(email);
      if (!check.ok) {
        res.status(400).json({ error: check.error });
        return;
      }
      if (check.email) {
        const owner = getUserByEmail(check.email);
        if (owner && owner.id !== req.user.id) {
          res.status(400).json({ error: "Bu email boshqa hisobga ulangan." });
          return;
        }
      }
      nextEmail = check.email;
    }
    if (username !== void 0) {
      const usernameResult = changeUserUsernameAtomic(req.user.id, username);
      if (!usernameResult.ok) {
        res.status(400).json({ error: usernameResult.error });
        return;
      }
    }
    const updated = cleanDisplay !== void 0 || nextEmail !== void 0 ? updateUserProfileInfo(req.user.id, {
      displayName: cleanDisplay,
      email: nextEmail
    }) : (() => {
      const fresh = getUserById(req.user.id);
      return fresh ? mapUserRow(fresh) : null;
    })();
    if (!updated) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    roomManager.syncPlayerIdentity(updated.id, updated.username, updated.displayName);
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: updated });
  });
  app.patch("/api/profile/avatar", requireAuth, async (req, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(req.user.id, { force: true });
    }
    const avatarId = sanitizeAvatarId(req.body?.avatarId);
    const updated = updateUserProfileInfo(req.user.id, { avatarId, avatarUrl: null });
    if (!updated) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: updated });
  });
  app.post("/api/profile/avatar-upload", requireAuth, async (req, res) => {
    const dataUrl = req.body?.dataUrl;
    if (typeof dataUrl !== "string") {
      res.status(400).json({ error: "Rasm ma\u2019lumoti yuborilmadi." });
      return;
    }
    const result = saveCustomAvatarUpload(req.user.id, dataUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: result.user });
  });
  app.post("/api/profile/password", requireAuth, (req, res) => {
    const { currentPassword, newPassword } = req.body ?? {};
    if (typeof newPassword !== "string") {
      res.status(400).json({ error: "Yangi parol kiritilishi shart." });
      return;
    }
    const result = changeUserPassword({
      userId: req.user.id,
      currentPassword: typeof currentPassword === "string" ? currentPassword : "",
      newPassword
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });
  app.get("/api/notifications", requireAuth, (req, res) => {
    res.json({ notifications: getUserNotifications(req.user.id) });
  });
  app.post("/api/notifications/:id/read", requireAuth, (req, res) => {
    markNotificationRead(req.user.id, String(req.params.id));
    res.json({ ok: true });
  });
  app.post("/api/notifications/read-all", requireAuth, (req, res) => {
    markAllNotificationsRead(req.user.id);
    res.json({ ok: true });
  });
  const shopRateLimit = createRateLimitMiddleware({
    bucket: "shop_purchase",
    limit: 15,
    windowMs: 6e4,
    keyFn: (req) => req.user?.id || req.ip || "anon"
  });
  app.get("/api/shop/products", requireAuth, (_req, res) => {
    res.json({ products: listShopProducts(false) });
  });
  app.get("/api/shop/inventory", requireAuth, (req, res) => {
    res.json({ inventory: getUserInventory(req.user.id) });
  });
  app.get("/api/shop/purchases", requireAuth, (req, res) => {
    res.json({ purchases: getUserShopPurchases(req.user.id) });
  });
  app.post("/api/shop/purchase", requireAuth, shopRateLimit, (req, res) => {
    const { productId, quantity, idempotencyKey } = req.body ?? {};
    if (typeof productId !== "string" || !productId.trim()) {
      res.status(400).json({ error: "Mahsulot tanlanishi shart." });
      return;
    }
    let parsedQuantity = 1;
    if (quantity !== void 0) {
      const qVal = parseStrictInteger(quantity);
      if (qVal === null || qVal < 1 || qVal > 50) {
        res.status(400).json({ error: "Miqdor 1 dan 50 gacha butun son bo\u2018lishi kerak." });
        return;
      }
      parsedQuantity = qVal;
    }
    const result = purchaseShopProduct({
      userId: req.user.id,
      productId: productId.trim(),
      quantity: parsedQuantity,
      idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({
      duplicate: result.duplicate,
      purchase: result.purchase,
      user: result.user,
      inventory: result.inventory
    });
  });
  app.get("/api/shop/heart-packages", requireAuth, (_req, res) => {
    res.json({
      packages: listHeartPackages(false),
      adminTelegramUsername: resolveAdminTelegramUsername()
    });
  });
  app.get("/api/shop/heart-orders", requireAuth, (req, res) => {
    res.json({ orders: getUserHeartOrders(req.user.id) });
  });
  app.post("/api/shop/hearts/order", requireAuth, shopRateLimit, (req, res) => {
    const { packageId, note } = req.body ?? {};
    if (typeof packageId !== "string" || !packageId.trim()) {
      res.status(400).json({ error: "Yurak to\u2018plami tanlanishi shart." });
      return;
    }
    const result = createHeartTopupOrder({
      userId: req.user.id,
      packageId: packageId.trim(),
      paymentMethod: "manual_admin",
      note: typeof note === "string" ? note : null
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ order: result.order, pkg: result.pkg });
  });
  app.post("/api/shop/hearts/stars-invoice", requireAuth, shopRateLimit, async (req, res) => {
    if (!telegramBot.bot) {
      res.status(400).json({ error: "Telegram Stars to\u2018lovi uchun bot hozir faol emas." });
      return;
    }
    const { packageId } = req.body ?? {};
    if (typeof packageId !== "string" || !packageId.trim()) {
      res.status(400).json({ error: "Yurak to\u2018plami tanlanishi shart." });
      return;
    }
    const created = createHeartTopupOrder({
      userId: req.user.id,
      packageId: packageId.trim(),
      paymentMethod: "telegram_stars"
    });
    if (!created.ok) {
      res.status(400).json({ error: created.error });
      return;
    }
    try {
      const invoiceUrl = await createHeartStarsInvoiceLink(telegramBot, {
        orderId: created.order.id,
        userId: req.user.id,
        title: created.pkg.title,
        description: `Qora Shahar klubi \u2014 hisobingizga +${created.pkg.heartsAmount} \u2764\uFE0F qo\u2018shiladi.`,
        starsPrice: created.pkg.starsPrice
      });
      res.json({ order: created.order, invoiceUrl });
    } catch {
      db.prepare("UPDATE heart_topup_orders SET status = 'rejected', admin_note = 'Invoice yaratilmadi' WHERE id = ?").run(
        created.order.id
      );
      res.status(502).json({ error: "Telegram Stars hisob-fakturasini yaratib bo\u2018lmadi." });
    }
  });
  app.get("/api/players/:userId/dossier", requireAuth, async (req, res) => {
    const targetId = String(req.params.userId || "").trim();
    if (!targetId) {
      res.status(400).json({ error: "O\u2018yinchi ID si ko\u2018rsatilishi shart." });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user.id);
    }
    const avatarRaw = typeof req.query.avatarId === "string" ? req.query.avatarId : void 0;
    const dossier = getPlayerDossier(targetId, {
      displayName: typeof req.query.displayName === "string" ? req.query.displayName.slice(0, 48) : void 0,
      username: typeof req.query.username === "string" ? req.query.username.slice(0, 48) : void 0,
      avatarId: avatarRaw ? sanitizeAvatarId(avatarRaw) : void 0,
      avatarUrl: null
    });
    if (!dossier) {
      res.status(404).json({ error: "O\u2018yinchi topilmadi." });
      return;
    }
    const fsInfo = getFriendshipStatus(req.user.id, targetId);
    res.json({
      dossier: {
        ...dossier,
        friendshipStatus: fsInfo.status,
        pendingRequestId: fsInfo.requestId
      }
    });
  });
  app.get("/api/friends", requireAuth, async (req, res) => {
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user.id);
    }
    res.json(listUserFriends(req.user.id));
  });
  app.post("/api/friends/request", requireAuth, shopRateLimit, async (req, res) => {
    const targetUserId = typeof req.body?.targetUserId === "string" ? req.body.targetUserId.trim() : "";
    if (!targetUserId) {
      res.status(400).json({ error: "O\u2018yinchi ID si ko\u2018rsatilishi shart." });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserFriendsFromPg(req.user.id);
    }
    const result = sendFriendRequest(req.user.id, targetUserId);
    if (!result.ok) {
      const status = result.code === "NOT_FOUND" ? 404 : result.code === "ALREADY_FRIENDS" || result.code === "ALREADY_PENDING" ? 409 : 400;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    void telegramBot.notifyFriendRequest(result.payload);
    res.json({
      ok: true,
      friendshipStatus: "pending_outgoing",
      requestId: result.payload.requestId
    });
  });
  app.post("/api/friends/requests/:requestId/respond", requireAuth, async (req, res) => {
    const requestId = String(req.params.requestId || "").trim();
    const action = req.body?.action === "accept" ? "accept" : req.body?.action === "reject" ? "reject" : null;
    if (!requestId || !action) {
      res.status(400).json({ error: "Taklif ID va amal (accept/reject) ko\u2018rsatilishi shart." });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateFriendRequestByIdFromPg(requestId);
    }
    const result = respondToFriendRequest(requestId, req.user.id, action);
    if (!result.ok) {
      const status = result.code === "FORBIDDEN" ? 403 : result.code === "NOT_FOUND" ? 404 : 409;
      res.status(status).json({ error: result.error, code: result.code });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    if (result.payload.action === "accept") {
      void telegramBot.notifyFriendAccepted(result.payload);
    }
    res.json({
      ok: true,
      action: result.payload.action,
      friendshipStatus: result.payload.action === "accept" ? "friends" : "none"
    });
  });
  app.get("/api/table-themes", requireAuth, (req, res) => {
    res.json(getUserTableThemes(req.user.id));
  });
  app.post("/api/table-themes/purchase", requireAuth, (req, res) => {
    const themeId = typeof req.body?.themeId === "string" ? req.body.themeId.trim() : "";
    const equipNow = req.body?.equipNow !== false;
    const result = purchaseTableTheme({
      userId: req.user.id,
      themeId,
      equipNow
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });
  app.post("/api/table-themes/equip", requireAuth, (req, res) => {
    const themeId = typeof req.body?.themeId === "string" ? req.body.themeId.trim() : "";
    const result = equipTableTheme(req.user.id, themeId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json(result);
  });
  app.get("/api/vip/plans", requireAuth, (_req, res) => {
    res.json({
      plans: listVipPlans(false),
      economy: getHeartEconomySettings()
    });
  });
  app.post("/api/vip/purchase", requireAuth, shopRateLimit, (req, res) => {
    const { planId, idempotencyKey } = req.body ?? {};
    if (typeof planId !== "string" || !planId.trim()) {
      res.status(400).json({ error: "VIP tarif tanlanishi shart." });
      return;
    }
    const result = purchaseVipPlan(
      req.user.id,
      planId.trim(),
      typeof idempotencyKey === "string" ? idempotencyKey : void 0
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user.id);
    res.json({ user: result.user, subscription: result.subscription });
  });
  app.post("/api/vip/gifts/send", requireAuth, shopRateLimit, (req, res) => {
    const { targetUsername, cosmeticId, message, idempotencyKey } = req.body ?? {};
    if (typeof targetUsername !== "string" || typeof cosmeticId !== "string") {
      res.status(400).json({ error: "Qabul qiluvchi va sovg\u2018a tanlanishi shart." });
      return;
    }
    const result = sendVipGiftToUser({
      senderId: req.user.id,
      targetUsernameOrId: targetUsername,
      cosmeticId,
      message: typeof message === "string" ? message : void 0,
      idempotencyKey: typeof idempotencyKey === "string" ? idempotencyKey : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user.id);
    const cleanTarget = targetUsername.trim().replace(/^@/, "");
    const targetRow = db.prepare("SELECT id FROM users WHERE id = ? OR username = ? COLLATE NOCASE").get(cleanTarget, cleanTarget);
    if (targetRow) roomManager.syncUserProfile(targetRow.id);
    res.json({ user: result.user });
  });
  app.get("/api/profile/cosmetics", requireAuth, (req, res) => {
    res.json(getUserCosmeticsOverview(req.user.id));
  });
  app.post("/api/profile/cosmetics/unlock", requireAuth, shopRateLimit, (req, res) => {
    const cosmeticId = typeof req.body?.cosmeticId === "string" ? req.body.cosmeticId.trim() : "";
    if (!cosmeticId) {
      res.status(400).json({ error: "Bezak tanlanishi shart." });
      return;
    }
    const result = unlockOrBuyCosmetic(req.user.id, cosmeticId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user.id);
    res.json({ user: result.user, cosmetic: result.cosmetic });
  });
  app.post("/api/profile/cosmetics/equip", requireAuth, (req, res) => {
    const category = typeof req.body?.category === "string" ? req.body.category : null;
    const cosmeticId = req.body?.cosmeticId === null || req.body?.cosmeticId === "" ? null : typeof req.body?.cosmeticId === "string" ? req.body.cosmeticId.trim() : null;
    if (!category) {
      res.status(400).json({ error: "Bezak kategoriyasi ko\u2018rsatilishi shart." });
      return;
    }
    const result = equipCosmetic(req.user.id, category, cosmeticId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(req.user.id);
    res.json({ user: result.user });
  });
  app.get("/api/leaderboard", requireAuth, (req, res) => {
    const periodRaw = typeof req.query.period === "string" ? req.query.period : "all";
    const factionRaw = typeof req.query.faction === "string" ? req.query.faction : "all";
    const period = periodRaw === "week" || periodRaw === "month" ? periodRaw : "all";
    const faction = factionRaw === "town" || factionRaw === "mafia" ? factionRaw : "all";
    res.json(
      getLeaderboard({
        period,
        faction,
        viewerUserId: req.user.id,
        limit: 50
      })
    );
  });
  app.get("/api/referrals/me", requireAuth, (req, res) => {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    res.json({
      referral: getUserReferralSummary(
        req.user.id,
        baseUrl,
        telegramBot.config.botUsername
      )
    });
  });
  const reportRateLimit = createRateLimitMiddleware({
    bucket: "report",
    limit: 6,
    windowMs: 5 * 6e4,
    keyFn: (req) => req.user?.id || req.ip || "anon"
  });
  app.post("/api/reports", requireAuth, reportRateLimit, (req, res) => {
    const { targetUserId, roomId, reason, details } = req.body ?? {};
    if (typeof targetUserId !== "string" || typeof reason !== "string" || !reason.trim()) {
      res.status(400).json({ error: "Shikoyat sababi va o\u2018yinchi ko\u2018rsatilishi shart." });
      return;
    }
    if (targetUserId === req.user.id) {
      res.status(400).json({ error: "O\u2018zingiz ustingizdan shikoyat yubora olmaysiz." });
      return;
    }
    if (!getUserById(targetUserId)) {
      res.status(404).json({ error: "Ko\u2018rsatilgan foydalanuvchi topilmadi." });
      return;
    }
    const report = createReport({
      roomId: typeof roomId === "string" ? roomId : null,
      reporterId: req.user.id,
      targetUserId,
      reason: reason.trim().slice(0, 80),
      details: typeof details === "string" ? details.trim().slice(0, 400) : ""
    });
    res.json({ report });
  });
  app.get("/api/rooms", requireAuth, (_req, res) => {
    res.json({ rooms: roomManager.listRooms() });
  });
  app.post("/api/rooms/quick-join", requireAuth, (req, res) => {
    const result = roomManager.quickJoin(req.user);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/join-code", requireAuth, (req, res) => {
    const code = typeof req.body?.code === "string" ? req.body.code : "";
    const result = roomManager.joinByCode(req.user, code);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/join-invite", requireAuth, (req, res) => {
    const token = typeof req.body?.token === "string" ? req.body.token : "";
    const result = roomManager.joinByInviteToken(req.user, token);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room, joinedAs: result.joinedAs });
  });
  app.post("/api/rooms", requireAuth, (req, res) => {
    const { name, maxPlayers, isPrivate } = req.body ?? {};
    if (typeof name !== "string") {
      res.status(400).json({ error: "Xona nomi kiritilishi shart." });
      return;
    }
    const result = roomManager.createRoom(req.user, {
      name,
      maxPlayers: Number(maxPlayers) || 8,
      isPrivate: Boolean(isPrivate),
      roomType: Boolean(isPrivate) ? "private" : "random"
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.get("/api/rooms/:id", requireAuth, (req, res) => {
    const snapshot = roomManager.getRoomSnapshot(String(req.params.id), req.user.id);
    if (!snapshot) {
      res.status(404).json({ error: "Xona topilmadi." });
      return;
    }
    res.json({ room: snapshot });
  });
  app.post("/api/rooms/:id/join", requireAuth, (req, res) => {
    const result = roomManager.joinRoom(req.user, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/spectate", requireAuth, (req, res) => {
    const result = roomManager.spectateRoom(req.user, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/leave", requireAuth, (req, res) => {
    const forfeit = Boolean(req.body?.forfeit);
    const result = roomManager.leaveRoom(req.user.id, String(req.params.id), forfeit);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });
  app.post("/api/rooms/:id/ready", requireAuth, (req, res) => {
    const result = roomManager.toggleReady(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/start-vote", requireAuth, (req, res) => {
    const result = roomManager.toggleStartVote(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/fill-bots", requireAuth, (req, res) => {
    const result = roomManager.fillBotsForPractice(
      req.user.id,
      String(req.params.id),
      Number(req.body?.targetCount) || 6
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/reset-lobby", requireAuth, (req, res) => {
    const result = roomManager.resetLobbyAfterMatch(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/night-action", requireAuth, (req, res) => {
    const { targetId, secondaryTargetId } = req.body ?? {};
    if (typeof targetId !== "string") {
      res.status(400).json({ error: "Nishon tanlanishi shart." });
      return;
    }
    const result = roomManager.submitNightAction(
      req.user.id,
      String(req.params.id),
      targetId,
      typeof secondaryTargetId === "string" ? secondaryTargetId : null
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/discussion-ready", requireAuth, (req, res) => {
    const result = roomManager.toggleDiscussionReady(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/day-vote", requireAuth, (req, res) => {
    const { targetId } = req.body ?? {};
    if (typeof targetId !== "string") {
      res.status(400).json({ error: "Nomzod tanlanishi shart." });
      return;
    }
    const result = roomManager.submitDayVote(req.user.id, String(req.params.id), targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/confirm-vote", requireAuth, (req, res) => {
    const { choice } = req.body ?? {};
    if (choice !== "yes" && choice !== "no") {
      res.status(400).json({ error: "Tanlov \xAByes\xBB yoki \xABno\xBB bo\u2018lishi kerak." });
      return;
    }
    const result = roomManager.submitConfirmVote(req.user.id, String(req.params.id), choice);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/last-words", requireAuth, (req, res) => {
    const { text } = req.body ?? {};
    if (typeof text !== "string") {
      res.status(400).json({ error: "Matn kiritilishi shart." });
      return;
    }
    const result = roomManager.submitLastWords(req.user.id, String(req.params.id), text);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room });
  });
  app.post("/api/rooms/:id/chat", requireAuth, (req, res) => {
    const { text } = req.body ?? {};
    if (typeof text !== "string") {
      res.status(400).json({ error: "Xabar kiritilishi shart." });
      return;
    }
    const result = roomManager.sendChatMessage(req.user.id, String(req.params.id), text);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ message: result.message });
  });
  app.post("/api/rooms/:id/protection", requireAuth, (req, res) => {
    const result = roomManager.activateProtection(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    res.json({ room: result.room, remaining: result.remaining });
  });
  app.get("/api/rooms/:id/invite", requireAuth, (req, res) => {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.getRoomInviteInfo(
      req.user.id,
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
  app.post("/api/rooms/:id/invite/regenerate", requireAuth, (req, res) => {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.regenerateRoomInvite(
      req.user.id,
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
  app.post("/api/rooms/:id/invite/revoke", requireAuth, (req, res) => {
    const result = roomManager.revokeRoomInvite(req.user.id, String(req.params.id));
    if (!result.ok) {
      res.status(403).json({ error: result.error });
      return;
    }
    res.json({ ok: true });
  });
  app.patch("/api/rooms/:id/invite/settings", requireAuth, (req, res) => {
    const allowSpectators = Boolean(req.body?.allowSpectators);
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const result = roomManager.setRoomAllowSpectators(
      req.user.id,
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
  app.get("/api/battle/assets/:fileName", (req, res) => {
    const safeName = path7.basename(String(req.params.fileName || ""));
    if (!/^[a-zA-Z0-9_-]+\.(png|jpg|jpeg|webp|svg|json)$/i.test(safeName)) {
      res.status(404).end();
      return;
    }
    const resolved = resolveSafeBattleAssetPath(safeName);
    if (resolved) {
      res.setHeader("Cache-Control", "public, max-age=86400");
      res.sendFile(resolved);
      return;
    }
    const stored = getStoredAsset(`gift-assets/${safeName}`);
    if (!stored) {
      res.status(404).end();
      return;
    }
    try {
      fs7.writeFileSync(path7.resolve(GIFT_ASSETS_DIR, safeName), stored.buffer);
    } catch {
    }
    res.setHeader("Content-Type", stored.mimeType);
    res.setHeader("X-Content-Type-Options", "nosniff");
    res.setHeader("Cache-Control", "public, max-age=86400");
    res.send(stored.buffer);
  });
  app.get("/api/battle/config", requireAuth, (_req, res) => {
    res.json({
      settings: getBattleSettings(),
      gifts: listGiftCatalog(false, false)
    });
  });
  app.get("/api/battle/lobby", requireAuth, (req, res) => {
    const lobby = battleManager.listLobbyBattles(req.user.id);
    const activeBattle = battleManager.getActiveBattleForUser(req.user.id);
    res.json({
      ...lobby,
      activeBattle,
      settings: getBattleSettings()
    });
  });
  app.get("/api/battle/candidates", requireAuth, (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search : "";
    res.json({
      candidates: battleManager.listChallengerCandidates(req.user.id, search)
    });
  });
  app.get("/api/battle/leaderboard", requireAuth, (req, res) => {
    const rawPeriod = typeof req.query.period === "string" ? req.query.period : "weekly";
    const period = rawPeriod === "daily" || rawPeriod === "weekly" || rawPeriod === "monthly" || rawPeriod === "all" ? rawPeriod : "weekly";
    res.json(battleManager.getLeaderboard(period, req.user.id));
  });
  app.get("/api/battle/my-stats", requireAuth, (req, res) => {
    res.json(battleManager.getUserBattleStats(req.user.id));
  });
  const withBattleInviteUrl = (battle, req) => {
    const host = req.headers["x-forwarded-host"] || req.headers.host;
    const proto = req.headers["x-forwarded-proto"] || req.protocol;
    const baseUrl = getPublicBaseUrl(host, proto);
    const inviteUrl = buildShortInviteLink(
      "battle",
      battle.inviteToken,
      baseUrl,
      telegramBot.config.botUsername
    );
    return { ...battle, inviteUrl };
  };
  app.get("/api/battle/invite-token/:token", requireAuth, async (req, res) => {
    const token = String(req.params.token || "").trim();
    let battle = battleManager.getBattleByInviteToken(token);
    if (!battle && isPostgresSyncActive() && token) {
      await hydrateBattleByInviteTokenFromPg(token);
      battle = battleManager.getBattleByInviteToken(token);
    }
    if (!battle) {
      res.status(404).json({ error: "Battle taklifi topilmadi." });
      return;
    }
    res.json({ battle: withBattleInviteUrl(battle, req) });
  });
  app.post("/api/battle/queue/join", requireAuth, (req, res) => {
    const result = battleManager.joinMatchmakingQueue(req.user.id);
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
  app.post("/api/battle/queue/leave", requireAuth, (req, res) => {
    battleManager.leaveMatchmakingQueue(req.user.id);
    res.json({ ok: true });
  });
  app.post("/api/battle/create", requireAuth, async (req, res) => {
    const { targetUserId, durationSec } = req.body ?? {};
    const result = battleManager.createBattleInvite({
      challengerId: req.user.id,
      targetUserId: typeof targetUserId === "string" ? targetUserId : null,
      durationSec: durationSec !== void 0 ? Number(durationSec) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    const enriched = withBattleInviteUrl(result.battle, req);
    res.json({ battle: enriched, inviteLink: enriched.inviteUrl });
  });
  app.post("/api/battle/:id/accept", requireAuth, async (req, res) => {
    const battleId = String(req.params.id);
    if (isPostgresSyncActive() && !battleManager.buildSnapshot(battleId, req.user.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const result = battleManager.acceptBattleInvite(battleId, req.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ battle: withBattleInviteUrl(result.battle, req) });
  });
  app.post("/api/battle/:id/reject", requireAuth, async (req, res) => {
    const result = battleManager.rejectBattleInvite(String(req.params.id), req.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ ok: true });
  });
  app.post("/api/battle/:id/confirm", requireAuth, async (req, res) => {
    const result = battleManager.confirmBattleReady(String(req.params.id), req.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ battle: withBattleInviteUrl(result.battle, req) });
  });
  app.post("/api/battle/:id/cancel", requireAuth, async (req, res) => {
    const result = battleManager.cancelBattleByUserOrAdmin(
      String(req.params.id),
      req.user.id,
      req.user.role === "admin"
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({ ok: true });
  });
  app.post("/api/battle/:id/view/join", requireAuth, async (req, res) => {
    const battleId = String(req.params.id);
    if (isPostgresSyncActive() && !battleManager.buildSnapshot(battleId, req.user.id)) {
      await hydrateBattleByIdFromPg(battleId);
    }
    const result = battleManager.joinAsViewer(battleId, req.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    schedulePgFlush();
    res.json({ battle: withBattleInviteUrl(result.snapshot, req) });
  });
  app.post("/api/battle/:id/view/leave", requireAuth, (req, res) => {
    battleManager.leaveViewer(String(req.params.id), req.user.id);
    schedulePgFlush();
    res.json({ ok: true });
  });
  app.get("/api/battle/:id", requireAuth, async (req, res) => {
    const battleId = String(req.params.id);
    let snap = battleManager.buildSnapshot(battleId, req.user.id);
    if (!snap && isPostgresSyncActive()) {
      await hydrateBattleByIdFromPg(battleId);
      snap = battleManager.buildSnapshot(battleId, req.user.id);
    }
    if (!snap) {
      res.status(404).json({ error: "Battle topilmadi." });
      return;
    }
    res.json({ battle: withBattleInviteUrl(snap, req) });
  });
  app.post("/api/battle/:id/gift", requireAuth, async (req, res) => {
    const { receiverId, giftId, idempotencyKey } = req.body ?? {};
    if (typeof receiverId !== "string" || typeof giftId !== "string" || typeof idempotencyKey !== "string") {
      res.status(400).json({ error: "Qabul qiluvchi, sovg\u2018a va idempotency kaliti majburiy." });
      return;
    }
    const result = battleManager.sendBattleGift({
      battleId: String(req.params.id),
      senderId: req.user.id,
      receiverId,
      giftId,
      idempotencyKey,
      clientSource: "webapp"
    });
    if (!result.ok) {
      res.status(result.code === "RATE_LIMIT" ? 429 : 400).json({
        error: result.error,
        code: result.code
      });
      return;
    }
    await flushPgChangesNow().catch(() => {
    });
    res.json({
      duplicate: result.duplicate,
      giftEvent: result.giftEvent,
      newBalance: result.newBalance,
      battle: result.snapshot
    });
  });
  app.post("/api/admin/claim", (_req, res) => {
    res.status(403).json({ error: "Ruxsat etilmagan." });
  });
  const adminRouter = express.Router();
  adminRouter.use(requireAuth, requireAdmin);
  adminRouter.get("/dashboard", (_req, res) => {
    const allRooms = roomManager.listRooms(true);
    const data = getAdminDashboardData(allRooms, roomManager.getOnlineUsersCount());
    res.json(data);
  });
  adminRouter.get("/users", (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search : "";
    const statusRaw = typeof req.query.status === "string" ? req.query.status : "all";
    const status = statusRaw === "active" || statusRaw === "banned" || statusRaw === "muted" || statusRaw === "admin" ? statusRaw : "all";
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 20;
    const canViewTelegramPii = canActorViewTelegramPii(req.user);
    res.json({
      ...listAdminUsersPaginated({ search, status, page, limit, includeTelegramPii: canViewTelegramPii }),
      canViewTelegramPii
    });
  });
  adminRouter.get("/games", (_req, res) => {
    res.json({ games: roomManager.listActiveGamesForAdmin() });
  });
  adminRouter.get("/rooms", (_req, res) => {
    res.json({ rooms: roomManager.listRooms(true) });
  });
  adminRouter.get("/transactions", (req, res) => {
    const search = typeof req.query.search === "string" ? req.query.search : "";
    const typeRaw = typeof req.query.type === "string" ? req.query.type : "all";
    const type = typeRaw === "in" || typeRaw === "out" ? typeRaw : "all";
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 25;
    res.json(listAdminTransactionsPaginated({ search, type, page, limit }));
  });
  adminRouter.get("/reports", (req, res) => {
    const limit = Math.min(200, Math.max(10, Number(req.query.limit) || 100));
    res.json({ reports: listReports(limit) });
  });
  adminRouter.get("/moderation", (_req, res) => {
    res.json(listModerationRecords());
  });
  adminRouter.get("/logs", (req, res) => {
    const page = Number(req.query.page) || 1;
    const limit = Number(req.query.limit) || 25;
    res.json({
      matches: getAdminMatchLogs({ page, limit }),
      auditLogs: getAdminAuditLogs(100)
    });
  });
  const buildBotConfigPayload = () => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const webAppCheck = validateTelegramWebAppUrl(telegramBot.config.webAppUrl);
    return {
      adminTelegramIds: getDbAdminTelegramIds(),
      envAdminTelegramIds: getEnvAdminTelegramIds(),
      adminTelegramUsername: resolveAdminTelegramUsername(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      botWelcomeText: getAppConfig("bot_welcome_text") || "",
      botRulesText: getAppConfig("bot_rules_text") || "",
      botConfigured: Boolean(telegramBot.config.botToken),
      botMode: telegramBot.mode,
      botUsername: telegramBot.config.botUsername || null,
      webAppUrlValid: webAppCheck.ok
    };
  };
  adminRouter.get("/settings", (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const settings = {
      entryFeeHearts: getHeartEconomySettings().entryFeeHearts,
      minPlayers: 6,
      maxPlayersCap: 15,
      nightDurationSec: getPlatformNumericConfig("night_duration_sec", 60),
      nightFastFinishSec: 5,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      adminTelegramIds: getDbAdminTelegramIds(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      telegramBotConfigured: Boolean(telegramBot.config.botToken),
      telegramBotMode: telegramBot.mode,
      telegramBotUsername: telegramBot.config.botUsername || null,
      winterTheme: getWinterThemeSettings()
    };
    res.json({ settings });
  });
  adminRouter.patch("/theme", (req, res) => {
    const { enabled, snowEnabled, snowIntensity } = req.body ?? {};
    const updates = {};
    const changed = [];
    if (enabled !== void 0) {
      if (typeof enabled !== "boolean") {
        res.status(400).json({ error: "enabled boolean bo\u2018lishi kerak." });
        return;
      }
      updates.enabled = enabled;
      changed.push(`qishki_rejim=${enabled ? "ON" : "OFF"}`);
    }
    if (snowEnabled !== void 0) {
      if (typeof snowEnabled !== "boolean") {
        res.status(400).json({ error: "snowEnabled boolean bo\u2018lishi kerak." });
        return;
      }
      updates.snowEnabled = snowEnabled;
      changed.push(`qor=${snowEnabled ? "ON" : "OFF"}`);
    }
    if (snowIntensity !== void 0) {
      if (snowIntensity !== "low" && snowIntensity !== "medium" && snowIntensity !== "high") {
        res.status(400).json({ error: "Qor miqdori faqat low, medium yoki high bo\u2018lishi kerak." });
        return;
      }
      updates.snowIntensity = snowIntensity;
      changed.push(`qor_miqdori=${snowIntensity}`);
    }
    const nextTheme = updateWinterThemeSettings(updates);
    if (changed.length > 0) {
      logAdminAction(req.user.id, "THEME_UPDATE", null, `Qishki dizayn yangilandi: ${changed.join(", ")}`);
      roomManager.broadcastSystemEvent({
        type: "theme:winter-updated",
        winterTheme: nextTheme
      });
    }
    res.json({ winterTheme: nextTheme });
  });
  adminRouter.patch("/settings", (req, res) => {
    const { entryFeeHearts, nightDurationSec, adminTelegramUsername, winterTheme } = req.body ?? {};
    const changed = [];
    if (entryFeeHearts !== void 0) {
      const val = parseStrictInteger(entryFeeHearts);
      if (val === null || val < 0 || val > 500) {
        res.status(400).json({ error: "Kirish narxi 0\u2013500 yurak oralig\u2018ida bo\u2018lishi kerak." });
        return;
      }
      setAppConfig("entry_fee_hearts", String(val));
      changed.push(`kirish=${val}`);
    }
    if (nightDurationSec !== void 0) {
      const val = parseStrictInteger(nightDurationSec);
      if (val === null || val < 20 || val > 180) {
        res.status(400).json({ error: "Tun davomiyligi 20\u2013180 soniya oralig\u2018ida bo\u2018lishi kerak." });
        return;
      }
      setAppConfig("night_duration_sec", String(val));
      changed.push(`tun=${val}s`);
    }
    if (adminTelegramUsername !== void 0) {
      const raw = typeof adminTelegramUsername === "string" ? adminTelegramUsername.trim() : "";
      if (!raw) {
        setAppConfig("admin_telegram_username", "");
        changed.push("admin_tg=tozalandi");
      } else {
        const clean = sanitizeAdminTgUsername(raw);
        if (!clean) {
          res.status(400).json({ error: "Admin Telegram username noto\u2018g\u2018ri (masalan: @admin_user)." });
          return;
        }
        setAppConfig("admin_telegram_username", clean);
        changed.push(`admin_tg=@${clean}`);
      }
    }
    let nextWinterTheme = getWinterThemeSettings();
    let winterChanged = false;
    if (winterTheme && typeof winterTheme === "object") {
      const w = winterTheme;
      const wUpdates = {};
      if (typeof w.enabled === "boolean") {
        wUpdates.enabled = w.enabled;
        changed.push(`qishki_rejim=${w.enabled ? "ON" : "OFF"}`);
        winterChanged = true;
      }
      if (typeof w.snowEnabled === "boolean") {
        wUpdates.snowEnabled = w.snowEnabled;
        changed.push(`qor=${w.snowEnabled ? "ON" : "OFF"}`);
        winterChanged = true;
      }
      if (w.snowIntensity === "low" || w.snowIntensity === "medium" || w.snowIntensity === "high") {
        wUpdates.snowIntensity = w.snowIntensity;
        changed.push(`qor_miqdori=${w.snowIntensity}`);
        winterChanged = true;
      }
      nextWinterTheme = updateWinterThemeSettings(wUpdates);
    }
    if (changed.length > 0) {
      logAdminAction(req.user.id, "SETTINGS_UPDATE", null, `Sozlamalar yangilandi: ${changed.join(", ")}`);
    }
    if (winterChanged) {
      roomManager.broadcastSystemEvent({
        type: "theme:winter-updated",
        winterTheme: nextWinterTheme
      });
    }
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const settings = {
      entryFeeHearts: getHeartEconomySettings().entryFeeHearts,
      minPlayers: 6,
      maxPlayersCap: 15,
      nightDurationSec: getPlatformNumericConfig("night_duration_sec", 60),
      nightFastFinishSec: 5,
      adminTelegramUsername: resolveAdminTelegramUsername(),
      adminTelegramIds: getDbAdminTelegramIds(),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel,
      telegramBotConfigured: Boolean(telegramBot.config.botToken),
      telegramBotMode: telegramBot.mode,
      telegramBotUsername: telegramBot.config.botUsername || null,
      winterTheme: nextWinterTheme
    };
    res.json({ settings });
  });
  adminRouter.get("/bot-config", (_req, res) => {
    res.json({ config: buildBotConfigPayload() });
  });
  adminRouter.patch("/bot-config", (req, res) => {
    const {
      adminTelegramIds,
      adminTelegramUsername,
      newsChannelUrl,
      newsChannelLabel,
      botWelcomeText,
      botRulesText
    } = req.body ?? {};
    const changed = [];
    if (adminTelegramIds !== void 0) {
      const parsed = Array.isArray(adminTelegramIds) ? parseTelegramIdList(adminTelegramIds.map(String).join(",")) : typeof adminTelegramIds === "string" ? parseTelegramIdList(adminTelegramIds) : [];
      setDbAdminTelegramIds(parsed);
      changed.push(`admin_ids=${parsed.length}`);
    }
    if (adminTelegramUsername !== void 0) {
      const raw = typeof adminTelegramUsername === "string" ? adminTelegramUsername.trim() : "";
      if (!raw) {
        setAppConfig("admin_telegram_username", "");
      } else {
        const clean = sanitizeAdminTgUsername(raw);
        if (!clean) {
          res.status(400).json({ error: "Admin Telegram username noto\u2018g\u2018ri." });
          return;
        }
        setAppConfig("admin_telegram_username", clean);
      }
      changed.push("admin_tg");
    }
    if (newsChannelUrl !== void 0) {
      const raw = typeof newsChannelUrl === "string" ? newsChannelUrl.trim() : "";
      if (!raw) {
        setAppConfig("news_channel_url", "");
        changed.push("news_channel=tozalandi");
      } else {
        const clean = sanitizeTelegramChannelUrl(raw);
        if (!clean) {
          res.status(400).json({
            error: "Yangiliklar kanali noto\u2018g\u2018ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews"
          });
          return;
        }
        setAppConfig("news_channel_url", clean);
        changed.push(`news_channel=${clean}`);
      }
    }
    if (newsChannelLabel !== void 0) {
      const cleanLabel = typeof newsChannelLabel === "string" ? newsChannelLabel.trim().slice(0, 40) : "";
      setAppConfig("news_channel_label", cleanLabel || "\u{1F4F0} Yangiliklar");
      changed.push("news_label");
    }
    if (botWelcomeText !== void 0) {
      const cleanWelcome = typeof botWelcomeText === "string" ? botWelcomeText.trim().slice(0, 1500) : "";
      setAppConfig("bot_welcome_text", cleanWelcome);
      changed.push("bot_welcome");
    }
    if (botRulesText !== void 0) {
      const cleanRules = typeof botRulesText === "string" ? botRulesText.trim().slice(0, 2500) : "";
      setAppConfig("bot_rules_text", cleanRules);
      changed.push("bot_rules");
    }
    if (changed.length > 0) {
      logAdminAction(
        req.user.id,
        "BOT_CONFIG_UPDATE",
        null,
        `Bot sozlamalari yangilandi: ${changed.join(", ")}`
      );
    }
    res.json({ config: buildBotConfigPayload() });
  });
  adminRouter.get("/news", (_req, res) => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    res.json({
      items: listNewsItems(true, 100),
      newsChannelUrl: newsUrl,
      newsChannelLabel: newsLabel
    });
  });
  adminRouter.post("/news", (req, res) => {
    const { title, body, channelUrl, isPublished } = req.body ?? {};
    if (typeof title !== "string" || typeof body !== "string") {
      res.status(400).json({ error: "Sarlavha va matn kiritilishi shart." });
      return;
    }
    const result = createNewsItem({
      title,
      body,
      channelUrl: typeof channelUrl === "string" ? channelUrl : null,
      isPublished: isPublished !== false,
      createdBy: req.user.id
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "NEWS_CREATE", result.item.id, `Yangilik: ${result.item.title}`);
    res.json({ item: result.item });
  });
  adminRouter.patch("/news/:id", (req, res) => {
    const { title, body, channelUrl, isPublished } = req.body ?? {};
    const result = updateNewsItem(String(req.params.id), {
      title: typeof title === "string" ? title : void 0,
      body: typeof body === "string" ? body : void 0,
      channelUrl: channelUrl !== void 0 ? typeof channelUrl === "string" ? channelUrl : null : void 0,
      isPublished: isPublished !== void 0 ? Boolean(isPublished) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "NEWS_UPDATE", result.item.id, `Yangilik tahrirlandi: ${result.item.title}`);
    res.json({ item: result.item });
  });
  adminRouter.delete("/news/:id", (req, res) => {
    const ok = deleteNewsItem(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Yangilik topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "NEWS_DELETE", String(req.params.id), "Yangilik o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.post("/bot/broadcast", async (req, res) => {
    const { title, body, includeNewsChannel } = req.body ?? {};
    if (typeof body !== "string" || body.trim().length < 3) {
      res.status(400).json({ error: "E\u2019lon matni kamida 3 ta belgi bo\u2018lsin." });
      return;
    }
    if (!telegramBot.config.botToken) {
      res.status(400).json({ error: "Telegram bot tokeni ulanmagan." });
      return;
    }
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    const result = await telegramBot.broadcastAnnouncement({
      title: typeof title === "string" ? title.slice(0, 100) : void 0,
      body: body.trim().slice(0, 2e3),
      channelUrl: includeNewsChannel !== false ? newsUrl : null,
      channelLabel: newsLabel
    });
    logAdminAction(
      req.user.id,
      "BOT_BROADCAST",
      null,
      `Telegram xabarnoma: ${result.sent}/${result.total} yetkazildi`
    );
    res.json(result);
  });
  adminRouter.get("/overview", (req, res) => {
    const userRows = db.prepare("SELECT * FROM users ORDER BY created_at DESC LIMIT 120").all();
    const matchCount = db.prepare("SELECT COUNT(*) as c FROM matches").get().c;
    const totalHearts = db.prepare("SELECT COALESCE(SUM(hearts), 0) as s FROM users").get().s;
    const recentMatches = db.prepare(
      "SELECT id, room_name as roomName, winner_team as winnerTeam, player_count as playerCount, ended_at as endedAt FROM matches ORDER BY ended_at DESC LIMIT 25"
    ).all();
    const allRooms = roomManager.listRooms(true);
    const activeGames = allRooms.filter(
      (r) => r.phase !== "lobby" && r.phase !== "countdown" && r.phase !== "ended"
    ).length;
    const reports = listReports(50);
    const openReports = reports.filter((r) => r.status === "open").length;
    const overview = {
      stats: {
        totalUsers: userRows.length,
        totalMatches: matchCount,
        activeRooms: allRooms.length,
        activeGames,
        totalHearts,
        openReports
      },
      users: userRows.map((r) => mapAdminUserRow(r, canActorViewTelegramPii(req.user))),
      rooms: allRooms,
      recentMatches,
      reports,
      auditLogs: getAdminAuditLogs(50)
    };
    res.json(overview);
  });
  adminRouter.post("/users", (req, res) => {
    const { telegramId, displayName, username, role, hearts, freeGamesLeft, rating } = req.body ?? {};
    if (typeof telegramId !== "string" || !telegramId.trim()) {
      res.status(400).json({ error: "Telegram ID kiritilishi shart." });
      return;
    }
    const parsedHearts = isPresentInput(hearts) ? parseStrictInteger(hearts) : void 0;
    const parsedFreeGames = isPresentInput(freeGamesLeft) ? parseStrictInteger(freeGamesLeft) : void 0;
    const parsedRating = isPresentInput(rating) ? parseStrictInteger(rating) : void 0;
    if (parsedHearts === null || parsedFreeGames === null || parsedRating === null) {
      res.status(400).json({ error: "Yuraklar, bepul o\u2018yinlar va reyting butun son bo\u2018lishi kerak." });
      return;
    }
    const result = adminCreateOrPromoteUser({
      telegramId,
      displayName: typeof displayName === "string" ? displayName : void 0,
      username: typeof username === "string" ? username : void 0,
      role: role === "admin" ? "admin" : "user",
      hearts: parsedHearts,
      freeGamesLeft: parsedFreeGames,
      rating: parsedRating
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    const canViewTelegramPii = canActorViewTelegramPii(req.user);
    const freshRow = getUserById(result.user.id);
    const responseUser = freshRow ? mapAdminUserRow(freshRow, canViewTelegramPii) : result.user;
    logAdminAction(
      req.user.id,
      result.created ? "USER_CREATE" : "USER_PROMOTE",
      result.user.id,
      `@${result.user.username} (rol=${result.user.role})`
    );
    res.json({ user: responseUser, created: result.created });
  });
  adminRouter.patch("/users/:id", async (req, res) => {
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const canViewTelegramPii = canActorViewTelegramPii(req.user);
    const { displayName, username, role, hearts, freeGamesLeft, rating, telegramId } = req.body ?? {};
    const parsedHearts = hearts !== void 0 ? parseStrictInteger(hearts) : void 0;
    const parsedFreeGames = freeGamesLeft !== void 0 ? parseStrictInteger(freeGamesLeft) : void 0;
    const parsedRating = rating !== void 0 ? parseStrictInteger(rating) : void 0;
    if (parsedHearts === null || parsedFreeGames === null || parsedRating === null) {
      res.status(400).json({ error: "Yuraklar, bepul o\u2018yinlar va reyting butun son bo\u2018lishi kerak." });
      return;
    }
    const result = adminUpdateUser(targetId, req.user.id, {
      displayName: typeof displayName === "string" ? displayName : void 0,
      username: typeof username === "string" ? username : void 0,
      role: role === "admin" || role === "user" ? role : void 0,
      hearts: parsedHearts,
      freeGamesLeft: parsedFreeGames,
      rating: parsedRating,
      telegramId: canViewTelegramPii && telegramId !== void 0 ? telegramId === null ? null : String(telegramId) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncPlayerIdentity(result.user.id, result.user.username, result.user.displayName);
    const freshRow = getUserById(result.user.id);
    const responseUser = freshRow ? mapAdminUserRow(freshRow, canViewTelegramPii) : result.user;
    logAdminAction(
      req.user.id,
      "USER_UPDATE",
      targetId,
      `${result.user.username} (rol=${result.user.role}, \u2764\uFE0F=${result.user.hearts}, reyting=${result.user.rating})`
    );
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: responseUser });
  });
  adminRouter.delete("/users/:id", async (req, res) => {
    const targetId = String(req.params.id);
    const result = adminDeleteUser(targetId, req.user.id);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "USER_DELETE", targetId, `Foydalanuvchi o\u2018chirildi: @${result.username}`);
    await flushPgChangesNow().catch(() => {
    });
    res.json({ ok: true });
  });
  adminRouter.post("/users/:id/hearts", async (req, res) => {
    const amount = parseStrictInteger(req.body?.amount);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 120) : "";
    if (amount === null || amount === 0 || Math.abs(amount) > 5e4) {
      res.status(400).json({ error: "Yuraklar miqdori -50000 dan +50000 gacha butun son bo\u2018lishi kerak." });
      return;
    }
    if (reason.length < 2) {
      res.status(400).json({ error: "Sabab kamida 2 ta belgidan iborat bo\u2018lishi kerak." });
      return;
    }
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const updated = adjustUserHeartsAdmin(targetId, amount, reason);
    if (!updated) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    logAdminAction(
      req.user.id,
      "HEARTS_ADJUST",
      targetId,
      `${updated.username}: ${amount > 0 ? `+${amount}` : amount} \u2764\uFE0F (${reason})`
    );
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: updated });
  });
  adminRouter.post("/users/:id/ban", async (req, res) => {
    const targetId = String(req.params.id);
    if (targetId === req.user.id) {
      res.status(400).json({ error: "O\u2018zingizni bloklay olmaysiz." });
      return;
    }
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const isBanned = Boolean(req.body?.isBanned);
    const reason = typeof req.body?.reason === "string" ? req.body.reason.trim().slice(0, 200) : null;
    const rawDuration = req.body?.durationMinutes;
    const durationMinutes = isPresentInput(rawDuration) ? parseStrictInteger(rawDuration) : null;
    if (isPresentInput(rawDuration) && (durationMinutes === null || durationMinutes < 0)) {
      res.status(400).json({ error: "Blok muddati manfiy bo\u2018lmagan butun son bo\u2018lishi kerak." });
      return;
    }
    const updated = setUserBanned(targetId, { isBanned, reason, durationMinutes });
    if (!updated) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    const durLabel = isBanned && durationMinutes && durationMinutes > 0 ? `${durationMinutes} daqiqa` : "doimiy";
    logAdminAction(
      req.user.id,
      isBanned ? "USER_BAN" : "USER_UNBAN",
      targetId,
      `${updated.username}: ${isBanned ? `bloklandi (${durLabel}${reason ? `, sabab: ${reason}` : ""})` : "blokdan chiqarildi"}`
    );
    await flushPgChangesNow().catch(() => {
    });
    res.json({ ok: true, user: updated });
  });
  adminRouter.post("/users/:id/mute", async (req, res) => {
    const targetId = String(req.params.id);
    if (isPostgresSyncActive()) {
      await hydrateUserByIdFromPg(targetId, { force: true });
    }
    const rawMinutes = req.body?.minutes;
    const parsedMinutes = rawMinutes !== void 0 ? parseStrictInteger(rawMinutes) : 0;
    if (parsedMinutes === null || parsedMinutes < 0) {
      res.status(400).json({ error: "Mute muddati manfiy bo\u2018lmagan butun son bo\u2018lishi kerak." });
      return;
    }
    const reason = typeof req.body?.reason === "string" && req.body.reason.trim() ? req.body.reason.trim().slice(0, 200) : "Suhbat qoidabuzarligi";
    const safeMinutes = parsedMinutes > 0 ? Math.min(parsedMinutes, 10080) : 0;
    const mutedUntil = safeMinutes > 0 ? Date.now() + safeMinutes * 6e4 : null;
    const updated = setUserMuted(targetId, mutedUntil, mutedUntil ? reason : null);
    if (!updated) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    createNotification(
      targetId,
      mutedUntil ? "warning" : "info",
      mutedUntil ? "Chat cheklovi" : "Chat cheklovi bekor qilindi",
      mutedUntil ? `Sizga ${safeMinutes} daqiqa muddatga suhbat cheklovi qo\u2018yildi. Sabab: ${reason}` : "Endi stollarda suhbat yozishingiz mumkin."
    );
    logAdminAction(
      req.user.id,
      mutedUntil ? "USER_MUTE" : "USER_UNMUTE",
      targetId,
      `${updated.username}: ${mutedUntil ? `${safeMinutes} daqiqa mute (${reason})` : "mute bekor qilindi"}`
    );
    await flushPgChangesNow().catch(() => {
    });
    res.json({ user: updated });
  });
  adminRouter.post("/users/:id/reset-token", (req, res) => {
    const targetId = String(req.params.id);
    const target = getUserById(targetId);
    if (!target) {
      res.status(404).json({ error: "Foydalanuvchi topilmadi." });
      return;
    }
    const code = issuePasswordResetCodeForUser(targetId);
    logAdminAction(
      req.user.id,
      "ISSUE_RESET_CODE",
      targetId,
      `${target.username} uchun 15 daqiqalik tiklash kodi berildi`
    );
    res.json({ code, username: target.username, expiresMinutes: 15 });
  });
  adminRouter.post("/reports/:id", (req, res) => {
    const status = req.body?.status === "dismissed" ? "dismissed" : "resolved";
    const note = typeof req.body?.adminNote === "string" ? req.body.adminNote.trim().slice(0, 240) : "";
    const ok = resolveReport(String(req.params.id), status, note);
    if (!ok) {
      res.status(404).json({ error: "Shikoyat topilmadi." });
      return;
    }
    logAdminAction(
      req.user.id,
      "REPORT_RESOLVE",
      String(req.params.id),
      `Shikoyat holati: ${status}${note ? ` (${note})` : ""}`
    );
    res.json({ ok: true });
  });
  adminRouter.delete("/reports/:id", (req, res) => {
    const ok = deleteReport(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Shikoyat topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "REPORT_DELETE", String(req.params.id), "Shikoyat o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.delete("/matches/:id", (req, res) => {
    const ok = deleteMatchLog(String(req.params.id));
    if (!ok) {
      res.status(404).json({ error: "Partiya logi topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "MATCH_LOG_DELETE", String(req.params.id), "Partiya logi o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.post("/rooms", (req, res) => {
    const { name, maxPlayers, roomType, isPermanent } = req.body ?? {};
    if (typeof name !== "string") {
      res.status(400).json({ error: "Xona nomi kiritilishi shart." });
      return;
    }
    const parsedMax = isPresentInput(maxPlayers) ? parseStrictInteger(maxPlayers) : 8;
    if (parsedMax === null) {
      res.status(400).json({ error: "Maksimal o\u2018yinchilar soni butun son bo\u2018lishi kerak." });
      return;
    }
    const result = roomManager.adminCreateRoom({
      name,
      maxPlayers: parsedMax,
      roomType: roomType === "private" ? "private" : "random",
      isPermanent: Boolean(isPermanent)
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "ROOM_CREATE", result.room.id, `Yangi xona: ${result.room.name}`);
    res.json({ room: result.room });
  });
  adminRouter.patch("/rooms/:id", (req, res) => {
    const roomId = String(req.params.id);
    const { name, maxPlayers, isPrivate } = req.body ?? {};
    const parsedMax = maxPlayers !== void 0 ? parseStrictInteger(maxPlayers) : void 0;
    if (parsedMax === null) {
      res.status(400).json({ error: "Maksimal o\u2018yinchilar soni butun son bo\u2018lishi kerak." });
      return;
    }
    const result = roomManager.adminUpdateRoom(roomId, {
      name: typeof name === "string" ? name : void 0,
      maxPlayers: parsedMax,
      isPrivate: isPrivate !== void 0 ? Boolean(isPrivate) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "ROOM_UPDATE", roomId, `Xona tahrirlandi: ${result.room.name}`);
    res.json({ room: result.room });
  });
  adminRouter.post("/rooms/:id/close", (req, res) => {
    const roomId = String(req.params.id);
    const closed = roomManager.adminCloseRoom(roomId);
    if (!closed) {
      res.status(404).json({ error: "Xona topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "ROOM_CLOSE", roomId, `Xona yopildi / tozalandi`);
    res.json({ ok: true });
  });
  adminRouter.get("/shop", (_req, res) => {
    res.json(getAdminShopOverview());
  });
  adminRouter.post("/shop/products", (req, res) => {
    const { slug, name, description, itemType, priceHearts, isActive } = req.body ?? {};
    if (typeof slug !== "string" || typeof name !== "string") {
      res.status(400).json({ error: "Slug va mahsulot nomi kiritilishi shart." });
      return;
    }
    const parsedPrice = parseStrictInteger(priceHearts);
    if (parsedPrice === null) {
      res.status(400).json({ error: "Mahsulot narxi butun son bo\u2018lishi kerak." });
      return;
    }
    const safeItemType = itemType === "protection" || itemType === "documents" || itemType === "active_role" ? itemType : "other";
    const result = createShopProductAdmin({
      slug,
      name,
      description: typeof description === "string" ? description : "",
      itemType: safeItemType,
      priceHearts: parsedPrice,
      isActive: isActive !== false
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "SHOP_PRODUCT_CREATE",
      result.product.id,
      `${result.product.name} (${result.product.priceHearts} \u2764\uFE0F)`
    );
    res.json({ product: result.product });
  });
  adminRouter.patch("/shop/products/:id", (req, res) => {
    const productId = String(req.params.id);
    const { name, description, priceHearts, isActive } = req.body ?? {};
    const parsedPrice = priceHearts !== void 0 ? parseStrictInteger(priceHearts) : void 0;
    if (parsedPrice === null) {
      res.status(400).json({ error: "Mahsulot narxi butun son bo\u2018lishi kerak." });
      return;
    }
    const result = updateShopProductAdmin(productId, {
      name: typeof name === "string" ? name : void 0,
      description: typeof description === "string" ? description : void 0,
      priceHearts: parsedPrice,
      isActive: isActive !== void 0 ? Boolean(isActive) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "SHOP_PRODUCT_UPDATE",
      productId,
      `${result.product.name}: narx=${result.product.priceHearts} \u2764\uFE0F, faol=${result.product.isActive ? "ha" : "yo\u2018q"}`
    );
    res.json({ product: result.product });
  });
  adminRouter.delete("/shop/products/:id", (req, res) => {
    const productId = String(req.params.id);
    const result = deleteShopProductAdmin(productId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "SHOP_PRODUCT_DELETE", productId, "Do\u2018kon mahsuloti o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.post("/shop/heart-packages", (req, res) => {
    const { slug, title, heartsAmount, bonusLabel, starsPrice, uzsPrice, sortOrder, isActive } = req.body ?? {};
    if (typeof title !== "string") {
      res.status(400).json({ error: "To\u2018plam nomi kiritilishi shart." });
      return;
    }
    const parsedHearts = parseStrictInteger(heartsAmount);
    const parsedStars = parseStrictInteger(starsPrice);
    const parsedUzs = parseStrictInteger(uzsPrice);
    const parsedSort = isPresentInput(sortOrder) ? parseStrictInteger(sortOrder) : void 0;
    if (parsedHearts === null || parsedStars === null || parsedUzs === null || parsedSort === null) {
      res.status(400).json({ error: "Yurak soni, Stars va so\u2018m narxlari butun son bo\u2018lishi kerak." });
      return;
    }
    const result = createHeartPackageAdmin({
      slug: typeof slug === "string" ? slug : void 0,
      title,
      heartsAmount: parsedHearts,
      bonusLabel: typeof bonusLabel === "string" ? bonusLabel : null,
      starsPrice: parsedStars,
      uzsPrice: parsedUzs,
      sortOrder: parsedSort,
      isActive: isActive !== false
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "HEART_PACKAGE_CREATE",
      result.package.id,
      `${result.package.title} (${result.package.heartsAmount} \u2764\uFE0F)`
    );
    res.json({ package: result.package });
  });
  adminRouter.patch("/shop/heart-packages/:id", (req, res) => {
    const packageId = String(req.params.id);
    const { title, heartsAmount, bonusLabel, starsPrice, uzsPrice, sortOrder, isActive } = req.body ?? {};
    const parsedHearts = heartsAmount !== void 0 ? parseStrictInteger(heartsAmount) : void 0;
    const parsedStars = starsPrice !== void 0 ? parseStrictInteger(starsPrice) : void 0;
    const parsedUzs = uzsPrice !== void 0 ? parseStrictInteger(uzsPrice) : void 0;
    const parsedSort = sortOrder !== void 0 ? parseStrictInteger(sortOrder) : void 0;
    if (parsedHearts === null || parsedStars === null || parsedUzs === null || parsedSort === null) {
      res.status(400).json({ error: "Yurak soni, Stars va so\u2018m narxlari butun son bo\u2018lishi kerak." });
      return;
    }
    const result = updateHeartPackageAdmin(packageId, {
      title: typeof title === "string" ? title : void 0,
      heartsAmount: parsedHearts,
      bonusLabel: bonusLabel !== void 0 ? typeof bonusLabel === "string" ? bonusLabel : null : void 0,
      starsPrice: parsedStars,
      uzsPrice: parsedUzs,
      sortOrder: parsedSort,
      isActive: isActive !== void 0 ? Boolean(isActive) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "HEART_PACKAGE_UPDATE",
      packageId,
      `${result.package.title}: ${result.package.heartsAmount} \u2764\uFE0F (${result.package.uzsPrice} so\u2018m / ${result.package.starsPrice} Stars)`
    );
    res.json({ package: result.package });
  });
  adminRouter.delete("/shop/heart-packages/:id", (req, res) => {
    const packageId = String(req.params.id);
    const result = deleteHeartPackageAdmin(packageId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "HEART_PACKAGE_DELETE", packageId, "Yurak to\u2018plami o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.patch("/shop/table-themes/:id", (req, res) => {
    const themeId = String(req.params.id);
    const { name, description, priceHearts } = req.body ?? {};
    const parsedPrice = priceHearts !== void 0 ? parseStrictInteger(priceHearts) : void 0;
    if (parsedPrice === null) {
      res.status(400).json({ error: "Stol foni narxi butun son bo\u2018lishi kerak." });
      return;
    }
    const result = updateTableThemeAdmin(themeId, {
      name: typeof name === "string" ? name : void 0,
      description: typeof description === "string" ? description : void 0,
      priceHearts: parsedPrice
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "TABLE_THEME_UPDATE",
      themeId,
      `${result.theme.name}: ${result.theme.priceHearts} \u2764\uFE0F`
    );
    res.json({ theme: result.theme });
  });
  adminRouter.post("/shop/heart-orders/:id/review", (req, res) => {
    const orderId = String(req.params.id);
    const action = req.body?.action;
    if (action !== "approve" && action !== "reject") {
      res.status(400).json({ error: "Harakat \xABapprove\xBB yoki \xABreject\xBB bo\u2018lishi kerak." });
      return;
    }
    const adminNote = typeof req.body?.adminNote === "string" ? req.body.adminNote : void 0;
    const result = adminReviewHeartOrder({ orderId, action, adminNote });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      action === "approve" ? "HEARTS_TOPUP_APPROVE" : "HEARTS_TOPUP_REJECT",
      result.order.userId,
      `${result.order.packageTitle} (+${result.order.heartsAmount} \u2764\uFE0F): ${action}${adminNote ? ` (${adminNote})` : ""}`
    );
    res.json({ order: result.order, user: result.updatedUser });
  });
  adminRouter.get("/referrals", (_req, res) => {
    res.json(getAdminReferralOverview());
  });
  adminRouter.patch("/referrals/settings", (req, res) => {
    const raw = req.body?.rewardHeartsPerInvite;
    const parsed = parseStrictInteger(raw);
    if (parsed === null || parsed < 0 || parsed > 1e3) {
      res.status(400).json({ error: "Taklif mukofoti 0 dan 1000 yurakkacha bo\u2018lishi kerak." });
      return;
    }
    const saved = setReferralRewardHearts(parsed);
    logAdminAction(
      req.user.id,
      "REFERRAL_SETTINGS_UPDATE",
      null,
      `Referral mukofoti: ${saved} \u2764\uFE0F`
    );
    res.json({ rewardHeartsPerInvite: saved });
  });
  adminRouter.get("/bonuses", (_req, res) => {
    res.json(getAdminBonusesOverview(roomManager.getOnlineUserIds()));
  });
  adminRouter.get("/bonuses/runs/:runId", (req, res) => {
    const details = getBonusRunDetails(String(req.params.runId));
    if (!details) {
      res.status(404).json({ error: "Bonus tarqatish yozuvi topilmadi." });
      return;
    }
    res.json(details);
  });
  adminRouter.post("/bonuses", (req, res) => {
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
      isEnabled
    } = req.body ?? {};
    if (typeof title !== "string") {
      res.status(400).json({ error: "Bonus nomi kiritilishi shart." });
      return;
    }
    const parsedAmount = parseStrictInteger(amount);
    if (parsedAmount === null) {
      res.status(400).json({ error: "Bonus miqdori butun son bo\u2018lishi kerak." });
      return;
    }
    if (typeof scheduledTime !== "string") {
      res.status(400).json({ error: "Bonus beriladigan vaqt kiritilishi shart." });
      return;
    }
    const safeTarget = targetType === "online" || targetType === "group" ? targetType : "all";
    const safeRecurrence = recurrenceType === "daily" || recurrenceType === "weekly" || recurrenceType === "monthly" ? recurrenceType : "once";
    const result = createScheduledBonus(
      {
        title,
        amount: parsedAmount,
        targetType: safeTarget,
        targetUserIds: Array.isArray(targetUserIds) ? targetUserIds : void 0,
        recurrenceType: safeRecurrence,
        scheduledDate: typeof scheduledDate === "string" ? scheduledDate : void 0,
        scheduledTime,
        recurrenceWeekday: recurrenceWeekday !== void 0 && recurrenceWeekday !== null ? Number(recurrenceWeekday) : null,
        recurrenceMonthDay: recurrenceMonthDay !== void 0 && recurrenceMonthDay !== null ? Number(recurrenceMonthDay) : null,
        message: typeof message === "string" ? message : null,
        isEnabled: isEnabled !== false
      },
      req.user.id
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BONUS_CREATE",
      result.bonus.id,
      `${result.bonus.title}: ${result.bonus.amount} \u2764\uFE0F (${result.bonus.targetType}, ${result.bonus.recurrenceType}, ${result.bonus.scheduledDate} ${result.bonus.scheduledTime})`
    );
    res.json({ bonus: result.bonus });
  });
  adminRouter.patch("/bonuses/:id", (req, res) => {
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
      isEnabled
    } = req.body ?? {};
    const parsedAmount = amount !== void 0 ? parseStrictInteger(amount) : void 0;
    if (parsedAmount === null) {
      res.status(400).json({ error: "Bonus miqdori butun son bo\u2018lishi kerak." });
      return;
    }
    const result = updateScheduledBonus(bonusId, {
      title: typeof title === "string" ? title : void 0,
      amount: parsedAmount,
      targetType: targetType === "all" || targetType === "online" || targetType === "group" ? targetType : void 0,
      targetUserIds: Array.isArray(targetUserIds) ? targetUserIds : void 0,
      recurrenceType: recurrenceType === "once" || recurrenceType === "daily" || recurrenceType === "weekly" || recurrenceType === "monthly" ? recurrenceType : void 0,
      scheduledDate: typeof scheduledDate === "string" ? scheduledDate : void 0,
      scheduledTime: typeof scheduledTime === "string" ? scheduledTime : void 0,
      recurrenceWeekday: recurrenceWeekday !== void 0 ? recurrenceWeekday === null ? null : Number(recurrenceWeekday) : void 0,
      recurrenceMonthDay: recurrenceMonthDay !== void 0 ? recurrenceMonthDay === null ? null : Number(recurrenceMonthDay) : void 0,
      message: message !== void 0 ? typeof message === "string" ? message : null : void 0,
      isEnabled: isEnabled !== void 0 ? Boolean(isEnabled) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BONUS_UPDATE",
      bonusId,
      `${result.bonus.title}: ${result.bonus.amount} \u2764\uFE0F (${result.bonus.scheduledDate} ${result.bonus.scheduledTime})`
    );
    res.json({ bonus: result.bonus });
  });
  adminRouter.post("/bonuses/:id/toggle", (req, res) => {
    const bonusId = String(req.params.id);
    const isEnabled = req.body?.isEnabled !== void 0 ? Boolean(req.body.isEnabled) : void 0;
    const result = toggleScheduledBonus(bonusId, isEnabled);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BONUS_TOGGLE",
      bonusId,
      `${result.bonus.title}: ${result.bonus.isEnabled ? "yoqildi" : "vaqtincha to\u2018xtatildi"}`
    );
    res.json({ bonus: result.bonus });
  });
  adminRouter.post("/bonuses/:id/cancel", (req, res) => {
    const bonusId = String(req.params.id);
    const result = cancelScheduledBonus(bonusId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "BONUS_CANCEL", bonusId, `${result.bonus.title} bekor qilindi`);
    res.json({ bonus: result.bonus });
  });
  adminRouter.post("/bonuses/:id/run-now", (req, res) => {
    const bonusId = String(req.params.id);
    const execRes = executeBonusOccurrence({
      bonusId,
      getOnlineUserIds: () => roomManager.getOnlineUserIds(),
      onUserBonusCredited: (userId, payload) => roomManager.notifyUserBonusReceived(userId, payload),
      manualNow: true
    });
    if (!execRes.executed) {
      res.status(400).json({
        error: execRes.reason === "not_found" ? "Bonus topilmadi." : execRes.reason === "already_executed" ? "Bu bonus allaqachon tarqatilgan." : "Bu bonusni hozir tarqatib bo\u2018lmaydi."
      });
      return;
    }
    logAdminAction(
      req.user.id,
      "BONUS_RUN_NOW",
      bonusId,
      `${execRes.run.bonusTitle}: ${execRes.successCount} ta o\u2018yinchiga +${execRes.run.amountPerUser} \u2764\uFE0F yuborildi`
    );
    res.json(execRes);
  });
  adminRouter.delete("/bonuses/:id", (req, res) => {
    const bonusId = String(req.params.id);
    const result = deleteScheduledBonus(bonusId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "BONUS_DELETE", bonusId, `Bonus o\u2018chirildi: ${result.title}`);
    res.json({ ok: true });
  });
  adminRouter.get("/battle/overview", (_req, res) => {
    res.json(battleManager.getAdminOverview());
  });
  adminRouter.patch("/battle/settings", (req, res) => {
    const result = updateBattleSettings(req.body ?? {});
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BATTLE_SETTINGS_UPDATE",
      "battle",
      `enabled=${result.settings.enabled}, duration=${result.settings.durationSec}s, refund=${result.settings.refundOnCancel}`
    );
    battleManager.emitListUpdated();
    res.json({ settings: result.settings });
  });
  adminRouter.post("/battle/assets/upload", (req, res) => {
    const { dataUrl, kind } = req.body ?? {};
    if (typeof dataUrl !== "string" || kind !== "image" && kind !== "animation") {
      res.status(400).json({ error: "dataUrl va kind (image/animation) majburiy." });
      return;
    }
    const result = saveGiftUploadedAsset(dataUrl, kind);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "BATTLE_ASSET_UPLOAD", result.url, `Sovg\u2018a ${kind} fayli yuklandi`);
    res.json({ url: result.url });
  });
  adminRouter.post("/battle/gifts", (req, res) => {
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
      isActive
    } = req.body ?? {};
    const price = parseStrictInteger(heartPrice);
    if (price === null || price <= 0) {
      res.status(400).json({ error: "Sovg\u2018a narxi musbat butun son bo\u2018lishi kerak." });
      return;
    }
    const result = createGiftCatalogItemAdmin({
      slug: typeof slug === "string" ? slug : "",
      name: typeof name === "string" ? name : "",
      description: typeof description === "string" ? description : "",
      icon: typeof icon === "string" ? icon : void 0,
      category: category === "premium" ? "premium" : category === "oddiy" ? "oddiy" : void 0,
      image: typeof image === "string" ? image : "",
      animation: typeof animation === "string" ? animation : "",
      heartPrice: price,
      basePoints: basePoints !== void 0 ? Number(basePoints) : void 0,
      effectType: typeof effectType === "string" ? effectType : void 0,
      effectDurationSec: effectDurationSec !== void 0 ? Number(effectDurationSec) : void 0,
      tier,
      sortOrder: sortOrder !== void 0 ? Number(sortOrder) : 100,
      isActive: isActive !== false
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BATTLE_GIFT_CREATE",
      result.gift.id,
      `${result.gift.icon} ${result.gift.name} (${result.gift.heartPrice} \u{1F6AC}, ${result.gift.category})`
    );
    res.json({ gift: result.gift });
  });
  adminRouter.patch("/battle/gifts/:id", (req, res) => {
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
      isActive
    } = req.body ?? {};
    const parsedPrice = heartPrice !== void 0 ? parseStrictInteger(heartPrice) : void 0;
    if (parsedPrice === null) {
      res.status(400).json({ error: "Sovg\u2018a narxi butun son bo\u2018lishi kerak." });
      return;
    }
    const result = updateGiftCatalogItemAdmin(String(req.params.id), {
      name: typeof name === "string" ? name : void 0,
      description: typeof description === "string" ? description : void 0,
      icon: typeof icon === "string" ? icon : void 0,
      category: category === "premium" ? "premium" : category === "oddiy" ? "oddiy" : void 0,
      image: typeof image === "string" ? image : void 0,
      animation: typeof animation === "string" ? animation : void 0,
      heartPrice: parsedPrice,
      basePoints: basePoints !== void 0 ? Number(basePoints) : void 0,
      effectType: typeof effectType === "string" ? effectType : void 0,
      effectDurationSec: effectDurationSec !== void 0 ? Number(effectDurationSec) : void 0,
      tier,
      sortOrder: sortOrder !== void 0 ? Number(sortOrder) : void 0,
      isActive: isActive !== void 0 ? Boolean(isActive) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BATTLE_GIFT_UPDATE",
      result.gift.id,
      `${result.gift.icon} ${result.gift.name}: ${result.gift.heartPrice} \u{1F6AC} (active=${result.gift.isActive})`
    );
    res.json({ gift: result.gift });
  });
  adminRouter.delete("/battle/gifts/:id", (req, res) => {
    const giftId = String(req.params.id);
    const result = softDeleteGiftCatalogItemAdmin(giftId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "BATTLE_GIFT_DELETE", giftId, "Sovg\u2018a katalogdan o\u2018chirildi (soft-delete)");
    res.json({ ok: true });
  });
  adminRouter.post("/battle/promos", (req, res) => {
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
      isActive
    } = req.body ?? {};
    const result = createBattlePromoAdmin({
      title: typeof title === "string" ? title : "",
      description: typeof description === "string" ? description : "",
      promoType: promoType === "winner_bonus" || promoType === "spectator_cashback" ? promoType : "multiplier",
      multiplier: multiplier !== void 0 ? Number(multiplier) : 2,
      bonusHearts: bonusHearts !== void 0 ? Number(bonusHearts) : 0,
      minGiftHearts: minGiftHearts !== void 0 ? Number(minGiftHearts) : 1,
      maxUsesTotal: maxUsesTotal !== void 0 && maxUsesTotal !== null ? Number(maxUsesTotal) : null,
      maxUsesPerUser: maxUsesPerUser !== void 0 ? Number(maxUsesPerUser) : 3,
      startsAt: typeof startsAt === "string" && startsAt.trim() ? startsAt.trim() : null,
      endsAt: typeof endsAt === "string" && endsAt.trim() ? endsAt.trim() : null,
      isActive: isActive !== false
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BATTLE_PROMO_CREATE",
      result.promo.id,
      `${result.promo.title} (x${result.promo.multiplier})`
    );
    res.json({ promo: result.promo });
  });
  adminRouter.post("/battle/promos/:id/toggle", (req, res) => {
    const result = toggleBattlePromoAdmin(
      String(req.params.id),
      req.body?.isActive !== void 0 ? Boolean(req.body.isActive) : void 0
    );
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "BATTLE_PROMO_TOGGLE",
      result.promo.id,
      `${result.promo.title}: ${result.promo.isActive ? "yoqildi" : "to\u2018xtatildi"}`
    );
    res.json({ promo: result.promo });
  });
  adminRouter.delete("/battle/promos/:id", (req, res) => {
    const promoId = String(req.params.id);
    if (!deleteBattlePromoAdmin(promoId)) {
      res.status(404).json({ error: "Aksiya topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "BATTLE_PROMO_DELETE", promoId, "Battle aksiyasi o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.post("/battle/:id/cancel", (req, res) => {
    const battleId = String(req.params.id);
    const reason = typeof req.body?.reason === "string" ? req.body.reason : void 0;
    const result = battleManager.cancelBattleByUserOrAdmin(battleId, req.user.id, true, reason);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "BATTLE_ADMIN_CANCEL", battleId, reason || "Battle admin tomonidan bekor qilindi");
    res.json({ ok: true });
  });
  adminRouter.get("/economy", (_req, res) => {
    res.json(getAdminEconomyOverview());
  });
  adminRouter.patch("/economy/settings", (req, res) => {
    const result = updateHeartEconomySettings(req.body ?? {});
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "ECONOMY_SETTINGS_UPDATE",
      "economy",
      `kirish=${result.settings.entryFeeHearts}\u2764\uFE0F, g\u2018olib=${result.settings.winnerTotalPayoutHearts}\u2764\uFE0F, exp=${result.settings.winExpReward}, durang=${result.settings.drawRule}`
    );
    res.json({ settings: result.settings });
  });
  adminRouter.get("/exp", (_req, res) => {
    res.json(getAdminExpOverview());
  });
  adminRouter.post("/exp/levels", (req, res) => {
    const { id, level, minExp, title, badgeIcon, rewardCosmeticId } = req.body ?? {};
    const result = upsertLevelConfigAdmin({
      id: typeof id === "string" ? id : void 0,
      level: Number(level),
      minExp: Number(minExp),
      title: typeof title === "string" ? title : "",
      badgeIcon: typeof badgeIcon === "string" ? badgeIcon : void 0,
      rewardCosmeticId: typeof rewardCosmeticId === "string" ? rewardCosmeticId : null
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "LEVEL_CONFIG_UPSERT",
      result.level.id,
      `L${result.level.level} (${result.level.minExp} EXP) \u2014 ${result.level.title}`
    );
    res.json({ level: result.level });
  });
  adminRouter.delete("/exp/levels/:id", (req, res) => {
    const result = deleteLevelConfigAdmin(String(req.params.id));
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "LEVEL_CONFIG_DELETE", String(req.params.id), "Daraja o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.post("/exp/users/:id/adjust", (req, res) => {
    const targetId = String(req.params.id);
    const { delta, reason } = req.body ?? {};
    const parsedDelta = parseStrictInteger(delta);
    if (parsedDelta === null) {
      res.status(400).json({ error: "EXP o\u2018zgarishi butun son bo\u2018lishi kerak." });
      return;
    }
    const result = adjustUserExpAdmin(targetId, parsedDelta, typeof reason === "string" ? reason : "");
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    if (result.levelUp) {
      roomManager.emitLevelUp(result.levelUp);
    }
    logAdminAction(
      req.user.id,
      "USER_EXP_ADJUST",
      targetId,
      `${result.user.username}: ${parsedDelta > 0 ? `+${parsedDelta}` : parsedDelta} EXP (${String(reason || "")})`
    );
    res.json({ user: result.user, levelUp: result.levelUp ?? null });
  });
  adminRouter.get("/vip", (_req, res) => {
    res.json(getAdminVipOverview());
  });
  adminRouter.post("/vip/plans", (req, res) => {
    const { slug, name, description, durationDays, priceHearts, tier, badgeLabel, perks, isActive, sortOrder } = req.body ?? {};
    const result = createVipPlanAdmin({
      slug: typeof slug === "string" ? slug : void 0,
      name: typeof name === "string" ? name : "",
      description: typeof description === "string" ? description : "",
      durationDays: Number(durationDays),
      priceHearts: Number(priceHearts),
      tier,
      badgeLabel: typeof badgeLabel === "string" ? badgeLabel : void 0,
      perks: Array.isArray(perks) ? perks.map(String) : void 0,
      isActive: isActive !== false,
      sortOrder: sortOrder !== void 0 ? Number(sortOrder) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "VIP_PLAN_CREATE",
      result.plan.id,
      `${result.plan.name} (${result.plan.durationDays} kun, ${result.plan.priceHearts} \u2764\uFE0F)`
    );
    res.json({ plan: result.plan });
  });
  adminRouter.patch("/vip/plans/:id", (req, res) => {
    const body = req.body ?? {};
    const result = updateVipPlanAdmin(String(req.params.id), {
      name: typeof body.name === "string" ? body.name : void 0,
      description: typeof body.description === "string" ? body.description : void 0,
      durationDays: body.durationDays !== void 0 ? Number(body.durationDays) : void 0,
      priceHearts: body.priceHearts !== void 0 ? Number(body.priceHearts) : void 0,
      tier: body.tier,
      badgeLabel: typeof body.badgeLabel === "string" ? body.badgeLabel : void 0,
      perks: Array.isArray(body.perks) ? body.perks.map(String) : void 0,
      isActive: body.isActive !== void 0 ? Boolean(body.isActive) : void 0,
      sortOrder: body.sortOrder !== void 0 ? Number(body.sortOrder) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "VIP_PLAN_UPDATE",
      result.plan.id,
      `${result.plan.name}: ${result.plan.priceHearts} \u2764\uFE0F (${result.plan.durationDays} kun)`
    );
    res.json({ plan: result.plan });
  });
  adminRouter.delete("/vip/plans/:id", (req, res) => {
    const planId = String(req.params.id);
    if (!deleteVipPlanAdmin(planId)) {
      res.status(404).json({ error: "VIP tarif topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "VIP_PLAN_DELETE", planId, "VIP tarif o\u2018chirildi");
    res.json({ ok: true });
  });
  adminRouter.patch("/vip/flags", (req, res) => {
    const flags = updateVipFeatureFlagsAdmin(req.body ?? {});
    logAdminAction(req.user.id, "VIP_FLAGS_UPDATE", "vip", "VIP imkoniyatlari yangilandi");
    res.json({ featureFlags: flags });
  });
  adminRouter.post("/vip/users/:id/grant", (req, res) => {
    const targetId = String(req.params.id);
    const { planId, durationDays, tier } = req.body ?? {};
    const result = adminGrantOrExtendVip({
      userId: targetId,
      planId: typeof planId === "string" && planId.trim() ? planId.trim() : null,
      durationDays: Number(durationDays),
      tier
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    logAdminAction(
      req.user.id,
      "VIP_USER_GRANT",
      targetId,
      `${result.user.username}: +${Number(durationDays)} kun VIP berildi`
    );
    res.json({ user: result.user });
  });
  adminRouter.post("/vip/users/:id/revoke", (req, res) => {
    const targetId = String(req.params.id);
    const result = adminRevokeVip(targetId);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    roomManager.syncUserProfile(targetId);
    logAdminAction(req.user.id, "VIP_USER_REVOKE", targetId, `${result.user.username} VIP bekor qilindi`);
    res.json({ user: result.user });
  });
  adminRouter.get("/cosmetics", (_req, res) => {
    res.json(getAdminCosmeticsOverview());
  });
  adminRouter.post("/cosmetics/assets/upload", (req, res) => {
    const dataUrl = typeof req.body?.dataUrl === "string" ? req.body.dataUrl : "";
    const result = saveCosmeticUploadedAsset(dataUrl);
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "COSMETIC_ASSET_UPLOAD", result.assetUrl, "Bezak fayli yuklandi");
    res.json({ assetUrl: result.assetUrl });
  });
  adminRouter.post("/cosmetics", (req, res) => {
    const b = req.body ?? {};
    const result = createProfileCosmeticAdmin({
      slug: typeof b.slug === "string" ? b.slug : void 0,
      name: typeof b.name === "string" ? b.name : "",
      description: typeof b.description === "string" ? b.description : "",
      category: b.category,
      accessType: b.accessType,
      requiredLevel: b.requiredLevel !== void 0 ? Number(b.requiredLevel) : 1,
      priceHearts: b.priceHearts !== void 0 ? Number(b.priceHearts) : 0,
      cssClass: typeof b.cssClass === "string" ? b.cssClass : void 0,
      previewValue: typeof b.previewValue === "string" ? b.previewValue : void 0,
      assetUrl: typeof b.assetUrl === "string" ? b.assetUrl : null,
      isAnimated: Boolean(b.isAnimated),
      isActive: b.isActive !== false,
      sortOrder: b.sortOrder !== void 0 ? Number(b.sortOrder) : 50
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(
      req.user.id,
      "COSMETIC_CREATE",
      result.cosmetic.id,
      `${result.cosmetic.name} (${result.cosmetic.category}, ${result.cosmetic.accessType})`
    );
    res.json({ cosmetic: result.cosmetic });
  });
  adminRouter.patch("/cosmetics/:id", (req, res) => {
    const b = req.body ?? {};
    const result = updateProfileCosmeticAdmin(String(req.params.id), {
      name: typeof b.name === "string" ? b.name : void 0,
      description: typeof b.description === "string" ? b.description : void 0,
      accessType: b.accessType,
      requiredLevel: b.requiredLevel !== void 0 ? Number(b.requiredLevel) : void 0,
      priceHearts: b.priceHearts !== void 0 ? Number(b.priceHearts) : void 0,
      cssClass: typeof b.cssClass === "string" ? b.cssClass : void 0,
      previewValue: typeof b.previewValue === "string" ? b.previewValue : void 0,
      assetUrl: b.assetUrl !== void 0 ? typeof b.assetUrl === "string" ? b.assetUrl : null : void 0,
      isAnimated: b.isAnimated !== void 0 ? Boolean(b.isAnimated) : void 0,
      isActive: b.isActive !== void 0 ? Boolean(b.isActive) : void 0,
      sortOrder: b.sortOrder !== void 0 ? Number(b.sortOrder) : void 0
    });
    if (!result.ok) {
      res.status(400).json({ error: result.error });
      return;
    }
    logAdminAction(req.user.id, "COSMETIC_UPDATE", result.cosmetic.id, `${result.cosmetic.name} yangilandi`);
    res.json({ cosmetic: result.cosmetic });
  });
  adminRouter.delete("/cosmetics/:id", (req, res) => {
    const id = String(req.params.id);
    if (!deleteProfileCosmeticAdmin(id)) {
      res.status(404).json({ error: "Bezak topilmadi." });
      return;
    }
    logAdminAction(req.user.id, "COSMETIC_DELETE", id, "Bezak o\u2018chirildi");
    res.json({ ok: true });
  });
  app.use("/api/admin", adminRouter);
  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: "spa"
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path7.resolve(process.cwd(), "dist");
    const gzipAssetCache = /* @__PURE__ */ new Map();
    const compressibleMimeByExt = {
      ".js": "application/javascript; charset=utf-8",
      ".mjs": "application/javascript; charset=utf-8",
      ".css": "text/css; charset=utf-8",
      ".html": "text/html; charset=utf-8",
      ".svg": "image/svg+xml; charset=utf-8",
      ".json": "application/json; charset=utf-8"
    };
    app.use((req, res, next) => {
      if (req.method !== "GET" && req.method !== "HEAD") {
        next();
        return;
      }
      if (req.path.startsWith("/api/") || req.path.startsWith("/ws")) {
        next();
        return;
      }
      const acceptEnc = String(req.headers["accept-encoding"] || "");
      if (!acceptEnc.includes("gzip")) {
        next();
        return;
      }
      const ext = path7.extname(req.path).toLowerCase();
      const mime = compressibleMimeByExt[ext];
      if (!mime) {
        next();
        return;
      }
      const resolved = path7.resolve(distDir, req.path.replace(/^\/+/, ""));
      if (!resolved.startsWith(distDir + path7.sep)) {
        next();
        return;
      }
      let cached = gzipAssetCache.get(resolved);
      if (!cached) {
        if (!fs7.existsSync(resolved)) {
          next();
          return;
        }
        try {
          const stat = fs7.statSync(resolved);
          if (!stat.isFile() || stat.size < 1024 || stat.size > 5e6) {
            next();
            return;
          }
          const raw = fs7.readFileSync(resolved);
          cached = { buf: zlib.gzipSync(raw, { level: 6 }), mime };
          gzipAssetCache.set(resolved, cached);
        } catch {
          next();
          return;
        }
      }
      res.setHeader("Content-Type", cached.mime);
      res.setHeader("Content-Encoding", "gzip");
      res.setHeader("Vary", "Accept-Encoding");
      res.setHeader(
        "Cache-Control",
        req.path.startsWith("/assets/") ? "public, max-age=31536000, immutable" : "no-cache"
      );
      res.status(200).end(req.method === "HEAD" ? void 0 : cached.buf);
    });
    app.use(
      express.static(distDir, {
        index: false,
        setHeaders: (res, filePath) => {
          const rel = path7.relative(distDir, filePath).replace(/\\/g, "/");
          if (rel.startsWith("assets/")) {
            res.setHeader("Cache-Control", "public, max-age=31536000, immutable");
          } else if (/\.(jpg|jpeg|png|webp|ico|woff2?)$/i.test(rel)) {
            res.setHeader("Cache-Control", "public, max-age=604800");
          } else if (rel === "index.html") {
            res.setHeader("Cache-Control", "no-cache");
          }
        }
      })
    );
    const indexPath = path7.join(distDir, "index.html");
    let indexHtmlRaw = null;
    let indexHtmlGzip = null;
    if (fs7.existsSync(indexPath)) {
      try {
        indexHtmlRaw = fs7.readFileSync(indexPath);
        indexHtmlGzip = zlib.gzipSync(indexHtmlRaw, { level: 6 });
      } catch {
      }
    }
    app.get("*", (req, res) => {
      if (req.path.startsWith("/api/")) {
        res.status(404).json({ error: "API yo\u2018li topilmadi." });
        return;
      }
      res.setHeader("Cache-Control", "no-cache");
      if (indexHtmlRaw) {
        res.setHeader("Content-Type", "text/html; charset=utf-8");
        res.setHeader("Vary", "Accept-Encoding");
        if (indexHtmlGzip && String(req.headers["accept-encoding"] || "").includes("gzip")) {
          res.setHeader("Content-Encoding", "gzip");
          res.status(200).end(indexHtmlGzip);
          return;
        }
        res.status(200).end(indexHtmlRaw);
        return;
      }
      res.sendFile(indexPath);
    });
  }
  const port = Number(process.env.PORT) || 3e3;
  server.listen(port, "0.0.0.0", () => {
    serverListening = true;
    console.log(`Qora Shahar Mafia server listening on http://localhost:${port}`);
    if (runtimeActivated) {
      void telegramBot.start();
    }
  });
  const walCheckpointTimer = setInterval(() => {
    checkpointDb("PASSIVE");
  }, 6e4);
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
      void stopAndFlushPostgresSync().catch(() => {
      }).finally(() => {
        checkpointAndCloseDb();
        process.exit(0);
      });
    };
    server.close(() => {
      finalizeDbExit();
    });
    setTimeout(() => {
      finalizeDbExit();
    }, 3e3).unref?.();
  };
  process.on("SIGTERM", shutdown);
  process.on("SIGINT", shutdown);
}
startServer().catch((err) => {
  console.error("Failed to start Qora Shahar server:", err);
  process.exit(1);
});
