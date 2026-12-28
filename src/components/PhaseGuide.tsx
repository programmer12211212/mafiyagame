import { Moon, Sunrise, MessagesSquare, Vote, Scale, Flag, Hourglass, Eye } from 'lucide-react';
import type { GamePhase } from '../game/types';

const PHASES = {
  lobby: { Icon: Hourglass, name: 'Yig‘ilish', tone: '#9299A6', text: 'O‘yinchilar to‘planishini kuting' },
  countdown: { Icon: Hourglass, name: 'Boshlanmoqda', tone: '#D5AF65', text: 'O‘yin boshlanishiga tayyorlaning' },
  night: { Icon: Moon, name: 'Tun', tone: '#8EA2D6', text: 'Shahar uxlayapti. Tong otishini kuting' },
  morning: { Icon: Sunrise, name: 'Tong', tone: '#D5AF65', text: 'Tun natijalarini ko‘ring' },
  discussion: { Icon: MessagesSquare, name: 'Muhokama', tone: '#F3F4F6', text: 'Gumonlaringizni ayting' },
  voting: { Icon: Vote, name: 'Ovoz berish', tone: '#E5636C', text: 'Gumondor kartasini bosing' },
  confirm: { Icon: Scale, name: 'Hukm', tone: '#E5636C', text: 'Ha yoki yo‘q deb ovoz bering' },
  ended: { Icon: Flag, name: 'O‘yin tugadi', tone: '#D5AF65', text: 'Natijalarni ko‘ring' },
} as const;

export function PhaseGuide({
  phase,
  isAlive,
  isSpectator,
  canActNight,
  hasVoted,
}: {
  phase: GamePhase;
  isAlive: boolean;
  isSpectator: boolean;
  canActNight: boolean;
  hasVoted: boolean;
}) {
  const current = PHASES[phase];
  const watching = isSpectator || !isAlive;
  const Icon = watching && phase !== 'ended' ? Eye : current.Icon;

  let text: string = current.text;
  if (watching && phase !== 'ended') {
    text = isSpectator ? 'Siz tomoshabinsiz' : 'Siz o‘yindan chiqdingiz. Kuzatishingiz mumkin';
  } else if (phase === 'night' && canActNight) {
    text = 'Rolingiz harakati: nishon kartasini tanlang';
  } else if (phase === 'voting' && hasVoted) {
    text = 'Ovozingiz qabul qilindi';
  }

  return (
    <div
      role="status"
      className="shrink-0 flex items-center gap-2 bg-[#101827] border-l-4 px-3 py-1.5 rounded-md"
      style={{ borderColor: current.tone }}
    >
      <Icon className="w-4 h-4 shrink-0" style={{ color: current.tone }} />
      <span className="font-display text-sm font-bold shrink-0" style={{ color: current.tone }}>
        {current.name}
      </span>
      <span className="text-xs leading-snug text-[#F3F4F6]">{text}</span>
    </div>
  );
}
