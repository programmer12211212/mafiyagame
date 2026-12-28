import { createContext, useCallback, useContext, useEffect, useState, type ReactNode } from 'react';
import { AlertTriangle, CheckCircle2, Info, X } from 'lucide-react';

type ToastTone = 'success' | 'error' | 'info';

interface ToastItem {
  id: string;
  tone: ToastTone;
  message: string;
}

interface ToastContextValue {
  pushToast: (message: string, tone?: ToastTone) => void;
}

const ToastContext = createContext<ToastContextValue>({
  pushToast: () => {},
});

export function ToastProvider({ children }: { children: ReactNode }) {
  const [toasts, setToasts] = useState<ToastItem[]>([]);

  const pushToast = useCallback((message: string, tone: ToastTone = 'info') => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { id, tone, message }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, 4200);
  }, []);

  const dismiss = (id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  };

  return (
    <ToastContext.Provider value={{ pushToast }}>
      {children}
      <div
        aria-live="polite"
        className="fixed top-20 right-4 z-50 flex flex-col gap-2 w-[calc(100vw-2rem)] max-w-sm pointer-events-none"
      >
        {toasts.map((t) => (
          <div
            key={t.id}
            role={t.tone === 'error' ? 'alert' : 'status'}
            className={`pointer-events-auto animate-toast-in rounded-xl border px-3.5 py-2.5 shadow-2xl flex items-start gap-2.5 text-xs ${
              t.tone === 'error'
                ? 'bg-[#240D0D] border-[#B93838]/75 text-[#FCE7E7]'
                : t.tone === 'success'
                  ? 'bg-[#0E241B] border-[#2EA878]/70 text-[#E6F7EF]'
                  : 'bg-[#121B16] border-[#C7A66A]/60 text-[#E9E0CE]'
            }`}
          >
            {t.tone === 'error' ? (
              <AlertTriangle className="w-4 h-4 text-[#F87171] shrink-0 mt-0.5" />
            ) : t.tone === 'success' ? (
              <CheckCircle2 className="w-4 h-4 text-[#2EA878] shrink-0 mt-0.5" />
            ) : (
              <Info className="w-4 h-4 text-[#E2C58D] shrink-0 mt-0.5" />
            )}
            <span className="flex-1 leading-relaxed">{t.message}</span>
            <button
              type="button"
              onClick={() => dismiss(t.id)}
              aria-label="Yopish"
              className="text-[#9A9F96] hover:text-[#E9E0CE] shrink-0"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        ))}
      </div>
    </ToastContext.Provider>
  );
}

export function useToast() {
  return useContext(ToastContext);
}

export function ModalDialog({
  open,
  title,
  onClose,
  children,
}: {
  open: boolean;
  title: string;
  onClose: () => void;
  children: ReactNode;
}) {
  useEffect(() => {
    if (!open) return;
    const handleKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', handleKey);
    return () => window.removeEventListener('keydown', handleKey);
  }, [open, onClose]);

  if (!open) return null;

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="animate-backdrop-in fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/75 backdrop-blur-sm"
      onClick={onClose}
    >
      <div
        className="animate-modal-enter w-full max-w-md rounded-2xl border border-[#C7A66A]/40 bg-[#121A16] p-5 sm:p-6 shadow-2xl space-y-4"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center justify-between gap-3 border-b border-[#C7A66A]/15 pb-3">
          <h2 className="font-display text-xl sm:text-2xl font-bold text-[#E2C58D]">{title}</h2>
          <button
            type="button"
            onClick={onClose}
            aria-label="Yopish"
            className="p-1.5 rounded-lg text-[#9A9F96] hover:text-[#E9E0CE] hover:bg-[#18231D]"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

export function SkeletonBlock({ className = '' }: { className?: string }) {
  return <div className={`animate-pulse rounded-lg bg-[#18231D] ${className}`} />;
}
