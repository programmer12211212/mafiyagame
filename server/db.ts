import Database from 'better-sqlite3';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  AdminAuditLog,
  AdminDashboardData,
  AdminTransactionItem,
  AdminUserItem,
  AppNotification,
  AvatarId,
  CosmeticCategory,
  HeartTransaction,
  LevelConfigItem,
  LevelUpPayload,
  MatchHistoryItem,
  NewsItem,
  PlayerCosmeticSummary,
  PlayerReport,
  PublicPlatformStats,
  RoleId,
  RoomSummary,
  ShopItemType,
  UserProfile,
  VipFeatureFlags,
  VipTierId,
  WinnerTeam,
} from '../src/game/types';
import {
  DEFAULT_LEVEL_CONFIGS,
  DEFAULT_VIP_FEATURE_FLAGS,
  isVipActive,
  resolveLevelFromExp,
} from '../src/game/economy';
import {
  generateRandomGameUsername,
  isAutoGameUsername,
  validateCustomUsername,
} from './usernameRules';

export const DATA_DIR = path.resolve(process.cwd(), 'data');
export const AVATARS_DIR = path.join(DATA_DIR, 'avatars');
export const GIFT_ASSETS_DIR = path.join(DATA_DIR, 'gift-assets');
export const COSMETIC_ASSETS_DIR = path.join(DATA_DIR, 'cosmetic-assets');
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

export const DB_PATH = process.env.MAFIA_DB_PATH
  ? path.resolve(process.env.MAFIA_DB_PATH)
  : path.join(DATA_DIR, 'mafia.db');
const dbDir = path.dirname(DB_PATH);
if (!fs.existsSync(dbDir)) {
  fs.mkdirSync(dbDir, { recursive: true });
}
export const db = new Database(DB_PATH);

db.pragma('busy_timeout = 5000');
db.pragma('journal_mode = WAL');
db.pragma('synchronous = FULL');
db.pragma('wal_autocheckpoint = 100');
db.pragma('foreign_keys = ON');

const hasPostgresEnv = Boolean(
  (process.env.DATABASE_URL || process.env.NEON_DATABASE_URL || process.env.POSTGRES_URL || '').trim()
);

if (process.env.K_SERVICE && !process.env.MAFIA_DB_PATH && !hasPostgresEnv) {
  console.warn(
    `[DB WARNING] Running on Cloud Run (K_SERVICE=${process.env.K_SERVICE}) with container-local SQLite (${DB_PATH}) and no DATABASE_URL configured. ` +
      'Local disk is ephemeral and will reset on Publish/redeploy. ' +
      'Set Neon PostgreSQL DATABASE_URL in Cloud Run / AI Studio Secrets for persistent storage.'
  );
}

export function checkpointDb(mode: 'PASSIVE' | 'FULL' | 'RESTART' | 'TRUNCATE' = 'PASSIVE'): void {
  try {
    if (db.open) {
      db.pragma(`wal_checkpoint(${mode})`);
    }
  } catch (err) {
    console.warn('[DB WARNING] WAL checkpoint failed:', err);
  }
}

export function checkpointAndCloseDb(): void {
  try {
    if (db.open) {
      db.pragma('wal_checkpoint(TRUNCATE)');
      db.close();
    }
  } catch (err) {
    console.warn('[DB WARNING] Clean DB shutdown failed:', err);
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

// Safe forward migrations for existing databases
const userColumns = db.prepare('PRAGMA table_info(users)').all() as Array<{ name: string }>;
const existingCols = new Set(userColumns.map((c) => c.name));
if (!existingCols.has('display_name')) {
  db.exec("ALTER TABLE users ADD COLUMN display_name TEXT NOT NULL DEFAULT ''");
}
if (!existingCols.has('email')) {
  db.exec('ALTER TABLE users ADD COLUMN email TEXT');
  db.exec('CREATE UNIQUE INDEX IF NOT EXISTS idx_users_email_nocase ON users(email COLLATE NOCASE) WHERE email IS NOT NULL');
}
if (!existingCols.has('avatar_url')) {
  db.exec('ALTER TABLE users ADD COLUMN avatar_url TEXT');
}
if (!existingCols.has('muted_until')) {
  db.exec('ALTER TABLE users ADD COLUMN muted_until INTEGER');
}
if (!existingCols.has('first_name')) {
  db.exec('ALTER TABLE users ADD COLUMN first_name TEXT');
}
if (!existingCols.has('last_name')) {
  db.exec('ALTER TABLE users ADD COLUMN last_name TEXT');
}
if (!existingCols.has('telegram_username')) {
  db.exec('ALTER TABLE users ADD COLUMN telegram_username TEXT');
}
if (!existingCols.has('telegram_photo_url')) {
  db.exec('ALTER TABLE users ADD COLUMN telegram_photo_url TEXT');
}
if (!existingCols.has('language_code')) {
  db.exec('ALTER TABLE users ADD COLUMN language_code TEXT');
}
if (!existingCols.has('updated_at')) {
  db.exec('ALTER TABLE users ADD COLUMN updated_at TEXT');
}
if (!existingCols.has('last_login_at')) {
  db.exec('ALTER TABLE users ADD COLUMN last_login_at TEXT');
}
if (!existingCols.has('ban_reason')) {
  db.exec('ALTER TABLE users ADD COLUMN ban_reason TEXT');
}
if (!existingCols.has('banned_until')) {
  db.exec('ALTER TABLE users ADD COLUMN banned_until INTEGER');
}
if (!existingCols.has('mute_reason')) {
  db.exec('ALTER TABLE users ADD COLUMN mute_reason TEXT');
}
if (!existingCols.has('referral_code')) {
  db.exec('ALTER TABLE users ADD COLUMN referral_code TEXT');
}
if (!existingCols.has('referred_by_user_id')) {
  db.exec('ALTER TABLE users ADD COLUMN referred_by_user_id TEXT');
}
if (!existingCols.has('equipped_table_theme')) {
  db.exec("ALTER TABLE users ADD COLUMN equipped_table_theme TEXT NOT NULL DEFAULT 'classic-emerald'");
}
if (!existingCols.has('exp')) {
  db.exec('ALTER TABLE users ADD COLUMN exp INTEGER NOT NULL DEFAULT 0');
}
if (!existingCols.has('level')) {
  db.exec('ALTER TABLE users ADD COLUMN level INTEGER NOT NULL DEFAULT 1');
}
if (!existingCols.has('win_streak')) {
  db.exec('ALTER TABLE users ADD COLUMN win_streak INTEGER NOT NULL DEFAULT 0');
}
if (!existingCols.has('best_win_streak')) {
  db.exec('ALTER TABLE users ADD COLUMN best_win_streak INTEGER NOT NULL DEFAULT 0');
}
if (!existingCols.has('vip_plan_id')) {
  db.exec('ALTER TABLE users ADD COLUMN vip_plan_id TEXT');
}
if (!existingCols.has('vip_tier')) {
  db.exec('ALTER TABLE users ADD COLUMN vip_tier TEXT');
}
if (!existingCols.has('vip_expires_at')) {
  db.exec('ALTER TABLE users ADD COLUMN vip_expires_at TEXT');
}
if (!existingCols.has('equipped_frame_id')) {
  db.exec('ALTER TABLE users ADD COLUMN equipped_frame_id TEXT');
}
if (!existingCols.has('equipped_bg_id')) {
  db.exec('ALTER TABLE users ADD COLUMN equipped_bg_id TEXT');
}
if (!existingCols.has('equipped_nick_effect_id')) {
  db.exec('ALTER TABLE users ADD COLUMN equipped_nick_effect_id TEXT');
}
if (!existingCols.has('equipped_title_id')) {
  db.exec('ALTER TABLE users ADD COLUMN equipped_title_id TEXT');
}
if (!existingCols.has('equipped_anim_id')) {
  db.exec('ALTER TABLE users ADD COLUMN equipped_anim_id TEXT');
}
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_telegram_id_unique ON users(telegram_id) WHERE telegram_id IS NOT NULL'
);
db.exec(
  'CREATE UNIQUE INDEX IF NOT EXISTS idx_users_referral_code_unique ON users(referral_code) WHERE referral_code IS NOT NULL'
);
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_users_exp_desc ON users(exp DESC)'
);
db.exec(
  'CREATE INDEX IF NOT EXISTS idx_users_vip_expires ON users(vip_expires_at)'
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
    icon TEXT NOT NULL DEFAULT '🎁',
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

// Forward-migrate existing Live Battle tables (battles, gift_catalog, battle_gifts)
{
  const battleCols = new Set(
    (db.prepare('PRAGMA table_info(battles)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!battleCols.has('p1_double_until')) db.exec('ALTER TABLE battles ADD COLUMN p1_double_until INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('p2_double_until')) db.exec('ALTER TABLE battles ADD COLUMN p2_double_until INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('p1_freeze_until')) db.exec('ALTER TABLE battles ADD COLUMN p1_freeze_until INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('p2_freeze_until')) db.exec('ALTER TABLE battles ADD COLUMN p2_freeze_until INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('p1_shields')) db.exec('ALTER TABLE battles ADD COLUMN p1_shields INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('p2_shields')) db.exec('ALTER TABLE battles ADD COLUMN p2_shields INTEGER NOT NULL DEFAULT 0');
  if (!battleCols.has('friends_notified_at')) db.exec('ALTER TABLE battles ADD COLUMN friends_notified_at TEXT');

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
    (db.prepare('PRAGMA table_info(gift_catalog)').all() as Array<{ name: string }>).map((c) => c.name)
  );
  if (!gcCols.has('icon')) db.exec("ALTER TABLE gift_catalog ADD COLUMN icon TEXT NOT NULL DEFAULT '🎁'");
  if (!gcCols.has('category')) db.exec("ALTER TABLE gift_catalog ADD COLUMN category TEXT NOT NULL DEFAULT 'oddiy'");
  if (!gcCols.has('base_points')) db.exec('ALTER TABLE gift_catalog ADD COLUMN base_points INTEGER NOT NULL DEFAULT 1');
  if (!gcCols.has('effect_type')) db.exec("ALTER TABLE gift_catalog ADD COLUMN effect_type TEXT NOT NULL DEFAULT 'points'");
  if (!gcCols.has('effect_duration_sec')) db.exec('ALTER TABLE gift_catalog ADD COLUMN effect_duration_sec INTEGER NOT NULL DEFAULT 0');

  const bgSchemaRow = db
    .prepare("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'battle_gifts'")
    .get() as { sql: string } | undefined;
  const bgCols = new Set(
    (db.prepare('PRAGMA table_info(battle_gifts)').all() as Array<{ name: string }>).map((c) => c.name)
  );

  const needsBattleGiftsRebuild =
    Boolean(bgSchemaRow?.sql && /points_awarded\s*>\s*0/i.test(bgSchemaRow.sql)) ||
    !bgCols.has('score_delta_p1') ||
    !bgCols.has('score_delta_p2') ||
    !bgCols.has('effect_summary');

  if (needsBattleGiftsRebuild) {
    const hasScoreDelta = bgCols.has('score_delta_p1') && bgCols.has('score_delta_p2');
    const hasEffectSummary = bgCols.has('effect_summary');
    db.exec('PRAGMA foreign_keys = OFF');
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
            ${hasScoreDelta ? 'bg.score_delta_p1' : 'CASE WHEN bg.receiver_id = b.player1_id THEN bg.points_awarded ELSE 0 END'},
            ${hasScoreDelta ? 'bg.score_delta_p2' : 'CASE WHEN bg.receiver_id = b.player2_id THEN bg.points_awarded ELSE 0 END'},
            ${hasEffectSummary ? 'bg.effect_summary' : 'NULL'},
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
      db.exec('PRAGMA foreign_keys = ON');
    }
  }
}

// Seed default Live Battle configuration and gift catalog idempotently
{
  const battleConfigDefaults: Array<[string, string]> = [
    ['battle_enabled', '1'],
    ['battle_duration_sec', '180'],
    ['battle_invite_expiry_sec', '300'],
    ['battle_viewer_limit', '500'],
    ['battle_gift_rate_per_min', '60'],
    ['battle_refund_on_cancel', '1'],
    ['battle_winner_bonus_pct', '5'],
    ['battle_disconnect_grace_sec', '45'],
  ];
  const insertConfigIfMissing = db.prepare(
    'INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)'
  );
  for (const [k, v] of battleConfigDefaults) {
    insertConfigIfMissing.run(k, v);
  }

  const giftSeedTime = new Date().toISOString();
  const defaultBattleGifts: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    icon: string;
    category: 'oddiy' | 'premium';
    image: string;
    animation: string;
    heartPrice: number;
    basePoints: number;
    effectType:
      | 'points'
      | 'double_points_30s'
      | 'shield_block'
      | 'freeze_half_10s'
      | 'bomb_minus_5pct'
      | 'mystery_box';
    effectDurationSec: number;
    tier: 'common' | 'rare' | 'epic' | 'legendary';
    sortOrder: number;
  }> = [
    // Oddiy bo'lim (8 ta)
    {
      id: 'gift-rose',
      slug: 'rose',
      name: 'Atirgul',
      description: '1 tanga · +1 ball qo‘llovchi atirgul.',
      icon: '🌹',
      category: 'oddiy',
      image: '/gifts/rose.svg',
      animation: '/gifts/rose.json',
      heartPrice: 1,
      basePoints: 1,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'common',
      sortOrder: 10,
    },
    {
      id: 'gift-donut',
      slug: 'donut',
      name: 'Ponchik',
      description: '5 tanga · +5 ball issiq ponchik.',
      icon: '🍩',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 5,
      basePoints: 5,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'common',
      sortOrder: 20,
    },
    {
      id: 'gift-coffee',
      slug: 'coffee',
      name: 'Qahva',
      description: '10 tanga · +10 ball tungi espresso.',
      icon: '☕',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 10,
      basePoints: 10,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'common',
      sortOrder: 30,
    },
    {
      id: 'gift-fire',
      slug: 'fire',
      name: 'Olov',
      description: '20 tanga · +22 ball shiddatli olov.',
      icon: '🔥',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 20,
      basePoints: 22,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'rare',
      sortOrder: 40,
    },
    {
      id: 'gift-dagger',
      slug: 'dagger',
      name: 'Xanjar',
      description: '50 tanga · +60 ball po‘lat xanjar zarbasi.',
      icon: '🗡',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 50,
      basePoints: 60,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'rare',
      sortOrder: 50,
    },
    {
      id: 'gift-sunglasses',
      slug: 'sunglasses',
      name: 'Don ko‘zoynagi',
      description: '99 tanga · +120 ball sovuqqon uslub.',
      icon: '🕶',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 99,
      basePoints: 120,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'rare',
      sortOrder: 60,
    },
    {
      id: 'gift-mafia-hat',
      slug: 'mafia_hat',
      name: 'Mafiya shlyapasi',
      description: '150 tanga · +185 ball klassik fedora obro‘si.',
      icon: '🎩',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 150,
      basePoints: 185,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'epic',
      sortOrder: 70,
    },
    {
      id: 'gift-briefcase',
      slug: 'briefcase',
      name: 'Pulli chemodan',
      description: '250 tanga · +320 ball naqd qo‘llab-quvvatlov.',
      icon: '💼',
      category: 'oddiy',
      image: '',
      animation: '',
      heartPrice: 250,
      basePoints: 320,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'epic',
      sortOrder: 80,
    },
    // Premium bo'lim (9 ta)
    {
      id: 'gift-sports-car',
      slug: 'sports_car',
      name: 'Sport mashina',
      description: '500 tanga · +650 ball katta sahna kirishi.',
      icon: '🏎',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 500,
      basePoints: 650,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'epic',
      sortOrder: 110,
    },
    {
      id: 'gift-helicopter',
      slug: 'helicopter',
      name: 'Vertolyot',
      description: '1000 tanga · +1350 ball tungi havo hujumi.',
      icon: '🚁',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 1000,
      basePoints: 1350,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'legendary',
      sortOrder: 120,
    },
    {
      id: 'gift-castle',
      slug: 'castle',
      name: 'Qasr',
      description: '2500 tanga · +3500 ball oila qo‘rg‘oni qudrati.',
      icon: '🏰',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 2500,
      basePoints: 3500,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'legendary',
      sortOrder: 130,
    },
    {
      id: 'gift-don-crown',
      slug: 'don_crown',
      name: 'Don toji',
      description: '5000 tanga · +7500 ball Qora Shahar hukmdori.',
      icon: '👑',
      category: 'premium',
      image: '/gifts/crown.svg',
      animation: '/gifts/crown.json',
      heartPrice: 5000,
      basePoints: 7500,
      effectType: 'points',
      effectDurationSec: 0,
      tier: 'legendary',
      sortOrder: 140,
    },
    {
      id: 'gift-lightning',
      slug: 'lightning',
      name: 'Chaqmoq',
      description: '30 soniya davomida tanlangan o‘yinchi ballari 2 barobar hisoblanadi.',
      icon: '⚡',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 300,
      basePoints: 0,
      effectType: 'double_points_30s',
      effectDurationSec: 30,
      tier: 'epic',
      sortOrder: 150,
    },
    {
      id: 'gift-shield',
      slug: 'shield',
      name: 'Qalqon',
      description: 'Raqibning navbatdagi hujumidan (Muz yoki Bomba) himoya qiladi.',
      icon: '🛡',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 200,
      basePoints: 0,
      effectType: 'shield_block',
      effectDurationSec: 0,
      tier: 'rare',
      sortOrder: 160,
    },
    {
      id: 'gift-ice',
      slug: 'ice',
      name: 'Muz',
      description: 'Raqibning sovg‘a ballari 10 soniya davomida yarim hisoblanadi.',
      icon: '🧊',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 250,
      basePoints: 0,
      effectType: 'freeze_half_10s',
      effectDurationSec: 10,
      tier: 'epic',
      sortOrder: 170,
    },
    {
      id: 'gift-bomb',
      slug: 'bomb',
      name: 'Bomba',
      description: 'Raqib to‘plagan umumiy balining 5 foizini olib tashlaydi.',
      icon: '💣',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 800,
      basePoints: 0,
      effectType: 'bomb_minus_5pct',
      effectDurationSec: 0,
      tier: 'legendary',
      sortOrder: 180,
    },
    {
      id: 'gift-mystery-box',
      slug: 'mystery_box',
      name: 'Sirli quti',
      description: 'Tasodifiy bonus ochiladi — barcha ehtimollar ochiq ko‘rsatilgan.',
      icon: '🎁',
      category: 'premium',
      image: '',
      animation: '',
      heartPrice: 400,
      basePoints: 0,
      effectType: 'mystery_box',
      effectDurationSec: 0,
      tier: 'epic',
      sortOrder: 190,
    },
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

  const migratedV2 = db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .get('migration_battle_gifts_v2') as { value: string } | undefined;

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

      db.prepare('INSERT OR REPLACE INTO app_config (key, value) VALUES (?, ?)').run(
        'migration_battle_gifts_v2',
        '1'
      );
    });
    migrateTx();
  }
}

