import { useEffect, useState } from 'react';
import { Check, Crown, Gift, ShieldCheck, Sparkles, Timer } from 'lucide-react';
import { api } from '../api/client';
import { formatVipRemaining } from '../game/economy';
import type {
  ProfileCosmeticItem,
  UserCosmeticsOverview,
  UserProfile,
  VipFeatureFlags,
  VipPlanItem,
} from '../game/types';
import { SkeletonBlock, useToast } from './UiPrimitives';

const VIP_TIER_STYLE: Record<
  VipPlanItem['tier'],
  { border: string; badge: string; glow: string; cta: string }
> = {
  silver: {
    border: 'border-[#38BDF8]/40 hover:border-[#38BDF8]/75',
    badge: 'text-[#7DD3FC]',
    glow: 'from-[#0D1E33] via-[#090B10] to-[#111B2E]',
    cta: 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white',
  },
  gold: {
    border: 'border-[#E6C785]/55 hover:border-[#FDE68A]',
    badge: 'text-[#E6C785]',
    glow: 'from-[#22190D] via-[#090B10] to-[#1C140A]',
    cta: 'brass-btn',
  },
  emerald: {
    border: 'border-[#2EA878]/50 hover:border-[#4ADE80]',
    badge: 'text-[#6EE7B7]',
    glow: 'from-[#0C2119] via-[#090B10] to-[#0E1E17]',
    cta: 'bg-[#2B3B5C] hover:bg-[#17573D] text-[#F3F4F6]',
  },
  obsidian: {
    border: 'border-[#9333EA]/60 hover:border-[#C084FC]',
    badge: 'text-[#D8B4FE]',
    glow: 'from-[#1B0F30] via-[#090B10] to-[#0E152B]',
    cta: 'bg-gradient-to-r from-[#2563EB] to-[#9333EA] hover:brightness-110 text-white',
  },
};

const FLAG_LABELS: Array<{ key: keyof VipFeatureFlags; label: string }> = [
  { key: 'vipBadge', label: 'VIP belgisi va toj nishoni' },
  { key: 'avatarFrames', label: 'Maxsus avatar ramkalari' },
  { key: 'animatedFrames', label: 'Animatsiyali avatar ramkalari' },
  { key: 'nickColors', label: 'Rangli va neon nik uslublari' },
  { key: 'animatedNickEffects', label: 'Animatsiyali nik effektlari' },
  { key: 'profileBackgrounds', label: 'Eksklyuziv profil fonlari' },
  { key: 'profileAnimations', label: 'Profil aura animatsiyalari' },
  { key: 'vipTitles', label: 'Maxsus VIP unvonlar' },
  { key: 'vipGifts', label: 'VIP sovg‘alar yuborish' },
  { key: 'profileDecorations', label: 'Qo‘shimcha profil bezaklari' },
];

