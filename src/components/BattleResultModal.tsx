import { useEffect, useState } from 'react';
import { Award, Crown, RefreshCw, ShieldAlert, X } from 'lucide-react';
import { battleSoundFx } from '../battle/soundFx';
import type { BattleSnapshot } from '../game/types';
import { Avatar } from './Avatar';

export function BattleResultModal({
  battle,
  currentUserId,
  rematchLoading,
  onRematch,
  onExitArena,
  delayOpen = false,
}: {
  battle: BattleSnapshot;
  currentUserId: string;
  rematchLoading: boolean;
  onRematch: () => void;
  onExitArena: () => void;
  delayOpen?: boolean;
}) {
  const [visible, setVisible] = useState(false);

  const isTerminal = battle.status === 'FINISHED' || battle.status === 'CANCELLED';

  useEffect(() => {
    if (!isTerminal) {
      setVisible(false);
      return;
    }
    const ms = delayOpen ? 920 : 120;
    const id = window.setTimeout(() => {
      setVisible(true);
      battleSoundFx.play('stamp');
    }, ms);
    return () => window.clearTimeout(id);
  }, [isTerminal, delayOpen, battle.id]);

  if (!isTerminal || !visible) return null;

  const isCancelled = battle.status === 'CANCELLED';
  const winnerPlayer =
    battle.winnerId === battle.player1.userId
      ? battle.player1
      : battle.player2 && battle.winnerId === battle.player2.userId
        ? battle.player2
        : null;
  const isParticipant =
    currentUserId === battle.player1.userId || currentUserId === battle.player2?.userId;
  const didILose =
    isParticipant && !isCancelled && !battle.isDraw && battle.winnerId !== currentUserId;

  const stampLabel = isCancelled
    ? 'BEKOR QILINDI'
    : battle.isDraw
      ? 'DURANG'
      : didILose
        ? 'MAG‘LUBIYAT'
        : 'G‘ALABA';

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#04060A]/82 p-4 overflow-y-auto"
      role="dialog"
      aria-modal="true"
      aria-labelledby="battle-result-title"
    >
      <div className="relative w-full max-w-md noir-paper-sheet rounded-sm p-6 space-y-5 text-[#1A1510]">
        {/* Header / Case file number */}
        <div className="flex items-start justify-between gap-3 border-b border-[#3A2B1C]/35 pb-3">
          <div>
            <p className="text-[11px] font-mono-num uppercase tracking-[0.14em] text-[#5C4731]">
              Ish № {battle.id.slice(-6).toUpperCase()}
            </p>
            <h2
              id="battle-result-title"
              className="font-display text-3xl font-bold text-[#1A1510] leading-tight"
            >
              Jang bayonnomasi
            </h2>
          </div>
          <button
            type="button"
            onClick={onExitArena}
            aria-label="Arenadan chiqish"
            className="min-w-[40px] min-h-[40px] flex items-center justify-center border border-[#3A2B1C]/35 text-[#3A2B1C] hover:bg-[#3A2B1C]/10 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        {/* Ink Stamp + Winner Portrait */}
        <div className="relative flex flex-col items-center text-center py-2 space-y-2">
          <span
            className={`noir-stamp-slam inline-block border-2 px-4 py-1 font-display text-xl sm:text-2xl font-bold tracking-[0.16em] uppercase ${
              isCancelled || didILose
                ? 'border-[#8C1F23] text-[#8C1F23]'
                : battle.isDraw
                  ? 'border-[#334658] text-[#334658]'
                  : 'border-[#7E1A1E] text-[#7E1A1E]'
            }`}
          >
            {stampLabel}
          </span>

          {isCancelled ? (
            <div className="space-y-2 pt-2">
              <ShieldAlert className="w-7 h-7 text-[#8C1F23] mx-auto" />
              <p className="text-xs text-[#3A2B1C] max-w-xs">
                {battle.cancelReason || 'Bellashuv muddatidan oldin to‘xtatildi.'}
              </p>
              {battle.refundApplied && (
                <p className="text-xs font-semibold text-[#1B4A37] border-t border-b border-[#1B4A37]/30 py-1.5">
                  Yuborilgan 🚬 egalariga to‘liq qaytarildi.
                </p>
              )}
            </div>
          ) : battle.isDraw ? (
            <div className="pt-2 space-y-1">
              <Award className="w-7 h-7 text-[#334658] mx-auto" />
              <p className="text-xs text-[#3A2B1C]">
                Har ikki ishtirokchi teng ochko to‘pladi.
              </p>
            </div>
          ) : (
            winnerPlayer && (
              <div className="pt-2 flex flex-col items-center space-y-1.5">
                <div className="p-1 border border-[#3A2B1C]/40 bg-[#EFE6D2]">
                  <Avatar
                    avatarId={winnerPlayer.avatarId}
                    avatarUrl={winnerPlayer.avatarUrl}
                    username={winnerPlayer.displayName}
                    size="lg"
                  />
                </div>
                <p className="font-display text-2xl font-bold text-[#1A1510] inline-flex items-center gap-1.5">
                  <Crown className="w-5 h-5 text-[#8A5E1F]" />
                  {winnerPlayer.displayName}
                </p>
                <p className="text-xs text-[#5C4731]">@{winnerPlayer.username}</p>
              </div>
            )
          )}
        </div>

        {/* Ledger Score Comparison */}
        <div className="grid grid-cols-2 gap-3 border-t border-b border-[#3A2B1C]/35 py-3 text-center">
          <div className="border-r border-[#3A2B1C]/25 pr-2">
            <p className="text-[11px] font-semibold text-[#2C4761] truncate">
              {battle.player1.displayName}
            </p>
            <p className="font-mono-num text-3xl font-bold text-[#1A1510]">
              {battle.player1.score.toLocaleString('uz-UZ')}
            </p>
          </div>
          <div className="pl-2">
            <p className="text-[11px] font-semibold text-[#7E1A1E] truncate">
              {battle.player2?.displayName || 'Raqib'}
            </p>
            <p className="font-mono-num text-3xl font-bold text-[#1A1510]">
              {(battle.player2?.score ?? 0).toLocaleString('uz-UZ')}
            </p>
          </div>
        </div>

        {/* Tally Summary */}
        <div className="space-y-1.5 text-xs text-[#3A2B1C]">
          <div className="flex items-center justify-between gap-2">
            <span>Jami yuborilgan ko‘mak</span>
            <span className="font-mono-num font-bold text-[#1A1510] inline-flex items-center gap-1">
              {battle.totalGiftCount} ta · {battle.totalGiftHearts} <span aria-hidden="true">🚬</span>
            </span>
          </div>
          {battle.mostGenerousViewer && (
            <div className="flex items-center justify-between gap-2">
              <span>Eng saxiy homiy</span>
              <span className="font-semibold text-[#1A1510]">
                @{battle.mostGenerousViewer.username} ({battle.mostGenerousViewer.totalSpent})
              </span>
            </div>
          )}
          {battle.topGift && (
            <div className="flex items-center justify-between gap-2">
              <span>Eng yirik zarba</span>
              <span className="font-semibold text-[#7E1A1E]">
                {battle.topGift.giftIcon ? `${battle.topGift.giftIcon} ` : ''}
                {battle.topGift.giftName} ({battle.topGift.heartCost})
              </span>
            </div>
          )}
        </div>

        <div className="flex flex-col sm:flex-row gap-2.5 pt-1">
          {isParticipant && battle.player2 && (
            <button
              type="button"
              disabled={rematchLoading}
              onClick={onRematch}
              className="flex-1 min-h-[46px] noir-crimson-cta rounded-sm font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-55"
            >
              <RefreshCw className={`w-4 h-4 ${rematchLoading ? 'animate-spin' : ''}`} />
              Qayta jang
            </button>
          )}
          <button
            type="button"
            onClick={onExitArena}
            className="flex-1 min-h-[46px] border border-[#2B2015] bg-[#2B2015] text-[#EFE6D2] font-semibold text-sm hover:bg-[#3A2B1C] transition-colors rounded-sm"
          >
            Arenadan chiqish
          </button>
        </div>
      </div>
    </div>
  );
}
