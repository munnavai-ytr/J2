'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowUp,
  Check,
  CheckCircle2,
  ChevronDown,
  Copy,
  Loader2,
  Play,
  RotateCcw,
  Settings,
  Sparkles,
  Undo2,
  X,
} from 'lucide-react';
import { STRINGS } from '@/lib/strings';
import type {
  ChatMessage,
  GenerationProgressState,
  GenerationStage,
  ModelAttemptDetail,
} from '@/lib/types';

export type QuickEditChipId =
  | 'shorter'
  | 'bigger_text'
  | 'new_style'
  | 'faster_pacing';

interface ChatPanelProps {
  progress: GenerationProgressState;
  isBusy: boolean;
  voicePlanned: boolean;
  chatHistory: ChatMessage[];
  isChatSending: boolean;
  hasGeneratedPlan: boolean;
  showSettingsOnError: boolean;
  onCancelGeneration: () => void;
  onRetryGeneration: () => void;
  onOpenSettings: () => void;
  onWatchVideo?: () => void;
  onSendChat: (text: string) => void;
  onQuickChip: (chipId: QuickEditChipId, label: string) => void;
  onUndoSnapshot: (snapshotId: string) => void;
  onClarifySelect: (instruction: string) => void;
}

function getStageSteps(voicePlanned: boolean): {
  id: Exclude<GenerationStage, 'idle' | 'error' | 'canceled'>;
  label: string;
}[] {
  const base: {
    id: Exclude<GenerationStage, 'idle' | 'error' | 'canceled'>;
    label: string;
  }[] = [
    { id: 'sending', label: STRINGS.generation.stages.sending },
    { id: 'receiving', label: STRINGS.generation.stages.receiving },
    { id: 'checking', label: STRINGS.generation.stages.checking },
  ];
  if (voicePlanned) {
    base.push({ id: 'voice', label: STRINGS.generation.stages.voice });
  }
  base.push({ id: 'ready', label: STRINGS.generation.stages.ready });
  return base;
}

function formatAttemptLine(attempt: ModelAttemptDetail): string {
  const statusPart = attempt.httpStatus ? `HTTP ${attempt.httpStatus}` : 'Network';
  const gStatus = attempt.googleStatus ? ` (${attempt.googleStatus})` : '';
  return `${attempt.modelId} — ${statusPart}${gStatus}: ${attempt.message}`;
}

