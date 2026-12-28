import crypto from 'node:crypto';
import type {
  AdminBonusesOverview,
  BonusDeliveryItem,
  BonusReceivedPayload,
  BonusRecurrenceType,
  BonusRunHistoryItem,
  BonusRunStatus,
  BonusStatus,
  BonusTargetType,
  ScheduledBonusItem,
} from '../src/game/types';
import { parseStrictInteger } from '../src/utils/numberValidation';
import { clearExpiredBans, db } from './db';

export const TASHKENT_TIMEZONE = 'Asia/Tashkent' as const;
// Uzbekistan Standard Time has permanently been UTC+05:00 with no DST since 1991.
export const TASHKENT_OFFSET_MS = 5 * 60 * 60 * 1000;
const RECURRING_GRACE_MS = 15 * 60 * 1000;

export interface TashkentDateTimeParts {
  year: number;
  month: number; // 1..12
  day: number; // 1..31
  weekday: number; // 0 (Yakshanba) .. 6 (Shanba), 5 = Juma
  hour: number; // 0..23
  minute: number; // 0..59
  second: number; // 0..59
  dateStr: string; // YYYY-MM-DD
  timeStr: string; // HH:MM
}

interface DbScheduledBonusRow {
  id: string;
  title: string;
  amount: number;
  target_type: BonusTargetType;
  target_user_ids_json: string | null;
  recurrence_type: BonusRecurrenceType;
  scheduled_date: string;
  scheduled_time: string;
  recurrence_weekday: number | null;
  recurrence_month_day: number | null;
  timezone: string;
  message: string | null;
  is_enabled: number;
  status: BonusStatus;
  next_run_at: string | null;
  last_run_at: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

interface DbBonusRunRow {
  id: string;
  bonus_id: string | null;
  occurrence_key: string;
  bonus_title: string;
  amount_per_user: number;
  target_type: BonusTargetType;
  status: BonusRunStatus;
  eligible_count: number;
  success_count: number;
  failed_count: number;
  total_hearts_distributed: number;
  error_summary: string | null;
  scheduled_for: string;
  started_at: string;
  completed_at: string | null;
}

export function pad2(n: number): string {
  return String(n).padStart(2, '0');
}

export function daysInMonth(year: number, month: number): number {
  return new Date(Date.UTC(year, month, 0)).getUTCDate();
}

export function isValidDateStr(dateStr: unknown): dateStr is string {
  if (typeof dateStr !== 'string') return false;
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr.trim());
  if (!match) return false;
  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  if (year < 2020 || year > 2100 || month < 1 || month > 12 || day < 1 || day > 31) {
    return false;
  }
  const d = new Date(Date.UTC(year, month - 1, day));
  return (
    d.getUTCFullYear() === year &&
    d.getUTCMonth() + 1 === month &&
    d.getUTCDate() === day
  );
}

export function isValidTimeStr(timeStr: unknown): timeStr is string {
  if (typeof timeStr !== 'string') return false;
  return /^([01]\d|2[0-3]):([0-5]\d)$/.test(timeStr.trim());
}

export function tashkentDateTimeToUtcMs(dateStr: string, timeStr: string): number {
  if (!isValidDateStr(dateStr)) {
    throw new Error(`Noto‘g‘ri sana formati: ${dateStr}`);
  }
  if (!isValidTimeStr(timeStr)) {
    throw new Error(`Noto‘g‘ri vaqt formati: ${timeStr}`);
  }
  const [y, m, d] = dateStr.trim().split('-').map(Number);
  const [hh, mm] = timeStr.trim().split(':').map(Number);
  return Date.UTC(y, m - 1, d, hh, mm, 0, 0) - TASHKENT_OFFSET_MS;
}

export function getTashkentParts(utcMs: number = Date.now()): TashkentDateTimeParts {
  const shifted = new Date(utcMs + TASHKENT_OFFSET_MS);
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
    timeStr: `${pad2(hour)}:${pad2(minute)}`,
  };
}

function addDaysToDateStr(dateStr: string, deltaDays: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + deltaDays));
  return `${next.getUTCFullYear()}-${pad2(next.getUTCMonth() + 1)}-${pad2(next.getUTCDate())}`;
}

