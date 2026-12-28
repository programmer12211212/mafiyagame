import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { NextFunction, Request, Response } from 'express';
import {
  AVATARS_DIR,
  countUsers,
  createNotification,
  db,
  deleteStoredAsset,
  generateUniqueReferralCode,
  getAllAdminTelegramIds,
  getAppConfig,
  getUserByEmail,
  getUserById,
  getUserByTelegramId,
  getUserByUsername,
  isUserCurrentlyBanned,
  mapUserRow,
  saveStoredAsset,
  setAppConfig,
  updateUserProfileInfo,
  type DbUserRow,
} from './db';
import { sharedRateLimiter } from './rateLimit';
import {
  hydrateSessionByHashFromPg,
  hydrateSessionByUserAndPrefixFromPg,
  isPostgresSyncActive,
} from './pgSync';
import {
  applyReferralOnNewUser,
  type ReferralApplyResult,
} from './shopAndReferrals';
import { generateRandomGameUsername } from './usernameRules';
import type { AvatarId, NeutralAvatarId, UserProfile } from '../src/game/types';

export const SESSION_COOKIE_NAME = 'qs_session';
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const RESET_TTL_MS = 15 * 60 * 1000;

const NEUTRAL_AVATARS: NeutralAvatarId[] = [
  'gentleman',
  'lady',
  'detective',
  'elder',
  'investigator',
  'healer',
  'patroness',
  'stranger',
];

const LEGACY_TO_NEUTRAL: Record<string, NeutralAvatarId> = {
  don: 'elder',
  komissar: 'investigator',
  doktor: 'healer',
  mashuqa: 'patroness',
  manyak: 'stranger',
};

export function sanitizeAvatarId(avatarId: unknown): NeutralAvatarId {
  if (typeof avatarId === 'string') {
    if (NEUTRAL_AVATARS.includes(avatarId as NeutralAvatarId)) {
      return avatarId as NeutralAvatarId;
    }
    if (LEGACY_TO_NEUTRAL[avatarId]) {
      return LEGACY_TO_NEUTRAL[avatarId];
    }
  }
  return 'gentleman';
}

