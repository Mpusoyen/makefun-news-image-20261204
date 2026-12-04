// The Friday Ledger — 4 December 2026
// A make.fun news-image entry. Draws the whole image in code with Node 22 stdlib
// only (no network, no assets): a raster canvas, a hand-authored 5x7 bitmap font,
// flat-vector scenes, a dot-matrix world map, and a hand-rolled PNG encoder.
// Deterministic: same bytes on every run.
//
// Identity: "teal ledger" — deep teal masthead band, warm paper body, black ink,
// one red accent. New for this edition (not the cream broadsheet, dark dot-matrix,
// blueprint or wire-dispatch of earlier editions).

import * as fs from "node:fs";
import * as path from "node:path";
import * as zlib from "node:zlib";
import * as crypto from "node:crypto";

// ---------------------------------------------------------------- PNG encoder
const CRC_TABLE: number[] = (() => {
  const t: number[] = [];
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t.push(c >>> 0);
  }
  return t;
})();

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const td = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td), 0);
  return Buffer.concat([len, td, crc]);
}

function encodePNG(w: number, h: number, rgb: Buffer): Buffer {
  // Per-row filter: try Sub (1) and Up (2), keep the one with the smaller
  // sum of absolute signed-byte values. Deterministic.
  const stride = w * 3;
  const rows: Buffer[] = [];
  let prev = Buffer.alloc(stride);
  for (let y = 0; y < h; y++) {
    const row = rgb.subarray(y * stride, (y + 1) * stride);
    const sub = Buffer.alloc(stride);
    const up = Buffer.alloc(stride);
    for (let i = 0; i < stride; i++) {
      const left = i >= 3 ? row[i - 3] : 0;
      sub[i] = (row[i] - left) & 0xff;
      up[i] = (row[i] - prev[i]) & 0xff;
    }
    let sSub = 0, sUp = 0;
    for (let i = 0; i < stride; i++) {
      const a = sub[i] > 127 ? sub[i] - 256 : sub[i];
      const b = up[i] > 127 ? up[i] - 256 : up[i];
      sSub += a < 0 ? -a : a;
      sUp += b < 0 ? -b : b;
    }
    if (sUp <= sSub) rows.push(Buffer.concat([Buffer.from([2]), up]));
    else rows.push(Buffer.concat([Buffer.from([1]), sub]));
    prev = Buffer.from(row);
  }
  const raw = Buffer.concat(rows);
  const comp = zlib.deflateSync(raw, { level: 9 });
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(w, 0);
  ihdr.writeUInt32BE(h, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 2; // colour type RGB
  ihdr[10] = 0; ihdr[11] = 0; ihdr[12] = 0;
  const sig = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  return Buffer.concat([sig, pngChunk("IHDR", ihdr), pngChunk("IDAT", comp), pngChunk("IEND", Buffer.alloc(0))]);
}

// ---------------------------------------------------------------- Canvas
type RGB = [number, number, number];

class Canvas {
  w: number; h: number; buf: Buffer;
  constructor(w: number, h: number, bg: RGB) {
    this.w = w; this.h = h;
    this.buf = Buffer.alloc(w * h * 3);
    this.fillRect(0, 0, w, h, bg);
  }
  set(x: number, y: number, c: RGB): void {
    if (x < 0 || y < 0 || x >= this.w || y >= this.h) return;
    const i = (y * this.w + x) * 3;
    this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
  }
  fillRect(x: number, y: number, w: number, h: number, c: RGB): void {
    const x0 = Math.max(0, Math.floor(x)), y0 = Math.max(0, Math.floor(y));
    const x1 = Math.min(this.w, Math.ceil(x + w)), y1 = Math.min(this.h, Math.ceil(y + h));
    for (let yy = y0; yy < y1; yy++) {
      let i = (yy * this.w + x0) * 3;
      for (let xx = x0; xx < x1; xx++) {
        this.buf[i] = c[0]; this.buf[i + 1] = c[1]; this.buf[i + 2] = c[2];
        i += 3;
      }
    }
  }
  rect(x: number, y: number, w: number, h: number, c: RGB, t = 1): void {
    this.fillRect(x, y, w, t, c);
    this.fillRect(x, y + h - t, w, t, c);
    this.fillRect(x, y, t, h, c);
    this.fillRect(x + w - t, y, t, h, c);
  }
  line(x0: number, y0: number, x1: number, y1: number, c: RGB, t = 1): void {
    const dx = x1 - x0, dy = y1 - y0;
    const steps = Math.max(Math.abs(dx), Math.abs(dy), 1);
    for (let s = 0; s <= steps; s++) {
      const x = Math.round(x0 + (dx * s) / steps);
      const y = Math.round(y0 + (dy * s) / steps);
      this.fillRect(x - Math.floor(t / 2), y - Math.floor(t / 2), t, t, c);
    }
  }
  circle(cx: number, cy: number, r: number, c: RGB): void {
    for (let y = -r; y <= r; y++) {
      const dx = Math.floor(Math.sqrt(r * r - y * y));
      this.fillRect(cx - dx, cy + y, dx * 2 + 1, 1, c);
    }
  }
  ring(cx: number, cy: number, r: number, c: RGB, t = 1): void {
    for (let a = 0; a < 360; a += 2) {
      const rad = (a * Math.PI) / 180;
      for (let d = 0; d < t; d++) {
        this.set(Math.round(cx + (r - d) * Math.cos(rad)), Math.round(cy + (r - d) * Math.sin(rad)), c);
      }
    }
  }
  // Filled polygon (scanline).
  poly(pts: [number, number][], c: RGB): void {
    let minY = Infinity, maxY = -Infinity;
    for (const [, y] of pts) { minY = Math.min(minY, y); maxY = Math.max(maxY, y); }
    for (let y = Math.ceil(minY); y <= Math.floor(maxY); y++) {
      const xs: number[] = [];
      for (let i = 0; i < pts.length; i++) {
        const [x1, y1] = pts[i];
        const [x2, y2] = pts[(i + 1) % pts.length];
        if ((y1 <= y && y2 > y) || (y2 <= y && y1 > y)) {
          xs.push(x1 + ((y - y1) * (x2 - x1)) / (y2 - y1));
        }
      }
      xs.sort((a, b) => a - b);
      for (let k = 0; k + 1 < xs.length; k += 2) {
        this.fillRect(Math.ceil(xs[k]), y, Math.floor(xs[k + 1]) - Math.ceil(xs[k]) + 1, 1, c);
      }
    }
  }
  // Vertical gradient bands (deterministic, cheap).
  vband(x: number, y: number, w: number, h: number, top: RGB, bot: RGB): void {
    for (let yy = 0; yy < h; yy++) {
      const f = h <= 1 ? 0 : yy / (h - 1);
      const c: RGB = [
        Math.round(top[0] + (bot[0] - top[0]) * f),
        Math.round(top[1] + (bot[1] - top[1]) * f),
        Math.round(top[2] + (bot[2] - top[2]) * f),
      ];
      this.fillRect(x, y + yy, w, 1, c);
    }
  }
}

// ---------------------------------------------------------------- 5x7 font
// Hand-authored glyphs: 7 rows, 5 bits each (bit 4 = leftmost column).
// Uppercase only; lowercase maps to uppercase. Newspaper-cap style.
const GLYPHS: Record<string, string[]> = {
  A: ["01110", "10001", "10001", "11111", "10001", "10001", "10001"],
  B: ["11110", "10001", "10001", "11110", "10001", "10001", "11110"],
  C: ["01110", "10001", "10000", "10000", "10000", "10001", "01110"],
  D: ["11110", "10001", "10001", "10001", "10001", "10001", "11110"],
  E: ["11111", "10000", "10000", "11110", "10000", "10000", "11111"],
  F: ["11111", "10000", "10000", "11110", "10000", "10000", "10000"],
  G: ["01110", "10001", "10000", "10111", "10001", "10001", "01111"],
  H: ["10001", "10001", "10001", "11111", "10001", "10001", "10001"],
  I: ["01110", "00100", "00100", "00100", "00100", "00100", "01110"],
  J: ["00111", "00010", "00010", "00010", "00010", "10010", "01100"],
  K: ["10001", "10010", "10100", "11000", "10100", "10010", "10001"],
  L: ["10000", "10000", "10000", "10000", "10000", "10000", "11111"],
  M: ["10001", "11011", "10101", "10101", "10001", "10001", "10001"],
  N: ["10001", "11001", "10101", "10011", "10001", "10001", "10001"],
  O: ["01110", "10001", "10001", "10001", "10001", "10001", "01110"],
  P: ["11110", "10001", "10001", "11110", "10000", "10000", "10000"],
  Q: ["01110", "10001", "10001", "10001", "10101", "10010", "01101"],
  R: ["11110", "10001", "10001", "11110", "10100", "10010", "10001"],
  S: ["01111", "10000", "10000", "01110", "00001", "00001", "11110"],
  T: ["11111", "00100", "00100", "00100", "00100", "00100", "00100"],
  U: ["10001", "10001", "10001", "10001", "10001", "10001", "01110"],
  V: ["10001", "10001", "10001", "10001", "10001", "01010", "00100"],
  W: ["10001", "10001", "10001", "10101", "10101", "10101", "01010"],
  X: ["10001", "10001", "01010", "00100", "01010", "10001", "10001"],
  Y: ["10001", "10001", "01010", "00100", "00100", "00100", "00100"],
  Z: ["11111", "00001", "00010", "00100", "01000", "10000", "11111"],
  "0": ["01110", "10001", "10011", "10101", "11001", "10001", "01110"],
  "1": ["00100", "01100", "00100", "00100", "00100", "00100", "01110"],
  "2": ["01110", "10001", "00001", "00110", "01000", "10000", "11111"],
  "3": ["11111", "00010", "00100", "00010", "00001", "10001", "01110"],
  "4": ["00010", "00110", "01010", "10010", "11111", "00010", "00010"],
  "5": ["11111", "10000", "11110", "00001", "00001", "10001", "01110"],
  "6": ["00110", "01000", "10000", "11110", "10001", "10001", "01110"],
  "7": ["11111", "00001", "00010", "00100", "01000", "01000", "01000"],
  "8": ["01110", "10001", "10001", "01110", "10001", "10001", "01110"],
  "9": ["01110", "10001", "10001", "01111", "00001", "00010", "01100"],
  " ": ["00000", "00000", "00000", "00000", "00000", "00000", "00000"],
  ".": ["00000", "00000", "00000", "00000", "00000", "01100", "01100"],
  ",": ["00000", "00000", "00000", "00000", "01100", "00100", "01000"],
  ":": ["00000", "01100", "01100", "00000", "01100", "01100", "00000"],
  ";": ["00000", "01100", "01100", "00000", "01100", "00100", "01000"],
  "!": ["00100", "00100", "00100", "00100", "00100", "00000", "00100"],
  "?": ["01110", "10001", "00001", "00110", "00100", "00000", "00100"],
  "'": ["00100", "00100", "01000", "00000", "00000", "00000", "00000"],
  '"': ["01010", "01010", "01010", "00000", "00000", "00000", "00000"],
  "-": ["00000", "00000", "00000", "01110", "00000", "00000", "00000"],
  "(": ["00010", "00100", "01000", "01000", "01000", "00100", "00010"],
  ")": ["01000", "00100", "00010", "00010", "00010", "00100", "01000"],
  "/": ["00001", "00010", "00010", "00100", "01000", "01000", "10000"],
  "%": ["11001", "11010", "00010", "00100", "01000", "01011", "10011"],
  $: ["00100", "01111", "10100", "01110", "00101", "11110", "00100"],
  "&": ["01100", "10010", "10100", "01000", "10101", "10010", "01101"],
  "+": ["00000", "00100", "00100", "11111", "00100", "00100", "00000"],
  "=": ["00000", "00000", "11111", "00000", "11111", "00000", "00000"],
  "*": ["00000", "10101", "01110", "11111", "01110", "10101", "00000"],
  "#": ["01010", "01010", "11111", "01010", "11111", "01010", "01010"],
  "·": ["00000", "00000", "00000", "01100", "01100", "00000", "00000"],
};

function glyphFor(ch: string): string[] {
  if (GLYPHS[ch]) return GLYPHS[ch];
  const up = ch.toUpperCase();
  if (GLYPHS[up]) return GLYPHS[up];
  if (ch === "–" || ch === "—") return GLYPHS["-"];
  if (ch === "’" || ch === "‘") return GLYPHS["'"];
  if (ch === "“" || ch === "”") return GLYPHS['"'];
  if (ch === "£") return GLYPHS["L"];
  return GLYPHS["?"];
}

function textWidth(s: string, scale: number): number {
  return s.length * 6 * scale - scale; // 5px glyph + 1px gap, per char
}

function drawText(cv: Canvas, x: number, y: number, s: string, scale: number, c: RGB): number {
  let cx = x;
  for (const ch of s) {
    const g = glyphFor(ch);
    for (let r = 0; r < 7; r++) {
      const row = g[r];
      for (let col = 0; col < 5; col++) {
        if (row[col] === "1") cv.fillRect(cx + col * scale, y + r * scale, scale, scale, c);
      }
    }
    cx += 6 * scale;
  }
  return cx;
}

// Wrap text to lines of at most maxW px at the given scale.
function wrapText(s: string, scale: number, maxW: number): string[] {
  const words = s.split(" ");
  const lines: string[] = [];
  let cur = "";
  for (const w of words) {
    const trial = cur ? cur + " " + w : w;
    if (textWidth(trial, scale) <= maxW || !cur) cur = trial;
    else { lines.push(cur); cur = w; }
  }
  if (cur) lines.push(cur);
  return lines;
}

// ---------------------------------------------------------------- Palette
const PAPER: RGB = [246, 241, 227];
const CARD: RGB = [255, 253, 246];
const TEAL: RGB = [12, 74, 68];
const TEAL_DK: RGB = [8, 52, 48];
const TEAL_LT: RGB = [214, 232, 226];
const INK: RGB = [20, 32, 30];
const GREY: RGB = [90, 96, 90];
const RED: RGB = [179, 39, 30];
const RED_DK: RGB = [140, 28, 22];
const GOLD: RGB = [217, 164, 65];
const GOLD_LT: RGB = [242, 214, 138];
const WHITE: RGB = [255, 255, 255];
const SKY: RGB = [168, 205, 214];
const SKY_DK: RGB = [120, 165, 178];
const DUSK: RGB = [52, 68, 96];
const DUSK_DK: RGB = [34, 44, 66];
const SAND: RGB = [222, 198, 150];
const GREEN: RGB = [46, 125, 70];

// ---------------------------------------------------------------- Scenes
// Every pictured card gets a full multi-element code-drawn scene: sky + ground
// + subject + one moving element + (where the story has one) a big stat.
// No pictograms, no single glyphs.

function skyGround(cv: Canvas, x: number, y: number, w: number, h: number, sky: RGB, ground: RGB): void {
  cv.fillRect(x, y, w, Math.floor(h * 0.55), sky);
  cv.fillRect(x, y + Math.floor(h * 0.55), w, h - Math.floor(h * 0.55), ground);
}

function statChip(cv: Canvas, x: number, y: number, s: string, bg: RGB, fg: RGB): void {
  const w = textWidth(s, 2) + 8;
  cv.fillRect(x, y, w, 18, bg);
  drawText(cv, x + 4, y + 2, s, 2, fg);
}

function building(cv: Canvas, x: number, y: number, w: number, h: number, c: RGB, win: RGB): void {
  cv.fillRect(x, y, w, h, c);
  const cols = Math.max(1, Math.floor(w / 12));
  for (let i = 0; i < cols; i++) {
    const wx = x + 4 + i * 12;
    if (wx + 5 <= x + w - 3) cv.fillRect(wx, y + 5, 5, 7, win);
  }
}

function smoke(cv: Canvas, x: number, y: number, c: RGB): void {
  cv.circle(x, y, 4, c);
  cv.circle(x + 3, y - 6, 5, c);
  cv.circle(x + 8, y - 12, 6, c);
  cv.circle(x + 14, y - 18, 5, c);
}

function candle(cv: Canvas, x: number, y: number, s: number): void {
  cv.fillRect(x, y, 3 * s, 8 * s, WHITE);
  cv.poly([[x + s, y - 5 * s], [x + 3 * s, y - 5 * s], [x + 2 * s, y - 8 * s]], GOLD);
  cv.circle(x + 2 * s, y - 5 * s, 2 * s, GOLD);
}

const SCENES: Record<number, (cv: Canvas, x: number, y: number, w: number, h: number) => void> = {
  // 1 KYIV — dusk skyline, damaged tower, smoke, candle row, black ribbon.
  1: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, DUSK, DUSK_DK);
    const gy = y + Math.floor(h * 0.62);
    cv.fillRect(x, y + Math.floor(h * 0.62), w, h - Math.floor(h * 0.62), [24, 28, 44]);
    // skyline
    cv.fillRect(x + 8, gy - 34, 34, 34, [16, 20, 34]);
    cv.fillRect(x + 48, gy - 48, 26, 48, [16, 20, 34]);
    // damaged tower: broken top + smoke
    cv.fillRect(x + 82, gy - 62, 30, 62, [22, 26, 42]);
    cv.poly([[x + 82, gy - 62], [x + 97, gy - 62], [x + 104, gy - 52], [x + 90, gy - 56]], [22, 26, 42]);
    smoke(cv, x + 96, gy - 66, [140, 140, 150]);
    cv.fillRect(x + 120, gy - 28, 40, 28, [16, 20, 34]);
    cv.fillRect(x + 166, gy - 40, 24, 40, [16, 20, 34]);
    cv.fillRect(x + 196, gy - 22, 46, 22, [16, 20, 34]);
    // lit windows
    for (const [wx, wy] of [[14, gy - 28], [26, gy - 18], [54, gy - 40], [60, gy - 28], [126, gy - 20], [172, gy - 32], [204, gy - 14]] as const) {
      cv.fillRect(x + wx, wy, 4, 5, GOLD_LT);
    }
    // opera dome silhouette
    cv.circle(x + 250, gy - 18, 12, [30, 36, 56]);
    cv.fillRect(x + 236, gy - 18, 28, 18, [30, 36, 56]);
    // candle row
    for (let i = 0; i < 9; i++) candle(cv, x + 14 + i * 30, y + h - 14, 1);
    // black mourning ribbon, top-right corner
    cv.poly([[x + w - 46, y], [x + w - 30, y], [x + w - 30, y + 22], [x + w - 38, y + 15], [x + w - 46, y + 22]], [10, 10, 12]);
  },
  // 2 INDIA PARLIAMENT — sandstone facade, dome, columns, tricolour.
  2: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, SKY, [214, 228, 220]);
    const gy = y + Math.floor(h * 0.72);
    cv.fillRect(x, gy, w, h - Math.floor(h * 0.72), [96, 128, 84]);
    cv.fillRect(x + 14, gy - 26, w - 28, 26, [196, 164, 118]);
    cv.fillRect(x + 8, gy - 30, w - 16, 4, [170, 138, 94]);
    // central dome
    cv.circle(x + Math.floor(w / 2), gy - 26, 16, [176, 142, 96]);
    cv.fillRect(x + Math.floor(w / 2) - 16, gy - 26, 32, 26, [196, 164, 118]);
    cv.fillRect(x + Math.floor(w / 2) - 2, gy - 48, 4, 6, [120, 96, 60]);
    // columns
    for (let i = 0; i < 7; i++) {
      const cx = x + 26 + i * Math.floor((w - 52) / 6);
      cv.fillRect(cx, gy - 24, 5, 24, [226, 200, 152]);
    }
    // flag pole + tricolour
    cv.fillRect(x + w - 26, y + 6, 2, gy - 6 - y, INK);
    cv.fillRect(x + w - 24, y + 8, 16, 4, [255, 153, 51]);
    cv.fillRect(x + w - 24, y + 12, 16, 4, WHITE);
    cv.fillRect(x + w - 24, y + 16, 16, 4, [19, 136, 8]);
    statChip(cv, x + 10, y + 8, "132ND", TEAL, WHITE);
  },
  // 3 UAE QUITS QUAD — desert, four poles, one bare, folded flag at its base.
  3: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [250, 214, 150], [238, 190, 120]);
    cv.circle(x + w - 34, y + 12, 10, [255, 236, 170]);
    cv.fillRect(x, y + Math.floor(h * 0.6), w, Math.floor(h * 0.16), [226, 178, 108]);
    cv.fillRect(x, y + Math.floor(h * 0.76), w, h - Math.floor(h * 0.76), [206, 158, 92]);
    const flagCols: RGB[] = [[200, 40, 40], [40, 90, 160], [40, 140, 70]];
    for (let i = 0; i < 4; i++) {
      const px = x + 30 + i * 58;
      cv.fillRect(px, y + 14, 2, Math.floor(h * 0.62), INK);
      if (i < 3) {
        cv.fillRect(px + 2, y + 16, 34, 10, flagCols[i]);
        cv.fillRect(px + 2, y + 26, 34, 3, WHITE);
      } else {
        // bare pole: folded flag at base
        cv.fillRect(px - 8, y + Math.floor(h * 0.62) + 2, 20, 5, [200, 40, 40]);
        cv.fillRect(px - 8, y + Math.floor(h * 0.62) + 7, 20, 5, WHITE);
      }
    }
  },
  // 4 UN HORN APPEAL — globe, wheat, $2.8BN stat.
  4: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [96, 140, 200], [150, 190, 220]);
    // globe
    const gx = x + 44, gy = y + Math.floor(h * 0.42), gr = 24;
    cv.circle(gx, gy, gr, [30, 80, 160]);
    cv.circle(gx, gy, gr, [40, 110, 190]);
    cv.ring(gx, gy, gr, WHITE, 1);
    cv.ring(gx, gy, Math.floor(gr * 0.55), [200, 220, 240], 1);
    cv.line(gx - gr, gy, gx + gr, gy, [200, 220, 240], 1);
    cv.poly([[gx - 10, gy - 12], [gx + 2, gy - 16], [gx + 8, gy - 6], [gx - 4, gy - 2]], GREEN);
    cv.poly([[gx - 6, gy + 6], [gx + 10, gy + 4], [gx + 12, gy + 14], [gx - 2, gy + 16]], GREEN);
    // wheat stalks
    for (let i = 0; i < 3; i++) {
      const wx = x + w - 60 + i * 18;
      cv.line(wx, y + h - 4, wx, y + 8, GOLD);
      for (let k = 0; k < 4; k++) {
        cv.circle(wx - 3, y + 12 + k * 6, 2, GOLD);
        cv.circle(wx + 3, y + 12 + k * 6, 2, GOLD);
      }
      cv.circle(wx, y + 8, 2, GOLD);
    }
    statChip(cv, x + w - 96, y + h - 24, "$2.8BN", TEAL, WHITE);
  },
  // 5 CORUM QUAKE — cracked ground, tilted buildings, seismograph, 5.5.
  5: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, SKY, [200, 214, 206]);
    const gy = y + Math.floor(h * 0.66);
    cv.fillRect(x, gy, w, h - Math.floor(h * 0.66), [120, 108, 88]);
    // tilted buildings
    cv.poly([[x + 16, gy], [x + 20, gy - 34], [x + 44, gy - 30], [x + 40, gy]], [90, 84, 78]);
    cv.poly([[x + 52, gy], [x + 56, gy - 46], [x + 82, gy - 42], [x + 78, gy]], [70, 66, 62]);
    cv.fillRect(x + 96, gy - 24, 30, 24, [90, 84, 78]);
    // ground crack
    cv.line(x + 30, gy + 4, x + 60, gy + 10, INK, 2);
    cv.line(x + 60, gy + 10, x + 90, gy + 5, INK, 2);
    cv.line(x + 90, gy + 5, x + 130, gy + 12, INK, 2);
    cv.line(x + 130, gy + 12, x + 170, gy + 6, INK, 2);
    cv.line(x + 170, gy + 6, x + 210, gy + 12, INK, 2);
    // seismograph strip
    cv.fillRect(x + w - 96, y + 6, 86, 20, WHITE);
    cv.rect(x + w - 96, y + 6, 86, 20, INK, 1);
    const sx = x + w - 92;
    cv.line(sx, y + 16, sx + 14, y + 16, RED, 1);
    cv.line(sx + 14, y + 16, sx + 20, y + 8, RED, 1);
    cv.line(sx + 20, y + 8, sx + 26, y + 24, RED, 1);
    cv.line(sx + 26, y + 24, sx + 32, y + 10, RED, 1);
    cv.line(sx + 32, y + 10, sx + 40, y + 16, RED, 1);
    cv.line(sx + 40, y + 16, sx + 78, y + 16, RED, 1);
    statChip(cv, x + 10, y + 8, "5.5", RED, WHITE);
  },
  // 6 GAZA FLOODS — rain, waterline, half-submerged tents, 2,800+.
  6: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [96, 110, 130], [120, 132, 148]);
    // rain streaks
    for (let i = 0; i < 26; i++) {
      const rx = x + 6 + ((i * 37) % (w - 12));
      const ry = y + 2 + ((i * 13) % Math.floor(h * 0.4));
      cv.line(rx, ry, rx - 3, ry + 8, [200, 210, 220], 1);
    }
    const wy = y + Math.floor(h * 0.58);
    cv.fillRect(x, wy, w, h - Math.floor(h * 0.58), [70, 120, 150]);
    cv.fillRect(x, wy, w, 3, [140, 180, 200]);
    // tents half-submerged
    for (let i = 0; i < 4; i++) {
      const tx = x + 18 + i * 62;
      cv.poly([[tx, wy + 6], [tx + 22, wy - 16], [tx + 44, wy + 6]], [210, 200, 170]);
      cv.poly([[tx + 8, wy + 6], [tx + 22, wy - 16], [tx + 36, wy + 6]], [180, 168, 138]);
      cv.fillRect(tx + 4, wy - 2, 36, 4, [70, 120, 150]);
    }
    statChip(cv, x + w - 84, y + 6, "2,800+", TEAL, WHITE);
  },
  // 7 CHESS GENEVA — board strip, king + pawn, draw banner.
  7: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [232, 226, 204], [210, 200, 170]);
    // board: 8 columns x 2 rows of squares, centred
    const bw = Math.min(w - 40, 160), bs = Math.floor(bw / 8);
    const bx = x + Math.floor((w - bs * 8) / 2), by = y + 4;
    for (let r = 0; r < 2; r++) {
      for (let c = 0; c < 8; c++) {
        cv.fillRect(bx + c * bs, by + r * bs, bs, bs, (r + c) % 2 === 0 ? [240, 230, 200] : [60, 50, 40]);
      }
    }
    cv.rect(bx, by, bs * 8, bs * 2, INK, 1);
    // king on light square, pawn on dark
    const kx = bx + 2 * bs + Math.floor(bs / 2), ky = by + Math.floor(bs / 2);
    cv.circle(kx, ky + 3, 5, [250, 240, 210]);
    cv.poly([[kx - 5, ky - 2], [kx - 3, ky - 9], [kx, ky - 5], [kx + 3, ky - 9], [kx + 5, ky - 2]], [250, 240, 210]);
    const px = bx + 5 * bs + Math.floor(bs / 2), py = by + bs + Math.floor(bs / 2);
    cv.circle(px, py - 2, 4, [30, 24, 18]);
    cv.fillRect(px - 5, py + 2, 10, 3, [30, 24, 18]);
    // clock + draw banner
    cv.fillRect(x + 12, y + h - 20, 44, 14, WHITE);
    cv.rect(x + 12, y + h - 20, 44, 14, INK, 1);
    drawText(cv, x + 16, y + h - 17, "1/2", 1, INK);
    drawText(cv, x + 34, y + h - 17, "1/2", 1, INK);
    statChip(cv, x + w - 78, y + h - 22, "GAME 7", INK, WHITE);
  },
  // 8 EL NINO — ocean, globe with red warm band, thermometer.
  8: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [140, 190, 210], [90, 150, 190]);
    // waves
    for (let r = 0; r < 3; r++) {
      const wy = y + Math.floor(h * 0.55) + r * 10;
      for (let xx = x; xx < x + w; xx += 24) {
        cv.line(xx, wy, xx + 12, wy - 4, WHITE, 1);
        cv.line(xx + 12, wy - 4, xx + 24, wy, WHITE, 1);
      }
    }
    // globe with warm band
    const gx = x + 52, gy = y + Math.floor(h * 0.36), gr = 26;
    cv.circle(gx, gy, gr, [40, 110, 190]);
    cv.fillRect(gx - gr, gy - 5, gr * 2, 10, [220, 70, 50]);
    cv.ring(gx, gy, gr, WHITE, 1);
    cv.poly([[gx - 12, gy - 18], [gx + 4, gy - 20], [gx + 10, gy - 10], [gx - 4, gy - 6]], GREEN);
    cv.poly([[gx - 8, gy + 12], [gx + 12, gy + 10], [gx + 14, gy + 20], [gx - 2, gy + 22]], GREEN);
    // thermometer
    const tx = x + w - 34;
    cv.fillRect(tx, y + 6, 8, 26, WHITE);
    cv.circle(tx + 4, y + 36, 7, WHITE);
    cv.fillRect(tx + 2, y + 12, 4, 20, RED);
    cv.circle(tx + 4, y + 36, 5, RED);
    statChip(cv, x + 10, y + h - 22, "STRONGEST", RED, WHITE);
  },
  // 9 NEPAL FLOODS — Himalaya peaks, river, houses, 5,366.
  9: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [170, 200, 220], [190, 210, 215]);
    // mountains
    cv.poly([[x, y + h], [x + 60, y + 8], [x + 120, y + h]], [90, 110, 130]);
    cv.poly([[x + 46, y + 22], [x + 60, y + 8], [x + 74, y + 22]], WHITE);
    cv.poly([[x + 80, y + h], [x + 150, y + 2], [x + 220, y + h]], [70, 92, 112]);
    cv.poly([[x + 136, y + 16], [x + 150, y + 2], [x + 164, y + 16]], WHITE);
    cv.poly([[x + 180, y + h], [x + 240, y + 18], [x + w, y + h]], [100, 122, 140]);
    // river
    cv.poly([[x + 100, y + h], [x + 130, y + Math.floor(h * 0.6)], [x + 170, y + Math.floor(h * 0.6)], [x + 210, y + h]], [70, 130, 170]);
    // houses on the bank
    cv.fillRect(x + 14, y + h - 22, 26, 16, [150, 90, 60]);
    cv.poly([[x + 12, y + h - 22], [x + 27, y + h - 32], [x + 42, y + h - 22]], [120, 60, 40]);
    cv.fillRect(x + 240, y + h - 20, 24, 14, [150, 90, 60]);
    cv.poly([[x + 238, y + h - 20], [x + 252, y + h - 30], [x + 266, y + h - 20]], [120, 60, 40]);
    statChip(cv, x + w - 72, y + 6, "5,366", RED, WHITE);
  },
  // 10 NOBEL OSLO — gold medal + ribbon, city hall towers.
  10: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, SKY, [210, 220, 215]);
    const gy = y + Math.floor(h * 0.7);
    cv.fillRect(x, gy, w, h - Math.floor(h * 0.7), [110, 130, 110]);
    // city hall towers
    cv.fillRect(x + 16, gy - 30, 26, 30, [160, 140, 110]);
    cv.fillRect(x + 52, gy - 40, 22, 40, [160, 140, 110]);
    cv.fillRect(x + 220, gy - 34, 28, 34, [160, 140, 110]);
    cv.fillRect(x + 256, gy - 26, 22, 26, [160, 140, 110]);
    for (const wx of [22, 32, 58, 66, 226, 236, 262]) cv.fillRect(x + wx, gy - 24, 4, 6, [240, 230, 200]);
    // medal + ribbon
    const mx = x + Math.floor(w / 2), my = y + Math.floor(h * 0.42);
    cv.poly([[mx - 26, y + 4], [mx - 12, y + 4], [mx, my - 12], [mx + 12, y + 4], [mx + 26, y + 4]], RED);
    cv.circle(mx, my, 16, GOLD);
    cv.ring(mx, my, 16, [160, 110, 20], 2);
    cv.circle(mx, my - 2, 6, [160, 110, 20]);
    cv.fillRect(mx - 8, my + 4, 16, 3, [160, 110, 20]);
    statChip(cv, x + w - 66, y + h - 22, "AXED", INK, WHITE);
  },
  // 11 ISRAEL TALKS — Knesset stone building, table, two chairs, two flags.
  11: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [240, 226, 196], [226, 206, 168]);
    const gy = y + Math.floor(h * 0.68);
    cv.fillRect(x, gy, w, h - Math.floor(h * 0.68), [150, 150, 120]);
    // Knesset: long stone block + dome
    cv.fillRect(x + 14, gy - 30, w - 28, 30, [200, 186, 150]);
    cv.circle(x + Math.floor(w / 2), gy - 30, 14, [180, 164, 128]);
    cv.fillRect(x + Math.floor(w / 2) - 14, gy - 30, 28, 30, [200, 186, 150]);
    for (let i = 0; i < 8; i++) {
      const cx = x + 26 + i * Math.floor((w - 60) / 7);
      cv.fillRect(cx, gy - 26, 4, 26, [228, 214, 178]);
    }
    // negotiation table + two chairs
    const ty = y + h - 16;
    cv.fillRect(x + Math.floor(w / 2) - 34, ty, 68, 4, [90, 60, 40]);
    cv.fillRect(x + Math.floor(w / 2) - 30, ty + 4, 4, 10, [90, 60, 40]);
    cv.fillRect(x + Math.floor(w / 2) + 26, ty + 4, 4, 10, [90, 60, 40]);
    cv.fillRect(x + Math.floor(w / 2) - 52, ty - 6, 12, 20, [40, 80, 140]);
    cv.fillRect(x + Math.floor(w / 2) + 40, ty - 6, 12, 20, [40, 80, 140]);
    // two small flags on the table
    cv.fillRect(x + Math.floor(w / 2) - 8, ty - 14, 1, 14, INK);
    cv.fillRect(x + Math.floor(w / 2) - 7, ty - 14, 12, 6, WHITE);
    cv.fillRect(x + Math.floor(w / 2) - 7, ty - 11, 12, 1, [40, 80, 200]);
    statChip(cv, x + 10, y + 6, "TALKS", TEAL, WHITE);
  },
  // 12 PROTEAS v BANGLADESH — stadium, pitch, stumps, bat, ball, 1-0.
  12: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, SKY, [190, 210, 200]);
    // stands
    cv.fillRect(x, y + Math.floor(h * 0.34), w, Math.floor(h * 0.22), [70, 90, 110]);
    for (let i = 0; i < 12; i++) {
      const sx = x + 8 + i * 24;
      cv.circle(sx, y + Math.floor(h * 0.42), 3, i % 3 === 0 ? GOLD : i % 3 === 1 ? WHITE : RED);
    }
    // outfield + pitch
    cv.fillRect(x, y + Math.floor(h * 0.56), w, h - Math.floor(h * 0.56), [60, 140, 70]);
    const px = x + Math.floor(w / 2) - 16;
    cv.fillRect(px, y + Math.floor(h * 0.56), 32, h - Math.floor(h * 0.56), [222, 198, 150]);
    // stumps + bat + ball
    for (let i = 0; i < 3; i++) cv.fillRect(px + 4 + i * 4, y + Math.floor(h * 0.6), 2, 12, GOLD_LT);
    cv.line(px + 40, y + h - 8, px + 52, y + h - 26, [200, 170, 110], 3);
    cv.circle(px + 56, y + h - 30, 4, RED);
    // scoreboard
    cv.fillRect(x + 10, y + 6, 52, 18, INK);
    drawText(cv, x + 14, y + 10, "1-0", 2, WHITE);
    statChip(cv, x + w - 92, y + 6, "2ND ODI", GREEN, WHITE);
  },
  // 13 EAST BENGAL — stadium, floodlights, goal, ball, QF banner.
  13: (cv, x, y, w, h) => {
    cv.vband(x, y, w, h, [40, 50, 70], [60, 70, 90]);
    // floodlights
    for (const fx of [x + 20, x + w - 20]) {
      cv.fillRect(fx - 1, y + 4, 2, 16, GREY);
      cv.fillRect(fx - 10, y + 2, 20, 5, WHITE);
      for (let i = 0; i < 4; i++) cv.circle(fx - 7 + i * 5, y + 4, 1, GOLD_LT);
    }
    // stands + pitch
    cv.fillRect(x, y + Math.floor(h * 0.5), w, Math.floor(h * 0.16), [150, 40, 40]);
    for (let i = 0; i < 14; i++) cv.circle(x + 8 + i * 21, y + Math.floor(h * 0.56), 3, i % 2 ? GOLD : WHITE);
    cv.fillRect(x, y + Math.floor(h * 0.66), w, h - Math.floor(h * 0.66), [50, 130, 60]);
    // goal + ball
    const gx = x + Math.floor(w / 2) - 34;
    cv.fillRect(gx, y + Math.floor(h * 0.7), 4, 22, WHITE);
    cv.fillRect(gx + 64, y + Math.floor(h * 0.7), 4, 22, WHITE);
    cv.fillRect(gx, y + Math.floor(h * 0.7), 68, 4, WHITE);
    for (let i = 1; i < 6; i++) cv.line(gx + i * 11, y + Math.floor(h * 0.7) + 4, gx + i * 11, y + Math.floor(h * 0.7) + 20, [220, 220, 220], 1);
    cv.circle(gx + 84, y + h - 8, 6, WHITE);
    cv.poly([[gx + 80, y + h - 12], [gx + 84, y + h - 14], [gx + 88, y + h - 12], [gx + 87, y + h - 6], [gx + 81, y + h - 6]], INK);
    statChip(cv, x + 10, y + 6, "QF", RED, WHITE);
  },
};

