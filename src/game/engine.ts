/**
 * SKYLINE 9 // RELAY OVERRIDE — headless fixed-timestep simulation.
 *
 * - No DOM, no Math.random, no wall-clock time: given (config, inputs) the
 *   simulation is bit-for-bit reproducible. That is what makes the Daily
 *   Booth Seed fair and the whole engine testable in Vitest.
 * - step() mutates a plain-data GameState in place for speed and appends
 *   GameEvents that the renderer and audio layers consume.
 */
import {
  CORE_POINTS,
  PLAYER_SPAWN,
  RELAYS,
  RELAY_RADIUS,
  SNIPER_PERCHES,
  SPAWN_POINTS,
  WORLD,
  add,
  angleDiff,
  clamp,
  dist,
  dot,
  fromAngle,
  lerp,
  lineOfSight,
  norm,
  resolveWalls,
  scale,
  segmentCircleT,
  smokeOccludes,
  steerPoint,
  sub,
  wallHitT,
  wallsClear,
} from './arena';
import { mulberry32, nextRandom } from './prng';
import type {
  Act,
  ClutchHighlight,
  Enemy,
  EnemyKind,
  GameConfig,
  GameEvent,
  GameState,
  InputFrame,
  MatchResult,
  Player,
  PoseAction,
  PoseSample,
  Rank,
  RunMode,
  SpawnEvent,
  Stats,
  TelemetryEvent,
  Vec,
} from './types';

// ------------------------------------------------------------------ tuning

export const DT = 1 / 60;
export const MATCH_SECONDS = 60;

/** Ghost replay recorder: one pose sample every 0.1 s of match time, t = 0 through 60. */
export const POSE_HZ = 10;
export const POSE_MAX = MATCH_SECONDS * POSE_HZ + 1;
/** A higher action wins its 0.1 s window. */
export const POSE_ACTION = { none: 0, shot: 1, smoke: 2, flash: 3 } as const;

export const TUNING = {
  playerSpeed: 330,
  playerRadius: 12,
  glideStandoff: 120,
  fireInterval: 0.2,
  fireIntervalOverdrive: 0.11,
  railRange: 1600,
  smokeCooldown: 8,
  smokeRadius: 78,
  smokeDuration: 6,
  smokeMaxThrow: 320,
  flashCooldown: 10,
  flashRange: 340,
  flashHalfAngle: (55 * Math.PI) / 180,
  flashStun: 1.8,
  exposeDuration: 3.5,
  sniperLockTime: 1.3,
  sniperConfuse: 1.6,
  suppressTime: 1.2,
  comboWindow: 2.6,
  /** Multi-kill freeze-frame, rounded to whole ticks (two at 60 Hz). */
  hitStop: 0.035,
  /** How long the Act II / Act III broadcast stinger stays up. */
  actBannerSeconds: 1.6,
  coreBonus: 500,
  coreOverdrive: 3,
  coreTtl: 7,
  perfectHoldBonus: 2500,
  integrityBonusPerPoint: 10,
  /** Flat tactical bonuses: reward the counter-play, not just the kill. */
  lockBreakBonus: 250,
  jamCutBonus: 200,
} as const;

export const KILL_POINTS: Record<EnemyKind, number> = { rusher: 100, sniper: 250, jammer: 200, breacher: 300 };

const ENEMY_SPEC: Record<EnemyKind, { hp: number; radius: number; speed: number }> = {
  rusher: { hp: 1, radius: 11, speed: 175 },
  sniper: { hp: 2, radius: 12, speed: 150 },
  jammer: { hp: 3, radius: 14, speed: 115 },
  breacher: { hp: 4, radius: 15, speed: 72 },
};

const RELAY_DAMAGE = { rusher: 14, breacher: 28, sniperShot: 12, jamPerSecond: 4.5 } as const;

/** Breacher front shield covers ±65° around its facing. */
export const SHIELD_COS = Math.cos((65 * Math.PI) / 180);

export const MODE_NAMES: Record<RunMode, string> = {
  daily: 'DAILY SEED',
  open: 'OPEN PLAY',
  challenge: 'CHALLENGE SEED',
  attract: 'AUTOPILOT',
};

export const ACT_NAMES: Record<Act, string> = {
  1: 'OPENING CONTACT',
  2: 'MID-ROUND SPLIT',
  3: 'CLUTCH OVERTIME',
};

export const actAt = (t: number): Act => (t < 20 ? 1 : t < 45 ? 2 : 3);

/** Broadcast stinger copy for the two mid-match act breaks. */
export const ACT_STINGERS: Record<2 | 3, string> = {
  2: `ACT II // ${ACT_NAMES[2]} — SNIPERS & BREACHERS INBOUND`,
  3: `ACT III // ${ACT_NAMES[3]} — ALL RELAYS CONTESTED`,
};

/** Combo → score multiplier tiers. 3x and above unlocks piercing railshots. */
export function comboMultiplier(combo: number): number {
  if (combo >= 20) return 4;
  if (combo >= 10) return 3;
  if (combo >= 5) return 2;
  return 1;
}

export const RANK_THRESHOLDS: ReadonlyArray<[Rank, number]> = [
  ['S+', 30000],
  ['S', 22000],
  ['A', 15000],
  ['B', 8000],
  ['C', 0],
];

export function rankFor(score: number): Rank {
  for (const [rank, min] of RANK_THRESHOLDS) if (score >= min) return rank;
  return 'C';
}

export interface PaceTarget {
  /** Telemetry-bar text, e.g. `NEXT: S 22,000` or `BOOTH #1 PACE`. */
  label: string;
  /** Score that must be reached next, or null once the player is on #1 pace. */
  target: number | null;
  /** Points still needed (0 when on #1 pace). */
  toGo: number;
  onTop: boolean;
}

const PACE_LADDER: ReadonlyArray<[Rank, number]> = [
  ['A', 15000],
  ['S', 22000],
  ['S+', 30000],
];

