import { useEffect, useRef, useState } from "react";
import { Capacitor } from "@capacitor/core";
import { SpeechRecognition } from "@capacitor-community/speech-recognition";
import { ArrowLeft, Check, Clock3, Copy, Download, ExternalLink, History, Mic, Moon, PhoneOff, Plus, Sun, Trash2 } from "lucide-react";
import type { SavedSession } from "./types";
import { startGeminiLive, type GeminiLiveSession } from "./utils/gemini-live";
import { deleteSavedSession, listSavedSessions, saveSession } from "./utils/storage";

type View = "home" | "live" | "history";
const isElectronApp = typeof navigator !== "undefined" && /Electron/i.test(navigator.userAgent);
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
function browserRecognitionError(code: string): string {
  if (code === "not-allowed" || code === "service-not-allowed") {
    return "Microphone permission দিন এবং browser-এর microphone access চালু করুন।";
  }
  if (code === "network") return "Browser speech service-এর Internet সংযোগ পাওয়া যাচ্ছে না।";
  if (code === "audio-capture") return "Microphone পাওয়া যাচ্ছে না বা অন্য app ব্যবহার করছে।";
  if (code === "language-not-supported") return "এই browser speech service নির্বাচিত ভাষা সমর্থন করছে না।";
  return "Browser speech recognition error: " + code;
}
function nativeRecognitionError(event: any): string {
  const code = Number(event?.code);
  if (code === 1 || code === 2 || code === 4 || code === 11) return "ফোনের speech service-এর Internet/server সংযোগে সমস্যা হয়েছে।";
  if (code === 3) return "Microphone থেকে audio পাওয়া যাচ্ছে না।";
  if (code === 9) return "Microphone permission দিন: Android Settings → Apps → Voca → Permissions → Microphone.";
  if (code === 12 || code === 13) return "ফোনের speech service-এ নির্বাচিত ভাষাটি পাওয়া যাচ্ছে না। Google Speech Services/Google app-এ ভাষাটি চালু বা update করুন।";
  if (code === 10) return "Speech service-এর অনুরোধের সীমা অতিক্রম হয়েছে। একটু পরে আবার চেষ্টা করুন।";
  return String(event?.message || "ফোনের speech service-এ সমস্যা হয়েছে।");
}