// ---------------------------------------------------------------- Stories
// Verified stories for Friday 4 December 2026 only. Sources, chips and the
// DATE CHECK exclusions come from the research file; nothing is added here.
type Story = {
  n: number; loc: string; tag: string; chip: string; headline: string;
  summary: string; source: string;
};

const CHIP_COLORS: Record<string, [RGB, RGB]> = {
  CONFIRMED: [TEAL, WHITE],
  OFFICIAL: [INK, WHITE],
  REPORTED: [GOLD, INK],
  CLAIM: [RED, WHITE],
};

const STORIES: Story[] = [
  { n: 2, loc: "NEW DELHI", tag: "SOUTH ASIA · POLITICS", chip: "OFFICIAL",
    headline: "INDIA PASSES WOMEN'S RESERVATION BILLS",
    summary: "Both Houses pass the 132nd Amendment, Delimitation and UT Laws Bills for women's reservation.",
    source: "PARLIAMENT / JAGRANJOSH" },
  { n: 3, loc: "ABU DHABI", tag: "MIDDLE EAST · DIPLOMACY", chip: "REPORTED",
    headline: "UAE QUITS THE QUAD ON SUDAN",
    summary: "The UAE quits the Sudan grouping, citing differences over the approach to peace.",
    source: "JAGRANJOSH" },
  { n: 4, loc: "NEW YORK", tag: "AFRICA · AID", chip: "OFFICIAL",
    headline: "UN APPEALS $2.8BN FOR HORN OF AFRICA",
    summary: "Guterres appeals for $2.8 billion to tackle famine and malnutrition risk in the Horn of Africa.",
    source: "UN / GUTERRES" },
  { n: 5, loc: "CORUM", tag: "EUROPE · DISASTER", chip: "OFFICIAL",
    headline: "QUAKE 5.5 SHAKES CENTRAL TURKEY",
    summary: "A magnitude 5.5 quake strikes Turkey's Corum province, the disaster authority AFAD reports.",
    source: "AFAD" },
  { n: 6, loc: "GAZA", tag: "MIDDLE EAST · HUMANITARIAN", chip: "REPORTED",
    headline: "GAZA FLOODS DEEPEN THE CRISIS",
    summary: "Heavy rain floods more than 2,800 shelters in Gaza; the UN chief urges Israel to let in supplies.",
    source: "EURONEWS / UN" },
  { n: 7, loc: "GENEVA", tag: "EUROPE · SPORT", chip: "CONFIRMED",
    headline: "GUKESH DRAWS GAME 7 IN GENEVA",
    summary: "Champion D Gukesh draws game seven of the World Chess Championship in Geneva.",
    source: "INDIAN PRESS" },
  { n: 8, loc: "GLOBAL", tag: "GLOBAL · CLIMATE", chip: "OFFICIAL",
    headline: "STRONGEST EL NINO EVER TO PEAK",
    summary: "The UN says the strongest El Nino ever recorded is set to peak in December-January.",
    source: "UN" },
  { n: 9, loc: "KATHMANDU", tag: "SOUTH ASIA · DISASTER", chip: "OFFICIAL",
    headline: "NEPAL FLOOD TOLL JUMPS TO 5,366",
    summary: "Nepal raises the August flood death toll to 5,366; 3,915 missing people are declared dead.",
    source: "DISASTER AUTHORITY" },
  { n: 10, loc: "OSLO", tag: "EUROPE · POLITICS", chip: "REPORTED",
    headline: "NORWAY TO AXE NOBEL COMMITTEE CHIEF",
    summary: "Norway's ruling party moves to axe the Nobel Peace Prize committee chief.",
    source: "4 DEC HEADLINES" },
  { n: 11, loc: "JERUSALEM", tag: "MIDDLE EAST · POLITICS", chip: "REPORTED",
    headline: "ISRAEL COALITION TALKS SHIFT",
    summary: "Israeli MPs enter talks with Gadi Eisenkot after Naftali Bennett tried to veto the coalition.",
    source: "4 DEC HEADLINES" },
  { n: 12, loc: "GQEBERHA", tag: "AFRICA · SPORT", chip: "CONFIRMED",
    headline: "PROTEAS V BANGLADESH, 2ND ODI",
    summary: "South Africa host Bangladesh in the second ODI today; the Proteas lead the three-match series 1-0.",
    source: "FIXTURE, 4 DEC" },
  { n: 13, loc: "KOLKATA", tag: "ASIA · SPORT", chip: "CONFIRMED",
    headline: "EAST BENGAL REACH ASIAN QUARTERS",
    summary: "East Bengal reach the AFC Women's Champions League quarterfinals, drawn against Naegohyang.",
    source: "HINDUSTAN TIMES / THE BRIDGE" },
];

