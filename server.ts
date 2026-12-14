import "dotenv/config";
import http from "node:http";
import path from "node:path";
import { fileURLToPath } from "node:url";
import express, { type Request, type Response } from "express";
import {
  GoogleGenAI,
  Modality,
  Type,
  type LiveServerMessage,
} from "@google/genai";
import { WebSocketServer, type WebSocket } from "ws";

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const PORT = Number(process.env.PORT) || 3000;

function getApiKey(): string | undefined {
  const key = process.env.GEMINI_API_KEY?.trim();
  if (!key || key === "MY_GEMINI_API_KEY") {
    return undefined;
  }
  return key;
}

const sharedAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "unconfigured",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

const liveAi = new GoogleGenAI({
  apiKey: process.env.GEMINI_API_KEY || "unconfigured",
  apiVersion: "v1beta",
  httpOptions: {
    headers: {
      "User-Agent": "aistudio-build",
    },
  },
});

function formatApiError(err: unknown): { status: number; message: string } {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes("api_key_invalid") || lower.includes("permission_denied") || lower.includes("api key")) {
    return {
      status: 401,
      message: "Gemini API key is missing or invalid. Check Settings > Secrets.",
    };
  }
  if (lower.includes("resource_exhausted") || lower.includes("429") || lower.includes("quota")) {
    return {
      status: 429,
      message: "API rate limit reached. Please wait a moment and try again.",
    };
  }
  if (lower.includes("not_found") || lower.includes("404")) {
    return {
      status: 502,
      message: "Transcription model endpoint was not found.",
    };
  }
  return {
    status: 500,
    message: raw || "Unexpected transcription error.",
  };
}

interface TranslateSegmentInput {
  index: number;
  text: string;
}

