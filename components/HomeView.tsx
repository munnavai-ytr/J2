'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertTriangle,
  Captions,
  Check,
  ChevronDown,
  Clock,
  Eraser,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  Mic,
  Palette,
  RectangleHorizontal,
  RectangleVertical,
  Sparkles,
  Square,
  Volume2,
  X,
} from 'lucide-react';
import {
  isWebCryptoAvailable,
  loadDecryptedApiKey,
  saveEncryptedApiKey,
} from '@/lib/crypto';
import { testGeminiApiKey } from '@/lib/gemini-key';
import { testGeminiVoice } from '@/lib/gemini-tts';
import { TEXT_MODELS, TTS_VOICES } from '@/lib/models';
import {
  MAX_VIDEO_SECONDS,
  MIN_VIDEO_SECONDS,
  assessScriptLengthFit,
  clampVideoSeconds,
  estimateAutoVideoSeconds,
  formatLengthBadge,
} from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  AspectRatio,
  KeyTestStatus,
  ProjectOptions,
  ReferenceStyleProfile,
  Resolution,
  ScriptFitAssessment,
  VideoLengthConfig,
  VideoStyle,
  VoiceMode,
} from '@/lib/types';
import BottomSheetModal from './BottomSheetModal';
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
  voiceMode: VoiceMode;
  onVoiceModeChange: (mode: VoiceMode) => void;
  voiceName: string;
  onVoiceNameChange: (name: string) => void;
  settings: AppSettingsRecord;
  onUpdateSettings: (nextSettings: AppSettingsRecord) => Promise<void>;
  onLaunchWorkspace: (payload: {
    script: string;
    options: ProjectOptions;
    referenceStyle?: ReferenceStyleProfile;
    voiceMode: VoiceMode;
    voiceName: string;
    autoGenerate: boolean;
  }) => Promise<void>;
  onOpenSettings: () => void;
}

const RATIO_OPTIONS: readonly {
  value: AspectRatio;
  label: string;
  Icon: typeof RectangleVertical;
}[] = [
  { value: '9:16', label: '9:16', Icon: RectangleVertical },
  { value: '16:9', label: '16:9', Icon: RectangleHorizontal },
  { value: '1:1', label: '1:1', Icon: Square },
];

const STYLE_CHOICES: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

const RESOLUTION_CHOICES: readonly Resolution[] = ['720p', '1080p'];
const QUICK_DURATION_PRESETS = [15, 30, 60, 120, 180] as const;

