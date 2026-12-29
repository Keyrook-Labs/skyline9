import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  NAV_NODES,
  RELAYS,
  RELAY_RADIUS,
  WALLS,
  WORLD,
  angleDiff,
  dist,
  fitArena,
  lineOfSight,
  norm,
  pushOutOfRect,
  raycast,
  segmentCircleT,
  segmentRectT,
  smokeOccludes,
  steerPoint,
  sub,
  wallsClear,
} from './arena';
import { A11Y_STORAGE_KEY, SHAKE_DAMPING, a11yFlag, loadA11y, saveA11y, shakeAmplitude } from './a11y';
import { ArcadeAudio, lockBreakFreq, tierRootFreq } from './audio';
import { attractKeyStarts, boothFlag, dialInitials, isBotRun, lockRun, previewFlag, previewRun, resultsKey, runPosition, type DialMove } from './booth';
import {
  SEED_CODE_MAX,
  PUBLIC_PLAY_URL,
  challengePartition,
  challengeSeed,
  challengeUrl,
  runCode,
  sanitizeSeedCode,
  scanUrl,
} from './challenge';
import {
  ACT_STINGERS,
  DT,
  KILL_POINTS,
  POSE_ACTION,
  POSE_MAX,
  TUNING,
  botInput,
  buildCoreTimes,
  buildSchedule,
  comboMultiplier,
  coverPoint,
  createGame,
  idleInput,
  makeConfig,
  paceTarget,
  rankFor,
  simulate,
  spawnEnemy,
  step,
} from './engine';
import { createDuel, finishP1, finishP2, renameP1, renameP2, startP2 } from './duel';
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
  POSE_CHARS_MAX,
  TRACE_MAX,
  decodePose,
  encodePose,
  ghostFor,
  liveSplit,
  poseAt,
  sanitizePose,
  scoreTrace,
  sinceAction,
  splitDelta,
  type Ghost,
} from './ghost';
import {
  BOARD_SIZE,
  DEFAULT_EVENT_LABEL,
  EVENT_LABEL_MAX,
  OPEN_PARTITION,
  STORAGE_KEY,
  ladderPartition,
  loadBoard,
  memoryStore,
  projectedPosition,
  sanitizeEventLabel,
  sanitizeTag,
  saveEntry,
  sortEntries,
  type BoardEntry,
} from './leaderboard';
import { dailySeed, hashString, mulberry32 } from './prng';
import {
  CALLOUT_CAP,
  CALLOUT_LIFE,
  CB_PALETTE,
  OKABE_ITO,
  PALETTE,
  Renderer,
  paletteFor,
  pushCallout,
  reticleHud,
  type Callout,
} from './renderer';
import {
  CARD_H,
  CARD_SAFE,
  CARD_W,
  CARD_QR,
  buildMatchCard,
  cardFilename,
  debriefStats,
  formatScore,
  layoutMatchCard,
  matchSpark,
  paintMatchCard,
  rankTone,
  resultSummary,
  type Box,
  type Measure,
} from './matchCard';
import { QR_QUIET, encodeQr, fitQr, reedSolomon } from './qr';
import { TICK_BAND, eventTotals, highlightReadout, readoutAt, sampleAt, scorePace, sparkline, tickLaneY, toPath } from './telemetry';
import {
  DRAG_PX,
  HOLD_MS,
  SHOT_BUFFER,
  SNAP_PX,
  STICK_DEADZONE,
  STICK_RADIUS,
  STICK_ZONE_MIN,
  TAP_MS,
  arcAim,
  fireGesture,
  idlePads,
  isTap,
  pressDown,
  pressMove,
  resolveAim,
  smartTarget,
  spendTouch,
  stickVector,
  stickZone,
  tapTarget,
  touchControlsOn,
  touchFlag,
  touchFrame,
  touchedAfter,
  trailBase,
  veilAim,
  visibleHostiles,
  type TouchPads,
} from './touch';
import type { Act, GameEvent, GameState, InputFrame, MatchResult, PoseAction, PoseSample, TelemetrySample, Vec } from './types';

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
    Array.from({ length: 61 }, (_, t) => ({ t, minRelay: 100, avgRelay: 100, combo: 0, mult: 1, score: 0, threat: 0, events: [] }));

  it('looks up the second that covers the hovered time across 0..60 s', () => {
    const tl = calm();
    for (let t = 0; t <= 60; t++) expect(sampleAt(tl, t)).toBe(t);
    // (26, 27] reads second 27
    expect([26.01, 26.5, 27, 27.01].map((t) => sampleAt(tl, t))).toEqual([27, 27, 27, 28]);
    expect([0.01, -4, Number.NaN, 61, 999].map((t) => sampleAt(tl, t))).toEqual([1, 0, 0, 60, 60]);
  });

  it('formats time, relay integrity, combo and event callouts in a fixed order', () => {
    const tl = calm();
    tl[27] = { ...tl[27], minRelay: 60, avgRelay: 84.3, combo: 18, mult: 3, events: ['lockBreak'] };
    tl[41] = { ...tl[41], minRelay: 0, avgRelay: 38.6, events: ['breach', 'shieldCrack', 'jamCut', 'shieldCrack'] };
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

describe('Peak Clutch Highlights', () => {
  it('replays the same ranked moments at their exact match times and links each to its telemetry sample', () => {
    const match = simulate(cfg(9001), botInput).result!;
    const replay = simulate(cfg(9001), botInput).result!;
    expect(replay).toEqual(match);
    expect(match.highlights).toHaveLength(3);
    expect(new Set(match.highlights.map((h) => h.kind)).size).toBe(3);
    for (const highlight of match.highlights) {
      const readout = highlightReadout(match.timeline, highlight)!;
      expect(readout.cursorT).toBe(highlight.t);
      expect(readout.t).toBe(highlight.t);
      expect(readout.index).toBe(sampleAt(match.timeline, highlight.t));
      expect(readout.text).toContain(`T+${highlight.t.toFixed(2)}s`);
      expect(highlight.t).toBeGreaterThan(0);
      expect(highlight.t).toBeLessThanOrEqual(match.timeSurvived + 1e-8);
    }
    expect(match.highlights.some((h) => h.t % 1 !== 0)).toBe(true);
  });

  it('picks the highest-combo activation, fastest lock and longest timed crack streak, breaking ties by first occurrence', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 500 };
    const core = (combo: number) => {
      s.combo = combo;
      s.comboTimer = 10;
      s.cores.push({ pos: { ...s.player.pos }, ttl: 1 });
      step(s, idleInput());
      return s.t;
    };
    core(2);
    const bestCore = core(10);
    core(10);
    const breakLock = (windup: number) => {
      s.smokes = [];
      s.enemies = [];
      const perch = { x: 640, y: 660 };
      const sn = spawnEnemy(s, 'sniper', perch, { perch, sniperCd: 0 });
      run(s, windup);
      s.player.smokeCd = 0;
      step(s, aimAt(s, { x: 640, y: 580 }, { smoke: true }));
      expect(sn.lockTarget).toBeNull();
      return s.t;
    };
    breakLock(24);
    const quickest = breakLock(6);
    breakLock(6);
    const crack = (count: number) => {
      s.enemies = [];
      for (let i = 0; i < count; i++) spawnEnemy(s, 'breacher', { x: 640 + i * 20, y: 640 });
      s.player.flashCd = 0;
      step(s, aimAt(s, { x: 640, y: 640 }, { flash: true }));
      s.enemies = [];
      return s.t;
    };
    crack(1);
    run(s, 30);
    const streak = crack(2);
    run(s, 181);
    crack(2); // the gap starts a fresh streak
    run(s, 3600);
    expect(s.result!.highlights).toEqual([
      { kind: 'overdrive', t: expect.closeTo(bestCore, 8), combo: 10 },
      { kind: 'lockBreak', t: expect.closeTo(quickest, 8), ms: 100 },
      { kind: 'shieldCrack', t: expect.closeTo(streak, 8), count: 3 },
    ]);
  });

  it('puts a clean finish at the buzzer and omits it after an early overrun', () => {
    const clean = quiet();
    run(clean, 3600);
    expect(clean.result!.highlights).toEqual([{ kind: 'zeroBreach', t: 60 }]);
    const lost = simulate(cfg(5), () => idleInput()).result!;
    expect(lost.timeSurvived).toBeLessThan(60);
    expect(lost.highlights).toEqual([]);
  });
});

// ------------------------------------------------------------ event ladder

describe('local event ladder (event + seed)', () => {
  const HERE = ladderPartition('GDC 2027', challengePartition('C9-GDC27'));
  const entry = (tag: string, score: number, at: number, partition = HERE): BoardEntry => ({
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

  it('keys runs by event label and seed: another event or seed never sees them', () => {
    const store = memoryStore();
    saveEntry(store, entry('C9X', 12000, 1));
    expect(loadBoard(store, HERE).map((e) => e.tag)).toEqual(['C9X']);
    for (const other of [
      ladderPartition('LAN FINALS', challengePartition('C9-GDC27')),
      ladderPartition('GDC 2027', challengePartition('C9-GDC28')),
      ladderPartition('GDC 2027', 'D0318-7F3A'),
      ladderPartition('GDC 2027', OPEN_PARTITION),
    ])
      expect(loadBoard(store, other), other).toEqual([]);
  });

  it('persists through the stored string, as a reload of the cabinet would', () => {
    const before = memoryStore();
    saveEntry(before, entry('C9X', 12000, 1));
    saveEntry(before, entry('ACE', 15000, 2));
    const after = memoryStore();
    after.setItem(STORAGE_KEY, before.getItem(STORAGE_KEY)!);
    expect(loadBoard(after, HERE)).toEqual(loadBoard(before, HERE));
    expect(loadBoard(after, HERE).map((e) => [e.tag, e.score, e.rank])).toEqual([['ACE', 15000, 'A'], ['C9X', 12000, 'B']]);
  });

  it('starts empty, caps at the Top 5 and reports where a run lands', () => {
    const store = memoryStore();
    expect(BOARD_SIZE).toBe(5);
    expect(loadBoard(store, HERE)).toEqual([]);
    expect(projectedPosition(store, HERE, 0)).toBe(1);
    [500, 900, 100, 700, 300].forEach((score, i) => saveEntry(store, entry('ABC', score, i)));
    expect(saveEntry(store, entry('LOW', 50, 9)).position).toBe(0);
    expect(projectedPosition(store, HERE, 50)).toBe(0);
    expect(projectedPosition(store, HERE, 800)).toBe(2);
    const { position, board } = saveEntry(store, entry('TOP', 1000, 10));
    expect(position).toBe(1);
    expect(board.map((e) => e.score)).toEqual([1000, 900, 700, 500, 300]);
  });

  it('sanitizes initials to exactly three A-Z / 0-9 characters', () => {
    expect(['c9x', ' c9x! ', 'a-b-c-d'].map(sanitizeTag)).toEqual(['C9X', 'C9X', 'ABC']);
    for (const bad of ['', 'mx', '<b>', '💥💥💥', 'é€ß']) expect(sanitizeTag(bad), bad).toBeNull();
    const store = memoryStore();
    saveEntry(store, entry('c9x', 100, 1));
    expect(saveEntry(store, entry('??', 900, 2)).position).toBe(0);
    expect(loadBoard(store, HERE).map((e) => e.tag)).toEqual(['C9X']);
  });

  it('drops tampered or malformed stored rows and recomputes ranks', () => {
    const store = memoryStore();
    const row = { partition: HERE, at: 1, peakCombo: 0, accuracy: 0 };
    store.setItem(
      STORAGE_KEY,
      JSON.stringify([null, 42, { ...row, tag: '<b>', score: 5 }, { ...row, tag: 'NEG', score: -5 }, { ...row, tag: 'STR', score: '9' }, { ...row, tag: 'OK1', score: 31000, rank: 'C' }]),
    );
    expect(loadBoard(store, HERE).map((e) => [e.tag, e.rank])).toEqual([['OK1', 'S+']]);
  });

  it('survives corrupted storage', () => {
    const store = memoryStore();
    store.setItem(STORAGE_KEY, '{not json');
    expect(loadBoard(store, HERE)).toEqual([]);
    expect(saveEntry(store, entry('C9X', 1, 1)).position).toBe(1);
  });
});

// ------------------------------------------------------------ score card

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
  highlights: [],
  seedLabel: 'D1231-FFFF',
  mode: 'daily',
  // worst case for the sparkline: ×4 every second and all four tick kinds in every second
  timeline: Array.from({ length: 61 }, (_, t): TelemetrySample => ({
    t,
    minRelay: t % 2 ? 0 : 100,
    avgRelay: 100 - t,
    combo: t * 3,
    mult: t ? 4 : 1,
    score: t * 16_666,
    threat: t,
    events: t ? ['lockBreak', 'shieldCrack', 'jamCut', 'breach'] : [],
  })),
});

/** Conservative text measure for layout tests: 0.62em per glyph (JetBrains Mono is 0.6em). */
const measure: Measure = (font, text) => [...text].length * Number(/(\d+)px/.exec(font)![1]) * 0.62;

const card = (r: MatchResult, tag = 'C9X', event = 'GDC 2027', replay = 'C9-GDC27') =>
  buildMatchCard(r, { tag, event, replay, date: '2027-03-18', link: scanUrl(PUBLIC_PLAY_URL, replay, event) });

const overlaps = (a: Box, b: Box) => a.x < b.x + b.w && b.x < a.x + a.w && a.y < b.y + b.h && b.y < a.y + a.h;
const inside = (a: Box, b: Box) => a.x >= b.x && a.y >= b.y && a.x + a.w <= b.x + b.w && a.y + a.h <= b.y + b.h;

/** Worst-case labels and an empty early loss: the two ends the layout must hold. */
const extremes = () => [
  card(worstCase(), 'WWW', 'W'.repeat(EVENT_LABEL_MAX), 'W'.repeat(SEED_CODE_MAX)),
  card({ ...worstCase(), survived: false, rank: 'C', score: 0, timeSurvived: 4, timeline: [] }, ''),
];

describe('match card data model', () => {
  it('reads rank, seed, peak act and precision / parry / chain off a real match', () => {
    const seed = challengeSeed('C9-GDC27')!.seed;
    const r = simulate(makeConfig({ seed, seedLabel: 'C9-GDC27', mode: 'challenge' }), botInput).result!;
    const m = card(r);
    expect(m).toMatchObject({ seed: 'C9-GDC27', mode: 'CHALLENGE SEED', event: 'GDC 2027', tag: 'C9X', rank: r.rank, peakAct: 3 });
    expect(m.score).toBe(formatScore(r.score));
    expect(m.precision.value).toBe(`${Math.round(r.accuracy * 100)}%`);
    expect(m.precision.detail).toBe(`${r.stats.hits} OF ${r.stats.shots} RAILSHOTS LANDED`);
    expect(m.parry.value).toBe(String(r.stats.locksBroken + r.stats.breachersCracked + r.stats.jammersCancelled));
    expect(m.chain.value).toBe(`×${r.stats.peakCombo}`);
  });

  it('reports the act the run reached and the matching verdict', () => {
    const base = worstCase();
    expect([4, 19.9, 20, 44.9, 45, 60].map((timeSurvived) => card({ ...base, timeSurvived }).peakAct)).toEqual([1, 1, 2, 2, 3, 3]);
    expect(card({ ...base, survived: false }).headline).toBe('RELAY NETWORK OVERRUN');
    expect(card({ ...base, perfectHold: true }).headline).toBe('ZERO-BREACH PERFECT HOLD');
    expect(card(base, '').tag).toBe('---');
    expect((['S+', 'S', 'A', 'B', 'C'] as const).map(rankTone)).toEqual(['amber', 'blue', 'mint', 'chalk', 'crimson']);
  });

  it('lists the eight debrief stats', () => {
    const s = quiet();
    run(s, 60 * 61);
    expect(debriefStats(s.result!).map((x) => x.label)).toContain('LOCKS BROKEN // SMOKE');
    expect(debriefStats(s.result!)).toHaveLength(8);
    expect(card(s.result!).headline).toBe('ZERO-BREACH PERFECT HOLD');
    expect(card(s.result!).score).toBe('005500');
  });

  it('writes a plain-text challenge summary and a safe file name', () => {
    const url = challengeUrl('https://x.test/?booth=1', 'C9-GDC27', 'GDC 2027');
    expect(resultSummary(card(worstCase()), url)).toBe(
      [
        'SKYLINE 9 // RELAY OVERRIDE · GDC 2027',
        'C9X · RANK S+ · 999,999 PTS · PEAK ACT III · RELAYS HELD // CLUTCH SURVIVED',
        'Precision 100% · Parry 297 · Chain ×999 · Relays 3/3',
        'Beat it on the same waves: https://x.test/?seed=C9-GDC27&event=GDC+2027',
      ].join('\n'),
    );
    expect(resultSummary(card(worstCase(), ''), url)).not.toContain('---');
    expect(cardFilename(card(worstCase()))).toBe('skyline9-C9-GDC27-999999.png');
    expect(cardFilename(card(worstCase(), 'C9X', 'GDC', '../x y'))).toBe('skyline9-xy-999999.png');
  });
});

