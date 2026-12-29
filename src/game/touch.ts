/**
 * Touch controls for the phones that scan the challenge QR: when the thumb deck
 * shows, the floating movement stick, what a press on the FIRE pad or the arena
 * means, and smart aim. Pure and DOM-free: the App turns pointer events into
 * these calls and their result into the same InputFrame the keyboard and gamepad
 * produce, so the engine stays deterministic.
 */
import { RELAYS, RELAY_RADIUS, add, clamp, dist, dot, fitArena, fromAngle, len, lineOfSight, norm, scale, sub, wallsClear } from './arena';
import { SHIELD_COS, TUNING } from './engine';
import { PAD_AIM_REACH, radialDeadzone } from './gamepad';
import type { Enemy, GameState, Vec } from './types';

// ------------------------------------------------------------- activation

/** `?touch=1` forces the thumb deck on any device. */
export const touchFlag = (search: string): boolean => new URLSearchParams(search).get('touch') === '1';

export interface TouchSignals {
  /** `?touch=1`. */
  forced: boolean;
  /** `(pointer: coarse)`: the primary pointer is a finger. */
  coarse: boolean;
  /** A finger touched the screen since the last mouse or keyboard input. */
  touched: boolean;
}

export const touchControlsOn = (t: TouchSignals): boolean => t.forced || t.coarse || t.touched;

/** The `touched` signal after a pointer event. A pen leaves it as it was. */
export const touchedAfter = (touched: boolean, pointerType: string): boolean =>
  pointerType === 'touch' ? true : pointerType === 'mouse' ? false : touched;

// ------------------------------------------------------------------ stick

/** CSS px of thumb travel for full tilt. */
export const STICK_RADIUS = 52;
/** Share of the travel that reads as rest, so a resting thumb never drifts the drone. */
export const STICK_DEADZONE = 0.14;

/** Thumb relative to the stick base → the same deadzoned, unit-capped vector a gamepad stick gives. */
export const stickVector = (base: Vec, thumb: Vec): Vec =>
  radialDeadzone((thumb.x - base.x) / STICK_RADIUS, (thumb.y - base.y) / STICK_RADIUS, STICK_DEADZONE);

/** Floating base: once the thumb passes the rim the base trails it, so reversing is immediate. */
export function trailBase(base: Vec, thumb: Vec): Vec {
  const d = dist(base, thumb);
  if (d <= STICK_RADIUS) return base;
  return add(base, scale(sub(thumb, base), (d - STICK_RADIUS) / d));
}

// ------------------------------------------------------------- stick zone

/** CSS px between the stick zone and the ALPHA relay's hull, so a thumb on ALPHA reaches the arena. */
export const RELAY_CLEARANCE = 20;
/** Narrowest zone: the smallest phones still need room to land a thumb. */
export const STICK_ZONE_MIN = 112;

/**
 * The landscape floating-stick zone, anchored bottom-left of a `w` × `h` stage.
 * A press inside it moves the drone; a press outside reaches the arena, where a
 * held finger fires and steers one-hand Glide. The zone stops short of ALPHA,
 * the relay on the left-thumb side, and leaves the top of the arena free.
 */
export function stickZone(w: number, h: number): { width: number; height: number } {
  const { k, ox } = fitArena(w, h);
  const alphaEdge = ox + (RELAYS[0].pos.x - RELAY_RADIUS) * k;
  const minW = Math.min(STICK_ZONE_MIN, Math.max(48, alphaEdge - RELAY_CLEARANCE));
  return { width: Math.round(clamp(alphaEdge - RELAY_CLEARANCE, minW, w * 0.4)), height: Math.round(h * 0.6) };
}

// --------------------------------------------------------------- gestures

/** CSS px a thumb travels before a press counts as a drag. */
export const DRAG_PX = 12;
/** A press on the FIRE pad held this long without dragging auto-fires. */
export const HOLD_MS = 160;
/** A stick-zone press lifted sooner than this, without dragging, is a tap on the arena. */
export const TAP_MS = 220;
/** Seconds a tap's shot waits for the railshot coil before it is dropped. */
export const SHOT_BUFFER = 0.35;
/** CSS px around an arena tap inside which it snaps to a hostile. */
export const SNAP_PX = 36;

export interface Press {
  /** Pointer id. */
  id: number;
  start: Vec;
  at: Vec;
  /** ms timestamp. */
  downAt: number;
  /** Travelled past DRAG_PX at least once. */
  dragged: boolean;
}

