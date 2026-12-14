import { useEffect, useRef, useState } from "react";
import {
  AlertCircle,
  Check,
  Copy,
  Download,
  Languages,
  Loader2,
  Mic,
  X,
} from "lucide-react";
import type {
  RecordingState,
  SubtitleSegment,
  TranscriptTab,
} from "../types/transcript";
import {
  ALL_TRANSLATION_LANGUAGES,
  countMultilingualWords,
  formatDuration,
  formatTimestampedTxtExport,
} from "../utils/transcriptUtils";

interface TranscriptWorkspaceProps {
  segments: SubtitleSegment[];
  interimText: string;
  recordingState: RecordingState;
  elapsedSeconds: number;
  activeTab: TranscriptTab;
  onTabChange: (tab: TranscriptTab) => void;
  targetLanguage: string;
  onTargetLanguageChange: (lang: string) => void;
  translatedLanguage: string | null;
  isTranslating: boolean;
  onTranslate: () => void;
  errorMessage: string | null;
  onDismissError: () => void;
  onDownloadTxt: () => void;
  onDownloadSrt: () => void;
  onLoadSample: () => void;
}

export function TranscriptWorkspace({
  segments,
  interimText,
  recordingState,
  elapsedSeconds,
  activeTab,
  onTabChange,
  targetLanguage,
  onTargetLanguageChange,
  translatedLanguage,
  isTranslating,
  onTranslate,
  errorMessage,
  onDismissError,
  onDownloadTxt,
  onDownloadSrt,
  onLoadSample,
}: TranscriptWorkspaceProps) {
  const [copied, setCopied] = useState(false);
  const scrollRef = useRef<HTMLDivElement | null>(null);

  const isLive = recordingState === "recording" || recordingState === "paused";
  const isProcessing = recordingState === "processing";
  const hasSegments = segments.length > 0;
  const hasContent = hasSegments || Boolean(interimText.trim());
  const hasTranslation = segments.some((s) => Boolean(s.translatedText?.trim()));

  const showTranslated = activeTab === "translated";
  const combinedWordText = segments
    .map((s) => (showTranslated && hasTranslation ? s.translatedText || s.text : s.text))
    .concat(interimText ? [interimText] : [])
    .join(" ");
  const wordCount = countMultilingualWords(combinedWordText);

  useEffect(() => {
    if (scrollRef.current && isLive) {
      scrollRef.current.scrollTop = scrollRef.current.scrollHeight;
    }
  }, [segments, interimText, isLive]);

  const handleCopy = async () => {
    if (!hasSegments) return;
    const textToCopy = formatTimestampedTxtExport(
      segments,
      showTranslated && hasTranslation
    );
    if (!textToCopy) return;
    try {
      await navigator.clipboard.writeText(textToCopy);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // Ignore clipboard failures
    }
  };

  return (
    <section
      aria-label="Live transcript view"
      className="flex-1 bg-white dark:bg-[#161B22] border border-slate-200/90 dark:border-slate-800 rounded-3xl p-5 sm:p-7 flex flex-col justify-between gap-5 min-h-[420px]"
    >
      {/* Header & View Switch */}
      <div className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="font-display text-lg font-semibold text-slate-900 dark:text-white">
              {showTranslated && translatedLanguage
                ? `Translated (${translatedLanguage})`
                : "Live Transcript"}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-xs text-slate-500 dark:text-slate-400 mt-1 tabular-nums">
              <span>
                {isLive
                  ? recordingState === "paused"
                    ? "Paused"
                    : "Streaming live"
                  : "Auto-detect all languages"}
              </span>
              <span aria-hidden="true">·</span>
              <span>{formatDuration(elapsedSeconds)}</span>
              <span aria-hidden="true">·</span>
              <span>{wordCount} words</span>
            </div>
          </div>

          <div
            role="tablist"
            aria-label="Transcript view"
            className="flex items-center p-1 bg-slate-100 dark:bg-[#0D1117] rounded-xl border border-slate-200/70 dark:border-slate-800"
          >
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "original"}
              onClick={() => onTabChange("original")}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "original"
                  ? "bg-white dark:bg-[#1E242E] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Original
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={activeTab === "translated"}
              onClick={() => onTabChange("translated")}
              className={`min-h-[36px] px-3 py-1.5 text-xs font-medium rounded-lg transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                activeTab === "translated"
                  ? "bg-white dark:bg-[#1E242E] text-slate-900 dark:text-white shadow-xs"
                  : "text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-white"
              }`}
            >
              Translated
            </button>
          </div>
        </div>

        {/* Simple All-Language Translate Bar */}
        {hasSegments && !isLive && !isProcessing && (
          <div className="flex flex-wrap items-center gap-2.5 pt-1">
            <select
              aria-label="Translate to language"
              value={targetLanguage}
              onChange={(e) => onTargetLanguageChange(e.target.value)}
              className="flex-1 min-w-[180px] min-h-[42px] px-3 py-2 text-sm bg-slate-50 dark:bg-[#0D1117] border border-slate-200 dark:border-slate-700 rounded-xl text-slate-900 dark:text-slate-100 focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              {ALL_TRANSLATION_LANGUAGES.map((lang) => (
                <option key={lang} value={lang}>
                  Translate to {lang}
                </option>
              ))}
            </select>

            <button
              type="button"
              disabled={isTranslating}
              onClick={onTranslate}
              className="min-h-[42px] px-4 py-2 rounded-xl bg-blue-600 hover:bg-blue-700 active:scale-[0.98] disabled:opacity-60 text-white text-sm font-medium flex items-center gap-2 transition-all whitespace-nowrap shrink-0 cursor-pointer"
            >
              {isTranslating ? (
                <>
                  <Loader2 className="w-4 h-4 animate-spin" />
                  <span>Translating...</span>
                </>
              ) : (
                <>
                  <Languages className="w-4 h-4" />
                  <span>Translate</span>
                </>
              )}
            </button>
          </div>
        )}

        {errorMessage && (
          <div
            role="alert"
            className="flex items-start justify-between gap-3 px-4 py-3 rounded-2xl bg-red-50 dark:bg-red-950/30 border border-red-200 dark:border-red-900/60 text-red-800 dark:text-red-200 text-sm"
          >
            <div className="flex items-start gap-2.5">
              <AlertCircle className="w-4 h-4 mt-0.5 shrink-0 text-red-600 dark:text-red-400" />
              <span>{errorMessage}</span>
            </div>
            <button
              type="button"
              onClick={onDismissError}
              aria-label="Dismiss error"
              className="min-h-[32px] min-w-[32px] flex items-center justify-center rounded-lg hover:bg-red-100 dark:hover:bg-red-900/40 cursor-pointer shrink-0"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}
      </div>

      {/* Timestamped Transcript Display */}
      <div
        ref={scrollRef}
        data-testid="live-transcript-box"
        className="flex-1 flex flex-col justify-start overflow-y-auto max-h-[320px] pr-1"
      >
        {isProcessing ? (
          <div className="space-y-3 py-4" aria-label="Transcribing audio">
            <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded-md w-3/4 animate-pulse" />
            <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded-md w-full animate-pulse" />
            <div className="h-4 bg-slate-100 dark:bg-slate-800 rounded-md w-5/6 animate-pulse" />
          </div>
        ) : showTranslated && hasSegments && !hasTranslation ? (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-8 px-4">
            <p className="text-sm text-slate-600 dark:text-slate-400">
              Choose any language above and click <strong>Translate</strong> to view timestamped translation.
            </p>
          </div>
        ) : hasContent ? (
          <div data-testid="transcript-output" className="space-y-3">
            {segments.map((seg) => (
              <div key={seg.index} className="flex items-start gap-3">
                <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums w-12 shrink-0 pt-1 select-none">
                  {formatDuration(seg.startSec)}
                </span>
                <p className="text-[15.5px] leading-relaxed text-slate-900 dark:text-slate-100 break-words flex-1">
                  {showTranslated && hasTranslation
                    ? seg.translatedText || seg.text
                    : seg.text}
                </p>
              </div>
            ))}

            {interimText && !showTranslated && (
              <div className="flex items-start gap-3">
                <span className="font-mono text-xs text-slate-400 dark:text-slate-500 tabular-nums w-12 shrink-0 pt-1 select-none">
                  {formatDuration(elapsedSeconds)}
                </span>
                <p className="text-[15.5px] leading-relaxed text-slate-400 dark:text-slate-500 break-words flex-1">
                  {interimText}
                </p>
              </div>
            )}
          </div>
        ) : (
          <div className="flex-1 flex flex-col items-center justify-center text-center py-10 px-4">
            <div className="w-11 h-11 rounded-2xl bg-slate-100 dark:bg-[#0D1117] text-slate-500 dark:text-slate-400 flex items-center justify-center mb-3">
              <Mic className="w-5 h-5" />
            </div>
            <p className="font-display text-base font-medium text-slate-900 dark:text-white">
              {isLive ? "Listening for speech..." : "Live words appear here"}
            </p>
            <p className="text-sm text-slate-500 dark:text-slate-400 mt-1 max-w-sm">
              {isLive
                ? "Speak naturally in any language. Timestamped text streams here in real time."
                : "Tap Start Live Transcribe or upload audio, then translate to any language with timestamps."}
            </p>
            {!isLive && (
              <button
                type="button"
                onClick={onLoadSample}
                className="mt-4 min-h-[42px] px-4 py-2 text-xs font-medium rounded-xl border border-slate-200 dark:border-slate-700 bg-slate-50 dark:bg-[#0D1117] text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 transition-colors cursor-pointer"
              >
                Preview Sample Text
              </button>
            )}
          </div>
        )}
      </div>

      {/* Bottom Actions: Copy, Save .TXT, Save .SRT */}
      <div className="pt-4 border-t border-slate-200/80 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
        <button
          type="button"
          disabled={!hasSegments || isProcessing}
          onClick={handleCopy}
          className="min-h-[44px] px-4 py-2 rounded-xl bg-slate-100 hover:bg-slate-200 dark:bg-[#0D1117] dark:hover:bg-slate-800 disabled:opacity-40 text-slate-800 dark:text-slate-200 text-sm font-medium flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
        >
          {copied ? (
            <>
              <Check className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
              <span>Copied</span>
            </>
          ) : (
            <>
              <Copy className="w-4 h-4" />
              <span>Copy</span>
            </>
          )}
        </button>

        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            disabled={!hasSegments || isProcessing}
            onClick={onDownloadTxt}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D1117] hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Save .TXT</span>
          </button>

          <button
            type="button"
            disabled={!hasSegments || isProcessing}
            onClick={onDownloadSrt}
            className="min-h-[44px] px-4 py-2 rounded-xl border border-slate-200 dark:border-slate-700 bg-white dark:bg-[#0D1117] hover:bg-slate-50 dark:hover:bg-slate-800 disabled:opacity-40 text-sm font-medium text-slate-700 dark:text-slate-200 flex items-center gap-2 transition-colors whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="w-4 h-4" />
            <span>Save .SRT</span>
          </button>
        </div>
      </div>
    </section>
  );
}
