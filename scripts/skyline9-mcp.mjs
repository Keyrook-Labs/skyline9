#!/usr/bin/env node
import * as readline from "node:readline";
// src/game/arena.ts
const WORLD = {
	w: 1280,
	h: 720
};
const RELAYS = [
	{
		id: "ALPHA",
		pos: {
			x: 250,
			y: 470
		}
	},
	{
		id: "CENTER",
		pos: {
			x: 640,
			y: 300
		}
	},
	{
		id: "BRAVO",
		pos: {
			x: 1030,
			y: 470
		}
	}
];
/** Cover walls. Block movement, railshots, sniper lasers and flash pulses. */
const WALLS = [
	{
		x: 400,
		y: 190,
		w: 20,
		h: 140
	},
	{
		x: 860,
		y: 190,
		w: 20,
		h: 140
	},
	{
		x: 570,
		y: 430,
		w: 140,
		h: 20
	},
	{
		x: 160,
		y: 320,
		w: 140,
		h: 20
	},
	{
		x: 980,
		y: 320,
		w: 140,
		h: 20
	},
	{
		x: 430,
		y: 560,
		w: 20,
		h: 100
	},
	{
		x: 830,
		y: 560,
		w: 20,
		h: 100
	},
	{
		x: 600,
		y: 120,
		w: 80,
		h: 20
	}
];
/** Edge spawn lanes. The bottom-centre is kept clear for the tactical minimap. */
const SPAWN_POINTS = [
	{
		x: 40,
		y: 40
	},
	{
		x: 640,
		y: 24
	},
	{
		x: 1240,
		y: 40
	},
	{
		x: 24,
		y: 250
	},
	{
		x: 1256,
		y: 250
	},
	{
		x: 40,
		y: 690
	},
	{
		x: 1240,
		y: 690
	},
	{
		x: 300,
		y: 24
	},
	{
		x: 980,
		y: 24
	}
];
/** Perches where Sightline Snipers settle before locking. */
const SNIPER_PERCHES = [
	{
		x: 80,
		y: 90
	},
	{
		x: 1200,
		y: 90
	},
	{
		x: 640,
		y: 64
	},
	{
		x: 80,
		y: 620
	},
	{
		x: 1200,
		y: 620
	}
];
/** Candidate drop points for Overclock Cores: open floor, risky but reachable. */
const CORE_POINTS = [
	{
		x: 640,
		y: 200
	},
	{
		x: 330,
		y: 250
	},
	{
		x: 950,
		y: 250
	},
	{
		x: 640,
		y: 540
	},
	{
		x: 250,
		y: 600
	},
	{
		x: 1030,
		y: 600
	},
	{
		x: 500,
		y: 380
	},
	{
		x: 780,
		y: 380
	}
];
const PLAYER_SPAWN = {
	x: 640,
	y: 500
};
const sub = (a, b) => ({
	x: a.x - b.x,
	y: a.y - b.y
});
const add = (a, b) => ({
	x: a.x + b.x,
	y: a.y + b.y
});
const scale = (a, s) => ({
	x: a.x * s,
	y: a.y * s
});
const dist = (a, b) => Math.hypot(a.x - b.x, a.y - b.y);
const dot = (a, b) => a.x * b.x + a.y * b.y;
const fromAngle = (a) => ({
	x: Math.cos(a),
	y: Math.sin(a)
});
function norm(a) {
	const l = Math.hypot(a.x, a.y);
	return l > 1e-9 ? {
		x: a.x / l,
		y: a.y / l
	} : {
		x: 0,
		y: 0
	};
}
const lerp = (a, b, t) => a + (b - a) * t;
const clamp = (v, lo, hi) => v < lo ? lo : v > hi ? hi : v;
function angleDiff(a, b) {
	let d = (b - a) % (Math.PI * 2);
	if (d > Math.PI) d -= Math.PI * 2;
	if (d < -Math.PI) d += Math.PI * 2;
	return d;
}
/**
* Liang-Barsky clip of segment a→b against an axis-aligned rect.
* Returns the entry parameter t in [0,1] or null when the segment misses.
* A segment starting inside the rect returns 0.
*/
function segmentRectT(a, b, r) {
	const dx = b.x - a.x;
	const dy = b.y - a.y;
	const p = [
		-dx,
		dx,
		-dy,
		dy
	];
	const q = [
		a.x - r.x,
		r.x + r.w - a.x,
		a.y - r.y,
		r.y + r.h - a.y
	];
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
/**
* Segment a→b against circle (c, r). Returns the entry parameter t in [0,1],
* 0 when a starts inside the circle, or null when the segment misses.
*/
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
/** Inflate a rect by m on every side. */
const inflate = (r, m) => ({
	x: r.x - m,
	y: r.y - m,
	w: r.w + m * 2,
	h: r.h + m * 2
});
/** First wall hit along a→b. Returns t in [0,1] (1 = no wall). */
function wallHitT(a, b, walls = WALLS, margin = 0) {
	let best = 1;
	for (const w of walls) {
		const t = segmentRectT(a, b, margin ? inflate(w, margin) : w);
		if (t !== null && t < best) best = t;
	}
	return best;
}
/** True when no wall blocks the straight segment a→b. */
function wallsClear(a, b, walls = WALLS, margin = 0) {
	for (const w of walls) if (segmentRectT(a, b, margin ? inflate(w, margin) : w) !== null) return false;
	return true;
}
/** True when any smoke cloud occludes the segment a→b. */
function smokeOccludes(a, b, smokes) {
	for (const s of smokes) if (segmentCircleT(a, b, s.pos, s.r) !== null) return true;
	return false;
}
/** Full tactical line of sight: walls always block, smoke optionally. */
function lineOfSight(a, b, opts = {}) {
	if (!wallsClear(a, b, opts.walls ?? WALLS)) return false;
	if (opts.smokes && smokeOccludes(a, b, opts.smokes)) return false;
	return true;
}
/** Push a circle out of a rect (mutates pos). Returns true if a correction happened. */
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
const NAV_MARGIN = 30;
/** Navigation nodes: wall corners pushed out diagonally, filtered to open floor. */
const NAV_NODES = (() => {
	const nodes = [];
	for (const w of WALLS) {
		const xs = [w.x - NAV_MARGIN, w.x + w.w + NAV_MARGIN];
		const ys = [w.y - NAV_MARGIN, w.y + w.h + NAV_MARGIN];
		for (const x of xs) for (const y of ys) {
			if (x < 10 || y < 10 || x > WORLD.w - 10 || y > WORLD.h - 10) continue;
			if (!WALLS.some((o) => x > o.x - 20 && x < o.x + o.w + 20 && y > o.y - 20 && y < o.y + o.h + 20)) nodes.push({
				x,
				y
			});
		}
	}
	return nodes;
})();
/**
* One-hop steering: head straight for the goal if the corridor (inflated by
* the mover's radius) is clear, otherwise via the best visible nav node.
*/
function steerPoint(from, to, radius) {
	const m = radius + 2;
	if (wallsClear(from, to, WALLS, m)) return to;
	let best = null;
	let bestCost = 1e400;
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
// src/game/prng.ts
/**
* Deterministic randomness for SKYLINE 9.
*
* Mulberry32 is a tiny 32-bit PRNG with a full 2^32 period, good statistical
* quality for gameplay, and (crucially) identical output on every JS engine.
* Two fans at the booth playing the same Daily Seed face the exact same
* wave schedule, spawn lanes and core drops.
*/
/** Advance a Mulberry32 state once. Returns [value in [0,1), nextState]. */
function mulberryStep(state) {
	const next = state + 0x6d2b79f5 | 0;
	let t = Math.imul(next ^ next >>> 15, 1 | next);
	t = t + Math.imul(t ^ t >>> 7, 61 | t) ^ t;
	return [((t ^ t >>> 14) >>> 0) / 4294967296, next];
}
/** Closure-style Mulberry32 generator. */
function mulberry32(seed) {
	let s = seed | 0;
	return () => {
		const [v, n] = mulberryStep(s);
		s = n;
		return v;
	};
}
/** Draw from an RNG stored on a plain object (mutates holder.rng). */
function nextRandom(holder) {
	const [v, n] = mulberryStep(holder.rng);
	holder.rng = n;
	return v;
}
/** FNV-1a 32-bit string hash. */
function hashString(input) {
	let h = 0x811c9dc5;
	for (let i = 0; i < input.length; i++) {
		h ^= input.charCodeAt(i);
		h = Math.imul(h, 16777619);
	}
	return h >>> 0;
}
/** Codes minted for Daily Seed and Open Play runs carry the raw 32-bit seed, so their links replay exactly. */
const RUN_CODE = /^RUN-([0-9A-F]{8})$/;
/**
* `?seed=` value → safe `[A-Z0-9-]` code of at most 16 characters; everything
* else is dropped. Returns null when no letter or digit survives.
*/
function sanitizeSeedCode(raw) {
	const clean = (raw ?? "").replace(/[^A-Za-z0-9-]/g, "").toUpperCase().slice(0, 16);
	return /[A-Z0-9]/.test(clean) ? clean : null;
}
/** Deterministic seed for a raw `?seed=` value, or null when the value is unusable. */
function challengeSeed(raw) {
	const code = sanitizeSeedCode(raw);
	if (!code) return null;
	const run = RUN_CODE.exec(code);
	return {
		code,
		seed: run ? parseInt(run[1], 16) >>> 0 : hashString(`SKYLINE9::CHALLENGE::${code}`)
	};
}
/** The public build: where a scanned code lands when a phone can't reach this page. */
const PUBLIC_PLAY_URL = "https://keyrook-labs.github.io/skyline9/";
/** False for `file:`, localhost, bare machine names and private-network or IPv6-literal hosts. */
function reachableFromPhone({ protocol, hostname }) {
	if (protocol !== "https:" && protocol !== "http:") return false;
	if (/^\d+\.\d+\.\d+\.\d+$/.test(hostname)) return !/^(0|10|127|169\.254|192\.168|172\.(1[6-9]|2\d|3[01]))\./.test(hostname);
	return !hostname.startsWith("[") && hostname.includes(".") && !/\.(local|localhost|lan|internal|home\.arpa)\.?$/.test(hostname);
}
/**
* The challenge link a QR code carries. Fans scan it off a screen or a shared
* card, so a cabinet running from disk, localhost or a LAN address points them
* at the public build instead.
*/
const scanUrl = (pageUrl, code, event) => challengeUrl(reachableFromPhone(new URL(pageUrl)) ? pageUrl : PUBLIC_PLAY_URL, code, event);
/**
* Replayable `?seed=…&event=…` link to the current page. `booth` adds `booth=1`
* for setting up another cabinet; a null code leaves it on the Daily Seed. Other
* query hooks (`?qa`, `?warm`, `?preview`) and the hash are dropped.
*/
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
/** A higher action wins its 0.1 s window. */
const POSE_ACTION = {
	none: 0,
	shot: 1,
	smoke: 2,
	flash: 3
};
const TUNING = {
	playerSpeed: 330,
	playerRadius: 12,
	glideStandoff: 120,
	fireInterval: .2,
	fireIntervalOverdrive: .11,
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
	hitStop: .035,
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
const KILL_POINTS = {
	rusher: 100,
	sniper: 250,
	jammer: 200,
	breacher: 300
};
const ENEMY_SPEC = {
	rusher: {
		hp: 1,
		radius: 11,
		speed: 175
	},
	sniper: {
		hp: 2,
		radius: 12,
		speed: 150
	},
	jammer: {
		hp: 3,
		radius: 14,
		speed: 115
	},
	breacher: {
		hp: 4,
		radius: 15,
		speed: 72
	}
};
const RELAY_DAMAGE = {
	rusher: 14,
	breacher: 28,
	sniperShot: 12,
	jamPerSecond: 4.5
};
/** Breacher front shield covers ±65° around its facing. */
const SHIELD_COS = Math.cos(65 * Math.PI / 180);
const MODE_NAMES = {
	daily: "DAILY SEED",
	open: "OPEN PLAY",
	challenge: "CHALLENGE SEED",
	attract: "AUTOPILOT"
};
const ACT_NAMES = {
	1: "OPENING CONTACT",
	2: "MID-ROUND SPLIT",
	3: "CLUTCH OVERTIME"
};
const actAt = (t) => t < 20 ? 1 : t < 45 ? 2 : 3;
/** Broadcast stinger copy for the two mid-match act breaks. */
const ACT_STINGERS = {
	2: `ACT II // ${ACT_NAMES[2]} — SNIPERS & BREACHERS INBOUND`,
	3: `ACT III // ${ACT_NAMES[3]} — ALL RELAYS CONTESTED`
};
/** Combo → score multiplier tiers. 3x and above unlocks piercing railshots. */
function comboMultiplier(combo) {
	if (combo >= 20) return 4;
	if (combo >= 10) return 3;
	if (combo >= 5) return 2;
	return 1;
}
const RANK_THRESHOLDS = [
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
const formatPoints = (n) => Math.max(0, Math.round(n)).toLocaleString("en-US");
/** Deterministic wave schedule for a seed: same seed → same 60 seconds. */
function buildSchedule(seed) {
	const rng = mulberry32(seed ^ 0x9e3779b9);
	const out = [];
	const lane = () => Math.floor(rng() * SPAWN_POINTS.length);
	const jitter = () => .75 + rng() * .5;
	for (let t = 1; t < 58.5;) {
		out.push({
			t,
			kind: "rusher",
			point: lane()
		});
		const a = actAt(t);
		t += (a === 1 ? 1.45 : a === 2 ? 1 : .68) * jitter();
	}
	for (const base of [
		12,
		31,
		47,
		53.5
	]) {
		const p = lane();
		const t0 = base + rng() * 1.5;
		for (let i = 0; i < 3; i++) out.push({
			t: t0 + i * .22,
			kind: "rusher",
			point: p
		});
	}
	for (let t = 5.5; t < 57;) {
		out.push({
			t,
			kind: "sniper",
			point: Math.floor(rng() * SNIPER_PERCHES.length)
		});
		const a = actAt(t);
		t += (a === 1 ? 7.5 : a === 2 ? 6.2 : 4.6) * jitter();
	}
	for (let t = 13; t < 57;) {
		out.push({
			t,
			kind: "jammer",
			point: lane()
		});
		const a = actAt(t);
		t += (a === 1 ? 9 : a === 2 ? 7.4 : 5.2) * jitter();
	}
	for (let t = 21; t < 56;) {
		out.push({
			t,
			kind: "breacher",
			point: lane()
		});
		t += (actAt(t) === 2 ? 7.2 : 4.8) * jitter();
	}
	out.sort((a, b) => a.t - b.t || a.point - b.point);
	return out;
}
/** Overclock Core drop times: one per act after the opener. */
function buildCoreTimes(seed) {
	const rng = mulberry32(seed ^ 0x85ebca6b);
	return [
		16 + rng() * 4,
		33 + rng() * 5,
		49 + rng() * 4
	];
}
function emptyStats() {
	return {
		shots: 0,
		hits: 0,
		kills: 0,
		killsByKind: {
			rusher: 0,
			sniper: 0,
			jammer: 0,
			breacher: 0
		},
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
		duration: partial.duration ?? 60,
		dt: partial.dt ?? .016666666666666666,
		seed: partial.seed >>> 0
	});
}
const poseSample = (p, action) => ({
	x: p.pos.x,
	y: p.pos.y,
	aim: p.aim,
	action
});
function createGame(config, opts = {}) {
	const player = {
		pos: { ...PLAYER_SPAWN },
		vel: {
			x: 0,
			y: 0
		},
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
		rng: config.seed ^ 0xc2b2ae35 | 0,
		t: 0,
		frame: 0,
		phase: "playing",
		act: 1,
		actBanner: null,
		player,
		relays: RELAYS.map((r) => ({
			id: r.id,
			pos: { ...r.pos },
			integrity: 100,
			breached: false,
			hitFlash: 0
		})),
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
		buffered: {
			smoke: false,
			flash: false
		},
		lastBeat: -1,
		stats: emptyStats(),
		events: [],
		result: null,
		telemetry: [{
			t: 0,
			minRelay: 100,
			avgRelay: 100,
			combo: 0,
			mult: 1,
			score: 0,
			threat: 0,
			events: []
		}],
		telemetryPending: [],
		telemetryPeakMult: 1,
		clutch: {},
		pose: [poseSample(player, POSE_ACTION.none)],
		posePending: POSE_ACTION.none
	};
}
const idleInput = () => ({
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
	let bd = 1e400;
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
function spawnEnemy(s, kind, pos, extra = {}) {
	const spec = ENEMY_SPEC[kind];
	const target = nearestLiveRelay(s, pos);
	const e = {
		id: s.nextId++,
		kind,
		pos: { ...pos },
		vel: {
			x: 0,
			y: 0
		},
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
		sniperCd: .6,
		confused: 0,
		sweep: 0,
		park: null,
		channeling: false,
		channelDelay: .4,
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
	s.events.push({
		type: "spawn",
		kind,
		pos: { ...e.pos }
	});
	return e;
}
function spawnScheduled(s, ev) {
	if (ev.kind === "sniper") {
		const taken = new Set(s.enemies.filter((e) => e.kind === "sniper").map((e) => e.perchIndex));
		if (taken.size >= 3) return;
		let idx = ev.point % SNIPER_PERCHES.length;
		for (let i = 0; i < SNIPER_PERCHES.length && taken.has(idx); i++) idx = (idx + 1) % SNIPER_PERCHES.length;
		const perch = SNIPER_PERCHES[idx];
		spawnEnemy(s, "sniper", perch.y < WORLD.h / 2 ? {
			x: perch.x,
			y: 14
		} : {
			x: perch.x < WORLD.w / 2 ? 14 : WORLD.w - 14,
			y: perch.y
		}, {
			perch: { ...perch },
			perchIndex: idx
		});
		return;
	}
	const p = SPAWN_POINTS[ev.point % SPAWN_POINTS.length];
	const jitter = {
		x: (nextRandom(s) - .5) * 30,
		y: (nextRandom(s) - .5) * 30
	};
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
	s.events.push({
		type: "kill",
		pos: { ...e.pos },
		kind: e.kind,
		points,
		combo: s.combo,
		multiplier: s.multiplier
	});
	if (s.multiplier > prevMult) {
		s.events.push({
			type: "comboTier",
			multiplier: s.multiplier,
			pos: { ...e.pos },
			angle: s.player.aim
		});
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
	r.hitFlash = .35;
	s.events.push({
		type: "relayHit",
		relay: idx,
		amount
	});
	if (r.integrity <= 0) {
		r.breached = true;
		s.stats.breaches += 1;
		s.events.push({
			type: "breach",
			relay: idx
		});
		breakCombo(s);
	}
}
const isPiercing = (s) => s.multiplier >= 3 || s.player.overdrive > 0;
function updatePlayer(s, input, dt) {
	const p = s.player;
	let mx = clamp(input.moveX, -1, 1);
	let my = clamp(input.moveY, -1, 1);
	if (input.glide && mx === 0 && my === 0) {
		const to = {
			x: input.aimX - p.pos.x,
			y: input.aimY - p.pos.y
		};
		const d = Math.hypot(to.x, to.y);
		if (d > TUNING.glideStandoff) {
			const f = clamp((d - TUNING.glideStandoff) / 140, 0, 1);
			const way = norm(sub(steerPoint(p.pos, {
				x: input.aimX,
				y: input.aimY
			}, p.radius), p.pos));
			mx = way.x * f;
			my = way.y * f;
		}
	}
	const ml = Math.hypot(mx, my);
	if (ml > 1) {
		mx /= ml;
		my /= ml;
	}
	const speed = TUNING.playerSpeed * (p.suppressed > 0 ? .45 : 1) * (p.overdrive > 0 ? 1.15 : 1);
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
function fireRailshot(s) {
	const p = s.player;
	const dir = fromAngle(p.aim);
	const origin = add(p.pos, scale(dir, p.radius + 2));
	const far = add(origin, scale(dir, TUNING.railRange));
	const tw = wallHitT(origin, far);
	let end = {
		x: lerp(origin.x, far.x, tw),
		y: lerp(origin.y, far.y, tw)
	};
	const pierce = isPiercing(s);
	const hits = [];
	for (const e of s.enemies) {
		const t = segmentCircleT(origin, end, e.pos, e.radius + 3);
		if (t !== null) hits.push({
			e,
			t
		});
	}
	hits.sort((a, b) => a.t - b.t || a.e.id - b.e.id);
	s.stats.shots += 1;
	let landed = false;
	let kills = 0;
	const dead = /* @__PURE__ */ new Set();
	for (const { e, t } of hits) {
		const hitPos = {
			x: lerp(origin.x, end.x, t),
			y: lerp(origin.y, end.y, t)
		};
		if (e.kind === "breacher" && e.shield) {
			const facing = fromAngle(e.facing);
			if (dot(facing, scale(dir, -1)) > SHIELD_COS) {
				s.events.push({
					type: "deflect",
					pos: hitPos,
					angle: p.aim
				});
				end = hitPos;
				break;
			}
		}
		const crit = e.kind === "breacher" && e.exposed > 0;
		e.hp -= crit ? 2 : 1;
		e.hitFlash = .08;
		landed = true;
		s.events.push({
			type: "hit",
			pos: hitPos,
			angle: p.aim,
			crit
		});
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
		s.events.push({
			type: "multikill",
			pos: { ...end },
			count: kills
		});
	}
	s.traces.push({
		a: origin,
		b: end,
		ttl: .14,
		pierce
	});
	s.events.push({
		type: "shot",
		a: { ...origin },
		b: { ...end },
		pierce
	});
	p.recoil = 1;
	p.vel.x -= dir.x * 70;
	p.vel.y -= dir.y * 70;
	p.fireCd = p.overdrive > 0 ? TUNING.fireIntervalOverdrive : TUNING.fireInterval;
}
function deploySmoke(s, aim) {
	const p = s.player;
	const off = sub(aim, p.pos);
	const target = Math.hypot(off.x, off.y) > TUNING.smokeMaxThrow ? add(p.pos, scale(norm(off), TUNING.smokeMaxThrow)) : { ...aim };
	target.x = clamp(target.x, 20, WORLD.w - 20);
	target.y = clamp(target.y, 20, WORLD.h - 20);
	s.smokes.push({
		id: s.nextId++,
		pos: target,
		r: TUNING.smokeRadius,
		ttl: TUNING.smokeDuration,
		maxTtl: TUNING.smokeDuration
	});
	p.smokeCd = TUNING.smokeCooldown;
	s.events.push({
		type: "smoke",
		pos: { ...target },
		r: TUNING.smokeRadius
	});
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
		if (!(d < 44 || Math.abs(angleDiff(p.aim, Math.atan2(to.y, to.x))) <= TUNING.flashHalfAngle) || !wallsClear(p.pos, e.pos)) continue;
		affected += 1;
		e.stun = TUNING.flashStun;
		s.events.push({
			type: "stun",
			pos: { ...e.pos }
		});
		if (e.kind === "jammer" && e.channeling) {
			e.channeling = false;
			e.channelDelay = .8;
			s.stats.jammersCancelled += 1;
			s.score += TUNING.jamCutBonus;
			s.events.push({
				type: "jamCancel",
				pos: { ...e.pos },
				points: TUNING.jamCutBonus
			});
		}
		if (e.kind === "breacher") {
			if (e.shield) {
				e.shield = false;
				s.stats.breachersCracked += 1;
				s.events.push({
					type: "crack",
					pos: { ...e.pos },
					angle: p.aim
				});
				recordCrack(s);
			}
			e.exposed = TUNING.exposeDuration;
		}
		if (e.kind === "sniper") {
			e.lock = 0;
			e.lockTarget = null;
			e.sniperCd = Math.max(e.sniperCd, .6);
		}
	}
	s.pulses.push({
		pos: { ...p.pos },
		angle: p.aim,
		ttl: .35
	});
	s.events.push({
		type: "flash",
		pos: { ...p.pos },
		angle: p.aim,
		affected
	});
}
const LOCK_START = 1e-4;
function inSmoke(s, p) {
	for (const sm of s.smokes) if (dist(p, sm.pos) < sm.r) return true;
	return false;
}
function moveEnemy(e, goal, speed, dt) {
	e.navTimer -= dt;
	if (e.navTimer <= 0 || !e.waypoint) {
		e.waypoint = steerPoint(e.pos, goal, e.radius);
		e.navTimer = .25;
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
/** Break a sniper's lock if smoke now sits between it and its target. */
function checkLockOcclusion(s, e) {
	if (e.lockTarget === null || e.lock <= 0) return false;
	const tp = lockTargetPos(s, e);
	if (!tp) return false;
	if (smokeOccludes(e.pos, tp, s.smokes)) {
		const ms = Math.round(Math.max(0, e.lock - LOCK_START) * TUNING.sniperLockTime * 1e3);
		if (!s.clutch.lockBreak || ms < s.clutch.lockBreak.ms) s.clutch.lockBreak = {
			kind: "lockBreak",
			t: clutchTime(s),
			ms
		};
		e.lock = 0;
		e.lockTarget = null;
		e.confused = TUNING.sniperConfuse;
		e.sniperCd = .8;
		s.stats.locksBroken += 1;
		s.score += TUNING.lockBreakBonus;
		s.events.push({
			type: "lockBroken",
			pos: { ...e.pos },
			points: TUNING.lockBreakBonus
		});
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
	const clear = (tp) => lineOfSight(e.pos, tp, { smokes: s.smokes });
	if (e.lockTarget === null) {
		if (dist(e.pos, s.player.pos) < 1150 && clear(s.player.pos)) e.lockTarget = "player";
		else {
			let best = -1;
			let bd = 1e400;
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
			e.sniperCd = .3;
			return;
		}
		e.lock = LOCK_START;
		s.events.push({
			type: "lockStart",
			pos: { ...e.pos }
		});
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
		e.sniperCd = .4;
		return;
	}
	e.facing = Math.atan2(tp.y - e.pos.y, tp.x - e.pos.x);
	e.lock += dt / TUNING.sniperLockTime;
	if (e.lock >= 1) {
		const toPlayer = e.lockTarget === "player";
		s.events.push({
			type: "sniperFire",
			a: { ...e.pos },
			b: { ...tp },
			target: toPlayer ? "player" : "relay"
		});
		if (toPlayer) {
			s.player.suppressed = TUNING.suppressTime;
			s.stats.playerHits += 1;
			s.events.push({
				type: "playerHit",
				pos: { ...s.player.pos }
			});
			breakCombo(s);
		} else if (typeof e.lockTarget === "number") damageRelay(s, e.lockTarget, RELAY_DAMAGE.sniperShot);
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
			e.vel.x *= .85;
			e.vel.y *= .85;
			continue;
		}
		const slow = inSmoke(s, e.pos) ? .5 : 1;
		const relay = e.targetRelay >= 0 ? s.relays[e.targetRelay] : null;
		switch (e.kind) {
			case "rusher":
			case "breacher":
				if (!relay) break;
				moveEnemy(e, relay.pos, e.speed * slow, dt);
				if (dist(e.pos, relay.pos) < 26 + e.radius) {
					damageRelay(s, e.targetRelay, e.kind === "rusher" ? RELAY_DAMAGE.rusher : RELAY_DAMAGE.breacher);
					removed.add(e.id);
				}
				break;
			case "jammer":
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
			case "sniper": updateSniper(s, e, dt);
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
		s.events.push({
			type: "act",
			act
		});
		if (act !== 1) s.actBanner = {
			act,
			label: ACT_STINGERS[act],
			ttl: TUNING.actBannerSeconds
		};
	}
	const remaining = s.config.duration - s.t;
	if (remaining <= 10 && remaining > 0) {
		const beat = remaining <= 4 ? Math.floor(s.t * 2) : Math.floor(s.t);
		if (beat !== s.lastBeat) {
			s.lastBeat = beat;
			s.events.push({
				type: "heartbeat",
				intensity: 1 - remaining / 10
			});
		}
	}
	while (s.scheduleIdx < s.schedule.length && s.schedule[s.scheduleIdx].t <= s.t) {
		spawnScheduled(s, s.schedule[s.scheduleIdx]);
		s.scheduleIdx += 1;
	}
	while (s.coreIdx < s.coreTimes.length && s.coreTimes[s.coreIdx] <= s.t) {
		const pos = { ...CORE_POINTS[Math.floor(nextRandom(s) * CORE_POINTS.length)] };
		s.cores.push({
			pos,
			ttl: TUNING.coreTtl
		});
		s.events.push({
			type: "coreSpawn",
			pos: { ...pos }
		});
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
	if (smoke && s.player.smokeCd <= 0) deploySmoke(s, {
		x: input.aimX,
		y: input.aimY
	});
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
			s.events.push({
				type: "core",
				pos: { ...c.pos },
				angle: p.aim
			});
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
/** Keep fixed-step precision without accumulated float noise at whole seconds. */
const clutchTime = (s) => Math.round(Math.min(s.t, s.config.duration) * 1e9) / 1e9;
function recordOverdrive(s) {
	if (!s.clutch.overdrive || s.combo > s.clutch.overdrive.combo) s.clutch.overdrive = {
		kind: "overdrive",
		t: clutchTime(s),
		combo: s.combo
	};
}
function recordCrack(s) {
	const t = clutchTime(s);
	const prev = s.clutch.lastCrack;
	const count = prev && t - prev.t <= 3 + 1e-9 ? prev.count + 1 : 1;
	const crack = {
		kind: "shieldCrack",
		t,
		count
	};
	s.clutch.lastCrack = crack;
	if (!s.clutch.shieldCrack || count > s.clutch.shieldCrack.count) s.clutch.shieldCrack = crack;
}
/** A streak takes priority over a clean finish, then a single crack fills an open slot. */
function peakHighlights(s, perfectHold) {
	const { overdrive, lockBreak, shieldCrack } = s.clutch;
	const peaks = [];
	if (overdrive) peaks.push(overdrive);
	if (lockBreak) peaks.push(lockBreak);
	if (shieldCrack && shieldCrack.count > 1) peaks.push(shieldCrack);
	if (perfectHold) peaks.push({
		kind: "zeroBreach",
		t: clutchTime(s)
	});
	if (shieldCrack?.count === 1) peaks.push(shieldCrack);
	return peaks.slice(0, 3);
}
/** Engine events that become tick marks on the Match Telemetry sparkline. */
const TELEMETRY_EVENTS = {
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
/** 1 Hz trace: collects this tick's tactical events and samples on every whole second. */
function recordTelemetry(s) {
	for (const ev of s.events) {
		const kind = TELEMETRY_EVENTS[ev.type];
		if (kind) s.telemetryPending.push(kind);
	}
	if (s.multiplier > s.telemetryPeakMult) s.telemetryPeakMult = s.multiplier;
	const next = s.telemetry.length;
	if (next <= Math.ceil(s.config.duration) && s.t >= next - 1e-6) pushSample(s, next);
}
const POSE_EVENTS = {
	shot: POSE_ACTION.shot,
	smoke: POSE_ACTION.smoke,
	flash: POSE_ACTION.flash
};
/** 10 Hz flight trace: sample k at t = k / 10, tagged with what the drone did since sample k − 1. */
function recordPose(s) {
	for (const ev of s.events) {
		const action = POSE_EVENTS[ev.type];
		if (action && action > s.posePending) s.posePending = action;
	}
	const next = s.pose.length;
	if (next < 601 && s.t >= next / 10 - 1e-6) {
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
	s.result = {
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
		stats: {
			...s.stats,
			killsByKind: { ...s.stats.killsByKind }
		},
		seedLabel: s.config.seedLabel,
		mode: s.config.mode,
		timeline: s.telemetry.map((x) => ({
			...x,
			events: [...x.events]
		})),
		highlights: peakHighlights(s, perfectHold)
	};
	s.events.push({
		type: "end",
		survived
	});
}
/** Run a whole match headlessly with an input policy. */
function simulate(config, policy, opts = {}, maxFrames = 4500) {
	const s = createGame(config, opts);
	for (let i = 0; i < maxFrames && s.phase === "playing"; i++) step(s, policy(s));
	return s;
}
/** Cover search rings, nearest first; with 30° steps the choice is deterministic. */
const DODGE_RADII = [
	60,
	110,
	170,
	230
];
/** Seconds the autopilot holds each relay while nothing is attacking. */
const PATROL_LEG = 3;
/** A point the drone can fly straight to that puts a cover wall between it and `threat`, or null. */
function coverPoint(from, threat, margin = TUNING.playerRadius) {
	for (const r of DODGE_RADII) for (let k = 0; k < 12; k++) {
		const a = k / 12 * Math.PI * 2;
		const c = {
			x: from.x + Math.cos(a) * r,
			y: from.y + Math.sin(a) * r
		};
		if (c.x < margin || c.y < margin || c.x > WORLD.w - margin || c.y > WORLD.h - margin) continue;
		if (wallsClear(from, c) && !wallsClear(threat, c)) return c;
	}
	return null;
}
/**
* Deterministic Attract Mode autopilot. A pure function of state, so a demo
* loop replays identically and can be asserted on in tests. It smokes or ducks
* sniper locks, flashes shields and tethers, chains kills, and rotates between
* the relays when they are quiet.
*/
function botInput(s) {
	const p = s.player;
	const input = {
		...idleInput(),
		aimX: p.pos.x + Math.cos(p.aim) * 100,
		aimY: p.pos.y + Math.sin(p.aim) * 100
	};
	const visible = s.enemies.filter((e) => wallsClear(p.pos, e.pos));
	const locking = s.enemies.filter((e) => e.kind === "sniper" && e.lockTarget === "player" && e.lock > .3).sort((a, b) => b.lock - a.lock)[0];
	if (locking && p.smokeCd <= 0) {
		const toward = norm(sub(locking.pos, p.pos));
		const at = add(p.pos, scale(toward, 70));
		return {
			...input,
			aimX: at.x,
			aimY: at.y,
			smoke: true
		};
	}
	if (p.flashCd <= 0) {
		const flashTarget = visible.find((e) => dist(e.pos, p.pos) < TUNING.flashRange - 20 && (e.kind === "jammer" && e.channeling || e.kind === "breacher" && e.shield));
		if (flashTarget) return {
			...input,
			aimX: flashTarget.pos.x,
			aimY: flashTarget.pos.y,
			flash: true
		};
	}
	let target = null;
	let bestScore = -1e400;
	for (const e of visible) {
		const dir = norm(sub(e.pos, p.pos));
		const shielded = e.kind === "breacher" && e.shield && dot(fromAngle(e.facing), scale(dir, -1)) > SHIELD_COS;
		const score = (e.kind === "sniper" ? e.lockTarget !== null ? 4 : 2 : e.kind === "jammer" ? e.channeling ? 3 : 1.5 : e.kind === "rusher" ? 2 : 1.5) - (shielded ? 5 : 0) + (e.targetRelay >= 0 ? 300 / (dist(e.pos, s.relays[e.targetRelay].pos) + 60) : 0) - dist(e.pos, p.pos) / 600;
		if (score > bestScore) {
			bestScore = score;
			target = e;
		}
	}
	if (target && bestScore > -2) {
		const perp = norm({
			x: -(target.pos.y - p.pos.y),
			y: target.pos.x - p.pos.x
		});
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
		let worstVal = -1e400;
		s.relays.forEach((r, i) => {
			if (r.breached) return;
			const pressure = s.enemies.filter((e) => e.targetRelay === i && e.kind !== "sniper").length * 30 + (100 - r.integrity);
			if (pressure > worstVal) {
				worstVal = pressure;
				worst = i;
			}
		});
		const live = s.relays.flatMap((r, i) => r.breached ? [] : [i]);
		if (live.length && s.enemies.every((e) => e.kind === "sniper")) worst = live[Math.floor(s.t / PATROL_LEG) % live.length];
		const r = s.relays[worst].pos;
		const sway = Math.sin(s.t * 1.3) * 70;
		goal = {
			x: r.x + sway,
			y: r.y - 70 + Math.cos(s.t * .9) * 30
		};
	}
	const way = steerPoint(p.pos, goal, p.radius);
	const d = dist(way, p.pos);
	if (d > (cover ? 4 : 14)) {
		const m = norm(sub(way, p.pos));
		const f = cover ? 1 : clamp(d / 80, .35, 1);
		input.moveX = m.x * f;
		input.moveY = m.y * f;
	}
	return input;
}
/**
* Score at each whole second, index = t. An overrun's fractional closing sample
* lands on the next whole second, and that final score holds from there.
*/
function scoreTrace(timeline) {
	const out = [];
	for (const s of timeline) {
		const t = Math.ceil(s.t - 1e-6);
		if (t < 61) out[t] = Math.max(0, Math.round(s.score));
	}
	return out;
}
/** The split at whole second `second`. A trace that ended early holds its final score. */
function splitDelta(trace, second, score, rivalLabel = "#1") {
	if (!trace?.length) return {
		status: "no-trace",
		delta: 0,
		text: "RANK PACE"
	};
	const at = Math.max(0, Math.min(trace.length - 1, Math.floor(second + 1e-6)));
	const delta = Math.round(score) - trace[at];
	return {
		status: delta > 0 ? "ahead" : delta < 0 ? "behind" : "tied",
		delta,
		text: `${delta > 0 ? "+" : delta < 0 ? "−" : "±"}${formatPoints(Math.abs(delta))} vs ${rivalLabel}`
	};
}
/** base64url, so a stored flight is plain JSON with nothing to escape. */
const DIGITS = "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_";
/** Format tag at the head of a stored flight. */
const POSE_TAG = "1.";
const POSE_SHAPE = /^1\.(?:[A-Za-z0-9_-]{4})+$/;
/** Longest stored flight: the tag, then 4 characters for each of 601 samples. */
const POSE_CHARS_MAX = 2406;
/** Quantisation: x in 9 bits (2.5 px steps), y in 8 (2.8 px), aim in 5 (11.25°). */
const X_STEPS = 511;
const Y_STEPS = 255;
const AIM_STEPS = 32;
/** Pack a flight into one string, 24 bits a sample: x 9, y 8, aim 5, action 2. A 60 s run is 2.4 KB. */
function encodePose(samples) {
	let out = POSE_TAG;
	for (const p of samples.slice(0, 601)) {
		const x = Math.round(clamp(p.x / WORLD.w, 0, 1) * X_STEPS);
		const y = Math.round(clamp(p.y / WORLD.h, 0, 1) * Y_STEPS);
		const turns = p.aim / (2 * Math.PI);
		const aim = Math.round((turns - Math.floor(turns)) * AIM_STEPS) % AIM_STEPS;
		const bits = x << 15 | y << 7 | aim << 2 | p.action;
		out += DIGITS[bits >> 18] + DIGITS[bits >> 12 & 63] + DIGITS[bits >> 6 & 63] + DIGITS[bits & 63];
	}
	return out;
}
/** Stored flights are untrusted: the format tag and 1..601 whole base64url samples, or nothing. */
function sanitizePose(raw) {
	return typeof raw === "string" && raw.length <= POSE_CHARS_MAX && POSE_SHAPE.test(raw) ? raw : void 0;
}
/** Unpack a stored flight; empty if it fails validation. Every 24-bit group lands inside the arena. */
function decodePose(raw) {
	const pose = sanitizePose(raw);
	if (!pose) return [];
	const out = [];
	for (let i = 2; i < pose.length; i += 4) {
		let bits = 0;
		for (let j = 0; j < 4; j++) bits = bits << 6 | DIGITS.indexOf(pose[i + j]);
		out.push({
			x: (bits >> 15) / X_STEPS * WORLD.w,
			y: (bits >> 7 & 255) / Y_STEPS * WORLD.h,
			aim: angleDiff(0, (bits >> 2 & 31) / AIM_STEPS * 2 * Math.PI),
			action: bits & 3
		});
	}
	return out;
}
// src/game/leaderboard.ts
/** Uppercase A-Z / 0-9, exactly 3 characters. Returns null if not enough characters. */
function sanitizeTag(raw) {
	const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, "").slice(0, 3);
	return clean.length === 3 ? clean : null;
}
const DEFAULT_EVENT_LABEL = "SKY’S THE LIMIT 2026";
/**
* Booth event label from `?event=GDC+2027`: upper-case, a safe glyph set
* (letters, digits, space and ' . - # / + & :), collapsed whitespace, 24 chars.
* Empty or missing input falls back to the default label.
*/
function sanitizeEventLabel(raw) {
	return (raw ?? "").normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toUpperCase().replace(/[\u2018\u2019`]/g, "'").replace(/[^A-Z0-9 '.\-#/+&:]/g, " ").replace(/\s+/g, " ").trim().slice(0, 24).trim() || "SKY’S THE LIMIT 2026";
}
function cleanDuelTag(raw, fallback) {
	if (typeof raw !== "string") return fallback;
	const s = sanitizeTag(raw);
	return s && s.length === 3 ? s : fallback;
}
function createDuel(opts) {
	return {
		stage: "p1_live",
		mode: opts.mode,
		seed: opts.seed >>> 0,
		seedLabel: opts.seedLabel,
		p1Tag: cleanDuelTag(opts.p1Tag, "P01"),
		p2Tag: cleanDuelTag(opts.p2Tag, "P02"),
		p1: null,
		p1Ghost: null,
		p2: null
	};
}
function legFromRun(run, tag) {
	const r = run.result;
	if (!r) throw new Error("Duel leg requires a finished game state");
	return {
		tag,
		score: r.score,
		rank: r.rank,
		survived: r.survived,
		perfectHold: r.perfectHold,
		peakCombo: r.stats.peakCombo,
		accuracy: r.accuracy
	};
}
/** Record Player 1's finished run and pack their real 10 Hz flight trace as P2's ghost. */
function finishP1(duel, run, tag) {
	if (!run.result) return duel;
	const p1Tag = cleanDuelTag(tag, duel.p1Tag);
	const p1 = legFromRun(run, p1Tag);
	const trace = scoreTrace(run.result.timeline);
	const pose = decodePose(encodePose(run.pose));
	const p1Ghost = {
		tag: p1Tag,
		trace,
		...pose.length ? { pose } : {}
	};
	return {
		...duel,
		stage: "handoff",
		p1Tag,
		p1,
		p1Ghost,
		p2: null
	};
}
/** Transition from P1 handoff into P2 live play on the exact same seed. */
function startP2(duel) {
	if (duel.stage !== "handoff" || !duel.p1) return duel;
	return {
		...duel,
		stage: "p2_live"
	};
}
/** Record Player 2's finished run and decide the duel. */
function finishP2(duel, run, tag) {
	if (!run.result || !duel.p1) return duel;
	const p2Tag = cleanDuelTag(tag, duel.p2Tag);
	const p2 = legFromRun(run, p2Tag);
	return {
		...duel,
		stage: "decided",
		p2Tag,
		p2
	};
}
/** Final winner and margin once both players have finished. */
function duelVerdict(duel) {
	if (!duel.p1 || !duel.p2) return null;
	const diff = duel.p2.score - duel.p1.score;
	const margin = Math.abs(diff);
	if (diff > 0) return {
		winner: "p2",
		margin,
		headline: `${duel.p2Tag} TAKES THE DUEL`,
		detail: `+${formatPoints(margin)} OVER ${duel.p1Tag} · SAME SEED`
	};
	if (diff < 0) return {
		winner: "p1",
		margin,
		headline: `${duel.p1Tag} HOLDS THE CROWN`,
		detail: `+${formatPoints(margin)} OVER ${duel.p2Tag} · SAME SEED`
	};
	return {
		winner: "tie",
		margin: 0,
		headline: "DEAD HEAT · EXACT TIE",
		detail: `${formatPoints(duel.p1.score)} EACH · SAME SEED`
	};
}
function toDuelBroadcast(duel) {
	if (!duel) return null;
	const verdict = duel.stage === "decided" ? duelVerdict(duel) : null;
	return {
		stage: duel.stage,
		p1Tag: duel.p1Tag,
		p1Score: duel.p1?.score ?? null,
		p1Rank: duel.p1?.rank ?? null,
		p2Tag: duel.p2Tag,
		p2Score: duel.p2?.score ?? null,
		p2Rank: duel.p2?.rank ?? null,
		winner: verdict?.winner ?? null,
		margin: verdict?.margin ?? 0
	};
}
// src/game/cup.ts
/** The four-fan booth bracket. Time is supplied by the caller at the broadcast boundary. */
const DEFAULT_CUP_TAGS = [
	"KAI",
	"ZOE",
	"MKO",
	"RIN"
];
const CUP_MATCH_IDS = [
	"sf1",
	"sf2",
	"final"
];
const LABELS = {
	sf1: "SF1",
	sf2: "SF2",
	final: "GRAND FINAL"
};
const isScore = (v) => typeof v === "number" && Number.isSafeInteger(v) && v >= 0;
function emptyMatch(id, p1Tag, p2Tag) {
	return {
		id,
		label: LABELS[id],
		p1Tag,
		p2Tag,
		p1Score: null,
		p2Score: null,
		winnerTag: null,
		status: p1Tag && p2Tag ? "ready" : "waiting"
	};
}
/** Seed two semifinals and an empty Grand Final. */
function createBoothCup(tags, seed, updatedAt = 0) {
	const seeds = DEFAULT_CUP_TAGS.map((fallback, i) => cleanDuelTag(tags[i], fallback));
	return {
		seed: sanitizeSeedCode(seed) ?? "GDC-CUP",
		seeds,
		matches: {
			sf1: emptyMatch("sf1", seeds[0], seeds[1]),
			sf2: emptyMatch("sf2", seeds[2], seeds[3]),
			final: emptyMatch("final", null, null)
		},
		activeMatchId: null,
		championTag: null,
		updatedAt
	};
}
/** Only one match can occupy the kiosk. A live match can be relaunched after an interrupted duel. */
function launchCupMatch(cup, matchId, now = 0) {
	const match = cup.matches[matchId];
	if (!match.p1Tag || !match.p2Tag || match.status !== "ready" && match.status !== "live") return cup;
	if (cup.activeMatchId && cup.activeMatchId !== matchId) return cup;
	return {
		...cup,
		matches: {
			...cup.matches,
			[matchId]: {
				...match,
				status: "live"
			}
		},
		activeMatchId: matchId,
		updatedAt: Math.max(cup.updatedAt + 1, now)
	};
}
/** Resolve a match once, awarding exact ties to P1 and feeding semifinal winners to their final slots. */
function recordCupResult(cup, matchId, p1Score, p2Score, now = 0) {
	const match = cup.matches[matchId];
	if (!match.p1Tag || !match.p2Tag || match.status !== "ready" && match.status !== "live") return cup;
	if (cup.activeMatchId && cup.activeMatchId !== matchId || !isScore(p1Score) || !isScore(p2Score)) return cup;
	const winnerTag = p1Score >= p2Score ? match.p1Tag : match.p2Tag;
	const matches = {
		...cup.matches,
		[matchId]: {
			...match,
			p1Score,
			p2Score,
			winnerTag,
			status: "done"
		}
	};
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
const ECC_PER_BLOCK = {
	L: [
		0,
		7,
		10,
		15,
		20,
		26,
		18,
		20,
		24,
		30,
		18,
		20,
		24,
		26,
		30,
		22,
		24,
		28,
		30,
		28,
		28,
		28,
		28,
		30,
		30,
		26,
		28,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30,
		30
	],
	M: [
		0,
		10,
		16,
		26,
		18,
		24,
		16,
		18,
		22,
		22,
		26,
		30,
		22,
		22,
		24,
		24,
		28,
		28,
		26,
		26,
		26,
		26,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28,
		28
	]
};
const BLOCKS = {
	L: [
		0,
		1,
		1,
		1,
		1,
		1,
		2,
		2,
		2,
		2,
		4,
		4,
		4,
		4,
		4,
		6,
		6,
		6,
		6,
		7,
		8,
		8,
		9,
		9,
		10,
		12,
		12,
		12,
		13,
		14,
		15,
		16,
		17,
		18,
		19,
		19,
		20,
		21,
		22,
		24,
		25
	],
	M: [
		0,
		1,
		1,
		1,
		2,
		2,
		4,
		4,
		4,
		5,
		5,
		5,
		8,
		9,
		9,
		10,
		10,
		11,
		13,
		14,
		16,
		17,
		17,
		18,
		20,
		21,
		23,
		25,
		26,
		28,
		29,
		31,
		33,
		35,
		37,
		38,
		40,
		43,
		45,
		47,
		49
	]
};
/** The two format-information bits of each level. */
const ECC_BITS = {
	L: 1,
	M: 0
};
/** Data mask conditions 0..7 for column x, row y. */
const MASKS = [
	(x, y) => (x + y) % 2 === 0,
	(_x, y) => y % 2 === 0,
	(x) => x % 3 === 0,
	(x, y) => (x + y) % 3 === 0,
	(x, y) => (Math.floor(x / 3) + Math.floor(y / 2)) % 2 === 0,
	(x, y) => x * y % 2 + x * y % 3 === 0,
	(x, y) => (x * y % 2 + x * y % 3) % 2 === 0,
	(x, y) => ((x + y) % 2 + x * y % 3) % 2 === 0
];
/** Modules left for data and ECC once the function patterns are placed, remainder bits included. */
function rawModules(v) {
	let n = (16 * v + 128) * v + 64;
	if (v >= 2) {
		const a = Math.floor(v / 7) + 2;
		n -= (25 * a - 10) * a - 55;
		if (v >= 7) n -= 36;
	}
	return n;
}
const dataCodewords = (v, ecc) => Math.floor(rawModules(v) / 8) - ECC_PER_BLOCK[ecc][v] * BLOCKS[ecc][v];
/** Alignment pattern centre coordinates of a version (ISO/IEC 18004 Annex E). */
function alignmentPositions(v) {
	if (v === 1) return [];
	const count = Math.floor(v / 7) + 2;
	const size = 17 + 4 * v;
	const step = v === 32 ? 26 : Math.ceil((size - 13) / (2 * count - 2)) * 2;
	const out = [6];
	for (let p = size - 7; out.length < count; p -= step) out.splice(1, 0, p);
	return out;
}
/** GF(256) product modulo x⁸ + x⁴ + x³ + x² + 1 (0x11D). */
function gfMul(a, b) {
	let z = 0;
	for (let i = 7; i >= 0; i--) {
		z = z << 1 ^ (z >>> 7) * 285;
		z ^= (b >>> i & 1) * a;
	}
	return z;
}
/** Reed-Solomon error correction codewords: data · x^degree mod ∏(x − αⁱ), i = 0..degree−1. */
function reedSolomon(data, degree) {
	const gen = new Array(degree).fill(0);
	gen[degree - 1] = 1;
	for (let i = 0, root = 1; i < degree; i++, root = gfMul(root, 2)) for (let j = 0; j < degree; j++) gen[j] = gfMul(gen[j], root) ^ (gen[j + 1] ?? 0);
	const rem = new Array(degree).fill(0);
	for (let k = 0; k < data.length; k++) {
		const factor = data[k] ^ rem.shift();
		rem.push(0);
		for (let j = 0; j < degree; j++) rem[j] ^= gfMul(gen[j], factor);
	}
	return rem;
}
/** Mode indicator, byte count, bytes, terminator and 0xEC / 0x11 padding, as data codewords. */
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
	for (let pad = 236; bits.length < capacity; pad ^= 253) push(pad, 8);
	return Array.from({ length: capacity / 8 }, (_, i) => bits.slice(i * 8, i * 8 + 8).reduce((n, b) => n << 1 | b, 0));
}
/** Split into blocks, add each block's ECC and interleave column by column. */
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
/** The 15-bit format word (level + mask, BCH protected), drawn twice, plus the dark module. */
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
/** Timing, finder, alignment and version patterns. `fixed` marks every module data must skip. */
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
	for (const [cx, cy] of [
		[3, 3],
		[size - 4, 3],
		[3, size - 4]
	]) for (let dy = -4; dy <= 4; dy++) for (let dx = -4; dx <= 4; dx++) {
		const ring = Math.max(Math.abs(dx), Math.abs(dy));
		const x = cx + dx;
		const y = cy + dy;
		if (x >= 0 && x < size && y >= 0 && y < size) plot(x, y, ring !== 2 && ring !== 4);
	}
	const centres = alignmentPositions(v);
	const last = centres.length - 1;
	centres.forEach((cx, i) => centres.forEach((cy, j) => {
		if (i === 0 && (j === 0 || j === last) || i === last && j === 0) return;
		for (let dy = -2; dy <= 2; dy++) for (let dx = -2; dx <= 2; dx++) plot(cx + dx, cy + dy, Math.max(Math.abs(dx), Math.abs(dy)) !== 1);
	}));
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
	return {
		size,
		modules,
		fixed,
		plot
	};
}
/** The four penalty rules: long runs, 2×2 blocks, finder look-alikes and dark/light imbalance. */
function penalty(m, n) {
	let score = 0;
	for (let axis = 0; axis < 2; axis++) for (let line = 0; line < n; line++) {
		const at = (i) => axis === 0 ? m[line * n + i] : m[i * n + line];
		const light = (from, to) => {
			for (let i = Math.max(0, from); i < Math.min(n, to); i++) if (at(i)) return false;
			return true;
		};
		for (let i = 1, run = 1; i <= n; i++) if (i < n && at(i) === at(i - 1)) run++;
		else {
			if (run >= 5) score += run - 2;
			run = 1;
		}
		for (let i = 0; i + 7 <= n; i++) if (at(i) && !at(i + 1) && at(i + 2) && at(i + 3) && at(i + 4) && !at(i + 5) && at(i + 6) && (light(i - 4, i) || light(i + 7, i + 11))) score += 40;
	}
	let dark = 0;
	for (let y = 0; y < n; y++) for (let x = 0; x < n; x++) {
		const c = m[y * n + x];
		dark += c;
		if (x && y && c === m[y * n + x - 1] && c === m[(y - 1) * n + x] && c === m[(y - 1) * n + x - 1]) score += 3;
	}
	return score + Math.floor(Math.abs(dark * 20 - n * n * 10) / (n * n)) * 10;
}
/**
* Encode `text` in the smallest version that holds it. Without `forceMask` the
* mask with the lowest penalty wins. Returns null when even version 40 is too small.
*/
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
		for (let y = 0; y < size; y++) for (let x = 0; x < size; x++) if (!fixed[y * size + x] && MASKS[mask](x, y)) out[y * size + x] ^= 1;
		drawFormat((x, y, dark) => out[y * size + x] = dark ? 1 : 0, size, ecc, mask);
		const score = penalty(out, size);
		if (!best || score < best.score) best = {
			mask,
			modules: out,
			score
		};
	}
	return best && {
		version,
		ecc,
		mask: best.mask,
		size,
		modules: best.modules
	};
}
// src/game/renderer.ts
const PALETTE = {
	carbon: "#0A0D12",
	floor: "#10151E",
	chalk: "#F2F4F8",
	blue: "#00AEEF",
	crimson: "#FF3B4E",
	amber: "#F5A623",
	mint: "#18D49E",
	wall: "#182030"
};
/** The Okabe-Ito colorblind-safe hues (Color Universal Design). */
const OKABE_ITO = {
	orange: "#E69F00",
	skyBlue: "#56B4E9",
	bluishGreen: "#009E73",
	yellow: "#F0E442",
	blue: "#0072B2",
	vermillion: "#D55E00",
	reddishPurple: "#CC79A7"
};
({ ...PALETTE }), OKABE_ITO.skyBlue, OKABE_ITO.skyBlue, OKABE_ITO.vermillion, OKABE_ITO.yellow;
// src/game/matchCard.ts
/**
* Broadcast Match Result Card: the 1200×675 (16:9) tournament card exported
* from the Match Report. Three layers, so the first two are testable without a
* canvas: `buildMatchCard` (data), `layoutMatchCard` (geometry and fitted text
* boxes) and `paintMatchCard` (2D context drawing).
*/
const formatScore = (n) => Math.max(0, Math.round(n)).toString().padStart(6, "0");
const headlineFor = (r) => r.survived ? r.perfectHold ? "ZERO-BREACH PERFECT HOLD" : "RELAYS HELD // CLUTCH SURVIVED" : "RELAY NETWORK OVERRUN";
function matchSpark(timeline, duration = 60) {
	const X = (t) => Math.max(0, Math.min(1, t / duration));
	const top = Math.max(1, ...timeline.map((s) => s.score));
	const peakThreat = Math.max(0, ...timeline.map((s) => s.threat));
	const parries = [];
	const breaches = [];
	for (let i = 1; i < timeline.length; i++) {
		const mid = (X(timeline[i - 1].t) + X(timeline[i].t)) / 2;
		if (timeline[i].events.includes("breach")) breaches.push(mid);
		if (timeline[i].events.some((e) => e !== "breach")) parries.push(mid);
	}
	return {
		score: timeline.map((s) => ({
			x: X(s.t),
			y: s.score / top
		})),
		threat: timeline.slice(1).map((s, i) => ({
			x0: X(timeline[i].t),
			x1: X(s.t),
			y: peakThreat ? s.threat / peakThreat : 0
		})),
		parries,
		breaches,
		peakThreat
	};
}
function buildMatchCard(r, o) {
	const st = r.stats;
	const { duel, cup, ...options } = o;
	const verdict = duel?.stage === "decided" ? duelVerdict(duel) : null;
	let duelStamp = null;
	if (duel && verdict) {
		const { winner, margin } = verdict;
		const sides = winner === "p2" ? [`P2 ${duel.p2Tag}`, `P1 ${duel.p1Tag}`] : [`P1 ${duel.p1Tag}`, `P2 ${duel.p2Tag}`];
		let stamp;
		if (cup?.championTag) stamp = winner === "tie" ? `GDC MINI-CUP CHAMPION · ${cup.championTag} · TIEBREAK P1 · SAME SEED` : `GDC MINI-CUP CHAMPION · ${cup.championTag} · +${formatPoints(margin)} FINAL · SAME SEED`;
		else if (cup) stamp = winner === "tie" ? `GDC MINI-CUP ${cup.matchLabel} · ${duel.p1Tag} ADVANCES (TIE) · SAME SEED` : `GDC MINI-CUP ${cup.matchLabel} WINNER · ${sides[0]} · +${formatPoints(margin)} OVER ${sides[1]} · SAME SEED`;
		else stamp = winner === "tie" ? `2P BOOTH DUEL TIE · ${sides.join(" / ")} · ${verdict.detail}` : `2P BOOTH DUEL WINNER · ${sides[0]} · +${formatPoints(margin)} OVER ${sides[1]} · SAME SEED`;
		duelStamp = {
			winner,
			margin,
			stamp
		};
	}
	return {
		...options,
		tag: o.tag || "---",
		duel: duelStamp,
		seed: r.seedLabel,
		mode: MODE_NAMES[r.mode],
		score: formatScore(r.score),
		points: formatPoints(r.score),
		rank: r.rank,
		headline: headlineFor(r),
		peakAct: actAt(r.timeSurvived + 1e-6),
		relaysHeld: r.relaysHeld,
		precision: {
			value: `${Math.round(r.accuracy * 100)}%`,
			detail: `${st.hits} OF ${st.shots} RAILSHOTS LANDED`
		},
		parry: {
			value: String(st.locksBroken + st.breachersCracked + st.jammersCancelled),
			detail: `${st.locksBroken} SMOKE · ${st.breachersCracked} CRACK · ${st.jammersCancelled} JAM CUT`
		},
		chain: {
			value: `×${st.peakCombo}`,
			detail: `×${comboMultiplier(st.peakCombo)} MULTIPLIER · ${st.multiKills} MULTI-KILLS`
		},
		footline: `RELAYS HELD ${r.relaysHeld}/3  ·  HOSTILES DOWN ${st.kills}  ·  TIME ${r.timeSurvived.toFixed(1)}s`,
		spark: matchSpark(r.timeline)
	};
}
// src/game/boothSync.ts
/**
* Live overtake detector for the Overhead Crowd Wall: fires once a live player surpasses
* either the #1 booth leader (solo) or Player 1's posted score (2P Duel P2 run).
*/
function crownStatus(s) {
	if (s.screen !== "playing") return null;
	if (s.duel?.stage === "p2_live" && s.duel.p1Score !== null && s.duel.p1Score > 0) {
		if (s.score > s.duel.p1Score) {
			const margin = s.score - s.duel.p1Score;
			return {
				broken: true,
				margin,
				holder: s.duel.p1Tag,
				label: `LEAD TAKEN · +${formatPoints(margin)} OVER ${s.duel.p1Tag}`
			};
		}
		return null;
	}
	const top = s.ladder[0];
	if (top && top.score > 0 && s.score > top.score) {
		const margin = s.score - top.score;
		return {
			broken: true,
			margin,
			holder: top.tag,
			label: `NEW BOOTH RECORD · +${formatPoints(margin)} OVER ${top.tag}`
		};
	}
	return null;
}
// src/game/telemetry.ts
/** Totals per event kind across the trace (for legends and the card). */
function eventTotals(samples) {
	const out = {
		lockBreak: 0,
		shieldCrack: 0,
		jamCut: 0,
		breach: 0
	};
	for (const s of samples) for (const e of s.events) out[e] += 1;
	return out;
}
// src/mcp/server.ts
/**
* Zero-dependency JSON-RPC 2.0 stdio MCP Server for SKYLINE 9 // RELAY OVERRIDE.
* Junie can rehearse the booth, duels and cups and audit real match telemetry
* in WebStorm / Rider without a browser or a running kiosk.
*/
const isRecord = (v) => typeof v === "object" && v !== null && !Array.isArray(v);
/**
* A fan stand-in for the headless bracket: the booth autopilot with a
* tag-seeded trigger discipline (it holds fire for 15–40% of every 1.5–3 s
* window), so different tags post different, fully deterministic scores.
*/
function fanPilot(tag) {
	const h = hashString(`SKYLINE9::FAN::${tag}`);
	const period = 1.5 + h % 7 * .25;
	const hold = period * (.15 + (h >>> 3) % 6 * .05);
	return (s) => {
		const input = botInput(s);
		if (s.t % period < hold) input.fire = false;
		return input;
	};
}
/** Play every leg of a 4-fan cup through the real engine and the real bracket state machine. */
function simulateCup(tags, seed) {
	let cup = createBoothCup(tags, seed, 1e3);
	const parsed = challengeSeed(cup.seed);
	const config = makeConfig({
		mode: "challenge",
		seed: parsed.seed,
		seedLabel: parsed.code
	});
	const scores = /* @__PURE__ */ new Map();
	const scoreOf = (tag) => {
		if (!scores.has(tag)) scores.set(tag, simulate(config, fanPilot(tag)).result?.score ?? 0);
		return scores.get(tag);
	};
	for (const id of CUP_MATCH_IDS) {
		const { p1Tag, p2Tag } = cup.matches[id];
		if (!p1Tag || !p2Tag) throw new Error(`${id} has no pairing`);
		const at = cup.updatedAt;
		cup = recordCupResult(launchCupMatch(cup, id, at + 1), id, scoreOf(p1Tag), scoreOf(p2Tag), at + 2);
	}
	return cup;
}
const DEFAULT_SEED = "C9-GDC27";
const P1 = "C9A";
const P2 = "C9B";
function challengeConfig(raw) {
	const { seed, code } = challengeSeed(typeof raw === "string" ? raw : null) ?? challengeSeed(DEFAULT_SEED);
	return {
		mode: "challenge",
		seed,
		seedLabel: code
	};
}
function simulateDuel(args) {
	const challenge = challengeConfig(args.seed);
	const config = makeConfig(challenge);
	const duel = createDuel({
		...challenge,
		p1Tag: cleanDuelTag(args.p1Tag, P1),
		p2Tag: cleanDuelTag(args.p2Tag, P2)
	});
	const live = startP2(finishP1(duel, simulate(config, fanPilot(duel.p1Tag))));
	if (!live.p1Ghost || !live.p1) throw new Error("Missing P1 ghost at handoff.");
	const broadcast = toDuelBroadcast(live);
	const pilot = fanPilot(live.p2Tag);
	let crownBannerTriggered = false;
	const run = simulate(config, (s) => {
		crownBannerTriggered ||= !!crownStatus({
			screen: "playing",
			duel: broadcast,
			score: s.score,
			ladder: []
		});
		return pilot(s);
	});
	if (!run.result) throw new Error("Missing P2 result.");
	const decided = finishP2(live, run);
	const verdict = buildMatchCard(run.result, {
		duel: decided,
		tag: decided.p2Tag,
		replay: challenge.seedLabel,
		event: DEFAULT_EVENT_LABEL,
		date: "",
		link: ""
	}).duel;
	if (!verdict) throw new Error("Missing duel verdict.");
	const { trace } = live.p1Ghost;
	const firstLead = scoreTrace(run.result.timeline).findIndex((score, t) => splitDelta(trace, t, score).status === "ahead");
	return {
		seed: challenge.seedLabel,
		numericSeed: challenge.seed,
		p1Tag: live.p1Tag,
		p2Tag: live.p2Tag,
		p1Score: live.p1.score,
		p2Score: run.result.score,
		winnerTag: verdict.winner === "tie" ? null : verdict.winner === "p1" ? live.p1Tag : live.p2Tag,
		margin: verdict.margin,
		overtakeTimeSec: firstLead < 0 ? null : firstLead,
		crownBannerTriggered,
		souvenirVerdict: verdict.stamp
	};
}
/** Audit seconds ending in each act. The t=0 baseline carries no elapsed time. */
function auditTelemetry(result) {
	const { timeline, stats } = result;
	const acts = [
		[0, 20],
		[20, 45],
		[45, 60]
	].map(([startSec, endSec], i) => {
		const samples = timeline.filter((s) => s.t > startSec && s.t <= endSec);
		return {
			act: i + 1,
			startSec,
			endSec,
			sampleCount: samples.length,
			minRelay: samples.length ? Math.min(...samples.map((s) => s.minRelay)) : null,
			meanRelay: samples.length ? Number((samples.reduce((sum, s) => sum + s.avgRelay, 0) / samples.length).toFixed(2)) : null
		};
	});
	const { lockBreak, shieldCrack, jamCut, breach } = eventTotals(timeline);
	const complete = timeline.length === 61 && timeline.every((s, t) => s.t === t);
	const consistent = lockBreak === stats.locksBroken && shieldCrack === stats.breachersCracked && jamCut === stats.jammersCancelled && breach === stats.breaches;
	return {
		seed: result.seedLabel,
		score: result.score,
		acts,
		peakCombo: stats.peakCombo,
		overdriveCount: stats.coresGrabbed,
		parries: lockBreak + shieldCrack + jamCut,
		lockBreaks: lockBreak,
		flashCracks: shieldCrack,
		jamCuts: jamCut,
		breaches: breach,
		highlights: result.highlights,
		balanceVerdict: complete && consistent && result.survived && breach === 0 ? "TOURNAMENT_READY" : "REVIEW_REQUIRED"
	};
}
const PROTOCOL_VERSION = "2024-11-05";
const SERVER_INFO = {
	name: "skyline9-mcp",
	version: "3.12.0"
};
const TOOLS = [
	{
		name: "skyline9_simulate_seed",
		description: "Run a headless deterministic 60-second autopilot match on any booth seed and return exact score, rank, relays held, accuracy, peak combo, and clutch highlights.",
		inputSchema: {
			type: "object",
			properties: { seed: {
				type: "string",
				default: "C9-GDC27",
				description: "Booth seed code, e.g. C9-GDC27."
			} },
			additionalProperties: false
		}
	},
	{
		name: "skyline9_verify_qr",
		description: "Encode a SKYLINE 9 challenge link into an ISO 18004 QR code (ECC M) and report version, module dimension, and URL integrity.",
		inputSchema: {
			type: "object",
			properties: {
				seed: {
					type: "string",
					default: "C9-GDC27"
				},
				event: {
					type: "string",
					default: "GDC 2027"
				},
				pageUrl: {
					type: "string",
					default: "https://keyrook-labs.github.io/skyline9/"
				}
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
				seed: {
					type: "string",
					default: "C9-GDC27"
				},
				tags: {
					type: "array",
					items: { type: "string" },
					minItems: 4,
					maxItems: 4
				}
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
				seed: {
					type: "string",
					default: "C9-GDC27"
				},
				event: {
					type: "string",
					default: "GDC 2027"
				}
			},
			additionalProperties: false
		}
	},
	{
		name: "skyline9_duel_simulate",
		description: "Race two tag-seeded pilots on one challenge. Report the first 1 Hz ghost lead, live crown against the posted total, and exact souvenir verdict.",
		inputSchema: {
			type: "object",
			properties: {
				seed: {
					type: "string",
					default: DEFAULT_SEED
				},
				p1Tag: {
					type: "string",
					default: P1
				},
				p2Tag: {
					type: "string",
					default: P2
				}
			},
			additionalProperties: false
		}
	},
	{
		name: "skyline9_telemetry_audit",
		description: "Audit a 60-second autopilot run for relay integrity by act, peak combo, Overdrive pickups, counters, breaches, clutch times and booth balance.",
		inputSchema: {
			type: "object",
			properties: { seed: {
				type: "string",
				default: DEFAULT_SEED
			} },
			additionalProperties: false
		}
	},
	{
		name: "skyline9_seed_ladder",
		description: "Benchmark a primary booth seed alongside additional tournament candidate seeds through the 60 Hz engine and rank them by balance, relay safety, and score.",
		inputSchema: {
			type: "object",
			properties: {
				seed: {
					type: "string",
					default: DEFAULT_SEED,
					description: "Primary booth seed code."
				},
				extraSeeds: {
					type: "array",
					items: { type: "string" },
					maxItems: 5,
					description: "Optional extra seed codes to compare against the primary seed."
				}
			},
			additionalProperties: false
		}
	},
	{
		name: "skyline9_ghost_split",
		description: "Compare a pilot run against the booth autopilot or rival pilot at 1 Hz checkpoints (10s, 20s, 30s, 45s, 60s), reporting peak lead, peak deficit, and final margin.",
		inputSchema: {
			type: "object",
			properties: {
				seed: {
					type: "string",
					default: DEFAULT_SEED
				},
				pilotTag: {
					type: "string",
					default: P1
				},
				rivalTag: {
					type: "string",
					description: "Optional second pilot tag; omit to race against the 60 Hz booth autopilot."
				}
			},
			additionalProperties: false
		}
	}
];
function executeTool(name, args = {}) {
	if (name === "skyline9_simulate_seed") {
		const parsed = challengeSeed(typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27") ?? challengeSeed("C9-GDC27");
		const { result } = simulate(makeConfig({
			mode: "challenge",
			seed: parsed.seed,
			seedLabel: parsed.code
		}), botInput);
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
		const seed = sanitizeSeedCode(typeof args.seed === "string" ? args.seed : "C9-GDC27");
		if (!seed) throw new Error("seed has no letters or digits, so the booth would not print a challenge QR for it.");
		const event = sanitizeEventLabel(typeof args.event === "string" ? args.event : "GDC 2027");
		const pageUrl = typeof args.pageUrl === "string" && args.pageUrl.trim() ? args.pageUrl.trim() : "https://keyrook-labs.github.io/skyline9/";
		const url = scanUrl(pageUrl, seed, event === "SKY’S THE LIMIT 2026" ? null : event);
		const qr = encodeQr(url, "M");
		return {
			seed,
			event,
			url,
			valid: Boolean(qr),
			version: qr?.version ?? null,
			size: qr?.size ?? null,
			moduleCount: qr ? qr.modules.length : 0
		};
	}
	if (name === "skyline9_cup_bracket") {
		const seed = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
		const cup = simulateCup(Array.isArray(args.tags) && args.tags.length === 4 ? args.tags : [
			"KAI",
			"ZOE",
			"MKO",
			"RIN"
		], seed);
		return {
			seed: cup.seed,
			seeds: cup.seeds,
			championTag: cup.championTag,
			pilots: "booth autopilot with a tag-seeded trigger discipline; 60 s engine run per leg, ties go to P1",
			matches: cup.matches
		};
	}
	if (name === "skyline9_booth_readiness") {
		const seed = typeof args.seed === "string" && args.seed.trim() ? args.seed.trim() : "C9-GDC27";
		const event = sanitizeEventLabel(typeof args.event === "string" ? args.event : "GDC 2027");
		const parsed = challengeSeed(seed) ?? challengeSeed("C9-GDC27");
		const runA = simulate(makeConfig({
			mode: "challenge",
			seed: parsed.seed,
			seedLabel: parsed.code
		}), botInput).result;
		const runB = simulate(makeConfig({
			mode: "challenge",
			seed: parsed.seed,
			seedLabel: parsed.code
		}), botInput).result;
		const determinismVerified = Boolean(runA && runB && runA.score === runB.score && runA.rank === runB.rank && runA.relaysHeld === runB.relaysHeld);
		const qr = encodeQr(challengeUrl("https://keyrook-labs.github.io/skyline9/", parsed.code, event === "SKY’S THE LIMIT 2026" ? null : event), "M");
		const cup = createBoothCup([
			"KAI",
			"ZOE",
			"MKO",
			"RIN"
		], parsed.code, 1e3);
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
	if (name === "skyline9_duel_simulate") return simulateDuel(args);
	if (name === "skyline9_telemetry_audit") {
		const config = makeConfig(challengeConfig(args.seed));
		const { result } = simulate(config, botInput);
		if (!result) throw new Error("Simulation did not produce a MatchResult.");
		return {
			numericSeed: config.seed,
			...auditTelemetry(result)
		};
	}
	if (name === "skyline9_seed_ladder") {
		const primary = challengeConfig(args.seed);
		const extras = Array.isArray(args.extraSeeds) ? args.extraSeeds.filter((s) => typeof s === "string" && s.trim().length > 0).slice(0, 5) : ["C9-BOOTH27", "RUN-00C0FFEE"];
		const entries = [.../* @__PURE__ */ new Set([primary.seedLabel, ...extras.map((raw) => challengeConfig(raw).seedLabel)])].map((code) => {
			const cfg = makeConfig(challengeConfig(code));
			const { result } = simulate(cfg, botInput);
			if (!result) throw new Error(`Simulation failed for seed ${code}.`);
			const audit = auditTelemetry(result);
			return {
				seed: result.seedLabel,
				numericSeed: cfg.seed,
				score: result.score,
				rank: result.rank,
				survived: result.survived,
				breaches: audit.breaches,
				peakCombo: audit.peakCombo,
				minAct3Relay: audit.acts[2]?.minRelay ?? null,
				balanceVerdict: audit.balanceVerdict
			};
		});
		const recommended = entries.find((e) => e.balanceVerdict === "TOURNAMENT_READY") ?? entries[0];
		return {
			seed: primary.seedLabel,
			evaluatedCount: entries.length,
			recommendedSeed: recommended.seed,
			entries
		};
	}
	if (name === "skyline9_ghost_split") {
		const challenge = challengeConfig(args.seed);
		const cfg = makeConfig(challenge);
		const pilotTag = cleanDuelTag(args.pilotTag, P1);
		const rivalTag = typeof args.rivalTag === "string" && args.rivalTag.trim() ? cleanDuelTag(args.rivalTag, P2) : null;
		const pilotRun = simulate(cfg, fanPilot(pilotTag)).result;
		const rivalRun = simulate(cfg, rivalTag ? fanPilot(rivalTag) : botInput).result;
		if (!pilotRun || !rivalRun) throw new Error("Ghost split simulation failed.");
		const pilotTrace = scoreTrace(pilotRun.timeline);
		const rivalTrace = scoreTrace(rivalRun.timeline);
		const checkpoints = [
			10,
			20,
			30,
			45,
			60
		].map((t) => {
			const split = splitDelta(rivalTrace, t, pilotTrace[t] ?? pilotRun.score);
			return {
				sec: t,
				pilotScore: pilotTrace[t] ?? pilotRun.score,
				rivalScore: rivalTrace[t] ?? rivalRun.score,
				delta: split.delta,
				status: split.status
			};
		});
		let peakLead = 0;
		let peakDeficit = 0;
		for (let t = 0; t < Math.min(pilotTrace.length, rivalTrace.length); t += 1) {
			const diff = pilotTrace[t] - rivalTrace[t];
			if (diff > peakLead) peakLead = diff;
			if (diff < peakDeficit) peakDeficit = diff;
		}
		return {
			seed: challenge.seedLabel,
			numericSeed: challenge.seed,
			pilotTag,
			rivalLabel: rivalTag ?? "AUTOPILOT",
			pilotScore: pilotRun.score,
			rivalScore: rivalRun.score,
			finalMargin: pilotRun.score - rivalRun.score,
			peakLead,
			peakDeficit,
			checkpoints
		};
	}
	throw new Error(`Unknown MCP tool: ${name}`);
}
function handleMcpRequest(raw) {
	if (!isRecord(raw)) return {
		jsonrpc: "2.0",
		id: null,
		error: {
			code: -32600,
			message: "Invalid Request"
		}
	};
	const msg = raw;
	const { method, id = null } = msg;
	const params = isRecord(msg.params) ? msg.params : {};
	if (method === "notifications/initialized") return null;
	if (method === "initialize") return {
		jsonrpc: "2.0",
		id,
		result: {
			protocolVersion: PROTOCOL_VERSION,
			capabilities: { tools: {} },
			serverInfo: SERVER_INFO
		}
	};
	if (method === "ping") return {
		jsonrpc: "2.0",
		id,
		result: {}
	};
	if (method === "tools/list") return {
		jsonrpc: "2.0",
		id,
		result: { tools: TOOLS }
	};
	if (method === "tools/call") {
		const toolName = String(params.name ?? "");
		const toolArgs = isRecord(params.arguments) ? params.arguments : {};
		try {
			const data = executeTool(toolName, toolArgs);
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{
						type: "text",
						text: JSON.stringify(data, null, 2)
					}],
					isError: false
				}
			};
		} catch (err) {
			return {
				jsonrpc: "2.0",
				id,
				result: {
					content: [{
						type: "text",
						text: `Error: ${err instanceof Error ? err.message : String(err)}`
					}],
					isError: true
				}
			};
		}
	}
	if (id === null) return null;
	return {
		jsonrpc: "2.0",
		id,
		error: {
			code: -32601,
			message: `Method not found: ${method}`
		}
	};
}
function startStdioServer() {
	process.stdout.on("error", () => {});
	readline.createInterface({
		input: process.stdin,
		crlfDelay: 1e400
	}).on("line", (line) => {
		const trimmed = line.trim();
		if (!trimmed || trimmed.toLowerCase().startsWith("content-length:")) return;
		try {
			const resp = handleMcpRequest(JSON.parse(trimmed));
			if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
		} catch {}
	});
}
if (typeof process !== "undefined" && process.argv[1]?.endsWith("skyline9-mcp.mjs")) startStdioServer();
export { PROTOCOL_VERSION, SERVER_INFO, TOOLS, auditTelemetry, executeTool, fanPilot, handleMcpRequest, simulateCup, startStdioServer };