async function startServer() {
  const app = express();

  app.get("/api/health", (_req: Request, res: Response) => {
    res.json({ ok: true, configured: Boolean(getApiKey()) });
  });

  app.post(
    "/api/transcribe",
    express.raw({
      type: ["audio/*", "video/*", "application/octet-stream"],
      limit: "45mb",
    }),
    express.json({ limit: "60mb" }),
    async (req: Request, res: Response) => {
      if (!getApiKey()) {
        res.status(503).json({
          error: "Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets.",
        });
        return;
      }

      try {
        let base64Audio = "";
        let mimeType = "audio/webm";

        if (Buffer.isBuffer(req.body)) {
          base64Audio = req.body.toString("base64");
          mimeType =
            (req.headers["x-audio-mime"] as string) ||
            req.headers["content-type"]?.split(";")[0] ||
            "audio/webm";
        } else if (req.body && typeof req.body === "object") {
          base64Audio = String(req.body.data || "");
          mimeType = String(req.body.mimeType || "audio/webm");
        }

        if (!base64Audio) {
          res.status(400).json({ error: "No audio data was provided." });
          return;
        }

        const normalizedMime = mimeType.split(";")[0].trim() || "audio/webm";

        const transcribeResponse = await sharedAi.models.generateContent({
          model: "gemini-3.5-transcribe",
          contents: {
            parts: [
              {
                inlineData: {
                  mimeType: normalizedMime,
                  data: base64Audio,
                },
              },
              {
                text: "Transcribe this audio verbatim in its original spoken language(s). Automatically detect every spoken language, preserve native script, accurate punctuation, and natural paragraph breaks.",
              },
            ],
          },
        });

        res.json({
          text: (transcribeResponse.text ?? "").trim(),
        });
      } catch (err) {
        const formatted = formatApiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  app.post(
    "/api/translate",
    express.json({ limit: "2mb" }),
    async (req: Request, res: Response) => {
      if (!getApiKey()) {
        res.status(503).json({
          error: "Gemini API key is not configured. Add GEMINI_API_KEY in Settings > Secrets.",
        });
        return;
      }

      try {
        const targetLanguage = String(req.body?.targetLanguage || "").trim();
        const rawSegments = Array.isArray(req.body?.segments)
          ? (req.body.segments as TranslateSegmentInput[])
          : [];

        if (!targetLanguage) {
          res.status(400).json({ error: "Please select a target language." });
          return;
        }
        if (rawSegments.length === 0) {
          res.status(400).json({ error: "No transcript segments to translate." });
          return;
        }

        const promptPayload = rawSegments.map((s, idx) => ({
          index: typeof s.index === "number" ? s.index : idx + 1,
          text: String(s.text || ""),
        }));

        const response = await sharedAi.models.generateContent({
          model: "gemini-3.5-flash-lite",
          contents: `Translate every subtitle segment accurately and naturally into ${targetLanguage}. Keep the exact same array length and matching "index" values so timestamps remain aligned.\n\nSegments JSON:\n${JSON.stringify(promptPayload)}`,
          config: {
            responseMimeType: "application/json",
            responseSchema: {
              type: Type.OBJECT,
              properties: {
                detectedSourceLanguage: {
                  type: Type.STRING,
                  description: "Detected source language name(s) of the original transcript.",
                },
                translations: {
                  type: Type.ARRAY,
                  items: {
                    type: Type.OBJECT,
                    properties: {
                      index: { type: Type.INTEGER },
                      translatedText: { type: Type.STRING },
                    },
                    required: ["index", "translatedText"],
                  },
                },
              },
              required: ["detectedSourceLanguage", "translations"],
            },
          },
        });

        const parsed = JSON.parse((response.text ?? "{}").trim()) as {
          detectedSourceLanguage?: string;
          translations?: Array<{ index: number; translatedText: string }>;
        };

        res.json({
          detectedSourceLanguage: parsed.detectedSourceLanguage || "Auto-detected",
          targetLanguage,
          translations: Array.isArray(parsed.translations) ? parsed.translations : [],
        });
      } catch (err) {
        const formatted = formatApiError(err);
        res.status(formatted.status).json({ error: formatted.message });
      }
    }
  );

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: "/ws/transcribe-live" });

  wss.on("connection", async (clientWs: WebSocket) => {
    if (!getApiKey()) {
      clientWs.send(
        JSON.stringify({
          type: "error",
          message: "Gemini API key is not configured in Settings > Secrets.",
        })
      );
      clientWs.close();
      return;
    }

    let session: Awaited<ReturnType<typeof liveAi.live.connect>> | null = null;
    let isClosed = false;

    try {
      session = await liveAi.live.connect({
        model: "gemini-3.5-transcribe-live",
        config: {
          responseModalities: [Modality.TEXT],
          inputAudioTranscription: {
            languageCodes: [],
          },
        },
        callbacks: {
          onopen: () => {
            if (!isClosed && clientWs.readyState === clientWs.OPEN) {
              clientWs.send(JSON.stringify({ type: "ready" }));
            }
          },
          onmessage: (message: LiveServerMessage) => {
            if (isClosed || clientWs.readyState !== clientWs.OPEN) return;
            const content = message.serverContent;
            if (content?.interimInputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "interim",
                  text: content.interimInputTranscription.text,
                })
              );
            }
            if (content?.inputTranscription?.text) {
              clientWs.send(
                JSON.stringify({
                  type: "transcript",
                  text: content.inputTranscription.text,
                })
              );
            }
          },
          onerror: (err) => {
            if (!isClosed && clientWs.readyState === clientWs.OPEN) {
              const formatted = formatApiError(err);
              clientWs.send(
                JSON.stringify({ type: "error", message: formatted.message })
              );
            }
          },
          onclose: () => {
            if (!isClosed && clientWs.readyState === clientWs.OPEN) {
              clientWs.send(JSON.stringify({ type: "closed" }));
              clientWs.close();
            }
          },
        },
      });
    } catch (err) {
      const formatted = formatApiError(err);
      if (clientWs.readyState === clientWs.OPEN) {
        clientWs.send(JSON.stringify({ type: "error", message: formatted.message }));
        clientWs.close();
      }
      return;
    }

    clientWs.on("message", (raw) => {
      if (isClosed || !session) return;
      try {
        const msg = JSON.parse(raw.toString()) as { audio?: string };
        if (msg.audio) {
          session.sendRealtimeInput({
            audio: {
              data: msg.audio,
              mimeType: "audio/pcm;rate=16000",
            },
          });
        }
      } catch {
        // Ignore malformed frame
      }
    });

    clientWs.on("close", () => {
      isClosed = true;
      try {
        session?.close();
      } catch {
        // Ignore close errors
      }
    });
  });

  if (process.env.NODE_ENV !== "production") {
    const { createServer: createViteServer } = await import("vite");
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== "true",
      },
      appType: "spa",
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(__dirname, "dist");
    app.use(express.static(distDir));
    app.get("*", (_req: Request, res: Response) => {
      res.sendFile(path.join(distDir, "index.html"));
    });
  }

  server.listen(PORT, "0.0.0.0", () => {
    console.log(`Voca server listening on http://localhost:${PORT}`);
  });
}

startServer();
