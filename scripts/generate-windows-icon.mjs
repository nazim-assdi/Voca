import { mkdir, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

const repositoryRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const outputDirectory = path.join(repositoryRoot, 'build');
const outputPath = path.join(outputDirectory, 'icon.ico');
const size = 256;
const samplesPerAxis = 4;

const bars = [
  { x: 48, y: 128, width: 35, height: 84 },
  { x: 88, y: 128, width: 35, height: 156 },
  { x: 128, y: 128, width: 35, height: 220 },
  { x: 168, y: 128, width: 35, height: 156 },
  { x: 208, y: 128, width: 35, height: 84 }
];

function clamp(value, minimum = 0, maximum = 1) {
  return Math.max(minimum, Math.min(maximum, value));
}

function roundedRectangleDistance(px, py, bar) {
  const radius = bar.width / 2;
  const qx = Math.abs(px - bar.x) - (bar.width / 2 - radius);
  const qy = Math.abs(py - bar.y) - (bar.height / 2 - radius);
  return Math.hypot(Math.max(qx, 0), Math.max(qy, 0)) + Math.min(Math.max(qx, qy), 0) - radius;
}

function sampleColor(px, py) {
  let result = [0, 0, 0, 0];
  let nearestGlow = 0;
  for (const bar of bars) {
    const distance = roundedRectangleDistance(px, py, bar);
    const glow = 0.12 * Math.exp(-Math.max(0, distance) / 7);
    if (glow > nearestGlow) nearestGlow = glow;
  }
  if (nearestGlow > 0.002) result = [12, 194, 226, nearestGlow];

  for (const bar of bars) {
    const distance = roundedRectangleDistance(px, py, bar);
    if (distance > 0) continue;

    const vertical = clamp((py - (bar.y - bar.height / 2)) / bar.height);
    const horizontal = clamp((px - (bar.x - bar.width / 2)) / bar.width);
    const stops = [
      [0.0, [196, 255, 246]],
      [0.2, [55, 239, 213]],
      [0.68, [9, 173, 216]],
      [1.0, [25, 69, 198]]
    ];
    let lower = stops[0];
    let upper = stops[stops.length - 1];
    for (let i = 0; i < stops.length - 1; i += 1) {
      if (vertical >= stops[i][0] && vertical <= stops[i + 1][0]) {
        lower = stops[i];
        upper = stops[i + 1];
        break;
      }
    }
    const fraction = clamp((vertical - lower[0]) / (upper[0] - lower[0]));
    const base = [0, 1, 2].map((channel) =>
      lower[1][channel] * (1 - fraction) + upper[1][channel] * fraction
    );
    const shine = Math.exp(-Math.pow((horizontal - 0.25) / 0.18, 2)) * 0.46;
    const edge = clamp((horizontal - 0.78) / 0.22) * 0.18;
    const rim = distance > -2.5 ? clamp((distance + 2.5) / 2.5) * 0.35 : 0;
    const color = base.map((channel, index) => {
      const highlighted = channel * (1 - shine) + 245 * shine;
      const shaded = highlighted * (1 - edge);
      return Math.round(shaded * (1 - rim) + 235 * rim);
    });
    return [color[0], color[1], color[2], 1];
  }
  return result;
}

const rgba = Buffer.alloc(size * size * 4);
for (let y = 0; y < size; y += 1) {
  for (let x = 0; x < size; x += 1) {
    const total = [0, 0, 0, 0];
    for (let sy = 0; sy < samplesPerAxis; sy += 1) {
      for (let sx = 0; sx < samplesPerAxis; sx += 1) {
        const color = sampleColor(x + (sx + 0.5) / samplesPerAxis, y + (sy + 0.5) / samplesPerAxis);
        total[0] += color[0] * color[3];
        total[1] += color[1] * color[3];
        total[2] += color[2] * color[3];
        total[3] += color[3];
      }
    }
    const index = (y * size + x) * 4;
    const count = samplesPerAxis * samplesPerAxis;
    const alpha = total[3] / count;
    if (alpha > 0) {
      rgba[index] = Math.round(total[0] / total[3]);
      rgba[index + 1] = Math.round(total[1] / total[3]);
      rgba[index + 2] = Math.round(total[2] / total[3]);
      rgba[index + 3] = Math.round(clamp(alpha) * 255);
    }
  }
}

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let bit = 0; bit < 8; bit += 1) {
      crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
    }
  }
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data = Buffer.alloc(0)) {
  const name = Buffer.from(type, 'ascii');
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const checksum = Buffer.alloc(4);
  checksum.writeUInt32BE(crc32(Buffer.concat([name, data])), 0);
  return Buffer.concat([length, name, data, checksum]);
}

const scanlines = Buffer.alloc((size * 4 + 1) * size);
for (let y = 0; y < size; y += 1) {
  const offset = y * (size * 4 + 1);
  scanlines[offset] = 0;
  rgba.copy(scanlines, offset + 1, y * size * 4, (y + 1) * size * 4);
}

const header = Buffer.alloc(13);
header.writeUInt32BE(size, 0);
header.writeUInt32BE(size, 4);
header[8] = 8;
header[9] = 6;
const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  chunk('IHDR', header),
  chunk('IDAT', deflateSync(scanlines, { level: 9 })),
  chunk('IEND')
]);

const iconHeader = Buffer.alloc(6);
iconHeader.writeUInt16LE(0, 0);
iconHeader.writeUInt16LE(1, 2);
iconHeader.writeUInt16LE(1, 4);
const iconEntry = Buffer.alloc(16);
iconEntry[0] = 0;
iconEntry[1] = 0;
iconEntry.writeUInt16LE(1, 4);
iconEntry.writeUInt16LE(32, 6);
iconEntry.writeUInt32LE(png.length, 8);
iconEntry.writeUInt32LE(22, 12);

await mkdir(outputDirectory, { recursive: true });
await writeFile(outputPath, Buffer.concat([iconHeader, iconEntry, png]));
console.log('Generated transparent 256x256 Windows icon at ' + outputPath);