describe('match card score / threat sparkline', () => {
  it('projects the 60 s trace into unit space', () => {
    const tl: TelemetrySample[] = Array.from({ length: 61 }, (_, t) => ({
      t, minRelay: 100, avgRelay: 100, combo: 0, mult: 1, score: t * 100, threat: t % 5, events: [],
    }));
    tl[27].events = ['lockBreak'];
    tl[41].events = ['breach', 'shieldCrack'];
    const sp = matchSpark(tl);
    expect(sp.score).toHaveLength(61);
    expect([sp.score[0], sp.score[30], sp.score[60]]).toEqual([{ x: 0, y: 0 }, { x: 0.5, y: 0.5 }, { x: 1, y: 1 }]);
    expect(sp.threat).toHaveLength(60);
    expect(sp.peakThreat).toBe(4);
    expect(Math.max(...sp.threat.map((b) => b.y))).toBe(1);
    expect(sp.parries).toEqual([26.5 / 60, 40.5 / 60]);
    expect(sp.breaches).toEqual([40.5 / 60]);
    expect(matchSpark([])).toEqual({ score: [], threat: [], parries: [], breaches: [], peakThreat: 0 });
  });

  it('records score and hostiles every second and closes on the final score, bonuses included', () => {
    const r = simulate(cfg(9001), botInput).result!;
    expect(r.timeline[60].score).toBe(r.score);
    expect(r.timeline[59].score).toBeLessThanOrEqual(r.baseScore);
    for (let i = 1; i < r.timeline.length; i++) expect(r.timeline[i].score).toBeGreaterThanOrEqual(r.timeline[i - 1].score);
    expect(Math.max(...r.timeline.map((x) => x.threat))).toBeGreaterThan(0);
    const lost = simulate(cfg(5), () => idleInput()).result!;
    expect(lost.survived).toBe(false);
    expect(lost.timeline[lost.timeline.length - 1].score).toBe(lost.score);
  });
});

