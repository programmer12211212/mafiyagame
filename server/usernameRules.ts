import crypto from 'node:crypto';

export const USERNAME_MIN_LEN = 3;
export const USERNAME_MAX_LEN = 20;
export const USERNAME_REGEX = /^[a-zA-Z0-9_]+$/;
export const AUTO_USERNAME_REGEX = /^user_\d{6,10}$/i;

export function isAutoGameUsername(username: string): boolean {
  return AUTO_USERNAME_REGEX.test(username.trim());
}

export function validateCustomUsername(
  raw: unknown
): { ok: true; username: string } | { ok: false; error: string } {
  if (typeof raw !== 'string') {
    return { ok: false, error: 'Username matn ko‘rinishida bo‘lishi kerak.' };
  }
  const trimmed = raw.trim().replace(/^@+/, '');
  if (trimmed.length < USERNAME_MIN_LEN || trimmed.length > USERNAME_MAX_LEN) {
    return {
      ok: false,
      error: `Username ${USERNAME_MIN_LEN}–${USERNAME_MAX_LEN} ta belgidan iborat bo‘lishi kerak.`,
    };
  }
  if (!USERNAME_REGEX.test(trimmed)) {
    return {
      ok: false,
      error: 'Faqat lotin harflari (a–z), raqamlar (0–9) va pastki chiziq (_) ruxsat etiladi.',
    };
  }
  return { ok: true, username: trimmed };
}

export function generateRandomGameUsername(exists: (candidate: string) => boolean): string {
  // 6-digit random IDs first (user_100000 .. user_999999)
  for (let i = 0; i < 64; i++) {
    const candidate = `user_${crypto.randomInt(100_000, 1_000_000)}`;
    if (!exists(candidate)) return candidate;
  }
  // Expand to 7–9 digits if the 6-digit space becomes crowded
  for (let digits = 7; digits <= 9; digits++) {
    const min = 10 ** (digits - 1);
    const max = 10 ** digits;
    for (let i = 0; i < 64; i++) {
      const candidate = `user_${crypto.randomInt(min, max)}`;
      if (!exists(candidate)) return candidate;
    }
  }
  // Deterministic cryptographically strong fallback within 20 chars
  return `user_${crypto.randomInt(1_000_000_000, 9_999_999_999)}`;
}

export function parseNumericIdList(raw: string | null | undefined): string[] {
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

export function canActorViewTelegramPii(actor: {
  role?: 'user' | 'admin';
  telegramId?: string | null;
}): boolean {
  if (actor.role !== 'admin') return false;
  const superRaw = process.env.SUPER_ADMIN_TELEGRAM_IDS?.trim();
  const superIds = parseNumericIdList(superRaw);
  if (superIds.length === 0) {
    // Ordinary admins do not see raw Telegram PII unless explicitly authorized
    return false;
  }
  const actorTg = typeof actor.telegramId === 'string' ? actor.telegramId.trim() : '';
  return Boolean(actorTg && superIds.includes(actorTg));
}