export function computeNextRunAtMs(
  params: {
    recurrenceType: BonusRecurrenceType;
    scheduledDate: string;
    scheduledTime: string;
    recurrenceWeekday: number | null;
    recurrenceMonthDay: number | null;
  },
  fromUtcMs: number
): number {
  const startFloorMs = tashkentDateTimeToUtcMs(params.scheduledDate, params.scheduledTime);

  if (params.recurrenceType === 'once') {
    return startFloorMs;
  }

  const minAllowedMs = Math.max(fromUtcMs, startFloorMs);
  const minParts = getTashkentParts(minAllowedMs);

  if (params.recurrenceType === 'daily') {
    let candidate = tashkentDateTimeToUtcMs(minParts.dateStr, params.scheduledTime);
    if (candidate < minAllowedMs) {
      candidate = tashkentDateTimeToUtcMs(
        addDaysToDateStr(minParts.dateStr, 1),
        params.scheduledTime
      );
    }
    return candidate;
  }

  if (params.recurrenceType === 'weekly') {
    const startWeekday = getTashkentParts(startFloorMs).weekday;
    const targetWeekday =
      params.recurrenceWeekday !== null &&
      params.recurrenceWeekday >= 0 &&
      params.recurrenceWeekday <= 6
        ? params.recurrenceWeekday
        : startWeekday;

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

  // Monthly schedule
  const startDay = Number(params.scheduledDate.split('-')[2]);
  const targetDay =
    params.recurrenceMonthDay !== null &&
    params.recurrenceMonthDay >= 1 &&
    params.recurrenceMonthDay <= 31
      ? params.recurrenceMonthDay
      : startDay;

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

export function buildBonusNotificationContent(params: {
  bonusTitle: string;
  amount: number;
  customMessage?: string | null;
}): { title: string; body: string } {
  const cleanCustom =
    typeof params.customMessage === 'string' && params.customMessage.trim()
      ? params.customMessage.trim()
      : null;
  const lines = [
    `${params.bonusTitle}!`,
    ...(cleanCustom ? [cleanCustom] : []),
    `Hisobingizga ${params.amount} 🚬 qo‘shildi.`,
    'O‘yinni davom ettiring va maroqli vaqt o‘tkazing!',
  ];
  return {
    title: '🎁 Sizga sovg‘a bor!',
    body: lines.join('\n'),
  };
}

function parseTargetUserIds(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return Array.from(
      new Set(
        parsed
          .filter((v): v is string => typeof v === 'string' && v.trim().length > 0)
          .map((v) => v.trim())
      )
    );
  } catch {
    return [];
  }
}

function mapScheduledBonusRow(row: DbScheduledBonusRow): ScheduledBonusItem {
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
    timezone: 'Asia/Tashkent',
    message: row.message ?? null,
    isEnabled: Boolean(row.is_enabled),
    status: row.status,
    nextRunAt: row.next_run_at ?? null,
    lastRunAt: row.last_run_at ?? null,
    createdBy: row.created_by ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function mapBonusRunRow(row: DbBonusRunRow): BonusRunHistoryItem {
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
    completedAt: row.completed_at ?? null,
  };
}

function listRealActiveUsers(): Array<{
  id: string;
  username: string;
  displayName: string;
  telegramId: string | null;
}> {
  clearExpiredBans();
  return db
    .prepare(
      `SELECT id, username, COALESCE(NULLIF(TRIM(display_name), ''), username) as displayName, telegram_id as telegramId
       FROM users
       WHERE is_banned = 0
         AND id NOT LIKE 'bot-%'
         AND username NOT LIKE 'bot_%' COLLATE NOCASE
       ORDER BY created_at DESC`
    )
    .all() as Array<{
    id: string;
    username: string;
    displayName: string;
    telegramId: string | null;
  }>;
}

export interface BonusWriteInput {
  title: string;
  amount: number;
  targetType: BonusTargetType;
  targetUserIds?: string[];
  recurrenceType?: BonusRecurrenceType;
  scheduledDate?: string;
  scheduledTime: string;
  recurrenceWeekday?: number | null;
  recurrenceMonthDay?: number | null;
  message?: string | null;
  isEnabled?: boolean;
}

function validateAndNormalizeBonusInput(
  raw: BonusWriteInput,
  nowMs: number
):
  | {
      ok: true;
      data: {
        title: string;
        amount: number;
        targetType: BonusTargetType;
        targetUserIds: string[];
        recurrenceType: BonusRecurrenceType;
        scheduledDate: string;
        scheduledTime: string;
        recurrenceWeekday: number | null;
        recurrenceMonthDay: number | null;
        message: string | null;
        isEnabled: boolean;
        nextRunAtMs: number;
      };
    }
  | { ok: false; error: string } {
  const title = typeof raw.title === 'string' ? raw.title.trim().slice(0, 100) : '';
  if (title.length < 2) {
    return { ok: false, error: 'Bonus nomi kamida 2 ta belgidan iborat bo‘lishi kerak.' };
  }

  const parsedAmount = parseStrictInteger(raw.amount);
  if (parsedAmount === null || parsedAmount < 1 || parsedAmount > 100_000) {
    return {
      ok: false,
      error: 'Bonus miqdori 1 dan 100 000 🚬 gacha butun son bo‘lishi kerak.',
    };
  }

  const targetType: BonusTargetType =
    raw.targetType === 'online' || raw.targetType === 'group' ? raw.targetType : 'all';

  let targetUserIds: string[] = [];
  if (targetType === 'group') {
    const candidateIds = Array.isArray(raw.targetUserIds)
      ? Array.from(
          new Set(
            raw.targetUserIds
              .filter((id): id is string => typeof id === 'string' && id.trim().length > 0)
              .map((id) => id.trim())
          )
        )
      : [];
    const realIds = new Set(listRealActiveUsers().map((u) => u.id));
    targetUserIds = candidateIds.filter((id) => realIds.has(id));
    if (targetUserIds.length === 0) {
      return {
        ok: false,
        error: 'Guruh bonusi uchun kamida 1 ta haqiqiy foydalanuvchi tanlanishi kerak.',
      };
    }
  }

  const recurrenceType: BonusRecurrenceType =
    raw.recurrenceType === 'daily' ||
    raw.recurrenceType === 'weekly' ||
    raw.recurrenceType === 'monthly'
      ? raw.recurrenceType
      : 'once';

  const todayTashkent = getTashkentParts(nowMs).dateStr;
  const scheduledDate =
    raw.scheduledDate && raw.scheduledDate.trim() ? raw.scheduledDate.trim() : todayTashkent;
  if (!isValidDateStr(scheduledDate)) {
    return { ok: false, error: 'Bonus sanasi YYYY-MM-DD formatida to‘g‘ri kiritilishi kerak.' };
  }

  const scheduledTime = typeof raw.scheduledTime === 'string' ? raw.scheduledTime.trim() : '';
  if (!isValidTimeStr(scheduledTime)) {
    return { ok: false, error: 'Bonus vaqti HH:MM formatida (00:00–23:59) kiritilishi kerak.' };
  }

  let recurrenceWeekday: number | null = null;
  if (recurrenceType === 'weekly') {
    const parsedDay =
      raw.recurrenceWeekday !== undefined && raw.recurrenceWeekday !== null
        ? parseStrictInteger(raw.recurrenceWeekday)
        : getTashkentParts(tashkentDateTimeToUtcMs(scheduledDate, scheduledTime)).weekday;
    if (parsedDay === null || parsedDay < 0 || parsedDay > 6) {
      return { ok: false, error: 'Hafta kuni 0 dan 6 gacha bo‘lishi kerak (5 = Juma).' };
    }
    recurrenceWeekday = parsedDay;
  }

  let recurrenceMonthDay: number | null = null;
  if (recurrenceType === 'monthly') {
    const fallbackDay = Number(scheduledDate.split('-')[2]);
    const parsedMonthDay =
      raw.recurrenceMonthDay !== undefined && raw.recurrenceMonthDay !== null
        ? parseStrictInteger(raw.recurrenceMonthDay)
        : fallbackDay;
    if (parsedMonthDay === null || parsedMonthDay < 1 || parsedMonthDay > 31) {
      return { ok: false, error: 'Oy kuni 1 dan 31 gacha butun son bo‘lishi kerak.' };
    }
    recurrenceMonthDay = parsedMonthDay;
  }

  const nextRunAtMs = computeNextRunAtMs(
    {
      recurrenceType,
      scheduledDate,
      scheduledTime,
      recurrenceWeekday,
      recurrenceMonthDay,
    },
    nowMs
  );

  // One-time bonus cannot be scheduled way in the past (> 2 minutes old) to avoid unintended retroactive dumps
  if (recurrenceType === 'once' && nextRunAtMs < nowMs - 2 * 60_000) {
    return {
      ok: false,
      error:
        'Bir martalik bonus vaqti o‘tib ketgan (Asia/Tashkent). Kelajakdagi sana va vaqtni tanlang.',
    };
  }

  const cleanMessage =
    typeof raw.message === 'string' && raw.message.trim()
      ? raw.message.trim().slice(0, 400)
      : null;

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
      nextRunAtMs,
    },
  };
}

