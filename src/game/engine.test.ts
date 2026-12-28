import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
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
import {
  KILL_POINTS,
  TUNING,
  botInput,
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
import { CALLOUT_CAP, CALLOUT_LIFE, pushCallout, type Callout } from './renderer';
import { CARD_H, CARD_SAFE, CARD_SPARK, CARD_W, buildCardModel, drawScorecard, type CardContext } from './scorecard';
import { TICK_BAND, eventTotals, sparkline, tickLaneY, toPath } from './telemetry';
import type { MatchResult, TelemetrySample } from './types';
import type { GameState, InputFrame, Vec } from './types';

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
    // never pushed into the act-tick strip at the top of the arena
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
