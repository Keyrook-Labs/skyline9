/**
 * 60-second Match Telemetry sparkline geometry. Pure: the Match Report SVG and
 * the 1200×630 PNG score card both draw from the same projected points.
 */
import type { TelemetryEvent, TelemetrySample } from './types';

export interface SparkPoint {
  x: number;
  y: number;
}

export interface SparkTick {
  x: number;
  kind: TelemetryEvent;
  /** How many times this event happened in that second. */
  count: number;
}

export interface Sparkline {
  /** Mean relay integrity, one point per sample. */
  relay: SparkPoint[];
  /** Weakest relay integrity, one point per sample. */
  minRelay: SparkPoint[];
  /** Stepped peak combo multiplier (×1..×4) per second. */
  mult: SparkPoint[];
  ticks: SparkTick[];
  /** Vertical guide x positions for the act boundaries at 20 s and 45 s. */
  acts: number[];
  /** x of the last sample (shorter than `w` when the run ended early). */
  endX: number;
}

/** Render order and colour key for event ticks (lanes from the top edge down). */
export const TICK_KINDS: readonly TelemetryEvent[] = ['lockBreak', 'shieldCrack', 'jamCut', 'breach'];

const r1 = (v: number) => Math.round(v * 10) / 10;

/** Event tick lanes along the top edge: lane i spans y = 2 + i·4 .. +3. */
export const TICK_BAND = 14;
export const tickLaneY = (lane: number): number => 2 + lane * 4;

/**
 * Project a telemetry trace into a `w`×`h` box. Integrity maps 0..100 to
 * bottom..top; the multiplier maps ×1..×4 to bottom..top. `pad` keeps 2px
 * strokes inside the box; `band` reserves a strip at the top for event ticks
 * so they never sit on top of the curves.
 */
export function sparkline(samples: readonly TelemetrySample[], w: number, h: number, duration = 60, pad = 2, band = 0): Sparkline {
  const X = (t: number) => r1(Math.max(0, Math.min(1, t / duration)) * w);
  const top = band + pad;
  const inner = h - top - pad;
  const yRelay = (v: number) => r1(top + (1 - Math.max(0, Math.min(100, v)) / 100) * inner);
  const yMult = (m: number) => r1(top + (1 - (Math.max(1, Math.min(4, m)) - 1) / 3) * inner);

  const relay = samples.map((s) => ({ x: X(s.t), y: yRelay(s.avgRelay) }));
  const minRelay = samples.map((s) => ({ x: X(s.t), y: yRelay(s.minRelay) }));
  const mult: SparkPoint[] = samples.length ? [{ x: X(samples[0].t), y: yMult(1) }] : [];
  const ticks: SparkTick[] = [];
  for (let i = 1; i < samples.length; i++) {
    const a = X(samples[i - 1].t);
    const b = X(samples[i].t);
    const y = yMult(samples[i].mult);
    mult.push({ x: a, y }, { x: b, y });
    const mid = r1((a + b) / 2);
    for (const kind of TICK_KINDS) {
      const count = samples[i].events.filter((e) => e === kind).length;
      if (count) ticks.push({ x: mid, kind, count });
    }
  }
  return {
    relay,
    minRelay,
    mult,
    ticks,
    acts: [X(20), X(45)],
    endX: samples.length ? X(samples[samples.length - 1].t) : 0,
  };
}

/** SVG path data for a polyline. */
export const toPath = (pts: readonly SparkPoint[]): string =>
  pts.map((p, i) => `${i ? 'L' : 'M'}${p.x} ${p.y}`).join(' ');

/** Totals per event kind across the trace (for legends and the card). */
export function eventTotals(samples: readonly TelemetrySample[]): Record<TelemetryEvent, number> {
  const out: Record<TelemetryEvent, number> = { lockBreak: 0, shieldCrack: 0, jamCut: 0, breach: 0 };
  for (const s of samples) for (const e of s.events) out[e] += 1;
  return out;
}
