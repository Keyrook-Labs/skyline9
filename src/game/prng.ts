/**
 * Deterministic randomness for SKYLINE 9.
 *
 * Mulberry32 is a tiny 32-bit PRNG with a full 2^32 period, good statistical
 * quality for gameplay, and (crucially) identical output on every JS engine.
 * Two fans at the booth playing the same Daily Seed face the exact same
 * wave schedule, spawn lanes and core drops.
 */

/** Advance a Mulberry32 state once. Returns [value in [0,1), nextState]. */
export function mulberryStep(state: number): [number, number] {
  const next = (state + 0x6d2b79f5) | 0;
  let t = Math.imul(next ^ (next >>> 15), 1 | next);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return [((t ^ (t >>> 14)) >>> 0) / 4294967296, next];
}

/** Closure-style Mulberry32 generator. */
export function mulberry32(seed: number): () => number {
  let s = seed | 0;
  return () => {
    const [v, n] = mulberryStep(s);
    s = n;
    return v;
  };
}

/** Holder for an in-state RNG so the whole game state stays plain data. */
export interface RngHolder {
  rng: number;
}

/** Draw from an RNG stored on a plain object (mutates holder.rng). */
export function nextRandom(holder: RngHolder): number {
  const [v, n] = mulberryStep(holder.rng);
  holder.rng = n;
  return v;
}

/** FNV-1a 32-bit string hash. */
export function hashString(input: string): number {
  let h = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 0x01000193);
  }
  return h >>> 0;
}

export interface DailySeed {
  /** Unsigned 32-bit seed. */
  seed: number;
  /** ISO date (UTC) the seed belongs to, e.g. 2026-03-18. */
  date: string;
  /** Short booth label, e.g. D0318-7F3A. */
  label: string;
}

/** Deterministic seed for a calendar day (UTC), shared by every booth cabinet. */
export function dailySeed(date: Date = new Date()): DailySeed {
  const iso = date.toISOString().slice(0, 10);
  const seed = hashString(`SKYLINE9::RELAY-OVERRIDE::${iso}`);
  const label = `D${iso.slice(5, 7)}${iso.slice(8, 10)}-${(seed & 0xffff).toString(16).toUpperCase().padStart(4, '0')}`;
  return { seed, date: iso, label };
}

/** Label for an open-play seed. */
export function openSeedLabel(seed: number): string {
  return `OPEN-${(seed >>> 0).toString(16).toUpperCase().padStart(8, '0').slice(0, 6)}`;
}

/** Fresh non-daily seed. Uses time + Math.random only for seed creation, never in the sim. */
export function freshSeed(): number {
  return (hashString(`${Date.now()}:${Math.random()}`) ^ 0x5bd1e995) >>> 0;
}
