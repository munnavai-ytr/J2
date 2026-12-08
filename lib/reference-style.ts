import {
  FileState,
  GoogleGenAI,
  Type,
  createPartFromUri,
  createUserContent,
  type Part,
  type Schema,
} from '@google/genai';
import {
  ALL_FORMATS,
  BlobSource,
  BufferTarget,
  Conversion,
  ConversionCanceledError,
  Input,
  Mp4OutputFormat,
  Output,
  Quality,
  StreamTarget,
  type StreamTargetChunk,
  type AudioCodec,
  type VideoCodec,
  WebMOutputFormat,
  getFirstEncodableAudioCodec,
  getFirstEncodableVideoCodec,
} from 'mediabunny';
import { buildModelFallbackOrder } from './gemini-scene-generator';
import { STRINGS } from './strings';
import type {
  ModelAvailabilityMap,
  MotionEnergy,
  ReferenceAnalysisProgress,
  ReferenceAnalysisStage,
  ReferenceStyleProfile,
  SceneTransition,
  SubtitleLookPreset,
  VideoStyle,
} from './types';

export const MAX_REFERENCE_VIDEO_BYTES = 200 * 1024 * 1024; // 200 MB
export const MAX_REFERENCE_VIDEO_SECONDS = 180; // 3 minutes
export const REFERENCE_VIDEO_TOLERANCE_SECONDS = 2; // +2s tolerance => 182s
export const MAX_FULL_REFERENCE_DURATION_SECONDS =
  MAX_REFERENCE_VIDEO_SECONDS + REFERENCE_VIDEO_TOLERANCE_SECONDS;
export const MAX_FALLBACK_FRAMES = 20;

const COMPRESS_MAX_EDGE_PX = 480;
const COMPRESS_TARGET_FPS = 10;
const COMPRESS_VIDEO_BITRATE = 240_000;
const COMPRESS_AUDIO_BITRATE = 32_000;

const FILES_POLL_INTERVAL_MS = 2_000;
const FILES_PROCESSING_TIMEOUT_MS = 120_000;
const ANALYSIS_REQUEST_TIMEOUT_MS = 60_000;
const METADATA_PROBE_TIMEOUT_MS = 15_000;
const OPFS_REF_PREFIX = 'jexra-ref-analysis-';
const HEX_6_REGEX = /^#[0-9a-fA-F]{6}$/;

const REFERENCE_STYLE_RESPONSE_SCHEMA: Schema = {
  type: Type.OBJECT,
  properties: {
    name: { type: Type.STRING },
    mappedStyle: {
      type: Type.STRING,
      enum: ['Minimal', 'Bold', 'Cinematic', 'Explainer'],
    },
    colors: {
      type: Type.OBJECT,
      properties: {
        bgPrimary: { type: Type.STRING },
        bgSecondary: { type: Type.STRING },
        accent: { type: Type.STRING },
        textPrimary: { type: Type.STRING },
        highlightColor: { type: Type.STRING },
      },
      required: [
        'bgPrimary',
        'bgSecondary',
        'accent',
        'textPrimary',
        'highlightColor',
      ],
    },
    motionEnergy: {
      type: Type.STRING,
      enum: ['calm', 'balanced', 'energetic'],
    },
    pacingSec: {
      type: Type.OBJECT,
      properties: {
        min: { type: Type.NUMBER },
        max: { type: Type.NUMBER },
      },
      required: ['min', 'max'],
    },
    preferredTransitions: {
      type: Type.ARRAY,
      items: {
        type: Type.STRING,
        enum: ['fade', 'slide', 'zoom', 'wipe'],
      },
    },
    preferredSubtitleLook: {
      type: Type.STRING,
      enum: ['dark_pill', 'minimal_bar', 'accent_outline'],
    },
    matchedTraits: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
    unsupportedTraits: {
      type: Type.ARRAY,
      items: { type: Type.STRING },
    },
  },
  required: [
    'name',
    'mappedStyle',
    'colors',
    'motionEnergy',
    'pacingSec',
    'preferredTransitions',
    'preferredSubtitleLook',
    'matchedTraits',
    'unsupportedTraits',
  ],
};

export class ReferenceStageError extends Error {
  stage: ReferenceAnalysisStage;
  status?: number;
  isAuthError: boolean;

  constructor(
    stage: ReferenceAnalysisStage,
    message: string,
    options?: { status?: number; isAuthError?: boolean }
  ) {
    super(message);
    this.name = 'ReferenceStageError';
    this.stage = stage;
    this.status = options?.status;
    this.isAuthError = Boolean(options?.isAuthError);
  }
}

export interface ValidatedReferenceVideo {
  file: File;
  mimeType: string;
  fileSizeBytes: number;
  durationSec: number;
  width: number;
  height: number;
  needsSectionPick: boolean;
  defaultTrimStartSec: number;
  defaultTrimEndSec: number;
}

export type ReferenceVideoInspection =
  | {
      accepted: true;
      video: ValidatedReferenceVideo;
    }
  | {
      accepted: false;
      fileName: string;
      fileSizeBytes: number;
      durationSec: number | null;
      stage: ReferenceAnalysisStage;
      reason: string;
    };

export type ReferenceAnalysisMode =
  | 'compress_and_upload'
  | 'upload_original_after_warning'
  | 'frames_only';

export function formatVideoSizeMb(bytes: number): string {
  const mb = bytes / (1024 * 1024);
  return mb >= 100 ? `${mb.toFixed(0)} MB` : `${mb.toFixed(1)} MB`;
}

