import { useEffect, useMemo, useRef, useState } from "react";
import {
  Activity, AudioLines, Check, ChevronDown, CloudOff, Copy, Download,
  FileAudio, FileText, HardDrive, LoaderCircle, Mic, Moon,
  ShieldCheck, Sparkles, Sun, Upload, X
} from "lucide-react";
import type { TranscriptSegment, WorkerReply } from "./types";
import { formatClock, resampleTo16k } from "./utils/audio";
import { formatSrt, formatTxt } from "./utils/exports";

type Theme = "dark" | "light";

const LANGUAGES = [
  ["auto", "Auto-detect language"], ["bengali", "Bengali"], ["english", "English"],
  ["arabic", "Arabic"], ["urdu", "Urdu"], ["hindi", "Hindi"], ["spanish", "Spanish"],
  ["french", "French"], ["german", "German"], ["portuguese", "Portuguese"],
  ["russian", "Russian"], ["turkish", "Turkish"], ["indonesian", "Indonesian"],
  ["malay", "Malay"], ["japanese", "Japanese"], ["chinese", "Chinese"],
  ["korean", "Korean"], ["thai", "Thai"], ["vietnamese", "Vietnamese"],
  ["persian", "Persian"], ["tamil", "Tamil"], ["telugu", "Telugu"],
  ["swahili", "Swahili"], ["italian", "Italian"], ["dutch", "Dutch"]
] as const;

function formatBytes(bytes: number): string {
  if (bytes < 1024 * 1024) return Math.max(1, Math.round(bytes / 1024)) + " KB";
  return (bytes / (1024 * 1024)).toFixed(1) + " MB";
}

function safeFileName(name: string): string {
  return name.replace(/\.[^.]+$/, "").replace(/[^\p{L}\p{N}-]+/gu, "-").replace(/^-+|-+$/g, "") || "voca-transcript";
}

