'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  Check,
  CheckCircle2,
  Film,
  Loader2,
  Palette,
  Scissors,
  ShieldAlert,
  Sparkles,
  Trash2,
  Upload,
  X,
} from 'lucide-react';
import { loadDecryptedApiKey } from '@/lib/crypto';
import {
  deleteStyleProfile,
  listStyleProfiles,
  saveStyleProfile,
} from '@/lib/db';
import {
  MAX_REFERENCE_VIDEO_SECONDS,
  ReferenceStageError,
  analyzeReferenceVideoStyle,
  formatVideoDurationClock,
  formatVideoSizeMb,
  inspectReferenceVideoFile,
  type ReferenceAnalysisMode,
  type ValidatedReferenceVideo,
} from '@/lib/reference-style';
import { STRINGS } from '@/lib/strings';
import type {
  AppSettingsRecord,
  MotionEnergy,
  ReferenceAnalysisProgress,
  ReferenceAnalysisStage,
  ReferenceStyleProfile,
  SubtitleLookPreset,
  VideoStyle,
} from '@/lib/types';

interface ReferenceStyleModalProps {
  open: boolean;
  activeStyle?: ReferenceStyleProfile;
  settings: AppSettingsRecord;
  onApplyStyle: (profile: ReferenceStyleProfile) => Promise<void>;
  onRemoveStyle: () => Promise<void>;
  onOpenSettings: () => void;
  onClose: () => void;
}

interface SelectedFileMeta {
  fileName: string;
  fileSizeBytes: number;
  durationSec: number | null;
  accepted: boolean;
}

interface StageErrorInfo {
  stage: ReferenceAnalysisStage;
  message: string;
  isCompressionFailure: boolean;
}

const STYLE_CHOICES: readonly VideoStyle[] = [
  'Minimal',
  'Bold',
  'Cinematic',
  'Explainer',
];

const ENERGY_CHOICES: readonly MotionEnergy[] = [
  'calm',
  'balanced',
  'energetic',
];

const SUBTITLE_LOOK_CHOICES: readonly SubtitleLookPreset[] = [
  'dark_pill',
  'minimal_bar',
  'accent_outline',
];

const SECTION_PRESET_SECONDS = [30, 60, 120, 180] as const;

