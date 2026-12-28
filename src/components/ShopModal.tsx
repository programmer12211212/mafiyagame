import { useEffect } from 'react';
import type { UserProfile } from '../game/types';
import { KlubDokoniPanel } from './ShopView';

export function ShopModal({
  open,
  user,
  onUserUpdated,
  onClose,
  initialTab = 'items',
}: {
  open: boolean;
  user: UserProfile;
  onUserUpdated: (user: UserProfile) => void;
  onClose: () => void;
  initialTab?: 'items' | 'themes' | 'hearts';
}) {
  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label="Klub do‘koni"
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-3 sm:p-5 bg-black/78 backdrop-blur-xs"
      onClick={onClose}
    >
      <div
        className="animate-modal-enter w-full max-w-xl max-h-[92dvh] overflow-y-auto noir-scrollbar rounded-[24px]"
        onClick={(e) => e.stopPropagation()}
      >
        <KlubDokoniPanel
          user={user}
          onUserUpdated={onUserUpdated}
          onClose={onClose}
          initialTab={initialTab}
          showPurchaseHistory={false}
        />
      </div>
    </div>
  );
}