export default function HomeView({
  script,
  onScriptChange,
  options,
  onOptionsChange,
  referenceStyle,
  onReferenceStyleChange,
  voiceMode,
  onVoiceModeChange,
  voiceName,
  onVoiceNameChange,
  settings,
  onUpdateSettings,
  onLaunchWorkspace,
  onOpenSettings,
}: HomeViewProps) {
  const textareaRef = useRef<HTMLTextAreaElement | null>(null);
  const voicePreviewAbortRef = useRef<AbortController | null>(null);
  const voicePreviewCtxRef = useRef<AudioContext | null>(null);
  const voicePreviewSrcRef = useRef<AudioBufferSourceNode | null>(null);

  const [emptyHint, setEmptyHint] = useState(false);
  const [moreOpen, setMoreOpen] = useState(false);

  // Sheet states
  const [lengthSheetOpen, setLengthSheetOpen] = useState(false);
  const [ratioSheetOpen, setRatioSheetOpen] = useState(false);
  const [voiceSheetOpen, setVoiceSheetOpen] = useState(false);
  const [refStyleModalOpen, setRefStyleModalOpen] = useState(false);

  // Inline API key gate sheet
  const [apiKeySheetOpen, setApiKeySheetOpen] = useState(false);
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [showKey, setShowKey] = useState(false);
  const [keyError, setKeyError] = useState<string | null>(null);
  const [keyTestStatus, setKeyTestStatus] = useState<KeyTestStatus>({
    state: 'idle',
  });
  const [savingKey, setSavingKey] = useState(false);

  // Length mismatch choice sheet
  const [lengthMismatch, setLengthMismatch] =
    useState<ScriptFitAssessment | null>(null);
  const [launching, setLaunching] = useState(false);

  // Voice test state inside Voice sheet
  const [testingVoiceId, setTestingVoiceId] = useState<string | null>(null);
  const [voiceTestError, setVoiceTestError] = useState<string | null>(null);

  useEffect(() => {
    return () => {
      voicePreviewAbortRef.current?.abort();
      try {
        voicePreviewSrcRef.current?.stop();
      } catch {
        // ignore
      }
      if (
        voicePreviewCtxRef.current &&
        voicePreviewCtxRef.current.state !== 'closed'
      ) {
        voicePreviewCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const trimmedScript = script.trim();
  const charCount = script.length;
  const autoEstimatedSec = estimateAutoVideoSeconds(trimmedScript);
  const currentRatioOption =
    RATIO_OPTIONS.find((item) => item.value === options.aspectRatio) ??
    RATIO_OPTIONS[0];
  const CurrentRatioIcon = currentRatioOption.Icon;

  const updateOptionsAndDefaults = async (nextOptions: ProjectOptions) => {
    await onOptionsChange(nextOptions);
    await onUpdateSettings({
      ...settings,
      defaultOptions: {
        voice: nextOptions.voice,
        soundEffects: nextOptions.soundEffects,
        subtitles: nextOptions.subtitles,
        smartText: nextOptions.smartText,
        aspectRatio: nextOptions.aspectRatio,
        resolution: nextOptions.resolution,
        style: nextOptions.style,
      },
    });
  };

  const toggleFeature = (
    field: 'voice' | 'soundEffects' | 'subtitles' | 'smartText'
  ) => {
    void updateOptionsAndDefaults({
      ...options,
      [field]: !options[field],
    });
  };

  const launchIntoWorkspace = async (effectiveOptions: ProjectOptions) => {
    if (launching) return;
    setLaunching(true);
    try {
      await onLaunchWorkspace({
        script: trimmedScript,
        options: effectiveOptions,
        referenceStyle,
        voiceMode,
        voiceName,
        autoGenerate: true,
      });
    } finally {
      setLaunching(false);
    }
  };

  const handleGenerateClick = async () => {
    if (launching) return;

    if (!trimmedScript) {
      setEmptyHint(true);
      textareaRef.current?.focus();
      return;
    }

    setEmptyHint(false);

    const savedKey = await loadDecryptedApiKey().catch(() => null);
    if (!savedKey) {
      setKeyError(null);
      setKeyTestStatus({ state: 'idle' });
      setApiKeySheetOpen(true);
      return;
    }

    if (options.length.mode === 'custom') {
      const fit = assessScriptLengthFit(trimmedScript, options.length);
      if (fit.status !== 'ok') {
        setLengthMismatch(fit);
        return;
      }
    }

    await launchIntoWorkspace(options);
  };

  const handleProceedLengthChoice = async (chosen: VideoLengthConfig) => {
    setLengthMismatch(null);
    const same =
      chosen.mode === options.length.mode &&
      chosen.seconds === options.length.seconds;
    const nextOptions = same ? options : { ...options, length: chosen };
    if (!same) {
      await onOptionsChange(nextOptions);
    }
    await launchIntoWorkspace(nextOptions);
  };

  const handleTestKeyInSheet = async () => {
    setKeyError(null);
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setKeyError(STRINGS.settings.keyEmptyError);
      return;
    }
    setKeyTestStatus({ state: 'testing' });
    const res = await testGeminiApiKey(trimmed);
    setKeyTestStatus(res.status);
    if (res.status.state === 'valid' && res.availability) {
      await onUpdateSettings({
        ...settings,
        modelAvailability: res.availability,
        lastKeyTestAt: res.status.testedAt,
        lastKeyModelCount: res.status.modelCount,
      });
    }
  };

  const handleSaveKeyAndContinue = async () => {
    setKeyError(null);
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setKeyError(STRINGS.settings.keyEmptyError);
      return;
    }
    if (!isWebCryptoAvailable()) {
      setKeyError(STRINGS.settings.encryptionUnavailable);
      return;
    }

    setSavingKey(true);
    try {
      await saveEncryptedApiKey(trimmed);
      setApiKeySheetOpen(false);
      if (options.length.mode === 'custom') {
        const fit = assessScriptLengthFit(trimmedScript, options.length);
        if (fit.status !== 'ok') {
          setLengthMismatch(fit);
          return;
        }
      }
      await launchIntoWorkspace(options);
    } catch {
      setKeyError(STRINGS.settings.encryptionUnavailable);
    } finally {
      setSavingKey(false);
    }
  };

  const handleTestVoiceSample = async (targetVoiceId: string) => {
    setVoiceTestError(null);
    if (testingVoiceId) {
      voicePreviewAbortRef.current?.abort();
      try {
        voicePreviewSrcRef.current?.stop();
      } catch {
        // ignore
      }
      setTestingVoiceId(null);
      return;
    }

    const key = await loadDecryptedApiKey().catch(() => null);
    if (!key) {
      setVoiceTestError(STRINGS.audio.ttsMissingKeyError);
      return;
    }

    setTestingVoiceId(targetVoiceId);
    const controller = new AbortController();
    voicePreviewAbortRef.current = controller;

    try {
      const res = await testGeminiVoice({
        apiKey: key,
        voiceName: targetVoiceId,
        preferredModel: settings.selectedVoiceModel,
        modelAvailability: settings.modelAvailability,
        signal: controller.signal,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        if (
          !voicePreviewCtxRef.current ||
          voicePreviewCtxRef.current.state === 'closed'
        ) {
          voicePreviewCtxRef.current = new AudioCtx();
        }
        const ctx = voicePreviewCtxRef.current;
        await ctx.resume().catch(() => {});
        const decoded = await ctx.decodeAudioData(res.wavBytes.slice(0));
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        voicePreviewSrcRef.current = src;
        src.onended = () => {
          if (voicePreviewSrcRef.current === src) {
            voicePreviewSrcRef.current = null;
            setTestingVoiceId(null);
          }
        };
        src.start();
      } else {
        setTestingVoiceId(null);
      }
    } catch (err) {
      const isAbort =
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError');
      if (!isAbort) {
        setVoiceTestError(
          err instanceof Error && err.message
            ? err.message
            : STRINGS.audio.ttsNoAudioError
        );
      }
      setTestingVoiceId(null);
    } finally {
      voicePreviewAbortRef.current = null;
    }
  };

  const toggleTiles = [
    {
      key: 'voice' as const,
      label: STRINGS.options.voice,
      Icon: Mic,
      checked: options.voice,
    },
    {
      key: 'soundEffects' as const,
      label: STRINGS.options.soundEffects,
      Icon: Volume2,
      checked: options.soundEffects,
    },
    {
      key: 'subtitles' as const,
      label: STRINGS.options.subtitles,
      Icon: Captions,
      checked: options.subtitles,
    },
    {
      key: 'smartText' as const,
      label: STRINGS.options.smartText,
      Icon: Sparkles,
      checked: options.smartText,
    },
  ];

  const isAutoModel = settings.textModelMode !== 'specific';

  return (
    <div className="relative overflow-x-hidden">
      {/* Subtle static ambient glow */}
      <div
        aria-hidden="true"
        className="jexra-ambient-glow pointer-events-none fixed inset-x-0 top-12 mx-auto h-72 w-full max-w-[720px] opacity-80"
      />

      <div className="relative z-10 mx-auto w-full max-w-[720px] px-4 pt-5 pb-28 sm:px-6 sm:pt-8 sm:pb-12">
        <h1 className="mb-4 text-balance text-2xl font-semibold tracking-tight text-[#F2EFE9] sm:text-3xl">
          {STRINGS.home.heroTitle}
        </h1>

        {/* Script composer card */}
        <section
          aria-label="Script"
          className="jexra-surface rounded-2xl p-3.5 sm:p-5"
        >
          <textarea
            id="jexra-script-input"
            ref={textareaRef}
            value={script}
            onChange={(e) => {
              onScriptChange(e.target.value);
              if (emptyHint && e.target.value.trim().length > 0) {
                setEmptyHint(false);
              }
            }}
            rows={7}
            placeholder={STRINGS.home.scriptPlaceholder}
            className="min-h-[175px] w-full resize-y rounded-xl border border-white/[0.07] bg-[#0A0C10]/80 p-3.5 text-base leading-relaxed text-[#F2EFE9] placeholder:text-[#8A92A0] transition-colors duration-150 focus:border-[#FFB454]/65 focus:outline-none sm:min-h-[205px] sm:p-4"
          />

          <div className="mt-2.5 flex items-center justify-between gap-2 text-xs text-[#8A92A0] tabular-nums">
            <div className="flex items-center gap-3">
              <span>
                {charCount} {STRINGS.home.charsSuffix}
              </span>
              {emptyHint ? (
                <span role="status" className="text-[#F2616F]">
                  {STRINGS.home.emptyScriptHint}
                </span>
              ) : null}
            </div>

            {script.length > 0 ? (
              <button
                type="button"
                onClick={() => {
                  onScriptChange('');
                  setEmptyHint(false);
                  textareaRef.current?.focus();
                }}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-lg px-2.5 text-xs font-medium text-[#A7ADB8] transition-colors hover:bg-white/[0.06] hover:text-[#F2EFE9]"
              >
                <Eraser className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{STRINGS.home.clearScript}</span>
              </button>
            ) : null}
          </div>

          {/* Example chips: hidden immediately once script has text */}
          {script.length === 0 ? (
            <div className="mt-3 flex flex-wrap gap-2 border-t border-white/[0.07] pt-3">
              {STRINGS.exampleScripts.map((example) => (
                <button
                  key={example.id}
                  type="button"
                  onClick={() => {
                    onScriptChange(example.script);
                    setEmptyHint(false);
                    textareaRef.current?.focus();
                  }}
                  className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl border border-white/[0.07] bg-[#181D26] px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/45 hover:bg-[#1F2530]"
                >
                  <Sparkles
                    className="h-3.5 w-3.5 text-[#FFB454]"
                    aria-hidden="true"
                  />
                  <span>{example.label}</span>
                </button>
              ))}
            </div>
          ) : null}
        </section>

        {/* Compact interactive option chips */}
        <section aria-label="Video setup" className="mt-4 space-y-3">
          <div className="flex flex-wrap items-center gap-2">
            {/* Length chip */}
            <button
              type="button"
              onClick={() => setLengthSheetOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.08] bg-[#11151B] px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/45 hover:bg-[#181D26] tabular-nums"
            >
              <Clock className="h-3.5 w-3.5 text-[#FFB454]" aria-hidden="true" />
              <span>{formatLengthBadge(options.length, trimmedScript)}</span>
            </button>

            {/* Ratio chip */}
            <button
              type="button"
              onClick={() => setRatioSheetOpen(true)}
              className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-white/[0.08] bg-[#11151B] px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/45 hover:bg-[#181D26] tabular-nums"
            >
              <CurrentRatioIcon
                className="h-3.5 w-3.5 text-[#FFB454]"
                aria-hidden="true"
              />
              <span>{options.aspectRatio}</span>
            </button>

            {/* Reference style chip (+ inline remove when active) */}
            <div className="inline-flex items-center overflow-hidden rounded-xl border border-white/[0.08] bg-[#11151B]">
              <button
                type="button"
                onClick={() => setRefStyleModalOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:bg-[#181D26]"
              >
                <Palette
                  className="h-3.5 w-3.5 text-[#FFB454]"
                  aria-hidden="true"
                />
                {referenceStyle ? (
                  <>
                    <span className="max-w-[120px] truncate">
                      {referenceStyle.name}
                    </span>
                    <span className="flex -space-x-1">
                      {[
                        referenceStyle.colors.bgPrimary,
                        referenceStyle.colors.accent,
                      ].map((c, idx) => (
                        <span
                          key={idx}
                          className="h-3 w-3 rounded-full border border-white/25"
                          style={{ backgroundColor: c }}
                        />
                      ))}
                    </span>
                  </>
                ) : (
                  <span>{STRINGS.home.referenceNone}</span>
                )}
              </button>

              {referenceStyle ? (
                <button
                  type="button"
                  onClick={() => void onReferenceStyleChange(undefined)}
                  aria-label={STRINGS.home.referenceRemoveAria}
                  title={STRINGS.home.referenceRemoveAria}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center border-l border-white/[0.07] text-[#A7ADB8] transition-colors hover:bg-[#F2616F]/15 hover:text-[#F2616F]"
                >
                  <X className="h-3.5 w-3.5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            {/* Voice source chip (visible ONLY when Voice is ON) */}
            {options.voice ? (
              <button
                type="button"
                onClick={() => setVoiceSheetOpen(true)}
                className="inline-flex min-h-[44px] items-center gap-2 rounded-xl border border-[#FFB454]/35 bg-[#FFB454]/10 px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:bg-[#FFB454]/16"
              >
                <Mic className="h-3.5 w-3.5 text-[#FFB454]" aria-hidden="true" />
                <span>
                  {voiceMode === 'own' ? STRINGS.home.voiceOwnShort : voiceName}
                </span>
              </button>
            ) : null}
          </div>

          {/* 2x2 Toggle tiles */}
          <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
            {toggleTiles.map(({ key, label, Icon, checked }) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => toggleFeature(key)}
                className={`flex min-h-[56px] items-center justify-between gap-2 rounded-2xl border px-3.5 text-left transition-all duration-150 ${
                  checked
                    ? 'jexra-active-glow border-[#FFB454]/55 bg-[#FFB454]/12 text-[#F2EFE9]'
                    : 'border-white/[0.07] bg-[#11151B] text-[#A7ADB8] hover:border-white/[0.12] hover:bg-[#181D26] hover:text-[#F2EFE9]'
                }`}
              >
                <span className="flex min-w-0 items-center gap-2.5">
                  <Icon
                    className={`h-4 w-4 shrink-0 ${
                      checked ? 'text-[#FFB454]' : 'text-[#8A92A0]'
                    }`}
                    aria-hidden="true"
                  />
                  <span className="truncate text-sm font-medium">{label}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`h-2 w-2 shrink-0 rounded-full ${
                    checked ? 'bg-[#FFB454]' : 'bg-white/15'
                  }`}
                />
              </button>
            ))}
          </div>

          {/* Collapsed More disclosure */}
          <div className="jexra-surface rounded-2xl">
            <button
              type="button"
              aria-expanded={moreOpen}
              onClick={() => setMoreOpen((prev) => !prev)}
              className="flex min-h-[48px] w-full items-center justify-between px-4 text-sm font-medium text-[#A7ADB8] transition-colors hover:text-[#F2EFE9]"
            >
              <span>{STRINGS.home.moreOptions}</span>
              <ChevronDown
                className={`h-4 w-4 transition-transform duration-150 ${
                  moreOpen ? 'rotate-180 text-[#FFB454]' : ''
                }`}
                aria-hidden="true"
              />
            </button>

            {moreOpen ? (
              <div className="space-y-4 border-t border-white/[0.07] px-4 py-4">
                {/* Visual Style */}
                <div>
                  <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                    {STRINGS.home.styleLabel}
                  </p>
                  <div className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                    {STYLE_CHOICES.map((st) => {
                      const active = options.style === st;
                      return (
                        <button
                          key={st}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            void updateOptionsAndDefaults({
                              ...options,
                              style: st,
                            })
                          }
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                            active
                              ? 'border-[#FFB454]/60 bg-[#FFB454]/14 text-[#F2EFE9]'
                              : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]'
                          }`}
                        >
                          {st}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Resolution */}
                <div>
                  <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                    {STRINGS.home.resolutionLabel}
                  </p>
                  <div className="grid grid-cols-2 gap-2">
                    {RESOLUTION_CHOICES.map((res) => {
                      const active = options.resolution === res;
                      return (
                        <button
                          key={res}
                          type="button"
                          aria-pressed={active}
                          onClick={() =>
                            void updateOptionsAndDefaults({
                              ...options,
                              resolution: res,
                            })
                          }
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium tabular-nums transition-colors ${
                            active
                              ? 'border-[#FFB454]/60 bg-[#FFB454]/14 text-[#F2EFE9]'
                              : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]'
                          }`}
                        >
                          {res}
                        </button>
                      );
                    })}
                  </div>
                </div>

                {/* Text Model */}
                <div>
                  <p className="mb-2 text-xs font-medium text-[#A7ADB8]">
                    {STRINGS.home.modelLabel}
                  </p>
                  <div className="flex flex-wrap gap-2">
                    <button
                      type="button"
                      aria-pressed={isAutoModel}
                      onClick={() =>
                        void onUpdateSettings({
                          ...settings,
                          textModelMode: 'auto',
                        })
                      }
                      className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                        isAutoModel
                          ? 'border-[#FFB454]/60 bg-[#FFB454]/14 text-[#F2EFE9]'
                          : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      {STRINGS.home.modelAuto}
                    </button>

                    {TEXT_MODELS.map((m) => {
                      const unavailable =
                        settings.modelAvailability !== null &&
                        settings.modelAvailability[m.id] === false;
                      const active =
                        !isAutoModel && settings.selectedTextModel === m.id;
                      return (
                        <button
                          key={m.id}
                          type="button"
                          disabled={unavailable}
                          aria-pressed={active}
                          onClick={() =>
                            void onUpdateSettings({
                              ...settings,
                              textModelMode: 'specific',
                              selectedTextModel: m.id,
                            })
                          }
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors disabled:opacity-45 ${
                            active
                              ? 'border-[#FFB454]/60 bg-[#FFB454]/14 text-[#F2EFE9]'
                              : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]'
                          }`}
                        >
                          {m.name}
                        </button>
                      );
                    })}
                  </div>
                </div>
              </div>
            ) : null}
          </div>
        </section>

        {/* Primary CTA (sticky bottom bar on mobile, normal block on sm+) */}
        <div className="jexra-glass-bar fixed inset-x-0 bottom-0 z-30 border-t border-white/[0.07] px-4 py-3 sm:static sm:mt-5 sm:border-0 sm:bg-transparent sm:p-0 sm:backdrop-blur-none">
          <div className="mx-auto max-w-[720px]">
            <button
              type="button"
              disabled={launching}
              onClick={() => void handleGenerateClick()}
              className="jexra-btn-primary flex min-h-[48px] w-full items-center justify-center gap-2 rounded-2xl px-6 text-base font-semibold active:scale-[0.99] disabled:opacity-60"
            >
              {launching ? (
                <Loader2 className="h-4 w-4 animate-spin" aria-hidden="true" />
              ) : (
                <Sparkles className="h-4 w-4" aria-hidden="true" />
              )}
              <span>
                {launching ? STRINGS.home.generatingCta : STRINGS.home.generateCta}
              </span>
            </button>
          </div>
        </div>
      </div>

      {/* Length Sheet */}
      <BottomSheetModal
        open={lengthSheetOpen}
        onClose={() => setLengthSheetOpen(false)}
        title={STRINGS.home.lengthChip}
        size="sm"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#0A0C10] p-1">
            {(['auto', 'custom'] as const).map((mode) => {
              const active = options.length.mode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() =>
                    void onOptionsChange({
                      ...options,
                      length: {
                        mode,
                        seconds:
                          mode === 'auto'
                            ? autoEstimatedSec
                            : clampVideoSeconds(options.length.seconds),
                      },
                    })
                  }
                  className={`min-h-[44px] rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'jexra-btn-primary'
                      : 'text-[#A7ADB8] hover:text-[#F2EFE9]'
                  }`}
                >
                  {mode === 'auto'
                    ? STRINGS.home.lengthAuto
                    : STRINGS.home.lengthCustom}
                </button>
              );
            })}
          </div>

          {options.length.mode === 'auto' ? (
            <div className="flex items-center justify-between rounded-xl border border-white/[0.07] bg-[#11151B] px-4 py-3.5">
              <span className="text-sm text-[#A7ADB8]">
                {STRINGS.home.lengthEstimateLabel}
              </span>
              <span className="font-mono text-lg font-semibold text-[#FFB454] tabular-nums">
                {autoEstimatedSec}
                {STRINGS.home.lengthSecondsSuffix}
              </span>
            </div>
          ) : (
            <div className="space-y-3">
              <div className="flex items-center justify-between">
                <span className="text-xs font-medium text-[#A7ADB8]">
                  {STRINGS.home.lengthSliderLabel}
                </span>
                <span className="font-mono text-sm font-semibold text-[#FFB454] tabular-nums">
                  {options.length.seconds}
                  {STRINGS.home.lengthSecondsSuffix}
                </span>
              </div>

              <input
                type="range"
                min={MIN_VIDEO_SECONDS}
                max={MAX_VIDEO_SECONDS}
                step={5}
                value={clampVideoSeconds(options.length.seconds)}
                onChange={(e) =>
                  void onOptionsChange({
                    ...options,
                    length: {
                      mode: 'custom',
                      seconds: clampVideoSeconds(Number(e.target.value)),
                    },
                  })
                }
                aria-label={STRINGS.home.lengthSliderLabel}
                className="h-8 w-full cursor-pointer accent-[#FFB454]"
              />

              <div className="grid grid-cols-5 gap-1.5">
                {QUICK_DURATION_PRESETS.map((sec) => {
                  const active = options.length.seconds === sec;
                  return (
                    <button
                      key={sec}
                      type="button"
                      onClick={() =>
                        void onOptionsChange({
                          ...options,
                          length: { mode: 'custom', seconds: sec },
                        })
                      }
                      className={`min-h-[40px] rounded-xl border text-xs font-medium tabular-nums ${
                        active
                          ? 'border-[#FFB454]/60 bg-[#FFB454]/14 text-[#F2EFE9]'
                          : 'border-white/[0.07] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                      }`}
                    >
                      {sec >= 60 ? `${sec / 60}m` : `${sec}s`}
                    </button>
                  );
                })}
              </div>

              {options.length.seconds > 60 ? (
                <p className="rounded-xl border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {STRINGS.home.lengthLongWarning}
                </p>
              ) : null}
            </div>
          )}
        </div>
      </BottomSheetModal>

      {/* Ratio Sheet */}
      <BottomSheetModal
        open={ratioSheetOpen}
        onClose={() => setRatioSheetOpen(false)}
        title={STRINGS.home.ratioChip}
        size="sm"
      >
        <div className="grid grid-cols-3 gap-2.5">
          {RATIO_OPTIONS.map(({ value, label, Icon }) => {
            const active = options.aspectRatio === value;
            return (
              <button
                key={value}
                type="button"
                aria-pressed={active}
                onClick={() => {
                  void updateOptionsAndDefaults({
                    ...options,
                    aspectRatio: value,
                  });
                  setRatioSheetOpen(false);
                }}
                className={`flex min-h-[76px] flex-col items-center justify-center gap-2 rounded-2xl border text-sm font-semibold tabular-nums transition-colors ${
                  active
                    ? 'jexra-active-glow border-[#FFB454]/65 bg-[#FFB454]/14 text-[#F2EFE9]'
                    : 'border-white/[0.08] bg-[#11151B] text-[#A7ADB8] hover:text-[#F2EFE9]'
                }`}
              >
                <Icon
                  className={`h-5 w-5 ${active ? 'text-[#FFB454]' : ''}`}
                  aria-hidden="true"
                />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </BottomSheetModal>

      {/* Voice Source Sheet */}
      <BottomSheetModal
        open={voiceSheetOpen}
        onClose={() => setVoiceSheetOpen(false)}
        title={STRINGS.home.voiceSourceChip}
        size="sm"
      >
        <div className="space-y-4">
          <div className="grid grid-cols-2 gap-2 rounded-xl bg-[#0A0C10] p-1">
            {(['ai', 'own'] as const).map((mode) => {
              const active = voiceMode === mode;
              return (
                <button
                  key={mode}
                  type="button"
                  aria-pressed={active}
                  onClick={() => onVoiceModeChange(mode)}
                  className={`min-h-[44px] rounded-lg text-sm font-medium transition-colors ${
                    active
                      ? 'jexra-btn-primary'
                      : 'text-[#A7ADB8] hover:text-[#F2EFE9]'
                  }`}
                >
                  {mode === 'ai'
                    ? STRINGS.home.voiceAiShort
                    : STRINGS.home.voiceOwnShort}
                </button>
              );
            })}
          </div>

          {voiceMode === 'ai' ? (
            <div className="space-y-2">
              {TTS_VOICES.map((voice) => {
                const selected = voiceName === voice.id;
                const testing = testingVoiceId === voice.id;
                return (
                  <div
                    key={voice.id}
                    className={`flex items-center justify-between gap-2 rounded-xl border px-3 py-2 ${
                      selected
                        ? 'border-[#FFB454]/55 bg-[#FFB454]/10'
                        : 'border-white/[0.07] bg-[#11151B]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        onVoiceNameChange(voice.id);
                        void onUpdateSettings({
                          ...settings,
                          defaultVoiceName: voice.id,
                        });
                      }}
                      className="flex min-h-[44px] min-w-0 flex-1 items-center gap-2.5 text-left"
                    >
                      <span
                        className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? 'border-[#FFB454] bg-[#FFB454] text-[#1A1206]'
                            : 'border-white/25'
                        }`}
                      >
                        {selected ? (
                          <Check className="h-3 w-3" aria-hidden="true" />
                        ) : null}
                      </span>
                      <span className="min-w-0">
                        <span className="block truncate text-sm font-medium text-[#F2EFE9]">
                          {voice.label}
                        </span>
                        <span className="block truncate text-xs text-[#8A92A0]">
                          {voice.tone}
                        </span>
                      </span>
                    </button>

                    <button
                      type="button"
                      onClick={() => void handleTestVoiceSample(voice.id)}
                      className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-lg border border-white/[0.08] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] hover:border-[#FFB454]/45"
                    >
                      {testing ? (
                        <Loader2
                          className="h-3.5 w-3.5 animate-spin text-[#FFB454]"
                          aria-hidden="true"
                        />
                      ) : (
                        <Volume2
                          className="h-3.5 w-3.5 text-[#FFB454]"
                          aria-hidden="true"
                        />
                      )}
                      <span>
                        {testing
                          ? STRINGS.audio.testingVoiceBtn
                          : STRINGS.audio.testVoiceBtn}
                      </span>
                    </button>
                  </div>
                );
              })}

              {voiceTestError ? (
                <p role="alert" className="text-xs text-[#F2616F]">
                  {voiceTestError}
                </p>
              ) : null}
            </div>
          ) : (
            <div className="rounded-xl border border-white/[0.07] bg-[#11151B] p-3.5 text-xs text-[#A7ADB8]">
              {STRINGS.audio.ownVoiceManualHint}
            </div>
          )}
        </div>
      </BottomSheetModal>

      {/* Inline API Key Gate Sheet */}
      <BottomSheetModal
        open={apiKeySheetOpen}
        onClose={() => setApiKeySheetOpen(false)}
        title={STRINGS.home.apiKeySheetTitle}
        size="sm"
      >
        <div className="space-y-4">
          <div className="relative flex items-center">
            <KeyRound
              className="pointer-events-none absolute left-3.5 h-4 w-4 text-[#FFB454]"
              aria-hidden="true"
            />
            <input
              type={showKey ? 'text' : 'password'}
              value={apiKeyInput}
              onChange={(e) => {
                setApiKeyInput(e.target.value);
                setKeyError(null);
              }}
              placeholder={STRINGS.settings.apiKeyPlaceholder}
              autoComplete="off"
              spellCheck={false}
              className="min-h-[48px] w-full rounded-xl border border-white/[0.08] bg-[#0A0C10] pr-12 pl-10 font-mono text-sm text-[#F2EFE9] placeholder:font-sans placeholder:text-[#8A92A0] focus:border-[#FFB454]/65 focus:outline-none"
            />
            <button
              type="button"
              onClick={() => setShowKey((prev) => !prev)}
              aria-label={
                showKey ? STRINGS.settings.hideKey : STRINGS.settings.showKey
              }
              title={
                showKey ? STRINGS.settings.hideKey : STRINGS.settings.showKey
              }
              className="absolute right-1 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A7ADB8] hover:text-[#F2EFE9]"
            >
              {showKey ? (
                <EyeOff className="h-4 w-4" aria-hidden="true" />
              ) : (
                <Eye className="h-4 w-4" aria-hidden="true" />
              )}
            </button>
          </div>

          {keyError ? (
            <p role="alert" className="text-xs text-[#F2616F]">
              {keyError}
            </p>
          ) : null}

          {keyTestStatus.state === 'valid' ? (
            <p className="text-xs text-[#4ADE9A] tabular-nums">
              {STRINGS.settings.keyTestSuccessPrefix} {keyTestStatus.modelCount}
            </p>
          ) : keyTestStatus.state === 'invalid' ||
            keyTestStatus.state === 'rate_limit' ||
            keyTestStatus.state === 'offline' ||
            keyTestStatus.state === 'error' ? (
            <p role="alert" className="text-xs text-[#F2616F]">
              {keyTestStatus.message}
            </p>
          ) : null}

          <div className="flex gap-2.5">
            <button
              type="button"
              disabled={keyTestStatus.state === 'testing' || savingKey}
              onClick={() => void handleTestKeyInSheet()}
              className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#181D26] px-4 text-xs font-medium text-[#F2EFE9] hover:bg-[#1F2530] disabled:opacity-50"
            >
              {keyTestStatus.state === 'testing'
                ? STRINGS.home.apiKeyTesting
                : STRINGS.home.apiKeyTestBtn}
            </button>
            <button
              type="button"
              disabled={savingKey}
              onClick={() => void handleSaveKeyAndContinue()}
              className="jexra-btn-primary flex min-h-[44px] flex-1 items-center justify-center rounded-xl px-4 text-sm font-semibold disabled:opacity-50"
            >
              {STRINGS.home.apiKeySaveContinue}
            </button>
          </div>
        </div>
      </BottomSheetModal>

      {/* Length Mismatch Choice Sheet */}
      <BottomSheetModal
        open={lengthMismatch !== null}
        onClose={() => setLengthMismatch(null)}
        title={STRINGS.home.lengthMismatchTitle}
        size="sm"
      >
        {lengthMismatch ? (
          <div className="space-y-4">
            <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-100">
              <AlertTriangle
                className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                aria-hidden="true"
              />
              <span>{lengthMismatch.message}</span>
            </div>

            <div className="flex flex-col gap-2">
              {lengthMismatch.recommendedLength.seconds !==
              options.length.seconds ? (
                <button
                  type="button"
                  onClick={() =>
                    void handleProceedLengthChoice(
                      lengthMismatch.recommendedLength
                    )
                  }
                  className="jexra-btn-primary min-h-[44px] w-full rounded-xl px-4 text-sm font-semibold tabular-nums"
                >
                  {STRINGS.home.useRecommendedLengthCta} (
                  {lengthMismatch.recommendedLength.seconds}s)
                </button>
              ) : null}

              <button
                type="button"
                onClick={() => void handleProceedLengthChoice(options.length)}
                className="min-h-[44px] w-full rounded-xl border border-white/[0.1] bg-[#181D26] px-4 text-sm font-medium text-[#F2EFE9] tabular-nums hover:bg-[#1F2530]"
              >
                {STRINGS.home.proceedCurrentLengthCta} ({options.length.seconds}s)
              </button>

              <button
                type="button"
                onClick={() => {
                  setLengthMismatch(null);
                  textareaRef.current?.focus();
                }}
                className="min-h-[44px] w-full rounded-xl text-xs font-medium text-[#A7ADB8] hover:text-[#F2EFE9]"
              >
                {STRINGS.home.editScriptCta}
              </button>
            </div>
          </div>
        ) : null}
      </BottomSheetModal>

      {/* Reference Style Modal */}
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
