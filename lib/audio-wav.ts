export interface WavInfo {
  sampleRate: number;
  numChannels: number;
  bitsPerSample: number;
  dataOffset: number;
  dataByteLength: number;
  durationSec: number;
}

export function decodeBase64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/\s+/g, '');
  const binary = atob(clean);
  const bytes = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i += 1) {
    bytes[i] = binary.charCodeAt(i);
  }
  return bytes;
}

export function encodeBytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, Math.min(i + chunkSize, bytes.length));
    parts.push(String.fromCharCode(...slice));
  }
  return btoa(parts.join(''));
}

export function parseSampleRateFromMimeType(mimeType?: string): number {
  if (!mimeType) {
    return 24000;
  }
  const match = mimeType.match(/rate=(\d+)/i);
  if (match) {
    const parsed = Number(match[1]);
    if (Number.isFinite(parsed) && parsed >= 8000 && parsed <= 192000) {
      return parsed;
    }
  }
  return 24000;
}

export function isWavContainer(bytes: Uint8Array): boolean {
  if (bytes.byteLength < 44) {
    return false;
  }
  return (
    bytes[0] === 0x52 && // R
    bytes[1] === 0x49 && // I
    bytes[2] === 0x46 && // F
    bytes[3] === 0x46 && // F
    bytes[8] === 0x57 && // W
    bytes[9] === 0x41 && // A
    bytes[10] === 0x56 && // V
    bytes[11] === 0x45 // E
  );
}

export function wrapRawPcm16AsWav(
  pcmBytes: Uint8Array,
  sampleRate = 24000,
  numChannels = 1
): ArrayBuffer {
  const bitsPerSample = 16;
  const blockAlign = (numChannels * bitsPerSample) / 8;
  const byteRate = sampleRate * blockAlign;
  const alignedDataSize = pcmBytes.byteLength - (pcmBytes.byteLength % blockAlign);

  const buffer = new ArrayBuffer(44 + alignedDataSize);
  const view = new DataView(buffer);

  writeAscii(view, 0, 'RIFF');
  view.setUint32(4, 36 + alignedDataSize, true);
  writeAscii(view, 8, 'WAVE');
  writeAscii(view, 12, 'fmt ');
  view.setUint32(16, 16, true); // PCM fmt chunk size
  view.setUint16(20, 1, true); // PCM format
  view.setUint16(22, numChannels, true);
  view.setUint32(24, sampleRate, true);
  view.setUint32(28, byteRate, true);
  view.setUint16(32, blockAlign, true);
  view.setUint16(34, bitsPerSample, true);
  writeAscii(view, 36, 'data');
  view.setUint32(40, alignedDataSize, true);

  new Uint8Array(buffer, 44).set(pcmBytes.subarray(0, alignedDataSize));
  return buffer;
}

export function createWavFromPcm16(
  samples: Int16Array,
  sampleRate = 24000,
  numChannels = 1
): ArrayBuffer {
  const byteSlice = new Uint8Array(
    samples.buffer,
    samples.byteOffset,
    samples.byteLength
  );
  return wrapRawPcm16AsWav(byteSlice, sampleRate, numChannels);
}

export function ensureWavFromGeminiInlineData(
  base64Data: string,
  mimeType?: string
): ArrayBuffer {
  const bytes = decodeBase64ToBytes(base64Data);
  if (isWavContainer(bytes)) {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    return copy.buffer;
  }

  const sampleRate = parseSampleRateFromMimeType(mimeType);
  return wrapRawPcm16AsWav(bytes, sampleRate, 1);
}

export function parseWavInfo(wavBytes: ArrayBuffer): WavInfo | null {
  const bytes = new Uint8Array(wavBytes);
  if (!isWavContainer(bytes)) {
    return null;
  }

  const view = new DataView(wavBytes);
  let offset = 12;
  let sampleRate = 24000;
  let numChannels = 1;
  let bitsPerSample = 16;
  let dataOffset = -1;
  let dataByteLength = 0;

  while (offset + 8 <= bytes.byteLength) {
    const chunkId = String.fromCharCode(
      bytes[offset],
      bytes[offset + 1],
      bytes[offset + 2],
      bytes[offset + 3]
    );
    const chunkSize = view.getUint32(offset + 4, true);
    const payloadOffset = offset + 8;

    if (chunkId === 'fmt ' && payloadOffset + 16 <= bytes.byteLength) {
      numChannels = Math.max(1, view.getUint16(payloadOffset + 2, true));
      sampleRate = Math.max(8000, view.getUint32(payloadOffset + 4, true));
      bitsPerSample = Math.max(8, view.getUint16(payloadOffset + 14, true));
    } else if (chunkId === 'data') {
      dataOffset = payloadOffset;
      dataByteLength = Math.min(chunkSize, bytes.byteLength - payloadOffset);
      break;
    }

    const paddedSize = chunkSize + (chunkSize % 2);
    offset = payloadOffset + paddedSize;
  }

  if (dataOffset < 0 || dataByteLength <= 0) {
    return null;
  }

  const bytesPerSample = Math.max(1, bitsPerSample / 8);
  const totalSamplesPerChannel = dataByteLength / (numChannels * bytesPerSample);
  const durationSec = totalSamplesPerChannel / sampleRate;

  return {
    sampleRate,
    numChannels,
    bitsPerSample,
    dataOffset,
    dataByteLength,
    durationSec,
  };
}

