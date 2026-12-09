'use client';

import type { RefObject } from 'react';
import {
  Download,
  Film,
  Pause,
  Play,
  SlidersHorizontal,
} from 'lucide-react';
import { STRINGS } from '@/lib/strings';
import type { AspectRatio, VideoStyle } from '@/lib/types';

export interface CompletedExportInfo {
  revisionKey: string;
  blobUrl: string;
  fileName: string;
  byteLength: number;
}

interface VideoPanelProps {
  canvasRef: RefObject<HTMLCanvasElement | null>;
  aspect: AspectRatio;
  style: VideoStyle;
  previewWidth: number;
  previewHeight: number;
  isPlaying: boolean;
  effectiveTime: number;
  totalDuration: number;
  isSamplePlan: boolean;
  generatedWithModel?: string;
  latestExport: CompletedExportInfo | null;
  currentRevisionKey: string;
  onTogglePlay: () => void;
  onSeek: (timeSec: number) => void;
  onOpenExport: () => void;
  onOpenEditScenes: () => void;
}

function formatClock(sec: number): string {
  const safe = Math.max(0, sec);
  const mins = Math.floor(safe / 60);
  const rem = Math.floor(safe % 60);
  return `${mins}:${rem.toString().padStart(2, '0')}`;
}

export default function VideoPanel({
  canvasRef,
  aspect,
  style,
  previewWidth,
  previewHeight,
  isPlaying,
  effectiveTime,
  totalDuration,
  isSamplePlan,
  generatedWithModel,
  latestExport,
  currentRevisionKey,
  onTogglePlay,
  onSeek,
  onOpenExport,
  onOpenEditScenes,
}: VideoPanelProps) {
  const canDownloadLatest =
    latestExport !== null &&
    latestExport.revisionKey === currentRevisionKey &&
    latestExport.byteLength > 0;

  const canvasAspectClass =
    aspect === '9:16'
      ? 'aspect-[9/16] max-h-[52dvh] lg:max-h-[58dvh] w-auto max-w-full'
      : aspect === '1:1'
        ? 'aspect-square max-h-[48dvh] lg:max-h-[54dvh] w-auto max-w-full'
        : 'aspect-video w-full max-w-[680px]';

  return (
    <div className="relative flex h-full min-h-0 flex-col justify-between overflow-y-auto px-4 py-4">
      <div
        aria-hidden="true"
        className="jexra-ambient-glow pointer-events-none absolute inset-x-0 top-0 h-56"
      />

      {/* Top Metadata & Primary Export/Download CTA */}
      <div className="relative z-10 flex items-center justify-between gap-2">
        <div className="flex min-w-0 items-center gap-1.5 text-xs text-[#A7ADB8] tabular-nums">
          <span>{aspect}</span>
          <span aria-hidden="true">·</span>
          <span>{style}</span>
          {isSamplePlan ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="font-medium text-[#FFB454]">
                {STRINGS.studio.sampleBadge}
              </span>
            </>
          ) : generatedWithModel ? (
            <>
              <span aria-hidden="true">·</span>
              <span className="truncate font-mono text-[#FFB454]">
                {generatedWithModel}
              </span>
            </>
          ) : null}
        </div>

        {canDownloadLatest ? (
          <a
            href={latestExport.blobUrl}
            download={latestExport.fileName}
            className="jexra-btn-primary inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-all active:scale-[0.98]"
          >
            <Download className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.workspace.downloadBtn}</span>
          </a>
        ) : (
          <button
            type="button"
            onClick={onOpenExport}
            className="jexra-btn-primary inline-flex min-h-[44px] shrink-0 items-center gap-2 rounded-xl px-4 text-xs font-semibold transition-all active:scale-[0.98]"
          >
            <Film className="h-4 w-4" aria-hidden="true" />
            <span>{STRINGS.workspace.exportBtn}</span>
          </button>
        )}
      </div>

      {/* Centered Aspect-Fitted Canvas */}
      <div className="relative z-10 my-3 flex flex-1 items-center justify-center">
        <div className="flex w-full items-center justify-center rounded-2xl border border-white/[0.08] bg-[#11151B]/90 p-3 sm:p-5">
          <canvas
            ref={canvasRef}
            width={previewWidth}
            height={previewHeight}
            className={`${canvasAspectClass} rounded-xl border border-white/[0.08] bg-[#0A0C10] shadow-2xl`}
          />
        </div>
      </div>

      {/* Playback Controls & Edit Scenes Sheet Trigger */}
      <div className="jexra-surface relative z-10 flex flex-wrap items-center gap-2.5 rounded-2xl px-3.5 py-2.5">
        <button
          type="button"
          onClick={onTogglePlay}
          aria-label={
            isPlaying ? STRINGS.workspace.pauseAria : STRINGS.workspace.playAria
          }
          title={
            isPlaying ? STRINGS.workspace.pauseAria : STRINGS.workspace.playAria
          }
          className="jexra-btn-primary flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl transition-transform active:scale-[0.97]"
        >
          {isPlaying ? (
            <Pause className="h-4 w-4" aria-hidden="true" />
          ) : (
            <Play className="h-4 w-4 translate-x-0.5" aria-hidden="true" />
          )}
        </button>

        <div className="flex min-h-[44px] min-w-[120px] flex-1 items-center">
          <input
            type="range"
            min={0}
            max={totalDuration}
            step={0.033}
            value={effectiveTime}
            onChange={(e) => onSeek(Number(e.target.value))}
            aria-label={STRINGS.workspace.seekAria}
            className="h-2 w-full cursor-pointer accent-[#FFB454]"
          />
        </div>

        <span className="shrink-0 font-mono text-xs text-[#A7ADB8] tabular-nums">
          {formatClock(effectiveTime)} / {formatClock(totalDuration)}
        </span>

        <button
          type="button"
          onClick={onOpenEditScenes}
          className="inline-flex min-h-[44px] shrink-0 items-center gap-1.5 rounded-xl border border-white/[0.1] bg-[#181D26] px-3.5 text-xs font-medium text-[#F2EFE9] transition-colors hover:bg-[#1F2530]"
        >
          <SlidersHorizontal className="h-3.5 w-3.5 text-[#FFB454]" aria-hidden="true" />
          <span>{STRINGS.workspace.editScenesBtn}</span>
        </button>
      </div>
    </div>
  );
}
