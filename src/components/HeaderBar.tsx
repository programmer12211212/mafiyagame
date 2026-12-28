import { useState } from 'react';
import { Bell, LogOut, Trophy, Drama, Swords, Store, UserRound, Menu } from 'lucide-react';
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
  const [moreOpen, setMoreOpen] = useState(false);
  if (inRoom) {
    return null;
  }

  const navItems: Array<{ id: AppTab; label: string; mobileLabel?: string; badge?: number }> = [
    { id: 'rooms', label: 'Xonalar' },
    ...(battleEnabled
      ? [
          {
            id: 'battle' as AppTab,
            label: 'Battle',
            mobileLabel: 'Battle',
            badge: liveBattleCount > 0 ? liveBattleCount : undefined,
          },
        ]
      : []),
    { id: 'vip', label: 'VIP', mobileLabel: 'VIP' },
    { id: 'shop', label: 'Do‘kon' },
    { id: 'rules', label: 'Qoidalar' },
    { id: 'profile', label: 'Profil' },
    { id: 'settings', label: 'Sozlamalar' },
  ];
  if (user.role === 'admin') {
    navItems.push({ id: 'admin', label: 'Admin' });
  }

  const primary = [
    { id: 'rooms' as AppTab, label: 'O‘yin', Icon: Drama },
    ...(battleEnabled ? [{ id: 'battle' as AppTab, label: 'Battle', Icon: Swords }] : []),
    { id: 'shop' as AppTab, label: 'Do‘kon', Icon: Store },
    { id: 'profile' as AppTab, label: 'Profil', Icon: UserRound },
  ];
  const more = navItems.filter((i) => !primary.some((p) => p.id === i.id));
  const select = (tab: AppTab) => {
    setMoreOpen(false);
    onSelectTab(tab);
  };
  const tabClass = (on: boolean) =>
    `relative flex-1 min-h-[56px] flex flex-col items-center justify-center gap-1 text-[11px] font-medium border-t-2 ${
      on ? 'border-[#B52B35] text-[#F3F4F6]' : 'border-transparent text-[#9299A6]'
    }`;

  return (
    <>
    <header className="sticky top-0 z-30 border-b border-[#D5AF65]/25 bg-[#090B10]/95 backdrop-blur-md px-3 sm:px-8 pb-2.5 sm:pb-3 pt-[calc(0.625rem+var(--app-safe-top,0px))]">
      <div className="max-w-6xl mx-auto flex items-center justify-between gap-2 sm:gap-4 min-w-0">
        <button
          type="button"
          onClick={() => onSelectTab('rooms')}
          className="font-display text-lg sm:text-2xl font-bold tracking-wide text-[#E6C785] whitespace-nowrap shrink-0 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E6C785] rounded"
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
                    ? 'border-[#E6C785] text-[#E6C785]'
                    : 'border-transparent text-[#F3F4F6]/75 hover:text-[#F3F4F6]'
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
          <span className="inline-flex items-center gap-1 px-2 sm:px-2.5 py-1 rounded-lg bg-[#101827] border border-[#D5AF65]/25 text-xs sm:text-sm font-mono-num text-[#F3F4F6] whitespace-nowrap">
            <span>{user.hearts}</span>
            <span aria-hidden="true">🚬</span>
            {user.freeGamesLeft > 0 && (
              <span className="hidden md:inline text-[#D5AF65]"> · {user.freeGamesLeft} bepul</span>
            )}
          </span>

          {onOpenWallOfFame && (
            <button
              type="button"
              onClick={onOpenWallOfFame}
              aria-label="Faxr devori"
              title="Faxr devori"
              className="group p-1.5 sm:p-2 rounded-lg border border-[#D5AF65]/35 bg-[#101827] text-[#E6C785] hover:border-[#E6C785] hover:bg-[#D5AF65]/10 transition-all active:scale-95"
            >
              <Trophy className="w-4 h-4 transition-transform duration-200 group-hover:scale-110 group-hover:-rotate-6" />
            </button>
          )}

          <button
            type="button"
            onClick={onOpenNotifications}
            aria-label="Bildirishnomalar"
            className="group relative p-1.5 sm:p-2 rounded-lg border border-[#D5AF65]/30 bg-[#101827] text-[#E6C785] hover:border-[#E6C785] transition-all active:scale-95"
          >
            <Bell className={`w-4 h-4 transition-transform ${unreadNotifications > 0 ? 'animate-bell-swing' : 'group-hover:scale-110'}`} />
            {unreadNotifications > 0 && (
              <span className="animate-vote-pop absolute -top-1 -right-1 min-w-[16px] h-4 px-1 rounded-full bg-[#2B3B5C] border border-[#E6C785]/60 text-[10px] font-mono-num font-bold text-[#F3F4F6] flex items-center justify-center">
                {unreadNotifications > 9 ? '9+' : unreadNotifications}
              </span>
            )}
          </button>

          <button
            type="button"
            onClick={onLogout}
            aria-label="Chiqish"
            title="Chiqish"
            className="hidden lg:inline-flex px-3.5 py-1.5 text-xs font-semibold rounded-lg border border-[#D5AF65]/40 text-[#E6C785] hover:bg-[#D5AF65]/15 transition-all active:scale-95 whitespace-nowrap shrink-0 items-center gap-1.5"
          >
            <LogOut className="w-3.5 h-3.5 sm:hidden" />
            <span className="hidden sm:inline">Chiqish</span>
          </button>
        </div>
      </div>

    </header>

    <div className="bottom-nav lg:hidden fixed inset-x-0 bottom-0 z-40 bg-[#101827] border-t border-white/10 pb-[var(--app-safe-bottom,0px)]">
      {moreOpen && (
        <div id="more-menu" className="grid grid-cols-2 gap-2 p-3 border-b border-white/10">
          {more.map((i) => (
            <button key={i.id} type="button" onClick={() => select(i.id)}
              className={`min-h-[44px] rounded-md text-sm text-left px-3 bg-[#1B202B] ${activeTab === i.id ? 'text-[#E6C785]' : 'text-[#F3F4F6]'}`}>
              {i.label}
            </button>
          ))}
          <button type="button" onClick={onLogout}
            className="min-h-[44px] rounded-md text-sm text-left px-3 border border-[#B52B35] text-[#F3F4F6]">
            Chiqish
          </button>
        </div>
      )}
      <nav aria-label="Mobil navigatsiya" className="flex">
        {primary.map(({ id, label, Icon }) => (
          <button key={id} type="button" onClick={() => select(id)}
            aria-current={activeTab === id ? 'page' : undefined} className={tabClass(activeTab === id)}>
            <Icon className="w-5 h-5" />
            {label}
            {id === 'battle' && liveBattleCount > 0 && (
              <span className="absolute top-1 right-1/4 rounded-full bg-[#B52B35] px-1.5 text-[10px] text-white">{liveBattleCount}</span>
            )}
          </button>
        ))}
        <button type="button" onClick={() => setMoreOpen((v) => !v)} aria-expanded={moreOpen} aria-controls="more-menu"
          className={tabClass(moreOpen || more.some((i) => i.id === activeTab))}>
          <Menu className="w-5 h-5" />
          Yana
        </button>
      </nav>
    </div>
    </>
  );
}
