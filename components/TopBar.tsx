'use client';

import { History, Settings } from 'lucide-react';
import { STRINGS } from '@/lib/strings';

interface TopBarProps {
  onBrandClick: () => void;
  onOpenHistory: () => void;
  onOpenSettings: () => void;
  projectCount?: number;
}

export default function TopBar({
  onBrandClick,
  onOpenHistory,
  onOpenSettings,
  projectCount = 0,
}: TopBarProps) {
  return (
    <header className="jexra-glass-bar sticky top-0 z-30 border-b border-white/[0.07] pt-[env(safe-area-inset-top)]">
      <div className="mx-auto flex h-14 max-w-5xl items-center justify-between gap-4 px-4 sm:px-6">
        <button
          type="button"
          onClick={onBrandClick}
          className="inline-flex min-h-[44px] items-center gap-2 rounded-xl px-1 font-display text-lg font-bold tracking-tight text-[#F2EFE9] transition-opacity duration-150 hover:opacity-90 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454] whitespace-nowrap"
        >
          <span
            aria-hidden="true"
            className="h-2.5 w-2.5 rounded-full bg-gradient-to-br from-[#FFB454] to-[#FF7A59] shadow-[0_0_12px_rgba(255,160,80,0.65)]"
          />
          <span>{STRINGS.brand.name}</span>
        </button>

        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={onOpenHistory}
            aria-label={STRINGS.nav.history}
            title={STRINGS.nav.history}
            className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-transparent text-[#A7ADB8] transition-all duration-150 hover:border-white/[0.08] hover:bg-white/[0.05] hover:text-[#F2EFE9] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454]"
          >
            <History className="h-5 w-5" aria-hidden="true" />
            {projectCount > 0 ? (
              <span
                aria-hidden="true"
                className="absolute top-2.5 right-2.5 h-1.5 w-1.5 rounded-full bg-[#FFB454]"
              />
            ) : null}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label={STRINGS.nav.settings}
            title={STRINGS.nav.settings}
            className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-transparent text-[#A7ADB8] transition-all duration-150 hover:border-white/[0.08] hover:bg-white/[0.05] hover:text-[#F2EFE9] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454]"
          >
            <Settings className="h-5 w-5" aria-hidden="true" />
          </button>
        </div>
      </div>
    </header>
  );
}
