import test from "node:test";
import assert from "node:assert/strict";
import { formatClock, resampleTo16k, resampleTo16kAsync } from "./audio";
import { formatJson, formatSrt, formatTxt, formatVtt } from "./exports";
import type { TranscriptSegment } from "../types";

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
  assert.ok(peak > 0.85 && peak <= 0.951);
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
