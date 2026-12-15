import { useEffect, useMemo, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import {
  ArrowLeft, AudioLines, Check, CheckCircle2, Copy, Download,
  FileAudio, FileJson, FileText, History, Languages, LoaderCircle,
  Mic, Moon, PhoneCall, PhoneOff, Search, ShieldCheck, Sun, Trash2, Upload, X
} from "lucide-react";
import type { SavedSession, TranscriptSegment, WorkerReply } from "./types";
import { formatClock, resampleTo16k, resampleTo16kAsync } from "./utils/audio";
import { formatJson, formatSrt, formatTxt, formatVtt } from "./utils/exports";
import { mapLiveWindowSegments, removeLiveTextOverlap, shouldWaitForLiveWindow, takeLiveWindow } from "./utils/live";
import { deleteSavedSession, listSavedSessions, saveSession } from "./utils/storage";

type Theme = "dark" | "light";
type AppScreen = "home" | "live" | "file" | "record" | "history";
type LiveWorkerReply = WorkerReply | {
  type: "live-complete";
  segments: TranscriptSegment[];
  text: string;
  windowStartSec: number;
  discardBeforeSec: number;
} | { type: "live-error"; message: string };

type LiveQuality = "accurate" | "balanced";

const MAX_AUDIO_BYTES = 150 * 1024 * 1024;
const MAX_RECORDING_SECONDS = 20 * 60;
const MAX_AUDIO_SECONDS = 20 * 60;

const LANGUAGES = [
  ["auto", "Auto-detect language"],
  ["afrikaans", "Afrikaans"], ["albanian", "Albanian"], ["amharic", "Amharic"],
  ["arabic", "Arabic"], ["armenian", "Armenian"], ["azerbaijani", "Azerbaijani"],
  ["basque", "Basque"], ["belarusian", "Belarusian"], ["bengali", "Bengali"],
  ["bosnian", "Bosnian"], ["bulgarian", "Bulgarian"], ["catalan", "Catalan"],
  ["chinese", "Chinese"], ["croatian", "Croatian"], ["czech", "Czech"],
  ["danish", "Danish"], ["dutch", "Dutch"], ["english", "English"],
  ["estonian", "Estonian"], ["finnish", "Finnish"], ["french", "French"],
  ["galician", "Galician"], ["georgian", "Georgian"], ["german", "German"],
  ["greek", "Greek"], ["gujarati", "Gujarati"], ["hebrew", "Hebrew"],
  ["hindi", "Hindi"], ["hungarian", "Hungarian"], ["icelandic", "Icelandic"],
  ["indonesian", "Indonesian"], ["italian", "Italian"], ["japanese", "Japanese"],
  ["javanese", "Javanese"], ["kannada", "Kannada"], ["kazakh", "Kazakh"],
  ["khmer", "Khmer"], ["korean", "Korean"], ["lao", "Lao"],
  ["latvian", "Latvian"], ["lithuanian", "Lithuanian"], ["luxembourgish", "Luxembourgish"],
  ["macedonian", "Macedonian"], ["malay", "Malay"], ["malayalam", "Malayalam"],
  ["marathi", "Marathi"], ["mongolian", "Mongolian"], ["nepali", "Nepali"],
  ["norwegian", "Norwegian"], ["persian", "Persian"], ["polish", "Polish"],
  ["portuguese", "Portuguese"], ["punjabi", "Punjabi"], ["romanian", "Romanian"],
  ["russian", "Russian"], ["serbian", "Serbian"], ["sindhi", "Sindhi"],
  ["sinhala", "Sinhala"], ["slovak", "Slovak"], ["slovenian", "Slovenian"],
  ["somali", "Somali"], ["spanish", "Spanish"], ["swahili", "Swahili"],
  ["swedish", "Swedish"], ["tagalog", "Tagalog"], ["tajik", "Tajik"],
  ["tamil", "Tamil"], ["telugu", "Telugu"], ["thai", "Thai"],
  ["turkish", "Turkish"], ["ukrainian", "Ukrainian"], ["urdu", "Urdu"],
  ["uzbek", "Uzbek"], ["vietnamese", "Vietnamese"], ["welsh", "Welsh"],
  ["yiddish", "Yiddish"], ["yoruba", "Yoruba"]
] as const;

const LANGUAGE_TAGS: Record<string, string> = {
  afrikaans: "af", albanian: "sq", amharic: "am", arabic: "ar",
  armenian: "hy", azerbaijani: "az", basque: "eu", belarusian: "be",
  bengali: "bn", bosnian: "bs", bulgarian: "bg", catalan: "ca",
  chinese: "zh", croatian: "hr", czech: "cs", danish: "da",
  dutch: "nl", english: "en", estonian: "et", finnish: "fi",
  french: "fr", galician: "gl", georgian: "ka", german: "de",
  greek: "el", gujarati: "gu", hebrew: "he", hindi: "hi",
  hungarian: "hu", icelandic: "is", indonesian: "id", italian: "it",
  japanese: "ja", javanese: "jv", kannada: "kn", kazakh: "kk",
  khmer: "km", korean: "ko", lao: "lo", latvian: "lv",
  lithuanian: "lt", luxembourgish: "lb", macedonian: "mk", malay: "ms",
  malayalam: "ml", marathi: "mr", mongolian: "mn", nepali: "ne",
  norwegian: "no", persian: "fa", polish: "pl", portuguese: "pt",
  punjabi: "pa", romanian: "ro", russian: "ru", serbian: "sr",
  sindhi: "sd", sinhala: "si", slovak: "sk", slovenian: "sl",
  somali: "so", spanish: "es", swahili: "sw", swedish: "sv",
  tagalog: "tl", tajik: "tg", tamil: "ta", telugu: "te",
  thai: "th", turkish: "tr", ukrainian: "uk", urdu: "ur",
  uzbek: "uz", vietnamese: "vi", welsh: "cy", yiddish: "yi",
  yoruba: "yo"
};

function getLanguageTag(language: string): string | undefined {
  return LANGUAGE_TAGS[language];
}

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function safeFileName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") || "voca-transcript";
}

function createId(): string {
  if (typeof crypto !== "undefined" && "randomUUID" in crypto) return crypto.randomUUID();
  return "voca-" + Date.now().toString(36) + "-" + Math.random().toString(36).slice(2, 10);
}

function saveFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type: type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1200);
}

async function copyTextToClipboard(value: string): Promise<void> {
  if (navigator.clipboard?.writeText) {
    try {
      await navigator.clipboard.writeText(value);
      return;
    } catch {
      // Try the local WebView fallback below.
    }
  }

  const textarea = document.createElement("textarea");
  textarea.value = value;
  textarea.setAttribute("readonly", "");
  textarea.style.position = "fixed";
  textarea.style.left = "-9999px";
  textarea.style.top = "0";
  document.body.appendChild(textarea);
  textarea.select();
  textarea.setSelectionRange(0, textarea.value.length);
  const copied = document.execCommand("copy");
  textarea.remove();
  if (!copied) throw new Error("Clipboard access was blocked. Export the TXT file instead.");
}

function inspectAudioDuration(file: File): Promise<number> {
  const url = URL.createObjectURL(file);
  const audio = document.createElement("audio");
  audio.preload = "metadata";
  return new Promise((resolve, reject) => {
    let timeout = 0;
    const cleanup = () => {
      window.clearTimeout(timeout);
      audio.onloadedmetadata = null;
      audio.onerror = null;
      audio.removeAttribute("src");
      audio.load();
      URL.revokeObjectURL(url);
    };
    timeout = window.setTimeout(() => {
      cleanup();
      reject(new Error("Audio metadata check timed out."));
    }, 15000);
    audio.onloadedmetadata = () => {
      const duration = audio.duration;
      cleanup();
      resolve(duration);
    };
    audio.onerror = () => {
      cleanup();
      reject(new Error("Could not inspect this audio file's duration."));
    };
    audio.src = url;
    audio.load();
  });
}

