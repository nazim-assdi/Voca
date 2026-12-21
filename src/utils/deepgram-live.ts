export type DeepgramTranscriptResult = {
  text: string;
  isFinal: boolean;
};

export type DeepgramLiveSession = {
  stop: () => Promise<void>;
};

type StartOptions = {
  apiKey: string;
  language: string;
  onResult: (result: DeepgramTranscriptResult) => void;
  onError: (message: string) => void;
};

const TARGET_RATE = 16000;

function makeError(error: unknown): Error {
  const value = error as { name?: string; message?: string };
  const name = String(value?.name || "");
  if (name === "NotAllowedError" || name === "SecurityError") {
    return new Error("মাইক্রোফোন permission দেওয়া হয়নি। Android Settings → Apps → Voca → Permissions → Microphone চালু করুন।");
  }
  if (name === "NotFoundError" || name === "DevicesNotFoundError") {
    return new Error("কোনো microphone পাওয়া যায়নি। Microphone সংযুক্ত আছে কি না দেখুন।");
  }
  if (name === "NotReadableError" || name === "TrackStartError") {
    return new Error("Microphone অন্য app ব্যবহার করছে। অন্য app বন্ধ করে আবার চেষ্টা করুন।");
  }
  return new Error(String(value?.message || "Microphone চালু করা যায়নি।"));
}

function encodePcm16(input: Float32Array, sourceRate: number): ArrayBuffer {
  const ratio = sourceRate / TARGET_RATE;
  const outputLength = Math.floor(input.length / ratio);
  const output = new Int16Array(outputLength);

  for (let i = 0; i < outputLength; i += 1) {
    const start = Math.floor(i * ratio);
    const end = Math.min(input.length, Math.floor((i + 1) * ratio));
    let total = 0;
    let count = 0;

    for (let j = start; j < Math.max(start + 1, end); j += 1) {
      total += input[Math.min(j, input.length - 1)] || 0;
      count += 1;
    }

    const sample = Math.max(-1, Math.min(1, total / Math.max(1, count)));
    output[i] = sample < 0 ? sample * 0x8000 : sample * 0x7fff;
  }

  return output.buffer;
}

function languageCode(value: string): string {
  return value.split("-")[0].toLowerCase();
}

