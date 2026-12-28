import { Bot, InlineKeyboard, InputFile, type Context } from 'grammy';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { Request, Response } from 'express';
import { ROLE_DEFINITIONS } from '../src/game/roles';
import {
  isTelegramIdInAdminAllowlist,
  upsertTelegramProfileAtomic,
  verifyWebhookSecret,
  type VerifiedTelegramUser,
} from './auth';
import {
  AVATARS_DIR,
  db,
  deleteStoredAsset,
  expireUserVipIfNeededSync,
  getAppConfig,
  getLevelConfigsFromDb,
  getUserById,
  getUserByTelegramId,
  listNewsItems,
  listTelegramReachableChatIds,
  sanitizeTelegramChannelUrl,
  saveStoredAsset,
  type DbUserRow,
} from './db';
import {
  flushPgChangesNow,
  hydrateBattleByIdFromPg,
  hydrateBattleByInviteTokenFromPg,
  hydrateFriendRequestByIdFromPg,
  hydrateUserByTelegramIdFromPg,
  isPostgresSyncActive,
  schedulePgFlush,
} from './pgSync';
import { formatVipRemaining, resolveLevelFromExp } from '../src/game/economy';
import { listVipPlans } from './economyVip';
import type {
  BattleInviteNotification,
  BattleManager,
  BattleStartedNotification,
} from './battle';
import { getBattleSettings, listGiftCatalog } from './battle';
import { formatGiftEffectShort, MYSTERY_BOX_OUTCOMES } from '../src/battle/giftRules';
import {
  listFriendsForBattleNotification,
  respondToFriendRequest,
  type FriendRequestDispatchPayload,
  type FriendResponseDispatchPayload,
} from './friends';
import {
  fulfillTelegramStarsOrder,
  getUserReferralSummary,
  parseStartParam,
  type ReferralApplyResult,
} from './shopAndReferrals';

export interface TelegramBotConfig {
  botToken: string;
  botUsername: string;
  webAppUrl: string;
  webhookSecret: string;
  isProduction: boolean;
}

export function isPrivateAiStudioDevUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.toLowerCase().startsWith('ais-dev-') &&
      parsed.hostname.toLowerCase().endsWith('.run.app')
    );
  } catch {
    return false;
  }
}

export function validateTelegramWebAppUrl(url: string): {
  ok: boolean;
  isAiStudioDevUrl: boolean;
  reason: string | null;
} {
  if (!url) {
    return {
      ok: false,
      isAiStudioDevUrl: false,
      reason: 'TELEGRAM_WEBAPP_URL sozlanmagan.',
    };
  }
  if (!isHttpsUrl(url)) {
    return {
      ok: false,
      isAiStudioDevUrl: false,
      reason: 'TELEGRAM_WEBAPP_URL faqat https:// bilan boshlanishi shart.',
    };
  }
  if (isPrivateAiStudioDevUrl(url)) {
    return {
      ok: false,
      isAiStudioDevUrl: true,
      reason:
        'ais-dev-* manzili Google akkauntga kirishni talab qiladi va Telegram WebApp ichida ochilmaydi. Ommaviy ais-pre-* yoki deploy qilingan HTTPS domenni ishlating.',
    };
  }
  return { ok: true, isAiStudioDevUrl: false, reason: null };
}

export function loadTelegramBotConfig(): TelegramBotConfig {
  const botToken = process.env.TELEGRAM_BOT_TOKEN?.trim() || '';
  const botUsername = (process.env.TELEGRAM_BOT_USERNAME?.trim() || '').replace(/^@/, '');
  const webAppUrl = (
    process.env.TELEGRAM_WEBAPP_URL?.trim() ||
    process.env.APP_URL?.trim() ||
    ''
  ).replace(/\/+$/, '');
  const webhookSecret = process.env.TELEGRAM_WEBHOOK_SECRET?.trim() || '';
  const isProduction = process.env.NODE_ENV === 'production';

  return { botToken, botUsername, webAppUrl, webhookSecret, isProduction };
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function isHttpsUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function appendStartAppParam(webAppUrl: string, startParam?: string | null): string {
  if (!startParam || !webAppUrl) return webAppUrl;
  try {
    const parsed = new URL(webAppUrl);
    parsed.searchParams.set('startapp', startParam);
    return parsed.toString();
  } catch {
    return webAppUrl;
  }
}

export function isBotAdminUser(telegramUserId?: number | string | null, userRow?: DbUserRow | null): boolean {
  if (userRow?.role === 'admin' && !userRow.is_banned) return true;
  if (telegramUserId !== undefined && telegramUserId !== null) {
    return isTelegramIdInAdminAllowlist(String(telegramUserId));
  }
  return false;
}

export function resolveBotNewsConfig(): { newsUrl: string | null; newsLabel: string } {
  const rawUrl = getAppConfig('news_channel_url');
  const newsUrl = sanitizeTelegramChannelUrl(rawUrl);
  const rawLabel = (getAppConfig('news_channel_label') || '').trim().slice(0, 40);
  const newsLabel = rawLabel || '📰 Yangiliklar';
  return { newsUrl, newsLabel };
}

export interface BotKeyboardOptions {
  isAdmin?: boolean;
  newsUrl?: string | null;
  newsLabel?: string;
}

export function buildMainKeyboard(
  webAppUrl: string,
  startParam?: string | null,
  options: BotKeyboardOptions = {}
): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    const targetUrl = appendStartAppParam(webAppUrl, startParam);
    const label =
      startParam && startParam.startsWith('battle_')
        ? '⚔️ Battle arenasiga kirish'
        : startParam && startParam.startsWith('room_')
          ? '🚪 Xonaga kirish'
          : '🎭 O‘ynash';
    kb.webApp(label, targetUrl).row();
  } else {
    kb.text('🎭 O‘ynash', 'play').row();
  }

  const newsLabel = (options.newsLabel || '📰 Yangiliklar').trim() || '📰 Yangiliklar';
  const safeNewsUrl = options.newsUrl ? sanitizeTelegramChannelUrl(options.newsUrl) : null;
  if (safeNewsUrl) {
    kb.url(newsLabel, safeNewsUrl);
  } else {
    kb.text(newsLabel, 'news');
  }
  kb.text('🤝 Do‘st taklif qilish', 'referral');

  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(webAppUrl).ok) {
      kb.webApp('🛡 Admin panel', appendStartAppParam(webAppUrl, 'admin'));
    } else {
      kb.text('🛡 Admin panel', 'admin_panel');
    }
  }

  return kb;
}

export const DEFAULT_NEWS_CHANNEL_URL = 'https://t.me/MafiamizNews';
export const START_WELCOME_CAPTION = [
  '🎩 <b>QORA SHAHAR — RASMIY MAFIA KLUBI</b>',
  '',
  '<i>Shahar uxlamoqda, mafiya esa uyg‘oq... Kimga ishonasiz?</i>',
  '',
  '<blockquote>🕵️‍♂️ <b>Tungi strategiya va jonli muhokama</b>\n• 6–15 o‘yinchi, maxfiy rollar va adolatli taqsimot\n• 🎙 Ovozli va matnli bahslar, keskin ovoz berishlar\n• ⚔️ 1v1 Live Battle, sovg‘alar, VIP darajalar va reyting\n• 🚬 Ro‘yxatdan o‘tish va do‘st taklif qilish uchun bonuslar</blockquote>',
  '',
  '👇 <i>O‘yinni boshlash uchun pastdagi tugmani bosing!</i>',
].join('\n');

export function resolveStartBannerPhotoPath(): string | null {
  const cwd = process.cwd();
  const candidates: string[] = [];

  const envPath = process.env.TELEGRAM_START_IMAGE_PATH?.trim();
  const configPath = getAppConfig('bot_start_image_path')?.trim();
  for (const raw of [envPath, configPath]) {
    if (!raw) continue;
    const resolved = path.resolve(cwd, raw);
    if (resolved.startsWith(cwd + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      candidates.push(resolved);
    }
  }

  for (const rel of [
    'public/assets/start-banner.jpg',
    'public/assets/start-banner.jpeg',
    'public/assets/start-banner.png',
    'public/assets/start-banner.webp',
    'public/assets/mafia-start.jpg',
    'public/assets/mafia-start.jpeg',
    'public/assets/mafia-start.png',
    'public/assets/mafia-start.webp',
    'src/assets/images/noir_mafia_hero_1798052182317.jpg',
  ]) {
    const resolved = path.resolve(cwd, rel);
    if (resolved.startsWith(cwd + path.sep) && fs.existsSync(resolved) && fs.statSync(resolved).isFile()) {
      candidates.push(resolved);
    }
  }

  return candidates[0] ?? null;
}

export function buildStartKeyboard(
  webAppUrl: string,
  startParam?: string | null,
  newsUrl?: string | null
): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp("🎮 O'ynash", appendStartAppParam(webAppUrl, startParam)).row();
  } else {
    kb.text("🎮 O'ynash", 'play').row();
  }
  const safeNewsUrl = sanitizeTelegramChannelUrl(newsUrl) || DEFAULT_NEWS_CHANNEL_URL;
  kb.url('📰 Yangiliklar', safeNewsUrl);
  return kb;
}

