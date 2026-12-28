import { useEffect, useMemo, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  FileText,
  Flame,
  Gift,
  Lock,
  Palette,
  Pencil,
  Send,
  Shield,
  Sparkles,
  Swords,
  Trophy,
  Upload,
  Users,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { formatVipRemaining } from '../game/economy';
import { getRoleName } from '../game/roles';
import type {
  AvatarId,
  BattleUserStats,
  CosmeticCategory,
  FriendListItem,
  FriendRequestItem,
  HeartTransaction,
  MatchHistoryItem,
  ProfileCosmeticItem,
  ReferralSummary,
  UserCosmeticsOverview,
  UserProfile,
} from '../game/types';
import { buildTelegramShareUrl, tryOpenTelegramLink } from '../utils/telegram';
import { AVATAR_OPTIONS, Avatar } from './Avatar';
import { SkeletonBlock, useToast } from './UiPrimitives';

const STUDIO_TABS: Array<{ id: Exclude<CosmeticCategory, 'gift'>; label: string }> = [
  { id: 'frame', label: 'Ramkalar' },
  { id: 'background', label: 'Profil fonlari' },
  { id: 'nick_effect', label: 'Nik effektlari' },
  { id: 'title', label: 'Unvonlar' },
  { id: 'animation', label: 'Animatsiyalar' },
];

function getEquippedIdForCategory(
  user: UserProfile,
  cat: Exclude<CosmeticCategory, 'gift'>
): string | null {
  if (cat === 'frame') return user.equippedFrameId;
  if (cat === 'background') return user.equippedBgId;
  if (cat === 'nick_effect') return user.equippedNickEffectId;
  if (cat === 'title') return user.equippedTitleId;
  return user.equippedAnimId;
}

export function ProfileView({
  user,
  onUserUpdated,
  onOpenVip,
}: {
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onOpenVip?: () => void;
}) {
  const { pushToast } = useToast();
  const [transactions, setTransactions] = useState<HeartTransaction[]>([]);
  const [matches, setMatches] = useState<MatchHistoryItem[]>([]);
  const [referral, setReferral] = useState<ReferralSummary | null>(null);
  const [battleStats, setBattleStats] = useState<BattleUserStats | null>(null);
  const [cosmeticsData, setCosmeticsData] = useState<UserCosmeticsOverview | null>(null);
  const [friendsData, setFriendsData] = useState<{
    friends: FriendListItem[];
    incomingRequests: FriendRequestItem[];
    outgoingRequests: FriendRequestItem[];
  } | null>(null);
  const [busyFriendReqId, setBusyFriendReqId] = useState<string | null>(null);
  const [studioTab, setStudioTab] = useState<Exclude<CosmeticCategory, 'gift'>>('frame');
  const [busyCosmeticId, setBusyCosmeticId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [editingName, setEditingName] = useState(false);
  const [draftName, setDraftName] = useState(user.displayName);
  const [savingName, setSavingName] = useState(false);

  useEffect(() => {
    setDraftName(user.displayName);
  }, [user.displayName]);

  useEffect(() => {
    let active = true;
    Promise.all([
      api.getProfile(),
      api.getMyReferrals(),
      api.getMyBattleStats().catch(() => null),
      api.getProfileCosmetics().catch(() => null),
      api.getFriends().catch(() => null),
    ])
      .then(([res, refRes, bStats, cosRes, fRes]) => {
        if (!active) return;
        onUserUpdated(res.user);
        setTransactions(res.transactions);
        setMatches(res.matches);
        setReferral(refRes.referral);
        if (bStats) setBattleStats(bStats);
        if (cosRes) setCosmeticsData(cosRes);
        if (fRes) setFriendsData(fRes);
      })
      .catch((err) => {
        if (active) {
          pushToast(err instanceof Error ? err.message : 'Profil yuklanmadi.', 'error');
        }
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const handleFriendResponse = async (requestId: string, action: 'accept' | 'reject') => {
    setBusyFriendReqId(requestId);
    try {
      await api.respondFriendRequest(requestId, action);
      const refreshed = await api.getFriends().catch(() => null);
      if (refreshed) setFriendsData(refreshed);
      pushToast(
        action === 'accept' ? 'Do‘stlik taklifi qabul qilindi!' : 'Taklif rad etildi.',
        action === 'accept' ? 'success' : 'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Amal bajarilmadi.', 'error');
    } finally {
      setBusyFriendReqId(null);
    }
  };

  const handleAvatarChange = async (avatarId: AvatarId) => {
    setSavingAvatar(true);
    try {
      const res = await api.updateAvatar(avatarId);
      onUserUpdated(res.user);
      pushToast('Profil qiyofasi yangilandi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Qiyofa saqlanmadi.', 'error');
    } finally {
      setSavingAvatar(false);
    }
  };

  const handleSaveName = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = draftName.trim();
    if (cleaned.length < 2) {
      pushToast('Ism kamida 2 ta belgidan iborat bo‘lishi kerak.', 'error');
      return;
    }
    setSavingName(true);
    try {
      const res = await api.updateProfile({
        displayName: cleaned,
        email: user.email || null,
      });
      onUserUpdated(res.user);
      setEditingName(false);
      pushToast('Ismingiz yangilandi.', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Ism saqlanmadi.', 'error');
    } finally {
      setSavingName(false);
    }
  };

  const handleCustomAvatarUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 240 * 1024) {
      pushToast('Rasm hajmi 240 KB dan oshmasligi kerak.', 'error');
      return;
    }
    const reader = new FileReader();
    reader.onload = async () => {
      const dataUrl = typeof reader.result === 'string' ? reader.result : '';
      if (!dataUrl) return;
      setSavingAvatar(true);
      try {
        const res = await api.uploadAvatar(dataUrl);
        onUserUpdated(res.user);
        pushToast('Shaxsiy avatar yuklandi.', 'success');
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Rasm yuklanmadi.', 'error');
      } finally {
        setSavingAvatar(false);
      }
    };
    reader.readAsDataURL(file);
    e.target.value = '';
  };

  const unlockedSet = useMemo(
    () => new Set(cosmeticsData?.unlockedIds ?? []),
    [cosmeticsData?.unlockedIds]
  );

  const tabItems = useMemo(
    () =>
      (cosmeticsData?.catalog ?? []).filter(
        (item) => item.category === studioTab && item.isActive
      ),
    [cosmeticsData?.catalog, studioTab]
  );

  const isCosmeticAvailable = (item: ProfileCosmeticItem) => {
    if (item.accessType === 'free') return true;
    if (item.accessType === 'level') return user.level >= item.requiredLevel || unlockedSet.has(item.id);
    if (item.accessType === 'vip') return user.isVip;
    return unlockedSet.has(item.id);
  };

  const handleEquipOrUnlock = async (item: ProfileCosmeticItem) => {
    const category = item.category as Exclude<CosmeticCategory, 'gift'>;
    const equippedId = getEquippedIdForCategory(user, category);
    setBusyCosmeticId(item.id);
    try {
      if (isCosmeticAvailable(item)) {
        const nextId = equippedId === item.id ? null : item.id;
        const res = await api.equipProfileCosmetic(category, nextId);
        onUserUpdated(res.user);
        pushToast(nextId ? `«${item.name}» taqildi.` : 'Bezak yechib olindi.', 'success');
      } else if (item.accessType === 'hearts') {
        const res = await api.unlockProfileCosmetic(item.id);
        onUserUpdated(res.user);
        setCosmeticsData((prev) =>
          prev
            ? {
                ...prev,
                unlockedIds: prev.unlockedIds.includes(item.id)
                  ? prev.unlockedIds
                  : [...prev.unlockedIds, item.id],
              }
            : prev
        );
        pushToast(`«${item.name}» sotib olindi va ochildi!`, 'success');
      } else if (item.accessType === 'vip') {
        pushToast('Bu bezak faqat faol VIP a’zolari uchun.', 'info');
        onOpenVip?.();
      } else {
        pushToast(`Bu bezak uchun ${item.requiredLevel}-daraja kerak.`, 'info');
      }
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bezakni qo‘llab bo‘lmadi.', 'error');
    } finally {
      setBusyCosmeticId(null);
    }
  };

  const winRate =
    user.gamesPlayed > 0 ? Math.round((user.wins / user.gamesPlayed) * 100) : 0;
  const vipRemaining = formatVipRemaining(user.vipExpiresAt);
  const heroBgClass = user.cosmetics?.bgClass || (user.isVip ? 'bg-profile-vip-nebula' : 'bg-profile-obsidian');
  const heroAnimClass = user.cosmetics?.animClass || (user.isVip ? 'anim-vip-aurora' : 'anim-none');
  const nickClass = user.cosmetics?.nickClass || 'nick-standard';

  return (
    <main className="profile-dark-shell animate-page-enter min-h-[calc(100vh-64px)] px-4 sm:px-8 py-6 sm:py-8">
      <div className="max-w-6xl mx-auto space-y-6 sm:space-y-8">
        {/* Hero Gaming Profile Card */}
        <section
          className={`relative overflow-hidden rounded-3xl border ${heroBgClass} ${heroAnimClass} p-5 sm:p-8 shadow-[0_20px_54px_rgba(0,0,0,0.62)]`}
        >
          {user.cosmetics?.bgAssetUrl && (
            <img
              src={user.cosmetics.bgAssetUrl}
              alt=""
              aria-hidden="true"
              className="pointer-events-none absolute inset-0 w-full h-full object-cover opacity-25"
            />
          )}

          <div className="relative z-10 flex flex-col lg:flex-row lg:items-center justify-between gap-6">
            <div className="flex flex-col sm:flex-row items-start sm:items-center gap-4 sm:gap-5 min-w-0">
              <div className="relative shrink-0">
                <Avatar
                  avatarId={user.avatarId}
                  avatarUrl={user.avatarUrl}
                  username={user.displayName}
                  size="xl"
                  frameClass={
                    user.cosmetics?.frameClass ||
                    (user.isVip ? 'frame-vip-gold-pulse' : 'frame-default')
                  }
                  frameAssetUrl={user.cosmetics?.frameAssetUrl}
                />
                <span
                  title={`Daraja ${user.level}`}
                  className="absolute -bottom-1.5 -right-1.5 z-20 inline-flex items-center gap-1 px-2 py-0.5 rounded-lg border border-[#38BDF8]/70 bg-[#07111F] text-[11px] font-mono-num font-bold text-[#7DD3FC] shadow-md"
                >
                  {user.levelBadgeIcon || '🛡️'} {user.level}
                </span>
              </div>

              <div className="space-y-1.5 min-w-0">
                <div className="flex flex-wrap items-center gap-2 text-[11px]">
                  {user.isVip ? (
                    <span className="inline-flex items-center gap-1 font-bold uppercase tracking-wider text-[#E6C785]">
                      <Crown className="w-3.5 h-3.5" />
                      {user.vipPlanName || 'VIP'}
                      {vipRemaining ? ` · ${vipRemaining}` : ''}
                    </span>
                  ) : (
                    <span className="text-[#7DD3FC] font-semibold">
                      Oddiy profil
                    </span>
                  )}
                  <span className="text-white/25">·</span>
                  <span className="text-[#CBD5E1]/80">
                    {user.cosmetics?.customTitle || user.levelTitle || 'Yangi o‘yinchi'}
                  </span>
                  <span className="text-white/25 hidden sm:inline">·</span>
                  <span className="text-[#94A3B8] hidden sm:inline">
                    {new Date(user.createdAt).toLocaleDateString('uz-UZ')}
                  </span>
                </div>

                {editingName ? (
                  <form onSubmit={handleSaveName} className="flex flex-wrap items-center gap-2 py-0.5">
                    <input
                      type="text"
                      required
                      minLength={2}
                      maxLength={36}
                      autoFocus
                      value={draftName}
                      onChange={(e) => setDraftName(e.target.value)}
                      aria-label="Ko‘rinadigan ism"
                      className="px-3 py-1.5 rounded-lg bg-[#090D16] border border-[#38BDF8]/50 text-sm text-[#F8FAFC] focus:outline-none focus:border-[#7DD3FC] w-48 sm:w-56"
                    />
                    <button
                      type="submit"
                      disabled={savingName}
                      aria-label="Saqlash"
                      className="p-2 rounded-lg bg-[#2563EB] text-white disabled:opacity-55"
                    >
                      <Check className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      disabled={savingName}
                      onClick={() => {
                        setDraftName(user.displayName);
                        setEditingName(false);
                      }}
                      aria-label="Bekor qilish"
                      className="p-2 rounded-lg border border-white/20 text-[#E2E8F0] hover:bg-white/10"
                    >
                      <X className="w-4 h-4" />
                    </button>
                  </form>
                ) : (
                  <div className="flex items-center gap-2 min-w-0">
                    <h1 className={`font-display text-3xl sm:text-4xl font-bold truncate ${nickClass}`}>
                      {user.displayName}
                    </h1>
                    <button
                      type="button"
                      onClick={() => {
                        setDraftName(user.displayName);
                        setEditingName(true);
                      }}
                      aria-label="Ismni tahrirlash"
                      title="Ismni tahrirlash"
                      className="p-1.5 rounded-lg border border-white/15 bg-black/40 text-[#E6C785] hover:border-[#38BDF8] transition-colors shrink-0"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <p className="text-xs text-[#94A3B8] truncate">
                  @{user.username} ·{' '}
                  {user.telegramLinked || user.telegramId
                    ? 'Telegram hisobi ulangan (maxfiy)'
                    : 'Telegram hisobi ulanmagan'}
                </p>

                {/* Animated EXP Progression Bar */}
                <div className="pt-2 space-y-1.5 max-w-md w-full">
                  <div className="flex items-center justify-between gap-3 text-[11px] font-mono-num">
                    <span className="text-[#7DD3FC] font-bold">
                      LVL {user.level} · {user.exp} EXP
                    </span>
                    <span className="text-[#CBD5E1]/80">
                      {user.nextLevel && user.nextLevelExp !== null
                        ? `LVL ${user.nextLevel} gacha: ${Math.max(0, user.nextLevelExp - user.exp)} EXP`
                        : 'Maksimal daraja!'}
                    </span>
                  </div>
                  <div
                    role="progressbar"
                    aria-valuenow={user.expProgressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="h-2.5 w-full rounded-full bg-black/60 border border-[#38BDF8]/30 overflow-hidden"
                  >
                    <div
                      className="exp-bar-fill h-full rounded-full transition-all duration-500"
                      style={{ width: `${Math.max(4, user.expProgressPercent)}%` }}
                    />
                  </div>
                </div>
              </div>
            </div>

            <div className="flex flex-col gap-3 w-full lg:w-auto lg:min-w-[360px]">
              <div className="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                <div className="rounded-xl border border-[#E6C785]/25 bg-black/45 px-3 py-2.5">
                  <span className="text-[10px] text-[#94A3B8] block">Balans</span>
                  <span className="font-mono-num text-base sm:text-lg font-bold text-[#E6C785]">
                    {user.hearts}{' '}
                    <span aria-hidden="true">🚬</span>
                  </span>
                </div>
                <div className="rounded-xl border border-[#38BDF8]/25 bg-black/45 px-3 py-2.5">
                  <span className="text-[10px] text-[#94A3B8] block">G‘alaba / Mag‘lub</span>
                  <span className="font-mono-num text-base sm:text-lg font-bold text-[#F8FAFC]">
                    {user.wins} / {user.losses}
                  </span>
                </div>
                <div className="rounded-xl border border-[#2EA878]/30 bg-black/45 px-3 py-2.5">
                  <span className="text-[10px] text-[#94A3B8] block">G‘alaba foizi</span>
                  <span className="font-mono-num text-base sm:text-lg font-bold text-[#4ADE80]">
                    {winRate}%
                  </span>
                </div>
                <div className="rounded-xl border border-[#9333EA]/35 bg-black/45 px-3 py-2.5">
                  <span className="text-[10px] text-[#94A3B8] flex items-center gap-1">
                    <Flame className="w-3 h-3 text-[#C084FC]" />
                    Ketma-ket
                  </span>
                  <span className="font-mono-num text-base sm:text-lg font-bold text-[#D8B4FE]">
                    {user.winStreak}{' '}
                    <span className="text-[10px] font-normal text-[#94A3B8]">
                      (rek {user.bestWinStreak})
                    </span>
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="flex items-center gap-3 text-[11px] text-[#CBD5E1]">
                  <span className="inline-flex items-center gap-1">
                    <Shield className="w-3.5 h-3.5 text-[#2EA878]" />
                    {user.protectionCount ?? 0}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <FileText className="w-3.5 h-3.5 text-[#D5AF65]" />
                    {user.documentsCount ?? 0}
                  </span>
                  <span className="inline-flex items-center gap-1">
                    <Sparkles className="w-3.5 h-3.5 text-[#38BDF8]" />
                    {user.activeRoleCount ?? 0}
                  </span>
                </div>

                {onOpenVip && (
                  <button
                    type="button"
                    onClick={onOpenVip}
                    className={`px-3.5 py-1.5 rounded-xl text-xs font-bold inline-flex items-center gap-1.5 transition-all active:scale-95 ${
                      user.isVip
                        ? 'border border-[#E6C785]/55 bg-[#E6C785]/15 text-[#E6C785] hover:bg-[#E6C785]/25'
                        : 'bg-gradient-to-r from-[#2563EB] to-[#9333EA] text-white hover:brightness-110'
                    }`}
                  >
                    <Crown className="w-3.5 h-3.5" />
                    {user.isVip ? 'VIP boshqaruvi' : 'VIP ga o‘tish'}
                  </button>
                )}
              </div>
            </div>
          </div>
        </section>

        {/* Battle Gift Collections ("Kolleksiyalar") */}
        <section
          aria-labelledby="profile-collections-heading"
          className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="profile-collections-heading"
                className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2"
              >
                <Gift className="w-5 h-5 text-[#D5AF65]" />
                Kolleksiyalar
              </h2>
              <p className="text-xs text-[#9299A6]">
                Battle janglarida sizga yuborilgan sovg‘alar — eng qimmatidan boshlab.
              </p>
            </div>
            {battleStats && battleStats.giftCollection.length > 0 && (
              <span className="text-xs font-mono-num text-[#E6C785]">
                Jami:{' '}
                <strong>
                  {battleStats.giftCollection.reduce((acc, g) => acc + g.count, 0)} ta
                </strong>
              </span>
            )}
          </div>

          {loading && !battleStats ? (
            <div className="space-y-2.5">
              <SkeletonBlock className="h-14 rounded-xl" />
              <SkeletonBlock className="h-14 rounded-xl" />
            </div>
          ) : !battleStats || battleStats.giftCollection.length === 0 ? (
            <p className="text-xs text-[#9299A6]">
              Hali battle sovg‘alari olinmagan. Live Battle janglarida muxlislardan sovg‘a yig‘ing.
            </p>
          ) : (
            <div className="flex flex-col divide-y divide-[#D5AF65]/15 rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/80 overflow-hidden">
              {battleStats.giftCollection.map((item) => {
                const isPremium = item.category === 'premium';
                return (
                  <div
                    key={item.giftId}
                    className="flex items-center justify-between gap-3 px-4 py-3 hover:bg-[#131D19]/70 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <div
                        className={`w-10 h-10 rounded-lg border flex items-center justify-center shrink-0 ${
                          isPremium
                            ? 'border-[#E6C785]/45 bg-[#2A1F0D]/70'
                            : 'border-[#D5AF65]/25 bg-[#121A17]'
                        }`}
                      >
                        {item.image ? (
                          <img
                            src={item.image}
                            alt={item.name}
                            className="w-7 h-7 object-contain"
                          />
                        ) : (
                          <span className="text-2xl leading-none" aria-hidden="true">
                            {item.icon || '🎁'}
                          </span>
                        )}
                      </div>
                      <div className="min-w-0">
                        <p className="text-sm font-bold text-[#F3EBDC] truncate">{item.name}</p>
                        <p className="text-[11px] font-mono-num text-[#9299A6]">
                          <span className={isPremium ? 'text-[#E6C785] font-semibold' : ''}>
                            {isPremium ? 'Premium' : 'Oddiy'}
                          </span>{' '}
                          · {item.heartPrice.toLocaleString('uz-UZ')} 🚬
                        </p>
                      </div>
                    </div>

                    <div className="shrink-0 text-right">
                      <span
                        className={`inline-flex items-center gap-1.5 px-3 py-1 rounded-lg border font-mono-num text-sm font-bold ${
                          isPremium
                            ? 'border-[#E6C785]/45 bg-[#E6C785]/12 text-[#F5DC9F]'
                            : 'border-[#D5AF65]/25 bg-[#121A17] text-[#F3F4F6]'
                        }`}
                      >
                        <span aria-hidden="true">{item.icon || '🎁'}</span>
                        <span>× {item.count}</span>
                      </span>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {/* Friends & Incoming Requests ("Do‘stlar") */}
        <section
          aria-labelledby="profile-friends-heading"
          className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2
                id="profile-friends-heading"
                className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2"
              >
                <Users className="w-5 h-5 text-[#D5AF65]" />
                Do‘stlar
              </h2>
              <p className="text-xs text-[#9299A6]">
                Do‘stlaringiz battle’ga chiqqanda bot orqali xabar olasiz.
              </p>
            </div>
            {friendsData && (
              <span className="text-xs font-mono-num text-[#E6C785]">
                <strong>{friendsData.friends.length} ta do‘st</strong>
              </span>
            )}
          </div>

          {friendsData && friendsData.incomingRequests.length > 0 && (
            <div className="rounded-xl border border-[#D5AF65]/30 bg-[#121A17] p-3.5 space-y-2.5">
              <p className="text-xs font-semibold text-[#E6C785]">
                Kiruvchi takliflar ({friendsData.incomingRequests.length})
              </p>
              <div className="space-y-2">
                {friendsData.incomingRequests.map((req) => (
                  <div
                    key={req.requestId}
                    className="flex items-center justify-between gap-3 rounded-lg border border-white/10 bg-black/35 px-3 py-2"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        avatarId={req.avatarId}
                        avatarUrl={req.avatarUrl}
                        username={req.displayName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#F3EBDC] truncate">{req.displayName}</p>
                        <p className="text-[11px] text-[#9299A6] truncate">@{req.username}</p>
                      </div>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        disabled={busyFriendReqId === req.requestId}
                        onClick={() => void handleFriendResponse(req.requestId, 'accept')}
                        className="px-2.5 py-1.5 rounded-lg bg-[#2B3B5C] text-[#E9FBF2] text-[11px] font-bold hover:bg-[#18593F] disabled:opacity-50"
                      >
                        ✅ Qabul qilish
                      </button>
                      <button
                        type="button"
                        disabled={busyFriendReqId === req.requestId}
                        onClick={() => void handleFriendResponse(req.requestId, 'reject')}
                        className="px-2.5 py-1.5 rounded-lg border border-[#FCA5A5]/35 text-[#FCA5A5] text-[11px] font-bold hover:bg-[#FCA5A5]/10 disabled:opacity-50"
                      >
                        ❌ Rad etish
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          )}

          {!friendsData ? (
            <div className="space-y-2">
              <SkeletonBlock className="h-12 rounded-xl" />
            </div>
          ) : friendsData.friends.length === 0 ? (
            <p className="text-xs text-[#9299A6]">
              Hozircha do‘stlar yo‘q. Faxr devori yoki xona ichidan boshqa o‘yinchi profilini ochib, «🤝 Do‘stlik taklifi» yuborishingiz mumkin.
            </p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              {friendsData.friends.map((fr) => (
                <div
                  key={fr.userId}
                  className="flex items-center justify-between gap-3 rounded-xl border border-[#D5AF65]/20 bg-[#090B10]/80 px-3.5 py-2.5"
                >
                  <div className="flex items-center gap-2.5 min-w-0">
                    <Avatar
                      avatarId={fr.avatarId}
                      avatarUrl={fr.avatarUrl}
                      username={fr.displayName}
                      size="sm"
                    />
                    <div className="min-w-0">
                      <p className="text-sm font-bold text-[#F3EBDC] truncate">{fr.displayName}</p>
                      <p className="text-[11px] text-[#9299A6] truncate">
                        @{fr.username} · {fr.rating} ochko
                      </p>
                    </div>
                  </div>
                  <span className="shrink-0 text-[11px] font-bold text-[#4ADE80]">✅ Do‘stingiz</span>
                </div>
              ))}
            </div>
          )}
        </section>

        {/* Interactive Profile Customization Studio */}
        <section className="rounded-3xl border border-[#38BDF8]/25 bg-[#0C121C]/90 p-5 sm:p-6 space-y-4">
          <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#F8FAFC] inline-flex items-center gap-2">
                <Palette className="w-5 h-5 text-[#38BDF8]" />
                Profil dizayn studiyasi
              </h2>
              <p className="text-xs text-[#94A3B8]">
                Avatar ramkasi, profil foni, nik effekti va unvonlarni daraja, 🚬 yoki VIP orqali oching.
              </p>
            </div>
            <div className="flex flex-wrap gap-1.5">
              {STUDIO_TABS.map((t) => {
                const active = studioTab === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => setStudioTab(t.id)}
                    className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
                      active
                        ? 'bg-[#2563EB] text-white shadow-sm'
                        : 'bg-black/40 border border-white/10 text-[#CBD5E1] hover:border-[#38BDF8]/50'
                    }`}
                  >
                    {t.label}
                  </button>
                );
              })}
            </div>
          </div>

          {!cosmeticsData ? (
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <SkeletonBlock className="h-28 rounded-xl" />
              <SkeletonBlock className="h-28 rounded-xl" />
              <SkeletonBlock className="h-28 rounded-xl" />
              <SkeletonBlock className="h-28 rounded-xl" />
            </div>
          ) : tabItems.length === 0 ? (
            <p className="text-xs text-[#94A3B8]">Bu bo‘limda hozircha bezaklar yo‘q.</p>
          ) : (
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
              {tabItems.map((item) => {
                const available = isCosmeticAvailable(item);
                const equipped = getEquippedIdForCategory(user, studioTab) === item.id;
                const badgeText =
                  item.accessType === 'vip'
                    ? 'VIP'
                    : item.accessType === 'level'
                      ? `LVL ${item.requiredLevel}`
                      : item.accessType === 'hearts'
                        ? `${item.priceHearts} 🚬`
                        : 'Bepul';

                return (
                  <article
                    key={item.id}
                    className={`rounded-2xl border p-3.5 flex flex-col justify-between gap-3 transition-all ${
                      equipped
                        ? 'border-[#38BDF8] bg-[#102038] shadow-[0_0_18px_rgba(56,189,248,0.22)]'
                        : 'border-white/12 bg-black/40 hover:border-white/30'
                    }`}
                  >
                    <div className="space-y-2">
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <h3 className="text-sm font-bold text-[#F8FAFC] truncate">{item.name}</h3>
                          <p className="text-[11px] text-[#94A3B8] line-clamp-2">{item.description}</p>
                        </div>
                        <span
                          className={`text-[10px] font-bold shrink-0 ${
                            item.accessType === 'vip'
                              ? 'text-[#E6C785]'
                              : item.accessType === 'level'
                                ? 'text-[#7DD3FC]'
                                : item.accessType === 'hearts'
                                  ? 'text-[#D8B4FE]'
                                  : 'text-[#4ADE80]'
                          }`}
                        >
                          {badgeText}
                        </span>
                      </div>

                      {/* Live Mini Preview */}
                      <div className="h-14 rounded-xl bg-[#070B12] border border-white/10 flex items-center justify-center overflow-hidden px-3">
                        {studioTab === 'frame' ? (
                          <Avatar
                            avatarId={user.avatarId}
                            avatarUrl={user.avatarUrl}
                            username={user.displayName}
                            size="sm"
                            frameClass={item.cssClass}
                            frameAssetUrl={item.assetUrl}
                          />
                        ) : studioTab === 'background' ? (
                          <div className={`w-full h-10 rounded-lg border ${item.cssClass}`} />
                        ) : studioTab === 'nick_effect' ? (
                          <span className={`font-display text-lg font-bold ${item.cssClass}`}>
                            {user.displayName}
                          </span>
                        ) : studioTab === 'title' ? (
                          <span className="text-xs font-bold tracking-wide text-[#E6C785]">
                            {item.previewValue || item.name}
                          </span>
                        ) : (
                          <div className={`w-full h-10 rounded-lg border border-white/15 bg-[#0D131D] ${item.cssClass}`} />
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={busyCosmeticId === item.id}
                      onClick={() => void handleEquipOrUnlock(item)}
                      className={`w-full py-2 px-3 rounded-xl text-xs font-semibold inline-flex items-center justify-center gap-1.5 transition-all disabled:opacity-50 ${
                        equipped
                          ? 'bg-[#2B3B5C] text-[#F3F4F6]'
                          : available
                            ? 'bg-[#2563EB] hover:bg-[#1D4ED8] text-white'
                            : item.accessType === 'hearts'
                              ? 'bg-[#9333EA] hover:bg-[#7E22CE] text-white'
                              : item.accessType === 'vip'
                                ? 'border border-[#E6C785]/50 text-[#E6C785] hover:bg-[#E6C785]/15'
                                : 'border border-white/15 text-[#94A3B8]'
                      }`}
                    >
                      {!available && item.accessType !== 'hearts' && <Lock className="w-3 h-3" />}
                      {busyCosmeticId === item.id
                        ? 'Kuting...'
                        : equipped
                          ? 'Taqilgan (yechish)'
                          : available
                            ? 'Taqish'
                            : item.accessType === 'hearts'
                              ? `Sotib olish (${item.priceHearts} 🚬)`
                              : item.accessType === 'vip'
                                ? 'VIP bilan ochiladi'
                                : `LVL ${item.requiredLevel} kerak`}
                    </button>
                  </article>
                );
              })}
            </div>
          )}
        </section>

        {/* Neutral Avatar Switcher & Custom Upload */}
        <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-display text-2xl font-bold text-[#E6C785]">
                Qiyofani o‘zgartirish
              </h2>
              <p className="text-xs text-[#9299A6]">
                Avatar faqat profil ko‘rinishi uchun — o‘yin rollari har partiyada serverda tasodifiy belgilanadi.
              </p>
            </div>
            <label className="inline-flex items-center gap-2 px-3.5 py-2 rounded-lg border border-[#D5AF65]/45 text-xs font-semibold text-[#E6C785] hover:bg-[#D5AF65]/15 transition-all active:scale-95 cursor-pointer">
              <Upload className="w-3.5 h-3.5" />
              <span>Rasm yuklash (PNG/JPG)</span>
              <input
                type="file"
                accept="image/png,image/jpeg,image/webp"
                disabled={savingAvatar}
                onChange={handleCustomAvatarUpload}
                className="hidden"
              />
            </label>
          </div>

          <div className="grid grid-cols-3 sm:grid-cols-5 gap-3">
            {AVATAR_OPTIONS.map((opt) => (
              <button
                key={opt.id}
                type="button"
                disabled={savingAvatar}
                onClick={() => handleAvatarChange(opt.id)}
                className={`p-2.5 rounded-xl border flex flex-col items-center gap-2 transition-all duration-200 hover:-translate-y-0.5 active:scale-95 ${
                  user.avatarId === opt.id && !user.avatarUrl
                    ? 'border-[#E6C785] bg-[#D5AF65]/15 shadow-[0_0_12px_rgba(226,197,141,0.16)]'
                    : 'border-[#D5AF65]/20 bg-[#090B10]/65 hover:border-[#D5AF65]/55'
                }`}
              >
                <Avatar avatarId={opt.id} username={opt.label} size="sm" />
                <span className="text-[11px] text-[#F3F4F6]/85 truncate w-full text-center">
                  {opt.label}
                </span>
              </button>
            ))}
          </div>
        </section>

        {/* Referral / Invite Friends Section */}
        <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-5">
          <div className="flex flex-wrap items-start justify-between gap-4">
            <div className="space-y-1">
              <h2 className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2">
                <Users className="w-5 h-5 text-[#D5AF65]" />
                Do‘st taklif qilish
              </h2>
              <p className="text-xs text-[#9299A6]">
                Har bir yangi ro‘yxatdan o‘tgan do‘stingiz uchun{' '}
                <strong className="text-[#E6C785] font-mono-num whitespace-nowrap">
                  +{referral?.rewardHeartsPerInvite ?? 20} 🚬
                </strong>{' '}
                mukofot olasiz va botdan xabar keladi.
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3 w-full sm:w-auto">
              <div className="rounded-xl border border-[#D5AF65]/25 bg-[#090B10] px-4 py-2.5 text-center">
                <span className="text-[10px] text-[#9299A6] block">Taklif qilinganlar</span>
                <span className="font-mono-num text-lg font-bold text-[#F3F4F6]">
                  {referral?.invitedCount ?? 0}
                </span>
              </div>
              <div className="rounded-xl border border-[#D5AF65]/25 bg-[#090B10] px-4 py-2.5 text-center">
                <span className="text-[10px] text-[#9299A6] block">Topilgan 🚬</span>
                <span className="font-mono-num text-lg font-bold text-[#E6C785]">
                  +{referral?.totalHeartsEarned ?? 0} 🚬
                </span>
              </div>
            </div>
          </div>

          {referral && (() => {
            const inviteFullUrl = referral.inviteUrl.startsWith('http')
              ? referral.inviteUrl
              : `${window.location.origin}${referral.invitePath}`;
            const tgShareHref = buildTelegramShareUrl(
              inviteFullUrl,
              '«Qora Shahar» Mafia o‘yiniga mening havolam orqali qo‘shiling!'
            );
            return (
              <div className="space-y-4">
                <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
                  <div className="flex-1 min-w-0 rounded-xl border border-[#D5AF65]/30 bg-[#090B10] px-3.5 py-2.5 text-xs font-mono-num text-[#F3F4F6] break-all">
                    {inviteFullUrl}
                  </div>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteFullUrl).catch(() => {});
                        pushToast('Taklif havolasi nusxalandi.', 'success');
                      }}
                      className="flex-1 sm:flex-none px-4 py-2.5 rounded-lg brass-btn text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Nusxalash
                    </button>
                    <a
                      href={tgShareHref}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (tryOpenTelegramLink(tgShareHref)) {
                          e.preventDefault();
                        }
                      }}
                      className="flex-1 sm:flex-none px-4 py-2.5 rounded-lg border border-[#D5AF65]/45 bg-[#101827] text-[#E6C785] hover:bg-[#D5AF65]/15 text-xs font-semibold inline-flex items-center justify-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Ulashish
                    </a>
                  </div>
                </div>

                <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-1">
                  <div className="rounded-xl border border-[#D5AF65]/15 bg-[#090B10]/60 p-4 space-y-2">
                    <h3 className="text-xs font-semibold text-[#E6C785]">
                      Taklif qilingan do‘stlar
                    </h3>
                    {referral.invitedUsers.length === 0 ? (
                      <p className="text-[11px] text-[#9299A6]">
                        Hali hech kim havolangiz orqali qo‘shilmagan.
                      </p>
                    ) : (
                      <div className="divide-y divide-[#D5AF65]/10 max-h-48 overflow-y-auto noir-scrollbar">
                        {referral.invitedUsers.map((inv) => (
                          <div key={inv.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                            <div className="min-w-0">
                              <p className="text-[#F3F4F6] font-medium truncate">
                                {inv.displayName}{' '}
                                <span className="text-[#9299A6] font-normal">@{inv.username}</span>
                              </p>
                              <p className="text-[10px] text-[#9299A6]">
                                {new Date(inv.createdAt).toLocaleDateString('uz-UZ')}
                              </p>
                            </div>
                            <span
                              className={`text-[10px] font-mono-num font-semibold shrink-0 ${
                                inv.isSuspicious
                                  ? 'text-[#FCA5A5]'
                                  : inv.rewardGranted
                                    ? 'text-emerald-300'
                                    : 'text-[#9299A6]'
                              }`}
                            >
                              {inv.isSuspicious
                                ? 'Tekshiruvda'
                                : inv.rewardGranted
                                  ? `+${inv.rewardHearts} 🚬`
                                  : '0 🚬'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-[#D5AF65]/15 bg-[#090B10]/60 p-4 space-y-2">
                    <h3 className="text-xs font-semibold text-[#E6C785]">
                      Mukofotlar tarixi
                    </h3>
                    {referral.rewardHistory.length === 0 ? (
                      <p className="text-[11px] text-[#9299A6]">Hali mukofot yozuvlari yo‘q.</p>
                    ) : (
                      <div className="divide-y divide-[#D5AF65]/10 max-h-48 overflow-y-auto noir-scrollbar">
                        {referral.rewardHistory.map((rh) => (
                          <div key={rh.id} className="py-1.5 flex items-center justify-between gap-2 text-xs">
                            <div>
                              <p className="text-[#F3F4F6]">@{rh.referredUsername}</p>
                              <p className="text-[10px] text-[#9299A6]">
                                {new Date(rh.createdAt).toLocaleString('uz-UZ')}
                              </p>
                            </div>
                            <span
                              className={`font-mono-num font-semibold ${
                                rh.granted ? 'text-emerald-300' : 'text-[#9299A6]'
                              }`}
                            >
                              {rh.granted ? `+${rh.amount} 🚬` : rh.isSuspicious ? 'Rad etildi' : '0 🚬'}
                            </span>
                          </div>
                        ))}
                      </div>
                    )}
                  </div>
                </div>
              </div>
            );
          })()}
        </section>

        {/* Live Battle Record */}
        {battleStats && (
          <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <h2 className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2">
                <Swords className="w-5 h-5 text-[#2E9BFF]" />
                Live Battle statistikasi
              </h2>
              <span className="text-xs font-mono-num text-[#9299A6]">
                G‘alaba foizi: <strong className="text-[#2EA878]">{battleStats.winRate}%</strong>
              </span>
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-xs">
              <div className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-3">
                <span className="text-[11px] text-[#9299A6] block">Janglar (G‘ / D / M)</span>
                <span className="font-mono-num text-base font-bold text-[#F3F4F6]">
                  {battleStats.battlesPlayed} ({battleStats.wins}/{battleStats.draws}/{battleStats.losses})
                </span>
              </div>
              <div className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-3">
                <span className="text-[11px] text-[#9299A6] block">Jami ball</span>
                <span className="font-mono-num text-base font-bold text-[#7DD3FC]">
                  {battleStats.totalScoreEarned.toLocaleString('uz-UZ')}
                </span>
              </div>
              <div className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-3">
                <span className="text-[11px] text-[#9299A6] block">Yuborilgan sovg‘a</span>
                <span className="font-mono-num text-base font-bold text-[#E6C785]">
                  {battleStats.totalGiftsSentHearts} 🚬
                </span>
              </div>
              <div className="rounded-xl border border-[#D5AF65]/20 bg-[#090B10] p-3">
                <span className="text-[11px] text-[#9299A6] block">Qabul qilingan sovg‘a</span>
                <span className="font-mono-num text-base font-bold text-[#D8B4FE]">
                  {battleStats.totalGiftsReceivedHearts} 🚬
                </span>
              </div>
            </div>

            {battleStats.recentBattles.length > 0 && (
              <div className="divide-y divide-[#D5AF65]/10 text-xs">
                {battleStats.recentBattles.slice(0, 6).map((rb) => (
                  <div key={rb.id} className="py-2 flex items-center justify-between gap-2">
                    <div className="min-w-0">
                      <p className="text-[#F3F4F6] font-medium truncate">
                        vs {rb.opponentName}{' '}
                        <span className="text-[#9299A6]">@{rb.opponentUsername}</span>
                      </p>
                      <p className="text-[11px] text-[#9299A6]">
                        {new Date(rb.finishedAt).toLocaleString('uz-UZ')}
                      </p>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <span className="block font-bold text-[#F3F4F6]">
                        {rb.myScore} : {rb.opponentScore}
                      </span>
                      <span
                        className={`text-[10px] font-bold uppercase ${
                          rb.outcome === 'win'
                            ? 'text-emerald-300'
                            : rb.outcome === 'draw'
                              ? 'text-[#E6C785]'
                              : 'text-[#FCA5A5]'
                        }`}
                      >
                        {rb.outcome === 'win'
                          ? 'G‘alaba'
                          : rb.outcome === 'draw'
                            ? 'Durang'
                            : rb.outcome === 'cancelled'
                              ? 'Bekor'
                              : 'Mag‘lubiyat'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        )}

        {/* Transactions + Recent Matches */}
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="font-display text-2xl font-bold text-[#E6C785]">
              Balans tarixi (🚬)
            </h2>
            {loading ? (
              <div className="space-y-2.5">
                <SkeletonBlock className="h-10" />
                <SkeletonBlock className="h-10" />
              </div>
            ) : transactions.length === 0 ? (
              <p className="text-xs text-[#9299A6]">Hali operatsiyalar yo‘q.</p>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto noir-scrollbar pr-1">
                {transactions.map((tx) => (
                  <div
                    key={tx.id}
                    className="flex items-center justify-between gap-3 py-2 border-b border-[#D5AF65]/10 text-xs"
                  >
                    <div>
                      <p className="text-[#F3F4F6] font-medium">{tx.reason}</p>
                      <p className="text-[11px] text-[#9299A6]">
                        {new Date(tx.createdAt).toLocaleString('uz-UZ')}
                      </p>
                    </div>
                    <span
                      className={`font-mono-num font-semibold shrink-0 ${
                        tx.amount > 0
                          ? 'text-emerald-300'
                          : tx.amount < 0
                            ? 'text-[#FCA5A5]'
                            : 'text-[#9299A6]'
                      }`}
                    >
                      {tx.amount > 0 ? `+${tx.amount}` : tx.amount} 🚬
                    </span>
                  </div>
                ))}
              </div>
            )}
          </section>

          <section className="luxury-card rounded-2xl p-5 sm:p-6 space-y-4">
            <h2 className="font-display text-2xl font-bold text-[#E6C785] inline-flex items-center gap-2">
              <Trophy className="w-5 h-5 text-[#D5AF65]" />
              O‘yinlar tarixi
            </h2>
            {loading ? (
              <div className="space-y-2.5">
                <SkeletonBlock className="h-10" />
                <SkeletonBlock className="h-10" />
              </div>
            ) : matches.length === 0 ? (
              <p className="text-xs text-[#9299A6]">Hali yakunlangan o‘yinlar yo‘q.</p>
            ) : (
              <div className="space-y-2.5 max-h-80 overflow-y-auto noir-scrollbar pr-1">
                {matches.map((m) => (
                  <div
                    key={m.matchId}
                    className="flex items-center justify-between gap-3 py-2 border-b border-[#D5AF65]/10 text-xs"
                  >
                    <div>
                      <p className="text-[#F3F4F6] font-medium">
                        {m.roomName} · {getRoleName(m.role)}
                      </p>
                      <p className="text-[11px] text-[#9299A6]">
                        {m.isWinner ? 'G‘alaba' : m.winnerTeam === 'draw' ? 'Durang' : 'Mag‘lubiyat'} ·{' '}
                        {new Date(m.endedAt).toLocaleDateString('uz-UZ')}
                      </p>
                    </div>
                    <div className="text-right font-mono-num shrink-0">
                      <span className="block text-[#E6C785]">
                        {m.heartsDelta > 0 ? `+${m.heartsDelta} 🚬` : '0 🚬'}
                      </span>
                      <span className="text-[11px] text-[#9299A6]">
                        {m.survived ? 'Tirik qoldi' : 'Halok bo‘ldi'}
                      </span>
                    </div>
                  </div>
                ))}
              </div>
            )}
          </section>
        </div>
      </div>
    </main>
  );
}