const RAIL: string[] = [
  "SWEDEN-INDIA PARTNERSHIP · DIPLOMACY · KRISTERSSON",
  "ADB $350M EDUCATION PACKAGE · DEVELOPMENT · ADB",
  "KATHMANDU VALLEY VISION 2040 · URBAN",
  "CAT 2026 ANSWER KEY OUT · EDUCATION",
  "INDIA A WOMEN BEAT ENGLAND A 94 RUNS · SPORT",
  "AUSTRALIA BEAT ENGLAND 33 RUNS 5TH T20I · SPORT",
  "SCORCHERS WIN WBBL SUPER OVER · SPORT",
  "AARIT KAPIL, 11, FINAL IM NORM · CHESS · CHESS.COM",
  "SAJAN PRAKASH 100M IM RECORD · SPORT",
  "GAGAN NARANG NEXT IOA PRESIDENT · SPORT",
  "SHEORAN RIFLE GOLD, KUSALE BRONZE · SPORT",
  "ODISHA FC V BENGALURU FC · SPORT · ISL",
  "EVS OVERTAKE HYBRIDS IN GERMANY · AUTOS",
  "TORINO FC 120 YEARS · FOOTBALL",
  "BULLYING IS SYSTEMIC · SOCIETY · INDONESIA",
  "KPK MARKS ANTI-CORRUPTION DAY · POLITICS",
  "UK ASYLUM RULES MAY COST 1BN GBP · MIGRATION",
  "QUEBEC EVICTION BILL · POLITICS",
  "S KOREA EV PLAN: 2M EVS BY 2030 · BUSINESS",
  "ROMANIA'S DAN REJECTS SPEECH READING · POLITICS",
  "ROMANIA ORDERS 20 CLINIC CHECKS · SOCIETY",
  "18% OF ROMANIANS PLAN TO EMIGRATE · SOCIETY",
  "ECUADOR JOURNALIST BELTRAN KILLED · MEDIA · CIDH",
];