export function generateUniqueReferralCode(): string {
  for (let i = 0; i < 20; i++) {
    const code = `QS${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
    const exists = db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(code);
    if (!exists) return code;
  }
  return `QS${crypto.randomUUID().replace(/-/g, '').slice(0, 10).toUpperCase()}`;
}

// Backfill referral codes for existing accounts cleanly without modifying balances or history
{
  const missingRef = db
    .prepare('SELECT id FROM users WHERE referral_code IS NULL OR referral_code = ?')
    .all('') as Array<{ id: string }>;
  const updateRef = db.prepare('UPDATE users SET referral_code = ? WHERE id = ?');
  for (const row of missingRef) {
    updateRef.run(generateUniqueReferralCode(), row.id);
  }

  // Seed default club shop items idempotently
  const nowIso = new Date().toISOString();
  const existingHimoya = db
    .prepare('SELECT id, price_hearts FROM shop_products WHERE slug = ?')
    .get('himoya') as { id: string; price_hearts: number } | undefined;
  if (!existingHimoya) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'himoya', 'Himoya', 'Mafia yoki Manyakning bitta tungi zarbasidan qutqaradi. Ovoz berishdan qutqarmaydi.', 'protection', 500, 1, ?, ?)`
    ).run('prod-himoya', nowIso, nowIso);
  } else if (existingHimoya.price_hearts === 100) {
    db.prepare(
      `UPDATE shop_products
       SET price_hearts = 500,
           description = 'Mafia yoki Manyakning bitta tungi zarbasidan qutqaradi. Ovoz berishdan qutqarmaydi.',
           updated_at = ?
       WHERE id = ?`
    ).run(nowIso, existingHimoya.id);
  }

  const existingHujjatlar = db
    .prepare('SELECT id FROM shop_products WHERE slug = ?')
    .get('hujjatlar') as { id: string } | undefined;
  if (!existingHujjatlar) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'hujjatlar', 'Hujjatlar', 'Siz mafiyasiz, Komissar sizni tekshirdi — «mafiya emas» deb ko‘radi. Tinch aholida sarflanmaydi.', 'documents', 500, 1, ?, ?)`
    ).run('prod-hujjatlar', nowIso, nowIso);
  }

  const existingFaolRol = db
    .prepare('SELECT id FROM shop_products WHERE slug = ?')
    .get('faol_rol') as { id: string } | undefined;
  if (!existingFaolRol) {
    db.prepare(
      `INSERT INTO shop_products (id, slug, name, description, item_type, price_hearts, is_active, created_at, updated_at)
       VALUES (?, 'faol_rol', 'Faol rol', 'O‘yinda tungi yurishli rol tushadi. Rollar yetmasa — narsa o‘zingizda qoladi.', 'active_role', 500, 1, ?, ?)`
    ).run('prod-faol-rol', nowIso, nowIso);
  }

  // Seed default Heart top-up packages idempotently
  const defaultPackages: Array<{
    id: string;
    slug: string;
    title: string;
    hearts: number;
    bonus: string | null;
    stars: number;
    uzs: number;
    sort: number;
  }> = [
    { id: 'pkg-300', slug: 'hearts_300', title: 'Boshlang‘ich to‘plam', hearts: 300, bonus: null, stars: 50, uzs: 15000, sort: 1 },
    { id: 'pkg-750', slug: 'hearts_750', title: 'Klub to‘plami', hearts: 750, bonus: '+15% bonus', stars: 115, uzs: 34000, sort: 2 },
    { id: 'pkg-1500', slug: 'hearts_1500', title: 'Don xazinasi', hearts: 1500, bonus: '+25% bonus', stars: 220, uzs: 65000, sort: 3 },
    { id: 'pkg-3500', slug: 'hearts_3500', title: 'Shahar banki', hearts: 3500, bonus: '+40% bonus', stars: 490, uzs: 140000, sort: 4 },
  ];
  const insertPkg = db.prepare(
    `INSERT OR IGNORE INTO shop_heart_packages
     (id, slug, title, hearts_amount, bonus_label, stars_price, uzs_price, is_active, sort_order, created_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, 1, ?, ?)`
  );
  for (const pkg of defaultPackages) {
    insertPkg.run(pkg.id, pkg.slug, pkg.title, pkg.hearts, pkg.bonus, pkg.stars, pkg.uzs, pkg.sort, nowIso);
  }

  // Seed default admin-editable referral reward amount if unset
  const existingRewardCfg = db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .get('referral_reward_hearts') as { value: string } | undefined;
  if (!existingRewardCfg) {
    db.prepare('INSERT INTO app_config (key, value) VALUES (?, ?)').run(
      'referral_reward_hearts',
      '25'
    );
  }
}

// --- HEART ECONOMY V2, EXP & LEVEL, VIP PREMIUM, COSMETICS, ROOM ESCROW ---
db.exec(`
  CREATE TABLE IF NOT EXISTS level_configs (
    id TEXT PRIMARY KEY,
    level INTEGER UNIQUE NOT NULL CHECK(level >= 1),
    min_exp INTEGER NOT NULL CHECK(min_exp >= 0),
    title TEXT NOT NULL,
    badge_icon TEXT NOT NULL DEFAULT '🛡️',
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
    gift_preview_value TEXT NOT NULL DEFAULT '👑',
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
  const seedNow = new Date().toISOString();
  // One-time Economy V2 default configuration migration
  const economyMigrated = db
    .prepare('SELECT value FROM app_config WHERE key = ?')
    .get('economy_v2_defaults_applied') as { value: string } | undefined;

  if (!economyMigrated) {
    const existingEntry = db
      .prepare('SELECT value FROM app_config WHERE key = ?')
      .get('entry_fee_hearts') as { value: string } | undefined;
    if (!existingEntry || existingEntry.value === '50') {
      db.prepare(
        'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
      ).run('entry_fee_hearts', '55');
    }
    const defaults: Array<[string, string]> = [
      ['winner_total_payout_hearts', '60'],
      ['loser_payout_hearts', '0'],
      ['win_exp_reward', '5'],
      ['draw_rule', 'full_refund'],
      ['draw_custom_hearts', '55'],
      ['refund_on_room_cancel', '1'],
      ['use_free_games_for_entry', '0'],
      ['economy_v2_defaults_applied', '1'],
    ];
    const insertCfg = db.prepare('INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)');
    for (const [k, v] of defaults) {
      insertCfg.run(k, v);
    }
  }

  // VIP feature flags
  const insertFlag = db.prepare('INSERT OR IGNORE INTO app_config (key, value) VALUES (?, ?)');
  for (const [flagKey, flagVal] of Object.entries(DEFAULT_VIP_FEATURE_FLAGS)) {
    insertFlag.run(`vip_flag_${flagKey}`, flagVal ? '1' : '0');
  }

  // Seed default level configs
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

  // Seed default VIP plans
  const insertVipPlan = db.prepare(
    `INSERT OR IGNORE INTO vip_plans
     (id, slug, name, description, duration_days, price_hearts, tier, badge_label, perks_json, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, 1, ?, ?, ?)`
  );
  const defaultVipPlans: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    days: number;
    price: number;
    tier: VipTierId;
    badge: string;
    perks: string[];
    sort: number;
  }> = [
    {
      id: 'vip-7',
      slug: 'vip_7_days',
      name: 'VIP 7 kun',
      description: 'Haftalik elit maqom: maxsus ramka, nik effekti va VIP profil foni.',
      days: 7,
      price: 250,
      tier: 'silver',
      badge: 'VIP SILVER',
      perks: ['VIP belgi', 'Maxsus avatar ramkasi', 'Yaltiroq nik effekti', 'VIP profil foni'],
      sort: 10,
    },
    {
      id: 'vip-30',
      slug: 'vip_30_days',
      name: 'VIP 30 kun',
      description: 'Oylik Premium paket: animatsiyali ramkalar, fon va VIP sovg‘alar.',
      days: 30,
      price: 800,
      tier: 'gold',
      badge: 'VIP GOLD',
      perks: ['Barcha VIP ramkalar va animatsiyalar', 'Oltin nik shimeri', 'VIP sovg‘alar yuborish', 'Noyob VIP unvonlar'],
      sort: 20,
    },
    {
      id: 'vip-90',
      slug: 'vip_90_days',
      name: 'VIP 90 kun',
      description: 'Uch oylik Emerald klub maqomi — maksimal hashamat va tejamkorlik.',
      days: 90,
      price: 2100,
      tier: 'emerald',
      badge: 'VIP EMERALD',
      perks: ['To‘liq VIP bezaklar to‘plami', 'Animatsiyali profil aurasi', 'VIP sovg‘alar katalogi', 'Cheksiz uslub almashtirish'],
      sort: 30,
    },
    {
      id: 'vip-365',
      slug: 'vip_365_days',
      name: 'VIP 365 kun',
      description: 'Yillik Obsidian imperator maqomi — Qora Shahar elitasining oliy belgisi.',
      days: 365,
      price: 7000,
      tier: 'obsidian',
      badge: 'VIP OBSIDIAN',
      perks: ['Yillik Obsidian maqom', 'Barcha VIP animatsiya va ramkalar', 'Oliy VIP unvonlar va bezaklar', 'VIP sovg‘alar imkoniyati'],
      sort: 40,
    },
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

  // Seed default cosmetics catalog
  const insertCosmetic = db.prepare(
    `INSERT OR IGNORE INTO profile_cosmetics
     (id, slug, name, description, category, access_type, required_level, price_hearts, css_class, preview_value, asset_url, is_animated, is_active, sort_order, created_at, updated_at)
     VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, ?, 1, ?, ?, ?)`
  );
  const starterCosmetics: Array<{
    id: string;
    slug: string;
    name: string;
    description: string;
    category: CosmeticCategory;
    accessType: 'free' | 'level' | 'vip' | 'hearts';
    reqLvl: number;
    price: number;
    cssClass: string;
    preview: string;
    animated: number;
    sort: number;
  }> = [
    // Frames
    { id: 'cos-frame-default', slug: 'frame_default', name: 'Klassik hoshiya', description: 'Standart toza oltin-kumush ramka.', category: 'frame', accessType: 'free', reqLvl: 1, price: 0, cssClass: 'frame-default', preview: '#94A3B8', animated: 0, sort: 10 },
    { id: 'cos-frame-neon-ice', slug: 'frame_neon_ice', name: 'Neon Muz Ramka', description: '2-darajada ochiladigan moviy neon hoshiya.', category: 'frame', accessType: 'level', reqLvl: 2, price: 0, cssClass: 'frame-neon-ice', preview: '#38BDF8', animated: 1, sort: 20 },
    { id: 'cos-frame-royal-plasma', slug: 'frame_royal_plasma', name: 'Qirollik Plazma', description: '20-daraja afsonalari uchun binafsha-oltin ramka.', category: 'frame', accessType: 'level', reqLvl: 20, price: 0, cssClass: 'frame-royal-plasma', preview: '#A855F7', animated: 1, sort: 30 },
    { id: 'cos-frame-vip-gold', slug: 'frame_vip_gold_pulse', name: 'VIP Oltin Puls', description: 'VIP a’zolar uchun jonli oltin nurli ramka.', category: 'frame', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'frame-vip-gold-pulse', preview: '#E2C58D', animated: 1, sort: 40 },
    { id: 'cos-frame-vip-cyber', slug: 'frame_vip_cyber_aura', name: 'VIP Kiber Aura', description: 'Moviy va binafsha aylanma VIP ramka.', category: 'frame', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'frame-vip-cyber-aura', preview: '#38BDF8', animated: 1, sort: 50 },
    { id: 'cos-frame-crown-orbit', slug: 'frame_vip_crown_orbit', name: 'Toj Orbitasi', description: '🚬 evaziga ochiladigan hashamatli ramka.', category: 'frame', accessType: 'hearts', reqLvl: 1, price: 350, cssClass: 'frame-vip-crown-orbit', preview: '#F59E0B', animated: 1, sort: 60 },
    // Backgrounds
    { id: 'cos-bg-obsidian', slug: 'bg_obsidian', name: 'Qora Shahar Tuni', description: 'Standart chuqur obsidian profil foni.', category: 'background', accessType: 'free', reqLvl: 1, price: 0, cssClass: 'bg-profile-obsidian', preview: '#0B100E', animated: 0, sort: 10 },
    { id: 'cos-bg-cyber-noir', slug: 'bg_cyber_noir', name: 'Kiber Nuor', description: '5-darajada ochiladigan neon ko‘k to‘r fon.', category: 'background', accessType: 'level', reqLvl: 5, price: 0, cssClass: 'bg-profile-cyber-noir', preview: '#1D4ED8', animated: 1, sort: 20 },
    { id: 'cos-bg-emerald', slug: 'bg_emerald_velvet', name: 'Zumrad Baxmal', description: 'Klub kolleksiyasidagi zumrad gradient fon.', category: 'background', accessType: 'hearts', reqLvl: 1, price: 300, cssClass: 'bg-profile-emerald-velvet', preview: '#10B981', animated: 0, sort: 30 },
    { id: 'cos-bg-vip-nebula', slug: 'bg_vip_nebula', name: 'VIP Tumanlik', description: 'Ko‘k-binafsha koinot aurasi (VIP).', category: 'background', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'bg-profile-vip-nebula', preview: '#7C3AED', animated: 1, sort: 40 },
    { id: 'cos-bg-vip-royal', slug: 'bg_vip_royal_gold', name: 'VIP Qirollik Oltini', description: 'Oltin zarrachali hashamatli VIP profil foni.', category: 'background', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'bg-profile-vip-royal-gold', preview: '#E2C58D', animated: 1, sort: 50 },
    // Nick effects
    { id: 'cos-nick-standard', slug: 'nick_standard', name: 'Standart Nik', description: 'Oddiy o‘qishli oq-krem yozuv.', category: 'nick_effect', accessType: 'free', reqLvl: 1, price: 0, cssClass: 'nick-standard', preview: '#E9E0CE', animated: 0, sort: 10 },
    { id: 'cos-nick-cyan-glow', slug: 'nick_cyan_glow', name: 'Moviy Nur', description: '3-darajada ochiladigan neon ko‘k yorug‘lik.', category: 'nick_effect', accessType: 'level', reqLvl: 3, price: 0, cssClass: 'nick-cyan-glow', preview: '#38BDF8', animated: 0, sort: 20 },
    { id: 'cos-nick-violet-flare', slug: 'nick_violet_flare', name: 'Binafsha Shu’la', description: '🚬 bilan ochiladigan qirollik binafsha rang.', category: 'nick_effect', accessType: 'hearts', reqLvl: 1, price: 200, cssClass: 'nick-violet-flare', preview: '#C084FC', animated: 0, sort: 30 },
    { id: 'cos-nick-vip-gold', slug: 'nick_vip_gold_shimmer', name: 'VIP Oltin Shimer', description: 'Harakatlanuvchi oltin nurli nik effekti.', category: 'nick_effect', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'nick-vip-gold-shimmer', preview: '#FDE68A', animated: 1, sort: 40 },
    { id: 'cos-nick-vip-neon', slug: 'nick_vip_neon_wave', name: 'VIP Neon To‘lqin', description: 'Ko‘k-binafsha to‘lqinli VIP nik effekti.', category: 'nick_effect', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'nick-vip-neon-wave', preview: '#60A5FA', animated: 1, sort: 50 },
    // Titles
    { id: 'cos-title-citizen', slug: 'title_citizen', name: 'Shahar Fuqarosi', description: 'Boshlang‘ich rasmiy unvon.', category: 'title', accessType: 'free', reqLvl: 1, price: 0, cssClass: 'title-citizen', preview: 'Shahar Fuqarosi', animated: 0, sort: 10 },
    { id: 'cos-title-master', slug: 'title_master', name: 'Taktika Ustasi', description: '10-daraja o‘yinchilari uchun faxriy unvon.', category: 'title', accessType: 'level', reqLvl: 10, price: 0, cssClass: 'title-master', preview: 'Taktika Ustasi', animated: 0, sort: 20 },
    { id: 'cos-title-mafia-king', slug: 'title_mafia_king', name: 'Mafia Qiroli', description: '50-daraja oliy unvoni.', category: 'title', accessType: 'level', reqLvl: 50, price: 0, cssClass: 'title-mafia-king', preview: 'Mafia Qiroli', animated: 0, sort: 30 },
    { id: 'cos-title-vip-patron', slug: 'title_vip_patron', name: 'VIP Homiy', description: 'VIP a’zolar uchun maxsus unvon.', category: 'title', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'title-vip-patron', preview: 'VIP Homiy', animated: 0, sort: 40 },
    { id: 'cos-title-vip-shadow', slug: 'title_vip_shadow_lord', name: 'Soya Hukmdori', description: 'VIP elita unvoni.', category: 'title', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'title-vip-shadow-lord', preview: 'Soya Hukmdori', animated: 0, sort: 50 },
    // Animations
    { id: 'cos-anim-none', slug: 'anim_none', name: 'Animatsiyasiz', description: 'Tinch klassik ko‘rinish.', category: 'animation', accessType: 'free', reqLvl: 1, price: 0, cssClass: 'anim-none', preview: '—', animated: 0, sort: 10 },
    { id: 'cos-anim-soft', slug: 'anim_soft_aura', name: 'Yumshoq Aura', description: '5-darajada ochiladigan sokin nafas oluvchi nur.', category: 'animation', accessType: 'level', reqLvl: 5, price: 0, cssClass: 'anim-soft-aura', preview: '✨', animated: 1, sort: 20 },
    { id: 'cos-anim-vip-aurora', slug: 'anim_vip_aurora', name: 'VIP Aurora', description: 'Profil chetlarida ko‘k-binafsha shimoliy yog‘du.', category: 'animation', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'anim-vip-aurora', preview: '🌌', animated: 1, sort: 30 },
    { id: 'cos-anim-vip-particles', slug: 'anim_vip_particles', name: 'VIP Oltin Uchqun', description: 'Profil bo‘ylab suzuvchi oltin uchqunlar.', category: 'animation', accessType: 'vip', reqLvl: 1, price: 0, cssClass: 'anim-vip-particles', preview: '⚡', animated: 1, sort: 40 },
    // VIP Gifts
    { id: 'cos-gift-vip-crown', slug: 'gift_vip_crown_card', name: 'VIP Oltin Toj', description: 'Do‘st profiliga yuboriladigan VIP toj sovg‘asi.', category: 'gift', accessType: 'vip', reqLvl: 1, price: 120, cssClass: 'gift-vip', preview: '👑', animated: 1, sort: 10 },
    { id: 'cos-gift-vip-rose', slug: 'gift_vip_diamond_rose', name: 'Billur Atirgul', description: 'VIP a’zolar uchun nafis billur atirgul sovg‘asi.', category: 'gift', accessType: 'vip', reqLvl: 1, price: 250, cssClass: 'gift-vip', preview: '💠', animated: 1, sort: 20 },
    { id: 'cos-gift-vip-trophy', slug: 'gift_vip_royal_trophy', name: 'Imperator Kubogi', description: 'Eng oliy VIP sovg‘a va profil faxri.', category: 'gift', accessType: 'vip', reqLvl: 1, price: 500, cssClass: 'gift-vip', preview: '🏆', animated: 1, sort: 30 },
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

export interface DbUserRow {
  id: string;
  display_name: string;
  username: string;
  email: string | null;
  password_hash: string | null;
  telegram_id: string | null;
  first_name: string | null;
  last_name: string | null;
  telegram_username: string | null;
  telegram_photo_url: string | null;
  language_code: string | null;
  avatar_id: AvatarId;
  avatar_url: string | null;
  role: 'user' | 'admin';
  hearts: number;
  free_games_left: number;
  rating: number;
  games_played: number;
  wins: number;
  losses: number;
  is_banned: number;
  ban_reason: string | null;
  banned_until: number | null;
  muted_until: number | null;
  mute_reason: string | null;
  created_at: string;
  updated_at: string | null;
  last_login_at: string | null;
  referral_code?: string | null;
  referred_by_user_id?: string | null;
  equipped_table_theme?: string | null;
  exp?: number;
  level?: number;
  win_streak?: number;
  best_win_streak?: number;
  vip_plan_id?: string | null;
  vip_tier?: string | null;
  vip_expires_at?: string | null;
  equipped_frame_id?: string | null;
  equipped_bg_id?: string | null;
  equipped_nick_effect_id?: string | null;
  equipped_title_id?: string | null;
  equipped_anim_id?: string | null;
}

export function getLevelConfigsFromDb(): LevelConfigItem[] {
  const rows = db
    .prepare(
      `SELECT id, level, min_exp as minExp, title, badge_icon as badgeIcon,
              reward_cosmetic_id as rewardCosmeticId, sort_order as sortOrder
       FROM level_configs
       ORDER BY min_exp ASC, level ASC`
    )
    .all() as LevelConfigItem[];
  return rows.length > 0 ? rows : DEFAULT_LEVEL_CONFIGS;
}

export function getVipFeatureFlagsFromDb(): VipFeatureFlags {
  const keys = Object.keys(DEFAULT_VIP_FEATURE_FLAGS) as Array<keyof VipFeatureFlags>;
  const flags: VipFeatureFlags = { ...DEFAULT_VIP_FEATURE_FLAGS };
  const stmt = db.prepare('SELECT value FROM app_config WHERE key = ?');
  for (const key of keys) {
    const row = stmt.get(`vip_flag_${key}`) as { value: string } | undefined;
    if (row) {
      flags[key] = row.value !== '0' && row.value !== 'false';
    }
  }
  return flags;
}

export function expireUserVipIfNeededSync(row: DbUserRow): boolean {
  if (!row.vip_expires_at) return false;
  if (isVipActive(row.vip_expires_at)) return true;

  // VIP expired: revert active VIP flags & unequip VIP-only cosmetics while keeping EXP, Level, Stats & regular unlocks intact
  const isVipCosmetic = (cosmeticId: string | null | undefined): boolean => {
    if (!cosmeticId) return false;
    const c = db
      .prepare('SELECT access_type FROM profile_cosmetics WHERE id = ?')
      .get(cosmeticId) as { access_type: string } | undefined;
    return c?.access_type === 'vip';
  };

  const nextFrame = isVipCosmetic(row.equipped_frame_id) ? null : row.equipped_frame_id ?? null;
  const nextBg = isVipCosmetic(row.equipped_bg_id) ? null : row.equipped_bg_id ?? null;
  const nextNick = isVipCosmetic(row.equipped_nick_effect_id)
    ? null
    : row.equipped_nick_effect_id ?? null;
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

export function resolveCosmeticSummaryForUser(
  row: DbUserRow,
  vipActive: boolean,
  flags: VipFeatureFlags
): PlayerCosmeticSummary {
  const fetchActive = (id: string | null | undefined) => {
    if (!id) return null;
    return db
      .prepare(
        `SELECT id, name, category, access_type, css_class, preview_value, asset_url, is_animated
         FROM profile_cosmetics
         WHERE id = ? AND is_active = 1`
      )
      .get(id) as
      | {
          id: string;
          name: string;
          category: CosmeticCategory;
          access_type: string;
          css_class: string;
          preview_value: string;
          asset_url: string | null;
          is_animated: number;
        }
      | undefined ?? null;
  };

  const canUse = (item: ReturnType<typeof fetchActive>): boolean => {
    if (!item) return false;
    if (item.access_type === 'vip' && !vipActive) return false;
    if (item.access_type === 'vip') {
      if (item.category === 'frame') {
        if (!flags.avatarFrames) return false;
        if (item.is_animated && !flags.animatedFrames) return false;
      }
      if (item.category === 'background' && !flags.profileBackgrounds) return false;
      if (item.category === 'nick_effect') {
        if (!flags.nickColors) return false;
        if (item.is_animated && !flags.animatedNickEffects) return false;
      }
      if (item.category === 'title' && !flags.vipTitles) return false;
      if (item.category === 'animation' && !flags.profileAnimations) return false;
    }
    return true;
  };

  const frame = fetchActive(row.equipped_frame_id);
  const bg = fetchActive(row.equipped_bg_id);
  const nick = fetchActive(row.equipped_nick_effect_id);
  const title = fetchActive(row.equipped_title_id);
  const anim = fetchActive(row.equipped_anim_id);

  return {
    frameClass: canUse(frame) ? frame!.css_class || null : null,
    frameAssetUrl: canUse(frame) ? frame!.asset_url || null : null,
    frameName: canUse(frame) ? frame!.name : null,
    bgClass: canUse(bg) ? bg!.css_class || null : null,
    bgAssetUrl: canUse(bg) ? bg!.asset_url || null : null,
    bgName: canUse(bg) ? bg!.name : null,
    nickClass: canUse(nick) ? nick!.css_class || null : null,
    nickName: canUse(nick) ? nick!.name : null,
    customTitle: canUse(title) ? (title!.preview_value || title!.name) : null,
    animClass: canUse(anim) ? anim!.css_class || null : null,
    animName: canUse(anim) ? anim!.name : null,
  };
}

export function getUserItemCount(userId: string, itemType: ShopItemType): number {
  const row = db
    .prepare(
      `SELECT COALESCE(SUM(ui.quantity), 0) as qty
       FROM user_inventory ui
       JOIN shop_products sp ON sp.id = ui.product_id
       WHERE ui.user_id = ? AND sp.item_type = ?`
    )
    .get(userId, itemType) as { qty: number } | undefined;
  return row?.qty ?? 0;
}

export function getUserProtectionCount(userId: string): number {
  return getUserItemCount(userId, 'protection');
}

export function ensureUserReferralCode(userId: string): string {
  const existing = db
    .prepare('SELECT referral_code FROM users WHERE id = ?')
    .get(userId) as { referral_code: string | null } | undefined;
  if (existing?.referral_code) return existing.referral_code;
  const code = generateUniqueReferralCode();
  db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(code, userId);
  return code;
}

export function mapUserRow(row: DbUserRow): UserProfile {
  const vipActive = expireUserVipIfNeededSync(row);
  const levels = getLevelConfigsFromDb();
  const flags = getVipFeatureFlagsFromDb();
  const expSummary = resolveLevelFromExp(row.exp ?? 0, levels);
  const vipPlanRow =
    vipActive && row.vip_plan_id
      ? (db.prepare('SELECT name FROM vip_plans WHERE id = ?').get(row.vip_plan_id) as
          | { name: string }
          | undefined)
      : undefined;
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
    referralCode: row.referral_code ?? undefined,
    protectionCount: getUserItemCount(row.id, 'protection'),
    documentsCount: getUserItemCount(row.id, 'documents'),
    activeRoleCount: getUserItemCount(row.id, 'active_role'),
    equippedTableTheme: (row.equipped_table_theme || 'classic-emerald') as UserProfile['equippedTableTheme'],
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
    vipTier: vipActive ? ((row.vip_tier as VipTierId | null) || 'gold') : null,
    vipPlanId: vipActive ? row.vip_plan_id ?? null : null,
    vipPlanName: vipActive ? vipPlanRow?.name ?? (row.vip_tier ? `VIP ${row.vip_tier}` : 'VIP Premium') : null,
    vipExpiresAt: vipActive ? row.vip_expires_at ?? null : null,
    vipFeatureFlags: flags,
    equippedFrameId: row.equipped_frame_id ?? null,
    equippedBgId: row.equipped_bg_id ?? null,
    equippedNickEffectId: row.equipped_nick_effect_id ?? null,
    equippedTitleId: row.equipped_title_id ?? null,
    equippedAnimId: row.equipped_anim_id ?? null,
    cosmetics,
  };
}

export function getUserById(id: string): DbUserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE id = ?').get(id) as DbUserRow | undefined;
}

export function getUserByUsername(username: string): DbUserRow | undefined {
  return db.prepare('SELECT * FROM users WHERE username = ?').get(username) as DbUserRow | undefined;
}

export function getUserByEmail(email: string): DbUserRow | undefined {
  return db
    .prepare('SELECT * FROM users WHERE email = ? COLLATE NOCASE')
    .get(email.trim()) as DbUserRow | undefined;
}

export function getUserByTelegramId(telegramId: string): DbUserRow | undefined {
  const clean = typeof telegramId === 'string' ? telegramId.trim() : String(telegramId ?? '').trim();
  if (!clean) return undefined;
  return db.prepare('SELECT * FROM users WHERE telegram_id = ?').get(clean) as DbUserRow | undefined;
}

export function countUsers(): number {
  const row = db.prepare('SELECT COUNT(*) as count FROM users').get() as { count: number };
  return row.count;
}

export function updateUserProfileInfo(
  userId: string,
  updates: {
    displayName?: string;
    username?: string;
    email?: string | null;
    avatarId?: AvatarId;
    avatarUrl?: string | null;
  }
): UserProfile | null {
  const current = getUserById(userId);
  if (!current) return null;

  const nextUsername = updates.username !== undefined ? updates.username : current.username;
  const displayMirroredUsername =
    !current.display_name?.trim() || current.display_name.trim() === current.username;
  const nextDisplayName =
    updates.displayName !== undefined
      ? updates.displayName.trim()
      : updates.username !== undefined && displayMirroredUsername
        ? nextUsername
        : current.display_name;
  const nextEmail = updates.email !== undefined ? updates.email : current.email;
  const nextAvatarId = updates.avatarId !== undefined ? updates.avatarId : current.avatar_id;
  const nextAvatarUrl = updates.avatarUrl !== undefined ? updates.avatarUrl : current.avatar_url;

  const updatedAt = new Date().toISOString();
  db.prepare(
    'UPDATE users SET username = ?, display_name = ?, email = ?, avatar_id = ?, avatar_url = ?, updated_at = ? WHERE id = ?'
  ).run(nextUsername, nextDisplayName, nextEmail, nextAvatarId, nextAvatarUrl, updatedAt, userId);

  const updated = getUserById(userId);
  return updated ? mapUserRow(updated) : null;
}

export function changeUserUsernameAtomic(
  userId: string,
  rawUsername: unknown
): { ok: true; user: UserProfile; changed: boolean } | { ok: false; error: string } {
  const check = validateCustomUsername(rawUsername);
  if (!check.ok) {
    return { ok: false, error: check.error };
  }
  const desired = check.username;

  const tx = db.transaction(() => {
    const current = getUserById(userId);
    if (!current) {
      return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    }
    if (current.username === desired) {
      return { ok: true as const, user: mapUserRow(current), changed: false };
    }
    const existing = getUserByUsername(desired);
    if (existing && existing.id !== userId) {
      return {
        ok: false as const,
        error: 'Bu username allaqachon band. Boshqa username tanlang.',
      };
    }

    const displayMirroredUsername =
      !current.display_name?.trim() || current.display_name.trim() === current.username;
    const nextDisplayName = displayMirroredUsername ? desired : current.display_name;
    const now = new Date().toISOString();

    db.prepare(
      'UPDATE users SET username = ?, display_name = ?, updated_at = ? WHERE id = ?'
    ).run(desired, nextDisplayName, now, userId);

    const updated = getUserById(userId)!;
    return { ok: true as const, user: mapUserRow(updated), changed: true };
  });

  try {
    return tx.immediate();
  } catch (err) {
    const msg = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint/i.test(msg)) {
      return {
        ok: false,
        error: 'Bu username allaqachon band. Boshqa username tanlang.',
      };
    }
    throw err;
  }
}