export function formatBattleStartedFriendMessage(
  dostName: string,
  raqibName: string
): string {
  const sanitizeDisplay = (raw: string): string =>
    raw.replace(/[\r\n\t]+/g, ' ').trim() || 'O‘yinchi';
  const safeDost = sanitizeDisplay(dostName);
  const safeRaqib = sanitizeDisplay(raqibName);
  return `⚔️ Do'stingiz ${safeDost} battle ga chiqdi (raqibi — ${safeRaqib})! Kiring va sovg'alar bilan qo'llab-quvvatlang.`;
}

export function buildPlayKeyboard(
  webAppUrl: string,
  options: BotKeyboardOptions = {}
): InlineKeyboard {
  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp('🎭 O‘ynash', webAppUrl).row();
  } else {
    kb.text('🎭 O‘ynash', 'play').row();
  }

  const newsLabel = (options.newsLabel || '📰 Yangiliklar').trim() || '📰 Yangiliklar';
  const safeNewsUrl = options.newsUrl ? sanitizeTelegramChannelUrl(options.newsUrl) : null;
  if (safeNewsUrl) {
    kb.url(newsLabel, safeNewsUrl);
  } else {
    kb.text(newsLabel, 'news');
  }
  kb.text('🤝 Do‘st taklif qilish', 'referral');

  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(webAppUrl).ok) {
      kb.webApp('🛡 Admin panel', appendStartAppParam(webAppUrl, 'admin'));
    } else {
      kb.text('🛡 Admin panel', 'admin_panel');
    }
  }

  return kb;
}

const AVATAR_SYNC_TTL_MS = 6 * 60 * 60 * 1000;
const avatarSyncCache = new Map<number, number>();

function shouldSyncAvatar(telegramUserId: number, existingRow?: DbUserRow): boolean {
  const last = avatarSyncCache.get(telegramUserId);
  if (last && Date.now() - last < AVATAR_SYNC_TTL_MS && existingRow?.telegram_photo_url) {
    return false;
  }
  return true;
}

/**
 * Downloads the user's smallest Telegram profile photo safely into AVATARS_DIR
 * so we NEVER store or expose a URL containing TELEGRAM_BOT_TOKEN.
 */
async function syncTelegramAvatarLocally(
  bot: Bot,
  telegramUserId: number,
  existingRow?: DbUserRow
): Promise<string | null> {
  // Respect custom local avatar uploaded on the website
  if (
    existingRow?.avatar_url &&
    existingRow.avatar_url.startsWith('/api/avatars/') &&
    existingRow.telegram_photo_url !== existingRow.avatar_url
  ) {
    return null;
  }

  try {
    const photos = await bot.api.getUserProfilePhotos(telegramUserId, { limit: 1 });
    const sizes = photos.photos?.[0];
    if (!sizes || sizes.length === 0) return null;

    // Pick a compact portrait (prefer middle size ~320px, otherwise smallest)
    const chosen = sizes.length >= 2 ? sizes[1] : sizes[0];
    if (!chosen.file_id) return null;

    const file = await bot.api.getFile(chosen.file_id);
    if (!file.file_path) return null;
    // Allow only expected relative Telegram file paths
    if (!/^[a-zA-Z0-9_./-]+$/.test(file.file_path) || file.file_path.includes('..')) {
      return null;
    }

    const downloadUrl = `https://api.telegram.org/file/bot${encodeURIComponent(bot.token)}/${file.file_path}`;
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 5000);
    let buffer: Buffer;
    try {
      const resp = await fetch(downloadUrl, { signal: controller.signal });
      if (!resp.ok) return null;
      const arr = await resp.arrayBuffer();
      buffer = Buffer.from(arr);
    } finally {
      clearTimeout(timer);
    }

    if (buffer.length < 32 || buffer.length > 260 * 1024) return null;

    let ext: 'jpg' | 'png' | 'webp' | null = null;
    if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
      ext = 'jpg';
    } else if (
      buffer[0] === 0x89 &&
      buffer[1] === 0x50 &&
      buffer[2] === 0x4e &&
      buffer[3] === 0x47
    ) {
      ext = 'png';
    } else if (
      buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
      buffer.subarray(8, 12).toString('ascii') === 'WEBP'
    ) {
      ext = 'webp';
    }
    if (!ext) return null;

    const fileName = `${crypto.randomUUID()}.${ext}`;
    const resolved = path.resolve(AVATARS_DIR, fileName);
    if (!resolved.startsWith(AVATARS_DIR + path.sep)) return null;

    fs.writeFileSync(resolved, buffer);
    const mime =
      ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
    saveStoredAsset(`avatars/${fileName}`, mime, buffer);

    // Clean up previous bot-synced local file
    if (
      existingRow?.telegram_photo_url &&
      existingRow.telegram_photo_url.startsWith('/api/avatars/')
    ) {
      const oldFile = path.basename(existingRow.telegram_photo_url);
      const oldResolved = path.resolve(AVATARS_DIR, oldFile);
      if (oldResolved.startsWith(AVATARS_DIR + path.sep) && fs.existsSync(oldResolved)) {
        fs.unlinkSync(oldResolved);
      }
      deleteStoredAsset(`avatars/${oldFile}`);
    }

    return `/api/avatars/${fileName}`;
  } catch {
    // Missing photo, privacy settings, or transient network error must never block onboarding
    return null;
  }
}

function toVerifiedUserFromContext(ctx: Context): VerifiedTelegramUser | null {
  const from = ctx.from;
  if (!from || from.is_bot) return null;
  return {
    id: from.id,
    first_name: from.first_name?.trim().slice(0, 64),
    last_name: from.last_name?.trim().slice(0, 64),
    username: from.username?.trim().slice(0, 32),
    language_code: from.language_code?.trim().slice(0, 12),
  };
}

function ensureBotUserWithOutcome(
  ctx: Context,
  referralCode?: string | null
): { user: DbUserRow | null; isNewAccount: boolean; referralOutcome: ReferralApplyResult | null } {
  const tgUser = toVerifiedUserFromContext(ctx);
  if (!tgUser) return { user: null, isNewAccount: false, referralOutcome: null };
  const { user, isNewAccount, referralOutcome } = upsertTelegramProfileAtomic(tgUser, {
    markLogin: false,
    localAvatarPath: null,
    referralCode: referralCode ?? null,
  });
  schedulePgFlush();
  return { user, isNewAccount, referralOutcome: referralOutcome ?? null };
}

function ensureBotUserSync(
  ctx: Context,
  referralCode?: string | null
): DbUserRow | null {
  return ensureBotUserWithOutcome(ctx, referralCode).user;
}

const startBannerFileIdCache = new Map<string, string>();

async function ensureBotUserAsync(
  ctx: Context,
  referralCode?: string | null
): Promise<DbUserRow | null> {
  const tgUser = toVerifiedUserFromContext(ctx);
  if (tgUser && isPostgresSyncActive()) {
    const localExisting = getUserByTelegramId(String(tgUser.id));
    if (!localExisting) {
      await hydrateUserByTelegramIdFromPg(String(tgUser.id));
    }
  }
  return ensureBotUserWithOutcome(ctx, referralCode).user;
}

function scheduleBackgroundAvatarSync(bot: Bot, ctx: Context, existingRow?: DbUserRow): void {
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
          localAvatarPath,
        });
        schedulePgFlush();
      }
    } catch {
      avatarSyncCache.delete(tgUser.id);
    }
  })();
}

function formatProfileMessage(user: DbUserRow): string {
  const vipActive = expireUserVipIfNeededSync(user);
  const lvl = resolveLevelFromExp(user.exp ?? 0, getLevelConfigsFromDb());
  const gameUsername = escapeHtml(user.username);
  const joinedDate = new Date(user.created_at).toLocaleDateString('uz-UZ');
  const vipLine = vipActive
    ? `👑 VIP (${escapeHtml((user.vip_tier || 'gold').toUpperCase())}) — ${escapeHtml(formatVipRemaining(user.vip_expires_at) || 'Faol')}`
    : 'Oddiy';

  return [
    '<b>👤 «QORA SHAHAR» PROFILI</b>',
    '',
    `▪️ <b>Username:</b> @${gameUsername}`,
    `▪️ <b>Daraja:</b> L${lvl.level} — ${escapeHtml(lvl.title)} (${lvl.exp} EXP)`,
    `▪️ <b>Maqom:</b> ${vipLine}`,
    `▪️ <b>Balans:</b> ${user.hearts} 🚬`,
    `▪️ <b>Ketma-ket g‘alaba:</b> ${user.win_streak ?? 0}`,
    `▪️ <b>A’zo bo‘lgan sana:</b> ${escapeHtml(joinedDate)}`,
    '',
    '<i>Profil, EXP, daraja va VIP maqomingiz o‘yin bilan real vaqtda sinxronlanadi.</i>',
  ].join('\n');
}