export function formatVideoDurationClock(seconds: number): string {
  const safe = Math.max(0, Math.round(seconds));
  const mins = Math.floor(safe / 60);
  const secs = safe % 60;
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function isAbortError(err: unknown): boolean {
  return (
    (err instanceof DOMException && err.name === 'AbortError') ||
    (err instanceof Error && err.name === 'AbortError') ||
    err instanceof ConversionCanceledError
  );
}

function throwIfAborted(signal?: AbortSignal): void {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
}

function sleepWithAbort(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  return new Promise<void>((resolve, reject) => {
    const timer = globalThis.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      globalThis.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

function extractErrorDetails(err: unknown): {
  message: string;
  status?: number;
  isAuthError: boolean;
} {
  const status =
    typeof (err as { status?: unknown })?.status === 'number'
      ? ((err as { status: number }).status)
      : undefined;

  let rawMessage =
    err instanceof Error && err.message
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Unknown error';

  // SDK ApiError sometimes embeds JSON in message
  const trimmed = rawMessage.trim();
  if (trimmed.startsWith('{') && trimmed.endsWith('}')) {
    try {
      const parsed = JSON.parse(trimmed) as {
        error?: { message?: string; code?: number; status?: string };
      };
      if (parsed?.error?.message) {
        rawMessage = parsed.error.message;
      }
    } catch {
      // Keep original message
    }
  }

  const lower = rawMessage.toLowerCase();
  const isAuthError =
    status === 401 ||
    status === 403 ||
    lower.includes('api key not valid') ||
    lower.includes('api_key_invalid') ||
    lower.includes('permission denied') ||
    lower.includes('unauthenticated');

  return {
    message: rawMessage,
    status,
    isAuthError,
  };
}

function inferVideoMimeType(file: File): string {
  if (file.type && file.type.startsWith('video/')) {
    return file.type;
  }
  const lower = file.name.toLowerCase();
  if (lower.endsWith('.webm')) return 'video/webm';
  if (lower.endsWith('.mov')) return 'video/quicktime';
  if (lower.endsWith('.mkv')) return 'video/x-matroska';
  return 'video/mp4';
}

async function probeViaMediabunny(
  file: Blob
): Promise<{
  durationSec: number;
  width: number;
  height: number;
  hasVideoTrack: boolean;
} | null> {
  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(file),
  });
  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      return {
        durationSec: 0,
        width: 0,
        height: 0,
        hasVideoTrack: false,
      };
    }

    let durationSec = await videoTrack
      .getDurationFromMetadata()
      .catch(() => null);
    if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
      durationSec = await input.computeDuration().catch(() => 0);
    }
    if (!Number.isFinite(durationSec) || durationSec <= 0) {
      return null;
    }

    return {
      durationSec,
      width: Math.max(2, videoTrack.displayWidth || videoTrack.codedWidth || 640),
      height: Math.max(2, videoTrack.displayHeight || videoTrack.codedHeight || 360),
      hasVideoTrack: true,
    };
  } catch {
    return null;
  } finally {
    input.dispose();
  }
}

async function probeViaHtmlVideo(
  file: Blob
): Promise<{ durationSec: number; width: number; height: number } | null> {
  if (typeof document === 'undefined' || typeof URL === 'undefined') {
    return null;
  }
  const objectUrl = URL.createObjectURL(file);
  try {
    return await new Promise<{
      durationSec: number;
      width: number;
      height: number;
    } | null>((resolve) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;

      let settled = false;
      const cleanup = () => {
        globalThis.clearTimeout(timer);
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
      };

      const finish = (
        result: { durationSec: number; width: number; height: number } | null
      ) => {
        if (settled) return;
        settled = true;
        cleanup();
        resolve(result);
      };

      const timer = globalThis.setTimeout(
        () => finish(null),
        METADATA_PROBE_TIMEOUT_MS
      );

      video.onloadedmetadata = () => {
        const dur = video.duration;
        const w = video.videoWidth;
        const h = video.videoHeight;
        if (!Number.isFinite(dur) || dur <= 0 || w <= 0 || h <= 0) {
          finish(null);
          return;
        }
        finish({ durationSec: dur, width: w, height: h });
      };

      video.onerror = () => finish(null);
      video.src = objectUrl;
    });
  } finally {
    URL.revokeObjectURL(objectUrl);
  }
}

export async function inspectReferenceVideoFile(
  file: File
): Promise<ReferenceVideoInspection> {
  if (!file || file.size === 0) {
    return {
      accepted: false,
      fileName: file?.name ?? 'video',
      fileSizeBytes: file?.size ?? 0,
      durationSec: null,
      stage: 'reading',
      reason: STRINGS.referenceStyle.fileEmptyError,
    };
  }

  // Probe metadata streaming from Blob slices without loading file into memory
  const mbProbe = await probeViaMediabunny(file);
  if (mbProbe && !mbProbe.hasVideoTrack) {
    return {
      accepted: false,
      fileName: file.name,
      fileSizeBytes: file.size,
      durationSec: null,
      stage: 'reading',
      reason: STRINGS.referenceStyle.noVideoTrackError,
    };
  }

  let durationSec = mbProbe?.durationSec ?? null;
  let width = mbProbe?.width ?? 0;
  let height = mbProbe?.height ?? 0;

  if (!durationSec || durationSec <= 0) {
    const htmlProbe = await probeViaHtmlVideo(file);
    if (htmlProbe) {
      durationSec = htmlProbe.durationSec;
      width = htmlProbe.width;
      height = htmlProbe.height;
    }
  }

  if (file.size > MAX_REFERENCE_VIDEO_BYTES) {
    const sizeText = formatVideoSizeMb(file.size);
    const durText =
      durationSec !== null ? ` · ${formatVideoDurationClock(durationSec)}` : '';
    return {
      accepted: false,
      fileName: file.name,
      fileSizeBytes: file.size,
      durationSec: durationSec !== null ? Math.round(durationSec * 10) / 10 : null,
      stage: 'reading',
      reason: `${STRINGS.referenceStyle.fileTooLargeError} (${sizeText}${durText})`,
    };
  }

  if (!durationSec || !Number.isFinite(durationSec) || durationSec <= 0) {
    return {
      accepted: false,
      fileName: file.name,
      fileSizeBytes: file.size,
      durationSec: null,
      stage: 'reading',
      reason: STRINGS.referenceStyle.invalidVideoError,
    };
  }

  const roundedDuration = Math.round(durationSec * 10) / 10;
  const needsSectionPick =
    durationSec > MAX_FULL_REFERENCE_DURATION_SECONDS;

  return {
    accepted: true,
    video: {
      file,
      mimeType: inferVideoMimeType(file),
      fileSizeBytes: file.size,
      durationSec: roundedDuration,
      width: Math.max(2, width || 640),
      height: Math.max(2, height || 360),
      needsSectionPick,
      defaultTrimStartSec: 0,
      defaultTrimEndSec: needsSectionPick
        ? MAX_REFERENCE_VIDEO_SECONDS
        : roundedDuration,
    },
  };
}

