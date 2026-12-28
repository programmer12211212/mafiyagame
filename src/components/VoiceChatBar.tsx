import { Mic, MicOff, Lock, Wifi, WifiOff } from 'lucide-react';
import type { VoiceConnectionStatus } from '../utils/voiceManager';

export function VoiceChatBar({
  allowed,
  lockReason,
  micOn,
  speaking,
  level,
  status,
  statusMessage,
  activeSpeakersCount,
  onToggleMic,
}: {
  allowed: boolean;
  lockReason: string;
  micOn: boolean;
  speaking: boolean;
  level: number;
  status: VoiceConnectionStatus;
  statusMessage: string | null;
  activeSpeakersCount: number;
  onToggleMic: () => void;
}) {
  const barHeights = [0.45, 0.72, 1.0, 0.78, 0.5];
  const isError = status === 'permission-denied' || status === 'unavailable' || status === 'error';

  const label = !allowed
    ? lockReason
    : statusMessage ||
      (micOn
        ? speaking
          ? 'Gapiryapsiz...'
          : 'Mikrofon yoniq'
        : 'Mikrofon o‘chiq');

  return (
    <div className="flex items-center gap-2 min-w-0 shrink-0">
      <button
        type="button"
        onClick={onToggleMic}
        disabled={!allowed}
        aria-label={micOn ? 'Mikrofonni o‘chirish' : 'Mikrofonni yoqish'}
        title={label}
        className={`relative w-9 h-9 sm:w-10 sm:h-10 rounded-full flex items-center justify-center border transition-all active:scale-95 shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C785] disabled:opacity-45 disabled:cursor-not-allowed ${
          !allowed
            ? 'bg-[#101827] border-[#D5AF65]/25 text-[#9299A6]'
            : micOn
              ? speaking
                ? 'bg-[#2B3B5C] border-[#E6C785] text-[#F3F4F6] shadow-[0_0_16px_rgba(46,168,120,0.75)]'
                : 'bg-[#2B3B5C]/85 border-[#2EA878] text-[#F3F4F6] shadow-[0_0_10px_rgba(46,168,120,0.45)]'
              : 'bg-[#2A1010]/85 border-[#B93838]/65 text-[#FCA5A5] hover:bg-[#B52B35]/55'
        }`}
      >
        {allowed && micOn && speaking && (
          <span
            aria-hidden="true"
            className="animate-voice-ring pointer-events-none absolute inset-0 rounded-full border-2 border-[#2EA878]"
          />
        )}
        {!allowed ? (
          <Lock className="w-3.5 h-3.5 sm:w-4 sm:h-4 relative z-10" />
        ) : micOn ? (
          <Mic className="w-3.5 h-3.5 sm:w-4 sm:h-4 relative z-10" />
        ) : (
          <MicOff className="w-3.5 h-3.5 sm:w-4 sm:h-4 relative z-10" />
        )}
      </button>

      <div className="hidden min-[380px]:flex flex-col min-w-0 max-w-[140px] sm:max-w-[190px]">
        <div className="flex items-center gap-1.5 leading-none">
          {allowed && micOn ? (
            <div className="flex items-end gap-[2px] h-3 shrink-0" aria-hidden="true">
              {barHeights.map((mult, idx) => {
                const scale = Math.max(0.2, Math.min(1, level * mult * 1.45 + 0.15));
                return (
                  <span
                    key={idx}
                    style={{ transform: `scaleY(${speaking ? scale : 0.2})` }}
                    className="w-[2.5px] h-3 rounded-full bg-[#2EA878] origin-bottom transition-transform duration-75"
                  />
                );
              })}
            </div>
          ) : isError ? (
            <WifiOff className="w-3 h-3 text-[#FCA5A5] shrink-0" aria-hidden="true" />
          ) : allowed ? (
            <Wifi className="w-3 h-3 text-[#2EA878] shrink-0" aria-hidden="true" />
          ) : null}
          <span
            className={`text-[10px] font-semibold truncate ${
              isError
                ? 'text-[#FCA5A5]'
                : !allowed
                  ? 'text-[#9299A6]'
                  : micOn
                    ? 'text-[#E6C785]'
                    : 'text-[#F3F4F6]/85'
            }`}
          >
            {!allowed ? 'Ovoz yopiq' : micOn ? (speaking ? 'Gapiryapsiz' : 'Ovoz yoniq') : 'Ovoz o‘chiq'}
          </span>
        </div>
        <p className="text-[9px] text-[#9299A6] truncate leading-tight mt-0.5">
          {activeSpeakersCount > 0 && allowed ? `${activeSpeakersCount} gapirmoqda` : label}
        </p>
      </div>
    </div>
  );
}