function formatStatsMessage(user: DbUserRow): string {
  const vipActive = expireUserVipIfNeededSync(user);
  const lvl = resolveLevelFromExp(user.exp ?? 0, getLevelConfigsFromDb());
  const winRate =
    user.games_played > 0 ? Math.round((user.wins / user.games_played) * 100) : 0;
  const nextExpText =
    lvl.nextLevelMinExp !== null ? `${lvl.exp} / ${lvl.nextLevelMinExp} EXP` : `${lvl.exp} EXP (Maksimal)`;

  return [
    '<b>📊 «QORA SHAHAR» STATISTIKASI</b>',
    '',
    `▪️ <b>O‘yinchi:</b> @${escapeHtml(user.username)}`,
    `▪️ <b>Daraja:</b> L${lvl.level} · ${escapeHtml(lvl.title)} (${escapeHtml(nextExpText)})`,
    `▪️ <b>VIP:</b> ${vipActive ? 'Faol 👑' : 'Faol emas'}`,
    `▪️ <b>O‘ynalgan partiyalar:</b> ${user.games_played}`,
    `▪️ <b>G‘alabalar:</b> ${user.wins}`,
    `▪️ <b>Mag‘lubiyatlar:</b> ${user.losses}`,
    `▪️ <b>Ketma-ket g‘alaba:</b> ${user.win_streak ?? 0} (rekord: ${user.best_win_streak ?? 0})`,
    `▪️ <b>G‘alaba foizi:</b> ${winRate}%`,
    `▪️ <b>Balans:</b> ${user.hearts} 🚬`,
  ].join('\n');
}

function formatVipMessage(user: DbUserRow): string {
  const vipActive = expireUserVipIfNeededSync(user);
  const plans = listVipPlans(false);
  const lines = ['<b>👑 «QORA SHAHAR» — VIP PREMIUM</b>', ''];

  if (vipActive) {
    lines.push(
      `✅ <b>Sizning VIP maqomingiz faol!</b>`,
      `▪️ <b>Daraja:</b> ${escapeHtml((user.vip_tier || 'gold').toUpperCase())}`,
      `▪️ <b>Qolgan muddat:</b> ${escapeHtml(formatVipRemaining(user.vip_expires_at) || 'Faol')}`,
      ''
    );
  } else {
    lines.push('Hozircha sizda faol VIP obuna yo‘q.', '');
  }

  lines.push('<b>Mavjud VIP tariflar:</b>');
  for (const plan of plans) {
    lines.push(`• <b>${escapeHtml(plan.name)}</b> — ${plan.priceHearts} 🚬 (${plan.durationDays} kun)`);
  }
  lines.push(
    '',
    '<i>VIP faqat vizual bezaklar, ramkalar, fonlar va sovg‘alarni ochadi. O‘yin natijalariga ta’sir qilmaydi.</i>'
  );
  return lines.join('\n');
}

export function formatReferralInviteReply(
  user: DbUserRow,
  config: TelegramBotConfig,
  botUsername: string,
  options: BotKeyboardOptions = {}
): { text: string; replyMarkup: InlineKeyboard } {
  const summary = getUserReferralSummary(
    user.id,
    config.webAppUrl,
    botUsername || config.botUsername
  );
  const lines = [
    '<b>🤝 «QORA SHAHAR» — DO‘ST TAKLIF QILISH</b>',
    '',
    `Har bir yangi ro‘yxatdan o‘tgan do‘stingiz uchun hisobingizga <b>+${summary.rewardHeartsPerInvite} 🚬</b> beriladi va bot orqali xabar yuboriladi!`,
    '',
    `▪️ <b>Sizning taklif havolangiz:</b>`,
    `<code>${escapeHtml(summary.inviteUrl)}</code>`,
    '',
    `▪️ <b>Taklif qilingan do‘stlar:</b> ${summary.invitedCount} ta`,
    `▪️ <b>Jami ishlab topilgan:</b> +${summary.totalHeartsEarned} 🚬`,
  ];

  const kb = new InlineKeyboard();
  const shareParams = new URLSearchParams({
    url: summary.inviteUrl,
    text: '«Qora Shahar» Mafia o‘yiniga mening havolam orqali qo‘shiling va 50 🚬 bonus oling!',
  });
  kb.url('📤 Do‘stga yuborish', `https://t.me/share/url?${shareParams.toString()}`).row();

  if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
    kb.webApp('🎭 O‘ynash', config.webAppUrl);
  } else {
    kb.text('🎭 O‘ynash', 'play');
  }
  if (options.isAdmin) {
    kb.row();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp('🛡 Admin panel', appendStartAppParam(config.webAppUrl, 'admin'));
    } else {
      kb.text('🛡 Admin panel', 'admin_panel');
    }
  }
  return { text: lines.join('\n'), replyMarkup: kb };
}

export interface ReferralRewardNotification {
  referrerTelegramId: string;
  referredUsername: string;
  rewardAmount: number;
}

export async function sendReferralRewardTelegramMessage(
  bot: Bot,
  config: TelegramBotConfig,
  info: ReferralRewardNotification
): Promise<void> {
  if (!info.referrerTelegramId || !/^\d+$/.test(info.referrerTelegramId)) return;
  try {
    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp('🎭 O‘ynash', config.webAppUrl).row();
    }
    kb.text('🤝 Yana do‘st taklif qilish', 'referral');

    await bot.api.sendMessage(
      info.referrerTelegramId,
      `🎉 <b>Sizning do‘stingiz:</b> @${escapeHtml(info.referredUsername)} botdan ro‘yxatdan o‘tdi va sizga <b>${info.rewardAmount} 🚬</b> berildi!`,
      { parse_mode: 'HTML', reply_markup: kb }
    );
  } catch {
    // Ignore if user blocked bot or unreachable
  }
}

function formatHelpMessage(config: TelegramBotConfig): string {
  const lines = [
    '<b>ℹ️ YORDAM — «QORA SHAHAR»</b>',
    '',
    '🎭 <b>Qanday boshlash kerak?</b>',
    '1. Pastdagi <b>«🎭 O‘ynash»</b> tugmasini bosing.',
    '2. Telegram hisobingiz orqali avtomatik profilingiz ochiladi — parol kerak emas.',
    '3. Istalgan stoldan joy oling yoki do‘stlar uchun shaxsiy stol yarating.',
    '',
    '<b>Mavjud buyruqlar:</b>',
    '/start — Botni boshlash va o‘yinni ochish',
    '/invite — Do‘st taklif qilish havolasi (+🚬)',
    '/battle — ⚔️ Live Battle arenasi',
    '/vip — VIP Premium holati va tariflar',
    '/news — Yangiliklar va rasmiy kanal',
    '/profile — Profilingiz ma’lumotlari',
    '/stats — O‘yin statistikangiz',
    '/rules — Mafia qoidalari va rollar',
    '/help — Ushbu yordam oynasi',
  ];

  const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
  if (!urlCheck.ok) {
    lines.push(
      '',
      `<i>Eslatma: ${escapeHtml(urlCheck.reason || 'WebApp tugmasi ommaviy HTTPS manzil sozlanganda faollashadi.')}</i>`
    );
  }
  return lines.join('\n');
}

function formatRulesMessage(): string {
  const customRules = (getAppConfig('bot_rules_text') || '').trim();
  if (customRules) {
    return `<b>📜 «QORA SHAHAR» — QOIDALAR</b>\n\n${escapeHtml(customRules)}`;
  }

  const activeRoles = Object.values(ROLE_DEFINITIONS).filter((r) => r.isImplemented);
  const roleLines = activeRoles.map(
    (r) => `• <b>${escapeHtml(r.name)}:</b> ${escapeHtml(r.summary)}`
  );

  return [
    '<b>📜 «QORA SHAHAR» — QOIDALAR</b>',
    '',
    'Har bir partiya boshida rollar serverda <b>mutlaqo tasodifiy</b> (CSPRNG) taqsimlanadi.',
    '• <b>Tun:</b> Maxfiy rollar o‘z harakatini bajaradi.',
    '• <b>Tong va muhokama:</b> Shahar dalillarni tahlil qiladi.',
    '• <b>Ovoz berish:</b> Gumondor shahar qarori bilan chetlatiladi.',
    '• <b>G‘alaba:</b> Tinch aholi barcha Mafia a’zolarini fosh qiladi, yoki Mafia son jihatdan ustun keladi.',
    '',
    '<b>Faol rollar:</b>',
    ...roleLines,
  ].join('\n');
}

function formatWelcomeMessage(webAppUrl: string): string {
  const customWelcome = (getAppConfig('bot_welcome_text') || '').trim();
  const lines = customWelcome
    ? [escapeHtml(customWelcome)]
    : [
        '<b>«QORA SHAHAR»</b>',
        '',
        '<i>«Shaharga xush kelibsiz. Bu yerda har bir tunning o‘z siri bor…»</i>',
        '',
        'O‘yinni boshlash uchun quyidagi tugmani bosing. Telegram profilingiz avtomatik ulanadi va parol kiritish shart emas.',
      ];
  const urlCheck = validateTelegramWebAppUrl(webAppUrl);
  if (!urlCheck.ok) {
    lines.push(
      '',
      `<i>(Admin eslatmasi: ${escapeHtml(urlCheck.reason || 'Ommaviy HTTPS TELEGRAM_WEBAPP_URL ni sozlang.')})</i>`
    );
  }
  return lines.join('\n');
}

