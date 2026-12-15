import { env, pipeline } from "@huggingface/transformers";
import type { TranscriptSegment } from "../types";

type FileInput = {
  type: "transcribe";
  audio: Float32Array;
  language: string;
  wordTimestamps?: boolean;
};

type LiveInput = {
  type: "live-transcribe";
  audio: Float32Array;
  language: string;
  windowStartSec: number;
  discardBeforeSec: number;
  quality: "accurate" | "balanced";
};

type InputMessage = FileInput | LiveInput;

type OutputMessage =
  | { type: "status"; message: string }
  | { type: "progress"; progress?: number; file?: string }
  | { type: "complete"; segments: TranscriptSegment[]; text: string }
  | { type: "live-complete"; segments: TranscriptSegment[]; text: string; windowStartSec: number; discardBeforeSec: number }
  | { type: "error"; message: string }
  | { type: "live-error"; message: string };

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
let workQueue: Promise<void> = Promise.resolve();

async function getEngine(): Promise<WhisperEngine> {
  if (!enginePromise) {
    env.allowLocalModels = true;
    env.allowRemoteModels = false;
    env.localModelPath = "/models/";
    env.useBrowserCache = true;
    if (env.backends.onnx.wasm) {
      env.backends.onnx.wasm.wasmPaths = "/wasm/";
      const isolated = typeof crossOriginIsolated !== "undefined"
        && crossOriginIsolated
        && typeof SharedArrayBuffer !== "undefined";
      const logicalCores = typeof navigator !== "undefined" ? navigator.hardwareConcurrency || 2 : 2;
      const safeThreads = isolated ? Math.max(1, Math.min(4, logicalCores)) : 1;
      env.backends.onnx.wasm.numThreads = safeThreads;
      send({
        type: "status",
        message: isolated
          ? "Fast local CPU mode · " + safeThreads + " parallel threads"
          : "Compatible local CPU mode · single thread"
      });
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
    ).catch((reason) => {
      // A temporary model-load or WebAssembly failure must not poison retries.
      enginePromise = null;
      throw reason;
    });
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

function mapTimestampedChunks(chunks: WhisperChunk[], duration: number): TranscriptSegment[] {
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

async function handleMessage(message: InputMessage): Promise<void> {
  const isLive = message.type === "live-transcribe";
  try {
    const duration = message.audio.length / 16000;
    if (!Number.isFinite(duration) || duration <= 0) {
      throw new Error("The decoded audio is empty or has an invalid duration.");
    }

    send({ type: "status", message: isLive ? "Preparing live microphone audio…" : "Loading Whisper Tiny from local files…" });
    const engine = await getEngine();
    send({ type: "status", message: isLive ? "Transcribing live speech locally…" : "Transcribing with local CPU inference…" });

    const options: Record<string, unknown> = {
      sampling_rate: 16000,
      return_timestamps: !isLive && message.wordTimestamps ? "word" : true,
      chunk_length_s: 30,
      stride_length_s: 5,
      task: "transcribe",
      max_new_tokens: isLive ? (message.quality === "accurate" ? 192 : 128) : 256,
      num_beams: isLive ? (message.quality === "accurate" ? 2 : 1) : 2
    };
    if (message.language && message.language !== "auto") options.language = message.language;

    const output = await engine(message.audio, options);
    const fullText = (output.text ?? "").trim();
    const timed = mapTimestampedChunks(
      Array.isArray(output.chunks) ? output.chunks : [],
      duration
    );
    const segments = timed.length ? timed : estimateSegments(fullText, duration);

    if (isLive) {
      send({
        type: "live-complete",
        segments,
        text: fullText,
        windowStartSec: message.windowStartSec,
        discardBeforeSec: message.discardBeforeSec
      });
    } else {
      send({ type: "complete", segments, text: fullText });
    }
  } catch (reason) {
    const messageText = reason instanceof Error ? reason.message : String(reason);
    const messageOut = messageText.includes("Could not locate file") || messageText.includes("404")
      ? "Offline Whisper model files are incomplete. Rebuild Voca with npm run prepare:offline."
      : "Local transcription failed: " + messageText;
    send(isLive ? { type: "live-error", message: messageOut } : { type: "error", message: messageOut });
  }
}

self.onmessage = (event: MessageEvent<InputMessage>) => {
  const message = event.data;
  workQueue = workQueue.then(() => handleMessage(message)).catch((reason) => {
    const messageText = reason instanceof Error ? reason.message : String(reason);
    send({ type: "error", message: "Local transcription worker failed: " + messageText });
  });
};
