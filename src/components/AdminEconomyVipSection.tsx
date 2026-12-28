import { useCallback, useEffect, useState } from 'react';
import { Award, Crown, Palette, Plus, Trash2, Upload, Coins } from 'lucide-react';
import { api } from '../api/client';
import {
  ALLOWED_ANIM_CLASSES,
  ALLOWED_BG_CLASSES,
  ALLOWED_FRAME_CLASSES,
  ALLOWED_NICK_CLASSES,
} from '../game/economy';
import type {
  AdminCosmeticsOverview,
  AdminEconomyOverview,
  AdminExpOverview,
  AdminVipOverview,
  CosmeticAccessType,
  CosmeticCategory,
  DrawRefundRule,
  VipFeatureFlags,
  VipTierId,
} from '../game/types';
import { parseStrictInteger } from '../utils/numberValidation';
import { SkeletonBlock, useToast } from './UiPrimitives';

const VIP_FLAG_ITEMS: Array<{ key: keyof VipFeatureFlags; label: string }> = [
  { key: 'vipBadge', label: 'VIP belgisi' },
  { key: 'avatarFrames', label: 'Avatar ramkalari' },
  { key: 'animatedFrames', label: 'Animatsiyali ramkalar' },
  { key: 'nickColors', label: 'Rangli niklar' },
  { key: 'animatedNickEffects', label: 'Animatsiyali niklar' },
  { key: 'profileBackgrounds', label: 'Profil fonlari' },
  { key: 'profileAnimations', label: 'Profil animatsiyalari' },
  { key: 'vipTitles', label: 'VIP unvonlar' },
  { key: 'vipGifts', label: 'VIP sovg‘alar' },
  { key: 'profileDecorations', label: 'Profil bezaklari' },
];

