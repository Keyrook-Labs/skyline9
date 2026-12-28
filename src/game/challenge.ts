/**
 * Head-to-head challenge seeds: `?seed=C9-GDC27` replays one 60-second wave
 * layout on any cabinet. Pure and DOM-free, so the mapping and the share links
 * are unit-tested.
 */
import { hashString } from './prng';

export const SEED_CODE_MAX = 16;

/** Codes minted for Daily Seed and Open Play runs carry the raw 32-bit seed, so their links replay exactly. */
const RUN_CODE = /^RUN-([0-9A-F]{8})$/;

/**
 * `?seed=` value → safe `[A-Z0-9-]` code of at most 16 characters; everything
 * else is dropped. Returns null when no letter or digit survives.
 */
export function sanitizeSeedCode(raw: string | null | undefined): string | null {
  // filter before upper-casing, so non-ASCII letters can't fold into ASCII ones
  const clean = (raw ?? '')
    .replace(/[^A-Za-z0-9-]/g, '')
    .toUpperCase()
    .slice(0, SEED_CODE_MAX);
  return /[A-Z0-9]/.test(clean) ? clean : null;
}

export interface ChallengeSeed {
  code: string;
  /** Unsigned 32-bit PRNG seed. */
  seed: number;
}

/** Deterministic seed for a raw `?seed=` value, or null when the value is unusable. */
export function challengeSeed(raw: string | null | undefined): ChallengeSeed | null {
  const code = sanitizeSeedCode(raw);
  if (!code) return null;
  const run = RUN_CODE.exec(code);
  return { code, seed: run ? parseInt(run[1], 16) >>> 0 : hashString(`SKYLINE9::CHALLENGE::${code}`) };
}

/** Code that replays a numeric seed, for runs that were not started from a `?seed=` link. */
export const runCode = (seed: number): string => `RUN-${(seed >>> 0).toString(16).toUpperCase().padStart(8, '0')}`;

/** Leaderboard partition for a code. The colon can't appear in a Daily or Open Play partition. */
export const challengePartition = (code: string): string => `SEED:${code}`;

/**
 * Replayable `?seed=…&event=…` link to the current page. `booth` adds `booth=1`
 * for setting up another cabinet; a null code leaves it on the Daily Seed. Other
 * query hooks (`?qa`, `?warm`, `?preview`) and the hash are dropped.
 */
export function challengeUrl(pageUrl: string, code: string | null, event: string | null, { booth = false } = {}): string {
  const url = new URL(pageUrl);
  const query = new URLSearchParams();
  if (code) query.set('seed', code);
  if (event) query.set('event', event);
  if (booth) query.set('booth', '1');
  url.search = query.toString();
  url.hash = '';
  return url.toString();
}
