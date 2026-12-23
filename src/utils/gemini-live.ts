import { Capacitor, CapacitorHttp } from "@capacitor/core";

export type GeminiTranscriptResult = {
  text: string;
  isFinal: boolean;
};

export type GeminiLiveSession = {
  stop: () => Promise<void>;
};

type StartOptions = {
  apiKey: string;
  language: string;
  onResult: (result: GeminiTranscriptResult) => void;
  onError: (message: string) => void;
};

const TOKEN_URL = "https://generativelanguage.googleapis.com/v1beta/auth_tokens";
const SOCKET_BASE = "wss://generativelanguage.googleapis.com/ws/google.ai.generativelanguage.v1beta.GenerativeService.BidiGenerateContentConstrained";
const MODEL = "models/gemini-transcribe-live-1";
const TARGET_RATE = 16000;
const SESSION_MAX_MS = 10 * 60 * 1000;

function languageHint(language: string): string[] {
  if (language === "bn-BD" || language === "en-US" || language === "hi-IN") return [language];
  if (language === "ar-SA") return []; // Allow automatic detection across Arabic locales.
  if (language === "ur-PK") {
    throw new Error("Gemini Live Transcribe-এর official supported language list-এ Urdu নেই। Urdu-এর জন্য Free Device Speech নির্বাচন করুন।");
  }
  return [];
}

function friendlyApiError(status: number, detail: string): Error {
  const text = (detail || "").toLowerCase();
  if (status === 400) return new Error("Gemini request গ্রহণ করেনি। API Key, model access ও ভাষা settings পরীক্ষা করুন। " + detail);
  if (status === 401) return new Error("Gemini API Key সঠিক নয় বা সক্রিয় হয়নি। AI Studio থেকে নতুন Key নাও।");
  if (status === 403) return new Error("এই Google project-এ Gemini API অনুমতি নেই। AI Studio-তে Gemini API চালু আছে কি না দেখো।");
  if (status === 404) return new Error("Gemini Transcribe Live model পাওয়া যাচ্ছে না। Project-এ Live API access পরীক্ষা করো।");
  if (status === 429) return new Error("Gemini free quota বা request limit শেষ হয়েছে। AI Studio Usage page-এ quota পরীক্ষা করো।");
  if (text.includes("api key")) return new Error("Gemini API Key যাচাই করা যায়নি। Key আবার কপি করে বসাও।");
  return new Error("Gemini সংযোগ তৈরি হয়নি (" + status + ")। " + (detail || "Internet ও API access পরীক্ষা করো।"));
}

async function createEphemeralToken(apiKey: string, language: string): Promise<string> {
  const now = Date.now();
  const languageCodes = languageHint(language);
  const config = {
    model: MODEL,
    generationConfig: { responseModalities: ["TEXT"] },
    inputAudioTranscription: {
      languageCodes,
      mode: "VERBATIM"
    }
  };
  const body = {
    uses: 1,
    expireTime: new Date(now + 10 * 60 * 1000).toISOString(),
    newSessionExpireTime: new Date(now + 60 * 1000).toISOString(),
    bidiGenerateContentSetup: config
  };

  let status = 0;
  let data: any;

  try {
    if (Capacitor.isNativePlatform()) {
      const response = await CapacitorHttp.post({
        url: TOKEN_URL,
        headers: {
          "Content-Type": "application/json",
          "x-goog-api-key": apiKey
        },
        data: body,
        connectTimeout: 15000,
        readTimeout: 20000
      });
      status = response.status;
      data = response.data;
    } else {
      const controller = new AbortController();
      const timeout = window.setTimeout(() => controller.abort(), 20000);
      let response: Response;
      try {
        response = await fetch(TOKEN_URL, {
          method: "POST",
          headers: {
            "Content-Type": "application/json",
            "x-goog-api-key": apiKey
          },
          body: JSON.stringify(body),
          signal: controller.signal
        });
      } finally {
        window.clearTimeout(timeout);
      }
      status = response.status;
      const raw = await response.text();
      try { data = raw ? JSON.parse(raw) : {}; }
      catch { data = { error: { message: raw } }; }
    }
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error || "");
    throw new Error("Gemini token তৈরি করা যায়নি। Internet সংযোগ পরীক্ষা করো। " + message);
  }

  if (status < 200 || status >= 300) {
    const detail = String(data?.error?.message || data?.message || "");
    throw friendlyApiError(status, detail);
  }

  const token = String(data?.name || data?.token || "").trim();
  if (!token) throw new Error("Google থেকে temporary token পাওয়া যায়নি। API response পরীক্ষা করো।");
  return token;
}

