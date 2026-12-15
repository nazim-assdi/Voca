# Voca — Private Offline Transcriber

Voca is a local-first speech transcription studio. Audio is decoded and transcribed on the device with a bundled, quantized multilingual Whisper Tiny model. There are no Gemini calls, API keys, cloud uploads, analytics, remote fonts or runtime model downloads.

## Professional transcription workspace

- Offline multilingual Whisper Tiny transcription, including Bengali, English, Arabic, Urdu and many additional Whisper languages.
- Automatic language detection or manually selected spoken language.
- Minimal three-action start screen: Live, File and Record. Live opens a focused live transcript with a call-style end control; completed sessions expose Copy, TXT, SRT, VTT, JSON and Translate actions.
- Capture-safe navigation and cancellable microphone permission startup, with stale microphone requests prevented from interfering with a newer session.
- Unmount cleanup invalidates pending microphone permission and audio decode jobs, stops active streams and detaches recorder callbacks.
- Empty/no-speech file and live sessions are not falsely saved as completed transcripts; older empty history entries have a recovery screen.
- Copy falls back to a local selection-based clipboard path when the Web Clipboard API is unavailable.
- Bounded live-audio window extraction, timestamp-aware overlap handling and multilingual repeated-word trimming at chunk boundaries.
- Regression checks cover microphone cancellation races, bounded chunk extraction, overlap-boundary segments and Bengali/Arabic repeated-word handling.
- Unicode-aware chunk de-duplication is tested against Bengali and Arabic text, without trimming repeated phrases later in the same window.
- Best-accuracy live mode uses 8-second windows, 1.25-second overlap and two-beam decoding; Faster response mode uses shorter windows and greedy decoding. Beam search may increase latency.
- Spoken-language selection is available in the file workflow to reduce errors from automatic language detection. The Translate action explains that an offline translation model is not bundled yet.
- Windows desktop uses up to 4 shared-memory WASM CPU threads when cross-origin isolation is available; otherwise Voca safely uses one compatible thread.
- Optional microphone recording with a memory-conscious 20-minute session limit.
- Audio normalization option for quiet recordings.
- Sentence/segment timestamps or Whisper word-level timestamps.
- Editable transcript with search, autosave and click-to-play timestamp navigation.
- Local session library using IndexedDB. Only transcript text and metadata are saved; source audio files are not.
- Copy, TXT, SRT, VTT and JSON export.
- Dark/light themes, responsive interface and keyboard shortcuts (Ctrl/Cmd+F to search; Ctrl/Cmd+Enter to transcribe).

## Desktop and mobile builds

GitHub Actions builds:
- Windows x64 NSIS installer (Voca Setup 1.7.0.exe).
- Android debug APK (app-debug.apk) for sideloading.

Open the repository's Actions tab and download the Voca-Windows-x64-Installer or Voca-Android-APK artifact. The Android APK is debug-signed for direct testing/sideloading; Play Store publishing requires a separately managed release signing key. The Windows installer is not code-signed and may show a SmartScreen warning.

## First-time preparation

The build pipeline needs internet to install dependencies and download the Whisper model/runtime assets. Those model and runtime files are bundled into the Windows installer and Android APK. After installation, transcription runs without internet.

For local web development:

    npm install
    npm run dev

To create a production web build:

    npm run build

To build Windows x64:

    npm run build:windows

To create and build Android locally (Android SDK + JDK 21 required):

    npm run build
    npx cap add android
    node scripts/prepare-android.mjs
    npx cap sync android
    cd android
    ./gradlew assembleDebug

## Model and performance

Default engine: onnx-community/whisper-tiny, multilingual, Q8/INT8 ONNX weights, running through Transformers.js and ONNX Runtime Web on CPU/WASM. The smaller model and adaptive CPU runtime are chosen to reduce memory pressure on 8 GB computers. Tiny is faster and lighter than Base/Small, but can be less accurate, especially with noisy recordings, accents or less-resourced languages.

Voca limits one recording to 20 minutes and 150 MB to avoid large decoded-audio allocations. The audio conversion path downmixes and resamples in one pass instead of creating several full-length intermediate buffers. Actual performance still depends on the device, WebView/browser codecs and available memory.

Whisper provides segment or word-level timestamps. When the model does not return valid time boundaries, Voca marks the affected timing as estimated. Word-level timestamps create more transcript rows and may take longer to process.

## Model attribution

The bundled model is onnx-community/whisper-tiny, an ONNX conversion of OpenAI Whisper Tiny. The model and runtime keep their upstream licences and notices.

- https://huggingface.co/onnx-community/whisper-tiny
- https://huggingface.co/docs/transformers.js/v3.8.1/api/pipelines

## Privacy

Voca does not upload audio or transcripts. Audio is processed locally. Session history stores transcript text and metadata in the device's IndexedDB; original audio is not copied into that history. The Android package requests microphone permission for live transcription and recording.
