import type { SubtitleSegment } from "../types/transcript";

export const MAX_AUDIO_SIZE_BYTES = 42 * 1024 * 1024; // 42 MB

export const SUPPORTED_AUDIO_EXTENSIONS = [
  "mp3",
  "wav",
  "m4a",
  "webm",
  "ogg",
  "flac",
  "aac",
  "opus",
  "mp4",
];

export const ALL_TRANSLATION_LANGUAGES = [
  "Bengali",
  "English",
  "Arabic",
  "Hindi",
  "Urdu",
  "Spanish",
  "French",
  "German",
  "Japanese",
  "Korean",
  "Chinese (Simplified)",
  "Chinese (Traditional)",
  "Portuguese",
  "Russian",
  "Turkish",
  "Indonesian",
  "Malay",
  "Italian",
  "Vietnamese",
  "Thai",
  "Persian",
  "Tamil",
  "Telugu",
  "Marathi",
  "Punjabi",
  "Gujarati",
  "Dutch",
  "Polish",
  "Ukrainian",
  "Greek",
  "Swedish",
  "Norwegian",
  "Danish",
  "Finnish",
  "Czech",
  "Romanian",
  "Hungarian",
  "Hebrew",
  "Swahili",
  "Tagalog",
  "Nepali",
  "Sinhala",
  "Burmese",
  "Khmer",
];

export function formatDuration(totalSeconds: number): string {
  const safe = Math.max(0, Math.floor(Number.isFinite(totalSeconds) ? totalSeconds : 0));
  const hours = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;

  if (hours > 0) {
    return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
  }
  return `${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")}`;
}

export function formatSrtTimestamp(totalSeconds: number): string {
  const safeMs = Math.max(
    0,
    Math.round((Number.isFinite(totalSeconds) ? totalSeconds : 0) * 1000)
  );
  const hours = Math.floor(safeMs / 3600000);
  const mins = Math.floor((safeMs % 3600000) / 60000);
  const secs = Math.floor((safeMs % 60000) / 1000);
  const ms = safeMs % 1000;
  return `${String(hours).padStart(2, "0")}:${String(mins).padStart(2, "0")}:${String(secs).padStart(2, "0")},${String(ms).padStart(3, "0")}`;
}

export function countMultilingualWords(text: string): number {
  const trimmed = text.trim();
  if (!trimmed) return 0;

  const cjkRegex = /[\u4e00-\u9fff\u3040-\u309f\u30a0-\u30ff\uac00-\ud7af\u0e00-\u0e7f]/g;
  const cjkMatches = trimmed.match(cjkRegex) ?? [];
  const withoutCjk = trimmed.replace(cjkRegex, " ").trim();
  const nonCjkWords = withoutCjk ? withoutCjk.split(/\s+/).filter(Boolean).length : 0;

  return cjkMatches.length + nonCjkWords;
}

export function validateAudioFile(file: {
  name: string;
  size: number;
  type: string;
}): { valid: boolean; error?: string } {
  if (!file || !file.name) {
    return { valid: false, error: "Please select an audio file." };
  }
  if (file.size <= 0) {
    return { valid: false, error: "The selected file is empty." };
  }
  if (file.size > MAX_AUDIO_SIZE_BYTES) {
    return {
      valid: false,
      error: "Audio file exceeds the 42 MB limit.",
    };
  }

  const ext = file.name.split(".").pop()?.toLowerCase() ?? "";
  const hasSupportedExt = SUPPORTED_AUDIO_EXTENSIONS.includes(ext);
  const hasSupportedMime =
    file.type.startsWith("audio/") ||
    file.type === "video/webm" ||
    file.type === "video/mp4";

  if (!hasSupportedExt && !hasSupportedMime) {
    return {
      valid: false,
      error: `Unsupported format "${ext || file.type || "unknown"}". Use MP3, WAV, M4A, WEBM, OGG, FLAC, or MP4.`,
    };
  }

  return { valid: true };
}

