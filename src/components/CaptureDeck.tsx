import { useRef, useState, type ChangeEvent, type DragEvent } from "react";
import {
  FileAudio,
  Loader2,
  Mic,
  Pause,
  Play,
  Square,
  Upload,
  X,
} from "lucide-react";
import type { CaptureMode, RecordingState } from "../types/transcript";
import { formatDuration } from "../utils/transcriptUtils";
import { WaveformCanvas } from "./WaveformCanvas";

interface CaptureDeckProps {
  mode: CaptureMode;
  onModeChange: (mode: CaptureMode) => void;
  recordingState: RecordingState;
  elapsedSeconds: number;
  analyser: AnalyserNode | null;
  isDark: boolean;
  selectedFile: File | null;
  selectedFileUrl: string | null;
  fileError: string | null;
  onSelectFile: (file: File) => void;
  onClearFile: () => void;
  onStartLive: () => void;
  onPauseLive: () => void;
  onResumeLive: () => void;
  onStopLive: () => void;
  onTranscribeFile: () => void;
}

export function CaptureDeck({
  mode,
  onModeChange,
  recordingState,
  elapsedSeconds,
  analyser,
  isDark,
  selectedFile,
  selectedFileUrl,
  fileError,
  onSelectFile,
  onClearFile,
  onStartLive,
  onPauseLive,
  onResumeLive,
  onStopLive,
  onTranscribeFile,
}: CaptureDeckProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [isDragging, setIsDragging] = useState(false);

  const isBusy =
    recordingState === "recording" ||
    recordingState === "paused" ||
    recordingState === "connecting" ||
    recordingState === "processing";

  const handleFileInput = (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) onSelectFile(file);
    e.target.value = "";
  };

  const handleDrop = (e: DragEvent<HTMLDivElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (file) onSelectFile(file);
  };

  return (
    <section
      aria-label="Audio capture deck"
      className="flex-1 bg-white dark:bg-[#161B22] border border-slate-200/90 dark:border-slate-800 rounded-3xl p-5 sm:p-6 flex flex-col justify-between gap-5"
    >
      <div className="space-y-5">
        <div
          role="tablist"
          aria-label="Capture mode"
          className="grid grid-cols-2 p-1 bg-slate-100 dark:bg-[#0D1117] rounded-2xl border border-slate-200/70 dark:border-slate-800"
        >
          <button
            type="button"
            role="tab"
            aria-selected={mode === "live"}
            disabled={isBusy}
            onClick={() => onModeChange("live")}
            className={`min-h-[44px] px-3 py-2 text-sm font-medium rounded-xl flex items-center justify-center gap-2 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              mode === "live"
                ? "bg-white dark:bg-[#1E242E] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Mic className="w-4 h-4 shrink-0" />
            <span>Live Mic</span>
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={mode === "file"}
            disabled={isBusy}
            onClick={() => onModeChange("file")}
            className={`min-h-[44px] px-3 py-2 text-sm font-medium rounded-xl flex items-center justify-center gap-2 transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer disabled:opacity-50 ${
              mode === "file"
                ? "bg-white dark:bg-[#1E242E] text-slate-900 dark:text-white shadow-xs"
                : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
            }`}
          >
            <Upload className="w-4 h-4 shrink-0" />
            <span>Audio File</span>
          </button>
        </div>

        {mode === "live" ? (
          <div className="space-y-5">
            <div className="bg-slate-50 dark:bg-[#0D1117] rounded-2xl px-4 py-4 space-y-3">
              <div className="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400">
                <span className="font-medium text-slate-700 dark:text-slate-200">
                  {recordingState === "recording"
                    ? "Listening live"
                    : recordingState === "paused"
                      ? "Paused"
                      : recordingState === "connecting"
                        ? "Connecting..."
                        : "Ready"}
                </span>
                <span className="font-mono tabular-nums text-slate-700 dark:text-slate-300">
                  {formatDuration(elapsedSeconds)}
                </span>
              </div>

              <WaveformCanvas
                analyser={analyser}
                isActive={recordingState === "recording" || recordingState === "paused"}
                isPaused={recordingState === "paused"}
                isDark={isDark}
              />
            </div>

            <div className="flex items-center justify-center gap-3">
              {recordingState === "idle" && (
                <button
                  type="button"
                  onClick={onStartLive}
                  className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] text-white font-medium text-base flex items-center justify-center gap-2.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#161B22]"
                >
                  <Mic className="w-5 h-5 shrink-0" />
                  <span>Start Live Transcribe</span>
                </button>
              )}

              {recordingState === "connecting" && (
                <button
                  type="button"
                  disabled
                  className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-blue-600/80 text-white font-medium text-base flex items-center justify-center gap-2.5"
                >
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                  <span>Connecting...</span>
                </button>
              )}

              {(recordingState === "recording" || recordingState === "paused") && (
                <>
                  <button
                    type="button"
                    onClick={recordingState === "recording" ? onPauseLive : onResumeLive}
                    className="flex-1 min-h-[54px] px-4 py-3.5 rounded-2xl bg-slate-100 hover:bg-slate-200 dark:bg-[#0D1117] dark:hover:bg-slate-800 text-slate-900 dark:text-white border border-slate-200 dark:border-slate-700 font-medium text-sm flex items-center justify-center gap-2 transition-colors cursor-pointer"
                  >
                    {recordingState === "recording" ? (
                      <>
                        <Pause className="w-4 h-4 shrink-0" />
                        <span>Pause</span>
                      </>
                    ) : (
                      <>
                        <Play className="w-4 h-4 shrink-0" />
                        <span>Resume</span>
                      </>
                    )}
                  </button>

                  <button
                    type="button"
                    onClick={onStopLive}
                    className="flex-1 min-h-[54px] px-4 py-3.5 rounded-2xl bg-red-600 hover:bg-red-700 active:scale-[0.98] text-white font-medium text-sm flex items-center justify-center gap-2 transition-all duration-150 cursor-pointer"
                  >
                    <Square className="w-4 h-4 fill-current shrink-0" />
                    <span>Stop</span>
                  </button>
                </>
              )}
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            <input
              ref={fileInputRef}
              type="file"
              accept="audio/*,video/mp4,video/webm,.mp3,.wav,.m4a,.ogg,.flac,.aac,.opus,.webm"
              onChange={handleFileInput}
              aria-label="Choose audio file to transcribe"
              className="sr-only"
            />

            {!selectedFile ? (
              <div
                onDragOver={(e) => {
                  e.preventDefault();
                  setIsDragging(true);
                }}
                onDragLeave={() => setIsDragging(false)}
                onDrop={handleDrop}
                className={`rounded-2xl border-2 border-dashed px-4 py-7 text-center transition-colors ${
                  isDragging
                    ? "border-blue-500 bg-blue-50/70 dark:bg-blue-950/20"
                    : "border-slate-300 dark:border-slate-700 bg-slate-50/70 dark:bg-[#0D1117]"
                }`}
              >
                <div className="w-11 h-11 rounded-2xl bg-blue-50 dark:bg-blue-950/40 text-blue-600 dark:text-blue-400 flex items-center justify-center mx-auto mb-2.5">
                  <FileAudio className="w-5 h-5" />
                </div>
                <p className="text-sm font-medium text-slate-900 dark:text-white">
                  Drop audio file here
                </p>
                <p className="text-xs text-slate-500 dark:text-slate-400 mt-1">
                  MP3, WAV, M4A, WEBM, OGG
                </p>
                <button
                  type="button"
                  onClick={() => fileInputRef.current?.click()}
                  className="mt-4 min-h-[42px] px-4 py-2 rounded-xl bg-white dark:bg-[#1E242E] border border-slate-200 dark:border-slate-700 text-sm font-medium text-slate-900 dark:text-white hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
                >
                  Browse File
                </button>
              </div>
            ) : (
              <div className="rounded-2xl bg-slate-50 dark:bg-[#0D1117] p-4 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-slate-900 dark:text-white truncate">
                      {selectedFile.name}
                    </p>
                    <p className="text-xs text-slate-500 dark:text-slate-400 tabular-nums">
                      {(selectedFile.size / (1024 * 1024)).toFixed(2)} MB
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onClearFile}
                    disabled={recordingState === "processing"}
                    aria-label={`Remove ${selectedFile.name}`}
                    className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-slate-500 hover:text-slate-900 dark:text-slate-400 dark:hover:text-white hover:bg-slate-200/60 dark:hover:bg-slate-800 transition-colors cursor-pointer disabled:opacity-40"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>

                {selectedFileUrl && (
                  <audio controls src={selectedFileUrl} className="w-full h-10" />
                )}
              </div>
            )}

            {fileError && (
              <p role="alert" className="text-xs font-medium text-red-600 dark:text-red-400">
                {fileError}
              </p>
            )}

            <button
              type="button"
              onClick={onTranscribeFile}
              disabled={recordingState === "processing"}
              className="w-full min-h-[54px] px-5 py-3.5 rounded-2xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white font-medium text-base flex items-center justify-center gap-2.5 transition-all duration-150 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#161B22]"
            >
              {recordingState === "processing" ? (
                <>
                  <Loader2 className="w-5 h-5 animate-spin shrink-0" />
                  <span>Transcribing...</span>
                </>
              ) : (
                <span>Transcribe Audio</span>
              )}
            </button>
          </div>
        )}
      </div>

      <p className="text-xs text-slate-500 dark:text-slate-400 pt-3 border-t border-slate-200/70 dark:border-slate-800 text-center">
        All languages auto-detected automatically
      </p>
    </section>
  );
}