export async function validateReferenceVideoFile(
  file: File
): Promise<ValidatedReferenceVideo> {
  const result = await inspectReferenceVideoFile(file);
  if (!result.accepted) {
    throw new ReferenceStageError(result.stage, result.reason);
  }
  return result.video;
}

export function computeCompressedDimensions(
  srcWidth: number,
  srcHeight: number
): { width: number; height: number } {
  const safeW = Math.max(2, Math.round(srcWidth || 640));
  const safeH = Math.max(2, Math.round(srcHeight || 360));
  const longest = Math.max(safeW, safeH);
  const scale = longest > COMPRESS_MAX_EDGE_PX ? COMPRESS_MAX_EDGE_PX / longest : 1;

  const toEven = (value: number) =>
    Math.min(COMPRESS_MAX_EDGE_PX, Math.max(16, Math.round(value / 2) * 2));

  return {
    width: toEven(safeW * scale),
    height: toEven(safeH * scale),
  };
}

async function createOpfsAnalysisStreamTarget(fileName: string): Promise<{
  target: StreamTarget;
  getFile: () => Promise<File>;
  closeWritable: () => Promise<void>;
  cleanupFile: () => Promise<void>;
} | null> {
  if (
    typeof navigator === 'undefined' ||
    !navigator.storage ||
    typeof navigator.storage.getDirectory !== 'function'
  ) {
    return null;
  }
  try {
    const root = await navigator.storage.getDirectory();
    const handle = await root.getFileHandle(fileName, { create: true });
    if (typeof handle.createWritable !== 'function') {
      await root.removeEntry(fileName).catch(() => {});
      return null;
    }
    const writer = await handle.createWritable();
    let closed = false;

    const writable = new WritableStream<StreamTargetChunk>({
      async write(chunk) {
        await writer.write({
          type: 'write',
          position: chunk.position,
          data: chunk.data,
        });
      },
      async close() {
        if (!closed) {
          closed = true;
          await writer.close();
        }
      },
      async abort() {
        if (!closed) {
          closed = true;
          await writer.abort().catch(() => {});
        }
      },
    });

    return {
      target: new StreamTarget(writable, { chunked: true, chunkSize: 1024 * 1024 }),
      getFile: () => handle.getFile(),
      closeWritable: async () => {
        if (!closed) {
          closed = true;
          await writer.close().catch(() => {});
        }
      },
      cleanupFile: async () => {
        await root.removeEntry(fileName).catch(() => {});
      },
    };
  } catch {
    return null;
  }
}