export function hashPassword(password: string): string {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(password, salt, 64).toString('hex');
  return `${salt}:${derived}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const parts = stored.split(':');
  if (parts.length !== 2) return false;
  const [salt, expectedHex] = parts;
  const actualBuf = crypto.scryptSync(password, salt, 64);
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (actualBuf.length !== expectedBuf.length) return false;
  return crypto.timingSafeEqual(actualBuf, expectedBuf);
}

const WS_FALLBACK_KEY = crypto.randomBytes(32).toString('hex');

function getWsSigningKey(): Buffer {
  const base =
    process.env.WS_AUTH_SECRET?.trim() ||
    process.env.SESSION_SECRET?.trim() ||
    process.env.TELEGRAM_BOT_TOKEN?.trim() ||
    WS_FALLBACK_KEY;
  return crypto.createHmac('sha256', base).update('qora-shahar-ws-auth-v1').digest();
}

export function hashToken(rawToken: string): string {
  return crypto.createHash('sha256').update(rawToken).digest('hex');
}

export function issueWsAuthToken(
  userId: string,
  sessionRawToken: string,
  ttlMs = 15 * 60 * 1000
): string {
  const sessTag = hashToken(sessionRawToken).slice(0, 16);
  const expiresAt = Date.now() + Math.max(30_000, ttlMs);
  const payload = `${userId}.${expiresAt}.${sessTag}`;
  const sig = crypto.createHmac('sha256', getWsSigningKey()).update(payload).digest('base64url');
  return `${payload}.${sig}`;
}

export function verifyWsAuthToken(wsToken: string): UserProfile | null {
  if (!wsToken || typeof wsToken !== 'string') return null;
  const parts = wsToken.trim().split('.');
  if (parts.length !== 4) return null;
  const [userId, expRaw, sessTag, providedSig] = parts;
  if (!userId || !expRaw || !sessTag || !providedSig) return null;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;

  const payload = `${userId}.${expRaw}.${sessTag}`;
  const expectedSig = crypto
    .createHmac('sha256', getWsSigningKey())
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  const now = Date.now();
  const activeSession = db
    .prepare(
      'SELECT token_hash FROM sessions WHERE user_id = ? AND expires_at > ? AND substr(token_hash, 1, 16) = ? LIMIT 1'
    )
    .get(userId, now, sessTag) as { token_hash: string } | undefined;
  if (!activeSession) return null;

  const user = getUserById(userId);
  if (!user || isUserCurrentlyBanned(user)) return null;
  return mapUserRow(user);
}

export async function verifyWsAuthTokenWithPgFallback(wsToken: string): Promise<UserProfile | null> {
  const local = verifyWsAuthToken(wsToken);
  if (local || !isPostgresSyncActive()) return local;
  if (!wsToken || typeof wsToken !== 'string') return null;
  const parts = wsToken.trim().split('.');
  if (parts.length !== 4) return null;
  const [userId, expRaw, sessTag, providedSig] = parts;
  if (!userId || !expRaw || !sessTag || !providedSig) return null;
  const expiresAt = Number(expRaw);
  if (!Number.isFinite(expiresAt) || expiresAt <= Date.now()) return null;

  const payload = `${userId}.${expRaw}.${sessTag}`;
  const expectedSig = crypto
    .createHmac('sha256', getWsSigningKey())
    .update(payload)
    .digest('base64url');
  const a = Buffer.from(providedSig);
  const b = Buffer.from(expectedSig);
  if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) return null;

  await hydrateSessionByUserAndPrefixFromPg(userId, sessTag);
  return verifyWsAuthToken(wsToken);
}

export function createUserSession(userId: string): string {
  const rawToken = crypto.randomBytes(32).toString('hex');
  const tokenHash = hashToken(rawToken);
  const expiresAt = Date.now() + SESSION_TTL_MS;
  db.prepare('INSERT INTO sessions (token_hash, user_id, expires_at) VALUES (?, ?, ?)').run(
    tokenHash,
    userId,
    expiresAt
  );
  return rawToken;
}

export function revokeSession(rawToken: string): void {
  const tokenHash = hashToken(rawToken);
  db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
}

export function revokeAllUserSessions(userId: string, exceptRawToken?: string): void {
  if (exceptRawToken) {
    const keepHash = hashToken(exceptRawToken);
    db.prepare('DELETE FROM sessions WHERE user_id = ? AND token_hash != ?').run(userId, keepHash);
  } else {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  }
}

export function resolveSessionUser(rawToken: string): UserProfile | null {
  if (!rawToken || rawToken.length < 16) return null;
  const tokenHash = hashToken(rawToken);
  const session = db
    .prepare('SELECT user_id, expires_at FROM sessions WHERE token_hash = ?')
    .get(tokenHash) as { user_id: string; expires_at: number } | undefined;

  if (!session) return null;
  const now = Date.now();
  if (now > session.expires_at) {
    db.prepare('DELETE FROM sessions WHERE token_hash = ?').run(tokenHash);
    return null;
  }

  const user = getUserById(session.user_id);
  if (!user || isUserCurrentlyBanned(user)) return null;

  // Sliding expiration renewal when less than half the session TTL remains
  if (session.expires_at - now < SESSION_TTL_MS / 2) {
    db.prepare('UPDATE sessions SET expires_at = ? WHERE token_hash = ?').run(
      now + SESSION_TTL_MS,
      tokenHash
    );
  }

  return mapUserRow(user);
}

export function extractCookies(req: Request, name: string): string[] {
  const raw = req.headers.cookie;
  if (!raw) return [];
  const results: string[] = [];
  const parts = raw.split(';');
  for (const part of parts) {
    const idx = part.indexOf('=');
    if (idx === -1) continue;
    const key = part.slice(0, idx).trim();
    if (key === name) {
      const val = part.slice(idx + 1).trim();
      if (!val) continue;
      try {
        results.push(decodeURIComponent(val));
      } catch {
        // Ignore malformed percent-encoded cookie fragments
      }
    }
  }
  return results;
}

export function extractCookie(req: Request, name: string): string | null {
  const values = extractCookies(req, name);
  return values.length > 0 ? values[values.length - 1] : null;
}

export interface ResolvedRequestSession {
  user: UserProfile;
  token: string;
  source: 'bearer' | 'cookie';
  hasDuplicateCookie: boolean;
}

export interface RequestAuthInspection {
  session: ResolvedRequestSession | null;
  hadBearer: boolean;
  hadCookie: boolean;
  cookieCount: number;
}

export function inspectRequestSession(req: Request): RequestAuthInspection {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    const bearerToken = authHeader.slice(7).trim();
    const user = bearerToken ? resolveSessionUser(bearerToken) : null;
    return {
      session: user
        ? { user, token: bearerToken, source: 'bearer', hasDuplicateCookie: false }
        : null,
      hadBearer: true,
      hadCookie: false,
      cookieCount: 0,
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
          source: 'cookie',
          hasDuplicateCookie: cookieTokens.length > 1,
        },
        hadBearer: false,
        hadCookie: true,
        cookieCount: cookieTokens.length,
      };
    }
  }

  return {
    session: null,
    hadBearer: false,
    hadCookie: true,
    cookieCount: cookieTokens.length,
  };
}

export function extractAuthToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (authHeader && authHeader.startsWith('Bearer ')) {
    return authHeader.slice(7).trim();
  }
  const inspection = inspectRequestSession(req);
  if (inspection.session) return inspection.session.token;
  return extractCookie(req, SESSION_COOKIE_NAME);
}

export function setSessionCookie(req: Request, res: Response, token: string): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [
    `${SESSION_COOKIE_NAME}=${encodeURIComponent(token)}`,
    'Path=/',
    'HttpOnly',
    `Max-Age=${Math.floor(SESSION_TTL_MS / 1000)}`,
  ];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export function clearSessionCookie(req: Request, res: Response): void {
  const isHttps = req.secure || req.headers['x-forwarded-proto'] === 'https';
  const parts = [`${SESSION_COOKIE_NAME}=`, 'Path=/', 'HttpOnly', 'Max-Age=0'];
  if (isHttps) {
    parts.push('SameSite=None', 'Secure', 'Partitioned');
  } else {
    parts.push('SameSite=Lax');
  }
  res.setHeader('Set-Cookie', parts.join('; '));
}

export interface AuthedRequest extends Request {
  user?: UserProfile;
  authToken?: string;
}

export async function resolveSessionUserWithPgFallback(
  rawToken: string
): Promise<UserProfile | null> {
  const local = resolveSessionUser(rawToken);
  if (local || !isPostgresSyncActive() || !rawToken || rawToken.length < 16) {
    return local;
  }
  const hydrated = await hydrateSessionByHashFromPg(hashToken(rawToken));
  if (!hydrated) return null;
  return resolveSessionUser(rawToken);
}

export async function inspectRequestSessionWithPgFallback(
  req: Request
): Promise<RequestAuthInspection> {
  const local = inspectRequestSession(req);
  if (local.session || !isPostgresSyncActive() || (!local.hadBearer && !local.hadCookie)) {
    return local;
  }

  if (local.hadBearer) {
    const authHeader = req.headers.authorization;
    const bearerToken = authHeader?.startsWith('Bearer ') ? authHeader.slice(7).trim() : '';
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

export function requireAuth(req: AuthedRequest, res: Response, next: NextFunction): void {
  const hasBearer = Boolean(req.headers.authorization?.startsWith('Bearer '));
  if (!hasBearer && !['GET', 'HEAD', 'OPTIONS'].includes(req.method)) {
    const origin = req.headers.origin;
    const host = (req.headers['x-forwarded-host'] as string) || req.headers.host;
    const hasCustomHeader = req.headers['x-requested-with'] === 'XMLHttpRequest';
    if (origin && host) {
      try {
        const originHost = new URL(origin).host;
        if (originHost !== host && !hasCustomHeader) {
          res.status(403).json({ error: 'So‘rov manbasi tasdiqlanmadi.' });
          return;
        }
      } catch {
        res.status(403).json({ error: 'Noto‘g‘ri Origin sarlavhasi.' });
        return;
      }
    } else if (!hasCustomHeader) {
      res.status(403).json({ error: 'Xavfsizlik tekshiruvi bajarilmadi.' });
      return;
    }
  }

  const finishAuth = (inspection: RequestAuthInspection) => {
    if (!inspection.hadBearer && !inspection.hadCookie) {
      res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
      return;
    }

    if (!inspection.session) {
      if (inspection.hadCookie && !inspection.hadBearer) {
        clearSessionCookie(req, res);
      }
      res.status(401).json({ error: 'Sessiya muddati tugagan yoki hisob bloklangan.' });
      return;
    }

    if (inspection.session.source === 'cookie' && inspection.session.hasDuplicateCookie) {
      setSessionCookie(req, res, inspection.session.token);
    }

    req.user = inspection.session.user;
    req.authToken = inspection.session.token;
    next();
  };

  const inspection = inspectRequestSession(req);
  if (inspection.session || !isPostgresSyncActive() || (!inspection.hadBearer && !inspection.hadCookie)) {
    finishAuth(inspection);
    return;
  }

  void inspectRequestSessionWithPgFallback(req)
    .then(finishAuth)
    .catch(() => {
      finishAuth(inspection);
    });
}

export function requireAdmin(req: AuthedRequest, res: Response, next: NextFunction): void {
  if (!req.user) {
    res.status(401).json({ error: 'Avtorizatsiya talab qilinadi.' });
    return;
  }
  const fresh = getUserById(req.user.id);
  if (!fresh || isUserCurrentlyBanned(fresh) || fresh.role !== 'admin') {
    res.status(403).json({ error: 'Bu amal faqat administrator uchun ruxsat etilgan.' });
    return;
  }
  req.user = mapUserRow(fresh);
  next();
}

export function normalizeEmail(raw: unknown): { ok: true; email: string | null } | { ok: false; error: string } {
  if (raw === undefined || raw === null || raw === '') {
    return { ok: true, email: null };
  }
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Email formati noto‘g‘ri.' };
  }
  const clean = raw.trim().toLowerCase();
  if (!clean) return { ok: true, email: null };
  if (clean.length > 120 || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(clean)) {
    return { ok: false, error: 'Haqiqiy email manzilini kiriting.' };
  }
  return { ok: true, email: clean };
}

export function registerUser(params: {
  displayName?: string;
  username: string;
  password: string;
  email?: string | null;
  avatarId?: AvatarId;
  referralCode?: string | null;
  clientIpHash?: string | null;
}): { ok: true; user: UserProfile; token: string } | { ok: false; error: string } {
  const cleanName = params.username.trim();
  const cleanDisplay = (params.displayName ?? cleanName).trim();

  if (cleanDisplay.length < 2 || cleanDisplay.length > 36) {
    return {
      ok: false,
      error: 'Ism 2–36 ta belgidan iborat bo‘lishi kerak.',
    };
  }
  if (!/^[a-zA-Z0-9_]{3,20}$/.test(cleanName)) {
    return {
      ok: false,
      error: 'Username 3–20 ta belgi (lotin harflari, raqam va _) bo‘lishi kerak.',
    };
  }
  if (params.password.length < 6 || params.password.length > 100) {
    return {
      ok: false,
      error: 'Parol kamida 6 ta belgidan iborat bo‘lishi kerak.',
    };
  }

  const emailCheck = normalizeEmail(params.email);
  if (!emailCheck.ok) return emailCheck;

  if (getUserByUsername(cleanName)) {
    return { ok: false, error: 'Bu username allaqachon band qilingan.' };
  }
  if (emailCheck.email && getUserByEmail(emailCheck.email)) {
    return { ok: false, error: 'Bu email bilan hisob allaqachon mavjud.' };
  }

  const id = crypto.randomUUID();
  const isFirstUser = countUsers() === 0;
  const role: 'user' | 'admin' = isFirstUser ? 'admin' : 'user';
  const avatar = sanitizeAvatarId(params.avatarId);
  const now = new Date().toISOString();

  const referralCode = generateUniqueReferralCode();
  db.prepare(
    `INSERT INTO users
      (id, display_name, username, email, password_hash, telegram_id, avatar_id, avatar_url, role, hearts, free_games_left, rating, games_played, wins, losses, is_banned, created_at, referral_code)
     VALUES (?, ?, ?, ?, ?, NULL, ?, NULL, ?, 50, 3, 1000, 0, 0, 0, 0, ?, ?)`
  ).run(id, cleanDisplay, cleanName, emailCheck.email, hashPassword(params.password), avatar, role, now, referralCode);

  db.prepare(
    'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
  ).run(crypto.randomUUID(), id, 50, 'Boshlang‘ich xush kelibsiz bonusi', now);

  createNotification(
    id,
    'info',
    'Qora Shaharga xush kelibsiz!',
    'Sizga 3 ta bepul o‘yin va 50 🚬 boshlang‘ich zaxira taqdim etildi.'
  );

  // Attribute referral strictly on new account creation
  if (params.referralCode) {
    applyReferralOnNewUser({
      newUserId: id,
      referralCode: params.referralCode,
      ipHash: params.clientIpHash ?? null,
    });
  }

  const created = getUserById(id)!;
  const token = createUserSession(id);
  return { ok: true, user: mapUserRow(created), token };
}

export function loginUser(params: {
  username: string;
  password: string;
}): { ok: true; user: UserProfile; token: string } | { ok: false; error: string } {
  const cleanName = params.username.trim();
  const lockCheck = sharedRateLimiter.checkLoginLockout(cleanName);
  if (lockCheck.locked) {
    return {
      ok: false,
      error: `Juda ko‘p noto‘g‘ri urinish. ${Math.ceil(lockCheck.retryAfterSec / 60)} daqiqadan keyin urinib ko‘ring.`,
    };
  }

  const row = getUserByUsername(cleanName);
  if (!row || !row.password_hash) {
    sharedRateLimiter.recordLoginFailure(cleanName);
    return { ok: false, error: 'Username yoki parol noto‘g‘ri.' };
  }
  if (isUserCurrentlyBanned(row)) {
    const untilText = row.banned_until
      ? ` (${new Date(row.banned_until).toLocaleString('uz-UZ')} gacha)`
      : '';
    return {
      ok: false,
      error: `Hisobingiz administrator tomonidan bloklangan${untilText}.${row.ban_reason ? ` Sabab: ${row.ban_reason}` : ''}`,
    };
  }
  if (!verifyPassword(params.password, row.password_hash)) {
    const failRes = sharedRateLimiter.recordLoginFailure(cleanName);
    if (failRes.locked) {
      return {
        ok: false,
        error: '5 marta noto‘g‘ri parol kiritildi. Hisob 10 daqiqaga cheklandi.',
      };
    }
    return { ok: false, error: 'Username yoki parol noto‘g‘ri.' };
  }

  sharedRateLimiter.clearLoginFailures(cleanName);
  const token = createUserSession(row.id);
  return { ok: true, user: mapUserRow(row), token };
}

export function changeUserPassword(params: {
  userId: string;
  currentPassword: string;
  newPassword: string;
}): { ok: true } | { ok: false; error: string } {
  const user = getUserById(params.userId);
  if (!user) return { ok: false, error: 'Foydalanuvchi topilmadi.' };
  if (params.newPassword.length < 6 || params.newPassword.length > 100) {
    return { ok: false, error: 'Yangi parol kamida 6 ta belgi bo‘lishi kerak.' };
  }
  if (user.password_hash) {
    if (!verifyPassword(params.currentPassword, user.password_hash)) {
      return { ok: false, error: 'Amaldagi parol noto‘g‘ri.' };
    }
  }
  db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
    hashPassword(params.newPassword),
    params.userId
  );
  createNotification(
    params.userId,
    'info',
    'Parol yangilandi',
    'Hisobingiz paroli muvaffaqiyatli o‘zgartirildi.'
  );
  return { ok: true };
}

export function issuePasswordResetCodeForUser(userId: string): string {
  const code = String(crypto.randomInt(100000, 999999));
  const tokenHash = hashToken(`${userId}:${code}`);
  const expiresAt = Date.now() + RESET_TTL_MS;
  db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(userId);
  db.prepare(
    'INSERT INTO password_resets (token_hash, user_id, expires_at, used_at) VALUES (?, ?, ?, NULL)'
  ).run(tokenHash, userId, expiresAt);
  return code;
}

export async function requestPasswordReset(identifier: string): Promise<{
  ok: boolean;
  deliveryMethod: 'email' | 'unconfigured';
  message: string;
}> {
  const clean = identifier.trim();
  const user = clean.includes('@') ? getUserByEmail(clean) : getUserByUsername(clean);
  const resendKey = process.env.RESEND_API_KEY?.trim();

  if (!resendKey) {
    return {
      ok: true,
      deliveryMethod: 'unconfigured',
      message:
        'Serverda avtomatik email yuborish xizmati (RESEND_API_KEY) sozlanmagan. Parolni tiklash uchun administratorga murojaat qilib bir martalik kod oling.',
    };
  }

  if (!user || !user.email) {
    // Do not reveal account existence over email lookup
    return {
      ok: true,
      deliveryMethod: 'email',
      message:
        'Agar hisobga tiklash email manzili biriktirilgan bo‘lsa, tasdiqlash kodi yuborildi.',
    };
  }

  const code = issuePasswordResetCodeForUser(user.id);
  const fromAddr = process.env.RESEND_FROM_EMAIL?.trim() || 'Qora Shahar <noreply@resend.dev>';

  try {
    const resp = await fetch('https://api.resend.com/emails', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${resendKey}`,
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        from: fromAddr,
        to: [user.email],
        subject: 'Qora Shahar — Parolni tiklash kodi',
        text: `Salom, ${user.display_name || user.username}!\n\nParolni tiklash uchun bir martalik kodingiz: ${code}\nKod 15 daqiqa amal qiladi.`,
      }),
    });
    if (!resp.ok) {
      return {
        ok: false,
        deliveryMethod: 'email',
        message: 'Email yuborish xizmatida vaqtinchalik xatolik yuz berdi.',
      };
    }
    return {
      ok: true,
      deliveryMethod: 'email',
      message: 'Tiklash kodi ro‘yxatdagi email manzilingizga yuborildi.',
    };
  } catch {
    return {
      ok: false,
      deliveryMethod: 'email',
      message: 'Email xizmati bilan ulanib bo‘lmadi.',
    };
  }
}