export function createScheduledBonus(
  input: BonusWriteInput,
  createdBy: string,
  nowMs: number = Date.now()
): { ok: true; bonus: ScheduledBonusItem } | { ok: false; error: string } {
  const checked = validateAndNormalizeBonusInput(input, nowMs);
  if (!checked.ok) return checked;

  const d = checked.data;
  const id = crypto.randomUUID();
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
    d.targetType === 'group' ? JSON.stringify(d.targetUserIds) : null,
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

  const row = db.prepare('SELECT * FROM scheduled_bonuses WHERE id = ?').get(id) as DbScheduledBonusRow;
  return { ok: true, bonus: mapScheduledBonusRow(row) };
}

export function updateScheduledBonus(
  bonusId: string,
  input: Partial<BonusWriteInput>,
  nowMs: number = Date.now()
): { ok: true; bonus: ScheduledBonusItem } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow | undefined;
  if (!existing) {
    return { ok: false, error: 'Bonus topilmadi.' };
  }
  if (existing.status === 'processing') {
    return { ok: false, error: 'Bonus hozir tarqatilmoqda, biroz kuting.' };
  }
  if (existing.status === 'completed' || existing.status === 'cancelled') {
    return {
      ok: false,
      error: 'Yakunlangan yoki bekor qilingan bonusni tahrirlab bo‘lmaydi. Yangi bonus yarating.',
    };
  }

  const merged: BonusWriteInput = {
    title: input.title !== undefined ? input.title : existing.title,
    amount: input.amount !== undefined ? input.amount : existing.amount,
    targetType: input.targetType !== undefined ? input.targetType : existing.target_type,
    targetUserIds:
      input.targetUserIds !== undefined
        ? input.targetUserIds
        : parseTargetUserIds(existing.target_user_ids_json),
    recurrenceType:
      input.recurrenceType !== undefined ? input.recurrenceType : existing.recurrence_type,
    scheduledDate:
      input.scheduledDate !== undefined ? input.scheduledDate : existing.scheduled_date,
    scheduledTime:
      input.scheduledTime !== undefined ? input.scheduledTime : existing.scheduled_time,
    recurrenceWeekday:
      input.recurrenceWeekday !== undefined
        ? input.recurrenceWeekday
        : existing.recurrence_weekday,
    recurrenceMonthDay:
      input.recurrenceMonthDay !== undefined
        ? input.recurrenceMonthDay
        : existing.recurrence_month_day,
    message: input.message !== undefined ? input.message : existing.message,
    isEnabled: input.isEnabled !== undefined ? input.isEnabled : Boolean(existing.is_enabled),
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
    d.targetType === 'group' ? JSON.stringify(d.targetUserIds) : null,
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

  const updated = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow;
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}

