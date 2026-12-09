'use client';

import { useEffect } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import { X } from 'lucide-react';

interface BottomSheetModalProps {
  open: boolean;
  onClose: () => void;
  title: string;
  size?: 'sm' | 'md' | 'lg';
  preventClose?: boolean;
  children: React.ReactNode;
}

const SIZE_CLASSES: Record<NonNullable<BottomSheetModalProps['size']>, string> = {
  sm: 'sm:max-w-sm',
  md: 'sm:max-w-md',
  lg: 'sm:max-w-xl',
};

export default function BottomSheetModal({
  open,
  onClose,
  title,
  size = 'md',
  preventClose = false,
  children,
}: BottomSheetModalProps) {
  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !preventClose) {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, preventClose, onClose]);

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-end justify-center sm:items-center sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-label={title}
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={() => {
              if (!preventClose) onClose();
            }}
            className="fixed inset-0 bg-black/75"
          />

          <motion.div
            initial={{ opacity: 0, y: 24 }}
            animate={{ opacity: 1, y: 0 }}
            exit={{ opacity: 0, y: 18 }}
            transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
            className={`jexra-glass-sheet relative z-10 flex max-h-[88dvh] w-full flex-col rounded-t-3xl border border-white/[0.1] shadow-2xl sm:rounded-2xl ${SIZE_CLASSES[size]}`}
          >
            <div className="shrink-0 border-b border-white/[0.07] px-5 pt-2.5 pb-3 sm:pt-3.5">
              <div
                aria-hidden="true"
                className="mx-auto mb-2.5 h-1 w-10 rounded-full bg-white/20 sm:hidden"
              />
              <div className="flex items-center justify-between gap-3">
                <h2 className="truncate text-base font-semibold text-[#F2EFE9]">
                  {title}
                </h2>
                {!preventClose ? (
                  <button
                    type="button"
                    onClick={onClose}
                    aria-label="Close"
                    title="Close"
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#A7ADB8] transition-colors duration-150 hover:bg-white/[0.07] hover:text-[#F2EFE9] active:scale-[0.98] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#FFB454]"
                  >
                    <X className="h-5 w-5" aria-hidden="true" />
                  </button>
                ) : null}
              </div>
            </div>

            <div className="flex-1 overflow-y-auto px-5 py-4 pb-[calc(1rem+env(safe-area-inset-bottom))]">
              {children}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
