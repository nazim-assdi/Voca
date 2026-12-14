export type CaptureMode = "live" | "file";

export type RecordingState = "idle" | "connecting" | "recording" | "paused" | "processing";

export type TranscriptTab = "original" | "translated";

export interface SubtitleSegment {
  index: number;
  startSec: number;
  endSec: number;
  text: string;
  translatedText?: string;
}
