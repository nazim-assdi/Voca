# Voca — Private Offline Transcriber

Voca is a local-first speech transcription workspace. Audio is decoded in your browser and transcribed on your computer with a bundled, quantized multilingual Whisper Tiny model. There are no Gemini calls, API keys, cloud uploads, analytics, remote fonts or runtime model downloads.

## What works offline

- Audio file transcription with local Whisper inference.
- Local microphone recording, followed by offline transcription.
- Automatic language detection or a selectable spoken language.
- Timestamped transcript segments with editable text.
- TXT and SRT export.
- PWA/service-worker caching for repeat offline launches.
- CPU/WASM inference with an 8-bit model to keep memory use practical.

## First-time preparation

The build step needs internet once to install npm dependencies and download the Whisper model/runtime assets. After the build is complete, Voca runs without an internet connection.

Requirements: Node.js 22 or newer and npm.

    npm install
    npm run build
    npm start

Open http://127.0.0.1:4173. Keep the local server window open while using Voca.

For development:

    npm run dev

The dev command also prepares the local model files if they are not present yet.

## Model and performance

Default engine: onnx-community/whisper-tiny, multilingual, Q8/INT8 ONNX weights, running through Transformers.js and ONNX Runtime Web on CPU/WASM. This intentionally favours a smaller memory footprint for computers with 8 GB RAM. Tiny models are faster and smaller, but can be less accurate than Whisper Base or Small, especially with noisy audio, accents, or less-resourced languages.

Audio is limited to 150 MB and 60 minutes per file to reduce memory pressure. Actual limits depend on browser codecs and available RAM. Use a recent Chromium-based browser for the most consistent local experience.

Whisper produces timestamped chunks, not guaranteed studio-grade word alignment. If the model does not return timing chunks, Voca marks fallback timing as estimated.

## Build artifact

The GitHub Actions workflow builds the app with model assets included and uploads a Voca-Offline artifact. The artifact contains the static app and local Node launcher. Node.js must be installed on the target computer; no internet is needed to launch after downloading the artifact.

## Model attribution

The bundled model is onnx-community/whisper-tiny, an ONNX conversion of OpenAI Whisper Tiny. The model and runtime keep their upstream licences and notices. See the Hugging Face model repository and Transformers.js documentation.

- https://huggingface.co/onnx-community/whisper-tiny
- https://huggingface.co/docs/transformers.js

## Privacy

Voca makes no application-level requests to external services. The local browser requests only same-origin Voca files, the bundled model and bundled ONNX runtime. Transcribed text and audio are held in the current session; Voca does not upload them.
