/**
 * The Spectator Wall's one-tab demo (`?screen=spectator&demo=1`, or while no
 * kiosk is connected): the real engine flown by the deterministic autopilot,
 * racing a champion on the booth's seed. Nothing here touches storage, so demo
 * runs never reach the event ladder. Pure and DOM-free.
 */
import { boothSnapshot, emptyFeed, homeModeFor, homeSeed, pushFeed, recordFeed, type BoothConfig, type BoothSnapshot, type Feed } from './boothSync';
import { challengeSeed } from './challenge';
import { DT, botInput, createGame, makeConfig, simulate, step } from './engine';
import { ghostFor, scoreTrace, type Ghost } from './ghost';
import { sortEntries, type BoardEntry } from './leaderboard';
import type { DailySeed } from './prng';
import type { GameConfig, GameState, InputFrame } from './types';

/** Match seconds flown before the first frame, so the wall opens on a live fight. */
export const DEMO_WARM = 24;
/** Seconds the finished demo run stays up before the loop restarts. */
export const DEMO_HOLD = 8;
export const DEMO_TAGS = ['C9X', 'NOV', 'ACE'] as const;

/** The autopilot, holding fire for `off` of every `every` seconds between `from` and `to`. */
const holding =
  (from: number, to: number, every: number, off: number) =>
  (s: GameState): InputFrame => {
    const input = botInput(s);
    if (s.t >= from && s.t < to && s.t % every < off) input.fire = false;
    return input;
  };

/** The pilot the wall follows: it falls behind the champion early and fights back late. */
export const demoPilot = holding(10, 22, 2, 1.1);
const DEMO_FIELD = [holding(30, 60, 3, 1.4), holding(20, 60, 2, 1.1), holding(0, 60, 3, 1.5)];

/** Stand-in ladder for an empty booth: autopilot runs on the same waves, best first, tagged in order. */
export function demoLadder(config: GameConfig, partition: string): BoardEntry[] {
  const runs = DEMO_FIELD.map((policy, i) => {
    const r = simulate(config, policy).result!;
    return { tag: '', score: r.score, rank: r.rank, partition, peakCombo: r.stats.peakCombo, accuracy: r.accuracy, at: i, trace: scoreTrace(r.timeline) };
  });
  return sortEntries(runs).map((e, i) => ({ ...e, tag: DEMO_TAGS[i] }));
}

export interface Demo {
  config: BoothConfig;
  daily: DailySeed;
  match: GameConfig;
  game: GameState;
  ghost: Ghost | null;
  ladder: BoardEntry[];
  /** The ladder rows are autopilot stand-ins, not booth players. */
  standIn: boolean;
  feed: Feed;
  acc: number;
  held: number;
}

function dropIn(demo: Demo): void {
  demo.game = createGame(demo.match);
  demo.feed.items.length = 0;
  pushFeed(demo.feed, 0, `DROP IN \u00b7 ${demo.match.seedLabel}`, 'chalk');
  demo.acc = 0;
  demo.held = 0;
}

function tick(demo: Demo): void {
  step(demo.game, demoPilot(demo.game));
  recordFeed(demo.feed, demo.game.events, demo.game.t);
}

/** `booth` is this browser's real ladder for the seed; it replaces the stand-ins when it has runs. */
export function createDemo(config: BoothConfig, daily: DailySeed, booth: BoardEntry[], warm = DEMO_WARM): Demo {
  const mode = homeModeFor(config);
  const home = homeSeed(config, daily);
  const match = makeConfig({ seed: challengeSeed(config.seed)?.seed ?? daily.seed, seedLabel: home.label, mode });
  const standIn = booth.length === 0;
  const ladder = standIn ? demoLadder(match, 'DEMO') : booth;
  const demo: Demo = { config, daily, match, game: createGame(match), ghost: ghostFor(ladder, mode), ladder, standIn, feed: emptyFeed(), acc: 0, held: 0 };
  dropIn(demo);
  for (let i = 0; i < Math.round(warm / DT) && demo.game.phase === 'playing'; i++) tick(demo);
  return demo;
}

/** Fly the demo forward in real time; a finished run holds its report, then restarts. */
export function advanceDemo(demo: Demo, seconds: number): void {
  if (demo.game.phase === 'over') {
    demo.held += seconds;
    if (demo.held >= DEMO_HOLD) dropIn(demo);
    return;
  }
  demo.acc += seconds;
  while (demo.acc >= DT && demo.game.phase === 'playing') {
    demo.acc -= DT;
    tick(demo);
  }
}

export function demoSnapshot(demo: Demo): BoothSnapshot {
  return boothSnapshot({
    game: demo.game,
    screen: demo.game.phase === 'over' ? 'results' : 'playing',
    mode: homeModeFor(demo.config),
    config: demo.config,
    pending: false,
    daily: demo.daily,
    ghost: demo.ghost,
    ladder: demo.ladder,
    feed: demo.feed.items,
    autopilot: true,
  });
}
