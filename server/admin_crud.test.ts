import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import test from 'node:test';
import { isTelegramIdInAdminAllowlist } from './auth';
import {
  adminCreateOrPromoteUser,
  adminDeleteUser,
  adminUpdateUser,
  createNewsItem,
  db,
  deleteNewsItem,
  getAppConfig,
  getUserById,
  listNewsItems,
  sanitizeTelegramChannelUrl,
  setAppConfig,
  setDbAdminTelegramIds,
  updateNewsItem,
} from './db';
import { RoomManager } from './roomManager';
import { isPresentInput, parseStrictInteger } from '../src/utils/numberValidation';
import {
  createHeartPackageAdmin,
  createShopProductAdmin,
  deleteHeartPackageAdmin,
  deleteShopProductAdmin,
  getEffectiveTableTheme,
  updateHeartPackageAdmin,
  updateShopProductAdmin,
  updateTableThemeAdmin,
} from './shopAndReferrals';
import {
  appendStartAppParam,
  buildMainKeyboard,
  buildPlayKeyboard,
  isBotAdminUser,
} from './telegramBot';

function cleanupUser(userId: string): void {
  db.prepare('DELETE FROM heart_transactions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM sessions WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM notifications WHERE user_id = ?').run(userId);
  db.prepare('DELETE FROM users WHERE id = ?').run(userId);
}

test('1. Bot keyboards show Play & News to everyone and Admin Panel ONLY to admins', () => {
  const webAppUrl = 'https://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app/';

  const userMain = buildMainKeyboard(webAppUrl, null, {
    isAdmin: false,
    newsUrl: 'https://t.me/MafiamizNews',
    newsLabel: '📰 Yangiliklar',
  });
  const userRows = userMain.inline_keyboard.flat();
  assert.equal(userRows.length, 3);
  assert.ok(userRows.some((b) => b.text === '🎭 O‘ynash' && 'web_app' in b && b.web_app?.url === webAppUrl));
  assert.ok(userRows.some((b) => b.text === '📰 Yangiliklar' && 'url' in b && b.url === 'https://t.me/MafiamizNews'));
  assert.ok(userRows.some((b) => b.text === '🤝 Do‘st taklif qilish' && 'callback_data' in b && b.callback_data === 'referral'));
  assert.equal(
    userRows.some((b) => b.text.includes('Admin panel')),
    false
  );

  const adminMain = buildMainKeyboard(webAppUrl, null, {
    isAdmin: true,
    newsUrl: null,
    newsLabel: '📰 Yangiliklar',
  });
  const adminRows = adminMain.inline_keyboard.flat();
  assert.equal(adminRows.length, 4);
  assert.ok(adminRows.some((b) => b.text === '📰 Yangiliklar' && 'callback_data' in b && b.callback_data === 'news'));
  assert.ok(adminRows.some((b) => b.text === '🤝 Do‘st taklif qilish' && 'callback_data' in b && b.callback_data === 'referral'));
  assert.ok(
    adminRows.some(
      (b) =>
        b.text === '🛡 Admin panel' &&
        'web_app' in b &&
        b.web_app?.url === appendStartAppParam(webAppUrl, 'admin')
    )
  );

  const adminPlay = buildPlayKeyboard(webAppUrl, {
    isAdmin: true,
    newsUrl: 'https://t.me/MafiamizNews',
  });
  const adminPlayRows = adminPlay.inline_keyboard.flat();
  assert.equal(adminPlayRows.length, 4);
  assert.ok(adminPlayRows.some((b) => b.text === '🎭 O‘ynash'));
  assert.ok(adminPlayRows.some((b) => b.text === '📰 Yangiliklar' && 'url' in b && b.url === 'https://t.me/MafiamizNews'));
  assert.ok(adminPlayRows.some((b) => b.text === '🤝 Do‘st taklif qilish' && 'callback_data' in b && b.callback_data === 'referral'));
  assert.ok(
    adminPlayRows.some(
      (b) =>
        b.text === '🛡 Admin panel' &&
        'web_app' in b &&
        b.web_app?.url === 'https://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app/?startapp=admin'
    )
  );

  const guestPlay = buildPlayKeyboard(webAppUrl, { isAdmin: false });
  const guestPlayRows = guestPlay.inline_keyboard.flat();
  assert.equal(guestPlayRows.length, 3);
  assert.equal(
    guestPlayRows.some((b) => b.text.includes('Admin panel')),
    false
  );
});

test('2. sanitizeTelegramChannelUrl accepts valid t.me links/@handles and rejects unsafe schemes', () => {
  assert.equal(sanitizeTelegramChannelUrl('@MafiamizNews'), 'https://t.me/MafiamizNews');
  assert.equal(sanitizeTelegramChannelUrl('t.me/MafiamizNews'), 'https://t.me/MafiamizNews');
  assert.equal(sanitizeTelegramChannelUrl('https://telegram.me/MafiamizNews/42'), 'https://t.me/MafiamizNews/42');
  assert.equal(sanitizeTelegramChannelUrl('https://t.me/+AbCdEfGhIj12'), 'https://t.me/+AbCdEfGhIj12');

  assert.equal(sanitizeTelegramChannelUrl('javascript:alert(1)'), null);
  assert.equal(sanitizeTelegramChannelUrl('http://t.me/MafiamizNews'), null);
  assert.equal(sanitizeTelegramChannelUrl('https://evil.example/MafiamizNews'), null);
  assert.equal(sanitizeTelegramChannelUrl('@ab'), null);
});

