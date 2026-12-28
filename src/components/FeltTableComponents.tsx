import { useEffect, useState, type CSSProperties, type ReactNode } from 'react';
import { Check, CheckCircle2, Crown, Flame, Mic, User, Vote } from 'lucide-react';
import { getRoleName } from '../game/roles';
import { getTableTheme } from '../game/tableThemes';
import type { AvatarId, PublicPlayer, TableThemeId } from '../game/types';
import { resolveAvatarImage } from './Avatar';

// Natural scattered Polaroid angles matching the reference Mafia felt table
const SEAT_TILT_ANGLES = [
  -4, 3, -2, 5, -3.5, 2.5, -5, 4, -2.5, 3.5, -4.5, 2, -3, 4.5, -2.8,
];

export function getSeatTiltDeg(seatIndex: number): number {
  const safe = Math.abs(Math.floor(seatIndex)) % SEAT_TILT_ANGLES.length;
  return SEAT_TILT_ANGLES[safe];
}

export function splitPerimeterSeats<T>(items: T[]): {
  top: T[];
  right: T[];
  bottom: T[];
  left: T[];
} {
  const capped = items.slice(0, 15);
  const n = capped.length;

  let topCount = 0;
  let rightCount = 0;
  let bottomCount = 0;
  let leftCount = 0;

  if (n <= 4) {
    topCount = n;
  } else if (n === 5) {
    topCount = 2;
    rightCount = 1;
    bottomCount = 2;
  } else if (n === 6) {
    topCount = 2;
    rightCount = 1;
    bottomCount = 2;
    leftCount = 1;
  } else if (n === 7) {
    topCount = 3;
    rightCount = 1;
    bottomCount = 2;
    leftCount = 1;
  } else if (n === 8) {
    topCount = 3;
    rightCount = 1;
    bottomCount = 3;
    leftCount = 1;
  } else if (n === 9) {
    topCount = 3;
    rightCount = 2;
    bottomCount = 3;
    leftCount = 1;
  } else if (n === 10) {
    topCount = 3;
    rightCount = 2;
    bottomCount = 3;
    leftCount = 2;
  } else if (n === 11) {
    topCount = 4;
    rightCount = 2;
    bottomCount = 3;
    leftCount = 2;
  } else if (n === 12) {
    topCount = 4;
    rightCount = 2;
    bottomCount = 4;
    leftCount = 2;
  } else if (n === 13) {
    topCount = 4;
    rightCount = 2;
    bottomCount = 4;
    leftCount = 3;
  } else if (n === 14) {
    topCount = 5;
    rightCount = 2;
    bottomCount = 4;
    leftCount = 3;
  } else {
    topCount = 5;
    rightCount = 2;
    bottomCount = 5;
    leftCount = 3;
  }

  let cursor = 0;
  const top = capped.slice(cursor, cursor + topCount);
  cursor += topCount;
  const right = capped.slice(cursor, cursor + rightCount);
  cursor += rightCount;
  const bottom = capped.slice(cursor, cursor + bottomCount);
  cursor += bottomCount;
  const left = capped.slice(cursor, cursor + leftCount);

  return { top, right, bottom, left };
}

