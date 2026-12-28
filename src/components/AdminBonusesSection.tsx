import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  Ban,
  CalendarClock,
  Check,
  Clock,
  Eye,
  Gift,
  Heart,
  Pause,
  Pencil,
  Play,
  Plus,
  Repeat,
  Search,
  Send,
  Trash2,
  Users,
  Wifi,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  AdminBonusesOverview,
  BonusDeliveryItem,
  BonusRecurrenceType,
  BonusRunHistoryItem,
  BonusRunStatus,
  BonusStatus,
  BonusTargetType,
  ScheduledBonusItem,
} from '../game/types';
import { parseStrictInteger } from '../utils/numberValidation';
import { ModalDialog, SkeletonBlock, useToast } from './UiPrimitives';

const PRESET_AMOUNTS = [10, 20, 50, 100];

const WEEKDAY_OPTIONS: Array<{ value: number; short: string; label: string }> = [
  { value: 1, short: 'Dush', label: 'Dushanba' },
  { value: 2, short: 'Sesh', label: 'Seshanba' },
  { value: 3, short: 'Chor', label: 'Chorshanba' },
  { value: 4, short: 'Pay', label: 'Payshanba' },
  { value: 5, short: 'Jum', label: 'Juma' },
  { value: 6, short: 'Shan', label: 'Shanba' },
  { value: 0, short: 'Yak', label: 'Yakshanba' },
];

function getTodayTashkentDateStr(): string {
  try {
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(new Date());
    const y = parts.find((p) => p.type === 'year')?.value ?? '2026';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  } catch {
    return new Date().toISOString().slice(0, 10);
  }
}