export function confirmPasswordReset(params: {
  username: string;
  code: string;
  newPassword: string;
}): { ok: true } | { ok: false; error: string } {
  const cleanName = params.username.trim();
  const user = cleanName.includes('@') ? getUserByEmail(cleanName) : getUserByUsername(cleanName);
  if (!user) {
    return { ok: false, error: 'Tiklash kodi noto‘g‘ri yoki muddati tugagan.' };
  }
  if (params.newPassword.length < 6 || params.newPassword.length > 100) {
    return { ok: false, error: 'Yangi parol kamida 6 ta belgidan iborat bo‘lishi kerak.' };
  }

  const tokenHash = hashToken(`${user.id}:${params.code.trim()}`);
  const row = db
    .prepare('SELECT token_hash, expires_at, used_at FROM password_resets WHERE token_hash = ? AND user_id = ?')
    .get(tokenHash, user.id) as
    | { token_hash: string; expires_at: number; used_at: number | null }
    | undefined;

  if (!row || row.used_at !== null || Date.now() > row.expires_at) {
    return { ok: false, error: 'Tiklash kodi noto‘g‘ri yoki muddati tugagan.' };
  }

  db.transaction(() => {
    db.prepare('UPDATE users SET password_hash = ? WHERE id = ?').run(
      hashPassword(params.newPassword),
      user.id
    );
    db.prepare('UPDATE password_resets SET used_at = ? WHERE token_hash = ?').run(
      Date.now(),
      row.token_hash
    );
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(user.id);
  })();

  createNotification(
    user.id,
    'warning',
    'Parol tiklandi',
    'Hisob paroli tiklash kodi orqali yangilandi va barcha eski sessiyalar yopildi.'
  );
  return { ok: true };
}