export function PocketWatchTimer({
  label,
  subLabel,
  progress = 1,
}: {
  label: string;
  subLabel?: string;
  progress?: number;
}) {
  const clamped = Math.max(0, Math.min(1, progress));
  const angle = (1 - clamped) * 360;
  const isUrgent = clamped > 0 && clamped <= 0.22;

  return (
    <div
      className={`relative w-[54px] h-[58px] sm:w-[68px] sm:h-[72px] shrink-0 flex items-center justify-center ${
        isUrgent ? 'animate-watch-urgent' : ''
      }`}
    >
      <svg viewBox="0 0 96 102" className="w-full h-full drop-shadow-md" aria-hidden="true">
        {/* Top bail ring & fluted crown stem */}
        <circle cx="48" cy="8.5" r="5.5" fill="none" stroke={isUrgent ? '#C94444' : '#D5B372'} strokeWidth="2.8" />
        <rect x="42" y="12.5" width="12" height="6" rx="2" fill={isUrgent ? '#B33636' : '#C7A66A'} stroke="#6F5123" strokeWidth="1" />
        {/* Outer brushed-brass bezel */}
        <circle
          cx="48"
          cy="56"
          r="40"
          fill={isUrgent ? '#A63A3A' : '#D8B776'}
          stroke={isUrgent ? '#5E1A1A' : '#7D5C28'}
          strokeWidth="2.6"
        />
        <circle
          cx="48"
          cy="56"
          r="35.5"
          fill="#F9F3E5"
          stroke={isUrgent ? '#9B2C2C' : '#9B763A'}
          strokeWidth="1.5"
        />
        {/* Crisp radial progress ring inside bezel */}
        <circle
          cx="48"
          cy="56"
          r="31.5"
          fill="none"
          stroke={isUrgent ? 'rgba(140,36,36,0.18)' : 'rgba(155,118,58,0.18)'}
          strokeWidth="3"
        />
        <circle
          cx="48"
          cy="56"
          r="31.5"
          fill="none"
          stroke={isUrgent ? '#A62D2D' : '#1D6B4C'}
          strokeWidth="3"
          strokeLinecap="round"
          strokeDasharray={2 * Math.PI * 31.5}
          strokeDashoffset={2 * Math.PI * 31.5 * (1 - clamped)}
          transform="rotate(-90 48 56)"
          style={{ transition: 'stroke-dashoffset 300ms ease, stroke 200ms ease' }}
        />
        {/* Tick marks cleanly outside the inner readout zone */}
        {[0, 30, 60, 90, 120, 150, 180, 210, 240, 270, 300, 330].map((deg) => (
          <line
            key={deg}
            x1="48"
            y1="21.5"
            x2="48"
            y2={deg % 90 === 0 ? '26.5' : '24.5'}
            stroke="#594526"
            strokeWidth={deg % 90 === 0 ? '1.8' : '1'}
            transform={`rotate(${deg} 48 56)`}
          />
        ))}
        {/* Smooth sweeping watch hand */}
        <line
          x1="48"
          y1="56"
          x2="48"
          y2="29"
          stroke={isUrgent ? '#A62D2D' : '#7D1E1E'}
          strokeWidth="2.2"
          strokeLinecap="round"
          strokeOpacity="0.82"
          style={{
            transformOrigin: '48px 56px',
            transform: `rotate(${angle}deg)`,
            transition: 'transform 260ms cubic-bezier(0.22, 1, 0.36, 1)',
          }}
        />
        <circle cx="48" cy="56" r="2.8" fill="#594526" />
      </svg>

      {/* Crisp centered readout strictly inside the inner dial face — never overflows rim */}
      <div className="absolute inset-x-0 top-[55%] -translate-y-1/2 flex flex-col items-center justify-center pointer-events-none px-2">
        <span
          className={`font-mono-num text-[10px] sm:text-[12px] font-extrabold leading-none px-1.5 py-[2px] rounded-full bg-[#F9F3E5]/95 shadow-sm border ${
            isUrgent
              ? 'text-[#8C2424] border-[#C94444]/40'
              : 'text-[#1C1712] border-[#9B763A]/25'
          }`}
        >
          {label}
        </span>
        {subLabel && (
          <span className="mt-0.5 text-[7px] font-semibold text-[#594526] leading-none">
            {subLabel}
          </span>
        )}
      </div>
    </div>
  );
}