export async function compressReferenceVideoWithMediabunny(params: {
  file: File;
  trimStartSec?: number;
  trimEndSec?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<{
  file: File;
  mimeType: string;
  usedOpfs: boolean;
  cleanup: () => Promise<void>;
}> {
  throwIfAborted(params.signal);

  const input = new Input({
    formats: ALL_FORMATS,
    source: new BlobSource(params.file),
  });

  let opfsTarget: Awaited<ReturnType<typeof createOpfsAnalysisStreamTarget>> = null;
  let conversion: Conversion | null = null;
  let onAbortHandler: (() => void) | null = null;

  try {
    const videoTrack = await input.getPrimaryVideoTrack();
    if (!videoTrack) {
      throw new ReferenceStageError(
        'compressing',
        STRINGS.referenceStyle.noVideoTrackError
      );
    }

    const canDecodeVideo = await videoTrack.canDecode().catch(() => false);
    if (!canDecodeVideo) {
      throw new ReferenceStageError(
        'compressing',
        'এই ব্রাউজার নির্বাচিত ভিডিও কোডেক ডিকোড করতে পারছে না।'
      );
    }

    const { width, height } = computeCompressedDimensions(
      videoTrack.displayWidth || videoTrack.codedWidth,
      videoTrack.displayHeight || videoTrack.codedHeight
    );

    const videoQuality = new Quality({
      bitrate: COMPRESS_VIDEO_BITRATE,
      bitrateMode: 'variable',
    });
    const audioQuality = new Quality({
      bitrate: COMPRESS_AUDIO_BITRATE,
      bitrateMode: 'variable',
    });

    const mp4VideoCodec = await getFirstEncodableVideoCodec(['avc', 'vp9', 'av1'], {
      width,
      height,
      frameRate: COMPRESS_TARGET_FPS,
      quality: videoQuality,
    }).catch(() => null);

    let outputFormat: Mp4OutputFormat | WebMOutputFormat;
    let videoCodec: VideoCodec;
    let audioCodec: AudioCodec | null = null;
    let ext: 'mp4' | 'webm';
    let outputMime: string;

    if (mp4VideoCodec) {
      outputFormat = new Mp4OutputFormat({ fastStart: 'in-memory' });
      videoCodec = mp4VideoCodec;
      audioCodec = await getFirstEncodableAudioCodec(['aac', 'opus'], {
        numberOfChannels: 1,
        quality: audioQuality,
      }).catch(() => null);
      ext = 'mp4';
      outputMime = 'video/mp4';
    } else {
      const webmVideoCodec = await getFirstEncodableVideoCodec(['vp9', 'vp8'], {
        width,
        height,
        frameRate: COMPRESS_TARGET_FPS,
        quality: videoQuality,
      }).catch(() => null);
      if (!webmVideoCodec) {
        throw new ReferenceStageError(
          'compressing',
          'ডিভাইসের ব্রাউজারে 480px WebCodecs ভিডিও এনকোডার পাওয়া যায়নি।'
        );
      }
      outputFormat = new WebMOutputFormat();
      videoCodec = webmVideoCodec;
      audioCodec = await getFirstEncodableAudioCodec(['opus', 'vorbis'], {
        numberOfChannels: 1,
        quality: audioQuality,
      }).catch(() => null);
      ext = 'webm';
      outputMime = 'video/webm';
    }

    const tempName = `${OPFS_REF_PREFIX}${Date.now()}_${Math.random().toString(36).slice(2, 7)}.${ext}`;
    opfsTarget = await createOpfsAnalysisStreamTarget(tempName);
    const bufferTarget = opfsTarget ? null : new BufferTarget();
    const target = opfsTarget ? opfsTarget.target : bufferTarget!;

    const output = new Output({
      format: outputFormat,
      target,
    });

    const audioTrack = await input.getPrimaryAudioTrack().catch(() => null);
    const audioCanDecode = audioTrack
      ? await audioTrack.canDecode().catch(() => false)
      : false;

    const hasTrim =
      typeof params.trimStartSec === 'number' &&
      typeof params.trimEndSec === 'number' &&
      params.trimEndSec > params.trimStartSec;

    conversion = await Conversion.init({
      input,
      output,
      tracks: 'primary',
      showWarnings: false,
      copy: false,
      ...(hasTrim
        ? {
            trim: {
              start: Math.max(0, params.trimStartSec!),
              end: params.trimEndSec!,
            },
          }
        : {}),
      video: {
        width,
        height,
        fit: 'contain',
        frameRate: COMPRESS_TARGET_FPS,
        codec: videoCodec,
        quality: videoQuality,
        keyFrameInterval: 2,
        forceTranscode: true,
      },
      audio:
        audioTrack && audioCanDecode && audioCodec
          ? {
              codec: audioCodec,
              numberOfChannels: 1,
              quality: audioQuality,
              forceTranscode: true,
            }
          : { discard: true },
    });

    if (!conversion.isValid) {
      const reasons = conversion.discardedTracks
        .map((d) => `${d.track.type}: ${d.reason}`)
        .join(', ');
      throw new ReferenceStageError(
        'compressing',
        reasons || 'ভিডিও কম্প্রেশন কনফিগারেশন কার্যকর করা যায়নি।'
      );
    }

    conversion.onProgress = (progress) => {
      const pct = Math.max(0, Math.min(100, Math.round(progress * 100)));
      params.onProgress?.(pct);
    };

    if (params.signal) {
      onAbortHandler = () => {
        void conversion?.cancel().catch(() => {});
      };
      params.signal.addEventListener('abort', onAbortHandler, { once: true });
      if (params.signal.aborted) {
        await conversion.cancel().catch(() => {});
        throw new DOMException('Aborted', 'AbortError');
      }
    }

    await conversion.execute();
    throwIfAborted(params.signal);

    let compressedFile: File;
    const outFileName = `jexra_ref_480p.${ext}`;

    if (opfsTarget) {
      await opfsTarget.closeWritable();
      compressedFile = await opfsTarget.getFile();
    } else {
      const buf = bufferTarget?.buffer;
      if (!buf || buf.byteLength === 0) {
        throw new ReferenceStageError(
          'compressing',
          'কম্প্রেস করা ভিডিও ফাইল খালি তৈরি হয়েছে।'
        );
      }
      compressedFile = new File([buf], outFileName, { type: outputMime });
    }

    if (!compressedFile || compressedFile.size === 0) {
      throw new ReferenceStageError(
        'compressing',
        'কম্প্রেস করা ভিডিও ফাইল খালি তৈরি হয়েছে।'
      );
    }

    return {
      file: compressedFile,
      mimeType: outputMime,
      usedOpfs: Boolean(opfsTarget),
      cleanup: async () => {
        if (opfsTarget) {
          await opfsTarget.cleanupFile();
        }
      },
    };
  } catch (err) {
    if (opfsTarget) {
      await opfsTarget.closeWritable().catch(() => {});
      await opfsTarget.cleanupFile().catch(() => {});
    }
    if (isAbortError(err) || params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (err instanceof ReferenceStageError) {
      throw err;
    }
    const { message } = extractErrorDetails(err);
    throw new ReferenceStageError('compressing', message);
  } finally {
    if (params.signal && onAbortHandler) {
      params.signal.removeEventListener('abort', onAbortHandler);
    }
    input.dispose();
  }
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    parts.push(String.fromCharCode(...bytes.subarray(i, i + chunkSize)));
  }
  return btoa(parts.join(''));
}

export async function extractKeyframesFromVideoFile(params: {
  file: File;
  durationSec: number;
  trimStartSec?: number;
  trimEndSec?: number;
  maxFrames?: number;
  onProgress?: (percent: number) => void;
  signal?: AbortSignal;
}): Promise<Array<{ mimeType: string; dataBase64: string; timeSec: number }>> {
  throwIfAborted(params.signal);

  const maxFrames = Math.min(
    MAX_FALLBACK_FRAMES,
    Math.max(1, params.maxFrames ?? MAX_FALLBACK_FRAMES)
  );
  const rangeStart = Math.max(0, params.trimStartSec ?? 0);
  const rangeEnd = Math.min(
    Math.max(0.5, params.durationSec),
    params.trimEndSec ?? params.durationSec
  );
  const span = Math.max(0.5, rangeEnd - rangeStart);
  const frameCount = Math.min(
    maxFrames,
    Math.max(6, Math.min(maxFrames, Math.ceil(span / 2)))
  );

  const objectUrl = URL.createObjectURL(params.file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      if (params.signal?.aborted) {
        reject(new DOMException('Aborted', 'AbortError'));
        return;
      }
      const onAbort = () => {
        cleanupListeners();
        reject(new DOMException('Aborted', 'AbortError'));
      };
      const onLoaded = () => {
        cleanupListeners();
        resolve();
      };
      const onError = () => {
        cleanupListeners();
        reject(new Error(STRINGS.referenceStyle.invalidVideoError));
      };
      const cleanupListeners = () => {
        params.signal?.removeEventListener('abort', onAbort);
        video.onloadeddata = null;
        video.onerror = null;
      };
      params.signal?.addEventListener('abort', onAbort, { once: true });
      video.onloadeddata = onLoaded;
      video.onerror = onError;
      video.src = objectUrl;
    });

    const vw = Math.max(160, video.videoWidth || 640);
    const vh = Math.max(160, video.videoHeight || 360);
    const scale = Math.min(1, COMPRESS_MAX_EDGE_PX / Math.max(vw, vh));
    const targetW = Math.max(64, Math.round(vw * scale));
    const targetH = Math.max(64, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    const results: Array<{
      mimeType: string;
      dataBase64: string;
      timeSec: number;
    }> = [];

    for (let i = 0; i < frameCount; i++) {
      throwIfAborted(params.signal);
      const ratio = frameCount === 1 ? 0.5 : (i + 0.5) / frameCount;
      const seekTime = Math.min(
        Math.max(0.05, rangeEnd - 0.05),
        Math.max(0.05, rangeStart + span * ratio)
      );

      await new Promise<void>((resolve, reject) => {
        const onSeeked = () => {
          params.signal?.removeEventListener('abort', onAbort);
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        const onAbort = () => {
          video.removeEventListener('seeked', onSeeked);
          reject(new DOMException('Aborted', 'AbortError'));
        };
        params.signal?.addEventListener('abort', onAbort, { once: true });
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = seekTime;
      });

      ctx.drawImage(video, 0, 0, targetW, targetH);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, 'image/jpeg', 0.74)
      );
      if (blob) {
        const base64 = arrayBufferToBase64(await blob.arrayBuffer());
        if (base64) {
          results.push({
            mimeType: 'image/jpeg',
            dataBase64: base64,
            timeSec: Math.round(seekTime * 10) / 10,
          });
        }
      }
      params.onProgress?.(Math.round(((i + 1) / frameCount) * 100));
    }

    if (results.length === 0) {
      throw new Error(STRINGS.referenceStyle.invalidVideoError);
    }
    return results;
  } finally {
    video.removeAttribute('src');
    video.load();
    URL.revokeObjectURL(objectUrl);
  }
}

