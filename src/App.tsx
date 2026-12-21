import { useEffect, useRef, useState } from "react";
import { ArrowLeft, Check, Clock3, Copy, Download, History, Mic, Moon, PhoneOff, Plus, Sun, Trash2 } from "lucide-react";
import type { SavedSession } from "./types";
import { startDeepgramLive, type DeepgramLiveSession } from "./utils/deepgram-live";
import { deleteSavedSession, listSavedSessions, saveSession } from "./utils/storage";

type View = "home" | "live" | "history";
const LANGUAGES = [
  { value: "bn-BD", label: "বাংলা" },
  { value: "en-US", label: "English" },
  { value: "ar-SA", label: "العربية" },
  { value: "hi-IN", label: "हिन्दी" },
  { value: "ur-PK", label: "اردو" }
];

function newId(): string {
  return typeof crypto !== "undefined" && "randomUUID" in crypto
    ? crypto.randomUUID()
    : "voca-" + Date.now().toString(36) + Math.random().toString(36).slice(2);
}
function clock(seconds: number): string {
  const value = Math.max(0, Math.floor(seconds));
  return String(Math.floor(value / 60)).padStart(2, "0") + ":" + String(value % 60).padStart(2, "0");
}
function appendText(a: string, b: string): string {
  const left = a.trim(), right = b.trim();
  return left && right ? left + " " + right : left || right;
}
function textOf(session: SavedSession): string {
  return session.segments.map((segment) => segment.text.trim()).filter(Boolean).join("\n");
}
function saveTxt(content: string): void {
  const url = URL.createObjectURL(new Blob([content], { type: "text/plain;charset=utf-8" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "voca-transcript.txt";
  document.body.appendChild(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}
async function copyText(value: string): Promise<void> {
  if (!value.trim()) return;
  try { await navigator.clipboard.writeText(value); }
  catch {
    const area = document.createElement("textarea");
    area.value = value;
    area.style.position = "fixed";
    area.style.opacity = "0";
    document.body.appendChild(area);
    area.select();
    if (!document.execCommand("copy")) throw new Error("Copy is unavailable.");
    area.remove();
  }
}
function speechError(reason: unknown): string {
  const message = reason instanceof Error ? reason.message : String(reason ?? "");
  const value = message.toLowerCase();
  if (/permission|not-allowed|denied/.test(value)) return "Microphone permission দিন: Android Settings → Apps → Voca → Permissions → Microphone → Allow.";
  if (/network|internet/.test(value)) return "ইন্টারনেট সংযোগ পরীক্ষা করে আবার চেষ্টা করুন।";
  if (/not available|unavailable|recognition/.test(value)) return "এই ফোনে speech recognition service নেই। Google app বা ফোনের speech service update করুন।";
  return message || "Speech recognition শুরু করা যায়নি। আবার চেষ্টা করুন।";
}

function nativeSpeechErrorText(event: any): string | null {
  const code = Number(event?.code);
  if ([5, 6, 7].includes(code)) return null;
  if ([1, 2].includes(code)) return "Speech service-এর network সংযোগ পাওয়া যাচ্ছে না। Internet চালু করে আবার চেষ্টা করুন।";
  if (code === 3) return "মাইক্রোফোন থেকে audio পাওয়া যাচ্ছে না। Microphone permission এবং অন্য app মাইক্রোফোন ব্যবহার করছে কি না দেখুন।";
  if (code === 4 || code === 11) return "ফোনের speech service সংযোগ বিচ্ছিন্ন হয়েছে। Google Speech Services/Google app update করে আবার চেষ্টা করুন।";
  if (code === 8 || code === 10) return "Speech service ব্যস্ত। কয়েক সেকেন্ড পরে আবার চেষ্টা করুন।";
  if (code === 9) return "Microphone permission দিন: Android Settings → Apps → Voca → Permissions → Microphone → Allow.";
  if (code === 12) return "নির্বাচিত ভাষার speech pack ফোনে পাওয়া যাচ্ছে না। Google Speech Services-এ Bengali (Bangladesh) চালু করুন।";
  if (code === 13) return "এই ফোনের speech service নির্বাচিত ভাষাটি সমর্থন করছে না। অন্য ভাষা নির্বাচন করুন।";
  return String(event?.message || "Speech service-এ সমস্যা হয়েছে। আবার চেষ্টা করুন।");
}

export default function App() {
  const [view, setView] = useState<View>("home");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try { return localStorage.getItem("voca_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const [language, setLanguage] = useState("bn-BD");
  const [apiKey, setApiKey] = useState(() => {
    try { return localStorage.getItem("voca_deepgram_api_key") || ""; }
    catch { return ""; }
  });
  const [keyDraft, setKeyDraft] = useState("");
  const [editingKey, setEditingKey] = useState(() => {
    try { return !localStorage.getItem("voca_deepgram_api_key"); }
    catch { return true; }
  });
  const [keyStatus, setKeyStatus] = useState("");
  const [transcript, setTranscript] = useState("");
  const [isStarting, setIsStarting] = useState(false);
  const [isListening, setIsListening] = useState(false);
  const [isFinishing, setIsFinishing] = useState(false);
  const [elapsed, setElapsed] = useState(0);
  const [status, setStatus] = useState("কথা বলার জন্য প্রস্তুত");
  const [error, setError] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [savedStatus, setSavedStatus] = useState("এই ডিভাইসে সেভ হবে");
  const [sessions, setSessions] = useState<SavedSession[]>([]);
  const [sessionId, setSessionId] = useState<string | null>(null);
  const [sessionCreatedAt, setSessionCreatedAt] = useState(0);

  const transcriptRef = useRef<HTMLDivElement>(null);
  const activeRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const partialRef = useRef("");
  const committedRef = useRef("");
  const liveSessionRef = useRef<DeepgramLiveSession | null>(null);
  const startedAtRef = useRef(0);
  const titleRef = useRef("Voca transcript");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try { localStorage.setItem("voca_theme", theme); } catch { /* optional */ }
  }, [theme]);

  useEffect(() => {
    let active = true;
    listSavedSessions().then((items) => { if (active) setSessions(items); })
      .catch(() => { if (active) setSavedStatus("History storage unavailable"); });
    return () => { active = false; };
  }, []);

  useEffect(() => {
    if (transcriptRef.current) transcriptRef.current.scrollTop = transcriptRef.current.scrollHeight;
  }, [transcript]);

  useEffect(() => {
    if (!sessionId || !transcript.trim()) return;
    const timer = window.setTimeout(async () => {
      const now = Date.now();
      const session: SavedSession = {
        id: sessionId,
        title: titleRef.current,
        sourceFileName: "Live microphone",
        language,
        createdAt: sessionCreatedAt || now,
        updatedAt: now,
        segments: [{ id: 1, startSec: 0, endSec: Math.max(.5, (Date.now() - startedAtRef.current) / 1000), text: transcript.trim(), estimated: true }]
      };
      try {
        await saveSession(session);
        setSavedStatus("সেভ হয়েছে");
        setSessions(await listSavedSessions());
      } catch { setSavedStatus("সেভ করা যায়নি"); }
    }, 900);
    return () => window.clearTimeout(timer);
  }, [sessionId, sessionCreatedAt, transcript, language]);

  useEffect(() => () => {
    activeRef.current = false;
    stopRequestedRef.current = true;
    const session = liveSessionRef.current;
    liveSessionRef.current = null;
    if (session) void session.stop();
  }, []);

  function resetSession(): void {
    const now = Date.now();
    activeRef.current = false;
    stopRequestedRef.current = false;
    const oldSession = liveSessionRef.current;
    liveSessionRef.current = null;
    if (oldSession) void oldSession.stop();
    partialRef.current = "";
    committedRef.current = "";
    startedAtRef.current = now;
    titleRef.current = "Voca · " + new Date(now).toLocaleString();
    setSessionId(newId());
    setSessionCreatedAt(now);
    setTranscript("");
    setElapsed(0);
    setError(null);
    setCopied(false);
    setIsStarting(false);
    setIsListening(false);
    setIsFinishing(false);
    setStatus("কথা বলা শুরু করুন");
    setSavedStatus("এই ডিভাইসে সেভ হবে");
  }

  function saveApiKey(): void {
    const value = keyDraft.trim();
    if (value.length < 10) {
      setKeyStatus("সঠিক Deepgram API Key দিন।");
      return;
    }
    try {
      localStorage.setItem("voca_deepgram_api_key", value);
      setApiKey(value);
      setKeyDraft("");
      setEditingKey(false);
      setKeyStatus("API Key এই ডিভাইসে সংরক্ষিত হয়েছে।");
      setError(null);
    } catch {
      setKeyStatus("এই ডিভাইসে API Key সংরক্ষণ করা যায়নি।");
    }
  }

  function clearApiKey(): void {
    try { localStorage.removeItem("voca_deepgram_api_key"); } catch { /* storage unavailable */ }
    setApiKey("");
    setKeyDraft("");
    setEditingKey(true);
    setKeyStatus("সংরক্ষিত API Key মুছে ফেলা হয়েছে।");
  }

  async function startLive(): Promise<void> {
    if (activeRef.current || isStarting || isFinishing) return;
    if (!apiKey) {
      setError("প্রথমে Deepgram API Key সংরক্ষণ করুন।");
      setEditingKey(true);
      setView("home");
      return;
    }

    resetSession();
    setView("live");
    setIsStarting(true);
    setStatus("Online transcription service চালু হচ্ছে…");
    activeRef.current = true;

    try {
      const session = await startDeepgramLive({
        apiKey,
        language,
        onResult: (result) => {
          if (!activeRef.current) return;
          if (result.isFinal) {
            committedRef.current = appendText(committedRef.current, result.text);
            partialRef.current = "";
          } else {
            partialRef.current = result.text;
          }
          setTranscript(appendText(committedRef.current, partialRef.current));
          setStatus("কথা শুনে লেখা হচ্ছে…");
        },
        onError: (message) => {
          if (!activeRef.current || stopRequestedRef.current) return;
          activeRef.current = false;
          liveSessionRef.current = null;
          setIsStarting(false);
          setIsListening(false);
          setIsFinishing(false);
          setError(message);
          setStatus("Online connection বন্ধ হয়েছে");
        }
      });

      liveSessionRef.current = session;
      if (stopRequestedRef.current) {
        await session.stop();
        liveSessionRef.current = null;
        const tail = partialRef.current.trim();
        if (tail) {
          committedRef.current = appendText(committedRef.current, tail);
          partialRef.current = "";
          setTranscript(committedRef.current);
        }
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setIsFinishing(false);
        setStatus("সেশন শেষ");
        setSavedStatus("সেভ হচ্ছে…");
        return;
      }

      if (!activeRef.current) {
        await session.stop();
        liveSessionRef.current = null;
        return;
      }

      setIsStarting(false);
      setIsListening(true);
      setStatus("Live transcription চলছে…");
    } catch (reason) {
      activeRef.current = false;
      liveSessionRef.current = null;
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setError(reason instanceof Error ? reason.message : "Online transcription শুরু করা যায়নি।");
      setStatus("আবার শুরু করতে পারেন");
    }
  }

  async function stopLive(): Promise<void> {
    if (!activeRef.current && !isStarting && !isListening) return;
    stopRequestedRef.current = true;
    setIsStarting(false);
    setIsListening(false);
    setIsFinishing(true);
    setStatus("শেষ কথাগুলো লেখা হচ্ছে…");
    setSavedStatus("সেভ হচ্ছে…");

    const session = liveSessionRef.current;
    liveSessionRef.current = null;
    if (!session) return;

    try {
      await session.stop();
    } catch {
      setError("Transcription connection বন্ধ করতে সমস্যা হয়েছে।");
    }

    const tail = partialRef.current.trim();
    if (tail) {
      committedRef.current = appendText(committedRef.current, tail);
      partialRef.current = "";
      setTranscript(committedRef.current);
    }

    activeRef.current = false;
    setIsFinishing(false);
    setStatus("সেশন শেষ");
  }

  async function onCopy(): Promise<void> {
    try {
      await copyText(transcript);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (reason) { setError(speechError(reason)); }
  }

  function openSession(session: SavedSession): void {
    activeRef.current = false;
    stopRequestedRef.current = true;
    const liveSession = liveSessionRef.current;
    liveSessionRef.current = null;
    if (liveSession) void liveSession.stop();
    setSessionId(session.id);
    setSessionCreatedAt(session.createdAt);
    startedAtRef.current = session.createdAt;
    titleRef.current = session.title;
    setLanguage(session.language || "bn-BD");
    setTranscript(textOf(session));
    setElapsed(Math.max(0, Math.floor((session.updatedAt - session.createdAt) / 1000)));
    setError(null);
    setStatus("সেভ করা লেখা");
    setIsListening(false);
    setIsStarting(false);
    setIsFinishing(false);
    setView("live");
  }

  async function removeSession(id: string): Promise<void> {
    try { await deleteSavedSession(id); setSessions(await listSavedSessions()); }
    catch { setError("History থেকে মুছতে পারিনি। আবার চেষ্টা করুন।"); }
  }

  useEffect(() => {
    if (!activeRef.current) return;
    const timer = window.setInterval(() => setElapsed(Math.max(0, Math.floor((Date.now() - startedAtRef.current) / 1000))), 1000);
    return () => window.clearInterval(timer);
  }, [view, isListening, isStarting, isFinishing]);

  return (
    <div className={"app-shell " + (theme === "light" ? "theme-light" : "theme-dark")}>
      <header className="topbar">
        <button className="brand" type="button" onClick={() => { if (!activeRef.current) setView("home"); }} aria-label="Voca home">
          <span className="brand-mark"><img src="/voca-icon.svg" alt="" /></span>
          <span>Voca<span className="brand-dot">.</span></span>
        </button>
        <div className="top-actions">
          {view !== "home" && <button className="icon-button" type="button" disabled={isStarting || isListening || isFinishing} onClick={() => setView("home")} aria-label="Back"><ArrowLeft size={18} /></button>}
          <button className="icon-button" type="button" disabled={isStarting || isListening || isFinishing} onClick={() => setView("history")} aria-label="History"><History size={18} /></button>
          <button className="icon-button" type="button" onClick={() => setTheme((value) => value === "dark" ? "light" : "dark")} aria-label="Toggle theme">
            {theme === "dark" ? <Sun size={18} /> : <Moon size={18} />}
          </button>
        </div>
      </header>
      <main className="main-content">
        {view === "home" && (
          <section className="home-card">
            <div className="hero-icon"><img src="/voca-icon.svg" alt="Voca" /></div>
            <div className="hero-title">কথা বলুন, লেখা দেখুন</div>
            <p className="hero-subtitle">Live speech to text</p>
            <label className="language-field">
              <span>ভাষা / Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                {LANGUAGES.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
              </select>
            </label>
            <div className="key-setup">
              <div className="key-heading">
                <strong>Online transcription</strong>
                <span className={apiKey ? "key-ready" : "key-needed"}>{apiKey ? "API Key saved" : "API Key required"}</span>
              </div>
              {editingKey ? (
                <>
                  <label className="language-field">
                    <span>Deepgram API Key</span>
                    <input
                      className="key-input"
                      type="password"
                      autoComplete="off"
                      spellCheck={false}
                      value={keyDraft}
                      onChange={(event) => setKeyDraft(event.target.value)}
                      placeholder="Paste your API key"
                    />
                  </label>
                  <div className="key-actions">
                    <button className="secondary-button" type="button" onClick={saveApiKey}>Save API Key</button>
                    {apiKey && <button className="secondary-button" type="button" onClick={() => { setEditingKey(false); setKeyDraft(""); }}>Cancel</button>}
                  </div>
                  <p className="key-help">Deepgram Console → API Keys → Create Key. Key শুধু এই ডিভাইসে থাকবে, GitHub-এ যাবে না।</p>
                </>
              ) : (
                <div className="key-saved-row">
                  <span>আপনার API Key এই ডিভাইসে সংরক্ষিত আছে।</span>
                  <button className="secondary-button" type="button" onClick={() => setEditingKey(true)}>Change</button>
                  <button className="secondary-button" type="button" onClick={clearApiKey}>Remove</button>
                </div>
              )}
              {keyStatus && <p className="key-help">{keyStatus}</p>}
            </div>
            <button className="start-button" type="button" onClick={() => void startLive()} disabled={isStarting || !apiKey}>
              <Mic size={22} /><span>কথা বলা শুরু করুন</span>
            </button>
            <p className="privacy-note">Microphone audio online Deepgram-এ যাবে। Internet প্রয়োজন।</p>
            {error && <div className="error-message" role="alert">{error}</div>}
          </section>
        )}
        {view === "live" && (
          <section className="live-card">
            <div className="live-heading">
              <div>
                <div className="live-kicker"><span className={"status-light " + (isListening ? "active" : "")} /> {isStarting ? "CONNECTING" : isListening ? "LISTENING" : isFinishing ? "FINISHING" : "TRANSCRIPT"}</div>
                <h1>Live transcription</h1>
              </div>
              <div className="timer"><Clock3 size={15} /> {clock(elapsed)}</div>
            </div>
            <div className="transcript-panel" ref={transcriptRef} aria-live="polite">
              {transcript ? <p dir="auto">{transcript}</p> : (
                <div className="empty-transcript">
                  <div className={"voice-bars " + (isListening ? "moving" : "")}><i /><i /><i /><i /><i /></div>
                  <strong>{isStarting ? "Connecting…" : isListening ? "আপনার কথা শুনছি…" : "এখানে আপনার কথা লেখা হবে"}</strong>
                  <span>কথা বলা শুরু করুন</span>
                </div>
              )}
            </div>
            <div className="live-status">{status}</div>
            {error && <div className="error-message" role="alert">{error}</div>}
            {isStarting || isListening ? (
              <button className="stop-button" type="button" onClick={() => void stopLive()}><PhoneOff size={19} /> End</button>
            ) : isFinishing ? <div className="finishing-note">লেখা সেভ হচ্ছে…</div> : (
              <div className="result-actions">
                <button className="start-button compact" type="button" onClick={() => void startLive()}><Mic size={18} /> আবার শুরু</button>
                <button className="secondary-button" type="button" onClick={() => void onCopy()} disabled={!transcript.trim()}>{copied ? <Check size={17} /> : <Copy size={17} />} {copied ? "Copied" : "Copy"}</button>
                <button className="secondary-button" type="button" onClick={() => saveTxt(transcript)} disabled={!transcript.trim()}><Download size={17} /> TXT</button>
              </div>
            )}
            {transcript.trim() && (isStarting || isListening) && <button className="copy-inline" type="button" onClick={() => void onCopy()}>{copied ? <Check size={15} /> : <Copy size={15} />} {copied ? "Copied" : "Copy text"}</button>}
            <div className="save-note">{savedStatus}</div>
            <button className="home-link" type="button" disabled={isStarting || isListening || isFinishing} onClick={() => setView("home")}><ArrowLeft size={14} /> Back to home</button>
          </section>
        )}
        {view === "history" && (
          <section className="history-card">
            <div className="history-heading">
              <div><span className="live-kicker">YOUR TEXT</span><h1>History</h1></div>
              <button className="start-button compact" type="button" onClick={() => setView("home")}><Plus size={17} /> New</button>
            </div>
            {sessions.length ? (
              <div className="history-list">
                {sessions.map((session) => (
                  <div className="history-row" key={session.id}>
                    <button className="history-open" type="button" onClick={() => openSession(session)}>
                      <span className="history-title">{session.title}</span>
                      <span className="history-preview">{textOf(session).slice(0, 120)}</span>
                      <span className="history-date">{new Date(session.updatedAt).toLocaleString()}</span>
                    </button>
                    <button className="icon-button delete-button" type="button" onClick={() => void removeSession(session.id)} aria-label="Delete transcript"><Trash2 size={16} /></button>
                  </div>
                ))}
              </div>
            ) : <div className="history-empty"><History size={28} /><span>এখনো কোনো লেখা সেভ হয়নি</span></div>}
          </section>
        )}
      </main>
    </div>
  );
}
