export interface TranscriptSegment {
  id: number;
  startSec: number;
  endSec: number;
  text: string;
  estimated?: boolean;
}

export interface SavedSession {
  id: string;
  title: string;
  sourceFileName: string;
  language: string;
  createdAt: number;
  updatedAt: number;
  segments: TranscriptSegment[];
}

export type WorkerReply =
  | { type: "status"; message: string }
  | { type: "progress"; progress?: number; file?: string }
  | { type: "complete"; segments: TranscriptSegment[]; text: string }
  | { type: "error"; message: string };
