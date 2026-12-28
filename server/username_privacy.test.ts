import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { describe, it } from 'node:test';
import { authenticateTelegramUser } from './auth';
import {
  changeUserUsernameAtomic,
  db,
  getUserById,
  mapAdminUserRow,
  mapUserRow,
} from './db';
import {
  canActorViewTelegramPii,
  generateRandomGameUsername,
  isAutoGameUsername,
  validateCustomUsername,
} from './usernameRules';

const TEST_BOT_TOKEN = '123456789:TEST_PRIVACY_BOT_TOKEN_0123456789';

function buildSignedInitData(userPayload: Record<string, unknown>, botToken = TEST_BOT_TOKEN): string {
  const params = new URLSearchParams();
  params.set('auth_date', String(Math.floor(Date.now() / 1000)));
  params.set('query_id', `AAH_${crypto.randomBytes(4).toString('hex')}`);
  params.set('user', JSON.stringify(userPayload));
  const dataCheckString = Array.from(params.entries())
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([k, v]) => `${k}=${v}`)
    .join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(botToken).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function cleanupUsers(userIds: string[]): void {
  for (const id of userIds) {
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM heart_transactions WHERE user_id = ?').run(id);
    db.prepare('DELETE FROM users WHERE id = ?').run(id);
  }
}