export default function App() {
  const [view, setView] = useState<View>("home");
  const [theme, setTheme] = useState<"dark" | "light">(() => {
    try { return localStorage.getItem("voca_theme") === "light" ? "light" : "dark"; }
    catch { return "dark"; }
  });
  const [language, setLanguage] = useState("bn-BD");
  const [engine, setEngine] = useState<"gemini" | "device">(() => {
    try { return localStorage.getItem("voca_engine") === "device" ? "device" : "gemini"; }
    catch { return "gemini"; }
  });
  const [geminiApiKey, setGeminiApiKey] = useState(() => {
    try { return localStorage.getItem("voca_gemini_api_key") || ""; }
    catch { return ""; }
  });
  const [geminiKeyDraft, setGeminiKeyDraft] = useState("");
  const [editingGeminiKey, setEditingGeminiKey] = useState(() => {
    try { return !localStorage.getItem("voca_gemini_api_key"); }
    catch { return true; }
  });
  const [geminiKeyStatus, setGeminiKeyStatus] = useState("");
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
  const listenersRef = useRef<ListenerHandle[]>([]);
  const browserRef = useRef<any>(null);
  const geminiSessionRef = useRef<GeminiLiveSession | null>(null);
  const browserRestartTimerRef = useRef<number | null>(null);
  const browserFinalRef = useRef("");
  const nativeRetryRef = useRef(0);
  const startedAtRef = useRef(0);
  const titleRef = useRef("Voca transcript");

  useEffect(() => {
    document.documentElement.classList.toggle("dark", theme === "dark");
    try {
      localStorage.setItem("voca_theme", theme);
      localStorage.setItem("voca_engine", engine);
      localStorage.removeItem("voca_deepgram_api_key");
    } catch { /* optional */ }
  }, [theme, engine]);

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
        segments: [{
          id: 1,
          startSec: 0,
          endSec: Math.max(.5, (Date.now() - startedAtRef.current) / 1000),
          text: transcript.trim(),
          estimated: true
        }]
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
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (browserRestartTimerRef.current !== null) window.clearTimeout(browserRestartTimerRef.current);
    if (browserRef.current) {
      try { browserRef.current.abort(); } catch { /* already stopped */ }
    }
    if (nativeRef.current) {
      try { void SpeechRecognition.stop(); } catch { /* app is closing */ }
    }
    const geminiSession = geminiSessionRef.current;
    geminiSessionRef.current = null;
    if (geminiSession) void geminiSession.stop();
    listenersRef.current.forEach((handle) => { void handle.remove(); });
  }, []);

  function resetSession(): void {
    const now = Date.now();
    activeRef.current = false;
    if (nativeRef.current) {
      try { void SpeechRecognition.stop(); } catch { /* no active native session */ }
    }
    nativeRef.current = false;
    const oldGeminiSession = geminiSessionRef.current;
    geminiSessionRef.current = null;
    if (oldGeminiSession) void oldGeminiSession.stop();
    stopRequestedRef.current = false;
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (browserRestartTimerRef.current !== null) window.clearTimeout(browserRestartTimerRef.current);
    partialRef.current = "";
    committedRef.current = "";
    browserFinalRef.current = "";
    nativeRetryRef.current = 0;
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
    const text = partialRef.current.trim();
    if (!text) return;
    committedRef.current = appendText(committedRef.current, text);
    partialRef.current = "";
    setTranscript(committedRef.current);
  }

  function scheduleNativeRestart(delayMs: number): void {
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    restartTimerRef.current = window.setTimeout(() => {
      restartTimerRef.current = null;
      if (activeRef.current && !stopRequestedRef.current) void startNativeRecognizer();
    }, delayMs);
  }

  async function startNativeRecognizer(retry = 0): Promise<void> {
    if (!activeRef.current || stopRequestedRef.current || nativeStartingRef.current) return;
    nativeStartingRef.current = true;
    try {
      await SpeechRecognition.start({
        language,
        maxResults: 1,
        partialResults: true,
        popup: false
      });
      if (activeRef.current && !stopRequestedRef.current) {
        nativeRetryRef.current = 0;
        setIsStarting(false);
        setIsListening(true);
        setStatus("ফোনের speech service শুনছে…");
      }
    } catch (reason) {
      if (activeRef.current && !stopRequestedRef.current && retry < 2) {
        scheduleNativeRestart(500 + retry * 350);
        return;
      }
      if (activeRef.current) {
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setIsFinishing(false);
        nativeRef.current = false;
        try { void SpeechRecognition.stop(); } catch { /* no active native session */ }
        void clearNativeListeners();
        setError(reason instanceof Error ? reason.message : "Speech recognition চালু করা যায়নি।");
        setStatus("আবার শুরু করতে পারেন");
      }
    } finally {
      nativeStartingRef.current = false;
    }
  }

  async function startNativeLive(): Promise<void> {
    nativeRef.current = true;
    const permission = await SpeechRecognition.requestPermissions();
    if (!activeRef.current) return;
    if (permission.speechRecognition !== "granted") throw new Error("Microphone permission দেওয়া হয়নি। Android Settings → Apps → Voca → Permissions → Microphone চালু করুন।");
    const availability = await SpeechRecognition.available();
    if (!activeRef.current) return;
    if (!availability.available) throw new Error("এই ফোনে speech recognition service পাওয়া যায়নি। Google app বা Speech Services install/update করুন।");

    const partial = await SpeechRecognition.addListener("partialResults", (event) => {
      if (!activeRef.current) return;
      const value = String(event.matches?.[0] || "").trim();
      if (!value) return;
      partialRef.current = value;
      setTranscript(appendText(committedRef.current, value));
      setStatus("কথা শুনে লেখা হচ্ছে…");
    });

    const finalResult = await SpeechRecognition.addListener("finalResults" as any, (event: any) => {
      if (!activeRef.current) return;
      const value = String(event.matches?.[0] || "").trim();
      nativeRetryRef.current = 0;
      if (value) committedRef.current = appendText(committedRef.current, value);
      partialRef.current = "";
      setTranscript(committedRef.current);
      setStatus(stopRequestedRef.current ? "শেষ লেখা সংরক্ষণ করছি…" : "আবার শুনছি…");
      if (activeRef.current && !stopRequestedRef.current) scheduleNativeRestart(350);
    });

    const state = await SpeechRecognition.addListener("listeningState", (event) => {
      if (!activeRef.current) return;
      if (event.status === "started") {
        setIsStarting(false);
        setIsListening(true);
        setStatus("শুনছি… কথা বলুন");
      } else {
        // Android can report end-of-speech before its final result. Wait for finalResults.
        setStatus("শেষ কথাগুলো সম্পূর্ণ করছি…");
      }
    });

    const speechError = await SpeechRecognition.addListener("speechError" as any, (event: any) => {
      if (!activeRef.current) return;
      const code = Number(event?.code);
      if (stopRequestedRef.current) return;

      if ([5, 6, 7, 8].includes(code) && nativeRetryRef.current < 3) {
        nativeRetryRef.current += 1;
        if (partialRef.current.trim()) commitPartial();
        setStatus("আবার শুনছি…");
        scheduleNativeRestart(code === 8 ? 850 : 450);
        return;
      }

      const tail = partialRef.current.trim();
      if (tail) commitPartial();
      activeRef.current = false;
      nativeRef.current = false;
      try { void SpeechRecognition.stop(); } catch { /* recognizer may already be stopped */ }
      void clearNativeListeners();
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setError(nativeRecognitionError(event));
      setStatus("Speech service বন্ধ হয়েছে");
    });

    listenersRef.current = [partial, finalResult, state, speechError];
    if (!activeRef.current) {
      await clearNativeListeners();
      return;
    }
    await startNativeRecognizer();
  }

  function startBrowserLive(): void {
    const speechWindow = window as Window & {
      SpeechRecognition?: new () => any;
      webkitSpeechRecognition?: new () => any;
    };
    const Recognition = speechWindow.SpeechRecognition || speechWindow.webkitSpeechRecognition;
    if (!Recognition) {
      throw new Error("এই Windows browser/app-এ built-in speech recognition নেই। Chrome বা Edge-এর সর্বশেষ version ব্যবহার করে দেখুন।");
    }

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
      setStatus("Browser speech service শুনছে…");
    };

    recognition.onresult = (event: any) => {
      if (!activeRef.current) return;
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
      committedRef.current = finalText;
      partialRef.current = interim;
      setTranscript(appendText(finalText, interim));
      setStatus("কথা শুনে লেখা হচ্ছে…");
    };

    recognition.onerror = (event: any) => {
      const code = String(event?.error || "");
      if (code === "no-speech" || code === "aborted") return;
      setError(browserRecognitionError(code));
      if (code === "not-allowed" || code === "service-not-allowed" || code === "network" || code === "language-not-supported") {
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setStatus("Speech service বন্ধ হয়েছে");
      }
    };

    recognition.onend = () => {
      if (activeRef.current && !stopRequestedRef.current) {
        setIsListening(true);
        setStatus("আবার শুনছি…");
        if (browserRestartTimerRef.current !== null) window.clearTimeout(browserRestartTimerRef.current);
        browserRestartTimerRef.current = window.setTimeout(() => {
          browserRestartTimerRef.current = null;
          if (!activeRef.current || stopRequestedRef.current) return;
          try { recognition.start(); }
          catch {
            setError("Browser speech service আবার চালু করা যায়নি। Chrome/Edge update করে দেখুন।");
            activeRef.current = false;
            setIsListening(false);
          }
        }, 350);
      } else {
        commitPartial();
        activeRef.current = false;
        setIsStarting(false);
        setIsListening(false);
        setIsFinishing(false);
        setStatus("সেশন শেষ");
      }
    };

    recognition.start();
  }

  function saveGeminiApiKey(): void {
    const value = geminiKeyDraft.trim();
    if (value.length < 20) {
      setGeminiKeyStatus("API Key সঠিকভাবে কপি হয়েছে কি না পরীক্ষা করুন।");
      return;
    }
    try {
      localStorage.setItem("voca_gemini_api_key", value);
      setGeminiApiKey(value);
      setGeminiKeyDraft("");
      setEditingGeminiKey(false);
      setGeminiKeyStatus("Gemini API Key এই ডিভাইসে সংরক্ষিত হয়েছে।");
      setError(null);
    } catch {
      setGeminiKeyStatus("এই ডিভাইসে API Key সংরক্ষণ করা যায়নি।");
    }
  }

  function clearGeminiApiKey(): void {
    try { localStorage.removeItem("voca_gemini_api_key"); } catch { /* storage unavailable */ }
    setGeminiApiKey("");
    setGeminiKeyDraft("");
    setEditingGeminiKey(true);
    setGeminiKeyStatus("সংরক্ষিত Gemini API Key মুছে ফেলা হয়েছে।");
  }

  function openGeminiKeyPage(): void {
    window.open("https://aistudio.google.com/apikey", "_blank", "noopener,noreferrer");
  }

  async function startGeminiTranscription(): Promise<void> {
    if (!geminiApiKey) {
      setEditingGeminiKey(true);
      throw new Error("আগে Gemini API Key সংরক্ষণ করুন।");
    }
    if (language === "ur-PK") {
      throw new Error("Gemini Live Transcribe-এর official supported language list-এ Urdu নেই। Urdu-এর জন্য Free Device Speech নির্বাচন করুন।");
    }

    const session = await startGeminiLive({
      apiKey: geminiApiKey,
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
        setStatus(result.isFinal ? "Final লেখা সংরক্ষিত" : "Gemini Live: কথা শুনে লেখা হচ্ছে…");
      },
      onError: (message) => {
        if (!activeRef.current || stopRequestedRef.current) return;
        const tail = partialRef.current.trim();
        if (tail) {
          committedRef.current = appendText(committedRef.current, tail);
          partialRef.current = "";
          setTranscript(committedRef.current);
        }
        activeRef.current = false;
        geminiSessionRef.current = null;
        setIsStarting(false);
        setIsListening(false);
        setIsFinishing(false);
        setError(message);
        setStatus("Gemini connection বন্ধ হয়েছে");
      }
    });

    geminiSessionRef.current = session;
    if (stopRequestedRef.current) {
      await session.stop();
      geminiSessionRef.current = null;
      commitPartial();
      activeRef.current = false;
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setStatus("সেশন শেষ");
      return;
    }

    if (!activeRef.current) {
      await session.stop();
      geminiSessionRef.current = null;
      return;
    }

    setIsStarting(false);
    setIsListening(true);
    setStatus("Gemini Live চলছে — কথা বলুন");
  }

  async function startLive(): Promise<void> {
    if (activeRef.current || isStarting || isFinishing) return;
    if (engine === "gemini" && !geminiApiKey) {
      setError("প্রথমে Gemini API Key বসিয়ে Save করুন।");
      setEditingGeminiKey(true);
      setView("home");
      return;
    }

    resetSession();
    setView("live");
    setIsStarting(true);
    setStatus(engine === "gemini" ? "Gemini Live সংযোগ তৈরি হচ্ছে…" : "Free device speech service চালু হচ্ছে…");
    activeRef.current = true;
    try {
      if (engine === "gemini") {
        nativeRef.current = false;
        await startGeminiTranscription();
      } else if (Capacitor.isNativePlatform() && Capacitor.getPlatform() === "android") {
        await startNativeLive();
      } else {
        nativeRef.current = false;
        startBrowserLive();
      }
    } catch (reason) {
      activeRef.current = false;
      nativeRef.current = false;
      geminiSessionRef.current = null;
      setIsStarting(false);
      setIsListening(false);
      setIsFinishing(false);
      setError(reason instanceof Error ? reason.message : "Speech recognition শুরু করা যায়নি।");
      setStatus("আবার শুরু করতে পারেন");
      await clearNativeListeners();
    }
  }

  async function stopLive(): Promise<void> {
    if (!activeRef.current && !isStarting && !isListening) return;
    stopRequestedRef.current = true;
    setIsStarting(false);
    setIsListening(false);
    setIsFinishing(true);
    setStatus("শেষ কথাগুলো সম্পূর্ণ করছি…");
    setSavedStatus("সেভ হচ্ছে…");

    if (engine === "gemini") {
      const session = geminiSessionRef.current;
      if (session) {
        geminiSessionRef.current = null;
        try { await session.stop(); }
        catch { setError("Gemini session বন্ধ করতে সমস্যা হয়েছে।"); }
        commitPartial();
        activeRef.current = false;
      }
      // If startup is still creating a session, startGeminiTranscription will
      // notice stopRequestedRef and close it as soon as the handshake completes.
      else if (isStarting) {
        // The connection handshake is still pending; startGeminiTranscription
        // will stop the new session once it has been created.
        return;
      } else {
        activeRef.current = false;
      }
    } else if (nativeRef.current) {
      if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
      try {
        await SpeechRecognition.stop();
        await new Promise((resolve) => window.setTimeout(resolve, 900));
      } catch {
        setError("Speech service বন্ধ করতে সমস্যা হয়েছে।");
      }
      commitPartial();
      activeRef.current = false;
      nativeRef.current = false;
      await clearNativeListeners();
    } else if (browserRef.current) {
      try { browserRef.current.stop(); } catch { /* already stopped */ }
      await new Promise((resolve) => window.setTimeout(resolve, 500));
      if (activeRef.current) commitPartial();
      activeRef.current = false;
      browserRef.current = null;
      if (browserRestartTimerRef.current !== null) window.clearTimeout(browserRestartTimerRef.current);
    } else {
      activeRef.current = false;
    }

    setIsStarting(false);
    setIsListening(false);
    setIsFinishing(false);
    setStatus("সেশন শেষ");
  }

  async function onCopy(): Promise<void> {
    try {
      await copyText(transcript);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1600);
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : "Copy করা যায়নি।");
    }
  }

  function openSession(session: SavedSession): void {
    activeRef.current = false;
    stopRequestedRef.current = true;
    if (browserRef.current) {
      try { browserRef.current.abort(); } catch { /* already stopped */ }
      browserRef.current = null;
    }
    if (nativeRef.current) {
      try { void SpeechRecognition.stop(); } catch { /* no active native session */ }
      nativeRef.current = false;
      void clearNativeListeners();
    }
    const oldGeminiSession = geminiSessionRef.current;
    geminiSessionRef.current = null;
    if (oldGeminiSession) void oldGeminiSession.stop();
    if (restartTimerRef.current !== null) window.clearTimeout(restartTimerRef.current);
    if (browserRestartTimerRef.current !== null) window.clearTimeout(browserRestartTimerRef.current);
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
            <p className="hero-subtitle">Free live speech to text</p>
            <label className="language-field">
              <span>Transcription Engine</span>
              <select value={engine} onChange={(event) => setEngine(event.target.value as "gemini" | "device")}>
                <option value="gemini">Gemini Live (AI transcription)</option>
                <option value="device">Free Device Speech (no API Key)</option>
              </select>
            </label>
            <label className="language-field">
              <span>ভাষা / Language</span>
              <select value={language} onChange={(event) => setLanguage(event.target.value)}>
                {LANGUAGES.map((item) => <option value={item.value} key={item.value}>{item.label}</option>)}
              </select>
            </label>
            {engine === "gemini" ? (
              <div className="key-setup">
                <div className="key-heading">
                  <strong>Gemini API Key</strong>
                  <span className={geminiApiKey ? "key-ready" : "key-needed"}>{geminiApiKey ? "KEY SAVED" : "KEY REQUIRED"}</span>
                </div>
                {editingGeminiKey ? (
                  <>
                    <label className="language-field">
                      <span>API Key paste করুন</span>
                      <input
                        className="key-input"
                        type="password"
                        autoComplete="off"
                        spellCheck={false}
                        value={geminiKeyDraft}
                        onChange={(event) => setGeminiKeyDraft(event.target.value)}
                        placeholder="AIza…"
                      />
                    </label>
                    <div className="key-actions">
                      <button className="secondary-button" type="button" onClick={saveGeminiApiKey}>Save Key</button>
                      <button className="secondary-button" type="button" onClick={openGeminiKeyPage}>Get API Key <ExternalLink size={14} /></button>
                      {geminiApiKey && <button className="secondary-button" type="button" onClick={() => { setEditingGeminiKey(false); setGeminiKeyDraft(""); }}>Cancel</button>}
                    </div>
                    <p className="key-help">Google AI Studio থেকে Key তৈরি করে এখানে paste করুন। Key এই ডিভাইসের local storage-এ থাকবে; GitHub-এ যাবে না।</p>
                  </>
                ) : (
                  <div className="key-saved-row">
                    <span>Gemini API Key এই ডিভাইসে সংরক্ষিত আছে।</span>
                    <button className="secondary-button" type="button" onClick={() => setEditingGeminiKey(true)}>Change</button>
                    <button className="secondary-button" type="button" onClick={clearGeminiApiKey}>Remove</button>
                    <button className="secondary-button" type="button" onClick={openGeminiKeyPage}>AI Studio <ExternalLink size={14} /></button>
                  </div>
                )}
                {geminiKeyStatus && <p className="key-help">{geminiKeyStatus}</p>}
                <p className="key-help">Gemini Transcribe Live 1 ব্যবহার হবে। Internet লাগবে এবং প্রতি session সর্বোচ্চ ১০ মিনিট। Free quota সীমিত হতে পারে।</p>
              </div>
            ) : (
              <p className="privacy-note">কোনো API Key বা subscription লাগে না। ফোন/Browser-এর speech service ব্যবহার করে; Internet লাগতে পারে।</p>
            )}
            {isElectronApp && engine === "device" ? (
              <button className="start-button" type="button" onClick={() => window.open(window.location.href, "_blank")}>
                <ExternalLink size={20} /><span>Chrome / Edge-এ খুলুন</span>
              </button>
            ) : (
              <button className="start-button" type="button" onClick={() => void startLive()} disabled={isStarting || (engine === "gemini" && !geminiApiKey)}>
                <Mic size={22} /><span>কথা বলা শুরু করুন</span>
              </button>
            )}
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