export const formatPoints = (n: number): string => Math.max(0, Math.round(n)).toLocaleString('en-US');

/**
 * Next-Rank Pace Indicator: A → S → S+ → the current booth #1 score.
 * `boothBest` is the top score on the seed's board (0 if empty).
 */
export function paceTarget(score: number, boothBest = 0): PaceTarget {
  for (const [rank, min] of PACE_LADDER)
    if (score < min) return { label: `NEXT: ${rank} ${formatPoints(min)}`, target: min, toGo: min - score, onTop: false };
  if (score < boothBest)
    return { label: `NEXT: #1 ${formatPoints(boothBest)}`, target: boothBest, toGo: boothBest - score, onTop: false };
  return { label: 'BOOTH #1 PACE', target: null, toGo: 0, onTop: true };
}

// ---------------------------------------------------------------- schedule

/** Deterministic wave schedule for a seed: same seed → same 60 seconds. */
export function buildSchedule(seed: number): SpawnEvent[] {
  const rng = mulberry32(seed ^ 0x9e3779b9);
  const out: SpawnEvent[] = [];
  const lane = () => Math.floor(rng() * SPAWN_POINTS.length);
  const jitter = () => 0.75 + rng() * 0.5;

  // Rushers: steady drumbeat that tightens every act.
  for (let t = 1.0; t < 58.5; ) {
    out.push({ t, kind: 'rusher', point: lane() });
    const a = actAt(t);
    t += (a === 1 ? 1.45 : a === 2 ? 1.0 : 0.68) * jitter();
  }
  // Rush packs: three wedges from one lane.
  for (const base of [12, 31, 47, 53.5]) {
    const p = lane();
    const t0 = base + rng() * 1.5;
    for (let i = 0; i < 3; i++) out.push({ t: t0 + i * 0.22, kind: 'rusher', point: p });
  }
  // Sightline Snipers.
  for (let t = 5.5; t < 57; ) {
    out.push({ t, kind: 'sniper', point: Math.floor(rng() * SNIPER_PERCHES.length) });
    const a = actAt(t);
    t += (a === 1 ? 7.5 : a === 2 ? 6.2 : 4.6) * jitter();
  }
  // EMP Jammers.
  for (let t = 13; t < 57; ) {
    out.push({ t, kind: 'jammer', point: lane() });
    const a = actAt(t);
    t += (a === 1 ? 9 : a === 2 ? 7.4 : 5.2) * jitter();
  }
  // Shield Breachers from the Mid-Round Split onward.
  for (let t = 21; t < 56; ) {
    out.push({ t, kind: 'breacher', point: lane() });
    t += (actAt(t) === 2 ? 7.2 : 4.8) * jitter();
  }
  out.sort((a, b) => a.t - b.t || a.point - b.point);
  return out;
}

/** Overclock Core drop times: one per act after the opener. */
export function buildCoreTimes(seed: number): number[] {
  const rng = mulberry32(seed ^ 0x85ebca6b);
  return [16 + rng() * 4, 33 + rng() * 5, 49 + rng() * 4];
}

// ------------------------------------------------------------------ create

export function emptyStats(): Stats {
  return {
    shots: 0,
    hits: 0,
    kills: 0,
    killsByKind: { rusher: 0, sniper: 0, jammer: 0, breacher: 0 },
    locksBroken: 0,
    breachersCracked: 0,
    jammersCancelled: 0,
    peakCombo: 0,
    coresGrabbed: 0,
    breaches: 0,
    playerHits: 0,
    multiKills: 0,
  };
}

export function makeConfig(partial: Partial<GameConfig> & { seed: number }): GameConfig {
  return Object.freeze({
    seedLabel: partial.seedLabel ?? `SEED-${(partial.seed >>> 0).toString(16).toUpperCase()}`,
    mode: partial.mode ?? 'open',
    duration: partial.duration ?? MATCH_SECONDS,
    dt: partial.dt ?? DT,
    seed: partial.seed >>> 0,
  });
}

export interface CreateOptions {
  /** Replace the generated wave schedule (used by tests and tutorials). */
  schedule?: SpawnEvent[];
  coreTimes?: number[];
}

const poseSample = (p: Player, action: PoseAction): PoseSample => ({ x: p.pos.x, y: p.pos.y, aim: p.aim, action });

export function createGame(config: GameConfig, opts: CreateOptions = {}): GameState {
  const player: Player = {
    pos: { ...PLAYER_SPAWN },
    vel: { x: 0, y: 0 },
    aim: -Math.PI / 2,
    radius: TUNING.playerRadius,
    fireCd: 0,
    smokeCd: 0,
    flashCd: 0,
    overdrive: 0,
    suppressed: 0,
    recoil: 0,
  };
  return {
    config,
    rng: (config.seed ^ 0xc2b2ae35) | 0,
    t: 0,
    frame: 0,
    phase: 'playing',
    act: 1,
    actBanner: null,
    player,
    relays: RELAYS.map((r) => ({ id: r.id, pos: { ...r.pos }, integrity: 100, breached: false, hitFlash: 0 })),
    enemies: [],
    smokes: [],
    traces: [],
    pulses: [],
    cores: [],
    schedule: opts.schedule ?? buildSchedule(config.seed),
    scheduleIdx: 0,
    coreTimes: opts.coreTimes ?? buildCoreTimes(config.seed),
    coreIdx: 0,
    nextId: 1,
    score: 0,
    combo: 0,
    comboTimer: 0,
    multiplier: 1,
    hitStop: 0,
    buffered: { smoke: false, flash: false },
    lastBeat: -1,
    stats: emptyStats(),
    events: [],
    result: null,
    telemetry: [{ t: 0, minRelay: 100, avgRelay: 100, combo: 0, mult: 1, score: 0, threat: 0, events: [] }],
    telemetryPending: [],
    telemetryPeakMult: 1,
    clutch: {},
    pose: [poseSample(player, POSE_ACTION.none)],
    posePending: POSE_ACTION.none,
  };
}

