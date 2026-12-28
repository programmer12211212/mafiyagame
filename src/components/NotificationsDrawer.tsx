import { Bell, CheckCheck } from 'lucide-react';
import type { AppNotification } from '../game/types';
import { ModalDialog } from './UiPrimitives';

export function NotificationsDrawer({
  open,
  notifications,
  onClose,
  onMarkRead,
  onMarkAllRead,
}: {
  open: boolean;
  notifications: AppNotification[];
  onClose: () => void;
  onMarkRead: (id: string) => void;
  onMarkAllRead: () => void;
}) {
  const unreadCount = notifications.filter((n) => !n.isRead).length;

  return (
    <ModalDialog open={open} title="Bildirishnomalar" onClose={onClose}>
      <div className="flex items-center justify-between text-xs text-[#9A9F96]">
        <span>
          {unreadCount > 0 ? `${unreadCount} ta o‘qilmagan xabar` : 'Barcha xabarlar o‘qilgan'}
        </span>
        {unreadCount > 0 && (
          <button
            type="button"
            onClick={onMarkAllRead}
            className="inline-flex items-center gap-1 text-[#E2C58D] hover:underline"
          >
            <CheckCheck className="w-3.5 h-3.5" />
            Hammasini o‘qish
          </button>
        )}
      </div>

      <div className="max-h-[55vh] overflow-y-auto space-y-2.5 noir-scrollbar pr-1">
        {notifications.length === 0 ? (
          <div className="py-8 text-center space-y-2 text-xs text-[#9A9F96]">
            <Bell className="w-6 h-6 mx-auto text-[#C7A66A]/60" />
            <p>Hozircha bildirishnomalar yo‘q.</p>
          </div>
        ) : (
          notifications.map((item, idx) => (
            <button
              key={item.id}
              type="button"
              onClick={() => !item.isRead && onMarkRead(item.id)}
              style={{ animationDelay: `${Math.min(idx * 40, 240)}ms` }}
              className={`animate-card-rise w-full text-left rounded-xl border p-3 transition-all hover:translate-x-0.5 active:scale-[0.99] ${
                item.isRead
                  ? 'border-[#C7A66A]/15 bg-[#0B100E]/60 opacity-80'
                  : item.title.startsWith('🎁')
                    ? 'border-[#E2C58D]/70 bg-gradient-to-br from-[#233329] to-[#131C17] hover:border-[#E2C58D]'
                    : 'border-[#C7A66A]/45 bg-[#18231D] hover:border-[#E2C58D]'
              }`}
            >
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-[#E2C58D]">{item.title}</p>
                {!item.isRead && (
                  <span className="w-2 h-2 rounded-full bg-[#1D6B4C] ring-2 ring-[#E2C58D]/40 shrink-0" />
                )}
              </div>
              <p className="text-xs text-[#E9E0CE]/85 mt-1 leading-relaxed whitespace-pre-line">
                {item.body}
              </p>
              <p className="text-[10px] text-[#9A9F96] mt-1.5 font-mono-num">
                {new Date(item.createdAt).toLocaleString('uz-UZ')}
              </p>
            </button>
          ))
        )}
      </div>
    </ModalDialog>
  );
}