function mediaErrorName(reason: unknown): string {
  if (reason && typeof reason === "object" && "name" in reason) {
    return String((reason as { name?: unknown }).name || "Error");
  }
  return "Error";
}

function mediaErrorMessage(reason: unknown): string {
  const name = mediaErrorName(reason);
  const message = reason instanceof Error ? reason.message : String(reason || "");
  if (name === "NotAllowedError" || name === "SecurityError") {
    return "Microphone permission was denied. Open Android Settings → Apps → Voca → Permissions → Microphone, allow it, then reopen Voca.";
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return "No microphone was found on this device.";
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return "The microphone is busy or unavailable. Close other apps using the microphone and try again.";
  }
  if (message.toLowerCase().includes("timed out")) {
    return "The microphone permission request timed out. Check Voca's Microphone permission in Android Settings and try again.";
  }
  return message || "Microphone access failed.";
}

function getUserMediaWithTimeout(constraints: MediaStreamConstraints, timeoutMs = 20000): Promise<MediaStream> {
  const request = navigator.mediaDevices.getUserMedia(constraints);
  let didTimeout = false;
  let timer: number | undefined;
  const timeout = new Promise<MediaStream>((_resolve, reject) => {
    timer = window.setTimeout(() => {
      didTimeout = true;
      reject(new Error("Microphone permission request timed out."));
    }, timeoutMs);
  });

  return Promise.race([request, timeout]).catch((reason) => {
    if (didTimeout) {
      // A WebView permission prompt can resolve after our UI timeout. Never leave
      // that late microphone stream running in the background.
      void request.then((lateStream) => {
        lateStream.getTracks().forEach((track) => track.stop());
      }).catch(() => undefined);
    }
    throw reason;
  }).finally(() => {
    if (timer !== undefined) window.clearTimeout(timer);
  });
}

async function requestLiveMicrophone(): Promise<MediaStream> {
  try {
    return await getUserMediaWithTimeout({
      audio: {
        channelCount: { ideal: 1 },
        sampleRate: { ideal: 16000 },
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      }
    });
  } catch (reason) {
    const name = mediaErrorName(reason);
    // Some Android WebView audio devices reject individual constraints even
    // though they can provide a normal microphone stream.
    if (name !== "OverconstrainedError" && name !== "TypeError") {
      throw new Error(mediaErrorMessage(reason));
    }
  }

  try {
    return await getUserMediaWithTimeout({ audio: true });
  } catch (reason) {
    throw new Error(mediaErrorMessage(reason));
  }
}

