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
    <div className="rounded-2xl border border-white/[0.08] bg-[#141721] p-5">
      <div className="flex items-start justify-between gap-3">
        <div>
          <h3 className="text-base font-semibold text-[#F3F4F8]">
            {STRINGS.settings.pwaInstallTitle}
          </h3>
          <p className="mt-1 text-xs leading-relaxed text-[#A1A7B8]">
            {STRINGS.settings.pwaInstallDesc}
          </p>
        </div>
        <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#8A87FA]">
          <Smartphone className="h-5 w-5" aria-hidden="true" />
        </div>
      </div>

      {isStandalone ? (
        <div className="mt-4 flex items-center gap-2 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-2.5 text-xs text-emerald-300">
          <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span>{STRINGS.settings.pwaInstalledNote}</span>
        </div>
      ) : deferredPrompt ? (
        <button
          type="button"
          onClick={() => void handleInstallClick()}
          className="mt-4 flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
        >
          <Download className="h-4 w-4" aria-hidden="true" />
          <span>{STRINGS.settings.pwaInstallBtn}</span>
        </button>
      ) : isIos ? (
        <div className="mt-4 space-y-2.5">
          <button
            type="button"
            onClick={() => void handleInstallClick()}
            className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl border border-[#6D6AF6]/45 bg-[#6D6AF6]/16 px-4 text-sm font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#6D6AF6]/25"
          >
            <Share className="h-4 w-4 text-[#8A87FA]" aria-hidden="true" />
            <span>{STRINGS.settings.pwaInstallBtn}</span>
          </button>
          {showIosGuide ? (
            <p className="rounded-xl border border-white/[0.08] bg-[#10131C] px-3.5 py-2.5 text-xs leading-relaxed text-[#A1A7B8]">
              {STRINGS.settings.pwaIosInstructions}
            </p>
          ) : null}
        </div>
      ) : (
        <p className="mt-3 text-[11px] text-[#6F7689]">
          ব্রাউজারের মেনু থেকে &quot;Install app&quot; বা &quot;Add to Home Screen&quot; ব্যবহার করেও ইনস্টল করা যাবে।
        </p>
      )}
    </div>
  );
}