export function formatNewsBroadcastReply(webAppUrl: string, isAdmin: boolean): {
  text: string;
  replyMarkup: InlineKeyboard;
} {
  const { newsUrl, newsLabel } = resolveBotNewsConfig();
  const posts = listNewsItems(false, 4);
  const lines: string[] = ['<b>📰 «QORA SHAHAR» YANGILIKLARI</b>'];

  if (posts.length > 0) {
    lines.push('');
    for (const post of posts) {
      lines.push(`<b>▪️ ${escapeHtml(post.title)}</b>`);
      lines.push(escapeHtml(post.body));
      lines.push('');
    }
  } else if (newsUrl) {
    lines.push('', 'Eng so‘nggi yangiliklar, turnirlar va e’lonlarni rasmiy kanalimizda kuzatib boring.');
  } else {
    lines.push('', 'Hozircha yangi e’lonlar joylanmagan.');
  }

  const kb = new InlineKeyboard();
  if (newsUrl) {
    kb.url(newsLabel, newsUrl).row();
  }
  if (validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.webApp('🎭 O‘ynash', webAppUrl);
  } else {
    kb.text('🎭 O‘ynash', 'play');
  }
  if (isAdmin && validateTelegramWebAppUrl(webAppUrl).ok) {
    kb.row().webApp('🛡 Admin panel', appendStartAppParam(webAppUrl, 'admin'));
  }

  return { text: lines.join('\n').trim(), replyMarkup: kb };
}

export async function sendFriendRequestTelegramMessage(
  bot: Bot,
  payload: FriendRequestDispatchPayload
): Promise<void> {
  if (!payload.recipientTelegramId || !/^\d+$/.test(payload.recipientTelegramId)) return;
  try {
    const kb = new InlineKeyboard()
      .text('✅ Qabul qilish', `fr_accept:${payload.requestId}`)
      .text('❌ Rad etish', `fr_reject:${payload.requestId}`);
    const senderLabel = escapeHtml(payload.senderDisplayName || payload.senderUsername);
    const handlePart =
      payload.senderUsername && payload.senderDisplayName !== payload.senderUsername
        ? ` (@${escapeHtml(payload.senderUsername)})`
        : '';
    await bot.api.sendMessage(
      payload.recipientTelegramId,
      `🤝 <b>Yangi do‘stlik taklifi!</b>\n\n<b>${senderLabel}</b>${handlePart} sizga do‘st bo‘lish taklifini yubordi.`,
      { parse_mode: 'HTML', reply_markup: kb }
    );
  } catch {
    // Ignore if recipient blocked the bot
  }
}

export async function sendFriendAcceptedTelegramMessages(
  bot: Bot,
  config: TelegramBotConfig,
  payload: FriendResponseDispatchPayload
): Promise<void> {
  if (payload.action !== 'accept') return;

  const kb = new InlineKeyboard();
  if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
    kb.webApp('🎭 O‘ynash', config.webAppUrl);
  }

  if (payload.senderTelegramId && /^\d+$/.test(payload.senderTelegramId)) {
    try {
      const recLabel = escapeHtml(payload.recipientDisplayName || payload.recipientUsername);
      await bot.api.sendMessage(
        payload.senderTelegramId,
        `✅ <b>${recLabel}</b> (@${escapeHtml(payload.recipientUsername)}) do‘stlik taklifingizni qabul qildi! Endi siz do‘stsiz.`,
        { parse_mode: 'HTML', reply_markup: kb }
      );
    } catch {
      // Ignore if blocked
    }
  }

  if (payload.recipientTelegramId && /^\d+$/.test(payload.recipientTelegramId)) {
    try {
      const sendLabel = escapeHtml(payload.senderDisplayName || payload.senderUsername);
      await bot.api.sendMessage(
        payload.recipientTelegramId,
        `🎉 Siz va <b>${sendLabel}</b> (@${escapeHtml(payload.senderUsername)}) endi do‘st bo‘ldingiz!`,
        { parse_mode: 'HTML', reply_markup: kb }
      );
    } catch {
      // Ignore if blocked
    }
  }
}

