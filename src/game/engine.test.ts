import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NAV_NODES,
  WALLS,
  lineOfSight,
  pushOutOfRect,
  raycast,
  segmentCircleT,
  segmentRectT,
  smokeOccludes,
  steerPoint,
  wallsClear,
} from './arena';
import { ArcadeAudio, lockBreakFreq, tierRootFreq } from './audio';
import {
  SEED_CODE_MAX,
  challengePartition,
  challengeSeed,
  challengeUrl,
  runCode,
  sanitizeSeedCode,
} from './challenge';
import {
  ACT_STINGERS,
  DT,
  KILL_POINTS,
  TUNING,
  botInput,
  buildCoreTimes,
  buildSchedule,
  comboMultiplier,
  createGame,
  idleInput,
  makeConfig,
  paceTarget,
  rankFor,
  simulate,
  spawnEnemy,
  step,
} from './engine';
import {
  PAD_AIM_REACH,
  PAD_BUTTON,
  PAD_DEADZONE,
  padAimPoint,
  padStep,
  pickPad,
  radialDeadzone,
  readPad,
  releasedButtons,
  type PadLike,
} from './gamepad';
import {
  BOARD_SIZE,
  DEFAULT_EVENT_LABEL,
  EVENT_LABEL_MAX,
  OPEN_PARTITION,
  loadBoard,
  memoryStore,
  projectedPosition,
  rivalsFor,
  sanitizeEventLabel,
  sanitizeTag,
  saveEntry,
  sortEntries,
  type BoardEntry,
} from './leaderboard';
import { dailySeed, hashString, mulberry32 } from './prng';
import { CALLOUT_CAP, CALLOUT_LIFE, PALETTE, pushCallout, reticleHud, type Callout } from './renderer';
import { CARD_H, CARD_SAFE, CARD_SPARK, CARD_W, buildCardModel, drawScorecard, type CardContext } from './scorecard';
import { TICK_BAND, eventTotals, readoutAt, sampleAt, sparkline, tickLaneY, toPath } from './telemetry';
import type { Act, GameEvent, GameState, InputFrame, MatchResult, TelemetrySample, Vec } from './types';

const cfg = (seed = 1234) => makeConfig({ seed, seedLabel: 'TEST', mode: 'open' });
/** A quiet arena: no scheduled waves or cores, so each test controls every hostile. */
const quiet = (seed = 1234): GameState => createGame(cfg(seed), { schedule: [], coreTimes: [] });
const aimAt = (_s: GameState, p: Vec, extra: Partial<InputFrame> = {}): InputFrame => ({
  ...idleInput(),
  aimX: p.x,
  aimY: p.y,
  ...extra,
});
const run = (s: GameState, frames: number, input: (s: GameState) => InputFrame = () => idleInput()) => {
  for (let i = 0; i < frames && s.phase === 'playing'; i++) step(s, input(s));
};

// ------------------------------------------------------------------ PRNG

describe('prng', () => {
  it('mulberry32 is deterministic for a seed', () => {
    const a = mulberry32(42);
    const b = mulberry32(42);
    const seqA = Array.from({ length: 50 }, a);
    const seqB = Array.from({ length: 50 }, b);
    expect(seqA).toEqual(seqB);
    expect(seqA.every((v) => v >= 0 && v < 1)).toBe(true);
  });

  it('different seeds diverge', () => {
    const a = Array.from({ length: 8 }, mulberry32(1));
    const b = Array.from({ length: 8 }, mulberry32(2));
    expect(a).not.toEqual(b);
  });

  it('daily seed is stable per UTC date and changes across days', () => {
    const d1 = dailySeed(new Date('2026-03-18T09:00:00Z'));
    const d1b = dailySeed(new Date('2026-03-18T23:59:00Z'));
    const d2 = dailySeed(new Date('2026-03-19T09:00:00Z'));
    expect(d1.seed).toBe(d1b.seed);
    expect(d1.seed).not.toBe(d2.seed);
    expect(d1.label).toMatch(/^D0318-[0-9A-F]{4}$/);
    expect(hashString('abc')).toBe(hashString('abc'));
  });

  it('wave schedule is identical for the same seed and covers every archetype', () => {
    const a = buildSchedule(777);
    const b = buildSchedule(777);
    expect(a).toEqual(b);
    expect(buildSchedule(778)).not.toEqual(a);
    const kinds = new Set(a.map((e) => e.kind));
    expect([...kinds].sort()).toEqual(['breacher', 'jammer', 'rusher', 'sniper']);
    for (let i = 1; i < a.length; i++) expect(a[i].t).toBeGreaterThanOrEqual(a[i - 1].t);
    expect(a[a.length - 1].t).toBeLessThan(60);
    // tempo escalates: Clutch Overtime is denser than Opening Contact
    const rate = (lo: number, hi: number) => a.filter((e) => e.t >= lo && e.t < hi).length / (hi - lo);
    expect(rate(45, 60)).toBeGreaterThan(rate(0, 20));
  });
});

// -------------------------------------------------------------- geometry

describe('arena line-of-sight math', () => {
  const wall = { x: 100, y: 100, w: 20, h: 100 };

  it('segment vs rect: hit, miss, and start-inside', () => {
    expect(segmentRectT({ x: 0, y: 150 }, { x: 200, y: 150 }, wall)).toBeCloseTo(0.5, 5);
    expect(segmentRectT({ x: 0, y: 50 }, { x: 200, y: 50 }, wall)).toBeNull();
    expect(segmentRectT({ x: 110, y: 150 }, { x: 300, y: 150 }, wall)).toBe(0);
    expect(segmentRectT({ x: 0, y: 150 }, { x: 90, y: 150 }, wall)).toBeNull();
  });

  it('walls block line of sight; open floor does not', () => {
    const w = WALLS[0];
    const left = { x: w.x - 60, y: w.y + w.h / 2 };
    const right = { x: w.x + w.w + 60, y: w.y + w.h / 2 };
    expect(wallsClear(left, right)).toBe(false);
    expect(lineOfSight(left, right)).toBe(false);
    expect(lineOfSight({ x: 640, y: 250 }, { x: 640, y: 380 })).toBe(true);
  });

  it('segment vs circle: entry parameter, tangent miss, behind miss', () => {
    const c = { x: 100, y: 0 };
    expect(segmentCircleT({ x: 0, y: 0 }, { x: 200, y: 0 }, c, 20)).toBeCloseTo(0.4, 5);
    expect(segmentCircleT({ x: 0, y: 30 }, { x: 200, y: 30 }, c, 20)).toBeNull();
    expect(segmentCircleT({ x: 200, y: 0 }, { x: 300, y: 0 }, c, 20)).toBeNull();
    expect(segmentCircleT({ x: 100, y: 5 }, { x: 300, y: 0 }, c, 20)).toBe(0);
  });

  it('smoke circles occlude sightlines that pass through them only', () => {
    const smokes = [{ pos: { x: 300, y: 300 }, r: 60 }];
    expect(smokeOccludes({ x: 100, y: 300 }, { x: 500, y: 300 }, smokes)).toBe(true);
    expect(smokeOccludes({ x: 100, y: 200 }, { x: 500, y: 200 }, smokes)).toBe(false);
    expect(lineOfSight({ x: 640, y: 160 }, { x: 640, y: 400 }, { smokes: [{ pos: { x: 640, y: 280 }, r: 50 }] })).toBe(false);
  });

  it('railshot raycast stops at the first wall and circles are pushed out of walls', () => {
    const w = WALLS[0];
    const hit = raycast({ x: w.x - 100, y: w.y + 20 }, 0);
    expect(hit.x).toBeCloseTo(w.x, 3);
    const p = { x: w.x + 2, y: w.y + 50 };
    expect(pushOutOfRect(p, 12, w)).toBe(true);
    expect(p.x).toBeLessThanOrEqual(w.x - 12 + 1e-6);
  });

  it('navigation steers around a wall instead of through it', () => {
    expect(NAV_NODES.length).toBeGreaterThan(8);
    const w = WALLS[0];
    const from = { x: w.x - 60, y: w.y + w.h / 2 };
    const to = { x: w.x + w.w + 60, y: w.y + w.h / 2 };
    const via = steerPoint(from, to, 12);
    expect(via).not.toEqual(to);
    expect(wallsClear(from, via)).toBe(true);
  });
});

// ------------------------------------------------------------- mechanics

