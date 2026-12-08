import type { ScenePlan, SfxEvent, SfxKind } from './types';

function seededUnit(seed: number): number {
  let x = (seed ^ 0x9e3779b9) >>> 0;
  x ^= x << 13;
  x ^= x >>> 17;
  x ^= x << 5;
  return (x >>> 0) / 4294967296;
}

function hashStringSeed(input: string): number {
  let h = 2166136261;
  for (let i = 0; i < input.length; i += 1) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/**
 * Deterministically plans sparse, subtle SFX events on scene transitions
 * and Smart Text highlights. Always quieter than voice.
 */
export function planSfxEvents(plan: ScenePlan, voiceActive: boolean): SfxEvent[] {
  const events: SfxEvent[] = [];
  const totalDuration = plan.scenes.reduce((sum, s) => sum + s.duration, 0);
  const voiceScale = voiceActive ? 0.65 : 1.0;

  let cursor = 0;
  for (let i = 0; i < plan.scenes.length; i += 1) {
    const scene = plan.scenes[i];
    const seed = hashStringSeed(`${scene.id}:${i}:${scene.template}`);
    const jitter = (seededUnit(seed) - 0.5) * 0.04;

    if (i === 0) {
      // Subtle opening cue
      events.push({
        timeSec: 0.04,
        kind: scene.template === 'big_number' ? 'impact' : 'pop',
        gain: 0.18 * voiceScale,
      });
    } else {
      // Transition SFX based on transition type (sparingly)
      let kind: SfxKind = 'whoosh';
      let baseGain = 0.19;
      if (scene.transition === 'zoom') {
        kind = i % 2 === 0 ? 'riser' : 'whoosh';
        baseGain = kind === 'riser' ? 0.16 : 0.18;
      } else if (scene.transition === 'fade') {
        // Skip every other fade so audio stays calm and uncluttered
        if (i % 2 === 1) {
          kind = 'click';
          baseGain = 0.13;
        } else {
          kind = 'whoosh';
          baseGain = 0.14;
        }
      } else if (scene.transition === 'wipe') {
        kind = 'whoosh';
        baseGain = 0.2;
      }

      const eventTime = Math.max(0.02, cursor - 0.12 + jitter);
      if (eventTime < totalDuration - 0.25) {
        events.push({
          timeSec: Number(eventTime.toFixed(3)),
          kind,
          gain: baseGain * voiceScale,
        });
      }
    }

    // Highlight or metric accent inside scene (max 1 per scene, only when meaningful)
    const hasHighlights = (scene.highlightWords?.length ?? 0) > 0;
    if (
      (hasHighlights || scene.template === 'big_number' || scene.template === 'bar_chart') &&
      scene.duration >= 1.6
    ) {
      const accentKind: SfxKind =
        scene.template === 'big_number'
          ? 'impact'
          : seededUnit(seed + 17) > 0.5
          ? 'pop'
          : 'click';
      const offset = scene.template === 'big_number' ? 0.45 : 0.34;
      const accentTime = cursor + Math.min(scene.duration * 0.4, offset);
      if (accentTime < totalDuration - 0.25) {
        events.push({
          timeSec: Number(accentTime.toFixed(3)),
          kind: accentKind,
          gain: (accentKind === 'impact' ? 0.18 : 0.15) * voiceScale,
        });
      }
    }

    cursor += scene.duration;
  }

  return events;
}

function createSeededNoiseBuffer(
  ctx: BaseAudioContext,
  durationSec: number,
  seed: number
): AudioBuffer {
  const sampleRate = ctx.sampleRate;
  const frameCount = Math.max(1, Math.ceil(durationSec * sampleRate));
  const buffer = ctx.createBuffer(1, frameCount, sampleRate);
  const channel = buffer.getChannelData(0);
  let state = (seed ^ 0xa5a5a5a5) >>> 0;

  for (let i = 0; i < frameCount; i += 1) {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    channel[i] = (state / 4294967296) * 2 - 1;
  }

  return buffer;
}

/**
 * Schedules a synthesized Web Audio SFX directly onto a BaseAudioContext
 * (works identically for live AudioContext preview and OfflineAudioContext export).
 */
export function scheduleSfxEvent(
  ctx: BaseAudioContext,
  destination: AudioNode,
  event: SfxEvent,
  whenSec: number,
  seedIndex: number
): void {
  const t0 = Math.max(0, whenSec);
  const gain = Math.max(0.01, Math.min(0.45, event.gain));

  if (event.kind === 'whoosh') {
    const duration = 0.28;
    const noise = ctx.createBufferSource();
    noise.buffer = createSeededNoiseBuffer(ctx, duration, 1001 + seedIndex);

    const filter = ctx.createBiquadFilter();
    filter.type = 'bandpass';
    filter.Q.setValueAtTime(1.8, t0);
    filter.frequency.setValueAtTime(280, t0);
    filter.frequency.exponentialRampToValueAtTime(1750, t0 + duration * 0.45);
    filter.frequency.exponentialRampToValueAtTime(360, t0 + duration);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.exponentialRampToValueAtTime(gain, t0 + duration * 0.4);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    noise.connect(filter);
    filter.connect(amp);
    amp.connect(destination);
    noise.start(t0);
    noise.stop(t0 + duration + 0.02);
    return;
  }

  if (event.kind === 'pop') {
    const duration = 0.095;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(520, t0);
    osc.frequency.exponentialRampToValueAtTime(180, t0 + duration);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(gain * 0.9, t0 + 0.008);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(amp);
    amp.connect(destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.01);
    return;
  }

  if (event.kind === 'click') {
    const duration = 0.045;
    const osc = ctx.createOscillator();
    osc.type = 'triangle';
    osc.frequency.setValueAtTime(1350, t0);
    osc.frequency.exponentialRampToValueAtTime(420, t0 + duration);

    const amp = ctx.createGain();
    amp.gain.setValueAtTime(0.0001, t0);
    amp.gain.linearRampToValueAtTime(gain * 0.75, t0 + 0.003);
    amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(amp);
    amp.connect(destination);
    osc.start(t0);
    osc.stop(t0 + duration + 0.01);
    return;
  }

  if (event.kind === 'riser') {
    const duration = 0.34;
    const osc = ctx.createOscillator();
    osc.type = 'sine';
    osc.frequency.setValueAtTime(220, t0);
    osc.frequency.exponentialRampToValueAtTime(660, t0 + duration);

    const noise = ctx.createBufferSource();
    noise.buffer = createSeededNoiseBuffer(ctx, duration, 3003 + seedIndex);
    const filter = ctx.createBiquadFilter();
    filter.type = 'highpass';
    filter.frequency.setValueAtTime(900, t0);
    filter.frequency.exponentialRampToValueAtTime(3200, t0 + duration);

    const oscGain = ctx.createGain();
    oscGain.gain.setValueAtTime(0.0001, t0);
    oscGain.gain.exponentialRampToValueAtTime(gain * 0.6, t0 + duration * 0.85);
    oscGain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    const noiseGain = ctx.createGain();
    noiseGain.gain.setValueAtTime(0.0001, t0);
    noiseGain.gain.exponentialRampToValueAtTime(gain * 0.45, t0 + duration * 0.9);
    noiseGain.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

    osc.connect(oscGain);
    oscGain.connect(destination);
    noise.connect(filter);
    filter.connect(noiseGain);
    noiseGain.connect(destination);

    osc.start(t0);
    osc.stop(t0 + duration + 0.02);
    noise.start(t0);
    noise.stop(t0 + duration + 0.02);
    return;
  }

  // impact
  const duration = 0.24;
  const sub = ctx.createOscillator();
  sub.type = 'sine';
  sub.frequency.setValueAtTime(145, t0);
  sub.frequency.exponentialRampToValueAtTime(46, t0 + duration);

  const amp = ctx.createGain();
  amp.gain.setValueAtTime(0.0001, t0);
  amp.gain.linearRampToValueAtTime(gain * 1.05, t0 + 0.01);
  amp.gain.exponentialRampToValueAtTime(0.0001, t0 + duration);

  sub.connect(amp);
  amp.connect(destination);
  sub.start(t0);
  sub.stop(t0 + duration + 0.02);
}
