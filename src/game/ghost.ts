/**
 * Ghost pace: a 1 Hz score trace per ladder run, and the live split against the
 * booth #1 run on the same event and seed. Pure and DOM-free.
 */
import { formatPoints } from './engine';
import type { GameState, RunMode, TelemetrySample } from './types';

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
export function splitDelta(trace: ReadonlyArray<number> | null | undefined, second: number, score: number): Split {
  if (!trace?.length) return { status: 'no-trace', delta: 0, text: 'RANK PACE' };
  const at = Math.max(0, Math.min(trace.length - 1, Math.floor(second + 1e-6)));
  const delta = Math.round(score) - trace[at];
  const status: SplitStatus = delta > 0 ? 'ahead' : delta < 0 ? 'behind' : 'tied';
  const sign = delta > 0 ? '+' : delta < 0 ? '\u2212' : '\u00b1';
  return { status, delta, text: `${sign}${formatPoints(Math.abs(delta))} vs #1` };
}

/**
 * The split for the run on screen. Both scores are read at the last whole
 * second, so an identical replay shows ±0 throughout. A finished run is read at
 * second 60: final score against final score.
 */
export function liveSplit(s: GameState, trace: ReadonlyArray<number> | null | undefined): Split {
  const sample = s.telemetry[s.telemetry.length - 1];
  return splitDelta(trace, s.phase === 'over' ? TRACE_MAX - 1 : sample.t, sample.score);
}

export interface Ghost {
  tag: string;
  trace: number[];
}

/**
 * The run to race: the ladder's #1, when it has a trace. Open Play shares one
 * ladder across random seeds, so it never races a ghost.
 */
export function ghostFor(board: ReadonlyArray<{ tag: string; trace?: number[] }>, mode: RunMode): Ghost | null {
  const top = board[0];
  return (mode === 'daily' || mode === 'challenge') && top?.trace ? { tag: top.tag, trace: top.trace } : null;
}
