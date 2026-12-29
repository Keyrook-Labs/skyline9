/**
 * Arena geometry: cover walls, relay positions, spawn lanes and the
 * line-of-sight math (ray vs wall rectangles, ray vs smoke circles).
 * Everything here is pure and DOM-free.
 */
import type { Rect, RelayId, Smoke, Vec } from './types';

export const WORLD = { w: 1280, h: 720 } as const;

/** How the 16:9 world letterboxes into a `w` × `h` box: CSS px per world unit and the top-left offset. */
export function fitArena(w: number, h: number): { k: number; ox: number; oy: number } {
  const k = Math.min(w / WORLD.w, h / WORLD.h);
  return { k, ox: (w - WORLD.w * k) / 2, oy: (h - WORLD.h * k) / 2 };
}

export const RELAY_RADIUS = 26;

export const RELAYS: ReadonlyArray<{ id: RelayId; pos: Vec }> = [
  { id: 'ALPHA', pos: { x: 250, y: 470 } },
  { id: 'CENTER', pos: { x: 640, y: 300 } },
  { id: 'BRAVO', pos: { x: 1030, y: 470 } },
];

/** Cover walls. Block movement, railshots, sniper lasers and flash pulses. */
export const WALLS: ReadonlyArray<Rect> = [
  { x: 400, y: 190, w: 20, h: 140 },
  { x: 860, y: 190, w: 20, h: 140 },
  { x: 570, y: 430, w: 140, h: 20 },
  { x: 160, y: 320, w: 140, h: 20 },
  { x: 980, y: 320, w: 140, h: 20 },
  { x: 430, y: 560, w: 20, h: 100 },
  { x: 830, y: 560, w: 20, h: 100 },
  { x: 600, y: 120, w: 80, h: 20 },
];

/** Edge spawn lanes. The bottom-centre is kept clear for the tactical minimap. */
export const SPAWN_POINTS: ReadonlyArray<Vec> = [
  { x: 40, y: 40 },
  { x: 640, y: 24 },
  { x: 1240, y: 40 },
  { x: 24, y: 250 },
  { x: 1256, y: 250 },
  { x: 40, y: 690 },
  { x: 1240, y: 690 },
  { x: 300, y: 24 },
  { x: 980, y: 24 },
];

/** Perches where Sightline Snipers settle before locking. */
export const SNIPER_PERCHES: ReadonlyArray<Vec> = [
  { x: 80, y: 90 },
  { x: 1200, y: 90 },
  { x: 640, y: 64 },
  { x: 80, y: 620 },
  { x: 1200, y: 620 },
];

/** Candidate drop points for Overclock Cores: open floor, risky but reachable. */
export const CORE_POINTS: ReadonlyArray<Vec> = [
  { x: 640, y: 200 },
  { x: 330, y: 250 },
  { x: 950, y: 250 },
  { x: 640, y: 540 },
  { x: 250, y: 600 },
  { x: 1030, y: 600 },
  { x: 500, y: 380 },
  { x: 780, y: 380 },
];

export const PLAYER_SPAWN: Vec = { x: 640, y: 500 };

/** Tactical minimap footprint (world coords). Kept free of spawns. */
export const MINIMAP: Rect = { x: 560, y: 626, w: 160, h: 90 };

// ---------------------------------------------------------------- vectors

export const vec = (x: number, y: number): Vec => ({ x, y });
export const sub = (a: Vec, b: Vec): Vec => ({ x: a.x - b.x, y: a.y - b.y });
export const add = (a: Vec, b: Vec): Vec => ({ x: a.x + b.x, y: a.y + b.y });
export const scale = (a: Vec, s: number): Vec => ({ x: a.x * s, y: a.y * s });
export const len = (a: Vec): number => Math.hypot(a.x, a.y);
export const dist = (a: Vec, b: Vec): number => Math.hypot(a.x - b.x, a.y - b.y);
export const dot = (a: Vec, b: Vec): number => a.x * b.x + a.y * b.y;
export const fromAngle = (a: number): Vec => ({ x: Math.cos(a), y: Math.sin(a) });
export function norm(a: Vec): Vec {
  const l = Math.hypot(a.x, a.y);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}
export const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;
export const clamp = (v: number, lo: number, hi: number): number => (v < lo ? lo : v > hi ? hi : v);
export function angleDiff(a: number, b: number): number {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}

// ---------------------------------------------------------- intersections

/**
 * Liang-Barsky clip of segment a→b against an axis-aligned rect.
 * Returns the entry parameter t in [0,1] or null when the segment misses.
 * A segment starting inside the rect returns 0.
 */
