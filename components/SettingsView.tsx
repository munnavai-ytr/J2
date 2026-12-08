'use client';

import { useEffect, useState } from 'react';
import {
  AlertCircle,
  CheckCircle2,
  Eye,
  EyeOff,
  KeyRound,
  Loader2,
  ShieldAlert,
  Trash2,
  WifiOff,
  XCircle,
} from 'lucide-react';
import {
  deleteStoredApiKey,
  isWebCryptoAvailable,
  loadDecryptedApiKey,
  saveEncryptedApiKey,
} from '@/lib/crypto';
import { formatRelativeTimeBn } from '@/lib/db';
import { testGeminiApiKey } from '@/lib/gemini-key';
import { TEXT_MODELS, VOICE_MODELS, type ModelConfigItem } from '@/lib/models';
import { STRINGS } from '@/lib/strings';
import type { AppSettingsRecord, KeyTestStatus } from '@/lib/types';
import ConfirmDialog from './ConfirmDialog';

interface SettingsViewProps {
  settings: AppSettingsRecord;
  onUpdateSettings: (nextSettings: AppSettingsRecord) => Promise<void>;
}

export default function SettingsView({
  settings,
  onUpdateSettings,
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

  const webCryptoSupported = isWebCryptoAvailable();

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
        if (!active) return;
        setHasSavedKey(false);
      })
      .finally(() => {
        if (active) setKeyLoaded(true);
      });

    return () => {
      active = false;
    };
  }, []);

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

  const renderModelRow = (
    model: ModelConfigItem,
    selectedId: string,
    onSelect: (id: string) => void
  ) => {
    const isSelected = selectedId === model.id;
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
        className={`flex min-h-[60px] w-full items-center justify-between gap-3 px-4 py-3 text-left transition-colors duration-150 first:rounded-t-2xl last:rounded-b-2xl focus-visible:outline-2 focus-visible:outline-offset-[-2px] focus-visible:outline-[#6D6AF6] ${
          isUnavailable
            ? 'cursor-not-allowed opacity-55'
            : isSelected
              ? 'bg-[#6D6AF6]/14'
              : 'hover:bg-white/[0.03]'
        }`}
      >
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <span className="text-sm font-medium text-[#F3F4F8]">
              {model.name}
            </span>
            <span className="text-xs text-[#8A87FA]">
              {STRINGS.settings.roleBadges[model.role]}
            </span>
          </div>
          <div className="mt-0.5 flex flex-wrap items-center gap-2 text-xs text-[#6F7689]">
            <span className="font-mono">{model.id}</span>
            <span aria-hidden="true">·</span>
            {availabilityKnown ? (
              isAvailable ? (
                <span className="inline-flex items-center gap-1 text-emerald-400">
                  <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                  {STRINGS.settings.modelAvailable}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1 text-red-400">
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
              ? 'border-[#6D6AF6] bg-[#6D6AF6]'
              : 'border-white/25 bg-transparent'
          }`}
        >
          {isSelected ? <span className="h-2 w-2 rounded-full bg-white" /> : null}
        </span>
      </button>
    );
  };

  return (
    <div className="mx-auto w-full max-w-6xl px-4 py-6 sm:px-6 lg:py-8">
      <div className="mb-6">
        <h1 className="text-2xl font-semibold tracking-tight text-[#F3F4F8] sm:text-3xl">
          {STRINGS.settings.heading}
        </h1>
        <p className="mt-1.5 text-sm text-[#A1A7B8] sm:text-base">
          {STRINGS.settings.subheading}
        </p>
      </div>

      <div className="grid grid-cols-1 gap-8 lg:grid-cols-12 lg:items-start">
        {/* Left: BYOK API Key & Privacy */}
        <section
          aria-labelledby="settings-apikey-heading"
          className="space-y-5 lg:col-span-6"
        >
          <div className="rounded-2xl border border-white/[0.08] bg-[#141721] p-5">
            <div className="flex items-start justify-between gap-3">
              <div>
                <h2
                  id="settings-apikey-heading"
                  className="text-base font-semibold text-[#F3F4F8]"
                >
                  {STRINGS.settings.apiKeySectionTitle}
                </h2>
                <p className="mt-1 text-xs leading-relaxed text-[#A1A7B8] sm:text-sm">
                  {STRINGS.settings.apiKeySectionDesc}
                </p>
              </div>
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#8A87FA]">
                <KeyRound className="h-5 w-5" aria-hidden="true" />
              </div>
            </div>

            {/* Key status */}
            <div className="mt-4 flex items-center gap-2 text-xs">
              {!keyLoaded ? (
                <span className="text-[#6F7689]">...</span>
              ) : hasSavedKey ? (
                <span className="inline-flex items-center gap-1.5 font-medium text-emerald-400">
                  <CheckCircle2 className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {STRINGS.settings.keySavedBadge}
                </span>
              ) : (
                <span className="inline-flex items-center gap-1.5 text-[#A1A7B8]">
                  <AlertCircle className="h-4 w-4 shrink-0" aria-hidden="true" />
                  {STRINGS.settings.keyNotSavedBadge}
                </span>
              )}
            </div>

            {/* Password field + show/hide */}
            <div className="mt-4">
              <label
                htmlFor="gemini-api-key-input"
                className="mb-2 block text-xs font-medium text-[#A1A7B8]"
              >
                {STRINGS.settings.apiKeyLabel}
              </label>
              <div className="relative flex items-center">
                <input
                  id="gemini-api-key-input"
                  type={showKey ? 'text' : 'password'}
                  value={apiKeyInput}
                  onChange={(event) => {
                    setApiKeyInput(event.target.value);
                    if (actionNotice) setActionNotice(null);
                  }}
                  placeholder={STRINGS.settings.apiKeyPlaceholder}
                  autoComplete="off"
                  spellCheck={false}
                  className="min-h-[48px] w-full rounded-xl border border-white/[0.08] bg-[#0E1119] pr-12 pl-4 font-mono text-sm text-[#F3F4F8] placeholder:font-sans placeholder:text-[#6F7689] focus:border-[#6D6AF6]/70 focus:outline-none focus:ring-2 focus:ring-[#6D6AF6]/25"
                />
                <button
                  type="button"
                  onClick={() => setShowKey((prev) => !prev)}
                  aria-label={
                    showKey ? STRINGS.settings.hideKey : STRINGS.settings.showKey
                  }
                  className="absolute right-1 flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#A1A7B8] transition-colors duration-150 hover:text-[#F3F4F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                >
                  {showKey ? (
                    <EyeOff className="h-4 w-4" aria-hidden="true" />
                  ) : (
                    <Eye className="h-4 w-4" aria-hidden="true" />
                  )}
                </button>
              </div>
            </div>

            {/* Action buttons */}
            <div className="mt-4 flex flex-wrap gap-2.5">
              <button
                type="button"
                onClick={handleSaveKey}
                className="min-h-[44px] flex-1 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
              >
                {STRINGS.settings.saveKey}
              </button>

              <button
                type="button"
                onClick={handleTestKey}
                disabled={testStatus.state === 'testing'}
                className="inline-flex min-h-[44px] flex-1 items-center justify-center gap-2 rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-4 text-sm font-medium text-[#F3F4F8] transition-colors duration-150 hover:bg-[#252B3D] disabled:opacity-60 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] whitespace-nowrap"
              >
                {testStatus.state === 'testing' ? (
                  <>
                    <Loader2
                      className="h-4 w-4 animate-spin"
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
                  className="inline-flex min-h-[44px] items-center justify-center gap-1.5 rounded-xl border border-white/[0.08] bg-[#1B1F2C] px-3.5 text-sm font-medium text-red-400 transition-colors duration-150 hover:bg-red-500/12 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400 whitespace-nowrap"
                >
                  <Trash2 className="h-4 w-4" aria-hidden="true" />
                  <span>{STRINGS.settings.deleteKey}</span>
                </button>
              ) : null}
            </div>

            {/* Save / Delete action feedback */}
            {actionNotice ? (
              <div
                role="status"
                className={`mt-4 flex items-start gap-2.5 rounded-xl border px-3.5 py-3 text-xs leading-relaxed ${
                  actionNotice.type === 'success'
                    ? 'border-emerald-500/30 bg-emerald-500/10 text-emerald-300'
                    : 'border-red-500/30 bg-red-500/10 text-red-300'
                }`}
              >
                {actionNotice.type === 'success' ? (
                  <CheckCircle2
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <AlertCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>{actionNotice.text}</span>
              </div>
            ) : null}

            {/* Key Test Status */}
            {testStatus.state === 'valid' ? (
              <div
                role="status"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-emerald-500/30 bg-emerald-500/10 px-3.5 py-3 text-xs leading-relaxed text-emerald-300"
              >
                <CheckCircle2
                  className="mt-0.5 h-4 w-4 shrink-0"
                  aria-hidden="true"
                />
                <span className="tabular-nums">
                  {STRINGS.settings.keyTestSuccessPrefix}{' '}
                  {testStatus.modelCount}
                </span>
              </div>
            ) : null}

            {testStatus.state === 'invalid' ||
            testStatus.state === 'rate_limit' ||
            testStatus.state === 'offline' ||
            testStatus.state === 'error' ? (
              <div
                role="alert"
                className="mt-4 flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-xs leading-relaxed text-red-300"
              >
                {testStatus.state === 'offline' ? (
                  <WifiOff
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                ) : (
                  <XCircle
                    className="mt-0.5 h-4 w-4 shrink-0"
                    aria-hidden="true"
                  />
                )}
                <span>{testStatus.message}</span>
              </div>
            ) : null}
          </div>

          {/* Free Tier Privacy Notice */}
          <div className="flex items-start gap-3 rounded-2xl border border-white/[0.08] bg-[#141721] p-4">
            <ShieldAlert
              className="mt-0.5 h-5 w-5 shrink-0 text-amber-400"
              aria-hidden="true"
            />
            <div>
              <h3 className="text-sm font-semibold text-[#F3F4F8]">
                {STRINGS.settings.privacyNoticeTitle}
              </h3>
              <p className="mt-1 text-xs leading-relaxed text-[#A1A7B8]">
                {STRINGS.settings.privacyNoticeBody}
              </p>
            </div>
          </div>
        </section>

        {/* Right: Model Selection */}
        <section
          aria-labelledby="settings-models-heading"
          className="space-y-5 lg:col-span-6"
        >
          <div>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h2
                id="settings-models-heading"
                className="text-base font-semibold text-[#F3F4F8]"
              >
                {STRINGS.settings.modelsSectionTitle}
              </h2>
              {settings.lastKeyTestAt ? (
                <span className="text-xs text-[#6F7689] tabular-nums">
                  {STRINGS.settings.lastTestedPrefix}{' '}
                  {formatRelativeTimeBn(settings.lastKeyTestAt)}
                </span>
              ) : null}
            </div>
            <p className="mt-1 text-xs leading-relaxed text-[#A1A7B8] sm:text-sm">
              {STRINGS.settings.modelsSectionDesc}
            </p>
          </div>

          {/* Text / Script Models */}
          <div>
            <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-[#A1A7B8]">
              {STRINGS.settings.textModelsHeading}
            </h3>
            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
              {TEXT_MODELS.map((model) =>
                renderModelRow(model, settings.selectedTextModel, (id) =>
                  onUpdateSettings({
                    ...settings,
                    selectedTextModel: id,
                  })
                )
              )}
            </div>
          </div>

          {/* Voice (TTS) Models */}
          <div>
            <h3 className="mb-2.5 text-xs font-semibold tracking-wide text-[#A1A7B8]">
              {STRINGS.settings.voiceModelsHeading}
            </h3>
            <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#141721]">
              {VOICE_MODELS.map((model) =>
                renderModelRow(model, settings.selectedVoiceModel, (id) =>
                  onUpdateSettings({
                    ...settings,
                    selectedVoiceModel: id,
                  })
                )
              )}
            </div>
          </div>
        </section>
      </div>

      <ConfirmDialog
        open={deleteConfirmOpen}
        title={STRINGS.settings.keyDeleteDialogTitle}
        body={STRINGS.settings.keyDeleteDialogBody}
        confirmLabel={STRINGS.home.confirmDelete}
        cancelLabel={STRINGS.home.cancel}
        onConfirm={handleConfirmDeleteKey}
        onCancel={() => setDeleteConfirmOpen(false)}
      />
    </div>
  );
}
