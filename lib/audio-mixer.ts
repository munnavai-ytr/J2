import { planSfxEvents, scheduleSfxEvent } from './audio-sfx';
import { decodeAudioBytesToBuffer } from './audio-wav';
import { getEffectiveSceneNarration } from './scene-plan';
import type { AudioClipRecord, ScenePlan, VoiceMode } from './types';

export const MIX_SAMPLE_RATE = 48000;

export interface MixProjectAudioParams {
  plan: ScenePlan;
  totalDurationSec: number;
  voiceEnabled: boolean;
  voiceMode: VoiceMode;
  voiceClipsBySceneId?: Record<string, AudioClipRecord>;
  ownVoiceBytes?: ArrayBuffer | null;
  sfxEnabled: boolean;
}

export interface MixProjectAudioResult {
  buffer: AudioBuffer | null;
  hasVoiceAudio: boolean;
  hasSfxAudio: boolean;
  missingVoiceScenes: number;
}

/**
 * Mixes voice (AI clips per scene or full Own Voice track) and deterministic Web Audio SFX
 * into one 48kHz mono AudioBuffer via OfflineAudioContext.
 * Releases intermediate decoded AudioBuffers immediately to preserve memory on 2-3 GB RAM phones.
 */
export async function mixProjectAudioBuffer(
  params: MixProjectAudioParams
): Promise<MixProjectAudioResult> {
  const safeDuration = Math.max(0.5, params.totalDurationSec);
  if (!params.voiceEnabled && !params.sfxEnabled) {
    return {
      buffer: null,
      hasVoiceAudio: false,
      hasSfxAudio: false,
      missingVoiceScenes: 0,
    };
  }

  const OfflineCtx =
    window.OfflineAudioContext ||
    (window as unknown as { webkitOfflineAudioContext?: typeof OfflineAudioContext })
      .webkitOfflineAudioContext;

  if (!OfflineCtx) {
    throw new Error('OfflineAudioContext unavailable');
  }

  const totalSamples = Math.max(1, Math.ceil(safeDuration * MIX_SAMPLE_RATE));
  const offlineCtx = new OfflineCtx(1, totalSamples, MIX_SAMPLE_RATE);

  let hasVoiceAudio = false;
  let missingVoiceScenes = 0;

  if (params.voiceEnabled) {
    const voiceGain = offlineCtx.createGain();
    voiceGain.gain.setValueAtTime(0.95, 0);
    voiceGain.connect(offlineCtx.destination);

    if (params.voiceMode === 'own') {
      if (params.ownVoiceBytes && params.ownVoiceBytes.byteLength > 44) {
        let decoded: AudioBuffer | null = await decodeAudioBytesToBuffer(
          offlineCtx,
          params.ownVoiceBytes
        );
        const source = offlineCtx.createBufferSource();
        source.buffer = decoded;
        source.connect(voiceGain);
        source.start(0, 0, safeDuration);
        hasVoiceAudio = true;
        decoded = null;
      } else {
        missingVoiceScenes = params.plan.scenes.length;
      }
    } else {
      let cursor = 0;
      for (const scene of params.plan.scenes) {
        const narration = getEffectiveSceneNarration(scene);
        const clip = params.voiceClipsBySceneId?.[scene.id];
        if (clip && clip.bytes.byteLength > 44) {
          let decoded: AudioBuffer | null = await decodeAudioBytesToBuffer(
            offlineCtx,
            clip.bytes
          );
          const source = offlineCtx.createBufferSource();
          source.buffer = decoded;
          source.connect(voiceGain);
          // Allow clip to play without cutting before transition (scene.duration already sized to fit)
          source.start(cursor, 0, Math.min(decoded.duration, scene.duration));
          hasVoiceAudio = true;
          decoded = null;
        } else if (narration) {
          missingVoiceScenes += 1;
        }
        cursor += scene.duration;
      }
    }
  }

  let hasSfxAudio = false;
  if (params.sfxEnabled) {
    const sfxMasterGain = offlineCtx.createGain();
    // Keep SFX clearly quieter than voice
    sfxMasterGain.gain.setValueAtTime(hasVoiceAudio ? 0.72 : 0.9, 0);
    sfxMasterGain.connect(offlineCtx.destination);

    const events = planSfxEvents(params.plan, hasVoiceAudio);
    for (let i = 0; i < events.length; i += 1) {
      const ev = events[i];
      if (ev.timeSec < safeDuration) {
        scheduleSfxEvent(offlineCtx, sfxMasterGain, ev, ev.timeSec, i);
        hasSfxAudio = true;
      }
    }
  }

  if (!hasVoiceAudio && !hasSfxAudio) {
    return {
      buffer: null,
      hasVoiceAudio: false,
      hasSfxAudio: false,
      missingVoiceScenes,
    };
  }

  const rendered = await offlineCtx.startRendering();
  return {
    buffer: rendered,
    hasVoiceAudio,
    hasSfxAudio,
    missingVoiceScenes,
  };
}