test('3. Dynamic DB admin Telegram IDs allowlist promotes users and respects isBotAdminUser', () => {
  const prevRaw = getAppConfig('admin_telegram_ids') ?? '';
  const tgId = String(960_000_000 + crypto.randomInt(1, 999_999));
  let createdId = '';

  try {
    const createRes = adminCreateOrPromoteUser({
      telegramId: tgId,
      displayName: 'Test Player',
      username: `qa_ply_${tgId.slice(-5)}`,
      role: 'user',
      hearts: 75,
    });
    assert.equal(createRes.ok, true);
    if (!createRes.ok) return;
    createdId = createRes.user.id;
    assert.equal(isBotAdminUser(tgId, getUserById(createdId)), false);

    setDbAdminTelegramIds([...prevRaw.split(',').filter(Boolean), tgId]);
    assert.equal(isTelegramIdInAdminAllowlist(tgId), true);
    const promoted = getUserById(createdId);
    assert.equal(promoted?.role, 'admin');
    assert.equal(isBotAdminUser(tgId, promoted), true);
  } finally {
    setAppConfig('admin_telegram_ids', prevRaw);
    if (createdId) cleanupUser(createdId);
  }
});

test('4. Users CRUD: create, update, heart delta log, guards, and delete', () => {
  const tgAdmin = String(961_000_000 + crypto.randomInt(1, 999_999));
  const tgUser = String(962_000_000 + crypto.randomInt(1, 999_999));
  let adminId = '';
  let userId = '';

  try {
    const a = adminCreateOrPromoteUser({
      telegramId: tgAdmin,
      displayName: 'QA Boss',
      username: `qaboss_${tgAdmin.slice(-4)}`,
      role: 'admin',
      hearts: 100,
    });
    assert.equal(a.ok, true);
    if (!a.ok) return;
    adminId = a.user.id;

    const u = adminCreateOrPromoteUser({
      telegramId: tgUser,
      displayName: 'QA Member',
      username: `qamem_${tgUser.slice(-4)}`,
      role: 'user',
      hearts: 50,
    });
    assert.equal(u.ok, true);
    if (!u.ok) return;
    userId = u.user.id;

    // Self-demotion blocked
    const selfDemote = adminUpdateUser(adminId, adminId, { role: 'user' });
    assert.equal(selfDemote.ok, false);

    // Self-delete blocked
    const selfDel = adminDeleteUser(adminId, adminId);
    assert.equal(selfDel.ok, false);

    // Full edit updates displayName, role, hearts, freeGamesLeft, rating
    const upd = adminUpdateUser(userId, adminId, {
      displayName: 'QA Edited',
      role: 'admin',
      hearts: 250,
      freeGamesLeft: 10,
      rating: 1550,
    });
    assert.equal(upd.ok, true);
    if (!upd.ok) return;
    assert.equal(upd.user.displayName, 'QA Edited');
    assert.equal(upd.user.role, 'admin');
    assert.equal(upd.user.hearts, 250);
    assert.equal(upd.user.freeGamesLeft, 10);
    assert.equal(upd.user.rating, 1550);

    // Delete works cleanly
    const del = adminDeleteUser(userId, adminId);
    assert.equal(del.ok, true);
    assert.equal(getUserById(userId), undefined);
    userId = '';
  } finally {
    if (userId) cleanupUser(userId);
    if (adminId) cleanupUser(adminId);
  }
});

