export interface ResampleOptions {
  normalize?: boolean;
}

/**
 * Downmixes and resamples an AudioBuffer to mono 16 kHz in one pass.
 * It avoids allocating full-length mono and filtered copies, which matters
 * on 8 GB devices when decoding long stereo recordings.
 */
export function resampleTo16k(
  buffer: AudioBuffer,
  options: ResampleOptions = {}
): Float32Array {
  const targetRate = 16000;
  const sourceRate = buffer.sampleRate;
  const sourceLength = buffer.length;
  if (!sourceLength || !buffer.numberOfChannels) return new Float32Array(0);

  const outputLength = Math.max(1, Math.floor(sourceLength * targetRate / sourceRate));
  const output = new Float32Array(outputLength);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index)
  );

  const alpha = sourceRate > targetRate
    ? (2 * Math.PI * targetRate * 0.45) /
      (sourceRate + 2 * Math.PI * targetRate * 0.45)
    : 1;

  let sourceIndex = -1;
  let filterState = 0;
  let currentFiltered = 0;

  const advanceTo = (targetIndex: number): number => {
    while (sourceIndex < targetIndex) {
      sourceIndex++;
      let mixed = 0;
      for (const channel of channels) mixed += channel[sourceIndex] / channels.length;
      filterState += alpha * (mixed - filterState);
      currentFiltered = filterState;
    }
    return currentFiltered;
  };

  const ratio = sourceRate / targetRate;
  for (let index = 0; index < outputLength; index++) {
    const position = index * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, sourceLength - 1);
    const fraction = position - left;
    const leftSample = advanceTo(left);
    const rightSample = advanceTo(right);
    output[index] = leftSample * (1 - fraction) + rightSample * fraction;
  }

  if (options.normalize) {
    let peak = 0;
    for (let index = 0; index < output.length; index++) {
      peak = Math.max(peak, Math.abs(output[index]));
    }
    // Cap gain to +12 dB so low-level room noise is not boosted excessively.
    if (peak > 1e-5) {
      const gain = Math.min(0.95 / peak, 3.981);
      for (let index = 0; index < output.length; index++) {
        output[index] = Math.max(-1, Math.min(1, output[index] * gain));
      }
    }
  }

  return output;
}

export function formatClock(seconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(seconds) ? seconds : 0));
  const hours = Math.floor(safe / 3600);
  const minutes = Math.floor((safe % 3600) / 60);
  const remainder = safe % 60;
  if (hours) {
    return String(hours).padStart(2, "0") + ":" +
      String(minutes).padStart(2, "0") + ":" + String(remainder).padStart(2, "0");
  }
  return String(minutes).padStart(2, "0") + ":" + String(remainder).padStart(2, "0");
}


export async function resampleTo16kAsync(
  buffer: AudioBuffer,
  options: ResampleOptions = {},
  onProgress?: (progress: number) => void
): Promise<Float32Array> {
  const targetRate = 16000;
  const sourceRate = buffer.sampleRate;
  const sourceLength = buffer.length;
  if (!sourceLength || !buffer.numberOfChannels) return new Float32Array(0);

  const outputLength = Math.max(1, Math.floor(sourceLength * targetRate / sourceRate));
  const output = new Float32Array(outputLength);
  const channels = Array.from(
    { length: buffer.numberOfChannels },
    (_, index) => buffer.getChannelData(index)
  );
  const alpha = sourceRate > targetRate
    ? (2 * Math.PI * targetRate * 0.45) /
      (sourceRate + 2 * Math.PI * targetRate * 0.45)
    : 1;

  let sourceIndex = -1;
  let filterState = 0;
  let currentFiltered = 0;
  const advanceTo = (targetIndex: number): number => {
    while (sourceIndex < targetIndex) {
      sourceIndex++;
      let mixed = 0;
      for (const channel of channels) mixed += channel[sourceIndex] / channels.length;
      filterState += alpha * (mixed - filterState);
      currentFiltered = filterState;
    }
    return currentFiltered;
  };

  const ratio = sourceRate / targetRate;
  const batchSize = targetRate; // Yield to the UI about once per audio second.
  for (let batchStart = 0; batchStart < outputLength; batchStart += batchSize) {
    const batchEnd = Math.min(outputLength, batchStart + batchSize);
    for (let index = batchStart; index < batchEnd; index++) {
      const position = index * ratio;
      const left = Math.floor(position);
      const right = Math.min(left + 1, sourceLength - 1);
      const fraction = position - left;
      const leftSample = advanceTo(left);
      const rightSample = advanceTo(right);
      output[index] = leftSample * (1 - fraction) + rightSample * fraction;
    }
    onProgress?.(Math.round(batchEnd / outputLength * 100));
    if (batchEnd < outputLength) {
      await new Promise<void>((resolve) => setTimeout(resolve, 0));
    }
  }

  if (options.normalize) {
    let peak = 0;
    for (let index = 0; index < output.length; index++) {
      peak = Math.max(peak, Math.abs(output[index]));
    }
    if (peak > 1e-5) {
      const gain = Math.min(0.95 / peak, 3.981);
      for (let start = 0; start < output.length; start += batchSize) {
        const end = Math.min(output.length, start + batchSize);
        for (let index = start; index < end; index++) {
          output[index] = Math.max(-1, Math.min(1, output[index] * gain));
        }
        if (end < output.length) await new Promise<void>((resolve) => setTimeout(resolve, 0));
      }
    }
  }

  return output;
}
