# Voca — Gemini Live Speech to Text

Voca is a lightweight live-dictation app for Android and Windows. It includes Gemini Live transcription and a free device-speech fallback.

## Set up Gemini API Key

1. Open [Google AI Studio — Get API Key](https://aistudio.google.com/apikey).
2. Sign in to your Google account and create/copy a Gemini API key.
3. In Voca, select **Gemini Live**, paste the key and tap **Save Key**.
4. Choose Bengali, English, Arabic or Hindi, then tap **কথা বলা শুরু করুন**.

Voca uses Google's dedicated `gemini-transcribe-live-1` streaming transcription model. It sends 16 kHz mono PCM audio over a secure WebSocket and displays interim and finalized transcripts. Gemini Live transcription sessions are limited to 10 minutes; start a new session after that.

## API key and security

The API key is stored in this app's local storage on the current device and is not embedded in the GitHub source. Voca uses it to request a one-use, short-lived Gemini Live token; the token, not the long-lived API key, is used for the WebSocket connection.

A client-side key is still accessible to someone with control of the device/app profile. Do not share an installer with your own API key stored in it. Each user should enter their own key. For a public multi-user service, use an authenticated backend to provision short-lived tokens rather than collecting or shipping one shared key.

Gemini usage follows your Google AI Studio project quota and billing tier. Free tier availability is subject to Google's current rate limits and policies. Check the AI Studio Usage page before extended use.

## Free device mode

Select **Free Device Speech** to use the phone's Android SpeechRecognizer or a supported browser's Web Speech Recognition without a Gemini key. The device/browser provider may require Internet and may not provide interim results on every device.

## Languages

- Bengali (`bn-BD`) — supported by Gemini Live Transcribe.
- English (`en-US`), Arabic (automatic language detection), Hindi (`hi-IN`).
- Urdu (`ur-PK`) remains available in Free Device Speech; it is not in the current Gemini Live Transcribe supported-language list.

## Build

```sh
npm install
npm run build
```

## Native Windows app (no Electron)

The Windows desktop build uses **Tauri + Rust + the Windows WebView2 runtime**. It does not bundle Electron, Chromium, or a separate Node.js runtime. On supported Windows 10/11 systems WebView2 is normally already available; the small NSIS installer uses Microsoft's online bootstrapper only when the runtime is missing.

Windows development requires the Rust stable toolchain and the Visual Studio C++ Build Tools. Then run:

```sh
npm install
npm run tauri:dev
npm run build:windows
```

The Windows setup executable is created under `src-tauri/target/release/bundle/nsis/`.

Android:

```sh
npm run build
npx cap add android
npm run patch:speech
node scripts/prepare-android.mjs
npx cap sync android
cd android
./gradlew assembleDebug
```

Android requires microphone and internet permissions. Transcripts are stored locally in IndexedDB; Voca does not save microphone audio.
