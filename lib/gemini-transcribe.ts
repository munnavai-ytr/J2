import { encodeBytesToBase64 } from './audio-wav';
import { TRANSCRIBE_MODEL_ID } from './models';
import { STRINGS } from './strings';
import type {
  ModelAvailabilityMap,
  ScenePlanItem,
  TranscriptSegment,
} from './types';

const REQUEST_TIMEOUT_MS = 45_000;

export async function transcribeAudioWithGemini(params: {
  apiKey: string;
  audioBytes: ArrayBuffer;
  mimeType: string;
  totalDurationSec: number;
  modelAvailability: ModelAvailabilityMap | null;
  signal?: AbortSignal;
}): Promise<TranscriptSegment[]> {
  if (typeof navigator !== 'undefined' && !navigator.onLine) {
    throw new Error(STRINGS.generation.errorOffline);
  }
  if (
    params.modelAvailability &&
    params.modelAvailability[TRANSCRIBE_MODEL_ID] === false
  ) {
    throw new Error(STRINGS.audio.ownVoiceTranscribeUnavailable);
  }

  const base64 = encodeBytesToBase64(new Uint8Array(params.audioBytes));
  const controller = new AbortController();
  const timeoutId = window.setTimeout(() => controller.abort(), REQUEST_TIMEOUT_MS);
  const onExternalAbort = () => controller.abort();
  params.signal?.addEventListener('abort', onExternalAbort, { once: true });

  const prompt = [
    'Transcribe this audio accurately in its spoken language (typically Bengali or English).',
    'Split the speech into natural phrase or sentence segments with approximate timestamps in seconds.',
    `Total audio duration is about ${params.totalDurationSec.toFixed(1)} seconds.`,
    'Return ONLY a JSON array of objects like: [{"startSec":0.0,"endSec":2.8,"text":"..."}].',
    'Do not include markdown code fences or extra commentary.',
  ].join('\n');

  try {
    const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(
      TRANSCRIBE_MODEL_ID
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
            parts: [
              {
                inlineData: {
                  mimeType: params.mimeType || 'audio/wav',
                  data: base64,
                },
              },
              { text: prompt },
            ],
          },
        ],
        generationConfig: {
          temperature: 0.1,
        },
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      if (response.status === 401 || response.status === 403) {
        throw new Error(STRINGS.generation.errorInvalidKey);
      }
      throw new Error(STRINGS.audio.ownVoiceTranscribeUnavailable);
    }

    const json = (await response.json()) as {
      candidates?: Array<{
        content?: {
          parts?: Array<{ text?: string }>;
        };
      }>;
    };

    const rawText = (json?.candidates?.[0]?.content?.parts ?? [])
      .map((p) => p.text ?? '')
      .join('\n')
      .trim();

    if (!rawText) {
      throw new Error(STRINGS.audio.ownVoiceTranscribeUnavailable);
    }

    const parsed = parseTranscriptOutput(rawText, params.totalDurationSec);
    if (parsed.length === 0) {
      throw new Error(STRINGS.audio.ownVoiceTranscribeUnavailable);
    }

    return parsed;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new Error(STRINGS.generation.errorCanceled);
    }
    throw err instanceof Error
      ? err
      : new Error(STRINGS.audio.ownVoiceTranscribeUnavailable);
  } finally {
    window.clearTimeout(timeoutId);
    params.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export function parseTranscriptOutput(
  rawText: string,
  totalDurationSec: number
): TranscriptSegment[] {
  const cleaned = rawText
    .replace(/^```(?:json)?/im, '')
    .replace(/```$/im, '')
    .trim();

  // 1. Try JSON parsing
  try {
    const firstBracket = cleaned.indexOf('[');
    const lastBracket = cleaned.lastIndexOf(']');
    if (firstBracket !== -1 && lastBracket > firstBracket) {
      const slice = cleaned.slice(firstBracket, lastBracket + 1);
      const arr = JSON.parse(slice) as Array<{
        startSec?: number;
        endSec?: number;
        start?: number;
        end?: number;
        text?: string;
        transcript?: string;
      }>;
      if (Array.isArray(arr)) {
        const segments: TranscriptSegment[] = [];
        for (const item of arr) {
          const text = String(item.text ?? item.transcript ?? '').trim();
          if (!text) {
            continue;
          }
          const start = Number(item.startSec ?? item.start ?? 0);
          const end = Number(item.endSec ?? item.end ?? 0);
          segments.push({
            startSec: Number.isFinite(start) ? Math.max(0, start) : 0,
            endSec:
              Number.isFinite(end) && end > start
                ? Math.min(totalDurationSec, end)
                : Math.min(totalDurationSec, start + 2.5),
            text,
          });
        }
        if (segments.length > 0) {
          return normalizeSegmentRanges(segments, totalDurationSec);
        }
      }
    }
  } catch {
    // Fall through to timestamped text parser
  }

  // 2. Try [MM:SS] lines
  const lines = cleaned
    .split('\n')
    .map((l) => l.trim())
    .filter(Boolean);
  const timestamped: TranscriptSegment[] = [];
  const lineRegex = /^\[?(\d{1,2}):(\d{2})(?:\.\d+)?\]?\s*[-–:]?\s*(.+)$/;

  for (const line of lines) {
    const match = line.match(lineRegex);
    if (match) {
      const startSec = Number(match[1]) * 60 + Number(match[2]);
      const text = match[3].trim();
      if (text) {
        timestamped.push({ startSec, endSec: startSec + 2.5, text });
      }
    }
  }

  if (timestamped.length > 0) {
    for (let i = 0; i < timestamped.length; i += 1) {
      const nextStart =
        i + 1 < timestamped.length
          ? timestamped[i + 1].startSec
          : totalDurationSec;
      timestamped[i].endSec = Math.max(
        timestamped[i].startSec + 0.5,
        Math.min(totalDurationSec, nextStart)
      );
    }
    return normalizeSegmentRanges(timestamped, totalDurationSec);
  }

  // 3. Fallback: split plain text by sentence punctuation across totalDurationSec
  const sentences = cleaned
    .split(/[।.!?\n]+/)
    .map((s) => s.trim())
    .filter(Boolean);
  if (sentences.length === 0) {
    return [];
  }

  const totalChars = sentences.reduce((sum, s) => sum + s.length, 0);
  let cursor = 0;
  return sentences.map((sentence) => {
    const share = (sentence.length / Math.max(1, totalChars)) * totalDurationSec;
    const startSec = Number(cursor.toFixed(2));
    cursor += share;
    const endSec = Number(Math.min(totalDurationSec, cursor).toFixed(2));
    return { startSec, endSec: Math.max(startSec + 0.4, endSec), text: sentence };
  });
}

function normalizeSegmentRanges(
  segments: TranscriptSegment[],
  totalDurationSec: number
): TranscriptSegment[] {
  const safeTotal = Math.max(1, totalDurationSec);
  return segments.map((seg, idx) => {
    const startSec = Math.max(0, Math.min(safeTotal - 0.2, seg.startSec));
    const fallbackEnd =
      idx + 1 < segments.length
        ? Math.max(startSec + 0.3, segments[idx + 1].startSec)
        : safeTotal;
    const endSec = Math.max(
      startSec + 0.25,
      Math.min(safeTotal, seg.endSec > startSec ? seg.endSec : fallbackEnd)
    );
    return {
      startSec: Number(startSec.toFixed(2)),
      endSec: Number(endSec.toFixed(2)),
      text: seg.text.trim(),
    };
  });
}

/**
 * Proposes approximate scene durations matching the recorded/uploaded audio length.
 * Users can refine timings manually afterwards.
 */
export function proposeSceneDurationsFromTranscript(
  segments: TranscriptSegment[],
  scenes: ScenePlanItem[],
  totalAudioDurationSec: number
): {
  durationsBySceneId: Record<string, number>;
  narrationBySceneId: Record<string, string>;
} {
  const safeTotal = Math.max(1.2, totalAudioDurationSec);
  const durationsBySceneId: Record<string, number> = {};
  const narrationBySceneId: Record<string, string> = {};

  if (scenes.length === 0) {
    return { durationsBySceneId, narrationBySceneId };
  }

  // If transcript has >= scenes.length segments, group segments proportionally across scenes
  if (segments.length >= scenes.length) {
    const segsPerScene = segments.length / scenes.length;
    let prevBoundary = 0;

    for (let i = 0; i < scenes.length; i += 1) {
      const startIdx = Math.floor(i * segsPerScene);
      const endIdx =
        i === scenes.length - 1
          ? segments.length - 1
          : Math.max(startIdx, Math.floor((i + 1) * segsPerScene) - 1);

      const boundaryEnd =
        i === scenes.length - 1
          ? safeTotal
          : Math.min(
              safeTotal - (scenes.length - 1 - i) * 1.0,
              Math.max(prevBoundary + 1.0, segments[endIdx].endSec)
            );

      const dur = Math.max(1.0, Number((boundaryEnd - prevBoundary).toFixed(1)));
      durationsBySceneId[scenes[i].id] = dur;
      narrationBySceneId[scenes[i].id] = segments
        .slice(startIdx, endIdx + 1)
        .map((s) => s.text)
        .join(' ')
        .trim();
      prevBoundary += dur;
    }

    return { durationsBySceneId, narrationBySceneId };
  }

  // Fewer segments than scenes: distribute total audio proportionally by existing scene weight
  const baseTotal = scenes.reduce((sum, s) => sum + Math.max(1, s.duration), 0);
  let allocated = 0;
  for (let i = 0; i < scenes.length; i += 1) {
    const scene = scenes[i];
    if (i === scenes.length - 1) {
      durationsBySceneId[scene.id] = Math.max(
        1.0,
        Number((safeTotal - allocated).toFixed(1))
      );
    } else {
      const share = Math.max(
        1.0,
        Number(((scene.duration / baseTotal) * safeTotal).toFixed(1))
      );
      durationsBySceneId[scene.id] = share;
      allocated += share;
    }
  }

  if (segments.length > 0) {
    // Map segment text by scene time window midpoint
    let cursor = 0;
    for (const scene of scenes) {
      const dur = durationsBySceneId[scene.id] ?? scene.duration;
      const start = cursor;
      const end = cursor + dur;
      cursor = end;
      const matching = segments.filter((seg) => {
        const mid = (seg.startSec + seg.endSec) / 2;
        return mid >= start && mid <= end;
      });
      if (matching.length > 0) {
        narrationBySceneId[scene.id] = matching.map((m) => m.text).join(' ').trim();
      }
    }
  }

  return { durationsBySceneId, narrationBySceneId };
}