export function toggleScheduledBonus(
  bonusId: string,
  isEnabled?: boolean,
  nowMs: number = Date.now()
): { ok: true; bonus: ScheduledBonusItem } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow | undefined;
  if (!existing) {
    return { ok: false, error: 'Bonus topilmadi.' };
  }
  if (existing.status === 'processing') {
    return { ok: false, error: 'Bonus hozir tarqatilmoqda.' };
  }
  if (existing.status === 'completed' || existing.status === 'cancelled') {
    return {
      ok: false,
      error: 'Yakunlangan yoki bekor qilingan bonus holatini o‘zgartirib bo‘lmaydi.',
    };
  }

  const nextEnabled = isEnabled !== undefined ? isEnabled : !Boolean(existing.is_enabled);
  const nowIso = new Date(nowMs).toISOString();

  let nextRunAt = existing.next_run_at;
  if (nextEnabled) {
    if (existing.recurrence_type === 'once') {
      const targetMs = tashkentDateTimeToUtcMs(existing.scheduled_date, existing.scheduled_time);
      if (targetMs < nowMs - 2 * 60_000) {
        return {
          ok: false,
          error:
            'Bir martalik bonus vaqti o‘tib ketgan. Avval sanani yoki vaqtni yangilab tahrirlang.',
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
          recurrenceMonthDay: existing.recurrence_month_day,
        },
        nowMs
      );
      nextRunAt = new Date(recomputed).toISOString();
    }
  }

  db.prepare(
    'UPDATE scheduled_bonuses SET is_enabled = ?, next_run_at = ?, updated_at = ? WHERE id = ?'
  ).run(nextEnabled ? 1 : 0, nextRunAt, nowIso, bonusId);

  const updated = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow;
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}