export default function ReferenceStyleModal({
  open,
  activeStyle,
  settings,
  onApplyStyle,
  onRemoveStyle,
  onOpenSettings,
  onClose,
}: ReferenceStyleModalProps) {
  const [savedStyles, setSavedStyles] = useState<ReferenceStyleProfile[]>([]);
  const [draftProfile, setDraftProfile] =
    useState<ReferenceStyleProfile | null>(null);

  const [fileMeta, setFileMeta] = useState<SelectedFileMeta | null>(null);
  const [selectedVideo, setSelectedVideo] =
    useState<ValidatedReferenceVideo | null>(null);
  const [trimStartSec, setTrimStartSec] = useState(0);
  const [trimLengthSec, setTrimLengthSec] = useState(MAX_REFERENCE_VIDEO_SECONDS);

  const [consentChecked, setConsentChecked] = useState(false);
  const [progress, setProgress] = useState<ReferenceAnalysisProgress>({
    stage: 'idle',
  });
  const [statusNotice, setStatusNotice] = useState<string | null>(null);
  const [analysisSummaryNote, setAnalysisSummaryNote] = useState<string | null>(
    null
  );
  const [errorInfo, setErrorInfo] = useState<StageErrorInfo | null>(null);
  const [missingKeyError, setMissingKeyError] = useState(false);

  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const abortControllerRef = useRef<AbortController | null>(null);

  useEffect(() => {
    if (!open) return;
    let active = true;
    listStyleProfiles()
      .then((list) => {
        if (!active) return;
        setSavedStyles(list);
        if (activeStyle) {
          setDraftProfile(activeStyle);
        }
      })
      .catch(() => {});

    return () => {
      active = false;
    };
  }, [open, activeStyle]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && progress.stage === 'idle') {
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, progress.stage, onClose]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
    };
  }, []);

  const isBusy = progress.stage !== 'idle';

  const handleClose = () => {
    if (isBusy) {
      abortControllerRef.current?.abort();
      setProgress({ stage: 'idle' });
    }
    setErrorInfo(null);
    setStatusNotice(null);
    setMissingKeyError(false);
    onClose();
  };

  const handleFileChange = async (
    event: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = event.target.files?.[0];
    event.target.value = '';
    if (!file) return;

    setErrorInfo(null);
    setStatusNotice(null);
    setAnalysisSummaryNote(null);
    setMissingKeyError(false);
    setSelectedVideo(null);
    setConsentChecked(false);
    setFileMeta({
      fileName: file.name,
      fileSizeBytes: file.size,
      durationSec: null,
      accepted: false,
    });
    setProgress({ stage: 'reading' });

    try {
      const inspection = await inspectReferenceVideoFile(file);
      if (!inspection.accepted) {
        setFileMeta({
          fileName: inspection.fileName,
          fileSizeBytes: inspection.fileSizeBytes,
          durationSec: inspection.durationSec,
          accepted: false,
        });
        setErrorInfo({
          stage: inspection.stage,
          message: inspection.reason,
          isCompressionFailure: false,
        });
        return;
      }

      const v = inspection.video;
      setFileMeta({
        fileName: v.file.name,
        fileSizeBytes: v.fileSizeBytes,
        durationSec: v.durationSec,
        accepted: true,
      });
      setSelectedVideo(v);
      setTrimStartSec(v.defaultTrimStartSec);
      setTrimLengthSec(
        Math.max(
          5,
          Math.min(
            MAX_REFERENCE_VIDEO_SECONDS,
            Math.round(v.defaultTrimEndSec - v.defaultTrimStartSec)
          )
        )
      );
    } catch (err) {
      setErrorInfo({
        stage: 'reading',
        message:
          err instanceof Error && err.message
            ? err.message
            : STRINGS.referenceStyle.invalidVideoError,
        isCompressionFailure: false,
      });
    } finally {
      setProgress({ stage: 'idle' });
    }
  };

  const handleCancelAnalyze = () => {
    abortControllerRef.current?.abort();
  };

  const runAnalysis = async (mode: ReferenceAnalysisMode) => {
    if (!selectedVideo || !consentChecked || isBusy) return;
    setErrorInfo(null);
    setStatusNotice(null);
    setAnalysisSummaryNote(null);
    setMissingKeyError(false);

    const apiKey = await loadDecryptedApiKey().catch(() => null);
    if (!apiKey) {
      setMissingKeyError(true);
      setErrorInfo({
        stage: 'reading',
        message: STRINGS.referenceStyle.missingKeyError,
        isCompressionFailure: false,
      });
      return;
    }

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const effectiveTrimStart = selectedVideo.needsSectionPick
      ? Math.max(0, Math.min(trimStartSec, selectedVideo.durationSec - 1))
      : 0;
    const effectiveTrimEnd = selectedVideo.needsSectionPick
      ? Math.min(
          selectedVideo.durationSec,
          effectiveTrimStart + Math.min(MAX_REFERENCE_VIDEO_SECONDS, Math.max(5, trimLengthSec))
        )
      : selectedVideo.durationSec;

    setProgress({
      stage:
        mode === 'frames_only'
          ? 'frames_fallback'
          : mode === 'upload_original_after_warning'
            ? 'uploading'
            : 'compressing',
      percent: mode === 'upload_original_after_warning' ? undefined : 0,
    });

    try {
      const result = await analyzeReferenceVideoStyle({
        apiKey,
        validatedVideo: selectedVideo,
        hasUserConsent: true,
        selectedTextModel: settings.selectedTextModel,
        modelAvailability: settings.modelAvailability,
        mode,
        trimStartSec: effectiveTrimStart,
        trimEndSec: effectiveTrimEnd,
        onProgress: (nextProgress) => {
          setProgress(nextProgress);
        },
        signal: controller.signal,
      });

      setDraftProfile(result.profile);
      await saveStyleProfile(result.profile).catch(() => {});
      const updatedList = await listStyleProfiles().catch(() => []);
      setSavedStyles(updatedList);

      if (result.profile.analysisMethod === 'files_api') {
        const sizeNote = result.compressedSizeBytes
          ? ` (${formatVideoSizeMb(result.compressedSizeBytes)})`
          : '';
        setAnalysisSummaryNote(
          result.usedOriginalWithoutCompression
            ? STRINGS.referenceStyle.originalUploadNote
            : `${STRINGS.referenceStyle.compressedSummaryNote}${sizeNote}`
        );
      } else {
        setAnalysisSummaryNote(null);
      }

      setSelectedVideo(null);
      setFileMeta(null);
    } catch (err) {
      if (
        (err instanceof DOMException && err.name === 'AbortError') ||
        (err instanceof Error && err.name === 'AbortError')
      ) {
        setStatusNotice(STRINGS.referenceStyle.canceledNotice);
      } else if (err instanceof ReferenceStageError) {
        if (err.isAuthError) {
          setMissingKeyError(true);
        }
        setErrorInfo({
          stage: err.stage,
          message: err.message,
          isCompressionFailure: err.stage === 'compressing',
        });
      } else {
        setErrorInfo({
          stage: 'analyzing',
          message:
            err instanceof Error && err.message
              ? err.message
              : STRINGS.generation.errorGeneric,
          isCompressionFailure: false,
        });
      }
    } finally {
      abortControllerRef.current = null;
      setProgress({ stage: 'idle' });
    }
  };

  const handleSaveAndApply = async () => {
    if (!draftProfile) return;
    const updated: ReferenceStyleProfile = {
      ...draftProfile,
      updatedAt: Date.now(),
    };
    await saveStyleProfile(updated).catch(() => {});
    const list = await listStyleProfiles().catch(() => []);
    setSavedStyles(list);
    await onApplyStyle(updated);
    onClose();
  };

  const handleDeleteSaved = async (styleId: string) => {
    await deleteStyleProfile(styleId).catch(() => {});
    const nextList = await listStyleProfiles().catch(() => []);
    setSavedStyles(nextList);
    if (draftProfile?.id === styleId) {
      setDraftProfile(null);
    }
    if (activeStyle?.id === styleId) {
      await onRemoveStyle();
    }
  };

  const handleRemoveActive = async () => {
    await onRemoveStyle();
    setDraftProfile(null);
    onClose();
  };

  const maxTrimStart = selectedVideo
    ? Math.max(0, Math.floor(selectedVideo.durationSec - 5))
    : 0;
  const maxSectionLen = selectedVideo
    ? Math.max(
        5,
        Math.min(
          MAX_REFERENCE_VIDEO_SECONDS,
          Math.floor(selectedVideo.durationSec - trimStartSec)
        )
      )
    : MAX_REFERENCE_VIDEO_SECONDS;
  const clampedTrimLength = Math.min(trimLengthSec, maxSectionLen);
  const clampedTrimEnd = selectedVideo
    ? Math.min(selectedVideo.durationSec, trimStartSec + clampedTrimLength)
    : 0;

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="reference-style-modal-title"
        >
          <motion.div
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.16 }}
            onClick={handleClose}
            className="fixed inset-0 bg-black/75 backdrop-blur-xs"
          />

          <motion.div
            initial={{ opacity: 0, scale: 0.97, y: 8 }}
            animate={{ opacity: 1, scale: 1, y: 0 }}
            exit={{ opacity: 0, scale: 0.97, y: 8 }}
            transition={{ duration: 0.18, ease: [0.16, 1, 0.3, 1] }}
            className="relative z-10 flex max-h-[90dvh] w-full max-w-xl flex-col rounded-2xl border border-white/[0.1] bg-[#141721] shadow-2xl"
          >
            {/* Header */}
            <div className="flex shrink-0 items-center justify-between gap-3 border-b border-white/[0.08] px-5 py-4">
              <div className="flex min-w-0 items-center gap-2.5">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#8A87FA]">
                  <Palette className="h-5 w-5" aria-hidden="true" />
                </div>
                <div className="min-w-0">
                  <h2
                    id="reference-style-modal-title"
                    className="truncate text-base font-semibold text-[#F3F4F8]"
                  >
                    {STRINGS.referenceStyle.modalTitle}
                  </h2>
                </div>
              </div>

              <button
                type="button"
                onClick={handleClose}
                aria-label={STRINGS.export.closeModal}
                className="flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl text-[#A1A7B8] transition-colors hover:bg-white/[0.06] hover:text-white"
              >
                <X className="h-5 w-5" aria-hidden="true" />
              </button>
            </div>

            {/* Scrollable Body */}
            <div className="flex-1 space-y-5 overflow-y-auto px-5 py-5">
              <p className="text-xs leading-relaxed text-[#A1A7B8]">
                {STRINGS.referenceStyle.modalSubtitle}
              </p>

              {/* Upload Section */}
              <div className="rounded-2xl border border-white/[0.08] bg-[#10131C] p-4">
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="video/mp4,video/webm,video/quicktime,video/*"
                  onChange={(e) => void handleFileChange(e)}
                  className="hidden"
                />
                <button
                  type="button"
                  disabled={isBusy}
                  onClick={() => fileInputRef.current?.click()}
                  className="flex min-h-[52px] w-full items-center justify-between gap-3 rounded-xl border border-dashed border-[#6D6AF6]/45 bg-[#141724] px-4 py-3 text-left transition-colors hover:border-[#6D6AF6] hover:bg-[#191D2E] disabled:opacity-50"
                >
                  <span className="flex min-w-0 items-center gap-3">
                    <Upload
                      className="h-4 w-4 shrink-0 text-[#8A87FA]"
                      aria-hidden="true"
                    />
                    <span className="truncate text-xs font-medium text-[#F3F4F8] sm:text-sm">
                      {fileMeta ? fileMeta.fileName : STRINGS.referenceStyle.uploadLabel}
                    </span>
                  </span>
                </button>

                <p className="mt-2 text-[11px] text-[#6F7689]">
                  {STRINGS.referenceStyle.limitsRule}
                </p>

                {/* File Size & Length Info Card (shown for accepted OR rejected files) */}
                {fileMeta ? (
                  <div className="mt-3 flex flex-wrap items-center gap-3 rounded-xl border border-white/[0.08] bg-[#141724] px-3.5 py-2.5 text-xs">
                    <Film
                      className="h-4 w-4 shrink-0 text-[#8A87FA]"
                      aria-hidden="true"
                    />
                    <span className="text-[#A1A7B8]">
                      {STRINGS.referenceStyle.fileInfoSizeLabel}{' '}
                      <strong className="text-[#F3F4F8]">
                        {formatVideoSizeMb(fileMeta.fileSizeBytes)}
                      </strong>
                    </span>
                    <span className="text-[#6F7689]" aria-hidden="true">
                      •
                    </span>
                    <span className="text-[#A1A7B8]">
                      {STRINGS.referenceStyle.fileInfoDurationLabel}{' '}
                      <strong className="text-[#F3F4F8]">
                        {fileMeta.durationSec !== null
                          ? formatVideoDurationClock(fileMeta.durationSec)
                          : 'অজানা'}
                      </strong>
                    </span>
                  </div>
                ) : null}

                {/* Section Picker when video > 3 minutes (+2s tolerance) */}
                {selectedVideo && selectedVideo.needsSectionPick ? (
                  <div className="mt-4 space-y-3 rounded-xl border border-[#6D6AF6]/35 bg-[#161A2B] p-3.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      <Scissors
                        className="mt-0.5 h-4 w-4 shrink-0 text-[#8A87FA]"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold text-[#F3F4F8]">
                          {STRINGS.referenceStyle.sectionPickerTitle}
                        </p>
                        <p className="mt-1 leading-relaxed text-[#A1A7B8]">
                          {STRINGS.referenceStyle.sectionPickerBody}
                        </p>
                      </div>
                    </div>

                    <div className="space-y-2.5 pt-1">
                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px] text-[#C5CAD8]">
                          <span>{STRINGS.referenceStyle.sectionStartLabel}</span>
                          <span className="font-mono font-semibold text-white">
                            {formatVideoDurationClock(trimStartSec)}
                          </span>
                        </div>
                        <input
                          type="range"
                          min={0}
                          max={maxTrimStart}
                          step={1}
                          disabled={isBusy}
                          value={Math.min(trimStartSec, maxTrimStart)}
                          onChange={(e) => {
                            const nextStart = Number(e.target.value);
                            setTrimStartSec(nextStart);
                            const remaining = Math.max(
                              5,
                              Math.floor(selectedVideo.durationSec - nextStart)
                            );
                            if (trimLengthSec > remaining) {
                              setTrimLengthSec(
                                Math.min(MAX_REFERENCE_VIDEO_SECONDS, remaining)
                              );
                            }
                          }}
                          className="h-8 w-full cursor-pointer accent-[#6D6AF6]"
                        />
                      </div>

                      <div>
                        <div className="mb-1 flex items-center justify-between text-[11px] text-[#C5CAD8]">
                          <span>{STRINGS.referenceStyle.sectionLengthLabel}</span>
                          <span className="font-mono font-semibold text-white">
                            {formatVideoDurationClock(clampedTrimLength)}
                          </span>
                        </div>
                        <div className="mb-2 flex flex-wrap gap-1.5">
                          {SECTION_PRESET_SECONDS.filter(
                            (sec) => sec <= maxSectionLen
                          ).map((sec) => (
                            <button
                              key={sec}
                              type="button"
                              disabled={isBusy}
                              onClick={() => setTrimLengthSec(sec)}
                              className={`min-h-[36px] rounded-lg px-2.5 text-[11px] font-medium transition-colors ${
                                clampedTrimLength === sec
                                  ? 'bg-[#6D6AF6] text-white'
                                  : 'bg-[#10131C] text-[#C5CAD8] hover:bg-white/[0.08]'
                              }`}
                            >
                              {sec >= 60 ? `${sec / 60} মি.` : `${sec} সে.`}
                            </button>
                          ))}
                        </div>
                        <input
                          type="range"
                          min={5}
                          max={maxSectionLen}
                          step={1}
                          disabled={isBusy}
                          value={clampedTrimLength}
                          onChange={(e) => setTrimLengthSec(Number(e.target.value))}
                          className="h-8 w-full cursor-pointer accent-[#6D6AF6]"
                        />
                      </div>

                      <div className="flex items-center justify-between rounded-lg bg-[#10131C] px-3 py-2 text-[11px] text-[#D2D6E2]">
                        <span>{STRINGS.referenceStyle.sectionSelectedRangeLabel}</span>
                        <span className="font-mono font-semibold text-[#9E9BFF]">
                          {formatVideoDurationClock(trimStartSec)} –{' '}
                          {formatVideoDurationClock(clampedTrimEnd)} (
                          {formatVideoDurationClock(clampedTrimLength)})
                        </span>
                      </div>
                    </div>
                  </div>
                ) : null}

                {/* Consent & Analyze Gate */}
                {selectedVideo ? (
                  <div className="mt-4 space-y-3 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3.5 text-xs">
                    <div className="flex items-start gap-2.5">
                      <ShieldAlert
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold text-amber-100">
                          {STRINGS.referenceStyle.privacyTitle}
                        </p>
                        <p className="mt-1 leading-relaxed text-amber-200/85">
                          {STRINGS.referenceStyle.privacyBody}
                        </p>
                      </div>
                    </div>

                    <label className="flex min-h-[44px] cursor-pointer items-center gap-2.5 rounded-lg bg-black/20 px-3 py-2 text-[#F3F4F8]">
                      <input
                        type="checkbox"
                        checked={consentChecked}
                        disabled={isBusy}
                        onChange={(e) => setConsentChecked(e.target.checked)}
                        className="h-4 w-4 accent-[#6D6AF6]"
                      />
                      <span className="text-xs leading-snug">
                        {STRINGS.referenceStyle.privacyConsentLabel}
                      </span>
                    </label>

                    {!isBusy ? (
                      <button
                        type="button"
                        disabled={!consentChecked}
                        onClick={() => void runAnalysis('compress_and_upload')}
                        className="flex min-h-[44px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white transition-colors hover:bg-[#7A77F8] disabled:cursor-not-allowed disabled:opacity-50"
                      >
                        <Sparkles className="h-4 w-4" aria-hidden="true" />
                        <span>{STRINGS.referenceStyle.analyzeBtn}</span>
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {/* Real Progress & Cancel Control */}
                {isBusy ? (
                  <div
                    role="status"
                    aria-live="polite"
                    className="mt-3 space-y-2.5 rounded-xl border border-[#6D6AF6]/35 bg-[#15192A] p-3.5 text-xs"
                  >
                    <div className="flex items-center justify-between gap-2">
                      <span className="flex items-center gap-2 font-medium text-[#F3F4F8]">
                        <Loader2
                          className="h-4 w-4 shrink-0 animate-spin text-[#8A87FA]"
                          aria-hidden="true"
                        />
                        <span>{STRINGS.referenceStyle.stageLabels[progress.stage]}</span>
                      </span>
                      {typeof progress.percent === 'number' ? (
                        <span className="font-mono text-xs font-semibold text-[#9E9BFF]">
                          {progress.percent}%
                        </span>
                      ) : null}
                    </div>

                    {progress.detail ? (
                      <p className="text-[11px] text-[#A1A7B8]">
                        ({progress.detail})
                      </p>
                    ) : null}

                    <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                      {typeof progress.percent === 'number' ? (
                        <div
                          className="h-full rounded-full bg-[#6D6AF6] transition-all duration-150"
                          style={{
                            width: `${Math.max(4, Math.min(100, progress.percent))}%`,
                          }}
                        />
                      ) : (
                        <div className="h-full w-2/5 animate-pulse rounded-full bg-[#6D6AF6]" />
                      )}
                    </div>

                    {progress.stage !== 'reading' ? (
                      <button
                        type="button"
                        onClick={handleCancelAnalyze}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/[0.12] bg-[#1C2133] px-4 text-xs font-medium text-[#E2E5EE] transition-colors hover:bg-red-500/15 hover:text-red-200"
                      >
                        {STRINGS.referenceStyle.cancelBtn}
                      </button>
                    ) : null}
                  </div>
                ) : null}

                {/* Canceled Notice */}
                {statusNotice && !isBusy ? (
                  <div className="mt-3 rounded-xl border border-white/[0.1] bg-[#151926] p-3 text-xs text-[#C5CAD8]">
                    {statusNotice}
                  </div>
                ) : null}

                {/* Stage-Tagged Error + Compression Mobile-Data Warning Fallback */}
                {errorInfo && !isBusy ? (
                  <div
                    role="alert"
                    className="mt-3 space-y-3 rounded-xl border border-red-500/35 bg-red-500/10 p-3.5 text-xs text-red-100"
                  >
                    <div className="flex items-start gap-2">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1 space-y-1">
                        <p className="font-semibold text-red-200">
                          {STRINGS.referenceStyle.failedStagePrefix}{' '}
                          {STRINGS.referenceStyle.failedStageNames[errorInfo.stage]}
                        </p>
                        <p className="leading-relaxed text-red-100/90 break-words">
                          {errorInfo.message}
                        </p>
                      </div>
                    </div>

                    {missingKeyError ? (
                      <button
                        type="button"
                        onClick={() => {
                          handleClose();
                          onOpenSettings();
                        }}
                        className="min-h-[44px] rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white"
                      >
                        {STRINGS.home.goToSettingsCta}
                      </button>
                    ) : null}

                    {/* Fallback Choice when Compression fails: Warn about mobile data before uploading original */}
                    {errorInfo.isCompressionFailure &&
                    selectedVideo &&
                    consentChecked ? (
                      <div className="space-y-2.5 rounded-xl border border-amber-500/35 bg-amber-500/10 p-3 text-amber-100">
                        <p className="font-semibold text-amber-200">
                          {STRINGS.referenceStyle.compressionFailedWarningTitle}
                        </p>
                        <p className="leading-relaxed text-amber-100/90">
                          {STRINGS.referenceStyle.compressionMobileDataWarning} (
                          {formatVideoSizeMb(selectedVideo.fileSizeBytes)})
                        </p>
                        <div className="flex flex-col gap-2 sm:flex-row">
                          <button
                            type="button"
                            onClick={() =>
                              void runAnalysis('upload_original_after_warning')
                            }
                            className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl bg-amber-500/25 px-3 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/35"
                          >
                            {STRINGS.referenceStyle.uploadOriginalCta}
                          </button>
                          <button
                            type="button"
                            onClick={() => void runAnalysis('frames_only')}
                            className="flex min-h-[44px] flex-1 items-center justify-center rounded-xl border border-white/[0.15] bg-[#141724] px-3 text-xs font-medium text-[#E2E5EE] transition-colors hover:bg-white/[0.08]"
                          >
                            {STRINGS.referenceStyle.useFramesInsteadCta}
                          </button>
                        </div>
                      </div>
                    ) : null}

                    {/* Optional 20-frame fallback recovery if processing/analyzing failed */}
                    {!errorInfo.isCompressionFailure &&
                    !missingKeyError &&
                    (errorInfo.stage === 'processing' ||
                      errorInfo.stage === 'analyzing') &&
                    selectedVideo &&
                    consentChecked ? (
                      <button
                        type="button"
                        onClick={() => void runAnalysis('frames_only')}
                        className="flex min-h-[44px] w-full items-center justify-center rounded-xl border border-white/[0.15] bg-[#141724] px-3 text-xs font-medium text-[#E2E5EE] transition-colors hover:bg-white/[0.08]"
                      >
                        {STRINGS.referenceStyle.tryFramesRecoveryCta}
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </div>

              {/* Active / Extracted Style Profile Breakdown & Editor */}
              {draftProfile ? (
                <div className="space-y-4 rounded-2xl border border-[#6D6AF6]/35 bg-[#10131C] p-4">
                  {draftProfile.analysisMethod === 'frames_fallback' ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <div className="space-y-1">
                        <p>{STRINGS.referenceStyle.framesFallbackNotice}</p>
                        {draftProfile.notes ? (
                          <p className="text-[11px] text-amber-200/80">
                            {draftProfile.notes}
                          </p>
                        ) : null}
                      </div>
                    </div>
                  ) : analysisSummaryNote ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-emerald-500/25 bg-emerald-500/10 p-3 text-xs leading-relaxed text-emerald-200">
                      <CheckCircle2
                        className="mt-0.5 h-4 w-4 shrink-0 text-emerald-400"
                        aria-hidden="true"
                      />
                      <span>{analysisSummaryNote}</span>
                    </div>
                  ) : null}

                  {/* Matched vs Unsupported */}
                  <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <div className="rounded-xl border border-emerald-500/25 bg-emerald-500/5 p-3">
                      <p className="text-[11px] font-semibold text-emerald-300">
                        {STRINGS.referenceStyle.matchedHeading}
                      </p>
                      <ul className="mt-1.5 space-y-1 text-xs text-[#D2D6E2]">
                        {draftProfile.matchedTraits.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <CheckCircle2
                              className="mt-0.5 h-3.5 w-3.5 shrink-0 text-emerald-400"
                              aria-hidden="true"
                            />
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>

                    <div className="rounded-xl border border-white/[0.08] bg-white/[0.02] p-3">
                      <p className="text-[11px] font-semibold text-amber-300">
                        {STRINGS.referenceStyle.unsupportedHeading}
                      </p>
                      <ul className="mt-1.5 space-y-1 text-xs text-[#A1A7B8]">
                        {draftProfile.unsupportedTraits.map((item, idx) => (
                          <li key={idx} className="flex items-start gap-1.5">
                            <span aria-hidden="true">•</span>
                            <span>{item}</span>
                          </li>
                        ))}
                      </ul>
                    </div>
                  </div>

                  {/* Editable Style Controls */}
                  <div className="space-y-3 border-t border-white/[0.07] pt-3">
                    <p className="text-xs font-semibold text-[#F3F4F8]">
                      {STRINGS.referenceStyle.editorHeading}
                    </p>

                    <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
                      <div>
                        <label className="mb-1 block text-[11px] text-[#A1A7B8]">
                          {STRINGS.referenceStyle.styleNameLabel}
                        </label>
                        <input
                          type="text"
                          value={draftProfile.name}
                          onChange={(e) =>
                            setDraftProfile({
                              ...draftProfile,
                              name: e.target.value,
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-xs text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                        />
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] text-[#A1A7B8]">
                          {STRINGS.referenceStyle.mappedStyleLabel}
                        </label>
                        <select
                          value={draftProfile.mappedStyle}
                          onChange={(e) =>
                            setDraftProfile({
                              ...draftProfile,
                              mappedStyle: e.target.value as VideoStyle,
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-xs text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                        >
                          {STYLE_CHOICES.map((st) => (
                            <option key={st} value={st}>
                              {st}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] text-[#A1A7B8]">
                          {STRINGS.referenceStyle.motionEnergyLabel}
                        </label>
                        <select
                          value={draftProfile.motionEnergy}
                          onChange={(e) =>
                            setDraftProfile({
                              ...draftProfile,
                              motionEnergy: e.target.value as MotionEnergy,
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-xs text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                        >
                          {ENERGY_CHOICES.map((en) => (
                            <option key={en} value={en}>
                              {STRINGS.referenceStyle.motionEnergyOptions[en]}
                            </option>
                          ))}
                        </select>
                      </div>

                      <div>
                        <label className="mb-1 block text-[11px] text-[#A1A7B8]">
                          {STRINGS.referenceStyle.subtitleLookLabel}
                        </label>
                        <select
                          value={draftProfile.preferredSubtitleLook}
                          onChange={(e) =>
                            setDraftProfile({
                              ...draftProfile,
                              preferredSubtitleLook: e.target
                                .value as SubtitleLookPreset,
                            })
                          }
                          className="min-h-[44px] w-full rounded-xl border border-white/[0.08] bg-[#141721] px-3 text-xs text-[#F3F4F8] focus:border-[#6D6AF6]/70 focus:outline-none"
                        >
                          {SUBTITLE_LOOK_CHOICES.map((look) => (
                            <option key={look} value={look}>
                              {STRINGS.referenceStyle.subtitleLookOptions[look]}
                            </option>
                          ))}
                        </select>
                      </div>
                    </div>

                    {/* 5 Editable Color Pickers */}
                    <div>
                      <p className="mb-2 text-[11px] text-[#A1A7B8]">
                        {STRINGS.referenceStyle.colorsHeading}
                      </p>
                      <div className="grid grid-cols-5 gap-2">
                        {(
                          [
                            ['bgPrimary', STRINGS.referenceStyle.colorPrimaryLabel],
                            ['bgSecondary', STRINGS.referenceStyle.colorSecondaryLabel],
                            ['accent', STRINGS.referenceStyle.colorAccentLabel],
                            ['textPrimary', STRINGS.referenceStyle.colorTextLabel],
                            ['highlightColor', STRINGS.referenceStyle.colorHighlightLabel],
                          ] as const
                        ).map(([key, label]) => (
                          <label
                            key={key}
                            className="flex flex-col items-center gap-1 rounded-xl border border-white/[0.08] bg-[#141721] p-2 text-center"
                          >
                            <input
                              type="color"
                              value={draftProfile.colors[key]}
                              onChange={(e) =>
                                setDraftProfile({
                                  ...draftProfile,
                                  colors: {
                                    ...draftProfile.colors,
                                    [key]: e.target.value,
                                  },
                                })
                              }
                              className="h-8 w-full cursor-pointer rounded border-0 bg-transparent p-0"
                            />
                            <span className="truncate text-[10px] text-[#A1A7B8]">
                              {label}
                            </span>
                          </label>
                        ))}
                      </div>
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2">
                      <button
                        type="button"
                        onClick={() => void handleSaveAndApply()}
                        className="flex min-h-[44px] flex-1 items-center justify-center gap-1.5 rounded-xl bg-[#6D6AF6] px-4 text-xs font-semibold text-white hover:bg-[#7A77F8]"
                      >
                        <Check className="h-4 w-4" aria-hidden="true" />
                        <span>{STRINGS.referenceStyle.saveAndApplyBtn}</span>
                      </button>

                      {activeStyle ? (
                        <button
                          type="button"
                          onClick={() => void handleRemoveActive()}
                          className="min-h-[44px] rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-3.5 text-xs font-medium text-[#E2E5EE] hover:bg-red-500/12 hover:text-red-300"
                        >
                          {STRINGS.referenceStyle.removeActiveBtn}
                        </button>
                      ) : null}
                    </div>
                  </div>
                </div>
              ) : null}

              {/* Saved Reference Styles List */}
              {savedStyles.length > 0 ? (
                <div className="space-y-2.5">
                  <p className="text-xs font-semibold text-[#A1A7B8]">
                    {STRINGS.referenceStyle.savedStylesHeading}
                  </p>
                  <div className="divide-y divide-white/[0.07] rounded-2xl border border-white/[0.08] bg-[#10131C]">
                    {savedStyles.map((item) => {
                      const isActive = activeStyle?.id === item.id;
                      return (
                        <div
                          key={item.id}
                          className="flex items-center justify-between gap-2 px-3.5 py-2.5"
                        >
                          <button
                            type="button"
                            onClick={() => setDraftProfile(item)}
                            className="flex min-h-[44px] min-w-0 flex-1 items-center gap-3 text-left"
                          >
                            <span className="flex shrink-0 -space-x-1">
                              {[
                                item.colors.bgPrimary,
                                item.colors.accent,
                                item.colors.highlightColor,
                              ].map((c, idx) => (
                                <span
                                  key={idx}
                                  className="h-4 w-4 rounded-full border border-white/20"
                                  style={{ backgroundColor: c }}
                                />
                              ))}
                            </span>
                            <span className="min-w-0 flex-1">
                              <span className="block truncate text-xs font-medium text-[#F3F4F8]">
                                {item.name}
                              </span>
                              <span className="block text-[11px] text-[#6F7689]">
                                {item.mappedStyle} ·{' '}
                                {STRINGS.referenceStyle.motionEnergyOptions[item.motionEnergy]}
                              </span>
                            </span>
                          </button>

                          <div className="flex shrink-0 items-center gap-1.5">
                            <button
                              type="button"
                              onClick={() => {
                                void onApplyStyle(item);
                                onClose();
                              }}
                              className={`min-h-[38px] rounded-lg px-2.5 text-xs font-medium ${
                                isActive
                                  ? 'bg-emerald-500/20 text-emerald-300'
                                  : 'bg-[#1B1F2C] text-[#E2E5EE] hover:bg-[#6D6AF6] hover:text-white'
                              }`}
                            >
                              {isActive
                                ? STRINGS.studio.savedBadge
                                : STRINGS.referenceStyle.applySavedBtn}
                            </button>
                            <button
                              type="button"
                              aria-label={`${STRINGS.referenceStyle.deleteSavedBtn}: ${item.name}`}
                              onClick={() => void handleDeleteSaved(item.id)}
                              className="flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg text-[#6F7689] hover:bg-red-500/15 hover:text-red-400"
                            >
                              <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                            </button>
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ) : null}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