export function VipView({
  user,
  onUserUpdated,
  onGoToShop,
}: {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onGoToShop: () => void;
}) {
  const { pushToast } = useToast();
  const [plans, setPlans] = useState<VipPlanItem[]>([]);
  const [flags, setFlags] = useState<VipFeatureFlags | null>(null);
  const [giftItems, setGiftItems] = useState<ProfileCosmeticItem[]>([]);
  const [recentGifts, setRecentGifts] = useState<UserCosmeticsOverview['recentVipGifts']>([]);
  const [loading, setLoading] = useState(true);
  const [busyPlanId, setBusyPlanId] = useState<string | null>(null);
  const [giftUsername, setGiftUsername] = useState('');
  const [giftCosmeticId, setGiftCosmeticId] = useState('');
  const [giftMessage, setGiftMessage] = useState('');
  const [sendingGift, setSendingGift] = useState(false);
  const [nowTick, setNowTick] = useState(() => Date.now());

  useEffect(() => {
    const id = window.setInterval(() => setNowTick(Date.now()), 30_000);
    return () => window.clearInterval(id);
  }, []);

  useEffect(() => {
    let active = true;
    Promise.all([api.getVipPlans(), api.getProfileCosmetics()])
      .then(([vipRes, cosRes]) => {
        if (!active) return;
        setPlans(vipRes.plans);
        setFlags(cosRes.vipFeatureFlags);
        const gifts = cosRes.catalog.filter((c) => c.category === 'gift' && c.isActive);
        setGiftItems(gifts);
        if (gifts[0]) setGiftCosmeticId(gifts[0].id);
        setRecentGifts(cosRes.recentVipGifts ?? []);
      })
      .catch((err) => {
        if (active) {
          pushToast(err instanceof Error ? err.message : 'VIP ma’lumotlari yuklanmadi.', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [pushToast]);

  const handlePurchase = async (plan: VipPlanItem) => {
    if (user.hearts < plan.priceHearts) {
      pushToast(
        `VIP uchun ${plan.priceHearts} 🚬 kerak. Do‘kondan balansni to‘ldirishingiz mumkin.`,
        'error'
      );
      return;
    }
    setBusyPlanId(plan.id);
    try {
      const idemKey = `vip-${plan.id}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api.purchaseVipPlan(plan.id, idemKey);
      onUserUpdated(res.user);
      pushToast(
        user.isVip
          ? `${plan.name} muvaffaqiyatli uzaytirildi!`
          : `${plan.name} faollashtirildi!`,
        'success'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'VIP sotib olinmadi.', 'error');
    } finally {
      setBusyPlanId(null);
    }
  };

  const handleSendGift = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = giftUsername.trim().replace(/^@/, '');
    if (!cleaned || !giftCosmeticId) {
      pushToast('Foydalanuvchi nomi va sovg‘ani tanlang.', 'error');
      return;
    }
    setSendingGift(true);
    try {
      const idemKey = `vgift-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
      const res = await api.sendVipGift({
        targetUsername: cleaned,
        cosmeticId: giftCosmeticId,
        message: giftMessage.trim() || undefined,
        idempotencyKey: idemKey,
      });
      onUserUpdated(res.user);
      setGiftUsername('');
      setGiftMessage('');
      pushToast(`@${cleaned} ga VIP sovg‘a yuborildi!`, 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sovg‘a yuborilmadi.', 'error');
    } finally {
      setSendingGift(false);
    }
  };

  const remaining = formatVipRemaining(user.vipExpiresAt, nowTick);

  return (
    <main className="profile-dark-shell animate-page-enter min-h-[calc(100vh-64px)] px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-6">
        {/* Hero Status Banner */}
        <section className="relative overflow-hidden rounded-3xl border border-[#E6C785]/40 bg-gradient-to-br from-[#1B122C] via-[#090B10] to-[#0D1E33] p-6 sm:p-8 shadow-[0_20px_54px_rgba(0,0,0,0.6)]">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-6">
            <div className="space-y-2.5 max-w-2xl">
              <div className="inline-flex items-center gap-2 text-xs font-bold uppercase tracking-[0.18em] text-[#E6C785]">
                <Crown className="w-4 h-4" />
                VIP Premium A’zolik
              </div>
              <h1 className="font-display text-3xl sm:text-5xl font-bold text-[#F8FAFC] leading-tight">
                {user.isVip
                  ? `${user.vipPlanName || 'VIP Premium'} faol`
                  : 'Qora Shahar Premium Uslubi'}
              </h1>
              <p className="text-sm text-[#CBD5E1]/85 leading-relaxed">
                Eksklyuziv avatar ramkalari, neon nik effektlari, profil fonlari va sovg‘alar bilan ajralib turing.
                Barcha VIP imtiyozlar faqat vizual — o‘yin balansiga ta’sir qilmaydi.
              </p>
              <div className="flex flex-wrap items-center gap-3 pt-1 text-xs">
                <span className="inline-flex items-center gap-1.5 text-[#7DD3FC]">
                  <ShieldCheck className="w-4 h-4" />
                  Adolatli o‘yin kafolati
                </span>
                <span className="text-white/25">·</span>
                <span className="font-mono-num text-[#E6C785]">
                  Balans: {user.hearts} 🚬
                </span>
                {user.hearts < 250 && (
                  <button
                    type="button"
                    onClick={onGoToShop}
                    className="underline decoration-[#E6C785]/60 text-[#E6C785] hover:text-[#FEF08A]"
                  >
                    Balans to‘ldirish
                  </button>
                )}
              </div>
            </div>

            <div className="rounded-2xl border border-white/15 bg-black/45 p-4 sm:p-5 min-w-[220px] space-y-2">
              <div className="flex items-center gap-2 text-xs text-[#94A3B8]">
                <Timer className="w-4 h-4 text-[#38BDF8]" />
                <span>Holat</span>
              </div>
              <p className={`font-display text-2xl font-bold ${user.isVip ? 'text-[#E6C785]' : 'text-[#94A3B8]'}`}>
                {user.isVip ? 'VIP Faol' : 'Oddiy profil'}
              </p>
              {user.isVip && remaining ? (
                <>
                  <p className="font-mono-num text-xs text-[#7DD3FC]">
                    Qolgan vaqt: {remaining}
                  </p>
                  {user.vipExpiresAt && (
                    <p className="text-[11px] text-[#94A3B8]">
                      Muddati: {new Date(user.vipExpiresAt).toLocaleDateString('uz-UZ')}
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-[#94A3B8]">
                  Muddati tugaganda EXP, daraja va g‘alabalaringiz saqlanib qoladi.
                </p>
              )}
            </div>
          </div>
        </section>

        {/* Plans Grid */}
        <section className="space-y-3">
          <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#E6C785]">
            VIP Tariflar
          </h2>
          {loading ? (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              <SkeletonBlock className="h-64 rounded-2xl" />
              <SkeletonBlock className="h-64 rounded-2xl" />
              <SkeletonBlock className="h-64 rounded-2xl" />
              <SkeletonBlock className="h-64 rounded-2xl" />
            </div>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {plans.map((plan) => {
                const st = VIP_TIER_STYLE[plan.tier] ?? VIP_TIER_STYLE.gold;
                const canAfford = user.hearts >= plan.priceHearts;
                return (
                  <article
                    key={plan.id}
                    className={`rounded-2xl border bg-gradient-to-b ${st.glow} ${st.border} p-5 flex flex-col justify-between gap-4 transition-all hover:-translate-y-0.5`}
                  >
                    <div className="space-y-3">
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <p className={`text-[10px] font-bold uppercase tracking-wider ${st.badge}`}>
                            {plan.badgeLabel || plan.tier}
                          </p>
                          <h3 className="font-display text-2xl font-bold text-[#F8FAFC]">
                            {plan.name}
                          </h3>
                        </div>
                        <span className="font-mono-num text-xs text-[#94A3B8] shrink-0">
                          {plan.durationDays} kun
                        </span>
                      </div>

                      <p className="font-mono-num text-2xl font-bold text-[#E6C785]">
                        {plan.priceHearts.toLocaleString('uz-UZ')} 🚬
                      </p>

                      {plan.description && (
                        <p className="text-xs text-[#CBD5E1]/80 leading-relaxed">
                          {plan.description}
                        </p>
                      )}

                      <ul className="space-y-1.5 text-xs text-[#E2E8F0]">
                        {plan.perks.map((perk) => (
                          <li key={perk} className="flex items-start gap-2">
                            <Check className={`w-3.5 h-3.5 mt-0.5 shrink-0 ${st.badge}`} />
                            <span>{perk}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <button
                      type="button"
                      disabled={busyPlanId === plan.id}
                      onClick={() => void handlePurchase(plan)}
                      className={`w-full py-2.5 px-4 rounded-xl text-xs font-bold transition-all active:scale-[0.985] disabled:opacity-55 ${st.cta}`}
                    >
                      {busyPlanId === plan.id
                        ? 'Amalga oshirilmoqda...'
                        : user.isVip
                          ? 'Uzaytirish'
                          : canAfford
                            ? 'Faollashtirish'
                            : `${plan.priceHearts} 🚬 kerak`}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Perks Matrix + VIP Gift Sender */}
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
          <section className="lg:col-span-5 rounded-2xl border border-[#38BDF8]/25 bg-[#0D131D]/90 p-5 space-y-3">
            <h2 className="font-display text-2xl font-bold text-[#7DD3FC] inline-flex items-center gap-2">
              <Sparkles className="w-5 h-5" />
              Faol VIP imtiyozlar
            </h2>
            <ul className="space-y-2 text-xs">
              {FLAG_LABELS.map((item) => {
                const enabled = flags ? flags[item.key] : true;
                return (
                  <li
                    key={item.key}
                    className={`flex items-center justify-between gap-2 py-1.5 border-b border-white/10 last:border-b-0 ${
                      enabled ? 'text-[#E2E8F0]' : 'text-[#64748B] line-through'
                    }`}
                  >
                    <span>{item.label}</span>
                    <span className={`font-semibold shrink-0 ${enabled ? 'text-[#38BDF8]' : 'text-[#64748B]'}`}>
                      {enabled ? 'Faol' : 'O‘chiq'}
                    </span>
                  </li>
                );
              })}
            </ul>
          </section>

          <section className="lg:col-span-7 rounded-2xl border border-[#9333EA]/35 bg-[#120F21]/90 p-5 space-y-4">
            <div className="flex items-center justify-between gap-3">
              <div>
                <h2 className="font-display text-2xl font-bold text-[#D8B4FE] inline-flex items-center gap-2">
                  <Gift className="w-5 h-5" />
                  VIP sovg‘a yuborish
                </h2>
                <p className="text-xs text-[#CBD5E1]/75">
                  {user.isVip
                    ? 'Do‘stingizga eksklyuziv sovg‘a va tabrik xabari yuboring.'
                    : 'Sovg‘a yuborish faqat faol VIP foydalanuvchilar uchun ochiq.'}
                </p>
              </div>
            </div>

            {giftItems.length === 0 ? (
              <p className="text-xs text-[#94A3B8]">Hozircha VIP sovg‘alar katalogda yo‘q.</p>
            ) : (
              <form onSubmit={handleSendGift} className="space-y-3">
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label htmlFor="vip-gift-user" className="block text-[11px] text-[#D8B4FE] mb-1">
                      Qabul qiluvchi (@username)
                    </label>
                    <input
                      id="vip-gift-user"
                      type="text"
                      required
                      value={giftUsername}
                      onChange={(e) => setGiftUsername(e.target.value)}
                      placeholder="@foydalanuvchi"
                      className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-[#9333EA]/35 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#C084FC]"
                    />
                  </div>
                  <div>
                    <label htmlFor="vip-gift-item" className="block text-[11px] text-[#D8B4FE] mb-1">
                      Sovg‘a turi
                    </label>
                    <select
                      id="vip-gift-item"
                      value={giftCosmeticId}
                      onChange={(e) => setGiftCosmeticId(e.target.value)}
                      className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-[#9333EA]/35 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#C084FC]"
                    >
                      {giftItems.map((g) => (
                        <option key={g.id} value={g.id}>
                          {g.previewValue} {g.name} ({g.priceHearts} 🚬)
                        </option>
                      ))}
                    </select>
                  </div>
                </div>
                <div>
                  <label htmlFor="vip-gift-msg" className="block text-[11px] text-[#D8B4FE] mb-1">
                    Qisqa xabar (ixtiyoriy)
                  </label>
                  <input
                    id="vip-gift-msg"
                    type="text"
                    maxLength={120}
                    value={giftMessage}
                    onChange={(e) => setGiftMessage(e.target.value)}
                    placeholder="Omad va chiroyli g‘alabalar!"
                    className="w-full px-3 py-2 rounded-lg bg-[#090D16] border border-[#9333EA]/35 text-xs text-[#F8FAFC] focus:outline-none focus:border-[#C084FC]"
                  />
                </div>
                <button
                  type="submit"
                  disabled={sendingGift || !user.isVip}
                  className="px-4 py-2 rounded-xl bg-gradient-to-r from-[#9333EA] to-[#2563EB] text-white text-xs font-bold hover:brightness-110 disabled:opacity-45 transition-all"
                >
                  {sendingGift ? 'Yuborilmoqda...' : 'Sovg‘ani yuborish'}
                </button>
              </form>
            )}

            {recentGifts.length > 0 && (
              <div className="pt-3 border-t border-white/10 space-y-2">
                <p className="text-xs font-semibold text-[#E6C785]">Sizga kelgan VIP sovg‘alar</p>
                <div className="space-y-1.5 max-h-40 overflow-y-auto noir-scrollbar">
                  {recentGifts.map((rg) => (
                    <div
                      key={rg.id}
                      className="flex items-center justify-between gap-2 text-xs rounded-lg bg-black/30 px-3 py-2"
                    >
                      <div className="min-w-0">
                        <p className="text-[#F8FAFC] truncate">
                          <span className="mr-1.5">{rg.giftPreviewValue}</span>
                          <strong>{rg.giftName}</strong> — @{rg.senderUsername}
                        </p>
                        {rg.message && (
                          <p className="text-[11px] text-[#94A3B8] truncate">{rg.message}</p>
                        )}
                      </div>
                      <span className="text-[10px] text-[#94A3B8] shrink-0">
                        {new Date(rg.createdAt).toLocaleDateString('uz-UZ')}
                      </span>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
