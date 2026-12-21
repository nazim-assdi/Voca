# Voca — Free Live Speech to Text

Voca is a lightweight live-dictation app for Android and Windows. It does not require a Voca account, Deepgram key, paid transcription API, subscription, or Voca-operated recognition server.

## How it works

- **Android:** Uses the speech-recognition service already available on the phone through Android SpeechRecognizer. Voca requests partial recognition results and displays them while the service reports them. Final phrase results are committed before the next listening cycle starts.
- **Windows EXE:** Opens the same local Voca screen in the default browser. Use the latest Chrome or Edge for its built-in Web Speech Recognition; keep the small Voca launcher window open while dictating. Web Speech support varies by browser/version.
- **No audio files are stored by Voca.** Transcript history is saved locally in IndexedDB.

## Free does not mean offline

Voca does not charge for transcription and does not need a paid API key. The device/browser speech provider may still send audio to its own online service, and Internet may be required. Language availability, partial-result timing, quality and privacy handling depend on the speech provider and device. Android explicitly allows speech services to ignore partial-result requests in some cases; therefore live partial text is not guaranteed on every phone.

For Android, install/update the phone's speech provider (commonly Google app / Speech Services by Google) and make sure Bengali is available. For Windows, try the latest Chrome or Edge if speech recognition is unavailable in the desktop shell.

## Languages

- Bengali (bn-BD)
- English (en-US)
- Arabic (ar-SA)
- Hindi (hi-IN)
- Urdu (ur-PK)

The selected service must support the chosen locale.

## Build

```sh
npm install
npm run dev
npm run build
```

Android:

```sh
npm install
npm run build
npx cap add android
npm run patch:speech
node scripts/prepare-android.mjs
npx cap sync android
cd android
./gradlew assembleDebug
```

Android requires microphone permission. Voca has no transcription subscription or API key. Review the device speech provider's privacy terms before dictating sensitive information.
