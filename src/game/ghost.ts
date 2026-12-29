/**
 * The booth #1 run on the same event and seed, raced two ways: a 1 Hz score
 * trace gives the live split, and a 10 Hz flight trace flies its ghost drone in
 * the arena. Pure and DOM-free.
 */
import { WORLD, angleDiff, clamp, lerp } from './arena';
import { POSE_HZ, POSE_MAX, formatPoints } from './engine';
import type { GameState, PoseAction, PoseSample, RunMode, TelemetrySample } from './types';

/** Longest trace: one score for each whole second from t = 0 through t = 60. */
export const TRACE_MAX = 61;

/**
 * Score at each whole second, index = t. An overrun's fractional closing sample
 * lands on the next whole second, and that final score holds from there.
 */
export function scoreTrace(timeline: ReadonlyArray<TelemetrySample>): number[] {
  const out: number[] = [];
  for (const s of timeline) {
    const t = Math.ceil(s.t - 1e-6);
    if (t < TRACE_MAX) out[t] = Math.max(0, Math.round(s.score));
  }
  return out;
}

/** Stored traces are untrusted: 1..61 finite, non-negative numbers (rounded), or nothing. */
export function sanitizeTrace(raw: unknown): number[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > TRACE_MAX) return undefined;
  const valid = raw.every((v: unknown) => typeof v === 'number' && Number.isFinite(v) && v >= 0);
  return valid ? (raw as number[]).map((v) => Math.round(v)) : undefined;
}

export type SplitStatus = 'ahead' | 'behind' | 'tied' | 'no-trace';

export interface Split {
  status: SplitStatus;
  /** Your score minus the #1 run's at the same second (0 without a trace). */
  delta: number;
  /** `+1,420 vs #1`, `−680 vs #1`, `±0 vs #1`, or `RANK PACE` without a trace. */
  text: string;
}

/** The split at whole second `second`. A trace that ended early holds its final score. */
export function splitDelta(trace: ReadonlyArray<number> | null | undefined, second: number, score: number, rivalLabel = '#1'): Split {
  if (!trace?.length) return { status: 'no-trace', delta: 0, text: 'RANK PACE' };
  const at = Math.max(0, Math.min(trace.length - 1, Math.floor(second + 1e-6)));
  const delta = Math.round(score) - trace[at];
  const status: SplitStatus = delta > 0 ? 'ahead' : delta < 0 ? 'behind' : 'tied';
  const sign = delta > 0 ? '+' : delta < 0 ? '\u2212' : '\u00b1';
  return { status, delta, text: `${sign}${formatPoints(Math.abs(delta))} vs ${rivalLabel}` };
}

/**
 * The split for the run on screen. Both scores are read at the last whole
 * second, so an identical replay shows ±0 throughout. A finished run is read at
 * second 60: final score against final score.
 */
export function liveSplit(s: GameState, trace: ReadonlyArray<number> | null | undefined, rivalLabel = '#1'): Split {
  const sample = s.telemetry[s.telemetry.length - 1];
  return splitDelta(trace, s.phase === 'over' ? TRACE_MAX - 1 : sample.t, sample.score, rivalLabel);
}

export interface Ghost {
  tag: string;
  trace: number[];
  /** The #1 run's flight, decoded once at drop-in. Absent for runs saved before v2.9. */
  pose?: PoseSample[];
}

/**
 * The run to race: the ladder's #1, when it has a trace. Open Play shares one
 * ladder across random seeds, so it never races a ghost.
 */
export function ghostFor(board: ReadonlyArray<{ tag: string; trace?: number[]; pose?: string }>, mode: RunMode): Ghost | null {
  const top = board[0];
  if ((mode !== 'daily' && mode !== 'challenge') || !top?.trace) return null;
  const pose = decodePose(top.pose);
  return { tag: top.tag, trace: top.trace, ...(pose.length ? { pose } : {}) };
}

// ------------------------------------------------------------ flight trace

