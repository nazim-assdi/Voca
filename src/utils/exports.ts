import type { TranscriptSegment } from "../types";
import { formatClock } from "./audio";

function srtTime(seconds: number, decimalSeparator: string): string {
  const total = Math.max(0, Math.round(seconds * 1000));
  const hours = Math.floor(total / 3600000);
  const minutes = Math.floor((total % 3600000) / 60000);
  const secs = Math.floor((total % 60000) / 1000);
  const millis = total % 1000;
  return String(hours).padStart(2, "0") + ":" +
    String(minutes).padStart(2, "0") + ":" +
    String(secs).padStart(2, "0") + decimalSeparator +
    String(millis).padStart(3, "0");
}

function nonEmpty(segments: TranscriptSegment[]): TranscriptSegment[] {
  return segments.filter((segment) => segment.text.trim());
}

export function formatTxt(segments: TranscriptSegment[]): string {
  return nonEmpty(segments)
    .map((segment) => "[" + formatClock(segment.startSec) + "] " + segment.text.trim())
    .join("\n") + "\n";
}

export function formatSrt(segments: TranscriptSegment[]): string {
  return nonEmpty(segments)
    .map((segment, index) => {
      const end = Math.max(segment.startSec + 0.12, segment.endSec);
      return (index + 1) + "\n" + srtTime(segment.startSec, ",") + " --> " +
        srtTime(end, ",") + "\n" + segment.text.trim();
    })
    .join("\n\n") + "\n";
}

export function formatVtt(segments: TranscriptSegment[]): string {
  const cues = nonEmpty(segments)
    .map((segment, index) => {
      const end = Math.max(segment.startSec + 0.12, segment.endSec);
      return (index + 1) + "\n" + srtTime(segment.startSec, ".") + " --> " +
        srtTime(end, ".") + "\n" + segment.text.trim();
    });
  return "WEBVTT\n\n" + cues.join("\n\n") + (cues.length ? "\n" : "");
}

export function formatJson(
  segments: TranscriptSegment[],
  metadata: { title?: string; language?: string; sourceFile?: string } = {}
): string {
  return JSON.stringify({
    application: "Voca",
    formatVersion: 1,
    exportedAt: new Date().toISOString(),
    ...metadata,
    segments: nonEmpty(segments)
  }, null, 2) + "\n";
}