function PortraitGraphic({
  avatarId,
  avatarUrl,
  username,
}: {
  avatarId: AvatarId;
  avatarUrl?: string | null;
  username: string;
}) {
  const [imgFailed, setImgFailed] = useState(false);
  const imgSrc = resolveAvatarImage(avatarId, avatarUrl);
  useEffect(() => {
    setImgFailed(false);
  }, [imgSrc]);
  if (imgSrc && !imgFailed) {
    return (
      <img
        src={imgSrc}
        alt={username}
        referrerPolicy="no-referrer"
        onError={() => setImgFailed(true)}
        className="w-full h-full object-cover"
      />
    );
  }
  return (
    <svg viewBox="0 0 64 64" className="w-full h-full" aria-hidden="true">
      <defs>
        <radialGradient id={`seat-g-${avatarId}`} cx="50%" cy="35%" r="70%">
          <stop offset="0%" stopColor="#1D6B4C" stopOpacity="0.65" />
          <stop offset="100%" stopColor="#0B100E" />
        </radialGradient>
      </defs>
      <rect width="64" height="64" fill={`url(#seat-g-${avatarId})`} />
      {avatarId === 'lady' ? (
        <>
          <circle cx="32" cy="24" r="10" fill="#C7A66A" fillOpacity="0.88" />
          <path d="M14 58 C14 40, 50 40, 50 58" fill="#C7A66A" fillOpacity="0.72" />
        </>
      ) : avatarId === 'detective' ? (
        <>
          <path d="M16 22 L48 22 L41 13 L23 13 Z" fill="#C7A66A" />
          <rect x="12" y="21" width="40" height="3" rx="1.5" fill="#E2C58D" />
          <circle cx="32" cy="31" r="8" fill="#E9E0CE" fillOpacity="0.85" />
          <path d="M14 59 L22 42 L42 42 L50 59 Z" fill="#C7A66A" fillOpacity="0.7" />
        </>
      ) : (
        <>
          <circle cx="32" cy="24" r="9.5" fill="#E2C58D" fillOpacity="0.85" />
          <path d="M14 59 C16 40, 48 40, 50 59 Z" fill="#C7A66A" fillOpacity="0.75" />
        </>
      )}
    </svg>
  );
}