export default function ChatPanel({
  progress,
  isBusy,
  voicePlanned,
  chatHistory,
  isChatSending,
  hasGeneratedPlan,
  showSettingsOnError,
  onCancelGeneration,
  onRetryGeneration,
  onOpenSettings,
  onWatchVideo,
  onSendChat,
  onQuickChip,
  onUndoSnapshot,
  onClarifySelect,
}: ChatPanelProps) {
  const [draftInput, setDraftInput] = useState('');
  const [detailsOpen, setDetailsOpen] = useState(false);
  const [copiedDetails, setCopiedDetails] = useState(false);
  const feedEndRef = useRef<HTMLDivElement | null>(null);
  const copyTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    return () => {
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
    };
  }, []);

  useEffect(() => {
    feedEndRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
  }, [chatHistory.length, progress.stage]);

  const steps = getStageSteps(
    voicePlanned || progress.stage === 'voice' || (progress.voiceTotal ?? 0) > 0
  );
  const currentStepIndex = steps.findIndex((s) => s.id === progress.stage);
  const showProgressCard =
    progress.stage === 'sending' ||
    progress.stage === 'receiving' ||
    progress.stage === 'checking' ||
    progress.stage === 'voice';

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    const trimmed = draftInput.trim();
    if (!trimmed || isBusy || isChatSending) return;
    setDraftInput('');
    onSendChat(trimmed);
  };

  const handleCopyDetails = async () => {
    const attempts = progress.attempts ?? [];
    const lines = [
      progress.message ?? STRINGS.generation.errorGeneric,
      ...attempts.map(formatAttemptLine),
    ].join('\n');
    try {
      await navigator.clipboard.writeText(lines);
      setCopiedDetails(true);
      if (copyTimerRef.current) clearTimeout(copyTimerRef.current);
      copyTimerRef.current = setTimeout(() => setCopiedDetails(false), 1800);
    } catch {
      // Clipboard unavailable
    }
  };

  return (
    <div className="flex h-full min-h-0 flex-col bg-[#0A0C10]">
      {/* Scrollable Feed */}
      <div className="flex-1 space-y-3 overflow-y-auto px-4 py-4">
        {/* Live Progress Card */}
        {showProgressCard ? (
          <div
            role="status"
            aria-live="polite"
            className="jexra-surface rounded-2xl p-4"
          >
            <div className="flex items-center justify-between gap-2">
              <div className="flex min-w-0 items-center gap-2">
                <Loader2
                  className="h-4 w-4 shrink-0 animate-spin text-[#FFB454]"
                  aria-hidden="true"
                />
                <span className="truncate text-sm font-semibold text-[#F2EFE9]">
                  {progress.message ||
                    (progress.stage === 'sending'
                      ? STRINGS.generation.stageDescriptions.sending
                      : progress.stage === 'receiving'
                        ? STRINGS.generation.stageDescriptions.receiving
                        : progress.stage === 'checking'
                          ? STRINGS.generation.stageDescriptions.checking
                          : STRINGS.generation.stageDescriptions.voice)}
                </span>
              </div>

              <button
                type="button"
                onClick={onCancelGeneration}
                aria-label={STRINGS.generation.cancelButton}
                title={STRINGS.generation.cancelButton}
                className="inline-flex min-h-[44px] shrink-0 items-center gap-1 rounded-xl border border-white/[0.1] bg-[#181D26] px-3 text-xs font-medium text-[#A7ADB8] transition-colors hover:bg-[#F2616F]/15 hover:text-[#F2616F]"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{STRINGS.generation.cancelButton}</span>
              </button>
            </div>

            {progress.stage === 'voice' && (progress.voiceTotal ?? 0) > 0 ? (
              <p className="mt-1.5 text-xs text-[#FFB454] tabular-nums">
                {progress.voiceCompleted ?? 0} / {progress.voiceTotal}
              </p>
            ) : progress.activeModel ? (
              <p className="mt-1.5 font-mono text-[11px] text-[#8A92A0]">
                {progress.activeModel}
              </p>
            ) : null}

            <div className="mt-3 grid grid-cols-2 gap-1.5 sm:flex sm:flex-wrap">
              {steps.map((step, idx) => {
                const isDone =
                  currentStepIndex > idx || progress.stage === 'ready';
                const isActive = step.id === progress.stage;
                return (
                  <div
                    key={step.id}
                    className={`relative flex min-h-[36px] items-center gap-1.5 overflow-hidden rounded-xl border px-2.5 text-xs font-medium transition-colors ${
                      isActive
                        ? 'jexra-shimmer border-[#FFB454]/50 bg-[#FFB454]/12 text-[#F2EFE9]'
                        : isDone
                          ? 'border-[#4ADE9A]/35 bg-[#4ADE9A]/10 text-[#4ADE9A]'
                          : 'border-white/[0.06] bg-[#11151B] text-[#8A92A0]'
                    }`}
                  >
                    {isDone ? (
                      <Check className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                    ) : isActive ? (
                      <Loader2
                        className="h-3 w-3 shrink-0 animate-spin text-[#FFB454]"
                        aria-hidden="true"
                      />
                    ) : null}
                    <span className="truncate">{step.label}</span>
                  </div>
                );
              })}
            </div>
          </div>
        ) : null}

        {/* Error Card */}
        {progress.stage === 'error' ? (
          <div
            role="alert"
            className="rounded-2xl border border-[#F2616F]/35 bg-[#F2616F]/10 p-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex min-w-0 items-start gap-2.5">
                <AlertTriangle
                  className="mt-0.5 h-4 w-4 shrink-0 text-[#F2616F]"
                  aria-hidden="true"
                />
                <p className="text-sm font-medium text-[#F2EFE9]">
                  {progress.message || STRINGS.generation.errorGeneric}
                </p>
              </div>
            </div>

            <div className="mt-3 flex flex-wrap items-center gap-2">
              <button
                type="button"
                onClick={onRetryGeneration}
                className="jexra-btn-primary inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{STRINGS.workspace.retryBtn}</span>
              </button>

              {showSettingsOnError ? (
                <button
                  type="button"
                  onClick={onOpenSettings}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.12] bg-[#181D26] px-3.5 text-xs font-medium text-[#F2EFE9] hover:bg-white/[0.08]"
                >
                  <Settings className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{STRINGS.nav.settings}</span>
                </button>
              ) : null}

              {progress.attempts && progress.attempts.length > 0 ? (
                <button
                  type="button"
                  aria-expanded={detailsOpen}
                  onClick={() => setDetailsOpen((prev) => !prev)}
                  className="inline-flex min-h-[44px] items-center gap-1 rounded-xl border border-white/[0.1] bg-[#11151B] px-3 text-xs font-medium text-[#A7ADB8] hover:text-[#F2EFE9]"
                >
                  <span>{STRINGS.workspace.detailsBtn}</span>
                  <ChevronDown
                    className={`h-3.5 w-3.5 transition-transform ${
                      detailsOpen ? 'rotate-180' : ''
                    }`}
                    aria-hidden="true"
                  />
                </button>
              ) : null}
            </div>

            {detailsOpen && progress.attempts && progress.attempts.length > 0 ? (
              <div className="mt-3 rounded-xl border border-white/[0.08] bg-[#0A0C10] p-3">
                <div className="mb-2 flex items-center justify-between gap-2">
                  <span className="font-mono text-[11px] text-[#8A92A0]">
                    {progress.attempts.length} attempts
                  </span>
                  <button
                    type="button"
                    onClick={() => void handleCopyDetails()}
                    className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#181D26] px-2.5 text-xs text-[#F2EFE9] hover:bg-white/[0.08]"
                  >
                    {copiedDetails ? (
                      <Check className="h-3.5 w-3.5 text-[#4ADE9A]" aria-hidden="true" />
                    ) : (
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                    )}
                    <span>
                      {copiedDetails
                        ? STRINGS.workspace.copiedBtn
                        : STRINGS.workspace.copyBtn}
                    </span>
                  </button>
                </div>
                <ul className="space-y-1.5 font-mono text-[11px] leading-relaxed text-[#A7ADB8]">
                  {progress.attempts.map((a, idx) => (
                    <li key={idx} className="break-words">
                      {formatAttemptLine(a)}
                    </li>
                  ))}
                </ul>
              </div>
            ) : null}
          </div>
        ) : null}

        {/* Canceled Notice */}
        {progress.stage === 'canceled' ? (
          <div
            role="status"
            className="flex items-center justify-between gap-3 rounded-2xl border border-white/[0.08] bg-[#11151B] px-4 py-3 text-xs text-[#A7ADB8]"
          >
            <span>{progress.message || STRINGS.generation.errorCanceled}</span>
            <button
              type="button"
              onClick={onRetryGeneration}
              className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] hover:bg-white/[0.08]"
            >
              <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
              <span>{STRINGS.workspace.retryBtn}</span>
            </button>
          </div>
        ) : null}

        {/* Ready Card on Mobile */}
        {progress.stage === 'ready' && onWatchVideo ? (
          <div className="flex items-center justify-between gap-3 rounded-2xl border border-[#4ADE9A]/30 bg-[#4ADE9A]/10 px-4 py-3 lg:hidden">
            <div className="flex items-center gap-2 text-sm font-medium text-[#F2EFE9]">
              <CheckCircle2
                className="h-4 w-4 shrink-0 text-[#4ADE9A]"
                aria-hidden="true"
              />
              <span>{STRINGS.generation.stageDescriptions.ready}</span>
            </div>
            <button
              type="button"
              onClick={onWatchVideo}
              className="jexra-btn-primary inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl px-4 text-xs font-semibold"
            >
              <Play className="h-3.5 w-3.5 fill-current" aria-hidden="true" />
              <span>{STRINGS.workspace.watchBtn}</span>
            </button>
          </div>
        ) : null}

        {/* Empty State */}
        {chatHistory.length === 0 &&
        !showProgressCard &&
        progress.stage !== 'error' ? (
          <div className="flex min-h-[180px] flex-col items-center justify-center gap-2.5 py-8 text-center">
            <div className="flex h-11 w-11 items-center justify-center rounded-2xl border border-white/[0.08] bg-[#11151B] text-[#FFB454]">
              <Sparkles className="h-5 w-5" aria-hidden="true" />
            </div>
            <p className="text-sm font-medium text-[#A7ADB8]">
              {STRINGS.workspace.chatEmptyTitle}
            </p>
          </div>
        ) : null}

        {/* Chat Messages */}
        {chatHistory.map((msg) => {
          if (msg.role === 'user') {
            return (
              <div key={msg.id} className="flex justify-end">
                <div className="max-w-[85%] rounded-2xl rounded-br-md border border-[#FFB454]/25 bg-[#FFB454]/12 px-4 py-2.5 text-sm text-[#F2EFE9]">
                  {msg.text}
                </div>
              </div>
            );
          }

          return (
            <div key={msg.id} className="flex justify-start">
              <div className="jexra-surface max-w-[92%] space-y-2 rounded-2xl rounded-bl-md px-4 py-3 text-sm text-[#F2EFE9]">
                <div className="flex items-start justify-between gap-2">
                  <p className="leading-relaxed">{msg.text}</p>
                  {msg.aiGenerated ? (
                    <span className="shrink-0 rounded-md bg-[#FFB454]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FFB454]">
                      {STRINGS.workspace.aiBadge}
                    </span>
                  ) : null}
                </div>

                {msg.summary ? (
                  <p className="text-xs text-[#A7ADB8]">{msg.summary}</p>
                ) : null}

                {msg.droppedWarnings && msg.droppedWarnings.length > 0 ? (
                  <p className="text-xs text-[#FFB454]">
                    {msg.droppedWarnings.join(' · ')}
                  </p>
                ) : null}

                {msg.clarifyOptions && msg.clarifyOptions.length > 0 ? (
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {msg.clarifyOptions.map((opt, idx) => (
                      <button
                        key={idx}
                        type="button"
                        disabled={isBusy || isChatSending}
                        onClick={() => onClarifySelect(opt.instruction)}
                        className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/50 hover:bg-[#1F2530] disabled:opacity-50"
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                ) : null}

                {msg.undoSnapshotId ? (
                  <div className="pt-0.5">
                    <button
                      type="button"
                      disabled={isBusy || isChatSending}
                      onClick={() => onUndoSnapshot(msg.undoSnapshotId!)}
                      className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#181D26] px-3 text-xs font-medium text-[#FFB454] transition-colors hover:bg-white/[0.06] disabled:opacity-50"
                    >
                      <Undo2 className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>{STRINGS.workspace.undoBtn}</span>
                    </button>
                  </div>
                ) : null}
              </div>
            </div>
          );
        })}

        {isChatSending ? (
          <div className="flex justify-start">
            <div className="jexra-shimmer relative inline-flex items-center gap-2 overflow-hidden rounded-2xl border border-white/[0.08] bg-[#11151B] px-4 py-3 text-xs text-[#A7ADB8]">
              <Loader2 className="h-3.5 w-3.5 animate-spin text-[#FFB454]" aria-hidden="true" />
              <span>...</span>
            </div>
          </div>
        ) : null}

        <div ref={feedEndRef} />
      </div>

      {/* Bottom Quick Chips & Composer */}
      <div className="shrink-0 border-t border-white/[0.07] bg-[#11151B]/90 px-4 pt-2.5 pb-[calc(0.75rem+env(safe-area-inset-bottom))]">
        <div className="mb-2 flex items-center gap-1.5 overflow-x-auto pb-0.5">
          {STRINGS.workspace.quickChips.map((chip) => (
            <button
              key={chip.id}
              type="button"
              disabled={isBusy || isChatSending || !hasGeneratedPlan}
              onClick={() => onQuickChip(chip.id, chip.label)}
              className="min-h-[44px] shrink-0 rounded-xl border border-white/[0.08] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/45 hover:bg-[#1F2530] disabled:opacity-45"
            >
              {chip.label}
            </button>
          ))}
        </div>

        <form onSubmit={handleSubmit} className="flex items-center gap-2">
          <input
            type="text"
            value={draftInput}
            onChange={(e) => setDraftInput(e.target.value)}
            placeholder={STRINGS.workspace.chatPlaceholder}
            disabled={isBusy || isChatSending}
            aria-label={STRINGS.workspace.chatPlaceholder}
            className="min-h-[46px] min-w-0 flex-1 rounded-2xl border border-white/[0.1] bg-[#0A0C10] px-4 text-sm text-[#F2EFE9] placeholder:text-[#8A92A0] focus:border-[#FFB454]/60 focus:outline-none disabled:opacity-50"
          />
          <button
            type="submit"
            disabled={!draftInput.trim() || isBusy || isChatSending}
            aria-label={STRINGS.workspace.sendAria}
            title={STRINGS.workspace.sendAria}
            className="jexra-btn-primary flex min-h-[46px] min-w-[46px] shrink-0 items-center justify-center rounded-2xl transition-all disabled:opacity-40"
          >
            <ArrowUp className="h-5 w-5" aria-hidden="true" />
          </button>
        </form>
      </div>
    </div>
  );
}