const STYLE_EXTRACTION_INSTRUCTION = [
  'You are JEXRA Visual Style Analyzer.',
  'Analyze ONLY the abstract visual and audio pacing style of the provided reference media for a 2D motion-graphics engine.',
  'STRICT RULES:',
  '- Extract ONLY: color palette (5 valid #RRGGBB hex colors suited for readable dark-theme motion graphics), mappedStyle (Minimal|Bold|Cinematic|Explainer), motionEnergy (calm|balanced|energetic), pacingSec ({min, max} scene duration in seconds), preferredTransitions (fade|slide|zoom|wipe), preferredSubtitleLook (dark_pill|minimal_bar|accent_outline).',
  '- NEVER copy or describe footage subjects, brand logos, characters, faces, watermarks, or exact text from the reference video.',
  '- In matchedTraits (Bengali strings, max 4 items), list visual/pacing traits JEXRA can apply (e.g. রঙের প্যালেট, ট্রানজিশন গতি, সাবটাইটেল কার্ড, কনট্রাস্ট লেভেল).',
  '- In unsupportedTraits (Bengali strings, max 4 items), honestly list elements JEXRA Canvas engine cannot copy (e.g. আসল ক্যামেরা ফুটেজ, কাস্টম ব্র্যান্ড ফন্ট, ৩ডি ক্যারেক্টার বা লোগো).',
  '- Return ONLY valid JSON matching responseSchema.',
].join('\n');

