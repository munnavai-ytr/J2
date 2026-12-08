'use client';

import { useEffect, useRef, useState, useSyncExternalStore } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Clock,
  Eraser,
  Film,
  HelpCircle,
  KeyRound,
  Loader2,
  Palette,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { loadDecryptedApiKey } from '@/lib/crypto';
import {
  formatRelativeTimeBn,
  importProjectsBackupBundle,
} from '@/lib/db';
import { generateScenePlanWithGemini } from '@/lib/gemini-scene-generator';
import { assessScriptLengthFit } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  AspectRatio,
  GenerationProgressState,
  ProjectOptions,
  ReferenceStyleProfile,
  ScenePlan,
  ScriptFitAssessment,
  VideoLength,
  VideoProject,
  VideoStyle,
} from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';
import GenerationStatusCard from './GenerationStatusCard';
import ReferenceStyleModal from './ReferenceStyleModal';

interface HomeViewProps {
  script: string;
  onScriptChange: (value: string) => void;
  options: ProjectOptions;
  onOptionsChange: (nextOptions: ProjectOptions) => Promise<void>;
  referenceStyle?: ReferenceStyleProfile;
  onReferenceStyleChange: (
    nextStyle: ReferenceStyleProfile | undefined
  ) => Promise<void>;
  settings: AppSettingsRecord;
  onSaveGeneratedProject: (payload: {
    script: string;
    options: ProjectOptions;
    plan: ScenePlan;
    modelUsed: string;
  }) => Promise<void>;
  onSaveDraftWithSample: (
    scriptText: string,
    optionsSnapshot: ProjectOptions
  ) => Promise<void>;
  projects: VideoProject[];
  projectsLoaded: boolean;
  onOpenProject: (project: VideoProject) => void;
  onDeleteProject: (projectId: string) => Promise<void>;
  onImportedBackup: () => Promise<void>;
  onOpenSettings: () => void;
}

const GUIDE_DISMISSED_KEY = 'jexra_guide_dismissed';
const GUIDE_CHANGE_EVENT = 'jexra-guide-change';

function subscribeGuideDismissed(callback: () => void): () => void {
  if (typeof window === 'undefined') return () => {};
  const handler = () => callback();
  window.addEventListener('storage', handler);
  window.addEventListener(GUIDE_CHANGE_EVENT, handler);
  return () => {
    window.removeEventListener('storage', handler);
    window.removeEventListener(GUIDE_CHANGE_EVENT, handler);
  };
}

function getGuideDismissedSnapshot(): boolean {
  if (typeof window === 'undefined') return true;
  try {
    return window.localStorage.getItem(GUIDE_DISMISSED_KEY) === '1';
  } catch {
    return false;
  }
}

const ASPECT_CHOICES: readonly AspectRatio[] = ['9:16', '16:9', '1:1'];
const LENGTH_CHOICES: readonly { value: VideoLength; label: string }[] = [
  { value: '15s', label: '15s' },
  { value: '30s', label: '30s' },
  { value: '60s', label: '60s' },
  { value: '180s', label: STRINGS.options.lengthThreeMin },
];
const STYLE_CHOICES: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

