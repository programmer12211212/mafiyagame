import { Bell, LogOut, Trophy } from 'lucide-react';
import type { UserProfile } from '../game/types';

export type AppTab = 'rooms' | 'battle' | 'vip' | 'shop' | 'rules' | 'profile' | 'settings' | 'admin';

export function HeaderBar({
  user,
  activeTab,
  unreadNotifications,
  onOpenNotifications,
  onOpenWallOfFame,
  onSelectTab,
  onLogout,
  inRoom,
  battleEnabled = true,
  liveBattleCount = 0,
}: {
  user: UserProfile;
  activeTab: AppTab;
  unreadNotifications: number;
  onOpenNotifications: () => void;
  onOpenWallOfFame?: () => void;
  onSelectTab: (tab: AppTab) => void;
  onLogout: () => void;
  inRoom: boolean;
  battleEnabled?: boolean;
  liveBattleCount?: number;
}) {
  if (inRoom) {
    return null;
  }

  const navItems: Array<{ id: AppTab; label: string; mobileLabel?: string; badge?: number }> = [
    { id: 'rooms', label: 'Xonalar' },
    ...(battleEnabled
      ? [
          {
            id: 'battle' as AppTab,
            label: '⚔️ Battle',
            mobileLabel: 'Battle',
            badge: liveBattleCount > 0 ? liveBattleCount : undefined,
          },
        ]
      : []),
    { id: 'vip', label: '👑 VIP', mobileLabel: 'VIP' },
    { id: 'shop', label: 'Do‘kon' },
    { id: 'rules', label: 'Qoidalar' },
    { id: 'profile', label: 'Profil' },
    { id: 'settings', label: 'Sozlamalar' },
  ];
  if (user.role === 'admin') {
    navItems.push({ id: 'admin', label: 'Admin' });
  }

  return (
    <header className="sticky top-0 z-30 border-b border-[#C7A66A]/25 bg-[#0B100E]/95 backdrop-blur-md px-3 sm:px-8 pb-2.5 sm:pb-3 pt-[calc(0.625rem+var(--app-safe-top,0px))]">
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-4 min-w-0">
        <button
          type="button"
          onClick={() => onSelectTab('rooms')}
          className="font-display text-lg sm:text-2xl font-bold tracking-wide text-[#E2C58D] whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E2C58D] rounded"
        >
          Qora Shahar
        </button>

        <nav
          aria-label="Asosiy navigatsiya"
          className="hidden lg:flex items-center gap-6 text-sm font-medium"
        >
          {navItems.map((item) => {
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectTab(item.id)}
                className={`py-1 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors duration-150 border-b-2 ${
                  active
                    ? 'border-[#E2C58D] text-[#E2C58D]'
                    : 'border-transparent text-[#E9E0CE]/75 hover:text-[#E9E0CE]'
                }`}
              >
                <span>{item.label}</span>
                {item.badge && (
                  <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-rose-500/25 border border-rose-400/60 text-[10px] font-mono-num font-bold text-rose-200 leading-none">
                    <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </nav>

        <div className="flex items-center gap-1.5 sm:gap-3 shrink-0">
          <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg bg-[#121A16] border border-[#C7A66A]/25 text-xs sm:text-sm font-mono-num text-[#E9E0CE] whitespace-nowrap">
            <span>{user.hearts}</span>
            <span aria-hidden="true">🚬</span>
            {user.freeGamesLeft > 0 && (
              <span className="hidden md:inline text-[#C7A66A]"> · {user.freeGamesLeft} bepul</span>
            )}
          </span>

          {onOpenWallOfFame && (
            <button
              type="button"
              onClick={onOpenWallOfFame}
              aria-label="Faxr devori"
              title="Faxr devori"
              className="group p-1.5 sm:p-2 rounded-lg border border-[#C7A66A]/35 bg-[#121A16] text-[#E2C58D] hover:border-[#E2C58D] hover:bg-[#C7A66A]/10 transition-all active:scale-95"
            >
              <Trophy className="w-4 h-4 transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label="Bildirishnomalar"
            className="group relative p-1.5 sm:p-2 rounded-lg border border-[#C7A66A]/30 bg-[#121A16] text-[#E2C58D] hover:border-[#E2C58D] transition-all active:scale-95"
          >
            <Bell className={`w-4 h-4 transition-transform ${unreadNotifications > 0 ? 'animate-bell-swing' : 'group-hover:scale-110'}`} />
            {unreadNotifications > 0 && (
              <span className="animate-vote-pop absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#1D6B4C] border border-[#E2C58D]/60 text-[10px] font-mono-num font-bold text-[#E9E0CE] flex items-center justify-center">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Chiqish"
            title="Chiqish"
            className="px-2 sm:px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-[#C7A66A]/40 text-[#E2C58D] hover:bg-[#C7A66A]/15 transition-all active:scale-95 whitespace-nowrap shrink-0 inline-flex items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5 sm:hidden" />
            <span className="hidden sm:inline">Chiqish</span>
          </button>
        </div>
      </div>

      <nav
        aria-label="Mobil navigatsiya"
        className="lg:hidden flex items-center gap-1 overflow-x-auto no-scrollbar pt-2 mt-2 border-t border-[#C7A66A]/15 -mx-1 px-1"
      >
        {navItems.map((item) => {
          const active = activeTab === item.id;
          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              className={`px-3 py-1.5 text-xs font-medium rounded-lg whitespace-nowrap shrink-0 inline-flex items-center gap-1.5 transition-colors border ${
                active
                  ? 'border-[#E2C58D]/45 bg-[#C7A66A]/20 text-[#E2C58D]'
                  : 'border-transparent text-[#E9E0CE]/75 hover:text-[#E9E0CE] hover:bg-white/5'
              }`}
            >
              <span>{item.mobileLabel ?? item.label}</span>
              {item.badge && (
                <span className="inline-flex items-center gap-0.5 px-1.5 py-0.5 rounded-full bg-rose-500/25 border border-rose-400/60 text-[9px] font-mono-num font-bold text-rose-200 leading-none">
                  <span className="w-1.5 h-1.5 rounded-full bg-rose-400 animate-pulse" />
                  {item.badge}
                </span>
              )}
            </button>
          );
        })}
      </nav>
    </header>
  );
}
