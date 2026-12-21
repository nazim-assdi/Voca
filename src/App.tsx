import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { ArrowLeft, Check, Clock3, Copy, Download, History, Mic, Moon, PhoneOff, Plus, Sun, Trash2 } from "lucide-react";
import type { SavedSession } from "./types";
import { deleteSavedSession, listSavedSessions, saveSession } from "./utils/storage";

type View = "home" | "live" | "history";
type ListenerHandle = { remove: () => Promise<void> };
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
  const nativeRef = useRef(false);
  const nativeStartingRef = useRef(false);
  const stopRequestedRef = useRef(false);
  const partialRef = useRef("");
  const committedRef = useRef("");
  const restartTimerRef = useRef<number | null>(null);
  const finishTimerRef = useRef<number | null>(null);
  const nativeSpeechEndedRef = useRef(false);
  const listenersRef = useRef<ListenerHandle[]>([]);
  const browserRef = useRef<any>(null);
  const browserFinalRef = useRef("");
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
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
    try { void SpeechRecognition.stop(); } catch { /* browser only */ }
    if (browserRef.current) { try { browserRef.current.abort(); } catch { /* already stopped */ } }
    listenersRef.current.forEach((handle) => { void handle.remove(); });
  }, []);

  function resetSession(): void {
    const now = Date.now();
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
    activeRef.current = false;
    nativeRef.current = false;
    stopRequestedRef.current = false;
    partialRef.current = "";
    committedRef.current = "";
    nativeSpeechEndedRef.current = false;
    browserFinalRef.current = "";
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

  async function clearNativeListeners(): Promise<void> {
    const old = listenersRef.current;
    listenersRef.current = [];
    await Promise.all(old.map((handle) => handle.remove().catch(() => undefined)));
  }

  function commitPartial(): void {
    const last = partialRef.current.trim();
    if (!last) return;
    committedRef.current = appendText(committedRef.current, last);
    partialRef.current = "";
    setTranscript(committedRef.current);
  }

  function scheduleNativeRestart(delayMs: number): void {
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = window.setTimeout(() => {
      if (!activeRef.current || stopRequestedRef.current) return;
      commitPartial();
      nativeSpeechEndedRef.current = false;
      setStatus("আবার শুনছি… কথা বলুন");
      void startNativeRecognizer();
    }, delayMs);
  }

  async function startNativeRecognizer(retry = 0): Promise<void> {
    if (!activeRef.current || nativeStartingRef.current) return;
    nativeStartingRef.current = true;
    try {
      await SpeechRecognition.start({ language, maxResults: 1, partialResults: true, popup: false });
      if (activeRef.current) {
        setIsStarting(false);
        setIsListening(true);
        setStatus("শুনছি… কথা বলুন");
      }
    } catch (reason) {
      if (activeRef.current && retry < 1) {
        nativeStartingRef.current = false;
        restartTimerRef.current = window.setTimeout(() => void startNativeRecognizer(retry + 1), 700);
        return;
      }
      if (activeRef.current) {
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setError(speechError(reason));
        setStatus("আবার শুরু করতে পারেন");
        void clearNativeListeners();
      }
    } finally { nativeStartingRef.current = false; }
  }

  async function startNativeLive(): Promise<void> {
    nativeRef.current = true;
    activeRef.current = true;
    stopRequestedRef.current = false;
    nativeSpeechEndedRef.current = false;
    partialRef.current = "";
    committedRef.current = "";

    const permission = await SpeechRecognition.requestPermissions();
    if (!activeRef.current) return;
    if (permission.speechRecognition !== "granted") throw new Error("Microphone permission denied.");
    const availability = await SpeechRecognition.available();
    if (!activeRef.current) return;
    if (!availability.available) throw new Error("Speech recognition is not available on this device.");

    const partialListener = await SpeechRecognition.addListener("partialResults", (event) => {
      const value = event.matches?.[0]?.trim();
      if (!value) return;
      partialRef.current = value;
      setTranscript(appendText(committedRef.current, value));
      setStatus("কথা শুনে লেখা হচ্ছে…");
      if (nativeSpeechEndedRef.current && activeRef.current && !stopRequestedRef.current) {
        scheduleNativeRestart(1100);
      }
    });
    const stateListener = await SpeechRecognition.addListener("listeningState", (event) => {
      if (event.status === "started") {
        if (!activeRef.current || stopRequestedRef.current) return;
        nativeSpeechEndedRef.current = false;
        setIsListening(true);
        setStatus("শুনছি… কথা বলুন");
        return;
      }
      setIsListening(false);
      if (!activeRef.current || stopRequestedRef.current) return;
      nativeSpeechEndedRef.current = true;
      setStatus("শেষ কথাগুলো লেখা হচ্ছে…");
      scheduleNativeRestart(2500);
    });
    const errorListener = await SpeechRecognition.addListener("speechError" as any, (event: any) => {
      const message = nativeSpeechErrorText(event);
      if (!message) {
        setStatus("কথা পরিষ্কার হয়নি—আবার শুনছি…");
        return;
      }
      activeRef.current = false;
      stopRequestedRef.current = true;
      nativeSpeechEndedRef.current = false;
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setError(message);
      setStatus("Speech service বন্ধ হয়েছে");
      nativeRef.current = false;
      void clearNativeListeners();
    });
    listenersRef.current = [partialListener, stateListener, errorListener];
    if (!activeRef.current) { await clearNativeListeners(); return; }
    await startNativeRecognizer();
  }

  function startBrowserLive(): void {
    const speechWindow = window as Window & { SpeechRecognition?: new () => any; webkitSpeechRecognition?: new () => any };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) throw new Error("এই ব্রাউজারে live speech recognition নেই। Android app ব্যবহার করুন।");

    const recognition = new Recognition();
    browserRef.current = recognition;
    browserFinalRef.current = "";
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.maxAlternatives = 1;
    recognition.lang = language;
    recognition.onstart = () => {
      if (!activeRef.current) return;
      setIsStarting(false);
      setIsListening(true);
      setStatus("শুনছি… কথা বলুন");
    };
    recognition.onresult = (event: any) => {
      let interim = "";
      let finalText = browserFinalRef.current;
      for (let index = event.resultIndex; index < event.results.length; index += 1) {
        const result = event.results[index];
        const value = String(result?.[0]?.transcript || "").trim();
        if (!value) continue;
        if (result.isFinal) finalText = appendText(finalText, value);
        else interim = appendText(interim, value);
      }
      browserFinalRef.current = finalText;
      setTranscript(appendText(finalText, interim));
    };
    recognition.onerror = (event: any) => {
      const code = String(event?.error || "");
      if (code === "no-speech" || code === "aborted") return;
      setError(code === "network" ? "ইন্টারনেট সংযোগ পরীক্ষা করুন।" :
        code === "not-allowed" || code === "service-not-allowed" ? "Microphone permission দিন এবং internet speech service চালু রাখুন।" :
        "Speech recognition error: " + code);
      if (code === "not-allowed" || code === "service-not-allowed") {
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
      }
    };
    recognition.onend = () => {
      setIsListening(false);
      if (activeRef.current) {
        setStatus("আবার শুনছি…");
        window.setTimeout(() => {
          if (activeRef.current) { try { recognition.start(); } catch { setError("Speech service আবার চালু করা যায়নি।"); } }
        }, 250);
      } else {
        setIsStarting(false);
        setIsFinishing(false);
        setStatus("সেশন শেষ");
      }
    };
    recognition.start();
  }

  async function startLive(): Promise<void> {
    if (activeRef.current || isStarting || isFinishing) return;
    resetSession();
    setView("live");
    setIsStarting(true);
    setStatus("Speech service চালু হচ্ছে…");
    activeRef.current = true;
    try {
      if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") await startNativeLive();
      else { nativeRef.current = false; startBrowserLive(); }
    } catch (reason) {
      activeRef.current = false;
      nativeRef.current = false;
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setError(speechError(reason));
      setStatus("আবার শুরু করতে পারেন");
      await clearNativeListeners();
    }
  }

  async function stopLive(): Promise<void> {
    if (!activeRef.current && !isStarting && !isListening) return;
    activeRef.current = false;
    stopRequestedRef.current = true;
    setIsStarting(false);
    setIsListening(false);
    setIsFinishing(true);
    setStatus("লেখা শেষ করছি…");
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (nativeRef.current) {
      try { void SpeechRecognition.stop().catch(() => undefined); } catch { /* no native session */ }
      if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
      finishTimerRef.current = window.setTimeout(() => {
        commitPartial();
        void clearNativeListeners();
        nativeRef.current = false;
        nativeSpeechEndedRef.current = false;
        setIsFinishing(false);
        setStatus("সেশন শেষ");
      }, 2200);
    } else if (browserRef.current) {
      try { browserRef.current.stop(); } catch { /* already stopped */ }
    } else setIsFinishing(false);
    setSavedStatus("সেভ হচ্ছে…");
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
    nativeRef.current = false;
    stopRequestedRef.current = true;
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (finishTimerRef.current !== null) window.clearTimeout(finishTimerRef.current);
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
            <button className="start-button" type="button" onClick={() => void startLive()} disabled={isStarting}>
              <Mic size={22} /><span>কথা বলা শুরু করুন</span>
            </button>
            <p className="privacy-note">আপনার ফোনের speech service ব্যবহার করে। Internet লাগতে পারে।</p>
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