// ---------------------------------------------------------------- World map
// Coarse 54x22 land grid, hand-drawn (lon -180..180, lat 83..-55).
const MAP_GRID: string[] = [
  "        ###          ###                              ",
  "      #########     ######  #         ################",
  "  ###### ##########  ####  ####  #####################",
  "   #### ############  ## # ##### #################### ",
  "        #############     # ###### ################# #",
  "    #############          ######## ###############   ",
  "   ###############        #######  ############### #  ",
  "    #############          ############ ###########   ",
  "  #######                 ############### #### ####   ",
  "   #######                ############     #########  ",
  "     ####                 #############     #  #####  ",
  "          #####            ##########         ####### ",
  "           ######           #########         ########",
  "            ######           #######           #######",
  "            ######            #####         ######    ",
  "             #####            ####         ########   ",
  "             ####             ###         #########   ",
  "             ###              ##          #######     ",
  "             ##               #            #####   ## ",
  "             #                                     #  ",
  "             #                                        ",
  "             #                                        ",
];

function mapDot(cv: Canvas, lon: number, lat: number, rx: number, ry: number, rw: number, rh: number,
  lon0: number, lon1: number, lat0: number, lat1: number, size: number, c: RGB): void {
  if (lon < lon0 || lon > lon1 || lat > lat0 || lat < lat1) return;
  const x = rx + ((lon - lon0) / (lon1 - lon0)) * rw;
  const y = ry + ((lat0 - lat) / (lat0 - lat1)) * rh;
  cv.fillRect(Math.round(x - size / 2), Math.round(y - size / 2), size, size, c);
}