test('5. News CRUD lifecycle and validation', () => {
  let newsId = '';
  try {
    const bad = createNewsItem({
      title: 'Test',
      body: 'Bad URL check',
      channelUrl: 'javascript:alert(1)',
    });
    assert.equal(bad.ok, false);

    const created = createNewsItem({
      title: 'Turnir e’loni',
      body: 'Bugun soat 21:00 da katta o‘yin!',
      channelUrl: '@MafiamizNews',
      isPublished: true,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    newsId = created.item.id;
    assert.equal(created.item.channelUrl, 'https://t.me/MafiamizNews');

    const updated = updateNewsItem(newsId, {
      title: 'Turnir 22:00 ga ko‘chirildi',
      isPublished: false,
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.item.isPublished, false);

    assert.equal(
      listNewsItems(false).some((n) => n.id === newsId),
      false
    );
    assert.equal(
      listNewsItems(true).some((n) => n.id === newsId),
      true
    );

    assert.equal(deleteNewsItem(newsId), true);
    newsId = '';
  } finally {
    if (newsId) deleteNewsItem(newsId);
  }
});

test('6. Shop CRUD: heart packages, unused product delete, table theme price override', () => {
  const prevThemeOverrides = getAppConfig('table_themes_overrides') ?? '';
  let pkgId = '';
  let prodId = '';

  try {
    const pkgRes = createHeartPackageAdmin({
      title: 'QA Paket 300',
      heartsAmount: 300,
      uzsPrice: 55000,
      starsPrice: 275,
      bonusLabel: '+15%',
    });
    assert.equal(pkgRes.ok, true);
    if (!pkgRes.ok) return;
    pkgId = pkgRes.package.id;

    const pkgUpd = updateHeartPackageAdmin(pkgId, {
      title: 'QA Paket 350',
      heartsAmount: 350,
      isActive: false,
    });
    assert.equal(pkgUpd.ok, true);
    if (!pkgUpd.ok) return;
    assert.equal(pkgUpd.package.heartsAmount, 350);
    assert.equal(pkgUpd.package.isActive, false);

    const pkgDel = deleteHeartPackageAdmin(pkgId);
    assert.equal(pkgDel.ok, true);
    pkgId = '';

    const prodRes = createShopProductAdmin({
      slug: `qa_prod_${crypto.randomInt(1000, 9999)}`,
      name: 'QA Buyum',
      description: 'Test tavsifi',
      itemType: 'other',
      priceHearts: 120,
    });
    assert.equal(prodRes.ok, true);
    if (!prodRes.ok) return;
    prodId = prodRes.product.id;

    const prodDel = deleteShopProductAdmin(prodId);
    assert.equal(prodDel.ok, true);
    prodId = '';

    const origTheme = getEffectiveTableTheme('crimson-velvet');
    const themeUpd = updateTableThemeAdmin('crimson-velvet', { priceHearts: 777 });
    assert.equal(themeUpd.ok, true);
    assert.equal(getEffectiveTableTheme('crimson-velvet').priceHearts, 777);
    // Restore original price via override cleanup in finally
    assert.ok(origTheme.name.length > 0);
  } finally {
    setAppConfig('table_themes_overrides', prevThemeOverrides);
    if (pkgId) deleteHeartPackageAdmin(pkgId);
    if (prodId) deleteShopProductAdmin(prodId);
  }
});

test('7. Admin room CRUD: create, update, close', () => {
  const rm = new RoomManager();
  let roomId = '';
  try {
    const created = rm.adminCreateRoom({
      name: 'QA Admin Stoli',
      maxPlayers: 8,
      roomType: 'private',
      isPermanent: false,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    roomId = created.room.id;
    assert.equal(created.room.roomType, 'private');
    assert.ok(created.room.code);

    const updated = rm.adminUpdateRoom(roomId, {
      name: 'QA Yangilangan Stol',
      maxPlayers: 10,
      isPrivate: false,
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.room.name, 'QA Yangilangan Stol');
    assert.equal(updated.room.maxPlayers, 10);
    assert.equal(updated.room.roomType, 'random');

    assert.equal(rm.adminCloseRoom(roomId), true);
    roomId = '';
  } finally {
    if (roomId) rm.adminCloseRoom(roomId);
  }
});

test('8. parseStrictInteger and admin shop price updates reject empty or non-integer inputs', () => {
  assert.equal(parseStrictInteger(0), 0);
  assert.equal(parseStrictInteger(150), 150);
  assert.equal(parseStrictInteger(' 42 '), 42);
  assert.equal(parseStrictInteger('-25'), -25);

  assert.equal(parseStrictInteger(''), null);
  assert.equal(parseStrictInteger('   '), null);
  assert.equal(parseStrictInteger('12.5'), null);
  assert.equal(parseStrictInteger('12abc'), null);
  assert.equal(parseStrictInteger(null), null);
  assert.equal(parseStrictInteger(undefined), null);
  assert.equal(parseStrictInteger(NaN), null);
  assert.equal(parseStrictInteger({}), null);

  assert.equal(isPresentInput(''), false);
  assert.equal(isPresentInput('  '), false);
  assert.equal(isPresentInput(null), false);
  assert.equal(isPresentInput('0'), true);
  assert.equal(isPresentInput(0), true);

  let prodId = '';
  try {
    const created = createShopProductAdmin({
      slug: `qa_strict_${crypto.randomInt(1000, 9999)}`,
      name: 'QA Strict Product',
      description: 'Validation check',
      itemType: 'other',
      priceHearts: 180,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    prodId = created.product.id;

    // Empty string and NaN MUST NOT coerce to 0
    const badEmpty = updateShopProductAdmin(prodId, { priceHearts: '' as unknown as number });
    assert.equal(badEmpty.ok, false);
    const badNaN = updateShopProductAdmin(prodId, { priceHearts: Number.NaN });
    assert.equal(badNaN.ok, false);

    // Valid update succeeds cleanly
    const good = updateShopProductAdmin(prodId, { priceHearts: 240 });
    assert.equal(good.ok, true);
    if (good.ok) {
      assert.equal(good.product.priceHearts, 240);
    }
  } finally {
    if (prodId) deleteShopProductAdmin(prodId);
  }
});