function sanitizeExtractedProfile(
  raw: unknown,
  meta: {
    fileName: string;
    durationSec: number;
    analysisMethod: 'files_api' | 'frames_fallback';
    notes?: string;
  }
): ReferenceStyleProfile {
  const obj =
    raw && typeof raw === 'object' && !Array.isArray(raw)
      ? (raw as Record<string, unknown>)
      : {};

  const mappedStyle: VideoStyle =
    obj.mappedStyle === 'Minimal' ||
    obj.mappedStyle === 'Bold' ||
    obj.mappedStyle === 'Cinematic' ||
    obj.mappedStyle === 'Explainer'
      ? obj.mappedStyle
      : 'Minimal';

  const rawColors =
    obj.colors && typeof obj.colors === 'object'
      ? (obj.colors as Record<string, unknown>)
      : {};

  const safeHex = (val: unknown, fallback: string) =>
    typeof val === 'string' && HEX_6_REGEX.test(val.trim())
      ? val.trim().toUpperCase()
      : fallback;

  const motionEnergy: MotionEnergy =
    obj.motionEnergy === 'calm' ||
    obj.motionEnergy === 'balanced' ||
    obj.motionEnergy === 'energetic'
      ? obj.motionEnergy
      : 'balanced';

  const preferredSubtitleLook: SubtitleLookPreset =
    obj.preferredSubtitleLook === 'dark_pill' ||
    obj.preferredSubtitleLook === 'minimal_bar' ||
    obj.preferredSubtitleLook === 'accent_outline'
      ? obj.preferredSubtitleLook
      : 'dark_pill';

  const rawPacing =
    obj.pacingSec && typeof obj.pacingSec === 'object'
      ? (obj.pacingSec as Record<string, unknown>)
      : {};
  const minPacing = Math.max(1.5, Math.min(6, Number(rawPacing.min) || 2.2));
  const maxPacing = Math.max(minPacing, Math.min(8, Number(rawPacing.max) || 4.5));

  const validTransitions = new Set<SceneTransition>([
    'fade',
    'slide',
    'zoom',
    'wipe',
  ]);
  const preferredTransitions = Array.isArray(obj.preferredTransitions)
    ? obj.preferredTransitions.filter(
        (t): t is SceneTransition =>
          typeof t === 'string' && validTransitions.has(t as SceneTransition)
      )
    : [];

  const matchedTraits = Array.isArray(obj.matchedTraits)
    ? obj.matchedTraits
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 90))
        .slice(0, 5)
    : ['রঙের প্যালেট ও কনট্রাস্ট', 'দৃশ্য পরিবর্তনের ধরণ', 'সাবটাইটেল লেআউট'];

  const unsupportedTraitsBase = Array.isArray(obj.unsupportedTraits)
    ? obj.unsupportedTraits
        .filter((item): item is string => typeof item === 'string' && item.trim().length > 0)
        .map((item) => item.trim().slice(0, 90))
        .slice(0, 4)
    : ['লাইভ-অ্যাকশন ফুটেজ', 'রেফারেন্সের লোগো বা নিজস্ব ফন্ট'];

  if (
    meta.analysisMethod === 'frames_fallback' &&
    !unsupportedTraitsBase.some(
      (t) => t.includes('অডিও') && (t.includes('ফ্রেম') || t.includes('মোশন'))
    )
  ) {
    unsupportedTraitsBase.unshift(
      'স্থির ফ্রেম বিশ্লেষণ: আসল ভিডিওর মোশন গতি ও অডিও বিশ্লেষণ সীমিত হয়েছে'
    );
  }

  const now = Date.now();
  const id =
    typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
      ? `style_${crypto.randomUUID()}`
      : `style_${now}_${Math.random().toString(36).slice(2, 8)}`;

  const rawName =
    typeof obj.name === 'string' && obj.name.trim().length > 0
      ? obj.name.trim().slice(0, 50)
      : `${mappedStyle} রেফারেন্স`;

  return {
    id,
    name: rawName,
    createdAt: now,
    updatedAt: now,
    sourceFileName: meta.fileName.slice(0, 120),
    sourceDurationSec: meta.durationSec,
    analysisMethod: meta.analysisMethod,
    mappedStyle,
    colors: {
      bgPrimary: safeHex(rawColors.bgPrimary, '#0E1017'),
      bgSecondary: safeHex(rawColors.bgSecondary, '#161A26'),
      accent: safeHex(rawColors.accent, '#7C79FF'),
      textPrimary: safeHex(rawColors.textPrimary, '#F5F6FA'),
      highlightColor: safeHex(rawColors.highlightColor, '#9E9BFF'),
    },
    motionEnergy,
    pacingSec: {
      min: Math.round(minPacing * 10) / 10,
      max: Math.round(maxPacing * 10) / 10,
    },
    preferredTransitions:
      preferredTransitions.length > 0 ? preferredTransitions : ['fade', 'slide'],
    preferredSubtitleLook,
    matchedTraits,
    unsupportedTraits: unsupportedTraitsBase.slice(0, 5),
    ...(meta.notes ? { notes: meta.notes } : {}),
  };
}

