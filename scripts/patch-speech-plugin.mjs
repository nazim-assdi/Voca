import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const file = path.join(process.cwd(), "node_modules", "@capacitor-community", "speech-recognition", "android", "src", "main", "java", "com", "getcapacitor", "community", "speechrecognition", "SpeechRecognition.java");
let source = await readFile(file, "utf8");

function replaceExactlyOnce(before, after, label) {
  const count = source.split(before).length - 1;
  if (count !== 1) throw new Error("Speech plugin patch failed at " + label + ": expected 1 match, found " + count);
  source = source.replace(before, after);
}

replaceExactlyOnce(
  '        Logger.info(getLogTag(), "Beginning to listen for audible speech");',
  '        Logger.info(getLogTag(), "Beginning to listen for audible speech");\n        previousPartialResults = new JSONArray();',
  "reset previous partial results"
);

const stopBefore = [
"    public void stop(final PluginCall call) {",
"        try {",
"            stopListening();",
"        } catch (Exception ex) {",
"            call.reject(ex.getLocalizedMessage());",
"        }",
"    }"
].join("\n");
const stopAfter = [
"    public void stop(final PluginCall call) {",
"        try {",
"            stopListening();",
"            call.resolve();",
"        } catch (Exception ex) {",
"            call.reject(ex.getLocalizedMessage());",
"        }",
"    }"
].join("\n");
replaceExactlyOnce(stopBefore, stopAfter, "resolve stop promise");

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
"            try {",
"                SpeechRecognition.this.lock.lock();",
"                SpeechRecognition.this.listening(false);",
"",
"                String errorMssg = getErrorText(error);",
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
"",
"                if (error == SpeechRecognizer.ERROR_SERVER_DISCONNECTED && speechRecognizer != null) {",
"                    speechRecognizer.destroy();",
"                    speechRecognizer = null;",
"                }",
"            } finally {",
"                SpeechRecognition.this.lock.unlock();",
"            }",
"        }"
].join("\n");
replaceExactlyOnce(errorBefore, errorAfter, "surface native errors");
replaceExactlyOnce(
'            case SpeechRecognizer.ERROR_SERVER:\n                message = "error from server";\n                break;',
'            case SpeechRecognizer.ERROR_SERVER:\n                message = "error from server";\n                break;\n            case SpeechRecognizer.ERROR_SERVER_DISCONNECTED:\n                message = "Speech service disconnected";\n                break;',
"map server disconnected"
);

await writeFile(file, source, "utf8");
console.log("Applied Voca Android speech reliability patch.");
