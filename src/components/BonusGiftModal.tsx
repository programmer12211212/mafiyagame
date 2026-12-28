import { Gift } from 'lucide-react';
import type { BonusReceivedPayload } from '../game/types';
import { ModalDialog } from './UiPrimitives';

export function BonusGiftModal({
  gift,
  onClose,
}: {
  gift: BonusReceivedPayload | null;
  onClose: () => void;
}) {
  return (
    <ModalDialog open={Boolean(gift)} title="🎁 Sizga sovg‘a bor!" onClose={onClose}>
      {gift && (
        <div className="space-y-4 text-center">
          <div className="mx-auto w-16 h-16 rounded-2xl border border-[#E2C58D]/45 bg-gradient-to-br from-[#233329] to-[#0E1713] flex items-center justify-center shadow-lg">
            <Gift className="w-8 h-8 text-[#E2C58D] animate-emblem-float" />
          </div>

          <div className="space-y-2">
            <p className="font-display text-2xl font-bold text-[#E2C58D]">{gift.bonusTitle}!</p>
            {gift.message && (
              <p className="text-xs text-[#E9E0CE]/90 leading-relaxed whitespace-pre-line bg-[#0B100E]/70 border border-[#C7A66A]/20 rounded-xl px-3.5 py-2.5">
                {gift.message}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[#C7A66A]/40 bg-[#18231D]/85 px-4 py-3 flex items-center justify-center gap-2">
            <span className="text-sm text-[#E9E0CE]">Hisobingizga</span>
            <span className="inline-flex items-center gap-1 font-mono-num text-lg font-bold text-[#E2C58D]">
              {gift.amount} 🚬
            </span>
            <span className="text-sm text-[#E9E0CE]">qo‘shildi.</span>
          </div>

          <p className="text-xs text-[#9A9F96]">
            O‘yinni davom ettiring va maroqli vaqt o‘tkazing!
          </p>

          <button
            type="button"
            onClick={onClose}
            className="w-full py-2.5 px-4 rounded-xl brass-btn brass-sheen font-semibold text-sm"
          >
            Qabul qilish va davom etish
          </button>
        </div>
      )}
    </ModalDialog>
  );
}
