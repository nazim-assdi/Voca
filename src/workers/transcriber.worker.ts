import { env, pipeline } from "@huggingface/transformers";
import type { TranscriptSegment } from "../types";

type InputMessage = {
  type: "transcribe";
  audio: Float32Array;
  language: string;
  wordTimestamps?: boolean;
};

type OutputMessage =
  | { type: "status"; message: string }
  | { type: "progress"; progress?: number; file?: string }
  | { type: "complete"; segments: TranscriptSegment[]; text: string }
  | { type: "error"; message: string };

type WhisperChunk = {
  text?: string;
  timestamp?: [number | null, number | null];
};

type WhisperOutput = {
  text?: string;
  chunks?: WhisperChunk[];
};

const send = (message: OutputMessage) => self.postMessage(message);

type WhisperEngine = (
  audio: Float32Array,
  options: Record<string, unknown>
) => Promise<WhisperOutput>;

type PipelineFactory = (
  task: string,
  model: string,
  options: Record<string, unknown>
) => Promise<WhisperEngine>;

let enginePromise: Promise<WhisperEngine> | null = null;

async function getEngine(): Promise<WhisperEngine> {
  if (!enginePromise) {
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = "/models/";
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.wasmPaths = "/wasm/";
      env.backends.onnx.wasm.numThreads = 1;
    }

    const createPipeline = pipeline as unknown as PipelineFactory;
    enginePromise = createPipeline(
      "automatic-speech-recognition",
      "whisper-tiny",
      {
        device: "wasm",
        dtype: "q8",
        progress_callback: ((event: { progress?: number; file?: string }) => {
          send({
            type: "progress",
            progress: event.progress,
            file: event.file ? event.file.split("/").pop() : undefined
          });
        }) as unknown
      } as unknown as Record<string, unknown>
    );
  }
  return enginePromise;
}

function estimateSegments(text: string, duration: number): TranscriptSegment[] {
  const sentences = text.split(/(?<=[.!?।؟。！？])\s+|\n+/u).map((line) => line.trim()).filter(Boolean);
  const entries = sentences.length ? sentences : (text.trim() ? [text.trim()] : []);
  const weight = entries.reduce((sum, item) => sum + Math.max(1, item.length), 0) || 1;
  let cursor = 0;
  return entries.map((item, index) => {
    const end = index === entries.length - 1
      ? duration
      : cursor + Math.max(0.5, duration * item.length / weight);
    const segment = {
      id: index + 1,
      startSec: Number(cursor.toFixed(2)),
      endSec: Number(Math.min(duration, Math.max(cursor + 0.12, end)).toFixed(2)),
      text: item,
      estimated: true
    };
    cursor = segment.endSec;
    return segment;
  });
}

function mapTimestampedChunks(
  chunks: WhisperChunk[],
  duration: number
): TranscriptSegment[] {
  const nonEmpty = chunks.filter((chunk) => (chunk.text ?? "").trim());
  let cursor = 0;

  return nonEmpty.map((chunk, index) => {
    const text = (chunk.text ?? "").trim();
    const pair = chunk.timestamp;
    const hasStart = Array.isArray(pair) && typeof pair[0] === "number";
    const hasEnd = Array.isArray(pair) && typeof pair[1] === "number";

    const nextTimedStart = nonEmpty
      .slice(index + 1)
      .map((next) => next.timestamp?.[0])
      .find((value): value is number => typeof value === "number" && value > cursor);

    const proposedStart = hasStart ? pair[0] as number : cursor;
    const start = Math.min(duration, Math.max(cursor, proposedStart));
    const fallbackEnd = typeof nextTimedStart === "number"
      ? nextTimedStart
      : Math.min(duration, start + 2.5);
    const proposedEnd = hasEnd ? pair[1] as number : fallbackEnd;
    const end = Math.min(duration, Math.max(start + 0.12, proposedEnd));

    cursor = end;
    return {
      id: index + 1,
      startSec: Number(start.toFixed(2)),
      endSec: Number(end.toFixed(2)),
      text,
      estimated: !hasStart || !hasEnd
    };
  });
}

self.onmessage = async (event: MessageEvent<InputMessage>) => {
  if (event.data?.type !== "transcribe") return;
  try {
    const duration = event.data.audio.length / 16000;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("The decoded audio is empty or has an invalid duration.");
    }

    send({ type: "status", message: "Loading Whisper Tiny from local files…" });
    const engine = await getEngine();

    send({ type: "status", message: "Transcribing with local CPU inference…" });
    const options: Record<string, unknown> = {
      sampling_rate: 16000,
      return_timestamps: event.data.wordTimestamps ? "word" : true,
      chunk_length_s: 30,
      stride_length_s: 5,
      task: "transcribe",
      max_new_tokens: 256
    };
    if (event.data.language && event.data.language !== "auto") {
      options.language = event.data.language;
    }

    const output = await engine(event.data.audio, options);
    const fullText = (output.text ?? "").trim();
    const timed = mapTimestampedChunks(
      Array.isArray(output.chunks) ? output.chunks : [],
      duration
    );
    const segments = timed.length ? timed : estimateSegments(fullText, duration);

    send({ type: "complete", segments: segments, text: fullText });
  } catch (reason) {
    const message = reason instanceof Error ? reason.message : String(reason);
    send({
      type: "error",
      message: message.includes("Could not locate file") || message.includes("404")
        ? "Offline Whisper model files are incomplete. Rebuild Voca with npm run prepare:offline."
        : "Local transcription failed: " + message
    });
  }
};