export function isUserCurrentlyBanned(row: DbUserRow): boolean {
  if (!row.is_banned) return false;
  if (row.banned_until && row.banned_until <= Date.now()) {
    db.prepare(
      'UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE id = ?'
    ).run(new Date().toISOString(), row.id);
    row.is_banned = 0;
    row.ban_reason = null;
    row.banned_until = null;
    return false;
  }
  return true;
}

export function clearExpiredBans(): void {
  db.prepare(
    'UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE is_banned = 1 AND banned_until IS NOT NULL AND banned_until <= ?'
  ).run(new Date().toISOString(), Date.now());
}

export function setUserBanned(
  userId: string,
  params: { isBanned: boolean; reason?: string | null; durationMinutes?: number | null }
): AdminUserItem | null {
  const target = getUserById(userId);
  if (!target) return null;
  const nowIso = new Date().toISOString();

  if (!params.isBanned) {
    db.prepare(
      'UPDATE users SET is_banned = 0, ban_reason = NULL, banned_until = NULL, updated_at = ? WHERE id = ?'
    ).run(nowIso, userId);
  } else {
    const cleanReason =
      typeof params.reason === 'string' && params.reason.trim()
        ? params.reason.trim().slice(0, 200)
        : 'Qoidabuzarlik';
    const duration =
      typeof params.durationMinutes === 'number' &&
      Number.isFinite(params.durationMinutes) &&
      params.durationMinutes > 0
        ? Math.min(Math.trunc(params.durationMinutes), 525600) // up to 1 year
        : null;
    const bannedUntil = duration ? Date.now() + duration * 60_000 : null;
    db.prepare(
      'UPDATE users SET is_banned = 1, ban_reason = ?, banned_until = ?, updated_at = ? WHERE id = ?'
    ).run(cleanReason, bannedUntil, nowIso, userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }

  const updated = getUserById(userId);
  return updated ? mapAdminUserRow(updated) : null;
}

export function setUserMuted(
  userId: string,
  mutedUntil: number | null,
  reason: string | null = null
): UserProfile | null {
  const cleanReason =
    mutedUntil && typeof reason === 'string' && reason.trim() ? reason.trim().slice(0, 200) : null;
  db.prepare('UPDATE users SET muted_until = ?, mute_reason = ?, updated_at = ? WHERE id = ?').run(
    mutedUntil,
    cleanReason,
    new Date().toISOString(),
    userId
  );
  const updated = getUserById(userId);
  return updated ? mapUserRow(updated) : null;
}

export function mapAdminUserRow(row: DbUserRow, includeTelegramPii = false): AdminUserItem {
  const isBanned = isUserCurrentlyBanned(row);
  const vipActive = expireUserVipIfNeededSync(row);
  const levels = getLevelConfigsFromDb();
  const expSummary = resolveLevelFromExp(row.exp ?? 0, levels);
  const vipPlanRow =
    vipActive && row.vip_plan_id
      ? (db.prepare('SELECT name FROM vip_plans WHERE id = ?').get(row.vip_plan_id) as
          | { name: string }
          | undefined)
      : undefined;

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
    muteReason:
      row.muted_until && row.muted_until > Date.now() ? row.mute_reason ?? null : null,
    createdAt: row.created_at,
    lastLoginAt: row.last_login_at ?? null,
    exp: expSummary.exp,
    level: expSummary.level,
    levelTitle: expSummary.title,
    winStreak: row.win_streak ?? 0,
    isVip: vipActive,
    vipTier: vipActive ? ((row.vip_tier as VipTierId | null) || 'gold') : null,
    vipPlanName: vipActive ? vipPlanRow?.name ?? (row.vip_tier ? `VIP ${row.vip_tier}` : 'VIP') : null,
    vipExpiresAt: vipActive ? row.vip_expires_at ?? null : null,
  };
}