export const idleInput = (): InputFrame => ({
  moveX: 0,
  moveY: 0,
  aimX: PLAYER_SPAWN.x,
  aimY: PLAYER_SPAWN.y - 100,
  fire: false,
  smoke: false,
  flash: false,
  glide: false,
});

// ------------------------------------------------------------------ spawning

function nearestLiveRelay(s: GameState, p: Vec): number {
  let best = -1;
  let bd = Infinity;
  s.relays.forEach((r, i) => {
    if (r.breached) return;
    const d = dist(p, r.pos);
    if (d < bd) {
      bd = d;
      best = i;
    }
  });
  return best;
}

/** Spawn an enemy directly. Exported for tests and tooling. */
export function spawnEnemy(s: GameState, kind: EnemyKind, pos: Vec, extra: Partial<Enemy> = {}): Enemy {
  const spec = ENEMY_SPEC[kind];
  const target = nearestLiveRelay(s, pos);
  const e: Enemy = {
    id: s.nextId++,
    kind,
    pos: { ...pos },
    vel: { x: 0, y: 0 },
    facing: target >= 0 ? Math.atan2(s.relays[target].pos.y - pos.y, s.relays[target].pos.x - pos.x) : 0,
    hp: spec.hp,
    maxHp: spec.hp,
    radius: spec.radius,
    speed: spec.speed,
    targetRelay: target,
    stun: 0,
    hitFlash: 0,
    waypoint: null,
    navTimer: 0,
    age: 0,
    perch: null,
    perchIndex: -1,
    lock: 0,
    lockTarget: null,
    sniperCd: 0.6,
    confused: 0,
    sweep: 0,
    park: null,
    channeling: false,
    channelDelay: 0.4,
    shield: kind === 'breacher',
    exposed: 0,
    ...extra,
  };
  if (kind === 'jammer' && !e.park && target >= 0) {
    const r = s.relays[target].pos;
    const dir = norm(sub(pos, r));
    const park = add(r, scale(dir, 150));
    resolveWalls(park, e.radius + 6);
    e.park = park;
  }
  s.enemies.push(e);
  s.events.push({ type: 'spawn', kind, pos: { ...e.pos } });
  return e;
}

function spawnScheduled(s: GameState, ev: SpawnEvent): void {
  if (ev.kind === 'sniper') {
    const taken = new Set(s.enemies.filter((e) => e.kind === 'sniper').map((e) => e.perchIndex));
    if (taken.size >= 3) return;
    let idx = ev.point % SNIPER_PERCHES.length;
    for (let i = 0; i < SNIPER_PERCHES.length && taken.has(idx); i++) idx = (idx + 1) % SNIPER_PERCHES.length;
    const perch = SNIPER_PERCHES[idx];
    // enter from the nearest edge
    const from: Vec =
      perch.y < WORLD.h / 2
        ? { x: perch.x, y: 14 }
        : { x: perch.x < WORLD.w / 2 ? 14 : WORLD.w - 14, y: perch.y };
    spawnEnemy(s, 'sniper', from, { perch: { ...perch }, perchIndex: idx });
    return;
  }
  const p = SPAWN_POINTS[ev.point % SPAWN_POINTS.length];
  const jitter = { x: (nextRandom(s) - 0.5) * 30, y: (nextRandom(s) - 0.5) * 30 };
  const pos = add(p, jitter);
  resolveWalls(pos, 14);
  spawnEnemy(s, ev.kind, pos);
}

// ------------------------------------------------------------------ scoring

function registerKill(s: GameState, e: Enemy): number {
  s.combo += 1;
  s.comboTimer = TUNING.comboWindow;
  const prevMult = s.multiplier;
  s.multiplier = comboMultiplier(s.combo);
  const points = KILL_POINTS[e.kind] * s.multiplier;
  s.score += points;
  s.stats.kills += 1;
  s.stats.killsByKind[e.kind] += 1;
  if (s.combo > s.stats.peakCombo) s.stats.peakCombo = s.combo;
  if (s.multiplier > s.telemetryPeakMult) s.telemetryPeakMult = s.multiplier;
  s.events.push({ type: 'kill', pos: { ...e.pos }, kind: e.kind, points, combo: s.combo, multiplier: s.multiplier });
  if (s.multiplier > prevMult) {
    s.events.push({ type: 'comboTier', multiplier: s.multiplier, pos: { ...e.pos }, angle: s.player.aim });
    if (s.multiplier >= 3) recordOverdrive(s);
  }
  return points;
}

function breakCombo(s: GameState): void {
  if (s.combo > 0) s.events.push({ type: 'comboDrop' });
  s.combo = 0;
  s.comboTimer = 0;
  s.multiplier = 1;
}

function damageRelay(s: GameState, idx: number, amount: number): void {
  const r = s.relays[idx];
  if (!r || r.breached) return;
  r.integrity = Math.max(0, r.integrity - amount);
  r.hitFlash = 0.35;
  s.events.push({ type: 'relayHit', relay: idx, amount });
  if (r.integrity <= 0) {
    r.breached = true;
    s.stats.breaches += 1;
    s.events.push({ type: 'breach', relay: idx });
    breakCombo(s);
  }
}

// ------------------------------------------------------------------ player

export const isPiercing = (s: GameState): boolean => s.multiplier >= 3 || s.player.overdrive > 0;

