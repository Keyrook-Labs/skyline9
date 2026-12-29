/**
 * 2-Player Pass-and-Play Same-Seed Booth Duel (`v3.1.0`).
 *
 * Player 1 runs 60 seconds on a deterministic seed; their real 1 Hz score trace
 * and 10 Hz flight pose become Player 2's live holographic ghost on the exact
 * same seed. The match verdict broadcasts over BroadcastChannel to the overhead
 * Spectator Wall and Staff Ops console. Pure and DOM-free.
 */
import { formatPoints } from './engine';
import { decodePose, encodePose, scoreTrace, type Ghost } from './ghost';
import { sanitizeTag } from './leaderboard';
import type { PlayMode } from './boothSync';
import type { GameState, Rank } from './types';

export type DuelStage = 'p1_live' | 'handoff' | 'p2_live' | 'decided';
export type DuelWinner = 'p1' | 'p2' | 'tie';

export interface DuelLeg {
  tag: string;
  score: number;
  rank: Rank;
  survived: boolean;
  perfectHold: boolean;
  peakCombo: number;
  accuracy: number;
}

export interface DuelState {
  stage: DuelStage;
  mode: PlayMode;
  seed: number;
  seedLabel: string;
  p1Tag: string;
  p2Tag: string;
  p1: DuelLeg | null;
  /** P1's real 1 Hz score trace + 10 Hz flight pose, raced live by P2. */
  p1Ghost: Ghost | null;
  p2: DuelLeg | null;
}

/** Plain JSON / structured-clone payload broadcast over BroadcastChannel. */
export interface DuelBroadcast {
  stage: DuelStage;
  p1Tag: string;
  p1Score: number | null;
  p1Rank: Rank | null;
  p2Tag: string;
  p2Score: number | null;
  p2Rank: Rank | null;
  winner: DuelWinner | null;
  margin: number;
}

export interface DuelVerdict {
  winner: DuelWinner;
  margin: number;
  headline: string;
  detail: string;
}

export const DEFAULT_P1_TAG = 'P01';
export const DEFAULT_P2_TAG = 'P02';

const DUEL_STAGES: readonly DuelStage[] = ['p1_live', 'handoff', 'p2_live', 'decided'];
const DUEL_WINNERS: readonly DuelWinner[] = ['p1', 'p2', 'tie'];
const RANKS: readonly Rank[] = ['S+', 'S', 'A', 'B', 'C'];

/** `?duel=1` or `?mode=duel` boots or arms a 2-Player Booth Duel. */
export function duelFlag(search: string): boolean {
  const q = new URLSearchParams(search);
  return q.get('duel') === '1' || q.get('mode') === 'duel';
}

/** `?preview=duel` opens a finished 2P Duel verdict preview (never saved to ladder). */
export function duelPreviewFlag(search: string): boolean {
  return new URLSearchParams(search).get('preview') === 'duel';
}

export function cleanDuelTag(raw: unknown, fallback: string): string {
  if (typeof raw !== 'string') return fallback;
  const s = sanitizeTag(raw);
  return s && s.length === 3 ? s : fallback;
}

export function createDuel(opts: {
  mode: PlayMode;
  seed: number;
  seedLabel: string;
  p1Tag?: string;
  p2Tag?: string;
}): DuelState {
  return {
    stage: 'p1_live',
    mode: opts.mode,
    seed: opts.seed >>> 0,
    seedLabel: opts.seedLabel,
    p1Tag: cleanDuelTag(opts.p1Tag, DEFAULT_P1_TAG),
    p2Tag: cleanDuelTag(opts.p2Tag, DEFAULT_P2_TAG),
    p1: null,
    p1Ghost: null,
    p2: null,
  };
}

function legFromRun(run: GameState, tag: string): DuelLeg {
  const r = run.result;
  if (!r) throw new Error('Duel leg requires a finished game state');
  return {
    tag,
    score: r.score,
    rank: r.rank,
    survived: r.survived,
    perfectHold: r.perfectHold,
    peakCombo: r.stats.peakCombo,
    accuracy: r.accuracy,
  };
}

/** Record Player 1's finished run and pack their real 10 Hz flight trace as P2's ghost. */
export function finishP1(duel: DuelState, run: GameState, tag?: string): DuelState {
  if (!run.result) return duel;
  const p1Tag = cleanDuelTag(tag, duel.p1Tag);
  const p1 = legFromRun(run, p1Tag);
  const trace = scoreTrace(run.result.timeline);
  const pose = decodePose(encodePose(run.pose));
  const p1Ghost: Ghost = { tag: p1Tag, trace, ...(pose.length ? { pose } : {}) };
  return { ...duel, stage: 'handoff', p1Tag, p1, p1Ghost, p2: null };
}