export function PolaroidSeatCard({
  player,
  isSelf,
  selectable = false,
  selected = false,
  showVotes = false,
  showLobbyStatus = false,
  dense = false,
  onClick,
  onInspectProfile,
}: {
  player: PublicPlayer;
  isSelf: boolean;
  selectable?: boolean;
  selected?: boolean;
  showVotes?: boolean;
  showLobbyStatus?: boolean;
  dense?: boolean;
  onClick?: () => void;
  onInspectProfile?: () => void;
}) {
  const deadStamp =
    player.eliminationReason === 'exiled'
      ? 'haydaldi'
      : player.eliminationReason === 'forfeit'
        ? 'tark etdi'
        : player.eliminationReason === 'killed'
          ? "o'ldirildi"
          : 'chiqdi';

  const tiltDeg = getSeatTiltDeg(player.seatIndex);
  const tiltStyle = {
    '--card-tilt': `${tiltDeg}deg`,
    animationDelay: `${Math.min(player.seatIndex * 45, 420)}ms`,
  } as CSSProperties;

  const stateClasses = selected
    ? 'polaroid-card-selected'
    : player.isSpeaking && player.isAlive
      ? 'polaroid-card-speaking'
      : selectable
        ? 'polaroid-card-interactive polaroid-card-selectable cursor-pointer hover:ring-1 hover:ring-[#E2C58D]'
        : '';

  const cardInner = (
    <div
      data-seat-tilt={tiltDeg}
      style={tiltStyle}
      className={`polaroid-card animate-seat-enter relative ${dense ? 'seat-size-dense' : 'seat-size'} bg-[#F1E7D2] p-[3px] sm:p-1 pb-[2px] rounded-[3px] shrink-0 ${stateClasses} ${
        !player.isAlive ? 'polaroid-card-dead' : ''
      } ${isSelf && player.isAlive && !selected ? 'ring-1 ring-[#E2C58D]/75' : ''}`}
    >
      <div className="relative w-full aspect-square bg-[#121A16] overflow-hidden rounded-[1px]">
        <div className={`w-full h-full transition-all duration-300 ${!player.isAlive ? 'grayscale brightness-50' : ''}`}>
          <PortraitGraphic
            avatarId={player.avatarId}
            avatarUrl={player.avatarUrl}
            username={player.username}
          />
        </div>

        {/* Dead X overlay + stamp + revealed role */}
        {!player.isAlive && (
          <div className="absolute inset-0 flex flex-col items-center justify-center p-0.5">
            <svg viewBox="0 0 64 64" className="absolute inset-0 w-full h-full pointer-events-none" aria-hidden="true">
              <line x1="6" y1="6" x2="58" y2="58" stroke="#1C1712" strokeWidth="4.5" strokeOpacity="0.88" className="animate-draw-x" />
              <line x1="58" y1="6" x2="6" y2="58" stroke="#1C1712" strokeWidth="4.5" strokeOpacity="0.88" className="animate-draw-x" style={{ animationDelay: '110ms' }} />
            </svg>
            <span
              style={{ '--stamp-rot': '-3deg' } as CSSProperties}
              className="animate-stamp-slam relative z-10 px-1 py-0.5 bg-[#EFE5CF] border border-[#1C1712]/35 text-[7px] sm:text-[8px] font-bold text-[#8C2424] shadow-sm leading-none whitespace-nowrap"
            >
              {deadStamp}
            </span>
            {player.revealedRole && (
              <span
                style={{ animationDelay: '160ms' }}
                className="animate-seat-flip relative z-10 mt-0.5 px-1 py-0.5 bg-[#EFE5CF] text-[7px] sm:text-[8px] font-semibold text-[#1C1712] rotate-2 shadow-sm truncate max-w-full leading-none"
              >
                {getRoleName(player.revealedRole)}
              </span>
            )}
          </div>
        )}

        {/* Alive revealed role (only self or fellow mafia) */}
        {player.isAlive && player.revealedRole && (
          <div className="animate-seat-flip absolute bottom-0.5 inset-x-0.5 bg-[#0B100E]/92 border border-[#C7A66A]/60 rounded px-0.5 py-[1px] text-center">
            <span className="block text-[7px] sm:text-[8px] font-semibold text-[#E2C58D] truncate leading-tight">
              {getRoleName(player.revealedRole)}
            </span>
          </div>
        )}

        {/* Green Toza badge (visible strictly to Komissar after a clean check, including spoofed checks) */}
        {player.isAlive && player.verifiedClean && !player.revealedRole && (
          <div
            title="Komissar tekshiruvida toza chiqqan"
            className="animate-vote-pop brass-glint-idle absolute bottom-0.5 inset-x-0.5 bg-[#1D6B4C] border border-[#2EA878] rounded px-0.5 py-[1px] flex items-center justify-center gap-0.5 shadow"
          >
            <Check className="w-2 h-2 text-[#D5FCEB] shrink-0" />
            <span className="text-[7px] sm:text-[8px] font-bold text-[#E9FBF2] truncate leading-tight">
              Toza
            </span>
          </div>
        )}

        {/* Vote counter badge */}
        {showVotes && player.isAlive && player.voteCount > 0 && (
          <div
            key={`vote-${player.voteCount}`}
            className="animate-vote-pop absolute top-0.5 right-0.5 px-1 py-[1px] rounded bg-[#8C2424] text-[#E9E0CE] text-[8px] font-mono-num font-bold flex items-center gap-0.5 shadow"
          >
            <Flame className="w-2 h-2" />
            {player.voteCount}
          </div>
        )}

        {/* Voted indicator */}
        {showVotes && player.isAlive && player.hasVotedDay && !selected && (
          <div
            title="Ovoz berdi"
            className="animate-vote-pop absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-[#1D6B4C] text-[#E9E0CE] flex items-center justify-center shadow"
          >
            <Vote className="w-2 h-2" />
          </div>
        )}

        {/* Speaking / mic activity indicator */}
        {player.isSpeaking && player.isAlive ? (
          <div
            title="Gapirmoqda"
            className="animate-vote-pop absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-[#1D6B4C] text-[#E2C58D] flex items-center justify-center shadow ring-1 ring-[#E2C58D]/80"
          >
            <span aria-hidden="true" className="animate-voice-ring absolute inset-0 rounded-full border border-[#2EA878]" />
            <Mic className="w-2 h-2 relative z-10" />
          </div>
        ) : player.isMicOn && player.isAlive && !selected ? (
          <div
            title="Mikrofon yoniq"
            className="absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-[#121A16]/90 border border-[#2EA878]/70 text-[#2EA878] flex items-center justify-center shadow"
          >
            <Mic className="w-2 h-2" />
          </div>
        ) : null}

        {/* Selection indicator */}
        {selected && (
          <div className="animate-vote-pop absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-[#E2C58D] text-[#0B100E] flex items-center justify-center shadow">
            <CheckCircle2 className="w-2.5 h-2.5" />
          </div>
        )}

        {/* Lobby ready badge */}
        {showLobbyStatus && (player.isReady || player.hasVotedStart) && (
          <div
            title={player.hasVotedStart ? 'Boshlashga ovoz berdi' : 'Tayyor'}
            className="animate-vote-pop absolute top-0.5 left-0.5 w-3.5 h-3.5 rounded-full bg-[#1D6B4C] text-[#E9E0CE] flex items-center justify-center shadow"
          >
            <Check className="w-2 h-2" />
          </div>
        )}

        {/* Host crown */}
        {player.isHost && !(showVotes && player.isAlive && player.voteCount > 0) && (
          <div
            title="Xona egasi"
            className="absolute top-0.5 right-0.5 w-3.5 h-3.5 rounded-full bg-[#E2C58D] text-[#0B100E] flex items-center justify-center shadow"
          >
            <Crown className="w-2 h-2" />
          </div>
        )}
      </div>

      <div className="pt-[2px] px-0.5 text-center">
        <p className={`font-display text-[9px] sm:text-[11px] font-bold italic truncate leading-tight ${player.isVip ? 'text-[#92400E]' : 'text-[#1C1712]'}`}>
          {player.isVip && <span aria-hidden="true" className="mr-0.5">👑</span>}
          {isSelf ? 'Sen' : player.username.replace(/^\[Bot\]\s*/, '')}
        </p>
      </div>
    </div>
  );

  if (selectable && onClick) {
    return (
      <div className="relative shrink-0">
        <button
          type="button"
          onClick={onClick}
          aria-label={`${player.username.replace(/^\[Bot\]\s*/, '')} ni tanlash`}
          className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C58D] rounded bg-transparent border-0 p-0 shrink-0"
        >
          {cardInner}
        </button>
        {onInspectProfile && (
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              onInspectProfile();
            }}
            aria-label={`${player.username.replace(/^\[Bot\]\s*/, '')} profili`}
            title="O‘yinchi ishi"
            className="absolute -bottom-1 -right-1 z-30 w-5 h-5 rounded-full brass-circle-btn flex items-center justify-center shadow hover:scale-110 active:scale-95 transition-transform"
          >
            <User className="w-2.5 h-2.5" />
          </button>
        )}
      </div>
    );
  }

  if (onInspectProfile) {
    return (
      <button
        type="button"
        onClick={onInspectProfile}
        aria-label={`${player.username.replace(/^\[Bot\]\s*/, '')} profili`}
        className="text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C58D] rounded bg-transparent border-0 p-0 shrink-0 cursor-pointer"
      >
        {cardInner}
      </button>
    );
  }

  return cardInner;
}