/**
 * Attempts to split a grouped WAV into N segments using sustained silence gaps.
 * Returns null if silence boundaries cannot be determined reliably so the caller
 * can safely fall back to per-scene TTS requests.
 */
export function detectAndSplitGroupedWav(
  wavBytes: ArrayBuffer,
  expectedSegments: { weight: number }[]
): ArrayBuffer[] | null {
  if (expectedSegments.length <= 1) {
    return [wavBytes];
  }

  const info = parseWavInfo(wavBytes);
  if (!info || info.bitsPerSample !== 16) {
    return null;
  }

  const totalFrames = Math.floor(
    info.dataByteLength / (2 * info.numChannels)
  );
  if (totalFrames < info.sampleRate * expectedSegments.length * 0.45) {
    return null;
  }

  const view = new DataView(wavBytes, info.dataOffset, info.dataByteLength);
  const mono = new Int16Array(totalFrames);
  for (let i = 0; i < totalFrames; i += 1) {
    let sum = 0;
    for (let ch = 0; ch < info.numChannels; ch += 1) {
      sum += view.getInt16((i * info.numChannels + ch) * 2, true);
    }
    mono[i] = Math.round(sum / info.numChannels);
  }

  // Compute 20ms window RMS
  const winSize = Math.max(160, Math.round(info.sampleRate * 0.02));
  const winCount = Math.floor(totalFrames / winSize);
  if (winCount < 20) {
    return null;
  }

  const rmsList = new Float32Array(winCount);
  const sortedRms: number[] = [];
  for (let w = 0; w < winCount; w += 1) {
    const start = w * winSize;
    let sq = 0;
    for (let i = 0; i < winSize; i += 1) {
      const s = mono[start + i];
      sq += s * s;
    }
    const rms = Math.sqrt(sq / winSize);
    rmsList[w] = rms;
    sortedRms.push(rms);
  }

  sortedRms.sort((a, b) => a - b);
  const activeRms = sortedRms[Math.floor(sortedRms.length * 0.78)] || 0;
  if (activeRms < 250) {
    return null;
  }

  const silenceThreshold = Math.max(150, activeRms * 0.075);
  const minGapWindows = 11; // >= 220ms silence

  interface SilenceGap {
    startWin: number;
    endWin: number;
    midSample: number;
    lengthWindows: number;
  }

  const gaps: SilenceGap[] = [];
  let inSilence = false;
  let gapStart = 0;
  const edgeGuardWins = Math.ceil(0.25 / 0.02);

  for (let w = edgeGuardWins; w < winCount - edgeGuardWins; w += 1) {
    if (rmsList[w] <= silenceThreshold) {
      if (!inSilence) {
        inSilence = true;
        gapStart = w;
      }
    } else if (inSilence) {
      const len = w - gapStart;
      if (len >= minGapWindows) {
        const midWin = (gapStart + w) / 2;
        gaps.push({
          startWin: gapStart,
          endWin: w,
          midSample: Math.round(midWin * winSize),
          lengthWindows: len,
        });
      }
      inSilence = false;
    }
  }

  const neededSplits = expectedSegments.length - 1;
  if (gaps.length < neededSplits) {
    return null;
  }

  const totalWeight = expectedSegments.reduce(
    (sum, seg) => sum + Math.max(1, seg.weight),
    0
  );
  const minSegmentSamples = Math.round(info.sampleRate * 0.35);

  const splitSamples: number[] = [0];
  let cumulativeWeight = 0;
  let minAllowedSample = minSegmentSamples;

  for (let i = 0; i < neededSplits; i += 1) {
    cumulativeWeight += Math.max(1, expectedSegments[i].weight);
    const targetSample = (cumulativeWeight / totalWeight) * totalFrames;
    const maxAllowedSample =
      totalFrames - minSegmentSamples * (neededSplits - i);
    const searchRadius = totalFrames * 0.28;

    let bestGap: SilenceGap | null = null;
    let bestScore = Number.POSITIVE_INFINITY;

    for (const gap of gaps) {
      if (gap.midSample < minAllowedSample || gap.midSample > maxAllowedSample) {
        continue;
      }
      const dist = Math.abs(gap.midSample - targetSample);
      if (dist > searchRadius) {
        continue;
      }
      // Prefer gaps closer to proportional target, slightly favoring wider gaps
      const score = dist - gap.lengthWindows * winSize * 0.35;
      if (score < bestScore) {
        bestScore = score;
        bestGap = gap;
      }
    }

    if (!bestGap) {
      return null;
    }

    splitSamples.push(bestGap.midSample);
    minAllowedSample = bestGap.midSample + minSegmentSamples;
  }

  splitSamples.push(totalFrames);

  // Build individual WAV clips and verify each contains real speech
  const result: ArrayBuffer[] = [];
  for (let i = 0; i < expectedSegments.length; i += 1) {
    const startSample = splitSamples[i];
    const endSample = splitSamples[i + 1];
    if (endSample - startSample < minSegmentSamples) {
      return null;
    }

    const slice = mono.subarray(startSample, endSample);
    let maxWinRms = 0;
    for (let offset = 0; offset + winSize <= slice.length; offset += winSize) {
      let sq = 0;
      for (let j = 0; j < winSize; j += 1) {
        const s = slice[offset + j];
        sq += s * s;
      }
      const rms = Math.sqrt(sq / winSize);
      if (rms > maxWinRms) {
        maxWinRms = rms;
      }
    }

    if (maxWinRms < activeRms * 0.22) {
      return null;
    }

    result.push(createWavFromPcm16(slice, info.sampleRate, 1));
  }

  return result;
}