describe('username rules & Telegram privacy', () => {
  it('validates custom username rules (3–20 chars, Latin letters, digits, underscore)', () => {
    assert.equal(validateCustomUsername('user_583921').ok, true);
    assert.equal(validateCustomUsername('AbC_123').ok, true);
    assert.equal(validateCustomUsername('abc').ok, true);
    assert.equal(validateCustomUsername('a'.repeat(20)).ok, true);

    assert.equal(validateCustomUsername('ab').ok, false);
    assert.equal(validateCustomUsername('a'.repeat(21)).ok, false);
    assert.equal(validateCustomUsername('ali valiyev').ok, false);
    assert.equal(validateCustomUsername('o‘yinchi').ok, false);
    assert.equal(validateCustomUsername('игрок_1').ok, false);
    assert.equal(validateCustomUsername('user-name').ok, false);
    assert.equal(validateCustomUsername('user@name').ok, false);
    const normalized = validateCustomUsername('@username');
    assert.equal(normalized.ok, true);
    if (normalized.ok) assert.equal(normalized.username, 'username');
    assert.equal(validateCustomUsername('').ok, false);
  });

  it('generates unique user_{random_id} usernames and avoids collisions', () => {
    const taken = new Set<string>();
    for (let i = 0; i < 20; i++) {
      const next = generateRandomGameUsername((candidate) => taken.has(candidate.toLowerCase()));
      assert.equal(isAutoGameUsername(next), true);
      assert.match(next, /^user_\d{6,10}$/);
      assert.equal(taken.has(next.toLowerCase()), false);
      taken.add(next.toLowerCase());
    }
  });

  it('restricts Telegram PII visibility to explicit SUPER_ADMIN_TELEGRAM_IDS', () => {
    const prev = process.env.SUPER_ADMIN_TELEGRAM_IDS;
    try {
      delete process.env.SUPER_ADMIN_TELEGRAM_IDS;
      assert.equal(canActorViewTelegramPii({ role: 'admin', telegramId: '111222' }), false);

      process.env.SUPER_ADMIN_TELEGRAM_IDS = '111222, 333444';
      assert.equal(canActorViewTelegramPii({ role: 'admin', telegramId: '111222' }), true);
      assert.equal(canActorViewTelegramPii({ role: 'admin', telegramId: '999888' }), false);
      assert.equal(canActorViewTelegramPii({ role: 'user', telegramId: '111222' }), false);
      assert.equal(canActorViewTelegramPii({ role: 'admin', telegramId: null }), false);
    } finally {
      if (prev === undefined) delete process.env.SUPER_ADMIN_TELEGRAM_IDS;
      else process.env.SUPER_ADMIN_TELEGRAM_IDS = prev;
    }
  });

  it('auto-creates random user_{id} on Telegram login, hides Telegram PII, and preserves account on re-login', () => {
    const tgId = 980_000_000 + crypto.randomInt(1, 999_999);
    const createdIds: string[] = [];
    try {
      const initData = buildSignedInitData({
        id: tgId,
        first_name: 'SecretFirst',
        last_name: 'SecretLast',
        username: `secret_tg_${tgId % 10000}`,
      });
      const first = authenticateTelegramUser(initData, { botToken: TEST_BOT_TOKEN });
      assert.equal(first.ok, true);
      if (!first.ok) return;
      createdIds.push(first.user.id);

      assert.equal(first.isNewAccount, true);
      assert.match(first.user.username, /^user_\d{6,10}$/);
      assert.equal(first.user.displayName, first.user.username);
      assert.equal(first.user.username.toLowerCase().includes('secret'), false);
      assert.equal(first.user.telegramLinked, true);
      assert.equal('telegramUsername' in first.user, false);
      assert.equal('firstName' in first.user, false);
      assert.equal('lastName' in first.user, false);
      assert.equal('telegramPhotoUrl' in first.user, false);

      // Update stats and hearts, then log in again
      db.prepare('UPDATE users SET hearts = 222, exp = 150, wins = 3 WHERE id = ?').run(first.user.id);
      const second = authenticateTelegramUser(initData, { botToken: TEST_BOT_TOKEN });
      assert.equal(second.ok, true);
      if (!second.ok) return;
      assert.equal(second.isNewAccount, false);
      assert.equal(second.user.id, first.user.id);
      assert.equal(second.user.username, first.user.username);
      assert.equal(second.user.hearts, 222);
      assert.equal(second.user.exp, 150);
      assert.equal(second.user.wins, 3);

      // Admin row hides Telegram PII unless explicitly requested
      const rawRow = getUserById(first.user.id)!;
      const ordinaryAdminView = mapAdminUserRow(rawRow, false);
      assert.equal(ordinaryAdminView.telegramId, null);
      assert.equal(ordinaryAdminView.telegramUsername, null);
      assert.equal(ordinaryAdminView.telegramLinked, true);

      const superAdminView = mapAdminUserRow(rawRow, true);
      assert.equal(superAdminView.telegramId, String(tgId));
      assert.equal(superAdminView.telegramUsername, `secret_tg_${tgId % 10000}`);

      const publicProfile = mapUserRow(rawRow);
      assert.equal('telegramUsername' in publicProfile, false);
    } finally {
      cleanupUsers(createdIds);
    }
  });

  it('changes username atomically with case-insensitive uniqueness and preserves id/stats', () => {
    const tg1 = 981_000_000 + crypto.randomInt(1, 999_999);
    const tg2 = 982_000_000 + crypto.randomInt(1, 999_999);
    const createdIds: string[] = [];
    try {
      const a = authenticateTelegramUser(
        buildSignedInitData({ id: tg1, first_name: 'Alice' }),
        { botToken: TEST_BOT_TOKEN }
      );
      const b = authenticateTelegramUser(
        buildSignedInitData({ id: tg2, first_name: 'Bob' }),
        { botToken: TEST_BOT_TOKEN }
      );
      assert.equal(a.ok && b.ok, true);
      if (!a.ok || !b.ok) return;
      createdIds.push(a.user.id, b.user.id);

      const suffix = crypto.randomInt(1000, 9999);
      const desired = `MafiaPro_${suffix}`;
      db.prepare('UPDATE users SET hearts = 175, exp = 90 WHERE id = ?').run(a.user.id);

      const rename = changeUserUsernameAtomic(a.user.id, desired);
      assert.equal(rename.ok, true);
      if (!rename.ok) return;
      assert.equal(rename.user.id, a.user.id);
      assert.equal(rename.user.username, desired);
      assert.equal(rename.user.displayName, desired);
      assert.equal(rename.user.hearts, 175);
      assert.equal(rename.user.exp, 90);

      // Duplicate (case-insensitive) rejected for another user
      const dup = changeUserUsernameAtomic(b.user.id, desired.toLowerCase());
      assert.equal(dup.ok, false);
      if (!dup.ok) {
        assert.match(dup.error.toLowerCase(), /band/);
      }

      // Invalid format rejected
      const bad = changeUserUsernameAtomic(b.user.id, 'bad name!');
      assert.equal(bad.ok, false);
    } finally {
      cleanupUsers(createdIds);
    }
  });
});