export async function startDeepgramLive(options: StartOptions): Promise<DeepgramLiveSession> {
  const apiKey = options.apiKey.trim();
  if (!apiKey) throw new Error("আগে Deepgram API Key সংরক্ষণ করুন।");
  if (!navigator.mediaDevices?.getUserMedia) {
    throw new Error("এই device-এ microphone streaming চালু নেই। App permission এবং browser/WebView update পরীক্ষা করুন।");
  }

  let stream: MediaStream | null = null;
  let audioContext: AudioContext | null = null;
  let source: MediaStreamAudioSourceNode | null = null;
  let processor: ScriptProcessorNode | null = null;
  let silentGain: GainNode | null = null;
  let socket: WebSocket | null = null;
  let keepAliveTimer = 0;
  let stopping = false;
  let stopped = false;
  let cleaned = false;

  const cleanup = async (closeSocket: boolean): Promise<void> => {
    if (cleaned) return;
    cleaned = true;

    if (keepAliveTimer) window.clearInterval(keepAliveTimer);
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
      try { socket.close(1000, "Voca stopped"); } catch { /* socket already closed */ }
    }
  };

  const failSession = (message: string): void => {
    if (stopped || stopping) return;
    stopping = true;
    stopped = true;
    options.onError(message);
    if (processor) processor.onaudioprocess = null;
    stream?.getTracks().forEach((track) => track.stop());
    try {
      if (socket && socket.readyState < WebSocket.CLOSING) {
        socket.close(1011, "Voca stream error");
      }
    } catch { /* socket already closed */ }
    void cleanup(false);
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

    try {
      audioContext = new AudioContext({ sampleRate: TARGET_RATE });
    } catch {
      audioContext = new AudioContext();
    }
    await audioContext.resume();

    source = audioContext.createMediaStreamSource(stream);
    processor = audioContext.createScriptProcessor(2048, 1, 1);
    silentGain = audioContext.createGain();
    silentGain.gain.value = 0;

    const query = new URLSearchParams({
      model: "nova-3",
      language: languageCode(options.language),
      interim_results: "true",
      smart_format: "true",
      punctuate: "true",
      endpointing: "300",
      utterance_end_ms: "1000",
      encoding: "linear16",
      sample_rate: String(TARGET_RATE),
      channels: "1"
    });

    socket = new WebSocket(
      "wss://api.deepgram.com/v1/listen?" + query.toString(),
      ["token", apiKey]
    );

    await new Promise<void>((resolve, reject) => {
      if (!socket) {
        reject(new Error("Deepgram connection তৈরি করা যায়নি।"));
        return;
      }

      const timeout = window.setTimeout(() => {
        reject(new Error("Deepgram connection timeout। Internet সংযোগ পরীক্ষা করুন।"));
      }, 15000);

      socket.onopen = () => {
        window.clearTimeout(timeout);
        resolve();
      };

      socket.onerror = () => {
        window.clearTimeout(timeout);
        reject(new Error("Deepgram-এর সঙ্গে সংযোগ হয়নি। API Key, internet এবং account credit পরীক্ষা করুন।"));
      };

      socket.onclose = (event) => {
        window.clearTimeout(timeout);
        if (socket && socket.readyState !== WebSocket.OPEN && !stopped) {
          reject(new Error(event.reason || "Deepgram connection বন্ধ হয়েছে। API Key এবং account status পরীক্ষা করুন।"));
        }
      };
    });

    if (!socket || !audioContext || !source || !processor || !silentGain) {
      throw new Error("Audio stream প্রস্তুত করা যায়নি।");
    }

    socket.onmessage = (event: MessageEvent<string>) => {
      if (stopped || typeof event.data !== "string") return;

      let message: any;
      try { message = JSON.parse(event.data); }
      catch { return; }

      if (message.type === "Results") {
        const text = String(message.channel?.alternatives?.[0]?.transcript || "").trim();
        if (text) {
          options.onResult({
            text,
            isFinal: message.is_final === true
          });
        }
        return;
      }

      if (message.type === "Error" || message.type === "error") {
        const detail = String(message.description || message.message || message.err_msg || "Unknown service error");
        failSession("Deepgram error: " + detail);
      }
    };

    socket.onclose = (event) => {
      if (!stopped && !stopping) {
        failSession(
          event.reason
            ? "Deepgram connection বন্ধ হয়েছে: " + event.reason
            : "Deepgram connection বিচ্ছিন্ন হয়েছে। Internet পরীক্ষা করে আবার চেষ্টা করুন।"
        );
      }
    };

    processor.onaudioprocess = (event: AudioProcessingEvent) => {
      if (!socket || socket.readyState !== WebSocket.OPEN || stopped) return;
      const channel = event.inputBuffer.getChannelData(0);
      if (channel.length === 0) return;
      try {
        socket.send(encodePcm16(channel, audioContext?.sampleRate || TARGET_RATE));
      } catch {
        failSession("Audio stream পাঠানো যাচ্ছে না। Internet সংযোগ পরীক্ষা করুন।");
      }
    };

    source.connect(processor);
    processor.connect(silentGain);
    silentGain.connect(audioContext.destination);

    keepAliveTimer = window.setInterval(() => {
      if (socket?.readyState === WebSocket.OPEN && !stopped && !stopping) {
        try { socket.send(JSON.stringify({ type: "KeepAlive" })); }
        catch { /* connection is already closing */ }
      }
    }, 5000);

    return {
      stop: async () => {
        if (stopped || stopping) return;
        stopping = true;

        if (processor) processor.onaudioprocess = null;
        stream?.getTracks().forEach((track) => track.stop());

        if (socket?.readyState === WebSocket.OPEN) {
          try { socket.send(JSON.stringify({ type: "CloseStream" })); }
          catch { /* connection is closing */ }
        }

        const closeWait = new Promise<void>((resolve) => {
          if (!socket || socket.readyState >= WebSocket.CLOSING) {
            resolve();
            return;
          }
          socket.addEventListener("close", () => resolve(), { once: true });
        });

        await Promise.race([
          closeWait,
          new Promise<void>((resolve) => window.setTimeout(resolve, 1400))
        ]);

        stopped = true;
        await cleanup(true);
      }
    };
  } catch (error) {
    stopped = true;
    await cleanup(true);
    throw makeError(error);
  }
}
