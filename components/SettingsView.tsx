'use client';

import { useEffect, useRef, useState } from 'react';
import {
  AlertCircle,
  Captions,
  CheckCircle2,
  Download,
  Eye,
  EyeOff,
  HardDrive,
  KeyRound,
  Loader2,
  Mic,
  Palette,
  Play,
  ShieldAlert,
  Sparkles,
  Square,
  Trash2,
  Upload,
  Volume2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  deleteStoredApiKey,
  isWebCryptoAvailable,
  loadDecryptedApiKey,
  saveEncryptedApiKey,
} from '@/lib/crypto';
import {
  clearCachedTtsAudioClips,
  createDefaultProjectPreferences,
  deleteStyleProfile,
  estimateAppStorage,
  exportProjectsBackupBundle,
  formatRelativeTime,
  importProjectsBackupBundle,
  listStyleProfiles,
} from '@/lib/db';
import { formatBytesCompact } from '@/lib/export-video';
import { testGeminiApiKey } from '@/lib/gemini-key';
import { testGeminiVoice } from '@/lib/gemini-tts';
import {
  DEFAULT_TTS_VOICE_ID,
  TEXT_MODELS,
  TTS_VOICES,
  VOICE_MODELS,
  type ModelConfigItem,
} from '@/lib/models';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  AspectRatio,
  DefaultProjectPreferences,
  KeyTestStatus,
  ReferenceStyleProfile,
  Resolution,
  StorageUsageSummary,
  VideoStyle,
} from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';
import PWAInstallButton from './PWAInstallButton';

interface SettingsViewProps {
  settings: AppSettingsRecord;
  onUpdateSettings: (nextSettings: AppSettingsRecord) => Promise<void>;
  onImportedBackup: () => Promise<void>;
}

const ASPECT_CHOICES: readonly AspectRatio[] = ['9:16', '16:9', '1:1'];
const RESOLUTION_CHOICES: readonly Resolution[] = ['720p', '1080p'];
const STYLE_CHOICES: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

