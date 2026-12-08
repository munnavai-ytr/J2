'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  HardDrive,
  Loader2,
  Volume2,
  VolumeX,
  X,
} from 'lucide-react';
import {
  AudioExportFailedError,
  cleanupOpfsExportTemps,
  detectExportCapabilities,
  exportScenePlanVideo,
  formatBytesCompact,
  TabHiddenExportError,
} from '@/lib/export-video';
import { getTotalDuration } from '@/lib/scene-plan';
import { STRINGS } from '@/lib/strings';
import type {
  AudioClipRecord,
  ExportCapabilities,
  ExportProgressState,
  Resolution,
  ScenePlan,
  SubtitleCue,
  VoiceMode,
} from '@/lib/types';

interface ExportModalProps {
  open: boolean;
  plan: ScenePlan;
  initialResolution: Resolution;
  smartText: boolean;
  subtitles: boolean;
  subtitleCues: SubtitleCue[];
  voiceEnabled: boolean;
  voiceMode: VoiceMode;
  voiceClipsBySceneId: Record<string, AudioClipRecord>;
  ownVoiceBytes: ArrayBuffer | null;
  sfxEnabled: boolean;
  capabilities: ExportCapabilities | null;
  onCapabilitiesResolved: (caps: ExportCapabilities) => void;
  onClose: () => void;
}

const LOW_STORAGE_THRESHOLD_BYTES = 80 * 1024 * 1024; // 80 MB