function updatePlayer(s: GameState, input: InputFrame, dt: number): void {
  const p = s.player;
  let mx = clamp(input.moveX, -1, 1);
  let my = clamp(input.moveY, -1, 1);
  if (input.glide && mx === 0 && my === 0) {
    const to = { x: input.aimX - p.pos.x, y: input.aimY - p.pos.y };
    const d = Math.hypot(to.x, to.y);
    if (d > TUNING.glideStandoff) {
      const f = clamp((d - TUNING.glideStandoff) / 140, 0, 1);
      const way = norm(sub(steerPoint(p.pos, { x: input.aimX, y: input.aimY }, p.radius), p.pos));
      mx = way.x * f;
      my = way.y * f;
    }
  }
  const ml = Math.hypot(mx, my);
  if (ml > 1) {
    mx /= ml;
    my /= ml;
  }
  const speed = TUNING.playerSpeed * (p.suppressed > 0 ? 0.45 : 1) * (p.overdrive > 0 ? 1.15 : 1);
  const k = Math.min(1, dt * 14);
  p.vel.x = lerp(p.vel.x, mx * speed, k);
  p.vel.y = lerp(p.vel.y, my * speed, k);
  p.pos.x += p.vel.x * dt;
  p.pos.y += p.vel.y * dt;
  resolveWalls(p.pos, p.radius);
  p.aim = Math.atan2(input.aimY - p.pos.y, input.aimX - p.pos.x);
  p.recoil = Math.max(0, p.recoil - dt * 8);
  p.fireCd = Math.max(0, p.fireCd - dt);
  p.smokeCd = Math.max(0, p.smokeCd - dt);
  p.flashCd = Math.max(0, p.flashCd - dt);
  p.overdrive = Math.max(0, p.overdrive - dt);
  p.suppressed = Math.max(0, p.suppressed - dt);
}

/** Fire one Precision Railshot along the player's aim. */
function fireRailshot(s: GameState): void {
  const p = s.player;
  const dir = fromAngle(p.aim);
  const origin = add(p.pos, scale(dir, p.radius + 2));
  const far = add(origin, scale(dir, TUNING.railRange));
  const tw = wallHitT(origin, far);
  let end = { x: lerp(origin.x, far.x, tw), y: lerp(origin.y, far.y, tw) };
  const pierce = isPiercing(s);

  const hits: Array<{ e: Enemy; t: number }> = [];
  for (const e of s.enemies) {
    const t = segmentCircleT(origin, end, e.pos, e.radius + 3);
    if (t !== null) hits.push({ e, t });
  }
  hits.sort((a, b) => a.t - b.t || a.e.id - b.e.id);

  s.stats.shots += 1;
  let landed = false;
  let kills = 0;
  const dead = new Set<number>();
  for (const { e, t } of hits) {
    const hitPos = { x: lerp(origin.x, end.x, t), y: lerp(origin.y, end.y, t) };
    if (e.kind === 'breacher' && e.shield) {
      const facing = fromAngle(e.facing);
      // bolt travels along dir; it strikes the front when facing points back at the shooter
      if (dot(facing, scale(dir, -1)) > SHIELD_COS) {
        s.events.push({ type: 'deflect', pos: hitPos, angle: p.aim });
        end = hitPos;
        break;
      }
    }
    const crit = e.kind === 'breacher' && e.exposed > 0;
    e.hp -= crit ? 2 : 1;
    e.hitFlash = 0.08;
    landed = true;
    s.events.push({ type: 'hit', pos: hitPos, angle: p.aim, crit });
    if (e.hp <= 0) {
      dead.add(e.id);
      registerKill(s, e);
      kills += 1;
    }
    if (!pierce) {
      end = hitPos;
      break;
    }
  }
  if (dead.size) s.enemies = s.enemies.filter((e) => !dead.has(e.id));
  if (landed) s.stats.hits += 1;
  if (kills >= 2) {
    s.hitStop = TUNING.hitStop;
    s.stats.multiKills += 1;
    s.events.push({ type: 'multikill', pos: { ...end }, count: kills });
  }
  s.traces.push({ a: origin, b: end, ttl: 0.14, pierce });
  s.events.push({ type: 'shot', a: { ...origin }, b: { ...end }, pierce });
  p.recoil = 1;
  p.vel.x -= dir.x * 70;
  p.vel.y -= dir.y * 70;
  p.fireCd = p.overdrive > 0 ? TUNING.fireIntervalOverdrive : TUNING.fireInterval;
}

function deploySmoke(s: GameState, aim: Vec): void {
  const p = s.player;
  const off = sub(aim, p.pos);
  const d = Math.hypot(off.x, off.y);
  const target = d > TUNING.smokeMaxThrow ? add(p.pos, scale(norm(off), TUNING.smokeMaxThrow)) : { ...aim };
  target.x = clamp(target.x, 20, WORLD.w - 20);
  target.y = clamp(target.y, 20, WORLD.h - 20);
  s.smokes.push({ id: s.nextId++, pos: target, r: TUNING.smokeRadius, ttl: TUNING.smokeDuration, maxTtl: TUNING.smokeDuration });
  p.smokeCd = TUNING.smokeCooldown;
  s.events.push({ type: 'smoke', pos: { ...target }, r: TUNING.smokeRadius });
  // Smoke breaks locks the instant it lands.
  for (const e of s.enemies) if (e.kind === 'sniper') checkLockOcclusion(s, e);
}

function fireFlash(s: GameState): void {
  const p = s.player;
  p.flashCd = TUNING.flashCooldown;
  let affected = 0;
  for (const e of s.enemies) {
    const to = sub(e.pos, p.pos);
    const d = Math.hypot(to.x, to.y);
    if (d > TUNING.flashRange + e.radius) continue;
    const inCone = d < 44 || Math.abs(angleDiff(p.aim, Math.atan2(to.y, to.x))) <= TUNING.flashHalfAngle;
    if (!inCone || !wallsClear(p.pos, e.pos)) continue;
    affected += 1;
    e.stun = TUNING.flashStun;
    s.events.push({ type: 'stun', pos: { ...e.pos } });
    if (e.kind === 'jammer' && e.channeling) {
      e.channeling = false;
      e.channelDelay = 0.8;
      s.stats.jammersCancelled += 1;
      s.score += TUNING.jamCutBonus;
      s.events.push({ type: 'jamCancel', pos: { ...e.pos }, points: TUNING.jamCutBonus });
    }
    if (e.kind === 'breacher') {
      if (e.shield) {
        e.shield = false;
        s.stats.breachersCracked += 1;
        s.events.push({ type: 'crack', pos: { ...e.pos }, angle: p.aim });
        recordCrack(s);
      }
      e.exposed = TUNING.exposeDuration;
    }
    if (e.kind === 'sniper') {
      e.lock = 0;
      e.lockTarget = null;
      e.sniperCd = Math.max(e.sniperCd, 0.6);
    }
  }
  s.pulses.push({ pos: { ...p.pos }, angle: p.aim, ttl: 0.35 });
  s.events.push({ type: 'flash', pos: { ...p.pos }, angle: p.aim, affected });
}

