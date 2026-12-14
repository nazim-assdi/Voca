export function resampleTo16k(buffer: AudioBuffer): Float32Array {
  const targetRate = 16000;
  const sourceRate = buffer.sampleRate;
  const length = buffer.length;
  const mono = new Float32Array(length);

  for (let channel = 0; channel < buffer.numberOfChannels; channel++) {
    const samples = buffer.getChannelData(channel);
    for (let i = 0; i < length; i++) mono[i] += samples[i] / buffer.numberOfChannels;
  }

  if (sourceRate === targetRate) return mono;

  // A light one-pole low-pass filter reduces aliasing before downsampling.
  const cutoff = targetRate * 0.45;
  const alpha = (2 * Math.PI * cutoff) / (sourceRate + 2 * Math.PI * cutoff);
  const filtered = new Float32Array(length);
  let previous = 0;
  for (let i = 0; i < length; i++) {
    previous += alpha * (mono[i] - previous);
    filtered[i] = previous;
  }

  const outputLength = Math.max(1, Math.floor(length * targetRate / sourceRate));
  const output = new Float32Array(outputLength);
  const ratio = sourceRate / targetRate;
  for (let i = 0; i < outputLength; i++) {
    const position = i * ratio;
    const left = Math.floor(position);
    const right = Math.min(left + 1, length - 1);
    const blend = position - left;
    output[i] = filtered[left] * (1 - blend) + filtered[right] * blend;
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