export default function SettingsView({
  settings,
  onUpdateSettings,
  onImportedBackup,
}: SettingsViewProps) {
  const [apiKeyInput, setApiKeyInput] = useState('');
  const [hasSavedKey, setHasSavedKey] = useState(false);
  const [keyLoaded, setKeyLoaded] = useState(false);
  const [showKey, setShowKey] = useState(false);
  const [testStatus, setTestStatus] = useState<KeyTestStatus>({ state: 'idle' });
  const [actionNotice, setActionNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);

  const [testingVoiceId, setTestingVoiceId] = useState<string | null>(null);
  const [voiceTestError, setVoiceTestError] = useState<string | null>(null);
  const voiceAbortRef = useRef<AbortController | null>(null);
  const voiceCtxRef = useRef<AudioContext | null>(null);
  const voiceSourceRef = useRef<AudioBufferSourceNode | null>(null);

  const [savedStyles, setSavedStyles] = useState<ReferenceStyleProfile[]>([]);
  const [storageStats, setStorageStats] = useState<StorageUsageSummary | null>(
    null
  );
  const [backupBusy, setBackupBusy] = useState(false);
  const [backupNotice, setBackupNotice] = useState<{
    type: 'success' | 'error';
    text: string;
  } | null>(null);
  const [clearCacheConfirmOpen, setClearCacheConfirmOpen] = useState(false);
  const importInputRef = useRef<HTMLInputElement | null>(null);

  const webCryptoSupported = isWebCryptoAvailable();
  const textModelMode = settings.textModelMode ?? 'auto';
  const defaultVoiceName = settings.defaultVoiceName ?? DEFAULT_TTS_VOICE_ID;
  const defaultOptions: DefaultProjectPreferences =
    settings.defaultOptions ?? createDefaultProjectPreferences();

  useEffect(() => {
    let active = true;
    loadDecryptedApiKey()
      .then((stored) => {
        if (!active) return;
        if (stored) {
          setApiKeyInput(stored);
          setHasSavedKey(true);
        } else {
          setHasSavedKey(false);
        }
      })
      .catch(() => {
        if (active) setHasSavedKey(false);
      })
      .finally(() => {
        if (active) setKeyLoaded(true);
      });

    estimateAppStorage()
      .then((summary) => {
        if (active) setStorageStats(summary);
      })
      .catch(() => {});

    listStyleProfiles()
      .then((profiles) => {
        if (active) setSavedStyles(profiles);
      })
      .catch(() => {});

    return () => {
      active = false;
      voiceAbortRef.current?.abort();
      try {
        voiceSourceRef.current?.stop();
      } catch {
        // ignore
      }
      if (voiceCtxRef.current && voiceCtxRef.current.state !== 'closed') {
        void voiceCtxRef.current.close().catch(() => {});
      }
    };
  }, []);

  const refreshStorageStats = async () => {
    try {
      const summary = await estimateAppStorage();
      setStorageStats(summary);
    } catch {
      // ignore
    }
  };

  const handleSaveKey = async () => {
    setActionNotice(null);
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setActionNotice({
        type: 'error',
        text: STRINGS.settings.keyEmptyError,
      });
      return;
    }

    if (!webCryptoSupported) {
      setActionNotice({
        type: 'error',
        text: STRINGS.settings.encryptionUnavailable,
      });
      return;
    }

    try {
      await saveEncryptedApiKey(trimmed);
      setApiKeyInput(trimmed);
      setHasSavedKey(true);
      setActionNotice({
        type: 'success',
        text: STRINGS.settings.keySavedSuccess,
      });
    } catch {
      setActionNotice({
        type: 'error',
        text: STRINGS.settings.encryptionUnavailable,
      });
    }
  };

  const handleTestKey = async () => {
    setActionNotice(null);
    const trimmed = apiKeyInput.trim();
    if (!trimmed) {
      setTestStatus({
        state: 'invalid',
        message: STRINGS.settings.keyEmptyError,
      });
      return;
    }

    setTestStatus({ state: 'testing' });
    const result = await testGeminiApiKey(trimmed);
    setTestStatus(result.status);

    if (result.status.state === 'valid' && result.availability) {
      await onUpdateSettings({
        ...settings,
        modelAvailability: result.availability,
        lastKeyTestAt: result.status.testedAt,
        lastKeyModelCount: result.status.modelCount,
      });
    }
  };

  const handleConfirmDeleteKey = async () => {
    setDeleteConfirmOpen(false);
    setActionNotice(null);
    await deleteStoredApiKey();
    setApiKeyInput('');
    setHasSavedKey(false);
    setShowKey(false);
    setTestStatus({ state: 'idle' });
    await onUpdateSettings({
      ...settings,
      modelAvailability: null,
      lastKeyTestAt: null,
      lastKeyModelCount: null,
    });
    setActionNotice({
      type: 'success',
      text: STRINGS.settings.keyDeletedSuccess,
    });
  };

  const handleTestVoiceSample = async (voiceId: string) => {
    setVoiceTestError(null);
    if (testingVoiceId) {
      voiceAbortRef.current?.abort();
      try {
        voiceSourceRef.current?.stop();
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

    setTestingVoiceId(voiceId);
    const controller = new AbortController();
    voiceAbortRef.current = controller;

    try {
      const res = await testGeminiVoice({
        apiKey: key,
        voiceName: voiceId,
        preferredModel: settings.selectedVoiceModel,
        modelAvailability: settings.modelAvailability,
        signal: controller.signal,
      });

      const AudioCtx =
        window.AudioContext ||
        (window as unknown as { webkitAudioContext?: typeof AudioContext })
          .webkitAudioContext;
      if (AudioCtx) {
        if (!voiceCtxRef.current || voiceCtxRef.current.state === 'closed') {
          voiceCtxRef.current = new AudioCtx();
        }
        const ctx = voiceCtxRef.current;
        await ctx.resume().catch(() => {});
        const decoded = await ctx.decodeAudioData(res.wavBytes.slice(0));
        const src = ctx.createBufferSource();
        src.buffer = decoded;
        src.connect(ctx.destination);
        voiceSourceRef.current = src;
        src.onended = () => {
          if (voiceSourceRef.current === src) {
            voiceSourceRef.current = null;
            setTestingVoiceId(null);
          }
        };
        src.start();
      } else {
        setTestingVoiceId(null);
      }
    } catch (err) {
      setTestingVoiceId(null);
      const msg =
        err instanceof Error ? err.message : STRINGS.generation.errorGeneric;
      if (!controller.signal.aborted) {
        setVoiceTestError(msg);
      }
    }
  };

  const handleDeleteSavedStyle = async (styleId: string) => {
    try {
      await deleteStyleProfile(styleId);
      setSavedStyles((prev) => prev.filter((item) => item.id !== styleId));
      await refreshStorageStats();
    } catch {
      // ignore deletion error
    }
  };

  const updateDefaultOption = (patch: Partial<DefaultProjectPreferences>) => {
    void onUpdateSettings({
      ...settings,
      defaultOptions: {
        ...defaultOptions,
        ...patch,
      },
    });
  };

  const handleExportBackup = async () => {
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const bundle = await exportProjectsBackupBundle();
      const json = JSON.stringify(bundle, null, 2);
      const blob = new Blob([json], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      const dateSlug = new Date().toISOString().slice(0, 10);
      a.href = url;
      a.download = `jexra-backup-${dateSlug}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 5000);
      setBackupNotice({
        type: 'success',
        text: STRINGS.settings.backupExportSuccess,
      });
    } catch {
      setBackupNotice({
        type: 'error',
        text: STRINGS.generation.errorGeneric,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleImportBackupFile = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file || backupBusy) return;

    setBackupBusy(true);
    setBackupNotice(null);
    try {
      const rawText = await file.text();
      const parsed: unknown = JSON.parse(rawText);
      const result = await importProjectsBackupBundle(parsed);
      await onImportedBackup();
      const styles = await listStyleProfiles().catch(() => []);
      setSavedStyles(styles);
      await refreshStorageStats();
      setBackupNotice({
        type: 'success',
        text: `${STRINGS.settings.backupImportSuccessPrefix} ${result.importedProjects} projects, ${result.importedStyles} styles.`,
      });
    } catch {
      setBackupNotice({
        type: 'error',
        text: STRINGS.settings.backupImportInvalid,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const handleConfirmClearAudioCache = async () => {
    setClearCacheConfirmOpen(false);
    if (backupBusy) return;
    setBackupBusy(true);
    setBackupNotice(null);
    try {
      await clearCachedTtsAudioClips();
      await refreshStorageStats();
      setBackupNotice({
        type: 'success',
        text: STRINGS.settings.cacheClearedSuccess,
      });
    } catch {
      setBackupNotice({
        type: 'error',
        text: STRINGS.generation.errorGeneric,
      });
    } finally {
      setBackupBusy(false);
    }
  };

  const renderModelRow = (
    model: ModelConfigItem,
    isSelected: boolean,
    onSelect: (id: string) => void
  ) => {
    const availabilityKnown = settings.modelAvailability !== null;
    const isAvailable =
      !availabilityKnown || settings.modelAvailability?.[model.id] === true;
    const isUnavailable = availabilityKnown && !isAvailable;

    return (
      <button
        key={model.id}
        type="button"
        disabled={isUnavailable}
        aria-pressed={isSelected}
        onClick={() => onSelect(model.id)}
        className={`flex min-h-[56px] w-full items-center justify-between gap-3 px-4 py-2.5 text-left transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#FFB454] ${
          isUnavailable
            ? 'cursor-not-allowed opacity-50'
            : isSelected
              ? 'bg-[#FFB454]/12'
              : 'hover:bg-white/[0.04]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-[#F2EFE9]">
              {model.name}
            </span>
            <span className="rounded-md bg-[#181D26] px-1.5 py-0.5 text-[11px] font-medium text-[#FFB454]">
              {STRINGS.settings.roleBadges[model.role]}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#8A92A0]">
            <span className="font-mono">{model.id}</span>
            <span aria-hidden="true">·</span>
            {availabilityKnown ? (
              isAvailable ? (
                <span className="inline-flex items-center gap-1 text-[#4ADE9A]">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {STRINGS.settings.modelAvailable}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-[#F2616F]">
                  <XCircle className="h-3.5 w-3.5" aria-hidden="true" />
                  {STRINGS.settings.modelUnavailable}
                </span>
              )
            ) : (
              <span>{STRINGS.settings.modelUntested}</span>
            )}
          </div>
        </div>

        <span
          aria-hidden="true"
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border transition-colors duration-150 ${
            isSelected
              ? 'border-[#FFB454] bg-[#FFB454]'
              : 'border-white/25 bg-transparent'
          }`}
        >
          {isSelected ? (
            <span className="h-2 w-2 rounded-full bg-[#1A1206]" />
          ) : null}
        </span>
      </button>
    );
  };

  return (
    <div className="space-y-5">
      {/* 1. Gemini API Key */}
      <section
        aria-labelledby="settings-apikey-heading"
        className="jexra-surface rounded-2xl p-4 sm:p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#181D26] text-[#FFB454]">
              <KeyRound className="h-4 w-4" aria-hidden="true" />
            </div>
            <div>
              <h2
                id="settings-apikey-heading"
                className="text-sm font-semibold text-[#F2EFE9]"
              >
                {STRINGS.settings.apiKeySectionTitle}
              </h2>
              <div className="mt-0.5 flex items-center gap-1.5 text-xs">
                {!keyLoaded ? (
                  <span className="text-[#8A92A0]">...</span>
                ) : hasSavedKey ? (
                  <span className="inline-flex items-center gap-1 font-medium text-[#4ADE9A]">
                    <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                    {STRINGS.settings.keySavedBadge}
                  </span>
                ) : (
                  <span className="inline-flex items-center gap-1 text-[#A7ADB8]">
                    <AlertCircle className="h-3.5 w-3.5" aria-hidden="true" />
                    {STRINGS.settings.keyNotSavedBadge}
                  </span>
                )}
              </div>
            </div>
          </div>
        </div>

        <div className="relative mt-4 flex items-center">
          <input
            id="gemini-api-key-input"
            type={showKey ? 'text' : 'password'}
            value={apiKeyInput}
            onChange={(event) => {
              setApiKeyInput(event.target.value);
              if (actionNotice) setActionNotice(null);
            }}
            placeholder={STRINGS.settings.apiKeyPlaceholder}
            aria-label={STRINGS.settings.apiKeySectionTitle}
            autoComplete="off"
            spellCheck={false}
            className="min-h-[46px] w-full rounded-xl border border-white/[0.08] bg-[#0A0C10]/85 pr-12 pl-3.5 font-mono text-sm text-[#F2EFE9] placeholder:font-sans placeholder:text-[#8A92A0] focus:border-[#FFB454]/70 focus:outline-none"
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
            className="absolute right-1 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A7ADB8] transition-colors hover:text-[#F2EFE9]"
          >
            {showKey ? (
              <EyeOff className="h-4 w-4" aria-hidden="true" />
            ) : (
              <Eye className="h-4 w-4" aria-hidden="true" />
            )}
          </button>
        </div>

        <div className="mt-3 flex flex-wrap gap-2">
          <button
            type="button"
            onClick={() => void handleSaveKey()}
            className="jexra-btn-primary min-h-[44px] flex-1 rounded-xl px-4 text-xs font-semibold whitespace-nowrap transition-all active:scale-[0.98]"
          >
            {STRINGS.settings.saveKey}
          </button>

          <button
            type="button"
            onClick={() => void handleTestKey()}
            disabled={testStatus.state === 'testing'}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#181D26] px-4 text-xs font-medium text-[#F2EFE9] whitespace-nowrap transition-colors hover:bg-white/[0.08] disabled:opacity-60"
          >
            {testStatus.state === 'testing' ? (
              <>
                <Loader2
                  className="h-3.5 w-3.5 animate-spin"
                  aria-hidden="true"
                />
                <span>{STRINGS.settings.testingKey}</span>
              </>
            ) : (
              <span>{STRINGS.settings.testKey}</span>
            )}
          </button>

          {hasSavedKey || apiKeyInput.trim().length > 0 ? (
            <button
              type="button"
              onClick={() => setDeleteConfirmOpen(true)}
              aria-label={STRINGS.settings.deleteKey}
              title={STRINGS.settings.deleteKey}
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl border border-white/[0.08] bg-[#181D26] text-[#F2616F] transition-colors hover:bg-[#F2616F]/15"
            >
              <Trash2 className="h-4 w-4" aria-hidden="true" />
            </button>
          ) : null}
        </div>

        {actionNotice ? (
          <div
            role="status"
            className={`mt-3 flex items-center gap-2 rounded-xl border px-3 py-2.5 text-xs ${
              actionNotice.type === 'success'
                ? 'border-[#4ADE9A]/35 bg-[#4ADE9A]/10 text-[#4ADE9A]'
                : 'border-[#F2616F]/35 bg-[#F2616F]/10 text-[#F2616F]'
            }`}
          >
            {actionNotice.type === 'success' ? (
              <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{actionNotice.text}</span>
          </div>
        ) : null}

        {testStatus.state === 'valid' ? (
          <div
            role="status"
            className="mt-3 flex items-center gap-2 rounded-xl border border-[#4ADE9A]/35 bg-[#4ADE9A]/10 px-3 py-2.5 text-xs text-[#4ADE9A]"
          >
            <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
            <span className="tabular-nums">
              {STRINGS.settings.keyTestSuccessPrefix} {testStatus.modelCount}
            </span>
          </div>
        ) : null}

        {testStatus.state === 'invalid' ||
        testStatus.state === 'rate_limit' ||
        testStatus.state === 'offline' ||
        testStatus.state === 'error' ? (
          <div
            role="alert"
            className="mt-3 flex items-center gap-2 rounded-xl border border-[#F2616F]/35 bg-[#F2616F]/10 px-3 py-2.5 text-xs text-[#F2616F]"
          >
            {testStatus.state === 'offline' ? (
              <WifiOff className="h-4 w-4 shrink-0" aria-hidden="true" />
            ) : (
              <XCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
            )}
            <span>{testStatus.message}</span>
          </div>
        ) : null}

        <div className="mt-3.5 flex items-center gap-2 border-t border-white/[0.07] pt-3 text-xs text-[#8A92A0]">
          <ShieldAlert
            className="h-4 w-4 shrink-0 text-[#FFB454]"
            aria-hidden="true"
          />
          <span>{STRINGS.settings.privacyLine}</span>
        </div>
      </section>

      {/* 2. Models */}
      <section aria-labelledby="settings-models-heading" className="space-y-3">
        <div className="flex items-center justify-between gap-2">
          <h2
            id="settings-models-heading"
            className="text-xs font-semibold tracking-wider text-[#A7ADB8] uppercase"
          >
            {STRINGS.settings.modelsSectionTitle}
          </h2>
          {settings.lastKeyTestAt ? (
            <span className="text-xs text-[#8A92A0] tabular-nums">
              {STRINGS.settings.lastTestedPrefix}{' '}
              {formatRelativeTime(settings.lastKeyTestAt)}
            </span>
          ) : null}
        </div>

        {/* Auto vs Specific Text Model */}
        <div className="space-y-2">
          <div className="flex items-center justify-between gap-2">
            <span className="text-xs font-medium text-[#A7ADB8]">
              {STRINGS.settings.textModelsHeading}
            </span>
            <button
              type="button"
              aria-pressed={textModelMode === 'auto'}
              onClick={() =>
                void onUpdateSettings({
                  ...settings,
                  textModelMode: textModelMode === 'auto' ? 'specific' : 'auto',
                })
              }
              className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors ${
                textModelMode === 'auto'
                  ? 'jexra-active-glow text-[#F2EFE9]'
                  : 'border-white/[0.08] bg-[#181D26] text-[#A7ADB8] hover:text-[#F2EFE9]'
              }`}
            >
              {STRINGS.home.modelAuto}
            </button>
          </div>

          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#11151B]">
            {TEXT_MODELS.map((model) =>
              renderModelRow(
                model,
                textModelMode === 'specific' &&
                  settings.selectedTextModel === model.id,
                (id) =>
                  void onUpdateSettings({
                    ...settings,
                    textModelMode: 'specific',
                    selectedTextModel: id,
                  })
              )
            )}
          </div>
        </div>

        {/* Voice Models */}
        <div className="space-y-2">
          <span className="block text-xs font-medium text-[#A7ADB8]">
            {STRINGS.settings.voiceModelsHeading}
          </span>
          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#11151B]">
            {VOICE_MODELS.map((model) =>
              renderModelRow(
                model,
                settings.selectedVoiceModel === model.id,
                (id) =>
                  void onUpdateSettings({
                    ...settings,
                    selectedVoiceModel: id,
                  })
              )
            )}
          </div>
        </div>
      </section>

      {/* 3. Default Options */}
      <section aria-labelledby="settings-defaults-heading" className="space-y-3">
        <h2
          id="settings-defaults-heading"
          className="text-xs font-semibold tracking-wider text-[#A7ADB8] uppercase"
        >
          {STRINGS.settings.defaultsHeading}
        </h2>

        <div className="jexra-surface space-y-4 rounded-2xl p-4">
          <div className="grid grid-cols-2 gap-2">
            {(
              [
                {
                  key: 'voice',
                  label: STRINGS.options.voice,
                  Icon: Mic,
                  checked: defaultOptions.voice,
                },
                {
                  key: 'soundEffects',
                  label: STRINGS.options.soundEffects,
                  Icon: Volume2,
                  checked: defaultOptions.soundEffects,
                },
                {
                  key: 'subtitles',
                  label: STRINGS.options.subtitles,
                  Icon: Captions,
                  checked: defaultOptions.subtitles,
                },
                {
                  key: 'smartText',
                  label: STRINGS.options.smartText,
                  Icon: Sparkles,
                  checked: defaultOptions.smartText,
                },
              ] as const
            ).map(({ key, label, Icon, checked }) => (
              <button
                key={key}
                type="button"
                role="switch"
                aria-checked={checked}
                onClick={() => updateDefaultOption({ [key]: !checked })}
                className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl border px-3 text-left transition-all ${
                  checked
                    ? 'jexra-active-glow text-[#F2EFE9]'
                    : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8]'
                }`}
              >
                <span className="flex items-center gap-2 text-xs font-medium">
                  <Icon
                    className={`h-3.5 w-3.5 ${
                      checked ? 'text-[#FFB454]' : 'text-[#8A92A0]'
                    }`}
                    aria-hidden="true"
                  />
                  <span>{label}</span>
                </span>
                <span
                  aria-hidden="true"
                  className={`h-2.5 w-2.5 rounded-full ${
                    checked ? 'bg-[#FFB454]' : 'bg-white/20'
                  }`}
                />
              </button>
            ))}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.aspectRatioHeading}
              </span>
              <div className="grid grid-cols-3 gap-1.5">
                {ASPECT_CHOICES.map((ratio) => {
                  const active = defaultOptions.aspectRatio === ratio;
                  return (
                    <button
                      key={ratio}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateDefaultOption({ aspectRatio: ratio })}
                      className={`min-h-[44px] rounded-xl border text-xs font-medium tabular-nums transition-all ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8]'
                      }`}
                    >
                      {ratio}
                    </button>
                  );
                })}
              </div>
            </div>

            <div>
              <span className="mb-1.5 block text-xs font-medium text-[#A7ADB8]">
                {STRINGS.options.resolutionHeading}
              </span>
              <div className="grid grid-cols-2 gap-1.5">
                {RESOLUTION_CHOICES.map((res) => {
                  const active = defaultOptions.resolution === res;
                  return (
                    <button
                      key={res}
                      type="button"
                      aria-pressed={active}
                      onClick={() => updateDefaultOption({ resolution: res })}
                      className={`min-h-[44px] rounded-xl border text-xs font-medium tabular-nums transition-all ${
                        active
                          ? 'jexra-active-glow text-[#F2EFE9]'
                          : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8]'
                      }`}
                    >
                      {res}
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          <div>
            <span className="mb-1.5 block text-xs font-medium text-[#A7ADB8]">
              {STRINGS.options.styleHeading}
            </span>
            <div className="grid grid-cols-2 gap-1.5 sm:grid-cols-4">
              {STYLE_CHOICES.map((style) => {
                const active = defaultOptions.style === style;
                return (
                  <button
                    key={style}
                    type="button"
                    aria-pressed={active}
                    onClick={() => updateDefaultOption({ style })}
                    className={`min-h-[44px] rounded-xl border px-2.5 text-xs font-medium transition-all ${
                      active
                        ? 'jexra-active-glow text-[#F2EFE9]'
                        : 'border-white/[0.07] bg-[#181D26] text-[#A7ADB8]'
                    }`}
                  >
                    {style}
                  </button>
                );
              })}
            </div>
          </div>
        </div>
      </section>

      {/* 4. Default Voice + Live Sample Test */}
      <section aria-labelledby="settings-voice-heading" className="space-y-3">
        <h2
          id="settings-voice-heading"
          className="text-xs font-semibold tracking-wider text-[#A7ADB8] uppercase"
        >
          {STRINGS.settings.defaultVoiceHeading}
        </h2>

        <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#11151B]">
          {TTS_VOICES.map((voice) => {
            const selected = defaultVoiceName === voice.id;
            const playing = testingVoiceId === voice.id;

            return (
              <div
                key={voice.id}
                className={`flex items-center justify-between gap-2 px-3 py-2 transition-colors first:rounded-t-2xl last:rounded-b-2xl ${
                  selected ? 'bg-[#FFB454]/10' : ''
                }`}
              >
                <button
                  type="button"
                  aria-pressed={selected}
                  onClick={() =>
                    void onUpdateSettings({
                      ...settings,
                      defaultVoiceName: voice.id,
                    })
                  }
                  className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
                >
                  <span
                    aria-hidden="true"
                    className={`flex h-4 w-4 shrink-0 items-center justify-center rounded-full border ${
                      selected
                        ? 'border-[#FFB454] bg-[#FFB454]'
                        : 'border-white/25'
                    }`}
                  >
                    {selected ? (
                      <span className="h-1.5 w-1.5 rounded-full bg-[#1A1206]" />
                    ) : null}
                  </span>
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-[#F2EFE9]">
                      {voice.label}
                    </p>
                    <p className="text-xs text-[#8A92A0]">{voice.tone}</p>
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() => void handleTestVoiceSample(voice.id)}
                  aria-label={`${STRINGS.audio.testVoiceBtn} ${voice.label}`}
                  title={`${STRINGS.audio.testVoiceBtn} ${voice.label}`}
                  className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#181D26] px-3 text-xs font-medium text-[#F2EFE9] transition-colors hover:border-[#FFB454]/45"
                >
                  {playing ? (
                    <Square
                      className="h-3.5 w-3.5 text-[#FFB454]"
                      aria-hidden="true"
                    />
                  ) : (
                    <Play
                      className="h-3.5 w-3.5 text-[#FFB454]"
                      aria-hidden="true"
                    />
                  )}
                  <span>
                    {playing
                      ? STRINGS.audio.ownVoiceRecordStop
                      : STRINGS.audio.testVoiceBtn}
                  </span>
                </button>
              </div>
            );
          })}
        </div>

        {voiceTestError ? (
          <p role="alert" className="text-xs text-[#F2616F]">
            {voiceTestError}
          </p>
        ) : null}
      </section>

      {/* 5. Saved Reference Styles */}
      <section aria-labelledby="settings-styles-heading" className="space-y-3">
        <h2
          id="settings-styles-heading"
          className="text-xs font-semibold tracking-wider text-[#A7ADB8] uppercase"
        >
          {STRINGS.settings.savedStylesHeading}
        </h2>

        {savedStyles.length === 0 ? (
          <div className="jexra-surface flex items-center gap-3 rounded-2xl px-4 py-4 text-xs text-[#8A92A0]">
            <Palette className="h-4 w-4 text-[#FFB454]" aria-hidden="true" />
            <span>{STRINGS.settings.noSavedStyles}</span>
          </div>
        ) : (
          <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#11151B]">
            {savedStyles.map((style) => (
              <div
                key={style.id}
                className="flex items-center justify-between gap-3 px-4 py-2.5"
              >
                <div className="flex min-w-0 items-center gap-3">
                  <div className="flex -space-x-1">
                    {[
                      style.colors.bgPrimary,
                      style.colors.bgSecondary,
                      style.colors.accent,
                    ].map((hex, i) => (
                      <span
                        key={i}
                        className="h-4 w-4 rounded-full border border-white/25"
                        style={{ backgroundColor: hex }}
                      />
                    ))}
                  </div>
                  <div className="min-w-0">
                    <p className="truncate text-sm font-medium text-[#F2EFE9]">
                      {style.name}
                    </p>
                    <p className="text-xs text-[#8A92A0]">
                      {style.mappedStyle}
                    </p>
                  </div>
                </div>

                <button
                  type="button"
                  onClick={() => void handleDeleteSavedStyle(style.id)}
                  aria-label={STRINGS.referenceStyle.deleteSavedBtn}
                  title={STRINGS.referenceStyle.deleteSavedBtn}
                  className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#A7ADB8] transition-colors hover:bg-[#F2616F]/15 hover:text-[#F2616F]"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                </button>
              </div>
            ))}
          </div>
        )}
      </section>

      {/* 6. Storage & Backup */}
      <section
        aria-labelledby="settings-backup-heading"
        className="jexra-surface rounded-2xl p-4 sm:p-5"
      >
        <div className="flex items-center justify-between gap-3">
          <h2
            id="settings-backup-heading"
            className="text-sm font-semibold text-[#F2EFE9]"
          >
            {STRINGS.settings.backupSectionTitle}
          </h2>
          <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#181D26] text-[#FFB454]">
            <HardDrive className="h-4 w-4" aria-hidden="true" />
          </div>
        </div>

        {storageStats ? (
          <div className="mt-3.5 grid grid-cols-2 gap-2 text-xs tabular-nums">
            <div className="rounded-xl border border-white/[0.07] bg-[#0A0C10]/80 px-3 py-2">
              <p className="text-[11px] text-[#8A92A0]">
                {STRINGS.settings.storageUsedLabel}
              </p>
              <p className="mt-0.5 font-semibold text-[#F2EFE9]">
                {storageStats.usageBytes !== null
                  ? formatBytesCompact(storageStats.usageBytes)
                  : '—'}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0A0C10]/80 px-3 py-2">
              <p className="text-[11px] text-[#8A92A0]">
                {STRINGS.settings.storageProjectsCountLabel}
              </p>
              <p className="mt-0.5 font-semibold text-[#F2EFE9]">
                {storageStats.projectCount}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0A0C10]/80 px-3 py-2">
              <p className="text-[11px] text-[#8A92A0]">
                {STRINGS.settings.storageAudioCacheLabel}
              </p>
              <p className="mt-0.5 font-semibold text-[#F2EFE9]">
                {storageStats.ttsClipCount} ·{' '}
                {formatBytesCompact(storageStats.ttsBytes)}
              </p>
            </div>

            <div className="rounded-xl border border-white/[0.07] bg-[#0A0C10]/80 px-3 py-2">
              <p className="text-[11px] text-[#8A92A0]">
                {STRINGS.settings.storageOwnVoiceLabel}
              </p>
              <p className="mt-0.5 font-semibold text-[#F2EFE9]">
                {storageStats.ownClipCount} ·{' '}
                {formatBytesCompact(storageStats.ownBytes)}
              </p>
            </div>
          </div>
        ) : null}

        <input
          ref={importInputRef}
          type="file"
          accept=".json,application/json"
          onChange={(e) => void handleImportBackupFile(e)}
          className="hidden"
        />

        <div className="mt-3.5 flex flex-wrap gap-2">
          <button
            type="button"
            disabled={backupBusy}
            onClick={() => void handleExportBackup()}
            className="jexra-btn-primary inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl px-4 text-xs font-semibold whitespace-nowrap disabled:opacity-50"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.settings.exportBackupBtn}</span>
          </button>

          <button
            type="button"
            disabled={backupBusy}
            onClick={() => importInputRef.current?.click()}
            className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#181D26] px-4 text-xs font-medium text-[#F2EFE9] whitespace-nowrap hover:bg-white/[0.08] disabled:opacity-50"
          >
            <Upload className="h-4 w-4 text-[#FFB454]" aria-hidden="true" />
            <span>{STRINGS.settings.importBackupBtn}</span>
          </button>
        </div>

        <button
          type="button"
          disabled={backupBusy || (storageStats?.ttsClipCount ?? 0) === 0}
          onClick={() => setClearCacheConfirmOpen(true)}
          className="mt-2 inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#0A0C10]/70 px-4 text-xs font-medium text-[#A7ADB8] transition-colors hover:bg-[#F2616F]/12 hover:text-[#F2616F] disabled:cursor-not-allowed disabled:opacity-45"
        >
          <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
          <span>{STRINGS.settings.clearAudioCacheBtn}</span>
        </button>

        {backupNotice ? (
          <div
            role="status"
            className={`mt-3 rounded-xl border px-3 py-2 text-xs ${
              backupNotice.type === 'success'
                ? 'border-[#4ADE9A]/35 bg-[#4ADE9A]/10 text-[#4ADE9A]'
                : 'border-[#F2616F]/35 bg-[#F2616F]/10 text-[#F2616F]'
            }`}
          >
            {backupNotice.text}
          </div>
        ) : null}
      </section>

      {/* 7. PWA Install */}
      <PWAInstallButton />

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={STRINGS.settings.keyDeleteDialogTitle}
        body={STRINGS.settings.keyDeleteDialogBody}
        confirmLabel={STRINGS.history.delete}
        cancelLabel={STRINGS.history.cancel}
        onConfirm={() => void handleConfirmDeleteKey()}
        onCancel={() => setDeleteConfirmOpen(false)}
      />

      <ConfirmDialog
        open={clearCacheConfirmOpen}
        title={STRINGS.settings.clearAudioCacheConfirmTitle}
        body={STRINGS.settings.clearAudioCacheConfirmBody}
        confirmLabel={STRINGS.history.delete}
        cancelLabel={STRINGS.history.cancel}
        onConfirm={() => void handleConfirmClearAudioCache()}
        onCancel={() => setClearCacheConfirmOpen(false)}
      />
    </div>
  );
}