export function createTelegramBot(
  config: TelegramBotConfig,
  getBattleManager: () => BattleManager | null
): Bot {
  const bot = new Bot(config.botToken);

  bot.catch((err) => {
    // Log error type/message only — never dump token or full request payload
    console.error('[TelegramBot] Error handling update:', err.error instanceof Error ? err.error.message : 'Unknown error');
  });

  const getKeyboardOptions = (ctx: Context, userRow?: DbUserRow | null): BotKeyboardOptions => {
    const { newsUrl, newsLabel } = resolveBotNewsConfig();
    return {
      isAdmin: isBotAdminUser(ctx.from?.id, userRow),
      newsUrl,
      newsLabel,
    };
  };

  bot.command('start', async (ctx) => {
    const rawPayload = typeof ctx.match === 'string' ? ctx.match.trim() : '';
    const parsedStart = parseStartParam(rawPayload);
    const referralCode = parsedStart?.type === 'referral' ? parsedStart.value : null;
    const startParam = parsedStart
      ? parsedStart.type === 'referral'
        ? `ref_${parsedStart.value}`
        : parsedStart.type === 'battle'
          ? `battle_${parsedStart.value}`
          : `room_${parsedStart.value}`
      : null;

    // Instant local SQLite upsert — only hydrate from PG on battle invite when user is missing locally
    if (parsedStart?.type === 'battle' && isPostgresSyncActive()) {
      const tgUser = toVerifiedUserFromContext(ctx);
      if (tgUser && !getUserByTelegramId(String(tgUser.id))) {
        await hydrateUserByTelegramIdFromPg(String(tgUser.id));
      }
    }
    const { user, isNewAccount, referralOutcome } = ensureBotUserWithOutcome(ctx, referralCode);

    let welcomeText = START_WELCOME_CAPTION;
    let usePlainStartKeyboard = true;

    if (parsedStart?.type === 'battle') {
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
            '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE TAKLIFI</b>',
            '',
            'Bu battle taklifi topilmadi yoki o‘chirilgan.',
            'Yangi jang boshlash uchun pastdagi tugma orqali ilovaga kiring.',
          ].join('\n');
        } else if (battleSummary.player1.userId === user.id) {
          welcomeText = [
            '<b>⚔️ «QORA SHAHAR» — SIZNING BATTLE TAKLIFINGIZ</b>',
            '',
            battleSummary.status === 'WAITING'
              ? 'Raqib ushbu bot havolasi orqali <b>Start</b> bosishini kuting.'
              : battleSummary.player2
                ? `Raqib qo‘shildi: <b>${escapeHtml(battleSummary.player2.displayName)}</b>!`
                : 'Battle holatini ko‘rish uchun arenaga kiring.',
            'Pastdagi tugmani bosib arenani oching.',
          ].join('\n');
        } else if (battleSummary.player2?.userId === user.id && battleSummary.status !== 'WAITING') {
          welcomeText = [
            '<b>⚔️ «QORA SHAHAR» — SIZ ALLAQACHON RAQIBSIZ!</b>',
            '',
            `Raqibingiz: <b>${escapeHtml(battleSummary.player1.displayName)}</b>`,
            'Arenaga kirib <b>«Tayyorman»</b> tugmasini bosing va jangni boshlang.',
          ].join('\n');
        } else if (battleSummary.status === 'WAITING') {
          const joinRes = bm.acceptBattleInvite(battleSummary.id, user.id);
          if (joinRes.ok) {
            void flushPgChangesNow().catch(() => {});
            const opponentName = joinRes.battle.player1.displayName;
            welcomeText = [
              '<b>⚔️ «QORA SHAHAR» — SIZ RAQIB SIFATIDA QO‘SHILDINGIZ!</b>',
              '',
              `Raqibingiz: <b>${escapeHtml(opponentName)}</b>`,
              'Pastdagi tugmani bosib arenaga kiring va <b>«Tayyorman»</b> tugmasini bosing!',
            ].join('\n');

            // Notify battle creator (player1) in background
            const creatorRow = getUserById(joinRes.battle.player1.userId);
            if (
              creatorRow?.telegram_id &&
              /^\d+$/.test(creatorRow.telegram_id) &&
              creatorRow.id !== user.id
            ) {
              const creatorKb = new InlineKeyboard();
              if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
                creatorKb.webApp(
                  '⚔️ Battle arenasiga kirish',
                  appendStartAppParam(config.webAppUrl, `battle_${joinRes.battle.inviteToken}`)
                );
              }
              const joinerLabel = user.display_name || user.username;
              void bot.api
                .sendMessage(
                  creatorRow.telegram_id,
                  `⚔️ <b>${escapeHtml(joinerLabel)}</b> (@${escapeHtml(user.username)}) sizning havolangiz orqali Battle’ga <b>raqib</b> sifatida qo‘shildi!\n\nArenaga kirib «Tayyorman» tugmasini bosing.`,
                  { parse_mode: 'HTML', reply_markup: creatorKb }
                )
                .catch(() => {});
            }
          } else {
            welcomeText = [
              '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE TAKLIFI</b>',
              '',
              `⚠️ ${escapeHtml(joinRes.error)}`,
              'Arenani ochish yoki boshqa jang topish uchun pastdagi tugmani bosing.',
            ].join('\n');
          }
        } else if (battleSummary.status === 'FINISHED' || battleSummary.status === 'CANCELLED') {
          welcomeText = [
            '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE</b>',
            '',
            'Bu battle yakunlangan yoki bekor qilingan.',
            'Yangi duel boshlash uchun pastdagi tugmani bosing!',
          ].join('\n');
        } else {
          welcomeText = [
            '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE TAKLIFI</b>',
            '',
            'Bu battle’ga raqib allaqachon qo‘shilgan.',
            'Pastdagi tugmani bosib arenani <b>tomoshabin</b> sifatida kuzatishingiz mumkin.',
          ].join('\n');
        }
      } else {
        welcomeText = [
          '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE TAKLIFI</b>',
          '',
          'Sizni jonli 1v1 Battle arenasiga taklif qilishdi!',
          'Pastdagi tugmani bosib arenaga kiring, tomoshabin bo‘ling yoki bellashuvni boshlang.',
        ].join('\n');
      }
    } else if (parsedStart?.type === 'room') {
      usePlainStartKeyboard = false;
      welcomeText = [
        '<b>«QORA SHAHAR» — XONA TAKLIFI</b>',
        '',
        'Sizni do‘stingiz Mafia o‘yin xonasiga taklif qildi!',
        'Pastdagi tugmani bosib to‘g‘ridan-to‘g‘ri xonaga kiring.',
      ].join('\n');
    } else if (parsedStart?.type === 'referral') {
      usePlainStartKeyboard = false;
      welcomeText = [
        '<b>«QORA SHAHAR»</b>',
        '',
        'Siz do‘stingizning taklif havolasi orqali keldingiz.',
        isNewAccount
          ? 'Hisobingiz yaratildi: sizga <b>3 ta bepul o‘yin</b> va <b>50 🚬</b> boshlang‘ich bonus berildi!'
          : 'O‘yinni boshlash uchun quyidagi tugmani bosing!',
      ].join('\n');
    }

    const kbOptions = getKeyboardOptions(ctx, user);
    const replyMarkup = usePlainStartKeyboard
      ? buildStartKeyboard(config.webAppUrl, startParam, kbOptions.newsUrl)
      : buildMainKeyboard(config.webAppUrl, startParam, kbOptions);

    const startPhotoPath = resolveStartBannerPhotoPath();
    if (startPhotoPath) {
      let cacheKey = '';
      try {
        const st = fs.statSync(startPhotoPath);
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
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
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
          // Cached file_id may belong to another bot/session — clear and retry once from file
          startBannerFileIdCache.delete(cacheKey);
          try {
            const sent = await ctx.replyWithPhoto(new InputFile(startPhotoPath), {
              caption: welcomeText,
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
            const biggest = sent.photo?.[sent.photo.length - 1];
            if (biggest?.file_id) {
              startBannerFileIdCache.set(cacheKey, biggest.file_id);
            }
          } catch {
            await ctx.reply(welcomeText, {
              parse_mode: 'HTML',
              reply_markup: replyMarkup,
            });
          }
        } else {
          await ctx.reply(welcomeText, {
            parse_mode: 'HTML',
            reply_markup: replyMarkup,
          });
        }
      }
    } else {
      await ctx.reply(welcomeText, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      });
    }

    if (
      isNewAccount &&
      referralOutcome?.applied &&
      referralOutcome.rewardHearts > 0 &&
      referralOutcome.referrerTelegramId &&
      referralOutcome.referredUsername
    ) {
      void sendReferralRewardTelegramMessage(bot, config, {
        referrerTelegramId: referralOutcome.referrerTelegramId,
        referredUsername: referralOutcome.referredUsername,
        rewardAmount: referralOutcome.rewardHearts,
      });
    }

    if (user) {
      scheduleBackgroundAvatarSync(bot, ctx, user);
    }
  });

  const buildBotBattleGiftMessage = (
    userHearts: number,
    snap: NonNullable<ReturnType<BattleManager['buildSnapshot']>>,
    slot: 'p1' | 'p2',
    catChar: 'o' | 'p'
  ) => {
    const p1 = snap.player1;
    const p2 = snap.player2;
    const target = slot === 'p2' && p2 ? p2 : p1;
    const category = catChar === 'p' ? 'premium' : 'oddiy';
    const gifts = listGiftCatalog(false, false).filter((g) => g.category === category);

    const lines = [
      '<b>⚔️ LIVE BATTLE — SOVG‘A YUBORISH</b>',
      '',
      `👤 <b>${escapeHtml(p1.displayName)}</b> (@${escapeHtml(p1.username)}): <b>${p1.score}</b> ball`,
      `👤 <b>${escapeHtml(p2?.displayName || 'Raqib')}</b> (@${escapeHtml(p2?.username || '')}): <b>${p2?.score ?? 0}</b> ball`,
      '',
      `🎯 <b>Kimga yuborish:</b> ${escapeHtml(target.displayName)} (@${escapeHtml(target.username)})`,
      `📂 <b>Bo‘lim:</b> ${category === 'premium' ? '👑 Premium' : '🌹 Oddiy'}`,
      `🚬 <b>Balansingiz:</b> ${userHearts} 🚬`,
    ];

    if (category === 'premium') {
      lines.push(
        '',
        '🎁 <b>Sirli quti (400 🚬) ehtimollari:</b>',
        ...MYSTERY_BOX_OUTCOMES.map((o) => `• ${o.probabilityPct}% — ${o.label}`)
      );
    }

    const kb = new InlineKeyboard();
    if (p2) {
      kb.text(
        `${slot === 'p1' ? '✅ ' : ''}🎯 ${p1.username.slice(0, 14)}`,
        `btl_cat:${snap.id}:p1:${catChar}`
      )
        .text(
          `${slot === 'p2' ? '✅ ' : ''}🎯 ${p2.username.slice(0, 14)}`,
          `btl_cat:${snap.id}:p2:${catChar}`
        )
        .row();
    }
    kb.text(`${catChar === 'o' ? '✅ ' : ''}🌹 Oddiy`, `btl_cat:${snap.id}:${slot}:o`)
      .text(`${catChar === 'p' ? '✅ ' : ''}👑 Premium`, `btl_cat:${snap.id}:${slot}:p`)
      .row();

    for (let i = 0; i < gifts.length; i += 2) {
      const g1 = gifts[i];
      const g2 = gifts[i + 1];
      kb.text(
        `${g1.icon} ${g1.name} · ${g1.heartPrice} 🚬`,
        `btl_send:${snap.id}:${slot}:${g1.slug}`
      );
      if (g2) {
        kb.text(
          `${g2.icon} ${g2.name} · ${g2.heartPrice} 🚬`,
          `btl_send:${snap.id}:${slot}:${g2.slug}`
        );
      }
      kb.row();
    }

    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp(
        '⚔️ WebApp arenani ochish',
        appendStartAppParam(config.webAppUrl, `battle_${snap.inviteToken}`)
      ).row();
    }

    return { text: lines.join('\n'), kb };
  };

  bot.command('battle', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    if (!getBattleSettings().enabled) {
      await ctx.reply('⚔️ Live Battle bo‘limi hozircha administrator tomonidan vaqtincha to‘xtatilgan.');
      return;
    }

    const bm = getBattleManager();
    const lobby = bm ? bm.listLobbyBattles(user.id) : { live: [], myPendingInvites: [], recentFinished: [], queueCount: 0, inQueue: false };
    const activeFirst = lobby.live.find((b) => b.status === 'ACTIVE');
    if (
      bm &&
      activeFirst &&
      activeFirst.player2 &&
      activeFirst.player1.userId !== user.id &&
      activeFirst.player2.userId !== user.id
    ) {
      const snap = bm.buildSnapshot(activeFirst.id, user.id);
      if (snap) {
        const picker = buildBotBattleGiftMessage(user.hearts, snap, 'p1', 'o');
        await ctx.reply(picker.text, {
          parse_mode: 'HTML',
          reply_markup: picker.kb,
        });
        return;
      }
    }

    const lines = [
      '<b>⚔️ «QORA SHAHAR» — LIVE BATTLE ARENA</b>',
      '',
      `🚬 <b>Balansingiz:</b> ${user.hearts} 🚬`,
      `🔥 <b>Jonli bellashuvlar:</b> ${lobby.live.length}`,
    ];

    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp('⚔️ Battle arenasini ochish', appendStartAppParam(config.webAppUrl, 'battle')).row();
    }

    const pending = lobby.myPendingInvites.find((b) => b.player2?.userId === user.id);
    if (pending) {
      lines.push('', `📩 <b>Sizga taklif bor:</b> @${escapeHtml(pending.player1.username)}`);
      kb.text('✅ Qabul qilish', `btl_accept:${pending.id}`)
        .text('❌ Rad etish', `btl_reject:${pending.id}`)
        .row();
    }

    await ctx.reply(lines.join('\n'), {
      parse_mode: 'HTML',
      reply_markup: kb,
    });
  });

  bot.command('admin', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!isBotAdminUser(ctx.from?.id, user)) {
      await ctx.reply('⛔ Sizda administrator huquqi mavjud emas.');
      return;
    }
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      await ctx.reply(
        '🛡 <b>«QORA SHAHAR» — ADMIN PANEL</b>\n\nBoshqaruv panelini ochish uchun quyidagi tugmani bosing:',
        {
          parse_mode: 'HTML',
          reply_markup: new InlineKeyboard().webApp(
            '🛡 Admin panel',
            appendStartAppParam(config.webAppUrl, 'admin')
          ),
        }
      );
    } else {
      await ctx.reply(
        '🛡 Admin panel WebApp tugmasi uchun ommaviy HTTPS TELEGRAM_WEBAPP_URL talab qilinadi.'
      );
    }
  });

  bot.command('news', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const { text, replyMarkup } = formatNewsBroadcastReply(
      config.webAppUrl,
      isBotAdminUser(ctx.from?.id, user)
    );
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    });
  });

  bot.command('profile', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatProfileMessage(user), {
      parse_mode: 'HTML',
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user)),
    });
  });

  bot.command('stats', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatStatsMessage(user), {
      parse_mode: 'HTML',
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user)),
    });
  });

  bot.command('vip', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    await ctx.reply(formatVipMessage(user), {
      parse_mode: 'HTML',
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user)),
    });
  });

  bot.command(['invite', 'referral'], async (ctx) => {
    const user = ensureBotUserSync(ctx);
    if (!user) return;
    const { text, replyMarkup } = formatReferralInviteReply(
      user,
      config,
      ctx.me?.username || config.botUsername,
      getKeyboardOptions(ctx, user)
    );
    await ctx.reply(text, {
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    });
  });

  bot.command('help', async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : undefined;
    await ctx.reply(formatHelpMessage(config), {
      parse_mode: 'HTML',
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing)),
    });
  });

  bot.command('rules', async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : undefined;
    await ctx.reply(formatRulesMessage(), {
      parse_mode: 'HTML',
      reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing)),
    });
  });

  bot.callbackQuery('play', async (ctx) => {
    const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
    await Promise.all([
      ctx.answerCallbackQuery(),
      urlCheck.ok
        ? ctx.reply('O‘yinga kirish uchun tugmani bosing:', {
            reply_markup: new InlineKeyboard().webApp('🎭 O‘ynash', config.webAppUrl),
          })
        : ctx.reply(
            '🎭 <b>«QORA SHAHAR»</b>\n\nO‘yinga kirish uchun pastki chap burchakdagi <b>«🎭 O‘ynash»</b> menyu tugmasini bosing.\n\n<i>(Agar tugma ko‘rinmasa, administrator BotFather yoki server sozlamalarida ommaviy HTTPS TELEGRAM_WEBAPP_URL manzilini belgilashi kerak.)</i>',
            { parse_mode: 'HTML' }
          ),
    ]);
  });

  bot.callbackQuery('admin_panel', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await ctx.answerCallbackQuery();
    if (!isBotAdminUser(ctx.from?.id, user)) {
      await ctx.reply('⛔ Sizda administrator huquqi mavjud emas.');
      return;
    }
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      await ctx.reply('🛡 Admin panelni ochish:', {
        reply_markup: new InlineKeyboard().webApp(
          '🛡 Admin panel',
          appendStartAppParam(config.webAppUrl, 'admin')
        ),
      });
    } else {
      await ctx.reply(
        '🛡 Admin panel WebApp tugmasi ommaviy HTTPS TELEGRAM_WEBAPP_URL sozlanganda ochiladi.'
      );
    }
  });

  bot.callbackQuery('news', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const { text, replyMarkup } = formatNewsBroadcastReply(
      config.webAppUrl,
      isBotAdminUser(ctx.from?.id, user)
    );
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(text, {
        parse_mode: 'HTML',
        reply_markup: replyMarkup,
      }),
    ]);
  });

  bot.callbackQuery('profile', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await Promise.all([
      ctx.answerCallbackQuery(),
      user
        ? ctx.reply(formatProfileMessage(user), {
            parse_mode: 'HTML',
            reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user)),
          })
        : Promise.resolve(),
    ]);
  });

  bot.callbackQuery('stats', async (ctx) => {
    const user = ensureBotUserSync(ctx);
    await Promise.all([
      ctx.answerCallbackQuery(),
      user
        ? ctx.reply(formatStatsMessage(user), {
            parse_mode: 'HTML',
            reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, user)),
          })
        : Promise.resolve(),
    ]);
  });

  bot.callbackQuery('referral', async (ctx) => {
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
      parse_mode: 'HTML',
      reply_markup: replyMarkup,
    });
  });

  bot.callbackQuery('help', async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : undefined;
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(formatHelpMessage(config), {
        parse_mode: 'HTML',
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing)),
      }),
    ]);
  });

  bot.callbackQuery(/^btl_accept:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: 'Battle tizimi tayyor emas.', show_alert: true });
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
      kb.webApp('⚔️ Arenani ochish', appendStartAppParam(config.webAppUrl, `battle_${res.battle.inviteToken}`));
    }
    await Promise.all([
      ctx.answerCallbackQuery({ text: 'Taklif qabul qilindi!' }),
      ctx.reply('✅ Battle taklifini qabul qildingiz! WebApp ichida «Tayyorman» tugmasini bosing.', {
        reply_markup: kb,
      }),
      flushPgChangesNow().catch(() => {}),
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
        text: res.ok ? 'Taklif rad etildi.' : res.error.slice(0, 160),
        show_alert: !res.ok,
      }),
      res.ok ? flushPgChangesNow().catch(() => {}) : Promise.resolve(),
    ]);
  });

  bot.callbackQuery(/^fr_(accept|reject):([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    if (!user) {
      await ctx.answerCallbackQuery({ text: 'Foydalanuvchi topilmadi.', show_alert: true });
      return;
    }
    const actionRaw = ctx.match[1] === 'accept' ? 'accept' : 'reject';
    const requestId = ctx.match[2];
    if (isPostgresSyncActive()) {
      const localReq = db
        .prepare('SELECT id FROM friend_requests WHERE id = ? LIMIT 1')
        .get(requestId) as { id: string } | undefined;
      if (!localReq) {
        await hydrateFriendRequestByIdFromPg(requestId);
      }
    }
    const res = respondToFriendRequest(requestId, user.id, actionRaw);
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      if (res.code === 'ALREADY_HANDLED') {
        try {
          await ctx.editMessageReplyMarkup({ reply_markup: undefined });
        } catch {
          // Ignore if message cannot be edited
        }
      }
      return;
    }

    if (res.payload.action === 'accept') {
      await Promise.all([
        ctx.answerCallbackQuery({ text: '✅ Do‘stlik qabul qilindi!' }),
        ctx
          .editMessageText(
            `✅ <b>${escapeHtml(res.payload.senderDisplayName)}</b> (@${escapeHtml(res.payload.senderUsername)}) bilan do‘stlik taklifi qabul qilindi!`,
            { parse_mode: 'HTML' }
          )
          .catch(() => {}),
        flushPgChangesNow().catch(() => {}),
      ]);
      void sendFriendAcceptedTelegramMessages(bot, config, res.payload);
    } else {
      await Promise.all([
        ctx.answerCallbackQuery({ text: '❌ Do‘stlik taklifi rad etildi.' }),
        ctx
          .editMessageText(
            `❌ <b>${escapeHtml(res.payload.senderDisplayName)}</b> (@${escapeHtml(res.payload.senderUsername)}) ning do‘stlik taklifi rad etildi.`,
            { parse_mode: 'HTML' }
          )
          .catch(() => {}),
        flushPgChangesNow().catch(() => {}),
      ]);
    }
  });

  bot.callbackQuery(/^btl_open:([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = await ensureBotUserAsync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: 'Battle tizimi tayyor emas.', show_alert: true });
      return;
    }
    const battleId = ctx.match[1];
    let snap = bm.buildSnapshot(battleId, user.id);
    if (!snap && isPostgresSyncActive()) {
      await hydrateBattleByIdFromPg(battleId);
      snap = bm.buildSnapshot(battleId, user.id);
    }
    if (!snap || snap.status === 'FINISHED' || snap.status === 'CANCELLED') {
      await ctx.answerCallbackQuery({ text: 'Bu battle yakunlangan', show_alert: true });
      return;
    }

    await ctx.answerCallbackQuery();

    if (
      snap.status === 'ACTIVE' &&
      snap.player2 &&
      snap.player1.userId !== user.id &&
      snap.player2.userId !== user.id
    ) {
      const picker = buildBotBattleGiftMessage(user.hearts, snap, 'p1', 'o');
      await ctx.reply(picker.text, {
        parse_mode: 'HTML',
        reply_markup: picker.kb,
      });
      return;
    }

    const kb = new InlineKeyboard();
    if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
      kb.webApp(
        "⚔️ Battle'ni ochish",
        appendStartAppParam(config.webAppUrl, `battle_${snap.inviteToken}`)
      );
    }
    await ctx.reply(
      `⚔️ <b>${escapeHtml(snap.player1.displayName)}</b> vs <b>${escapeHtml(snap.player2?.displayName || 'Raqib')}</b>\n\nBattle holati: ${snap.status === 'ACTIVE' ? 'Jonli' : 'Boshlanmoqda'}`,
      { parse_mode: 'HTML', reply_markup: kb }
    );
  });

  bot.callbackQuery(/^btl_cat:([a-zA-Z0-9_-]+):(p1|p2):(o|p)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: 'Battle tizimi tayyor emas.', show_alert: true });
      return;
    }
    const [, battleId, slotRaw, catRaw] = ctx.match;
    const snap = bm.buildSnapshot(battleId, user.id);
    if (!snap || snap.status !== 'ACTIVE' || !snap.player2) {
      await ctx.answerCallbackQuery({ text: 'Bu battle hozir faol emas.', show_alert: true });
      return;
    }
    const slot = slotRaw === 'p2' ? 'p2' : 'p1';
    const catChar = catRaw === 'p' ? 'p' : 'o';
    const picker = buildBotBattleGiftMessage(user.hearts, snap, slot, catChar);
    await ctx.answerCallbackQuery();
    try {
      await ctx.editMessageText(picker.text, {
        parse_mode: 'HTML',
        reply_markup: picker.kb,
      });
    } catch {
      await ctx.reply(picker.text, {
        parse_mode: 'HTML',
        reply_markup: picker.kb,
      });
    }
  });

  bot.callbackQuery(/^btl_send:([a-zA-Z0-9_-]+):(p1|p2):([a-z0-9_-]+)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: 'Battle tizimi tayyor emas.', show_alert: true });
      return;
    }
    const [, battleId, slot, giftSlug] = ctx.match;
    const snap = bm.buildSnapshot(battleId, user.id);
    if (!snap || snap.status !== 'ACTIVE' || !snap.player2) {
      await ctx.answerCallbackQuery({ text: 'Battle yakunlangan yoki faol emas.', show_alert: true });
      return;
    }
    const receiverId = slot === 'p2' ? snap.player2.userId : snap.player1.userId;
    const idemKey = `tgcb_${ctx.callbackQuery.id}`;
    const res = bm.sendBattleGift({
      battleId,
      senderId: user.id,
      receiverId,
      giftId: giftSlug,
      idempotencyKey: idemKey,
      clientSource: 'bot',
    });
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      return;
    }
    const effectText =
      res.giftEvent.effectSummary ||
      formatGiftEffectShort({
        basePoints: res.giftEvent.pointsAwarded,
        heartPrice: res.giftEvent.heartCost,
        effectType: res.giftEvent.effectType,
        effectDurationSec: 0,
      });
    await ctx.answerCallbackQuery({
      text: `${res.giftEvent.giftIcon} ${res.giftEvent.giftName}: ${effectText} · Balans: ${res.newBalance} 🚬`.slice(
        0,
        190
      ),
      show_alert: res.giftEvent.effectType !== 'points',
    });

    const catChar = res.giftEvent.giftCategory === 'premium' ? 'p' : 'o';
    const picker = buildBotBattleGiftMessage(res.newBalance, res.snapshot, slot === 'p2' ? 'p2' : 'p1', catChar);
    try {
      await ctx.editMessageText(picker.text, {
        parse_mode: 'HTML',
        reply_markup: picker.kb,
      });
    } catch {
      // Ignore Telegram "message is not modified" if state identical
    }
  });

  bot.callbackQuery(/^btl_gift:([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+):([a-zA-Z0-9_-]+)$/, async (ctx) => {
    const user = ensureBotUserSync(ctx);
    const bm = getBattleManager();
    if (!user || !bm) {
      await ctx.answerCallbackQuery({ text: 'Battle tizimi tayyor emas.', show_alert: true });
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
      clientSource: 'bot',
    });
    if (!res.ok) {
      await ctx.answerCallbackQuery({ text: res.error.slice(0, 180), show_alert: true });
      return;
    }
    await ctx.answerCallbackQuery({
      text: `${res.giftEvent.giftIcon} ${res.giftEvent.giftName} yuborildi! Yangi balans: ${res.newBalance} 🚬`,
    });
  });

  bot.callbackQuery('rules', async (ctx) => {
    const existing = ctx.from?.id ? getUserByTelegramId(String(ctx.from.id)) : undefined;
    await Promise.all([
      ctx.answerCallbackQuery(),
      ctx.reply(formatRulesMessage(), {
        parse_mode: 'HTML',
        reply_markup: buildPlayKeyboard(config.webAppUrl, getKeyboardOptions(ctx, existing)),
      }),
    ]);
  });

  bot.on('pre_checkout_query', async (ctx) => {
    try {
      const q = ctx.preCheckoutQuery;
      const parts = q.invoice_payload.split(':');
      if (parts.length !== 3 || parts[0] !== 'ht' || q.currency !== 'XTR') {
        await ctx.answerPreCheckoutQuery(false, {
          error_message: 'Buyurtma ma’lumotlari yaroqsiz.',
        });
        return;
      }
      const [, orderId, userId] = parts;
      const order = db
        .prepare(
          'SELECT id, user_id, stars_price, status, payment_method FROM heart_topup_orders WHERE id = ?'
        )
        .get(orderId) as
        | {
            id: string;
            user_id: string;
            stars_price: number;
            status: string;
            payment_method: string;
          }
        | undefined;

      if (
        !order ||
        order.user_id !== userId ||
        order.payment_method !== 'telegram_stars' ||
        order.status !== 'pending' ||
        order.stars_price !== q.total_amount
      ) {
        await ctx.answerPreCheckoutQuery(false, {
          error_message: 'Buyurtma allaqachon yopilgan yoki summasi mos kelmadi.',
        });
        return;
      }

      if (ctx.from?.id) {
        const tgOwner = getUserByTelegramId(String(ctx.from.id));
        if (tgOwner && tgOwner.id !== userId) {
          await ctx.answerPreCheckoutQuery(false, {
            error_message: 'Bu to‘lov boshqa hisobga tegishli.',
          });
          return;
        }
      }

      await ctx.answerPreCheckoutQuery(true);
    } catch {
      await ctx.answerPreCheckoutQuery(false, {
        error_message: 'To‘lovni tekshirishda vaqtinchalik xatolik.',
      });
    }
  });

  bot.on('message:successful_payment', async (ctx) => {
    const sp = ctx.message.successful_payment;
    if (!sp) return;
    const parts = sp.invoice_payload.split(':');
    if (parts.length !== 3 || parts[0] !== 'ht') return;
    const [, orderId, userId] = parts;

    const result = fulfillTelegramStarsOrder({
      orderId,
      userId,
      telegramChargeId: sp.telegram_payment_charge_id,
      currency: sp.currency,
      totalAmount: sp.total_amount,
    });

    if (result.ok && !result.duplicate) {
      await ctx.reply(
        `🚬 <b>To‘lov tasdiqlandi!</b>\n\nHisobingizga <b>+${result.heartsCredited} 🚬</b> qo‘shildi. O‘yinda omad tilaymiz!`,
        {
          parse_mode: 'HTML',
          reply_markup: buildPlayKeyboard(config.webAppUrl),
        }
      );
    }
  });

  return bot;
}

