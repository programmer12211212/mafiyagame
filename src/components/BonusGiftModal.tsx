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
          <div className="mx-auto w-16 h-16 rounded-2xl border border-[#E6C785]/45 bg-gradient-to-br from-[#233329] to-[#0E1713] flex items-center justify-center shadow-lg">
            <Gift className="w-8 h-8 text-[#E6C785] animate-emblem-float" />
          </div>

          <div className="space-y-2">
            <p className="font-display text-2xl font-bold text-[#E6C785]">{gift.bonusTitle}!</p>
            {gift.message && (
              <p className="text-xs text-[#F3F4F6]/90 leading-relaxed whitespace-pre-line bg-[#090B10]/70 border border-[#D5AF65]/20 rounded-xl px-3.5 py-2.5">
                {gift.message}
              </p>
            )}
          </div>

          <div className="rounded-xl border border-[#D5AF65]/40 bg-[#1B202B]/85 px-4 py-3 flex items-center justify-center gap-2">
            <span className="text-sm text-[#F3F4F6]">Hisobingizga</span>
            <span className="inline-flex items-center gap-1 font-mono-num text-lg font-bold text-[#E6C785]">
              {gift.amount} 🚬
            </span>
            <span className="text-sm text-[#F3F4F6]">qo‘shildi.</span>
          </div>

          <p className="text-xs text-[#9299A6]">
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