function formatTashkentTimestamp(iso: string | null | undefined): string {
  if (!iso) return '—';
  try {
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return new Intl.DateTimeFormat('uz-UZ', {
      timeZone: 'Asia/Tashkent',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).format(d);
  } catch {
    return iso;
  }
}

function targetTypeLabel(type: BonusTargetType, groupCount?: number): string {
  if (type === 'online') return 'Faqat onlayn foydalanuvchilar';
  if (type === 'group') {
    return typeof groupCount === 'number'
      ? `Tanlangan guruh (${groupCount} ta)`
      : 'Tanlangan guruh';
  }
  return 'Barcha foydalanuvchilar';
}

function recurrenceSummary(b: ScheduledBonusItem): string {
  if (b.recurrenceType === 'daily') return `Har kuni · ${b.scheduledTime}`;
  if (b.recurrenceType === 'weekly') {
    const dayName =
      WEEKDAY_OPTIONS.find((w) => w.value === b.recurrenceWeekday)?.label ?? 'Haftalik';
    return `Har ${dayName.toLowerCase()} · ${b.scheduledTime}`;
  }
  if (b.recurrenceType === 'monthly') {
    const dayNum = b.recurrenceMonthDay ?? Number(b.scheduledDate.split('-')[2] || 1);
    return `Har oyning ${dayNum}-kuni · ${b.scheduledTime}`;
  }
  return `Bir martalik · ${b.scheduledDate} ${b.scheduledTime}`;
}

function bonusStatusMeta(status: BonusStatus, isEnabled: boolean): {
  label: string;
  classes: string;
} {
  if (status === 'processing') {
    return {
      label: 'Tarqatilmoqda',
      classes: 'border-amber-400/50 bg-amber-950/50 text-amber-200',
    };
  }
  if (status === 'completed') {
    return {
      label: 'Yakunlandi',
      classes: 'border-emerald-500/45 bg-emerald-950/50 text-emerald-300',
    };
  }
  if (status === 'cancelled') {
    return {
      label: 'Bekor qilindi',
      classes: 'border-[#B93838]/55 bg-[#2A1010]/70 text-[#FCA5A5]',
    };
  }
  if (!isEnabled) {
    return {
      label: 'To‘xtatilgan',
      classes: 'border-[#9299A6]/45 bg-[#1B211E] text-[#C8CEC4]',
    };
  }
  return {
    label: 'Kutilmoqda',
    classes: 'border-[#D5AF65]/55 bg-[#262012] text-[#E6C785]',
  };
}

function runStatusMeta(status: BonusRunStatus): { label: string; classes: string } {
  if (status === 'processing') {
    return {
      label: 'Tarqatilmoqda',
      classes: 'border-amber-400/50 bg-amber-950/50 text-amber-200',
    };
  }
  if (status === 'cancelled') {
    return {
      label: 'Bekor qilindi',
      classes: 'border-[#9299A6]/45 bg-[#1B211E] text-[#C8CEC4]',
    };
  }
  if (status === 'failed') {
    return {
      label: 'Xatolik',
      classes: 'border-[#B93838]/55 bg-[#2A1010]/70 text-[#FCA5A5]',
    };
  }
  return {
    label: 'Yakunlandi',
    classes: 'border-emerald-500/45 bg-emerald-950/50 text-emerald-300',
  };
}

export function AdminBonusesSection({ refreshKey = 0 }: { refreshKey?: number }) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [data, setData] = useState<AdminBonusesOverview | null>(null);
  const [statusFilter, setStatusFilter] = useState<'all' | 'pending' | 'completed' | 'cancelled'>('all');

  // Form state (create or edit)
  const [editingId, setEditingId] = useState<string | null>(null);
  const [title, setTitle] = useState('');
  const [amountInput, setAmountInput] = useState('50');
  const [targetType, setTargetType] = useState<BonusTargetType>('all');
  const [selectedUserIds, setSelectedUserIds] = useState<string[]>([]);
  const [groupSearch, setGroupSearch] = useState('');
  const [recurrenceType, setRecurrenceType] = useState<BonusRecurrenceType>('once');
  const [scheduledDate, setScheduledDate] = useState(getTodayTashkentDateStr);
  const [scheduledTime, setScheduledTime] = useState('10:00');
  const [recurrenceWeekday, setRecurrenceWeekday] = useState<number>(5); // 5 = Juma
  const [recurrenceMonthDay, setRecurrenceMonthDay] = useState<string>('1');
  const [message, setMessage] = useState('');
  const [isEnabled, setIsEnabled] = useState(true);

  // Run detail modal
  const [runDetailsModal, setRunDetailsModal] = useState<{
    run: BonusRunHistoryItem;
    deliveries: BonusDeliveryItem[];
  } | null>(null);

  const loadOverview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.getAdminBonuses();
      setData(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bonuslar ma’lumotini yuklab bo‘lmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshKey]);

  const resetForm = useCallback(() => {
    setEditingId(null);
    setTitle('');
    setAmountInput('50');
    setTargetType('all');
    setSelectedUserIds([]);
    setGroupSearch('');
    setRecurrenceType('once');
    setScheduledDate(getTodayTashkentDateStr());
    setScheduledTime('10:00');
    setRecurrenceWeekday(5);
    setRecurrenceMonthDay('1');
    setMessage('');
    setIsEnabled(true);
  }, []);

  const startEditing = (bonus: ScheduledBonusItem) => {
    setEditingId(bonus.id);
    setTitle(bonus.title);
    setAmountInput(String(bonus.amount));
    setTargetType(bonus.targetType);
    setSelectedUserIds(bonus.targetUserIds);
    setRecurrenceType(bonus.recurrenceType);
    setScheduledDate(bonus.scheduledDate);
    setScheduledTime(bonus.scheduledTime);
    setRecurrenceWeekday(bonus.recurrenceWeekday ?? 5);
    setRecurrenceMonthDay(String(bonus.recurrenceMonthDay ?? Number(bonus.scheduledDate.split('-')[2] || 1)));
    setMessage(bonus.message ?? '');
    setIsEnabled(bonus.isEnabled);
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  const toggleGroupUser = (userId: string) => {
    setSelectedUserIds((prev) =>
      prev.includes(userId) ? prev.filter((id) => id !== userId) : [...prev, userId]
    );
  };

  const filteredCandidateUsers = useMemo(() => {
    const users = data?.selectableUsers ?? [];
    const q = groupSearch.trim().toLowerCase();
    if (!q) return users;
    return users.filter(
      (u) =>
        u.displayName.toLowerCase().includes(q) ||
        u.username.toLowerCase().includes(q) ||
        (u.telegramId && u.telegramId.includes(q))
    );
  }, [data?.selectableUsers, groupSearch]);

  const filteredBonuses = useMemo(() => {
    const list = data?.bonuses ?? [];
    if (statusFilter === 'all') return list;
    return list.filter((b) => b.status === statusFilter);
  }, [data?.bonuses, statusFilter]);

  const handleSubmitForm = async (e: React.FormEvent) => {
    e.preventDefault();
    const parsedAmt = parseStrictInteger(amountInput);
    if (parsedAmt === null || parsedAmt < 1 || parsedAmt > 100_000) {
      pushToast('Bonus miqdori 1 dan 100 000 🚬 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }
    if (title.trim().length < 2) {
      pushToast('Bonus nomini kiriting (kamida 2 ta belgi).', 'error');
      return;
    }
    if (targetType === 'group' && selectedUserIds.length === 0) {
      pushToast('Guruh uchun kamida 1 ta o‘yinchi tanlang.', 'error');
      return;
    }

    const parsedMonthDay = parseStrictInteger(recurrenceMonthDay);
    if (recurrenceType === 'monthly' && (parsedMonthDay === null || parsedMonthDay < 1 || parsedMonthDay > 31)) {
      pushToast('Oy kuni 1 dan 31 gacha butun son bo‘lishi kerak.', 'error');
      return;
    }

    setBusyId('bonus-form');
    try {
      const payload = {
        title: title.trim(),
        amount: parsedAmt,
        targetType,
        targetUserIds: targetType === 'group' ? selectedUserIds : undefined,
        recurrenceType,
        scheduledDate,
        scheduledTime,
        recurrenceWeekday: recurrenceType === 'weekly' ? recurrenceWeekday : null,
        recurrenceMonthDay: recurrenceType === 'monthly' ? parsedMonthDay : null,
        message: message.trim() || null,
        isEnabled,
      };

      if (editingId) {
        await api.adminUpdateBonus(editingId, payload);
        pushToast('Rejalashtirilgan bonus yangilandi.', 'success');
      } else {
        await api.adminCreateBonus(payload);
        pushToast('Yangi bonus jadvalga qo‘shildi!', 'success');
      }
      resetForm();
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bonus saqlanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleToggle = async (bonus: ScheduledBonusItem) => {
    setBusyId(`toggle-${bonus.id}`);
    try {
      const res = await api.adminToggleBonus(bonus.id, !bonus.isEnabled);
      pushToast(
        res.bonus.isEnabled ? `«${bonus.title}» faollashtirildi.` : `«${bonus.title}» vaqtincha to‘xtatildi.`,
        'info'
      );
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Holat o‘zgarmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleCancel = async (bonus: ScheduledBonusItem) => {
    setBusyId(`cancel-${bonus.id}`);
    try {
      await api.adminCancelBonus(bonus.id);
      pushToast(`«${bonus.title}» bekor qilindi.`, 'info');
      if (editingId === bonus.id) resetForm();
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bekor qilib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleRunNow = async (bonus: ScheduledBonusItem) => {
    setBusyId(`run-${bonus.id}`);
    try {
      const res = await api.adminRunBonusNow(bonus.id);
      pushToast(
        `«${bonus.title}» tarqatildi: ${res.successCount} ta o‘yinchiga +${bonus.amount} 🚬 berildi.`,
        'success'
      );
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tarqatib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleDelete = async (bonus: ScheduledBonusItem) => {
    setBusyId(`del-${bonus.id}`);
    try {
      await api.adminDeleteBonus(bonus.id);
      pushToast(`«${bonus.title}» o‘chirildi.`, 'info');
      if (editingId === bonus.id) resetForm();
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'O‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  const handleOpenRunDetails = async (runId: string) => {
    setBusyId(`details-${runId}`);
    try {
      const res = await api.getAdminBonusRunDetails(runId);
      setRunDetailsModal(res);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tafsilotlar yuklanmadi.', 'error');
    } finally {
      setBusyId(null);
    }
  };

  if (loading && !data) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
        </div>
        <SkeletonBlock className="h-72" />
      </div>
    );
  }

  const previewAmount = parseStrictInteger(amountInput) ?? 50;
  const previewTitle = title.trim() || 'Juma kungi maxsus bonus';

  return (
    <div className="space-y-6">
      {/* 1. Statistics strip */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        <div className="luxury-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] text-[#9299A6]">Faol rejalashtirilgan</p>
          <p className="font-mono-num text-2xl font-bold text-[#E6C785]">
            {data?.stats.activeScheduledCount ?? 0}
          </p>
          <p className="text-[10px] text-[#9299A6]">
            Jami jadval: {data?.stats.totalBonuses ?? 0}
          </p>
        </div>
        <div className="luxury-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] text-[#9299A6]">Tarqatilgan 🚬</p>
          <p className="font-mono-num text-2xl font-bold text-[#E6C785]">
            {data?.stats.totalHeartsDistributed ?? 0} 🚬
          </p>
          <p className="text-[10px] text-[#9299A6]">
            {data?.stats.totalRuns ?? 0} marta ishga tushgan
          </p>
        </div>
        <div className="luxury-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] text-[#9299A6]">Muvaffaqiyatli qabul</p>
          <p className="font-mono-num text-2xl font-bold text-emerald-300">
            {data?.stats.totalSuccessDeliveries ?? 0}
          </p>
          <p className="text-[10px] text-[#9299A6]">
            Xatoliklar: {data?.stats.totalFailedDeliveries ?? 0}
          </p>
        </div>
        <div className="luxury-card rounded-2xl p-4 space-y-1">
          <p className="text-[11px] text-[#9299A6]">Hozir onlayn o‘yinchilar</p>
          <p className="font-mono-num text-2xl font-bold text-[#F3F4F6]">
            {data?.stats.onlineUsersCount ?? 0}
          </p>
          <p className="text-[10px] font-mono-num text-[#9299A6] truncate">
            {data?.serverTashkentNow ?? 'Asia/Tashkent'}
          </p>
        </div>
      </section>

      {/* 2. Create / Edit Bonus Form + Notification Preview */}
      <section className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <form
          onSubmit={handleSubmitForm}
          className="xl:col-span-2 luxury-card rounded-2xl p-5 sm:p-6 space-y-4 text-xs"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[#D5AF65]/15 pb-3">
            <div className="flex items-center gap-2">
              <Gift className="w-5 h-5 text-[#E6C785]" />
              <h2 className="font-display text-xl font-bold text-[#E6C785]">
                {editingId ? 'Bonusni tahrirlash' : 'Yangi avtomatik bonus yaratish'}
              </h2>
            </div>
            <span className="inline-flex items-center gap-1.5 text-[11px] text-[#D5AF65] font-mono-num">
              <Clock className="w-3.5 h-3.5" />
              Asia/Tashkent (UTC+5)
            </span>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="space-y-1.5">
              <label htmlFor="bonus-title-input" className="block text-[#9299A6] font-medium">
                Bonus nomi
              </label>
              <input
                id="bonus-title-input"
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="Masalan: Juma kungi sovg‘a"
                maxLength={100}
                required
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6] focus:border-[#E6C785] focus:outline-none"
              />
            </div>

            <div className="space-y-1.5">
              <label htmlFor="bonus-amount-input" className="block text-[#9299A6] font-medium">
                Bonus miqdori (🚬)
              </label>
              <div className="flex items-center gap-2">
                <input
                  id="bonus-amount-input"
                  type="number"
                  min={1}
                  max={100000}
                  value={amountInput}
                  onChange={(e) => setAmountInput(e.target.value)}
                  required
                  className="w-28 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#E6C785] font-mono-num font-bold focus:border-[#E6C785] focus:outline-none"
                />
                <div className="flex flex-wrap gap-1.5">
                  {PRESET_AMOUNTS.map((amt) => (
                    <button
                      key={amt}
                      type="button"
                      onClick={() => setAmountInput(String(amt))}
                      className={`px-2.5 py-1.5 rounded-lg font-mono-num text-[11px] font-semibold border transition-colors ${
                        Number(amountInput) === amt
                          ? 'border-[#E6C785] bg-[#D5AF65]/25 text-[#E6C785]'
                          : 'border-[#D5AF65]/25 bg-[#090B10]/70 text-[#9299A6] hover:text-[#F3F4F6]'
                      }`}
                    >
                      +{amt} 🚬
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>

          {/* Target Audience */}
          <div className="space-y-2">
            <p className="text-[#9299A6] font-medium">Kimlarga beriladi</p>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              {[
                {
                  id: 'all' as const,
                  label: 'Barcha foydalanuvchilar',
                  sub: 'Barcha haqiqiy o‘yinchilar',
                  icon: Users,
                },
                {
                  id: 'online' as const,
                  label: 'Faqat hozir onlayn',
                  sub: `Onlayn: ${data?.stats.onlineUsersCount ?? 0} ta`,
                  icon: Wifi,
                },
                {
                  id: 'group' as const,
                  label: 'Tanlangan guruh',
                  sub: `${selectedUserIds.length} ta tanlangan`,
                  icon: Check,
                },
              ].map((opt) => {
                const Icon = opt.icon;
                const active = targetType === opt.id;
                return (
                  <button
                    key={opt.id}
                    type="button"
                    onClick={() => setTargetType(opt.id)}
                    className={`p-3 rounded-xl border text-left transition-all flex items-start gap-2.5 ${
                      active
                        ? 'border-[#E6C785] bg-[#D5AF65]/18 text-[#F3F4F6]'
                        : 'border-[#D5AF65]/20 bg-[#090B10]/70 text-[#9299A6] hover:border-[#D5AF65]/45'
                    }`}
                  >
                    <Icon
                      className={`w-4 h-4 shrink-0 mt-0.5 ${
                        active ? 'text-[#E6C785]' : 'text-[#9299A6]'
                      }`}
                    />
                    <div className="min-w-0">
                      <p className={`font-semibold ${active ? 'text-[#E6C785]' : 'text-[#F3F4F6]'}`}>
                        {opt.label}
                      </p>
                      <p className="text-[10px] text-[#9299A6] mt-0.5">{opt.sub}</p>
                    </div>
                  </button>
                );
              })}
            </div>

            {targetType === 'group' && (
              <div className="rounded-xl border border-[#D5AF65]/30 bg-[#090B10]/80 p-3 space-y-2.5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="relative flex-1 min-w-[180px]">
                    <Search className="w-3.5 h-3.5 text-[#9299A6] absolute left-2.5 top-1/2 -translate-y-1/2" />
                    <input
                      type="text"
                      value={groupSearch}
                      onChange={(e) => setGroupSearch(e.target.value)}
                      placeholder="Guruh uchun o‘yinchi qidirish..."
                      aria-label="Guruh o‘yinchilarini qidirish"
                      className="w-full pl-8 pr-3 py-1.5 rounded-lg bg-[#101827] border border-[#D5AF65]/25 text-[#F3F4F6] text-xs"
                    />
                  </div>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={() =>
                        setSelectedUserIds(filteredCandidateUsers.map((u) => u.id))
                      }
                      className="px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#E6C785] hover:bg-[#D5AF65]/15"
                    >
                      Barchasini belgilash
                    </button>
                    <button
                      type="button"
                      onClick={() => setSelectedUserIds([])}
                      className="px-2.5 py-1 rounded border border-[#D5AF65]/25 text-[#9299A6] hover:text-[#F3F4F6]"
                    >
                      Tozalash
                    </button>
                  </div>
                </div>
                <div className="max-h-40 overflow-y-auto noir-scrollbar grid grid-cols-1 sm:grid-cols-2 gap-1.5 pr-1">
                  {filteredCandidateUsers.length === 0 ? (
                    <p className="text-[11px] text-[#9299A6] py-2 col-span-2 text-center">
                      Mos o‘yinchi topilmadi.
                    </p>
                  ) : (
                    filteredCandidateUsers.map((u) => {
                      const checked = selectedUserIds.includes(u.id);
                      return (
                        <button
                          key={u.id}
                          type="button"
                          onClick={() => toggleGroupUser(u.id)}
                          className={`flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg border text-left transition-colors ${
                            checked
                              ? 'border-emerald-500/60 bg-emerald-950/35 text-[#F3F4F6]'
                              : 'border-[#D5AF65]/15 bg-[#101827]/80 text-[#9299A6] hover:border-[#D5AF65]/35'
                          }`}
                        >
                          <div className="min-w-0">
                            <p className="text-[11px] font-semibold truncate text-[#F3F4F6]">
                              {u.displayName}
                            </p>
                            <p className="text-[10px] text-[#9299A6] truncate">@{u.username}</p>
                          </div>
                          <span className="text-[10px] shrink-0">
                            {checked ? '✓ Tanlandi' : u.isOnline ? 'Onlayn' : ''}
                          </span>
                        </button>
                      );
                    })
                  )}
                </div>
              </div>
            )}
          </div>

          {/* Schedule & Recurrence */}
          <div className="space-y-3 pt-1">
            <div className="flex items-center gap-2 text-[#9299A6] font-medium">
              <Repeat className="w-3.5 h-3.5 text-[#D5AF65]" />
              <span>Takrorlanish jadvali va vaqt</span>
            </div>

            <div className="flex flex-wrap gap-2">
              {[
                { id: 'once' as const, label: 'Bir martalik' },
                { id: 'daily' as const, label: 'Har kuni' },
                { id: 'weekly' as const, label: 'Har hafta' },
                { id: 'monthly' as const, label: 'Har oyning kuni' },
              ].map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => setRecurrenceType(r.id)}
                  className={`px-3 py-1.5 rounded-lg border text-xs font-semibold transition-colors ${
                    recurrenceType === r.id
                      ? 'border-[#E6C785] bg-[#D5AF65]/22 text-[#E6C785]'
                      : 'border-[#D5AF65]/25 bg-[#090B10] text-[#9299A6] hover:text-[#F3F4F6]'
                  }`}
                >
                  {r.label}
                </button>
              ))}
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
              <div className="space-y-1">
                <label htmlFor="bonus-date-input" className="block text-[11px] text-[#9299A6]">
                  {recurrenceType === 'once' ? 'Beriladigan sana' : 'Boshlanish sanasi'}
                </label>
                <input
                  id="bonus-date-input"
                  type="date"
                  value={scheduledDate}
                  onChange={(e) => setScheduledDate(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6] font-mono-num"
                />
              </div>

              <div className="space-y-1">
                <label htmlFor="bonus-time-input" className="block text-[11px] text-[#9299A6]">
                  Vaqt (Asia/Tashkent)
                </label>
                <input
                  id="bonus-time-input"
                  type="time"
                  value={scheduledTime}
                  onChange={(e) => setScheduledTime(e.target.value)}
                  required
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6] font-mono-num"
                />
              </div>

              {recurrenceType === 'weekly' && (
                <div className="space-y-1">
                  <label htmlFor="bonus-weekday-select" className="block text-[11px] text-[#9299A6]">
                    Hafta kuni
                  </label>
                  <select
                    id="bonus-weekday-select"
                    value={recurrenceWeekday}
                    onChange={(e) => setRecurrenceWeekday(Number(e.target.value))}
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                  >
                    {WEEKDAY_OPTIONS.map((w) => (
                      <option key={w.value} value={w.value}>
                        Har {w.label}
                      </option>
                    ))}
                  </select>
                </div>
              )}

              {recurrenceType === 'monthly' && (
                <div className="space-y-1">
                  <label htmlFor="bonus-monthday-input" className="block text-[11px] text-[#9299A6]">
                    Oyning kuni (1–31)
                  </label>
                  <input
                    id="bonus-monthday-input"
                    type="number"
                    min={1}
                    max={31}
                    value={recurrenceMonthDay}
                    onChange={(e) => setRecurrenceMonthDay(e.target.value)}
                    required
                    className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6] font-mono-num"
                  />
                </div>
              )}
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="bonus-message-input" className="block text-[#9299A6] font-medium">
              Bonus haqida xabar (ixtiyoriy)
            </label>
            <textarea
              id="bonus-message-input"
              rows={2}
              value={message}
              onChange={(e) => setMessage(e.target.value)}
              maxLength={400}
              placeholder="Masalan: Juma muborak! Shahar klubi tomonidan maxsus sovg‘a."
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6] focus:border-[#E6C785] focus:outline-none"
            />
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-[#D5AF65]/15">
            <label className="inline-flex items-center gap-2.5 cursor-pointer select-none">
              <input
                type="checkbox"
                checked={isEnabled}
                onChange={(e) => setIsEnabled(e.target.checked)}
                className="w-4 h-4 accent-[#D5AF65] rounded"
              />
              <span className="text-[#F3F4F6] font-medium">
                Bonusni faol holatda saqlash (avtomatik ishlaydi)
              </span>
            </label>

            <div className="flex items-center gap-2">
              {editingId && (
                <button
                  type="button"
                  onClick={resetForm}
                  className="px-3.5 py-2 rounded-lg border border-[#D5AF65]/35 text-[#9299A6] hover:text-[#F3F4F6]"
                >
                  Bekor qilish
                </button>
              )}
              <button
                type="submit"
                disabled={busyId === 'bonus-form'}
                className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg brass-btn brass-sheen font-semibold disabled:opacity-50"
              >
                <Plus className="w-4 h-4" />
                {editingId ? 'O‘zgarishlarni saqlash' : 'Bonusni rejalashtirish'}
              </button>
            </div>
          </div>
        </form>

        {/* Live notification preview */}
        <div className="luxury-card rounded-2xl p-5 flex flex-col justify-between gap-4 text-xs">
          <div className="space-y-3">
            <div className="flex items-center gap-2">
              <Heart className="w-4 h-4 text-[#B93838] fill-[#B93838]" />
              <h3 className="font-display text-xl font-bold text-[#E6C785]">
                O‘yinchi xabarnomasi ko‘rinishi
              </h3>
            </div>
            <p className="text-[11px] text-[#9299A6]">
              Belgilangan vaqt kelganda har bir mos foydalanuvchining hisobiga yuraklar avtomatik qo‘shiladi va quyidagi bildirishnoma ko‘rsatiladi:
            </p>
            <div className="rounded-xl border border-[#D5AF65]/45 bg-[#101827] p-4 space-y-2 shadow-lg">
              <p className="text-sm font-bold text-[#E6C785]">🎁 Sizga sovg‘a bor!</p>
              <p className="text-xs font-semibold text-[#F3F4F6]">{previewTitle}!</p>
              {message.trim() && (
                <p className="text-xs text-[#F3F4F6]/85 whitespace-pre-line">{message.trim()}</p>
              )}
              <p className="text-xs font-semibold text-emerald-300 font-mono-num">
                Hisobingizga {previewAmount} 🚬 qo‘shildi.
              </p>
              <p className="text-[11px] text-[#9299A6]">
                O‘yinni davom ettiring va maroqli vaqt o‘tkazing!
              </p>
            </div>
          </div>
          <p className="text-[11px] text-[#9299A6] border-t border-[#D5AF65]/15 pt-3">
            Server panel yopiq bo‘lganda ham jadvalni avtomatik bajaradi va bitta bonus bir foydalanuvchiga ikki marta berilishidan himoyalangan.
          </p>
        </div>
      </section>

      {/* 3. Next Scheduled Bonuses (Keyingi rejalashtirilgan bonuslar) */}
      <section className="luxury-card rounded-2xl p-5 space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <CalendarClock className="w-5 h-5 text-[#E6C785]" />
            <h3 className="font-display text-xl font-bold text-[#E6C785]">
              Keyingi rejalashtirilgan bonuslar
            </h3>
          </div>
          <span className="text-[11px] text-[#9299A6] font-mono-num">
            {data?.upcoming.length ?? 0} ta navbatda
          </span>
        </div>

        {!data || data.upcoming.length === 0 ? (
          <p className="text-xs text-[#9299A6] py-3">
            Hozircha navbatda turgan bonuslar yo‘q. Yuqoridagi forma orqali yangi bonus qo‘shing.
          </p>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-3">
            {data.upcoming.map((b) => {
              const meta = bonusStatusMeta(b.status, b.isEnabled);
              return (
                <div
                  key={b.id}
                  className="rounded-xl border border-[#D5AF65]/30 bg-[#090B10]/75 p-4 flex flex-col justify-between gap-3 text-xs"
                >
                  <div className="space-y-1.5">
                    <div className="flex items-start justify-between gap-2">
                      <p className="font-semibold text-[#F3F4F6] text-sm">{b.title}</p>
                      <span
                        className={`px-2 py-0.5 rounded border text-[10px] font-semibold shrink-0 ${meta.classes}`}
                      >
                        {meta.label}
                      </span>
                    </div>
                    <p className="font-mono-num text-base font-bold text-[#E6C785]">
                      +{b.amount} 🚬
                    </p>
                    <p className="text-[11px] text-[#F3F4F6]/85">
                      {targetTypeLabel(b.targetType, b.targetUserIds.length)}
                    </p>
                    <p className="text-[11px] text-[#9299A6]">{recurrenceSummary(b)}</p>
                    <p className="text-[11px] font-mono-num text-emerald-300">
                      Keyingi vaqt: {formatTashkentTimestamp(b.nextRunAt)} (Toshkent)
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 pt-2 border-t border-[#D5AF65]/15">
                    <button
                      type="button"
                      disabled={busyId === `toggle-${b.id}`}
                      onClick={() => void handleToggle(b)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#F3F4F6] hover:bg-[#1B202B] text-[11px]"
                    >
                      {b.isEnabled ? <Pause className="w-3 h-3" /> : <Play className="w-3 h-3" />}
                      {b.isEnabled ? 'To‘xtatish' : 'Yoqish'}
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `run-${b.id}`}
                      onClick={() => void handleRunNow(b)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-emerald-500/45 text-emerald-300 hover:bg-emerald-950/40 text-[11px]"
                    >
                      <Send className="w-3 h-3" />
                      Hozir berish
                    </button>
                    <button
                      type="button"
                      onClick={() => startEditing(b)}
                      aria-label={`${b.title} tahrirlash`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px]"
                    >
                      <Pencil className="w-3 h-3" />
                      Tahrir
                    </button>
                    <button
                      type="button"
                      disabled={busyId === `cancel-${b.id}`}
                      onClick={() => void handleCancel(b)}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B93838]/45 text-[#FCA5A5] hover:bg-[#B52B35]/25 text-[11px]"
                    >
                      <Ban className="w-3 h-3" />
                      Bekor
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 4. All Bonus Rules List */}
      <section className="luxury-card rounded-2xl p-5 space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold text-[#E6C785]">
            Barcha bonus jadvallari
          </h3>
          <div className="flex flex-wrap gap-1.5 text-[11px]">
            {(
              [
                ['all', 'Hammasi'],
                ['pending', 'Kutilmoqda'],
                ['completed', 'Yakunlandi'],
                ['cancelled', 'Bekor qilindi'],
              ] as const
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setStatusFilter(key)}
                className={`px-3 py-1 rounded-lg border font-medium transition-colors ${
                  statusFilter === key
                    ? 'border-[#E6C785] bg-[#D5AF65]/20 text-[#E6C785]'
                    : 'border-[#D5AF65]/20 text-[#9299A6] hover:text-[#F3F4F6]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>
        </div>

        {filteredBonuses.length === 0 ? (
          <p className="text-xs text-[#9299A6] py-3">Bu toifada bonuslar topilmadi.</p>
        ) : (
          <div className="divide-y divide-[#D5AF65]/10">
            {filteredBonuses.map((b) => {
              const meta = bonusStatusMeta(b.status, b.isEnabled);
              return (
                <div
                  key={b.id}
                  className="py-3 flex flex-col md:flex-row md:items-center justify-between gap-3 text-xs"
                >
                  <div className="space-y-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-semibold text-[#F3F4F6] text-sm">{b.title}</span>
                      <span className="font-mono-num font-bold text-[#E6C785]">+{b.amount} 🚬</span>
                      <span className={`px-2 py-0.5 rounded border text-[10px] ${meta.classes}`}>
                        {meta.label}
                      </span>
                    </div>
                    <p className="text-[11px] text-[#9299A6]">
                      {targetTypeLabel(b.targetType, b.targetUserIds.length)} · {recurrenceSummary(b)} ·{' '}
                      {b.nextRunAt
                        ? `Keyingi: ${formatTashkentTimestamp(b.nextRunAt)}`
                        : b.lastRunAt
                          ? `Oxirgi: ${formatTashkentTimestamp(b.lastRunAt)}`
                          : 'Bajarilgan'}
                    </p>
                  </div>

                  <div className="flex flex-wrap items-center gap-1.5 shrink-0">
                    {b.status === 'pending' && (
                      <>
                        <button
                          type="button"
                          disabled={busyId === `toggle-${b.id}`}
                          onClick={() => void handleToggle(b)}
                          className="px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#F3F4F6] hover:bg-[#1B202B] text-[11px]"
                        >
                          {b.isEnabled ? 'To‘xtatish' : 'Yoqish'}
                        </button>
                        <button
                          type="button"
                          onClick={() => startEditing(b)}
                          className="px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px]"
                        >
                          Tahrirlash
                        </button>
                      </>
                    )}
                    <button
                      type="button"
                      disabled={busyId === `del-${b.id}`}
                      onClick={() => void handleDelete(b)}
                      aria-label={`${b.title} o‘chirish`}
                      className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#B93838]/40 text-[#FCA5A5] hover:bg-[#B52B35]/25 text-[11px]"
                    >
                      <Trash2 className="w-3 h-3" />
                      O‘chirish
                    </button>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* 5. Bonus History (Bonuslar tarixi) */}
      <section className="luxury-card rounded-2xl overflow-hidden">
        <div className="px-5 py-4 border-b border-[#D5AF65]/15 flex items-center justify-between gap-2">
          <h3 className="font-display text-xl font-bold text-[#E6C785]">Bonuslar tarixi</h3>
          <span className="text-[11px] text-[#9299A6] font-mono-num">
            {data?.history.length ?? 0} ta yozuv
          </span>
        </div>

        {!data || data.history.length === 0 ? (
          <p className="text-xs text-[#9299A6] p-5">
            Hali birorta bonus tarqatilmagan. Avtomatik yoki qo‘lda bonus yuborilganda shu yerda ko‘rinadi.
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#090B10]/80 text-[#9299A6] border-b border-[#D5AF65]/15">
                <tr>
                  <th className="px-4 py-3 font-medium">Bonus nomi</th>
                  <th className="px-4 py-3 font-medium">Berilgan vaqt (Toshkent)</th>
                  <th className="px-4 py-3 font-medium text-right">Miqdor / o‘yinchi</th>
                  <th className="px-4 py-3 font-medium text-right">O‘yinchilar</th>
                  <th className="px-4 py-3 font-medium text-right">Muvaffaqiyatli</th>
                  <th className="px-4 py-3 font-medium text-right">Xatolik</th>
                  <th className="px-4 py-3 font-medium">Holat</th>
                  <th className="px-4 py-3 font-medium text-right">Tafsilot</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D5AF65]/10">
                {data.history.map((run) => {
                  const st = runStatusMeta(run.status);
                  return (
                    <tr key={run.id} className="hover:bg-[#1B202B]/55 transition-colors">
                      <td className="px-4 py-3">
                        <p className="font-semibold text-[#F3F4F6]">{run.bonusTitle}</p>
                        <p className="text-[10px] text-[#9299A6]">
                          {targetTypeLabel(run.targetType, run.targetType === 'group' ? run.eligibleCount : undefined)} · Jami: {run.totalHeartsDistributed} 🚬
                        </p>
                      </td>
                      <td className="px-4 py-3 font-mono-num text-[11px] text-[#F3F4F6]/85 whitespace-nowrap">
                        {formatTashkentTimestamp(run.completedAt ?? run.startedAt)}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-right font-bold text-[#E6C785] whitespace-nowrap">
                        +{run.amountPerUser} 🚬
                      </td>
                      <td className="px-4 py-3 font-mono-num text-right text-[#F3F4F6]">
                        {run.eligibleCount}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-right text-emerald-300 font-semibold">
                        {run.successCount}
                      </td>
                      <td className="px-4 py-3 font-mono-num text-right text-[#FCA5A5]">
                        {run.failedCount}
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${st.classes}`}>
                          {st.label}
                        </span>
                      </td>
                      <td className="px-4 py-3 text-right">
                        <button
                          type="button"
                          disabled={busyId === `details-${run.id}`}
                          onClick={() => void handleOpenRunDetails(run.id)}
                          aria-label={`${run.bonusTitle} tafsilotlari`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-[#D5AF65]/35 text-[#E6C785] hover:bg-[#D5AF65]/15 text-[11px]"
                        >
                          <Eye className="w-3 h-3" />
                          Ko‘rish
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Run Detail Modal */}
      <ModalDialog
        open={Boolean(runDetailsModal)}
        title={runDetailsModal ? `${runDetailsModal.run.bonusTitle} — tarqatish tafsiloti` : ''}
        onClose={() => setRunDetailsModal(null)}
      >
        {runDetailsModal && (
          <div className="space-y-3 text-xs">
            <div className="grid grid-cols-3 gap-2 text-center rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/80 p-3">
              <div>
                <p className="text-[10px] text-[#9299A6]">Miqdor</p>
                <p className="font-mono-num font-bold text-[#E6C785]">
                  +{runDetailsModal.run.amountPerUser} 🚬
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#9299A6]">Muvaffaqiyatli</p>
                <p className="font-mono-num font-bold text-emerald-300">
                  {runDetailsModal.run.successCount}
                </p>
              </div>
              <div>
                <p className="text-[10px] text-[#9299A6]">Xatolik</p>
                <p className="font-mono-num font-bold text-[#FCA5A5]">
                  {runDetailsModal.run.failedCount}
                </p>
              </div>
            </div>

            {runDetailsModal.run.errorSummary && (
              <p className="text-[11px] text-[#FCA5A5] bg-[#2A1010]/70 border border-[#B93838]/50 rounded-lg px-3 py-2">
                {runDetailsModal.run.errorSummary}
              </p>
            )}

            <div className="max-h-64 overflow-y-auto noir-scrollbar divide-y divide-[#D5AF65]/10 pr-1">
              {runDetailsModal.deliveries.length === 0 ? (
                <p className="text-[#9299A6] py-4 text-center">
                  Ushbu tarqatishda qabul qiluvchi foydalanuvchilar bo‘lmagan.
                </p>
              ) : (
                runDetailsModal.deliveries.map((d) => (
                  <div key={d.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F3F4F6] truncate">
                        {d.displayName}{' '}
                        <span className="text-[#9299A6] font-normal">@{d.username}</span>
                      </p>
                      {d.errorMessage && (
                        <p className="text-[10px] text-[#FCA5A5]">{d.errorMessage}</p>
                      )}
                    </div>
                    <span
                      className={`font-mono-num shrink-0 font-semibold ${
                        d.status === 'success' ? 'text-emerald-300' : 'text-[#FCA5A5]'
                      }`}
                    >
                      {d.status === 'success' ? `+${d.amount} 🚬` : 'Xatolik'}
                    </span>
                  </div>
                ))
              )}
            </div>
          </div>
        )}
      </ModalDialog>
    </div>
  );
}