export function cancelScheduledBonus(
  bonusId: string,
  nowMs: number = Date.now()
): { ok: true; bonus: ScheduledBonusItem } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow | undefined;
  if (!existing) {
    return { ok: false, error: 'Bonus topilmadi.' };
  }
  if (existing.status === 'processing') {
    return { ok: false, error: 'Tarqatish jarayoni yakunlanishini kuting.' };
  }
  if (existing.status === 'completed') {
    return { ok: false, error: 'Allaqachon yakunlangan bonusni bekor qilib bo‘lmaydi.' };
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
      crypto.randomUUID(),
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

  const updated = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as DbScheduledBonusRow;
  return { ok: true, bonus: mapScheduledBonusRow(updated) };
}

export function deleteScheduledBonus(
  bonusId: string
): { ok: true; title: string } | { ok: false; error: string } {
  const existing = db
    .prepare('SELECT id, title, status FROM scheduled_bonuses WHERE id = ?')
    .get(bonusId) as { id: string; title: string; status: BonusStatus } | undefined;
  if (!existing) {
    return { ok: false, error: 'Bonus topilmadi.' };
  }
  if (existing.status === 'processing') {
    return { ok: false, error: 'Hozir tarqatilayotgan bonusni o‘chirib bo‘lmaydi.' };
  }
  db.prepare('DELETE FROM scheduled_bonuses WHERE id = ?').run(bonusId);
  return { ok: true, title: existing.title };
}

export function getAdminBonusesOverview(onlineUserIds: string[]): AdminBonusesOverview {
  const bonusRows = db
    .prepare(
      `SELECT * FROM scheduled_bonuses
       ORDER BY CASE WHEN status = 'pending' AND is_enabled = 1 THEN 0 WHEN status = 'pending' THEN 1 ELSE 2 END,
                COALESCE(next_run_at, updated_at) ASC,
                created_at DESC
       LIMIT 200`
    )
    .all() as DbScheduledBonusRow[];

  const bonuses = bonusRows.map(mapScheduledBonusRow);
  const upcoming = bonuses
    .filter((b) => b.status === 'pending' && b.nextRunAt)
    .sort((a, b) => (a.nextRunAt || '').localeCompare(b.nextRunAt || ''));

  const historyRows = db
    .prepare('SELECT * FROM bonus_runs ORDER BY started_at DESC LIMIT 120')
    .all() as DbBonusRunRow[];
  const history = historyRows.map(mapBonusRunRow);

  const agg = db
    .prepare(
      `SELECT
         COUNT(*) as totalRuns,
         COALESCE(SUM(success_count), 0) as totalSuccessDeliveries,
         COALESCE(SUM(failed_count), 0) as totalFailedDeliveries,
         COALESCE(SUM(total_hearts_distributed), 0) as totalHeartsDistributed
       FROM bonus_runs`
    )
    .get() as {
    totalRuns: number;
    totalSuccessDeliveries: number;
    totalFailedDeliveries: number;
    totalHeartsDistributed: number;
  };

  const onlineSet = new Set(onlineUserIds);
  const realUsers = listRealActiveUsers();
  const selectableUsers = realUsers.slice(0, 300).map((u) => ({
    ...u,
    isOnline: onlineSet.has(u.id),
  }));

  const tp = getTashkentParts(Date.now());

  return {
    bonuses,
    upcoming,
    history,
    stats: {
      totalBonuses: bonuses.length,
      activeScheduledCount: bonuses.filter((b) => b.status === 'pending' && b.isEnabled).length,
      totalRuns: agg.totalRuns,
      totalSuccessDeliveries: agg.totalSuccessDeliveries,
      totalFailedDeliveries: agg.totalFailedDeliveries,
      totalHeartsDistributed: agg.totalHeartsDistributed,
      onlineUsersCount: realUsers.filter((u) => onlineSet.has(u.id)).length,
    },
    selectableUsers,
    serverTashkentNow: `${tp.dateStr} ${tp.timeStr} (Asia/Tashkent)`,
  };
}