// ------------------------------------------------------------------ enemies

const LOCK_START = 0.0001;

function inSmoke(s: GameState, p: Vec): boolean {
  for (const sm of s.smokes) if (dist(p, sm.pos) < sm.r) return true;
  return false;
}

function moveEnemy(e: Enemy, goal: Vec, speed: number, dt: number): void {
  e.navTimer -= dt;
  if (e.navTimer <= 0 || !e.waypoint) {
    e.waypoint = steerPoint(e.pos, goal, e.radius);
    e.navTimer = 0.25;
  }
  if (dist(e.pos, e.waypoint) < 8) e.waypoint = goal;
  const dir = norm(sub(e.waypoint, e.pos));
  const k = Math.min(1, dt * 8);
  e.vel.x = lerp(e.vel.x, dir.x * speed, k);
  e.vel.y = lerp(e.vel.y, dir.y * speed, k);
  e.pos.x += e.vel.x * dt;
  e.pos.y += e.vel.y * dt;
  resolveWalls(e.pos, e.radius);
  if (Math.hypot(e.vel.x, e.vel.y) > 5) {
    const want = Math.atan2(e.vel.y, e.vel.x);
    e.facing += angleDiff(e.facing, want) * Math.min(1, dt * (e.kind === 'breacher' ? 4 : 10));
  }
}

function lockTargetPos(s: GameState, e: Enemy): Vec | null {
  if (e.lockTarget === 'player') return s.player.pos;
  if (typeof e.lockTarget === 'number') {
    const r = s.relays[e.lockTarget];
    return r && !r.breached ? r.pos : null;
  }
  return null;
}

/** Break a sniper's lock if smoke now sits between it and its target. */
function checkLockOcclusion(s: GameState, e: Enemy): boolean {
  if (e.lockTarget === null || e.lock <= 0) return false;
  const tp = lockTargetPos(s, e);
  if (!tp) return false;
  if (smokeOccludes(e.pos, tp, s.smokes)) {
    const ms = Math.round(Math.max(0, e.lock - LOCK_START) * TUNING.sniperLockTime * 1000);
    if (!s.clutch.lockBreak || ms < s.clutch.lockBreak.ms) {
      s.clutch.lockBreak = { kind: 'lockBreak', t: clutchTime(s), ms };
    }
    e.lock = 0;
    e.lockTarget = null;
    e.confused = TUNING.sniperConfuse;
    e.sniperCd = 0.8;
    s.stats.locksBroken += 1;
    s.score += TUNING.lockBreakBonus;
    s.events.push({ type: 'lockBroken', pos: { ...e.pos }, points: TUNING.lockBreakBonus });
    return true;
  }
  return false;
}

function updateSniper(s: GameState, e: Enemy, dt: number): void {
  if (e.perch && dist(e.pos, e.perch) > 5) {
    moveEnemy(e, e.perch, e.speed, dt);
    return;
  }
  e.vel.x = 0;
  e.vel.y = 0;
  if (e.confused > 0) {
    e.confused -= dt;
    e.sweep += dt * 2.4;
    e.facing += Math.sin(e.sweep * 1.7) * dt * 2.2;
    return;
  }
  if (e.sniperCd > 0) {
    e.sniperCd -= dt;
    return;
  }
  const clear = (tp: Vec) => lineOfSight(e.pos, tp, { smokes: s.smokes });
  if (e.lockTarget === null) {
    if (dist(e.pos, s.player.pos) < 1150 && clear(s.player.pos)) e.lockTarget = 'player';
    else {
      let best = -1;
      let bd = Infinity;
      s.relays.forEach((r, i) => {
        if (r.breached || !clear(r.pos)) return;
        const d = dist(e.pos, r.pos);
        if (d < bd) {
          bd = d;
          best = i;
        }
      });
      if (best >= 0) e.lockTarget = best;
    }
    if (e.lockTarget === null) {
      e.sniperCd = 0.3;
      return;
    }
    e.lock = LOCK_START;
    s.events.push({ type: 'lockStart', pos: { ...e.pos } });
  }
  const tp = lockTargetPos(s, e);
  if (!tp) {
    e.lockTarget = null;
    e.lock = 0;
    return;
  }
  if (checkLockOcclusion(s, e)) return;
  if (!wallsClear(e.pos, tp)) {
    // target ducked behind hard cover: lock lost, not broken
    e.lock = 0;
    e.lockTarget = null;
    e.sniperCd = 0.4;
    return;
  }
  e.facing = Math.atan2(tp.y - e.pos.y, tp.x - e.pos.x);
  e.lock += dt / TUNING.sniperLockTime;
  if (e.lock >= 1) {
    const toPlayer = e.lockTarget === 'player';
    s.events.push({ type: 'sniperFire', a: { ...e.pos }, b: { ...tp }, target: toPlayer ? 'player' : 'relay' });
    if (toPlayer) {
      s.player.suppressed = TUNING.suppressTime;
      s.stats.playerHits += 1;
      s.events.push({ type: 'playerHit', pos: { ...s.player.pos } });
      breakCombo(s);
    } else if (typeof e.lockTarget === 'number') {
      damageRelay(s, e.lockTarget, RELAY_DAMAGE.sniperShot);
    }
    e.lock = 0;
    e.lockTarget = null;
    e.sniperCd = 1.6;
  }
}