describe('sniper locks and smoke veil', () => {
  const sniperAt = (s: GameState, pos: Vec) => {
    const e = spawnEnemy(s, 'sniper', pos, { perch: { ...pos }, sniperCd: 0 });
    return e;
  };

  it('sniper locks onto an exposed player and fires after 1.3s, suppressing and breaking combo', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    const sn = sniperAt(s, { x: 640, y: 640 });
    s.combo = 7;
    s.multiplier = 2;
    s.comboTimer = 99;
    run(s, 10);
    expect(sn.lockTarget).toBe('player');
    expect(sn.lock).toBeGreaterThan(0);
    run(s, 80);
    expect(s.stats.playerHits).toBe(1);
    expect(s.player.suppressed).toBeGreaterThan(0);
    expect(s.combo).toBe(0);
  });

  it('smoke veil instantly breaks an in-progress lock and confuses the sniper', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    const sn = sniperAt(s, { x: 640, y: 660 });
    run(s, 30);
    expect(sn.lock).toBeGreaterThan(0.2);
    step(s, aimAt(s, { x: 640, y: 580 }, { smoke: true }));
    expect(s.stats.locksBroken).toBe(1);
    expect(sn.lockTarget).toBeNull();
    expect(sn.confused).toBeGreaterThan(0);
    expect(s.events.some((e) => e.type === 'lockBroken')).toBe(true);
    expect(s.player.smokeCd).toBeCloseTo(TUNING.smokeCooldown, 1);
    expect(s.score).toBe(TUNING.lockBreakBonus);
    const ev = s.events.find((e) => e.type === 'lockBroken');
    expect(ev && ev.type === 'lockBroken' && ev.points).toBe(250);
    run(s, 100);
    expect(s.stats.playerHits).toBe(0);
  });

  it('smoke cooldown gates a second veil', () => {
    const s = quiet();
    step(s, aimAt(s, { x: 640, y: 400 }, { smoke: true }));
    step(s, aimAt(s, { x: 600, y: 400 }, { smoke: true }));
    expect(s.smokes.length).toBe(1);
  });
});

describe('shield breachers and arc flash', () => {
  it('front shield deflects a standard railshot', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    // breacher south of the player, facing north (toward the player)
    const b = spawnEnemy(s, 'breacher', { x: 640, y: 640 }, { facing: -Math.PI / 2 });
    step(s, aimAt(s, b.pos, { fire: true }));
    expect(b.hp).toBe(b.maxHp);
    expect(s.events.some((e) => e.type === 'deflect')).toBe(true);
  });

  it('flanking shot damages a shielded breacher', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    const b = spawnEnemy(s, 'breacher', { x: 640, y: 640 }, { facing: Math.PI / 2 }); // facing away
    step(s, aimAt(s, b.pos, { fire: true }));
    expect(b.hp).toBe(b.maxHp - 1);
  });

  it('flash pulse cracks the shield, stuns, and exposes for 2x crit', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    const b = spawnEnemy(s, 'breacher', { x: 640, y: 640 }, { facing: -Math.PI / 2 });
    step(s, aimAt(s, b.pos, { flash: true }));
    expect(b.shield).toBe(false);
    expect(b.stun).toBeGreaterThan(0);
    expect(b.exposed).toBeGreaterThan(0);
    expect(s.stats.breachersCracked).toBe(1);
    step(s, aimAt(s, b.pos, { fire: true }));
    expect(b.hp).toBe(b.maxHp - 2);
    const hit = s.events.find((e) => e.type === 'hit');
    expect(hit && hit.type === 'hit' && hit.crit).toBe(true);
  });

  it('flash respects its cone and walls', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 380 };
    const behind = spawnEnemy(s, 'rusher', { x: 640, y: 250 });
    step(s, aimAt(s, { x: 640, y: 600 }, { flash: true }));
    expect(behind.stun).toBe(0);
  });

  it('EMP jammer drains its relay while channeling and flash cancels the channel', () => {
    const s = quiet();
    const relay = s.relays[1];
    const j = spawnEnemy(s, 'jammer', { x: relay.pos.x + 150, y: relay.pos.y });
    run(s, 120);
    expect(j.channeling).toBe(true);
    const before = relay.integrity;
    run(s, 60);
    expect(relay.integrity).toBeLessThan(before - 3);
    s.player.pos = { x: j.pos.x - 120, y: j.pos.y + 30 };
    step(s, aimAt(s, j.pos, { flash: true }));
    expect(j.channeling).toBe(false);
    expect(s.stats.jammersCancelled).toBe(1);
    expect(s.score).toBe(TUNING.jamCutBonus);
    const cut = s.events.find((e) => e.type === 'jamCancel');
    expect(cut && cut.type === 'jamCancel' && cut.points).toBe(200);
    const stunned = relay.integrity;
    run(s, 30);
    expect(relay.integrity).toBe(stunned);
  });
});

describe('scoring, combo and overdrive', () => {
  it('combo multiplier tiers', () => {
    expect([0, 4, 5, 9, 10, 19, 20, 50].map(comboMultiplier)).toEqual([1, 1, 2, 2, 3, 3, 4, 4]);
  });

  it('kills award base points times the multiplier', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    s.combo = 9; // next kill → combo 10 → ×3
    s.comboTimer = 2;
    const r = spawnEnemy(s, 'rusher', { x: 640, y: 640 });
    step(s, aimAt(s, r.pos, { fire: true }));
    expect(s.combo).toBe(10);
    expect(s.multiplier).toBe(3);
    expect(s.score).toBe(KILL_POINTS.rusher * 3);
    expect(s.stats.peakCombo).toBe(10);
  });

  it('combo drops after the combo window expires', () => {
    const s = quiet();
    s.combo = 6;
    s.multiplier = 2;
    s.comboTimer = 0.5;
    run(s, 40);
    expect(s.combo).toBe(0);
    expect(s.multiplier).toBe(1);
  });

  it('at 3x a piercing railshot drops two hostiles in line and triggers hit-stop', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    s.combo = 12;
    s.multiplier = 3;
    s.comboTimer = 2;
    spawnEnemy(s, 'rusher', { x: 700, y: 480 });
    spawnEnemy(s, 'rusher', { x: 780, y: 480 });
    step(s, aimAt(s, { x: 900, y: 480 }, { fire: true }));
    expect(s.stats.kills).toBe(2);
    expect(s.hitStop).toBeCloseTo(TUNING.hitStop, 5);
    expect(s.events.some((e) => e.type === 'multikill')).toBe(true);
    const t = s.t;
    step(s, idleInput());
    expect(s.t).toBe(t); // world frozen during hit-stop
  });

  it('without pierce the first hostile absorbs the shot', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    spawnEnemy(s, 'rusher', { x: 700, y: 480 });
    spawnEnemy(s, 'rusher', { x: 780, y: 480 });
    step(s, aimAt(s, { x: 900, y: 480 }, { fire: true }));
    expect(s.stats.kills).toBe(1);
    expect(s.enemies.length).toBe(1);
  });

  it('overclock core grants +500, refreshes cooldowns and starts overdrive', () => {
    const s = quiet();
    s.player.smokeCd = 5;
    s.player.flashCd = 7;
    s.cores.push({ pos: { ...s.player.pos }, ttl: 5 });
    step(s, idleInput());
    expect(s.score).toBe(TUNING.coreBonus);
    expect(s.player.smokeCd).toBe(0);
    expect(s.player.flashCd).toBe(0);
    expect(s.player.overdrive).toBeGreaterThan(2.9);
    expect(s.stats.coresGrabbed).toBe(1);
  });

  it('rank thresholds map scores to S+ .. C', () => {
    expect(rankFor(0)).toBe('C');
    expect(rankFor(8000)).toBe('B');
    expect(rankFor(15000)).toBe('A');
    expect(rankFor(22000)).toBe('S');
    expect(rankFor(30000)).toBe('S+');
  });
});

describe('next-rank pace indicator', () => {
  it('walks the ladder A → S → S+ → booth #1', () => {
    expect(paceTarget(0, 34000).label).toBe('NEXT: A 15,000');
    expect(paceTarget(14999, 34000).toGo).toBe(1);
    expect(paceTarget(15000, 34000).label).toBe('NEXT: S 22,000');
    expect(paceTarget(22000, 34000).label).toBe('NEXT: S+ 30,000');
    expect(paceTarget(30000, 34210).label).toBe('NEXT: #1 34,210');
    const top = paceTarget(34210, 34210);
    expect(top.label).toBe('BOOTH #1 PACE');
    expect(top.onTop).toBe(true);
    expect(top.target).toBeNull();
    // a weak board never hides the S+ goal, and an empty board ends at #1 pace
    expect(paceTarget(25000, 12000).label).toBe('NEXT: S+ 30,000');
    expect(paceTarget(31000).label).toBe('BOOTH #1 PACE');
  });

  it('every pace label fits the 15-character telemetry cell (boards up to 99,999)', () => {
    for (const sc of [0, 15000, 22000, 30000, 99998]) expect(paceTarget(sc, 99999).label.length).toBeLessThanOrEqual(15);
  });
});

describe('spectator-pop tactical callouts', () => {
  it('caps concurrent callouts and keeps the newest', () => {
    let list: Callout[] = [];
    for (let i = 0; i < 9; i++) list = pushCallout(list, `C${i}`, '#fff', 200 + i * 300, 400);
    expect(list.length).toBe(CALLOUT_CAP);
    expect(list[list.length - 1].text).toBe('C8');
    expect(list.every((c) => c.life === CALLOUT_LIFE && c.max === 0.7)).toBe(true);
  });

  it('stacks overlapping callouts instead of drawing them on top of each other', () => {
    let list: Callout[] = [];
    list = pushCallout(list, 'LOCK BROKEN +250', '#fff', 640, 300);
    list = pushCallout(list, 'JAM CUT +200', '#fff', 660, 305);
    expect(Math.abs(list[0].y - list[1].y)).toBeGreaterThanOrEqual(18);
    // never pushed off the top of the arena
    list = pushCallout([], 'OVERDRIVE // CD RESET', '#fff', 640, -50);
    expect(list[0].y).toBeGreaterThanOrEqual(48);
  });

  it('a real match surfaces callout-worthy events', () => {
    const s = simulate(cfg(5), botInput);
    const st = s.result!.stats;
    expect(st.locksBroken + st.breachersCracked + st.jammersCancelled + st.coresGrabbed).toBeGreaterThan(0);
  });
});