function drawWorldMap(cv: Canvas, rx: number, ry: number, rw: number, rh: number,
  lon0: number, lon1: number, lat0: number, lat1: number, dot: number): void {
  for (let r = 0; r < MAP_GRID.length; r++) {
    const row = MAP_GRID[r];
    for (let col = 0; col < row.length; col++) {
      if (row[col] !== "#") continue;
      const lon = -180 + (col + 0.5) * (360 / 54);
      const lat = 83 - (r + 0.5) * (138 / 22);
      mapDot(cv, lon, lat, rx, ry, rw, rh, lon0, lon1, lat0, lat1, dot, TEAL_DK);
    }
  }
}

function pin(cv: Canvas, x: number, y: number, n: number, r: number): void {
  cv.circle(x, y, r, WHITE);
  cv.ring(x, y, r, TEAL, 2);
  const s = String(n);
  drawText(cv, x - Math.floor(textWidth(s, 1) / 2), y - 3, s, 1, INK);
}

// ---------------------------------------------------------------- Layout
const W = 1024, H = 1024;

function chip(cv: Canvas, x: number, y: number, text: string): number {
  const [bg, fg] = CHIP_COLORS[text] ?? [INK, WHITE];
  const w = textWidth(text, 1) + 10;
  cv.fillRect(x, y, w, 11, bg);
  drawText(cv, x + 5, y + 2, text, 1, fg);
  return w;
}