export function saveCustomAvatarUpload(
  userId: string,
  dataUrl: string
): { ok: true; user: UserProfile } | { ok: false; error: string } {
  const match = /^data:image\/(png|jpeg|jpg|webp);base64,([A-Za-z0-9+/=]+)$/.exec(dataUrl.trim());
  if (!match) {
    return {
      ok: false,
      error: 'Faqat PNG, JPEG yoki WEBP rasm yuklash mumkin.',
    };
  }

  const buffer = Buffer.from(match[2], 'base64');
  if (buffer.length < 32 || buffer.length > 260 * 1024) {
    return {
      ok: false,
      error: 'Rasm hajmi 250 KB dan oshmasligi kerak.',
    };
  }

  // Magic-byte validation to block disguised payloads
  let ext: 'png' | 'jpg' | 'webp' | null = null;
  if (
    buffer[0] === 0x89 &&
    buffer[1] === 0x50 &&
    buffer[2] === 0x4e &&
    buffer[3] === 0x47
  ) {
    ext = 'png';
  } else if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) {
    ext = 'jpg';
  } else if (
    buffer.subarray(0, 4).toString('ascii') === 'RIFF' &&
    buffer.subarray(8, 12).toString('ascii') === 'WEBP'
  ) {
    ext = 'webp';
  }

  if (!ext) {
    return { ok: false, error: 'Rasm fayli haqiqiy PNG/JPEG/WEBP formatida emas.' };
  }

  const current = getUserById(userId);
  if (!current) return { ok: false, error: 'Foydalanuvchi topilmadi.' };

  const fileName = `${crypto.randomUUID()}.${ext}`;
  const resolved = path.resolve(AVATARS_DIR, fileName);
  if (!resolved.startsWith(AVATARS_DIR + path.sep)) {
    return { ok: false, error: 'Rasm manzili xavfsizlik tekshiruvidan o‘tmadi.' };
  }

  fs.writeFileSync(resolved, buffer);
  const avatarMime =
    ext === 'png' ? 'image/png' : ext === 'webp' ? 'image/webp' : 'image/jpeg';
  saveStoredAsset(`avatars/${fileName}`, avatarMime, buffer);

  // Clean up previous custom upload if it existed
  if (current.avatar_url && current.avatar_url.startsWith('/api/avatars/')) {
    const oldFile = path.basename(current.avatar_url);
    const oldResolved = path.resolve(AVATARS_DIR, oldFile);
    if (oldResolved.startsWith(AVATARS_DIR + path.sep) && fs.existsSync(oldResolved)) {
      fs.unlinkSync(oldResolved);
    }
    deleteStoredAsset(`avatars/${oldFile}`);
  }

  const updated = updateUserProfileInfo(userId, { avatarUrl: `/api/avatars/${fileName}` });
  if (!updated) return { ok: false, error: 'Profil yangilanmadi.' };
  return { ok: true, user: updated };
}

