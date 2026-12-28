import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import type { Request, Response } from 'express';
import {
  authenticateTelegramUser,
  createUserSession,
  linkTelegramAccount,
  registerUser,
  resolveSessionUser,
  sanitizeTelegramPhotoUrl,
  verifyTelegramInitData,
  verifyWebhookSecret,
} from './auth';
import { db, getUserByTelegramId } from './db';
import {
  createTelegramWebhookHandler,
  isPrivateAiStudioDevUrl,
  validateTelegramWebAppUrl,
} from './telegramBot';
import {
  buildAdminHeartOrderMessage,
  buildAdminHeartOrderTelegramUrl,
  sanitizeTelegramUsername,
} from '../src/utils/telegram';

const TEST_BOT_TOKEN = '999999:TEST_ONLY_NON_REAL_TOKEN_FOR_UNIT_TESTS';

function buildSignedInitData(
  user: Record<string, unknown>,
  options: { botToken?: string; authDate?: number; extra?: Record<string, string> } = {}
): string {
  const token = options.botToken ?? TEST_BOT_TOKEN;
  const authDate = options.authDate ?? Math.floor(Date.now() / 1000);
  const params = new URLSearchParams({
    auth_date: String(authDate),
    user: JSON.stringify(user),
    ...(options.extra ?? {}),
  });

  const entries = Array.from(params.entries()).sort(([a], [b]) => a.localeCompare(b));
  const dataCheckString = entries.map(([k, v]) => `${k}=${v}`).join('\n');
  const secretKey = crypto.createHmac('sha256', 'WebAppData').update(token).digest();
  const hash = crypto.createHmac('sha256', secretKey).update(dataCheckString).digest('hex');
  params.set('hash', hash);
  return params.toString();
}

