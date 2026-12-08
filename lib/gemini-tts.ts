import {
  detectAndSplitGroupedWav,
  ensureWavFromGeminiInlineData,
  hashNarrationText,
  parseWavInfo,
} from './audio-wav';
import { getAudioClip, putAudioClip } from './db';
import {
  DEFAULT_TTS_VOICE_ID,
  VOICE_FALLBACK_MODEL_ID,
  VOICE_MODEL_ID,
} from './models';
import { getEffectiveSceneNarration } from './scene-plan';
import { STRINGS } from './strings';
import type {
  AudioClipRecord,
  ModelAvailabilityMap,
  ScenePlanItem,
  TtsProgressState,
} from './types';

const REQUEST_TIMEOUT_MS = 45_000;
const INTER_REQUEST_DELAY_MS = 450;

export function getTtsCacheKey(voiceName: string, narration: string): string {
  const voice = voiceName || DEFAULT_TTS_VOICE_ID;
  return `tts:${voice}:${hashNarrationText(voice, narration)}`;
}

export async function getCachedTtsClipsForScenes(
  scenes: ScenePlanItem[],
  voiceName: string
): Promise<{
  clipsBySceneId: Record<string, AudioClipRecord>;
  missingSceneIds: string[];
}> {
  const clipsBySceneId: Record<string, AudioClipRecord> = {};
  const missingSceneIds: string[] = [];

  for (const scene of scenes) {
    const narration = getEffectiveSceneNarration(scene);
    if (!narration) {
      continue;
    }
    const cacheId = getTtsCacheKey(voiceName, narration);
    const cached = await getAudioClip(cacheId).catch(() => null);
    if (cached && cached.bytes.byteLength > 44 && cached.durationSec > 0) {
      clipsBySceneId[scene.id] = cached;
    } else {
      missingSceneIds.push(scene.id);
    }
  }

  return { clipsBySceneId, missingSceneIds };
}

class TtsRequestError extends Error {
  status: number;
  kind: 'invalid_key' | 'rate_limit' | 'model_not_found' | 'server' | 'offline' | 'canceled' | 'timeout' | 'bad_audio';

  constructor(
    kind: TtsRequestError['kind'],
    status: number,
    message: string
  ) {
    super(message);
    this.kind = kind;
    this.status = status;
  }
}

function buildVoiceModelChain(
  preferredModel: string,
  modelAvailability: ModelAvailabilityMap | null
): string[] {
  const ordered = [
    preferredModel,
    VOICE_MODEL_ID,
    VOICE_FALLBACK_MODEL_ID,
  ];
  const unique: string[] = [];
  for (const id of ordered) {
    if (!id || unique.includes(id)) {
      continue;
    }
    if (modelAvailability && modelAvailability[id] === false) {
      continue;
    }
    unique.push(id);
  }
  return unique.length > 0 ? unique : [VOICE_MODEL_ID, VOICE_FALLBACK_MODEL_ID];
}