describe('match flow', () => {
  it('surviving 60.0s ends the match with integrity bonus and the Zero-Breach Perfect Hold medal', () => {
    const s = quiet();
    run(s, 60 * 61);
    expect(s.phase).toBe('over');
    const r = s.result!;
    expect(r.survived).toBe(true);
    expect(r.perfectHold).toBe(true);
    expect(r.timeSurvived).toBeCloseTo(60, 1);
    expect(r.integrityBonus).toBe(300 * TUNING.integrityBonusPerPoint);
    expect(r.perfectHoldBonus).toBe(TUNING.perfectHoldBonus);
    expect(r.score).toBe(3000 + 2500);
    expect(s.events.some((e) => e.type === 'end')).toBe(true);
  });

  it('losing all three relays ends the match early with no clutch bonus', () => {
    const s = quiet();
    s.relays.forEach((r) => (r.integrity = 1));
    s.relays.forEach((r) => spawnEnemy(s, 'rusher', { x: r.pos.x, y: r.pos.y - 60 }));
    run(s, 120);
    expect(s.phase).toBe('over');
    expect(s.result!.survived).toBe(false);
    expect(s.result!.integrityBonus).toBe(0);
    expect(s.result!.relaysHeld).toBe(0);
    expect(s.t).toBeLessThan(5);
  });

  it('acts escalate on schedule', () => {
    const s = quiet();
    run(s, 60 * 21);
    expect(s.act).toBe(2);
    run(s, 60 * 25);
    expect(s.act).toBe(3);
  });

  it('identical seed + identical inputs → identical match (daily seed fairness)', () => {
    const a = simulate(cfg(9001), botInput);
    const b = simulate(cfg(9001), botInput);
    expect(a.result).toEqual(b.result);
    expect(a.frame).toBe(b.frame);
  });
});

describe('attract-mode autopilot', () => {
  it('fires at a visible hostile', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    spawnEnemy(s, 'rusher', { x: 640, y: 620 });
    const inp = botInput(s);
    expect(inp.fire).toBe(true);
    expect(Math.abs(inp.aimX - 640)).toBeLessThan(25);
  });

  it('smokes a sniper that is locking onto it', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    spawnEnemy(s, 'sniper', { x: 640, y: 660 }, { perch: { x: 640, y: 660 }, lockTarget: 'player', lock: 0.5 });
    const inp = botInput(s);
    expect(inp.smoke).toBe(true);
    expect(inp.aimY).toBeGreaterThan(500);
  });

  it('flashes a channeling jammer in range', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    spawnEnemy(s, 'jammer', { x: 760, y: 500 }, { channeling: true });
    expect(botInput(s).flash).toBe(true);
  });

  it('plays a full 60s demo deterministically and scores', () => {
    const s = simulate(cfg(5), botInput);
    expect(s.phase).toBe('over');
    expect(s.result!.stats.kills).toBeGreaterThan(20);
    expect(s.result!.score).toBeGreaterThan(5000);
    // an idle player gets overrun: the arena is genuinely threatening
    const idle = simulate(cfg(5), () => idleInput());
    expect(idle.result!.survived).toBe(false);
  });
});

// --------------------------------------------------------- act stingers

describe('3-act broadcast stingers', () => {
  /** Play an idle, hostile-free match and log every tick a banner is up, plus every act cue. */
  const broadcast = () => {
    const s = quiet();
    const up: Array<{ frame: number; t: number; act: number; label: string; ttl: number }> = [];
    const cues: Array<[number, Act]> = [];
    while (s.phase === 'playing') {
      step(s, idleInput());
      if (s.actBanner) up.push({ frame: s.frame, t: s.t, ...s.actBanner });
      for (const ev of s.events) if (ev.type === 'act') cues.push([s.frame, ev.act]);
    }
    return { up, cues };
  };

  it('fires Act II at exactly t = 20 s and Act III at exactly t = 45 s, with one audio cue each', () => {
    const { up, cues } = broadcast();
    expect(cues).toEqual([[20 * 60, 2], [45 * 60, 3]]);
    const [two, three] = [2, 3].map((act) => up.find((x) => x.act === act)!);
    expect([two.frame, three.frame]).toEqual([1200, 2700]);
    expect(two.t).toBeCloseTo(20, 9);
    expect(three.t).toBeCloseTo(45, 9);
    expect(two.label).toBe('ACT II // MID-ROUND SPLIT — SNIPERS & BREACHERS INBOUND');
    expect(three.label).toBe('ACT III // CLUTCH OVERTIME — ALL RELAYS CONTESTED');
  });

  it('counts down for 1.6 s and clears, with nothing on screen outside the two windows', () => {
    const { up } = broadcast();
    const window = (from: number) => Array.from({ length: 1.6 * 60 }, (_, i) => from + i);
    expect(up.map((x) => x.frame)).toEqual([...window(1200), ...window(2700)]);
    expect(up[0].ttl).toBe(TUNING.actBannerSeconds);
    expect(up[95].ttl).toBeCloseTo(DT, 9);
    for (let i = 1; i < 96; i++) expect(up[i].ttl).toBeLessThan(up[i - 1].ttl);
    expect(broadcast().up).toEqual(up);
  });

  it('holds still with the world during a multi-kill hit-stop', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    s.actBanner = { act: 2, label: ACT_STINGERS[2], ttl: 1 };
    s.combo = 12;
    s.multiplier = 3;
    s.comboTimer = 2;
    spawnEnemy(s, 'rusher', { x: 700, y: 480 });
    spawnEnemy(s, 'rusher', { x: 780, y: 480 });
    step(s, aimAt(s, { x: 900, y: 480 }, { fire: true }));
    const held = s.actBanner.ttl;
    run(s, 2);
    expect(s.actBanner.ttl).toBe(held);
    run(s, 1);
    expect(s.actBanner.ttl).toBeCloseTo(held - DT, 9);
  });

  it('never fires on a run that is overrun before Act II', () => {
    const s = quiet();
    s.relays.forEach((r) => (r.integrity = 1));
    s.relays.forEach((r) => spawnEnemy(s, 'rusher', { x: r.pos.x, y: r.pos.y - 60 }));
    run(s, 300);
    expect(s.phase).toBe('over');
    expect(s.actBanner).toBeNull();
  });
});

// --------------------------------------------------------- reticle arcs

describe('diegetic reticle arcs', () => {
  it('stay off in Attract Mode and once the match is over', () => {
    const s = quiet();
    expect(reticleHud(s, false)).not.toBeNull();
    expect(reticleHud(s, true)).toBeNull();
    s.phase = 'over';
    expect(reticleHud(s, false)).toBeNull();
  });

  it('sweep with the real Smoke Veil, Arc Flash and railshot cooldowns', () => {
    const s = quiet();
    expect(reticleHud(s, false)).toEqual({
      smoke: { frac: 1, ready: true, color: PALETTE.mint },
      flash: { frac: 1, ready: true, color: PALETTE.blue },
      rail: { frac: 1, ready: true, color: PALETTE.blue, pierce: false },
    });
    step(s, aimAt(s, { x: 640, y: 400 }, { smoke: true, flash: true, fire: true }));
    const fired = reticleHud(s, false)!;
    expect([fired.smoke.frac, fired.flash.frac, fired.rail.frac]).toEqual([0, 0, 0]);
    run(s, 4 * 60);
    const mid = reticleHud(s, false)!;
    expect(mid.smoke.frac).toBeCloseTo(0.5, 9);
    expect(mid.flash.frac).toBeCloseTo(0.4, 9);
    expect([mid.smoke.ready, mid.flash.ready, mid.rail.ready]).toEqual([false, false, true]);
    run(s, 6 * 60 + 1);
    const full = reticleHud(s, false)!;
    expect([full.smoke.ready, full.flash.ready]).toEqual([true, true]);
  });

  it('turn the pip amber when the bolt pierces and crimson when the drone cannot fire or is being locked', () => {
    const s = quiet();
    s.multiplier = 3;
    expect(reticleHud(s, false)!.rail).toMatchObject({ pierce: true, ready: true, color: PALETTE.amber });
    s.player.suppressed = 1;
    expect(reticleHud(s, false)!.rail).toMatchObject({ ready: false, color: PALETTE.crimson });
    spawnEnemy(s, 'sniper', { x: 640, y: 660 }, { lockTarget: 'player', lock: 0.4 });
    expect(reticleHud(s, false)!.smoke.color).toBe(PALETTE.crimson);
  });
});

// ------------------------------------------------------- telemetry inspector

