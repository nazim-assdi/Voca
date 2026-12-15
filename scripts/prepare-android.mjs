import { mkdir, readFile, writeFile } from "node:fs/promises";
import path from "node:path";

const androidRoot = path.join(process.cwd(), "android");
const manifestPath = path.join(androidRoot, "app", "src", "main", "AndroidManifest.xml");
const gradlePath = path.join(androidRoot, "app", "build.gradle");
const resources = path.join(androidRoot, "app", "src", "main", "res");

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

if (/android:icon="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:icon="[^"]*"/, 'android:icon="@mipmap/ic_launcher"');
} else {
  manifest = manifest.replace(/<application\b/, '<application android:icon="@mipmap/ic_launcher"');
}
if (/android:roundIcon="[^"]*"/.test(manifest)) {
  manifest = manifest.replace(/android:roundIcon="[^"]*"/, 'android:roundIcon="@mipmap/ic_launcher_round"');
} else {
  manifest = manifest.replace(/<application\b/, '<application android:roundIcon="@mipmap/ic_launcher_round"');
}
await writeFile(manifestPath, manifest, "utf8");

let gradle = await readFile(gradlePath, "utf8");
if (!/versionCode\s+\d+/.test(gradle) || !/versionName\s+["'][^"']+["']/.test(gradle)) {
  throw new Error("Could not locate Android versionCode/versionName in app/build.gradle.");
}
gradle = gradle.replace(/versionCode\s+\d+/, "versionCode 7");
gradle = gradle.replace(/versionName\s+["'][^"']+["']/, 'versionName "1.7.0"');
await writeFile(gradlePath, gradle, "utf8");

await mkdir(path.join(resources, "mipmap-anydpi-v26"), { recursive: true });
await mkdir(path.join(resources, "drawable"), { recursive: true });
await mkdir(path.join(resources, "values"), { recursive: true });

await writeFile(
  path.join(resources, "values", "voca_colors.xml"),
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<resources>\n    <color name="voca_launcher_background">#0B1422</color>\n</resources>\n',
  "utf8"
);

await writeFile(
  path.join(resources, "drawable", "voca_launcher_foreground.xml"),
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<vector xmlns:android="http://schemas.android.com/apk/res/android"\n' +
  '    android:width="108dp"\n    android:height="108dp"\n' +
  '    android:viewportWidth="512"\n    android:viewportHeight="512">\n' +
  '    <path android:fillColor="#0B1422" android:pathData="M0,0h512v512h-512z" />\n' +
  '    <path android:fillColor="#00000000" android:strokeColor="#42E4DB"\n' +
  '        android:strokeWidth="28" android:strokeLineCap="round"\n' +
  '        android:pathData="M126,214v84 M178,158v196 M230,116v280 M282,174v164 M334,138v236 M386,210v92" />\n' +
  '</vector>\n',
  "utf8"
);

const adaptiveIcon =
  '<?xml version="1.0" encoding="utf-8"?>\n' +
  '<adaptive-icon xmlns:android="http://schemas.android.com/apk/res/android">\n' +
  '    <background android:drawable="@color/voca_launcher_background" />\n' +
  '    <foreground android:drawable="@drawable/voca_launcher_foreground" />\n' +
  '</adaptive-icon>\n';
await writeFile(path.join(resources, "mipmap-anydpi-v26", "ic_launcher.xml"), adaptiveIcon, "utf8");
await writeFile(path.join(resources, "mipmap-anydpi-v26", "ic_launcher_round.xml"), adaptiveIcon, "utf8");

console.log("Android microphone permission, release version and Voca launcher icon configured.");