function saveFile(name: string, content: string, type: string) {
  const url = URL.createObjectURL(new Blob([content], { type: type }));
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = name;
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export default function App() {
  const [theme, setTheme] = useState<Theme>(() => {
    try { return localStorage.getItem("voca_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const [engineReady, setEngineReady] = useState(false);
  const [selectedFile, setSelectedFile] = useState<File | null>(null);
  const [fileUrl, setFileUrl] = useState<string | null>(null);
  const [language, setLanguage] = useState<string>("auto");
  const [segments, setSegments] = useState<TranscriptSegment[]>([]);
  const [isRecording, setIsRecording] = useState(false);
  const [recordSeconds, setRecordSeconds] = useState(0);
  const [isWorking, setIsWorking] = useState(false);
  const [progress, setProgress] = useState(0);
  const [phase, setPhase] = useState("Ready for offline transcription");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [dragging, setDragging] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);
  const workerRef = useRef<Worker | null>(null);
  const recorderRef = useRef<MediaRecorder | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const recordTimerRef = useRef<number | null>(null);
  const recordStartRef = useRef(0);

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try { localStorage.setItem("voca_theme", theme); } catch { /* storage is optional */ }
  }, [theme]);

  useEffect(() => {
    let active = true;
    fetch("/models/whisper-tiny/config.json", { method: "HEAD", cache: "no-store" })
      .then((response) => { if (active) setEngineReady(response.ok); })
      .catch(() => { if (active) setEngineReady(false); });
    if (import.meta.env.PROD && "serviceWorker" in navigator) {
      navigator.serviceWorker.register("/sw.js").catch(() => undefined);
    }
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
    return () => {
      workerRef.current?.terminate();
      if (recordTimerRef.current !== null) window.clearInterval(recordTimerRef.current);
      streamRef.current?.getTracks().forEach((track) => track.stop());
      if (recorderRef.current && recorderRef.current.state !== "inactive") recorderRef.current.stop();
    };
  }, []);

  const wordCount = useMemo(
    () => segments.reduce((count, item) => count + (item.text.trim().match(/\S+/g) ?? []).length, 0),
    [segments]
  );
  const totalDuration = segments.length ? segments[segments.length - 1].endSec : 0;

  function acceptFile(file?: File) {
    if (!file) return;
    setError(null);
    if (file.size <= 0) {
      setError("This file is empty. Choose another audio recording.");
      return;
    }
    if (file.size > 150 * 1024 * 1024) {
      setError("For a smooth experience on an 8 GB PC, choose an audio file smaller than 150 MB.");
      return;
    }
    if (!file.type.startsWith("audio/") && !/\.(mp3|wav|m4a|aac|ogg|oga|flac|webm|opus)$/i.test(file.name)) {
      setError("Choose an audio file such as MP3, WAV, M4A, OGG, FLAC or WEBM.");
      return;
    }
    setSelectedFile(file);
    setSegments([]);
    setPhase("Audio ready");
    setProgress(0);
  }

  async function startRecording() {
    setError(null);
    if (!navigator.mediaDevices?.getUserMedia || typeof MediaRecorder === "undefined") {
      setError("Microphone recording is not available in this browser. Use the audio file option instead.");
      return;
    }
    try {
      const stream = await navigator.mediaDevices.getUserMedia({ audio: true });
      streamRef.current = stream;
      const preferred = "audio/webm;codecs=opus";
      const mimeType = MediaRecorder.isTypeSupported(preferred) ? preferred : "audio/webm";
      const recorder = new MediaRecorder(stream, { mimeType: mimeType });
      const chunks: Blob[] = [];
      recorder.ondataavailable = (event) => { if (event.data.size) chunks.push(event.data); };
      recorder.onstop = () => {
        const blob = new Blob(chunks, { type: recorder.mimeType || "audio/webm" });
        if (blob.size) {
          const file = new File([blob], "Voca-recording-" + new Date().toISOString().replace(/[:.]/g, "-") + ".webm", { type: blob.type });
          setSelectedFile(file);
          setSegments([]);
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
      recordTimerRef.current = window.setInterval(
        () => setRecordSeconds(Math.floor((Date.now() - recordStartRef.current) / 1000)),
        250
      );
    } catch (reason) {
      const message = reason instanceof Error ? reason.message : "Microphone access failed.";
      setError("Could not start recording: " + message);
    }
  }

  function stopRecording() {
    const recorder = recorderRef.current;
    if (recorder && recorder.state !== "inactive") recorder.stop();
  }

  function cancelJob() {
    workerRef.current?.terminate();
    workerRef.current = null;
    setIsWorking(false);
    setProgress(0);
    setPhase("Transcription cancelled");
  }

  async function transcribe() {
    if (!selectedFile || isWorking) return;
    setError(null);
    setSegments([]);
    setProgress(0);
    setIsWorking(true);
    setPhase("Decoding audio on this device…");

    let audioContext: AudioContext | null = null;
    try {
      audioContext = new AudioContext();
      const buffer = await selectedFile.arrayBuffer();
      const decoded = await audioContext.decodeAudioData(buffer);
      if (decoded.duration > 60 * 60) {
        throw new Error("This recording is longer than 60 minutes. Split it into shorter files for reliable processing on this PC.");
      }
      const samples = resampleTo16k(decoded);
      await audioContext.close();
      audioContext = null;

      setPhase("Starting local Whisper engine…");
      const worker = new Worker(new URL("./workers/transcriber.worker.ts", import.meta.url), { type: "module" });
      workerRef.current = worker;

      worker.onmessage = (event: MessageEvent<WorkerReply>) => {
        const message = event.data;
        if (message.type === "status") {
          setPhase(message.message);
        } else if (message.type === "progress") {
          const raw = Number(message.progress);
          setProgress(Number.isFinite(raw) ? Math.max(0, Math.min(100, raw > 1 ? raw : raw * 100)) : 0);
          if (message.file) setPhase("Loading local model · " + message.file);
        } else if (message.type === "complete") {
          worker.terminate();
          workerRef.current = null;
          setSegments(message.segments);
          setIsWorking(false);
          setProgress(100);
          setPhase(message.segments.length ? "Transcription complete · processed locally" : "No speech was detected");
          if (!message.segments.length) setError("No speech was detected. Try a clearer recording or select the spoken language.");
        } else if (message.type === "error") {
          worker.terminate();
          workerRef.current = null;
          setIsWorking(false);
          setError(message.message);
          setPhase("Ready");
        }
      };
      worker.onerror = (event) => {
        worker.terminate();
        workerRef.current = null;
        setIsWorking(false);
        setError(event.message || "The offline transcription engine stopped unexpectedly.");
        setPhase("Ready");
      };
      worker.postMessage({ type: "transcribe", audio: samples, language: language }, [samples.buffer as ArrayBuffer]);
    } catch (reason) {
      if (audioContext) await audioContext.close().catch(() => undefined);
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

  function clearSession() {
    workerRef.current?.terminate();
    workerRef.current = null;
    setIsWorking(false);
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
    setSelectedFile(null);
    setSegments([]);
    setRecordSeconds(0);
    setError(null);
    setProgress(0);
    setPhase("Ready for offline transcription");
  }

  const baseName = safeFileName(selectedFile?.name ?? "voca-transcript");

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

      <main className="relative z-10 mx-auto max-w-[1440px] px-4 pb-12 pt-9 sm:px-8 sm:pt-12">
        <section className="mb-8 flex flex-col justify-between gap-5 lg:mb-10 lg:flex-row lg:items-end">
          <div className="max-w-2xl">
            <div className="eyebrow"><Sparkles size={13} /> ON-DEVICE SPEECH RECOGNITION</div>
            <h1 className="mt-4 text-[34px] font-semibold leading-[1.08] tracking-[-0.055em] text-white sm:text-[48px]">
              Your voice.<br className="sm:hidden" /> Your words. <span className="heading-gradient">Your privacy.</span>
            </h1>
            <p className="mt-4 max-w-xl text-[14px] leading-7 text-slate-400 sm:text-[15px]">
              Turn recordings into clean, timestamped text. Powered by a local multilingual Whisper model — no accounts, cloud uploads or API keys.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <div className="trust-chip"><ShieldCheck size={15} /> Stays on this device</div>
            <div className="trust-chip"><HardDrive size={15} /> Local AI engine</div>
          </div>
        </section>

        <div className="grid grid-cols-1 items-start gap-5 xl:grid-cols-[minmax(320px,0.78fr)_minmax(0,1.22fr)]">
          <section className="panel overflow-hidden">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">01 / INPUT</div>
                <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-white">Bring your audio</h2>
              </div>
              <div className="panel-icon"><FileAudio size={18} /></div>
            </div>
            <div className="p-5 sm:p-6">
              <div
                className={"drop-zone " + (dragging ? "drop-zone-active" : "")}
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
                <div className="upload-icon"><Upload size={22} /></div>
                <div className="mt-4 text-[14px] font-semibold text-slate-100">Drop an audio file here</div>
                <div className="mt-1.5 text-[12px] text-slate-500">or browse your device to choose a recording</div>
                <button className="primary-outline mt-5" type="button" onClick={() => fileInputRef.current?.click()}>
                  <Upload size={15} /> Choose audio
                </button>
                <div className="mt-4 text-[10px] font-medium tracking-wide text-slate-600">MP3 · WAV · M4A · AAC · OGG · FLAC · WEBM</div>
              </div>

              <div className="my-5 flex items-center gap-3">
                <div className="h-px flex-1 bg-white/[0.07]" />
                <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-slate-600">OR RECORD</span>
                <div className="h-px flex-1 bg-white/[0.07]" />
              </div>

              <div className="record-card">
                <div className="flex min-w-0 items-center gap-3">
                  <div className={"record-icon " + (isRecording ? "record-icon-active" : "")}>
                    <Mic size={18} />
                  </div>
                  <div className="min-w-0">
                    <div className="text-[13px] font-semibold text-slate-200">Microphone recording</div>
                    <div className="mt-1 text-[11px] text-slate-500">{isRecording ? "Recording locally · " + formatClock(recordSeconds) : "Capture first, transcribe when ready"}</div>
                  </div>
                </div>
                <button type="button" onClick={isRecording ? stopRecording : startRecording} disabled={isWorking} className={isRecording ? "record-stop" : "record-start"}>
                  {isRecording ? <><span className="record-square" /> Stop</> : <><Mic size={14} /> Record</>}
                </button>
              </div>

              {selectedFile && (
                <div className="file-card mt-5">
                  <div className="file-type-icon"><FileAudio size={17} /></div>
                  <div className="min-w-0 flex-1">
                    <div className="truncate text-[12px] font-semibold text-slate-200">{selectedFile.name}</div>
                    <div className="mt-1 text-[10px] text-slate-500">{formatBytes(selectedFile.size)} · Ready on this device</div>
                  </div>
                  <button type="button" className="subtle-icon" onClick={() => setSelectedFile(null)} aria-label="Remove audio" disabled={isWorking}><X size={15} /></button>
                </div>
              )}

              {fileUrl && <audio className="mt-4 h-10 w-full" controls src={fileUrl} />}

              <div className="mt-6">
                <label htmlFor="language" className="mb-2 block text-[11px] font-semibold uppercase tracking-[0.13em] text-slate-500">Spoken language</label>
                <div className="select-wrap">
                  <select id="language" value={language} onChange={(event) => setLanguage(event.target.value)} disabled={isWorking}>
                    {LANGUAGES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                  </select>
                  <ChevronDown size={15} />
                </div>
                <p className="mt-2 text-[10px] leading-5 text-slate-600">Auto-detect works for multilingual speech. Choose a language to guide recognition when known.</p>
              </div>

              <button type="button" className="transcribe-button mt-6" onClick={transcribe} disabled={!selectedFile || isWorking || !engineReady}>
                {isWorking ? <><LoaderCircle size={17} className="animate-spin" /> Transcribing on this device…</> : <><Activity size={17} /> Transcribe offline <span className="button-arrow">→</span></>}
              </button>
              {isWorking && (
                <div className="mt-4 rounded-xl border border-cyan-300/10 bg-cyan-300/[0.04] p-3.5">
                  <div className="flex items-center justify-between gap-3 text-[11px]">
                    <span className="truncate font-medium text-cyan-100">{phase}</span>
                    <span className="shrink-0 tabular-nums text-cyan-300">{Math.round(progress)}%</span>
                  </div>
                  <div className="progress-track mt-3"><div className="progress-fill" style={{ width: Math.max(progress, 3) + "%" }} /></div>
                  <button type="button" className="mt-3 text-[11px] font-medium text-slate-500 hover:text-white" onClick={cancelJob}>Cancel transcription</button>
                </div>
              )}
              {!engineReady && <p className="mt-3 text-[11px] leading-5 text-amber-300">Offline model files are missing. Run the one-time model setup/build before using Voca.</p>}
              {error && <div role="alert" className="error-box mt-4"><X size={15} /><span>{error}</span><button onClick={() => setError(null)} aria-label="Dismiss error"><X size={13} /></button></div>}
            </div>
            <div className="panel-footer"><CloudOff size={14} /> Audio is processed locally and is never uploaded.</div>
          </section>

          <section className="panel transcript-panel">
            <div className="panel-heading">
              <div>
                <div className="section-kicker">02 / TRANSCRIPT</div>
                <h2 className="mt-1 text-[18px] font-semibold tracking-tight text-white">Your words, clearly captured</h2>
              </div>
              <div className="flex items-center gap-2">
                <div className="live-tag"><span className="status-dot" /> PRIVATE</div>
                <button type="button" className="subtle-icon" onClick={clearSession} title="Clear session" aria-label="Clear session"><X size={16} /></button>
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-white/[0.06] px-5 py-3.5 sm:px-6">
              <div className="flex items-center gap-4 text-[11px] text-slate-500">
                <span className="inline-flex items-center gap-1.5"><FileText size={13} /> {segments.length} segments</span>
                <span>{wordCount} words</span>
                <span>{formatClock(totalDuration)}</span>
              </div>
              <div className="flex items-center gap-1.5">
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={copyTranscript}>{copied ? <Check size={14} /> : <Copy size={14} />}<span>{copied ? "Copied" : "Copy"}</span></button>
                <button type="button" className="toolbar-button" disabled={!segments.length} onClick={() => saveFile(baseName + ".txt", formatTxt(segments), "text/plain;charset=utf-8")}><Download size={14} /><span>TXT</span></button>
                <button type="button" className="toolbar-button toolbar-primary" disabled={!segments.length} onClick={() => saveFile(baseName + ".srt", formatSrt(segments), "application/x-subrip;charset=utf-8")}><Download size={14} /><span>SRT</span></button>
              </div>
            </div>

            <div className="transcript-scroll">
              {segments.length ? (
                <div className="space-y-1.5">
                  {segments.map((segment, index) => (
                    <div className="transcript-row" key={segment.id}>
                      <span className="timestamp">{formatClock(segment.startSec)}</span>
                      <textarea
                        aria-label={"Edit transcript segment " + (index + 1)}
                        rows={Math.max(1, Math.min(4, Math.ceil(segment.text.length / 78)))}
                        value={segment.text}
                        onChange={(event) => updateSegment(index, event.target.value)}
                        spellCheck
                        className="transcript-edit"
                      />
                    </div>
                  ))}
                </div>
              ) : (
                <div className="empty-state">
                  <div className="empty-orbit"><div><AudioLines size={26} /></div></div>
                  <h3>{isWorking ? "Listening to every detail" : "Your transcript starts here"}</h3>
                  <p>{isWorking ? phase : "Choose a recording or capture your voice. Your transcription will appear here, with timestamps and editable text."}</p>
                  <div className="empty-note"><ShieldCheck size={14} /> Private by design · No cloud processing</div>
                </div>
              )}
            </div>

            <div className="panel-footer justify-between">
              <span className="inline-flex items-center gap-2"><span className="tiny-wave"><i /><i /><i /><i /><i /></span> {phase}</span>
              <span className="hidden sm:inline">Whisper Tiny · Multilingual · Q8</span>
            </div>
          </section>
        </div>

        <section className="mt-5 grid grid-cols-1 gap-3 md:grid-cols-3">
          <div className="feature-tile"><div className="feature-icon"><HardDrive size={16} /></div><div><div className="text-[12px] font-semibold text-slate-200">On-device AI</div><div className="mt-1 text-[10px] text-slate-500">No API keys or cloud accounts</div></div></div>
          <div className="feature-tile"><div className="feature-icon"><AudioLines size={16} /></div><div><div className="text-[12px] font-semibold text-slate-200">Multilingual Whisper</div><div className="mt-1 text-[10px] text-slate-500">Bangla, English, Arabic and more</div></div></div>
          <div className="feature-tile"><div className="feature-icon"><ShieldCheck size={16} /></div><div><div className="text-[12px] font-semibold text-slate-200">Private workspace</div><div className="mt-1 text-[10px] text-slate-500">Audio stays on your computer</div></div></div>
        </section>

        <footer className="mt-8 flex flex-col items-center justify-between gap-2 border-t border-white/[0.06] pt-5 text-[10px] text-slate-600 sm:flex-row">
          <span>VOCA · LOCAL SPEECH WORKSPACE</span>
          <span>Designed for focused work. Built to stay offline.</span>
        </footer>
      </main>
    </div>
  );
}
