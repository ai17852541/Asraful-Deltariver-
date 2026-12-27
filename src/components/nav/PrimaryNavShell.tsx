import { BarChart3, Home, Radio, Settings } from 'lucide-react';
import type { PrimaryNavTab } from '../../types/trading.ts';

const NAV_ITEMS: Array<{
  id: PrimaryNavTab;
  label: string;
  Icon: typeof Home;
}> = [
  { id: 'HOME', label: 'HOME', Icon: Home },
  { id: 'SIGNAL', label: 'SIGNAL', Icon: Radio },
  { id: 'ANALYTICS', label: 'ANALYTICS', Icon: BarChart3 },
  { id: 'SETTINGS', label: 'SETTINGS', Icon: Settings },
];

interface PrimaryNavProps {
  activeTab: PrimaryNavTab;
  unreadCount?: number;
  onSelectTab: (tab: PrimaryNavTab) => void;
}

export function DesktopPrimaryNavRail({
  activeTab,
  unreadCount = 0,
  onSelectTab,
}: PrimaryNavProps) {
  return (
    <nav
      aria-label="Primary Navigation"
      className="hidden lg:flex w-[76px] shrink-0 bg-[#0b1019] border-r border-[#1e293b] flex-col items-center py-3 gap-2 select-none z-40"
    >
      {NAV_ITEMS.map(({ id, label, Icon }) => {
        const active = activeTab === id;
        return (
          <button
            key={id}
            type="button"
            onClick={() => onSelectTab(id)}
            aria-current={active ? 'page' : undefined}
            className={`relative w-16 py-2.5 rounded-md flex flex-col items-center justify-center gap-1 font-mono text-[10px] tracking-wide transition-colors cursor-pointer ${
              active
                ? 'bg-[#1d2c44] text-[#38bdf8] border border-[#3b82f6]/50 font-bold'
                : 'text-[#94a3b8] hover:text-[#e6edf5] hover:bg-[#111927] border border-transparent'
            }`}
          >
            <Icon className="w-4 h-4" />
            <span>{label}</span>
            {id === 'SIGNAL' && unreadCount > 0 && (
              <span className="absolute top-1 right-1 px-1 min-w-[16px] h-4 rounded-full bg-sky-500 text-white text-[9px] font-bold flex items-center justify-center">
                {unreadCount > 99 ? '99+' : unreadCount}
              </span>
            )}
          </button>
        );
      })}
    </nav>
  );
}

export function MobileBottomNav({
  activeTab,
  unreadCount = 0,
  onSelectTab,
}: PrimaryNavProps) {
  return (
    <nav
      aria-label="Mobile Bottom Navigation"
      className="lg:hidden fixed inset-x-0 bottom-0 z-50 bg-[#0b1019] border-t border-[#1e293b] pb-[env(safe-area-inset-bottom)] select-none"
    >
      <div className="grid grid-cols-4 h-14">
        {NAV_ITEMS.map(({ id, label, Icon }) => {
          const active = activeTab === id;
          return (
            <button
              key={id}
              type="button"
              onClick={() => onSelectTab(id)}
              aria-current={active ? 'page' : undefined}
              className={`relative flex flex-col items-center justify-center gap-1 font-mono text-[10px] tracking-wide cursor-pointer transition-colors ${
                active ? 'text-[#38bdf8] font-bold' : 'text-[#94a3b8] active:text-[#e6edf5]'
              }`}
            >
              {active && (
                <span className="absolute top-0 inset-x-4 h-0.5 bg-[#38bdf8] rounded-b" />
              )}
              <Icon className="w-4 h-4" />
              <span>{label}</span>
              {id === 'SIGNAL' && unreadCount > 0 && (
                <span className="absolute top-1.5 right-4 px-1 min-w-[15px] h-3.5 rounded-full bg-sky-500 text-white text-[9px] font-bold flex items-center justify-center">
                  {unreadCount > 99 ? '99+' : unreadCount}
                </span>
              )}
            </button>
          );
        })}
      </div>
    </nav>
  );
}