export async function decodeAudioBytesToBuffer(
  ctx: BaseAudioContext,
  audioBytes: ArrayBuffer
): Promise<AudioBuffer> {
  try {
    return await ctx.decodeAudioData(audioBytes.slice(0));
  } catch (err) {
    const info = parseWavInfo(audioBytes);
    if (!info || info.bitsPerSample !== 16) {
      throw err;
    }

    const frameCount = Math.floor(
      info.dataByteLength / (2 * info.numChannels)
    );
    const buffer = ctx.createBuffer(
      info.numChannels,
      frameCount,
      info.sampleRate
    );
    const view = new DataView(audioBytes, info.dataOffset, info.dataByteLength);

    for (let ch = 0; ch < info.numChannels; ch += 1) {
      const channelData = buffer.getChannelData(ch);
      for (let i = 0; i < frameCount; i += 1) {
        const sample = view.getInt16((i * info.numChannels + ch) * 2, true);
        channelData[i] = sample / 32768;
      }
    }

    return buffer;
  }
}

/**
 * Downmixes and resamples any decoded AudioBuffer into compact 24kHz mono
 * 16-bit PCM WAV bytes for lightweight IndexedDB storage on 2-3 GB RAM phones.
 */
export function audioBufferToWavArrayBuffer(
  buffer: AudioBuffer,
  targetSampleRate = 24000
): ArrayBuffer {
  const numChannels = buffer.numberOfChannels;
  const sourceRate = buffer.sampleRate;
  const sourceLength = buffer.length;

  const monoSource = new Float32Array(sourceLength);
  for (let ch = 0; ch < numChannels; ch += 1) {
    const data = buffer.getChannelData(ch);
    for (let i = 0; i < sourceLength; i += 1) {
      monoSource[i] += data[i] / numChannels;
    }
  }

  const targetLength = Math.max(
    1,
    Math.round((sourceLength * targetSampleRate) / sourceRate)
  );
  const resampled = new Int16Array(targetLength);
  const ratio = sourceLength / targetLength;

  for (let i = 0; i < targetLength; i += 1) {
    const srcPos = i * ratio;
    const idx0 = Math.min(sourceLength - 1, Math.floor(srcPos));
    const idx1 = Math.min(sourceLength - 1, idx0 + 1);
    const frac = srcPos - idx0;
    const sample = monoSource[idx0] * (1 - frac) + monoSource[idx1] * frac;
    const clamped = Math.max(-1, Math.min(1, sample));
    resampled[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
  }

  return createWavFromPcm16(resampled, targetSampleRate, 1);
}

export function hashNarrationText(voiceName: string, text: string): string {
  const input = `${voiceName.trim()}::${text.trim()}`;
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i += 1) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

function writeAscii(view: DataView, offset: number, text: string): void {
  for (let i = 0; i < text.length; i += 1) {
    view.setUint8(offset + i, text.charCodeAt(i));
  }
}
