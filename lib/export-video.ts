import {
  AudioBufferSource,
  BufferTarget,
  canEncodeAudio,
  canEncodeVideo,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  VideoSample,
  VideoSampleSource,
  WebMOutputFormat,
} from 'mediabunny';
import { MIX_SAMPLE_RATE, mixProjectAudioBuffer } from './audio-mixer';
import { canvas2DRenderer } from './renderer/canvas-renderer';
import { ensureCanvasFontsLoaded } from './renderer/text';
import type { Canvas2DContext } from './renderer/types';
import { getExportDimensions, getTotalDuration } from './scene-plan';
import { STRINGS } from './strings';
import type {
  AspectRatio,
  AudioClipRecord,
  ExportCapabilities,
  ExportFormatKind,
  Resolution,
  ScenePlan,
  SubtitleCue,
  VoiceMode,
} from './types';

export class AudioExportFailedError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AudioExportFailedError';
  }
}

export class TabHiddenExportError extends Error {
  constructor(message = STRINGS.export.tabHiddenError) {
    super(message);
    this.name = 'TabHiddenExportError';
  }
}

const OPFS_TEMP_PREFIX = 'jexra-export-';

export async function cleanupOpfsExportTemps(): Promise<void> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const entriesFn = (
      root as unknown as {
        entries?: () => AsyncIterable<[string, FileSystemHandle]>;
      }
    ).entries;
    if (typeof entriesFn !== 'function') return;
    const toRemove: string[] = [];
    for await (const [name] of entriesFn.call(root)) {
      if (name.startsWith(OPFS_TEMP_PREFIX)) {
        toRemove.push(name);
      }
    }
    await Promise.all(
      toRemove.map((name) => root.removeEntry(name).catch(() => {}))
    );
  } catch {
    // Ignore OPFS cleanup failure
  }
}

async function probeOpfsWritableSupport(): Promise<boolean> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return false;
  }
  const probeName = '__jexra_opfs_probe__.tmp';
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(probeName, { create: true });
    if (typeof handle.createWritable !== 'function') {
      await root.removeEntry(probeName).catch(() => {});
      return false;
    }
    const writer = await handle.createWritable();
    await writer.close();
    await root.removeEntry(probeName).catch(() => {});
    return true;
  } catch {
    return false;
  }
}