/** Update P1's tag if they lock custom initials during the handoff report. */
export function renameP1(duel: DuelState, tag: string): DuelState {
  const p1Tag = cleanDuelTag(tag, duel.p1Tag);
  return {
    ...duel,
    p1Tag,
    p1: duel.p1 ? { ...duel.p1, tag: p1Tag } : null,
    p1Ghost: duel.p1Ghost ? { ...duel.p1Ghost, tag: p1Tag } : null,
  };
}

/** Transition from P1 handoff into P2 live play on the exact same seed. */
export function startP2(duel: DuelState): DuelState {
  if (duel.stage !== 'handoff' || !duel.p1) return duel;
  return { ...duel, stage: 'p2_live' };
}

/** Record Player 2's finished run and decide the duel. */
export function finishP2(duel: DuelState, run: GameState, tag?: string): DuelState {
  if (!run.result || !duel.p1) return duel;
  const p2Tag = cleanDuelTag(tag, duel.p2Tag);
  const p2 = legFromRun(run, p2Tag);
  return { ...duel, stage: 'decided', p2Tag, p2 };
}

/** Update P2's tag if they lock custom initials on the duel verdict report. */
export function renameP2(duel: DuelState, tag: string): DuelState {
  const p2Tag = cleanDuelTag(tag, duel.p2Tag);
  return {
    ...duel,
    p2Tag,
    p2: duel.p2 ? { ...duel.p2, tag: p2Tag } : null,
  };
}

/** Final winner and margin once both players have finished. */
export function duelVerdict(duel: DuelState): DuelVerdict | null {
  if (!duel.p1 || !duel.p2) return null;
  const diff = duel.p2.score - duel.p1.score;
  const margin = Math.abs(diff);
  if (diff > 0) {
    return {
      winner: 'p2',
      margin,
      headline: `${duel.p2Tag} TAKES THE DUEL`,
      detail: `+${formatPoints(margin)} OVER ${duel.p1Tag} · SAME SEED`,
    };
  }
  if (diff < 0) {
    return {
      winner: 'p1',
      margin,
      headline: `${duel.p1Tag} HOLDS THE CROWN`,
      detail: `+${formatPoints(margin)} OVER ${duel.p2Tag} · SAME SEED`,
    };
  }
  return {
    winner: 'tie',
    margin: 0,
    headline: 'DEAD HEAT · EXACT TIE',
    detail: `${formatPoints(duel.p1.score)} EACH · SAME SEED`,
  };
}

export function toDuelBroadcast(duel: DuelState | null): DuelBroadcast | null {
  if (!duel) return null;
  const verdict = duel.stage === 'decided' ? duelVerdict(duel) : null;
  return {
    stage: duel.stage,
    p1Tag: duel.p1Tag,
    p1Score: duel.p1?.score ?? null,
    p1Rank: duel.p1?.rank ?? null,
    p2Tag: duel.p2Tag,
    p2Score: duel.p2?.score ?? null,
    p2Rank: duel.p2?.rank ?? null,
    winner: verdict?.winner ?? null,
    margin: verdict?.margin ?? 0,
  };
}

export function parseDuelBroadcast(raw: unknown): DuelBroadcast | null {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) return null;
  const v = raw as Record<string, unknown>;
  if (!DUEL_STAGES.includes(v.stage as DuelStage)) return null;
  if (typeof v.p1Tag !== 'string' || sanitizeTag(v.p1Tag) !== v.p1Tag || v.p1Tag.length !== 3) return null;
  if (typeof v.p2Tag !== 'string' || sanitizeTag(v.p2Tag) !== v.p2Tag || v.p2Tag.length !== 3) return null;
  const p1Score = v.p1Score === null ? null : typeof v.p1Score === 'number' && Number.isFinite(v.p1Score) && v.p1Score >= 0 ? Math.round(v.p1Score) : undefined;
  const p2Score = v.p2Score === null ? null : typeof v.p2Score === 'number' && Number.isFinite(v.p2Score) && v.p2Score >= 0 ? Math.round(v.p2Score) : undefined;
  if (p1Score === undefined || p2Score === undefined) return null;
  const p1Rank = v.p1Rank === null ? null : RANKS.includes(v.p1Rank as Rank) ? (v.p1Rank as Rank) : undefined;
  const p2Rank = v.p2Rank === null ? null : RANKS.includes(v.p2Rank as Rank) ? (v.p2Rank as Rank) : undefined;
  if (p1Rank === undefined || p2Rank === undefined) return null;
  const winner = v.winner === null ? null : DUEL_WINNERS.includes(v.winner as DuelWinner) ? (v.winner as DuelWinner) : undefined;
  if (winner === undefined) return null;
  if (typeof v.margin !== 'number' || !Number.isFinite(v.margin) || v.margin < 0) return null;
  return {
    stage: v.stage as DuelStage,
    p1Tag: v.p1Tag,
    p1Score,
    p1Rank,
    p2Tag: v.p2Tag,
    p2Score,
    p2Rank,
    winner,
    margin: Math.round(v.margin),
  };
}