function encodePcm16(input: Float32Array, sourceRate: number): ArrayBuffer {
  const ratio = sourceRate / TARGET_RATE;
  const outputLength = Math.max(1, Math.floor(input.length / ratio));
  const output = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const position = i * ratio;
    const start = Math.min(input.length - 1, Math.floor(position));
    const next = Math.min(input.length - 1, start + 1);
    const fraction = position - start;
    const sample = Math.max(-1, Math.min(1, input[start] * (1 - fraction) + input[next] * fraction));
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }
  return output.buffer;
}

function arrayBufferToBase64(buffer: ArrayBuffer): string {
  const bytes = new Uint8Array(buffer);
  let binary = "";
  const stride = 0x8000;
  for (let offset = 0; offset < bytes.length; offset += stride) {
    binary += String.fromCharCode(...bytes.subarray(offset, Math.min(offset + stride, bytes.length)));
  }
  return btoa(binary);
}

function mediaError(error: unknown): Error {
  const value = error as { name?: string; message?: string };
  const name = String(value?.name || "");
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new Error("Microphone permission দেওয়া হয়নি। Android/Windows settings থেকে Voca-কে Microphone access দাও।");
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new Error("Microphone পাওয়া যায়নি।");
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return new Error("Microphone অন্য app ব্যবহার করছে। অন্য app বন্ধ করে আবার চেষ্টা করো।");
  }
  return new Error(String(value?.message || "Microphone চালু করা যায়নি।"));
}