export interface VerifiedTelegramUser {
  id: number;
  first_name?: string;
  last_name?: string;
  username?: string;
  photo_url?: string;
  language_code?: string;
}

export function sanitizeTelegramPhotoUrl(raw: unknown): string | null {
  if (typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || trimmed.length > 512) return null;
  if (trimmed.startsWith('/api/avatars/')) {
    return /^\/api\/avatars\/[a-f0-9-]+\.(png|jpg|webp)$/i.test(trimmed) ? trimmed : null;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'https:') return null;
    // Never store or leak a Telegram Bot API file URL containing a bot token
    if (
      parsed.hostname.toLowerCase() === 'api.telegram.org' &&
      parsed.pathname.toLowerCase().includes('/file/bot')
    ) {
      return null;
    }
    return parsed.toString();
  } catch {
    return null;
  }
}

export function verifyWebhookSecret(
  receivedSecret: string | undefined | null,
  expectedSecret: string | undefined | null
): boolean {
  const expected = expectedSecret?.trim() || '';
  const received = typeof receivedSecret === 'string' ? receivedSecret.trim() : '';
  if (!expected || !received) return false;
  const a = Buffer.from(received);
  const b = Buffer.from(expected);
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

export function verifyTelegramInitData(
  initData: string,
  botToken: string,
  maxAgeSeconds = 86400
): { valid: boolean; telegramUser?: VerifiedTelegramUser; authDate?: number; error?: string } {
  if (typeof initData !== 'string' || !initData || initData.length > 16384 || !botToken) {
    return { valid: false, error: 'Telegram initData noto‘g‘ri.' };
  }

  const params = new URLSearchParams(initData);
  const hash = params.get('hash');
  if (!hash || !/^[0-9a-fA-F]{64}$/.test(hash)) {
    return { valid: false, error: 'Telegram imzosi topilmadi yoki noto‘g‘ri formatda.' };
  }

  params.delete('hash');
  const entries = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');

  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const computedHash = crypto
    .createHmac('sha256', secretKey)
    .update(dataCheckString)
    .digest('hex');

  const hashBuf = Buffer.from(hash, 'hex');
  const computedBuf = Buffer.from(computedHash, 'hex');
  if (hashBuf.length !== computedBuf.length || !crypto.timingSafeEqual(hashBuf, computedBuf)) {
    return { valid: false, error: 'Telegram imzosi tasdiqlanmadi.' };
  }

  const authDateRaw = params.get('auth_date');
  const authDate = Number(authDateRaw);
  const nowSec = Math.floor(Date.now() / 1000);
  if (!authDateRaw || !Number.isFinite(authDate) || authDate <= 0) {
    return { valid: false, error: 'Telegram auth_date mavjud emas.' };
  }
  if (nowSec - authDate > maxAgeSeconds) {
    return { valid: false, error: 'Telegram sessiya ma’lumotining muddati tugagan.' };
  }
  if (authDate - nowSec > 300) {
    return { valid: false, error: 'Telegram auth_date noto‘g‘ri.' };
  }

  const userJson = params.get('user');
  if (!userJson) {
    return { valid: false, error: 'Telegram foydalanuvchi ma’lumoti topilmadi.' };
  }

  try {
    const parsed = JSON.parse(userJson);
    if (!parsed || typeof parsed.id !== 'number' || !Number.isSafeInteger(parsed.id) || parsed.id <= 0) {
      return { valid: false, error: 'Telegram foydalanuvchi ID noto‘g‘ri.' };
    }
    const safeUser: VerifiedTelegramUser = {
      id: parsed.id,
      first_name:
        typeof parsed.first_name === 'string' ? parsed.first_name.trim().slice(0, 64) : undefined,
      last_name:
        typeof parsed.last_name === 'string' ? parsed.last_name.trim().slice(0, 64) : undefined,
      username:
        typeof parsed.username === 'string' ? parsed.username.trim().slice(0, 32) : undefined,
      photo_url: sanitizeTelegramPhotoUrl(parsed.photo_url) ?? undefined,
      language_code:
        typeof parsed.language_code === 'string'
          ? parsed.language_code.trim().slice(0, 12)
          : undefined,
    };
    return { valid: true, telegramUser: safeUser, authDate };
  } catch {
    return { valid: false, error: 'Telegram foydalanuvchi JSON noto‘g‘ri.' };
  }
}

function generateUniqueGameUsername(): string {
  return generateRandomGameUsername((candidate) => Boolean(getUserByUsername(candidate)));
}

export function isTelegramIdInAdminAllowlist(telegramId: string): boolean {
  const clean = telegramId.trim();
  if (!clean) return false;
  return getAllAdminTelegramIds().includes(clean);
}

export function upsertTelegramProfileAtomic(
  tgUser: VerifiedTelegramUser,
  options: {
    markLogin?: boolean;
    localAvatarPath?: string | null;
    referralCode?: string | null;
    clientIpHash?: string | null;
  } = {}
): { user: DbUserRow; isNewAccount: boolean; referralOutcome?: ReferralApplyResult | null } {
  const tgId = String(tgUser.id).trim();
  if (!tgId || !/^\d+$/.test(tgId)) {
    throw new Error('Noto‘g‘ri Telegram foydalanuvchi ID.');
  }
  const now = new Date().toISOString();
  const safePhotoUrl = sanitizeTelegramPhotoUrl(
    options.localAvatarPath ?? tgUser.photo_url ?? null
  );

  const tx = db.transaction((): { user: DbUserRow; isNewAccount: boolean } => {
    const existing = getUserByTelegramId(tgId);
    if (existing) {
      const nextFirstName =
        tgUser.first_name !== undefined ? tgUser.first_name : existing.first_name;
      const nextLastName = tgUser.last_name !== undefined ? tgUser.last_name : existing.last_name;
      const nextTgUsername =
        tgUser.username !== undefined ? tgUser.username : existing.telegram_username;
      const nextLang =
        tgUser.language_code !== undefined ? tgUser.language_code : existing.language_code;

      const hasCustomLocalUpload =
        Boolean(existing.avatar_url) &&
        existing.avatar_url!.startsWith('/api/avatars/') &&
        !options.localAvatarPath;

      const nextTgPhotoUrl = safePhotoUrl ?? existing.telegram_photo_url;
      let nextAvatarUrl = existing.avatar_url;
      if (!hasCustomLocalUpload) {
        if (options.localAvatarPath) {
          nextAvatarUrl = options.localAvatarPath;
        } else if (safePhotoUrl) {
          // Update avatar only if currently empty or mirroring previous Telegram photo URL
          if (!existing.avatar_url || existing.avatar_url === existing.telegram_photo_url) {
            nextAvatarUrl = safePhotoUrl;
          }
        }
      }

      const allowlistAdmin = isTelegramIdInAdminAllowlist(tgId);
      const nextRole: 'user' | 'admin' = allowlistAdmin ? 'admin' : existing.role;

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

      return { user: getUserById(existing.id)!, isNewAccount: false };
    }

    const username = generateUniqueGameUsername();
    const displayName = username;
    const id = crypto.randomUUID();
    const isFirstUser = countUsers() === 0;
    const role: 'user' | 'admin' =
      isFirstUser || isTelegramIdInAdminAllowlist(tgId) ? 'admin' : 'user';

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
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    ).run(crypto.randomUUID(), id, 50, 'Boshlang‘ich xush kelibsiz bonusi (Telegram)', now);

    createNotification(
      id,
      'info',
      'Qora Shaharga xush kelibsiz!',
      'Telegram orqali hisobingiz yaratildi. Sizga 3 ta bepul o‘yin va 50 🚬 boshlang‘ich zaxira taqdim etildi.'
    );

    return { user: getUserById(id)!, isNewAccount: true };
  });

  try {
    const res = tx.immediate();
    if (res.isNewAccount && options.referralCode) {
      const referralOutcome = applyReferralOnNewUser({
        newUserId: res.user.id,
        referralCode: options.referralCode,
        ipHash: options.clientIpHash ?? null,
      });
      return {
        user: getUserById(res.user.id) ?? res.user,
        isNewAccount: true,
        referralOutcome,
      };
    }
    return { ...res, referralOutcome: null };
  } catch (err) {
    // Defense-in-depth if another process/connection inserted the same telegram_id concurrently
    const message = err instanceof Error ? err.message : '';
    if (/UNIQUE constraint/i.test(message)) {
      const existing = getUserByTelegramId(tgId);
      if (existing) {
        return { user: existing, isNewAccount: false, referralOutcome: null };
      }
    }
    throw err;
  }
}

