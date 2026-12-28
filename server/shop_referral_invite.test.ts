import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { after, describe, it } from 'node:test';
import { AVATAR_OPTIONS } from '../src/components/Avatar';
import {
  assignRolesWithActiveBoost,
  resolveNightPhase,
  type EnginePlayer,
} from '../src/game/engine';
import {
  registerUser,
  upsertTelegramProfileAtomic,
} from './auth';
import {
  db,
  getUserById,
  getUserItemCount,
  getUserProtectionCount,
  mapUserRow,
} from './db';
import { RoomManager } from './roomManager';
import {
  buildMainKeyboard,
  formatReferralInviteReply,
  sendReferralRewardTelegramMessage,
} from './telegramBot';
import {
  adminReviewHeartOrder,
  applyReferralOnNewUser,
  buildShortInviteLink,
  consumeActiveRoleItemForMatch,
  consumeDocumentsItemOnCheck,
  consumeProtectionItemForMatch,
  createHeartTopupOrder,
  createShopProductAdmin,
  equipTableTheme,
  fulfillTelegramStarsOrder,
  getLeaderboard,
  getPlayerDossier,
  getReferralRewardHearts,
  getUserInventory,
  getUserReferralSummary,
  getUserTableThemes,
  listHeartPackages,
  markProtectionUsedResult,
  parseStartParam,
  purchaseShopProduct,
  purchaseTableTheme,
  setReferralRewardHearts,
  updateShopProductAdmin,
} from './shopAndReferrals';

const createdUserIds: string[] = [];
const createdProductIds: string[] = [];
const createdRoomIds: string[] = [];
const originalRewardHearts = getReferralRewardHearts();
const testRunTag = crypto.randomBytes(3).toString('hex');

function makeTempUser(suffix: string, opts?: { referralCode?: string; ipHash?: string | null }) {
  const username = `t_${testRunTag}_${suffix}`.slice(0, 20);
  const res = registerUser({
    displayName: `Test ${suffix}`,
    username,
    password: 'Password123!',
    referralCode: opts?.referralCode,
    clientIpHash: opts?.ipHash ?? null,
  });
  assert.equal(res.ok, true, `registerUser failed for ${username}`);
  createdUserIds.push(res.user.id);
  return res.user;
}

after(() => {
  // Restore referral reward config
  setReferralRewardHearts(originalRewardHearts);

  // Clean up test rooms & snapshots
  for (const roomId of createdRoomIds) {
    db.prepare('DELETE FROM room_snapshots WHERE room_id = ?').run(roomId);
  }

  // Clean up user-scoped rows
  for (const uid of createdUserIds) {
    db.prepare('DELETE FROM referrals WHERE referrer_id = ? OR referred_user_id = ?').run(uid, uid);
    db.prepare('DELETE FROM protection_usages WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM item_usages WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM heart_topup_orders WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM shop_purchases WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM user_inventory WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM user_table_themes WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM heart_transactions WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM notifications WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM sessions WHERE user_id = ?').run(uid);
    db.prepare('DELETE FROM users WHERE id = ?').run(uid);
  }

  // Clean up custom products created during tests
  for (const pid of createdProductIds) {
    db.prepare('DELETE FROM shop_purchases WHERE product_id = ?').run(pid);
    db.prepare('DELETE FROM user_inventory WHERE product_id = ?').run(pid);
    db.prepare('DELETE FROM shop_products WHERE id = ?').run(pid);
  }
});