/** base64url, so a stored flight is plain JSON with nothing to escape. */
const DIGITS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Format tag at the head of a stored flight. */
const POSE_TAG = '1.';
const POSE_SHAPE = /^1\.(?:[A-Za-z0-9_-]{4})+$/;
/** Longest stored flight: the tag, then 4 characters for each of 601 samples. */
export const POSE_CHARS_MAX = POSE_TAG.length + 4 * POSE_MAX;
/** Quantisation: x in 9 bits (2.5 px steps), y in 8 (2.8 px), aim in 5 (11.25°). */
const X_STEPS = 511;
const Y_STEPS = 255;
const AIM_STEPS = 32;

/** Pack a flight into one string, 24 bits a sample: x 9, y 8, aim 5, action 2. A 60 s run is 2.4 KB. */
export function encodePose(samples: ReadonlyArray<PoseSample>): string {
  let out = POSE_TAG;
  for (const p of samples.slice(0, POSE_MAX)) {
    const x = Math.round(clamp(p.x / WORLD.w, 0, 1) * X_STEPS);
    const y = Math.round(clamp(p.y / WORLD.h, 0, 1) * Y_STEPS);
    const turns = p.aim / (2 * Math.PI);
    const aim = Math.round((turns - Math.floor(turns)) * AIM_STEPS) % AIM_STEPS;
    const bits = (x << 15) | (y << 7) | (aim << 2) | p.action;
    out += DIGITS[bits >> 18] + DIGITS[(bits >> 12) & 63] + DIGITS[(bits >> 6) & 63] + DIGITS[bits & 63];
  }
  return out;
}

/** Stored flights are untrusted: the format tag and 1..601 whole base64url samples, or nothing. */
export function sanitizePose(raw: unknown): string | undefined {
  // length first, so an oversized value is never scanned
  return typeof raw === 'string' && raw.length <= POSE_CHARS_MAX && POSE_SHAPE.test(raw) ? raw : undefined;
}

/** Unpack a stored flight; empty if it fails validation. Every 24-bit group lands inside the arena. */
export function decodePose(raw: unknown): PoseSample[] {
  const pose = sanitizePose(raw);
  if (!pose) return [];
  const out: PoseSample[] = [];
  for (let i = POSE_TAG.length; i < pose.length; i += 4) {
    let bits = 0;
    for (let j = 0; j < 4; j++) bits = (bits << 6) | DIGITS.indexOf(pose[i + j]);
    out.push({
      x: ((bits >> 15) / X_STEPS) * WORLD.w,
      y: (((bits >> 7) & 255) / Y_STEPS) * WORLD.h,
      // wrapped to (−π, π], like atan2
      aim: angleDiff(0, (((bits >> 2) & 31) / AIM_STEPS) * 2 * Math.PI),
      action: (bits & 3) as PoseAction,
    });
  }
  return out;
}

/**
 * Where the ghost is at match time `t`: position linear and aim along the
 * shortest arc between the two samples around it, held at either end.
 */
export function poseAt(samples: ReadonlyArray<PoseSample>, t: number): Omit<PoseSample, 'action'> | null {
  if (!samples.length) return null;
  const last = samples.length - 1;
  const at = t > 0 ? Math.min(t * POSE_HZ, last) : 0;
  const i = Math.floor(at);
  const a = samples[i];
  const b = samples[Math.min(last, i + 1)];
  const k = at - i;
  return { x: lerp(a.x, b.x, k), y: lerp(a.y, b.y, k), aim: a.aim + angleDiff(a.aim, b.aim) * k };
}

/** Seconds since the ghost last did `action`, looking back `within` seconds from `t`; null if it didn't. */
export function sinceAction(samples: ReadonlyArray<PoseSample>, t: number, action: PoseAction, within: number): number | null {
  // sample i closes the window ((i − 1) / 10, i / 10]
  for (let i = Math.min(samples.length - 1, Math.ceil(t * POSE_HZ - 1e-6)); i > 0; i--) {
    const age = t - (i - 1) / POSE_HZ;
    if (age > within + 1e-9) break;
    if (samples[i].action === action) return Math.max(0, age);
  }
  return null;
}