export function segmentRectT(a: Vec, b: Vec, r: Rect): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    const pi = p[i];
    const qi = q[i];
    if (pi === 0) {
      if (qi < 0) return null;
    } else {
      const t = qi / pi;
      if (pi < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0;
}

/**
 * Segment a→b against circle (c, r). Returns the entry parameter t in [0,1],
 * 0 when a starts inside the circle, or null when the segment misses.
 */
export function segmentCircleT(a: Vec, b: Vec, c: Vec, r: number): number | null {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const C = fx * fx + fy * fy - r * r;
  if (C <= 0) return 0;
  const A = dx * dx + dy * dy;
  if (A === 0) return null;
  const B = 2 * (fx * dx + fy * dy);
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const t = (-B - Math.sqrt(disc)) / (2 * A);
  return t >= 0 && t <= 1 ? t : null;
}

/** Inflate a rect by m on every side. */
export const inflate = (r: Rect, m: number): Rect => ({ x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 });

/** First wall hit along a→b. Returns t in [0,1] (1 = no wall). */
export function wallHitT(a: Vec, b: Vec, walls: ReadonlyArray<Rect> = WALLS, margin = 0): number {
  let best = 1;
  for (const w of walls) {
    const t = segmentRectT(a, b, margin ? inflate(w, margin) : w);
    if (t !== null && t < best) best = t;
  }
  return best;
}

/** True when no wall blocks the straight segment a→b. */
export function wallsClear(a: Vec, b: Vec, walls: ReadonlyArray<Rect> = WALLS, margin = 0): boolean {
  for (const w of walls) if (segmentRectT(a, b, margin ? inflate(w, margin) : w) !== null) return false;
  return true;
}

/** True when any smoke cloud occludes the segment a→b. */
export function smokeOccludes(a: Vec, b: Vec, smokes: ReadonlyArray<Pick<Smoke, 'pos' | 'r'>>): boolean {
  for (const s of smokes) if (segmentCircleT(a, b, s.pos, s.r) !== null) return true;
  return false;
}

/** Full tactical line of sight: walls always block, smoke optionally. */
export function lineOfSight(
  a: Vec,
  b: Vec,
  opts: { walls?: ReadonlyArray<Rect>; smokes?: ReadonlyArray<Pick<Smoke, 'pos' | 'r'>> } = {},
): boolean {
  if (!wallsClear(a, b, opts.walls ?? WALLS)) return false;
  if (opts.smokes && smokeOccludes(a, b, opts.smokes)) return false;
  return true;
}

/** Cast a ray from origin along angle up to maxDist, stopping at the first wall. */
export function raycast(origin: Vec, angle: number, maxDist = 1600, walls: ReadonlyArray<Rect> = WALLS): Vec {
  const far = add(origin, scale(fromAngle(angle), maxDist));
  const t = wallHitT(origin, far, walls);
  return { x: lerp(origin.x, far.x, t), y: lerp(origin.y, far.y, t) };
}

/** Push a circle out of a rect (mutates pos). Returns true if a correction happened. */
export function pushOutOfRect(pos: Vec, radius: number, r: Rect): boolean {
  const cx = clamp(pos.x, r.x, r.x + r.w);
  const cy = clamp(pos.y, r.y, r.y + r.h);
  const dx = pos.x - cx;
  const dy = pos.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= radius * radius) return false;
  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    pos.x = cx + (dx / d) * radius;
    pos.y = cy + (dy / d) * radius;
  } else {
    // centre inside the rect: exit through the nearest face
    const left = pos.x - r.x;
    const right = r.x + r.w - pos.x;
    const top = pos.y - r.y;
    const bottom = r.y + r.h - pos.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) pos.x = r.x - radius;
    else if (m === right) pos.x = r.x + r.w + radius;
    else if (m === top) pos.y = r.y - radius;
    else pos.y = r.y + r.h + radius;
  }
  return true;
}

export function resolveWalls(pos: Vec, radius: number, walls: ReadonlyArray<Rect> = WALLS): void {
  for (const w of walls) pushOutOfRect(pos, radius, w);
  pos.x = clamp(pos.x, radius, WORLD.w - radius);
  pos.y = clamp(pos.y, radius, WORLD.h - radius);
}

// --------------------------------------------------------------- navigation

const NAV_MARGIN = 30;

/** Navigation nodes: wall corners pushed out diagonally, filtered to open floor. */
export const NAV_NODES: ReadonlyArray<Vec> = (() => {
  const nodes: Vec[] = [];
  for (const w of WALLS) {
    const xs = [w.x - NAV_MARGIN, w.x + w.w + NAV_MARGIN];
    const ys = [w.y - NAV_MARGIN, w.y + w.h + NAV_MARGIN];
    for (const x of xs)
      for (const y of ys) {
        if (x < 10 || y < 10 || x > WORLD.w - 10 || y > WORLD.h - 10) continue;
        const blocked = WALLS.some((o) => x > o.x - 20 && x < o.x + o.w + 20 && y > o.y - 20 && y < o.y + o.h + 20);
        if (!blocked) nodes.push({ x, y });
      }
  }
  return nodes;
})();

/**
 * One-hop steering: head straight for the goal if the corridor (inflated by
 * the mover's radius) is clear, otherwise via the best visible nav node.
 */
export function steerPoint(from: Vec, to: Vec, radius: number): Vec {
  const m = radius + 2;
  if (wallsClear(from, to, WALLS, m)) return to;
  let best: Vec | null = null;
  let bestCost = Infinity;
  for (const n of NAV_NODES) {
    if (dist(from, n) < 6) continue;
    if (!wallsClear(from, n, WALLS, m - 4)) continue;
    const onward = wallsClear(n, to, WALLS, m - 4) ? 0 : 400;
    const cost = dist(from, n) + dist(n, to) + onward;
    if (cost < bestCost) {
      bestCost = cost;
      best = n;
    }
  }
  return best ?? to;
}