export function getUserTransactions(userId: string, limit = 40): HeartTransaction[] {
  return db
    .prepare(
      'SELECT id, amount, reason, match_id as matchId, created_at as createdAt FROM heart_transactions WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(userId, limit) as HeartTransaction[];
}

export function getUserMatchHistory(userId: string, limit = 30): MatchHistoryItem[] {
  const rows = db
    .prepare(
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
    )
    .all(userId, limit) as Array<Omit<MatchHistoryItem, 'isWinner' | 'survived'> & { isWinner: number; survived: number }>;

  return rows.map((r) => ({
    ...r,
    isWinner: Boolean(r.isWinner),
    survived: Boolean(r.survived),
  }));
}

export function chargeMatchEntryFees(
  matchId: string,
  humanUserIds: string[],
  entryFee = 50
): { ok: true; chargedFees: Record<string, number> } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const chargedFees: Record<string, number> = {};
    const now = new Date().toISOString();

    for (const userId of humanUserIds) {
      const user = getUserById(userId);
      if (!user) {
        throw new Error('Foydalanuvchi topilmadi.');
      }
      if (user.is_banned) {
        throw new Error(`${user.username} hisobi bloklangan.`);
      }

      if (user.free_games_left > 0) {
        db.prepare('UPDATE users SET free_games_left = free_games_left - 1, updated_at = ? WHERE id = ?').run(
          now,
          userId
        );
        chargedFees[userId] = 0;
        db.prepare(
          'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(crypto.randomUUID(), userId, matchId, 0, 'Bepul o‘yin ishlatildi', now);
      } else {
        if (user.hearts < entryFee) {
          throw new Error(
            `${user.username} hisobida yetarli balans yo‘q (${entryFee} 🚬 kerak, hozir: ${user.hearts} 🚬).`
          );
        }
        db.prepare('UPDATE users SET hearts = hearts - ?, updated_at = ? WHERE id = ?').run(
          entryFee,
          now,
          userId
        );
        chargedFees[userId] = entryFee;
        db.prepare(
          'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(crypto.randomUUID(), userId, matchId, -entryFee, 'O‘yinga kirish to‘lovi', now);
      }
    }

    return chargedFees;
  });

  try {
    const chargedFees = tx();
    return { ok: true, chargedFees };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'To‘lovni yechishda xatolik yuz berdi.',
    };
  }
}