export async function startGeminiLive(options: StartOptions): Promise<GeminiLiveSession> {
  const apiKey = options.apiKey.trim();
  if (apiKey.length < 10) throw new Error("সঠিক Gemini API Key বসাও।");
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("এই app-এ microphone streaming পাওয়া যাচ্ছে না। Android/Chrome/Edge update করে আবার চেষ্টা করো।");
  }

  let stream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let socket: WebSocket | null = null;
  let stopped = false;
  let stopping = false;
  let cleaned = false;
  let maxSessionTimer = 0;
  let setupTimer = 0;
  let setupResolved = false;
  let resolveSetup: (() => void) | null = null;
  let rejectSetup: ((error: Error) => void) | null = null;
  let resolveFinal: (() => void) | null = null;
  let finalPromise: Promise<void> | null = null;

  const setupPromise = new Promise<void>((resolve, reject) => {
    resolveSetup = resolve;
    rejectSetup = reject;
  });
  void setupPromise.catch(() => undefined);

  const cleanup = async (closeSocket: boolean): Promise<void> => {
    if (cleaned) return;
    cleaned = true;
    if (maxSessionTimer) window.clearTimeout(maxSessionTimer);
    if (setupTimer) window.clearTimeout(setupTimer);

    if (processor) {
      processor.onaudioprocess = null;
      try { processor.disconnect(); } catch { /* already disconnected */ }
    }
    try { source?.disconnect(); } catch { /* already disconnected */ }
    try { silentGain?.disconnect(); } catch { /* already disconnected */ }
    stream?.getTracks().forEach((track) => track.stop());

    if (audioContext && audioContext.state !== "closed") {
      try { await audioContext.close(); } catch { /* context already closed */ }
    }
    if (closeSocket && socket && socket.readyState < WebSocket.CLOSING) {
      try { socket.close(1000, "Voca transcription ended"); } catch { /* already closed */ }
    }
  };

  const fail = (message: string): void => {
    if (stopped || stopping) return;
    stopped = true;
    options.onError(message);
    if (!setupResolved && rejectSetup) rejectSetup(new Error(message));
    void cleanup(true);
  };

  try {
    stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true
      },
      video: false
    });

    const token = await createEphemeralToken(apiKey, options.language);
    if (stopped) {
      await cleanup(true);
      throw new Error("Transcription শুরু করার আগেই বন্ধ করা হয়েছে।");
    }

    socket = new WebSocket(SOCKET_BASE + "?access_token=" + encodeURIComponent(token));

    socket.onmessage = async (event: MessageEvent<string | Blob>) => {
      let raw = "";
      try {
        raw = typeof event.data === "string"
          ? event.data
          : event.data instanceof Blob
            ? await event.data.text()
            : new TextDecoder().decode(event.data as ArrayBuffer);
      } catch {
        return;
      }

      let message: any;
      try { message = JSON.parse(raw); }
      catch { return; }

      if (message.error) {
        const status = Number(message.error.code || 0);
        fail(friendlyApiError(status, String(message.error.message || "" )).message);
        return;
      }

      if (message.setupComplete) {
        if (setupTimer) window.clearTimeout(setupTimer);
        setupResolved = true;
        resolveSetup?.();
        return;
      }

      if (message.goAway) {
        fail("Gemini session শেষের দিকে। লেখা সেভ হয়েছে; নতুন সেশন শুরু করো।");
        return;
      }

      const content = message.serverContent;
      if (!content) return;

      if (content.interimInputTranscription) {
        const text = String(content.interimInputTranscription.text || "").trim();
        options.onResult({ text, isFinal: false });
      }

      if (content.inputTranscription) {
        const text = String(content.inputTranscription.text || "").trim();
        options.onResult({ text, isFinal: true });
        if (resolveFinal) resolveFinal();
        resolveFinal = null;
      }

      if (content.turnComplete && resolveFinal) {
        resolveFinal();
        resolveFinal = null;
      }
    };

    socket.onerror = () => {
      fail("Gemini WebSocket connection হয়নি। API Key, network এবং Google API access পরীক্ষা করো।");
    };

    socket.onclose = (event) => {
      if (!stopped && !stopping) {
        const reason = event.reason || "Gemini connection বিচ্ছিন্ন হয়েছে।";
        fail(reason + " আবার Start চাপো।");
      }
    };

    await new Promise<void>((resolve, reject) => {
      if (!socket) {
        reject(new Error("Gemini WebSocket তৈরি হয়নি।"));
        return;
      }
      const timeout = window.setTimeout(() => reject(new Error("Gemini WebSocket connection timeout।")), 15000);
      socket.addEventListener("open", () => {
        window.clearTimeout(timeout);
        resolve();
      }, { once: true });
      socket.addEventListener("error", () => {
        window.clearTimeout(timeout);
        reject(new Error("Gemini WebSocket connection error।"));
      }, { once: true });
    });

    if (!socket || stopped) throw new Error("Gemini connection চালু হয়নি।");

    const languageCodes = languageHint(options.language);
    socket.send(JSON.stringify({
      setup: {
        model: MODEL,
        generationConfig: { responseModalities: ["TEXT"] },
        inputAudioTranscription: {
          languageCodes,
          mode: "VERBATIM"
        }
      }
    }));

    setupTimer = window.setTimeout(() => {
      if (!setupResolved && rejectSetup) rejectSetup(new Error("Gemini setup response পাওয়া যায়নি। API Key বা model permission পরীক্ষা করো।"));
    }, 15000);

    await setupPromise;
    if (stopped) throw new Error("Gemini session বন্ধ হয়েছে।");

    try { audioContext = new AudioContext({ sampleRate: TARGET_RATE }); }
    catch { audioContext = new AudioContext(); }
    await audioContext.resume();

    source = audioContext.createMediaStreamSource(stream);
    processor = audioContext.createScriptProcessor(2048, 1, 1);
    silentGain = audioContext.createGain();
    silentGain.gain.value = 0;

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!socket || socket.readyState !== WebSocket.OPEN || stopped || stopping) return;
      const samples = event.inputBuffer.getChannelData(0);
      if (!samples.length) return;
      try {
        const pcm = encodePcm16(samples, audioContext?.sampleRate || TARGET_RATE);
        socket.send(JSON.stringify({
          realtimeInput: {
            audio: {
              data: arrayBufferToBase64(pcm),
              mimeType: "audio/pcm;rate=16000"
            }
          }
        }));
      } catch {
        fail("Audio Gemini-তে পাঠানো যাচ্ছে না। Internet connection পরীক্ষা করো।");
      }
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioContext.destination);

    maxSessionTimer = window.setTimeout(() => {
      fail("Gemini Live transcription session-এর ১০ মিনিটের সীমা শেষ হয়েছে। লেখা সেভ করে আবার Start করো।");
    }, SESSION_MAX_MS);

    return {
      stop: async () => {
        if (stopped || stopping) return;
        stopping = true;
        if (processor) processor.onaudioprocess = null;
        stream?.getTracks().forEach((track) => track.stop());

        finalPromise = new Promise<void>((resolve) => {
          resolveFinal = resolve;
        });

        if (socket?.readyState === WebSocket.OPEN) {
          try {
            socket.send(JSON.stringify({ realtimeInput: { audioStreamEnd: true } }));
          } catch { /* connection is closing */ }
        }

        await Promise.race([
          finalPromise,
          new Promise<void>((resolve) => window.setTimeout(resolve, 2500))
        ]);

        stopped = true;
        await cleanup(true);
      }
    };
  } catch (error) {
    stopped = true;
    await cleanup(true);
    throw mediaError(error);
  }
}