export async function createHeartStarsInvoiceLink(
  runtime: TelegramBotRuntime,
  params: {
    orderId: string;
    userId: string;
    title: string;
    description: string;
    starsPrice: number;
  }
): Promise<string> {
  if (!runtime.bot) {
    throw new Error('Telegram bot sozlanmagan.');
  }
  const payload = `ht:${params.orderId}:${params.userId}`;
  return runtime.bot.api.createInvoiceLink(
    params.title.slice(0, 32),
    params.description.slice(0, 255),
    payload,
    '',
    'XTR',
    [{ label: params.title.slice(0, 32), amount: Math.max(1, Math.trunc(params.starsPrice)) }]
  );
}

/**
 * Express webhook handler enforcing constant-time X-Telegram-Bot-Api-Secret-Token verification.
 */
export function createTelegramWebhookHandler(
  bot: Bot | null,
  expectedSecret: string
): (req: Request, res: Response) => Promise<void> {
  return async (req: Request, res: Response) => {
    if (!expectedSecret.trim()) {
      res.status(503).json({ error: 'Telegram webhook secret sozlanmagan.' });
      return;
    }

    const received = req.header('x-telegram-bot-api-secret-token');
    if (!verifyWebhookSecret(received, expectedSecret)) {
      res.status(401).json({ error: 'Webhook secret noto‘g‘ri.' });
      return;
    }

    if (!bot) {
      res.status(503).json({ error: 'Telegram bot faol emas.' });
      return;
    }

    if (!req.body || typeof req.body !== 'object' || typeof (req.body as { update_id?: unknown }).update_id !== 'number') {
      res.status(400).json({ error: 'Noto‘g‘ri Telegram update formati.' });
      return;
    }

    try {
      await bot.handleUpdate(req.body);
      schedulePgFlush();
      res.status(200).json({ ok: true });
    } catch {
      res.status(500).json({ error: 'Telegram yangilanishini qayta ishlashda xatolik.' });
    }
  };
}