export function createNotification(
  userId: string,
  type: AppNotification['type'],
  title: string,
  body: string
): AppNotification {
  const notif: AppNotification = {
    id: crypto.randomUUID(),
    type,
    title,
    body,
    isRead: false,
    createdAt: new Date().toISOString(),
  };
  db.prepare(
    'INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
  ).run(notif.id, userId, type, title, body, notif.createdAt);
  return notif;
}

export function getUserNotifications(userId: string, limit = 30): AppNotification[] {
  const rows = db
    .prepare(
      'SELECT id, type, title, body, is_read as isRead, created_at as createdAt FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT ?'
    )
    .all(userId, limit) as Array<Omit<AppNotification, 'isRead'> & { isRead: number }>;
  return rows.map((r) => ({ ...r, isRead: Boolean(r.isRead) }));
}

export function markNotificationRead(userId: string, notificationId: string): void {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE id = ? AND user_id = ?').run(
    notificationId,
    userId
  );
}

export function markAllNotificationsRead(userId: string): void {
  db.prepare('UPDATE notifications SET is_read = 1 WHERE user_id = ?').run(userId);
}

export function recordCompletedMatch(params: {
  matchId: string;
  roomName: string;
  winnerTeam: WinnerTeam;
  playerCount: number;
  startedAt: string;
  endedAt: string;
  outcomes: Array<{
    userId: string;
    isBot: boolean;
    role: RoleId;
    isWinner: boolean;
    survived: boolean;
    forfeited?: boolean;
    entryFeePaid: number;
    heartsDelta: number;
    ratingDelta: number;
    expDelta?: number;
  }>;
}): { levelUps: LevelUpPayload[] } {
  const tx = db.transaction(() => {
    const levelUps: LevelUpPayload[] = [];
    const existingMatch = db
      .prepare('SELECT id FROM matches WHERE id = ?')
      .get(params.matchId) as { id: string } | undefined;
    if (existingMatch) {
      return { levelUps };
    }

    db.prepare(
      'INSERT INTO matches (id, room_name, winner_team, player_count, started_at, ended_at) VALUES (?, ?, ?, ?, ?, ?)'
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
      const expGain =
        outcome.isWinner && !outcome.forfeited && params.winnerTeam !== 'draw'
          ? Math.max(0, Math.trunc(outcome.expDelta ?? 0))
          : 0;
      const nextExp = oldExp + expGain;
      const newProgress = resolveLevelFromExp(nextExp, levels);

      const nextRating = Math.max(100, user.rating + outcome.ratingDelta);
      const nextWins = user.wins + (outcome.isWinner ? 1 : 0);
      const nextLosses =
        user.losses + (!outcome.isWinner && params.winnerTeam !== 'draw' ? 1 : 0);
      const nextStreak =
        params.winnerTeam === 'draw'
          ? user.win_streak ?? 0
          : outcome.isWinner && !outcome.forfeited
            ? (user.win_streak ?? 0) + 1
            : 0;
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
          'INSERT OR IGNORE INTO exp_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          crypto.randomUUID(),
          outcome.userId,
          params.matchId,
          expGain,
          `Mafia g‘alabasi (+${expGain} EXP)`,
          params.endedAt
        );
      }

      const unlockedCosmetics: LevelUpPayload['unlockedCosmetics'] = [];
      if (newProgress.level > oldProgress.level) {
        // Auto-unlock any level cosmetics up to new level
        const eligibleCosmetics = db
          .prepare(
            `SELECT id, name, category FROM profile_cosmetics
             WHERE is_active = 1 AND access_type = 'level' AND required_level <= ?`
          )
          .all(newProgress.level) as Array<{
          id: string;
          name: string;
          category: CosmeticCategory;
        }>;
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
          unlockedCosmetics,
        });
      }

      if (outcome.heartsDelta > 0) {
        const reason =
          params.winnerTeam === 'draw'
            ? 'Durang qaytimi'
            : outcome.isWinner
              ? 'Mafia g‘alabasi mukofoti'
              : 'O‘yin qaytimi';
        db.prepare(
          'INSERT OR IGNORE INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, ?, ?, ?, ?)'
        ).run(
          crypto.randomUUID(),
          outcome.userId,
          params.matchId,
          outcome.heartsDelta,
          reason,
          params.endedAt
        );
      }

      const notifTitle = outcome.forfeited
        ? `${params.roomName}: O‘yindan chiqish`
        : outcome.isWinner
          ? `${params.roomName}: G‘alaba!`
          : params.winnerTeam === 'draw'
            ? `${params.roomName}: Durang`
            : `${params.roomName}: O‘yin yakunlandi`;
      const notifBody = outcome.forfeited
        ? 'O‘yinni tark etganingiz uchun kirish to‘lovi qaytarilmadi.'
        : outcome.isWinner
          ? `${outcome.heartsDelta > 0 ? `+${outcome.heartsDelta} 🚬` : '0 🚬'}${expGain > 0 ? ` · +${expGain} EXP` : ''} mukofot olindi.`
          : params.winnerTeam === 'draw'
            ? `Durang · ${outcome.heartsDelta > 0 ? `+${outcome.heartsDelta} 🚬` : '0 🚬'} qaytarildi.`
            : 'Keyingi partiyada omad!';
      db.prepare(
        'INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
      ).run(crypto.randomUUID(), outcome.userId, outcome.isWinner ? 'reward' : 'match', notifTitle, notifBody, params.endedAt);
    }

    return { levelUps };
  });

  return tx();
}