function cleanupTelegramTestUsers(tgIds: number[], userIds: string[] = []): void {
  const ids = new Set<string>(userIds);
  for (const tgId of tgIds) {
    const row = getUserByTelegramId(String(tgId));
    if (row) ids.add(row.id);
  }
  for (const userId of ids) {
    db.prepare('DELETE FROM heart_transactions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
    db.prepare('DELETE FROM users WHERE id = ?').run(userId);
  }
}

function createMockRes() {
  let statusCode = 200;
  let body: unknown = null;
  const res = {
    status(code: number) {
      statusCode = code;
      return res;
    },
    json(payload: unknown) {
      body = payload;
      return res;
    },
  } as unknown as Response;
  return {
    res,
    getStatus: () => statusCode,
    getBody: () => body,
  };
}

test('1-2. First-time Telegram login verifies initData and auto-creates full account', () => {
  const tgId = 910_000_000 + crypto.randomInt(1, 999_999);
  try {
    const initData = buildSignedInitData({
      id: tgId,
      first_name: 'Sardor',
      last_name: 'Karimov',
      username: `sardor_${tgId % 10000}`,
      photo_url: 'https://t.me/i/userpic/320/sardor.jpg',
      language_code: 'uz',
    });

    const result = authenticateTelegramUser(initData, { botToken: TEST_BOT_TOKEN });
    assert.equal(result.ok, true);
    if (!result.ok) return;

    assert.equal(result.isNewAccount, true);
    assert.equal(result.user.telegramId, String(tgId));
    assert.equal(result.user.telegramLinked, true);
    assert.match(result.user.username, /^user_\d{6,10}$/);
    assert.equal(result.user.displayName, result.user.username);
    assert.equal('firstName' in result.user, false);
    assert.equal('lastName' in result.user, false);
    assert.equal('telegramUsername' in result.user, false);
    assert.equal('telegramPhotoUrl' in result.user, false);
    assert.equal(result.user.avatarUrl, 'https://t.me/i/userpic/320/sardor.jpg');
    assert.equal(result.user.languageCode, 'uz');
    assert.equal(result.user.hearts, 50);
    assert.equal(result.user.freeGamesLeft, 3);
    assert.ok(result.user.lastLoginAt);
    assert.ok(result.token.length >= 32);

    // Session token resolves properly (and raw initData is NOT the session token)
    assert.notEqual(result.token, initData);
    assert.equal(resolveSessionUser(result.token)?.id, result.user.id);
    assert.equal(resolveSessionUser(initData), null);
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('3-4. Second login returns exact same account, preserves stats/hearts, and creates no duplicate', () => {
  const tgId = 920_000_000 + crypto.randomInt(1, 999_999);
  try {
    const init1 = buildSignedInitData({
      id: tgId,
      first_name: 'Dilnoza',
      username: `dilnoza_${tgId % 10000}`,
      language_code: 'uz',
    });
    const first = authenticateTelegramUser(init1, { botToken: TEST_BOT_TOKEN });
    assert.equal(first.ok, true);
    if (!first.ok) return;

    // Simulate earned hearts, rating, and games played
    db.prepare(
      'UPDATE users SET hearts = 340, rating = 1280, games_played = 7, wins = 5, losses = 2 WHERE id = ?'
    ).run(first.user.id);

    const init2 = buildSignedInitData({
      id: tgId,
      first_name: 'Dilnoza',
      username: `dilnoza_${tgId % 10000}`,
      language_code: 'uz',
    });
    const second = authenticateTelegramUser(init2, { botToken: TEST_BOT_TOKEN });
    assert.equal(second.ok, true);
    if (!second.ok) return;

    assert.equal(second.isNewAccount, false);
    assert.equal(second.user.id, first.user.id);
    assert.equal(second.user.hearts, 340);
    assert.equal(second.user.rating, 1280);
    assert.equal(second.user.gamesPlayed, 7);
    assert.equal(second.user.wins, 5);
    assert.equal(second.user.losses, 2);

    const count = (
      db.prepare('SELECT COUNT(*) as c FROM users WHERE telegram_id = ?').get(String(tgId)) as {
        c: number;
      }
    ).c;
    assert.equal(count, 1);
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('5. Telegram username and avatar changes sync on next verified authentication', () => {
  const tgId = 930_000_000 + crypto.randomInt(1, 999_999);
  try {
    const first = authenticateTelegramUser(
      buildSignedInitData({
        id: tgId,
        first_name: 'Jasur',
        username: `jasur_old_${tgId % 1000}`,
        photo_url: 'https://t.me/i/userpic/320/old.jpg',
      }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(first.ok, true);
    if (!first.ok) return;

    const second = authenticateTelegramUser(
      buildSignedInitData({
        id: tgId,
        first_name: 'Jasur',
        username: `jasur_new_${tgId % 1000}`,
        photo_url: 'https://t.me/i/userpic/320/new.jpg',
      }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(second.ok, true);
    if (!second.ok) return;

    assert.equal(second.user.id, first.user.id);
    assert.equal(second.user.username, first.user.username);
    assert.equal('telegramUsername' in second.user, false);
    assert.equal('telegramPhotoUrl' in second.user, false);
    assert.equal(second.user.avatarUrl, 'https://t.me/i/userpic/320/new.jpg');
    const row = db
      .prepare('SELECT telegram_username, telegram_photo_url FROM users WHERE id = ?')
      .get(first.user.id) as { telegram_username: string | null; telegram_photo_url: string | null };
    assert.equal(row.telegram_username, `jasur_new_${tgId % 1000}`);
    assert.equal(row.telegram_photo_url, 'https://t.me/i/userpic/320/new.jpg');
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('6. Missing or unsafe profile photo never blocks registration and falls back cleanly', () => {
  const tgId = 940_000_000 + crypto.randomInt(1, 999_999);
  try {
    assert.equal(sanitizeTelegramPhotoUrl('javascript:alert(1)'), null);
    assert.equal(sanitizeTelegramPhotoUrl('data:image/svg+xml,<svg/>'), null);
    assert.equal(sanitizeTelegramPhotoUrl('http://insecure.example/a.jpg'), null);
    assert.equal(
      sanitizeTelegramPhotoUrl('https://api.telegram.org/file/bot123:SECRET/photos/file_1.jpg'),
      null
    );

    const res = authenticateTelegramUser(
      buildSignedInitData({
        id: tgId,
        first_name: 'NoPhotoUser',
        photo_url: 'javascript:alert(1)',
      }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(res.ok, true);
    if (!res.ok) return;
    assert.equal(res.user.avatarUrl, null);
    assert.equal('telegramPhotoUrl' in res.user, false);
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('7. Tampered or fake initData hash is strictly rejected', () => {
  const valid = buildSignedInitData({ id: 950_001_001, first_name: 'Real' });
  const tampered = valid.replace('Real', 'FakeAdmin');
  assert.equal(verifyTelegramInitData(tampered, TEST_BOT_TOKEN).valid, false);
  assert.equal(
    authenticateTelegramUser(tampered, { botToken: TEST_BOT_TOKEN }).ok,
    false
  );

  // Wrong bot token signature rejected
  const wrongToken = buildSignedInitData(
    { id: 950_001_002, first_name: 'Wrong' },
    { botToken: '111111:OTHER_TOKEN' }
  );
  assert.equal(verifyTelegramInitData(wrongToken, TEST_BOT_TOKEN).valid, false);
});

test('8. Expired auth_date initData is strictly rejected', () => {
  const expiredDate = Math.floor(Date.now() / 1000) - 86400 - 120;
  const expired = buildSignedInitData(
    { id: 960_001_001, first_name: 'OldSession' },
    { authDate: expiredDate }
  );
  const res = authenticateTelegramUser(expired, { botToken: TEST_BOT_TOKEN });
  assert.equal(res.ok, false);
});

test('9. Different Telegram ID cannot access or hijack another account or merge by username', () => {
  const tgA = 970_000_000 + crypto.randomInt(1, 499_999);
  const tgB = 970_500_000 + crypto.randomInt(1, 499_999);
  const sharedName = `legacy_${crypto.randomInt(10000, 99999)}`;
  let legacyUserId = '';

  try {
    // Existing password-based account with same username must NOT be auto-merged
    const legacy = registerUser({
      displayName: 'Legacy Owner',
      username: sharedName,
      password: 'StrongPassword#1',
      avatarId: 'detective',
    });
    assert.equal(legacy.ok, true);
    if (!legacy.ok) return;
    legacyUserId = legacy.user.id;

    const tgARes = authenticateTelegramUser(
      buildSignedInitData({ id: tgA, first_name: 'User A', username: sharedName }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(tgARes.ok, true);
    if (!tgARes.ok) return;
    assert.notEqual(tgARes.user.id, legacyUserId);
    assert.equal(tgARes.user.telegramId, String(tgA));

    const tgBRes = authenticateTelegramUser(
      buildSignedInitData({ id: tgB, first_name: 'User B', username: sharedName }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(tgBRes.ok, true);
    if (!tgBRes.ok) return;
    assert.notEqual(tgBRes.user.id, tgARes.user.id);
    assert.notEqual(tgBRes.user.id, legacyUserId);

    // Trying to link tgA to legacyUserId must fail because tgA belongs to tgARes.user.id
    const linkHijack = linkTelegramAccount(
      legacyUserId,
      buildSignedInitData({ id: tgA, first_name: 'User A' }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(linkHijack.ok, false);
  } finally {
    cleanupTelegramTestUsers([tgA, tgB], legacyUserId ? [legacyUserId] : []);
  }
});

test('10. Webhook handler rejects missing, wrong, or unconfigured secret token', async () => {
  assert.equal(verifyWebhookSecret('secret123', 'secret123'), true);
  assert.equal(verifyWebhookSecret('wrong', 'secret123'), false);
  assert.equal(verifyWebhookSecret('', 'secret123'), false);
  assert.equal(verifyWebhookSecret('secret123', ''), false);

  const handlerNoSecret = createTelegramWebhookHandler(null, '');
  const mockNoSecret = createMockRes();
  await handlerNoSecret(
    { header: () => 'anything', body: { update_id: 1 } } as unknown as Request,
    mockNoSecret.res
  );
  assert.equal(mockNoSecret.getStatus(), 503);

  const handler = createTelegramWebhookHandler(null, 'expected_webhook_secret_token');
  const mockWrong = createMockRes();
  await handler(
    { header: () => 'wrong_secret_token', body: { update_id: 1 } } as unknown as Request,
    mockWrong.res
  );
  assert.equal(mockWrong.getStatus(), 401);

  const mockMissing = createMockRes();
  await handler(
    { header: () => undefined, body: { update_id: 1 } } as unknown as Request,
    mockMissing.res
  );
  assert.equal(mockMissing.getStatus(), 401);
});

test('11. Concurrent simultaneous login requests for same Telegram ID create exactly one account', async () => {
  const tgId = 980_000_000 + crypto.randomInt(1, 999_999);
  try {
    const initData = buildSignedInitData({
      id: tgId,
      first_name: 'Concurrent',
      last_name: 'Tester',
      username: `conc_${tgId % 10000}`,
    });

    const results = await Promise.all(
      Array.from({ length: 8 }, () =>
        Promise.resolve().then(() =>
          authenticateTelegramUser(initData, { botToken: TEST_BOT_TOKEN })
        )
      )
    );

    const uniqueUserIds = new Set<string>();
    let newCount = 0;
    for (const r of results) {
      assert.equal(r.ok, true);
      if (r.ok) {
        uniqueUserIds.add(r.user.id);
        if (r.isNewAccount) newCount++;
      }
    }

    assert.equal(uniqueUserIds.size, 1);
    assert.equal(newCount, 1);

    const rowCount = (
      db.prepare('SELECT COUNT(*) as c FROM users WHERE telegram_id = ?').get(String(tgId)) as {
        c: number;
      }
    ).c;
    assert.equal(rowCount, 1);
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('12. validateTelegramWebAppUrl rejects private ais-dev URLs and allows public HTTPS URLs', () => {
  assert.equal(
    isPrivateAiStudioDevUrl('https://ais-dev-abc123.asia-southeast1.run.app'),
    true
  );
  assert.equal(
    isPrivateAiStudioDevUrl('https://ais-pre-abc123.asia-southeast1.run.app'),
    false
  );
  assert.equal(isPrivateAiStudioDevUrl('https://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app/'), false);

  const devRes = validateTelegramWebAppUrl('https://ais-dev-abc123.asia-southeast1.run.app');
  assert.equal(devRes.ok, false);
  assert.equal(devRes.isAiStudioDevUrl, true);

  const httpRes = validateTelegramWebAppUrl('http://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app/');
  assert.equal(httpRes.ok, false);
  assert.equal(httpRes.isAiStudioDevUrl, false);

  const emptyRes = validateTelegramWebAppUrl('');
  assert.equal(emptyRes.ok, false);

  const preRes = validateTelegramWebAppUrl('https://ais-pre-abc123.asia-southeast1.run.app');
  assert.equal(preRes.ok, true);
  assert.equal(preRes.isAiStudioDevUrl, false);

  const prodRes = validateTelegramWebAppUrl('https://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app/');
  assert.equal(prodRes.ok, true);
});

test('13. Admin DM heart order helpers sanitize username and format pre-filled Uzbek message', () => {
  assert.equal(sanitizeTelegramUsername('@MafiaAdmin_Uz'), 'MafiaAdmin_Uz');
  assert.equal(sanitizeTelegramUsername('https://t.me/qorashahar_admin?start=1'), 'qorashahar_admin');
  assert.equal(sanitizeTelegramUsername('ab'), null);
  assert.equal(sanitizeTelegramUsername('bad name!'), null);
  assert.equal(sanitizeTelegramUsername(''), null);

  const msg = buildAdminHeartOrderMessage(120, 25000);
  assert.ok(msg.includes('120 🚬 sotib olmoqchiman'));
  assert.ok(msg.includes('25 000 so‘m'));
  assert.ok(msg.includes('men bunga roziman'));
  assert.ok(msg.includes('karta raqam bering'));

  const url = buildAdminHeartOrderTelegramUrl('@qorashahar_admin', 120, 25000);
  assert.ok(url);
  const parsed = new URL(url);
  assert.equal(parsed.origin, 'https://t.me');
  assert.equal(parsed.pathname, '/qorashahar_admin');
  assert.equal(parsed.searchParams.get('text'), msg);

  assert.equal(buildAdminHeartOrderTelegramUrl('bad!', 120, 25000), null);
});

test('14. Telegram sessions persist for 30 days so returning users stay signed in', () => {
  const tgId = 985_000_000 + crypto.randomInt(1, 999_999);
  try {
    const authRes = authenticateTelegramUser(
      buildSignedInitData({ id: tgId, first_name: 'PersistUser' }),
      { botToken: TEST_BOT_TOKEN }
    );
    assert.equal(authRes.ok, true);
    if (!authRes.ok) return;

    const sessionToken = createUserSession(authRes.user.id);
    const tokenHash = crypto.createHash('sha256').update(sessionToken).digest('hex');
    const row = db
      .prepare('SELECT expires_at FROM sessions WHERE token_hash = ?')
      .get(tokenHash) as { expires_at: number } | undefined;
    assert.ok(typeof row?.expires_at === 'number');
    const remainingDays = (row.expires_at - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(remainingDays > 29 && remainingDays <= 30.1, `Expected ~30 days, got ${remainingDays}`);
  } finally {
    cleanupTelegramTestUsers([tgId]);
  }
});

test('15. Telegram user profile, hearts, EXP, wins, losses, and rating persist across DB checkpoint and server restart', () => {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-tg-persist-'));
  const dbPath = path.join(tmpDir, 'persist.db');
  const tgId = 990_000_000 + crypto.randomInt(1, 999_999);
  const initData = buildSignedInitData({
    id: tgId,
    first_name: 'Barqaror',
    username: `persist_${tgId % 10000}`,
    language_code: 'uz',
  });

  try {
    const step1Script = `
      const { authenticateTelegramUser } = await import('./server/auth.ts');
      const { db, checkpointAndCloseDb } = await import('./server/db.ts');
      const res = authenticateTelegramUser(${JSON.stringify(initData)}, { botToken: ${JSON.stringify(TEST_BOT_TOKEN)} });
      if (!res.ok || !res.isNewAccount) throw new Error('Expected new account on first login');
      db.prepare('UPDATE users SET hearts = 420, rating = 1450, exp = 85, level = 3, games_played = 12, wins = 9, losses = 3, win_streak = 4, best_win_streak = 6 WHERE id = ?').run(res.user.id);
      checkpointAndCloseDb();
      console.log(JSON.stringify({ id: res.user.id, token: res.token }));
    `;
    const run1 = spawnSync(process.execPath, ['--import', 'tsx', '-e', step1Script], {
      cwd: process.cwd(),
      env: { ...process.env, MAFIA_DB_PATH: dbPath, TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN },
      encoding: 'utf8',
    });
    assert.equal(run1.status, 0, `Step 1 failed: ${run1.stderr || run1.stdout}`);
    const first = JSON.parse(run1.stdout.trim().split('\n').pop() || '{}') as {
      id: string;
      token: string;
    };
    assert.ok(first.id);
    assert.ok(first.token);

    const step2Script = `
      const { authenticateTelegramUser, resolveSessionUser } = await import('./server/auth.ts');
      const { db, checkpointAndCloseDb } = await import('./server/db.ts');
      const sessionUser = resolveSessionUser(${JSON.stringify(first.token)});
      const res = authenticateTelegramUser(${JSON.stringify(initData)}, { botToken: ${JSON.stringify(TEST_BOT_TOKEN)} });
      const count = db.prepare('SELECT COUNT(*) as c FROM users WHERE telegram_id = ?').get(${JSON.stringify(String(tgId))}).c;
      checkpointAndCloseDb();
      console.log(JSON.stringify({ sessionUserId: sessionUser?.id ?? null, res, count }));
    `;
    const run2 = spawnSync(process.execPath, ['--import', 'tsx', '-e', step2Script], {
      cwd: process.cwd(),
      env: { ...process.env, MAFIA_DB_PATH: dbPath, TELEGRAM_BOT_TOKEN: TEST_BOT_TOKEN },
      encoding: 'utf8',
    });
    assert.equal(run2.status, 0, `Step 2 failed: ${run2.stderr || run2.stdout}`);
    const second = JSON.parse(run2.stdout.trim().split('\n').pop() || '{}') as {
      sessionUserId: string | null;
      res: {
        ok: boolean;
        isNewAccount: boolean;
        user: {
          id: string;
          hearts: number;
          rating: number;
          exp: number;
          gamesPlayed: number;
          wins: number;
          losses: number;
          winStreak: number;
          bestWinStreak: number;
          lastLoginAt: string | null;
        };
      };
      count: number;
    };

    assert.equal(second.sessionUserId, first.id);
    assert.equal(second.res.ok, true);
    assert.equal(second.res.isNewAccount, false);
    assert.equal(second.res.user.id, first.id);
    assert.equal(second.res.user.hearts, 420);
    assert.equal(second.res.user.rating, 1450);
    assert.equal(second.res.user.exp, 85);
    assert.equal(second.res.user.gamesPlayed, 12);
    assert.equal(second.res.user.wins, 9);
    assert.equal(second.res.user.losses, 3);
    assert.equal(second.res.user.winStreak, 4);
    assert.equal(second.res.user.bestWinStreak, 6);
    assert.ok(second.res.user.lastLoginAt);
    assert.equal(second.count, 1);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
});
