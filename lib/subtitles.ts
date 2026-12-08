import { getEffectiveSceneNarration } from './scene-plan';
import type { ScenePlan, SubtitleCue, TranscriptSegment, VoiceMode } from './types';

function getGraphemeCount(text: string): number {
  if (typeof Intl !== 'undefined' && 'Segmenter' in Intl) {
    const seg = new Intl.Segmenter('bn', { granularity: 'grapheme' });
    let count = 0;
    for (const _ of seg.segment(text)) {
      count += 1;
    }
    return count;
  }
  return Array.from(text).length;
}

/**
 * Splits a spoken sentence/narration into short Bengali-safe subtitle chunks
 * (roughly 1-2 short lines, <= 38 graphemes per cue) without breaking words or graphemes.
 */
export function splitNarrationIntoSubtitleChunks(
  text: string,
  maxGraphemes = 36
): string[] {
  const normalized = text.replace(/\s+/g, ' ').trim();
  if (!normalized) {
    return [];
  }

  // Split first by natural sentence punctuation
  const clauses = normalized
    .split(/(?<=[।!?.,;])\s+/)
    .map((c) => c.trim())
    .filter(Boolean);

  const chunks: string[] = [];

  for (const clause of clauses) {
    if (getGraphemeCount(clause) <= maxGraphemes) {
      chunks.push(clause);
      continue;
    }

    const words = clause.split(/\s+/).filter(Boolean);
    let current = '';
    for (const word of words) {
      const candidate = current ? `${current} ${word}` : word;
      if (getGraphemeCount(candidate) <= maxGraphemes) {
        current = candidate;
      } else {
        if (current) {
          chunks.push(current);
        }
        current = word;
      }
    }
    if (current) {
      chunks.push(current);
    }
  }

  return chunks;
}

/**
 * Builds timed full-video subtitles separate from Smart Text highlights.
 * Supports Own Voice transcript segments, AI Voice clip durations, and
 * Voice-OFF reading pace estimation, with user-adjustable time offset.
 */
export function buildSubtitleCues(params: {
  plan: ScenePlan;
  voiceEnabled: boolean;
  voiceMode: VoiceMode;
  clipDurationsBySceneId?: Record<string, number>;
  ownVoiceTranscript?: TranscriptSegment[];
  subtitleOffsetSec?: number;
}): SubtitleCue[] {
  const totalDuration = params.plan.scenes.reduce(
    (sum, s) => sum + s.duration,
    0
  );
  const offset = Number.isFinite(params.subtitleOffsetSec)
    ? params.subtitleOffsetSec ?? 0
    : 0;

  const rawCues: SubtitleCue[] = [];

  if (
    params.voiceEnabled &&
    params.voiceMode === 'own' &&
    params.ownVoiceTranscript &&
    params.ownVoiceTranscript.length > 0
  ) {
    for (const seg of params.ownVoiceTranscript) {
      const chunks = splitNarrationIntoSubtitleChunks(seg.text);
      if (chunks.length === 0) {
        continue;
      }
      const span = Math.max(0.4, seg.endSec - seg.startSec);
      const totalChars = chunks.reduce((sum, c) => sum + Math.max(1, c.length), 0);
      let cursor = seg.startSec;

      for (const chunk of chunks) {
        const dur = (chunk.length / totalChars) * span;
        rawCues.push({
          startSec: cursor,
          endSec: cursor + dur,
          text: chunk,
        });
        cursor += dur;
      }
    }
  } else {
    let sceneCursor = 0;
    for (const scene of params.plan.scenes) {
      const narration = getEffectiveSceneNarration(scene);
      if (narration) {
        const chunks = splitNarrationIntoSubtitleChunks(narration);
        const clipDur = params.clipDurationsBySceneId?.[scene.id];
        // When voice is active and clip exists, match real clip speech length inside scene;
        // when voice is off, pace smoothly across reading window inside scene.
        const speechWindow =
          params.voiceEnabled && clipDur && clipDur > 0.4
            ? Math.min(scene.duration - 0.06, clipDur)
            : Math.max(0.6, scene.duration - 0.22);
        const startBase = sceneCursor + 0.08;
        const totalChars = chunks.reduce((sum, c) => sum + Math.max(1, c.length), 0);
        let chunkCursor = startBase;

        for (const chunk of chunks) {
          const dur = (chunk.length / totalChars) * speechWindow;
          rawCues.push({
            startSec: chunkCursor,
            endSec: Math.min(sceneCursor + scene.duration - 0.03, chunkCursor + dur),
            text: chunk,
          });
          chunkCursor += dur;
        }
      }
      sceneCursor += scene.duration;
    }
  }

  return rawCues
    .map((cue) => ({
      startSec: Math.max(0, cue.startSec + offset),
      endSec: Math.min(totalDuration, cue.endSec + offset),
      text: cue.text,
    }))
    .filter((cue) => cue.endSec - cue.startSec > 0.08);
}

export function getSubtitleTextAtTime(
  cues: SubtitleCue[] | undefined,
  timeSec: number
): string | null {
  if (!cues || cues.length === 0) {
    return null;
  }
  for (let i = 0; i < cues.length; i += 1) {
    const cue = cues[i];
    if (timeSec >= cue.startSec && timeSec < cue.endSec) {
      return cue.text;
    }
  }
  return null;
}