describe('match report telemetry inspector', () => {
  const calm = (): TelemetrySample[] =>
    Array.from({ length: 61 }, (_, t) => ({ t, minRelay: 100, avgRelay: 100, combo: 0, mult: 1, events: [] }));

  it('looks up the second that covers the hovered time across 0..60 s', () => {
    const tl = calm();
    for (let t = 0; t <= 60; t++) expect(sampleAt(tl, t)).toBe(t);
    // (26, 27] reads second 27
    expect([26.01, 26.5, 27, 27.01].map((t) => sampleAt(tl, t))).toEqual([27, 27, 27, 28]);
    expect([0.01, -4, Number.NaN, 61, 999].map((t) => sampleAt(tl, t))).toEqual([1, 0, 0, 60, 60]);
  });

  it('formats time, relay integrity, combo and event callouts in a fixed order', () => {
    const tl = calm();
    tl[27] = { t: 27, minRelay: 60, avgRelay: 84.3, combo: 18, mult: 3, events: ['lockBreak'] };
    tl[41] = { t: 41, minRelay: 0, avgRelay: 38.6, combo: 0, mult: 1, events: ['breach', 'shieldCrack', 'jamCut', 'shieldCrack'] };
    expect(readoutAt(tl, 27)!.text).toBe('T+27s · RELAYS 84% · COMBO ×18 · SMOKE LOCK BREAK');
    expect(readoutAt(tl, 41)!.text).toBe('T+41s · RELAYS 39% · COMBO ×0 · FLASH CRACK ×2 · JAM CUT · BREACH');
    expect(readoutAt(tl, 41)!.parts.map((p) => p.tone)).toEqual(['time', 'relay', 'mult', 'shieldCrack', 'jamCut', 'breach']);
    expect(readoutAt(tl, 0)!.text).toBe('T+0s · RELAYS 100% · COMBO ×0');
    expect(readoutAt(tl, 60)!.text).toBe('T+60s · RELAYS 100% · COMBO ×0');
    expect(readoutAt([], 0)).toBeNull();
  });

  it('parks the cursor on the event ticks the sparkline draws for that second', () => {
    const tl = calm();
    tl[27].events = ['lockBreak'];
    const [tick] = sparkline(tl, 600, 60).ticks;
    expect((readoutAt(tl, 27)!.cursorT / 60) * 600).toBeCloseTo(tick.x, 1);
    expect(readoutAt(tl, 0)!.cursorT).toBe(0);
  });

  it('clamps to the closing sample when the network is overrun early', () => {
    const s = quiet();
    run(s, 200); // t = 3.33 s
    s.relays.forEach((r) => (r.integrity = 1));
    s.relays.forEach((r) => spawnEnemy(s, 'rusher', { x: r.pos.x, y: r.pos.y - 60 }));
    run(s, 300);
    const tl = s.result!.timeline;
    const last = tl.length - 1;
    expect(last).toBe(4);
    expect(tl[last].t).toBeGreaterThan(3);
    expect(tl[last].t).toBeLessThan(4);
    expect([3, 3.01, 4, 30, 60, 999].map((t) => sampleAt(tl, t))).toEqual([3, last, last, last, last, last]);
    expect(readoutAt(tl, 60)).toEqual(readoutAt(tl, last));
    expect(readoutAt(tl, -3)!.index).toBe(0);
    expect(readoutAt(tl, last)!.text).toBe(`T+${tl[last].t.toFixed(1)}s · RELAYS 0% · COMBO ×0 · BREACH ×3`);
  });

  it('reads a real match identically on every replay of the same seed', () => {
    const scrub = () => {
      const tl = simulate(cfg(9001), botInput).result!.timeline;
      return Array.from({ length: 61 }, (_, t) => readoutAt(tl, sampleAt(tl, t))!.text);
    };
    const first = scrub();
    expect(scrub()).toEqual(first);
    expect(first[0]).toBe('T+0s · RELAYS 100% · COMBO ×0');
    expect(first.some((line) => line.includes('SMOKE LOCK BREAK') || line.includes('FLASH CRACK'))).toBe(true);
  });
});

// ------------------------------------------------------------ leaderboard

describe('booth leaderboard', () => {
  const entry = (tag: string, score: number, at: number, partition = 'D0318-AAAA'): BoardEntry => ({
    tag,
    score,
    rank: rankFor(score),
    partition,
    peakCombo: 10,
    accuracy: 0.5,
    at,
  });

  it('sorts by score desc, then earliest run, then tag', () => {
    const sorted = sortEntries([entry('BBB', 100, 2), entry('AAA', 100, 2), entry('CCC', 500, 9), entry('DDD', 100, 1)]);
    expect(sorted.map((e) => e.tag)).toEqual(['CCC', 'DDD', 'AAA', 'BBB']);
  });

  it('saves into the right partition, caps at top 10, and reports position', () => {
    const store = memoryStore();
    const { position } = saveEntry(store, entry('C9A', 99999, 10));
    expect(position).toBe(1);
    const board = loadBoard(store, 'D0318-AAAA');
    expect(board.length).toBeLessThanOrEqual(BOARD_SIZE);
    expect(board[0].tag).toBe('C9A');
    expect(loadBoard(store, 'OTHER').some((e) => e.tag === 'C9A')).toBe(false);
    for (let i = 0; i < 15; i++) saveEntry(store, entry('MAX', 40000 + i, 20 + i));
    expect(loadBoard(store, 'D0318-AAAA').length).toBe(BOARD_SIZE);
    expect(projectedPosition(store, 'D0318-AAAA', 1)).toBe(0);
  });

  it('rivals are deterministic per partition and tags sanitize to 3 chars', () => {
    expect(rivalsFor('X')).toEqual(rivalsFor('X'));
    expect(rivalsFor('X').length).toBeGreaterThanOrEqual(5);
    expect(sanitizeTag('c9a!')).toBe('C9A');
    expect(sanitizeTag('mx')).toBeNull();
    expect(sanitizeTag(' max ')).toBe('MAX');
  });

  it('survives corrupted storage', () => {
    const store = memoryStore();
    store.setItem('skyline9.booth.v1', '{not json');
    expect(loadBoard(store, 'P').length).toBeGreaterThan(0);
  });

  it('score card model reports the booth breakdown', () => {
    const s = quiet();
    run(s, 60 * 61);
    const m = buildCardModel(s.result!, 'C9A');
    expect(m.tag).toBe('C9A');
    expect(m.headline).toBe('ZERO-BREACH PERFECT HOLD');
    expect(m.stats.map((x) => x.label)).toContain('LOCKS BROKEN // SMOKE');
    expect(m.score).toBe('005500');
  });
});

// ------------------------------------------------------------ score card

/** Records the card's draw calls; measures text at a conservative 0.62em per glyph. */
function recordingContext(): { g: CardContext; rects: Array<[number, number, number, number]> } {
  const rects: Array<[number, number, number, number]> = [];
  const state = { font: '10px x' };
  const noop = () => undefined;
  const g = {
    fillStyle: '',
    strokeStyle: '',
    lineWidth: 1,
    textAlign: 'left',
    textBaseline: 'alphabetic',
    get font() {
      return state.font;
    },
    set font(v: string) {
      state.font = v;
    },
    fillRect: (x: number, y: number, w: number, h: number) => void rects.push([x, y, w, h]),
    strokeRect: (x: number, y: number, w: number, h: number) => void rects.push([x, y, w, h]),
    beginPath: noop,
    moveTo: noop,
    lineTo: noop,
    stroke: noop,
    fillText: noop,
    measureText: (t: string) => ({ width: [...t].length * Number(/(\d+)px/.exec(state.font)![1]) * 0.62 }) as TextMetrics,
  } as unknown as CardContext;
  return { g, rects };
}

const worstCase = (): MatchResult => ({
  score: 999999,
  baseScore: 994499,
  integrityBonus: 3000,
  perfectHoldBonus: 2500,
  rank: 'S+',
  survived: true,
  perfectHold: false,
  timeSurvived: 60,
  relaysHeld: 3,
  totalIntegrity: 300,
  accuracy: 1,
  stats: {
    shots: 999,
    hits: 999,
    kills: 999,
    killsByKind: { rusher: 600, sniper: 200, jammer: 100, breacher: 99 },
    locksBroken: 99,
    breachersCracked: 99,
    jammersCancelled: 99,
    peakCombo: 999,
    coresGrabbed: 3,
    breaches: 0,
    playerHits: 0,
    multiKills: 40,
  },
  seedLabel: 'D1231-FFFF',
  mode: 'daily',
  // worst case for the sparkline: ×4 every second and all four tick kinds in every second
  timeline: Array.from({ length: 61 }, (_, t): TelemetrySample => ({
    t,
    minRelay: t % 2 ? 0 : 100,
    avgRelay: 100 - t,
    combo: t * 3,
    mult: t ? 4 : 1,
    events: t ? ['lockBreak', 'shieldCrack', 'jamCut', 'breach'] : [],
  })),
});

