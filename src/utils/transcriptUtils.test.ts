import test from "node:test";
import assert from "node:assert/strict";
import {
  ALL_TRANSLATION_LANGUAGES,
  appendLiveSegment,
  applySegmentTranslations,
  buildSrtSegments,
  countMultilingualWords,
  formatDuration,
  formatSrtFromSegments,
  formatSrtTimestamp,
  formatTimestampedTxtExport,
  mergeLiveTranscript,
  validateAudioFile,
} from "./transcriptUtils";

test("formatDuration formats seconds into MM:SS and HH:MM:SS", () => {
  assert.equal(formatDuration(0), "00:00");
  assert.equal(formatDuration(42), "00:42");
  assert.equal(formatDuration(125), "02:05");
  assert.equal(formatDuration(3665), "01:01:05");
  assert.equal(formatDuration(-5), "00:00");
});

test("formatSrtTimestamp formats seconds and milliseconds accurately", () => {
  assert.equal(formatSrtTimestamp(0), "00:00:00,000");
  assert.equal(formatSrtTimestamp(12.4), "00:00:12,400");
  assert.equal(formatSrtTimestamp(3661.05), "01:01:01,050");
});

test("countMultilingualWords counts English, Spanish, Arabic, Bengali, and Japanese text", () => {
  assert.equal(countMultilingualWords(""), 0);
  assert.equal(countMultilingualWords("Hello world from Voca"), 4);
  assert.equal(countMultilingualWords("こんにちは世界"), 7);
  assert.equal(countMultilingualWords("Hola equipo Tokyo 東京"), 5);
  assert.equal(countMultilingualWords("আমি বাংলায় কথা বলছি"), 4);
});

test("mergeLiveTranscript and appendLiveSegment preserve sequential timestamps", () => {
  assert.equal(mergeLiveTranscript("", "Hello"), "Hello");
  assert.equal(mergeLiveTranscript("Hello", "world"), "Hello world");

  const segs1 = appendLiveSegment([], "First phrase.", 3.2);
  assert.equal(segs1.length, 1);
  assert.equal(segs1[0].startSec, 0);
  assert.equal(segs1[0].endSec, 3.2);

  const segs2 = appendLiveSegment(segs1, "Second phrase.", 7.5);
  assert.equal(segs2.length, 2);
  assert.equal(segs2[1].startSec, 3.2);
  assert.equal(segs2[1].endSec, 7.5);
});

test("applySegmentTranslations aligns translated cues and exports timestamped TXT and SRT", () => {
  const segments = buildSrtSegments("First line. Second line here!", 10);
  const translated = applySegmentTranslations(segments, [
    { index: 1, translatedText: "প্রথম লাইন।" },
    { index: 2, translatedText: "দ্বিতীয় লাইন এখানে!" },
  ]);

  const txtOrig = formatTimestampedTxtExport(translated, false);
  assert.ok(txtOrig.includes("[00:00] First line."));

  const txtTrans = formatTimestampedTxtExport(translated, true);
  assert.ok(txtTrans.includes("[00:00] প্রথম লাইন।"));
  assert.ok(txtTrans.includes("দ্বিতীয় লাইন এখানে!"));

  const srtTrans = formatSrtFromSegments(translated, true);
  assert.ok(srtTrans.includes("1\n00:00:00,000 -->"));
  assert.ok(srtTrans.includes("প্রথম লাইন।"));
  assert.ok(srtTrans.includes("দ্বিতীয় লাইন এখানে!"));
});

test("validateAudioFile accepts valid formats and rejects oversized or invalid files", () => {
  assert.deepEqual(
    validateAudioFile({ name: "meeting.mp3", size: 1024 * 500, type: "audio/mpeg" }),
    { valid: true }
  );
  assert.equal(
    validateAudioFile({ name: "empty.wav", size: 0, type: "audio/wav" }).valid,
    false
  );
  assert.equal(
    validateAudioFile({ name: "notes.pdf", size: 1000, type: "application/pdf" }).valid,
    false
  );
});

test("ALL_TRANSLATION_LANGUAGES covers comprehensive global languages", () => {
  assert.ok(ALL_TRANSLATION_LANGUAGES.length >= 40);
  assert.ok(ALL_TRANSLATION_LANGUAGES.includes("Bengali"));
  assert.ok(ALL_TRANSLATION_LANGUAGES.includes("Arabic"));
  assert.ok(ALL_TRANSLATION_LANGUAGES.includes("Japanese"));
});
