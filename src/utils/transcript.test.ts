import test from "node:test";
import assert from "node:assert/strict";
import { formatClock, resampleTo16k, resampleTo16kAsync } from "./audio";
import { formatJson, formatSrt, formatTxt, formatVtt } from "./exports";
import type { TranscriptSegment } from "../types";
import { getLiveWindowSettings, mapLiveWindowSegments, removeLiveTextOverlap, shouldWaitForLiveWindow, takeLiveWindow } from "./live";

const sample: TranscriptSegment[] = [
  { id: 1, startSec: 0, endSec: 2.4, text: "Hello world." },
  { id: 2, startSec: 2.4, endSec: 5.1, text: "স্বাগতম Voca." }
];

test("clock formatting supports long recordings", () => {
  assert.equal(formatClock(0), "00:00");
  assert.equal(formatClock(65), "01:05");
  assert.equal(formatClock(3661), "01:01:01");
});

test("TXT export keeps timestamp and native-script text", () => {
  const text = formatTxt(sample);
  assert.match(text, /\[00:00\] Hello world\./);
  assert.match(text, /স্বাগতম Voca\./);
});

test("SRT export produces valid numbered cues and milliseconds", () => {
  const srt = formatSrt(sample);
  assert.match(srt, /1\n00:00:00,000 --> 00:00:02,400\nHello world\./);
  assert.match(srt, /2\n00:00:02,400 --> 00:00:05,100\nস্বাগতম Voca\./);
});

test("VTT export starts with WEBVTT and uses period milliseconds", () => {
  const vtt = formatVtt(sample);
  assert.match(vtt, /^WEBVTT\n\n1\n00:00:00\.000 --> 00:00:02\.400/);
});

test("JSON export includes metadata and segments", () => {
  const json = JSON.parse(formatJson(sample, { title: "Interview", language: "bengali" }));
  assert.equal(json.title, "Interview");
  assert.equal(json.language, "bengali");
  assert.equal(json.segments.length, 2);
});

test("empty segments are omitted from text and subtitle exports", () => {
  const empty = [{ id: 1, startSec: 0, endSec: 1, text: "  " }];
  assert.equal(formatTxt(empty), "\n");
  assert.equal(formatSrt(empty), "\n");
  assert.equal(formatVtt(empty), "WEBVTT\n\n");
});

test("invalid and negative timestamps do not produce negative clock labels", () => {
  assert.equal(formatClock(-12), "00:00");
  assert.equal(formatClock(Number.NaN), "00:00");
});


test("resampler downmixes stereo and converts 48 kHz to mono 16 kHz", () => {
  const left = new Float32Array(4800).fill(0.2);
  const right = new Float32Array(4800).fill(0.2);
  const fakeBuffer = {
    length: 4800,
    sampleRate: 48000,
    numberOfChannels: 2,
    getChannelData: (channel: number) => channel === 0 ? left : right
  } as unknown as AudioBuffer;
  const output = resampleTo16k(fakeBuffer);
  assert.equal(output.length, 1600);
  assert.ok(output.every(Number.isFinite));
  assert.ok(output[output.length - 1] > 0.19);
});

test("normalization lifts quiet audio safely without exceeding full scale", () => {
  const mono = new Float32Array(4800).fill(0.1);
  const fakeBuffer = {
    length: 4800,
    sampleRate: 48000,
    numberOfChannels: 1,
    getChannelData: () => mono
  } as unknown as AudioBuffer;
  const output = resampleTo16k(fakeBuffer, { normalize: true });
  const peak = Math.max(...output);
  assert.ok(peak > 0.39 && peak <= 0.4);
});


test("async resampler yields progress and preserves the same output as sync conversion", async () => {
  const mono = new Float32Array(192000).fill(0.25);
  const fakeBuffer = {
    length: mono.length,
    sampleRate: 48000,
    numberOfChannels: 1,
    getChannelData: () => mono
  } as unknown as AudioBuffer;

  const progress: number[] = [];
  const output = await resampleTo16kAsync(fakeBuffer, {}, (value) => progress.push(value));
  const expected = resampleTo16k(fakeBuffer);

  assert.equal(output.length, expected.length);
  assert.ok(Math.abs(output[output.length - 1] - expected[expected.length - 1]) < 0.00001);
  assert.equal(progress.at(-1), 100);
  assert.ok(progress.length >= 3);
});


test("live window copies only the inference window and preserves overlap without copying the backlog", () => {
  const chunks = [
    Float32Array.from([0, 1, 2]),
    Float32Array.from([3, 4, 5, 6]),
    Float32Array.from([7, 8, 9])
  ];
  const window = takeLiveWindow(chunks, 10, 1, 5, 1, false);
  assert.ok(window);
  assert.deepEqual(Array.from(window.audio), [0, 1, 2, 3, 4]);
  assert.equal(window.consumedFrames, 4);
  assert.equal(window.overlapFrames, 1);
  assert.equal(window.remainingFrames, 6);
  assert.deepEqual(Array.from(window.remainingChunks[0]), [4, 5, 6]);
  assert.deepEqual(Array.from(window.remainingChunks[1]), [7, 8, 9]);
});