function waitWithSignal(ms: number, signal?: AbortSignal): Promise<void> {
  if (ms <= 0) {
    return Promise.resolve();
  }
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = window.setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      window.clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

async function requestSingleTtsWav(params: {
  apiKey: string;
  modelId: string;
  voiceName: string;
  text: string;
  signal?: AbortSignal;
}): Promise<ArrayBuffer> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new TtsRequestError('offline', 0, STRINGS.generation.errorOffline);
  }

  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);

  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      params.modelId
    )}:generateContent`;

    const response = await fetch(endpoint, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        'x-goog-api-key': params.apiKey,
      },
      body: JSON.stringify({
        contents: [
          {
            role: 'user',
            parts: [{ text: params.text }],
          },
        ],
        generationConfig: {
          responseModalities: ['AUDIO'],
          speechConfig: {
            voiceConfig: {
              prebuiltVoiceConfig: {
                voiceName: params.voiceName || DEFAULT_TTS_VOICE_ID,
              },
            },
          },
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new TtsRequestError(
          'invalid_key',
          response.status,
          STRINGS.generation.errorInvalidKey
        );
      }
      if (response.status === 429) {
        throw new TtsRequestError(
          'rate_limit',
          429,
          STRINGS.audio.ttsRateLimitWait
        );
      }
      if (response.status === 404) {
        throw new TtsRequestError('model_not_found', 404, 'Model not found');
      }
      throw new TtsRequestError(
        'server',
        response.status,
        `TTS HTTP ${response.status}`
      );
    }

    const json = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{
            inlineData?: { mimeType?: string; data?: string };
          }>;
        };
      }>;
    };

    const parts = json?.candidates?.[0]?.content?.parts ?? [];
    const audioPart = parts.find((p) => p.inlineData?.data);
    const inlineData = audioPart?.inlineData;
    if (!inlineData?.data) {
      throw new TtsRequestError('bad_audio', 200, STRINGS.audio.ttsNoAudioError);
    }

    return ensureWavFromGeminiInlineData(inlineData.data, inlineData.mimeType);
  } catch (err) {
    if (err instanceof TtsRequestError) {
      throw err;
    }
    if (err instanceof DOMException && err.name === 'AbortError') {
      if (params.signal?.aborted) {
        throw new TtsRequestError('canceled', 0, STRINGS.generation.errorCanceled);
      }
      throw new TtsRequestError('timeout', 0, STRINGS.generation.errorTimeout);
    }
    throw new TtsRequestError('server', 0, STRINGS.audio.ttsNoAudioError);
  } finally {
    window.clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

async function requestTtsWithFallbackAndQueue(params: {
  apiKey: string;
  modelChain: string[];
  voiceName: string;
  text: string;
  signal?: AbortSignal;
  onRateLimitWait?: (modelId: string) => void;
  onModelActive?: (modelId: string) => void;
}): Promise<{ wavBytes: ArrayBuffer; modelUsed: string }> {
  let lastError: unknown = null;

  for (const modelId of params.modelChain) {
    params.onModelActive?.(modelId);
    const maxAttemptsForModel = 3;

    for (let attempt = 0; attempt < maxAttemptsForModel; attempt += 1) {
      try {
        const wavBytes = await requestSingleTtsWav({
          apiKey: params.apiKey,
          modelId,
          voiceName: params.voiceName,
          text: params.text,
          signal: params.signal,
        });
        return { wavBytes, modelUsed: modelId };
      } catch (err) {
        lastError = err;
        if (!(err instanceof TtsRequestError)) {
          throw err;
        }
        if (
          err.kind === 'invalid_key' ||
          err.kind === 'canceled' ||
          err.kind === 'offline'
        ) {
          throw err;
        }
        if (err.kind === 'model_not_found') {
          break;
        }
        if (err.kind === 'rate_limit' && attempt < maxAttemptsForModel - 1) {
          params.onRateLimitWait?.(modelId);
          const delay = 2200 * Math.pow(2, attempt);
          await waitWithSignal(delay, params.signal);
          continue;
        }
        if ((err.kind === 'server' || err.kind === 'timeout') && attempt < 1) {
          await waitWithSignal(1200, params.signal);
          continue;
        }
        break;
      }
    }
  }

  throw lastError instanceof Error
    ? lastError
    : new Error(STRINGS.audio.ttsNoAudioError);
}

export async function testGeminiVoice(params: {
  apiKey: string;
  voiceName: string;
  preferredModel: string;
  modelAvailability: ModelAvailabilityMap | null;
  signal?: AbortSignal;
}): Promise<{ wavBytes: ArrayBuffer; modelUsed: string }> {
  const modelChain = buildVoiceModelChain(
    params.preferredModel,
    params.modelAvailability
  );
  const sampleText = 'নমস্কার! জেক্সরা স্টুডিওতে আপনার ভিডিওর ভয়েস প্রিভিউ শোনানো হচ্ছে।';
  return requestTtsWithFallbackAndQueue({
    apiKey: params.apiKey,
    modelChain,
    voiceName: params.voiceName,
    text: sampleText,
    signal: params.signal,
  });
}

export interface GenerateVoicesResult {
  clipsBySceneId: Record<string, AudioClipRecord>;
  updatedDurationsBySceneId: Record<string, number>;
  totalDurationSec: number;
  exceedsSixtySeconds: boolean;
  modelUsed: string;
}

export async function generateVoicesForScenes(params: {
  apiKey: string;
  projectId: string;
  scenes: ScenePlanItem[];
  voiceName: string;
  preferredModel: string;
  modelAvailability: ModelAvailabilityMap | null;
  onProgress?: (state: TtsProgressState) => void;
  signal?: AbortSignal;
}): Promise<GenerateVoicesResult> {
  const modelChain = buildVoiceModelChain(
    params.preferredModel,
    params.modelAvailability
  );
  const { clipsBySceneId } = await getCachedTtsClipsForScenes(
    params.scenes,
    params.voiceName
  );

  const uncachedScenes = params.scenes.filter((scene) => {
    const narration = getEffectiveSceneNarration(scene);
    return narration.length > 0 && !clipsBySceneId[scene.id];
  });

  const totalClips = params.scenes.filter(
    (scene) => getEffectiveSceneNarration(scene).length > 0
  ).length;
  let completedClips = Object.keys(clipsBySceneId).length;
  let activeModelUsed: string = modelChain[0];

  const report = (
    stage: TtsProgressState['stage'],
    message?: string
  ) => {
    params.onProgress?.({
      stage,
      completedClips,
      totalClips,
      activeModel: activeModelUsed,
      message,
    });
  };

  report('generating');

  // Group consecutive uncached scenes (max 3 scenes, max ~420 chars) to minimize free-tier requests
  const groups: ScenePlanItem[][] = [];
  let currentGroup: ScenePlanItem[] = [];
  let currentChars = 0;

  for (const scene of uncachedScenes) {
    const narration = getEffectiveSceneNarration(scene);
    if (
      currentGroup.length > 0 &&
      (currentGroup.length >= 3 || currentChars + narration.length > 420)
    ) {
      groups.push(currentGroup);
      currentGroup = [];
      currentChars = 0;
    }
    currentGroup.push(scene);
    currentChars += narration.length;
  }
  if (currentGroup.length > 0) {
    groups.push(currentGroup);
  }

  for (let gIndex = 0; gIndex < groups.length; gIndex += 1) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    const group = groups[gIndex];
    if (gIndex > 0) {
      await waitWithSignal(INTER_REQUEST_DELAY_MS, params.signal);
    }

    if (group.length === 1) {
      const scene = group[0];
      const narration = getEffectiveSceneNarration(scene);
      const { wavBytes, modelUsed } = await requestTtsWithFallbackAndQueue({
        apiKey: params.apiKey,
        modelChain,
        voiceName: params.voiceName,
        text: narration,
        signal: params.signal,
        onModelActive: (m) => {
          activeModelUsed = m;
          report('generating');
        },
        onRateLimitWait: () => report('waiting_rate_limit', STRINGS.audio.ttsRateLimitWait),
      });

      activeModelUsed = modelUsed;
      const record = await saveTtsClip(
        params.projectId,
        scene,
        params.voiceName,
        modelUsed,
        narration,
        wavBytes
      );
      clipsBySceneId[scene.id] = record;
      completedClips += 1;
      report('generating');
      continue;
    }

    // Attempt grouped request separated by explicit pause cues
    const narrations = group.map((s) => getEffectiveSceneNarration(s));
    const groupedPrompt = narrations.join('\n\n...\n\n');

    const { wavBytes, modelUsed } = await requestTtsWithFallbackAndQueue({
      apiKey: params.apiKey,
      modelChain,
      voiceName: params.voiceName,
      text: groupedPrompt,
      signal: params.signal,
      onModelActive: (m) => {
        activeModelUsed = m;
        report('generating');
      },
      onRateLimitWait: () => report('waiting_rate_limit', STRINGS.audio.ttsRateLimitWait),
    });

    activeModelUsed = modelUsed;
    const splitWavs = detectAndSplitGroupedWav(
      wavBytes,
      narrations.map((text) => ({ weight: Math.max(4, text.length) }))
    );

    if (splitWavs && splitWavs.length === group.length) {
      for (let i = 0; i < group.length; i += 1) {
        const scene = group[i];
        const record = await saveTtsClip(
          params.projectId,
          scene,
          params.voiceName,
          modelUsed,
          narrations[i],
          splitWavs[i]
        );
        clipsBySceneId[scene.id] = record;
        completedClips += 1;
        report('generating');
      }
    } else {
      // Reliability fallback: split failed -> request each scene in group sequentially
      for (let i = 0; i < group.length; i += 1) {
        await waitWithSignal(INTER_REQUEST_DELAY_MS, params.signal);
        const scene = group[i];
        const narration = narrations[i];
        const perScene = await requestTtsWithFallbackAndQueue({
          apiKey: params.apiKey,
          modelChain,
          voiceName: params.voiceName,
          text: narration,
          signal: params.signal,
          onModelActive: (m) => {
            activeModelUsed = m;
            report('generating');
          },
          onRateLimitWait: () =>
            report('waiting_rate_limit', STRINGS.audio.ttsRateLimitWait),
        });
        activeModelUsed = perScene.modelUsed;
        const record = await saveTtsClip(
          params.projectId,
          scene,
          params.voiceName,
          perScene.modelUsed,
          narration,
          perScene.wavBytes
        );
        clipsBySceneId[scene.id] = record;
        completedClips += 1;
        report('generating');
      }
    }
  }

  // Real audio duration drives scene duration so speech is never cut off
  const updatedDurationsBySceneId: Record<string, number> = {};
  let totalDurationSec = 0;
  for (const scene of params.scenes) {
    const clip = clipsBySceneId[scene.id];
    if (clip) {
      // Small +0.15s breathing tail guarantees speech never gets clipped at transitions
      const nextDuration = Math.max(
        1.2,
        Math.min(30, Math.ceil((clip.durationSec + 0.15) * 10) / 10)
      );
      updatedDurationsBySceneId[scene.id] = nextDuration;
      totalDurationSec += nextDuration;
    } else {
      updatedDurationsBySceneId[scene.id] = scene.duration;
      totalDurationSec += scene.duration;
    }
  }

  report('ready');

  return {
    clipsBySceneId,
    updatedDurationsBySceneId,
    totalDurationSec,
    exceedsSixtySeconds: totalDurationSec > 60,
    modelUsed: activeModelUsed,
  };
}

async function saveTtsClip(
  projectId: string,
  scene: ScenePlanItem,
  voiceName: string,
  modelUsed: string,
  narration: string,
  wavBytes: ArrayBuffer
): Promise<AudioClipRecord> {
  const info = parseWavInfo(wavBytes);
  const durationSec = info?.durationSec ?? Math.max(1.2, scene.duration);
  const record: AudioClipRecord = {
    id: getTtsCacheKey(voiceName, narration),
    kind: 'tts',
    projectId,
    voiceName,
    modelUsed,
    textHash: hashNarrationText(voiceName, narration),
    mimeType: 'audio/wav',
    bytes: wavBytes,
    durationSec,
    createdAt: Date.now(),
  };
  await putAudioClip(record);
  return record;
}
