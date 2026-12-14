import type { CaptureMode } from "../types/transcript";

interface HeaderProps {
  onSelectMode: (mode: CaptureMode) => void;
  onClear: () => void;
}

export function Header({ onSelectMode, onClear }: HeaderProps) {
  return (
    <header className="sticky top-0 z-30 h-14 bg-[#F8FAFC]/90 dark:bg-[#0D1117]/90 backdrop-blur-md border-b border-slate-200/80 dark:border-slate-800/80">
      <div className="max-w-5xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
        <a
          href="#studio"
          className="font-display text-xl font-bold tracking-tight text-slate-900 dark:text-white whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded-md px-1"
        >
          Voca
        </a>

        <nav
          aria-label="Primary navigation"
          className="hidden sm:flex items-center gap-6 text-sm font-medium text-slate-600 dark:text-slate-300"
        >
          <a
            href="#studio"
            onClick={() => onSelectMode("live")}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            Live Transcribe
          </a>
          <a
            href="#studio"
            onClick={() => onSelectMode("file")}
            className="hover:text-slate-900 dark:hover:text-white transition-colors whitespace-nowrap shrink-0 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 rounded"
          >
            Audio File
          </a>
        </nav>

        <div className="flex items-center shrink-0">
          <button
            type="button"
            onClick={onClear}
            className="min-h-[40px] px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 active:scale-[0.98] rounded-xl transition-all duration-150 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-blue-600 focus-visible:ring-offset-2 dark:focus-visible:ring-offset-[#0D1117]"
          >
            New Session
          </button>
        </div>
      </div>
    </header>
  );
}
