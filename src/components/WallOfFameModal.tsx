import { useCallback, useEffect, useState } from 'react';
import { ChevronRight, Crown, Shield, Swords, Trophy, X } from 'lucide-react';
import { api } from '../api/client';
import type {
  LeaderboardEntry,
  LeaderboardFaction,
  LeaderboardPeriod,
  LeaderboardResponse,
} from '../game/types';
import { soundFx } from '../utils/sound';
import { Avatar } from './Avatar';
import { formatSpacedNumber } from './ShopView';

function FedoraEmblem({ rank }: { rank: number }) {
  const isTop = rank <= 3;
  return (
    <span
      className={`w-8 h-8 rounded-full flex items-center justify-center shrink-0 border shadow-inner ${
        isTop
          ? 'bg-gradient-to-br from-[#FBF1D4] to-[#DEC795] border-[#B6893D]'
          : 'bg-gradient-to-br from-[#F5EBD0] to-[#E2D2AF] border-[#9B7840]/60'
      }`}
      aria-hidden="true"
    >
      <svg viewBox="0 0 32 32" className="w-5 h-5">
        <path
          d="M9 17.5 L23 17.5 L20.2 10.5 C19.3 9.2 12.7 9.2 11.8 10.5 Z"
          fill="#2B2118"
          stroke="#6A4D24"
          strokeWidth="0.9"
        />
        <ellipse cx="16" cy="18.2" rx="11.2" ry="2.7" fill="#1E1710" stroke="#8C6730" strokeWidth="0.9" />
        <path d="M10.8 16 H21.2" stroke="#D7B26A" strokeWidth="1.4" />
      </svg>
    </span>
  );
}

function PodiumPortrait({
  entry,
  place,
  onInspect,
}: {
  entry: LeaderboardEntry;
  place: 1 | 2 | 3;
  onInspect: (entry: LeaderboardEntry) => void;
}) {
  const isFirst = place === 1;
  const frameClass =
    place === 1 ? 'hof-frame-gold' : place === 2 ? 'hof-frame-silver' : 'hof-frame-bronze';
  const sizeClass = isFirst
    ? 'w-[92px] h-[92px] sm:w-[116px] sm:h-[116px]'
    : 'w-[72px] h-[72px] sm:w-[92px] sm:h-[92px]';
  const badgeStyle =
    place === 1
      ? 'bg-gradient-to-b from-[#FFF0B5] via-[#DEB155] to-[#9E7022] text-[#261806] border-[#FFF3C8]'
      : place === 2
        ? 'bg-gradient-to-b from-[#F4F1E8] via-[#C6C0B0] to-[#7D7563] text-[#221E18] border-[#FFFFFF]/80'
        : 'bg-gradient-to-b from-[#F5CFA2] via-[#C28246] to-[#7D4B20] text-[#281508] border-[#FCE0BC]';

  return (
    <button
      type="button"
      onClick={() => onInspect(entry)}
      style={{ animationDelay: place === 1 ? '60ms' : place === 2 ? '150ms' : '220ms' }}
      className={`animate-card-rise group relative flex flex-col items-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#F0D394] rounded-xl ${
        isFirst ? '-mt-4 sm:-mt-6 z-20' : 'mt-3 sm:mt-4 z-10'
      }`}
    >
      {/* Floating Crown for #1 */}
      {isFirst && (
        <div className="animate-crown-float mb-1 flex items-center justify-center">
          <Crown className="w-6 h-6 sm:w-7 sm:h-7 text-[#FFE082] fill-[#D4A244] drop-shadow-[0_0_8px_rgba(255,214,102,0.75)]" />
        </div>
      )}

      {/* Ornate Picture Frame */}
      <div className={`relative p-[5px] sm:p-[6px] rounded-lg ${frameClass} ${isFirst ? 'animate-halo-pulse brass-glint-idle' : ''} transition-transform duration-200 group-hover:scale-[1.05]`}>
        <div className={`${sizeClass} rounded-[4px] overflow-hidden bg-[#121A16] ring-1 ring-black/60`}>
          <Avatar
            avatarId={entry.avatarId}
            avatarUrl={entry.avatarUrl}
            username={entry.displayName}
            size="fill"
          />
        </div>

        {/* Rank Medallion */}
        <span
          className={`absolute -bottom-3 left-1/2 -translate-x-1/2 w-7 h-7 sm:w-8 sm:h-8 rounded-full border-2 shadow-lg flex items-center justify-center font-display font-bold text-sm sm:text-base ${badgeStyle}`}
        >
          {place}
        </span>
      </div>

      {/* Brushed Brass Pedestal Card */}
      <div className={`hof-pedestal mt-4 rounded-md px-2 py-2 sm:px-3 sm:py-2.5 text-center w-[104px] sm:w-[136px] transition-colors ${isFirst ? 'border-[#FFE6A1]/70' : ''}`}>
        <p className={`font-display font-bold leading-tight truncate text-[#FFF5DD] ${isFirst ? 'text-[13px] sm:text-[15px]' : 'text-[11px] sm:text-[13px]'}`}>
          {entry.displayName}
        </p>
        <p className="font-mono-num text-[11px] sm:text-[13px] font-bold text-[#FFE39A] leading-tight mt-0.5">
          {formatSpacedNumber(entry.points)}{' '}
          <span className="font-sans text-[9px] font-semibold text-[#F0D9A8]/85">ochko</span>
        </p>
        <p className="font-mono-num text-[9px] sm:text-[10px] text-[#E6D4B2]/80 mt-0.5 leading-none">
          {entry.wins} g‘alaba / {entry.gamesPlayed}
        </p>
      </div>
    </button>
  );
}

