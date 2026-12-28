import { useCallback, useEffect, useRef, useState } from 'react';
import {
  Check,
  Copy,
  Crown,
  Eye,
  Link2,
  RefreshCw,
  Search,
  Send,
  ShieldAlert,
  Swords,
  Trophy,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import type {
  BattleCandidateUser,
  BattleLeaderboardPeriod,
  BattleLeaderboardResponse,
  BattleSettings,
  BattleSnapshot,
  BattleSummary,
  UserProfile,
} from '../game/types';
import { buildTelegramShareUrl, tryOpenTelegramLink } from '../utils/telegram';
import { Avatar } from './Avatar';
import { SkeletonBlock, useToast } from './UiPrimitives';

export function BattleLobbyView({
  user,
  onOpenArena,
  onLiveBattlesUpdated,
  refreshSignal = 0,
}: {
  user: UserProfile;
  onOpenArena: (snapshot: BattleSnapshot) => void;
  onLiveBattlesUpdated?: (live: BattleSummary[], enabled: boolean) => void;
  refreshSignal?: number;
}) {
  const { pushToast } = useToast();
  const [subTab, setSubTab] = useState<'arena' | 'leaderboard'>('arena');
  const [loading, setLoading] = useState(true);
  const [settings, setSettings] = useState<BattleSettings | null>(null);
  const [liveBattles, setLiveBattles] = useState<BattleSummary[]>([]);
  const [pendingInvites, setPendingInvites] = useState<BattleSummary[]>([]);
  const [recentFinished, setRecentFinished] = useState<BattleSummary[]>([]);
  const [activeBattle, setActiveBattle] = useState<BattleSummary | null>(null);
  const [inQueue, setInQueue] = useState(false);
  const [queueCount, setQueueCount] = useState(0);

  const [candidates, setCandidates] = useState<BattleCandidateUser[]>([]);
  const [searchQuery, setSearchQuery] = useState('');
  const [loadingCandidates, setLoadingCandidates] = useState(false);

  const [createdInviteLink, setCreatedInviteLink] = useState<string | null>(null);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const [period, setPeriod] = useState<BattleLeaderboardPeriod>('weekly');
  const [leaderboard, setLeaderboard] = useState<BattleLeaderboardResponse | null>(null);
  const [loadingBoard, setLoadingBoard] = useState(false);

  const lobbyInFlightRef = useRef<Promise<void> | null>(null);
  const lastLobbyFetchAtRef = useRef(0);

  const loadLobby = useCallback(
    async (force = true) => {
      if (lobbyInFlightRef.current) {
        return lobbyInFlightRef.current;
      }
      if (!force && typeof document !== 'undefined' && document.visibilityState === 'hidden') {
        return;
      }
      const now = Date.now();
      if (!force && now - lastLobbyFetchAtRef.current < 1500) {
        return;
      }
      lastLobbyFetchAtRef.current = now;
      const p = (async () => {
        try {
          const res = await api.getBattleLobby();
          setSettings(res.settings);
          setLiveBattles(res.live);
          setPendingInvites(res.myPendingInvites);
          setRecentFinished(res.recentFinished);
          setActiveBattle(res.activeBattle);
          setInQueue(res.inQueue);
          setQueueCount(res.queueCount);
          onLiveBattlesUpdated?.(res.live, res.settings.enabled);
        } catch (err) {
          pushToast(err instanceof Error ? err.message : 'Battle ro‘yxati yuklanmadi.', 'error');
        } finally {
          setLoading(false);
          lobbyInFlightRef.current = null;
        }
      })();
      lobbyInFlightRef.current = p;
      return p;
    },
    [onLiveBattlesUpdated, pushToast]
  );

  const loadCandidates = useCallback(async (q: string) => {
    setLoadingCandidates(true);
    try {
      const res = await api.getBattleCandidates(q);
      setCandidates(res.candidates);
    } catch {
      // Ignore transient search error
    } finally {
      setLoadingCandidates(false);
    }
  }, []);

  const loadLeaderboard = useCallback(
    async (p: BattleLeaderboardPeriod) => {
      setLoadingBoard(true);
      try {
        const res = await api.getBattleLeaderboard(p);
        setLeaderboard(res);
      } catch (err) {
        pushToast(err instanceof Error ? err.message : 'Reyting yuklanmadi.', 'error');
      } finally {
        setLoadingBoard(false);
      }
    },
    [pushToast]
  );

  useEffect(() => {
    void loadLobby(refreshSignal === 0);
  }, [loadLobby, refreshSignal]);

  useEffect(() => {
    const id = window.setTimeout(() => {
      void loadCandidates(searchQuery.trim());
    }, 220);
    return () => window.clearTimeout(id);
  }, [searchQuery, loadCandidates]);

  useEffect(() => {
    if (subTab === 'leaderboard') {
      void loadLeaderboard(period);
    }
  }, [subTab, period, loadLeaderboard]);

  const handleToggleQueue = async () => {
    setBusyKey('queue');
    try {
      if (inQueue) {
        await api.leaveBattleQueue();
        setInQueue(false);
        pushToast('Navbatdan chiqdingiz.', 'info');
      } else {
        const res = await api.joinBattleQueue();
        if (res.matched && res.battle) {
          const snapRes = await api.getBattleSnapshot(res.battle.id);
          onOpenArena(snapRes.battle);
          return;
        }
        setInQueue(true);
        setQueueCount(res.queueCount ?? 1);
        pushToast('Tasodifiy raqib qidirilmoqda...', 'info');
      }
      await loadLobby();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Navbatga kirib bo‘lmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleCreateOpenInvite = async () => {
    setBusyKey('open-invite');
    try {
      const res = await api.createBattleInvite({});
      setCreatedInviteLink(res.inviteLink);
      const snapRes = await api.getBattleSnapshot(res.battle.id);
      onOpenArena(snapRes.battle);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Taklif yaratilmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleChallengeUser = async (targetUserId: string) => {
    setBusyKey(`challenge-${targetUserId}`);
    try {
      const res = await api.createBattleInvite({ targetUserId });
      const snapRes = await api.getBattleSnapshot(res.battle.id);
      onOpenArena(snapRes.battle);
      pushToast('Battle taklifi yuborildi!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Chaqiruv yuborilmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleAcceptInvite = async (battleId: string) => {
    setBusyKey(`accept-${battleId}`);
    try {
      const res = await api.acceptBattleInvite(battleId);
      onOpenArena(res.battle);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Taklif qabul qilinmadi.', 'error');
      await loadLobby();
    } finally {
      setBusyKey(null);
    }
  };

  const handleRejectInvite = async (battleId: string) => {
    setBusyKey(`reject-${battleId}`);
    try {
      await api.rejectBattleInvite(battleId);
      pushToast('Taklif rad etildi.', 'info');
      await loadLobby();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Rad etishda xato.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleWatchBattle = async (battleId: string) => {
    setBusyKey(`watch-${battleId}`);
    try {
      const res = await api.joinBattleAsViewer(battleId);
      onOpenArena(res.battle);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tomosha qilib bo‘lmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  const handleResumeActiveBattle = async () => {
    if (!activeBattle) return;
    setBusyKey('resume');
    try {
      const res = await api.getBattleSnapshot(activeBattle.id);
      onOpenArena(res.battle);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Arenaga kirib bo‘lmadi.', 'error');
    } finally {
      setBusyKey(null);
    }
  };

  if (loading) {
    return (
      <main className="max-w-6xl mx-auto px-4 sm:px-8 py-8 space-y-4">
        <SkeletonBlock className="h-44" />
        <SkeletonBlock className="h-64" />
      </main>
    );
  }

  if (settings && !settings.enabled) {
    return (
      <main className="max-w-3xl mx-auto px-4 sm:px-8 py-12">
        <div className="noir-leather-panel rounded-sm p-8 text-center space-y-3 text-[#E5DAC3]">
          <ShieldAlert className="w-10 h-10 text-[#D8A858] mx-auto" />
          <h1 className="font-display text-3xl font-bold text-[#E5C17A]">
            Jang ko‘chasi vaqtincha yopiq
          </h1>
          <p className="text-sm text-[#A89B86]">
            Administrator tomonidan 1v1 duel tizimi vaqtincha to‘xtatilgan. Tez orada qayta ochiladi.
          </p>
        </div>
      </main>
    );
  }

  return (
    <main className="animate-page-enter max-w-6xl mx-auto px-3 sm:px-8 py-4 sm:py-8 space-y-6 sm:space-y-8 pb-12 text-[#E5DAC3]">
      {/* Asymmetric 1930s Snowy Street Hero Banner */}
      <section className="relative overflow-hidden rounded-sm border border-[#C49E5C]/30 noir-battle-street shadow-2xl">
        <div
          aria-hidden="true"
          className="absolute inset-0 bg-gradient-to-r from-[#070B12]/92 via-[#09101B]/68 to-[#070B12]/48"
        />
        <div className="relative p-5 sm:p-9 grid grid-cols-1 lg:grid-cols-[1.35fr_0.65fr] gap-6 items-end">
          <div className="space-y-3">
            <p className="text-xs text-[#D8A858] font-medium tracking-wide">
              Qora Shahar · 1v1 duel · {Math.round((settings?.durationSec ?? 180) / 60)} daqiqalik raund
            </p>
            <h1 className="font-display text-4xl sm:text-5xl font-bold text-[#F4ECE0] leading-[1.06]">
              Tungi ko‘cha jangi
            </h1>
            <p className="text-sm text-[#B8AA96] max-w-xl leading-relaxed">
              Ikki o‘yinchi qorli ko‘chada yuzma-yuz. Tomoshabinlar ko‘magi zarba kuchini belgilaydi — g‘olib nomi jang bayonnomasiga muhrlanadi.
            </p>

            {/* Primary Actions */}
            <div className="flex flex-wrap items-center gap-2.5 pt-2">
              {activeBattle ? (
                <button
                  type="button"
                  disabled={busyKey === 'resume'}
                  onClick={handleResumeActiveBattle}
                  className="min-h-[46px] px-5 noir-crimson-cta rounded-sm font-bold text-sm inline-flex items-center gap-2"
                >
                  <Swords className="w-4 h-4 shrink-0" />
                  Faol jangga qaytish
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    disabled={busyKey === 'queue'}
                    onClick={handleToggleQueue}
                    className={`min-h-[46px] px-5 rounded-sm font-bold text-sm inline-flex items-center gap-2 ${
                      inQueue
                        ? 'border border-[#B52A2E] bg-[#361012] text-[#F4CFCB]'
                        : 'noir-crimson-cta'
                    }`}
                  >
                    <Swords className={`w-4 h-4 shrink-0 ${inQueue ? 'animate-spin' : ''}`} />
                    {inQueue ? `To‘xtatish (${queueCount})` : 'Raqib qidirish'}
                  </button>

                  <button
                    type="button"
                    disabled={busyKey === 'open-invite'}
                    onClick={handleCreateOpenInvite}
                    className="min-h-[46px] px-5 noir-brass-cta rounded-sm font-bold text-sm inline-flex items-center gap-2"
                  >
                    <Link2 className="w-4 h-4 shrink-0" />
                    Taklif havolasi
                  </button>
                </>
              )}
            </div>
          </div>

          {/* Right Column: Quiet Typographic Tally + Underline Sub-Tabs */}
          <div className="flex flex-col justify-between gap-5 lg:items-end">
            <div className="flex items-center gap-4 border-b border-[#C49E5C]/25 w-full lg:w-auto lg:justify-end">
              <button
                type="button"
                onClick={() => setSubTab('arena')}
                className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                  subTab === 'arena'
                    ? 'border-[#D8A858] text-[#F4ECE0]'
                    : 'border-transparent text-[#A89B86] hover:text-[#E5DAC3]'
                }`}
              >
                Bellashuvlar
              </button>
              <button
                type="button"
                onClick={() => setSubTab('leaderboard')}
                className={`pb-2.5 text-sm font-semibold border-b-2 inline-flex items-center gap-1.5 transition-colors ${
                  subTab === 'leaderboard'
                    ? 'border-[#D8A858] text-[#F4ECE0]'
                    : 'border-transparent text-[#A89B86] hover:text-[#E5DAC3]'
                }`}
              >
                <Trophy className="w-3.5 h-3.5" />
                Reyting
              </button>
              <button
                type="button"
                onClick={() => void loadLobby()}
                aria-label="Yangilash"
                className="pb-2.5 text-[#A89B86] hover:text-[#E5C17A] transition-colors ml-auto lg:ml-1"
              >
                <RefreshCw className="w-4 h-4" />
              </button>
            </div>

            <div className="flex items-center gap-6 text-xs">
              <div>
                <span className="text-[#A89B86] block">Balansingiz</span>
                <span className="font-mono-num text-xl font-bold text-[#E5C17A] inline-flex items-center gap-1">
                  {user.hearts} <span aria-hidden="true">🚬</span>
                </span>
              </div>
              <div className="border-l border-[#C49E5C]/25 pl-6">
                <span className="text-[#A89B86] block">Hozir jonli</span>
                <span className="font-mono-num text-xl font-bold text-[#F4ECE0]">
                  {liveBattles.length} ta
                </span>
              </div>
            </div>
          </div>
        </div>

        {createdInviteLink && (
          <div className="relative border-t border-[#C49E5C]/25 bg-[#080B10]/90 px-5 py-3 flex flex-wrap items-center justify-between gap-2 text-xs">
            <span className="truncate font-mono-num text-[#C8DDF0]">{createdInviteLink}</span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  navigator.clipboard?.writeText(createdInviteLink).catch(() => {});
                  pushToast('Nusxalandi!', 'success');
                }}
                className="px-3 py-1.5 border border-[#C49E5C]/30 hover:border-[#D8A858] inline-flex items-center gap-1 text-[#E5DAC3]"
              >
                <Copy className="w-3.5 h-3.5" />
                Nusxa
              </button>
              {(() => {
                const shareUrl = buildTelegramShareUrl(
                  createdInviteLink,
                  'Qora Shahar tungi jangida bellashamiz!'
                );
                return (
                  <a
                    href={shareUrl}
                    target="_blank"
                    rel="noopener noreferrer"
                    onClick={(e) => {
                      if (tryOpenTelegramLink(shareUrl)) e.preventDefault();
                    }}
                    className="px-3 py-1.5 noir-brass-cta rounded-sm font-semibold inline-flex items-center gap-1"
                  >
                    <Send className="w-3.5 h-3.5" />
                    Ulashish
                  </a>
                );
              })()}
            </div>
          </div>
        )}
      </section>

      {subTab === 'arena' ? (
        <div className="space-y-7">
          {/* Pending Direct Invites */}
          {pendingInvites.length > 0 && (
            <section className="noir-leather-panel rounded-sm p-4 sm:p-5 space-y-3">
              <h2 className="font-display text-2xl font-bold text-[#E5C17A]">
                Kelgan takliflar ({pendingInvites.length})
              </h2>
              <div className="divide-y divide-[#C49E5C]/18">
                {pendingInvites.map((inv) => (
                  <div
                    key={inv.id}
                    className="py-3 flex items-center justify-between gap-3"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Avatar
                        avatarId={inv.player1.avatarId}
                        avatarUrl={inv.player1.avatarUrl}
                        username={inv.player1.displayName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="font-display text-lg font-bold text-[#F2E9D8] truncate leading-tight">
                          {inv.player1.displayName}
                        </p>
                        <p className="text-[11px] text-[#A89B86]">
                          @{inv.player1.username} · {inv.durationSec} soniya
                        </p>
                      </div>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleAcceptInvite(inv.id)}
                        className="min-h-[40px] px-3.5 noir-crimson-cta rounded-sm text-xs font-bold inline-flex items-center gap-1"
                      >
                        <Check className="w-3.5 h-3.5" />
                        Qabul
                      </button>
                      <button
                        type="button"
                        disabled={busyKey !== null}
                        onClick={() => handleRejectInvite(inv.id)}
                        aria-label="Rad etish"
                        className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#9E2226]/55 text-[#F2CFD0] hover:bg-[#2A1012]"
                      >
                        <X className="w-4 h-4" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          {/* Live Battles */}
          <section className="noir-leather-panel rounded-sm p-4 sm:p-6 space-y-4">
            <div className="flex items-baseline justify-between gap-2 border-b border-[#C49E5C]/22 pb-2.5">
              <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4ECE0]">
                Jonli bellashuvlar
              </h2>
              <span className="text-xs text-[#A89B86] font-mono-num">
                {liveBattles.length} ta · barchaga ochiq
              </span>
            </div>

            {liveBattles.length === 0 ? (
              <p className="text-sm text-[#A89B86] py-3">
                Hozircha ko‘chada jonli duel ketmayapti. Yuqoridan yangi jang boshlang.
              </p>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {liveBattles.map((b) => {
                  const s1 = Math.max(0, b.player1.score || 0);
                  const s2 = Math.max(0, b.player2?.score || 0);
                  const total = s1 + s2;
                  const p1Pct = total === 0 ? 50 : Math.round((s1 / total) * 100);
                  return (
                    <div
                      key={b.id}
                      className="border border-[#C49E5C]/25 bg-[#0C1017]/90 p-4 space-y-3.5"
                    >
                      <div className="flex items-center justify-between text-[11px] text-[#A89B86]">
                        <span className="font-semibold text-[#E06A6D]">
                          {b.status === 'ACTIVE'
                            ? 'Jonli'
                            : b.status === 'COUNTDOWN'
                              ? 'Sanoq'
                              : 'Tayyor'}
                        </span>
                        <span className="font-mono-num inline-flex items-center gap-1">
                          <Eye className="w-3.5 h-3.5 text-[#89A8C4]" />
                          {b.viewerCount} kuzatuvchi
                        </span>
                      </div>

                      {/* Side-by-side 1-row combatants */}
                      <div className="grid grid-cols-[1fr_auto_1fr] items-center gap-2 sm:gap-3">
                        <div className="flex items-center gap-2 min-w-0">
                          <Avatar
                            avatarId={b.player1.avatarId}
                            avatarUrl={b.player1.avatarUrl}
                            username={b.player1.displayName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="font-display text-base font-bold text-[#C8DDF0] truncate leading-tight">
                              {b.player1.displayName}
                            </p>
                            <p className="font-mono-num text-lg font-bold text-[#F2E9D8] leading-tight">
                              {b.player1.score.toLocaleString('uz-UZ')}
                            </p>
                          </div>
                        </div>

                        <div className="w-7 h-7 noir-iron-plate rotate-45 flex items-center justify-center shrink-0">
                          <span className="-rotate-45 font-display text-[9px] font-bold text-[#E5C17A]">
                            VS
                          </span>
                        </div>

                        <div className="flex items-center justify-end gap-2 min-w-0 text-right">
                          <div className="min-w-0">
                            <p className="font-display text-base font-bold text-[#E6C596] truncate leading-tight">
                              {b.player2?.displayName || 'Raqib'}
                            </p>
                            <p className="font-mono-num text-lg font-bold text-[#F2E9D8] leading-tight">
                              {(b.player2?.score ?? 0).toLocaleString('uz-UZ')}
                            </p>
                          </div>
                          {b.player2 && (
                            <Avatar
                              avatarId={b.player2.avatarId}
                              avatarUrl={b.player2.avatarUrl}
                              username={b.player2.displayName}
                              size="sm"
                            />
                          )}
                        </div>
                      </div>

                      <div className="h-1.5 bg-[#06090E] overflow-hidden flex">
                        <div
                          className="h-full bg-[#5F86AA] transition-[width] duration-300"
                          style={{ width: `${p1Pct}%` }}
                        />
                        <div
                          className="h-full bg-[#A7282D] transition-[width] duration-300"
                          style={{ width: `${100 - p1Pct}%` }}
                        />
                      </div>

                      <button
                        type="button"
                        disabled={busyKey === `watch-${b.id}`}
                        onClick={() => handleWatchBattle(b.id)}
                        className="w-full min-h-[42px] border border-[#C49E5C]/35 bg-[#161B23] hover:border-[#D8A858] text-xs font-semibold text-[#F0E6D2] inline-flex items-center justify-center gap-1.5 transition-colors"
                      >
                        <Eye className="w-4 h-4 text-[#D8A858]" />
                        Kuzatish va ko‘mak yuborish
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Search & Challenge Roster */}
          <section className="noir-leather-panel rounded-sm p-4 sm:p-6 space-y-4">
            <div className="flex flex-col sm:flex-row sm:items-end justify-between gap-3 border-b border-[#C49E5C]/22 pb-3">
              <div>
                <h2 className="font-display text-2xl sm:text-3xl font-bold text-[#F4ECE0]">
                  Duelga chaqirish
                </h2>
                <p className="text-xs text-[#A89B86] mt-0.5">
                  Ism yoki username orqali raqib toping
                </p>
              </div>
              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-[#A89B86] absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Ism yoki @username"
                  className="w-full pl-9 pr-3 py-2 bg-[#0B0F15] border border-[#C49E5C]/35 text-xs text-[#F0E6D2] placeholder-[#A69B8C] focus:outline-none focus:border-[#D8A858]"
                />
              </div>
            </div>

            {loadingCandidates ? (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                <SkeletonBlock className="h-16" />
                <SkeletonBlock className="h-16" />
              </div>
            ) : candidates.length === 0 ? (
              <p className="text-xs text-[#A89B86] py-3">Mos o‘yinchi topilmadi.</p>
            ) : (
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
                {candidates.map((cand) => (
                  <div
                    key={cand.id}
                    className="border border-[#C49E5C]/20 bg-[#0B0F15]/85 p-3 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <Avatar
                        avatarId={cand.avatarId}
                        avatarUrl={cand.avatarUrl}
                        username={cand.displayName}
                        size="sm"
                      />
                      <div className="min-w-0">
                        <p className="text-xs font-bold text-[#F0E6D2] truncate flex items-center gap-1.5">
                          <span
                            className={`w-1.5 h-1.5 rounded-full shrink-0 ${
                              cand.isOnline ? 'bg-[#73A387]' : 'bg-[#645B50]'
                            }`}
                          />
                          {cand.displayName}
                        </p>
                        <p className="text-[11px] text-[#A89B86] truncate">
                          @{cand.username} · {cand.rankTitle}
                        </p>
                      </div>
                    </div>
                    <button
                      type="button"
                      disabled={
                        cand.inActiveBattle ||
                        busyKey === `challenge-${cand.id}` ||
                        Boolean(activeBattle)
                      }
                      onClick={() => handleChallengeUser(cand.id)}
                      className="min-h-[38px] px-3 noir-brass-cta rounded-sm text-xs font-bold shrink-0 disabled:opacity-45"
                    >
                      {cand.inActiveBattle ? 'Band' : 'Chaqirish'}
                    </button>
                  </div>
                ))}
              </div>
            )}
          </section>

          {/* Recent Finished Ledger */}
          {recentFinished.length > 0 && (
            <section className="noir-leather-panel rounded-sm p-4 sm:p-6 space-y-3">
              <h2 className="font-display text-2xl font-bold text-[#E5C17A] border-b border-[#C49E5C]/20 pb-2">
                So‘nggi yakunlangan janglar
              </h2>
              <div className="divide-y divide-[#C49E5C]/15 text-xs">
                {recentFinished.map((fb) => (
                  <div key={fb.id} className="py-2.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="font-semibold text-[#F0E6D2] truncate">
                        {fb.player1.displayName}{' '}
                        <span className="font-mono-num text-[#C8DDF0]">({fb.player1.score})</span>
                        {' · '}
                        {fb.player2?.displayName || 'Raqib'}{' '}
                        <span className="font-mono-num text-[#E6C596]">({fb.player2?.score ?? 0})</span>
                      </p>
                      <p className="text-[11px] text-[#A89B86]">
                        {fb.finishedAt ? new Date(fb.finishedAt).toLocaleString('uz-UZ') : ''}
                      </p>
                    </div>
                    <span className="text-[#D8A858] font-semibold shrink-0 inline-flex items-center gap-1">
                      <Crown className="w-3.5 h-3.5" />
                      {fb.isDraw
                        ? 'Durang'
                        : fb.winnerId === fb.player1.userId
                          ? fb.player1.displayName
                          : fb.player2?.displayName || 'G‘olib'}
                    </span>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      ) : (
        /* Leaderboard Sub-Tab */
        <section className="space-y-5">
          <div className="flex flex-wrap items-center gap-4 border-b border-[#C49E5C]/22">
            {(
              [
                ['daily', 'Bugun'],
                ['weekly', 'Hafta'],
                ['monthly', 'Oy'],
                ['all', 'Barchasi'],
              ] as const
            ).map(([pKey, label]) => (
              <button
                key={pKey}
                type="button"
                onClick={() => setPeriod(pKey)}
                className={`pb-2.5 text-sm font-semibold border-b-2 transition-colors ${
                  period === pKey
                    ? 'border-[#D8A858] text-[#F4ECE0]'
                    : 'border-transparent text-[#A89B86] hover:text-[#E5DAC3]'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {loadingBoard || !leaderboard ? (
            <SkeletonBlock className="h-64" />
          ) : (
            <div className="grid grid-cols-1 lg:grid-cols-3 gap-5">
              <div className="lg:col-span-2 noir-leather-panel rounded-sm p-5 space-y-3">
                <h2 className="font-display text-2xl font-bold text-[#F4ECE0] border-b border-[#C49E5C]/20 pb-2">
                  Eng kuchli jangchilar
                </h2>
                {leaderboard.entries.length === 0 ? (
                  <p className="text-xs text-[#A89B86] py-4">Bu davr uchun natijalar hali yo‘q.</p>
                ) : (
                  <div className="divide-y divide-[#C49E5C]/15 text-xs">
                    {leaderboard.entries.map((e) => (
                      <div key={e.userId} className="py-2.5 flex items-center justify-between gap-3">
                        <div className="flex items-center gap-3 min-w-0">
                          <span className="font-mono-num font-bold w-6 text-center text-[#D8A858]">
                            {e.rank}
                          </span>
                          <Avatar
                            avatarId={e.avatarId}
                            avatarUrl={e.avatarUrl}
                            username={e.displayName}
                            size="sm"
                          />
                          <div className="min-w-0">
                            <p className="font-display text-base font-bold text-[#F0E6D2] truncate leading-tight">
                              {e.displayName}
                            </p>
                            <p className="text-[11px] text-[#A89B86]">
                              @{e.username} · {e.wins} g‘alaba / {e.battlesPlayed} jang
                            </p>
                          </div>
                        </div>
                        <span className="font-mono-num font-bold text-[#C8DDF0] shrink-0">
                          {e.totalScore.toLocaleString('uz-UZ')}
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="noir-leather-panel rounded-sm p-5 space-y-3">
                <h2 className="font-display text-2xl font-bold text-[#E5C17A] border-b border-[#C49E5C]/20 pb-2">
                  Saxiy homiylar
                </h2>
                {leaderboard.topSupporters.length === 0 ? (
                  <p className="text-xs text-[#A89B86] py-4">Hali homiylar yo‘q.</p>
                ) : (
                  <div className="divide-y divide-[#C49E5C]/15 text-xs">
                    {leaderboard.topSupporters.map((s) => (
                      <div key={s.userId} className="py-2.5 flex items-center justify-between gap-2">
                        <div className="min-w-0">
                          <p className="font-semibold text-[#F0E6D2] truncate">
                            {s.rank}. {s.displayName}
                          </p>
                          <p className="text-[11px] text-[#A89B86]">
                            @{s.username} · {s.giftsCount} ta ko‘mak
                          </p>
                        </div>
                        <span className="font-mono-num font-bold text-[#E5C17A] shrink-0 inline-flex items-center gap-1">
                          {s.totalHeartsSent} <span aria-hidden="true">🚬</span>
                        </span>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          )}
        </section>
      )}
    </main>
  );
}
