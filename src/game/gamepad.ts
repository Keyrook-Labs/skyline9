/**
 * Booth controller support over the standard Gamepad API mapping
 * (Xbox / DualSense / most USB pads in Chromium and Firefox).
 *
 * Everything here is pure: `readPad` turns a gamepad snapshot into intent,
 * `padStep` adds edge detection, and `padAimPoint` resolves the aim reticle.
 * The App polls `navigator.getGamepads()` once per animation frame and feeds
 * the result in, so the engine stays deterministic and DOM-free.
 */
import type { Vec } from './types';

export const PAD_DEADZONE = 0.18;
/** Analog trigger travel that counts as a pull. */
export const TRIGGER_THRESHOLD = 0.35;
/** Reticle distance from the drone when aiming with a stick. */
export const PAD_AIM_REACH = 160;

/** W3C "standard" gamepad button indices. */
export const PAD_BUTTON = {
  A: 0,
  B: 1,
  X: 2,
  Y: 3,
  LB: 4,
  RB: 5,
  LT: 6,
  RT: 7,
  BACK: 8,
  START: 9,
  UP: 12,
  DOWN: 13,
  LEFT: 14,
  RIGHT: 15,
} as const;

/** The subset of the DOM `Gamepad` this module reads (lets tests pass plain objects). */
export interface PadLike {
  readonly connected: boolean;
  readonly axes: ReadonlyArray<number>;
  readonly buttons: ReadonlyArray<{ readonly pressed: boolean; readonly value: number }>;
}

/**
 * Radial deadzone with rescale: inside `dz` the stick reads (0, 0); outside,
 * magnitude ramps smoothly from 0 at the edge of the deadzone to 1 at full tilt,
 * keeping the stick's direction. Never returns a magnitude above 1.
 */
export function radialDeadzone(x: number, y: number, dz = PAD_DEADZONE): Vec {
  const fx = Number.isFinite(x) ? x : 0;
  const fy = Number.isFinite(y) ? y : 0;
  const m = Math.hypot(fx, fy);
  if (m <= dz) return { x: 0, y: 0 };
  const k = Math.min(1, (m - dz) / (1 - dz)) / m;
  return { x: fx * k, y: fy * k };
}

export interface PadButtons {
  fire: boolean;
  smoke: boolean;
  flash: boolean;
  /** Start or A: drop in from attract, play again from the Match Report. */
  confirm: boolean;
}

/** Match Report inputs: Start rematches at once, the D-pad dials initials and X locks them. */
export interface PadMenu {
  start: boolean;
  up: boolean;
  down: boolean;
  left: boolean;
  right: boolean;
  lock: boolean;
}

export interface PadIntent {
  move: Vec;
  /** Right stick after the deadzone; (0, 0) when untouched. */
  aim: Vec;
  buttons: PadButtons;
  menu: PadMenu;
}

const NO_BUTTONS: PadButtons = { fire: false, smoke: false, flash: false, confirm: false };
const NO_MENU: PadMenu = { start: false, up: false, down: false, left: false, right: false, lock: false };

const held = (pad: PadLike, i: number): boolean => {
  const b = pad.buttons[i];
  return !!b && (b.pressed || b.value > TRIGGER_THRESHOLD);
};

/** Map one gamepad snapshot onto SKYLINE 9 controls. */
export function readPad(pad: PadLike | null | undefined): PadIntent {
  if (!pad || !pad.connected) return { move: { x: 0, y: 0 }, aim: { x: 0, y: 0 }, buttons: { ...NO_BUTTONS }, menu: { ...NO_MENU } };
  const ax = (i: number) => pad.axes[i] ?? 0;
  return {
    move: radialDeadzone(ax(0), ax(1)),
    aim: radialDeadzone(ax(2), ax(3)),
    buttons: {
      fire: held(pad, PAD_BUTTON.RT) || held(pad, PAD_BUTTON.A),
      smoke: held(pad, PAD_BUTTON.LB) || held(pad, PAD_BUTTON.X),
      flash: held(pad, PAD_BUTTON.RB) || held(pad, PAD_BUTTON.Y),
      confirm: held(pad, PAD_BUTTON.START) || held(pad, PAD_BUTTON.A),
    },
    menu: {
      start: held(pad, PAD_BUTTON.START),
      up: held(pad, PAD_BUTTON.UP),
      down: held(pad, PAD_BUTTON.DOWN),
      left: held(pad, PAD_BUTTON.LEFT),
      right: held(pad, PAD_BUTTON.RIGHT),
      lock: held(pad, PAD_BUTTON.X),
    },
  };
}

