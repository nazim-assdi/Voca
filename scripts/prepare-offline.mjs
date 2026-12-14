import { mkdir, readdir, copyFile, writeFile, stat } from "node:fs/promises";
import path from "node:path";
import { existsSync } from "node:fs";

const root = process.cwd();
const modelDir = path.join(root, "public", "models", "whisper-tiny");
const onnxDir = path.join(modelDir, "onnx");
const wasmDir = path.join(root, "public", "wasm");
const base = "https://huggingface.co/onnx-community/whisper-tiny/resolve/main/";

const modelFiles = [
  "config.json",
  "generation_config.json",
  "preprocessor_config.json",
  "tokenizer.json",
  "tokenizer_config.json",
  "special_tokens_map.json",
  "added_tokens.json",
  "normalizer.json",
  "vocab.json",
  "merges.txt",
  "onnx/encoder_model_quantized.onnx",
  "onnx/decoder_model_merged_quantized.onnx"
];

async function downloadFile(relativePath) {
  const destination = path.join(modelDir, relativePath);
  await mkdir(path.dirname(destination), { recursive: true });
  if (existsSync(destination) && (await stat(destination)).size > 0) {
    console.log("  already present: " + relativePath);
    return;
  }
  console.log("  downloading: " + relativePath);
  const response = await fetch(base + relativePath + "?download=true");
  if (!response.ok) {
    throw new Error("Could not download " + relativePath + " (" + response.status + ")");
  }
  const bytes = Buffer.from(await response.arrayBuffer());
  if (bytes.length < 16) throw new Error("Downloaded file is unexpectedly small: " + relativePath);
  await writeFile(destination, bytes);
}

async function copyRuntimeFiles(directory, destination) {
  if (!existsSync(directory)) return 0;
  let copied = 0;
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const source = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      copied += await copyRuntimeFiles(source, destination);
    } else if (/^ort-wasm.*\.(wasm|mjs|js)$/i.test(entry.name)) {
      await copyFile(source, path.join(destination, entry.name));
      copied++;
    }
  }
  return copied;
}

console.log("\nVoca offline engine setup");
console.log("Model: Whisper Tiny multilingual · ONNX INT8 · local CPU\n");
await mkdir(onnxDir, { recursive: true });
for (const file of modelFiles) await downloadFile(file);

await mkdir(wasmDir, { recursive: true });
const runtimePath = path.join(root, "node_modules", "onnxruntime-web", "dist");
const copied = await copyRuntimeFiles(runtimePath, wasmDir);
if (!copied) {
  throw new Error("ONNX Runtime WebAssembly files were not found. Reinstall dependencies and retry.");
}

await writeFile(
  path.join(modelDir, "voca-model.json"),
  JSON.stringify({
    name: "Whisper Tiny multilingual",
    source: "onnx-community/whisper-tiny",
    runtime: "Transformers.js 3.8.1 / ONNX Runtime Web",
    quantization: "q8",
    offline: true
  }, null, 2)
);
console.log("\nOffline engine ready. Copied " + copied + " ONNX runtime assets.");
