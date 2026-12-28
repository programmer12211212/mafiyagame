import { useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, Clock, Flag, UserCheck, UserPlus, X } from 'lucide-react';
import { api } from '../api/client';
import { RANK_LADDER } from '../game/ranks';
import { getRoleName } from '../game/roles';
import type { AvatarId, PlayerDossier, RoleId } from '../game/types';
import { resolveAvatarImage } from './Avatar';
import { formatSpacedNumber } from './ShopView';
import { SkeletonBlock, useToast } from './UiPrimitives';

const ROLE_PORTRAIT_MAP: Partial<Record<RoleId, string>> = {
  don: '/src/assets/images/avatar_don_1798052182094.jpg',
  mafia: '/src/assets/images/avatar_don_1798052182094.jpg',
  komissar: '/src/assets/images/avatar_komissar_1798052182466.jpg',
  serjant: '/src/assets/images/avatar_komissar_1798052182466.jpg',
  doktor: '/src/assets/images/avatar_doktor_1798052183554.jpg',
  mashuqa: '/src/assets/images/avatar_mashuqa_1798052182921.jpg',
  manyak: '/src/assets/images/avatar_manyak_1798052183129.jpg',
};

function DossierPortrait({
  avatarId,
  avatarUrl,
  displayName,
}: {
  avatarId: AvatarId;
  avatarUrl?: string | null;
  displayName: string;
}) {
  const [failed, setFailed] = useState(false);
  const src = resolveAvatarImage(avatarId, avatarUrl);

  useEffect(() => {
    setFailed(false);
  }, [src]);

  if (src && !failed) {
    return (
      <img
        src={src}
        alt={displayName}
        referrerPolicy="no-referrer"
        onError={() => setFailed(true)}
        className="w-full h-full object-cover"
      />
    );
  }

  return (
    <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
      <rect width="64" height="64" fill="#17231D" />
      <circle cx="32" cy="24" r="10" fill="#E2C58D" fillOpacity="0.88" />
      <path d="M14 58 C16 40, 48 40, 50 58 Z" fill="#C7A66A" fillOpacity="0.75" />
    </svg>
  );
}

function FedoraIcon() {
  return (
    <svg viewBox="0 0 28 20" className="w-5 h-4 shrink-0" aria-hidden="true">
      <path
        d="M6 12 L9 4 C10.5 3.2 12 3.8 14 4.2 C16 3.8 17.5 3.2 19 4 L22 12 Z"
        fill="#2C2217"
        stroke="#1C1712"
        strokeWidth="1"
      />
      <path d="M7.5 10.5 L20.5 10.5 L21 12.2 L7 12.2 Z" fill="#8C2424" />
      <ellipse cx="14" cy="13.2" rx="12.5" ry="2.6" fill="#3B2E1E" stroke="#1C1712" strokeWidth="1" />
    </svg>
  );
}

