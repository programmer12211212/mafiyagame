import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ArrowLeft,
  Award,
  Check,
  Clock,
  Copy,
  Crown,
  Eye,
  Flame,
  Send,
  ShieldAlert,
  Sparkles,
  Swords,
  Volume2,
  VolumeX,
  WifiOff,
  X,
} from 'lucide-react';
import { api } from '../api/client';
import { formatGiftEffectShort, isBigAnimationGift } from '../battle/giftRules';
import { battleSoundFx } from '../battle/soundFx';
import type {
  BattleGiftCategory,
  BattleGiftEvent,
  BattlePlayerInfo,
  BattleSnapshot,
  GiftCatalogItem,
  UserProfile,
} from '../game/types';
import { buildTelegramShareUrl, triggerTelegramHaptic, tryOpenTelegramLink } from '../utils/telegram';
import { Avatar } from './Avatar';
import {
  BattleAnimationCanvas,
  type BattleAnimationCanvasHandle,
} from './BattleAnimationCanvas';
import { BattleGiftSheet } from './BattleGiftSheet';
import { BattleResultModal } from './BattleResultModal';
import { useToast } from './UiPrimitives';

function formatClock(sec: number): string {
  const safe = Math.max(0, Math.floor(sec));
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}`;
}

interface FloatingHit {
  id: string;
  side: 'left' | 'right';
  amount: number;
  heavy: boolean;
}

function renderTierFallbackIcon(tier: GiftCatalogItem['tier'], sizeClass: string) {
  if (tier === 'legendary') return <Crown className={sizeClass} />;
  if (tier === 'epic') return <Flame className={`${sizeClass} text-[#C94B4F]`} />;
  if (tier === 'rare') return <Award className={`${sizeClass} text-[#89A8C4]`} />;
  return <Sparkles className={sizeClass} />;
}