export const pressDown = (id: number, at: Vec, now: number): Press => ({ id, start: at, at, downAt: now, dragged: false });

export const pressMove = (p: Press, at: Vec): Press => ({ ...p, at, dragged: p.dragged || dist(p.start, at) > DRAG_PX });

/** Lifted within `ms` without travelling. */
export const isTap = (p: Press, now: number, ms = TAP_MS): boolean => !p.dragged && now - p.downAt < ms;

export type FireGesture = 'pending' | 'aim' | 'auto';

/** What a press on the FIRE pad is doing: still undecided, drag-aiming, or held to auto-fire. */
export const fireGesture = (p: Press, now: number): FireGesture => (p.dragged ? 'aim' : now - p.downAt >= HOLD_MS ? 'auto' : 'pending');

// -------------------------------------------------------------- smart aim

/**
 * Hostiles with a clear line from the drone: no cover wall and no smoke cloud
 * between. A veil the drone is standing in doesn't blind it, or a drone that has
 * just smoked a lock could never find a target.
 */
export function visibleHostiles(s: GameState): Enemy[] {
  const from = s.player.pos;
  const smokes = s.smokes.filter((m) => dist(from, m.pos) >= m.r);
  return s.enemies.filter((e) => lineOfSight(from, e.pos, { smokes }));
}

/** A sniper mid-lock: on the drone ranks above on a relay, then by progress. 0 = not locking. */
const lockUrgency = (e: Enemy): number =>
  e.kind === 'sniper' && e.lockTarget !== null && e.lock > 0 ? (e.lockTarget === 'player' ? 2 : 1) + e.lock : 0;

/** True when a railshot from `from` would bounce off this breacher's front shield. */
const deflects = (e: Enemy, from: Vec): boolean =>
  e.kind === 'breacher' && e.shield && dot(fromAngle(e.facing), norm(sub(from, e.pos))) > SHIELD_COS;

/**
 * The target of a quick tap: a visible sniper mid-lock, else the nearest visible
 * hostile the bolt can hurt, else the nearest visible one.
 */
export function smartTarget(s: GameState): Enemy | null {
  const from = s.player.pos;
  const ranked = visibleHostiles(s).sort(
    (a, b) =>
      lockUrgency(b) - lockUrgency(a) ||
      Number(deflects(a, from)) - Number(deflects(b, from)) ||
      dist(from, a.pos) - dist(from, b.pos) ||
      a.id - b.id,
  );
  return ranked[0] ?? null;
}

/** The visible hostile under an arena tap, within `snap` world units of its hull. */
export function tapTarget(s: GameState, at: Vec, snap: number): Enemy | null {
  const near = visibleHostiles(s)
    .filter((e) => dist(at, e.pos) <= snap + e.radius)
    .sort((a, b) => dist(at, a.pos) - dist(at, b.pos) || a.id - b.id);
  return near[0] ?? null;
}

/** What a thumb is asking the railshot to do. */
export type AimIntent =
  | { kind: 'smart' }
  /** A finger on the arena, in world units; `snap` is the thumb-sized assist radius. */
  | { kind: 'point'; at: Vec; snap: number }
  /** A drag on the FIRE pad. Screen and arena axes match, so its direction carries over. */
  | { kind: 'drag'; dir: Vec };

/** The world point an intent aims at. `idleDir` is where a smart shot goes with nothing in sight. */
export function resolveAim(s: GameState, intent: AimIntent, idleDir: Vec): Vec {
  const along = (dir: Vec) => add(s.player.pos, scale(dir, PAD_AIM_REACH));
  if (intent.kind === 'drag') return along(intent.dir);
  const target = intent.kind === 'point' ? tapTarget(s, intent.at, intent.snap) : smartTarget(s);
  if (target) return { ...target.pos };
  return intent.kind === 'point' ? { ...intent.at } : along(idleDir);
}

/** The point of segment a→b closest to p. */
function nearestOnSegment(a: Vec, b: Vec, p: Vec): Vec {
  const ab = sub(b, a);
  const l2 = dot(ab, ab);
  return add(a, scale(ab, l2 ? clamp(dot(sub(p, a), ab) / l2, 0, 1) : 0));
}

/**
 * Where SMOKE lands when no thumb is aiming: across the most urgent sniper lock.
 * For a lock on the drone, 70 units toward the sniper (the autopilot's throw); for
 * a lock on a relay, the point of that sightline nearest the drone, if the throw
 * reaches it. Null when nothing is locking within reach.
 */