function pickSupportedWebmMimeType(preferAudio: boolean): string | null {
  if (typeof window === 'undefined' || typeof MediaRecorder === 'undefined') {
    return null;
  }

  const testCanvas = document.createElement('canvas');
  if (typeof testCanvas.captureStream !== 'function') {
    return null;
  }

  const candidates = preferAudio
    ? [
        'video/webm;codecs=vp9,opus',
        'video/webm;codecs=vp8,opus',
        'video/webm;codecs=vp9',
        'video/webm;codecs=vp8',
        'video/webm',
      ]
    : ['video/webm;codecs=vp9', 'video/webm;codecs=vp8', 'video/webm'];

  for (const mime of candidates) {
    if (
      typeof MediaRecorder.isTypeSupported === 'function' &&
      MediaRecorder.isTypeSupported(mime)
    ) {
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
      aacSupported: false,
      opusSupported: false,
      webmWebCodecsSupported: false,
      webmFallbackSupported: false,
      webmMimeType: null,
      opfsSupported: false,
      estimatedAvailableBytes: null,
      isLowEndDevice: false,
      recommendedMaxResolution: '720p',
    };
  }

  const hasWebCodecs =
    typeof VideoEncoder !== 'undefined' && typeof VideoFrame !== 'undefined';
  const hasAudioEncoder = typeof AudioEncoder !== 'undefined';

  let mp4Supported720p = false;
  let mp4Supported1080p = false;
  let aacSupported = false;
  let opusSupported = false;
  let webmWebCodecsSupported = false;

  const quality = new Quality({ quality: 'high' });

  if (hasWebCodecs) {
    const dim720 = getExportDimensions(aspect, '720p');
    const dim1080 = getExportDimensions(aspect, '1080p');

    const [ok720, ok1080, okVp9, okVp8] = await Promise.all([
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
      canEncodeVideo('vp9', {
        width: dim720.width,
        height: dim720.height,
        frameRate: 30,
        quality,
      }).catch(() => false),
      canEncodeVideo('vp8', {
        width: dim720.width,
        height: dim720.height,
        frameRate: 30,
        quality,
      }).catch(() => false),
    ]);

    mp4Supported720p = ok720;
    mp4Supported1080p = ok1080;

    if (hasAudioEncoder) {
      const [okAac, okOpus] = await Promise.all([
        canEncodeAudio('aac', {
          numberOfChannels: 1,
          sampleRate: MIX_SAMPLE_RATE,
          quality,
        }).catch(() => false),
        canEncodeAudio('opus', {
          numberOfChannels: 1,
          sampleRate: MIX_SAMPLE_RATE,
          quality,
        }).catch(() => false),
      ]);
      aacSupported = okAac;
      opusSupported = okOpus;
      webmWebCodecsSupported = opusSupported && (okVp9 || okVp8);
    }
  }

  const webmMimeType = pickSupportedWebmMimeType(true);
  const [opfsSupported, estimatedAvailableBytes] = await Promise.all([
    probeOpfsWritableSupport(),
    (async () => {
      try {
        if (navigator.storage && typeof navigator.storage.estimate === 'function') {
          const est = await navigator.storage.estimate();
          if (typeof est.quota === 'number' && typeof est.usage === 'number') {
            return Math.max(0, est.quota - est.usage);
          }
        }
      } catch {
        // ignore
      }
      return null;
    })(),
  ]);

  const navWithMem = navigator as Navigator & { deviceMemory?: number };
  const isLowEndDevice =
    (typeof navWithMem.deviceMemory === 'number' && navWithMem.deviceMemory <= 4) ||
    (typeof navigator.hardwareConcurrency === 'number' &&
      navigator.hardwareConcurrency <= 4);

  return {
    checked: true,
    mp4Supported720p,
    mp4Supported1080p,
    aacSupported,
    opusSupported,
    webmWebCodecsSupported,
    webmFallbackSupported: webmMimeType !== null,
    webmMimeType,
    opfsSupported,
    estimatedAvailableBytes,
    isLowEndDevice,
    recommendedMaxResolution: isLowEndDevice ? '720p' : '1080p',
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
  subtitleCues?: SubtitleCue[];
  voiceEnabled: boolean;
  voiceMode: VoiceMode;
  voiceClipsBySceneId?: Record<string, AudioClipRecord>;
  ownVoiceBytes?: ArrayBuffer | null;
  sfxEnabled: boolean;
  allowSilentFallback?: boolean;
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
      hasAudio: boolean;
      usedOpfs: boolean;
    };

export async function exportScenePlanVideo(
  params: RunExportParams
): Promise<RunExportResult> {
  const {
    plan,
    resolution,
    smartText,
    subtitles,
    subtitleCues,
    voiceEnabled,
    voiceMode,
    voiceClipsBySceneId,
    ownVoiceBytes,
    sfxEnabled,
    allowSilentFallback = false,
    capabilities,
    signal,
    onProgress,
  } = params;

  await cleanupOpfsExportTemps();
  await ensureCanvasFontsLoaded();
  if (signal.aborted) {
    return { status: 'canceled' };
  }

  const totalDuration = Math.max(0.5, getTotalDuration(plan));
  const audioRequested = voiceEnabled || sfxEnabled;
  let mixedAudioBuffer: AudioBuffer | null = null;

  if (audioRequested && !allowSilentFallback) {
    try {
      const mixResult = await mixProjectAudioBuffer({
        plan,
        totalDurationSec: totalDuration,
        voiceEnabled,
        voiceMode,
        voiceClipsBySceneId,
        ownVoiceBytes,
        sfxEnabled,
      });

      if (voiceEnabled && mixResult.missingVoiceScenes > 0) {
        throw new AudioExportFailedError(
          voiceMode === 'own'
            ? 'নিজের ভয়েস চালু থাকলেও কোনো রেকর্ডিং বা অডিও ফাইল পাওয়া যায়নি।'
            : 'ভয়েস চালু থাকলেও সব দৃশ্যের ভয়েস ক্লিপ এখনো তৈরি বা সিঙ্ক করা হয়নি।'
        );
      }

      if (!mixResult.buffer) {
        throw new AudioExportFailedError(
          'ভয়েস বা সাউন্ড এফেক্ট অডিও তৈরি করা যায়নি।'
        );
      }
      mixedAudioBuffer = mixResult.buffer;
    } catch (err) {
      if (err instanceof AudioExportFailedError) {
        throw err;
      }
      throw new AudioExportFailedError(
        err instanceof Error && err.message
          ? err.message
          : 'অডিও মিক্স করা সম্ভব হয়নি।'
      );
    }
  }

  if (signal.aborted) {
    mixedAudioBuffer = null;
    return { status: 'canceled' };
  }

  // Internal abort controller linking user abort + tab hidden abort
  const internalController = new AbortController();
  let tabHiddenAborted = false;

  const onExternalAbort = () => internalController.abort();
  signal.addEventListener('abort', onExternalAbort, { once: true });

  const onVisibilityChange = () => {
    if (typeof document !== 'undefined' && document.hidden) {
      tabHiddenAborted = true;
      internalController.abort();
    }
  };
  if (typeof document !== 'undefined') {
    if (document.hidden) {
      throw new TabHiddenExportError();
    }
    document.addEventListener('visibilitychange', onVisibilityChange);
  }

  const useMp4Video =
    resolution === '1080p'
      ? capabilities.mp4Supported1080p
      : capabilities.mp4Supported720p;

  const wakeLock = await acquireWakeLock();
  try {
    let result: RunExportResult;

    // 1. H.264 MP4 + optional AAC Audio via Mediabunny WebCodecs (OPFS streaming when available)
    if (useMp4Video && (!mixedAudioBuffer || capabilities.aacSupported)) {
      result = await exportWithMediabunny({
        format: 'mp4',
        plan,
        resolution,
        smartText,
        subtitles,
        subtitleCues,
        audioBuffer: mixedAudioBuffer,
        preferOpfs: capabilities.opfsSupported,
        signal: internalController.signal,
        onProgress,
      });
    } else if (mixedAudioBuffer && capabilities.webmWebCodecsSupported) {
      // 2. WebM + Opus Audio via Mediabunny WebCodecs
      const dim = getExportDimensions(plan.aspect, '720p');
      const okVp9 = await canEncodeVideo('vp9', {
        width: dim.width,
        height: dim.height,
        frameRate: 30,
        quality: new Quality({ quality: 'high' }),
      }).catch(() => false);

      result = await exportWithMediabunny({
        format: 'webm',
        webmVideoCodec: okVp9 ? 'vp9' : 'vp8',
        plan,
        resolution: '720p',
        smartText,
        subtitles,
        subtitleCues,
        audioBuffer: mixedAudioBuffer,
        preferOpfs: capabilities.opfsSupported,
        signal: internalController.signal,
        onProgress,
      });
    } else if (capabilities.webmFallbackSupported && capabilities.webmMimeType) {
      // 3. MediaRecorder WebM fallback
      result = await exportWebmWithMediaRecorder({
        plan,
        resolution: capabilities.mp4Supported720p ? resolution : '720p',
        mimeType: capabilities.webmMimeType,
        smartText,
        subtitles,
        subtitleCues,
        audioBuffer: mixedAudioBuffer,
        signal: internalController.signal,
        onProgress,
      });
    } else if (mixedAudioBuffer && !allowSilentFallback) {
      throw new AudioExportFailedError(
        'এই ব্রাউজারে অডিও সহ ভিডিও এনকোডিং (AAC বা Opus) সমর্থিত নয়।'
      );
    } else {
      throw new Error(STRINGS.export.unsupportedBody);
    }

    if (tabHiddenAborted) {
      await cleanupOpfsExportTemps();
      throw new TabHiddenExportError();
    }

    return result;
  } catch (err) {
    if (tabHiddenAborted) {
      await cleanupOpfsExportTemps();
      throw new TabHiddenExportError();
    }
    throw err;
  } finally {
    mixedAudioBuffer = null;
    signal.removeEventListener('abort', onExternalAbort);
    if (typeof document !== 'undefined') {
      document.removeEventListener('visibilitychange', onVisibilityChange);
    }
    try {
      await wakeLock?.release();
    } catch {
      // Ignore wakeLock release errors
    }
  }
}

async function createOpfsStreamTarget(fileName: string): Promise<{
  target: StreamTarget;
  readFinalBlob: (mime: string) => Promise<Blob>;
  cleanupTemp: () => Promise<void>;
}> {
  const root = await navigator.storage.getDirectory();
  const handle = await root.getFileHandle(fileName, { create: true });
  const opfsWriter = await handle.createWritable();

  const writable = new WritableStream<StreamTargetChunk>({
    write(chunk) {
      return opfsWriter.write({
        type: 'write',
        position: chunk.position,
        data: chunk.data,
      });
    },
    close() {
      return opfsWriter.close();
    },
    abort(reason) {
      return opfsWriter.abort(reason).catch(() => {});
    },
  });

  const target = new StreamTarget(writable, {
    chunked: true,
    chunkSize: 2 * 1024 * 1024,
  });

  return {
    target,
    readFinalBlob: async (mime: string) => {
      const file = await handle.getFile();
      return file.slice(0, file.size, mime);
    },
    cleanupTemp: async () => {
      try {
        await opfsWriter.abort().catch(() => {});
      } catch {
        // already closed
      }
      await root.removeEntry(fileName).catch(() => {});
    },
  };
}

async function exportWithMediabunny(params: {
  format: ExportFormatKind;
  webmVideoCodec?: 'vp9' | 'vp8';
  plan: ScenePlan;
  resolution: Resolution;
  smartText: boolean;
  subtitles: boolean;
  subtitleCues?: SubtitleCue[];
  audioBuffer: AudioBuffer | null;
  preferOpfs: boolean;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<RunExportResult> {
  const {
    format,
    webmVideoCodec = 'vp9',
    plan,
    resolution,
    smartText,
    subtitles,
    subtitleCues,
    preferOpfs,
    signal,
    onProgress,
  } = params;
  let audioBuffer = params.audioBuffer;
  const hasAudio = audioBuffer !== null;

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

  let opfsSession: Awaited<ReturnType<typeof createOpfsStreamTarget>> | null = null;
  let bufferTarget: BufferTarget | null = null;
  let usedOpfs = false;

  if (preferOpfs) {
    try {
      opfsSession = await createOpfsStreamTarget(
        `${OPFS_TEMP_PREFIX}${Date.now()}.${format}`
      );
      usedOpfs = true;
    } catch {
      opfsSession = null;
      usedOpfs = false;
    }
  }

  if (!opfsSession) {
    bufferTarget = new BufferTarget();
  }

  const output = new Output({
    format: format === 'mp4' ? new Mp4OutputFormat() : new WebMOutputFormat(),
    target: opfsSession ? opfsSession.target : bufferTarget!,
  });

  const videoSource = new VideoSampleSource({
    codec: format === 'mp4' ? 'avc' : webmVideoCodec,
    quality: new Quality({ quality: 'high' }),
    keyFrameInterval: 2,
  });

  output.addVideoTrack(videoSource, { frameRate: fps });

  let audioSource: AudioBufferSource | null = null;
  if (audioBuffer) {
    audioSource = new AudioBufferSource({
      codec: format === 'mp4' ? 'aac' : 'opus',
      quality: new Quality({ quality: 'high' }),
    });
    output.addAudioTrack(audioSource);
  }

  await output.start();

  const frameDurationSec = 1 / fps;
  const frameDurationUs = Math.round(frameDurationSec * 1_000_000);

  try {
    if (audioSource && audioBuffer) {
      await audioSource.add(audioBuffer);
      audioSource.close();
      audioBuffer = null;
    }

    for (let frameIndex = 0; frameIndex < totalFrames; frameIndex++) {
      if (signal.aborted) {
        await output.cancel().catch(() => {});
        await opfsSession?.cleanupTemp();
        return { status: 'canceled' };
      }

      const timeSeconds = frameIndex * frameDurationSec;
      canvas2DRenderer.render(ctx, plan, timeSeconds, {
        width,
        height,
        smartText,
        subtitles,
        subtitleCues,
      });

      const frame = new VideoFrame(canvas, {
        timestamp: Math.round(timeSeconds * 1_000_000),
        duration: frameDurationUs,
      });
      const sample = new VideoSample(frame);

      try {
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
      await opfsSession?.cleanupTemp();
      return { status: 'canceled' };
    }

    videoSource.close();
    await output.finalize();

    const mime = format === 'mp4' ? 'video/mp4' : 'video/webm';
    let blob: Blob;

    if (opfsSession) {
      blob = await opfsSession.readFinalBlob(mime);
    } else {
      const buffer = bufferTarget?.buffer;
      if (!buffer || buffer.byteLength === 0) {
        throw new Error(STRINGS.export.emptyFileError);
      }
      blob = new Blob([buffer], { type: mime });
    }

    if (blob.size === 0) {
      await opfsSession?.cleanupTemp();
      throw new Error(STRINGS.export.emptyFileError);
    }

    onProgress(100);
    return {
      status: 'done',
      format,
      blob,
      fileName: `jexra-${resolution}-${Date.now()}.${format}`,
      hasAudio,
      usedOpfs,
    };
  } catch (err) {
    audioBuffer = null;
    await output.cancel().catch(() => {});
    await opfsSession?.cleanupTemp();
    throw err;
  }
}

async function exportWebmWithMediaRecorder(params: {
  plan: ScenePlan;
  resolution: Resolution;
  mimeType: string;
  smartText: boolean;
  subtitles: boolean;
  subtitleCues?: SubtitleCue[];
  audioBuffer: AudioBuffer | null;
  signal: AbortSignal;
  onProgress: (percent: number) => void;
}): Promise<RunExportResult> {
  const {
    plan,
    resolution,
    mimeType,
    smartText,
    subtitles,
    subtitleCues,
    audioBuffer,
    signal,
    onProgress,
  } = params;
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
  let audioCtx: AudioContext | null = null;
  let audioSource: AudioBufferSourceNode | null = null;
  let hasAudio = false;

  if (audioBuffer) {
    const AudioCtx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (AudioCtx) {
      audioCtx = new AudioCtx({ sampleRate: audioBuffer.sampleRate });
      const dest = audioCtx.createMediaStreamDestination();
      audioSource = audioCtx.createBufferSource();
      audioSource.buffer = audioBuffer;
      audioSource.connect(dest);
      dest.stream.getAudioTracks().forEach((track) => stream.addTrack(track));
      hasAudio = dest.stream.getAudioTracks().length > 0;
    }
  }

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
      try {
        audioSource?.stop();
        audioSource?.disconnect();
      } catch {
        // ignore
      }
      if (audioCtx && audioCtx.state !== 'closed') {
        audioCtx.close().catch(() => {});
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
        hasAudio,
        usedOpfs: false,
      });
    };

    canvas2DRenderer.render(ctx, plan, 0, {
      width,
      height,
      smartText,
      subtitles,
      subtitleCues,
    });

    recorder.start(250);
    if (audioSource && audioCtx) {
      audioCtx.resume().catch(() => {});
      audioSource.start(audioCtx.currentTime);
    }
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
          subtitleCues,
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
        subtitleCues,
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
