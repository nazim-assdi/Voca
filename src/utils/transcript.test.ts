import test from "node:test";
import assert from "node:assert/strict";
import { formatClock } from "./audio";
import { formatSrt, formatTxt } from "./exports";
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

test("empty segments are omitted from exports", () => {
  assert.equal(formatTxt([{ id: 1, startSec: 0, endSec: 1, text: "  " }]), "\n");
  assert.equal(formatSrt([{ id: 1, startSec: 0, endSec: 1, text: " " }]), "\n");
});
