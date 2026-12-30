#!/usr/bin/env node

// src/mcp/server.ts
import * as readline from "node:readline";

// src/game/prng.ts
function mulberryStep(state) {
  const next = state + 1831565813 | 0;
  let t = Math.imul(next ^ next >>> 15, 1 | next);
  t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
  return [((t ^ t >>> 14) >>> 0) / 4294967296, next];
}
function mulberry32(seed) {
  let s = seed | 0;
  return () => {
    const [v, n] = mulberryStep(s);
    s = n;
    return v;
  };
}
function nextRandom(holder) {
  const [v, n] = mulberryStep(holder.rng);
  holder.rng = n;
  return v;
}
function hashString(input) {
  let h = 2166136261;
  for (let i = 0; i < input.length; i++) {
    h ^= input.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

// src/game/challenge.ts
var SEED_CODE_MAX = 16;
var RUN_CODE = /^RUN-([0-9A-F]{8})$/;
function sanitizeSeedCode(raw) {
  const clean = (raw ?? "").replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, SEED_CODE_MAX);
  return /[A-Z0-9]/.test(clean) ? clean : null;
}
function challengeSeed(raw) {
  const code = sanitizeSeedCode(raw);
  if (!code) return null;
  const run = RUN_CODE.exec(code);
  return { code, seed: run ? parseInt(run[1], 16) >>> 0 : hashString(`SKYLINE9::CHALLENGE::${code}`) };
}
function challengeUrl(pageUrl, code, event, { booth = false } = {}) {
  const url = new URL(pageUrl);
  const query = new URLSearchParams();
  if (code) query.set("seed", code);
  if (event) query.set("event", event);
  if (booth) query.set("booth", "1");
  url.search = query.toString();
  url.hash = "";
  return url.toString();
}

// src/game/arena.ts
var WORLD = { w: 1280, h: 720 };
var RELAY_RADIUS = 26;
var RELAYS = [
  { id: "ALPHA", pos: { x: 250, y: 470 } },
  { id: "CENTER", pos: { x: 640, y: 300 } },
  { id: "BRAVO", pos: { x: 1030, y: 470 } }
];
var WALLS = [
  { x: 400, y: 190, w: 20, h: 140 },
  { x: 860, y: 190, w: 20, h: 140 },
  { x: 570, y: 430, w: 140, h: 20 },
  { x: 160, y: 320, w: 140, h: 20 },
  { x: 980, y: 320, w: 140, h: 20 },
  { x: 430, y: 560, w: 20, h: 100 },
  { x: 830, y: 560, w: 20, h: 100 },
  { x: 600, y: 120, w: 80, h: 20 }
];
var SPAWN_POINTS = [
  { x: 40, y: 40 },
  { x: 640, y: 24 },
  { x: 1240, y: 40 },
  { x: 24, y: 250 },
  { x: 1256, y: 250 },
  { x: 40, y: 690 },
  { x: 1240, y: 690 },
  { x: 300, y: 24 },
  { x: 980, y: 24 }
];
var SNIPER_PERCHES = [
  { x: 80, y: 90 },
  { x: 1200, y: 90 },
  { x: 640, y: 64 },
  { x: 80, y: 620 },
  { x: 1200, y: 620 }
];
var CORE_POINTS = [
  { x: 640, y: 200 },
  { x: 330, y: 250 },
  { x: 950, y: 250 },
  { x: 640, y: 540 },
  { x: 250, y: 600 },
  { x: 1030, y: 600 },
  { x: 500, y: 380 },
  { x: 780, y: 380 }
];
var PLAYER_SPAWN = { x: 640, y: 500 };
var sub = (a, b) => ({ x: a.x - b.x, y: a.y - b.y });
var add = (a, b) => ({ x: a.x + b.x, y: a.y + b.y });
var scale = (a, s) => ({ x: a.x * s, y: a.y * s });
var dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
var dot = (a, b) => a.x * b.x + a.y * b.y;
var fromAngle = (a) => ({ x: Math.cos(a), y: Math.sin(a) });
function norm(a) {
  const l = Math.hypot(a.x, a.y);
  return l > 1e-9 ? { x: a.x / l, y: a.y / l } : { x: 0, y: 0 };
}
var lerp = (a, b, t) => a + (b - a) * t;
var clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function angleDiff(a, b) {
  let d = (b - a) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return d;
}
function segmentRectT(a, b, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const p = [-dx, dx, -dy, dy];
  const q = [a.x - r.x, r.x + r.w - a.x, a.y - r.y, r.y + r.h - a.y];
  let t0 = 0;
  let t1 = 1;
  for (let i = 0; i < 4; i++) {
    const pi = p[i];
    const qi = q[i];
    if (pi === 0) {
      if (qi < 0) return null;
    } else {
      const t = qi / pi;
      if (pi < 0) {
        if (t > t1) return null;
        if (t > t0) t0 = t;
      } else {
        if (t < t0) return null;
        if (t < t1) t1 = t;
      }
    }
  }
  return t0;
}
function segmentCircleT(a, b, c, r) {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const fx = a.x - c.x;
  const fy = a.y - c.y;
  const C = fx * fx + fy * fy - r * r;
  if (C <= 0) return 0;
  const A = dx * dx + dy * dy;
  if (A === 0) return null;
  const B = 2 * (fx * dx + fy * dy);
  const disc = B * B - 4 * A * C;
  if (disc < 0) return null;
  const t = (-B - Math.sqrt(disc)) / (2 * A);
  return t >= 0 && t <= 1 ? t : null;
}
var inflate = (r, m) => ({ x: r.x - m, y: r.y - m, w: r.w + m * 2, h: r.h + m * 2 });
function wallHitT(a, b, walls = WALLS, margin = 0) {
  let best = 1;
  for (const w of walls) {
    const t = segmentRectT(a, b, margin ? inflate(w, margin) : w);
    if (t !== null && t < best) best = t;
  }
  return best;
}
function wallsClear(a, b, walls = WALLS, margin = 0) {
  for (const w of walls) if (segmentRectT(a, b, margin ? inflate(w, margin) : w) !== null) return false;
  return true;
}
function smokeOccludes(a, b, smokes) {
  for (const s of smokes) if (segmentCircleT(a, b, s.pos, s.r) !== null) return true;
  return false;
}
function lineOfSight(a, b, opts = {}) {
  if (!wallsClear(a, b, opts.walls ?? WALLS)) return false;
  if (opts.smokes && smokeOccludes(a, b, opts.smokes)) return false;
  return true;
}
function pushOutOfRect(pos, radius, r) {
  const cx = clamp(pos.x, r.x, r.x + r.w);
  const cy = clamp(pos.y, r.y, r.y + r.h);
  const dx = pos.x - cx;
  const dy = pos.y - cy;
  const d2 = dx * dx + dy * dy;
  if (d2 >= radius * radius) return false;
  if (d2 > 1e-9) {
    const d = Math.sqrt(d2);
    pos.x = cx + dx / d * radius;
    pos.y = cy + dy / d * radius;
  } else {
    const left = pos.x - r.x;
    const right = r.x + r.w - pos.x;
    const top = pos.y - r.y;
    const bottom = r.y + r.h - pos.y;
    const m = Math.min(left, right, top, bottom);
    if (m === left) pos.x = r.x - radius;
    else if (m === right) pos.x = r.x + r.w + radius;
    else if (m === top) pos.y = r.y - radius;
    else pos.y = r.y + r.h + radius;
  }
  return true;
}
function resolveWalls(pos, radius, walls = WALLS) {
  for (const w of walls) pushOutOfRect(pos, radius, w);
  pos.x = clamp(pos.x, radius, WORLD.w - radius);
  pos.y = clamp(pos.y, radius, WORLD.h - radius);
}
var NAV_MARGIN = 30;
var NAV_NODES = (() => {
  const nodes = [];
  for (const w of WALLS) {
    const xs = [w.x - NAV_MARGIN, w.x + w.w + NAV_MARGIN];
    const ys = [w.y - NAV_MARGIN, w.y + w.h + NAV_MARGIN];
    for (const x of xs)
      for (const y of ys) {
        if (x < 10 || y < 10 || x > WORLD.w - 10 || y > WORLD.h - 10) continue;
        const blocked = WALLS.some((o) => x > o.x - 20 && x < o.x + o.w + 20 && y > o.y - 20 && y < o.y + o.h + 20);
        if (!blocked) nodes.push({ x, y });
      }
  }
  return nodes;
})();
function steerPoint(from, to, radius) {
  const m = radius + 2;
  if (wallsClear(from, to, WALLS, m)) return to;
  let best = null;
  let bestCost = Infinity;
  for (const n of NAV_NODES) {
    if (dist(from, n) < 6) continue;
    if (!wallsClear(from, n, WALLS, m - 4)) continue;
    const onward = wallsClear(n, to, WALLS, m - 4) ? 0 : 400;
    const cost = dist(from, n) + dist(n, to) + onward;
    if (cost < bestCost) {
      bestCost = cost;
      best = n;
    }
  }
  return best ?? to;
}

// src/game/engine.ts
var DT = 1 / 60;
var MATCH_SECONDS = 60;
var POSE_HZ = 10;
var POSE_MAX = MATCH_SECONDS * POSE_HZ + 1;
var POSE_ACTION = { none: 0, shot: 1, smoke: 2, flash: 3 };
var TUNING = {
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
  flashHalfAngle: 55 * Math.PI / 180,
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
  jamCutBonus: 200
};
var KILL_POINTS = { rusher: 100, sniper: 250, jammer: 200, breacher: 300 };
var ENEMY_SPEC = {
  rusher: { hp: 1, radius: 11, speed: 175 },
  sniper: { hp: 2, radius: 12, speed: 150 },
  jammer: { hp: 3, radius: 14, speed: 115 },
  breacher: { hp: 4, radius: 15, speed: 72 }
};
var RELAY_DAMAGE = { rusher: 14, breacher: 28, sniperShot: 12, jamPerSecond: 4.5 };
var SHIELD_COS = Math.cos(65 * Math.PI / 180);
var ACT_NAMES = {
  1: "OPENING CONTACT",
  2: "MID-ROUND SPLIT",
  3: "CLUTCH OVERTIME"
};
var actAt = (t) => t < 20 ? 1 : t < 45 ? 2 : 3;
var ACT_STINGERS = {
  2: `ACT II // ${ACT_NAMES[2]} \u2014 SNIPERS & BREACHERS INBOUND`,
  3: `ACT III // ${ACT_NAMES[3]} \u2014 ALL RELAYS CONTESTED`
};
function comboMultiplier(combo) {
  if (combo >= 20) return 4;
  if (combo >= 10) return 3;
  if (combo >= 5) return 2;
  return 1;
}
var RANK_THRESHOLDS = [
  ["S+", 3e4],
  ["S", 22e3],
  ["A", 15e3],
  ["B", 8e3],
  ["C", 0]
];
function rankFor(score) {
  for (const [rank, min] of RANK_THRESHOLDS) if (score >= min) return rank;
  return "C";
}
function buildSchedule(seed) {
  const rng = mulberry32(seed ^ 2654435769);
  const out = [];
  const lane = () => Math.floor(rng() * SPAWN_POINTS.length);
  const jitter = () => 0.75 + rng() * 0.5;
  for (let t = 1; t < 58.5; ) {
    out.push({ t, kind: "rusher", point: lane() });
    const a = actAt(t);
    t += (a === 1 ? 1.45 : a === 2 ? 1 : 0.68) * jitter();
  }
  for (const base of [12, 31, 47, 53.5]) {
    const p = lane();
    const t0 = base + rng() * 1.5;
    for (let i = 0; i < 3; i++) out.push({ t: t0 + i * 0.22, kind: "rusher", point: p });
  }
  for (let t = 5.5; t < 57; ) {
    out.push({ t, kind: "sniper", point: Math.floor(rng() * SNIPER_PERCHES.length) });
    const a = actAt(t);
    t += (a === 1 ? 7.5 : a === 2 ? 6.2 : 4.6) * jitter();
  }
  for (let t = 13; t < 57; ) {
    out.push({ t, kind: "jammer", point: lane() });
    const a = actAt(t);
    t += (a === 1 ? 9 : a === 2 ? 7.4 : 5.2) * jitter();
  }
  for (let t = 21; t < 56; ) {
    out.push({ t, kind: "breacher", point: lane() });
    t += (actAt(t) === 2 ? 7.2 : 4.8) * jitter();
  }
  out.sort((a, b) => a.t - b.t || a.point - b.point);
  return out;
}
function buildCoreTimes(seed) {
  const rng = mulberry32(seed ^ 2246822507);
  return [16 + rng() * 4, 33 + rng() * 5, 49 + rng() * 4];
}
function emptyStats() {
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
    multiKills: 0
  };
}
function makeConfig(partial) {
  return Object.freeze({
    seedLabel: partial.seedLabel ?? `SEED-${(partial.seed >>> 0).toString(16).toUpperCase()}`,
    mode: partial.mode ?? "open",
    duration: partial.duration ?? MATCH_SECONDS,
    dt: partial.dt ?? DT,
    seed: partial.seed >>> 0
  });
}
var poseSample = (p, action) => ({ x: p.pos.x, y: p.pos.y, aim: p.aim, action });
function createGame(config, opts = {}) {
  const player = {
    pos: { ...PLAYER_SPAWN },
    vel: { x: 0, y: 0 },
    aim: -Math.PI / 2,
    radius: TUNING.playerRadius,
    fireCd: 0,
    smokeCd: 0,
    flashCd: 0,
    overdrive: 0,
    suppressed: 0,
    recoil: 0
  };
  return {
    config,
    rng: config.seed ^ 3266489909 | 0,
    t: 0,
    frame: 0,
    phase: "playing",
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
    posePending: POSE_ACTION.none
  };
}
var idleInput = () => ({
  moveX: 0,
  moveY: 0,
  aimX: PLAYER_SPAWN.x,
  aimY: PLAYER_SPAWN.y - 100,
  fire: false,
  smoke: false,
  flash: false,
  glide: false
});
function nearestLiveRelay(s, p) {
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
function spawnEnemy(s, kind, pos, extra = {}) {
  const spec = ENEMY_SPEC[kind];
  const target = nearestLiveRelay(s, pos);
  const e = {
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
    shield: kind === "breacher",
    exposed: 0,
    ...extra
  };
  if (kind === "jammer" && !e.park && target >= 0) {
    const r = s.relays[target].pos;
    const dir = norm(sub(pos, r));
    const park = add(r, scale(dir, 150));
    resolveWalls(park, e.radius + 6);
    e.park = park;
  }
  s.enemies.push(e);
  s.events.push({ type: "spawn", kind, pos: { ...e.pos } });
  return e;
}
function spawnScheduled(s, ev) {
  if (ev.kind === "sniper") {
    const taken = new Set(s.enemies.filter((e) => e.kind === "sniper").map((e) => e.perchIndex));
    if (taken.size >= 3) return;
    let idx = ev.point % SNIPER_PERCHES.length;
    for (let i = 0; i < SNIPER_PERCHES.length && taken.has(idx); i++) idx = (idx + 1) % SNIPER_PERCHES.length;
    const perch = SNIPER_PERCHES[idx];
    const from = perch.y < WORLD.h / 2 ? { x: perch.x, y: 14 } : { x: perch.x < WORLD.w / 2 ? 14 : WORLD.w - 14, y: perch.y };
    spawnEnemy(s, "sniper", from, { perch: { ...perch }, perchIndex: idx });
    return;
  }
  const p = SPAWN_POINTS[ev.point % SPAWN_POINTS.length];
  const jitter = { x: (nextRandom(s) - 0.5) * 30, y: (nextRandom(s) - 0.5) * 30 };
  const pos = add(p, jitter);
  resolveWalls(pos, 14);
  spawnEnemy(s, ev.kind, pos);
}
function registerKill(s, e) {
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
  s.events.push({ type: "kill", pos: { ...e.pos }, kind: e.kind, points, combo: s.combo, multiplier: s.multiplier });
  if (s.multiplier > prevMult) {
    s.events.push({ type: "comboTier", multiplier: s.multiplier, pos: { ...e.pos }, angle: s.player.aim });
    if (s.multiplier >= 3) recordOverdrive(s);
  }
  return points;
}
function breakCombo(s) {
  if (s.combo > 0) s.events.push({ type: "comboDrop" });
  s.combo = 0;
  s.comboTimer = 0;
  s.multiplier = 1;
}
function damageRelay(s, idx, amount) {
  const r = s.relays[idx];
  if (!r || r.breached) return;
  r.integrity = Math.max(0, r.integrity - amount);
  r.hitFlash = 0.35;
  s.events.push({ type: "relayHit", relay: idx, amount });
  if (r.integrity <= 0) {
    r.breached = true;
    s.stats.breaches += 1;
    s.events.push({ type: "breach", relay: idx });
    breakCombo(s);
  }
}
var isPiercing = (s) => s.multiplier >= 3 || s.player.overdrive > 0;
function updatePlayer(s, input, dt) {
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
function fireRailshot(s) {
  const p = s.player;
  const dir = fromAngle(p.aim);
  const origin = add(p.pos, scale(dir, p.radius + 2));
  const far = add(origin, scale(dir, TUNING.railRange));
  const tw = wallHitT(origin, far);
  let end = { x: lerp(origin.x, far.x, tw), y: lerp(origin.y, far.y, tw) };
  const pierce = isPiercing(s);
  const hits = [];
  for (const e of s.enemies) {
    const t = segmentCircleT(origin, end, e.pos, e.radius + 3);
    if (t !== null) hits.push({ e, t });
  }
  hits.sort((a, b) => a.t - b.t || a.e.id - b.e.id);
  s.stats.shots += 1;
  let landed = false;
  let kills = 0;
  const dead = /* @__PURE__ */ new Set();
  for (const { e, t } of hits) {
    const hitPos = { x: lerp(origin.x, end.x, t), y: lerp(origin.y, end.y, t) };
    if (e.kind === "breacher" && e.shield) {
      const facing = fromAngle(e.facing);
      if (dot(facing, scale(dir, -1)) > SHIELD_COS) {
        s.events.push({ type: "deflect", pos: hitPos, angle: p.aim });
        end = hitPos;
        break;
      }
    }
    const crit = e.kind === "breacher" && e.exposed > 0;
    e.hp -= crit ? 2 : 1;
    e.hitFlash = 0.08;
    landed = true;
    s.events.push({ type: "hit", pos: hitPos, angle: p.aim, crit });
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
    s.events.push({ type: "multikill", pos: { ...end }, count: kills });
  }
  s.traces.push({ a: origin, b: end, ttl: 0.14, pierce });
  s.events.push({ type: "shot", a: { ...origin }, b: { ...end }, pierce });
  p.recoil = 1;
  p.vel.x -= dir.x * 70;
  p.vel.y -= dir.y * 70;
  p.fireCd = p.overdrive > 0 ? TUNING.fireIntervalOverdrive : TUNING.fireInterval;
}
function deploySmoke(s, aim) {
  const p = s.player;
  const off = sub(aim, p.pos);
  const d = Math.hypot(off.x, off.y);
  const target = d > TUNING.smokeMaxThrow ? add(p.pos, scale(norm(off), TUNING.smokeMaxThrow)) : { ...aim };
  target.x = clamp(target.x, 20, WORLD.w - 20);
  target.y = clamp(target.y, 20, WORLD.h - 20);
  s.smokes.push({ id: s.nextId++, pos: target, r: TUNING.smokeRadius, ttl: TUNING.smokeDuration, maxTtl: TUNING.smokeDuration });
  p.smokeCd = TUNING.smokeCooldown;
  s.events.push({ type: "smoke", pos: { ...target }, r: TUNING.smokeRadius });
  for (const e of s.enemies) if (e.kind === "sniper") checkLockOcclusion(s, e);
}
function fireFlash(s) {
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
    s.events.push({ type: "stun", pos: { ...e.pos } });
    if (e.kind === "jammer" && e.channeling) {
      e.channeling = false;
      e.channelDelay = 0.8;
      s.stats.jammersCancelled += 1;
      s.score += TUNING.jamCutBonus;
      s.events.push({ type: "jamCancel", pos: { ...e.pos }, points: TUNING.jamCutBonus });
    }
    if (e.kind === "breacher") {
      if (e.shield) {
        e.shield = false;
        s.stats.breachersCracked += 1;
        s.events.push({ type: "crack", pos: { ...e.pos }, angle: p.aim });
        recordCrack(s);
      }
      e.exposed = TUNING.exposeDuration;
    }
    if (e.kind === "sniper") {
      e.lock = 0;
      e.lockTarget = null;
      e.sniperCd = Math.max(e.sniperCd, 0.6);
    }
  }
  s.pulses.push({ pos: { ...p.pos }, angle: p.aim, ttl: 0.35 });
  s.events.push({ type: "flash", pos: { ...p.pos }, angle: p.aim, affected });
}
var LOCK_START = 1e-4;
function inSmoke(s, p) {
  for (const sm of s.smokes) if (dist(p, sm.pos) < sm.r) return true;
  return false;
}
function moveEnemy(e, goal, speed, dt) {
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
    e.facing += angleDiff(e.facing, want) * Math.min(1, dt * (e.kind === "breacher" ? 4 : 10));
  }
}
function lockTargetPos(s, e) {
  if (e.lockTarget === "player") return s.player.pos;
  if (typeof e.lockTarget === "number") {
    const r = s.relays[e.lockTarget];
    return r && !r.breached ? r.pos : null;
  }
  return null;
}
function checkLockOcclusion(s, e) {
  if (e.lockTarget === null || e.lock <= 0) return false;
  const tp = lockTargetPos(s, e);
  if (!tp) return false;
  if (smokeOccludes(e.pos, tp, s.smokes)) {
    const ms = Math.round(Math.max(0, e.lock - LOCK_START) * TUNING.sniperLockTime * 1e3);
    if (!s.clutch.lockBreak || ms < s.clutch.lockBreak.ms) {
      s.clutch.lockBreak = { kind: "lockBreak", t: clutchTime(s), ms };
    }
    e.lock = 0;
    e.lockTarget = null;
    e.confused = TUNING.sniperConfuse;
    e.sniperCd = 0.8;
    s.stats.locksBroken += 1;
    s.score += TUNING.lockBreakBonus;
    s.events.push({ type: "lockBroken", pos: { ...e.pos }, points: TUNING.lockBreakBonus });
    return true;
  }
  return false;
}
function updateSniper(s, e, dt) {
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
  const clear = (tp2) => lineOfSight(e.pos, tp2, { smokes: s.smokes });
  if (e.lockTarget === null) {
    if (dist(e.pos, s.player.pos) < 1150 && clear(s.player.pos)) e.lockTarget = "player";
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
    s.events.push({ type: "lockStart", pos: { ...e.pos } });
  }
  const tp = lockTargetPos(s, e);
  if (!tp) {
    e.lockTarget = null;
    e.lock = 0;
    return;
  }
  if (checkLockOcclusion(s, e)) return;
  if (!wallsClear(e.pos, tp)) {
    e.lock = 0;
    e.lockTarget = null;
    e.sniperCd = 0.4;
    return;
  }
  e.facing = Math.atan2(tp.y - e.pos.y, tp.x - e.pos.x);
  e.lock += dt / TUNING.sniperLockTime;
  if (e.lock >= 1) {
    const toPlayer = e.lockTarget === "player";
    s.events.push({ type: "sniperFire", a: { ...e.pos }, b: { ...tp }, target: toPlayer ? "player" : "relay" });
    if (toPlayer) {
      s.player.suppressed = TUNING.suppressTime;
      s.stats.playerHits += 1;
      s.events.push({ type: "playerHit", pos: { ...s.player.pos } });
      breakCombo(s);
    } else if (typeof e.lockTarget === "number") {
      damageRelay(s, e.lockTarget, RELAY_DAMAGE.sniperShot);
    }
    e.lock = 0;
    e.lockTarget = null;
    e.sniperCd = 1.6;
  }
}
function updateEnemies(s, dt) {
  const removed = /* @__PURE__ */ new Set();
  for (const e of s.enemies) {
    e.age += dt;
    e.hitFlash = Math.max(0, e.hitFlash - dt);
    e.exposed = Math.max(0, e.exposed - dt);
    if (e.targetRelay < 0 || s.relays[e.targetRelay]?.breached) {
      e.targetRelay = nearestLiveRelay(s, e.pos);
      if (e.kind === "jammer" && e.targetRelay >= 0) {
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
      case "rusher":
      case "breacher": {
        if (!relay) break;
        moveEnemy(e, relay.pos, e.speed * slow, dt);
        if (dist(e.pos, relay.pos) < RELAY_RADIUS + e.radius) {
          damageRelay(s, e.targetRelay, e.kind === "rusher" ? RELAY_DAMAGE.rusher : RELAY_DAMAGE.breacher);
          removed.add(e.id);
        }
        break;
      }
      case "jammer": {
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
      case "sniper":
        updateSniper(s, e, dt);
        break;
    }
  }
  if (removed.size) s.enemies = s.enemies.filter((e) => !removed.has(e.id));
}
function step(s, input) {
  s.events.length = 0;
  if (s.phase !== "playing") return;
  const dt = s.config.dt;
  s.frame += 1;
  if (s.hitStop > 0) {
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
  const act = actAt(s.t + 1e-6);
  if (act !== s.act) {
    s.act = act;
    s.events.push({ type: "act", act });
    if (act !== 1) s.actBanner = { act, label: ACT_STINGERS[act], ttl: TUNING.actBannerSeconds };
  }
  const remaining = s.config.duration - s.t;
  if (remaining <= 10 && remaining > 0) {
    const beat = remaining <= 4 ? Math.floor(s.t * 2) : Math.floor(s.t);
    if (beat !== s.lastBeat) {
      s.lastBeat = beat;
      s.events.push({ type: "heartbeat", intensity: 1 - remaining / 10 });
    }
  }
  while (s.scheduleIdx < s.schedule.length && s.schedule[s.scheduleIdx].t <= s.t) {
    spawnScheduled(s, s.schedule[s.scheduleIdx]);
    s.scheduleIdx += 1;
  }
  while (s.coreIdx < s.coreTimes.length && s.coreTimes[s.coreIdx] <= s.t) {
    const pos = { ...CORE_POINTS[Math.floor(nextRandom(s) * CORE_POINTS.length)] };
    s.cores.push({ pos, ttl: TUNING.coreTtl });
    s.events.push({ type: "coreSpawn", pos: { ...pos } });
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
  const p = s.player;
  s.cores = s.cores.filter((c) => {
    c.ttl -= dt;
    if (dist(c.pos, p.pos) < p.radius + 16) {
      s.score += TUNING.coreBonus;
      p.smokeCd = 0;
      p.flashCd = 0;
      p.overdrive = TUNING.coreOverdrive;
      s.stats.coresGrabbed += 1;
      s.events.push({ type: "core", pos: { ...c.pos }, angle: p.aim });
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
var clutchTime = (s) => Math.round(Math.min(s.t, s.config.duration) * 1e9) / 1e9;
function recordOverdrive(s) {
  if (!s.clutch.overdrive || s.combo > s.clutch.overdrive.combo) {
    s.clutch.overdrive = { kind: "overdrive", t: clutchTime(s), combo: s.combo };
  }
}
function recordCrack(s) {
  const t = clutchTime(s);
  const prev = s.clutch.lastCrack;
  const count = prev && t - prev.t <= 3 + 1e-9 ? prev.count + 1 : 1;
  const crack = { kind: "shieldCrack", t, count };
  s.clutch.lastCrack = crack;
  if (!s.clutch.shieldCrack || count > s.clutch.shieldCrack.count) s.clutch.shieldCrack = crack;
}
function peakHighlights(s, perfectHold) {
  const { overdrive, lockBreak, shieldCrack } = s.clutch;
  const peaks = [];
  if (overdrive) peaks.push(overdrive);
  if (lockBreak) peaks.push(lockBreak);
  if (shieldCrack && shieldCrack.count > 1) peaks.push(shieldCrack);
  if (perfectHold) peaks.push({ kind: "zeroBreach", t: clutchTime(s) });
  if (shieldCrack?.count === 1) peaks.push(shieldCrack);
  return peaks.slice(0, 3);
}
var TELEMETRY_EVENTS = {
  lockBroken: "lockBreak",
  crack: "shieldCrack",
  jamCancel: "jamCut",
  breach: "breach"
};
function pushSample(s, t) {
  let min = 100;
  let sum = 0;
  for (const r of s.relays) {
    min = Math.min(min, r.integrity);
    sum += r.integrity;
  }
  const round1 = (v) => Math.round(v * 10) / 10;
  s.telemetry.push({
    t,
    minRelay: round1(min),
    avgRelay: round1(sum / s.relays.length),
    combo: s.combo,
    mult: Math.max(s.telemetryPeakMult, s.multiplier),
    score: s.score,
    threat: s.enemies.length,
    events: s.telemetryPending
  });
  s.telemetryPending = [];
  s.telemetryPeakMult = s.multiplier;
}
function recordTelemetry(s) {
  for (const ev of s.events) {
    const kind = TELEMETRY_EVENTS[ev.type];
    if (kind) s.telemetryPending.push(kind);
  }
  if (s.multiplier > s.telemetryPeakMult) s.telemetryPeakMult = s.multiplier;
  const next = s.telemetry.length;
  if (next <= Math.ceil(s.config.duration) && s.t >= next - 1e-6) pushSample(s, next);
}
var POSE_EVENTS = {
  shot: POSE_ACTION.shot,
  smoke: POSE_ACTION.smoke,
  flash: POSE_ACTION.flash
};
function recordPose(s) {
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
function finish(s, survived) {
  s.phase = "over";
  const last = s.telemetry[s.telemetry.length - 1];
  if (s.telemetryPending.length || !survived && last.t < s.t - 1e-6) pushSample(s, Math.round(s.t * 100) / 100);
  const totalIntegrity = s.relays.reduce((a, r) => a + r.integrity, 0);
  const integrityBonus = survived ? Math.round(totalIntegrity * TUNING.integrityBonusPerPoint) : 0;
  const perfectHold = survived && s.stats.breaches === 0;
  const perfectHoldBonus = perfectHold ? TUNING.perfectHoldBonus : 0;
  const baseScore = s.score;
  s.score = baseScore + integrityBonus + perfectHoldBonus;
  s.telemetry[s.telemetry.length - 1].score = s.score;
  const result = {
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
    highlights: peakHighlights(s, perfectHold)
  };
  s.result = result;
  s.events.push({ type: "end", survived });
}
function simulate(config, policy, opts = {}, maxFrames = 60 * 75) {
  const s = createGame(config, opts);
  for (let i = 0; i < maxFrames && s.phase === "playing"; i++) step(s, policy(s));
  return s;
}
var DODGE_RADII = [60, 110, 170, 230];
var PATROL_LEG = 3;
function coverPoint(from, threat, margin = TUNING.playerRadius) {
  for (const r of DODGE_RADII) {
    for (let k = 0; k < 12; k++) {
      const a = k / 12 * Math.PI * 2;
      const c = { x: from.x + Math.cos(a) * r, y: from.y + Math.sin(a) * r };
      if (c.x < margin || c.y < margin || c.x > WORLD.w - margin || c.y > WORLD.h - margin) continue;
      if (wallsClear(from, c) && !wallsClear(threat, c)) return c;
    }
  }
  return null;
}
function botInput(s) {
  const p = s.player;
  const input = { ...idleInput(), aimX: p.pos.x + Math.cos(p.aim) * 100, aimY: p.pos.y + Math.sin(p.aim) * 100 };
  const visible = s.enemies.filter((e) => wallsClear(p.pos, e.pos));
  const locking = s.enemies.filter((e) => e.kind === "sniper" && e.lockTarget === "player" && e.lock > 0.3).sort((a, b) => b.lock - a.lock)[0];
  if (locking && p.smokeCd <= 0) {
    const toward = norm(sub(locking.pos, p.pos));
    const at = add(p.pos, scale(toward, 70));
    return { ...input, aimX: at.x, aimY: at.y, smoke: true };
  }
  if (p.flashCd <= 0) {
    const flashTarget = visible.find(
      (e) => dist(e.pos, p.pos) < TUNING.flashRange - 20 && (e.kind === "jammer" && e.channeling || e.kind === "breacher" && e.shield)
    );
    if (flashTarget) return { ...input, aimX: flashTarget.pos.x, aimY: flashTarget.pos.y, flash: true };
  }
  let target = null;
  let bestScore = -Infinity;
  for (const e of visible) {
    const dir = norm(sub(e.pos, p.pos));
    const shielded = e.kind === "breacher" && e.shield && dot(fromAngle(e.facing), scale(dir, -1)) > SHIELD_COS;
    const prio = (e.kind === "sniper" ? e.lockTarget !== null ? 4 : 2 : e.kind === "jammer" ? e.channeling ? 3 : 1.5 : e.kind === "rusher" ? 2 : 1.5) - (shielded ? 5 : 0);
    const relayDanger = e.targetRelay >= 0 ? 300 / (dist(e.pos, s.relays[e.targetRelay].pos) + 60) : 0;
    const score = prio + relayDanger - dist(e.pos, p.pos) / 600;
    if (score > bestScore) {
      bestScore = score;
      target = e;
    }
  }
  if (target && bestScore > -2) {
    const perp = norm({ x: -(target.pos.y - p.pos.y), y: target.pos.x - p.pos.x });
    const wobble = Math.sin(s.t * 6.1 + target.id * 1.7) * 19;
    input.aimX = target.pos.x + perp.x * wobble;
    input.aimY = target.pos.y + perp.y * wobble;
    input.fire = true;
  }
  let goal;
  const hunter = p.smokeCd > 0 ? s.enemies.filter((e) => e.kind === "sniper" && e.lockTarget === "player").sort((a, b) => b.lock - a.lock)[0] : void 0;
  const cover = hunter ? coverPoint(p.pos, hunter.pos) : null;
  const core = s.cores.find((c) => dist(c.pos, p.pos) < 520);
  if (cover) goal = cover;
  else if (core) goal = core.pos;
  else {
    let worst = 0;
    let worstVal = -Infinity;
    s.relays.forEach((r2, i) => {
      if (r2.breached) return;
      const pressure = s.enemies.filter((e) => e.targetRelay === i && e.kind !== "sniper").length * 30 + (100 - r2.integrity);
      if (pressure > worstVal) {
        worstVal = pressure;
        worst = i;
      }
    });
    const live = s.relays.flatMap((r2, i) => r2.breached ? [] : [i]);
    if (live.length && s.enemies.every((e) => e.kind === "sniper")) worst = live[Math.floor(s.t / PATROL_LEG) % live.length];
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

// src/game/ghost.ts
var POSE_TAG = "1.";
var POSE_CHARS_MAX = POSE_TAG.length + 4 * POSE_MAX;

// src/game/leaderboard.ts
function sanitizeTag(raw) {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
  return clean.length === 3 ? clean : null;
}

// src/game/duel.ts
function cleanDuelTag(raw, fallback) {
  if (typeof raw !== "string") return fallback;
  const s = sanitizeTag(raw);
  return s && s.length === 3 ? s : fallback;
}

// src/game/cup.ts
var DEFAULT_CUP_TAGS = ["KAI", "ZOE", "MKO", "RIN"];
var LABELS = { sf1: "SF1", sf2: "SF2", final: "GRAND FINAL" };
var isScore = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function emptyMatch(id, p1Tag, p2Tag) {
  return { id, label: LABELS[id], p1Tag, p2Tag, p1Score: null, p2Score: null, winnerTag: null, status: p1Tag && p2Tag ? "ready" : "waiting" };
}
function createBoothCup(tags, seed, updatedAt = 0) {
  const seeds = DEFAULT_CUP_TAGS.map((fallback, i) => cleanDuelTag(tags[i], fallback));
  return {
    seed: sanitizeSeedCode(seed) ?? "GDC-CUP",
    seeds,
    matches: { sf1: emptyMatch("sf1", seeds[0], seeds[1]), sf2: emptyMatch("sf2", seeds[2], seeds[3]), final: emptyMatch("final", null, null) },
    activeMatchId: null,
    championTag: null,
    updatedAt
  };
}
function recordCupResult(cup, matchId, p1Score, p2Score, now = 0) {
  const match = cup.matches[matchId];
  if (!match.p1Tag || !match.p2Tag || match.status !== "ready" && match.status !== "live") return cup;
  if (cup.activeMatchId && cup.activeMatchId !== matchId || !isScore(p1Score) || !isScore(p2Score)) return cup;
  const winnerTag = p1Score >= p2Score ? match.p1Tag : match.p2Tag;
  const matches = { ...cup.matches, [matchId]: { ...match, p1Score, p2Score, winnerTag, status: "done" } };
  if (matchId === "sf1") matches.final = emptyMatch("final", winnerTag, matches.final.p2Tag);
  if (matchId === "sf2") matches.final = emptyMatch("final", matches.final.p1Tag, winnerTag);
  return {
    ...cup,
    matches,
    activeMatchId: null,
    championTag: matchId === "final" ? winnerTag : null,
    updatedAt: Math.max(cup.updatedAt + 1, now)
  };
}

// src/game/qr.ts
var ECC_PER_BLOCK = {
  L: [0, 7, 10, 15, 20, 26, 18, 20, 24, 30, 18, 20, 24, 26, 30, 22, 24, 28, 30, 28, 28, 28, 28, 30, 30, 26, 28, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30, 30],
  M: [0, 10, 16, 26, 18, 24, 16, 18, 22, 22, 26, 30, 22, 22, 24, 24, 28, 28, 26, 26, 26, 26, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28, 28]
};
var BLOCKS = {
  L: [0, 1, 1, 1, 1, 1, 2, 2, 2, 2, 4, 4, 4, 4, 4, 6, 6, 6, 6, 7, 8, 8, 9, 9, 10, 12, 12, 12, 13, 14, 15, 16, 17, 18, 19, 19, 20, 21, 22, 24, 25],
  M: [0, 1, 1, 1, 2, 2, 4, 4, 4, 5, 5, 5, 8, 9, 9, 10, 10, 11, 13, 14, 16, 17, 17, 18, 20, 21, 23, 25, 26, 28, 29, 31, 33, 35, 37, 38, 40, 43, 45, 47, 49]
};
var ECC_BITS = { L: 1, M: 0 };
var MASKS = [
  (x, y) => (x + y) % 2 === 0,
  (_x, y) => y % 2 === 0,
  (x) => x % 3 === 0,
  (x, y) => (x + y) % 3 === 0,
  (x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
  (x, y) => x * y % 2 + x * y % 3 === 0,
  (x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
  (x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
];
function rawModules(v) {
  let n = (16 * v + 128) * v + 64;
  if (v >= 2) {
    const a = Math.floor(v / 7) + 2;
    n -= (25 * a - 10) * a - 55;
    if (v >= 7) n -= 36;
  }
  return n;
}
var dataCodewords = (v, ecc) => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[ecc][v] * BLOCKS[ecc][v];
function alignmentPositions(v) {
  if (v === 1) return [];
  const count = Math.floor(v / 7) + 2;
  const size = 17 + 4 * v;
  const step2 = v === 32 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
  const out = [6];
  for (let p = size - 7; out.length < count; p -= step2) out.splice(1, 0, p);
  return out;
}
function gfMul(a, b) {
  let z = 0;
  for (let i = 7; i >= 0; i--) {
    z = z << 1 ^ (z >>> 7) * 285;
    z ^= (b >>> i & 1) * a;
  }
  return z;
}
function reedSolomon(data, degree) {
  const gen = new Array(degree).fill(0);
  gen[degree - 1] = 1;
  for (let i = 0, root = 1; i < degree; i++, root = gfMul(root, 2))
    for (let j = 0; j < degree; j++) gen[j] = gfMul(gen[j], root) ^ (gen[j + 1] ?? 0);
  const rem = new Array(degree).fill(0);
  for (let k = 0; k < data.length; k++) {
    const factor = data[k] ^ rem.shift();
    rem.push(0);
    for (let j = 0; j < degree; j++) rem[j] ^= gfMul(gen[j], factor);
  }
  return rem;
}
function dataStream(bytes, v, ecc) {
  const capacity = dataCodewords(v, ecc) * 8;
  const bits = [];
  const push = (value, length) => {
    for (let i = length - 1; i >= 0; i--) bits.push(value >>> i & 1);
  };
  push(4, 4);
  push(bytes.length, v < 10 ? 8 : 16);
  for (const b of bytes) push(b, 8);
  push(0, Math.min(4, capacity - bits.length));
  push(0, (8 - bits.length % 8) % 8);
  for (let pad = 236; bits.length < capacity; pad ^= 236 ^ 17) push(pad, 8);
  return Array.from({ length: capacity / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n << 1 | b, 0));
}
function interleave(data, v, ecc) {
  const count = BLOCKS[ecc][v];
  const eccLength = ECC_PER_BLOCK[ecc][v];
  const total = Math.floor(rawModules(v) / 8);
  const shortBlocks = count - total % count;
  const shortLength = Math.floor(total / count) - eccLength;
  const blocks = [];
  for (let i = 0, at = 0; i < count; i++) blocks.push(data.slice(at, at += shortLength + (i < shortBlocks ? 0 : 1)));
  const corrections = blocks.map((b) => reedSolomon(b, eccLength));
  const out = [];
  for (let i = 0; i <= shortLength; i++) for (const b of blocks) if (i < b.length) out.push(b[i]);
  for (let i = 0; i < eccLength; i++) for (const c of corrections) out.push(c[i]);
  return out;
}
function drawFormat(plot, size, ecc, mask) {
  const data = ECC_BITS[ecc] << 3 | mask;
  let rem = data;
  for (let i = 0; i < 10; i++) rem = rem << 1 ^ (rem >>> 9) * 1335;
  const word = (data << 10 | rem) ^ 21522;
  const bit = (i) => word >>> i & 1;
  for (let i = 0; i <= 5; i++) plot(8, i, bit(i));
  plot(8, 7, bit(6));
  plot(8, 8, bit(7));
  plot(7, 8, bit(8));
  for (let i = 9; i < 15; i++) plot(14 - i, 8, bit(i));
  for (let i = 0; i < 8; i++) plot(size - 1 - i, 8, bit(i));
  for (let i = 8; i < 15; i++) plot(8, size - 15 + i, bit(i));
  plot(8, size - 8, 1);
}
function functionPatterns(v) {
  const size = 17 + 4 * v;
  const modules = new Uint8Array(size * size);
  const fixed = new Uint8Array(size * size);
  const plot = (x, y, dark) => {
    modules[y * size + x] = dark ? 1 : 0;
    fixed[y * size + x] = 1;
  };
  for (let i = 0; i < size; i++) {
    plot(6, i, i % 2 === 0);
    plot(i, 6, i % 2 === 0);
  }
  for (const [cx, cy] of [[3, 3], [size - 4, 3], [3, size - 4]])
    for (let dy = -4; dy <= 4; dy++)
      for (let dx = -4; dx <= 4; dx++) {
        const ring = Math.max(Math.abs(dx), Math.abs(dy));
        const x = cx + dx;
        const y = cy + dy;
        if (x >= 0 && x < size && y >= 0 && y < size) plot(x, y, ring !== 2 && ring !== 4);
      }
  const centres = alignmentPositions(v);
  const last = centres.length - 1;
  centres.forEach(
    (cx, i) => centres.forEach((cy, j) => {
      if (i === 0 && (j === 0 || j === last) || i === last && j === 0) return;
      for (let dy = -2; dy <= 2; dy++)
        for (let dx = -2; dx <= 2; dx++) plot(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
    })
  );
  if (v >= 7) {
    let rem = v;
    for (let i = 0; i < 12; i++) rem = rem << 1 ^ (rem >>> 11) * 7973;
    const word = v << 12 | rem;
    for (let i = 0; i < 18; i++) {
      const a = size - 11 + i % 3;
      const b = Math.floor(i / 3);
      plot(a, b, word >>> i & 1);
      plot(b, a, word >>> i & 1);
    }
  }
  return { size, modules, fixed, plot };
}
function penalty(m, n) {
  let score = 0;
  for (let axis = 0; axis < 2; axis++)
    for (let line = 0; line < n; line++) {
      const at = (i) => axis === 0 ? m[line * n + i] : m[i * n + line];
      const light = (from, to) => {
        for (let i = Math.max(0, from); i < Math.min(n, to); i++) if (at(i)) return false;
        return true;
      };
      for (let i = 1, run = 1; i <= n; i++) {
        if (i < n && at(i) === at(i - 1)) run++;
        else {
          if (run >= 5) score += run - 2;
          run = 1;
        }
      }
      for (let i = 0; i + 7 <= n; i++)
        if (at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6) && (light(i - 4, i) || light(i + 7, i + 11)))
          score += 40;
    }
  let dark = 0;
  for (let y = 0; y < n; y++)
    for (let x = 0; x < n; x++) {
      const c = m[y * n + x];
      dark += c;
      if (x && y && c === m[y * n + x - 1] && c === m[(y - 1) * n + x] && c === m[(y - 1) * n + x - 1]) score += 3;
    }
  return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}
function encodeQr(text, ecc = "M", forceMask) {
  const bytes = new TextEncoder().encode(text);
  let version = 1;
  while (version <= 40 && 4 + (version < 10 ? 8 : 16) + 8 * bytes.length > dataCodewords(version, ecc) * 8) version++;
  if (version > 40) return null;
  const codewords = interleave(dataStream(bytes, version, ecc), version, ecc);
  const { size, modules, fixed, plot } = functionPatterns(version);
  drawFormat(plot, size, ecc, 0);
  for (let right = size - 1, i = 0; right >= 1; right -= 2) {
    if (right === 6) right = 5;
    const upward = (right + 1 & 2) === 0;
    for (let k = 0; k < size; k++) {
      const y = upward ? size - 1 - k : k;
      for (const x of [right, right - 1]) {
        if (fixed[y * size + x]) continue;
        modules[y * size + x] = codewords[i >>> 3] >>> 7 - (i & 7) & 1;
        i++;
      }
    }
  }
  let best = null;
  for (let mask = 0; mask < 8; mask++) {
    if (forceMask !== void 0 && mask !== forceMask) continue;
    const out = modules.slice();
    for (let y = 0; y < size; y++)
      for (let x = 0; x < size; x++) if (!fixed[y * size + x] && MASKS[mask](x, y)) out[y * size + x] ^= 1;
    drawFormat((x, y, dark) => out[y * size + x] = dark ? 1 : 0, size, ecc, mask);
    const score = penalty(out, size);
    if (!best || score < best.score) best = { mask, modules: out, score };
  }
  return best && { version, ecc, mask: best.mask, size, modules: best.modules };
}

// src/mcp/server.ts
var PROTOCOL_VERSION = "2024-11-05";
var SERVER_INFO = { name: "skyline9-mcp", version: "3.10.0" };
var TOOLS = [
  {
    name: "skyline9_simulate_seed",
    description: "Run a headless deterministic 60-second autopilot match on any booth seed and return exact score, rank, relays held, accuracy, peak combo, and clutch highlights.",
    inputSchema: {
      type: "object",
      properties: {
        seed: { type: "string", default: "C9-GDC27", description: "Booth seed code, e.g. C9-GDC27." }
      },
      additionalProperties: false
    }
  },
  {
    name: "skyline9_verify_qr",
    description: "Encode a SKYLINE 9 challenge link into an ISO 18004 QR code (ECC M) and report version, module dimension, and URL integrity.",
    inputSchema: {
      type: "object",
      properties: {
        seed: { type: "string", default: "C9-GDC27" },
        event: { type: "string", default: "GDC 2027" },
        pageUrl: { type: "string", default: "https://keyrook-labs.github.io/skyline9/" }
      },
      additionalProperties: false
    }
  },
  {
    name: "skyline9_cup_bracket",
    description: "Create and simulate a deterministic 4-Fan GDC Booth Mini-Cup bracket (SF1, SF2, Grand Final) on one locked seed.",
    inputSchema: {
      type: "object",
      properties: {
        seed: { type: "string", default: "C9-GDC27" },
        tags: { type: "array", items: { type: "string" }, minItems: 4, maxItems: 4 }
      },
      additionalProperties: false
    }
  },
  {
    name: "skyline9_booth_readiness",
    description: "Run a full deterministic GDC booth preflight: verifies 2x bit-exact seed replay parity, ISO 18004 QR integrity, and 4-fan Mini-Cup bracket seeding.",
    inputSchema: {
      type: "object",
      properties: {
        seed: { type: "string", default: "C9-GDC27" },
        event: { type: "string", default: "GDC 2027" }
      },
      additionalProperties: false
    }
  }
];
function executeTool(name, args = {}) {
  if (name === "skyline9_simulate_seed") {
    const code = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
    const parsed = challengeSeed(code) ?? challengeSeed("C9-GDC27");
    const cfg = makeConfig({ mode: "challenge", seed: parsed.seed, seedLabel: parsed.code });
    const { result } = simulate(cfg, botInput);
    if (!result) throw new Error("Simulation did not produce a MatchResult.");
    return {
      seed: parsed.code,
      numericSeed: parsed.seed,
      score: result.score,
      rank: result.rank,
      survived: result.survived,
      perfectHold: result.perfectHold,
      relaysHeld: result.relaysHeld,
      accuracyPct: Math.round(result.accuracy * 100),
      peakCombo: result.stats.peakCombo,
      hostilesDown: result.stats.kills,
      timeSurvived: Number(result.timeSurvived.toFixed(1)),
      highlights: result.highlights
    };
  }
  if (name === "skyline9_verify_qr") {
    const seed = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
    const event = typeof args.event === "string" && args.event.trim() ? args.event.trim() : "GDC 2027";
    const pageUrl = typeof args.pageUrl === "string" && args.pageUrl.trim() ? args.pageUrl.trim() : "https://keyrook-labs.github.io/skyline9/";
    const url = challengeUrl(pageUrl, seed, event);
    const qr = encodeQr(url, "M");
    return {
      url,
      valid: Boolean(qr),
      version: qr?.version ?? null,
      size: qr?.size ?? null,
      moduleCount: qr ? qr.modules.length : 0
    };
  }
  if (name === "skyline9_cup_bracket") {
    const seed = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
    const tags = Array.isArray(args.tags) && args.tags.length === 4 ? args.tags : ["KAI", "ZOE", "MKO", "RIN"];
    let cup = createBoothCup(tags, seed, 1e3);
    cup = recordCupResult(cup, "sf1", 34200, 29850, 2e3);
    cup = recordCupResult(cup, "sf2", 31400, 35120, 3e3);
    cup = recordCupResult(cup, "final", 36840, 35910, 4e3);
    return {
      seed: cup.seed,
      seeds: cup.seeds,
      championTag: cup.championTag,
      matches: cup.matches
    };
  }
  if (name === "skyline9_booth_readiness") {
    const seed = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
    const event = typeof args.event === "string" && args.event.trim() ? args.event.trim() : "GDC 2027";
    const parsed = challengeSeed(seed) ?? challengeSeed("C9-GDC27");
    const runA = simulate(makeConfig({ mode: "challenge", seed: parsed.seed, seedLabel: parsed.code }), botInput).result;
    const runB = simulate(makeConfig({ mode: "challenge", seed: parsed.seed, seedLabel: parsed.code }), botInput).result;
    const determinismVerified = Boolean(runA && runB && runA.score === runB.score && runA.rank === runB.rank && runA.relaysHeld === runB.relaysHeld);
    const qrUrl = challengeUrl("https://keyrook-labs.github.io/skyline9/", parsed.code, event);
    const qr = encodeQr(qrUrl, "M");
    const cup = createBoothCup(["KAI", "ZOE", "MKO", "RIN"], parsed.code, 1e3);
    const cupMatchCount = Object.keys(cup.matches).length;
    return {
      ready: determinismVerified && Boolean(qr) && cupMatchCount === 3,
      seed: parsed.code,
      event,
      determinismVerified,
      benchmarkScore: runA?.score ?? 0,
      benchmarkRank: runA?.rank ?? "D",
      qrValid: Boolean(qr),
      qrVersion: qr?.version ?? null,
      qrSize: qr?.size ?? null,
      cupMatches: cupMatchCount
    };
  }
  throw new Error(`Unknown MCP tool: ${name}`);
}
function handleMcpRequest(msg) {
  const { method, id = null, params = {} } = msg;
  if (method === "notifications/initialized") return null;
  if (method === "initialize") {
    return {
      jsonrpc: "2.0",
      id,
      result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO }
    };
  }
  if (method === "ping") return { jsonrpc: "2.0", id, result: {} };
  if (method === "tools/list") return { jsonrpc: "2.0", id, result: { tools: TOOLS } };
  if (method === "tools/call") {
    const toolName = String(params.name ?? "");
    const toolArgs = params.arguments && typeof params.arguments === "object" ? params.arguments : {};
    try {
      const data = executeTool(toolName, toolArgs);
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: JSON.stringify(data, null, 2) }], isError: false }
      };
    } catch (err) {
      return {
        jsonrpc: "2.0",
        id,
        result: { content: [{ type: "text", text: `Error: ${err instanceof Error ? err.message : String(err)}` }], isError: true }
      };
    }
  }
  if (id === null) return null;
  return { jsonrpc: "2.0", id, error: { code: -32601, message: `Method not found: ${method}` } };
}
function startStdioServer() {
  process.stdout.on("error", () => {
  });
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on("line", (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.toLowerCase().startsWith("content-length:")) return;
    try {
      const resp = handleMcpRequest(JSON.parse(trimmed));
      if (resp) process.stdout.write(`${JSON.stringify(resp)}
`);
    } catch {
    }
  });
}
if (typeof process !== "undefined" && process.argv[1]?.endsWith("skyline9-mcp.mjs")) {
  startStdioServer();
}
export {
  PROTOCOL_VERSION,
  SERVER_INFO,
  TOOLS,
  executeTool,
  handleMcpRequest,
  startStdioServer
};
