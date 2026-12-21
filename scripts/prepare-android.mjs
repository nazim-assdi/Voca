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
gradle = gradle.replace(/versionCode\s+\d+/, "versionCode 13");
gradle = gradle.replace(/versionName\s+["'][^"']+["']/, 'versionName "1.10.1"');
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
  '    <path android:fillColor="#00000000" android:strokeColor="#18D9D2" android:strokeAlpha="0.5" android:strokeWidth="40" android:strokeLineCap="round" android:pathData="M94,214v84 M175,158v196 M256,108v296 M337,158v196 M418,214v84" />\n' +
  '    <path android:fillColor="#00000000" android:strokeColor="#25F3DC" android:strokeWidth="27" android:strokeLineCap="round" android:pathData="M94,214v84 M175,158v196 M256,108v296" />\n' +
  '    <path android:fillColor="#00000000" android:strokeColor="#238CEB" android:strokeWidth="27" android:strokeLineCap="round" android:pathData="M337,158v196 M418,214v84" />\n' +
  '    <path android:fillColor="#00000000" android:strokeColor="#D7FFFC" android:strokeAlpha="0.9" android:strokeWidth="6" android:strokeLineCap="round" android:pathData="M85,224v56 M166,169v172 M247,119v273 M328,169v172 M409,224v56" />\n' +
  '    <path android:fillColor="#00000000" android:strokeColor="#FFFFFF" android:strokeAlpha="0.45" android:strokeWidth="3" android:strokeLineCap="round" android:pathData="M104,222v68 M185,166v180 M266,115v280 M347,166v180 M428,222v68" />\n' +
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