function drawMasthead(cv: Canvas): void {
  cv.fillRect(0, 8, W, 104, TEAL);
  cv.fillRect(0, 8, W, 3, GOLD);
  drawText(cv, 22, 20, "THE FRIDAY LEDGER", 2, WHITE);
  const mf = "MAKE.FUN";
  drawText(cv, 1002 - textWidth(mf, 2), 20, mf, 2, GOLD_LT);
  drawText(cv, 22, 46, "FRIDAY 4 DECEMBER 2026", 5, WHITE);
  drawText(cv, 22, 92, "36 STORIES · 8 REGIONS · 18 FIELDS · EVERY ONE DATED FRIDAY 4 DECEMBER 2026", 2, GOLD_LT);
  cv.fillRect(0, 110, W, 2, GOLD);
  drawText(cv, 22, 118, "KYIV MOURNS · INDIA PASSES WOMEN'S RESERVATION · UN APPEALS $2.8BN FOR THE HORN", 2, RED);
}

function drawLead(cv: Canvas): void {
  const x = 22, y = 136, w = 980, h = 110;
  cv.fillRect(x, y, w, h, CARD);
  cv.rect(x, y, w, h, TEAL, 2);
  cv.fillRect(x, y, 6, h, RED);
  // scene on the right
  SCENES[1](cv, 572, y + 2, 428, h - 4);
  cv.fillRect(570, y, 2, h, TEAL);
  // text on the left
  drawText(cv, x + 16, y + 10, "KYIV, UKRAINE — EUROPE · CONFLICT", 1, INK);
  chip(cv, x + 470, y + 8, "CONFIRMED");
  drawText(cv, x + 16, y + 24, "KYIV MOURNS ITS DEAD", 3, RED_DK);
  const sum = "Friday 4 Dec is a day of mourning in Kyiv for the victims of this week's Russian strikes: 13 killed in the capital over two days, 25+ across Ukraine on Wed 2 Dec. A missile hit the Oasis shopping centre in Obolon on Thu 3 Dec, killing 4-5; the National Opera was damaged and an 80-year-old double-bassist killed.";
  const lines = wrapText(sum, 1, 538);
  lines.slice(0, 4).forEach((ln, i) => drawText(cv, x + 16, y + 50 + i * 8, ln, 1, INK));
  drawText(cv, x + 16, y + 86, "SOURCES: BBC · THE GUARDIAN · AL JAZEERA", 1, GREY);
}

