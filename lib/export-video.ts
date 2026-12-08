import {
  BufferTarget,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  Quality,
  VideoSample,
  VideoSampleSource,
} from 'mediabunny';
import { canvas2DRenderer } from './renderer/canvas-renderer';
import { ensureCanvasFontsLoaded } from './renderer/text';
import type { Canvas2DContext } from './renderer/types';
import { getExportDimensions, getTotalDuration } from './scene-plan';
import { STRINGS } from './strings';
import type {
  AspectRatio,
  ExportCapabilities,
  ExportFormatKind,
  Resolution,
  ScenePlan,
} from './types';

function pickSupportedWebmMimeType(): string | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return null;
  }

  const testCanvas = document.createElement('canvas');
  if (typeof testCanvas.captureStream !== 'function') {
    return null;
  }

  const candidates = [
    'video/webm;codecs=vp9',
    'video/webm;codecs=vp8',
    'video/webm',
  ];

  for (const mime of candidates) {
    if (typeof MediaRecorder.isTypeSupported === 'function' && MediaRecorder.isTypeSupported(mime)) {
      return mime;
    }
  }

  return typeof MediaRecorder.isTypeSupported !== 'function' ? 'video/webm' : null;
}

export async function detectExportCapabilities(
  aspect: AspectRatio
): Promise<ExportCapabilities> {
  if (typeof window === 'undefined') {
    return {
      checked: false,
      mp4Supported720p: false,
      mp4Supported1080p: false,
      webmFallbackSupported: false,
      webmMimeType: null,
    };
  }

  const hasWebCodecs =
    typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';

  let mp4Supported720p = false;
  let mp4Supported1080p = false;

  if (hasWebCodecs) {
    const dim720 = getExportDimensions(aspect, '720p');
    const dim1080 = getExportDimensions(aspect, '1080p');
    const quality = new Quality({ quality: 'high' });

    const [ok720, ok1080] = await Promise.all([
      canEncodeVideo('avc', {
        width: dim720.width,
        height: dim720.height,
        frameRate: 30,
        quality,
      }).catch(() => false),
      canEncodeVideo('avc', {
        width: dim1080.width,
        height: dim1080.height,
        frameRate: 30,
        quality,
      }).catch(() => false),
    ]);

    mp4Supported720p = ok720;
    mp4Supported1080p = ok1080;
  }

  const webmMimeType = pickSupportedWebmMimeType();

  return {
    checked: true,
    mp4Supported720p,
    mp4Supported1080p,
    webmFallbackSupported: webmMimeType !== null,
    webmMimeType,
  };
}

async function acquireWakeLock(): Promise<WakeLockSentinel | null> {
  try {
    if (
      typeof navigator !== 'undefined' &&
      'wakeLock' in navigator &&
      typeof navigator.wakeLock?.request === 'function'
    ) {
      return await navigator.wakeLock.request('screen');
    }
  } catch {
    // Wake lock can fail if battery saver is active or tab isn't visible
  }
  return null;
}

export interface RunExportParams {
  plan: ScenePlan;
  resolution: Resolution;
  smartText: boolean;
  subtitles: boolean;
  capabilities: ExportCapabilities;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}

export type RunExportResult =
  | { status: 'canceled' }
  | {
      status: 'done';
      format: ExportFormatKind;
      blob: Blob;
      fileName: string;
    };

export async function exportScenePlanVideo(
  params: RunExportParams
): Promise<RunExportResult> {
  const {
    plan,
    resolution,
    smartText,
    subtitles,
    capabilities,
    signal,
    onProgress,
  } = params;

  await ensureCanvasFontsLoaded();
  if (signal.aborted) {
    return { status: 'canceled' };
  }

  const useMp4 =
    resolution === '1080p'
      ? capabilities.mp4Supported1080p
      : capabilities.mp4Supported720p;

  const wakeLock = await acquireWakeLock();
  try {
    if (useMp4) {
      return await exportMp4WithMediabunny({
        plan,
        resolution,
        smartText,
        subtitles,
        signal,
        onProgress,
      });
    }

    if (capabilities.webmFallbackSupported && capabilities.webmMimeType) {
      return await exportWebmWithMediaRecorder({
        plan,
        resolution: capabilities.mp4Supported720p ? resolution : '720p',
        mimeType: capabilities.webmMimeType,
        smartText,
        subtitles,
        signal,
        onProgress,
      });
    }

    throw new Error(STRINGS.export.unsupportedBody);
  } finally {
    try {
      await wakeLock?.release();
    } catch {
      // Ignore wakeLock release errors
    }
  }
}