export default function HomeView({
  script,
  onScriptChange,
  options,
  onOptionsChange,
  referenceStyle,
  onReferenceStyleChange,
  settings,
  onSaveGeneratedProject,
  onSaveDraftWithSample,
  projects,
  projectsLoaded,
  onOpenProject,
  onDeleteProject,
  onImportedBackup,
  onOpenSettings,
}: HomeViewProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);
  const backupInputRef = useRef<HTMLInputElement | null>(null);
  const isSubmittingRef = useRef(false);

  const guideDismissed = useSyncExternalStore(
    subscribeGuideDismissed,
    getGuideDismissedSnapshot,
    () => true
  );

  const [emptyHint, setEmptyHint] = useState(false);
  const [missingKeyBanner, setMissingKeyBanner] = useState(false);
  const [lengthMismatch, setLengthMismatch] =
    useState<ScriptFitAssessment | null>(null);
  const [progress, setProgress] = useState<GenerationProgressState>({
    stage: 'idle',
    activeModel: null,
    isRepair: false,
  });
  const [isGenerating, setIsGenerating] = useState(false);
  const [pendingDeleteId, setPendingDeleteId] = useState<string | null>(null);
  const [refStyleModalOpen, setRefStyleModalOpen] = useState(false);
  const [importBusy, setImportBusy] = useState(false);
  const [importFeedback, setImportFeedback] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const trimmedScript = script.trim();
  const charCount = script.length;
  const wordCount = trimmedScript
    ? trimmedScript.split(/\s+/).filter(Boolean).length
    : 0;
  const lineCount =
    trimmedScript.length === 0
      ? 0
      : script.split('\n').filter((line) => line.trim().length > 0).length;

  const runGeminiGeneration = async (
    apiKey: string,
    effectiveOptions: ProjectOptions
  ) => {
    if (isSubmittingRef.current) return;
    isSubmittingRef.current = true;
    setIsGenerating(true);
    setMissingKeyBanner(false);
    setLengthMismatch(null);

    const controller = new AbortController();
    abortControllerRef.current = controller;

    try {
      const result = await generateScenePlanWithGemini({
        apiKey,
        selectedTextModel: settings.selectedTextModel,
        modelAvailability: settings.modelAvailability,
        script: trimmedScript,
        style: effectiveOptions.style,
        styleProfile: referenceStyle,
        aspect: effectiveOptions.aspectRatio,
        length: effectiveOptions.length,
        smartText: effectiveOptions.smartText,
        onProgress: setProgress,
        signal: controller.signal,
      });

      if (result.ok) {
        await onSaveGeneratedProject({
          script: trimmedScript,
          options: effectiveOptions,
          plan: result.plan,
          modelUsed: result.modelUsed,
        });
      }
    } finally {
      abortControllerRef.current = null;
      isSubmittingRef.current = false;
      setIsGenerating(false);
    }
  };

  const handleCreateClick = async () => {
    if (isSubmittingRef.current || isGenerating) return;

    if (!trimmedScript) {
      setEmptyHint(true);
      textareaRef.current?.focus();
      return;
    }

    setEmptyHint(false);
    setProgress({ stage: 'idle', activeModel: null, isRepair: false });

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setMissingKeyBanner(true);
      setLengthMismatch(null);
      return;
    }

    setMissingKeyBanner(false);

    const fit = assessScriptLengthFit(trimmedScript, options.length);
    if (fit.status !== 'ok') {
      setLengthMismatch(fit);
      return;
    }

    await runGeminiGeneration(apiKey, options);
  };

  const handleProceedWithLength = async (chosenLength: VideoLength) => {
    if (isSubmittingRef.current || isGenerating) return;
    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setLengthMismatch(null);
      setMissingKeyBanner(true);
      return;
    }

    const updatedOptions: ProjectOptions =
      chosenLength === options.length
        ? options
        : { ...options, length: chosenLength };

    if (chosenLength !== options.length) {
      await onOptionsChange(updatedOptions);
    }

    await runGeminiGeneration(apiKey, updatedOptions);
  };

  const handleCancelGeneration = () => {
    abortControllerRef.current?.abort();
  };

  const handleSelectExample = (exampleScript: string) => {
    onScriptChange(exampleScript);
    setEmptyHint(false);
    setLengthMismatch(null);
    setMissingKeyBanner(false);
    textareaRef.current?.focus();
  };

  const handleConfirmDelete = async () => {
    if (!pendingDeleteId) return;
    const idToDelete = pendingDeleteId;
    setPendingDeleteId(null);
    await onDeleteProject(idToDelete);
  };

  const handleDismissGuide = () => {
    try {
      window.localStorage.setItem(GUIDE_DISMISSED_KEY, '1');
      window.dispatchEvent(new Event(GUIDE_CHANGE_EVENT));
    } catch {
      // ignore storage failure
    }
  };

  const handleQuickImportBackup = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || importBusy) return;

    setImportBusy(true);
    setImportFeedback(null);
    try {
      const text = await file.text();
      const parsed: unknown = JSON.parse(text);
      const res = await importProjectsBackupBundle(parsed);
      await onImportedBackup();
      setImportFeedback({
        type: 'success',
        text: `${STRINGS.settings.backupImportSuccessPrefix} ${res.importedProjects}টি প্রজেক্ট`,
      });
    } catch {
      setImportFeedback({
        type: 'error',
        text: STRINGS.settings.backupImportInvalid,
      });
    } finally {
      setImportBusy(false);
    }
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left / Main: Script Composer */}
        <section
          aria-labelledby="home-composer-heading"
          className="lg:col-span-7"
        >
          <div className="mb-5">
            <h1
              id="home-composer-heading"
              className="text-balance text-2xl font-semibold tracking-tight text-[#F3F4F8] sm:text-3xl"
            >
              {STRINGS.home.heading}
            </h1>
            <p className="mt-2 max-w-2xl text-sm leading-relaxed text-[#A1A7B8] sm:text-base">
              {STRINGS.home.subheading}
            </p>
          </div>

          {!guideDismissed ? (
            <div className="mb-5 rounded-2xl border border-[#6D6AF6]/30 bg-[#141724] p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="flex items-center gap-2 text-xs font-semibold text-[#F3F4F8] sm:text-sm">
                  <HelpCircle
                    className="h-4 w-4 shrink-0 text-[#8A87FA]"
                    aria-hidden="true"
                  />
                  <span>{STRINGS.home.guideTitle}</span>
                </div>
                <button
                  type="button"
                  onClick={handleDismissGuide}
                  aria-label={STRINGS.home.guideDismiss}
                  className="flex min-h-[36px] min-w-[36px] shrink-0 items-center justify-center rounded-lg text-[#A1A7B8] hover:bg-white/[0.06] hover:text-white"
                >
                  <X className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
              <ol className="mt-2.5 space-y-1.5 text-xs leading-relaxed text-[#A1A7B8]">
                {STRINGS.home.guideSteps.map((step, idx) => (
                  <li key={idx} className="flex items-start gap-2">
                    <span className="mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-[#6D6AF6]/25 text-[10px] font-semibold text-[#C5C3FF]">
                      {idx + 1}
                    </span>
                    <span>{step}</span>
                  </li>
                ))}
              </ol>
              <button
                type="button"
                onClick={handleDismissGuide}
                className="mt-3 min-h-[36px] rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3 text-xs font-medium text-[#E2E5EE] hover:bg-[#252B3D]"
              >
                {STRINGS.home.guideDismiss}
              </button>
            </div>
          ) : null}

          <div className="rounded-2xl border border-white/[0.08] bg-[#141721] p-4 sm:p-5">
            <div className="mb-2.5 flex items-center justify-between gap-3">
              <label
                htmlFor="jexra-script-input"
                className="text-sm font-medium text-[#E2E5EE]"
              >
                {STRINGS.home.scriptLabel}
              </label>

              {script.length > 0 ? (
                <button
                  type="button"
                  disabled={isGenerating}
                  onClick={() => {
                    onScriptChange('');
                    setEmptyHint(false);
                    setLengthMismatch(null);
                    setProgress({ stage: 'idle', activeModel: null, isRepair: false });
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-3 text-xs font-medium text-[#A1A7B8] transition-colors duration-150 hover:bg-white/[0.05] hover:text-[#F3F4F8] disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0"
                >
                  <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>{STRINGS.home.clearScript}</span>
                </button>
              ) : null}
            </div>

            <textarea
              id="jexra-script-input"
              ref={textareaRef}
              value={script}
              disabled={isGenerating}
              onChange={(event) => {
                onScriptChange(event.target.value);
                setLengthMismatch(null);
                if (emptyHint && event.target.value.trim().length > 0) {
                  setEmptyHint(false);
                }
              }}
              rows={7}
              placeholder={STRINGS.home.scriptPlaceholder}
              className="w-full resize-y rounded-xl border border-white/[0.08] bg-[#0E1119] p-4 text-base leading-relaxed text-[#F3F4F8] placeholder:text-[#6F7689] transition-colors duration-150 focus:border-[#6D6AF6]/70 focus:outline-none focus:ring-2 focus:ring-[#6D6AF6]/25 disabled:opacity-70 min-h-[180px] sm:min-h-[200px]"
            />

            <div className="mt-3 flex flex-wrap items-center justify-between gap-2 text-xs text-[#6F7689] tabular-nums">
              <div className="flex flex-wrap items-center gap-2">
                <span>
                  {wordCount} {STRINGS.home.wordCountSuffix}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {charCount} {STRINGS.home.charCountSuffix}
                </span>
                <span aria-hidden="true">·</span>
                <span>
                  {lineCount} {STRINGS.home.lineCountSuffix}
                </span>
              </div>
              {emptyHint ? (
                <span className="text-amber-300" role="status">
                  {STRINGS.home.emptyScriptHint}
                </span>
              ) : null}
            </div>

            {/* 3 Example Script Chips */}
            <div className="mt-5 border-t border-white/[0.07] pt-4">
              <p className="mb-2.5 text-xs font-medium text-[#A1A7B8]">
                {STRINGS.home.examplesHeading}
              </p>
              <div className="flex flex-wrap gap-2">
                {STRINGS.exampleScripts.map((example) => {
                  const isSelected = script.trim() === example.script.trim();
                  return (
                    <button
                      key={example.id}
                      type="button"
                      disabled={isGenerating}
                      onClick={() => handleSelectExample(example.script)}
                      className={`inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border px-3.5 text-xs font-medium transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap shrink-0 ${
                        isSelected
                          ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                          : 'border-white/[0.08] bg-[#1B1F2C] text-[#D2D6E2] hover:border-white/[0.16] hover:bg-[#222738]'
                      }`}
                    >
                      <Sparkles
                        className="h-3.5 w-3.5 text-[#8A87FA]"
                        aria-hidden="true"
                      />
                      <span>{example.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Compact Generation Settings Row */}
            <div className="mt-5 border-t border-white/[0.07] pt-4">
              <p className="mb-3 text-xs font-medium text-[#A1A7B8]">
                {STRINGS.home.quickOptionsHeading}
              </p>
              <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                <div>
                  <span className="mb-1.5 block text-[11px] text-[#6F7689]">
                    {STRINGS.options.lengthHeading}
                  </span>
                  <div className="grid grid-cols-4 gap-1.5">
                    {LENGTH_CHOICES.map(({ value: len, label }) => {
                      const active = options.length === len;
                      return (
                        <button
                          key={len}
                          type="button"
                          disabled={isGenerating}
                          onClick={() => {
                            setLengthMismatch(null);
                            void onOptionsChange({ ...options, length: len });
                          }}
                          aria-pressed={active}
                          className={`min-h-[44px] rounded-xl border text-xs font-medium tabular-nums transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                            active
                              ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                              : 'border-white/[0.08] bg-[#0E1119] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-white'
                          }`}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-[#6F7689]">
                    {STRINGS.options.aspectRatioHeading}
                  </span>
                  <div className="grid grid-cols-3 gap-1.5">
                    {ASPECT_CHOICES.map((ratio) => {
                      const active = options.aspectRatio === ratio;
                      return (
                        <button
                          key={ratio}
                          type="button"
                          disabled={isGenerating}
                          onClick={() =>
                            void onOptionsChange({
                              ...options,
                              aspectRatio: ratio,
                            })
                          }
                          aria-pressed={active}
                          className={`min-h-[44px] rounded-xl border text-xs font-medium tabular-nums transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                            active
                              ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                              : 'border-white/[0.08] bg-[#0E1119] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-white'
                          }`}
                        >
                          {ratio}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-[#6F7689]">
                    {STRINGS.options.styleHeading}
                  </span>
                  <div className="grid grid-cols-2 gap-1.5">
                    {STYLE_CHOICES.map((st) => {
                      const active = options.style === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          disabled={isGenerating}
                          onClick={() =>
                            void onOptionsChange({ ...options, style: st })
                          }
                          aria-pressed={active}
                          className={`min-h-[44px] rounded-xl border px-2 text-xs font-medium transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                            active
                              ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                              : 'border-white/[0.08] bg-[#0E1119] text-[#A1A7B8] hover:bg-[#1B1F2C] hover:text-white'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>

                <div>
                  <span className="mb-1.5 block text-[11px] text-[#6F7689]">
                    {STRINGS.options.smartText}
                  </span>
                  <button
                    type="button"
                    role="switch"
                    aria-checked={options.smartText}
                    disabled={isGenerating}
                    onClick={() =>
                      void onOptionsChange({
                        ...options,
                        smartText: !options.smartText,
                      })
                    }
                    className={`flex min-h-[44px] w-full items-center justify-between rounded-xl border px-3.5 text-xs font-medium transition-colors duration-150 disabled:opacity-50 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                      options.smartText
                        ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                        : 'border-white/[0.08] bg-[#0E1119] text-[#A1A7B8] hover:bg-[#1B1F2C]'
                    }`}
                  >
                    <span>{STRINGS.options.smartTextDesc}</span>
                    <span className="ml-2 shrink-0 font-semibold text-[#8A87FA]">
                      {options.smartText ? 'চালু' : 'বন্ধ'}
                    </span>
                  </button>
                </div>
              </div>

              {/* Compact Reference Style Row */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.07] bg-[#0E1119] px-3.5 py-2.5">
                <div className="flex min-w-0 items-center gap-2.5">
                  <Palette
                    className="h-4 w-4 shrink-0 text-[#8A87FA]"
                    aria-hidden="true"
                  />
                  <div className="min-w-0">
                    <p className="truncate text-xs font-medium text-[#E2E5EE]">
                      {referenceStyle
                        ? `${STRINGS.options.referenceStyleActiveLabel}: ${referenceStyle.name}`
                        : STRINGS.options.referenceVideoPlaceholder}
                    </p>
                    <p className="truncate text-[11px] text-[#6F7689]">
                      {referenceStyle
                        ? `${referenceStyle.mappedStyle} · ${STRINGS.referenceStyle.motionEnergyOptions[referenceStyle.motionEnergy]}`
                        : STRINGS.options.referenceVideoLimitsHint}
                    </p>
                  </div>
                </div>

                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isGenerating}
                    onClick={() => setRefStyleModalOpen(true)}
                    className="min-h-[38px] rounded-lg border border-white/[0.1] bg-[#1B1F2C] px-3 text-xs font-medium text-[#E2E5EE] hover:bg-[#252B3D] disabled:opacity-50 whitespace-nowrap"
                  >
                    {referenceStyle
                      ? STRINGS.options.referenceStyleEditCta
                      : STRINGS.options.referenceVideoHeading}
                  </button>
                  {referenceStyle ? (
                    <button
                      type="button"
                      disabled={isGenerating}
                      aria-label={STRINGS.options.referenceStyleRemoveCta}
                      onClick={() => void onReferenceStyleChange(undefined)}
                      className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg border border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] hover:bg-red-500/15 hover:text-red-300"
                    >
                      <X className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  ) : null}
                </div>
              </div>
            </div>

            {/* Missing API Key Banner */}
            {missingKeyBanner ? (
              <div
                role="alert"
                className="mt-5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4"
              >
                <div className="flex items-start gap-3">
                  <KeyRound
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#F3F4F8]">
                      {STRINGS.home.missingKeyTitle}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-100/85">
                      {STRINGS.home.missingKeyBody}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      <button
                        type="button"
                        onClick={onOpenSettings}
                        className="inline-flex min-h-[44px] items-center rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                      >
                        {STRINGS.home.goToSettingsCta}
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          void onSaveDraftWithSample(trimmedScript, options)
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.12] bg-[#1B1F2C] px-4 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#242A3B]"
                      >
                        {STRINGS.home.saveDraftOnlyCta}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Script Length Mismatch Choice Card */}
            {lengthMismatch ? (
              <div
                role="status"
                className="mt-5 rounded-2xl border border-amber-500/35 bg-amber-500/10 p-4"
              >
                <div className="flex items-start gap-3">
                  <AlertTriangle
                    className="mt-0.5 h-5 w-5 shrink-0 text-amber-300"
                    aria-hidden="true"
                  />
                  <div className="min-w-0 flex-1">
                    <p className="text-sm font-semibold text-[#F3F4F8]">
                      {lengthMismatch.status === 'too_short'
                        ? STRINGS.home.lengthMismatchTooShortTitle
                        : STRINGS.home.lengthMismatchTooLongTitle}
                    </p>
                    <p className="mt-1 text-xs leading-relaxed text-amber-100/85">
                      {lengthMismatch.message}
                    </p>
                    <div className="mt-3 flex flex-wrap gap-2">
                      {lengthMismatch.recommendedLength !== options.length ? (
                        <button
                          type="button"
                          onClick={() =>
                            void handleProceedWithLength(
                              lengthMismatch.recommendedLength
                            )
                          }
                          className="inline-flex min-h-[44px] items-center rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8]"
                        >
                          {STRINGS.home.useRecommendedLengthCta} (
                          {lengthMismatch.recommendedLength})
                        </button>
                      ) : null}
                      <button
                        type="button"
                        onClick={() =>
                          void handleProceedWithLength(options.length)
                        }
                        className="inline-flex min-h-[44px] items-center rounded-xl border border-white/[0.12] bg-[#1B1F2C] px-4 text-xs font-medium text-[#E2E5EE] transition-colors duration-150 hover:bg-[#242A3B]"
                      >
                        {STRINGS.home.proceedCurrentLengthCta} ({options.length})
                      </button>
                      <button
                        type="button"
                        onClick={() => {
                          setLengthMismatch(null);
                          textareaRef.current?.focus();
                        }}
                        className="inline-flex min-h-[44px] items-center rounded-xl px-3 text-xs font-medium text-[#A1A7B8] hover:text-white"
                      >
                        {STRINGS.home.editScriptCta}
                      </button>
                    </div>
                  </div>
                </div>
              </div>
            ) : null}

            {/* Real Generation Stage Status */}
            {progress.stage !== 'idle' ? (
              <div className="mt-5">
                <GenerationStatusCard
                  progress={progress}
                  onCancel={handleCancelGeneration}
                  showSettingsAction={
                    progress.stage === 'error' &&
                    progress.message === STRINGS.generation.errorInvalidKey
                  }
                  onOpenSettings={onOpenSettings}
                />
              </div>
            ) : null}

            {/* Primary Action */}
            <div className="mt-5">
              <button
                type="button"
                onClick={handleCreateClick}
                disabled={isGenerating}
                className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-6 text-base font-semibold text-white transition-all duration-150 hover:bg-[#7A77F8] active:scale-[0.99] disabled:cursor-not-allowed disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
              >
                {isGenerating ? (
                  <>
                    <Loader2
                      className="h-4 w-4 shrink-0 animate-spin"
                      aria-hidden="true"
                    />
                    <span>{STRINGS.home.generatingCta}</span>
                  </>
                ) : (
                  <>
                    <span>{STRINGS.home.createVideoCta}</span>
                    <ArrowRight
                      className="h-4 w-4 shrink-0"
                      aria-hidden="true"
                    />
                  </>
                )}
              </button>
            </div>
          </div>
        </section>

        {/* Right: Recent Projects */}
        <section
          aria-labelledby="home-recent-heading"
          className="lg:col-span-5"
        >
          <div className="mb-3.5 flex items-center justify-between gap-3">
            <div className="flex items-center gap-2">
              <h2
                id="home-recent-heading"
                className="text-base font-semibold text-[#F3F4F8]"
              >
                {STRINGS.home.recentHeading}
              </h2>
              {projectsLoaded && projects.length > 0 ? (
                <span className="text-xs text-[#6F7689] tabular-nums">
                  {projects.length}
                </span>
              ) : null}
            </div>

            <div>
              <input
                ref={backupInputRef}
                type="file"
                accept=".json,application/json"
                onChange={(e) => void handleQuickImportBackup(e)}
                className="hidden"
              />
              <button
                type="button"
                disabled={importBusy}
                onClick={() => backupInputRef.current?.click()}
                className="inline-flex min-h-[36px] items-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-xs font-medium text-[#A1A7B8] transition-colors hover:bg-[#1B1F2C] hover:text-white disabled:opacity-50 whitespace-nowrap"
              >
                <Upload className="h-3.5 w-3.5 text-[#8A87FA]" aria-hidden="true" />
                <span>{STRINGS.home.importBackupQuickCta}</span>
              </button>
            </div>
          </div>

          {importFeedback ? (
            <div
              role="status"
              className={`mb-3 rounded-xl border px-3.5 py-2 text-xs ${
                importFeedback.type === 'success'
                  ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                  : 'border-red-500/30 bg-red-500/10 text-red-300'
              }`}
            >
              {importFeedback.text}
            </div>
          ) : null}

          {!projectsLoaded ? (
            <div
              aria-busy="true"
              className="space-y-3 rounded-2xl border border-white/[0.08] bg-[#141721] p-4"
            >
              {[1, 2, 3].map((item) => (
                <div
                  key={item}
                  className="h-[64px] animate-pulse rounded-xl bg-[#1B1F2C]"
                />
              ))}
            </div>
          ) : projects.length === 0 ? (
            <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.08] bg-[#141721] px-6 py-10 text-center">
              <div className="flex h-11 w-11 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#A1A7B8]">
                <Film className="h-5 w-5" aria-hidden="true" />
              </div>
              <p className="mt-3 text-sm font-medium text-[#E2E5EE]">
                {STRINGS.home.recentEmptyTitle}
              </p>
              <p className="mt-1 max-w-xs text-xs leading-relaxed text-[#6F7689]">
                {STRINGS.home.recentEmptyBody}
              </p>
            </div>
          ) : (
            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
              {projects.map((project) => (
                <div
                  key={project.id}
                  className="flex items-center gap-2 px-3 py-2.5 transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl hover:bg-white/[0.025]"
                >
                  <button
                    type="button"
                    onClick={() => onOpenProject(project)}
                    className="flex min-h-[52px] min-w-0 flex-1 flex-col items-start justify-center rounded-xl px-2 py-1 text-left focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                  >
                    <span className="w-full truncate text-sm font-medium text-[#F3F4F8]">
                      {project.title}
                    </span>
                    <span className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#6F7689] tabular-nums">
                      <span className="inline-flex items-center gap-1">
                        <Clock className="h-3 w-3" aria-hidden="true" />
                        {formatRelativeTimeBn(project.updatedAt)}
                      </span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.aspectRatio}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.length}</span>
                      <span aria-hidden="true">·</span>
                      <span>{project.options.style}</span>
                      <span aria-hidden="true">·</span>
                      <span
                        className={
                          project.planSource === 'generated'
                            ? 'text-[#8A87FA]'
                            : 'text-[#6F7689]'
                        }
                      >
                        {project.planSource === 'generated'
                          ? project.generatedWithModel ||
                            STRINGS.studio.generatedLabel
                          : STRINGS.studio.sampleBadge}
                      </span>
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => setPendingDeleteId(project.id)}
                    aria-label={`${STRINGS.home.deleteProjectAria}: ${project.title}`}
                    className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#6F7689] transition-colors duration-150 hover:bg-red-500/12 hover:text-red-400 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400"
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                  </button>
                </div>
              ))}
            </div>
          )}
        </section>
      </div>

      <ConfirmDialog
        open={pendingDeleteId !== null}
        title={STRINGS.home.deleteDialogTitle}
        body={STRINGS.home.deleteDialogBody}
        confirmLabel={STRINGS.home.confirmDelete}
        cancelLabel={STRINGS.home.cancel}
        onConfirm={handleConfirmDelete}
        onCancel={() => setPendingDeleteId(null)}
      />

      <ReferenceStyleModal
        open={refStyleModalOpen}
        activeStyle={referenceStyle}
        settings={settings}
        onApplyStyle={async (profile) => {
          await onReferenceStyleChange(profile);
        }}
        onRemoveStyle={async () => {
          await onReferenceStyleChange(undefined);
        }}
        onOpenSettings={onOpenSettings}
        onClose={() => setRefStyleModalOpen(false)}
      />
    </div>
  );
}
