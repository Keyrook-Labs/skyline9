/**
 * Zero-dependency ISO/IEC 18004 QR Code encoder for the challenge links on the
 * Match Report and the result card: byte mode (UTF-8), error correction levels
 * L and M, versions 1–40, Reed-Solomon over GF(256), and all eight data masks
 * scored with the standard penalty rules. Pure and DOM-free.
 */

export type EccLevel = 'L' | 'M';

export interface QrCode {
  /** 1..40 */
  version: number;
  ecc: EccLevel;
  /** Data mask 0..7. */
  mask: number;
  /** Modules per side: 17 + 4 × version. */
  size: number;
  /** Row-major, 1 = dark. The quiet zone is not included. */
  modules: Uint8Array;
}

/** Light modules the standard asks for on every side of the symbol. */
export const QR_QUIET = 4;

// ECC codewords per block and block count for versions 1..40 (index 0 unused).
const ECC_PER_BLOCK: Record<EccLevel, readonly number[]> = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28],
};
const BLOCKS: Record<EccLevel, readonly number[]> = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49],
};
/** The two format-information bits of each level. */
const ECC_BITS: Record<EccLevel, number> = { L: 1, M: 0 };

/** Data mask conditions 0..7 for column x, row y. */
const MASKS: ReadonlyArray<(x: number, y: number) => boolean> = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => ((x * y) % 2) + ((x * y) % 3) === 0,
  (x, y) => (((x * y) % 2) + ((x * y) % 3)) % 2 === 0,
  (x, y) => (((x + y) % 2) + ((x * y) % 3)) % 2 === 0,
];

/** Modules left for data and ECC once the function patterns are placed, remainder bits included. */
function rawModules(v: number): number {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}

const dataCodewords = (v: number, ecc: EccLevel): number => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[ecc][v] * BLOCKS[ecc][v];

/** Alignment pattern centre coordinates of a version (ISO/IEC 18004 Annex E). */
export function alignmentPositions(v: number): number[] {
  if (v === 1) return [];
  const count = Math.floor(v / 7) + 2;
  const size = 17 + 4 * v;
  const step = v === 32 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const out = [6];
  for (let p = size - 7; out.length < count; p -= step) out.splice(1, 0, p);
  return out;
}

/** GF(256) product modulo x⁸ + x⁴ + x³ + x² + 1 (0x11D). */
function gfMul(a: number, b: number): number {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = (z << 1) ^ ((z >>> 7) * 0x11d);
    z ^= ((b >>> i) & 1) * a;
  }
  return z;
}

/** Reed-Solomon error correction codewords: data · x^degree mod ∏(x − αⁱ), i = 0..degree−1. */
export function reedSolomon(data: ArrayLike<number>, degree: number): number[] {
  // generator coefficients, highest power first, without the leading 1
  const gen = new Array<number>(degree).fill(0);
  gen[degree - 1] = 1;
  for (let i = 0, root = 1; i < degree; i++, root = gfMul(root, 2))
    for (let j = 0; j < degree; j++) gen[j] = gfMul(gen[j], root) ^ (gen[j + 1] ?? 0);
  const rem = new Array<number>(degree).fill(0);
  for (let k = 0; k < data.length; k++) {
    const factor = data[k] ^ rem.shift()!;
    rem.push(0);
    for (let j = 0; j < degree; j++) rem[j] ^= gfMul(gen[j], factor);
  }
  return rem;
}

/** Mode indicator, byte count, bytes, terminator and 0xEC / 0x11 padding, as data codewords. */
function dataStream(bytes: Uint8Array, v: number, ecc: EccLevel): number[] {
  const capacity = dataCodewords(v, ecc) * 8;
  const bits: number[] = [];
  const push = (value: number, length: number) => {
    for (let i = length - 1; i >= 0; i--) bits.push((value >>> i) & 1);
  };
  push(0b0100, 4); // byte mode
  push(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - (bits.length % 8)) % 8);
  for (let pad = 0xec; bits.length < capacity; pad ^= 0xec ^ 0x11) push(pad, 8);
  return Array.from({ length: capacity / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => (n << 1) | b, 0));
}

/** Split into blocks, add each block's ECC and interleave column by column. */
function interleave(data: number[], v: number, ecc: EccLevel): number[] {
  const count = BLOCKS[ecc][v];
  const eccLength = ECC_PER_BLOCK[ecc][v];
  const total = Math.floor(rawModules(v) / 8);
  const shortBlocks = count - (total % count);
  const shortLength = Math.floor(total / count) - eccLength;
  const blocks: number[][] = [];
  for (let i = 0, at = 0; i < count; i++) blocks.push(data.slice(at, (at += shortLength + (i < shortBlocks ? 0 : 1))));
  const corrections = blocks.map((b) => reedSolomon(b, eccLength));
  const out: number[] = [];
  // the long blocks carry one extra data codeword, read after every block's last shared column
  for (let i = 0; i <= shortLength; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < eccLength; i++) for (const c of corrections) out.push(c[i]);
  return out;
}

type Plot = (x: number, y: number, dark: number | boolean) => void;

/** The 15-bit format word (level + mask, BCH protected), drawn twice, plus the dark module. */
function drawFormat(plot: Plot, size: number, ecc: EccLevel, mask: number): void {
  const data = (ECC_BITS[ecc] << 3) | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = (rem << 1) ^ ((rem >>> 9) * 0x537);
  const word = ((data << 10) | rem) ^ 0x5412;
  const bit = (i: number) => (word >>> i) & 1;
  for (let i = 0; i <= 5; i++) plot(8, i, bit(i));
  plot(8, 7, bit(6));
  plot(8, 8, bit(7));
  plot(7, 8, bit(8));
  for (let i = 9; i < 15; i++) plot(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) plot(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) plot(8, size - 15 + i, bit(i));
  plot(8, size - 8, 1);
}

