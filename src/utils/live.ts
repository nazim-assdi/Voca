import type { TranscriptSegment } from "../types";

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
