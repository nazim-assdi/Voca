import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AudioLines, Check, CheckCircle2, ChevronDown, CloudOff, Copy,
  Download, FileAudio, FileJson, FileText, FolderClock,
  History, LoaderCircle, Mic, Moon, Search, ShieldCheck, Sparkles,
  Sun, Trash2, Upload, X
} from "lucide-react";
import type { SavedSession, TranscriptSegment, WorkerReply } from "./types";
import { formatClock, resampleTo16k, resampleTo16kAsync } from "./utils/audio";
import { formatJson, formatSrt, formatTxt, formatVtt } from "./utils/exports";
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

export default function App() {
  const [screen, setScreen] = useState<AppScreen>("home");
  const [showTranslationInfo, setShowTranslationInfo] = useState(false);
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem("voca_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const [engineReady, setEngineReady] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>("auto");
  const [normalizeAudio, setNormalizeAudio] = useState(true);
  const [wordTimestamps, setWordTimestamps] = useState(false);
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isLiveTranscribing, setIsLiveTranscribing] = useState(false);
  const [isLiveStarting, setIsLiveStarting] = useState(false);
  const [liveElapsed, setLiveElapsed] = useState(0);
  const [liveQuality, setLiveQuality] = useState<LiveQuality>("accurate");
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
    }).catch(() => { if (active) setEngineReady(false); });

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
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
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
      if (requestId === micRequestRef.current) {
        const message = reason instanceof Error ? reason.message : "Microphone access failed.";
        setError("Could not start recording: " + message);
      }
    } finally {
      if (requestId === micRequestRef.current) micStartingRef.current = false;
    }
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
    setPhase("Live transcription complete · saved locally");
    setSavedStatus("Saving on this device…");
  }

  function processLivePending(forceFlush = false) {
    const worker = liveWorkerRef.current;
    const audioContext = liveAudioContextRef.current;
    if (liveInFlightRef.current || !worker || !audioContext) return;
    if (!liveActiveRef.current && !liveStopRequestedRef.current) return;

    const sampleRate = liveSampleRateRef.current;
    const targetFrames = sampleRate * (liveQuality === "accurate" ? 8 : 5);
    const availableFrames = livePendingFramesRef.current;
    const shouldFlush = forceFlush || liveStopRequestedRef.current;
    if (availableFrames < targetFrames && !shouldFlush) return;
    if (availableFrames < sampleRate * 0.8) {
      if (shouldFlush) {
        liveChunksRef.current = [];
        livePendingFramesRef.current = 0;
        finishLiveTranscription();
      }
      return;
    }

    const combined = new Float32Array(availableFrames);
    let offset = 0;
    for (const chunk of liveChunksRef.current) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }

    const windowFrames = Math.min(combined.length, targetFrames);
    const finalWindow = shouldFlush && combined.length <= targetFrames;
    const overlapSeconds = liveQuality === "accurate" ? 1.25 : 0.6;
    const overlapFrames = finalWindow ? 0 : Math.min(Math.floor(sampleRate * overlapSeconds), Math.floor(windowFrames / 5));
    const consumedFrames = Math.max(1, windowFrames - overlapFrames);
    const windowAudio = combined.slice(0, windowFrames);
    const remaining = combined.slice(consumedFrames);
    liveChunksRef.current = remaining.length ? [remaining] : [];
    livePendingFramesRef.current = remaining.length;
    const windowStartSec = liveProcessedSecondsRef.current;
    liveProcessedSecondsRef.current += consumedFrames / sampleRate;
    const discardBeforeSec = windowStartSec > 0 ? (overlapFrames / sampleRate || 1) : 0;

    try {
      const buffer = audioContext.createBuffer(1, windowAudio.length, sampleRate);
      buffer.copyToChannel(windowAudio, 0);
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
    if (!liveActiveRef.current || liveStopRequestedRef.current) return;
    liveActiveRef.current = false;
    liveStopRequestedRef.current = true;
    releaseLiveInput();
    if (liveTimerRef.current !== null) window.clearInterval(liveTimerRef.current);
    liveTimerRef.current = null;
    setPhase("Finishing the last words…");
    processLivePending(true);
  }

  function discardActiveLiveTranscription() {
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
    setLiveElapsed(0);
  }

  async function startLiveTranscription() {
    if (liveActiveRef.current || liveStopRequestedRef.current || isWorking || isRecording || micStartingRef.current) return;
    if (!engineReady) {
      setError("The local Whisper model is not ready. Rebuild Voca with the offline model setup first.");
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      setError("Live microphone access is unavailable here. Check microphone permission or use the audio file option.");
      return;
    }

    setError(null);
    setScreen("live");
    setShowTranslationInfo(false);
    micStartingRef.current = true;
    setIsLiveStarting(true);
    shouldAutoScrollLiveRef.current = true;
    const requestId = ++micRequestRef.current;
    let stream: MediaStream | null = null;
    let audioContext: AudioContext | null = null;
    let worker: Worker | null = null;

    try {
      stream = await navigator.mediaDevices.getUserMedia({
        audio: {
          channelCount: { ideal: 1 },
          sampleRate: { ideal: 16000 },
          echoCancellation: true,
          noiseSuppression: true,
          autoGainControl: true
        }
      });
      if (requestId !== micRequestRef.current) {
        stream.getTracks().forEach((track) => track.stop());
        return;
      }

      try {
        audioContext = new AudioContext({ sampleRate: 16000 });
      } catch {
        // Some mobile WebViews do not expose a 16 kHz hardware context.
        audioContext = new AudioContext();
      }
      await audioContext.resume();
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
      setIsLiveTranscribing(true);
      setPhase("Listening · speak naturally");
      setSavedStatus("Live transcript autosaves on this device");

      worker.onmessage = (event: MessageEvent<LiveWorkerReply>) => {
        const message = event.data;
        if (message.type === "status") {
          setPhase(message.message);
        } else if (message.type === "progress") {
          if (message.file) setPhase("Loading local Whisper · " + message.file);
        } else if (message.type === "live-complete") {
          liveInFlightRef.current = false;
          const accepted = message.segments.filter((segment) =>
            message.windowStartSec === 0 || segment.startSec >= message.discardBeforeSec
          );
          const mapped = accepted.map((segment) => ({
            ...segment,
            id: ++liveSegmentIdRef.current,
            startSec: Number((segment.startSec + message.windowStartSec).toFixed(2)),
            endSec: Number((segment.endSec + message.windowStartSec).toFixed(2))
          }));
          if (mapped.length) setSegments((current) => [...current, ...mapped]);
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

      liveTimerRef.current = window.setInterval(() => {
        const elapsed = Math.floor((Date.now() - liveStartTimestampRef.current) / 1000);
        setLiveElapsed(elapsed);
        if (elapsed >= MAX_RECORDING_SECONDS && liveActiveRef.current) {
          setError("The 20-minute live transcription limit was reached.");
          stopLiveTranscription();
        }
      }, 500);
    } catch (reason) {
      releaseLiveInput();
      stream?.getTracks().forEach((track) => track.stop());
      if (audioContext && audioContext.state !== "closed") await audioContext.close().catch(() => undefined);
      worker?.terminate();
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
      if (requestId === micRequestRef.current) {
        const message = reason instanceof Error ? reason.message : "Could not start live transcription.";
        setError("Live transcription could not start: " + message);
      }
    } finally {
      if (requestId === micRequestRef.current) micStartingRef.current = false;
      setIsLiveStarting(false);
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
      await navigator.clipboard.writeText(formatTxt(segments));
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch {
      setError("Clipboard access was blocked by the browser. Use the TXT export instead.");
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

  return (
    <div data-theme={theme} className="app-shell min-h-screen selection:bg-cyan-300/25 selection:text-cyan-100">
      <div className="ambient ambient-one" />
      <div className="ambient ambient-two" />
      <header className="site-header relative z-10 border-b border-white/[0.07] bg-[#080d16]/80 backdrop-blur-xl">
        <div className="mx-auto flex h-[76px] max-w-[1440px] items-center justify-between px-5 sm:px-8">
          <div className="flex items-center gap-3.5">
            <div className="brand-mark"><AudioLines size={21} strokeWidth={2.2} /></div>
            <div>
              <div className="text-[19px] font-semibold tracking-[-0.04em] text-white">voca<span className="text-cyan-300">.</span></div>
              <div className="hidden text-[10px] font-medium uppercase tracking-[0.22em] text-slate-500 sm:block">Private voice workspace</div>
            </div>
          </div>
          <div className="flex items-center gap-2 sm:gap-3">
            <div className="offline-pill"><span className="status-dot" /> 100% OFFLINE</div>
            <button
              type="button"
              onClick={() => setTheme(theme === "dark" ? "light" : "dark")}
              className="icon-button"
              aria-label="Toggle theme"
              title="Toggle theme"
            >
              {theme === "dark" ? <Sun size={17} /> : <Moon size={17} />}
            </button>
          </div>
        </div>
      </header>

      <main className="relative z-10 mx-auto max-w-[1320px] px-4 pb-8 pt-6 sm:px-7 sm:pt-8">
        <section className="workspace-intro mb-6">
          <div>
            <div className="eyebrow"><Sparkles size={12} /> PRIVATE OFFLINE TRANSCRIPTION</div>
            <h1 className="mt-2 text-[30px] font-semibold leading-tight tracking-[-0.045em] text-white sm:text-[38px]">
              Speak naturally. <span className="heading-gradient">See it written.</span>
            </h1>
            <p className="mt-2 text-[13px] text-slate-400">
              Live speech, editable text and private local history.
            </p>
          </div>
          <div className="workspace-proof"><ShieldCheck size={14} /> Your audio stays on this device</div>
        </section>

        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(320px,0.78fr)_minmax(0,1.22fr)]">
          <section className="panel overflow-hidden">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">01 · CAPTURE</div>
                <h2 className="mt-1 text-[17px] font-semibold tracking-tight text-white">Live or import</h2>
              </div>
              <div className="panel-icon"><FileAudio size={18} /></div>
            </div>
            <div className="capture-body p-5 sm:p-6">
              <div className="live-card live-card-primary">
                <div className="live-card-copy">
                  <div className={"live-icon " + (isLiveTranscribing ? "live-icon-active" : "")}>
                    <AudioLines size={20} />
                  </div>
                  <div className="min-w-0 flex-1">
                    <div className="live-title-line">
                      <span className="live-title">Live transcription</span>
                      {isLiveTranscribing && <span className="live-label"><span /> LIVE</span>}
                      {!isLiveTranscribing && <span className="accuracy-tag">ON DEVICE</span>}
                    </div>
                    <p className="live-description">
                      {isLiveTranscribing
                        ? "Speak naturally. Your words appear here as they are processed."
                        : "Start speaking. No recording file is created."}
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={isLiveTranscribing ? stopLiveTranscription : startLiveTranscription}
                  disabled={isWorking || isRecording || isLiveStarting || (!isLiveTranscribing && !engineReady)}
                  className={isLiveTranscribing ? "live-stop-button live-main-action" : "live-start-button live-main-action"}
                >
                  {isLiveTranscribing
                    ? <><span className="live-stop-square" /> Stop live</>
                    : isLiveStarting
                      ? <><LoaderCircle size={15} className="animate-spin" /> Starting…</>
                      : <><AudioLines size={16} /> Start speaking</>}
                </button>
              </div>
              {isLiveTranscribing && (
                <div className="live-status mt-2">
                  <span className="status-dot" />
                  <span className="min-w-0 flex-1 truncate">{phase}</span>
                  <span className="tabular-nums">{formatClock(liveElapsed)}</span>
                </div>
              )}

              <div className="capture-divider"><span>OR IMPORT AN AUDIO FILE</span></div>
              <div
                className={"drop-zone import-zone " + (dragging ? "drop-zone-active" : "")}
                onDragOver={(event) => { event.preventDefault(); setDragging(true); }}
                onDragLeave={() => setDragging(false)}
                onDrop={(event) => { event.preventDefault(); setDragging(false); acceptFile(event.dataTransfer.files[0]); }}
              >
                <input
                  ref={fileInputRef}
                  type="file"
                  accept="audio/*,.mp3,.wav,.m4a,.aac,.ogg,.oga,.flac,.webm,.opus"
                  className="hidden"
                  onChange={(event) => { acceptFile(event.target.files?.[0]); event.currentTarget.value = ""; }}
                />
                <div className="upload-icon"><Upload size={19} /></div>
                <div className="import-copy">
                  <strong>Drop an audio file here</strong>
                  <span>MP3, WAV, M4A, AAC, OGG, FLAC or WEBM</span>
                </div>
                <button className="primary-outline" type="button" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={14} /> Browse files
                </button>
              </div>

              {selectedFile && (
                <div className="file-card mt-3">
                  <div className="file-type-icon"><FileAudio size={17} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-semibold text-slate-200">{selectedFile.name}</div>
                    <div className="mt-1 text-[10px] text-slate-500">{formatBytes(selectedFile.size)} · Ready on this device</div>
                  </div>
                  <button type="button" className="subtle-icon" onClick={() => setSelectedFile(null)} aria-label="Remove audio" disabled={isWorking}><X size={15} /></button>
                </div>
              )}
              {fileUrl && <audio ref={audioRef} className="mt-3 h-10 w-full" controls preload="metadata" src={fileUrl} />}

              <div className="settings-grid mt-4">
                <div>
                  <label htmlFor="language" className="settings-label">Spoken language</label>
                  <div className="select-wrap">
                    <select id="language" value={language} onChange={(event) => setLanguage(event.target.value)} disabled={isWorking || isLiveTranscribing}>
                      {LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                    </select>
                    <ChevronDown size={15} />
                  </div>
                  <p className="settings-help">Choose the language you are speaking for better recognition. Use Auto only when unsure.</p>
                </div>
                <div>
                  <label htmlFor="live-quality" className="settings-label">Live quality</label>
                  <div className="select-wrap">
                    <select id="live-quality" value={liveQuality} onChange={(event) => setLiveQuality(event.target.value as LiveQuality)} disabled={isLiveTranscribing}>
                      <option value="accurate">Best accuracy</option>
                      <option value="balanced">Faster response</option>
                    </select>
                    <ChevronDown size={15} />
                  </div>
                  <p className="settings-help">{liveQuality === "accurate" ? "More audio context and beam search. May take longer." : "Shorter chunks and greedy decoding for a quicker draft."}</p>
                </div>
              </div>

              <details className="advanced-options mt-3">
                <summary>Advanced audio options</summary>
                <div className="processing-options mt-2">
                  <label className="option-row">
                    <input type="checkbox" checked={normalizeAudio} onChange={(event) => setNormalizeAudio(event.target.checked)} disabled={isWorking || isLiveTranscribing} />
                    <span><strong>Normalize audio</strong><small>Gently lifts quiet recordings before recognition</small></span>
                  </label>
                  <label className="option-row">
                    <input type="checkbox" checked={wordTimestamps} onChange={(event) => setWordTimestamps(event.target.checked)} disabled={isWorking || isLiveTranscribing} />
                    <span><strong>Word-level timestamps</strong><small>More precise cue timing for file transcription</small></span>
                  </label>
                  <div className="record-card compact-record-card">
                    <div className="flex min-w-0 items-center gap-3">
                      <div className={"record-icon " + (isRecording ? "record-icon-active" : "")}><Mic size={17} /></div>
                      <div className="min-w-0">
                        <div className="text-[12px] font-semibold text-slate-200">Record, then transcribe</div>
                        <div className="mt-1 text-[10px] text-slate-500">{isRecording ? "Recording · " + formatClock(recordSeconds) : "Optional saved microphone recording"}</div>
                      </div>
                    </div>
                    <button type="button" onClick={isRecording ? stopRecording : startRecording} disabled={isWorking || isLiveTranscribing} className={isRecording ? "record-stop" : "record-start"}>
                      {isRecording ? <><span className="record-square" /> Stop</> : <><Mic size={13} /> Record</>}
                    </button>
                  </div>
                </div>
              </details>

              <button type="button" className="transcribe-button mt-4" onClick={transcribe} disabled={!selectedFile || isWorking || !engineReady || isLiveTranscribing}>
                {isWorking ? <><LoaderCircle size={17} className="animate-spin" /> Transcribing on this device…</> : <><Activity size={16} /> Transcribe file <span className="button-arrow">→</span></>}
              </button>
              {isWorking && (
                <div className="mt-3 rounded-xl border border-cyan-300/10 bg-cyan-300/[0.04] p-3">
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="truncate font-medium text-cyan-100">{phase}</span>
                    <span className="shrink-0 tabular-nums text-cyan-300">{Math.round(progress)}%</span>
                  </div>
                  <div className="progress-track mt-3"><div className={"progress-fill " + (phase.toLowerCase().includes("transcribing") ? "progress-indeterminate" : "")} style={{ width: Math.max(progress, 3) + "%" }} /></div>
                  <button type="button" className="mt-3 text-[11px] font-medium text-slate-500 hover:text-white" onClick={cancelJob}>Cancel transcription</button>
                </div>
              )}
              {!engineReady && <p className="mt-3 text-[11px] leading-5 text-amber-300">Offline model files are missing. Rebuild Voca with the model setup step before using transcription.</p>}
              {error && <div role="alert" className="error-box mt-3"><X size={15} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error"><X size={13} /></button></div>}
              <p className="accuracy-note"><ShieldCheck size={13} /> Speech recognition can still mishear names, numbers or unclear speech. Review the text before sharing.</p>
            </div>
            <div className="panel-footer"><CloudOff size={14} /> Audio is processed locally and is never uploaded.</div>
          </section>

          <section className="panel transcript-panel">
            <div className="panel-heading">
              <div className="min-w-0 flex-1">
                <div className="section-kicker">02 · TRANSCRIPT</div>
                <input
                  aria-label="Transcript title"
                  className="session-title-input mt-1"
                  value={sessionTitle}
                  onChange={(event) => setSessionTitle(event.target.value)}
                  maxLength={100}
                  placeholder="Untitled transcript"
                />
              </div>
              <div className="flex items-center gap-2">
                <div className="live-tag"><span className="status-dot" /> {isLiveTranscribing ? "LIVE" : "LOCAL"}</div>
                <button type="button" className="subtle-icon" onClick={clearSession} title="Clear session" aria-label="Clear session"><X size={16} /></button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5 sm:px-6">
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5"><FileText size={13} /> {segments.length} segments</span>
                <span>{wordCount} words</span>
                <span>{formatClock(totalDuration)}</span>
              </div>
              <div className="flex flex-wrap items-center gap-1.5">
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={copyTranscript}>{copied ? <Check size={14} /> : <Copy size={14} />}<span>{copied ? "Copied" : "Copy"}</span></button>
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={() => saveFile(baseName + ".txt", formatTxt(segments), "text/plain;charset=utf-8")}><Download size={14} /><span>TXT</span></button>
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={() => saveFile(baseName + ".srt", formatSrt(segments), "application/x-subrip;charset=utf-8")}><Download size={14} /><span>SRT</span></button>
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={() => saveFile(baseName + ".vtt", formatVtt(segments), "text/vtt;charset=utf-8")}><Download size={14} /><span>VTT</span></button>
                <button type="button" className="toolbar-button toolbar-primary" disabled={!segments.length} onClick={() => saveFile(baseName + ".json", formatJson(segments, { title: sessionTitle, language: language, sourceFile: sourceFileName }), "application/json;charset=utf-8")}><FileJson size={14} /><span>JSON</span></button>
              </div>
            </div>

            <div className="transcript-searchbar">
              <div className="search-field">
                <Search size={15} />
                <input
                  ref={searchInputRef}
                  type="search"
                  value={searchQuery}
                  onChange={(event) => setSearchQuery(event.target.value)}
                  placeholder="Find words in this transcript…"
                  aria-label="Search transcript"
                />
                {searchQuery && <button type="button" onClick={() => setSearchQuery("")} aria-label="Clear search"><X size={14} /></button>}
              </div>
              <span className="search-count">{searchQuery ? visibleSegments.length + " matches" : "Find · Ctrl+F"}</span>
            </div>

            <div
              ref={transcriptScrollRef}
              className="transcript-scroll"
              role="log"
              aria-live="polite"
              aria-relevant="additions text"
              onScroll={(event) => {
                const element = event.currentTarget;
                const distanceFromBottom = element.scrollHeight - element.scrollTop - element.clientHeight;
                shouldAutoScrollLiveRef.current = distanceFromBottom < 120;
              }}
            >
              {segments.length ? (
                visibleSegments.length ? (
                  <div className="space-y-1.5">
                    {visibleSegments.map(({ segment, index }) => (
                      <div className="transcript-row" key={segment.id}>
                        <div className="timestamp-column">
                          <button
                            type="button"
                            className="timestamp timestamp-button"
                            title={fileUrl ? "Play from " + formatClock(segment.startSec) : "Attach the source audio to enable playback"}
                            aria-label={"Play from " + formatClock(segment.startSec)}
                            disabled={!fileUrl}
                            onClick={() => seekToTime(segment.startSec)}
                          >
                            <span>{formatClock(segment.startSec)}</span>
                            <small>{formatClock(segment.endSec)}</small>
                          </button>
                          {segment.estimated && <span className="estimated-tag">EST.</span>}
                        </div>
                        <textarea
                          aria-label={"Edit transcript segment " + (index + 1)}
                          rows={Math.max(1, Math.min(4, Math.ceil(segment.text.length / 78)))}
                          value={segment.text}
                          onChange={(event) => updateSegment(index, event.target.value)}
                          lang={getLanguageTag(language)}
                          dir="auto"
                          spellCheck
                          className="transcript-edit"
                        />
                      </div>
                    ))}
                  </div>
                ) : (
                  <div className="empty-search">
                    <Search size={20} />
                    <strong>No matching text</strong>
                    <span>Try another word or clear the search.</span>
                  </div>
                )
              ) : (
                <div className="empty-state">
                  <div className="empty-orbit"><div><AudioLines size={26} /></div></div>
                  <h3>{isWorking ? "Listening to every detail" : "Your transcript starts here"}</h3>
                  <p>{isWorking ? phase : "Choose a recording or capture your voice. Your transcription will appear here, with editable text and export options."}</p>
                  <div className="empty-note"><ShieldCheck size={14} /> Private by design · No cloud processing</div>
                </div>
              )}
            </div>

            <div className="panel-footer justify-between">
              <span className="inline-flex items-center gap-2"><span className="tiny-wave"><i /><i /><i /><i /><i /></span> {phase}</span>
              <span className="inline-flex items-center gap-1.5" title="Transcript text is stored only in local browser/app storage">
                <CheckCircle2 size={13} /> {savedStatus}
              </span>
            </div>
          </section>
        </div>

        <section className="panel history-panel mt-5 overflow-hidden">
          <div className="panel-heading">
            <div>
              <div className="section-kicker">03 / PRIVATE LIBRARY</div>
              <h2 className="mt-1 text-[17px] font-semibold tracking-tight text-white">Recent sessions</h2>
            </div>
            <div className="history-count"><History size={14} /> {savedSessions.length} saved locally</div>
          </div>
          {savedSessions.length ? (
            <div className="history-list">
              {savedSessions.slice(0, 8).map((session) => (
                <div className="history-item" key={session.id}>
                  <button type="button" className="history-open" onClick={() => loadSavedSession(session)}>
                    <div className="history-file-icon"><FileText size={16} /></div>
                    <div className="min-w-0 flex-1">
                      <div className="truncate text-[12px] font-semibold text-slate-200">{session.title}</div>
                      <div className="mt-1 text-[10px] text-slate-500">
                        {session.segments.length} segments · {session.segments.reduce((sum, item) => sum + (item.text.trim().match(/\S+/g) ?? []).length, 0)} words · {new Date(session.updatedAt).toLocaleString()}
                      </div>
                    </div>
                    {session.id === sessionId && <span className="current-session-tag">OPEN</span>}
                  </button>
                  <button
                    type="button"
                    className="history-delete"
                    disabled={session.id === sessionId}
                    onClick={() => removeSavedSession(session)}
                    aria-label={"Delete " + session.title}
                    title={session.id === sessionId ? "Clear the open session before deleting it" : "Delete saved session"}
                  >
                    <Trash2 size={14} />
                  </button>
                </div>
              ))}
            </div>
          ) : (
            <div className="history-empty">
              <FolderClock size={19} />
              <span>Your completed transcripts will be saved here automatically on this device.</span>
            </div>
          )}
          <div className="panel-footer"><ShieldCheck size={14} /> Session history contains transcript text only. Original audio files are never stored in the library.</div>
        </section>

        <footer className="mt-6 flex flex-col items-center justify-between gap-2 border-t border-white/[0.06] pt-4 text-[10px] text-slate-600 sm:flex-row">
          <span>VOCA · PRIVATE SPEECH WORKSPACE</span>
          <span>Local AI · No cloud uploads</span>
        </footer>

      </main>
    </div>
  );
}