export default function App() {
  const [screen, setScreen] = useState<AppScreen>("home");
  const [showTranslationInfo, setShowTranslationInfo] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem("voca_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const [engineReady, setEngineReady] = useState(false);
  const [engineChecking, setEngineChecking] = useState(true);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>("auto");
  const [normalizeAudio, setNormalizeAudio] = useState(true);
  const [wordTimestamps, setWordTimestamps] = useState(false);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [isRecordStarting, setIsRecordStarting] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isLiveTranscribing, setIsLiveTranscribing] = useState(false);
  const [isLiveStarting, setIsLiveStarting] = useState(false);
  const [isLiveFinishing, setIsLiveFinishing] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState(0);
  const [liveQuality, setLiveQuality] = useState<LiveQuality>("balanced");
  const [isWorking, setIsWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState("Ready for offline transcription");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [searchQuery, setSearchQuery] = useState("");
  const [savedSessions, setSavedSessions] = useState<SavedSession[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionCreatedAt, setSessionCreatedAt] = useState(0);
  const [sessionTitle, setSessionTitle] = useState("Untitled transcript");
  const [sourceFileName, setSourceFileName] = useState("");
  const [savedStatus, setSavedStatus] = useState("Local autosave enabled");

  const fileInputRef = useRef<HTMLInputElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  const audioRef = useRef<HTMLAudioElement>(null);
  const transcriptScrollRef = useRef<HTMLDivElement>(null);
  const shouldAutoScrollLiveRef = useRef(true);
  const workerRef = useRef<Worker | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);
  const micRequestRef = useRef(0);
  const micStartingRef = useRef(false);
  const jobRequestRef = useRef(0);
  const liveWorkerRef = useRef<Worker | null>(null);
  const liveAudioContextRef = useRef<AudioContext | null>(null);
  const liveProcessorRef = useRef<ScriptProcessorNode | null>(null);
  const liveSourceRef = useRef<MediaStreamAudioSourceNode | null>(null);
  const liveMuteRef = useRef<GainNode | null>(null);
  const liveStreamRef = useRef<MediaStream | null>(null);
  const liveTimerRef = useRef<number | null>(null);
  const liveChunksRef = useRef<Float32Array[]>([]);
  const livePendingFramesRef = useRef(0);
  const liveSampleRateRef = useRef(48000);
  const liveProcessedSecondsRef = useRef(0);
  const liveInFlightRef = useRef(false);
  const liveActiveRef = useRef(false);
  const liveStopRequestedRef = useRef(false);
  const liveStartTimestampRef = useRef(0);
  const liveSegmentIdRef = useRef(0);
  const liveCapturedFramesRef = useRef(0);
  const onlineRecognitionRef = useRef<any>(null);
  const onlineLiveRef = useRef(false);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try { localStorage.setItem("voca_theme", theme); } catch { /* storage is optional */ }
  }, [theme]);

  useEffect(() => {
    let active = true;
    Promise.all([
      fetch("/models/whisper-tiny/config.json", { method: "HEAD", cache: "no-store" }),
      fetch("/models/whisper-tiny/onnx/encoder_model_quantized.onnx", { method: "HEAD", cache: "no-store" }),
      fetch("/models/whisper-tiny/onnx/decoder_model_merged_quantized.onnx", { method: "HEAD", cache: "no-store" })
    ]).then((responses) => {
      if (active) setEngineReady(responses.every((response) => response.ok));
    }).catch(() => {
      if (active) setEngineReady(false);
    }).finally(() => {
      if (active) setEngineChecking(false);
    });

    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
    return () => { active = false; };
  }, []);

  useEffect(() => {
    let active = true;
    listSavedSessions().then((sessions) => {
      if (active) setSavedSessions(sessions);
    }).catch(() => {
      if (active) setSavedStatus("Local autosave unavailable");
    });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (!selectedFile) {
      setFileUrl(null);
      return;
    }
    const url = URL.createObjectURL(selectedFile);
    setFileUrl(url);
    return () => URL.revokeObjectURL(url);
  }, [selectedFile]);

  useEffect(() => {
    if (!sessionId || !segments.length) return;
    const timer = window.setTimeout(() => {
      const now = Date.now();
      const session: SavedSession = {
        id: sessionId,
        title: sessionTitle.trim() || "Untitled transcript",
        sourceFileName: sourceFileName,
        language: language,
        createdAt: sessionCreatedAt || now,
        updatedAt: now,
        segments: segments
      };
      saveSession(session).then(async () => {
        setSavedStatus("Saved on this device");
        setSavedSessions(await listSavedSessions());
      }).catch(() => setSavedStatus("Autosave failed · check device storage"));
    }, 450);
    return () => window.clearTimeout(timer);
  }, [sessionId, sessionCreatedAt, sessionTitle, selectedFile, sourceFileName, language, segments]);

  useEffect(() => {
    return () => {
      // Invalidate pending getUserMedia, AudioContext resume and file decode work.
      micRequestRef.current += 1;
      jobRequestRef.current += 1;
      micStartingRef.current = false;
      workerRef.current?.terminate();
      liveWorkerRef.current?.terminate();
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      liveStreamRef.current?.getTracks().forEach((track) => track.stop());
      if (liveProcessorRef.current) {
        liveProcessorRef.current.onaudioprocess = null;
        liveProcessorRef.current.disconnect();
      }
      liveSourceRef.current?.disconnect();
      liveMuteRef.current?.disconnect();
      if (liveAudioContextRef.current && liveAudioContextRef.current.state !== "closed") {
        void liveAudioContextRef.current.close().catch(() => undefined);
      }
      if (recorderRef.current) {
        recorderRef.current.ondataavailable = null;
        recorderRef.current.onstop = null;
        if (recorderRef.current.state !== "inactive") recorderRef.current.stop();
      }
    };
  }, []);

  const wordCount = useMemo(
    () => segments.reduce((count, item) => count + (item.text.trim().match(/\S+/g) ?? []).length, 0),
    [segments]
  );
  const totalDuration = segments.length ? segments[segments.length - 1].endSec : 0;
  useEffect(() => {
    const container = transcriptScrollRef.current;
    if (isLiveTranscribing && container && shouldAutoScrollLiveRef.current) {
      container.scrollTop = container.scrollHeight;
    }
  }, [segments, isLiveTranscribing]);

  const visibleSegments = useMemo(() => {
    const query = searchQuery.trim().toLocaleLowerCase();
    return segments.map((segment, index) => ({ segment, index }))
      .filter(({ segment }) => !query || segment.text.toLocaleLowerCase().includes(query));
  }, [segments, searchQuery]);

  useEffect(() => {
    const handleShortcut = (event: KeyboardEvent) => {
      const modifier = event.ctrlKey || event.metaKey;
      if (modifier && event.key.toLowerCase() === "f" && segments.length) {
        event.preventDefault();
        searchInputRef.current?.focus();
      } else if (modifier && event.key === "Enter" && selectedFile && !isWorking) {
        event.preventDefault();
        void transcribe();
      } else if (event.key === "Escape" && searchQuery) {
        setSearchQuery("");
        searchInputRef.current?.blur();
      }
    };
    window.addEventListener("keydown", handleShortcut);
    return () => window.removeEventListener("keydown", handleShortcut);
  }, [segments.length, selectedFile, isWorking, searchQuery, language, wordTimestamps, normalizeAudio]);

  function acceptFile(file?: File) {
    if (!file) return;
    if (isWorking || isRecording || isLiveTranscribing || liveStopRequestedRef.current || micStartingRef.current) {
      setError("Stop the current recording or transcription before choosing another file.");
      return;
    }
    setError(null);
    if (file.size <= 0) {
      setError("This file is empty. Choose another audio recording.");
      return;
    }
    if (file.size > MAX_AUDIO_BYTES) {
      setError("This file is larger than 150 MB. Choose a smaller recording for reliable processing.");
      return;
    }
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|aac|ogg|oga|flac|webm|opus)$/i.test(file.name)) {
      setError("Choose an audio file such as MP3, WAV, M4A, OGG, FLAC or WEBM.");
      return;
    }
    setSelectedFile(file);
    setScreen("file");
    setShowTranslationInfo(false);
    setCopied(false);
    setSegments([]);
    setSessionId(null);
    setSessionCreatedAt(0);
    setSessionTitle(safeFileName(file.name));
    setSourceFileName(file.name);
    setSearchQuery("");
    setPhase("Audio ready");
    setProgress(0);
  }

  async function startRecording() {
    setScreen("record");
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording is not available in this browser. Use the audio file option instead.");
      return;
    }
    if (micStartingRef.current || isRecording || isWorking || isLiveTranscribing) return;
    micStartingRef.current = true;
    setIsRecordStarting(true);
    const requestId = ++micRequestRef.current;
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      if (requestId !== micRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }
      streamRef.current = stream;
      const mimeCandidates = ["audio/webm;codecs=opus", "audio/mp4", "audio/ogg;codecs=opus", "audio/webm"];
      const mimeType = mimeCandidates.find((candidate) => MediaRecorder.isTypeSupported(candidate));
      const recorder = mimeType
        ? new MediaRecorder(stream, { mimeType: mimeType })
        : new MediaRecorder(stream);
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size) {
          const extension = blob.type.includes("mp4") ? "m4a" : blob.type.includes("ogg") ? "ogg" : "webm";
          const file = new File([blob], "Voca-recording-" + new Date().toISOString().replace(/[:.]/g, "-") + "." + extension, { type: blob.type });
          setSelectedFile(file);
          setScreen("file");
          setSegments([]);
          setSessionId(null);
          setSessionCreatedAt(0);
          setSessionTitle(safeFileName(file.name));
          setSourceFileName(file.name);
          setPhase("Recording ready to transcribe");
        }
        stream.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        recorderRef.current = null;
        setIsRecording(false);
        if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
      };
      recorder.start(1000);
      recorderRef.current = recorder;
      recordStartRef.current = Date.now();
      setRecordSeconds(0);
      setIsRecording(true);
      recordTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - recordStartRef.current) / 1000);
        setRecordSeconds(elapsed);
        if (elapsed >= MAX_RECORDING_SECONDS) {
          setError("The 20-minute recording limit was reached. This limit protects memory on smaller devices.");
          const activeRecorder = recorderRef.current;
          if (activeRecorder && activeRecorder.state !== "inactive") activeRecorder.stop();
        }
      }, 250);
    } catch (reason) {
      if (requestId === micRequestRef.current) {
        streamRef.current?.getTracks().forEach((track) => track.stop());
        streamRef.current = null;
        if (recorderRef.current && recorderRef.current.state !== "inactive") {
          recorderRef.current.onstop = null;
          recorderRef.current.stop();
        }
        recorderRef.current = null;
        setIsRecording(false);
        if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
        recordTimerRef.current = null;
        const message = reason instanceof Error ? reason.message : "Microphone access failed.";
        setError("Could not start recording: " + message);
      }
    } finally {
      if (requestId === micRequestRef.current) {
        micStartingRef.current = false;
        setIsRecordStarting(false);
      }
    }
  }

  function cancelRecordingStart() {
    if (!micStartingRef.current || isRecording) return;
    micRequestRef.current += 1;
    micStartingRef.current = false;
    setIsRecordStarting(false);
    setError(null);
    setPhase("Recording start cancelled");
    setScreen("home");
  }

  function releaseLiveInput() {
    if (liveProcessorRef.current) {
      liveProcessorRef.current.onaudioprocess = null;
      liveProcessorRef.current.disconnect();
      liveProcessorRef.current = null;
    }
    liveSourceRef.current?.disconnect();
    liveSourceRef.current = null;
    liveMuteRef.current?.disconnect();
    liveMuteRef.current = null;
    liveStreamRef.current?.getTracks().forEach((track) => track.stop());
    liveStreamRef.current = null;
  }

  function finishLiveTranscription() {
    if (liveInFlightRef.current || livePendingFramesRef.current > 0) return;
    liveStopRequestedRef.current = false;
    liveActiveRef.current = false;
    liveWorkerRef.current?.terminate();
    liveWorkerRef.current = null;
    if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
    liveTimerRef.current = null;
    if (liveAudioContextRef.current && liveAudioContextRef.current.state !== "closed") {
      void liveAudioContextRef.current.close().catch(() => undefined);
    }
    liveAudioContextRef.current = null;
    setIsLiveTranscribing(false);
    setIsLiveStarting(false);
    setIsLiveFinishing(false);
    if (liveSegmentIdRef.current > 0) {
      setPhase("Live transcription complete · saved locally");
      setSavedStatus("Saving on this device…");
    } else {
      setPhase("No speech was detected");
      setError("No speech was detected. Try speaking closer to the microphone.");
    }
  }

  function processLivePending(forceFlush = false) {
    const worker = liveWorkerRef.current;
    const audioContext = liveAudioContextRef.current;
    if (liveInFlightRef.current || !worker || !audioContext) return;
    if (!liveActiveRef.current && !liveStopRequestedRef.current) return;

    const sampleRate = liveSampleRateRef.current;
    const availableFrames = livePendingFramesRef.current;
    const shouldFlush = forceFlush || liveStopRequestedRef.current;
    // During normal capture, wait for a useful speech window. On Stop,
    // still transcribe every remaining sample, even a final short phrase.
    if (availableFrames <= 0) {
      if (shouldFlush) finishLiveTranscription();
      return;
    }
    if (shouldWaitForLiveWindow(availableFrames, sampleRate, shouldFlush)) return;

    const overlapSeconds = liveQuality === "accurate" ? 1 : 0.75;
    let liveWindow: ReturnType<typeof takeLiveWindow> = null;
    try {
      liveWindow = takeLiveWindow(
        liveChunksRef.current,
        availableFrames,
        sampleRate,
        liveQuality === "accurate" ? 6 : 4,
        overlapSeconds,
        shouldFlush
      );
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Live audio buffer is invalid.");
      discardActiveLiveTranscription();
      return;
    }
    if (!liveWindow) return;

    const windowAudio = liveWindow.audio;
    liveChunksRef.current = liveWindow.remainingChunks;
    livePendingFramesRef.current = liveWindow.remainingFrames;
    const windowStartSec = liveProcessedSecondsRef.current;
    liveProcessedSecondsRef.current += liveWindow.consumedFrames / sampleRate;
    const discardBeforeSec = windowStartSec > 0 ? liveWindow.overlapFrames / sampleRate : 0;

    try {
      const buffer = audioContext.createBuffer(1, windowAudio.length, sampleRate);
      buffer.getChannelData(0).set(windowAudio);
      const samples = resampleTo16k(buffer, { normalize: true });
      if (!samples.length) {
        if (liveStopRequestedRef.current) {
          liveChunksRef.current = [];
          livePendingFramesRef.current = 0;
          finishLiveTranscription();
        }
        return;
      }
      liveInFlightRef.current = true;
      setPhase(liveStopRequestedRef.current ? "Finishing the last words…" : "Transcribing live speech locally…");
      worker.postMessage({
        type: "live-transcribe",
        audio: samples,
        language,
        quality: liveQuality,
        windowStartSec,
        discardBeforeSec
      }, [samples.buffer as ArrayBuffer]);
    } catch (reason) {
      liveInFlightRef.current = false;
      const message = reason instanceof Error ? reason.message : "Could not prepare the microphone audio.";
      setError(message);
      discardActiveLiveTranscription();
    }
  }

  function stopLiveTranscription() {
    if (liveStopRequestedRef.current) {
      forceFinishLiveTranscription();
      return;
    }
    if (onlineLiveRef.current && onlineRecognitionRef.current) {
      liveActiveRef.current = false;
      liveStopRequestedRef.current = true;
      setIsLiveFinishing(true);
      setPhase("Finishing online transcription…");
      try { onlineRecognitionRef.current.stop(); } catch { /* already stopped */ }
      return;
    }
    if (!liveActiveRef.current) return;
    liveActiveRef.current = false;
    liveStopRequestedRef.current = true;
    setIsLiveFinishing(true);
    releaseLiveInput();
    if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
    liveTimerRef.current = null;
    setPhase("Finishing the last words…");
    processLivePending(true);
  }

  // A second tap on End force-closes a stalled native/WebView inference while
  // keeping every transcript segment already received from Whisper.
  function forceFinishLiveTranscription() {
    if (onlineRecognitionRef.current) {
      try { onlineRecognitionRef.current.abort(); } catch { /* already stopped */ }
      onlineRecognitionRef.current = null;
    }
    onlineLiveRef.current = false;
    liveActiveRef.current = false;
    liveStopRequestedRef.current = false;
    liveInFlightRef.current = false;
    liveChunksRef.current = [];
    livePendingFramesRef.current = 0;
    liveWorkerRef.current?.terminate();
    liveWorkerRef.current = null;
    releaseLiveInput();
    if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
    liveTimerRef.current = null;
    if (liveAudioContextRef.current && liveAudioContextRef.current.state !== "closed") {
      void liveAudioContextRef.current.close().catch(() => undefined);
    }
    liveAudioContextRef.current = null;
    setIsLiveStarting(false);
    setIsLiveTranscribing(false);
    setIsLiveFinishing(false);
    setPhase("Live session stopped · partial transcript kept");
  }

  function discardActiveLiveTranscription() {
    if (onlineRecognitionRef.current) {
      try { onlineRecognitionRef.current.abort(); } catch { /* already stopped */ }
      onlineRecognitionRef.current = null;
    }
    onlineLiveRef.current = false;
    micRequestRef.current += 1;
    micStartingRef.current = false;
    setIsLiveStarting(false);
    liveActiveRef.current = false;
    liveStopRequestedRef.current = false;
    liveInFlightRef.current = false;
    liveChunksRef.current = [];
    livePendingFramesRef.current = 0;
    liveWorkerRef.current?.terminate();
    liveWorkerRef.current = null;
    releaseLiveInput();
    if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
    liveTimerRef.current = null;
    if (liveAudioContextRef.current && liveAudioContextRef.current.state !== "closed") {
      void liveAudioContextRef.current.close().catch(() => undefined);
    }
    liveAudioContextRef.current = null;
    setIsLiveTranscribing(false);
    setIsLiveFinishing(false);
    setLiveElapsed(0);
  }

  function cancelLiveStart() {
    if (onlineLiveRef.current && onlineRecognitionRef.current) {
      onlineLiveRef.current = false;
      liveActiveRef.current = false;
      try { onlineRecognitionRef.current.abort(); } catch { /* already stopped */ }
      onlineRecognitionRef.current = null;
      setIsLiveStarting(false);
      setIsLiveTranscribing(false);
      setIsLiveFinishing(false);
      setError(null);
      setPhase("Live start cancelled");
      setScreen("home");
      return;
    }
    if (!isLiveStarting || liveActiveRef.current) return;
    micRequestRef.current += 1;
    micStartingRef.current = false;
    setIsLiveStarting(false);
    setIsLiveFinishing(false);
    setError(null);
    setPhase("Live start cancelled");
    setScreen("home");
  }

  function startOnlineLiveTranscription(): boolean {
    const speechWindow = window as Window & { SpeechRecognition?: any; webkitSpeechRecognition?: any };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) return false;

    try {
      const recognition = new Recognition();
      onlineRecognitionRef.current = recognition;
      onlineLiveRef.current = true;
      liveActiveRef.current = true;
      liveStopRequestedRef.current = false;
      liveStartTimestampRef.current = Date.now();
      liveSegmentIdRef.current = 0;
      recognition.continuous = true;
      recognition.interimResults = true;
      recognition.maxAlternatives = 1;
      const languageTag = getLanguageTag(language);
      const regionalTags: Record<string, string> = { bn: "bn-BD", ar: "ar-SA", en: "en-US", hi: "hi-IN", ur: "ur-PK" };
      recognition.lang = languageTag ? (regionalTags[languageTag] || languageTag) : (navigator.language || "en-US");
      recognition.onstart = () => {
        setIsLiveStarting(false);
        setIsLiveTranscribing(true);
        setPhase("Online transcription · listening");
      };
      recognition.onresult = (event: any) => {
        const next: TranscriptSegment[] = [];
        let cursor = 0;
        for (let i = 0; i < event.results.length; i += 1) {
          const result = event.results[i];
          const text = String(result?.[0]?.transcript || "").trim();
          if (!text) continue;
          const duration = Math.max(1, text.split(/\s+/u).length * 0.38);
          next.push({
            id: next.length + 1,
            startSec: Number(cursor.toFixed(2)),
            endSec: Number((cursor + duration).toFixed(2)),
            text: text + (result.isFinal ? "" : " …"),
            estimated: true
          });
          cursor += duration;
        }
        setSegments(next);
        liveSegmentIdRef.current = next.length;
        const elapsed = Math.floor((Date.now() - liveStartTimestampRef.current) / 1000);
        setLiveElapsed(elapsed);
        setPhase("Online transcription · " + formatClock(elapsed));
      };
      recognition.onerror = (event: any) => {
        const code = String(event?.error || "unknown");
        if (code === "no-speech" || code === "aborted") return;
        setError(code === "not-allowed" || code === "service-not-allowed"
          ? "Microphone permission or online speech service was blocked. Allow microphone access and use Chrome with internet."
          : "Online speech recognition error: " + code);
      };
      recognition.onend = () => {
        onlineLiveRef.current = false;
        onlineRecognitionRef.current = null;
        liveActiveRef.current = false;
        liveStopRequestedRef.current = false;
        setIsLiveStarting(false);
        setIsLiveTranscribing(false);
        setIsLiveFinishing(false);
        setPhase(liveSegmentIdRef.current ? "Online transcription complete · saved locally" : "Online transcription ended");
        if (!liveSegmentIdRef.current) setError((current) => current || "No speech was recognized. Check your internet connection and microphone.");
      };
      setIsLiveStarting(true);
      setIsLiveFinishing(false);
      setScreen("live");
      setError(null);
      setShowTranslationInfo(false);
      shouldAutoScrollLiveRef.current = true;
      setSelectedFile(null);
      setSegments([]);
      setSessionId(createId());
      setSessionCreatedAt(Date.now());
      setSessionTitle("Live online transcript");
      setSourceFileName("Live microphone · online");
      setSearchQuery("");
      setLiveElapsed(0);
      setProgress(0);
      setSavedStatus("Transcript autosaves on this device");
      recognition.start();
      return true;
    } catch (reason) {
      onlineLiveRef.current = false;
      onlineRecognitionRef.current = null;
      liveActiveRef.current = false;
      setIsLiveStarting(false);
      setError("Could not start online speech recognition: " + (reason instanceof Error ? reason.message : String(reason)));
      return true;
    }
  }

  async function startLiveTranscription() {
    if (liveActiveRef.current || liveStopRequestedRef.current || isWorking || isRecording || micStartingRef.current) return;
    // Android WebViews and installed Android PWAs both use the bundled local
    // Whisper engine; browser SpeechRecognition is not dependable there.
    const isAndroidRuntime = /Android/i.test(navigator.userAgent) ||
      (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android");
    if (!isAndroidRuntime && startOnlineLiveTranscription()) return;
    if (onlineLiveRef.current) return;
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Live microphone access is unavailable. Allow microphone access or use the audio file option.");
      return;
    }

    setError(null);
    setScreen("live");
    setShowTranslationInfo(false);
    setIsLiveFinishing(false);
    setPhase(isAndroidRuntime ? "Android · local Whisper · preparing microphone" : "Preparing local Whisper microphone");
    micStartingRef.current = true;
    setIsLiveStarting(true);
    shouldAutoScrollLiveRef.current = true;
    const requestId = ++micRequestRef.current;
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let worker: Worker | null = null;
    let audioResumePromise: Promise<void> | null = null;

    try {
      // Create and resume AudioContext synchronously from the Live button tap.
      // Creating it only after awaiting getUserMedia can lose Android's user
      // activation and leave ScriptProcessor callbacks permanently suspended.
      try {
        audioContext = new AudioContext({ sampleRate: 16000 });
      } catch {
        audioContext = new AudioContext();
      }
      audioResumePromise = audioContext.resume().catch(() => undefined);

      stream = await requestLiveMicrophone();
      if (requestId !== micRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => undefined);
        return;
      }
      const audioTracks = stream.getAudioTracks();
      if (!audioTracks.length) throw new Error("Android did not provide an audio microphone track.");
      audioTracks.forEach((track) => { track.enabled = true; });

      await audioResumePromise;
      if (audioContext.state !== "running") await audioContext.resume();
      if (audioContext.state !== "running") {
        throw new Error("The audio engine stayed suspended. Tap Live again and allow microphone access.");
      }
      if (requestId !== micRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        await audioContext.close().catch(() => undefined);
        return;
      }

      worker = new Worker(new URL("./workers/transcriber.worker.ts", import.meta.url), { type: "module" });
      liveWorkerRef.current = worker;
      liveAudioContextRef.current = audioContext;
      liveStreamRef.current = stream;
      liveSampleRateRef.current = audioContext.sampleRate;
      liveChunksRef.current = [];
      livePendingFramesRef.current = 0;
      liveProcessedSecondsRef.current = 0;
      liveInFlightRef.current = false;
      liveSegmentIdRef.current = 0;
      liveCapturedFramesRef.current = 0;
      liveStopRequestedRef.current = false;
      liveActiveRef.current = true;
      liveStartTimestampRef.current = Date.now();

      const now = Date.now();
      setSelectedFile(null);
      setSegments([]);
      setSessionId(createId());
      setSessionCreatedAt(now);
      setSessionTitle("Live transcript");
      setSourceFileName("Live microphone");
      setSearchQuery("");
      setLiveElapsed(0);
      setProgress(0);
      setPhase("Connecting microphone and local Whisper…");
      setSavedStatus("Live transcript autosaves on this device");

      worker.onmessage = (event: MessageEvent<LiveWorkerReply>) => {
        const message = event.data;
        if (message.type === "status") {
          setPhase(message.message);
        } else if (message.type === "progress") {
          if (message.file) setPhase("Loading local Whisper · " + message.file);
        } else if (message.type === "live-complete") {
          liveInFlightRef.current = false;
          const mapped = mapLiveWindowSegments(
            message.segments,
            message.windowStartSec,
            message.discardBeforeSec,
            liveSegmentIdRef.current + 1
          );
          if (mapped.length) {
            liveSegmentIdRef.current = mapped[mapped.length - 1].id;
            setSegments((current) => [
              ...current,
              ...removeLiveTextOverlap(current, mapped)
            ]);
          }
          if (liveStopRequestedRef.current) {
            setPhase("Finishing the last words…");
            processLivePending(true);
          } else {
            setPhase("Listening · " + formatClock(Math.floor((Date.now() - liveStartTimestampRef.current) / 1000)));
            processLivePending(false);
          }
        } else if (message.type === "live-error" || message.type === "error") {
          setError(message.message);
          liveInFlightRef.current = false;
          discardActiveLiveTranscription();
          setPhase("Live transcription stopped");
        } else if (message.type === "complete") {
          setError("The live transcription worker returned an unexpected response.");
          discardActiveLiveTranscription();
        }
      };
      worker.onerror = (event) => {
        setError(event.message || "The local live transcription engine stopped unexpectedly.");
        discardActiveLiveTranscription();
        setPhase("Live transcription stopped");
      };

      const source = audioContext.createMediaStreamSource(stream);
      const processor = audioContext.createScriptProcessor(4096, 1, 1);
      const mute = audioContext.createGain();
      mute.gain.value = 0;
      liveSourceRef.current = source;
      liveProcessorRef.current = processor;
      liveMuteRef.current = mute;

      processor.onaudioprocess = (event) => {
        if (!liveActiveRef.current) return;
        const input = event.inputBuffer.getChannelData(0);
        const copy = new Float32Array(input.length);
        copy.set(input);
        liveCapturedFramesRef.current += input.length;
        liveChunksRef.current.push(copy);
        livePendingFramesRef.current += copy.length;

        const elapsed = Math.floor((Date.now() - liveStartTimestampRef.current) / 1000);
        setLiveElapsed(elapsed);
        if (elapsed >= MAX_RECORDING_SECONDS) {
          setError("The 20-minute live transcription limit was reached.");
          stopLiveTranscription();
          return;
        }
        processLivePending(false);
      };

      source.connect(processor);
      processor.connect(mute);
      mute.connect(audioContext.destination);
      setIsLiveTranscribing(true);
      setPhase("Listening · speak naturally");

      liveTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - liveStartTimestampRef.current) / 1000);
        setLiveElapsed(elapsed);
        if (liveCapturedFramesRef.current === 0 && elapsed >= 8 && liveActiveRef.current) {
          setError("Microphone opened but Android is sending no audio. Allow Voca → Permissions → Microphone, close other microphone apps, and try again.");
          discardActiveLiveTranscription();
          return;
        }
        if (elapsed >= MAX_RECORDING_SECONDS && liveActiveRef.current) {
          setError("The 20-minute live transcription limit was reached.");
          stopLiveTranscription();
        }
      }, 500);
    } catch (reason) {
      stream?.getTracks().forEach((track) => track.stop());
      if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => undefined);
      worker?.terminate();
      if (requestId === micRequestRef.current) {
        releaseLiveInput();
        if (liveWorkerRef.current === worker) liveWorkerRef.current = null;
        if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
        liveTimerRef.current = null;
        liveChunksRef.current = [];
        livePendingFramesRef.current = 0;
        liveInFlightRef.current = false;
        liveAudioContextRef.current = null;
        liveStreamRef.current = null;
        liveActiveRef.current = false;
        liveStopRequestedRef.current = false;
        setIsLiveTranscribing(false);
        const message = reason instanceof Error ? reason.message : "Could not start live transcription.";
        setError("Live transcription could not start: " + message);
      }
    } finally {
      if (requestId === micRequestRef.current) {
        micStartingRef.current = false;
        setIsLiveStarting(false);
      }
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function cancelJob() {
    jobRequestRef.current += 1;
    workerRef.current?.terminate();
    workerRef.current = null;
    setIsWorking(false);
    setProgress(0);
    setPhase("Transcription cancelled");
  }

  async function transcribe() {
    if (!selectedFile || isWorking || isLiveTranscribing || liveStopRequestedRef.current) return;
    setScreen("file");
    setShowTranslationInfo(false);
    const jobId = ++jobRequestRef.current;
    const isCurrentJob = () => jobRequestRef.current === jobId;
    setError(null);
    setSegments([]);
    setSearchQuery("");
    setProgress(0);
    setIsWorking(true);
    setPhase("Checking audio duration…");

    let audioContext: AudioContext | null = null;
    try {
      try {
        const metadataDuration = await inspectAudioDuration(selectedFile);
        if (!isCurrentJob()) return;
        if (Number.isFinite(metadataDuration) && metadataDuration > MAX_AUDIO_SECONDS) {
          throw new Error("This recording is longer than 20 minutes. Split it into shorter files to protect memory on this device.");
        }
      } catch (metadataError) {
        if (metadataError instanceof Error && metadataError.message.includes("longer than 20 minutes")) {
          throw metadataError;
        }
        // Some browsers cannot inspect metadata for every codec; decodeAudioData below remains the fallback.
      }

      setPhase("Decoding and preparing audio…");
      audioContext = new AudioContext();
      const buffer = await selectedFile.arrayBuffer();
      if (!isCurrentJob()) {
        await audioContext.close().catch(() => undefined);
        audioContext = null;
        return;
      }
      const decoded = await audioContext.decodeAudioData(buffer);
      if (!isCurrentJob()) {
        await audioContext.close().catch(() => undefined);
        audioContext = null;
        return;
      }
      if (decoded.duration > MAX_AUDIO_SECONDS) {
        throw new Error("This recording is longer than 20 minutes. Split it into shorter files to protect memory on this device.");
      }

      const samples = await resampleTo16kAsync(
        decoded,
        { normalize: normalizeAudio },
        (value) => {
          if (!isCurrentJob()) throw new Error("Transcription cancelled");
          setProgress(value);
          setPhase("Preparing audio for local transcription…");
        }
      );
      await audioContext.close();
      audioContext = null;
      if (!isCurrentJob()) return;

      if (!samples.length) throw new Error("No audio samples could be decoded from this file.");

      setPhase("Starting local Whisper engine…");
      if (!isCurrentJob()) return;
      const worker = new Worker(new URL("./workers/transcriber.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        if (!isCurrentJob()) {
          worker.terminate();
          return;
        }
        const message = event.data;
        if (message.type === "status") {
          setPhase(message.message);
          if (message.message.toLowerCase().includes("transcribing")) setProgress(0);
        } else if (message.type === "progress") {
          const raw = Number(message.progress);
          setProgress(Number.isFinite(raw) ? Math.max(0, Math.min(100, raw > 1 ? raw : raw * 100)) : 0);
          if (message.file) setPhase("Loading local model · " + message.file);
        } else if (message.type === "complete") {
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          if (!message.segments.length) {
            setIsWorking(false);
            setProgress(100);
            setPhase("No speech was detected");
            setError("No speech was detected. Try a clearer recording or select the spoken language.");
            return;
          }
          const now = Date.now();
          const completedId = createId();
          const completedTitle = safeFileName(selectedFile.name);
          const completedSession: SavedSession = {
            id: completedId,
            title: completedTitle,
            sourceFileName: selectedFile.name,
            language: language,
            createdAt: now,
            updatedAt: now,
            segments: message.segments
          };
          setSessionId(completedId);
          setSessionCreatedAt(now);
          setSessionTitle(completedTitle);
          setSourceFileName(selectedFile.name);
          setSegments(message.segments);
          setSavedStatus("Saving locally…");
          saveSession(completedSession).then(async () => {
            setSavedStatus("Saved on this device");
            setSavedSessions(await listSavedSessions());
          }).catch(() => setSavedStatus("Autosave failed · check device storage"));
          setIsWorking(false);
          setProgress(100);
          setPhase(message.segments.length ? "Transcription complete · saved locally" : "No speech was detected");
          if (!message.segments.length) setError("No speech was detected. Try a clearer recording or select the spoken language.");
        } else if (message.type === "error") {
          worker.terminate();
          if (workerRef.current === worker) workerRef.current = null;
          setIsWorking(false);
          setError(message.message);
          setPhase("Ready");
        }
      };
      worker.onerror = (event) => {
        if (!isCurrentJob()) return;
        worker.terminate();
        if (workerRef.current === worker) workerRef.current = null;
        setIsWorking(false);
        setError(event.message || "The offline transcription engine stopped unexpectedly.");
        setPhase("Ready");
      };
      worker.postMessage({
        type: "transcribe",
        audio: samples,
        language: language,
        wordTimestamps: wordTimestamps
      }, [samples.buffer as ArrayBuffer]);
    } catch (reason) {
      if (audioContext) await audioContext.close().catch(() => undefined);
      if (!isCurrentJob()) return;
      setIsWorking(false);
      const message = reason instanceof Error ? reason.message : "Could not process this audio.";
      setError(message.includes("decodeAudioData")
        ? "This browser cannot decode this audio format. Try MP3 or WAV."
        : message);
      setPhase("Ready");
    }
  }

  function updateSegment(index: number, text: string) {
    setSegments((current) => current.map((item, i) => i === index ? { ...item, text: text } : item));
  }

  async function copyTranscript() {
    if (!segments.length) return;
    try {
      await copyTextToClipboard(formatTxt(segments));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Clipboard access was blocked. Export the TXT file instead.");
    }
  }

  function seekToTime(seconds: number) {
    const player = audioRef.current;
    if (!player || !fileUrl) return;
    player.currentTime = Math.max(0, seconds);
    player.play().catch(() => setError("Playback could not start. Press Play on the audio player."));
  }

  function discardActiveRecording() {
    micRequestRef.current += 1;
    micStartingRef.current = false;
    if (recorderRef.current && recorderRef.current.state !== "inactive") {
      recorderRef.current.onstop = null;
      recorderRef.current.stop();
    }
    recorderRef.current = null;
    streamRef.current?.getTracks().forEach((track) => track.stop());
    streamRef.current = null;
    setIsRecording(false);
    if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
    recordTimerRef.current = null;
  }

  function loadSavedSession(session: SavedSession) {
    setScreen("file");
    setShowTranslationInfo(false);
    discardActiveLiveTranscription();
    discardActiveRecording();
    cancelJob();
    setSelectedFile(null);
    setSegments(session.segments);
    setSessionId(session.id);
    setSessionCreatedAt(session.createdAt);
    setSessionTitle(session.title);
    setSourceFileName(session.sourceFileName || "");
    setLanguage(session.language || "auto");
    setSearchQuery("");
    setError(null);
    setProgress(100);
    setPhase("Saved transcript opened · source audio is not stored");
    setSavedStatus("Saved on this device");
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  async function removeSavedSession(session: SavedSession) {
    if (session.id === sessionId) return;
    try {
      await deleteSavedSession(session.id);
      setSavedSessions(await listSavedSessions());
    } catch {
      setError("Could not remove this saved transcript from local storage.");
    }
  }

  function clearSession() {
    setScreen("home");
    setShowTranslationInfo(false);
    discardActiveLiveTranscription();
    discardActiveRecording();
    cancelJob();
    setSelectedFile(null);
    setSegments([]);
    setSessionId(null);
    setSessionCreatedAt(0);
    setSessionTitle("Untitled transcript");
    setSourceFileName("");
    setRecordSeconds(0);
    setError(null);
    setProgress(0);
    setSearchQuery("");
    setPhase("Ready for offline transcription");
  }

  const baseName = safeFileName(sessionTitle || selectedFile?.name || "voca-transcript");
  const canExport = segments.length > 0 && !isWorking && !isLiveTranscribing && !isLiveStarting;
  const navigationLocked = isWorking || isLiveStarting || isLiveTranscribing ||
    liveStopRequestedRef.current || isRecordStarting || isRecording || micStartingRef.current;

  return (
    <div data-theme={theme} className="app-shell voca-simple min-h-screen selection:bg-cyan-300/25 selection:text-cyan-100">
      <header className="simple-header">
        <div className="simple-brand">
          <div className="brand-mark"><img src="/voca-icon.svg" alt="" /></div>
          <span>voca<span className="brand-dot">.</span></span>
        </div>
        <div className="simple-header-actions">
          {screen !== "home" && (
            <button type="button" className="simple-icon-button" onClick={() => setScreen("home")} disabled={navigationLocked} title="Home" aria-label="Home">
              <ArrowLeft size={17} />
            </button>
          )}
          <button type="button" className="simple-icon-button" onClick={() => setScreen("history")} disabled={navigationLocked} title="History" aria-label="History">
            <History size={17} />
          </button>
          <button
            type="button"
            className="simple-icon-button"
            onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
            title="Toggle theme"
            aria-label="Toggle theme"
          >
            {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
          </button>
        </div>
      </header>

      <input
        ref={fileInputRef}
        type="file"
        accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.flac,.webm,.opus"
        className="hidden"
        onChange={(event) => {
          acceptFile(event.target.files?.[0]);
          event.currentTarget.value = "";
        }}
      />

      <main className="simple-main">
        {screen === "home" && (
          <section className="home-screen">
            <div className="home-brand-block">
              <div className="home-orbit"><img src="/voca-icon.svg" alt="Voca" /></div>
              <div className="home-wordmark">Voca</div>
              <div className="home-subtitle">Offline voice to text</div>
            </div>

            <div className="home-actions">
              <button
                type="button"
                className="home-action home-action-live"
                onClick={() => void startLiveTranscription()}
                disabled={isLiveStarting || isWorking}
              >
                <span className="home-action-orb"><AudioLines size={28} /></span>
                <span className="home-action-label">Live</span>
              </button>
              <button
                type="button"
                className="home-action home-action-file"
                onClick={() => fileInputRef.current?.click()}
                disabled={isWorking || isLiveTranscribing}
              >
                <span className="home-action-orb"><FileAudio size={27} /></span>
                <span className="home-action-label">File</span>
              </button>
              <button
                type="button"
                className="home-action home-action-record"
                onClick={() => void startRecording()}
                disabled={isWorking || isLiveTranscribing || isRecording}
              >
                <span className="home-action-orb"><Mic size={27} /></span>
                <span className="home-action-label">Record</span>
              </button>
            </div>

            {engineChecking && <div className="home-privacy">Preparing offline engine…</div>}
            {!engineChecking && !engineReady && <div className="home-error">Offline speech engine is unavailable.</div>}
            {error && <div role="alert" className="simple-error">{error}</div>}
            <div className="home-privacy"><ShieldCheck size={13} /> Private · Processed on this device</div>
          </section>
        )}

        {screen === "live" && (
          <section className="session-screen">
            <div className="session-topline">
              <div className="session-heading">
                <span className={"session-state-dot " + (isLiveTranscribing ? "is-active" : "")} />
                <div>
                  <h1>Transcribe Live</h1>
                  <div className="session-subline">
                    {isLiveStarting ? "Connecting microphone…" :
                      isLiveTranscribing ? "Listening · " + formatClock(liveElapsed) :
                      liveStopRequestedRef.current ? "Finishing speech…" :
                      segments.length ? "Live transcription ended" : "Ready to start"}
                  </div>
                </div>
              </div>
              <div className="session-clock">{formatClock(liveElapsed)}</div>
            </div>

            <div className="transcript-stage">
              {segments.length ? (
                <div className="simple-transcript-list" ref={transcriptScrollRef}>
                  {segments.map((segment, index) => (
                    <div className="simple-transcript-row" key={segment.id}>
                      <span className="simple-timestamp">{formatClock(segment.startSec)}</span>
                      <textarea
                        aria-label={"Edit transcript segment " + (index + 1)}
                        rows={Math.max(1, Math.min(5, Math.ceil(segment.text.length / 70)))}
                        value={segment.text}
                        onChange={(event) => updateSegment(index, event.target.value)}
                        lang={getLanguageTag(language)}
                        dir="auto"
                        spellCheck
                        className="simple-transcript-edit"
                      />
                    </div>
                  ))}
                  {isLiveTranscribing && <div className="live-tail"><span /> Listening for more speech</div>}
                </div>
              ) : (
                <div className="session-empty">
                  <div className={"session-wave " + (isLiveTranscribing || isLiveStarting ? "session-wave-active" : "")}>
                    <i /><i /><i /><i /><i /><i /><i /><i /><i />
                  </div>
                  <h2>{isLiveStarting ? "Connecting…" : isLiveTranscribing ? "Transcribe Live" : "No speech yet"}</h2>
                  <p>{isLiveTranscribing ? (phase.toLowerCase().includes("transcrib") || phase.toLowerCase().includes("prepar") ? phase : "Speak clearly. " + phase) : phase === "No speech was detected" ? "No speech was detected. Try again in a quieter place." : "Start a live session to begin."}</p>
                </div>
              )}
            </div>

            {isLiveTranscribing || isLiveStarting || isLiveFinishing ? (
              <div className="call-controls">
                <div className="call-control-caption">{isLiveStarting ? "CONNECTING" : isLiveFinishing ? "FINALIZING" : "LIVE SESSION"}</div>
                <button
                  type="button"
                  className="call-end-button"
                  onClick={isLiveStarting ? cancelLiveStart : isLiveFinishing ? forceFinishLiveTranscription : stopLiveTranscription}
                  aria-label={isLiveStarting ? "Cancel live start" : isLiveFinishing ? "Force finish and keep partial transcript" : "End live transcription"}
                  title={isLiveStarting ? "Cancel live start" : isLiveFinishing ? "Tap again to force stop and keep the partial transcript" : "End live transcription"}
                >
                  <PhoneOff size={25} />
                </button>
                <span className="call-end-label">{isLiveStarting ? "Cancel" : isLiveFinishing ? "Tap again to force finish" : "End"}</span>
              </div>
            ) : (
              <div className="session-bottom">
                {error && <div role="alert" className="simple-error">{error}</div>}
                <div className="session-bottom-actions">
                  <button type="button" className="secondary-pill" onClick={() => void startLiveTranscription()} disabled={isLiveStarting}>
                    <AudioLines size={16} /> New live
                  </button>
                  <button type="button" className="secondary-pill" onClick={clearSession}>
                    <X size={15} /> Close
                  </button>
                </div>
                {canExport && <ExportActions
                  copied={copied}
                  onCopy={() => void copyTranscript()}
                  onTxt={() => saveFile(baseName + ".txt", formatTxt(segments), "text/plain;charset=utf-8")}
                  onSrt={() => saveFile(baseName + ".srt", formatSrt(segments), "application/x-subrip;charset=utf-8")}
                  onVtt={() => saveFile(baseName + ".vtt", formatVtt(segments), "text/vtt;charset=utf-8")}
                  onJson={() => saveFile(baseName + ".json", formatJson(segments, { title: sessionTitle, language, sourceFile: sourceFileName }), "application/json;charset=utf-8")}
                  onTranslate={() => setShowTranslationInfo((value) => !value)}
                />}
                {showTranslationInfo && <div className="translation-note"><Languages size={15} /> Offline translation is not installed yet. Your transcript stays on this device.</div>}
              </div>
            )}
          </section>
        )}

        {screen === "file" && (
          <section className="session-screen file-session-screen">
            <div className="session-topline">
              <div className="session-heading">
                <span className="file-session-icon"><FileAudio size={19} /></span>
                <div className="min-w-0">
                  <h1>{segments.length ? "Transcript" : "Audio file"}</h1>
                  <div className="session-subline truncate">{selectedFile?.name || sessionTitle}</div>
                </div>
              </div>
              <div className="session-clock">{segments.length ? wordCount + " words" : selectedFile ? formatBytes(selectedFile.size) : ""}</div>
            </div>

            {fileUrl && <audio ref={audioRef} className="simple-audio-player" controls preload="metadata" src={fileUrl} />}

            {!segments.length && !selectedFile && (
              <div className="session-empty">
                <FileText size={24} />
                <h2>No transcript text</h2>
                <p>This saved session contains no recognized speech.</p>
                <button type="button" className="secondary-pill" onClick={clearSession}>Back home</button>
              </div>
            )}

            {!segments.length && selectedFile && (
              <div className="file-controls">
                <label htmlFor="file-language">Language</label>
                <select id="file-language" value={language} onChange={(event) => setLanguage(event.target.value)} disabled={isWorking}>
                  {LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </select>
                <button type="button" className="file-transcribe-button" onClick={() => void transcribe()} disabled={isWorking}>
                  {isWorking ? <><LoaderCircle size={17} className="animate-spin" /> Transcribing…</> : <><AudioLines size={17} /> Transcribe file</>}
                </button>
                {isWorking && (
                  <div className="file-progress">
                    <div className="file-progress-meta"><span>{phase}</span><span>{Math.round(progress)}%</span></div>
                    <div className="progress-track"><div className="progress-fill" style={{ width: Math.max(3, progress) + "%" }} /></div>
                    <button type="button" onClick={cancelJob}>Cancel</button>
                  </div>
                )}
              </div>
            )}

            {segments.length > 0 && (
              <>
                <div className="file-transcript-tools">
                  <div className="file-transcript-stats">{segments.length} segments · {wordCount} words</div>
                  <div className="search-field simple-search-field">
                    <Search size={14} />
                    <input
                      ref={searchInputRef}
                      type="search"
                      value={searchQuery}
                      onChange={(event) => setSearchQuery(event.target.value)}
                      placeholder="Find"
                      aria-label="Search transcript"
                    />
                    {searchQuery && <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear search"><X size={13} /></button>}
                  </div>
                </div>
                <div className="simple-transcript-list file-transcript-list" ref={transcriptScrollRef}>
                  {visibleSegments.map(({ segment, index }) => (
                    <div className="simple-transcript-row" key={segment.id}>
                      <button type="button" className="simple-timestamp" onClick={() => seekToTime(segment.startSec)} disabled={!fileUrl} title="Play from timestamp">
                        {formatClock(segment.startSec)}
                      </button>
                      <textarea
                        aria-label={"Edit transcript segment " + (index + 1)}
                        rows={Math.max(1, Math.min(5, Math.ceil(segment.text.length / 70)))}
                        value={segment.text}
                        onChange={(event) => updateSegment(index, event.target.value)}
                        lang={getLanguageTag(language)}
                        dir="auto"
                        spellCheck
                        className="simple-transcript-edit"
                      />
                    </div>
                  ))}
                  {!visibleSegments.length && <div className="session-empty"><p>No matching text</p></div>}
                </div>
                {canExport && <ExportActions
                  copied={copied}
                  onCopy={() => void copyTranscript()}
                  onTxt={() => saveFile(baseName + ".txt", formatTxt(segments), "text/plain;charset=utf-8")}
                  onSrt={() => saveFile(baseName + ".srt", formatSrt(segments), "application/x-subrip;charset=utf-8")}
                  onVtt={() => saveFile(baseName + ".vtt", formatVtt(segments), "text/vtt;charset=utf-8")}
                  onJson={() => saveFile(baseName + ".json", formatJson(segments, { title: sessionTitle, language, sourceFile: sourceFileName }), "application/json;charset=utf-8")}
                  onTranslate={() => setShowTranslationInfo((value) => !value)}
                />}
                {showTranslationInfo && <div className="translation-note"><Languages size={15} /> Offline translation is not installed yet. Your transcript stays on this device.</div>}
              </>
            )}
            {error && <div role="alert" className="simple-error">{error}</div>}
          </section>
        )}

        {screen === "record" && (
          <section className="record-session-screen">
            <div className="record-session-orb"><Mic size={31} /></div>
            <h1>{isRecordStarting ? "Connecting…" : isRecording ? "Recording" : "Microphone"}</h1>
            <div className="record-clock">{formatClock(recordSeconds)}</div>
            <p>{isRecordStarting ? "Allow microphone access or cancel." : isRecording ? "Speak now. Stop when you are done." : "Start a microphone recording."}</p>
            <button
              type="button"
              className={isRecording || isRecordStarting ? "call-end-button" : "record-start-button"}
              onClick={isRecordStarting ? cancelRecordingStart : isRecording ? stopRecording : () => void startRecording()}
              aria-label={isRecording ? "Stop recording" : isRecordStarting ? "Cancel microphone access" : "Start recording"}
            >
              {isRecording || isRecordStarting ? <PhoneOff size={25} /> : <Mic size={25} />}
            </button>
            <span className="call-end-label">{isRecording ? "Stop" : isRecordStarting ? "Cancel" : "Record"}</span>
            {error && <div role="alert" className="simple-error">{error}</div>}
          </section>
        )}

        {screen === "history" && (
          <section className="history-screen">
            <div className="history-screen-heading">
              <h1>History</h1>
              <span>{savedSessions.length}</span>
            </div>
            {savedSessions.length ? (
              <div className="history-screen-list">
                {savedSessions.map((session) => (
                  <div className="history-screen-item" key={session.id}>
                    <button type="button" className="history-screen-open" onClick={() => loadSavedSession(session)}>
                      <FileText size={18} />
                      <span><strong>{session.title}</strong><small>{session.segments.length} segments · {new Date(session.updatedAt).toLocaleString()}</small></span>
                    </button>
                    <button type="button" className="simple-icon-button" onClick={() => void removeSavedSession(session)} disabled={session.id === sessionId} title="Delete">
                      <Trash2 size={15} />
                    </button>
                  </div>
                ))}
              </div>
            ) : <div className="history-screen-empty"><History size={25} /><span>No saved transcripts</span></div>}
          </section>
        )}

        <div className="simple-bottom-note"><ShieldCheck size={12} /> Offline · Private</div>
      </main>

      {error && screen === "home" && <div role="alert" className="home-toast">{error}<button type="button" onClick={() => setError(null)}><X size={13} /></button></div>}
    </div>
  );
}

function ExportActions(props: {
  copied: boolean;
  onCopy: () => void;
  onTxt: () => void;
  onSrt: () => void;
  onVtt: () => void;
  onJson: () => void;
  onTranslate: () => void;
}) {
  return (
    <div className="export-dock">
      <button type="button" onClick={props.onCopy}><Copy size={15} /><span>{props.copied ? "Copied" : "Copy"}</span></button>
      <button type="button" onClick={props.onTxt}><FileText size={15} /><span>TXT</span></button>
      <button type="button" onClick={props.onSrt}><Download size={15} /><span>SRT</span></button>
      <button type="button" onClick={props.onVtt}><Download size={15} /><span>VTT</span></button>
      <button type="button" onClick={props.onJson}><FileJson size={15} /><span>JSON</span></button>
      <button type="button" className="translate-action" onClick={props.onTranslate}><Languages size={15} /><span>Translate</span></button>
    </div>
  );
}