describe('booth score card PNG layout', () => {
  const layout = (r: MatchResult, tag: string) => {
    const { g, rects } = recordingContext();
    const model = buildCardModel(r, tag);
    return { model, rects, ...drawScorecard(g, model, '2026-03-18') };
  };

  it('is a 1200×630 card whose background fills the full canvas', () => {
    const { width, height, rects } = layout(worstCase(), 'WWW');
    expect([width, height]).toEqual([1200, 630]);
    expect([CARD_W, CARD_H]).toEqual([1200, 630]);
    expect(rects[0]).toEqual([0, 0, 1200, 630]);
  });

  it('keeps every text run inside the safe frame with zero clipping, even worst-case data', () => {
    for (const [r, tag] of [[worstCase(), 'WWW'], [{ ...worstCase(), survived: false, rank: 'C', score: 0 } as MatchResult, '---']] as const) {
      const { texts } = layout(r, tag);
      for (const t of texts) {
        expect(t.x, t.id).toBeGreaterThanOrEqual(CARD_SAFE.x);
        expect(t.y, t.id).toBeGreaterThanOrEqual(CARD_SAFE.y);
        expect(t.x + t.w, t.id).toBeLessThanOrEqual(CARD_SAFE.x + CARD_SAFE.w);
        expect(t.y + t.h, t.id).toBeLessThanOrEqual(CARD_SAFE.y + CARD_SAFE.h);
        expect(t.size, t.id).toBeGreaterThanOrEqual(9);
      }
    }
  });

  it('never overlaps two text runs', () => {
    const { texts } = layout(worstCase(), 'WWW');
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i];
        const b = texts[j];
        const overlap = a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
        expect(overlap, `${a.id} × ${b.id}`).toBe(false);
      }
  });

  it('carries the Daily Seed, rank badge, tag, score and all tactical stats', () => {
    const { texts, model } = layout(worstCase(), 'C9A');
    const byId = Object.fromEntries(texts.map((t) => [t.id, t.text]));
    expect(byId.seed).toContain('DAILY SEED D1231-FFFF');
    expect(byId.seed).toContain('2026-03-18');
    expect(byId.rank).toBe('S+');
    expect(byId.rankLabel).toBe('BOOTH RANK');
    expect(byId.tag).toBe('C9A');
    expect(byId.score).toBe('999999');
    expect(byId.headline).toBe('RELAYS HELD // CLUTCH SURVIVED');
    expect(model.stats.length).toBe(8);
    model.stats.forEach((st, i) => {
      expect(byId[`stat${i}.label`]).toBe(st.label);
      expect(byId[`stat${i}.value`]).toBe(st.value);
    });
    expect(byId['stat4.label']).toBe('LOCKS BROKEN // SMOKE');
    expect(byId['stat4.value']).toBe('99');
    expect(byId['stat2.value']).toBe('100%');
  });
});

// ------------------------------------------------------ CSS hygiene check

describe('css anti-slop hygiene', () => {
  const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');

  it('uses the cabinet palette tokens', () => {
    for (const hex of ['#0a0d12', '#10151e', '#f2f4f8', '#00aeef', '#ff3b4e', '#f5a623', '#18d49e'])
      expect(css.toLowerCase()).toContain(hex);
  });

  it('has square corners, no coloured glow shadows, no blur, no purple', () => {
    const radii = [...css.matchAll(/border-radius:\s*([^;]+);/g)].map((m) => m[1].trim());
    for (const r of radii) expect(r).toMatch(/^[0-2]px$/);
    const decl = (re: RegExp) => [...css.matchAll(re)].flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim()));
    const vars = Object.fromEntries([...css.matchAll(/(--[a-z-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]));
    const shadows = decl(/(?:box|text)-shadow:\s*([^;]+);/g).map((s) => s.replace(/var\((--[a-z-]+)\)/g, (v, n: string) => vars[n] ?? v));
    expect(shadows.length).toBeGreaterThan(0);
    // allowed: hard inset rules (zero blur) and neutral black studio depth drops; never a coloured glow
    const hardInset = /^inset\s+-?\d+(px)?\s+-?\d+(px)?\s+0(px)?\s/;
    const neutralDepth = /^0\s+\d+px\s+\d+px\s+rgba\(0,\s*0,\s*0,\s*0?\.\d+\)$/;
    for (const s of shadows) expect(hardInset.test(s) || neutralDepth.test(s), s).toBe(true);
    expect(css).not.toMatch(/backdrop-filter|filter:\s*blur|drop-shadow/);
    expect(css.toLowerCase()).not.toMatch(/#(8b5cf6|a855f7|7c3aed|6d28d9|9333ea|c084fc|6366f1|818cf8)/);
    expect(css).not.toMatch(/rgba?\(\s*(1[2-9]\d|2\d\d)\s*,\s*\d{1,2}\s*,\s*2[0-5]\d/); // magenta/purple rgba
  });

  it('locks the cabinet to the viewport with no scrollbars', () => {
    expect(css).toMatch(/html,\s*body,\s*#root\s*{[^}]*overflow:\s*hidden/);
    expect(css).toMatch(/grid-template-rows:\s*44px minmax\(0, 1fr\) 36px/);
    // a wide live dock label must never stretch the cabinet beyond 100vw
    expect(css).toMatch(/\.cab\s*{[^}]*grid-template-columns:\s*minmax\(0, 1fr\)/);
    // live label swaps (RAILSHOT · PIERCE, LOCKED · SMOKE) sit in fixed-width boxes so the dock never drifts
    expect(css).toMatch(/\.slot-a\s*{[^}]*flex-shrink:\s*0/);
    for (const cls of ['w-rail', 'w-smoke', 'w-flash']) expect(css).toMatch(new RegExp(`\\.slot-a \\.an\\.${cls}\\s*{\\s*width:\\s*\\d+px`));
  });
});

// ---------------------------------------------------------------- gamepad

const pad = (axes: number[] = [0, 0, 0, 0], down: Partial<Record<number, number>> = {}, connected = true): PadLike => ({
  connected,
  axes,
  buttons: Array.from({ length: 17 }, (_, i) => ({ pressed: (down[i] ?? 0) >= 1, value: down[i] ?? 0 })),
});

describe('gamepad controller support', () => {
  it('applies a 0.18 radial deadzone and rescales to a unit-capped magnitude', () => {
    expect(PAD_DEADZONE).toBe(0.18);
    expect(radialDeadzone(0.1, 0.1)).toEqual({ x: 0, y: 0 }); // |v| ≈ 0.141, inside
    expect(radialDeadzone(0.18, 0)).toEqual({ x: 0, y: 0 });
    const just = radialDeadzone(0.19, 0);
    expect(just.x).toBeGreaterThan(0);
    expect(just.x).toBeLessThan(0.02); // ramps from zero, no jump at the edge
    expect(radialDeadzone(1, 0).x).toBeCloseTo(1, 9);
    const diag = radialDeadzone(1, 1); // corner of a square-gate stick
    expect(Math.hypot(diag.x, diag.y)).toBeCloseTo(1, 9);
    expect(diag.x).toBeCloseTo(diag.y, 9);
    const half = radialDeadzone(0, -0.59);
    expect(half.x).toBeCloseTo(0, 9);
    expect(half.y).toBeCloseTo(-0.5, 9);
    expect(radialDeadzone(Number.NaN, 0.5).x).toBe(0);
  });

  it('maps sticks and buttons on the standard layout', () => {
    const idle = readPad(pad());
    expect(idle.move).toEqual({ x: 0, y: 0 });
    expect(idle.buttons).toEqual({ fire: false, smoke: false, flash: false, confirm: false });
    const sticks = readPad(pad([1, 0, 0, -1]));
    expect(sticks.move.x).toBeCloseTo(1, 9);
    expect(sticks.aim.y).toBeCloseTo(-1, 9);
    expect(readPad(pad(undefined, { [PAD_BUTTON.RT]: 0.6 })).buttons.fire).toBe(true); // analog trigger pull
    expect(readPad(pad(undefined, { [PAD_BUTTON.RT]: 0.2 })).buttons.fire).toBe(false); // resting trigger noise
    expect(readPad(pad(undefined, { [PAD_BUTTON.A]: 1 })).buttons).toEqual({ fire: true, smoke: false, flash: false, confirm: true });
    expect(readPad(pad(undefined, { [PAD_BUTTON.LB]: 1 })).buttons.smoke).toBe(true);
    expect(readPad(pad(undefined, { [PAD_BUTTON.X]: 1 })).buttons.smoke).toBe(true);
    expect(readPad(pad(undefined, { [PAD_BUTTON.RB]: 1 })).buttons.flash).toBe(true);
    expect(readPad(pad(undefined, { [PAD_BUTTON.Y]: 1 })).buttons.flash).toBe(true);
    expect(readPad(pad(undefined, { [PAD_BUTTON.START]: 1 })).buttons).toEqual({ fire: false, smoke: false, flash: false, confirm: true });
    expect(readPad(pad(undefined, { [PAD_BUTTON.LT]: 1, [PAD_BUTTON.B]: 1 })).buttons.fire).toBe(false); // unmapped
    expect(readPad(pad([1, 1, 1, 1], { 0: 1 }, false)).buttons.fire).toBe(false); // disconnected pad reads idle
    expect(readPad(null).move).toEqual({ x: 0, y: 0 });
    expect(readPad({ connected: true, axes: [], buttons: [] }).buttons.confirm).toBe(false); // short arrays
  });

  it('edge-triggers abilities and menu confirm; held fire stays held', () => {
    const f1 = padStep(releasedButtons(), pad(undefined, { [PAD_BUTTON.LB]: 1, [PAD_BUTTON.RT]: 1 }));
    expect(f1.pressed.smoke).toBe(true);
    expect(f1.buttons.fire).toBe(true);
    expect(f1.active).toBe(true);
    const f2 = padStep(f1.buttons, pad(undefined, { [PAD_BUTTON.LB]: 1, [PAD_BUTTON.RT]: 1 }));
    expect(f2.pressed.smoke).toBe(false); // holding LB never re-throws smoke
    expect(f2.buttons.fire).toBe(true);
    const f3 = padStep(f2.buttons, pad());
    expect(f3.active).toBe(false);
    expect(padStep(f3.buttons, pad(undefined, { [PAD_BUTTON.START]: 1 })).pressed.confirm).toBe(true);
    expect(padStep(releasedButtons(), pad([0.05, -0.1, 0.1, 0])).active).toBe(false); // stick drift ignored
  });

  it('picks the first connected pad and prefers the standard mapping', () => {
    const a = { ...pad(), mapping: '' };
    const b = { ...pad(), mapping: 'standard' };
    const off = { ...pad(undefined, {}, false), mapping: 'standard' };
    expect(pickPad([null, off, a, b])).toBe(b);
    expect(pickPad([null, a])).toBe(a);
    expect(pickPad([null, off])).toBeNull();
    expect(pickPad(null)).toBeNull();
  });

  it('aims with the right stick, else the left stick, else the nearest hostile, else the last direction', () => {
    const at = { x: 640, y: 400 };
    const right = padAimPoint(at, { move: { x: 1, y: 0 }, aim: { x: 0, y: 0.5 } }, { x: 0, y: -1 }, [{ x: 700, y: 400 }]);
    expect(right.point).toEqual({ x: 640, y: 400 + PAD_AIM_REACH });
    const left = padAimPoint(at, { move: { x: -0.4, y: 0 }, aim: { x: 0, y: 0 } }, { x: 0, y: -1 }, [{ x: 700, y: 400 }]);
    expect(left.point).toEqual({ x: 640 - PAD_AIM_REACH, y: 400 });
    const near = padAimPoint(at, { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 } }, { x: 0, y: -1 }, [
      { x: 900, y: 400 },
      { x: 640, y: 500 },
    ]);
    expect(near.point).toEqual({ x: 640, y: 500 });
    expect(near.dir.y).toBeCloseTo(1, 9);
    const hold = padAimPoint(at, { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 } }, { x: 3, y: 4 });
    expect(hold.dir.x).toBeCloseTo(0.6, 9);
    expect(hold.point.y).toBeCloseTo(400 + 0.8 * PAD_AIM_REACH, 9);
    expect(padAimPoint(at, { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 } }, { x: 0, y: 0 }).dir).toEqual({ x: 0, y: -1 });
  });

  it('a pad-driven input frame plays the engine like keyboard + mouse', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    const r = spawnEnemy(s, 'rusher', { x: 640, y: 620 });
    const frame = padStep(releasedButtons(), pad([0, 0, 0, 0], { [PAD_BUTTON.RT]: 1 }));
    const aim = padAimPoint(s.player.pos, frame, { x: 0, y: -1 }, [r.pos]);
    step(s, { ...idleInput(), moveX: frame.move.x, moveY: frame.move.y, aimX: aim.point.x, aimY: aim.point.y, fire: frame.buttons.fire });
    expect(s.stats.kills).toBe(1);
  });
});