function updateEnemies(s: GameState, dt: number): void {
  const removed = new Set<number>();
  for (const e of s.enemies) {
    e.age += dt;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.exposed = Math.max(0, e.exposed - dt);
    if (e.targetRelay < 0 || s.relays[e.targetRelay]?.breached) {
      e.targetRelay = nearestLiveRelay(s, e.pos);
      if (e.kind === 'jammer' && e.targetRelay >= 0) {
        const r = s.relays[e.targetRelay].pos;
        const park = add(r, scale(norm(sub(e.pos, r)), 150));
        resolveWalls(park, e.radius + 6);
        e.park = park;
        e.channeling = false;
      }
    }
    if (e.stun > 0) {
      e.stun -= dt;
      e.vel.x *= 0.85;
      e.vel.y *= 0.85;
      continue;
    }
    const slow = inSmoke(s, e.pos) ? 0.5 : 1;
    const relay = e.targetRelay >= 0 ? s.relays[e.targetRelay] : null;
    switch (e.kind) {
      case 'rusher':
      case 'breacher': {
        if (!relay) break;
        moveEnemy(e, relay.pos, e.speed * slow, dt);
        if (dist(e.pos, relay.pos) < RELAY_RADIUS + e.radius) {
          damageRelay(s, e.targetRelay, e.kind === 'rusher' ? RELAY_DAMAGE.rusher : RELAY_DAMAGE.breacher);
          removed.add(e.id);
        }
        break;
      }
      case 'jammer': {
        if (!relay || !e.park) break;
        if (dist(e.pos, e.park) > 6) {
          moveEnemy(e, e.park, e.speed * slow, dt);
          e.channeling = false;
        } else {
          e.vel.x = 0;
          e.vel.y = 0;
          e.facing += dt * 1.5;
          if (e.channelDelay > 0) e.channelDelay -= dt;
          else {
            e.channeling = true;
            damageRelay(s, e.targetRelay, RELAY_DAMAGE.jamPerSecond * dt);
          }
        }
        break;
      }
      case 'sniper':
        updateSniper(s, e, dt);
        break;
    }
  }
  if (removed.size) s.enemies = s.enemies.filter((e) => !removed.has(e.id));
}

// ------------------------------------------------------------------ step

export function step(s: GameState, input: InputFrame): void {
  s.events.length = 0;
  if (s.phase !== 'playing') return;
  const dt = s.config.dt;
  s.frame += 1;
  if (s.hitStop > 0) {
    // micro freeze-frame: the world holds still for a beat on multi-kills
    s.hitStop -= dt;
    if (s.hitStop < dt / 2) s.hitStop = 0;
    s.buffered.smoke ||= input.smoke;
    s.buffered.flash ||= input.flash;
    return;
  }
  const smoke = input.smoke || s.buffered.smoke;
  const flash = input.flash || s.buffered.flash;
  s.buffered.smoke = false;
  s.buffered.flash = false;
  s.t += dt;

  if (s.actBanner) {
    s.actBanner.ttl -= dt;
    if (s.actBanner.ttl < dt / 2) s.actBanner = null;
  }
  // tolerance: 2700 summed ticks read 44.9999999999987, which must still count as 45 s
  const act = actAt(s.t + 1e-6);
  if (act !== s.act) {
    s.act = act;
    s.events.push({ type: 'act', act });
    if (act !== 1) s.actBanner = { act, label: ACT_STINGERS[act], ttl: TUNING.actBannerSeconds };
  }
  const remaining = s.config.duration - s.t;
  if (remaining <= 10 && remaining > 0) {
    const beat = remaining <= 4 ? Math.floor(s.t * 2) : Math.floor(s.t);
    if (beat !== s.lastBeat) {
      s.lastBeat = beat;
      s.events.push({ type: 'heartbeat', intensity: 1 - remaining / 10 });
    }
  }

  while (s.scheduleIdx < s.schedule.length && s.schedule[s.scheduleIdx].t <= s.t) {
    spawnScheduled(s, s.schedule[s.scheduleIdx]);
    s.scheduleIdx += 1;
  }
  while (s.coreIdx < s.coreTimes.length && s.coreTimes[s.coreIdx] <= s.t) {
    const pos = { ...CORE_POINTS[Math.floor(nextRandom(s) * CORE_POINTS.length)] };
    s.cores.push({ pos, ttl: TUNING.coreTtl });
    s.events.push({ type: 'coreSpawn', pos: { ...pos } });
    s.coreIdx += 1;
  }

  updatePlayer(s, input, dt);

  for (const sm of s.smokes) sm.ttl -= dt;
  s.smokes = s.smokes.filter((sm) => sm.ttl > 0);
  for (const tr of s.traces) tr.ttl -= dt;
  s.traces = s.traces.filter((tr) => tr.ttl > 0);
  for (const pu of s.pulses) pu.ttl -= dt;
  s.pulses = s.pulses.filter((pu) => pu.ttl > 0);
  for (const r of s.relays) r.hitFlash = Math.max(0, r.hitFlash - dt);

  if (smoke && s.player.smokeCd <= 0) deploySmoke(s, { x: input.aimX, y: input.aimY });
  if (flash && s.player.flashCd <= 0) fireFlash(s);
  if (input.fire && s.player.fireCd <= 0 && s.player.suppressed <= 0) fireRailshot(s);

  updateEnemies(s, dt);

  // Overclock Core pickups
  const p = s.player;
  s.cores = s.cores.filter((c) => {
    c.ttl -= dt;
    if (dist(c.pos, p.pos) < p.radius + 16) {
      s.score += TUNING.coreBonus;
      p.smokeCd = 0;
      p.flashCd = 0;
      p.overdrive = TUNING.coreOverdrive;
      s.stats.coresGrabbed += 1;
      s.events.push({ type: 'core', pos: { ...c.pos }, angle: p.aim });
      recordOverdrive(s);
      return false;
    }
    return c.ttl > 0;
  });

  if (s.combo > 0) {
    s.comboTimer -= dt;
    if (s.comboTimer <= 0) breakCombo(s);
  }

  recordTelemetry(s);
  recordPose(s);

  if (s.relays.every((r) => r.breached)) finish(s, false);
  else if (s.t >= s.config.duration - 1e-9) finish(s, true);
}