function drawCard(cv: Canvas, s: Story, x: number, y: number): void {
  const w = 320, h = 104;
  cv.fillRect(x, y, w, h, CARD);
  cv.rect(x, y, w, h, TEAL, 1);
  SCENES[s.n](cv, x + 1, y + 1, w - 2, 27);
  // number badge over the scene, top-left
  cv.fillRect(x + 1, y + 1, 20, 14, RED);
  drawText(cv, x + 1 + Math.floor((20 - textWidth(String(s.n), 1)) / 2), y + 4, String(s.n), 1, WHITE);
  const loc = s.loc + " — " + s.tag;
  drawText(cv, x + 10, y + 31, loc, 1, INK);
  chip(cv, x + w - textWidth(s.chip, 1) - 18, y + 29, s.chip);
  const hl = wrapText(s.headline, 2, w - 20);
  hl.slice(0, 2).forEach((ln, i) => drawText(cv, x + 10, y + 41 + i * 15, ln, 2, INK));
  const sm = wrapText(s.summary, 1, w - 20);
  sm.slice(0, 3).forEach((ln, i) => drawText(cv, x + 10, y + 72 + i * 8, ln, 1, [52, 56, 52]));
  drawText(cv, x + 10, y + 93, "SOURCE: " + s.source, 1, GREY);
}