export function adjustUserHeartsAdmin(
  userId: string,
  amount: number,
  reason: string
): UserProfile | null {
  const tx = db.transaction(() => {
    const user = getUserById(userId);
    if (!user) return null;
    const nowIso = new Date().toISOString();
    const nextHearts = Math.max(0, user.hearts + amount);
    const actualDelta = nextHearts - user.hearts;
    db.prepare('UPDATE users SET hearts = ?, updated_at = ? WHERE id = ?').run(nextHearts, nowIso, userId);
    db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(crypto.randomUUID(), userId, actualDelta, reason, nowIso);
    db.prepare(
      'INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    ).run(
      crypto.randomUUID(),
      userId,
      'reward',
      'Balans yangilandi',
      `${actualDelta >= 0 ? `+${actualDelta}` : actualDelta} 🚬 (${reason})`,
      nowIso
    );
    const updated = getUserById(userId);
    return updated ? mapUserRow(updated) : null;
  });
  return tx();
}

export function createReport(params: {
  roomId: string | null;
  reporterId: string;
  targetUserId: string;
  reason: string;
  details: string;
}): PlayerReport {
  const id = crypto.randomUUID();
  const createdAt = new Date().toISOString();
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
    reporterUsername: reporter?.username ?? 'Noma’lum',
    targetUserId: params.targetUserId,
    targetUsername: target?.username ?? 'Noma’lum',
    reason: params.reason,
    details: params.details,
    status: 'open',
    adminNote: null,
    createdAt,
    resolvedAt: null,
  };
}

export function listReports(limit = 50): PlayerReport[] {
  return db
    .prepare(
      `SELECT
         r.id,
         r.room_id as roomId,
         r.reporter_id as reporterId,
         COALESCE(rep.username, 'Noma’lum') as reporterUsername,
         r.target_user_id as targetUserId,
         COALESCE(tgt.username, 'Noma’lum') as targetUsername,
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
    )
    .all(limit) as PlayerReport[];
}

export function resolveReport(
  reportId: string,
  status: 'resolved' | 'dismissed',
  adminNote: string
): boolean {
  const res = db
    .prepare('UPDATE reports SET status = ?, admin_note = ?, resolved_at = ? WHERE id = ?')
    .run(status, adminNote.slice(0, 240), new Date().toISOString(), reportId);
  return res.changes > 0;
}

export function logAdminAction(
  adminId: string,
  action: string,
  targetId: string | null,
  details: string
): void {
  db.prepare(
    'INSERT INTO admin_audit_logs (id, admin_id, action, target_id, details, created_at) VALUES (?, ?, ?, ?, ?, ?)'
  ).run(crypto.randomUUID(), adminId, action, targetId, details.slice(0, 300), new Date().toISOString());
}

export function getAdminAuditLogs(limit = 50): AdminAuditLog[] {
  return db
    .prepare(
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
    )
    .all(limit) as AdminAuditLog[];
}

export function saveRoomSnapshot(roomId: string, dataJson: string): void {
  db.prepare(
    'INSERT INTO room_snapshots (room_id, data_json, updated_at) VALUES (?, ?, ?) ON CONFLICT(room_id) DO UPDATE SET data_json = excluded.data_json, updated_at = excluded.updated_at'
  ).run(roomId, dataJson, Date.now());
}

export function loadRoomSnapshots(): Array<{ roomId: string; dataJson: string; updatedAt: number }> {
  return db
    .prepare('SELECT room_id as roomId, data_json as dataJson, updated_at as updatedAt FROM room_snapshots')
    .all() as Array<{ roomId: string; dataJson: string; updatedAt: number }>;
}

export function deleteRoomSnapshot(roomId: string): void {
  db.prepare('DELETE FROM room_snapshots WHERE room_id = ?').run(roomId);
}

export function getPublicPlatformStats(
  activeRoomsCount: number,
  onlinePlayersCount: number
): PublicPlatformStats {
  const totalPlayers = countUsers();
  const totalMatches = (db.prepare('SELECT COUNT(*) as c FROM matches').get() as { c: number }).c;
  return {
    totalPlayers,
    totalMatches,
    activeRooms: activeRoomsCount,
    onlinePlayers: onlinePlayersCount,
  };
}

export function getAppConfig(key: string): string | null {
  const row = db.prepare('SELECT value FROM app_config WHERE key = ?').get(key) as
    | { value: string }
    | undefined;
  return row ? row.value : null;
}

export function setAppConfig(key: string, value: string): void {
  db.prepare(
    'INSERT INTO app_config (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value'
  ).run(key, value);
}

export function getPlatformNumericConfig(key: string, fallback: number): number {
  const raw = getAppConfig(key);
  if (!raw) return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function listAdminUsersPaginated(params: {
  search?: string;
  status?: 'all' | 'active' | 'banned' | 'muted' | 'admin';
  page?: number;
  limit?: number;
  includeTelegramPii?: boolean;
}): {
  items: AdminUserItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
} {
  clearExpiredBans();
  const includeTelegramPii = Boolean(params.includeTelegramPii);
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 20)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const where: string[] = [];
  const args: unknown[] = [];

  const q = (params.search || '').trim();
  if (q) {
    const like = `%${q}%`;
    if (includeTelegramPii) {
      where.push(
        '(username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE OR COALESCE(email, \'\') LIKE ? COLLATE NOCASE OR COALESCE(telegram_id, \'\') LIKE ? OR COALESCE(telegram_username, \'\') LIKE ? COLLATE NOCASE)'
      );
      args.push(like, like, like, like, like);
    } else {
      where.push(
        '(username LIKE ? COLLATE NOCASE OR display_name LIKE ? COLLATE NOCASE OR COALESCE(email, \'\') LIKE ? COLLATE NOCASE)'
      );
      args.push(like, like, like);
    }
  }

  const status = params.status || 'all';
  if (status === 'active') {
    where.push('is_banned = 0');
  } else if (status === 'banned') {
    where.push('is_banned = 1');
  } else if (status === 'muted') {
    where.push('muted_until IS NOT NULL AND muted_until > ?');
    args.push(Date.now());
  } else if (status === 'admin') {
    where.push("role = 'admin'");
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = db
    .prepare(`SELECT COUNT(*) as c FROM users ${whereSql}`)
    .get(...args) as { c: number };
  const total = totalRow.c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;

  const rows = db
    .prepare(`SELECT * FROM users ${whereSql} ORDER BY created_at DESC LIMIT ? OFFSET ?`)
    .all(...args, limit, offset) as DbUserRow[];

  return {
    items: rows.map((r) => mapAdminUserRow(r, includeTelegramPii)),
    total,
    page: safePage,
    limit,
    totalPages,
  };
}

export function listAdminTransactionsPaginated(params: {
  search?: string;
  type?: 'all' | 'in' | 'out';
  page?: number;
  limit?: number;
}): {
  items: AdminTransactionItem[];
  total: number;
  page: number;
  limit: number;
  totalPages: number;
} {
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 25)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const where: string[] = [];
  const args: unknown[] = [];

  const q = (params.search || '').trim();
  if (q) {
    const like = `%${q}%`;
    where.push(
      '(COALESCE(u.username, \'\') LIKE ? COLLATE NOCASE OR COALESCE(u.display_name, \'\') LIKE ? COLLATE NOCASE OR ht.reason LIKE ? COLLATE NOCASE)'
    );
    args.push(like, like, like);
  }

  if (params.type === 'in') {
    where.push('ht.amount > 0');
  } else if (params.type === 'out') {
    where.push('ht.amount < 0');
  }

  const whereSql = where.length > 0 ? `WHERE ${where.join(' AND ')}` : '';
  const totalRow = db
    .prepare(
      `SELECT COUNT(*) as c FROM heart_transactions ht LEFT JOIN users u ON u.id = ht.user_id ${whereSql}`
    )
    .get(...args) as { c: number };
  const total = totalRow.c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;

  const rows = db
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
       ${whereSql}
       ORDER BY ht.created_at DESC
       LIMIT ? OFFSET ?`
    )
    .all(...args, limit, offset) as AdminTransactionItem[];

  return {
    items: rows,
    total,
    page: safePage,
    limit,
    totalPages,
  };
}

export function listModerationRecords(): {
  banned: AdminUserItem[];
  muted: AdminUserItem[];
} {
  clearExpiredBans();
  const bannedRows = db
    .prepare('SELECT * FROM users WHERE is_banned = 1 ORDER BY created_at DESC LIMIT 100')
    .all() as DbUserRow[];
  const mutedRows = db
    .prepare(
      'SELECT * FROM users WHERE muted_until IS NOT NULL AND muted_until > ? ORDER BY muted_until DESC LIMIT 100'
    )
    .all(Date.now()) as DbUserRow[];
  return {
    banned: bannedRows.map((r) => mapAdminUserRow(r, false)),
    muted: mutedRows.map((r) => mapAdminUserRow(r, false)),
  };
}

export function getAdminMatchLogs(params: { page?: number; limit?: number } = {}): {
  items: Array<{
    id: string;
    roomName: string;
    winnerTeam: WinnerTeam;
    playerCount: number;
    startedAt: string;
    endedAt: string;
  }>;
  total: number;
  page: number;
  limit: number;
  totalPages: number;
} {
  const limit = Math.min(100, Math.max(5, Math.trunc(params.limit || 25)));
  const page = Math.max(1, Math.trunc(params.page || 1));
  const total = (db.prepare('SELECT COUNT(*) as c FROM matches').get() as { c: number }).c;
  const totalPages = Math.max(1, Math.ceil(total / limit));
  const safePage = Math.min(page, totalPages);
  const offset = (safePage - 1) * limit;

  const items = db
    .prepare(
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
    )
    .all(limit, offset) as Array<{
    id: string;
    roomName: string;
    winnerTeam: WinnerTeam;
    playerCount: number;
    startedAt: string;
    endedAt: string;
  }>;

  return { items, total, page: safePage, limit, totalPages };
}

