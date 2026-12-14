import { useCallback, useEffect, useRef, useState } from "react";
import { Moon, Sun } from "lucide-react";
import { CaptureDeck } from "./components/CaptureDeck";
import { Header } from "./components/Header";
import { TranscriptWorkspace } from "./components/TranscriptWorkspace";
import type {
  CaptureMode,
  RecordingState,
  SubtitleSegment,
  TranscriptTab,
} from "./types/transcript";
import { downsampleTo16kPcmBase64 } from "./utils/audioUtils";
import {
  appendLiveSegment,
  applySegmentTranslations,
  buildSrtSegments,
  formatSrtFromSegments,
  formatTimestampedTxtExport,
  validateAudioFile,
} from "./utils/transcriptUtils";

const SAMPLE_SEGMENTS: SubtitleSegment[] = [
  {
    index: 1,
    startSec: 0,
    endSec: 6,
    text: "Hello everyone, welcome to the live multilingual studio.",
  },
  {
    index: 2,
    startSec: 6,
    endSec: 12,
    text: "Hola equipo, el cambio automático de idioma funciona al instante.",
  },
  {
    index: 3,
    startSec: 12,
    endSec: 18,
    text: "本日のメモもそのまま自動で文字起こしされます。",
  },
];

export default function App() {
  const [isDark, setIsDark] = useState<boolean>(() => {
    if (typeof document === "undefined") return false;
    return document.documentElement.classList.contains("dark");
  });

  const [mode, setMode] = useState<CaptureMode>("live");
  const [recordingState, setRecordingState] = useState<RecordingState>("idle");
  const [elapsedSeconds, setElapsedSeconds] = useState(0);

  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [selectedFileUrl, setSelectedFileUrl] = useState<string | null>(null);
  const [fileError, setFileError] = useState<string | null>(null);

  const [segments, setSegments] = useState<SubtitleSegment[]>([]);
  const [interimText, setInterimText] = useState("");
  const [activeTab, setActiveTab] = useState<TranscriptTab>("original");
  const [targetLanguage, setTargetLanguage] = useState("Bengali");
  const [translatedLanguage, setTranslatedLanguage] = useState<string | null>(null);
  const [isTranslating, setIsTranslating] = useState(false);

  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [analyser, setAnalyser] = useState<AnalyserNode | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const audioCtxRef = useRef<AudioContext | null>(null);
  const mediaStreamRef = useRef<MediaStream | null>(null);
  const processorRef = useRef<ScriptProcessorNode | null>(null);
  const timerRef = useRef<number | null>(null);
  const isPausedRef = useRef(false);
  const segmentsRef = useRef<SubtitleSegment[]>([]);
  const elapsedRef = useRef(0);

  useEffect(() => {
    return () => {
      if (selectedFileUrl) {
        URL.revokeObjectURL(selectedFileUrl);
      }
    };
  }, [selectedFileUrl]);

  const toggleTheme = () => {
    const next = !isDark;
    setIsDark(next);
    document.documentElement.classList.toggle("dark", next);
    try {
      window.localStorage.setItem("voca_theme", next ? "dark" : "light");
    } catch {
      // Ignore storage errors
    }
  };

  const cleanupLiveAudio = useCallback(() => {
    if (timerRef.current) {
      window.clearInterval(timerRef.current);
      timerRef.current = null;
    }
    if (processorRef.current) {
      try {
        processorRef.current.disconnect();
      } catch {
        // Ignore
      }
      processorRef.current = null;
    }
    if (mediaStreamRef.current) {
      mediaStreamRef.current.getTracks().forEach((t) => t.stop());
      mediaStreamRef.current = null;
    }
    if (audioCtxRef.current) {
      try {
        void audioCtxRef.current.close();
      } catch {
        // Ignore
      }
      audioCtxRef.current = null;
    }
    if (wsRef.current) {
      try {
        wsRef.current.close();
      } catch {
        // Ignore
      }
      wsRef.current = null;
    }
    setAnalyser(null);
  }, []);

  useEffect(() => {
    return () => cleanupLiveAudio();
  }, [cleanupLiveAudio]);

  const handleClear = () => {
    if (recordingState === "recording" || recordingState === "paused") {
      cleanupLiveAudio();
      setRecordingState("idle");
    }
    setSegments([]);
    segmentsRef.current = [];
    setInterimText("");
    setElapsedSeconds(0);
    elapsedRef.current = 0;
    setActiveTab("original");
    setTranslatedLanguage(null);
    setErrorMessage(null);
    setFileError(null);
  };

  const handleStartLive = async () => {
    setErrorMessage(null);
    setSegments([]);
    segmentsRef.current = [];
    setInterimText("");
    setElapsedSeconds(0);
    elapsedRef.current = 0;
    setActiveTab("original");
    setTranslatedLanguage(null);
    isPausedRef.current = false;

    if (!navigator.mediaDevices?.getUserMedia) {
      setErrorMessage(
        "Microphone is unavailable in this browser. Switch to Audio File to upload a clip."
      );
      return;
    }

    setRecordingState("connecting");

    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      mediaStreamRef.current = stream;

      const audioCtx = new AudioContext({ sampleRate: 16000 });
      audioCtxRef.current = audioCtx;
      const source = audioCtx.createMediaStreamSource(stream);
      const analyserNode = audioCtx.createAnalyser();
      analyserNode.fftSize = 128;
      source.connect(analyserNode);
      setAnalyser(analyserNode);

      const processor = audioCtx.createScriptProcessor(4096, 1, 1);
      processorRef.current = processor;
      source.connect(processor);
      processor.connect(audioCtx.destination);

      const protocol = window.location.protocol === "https:" ? "wss:" : "ws:";
      const ws = new WebSocket(`${protocol}//${window.location.host}/ws/transcribe-live`);
      wsRef.current = ws;

      ws.onopen = () => {
        setRecordingState("recording");
        timerRef.current = window.setInterval(() => {
          if (!isPausedRef.current) {
            elapsedRef.current += 1;
            setElapsedSeconds(elapsedRef.current);
          }
        }, 1000);
      };

      ws.onmessage = (event) => {
        try {
          const msg = JSON.parse(event.data as string) as {
            type?: string;
            text?: string;
            message?: string;
          };
          if (msg.type === "interim" && msg.text) {
            setInterimText(msg.text);
          } else if (msg.type === "transcript" && msg.text) {
            const next = appendLiveSegment(
              segmentsRef.current,
              msg.text,
              elapsedRef.current
            );
            segmentsRef.current = next;
            setSegments(next);
            setInterimText("");
          } else if (msg.type === "error" && msg.message) {
            setErrorMessage(msg.message);
            cleanupLiveAudio();
            setRecordingState("idle");
          }
        } catch {
          // Ignore malformed WS message
        }
      };

      ws.onerror = () => {
        setErrorMessage("Live transcription connection interrupted.");
        cleanupLiveAudio();
        setRecordingState("idle");
      };

      processor.onaudioprocess = (e) => {
        if (isPausedRef.current || ws.readyState !== WebSocket.OPEN) return;
        const input = e.inputBuffer.getChannelData(0);
        const base64Pcm = downsampleTo16kPcmBase64(input, audioCtx.sampleRate);
        ws.send(JSON.stringify({ audio: base64Pcm }));
      };
    } catch (err) {
      cleanupLiveAudio();
      setRecordingState("idle");
      const msg =
        err instanceof Error ? err.message : "Could not access microphone.";
      setErrorMessage(
        msg.toLowerCase().includes("permission") ||
          msg.toLowerCase().includes("denied")
          ? "Microphone permission was denied. Allow access or switch to Audio File."
          : `Unable to start microphone: ${msg}`
      );
    }
  };

  const handlePauseLive = () => {
    isPausedRef.current = true;
    setRecordingState("paused");
  };

  const handleResumeLive = () => {
    isPausedRef.current = false;
    setRecordingState("recording");
  };

  const handleStopLive = () => {
    if (interimText.trim()) {
      const next = appendLiveSegment(
        segmentsRef.current,
        interimText,
        elapsedRef.current
      );
      segmentsRef.current = next;
      setSegments(next);
      setInterimText("");
    }
    cleanupLiveAudio();
    setRecordingState("idle");
  };

  const handleSelectFile = (file: File) => {
    const check = validateAudioFile(file);
    if (!check.valid) {
      setFileError(check.error || "Invalid audio file.");
      return;
    }
    setFileError(null);
    setErrorMessage(null);
    if (selectedFileUrl) {
      URL.revokeObjectURL(selectedFileUrl);
    }
    setSelectedFile(file);
    setSelectedFileUrl(URL.createObjectURL(file));
  };

  const handleClearFile = () => {
    if (selectedFileUrl) {
      URL.revokeObjectURL(selectedFileUrl);
    }
    setSelectedFile(null);
    setSelectedFileUrl(null);
    setFileError(null);
  };

  const readAudioDuration = (url: string | null): Promise<number> => {
    return new Promise((resolve) => {
      if (!url) {
        resolve(0);
        return;
      }
      const audio = new Audio(url);
      audio.addEventListener("loadedmetadata", () => {
        resolve(Number.isFinite(audio.duration) ? Math.round(audio.duration) : 0);
      });
      audio.addEventListener("error", () => resolve(0));
    });
  };

  const handleTranscribeFile = async () => {
    if (!selectedFile) {
      setFileError("Please select an audio file first.");
      return;
    }
    setFileError(null);
    setErrorMessage(null);
    setRecordingState("processing");
    setInterimText("");
    setActiveTab("original");
    setTranslatedLanguage(null);

    try {
      const durationSec = await readAudioDuration(selectedFileUrl);
      const mimeType = selectedFile.type || "audio/mpeg";

      const resp = await fetch("/api/transcribe", {
        method: "POST",
        headers: {
          "Content-Type": mimeType,
          "X-Audio-Mime": mimeType,
        },
        body: selectedFile,
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Failed to transcribe audio file.");
      }

      const text = (data.text || "").trim();
      const builtSegments = buildSrtSegments(text, durationSec);
      setSegments(builtSegments);
      segmentsRef.current = builtSegments;
      setElapsedSeconds(durationSec);
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Audio transcription failed."
      );
    } finally {
      setRecordingState("idle");
    }
  };

  const handleTranslate = async () => {
    if (segments.length === 0) return;
    setIsTranslating(true);
    setErrorMessage(null);

    try {
      const resp = await fetch("/api/translate", {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          targetLanguage,
          segments: segments.map((s) => ({ index: s.index, text: s.text })),
        }),
      });

      const data = await resp.json();
      if (!resp.ok) {
        throw new Error(data.error || "Translation failed.");
      }

      const updated = applySegmentTranslations(
        segments,
        Array.isArray(data.translations) ? data.translations : []
      );
      setSegments(updated);
      segmentsRef.current = updated;
      setTranslatedLanguage(targetLanguage);
      setActiveTab("translated");
    } catch (err) {
      setErrorMessage(
        err instanceof Error ? err.message : "Unable to translate transcript."
      );
    } finally {
      setIsTranslating(false);
    }
  };

  const useTranslatedExport =
    activeTab === "translated" &&
    segments.some((s) => Boolean(s.translatedText?.trim()));

  const handleDownloadTxt = () => {
    const content = formatTimestampedTxtExport(segments, useTranslatedExport);
    if (!content) return;
    const baseName = selectedFile?.name
      ? selectedFile.name.replace(/\.[^.]+$/, "")
      : "voca-transcript";
    const suffix = useTranslatedExport && translatedLanguage ? `-${translatedLanguage.toLowerCase()}` : "";
    const blob = new Blob([content], { type: "text/plain;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${baseName}${suffix}.txt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleDownloadSrt = () => {
    const content = formatSrtFromSegments(segments, useTranslatedExport);
    if (!content) return;
    const baseName = selectedFile?.name
      ? selectedFile.name.replace(/\.[^.]+$/, "")
      : "voca-subtitles";
    const suffix = useTranslatedExport && translatedLanguage ? `-${translatedLanguage.toLowerCase()}` : "";
    const blob = new Blob([content], { type: "application/x-subrip;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const link = document.createElement("a");
    link.href = url;
    link.download = `${baseName}${suffix}.srt`;
    document.body.appendChild(link);
    link.click();
    link.remove();
    URL.revokeObjectURL(url);
  };

  const handleLoadSample = () => {
    setErrorMessage(null);
    setSegments(SAMPLE_SEGMENTS);
    segmentsRef.current = SAMPLE_SEGMENTS;
    setElapsedSeconds(18);
    setActiveTab("original");
    setTranslatedLanguage(null);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#F8FAFC] dark:bg-[#0D1117] text-slate-900 dark:text-slate-100">
      <Header
        onSelectMode={(m) => {
          setMode(m);
          setErrorMessage(null);
        }}
        onClear={handleClear}
      />

      <main className="flex-1 w-full max-w-5xl mx-auto px-4 sm:px-6 py-6 sm:py-10 flex flex-col justify-center">
        <section id="studio" className="space-y-6">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h1 className="font-display text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 dark:text-white text-balance">
                Simple live transcriber
              </h1>
              <p className="text-sm text-slate-600 dark:text-slate-400 mt-1">
                Speak in any language with timestamps, instant translation, and SRT export.
              </p>
            </div>

            <button
              type="button"
              onClick={toggleTheme}
              aria-label={isDark ? "Switch to light theme" : "Switch to dark theme"}
              className="min-h-[42px] px-3.5 py-2 rounded-xl border border-slate-200 dark:border-slate-800 bg-white dark:bg-[#161B22] text-slate-700 dark:text-slate-200 hover:bg-slate-50 dark:hover:bg-slate-800 text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isDark ? (
                <>
                  <Sun className="w-4 h-4" />
                  <span>Light</span>
                </>
              ) : (
                <>
                  <Moon className="w-4 h-4" />
                  <span>Dark</span>
                </>
              )}
            </button>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            <div className="lg:col-span-5 flex flex-col">
              <CaptureDeck
                mode={mode}
                onModeChange={(m) => {
                  setMode(m);
                  setFileError(null);
                }}
                recordingState={recordingState}
                elapsedSeconds={elapsedSeconds}
                analyser={analyser}
                isDark={isDark}
                selectedFile={selectedFile}
                selectedFileUrl={selectedFileUrl}
                fileError={fileError}
                onSelectFile={handleSelectFile}
                onClearFile={handleClearFile}
                onStartLive={handleStartLive}
                onPauseLive={handlePauseLive}
                onResumeLive={handleResumeLive}
                onStopLive={handleStopLive}
                onTranscribeFile={handleTranscribeFile}
              />
            </div>

            <div className="lg:col-span-7 flex flex-col">
              <TranscriptWorkspace
                segments={segments}
                interimText={interimText}
                recordingState={recordingState}
                elapsedSeconds={elapsedSeconds}
                activeTab={activeTab}
                onTabChange={setActiveTab}
                targetLanguage={targetLanguage}
                onTargetLanguageChange={setTargetLanguage}
                translatedLanguage={translatedLanguage}
                isTranslating={isTranslating}
                onTranslate={handleTranslate}
                errorMessage={errorMessage}
                onDismissError={() => setErrorMessage(null)}
                onDownloadTxt={handleDownloadTxt}
                onDownloadSrt={handleDownloadSrt}
                onLoadSample={handleLoadSample}
              />
            </div>
          </div>
        </section>
      </main>
    </div>
  );
}