export function WallOfFameModal({
  open,
  onClose,
  onInspectPlayer,
}: {
  open: boolean;
  onClose: () => void;
  onInspectPlayer: (entry: LeaderboardEntry) => void;
}) {
  const [period, setPeriod] = useState<LeaderboardPeriod>('week');
  const [faction, setFaction] = useState<LeaderboardFaction>('all');
  const [data, setData] = useState<LeaderboardResponse | null>(null);
  const [loading, setLoading] = useState(false);

  const loadLeaderboard = useCallback(async (p: LeaderboardPeriod, f: LeaderboardFaction) => {
    setLoading(true);
    try {
      const res = await api.getLeaderboard(p, f);
      setData(res);
    } catch {
      setData(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    if (!open) return;
    void loadLeaderboard(period, faction);
  }, [open, period, faction, loadLeaderboard]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  const entries = data?.entries ?? [];
  const first = entries[0] ?? null;
  const second = entries[1] ?? null;
  const third = entries[2] ?? null;
  const rest = entries.slice(3);
  const me = data?.me ?? null;

  return (
    <div
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-2.5 sm:p-5 bg-black/78 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Faxr devori"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="wall-of-fame-shell animate-modal-enter relative w-full max-w-[520px] max-h-[92vh] rounded-[24px] flex flex-col overflow-hidden"
      >
        {/* Overhead Brass Gallery Lamps & Warm Light Beams */}
        <div aria-hidden="true" className="pointer-events-none absolute top-0 inset-x-0 h-44 overflow-hidden">
          <div style={{ animationDelay: '0ms' }} className="hof-lamp-beam absolute -top-2 left-[12%] w-28 h-44" />
          <div style={{ animationDelay: '900ms' }} className="hof-lamp-beam absolute -top-2 left-1/2 -translate-x-1/2 w-40 h-48" />
          <div style={{ animationDelay: '1800ms' }} className="hof-lamp-beam absolute -top-2 right-[12%] w-28 h-44" />
        </div>

        {/* Close Button */}
        <button
          type="button"
          onClick={onClose}
          aria-label="Yopish"
          className="brass-circle-btn absolute top-3.5 right-3.5 z-30 w-9 h-9 rounded-full flex items-center justify-center transition-transform hover:scale-105 active:scale-95"
        >
          <X className="w-4 h-4 stroke-[2.5]" />
        </button>

        {/* Riveted Antique Brass Title Plaque */}
        <div className="relative z-10 px-4 pt-4 pb-2 flex flex-col items-center gap-3 shrink-0">
          <div className="brass-plaque inline-flex items-center gap-3 px-7 py-1.5 rounded-md">
            <span className="w-1.5 h-1.5 rounded-full bg-[#5C4524]/80" aria-hidden="true" />
            <div className="flex items-center gap-2">
              <Trophy className="w-4 h-4 text-[var(--plaque-ink)]" />
              <h2 className="font-display text-2xl sm:text-[28px] font-bold tracking-wide text-[var(--plaque-ink)] leading-none">
                Faxr devori
              </h2>
            </div>
            <span className="w-1.5 h-1.5 rounded-full bg-[#5C4524]/80" aria-hidden="true" />
          </div>

          {/* Timeframe Brass Buttons */}
          <div className="w-full grid grid-cols-3 gap-1.5">
            {(
              [
                { id: 'week', label: 'Hafta' },
                { id: 'month', label: 'Oy' },
                { id: 'all', label: 'Hamma vaqt' },
              ] as const
            ).map((opt) => {
              const active = period === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => {
                    soundFx.actionClick();
                    setPeriod(opt.id);
                  }}
                  className={`py-2 px-2 rounded-lg text-xs sm:text-[13px] font-bold transition-all whitespace-nowrap ${
                    active
                      ? 'brass-btn brass-sheen shadow-md'
                      : 'bg-[#1F120A]/75 text-[#E8D5B2]/80 border border-[#C7A66A]/25 hover:text-[#FFF1CF] hover:border-[#C7A66A]/55'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Faction Filter Tabs */}
          <div className="w-full grid grid-cols-3 border-b border-[#D6AE66]/25">
            {(
              [
                { id: 'all', label: 'Hammasi', icon: Trophy },
                { id: 'town', label: 'Shahar', icon: Shield },
                { id: 'mafia', label: 'Mafiya', icon: Swords },
              ] as const
            ).map((tab) => {
              const Icon = tab.icon;
              const active = faction === tab.id;
              return (
                <button
                  key={tab.id}
                  type="button"
                  onClick={() => {
                    soundFx.actionClick();
                    setFaction(tab.id);
                  }}
                  className={`pb-2 text-xs sm:text-[13px] font-semibold inline-flex items-center justify-center gap-1.5 border-b-2 transition-colors ${
                    active
                      ? 'border-[#F0D394] text-[#FFF1CF]'
                      : 'border-transparent text-[#EFE5CF]/85 hover:text-[#FFF8EB]'
                  }`}
                >
                  <Icon className="w-3.5 h-3.5" />
                  {tab.label}
                </button>
              );
            })}
          </div>
        </div>

        {/* Gallery Content */}
        <div className="relative z-10 flex-1 min-h-0 overflow-y-auto noir-scrollbar px-3.5 sm:px-5 pb-4 space-y-4">
          {loading && !data ? (
            <div className="py-14 text-center text-xs text-[#E8D5B2]/80">
              Faxr devori yuklanmoqda...
            </div>
          ) : entries.length === 0 ? (
            <div className="py-14 text-center space-y-1.5">
              <p className="font-display text-xl text-[#FFE39A]">Hozircha natijalar yo‘q</p>
              <p className="text-xs text-[#E8D5B2]/75">
                O‘yinlarda g‘alaba qozonib birinchi o‘rinni egallang!
              </p>
            </div>
          ) : (
            <>
              {/* TOP-3 Ornate Portrait Gallery */}
              <div className="pt-4 sm:pt-6 pb-2 flex items-end justify-center gap-2 sm:gap-3.5">
                {second ? (
                  <PodiumPortrait entry={second} place={2} onInspect={onInspectPlayer} />
                ) : (
                  <div className="w-[104px] sm:w-[136px]" />
                )}

                {first && (
                  <PodiumPortrait entry={first} place={1} onInspect={onInspectPlayer} />
                )}

                {third ? (
                  <PodiumPortrait entry={third} place={3} onInspect={onInspectPlayer} />
                ) : (
                  <div className="w-[104px] sm:w-[136px]" />
                )}
              </div>

              {/* Ranked List (4th+) */}
              {rest.length > 0 && (
                <div className="rounded-xl overflow-hidden border border-[#D6AE66]/32 shadow-inner">
                  {rest.map((entry, idx) => (
                    <button
                      key={entry.userId}
                      type="button"
                      onClick={() => onInspectPlayer(entry)}
                      style={{ animationDelay: `${Math.min(idx * 35, 240)}ms` }}
                      className="hof-row animate-card-rise w-full px-2.5 sm:px-3 py-2.5 flex items-center gap-2 sm:gap-3 text-left transition-colors"
                    >
                      <span className="w-5 sm:w-6 text-center font-display text-base sm:text-lg font-bold text-[#E8CFA0] shrink-0">
                        {entry.rank}
                      </span>

                      <div className="w-9 h-9 sm:w-10 sm:h-10 rounded-md overflow-hidden border border-[#D6AE66]/55 bg-[#121A16] shrink-0 shadow">
                        <Avatar
                          avatarId={entry.avatarId}
                          avatarUrl={entry.avatarUrl}
                          username={entry.displayName}
                          size="fill"
                        />
                      </div>

                      <div className="min-w-0 flex-1">
                        <p className="font-display text-[15px] sm:text-base font-bold text-[#FFF3D8] truncate leading-tight">
                          {entry.displayName}
                        </p>
                        <p className="text-[11px] font-mono-num text-[#DFC8A0]/75 truncate">
                          {entry.gamesPlayed} partiya · {entry.wins} g‘alaba
                        </p>
                      </div>

                      <div className="hidden sm:block shrink-0">
                        <FedoraEmblem rank={entry.rank} />
                      </div>

                      <div className="text-right shrink-0 min-w-[44px] sm:min-w-[52px]">
                        <p className="font-mono-num text-sm font-extrabold text-[#FFE5A3] leading-none">
                          {formatSpacedNumber(entry.points)}
                        </p>
                        <p className="text-[9px] text-[#DFC8A0]/75 leading-tight">ochko</p>
                      </div>

                      <ChevronRight className="w-4 h-4 text-[#D6AE66]/70 shrink-0" />
                    </button>
                  ))}
                </div>
              )}
            </>
          )}
        </div>

        {/* Pinned Riveted Brass Footer Plaque — Your Exact Rank */}
        {me && (
          <div className="relative z-20 px-3.5 pb-3.5 pt-2 shrink-0 bg-gradient-to-t from-[#1E0F07] to-transparent">
            <button
              type="button"
              onClick={() => onInspectPlayer(me)}
              className="brass-plaque brass-sheen w-full rounded-xl px-3.5 py-2.5 flex items-center gap-3 text-left transition-transform active:scale-[0.99]"
            >
              <div className="w-10 h-10 rounded-md overflow-hidden border border-[#5C4524]/70 bg-[#121A16] shrink-0 shadow">
                <Avatar
                  avatarId={me.avatarId}
                  avatarUrl={me.avatarUrl}
                  username={me.displayName}
                  size="fill"
                />
              </div>

              <div className="min-w-0 flex-1">
                <p className="font-display text-base sm:text-lg font-bold text-[var(--plaque-ink)] leading-tight truncate">
                  Siz {me.rank}-o‘rindasiz
                </p>
                <p className="text-[11px] font-medium text-[var(--plaque-ink-muted)] truncate">
                  {me.rank <= 10
                    ? `TOP-10 elitasi · ${me.rankTitle}`
                    : `o‘ntalikkacha ${formatSpacedNumber(data?.pointsToTopTen ?? 0)} ochko`}
                </p>
              </div>

              <FedoraEmblem rank={me.rank} />

              <div className="text-right shrink-0">
                <p className="font-mono-num text-base font-extrabold text-[var(--plaque-ink)] leading-none">
                  {formatSpacedNumber(me.points)}
                </p>
                <p className="text-[9px] font-semibold text-[var(--plaque-ink-muted)]">ochko</p>
              </div>
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