export function getAdminDashboardData(
  activeRooms: RoomSummary[],
  onlineUsers: number
): AdminDashboardData {
  clearExpiredBans();
  const totalUsers = countUsers();
  const totalMatches = (db.prepare('SELECT COUNT(*) as c FROM matches').get() as { c: number }).c;
  const totalHeartsBalance = (
    db.prepare('SELECT COALESCE(SUM(hearts), 0) as s FROM users').get() as { s: number }
  ).s;
  const totalHeartsVolume = (
    db.prepare('SELECT COALESCE(SUM(ABS(amount)), 0) as s FROM heart_transactions').get() as {
      s: number;
    }
  ).s;
  const openReports = (
    db.prepare("SELECT COUNT(*) as c FROM reports WHERE status = 'open'").get() as { c: number }
  ).c;

  const now = new Date();
  const startOfToday = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const todayIso = startOfToday.toISOString();

  const todayMatches = (
    db.prepare('SELECT COUNT(*) as c FROM matches WHERE ended_at >= ?').get(todayIso) as {
      c: number;
    }
  ).c;
  const newUsersToday = (
    db.prepare('SELECT COUNT(*) as c FROM users WHERE created_at >= ?').get(todayIso) as {
      c: number;
    }
  ).c;

  const activeGames = activeRooms.filter(
    (r) => r.phase !== 'lobby' && r.phase !== 'countdown' && r.phase !== 'ended'
  ).length;

  // Daily chart: last 7 days
  const dailyChart: Array<{ label: string; matches: number; users: number }> = [];
  for (let i = 6; i >= 0; i--) {
    const dayStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i);
    const dayEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - i + 1);
    const mCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM matches WHERE ended_at >= ? AND ended_at < ?')
        .get(dayStart.toISOString(), dayEnd.toISOString()) as { c: number }
    ).c;
    const uCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?')
        .get(dayStart.toISOString(), dayEnd.toISOString()) as { c: number }
    ).c;
    const label = `${String(dayStart.getDate()).padStart(2, '0')}.${String(dayStart.getMonth() + 1).padStart(2, '0')}`;
    dailyChart.push({ label, matches: mCount, users: uCount });
  }

  // Weekly chart: last 4 weeks
  const weeklyChart: Array<{ label: string; matches: number; users: number }> = [];
  for (let w = 3; w >= 0; w--) {
    const weekStart = new Date(now.getFullYear(), now.getMonth(), now.getDate() - (w + 1) * 7 + 1);
    const weekEnd = new Date(now.getFullYear(), now.getMonth(), now.getDate() - w * 7 + 1);
    const mCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM matches WHERE ended_at >= ? AND ended_at < ?')
        .get(weekStart.toISOString(), weekEnd.toISOString()) as { c: number }
    ).c;
    const uCount = (
      db
        .prepare('SELECT COUNT(*) as c FROM users WHERE created_at >= ? AND created_at < ?')
        .get(weekStart.toISOString(), weekEnd.toISOString()) as { c: number }
    ).c;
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
      openReports,
    },
    dailyChart,
    weeklyChart,
    recentAuditLogs: getAdminAuditLogs(12),
    activeRooms,
  };
}

export function parseTelegramIdList(raw: string | null | undefined): string[] {
  if (!raw || typeof raw !== 'string') return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const part of raw.split(/[\s,;]+/)) {
    const clean = part.trim();
    if (/^\d{4,20}$/.test(clean) && !seen.has(clean)) {
      seen.add(clean);
      out.push(clean);
    }
  }
  return out;
}

export function getEnvAdminTelegramIds(): string[] {
  return parseTelegramIdList(process.env.ADMIN_TELEGRAM_IDS);
}

export function getDbAdminTelegramIds(): string[] {
  return parseTelegramIdList(getAppConfig('admin_telegram_ids'));
}

export function getAllAdminTelegramIds(): string[] {
  const combined = new Set<string>([
    ...getEnvAdminTelegramIds(),
    ...getDbAdminTelegramIds(),
  ]);
  return Array.from(combined);
}

export function setDbAdminTelegramIds(ids: string[]): string[] {
  const clean = parseTelegramIdList(ids.join(','));
  setAppConfig('admin_telegram_ids', clean.join(','));
  // Auto-promote existing accounts matching newly added admin Telegram IDs
  for (const tgId of clean) {
    db.prepare("UPDATE users SET role = 'admin', updated_at = ? WHERE telegram_id = ? AND role != 'admin'").run(
      new Date().toISOString(),
      tgId
    );
  }
  return getDbAdminTelegramIds();
}

export function getWinterThemeSettings(): {
  enabled: boolean;
  snowEnabled: boolean;
  snowIntensity: 'low' | 'medium' | 'high';
} {
  const enabled = getAppConfig('winter_theme_enabled') === '1';
  const snowRaw = getAppConfig('winter_snow_enabled');
  const snowEnabled = snowRaw === null || snowRaw === '' ? true : snowRaw === '1';
  const intensityRaw = getAppConfig('winter_snow_intensity');
  const snowIntensity: 'low' | 'medium' | 'high' =
    intensityRaw === 'low' || intensityRaw === 'high' ? intensityRaw : 'medium';
  return { enabled, snowEnabled, snowIntensity };
}

export function updateWinterThemeSettings(updates: {
  enabled?: boolean;
  snowEnabled?: boolean;
  snowIntensity?: 'low' | 'medium' | 'high';
}): {
  enabled: boolean;
  snowEnabled: boolean;
  snowIntensity: 'low' | 'medium' | 'high';
} {
  if (typeof updates.enabled === 'boolean') {
    setAppConfig('winter_theme_enabled', updates.enabled ? '1' : '0');
  }
  if (typeof updates.snowEnabled === 'boolean') {
    setAppConfig('winter_snow_enabled', updates.snowEnabled ? '1' : '0');
  }
  if (
    updates.snowIntensity === 'low' ||
    updates.snowIntensity === 'medium' ||
    updates.snowIntensity === 'high'
  ) {
    setAppConfig('winter_snow_intensity', updates.snowIntensity);
  }
  return getWinterThemeSettings();
}

export function sanitizeTelegramChannelUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed) return null;

  if (trimmed.startsWith('@')) {
    const slug = trimmed.slice(1).trim();
    return /^[a-zA-Z0-9_]{4,64}$/.test(slug) ? `https://t.me/${slug}` : null;
  }

  // Reject anything that isn't https://t.me/... or https://telegram.me/...
  const withScheme = /^(t\.me|telegram\.me)\//i.test(trimmed) ? `https://${trimmed}` : trimmed;
  try {
    const parsed = new URL(withScheme);
    if (parsed.protocol !== 'https:') return null;
    const host = parsed.hostname.toLowerCase();
    if (host !== 't.me' && host !== 'telegram.me') return null;
    const pathClean = parsed.pathname.replace(/\/+$/, '');
    if (!pathClean || pathClean === '/') return null;
    // Allow public channel handles (/channel_name or /channel_name/123) and private invite links (/+hash or /joinchat/hash)
    if (!/^\/(\+[a-zA-Z0-9_-]{6,}|joinchat\/[a-zA-Z0-9_-]{6,}|[a-zA-Z0-9_]{4,64}(\/\d+)?)$/.test(pathClean)) {
      return null;
    }
    return `https://t.me${pathClean}`;
  } catch {
    return null;
  }
}

export function listNewsItems(includeUnpublished = false, limit = 50): NewsItem[] {
  const safeLimit = Math.max(1, Math.min(100, Math.trunc(limit)));
  const rows = (
    includeUnpublished
      ? db.prepare('SELECT * FROM news_items ORDER BY created_at DESC LIMIT ?').all(safeLimit)
      : db
          .prepare('SELECT * FROM news_items WHERE is_published = 1 ORDER BY created_at DESC LIMIT ?')
          .all(safeLimit)
  ) as Array<{
    id: string;
    title: string;
    body: string;
    channel_url: string | null;
    is_published: number;
    created_at: string;
    updated_at: string;
  }>;

  return rows.map((r) => ({
    id: r.id,
    title: r.title,
    body: r.body,
    channelUrl: r.channel_url ?? null,
    isPublished: Boolean(r.is_published),
    createdAt: r.created_at,
    updatedAt: r.updated_at,
  }));
}

export function createNewsItem(params: {
  title: string;
  body: string;
  channelUrl?: string | null;
  isPublished?: boolean;
  createdBy?: string | null;
}): { ok: true; item: NewsItem } | { ok: false; error: string } {
  const title = params.title.trim().slice(0, 120);
  const body = params.body.trim().slice(0, 2000);
  if (title.length < 2) {
    return { ok: false, error: 'Yangilik sarlavhasi kamida 2 ta belgi bo‘lsin.' };
  }
  if (body.length < 3) {
    return { ok: false, error: 'Yangilik matni kamida 3 ta belgi bo‘lsin.' };
  }
  let safeChannelUrl: string | null = null;
  if (typeof params.channelUrl === 'string' && params.channelUrl.trim()) {
    safeChannelUrl = sanitizeTelegramChannelUrl(params.channelUrl);
    if (!safeChannelUrl) {
      return {
        ok: false,
        error: 'Kanal havolasi noto‘g‘ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews',
      };
    }
  }

  const id = crypto.randomUUID();
  const now = new Date().toISOString();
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
      updatedAt: now,
    },
  };
}

export function updateNewsItem(
  newsId: string,
  params: {
    title?: string;
    body?: string;
    channelUrl?: string | null;
    isPublished?: boolean;
  }
): { ok: true; item: NewsItem } | { ok: false; error: string } {
  const existing = db.prepare('SELECT * FROM news_items WHERE id = ?').get(newsId) as
    | {
        id: string;
        title: string;
        body: string;
        channel_url: string | null;
        is_published: number;
        created_at: string;
        updated_at: string;
      }
    | undefined;
  if (!existing) return { ok: false, error: 'Yangilik topilmadi.' };

  const title = params.title !== undefined ? params.title.trim().slice(0, 120) : existing.title;
  const body = params.body !== undefined ? params.body.trim().slice(0, 2000) : existing.body;
  if (title.length < 2) return { ok: false, error: 'Sarlavha kamida 2 ta belgi bo‘lsin.' };
  if (body.length < 3) return { ok: false, error: 'Matn kamida 3 ta belgi bo‘lsin.' };

  let channelUrl = existing.channel_url;
  if (params.channelUrl !== undefined) {
    if (!params.channelUrl || !params.channelUrl.trim()) {
      channelUrl = null;
    } else {
      const sanitized = sanitizeTelegramChannelUrl(params.channelUrl);
      if (!sanitized) {
        return {
          ok: false,
          error: 'Kanal havolasi noto‘g‘ri. Masalan: @MafiamizNews yoki https://t.me/MafiamizNews',
        };
      }
      channelUrl = sanitized;
    }
  }

  const isPublished =
    params.isPublished !== undefined ? (params.isPublished ? 1 : 0) : existing.is_published;
  const updatedAt = new Date().toISOString();

  db.prepare(
    'UPDATE news_items SET title = ?, body = ?, channel_url = ?, is_published = ?, updated_at = ? WHERE id = ?'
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
      updatedAt,
    },
  };
}

export function deleteNewsItem(newsId: string): boolean {
  const res = db.prepare('DELETE FROM news_items WHERE id = ?').run(newsId);
  return res.changes > 0;
}

export function deleteReport(reportId: string): boolean {
  const res = db.prepare('DELETE FROM reports WHERE id = ?').run(reportId);
  return res.changes > 0;
}

export function deleteMatchLog(matchId: string): boolean {
  const res = db.prepare('DELETE FROM matches WHERE id = ?').run(matchId);
  return res.changes > 0;
}

export function listTelegramReachableChatIds(): string[] {
  const rows = db
    .prepare(
      "SELECT telegram_id FROM users WHERE is_banned = 0 AND telegram_id IS NOT NULL AND telegram_id != '' AND id NOT LIKE 'bot-%'"
    )
    .all() as Array<{ telegram_id: string }>;
  return rows.map((r) => r.telegram_id).filter((id) => /^\d+$/.test(id));
}