export interface TelegramBotRuntime {
  bot: Bot | null;
  mode: 'disabled' | 'webhook' | 'polling';
  config: TelegramBotConfig;
  webhookHandler: (req: Request, res: Response) => Promise<void>;
  setBattleManager: (manager: BattleManager) => void;
  notifyBattleInvite: (info: BattleInviteNotification) => Promise<void>;
  notifyBattleStartedToFriends: (info: BattleStartedNotification) => Promise<void>;
  notifyFriendRequest: (info: FriendRequestDispatchPayload) => Promise<void>;
  notifyFriendAccepted: (info: FriendResponseDispatchPayload) => Promise<void>;
  notifyReferralReward: (info: ReferralRewardNotification) => Promise<void>;
  broadcastAnnouncement: (params: {
    title?: string;
    body: string;
    channelUrl?: string | null;
    channelLabel?: string;
  }) => Promise<{ sent: number; failed: number; total: number }>;
  start: () => Promise<void>;
  stop: () => Promise<void>;
}

export function initTelegramBotRuntime(): TelegramBotRuntime {
  const config = loadTelegramBotConfig();
  let battleManagerRef: BattleManager | null = null;
  if (!config.botToken) {
    return {
      bot: null,
      mode: 'disabled',
      config,
      webhookHandler: createTelegramWebhookHandler(null, config.webhookSecret),
      setBattleManager: (manager) => {
        battleManagerRef = manager;
      },
      notifyBattleInvite: async () => {},
      notifyBattleStartedToFriends: async () => {},
      notifyFriendRequest: async () => {},
      notifyFriendAccepted: async () => {},
      notifyReferralReward: async () => {},
      broadcastAnnouncement: async () => ({ sent: 0, failed: 0, total: 0 }),
      start: async () => {
        console.log('[TelegramBot] TELEGRAM_BOT_TOKEN not set — bot disabled (web app runs normally).');
      },
      stop: async () => {},
    };
  }

  const bot = createTelegramBot(config, () => battleManagerRef);
  const useWebhook =
    config.isProduction || process.env.TELEGRAM_USE_WEBHOOK === 'true';
  const mode: 'webhook' | 'polling' = useWebhook ? 'webhook' : 'polling';
  let pollingStarted = false;

  const registerCommands = async () => {
    try {
      const tasks: Promise<unknown>[] = [
        bot.api.setMyCommands([
          { command: 'start', description: 'Botni boshlash va o‘yinni ochish' },
          { command: 'invite', description: '🤝 Do‘st taklif qilish (+🚬)' },
          { command: 'battle', description: '⚔️ Live Battle arenasi' },
          { command: 'vip', description: '👑 VIP Premium holati va tariflar' },
          { command: 'news', description: 'Yangiliklar va rasmiy kanal' },
          { command: 'profile', description: 'Profilim, daraja va balans (🚬)' },
          { command: 'stats', description: 'O‘yin statistikam' },
          { command: 'rules', description: 'Mafia qoidalari va rollar' },
          { command: 'help', description: 'Yordam va qo‘llanma' },
          { command: 'admin', description: 'Admin panel (faqat adminlar)' },
        ]),
      ];
      const urlCheck = validateTelegramWebAppUrl(config.webAppUrl);
      if (urlCheck.ok) {
        tasks.push(
          bot.api.setChatMenuButton({
            menu_button: {
              type: 'web_app',
              text: '🎭 O‘ynash',
              web_app: { url: config.webAppUrl },
            },
          })
        );
      } else {
        console.warn(`[TelegramBot] WebApp menu button not updated: ${urlCheck.reason}`);
      }
      await Promise.allSettled(tasks);
    } catch (err) {
      console.warn(
        '[TelegramBot] Failed to sync bot commands/menu:',
        err instanceof Error ? err.message : 'Unknown error'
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
        const kb = new InlineKeyboard()
          .text('✅ Qabul qilish', `btl_accept:${info.battleId}`)
          .text('❌ Rad etish', `btl_reject:${info.battleId}`);
        if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
          kb.row().webApp(
            '⚔️ Arenaga kirish',
            appendStartAppParam(config.webAppUrl, `battle_${info.inviteToken}`)
          );
        }
        await bot.api.sendMessage(
          info.recipientTelegramId,
          `⚔️ <b>LIVE BATTLE TAKLIFI!</b>\n\n<b>${escapeHtml(info.challengerName)}</b> (@${escapeHtml(info.challengerUsername)}) sizni jonli Battle bellashuviga chorladi!`,
          { parse_mode: 'HTML', reply_markup: kb }
        );
      } catch {
        // Ignore if user blocked bot or unreachable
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
      const kb = new InlineKeyboard().text("⚔️ Battle'ni ochish", `btl_open:${info.battleId}`);
      const nowIso = new Date().toISOString();

      let sentInBatch = 0;
      for (const rec of recipients) {
        const fighter = rec.friendFighterSlot === 1 ? info.player1 : info.player2;
        const opponent = rec.friendFighterSlot === 1 ? info.player2 : info.player1;
        const claim = insLog.run(
          `bfn_${crypto.randomUUID()}`,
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
          // Skip users who blocked the bot or are unreachable
        }
        // Stay below Telegram's 30 msg/sec broadcast limit
        if (sentInBatch > 0 && sentInBatch % 20 === 0) {
          await new Promise((r) => setTimeout(r, 1000));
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

      const header = params.title?.trim() ? `<b>📢 ${escapeHtml(params.title.trim())}</b>\n\n` : '';
      const htmlText = `${header}${escapeHtml(params.body.trim())}`;
      const kb = new InlineKeyboard();
      const safeChannel = sanitizeTelegramChannelUrl(params.channelUrl);
      if (safeChannel) {
        kb.url(params.channelLabel?.trim() || '📰 Yangiliklar kanali', safeChannel).row();
      }
      if (validateTelegramWebAppUrl(config.webAppUrl).ok) {
        kb.webApp('🎭 O‘ynash', config.webAppUrl);
      }

      let sent = 0;
      let failed = 0;
      for (let i = 0; i < chatIds.length; i++) {
        try {
          await bot.api.sendMessage(chatIds[i], htmlText, {
            parse_mode: 'HTML',
            reply_markup: kb,
          });
          sent += 1;
        } catch {
          failed += 1;
        }
        // Stay comfortably below Telegram's 30 msg/sec broadcast limit
        if ((i + 1) % 20 === 0) {
          await new Promise((r) => setTimeout(r, 1000));
        }
      }
      return { sent, failed, total: chatIds.length };
    },
    start: async () => {
      try {
        await bot.init();
        if (bot.botInfo?.username) {
          config.botUsername = bot.botInfo.username.replace(/^@/, '');
        }
        // Auto-discover valid public WebApp URL from BotFather menu button when env URL is unset/private
        if (!validateTelegramWebAppUrl(config.webAppUrl).ok) {
          try {
            const btn = await bot.api.getChatMenuButton();
            if (
              btn &&
              btn.type === 'web_app' &&
              btn.web_app?.url &&
              validateTelegramWebAppUrl(btn.web_app.url).ok
            ) {
              config.webAppUrl = btn.web_app.url.replace(/\/+$/, '');
              console.log('[TelegramBot] Auto-discovered public WebApp URL from menu button.');
            }
          } catch {
            // Keep configured URL fallback
          }
        }
      } catch (err) {
        console.error(
          '[TelegramBot] bot.init() failed — verify TELEGRAM_BOT_TOKEN:',
          err instanceof Error ? err.message : 'Unknown error'
        );
        return;
      }

      // Run menu/command sync in background so polling/webhook starts immediately
      void registerCommands();

      if (mode === 'webhook') {
        const baseUrl = config.webAppUrl || (process.env.APP_URL?.trim() || '').replace(/\/+$/, '');
        if (!config.webhookSecret) {
          console.warn(
            '[TelegramBot] Production mode requires TELEGRAM_WEBHOOK_SECRET before registering webhook.'
          );
          return;
        }
        if (!baseUrl || !isHttpsUrl(baseUrl)) {
          console.warn(
            '[TelegramBot] Production webhook requires an HTTPS TELEGRAM_WEBAPP_URL or APP_URL.'
          );
          return;
        }
        const webhookUrl = `${baseUrl}/api/telegram/webhook`;
        try {
          await bot.api.setWebhook(webhookUrl, {
            secret_token: config.webhookSecret,
            allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
            drop_pending_updates: false,
          });
          console.log(`[TelegramBot] Webhook configured at ${webhookUrl}`);
        } catch (err) {
          console.error(
            '[TelegramBot] setWebhook failed:',
            err instanceof Error ? err.message : 'Unknown error'
          );
        }
      } else {
        try {
          // Ensure any previous webhook does not block local development polling
          await bot.api.deleteWebhook({ drop_pending_updates: false });
          pollingStarted = true;
          bot.start({
            allowed_updates: ['message', 'callback_query', 'pre_checkout_query'],
            onStart: (me) => {
              console.log(`[TelegramBot] Polling started as @${me.username}`);
            },
          });
        } catch (err) {
          console.error(
            '[TelegramBot] Polling startup failed:',
            err instanceof Error ? err.message : 'Unknown error'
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
          // Ignore shutdown errors
        }
      }
    },
  };
}