// --------------------------------------------------------- telemetry trace

describe('60-second match telemetry trace', () => {
  it('samples at 1 Hz from t=0 through t=60 on a full run', () => {
    const s = quiet();
    run(s, 60 * 61);
    const tl = s.result!.timeline;
    expect(tl.length).toBe(61);
    expect(tl.map((x) => x.t)).toEqual(Array.from({ length: 61 }, (_, i) => i));
    expect(tl.every((x) => x.avgRelay === 100 && x.minRelay === 100 && x.mult === 1 && x.events.length === 0)).toBe(true);
  });

  it('is deterministic and its event ticks reconcile exactly with match stats', () => {
    const a = simulate(cfg(9001), botInput).result!;
    const b = simulate(cfg(9001), botInput).result!;
    expect(a.timeline).toEqual(b.timeline);
    const totals = eventTotals(a.timeline);
    expect(totals.lockBreak).toBe(a.stats.locksBroken);
    expect(totals.shieldCrack).toBe(a.stats.breachersCracked);
    expect(totals.jamCut).toBe(a.stats.jammersCancelled);
    expect(totals.breach).toBe(a.stats.breaches);
    expect(Math.max(...a.timeline.map((x) => x.mult))).toBe(comboMultiplier(a.stats.peakCombo));
    for (let i = 1; i < a.timeline.length; i++) {
      const x = a.timeline[i];
      expect(x.t).toBeGreaterThan(a.timeline[i - 1].t);
      expect(x.minRelay).toBeLessThanOrEqual(x.avgRelay);
      expect(x.mult).toBeGreaterThanOrEqual(comboMultiplier(x.combo));
    }
  });

  it('stamps a smoke lock break and a flash crack into the second they happen', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    spawnEnemy(s, 'sniper', { x: 640, y: 660 }, { perch: { x: 640, y: 660 }, sniperCd: 0 });
    run(s, 30); // t = 0.5 s, lock is building
    step(s, aimAt(s, { x: 640, y: 580 }, { smoke: true }));
    run(s, 60 * 1.5); // into second 2
    spawnEnemy(s, 'breacher', { x: 760, y: 500 }, { facing: Math.PI });
    step(s, aimAt(s, { x: 760, y: 500 }, { flash: true }));
    run(s, 60);
    expect(s.telemetry[1].events).toEqual(['lockBreak']);
    expect(s.telemetry[3].events).toEqual(['shieldCrack']);
  });

  it('closes an early overrun at the exact breach time with the breach ticks', () => {
    const s = quiet();
    s.relays.forEach((r) => (r.integrity = 1));
    s.relays.forEach((r) => spawnEnemy(s, 'rusher', { x: r.pos.x, y: r.pos.y - 60 }));
    run(s, 300);
    const tl = s.result!.timeline;
    const last = tl[tl.length - 1];
    expect(last.t).toBeCloseTo(s.t, 1);
    expect(last.t).toBeLessThan(5);
    expect(last.avgRelay).toBe(0);
    expect(eventTotals(tl).breach).toBe(3);
  });

  it('projects into the sparkline box: in-bounds, stepped multiplier, act guides', () => {
    const tl = worstCase().timeline;
    const sp = sparkline(tl, 1000, 50, 60, 3);
    for (const p of [...sp.relay, ...sp.minRelay, ...sp.mult]) {
      expect(p.x).toBeGreaterThanOrEqual(0);
      expect(p.x).toBeLessThanOrEqual(1000);
      expect(p.y).toBeGreaterThanOrEqual(3);
      expect(p.y).toBeLessThanOrEqual(47);
    }
    expect(sp.relay[0]).toEqual({ x: 0, y: 3 }); // 100% integrity on the top rail
    expect(sp.mult[0].y).toBe(47); // ×1 on the bottom rail
    expect(sp.mult[1].y).toBe(3); // ×4 on the top rail
    expect(sp.mult.length).toBe(1 + 2 * 60);
    expect(sp.ticks.length).toBe(60 * 4);
    expect(sp.acts).toEqual([333.3, 750]);
    expect(sp.endX).toBe(1000);
    expect(toPath(sp.relay.slice(0, 2))).toBe('M0 3 L16.7 3.4');
    expect(sparkline([], 100, 20).endX).toBe(0);
    // with a tick band reserved, curves stay below every tick lane
    const banded = sparkline(tl, 1000, 60, 60, 3, TICK_BAND);
    const lowestTick = tickLaneY(2) + 3;
    for (const p of [...banded.relay, ...banded.minRelay, ...banded.mult]) {
      expect(p.y).toBeGreaterThan(lowestTick);
      expect(p.y).toBeLessThanOrEqual(57);
    }
  });
});

// ------------------------------------------------------- booth event label

describe('?event= booth label', () => {
  it('sanitizes to upper-case safe glyphs, 24 chars, with a default', () => {
    expect(DEFAULT_EVENT_LABEL).toBe('SKY\u2019S THE LIMIT 2026');
    expect(sanitizeEventLabel(null)).toBe(DEFAULT_EVENT_LABEL);
    expect(sanitizeEventLabel('   ')).toBe(DEFAULT_EVENT_LABEL);
    expect(sanitizeEventLabel(new URLSearchParams('event=GDC+2027').get('event'))).toBe('GDC 2027');
    expect(sanitizeEventLabel('lan   finals  <script>alert(1)</script>')).toBe('LAN FINALS SCRIPT ALERT');
    expect(sanitizeEventLabel('Café Ñ LAN')).toBe('CAFE N LAN');
    expect(sanitizeEventLabel('💥💥')).toBe(DEFAULT_EVENT_LABEL);
    const long = sanitizeEventLabel('SEATTLE FAN FEST WATCH PARTY 2027');
    expect(long.length).toBeLessThanOrEqual(EVENT_LABEL_MAX);
    expect(long).toBe('SEATTLE FAN FEST WATCH P');
    expect(sanitizeEventLabel('GDC 2027 - BOOTH #9')).toBe('GDC 2027 - BOOTH #9');
  });
});

// --------------------------------------------- score card telemetry strip