// --------------------------------------------------------------- telemetry

/** Keep fixed-step precision without accumulated float noise at whole seconds. */
const clutchTime = (s: GameState): number => Math.round(Math.min(s.t, s.config.duration) * 1e9) / 1e9;

function recordOverdrive(s: GameState): void {
  if (!s.clutch.overdrive || s.combo > s.clutch.overdrive.combo) {
    s.clutch.overdrive = { kind: 'overdrive', t: clutchTime(s), combo: s.combo };
  }
}

function recordCrack(s: GameState): void {
  const t = clutchTime(s);
  const prev = s.clutch.lastCrack;
  const count = prev && t - prev.t <= 3 + 1e-9 ? prev.count + 1 : 1;
  const crack = { kind: 'shieldCrack', t, count } as const;
  s.clutch.lastCrack = crack;
  if (!s.clutch.shieldCrack || count > s.clutch.shieldCrack.count) s.clutch.shieldCrack = crack;
}

/** A streak takes priority over a clean finish, then a single crack fills an open slot. */
function peakHighlights(s: GameState, perfectHold: boolean): ClutchHighlight[] {
  const { overdrive, lockBreak, shieldCrack } = s.clutch;
  const peaks: ClutchHighlight[] = [];
  if (overdrive) peaks.push(overdrive);
  if (lockBreak) peaks.push(lockBreak);
  if (shieldCrack && shieldCrack.count > 1) peaks.push(shieldCrack);
  if (perfectHold) peaks.push({ kind: 'zeroBreach', t: clutchTime(s) });
  if (shieldCrack?.count === 1) peaks.push(shieldCrack);
  return peaks.slice(0, 3);
}

/** Engine events that become tick marks on the Match Telemetry sparkline. */
const TELEMETRY_EVENTS: Partial<Record<GameEvent['type'], TelemetryEvent>> = {
  lockBroken: 'lockBreak',
  crack: 'shieldCrack',
  jamCancel: 'jamCut',
  breach: 'breach',
};

function pushSample(s: GameState, t: number): void {
  let min = 100;
  let sum = 0;
  for (const r of s.relays) {
    min = Math.min(min, r.integrity);
    sum += r.integrity;
  }
  const round1 = (v: number) => Math.round(v * 10) / 10;
  s.telemetry.push({
    t,
    minRelay: round1(min),
    avgRelay: round1(sum / s.relays.length),
    combo: s.combo,
    mult: Math.max(s.telemetryPeakMult, s.multiplier),
    score: s.score,
    threat: s.enemies.length,
    events: s.telemetryPending,
  });
  s.telemetryPending = [];
  s.telemetryPeakMult = s.multiplier;
}

/** 1 Hz trace: collects this tick's tactical events and samples on every whole second. */
function recordTelemetry(s: GameState): void {
  for (const ev of s.events) {
    const kind = TELEMETRY_EVENTS[ev.type];
    if (kind) s.telemetryPending.push(kind);
  }
  if (s.multiplier > s.telemetryPeakMult) s.telemetryPeakMult = s.multiplier;
  const next = s.telemetry.length;
  if (next <= Math.ceil(s.config.duration) && s.t >= next - 1e-6) pushSample(s, next);
}

// ------------------------------------------------------------ ghost replay

const POSE_EVENTS: Partial<Record<GameEvent['type'], PoseAction>> = {
  shot: POSE_ACTION.shot,
  smoke: POSE_ACTION.smoke,
  flash: POSE_ACTION.flash,
};

/** 10 Hz flight trace: sample k at t = k / 10, tagged with what the drone did since sample k − 1. */
function recordPose(s: GameState): void {
  for (const ev of s.events) {
    const action = POSE_EVENTS[ev.type];
    if (action && action > s.posePending) s.posePending = action;
  }
  const next = s.pose.length;
  if (next < POSE_MAX && s.t >= next / POSE_HZ - 1e-6) {
    s.pose.push(poseSample(s.player, s.posePending));
    s.posePending = POSE_ACTION.none;
  }
}

function finish(s: GameState, survived: boolean): void {
  s.phase = 'over';
  // an early overrun ends mid-second: close the trace at the exact time of the last breach
  const last = s.telemetry[s.telemetry.length - 1];
  if (s.telemetryPending.length || (!survived && last.t < s.t - 1e-6)) pushSample(s, Math.round(s.t * 100) / 100);
  const totalIntegrity = s.relays.reduce((a, r) => a + r.integrity, 0);
  const integrityBonus = survived ? Math.round(totalIntegrity * TUNING.integrityBonusPerPoint) : 0;
  const perfectHold = survived && s.stats.breaches === 0;
  const perfectHoldBonus = perfectHold ? TUNING.perfectHoldBonus : 0;
  const baseScore = s.score;
  s.score = baseScore + integrityBonus + perfectHoldBonus;
  s.telemetry[s.telemetry.length - 1].score = s.score;
  const result: MatchResult = {
    score: s.score,
    baseScore,
    integrityBonus,
    perfectHoldBonus,
    rank: rankFor(s.score),
    survived,
    perfectHold,
    timeSurvived: Math.min(s.t, s.config.duration),
    relaysHeld: s.relays.filter((r) => !r.breached).length,
    totalIntegrity: Math.round(totalIntegrity),
    accuracy: s.stats.shots ? s.stats.hits / s.stats.shots : 0,
    stats: { ...s.stats, killsByKind: { ...s.stats.killsByKind } },
    seedLabel: s.config.seedLabel,
    mode: s.config.mode,
    timeline: s.telemetry.map((x) => ({ ...x, events: [...x.events] })),
    highlights: peakHighlights(s, perfectHold),
  };
  s.result = result;
  s.events.push({ type: 'end', survived });
}