export function authenticateTelegramUser(
  initData: string,
  options: {
    botToken?: string;
    maxAgeSeconds?: number;
    referralCode?: string | null;
    clientIpHash?: string | null;
  } = {}
):
  | {
      ok: true;
      user: UserProfile;
      token: string;
      isNewAccount: boolean;
      referralOutcome?: ReferralApplyResult | null;
    }
  | { ok: false; error: string } {
  const botToken = options.botToken?.trim() ?? process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      ok: false,
      error: 'Serverda TELEGRAM_BOT_TOKEN sozlanmagan. Oddiy kirishdan foydalaning.',
    };
  }

  const verified = verifyTelegramInitData(initData, botToken, options.maxAgeSeconds ?? 86400);
  if (!verified.valid || !verified.telegramUser) {
    return { ok: false, error: verified.error || 'Telegram imzosi tasdiqlanmadi.' };
  }

  const { user: row, isNewAccount, referralOutcome } = upsertTelegramProfileAtomic(
    verified.telegramUser,
    {
      markLogin: true,
      referralCode: options.referralCode ?? null,
      clientIpHash: options.clientIpHash ?? null,
    }
  );

  if (isUserCurrentlyBanned(row)) {
    return {
      ok: false,
      error: row.ban_reason
        ? `Hisobingiz bloklangan. Sabab: ${row.ban_reason}`
        : 'Hisobingiz bloklangan.',
    };
  }

  const token = createUserSession(row.id);
  return { ok: true, user: mapUserRow(row), token, isNewAccount, referralOutcome };
}