export function getBonusRunDetails(runId: string): {
  run: BonusRunHistoryItem;
  deliveries: BonusDeliveryItem[];
} | null {
  const row = db.prepare('SELECT * FROM bonus_runs WHERE id = ?').get(runId) as
    | DbBonusRunRow
    | undefined;
  if (!row) return null;

  const deliveries = db
    .prepare(
      `SELECT
         bd.id,
         bd.run_id as runId,
         bd.user_id as userId,
         COALESCE(u.username, 'Noma’lum') as username,
         COALESCE(NULLIF(TRIM(u.display_name), ''), COALESCE(u.username, 'Noma’lum')) as displayName,
         bd.amount,
         bd.status,
         bd.error_message as errorMessage,
         bd.delivered_at as deliveredAt
       FROM bonus_deliveries bd
       LEFT JOIN users u ON u.id = bd.user_id
       WHERE bd.run_id = ?
       ORDER BY CASE WHEN bd.status = 'failed' THEN 0 ELSE 1 END, bd.delivered_at DESC
       LIMIT 300`
    )
    .all(runId) as BonusDeliveryItem[];

  return {
    run: mapBonusRunRow(row),
    deliveries,
  };
}

export interface ExecuteBonusOptions {
  bonusId: string;
  nowMs?: number;
  getOnlineUserIds: () => string[];
  onUserBonusCredited?: (userId: string, payload: BonusReceivedPayload) => void;
  manualNow?: boolean;
  /** Optional hook strictly for testing per-user error isolation inside a batch. */
  testBeforeUserCredit?: (userId: string) => void;
}

export type ExecuteBonusResult =
  | {
      executed: true;
      run: BonusRunHistoryItem;
      successCount: number;
      failedCount: number;
    }
  | {
      executed: false;
      reason: 'not_found' | 'not_eligible_state' | 'not_due_yet' | 'already_executed' | 'missed_window_skipped';
    };