/** Timing, finder, alignment and version patterns. `fixed` marks every module data must skip. */
function functionPatterns(v: number) {
  const size = 17 + 4 * v;
  const modules = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const plot: Plot = (x, y, dark) => {
    modules[y * size + x] = dark ? 1 : 0;
    fixed[y * size + x] = 1;
  };
  for (let i = 0; i < size; i++) {
    plot(6, i, i % 2 === 0);
    plot(i, 6, i % 2 === 0);
  }
  // finders, each with its light separator (ring 4)
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) plot(x, y, ring !== 2 && ring !== 4);
      }
  const centres = alignmentPositions(v);
  const last = centres.length - 1;
  centres.forEach((cx, i) =>
    centres.forEach((cy, j) => {
      // the three corners already hold finders
      if ((i === 0 && (j === 0 || j === last)) || (i === last && j === 0)) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) plot(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    }),
  );
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = (rem << 1) ^ ((rem >>> 11) * 0x1f25);
    const word = (v << 12) | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + (i % 3);
      const b = Math.floor(i / 3);
      plot(a, b, (word >>> i) & 1);
      plot(b, a, (word >>> i) & 1);
    }
  }
  return { size, modules, fixed, plot };
}

/** The four penalty rules: long runs, 2×2 blocks, finder look-alikes and dark/light imbalance. */
function penalty(m: Uint8Array, n: number): number {
  let score = 0;
  for (let axis = 0; axis < 2; axis++)
    for (let line = 0; line < n; line++) {
      const at = (i: number) => (axis === 0 ? m[line * n + i] : m[i * n + line]);
      // modules outside the symbol are quiet zone, so they count as light
      const light = (from: number, to: number) => {
        for (let i = Math.max(0, from); i < Math.min(n, to); i++) if (at(i)) return false;
        return true;
      };
      for (let i = 1, run = 1; i <= n; i++) {
        if (i < n && at(i) === at(i - 1)) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      for (let i = 0; i + 7 <= n; i++)
        if (at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6) && (light(i - 4, i) || light(i + 7, i + 11)))
          score += 40;
    }
  let dark = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const c = m[y * n + x];
      dark += c;
      if (x && y && c === m[y * n + x - 1] && c === m[(y - 1) * n + x] && c === m[(y - 1) * n + x - 1]) score += 3;
    }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}

/**
 * Encode `text` in the smallest version that holds it. Without `forceMask` the
 * mask with the lowest penalty wins. Returns null when even version 40 is too small.
 */
export function encodeQr(text: string, ecc: EccLevel = 'M', forceMask?: number): QrCode | null {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + 8 * bytes.length > dataCodewords(version, ecc) * 8) version++;
  if (version > 40) return null;

  const codewords = interleave(dataStream(bytes, version, ecc), version, ecc);
  const { size, modules, fixed, plot } = functionPatterns(version);
  drawFormat(plot, size, ecc, 0); // reserves the format modules; rewritten per mask below
  // zigzag two columns at a time from the bottom-right corner, skipping the timing column
  for (let right = size - 1, i = 0; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = ((right + 1) & 2) === 0;
    for (let k = 0; k < size; k++) {
      const y = upward ? size - 1 - k : k;
      for (const x of [right, right - 1]) {
        if (fixed[y * size + x]) continue;
        // past the last codeword only the remainder bits are left, and they stay light
        modules[y * size + x] = (codewords[i >>> 3] >>> (7 - (i & 7))) & 1;
        i++;
      }
    }
  }

  let best: { mask: number; modules: Uint8Array; score: number } | null = null;
  for (let mask = 0; mask < 8; mask++) {
    if (forceMask !== undefined && mask !== forceMask) continue;
    const out = modules.slice();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y * size + x] && MASKS[mask](x, y)) out[y * size + x] ^= 1;
    drawFormat((x, y, dark) => (out[y * size + x] = dark ? 1 : 0), size, ecc, mask);
    const score = penalty(out, size);
    if (!best || score < best.score) best = { mask, modules: out, score };
  }
  return best && { version, ecc, mask: best.mask, size, modules: best.modules };
}

/**
 * The most legible symbol for a square `box` pixels wide, quiet zone included:
 * level M, unless only level L buys a bigger whole-pixel module. Null when the
 * text would need modules smaller than `minPx`.
 */
export function fitQr(text: string, box: number, minPx = 2): { code: QrCode; px: number } | null {
  const moduleSize = (c: QrCode | null) => (c ? Math.floor(box / (c.size + 2 * QR_QUIET)) : 0);
  const m = encodeQr(text, 'M');
  const l = encodeQr(text, 'L');
  const code = moduleSize(l) > moduleSize(m) ? l : m;
  return code && moduleSize(code) >= minPx ? { code, px: moduleSize(code) } : null;
}

/** Horizontal runs of dark modules, so canvas and SVG paint them without seams. */
export function qrRuns({ size, modules }: QrCode): Array<{ x: number; y: number; w: number }> {
  const out: Array<{ x: number; y: number; w: number }> = [];
  for (let y = 0; y < size; y++)
    for (let x = 0; x < size; x++) {
      if (!modules[y * size + x]) continue;
      let w = 1;
      while (x + w < size && modules[y * size + x + w]) w++;
      out.push({ x, y, w });
      x += w;
    }
  return out;
}