export function linkTelegramAccount(
  userId: string,
  initData: string,
  options: { botToken?: string; maxAgeSeconds?: number } = {}
): { ok: true; user: UserProfile } | { ok: false; error: string } {
  const botToken = options.botToken?.trim() ?? process.env.TELEGRAM_BOT_TOKEN?.trim();
  if (!botToken) {
    return {
      ok: false,
      error: 'Serverda TELEGRAM_BOT_TOKEN sozlanmagan.',
    };
  }
  const verified = verifyTelegramInitData(initData, botToken, options.maxAgeSeconds ?? 86400);
  if (!verified.valid || !verified.telegramUser) {
    return { ok: false, error: verified.error || 'Telegram imzosi tasdiqlanmadi.' };
  }

  const tgUser = verified.telegramUser;
  const tgId = String(tgUser.id).trim();
  if (!tgId || !/^\d+$/.test(tgId)) {
    return { ok: false, error: 'Telegram foydalanuvchi ID noto‘g‘ri.' };
  }
  const safePhotoUrl = sanitizeTelegramPhotoUrl(tgUser.photo_url ?? null);
  const now = new Date().toISOString();

  const tx = db.transaction((): { ok: true; user: UserProfile } | { ok: false; error: string } => {
    const current = getUserById(userId);
    if (!current) {
      return { ok: false, error: 'Foydalanuvchi topilmadi.' };
    }
    if (current.telegram_id && current.telegram_id !== tgId) {
      return {
        ok: false,
        error: 'Bu hisob allaqachon boshqa Telegram ID bilan bog‘langan.',
      };
    }

    const existing = getUserByTelegramId(tgId);
    if (existing && existing.id !== userId) {
      return {
        ok: false,
        error: 'Bu Telegram hisobi boshqa foydalanuvchiga ulangan.',
      };
    }

    const nextAvatarUrl =
      current.avatar_url && current.avatar_url.startsWith('/api/avatars/')
        ? current.avatar_url
        : current.avatar_url || safePhotoUrl;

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

    const updated = getUserById(userId)!;
    return { ok: true, user: mapUserRow(updated) };
  });

  return tx.immediate();
}