export function executeBonusOccurrence(opts: ExecuteBonusOptions): ExecuteBonusResult {
  const nowMs = opts.nowMs ?? Date.now();
  const nowIso = new Date(nowMs).toISOString();

  const initialRow = db
    .prepare('SELECT * FROM scheduled_bonuses WHERE id = ?')
    .get(opts.bonusId) as DbScheduledBonusRow | undefined;
  if (!initialRow) {
    return { executed: false, reason: 'not_found' };
  }

  if (initialRow.status !== 'pending') {
    return { executed: false, reason: 'not_eligible_state' };
  }
  if (!opts.manualNow && !initialRow.is_enabled) {
    return { executed: false, reason: 'not_eligible_state' };
  }

  const scheduledForMs = initialRow.next_run_at ? Date.parse(initialRow.next_run_at) : nowMs;
  if (!opts.manualNow) {
    if (!Number.isFinite(scheduledForMs) || scheduledForMs > nowMs) {
      return { executed: false, reason: 'not_due_yet' };
    }

    // For recurring bonuses, if server was down far beyond grace window (>15m), advance cleanly to next future occurrence instead of bursting stale drops
    if (
      initialRow.recurrence_type !== 'once' &&
      nowMs - scheduledForMs > RECURRING_GRACE_MS
    ) {
      const nextAfterNowMs = computeNextRunAtMs(
        {
          recurrenceType: initialRow.recurrence_type,
          scheduledDate: initialRow.scheduled_date,
          scheduledTime: initialRow.scheduled_time,
          recurrenceWeekday: initialRow.recurrence_weekday,
          recurrenceMonthDay: initialRow.recurrence_month_day,
        },
        nowMs + 1000
      );
      db.prepare(
        'UPDATE scheduled_bonuses SET next_run_at = ?, updated_at = ? WHERE id = ? AND status = ?'
      ).run(new Date(nextAfterNowMs).toISOString(), nowIso, initialRow.id, 'pending');
      return { executed: false, reason: 'missed_window_skipped' };
    }
  }

  const scheduledDateKey = getTashkentParts(scheduledForMs).dateStr;
  const occurrenceKey =
    initialRow.recurrence_type === 'once'
      ? 'once'
      : opts.manualNow
        ? `manual-${getTashkentParts(nowMs).dateStr}-${nowMs}`
        : scheduledDateKey;

  const runId = crypto.randomUUID();
  const scheduledForIso = opts.manualNow ? nowIso : new Date(scheduledForMs).toISOString();

  // Step 1: Atomically claim run lock in DB (idempotent on (bonus_id, occurrence_key))
  const claimTx = db.transaction((): boolean => {
    const fresh = db
      .prepare('SELECT status, is_enabled FROM scheduled_bonuses WHERE id = ?')
      .get(initialRow.id) as { status: BonusStatus; is_enabled: number } | undefined;
    if (!fresh || fresh.status !== 'pending' || (!opts.manualNow && !fresh.is_enabled)) {
      return false;
    }

    const insertRun = db
      .prepare(
        `INSERT OR IGNORE INTO bonus_runs (
          id, bonus_id, occurrence_key, bonus_title, amount_per_user, target_type,
          status, eligible_count, success_count, failed_count, total_hearts_distributed,
          scheduled_for, started_at
        ) VALUES (?, ?, ?, ?, ?, ?, 'processing', 0, 0, 0, 0, ?, ?)`
      )
      .run(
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
    return { executed: false, reason: 'already_executed' };
  }

  // Step 2: Determine real recipients outside lock mutation, then distribute inside atomic transaction
  const realUsers = listRealActiveUsers();
  const realUserIdSet = new Set(realUsers.map((u) => u.id));
  let recipientIds: string[] = [];

  if (initialRow.target_type === 'all') {
    recipientIds = realUsers.map((u) => u.id);
  } else if (initialRow.target_type === 'online') {
    const onlineIds = Array.from(new Set(opts.getOnlineUserIds()));
    recipientIds = onlineIds.filter((id) => realUserIdSet.has(id));
  } else if (initialRow.target_type === 'group') {
    const groupIds = parseTargetUserIds(initialRow.target_user_ids_json);
    recipientIds = groupIds.filter((id) => realUserIdSet.has(id));
  }

  const notifContent = buildBonusNotificationContent({
    bonusTitle: initialRow.title,
    amount: initialRow.amount,
    customMessage: initialRow.message,
  });

  const creditedPayloads: Array<{ userId: string; payload: BonusReceivedPayload }> = [];

  const distributeTx = db.transaction(() => {
    let successCount = 0;
    let failedCount = 0;
    const errors: string[] = [];

    const insertDelivery = db.prepare(
      `INSERT OR IGNORE INTO bonus_deliveries (
         id, run_id, bonus_id, occurrence_key, user_id, amount, status, error_message, delivered_at
       ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
    );
    const updateUserHearts = db.prepare(
      'UPDATE users SET hearts = hearts + ?, updated_at = ? WHERE id = ? AND is_banned = 0'
    );
    const insertHeartTx = db.prepare(
      'INSERT INTO heart_transactions (id, user_id, match_id, amount, reason, created_at) VALUES (?, ?, NULL, ?, ?, ?)'
    );
    const insertNotif = db.prepare(
      'INSERT INTO notifications (id, user_id, type, title, body, is_read, created_at) VALUES (?, ?, ?, ?, ?, 0, ?)'
    );

    for (let idx = 0; idx < recipientIds.length; idx++) {
      const userId = recipientIds[idx];
      const spName = `sp_bonus_u_${idx}`;
      db.exec(`SAVEPOINT ${spName}`);
      try {
        opts.testBeforeUserCredit?.(userId);

        const deliveryRes = insertDelivery.run(
          crypto.randomUUID(),
          runId,
          initialRow.id,
          occurrenceKey,
          userId,
          initialRow.amount,
          'success',
          null,
          nowIso
        );

        if (deliveryRes.changes === 0) {
          // Strict per-user idempotency: already credited for this occurrence
          db.exec(`RELEASE SAVEPOINT ${spName}`);
          continue;
        }

        const updRes = updateUserHearts.run(initialRow.amount, nowIso, userId);
        if (updRes.changes === 0) {
          throw new Error('Foydalanuvchi faol holatda emas yoki topilmadi.');
        }

        insertHeartTx.run(
          crypto.randomUUID(),
          userId,
          initialRow.amount,
          `Bonus: ${initialRow.title}`,
          nowIso
        );

        const notifId = crypto.randomUUID();
        insertNotif.run(notifId, userId, 'reward', notifContent.title, notifContent.body, nowIso);

        creditedPayloads.push({
          userId,
          payload: {
            notificationId: notifId,
            title: notifContent.title,
            bonusTitle: initialRow.title,
            amount: initialRow.amount,
            message: initialRow.message ?? null,
          },
        });
        successCount += 1;
        db.exec(`RELEASE SAVEPOINT ${spName}`);
      } catch (err) {
        db.exec(`ROLLBACK TO SAVEPOINT ${spName}`);
        db.exec(`RELEASE SAVEPOINT ${spName}`);
        const errMsg = err instanceof Error ? err.message.slice(0, 220) : 'Noma‘lum xatolik';
        errors.push(`${userId}: ${errMsg}`);
        failedCount += 1;
        insertDelivery.run(
          crypto.randomUUID(),
          runId,
          initialRow.id,
          occurrenceKey,
          userId,
          initialRow.amount,
          'failed',
          errMsg,
          nowIso
        );
      }
    }

    const totalDistributed = successCount * initialRow.amount;
    const finalRunStatus: BonusRunStatus =
      recipientIds.length > 0 && successCount === 0 && failedCount > 0 ? 'failed' : 'completed';
    const completedAt = new Date().toISOString();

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
      errors.length > 0 ? errors.slice(0, 3).join(' | ').slice(0, 400) : null,
      completedAt,
      runId
    );

    if (initialRow.recurrence_type === 'once') {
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
      // Keep the scheduled recurring next_run_at intact after an ad-hoc manual run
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
          recurrenceMonthDay: initialRow.recurrence_month_day,
        },
        scheduledForMs + 60_000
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

  // Push real-time notifications after commit
  if (opts.onUserBonusCredited) {
    for (const item of creditedPayloads) {
      try {
        opts.onUserBonusCredited(item.userId, item.payload);
      } catch {
        // Non-fatal socket notification dispatch
      }
    }
  }

  const finalRunRow = db.prepare('SELECT * FROM bonus_runs WHERE id = ?').get(runId) as DbBonusRunRow;
  return {
    executed: true,
    run: mapBonusRunRow(finalRunRow),
    successCount: resultCounts.successCount,
    failedCount: resultCounts.failedCount,
  };
}

export function recoverStaleProcessingBonuses(nowMs: number = Date.now()): void {
  const nowIso = new Date(nowMs).toISOString();
  const stuckRows = db
    .prepare("SELECT * FROM scheduled_bonuses WHERE status = 'processing'")
    .all() as DbScheduledBonusRow[];

  for (const row of stuckRows) {
    const staleRun = db
      .prepare(
        "SELECT * FROM bonus_runs WHERE bonus_id = ? AND status = 'processing' ORDER BY started_at DESC LIMIT 1"
      )
      .get(row.id) as DbBonusRunRow | undefined;

    if (staleRun) {
      const counts = db
        .prepare(
          `SELECT
             SUM(CASE WHEN status = 'success' THEN 1 ELSE 0 END) as okCount,
             SUM(CASE WHEN status = 'failed' THEN 1 ELSE 0 END) as failCount
           FROM bonus_deliveries WHERE run_id = ?`
        )
        .get(staleRun.id) as { okCount: number | null; failCount: number | null };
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
        okCount > 0 || failCount === 0 ? 'completed' : 'failed',
        okCount,
        failCount,
        okCount * staleRun.amount_per_user,
        nowIso,
        staleRun.id
      );
    }

    if (row.recurrence_type === 'once') {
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
          recurrenceMonthDay: row.recurrence_month_day,
        },
        nowMs + 1000
      );
      db.prepare(
        "UPDATE scheduled_bonuses SET status = 'pending', next_run_at = ?, updated_at = ? WHERE id = ?"
      ).run(new Date(nextMs).toISOString(), nowIso, row.id);
    }
  }
}

export class BonusScheduler {
  private timer: NodeJS.Timeout | null = null;
  private isTicking = false;
  private getOnlineUserIds: () => string[];
  private onUserBonusCredited?: (userId: string, payload: BonusReceivedPayload) => void;

  constructor(deps: {
    getOnlineUserIds: () => string[];
    onUserBonusCredited?: (userId: string, payload: BonusReceivedPayload) => void;
  }) {
    this.getOnlineUserIds = deps.getOnlineUserIds;
    this.onUserBonusCredited = deps.onUserBonusCredited;
    recoverStaleProcessingBonuses();
  }

  start(intervalMs = 10_000): void {
    if (this.timer) return;
    this.tick();
    this.timer = setInterval(() => this.tick(), intervalMs);
  }

  stop(): void {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = null;
    }
  }

  tick(nowMs: number = Date.now()): ExecuteBonusResult[] {
    if (this.isTicking) return [];
    this.isTicking = true;
    const results: ExecuteBonusResult[] = [];
    try {
      const nowIso = new Date(nowMs).toISOString();
      const dueRows = db
        .prepare(
          `SELECT id FROM scheduled_bonuses
           WHERE status = 'pending'
             AND is_enabled = 1
             AND next_run_at IS NOT NULL
             AND next_run_at <= ?
           ORDER BY next_run_at ASC
           LIMIT 25`
        )
        .all(nowIso) as Array<{ id: string }>;

      for (const row of dueRows) {
        const res = executeBonusOccurrence({
          bonusId: row.id,
          nowMs,
          getOnlineUserIds: this.getOnlineUserIds,
          onUserBonusCredited: this.onUserBonusCredited,
        });
        results.push(res);
      }
    } finally {
      this.isTicking = false;
    }
    return results;
  }
}
