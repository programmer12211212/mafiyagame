import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test, { after } from 'node:test';

// Use a completely isolated temporary SQLite database so production/dev balances are untouched
const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'mafia-bonus-test-'));
const tempDbPath = path.join(tempDir, 'test-bonuses.db');
process.env.MAFIA_DB_PATH = tempDbPath;

const dbMod = await import('./db');
const bonusesMod = await import('./bonuses');
const authMod = await import('./auth');

const { db, getUserById } = dbMod;
const {
  BonusScheduler,
  buildBonusNotificationContent,
  cancelScheduledBonus,
  computeNextRunAtMs,
  createScheduledBonus,
  deleteScheduledBonus,
  executeBonusOccurrence,
  getAdminBonusesOverview,
  getBonusRunDetails,
  getTashkentParts,
  recoverStaleProcessingBonuses,
  tashkentDateTimeToUtcMs,
  toggleScheduledBonus,
  updateScheduledBonus,
} = bonusesMod;
const { createUserSession, requireAdmin, requireAuth } = authMod;

after(() => {
  try {
    db.close();
  } catch {
    // ignore
  }
  fs.rmSync(tempDir, { recursive: true, force: true });
});

function seedUser(opts: {
  id: string;
  username: string;
  displayName?: string;
  hearts?: number;
  role?: 'user' | 'admin';
  isBanned?: boolean;
}): void {
  const nowIso = new Date().toISOString();
  db.prepare(
    `INSERT INTO users (
       id, display_name, username, role, hearts, is_banned, created_at, updated_at
     ) VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
  ).run(
    opts.id,
    opts.displayName ?? opts.username,
    opts.username,
    opts.role ?? 'user',
    opts.hearts ?? 50,
    opts.isBanned ? 1 : 0,
    nowIso,
    nowIso
  );
}

test('1. Asia/Tashkent time conversions and New Year 2027 00:00 accuracy', () => {
  // 2027-01-01 00:00 Asia/Tashkent (UTC+5) MUST equal 2026-12-31T19:00:00.000Z
  const nyUtcMs = tashkentDateTimeToUtcMs('2027-01-01', '00:00');
  assert.equal(new Date(nyUtcMs).toISOString(), '2026-12-31T19:00:00.000Z');

  const nyParts = getTashkentParts(nyUtcMs);
  assert.equal(nyParts.dateStr, '2027-01-01');
  assert.equal(nyParts.timeStr, '00:00');
  assert.equal(nyParts.weekday, 5); // 2027-01-01 is Friday (Juma)

  // Cross-check with Node Intl Asia/Tashkent formatter
  const intlStr = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Asia/Tashkent',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(new Date(nyUtcMs));
  assert.ok(intlStr.includes('2027-01-01'));
  assert.ok(intlStr.includes('00:00'));

  // Weekly schedule: Friday 10:00 (Juma)
  // On Friday 2026-06-05 09:30 Tashkent -> same Friday 10:00
  const friMorning = tashkentDateTimeToUtcMs('2026-06-05', '09:30');
  const nextSameFri = computeNextRunAtMs(
    {
      recurrenceType: 'weekly',
      scheduledDate: '2026-06-05',
      scheduledTime: '10:00',
      recurrenceWeekday: 5,
      recurrenceMonthDay: null,
    },
    friMorning
  );
  assert.equal(getTashkentParts(nextSameFri).dateStr, '2026-06-05');
  assert.equal(getTashkentParts(nextSameFri).timeStr, '10:00');

  // On Friday 2026-06-05 10:05 Tashkent -> next Friday 2026-06-12 10:00
  const friAfter = tashkentDateTimeToUtcMs('2026-06-05', '10:05');
  const nextNextFri = computeNextRunAtMs(
    {
      recurrenceType: 'weekly',
      scheduledDate: '2026-06-05',
      scheduledTime: '10:00',
      recurrenceWeekday: 5,
      recurrenceMonthDay: null,
    },
    friAfter
  );
  assert.equal(getTashkentParts(nextNextFri).dateStr, '2026-06-12');
  assert.equal(getTashkentParts(nextNextFri).timeStr, '10:00');

  // Monthly day 31 clamps cleanly in February 2026 (28 days)
  const febStart = tashkentDateTimeToUtcMs('2026-02-01', '08:00');
  const febClamped = computeNextRunAtMs(
    {
      recurrenceType: 'monthly',
      scheduledDate: '2026-01-31',
      scheduledTime: '09:00',
      recurrenceWeekday: null,
      recurrenceMonthDay: 31,
    },
    febStart
  );
  assert.equal(getTashkentParts(febClamped).dateStr, '2026-02-28');
});

test('2. Scheduled "all" bonus credits only real non-banned users, writes logs & notifications, and is idempotent', () => {
  seedUser({ id: 'admin-1', username: 'boss_admin', role: 'admin', hearts: 100 });
  seedUser({ id: 'user-real-1', username: 'aziz_real', hearts: 50 });
  seedUser({ id: 'user-real-2', username: 'malika_real', hearts: 20 });
  seedUser({ id: 'user-banned', username: 'cheater_bad', hearts: 10, isBanned: true });
  seedUser({ id: 'bot-shadow-1', username: 'shadow_bot', hearts: 999 });
  seedUser({ id: 'user-bot-name', username: 'bot_helper', hearts: 999 });

  const nowMs = tashkentDateTimeToUtcMs('2026-12-31', '23:55');
  const createRes = createScheduledBonus(
    {
      title: 'Yangi yil sovg‘asi',
      amount: 100,
      targetType: 'all',
      recurrenceType: 'once',
      scheduledDate: '2027-01-01',
      scheduledTime: '00:00',
      message: 'Yangi 2027-yil muborak bo‘lsin!',
      isEnabled: true,
    },
    'admin-1',
    nowMs
  );
  assert.equal(createRes.ok, true);
  if (!createRes.ok) return;

  const receivedEvents: Array<{ userId: string; amount: number; bonusTitle: string }> = [];
  const scheduler = new BonusScheduler({
    getOnlineUserIds: () => ['user-real-1'],
    onUserBonusCredited: (userId, payload) => {
      receivedEvents.push({ userId, amount: payload.amount, bonusTitle: payload.bonusTitle });
    },
  });

  // Before midnight (23:59 Tashkent): should NOT execute
  const earlyTick = scheduler.tick(tashkentDateTimeToUtcMs('2026-12-31', '23:59'));
  assert.equal(earlyTick.length, 0);
  assert.equal(getUserById('user-real-1')?.hearts, 50);

  // At 2027-01-01 00:00:05 Tashkent: executes cleanly
  const midnightPlus5s = tashkentDateTimeToUtcMs('2027-01-01', '00:00') + 5000;
  const runResults = scheduler.tick(midnightPlus5s);
  assert.equal(runResults.length, 1);
  assert.equal(runResults[0].executed, true);
  if (!runResults[0].executed) return;

  assert.equal(runResults[0].successCount, 3); // admin-1, user-real-1, user-real-2
  assert.equal(runResults[0].failedCount, 0);
  assert.equal(runResults[0].run.status, 'completed');
  assert.equal(runResults[0].run.totalHeartsDistributed, 300);

  assert.equal(getUserById('admin-1')?.hearts, 200);
  assert.equal(getUserById('user-real-1')?.hearts, 150);
  assert.equal(getUserById('user-real-2')?.hearts, 120);
  // Banned & bots untouched
  assert.equal(getUserById('user-banned')?.hearts, 10);
  assert.equal(getUserById('bot-shadow-1')?.hearts, 999);
  assert.equal(getUserById('user-bot-name')?.hearts, 999);

  // Notifications stored with exact friendly Uzbek format
  const notif = db
    .prepare("SELECT title, body FROM notifications WHERE user_id = ? AND type = 'reward'")
    .get('user-real-1') as { title: string; body: string } | undefined;
  assert.ok(notif);
  assert.equal(notif.title, '🎁 Sizga sovg‘a bor!');
  assert.ok(notif.body.includes('Yangi yil sovg‘asi!'));
  assert.ok(notif.body.includes('Yangi 2027-yil muborak bo‘lsin!'));
  assert.ok(notif.body.includes('Hisobingizga 100 🚬 qo‘shildi.'));
  assert.ok(notif.body.includes('O‘yinni davom ettiring va maroqli vaqt o‘tkazing!'));

  // Heart transaction log created
  const txRow = db
    .prepare('SELECT amount, reason FROM heart_transactions WHERE user_id = ?')
    .get('user-real-2') as { amount: number; reason: string } | undefined;
  assert.ok(txRow);
  assert.equal(txRow.amount, 100);
  assert.equal(txRow.reason, 'Bonus: Yangi yil sovg‘asi');

  assert.equal(receivedEvents.length, 3);

  // Idempotency check: ticking again or manually re-invoking the same bonus does NOT double credit
  const secondTick = scheduler.tick(midnightPlus5s + 30_000);
  assert.equal(secondTick.length, 0);
  const directDup = executeBonusOccurrence({
    bonusId: createRes.bonus.id,
    nowMs: midnightPlus5s + 60_000,
    getOnlineUserIds: () => ['user-real-1'],
  });
  assert.equal(directDup.executed, false);
  assert.equal(getUserById('user-real-1')?.hearts, 150);
});

test('3. Weekly Friday 10:00 "online" bonus only credits currently online real users and schedules next Friday', () => {
  const onlineSet = new Set<string>(['user-real-1']); // user-real-2 is offline
  const beforeFriMs = tashkentDateTimeToUtcMs('2026-06-05', '09:00'); // Friday morning

  const created = createScheduledBonus(
    {
      title: 'Juma kungi sovg‘a',
      amount: 50,
      targetType: 'online',
      recurrenceType: 'weekly',
      scheduledDate: '2026-06-05',
      scheduledTime: '10:00',
      recurrenceWeekday: 5, // Juma
      message: 'Juma kungi maxsus bonus!',
      isEnabled: true,
    },
    'admin-1',
    beforeFriMs
  );
  assert.equal(created.ok, true);
  if (!created.ok) return;

  const h1Before = getUserById('user-real-1')!.hearts;
  const h2Before = getUserById('user-real-2')!.hearts;

  const scheduler = new BonusScheduler({
    getOnlineUserIds: () => Array.from(onlineSet),
  });

  // Run at Friday 10:00:10 Tashkent
  const fri10Ms = tashkentDateTimeToUtcMs('2026-06-05', '10:00') + 10_000;
  const res = scheduler.tick(fri10Ms);
  assert.equal(res.length, 1);
  assert.equal(res[0].executed, true);
  if (!res[0].executed) return;

  // Only online user-real-1 got +50
  assert.equal(res[0].successCount, 1);
  assert.equal(getUserById('user-real-1')!.hearts, h1Before + 50);
  assert.equal(getUserById('user-real-2')!.hearts, h2Before);

  // Next run scheduled automatically for next Friday 2026-06-12 10:00 Tashkent
  const overview = getAdminBonusesOverview(Array.from(onlineSet));
  const updatedRule = overview.bonuses.find((b) => b.id === created.bonus.id);
  assert.ok(updatedRule?.nextRunAt);
  const nextParts = getTashkentParts(Date.parse(updatedRule.nextRunAt));
  assert.equal(nextParts.dateStr, '2026-06-12');
  assert.equal(nextParts.timeStr, '10:00');
  assert.equal(nextParts.weekday, 5);

  // Next Friday user-real-2 comes online, user-real-1 goes offline -> credits user-real-2
  onlineSet.clear();
  onlineSet.add('user-real-2');
  const nextFri10Ms = tashkentDateTimeToUtcMs('2026-06-12', '10:00') + 5_000;
  const res2 = scheduler.tick(nextFri10Ms);
  assert.equal(res2.length, 1);
  assert.equal(res2[0].executed, true);
  if (res2[0].executed) {
    assert.equal(res2[0].successCount, 1);
  }
  assert.equal(getUserById('user-real-1')!.hearts, h1Before + 50);
  assert.equal(getUserById('user-real-2')!.hearts, h2Before + 50);
});

test('4. Group bonus, per-user failure isolation, edit/pause/cancel/delete, and stale recovery', () => {
  const nowMs = tashkentDateTimeToUtcMs('2026-07-10', '12:00');
  const created = createScheduledBonus(
    {
      title: 'VIP Guruh bonusi',
      amount: 25,
      targetType: 'group',
      targetUserIds: ['user-real-1', 'user-real-2', 'user-banned'], // banned must be filtered out
      recurrenceType: 'once',
      scheduledDate: '2026-07-10',
      scheduledTime: '14:00',
      isEnabled: true,
    },
    'admin-1',
    nowMs
  );
  assert.equal(created.ok, true);
  if (!created.ok) return;
  assert.deepEqual(created.bonus.targetUserIds.sort(), ['user-real-1', 'user-real-2']);

  // Edit title & amount
  const edited = updateScheduledBonus(
    created.bonus.id,
    { title: 'VIP Guruh tahrirlandi', amount: 30 },
    nowMs
  );
  assert.equal(edited.ok, true);
  if (!edited.ok) return;
  assert.equal(edited.bonus.title, 'VIP Guruh tahrirlandi');
  assert.equal(edited.bonus.amount, 30);

  // Pause -> due execution skipped
  const paused = toggleScheduledBonus(created.bonus.id, false, nowMs);
  assert.equal(paused.ok, true);
  const dueSkipped = executeBonusOccurrence({
    bonusId: created.bonus.id,
    nowMs: tashkentDateTimeToUtcMs('2026-07-10', '14:05'),
    getOnlineUserIds: () => [],
  });
  assert.equal(dueSkipped.executed, false);

  // Resume and simulate partial failure on user-real-2 while user-real-1 succeeds cleanly
  const resumed = toggleScheduledBonus(created.bonus.id, true, nowMs);
  assert.equal(resumed.ok, true);
  const h1Before = getUserById('user-real-1')!.hearts;
  const h2Before = getUserById('user-real-2')!.hearts;

  const execPartial = executeBonusOccurrence({
    bonusId: created.bonus.id,
    nowMs: tashkentDateTimeToUtcMs('2026-07-10', '14:05'),
    getOnlineUserIds: () => [],
    testBeforeUserCredit: (uid) => {
      if (uid === 'user-real-2') {
        throw new Error('Simulyatsiya qilingan balans xatoligi');
      }
    },
  });
  assert.equal(execPartial.executed, true);
  if (!execPartial.executed) return;
  assert.equal(execPartial.successCount, 1);
  assert.equal(execPartial.failedCount, 1);
  assert.equal(getUserById('user-real-1')!.hearts, h1Before + 30);
  assert.equal(getUserById('user-real-2')!.hearts, h2Before); // failed user rolled back to savepoint!

  const details = getBonusRunDetails(execPartial.run.id);
  assert.ok(details);
  assert.equal(details.deliveries.length, 2);
  assert.equal(details.deliveries.filter((d) => d.status === 'failed').length, 1);
  assert.equal(details.deliveries.filter((d) => d.status === 'success').length, 1);

  // Create another bonus, test cancel + delete
  const c2 = createScheduledBonus(
    {
      title: 'Bekor qilinadigan bonus',
      amount: 10,
      targetType: 'all',
      recurrenceType: 'daily',
      scheduledDate: '2026-07-10',
      scheduledTime: '18:00',
    },
    'admin-1',
    nowMs
  );
  assert.equal(c2.ok, true);
  if (!c2.ok) return;

  const cancelled = cancelScheduledBonus(c2.bonus.id, nowMs + 5000);
  assert.equal(cancelled.ok, true);
  if (cancelled.ok) {
    assert.equal(cancelled.bonus.status, 'cancelled');
    assert.equal(cancelled.bonus.isEnabled, false);
  }

  // Test stale 'processing' recovery on server restart
  const c3 = createScheduledBonus(
    {
      title: 'Restart tiklash testi',
      amount: 15,
      targetType: 'all',
      recurrenceType: 'daily',
      scheduledDate: '2026-07-10',
      scheduledTime: '20:00',
    },
    'admin-1',
    nowMs
  );
  assert.equal(c3.ok, true);
  if (!c3.ok) return;

  const staleRunId = crypto.randomUUID();
  const stuckIso = new Date(nowMs).toISOString();
  db.prepare(
    `INSERT INTO bonus_runs (
      id, bonus_id, occurrence_key, bonus_title, amount_per_user, target_type,
      status, eligible_count, success_count, failed_count, total_hearts_distributed,
      scheduled_for, started_at
    ) VALUES (?, ?, '2026-07-10', 'Restart tiklash testi', 15, 'all', 'processing', 1, 0, 0, 0, ?, ?)`
  ).run(staleRunId, c3.bonus.id, stuckIso, stuckIso);
  db.prepare("UPDATE scheduled_bonuses SET status = 'processing' WHERE id = ?").run(c3.bonus.id);

  recoverStaleProcessingBonuses(nowMs + 10_000);
  const recoveredRule = db
    .prepare('SELECT status FROM scheduled_bonuses WHERE id = ?')
    .get(c3.bonus.id) as { status: string };
  const recoveredRun = db
    .prepare('SELECT status FROM bonus_runs WHERE id = ?')
    .get(staleRunId) as { status: string };
  assert.equal(recoveredRule.status, 'pending');
  assert.equal(recoveredRun.status, 'completed');

  // Delete rule cleans scheduled_bonuses entry while keeping history intact
  const delRes = deleteScheduledBonus(c2.bonus.id);
  assert.equal(delRes.ok, true);
});

test('5. Admin RBAC middleware blocks non-admin users with 403 and allows admins', async () => {
  const nonAdminToken = createUserSession('user-real-1');
  const adminToken = createUserSession('admin-1');

  const invokeMiddleware = async (
    token: string
  ): Promise<{ statusCode: number; body: unknown; nextCalled: boolean }> => {
    const req: Record<string, unknown> = {
      method: 'GET',
      headers: {
        cookie: `qs_session=${encodeURIComponent(token)}`,
      },
    };
    let statusCode = 200;
    let body: unknown = null;
    let nextCalled = false;
    const res = {
      status(code: number) {
        statusCode = code;
        return res;
      },
      json(payload: unknown) {
        body = payload;
        return res;
      },
    };

    await new Promise<void>((resolve) => {
      requireAuth(req as never, res as never, () => {
        requireAdmin(req as never, res as never, () => {
          nextCalled = true;
          resolve();
        });
        if (!nextCalled) resolve();
      });
      if (statusCode !== 200) resolve();
    });

    return { statusCode, body, nextCalled };
  };

  const userRes = await invokeMiddleware(nonAdminToken);
  assert.equal(userRes.nextCalled, false);
  assert.equal(userRes.statusCode, 403);

  const adminRes = await invokeMiddleware(adminToken);
  assert.equal(adminRes.nextCalled, true);
  assert.equal(adminRes.statusCode, 200);
});

test('6. Notification helper formats title and multi-line body consistently', () => {
  const msg = buildBonusNotificationContent({
    bonusTitle: 'Juma kungi maxsus bonus',
    amount: 50,
    customMessage: null,
  });
  assert.equal(msg.title, '🎁 Sizga sovg‘a bor!');
  assert.equal(
    msg.body,
    'Juma kungi maxsus bonus!\nHisobingizga 50 🚬 qo‘shildi.\nO‘yinni davom ettiring va maroqli vaqt o‘tkazing!'
  );
});