export function veilAim(s: GameState): Vec | null {
  const from = s.player.pos;
  const locks = s.enemies.filter((e) => lockUrgency(e) > 0).sort((a, b) => lockUrgency(b) - lockUrgency(a) || a.id - b.id);
  for (const e of locks) {
    if (e.lockTarget === 'player') return add(from, scale(norm(sub(e.pos, from)), 70));
    const relay = s.relays[e.lockTarget as number];
    if (!relay) continue;
    const point = nearestOnSegment(relay.pos, e.pos, from);
    if (dist(from, point) <= TUNING.smokeMaxThrow) return point;
  }
  return null;
}

/**
 * Where FLASH points when no thumb is aiming: the hostile in range that a flash
 * counters best (channeling jammer, then shielded breacher, then locking sniper),
 * else the nearest. Walls block the pulse; smoke doesn't.
 */
export function arcAim(s: GameState): Vec | null {
  const from = s.player.pos;
  const worth = (e: Enemy) =>
    e.kind === 'jammer' && e.channeling ? 3 : e.kind === 'breacher' && e.shield ? 2 : lockUrgency(e) > 0 ? 1 : 0;
  const best = s.enemies
    .filter((e) => dist(from, e.pos) <= TUNING.flashRange + e.radius && wallsClear(from, e.pos))
    .sort((a, b) => worth(b) - worth(a) || dist(from, a.pos) - dist(from, b.pos) || a.id - b.id)[0];
  return best ? { ...best.pos } : null;
}

// ------------------------------------------------------------------ frame

/** Everything the thumbs are doing, as the App last saw it. */
export interface TouchPads {
  /** Normalized stick vector, the same space as a gamepad stick. */
  move: Vec;
  /** The press on the FIRE pad, in client px. */
  fire: Press | null;
  /** A finger held on the arena, in world units. */
  arena: { id: number; at: Vec; snap: number } | null;
  /** A tap's shot waiting for the coil. */
  shot: { intent: AimIntent; ttl: number } | null;
  smoke: boolean;
  flash: boolean;
}

export const idlePads = (): TouchPads => ({ move: { x: 0, y: 0 }, fire: null, arena: null, shot: null, smoke: false, flash: false });

export interface TouchFrame {
  aim: Vec;
  fire: boolean;
  smoke: boolean;
  flash: boolean;
}

/**
 * Resolve the thumbs for one fixed step. Manual aim (a FIRE-pad drag or a finger
 * on the arena) also steers abilities; otherwise SMOKE and FLASH aim at what they
 * counter. An ability step holds fire, so the bolt doesn't follow the ability aim.
 * A press made during a hit-stop freeze waits for the live tick, so it is aimed
 * at what is on screen then.
 */
export function touchFrame(s: GameState, pads: TouchPads, now: number, lastDir: Vec): TouchFrame {
  const gesture = pads.fire && fireGesture(pads.fire, now);
  let manual: AimIntent | null = pads.arena && { kind: 'point', at: pads.arena.at, snap: pads.arena.snap };
  if (pads.fire && gesture === 'aim') {
    const pull = sub(pads.fire.at, pads.fire.start);
    // a thumb back on its starting point has no direction: hold the last one
    manual = { kind: 'drag', dir: len(pull) > DRAG_PX ? norm(pull) : lastDir };
  }
  const intent: AimIntent | null = manual ?? (gesture === 'auto' ? { kind: 'smart' } : (pads.shot?.intent ?? null));
  // idle: rest the reticle on the smart target, else face where the stick points
  const idleDir = pads.move.x || pads.move.y ? norm(pads.move) : lastDir;
  let aim = resolveAim(s, intent ?? { kind: 'smart' }, idleDir);
  const live = s.hitStop <= 0;
  const smoke = live && pads.smoke;
  const flash = live && pads.flash && !smoke;
  if ((smoke || flash) && !manual) aim = (smoke ? veilAim(s) : arcAim(s)) ?? aim;
  return { aim, fire: intent !== null && !smoke && !flash, smoke, flash };
}

/** After a step (mutates `pads`): spend the ability that was passed on and age the buffered shot. */
export function spendTouch(pads: TouchPads, frame: TouchFrame, fired: boolean, dt: number): void {
  if (frame.smoke) pads.smoke = false;
  if (frame.flash) pads.flash = false;
  if (pads.shot) {
    const ttl = pads.shot.ttl - dt;
    pads.shot = fired || ttl <= 0 ? null : { ...pads.shot, ttl };
  }
}
