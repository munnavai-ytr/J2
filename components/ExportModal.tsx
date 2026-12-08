'use client';

import { useEffect, useRef, useState } from 'react';
import { AnimatePresence, motion } from 'motion/react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  Film,
  Loader2,
  X,
} from 'lucide-react';
import {
  detectExportCapabilities,
  exportScenePlanVideo,
  formatBytesCompact,
} from '@/lib/export-video';
import { STRINGS } from '@/lib/strings';
import type {
  ExportCapabilities,
  ExportProgressState,
  Resolution,
  ScenePlan,
} from '@/lib/types';

interface ExportModalProps {
  open: boolean;
  plan: ScenePlan;
  initialResolution: Resolution;
  smartText: boolean;
  subtitles: boolean;
  capabilities: ExportCapabilities | null;
  onCapabilitiesResolved: (caps: ExportCapabilities) => void;
  onClose: () => void;
}

export default function ExportModal({
  open,
  plan,
  initialResolution,
  smartText,
  subtitles,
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
    detectExportCapabilities(plan.aspect).then((caps) => {
      if (!active) return;
      onCapabilitiesResolved(caps);
      setSelectedRes(
        initialResolution === '1080p' && caps.mp4Supported1080p
          ? '1080p'
          : '720p'
      );
    });
    return () => {
      active = false;
    };
  }, [open, plan.aspect, initialResolution, onCapabilitiesResolved]);

  useEffect(() => {
    if (!open) return;
    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && exportState.status !== 'exporting') {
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
    };
  }, []);

  const handleClose = () => {
    if (exportState.status === 'exporting') {
      return;
    }
    revokeActiveBlobUrl();
    setExportState({ status: 'idle' });
    onClose();
  };

  const handleStartExport = async () => {
    if (!capabilities) return;
    revokeActiveBlobUrl();

    const controller = new AbortController();
    abortControllerRef.current = controller;

    const effectiveRes: Resolution =
      selectedRes === '1080p' && capabilities.mp4Supported1080p
        ? '1080p'
        : '720p';

    const format =
      (effectiveRes === '1080p' && capabilities.mp4Supported1080p) ||
      (effectiveRes === '720p' && capabilities.mp4Supported720p)
        ? 'mp4'
        : 'webm';

    setExportState({
      status: 'exporting',
      format,
      progress: 0,
      resolution: effectiveRes,
    });

    try {
      const result = await exportScenePlanVideo({
        plan,
        resolution: effectiveRes,
        smartText,
        subtitles,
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
      });
    } catch (error) {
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

  const canAnyExport =
    capabilities !== null &&
    (capabilities.mp4Supported720p ||
      capabilities.mp4Supported1080p ||
      capabilities.webmFallbackSupported);

  const isMp4Available =
    capabilities !== null &&
    (capabilities.mp4Supported720p || capabilities.mp4Supported1080p);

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
            className="relative z-10 w-full max-w-md rounded-2xl border border-white/[0.1] bg-[#141721] p-6 shadow-2xl"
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
                  {/* Format Notice */}
                  <div className="rounded-xl border border-white/[0.08] bg-[#10131C] p-3.5 text-xs text-[#A1A7B8]">
                    <p className="font-medium text-[#E2E5EE]">
                      {isMp4Available
                        ? STRINGS.export.formatMp4Label
                        : STRINGS.export.formatWebmFallbackLabel}
                    </p>
                    {!isMp4Available ? (
                      <p className="mt-1 leading-relaxed text-amber-300/90">
                        {STRINGS.export.formatWebmNote}
                      </p>
                    ) : null}
                  </div>

                  {/* Resolution picker when idle/done/error/canceled */}
                  {exportState.status !== 'exporting' ? (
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

                        {capabilities.mp4Supported1080p ? (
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
                  {exportState.status !== 'exporting' ? (
                    <button
                      type="button"
                      onClick={handleStartExport}
                      className="flex min-h-[48px] w-full items-center justify-center gap-2 rounded-xl bg-[#6D6AF6] px-4 text-sm font-semibold text-white transition-colors duration-150 hover:bg-[#7A77F8] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-[#6D6AF6]"
                    >
                      <Film className="h-4 w-4" aria-hidden="true" />
                      <span>
                        {exportState.status === 'done'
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