test("live final window flushes all remaining audio without retaining overlap", () => {
  const window = takeLiveWindow([Float32Array.from([1, 2, 3])], 3, 1, 5, 1, true);
  assert.ok(window);
  assert.deepEqual(Array.from(window.audio), [1, 2, 3]);
  assert.equal(window.consumedFrames, 3);
  assert.equal(window.overlapFrames, 0);
  assert.equal(window.remainingFrames, 0);
  assert.equal(window.remainingChunks.length, 0);
});

test("live overlap mapping drops repeated-only segments but keeps boundary-crossing speech", () => {
  const segments: TranscriptSegment[] = [
    { id: 1, startSec: 0.1, endSec: 0.8, text: "Repeated words" },
    { id: 2, startSec: 0.8, endSec: 1.7, text: "A sentence crossing the boundary" },
    { id: 3, startSec: 1.7, endSec: 2.4, text: "New words" }
  ];
  const mapped = mapLiveWindowSegments(segments, 6.75, 1.25, 20);
  assert.equal(mapped.length, 2);
  assert.equal(mapped[0].id, 20);
  assert.equal(mapped[0].startSec, 8);
  assert.equal(mapped[0].endSec, 8.45);
  assert.equal(mapped[1].text, "New words");
  assert.equal(mapped[1].startSec, 8.45);
});


test("live rolling transcript removes repeated Bengali boundary words without changing new text", () => {
  const previous: TranscriptSegment[] = [
    { id: 1, startSec: 0, endSec: 5, text: "আমি ভালো আছি" }
  ];
  const incoming: TranscriptSegment[] = [
    { id: 2, startSec: 5, endSec: 8, text: "ভালো আছি, আজ কাজ করব।" }
  ];
  const result = removeLiveTextOverlap(previous, incoming);
  assert.equal(result.length, 1);
  assert.equal(result[0].text, "আজ কাজ করব।");
});

test("live rolling transcript can remove a repeated Arabic phrase at a chunk boundary", () => {
  const previous: TranscriptSegment[] = [
    { id: 1, startSec: 0, endSec: 5, text: "مرحبا بك" }
  ];
  const incoming: TranscriptSegment[] = [
    { id: 2, startSec: 5, endSec: 8, text: "مرحبا بك في فوكــا" }
  ];
  const result = removeLiveTextOverlap(previous, incoming);
  assert.equal(result.length, 1);
  assert.equal(result[0].text, "في فوكــا");
});


test("live overlap trimming does not remove repeated words from later segments in the same window", () => {
  const previous: TranscriptSegment[] = [
    { id: 1, startSec: 0, endSec: 5, text: "আমরা এখন কথা বলছি" }
  ];
  const incoming: TranscriptSegment[] = [
    { id: 2, startSec: 5, endSec: 6, text: "এখন কথা বলছি নতুন বিষয়" },
    { id: 3, startSec: 6, endSec: 8, text: "নতুন বিষয় নতুন বিষয়" }
  ];
  const result = removeLiveTextOverlap(previous, incoming);
  assert.equal(result.length, 2);
  assert.equal(result[0].text, "নতুন বিষয়");
  assert.equal(result[1].text, "নতুন বিষয় নতুন বিষয়");
});


test("live capture waits for a useful window but always flushes a short final phrase", () => {
  assert.equal(shouldWaitForLiveWindow(4000, 16000, false), true);
  assert.equal(shouldWaitForLiveWindow(4000, 16000, true), false);
  assert.equal(shouldWaitForLiveWindow(16000, 16000, false), false);
  assert.equal(shouldWaitForLiveWindow(0, 16000, true), false);
});


test("balanced live mode publishes transcript windows more frequently", () => {
  assert.deepEqual(getLiveWindowSettings("balanced"), {
    targetSeconds: 3,
    overlapSeconds: 0.6
  });
  assert.deepEqual(getLiveWindowSettings("accurate"), {
    targetSeconds: 6,
    overlapSeconds: 1
  });
});

test("balanced live window is emitted after three seconds and advances with overlap", () => {
  const sampleRate = 16000;
  const chunks = [new Float32Array(sampleRate * 3)];
  const waiting = takeLiveWindow(chunks, sampleRate * 2.9, sampleRate, 3, 0.6, false);
  assert.equal(waiting, null);

  const window = takeLiveWindow(chunks, sampleRate * 3, sampleRate, 3, 0.6, false);
  assert.ok(window);
  assert.equal(window.audio.length, sampleRate * 3);
  assert.equal(window.overlapFrames, Math.floor(sampleRate * 0.6));
  assert.equal(window.consumedFrames, sampleRate * 2.4);
  assert.equal(window.remainingFrames, sampleRate * 0.6);
});
