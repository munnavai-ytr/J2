'use client';

import { useEffect, useState, useSyncExternalStore } from 'react';
import { CheckCircle2, Download, Share, Smartphone } from 'lucide-react';
import { STRINGS } from '@/lib/strings';

interface BeforeInstallPromptEvent extends Event {
  prompt: () => Promise<void>;
  userChoice: Promise<{ outcome: 'accepted' | 'dismissed' }>;
}

const emptySubscribe = () => () => {};

function getStandaloneSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  const nav = window.navigator as Navigator & { standalone?: boolean };
  return (
    window.matchMedia('(display-mode: standalone)').matches ||
    nav.standalone === true
  );
}

function getIosSnapshot(): boolean {
  if (typeof window === 'undefined') return false;
  return /iphone|ipad|ipod/i.test(window.navigator.userAgent);
}

export default function PWAInstallButton() {
  const isStandalone = useSyncExternalStore(
    emptySubscribe,
    getStandaloneSnapshot,
    () => false
  );
  const isIos = useSyncExternalStore(
    emptySubscribe,
    getIosSnapshot,
    () => false
  );

  const [deferredPrompt, setDeferredPrompt] =
    useState<BeforeInstallPromptEvent | null>(null);
  const [showIosGuide, setShowIosGuide] = useState(false);

  useEffect(() => {
    const onBeforeInstall = (event: Event) => {
      event.preventDefault();
      setDeferredPrompt(event as BeforeInstallPromptEvent);
    };

    const onInstalled = () => {
      setDeferredPrompt(null);
      setShowIosGuide(false);
    };

    window.addEventListener('beforeinstallprompt', onBeforeInstall);
    window.addEventListener('appinstalled', onInstalled);
    return () => {
      window.removeEventListener('beforeinstallprompt', onBeforeInstall);
      window.removeEventListener('appinstalled', onInstalled);
    };
  }, []);

  const handleInstallClick = async () => {
    if (deferredPrompt) {
      await deferredPrompt.prompt();
      const choice = await deferredPrompt.userChoice;
      if (choice.outcome === 'accepted') {
        setDeferredPrompt(null);
      }
      return;
    }

    if (isIos) {
      setShowIosGuide((prev) => !prev);
    }
  };

  return (
    <div className="jexra-surface rounded-2xl p-4">
      <div className="flex items-center justify-between gap-3">
        <div className="flex items-center gap-2.5">
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#181D26] text-[#FFB454]">
            <Smartphone className="h-4 w-4" aria-hidden="true" />
          </div>
          <span className="text-sm font-medium text-[#F2EFE9]">
            {STRINGS.settings.pwaInstallTitle}
          </span>
        </div>

        {isStandalone ? (
          <span className="inline-flex items-center gap-1.5 text-xs font-medium text-[#4ADE9A]">
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span>{STRINGS.settings.pwaInstalledNote}</span>
          </span>
        ) : deferredPrompt ? (
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="jexra-btn-primary inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold transition-all duration-150 active:scale-[0.98]"
          >
            <Download className="h-3.5 w-3.5" aria-hidden="true" />
            <span>{STRINGS.settings.pwaInstallBtn}</span>
          </button>
        ) : isIos ? (
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#181D26] px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:bg-white/[0.08]"
          >
            <Share className="h-3.5 w-3.5 text-[#FFB454]" aria-hidden="true" />
            <span>{STRINGS.settings.pwaInstallBtn}</span>
          </button>
        ) : (
          <span className="text-xs text-[#8A92A0]">
            {STRINGS.settings.pwaBrowserMenuNote}
          </span>
        )}
      </div>

      {isIos && showIosGuide ? (
        <p className="mt-3 rounded-xl border border-white/[0.07] bg-[#181D26] px-3 py-2 text-xs text-[#A7ADB8]">
          {STRINGS.settings.pwaIosInstructions}
        </p>
      ) : null}
    </div>
  );
}