/** First connected pad, preferring the W3C standard mapping. */
export function pickPad<T extends PadLike & { readonly mapping?: string }>(pads: ReadonlyArray<T | null> | null | undefined): T | null {
  if (!pads) return null;
  let fallback: T | null = null;
  for (const p of pads) {
    if (!p || !p.connected) continue;
    if (p.mapping === 'standard') return p;
    fallback ??= p;
  }
  return fallback;
}

export interface PadFrame extends PadIntent {
  /** Buttons that went down this poll (edge-triggered abilities and menu confirm). */
  pressed: PadButtons;
  menuPressed: PadMenu;
  /** Any stick outside the deadzone or any mapped button held. */
  active: boolean;
}

/** Edge detection between two polls. Pass the returned `buttons` and `menu` back in next frame. */
export function padStep(prev: PadButtons, pad: PadLike | null | undefined, prevMenu: PadMenu = NO_MENU): PadFrame {
  const intent = readPad(pad);
  const b = intent.buttons;
  const m = intent.menu;
  const menuPressed: PadMenu = {
    start: m.start && !prevMenu.start,
    up: m.up && !prevMenu.up,
    down: m.down && !prevMenu.down,
    left: m.left && !prevMenu.left,
    right: m.right && !prevMenu.right,
    lock: m.lock && !prevMenu.lock,
  };
  const pressed: PadButtons = {
    fire: b.fire && !prev.fire,
    smoke: b.smoke && !prev.smoke,
    flash: b.flash && !prev.flash,
    confirm: b.confirm && !prev.confirm,
  };
  const active =
    intent.move.x !== 0 || intent.move.y !== 0 || intent.aim.x !== 0 || intent.aim.y !== 0 || b.fire || b.smoke || b.flash || b.confirm || Object.values(m).some(Boolean);
  return { ...intent, pressed, menuPressed, active };
}

export const releasedButtons = (): PadButtons => ({ ...NO_BUTTONS });
export const releasedMenu = (): PadMenu => ({ ...NO_MENU });

/**
 * Resolve the reticle in world space:
 * 1. right stick direction, if touched;
 * 2. else left stick (aim where you fly);
 * 3. else the nearest hostile, so a stick-only player still lands railshots;
 * 4. else hold the previous aim direction.
 */
export function padAimPoint(player: Vec, intent: Pick<PadIntent, 'move' | 'aim'>, lastDir: Vec, targets: readonly Vec[] = []): { point: Vec; dir: Vec } {
  const pick = (v: Vec): Vec | null => {
    const m = Math.hypot(v.x, v.y);
    return m > 0 ? { x: v.x / m, y: v.y / m } : null;
  };
  let dir = pick(intent.aim) ?? pick(intent.move);
  if (!dir && targets.length) {
    let best: Vec | null = null;
    let bd = Infinity;
    for (const t of targets) {
      const d = Math.hypot(t.x - player.x, t.y - player.y);
      if (d < bd && d > 1e-6) {
        bd = d;
        best = t;
      }
    }
    if (best) return { point: { x: best.x, y: best.y }, dir: pick({ x: best.x - player.x, y: best.y - player.y })! };
  }
  dir ??= pick(lastDir) ?? { x: 0, y: -1 };
  return { point: { x: player.x + dir.x * PAD_AIM_REACH, y: player.y + dir.y * PAD_AIM_REACH }, dir };
}
