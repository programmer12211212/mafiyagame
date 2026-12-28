import { useCallback, useEffect, useState } from 'react';
import {
  Ban,
  Flame,
  Gift,
  Pencil,
  Plus,
  RefreshCw,
  ShieldAlert,
  Sparkles,
  Swords,
  Trash2,
  Upload,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BattleAdminOverview,
  BattleGiftCategory,
  BattleGiftEffectType,
  BattleGiftTier,
  BattlePromoItem,
  BattleSettings,
  GiftCatalogItem,
} from '../game/types';
import { formatGiftEffectShort } from '../battle/giftRules';
import { parseStrictInteger } from '../utils/numberValidation';
import { ModalDialog, SkeletonBlock, useToast } from './UiPrimitives';

export function AdminBattleSection({
  refreshKey = 0,
  onSettingsChanged,
}: {
  refreshKey?: number;
  onSettingsChanged?: (settings: BattleSettings) => void;
}) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [overview, setOverview] = useState<BattleAdminOverview | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  // Settings form state
  const [enabled, setEnabled] = useState(true);
  const [durationSec, setDurationSec] = useState('180');
  const [inviteExpirySec, setInviteExpirySec] = useState('300');
  const [viewerLimit, setViewerLimit] = useState('500');
  const [giftRatePerMin, setGiftRatePerMin] = useState('60');
  const [winnerBonusPct, setWinnerBonusPct] = useState('5');
  const [disconnectGraceSec, setDisconnectGraceSec] = useState('45');
  const [refundOnCancel, setRefundOnCancel] = useState(true);

  // New gift form state
  const [newSlug, setNewSlug] = useState('');
  const [newName, setNewName] = useState('');
  const [newIcon, setNewIcon] = useState('🎁');
  const [newCategory, setNewCategory] = useState<BattleGiftCategory>('oddiy');
  const [newDesc, setNewDesc] = useState('');
  const [newPrice, setNewPrice] = useState('50');
  const [newBasePoints, setNewBasePoints] = useState('60');
  const [newEffectType, setNewEffectType] = useState<BattleGiftEffectType>('points');
  const [newTier, setNewTier] = useState<BattleGiftTier>('rare');
  const [newImage, setNewImage] = useState('');
  const [newAnimation, setNewAnimation] = useState('');
  const [newSortOrder, setNewSortOrder] = useState('10');

  // Edit gift modal
  const [editGift, setEditGift] = useState<GiftCatalogItem | null>(null);
  const [editName, setEditName] = useState('');
  const [editIcon, setEditIcon] = useState('🎁');
  const [editCategory, setEditCategory] = useState<BattleGiftCategory>('oddiy');
  const [editDesc, setEditDesc] = useState('');
  const [editPrice, setEditPrice] = useState('1');
  const [editBasePoints, setEditBasePoints] = useState('1');
  const [editEffectType, setEditEffectType] = useState<BattleGiftEffectType>('points');
  const [editTier, setEditTier] = useState<BattleGiftTier>('common');
  const [editImage, setEditImage] = useState('');
  const [editAnimation, setEditAnimation] = useState('');
  const [editSortOrder, setEditSortOrder] = useState('1');
  const [editActive, setEditActive] = useState(true);

  // New promo form state
  const [promoTitle, setPromoTitle] = useState('');
  const [promoDesc, setPromoDesc] = useState('');
  const [promoType, setPromoType] = useState<BattlePromoItem['promoType']>('multiplier');
  const [promoMultiplier, setPromoMultiplier] = useState('2');
  const [promoBonusHearts, setPromoBonusHearts] = useState('10');
  const [promoMinHearts, setPromoMinHearts] = useState('1');
  const [promoMaxPerUser, setPromoMaxPerUser] = useState('5');

  const syncFormFromSettings = useCallback((s: BattleSettings) => {
    setEnabled(s.enabled);
    setDurationSec(String(s.durationSec));
    setInviteExpirySec(String(s.inviteExpirySec));
    setViewerLimit(String(s.viewerLimit));
    setGiftRatePerMin(String(s.giftRatePerMin));
    setWinnerBonusPct(String(s.winnerBonusPct));
    setDisconnectGraceSec(String(s.disconnectGraceSec));
    setRefundOnCancel(s.refundOnCancel);
  }, []);

  const loadOverview = useCallback(async () => {
    try {
      const data = await api.getAdminBattleOverview();
      setOverview(data);
      syncFormFromSettings(data.settings);
      onSettingsChanged?.(data.settings);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Battle ma’lumotlari yuklanmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [pushToast, syncFormFromSettings, onSettingsChanged]);

  useEffect(() => {
    void loadOverview();
  }, [loadOverview, refreshKey]);

  const handleSaveSettings = async (e: React.FormEvent) => {
    e.preventDefault();
    const dSec = parseStrictInteger(durationSec);
    const eSec = parseStrictInteger(inviteExpirySec);
    const vLim = parseStrictInteger(viewerLimit);
    const gRate = parseStrictInteger(giftRatePerMin);
    const wBonus = parseStrictInteger(winnerBonusPct);
    const gGrace = parseStrictInteger(disconnectGraceSec);

    if (dSec === null || dSec < 30 || dSec > 1800) {
      pushToast('Battle davomiyligi 30–1800 soniya bo‘lishi kerak.', 'error');
      return;
    }
    if (eSec === null || eSec < 30 || eSec > 3600) {
      pushToast('Taklif muddati 30–3600 soniya bo‘lishi kerak.', 'error');
      return;
    }
    if (vLim === null || vLim < 10 || vLim > 5000) {
      pushToast('Tomoshabin limiti 10–5000 oralig‘ida bo‘lishi kerak.', 'error');
      return;
    }
    if (gRate === null || gRate < 5 || gRate > 600) {
      pushToast('Sovg‘a tezligi limiti 5–600/daq bo‘lishi kerak.', 'error');
      return;
    }
    if (wBonus === null || wBonus < 0 || wBonus > 50) {
      pushToast('G‘olib bonusi 0–50% bo‘lishi kerak.', 'error');
      return;
    }
    if (gGrace === null || gGrace < 10 || gGrace > 300) {
      pushToast('Uzilish kutish vaqti 10–300s bo‘lishi kerak.', 'error');
      return;
    }

    setBusyKey('settings');
    try {
      const res = await api.updateAdminBattleSettings({
        enabled,
        durationSec: dSec,
        inviteExpirySec: eSec,
        viewerLimit: vLim,
        giftRatePerMin: gRate,
        winnerBonusPct: wBonus,
        disconnectGraceSec: gGrace,
        refundOnCancel,
      });
      onSettingsChanged?.(res.settings);
      pushToast('Battle sozlamalari saqlandi.', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Saqlanmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAssetUpload = (
    file: File | undefined,
    kind: 'image' | 'animation',
    onUrl: (url: string) => void
  ) => {
    if (!file) return;
    if (file.size > (kind === 'image' ? 512 * 1024 : 200 * 1024)) {
      pushToast(
        kind === 'image'
          ? 'Rasm hajmi 512 KB dan oshmasligi kerak.'
          : 'Animatsiya JSON 200 KB dan oshmasligi kerak.',
        'error'
      );
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setBusyKey(`upload-${kind}`);
      try {
        const res = await api.uploadAdminBattleAsset(dataUrl, kind);
        onUrl(res.url);
        pushToast('Fayl muvaffaqiyatli yuklandi.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Fayl yuklanmadi.', 'error');
      } finally {
        setBusyKey(null);
      }
    };
    reader.readAsDataURL(file);
  };

  const handleCreateGift = async (e: React.FormEvent) => {
    e.preventDefault();
    const price = parseStrictInteger(newPrice);
    const pts = parseStrictInteger(newBasePoints) ?? 0;
    const sort = parseStrictInteger(newSortOrder) ?? 10;
    if (price === null || price < 1 || price > 100000) {
      pushToast('Narx 1 dan 100 000 🚬 gacha bo‘lishi kerak.', 'error');
      return;
    }
    setBusyKey('create-gift');
    try {
      await api.createAdminBattleGift({
        slug: newSlug.trim(),
        name: newName.trim(),
        icon: newIcon.trim() || '🎁',
        category: newCategory,
        description: newDesc.trim(),
        image: newImage.trim(),
        animation: newAnimation.trim(),
        heartPrice: price,
        basePoints: pts,
        effectType: newEffectType,
        tier: newTier,
        sortOrder: sort,
        isActive: true,
      });
      setNewSlug('');
      setNewName('');
      setNewDesc('');
      pushToast('Yangi sovg‘a katalogga qo‘shildi.', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sovg‘a qo‘shilmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const openEditGiftModal = (g: GiftCatalogItem) => {
    setEditGift(g);
    setEditName(g.name);
    setEditIcon(g.icon || '🎁');
    setEditCategory(g.category);
    setEditDesc(g.description);
    setEditPrice(String(g.heartPrice));
    setEditBasePoints(String(g.basePoints));
    setEditEffectType(g.effectType);
    setEditTier(g.tier);
    setEditImage(g.image);
    setEditAnimation(g.animation);
    setEditSortOrder(String(g.sortOrder));
    setEditActive(g.isActive);
  };

  const handleSaveGiftEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editGift) return;
    const price = parseStrictInteger(editPrice);
    const pts = parseStrictInteger(editBasePoints) ?? 0;
    const sort = parseStrictInteger(editSortOrder) ?? 1;
    if (price === null || price < 1 || price > 100000) {
      pushToast('Narx 1 dan 100 000 🚬 gacha bo‘lishi kerak.', 'error');
      return;
    }
    setBusyKey(`edit-gift-${editGift.id}`);
    try {
      await api.updateAdminBattleGift(editGift.id, {
        name: editName.trim(),
        icon: editIcon.trim() || '🎁',
        category: editCategory,
        description: editDesc.trim(),
        heartPrice: price,
        basePoints: pts,
        effectType: editEffectType,
        tier: editTier,
        image: editImage.trim(),
        animation: editAnimation.trim(),
        sortOrder: sort,
        isActive: editActive,
      });
      setEditGift(null);
      pushToast('Sovg‘a yangilandi.', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sovg‘a yangilanmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeleteGift = async (giftId: string) => {
    setBusyKey(`del-gift-${giftId}`);
    try {
      await api.deleteAdminBattleGift(giftId);
      pushToast('Sovg‘a katalogdan o‘chirildi (soft-delete).', 'info');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'O‘chirib bo‘lmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreatePromo = async (e: React.FormEvent) => {
    e.preventDefault();
    const minH = parseStrictInteger(promoMinHearts) ?? 1;
    const maxU = parseStrictInteger(promoMaxPerUser) ?? 5;
    const mult = Number(promoMultiplier) || 1.5;
    const bonusH = parseStrictInteger(promoBonusHearts) ?? 0;

    setBusyKey('create-promo');
    try {
      await api.createAdminBattlePromo({
        title: promoTitle.trim(),
        description: promoDesc.trim(),
        promoType,
        multiplier: promoType === 'multiplier' ? mult : 1,
        bonusHearts: promoType !== 'multiplier' ? bonusH : 0,
        minGiftHearts: minH,
        maxUsesPerUser: maxU,
        isActive: true,
      });
      setPromoTitle('');
      setPromoDesc('');
      pushToast('Battle aksiyasi yaratildi.', 'success');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Aksiya yaratilmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleTogglePromo = async (p: BattlePromoItem) => {
    setBusyKey(`promo-${p.id}`);
    try {
      await api.toggleAdminBattlePromo(p.id, !p.isActive);
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Aksiya holati o‘zgarmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleDeletePromo = async (promoId: string) => {
    setBusyKey(`del-promo-${promoId}`);
    try {
      await api.deleteAdminBattlePromo(promoId);
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Aksiya o‘chirilmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAdminCancelBattle = async (battleId: string) => {
    setBusyKey(`cancel-${battleId}`);
    try {
      await api.adminCancelBattle(battleId, 'Administrator tomonidan bekor qilindi.');
      pushToast('Battle bekor qilindi.', 'info');
      await loadOverview();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bekor qilinmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading || !overview) {
    return (
      <div className="space-y-4">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
          <SkeletonBlock className="h-20" />
        </div>
        <SkeletonBlock className="h-64" />
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* KPI Cards */}
      <section className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
        {[
          { label: 'Faol battle’lar', value: overview.kpis.activeBattles, accent: 'text-[#7DD3FC]' },
          { label: 'Kutilayotgan', value: overview.kpis.waitingBattles, accent: 'text-[#FFC857]' },
          { label: 'Bugun yakunlangan', value: overview.kpis.finishedToday, accent: 'text-emerald-300' },
          { label: 'Onlayn tomoshabinlar', value: overview.kpis.onlineSpectatorsCount, accent: 'text-[#D8B4FE]' },
          { label: 'Sovg‘alar hajmi', value: `${overview.kpis.totalGiftVolumeHearts} 🚬`, accent: 'text-[#E6C785]' },
          { label: 'Yuborilgan sovg‘alar', value: overview.kpis.totalGiftCount, accent: 'text-[#F3F4F6]' },
          { label: 'Jami battle’lar', value: overview.kpis.totalBattles, accent: 'text-[#F3F4F6]' },
          { label: 'Shubhali signallar', value: overview.kpis.suspiciousFlagsCount, accent: 'text-[#FCA5A5]' },
        ].map((kpi) => (
          <div key={kpi.label} className="luxury-card rounded-2xl p-4 space-y-1">
            <p className="text-[11px] text-[#9299A6]">{kpi.label}</p>
            <p className={`font-mono-num text-2xl font-bold ${kpi.accent}`}>{kpi.value}</p>
          </div>
        ))}
      </section>

      {/* Feature Flag & Rules Form */}
      <section className="luxury-card rounded-2xl p-5 space-y-4 text-xs">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-xl font-bold text-[#E6C785] flex items-center gap-2">
              <Swords className="w-5 h-5 text-[#2E9BFF]" />
              Live Battle tizimi sozlamalari
            </h2>
            <p className="text-[#9299A6]">
              Live Battle tizimini yoqish/o‘chirish, standart davomiylik, qaytarish siyosati va xavfsizlik limitlari.
            </p>
          </div>
          <button
            type="button"
            onClick={() => void loadOverview()}
            className="px-3 py-1.5 rounded-lg border border-[#D5AF65]/35 text-[#E6C785] inline-flex items-center gap-1.5"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Yangilash
          </button>
        </div>

        <form onSubmit={handleSaveSettings} className="space-y-4">
          <div className="flex flex-wrap gap-6">
            <label className="inline-flex items-center gap-2 text-[#F3F4F6] font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={enabled}
                onChange={(e) => setEnabled(e.target.checked)}
                className="accent-[#2E9BFF] w-4 h-4"
              />
              Live Battle tizimi faol
            </label>
            <label className="inline-flex items-center gap-2 text-[#F3F4F6] font-semibold cursor-pointer">
              <input
                type="checkbox"
                checked={refundOnCancel}
                onChange={(e) => setRefundOnCancel(e.target.checked)}
                className="accent-[#D5AF65] w-4 h-4"
              />
              Bekor qilinganda sovg‘a yuraklarini egalariga qaytarish
            </label>
          </div>

          <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-3">
            <div>
              <label className="block text-[#9299A6] mb-1">Davomiylik (soniya)</label>
              <input
                type="number"
                min={30}
                max={1800}
                value={durationSec}
                onChange={(e) => setDurationSec(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#9299A6] mb-1">Taklif muddati (s)</label>
              <input
                type="number"
                min={30}
                max={3600}
                value={inviteExpirySec}
                onChange={(e) => setInviteExpirySec(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#9299A6] mb-1">Tomoshabin limiti</label>
              <input
                type="number"
                min={10}
                max={5000}
                value={viewerLimit}
                onChange={(e) => setViewerLimit(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#9299A6] mb-1">Sovg‘a/daq limiti</label>
              <input
                type="number"
                min={5}
                max={600}
                value={giftRatePerMin}
                onChange={(e) => setGiftRatePerMin(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#9299A6] mb-1">G‘olib bonusi (%)</label>
              <input
                type="number"
                min={0}
                max={50}
                value={winnerBonusPct}
                onChange={(e) => setWinnerBonusPct(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#9299A6] mb-1">Uzilish kutish (s)</label>
              <input
                type="number"
                min={10}
                max={300}
                value={disconnectGraceSec}
                onChange={(e) => setDisconnectGraceSec(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
          </div>

          <div className="flex justify-end">
            <button
              type="submit"
              disabled={busyKey === 'settings'}
              className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
            >
              Sozlamalarni saqlash
            </button>
          </div>
        </form>
      </section>

      {/* Gift Catalog CRUD */}
      <section className="luxury-card rounded-2xl p-5 space-y-5 text-xs">
        <h2 className="font-display text-xl font-bold text-[#E6C785] flex items-center gap-2">
          <Gift className="w-5 h-5 text-[#FFC857]" />
          Sovg‘alar katalogi ({overview.gifts.length})
        </h2>

        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">
          {overview.gifts.map((g) => (
            <div
              key={g.id}
              className="rounded-xl border border-[#D5AF65]/25 bg-[#090B10]/80 p-3.5 flex flex-col justify-between gap-3"
            >
              <div className="flex items-start gap-3">
                {g.image ? (
                  <img
                    src={g.image}
                    alt={g.name}
                    className="w-12 h-12 rounded-xl object-contain bg-white/5 p-1 border border-[#D5AF65]/20 shrink-0"
                  />
                ) : (
                  <span className="w-12 h-12 rounded-xl bg-white/5 border border-[#D5AF65]/20 flex items-center justify-center text-2xl shrink-0">
                    {g.icon || '🎁'}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <div className="flex items-center justify-between gap-1">
                    <p className="font-bold text-sm text-[#F3F4F6] truncate">
                      {g.icon} {g.name}
                    </p>
                    <span className="font-mono-num font-bold text-[#FFC857] shrink-0">
                      {g.heartPrice} 🚬
                    </span>
                  </div>
                  <p className="text-[11px] text-[#9299A6] uppercase">
                    {g.category} · {formatGiftEffectShort(g)} · {g.isActive ? 'Faol' : 'O‘chirilgan'}
                  </p>
                  <p className="text-[11px] text-[#9299A6] line-clamp-2 mt-0.5">{g.description}</p>
                </div>
              </div>
              <div className="flex items-center justify-end gap-2">
                <button
                  type="button"
                  onClick={() => openEditGiftModal(g)}
                  className="px-2.5 py-1.5 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] inline-flex items-center gap-1"
                >
                  <Pencil className="w-3 h-3" />
                  Tahrirlash
                </button>
                <button
                  type="button"
                  disabled={busyKey === `del-gift-${g.id}`}
                  onClick={() => handleDeleteGift(g.id)}
                  className="px-2.5 py-1.5 rounded-lg border border-rose-500/40 text-rose-300 inline-flex items-center gap-1"
                >
                  <Trash2 className="w-3 h-3" />
                  O‘chirish
                </button>
              </div>
            </div>
          ))}
        </div>

        {/* Create Gift Form */}
        <form
          onSubmit={handleCreateGift}
          className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/60 p-4 space-y-3"
        >
          <p className="font-bold text-[#E6C785] inline-flex items-center gap-1.5">
            <Plus className="w-4 h-4" />
            Yangi sovg‘a qo‘shish
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-6 gap-2.5">
            <input
              type="text"
              required
              value={newSlug}
              onChange={(e) => setNewSlug(e.target.value)}
              placeholder="slug (golden_car)"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
            <input
              type="text"
              value={newIcon}
              onChange={(e) => setNewIcon(e.target.value)}
              placeholder="Emoji (🎁)"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
            <input
              type="text"
              required
              value={newName}
              onChange={(e) => setNewName(e.target.value)}
              placeholder="Sovg‘a nomi"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
            <select
              value={newCategory}
              onChange={(e) => setNewCategory(e.target.value as BattleGiftCategory)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            >
              <option value="oddiy">Oddiy bo‘lim</option>
              <option value="premium">Premium bo‘lim</option>
            </select>
            <input
              type="number"
              required
              min={1}
              max={100000}
              value={newPrice}
              onChange={(e) => setNewPrice(e.target.value)}
              placeholder="Narxi (🚬)"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
            />
            <input
              type="number"
              min={0}
              max={500000}
              value={newBasePoints}
              onChange={(e) => setNewBasePoints(e.target.value)}
              placeholder="Ball (+)"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-4 gap-2.5">
            <select
              value={newEffectType}
              onChange={(e) => setNewEffectType(e.target.value as BattleGiftEffectType)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            >
              <option value="points">Oddiy ball</option>
              <option value="double_points_30s">Chaqmoq (30s 2×)</option>
              <option value="shield_block">Qalqon (Himoya)</option>
              <option value="freeze_half_10s">Muz (10s ½)</option>
              <option value="bomb_minus_5pct">Bomba (-5%)</option>
              <option value="mystery_box">Sirli quti</option>
            </select>
            <select
              value={newTier}
              onChange={(e) => setNewTier(e.target.value as BattleGiftTier)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            >
              <option value="common">Common</option>
              <option value="rare">Rare</option>
              <option value="epic">Epic</option>
              <option value="legendary">Legendary</option>
            </select>
            <input
              type="text"
              value={newDesc}
              onChange={(e) => setNewDesc(e.target.value)}
              placeholder="Qisqa tavsif..."
              className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newImage}
                onChange={(e) => setNewImage(e.target.value)}
                placeholder="Rasm URL (ixtiyoriy)"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
              <label className="px-2.5 py-2 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] cursor-pointer shrink-0 inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="image/png,image/jpeg,image/webp,image/svg+xml"
                  onChange={(e) => handleAssetUpload(e.target.files?.[0], 'image', setNewImage)}
                  className="hidden"
                />
              </label>
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="text"
                value={newAnimation}
                onChange={(e) => setNewAnimation(e.target.value)}
                placeholder="Animatsiya JSON URL (ixtiyoriy)"
                className="flex-1 min-w-0 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
              <label className="px-2.5 py-2 rounded-lg border border-[#D5AF65]/40 text-[#E6C785] cursor-pointer shrink-0 inline-flex items-center gap-1">
                <Upload className="w-3.5 h-3.5" />
                <input
                  type="file"
                  accept="application/json"
                  onChange={(e) =>
                    handleAssetUpload(e.target.files?.[0], 'animation', setNewAnimation)
                  }
                  className="hidden"
                />
              </label>
            </div>
          </div>
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <span className="text-[#9299A6]">Tartib:</span>
              <input
                type="number"
                value={newSortOrder}
                onChange={(e) => setNewSortOrder(e.target.value)}
                className="w-20 px-2.5 py-1.5 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
              />
            </div>
            <button
              type="submit"
              disabled={busyKey === 'create-gift'}
              className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
            >
              Sovg‘a qo‘shish
            </button>
          </div>
        </form>
      </section>

      {/* Promos CRUD */}
      <section className="luxury-card rounded-2xl p-5 space-y-4 text-xs">
        <h2 className="font-display text-xl font-bold text-[#E6C785] flex items-center gap-2">
          <Sparkles className="w-5 h-5 text-[#A44DFF]" />
          Battle Aksiyalar / Multiplikatorlar ({overview.promos.length})
        </h2>

        {overview.promos.length > 0 && (
          <div className="divide-y divide-[#D5AF65]/10">
            {overview.promos.map((p) => (
              <div key={p.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-[#F3F4F6]">
                    {p.title}{' '}
                    <span className="text-[#FFC857] font-mono-num">
                      ({p.promoType === 'multiplier' ? `×${p.multiplier}` : `+${p.bonusHearts} 🚬`})
                    </span>
                  </p>
                  <p className="text-[11px] text-[#9299A6]">
                    Min: {p.minGiftHearts} 🚬 · Ishlatildi: {p.usedCount} marta ·{' '}
                    {p.isActive ? 'Faol' : 'To‘xtatilgan'}
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    disabled={busyKey === `promo-${p.id}`}
                    onClick={() => handleTogglePromo(p)}
                    className="px-2.5 py-1 rounded-lg border border-[#D5AF65]/40 text-[#E6C785]"
                  >
                    {p.isActive ? 'To‘xtatish' : 'Yoqish'}
                  </button>
                  <button
                    type="button"
                    disabled={busyKey === `del-promo-${p.id}`}
                    onClick={() => handleDeletePromo(p.id)}
                    className="px-2.5 py-1 rounded-lg border border-rose-500/40 text-rose-300"
                  >
                    O‘chirish
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <form onSubmit={handleCreatePromo} className="grid grid-cols-1 sm:grid-cols-5 gap-2.5 pt-2">
          <input
            type="text"
            required
            value={promoTitle}
            onChange={(e) => setPromoTitle(e.target.value)}
            placeholder="Aksiya nomi (masalan: 2x Kechki Battle)"
            className="sm:col-span-2 px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
          />
          <select
            value={promoType}
            onChange={(e) => setPromoType(e.target.value as BattlePromoItem['promoType'])}
            className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
          >
            <option value="multiplier">Ochko Multiplikator</option>
            <option value="winner_bonus">G‘olibga Bonus 🚬</option>
            <option value="spectator_cashback">Homiy Cashback 🚬</option>
          </select>
          {promoType === 'multiplier' ? (
            <input
              type="number"
              step="0.5"
              min={1.1}
              max={10}
              value={promoMultiplier}
              onChange={(e) => setPromoMultiplier(e.target.value)}
              placeholder="×2"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
            />
          ) : (
            <input
              type="number"
              min={1}
              max={10000}
              value={promoBonusHearts}
              onChange={(e) => setPromoBonusHearts(e.target.value)}
              placeholder="Bonus 🚬"
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
            />
          )}
          <button
            type="submit"
            disabled={busyKey === 'create-promo'}
            className="px-4 py-2 rounded-lg brass-btn font-semibold"
          >
            Aksiya yaratish
          </button>
        </form>
      </section>

      {/* Active & Recent Battles */}
      <section className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
        <h2 className="font-display text-xl font-bold text-[#E6C785] flex items-center gap-2">
          <Flame className="w-5 h-5 text-[#2E9BFF]" />
          Jonli va so‘nggi battle’lar
        </h2>
        {overview.recentBattles.length === 0 ? (
          <p className="text-[#9299A6]">Hali battle’lar yo‘q.</p>
        ) : (
          <div className="divide-y divide-[#D5AF65]/10">
            {overview.recentBattles.map((b) => (
              <div key={b.id} className="py-2.5 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <p className="font-bold text-[#F3F4F6]">
                    {b.player1.displayName} ({b.player1.score}) vs{' '}
                    {b.player2?.displayName || 'Kutilmoqda'} ({b.player2?.score ?? 0})
                  </p>
                  <p className="text-[11px] text-[#9299A6]">
                    Holat: <strong className="text-[#FFC857]">{b.status}</strong> ·{' '}
                    {b.viewerCount} tomoshabin · {new Date(b.createdAt).toLocaleString('uz-UZ')}
                  </p>
                </div>
                {(b.status === 'WAITING' ||
                  b.status === 'READY' ||
                  b.status === 'COUNTDOWN' ||
                  b.status === 'ACTIVE') && (
                  <button
                    type="button"
                    disabled={busyKey === `cancel-${b.id}`}
                    onClick={() => handleAdminCancelBattle(b.id)}
                    className="px-3 py-1.5 rounded-lg border border-rose-500/50 bg-rose-500/15 text-rose-200 inline-flex items-center gap-1"
                  >
                    <Ban className="w-3.5 h-3.5" />
                    Majburiy bekor qilish
                  </button>
                )}
              </div>
            ))}
          </div>
        )}
      </section>

      {/* Suspicious Flags Audit */}
      {overview.suspiciousFlags.length > 0 && (
        <section className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
          <h2 className="font-display text-xl font-bold text-[#FCA5A5] flex items-center gap-2">
            <ShieldAlert className="w-5 h-5" />
            Shubhali battle tranzaksiyalari
          </h2>
          <div className="divide-y divide-[#D5AF65]/10">
            {overview.suspiciousFlags.map((flag) => (
              <div key={flag.id} className="py-2 flex items-start justify-between gap-2">
                <div>
                  <p className="font-semibold text-[#F3F4F6]">
                    @{flag.senderUsername} → @{flag.receiverUsername} ({flag.reason})
                  </p>
                  <p className="text-[11px] text-[#9299A6]">{flag.details}</p>
                </div>
                <span className="px-2 py-0.5 rounded bg-rose-500/20 text-rose-200 uppercase font-bold text-[10px]">
                  {flag.severity}
                </span>
              </div>
            ))}
          </div>
        </section>
      )}

      {/* Edit Gift Modal */}
      <ModalDialog
        open={Boolean(editGift)}
        title="Sovg‘ani tahrirlash"
        onClose={() => setEditGift(null)}
      >
        {editGift && (
          <form onSubmit={handleSaveGiftEdit} className="space-y-3 text-xs">
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[#E6C785] mb-1">Emoji</label>
                <input
                  type="text"
                  value={editIcon}
                  onChange={(e) => setEditIcon(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
              </div>
              <div className="col-span-3">
                <label className="block text-[#E6C785] mb-1">Nomi</label>
                <input
                  type="text"
                  required
                  value={editName}
                  onChange={(e) => setEditName(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
              </div>
            </div>
            <div className="grid grid-cols-2 gap-2">
              <div>
                <label className="block text-[#E6C785] mb-1">Bo‘lim</label>
                <select
                  value={editCategory}
                  onChange={(e) => setEditCategory(e.target.value as BattleGiftCategory)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                >
                  <option value="oddiy">Oddiy</option>
                  <option value="premium">Premium</option>
                </select>
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Effekt</label>
                <select
                  value={editEffectType}
                  onChange={(e) => setEditEffectType(e.target.value as BattleGiftEffectType)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                >
                  <option value="points">Oddiy ball</option>
                  <option value="double_points_30s">Chaqmoq (30s 2×)</option>
                  <option value="shield_block">Qalqon (Himoya)</option>
                  <option value="freeze_half_10s">Muz (10s ½)</option>
                  <option value="bomb_minus_5pct">Bomba (-5%)</option>
                  <option value="mystery_box">Sirli quti</option>
                </select>
              </div>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Tavsif</label>
              <input
                type="text"
                value={editDesc}
                onChange={(e) => setEditDesc(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div className="grid grid-cols-4 gap-2">
              <div>
                <label className="block text-[#E6C785] mb-1">Narxi (🚬)</label>
                <input
                  type="number"
                  min={1}
                  max={100000}
                  value={editPrice}
                  onChange={(e) => setEditPrice(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Ball (+)</label>
                <input
                  type="number"
                  min={0}
                  max={500000}
                  value={editBasePoints}
                  onChange={(e) => setEditBasePoints(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Daraja</label>
                <select
                  value={editTier}
                  onChange={(e) => setEditTier(e.target.value as BattleGiftTier)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                >
                  <option value="common">Common</option>
                  <option value="rare">Rare</option>
                  <option value="epic">Epic</option>
                  <option value="legendary">Legendary</option>
                </select>
              </div>
              <div>
                <label className="block text-[#E6C785] mb-1">Tartib</label>
                <input
                  type="number"
                  value={editSortOrder}
                  onChange={(e) => setEditSortOrder(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 font-mono-num text-[#F3F4F6]"
                />
              </div>
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Rasm URL (ixtiyoriy)</label>
              <input
                type="text"
                value={editImage}
                onChange={(e) => setEditImage(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <div>
              <label className="block text-[#E6C785] mb-1">Animatsiya JSON URL (ixtiyoriy)</label>
              <input
                type="text"
                value={editAnimation}
                onChange={(e) => setEditAnimation(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <label className="flex items-center gap-2 text-[#F3F4F6] cursor-pointer">
              <input
                type="checkbox"
                checked={editActive}
                onChange={(e) => setEditActive(e.target.checked)}
                className="accent-[#D5AF65]"
              />
              Katalogda faol
            </label>
            <div className="flex justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={() => setEditGift(null)}
                className="px-4 py-2 rounded-lg border border-[#D5AF65]/30 text-[#9299A6]"
              >
                Bekor
              </button>
              <button
                type="submit"
                disabled={busyKey === `edit-gift-${editGift.id}`}
                className="px-4 py-2 rounded-lg brass-btn font-semibold disabled:opacity-50"
              >
                Saqlash
              </button>
            </div>
          </form>
        )}
      </ModalDialog>
    </div>
  );
}