async function generateStyleJsonWithModels(params: {
  ai: GoogleGenAI;
  models: string[];
  parts: Part[];
  signal?: AbortSignal;
}): Promise<{ parsed: unknown; modelUsed: string }> {
  let lastError: ReferenceStageError | null = null;

  for (const modelId of params.models) {
    throwIfAborted(params.signal);

    const controller = new AbortController();
    const onParentAbort = () => controller.abort();
    params.signal?.addEventListener('abort', onParentAbort, { once: true });
    const timer = globalThis.setTimeout(
      () => controller.abort(),
      ANALYSIS_REQUEST_TIMEOUT_MS
    );

    try {
      const response = await params.ai.models.generateContent({
        model: modelId,
        contents: createUserContent(params.parts),
        config: {
          systemInstruction: STYLE_EXTRACTION_INSTRUCTION,
          responseMimeType: 'application/json',
          responseSchema: REFERENCE_STYLE_RESPONSE_SCHEMA,
          abortSignal: controller.signal,
        },
      });

      const rawText = (response.text ?? '').trim();
      if (!rawText) {
        throw new Error('Gemini থেকে খালি উত্তর এসেছে।');
      }

      const parsed: unknown = JSON.parse(rawText);
      return { parsed, modelUsed: modelId };
    } catch (err) {
      if (params.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (isAbortError(err)) {
        lastError = new ReferenceStageError(
          'analyzing',
          STRINGS.generation.errorTimeout
        );
        continue;
      }
      const details = extractErrorDetails(err);
      if (details.isAuthError) {
        throw new ReferenceStageError('analyzing', details.message, {
          status: details.status,
          isAuthError: true,
        });
      }
      lastError = new ReferenceStageError('analyzing', details.message, {
        status: details.status,
      });
    } finally {
      globalThis.clearTimeout(timer);
      params.signal?.removeEventListener('abort', onParentAbort);
    }
  }

  throw (
    lastError ??
    new ReferenceStageError('analyzing', STRINGS.generation.errorRateLimitOrServer)
  );
}

async function uploadWithAbortRace(params: {
  ai: GoogleGenAI;
  file: File;
  mimeType: string;
  displayName: string;
  signal?: AbortSignal;
}) {
  throwIfAborted(params.signal);

  const uploadPromise = params.ai.files.upload({
    file: params.file,
    config: {
      mimeType: params.mimeType,
      displayName: params.displayName,
    },
  });

  if (!params.signal) {
    return await uploadPromise;
  }

  return await new Promise<Awaited<typeof uploadPromise>>((resolve, reject) => {
    let settled = false;
    const onAbort = () => {
      if (settled) return;
      settled = true;
      // Clean up server-side file if upload finishes in the background after user canceled
      uploadPromise
        .then((uploaded) => {
          if (uploaded?.name) {
            return params.ai.files.delete({ name: uploaded.name });
          }
          return undefined;
        })
        .catch(() => {});
      reject(new DOMException('Aborted', 'AbortError'));
    };

    params.signal!.addEventListener('abort', onAbort, { once: true });

    uploadPromise.then(
      (result) => {
        if (settled) {
          if (result?.name) {
            params.ai.files.delete({ name: result.name }).catch(() => {});
          }
          return;
        }
        settled = true;
        params.signal?.removeEventListener('abort', onAbort);
        resolve(result);
      },
      (err) => {
        if (settled) return;
        settled = true;
        params.signal?.removeEventListener('abort', onAbort);
        reject(err);
      }
    );
  });
}

async function uploadWaitAnalyzeAndDeleteViaFilesApi(params: {
  ai: GoogleGenAI;
  uploadFile: File;
  uploadMimeType: string;
  originalFileName: string;
  analyzedDurationSec: number;
  models: string[];
  onProgress?: (progress: ReferenceAnalysisProgress) => void;
  signal?: AbortSignal;
}): Promise<{ profile: ReferenceStyleProfile; modelUsed: string }> {
  params.onProgress?.({
    stage: 'uploading',
    detail: formatVideoSizeMb(params.uploadFile.size),
  });

  let uploadedName: string | undefined;
  let uploadedUri: string | undefined;
  let uploadedMime = params.uploadMimeType;

  try {
    const uploaded = await uploadWithAbortRace({
      ai: params.ai,
      file: params.uploadFile,
      mimeType: params.uploadMimeType,
      displayName: `jexra-ref-${Date.now()}`,
      signal: params.signal,
    });
    uploadedName = uploaded.name;
    uploadedUri = uploaded.uri;
    uploadedMime = uploaded.mimeType || params.uploadMimeType;

    if (!uploadedName) {
      throw new ReferenceStageError(
        'uploading',
        'Gemini Files API থেকে ফাইলের নাম (resource name) পাওয়া যায়নি।'
      );
    }

    // Wait until state is ACTIVE (with timeout)
    params.onProgress?.({
      stage: 'processing',
      detail: String(uploaded.state ?? FileState.PROCESSING),
    });

    const startedWaitAt = Date.now();
    let currentState = uploaded.state;

    while (currentState !== FileState.ACTIVE) {
      if (currentState === FileState.FAILED) {
        const failMsg =
          uploaded.error?.message ||
          'Google সার্ভারে ভিডিও প্রক্রিয়াকরণ ব্যর্থ হয়েছে (FAILED)।';
        throw new ReferenceStageError('processing', failMsg);
      }
      if (Date.now() - startedWaitAt >= FILES_PROCESSING_TIMEOUT_MS) {
        throw new ReferenceStageError(
          'processing',
          'ভিডিও ACTIVE হওয়ার সময়সীমা (২ মিনিট) শেষ হয়ে গেছে।'
        );
      }

      await sleepWithAbort(FILES_POLL_INTERVAL_MS, params.signal);

      let fetched;
      try {
        fetched = await params.ai.files.get({ name: uploadedName });
      } catch (err) {
        if (isAbortError(err) || params.signal?.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        const details = extractErrorDetails(err);
        throw new ReferenceStageError('processing', details.message, {
          status: details.status,
          isAuthError: details.isAuthError,
        });
      }

      currentState = fetched.state;
      uploadedUri = fetched.uri || uploadedUri;
      uploadedMime = fetched.mimeType || uploadedMime;

      params.onProgress?.({
        stage: 'processing',
        detail: String(currentState ?? FileState.PROCESSING),
      });

      if (currentState === FileState.FAILED) {
        const failMsg =
          fetched.error?.message ||
          'Google সার্ভারে ভিডিও প্রক্রিয়াকরণ ব্যর্থ হয়েছে (FAILED)।';
        throw new ReferenceStageError('processing', failMsg);
      }
    }

    if (!uploadedUri) {
      throw new ReferenceStageError(
        'processing',
        'ভিডিও ACTIVE হলেও Files URI পাওয়া যায়নি।'
      );
    }

    params.onProgress?.({ stage: 'analyzing' });

    const { parsed, modelUsed } = await generateStyleJsonWithModels({
      ai: params.ai,
      models: params.models,
      parts: [
        createPartFromUri(uploadedUri, uploadedMime),
        {
          text: `Analyze the visual and audio style (colors, pacing, transitions, typography contrast, subtitle box look, audio energy, and motion energy) of this ${params.analyzedDurationSec}s reference video for JEXRA Canvas motion-graphics.`,
        },
      ],
      signal: params.signal,
    });

    const profile = sanitizeExtractedProfile(parsed, {
      fileName: params.originalFileName,
      durationSec: params.analyzedDurationSec,
      analysisMethod: 'files_api',
    });

    return { profile, modelUsed };
  } catch (err) {
    if (isAbortError(err) || params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (err instanceof ReferenceStageError) {
      throw err;
    }
    const details = extractErrorDetails(err);
    throw new ReferenceStageError('uploading', details.message, {
      status: details.status,
      isAuthError: details.isAuthError,
    });
  } finally {
    if (uploadedName) {
      await params.ai.files.delete({ name: uploadedName }).catch(() => {});
    }
  }
}

async function analyzeWithFramesFallback(params: {
  ai: GoogleGenAI;
  validatedVideo: ValidatedReferenceVideo;
  trimStartSec?: number;
  trimEndSec?: number;
  models: string[];
  uploadErrorMessage?: string;
  onProgress?: (progress: ReferenceAnalysisProgress) => void;
  signal?: AbortSignal;
}): Promise<{ profile: ReferenceStyleProfile; modelUsed: string }> {
  params.onProgress?.({ stage: 'frames_fallback', percent: 0 });

  let frames: Array<{ mimeType: string; dataBase64: string; timeSec: number }>;
  try {
    frames = await extractKeyframesFromVideoFile({
      file: params.validatedVideo.file,
      durationSec: params.validatedVideo.durationSec,
      trimStartSec: params.trimStartSec,
      trimEndSec: params.trimEndSec,
      maxFrames: MAX_FALLBACK_FRAMES,
      onProgress: (percent) =>
        params.onProgress?.({ stage: 'frames_fallback', percent }),
      signal: params.signal,
    });
  } catch (err) {
    if (isAbortError(err) || params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const details = extractErrorDetails(err);
    throw new ReferenceStageError('frames_fallback', details.message);
  }

  params.onProgress?.({ stage: 'analyzing' });

  const spanSec =
    typeof params.trimStartSec === 'number' &&
    typeof params.trimEndSec === 'number' &&
    params.trimEndSec > params.trimStartSec
      ? Math.round((params.trimEndSec - params.trimStartSec) * 10) / 10
      : params.validatedVideo.durationSec;

  const frameParts: Part[] = [
    ...frames.map((frame) => ({
      inlineData: {
        mimeType: frame.mimeType,
        data: frame.dataBase64,
      },
    })),
    {
      text: `These ${frames.length} still frames were sampled across a ${spanSec}s reference video because full video upload could not complete. Infer color palette, text hierarchy style, subtitle box style, and likely transitions. Explicitly note in unsupportedTraits that motion and audio analysis is limited because only still frames were analyzed.`,
    },
  ];

  const { parsed, modelUsed } = await generateStyleJsonWithModels({
    ai: params.ai,
    models: params.models,
    parts: frameParts,
    signal: params.signal,
  });

  const profile = sanitizeExtractedProfile(parsed, {
    fileName: params.validatedVideo.file.name,
    durationSec: spanSec,
    analysisMethod: 'frames_fallback',
    notes: params.uploadErrorMessage
      ? `আপলোড ব্যর্থ (${params.uploadErrorMessage}) হওয়ায় ${frames.length}টি ফ্রেম দিয়ে বিশ্লেষণ করা হয়েছে।`
      : `${frames.length}টি ফ্রেম দিয়ে বিশ্লেষণ করা হয়েছে।`,
  });

  return { profile, modelUsed };
}

export async function analyzeReferenceVideoStyle(params: {
  apiKey: string;
  validatedVideo: ValidatedReferenceVideo;
  hasUserConsent: boolean;
  selectedTextModel: string;
  modelAvailability: ModelAvailabilityMap | null;
  mode?: ReferenceAnalysisMode;
  trimStartSec?: number;
  trimEndSec?: number;
  onProgress?: (progress: ReferenceAnalysisProgress) => void;
  signal?: AbortSignal;
}): Promise<{
  profile: ReferenceStyleProfile;
  modelUsed: string;
  usedOriginalWithoutCompression: boolean;
  uploadFallbackError?: string;
  compressedSizeBytes?: number;
}> {
  if (!params.hasUserConsent) {
    throw new ReferenceStageError(
      'reading',
      STRINGS.referenceStyle.privacyTitle
    );
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new ReferenceStageError('uploading', STRINGS.generation.errorOffline);
  }

  const models = buildModelFallbackOrder(
    params.selectedTextModel,
    params.modelAvailability
  );
  if (models.length === 0) {
    throw new ReferenceStageError(
      'analyzing',
      STRINGS.generation.errorNoAvailableModels
    );
  }

  const mode: ReferenceAnalysisMode = params.mode ?? 'compress_and_upload';
  const trimStart = params.trimStartSec ?? params.validatedVideo.defaultTrimStartSec;
  const trimEnd = params.trimEndSec ?? params.validatedVideo.defaultTrimEndSec;
  const analyzedDurationSec = Math.max(
    1,
    Math.round((trimEnd - trimStart) * 10) / 10
  );

  const ai = new GoogleGenAI({ apiKey: params.apiKey });

  if (mode === 'frames_only') {
    const res = await analyzeWithFramesFallback({
      ai,
      validatedVideo: params.validatedVideo,
      trimStartSec: trimStart,
      trimEndSec: trimEnd,
      models,
      onProgress: params.onProgress,
      signal: params.signal,
    });
    return {
      ...res,
      usedOriginalWithoutCompression: false,
    };
  }

  let fileToUpload: File = params.validatedVideo.file;
  let mimeToUpload = params.validatedVideo.mimeType;
  let cleanupCompressed: (() => Promise<void>) | null = null;
  let usedOriginalWithoutCompression = false;
  let compressedSizeBytes: number | undefined;

  if (mode === 'compress_and_upload') {
    params.onProgress?.({ stage: 'compressing', percent: 0 });
    const compressed = await compressReferenceVideoWithMediabunny({
      file: params.validatedVideo.file,
      trimStartSec: trimStart,
      trimEndSec: trimEnd,
      onProgress: (percent) =>
        params.onProgress?.({ stage: 'compressing', percent }),
      signal: params.signal,
    });
    fileToUpload = compressed.file;
    mimeToUpload = compressed.mimeType;
    cleanupCompressed = compressed.cleanup;
    compressedSizeBytes = compressed.file.size;
  } else {
    usedOriginalWithoutCompression = true;
  }

  try {
    try {
      const res = await uploadWaitAnalyzeAndDeleteViaFilesApi({
        ai,
        uploadFile: fileToUpload,
        uploadMimeType: mimeToUpload,
        originalFileName: params.validatedVideo.file.name,
        analyzedDurationSec,
        models,
        onProgress: params.onProgress,
        signal: params.signal,
      });
      return {
        ...res,
        usedOriginalWithoutCompression,
        compressedSizeBytes,
      };
    } catch (err) {
      if (isAbortError(err) || params.signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }

      // Only fall back to <=20 extracted frames when Files API upload itself fails (non-auth error).
      // Processing/analyzing/auth errors are reported honestly with their real stage & message.
      if (
        err instanceof ReferenceStageError &&
        err.stage === 'uploading' &&
        !err.isAuthError
      ) {
        const res = await analyzeWithFramesFallback({
          ai,
          validatedVideo: params.validatedVideo,
          trimStartSec: trimStart,
          trimEndSec: trimEnd,
          models,
          uploadErrorMessage: err.message,
          onProgress: params.onProgress,
          signal: params.signal,
        });
        return {
          ...res,
          usedOriginalWithoutCompression,
          uploadFallbackError: err.message,
          compressedSizeBytes,
        };
      }

      throw err;
    }
  } finally {
    if (cleanupCompressed) {
      await cleanupCompressed().catch(() => {});
    }
  }
}
