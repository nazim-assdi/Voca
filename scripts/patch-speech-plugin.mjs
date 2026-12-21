import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const file = path.join(
  process.cwd(),
  "node_modules",
  "@capacitor-community",
  "speech-recognition",
  "android",
  "src",
  "main",
  "java",
  "com",
  "getcapacitor",
  "community",
  "speechrecognition",
  "SpeechRecognition.java"
);

let source = await readFile(file, "utf8");

function replaceExactlyOnce(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) {
    throw new Error("Free speech patch failed at " + label + ": expected 1 match, found " + count);
  }
  source = source.replace(before, after);
}

replaceExactlyOnce(
  '        Logger.info(getLogTag(), "Beginning to listen for audible speech");',
  '        Logger.info(getLogTag(), "Beginning to listen for audible speech");\n        previousPartialResults = new JSONArray();',
  "reset partial results for each phrase"
);

const stopBefore = [
  "    @PluginMethod",
  "    public void stop(final PluginCall call) {",
  "        try {",
  "            stopListening();",
  "        } catch (Exception ex) {",
  "            call.reject(ex.getLocalizedMessage());",
  "        }",
  "    }"
].join("\n");

const stopAfter = [
  "    @PluginMethod",
  "    public void stop(final PluginCall call) {",
  "        bridge.getWebView().post(() -> {",
  "            try {",
  "                SpeechRecognition.this.lock.lock();",
  "                if (SpeechRecognition.this.listening && speechRecognizer != null) {",
  "                    speechRecognizer.stopListening();",
  "                }",
  "                SpeechRecognition.this.listening(false);",
  "                call.resolve();",
  "            } catch (Exception ex) {",
  "                call.reject(ex.getLocalizedMessage());",
  "            } finally {",
  "                SpeechRecognition.this.lock.unlock();",
  "            }",
  "        });",
  "    }"
].join("\n");
replaceExactlyOnce(stopBefore, stopAfter, "resolve stop after native stop request");

const errorBefore = [
  "        @Override",
  "        public void onError(int error) {",
  "            SpeechRecognition.this.stopListening();",
  "            String errorMssg = getErrorText(error);",
  "",
  "            if (this.call != null) {",
  "                call.reject(errorMssg);",
  "            }",
  "        }"
].join("\n");

const errorAfter = [
  "        @Override",
  "        public void onError(int error) {",
  "            String errorMssg = getErrorText(error);",
  "            try {",
  "                SpeechRecognition.this.lock.lock();",
  "                SpeechRecognition.this.listening(false);",
  "",
  "                JSObject errorResult = new JSObject();",
  "                errorResult.put(\"code\", error);",
  "                errorResult.put(\"message\", errorMssg);",
  "                notifyListeners(\"speechError\", errorResult);",
  "",
  "                JSObject state = new JSObject();",
  "                state.put(\"status\", \"stopped\");",
  "                notifyListeners(LISTENING_EVENT, state);",
  "",
  "                if (this.call != null && !this.partialResults) {",
  "                    this.call.reject(errorMssg);",
  "                }",
  "            } finally {",
  "                SpeechRecognition.this.lock.unlock();",
  "            }",
  "        }"
].join("\n");
replaceExactlyOnce(errorBefore, errorAfter, "emit speech errors for free live mode");

const finalBefore = [
  "                    } else {",
  "                        JSObject ret = new JSObject();",
  "                        ret.put(\"matches\", jsArray);",
  "                        notifyListeners(\"partialResults\", ret);",
  "                    }"
].join("\n");
const finalAfter = [
  "                    } else {",
  "                        JSObject ret = new JSObject();",
  "                        ret.put(\"matches\", jsArray);",
  "                        notifyListeners(\"finalResults\", ret);",
  "                    }"
].join("\n");
replaceExactlyOnce(finalBefore, finalAfter, "separate final phrase results from interim results");

await writeFile(file, source, "utf8");
console.log("Applied Voca free Android speech-recognition reliability patch.");