describe('score card telemetry strip and event label', () => {
  const draw = (event?: string) => {
    const { g, rects } = recordingContext();
    const model = buildCardModel(worstCase(), 'WWW', event);
    return { model, rects, ...drawScorecard(g, model, '2026-03-18') };
  };

  it('sits inside the safe frame between the stat grid and the footer', () => {
    const { texts, rects } = draw();
    expect(CARD_SPARK.x).toBeGreaterThanOrEqual(CARD_SAFE.x);
    expect(CARD_SPARK.x + CARD_SPARK.w).toBeLessThanOrEqual(CARD_SAFE.x + CARD_SAFE.w);
    expect(CARD_SPARK.y + CARD_SPARK.h).toBeLessThanOrEqual(CARD_SAFE.y + CARD_SAFE.h);
    const byId = Object.fromEntries(texts.map((t) => [t.id, t]));
    const statBottom = Math.max(...texts.filter((t) => t.id.startsWith('stat')).map((t) => t.y + t.h));
    expect(byId.sparkTitle.y).toBeGreaterThan(statBottom);
    expect(byId.sparkTitle.y + byId.sparkTitle.h).toBeLessThanOrEqual(CARD_SPARK.y);
    expect(byId.footer.y).toBeGreaterThan(CARD_SPARK.y + CARD_SPARK.h);
    expect(byId.rank.y + byId.rank.h).toBeLessThan(byId.sparkTitle.y);
    // every text run stays clear of the plot box
    for (const t of texts) {
      const hit = t.x < CARD_SPARK.x + CARD_SPARK.w && CARD_SPARK.x < t.x + t.w && t.y < CARD_SPARK.y + CARD_SPARK.h && CARD_SPARK.y < t.y + t.h;
      expect(hit, t.id).toBe(false);
    }
    // all tick marks (fillRect) drawn inside the plot box
    const inBox = rects.filter(([x, y]) => y >= CARD_SPARK.y && y < CARD_SPARK.y + CARD_SPARK.h && x >= CARD_SPARK.x - 1);
    expect(inBox.length).toBeGreaterThanOrEqual(1 + 60 * 4);
    for (const [x, y, w, h] of inBox) {
      expect(x + w).toBeLessThanOrEqual(CARD_SPARK.x + CARD_SPARK.w);
      expect(y + h).toBeLessThanOrEqual(CARD_SPARK.y + CARD_SPARK.h);
    }
  });

  it('carries the legend and the booth event label in header and footer', () => {
    const { texts, model } = draw('GDC 2027');
    const byId = Object.fromEntries(texts.map((t) => [t.id, t.text]));
    expect(model.event).toBe('GDC 2027');
    expect(model.timeline.length).toBe(61);
    expect(byId.seed).toContain('GDC 2027');
    expect(byId.footer).toContain('GDC 2027');
    expect(byId['legend.relay']).toBe('RELAY INTEGRITY');
    expect(byId['legend.mult']).toBe('COMBO \u00d7');
    expect(byId['legend.lockBreak']).toBe('SMOKE LOCK BREAK');
    expect(byId['legend.shieldCrack']).toBe('FLASH CRACK');
    expect(draw().model.event).toBe(DEFAULT_EVENT_LABEL);
  });

  it('a max-length event label still fits with zero overlaps', () => {
    const { texts } = draw('W'.repeat(EVENT_LABEL_MAX));
    for (const t of texts) {
      expect(t.x, t.id).toBeGreaterThanOrEqual(CARD_SAFE.x);
      expect(t.x + t.w, t.id).toBeLessThanOrEqual(CARD_SAFE.x + CARD_SAFE.w);
      expect(t.size, t.id).toBeGreaterThanOrEqual(9);
    }
    for (let i = 0; i < texts.length; i++)
      for (let j = i + 1; j < texts.length; j++) {
        const a = texts[i];
        const b = texts[j];
        expect(a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h, `${a.id} × ${b.id}`).toBe(false);
      }
  });
});

// ----------------------------------------------- head-to-head challenge seeds

describe('?seed= head-to-head challenge seeds', () => {
  const fromUrl = (query: string) => challengeSeed(new URLSearchParams(query).get('seed'))!;

  /** Play a challenge code to the end and log every spawn and core drop the player faced. */
  const faced = (code: string, policy: (s: GameState) => InputFrame) => {
    const run = challengeSeed(code)!;
    const s = createGame(makeConfig({ seed: run.seed, seedLabel: run.code, mode: 'challenge' }));
    const log: string[] = [];
    while (s.phase === 'playing') {
      step(s, policy(s));
      for (const ev of s.events) {
        // snipers are left out: a code schedules them too, but a perch the player left occupied is skipped
        if (ev.type === 'coreSpawn' || (ev.type === 'spawn' && ev.kind !== 'sniper'))
          log.push(`${s.t.toFixed(3)} ${ev.type === 'spawn' ? ev.kind : 'core'} ${ev.pos.x.toFixed(2)},${ev.pos.y.toFixed(2)}`);
      }
    }
    return { log, result: s.result! };
  };

  it('matching ?seed= strings give the identical 60-second wave layout', () => {
    const a = fromUrl('seed=C9-GDC27');
    const b = fromUrl('seed=c9-gdc27&event=GDC+2027'); // a second cabinet, typed in lower case
    expect(b).toEqual(a);
    expect(a.code).toBe('C9-GDC27');
    expect(buildSchedule(b.seed)).toEqual(buildSchedule(a.seed));
    expect(buildCoreTimes(b.seed)).toEqual(buildCoreTimes(a.seed));
    expect(faced('C9-GDC27', botInput)).toEqual(faced('c9-gdc27', botInput));
  });

  it('two players who play differently still face the same spawns, lanes and core drops', () => {
    const bot = faced('C9-GDC27', botInput).log;
    const rookie = faced('C9-GDC27', (s) => ({ ...botInput(s), smoke: false, flash: false })).log;
    const shared = Math.min(bot.length, rookie.length);
    expect(shared).toBeGreaterThan(40);
    expect(rookie.slice(0, shared)).toEqual(bot.slice(0, shared));
  });

  it('different codes give different waves', () => {
    const a = challengeSeed('C9-GDC27')!;
    const b = challengeSeed('C9-GDC28')!;
    expect(b.seed).not.toBe(a.seed);
    expect(buildSchedule(b.seed)).not.toEqual(buildSchedule(a.seed));
    expect(new Set(Array.from({ length: 500 }, (_, i) => challengeSeed(`C9-${i}`)!.seed)).size).toBe(500);
  });

  it('sanitizes malformed and XSS seed strings to a safe code or nothing', () => {
    expect(sanitizeSeedCode('<script>alert(1)</script>')).toBe('SCRIPTALERT1SCRI');
    expect(sanitizeSeedCode('"><img src=x onerror=alert(1)>')).toBe('IMGSRCXONERRORAL');
    expect(sanitizeSeedCode('javascript:alert(document.cookie)')).toBe('JAVASCRIPTALERTD');
    expect(sanitizeSeedCode("c9'; DROP TABLE--")).toBe('C9DROPTABLE--');
    expect(sanitizeSeedCode('  c9 gdc\n')).toBe('C9GDC');
    expect(sanitizeSeedCode('W'.repeat(5000))).toHaveLength(SEED_CODE_MAX);
    // non-ASCII is dropped, never case-folded into ASCII (ß → SS, ﬁ → FI)
    for (const junk of [null, undefined, '', '   ', '---', '%%%', '<<>>', '💥', 'ßﬁ９']) {
      expect(sanitizeSeedCode(junk), String(junk)).toBeNull();
      expect(challengeSeed(junk), String(junk)).toBeNull();
    }
    for (const raw of ['%3Cscript%3E', '../../etc/passwd', 'a\u0000b', '${7*7}', '{{x}}', '__proto__'])
      expect(sanitizeSeedCode(raw), raw).toMatch(/^[A-Z0-9-]{1,16}$/);
  });

  it('builds a replayable ?seed=&event= link and drops dev hooks', () => {
    expect(challengeUrl('https://x.test/skyline9/?qa&warm=12&preview=results#top', 'C9-GDC27', 'GDC 2027')).toBe(
      'https://x.test/skyline9/?seed=C9-GDC27&event=GDC+2027',
    );
    expect(challengeUrl('file:///booth/index.html?seed=OLD', 'C9-GDC27', null)).toBe('file:///booth/index.html?seed=C9-GDC27');
    const label = "GDC #9 & FRIENDS' +1";
    const query = new URL(challengeUrl('http://10.0.0.5:8080/', 'C9', label)).searchParams;
    expect(query.get('seed')).toBe('C9');
    expect(sanitizeEventLabel(query.get('event'))).toBe(label);
  });

  it('links minted from Daily or Open Play runs replay the exact same seed', () => {
    for (const seed of [0, 1, 0x00ab_cdef, dailySeed(new Date('2026-03-18T00:00:00Z')).seed, 0xffff_ffff]) {
      const code = runCode(seed);
      expect(code.length).toBeLessThanOrEqual(SEED_CODE_MAX);
      expect(challengeSeed(code)).toEqual({ code, seed });
    }
  });

  it('keeps challenge boards apart and prints the code on the score card', () => {
    expect(challengePartition('OPEN-PLAY')).not.toBe(OPEN_PARTITION);
    expect(rivalsFor(challengePartition('C9-GDC27'))).toEqual(rivalsFor(challengePartition('C9-GDC27')));
    const { g } = recordingContext();
    const model = buildCardModel({ ...worstCase(), mode: 'challenge', seedLabel: 'W'.repeat(SEED_CODE_MAX) }, 'WWW', 'W'.repeat(EVENT_LABEL_MAX));
    const header = drawScorecard(g, model, '2026-03-18').texts.find((t) => t.id === 'seed')!;
    expect(header.text).toContain(`CHALLENGE SEED ${'W'.repeat(SEED_CODE_MAX)}`);
    expect(header.size).toBeGreaterThanOrEqual(9);
    expect(header.x + header.w).toBeLessThanOrEqual(CARD_SAFE.x + CARD_SAFE.w);
  });
});