/** Run a whole match headlessly with an input policy. */
export function simulate(
  config: GameConfig,
  policy: (s: GameState) => InputFrame,
  opts: CreateOptions = {},
  maxFrames = 60 * 75,
): GameState {
  const s = createGame(config, opts);
  for (let i = 0; i < maxFrames && s.phase === 'playing'; i++) step(s, policy(s));
  return s;
}

// ------------------------------------------------------------ attract bot

/** Cover search rings, nearest first; with 30° steps the choice is deterministic. */
const DODGE_RADII = [60, 110, 170, 230] as const;
/** Seconds the autopilot holds each relay while nothing is attacking. */
const PATROL_LEG = 3;

/** A point the drone can fly straight to that puts a cover wall between it and `threat`, or null. */
export function coverPoint(from: Vec, threat: Vec, margin: number = TUNING.playerRadius): Vec | null {
  for (const r of DODGE_RADII) {
    for (let k = 0; k < 12; k++) {
      const a = (k / 12) * Math.PI * 2;
      const c = { x: from.x + Math.cos(a) * r, y: from.y + Math.sin(a) * r };
      if (c.x < margin || c.y < margin || c.x > WORLD.w - margin || c.y > WORLD.h - margin) continue;
      if (wallsClear(from, c) && !wallsClear(threat, c)) return c;
    }
  }
  return null;
}

/**
 * Deterministic Attract Mode autopilot. A pure function of state, so a demo
 * loop replays identically and can be asserted on in tests. It smokes or ducks
 * sniper locks, flashes shields and tethers, chains kills, and rotates between
 * the relays when they are quiet.
 */
export function botInput(s: GameState): InputFrame {
  const p = s.player;
  const input: InputFrame = { ...idleInput(), aimX: p.pos.x + Math.cos(p.aim) * 100, aimY: p.pos.y + Math.sin(p.aim) * 100 };
  const visible = s.enemies.filter((e) => wallsClear(p.pos, e.pos));

  // 1. Smoke a sniper that is locking onto us.
  const locking = s.enemies
    .filter((e) => e.kind === 'sniper' && e.lockTarget === 'player' && e.lock > 0.3)
    .sort((a, b) => b.lock - a.lock)[0];
  if (locking && p.smokeCd <= 0) {
    const toward = norm(sub(locking.pos, p.pos));
    const at = add(p.pos, scale(toward, 70));
    return { ...input, aimX: at.x, aimY: at.y, smoke: true };
  }

  // 2. Flash a channeling jammer or shielded breacher in range.
  if (p.flashCd <= 0) {
    const flashTarget = visible.find(
      (e) =>
        dist(e.pos, p.pos) < TUNING.flashRange - 20 &&
        ((e.kind === 'jammer' && e.channeling) || (e.kind === 'breacher' && e.shield)),
    );
    if (flashTarget) return { ...input, aimX: flashTarget.pos.x, aimY: flashTarget.pos.y, flash: true };
  }

  // 3. Pick a railshot target.
  let target: Enemy | null = null;
  let bestScore = -Infinity;
  for (const e of visible) {
    const dir = norm(sub(e.pos, p.pos));
    const shielded = e.kind === 'breacher' && e.shield && dot(fromAngle(e.facing), scale(dir, -1)) > SHIELD_COS;
    const prio =
      (e.kind === 'sniper' ? (e.lockTarget !== null ? 4 : 2) : e.kind === 'jammer' ? (e.channeling ? 3 : 1.5) : e.kind === 'rusher' ? 2 : 1.5) -
      (shielded ? 5 : 0);
    const relayDanger = e.targetRelay >= 0 ? 300 / (dist(e.pos, s.relays[e.targetRelay].pos) + 60) : 0;
    const score = prio + relayDanger - dist(e.pos, p.pos) / 600;
    if (score > bestScore) {
      bestScore = score;
      target = e;
    }
  }
  if (target && bestScore > -2) {
    // human-like aim drift so the demo misses now and then
    const perp = norm({ x: -(target.pos.y - p.pos.y), y: target.pos.x - p.pos.x });
    const wobble = Math.sin(s.t * 6.1 + target.id * 1.7) * 19;
    input.aimX = target.pos.x + perp.x * wobble;
    input.aimY = target.pos.y + perp.y * wobble;
    input.fire = true;
  }

  // 4. Move: dodge a lock it can't smoke, grab cores, otherwise guard or patrol the relays.
  let goal: Vec;
  const hunter =
    p.smokeCd > 0
      ? s.enemies.filter((e) => e.kind === 'sniper' && e.lockTarget === 'player').sort((a, b) => b.lock - a.lock)[0]
      : undefined;
  const cover = hunter ? coverPoint(p.pos, hunter.pos) : null;
  const core = s.cores.find((c) => dist(c.pos, p.pos) < 520);
  if (cover) goal = cover;
  else if (core) goal = core.pos;
  else {
    let worst = 0;
    let worstVal = -Infinity;
    s.relays.forEach((r, i) => {
      if (r.breached) return;
      const pressure =
        s.enemies.filter((e) => e.targetRelay === i && e.kind !== 'sniper').length * 30 + (100 - r.integrity);
      if (pressure > worstVal) {
        worstVal = pressure;
        worst = i;
      }
    });
    const live = s.relays.flatMap((r, i) => (r.breached ? [] : [i]));
    if (live.length && s.enemies.every((e) => e.kind === 'sniper')) worst = live[Math.floor(s.t / PATROL_LEG) % live.length];
    const r = s.relays[worst].pos;
    const sway = Math.sin(s.t * 1.3) * 70;
    goal = { x: r.x + sway, y: r.y - 70 + Math.cos(s.t * 0.9) * 30 };
  }
  const way = steerPoint(p.pos, goal, p.radius);
  const d = dist(way, p.pos);
  if (d > (cover ? 4 : 14)) {
    const m = norm(sub(way, p.pos));
    const f = cover ? 1 : clamp(d / 80, 0.35, 1);
    input.moveX = m.x * f;
    input.moveY = m.y * f;
  }
  return input;
}

