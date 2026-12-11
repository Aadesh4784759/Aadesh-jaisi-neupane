import React from 'react';
import { motion, useReducedMotion } from 'motion/react';
import {
  MessageSquare,
  BarChart3,
  Compass,
  Mic,
  LayoutGrid,
  Settings,
  ShieldCheck,
} from 'lucide-react';
import type { AppTab, BottomNavTab } from '../types';

export type { AppTab, BottomNavTab };

interface NavigationDockProps {
  activeTab: AppTab;
  onSelectTab: (tab: BottomNavTab | 'admin') => void;
  onLogoClick?: () => void;
  isKeyboardOpen?: boolean;
  isOwnerAdmin?: boolean;
}

const PRIMARY_NAV_ITEMS: Array<{
  id: BottomNavTab;
  label: string;
  description: string;
  icon: React.ComponentType<{ className?: string }>;
}> = [
  { id: 'chat', label: 'Chat', description: 'Multimodal AI Chat', icon: MessageSquare },
  { id: 'analysis', label: 'Analyze', description: 'Deep Analysis & Solver', icon: BarChart3 },
  { id: 'explore', label: 'Explore', description: 'Image, Reader, Astrology & Advisory', icon: Compass },
  { id: 'voice', label: 'Voice', description: 'Live Voice Studio', icon: Mic },
  { id: 'more', label: 'More', description: 'Transfer, Memory & Workspace', icon: LayoutGrid },
  { id: 'settings', label: 'Settings', description: 'Control Center', icon: Settings },
];

export const NavigationDock: React.FC<NavigationDockProps> = ({
  activeTab,
  onSelectTab,
  onLogoClick,
  isKeyboardOpen = false,
  isOwnerAdmin = false,
}) => {
  const prefersReducedMotion = useReducedMotion();

  if (isKeyboardOpen) {
    return null;
  }

  const navItems = isOwnerAdmin
    ? [
        ...PRIMARY_NAV_ITEMS,
        {
          id: 'admin' as const,
          label: 'Owner',
          description: 'Platform Owner Control Panel (aadeshjaisi6@gmail.com)',
          icon: ShieldCheck,
        },
      ]
    : PRIMARY_NAV_ITEMS;

  return (
    <div className="fixed bottom-[max(0.55rem,env(safe-area-inset-bottom))] inset-x-0 z-40 px-2 sm:px-4 pointer-events-none flex justify-center">
      <nav
        aria-label="Primary Bottom Navigation"
        className={`pointer-events-auto w-full max-w-2xl glass-nav rounded-[1.75rem] p-1 sm:p-1.5 border border-purple-400/35 shadow-[0_14px_40px_rgba(7,4,18,0.75),0_0_24px_rgba(59,130,246,0.22)] grid ${
          isOwnerAdmin ? 'grid-cols-7' : 'grid-cols-6'
        } gap-0.5 sm:gap-1.5`}
      >
        {navItems.map((item) => {
          const Icon = item.icon;
          const isActive = activeTab === item.id;
          const isOwnerTab = item.id === 'admin';

          return (
            <button
              key={item.id}
              type="button"
              onClick={() => onSelectTab(item.id)}
              onDoubleClick={item.id === 'chat' ? onLogoClick : undefined}
              aria-current={isActive ? 'page' : undefined}
              title={item.description}
              className={`relative min-h-[48px] sm:min-h-[52px] min-w-0 py-1.5 px-0.5 sm:px-2 rounded-2xl flex flex-col items-center justify-center gap-0.5 transition-colors duration-200 cursor-pointer select-none focus:outline-none focus-visible:ring-2 focus-visible:ring-sky-400 whitespace-nowrap overflow-hidden ${
                isActive
                  ? 'text-white'
                  : 'text-purple-200/75 hover:text-white hover:bg-white/5'
              }`}
            >
              {isActive && (
                <motion.span
                  layoutId={prefersReducedMotion ? undefined : 'bottom-nav-active-pill'}
                  transition={{ type: 'spring', stiffness: 420, damping: 32 }}
                  className={`absolute inset-0 rounded-2xl ${
                    isOwnerTab
                      ? 'bg-gradient-to-br from-amber-600/90 via-orange-600/80 to-yellow-500/75 border border-amber-300/60 shadow-[0_4px_18px_rgba(245,158,11,0.5)]'
                      : 'bg-gradient-to-br from-indigo-600/85 via-purple-600/80 to-sky-500/75 border border-sky-300/45 shadow-[0_4px_18px_rgba(59,130,246,0.45)]'
                  }`}
                  aria-hidden="true"
                />
              )}
              <Icon
                className={`relative z-10 w-[16px] h-[16px] xs:w-[17px] xs:h-[17px] sm:w-[19px] sm:h-[19px] transition-transform duration-200 ${
                  isActive
                    ? 'text-white scale-105'
                    : isOwnerTab
                    ? 'text-amber-300/90 hover:text-amber-200'
                    : 'text-purple-300/75'
                }`}
              />
              <span
                className={`relative z-10 text-[8.5px] xs:text-[9.5px] sm:text-[11px] font-semibold tracking-tight whitespace-nowrap leading-none max-w-full truncate ${
                  isOwnerTab && !isActive ? 'text-amber-200/90' : ''
                }`}
              >
                {item.label}
              </span>
            </button>
          );
        })}
      </nav>
    </div>
  );
};