// ------------------------------------------------------------------ hit-stop

describe('35ms multi-kill hit-stop', () => {
  /** A ×3 piercing railshot through two rushers in line. */
  const doubleKill = () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    s.combo = 12;
    s.multiplier = 3;
    s.comboTimer = 2;
    spawnEnemy(s, 'rusher', { x: 700, y: 480 });
    spawnEnemy(s, 'rusher', { x: 780, y: 480 });
    step(s, aimAt(s, { x: 900, y: 480 }, { fire: true }));
    return s;
  };

  it('decays deterministically: two frozen 60 Hz ticks, then the world resumes', () => {
    expect(TUNING.hitStop).toBe(0.035);
    const decay = () => {
      const s = doubleKill();
      return Array.from({ length: 4 }, () => {
        const sample = { hitStop: s.hitStop, t: s.t, x: s.player.pos.x };
        step(s, { ...idleInput(), moveX: 1 });
        return sample;
      });
    };
    const trace = decay();
    expect(trace.map((x) => x.hitStop)).toEqual([0.035, 0.035 - DT, 0, 0]);
    // clock and drone hold for exactly two ticks even with the stick pushed
    expect([trace[1].t, trace[2].t]).toEqual([trace[0].t, trace[0].t]);
    expect([trace[1].x, trace[2].x]).toEqual([trace[0].x, trace[0].x]);
    expect(trace[3].t).toBeCloseTo(trace[0].t + DT, 9);
    expect(trace[3].x).toBeGreaterThan(trace[0].x);
    expect(decay()).toEqual(trace);
  });

  it('a single kill never freezes the frame', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 480 };
    spawnEnemy(s, 'rusher', { x: 700, y: 480 });
    step(s, aimAt(s, { x: 900, y: 480 }, { fire: true }));
    expect(s.stats.kills).toBe(1);
    expect(s.hitStop).toBe(0);
  });

  it('holds Smoke Veil and Arc Flash presses made during the freeze for the first live tick', () => {
    const s = doubleKill();
    const aim = { x: 640, y: 380 };
    step(s, aimAt(s, aim, { smoke: true }));
    step(s, aimAt(s, aim, { flash: true }));
    expect([s.smokes.length, s.pulses.length]).toEqual([0, 0]);
    step(s, aimAt(s, aim));
    expect([s.smokes.length, s.pulses.length]).toEqual([1, 1]);
    expect(s.buffered).toEqual({ smoke: false, flash: false });
  });
});

// --------------------------------------------------------------------- audio

/** Minimal WebAudio stand-in that records the start pitch of every synth tone. */
function fakeAudio() {
  const tones: number[] = [];
  const noop = () => undefined;
  const param = () => ({ value: 0, setValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop });
  const node = <T extends object>(extra: T) => ({ connect: <N>(to: N) => to, start: noop, stop: noop, ...extra });
  class Context {
    state = 'running';
    currentTime = 0;
    sampleRate = 8;
    destination = {};
    resume = () => Promise.resolve();
    createDynamicsCompressor = () => node({ threshold: param(), ratio: param() });
    createGain = () => node({ gain: param() });
    createBiquadFilter = () => node({ type: '', frequency: param(), Q: param() });
    createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
    createBufferSource = () => node({ buffer: null });
    createOscillator = () => node({ type: '', frequency: { ...param(), setValueAtTime: (hz: number) => void tones.push(hz) } });
  }
  return { tones, Context };
}

const AT: Vec = { x: 0, y: 0 };
const EVERY_SOUND: GameEvent[] = [
  { type: 'shot', a: AT, b: AT, pierce: true },
  { type: 'kill', pos: AT, kind: 'rusher', points: 100, combo: 7, multiplier: 2 },
  { type: 'comboTier', multiplier: 4 },
  { type: 'smoke', pos: AT, r: 78 },
  { type: 'flash', pos: AT, angle: 0, affected: 1 },
  { type: 'deflect', pos: AT, angle: 0 },
  { type: 'crack', pos: AT },
  { type: 'lockBroken', pos: AT, points: 250 },
  { type: 'sniperFire', a: AT, b: AT, target: 'player' },
  { type: 'playerHit', pos: AT },
  { type: 'relayHit', relay: 0, amount: 12 },
  { type: 'breach', relay: 0 },
  { type: 'core', pos: AT },
  { type: 'heartbeat', intensity: 0.5 },
  { type: 'act', act: 2 },
  { type: 'end', survived: true },
  { type: 'end', survived: false },
];

describe('arcade audio safety and pitch escalation', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const useEverything = (audio: ArcadeAudio) => {
    audio.unlock();
    audio.start();
    audio.setLock(0.5);
    for (const ev of EVERY_SOUND) audio.playEvent(ev);
    audio.setEnabled(false);
    audio.setEnabled(true);
    audio.silence();
  };

  it('is a silent no-op when WebAudio is absent', () => {
    vi.stubGlobal('AudioContext', undefined);
    vi.stubGlobal('webkitAudioContext', undefined);
    const audio = new ArcadeAudio();
    expect(() => useEverything(audio)).not.toThrow();
    expect(audio.state).toBe('locked');
  });

  it('survives a throwing AudioContext and stops retrying', () => {
    let attempts = 0;
    vi.stubGlobal('AudioContext', function Broken() {
      attempts += 1;
      throw new Error('no audio device');
    });
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    const audio = new ArcadeAudio();
    expect(() => useEverything(audio)).not.toThrow();
    audio.unlock();
    expect([audio.state, attempts, warn.mock.calls.length]).toEqual(['locked', 1, 1]);
  });

  it('creates no context until the page has had a user gesture', () => {
    vi.stubGlobal('AudioContext', fakeAudio().Context);
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: false } });
    const audio = new ArcadeAudio();
    audio.unlock(); // e.g. a gamepad drop-in
    expect(audio.state).toBe('locked');
    vi.stubGlobal('navigator', { userActivation: { hasBeenActive: true } });
    audio.unlock();
    expect(audio.state).toBe('running');
  });

  it('climbs a chord on consecutive lock breaks and resets on a sniper hit or new match', () => {
    const { tones, Context } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    const audio = new ArcadeAudio();
    audio.unlock();
    const lockBreak = () => {
      tones.length = 0;
      audio.playEvent({ type: 'lockBroken', pos: AT, points: 250 });
      return tones[0];
    };
    const climb = [lockBreak(), lockBreak(), lockBreak(), lockBreak()];
    expect(climb).toEqual([1, 2, 3, 4].map(lockBreakFreq));
    for (let i = 1; i < climb.length; i++) expect(climb[i]).toBeGreaterThan(climb[i - 1]);
    expect([lockBreakFreq(1), lockBreakFreq(4)]).toEqual([880, 1760]); // root to octave
    expect(lockBreakFreq(99)).toBe(lockBreakFreq(6));
    audio.playEvent({ type: 'playerHit', pos: AT });
    expect(lockBreak()).toBe(880);
    lockBreak();
    audio.start();
    expect(audio.lockStreak).toBe(0);
  });

  it('sounds a low-brass pulse per act break, heavier for Act III, silent before a gesture or when muted', () => {
    const { tones, Context } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    const audio = new ArcadeAudio();
    const pulse = (act: Act) => {
      tones.length = 0;
      audio.playEvent({ type: 'act', act });
      return [...tones];
    };
    expect(pulse(2)).toEqual([]); // no AudioContext yet
    audio.unlock();
    const two = pulse(2);
    const three = pulse(3);
    expect([two[0], three[0]]).toEqual([98, 82.41]);
    expect(Math.max(...two, ...three)).toBeLessThan(200);
    audio.setEnabled(false);
    expect(pulse(3)).toEqual([]);
  });

  it('starts each combo tier-up higher, and mute schedules nothing', () => {
    const { tones, Context } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    const audio = new ArcadeAudio();
    audio.unlock();
    const roots = [2, 3, 4].map((multiplier) => {
      tones.length = 0;
      audio.playEvent({ type: 'comboTier', multiplier });
      return tones[0];
    });
    expect(roots).toEqual([2, 3, 4].map(tierRootFreq));
    expect(roots[1]).toBeGreaterThan(roots[0]);
    expect(roots[2]).toBeGreaterThan(roots[1]);
    audio.setEnabled(false);
    tones.length = 0;
    audio.start();
    for (const ev of EVERY_SOUND) audio.playEvent(ev);
    expect(tones).toEqual([]);
    // the streak keeps counting while muted, so unmuting resumes at the true step
    audio.playEvent({ type: 'lockBroken', pos: AT, points: 250 });
    audio.setEnabled(true);
    audio.playEvent({ type: 'lockBroken', pos: AT, points: 250 });
    expect(tones[0]).toBe(lockBreakFreq(2));
  });
});