export function BattleArenaView({
  user,
  battle,
  gifts,
  wsConnected,
  incomingGifts,
  onBattleUpdated,
  onUserUpdated,
  onExitArena,
  onGoToShop,
}: {
  user: UserProfile;
  battle: BattleSnapshot;
  gifts: GiftCatalogItem[];
  wsConnected: boolean;
  incomingGifts: BattleGiftEvent[];
  onBattleUpdated: (snapshot: BattleSnapshot) => void;
  onUserUpdated: (user: UserProfile) => void;
  onExitArena: () => void;
  onGoToShop: () => void;
}) {
  const { pushToast } = useToast();
  const canvasRef = useRef<BattleAnimationCanvasHandle | null>(null);
  const seenGiftIdsRef = useRef<Set<string>>(new Set());
  const prevStatusRef = useRef(battle.status);
  const lastCountdownStepRef = useRef<string | null>(null);
  const prevScoresRef = useRef({ p1: battle.player1.score || 0, p2: battle.player2?.score || 0 });
  const shakeTimerRef = useRef<number | null>(null);
  const attackTimerRef = useRef<number | null>(null);
  const delayedBarTimerRef = useRef<number | null>(null);
  const finisherTimerRef = useRef<number | null>(null);
  const introPlayedRef = useRef<string | null>(null);

  const [clockOffsetMs, setClockOffsetMs] = useState(() => battle.serverNow - Date.now());
  const [nowMs, setNowMs] = useState(() => Date.now());
  const [reducedEffects, setReducedEffects] = useState(() => {
    try {
      const stored = localStorage.getItem('qora_battle_reduced') === '1';
      const sys =
        typeof window !== 'undefined' &&
        Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);
      return stored || sys;
    } catch {
      return false;
    }
  });
  const [muted, setMuted] = useState(() => {
    try {
      return localStorage.getItem('qora_battle_muted') === '1';
    } catch {
      return false;
    }
  });

  const [selectedTargetId, setSelectedTargetId] = useState<string>(battle.player1.userId);
  const [giftCategoryTab, setGiftCategoryTab] = useState<BattleGiftCategory>('oddiy');
  const [selectedGift, setSelectedGift] = useState<GiftCatalogItem | null>(null);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [sendingGift, setSendingGift] = useState(false);
  const [pendingAction, setPendingAction] = useState<string | null>(null);
  const [rematchLoading, setRematchLoading] = useState(false);

  // Choreography & tactile feedback states (purely visual — never alters battle math)
  const [introKey, setIntroKey] = useState(0);
  const [parallax, setParallax] = useState({ x: 0, y: 0 });
  const [screenShake, setScreenShake] = useState(false);
  const [attackState, setAttackState] = useState<{ attacker: 'left' | 'right'; seq: number } | null>(null);
  const [floatingHits, setFloatingHits] = useState<FloatingHit[]>([]);
  const [finisherActive, setFinisherActive] = useState(false);
  const [delayedP1Pct, setDelayedP1Pct] = useState(50);

  // Sync server clock offset whenever snapshot updates
  useEffect(() => {
    setClockOffsetMs(battle.serverNow - Date.now());
  }, [battle.serverNow, battle.seq]);

  // Seed seen gift ids and play entrance slam once per battle id
  useEffect(() => {
    const nextSet = new Set<string>();
    for (const g of battle.recentGifts) {
      nextSet.add(g.id);
    }
    seenGiftIdsRef.current = nextSet;
    prevScoresRef.current = { p1: battle.player1.score || 0, p2: battle.player2?.score || 0 };
    setSelectedTargetId(battle.player1.userId);
    setFinisherActive(false);
    canvasRef.current?.setTimeScale(1);

    if (introPlayedRef.current !== battle.id) {
      introPlayedRef.current = battle.id;
      setIntroKey((k) => k + 1);
      if (!reducedEffects) {
        const t = window.setTimeout(() => {
          battleSoundFx.play('intro-slam');
          canvasRef.current?.triggerImpact('center', 'light');
        }, 280);
        return () => window.clearTimeout(t);
      }
    }
  }, [battle.id]);

  // Keep target player valid
  useEffect(() => {
    if (
      selectedTargetId !== battle.player1.userId &&
      selectedTargetId !== battle.player2?.userId
    ) {
      setSelectedTargetId(battle.player1.userId);
    }
  }, [battle.player1.userId, battle.player2?.userId, selectedTargetId]);

  // Clean up timers on unmount
  useEffect(() => {
    return () => {
      if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
      if (attackTimerRef.current !== null) window.clearTimeout(attackTimerRef.current);
      if (delayedBarTimerRef.current !== null) window.clearTimeout(delayedBarTimerRef.current);
      if (finisherTimerRef.current !== null) window.clearTimeout(finisherTimerRef.current);
      canvasRef.current?.setTimeScale(1);
    };
  }, []);

  // Pointer parallax on non-reduced viewports
  useEffect(() => {
    if (reducedEffects) {
      setParallax({ x: 0, y: 0 });
      return;
    }
    let raf = 0;
    const onMove = (e: PointerEvent) => {
      if (e.pointerType !== 'mouse') return;
      if (raf) return;
      raf = window.requestAnimationFrame(() => {
        raf = 0;
        const nx = (e.clientX / Math.max(1, window.innerWidth) - 0.5) * 2;
        const ny = (e.clientY / Math.max(1, window.innerHeight) - 0.5) * 2;
        setParallax({ x: -nx * 10, y: -ny * 6 });
      });
    };
    window.addEventListener('pointermove', onMove, { passive: true });
    return () => {
      window.removeEventListener('pointermove', onMove);
      if (raf) window.cancelAnimationFrame(raf);
    };
  }, [reducedEffects]);

  // Ticker for countdown & battle timer using server offset
  useEffect(() => {
    if (
      battle.status !== 'ACTIVE' &&
      battle.status !== 'COUNTDOWN' &&
      battle.status !== 'WAITING'
    ) {
      return;
    }
    const id = window.setInterval(() => {
      setNowMs(Date.now());
    }, 200);
    return () => window.clearInterval(id);
  }, [battle.status]);

  // Authoritative score ratio
  const progress = useMemo(() => {
    const s1 = Math.max(0, battle.player1.score || 0);
    const s2 = Math.max(0, battle.player2?.score || 0);
    const total = s1 + s2;
    if (total === 0) {
      return { p1Pct: 50, p2Pct: 50, leader: 'draw' as const };
    }
    const p1Pct = Math.round((s1 / total) * 1000) / 10;
    const p2Pct = Math.round((100 - p1Pct) * 10) / 10;
    const leader = s1 > s2 ? ('player1' as const) : s2 > s1 ? ('player2' as const) : ('draw' as const);
    return { p1Pct, p2Pct, leader };
  }, [battle.player1.score, battle.player2?.score]);

  // Delayed trailing damage/ghost bar for physical impact feel
  useEffect(() => {
    if (reducedEffects) {
      setDelayedP1Pct(progress.p1Pct);
      return;
    }
    if (delayedBarTimerRef.current !== null) window.clearTimeout(delayedBarTimerRef.current);
    delayedBarTimerRef.current = window.setTimeout(() => {
      setDelayedP1Pct(progress.p1Pct);
    }, 480);
  }, [progress.p1Pct, reducedEffects]);

  // Trigger weighted attack/recoil/shake/floating-damage beat
  const spawnCombatBeat = useCallback(
    (side: 'left' | 'right', amount: number, heavy: boolean) => {
      if (reducedEffects) return;
      const hitId = `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
      setFloatingHits((prev) => [...prev.slice(-5), { id: hitId, side, amount, heavy }]);
      window.setTimeout(() => {
        setFloatingHits((prev) => prev.filter((h) => h.id !== hitId));
      }, 980);

      setAttackState((prev) => ({ attacker: side, seq: (prev?.seq ?? 0) + 1 }));
      if (attackTimerRef.current !== null) window.clearTimeout(attackTimerRef.current);
      attackTimerRef.current = window.setTimeout(() => setAttackState(null), 500);

      if (heavy || amount >= 50) {
        setScreenShake(true);
        if (shakeTimerRef.current !== null) window.clearTimeout(shakeTimerRef.current);
        shakeTimerRef.current = window.setTimeout(() => setScreenShake(false), 310);
      }
    },
    [reducedEffects]
  );

  // Dispatch newly arriving gift animations strictly once per gift ID
  const triggerGiftAnimation = useCallback(
    (ev: BattleGiftEvent) => {
      if (seenGiftIdsRef.current.has(ev.id)) return;
      seenGiftIdsRef.current.add(ev.id);
      if (seenGiftIdsRef.current.size > 400) {
        const oldest = seenGiftIdsRef.current.values().next().value;
        if (oldest) seenGiftIdsRef.current.delete(oldest);
      }
      const side = ev.receiverId === battle.player1.userId ? 'left' : 'right';
      const isHeavy = isBigAnimationGift({
        heartPrice: ev.heartCost,
        tier: ev.giftTier,
        category: ev.giftCategory,
        effectType: ev.effectType,
      });
      canvasRef.current?.enqueueGift(ev, side);

      if (ev.scoreDeltaP1 !== 0) {
        spawnCombatBeat('left', ev.scoreDeltaP1, isHeavy || Math.abs(ev.scoreDeltaP1) >= 50);
      } else if (ev.scoreDeltaP2 !== 0) {
        spawnCombatBeat('right', ev.scoreDeltaP2, isHeavy || Math.abs(ev.scoreDeltaP2) >= 50);
      } else {
        spawnCombatBeat(side, 0, isHeavy);
      }
      if (isHeavy) {
        triggerTelegramHaptic('heavy');
      } else {
        triggerTelegramHaptic('light');
      }
    },
    [battle.player1.userId, spawnCombatBeat]
  );

  useEffect(() => {
    for (const ev of incomingGifts) {
      triggerGiftAnimation(ev);
    }
  }, [incomingGifts, triggerGiftAnimation]);

  // Catch passive score deltas if a snapshot jumps without an incomingGifts batch
  useEffect(() => {
    const prev = prevScoresRef.current;
    const d1 = (battle.player1.score || 0) - prev.p1;
    const d2 = (battle.player2?.score || 0) - prev.p2;
    if (d1 !== 0 && incomingGifts.length === 0) {
      spawnCombatBeat('left', d1, Math.abs(d1) >= 100);
    }
    if (d2 !== 0 && incomingGifts.length === 0) {
      spawnCombatBeat('right', d2, Math.abs(d2) >= 100);
    }
    prevScoresRef.current = {
      p1: battle.player1.score || 0,
      p2: battle.player2?.score || 0,
    };
  }, [battle.player1.score, battle.player2?.score, incomingGifts.length, spawnCombatBeat]);

  // Dramatic slow-motion finisher beat when live battle transitions to FINISHED
  useEffect(() => {
    if (prevStatusRef.current !== battle.status) {
      const wasActive = prevStatusRef.current === 'ACTIVE';
      prevStatusRef.current = battle.status;
      if (battle.status === 'FINISHED') {
        if (wasActive && !reducedEffects) {
          setFinisherActive(true);
          canvasRef.current?.setTimeScale(0.32);
          canvasRef.current?.triggerImpact('center', 'finisher');
          battleSoundFx.play('finisher');
          triggerTelegramHaptic('heavy');
          setScreenShake(true);

          if (finisherTimerRef.current !== null) window.clearTimeout(finisherTimerRef.current);
          finisherTimerRef.current = window.setTimeout(() => {
            setScreenShake(false);
            canvasRef.current?.setTimeScale(1);
            setFinisherActive(false);
            const iLost =
              (user.id === battle.player1.userId || user.id === battle.player2?.userId) &&
              !battle.isDraw &&
              battle.winnerId !== user.id;
            battleSoundFx.play(iLost ? 'defeat' : 'victory');
            triggerTelegramHaptic('success');
          }, 950);
        } else {
          const iLost =
            (user.id === battle.player1.userId || user.id === battle.player2?.userId) &&
            !battle.isDraw &&
            battle.winnerId !== user.id;
          battleSoundFx.play(iLost ? 'defeat' : 'victory');
        }
      }
    }
  }, [battle.status, battle.isDraw, battle.winnerId, battle.player1.userId, battle.player2?.userId, user.id, reducedEffects]);

  const serverAlignedNow = nowMs + clockOffsetMs;

  const remainingSec = useMemo(() => {
    if (battle.status === 'ACTIVE' && battle.endsAt) {
      return Math.max(0, Math.ceil((battle.endsAt - serverAlignedNow) / 1000));
    }
    if (battle.status === 'WAITING' || battle.status === 'READY') {
      return battle.durationSec;
    }
    return 0;
  }, [battle.status, battle.endsAt, battle.durationSec, serverAlignedNow]);

  const countdownLabel = useMemo(() => {
    if (battle.status !== 'COUNTDOWN' || !battle.countdownEndsAt) return null;
    const msLeft = battle.countdownEndsAt - serverAlignedNow;
    if (msLeft <= 450) return 'BOSHLANDI';
    const sec = Math.min(3, Math.max(1, Math.ceil((msLeft - 450) / 1000)));
    return String(sec);
  }, [battle.status, battle.countdownEndsAt, serverAlignedNow]);

  useEffect(() => {
    if (countdownLabel && countdownLabel !== lastCountdownStepRef.current) {
      lastCountdownStepRef.current = countdownLabel;
      battleSoundFx.play(countdownLabel === 'BOSHLANDI' ? 'intro-slam' : 'countdown');
      if (countdownLabel === 'BOSHLANDI') {
        canvasRef.current?.triggerImpact('center', 'heavy');
      }
      triggerTelegramHaptic('medium');
    } else if (!countdownLabel) {
      lastCountdownStepRef.current = null;
    }
  }, [countdownLabel]);

  // Safety resync if countdown or battle clock reaches end on client before WS event arrives
  useEffect(() => {
    if (battle.status === 'COUNTDOWN' && battle.countdownEndsAt) {
      const waitMs = Math.max(400, battle.countdownEndsAt - (Date.now() + clockOffsetMs) + 900);
      const t = window.setTimeout(() => {
        api
          .getBattleSnapshot(battle.id)
          .then((res) => onBattleUpdated(res.battle))
          .catch(() => {});
      }, waitMs);
      return () => window.clearTimeout(t);
    }
    if (battle.status === 'ACTIVE' && battle.endsAt) {
      const waitMs = Math.max(500, battle.endsAt - (Date.now() + clockOffsetMs) + 1200);
      const t = window.setTimeout(() => {
        api
          .getBattleSnapshot(battle.id)
          .then((res) => onBattleUpdated(res.battle))
          .catch(() => {});
      }, waitMs);
      return () => window.clearTimeout(t);
    }
  }, [battle.id, battle.status, battle.countdownEndsAt, battle.endsAt, clockOffsetMs, onBattleUpdated]);

  const targetPlayer: BattlePlayerInfo =
    battle.player2 && selectedTargetId === battle.player2.userId
      ? battle.player2
      : battle.player1;

  const activeGifts = useMemo(
    () =>
      gifts
        .filter((g) => g.isActive && !g.isDeleted && g.category === giftCategoryTab)
        .sort((a, b) => a.sortOrder - b.sortOrder || a.heartPrice - b.heartPrice),
    [gifts, giftCategoryTab]
  );

  const toggleReducedEffects = () => {
    const next = !reducedEffects;
    setReducedEffects(next);
    try {
      localStorage.setItem('qora_battle_reduced', next ? '1' : '0');
    } catch {
      // Ignore
    }
  };

  const toggleMuted = () => {
    const next = !muted;
    setMuted(next);
    try {
      localStorage.setItem('qora_battle_muted', next ? '1' : '0');
    } catch {
      // Ignore
    }
  };

  const handleConfirmReady = async () => {
    setPendingAction('confirm');
    try {
      const res = await api.confirmBattleReady(battle.id);
      onBattleUpdated(res.battle);
      triggerTelegramHaptic('success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Tasdiqlash amalga oshmadi.', 'error');
    } finally {
      setPendingAction(null);
    }
  };

  const handleAcceptInvite = async () => {
    setPendingAction('accept');
    try {
      const res = await api.acceptBattleInvite(battle.id);
      onBattleUpdated(res.battle);
      triggerTelegramHaptic('success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Taklifni qabul qilib bo‘lmadi.', 'error');
    } finally {
      setPendingAction(null);
    }
  };

  const handleRejectInvite = async () => {
    setPendingAction('reject');
    try {
      await api.rejectBattleInvite(battle.id);
      pushToast('Taklif rad etildi.', 'info');
      onExitArena();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Rad etishda xato.', 'error');
    } finally {
      setPendingAction(null);
    }
  };

  const handleCancelBattle = async () => {
    setPendingAction('cancel');
    try {
      await api.cancelBattle(battle.id);
      pushToast('Battle bekor qilindi.', 'info');
      onExitArena();
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Bekor qilib bo‘lmadi.', 'error');
    } finally {
      setPendingAction(null);
    }
  };

  const handleSendGiftConfirm = async () => {
    if (!selectedGift || sendingGift) return;
    setSendingGift(true);
    try {
      const idempotencyKey =
        typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`;

      const res = await api.sendBattleGift(battle.id, {
        receiverId: targetPlayer.userId,
        giftId: selectedGift.id,
        idempotencyKey,
      });

      onUserUpdated({ ...user, hearts: res.newBalance });
      onBattleUpdated(res.battle);
      triggerGiftAnimation(res.giftEvent);
      setSheetOpen(false);
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Sovg‘a yuborilmadi.', 'error');
    } finally {
      setSendingGift(false);
    }
  };

  const handleRematch = async () => {
    if (!battle.player2 || rematchLoading) return;
    const opponentId =
      user.id === battle.player1.userId ? battle.player2.userId : battle.player1.userId;
    setRematchLoading(true);
    try {
      const res = await api.createBattleInvite({
        targetUserId: opponentId,
        durationSec: battle.durationSec,
      });
      const snapRes = await api.getBattleSnapshot(res.battle.id);
      onBattleUpdated(snapRes.battle);
      pushToast('Qayta jang taklifi yuborildi!', 'success');
    } catch (err) {
      pushToast(err instanceof Error ? err.message : 'Qayta jang yaratilmadi.', 'error');
    } finally {
      setRematchLoading(false);
    }
  };

  const inviteWebUrl =
    battle.inviteUrl || `${window.location.origin}/battle-invite/${battle.inviteToken}`;
  const shareUrl = buildTelegramShareUrl(
    inviteWebUrl,
    `Qora Shahar ko‘cha jangida men bilan bellashing!`
  );

  const isParticipant = battle.myRole === 'player1' || battle.myRole === 'player2';
  const isUrgentClock = battle.status === 'ACTIVE' && remainingSec <= 10;
  const anyPlayerDisconnected =
    (battle.status === 'ACTIVE' || battle.status === 'READY' || battle.status === 'COUNTDOWN') &&
    (!battle.player1.isConnected || (battle.player2 !== null && !battle.player2.isConnected));

  const renderFighterCard = (player: BattlePlayerInfo | null, side: 'left' | 'right') => {
    const isLeft = side === 'left';
    const isLeader =
      (isLeft && progress.leader === 'player1') || (!isLeft && progress.leader === 'player2');
    const isSelectedTarget =
      battle.myRole === 'spectator' && player && selectedTargetId === player.userId;

    const enterClass = isLeft ? 'noir-enter-left' : 'noir-enter-right';
    const combatClass =
      attackState === null
        ? ''
        : attackState.attacker === side
          ? isLeft
            ? 'noir-attack-left'
            : 'noir-attack-right'
          : isLeft
            ? 'noir-recoil-left'
            : 'noir-recoil-right';

    const sideHits = floatingHits.filter((h) => h.side === side);

    if (!player) {
      return (
        <div
          key={`empty-${side}-${introKey}`}
          className={`${enterClass} noir-leather-panel rounded-sm p-3 sm:p-5 flex flex-col items-center justify-center text-center min-h-[172px] sm:min-h-[210px] space-y-2 border-dashed border-[#C49E5C]/30`}
        >
          <Swords className="w-6 h-6 text-[#C49E5C]/70" />
          <p className="font-display text-lg font-bold text-[#E5DAC3] leading-tight">
            Raqib kutilmoqda
          </p>
          <p className="text-[11px] text-[#A89B86] leading-snug max-w-[160px]">
            Taklif havolasi orqali jangchi qo‘shilishi mumkin
          </p>
        </div>
      );
    }

    const accentBorder = isSelectedTarget
      ? 'border-[#D8A858] ring-1 ring-[#D8A858]/50'
      : isLeft
        ? 'border-[#89A8C4]/40'
        : 'border-[#9E2226]/55';

    const scoreColor = isLeft ? 'text-[#C8DDF0]' : 'text-[#E6C596]';

    return (
      <div
        key={`${player.userId}-${introKey}`}
        className={`relative ${enterClass} min-w-0`}
      >
        {/* Subtle cold winter breath vapor rising from fighter corner */}
        {!reducedEffects && (
          <span
            aria-hidden="true"
            style={{
              ['--breath-dx' as string]: isLeft ? '18px' : '-18px',
              animationDelay: isLeft ? '0s' : '2.1s',
            }}
            className={`noir-breath-vapor pointer-events-none hidden sm:block absolute top-14 ${
              isLeft ? 'left-16' : 'right-16'
            } w-10 h-6 rounded-full bg-[#DAE7F5]/30 blur-md z-10`}
          />
        )}

        {/* Jumping impact score deltas */}
        {sideHits
          .filter((hit) => hit.amount !== 0)
          .map((hit) => (
            <span
              key={hit.id}
              aria-hidden="true"
              className={`noir-dmg-pop pointer-events-none absolute left-1/2 top-4 z-30 font-mono-num font-bold drop-shadow-[0_4px_12px_rgba(0,0,0,0.9)] ${
                hit.amount < 0
                  ? 'text-2xl sm:text-3xl text-[#E35D63]'
                  : hit.heavy
                    ? 'text-2xl sm:text-3xl text-[#E8BF73]'
                    : 'text-lg sm:text-xl text-[#F0E6D2]'
              }`}
            >
              {hit.amount > 0 ? `+${hit.amount}` : hit.amount}
            </span>
          ))}

        <button
          key={combatClass ? `${combatClass}-${attackState?.seq}` : 'idle'}
          type="button"
          disabled={battle.myRole !== 'spectator'}
          onClick={() => {
            if (battle.myRole === 'spectator') {
              setSelectedTargetId(player.userId);
              triggerTelegramHaptic('selection');
            }
          }}
          className={`w-full h-full noir-leather-panel ${combatClass} rounded-sm p-3 sm:p-5 ${
            isLeft ? 'sm:pr-9' : 'sm:pl-9'
          } text-left transition-colors duration-200 border flex flex-col min-w-0 ${accentBorder} ${
            battle.myRole === 'spectator'
              ? 'cursor-pointer hover:border-[#D8A858]/70'
              : 'cursor-default'
          }`}
        >
          {/* Quiet unboxed top metadata row */}
          <div
            className={`flex items-center justify-between gap-2 pb-2 mb-2.5 border-b border-[#C49E5C]/18 text-[10px] sm:text-[11px] ${
              isLeft ? '' : 'sm:flex-row-reverse'
            }`}
          >
            <span className="text-[#B8AA96] font-medium truncate">
              {isLeft ? 'I burchak' : 'II burchak'}
              {!player.isConnected ? ' · Ulanish uzildi' : ''}
            </span>
            {isLeader && (
              <span className="inline-flex items-center gap-1 text-[#D8A858] font-semibold shrink-0">
                <Crown className="w-3.5 h-3.5 battle-crown-bob" />
                <span className="hidden sm:inline">Yetakchi</span>
              </span>
            )}
          </div>

          {/* Fighter Portrait & Name (mirrored face-to-face on desktop) */}
          <div
            className={`flex flex-col ${
              isLeft ? 'sm:flex-row sm:text-left' : 'sm:flex-row-reverse sm:text-right'
            } items-center sm:items-start gap-2 sm:gap-3.5 min-w-0 mb-3 text-center`}
          >
            <div
              className={`p-0.5 border shrink-0 ${
                isLeft ? 'border-[#89A8C4]/50 bg-[#0A111A]' : 'border-[#9E2226]/65 bg-[#160B0C]'
              }`}
            >
              <Avatar
                avatarId={player.avatarId}
                avatarUrl={player.avatarUrl}
                username={player.displayName}
                size="md"
              />
            </div>
            <div className="min-w-0 w-full flex-1">
              <p className="font-display text-base sm:text-2xl font-bold text-[#F2E9D8] truncate leading-tight">
                {player.displayName}
              </p>
              <p className="text-[10px] sm:text-xs text-[#A89B86] truncate mt-0.5">
                @{player.username}
                <span className="hidden sm:inline"> · {player.rankTitle}</span>
              </p>
              {(player.doubleUntil > serverAlignedNow ||
                player.freezeUntil > serverAlignedNow ||
                player.shields > 0) && (
                <div
                  className={`flex flex-wrap items-center gap-1.5 mt-1.5 text-[10px] font-mono-num font-bold ${
                    isLeft ? 'justify-center sm:justify-start' : 'justify-center sm:justify-end'
                  }`}
                >
                  {player.doubleUntil > serverAlignedNow && (
                    <span className="px-1.5 py-0.5 border border-[#D8A858]/55 bg-[#2A1F0E] text-[#E5C17A]">
                      ⚡ 2× {Math.max(1, Math.ceil((player.doubleUntil - serverAlignedNow) / 1000))}s
                    </span>
                  )}
                  {player.shields > 0 && (
                    <span className="px-1.5 py-0.5 border border-[#89A8C4]/50 bg-[#0E1E2E] text-[#C8DDF0]">
                      🛡 ×{player.shields}
                    </span>
                  )}
                  {player.freezeUntil > serverAlignedNow && (
                    <span className="px-1.5 py-0.5 border border-[#60A5FA]/50 bg-[#0D1E34] text-[#93C5FD]">
                      🧊 ½ {Math.max(1, Math.ceil((player.freezeUntil - serverAlignedNow) / 1000))}s
                    </span>
                  )}
                </div>
              )}
            </div>
          </div>

          {/* Tabular Score & Readiness */}
          <div
            className={`mt-auto pt-2.5 border-t border-[#C49E5C]/18 flex flex-col ${
              isLeft ? 'sm:flex-row' : 'sm:flex-row-reverse'
            } items-center sm:items-end justify-between gap-1 sm:gap-2`}
          >
            <div className={`text-center ${isLeft ? 'sm:text-left' : 'sm:text-right'}`}>
              <span className="text-[10px] text-[#A89B86] block leading-none">Hisob</span>
              <span
                className={`font-mono-num text-xl sm:text-3xl font-bold leading-tight mt-0.5 block ${scoreColor}`}
              >
                {player.score.toLocaleString('uz-UZ')}
              </span>
            </div>

            <span className="text-[10px] sm:text-[11px] font-medium whitespace-nowrap text-[#D8A858]">
              {battle.status === 'READY' || battle.status === 'WAITING'
                ? player.confirmed
                  ? 'Tayyor'
                  : 'Kutilmoqda'
                : isSelectedTarget
                  ? 'Nishon tanlangan'
                  : battle.myRole === 'spectator'
                    ? 'Tanlash'
                    : ''}
            </span>
          </div>
        </button>
      </div>
    );
  };

  return (
    <div
      className={`min-h-screen battle-arena-bg text-[#E5DAC3] flex flex-col relative overflow-x-hidden ${
        reducedEffects ? 'battle-reduced' : ''
      } ${screenShake ? 'noir-screen-shake' : ''}`}
    >
      {/* Parallax 1930s Snowy Street Background */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed -inset-4 z-0 noir-battle-street will-change-transform transition-transform duration-300 ease-out"
        style={{ transform: `translate3d(${parallax.x}px, ${parallax.y}px, 0) scale(1.04)` }}
      />
      {/* Flickering tungsten streetlamp pools */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0 noir-lamp-flicker"
        style={{
          background:
            'radial-gradient(ellipse 32% 40% at 18% 22%, rgba(216,168,88,0.22), transparent 72%), radial-gradient(ellipse 30% 38% at 84% 28%, rgba(216,168,88,0.18), transparent 72%)',
        }}
      />
      {/* Cinematic vignette & shadow floor */}
      <div
        aria-hidden="true"
        className="pointer-events-none fixed inset-0 z-0"
        style={{
          background:
            'radial-gradient(circle at 50% 42%, transparent 32%, rgba(5, 9, 15, 0.72) 100%)',
        }}
      />
      {/* Finisher slow-motion crimson vignette */}
      {finisherActive && (
        <div
          aria-hidden="true"
          className="pointer-events-none fixed inset-0 z-30 noir-finisher-vignette"
        />
      )}

      <BattleAnimationCanvas ref={canvasRef} reducedEffects={reducedEffects} muted={muted} />

      {/* Minimal Top Bar */}
      <header className="sticky top-0 z-30 border-b border-[#C49E5C]/25 bg-[#080B10]/85 backdrop-blur-md px-3 sm:px-6 pb-2.5 pt-[calc(0.625rem+var(--app-safe-top,0px))]">
        <div className="max-w-5xl mx-auto flex items-center justify-between gap-2">
          <div className="flex items-center gap-2.5 min-w-0">
            <button
              type="button"
              onClick={onExitArena}
              aria-label="Arenadan chiqish"
              className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#C49E5C]/28 bg-[#12161D]/90 text-[#E5DAC3] hover:border-[#D8A858] transition-colors shrink-0"
            >
              <ArrowLeft className="w-4 h-4" />
            </button>

            <div className="flex items-center gap-2 text-xs text-[#B8AA96] truncate">
              {battle.status === 'ACTIVE' && (
                <span className="inline-flex items-center gap-1.5 text-[#C94B4F] font-semibold">
                  <span className="w-1.5 h-1.5 rounded-full bg-[#B52A2E]" />
                  Jonli
                </span>
              )}
              <span aria-hidden="true">·</span>
              <span className="inline-flex items-center gap-1 font-mono-num">
                <Eye className="w-3.5 h-3.5 text-[#89A8C4]" />
                {battle.viewerCount}
              </span>
            </div>
          </div>

          {/* Pocket-Watch Brass Timer */}
          <div
            className={`px-4 py-1.5 border font-mono-num text-base sm:text-lg font-bold inline-flex items-center gap-1.5 ${
              isUrgentClock
                ? 'border-[#B52A2E] bg-[#361012]/90 text-[#F4CFCB] battle-urgent-pulse'
                : 'border-[#C49E5C]/45 bg-[#12161D]/90 text-[#E5C17A]'
            }`}
          >
            <Clock className="w-4 h-4" />
            <span>{formatClock(remainingSec)}</span>
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <span className="hidden sm:inline-flex items-center gap-1.5 px-2.5 py-1.5 border border-[#C49E5C]/28 bg-[#12161D]/90 text-xs font-mono-num font-bold text-[#E5C17A]">
              {user.hearts} <span aria-hidden="true">🚬</span>
            </span>
            <button
              type="button"
              onClick={toggleReducedEffects}
              title={reducedEffects ? 'Effektlarni yoqish' : 'Kam effekt rejimi'}
              aria-label="Effekt rejimi"
              className={`min-w-[40px] min-h-[40px] flex items-center justify-center border transition-colors ${
                reducedEffects
                  ? 'border-[#D8A858] bg-[#2D2212] text-[#E5C17A]'
                  : 'border-[#C49E5C]/28 bg-[#12161D]/90 text-[#B8AA96] hover:text-[#F0E6D2]'
              }`}
            >
              <Sparkles className="w-4 h-4" />
            </button>
            <button
              type="button"
              onClick={toggleMuted}
              title={muted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
              aria-label={muted ? 'Ovozni yoqish' : 'Ovozni o‘chirish'}
              className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#C49E5C]/28 bg-[#12161D]/90 text-[#B8AA96] hover:text-[#F0E6D2] transition-colors"
            >
              {muted ? <VolumeX className="w-4 h-4 text-[#C94B4F]" /> : <Volume2 className="w-4 h-4" />}
            </button>
          </div>
        </div>
      </header>

      {/* Main Battle Stage */}
      <main className="relative z-10 flex-1 max-w-5xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6 space-y-4 sm:space-y-5 pb-40">
        {!wsConnected && (
          <div className="border border-[#C49E5C]/50 bg-[#1F180E]/90 px-3.5 py-2 text-xs text-[#E5C17A] flex items-center gap-2">
            <WifiOff className="w-4 h-4 shrink-0" />
            <span>Jonli aloqa uzildi — qayta ulanmoqda...</span>
          </div>
        )}

        {anyPlayerDisconnected && (
          <div className="border border-[#9E2226]/65 bg-[#2A1012]/90 px-3.5 py-2 text-xs text-[#F2CFD0] flex items-center gap-2">
            <ShieldAlert className="w-4 h-4 shrink-0" />
            <span>Ishtirokchilardan biri tarmoqdan uzildi. Qayta ulanish kutilmoqda.</span>
          </div>
        )}

        {/* Dual-Layer Delayed Damage / HP Tug-Of-War Bar */}
        <section className="noir-leather-panel rounded-sm px-3.5 py-3 space-y-2">
          <div className="flex items-center justify-between gap-2 text-xs font-mono-num">
            <span className="text-[#C8DDF0] font-semibold truncate min-w-0">
              {battle.player1.displayName} · {progress.p1Pct}%
            </span>
            <span className="hidden sm:inline font-display italic text-sm text-[#D8A858] shrink-0">
              Kuchlar muvozanati
            </span>
            <span className="text-[#E6C596] font-semibold truncate min-w-0 text-right">
              {progress.p2Pct}% · {battle.player2?.displayName || 'Raqib'}
            </span>
          </div>

          <div className="relative">
            <div className="relative h-3.5 bg-[#090C11] border border-[#C49E5C]/30 overflow-hidden">
              {/* Delayed trailing damage/ghost bar */}
              <div
                className="absolute inset-y-0 left-0 bg-[#E5C17A]/55 transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${delayedP1Pct}%` }}
              />
              <div
                className="absolute inset-y-0 right-0 bg-[#DC5B5F]/55 transition-[width] duration-700 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${100 - delayedP1Pct}%` }}
              />
              {/* Instant authoritative fill */}
              <div
                className="absolute inset-y-0 left-0 bg-gradient-to-r from-[#284563] to-[#5F86AA] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${progress.p1Pct}%` }}
              />
              <div
                className="absolute inset-y-0 right-0 bg-gradient-to-l from-[#6E171B] to-[#A7282D] transition-[width] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
                style={{ width: `${progress.p2Pct}%` }}
              />
            </div>
            <div
              className="battle-spark-node transition-[left] duration-200 ease-[cubic-bezier(0.22,1,0.36,1)]"
              style={{ left: `${progress.p1Pct}%` }}
            />
          </div>
        </section>

        {/* Side-by-Side 1-Row Duelists + Cast-Iron VS Diamond Stamp */}
        <section className="relative grid grid-cols-2 gap-2.5 sm:gap-6 items-stretch">
          {renderFighterCard(battle.player1, 'left')}

          <div
            key={`vs-${introKey}`}
            className="noir-vs-slam pointer-events-none flex absolute left-1/2 top-1/2 z-20 w-9 h-9 sm:w-12 sm:h-12 noir-iron-plate items-center justify-center"
          >
            <span className="-rotate-45 font-display text-xs sm:text-base font-bold tracking-widest text-[#E5C17A]">
              VS
            </span>
          </div>

          {renderFighterCard(battle.player2, 'right')}
        </section>

        {/* Pre-Battle Controls (WAITING / READY) */}
        {(battle.status === 'WAITING' || battle.status === 'READY') && (
          <section className="noir-leather-panel rounded-sm p-4 space-y-3 text-xs">
            {battle.status === 'WAITING' && (
              <>
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div className="min-w-0">
                    <h2 className="font-display text-xl font-bold text-[#E5C17A]">
                      Raqib kutilmoqda
                    </h2>
                    <p className="text-[#A89B86] mt-0.5">
                      Bot havolasini ulashing — raqib Start bosishi bilan battle’ga qo‘shiladi.
                    </p>
                    <p className="font-mono-num text-[11px] text-[#C8DDF0] mt-1 truncate max-w-full">
                      {inviteWebUrl}
                    </p>
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      onClick={() => {
                        navigator.clipboard?.writeText(inviteWebUrl).catch(() => {});
                        pushToast('Battle havolasi nusxalandi!', 'success');
                      }}
                      className="min-h-[42px] px-3.5 py-2 border border-[#C49E5C]/35 bg-[#12161D] hover:border-[#D8A858] font-semibold inline-flex items-center gap-1.5 text-[#E5DAC3]"
                    >
                      <Copy className="w-3.5 h-3.5" />
                      Havolani nusxalash
                    </button>
                    <a
                      href={shareUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      onClick={(e) => {
                        if (tryOpenTelegramLink(shareUrl)) e.preventDefault();
                      }}
                      className="min-h-[42px] px-4 py-2 noir-brass-cta rounded-sm font-semibold inline-flex items-center gap-1.5"
                    >
                      <Send className="w-3.5 h-3.5" />
                      Ulashish
                    </a>
                  </div>
                </div>

                {battle.myRole !== 'player1' &&
                  (!battle.player2 || battle.player2.userId === user.id) && (
                    <div className="flex flex-wrap gap-2 pt-1">
                      <button
                        type="button"
                        disabled={pendingAction !== null}
                        onClick={handleAcceptInvite}
                        className="flex-1 min-h-[46px] noir-crimson-cta rounded-sm font-bold inline-flex items-center justify-center gap-2 disabled:opacity-50"
                      >
                        <Check className="w-4 h-4" />
                        Qabul qilish
                      </button>
                      {battle.player2?.userId === user.id && (
                        <button
                          type="button"
                          disabled={pendingAction !== null}
                          onClick={handleRejectInvite}
                          className="min-h-[46px] px-4 border border-[#9E2226]/55 bg-[#2A1012] text-[#F2CFD0] font-semibold inline-flex items-center gap-1.5 disabled:opacity-50"
                        >
                          <X className="w-4 h-4" />
                          Rad etish
                        </button>
                      )}
                    </div>
                  )}

                {battle.myRole === 'player1' && (
                  <div className="flex justify-end">
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={handleCancelBattle}
                      className="min-h-[42px] px-4 border border-[#9E2226]/50 bg-[#2A1012]/90 text-[#F2CFD0] font-semibold hover:bg-[#3A1517] disabled:opacity-50"
                    >
                      Taklifni bekor qilish
                    </button>
                  </div>
                )}
              </>
            )}

            {battle.status === 'READY' && isParticipant && (
              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
                <div>
                  <h2 className="font-display text-xl font-bold text-[#E5C17A]">
                    Boshlashga tayyormisiz?
                  </h2>
                  <p className="text-[#A89B86] mt-0.5">
                    Har ikkala tomon tasdiqlagach, qisqa sanoqdan so‘ng jang boshlanadi.
                  </p>
                </div>
                <div className="flex items-center gap-2">
                  {(battle.myRole === 'player1' && !battle.player1.confirmed) ||
                  (battle.myRole === 'player2' && !battle.player2?.confirmed) ? (
                    <button
                      type="button"
                      disabled={pendingAction !== null}
                      onClick={handleConfirmReady}
                      className="min-h-[46px] px-5 noir-crimson-cta rounded-sm font-bold inline-flex items-center gap-2 disabled:opacity-50"
                    >
                      <Check className="w-4 h-4" />
                      Tayyorman
                    </button>
                  ) : (
                    <span className="px-4 py-2.5 border border-[#C49E5C]/45 bg-[#1B1810] text-[#E5C17A] font-semibold">
                      Siz tayyorsiz · Raqib kutilmoqda
                    </span>
                  )}
                  <button
                    type="button"
                    disabled={pendingAction !== null}
                    onClick={handleCancelBattle}
                    className="min-h-[46px] px-3.5 border border-[#9E2226]/50 text-[#F2CFD0] hover:bg-[#2A1012] font-semibold disabled:opacity-50"
                  >
                    Bekor
                  </button>
                </div>
              </div>
            )}
          </section>
        )}

        {/* Recent Combat Ledger */}
        <section className="noir-leather-panel rounded-sm px-4 py-3.5 space-y-2.5">
          <div className="flex items-center justify-between gap-2 text-xs border-b border-[#C49E5C]/18 pb-2">
            <span className="font-display text-lg font-bold text-[#E5C17A] leading-none">
              So‘nggi zarbalar va ko‘mak
            </span>
            <span className="font-mono-num text-[11px] text-[#A89B86] inline-flex items-center gap-1">
              {battle.totalGiftCount} ta · {battle.totalGiftHearts} <span aria-hidden="true">🚬</span>
            </span>
          </div>

          {battle.recentGifts.length === 0 ? (
            <p className="text-xs text-[#A89B86] py-1">
              Hali ko‘mak yuborilmagan. Birinchi zarbani siz bering.
            </p>
          ) : (
            <div className="divide-y divide-[#C49E5C]/14 text-xs">
              {battle.recentGifts.slice(0, 6).map((g) => {
                const receiverName =
                  g.receiverId === battle.player1.userId
                    ? battle.player1.displayName
                    : battle.player2?.displayName || 'Raqib';
                const delta =
                  g.scoreDeltaP1 < 0
                    ? g.scoreDeltaP1
                    : g.scoreDeltaP2 < 0
                      ? g.scoreDeltaP2
                      : g.pointsAwarded;
                return (
                  <div
                    key={g.id}
                    className="py-2 flex items-center justify-between gap-2.5"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      {g.giftImage ? (
                        <img
                          src={g.giftImage}
                          alt={g.giftName}
                          referrerPolicy="no-referrer"
                          className="w-7 h-7 object-contain bg-[#0A0E14] p-0.5 border border-[#C49E5C]/25 shrink-0"
                        />
                      ) : (
                        <span className="w-7 h-7 bg-[#0A0E14] border border-[#C49E5C]/30 flex items-center justify-center shrink-0 text-base leading-none">
                          {g.giftIcon || renderTierFallbackIcon(g.giftTier, 'w-3.5 h-3.5')}
                        </span>
                      )}
                      <div className="min-w-0">
                        <p className="text-[#F0E6D2] font-medium truncate">
                          @{g.senderUsername}{' '}
                          <span className="text-[#A89B86]">→ {receiverName}</span>
                        </p>
                        <p className="text-[11px] text-[#A89B86] truncate">
                          {g.giftIcon} {g.giftName}
                          {g.comboCount > 1 && (
                            <span className="ml-1.5 text-[#D8A858] font-mono-num font-bold">
                              ×{g.comboCount}
                            </span>
                          )}
                          {g.effectSummary && (
                            <span className="ml-1.5 text-[#C8DDF0]">· {g.effectSummary}</span>
                          )}
                        </p>
                      </div>
                    </div>
                    <span
                      className={`font-mono-num font-bold shrink-0 ${
                        delta < 0
                          ? 'text-[#E35D63]'
                          : delta > 0
                            ? 'text-[#E5C17A]'
                            : 'text-[#89A8C4]'
                      }`}
                    >
                      {delta > 0 ? `+${delta}` : delta < 0 ? `${delta}` : 'Effekt'}
                    </span>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        {isParticipant && battle.status === 'ACTIVE' && (
          <p className="border-t border-[#C49E5C]/20 pt-3 text-xs text-[#A89B86] text-center">
            Siz ushbu duel ishtirokchisisiz — ko‘mak tomoshabinlar tomonidan yuboriladi.
          </p>
        )}
      </main>

      {/* Bottom Wood & Brass Spectator Gift Dock */}
      {battle.myRole === 'spectator' && battle.status === 'ACTIVE' && (
        <aside className="fixed bottom-0 inset-x-0 z-30 noir-wood-dock px-3 sm:px-6 pt-2.5 pb-[calc(0.75rem+var(--app-safe-bottom,0px))]">
          <div className="max-w-5xl mx-auto space-y-2">
            <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
              <div className="flex items-center gap-1.5 min-w-0">
                <span className="text-[#A89B86] shrink-0">Kimga:</span>
                <button
                  type="button"
                  onClick={() => setSelectedTargetId(battle.player1.userId)}
                  className={`min-h-[34px] px-2.5 py-1 font-semibold truncate border transition-colors ${
                    targetPlayer.userId === battle.player1.userId
                      ? 'border-[#89A8C4] bg-[#1F3448]/85 text-[#F0E6D2]'
                      : 'border-[#C49E5C]/22 bg-[#0D1117]/80 text-[#A89B86]'
                  }`}
                >
                  {battle.player1.displayName}
                </button>
                {battle.player2 && (
                  <button
                    type="button"
                    onClick={() => setSelectedTargetId(battle.player2!.userId)}
                    className={`min-h-[34px] px-2.5 py-1 font-semibold truncate border transition-colors ${
                      targetPlayer.userId === battle.player2.userId
                        ? 'border-[#B52A2E] bg-[#4A1417]/85 text-[#F0E6D2]'
                        : 'border-[#C49E5C]/22 bg-[#0D1117]/80 text-[#A89B86]'
                    }`}
                  >
                    {battle.player2.displayName}
                  </button>
                )}
              </div>

              <div className="flex items-center gap-2 shrink-0">
                <div role="tablist" aria-label="Sovg‘a bo‘limlari" className="flex items-center border border-[#C49E5C]/30 bg-[#0A0E14]">
                  <button
                    type="button"
                    role="tab"
                    aria-selected={giftCategoryTab === 'oddiy'}
                    onClick={() => setGiftCategoryTab('oddiy')}
                    className={`min-h-[32px] px-3 text-xs font-bold transition-colors ${
                      giftCategoryTab === 'oddiy'
                        ? 'bg-[#D8A858] text-[#110D08]'
                        : 'text-[#B8AA96] hover:text-[#F0E6D2]'
                    }`}
                  >
                    Oddiy
                  </button>
                  <button
                    type="button"
                    role="tab"
                    aria-selected={giftCategoryTab === 'premium'}
                    onClick={() => setGiftCategoryTab('premium')}
                    className={`min-h-[32px] px-3 text-xs font-bold transition-colors ${
                      giftCategoryTab === 'premium'
                        ? 'bg-[#9E2226] text-[#F9EAEA]'
                        : 'text-[#B8AA96] hover:text-[#F0E6D2]'
                    }`}
                  >
                    Premium
                  </button>
                </div>

                <span className="font-mono-num font-bold text-[#E5C17A] inline-flex items-center gap-1">
                  {user.hearts} <span aria-hidden="true">🚬</span>
                </span>
              </div>
            </div>

            <div className="flex items-stretch gap-2 overflow-x-auto pb-1 noir-scrollbar">
              {activeGifts.map((gift) => {
                const affordable = user.hearts >= gift.heartPrice;
                const isSelected = selectedGift?.id === gift.id;
                const effectText = formatGiftEffectShort(gift);
                return (
                  <button
                    key={gift.id}
                    type="button"
                    onClick={() => {
                      setSelectedGift(gift);
                      setSheetOpen(true);
                      triggerTelegramHaptic('selection');
                    }}
                    className={`min-w-[116px] sm:min-w-[122px] min-h-[88px] px-2.5 py-2 border flex flex-col items-center justify-between gap-1 shrink-0 transition-transform duration-150 ${
                      isSelected
                        ? '-translate-y-0.5 border-[#D8A858] bg-[#241B12]'
                        : gift.category === 'premium'
                          ? 'border-[#C49E5C]/35 bg-[#161114]/95 hover:border-[#D8A858]/70'
                          : 'border-[#C49E5C]/24 bg-[#10141A]/90 hover:border-[#C49E5C]/55'
                    } ${!affordable ? 'opacity-65' : ''}`}
                  >
                    {gift.image ? (
                      <img
                        src={gift.image}
                        alt={gift.name}
                        referrerPolicy="no-referrer"
                        className="w-8 h-8 object-contain"
                      />
                    ) : (
                      <span className="w-8 h-8 flex items-center justify-center text-2xl leading-none">
                        {gift.icon || '🎁'}
                      </span>
                    )}
                    <span className="text-[11px] font-semibold text-[#F0E6D2] whitespace-nowrap">
                      {gift.name}
                    </span>
                    <span className="text-[10px] text-[#89A8C4] whitespace-nowrap">
                      {effectText}
                    </span>
                    <span
                      className={`text-[11px] font-mono-num font-bold ${
                        affordable ? 'text-[#E5C17A]' : 'text-[#E35D63]'
                      }`}
                    >
                      {gift.heartPrice} 🚬
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        </aside>
      )}

      {/* 3-2-1 Countdown Overlay */}
      {battle.status === 'COUNTDOWN' && countdownLabel && (
        <div className="fixed inset-0 z-40 flex items-center justify-center bg-[#04060A]/65 pointer-events-none">
          <div
            key={countdownLabel}
            className="battle-countdown-pop font-display text-6xl sm:text-8xl font-bold tracking-[0.14em] text-[#E5C17A] drop-shadow-[0_6px_28px_rgba(0,0,0,0.95)]"
          >
            {countdownLabel}
          </div>
        </div>
      )}

      <BattleGiftSheet
        open={sheetOpen}
        gift={selectedGift}
        targetPlayer={targetPlayer}
        userHearts={user.hearts}
        sending={sendingGift}
        onClose={() => {
          if (!sendingGift) setSheetOpen(false);
        }}
        onConfirmSend={handleSendGiftConfirm}
        onGoToShop={() => {
          setSheetOpen(false);
          onGoToShop();
        }}
      />

      <BattleResultModal
        battle={battle}
        currentUserId={user.id}
        rematchLoading={rematchLoading}
        onRematch={handleRematch}
        onExitArena={onExitArena}
        delayOpen={finisherActive}
      />
    </div>
  );
}