export function AdminEconomyVipSection({
  mode,
  refreshKey,
}: {
  mode: 'economy' | 'exp' | 'vip' | 'cosmetics';
  refreshKey: number;
}) {
  const { pushToast } = useToast();
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState<string | null>(null);

  const [economyData, setEconomyData] = useState<AdminEconomyOverview | null>(null);
  const [expData, setExpData] = useState<AdminExpOverview | null>(null);
  const [vipData, setVipData] = useState<AdminVipOverview | null>(null);
  const [cosData, setCosData] = useState<AdminCosmeticsOverview | null>(null);

  // Economy form
  const [entryFee, setEntryFee] = useState('55');
  const [winnerPayout, setWinnerPayout] = useState('60');
  const [loserPayout, setLoserPayout] = useState('0');
  const [winExpReward, setWinExpReward] = useState('5');
  const [drawRule, setDrawRule] = useState<DrawRefundRule>('full_refund');
  const [drawCustomHearts, setDrawCustomHearts] = useState('55');
  const [refundOnRoomCancel, setRefundOnRoomCancel] = useState(true);

  // EXP level form
  const [lvlNum, setLvlNum] = useState('');
  const [lvlMinExp, setLvlMinExp] = useState('');
  const [lvlTitle, setLvlTitle] = useState('');
  const [lvlBadge, setLvlBadge] = useState('⭐');
  const [adjQuery, setAdjQuery] = useState('');
  const [adjDelta, setAdjDelta] = useState('10');
  const [adjReason, setAdjReason] = useState('Admin EXP bonusi');

  // VIP plan form
  const [planName, setPlanName] = useState('');
  const [planDays, setPlanDays] = useState('30');
  const [planPrice, setPlanPrice] = useState('800');
  const [planTier, setPlanTier] = useState<VipTierId>('gold');
  const [planPerks, setPlanPerks] = useState('VIP nishon, Maxsus ramkalar, Neon nik');
  const [vipGrantQuery, setVipGrantQuery] = useState('');
  const [vipGrantDays, setVipGrantDays] = useState('30');
  const [vipGrantTier, setVipGrantTier] = useState<VipTierId>('gold');

  // Cosmetic form
  const [cosName, setCosName] = useState('');
  const [cosDesc, setCosDesc] = useState('');
  const [cosCat, setCosCat] = useState<CosmeticCategory>('frame');
  const [cosAccess, setCosAccess] = useState<CosmeticAccessType>('vip');
  const [cosReqLvl, setCosReqLvl] = useState('1');
  const [cosPrice, setCosPrice] = useState('150');
  const [cosCss, setCosCss] = useState('frame-vip-gold-pulse');
  const [cosPreview, setCosPreview] = useState('✨');
  const [cosAssetUrl, setCosAssetUrl] = useState('');
  const [cosAnimated, setCosAnimated] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      if (mode === 'economy') {
        const res = await api.getAdminEconomy();
        setEconomyData(res);
        setEntryFee(String(res.settings.entryFeeHearts));
        setWinnerPayout(String(res.settings.winnerTotalPayoutHearts));
        setLoserPayout(String(res.settings.loserPayoutHearts));
        setWinExpReward(String(res.settings.winExpReward));
        setDrawRule(res.settings.drawRule);
        setDrawCustomHearts(String(res.settings.drawCustomHearts));
        setRefundOnRoomCancel(res.settings.refundOnRoomCancel);
      } else if (mode === 'exp') {
        setExpData(await api.getAdminExp());
      } else if (mode === 'vip') {
        setVipData(await api.getAdminVip());
      } else {
        setCosData(await api.getAdminCosmetics());
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Ma’lumotlar yuklanmadi.', 'error');
    } finally {
      setLoading(false);
    }
  }, [mode, pushToast]);

  useEffect(() => {
    void load();
  }, [load, refreshKey]);

  const handleSaveEconomy = async (e: React.FormEvent) => {
    e.preventDefault();
    const fee = parseStrictInteger(entryFee);
    const win = parseStrictInteger(winnerPayout);
    const lose = parseStrictInteger(loserPayout);
    const exp = parseStrictInteger(winExpReward);
    const dc = parseStrictInteger(drawCustomHearts);
    if (fee === null || win === null || lose === null || exp === null || dc === null) {
      pushToast('Barcha maydonlar butun son bo‘lishi kerak.', 'error');
      return;
    }
    setBusy('economy');
    try {
      await api.updateAdminEconomySettings({
        entryFeeHearts: fee,
        winnerTotalPayoutHearts: win,
        loserPayoutHearts: lose,
        winExpReward: exp,
        drawRule,
        drawCustomHearts: dc,
        refundOnRoomCancel,
      });
      pushToast('Iqtisodiy sozlamalar saqlandi.', 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Saqlanmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleAddLevel = async (e: React.FormEvent) => {
    e.preventDefault();
    const l = parseStrictInteger(lvlNum);
    const m = parseStrictInteger(lvlMinExp);
    if (l === null || l < 1 || m === null || m < 0 || lvlTitle.trim().length < 2) {
      pushToast('Daraja, min EXP va unvonni to‘g‘ri kiriting.', 'error');
      return;
    }
    setBusy('level');
    try {
      await api.upsertAdminLevel({
        level: l,
        minExp: m,
        title: lvlTitle.trim(),
        badgeIcon: lvlBadge.trim() || '⭐',
      });
      setLvlNum('');
      setLvlMinExp('');
      setLvlTitle('');
      pushToast(`${l}-daraja saqlandi.`, 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Daraja saqlanmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleAdjustUserExp = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = adjQuery.trim().replace(/^@/, '');
    const d = parseStrictInteger(adjDelta);
    if (!q || d === null || d === 0) {
      pushToast('Username va 0 dan farqli EXP kiriting.', 'error');
      return;
    }
    setBusy('adj-exp');
    try {
      const users = await api.getAdminUsers({ search: q, status: 'all', page: 1, limit: 5 });
      const exact = users.items.find(
        (u) => u.username.toLowerCase() === q.toLowerCase() || u.id === q
      ) ?? users.items[0];
      if (!exact) {
        pushToast('Foydalanuvchi topilmadi.', 'error');
        return;
      }
      await api.adminAdjustUserExp(exact.id, d, adjReason.trim() || 'Admin EXP');
      pushToast(`@${exact.username} ga ${d > 0 ? `+${d}` : d} EXP qo‘llandi.`, 'success');
      setAdjQuery('');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'EXP yangilanmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleCreateVipPlan = async (e: React.FormEvent) => {
    e.preventDefault();
    const days = parseStrictInteger(planDays);
    const price = parseStrictInteger(planPrice);
    if (!planName.trim() || days === null || price === null || days < 1 || price < 0) {
      pushToast('Tarif nomi, muddati va narxini to‘g‘ri kiriting.', 'error');
      return;
    }
    setBusy('vip-plan');
    try {
      await api.createAdminVipPlan({
        name: planName.trim(),
        durationDays: days,
        priceHearts: price,
        tier: planTier,
        perks: planPerks.split(',').map((s) => s.trim()).filter(Boolean),
      });
      setPlanName('');
      pushToast('Yangi VIP tarif yaratildi.', 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tarif yaratilmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleGrantVip = async (e: React.FormEvent) => {
    e.preventDefault();
    const q = vipGrantQuery.trim().replace(/^@/, '');
    const days = parseStrictInteger(vipGrantDays);
    if (!q || days === null || days < 1) {
      pushToast('Username va kun sonini kiriting.', 'error');
      return;
    }
    setBusy('vip-grant');
    try {
      const users = await api.getAdminUsers({ search: q, status: 'all', page: 1, limit: 5 });
      const exact = users.items.find(
        (u) => u.username.toLowerCase() === q.toLowerCase() || u.id === q
      ) ?? users.items[0];
      if (!exact) {
        pushToast('Foydalanuvchi topilmadi.', 'error');
        return;
      }
      await api.adminGrantVip(exact.id, { durationDays: days, tier: vipGrantTier });
      pushToast(`@${exact.username} ga ${days} kunlik VIP berildi.`, 'success');
      setVipGrantQuery('');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'VIP berilmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleToggleFlag = async (key: keyof VipFeatureFlags, nextVal: boolean) => {
    setBusy(`flag-${key}`);
    try {
      await api.updateAdminVipFlags({ [key]: nextVal });
      pushToast('VIP imtiyoz holati yangilandi.', 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Saqlanmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const handleUploadAsset = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      pushToast('Fayl hajmi 1.5 MB dan oshmasligi kerak.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setBusy('asset-upload');
      try {
        const res = await api.uploadAdminCosmeticAsset(dataUrl);
        setCosAssetUrl(res.assetUrl);
        pushToast('Bezak fayli muvaffaqiyatli yuklandi.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Fayl yuklanmadi.', 'error');
      } finally {
        setBusy(null);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const handleCreateCosmetic = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!cosName.trim()) {
      pushToast('Bezak nomini kiriting.', 'error');
      return;
    }
    setBusy('cos-create');
    try {
      await api.createAdminCosmetic({
        name: cosName.trim(),
        description: cosDesc.trim(),
        category: cosCat,
        accessType: cosAccess,
        requiredLevel: Math.max(1, parseStrictInteger(cosReqLvl) ?? 1),
        priceHearts: Math.max(0, parseStrictInteger(cosPrice) ?? 0),
        cssClass: cosCss.trim(),
        previewValue: cosPreview.trim() || '✨',
        assetUrl: cosAssetUrl.trim() || null,
        isAnimated: cosAnimated,
      });
      setCosName('');
      setCosDesc('');
      setCosAssetUrl('');
      pushToast('Yangi profil bezagi yaratildi.', 'success');
      void load();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bezak yaratilmadi.', 'error');
    } finally {
      setBusy(null);
    }
  };

  const cssOptions =
    cosCat === 'frame'
      ? Array.from(ALLOWED_FRAME_CLASSES)
      : cosCat === 'background'
        ? Array.from(ALLOWED_BG_CLASSES)
        : cosCat === 'nick_effect'
          ? Array.from(ALLOWED_NICK_CLASSES)
          : cosCat === 'animation'
            ? Array.from(ALLOWED_ANIM_CLASSES)
            : [];

  if (loading) {
    return (
      <div className="space-y-4">
        <SkeletonBlock className="h-32 rounded-2xl" />
        <SkeletonBlock className="h-64 rounded-2xl" />
      </div>
    );
  }

  if (mode === 'economy' && economyData) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3.5">
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">Kirish narxi</span>
            <span className="font-mono-num text-xl font-bold text-[#E6C785]">
              {economyData.settings.entryFeeHearts} 🚬
            </span>
          </div>
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">G‘olib to‘lovi</span>
            <span className="font-mono-num text-xl font-bold text-emerald-300">
              {economyData.settings.winnerTotalPayoutHearts} 🚬
            </span>
          </div>
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">Bugungi yig‘im</span>
            <span className="font-mono-num text-xl font-bold text-[#7DD3FC]">
              {economyData.stats.entryFeesCollectedToday} 🚬
            </span>
          </div>
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">Ushlab turilgan (escrow)</span>
            <span className="font-mono-num text-xl font-bold text-[#D8B4FE]">
              {economyData.stats.activeEscrowHearts} 🚬 ({economyData.stats.activeEscrowCount})
            </span>
          </div>
        </div>

        <form onSubmit={handleSaveEconomy} className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
          <h3 className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2">
            <Coins className="w-5 h-5" />
            Mafia balans (🚬) iqtisodiyoti
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 text-xs">
            <label className="space-y-1">
              <span className="text-[#E6C785]">Kirish narxi (🚬)</span>
              <input
                type="number"
                min={0}
                max={10000}
                value={entryFee}
                onChange={(e) => setEntryFee(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#E6C785]">G‘olib jami qaytimi (🚬)</span>
              <input
                type="number"
                min={0}
                max={20000}
                value={winnerPayout}
                onChange={(e) => setWinnerPayout(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#E6C785]">Mag‘lub qaytimi (🚬)</span>
              <input
                type="number"
                min={0}
                max={5000}
                value={loserPayout}
                onChange={(e) => setLoserPayout(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#E6C785]">G‘alaba EXP mukofoti</span>
              <input
                type="number"
                min={0}
                max={1000}
                value={winExpReward}
                onChange={(e) => setWinExpReward(e.target.value)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </label>
            <label className="space-y-1">
              <span className="text-[#E6C785]">Durang qoidasi</span>
              <select
                value={drawRule}
                onChange={(e) => setDrawRule(e.target.value as DrawRefundRule)}
                className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              >
                <option value="full_refund">To‘liq qaytarish</option>
                <option value="no_refund">Qaytarmaslik</option>
                <option value="custom_amount">Maxsus summa</option>
              </select>
            </label>
            {drawRule === 'custom_amount' && (
              <label className="space-y-1">
                <span className="text-[#E6C785]">Durang maxsus summasi (🚬)</span>
                <input
                  type="number"
                  min={0}
                  max={10000}
                  value={drawCustomHearts}
                  onChange={(e) => setDrawCustomHearts(e.target.value)}
                  className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
                />
              </label>
            )}
          </div>
          <label className="inline-flex items-center gap-2 text-xs text-[#F3F4F6]">
            <input
              type="checkbox"
              checked={refundOnRoomCancel}
              onChange={(e) => setRefundOnRoomCancel(e.target.checked)}
              className="accent-[#D5AF65]"
            />
            Xona bekor qilinganda to‘lovlarni to‘liq qaytarish
          </label>
          <div>
            <button
              type="submit"
              disabled={busy === 'economy'}
              className="px-5 py-2 rounded-xl brass-btn text-xs font-bold disabled:opacity-50"
            >
              {busy === 'economy' ? 'Saqlanmoqda...' : 'Sozlamalarni saqlash'}
            </button>
          </div>
        </form>

        <section className="luxury-card rounded-2xl p-5 space-y-3">
          <h4 className="font-display text-xl font-bold text-[#E6C785]">Oxirgi o‘yin tranzaksiyalari</h4>
          <div className="divide-y divide-[#D5AF65]/10 text-xs max-h-72 overflow-y-auto noir-scrollbar">
            {economyData.recentMatchLedger.map((tx) => (
              <div key={tx.id} className="py-2 flex items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-[#F3F4F6] truncate">
                    <strong>@{tx.username}</strong> — {tx.reason}
                  </p>
                  <p className="text-[10px] text-[#9299A6]">
                    {new Date(tx.createdAt).toLocaleString('uz-UZ')}
                  </p>
                </div>
                <span className={`font-mono-num font-bold shrink-0 ${tx.amount >= 0 ? 'text-emerald-300' : 'text-[#FCA5A5]'}`}>
                  {tx.amount > 0 ? `+${tx.amount}` : tx.amount} 🚬
                </span>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (mode === 'exp' && expData) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleAddLevel} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="font-display text-2xl font-bold text-[#7DD3FC] inline-flex items-center gap-2">
              <Award className="w-5 h-5" />
              Daraja qo‘shish / yangilash
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="number"
                min={1}
                placeholder="Daraja (masalan 15)"
                value={lvlNum}
                onChange={(e) => setLvlNum(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
              <input
                type="number"
                min={0}
                placeholder="Kerakli min EXP"
                value={lvlMinExp}
                onChange={(e) => setLvlMinExp(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
              <input
                type="text"
                placeholder="Unvon nomi"
                value={lvlTitle}
                onChange={(e) => setLvlTitle(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
              <input
                type="text"
                placeholder="Nishon (emoji)"
                value={lvlBadge}
                onChange={(e) => setLvlBadge(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
            </div>
            <button
              type="submit"
              disabled={busy === 'level'}
              className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold"
            >
              Saqlash
            </button>
          </form>

          <form onSubmit={handleAdjustUserExp} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="font-display text-2xl font-bold text-[#E6C785]">EXP berish / ayirish</h3>
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="@username"
                value={adjQuery}
                onChange={(e) => setAdjQuery(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
              <input
                type="number"
                placeholder="EXP (+10 yoki -5)"
                value={adjDelta}
                onChange={(e) => setAdjDelta(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <input
              type="text"
              placeholder="Sabab"
              value={adjReason}
              onChange={(e) => setAdjReason(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
            <button
              type="submit"
              disabled={busy === 'adj-exp'}
              className="px-4 py-2 rounded-xl brass-btn font-semibold"
            >
              Qo‘llash
            </button>
          </form>
        </div>

        <section className="luxury-card rounded-2xl p-5 space-y-3">
          <h4 className="font-display text-xl font-bold text-[#E6C785]">Darajalar jadvali</h4>
          <div className="divide-y divide-[#D5AF65]/10 text-xs">
            {expData.levels.map((lvl) => (
              <div key={lvl.id} className="py-2 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2.5">
                  <span className="text-lg">{lvl.badgeIcon}</span>
                  <div>
                    <p className="font-bold text-[#F3F4F6]">
                      Daraja {lvl.level} — {lvl.title}
                    </p>
                    <p className="text-[11px] text-[#9299A6] font-mono-num">
                      Min EXP: {lvl.minExp}
                    </p>
                  </div>
                </div>
                {lvl.level > 1 && (
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteAdminLevel(lvl.id);
                      pushToast('Daraja o‘chirildi.', 'success');
                      void load();
                    }}
                    aria-label="Darajani o‘chirish"
                    className="p-1.5 rounded-lg border border-[#B93838]/40 text-[#FCA5A5] hover:bg-[#B52B35]/30"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  if (mode === 'vip' && vipData) {
    return (
      <div className="space-y-5">
        <div className="grid grid-cols-3 gap-3.5">
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">Faol VIP</span>
            <span className="font-mono-num text-xl font-bold text-[#E6C785]">
              {vipData.stats.activeVipCount}
            </span>
          </div>
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">Jami obunalar</span>
            <span className="font-mono-num text-xl font-bold text-[#7DD3FC]">
              {vipData.stats.totalSubscriptions}
            </span>
          </div>
          <div className="luxury-card rounded-2xl p-4">
            <span className="text-[11px] text-[#9299A6] block">VIP tushum</span>
            <span className="font-mono-num text-xl font-bold text-[#D8B4FE]">
              {vipData.stats.totalVipRevenueHearts} 🚬
            </span>
          </div>
        </div>

        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleCreateVipPlan} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2">
              <Crown className="w-5 h-5" />
              Yangi VIP tarif
            </h3>
            <div className="grid grid-cols-2 gap-2.5">
              <input
                type="text"
                placeholder="Tarif nomi"
                value={planName}
                onChange={(e) => setPlanName(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
              <select
                value={planTier}
                onChange={(e) => setPlanTier(e.target.value as VipTierId)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              >
                <option value="silver">Silver</option>
                <option value="gold">Gold</option>
                <option value="emerald">Emerald</option>
                <option value="obsidian">Obsidian</option>
              </select>
              <input
                type="number"
                min={1}
                placeholder="Kunlar"
                value={planDays}
                onChange={(e) => setPlanDays(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
              <input
                type="number"
                min={0}
                placeholder="Narxi (🚬)"
                value={planPrice}
                onChange={(e) => setPlanPrice(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
              />
            </div>
            <input
              type="text"
              placeholder="Imtiyozlar (vergul bilan)"
              value={planPerks}
              onChange={(e) => setPlanPerks(e.target.value)}
              className="w-full px-3 py-2 rounded-lg bg-[#090B10] border border-[#D5AF65]/30 text-[#F3F4F6]"
            />
            <button type="submit" disabled={busy === 'vip-plan'} className="px-4 py-2 rounded-xl brass-btn font-semibold">
              <Plus className="w-3.5 h-3.5 inline mr-1" />
              Tarif yaratish
            </button>
          </form>

          <form onSubmit={handleGrantVip} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
            <h3 className="font-display text-2xl font-bold text-[#D8B4FE]">VIP berish / uzaytirish</h3>
            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
              <input
                type="text"
                placeholder="@username"
                value={vipGrantQuery}
                onChange={(e) => setVipGrantQuery(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#9333EA]/35 text-[#F3F4F6]"
              />
              <input
                type="number"
                min={1}
                placeholder="Kun"
                value={vipGrantDays}
                onChange={(e) => setVipGrantDays(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#9333EA]/35 text-[#F3F4F6]"
              />
              <select
                value={vipGrantTier}
                onChange={(e) => setVipGrantTier(e.target.value as VipTierId)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#9333EA]/35 text-[#F3F4F6]"
              >
                <option value="silver">Silver</option>
                <option value="gold">Gold</option>
                <option value="emerald">Emerald</option>
                <option value="obsidian">Obsidian</option>
              </select>
            </div>
            <button type="submit" disabled={busy === 'vip-grant'} className="px-4 py-2 rounded-xl bg-[#9333EA] text-white font-semibold">
              VIP berish
            </button>

            <div className="pt-2 border-t border-white/10 space-y-1.5">
              <p className="text-[11px] font-semibold text-[#E6C785]">Imtiyoz bayroqlari</p>
              <div className="grid grid-cols-2 gap-1.5">
                {VIP_FLAG_ITEMS.map((item) => {
                  const val = vipData.featureFlags[item.key];
                  return (
                    <label key={item.key} className="inline-flex items-center gap-1.5 text-[11px] text-[#F3F4F6] cursor-pointer">
                      <input
                        type="checkbox"
                        checked={val}
                        disabled={busy === `flag-${item.key}`}
                        onChange={(e) => void handleToggleFlag(item.key, e.target.checked)}
                        className="accent-[#38BDF8]"
                      />
                      <span>{item.label}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          </form>
        </div>

        <section className="luxury-card rounded-2xl p-5 space-y-3">
          <h4 className="font-display text-xl font-bold text-[#E6C785]">Mavjud VIP tariflar</h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
            {vipData.plans.map((p) => (
              <div key={p.id} className="rounded-xl border border-[#D5AF65]/25 bg-[#090B10] p-3 space-y-2">
                <div className="flex items-start justify-between gap-2">
                  <div>
                    <p className="font-bold text-[#F3F4F6]">{p.name}</p>
                    <p className="text-[11px] font-mono-num text-[#E6C785]">
                      {p.priceHearts} 🚬 · {p.durationDays} kun
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.deleteAdminVipPlan(p.id);
                      pushToast('Tarif o‘chirildi.', 'success');
                      void load();
                    }}
                    aria-label="Tarifni o‘chirish"
                    className="p-1 text-[#FCA5A5] hover:bg-[#B52B35]/30 rounded"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        </section>

        {vipData.activeVipUsers.length > 0 && (
          <section className="luxury-card rounded-2xl p-5 space-y-3">
            <h4 className="font-display text-xl font-bold text-[#E6C785]">Faol VIP a’zolari</h4>
            <div className="divide-y divide-[#D5AF65]/10 text-xs">
              {vipData.activeVipUsers.map((u) => (
                <div key={u.id} className="py-2 flex items-center justify-between gap-2">
                  <div>
                    <p className="text-[#F3F4F6] font-semibold">
                      {u.displayName} <span className="text-[#9299A6]">@{u.username}</span>
                    </p>
                    <p className="text-[10px] text-[#7DD3FC]">
                      {u.vipPlanName || u.vipTier} · Tugaydi: {new Date(u.vipExpiresAt).toLocaleDateString('uz-UZ')}
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={async () => {
                      await api.adminRevokeVip(u.id);
                      pushToast(`@${u.username} VIP muddati bekor qilindi.`, 'success');
                      void load();
                    }}
                    className="px-2.5 py-1 rounded-lg border border-[#B93838]/45 text-[#FCA5A5] hover:bg-[#B52B35]/30"
                  >
                    Bekor qilish
                  </button>
                </div>
              ))}
            </div>
          </section>
        )}
      </div>
    );
  }

  if (mode === 'cosmetics' && cosData) {
    return (
      <div className="space-y-5">
        <form onSubmit={handleCreateCosmetic} className="luxury-card rounded-2xl p-5 space-y-3 text-xs">
          <h3 className="font-display text-2xl font-bold text-[#38BDF8] inline-flex items-center gap-2">
            <Palette className="w-5 h-5" />
            Profil bezagi yaratish va fayl yuklash
          </h3>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
            <input
              type="text"
              placeholder="Bezak nomi"
              value={cosName}
              onChange={(e) => setCosName(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
            />
            <select
              value={cosCat}
              onChange={(e) => {
                const nextCat = e.target.value as CosmeticCategory;
                setCosCat(nextCat);
                if (nextCat === 'frame') setCosCss('frame-vip-gold-pulse');
                else if (nextCat === 'background') setCosCss('bg-profile-vip-nebula');
                else if (nextCat === 'nick_effect') setCosCss('nick-vip-gold-shimmer');
                else if (nextCat === 'animation') setCosCss('anim-vip-aurora');
                else setCosCss('');
              }}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
            >
              <option value="frame">Avatar ramkasi</option>
              <option value="background">Profil foni</option>
              <option value="nick_effect">Nik effekti</option>
              <option value="title">Unvon</option>
              <option value="animation">Animatsiya</option>
              <option value="gift">VIP sovg‘a</option>
            </select>
            <select
              value={cosAccess}
              onChange={(e) => setCosAccess(e.target.value as CosmeticAccessType)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
            >
              <option value="free">Bepul</option>
              <option value="level">Daraja bilan</option>
              <option value="vip">Faqat VIP</option>
              <option value="hearts">🚬 ga sotib olish</option>
            </select>
            <input
              type="text"
              placeholder="Qisqa tavsif"
              value={cosDesc}
              onChange={(e) => setCosDesc(e.target.value)}
              className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
            />
            {cssOptions.length > 0 ? (
              <select
                value={cosCss}
                onChange={(e) => setCosCss(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              >
                {cssOptions.map((c) => (
                  <option key={c} value={c}>{c}</option>
                ))}
              </select>
            ) : (
              <input
                type="text"
                placeholder="Ko‘rinish matni / emoji"
                value={cosPreview}
                onChange={(e) => setCosPreview(e.target.value)}
                className="px-3 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
            )}
            <div className="flex gap-2">
              <input
                type="number"
                min={1}
                placeholder="LVL"
                value={cosReqLvl}
                onChange={(e) => setCosReqLvl(e.target.value)}
                className="w-1/2 px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
              <input
                type="number"
                min={0}
                placeholder="Narx 🚬"
                value={cosPrice}
                onChange={(e) => setCosPrice(e.target.value)}
                className="w-1/2 px-2.5 py-2 rounded-lg bg-[#090B10] border border-[#38BDF8]/30 text-[#F3F4F6]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-3">
            <label className="inline-flex items-center gap-2 px-3 py-2 rounded-lg border border-[#38BDF8]/45 text-[#7DD3FC] hover:bg-[#38BDF8]/10 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>{busy === 'asset-upload' ? 'Yuklanmoqda...' : 'Fayl yuklash (PNG/JPG/WEBP/SVG/JSON)'}</span>
              <input
                type="file"
                accept=".png,.jpg,.jpeg,.webp,.svg,.json,image/png,image/jpeg,image/webp,image/svg+xml,application/json"
                onChange={handleUploadAsset}
                className="hidden"
              />
            </label>
            {cosAssetUrl && (
              <span className="text-[11px] font-mono-num text-emerald-300 truncate max-w-xs">
                Yuklandi: {cosAssetUrl}
              </span>
            )}
            <label className="inline-flex items-center gap-1.5 text-[#F3F4F6] cursor-pointer">
              <input
                type="checkbox"
                checked={cosAnimated}
                onChange={(e) => setCosAnimated(e.target.checked)}
                className="accent-[#38BDF8]"
              />
              Animatsiyali
            </label>
          </div>

          <button type="submit" disabled={busy === 'cos-create'} className="px-4 py-2 rounded-xl bg-[#2563EB] text-white font-semibold">
            Bezakni qo‘shish
          </button>
        </form>

        <section className="luxury-card rounded-2xl p-5 space-y-3">
          <h4 className="font-display text-xl font-bold text-[#E6C785]">
            Katalog ({cosData.stats.totalCosmetics} ta · {cosData.stats.vipCosmetics} VIP)
          </h4>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 text-xs">
            {cosData.cosmetics.map((c) => (
              <div key={c.id} className="rounded-xl border border-white/15 bg-[#090B10] p-3 flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-bold text-[#F3F4F6] truncate">{c.name}</p>
                  <p className="text-[10px] text-[#7DD3FC]">
                    {c.category} · {c.accessType} {c.priceHearts > 0 ? `· ${c.priceHearts} 🚬` : ''}
                  </p>
                  {c.assetUrl && (
                    <p className="text-[10px] text-emerald-300 truncate">{c.assetUrl}</p>
                  )}
                </div>
                <button
                  type="button"
                  onClick={async () => {
                    await api.deleteAdminCosmetic(c.id);
                    pushToast('Bezak o‘chirildi.', 'success');
                    void load();
                  }}
                  aria-label="Bezakni o‘chirish"
                  className="p-1 text-[#FCA5A5] hover:bg-[#B52B35]/30 rounded shrink-0"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              </div>
            ))}
          </div>
        </section>
      </div>
    );
  }

  return null;
}
