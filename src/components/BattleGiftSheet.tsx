import { useEffect } from 'react';
import { Send, ShoppingBag, X } from 'lucide-react';
import { formatGiftEffectShort, MYSTERY_BOX_OUTCOMES } from '../battle/giftRules';
import type { BattlePlayerInfo, GiftCatalogItem } from '../game/types';

export function BattleGiftSheet({
  open,
  gift,
  targetPlayer,
  userHearts,
  sending,
  onClose,
  onConfirmSend,
  onGoToShop,
}: {
  open: boolean;
  gift: GiftCatalogItem | null;
  targetPlayer: BattlePlayerInfo | null;
  userHearts: number;
  sending: boolean;
  onClose: () => void;
  onConfirmSend: () => void;
  onGoToShop: () => void;
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !sending) onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, sending, onClose]);

  if (!open || !gift || !targetPlayer) return null;

  const canAfford = userHearts >= gift.heartPrice;
  const categoryLabel = gift.category === 'premium' ? 'Premium bo‘lim' : 'Oddiy bo‘lim';
  const effectText = formatGiftEffectShort(gift);
  const affectsOpponent =
    gift.effectType === 'freeze_half_10s' || gift.effectType === 'bomb_minus_5pct';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#04060A]/80 p-0 sm:p-4"
      role="dialog"
      aria-modal="true"
      aria-labelledby="battle-gift-sheet-title"
      onClick={() => {
        if (!sending) onClose();
      }}
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md noir-leather-panel rounded-t-md sm:rounded-md p-5 pb-[calc(1.25rem+var(--app-safe-bottom,0px))] space-y-4 text-[#E5DAC3]"
      >
        <div className="flex items-start justify-between gap-3 border-b border-[#C49E5C]/25 pb-3.5">
          <div className="flex items-center gap-3 min-w-0">
            {gift.image ? (
              <img
                src={gift.image}
                alt={gift.name}
                referrerPolicy="no-referrer"
                className="w-14 h-14 object-contain bg-[#0A0E14] p-1.5 border border-[#C49E5C]/30 shrink-0"
              />
            ) : (
              <span className="w-14 h-14 bg-[#0A0E14] border border-[#C49E5C]/30 flex items-center justify-center shrink-0 text-3xl leading-none">
                {gift.icon || '🎁'}
              </span>
            )}
            <div className="min-w-0">
              <p className="text-[11px] text-[#C49E5C] font-medium">
                {categoryLabel} · {effectText}
              </p>
              <h3
                id="battle-gift-sheet-title"
                className="font-display text-2xl font-bold text-[#F0E6D2] truncate leading-tight"
              >
                {gift.icon} {gift.name}
              </h3>
              <p className="text-xs text-[#A89B86] line-clamp-2 mt-0.5">{gift.description}</p>
            </div>
          </div>

          <button
            type="button"
            disabled={sending}
            onClick={onClose}
            aria-label="Yopish"
            className="min-w-[44px] min-h-[44px] flex items-center justify-center border border-[#C49E5C]/25 text-[#B8AA96] hover:text-[#F0E6D2] hover:border-[#C49E5C]/55 transition-colors"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="divide-y divide-[#C49E5C]/15 text-xs">
          <div className="py-2 flex items-center justify-between gap-2">
            <span className="text-[#A89B86]">Kimga yuboriladi</span>
            <span className="font-semibold text-[#F0E6D2] truncate">
              {targetPlayer.displayName}{' '}
              <span className="text-[#A89B86] font-normal">@{targetPlayer.username}</span>
            </span>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <span className="text-[#A89B86]">Narxi va ta’siri</span>
            <span className="font-mono-num font-bold text-[#E5C17A] inline-flex items-center gap-1.5">
              {gift.heartPrice.toLocaleString('uz-UZ')} tanga <span aria-hidden="true">🚬</span>
              <span className="text-[#A89B86] font-normal">· {effectText}</span>
            </span>
          </div>
          <div className="py-2 flex items-center justify-between gap-2">
            <span className="text-[#A89B86]">Sizning balansingiz</span>
            <span
              className={`font-mono-num font-bold inline-flex items-center gap-1 ${
                canAfford ? 'text-[#E5DAC3]' : 'text-[#D6686C]'
              }`}
            >
              {userHearts.toLocaleString('uz-UZ')} <span aria-hidden="true">🚬</span>
            </span>
          </div>
        </div>

        {affectsOpponent && (
          <p className="text-[11px] text-[#C8DDF0] border border-[#89A8C4]/30 bg-[#0D1724] px-3 py-2">
            Bu hujum <strong>{targetPlayer.displayName}</strong> foydasiga ishlaydi va uning raqibiga ta’sir qiladi (raqibda 🛡 Qalqon bo‘lsa, hujum to‘siladi).
          </p>
        )}

        {gift.effectType === 'mystery_box' && (
          <div className="border border-[#C49E5C]/30 bg-[#0A0E14] p-3 space-y-1.5">
            <p className="text-[11px] font-semibold text-[#E5C17A]">
              🎁 Sirli quti ehtimollari (ochiq jadval):
            </p>
            <div className="divide-y divide-[#C49E5C]/12 text-[11px]">
              {MYSTERY_BOX_OUTCOMES.map((o) => (
                <div key={o.id} className="py-1 flex items-center justify-between gap-2">
                  <span className="text-[#E5DAC3]">{o.label}</span>
                  <span className="font-mono-num font-bold text-[#E5C17A]">{o.probabilityPct}%</span>
                </div>
              ))}
            </div>
          </div>
        )}

        {!canAfford ? (
          <div className="space-y-2.5 pt-1">
            <p className="text-xs font-semibold text-[#D6686C] text-center">
              Tanga yetarli emas! Yana {(gift.heartPrice - userHearts).toLocaleString('uz-UZ')} 🚬 kerak.
            </p>
            <button
              type="button"
              onClick={onGoToShop}
              className="w-full min-h-[46px] noir-brass-cta rounded-sm font-bold text-sm inline-flex items-center justify-center gap-2"
            >
              <ShoppingBag className="w-4 h-4" />
              Do‘kondan balans to‘ldirish
            </button>
          </div>
        ) : (
          <button
            type="button"
            disabled={sending}
            onClick={onConfirmSend}
            className="w-full min-h-[48px] noir-crimson-cta rounded-sm font-bold text-sm inline-flex items-center justify-center gap-2 disabled:opacity-55"
          >
            {sending ? (
              <span>Yuborilmoqda...</span>
            ) : (
              <>
                <Send className="w-4 h-4" />
                Yuborish · {gift.heartPrice.toLocaleString('uz-UZ')} 🚬
              </>
            )}
          </button>
        )}
      </div>
    </div>
  );
}