function SilverPaperclip() {
  return (
    <svg
      viewBox="0 0 28 60"
      className="w-5 h-11 drop-shadow-[0_2px_2px_rgba(0,0,0,0.45)] pointer-events-none"
      aria-hidden="true"
    >
      <path
        d="M9 18 V44 C9 50 19 50 19 44 V14 C19 6 7 6 7 14 V40"
        fill="none"
        stroke="#8C939C"
        strokeWidth="3.2"
        strokeLinecap="round"
      />
      <path
        d="M9 18 V44 C9 50 19 50 19 44 V14 C19 6 7 6 7 14 V40"
        fill="none"
        stroke="#E4E9F0"
        strokeWidth="1.4"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function PlayerDossierModal({
  open,
  target,
  onClose,
  onReportPlayer,
}: {
  open: boolean;
  target: {
    userId: string;
    displayName: string;
    username: string;
    avatarId: AvatarId;
    avatarUrl?: string | null;
    verifiedClean?: boolean;
  } | null;
  onClose: () => void;
  onReportPlayer?: (userId: string) => void;
}) {
  const { pushToast } = useToast();
  const [dossier, setDossier] = useState<PlayerDossier | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [showRanks, setShowRanks] = useState(false);
  const [confirmInvite, setConfirmInvite] = useState(false);
  const [friendBusy, setFriendBusy] = useState(false);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  useEffect(() => {
    if (!open || !target) return;
    let active = true;
    setLoading(true);
    setError(null);
    setShowRanks(false);
    setConfirmInvite(false);
    setFriendBusy(false);

    api
      .getPlayerDossier(target.userId, {
        displayName: target.displayName,
        username: target.username,
        avatarId: target.avatarId,
      })
      .then((res) => {
        if (!active) return;
        setDossier({
          ...res.dossier,
          avatarUrl: res.dossier.avatarUrl ?? target.avatarUrl ?? null,
        });
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'O‘yinchi ishi yuklanmadi.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [open, target?.userId, target?.displayName, target?.username, target?.avatarId, target?.avatarUrl]);

  const handleSendFriendInvite = async () => {
    if (!dossier || friendBusy) return;
    setFriendBusy(true);
    try {
      const res = await api.sendFriendRequest(dossier.userId);
      setDossier((prev) =>
        prev
          ? {
              ...prev,
              friendshipStatus: res.friendshipStatus,
              pendingRequestId: res.requestId,
            }
          : prev
      );
      setConfirmInvite(false);
      pushToast('Do‘stlik taklifi yuborildi!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Taklif yuborilmadi.', 'error');
    } finally {
      setFriendBusy(false);
    }
  };

  const handleRespondFriendInvite = async (action: 'accept' | 'reject') => {
    if (!dossier?.pendingRequestId || friendBusy) return;
    setFriendBusy(true);
    try {
      const res = await api.respondFriendRequest(dossier.pendingRequestId, action);
      setDossier((prev) =>
        prev
          ? {
              ...prev,
              friendshipStatus: res.friendshipStatus,
              pendingRequestId: null,
            }
          : prev
      );
      pushToast(
        action === 'accept' ? 'Do‘stlik taklifi qabul qilindi!' : 'Do‘stlik taklifi rad etildi.',
        action === 'accept' ? 'success' : 'info'
      );
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Amal bajarilmadi.', 'error');
    } finally {
      setFriendBusy(false);
    }
  };

  if (!open || !target) return null;

  const bestRoleId = dossier?.bestRole?.role ?? null;
  const bestRoleImg =
    (bestRoleId && ROLE_PORTRAIT_MAP[bestRoleId]) ||
    '/src/assets/images/noir_mafia_hero_1798052182317.jpg';

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="O‘yinchi ishi"
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/80 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="animate-modal-enter relative w-full max-w-[460px] pt-6"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Protruding Top-Left Folder Tab */}
        <div className="absolute top-0 left-5 z-20 px-4 py-1 rounded-t-lg bg-[#E4D3AF] border border-b-0 border-[#846234]/50 shadow-sm">
          <span className="font-mono-num text-[12px] tracking-wide text-[#3B2E1E]">
            o‘yinchi ishi
          </span>
        </div>

        {/* Overlapping Top-Right Circular Brass Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Yopish"
          className="brass-circle-btn absolute top-2 right-1 sm:-right-1 z-30 w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C58D]"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>

        {/* Walnut Folder Container */}
        <div className="dossier-folder-shell rounded-2xl p-3 sm:p-4 max-h-[84dvh] overflow-y-auto noir-scrollbar space-y-2.5">
          {loading ? (
            <div className="space-y-2.5">
              <SkeletonBlock className="h-56 rounded-lg" />
              <SkeletonBlock className="h-36 rounded-lg" />
              <SkeletonBlock className="h-24 rounded-lg" />
            </div>
          ) : error || !dossier ? (
            <div className="dossier-sheet rounded-lg p-6 text-center space-y-2">
              <p className="text-xs text-[#8C2424] font-semibold">
                {error || 'Ma’lumot topilmadi.'}
              </p>
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-1.5 rounded-lg brass-plaque text-xs font-bold"
              >
                Yopish
              </button>
            </div>
          ) : (
            <>
              {/* SHEET 1: Polaroid + Identity + Rank Progress + Weekly Stamp */}
              <article style={{ animationDelay: '30ms' }} className="dossier-sheet animate-card-rise rounded-lg p-3.5 sm:p-4 space-y-3">
                <div className="flex items-start gap-3.5">
                  {/* Tilted Polaroid with Silver Paperclip */}
                  <div className="relative pt-2 shrink-0">
                    <div className="absolute -top-1.5 left-1.5 z-20 -rotate-12">
                      <SilverPaperclip />
                    </div>
                    <div className="-rotate-3 bg-[#FAF5E9] p-1.5 pb-2.5 rounded-[3px] border border-[#B9A47B] shadow-md w-[88px] sm:w-[98px]">
                      <div className="w-full aspect-square bg-[#121A16] overflow-hidden rounded-[1px]">
                        <DossierPortrait
                          avatarId={dossier.avatarId}
                          avatarUrl={dossier.avatarUrl}
                          displayName={dossier.displayName}
                        />
                      </div>
                    </div>
                  </div>

                  {/* Right Identity & Rank Block */}
                  <div className="flex-1 min-w-0 space-y-1.5 pt-0.5">
                    <div>
                      <span className="block font-mono-num text-[10px] tracking-wider text-[#4B371B]">
                        ism
                      </span>
                      <div className="flex items-center gap-2 flex-wrap">
                        <h3 className="font-display text-xl sm:text-2xl font-bold text-[#1C1712] leading-tight truncate">
                          {dossier.displayName}
                        </h3>
                        {dossier.isVip && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#3A2810] border border-[#E2C58D] text-[10px] font-bold text-[#FCE7A2] shadow-sm">
                            VIP
                          </span>
                        )}
                        {target.verifiedClean && (
                          <span className="inline-flex items-center px-2 py-0.5 rounded-full bg-[#1D6B4C] border border-[#2EA878] text-[10px] font-bold text-[#E9FBF2] shadow-sm">
                            Toza
                          </span>
                        )}
                      </div>
                      {(typeof dossier.level === 'number' || typeof dossier.winStreak === 'number') && (
                        <div className="flex flex-wrap items-center gap-2 pt-0.5 font-mono-num text-[10px] text-[#5C4524]">
                          {typeof dossier.level === 'number' && (
                            <span className="font-bold text-[#1E3A8A]">
                              LVL {dossier.level} ({dossier.exp ?? 0} EXP)
                            </span>
                          )}
                          {typeof dossier.winStreak === 'number' && dossier.winStreak > 0 && (
                            <span className="font-semibold text-[#8C2424]">
                              · 🔥 {dossier.winStreak} ketma-ket
                            </span>
                          )}
                        </div>
                      )}
                    </div>

                    <div>
                      <span className="block font-mono-num text-[10px] tracking-wider text-[#4B371B]">
                        unvon
                      </span>
                      <div className="flex items-center gap-1.5 mt-0.5">
                        <FedoraIcon />
                        <span className="font-display text-base sm:text-lg font-bold text-[#1C1712] leading-tight truncate">
                          {dossier.currentRankTitle}
                        </span>
                      </div>
                    </div>

                    <button
                      type="button"
                      aria-expanded={showRanks}
                      onClick={() => setShowRanks((v) => !v)}
                      className="inline-flex items-center gap-0.5 text-xs italic font-medium text-[#8C2424] underline decoration-[#8C2424]/70 underline-offset-4 hover:text-[#641212]"
                    >
                      <span>barcha unvonlar</span>
                      {showRanks ? (
                        <ChevronDown className="w-3.5 h-3.5" />
                      ) : (
                        <ChevronRight className="w-3.5 h-3.5" />
                      )}
                    </button>
                  </div>
                </div>

                {/* Expandable Full Rank Ladder */}
                {showRanks && (
                  <div className="animate-accordion-in rounded-md border border-[#8C6A32]/40 bg-[#F7EEDB] p-2.5 space-y-1">
                    {RANK_LADDER.map((tier) => {
                      const isCurrent = tier.title === dossier.currentRankTitle;
                      return (
                        <div
                          key={tier.id}
                          className={`flex items-center justify-between text-[11px] px-2 py-1 rounded ${
                            isCurrent
                              ? 'bg-[#8C2424]/12 text-[#8C2424] font-bold'
                              : 'text-[#3B2E1E]'
                          }`}
                        >
                          <span>{tier.title}</span>
                          <span className="font-mono-num">{formatSpacedNumber(tier.minRating)}+</span>
                        </div>
                      );
                    })}
                  </div>
                )}

                {/* Rating Progress Bar */}
                <div className="space-y-1 pt-0.5">
                  <div className="flex items-baseline gap-1.5">
                    <span className="font-display text-xl sm:text-2xl font-bold text-[#1C1712] leading-none">
                      {formatSpacedNumber(dossier.rating)}
                    </span>
                    <span className="font-mono-num text-xs text-[#4B371B]">
                      / {formatSpacedNumber(dossier.nextThreshold)} ochko
                    </span>
                  </div>

                  <div
                    role="progressbar"
                    aria-valuenow={dossier.progressPercent}
                    aria-valuemin={0}
                    aria-valuemax={100}
                    className="dossier-progress-track w-full h-3 rounded-[3px] overflow-hidden"
                  >
                    <div
                      className="dossier-progress-fill h-full transition-all duration-300"
                      style={{ width: `${dossier.progressPercent}%` }}
                    />
                  </div>

                  <p className="text-[11px] text-[#3B2E1E]">
                    {dossier.nextRankTitle
                      ? `“${dossier.nextRankTitle}” unvonigacha yana ${formatSpacedNumber(
                          dossier.pointsRemaining
                        )} ochko`
                      : 'Eng yuqori klub unvoni zabt etilgan!'}
                  </p>
                </div>

                {/* Bottom Row: Weekly Points Summary + Blue Ink Stamp */}
                <div className="flex items-end justify-between gap-3 pt-1">
                  <p className="font-display italic text-[13px] sm:text-sm font-semibold text-[#8C2424] leading-snug">
                    shu haftada {formatSpacedNumber(dossier.weeklyPoints)} ochko,
                    <br />
                    klubdagi o‘rin {dossier.weeklyRank > 0 ? dossier.weeklyRank : '—'}
                  </p>

                  <div
                    style={{ '--stamp-rot': '-6deg' } as React.CSSProperties}
                    className="dossier-stamp animate-stamp-slam px-3 py-1 rounded-[3px] text-center shrink-0"
                  >
                    <span className="block font-mono-num text-[9px] tracking-tight leading-none">
                      hafta o‘rni
                    </span>
                    <span className="block font-display text-xl sm:text-2xl font-bold leading-tight">
                      {dossier.weeklyRank > 0 ? dossier.weeklyRank : '—'}
                    </span>
                  </div>
                </div>
              </article>

              {/* SHEET 2: Xizmat ro‘yxati */}
              <article style={{ animationDelay: '95ms' }} className="dossier-sheet animate-card-rise rounded-lg p-3.5 sm:p-4 space-y-3">
                <h4 className="font-display text-base sm:text-lg font-bold text-[#1C1712] underline decoration-[#5C4524]/45 underline-offset-4">
                  Xizmat ro‘yxati
                </h4>

                <div className="grid grid-cols-3 gap-2 text-center sm:text-left">
                  <div>
                    <span className="block font-display text-2xl sm:text-3xl font-bold text-[#1C1712] leading-none">
                      {formatSpacedNumber(dossier.gamesPlayed)}
                    </span>
                    <span className="text-[11px] text-[#4B371B]">o‘yinlar</span>
                  </div>
                  <div>
                    <span className="block font-display text-2xl sm:text-3xl font-bold text-[#1C1712] leading-none">
                      {formatSpacedNumber(dossier.wins)}
                    </span>
                    <span className="text-[11px] text-[#4B371B]">g‘alabalar</span>
                  </div>
                  <div>
                    <span className="block font-display text-2xl sm:text-3xl font-bold text-[#1C1712] leading-none">
                      {formatSpacedNumber(dossier.survivedCount)}
                    </span>
                    <span className="text-[11px] text-[#4B371B]">oxirigacha tirik</span>
                  </div>
                </div>

                <div className="space-y-1.5 pt-1 text-xs">
                  {[
                    {
                      label: 'Shahar uchun',
                      games: dossier.factionStats.town.games,
                      wins: dossier.factionStats.town.wins,
                    },
                    {
                      label: 'Mafiya uchun',
                      games: dossier.factionStats.mafia.games,
                      wins: dossier.factionStats.mafia.wins,
                    },
                    {
                      label: 'Manyak sifatida',
                      games: dossier.factionStats.manyak.games,
                      wins: dossier.factionStats.manyak.wins,
                    },
                  ].map((row) => (
                    <div key={row.label} className="flex items-baseline gap-2">
                      <span className="font-medium text-[#1C1712] shrink-0">{row.label}</span>
                      <span
                        className="flex-1 border-b border-dotted border-[#8C6A32]/65"
                        aria-hidden="true"
                      />
                      <span className="font-mono-num text-[11px] text-[#3B2E1E] shrink-0">
                        {row.games} partiya, {row.wins} g‘alaba
                      </span>
                    </div>
                  ))}
                </div>
              </article>

              {/* SHEET 3: Eng kuchli rol (Historical Only — NEVER live role) */}
              <article style={{ animationDelay: '160ms' }} className="dossier-sheet animate-card-rise rounded-lg p-3.5 sm:p-4 space-y-2.5">
                <h4 className="font-display text-base sm:text-lg font-bold text-[#1C1712] underline decoration-[#5C4524]/45 underline-offset-4">
                  Eng kuchli rol
                </h4>

                <div className="flex items-center gap-3">
                  <div className="w-12 h-12 sm:w-14 sm:h-14 rounded-md overflow-hidden border border-[#8C6A32]/50 bg-[#121A16] shrink-0 shadow-xs">
                    <img
                      src={bestRoleImg}
                      alt={bestRoleId ? getRoleName(bestRoleId) : 'Rol'}
                      className="w-full h-full object-cover"
                    />
                  </div>
                  <div className="min-w-0">
                    <p className="font-display text-lg sm:text-xl font-bold text-[#1C1712] leading-tight truncate">
                      {bestRoleId ? getRoleName(bestRoleId) : 'Hali aniqlanmagan'}
                    </p>
                    <p className="text-[11px] text-[#5C4524] leading-snug">
                      barcha partiyalar bo‘yicha, bunisida emas
                    </p>
                  </div>
                </div>
              </article>

              {/* Friendship Action Bar */}
              {!dossier.isBot && dossier.friendshipStatus && dossier.friendshipStatus !== 'self' && (
                <div className="dossier-sheet rounded-lg p-3 space-y-2.5">
                  {dossier.friendshipStatus === 'friends' ? (
                    <div className="flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-[#1D6B4C]/15 border border-[#1D6B4C]/45 text-[#14533A] text-xs sm:text-sm font-bold">
                      <UserCheck className="w-4 h-4" />
                      <span>✅ Do‘stingiz</span>
                    </div>
                  ) : dossier.friendshipStatus === 'pending_outgoing' ? (
                    <div className="flex items-center justify-center gap-2 py-2 px-3 rounded-md bg-[#8C6A32]/15 border border-[#8C6A32]/40 text-[#5C4524] text-xs sm:text-sm font-semibold">
                      <Clock className="w-4 h-4" />
                      <span>⏳ Javob kutilmoqda</span>
                    </div>
                  ) : dossier.friendshipStatus === 'pending_incoming' ? (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[#1C1712] text-center">
                        Bu o‘yinchi sizga do‘stlik taklifi yuborgan:
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => void handleRespondFriendInvite('accept')}
                          className="flex-1 min-h-[40px] rounded-md bg-[#1D6B4C] text-[#FAF5E9] hover:bg-[#17573D] text-xs font-bold transition-colors disabled:opacity-55"
                        >
                          ✅ Qabul qilish
                        </button>
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => void handleRespondFriendInvite('reject')}
                          className="flex-1 min-h-[40px] rounded-md border border-[#8C2424]/45 text-[#8C2424] hover:bg-[#8C2424]/10 text-xs font-bold transition-colors disabled:opacity-55"
                        >
                          ❌ Rad etish
                        </button>
                      </div>
                    </div>
                  ) : confirmInvite ? (
                    <div className="space-y-2">
                      <p className="text-xs font-semibold text-[#1C1712] text-center">
                        @{dossier.username} ga do‘stlik taklifi yuborasizmi?
                      </p>
                      <div className="flex items-center gap-2">
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => void handleSendFriendInvite()}
                          className="flex-1 min-h-[40px] rounded-md bg-[#1D6B4C] text-[#FAF5E9] hover:bg-[#17573D] text-xs font-bold transition-colors disabled:opacity-55"
                        >
                          {friendBusy ? 'Yuborilmoqda...' : 'Yuborish'}
                        </button>
                        <button
                          type="button"
                          disabled={friendBusy}
                          onClick={() => setConfirmInvite(false)}
                          className="px-4 min-h-[40px] rounded-md border border-[#8C6A32]/45 text-[#3B2E1E] hover:bg-[#8C6A32]/10 text-xs font-semibold transition-colors"
                        >
                          Bekor qilish
                        </button>
                      </div>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmInvite(true)}
                      className="w-full min-h-[42px] rounded-md brass-plaque text-[var(--plaque-ink)] font-bold text-xs sm:text-sm inline-flex items-center justify-center gap-2 hover:brightness-105 active:scale-[0.99] transition-all"
                    >
                      <UserPlus className="w-4 h-4" />
                      <span>🤝 Do‘stlik taklifi</span>
                    </button>
                  )}
                </div>
              )}

              {/* Bottom Walnut Footer: Riveted Brass Plaque */}
              <div className="pt-1 flex items-center justify-center gap-3">
                <div className="brass-plaque inline-flex items-center gap-2.5 px-5 py-1.5 rounded-md">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#4D3717]/80" aria-hidden="true" />
                  <span className="font-display text-sm sm:text-base font-bold text-[var(--plaque-ink)]">
                    {dossier.isBot ? 'Mashq o‘yinchisi' : 'Oddiy profil'}
                  </span>
                  <span className="w-1.5 h-1.5 rounded-full bg-[#4D3717]/80" aria-hidden="true" />
                </div>

                {onReportPlayer && !dossier.isBot && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onReportPlayer(dossier.userId);
                    }}
                    aria-label="Shikoyat yuborish"
                    title="Shikoyat yuborish"
                    className="p-2 rounded-lg border border-[#C7A66A]/35 bg-[#1A0E08]/80 text-[#FCA5A5] hover:border-[#FCA5A5]/60"
                  >
                    <Flag className="w-3.5 h-3.5" />
                  </button>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