export default function ExportModal({
  open,
  plan,
  initialResolution,
  smartText,
  subtitles,
  subtitleCues,
  voiceEnabled,
  voiceMode,
  voiceClipsBySceneId,
  ownVoiceBytes,
  sfxEnabled,
  capabilities,
  onCapabilitiesResolved,
  onClose,
}: ExportModalProps) {
  const [selectedRes, setSelectedRes] = useState<Resolution>('720p');
  const [exportState, setExportState] = useState<ExportProgressState>({
    status: 'idle',
  });
  const abortControllerRef = useRef<AbortController | null>(null);
  const activeBlobUrlRef = useRef<string | null>(null);

  const revokeActiveBlobUrl = () => {
    if (activeBlobUrlRef.current) {
      URL.revokeObjectURL(activeBlobUrlRef.current);
      activeBlobUrlRef.current = null;
    }
  };

  useEffect(() => {
    if (!open) return;
    let active = true;
    const totalSec = getTotalDuration(plan);
    detectExportCapabilities(plan.aspect).then((caps) => {
      if (!active) return;
      onCapabilitiesResolved(caps);
      // Recommend 720p automatically on low-end devices or long (>60s) videos
      const shouldPrefer720 = caps.isLowEndDevice || totalSec > 65;
      setSelectedRes(
        !shouldPrefer720 &&
          initialResolution === '1080p' &&
          caps.mp4Supported1080p
          ? '1080p'
          : '720p'
      );
    });
    return () => {
      active = false;
    };
  }, [open, plan, initialResolution, onCapabilitiesResolved]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && exportState.status !== 'exporting') {
        revokeActiveBlobUrl();
        void cleanupOpfsExportTemps();
        setExportState({ status: 'idle' });
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, exportState.status, onClose]);

  useEffect(() => {
    return () => {
      abortControllerRef.current?.abort();
      revokeActiveBlobUrl();
      void cleanupOpfsExportTemps();
    };
  }, []);

  const handleClose = () => {
    if (exportState.status === 'exporting') {
      return;
    }
    revokeActiveBlobUrl();
    void cleanupOpfsExportTemps();
    setExportState({ status: 'idle' });
    onClose();
  };

  const handleStartExport = async (allowSilentFallback = false) => {
    if (!capabilities) return;
    revokeActiveBlobUrl();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const effectiveRes: Resolution =
      selectedRes === '1080p' && capabilities.mp4Supported1080p
        ? '1080p'
        : '720p';

    const audioRequested = (voiceEnabled || sfxEnabled) && !allowSilentFallback;
    const useMp4Video =
      effectiveRes === '1080p'
        ? capabilities.mp4Supported1080p
        : capabilities.mp4Supported720p;

    const format =
      useMp4Video && (!audioRequested || capabilities.aacSupported)
        ? 'mp4'
        : 'webm';

    setExportState({
      status: 'exporting',
      format,
      progress: 0,
      resolution: effectiveRes,
      usedOpfs: capabilities.opfsSupported && format === 'mp4',
    });

    try {
      const result = await exportScenePlanVideo({
        plan,
        resolution: effectiveRes,
        smartText,
        subtitles,
        subtitleCues,
        voiceEnabled,
        voiceMode,
        voiceClipsBySceneId,
        ownVoiceBytes,
        sfxEnabled,
        allowSilentFallback,
        capabilities,
        signal: controller.signal,
        onProgress: (progress) => {
          setExportState((prev) =>
            prev.status === 'exporting' ? { ...prev, progress } : prev
          );
        },
      });

      if (result.status === 'canceled') {
        setExportState({ status: 'canceled' });
        return;
      }

      if (result.blob.size <= 0) {
        setExportState({
          status: 'error',
          message: STRINGS.export.emptyFileError,
        });
        return;
      }

      const blobUrl = URL.createObjectURL(result.blob);
      activeBlobUrlRef.current = blobUrl;

      setExportState({
        status: 'done',
        format: result.format,
        blobUrl,
        fileName: result.fileName,
        byteLength: result.blob.size,
        resolution: effectiveRes,
        hasAudio: result.hasAudio,
        usedOpfs: result.usedOpfs,
      });
    } catch (error) {
      if (error instanceof TabHiddenExportError) {
        setExportState({
          status: 'error',
          message: error.message,
          tabHiddenAborted: true,
        });
        return;
      }

      if (error instanceof AudioExportFailedError) {
        setExportState({
          status: 'needs_silent_confirm',
          audioErrorMessage: error.message,
          resolution: effectiveRes,
        });
        return;
      }

      const msg =
        error instanceof Error && error.message
          ? error.message
          : 'Unknown export error';
      setExportState({
        status: 'error',
        message: `${STRINGS.export.exportErrorPrefix} ${msg}`,
      });
    } finally {
      abortControllerRef.current = null;
    }
  };

  const handleCancelExport = () => {
    abortControllerRef.current?.abort();
  };

  const totalDurationSec = getTotalDuration(plan);
  const isLongVideo = totalDurationSec > 65;
  const audioRequested = voiceEnabled || sfxEnabled;
  const canAnyExport =
    capabilities !== null &&
    (capabilities.mp4Supported720p ||
      capabilities.mp4Supported1080p ||
      capabilities.webmWebCodecsSupported ||
      capabilities.webmFallbackSupported);

  const isMp4VideoAvailable =
    capabilities !== null &&
    (capabilities.mp4Supported720p || capabilities.mp4Supported1080p);
  const willExportMp4 =
    isMp4VideoAvailable &&
    (!audioRequested || Boolean(capabilities?.aacSupported));

  const storageLow =
    capabilities?.estimatedAvailableBytes !== null &&
    capabilities?.estimatedAvailableBytes !== undefined &&
    capabilities.estimatedAvailableBytes < LOW_STORAGE_THRESHOLD_BYTES;

  const show720pRecommendation =
    Boolean(capabilities?.isLowEndDevice) || isLongVideo;

  return (
    <AnimatePresence>
      {open ? (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="export-modal-title"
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
            className="relative z-10 max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-2xl border border-white/[0.1] bg-[#141721] p-6 shadow-2xl"
          >
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-2.5">
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#1B1F2C] text-[#8A87FA]">
                  <Film className="h-5 w-5" aria-hidden="true" />
                </div>
                <h2
                  id="export-modal-title"
                  className="text-base font-semibold text-[#F3F4F8]"
                >
                  {STRINGS.export.modalTitle}
                </h2>
              </div>

              {exportState.status !== 'exporting' ? (
                <button
                  type="button"
                  onClick={handleClose}
                  aria-label={STRINGS.export.closeModal}
                  className="flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#A1A7B8] transition-colors duration-150 hover:bg-white/[0.06] hover:text-white focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                >
                  <X className="h-5 w-5" aria-hidden="true" />
                </button>
              ) : null}
            </div>

            <div className="mt-5 space-y-4">
              {!capabilities || !capabilities.checked ? (
                <div className="flex items-center gap-3 rounded-xl border border-white/[0.08] bg-[#10131C] p-4 text-sm text-[#A1A7B8]">
                  <Loader2
                    className="h-4 w-4 animate-spin text-[#8A87FA]"
                    aria-hidden="true"
                  />
                  <span>{STRINGS.export.checkingSupport}</span>
                </div>
              ) : !canAnyExport ? (
                <div className="flex items-start gap-3 rounded-xl border border-red-500/30 bg-red-500/10 p-4 text-xs leading-relaxed text-red-200">
                  <AlertTriangle
                    className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                    aria-hidden="true"
                  />
                  <div>
                    <p className="font-semibold text-red-200">
                      {STRINGS.export.unsupportedTitle}
                    </p>
                    <p className="mt-1 text-red-200/85">
                      {STRINGS.export.unsupportedBody}
                    </p>
                  </div>
                </div>
              ) : (
                <>
                  {/* Format, OPFS & Storage Readiness */}
                  <div className="space-y-2 rounded-xl border border-white/[0.08] bg-[#10131C] p-3.5 text-xs text-[#A1A7B8]">
                    <div className="flex items-center justify-between gap-2">
                      <p className="font-medium text-[#E2E5EE]">
                        {willExportMp4
                          ? audioRequested
                            ? STRINGS.export.formatMp4AudioLabel
                            : STRINGS.export.formatMp4Label
                          : audioRequested && capabilities.webmWebCodecsSupported
                            ? STRINGS.export.formatWebmOpusLabel
                            : STRINGS.export.formatWebmFallbackLabel}
                      </p>
                      <span className="inline-flex items-center gap-1 rounded-md bg-white/[0.06] px-2 py-0.5 text-[11px] text-[#E2E5EE]">
                        {audioRequested ? (
                          <Volume2 className="h-3.5 w-3.5 text-[#8A87FA]" aria-hidden="true" />
                        ) : (
                          <VolumeX className="h-3.5 w-3.5 text-[#6F7689]" aria-hidden="true" />
                        )}
                      </span>
                    </div>

                    <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] text-[#8A87FA]">
                      <span className="inline-flex items-center gap-1.5">
                        <HardDrive className="h-3.5 w-3.5" aria-hidden="true" />
                        {capabilities.opfsSupported
                          ? STRINGS.export.opfsActiveBadge
                          : STRINGS.export.opfsFallbackBadge}
                      </span>
                      {capabilities.estimatedAvailableBytes !== null ? (
                        <span className="text-[#6F7689] tabular-nums">
                          {STRINGS.export.storageAvailablePrefix}{' '}
                          {formatBytesCompact(capabilities.estimatedAvailableBytes)}
                        </span>
                      ) : null}
                    </div>

                    {!willExportMp4 ? (
                      <p className="leading-relaxed text-amber-300/90">
                        {STRINGS.export.formatWebmNote}
                      </p>
                    ) : null}
                  </div>

                  {/* Low-End Device / Long Video Warning */}
                  {show720pRecommendation &&
                  exportState.status !== 'exporting' &&
                  exportState.status !== 'done' ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-amber-500/30 bg-amber-500/10 p-3 text-xs leading-relaxed text-amber-200">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                        aria-hidden="true"
                      />
                      <div>
                        <p className="font-semibold text-amber-100">
                          {STRINGS.export.lowEndWarningTitle}
                        </p>
                        <p className="mt-0.5 text-amber-200/85">
                          {STRINGS.export.lowEndWarningBody}
                        </p>
                      </div>
                    </div>
                  ) : null}

                  {/* Low Storage Warning */}
                  {storageLow && exportState.status === 'idle' ? (
                    <div className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 p-3 text-xs text-red-200">
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0 text-red-400"
                        aria-hidden="true"
                      />
                      <span>{STRINGS.export.storageLowWarning}</span>
                    </div>
                  ) : null}

                  {/* Resolution picker */}
                  {exportState.status !== 'exporting' &&
                  exportState.status !== 'needs_silent_confirm' ? (
                    <div>
                      <p className="mb-2 text-xs font-medium text-[#A1A7B8]">
                        {STRINGS.export.resolutionLabel}
                      </p>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => setSelectedRes('720p')}
                          aria-pressed={selectedRes === '720p'}
                          className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                            selectedRes === '720p'
                              ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                              : 'border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] hover:text-white'
                          }`}
                        >
                          {STRINGS.export.res720Label}
                        </button>

                        {willExportMp4 && capabilities.mp4Supported1080p ? (
                          <button
                            type="button"
                            onClick={() => setSelectedRes('1080p')}
                            aria-pressed={selectedRes === '1080p'}
                            className={`min-h-[44px] rounded-xl border px-3 text-xs font-medium transition-colors duration-150 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6] ${
                              selectedRes === '1080p'
                                ? 'border-[#6D6AF6]/70 bg-[#6D6AF6]/16 text-white'
                                : 'border-white/[0.08] bg-[#1B1F2C] text-[#A1A7B8] hover:text-white'
                            }`}
                          >
                            {STRINGS.export.res1080Label}
                          </button>
                        ) : (
                          <div className="flex min-h-[44px] items-center justify-center rounded-xl border border-white/[0.05] bg-[#12151E] px-2.5 text-center text-[11px] text-[#6F7689]">
                            {STRINGS.export.res1080Unsupported}
                          </div>
                        )}
                      </div>
                    </div>
                  ) : null}

                  {/* Ask User Before Exporting Silent Video When Audio Fails */}
                  {exportState.status === 'needs_silent_confirm' ? (
                    <div
                      role="alertdialog"
                      aria-label={STRINGS.export.silentConfirmTitle}
                      className="space-y-3 rounded-xl border border-amber-500/35 bg-amber-500/10 p-4 text-xs leading-relaxed text-amber-100"
                    >
                      <div className="flex items-start gap-2.5">
                        <AlertTriangle
                          className="mt-0.5 h-4 w-4 shrink-0 text-amber-300"
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-semibold text-amber-100">
                            {STRINGS.export.silentConfirmTitle}
                          </p>
                          <p className="mt-1 text-amber-200/90">
                            {exportState.audioErrorMessage}
                          </p>
                          <p className="mt-1.5 text-amber-200/75">
                            {STRINGS.export.silentConfirmBody}
                          </p>
                        </div>
                      </div>

                      <div className="flex flex-col gap-2 pt-1">
                        <button
                          type="button"
                          onClick={() => handleStartExport(true)}
                          className="min-h-[44px] w-full rounded-xl bg-amber-500/25 px-4 text-xs font-semibold text-amber-100 transition-colors hover:bg-amber-500/35 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-amber-400"
                        >
                          {STRINGS.export.silentConfirmProceed}
                        </button>
                        <button
                          type="button"
                          onClick={handleClose}
                          className="min-h-[44px] w-full rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-4 text-xs font-medium text-[#E2E5EE] transition-colors hover:bg-[#232838]"
                        >
                          {STRINGS.export.silentConfirmCancel}
                        </button>
                      </div>
                    </div>
                  ) : null}

                  {/* Active Exporting Progress */}
                  {exportState.status === 'exporting' ? (
                    <div className="space-y-3 rounded-xl border border-[#6D6AF6]/35 bg-[#10131C] p-4">
                      <div className="flex items-center justify-between text-sm">
                        <span className="font-medium text-[#F3F4F8]">
                          {STRINGS.export.exportingTitle}
                        </span>
                        <span className="font-mono text-sm font-semibold text-[#8A87FA] tabular-nums">
                          {exportState.progress}%
                        </span>
                      </div>

                      <div className="h-2 w-full overflow-hidden rounded-full bg-white/[0.08]">
                        <div
                          className="h-full rounded-full bg-[#6D6AF6] transition-[width] duration-150"
                          style={{ width: `${exportState.progress}%` }}
                        />
                      </div>

                      <p className="text-xs leading-relaxed text-amber-300/90">
                        {STRINGS.export.keepTabOpenNote}
                      </p>

                      <button
                        type="button"
                        onClick={handleCancelExport}
                        className="min-h-[44px] w-full rounded-xl border border-white/[0.1] bg-[#1B1F2C] px-4 text-sm font-medium text-[#F3F4F8] transition-colors duration-150 hover:bg-red-500/15 hover:text-red-300 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-red-400"
                      >
                        {STRINGS.export.cancelExport}
                      </button>
                    </div>
                  ) : null}

                  {/* Canceled Notice */}
                  {exportState.status === 'canceled' ? (
                    <p
                      role="status"
                      className="rounded-xl border border-white/[0.08] bg-[#10131C] px-3.5 py-3 text-xs text-[#A1A7B8]"
                    >
                      {STRINGS.export.canceledNotice}
                    </p>
                  ) : null}

                  {/* Error Notice */}
                  {exportState.status === 'error' ? (
                    <div
                      role="alert"
                      className="flex items-start gap-2.5 rounded-xl border border-red-500/30 bg-red-500/10 px-3.5 py-3 text-xs leading-relaxed text-red-300"
                    >
                      <AlertTriangle
                        className="mt-0.5 h-4 w-4 shrink-0"
                        aria-hidden="true"
                      />
                      <span>{exportState.message}</span>
                    </div>
                  ) : null}

                  {/* Done: Download only when non-empty file created */}
                  {exportState.status === 'done' &&
                  exportState.byteLength > 0 ? (
                    <div className="space-y-3 rounded-xl border border-emerald-500/30 bg-emerald-500/10 p-4">
                      <div className="flex items-center justify-between gap-2 text-xs text-emerald-300">
                        <span className="inline-flex items-center gap-1.5 font-semibold">
                          <CheckCircle2
                            className="h-4 w-4 shrink-0"
                            aria-hidden="true"
                          />
                          {STRINGS.export.doneTitle}
                        </span>
                        <span className="font-mono tabular-nums">
                          {exportState.format.toUpperCase()} ·{' '}
                          {exportState.resolution} ·{' '}
                          {formatBytesCompact(exportState.byteLength)}
                        </span>
                      </div>
                      <p className="text-[11px] text-emerald-200/85">
                        {exportState.hasAudio
                          ? STRINGS.export.exportedWithAudioNote
                          : STRINGS.export.exportedSilentNote}
                      </p>

                      <a
                        href={exportState.blobUrl}
                        download={exportState.fileName}
                        className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                      >
                        <Download className="h-4 w-4" aria-hidden="true" />
                        <span>{STRINGS.export.downloadCta}</span>
                      </a>
                    </div>
                  ) : null}

                  {/* Start / Retry Button */}
                  {exportState.status !== 'exporting' &&
                  exportState.status !== 'needs_silent_confirm' ? (
                    <button
                      type="button"
                      onClick={() => handleStartExport(false)}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                    >
                      <Film className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {exportState.status === 'error'
                          ? STRINGS.export.retryExportCta
                          : exportState.status === 'done'
                            ? STRINGS.export.exportAgain
                            : STRINGS.export.startExport}
                      </span>
                    </button>
                  ) : null}
                </>
              )}
            </div>
          </motion.div>
        </div>
      ) : null}
    </AnimatePresence>
  );
}
