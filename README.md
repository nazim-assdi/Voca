# Voca — Live Speech to Text

Voca is a lightweight live dictation app. Tap Start, speak, and watch words appear as the phone's speech-recognition service returns partial results.

## Simple workflow

- Choose Bengali, English, Arabic, Hindi or Urdu.
- Tap **কথা বলা শুরু করুন**.
- Speak normally. Partial speech results appear while you are talking.
- Tap **End**, then copy the text or save a TXT file.
- Recent transcripts are saved locally on the device.

## Speech recognition

Android uses the system SpeechRecognizer through `@capacitor-community/speech-recognition` with partial results enabled and the system popup disabled. Voca waits for Android's final recognition result before restarting after a pause, and surfaces native speech-service errors instead of leaving a silent listening state. The app does not bundle Whisper, ONNX Runtime, WASM models, or an audio-transcription backend.

Recognition is provided by the speech service installed on the device (commonly Google speech services). Internet may be required, and supported languages, partial-result timing, quality and availability depend on the provider and device settings. Voca does not provide its own recognition server or API key.

Browser builds use the browser's Web Speech Recognition implementation when available. This may not be supported in every browser or desktop shell.

## Build

```sh
npm install
npm run dev
npm run build
```

Android:

```sh
npm run build
npx cap add android
node scripts/prepare-android.mjs
npm run patch:speech
npx cap sync android
cd android
./gradlew assembleDebug
```

The Android app needs microphone permission and internet access when the device speech provider requires an online service.

## Privacy

Audio recognition is handled by the operating system's configured speech provider, not by a Voca-operated server. The speech provider may process audio according to its own privacy terms. Transcript history is stored locally in the app's IndexedDB.