export function EmptySeatOutline({
  seatNumber,
  dense = false,
}: {
  seatNumber: number;
  dense?: boolean;
}) {
  const tiltDeg = getSeatTiltDeg(seatNumber - 1);
  return (
    <div
      style={{
        '--card-tilt': `${tiltDeg}deg`,
        animationDelay: `${Math.min((seatNumber - 1) * 35, 360)}ms`,
      } as CSSProperties}
      className={`polaroid-card animate-seat-enter ${dense ? 'seat-size-dense' : 'seat-size'} aspect-[1/1.16] rounded-[4px] border border-dashed border-[#C7A66A]/22 bg-[#0B100E]/38 flex flex-col items-center justify-center text-center select-none shrink-0 shadow-none`}
    >
      <span className="text-[9px] font-mono-num text-[#B8C0B4]/90">#{seatNumber}</span>
    </div>
  );
}

export function FeltPerimeterBoard({
  topSeats,
  rightSeats,
  bottomSeats,
  leftSeats,
  badgeText,
  subBadgeText,
  topRightActions,
  nightLighting = false,
  dayLighting = false,
  themeId,
  centerContent,
  dense = false,
}: {
  topSeats: ReactNode[];
  rightSeats: ReactNode[];
  bottomSeats: ReactNode[];
  leftSeats: ReactNode[];
  badgeText: string;
  subBadgeText?: string;
  topRightActions?: ReactNode;
  nightLighting?: boolean;
  dayLighting?: boolean;
  themeId?: TableThemeId | null;
  centerContent: ReactNode;
  dense?: boolean;
}) {
  const theme = getTableTheme(themeId);
  return (
    <section
      className={`relative felt-board ${theme.cssClass} ${
        nightLighting ? 'felt-board-night' : dayLighting ? 'felt-board-day' : ''
      } rounded-2xl p-2 sm:p-3 lg:p-4 flex-1 min-h-0 flex flex-col justify-between overflow-hidden`}
    >
      {/* Ambient overhead breathing lamp light */}
      <div
        aria-hidden="true"
        className={`animate-felt-ambient pointer-events-none absolute inset-0 ${
          nightLighting
            ? 'bg-[radial-gradient(circle_at_50%_30%,rgba(148,185,220,0.09)_0%,transparent_58%)]'
            : 'bg-[radial-gradient(circle_at_50%_35%,rgba(235,200,130,0.12)_0%,transparent_56%)]'
        }`}
      />
      {/* Corner antique brass rivets */}
      <span aria-hidden="true" className="pointer-events-none absolute top-2 left-2 w-1.5 h-1.5 rounded-full bg-[#E2C58D]/40" />
      <span aria-hidden="true" className="pointer-events-none absolute top-2 right-2 w-1.5 h-1.5 rounded-full bg-[#E2C58D]/40" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-2 left-2 w-1.5 h-1.5 rounded-full bg-[#E2C58D]/40" />
      <span aria-hidden="true" className="pointer-events-none absolute bottom-2 right-2 w-1.5 h-1.5 rounded-full bg-[#E2C58D]/40" />
      {/* Top-left Antique Brass Plaque + optional compact actions */}
      <div className="flex items-start justify-between gap-2 z-10 shrink-0 mb-1 sm:mb-1.5">
        <div className="brass-plaque inline-flex items-center gap-2 px-2.5 py-1 rounded-[4px] leading-tight min-w-0">
          <span className="w-1 h-1 rounded-full bg-[#5C4524]/70 shrink-0" aria-hidden="true" />
          <div className="flex items-center gap-1.5 sm:flex-col sm:items-center sm:gap-0.5 min-w-0">
            <span className="font-display text-[11px] sm:text-xs font-bold leading-none truncate">
              {badgeText}
            </span>
            {subBadgeText && (
              <span className="font-mono-num text-[9px] sm:text-[10px] font-semibold text-[#3C2B14] leading-none truncate">
                {subBadgeText}
              </span>
            )}
          </div>
          <span className="w-1 h-1 rounded-full bg-[#5C4524]/70 shrink-0" aria-hidden="true" />
        </div>
        {topRightActions && (
          <div className="flex items-center gap-1 shrink-0">{topRightActions}</div>
        )}
      </div>

      {/* Top row */}
      {topSeats.length > 0 && (
        <div
          className={`flex items-center justify-center ${
            dense ? 'gap-1.5 sm:gap-2.5' : 'gap-2 sm:gap-3.5'
          } shrink-0 z-10 py-0.5`}
        >
          {topSeats}
        </div>
      )}

      {/* Middle band: Left seats | Center scene & timer | Right seats */}
      <div className="flex-1 min-h-0 flex items-center justify-between gap-1 sm:gap-2.5 lg:gap-4 my-1">
        <div
          className={`flex flex-col items-center justify-center ${
            dense ? 'gap-1.5 sm:gap-2' : 'gap-2 sm:gap-3'
          } shrink-0 z-10`}
        >
          {leftSeats}
        </div>

        <div className="flex-1 min-w-0 h-full min-h-0 flex flex-col items-center justify-center z-10">
          {centerContent}
        </div>

        <div
          className={`flex flex-col items-center justify-center ${
            dense ? 'gap-1.5 sm:gap-2' : 'gap-2 sm:gap-3'
          } shrink-0 z-10`}
        >
          {rightSeats}
        </div>
      </div>

      {/* Bottom row */}
      {bottomSeats.length > 0 && (
        <div
          className={`flex items-center justify-center ${
            dense ? 'gap-1.5 sm:gap-2.5' : 'gap-2 sm:gap-3.5'
          } shrink-0 z-10 py-0.5`}
        >
          {bottomSeats}
        </div>
      )}
    </section>
  );
}