describe('match card 1200×675 layout', () => {
  it('keeps every text run inside the safe frame with no overlaps, worst case included', () => {
    for (const m of extremes()) {
      const L = layoutMatchCard(m, measure);
      expect([L.width, L.height]).toEqual([1200, 675]);
      expect([CARD_W, CARD_H]).toEqual([1200, 675]);
      for (const t of L.texts) {
        expect(inside(t.box, CARD_SAFE), t.id).toBe(true);
        expect(t.size, t.id).toBeGreaterThanOrEqual(9);
      }
      for (let i = 0; i < L.texts.length; i++)
        for (let j = i + 1; j < L.texts.length; j++)
          expect(overlaps(L.texts[i].box, L.texts[j].box), `${L.texts[i].id} × ${L.texts[j].id}`).toBe(false);
    }
  });

  it('seats labels in their panels and every plot mark inside the sparkline box', () => {
    for (const m of extremes()) {
      const L = layoutMatchCard(m, measure);
      const run = (id: string) => L.texts.find((t) => t.id === id)!.box;
      for (const b of [L.badge, L.crest, L.pilot, L.spark, ...L.actBar, ...L.plates]) expect(inside(b, CARD_SAFE)).toBe(true);
      for (const b of [L.pilot, ...L.plates]) expect(overlaps(b, L.crest)).toBe(false);
      expect(inside(run('event'), L.badge)).toBe(true);
      expect(inside(run('rank'), L.crest) && inside(run('rankLabel'), L.crest)).toBe(true);
      expect(inside(run('tag'), L.pilot)).toBe(true);
      ['precision', 'parry', 'chain'].forEach((key, i) => {
        for (const part of ['label', 'value', 'detail']) expect(inside(run(`${key}.${part}`), L.plates[i]), `${key}.${part}`).toBe(true);
      });
      expect(inside(L.plot, L.spark)).toBe(true);
      // markers and curves live in the plot, so they can never strike through an act label
      for (const id of ['act1', 'act2', 'act3']) expect(overlaps(run(id), L.plot), id).toBe(false);
      for (const p of L.line) expect(inside({ ...p, w: 0, h: 0 }, L.plot)).toBe(true);
      for (const bar of L.bars) expect(inside(bar, L.plot)).toBe(true);
      for (const x of [...L.parries, ...L.breaches, ...L.dividers]) expect(x >= L.plot.x && x <= L.plot.x + L.plot.w).toBe(true);
    }
  });

  it.each([
    [10000, 22450, 'p2', 12450, '2P BOOTH DUEL WINNER · P2 WWW · +12,450 OVER P1 XXX · SAME SEED'],
    [999999, 0, 'p1', 999999, '2P BOOTH DUEL WINNER · P1 XXX · +999,999 OVER P2 WWW · SAME SEED'],
    [999999, 999999, 'tie', 0, '2P BOOTH DUEL TIE · P1 XXX / P2 WWW · 999,999 EACH · SAME SEED'],
  ])('paints the decided duel (%s vs %s) inside the safe frame beside the original QR', (p1, p2, winner, margin, stamp) => {
    const cfg = makeConfig({ seed: 7, mode: 'challenge' });
    const state = createGame(cfg);
    const replay = 'W'.repeat(SEED_CODE_MAX);
    const event = 'W'.repeat(EVENT_LABEL_MAX);
    const r = { ...worstCase(), seedLabel: replay, mode: 'challenge' as const };
    const options = { tag: 'WWW', event, replay, date: '2027-03-18', link: scanUrl(PUBLIC_PLAY_URL, replay, event) };
    const p1State = { ...state, result: { ...r, score: p1 } };
    const p2State = { ...state, result: { ...r, score: p2 } };
    const initial = createDuel({ mode: 'challenge', seed: cfg.seed, seedLabel: replay });
    const handoff = renameP1(finishP1(initial, p1State), 'XXX');
    const p2Live = startP2(handoff);
    const solo = layoutMatchCard(buildMatchCard(r, options), measure);
    for (const duel of [initial, handoff, p2Live]) {
      const model = buildMatchCard(r, { ...options, duel });
      expect(model.duel).toBeNull();
      expect(layoutMatchCard(model, measure)).toEqual(solo);
    }
    const duel = renameP2(finishP2(p2Live, p2State), 'WWW');
    const model = buildMatchCard(p2State.result, { ...options, duel });
    expect(model.duel).toEqual({ winner, margin, stamp });
    for (const palette of [PALETTE, CB_PALETTE]) {
      const layout = layoutMatchCard(model, measure, palette);
      const verdict = layout.texts.find((t) => t.id === 'duelVerdict')!;
      expect(verdict.text).toBe(stamp);
      expect(verdict.size).toBeGreaterThanOrEqual(12);
      expect(inside(verdict.box, layout.duel!)).toBe(true);
      expect(inside(layout.duel!, CARD_SAFE)).toBe(true);
      expect(layout.texts.every((t) => t === verdict || !overlaps(t.box, layout.duel!))).toBe(true);
      expect(layout.qr).toEqual(solo.qr);
      expect(layout.qr).not.toBeNull();
      expect(overlaps(layout.duel!, layout.qr!)).toBe(false);
      const calls: Parameters<typeof fakeCanvas>[0] = [];
      paintMatchCard(fakeCanvas(calls).getContext() as unknown as CanvasRenderingContext2D, model, layout, palette);
      expect(calls.some((c) => c.op === 'fillText' && c.args[0] === stamp)).toBe(true);
      expect(calls.some((c) => c.op === 'fillRect' && c.fill === '#ffffff' && c.args[0] === layout.qr!.x)).toBe(true);
    }
  });

  it('carries the event badge, seed, replay code and headline stats, and paints every run', () => {
    const m = card(simulate(cfg(5), botInput).result!);
    const L = layoutMatchCard(m, measure);
    const text = Object.fromEntries(L.texts.map((t) => [t.id, t.text]));
    expect(text).toMatchObject({ event: 'GDC 2027', rank: m.rank, score: m.score, peakNum: 'III', tag: 'C9X', 'chain.value': m.chain.value });
    expect(text.seed).toBe('OPEN PLAY TEST  ·  2027-03-18');
    expect(text.replay).toContain('?seed=C9-GDC27');

    const drawn = new Set<string>();
    const g = new Proxy({} as Record<string | symbol, unknown>, {
      get: (t, k) =>
        k in t ? t[k] : k === 'fillText' ? (str: string) => drawn.add(str) : () => ({ addColorStop: () => undefined }),
    }) as unknown as CanvasRenderingContext2D;
    paintMatchCard(g, m, L);
    expect(drawn).toEqual(new Set(L.texts.map((t) => t.text)));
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

  it('keeps challenge ladders apart and prints the code on the match card', () => {
    expect(challengePartition('OPEN-PLAY')).not.toBe(OPEN_PARTITION);
    const code = 'W'.repeat(SEED_CODE_MAX);
    const model = card({ ...worstCase(), mode: 'challenge', seedLabel: code }, 'WWW', 'W'.repeat(EVENT_LABEL_MAX), code);
    const header = layoutMatchCard(model, measure).texts.find((t) => t.id === 'seed')!;
    expect(header.text).toContain(`CHALLENGE SEED ${code}`);
    expect(inside(header.box, CARD_SAFE)).toBe(true);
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
  const gains: Array<{ set: number[]; ramps: number[]; cancelled: number[] }> = [];
  const noop = () => undefined;
  const param = () => ({ value: 0, cancelScheduledValues: noop, setValueAtTime: noop, exponentialRampToValueAtTime: noop, setTargetAtTime: noop });
  const node = <T extends object>(extra: T) => ({ connect: <N>(to: N) => to, start: noop, stop: noop, ...extra });
  class Context {
    state = 'running';
    currentTime = 0;
    sampleRate = 8;
    destination = {};
    resume = () => Promise.resolve();
    createDynamicsCompressor = () => node({ threshold: param(), ratio: param() });
    createGain = () => {
      const log = { set: [] as number[], ramps: [] as number[], cancelled: [] as number[] };
      gains.push(log);
      return node({ gain: {
        ...param(),
        setValueAtTime: (value: number) => void log.set.push(value),
        exponentialRampToValueAtTime: (value: number) => void log.ramps.push(value),
        cancelScheduledValues: (time: number) => void log.cancelled.push(time),
      } });
    };
    createBiquadFilter = () => node({ type: '', frequency: param(), Q: param() });
    createBuffer = (_channels: number, length: number) => ({ getChannelData: () => new Float32Array(length) });
    createBufferSource = () => node({ buffer: null });
    createOscillator = () => node({ type: '', frequency: { ...param(), setValueAtTime: (hz: number) => void tones.push(hz) } });
  }
  return { tones, gains, Context };
}

const AT: Vec = { x: 0, y: 0 };
const EVERY_SOUND: GameEvent[] = [
  { type: 'shot', a: AT, b: AT, pierce: true },
  { type: 'kill', pos: AT, kind: 'rusher', points: 100, combo: 7, multiplier: 2 },
  { type: 'comboTier', multiplier: 4, pos: AT, angle: 0 },
  { type: 'smoke', pos: AT, r: 78 },
  { type: 'flash', pos: AT, angle: 0, affected: 1 },
  { type: 'deflect', pos: AT, angle: 0 },
  { type: 'crack', pos: AT, angle: 0 },
  { type: 'lockBroken', pos: AT, points: 250 },
  { type: 'sniperFire', a: AT, b: AT, target: 'player' },
  { type: 'playerHit', pos: AT },
  { type: 'relayHit', relay: 0, amount: 12 },
  { type: 'breach', relay: 0 },
  { type: 'core', pos: AT, angle: 0 },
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

  it('escalates the live tension by act and cuts the synth envelope immediately on mute or exit', () => {
    const { tones, gains, Context } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    const audio = new ArcadeAudio();
    audio.setTension(1, 0);
    expect(tones).toEqual([]);
    audio.unlock();
    audio.setTension(1, 0);
    audio.setTension(1, 0.2); // the same beat and pitch are already playing
    audio.setTension(1, 0.9);
    audio.setTension(2, 20);
    audio.setTension(2, 20.54);
    audio.setTension(3, 45);
    audio.setTension(3, 45.1);
    audio.setTension(3, 45.17);
    expect(tones).toEqual([110, 110, 146.83, 146.83 * 1.5, 68, 68 * 0.88]);
    expect(gains[2].ramps.filter((n) => n > 0.001)).toEqual([0.035, 0.035, 0.05, 0.05, 0.11, 0.11 * 0.68]);

    audio.setEnabled(false);
    const count = gains[2].cancelled.length;
    audio.setTension(3, 45.67);
    expect(tones).toHaveLength(6);
    expect(gains[0].set.at(-1)).toBe(0);
    expect(gains[2].set.at(-1)).toBe(0);
    expect(gains[2].cancelled).toHaveLength(count);
    audio.setEnabled(true);
    audio.setTension(3, 45.67);
    expect(tones.at(-1)).toBe(68);
    audio.playEvent({ type: 'end', survived: false });
    expect(gains[2].cancelled).toHaveLength(count + 2);
    expect(gains[2].set.at(-1)).toBe(0);
  });

  it('starts each combo tier-up higher, and mute schedules nothing', () => {
    const { tones, Context } = fakeAudio();
    vi.stubGlobal('AudioContext', Context);
    const audio = new ArcadeAudio();
    audio.unlock();
    const roots = [2, 3, 4].map((multiplier) => {
      tones.length = 0;
      audio.playEvent({ type: 'comboTier', multiplier, pos: AT, angle: 0 });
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

// ------------------------------------------------------------------ booth mode

describe('?booth=1 booth mode', () => {
  it('turns on for booth=1 and nothing else', () => {
    expect(boothFlag('?booth=1')).toBe(true);
    expect(boothFlag('?seed=C9-GDC27&event=GDC+2027&booth=1')).toBe(true);
    for (const query of ['', '?booth', '?booth=', '?booth=0', '?booth=yes', '?BOOTH=1', '?warm=1']) expect(boothFlag(query), query).toBe(false);
  });

  it('adds booth=1 to the link helper, keeping seed and event', () => {
    const url = challengeUrl('https://x.test/skyline9/?qa&warm=9#top', 'C9-GDC27', 'GDC 2027', { booth: true });
    expect(url).toBe('https://x.test/skyline9/?seed=C9-GDC27&event=GDC+2027&booth=1');
    expect(boothFlag(new URL(url).search)).toBe(true);
    // a Daily Seed cabinet carries no seed, so it keeps rotating daily
    expect(challengeUrl('https://x.test/?seed=OLD', null, null, { booth: true })).toBe('https://x.test/?booth=1');
    // a link shared with a friend never drops their screen into booth mode
    expect(challengeUrl('https://x.test/?booth=1', 'C9', null)).toBe('https://x.test/?seed=C9');
  });
});

describe('press any key, instant rematch and arcade initials', () => {
  it('drops in on any key except staff hotkeys, modifiers, shortcuts and held keys', () => {
    for (const key of ['a', 'w', 'r', 'R', '9', '.', ' ', 'Enter', 'ArrowUp', 'Backspace']) expect(attractKeyStarts({ key }), key).toBe(true);
    for (const key of ['n', 'N', 'k', 'f', 'm', 'g', 'c', 'C', 'Escape', 'Tab', 'Shift', 'Control', 'Alt', 'Meta', 'CapsLock', 'F5', 'F11'])
      expect(attractKeyStarts({ key }), key).toBe(false);
    for (const held of [{ repeat: true }, { metaKey: true }, { ctrlKey: true }, { altKey: true }])
      expect(attractKeyStarts({ key: 'r', ...held })).toBe(false);
  });

  const fresh = { tag: '', locked: false, armed: false };

  it('R rematches at once on the Match Report unless initials are mid-entry', () => {
    expect(resultsKey({ key: 'r' }, fresh, false)).toEqual({ type: 'rematch' }); // no settle delay
    expect(resultsKey({ key: 'R' }, { tag: 'C9X', locked: false, armed: false }, false)).toEqual({ type: 'rematch' });
    expect(resultsKey({ key: 'r' }, { tag: 'C9X', locked: true, armed: true }, false)).toEqual({ type: 'rematch' });
    expect(resultsKey({ key: 'r' }, { tag: 'MA', locked: false, armed: false }, true)).toEqual({ type: 'type', char: 'R' });
    expect(resultsKey({ key: 'r' }, { ...fresh, armed: true }, true)).toEqual({ type: 'type', char: 'R' });
    expect(resultsKey({ key: 'r', repeat: true }, fresh, true)).toEqual({ type: 'none' });
    expect(resultsKey({ key: 'r', metaKey: true }, fresh, true)).toEqual({ type: 'none' });
  });

  it('types, erases, locks and leaves', () => {
    const act = (key: string, entry = fresh, settled = true, repeat = false) => resultsKey({ key, repeat }, entry, settled).type;
    expect(resultsKey({ key: 'c' }, fresh, true)).toEqual({ type: 'type', char: 'C' });
    expect([act('j', fresh, false), act('w', fresh, true, true)]).toEqual(['none', 'none']); // tapped or held at the buzzer
    expect(act('x', { tag: 'C9X', locked: false, armed: true })).toBe('none');
    expect([act('Backspace'), act('Backspace', { tag: 'C9X', locked: true, armed: true })]).toEqual(['erase', 'none']);
    expect([act('Enter'), act('Escape'), act(' '), act(' ', fresh, false)]).toEqual(['enter', 'attract', 'rematch', 'none']);
  });

  it('dials three initials on a D-pad', () => {
    let entry = { tag: '', cursor: 0 };
    const press = (...moves: DialMove[]) => moves.forEach((m) => (entry = dialInitials(entry.tag, entry.cursor, m)));
    press('right'); // nothing to skip past yet
    expect(entry).toEqual({ tag: '', cursor: 0 });
    press('up', 'up', 'up');
    expect(entry).toEqual({ tag: 'C', cursor: 0 });
    press('right', 'down', 'down'); // empty slot starts at A, then wraps to 9
    expect(entry).toEqual({ tag: 'C9', cursor: 1 });
    press('right', 'up', 'right', 'right');
    expect(entry).toEqual({ tag: 'C9A', cursor: 2 });
    press('down', 'left', 'left', 'left', 'up');
    expect(entry).toEqual({ tag: 'D99', cursor: 0 });
  });

  it('maps Start, the D-pad and X for the Match Report, edge-triggered', () => {
    const down = pad(undefined, { [PAD_BUTTON.START]: 1, [PAD_BUTTON.UP]: 1 });
    const first = padStep(releasedButtons(), down);
    expect(first.menuPressed).toMatchObject({ start: true, up: true, lock: false });
    expect(first.active).toBe(true);
    expect(padStep(first.buttons, down, first.menu).menuPressed).toMatchObject({ start: false, up: false });
    expect(readPad(pad(undefined, { [PAD_BUTTON.A]: 1 })).menu.start).toBe(false); // A is confirm, not Start
    expect(readPad(pad(undefined, { [PAD_BUTTON.X]: 1 })).menu.lock).toBe(true);
    expect(padStep(releasedButtons(), pad(undefined, { [PAD_BUTTON.LEFT]: 1 })).active).toBe(true);
  });
});

// ------------------------------------------------------------- booth autopilot

describe('booth autopilot decisions', () => {
  it('is a pure function of state: same state, same input, nothing mutated', () => {
    const s = createGame(cfg(2027));
    run(s, 60 * 24, botInput);
    const before = structuredClone(s);
    expect(botInput(s)).toEqual(botInput(s));
    expect(s).toEqual(before);
  });

  /** An unkillable sniper locking a drone whose smoke is still cooling down, with a wall one step away. */
  const pinned = () => {
    const s = quiet();
    s.player.pos = { x: 840, y: 370 };
    s.player.smokeCd = 6;
    const sniper = spawnEnemy(s, 'sniper', { x: 1060, y: 200 }, { perch: { x: 1060, y: 200 }, sniperCd: 0, hp: 99 });
    return { s, sniper };
  };

  it('ducks behind cover when it cannot smoke a lock', () => {
    const idle = pinned().s;
    run(idle, 90);
    expect(idle.stats.playerHits).toBe(1); // standing still gets hit

    const { s, sniper } = pinned();
    run(s, 40, botInput);
    expect(wallsClear(sniper.pos, s.player.pos)).toBe(false);
    run(s, 50, botInput);
    expect(s.stats.playerHits).toBe(0);
  });

  it('picks a reachable point that a wall really hides, or none in the open', () => {
    const from = { x: 840, y: 370 };
    const threat = { x: 1060, y: 200 };
    const spot = coverPoint(from, threat)!;
    expect(wallsClear(from, spot)).toBe(true);
    expect(wallsClear(threat, spot)).toBe(false);
    expect(coverPoint({ x: 80, y: 660 }, { x: 80, y: 650 })).toBeNull(); // no wall within reach
  });

  it('rotates between all three relays while nothing is attacking', () => {
    const s = quiet();
    const visited = new Set<string>();
    for (let i = 0; i < 60 * 10; i++) {
      step(s, botInput(s));
      for (const r of s.relays) if (Math.hypot(r.pos.x - s.player.pos.x, r.pos.y - s.player.pos.y) < 130) visited.add(r.id);
    }
    expect([...visited].sort()).toEqual(['ALPHA', 'BRAVO', 'CENTER']);
  });
});

// ------------------------------------------------------- ghost split pacing

/** A telemetry sample with only the fields the ghost trace reads. */
const at = (t: number, score: number): TelemetrySample => ({ t, score, minRelay: 100, avgRelay: 100, combo: 0, mult: 1, threat: 0, events: [] });

const RACE = ladderPartition('GDC 2027', challengePartition('C9-GDC27'));
const run1 = (tag: string, score: number, when: number, trace?: number[]): BoardEntry => ({
  tag,
  score,
  rank: rankFor(score),
  partition: RACE,
  peakCombo: 10,
  accuracy: 0.5,
  at: when,
  ...(trace && { trace }),
});

describe('ghost trace: 1 Hz score on the booth ladder', () => {
  it('records one integer per second, t = 0..60, closing on the final score with bonuses', () => {
    const r = simulate(cfg(9001), botInput).result!;
    const trace = scoreTrace(r.timeline);
    expect(TRACE_MAX).toBe(61);
    expect(trace).toHaveLength(TRACE_MAX);
    expect(trace.every((v) => Number.isInteger(v))).toBe(true);
    expect([trace[0], trace[60]]).toEqual([0, r.score]);
    trace.forEach((v, t) => expect(v).toBe(r.timeline[t].score));
    for (let t = 1; t < trace.length; t++) expect(trace[t]).toBeGreaterThanOrEqual(trace[t - 1]);
  });

  it('puts the fractional closing sample of an overrun on the next whole second', () => {
    expect(scoreTrace([at(0, 0), at(1, 100), at(2, 200), at(3, 300), at(3.47, 900)])).toEqual([0, 100, 200, 300, 900]);
    const lost = simulate(cfg(5), () => idleInput()).result!;
    const trace = scoreTrace(lost.timeline);
    expect(lost.survived).toBe(false);
    expect(trace).toHaveLength(Math.ceil(lost.timeSurvived) + 1);
    expect(trace[trace.length - 1]).toBe(lost.score);
  });

  it('persists with each Top 5 entry through a reload, and only the Top 5', () => {
    const before = memoryStore();
    for (let i = 1; i <= 7; i++) saveEntry(before, run1(`P0${i}`, i * 1000, i, [0, i * 1000]));
    const after = memoryStore();
    after.setItem(STORAGE_KEY, before.getItem(STORAGE_KEY)!);
    expect(loadBoard(after, RACE).map((e) => [e.tag, e.trace])).toEqual([7, 6, 5, 4, 3].map((i) => [`P0${i}`, [0, i * 1000]]));
    const stored = JSON.parse(after.getItem(STORAGE_KEY)!) as BoardEntry[];
    expect(stored).toHaveLength(7);
    expect(stored.filter((e) => e.trace).map((e) => e.tag)).toEqual(['P07', 'P06', 'P05', 'P04', 'P03']);
  });

  it('reads pre-v2.5 entries without a trace unchanged, next to new ones', () => {
    // the exact row shape v2.4 wrote
    const legacy = { tag: 'OLD', score: 50000, rank: 'S+', partition: RACE, peakCombo: 61, accuracy: 0.8, at: 1 };
    const store = memoryStore();
    store.setItem(STORAGE_KEY, JSON.stringify([legacy]));
    expect(loadBoard(store, RACE)).toEqual([legacy]);
    expect('trace' in loadBoard(store, RACE)[0]).toBe(false);

    const { position, board } = saveEntry(store, run1('NEW', 12000, 2, [0, 12000]));
    expect(position).toBe(2);
    expect(board[0]).toEqual(legacy);
    expect(board[1].trace).toEqual([0, 12000]);
    // the #1 has no trace, so there is no ghost: #2 is never passed off as "vs #1"
    expect(ghostFor(board, 'challenge')).toBeNull();
    expect(projectedPosition(store, RACE, 60000)).toBe(1);
  });

  it('drops a tampered trace but keeps the row', () => {
    const bad: unknown[] = ['0,1,2', {}, [], [1, -1], [0, '2'], [null], [0, true], new Array(TRACE_MAX + 1).fill(1)];
    for (const trace of bad) {
      const store = memoryStore();
      store.setItem(STORAGE_KEY, JSON.stringify([{ ...run1('BAD', 100, 1), trace }]));
      expect(loadBoard(store, RACE), JSON.stringify(trace)).toEqual([run1('BAD', 100, 1)]);
    }
    const store = memoryStore();
    saveEntry(store, run1('FLT', 11, 1, [0, 10.6]));
    expect(loadBoard(store, RACE)[0].trace).toEqual([0, 11]);
  });
});

describe('live split delta vs #1', () => {
  const trace = [0, 500, 1800, 2400];

  it('reads ahead, behind, tied and no-trace exactly', () => {
    expect(splitDelta(trace, 2, 3220)).toEqual({ status: 'ahead', delta: 1420, text: '+1,420 vs #1' });
    expect(splitDelta(trace, 2, 1120)).toEqual({ status: 'behind', delta: -680, text: '\u2212680 vs #1' });
    expect(splitDelta(trace, 3, 2400)).toEqual({ status: 'tied', delta: 0, text: '\u00b10 vs #1' });
    for (const none of [null, undefined, []])
      expect(splitDelta(none, 10, 999)).toEqual({ status: 'no-trace', delta: 0, text: 'RANK PACE' });
    // second 2.9 is still second 2, and a run that ended early holds its final score
    expect(splitDelta(trace, 2.9, 1800).status).toBe('tied');
    expect(splitDelta(trace, 45, 2500).delta).toBe(100);
  });

  it('compares both scores at the last whole second, then final against final', () => {
    const s = quiet();
    run(s, 90); // t = 1.5 s
    s.score = 5000;
    expect(liveSplit(s, trace).delta).toBe(-500); // still second 1: 0 against 500
    run(s, 30); // t = 2 s
    expect(liveSplit(s, trace).delta).toBe(3200); // 5,000 against 1,800
    const done = quiet();
    run(done, 60 * 61);
    expect(done.result!.score).toBe(5500);
    expect(liveSplit(done, [0, 6000])).toMatchObject({ status: 'behind', delta: -500 });
  });

  it('stays at ±0 on every tick of an identical replay of the same seed', () => {
    const ghost = scoreTrace(simulate(cfg(9001), botInput).result!.timeline);
    const s = createGame(cfg(9001));
    const seen = new Set<string>();
    while (s.phase === 'playing') {
      step(s, botInput(s));
      seen.add(liveSplit(s, ghost).text);
    }
    expect([...seen]).toEqual(['\u00b10 vs #1']);
  });

  it('races the #1 only on a seeded ladder', () => {
    const board = [run1('C9X', 900, 1, [0, 900]), run1('NOV', 500, 2, [0, 500])];
    for (const mode of ['daily', 'challenge'] as const) expect(ghostFor(board, mode)).toEqual({ tag: 'C9X', trace: [0, 900] });
    // Open Play rolls a new seed every run, so its shared ladder is not "the same waves"
    expect(ghostFor(board, 'open')).toBeNull();
    expect(ghostFor(board, 'attract')).toBeNull();
    expect(ghostFor([], 'daily')).toBeNull();
  });
});

// ------------------------------------------------------- live ghost drone

describe('ghost drone: the #1 run flies beside you', () => {
  const BOOTH = makeConfig({ seed: challengeSeed('C9-GDC27')!.seed, seedLabel: 'C9-GDC27', mode: 'challenge' });
  /** A strong run on the booth seed. Not a preview, so it may be locked like a person's. */
  const champion = simulate(BOOTH, botInput);
  const flight = encodePose(champion.pose);
  const sample = (x: number, y: number, aim = 0, action: PoseAction = 0): PoseSample => ({ x, y, aim, action });

  it('records the drone every 0.1 s of match time, t = 0 through 60, hit-stops included', () => {
    const s = createGame(BOOTH);
    expect(s.pose).toEqual([sample(s.player.pos.x, s.player.pos.y, -Math.PI / 2)]);
    let window = 0;
    let frozen = 0;
    while (s.phase === 'playing') {
      const seen = s.pose.length;
      frozen += s.hitStop > 0 ? 1 : 0;
      step(s, botInput(s));
      for (const ev of s.events) window = Math.max(window, ev.type === 'flash' ? 3 : ev.type === 'smoke' ? 2 : ev.type === 'shot' ? 1 : 0);
      if (s.pose.length === seen) continue;
      expect(s.t).toBeCloseTo(seen / 10, 6);
      expect(s.pose[seen]).toEqual({ x: s.player.pos.x, y: s.player.pos.y, aim: s.player.aim, action: window });
      window = 0;
    }
    expect(POSE_MAX).toBe(601);
    expect(s.pose).toHaveLength(POSE_MAX);
    expect(frozen).toBeGreaterThan(0); // the freeze-frames never skew the grid
    expect(s.pose).toEqual(champion.pose); // same seed + same inputs, same flight
  });

  it('tags each window with the strongest action: flash over smoke over shot', () => {
    const s = quiet();
    const aim = () => aimAt(s, { x: 640, y: 100 });
    /** One 0.1 s window opening on `extra`, after two quiet ones that let the railshot recharge. */
    const windowWith = (extra: Partial<InputFrame>) => {
      run(s, 12, aim);
      step(s, { ...aim(), ...extra });
      const events = s.events.map((e) => e.type);
      run(s, 5, aim);
      return { events, action: s.pose[s.pose.length - 1].action };
    };
    expect(windowWith({ fire: true })).toEqual({ events: ['shot'], action: POSE_ACTION.shot });
    expect(windowWith({ fire: true, smoke: true })).toEqual({ events: ['smoke', 'shot'], action: POSE_ACTION.smoke });
    expect(windowWith({ fire: true, flash: true })).toEqual({ events: ['flash', 'shot'], action: POSE_ACTION.flash });
    expect(windowWith({})).toEqual({ events: [], action: POSE_ACTION.none });
  });

  it('packs a 60 s flight into 2.4 KB and unpacks it to within a pixel and a half', () => {
    expect(POSE_CHARS_MAX).toBe(2406);
    expect(flight).toHaveLength(POSE_CHARS_MAX);
    expect(flight).toMatch(/^1\.[A-Za-z0-9_-]+$/);
    const back = decodePose(flight);
    expect(back).toHaveLength(champion.pose.length);
    back.forEach((p, i) => {
      const was = champion.pose[i];
      expect(Math.abs(p.x - was.x)).toBeLessThanOrEqual(WORLD.w / 511 / 2 + 1e-9);
      expect(Math.abs(p.y - was.y)).toBeLessThanOrEqual(WORLD.h / 255 / 2 + 1e-9);
      expect(Math.abs(angleDiff(p.aim, was.aim))).toBeLessThanOrEqual(Math.PI / 32 + 1e-9);
      expect(p.action).toBe(was.action);
    });
    expect(encodePose(back)).toBe(flight); // stable through any number of reloads
    // an overrun flight is as long as the run
    const lost = simulate(cfg(5), () => idleInput());
    expect(decodePose(encodePose(lost.pose))).toHaveLength(Math.floor(lost.result!.timeSurvived * 10 + 1e-6) + 1);
  });

  it('drops a tampered or oversized flight on load, keeping the row and its split', () => {
    const bad: unknown[] = [
      42, null, true, {}, [], ['1.AAAA'], '', '1.', 'AAAA', '2.AAAA', '1.AAA', '1.AAAAA', '1.AA=A', '1.AA A', ' 1.AAAA', '1.AAAA<b>',
      `1.${'AAAA'.repeat(POSE_MAX + 1)}`, // one sample past 60 s
      `1.${'A'.repeat(1_000_000)}`,
    ];
    for (const pose of bad) {
      const store = memoryStore();
      store.setItem(STORAGE_KEY, JSON.stringify([{ ...run1('BAD', 100, 1, [0, 100]), pose }]));
      const label = JSON.stringify(pose).slice(0, 40);
      expect(loadBoard(store, RACE), label).toEqual([run1('BAD', 100, 1, [0, 100])]);
      expect(decodePose(pose), label).toEqual([]);
      expect(ghostFor(loadBoard(store, RACE), 'challenge'), label).toEqual({ tag: 'BAD', trace: [0, 100] });
    }
    expect(sanitizePose(`1.${'_'.repeat(4 * POSE_MAX)}`)).toBeDefined(); // the longest legal flight
    // every legal group decodes to a spot inside the arena
    expect(decodePose('1.____')).toEqual([sample(WORLD.w, WORLD.h, expect.closeTo(-Math.PI / 16, 9), 3)]);
  });

  it('stores one flight per ladder, the #1\'s, and gives it up before a score when storage is full', () => {
    const store = memoryStore();
    for (let i = 1; i <= 7; i++) saveEntry(store, { ...run1(`P0${i}`, i * 1000, i, [0, i * 1000]), pose: flight });
    saveEntry(store, { ...run1('DAY', 10, 8, [0, 10]), partition: ladderPartition('GDC 2027', 'D0318-7F3A'), pose: flight });
    const stored = JSON.parse(store.getItem(STORAGE_KEY)!) as BoardEntry[];
    expect(stored.filter((e) => e.pose).map((e) => e.tag).sort()).toEqual(['DAY', 'P07']);

    const inner = memoryStore();
    const full = {
      getItem: inner.getItem,
      setItem: (k: string, v: string) => {
        if (v.length > 2000) throw new Error('QuotaExceededError');
        inner.setItem(k, v);
      },
    };
    expect(saveEntry(full, { ...run1('C9X', 900, 1, [0, 900]), pose: flight }).position).toBe(1);
    expect(loadBoard(full, RACE)).toEqual([run1('C9X', 900, 1, [0, 900])]);
  });

  it('loads v2.8 rows, which have no flight, and races their split without a drone', () => {
    // the exact row shape v2.8 wrote
    const v28 = { tag: 'NOV', score: 5300, rank: 'C', partition: RACE, peakCombo: 12, accuracy: 0.4, at: 1, trace: [0, 100, 5300] };
    const store = memoryStore();
    store.setItem(STORAGE_KEY, JSON.stringify([v28]));
    expect(loadBoard(store, RACE)).toEqual([v28]);
    expect('pose' in loadBoard(store, RACE)[0]).toBe(false);
    const ghost = ghostFor(loadBoard(store, RACE), 'challenge')!;
    expect(ghost).toEqual({ tag: 'NOV', trace: [0, 100, 5300] });
    expect('pose' in ghost).toBe(false);

    // a new #2 never flies in the #1's place
    const second = saveEntry(store, { ...run1('C9A', 100, 2, [0, 100]), pose: flight });
    expect([second.position, second.board.some((e) => e.pose)]).toEqual([2, false]);
    expect(loadBoard(store, RACE)[0]).toEqual(v28);
    // a new #1 brings its flight
    saveEntry(store, { ...run1('C9X', 9000, 3, [0, 9000]), pose: flight });
    expect(ghostFor(loadBoard(store, RACE), 'challenge')!.pose).toHaveLength(POSE_MAX);
    // Open Play never races a ghost, flight or not
    expect(ghostFor(loadBoard(store, RACE), 'open')).toBeNull();
  });

  it('interpolates between samples, turning the shortest way, and holds both ends', () => {
    const pose = [sample(0, 0, 3), sample(10, 20, -3), sample(10, 0, -3)];
    expect(poseAt(pose, 0.025)).toEqual({ x: 2.5, y: 5, aim: expect.closeTo(3 + (2 * Math.PI - 6) / 4, 9) });
    expect(poseAt(pose, 0.15)).toEqual({ x: 10, y: expect.closeTo(10, 9), aim: -3 });
    for (const [t, p] of [[-1, pose[0]], [Number.NaN, pose[0]], [0, pose[0]], [0.2, pose[2]], [60, pose[2]]] as const)
      expect(poseAt(pose, t), String(t)).toEqual({ x: p.x, y: p.y, aim: p.aim });
    expect(poseAt([], 1)).toBeNull();
    // the effects read the window that was open at t
    const acted = [sample(0, 0), sample(0, 0, 0, 2), sample(0, 0), sample(0, 0)];
    expect(sinceAction(acted, 0.05, 2, 0.6)).toBeCloseTo(0.05, 9);
    expect(sinceAction(acted, 0.3, 2, 0.6)).toBeCloseTo(0.3, 9);
    expect(sinceAction(acted, 0.3, 2, 0.1)).toBeNull();
    expect(sinceAction(acted, 0.3, 3, 0.6)).toBeNull();
  });

  it('stays on the real drone through all 60 s, at every fixed step and in between', () => {
    const ghost = decodePose(flight);
    const s = createGame(BOOTH);
    let ticks = 0;
    let total = 0;
    let worst = 0;
    while (s.phase === 'playing') {
      step(s, botInput(s));
      const off = dist(poseAt(ghost, s.t)!, s.player.pos);
      ticks += 1;
      total += off;
      worst = Math.max(worst, off);
    }
    expect(ticks).toBeGreaterThanOrEqual(3600);
    expect(total / ticks).toBeLessThan(2); // px, on average
    expect(worst).toBeLessThan(TUNING.playerRadius); // never off by the drone's own radius
    // between ticks, the stored flight reads like the raw one to within its quantisation
    for (let t = 0.0137; t < 60; t += 0.0731) expect(dist(poseAt(ghost, t)!, poseAt(champion.pose, t)!), `t=${t}`).toBeLessThan(1.9);
  });

  it('is never overwritten by the autopilot, even by a far bigger score', () => {
    const store = memoryStore();
    const person = simulate(BOOTH, () => idleInput());
    lockRun(store, person, { tag: 'C9X', partition: RACE, at: 1 });
    expect(loadBoard(store, RACE)[0].pose).toBe(encodePose(person.pose));
    const before = store.getItem(STORAGE_KEY);
    const preview = previewRun(BOOTH);
    const demo = simulate(makeConfig({ seed: BOOTH.seed, mode: 'attract' }), botInput);
    expect(preview.result!.score).toBeGreaterThan(person.result!.score);
    for (const bot of [preview, demo]) expect(lockRun(store, bot, { tag: 'BOT', partition: RACE, at: 2 })).toBeNull();
    expect(store.getItem(STORAGE_KEY)).toBe(before);
    expect(ghostFor(loadBoard(store, RACE), 'challenge')!.pose).toEqual(decodePose(encodePose(person.pose)));
  });

  describe('on the canvas', () => {
    afterEach(() => {
      vi.unstubAllGlobals();
      vi.restoreAllMocks();
    });

    type Call = { op: string; args: unknown[]; fill: unknown; stroke?: unknown };
    const ghost = ghostFor([{ tag: 'C9X', trace: [0], pose: flight }], 'challenge')!;
    const stage = (accessible: boolean) => {
      vi.stubGlobal('window', { devicePixelRatio: 1 });
      vi.stubGlobal('document', { createElement: () => fakeCanvas() });
      const calls: Call[] = [];
      const renderer = new Renderer(fakeCanvas(calls) as unknown as HTMLCanvasElement);
      renderer.setAccessibility(accessible);
    const draw = (s: GameState, extra: { ghost?: Ghost | null; attract?: boolean } = { ghost }, frameDt = DT) => {
        calls.length = 0;
        renderer.draw(s, { attract: false, cursor: null, frameDt, ...extra });
        return calls;
      };
      return { renderer, draw };
    };
    const tagOf = (calls: Call[]) => calls.findIndex((c) => c.op === 'fillText' && c.args[0] === '#1 C9X');

    it.each([
      ['default cyan / gold', false, ['127,219,255', '255,201,74'], false],
      ['A11Y dashed sky blue / amber', true, ['86,180,233', '240,228,66'], true],
    ])('flies a whole run in %s with no errors, painted under the relays', (_name, accessible, [holo, crown], dashed) => {
      const errors = vi.spyOn(console, 'error');
      const warnings = vi.spyOn(console, 'warn');
      const { renderer, draw } = stage(accessible);
      const s = createGame(BOOTH);
      const effects = new Set<string>();
      let frames = 0;
      while (s.phase === 'playing') {
        step(s, botInput(s));
        renderer.consume(s.events);
        if (s.frame % 3 !== 0 || s.phase !== 'playing') continue;
        const calls = draw(s, { ghost }, 3 * DT);
        frames += 1;
        const tag = tagOf(calls);
        expect(tag).toBeGreaterThan(-1);
        expect(calls[tag].fill).toBe(`rgba(${crown},1.000)`);
        // relays, and so every sightline and hostile after them, are painted over the ghost
        expect(tag).toBeLessThan(calls.findIndex((c) => c.op === 'fillText' && String(c.args[0]).startsWith('ALPHA')));
        expect(calls.every((c) => c.args.every((a) => typeof a !== 'number' || Number.isFinite(a)))).toBe(true);
        expect(calls.some((c) => c.op === 'stroke' && String(c.stroke).startsWith(`rgba(${holo}`))).toBe(true);
        for (const c of calls) if (c.op === 'setLineDash') effects.add(JSON.stringify(c.args[0]));
      }
      expect(frames).toBeGreaterThan(1000);
      expect(effects.has('[5,3]')).toBe(dashed); // the accessible silhouette is dashed, not only recoloured
      expect(effects.has('[3,4]')).toBe(true); // the champion's veil ring
      expect([errors.mock.calls, warnings.mock.calls]).toEqual([[], []]);
    });

    it('draws nothing when hidden, in attract, or without a flight, and fades once the #1 run ends', () => {
      const { draw } = stage(false);
      const s = quiet();
      run(s, 120);
      expect(tagOf(draw(s))).toBeGreaterThan(-1);
      for (const off of [{ ghost: null }, {}, { ghost, attract: true }, { ghost: { tag: 'C9X', trace: [0] } }]) expect(tagOf(draw(s, off))).toBe(-1);
      // a #1 run that was overrun at 1.5 s: its drone lingers for one more second
      const short = { ...ghost, pose: ghost.pose!.slice(0, 16) };
      const calls = draw(s, { ghost: short });
      expect(calls[tagOf(calls)].fill).toBe('rgba(255,201,74,0.500)');
      run(s, 40);
      expect(tagOf(draw(s, { ghost: short }))).toBe(-1);
    });
  });
});

// ------------------------------------------------------- accessibility mode

/** A canvas stand-in that records every 2D call with the fill colour in force. */
function fakeCanvas(calls: Array<{ op: string; args: unknown[]; fill: unknown; stroke?: unknown }> = []) {
  const ctx = new Proxy({} as Record<string | symbol, unknown>, {
    get: (t, k) => {
      if (k in t) return t[k];
      if (k === 'measureText') return () => ({ width: 10 });
      if (k === 'createLinearGradient' || k === 'createRadialGradient') return () => ({ addColorStop: () => undefined });
      return (...args: unknown[]) => void calls.push({ op: String(k), args, fill: t.fillStyle, stroke: t.strokeStyle });
    },
  });
  return { width: 0, height: 0, getContext: () => ctx, getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720 }) };
}

describe('visual impact hold and reduced motion', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const scene = () => {
    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', { createElement: () => fakeCanvas() });
    vi.spyOn(Math, 'random').mockReturnValue(0.5);
    const calls: NonNullable<Parameters<typeof fakeCanvas>[0]> = [];
    const renderer = new Renderer(fakeCanvas(calls) as unknown as HTMLCanvasElement);
    const game = quiet();
    const draw = (frameDt: number) => {
      calls.length = 0;
      renderer.draw(game, { attract: false, cursor: null, frameDt });
      return calls.filter((c) => c.op === 'setTransform')[1]?.args.slice(4) as [number, number] | undefined;
    };
    return { renderer, game, draw, calls };
  };

  const pos = { x: 640, y: 640 };
  const impacts: Array<[GameEvent, number, number]> = [
    [{ type: 'crack', pos, angle: 0 }, -3, 0],
    [{ type: 'core', pos, angle: Math.PI / 2 }, 0, -2.5],
    [{ type: 'comboTier', pos, angle: Math.PI, multiplier: 4 }, 2.5, 0],
  ];

  it.each(impacts)('holds $type on the canvas for 25 ms while simulation steps continue', (event, dx, dy) => {
    const { game, renderer, draw, calls } = scene();
    const [ox, oy] = draw(DT)!;
    renderer.consume([event]);
    const [x, y] = draw(DT)!;
    expect([x - ox, y - oy]).toEqual([expect.closeTo(dx, 8), expect.closeTo(dy, 8)]);
    expect(calls.some((c) => c.op === 'arc' && c.args[0] === pos.x && c.args[1] === pos.y && c.args[2] === 27)).toBe(true);
    step(game, idleInput());
    expect(draw(0.016)).toBeUndefined();
    step(game, idleInput());
    expect(draw(0.008)).toBeUndefined();
    expect(game.t).toBeCloseTo(2 * DT, 9);
    expect(game.hitStop).toBe(0);
    expect(draw(0.001)).toBeDefined();
    expect(calls.some((c) => c.op === 'arc' && c.args[0] === pos.x && c.args[1] === pos.y && c.args[2] === 27)).toBe(false);
    expect(draw(0.061)).toEqual([ox, oy]);
  });

  it.each(['a11y', 'system'] as const)('gates the impact pulse, hold and kick with the %s setting, including during a hold', (setting) => {
    const { renderer, draw, calls } = scene();
    const switchMotion = (on: boolean) => {
      if (setting === 'a11y') renderer.setAccessibility(on);
      else renderer.setReducedMotionPreference(on);
    };
    const baseline = draw(DT);
    renderer.consume([impacts[0][0]]);
    expect(draw(DT)).not.toEqual(baseline);
    switchMotion(true);
    expect(draw(0.01)).toEqual(baseline);
    for (const [event] of impacts) {
      renderer.consume([event]);
      expect(draw(DT)).toEqual(baseline);
      expect(draw(DT)).toEqual(baseline);
      expect(calls.some((c) => c.op === 'arc' && c.args[0] === pos.x && c.args[1] === pos.y && c.args[2] === 27)).toBe(false);
    }
    switchMotion(false);
    expect(draw(DT)).toEqual(baseline);
    renderer.consume([impacts[0][0]]);
    expect(draw(DT)).not.toEqual(baseline);
  });
});

/** Machado et al. (2009) dichromacy matrices, applied in linear RGB. */
const CVD = {
  normal: [[1, 0, 0], [0, 1, 0], [0, 0, 1]],
  protan: [[0.152286, 1.052583, -0.204868], [0.114503, 0.786281, 0.099216], [-0.003882, -0.048116, 1.051998]],
  deutan: [[0.367322, 0.860646, -0.227968], [0.280085, 0.672501, 0.047413], [-0.01182, 0.04294, 0.968881]],
};
const linear = (hex: string): number[] =>
  [1, 3, 5].map((i) => parseInt(hex.slice(i, i + 2), 16) / 255).map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4));
/** CIELAB of a hex colour as seen through one of the CVD matrices. */
const lab = (hex: string, m: number[][]) => {
  const rgb = linear(hex);
  const [r, g, b] = m.map((row) => Math.max(0, Math.min(1, row[0] * rgb[0] + row[1] * rgb[1] + row[2] * rgb[2])));
  const f = (v: number) => (v > 0.008856 ? Math.cbrt(v) : 7.787 * v + 16 / 116);
  const x = f((0.4124 * r + 0.3576 * g + 0.1805 * b) / 0.95047);
  const y = f(0.2126 * r + 0.7152 * g + 0.0722 * b);
  const z = f((0.0193 * r + 0.1192 * g + 0.9505 * b) / 1.08883);
  return [116 * y - 16, 500 * (x - y), 200 * (y - z)];
};
const deltaE = (a: string, b: string, m: number[][]) => Math.hypot(...lab(a, m).map((v, i) => v - lab(b, m)[i]));
const contrast = (a: string, b: string) => {
  const lum = (hex: string) => linear(hex).reduce((sum, c, i) => sum + c * [0.2126, 0.7152, 0.0722][i], 0);
  const [hi, lo] = [lum(a), lum(b)].sort((x, y) => y - x);
  return (hi + 0.05) / (lo + 0.05);
};

describe('accessibility mode (?cb=1 / A11Y toggle)', () => {
  const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');

  afterEach(() => {
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  it('is requested by cb=1 and nothing else', () => {
    expect(a11yFlag('?cb=1')).toBe(true);
    expect(a11yFlag('?seed=C9-GDC27&event=GDC+2027&booth=1&cb=1')).toBe(true);
    for (const query of ['', '?cb', '?cb=', '?cb=0', '?cb=yes', '?CB=1', '?booth=1']) expect(a11yFlag(query), query).toBe(false);
  });

  it('persists: ?cb=1 sticks, the toggle overrides it, and blocked storage never throws', () => {
    const store = memoryStore();
    expect(loadA11y('', store)).toBe(false);
    expect(loadA11y('?seed=C9&cb=1', store)).toBe(true);
    expect(store.getItem(A11Y_STORAGE_KEY)).toBe('1');
    expect(loadA11y('', store)).toBe(true);
    saveA11y(store, false);
    expect(loadA11y('', store)).toBe(false);
    const denied = () => {
      throw new Error('denied');
    };
    const blocked = { getItem: denied, setItem: denied };
    expect([loadA11y('', blocked), loadA11y('?cb=1', blocked)]).toEqual([false, true]);
    expect(() => saveA11y(blocked, true)).not.toThrow();
  });

  it('damps camera shake to 20% and drops the full-screen flash in the renderer', () => {
    expect(SHAKE_DAMPING).toBe(0.2);
    expect([shakeAmplitude(9, false), shakeAmplitude(9, true), shakeAmplitude(0, true)]).toEqual([9, 9 * 0.2, 0]);

    vi.stubGlobal('window', { devicePixelRatio: 1 });
    vi.stubGlobal('document', { createElement: () => fakeCanvas() });
    vi.spyOn(Math, 'random').mockReturnValue(1); // the largest shake offset
    const breachFrame = (accessible: boolean) => {
      const calls: Array<{ op: string; args: unknown[]; fill: unknown }> = [];
      const renderer = new Renderer(fakeCanvas(calls) as unknown as HTMLCanvasElement);
      renderer.setAccessibility(accessible);
      renderer.consume([
        { type: 'breach', relay: 0 },
        { type: 'multikill', pos: { x: 0, y: 0 }, count: 2 },
      ]);
      calls.length = 0;
      renderer.draw(quiet(), { attract: false, cursor: null, frameDt: 0 });
      const camera = calls.filter((c) => c.op === 'setTransform')[1].args; // after the identity reset
      const flashes = calls.filter((c) => c.op === 'fillRect' && String(c.fill).startsWith('rgba(242,244,248') && c.args[2] === 1280 && c.args[3] === 720);
      return { dx: camera[4] as number, dy: camera[5] as number, flashes: flashes.length };
    };
    expect(breachFrame(false)).toEqual({ dx: 9, dy: 9, flashes: 1 });
    const calm = breachFrame(true);
    expect([calm.dx, calm.dy]).toEqual([9 * 0.2, 9 * 0.2]);
    expect(calm.flashes).toBe(0);
  });

  it('uses Okabe-Ito tokens that keep apart under protanopia and deuteranopia', () => {
    expect([paletteFor(false), paletteFor(true)]).toEqual([PALETTE, CB_PALETTE]);
    const hues = Object.values(OKABE_ITO) as string[];
    for (const key of Object.keys(CB_PALETTE) as Array<keyof typeof CB_PALETTE>) expect(CB_PALETTE[key], key).toMatch(/^#[0-9A-F]{6}$/);
    for (const key of ['blue', 'mint', 'crimson', 'amber'] as const) expect(hues, key).toContain(CB_PALETTE[key]);
    // no red-against-green: wins are sky blue, hostiles vermillion, warnings yellow
    expect([CB_PALETTE.blue, CB_PALETTE.mint, CB_PALETTE.crimson, CB_PALETTE.amber]).toEqual(['#56B4E9', '#56B4E9', '#D55E00', '#F0E442']);
    const { blue: you, crimson: hostile, amber: warn, mint: win, carbon, floor } = CB_PALETTE;
    for (const colour of [you, hostile, warn]) for (const bg of [carbon, floor]) expect(contrast(colour, bg), `${colour} on ${bg}`).toBeGreaterThanOrEqual(4.5);
    for (const [name, m] of Object.entries(CVD))
      for (const [a, b] of [[you, hostile], [you, warn], [hostile, warn]]) expect(deltaE(a, b, m), `${name} ${a}/${b}`).toBeGreaterThan(30);
    // the good-vs-bad pair is more than twice as far apart as mint vs crimson was
    for (const m of [CVD.protan, CVD.deutan]) expect(deltaE(win, hostile, m)).toBeGreaterThan(2 * deltaE(PALETTE.mint, PALETTE.crimson, m));
  });

  it('mirrors the tokens in CSS and holds every blink still', () => {
    const block = /\.cab\.is-a11y\s*{([^}]*)}/.exec(css)![1];
    for (const key of ['blue', 'mint', 'crimson', 'amber'] as const)
      expect(new RegExp(`--${key}:\\s*(#[0-9a-f]{6})`, 'i').exec(block)![1].toUpperCase(), key).toBe(CB_PALETTE[key]);
    expect(css).toMatch(/\.is-a11y \*,\s*\.is-a11y \*::before\s*{[^}]*animation:\s*none !important/);
  });

  it('carries the palette into the reticle arcs and the downloaded match card', () => {
    const s = quiet();
    expect(reticleHud(s, false, CB_PALETTE)!.smoke.color).toBe(CB_PALETTE.mint);
    spawnEnemy(s, 'sniper', { x: 640, y: 660 }, { lockTarget: 'player', lock: 0.4 });
    expect(reticleHud(s, false, CB_PALETTE)!.smoke.color).toBe(CB_PALETTE.crimson);

    const used: string[] = [];
    const g = new Proxy({} as Record<string | symbol, unknown>, {
      get: (t, k) => (k in t ? t[k] : () => ({ addColorStop: (_at: number, colour: string) => used.push(colour) })),
      set: (t, k, v) => {
        if (typeof v === 'string' && (k === 'fillStyle' || k === 'strokeStyle')) used.push(v);
        t[k] = v;
        return true;
      },
    }) as unknown as CanvasRenderingContext2D;
    const m = card(worstCase());
    paintMatchCard(g, m, layoutMatchCard(m, measure, CB_PALETTE), CB_PALETTE);
    const painted = used.join(' ').toLowerCase();
    expect(painted).toContain(CB_PALETTE.crimson.toLowerCase());
    for (const stock of ['#00aeef', '0,174,239', '#ff3b4e', '255,59,78', '#18d49e', '#f5a623', '#6ad5ff'])
      expect(painted, stock).not.toContain(stock);
  });
});

// ------------------------------------------------------------ challenge QR

/** GF(256) log tables, built independently of the encoder's shift-and-add multiply. */
const GF_EXP = new Uint8Array(512);
const GF_LOG = new Uint8Array(256);
for (let i = 0, x = 1; i < 255; i++) {
  GF_EXP[i] = GF_EXP[i + 255] = x;
  GF_LOG[x] = i;
  x <<= 1;
  if (x & 0x100) x ^= 0x11d;
}
/** A received block evaluated at α⁰..α^(n−1): all zero for a valid codeword. */
const syndromes = (block: number[], n: number) =>
  Array.from({ length: n }, (_, i) => block.reduce((acc, c) => (acc ? GF_EXP[GF_LOG[acc] + i] : 0) ^ c, 0));

/** ISO/IEC 18004 Table 9, versions 1–10: [ECC per block, blocks, data each, long blocks (one more codeword)]. */
const BLOCK_TABLE: Record<'L' | 'M', Array<[number, number, number, number]>> = {
  L: [[7, 1, 19, 0], [10, 1, 34, 0], [15, 1, 55, 0], [20, 1, 80, 0], [26, 1, 108, 0], [18, 2, 68, 0], [20, 2, 78, 0], [24, 2, 97, 0], [30, 2, 116, 0], [18, 2, 68, 2]],
  M: [[10, 1, 16, 0], [16, 1, 28, 0], [26, 1, 44, 0], [18, 2, 32, 0], [24, 2, 43, 0], [16, 4, 27, 0], [18, 4, 31, 0], [22, 2, 38, 2], [22, 3, 36, 2], [26, 4, 43, 1]],
};
const ALIGNMENT = [[], [6, 18], [6, 22], [6, 26], [6, 30], [6, 34], [6, 22, 38], [6, 24, 42], [6, 26, 46], [6, 28, 50]];
/** ISO/IEC 18004 format strings for masks 0..7, and version strings for V7..V10. */
const FORMAT: Record<'L' | 'M', string[]> = {
  L: ['111011111000100', '111001011110011', '111110110101010', '111100010011101', '110011000101111', '110001100011000', '110110001000001', '110100101110110'],
  M: ['101010000010010', '101000100100101', '101111001111100', '101101101001011', '100010111111001', '100000011001110', '100111110010111', '100101010100000'],
};
const VERSION_INFO: Record<number, string> = { 7: '000111110010010100', 8: '001000010110111100', 9: '001001101010011001', 10: '001010010011010011' };
/** Data mask conditions in the standard's (row i, column j) form. */
const ISO_MASKS: Array<(i: number, j: number) => boolean> = [
  (i, j) => (i + j) % 2 === 0,
  (i) => i % 2 === 0,
  (_i, j) => j % 3 === 0,
  (i, j) => (i + j) % 3 === 0,
  (i, j) => (Math.floor(i / 2) + Math.floor(j / 3)) % 2 === 0,
  (i, j) => ((i * j) % 2) + ((i * j) % 3) === 0,
  (i, j) => (((i * j) % 2) + ((i * j) % 3)) % 2 === 0,
  (i, j) => (((i + j) % 2) + ((i * j) % 3)) % 2 === 0,
];

/** Both copies of the 15-bit format word, most significant bit first. */
function formatStrings(modules: Uint8Array, size: number): [string, string] {
  const at = (x: number, y: number) => modules[y * size + x];
  const first: Array<[number, number]> = [[8, 0], [8, 1], [8, 2], [8, 3], [8, 4], [8, 5], [8, 7], [8, 8], [7, 8], [5, 8], [4, 8], [3, 8], [2, 8], [1, 8], [0, 8]];
  const second = Array.from({ length: 15 }, (_, i): [number, number] => (i < 8 ? [size - 1 - i, 8] : [8, size - 15 + i]));
  const read = (cells: Array<[number, number]>) => cells.map(([x, y]) => at(x, y)).reverse().join('');
  return [read(first), read(second)];
}

/**
 * Strict reader for a V1–V10 byte-mode symbol: checks the format copies, unmasks, walks the zigzag,
 * requires zero syndromes in every block, then parses the stream including terminator and padding.
 */
function decodeQr(modules: Uint8Array, size: number): string {
  const v = (size - 17) / 4;
  const [a, b] = formatStrings(modules, size);
  if (a !== b) throw new Error('format copies differ');
  const ecc = (['L', 'M'] as const).find((l) => FORMAT[l].includes(a));
  if (!ecc) throw new Error(`unknown format ${a}`);
  const mask = FORMAT[ecc].indexOf(a);
  const centres = ALIGNMENT[v - 1];
  const last = centres[centres.length - 1];
  const reserved = (x: number, y: number) =>
    x === 6 ||
    y === 6 ||
    (x < 9 && y < 9) ||
    (x >= size - 8 && y < 9) ||
    (x < 9 && y >= size - 8) ||
    centres.some((cx) => centres.some((cy) => !(cx === 6 && cy === 6) && !(cx === 6 && cy === last) && !(cx === last && cy === 6) && Math.abs(x - cx) <= 2 && Math.abs(y - cy) <= 2)) ||
    (v >= 7 && ((x >= size - 11 && y < 6) || (y >= size - 11 && x < 6)));

  const bits: number[] = [];
  for (let right = size - 1, up = true; right > 0; right -= 2, up = !up) {
    if (right === 6) right--;
    for (let k = 0; k < size; k++) {
      const y = up ? size - 1 - k : k;
      for (const x of [right, right - 1]) if (!reserved(x, y)) bits.push(modules[y * size + x] ^ (ISO_MASKS[mask](y, x) ? 1 : 0));
    }
  }
  const byte = (from: number[], at: number) => from.slice(at * 8, at * 8 + 8).reduce((n, bit) => (n << 1) | bit, 0);

  const [eccLength, shortCount, dataLength, longCount] = BLOCK_TABLE[ecc][v - 1];
  const count = shortCount + longCount;
  const blocks: number[][] = Array.from({ length: count }, () => []);
  let at = 0;
  for (let i = 0; i <= dataLength; i++)
    for (let n = 0; n < count; n++) if (i < dataLength + (n < shortCount ? 0 : 1)) blocks[n].push(byte(bits, at++));
  const data = blocks.flatMap((block) => block);
  for (let i = 0; i < eccLength; i++) for (const block of blocks) block.push(byte(bits, at++));
  for (const block of blocks) if (syndromes(block, eccLength).some((x) => x !== 0)) throw new Error('non-zero syndrome');

  const stream = data.flatMap((c) => Array.from({ length: 8 }, (_, i) => (c >> (7 - i)) & 1));
  let p = 0;
  const read = (n: number) => stream.slice(p, (p += n)).reduce((x, bit) => (x << 1) | bit, 0);
  if (read(4) !== 0b0100) throw new Error('not byte mode');
  const bytes = Uint8Array.from({ length: read(v < 10 ? 8 : 16) }, () => read(8));
  if (read(Math.min(4, stream.length - p)) !== 0 || read((8 - (p % 8)) % 8) !== 0) throw new Error('bad terminator');
  for (let pad = 0xec; p < stream.length; pad = pad === 0xec ? 0x11 : 0xec) if (read(8) !== pad) throw new Error('bad padding');
  return new TextDecoder().decode(bytes);
}

const CANONICAL = 'https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027';
/** Apple CoreImage's level M symbol for the bare play URL: an independent reference encoder. */
const APPLE_V3 = [
  '11111110111101001111101111111',
  '10000010110001001100001000001',
  '10111010001011001010101011101',
  '10111010110011100100001011101',
  '10111010011110111111001011101',
  '10000010001111101011001000001',
  '11111110101010101010101111111',
  '00000000110000001101000000000',
  '10110111010110011110001001011',
  '11011100001111101111011110001',
  '01101010110010101100011110110',
  '01100101011001101000010000001',
  '11000011000101001100100101100',
  '11000000101001111111001000111',
  '01011011101000100011010100111',
  '10100101010100100001001000010',
  '01110111011010110010110011010',
  '01011100000010010000100101110',
  '10101111110101111110111110100',
  '00011000011111110100111000100',
  '01010010100111100101111111100',
  '00000000110110001110100011111',
  '11111110110000101011101011010',
  '10000010110111110000100011001',
  '10111010001110000100111110111',
  '10111010111010010000100111001',
  '10111010100001000000100100101',
  '10000010011000101000101101010',
  '11111110100101010011110110010',
];

describe('challenge QR encoder (ISO/IEC 18004, byte mode)', () => {
  const rows = (modules: Uint8Array, size: number) => Array.from({ length: size }, (_, y) => modules.slice(y * size, (y + 1) * size).join(''));

  it('computes the textbook Reed-Solomon codewords', () => {
    const data = [32, 91, 11, 120, 209, 114, 220, 77, 67, 64, 236, 17, 236, 17, 236, 17];
    const ecc = reedSolomon(data, 10);
    expect(ecc).toEqual([196, 35, 39, 119, 235, 215, 231, 226, 93, 23]);
    expect(syndromes([...data, ...ecc], 10)).toEqual(new Array(10).fill(0));
    expect(syndromes([...data.slice(1), 0, ...ecc], 10).some((x) => x !== 0)).toBe(true);
  });

  it('matches Apple CoreImage module for module, mask choice included', () => {
    const code = encodeQr('https://keyrook-labs.github.io/skyline9/')!;
    expect([code.version, code.ecc, code.mask, code.size]).toEqual([3, 'M', 3, 29]);
    expect(rows(code.modules, code.size)).toEqual(APPLE_V3);
  });

  it('picks the smallest version whose capacity holds the payload, up to V40', () => {
    // byte capacities from ISO/IEC 18004 Table 7
    const table = [['M', 14, 1], ['M', 15, 2], ['L', 17, 1], ['L', 18, 2], ['L', 78, 4], ['M', 84, 5], ['M', 85, 6], ['M', 122, 7], ['L', 271, 10], ['M', 2331, 40], ['L', 2953, 40]] as const;
    for (const [ecc, bytes, version] of table) {
      const code = encodeQr('a'.repeat(bytes), ecc, 0)!;
      const size = 17 + 4 * version;
      expect([code.version, code.size, code.modules.length], `${ecc} ${bytes}`).toEqual([version, size, size * size]);
    }
    expect([encodeQr('a'.repeat(2332), 'M'), encodeQr('a'.repeat(2954), 'L')]).toEqual([null, null]);
  });

  it('draws finders, separators, timing, alignment and the dark module where a scanner looks', () => {
    const finder = ['11111110', '10000010', '10111010', '10111010', '10111010', '10000010', '11111110', '00000000'];
    for (const length of [10, 69, 120, 200]) {
      const { modules, size } = encodeQr('x'.repeat(length))!;
      const at = (x: number, y: number) => modules[y * size + x];
      const square = (x0: number, y0: number, dx: number, dy: number) =>
        finder.map((_, r) => finder[0].split('').map((__, c) => at(x0 + dx * c, y0 + dy * r)).join(''));
      expect(square(0, 0, 1, 1)).toEqual(finder);
      expect(square(size - 1, 0, -1, 1)).toEqual(finder);
      expect(square(0, size - 1, 1, -1)).toEqual(finder);
      for (let i = 8; i < size - 8; i++) expect([at(i, 6), at(6, i)]).toEqual([1 - (i % 2), 1 - (i % 2)]);
      expect(at(8, size - 8)).toBe(1);
      if (size > 21) {
        const c = size - 7; // bottom-right alignment pattern
        expect(Array.from({ length: 5 }, (_, r) => Array.from({ length: 5 }, (__, k) => at(c - 2 + k, c - 2 + r)).join(''))).toEqual(['11111', '10001', '10101', '10001', '11111']);
      }
    }
  });

  it('writes the level and mask in both format copies, and the version block from V7', () => {
    for (const ecc of ['L', 'M'] as const)
      for (let mask = 0; mask < 8; mask++) {
        const { modules, size } = encodeQr(CANONICAL, ecc, mask)!;
        expect(formatStrings(modules, size), `${ecc}${mask}`).toEqual([FORMAT[ecc][mask], FORMAT[ecc][mask]]);
      }
    for (const [length, version] of [[120, 7], [150, 8], [180, 9], [210, 10]]) {
      const { modules, size, version: v } = encodeQr('v'.repeat(length))!;
      expect(v).toBe(version);
      const bit = (i: number) => [size - 11 + (i % 3), Math.floor(i / 3)] as const;
      const read = (transpose: boolean) =>
        Array.from({ length: 18 }, (_, i) => bit(17 - i)).map(([x, y]) => (transpose ? modules[x * size + y] : modules[y * size + x])).join('');
      expect([read(false), read(true)], `V${version}`).toEqual([VERSION_INFO[version], VERSION_INFO[version]]);
    }
  });

  it('decodes back with zero syndromes in every block, for every mask and level', () => {
    const links = [
      CANONICAL,
      scanUrl('http://localhost:5173/', runCode(0xdeadbeef), null),
      scanUrl(PUBLIC_PLAY_URL, 'W'.repeat(SEED_CODE_MAX), '#'.repeat(EVENT_LABEL_MAX)), // every label glyph percent-encoded
      'https://x.test/?event=SKY\u2019S', // UTF-8 payload
      'https://x.test/' + 'long-path/'.repeat(19),
    ];
    for (const link of links)
      for (const ecc of ['L', 'M'] as const)
        for (const mask of [0, 1, 2, 3, 4, 5, 6, 7, undefined]) {
          const code = encodeQr(link, ecc, mask)!;
          expect(decodeQr(code.modules, code.size), `${ecc}${mask} ${link}`).toBe(link);
        }
    // the reader is strict: flipping one data module breaks a syndrome
    const code = encodeQr(CANONICAL)!;
    code.modules[code.size * code.size - 1] ^= 1;
    expect(() => decodeQr(code.modules, code.size)).toThrow('non-zero syndrome');
  });

  it('is deterministic, and another seed gives another symbol', () => {
    expect(encodeQr(CANONICAL)).toEqual(encodeQr(CANONICAL));
    expect(encodeQr(CANONICAL.replace('GDC27', 'GDC28'))!.modules).not.toEqual(encodeQr(CANONICAL)!.modules);
  });

  it('prefers level M, drops to L only for bigger modules, and gives up before they get unreadable', () => {
    const report = fitQr(CANONICAL, 135)!;
    expect([report.code.version, report.code.ecc, report.px]).toEqual([5, 'M', 3]);
    const printed = fitQr(CANONICAL, CARD_QR)!;
    expect([printed.code.version, printed.code.ecc, printed.px]).toEqual([4, 'L', 4]);
    expect(fitQr('x'.repeat(1500), 135)).toBeNull();
    expect(fitQr('x'.repeat(3000), 135)).toBeNull();
  });
});

describe('scan links', () => {
  it('keeps a public page and drops its dev hooks', () => {
    expect(scanUrl('https://keyrook-labs.github.io/skyline9/?qa&warm=3&booth=1#x', 'C9-GDC27', 'GDC 2027')).toBe(CANONICAL);
    expect(scanUrl('https://fans.example.com/play/', 'C9-GDC27', null)).toBe('https://fans.example.com/play/?seed=C9-GDC27');
    expect(scanUrl('http://203.0.113.9/', 'C9', null)).toBe('http://203.0.113.9/?seed=C9');
  });

  it('sends a phone to the public build when the cabinet runs from disk, localhost or the LAN', () => {
    for (const local of [
      'http://localhost:5173/',
      'http://127.0.0.1:18410/?booth=1',
      'file:///Volumes/USB/skyline9/docs/index.html',
      'http://192.168.1.20:8080/',
      'http://10.0.0.4/',
      'http://172.20.1.1/',
      'http://169.254.7.7/',
      'http://booth-pc:8080/',
      'http://booth.local/',
      'http://[::1]:5173/',
    ])
      expect(scanUrl(local, 'C9-GDC27', 'GDC 2027'), local).toBe(CANONICAL);
  });
});

describe('match card challenge QR', () => {
  /** Paint the card and record every rectangle with the fill in force. */
  const paint = (m: ReturnType<typeof card>, palette: typeof PALETTE | typeof CB_PALETTE) => {
    const rects: Array<Box & { fill: unknown }> = [];
    const state: Record<string | symbol, unknown> = {};
    const g = new Proxy(state, {
      get: (t, k) =>
        k in t ? t[k] : k === 'fillRect' ? (x: number, y: number, w: number, h: number) => rects.push({ x, y, w, h, fill: t.fillStyle }) : () => ({ addColorStop: () => undefined }),
    }) as unknown as CanvasRenderingContext2D;
    const L = layoutMatchCard(m, measure, palette);
    paintMatchCard(g, m, L, palette);
    return { L, rects };
  };

  it('seats a white tile bottom right, clear of every text, panel and plot mark', () => {
    for (const m of extremes()) {
      const L = layoutMatchCard(m, measure);
      const qr = L.qr!;
      expect([qr.w, qr.h]).toEqual([CARD_QR, CARD_QR]);
      expect(inside(qr, CARD_SAFE)).toBe(true);
      for (const b of [...L.texts.map((t) => t.box), ...L.plates, L.spark, L.badge, L.crest, L.pilot, ...L.actBar]) expect(overlaps(b, qr)).toBe(false);
      expect(L.texts.find((t) => t.id === 'scan')!.text).toBe('SCAN CHALLENGE ›');
    }
  });

  it('paints a quiet zone and a scannable symbol, standard and A11Y alike', () => {
    for (const palette of [PALETTE, CB_PALETTE]) {
      const m = card(simulate(cfg(5), botInput).result!);
      const { L, rects } = paint(m, palette);
      const qr = L.qr!;
      const tile = rects.findIndex((r) => r.fill === '#ffffff' && r.x === qr.x && r.y === qr.y && r.w === qr.w && r.h === qr.h);
      expect(tile).toBeGreaterThan(-1);
      const later = rects.slice(tile + 1).filter((r) => overlaps(r, qr));
      // only carbon modules land on the tile, and none inside the 4-module quiet zone
      const q = QR_QUIET * qr.px;
      for (const r of later) {
        expect(r.fill).toBe(palette.carbon);
        expect(inside(r, { x: qr.x + q, y: qr.y + q, w: qr.w - 2 * q, h: qr.h - 2 * q })).toBe(true);
      }
      // rebuild the symbol from the painted pixels and read it back
      const { size } = qr.code;
      const inset = Math.floor((qr.w - size * qr.px) / 2);
      const painted = new Uint8Array(size * size);
      for (const r of later)
        for (let i = 0; i < r.w / qr.px; i++) painted[((r.y - qr.y - inset) / qr.px) * size + (r.x - qr.x - inset) / qr.px + i] = 1;
      expect(decodeQr(painted, size)).toBe(m.link);
      expect(m.link).toBe('https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027');
    }
  });

  it('keeps the full-width sparkline when a link is too long to scan', () => {
    const m = { ...card(worstCase()), link: `https://x.test/${'a'.repeat(3000)}` };
    const { L, rects } = paint(m, PALETTE);
    expect(L.qr).toBeNull();
    expect(L.spark.x + L.spark.w).toBe(CARD_W - 64);
    expect(L.texts.some((t) => t.id === 'scan')).toBe(false);
    expect(rects.some((r) => r.fill === '#ffffff' && r.w === CARD_QR)).toBe(false);
  });
});

// ------------------------------------------------------ report ghost pace

describe('match report ghost pace vs #1', () => {
  /** A run scoring 100 points a second, and a #1 that led at 20 s and trailed at 45 s. */
  const mine = Array.from({ length: 61 }, (_, t): TelemetrySample => ({ ...at(t, t * 100), avgRelay: 25, combo: 8 }));
  const trace = mine.map((s) => s.score);
  trace[20] = 2680;
  trace[45] = 3080;
  const nov: Ghost = { tag: 'NOV', trace };

  it('reads the split at the hovered second: ahead, behind and tied', () => {
    expect(readoutAt(mine, 45, nov)!.text).toBe('T+45s · +1,420 vs #1 NOV · RELAYS 25% · COMBO ×8');
    expect(readoutAt(mine, 20, nov)!.text).toBe('T+20s · \u2212680 vs #1 NOV · RELAYS 25% · COMBO ×8');
    expect(readoutAt(mine, 30, nov)!.text).toBe('T+30s · \u00b10 vs #1 NOV · RELAYS 25% · COMBO ×8');
    expect([45, 20, 30].map((i) => readoutAt(mine, i, nov)!.split.status)).toEqual(['ahead', 'behind', 'tied']);
    expect(readoutAt(mine, 45, nov)!.parts.map((p) => p.tone)).toEqual(['time', 'ahead', 'relay', 'mult']);
  });

  it('leaves the split out without a trace', () => {
    for (const none of [null, undefined, { tag: 'NOV', trace: [] }]) {
      const r = readoutAt(mine, 45, none)!;
      expect(r.split.status).toBe('no-trace');
      expect(r.text).toBe('T+45s · RELAYS 25% · COMBO ×8');
    }
    const pace = scorePace(mine, null, 1000, 40);
    expect([pace.rival, pace.lead, pace.peak]).toEqual([null, [], 6000]);
    expect(pace.you).toHaveLength(61);
  });

  it('draws both runs on one scale and marks the seconds ahead or behind', () => {
    const faster = { tag: 'ACE', trace: mine.map((s) => s.score * 2) };
    const pace = scorePace(mine, faster.trace, 1000, 40, 60, 5);
    expect(pace.peak).toBe(12_000);
    expect([pace.you[0], pace.you[60], pace.rival![60]]).toEqual([{ x: 0, y: 35 }, { x: 1000, y: 20 }, { x: 1000, y: 5 }]);
    expect(pace.lead).toHaveLength(60);
    expect(new Set(pace.lead.map((l) => l.status))).toEqual(new Set(['behind']));
    // only the two seconds that differ get a span, one each way
    const split = scorePace(mine, trace, 1000, 40);
    expect(split.lead.map((l) => [Math.round((l.x1 * 60) / 1000), l.status])).toEqual([[20, 'behind'], [45, 'ahead']]);
  });

  it('holds a short #1 trace at its final score to 60 s', () => {
    const pace = scorePace(mine, [0, 500, 1800], 1000, 40);
    expect(pace.rival).toHaveLength(4);
    expect(pace.rival![3]).toEqual({ x: 1000, y: pace.rival![2].y });
    expect(readoutAt(mine, 60, { tag: 'OUT', trace: [0, 500, 1800] })!.split.delta).toBe(4200);
  });

  it('reads ±0 at every second against its own trace, an early overrun included', () => {
    for (const r of [simulate(cfg(9001), botInput).result!, simulate(cfg(5), () => idleInput()).result!]) {
      const self = { tag: 'NOV', trace: scoreTrace(r.timeline) };
      r.timeline.forEach((_, i) => expect(readoutAt(r.timeline, i, self)!.split.status).toBe('tied'));
      expect(scorePace(r.timeline, self.trace, 1018, 40).lead).toEqual([]);
    }
  });
});

// ---------------------------------------------------------- touch controls

describe('touch deck activation', () => {
  it('is forced by ?touch=1 and nothing else', () => {
    expect(touchFlag('?touch=1')).toBe(true);
    expect(touchFlag('?seed=C9-GDC27&event=GDC+2027&booth=1&touch=1')).toBe(true);
    for (const query of ['', '?touch', '?touch=', '?touch=0', '?touch=true', '?TOUCH=1', '?booth=1']) expect(touchFlag(query), query).toBe(false);
  });

  it('stays off on a mouse-and-keyboard desktop', () => {
    const desktop = { forced: false, coarse: false, touched: false };
    expect(touchControlsOn(desktop)).toBe(false);
    let touched = false;
    for (const type of ['mouse', 'mouse', 'pen', 'mouse']) touched = touchedAfter(touched, type);
    expect(touchControlsOn({ ...desktop, touched })).toBe(false);
  });

  it('turns on for a finger-first device, a forced URL or a finger on the glass', () => {
    const off = { forced: false, coarse: false, touched: false };
    for (const key of ['forced', 'coarse', 'touched'] as const) expect(touchControlsOn({ ...off, [key]: true }), key).toBe(true);
    // a touchscreen laptop: the deck follows the last pointer, and a pen changes nothing
    expect(touchedAfter(false, 'touch')).toBe(true);
    expect(touchedAfter(true, 'pen')).toBe(true);
    expect(touchedAfter(true, 'mouse')).toBe(false);
  });

  it('leaves ?touch=1 out of shared and scanned links, so each phone decides for itself', () => {
    const page = 'https://x.test/skyline9/?touch=1&seed=C9-GDC27';
    expect(challengeUrl(page, 'C9-GDC27', 'GDC 2027')).not.toContain('touch');
    expect(scanUrl(page, 'C9-GDC27', null)).toBe('https://x.test/skyline9/?seed=C9-GDC27');
  });
});

describe('virtual movement stick', () => {
  const base = { x: 100, y: 200 };
  const thumb = (dx: number, dy: number) => stickVector(base, { x: base.x + dx, y: base.y + dy });

  it('reads rest inside the deadzone and ramps from zero at its edge', () => {
    const rest = STICK_RADIUS * STICK_DEADZONE;
    expect(thumb(0, 0)).toEqual({ x: 0, y: 0 });
    expect(thumb(rest - 0.5, 0)).toEqual({ x: 0, y: 0 });
    expect(thumb(rest * 0.7, rest * 0.7)).toEqual({ x: 0, y: 0 }); // radial, not a square gate
    const just = thumb(rest + 0.5, 0);
    expect(just.x).toBeGreaterThan(0);
    expect(just.x).toBeLessThan(0.02);
  });

  it('clamps to the unit circle and keeps the thumb direction', () => {
    expect(thumb(STICK_RADIUS, 0)).toEqual({ x: 1, y: 0 });
    expect(thumb(0, -STICK_RADIUS * 4)).toEqual({ x: 0, y: -1 });
    for (const [dx, dy] of [[300, 400], [-90, 90], [45, -12], [-1, -500]]) {
      const v = thumb(dx, dy);
      expect(Math.hypot(v.x, v.y)).toBeLessThanOrEqual(1 + 1e-12);
      expect(Math.atan2(v.y, v.x)).toBeCloseTo(Math.atan2(dy, dx), 9);
    }
    expect(Math.hypot(thumb(300, 400).x, thumb(300, 400).y)).toBeCloseTo(1, 9);
  });

  it('is a pure function of the thumb offset, the same space as a gamepad stick', () => {
    const v = thumb(20, -31);
    expect(thumb(20, -31)).toEqual(v);
    const elsewhere = stickVector({ x: 512, y: 64 }, { x: 532, y: 33 });
    expect(elsewhere.x).toBeCloseTo(v.x, 12);
    expect(elsewhere.y).toBeCloseTo(v.y, 12);
    expect(v).toEqual(radialDeadzone(20 / STICK_RADIUS, -31 / STICK_RADIUS, STICK_DEADZONE));
    expect(stickVector(base, { x: Number.NaN, y: base.y }).x).toBe(0);
  });

  it('moves the drone exactly like the keyboard at full tilt', () => {
    const drive = (moveX: number, moveY: number) => {
      const s = quiet();
      run(s, 45, () => ({ ...idleInput(), moveX, moveY }));
      return s.player.pos;
    };
    const right = thumb(STICK_RADIUS, 0);
    expect(drive(right.x, right.y)).toEqual(drive(1, 0));
    const diag = thumb(200, 200);
    const keys = drive(1, 1); // the engine normalizes a keyboard diagonal
    expect(drive(diag.x, diag.y).x).toBeCloseTo(keys.x, 9);
    expect(drive(diag.x, diag.y).y).toBeCloseTo(keys.y, 9);
  });

  it('trails the base behind a thumb that passes the rim', () => {
    expect(trailBase(base, { x: base.x + STICK_RADIUS, y: base.y })).toBe(base);
    const far = { x: base.x + 100, y: base.y + 100 };
    const moved = trailBase(base, far);
    expect(dist(moved, far)).toBeCloseTo(STICK_RADIUS, 9);
    expect(moved.x - base.x).toBeCloseTo(moved.y - base.y, 9);
  });
});

describe('thumb gestures', () => {
  it('tells a tap from a drag, and remembers a drag that came back', () => {
    const p = pressDown(1, { x: 10, y: 10 }, 1000);
    expect(isTap(p, 1000 + TAP_MS - 1)).toBe(true);
    expect(isTap(p, 1000 + TAP_MS)).toBe(false);
    expect(pressMove(p, { x: 10 + DRAG_PX, y: 10 }).dragged).toBe(false);
    const away = pressMove(p, { x: 11 + DRAG_PX, y: 10 });
    expect(away.dragged).toBe(true);
    expect(pressMove(away, { x: 10, y: 10 }).dragged).toBe(true);
    expect(isTap(away, 1001)).toBe(false);
  });

  it('reads a FIRE press as pending, then auto once held, or aim once dragged', () => {
    const p = pressDown(1, { x: 0, y: 0 }, 0);
    expect(fireGesture(p, HOLD_MS - 1)).toBe('pending');
    expect(fireGesture(p, HOLD_MS)).toBe('auto');
    expect(fireGesture(pressMove(p, { x: 40, y: 0 }), 10)).toBe('aim');
  });
});

describe('smart thumb aim', () => {
  /** Drone at (640, 540): open floor below the central wall. */
  const arena = () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    return s;
  };
  const veil = (x: number, y: number, r = 40) => ({ id: 99, pos: { x, y }, r, ttl: 5, maxTtl: 6 });

  it('takes a locking sniper over anything nearer, a lock on the drone first', () => {
    const s = arena();
    const rusher = spawnEnemy(s, 'rusher', { x: 700, y: 540 });
    expect(smartTarget(s)).toBe(rusher);
    const onRelay = spawnEnemy(s, 'sniper', { x: 200, y: 560 }, { lockTarget: 0, lock: 0.9 });
    expect(smartTarget(s)).toBe(onRelay);
    const onDrone = spawnEnemy(s, 'sniper', { x: 1100, y: 540 }, { lockTarget: 'player', lock: 0.2 });
    expect(smartTarget(s)).toBe(onDrone);
  });

  it('otherwise takes the nearest visible hostile', () => {
    const s = arena();
    spawnEnemy(s, 'jammer', { x: 1000, y: 540 });
    const near = spawnEnemy(s, 'rusher', { x: 560, y: 600 });
    spawnEnemy(s, 'sniper', { x: 80, y: 620 }); // settled, not locking
    expect(smartTarget(s)).toBe(near);
  });

  it('never targets through a cover wall', () => {
    const s = arena();
    const hidden = spawnEnemy(s, 'sniper', { x: 640, y: 390 }, { lockTarget: 'player', lock: 0.8 });
    const open = spawnEnemy(s, 'rusher', { x: 960, y: 540 });
    expect(wallsClear(s.player.pos, hidden.pos)).toBe(false);
    expect(visibleHostiles(s)).toEqual([open]);
    expect(smartTarget(s)).toBe(open);
    expect(tapTarget(s, hidden.pos, 60)).toBeNull();
  });

  it('never targets through smoke, or a hostile hiding inside a cloud', () => {
    const s = arena();
    const veiled = spawnEnemy(s, 'rusher', { x: 760, y: 540 });
    const open = spawnEnemy(s, 'rusher', { x: 300, y: 540 });
    s.smokes = [veil(700, 540)];
    expect(smartTarget(s)).toBe(open);
    s.smokes = [veil(760, 540)];
    expect(smartTarget(s)).toBe(open);
    expect(tapTarget(s, veiled.pos, 60)).toBeNull();
    s.smokes = [];
    expect(smartTarget(s)).toBe(veiled);
  });

  it("still sees out of the veil the drone is standing in", () => {
    const s = arena();
    const rusher = spawnEnemy(s, 'rusher', { x: 900, y: 540 });
    s.smokes = [veil(660, 540, TUNING.smokeRadius)];
    expect(smartTarget(s)).toBe(rusher);
  });

  it('passes over a shield it would only bounce off, while anything else is in sight', () => {
    const s = arena();
    const front = spawnEnemy(s, 'breacher', { x: 720, y: 540 }, { facing: Math.PI }); // shield toward the drone
    expect(smartTarget(s)).toBe(front);
    const rusher = spawnEnemy(s, 'rusher', { x: 300, y: 540 });
    expect(smartTarget(s)).toBe(rusher);
    front.shield = false;
    expect(smartTarget(s)).toBe(front);
  });

  it('snaps an arena tap to the hostile under the thumb, else shoots the spot', () => {
    const s = arena();
    const a = spawnEnemy(s, 'rusher', { x: 900, y: 540 });
    const b = spawnEnemy(s, 'rusher', { x: 940, y: 540 });
    expect(tapTarget(s, { x: 930, y: 540 }, 40)).toBe(b);
    expect(tapTarget(s, { x: 870, y: 540 }, 40)).toBe(a);
    expect(tapTarget(s, { x: 900, y: 660 }, 40)).toBeNull();
    const up = { x: 0, y: -1 };
    expect(resolveAim(s, { kind: 'point', at: { x: 925, y: 545 }, snap: 40 }, up)).toEqual(b.pos);
    expect(resolveAim(s, { kind: 'point', at: { x: 200, y: 700 }, snap: 40 }, up)).toEqual({ x: 200, y: 700 });
    expect(resolveAim(s, { kind: 'drag', dir: { x: -1, y: 0 } }, up)).toEqual({ x: 640 - PAD_AIM_REACH, y: 540 });
    s.enemies = [];
    expect(resolveAim(s, { kind: 'smart' }, up)).toEqual({ x: 640, y: 540 - PAD_AIM_REACH });
  });

  it('is a pure, deterministic read of the state', () => {
    const s = createGame(cfg(2027));
    run(s, 60 * 22, botInput);
    const before = structuredClone(s);
    const read = () => [smartTarget(s)?.id, veilAim(s), arcAim(s), visibleHostiles(s).map((e) => e.id)];
    expect(read()).toEqual(read());
    expect(s).toEqual(before);
  });
});

describe('thumb ability aim', () => {
  it('throws SMOKE across a lock on the drone, breaking it', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    const sniper = spawnEnemy(s, 'sniper', { x: 1100, y: 540 }, { perch: { x: 1100, y: 540 }, sniperCd: 0 });
    run(s, 30);
    expect(sniper.lockTarget).toBe('player');
    const at = veilAim(s)!;
    expect(at).toEqual({ x: 710, y: 540 });
    step(s, { ...idleInput(), aimX: at.x, aimY: at.y, smoke: true });
    expect(s.stats.locksBroken).toBe(1);
  });

  it('covers a relay sightline at its nearest point, if the throw reaches', () => {
    const s = quiet();
    s.player.pos = { x: 250, y: 660 };
    const relay = s.relays[0].pos;
    const sniper = spawnEnemy(s, 'sniper', { x: 80, y: 620 }, { perch: { x: 80, y: 620 }, lockTarget: 0, lock: 0.4, sniperCd: 0 });
    const at = veilAim(s)!;
    expect(smokeOccludes(sniper.pos, relay, [{ pos: at, r: 1 }])).toBe(true);
    step(s, { ...idleInput(), aimX: at.x, aimY: at.y, smoke: true });
    expect(s.stats.locksBroken).toBe(1);
    s.player.pos = { x: 1200, y: 100 };
    sniper.lockTarget = 0;
    sniper.lock = 0.4;
    expect(veilAim(s)).toBeNull();
  });

  it('points FLASH at what a flash counters: tether, then shield, then lock, then nearest', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    expect(arcAim(s)).toBeNull();
    const rusher = spawnEnemy(s, 'rusher', { x: 700, y: 540 });
    expect(arcAim(s)).toEqual(rusher.pos);
    const sniper = spawnEnemy(s, 'sniper', { x: 940, y: 540 }, { lockTarget: 'player', lock: 0.5 });
    expect(arcAim(s)).toEqual(sniper.pos);
    const breacher = spawnEnemy(s, 'breacher', { x: 420, y: 540 });
    expect(arcAim(s)).toEqual(breacher.pos);
    const jammer = spawnEnemy(s, 'jammer', { x: 640, y: 690 }, { channeling: true });
    expect(arcAim(s)).toEqual(jammer.pos);
    s.enemies = [];
    spawnEnemy(s, 'jammer', { x: 640, y: 390 }, { channeling: true }); // behind the central wall
    spawnEnemy(s, 'jammer', { x: 1200, y: 540 }, { channeling: true }); // out of range
    expect(arcAim(s)).toBeNull();
  });
});

describe('thumb frame', () => {
  const up = { x: 0, y: -1 };
  const ready = () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    return { s, pads: idlePads() };
  };
  const play = (s: GameState, pads: TouchPads, now = 0) => {
    const f = touchFrame(s, pads, now, up);
    step(s, { ...idleInput(), moveX: pads.move.x, moveY: pads.move.y, aimX: f.aim.x, aimY: f.aim.y, fire: f.fire, smoke: f.smoke, flash: f.flash });
    spendTouch(pads, f, s.events.some((e) => e.type === 'shot'), DT);
    return f;
  };

  it('holds fire at rest and rests the reticle on the smart target', () => {
    const { s, pads } = ready();
    const rusher = spawnEnemy(s, 'rusher', { x: 900, y: 540 });
    const f = touchFrame(s, pads, 0, up);
    expect(f).toEqual({ aim: rusher.pos, fire: false, smoke: false, flash: false });
    s.enemies = [];
    pads.move = { x: 0.6, y: 0 };
    expect(touchFrame(s, pads, 0, up).aim).toEqual({ x: 640 + PAD_AIM_REACH, y: 540 }); // face where the stick points
  });

  it("fires a tap's shot once, at the smart target", () => {
    const { s, pads } = ready();
    spawnEnemy(s, 'rusher', { x: 900, y: 540 });
    pads.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
    play(s, pads);
    expect([s.stats.shots, s.stats.kills, pads.shot]).toEqual([1, 1, null]);
    run(s, 30);
    expect(s.stats.shots).toBe(1);
  });

  it('keeps a tapped shot through the coil cooldown, then drops a stale one', () => {
    const { s, pads } = ready();
    s.player.fireCd = 0.15;
    pads.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
    for (let i = 0; i < 12; i++) play(s, pads);
    expect([s.stats.shots, pads.shot]).toEqual([1, null]);
    s.player.suppressed = 1;
    pads.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
    for (let i = 0; i < 90; i++) play(s, pads);
    expect([s.stats.shots, pads.shot]).toEqual([1, null]); // no surprise bolt after suppression lifts
  });

  it('auto-fires a held FIRE pad and aims along a drag', () => {
    const { s, pads } = ready();
    const rusher = spawnEnemy(s, 'rusher', { x: 900, y: 540 });
    pads.fire = pressDown(1, { x: 700, y: 300 }, 0);
    expect(touchFrame(s, pads, HOLD_MS - 1, up).fire).toBe(false);
    expect(touchFrame(s, pads, HOLD_MS, up)).toMatchObject({ aim: rusher.pos, fire: true });
    pads.fire = pressMove(pads.fire, { x: 640, y: 300 });
    expect(touchFrame(s, pads, 20, up)).toMatchObject({ aim: { x: 640 - PAD_AIM_REACH, y: 540 }, fire: true });
    pads.fire = pressMove(pads.fire, pads.fire.start); // back to centre: keep the last direction
    expect(touchFrame(s, pads, 30, { x: 1, y: 0 }).aim).toEqual({ x: 640 + PAD_AIM_REACH, y: 540 });
  });

  it('aims an untargeted SMOKE at the lock and holds the bolt for that step', () => {
    const { s, pads } = ready();
    spawnEnemy(s, 'rusher', { x: 560, y: 600 });
    spawnEnemy(s, 'sniper', { x: 1100, y: 540 }, { perch: { x: 1100, y: 540 }, lockTarget: 'player', lock: 0.5, sniperCd: 0 });
    pads.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
    pads.smoke = true;
    const f = play(s, pads);
    expect(f).toEqual({ aim: { x: 710, y: 540 }, fire: false, smoke: true, flash: false });
    expect([s.stats.locksBroken, s.stats.shots, pads.smoke]).toEqual([1, 0, false]);
    play(s, pads);
    expect(s.stats.shots).toBe(1); // the tapped shot follows on the next step
  });

  it('lets a thumb that is aiming steer the ability instead', () => {
    const { s, pads } = ready();
    spawnEnemy(s, 'sniper', { x: 1100, y: 540 }, { lockTarget: 'player', lock: 0.5 });
    pads.arena = { id: 3, at: { x: 640, y: 690 }, snap: 40 };
    pads.smoke = true;
    expect(touchFrame(s, pads, 0, up).aim).toEqual({ x: 640, y: 690 });
  });

  it('throws one ability per step and holds presses through a hit-stop freeze', () => {
    const { s, pads } = ready();
    pads.smoke = true;
    pads.flash = true;
    s.hitStop = TUNING.hitStop;
    expect(play(s, pads)).toMatchObject({ smoke: false, flash: false });
    expect([pads.smoke, pads.flash]).toEqual([true, true]);
    s.hitStop = 0;
    expect(play(s, pads)).toMatchObject({ smoke: true, flash: false });
    expect(play(s, pads)).toMatchObject({ smoke: false, flash: true });
    expect([s.smokes.length, s.player.flashCd > 9, pads.smoke, pads.flash]).toEqual([1, true, false, false]);
  });

  it('plays a whole match from thumb input deterministically', () => {
    const thumbs = (seed: number) => {
      const s = createGame(cfg(seed));
      const pads = idlePads();
      let dir = up;
      for (let i = 0; i < 60 * 75 && s.phase === 'playing'; i++) {
        pads.move = stickVector({ x: 0, y: 0 }, { x: Math.cos(i / 80) * 60, y: Math.sin(i / 80) * 30 });
        if (i % 14 === 0) pads.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
        if (i % 480 === 0) pads.smoke = true;
        if (i % 620 === 0) pads.flash = true;
        const f = touchFrame(s, pads, (i * 1000) / 60, dir);
        step(s, { ...idleInput(), moveX: pads.move.x, moveY: pads.move.y, aimX: f.aim.x, aimY: f.aim.y, fire: f.fire, smoke: f.smoke, flash: f.flash });
        spendTouch(pads, f, s.events.some((e) => e.type === 'shot'), DT);
        dir = norm(sub(f.aim, s.player.pos));
      }
      return s;
    };
    const a = thumbs(2027);
    const b = thumbs(2027);
    expect(a.result).toEqual(b.result);
    expect(a.frame).toBe(b.frame);
    expect(a.stats.kills).toBeGreaterThan(20);
    expect(a.schedule).toEqual(createGame(cfg(2027)).schedule); // thumbs never change the waves
  });
});

describe('touch styles stay off the mouse cabinet', () => {
  const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');
  const section = css.slice(css.indexOf('touch (phones) */'), css.indexOf('/* -------------------------------------------- accessibility mode */'));

  it('scopes every rule to .is-touch or to an element only the thumb deck renders', () => {
    const rules = section
      .slice(section.indexOf('*/') + 2)
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@(media|supports)[^{]*\{/g, '');
    const selectors = [...rules.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()));
    expect(selectors.length).toBeGreaterThan(100);
    const touchOnly = /^(html:has\(\.cab\.is-touch\)( body)?$|\.(cab\.is-touch|cell\.tools|results\.settling|stepper|step|touch-kit|deck|tz-move|stick|stick-tag|thumb|t-well|t-pie|t-track|t-arc|t-knob|rotate-hint)(?![\w-]))/;
    for (const sel of selectors) expect(sel).toMatch(touchOnly);
  });

  it('keeps the report inside a 568px phone: the preview hint wraps and the initial dials narrow', () => {
    expect(css).toMatch(/\.tagentry \.preview-note \+ \.hint \{ white-space: normal; \}/);
    expect(section).toMatch(/max-width: 639px\) \{\s*\.cab\.is-touch \.tagrow \{ gap: 6px; \}\s*\.cab\.is-touch \.slot,\s*\.cab\.is-touch \.step \{ width: 32px; \}/);
  });

  it('keeps the thumb surfaces from scrolling or zooming the page', () => {
    for (const sel of ['.cab.is-touch .stage.live', '.cab.is-touch .bar', '.tz-move', '.thumb'])
      expect(new RegExp(`${sel.replaceAll('.', '\\.')}\\s*{[^}]*touch-action:\\s*none`).test(section), sel).toBe(true);
  });
});

// ------------------------------------------------- bot runs and the ladder

describe('preview runs never reach the event ladder', () => {
  const HERE = ladderPartition('GDC 2027', challengePartition('C9-GDC27'));
  const config = makeConfig({ seed: challengeSeed('C9-GDC27')!.seed, seedLabel: 'C9-GDC27', mode: 'challenge' });
  const bot = previewRun(config);
  /** A weak run played by hand on the same waves: a drone that never moves or fires. */
  const person = simulate(config, () => idleInput());
  /** Stands in for localStorage and records every write. */
  const spyStore = () => {
    const inner = memoryStore();
    const writes: string[] = [];
    const setItem = (k: string, v: string) => {
      writes.push(k);
      inner.setItem(k, v);
    };
    return { writes, getItem: inner.getItem, setItem };
  };

  it('turns on for ?preview=results and nothing else', () => {
    expect(previewFlag('?preview=results')).toBe(true);
    expect(previewFlag('?seed=C9-GDC27&booth=1&preview=results')).toBe(true);
    for (const query of ['', '?preview', '?preview=', '?preview=1', '?preview=RESULTS', '?warm=30']) expect(previewFlag(query), query).toBe(false);
  });

  it('never writes to localStorage, whatever initials are sent to LOCK', () => {
    const store = spyStore();
    expect(bot.result!.score).toBeGreaterThan(30_000); // an S+ autopilot run
    for (const tag of ['C9A', 'AAA']) expect(lockRun(store, bot, { tag, partition: HERE, at: 1 })).toBeNull();
    expect(store.writes).toEqual([]);
    expect(loadBoard(store, HERE)).toEqual([]);
  });

  it('never ranks, and never takes the #1 ghost from a real run', () => {
    const store = spyStore();
    expect(lockRun(store, person, { tag: 'NOV', partition: HERE, at: 1 })?.position).toBe(1);
    const written = store.getItem(STORAGE_KEY);
    expect(projectedPosition(store, HERE, bot.result!.score)).toBe(1); // unguarded, it would lead
    expect(runPosition(store, HERE, bot)).toBe(0);
    expect(lockRun(store, bot, { tag: 'C9A', partition: HERE, at: 2 })).toBeNull();
    expect([store.writes.length, store.getItem(STORAGE_KEY)]).toEqual([1, written]);
    expect(ghostFor(loadBoard(store, HERE), 'challenge')?.tag).toBe('NOV');
  });

  it('marks only the preview run, so the next run on the same seed locks as normal', () => {
    expect([isBotRun(bot), isBotRun(person), isBotRun(createGame(config))]).toEqual([true, false, false]);
    const store = memoryStore();
    expect(runPosition(store, HERE, person)).toBe(1);
    const locked = lockRun(store, person, { tag: 'NOV', partition: HERE, at: 1 })!;
    expect(locked.board[0]).toMatchObject({ tag: 'NOV', score: person.result!.score, trace: scoreTrace(person.result!.timeline) });
  });

  it('also refuses the attract demo and a run still in play', () => {
    const store = spyStore();
    const demo = simulate(makeConfig({ seed: 7, mode: 'attract' }), botInput);
    expect(demo.result).not.toBeNull();
    for (const run of [demo, createGame(config)]) {
      expect(lockRun(store, run, { tag: 'C9A', partition: HERE, at: 1 })).toBeNull();
      expect(runPosition(store, HERE, run)).toBe(0);
    }
    expect(store.writes).toEqual([]);
  });

  it('keeps the App on the guarded path: it saves through lockRun, never saveEntry', () => {
    const app = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8');
    expect(app).toMatch(/previewRun\(makeConfig/);
    expect(app).toMatch(/lockRun\(store, gameRef\.current/);
    expect(app).not.toMatch(/\bsaveEntry\b/);
  });
});

// ---------------------------------------------------- landscape stick zone

describe('landscape stick zone leaves ALPHA to the finger', () => {
  /** Stage boxes on landscape touch screens: the viewport less the 36px compact bar, or 80px of cabinet chrome. */
  const STAGES: Array<[number, number]> = [[568, 284], [640, 324], [667, 339], [844, 354], [932, 394], [1024, 732], [1180, 784], [1280, 720], [1920, 1000]];
  const ALPHA = RELAYS[0].pos;
  /** Where ALPHA sits on screen, in stage px. */
  const alphaOn = (w: number, h: number) => {
    const { k, ox, oy } = fitArena(w, h);
    return { x: ox + ALPHA.x * k, y: oy + ALPHA.y * k, r: RELAY_RADIUS * k };
  };
  /** The zone is anchored bottom-left. A press inside it is the stick; anywhere else it reaches the arena. */
  const onStick = (w: number, h: number, p: Vec) => p.x < stickZone(w, h).width && p.y > h - stickZone(w, h).height;
  /** What App.tsx records for a finger held on the arena at a stage point. */
  const holdAt = (w: number, h: number, p: Vec): TouchPads => {
    const { k, ox, oy } = fitArena(w, h);
    const at = { x: (p.x - ox) / k, y: (p.y - oy) / k };
    return { ...idlePads(), arena: { id: 1, at, snap: SNAP_PX / k }, shot: { intent: { kind: 'point', at, snap: SNAP_PX / k }, ttl: SHOT_BUFFER } };
  };
  const hold = (s: GameState, pads: TouchPads, frames: number, glide = false) => {
    for (let i = 0; i < frames; i++) {
      const f = touchFrame(s, pads, (i * 1000) / 60, { x: 0, y: -1 });
      step(s, { ...idleInput(), aimX: f.aim.x, aimY: f.aim.y, fire: f.fire, glide });
      spendTouch(pads, f, s.events.some((e) => e.type === 'shot'), DT);
    }
  };

  it('never covers the ALPHA hull, at any landscape size', () => {
    for (const [w, h] of STAGES) {
      const a = alphaOn(w, h);
      for (const dx of [-a.r - 4, -a.r, 0, a.r]) expect(onStick(w, h, { x: a.x + dx, y: a.y }), `${w}×${h} ${dx}`).toBe(false);
      // the upper arena above ALPHA's column is free too
      expect(onStick(w, h, { x: 24, y: h * 0.3 }), `${w}×${h} upper left`).toBe(false);
    }
  });

  it('keeps the resting stick and the bottom-left corner under the thumb', () => {
    for (const [w, h] of STAGES) {
      const { width } = stickZone(w, h);
      const a = alphaOn(w, h);
      expect(width).toBeGreaterThanOrEqual(Math.min(STICK_ZONE_MIN, Math.max(48, Math.floor(a.x - a.r - 20))));
      // the same clamp the stylesheet places the resting stick with
      const rest = Math.min(80, Math.max(60, width - 60));
      for (const p of [{ x: rest, y: h - 80 }, { x: 16, y: h - 16 }]) expect(onStick(w, h, p), `${w}×${h}`).toBe(true);
    }
  });

  it('a press held on ALPHA shoots what is there and keeps firing', () => {
    const [w, h] = [844, 354];
    expect(onStick(w, h, alphaOn(w, h))).toBe(false);
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    spawnEnemy(s, 'rusher', { x: 262, y: 492 });
    hold(s, holdAt(w, h, alphaOn(w, h)), 90);
    expect(s.stats.kills).toBe(1);
    expect(s.stats.shots).toBeGreaterThanOrEqual(6); // 1.5 s of auto-fire
    // still aimed at ALPHA from wherever recoil has nudged the drone
    expect(s.player.aim).toBeCloseTo(Math.atan2(ALPHA.y - s.player.pos.y, ALPHA.x - s.player.pos.x), 2);
  });

  it('one-hand Glide held on ALPHA flies the drone to it', () => {
    const s = quiet();
    s.player.pos = { x: 640, y: 540 };
    hold(s, holdAt(844, 354, alphaOn(844, 354)), 180, true);
    expect(dist(s.player.pos, ALPHA)).toBeLessThan(TUNING.glideStandoff + 10);
  });

  it('is applied to the landscape stick zone by the stylesheet and the deck', () => {
    const css = readFileSync(fileURLToPath(new URL('../styles.css', import.meta.url)), 'utf8');
    expect(css).toMatch(/@media \(orientation: landscape\), \(min-width: 1000px\) \{\s*\.cab\.is-touch \.tz-move \{ width: var\(--stick-w/);
    const deck = readFileSync(fileURLToPath(new URL('../TouchDeck.tsx', import.meta.url)), 'utf8');
    expect(deck).toContain('setZone(stickZone(el.clientWidth, el.clientHeight))');
  });
});

// ------------------------------------------------------------ font licenses

describe('third-party licenses ship with the bundle', () => {
  const read = (path: string) => readFileSync(fileURLToPath(new URL(`../../${path}`, import.meta.url)), 'utf8');
  /** Every @fontsource family the app bundles. */
  const fonts = [...new Set([...read('src/main.tsx').matchAll(/@fontsource\/([a-z-]+)\//g)].map((m) => m[1]))].sort();

  it('carries each font\'s copyright notice and full SIL OFL 1.1 text, verbatim', () => {
    expect(fonts).toEqual(['jetbrains-mono', 'space-grotesk']);
    const notices = read('public/THIRD_PARTY_LICENSES.txt');
    for (const font of fonts) {
      const license = read(`node_modules/@fontsource/${font}/LICENSE`);
      expect(license).toContain('SIL OPEN FONT LICENSE Version 1.1');
      expect(notices, font).toContain(license);
    }
    expect(read('THIRD_PARTY_LICENSES.txt')).toBe(notices);
  });

  /** Every library compiled into the JavaScript bundle: runtime dependencies, React's scheduler and the bundler's helpers. */
  const libraries = (): Array<[string, string]> => {
    const direct = Object.keys(JSON.parse(read('package.json')).dependencies).filter((d) => !d.startsWith('@fontsource/'));
    const inherited = direct.flatMap((d) => Object.keys(JSON.parse(read(`node_modules/${d}/package.json`)).dependencies ?? {}));
    const vite = read('node_modules/vite/LICENSE.md').split('# Licenses of bundled dependencies')[0];
    const rolldown = read('node_modules/rolldown/LICENSE').split('end of terms and conditions')[0];
    return [
      ...[...direct, ...inherited].map((d): [string, string] => [d, read(`node_modules/${d}/LICENSE`)]),
      ['vite', vite.slice(vite.indexOf('MIT License'))],
      ['rolldown', rolldown],
    ];
  };

  it('carries the notice of every library in the JavaScript bundle, verbatim', () => {
    expect(libraries().map(([name]) => name).sort()).toEqual(['lucide-react', 'react', 'react-dom', 'rolldown', 'scheduler', 'vite']);
    const notices = read('public/THIRD_PARTY_LICENSES.txt');
    for (const [name, license] of libraries()) expect(notices, name).toContain(license.trim());
  });

  it('ships them in the GitHub Pages bundle beside the WOFF2 files', () => {
    const shipped = read('docs/THIRD_PARTY_LICENSES.txt');
    for (const font of fonts) expect(shipped, 'run npm run build:pages').toContain(read(`node_modules/@fontsource/${font}/LICENSE`));
    for (const [name, license] of libraries()) expect(shipped, `${name}: run npm run build:pages`).toContain(license.trim());
  });
});

describe('v2.9.1 adversarial polish guards', () => {
  it('isolates the v2 booth ladder from legacy pre-v2.9 preview pollution in localStorage', () => {
    expect(STORAGE_KEY).toBe('skyline9.booth.v2');
    const store = memoryStore();
    store.setItem('skyline9.booth.v1', JSON.stringify([{ tag: 'C9X', score: 99999, rank: 'S+', partition: 'GDC 2027|C9-GDC27', peakCombo: 5, accuracy: 90, at: 1 }]));
    expect(loadBoard(store, 'GDC 2027|C9-GDC27')).toEqual([]);
  });

  it('keeps the landscape stick zone strictly clear of ALPHA even on compact 540x360 viewports', () => {
    for (const [w, h] of [[540, 360], [640, 360], [844, 390], [932, 430]]) {
      const { k, ox } = fitArena(w, h);
      const alphaEdge = ox + (RELAYS[0].pos.x - RELAY_RADIUS) * k;
      expect(stickZone(w, h).width, `${w}x${h}`).toBeLessThan(alphaEdge);
    }
  });
});
