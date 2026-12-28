import { useEffect } from 'react';
import { Award, Sparkles, X } from 'lucide-react';
import type { LevelUpPayload } from '../game/types';

export function LevelUpModal({
  payload,
  onClose,
}: {
  payload: LevelUpPayload | null;
  onClose: () => void;
}) {
  useEffect(() => {
    if (!payload) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [payload, onClose]);

  if (!payload) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Yangi daraja"
      className="animate-backdrop-in fixed inset-0 z-[70] flex items-center justify-center p-4 bg-black/80 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="animate-level-up-pop relative w-full max-w-md overflow-hidden rounded-3xl border border-[#38BDF8]/55 bg-[radial-gradient(ellipse_at_50%_0%,rgba(56,189,248,0.28),transparent_58%),radial-gradient(ellipse_at_80%_90%,rgba(147,51,234,0.26),transparent_60%),linear-gradient(180deg,#0E1624_0%,#0B100E_100%)] p-6 sm:p-7 text-center shadow-[0_24px_70px_rgba(0,0,0,0.85),0_0_40px_rgba(56,189,248,0.24)]"
      >
        <div aria-hidden="true" className="pointer-events-none absolute inset-x-0 top-10 flex justify-around opacity-70">
          <span className="animate-level-sparkle text-lg" style={{ animationDelay: '0ms' }}>✨</span>
          <span className="animate-level-sparkle text-xl" style={{ animationDelay: '350ms' }}>⭐</span>
          <span className="animate-level-sparkle text-lg" style={{ animationDelay: '700ms' }}>💎</span>
          <span className="animate-level-sparkle text-xl" style={{ animationDelay: '1050ms' }}>✨</span>
        </div>

        <button
          type="button"
          onClick={onClose}
          aria-label="Yopish"
          className="absolute top-3.5 right-3.5 w-8 h-8 rounded-full border border-white/15 bg-black/40 text-[#E9E0CE] hover:border-[#38BDF8] flex items-center justify-center transition-colors"
        >
          <X className="w-4 h-4" />
        </button>

        <div className="relative z-10 space-y-4">
          <div className="mx-auto w-20 h-20 rounded-2xl border border-[#38BDF8]/65 bg-gradient-to-br from-[#2563EB]/40 via-[#9333EA]/35 to-[#0B100E] flex items-center justify-center shadow-[0_0_28px_rgba(56,189,248,0.45)]">
            <span className="text-4xl" aria-hidden="true">
              {payload.badgeIcon || '🛡️'}
            </span>
          </div>

          <div className="space-y-1">
            <p className="inline-flex items-center gap-1.5 text-[11px] font-bold uppercase tracking-[0.2em] text-[#7DD3FC]">
              <Sparkles className="w-3.5 h-3.5" />
              Yangi daraja!
            </p>
            <h2 className="font-display text-3xl sm:text-4xl font-bold text-[#E2C58D]">
              Daraja {payload.oldLevel} → {payload.newLevel}
            </h2>
            <p className="text-base font-semibold text-[#F1F5F9]">
              {payload.newTitle}
            </p>
          </div>

          <div className="inline-flex items-center gap-2 rounded-xl border border-[#38BDF8]/35 bg-[#0A1322]/90 px-4 py-2 font-mono-num text-xs">
            <Award className="w-4 h-4 text-[#38BDF8]" />
            <span className="text-[#7DD3FC] font-bold">+{payload.expGained} EXP</span>
            <span className="text-[#94A3B8]">·</span>
            <span className="text-[#E9E0CE]">Jami {payload.totalExp} EXP</span>
          </div>

          {payload.unlockedCosmetics.length > 0 && (
            <div className="rounded-xl border border-[#9333EA]/45 bg-[#1B102E]/75 p-3 text-left space-y-1.5">
              <p className="text-[11px] font-bold uppercase tracking-wider text-[#D8B4FE]">
                Yangi ochilgan bezaklar
              </p>
              <ul className="space-y-1 text-xs text-[#F1F5F9]">
                {payload.unlockedCosmetics.map((item) => (
                  <li key={item.id} className="flex items-center justify-between gap-2">
                    <span className="truncate font-medium">{item.name}</span>
                    <span className="text-[10px] text-[#C4B5FD] uppercase shrink-0">
                      {item.category}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          )}

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-xl bg-gradient-to-r from-[#2563EB] via-[#38BDF8] to-[#9333EA] text-white font-semibold text-sm shadow-[0_10px_24px_rgba(37,99,235,0.38)] hover:brightness-110 active:scale-[0.985] transition-all"
          >
            Ajoyib!
          </button>
        </div>
      </div>
    </div>
  );
}