export function adminCreateOrPromoteUser(params: {
  telegramId: string;
  displayName?: string;
  username?: string;
  role?: 'user' | 'admin';
  hearts?: number;
  freeGamesLeft?: number;
  rating?: number;
}): { ok: true; user: AdminUserItem; created: boolean } | { ok: false; error: string } {
  const tgId = params.telegramId.trim();
  if (!/^\d{4,20}$/.test(tgId)) {
    return { ok: false, error: 'Telegram ID 4–20 ta raqamdan iborat bo‘lishi kerak.' };
  }

  const nextRole: 'user' | 'admin' = params.role === 'admin' ? 'admin' : 'user';
  const now = new Date().toISOString();

  const existing = getUserByTelegramId(tgId);
  if (existing) {
    const cleanDisplay =
      typeof params.displayName === 'string' && params.displayName.trim().length >= 2
        ? params.displayName.trim().slice(0, 36)
        : existing.display_name;
    const nextHearts =
      params.hearts !== undefined && Number.isFinite(Number(params.hearts))
        ? Math.max(0, Math.min(1_000_000, Math.trunc(Number(params.hearts))))
        : existing.hearts;
    const nextFreeGames =
      params.freeGamesLeft !== undefined && Number.isFinite(Number(params.freeGamesLeft))
        ? Math.max(0, Math.min(1000, Math.trunc(Number(params.freeGamesLeft))))
        : existing.free_games_left;
    const nextRating =
      params.rating !== undefined && Number.isFinite(Number(params.rating))
        ? Math.max(100, Math.min(100_000, Math.trunc(Number(params.rating))))
        : existing.rating;

    db.prepare(
      'UPDATE users SET display_name = ?, role = ?, hearts = ?, free_games_left = ?, rating = ?, updated_at = ? WHERE id = ?'
    ).run(cleanDisplay, nextRole, nextHearts, nextFreeGames, nextRating, now, existing.id);

    const updated = getUserById(existing.id)!;
    return { ok: true, user: mapAdminUserRow(updated), created: false };
  }

  let username: string;
  if (typeof params.username === 'string' && params.username.trim()) {
    const check = validateCustomUsername(params.username);
    if (!check.ok) {
      return { ok: false, error: check.error };
    }
    if (getUserByUsername(check.username)) {
      return { ok: false, error: 'Bu username allaqachon band. Boshqa username tanlang.' };
    }
    username = check.username;
  } else {
    username = generateRandomGameUsername((cand) => Boolean(getUserByUsername(cand)));
  }

  const displayName =
    typeof params.displayName === 'string' && params.displayName.trim().length >= 2
      ? params.displayName.trim().slice(0, 36)
      : username;

  const hearts =
    params.hearts !== undefined && Number.isFinite(Number(params.hearts))
      ? Math.max(0, Math.min(1_000_000, Math.trunc(Number(params.hearts))))
      : 50;
  const freeGamesLeft =
    params.freeGamesLeft !== undefined && Number.isFinite(Number(params.freeGamesLeft))
      ? Math.max(0, Math.min(1000, Math.trunc(Number(params.freeGamesLeft))))
      : 3;
  const rating =
    params.rating !== undefined && Number.isFinite(Number(params.rating))
      ? Math.max(100, Math.min(100_000, Math.trunc(Number(params.rating))))
      : 1000;

  const id = crypto.randomUUID();
  const refCode = generateUniqueReferralCode();
  db.prepare(
    `INSERT INTO users (
       id, display_name, username, telegram_id, avatar_id, role,
       hearts, free_games_left, rating, games_played, wins, losses,
       is_banned, created_at, updated_at, referral_code
     ) VALUES (?, ?, ?, ?, 'gentleman', ?, ?, ?, ?, 0, 0, 0, 0, ?, ?, ?)`
  ).run(id, displayName, username, tgId, nextRole, hearts, freeGamesLeft, rating, now, now, refCode);

  const created = getUserById(id)!;
  return { ok: true, user: mapAdminUserRow(created), created: true };
}

export function adminUpdateUser(
  targetUserId: string,
  actingAdminId: string,
  updates: {
    displayName?: string;
    username?: string;
    role?: 'user' | 'admin';
    hearts?: number;
    freeGamesLeft?: number;
    rating?: number;
    telegramId?: string | null;
  }
): { ok: true; user: AdminUserItem } | { ok: false; error: string } {
  const tx = db.transaction(() => {
    const target = getUserById(targetUserId);
    if (!target) {
      return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    }

    let nextDisplay = target.display_name;
    if (updates.displayName !== undefined) {
      const clean = updates.displayName.trim().slice(0, 36);
      if (clean.length < 2) {
        return { ok: false as const, error: 'Ism kamida 2 ta belgi bo‘lsin.' };
      }
      nextDisplay = clean;
    }

    let nextUsername = target.username;
    if (updates.username !== undefined) {
      const check = validateCustomUsername(updates.username);
      if (!check.ok) {
        return { ok: false as const, error: check.error };
      }
      const existingU = getUserByUsername(check.username);
      if (existingU && existingU.id !== targetUserId) {
        return { ok: false as const, error: 'Bu username boshqa foydalanuvchida band.' };
      }
      nextUsername = check.username;
    }

    let nextRole: 'user' | 'admin' = target.role;
    if (updates.role !== undefined) {
      nextRole = updates.role === 'admin' ? 'admin' : 'user';
      if (targetUserId === actingAdminId && nextRole !== 'admin') {
        return { ok: false as const, error: 'O‘zingizning admin huquqingizni olib tashlay olmaysiz.' };
      }
      if (target.role === 'admin' && nextRole !== 'admin') {
        const adminCount = (
          db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
        ).c;
        if (adminCount <= 1) {
          return { ok: false as const, error: 'Kamida bitta administrator qolishi shart.' };
        }
      }
    }

    let nextTelegramId = target.telegram_id;
    if (updates.telegramId !== undefined) {
      const trimmed = typeof updates.telegramId === 'string' ? updates.telegramId.trim() : '';
      if (!trimmed) {
        nextTelegramId = null;
      } else if (!/^\d{4,20}$/.test(trimmed)) {
        return { ok: false as const, error: 'Telegram ID faqat 4–20 ta raqamdan iborat bo‘lsin.' };
      } else {
        const owner = getUserByTelegramId(trimmed);
        if (owner && owner.id !== targetUserId) {
          return { ok: false as const, error: 'Bu Telegram ID boshqa hisobga ulangan.' };
        }
        nextTelegramId = trimmed;
      }
    }

    let nextHearts = target.hearts;
    if (updates.hearts !== undefined) {
      const val = Math.trunc(Number(updates.hearts));
      if (!Number.isFinite(val) || val < 0 || val > 1_000_000) {
        return { ok: false as const, error: 'Balans (🚬) 0 dan 1 000 000 gacha bo‘lishi kerak.' };
      }
      nextHearts = val;
    }

    let nextFreeGames = target.free_games_left;
    if (updates.freeGamesLeft !== undefined) {
      const val = Math.trunc(Number(updates.freeGamesLeft));
      if (!Number.isFinite(val) || val < 0 || val > 1000) {
        return { ok: false as const, error: 'Bepul o‘yinlar 0 dan 1000 gacha bo‘lishi kerak.' };
      }
      nextFreeGames = val;
    }

    let nextRating = target.rating;
    if (updates.rating !== undefined) {
      const val = Math.trunc(Number(updates.rating));
      if (!Number.isFinite(val) || val < 100 || val > 100_000) {
        return { ok: false as const, error: 'Reyting 100 dan 100 000 gacha bo‘lishi kerak.' };
      }
      nextRating = val;
    }

    const now = new Date().toISOString();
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
        'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
      ).run(crypto.randomUUID(), targetUserId, heartsDiff, 'Admin tomonidan balans tahrirlandi', now);
    }

    const updated = getUserById(targetUserId)!;
    return { ok: true as const, user: mapAdminUserRow(updated) };
  });

  return tx.immediate();
}

export function adminDeleteUser(
  targetUserId: string,
  actingAdminId: string
): { ok: true; username: string } | { ok: false; error: string } {
  if (targetUserId === actingAdminId) {
    return { ok: false, error: 'O‘z hisobingizni o‘chira olmaysiz.' };
  }
  const tx = db.transaction(() => {
    const target = getUserById(targetUserId);
    if (!target) {
      return { ok: false as const, error: 'Foydalanuvchi topilmadi.' };
    }
    if (target.role === 'admin') {
      const adminCount = (
        db.prepare("SELECT COUNT(*) as c FROM users WHERE role = 'admin'").get() as { c: number }
      ).c;
      if (adminCount <= 1) {
        return { ok: false as const, error: 'Oxirgi administratorni o‘chirib bo‘lmaydi.' };
      }
    }
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(targetUserId);
    db.prepare('DELETE FROM users WHERE id = ?').run(targetUserId);
    return { ok: true as const, username: target.username };
  });
  return tx.immediate();
}

export function migrateExistingUsersToRandomUsernames(): { migratedCount: number } {
  const migrationKey = 'migration_random_game_usernames_v1';
  if (getAppConfig(migrationKey) === '1') {
    return { migratedCount: 0 };
  }

  const tx = db.transaction(() => {
    const rows = db
      .prepare("SELECT id, username, display_name FROM users WHERE id NOT LIKE 'bot-%'")
      .all() as Array<{ id: string; username: string; display_name: string }>;

    const updateStmt = db.prepare(
      'UPDATE users SET username = ?, display_name = ?, updated_at = ? WHERE id = ?'
    );
    const now = new Date().toISOString();
    let migratedCount = 0;

    for (const row of rows) {
      if (isAutoGameUsername(row.username)) {
        continue;
      }
      const nextUsername = generateRandomGameUsername((cand) => Boolean(getUserByUsername(cand)));
      updateStmt.run(nextUsername, nextUsername, now, row.id);
      migratedCount += 1;
    }

    setAppConfig(migrationKey, '1');
    return { migratedCount };
  });

  return tx.immediate();
}

// Run one-time migration on startup so all existing accounts get unique user_{random_id}
migrateExistingUsersToRandomUsernames();

// One-time migration: align referral reward default to 20 🚬
{
  const refMigKey = 'migration_referral_reward_20_v1';
  if (getAppConfig(refMigKey) !== '1') {
    const curRefReward = getAppConfig('referral_reward_hearts');
    if (curRefReward === null || curRefReward === '25') {
      setAppConfig('referral_reward_hearts', '20');
    }
    setAppConfig(refMigKey, '1');
  }
}

// One-time migration: replace leftover ❤️ / Yurakcha currency strings in seeded DB rows
{
  const cigMigKey = 'migration_currency_cig_copy_v1';
  if (getAppConfig(cigMigKey) !== '1') {
    db.transaction(() => {
      db.prepare(
        `UPDATE profile_cosmetics
         SET description = '🚬 evaziga ochiladigan hashamatli ramka.'
         WHERE id = 'cos-frame-crown-orbit' AND description LIKE 'Yurakcha%'`
      ).run();
      db.prepare(
        `UPDATE profile_cosmetics
         SET description = '🚬 bilan ochiladigan qirollik binafsha rang.'
         WHERE id = 'cos-nick-violet-flare' AND description LIKE 'Yurakcha%'`
      ).run();
      db.prepare(
        `UPDATE notifications
         SET title = REPLACE(title, '❤️', '🚬'),
             body = REPLACE(body, '❤️', '🚬')
         WHERE title LIKE '%❤️%' OR body LIKE '%❤️%'`
      ).run();
      db.prepare(
        `UPDATE heart_transactions
         SET reason = REPLACE(reason, '❤️', '🚬')
         WHERE reason LIKE '%❤️%'`
      ).run();
      db.prepare(
        `UPDATE scheduled_bonuses
         SET title = REPLACE(title, '❤️', '🚬'),
             message = REPLACE(message, '❤️', '🚬')
         WHERE title LIKE '%❤️%' OR message LIKE '%❤️%'`
      ).run();
      setAppConfig(cigMigKey, '1');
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

export function saveStoredAsset(assetKey: string, mimeType: string, buffer: Buffer): void {
  const cleanKey = assetKey.replace(/^\/+/, '').trim();
  if (!cleanKey || !buffer || buffer.length === 0) return;
  db.prepare(
    `INSERT INTO stored_assets (asset_key, mime_type, data_base64, updated_at)
     VALUES (?, ?, ?, ?)
     ON CONFLICT(asset_key) DO UPDATE SET
       mime_type = excluded.mime_type,
       data_base64 = excluded.data_base64,
       updated_at = excluded.updated_at`
  ).run(cleanKey, mimeType, buffer.toString('base64'), new Date().toISOString());
}

export function getStoredAsset(assetKey: string): { mimeType: string; buffer: Buffer } | null {
  const cleanKey = assetKey.replace(/^\/+/, '').trim();
  if (!cleanKey) return null;
  const row = db
    .prepare('SELECT mime_type, data_base64 FROM stored_assets WHERE asset_key = ?')
    .get(cleanKey) as { mime_type: string; data_base64: string } | undefined;
  if (!row) return null;
  try {
    return {
      mimeType: row.mime_type,
      buffer: Buffer.from(row.data_base64, 'base64'),
    };
  } catch {
    return null;
  }
}

export function deleteStoredAsset(assetKey: string): void {
  const cleanKey = assetKey.replace(/^\/+/, '').trim();
  if (!cleanKey) return;
  db.prepare('DELETE FROM stored_assets WHERE asset_key = ?').run(cleanKey);
}
