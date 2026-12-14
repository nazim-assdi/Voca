import type { TranscriptSegment } from "../types";
import { formatClock } from "./audio";

function srtTime(seconds: number): string {
  const total = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const secs = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return String(hours).padStart(2, "0") + ":" +
    String(minutes).padStart(2, "0") + ":" +
    String(secs).padStart(2, "0") + "," +
    String(millis).padStart(3, "0");
}

export function formatTxt(segments: TranscriptSegment[]): string {
  return segments
    .filter((segment) => segment.text.trim())
    .map((segment) => "[" + formatClock(segment.startSec) + "] " + segment.text.trim())
    .join("\n") + "\n";
}

export function formatSrt(segments: TranscriptSegment[]): string {
  return segments
    .filter((segment) => segment.text.trim())
    .map((segment, index) => {
      const end = Math.max(segment.startSec + 0.35, segment.endSec);
      return (index + 1) + "\n" + srtTime(segment.startSec) + " --> " +
        srtTime(end) + "\n" + segment.text.trim();
    })
    .join("\n\n") + "\n";
}
