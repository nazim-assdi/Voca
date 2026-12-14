import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const manifestPath = path.join(
  process.cwd(),
  "android",
  "app",
  "src",
  "main",
  "AndroidManifest.xml"
);

let manifest = await readFile(manifestPath, "utf8");
const permissions = [
  "android.permission.RECORD_AUDIO",
  "android.permission.MODIFY_AUDIO_SETTINGS",
  "android.permission.INTERNET"
];

for (const permission of permissions) {
  if (!manifest.includes('android:name="' + permission + '"')) {
    manifest = manifest.replace(
      /<manifest\b[^>]*>/,
      (opening) => opening + "\n    <uses-permission android:name=\"" + permission + "\" />"
    );
  }
}

if (!manifest.includes('android:name="android.hardware.microphone"')) {
  manifest = manifest.replace(
    /<manifest\b[^>]*>/,
    (opening) => opening + '\n    <uses-feature android:name="android.hardware.microphone" android:required="false" />'
  );
}

if (/android:allowBackup="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:allowBackup="[^"]*"/, 'android:allowBackup="false"');
} else {
  manifest = manifest.replace(/<application\b/, '<application android:allowBackup="false"');
}

if (/android:usesCleartextTraffic="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:usesCleartextTraffic="[^"]*"/, 'android:usesCleartextTraffic="false"');
} else {
  manifest = manifest.replace(/<application\b/, '<application android:usesCleartextTraffic="false"');
}

await writeFile(manifestPath, manifest, "utf8");
console.log("Android microphone permissions and offline network policy configured.");