async function exportMp4WithMediabunny(params: {
  plan: ScenePlan;
  resolution: Resolution;
  smartText: boolean;
  subtitles: boolean;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<RunExportResult> {
  const { plan, resolution, smartText, subtitles, signal, onProgress } = params;
  const { width, height } = getExportDimensions(plan.aspect, resolution);
  const fps = plan.fps || 30;
  const totalDuration = Math.max(0.5, getTotalDuration(plan));
  const totalFrames = Math.max(1, Math.round(totalDuration * fps));

  let canvas: HTMLCanvasElement | OffscreenCanvas;
  let ctx: Canvas2DContext | null = null;

  if (typeof OffscreenCanvas !== 'undefined') {
    canvas = new OffscreenCanvas(width, height);
    ctx = canvas.getContext('2d');
  } else {
    const el = document.createElement('canvas');
    el.width = width;
    el.height = height;
    canvas = el;
    ctx = el.getContext('2d');
  }

  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const target = new BufferTarget();
  const output = new Output({
    format: new Mp4OutputFormat(),
    target,
  });

  const videoSource = new VideoSampleSource({
    codec: 'avc',
    quality: new Quality({ quality: 'high' }),
    keyFrameInterval: 2,
  });

  output.addVideoTrack(videoSource, { frameRate: fps });
  await output.start();

  const frameDurationSec = 1 / fps;
  const frameDurationUs = Math.round(frameDurationSec * 1_000_000);

  try {
    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      if (signal.aborted) {
        await output.cancel().catch(() => {});
        return { status: 'canceled' };
      }

      const timeSeconds = frameIndex * frameDurationSec;
      canvas2DRenderer.render(ctx, plan, timeSeconds, {
        width,
        height,
        smartText,
        subtitles,
      });

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(timeSeconds * 1_000_000),
        duration: frameDurationUs,
      });
      const sample = new VideoSample(frame);

      try {
        // Awaits Mediabunny encoder queue & muxer backpressure
        await videoSource.add(sample);
      } finally {
        sample.close();
        frame.close();
      }

      const pct = Math.min(99, Math.round(((frameIndex + 1) / totalFrames) * 100));
      onProgress(pct);

      if (frameIndex % 4 === 0) {
        await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }

    if (signal.aborted) {
      await output.cancel().catch(() => {});
      return { status: 'canceled' };
    }

    videoSource.close();
    await output.finalize();

    const buffer = target.buffer;
    if (!buffer || buffer.byteLength === 0) {
      throw new Error(STRINGS.export.emptyFileError);
    }

    onProgress(100);
    const blob = new Blob([buffer], { type: 'video/mp4' });
    if (blob.size === 0) {
      throw new Error(STRINGS.export.emptyFileError);
    }

    return {
      status: 'done',
      format: 'mp4',
      blob,
      fileName: `jexra-${resolution}-${Date.now()}.mp4`,
    };
  } catch (err) {
    await output.cancel().catch(() => {});
    throw err;
  }
}

async function exportWebmWithMediaRecorder(params: {
  plan: ScenePlan;
  resolution: Resolution;
  mimeType: string;
  smartText: boolean;
  subtitles: boolean;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<RunExportResult> {
  const { plan, resolution, mimeType, smartText, subtitles, signal, onProgress } =
    params;
  const { width, height } = getExportDimensions(plan.aspect, resolution);
  const fps = plan.fps || 30;
  const totalDuration = Math.max(0.5, getTotalDuration(plan));

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('Canvas 2D context unavailable');
  }

  const stream = canvas.captureStream(fps);
  const chunks: BlobPart[] = [];
  const recorder = new MediaRecorder(stream, {
    mimeType,
    videoBitsPerSecond: resolution === '1080p' ? 6_000_000 : 3_200_000,
  });

  recorder.ondataavailable = (event) => {
    if (event.data && event.data.size > 0) {
      chunks.push(event.data);
    }
  };

  return new Promise<RunExportResult>((resolve, reject) => {
    let rafId = 0;
    let finished = false;

    const cleanup = () => {
      if (rafId) {
        cancelAnimationFrame(rafId);
      }
      stream.getTracks().forEach((track) => track.stop());
    };

    const handleAbort = () => {
      if (finished) return;
      finished = true;
      cleanup();
      if (recorder.state !== 'inactive') {
        try {
          recorder.stop();
        } catch {
          // ignore
        }
      }
      resolve({ status: 'canceled' });
    };

    signal.addEventListener('abort', handleAbort, { once: true });

    recorder.onerror = () => {
      if (finished) return;
      finished = true;
      cleanup();
      reject(new Error('MediaRecorder error'));
    };

    recorder.onstop = () => {
      if (finished) return;
      finished = true;
      cleanup();
      if (signal.aborted) {
        resolve({ status: 'canceled' });
        return;
      }
      const blob = new Blob(chunks, { type: mimeType });
      if (blob.size === 0) {
        reject(new Error(STRINGS.export.emptyFileError));
        return;
      }
      onProgress(100);
      resolve({
        status: 'done',
        format: 'webm',
        blob,
        fileName: `jexra-${resolution}-${Date.now()}.webm`,
      });
    };

    // Draw initial frame before starting recorder
    canvas2DRenderer.render(ctx, plan, 0, {
      width,
      height,
      smartText,
      subtitles,
    });

    recorder.start(250);
    const startMs = performance.now();

    const tick = (nowMs: number) => {
      if (signal.aborted || finished) return;
      const elapsedSec = (nowMs - startMs) / 1000;

      if (elapsedSec >= totalDuration) {
        canvas2DRenderer.render(ctx, plan, totalDuration, {
          width,
          height,
          smartText,
          subtitles,
        });
        onProgress(99);
        if (recorder.state !== 'inactive') {
          recorder.stop();
        }
        return;
      }

      canvas2DRenderer.render(ctx, plan, elapsedSec, {
        width,
        height,
        smartText,
        subtitles,
      });

      onProgress(
        Math.min(98, Math.round((elapsedSec / totalDuration) * 100))
      );
      rafId = requestAnimationFrame(tick);
    };

    rafId = requestAnimationFrame(tick);
  });
}

export function formatBytesCompact(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(2)} MB`;
}
