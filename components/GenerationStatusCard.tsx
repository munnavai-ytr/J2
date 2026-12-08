'use client';

import { AlertCircle, Check, Loader2, X } from 'lucide-react';
import { STRINGS } from '@/lib/strings';
import type { GenerationProgressState } from '@/lib/types';

interface GenerationStatusCardProps {
  progress: GenerationProgressState;
  onCancel?: () => void;
  onOpenSettings?: () => void;
  showSettingsAction?: boolean;
}

const ORDERED_STAGES = ['sending', 'receiving', 'checking', 'ready'] as const;

export default function GenerationStatusCard({
  progress,
  onCancel,
  onOpenSettings,
  showSettingsAction = false,
}: GenerationStatusCardProps) {
  if (progress.stage === 'idle') return null;

  const isRunning =
    progress.stage === 'sending' ||
    progress.stage === 'receiving' ||
    progress.stage === 'checking';

  const isError = progress.stage === 'error';
  const isCanceled = progress.stage === 'canceled';
  const activeStageIndex = ORDERED_STAGES.indexOf(
    progress.stage as (typeof ORDERED_STAGES)[number]
  );

  return (
    <div
      role={isError ? 'alert' : 'status'}
      className={`rounded-2xl border p-4 transition-colors duration-150 ${
        isError
          ? 'border-red-500/35 bg-red-500/10'
          : isCanceled
            ? 'border-amber-500/30 bg-amber-500/10'
            : 'border-[#6D6AF6]/40 bg-[#141724]'
      }`}
    >
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="flex min-w-0 flex-1 items-start gap-3">
          {isRunning ? (
            <Loader2
              className="mt-0.5 h-5 w-5 shrink-0 animate-spin text-[#8A87FA]"
              aria-hidden="true"
            />
          ) : isError ? (
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-red-400"
              aria-hidden="true"
            />
          ) : isCanceled ? (
            <AlertCircle
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
              aria-hidden="true"
            />
          ) : (
            <Check
              className="mt-0.5 h-5 w-5 shrink-0 text-emerald-400"
              aria-hidden="true"
            />
          )}

          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-[#F3F4F8]">
              {STRINGS.generation.stages[progress.stage]}
            </p>
            <p className="mt-0.5 text-xs leading-relaxed text-[#A1A7B8]">
              {progress.message ||
                (progress.stage === 'sending' ||
                progress.stage === 'receiving' ||
                progress.stage === 'checking' ||
                progress.stage === 'ready'
                  ? STRINGS.generation.stageDescriptions[progress.stage]
                  : '')}
            </p>

            {progress.isRepair && isRunning ? (
              <p className="mt-1.5 text-xs font-medium text-amber-300">
                {STRINGS.generation.repairNotice}
              </p>
            ) : null}

            {progress.activeModel ? (
              <p className="mt-1.5 font-mono text-[11px] text-[#8A87FA]">
                {STRINGS.generation.activeModelLabel} {progress.activeModel}
              </p>
            ) : null}
          </div>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {isRunning && onCancel ? (
            <button
              type="button"
              onClick={onCancel}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#1B1F2C] px-3.5 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#252B3D] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
            >
              <X className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{STRINGS.generation.cancelButton}</span>
            </button>
          ) : null}

          {showSettingsAction && onOpenSettings ? (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex min-h-[44px] items-center rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
            >
              {STRINGS.home.goToSettingsCta}
            </button>
          ) : null}
        </div>
      </div>

      {/* Real 4-stage indicator bar */}
      {isRunning || progress.stage === 'ready' ? (
        <div className="mt-3 grid grid-cols-4 gap-2 border-t border-white/[0.07] pt-3">
          {ORDERED_STAGES.map((stageKey, idx) => {
            const done = activeStageIndex > idx || progress.stage === 'ready';
            const current = activeStageIndex === idx && isRunning;
            return (
              <div key={stageKey} className="min-w-0">
                <div
                  className={`h-1 w-full rounded-full transition-colors duration-200 ${
                    done
                      ? 'bg-emerald-400'
                      : current
                        ? 'bg-[#6D6AF6]'
                        : 'bg-white/[0.08]'
                  }`}
                />
                <p
                  className={`mt-1.5 truncate text-[11px] ${
                    done
                      ? 'font-medium text-emerald-300'
                      : current
                        ? 'font-semibold text-[#F3F4F8]'
                        : 'text-[#6F7689]'
                  }`}
                >
                  {STRINGS.generation.stages[stageKey]}
                </p>
              </div>
            );
          })}
        </div>
      ) : null}
    </div>
  );
}