export function canClaimAdmin(): { envConfigured: boolean; claimed: boolean } {
  const envPass = process.env.ADMIN_PASSCODE?.trim();
  const claimedHash = getAppConfig('admin_passcode_hash');
  return {
    envConfigured: Boolean(envPass),
    claimed: Boolean(claimedHash),
  };
}

export function verifyOrClaimAdmin(
  userId: string,
  passcode: string
): { ok: true; user: UserProfile } | { ok: false; error: string } {
  if (!passcode || passcode.length < 4) {
    return { ok: false, error: 'Admin kodi kamida 4 ta belgidan iborat bo‘lishi kerak.' };
  }

  const envPass = process.env.ADMIN_PASSCODE?.trim();
  if (envPass) {
    const a = Buffer.from(passcode);
    const b = Buffer.from(envPass);
    if (a.length !== b.length || !crypto.timingSafeEqual(a, b)) {
      return { ok: false, error: 'Admin kodi noto‘g‘ri.' };
    }
  } else {
    const storedHash = getAppConfig('admin_passcode_hash');
    if (!storedHash) {
      setAppConfig('admin_passcode_hash', hashPassword(passcode));
    } else if (!verifyPassword(passcode, storedHash)) {
      return { ok: false, error: 'Admin kodi noto‘g‘ri.' };
    }
  }

  db.prepare("UPDATE users SET role = 'admin' WHERE id = ?").run(userId);
  const updated = getUserById(userId);
  if (!updated) return { ok: false, error: 'Foydalanuvchi topilmadi.' };
  return { ok: true, user: mapUserRow(updated) };
}
