# Voca — Private Offline Transcriber

Voca is a local-first speech transcription workspace. Audio is decoded and transcribed on the device with a bundled, quantized multilingual Whisper Tiny model. It has no Gemini calls, API keys, cloud uploads, analytics, remote fonts or runtime model downloads.

## Desktop and mobile builds

GitHub Actions builds:
- Windows x64 NSIS installer (Voca Setup 1.1.0.exe).
- Android debug APK (app-debug.apk) for sideloading.

Open the repository's Actions tab and download the Voca-Windows-x64-Installer or Voca-Android-APK artifact. The Android APK is debug-signed for direct testing/sideloading; Play Store publishing requires a separately managed release signing key.

## First-time preparation

The build pipeline needs internet to install dependencies and download the Whisper model/runtime assets. Those model and runtime files are bundled into the Windows installer and Android APK. Once installed, transcription runs without internet.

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

Default engine: onnx-community/whisper-tiny, multilingual, Q8/INT8 ONNX weights, running through Transformers.js and ONNX Runtime Web on CPU/WASM. This intentionally favours a smaller memory footprint. Tiny models are faster and smaller, but can be less accurate than Whisper Base or Small, especially with noisy audio, accents, or less-resourced languages.

Audio is limited to 150 MB and 60 minutes per file to reduce memory pressure. Actual limits depend on the device, browser codec support and available RAM.

Whisper returns timestamped chunks, not guaranteed studio-grade word alignment. If chunk timing is missing, Voca marks fallback timing as estimated.

## Model attribution

The bundled model is onnx-community/whisper-tiny, an ONNX conversion of OpenAI Whisper Tiny. The model and runtime keep their upstream licences and notices.

- https://huggingface.co/onnx-community/whisper-tiny
- https://huggingface.co/docs/transformers.js

## Privacy

Voca does not upload audio or transcripts. It processes local files and microphone recordings on the device. The Android package requests microphone permission for recording; network access is not needed for transcription after install.
