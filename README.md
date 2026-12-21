# Voca — Live Speech to Text

Voca is a lightweight online live-dictation app for Android and Windows. Speak normally and watch provisional words appear while the server is processing the audio; finalized phrases are then committed to the transcript.

## First-time setup

1. Create a Deepgram account at https://console.deepgram.com/.
2. Open **API Keys** and create a key with Speech-to-Text usage permission.
3. Paste the key into Voca and save it. The key is stored only in this device's local app storage and is not included in the source code or GitHub.
4. Choose Bengali, English, Arabic, Hindi or Urdu and tap **কথা বলা শুরু করুন**.

The service currently uses Deepgram Nova-3. Bengali is sent as `bn`, English as `en`, Arabic as `ar`, Hindi as `hi`, and Urdu as `ur`. Those language codes are in the Nova-3 language list.

## Live transcription flow

- Voca asks for microphone permission and captures a single-channel audio stream.
- Audio is converted to 16 kHz, 16-bit PCM and sent continuously over one secure WebSocket connection.
- Deepgram sends interim and final transcript events over the same connection. Voca replaces the interim preview as it changes and appends final phrases to the saved transcript.
- Tapping **End** stops the microphone, sends a stream-close event, receives any final results, then closes the connection.
- History is stored locally in the app's IndexedDB. Audio is not saved by Voca.

This replaces the previous device SpeechRecognizer / browser Web Speech path. There is no repeating start/stop timer around each sentence.

## Account and privacy

Online transcription needs an internet connection and a Deepgram account/API key. Deepgram's current pricing page advertises free starting credit; continued usage is billed according to the provider's current rates. Check the provider dashboard before long sessions.

The API key is stored in the app's local storage on this device. Do not share it, publish it, or paste it into GitHub. Microphone audio is sent directly to Deepgram for recognition; Voca does not operate its own transcription server. Review Deepgram's privacy and data-handling terms before sending sensitive recordings.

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
node scripts/prepare-android.mjs
npx cap sync android
cd android
./gradlew assembleDebug
```

Android requires `RECORD_AUDIO`, `MODIFY_AUDIO_SETTINGS`, and internet permission. The Windows desktop shell also grants microphone access to the local Voca application origin.