describe('Shop & Purchase Security', () => {
  it('rejects purchase with insufficient hearts without going negative', () => {
    const user = makeTempUser('poor');
    // Default welcome balance is 50 hearts; prod-himoya is 100 hearts
    const res = purchaseShopProduct({
      userId: user.id,
      productId: 'prod-himoya',
      quantity: 1,
      idempotencyKey: `idem-poor-${testRunTag}`,
    });
    assert.equal(res.ok, false);
    const fresh = getUserById(user.id)!;
    assert.equal(fresh.hearts, 50);
    assert.equal(getUserProtectionCount(user.id), 0);
  });

  it('uses server DB price, increments inventory, records transaction, and enforces idempotency', () => {
    const user = makeTempUser('buyer');
    // Give enough hearts (750) for a 500 ❤️ item
    db.prepare('UPDATE users SET hearts = 750 WHERE id = ?').run(user.id);

    const idemKey = `idem-buy-${testRunTag}-1`;
    // Simulate a payload that tries to sneak a fake price property
    const payload = {
      userId: user.id,
      productId: 'prod-himoya',
      quantity: 1,
      idempotencyKey: idemKey,
      priceHearts: 1,
    } as Parameters<typeof purchaseShopProduct>[0];

    const first = purchaseShopProduct(payload);
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.duplicate, false);
    assert.equal(first.purchase.unitPrice, 500);
    assert.equal(first.purchase.totalPrice, 500);
    assert.equal(first.user.hearts, 250);
    assert.equal(getUserProtectionCount(user.id), 1);

    const inv = getUserInventory(user.id);
    assert.equal(inv.length, 1);
    assert.equal(inv[0].quantity, 1);

    // Repeating with the same idempotencyKey must NOT double charge
    const second = purchaseShopProduct({
      userId: user.id,
      productId: 'prod-himoya',
      quantity: 1,
      idempotencyKey: idemKey,
    });
    assert.equal(second.ok, true);
    if (!second.ok) return;
    assert.equal(second.duplicate, true);
    assert.equal(second.user.hearts, 250);
    assert.equal(getUserProtectionCount(user.id), 1);

    // Verify heart_transactions recorded exactly one shop purchase deduction
    const txRows = db
      .prepare('SELECT amount FROM heart_transactions WHERE user_id = ? AND amount < 0')
      .all(user.id) as Array<{ amount: number }>;
    assert.equal(txRows.length, 1);
    assert.equal(txRows[0].amount, -500);
  });

  it('supports admin creating, updating, and disabling shop products', () => {
    const slug = `shield_${testRunTag}`;
    const created = createShopProductAdmin({
      slug,
      name: 'Test Qalqon',
      description: 'Sinov buyumi',
      itemType: 'other',
      priceHearts: 75,
      isActive: true,
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    createdProductIds.push(created.product.id);

    const updated = updateShopProductAdmin(created.product.id, {
      priceHearts: 90,
      isActive: false,
    });
    assert.equal(updated.ok, true);
    if (!updated.ok) return;
    assert.equal(updated.product.priceHearts, 90);
    assert.equal(updated.product.isActive, false);

    // Disabled product cannot be purchased
    const buyer = makeTempUser('disb');
    db.prepare('UPDATE users SET hearts = 500 WHERE id = ?').run(buyer.id);
    const attempt = purchaseShopProduct({
      userId: buyer.id,
      productId: created.product.id,
      quantity: 1,
      idempotencyKey: `idem-dis-${testRunTag}`,
    });
    assert.equal(attempt.ok, false);
  });
});

describe('Protection Rules (Separate from Doctor)', () => {
  it('consumes 1 item per match and blocks duplicate activation in same match', () => {
    const user = makeTempUser('prot');
    db.prepare('UPDATE users SET hearts = 1200 WHERE id = ?').run(user.id);
    const buy = purchaseShopProduct({
      userId: user.id,
      productId: 'prod-himoya',
      quantity: 2,
      idempotencyKey: `idem-prot-${testRunTag}`,
    });
    assert.equal(buy.ok, true);
    assert.equal(getUserProtectionCount(user.id), 2);

    const matchId = `match-${testRunTag}`;
    const first = consumeProtectionItemForMatch({
      userId: user.id,
      matchId,
      roomId: `room-${testRunTag}`,
      round: 1,
    });
    assert.equal(first.ok, true);
    if (!first.ok) return;
    assert.equal(first.remaining, 1);

    // Second activation in same match must fail
    const dup = consumeProtectionItemForMatch({
      userId: user.id,
      matchId,
      roomId: `room-${testRunTag}`,
      round: 2,
    });
    assert.equal(dup.ok, false);
    assert.equal(getUserProtectionCount(user.id), 1);

    // Mark saved result
    markProtectionUsedResult({
      userId: user.id,
      matchId,
      round: 1,
      savedFrom: 'mafia_attack',
    });
    const row = db
      .prepare('SELECT status, saved_from FROM protection_usages WHERE user_id = ? AND match_id = ?')
      .get(user.id, matchId) as { status: string; saved_from: string };
    assert.equal(row.status, 'saved');
    assert.equal(row.saved_from, 'mafia_attack');
  });

  it('preserves Protection when Doctor already healed target, and absorbs dual attacks otherwise', () => {
    const basePlayers = (protectedTarget: boolean): EnginePlayer[] => [
      { userId: 'don1', username: 'Don', role: 'don', isAlive: true, entryFeePaid: 50 },
      { userId: 'man1', username: 'Manyak', role: 'manyak', isAlive: true, entryFeePaid: 50 },
      { userId: 'doc1', username: 'Doktor', role: 'doktor', isAlive: true, entryFeePaid: 50 },
      {
        userId: 'civ1',
        username: 'Aholi',
        role: 'aholi',
        isAlive: true,
        entryFeePaid: 50,
        hasProtectionActive: protectedTarget,
      },
      { userId: 'civ2', username: 'Aholi2', role: 'aholi', isAlive: true, entryFeePaid: 50 },
    ];

    // Case 1: Doctor heals civ1 -> Doctor saves civ1, paid Protection is NOT wasted
    const healedRes = resolveNightPhase(basePlayers(true), {
      don1: 'civ1',
      man1: 'none',
      doc1: 'civ1',
    });
    assert.equal(healedRes.deaths.length, 0);
    assert.equal(healedRes.savedByDoctor, true);
    assert.deepEqual(healedRes.protectionSavedIds, []);

    // Case 2: Doctor heals someone else; both Don AND Manyak attack civ1 -> Protection saves civ1
    const protRes = resolveNightPhase(basePlayers(true), {
      don1: 'civ1',
      man1: 'civ1',
      doc1: 'civ2',
    });
    assert.equal(protRes.deaths.length, 0);
    assert.equal(protRes.savedByDoctor, false);
    assert.deepEqual(protRes.protectionSavedIds, ['civ1']);
  });
});

describe('Referral System & Telegram Onboarding', () => {
  it('parses Telegram start_param strictly', () => {
    assert.deepEqual(parseStartParam('ref_AB12CD'), { type: 'referral', value: 'AB12CD' });
    assert.deepEqual(parseStartParam('room_AbCdEf123456'), { type: 'room', value: 'AbCdEf123456' });
    assert.deepEqual(parseStartParam('battle_ic-vVZYg6Ps'), {
      type: 'battle',
      value: 'ic-vVZYg6Ps',
    });
    assert.equal(parseStartParam('ref_12'), null);
    assert.equal(parseStartParam('room_short'), null);
    assert.equal(parseStartParam('battle_123'), null);
    assert.equal(parseStartParam('malicious;<script>'), null);
    assert.equal(parseStartParam(''), null);
    assert.equal(
      buildShortInviteLink(
        'battle',
        'ic-vVZYg6Ps',
        'https://qora-shahar-mafia-webapp-151876732361.asia-southeast1.run.app',
        '@MafiamizBot'
      ),
      'https://t.me/MafiamizBot?start=battle_ic-vVZYg6Ps'
    );
  });

  it('credits dynamic admin-configured reward on new user, blocks self-referral & duplicate, flags IP bursts', () => {
    setReferralRewardHearts(35);
    const referrer = makeTempUser('ref');
    const summaryBefore = getUserReferralSummary(referrer.id, 'https://example.test');
    assert.ok(summaryBefore.referralCode.length >= 4);
    assert.equal(summaryBefore.rewardHeartsPerInvite, 35);
    assert.equal(
      summaryBefore.inviteUrl,
      `https://example.test/invite/${summaryBefore.referralCode}`
    );

    const tgSummary = getUserReferralSummary(
      referrer.id,
      'https://ais-dev-private.run.app',
      '@MafiamizBot'
    );
    assert.equal(
      tgSummary.inviteUrl,
      `https://t.me/MafiamizBot?start=ref_${summaryBefore.referralCode}`
    );

    const startHearts = getUserById(referrer.id)!.hearts;
    const sharedIpHash = `ip_${testRunTag}`;

    // Valid invited user #1
    const inv1 = makeTempUser('inv1', {
      referralCode: summaryBefore.referralCode,
      ipHash: sharedIpHash,
    });
    assert.equal(getUserById(referrer.id)!.hearts, startHearts + 35);

    // Self-referral attempt blocked
    const selfRes = applyReferralOnNewUser({
      newUserId: referrer.id,
      referralCode: summaryBefore.referralCode,
      ipHash: `ip_self_${testRunTag}`,
    });
    assert.equal(selfRes.applied, false);
    assert.equal(selfRes.suspicious, true);

    // Duplicate referred_user_id blocked
    const dupRes = applyReferralOnNewUser({
      newUserId: inv1.id,
      referralCode: summaryBefore.referralCode,
      ipHash: `ip_dup_${testRunTag}`,
    });
    assert.equal(dupRes.applied, false);
    assert.equal(getUserById(referrer.id)!.hearts, startHearts + 35);

    // Valid invited user #2 from same IP hash (still below burst threshold of >=2 existing)
    makeTempUser('inv2', {
      referralCode: summaryBefore.referralCode,
      ipHash: sharedIpHash,
    });
    assert.equal(getUserById(referrer.id)!.hearts, startHearts + 70);

    // Invited user #3 from same IP hash -> flagged suspicious, NO reward granted
    makeTempUser('inv3', {
      referralCode: summaryBefore.referralCode,
      ipHash: sharedIpHash,
    });
    assert.equal(getUserById(referrer.id)!.hearts, startHearts + 70);

    const summaryAfter = getUserReferralSummary(referrer.id, 'https://example.test');
    assert.equal(summaryAfter.invitedCount, 3);
    assert.equal(summaryAfter.totalHeartsEarned, 70);
    assert.equal(summaryAfter.invitedUsers.some((u) => u.isSuspicious), true);
  });

  it('credits referral only on NEW Telegram user creation, never on repeat login, and returns bot notification payload', async () => {
    setReferralRewardHearts(20);
    const referrerTgId = 890_000_000 + crypto.randomInt(1000, 999999);
    const referrerRes = upsertTelegramProfileAtomic({
      id: referrerTgId,
      first_name: 'ReferrerSecretName',
      username: `secret_ref_${testRunTag}`,
    });
    createdUserIds.push(referrerRes.user.id);
    const referrer = referrerRes.user;
    const code = getUserReferralSummary(referrer.id, '').referralCode;
    const beforeHearts = getUserById(referrer.id)!.hearts;
    const fakeTgId = 900_000_000 + crypto.randomInt(1000, 999999);

    const created = upsertTelegramProfileAtomic(
      { id: fakeTgId, first_name: 'TgInv', username: `secret_tg_leak_${testRunTag}` },
      { referralCode: code, clientIpHash: `ip_tg_${testRunTag}` }
    );
    createdUserIds.push(created.user.id);
    assert.equal(created.isNewAccount, true);
    assert.equal(getUserById(referrer.id)!.hearts, beforeHearts + 20);
    assert.ok(created.referralOutcome?.applied);
    assert.equal(created.referralOutcome?.rewardHearts, 20);
    assert.equal(created.referralOutcome?.referrerTelegramId, String(referrerTgId));
    assert.equal(created.referralOutcome?.referredUsername, created.user.username);
    assert.ok(created.referralOutcome?.referredUsername?.startsWith('user_'));

    // In-app notification uses private game username + 🚬, never Telegram username
    const notif = db
      .prepare('SELECT body FROM notifications WHERE user_id = ? ORDER BY created_at DESC LIMIT 1')
      .get(referrer.id) as { body: string } | undefined;
    assert.ok(notif);
    assert.ok(notif.body.includes(`Sizning do‘stingiz: @${created.user.username} botdan ro‘yxatdan o‘tdi va sizga 20 🚬 berildi!`));
    assert.equal(notif.body.includes(`secret_tg_leak_${testRunTag}`), false);

    // Telegram bot notification helper sends exact formatted message
    const sentMessages: Array<{ chatId: string; text: string }> = [];
    const fakeBot = {
      api: {
        sendMessage: async (chatId: string, text: string) => {
          sentMessages.push({ chatId, text });
          return {};
        },
      },
    } as unknown as Parameters<typeof sendReferralRewardTelegramMessage>[0];

    await sendReferralRewardTelegramMessage(
      fakeBot,
      {
        botToken: '123456:TEST',
        botUsername: 'MafiamizBot',
        webAppUrl: 'https://qorashahar.test',
        webhookSecret: '',
        isProduction: false,
      },
      {
        referrerTelegramId: created.referralOutcome!.referrerTelegramId!,
        referredUsername: created.referralOutcome!.referredUsername!,
        rewardAmount: created.referralOutcome!.rewardHearts,
      }
    );
    assert.equal(sentMessages.length, 1);
    assert.equal(sentMessages[0].chatId, String(referrerTgId));
    assert.ok(sentMessages[0].text.includes('Sizning do‘stingiz:'));
    assert.ok(sentMessages[0].text.includes(`@${created.user.username}`));
    assert.ok(sentMessages[0].text.includes('botdan ro‘yxatdan o‘tdi va sizga'));
    assert.ok(sentMessages[0].text.includes('20 🚬'));
    assert.equal(sentMessages[0].text.includes(`secret_tg_leak_${testRunTag}`), false);

    // Bot referral keyboard & invite reply use 🚬 and invite CTA
    const kbJson = JSON.stringify(
      buildMainKeyboard('https://qorashahar.test', null, { isAdmin: false }).inline_keyboard
    );
    assert.ok(kbJson.includes('Do‘st taklif qilish'));
    const refRow = getUserById(referrer.id)!;
    const inviteReply = formatReferralInviteReply(
      refRow,
      {
        botToken: '123456:TEST',
        botUsername: 'MafiamizBot',
        webAppUrl: 'https://qorashahar.test',
        webhookSecret: '',
        isProduction: false,
      },
      'MafiamizBot'
    );
    assert.ok(inviteReply.text.includes('+20 🚬'));
    assert.ok(inviteReply.text.includes(`ref_${code}`));
    assert.ok(JSON.stringify(inviteReply.replyMarkup.inline_keyboard).includes('Do‘stga yuborish'));

    // Repeat login with same referral code must NOT credit again
    const relogin = upsertTelegramProfileAtomic(
      { id: fakeTgId, first_name: 'TgInv', username: `secret_tg_leak_${testRunTag}` },
      { referralCode: code, clientIpHash: `ip_tg2_${testRunTag}` }
    );
    assert.equal(relogin.isNewAccount, false);
    assert.equal(getUserById(referrer.id)!.hearts, beforeHearts + 20);
  });

  it('removes gentleman, lady, and detective from selectable AVATAR_OPTIONS and sets default referral reward to 20', () => {
    const ids = AVATAR_OPTIONS.map((a) => a.id);
    assert.equal(ids.includes('gentleman'), false);
    assert.equal(ids.includes('lady'), false);
    assert.equal(ids.includes('detective'), false);
    assert.equal(ids.length, 5);
    assert.equal(originalRewardHearts, 20);
  });
});

describe('Room Invite Tokens, Mid-Game Safety & Spectator Privacy', () => {
  it('joins exact room, handles regenerate/revoke, blocks full room, and restricts mid-game invites to spectator', () => {
    const rm = new RoomManager();
    const host = makeTempUser('host');
    const guest1 = makeTempUser('g1');
    const guest2 = makeTempUser('g2');

    // Give enough hearts/free games
    db.prepare('UPDATE users SET hearts = 1000 WHERE id IN (?, ?, ?)').run(host.id, guest1.id, guest2.id);
    const hostProfile = mapUserRow(getUserById(host.id)!);
    const guest1Profile = mapUserRow(getUserById(guest1.id)!);
    const guest2Profile = mapUserRow(getUserById(guest2.id)!);

    const created = rm.createRoom(hostProfile, {
      name: `Test Zal ${testRunTag}`,
      maxPlayers: 6,
      isPrivate: true,
      roomType: 'private',
    });
    assert.equal(created.ok, true);
    if (!created.ok) return;
    const roomId = created.room.id;
    createdRoomIds.push(roomId);

    const inv1 = rm.getRoomInviteInfo(hostProfile.id, roomId, 'https://example.test');
    assert.equal(inv1.ok, true);
    if (!inv1.ok || !inv1.invite.inviteToken) return;
    const oldToken = inv1.invite.inviteToken;

    // Regenerate invalidates old token
    const regen = rm.regenerateRoomInvite(hostProfile.id, roomId, 'https://example.test');
    assert.equal(regen.ok, true);
    if (!regen.ok || !regen.invite.inviteToken) return;
    const newToken = regen.invite.inviteToken;
    assert.notEqual(newToken, oldToken);

    const oldAttempt = rm.joinByInviteToken(guest1Profile, oldToken);
    assert.equal(oldAttempt.ok, false);

    // Join exact private room with valid new token
    const joined = rm.joinByInviteToken(guest1Profile, newToken);
    assert.equal(joined.ok, true);
    if (!joined.ok) return;
    assert.equal(joined.room.id, roomId);
    assert.equal(joined.joinedAs, 'player');

    // Fill room with bots up to 6 and start an active game so mid-game rule is tested
    const filled = rm.fillBotsForPractice(hostProfile.id, roomId, 6);
    assert.equal(filled.ok, true);
    // Test full-room rejection in lobby before starting
    const fullAttempt = rm.joinByInviteToken(guest2Profile, newToken);
    assert.equal(fullAttempt.ok, false);
    if (!fullAttempt.ok) {
      assert.match(fullAttempt.error, /to‘lgan/i);
    }

    // Vote start from host and guest1 (bots auto-ready/vote start, so 6/6 starts immediately)
    const v1 = rm.toggleStartVote(hostProfile.id, roomId);
    assert.equal(v1.ok, true);
    const v2 = rm.toggleStartVote(guest1Profile.id, roomId);
    assert.equal(v2.ok, true);
    if (!v2.ok) return;
    assert.notEqual(v2.room.phase, 'lobby');
    assert.notEqual(v2.room.phase, 'countdown');

    // Mid-game invite MUST NEVER seat guest2 as a living player
    const specJoin = rm.joinByInviteToken(guest2Profile, newToken);
    assert.equal(specJoin.ok, true);
    if (!specJoin.ok) return;
    assert.equal(specJoin.joinedAs, 'spectator');
    assert.equal(specJoin.room.isSpectator, true);
    assert.equal(specJoin.room.myRole, null);
    assert.equal(specJoin.room.myProtectionCount, 0);
    assert.equal(specJoin.room.myProtectionActive, false);
    // Spectator cannot see any living player's revealedRole
    for (const p of specJoin.room.players) {
      assert.equal(p.revealedRole, null);
    }
    // Verify spectator is NOT inside players array
    assert.equal(
      specJoin.room.players.some((p) => p.userId === guest2Profile.id),
      false
    );

    // Disable spectators and test new outsider cannot enter
    const guest3 = makeTempUser('g3');
    db.prepare('UPDATE users SET hearts = 1000 WHERE id = ?').run(guest3.id);
    const guest3Profile = mapUserRow(getUserById(guest3.id)!);
    const disableSpec = rm.setRoomAllowSpectators(hostProfile.id, roomId, false, 'https://example.test');
    assert.equal(disableSpec.ok, true);
    const blockedSpec = rm.joinByInviteToken(guest3Profile, newToken);
    assert.equal(blockedSpec.ok, false);

    // Revoke link invalidates newToken
    const revoked = rm.revokeRoomInvite(hostProfile.id, roomId);
    assert.equal(revoked.ok, true);
    const afterRevoke = rm.joinByInviteToken(guest3Profile, newToken);
    assert.equal(afterRevoke.ok, false);

    rm.stopLoop();
  });
});

describe('Hujjatlar, Faol rol, Hearts Top-Up & Player Dossier', () => {
  it('Hujjatlar spoofs Komissar check on Mafia and consumes 1 item, without consuming on Town', () => {
    const mafiaUser = makeTempUser('maf_doc');
    const townUser = makeTempUser('town_doc');
    db.prepare('UPDATE users SET hearts = 1000 WHERE id = ?').run(mafiaUser.id);
    db.prepare('UPDATE users SET hearts = 1000 WHERE id = ?').run(townUser.id);

    const buyMaf = purchaseShopProduct({
      userId: mafiaUser.id,
      productId: 'prod-hujjatlar',
      quantity: 1,
      idempotencyKey: `idem-doc-m-${testRunTag}`,
    });
    const buyTown = purchaseShopProduct({
      userId: townUser.id,
      productId: 'prod-hujjatlar',
      quantity: 1,
      idempotencyKey: `idem-doc-t-${testRunTag}`,
    });
    assert.equal(buyMaf.ok, true);
    assert.equal(buyTown.ok, true);
    assert.equal(getUserItemCount(mafiaUser.id, 'documents'), 1);

    const players: EnginePlayer[] = [
      { userId: 'kom1', username: 'Kom', role: 'komissar', isAlive: true, entryFeePaid: 50 },
      {
        userId: mafiaUser.id,
        username: 'MafDoc',
        role: 'don',
        isAlive: true,
        entryFeePaid: 50,
        hasFalseDocuments: true,
      },
      {
        userId: townUser.id,
        username: 'TownDoc',
        role: 'aholi',
        isAlive: true,
        entryFeePaid: 50,
        hasFalseDocuments: false,
      },
      { userId: 'c2', username: 'Aholi2', role: 'aholi', isAlive: true, entryFeePaid: 50 },
      { userId: 'c3', username: 'Aholi3', role: 'doktor', isAlive: true, entryFeePaid: 50 },
    ];

    const res = resolveNightPhase(players, { kom1: mafiaUser.id });
    assert.equal(res.komissarCheck?.targetId, mafiaUser.id);
    assert.equal(res.komissarCheck?.isMafia, false);
    assert.equal(res.komissarBlockedByDocuments, true);

    const consumed = consumeDocumentsItemOnCheck({
      userId: mafiaUser.id,
      matchId: `doc-match-${testRunTag}`,
      roomId: `doc-room-${testRunTag}`,
      round: 1,
    });
    assert.equal(consumed.ok, true);
    assert.equal(getUserItemCount(mafiaUser.id, 'documents'), 0);
    assert.equal(getUserItemCount(townUser.id, 'documents'), 1);
  });

  it('Faol rol assigns night-active roles up to capacity and leaves excess unconsumed', () => {
    const u1 = makeTempUser('ar1');
    const u2 = makeTempUser('ar2');
    db.prepare('UPDATE users SET hearts = 1000 WHERE id = ?').run(u1.id);
    purchaseShopProduct({
      userId: u1.id,
      productId: 'prod-faol-rol',
      quantity: 1,
      idempotencyKey: `idem-ar-${testRunTag}`,
    });
    assert.equal(getUserItemCount(u1.id, 'active_role'), 1);

    // 6-player deck has 3 active roles (don, komissar, doktor) and 3 aholi
    const pIds = [u1.id, u2.id, 'b3', 'b4', 'b5', 'b6'];
    const result = assignRolesWithActiveBoost(pIds, pIds, () => 0.42);
    const activeAssignedToBoosted = pIds.filter((id) => result.roles[id] !== 'aholi');
    assert.equal(activeAssignedToBoosted.length, 3);
    assert.equal(result.consumedBoostUserIds.length, 3);
    // Excess 3 players rolled 'aholi' and stay unconsumed
    const unconsumed = pIds.filter((id) => !result.consumedBoostUserIds.includes(id));
    assert.equal(unconsumed.length, 3);
    for (const uid of unconsumed) {
      assert.equal(result.roles[uid], 'aholi');
    }

    const cons = consumeActiveRoleItemForMatch({
      userId: u1.id,
      matchId: `ar-match-${testRunTag}`,
      roomId: `ar-room-${testRunTag}`,
    });
    assert.equal(cons.ok, true);
    assert.equal(getUserItemCount(u1.id, 'active_role'), 0);
  });

  it('handles Hearts Top-Up orders via Telegram Stars idempotently and Admin manual approval', () => {
    const packages = listHeartPackages(false);
    assert.ok(packages.length >= 4);
    const pkg300 = packages.find((p) => p.heartsAmount === 300)!;
    assert.ok(pkg300);

    const user = makeTempUser('topup');
    const beforeHearts = getUserById(user.id)!.hearts;

    // 1. Telegram Stars idempotent fulfillment
    const starsOrderRes = createHeartTopupOrder({
      userId: user.id,
      packageId: pkg300.id,
      paymentMethod: 'telegram_stars',
    });
    assert.equal(starsOrderRes.ok, true);
    if (!starsOrderRes.ok) return;

    const fulfill1 = fulfillTelegramStarsOrder({
      orderId: starsOrderRes.order.id,
      userId: user.id,
      telegramChargeId: `tgchg-${testRunTag}`,
      currency: 'XTR',
      totalAmount: pkg300.starsPrice,
    });
    assert.equal(fulfill1.ok, true);
    if (!fulfill1.ok) return;
    assert.equal(fulfill1.duplicate, false);
    assert.equal(fulfill1.heartsCredited, 300);
    assert.equal(getUserById(user.id)!.hearts, beforeHearts + 300);

    const fulfillDup = fulfillTelegramStarsOrder({
      orderId: starsOrderRes.order.id,
      userId: user.id,
      telegramChargeId: `tgchg-${testRunTag}`,
      currency: 'XTR',
      totalAmount: pkg300.starsPrice,
    });
    assert.equal(fulfillDup.ok, true);
    if (!fulfillDup.ok) return;
    assert.equal(fulfillDup.duplicate, true);
    assert.equal(getUserById(user.id)!.hearts, beforeHearts + 300);

    // 2. Manual Admin approval
    const manualRes = createHeartTopupOrder({
      userId: user.id,
      packageId: pkg300.id,
      paymentMethod: 'manual_admin',
      note: 'Test check',
    });
    assert.equal(manualRes.ok, true);
    if (!manualRes.ok) return;

    const review = adminReviewHeartOrder({
      orderId: manualRes.order.id,
      action: 'approve',
      adminNote: 'Tasdiqlandi',
    });
    assert.equal(review.ok, true);
    assert.equal(getUserById(user.id)!.hearts, beforeHearts + 600);

    // Double review blocked
    const dupReview = adminReviewHeartOrder({
      orderId: manualRes.order.id,
      action: 'reject',
    });
    assert.equal(dupReview.ok, false);
  });

  it('builds Player Dossier rank progress, weekly placement, and bot fallback without live role leaks', () => {
    const u = makeTempUser('dossier');
    db.prepare('UPDATE users SET rating = 2455, games_played = 12, wins = 7 WHERE id = ?').run(u.id);
    const d = getPlayerDossier(u.id);
    assert.ok(d);
    assert.equal(d.currentRankTitle, 'O‘ng qo‘l');
    assert.equal(d.nextRankTitle, 'Kulrang kardinal');
    assert.equal(d.nextThreshold, 5000);
    assert.equal(d.pointsRemaining, 2545);
    assert.equal(d.gamesPlayed, 12);
    assert.equal(d.wins, 7);

    const botD = getPlayerDossier('bot-1', {
      displayName: '[Bot] Alisher',
      username: '[Bot] Alisher',
      avatarId: 'elder',
    });
    assert.ok(botD);
    assert.equal(botD.isBot, true);
    assert.equal(botD.displayName, 'Alisher');
  });
});

describe('Table Themes (Stol fonlari) & Wall of Fame (Faxr devori)', () => {
  it('supports free default theme, rejects unowned equip, purchases atomically with Hearts, and equips cleanly', () => {
    const u = makeTempUser('theme');
    const initial = getUserTableThemes(u.id);
    assert.equal(initial.equippedThemeId, 'classic-emerald');
    assert.ok(initial.ownedThemeIds.includes('classic-emerald'));
    assert.equal(initial.themes.length, 5);

    // Reject unowned equip
    const unownedEquip = equipTableTheme(u.id, 'crimson-velvet');
    assert.equal(unownedEquip.ok, false);

    // Reject invalid themeId
    const invalidBuy = purchaseTableTheme({ userId: u.id, themeId: 'does-not-exist' });
    assert.equal(invalidBuy.ok, false);

    // Reject purchase when Hearts are insufficient (new user starts with 50 ❤️)
    const poorBuy = purchaseTableTheme({ userId: u.id, themeId: 'crimson-velvet' });
    assert.equal(poorBuy.ok, false);
    assert.equal(getUserById(u.id)!.hearts, 50);

    // Give enough Hearts and purchase crimson-velvet (450 ❤️)
    db.prepare('UPDATE users SET hearts = 600 WHERE id = ?').run(u.id);
    const buy = purchaseTableTheme({ userId: u.id, themeId: 'crimson-velvet', equipNow: true });
    assert.equal(buy.ok, true);
    if (!buy.ok) return;
    assert.equal(buy.duplicate, false);
    assert.equal(buy.equippedThemeId, 'crimson-velvet');
    assert.equal(buy.user.hearts, 150);
    assert.ok(buy.ownedThemeIds.includes('crimson-velvet'));

    // Repeating purchase must NOT double charge
    const dupBuy = purchaseTableTheme({ userId: u.id, themeId: 'crimson-velvet', equipNow: true });
    assert.equal(dupBuy.ok, true);
    if (!dupBuy.ok) return;
    assert.equal(dupBuy.duplicate, true);
    assert.equal(dupBuy.user.hearts, 150);

    // Switch back to free default theme cleanly
    const switchDefault = equipTableTheme(u.id, 'classic-emerald');
    assert.equal(switchDefault.ok, true);
    if (!switchDefault.ok) return;
    assert.equal(switchDefault.equippedThemeId, 'classic-emerald');
    assert.equal(switchDefault.user.equippedTableTheme, 'classic-emerald');
  });

  it('aggregates Wall of Fame leaderboard excluding bots and returning viewer rank', () => {
    const u1 = makeTempUser('hof1');
    const u2 = makeTempUser('hof2');
    db.prepare('UPDATE users SET rating = 99999, games_played = 50, wins = 40 WHERE id = ?').run(u1.id);
    db.prepare('UPDATE users SET rating = 99998, games_played = 45, wins = 30 WHERE id = ?').run(u2.id);

    const res = getLeaderboard({ period: 'all', faction: 'all', viewerUserId: u2.id, limit: 20 });
    assert.ok(res.entries.length >= 2);
    assert.equal(res.entries[0].userId, u1.id);
    assert.equal(res.entries[0].rank, 1);
    assert.equal(res.entries[1].userId, u2.id);
    assert.equal(res.entries[1].rank, 2);
    assert.equal(res.me?.userId, u2.id);
    assert.equal(res.me?.rank, 2);
    assert.equal(res.pointsToTopTen, 0);
    assert.equal(res.entries.some((e) => e.userId.startsWith('bot-') || e.username.startsWith('[Bot]')), false);
  });
});