export function mergeLiveTranscript(existing: string, incomingChunk: string): string {
  const cleanChunk = incomingChunk.trim();
  if (!cleanChunk) return existing;
  return existing.trim() ? `${existing.trim()} ${cleanChunk}` : cleanChunk;
}

export function appendLiveSegment(
  segments: SubtitleSegment[],
  incomingChunk: string,
  currentElapsedSec: number
): SubtitleSegment[] {
  const cleanChunk = incomingChunk.trim();
  if (!cleanChunk) return segments;

  const prev = segments[segments.length - 1];
  const startSec = prev ? prev.endSec : 0;
  const endSec = Math.max(startSec + 1.5, Number(currentElapsedSec.toFixed(2)));

  return [
    ...segments,
    {
      index: segments.length + 1,
      startSec,
      endSec,
      text: cleanChunk,
    },
  ];
}

function splitIntoSubtitleCaptions(text: string): string[] {
  const sentences = text
    .trim()
    .split(/\n+/)
    .flatMap((para) => {
      const clean = para.trim();
      if (!clean) return [];
      const parts = clean.match(/[^.!?。！？।]+[.!?。！？।]?/g) ?? [clean];
      return parts.map((s) => s.trim()).filter(Boolean);
    });

  const captions: string[] = [];
  for (const sentence of sentences) {
    const words = sentence.split(/\s+/).filter(Boolean);
    if (words.length <= 14 && sentence.length <= 84) {
      captions.push(sentence);
      continue;
    }

    if (words.length > 14) {
      for (let i = 0; i < words.length; i += 12) {
        captions.push(words.slice(i, i + 12).join(" "));
      }
    } else {
      for (let i = 0; i < sentence.length; i += 36) {
        captions.push(sentence.slice(i, i + 36));
      }
    }
  }
  return captions;
}

export function buildSrtSegments(
  text: string,
  totalDurationSeconds: number
): SubtitleSegment[] {
  const trimmed = text.trim();
  if (!trimmed) return [];

  const captions = splitIntoSubtitleCaptions(trimmed);
  if (captions.length === 0) return [];

  const effectiveDuration = Math.max(totalDurationSeconds, captions.length * 2.5);
  const totalWeight = captions.reduce((sum, line) => sum + line.length, 0) || 1;

  let cursor = 0;
  return captions.map((caption, idx) => {
    const durationShare = (caption.length / totalWeight) * effectiveDuration;
    const startSec = Number(cursor.toFixed(3));
    const endSec =
      idx === captions.length - 1
        ? Number(effectiveDuration.toFixed(3))
        : Number((cursor + durationShare).toFixed(3));
    cursor += durationShare;

    return {
      index: idx + 1,
      startSec,
      endSec: Math.max(endSec, startSec + 0.5),
      text: caption,
    };
  });
}

export function applySegmentTranslations(
  segments: SubtitleSegment[],
  translations: Array<{ index: number; translatedText: string }>
): SubtitleSegment[] {
  const byIndex = new Map<number, string>();
  for (const item of translations) {
    byIndex.set(item.index, item.translatedText.trim());
  }

  return segments.map((seg, idx) => ({
    ...seg,
    translatedText: byIndex.get(seg.index) ?? translations[idx]?.translatedText?.trim() ?? seg.text,
  }));
}

export function formatTimestampedTxtExport(
  segments: SubtitleSegment[],
  useTranslated: boolean
): string {
  if (segments.length === 0) return "";
  return (
    segments
      .map((seg) => {
        const line = useTranslated ? seg.translatedText || seg.text : seg.text;
        return `[${formatDuration(seg.startSec)}] ${line}`;
      })
      .join("\n") + "\n"
  );
}

export function formatSrtFromSegments(
  segments: SubtitleSegment[],
  useTranslated: boolean
): string {
  if (segments.length === 0) return "";
  return (
    segments
      .map((seg) => {
        const line = useTranslated ? seg.translatedText || seg.text : seg.text;
        return `${seg.index}\n${formatSrtTimestamp(seg.startSec)} --> ${formatSrtTimestamp(seg.endSec)}\n${line}`;
      })
      .join("\n\n") + "\n"
  );
}