function drawMapBand(cv: Canvas): void {
  drawText(cv, 22, 690, "WHERE IT HAPPENED", 2, INK);
  drawText(cv, 442, 690, "EUROPE — ZOOM", 2, INK);
  drawText(cv, 752, 690, "THE DAY IN NUMBERS", 2, INK);
  // world map
  cv.fillRect(22, 708, 408, 116, CARD);
  cv.rect(22, 708, 408, 116, TEAL, 1);
  drawWorldMap(cv, 22, 708, 408, 116, -180, 180, 83, -55, 5);
  const worldPins: [number, number, number][] = [
    [256, 730, 1], [306, 760, 2], [288, 757, 3], [142, 744, 4], [272, 738, 5],
    [256, 758, 6], [228, 736, 7], [56, 778, 8], [320, 746, 9], [232, 720, 10],
    [276, 752, 11], [255, 806, 12], [332, 764, 13],
  ];
  for (const [px, py, n] of worldPins) pin(cv, px, py, n, 7);
  drawText(cv, 30, 808, "8 = GLOBAL: EL NINO, PACIFIC", 1, GREY);
  // Europe inset
  cv.fillRect(442, 708, 298, 116, CARD);
  cv.rect(442, 708, 298, 116, TEAL, 1);
  drawWorldMap(cv, 442, 708, 298, 116, -12, 42, 71, 30, 8);
  const insetDots: [number, number][] = [
    [608, 741], [458, 799], [582, 760], [551, 781], [508, 763], [652, 783],
  ];
  for (const [dx, dy] of insetDots) cv.circle(dx, dy, 3, GOLD);
  const insetPins: [number, number, number][] = [
    [677, 766, 1], [701, 794, 5], [700, 816, 6], [542, 778, 7], [568, 739, 10], [721, 807, 11],
  ];
  for (const [px, py, n] of insetPins) pin(cv, px, py, n, 8);
  // numbers block
  const stats: [string, string][] = [
    ["13", "KILLED IN KYIV"], ["5.5", "CORUM QUAKE"],
    ["$2.8BN", "UN HORN APPEAL"], ["5,366", "NEPAL FLOOD DEAD"],
    ["2,800+", "GAZA SHELTERS HIT"], ["94", "RUNS, INDIA A WIN"],
  ];
  stats.forEach(([num, lab], i) => {
    const sx = 752 + (i % 2) * 128;
    const sy = 712 + Math.floor(i / 2) * 38;
    drawText(cv, sx, sy, num, 3, i === 0 || i === 3 ? RED : TEAL);
    drawText(cv, sx, sy + 24, lab, 1, GREY);
  });
}

function drawTimeline(cv: Canvas): void {
  const items: [string, string][] = [
    ["20:55 UTC 3 DEC", "GAZA FORCE 60 DAYS"],
    ["21:12 UTC 3 DEC", "GAZA FUEL CRISIS"],
    ["23:13 UTC 3 DEC", "GAZA FLOODS 2,800+"],
    ["MORNING IST 4 DEC", "RAJYA SABHA PASSES"],
    ["MORNING 4 DEC", "CORUM 5.5 QUAKE"],
    ["MORNING 4 DEC", "UAE QUITS SUDAN QUAD"],
    ["11:30 UTC 4 DEC", "2ND ODI STARTS"],
    ["DAY 4 DEC", "KYIV DAY OF MOURNING"],
  ];
  cv.line(22, 848, 1002, 848, TEAL, 2);
  items.forEach(([time, ev], i) => {
    const nx = 22 + i * 140;
    cv.circle(nx, 848, 4, RED);
    const above = i % 2 === 0;
    const ty = above ? 832 : 854;
    const ey = above ? 840 : 862;
    let tx = nx - Math.floor(textWidth(time, 1) / 2);
    let ex = nx - Math.floor(textWidth(ev, 1) / 2);
    tx = Math.max(22, Math.min(1002 - textWidth(time, 1), tx));
    ex = Math.max(22, Math.min(1002 - textWidth(ev, 1), ex));
    drawText(cv, tx, ty, time, 1, TEAL);
    drawText(cv, ex, ey, ev, 1, INK);
  });
}

function drawRail(cv: Canvas): void {
  drawText(cv, 22, 874, "ALSO ON FRIDAY 4 DECEMBER", 2, INK);
  const tally = "REGION TALLY — EUROPE 12 · ASIA 9 · SOUTH ASIA 5 · MIDDLE EAST 3 · AFRICA 2 · OCEANIA 2 · AMERICAS 2 · GLOBAL 1";
  drawText(cv, 1002 - textWidth(tally, 1), 878, tally, 1, GREY);
  RAIL.forEach((item, i) => {
    const col = Math.floor(i / 8);
    const row = i % 8;
    const x = 22 + col * 330;
    const y = 892 + row * 11;
    const num = String(14 + i);
    drawText(cv, x, y, num, 1, RED);
    drawText(cv, x + textWidth(num + " ", 1), y, item, 1, INK);
  });
}

function drawDateCheck(cv: Canvas): void {
  const x = 22, y = 980, w = 980, h = 38;
  cv.fillRect(x, y, w, h, [250, 244, 214]);
  cv.rect(x, y, w, h, TEAL, 1);
  drawText(cv, x + 8, y + 3, "DATE CHECK — EVERY STORY HERE HAPPENED OR WAS FIRST REPORTED ON FRIDAY 4 DECEMBER 2026, IN SOME TIME ZONE.", 1, INK);
  drawText(cv, x + 8, y + 12, "LEFT OUT: HUANG GRILLED BY US SENATE 3 DEC · BITCOIN -14% TO $52K 3 DEC · KIM IN CHINA 3 DEC · GAZA FORCE 500 TROOPS 3 DEC · MYANMAR STRIKES 50 DEAD 3 DEC", 1, GREY);
  drawText(cv, x + 8, y + 21, "YEMEN HIJACK 3 DEC · CANARIES BOAT 14 DEAD 3 DEC · PERU/ECUADOR FLOODS 3 DEC · MODI $1.6BN AID 3 DEC · BUFFETT+CAINE 1 DEC · ALEUTIAN 7.5 29 NOV · MEXICO 6.8 30 NOV", 1, GREY);
  drawText(cv, x + 8, y + 30, "CHIPS: CONFIRMED = 2+ OUTLETS · OFFICIAL = AUTHORITY ON RECORD · REPORTED = ONE OUTLET · CLAIM = ONE SIDE'S ACCOUNT", 1, GREY);
}

// ---------------------------------------------------------------- Main
function main(): void {
  const cv = new Canvas(W, H, PAPER);
  drawMasthead(cv);
  drawLead(cv);
  const gridY = [250, 360, 470, 580];
  const gridX = [22, 352, 682];
  STORIES.forEach((s, i) => {
    drawCard(cv, s, gridX[i % 3], gridY[Math.floor(i / 3)]);
  });
  drawMapBand(cv);
  drawTimeline(cv);
  drawRail(cv);
  drawDateCheck(cv);
  const png = encodePNG(W, H, cv.buf);
  const outDir = process.env.MAKEFUN_OUTPUT_DIR || "out";
  fs.mkdirSync(outDir, { recursive: true });
  const outPath = path.join(outDir, "entry.png");
  fs.writeFileSync(outPath, png);
  const sha = crypto.createHash("sha256").update(png).digest("hex");
  console.log(`wrote ${outPath} ${png.length} bytes sha256=${sha}`);
}

main();
