import { buildModelFallbackOrder } from './gemini-scene-generator';
import { STRINGS } from './strings';
import type {
  ModelAvailabilityMap,
  MotionEnergy,
  ReferenceStyleProfile,
  SceneTransition,
  SubtitleLookPreset,
  VideoStyle,
} from './types';

export const MAX_REFERENCE_VIDEO_BYTES = 18 * 1024 * 1024; // 18 MB
export const MAX_REFERENCE_VIDEO_SECONDS = 30;

const GEMINI_API_BASE = 'https://generativelanguage.googleapis.com/v1beta/models';
const REQUEST_TIMEOUT_MS = 50_000;
const HEX_6_REGEX = /^#[0-9a-fA-F]{6}$/;

const REFERENCE_STYLE_RESPONSE_SCHEMA = {
  type: 'OBJECT',
  properties: {
    name: { type: 'STRING' },
    mappedStyle: {
      type: 'STRING',
      enum: ['Minimal', 'Bold', 'Cinematic', 'Explainer'],
    },
    colors: {
      type: 'OBJECT',
      properties: {
        bgPrimary: { type: 'STRING' },
        bgSecondary: { type: 'STRING' },
        accent: { type: 'STRING' },
        textPrimary: { type: 'STRING' },
        highlightColor: { type: 'STRING' },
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
      type: 'STRING',
      enum: ['calm', 'balanced', 'energetic'],
    },
    pacingSec: {
      type: 'OBJECT',
      properties: {
        min: { type: 'NUMBER' },
        max: { type: 'NUMBER' },
      },
      required: ['min', 'max'],
    },
    preferredTransitions: {
      type: 'ARRAY',
      items: {
        type: 'STRING',
        enum: ['fade', 'slide', 'zoom', 'wipe'],
      },
    },
    preferredSubtitleLook: {
      type: 'STRING',
      enum: ['dark_pill', 'minimal_bar', 'accent_outline'],
    },
    matchedTraits: {
      type: 'ARRAY',
      items: { type: 'STRING' },
    },
    unsupportedTraits: {
      type: 'ARRAY',
      items: { type: 'STRING' },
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
} as const;

export interface ValidatedReferenceVideo {
  file: File;
  mimeType: string;
  durationSec: number;
}

export async function validateReferenceVideoFile(
  file: File
): Promise<ValidatedReferenceVideo> {
  if (!file || file.size === 0) {
    throw new Error(STRINGS.referenceStyle.invalidVideoError);
  }
  if (file.size > MAX_REFERENCE_VIDEO_BYTES) {
    throw new Error(STRINGS.referenceStyle.fileTooLargeError);
  }

  const mimeType =
    file.type && file.type.startsWith('video/') ? file.type : 'video/mp4';

  const objectUrl = URL.createObjectURL(file);
  try {
    const durationSec = await new Promise<number>((resolve, reject) => {
      const video = document.createElement('video');
      video.preload = 'metadata';
      video.muted = true;
      video.playsInline = true;

      const cleanup = () => {
        video.onloadedmetadata = null;
        video.onerror = null;
        video.removeAttribute('src');
        video.load();
      };

      video.onloadedmetadata = () => {
        const dur = video.duration;
        cleanup();
        if (!Number.isFinite(dur) || dur <= 0) {
          reject(new Error(STRINGS.referenceStyle.invalidVideoError));
          return;
        }
        resolve(dur);
      };

      video.onerror = () => {
        cleanup();
        reject(new Error(STRINGS.referenceStyle.invalidVideoError));
      };

      video.src = objectUrl;
    });

    if (durationSec > MAX_REFERENCE_VIDEO_SECONDS + 0.4) {
      throw new Error(STRINGS.referenceStyle.fileTooLongError);
    }

    return {
      file,
      mimeType,
      durationSec: Math.round(durationSec * 10) / 10,
    };
  } finally {
    URL.revokeObjectURL(objectUrl);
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

export async function extractKeyframesFromVideoFile(
  file: File,
  durationSec: number,
  frameCount = 5
): Promise<Array<{ mimeType: string; dataBase64: string; timeSec: number }>> {
  const objectUrl = URL.createObjectURL(file);
  const video = document.createElement('video');
  video.preload = 'auto';
  video.muted = true;
  video.playsInline = true;

  try {
    await new Promise<void>((resolve, reject) => {
      video.onloadeddata = () => resolve();
      video.onerror = () => reject(new Error(STRINGS.referenceStyle.invalidVideoError));
      video.src = objectUrl;
    });

    const vw = Math.max(160, video.videoWidth || 640);
    const vh = Math.max(160, video.videoHeight || 360);
    const maxEdge = 640;
    const scale = Math.min(1, maxEdge / Math.max(vw, vh));
    const targetW = Math.max(64, Math.round(vw * scale));
    const targetH = Math.max(64, Math.round(vh * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) {
      throw new Error('Canvas 2D context unavailable');
    }

    const safeDuration = Math.max(0.5, durationSec);
    const results: Array<{ mimeType: string; dataBase64: string; timeSec: number }> = [];

    for (let i = 0; i < frameCount; i++) {
      const ratio = frameCount === 1 ? 0.5 : (i + 0.5) / frameCount;
      const seekTime = Math.min(safeDuration - 0.05, Math.max(0.05, safeDuration * ratio));

      await new Promise<void>((resolve) => {
        const onSeeked = () => {
          video.removeEventListener('seeked', onSeeked);
          resolve();
        };
        video.addEventListener('seeked', onSeeked, { once: true });
        video.currentTime = seekTime;
      });

      ctx.drawImage(video, 0, 0, targetW, targetH);
      const dataUrl = canvas.toDataURL('image/jpeg', 0.78);
      const base64 = dataUrl.split(',')[1] ?? '';
      if (base64) {
        results.push({
          mimeType: 'image/jpeg',
          dataBase64: base64,
          timeSec: Math.round(seekTime * 10) / 10,
        });
      }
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
  'Analyze ONLY the abstract visual design style of the provided reference media for a 2D motion-graphics engine.',
  'STRICT RULES:',
  '- Extract ONLY: color palette (5 valid #RRGGBB hex colors suited for readable dark-theme motion graphics), mappedStyle (Minimal|Bold|Cinematic|Explainer), motionEnergy (calm|balanced|energetic), pacingSec ({min, max} scene duration in seconds), preferredTransitions (fade|slide|zoom|wipe), preferredSubtitleLook (dark_pill|minimal_bar|accent_outline).',
  '- NEVER copy or describe footage subjects, brand logos, characters, faces, watermarks, or exact text from the reference video.',
  '- In matchedTraits (Bengali strings, max 4 items), list visual traits JEXRA can apply (e.g. রঙের প্যালেট, ট্রানজিশন গতি, সাবটাইটেল কার্ড, কনট্রাস্ট লেভেল).',
  '- In unsupportedTraits (Bengali strings, max 4 items), honestly list elements JEXRA Canvas engine cannot copy (e.g. আসল ক্যামেরা ফুটেজ, কাস্টম ব্র্যান্ড ফন্ট, ৩ডি ক্যারেক্টার বা লোগো).',
  '- Return ONLY valid JSON matching responseSchema.',
].join('\n');

function sanitizeExtractedProfile(
  raw: unknown,
  meta: {
    fileName: string;
    durationSec: number;
    analysisMethod: 'video_inline' | 'frames_fallback';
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
    !unsupportedTraitsBase.some((t) => t.includes('ফ্রেম') || t.includes('গতি'))
  ) {
    unsupportedTraitsBase.unshift(
      'স্থির ফ্রেম বিশ্লেষণ: আসল ভিডিওর মোশন গতি সীমিতভাবে অনুমান করা হয়েছে'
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
  };
}

async function callGeminiStyleRequest(params: {
  apiKey: string;
  modelId: string;
  parts: Array<
    | { text: string }
    | { inlineData: { mimeType: string; data: string } }
  >;
  signal?: AbortSignal;
}): Promise<unknown> {
  const controller = new AbortController();
  const onParentAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onParentAbort, { once: true });

  const timer = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  try {
    const endpoint = `${GEMINI_API_BASE}/${encodeURIComponent(params.modelId)}:generateContent`;
    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        systemInstruction: {
          parts: [{ text: STYLE_EXTRACTION_INSTRUCTION }],
        },
        contents: [
          {
            role: 'user',
            parts: params.parts,
          },
        ],
        generationConfig: {
          responseMimeType: 'application/json',
          responseSchema: REFERENCE_STYLE_RESPONSE_SCHEMA,
        },
      }),
      cache: 'no-store',
      signal: controller.signal,
    });

    const json = (await response.json().catch(() => null)) as
      | {
          error?: { message?: string; status?: string; code?: number };
          candidates?: Array<{
            content?: { parts?: Array<{ text?: string }> };
          }>;
        }
      | null;

    if (!response.ok) {
      const msg = json?.error?.message || `HTTP ${response.status}`;
      const err = new Error(msg) as Error & { status?: number };
      err.status = response.status;
      throw err;
    }

    const rawText = (json?.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('')
      .trim();
    if (!rawText) {
      throw new Error('Empty Gemini response');
    }

    return JSON.parse(rawText);
  } finally {
    window.clearTimeout(timer);
    params.signal?.removeEventListener('abort', onParentAbort);
  }
}

export async function analyzeReferenceVideoStyle(params: {
  apiKey: string;
  validatedVideo: ValidatedReferenceVideo;
  hasUserConsent: boolean;
  selectedTextModel: string;
  modelAvailability: ModelAvailabilityMap | null;
  onStageChange?: (stage: 'video_inline' | 'frames_fallback') => void;
  signal?: AbortSignal;
}): Promise<{ profile: ReferenceStyleProfile; modelUsed: string }> {
  if (!params.hasUserConsent) {
    throw new Error(STRINGS.referenceStyle.privacyTitle);
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    throw new Error(STRINGS.generation.errorOffline);
  }

  const models = buildModelFallbackOrder(
    params.selectedTextModel,
    params.modelAvailability
  );
  if (models.length === 0) {
    throw new Error(STRINGS.generation.errorNoAvailableModels);
  }

  // Method 1: Official browser inlineData video payload
  params.onStageChange?.('video_inline');
  const videoBytes = await params.validatedVideo.file.arrayBuffer();
  const videoBase64 = arrayBufferToBase64(videoBytes);

  let lastAuthError: Error | null = null;

  for (const modelId of models) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const parsed = await callGeminiStyleRequest({
        apiKey: params.apiKey,
        modelId,
        parts: [
          {
            inlineData: {
              mimeType: params.validatedVideo.mimeType,
              data: videoBase64,
            },
          },
          {
            text: 'Analyze the visual style (colors, pacing, transitions, typography contrast, subtitle box look, and motion energy) of this reference video for JEXRA Canvas motion-graphics.',
          },
        ],
        signal: params.signal,
      });

      const profile = sanitizeExtractedProfile(parsed, {
        fileName: params.validatedVideo.file.name,
        durationSec: params.validatedVideo.durationSec,
        analysisMethod: 'video_inline',
      });
      return { profile, modelUsed: modelId };
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        lastAuthError = new Error(STRINGS.generation.errorInvalidKey);
        break;
      }
      // Continue trying fallback models or fall back to extracted frames
    }
  }

  if (lastAuthError) {
    throw lastAuthError;
  }

  // Method 2: Device-side frame extraction fallback (6 JPEG keyframes)
  params.onStageChange?.('frames_fallback');
  const frames = await extractKeyframesFromVideoFile(
    params.validatedVideo.file,
    params.validatedVideo.durationSec,
    5
  );

  for (const modelId of models) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    try {
      const frameParts = [
        ...frames.map((frame) => ({
          inlineData: {
            mimeType: frame.mimeType,
            data: frame.dataBase64,
          },
        })),
        {
          text: `These ${frames.length} keyframes were sampled evenly across a ${params.validatedVideo.durationSec}s reference video because direct video upload was unavailable. Infer color palette, text hierarchy style, subtitle box style, and likely transitions. Explicitly note in unsupportedTraits that motion pacing analysis from still frames is limited.`,
        },
      ];

      const parsed = await callGeminiStyleRequest({
        apiKey: params.apiKey,
        modelId,
        parts: frameParts,
        signal: params.signal,
      });

      const profile = sanitizeExtractedProfile(parsed, {
        fileName: params.validatedVideo.file.name,
        durationSec: params.validatedVideo.durationSec,
        analysisMethod: 'frames_fallback',
      });
      return { profile, modelUsed: modelId };
    } catch (err) {
      if (params.signal?.aborted) {
        throw err;
      }
      const status = (err as { status?: number })?.status;
      if (status === 401 || status === 403) {
        throw new Error(STRINGS.generation.errorInvalidKey);
      }
    }
  }

  throw new Error(STRINGS.generation.errorRateLimitOrServer);
}
