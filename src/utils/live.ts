import type { TranscriptSegment } from "../types";

export interface LiveWindowSettings {
  targetSeconds: number;
  overlapSeconds: number;
}

/**
 * Balanced mode emits fresh live text more frequently without making the
 * Whisper input so short that ordinary phrases lose useful context.
 * Accurate mode keeps a longer context window for difficult speech.
 */
export function getLiveWindowSettings(quality: "balanced" | "accurate"): LiveWindowSettings {
  return quality === "accurate"
    ? { targetSeconds: 6, overlapSeconds: 1 }
    : { targetSeconds: 3, overlapSeconds: 0.6 };
}

export interface LiveWindow {
  audio: Float32Array;
  remainingChunks: Float32Array[];
  remainingFrames: number;
  consumedFrames: number;
  overlapFrames: number;
}

/**
 * Copies only the next inference window and leaves the overlap queued.
 * It never concatenates the entire pending microphone backlog.
 */
export function takeLiveWindow(
  chunks: Float32Array[],
  availableFrames: number,
  sampleRate: number,
  targetSeconds: number,
  overlapSeconds: number,
  shouldFlush: boolean
): LiveWindow | null {
  if (
    !Number.isFinite(availableFrames) || availableFrames <= 0 ||
    !Number.isFinite(sampleRate) || sampleRate <= 0 ||
    !Number.isFinite(targetSeconds) || targetSeconds <= 0
  ) return null;

  const targetFrames = Math.max(1, Math.floor(sampleRate * targetSeconds));
  if (availableFrames < targetFrames && !shouldFlush) return null;

  const windowFrames = Math.min(availableFrames, targetFrames);
  const finalWindow = shouldFlush && availableFrames <= targetFrames;
  const desiredOverlap = finalWindow ? 0 : Math.max(0, Math.floor(sampleRate * overlapSeconds));
  const overlapFrames = Math.min(desiredOverlap, Math.floor(windowFrames / 5));
  const consumedFrames = Math.max(1, windowFrames - overlapFrames);

  const audio = new Float32Array(windowFrames);
  let copied = 0;
  for (const chunk of chunks) {
    if (copied >= windowFrames) break;
    const count = Math.min(chunk.length, windowFrames - copied);
    if (count > 0) {
      audio.set(chunk.subarray(0, count), copied);
      copied += count;
    }
  }

  if (copied !== windowFrames) {
    throw new Error("Live audio buffer length did not match the queued frame count.");
  }

  let toConsume = consumedFrames;
  const remainingChunks: Float32Array[] = [];
  for (const chunk of chunks) {
    if (toConsume >= chunk.length) {
      toConsume -= chunk.length;
      continue;
    }
    if (toConsume > 0) {
      remainingChunks.push(chunk.subarray(toConsume));
      toConsume = 0;
    } else if (chunk.length) {
      remainingChunks.push(chunk);
    }
  }

  return {
    audio,
    remainingChunks,
    remainingFrames: Math.max(0, availableFrames - consumedFrames),
    consumedFrames,
    overlapFrames
  };
}

/**
 * Retains a timestamped segment that crosses the rolling-window overlap
 * boundary, while dropping segments fully contained in the repeated audio.
 */
export function mapLiveWindowSegments(
  segments: TranscriptSegment[],
  windowStartSec: number,
  discardBeforeSec: number,
  firstId: number
): TranscriptSegment[] {
  const firstWindow = windowStartSec <= 0;
  return segments
    .filter((segment) =>
      Number.isFinite(segment.startSec) &&
      Number.isFinite(segment.endSec) &&
      (firstWindow || segment.endSec > discardBeforeSec)
    )
    .map((segment, index) => {
      const localStart = firstWindow
        ? Math.max(0, segment.startSec)
        : Math.max(discardBeforeSec, segment.startSec);
      const startSec = windowStartSec + localStart;
      const endSec = windowStartSec + Math.max(localStart + 0.12, segment.endSec);
      return {
        ...segment,
        id: firstId + index,
        startSec: Number(startSec.toFixed(2)),
        endSec: Number(endSec.toFixed(2))
      };
    });
}


interface TextToken {
  value: string;
  end: number;
}

function tokenizeSpeech(text: string): TextToken[] {
  const matches = text.matchAll(/[\p{L}\p{M}\p{N}]+(?:['’][\p{L}\p{M}\p{N}]+)*/gu);
  return Array.from(matches, (match) => ({
    value: match[0].normalize("NFKC").toLocaleLowerCase(),
    end: (match.index ?? 0) + match[0].length
  }));
}

/**
 * Trims exact repeated words at a rolling-window boundary. It only compares
 * the previous transcript suffix with the next segment prefix, so it does not
 * rewrite text elsewhere in the transcript.
 */
export function removeLiveTextOverlap(
  previous: TranscriptSegment[],
  incoming: TranscriptSegment[]
): TranscriptSegment[] {
  if (!incoming.length) return [];
  const previousTokens = tokenizeSpeech(previous.slice(-8).map((item) => item.text).join(" "));
  const segment = incoming[0];
  const tokens = tokenizeSpeech(segment.text);
  let overlap = 0;
  const maxOverlap = Math.min(20, previousTokens.length, tokens.length);

  for (let count = maxOverlap; count > 0; count--) {
    let matches = true;
    for (let index = 0; index < count; index++) {
      if (previousTokens[previousTokens.length - count + index].value !== tokens[index].value) {
        matches = false;
        break;
      }
    }
    if (matches) {
      overlap = count;
      break;
    }
  }

  let firstText = segment.text;
  if (overlap > 0) {
    firstText = firstText.slice(tokens[overlap - 1].end).replace(/^[\s,;:!?،؛।.…—–-]+/u, "");
  }

  const result = firstText.trim()
    ? [{ ...segment, text: firstText }, ...incoming.slice(1)]
    : incoming.slice(1);
  return result;
}

/** Wait for a useful audio batch while listening, but never discard a short final tail. */
export function shouldWaitForLiveWindow(
  availableFrames: number,
  sampleRate: number,
  shouldFlush: boolean
): boolean {
  if (!Number.isFinite(availableFrames) || availableFrames <= 0) return false;
  if (!Number.isFinite(sampleRate) || sampleRate <= 0) return false;
  return !shouldFlush && availableFrames < sampleRate * 0.8;
}
