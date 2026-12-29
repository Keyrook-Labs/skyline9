/**
 * Retina Canvas 2D renderer. Reads GameState, never mutates it.
 * Cosmetic particles / shake live here (Math.random is fine: they never
 * feed back into the deterministic simulation).
 */
import {
  MINIMAP,
  RELAYS,
  SNIPER_PERCHES,
  SPAWN_POINTS,
  WALLS,
  WORLD,
  clamp,
  fitArena,
  raycast,
} from './arena';
import { shakeAmplitude } from './a11y';
import { MODE_NAMES, POSE_ACTION, POSE_HZ, TUNING, isPiercing } from './engine';
import { poseAt, sinceAction, type Ghost } from './ghost';
import type { Enemy, GameEvent, GameState, PoseSample, Vec } from './types';

export const PALETTE = {
  carbon: '#0A0D12',
  floor: '#10151E',
  chalk: '#F2F4F8',
  blue: '#00AEEF',
  crimson: '#FF3B4E',
  amber: '#F5A623',
  mint: '#18D49E',
  wall: '#182030',
} as const;

export type Palette = Readonly<Record<keyof typeof PALETTE, string>>;

/** The Okabe-Ito colorblind-safe hues (Color Universal Design). */
export const OKABE_ITO = {
  orange: '#E69F00',
  skyBlue: '#56B4E9',
  bluishGreen: '#009E73',
  yellow: '#F0E442',
  blue: '#0072B2',
  vermillion: '#D55E00',
  reddishPurple: '#CC79A7',
} as const;

/**
 * Accessibility mode: sky blue for you and your wins, vermillion for hostiles,
 * yellow-gold for warnings and bonuses. No meaning rests on red against green.
 * styles.css mirrors these under `.cab.is-a11y`.
 */
export const CB_PALETTE: Palette = {
  ...PALETTE,
  blue: OKABE_ITO.skyBlue,
  mint: OKABE_ITO.skyBlue,
  crimson: OKABE_ITO.vermillion,
  amber: OKABE_ITO.yellow,
};

export const paletteFor = (a11y: boolean): Palette => (a11y ? CB_PALETTE : PALETTE);

export const MONO = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
export const DISPLAY = '"Space Grotesk", "Helvetica Neue", Helvetica, Arial, sans-serif';

const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
};

interface Particle {
  kind: 'spark' | 'ring' | 'text' | 'beam' | 'streak';
  x: number;
  y: number;
  vx: number;
  vy: number;
  x2: number;
  y2: number;
  life: number;
  max: number;
  color: string;
  size: number;
  text: string;
}

/** Floating tactical telemetry popup at the point of action. */
export interface Callout {
  text: string;
  color: string;
  x: number;
  y: number;
  life: number;
  max: number;
}

export const CALLOUT_LIFE = 0.7;
/** Hard cap so a busy Clutch Overtime never buries the arena in text. */
export const CALLOUT_CAP = 4;
const CALLOUT_RISE = 26;
const CALLOUT_ROW = 18;

/**
 * Queue a callout, nudging it up a row if it would sit on top of a live one
 * and dropping the oldest once the cap is reached. Pure on the array, so it
 * is unit-tested without a canvas.
 */
export function pushCallout(list: Callout[], text: string, color: string, x: number, y: number): Callout[] {
  let cy = Math.max(48, y);
  for (let guard = 0; guard < CALLOUT_CAP; guard++) {
    const clash = list.some((c) => Math.abs(c.x - x) < 130 && Math.abs(c.y - cy) < CALLOUT_ROW);
    if (!clash) break;
    cy -= CALLOUT_ROW;
  }
  cy = Math.max(48, cy);
  const next = [...list, { text, color, x, y: cy, life: CALLOUT_LIFE, max: CALLOUT_LIFE }];
  return next.length > CALLOUT_CAP ? next.slice(next.length - CALLOUT_CAP) : next;
}

export interface AbilityArc {
  /** Recharge progress, 0..1. */
  frac: number;
  ready: boolean;
  color: string;
}

export interface ReticleHud {
  smoke: AbilityArc;
  flash: AbilityArc;
  rail: AbilityArc & { pierce: boolean };
}

/**
 * Model for the diegetic cooldown arcs around the reticle: Smoke Veil (left),
 * Arc Flash (right), railshot pip (bottom). Null outside live play, so Attract
 * Mode and the Match Report stay clean.
 */
export function reticleHud(s: GameState, attract: boolean, palette: Palette = PALETTE): ReticleHud | null {
  if (attract || s.phase !== 'playing') return null;
  const p = s.player;
  const arc = (cd: number, max: number, color: string): AbilityArc => ({
    frac: Math.max(0, Math.min(1, 1 - cd / max)),
    ready: cd <= 0,
    color,
  });
  // same alert the dock shows: a sniper is locking the drone, so smoke is the answer
  const locked = s.enemies.some((e) => e.kind === 'sniper' && e.lockTarget === 'player');
  const pierce = isPiercing(s);
  const suppressed = p.suppressed > 0;
  const fireMax = p.overdrive > 0 ? TUNING.fireIntervalOverdrive : TUNING.fireInterval;
  const rail = arc(p.fireCd, fireMax, suppressed ? palette.crimson : pierce ? palette.amber : palette.blue);
  return {
    smoke: arc(p.smokeCd, TUNING.smokeCooldown, locked ? palette.crimson : palette.mint),
    flash: arc(p.flashCd, TUNING.flashCooldown, palette.blue),
    rail: { ...rail, ready: rail.ready && !suppressed, pierce },
  };
}

interface Banner {
  title: string;
  sub: string;
  color: string;
  life: number;
  max: number;
}

export interface ViewOptions {
  attract: boolean;
  /** Cursor position in world coords (null when hidden). */
  cursor: Vec | null;
  /** Real frame delta in seconds (for cosmetics). */
  frameDt: number;
  /** The #1 run to fly beside the player; null or absent when there is none or it is hidden. */
  ghost?: Ghost | null;
}

/** The ghost drone as this frame shows it. */
interface GhostFrame {
  tag: string;
  pose: ReadonlyArray<PoseSample>;
  at: { x: number; y: number; aim: number };
  /** 1 while the #1 run is still flying, falling to 0 over the second after it ends. */
  fade: number;
}

/** Ghost flight trail: one dot per pose sample over the last 1.4 s. */
const GHOST_TRAIL = 14;

/** Reticle HUD geometry in world units (1:1 with CSS pixels at 1280×800). */
const ARC_RADIUS = 21;
/** Each arc covers ±50° around its side of the reticle. */
const ARC_HALF = (50 * Math.PI) / 180;
/** A ready arc pops at full strength, then settles to this opacity. */
const ARC_REST = 0.34;
const ARC_SETTLE = 0.7;

/** Overdrive railshot gold: hotter than the amber UI accent so ×3+ bolts read as "blazing". */
const GOLD = '#FFC94A';
/** Cold arc-blue used for Arc Flash refraction. */
const ARC = '#7FDBFF';

/** Hold the first painted impact frame for 25 ms, then ease the kick back. */
const IMPACT_HOLD = 0.025;
const IMPACT_RECOVERY = 0.085;

/** Stable 0..1 hash so static textures (brushing, scorch marks) are identical on every rebuild. */
const hash = (n: number): number => {
  const x = Math.sin(n * 12.9898 + 78.233) * 43758.5453;
  return x - Math.floor(x);
};

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  private k = 1;
  private ox = 0;
  private oy = 0;
  private staticLayer: HTMLCanvasElement | null = null;
  private wallLayer: HTMLCanvasElement | null = null;
  private glowCache = new Map<string, HTMLCanvasElement>();
  private puffSprite: HTMLCanvasElement | null = null;
  /** Smoothed per-relay damage heat (0..1), drives the crimson floor pulse. */
  private relayHeat: number[] = [0, 0, 0];
  private particles: Particle[] = [];
  private banner: Banner | null = null;
  private callouts: Callout[] = [];
  /** Seconds each ability has been ready, for the reticle arcs' fade to rest. */
  private readyAge = { smoke: 0, flash: 0 };
  private shake = 0;
  private impact: { pos: Vec; angle: number; color: string; kick: number; age: number | null } | null = null;
  private whiteout = 0;
  private beatPulse = 0;
  private clock = 0;
  private a11y = false;
  private osReducedMotion = false;
  private palette: Palette = PALETTE;

  constructor(private canvas: HTMLCanvasElement) {
    const ctx = canvas.getContext('2d', { alpha: false });
    if (!ctx) throw new Error('Canvas 2D unavailable');
    this.ctx = ctx;
    this.resize();
  }

  resize(force = false): void {
    const r = this.canvas.getBoundingClientRect();
    const dpr = Math.min(3, window.devicePixelRatio || 1);
    const w = Math.max(1, Math.round(r.width));
    const h = Math.max(1, Math.round(r.height));
    if (!force && w === this.cssW && h === this.cssH && dpr === this.dpr && this.staticLayer) return;
    this.cssW = w;
    this.cssH = h;
    this.dpr = dpr;
    this.canvas.width = Math.round(w * dpr);
    this.canvas.height = Math.round(h * dpr);
    this.impact = null;
    const fit = fitArena(w, h);
    this.k = fit.k;
    this.ox = fit.ox;
    this.oy = fit.oy;
    this.staticLayer = this.buildStatic();
    this.wallLayer = this.buildWalls();
  }

  /** Colorblind palette, distinct hostile shapes, bold reticle, damped shake and no flashing. */
  setAccessibility(on: boolean): void {
    if (on === this.a11y) return;
    this.a11y = on;
    this.palette = paletteFor(on);
    this.resize(true); // the cached floor and wall layers carry palette colours
  }

  setReducedMotionPreference(on: boolean): void {
    this.osReducedMotion = on;
    if (on) {
      this.impact = null;
      this.whiteout = 0;
    }
  }

  private get reducedMotion(): boolean {
    return this.a11y || this.osReducedMotion;
  }

  /** Overdrive bolt and flash colours follow the palette too. */
  private get gold(): string {
    return this.a11y ? this.palette.amber : GOLD;
  }

  private get arcBlue(): string {
    return this.a11y ? this.palette.blue : ARC;
  }

  /** A blink: held steady (on) in reduced motion, so the cue stays without strobing. */
  private blink(hz: number): boolean {
    return this.reducedMotion || Math.floor(this.clock * hz) % 2 === 0;
  }

  /** Cosmetic oscillation; 0 in reduced motion. */
  private wave(phase: number): number {
    return this.reducedMotion ? 0 : Math.sin(phase);
  }

  /** Convert client (mouse) coordinates to world coordinates. */
  toWorld(clientX: number, clientY: number): Vec {
    const r = this.canvas.getBoundingClientRect();
    return { x: (clientX - r.left - this.ox) / this.k, y: (clientY - r.top - this.oy) / this.k };
  }

  clearFx(): void {
    this.particles = [];
    this.banner = null;
    this.callouts = [];
    this.readyAge = { smoke: 0, flash: 0 };
    this.shake = 0;
    this.impact = null;
    this.whiteout = 0;
    this.relayHeat = [0, 0, 0];
  }

  // ------------------------------------------------------------- bloom sprites

  /** Cached soft radial sprite per colour; drawn with 'lighter' for additive bloom. */
  private glow(color: string): HTMLCanvasElement {
    const hit = this.glowCache.get(color);
    if (hit) return hit;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(64, 64, 0, 64, 64, 64);
      grad.addColorStop(0, rgba(color, 1));
      grad.addColorStop(0.18, rgba(color, 0.55));
      grad.addColorStop(0.5, rgba(color, 0.16));
      grad.addColorStop(1, rgba(color, 0));
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
    this.glowCache.set(color, c);
    return c;
  }

  private bloom(x: number, y: number, r: number, color: string, alpha: number): void {
    if (alpha <= 0.002 || r <= 0) return;
    const g = this.ctx;
    const prev = g.globalCompositeOperation;
    g.globalCompositeOperation = 'lighter';
    g.globalAlpha = Math.min(1, alpha);
    g.drawImage(this.glow(color), x - r, y - r, r * 2, r * 2);
    g.globalAlpha = 1;
    g.globalCompositeOperation = prev;
  }

  /** Soft carbon smoke puff (normal blending), cached once. */
  private puff(): HTMLCanvasElement {
    if (this.puffSprite) return this.puffSprite;
    const c = document.createElement('canvas');
    c.width = c.height = 128;
    const g = c.getContext('2d');
    if (g) {
      const grad = g.createRadialGradient(56, 54, 0, 64, 64, 64);
      grad.addColorStop(0, 'rgba(78,88,104,0.95)');
      grad.addColorStop(0.45, 'rgba(48,56,70,0.7)');
      grad.addColorStop(0.8, 'rgba(28,34,44,0.28)');
      grad.addColorStop(1, 'rgba(20,24,32,0)');
      g.fillStyle = grad;
      g.fillRect(0, 0, 128, 128);
    }
    this.puffSprite = c;
    return c;
  }

  showBanner(title: string, sub: string, color: string = PALETTE.chalk, life = 1.6): void {
    this.banner = { title, sub, color, life, max: life };
  }

  // ------------------------------------------------------------- events → fx

  private spark(x: number, y: number, angle: number, spread: number, n: number, color: string, speed = 380): void {
    for (let i = 0; i < n; i++) {
      const a = angle + (Math.random() - 0.5) * spread;
      const v = speed * (0.4 + Math.random() * 0.8);
      const life = 0.16 + Math.random() * 0.2;
      this.particles.push({ kind: 'spark', x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v, x2: 0, y2: 0, life, max: life, color, size: 1 + Math.random() * 1.2, text: '' });
    }
  }

  private ring(x: number, y: number, size: number, color: string, life = 0.4): void {
    this.particles.push({ kind: 'ring', x, y, vx: 0, vy: 0, x2: 0, y2: 0, life, max: life, color, size, text: '' });
  }

  private text(x: number, y: number, text: string, color: string, size = 11, life = 0.8): void {
    this.particles.push({ kind: 'text', x, y, vx: 0, vy: -38, x2: 0, y2: 0, life, max: life, color, size, text });
  }

  private callout(x: number, y: number, text: string, color: string): void {
    this.callouts = pushCallout(this.callouts, text, color, x, y);
  }

  consume(events: ReadonlyArray<GameEvent>): void {
    const C = this.palette;
    for (const ev of events) {
      switch (ev.type) {
        case 'shot': {
          const col = ev.pierce ? this.gold : C.blue;
          // afterimage streak that lingers after the hitscan trace and decays tail-first
          this.particles.push({ kind: 'streak', x: ev.a.x, y: ev.a.y, vx: 0, vy: 0, x2: ev.b.x, y2: ev.b.y, life: 0.42, max: 0.42, color: col, size: ev.pierce ? 4 : 3, text: '' });
          this.particles.push({ kind: 'ring', x: ev.b.x, y: ev.b.y, vx: 0, vy: 0, x2: 0, y2: 0, life: 0.26, max: 0.26, color: col, size: ev.pierce ? 22 : 14, text: '' });
          this.spark(ev.b.x, ev.b.y, Math.atan2(ev.a.y - ev.b.y, ev.a.x - ev.b.x), 1.4, ev.pierce ? 5 : 3, ev.pierce ? this.gold : C.chalk, 260);
          break;
        }
        case 'hit':
          this.spark(ev.pos.x, ev.pos.y, ev.angle, 1.1, ev.crit ? 10 : 6, ev.crit ? C.amber : C.chalk);
          if (ev.crit) this.text(ev.pos.x, ev.pos.y - 14, 'CRIT ×2', C.amber, 10, 0.5);
          break;
        case 'deflect':
          this.spark(ev.pos.x, ev.pos.y, ev.angle + Math.PI, 1.6, 6, C.chalk, 300);
          this.text(ev.pos.x, ev.pos.y - 16, 'DEFLECT', C.chalk, 10, 0.5);
          break;
        case 'kill':
          this.spark(ev.pos.x, ev.pos.y, 0, Math.PI * 2, 14, C.crimson, 320);
          this.spark(ev.pos.x, ev.pos.y, 0, Math.PI * 2, 6, C.chalk, 220);
          this.ring(ev.pos.x, ev.pos.y, 26, C.crimson, 0.32);
          this.text(ev.pos.x, ev.pos.y - 18, `+${ev.points}`, ev.multiplier > 1 ? C.amber : C.chalk, 11, 0.7);
          this.shake = Math.max(this.shake, 1.6);
          break;
        case 'multikill':
          this.shake = Math.max(this.shake, 4);
          this.whiteout = 0.12;
          this.text(ev.pos.x, ev.pos.y - 30, `MULTI ×${ev.count}`, C.chalk, 13, 0.9);
          break;
        case 'comboTier':
          if (ev.multiplier >= 3) {
            this.showBanner(`×${ev.multiplier} OVERDRIVE`, 'PIERCING RAILSHOT ONLINE', C.amber, 1.1);
            this.queueImpact(ev.pos, ev.angle, this.gold, 2.5);
          }
          break;
        case 'smoke':
          this.ring(ev.pos.x, ev.pos.y, ev.r, C.chalk, 0.35);
          break;
        case 'flash':
          if (!this.reducedMotion) this.shake = Math.max(this.shake, 2);
          this.ring(ev.pos.x, ev.pos.y, 34, this.arcBlue, 0.3);
          break;
        case 'stun':
          this.ring(ev.pos.x, ev.pos.y, 22, C.blue, 0.3);
          break;
        case 'crack':
          this.queueImpact(ev.pos, ev.angle, this.arcBlue, 3);
          this.spark(ev.pos.x, ev.pos.y, 0, Math.PI * 2, 12, C.amber, 260);
          this.callout(ev.pos.x, ev.pos.y - 30, 'SHIELD CRACKED ×2', C.amber);
          break;
        case 'jamCancel':
          this.ring(ev.pos.x, ev.pos.y, 34, C.blue, 0.45);
          this.callout(ev.pos.x, ev.pos.y - 30, `JAM CUT +${ev.points}`, C.chalk);
          break;
        case 'lockBroken':
          this.ring(ev.pos.x, ev.pos.y, 30, C.mint, 0.5);
          // the broken laser scatters into amber sparks
          this.spark(ev.pos.x, ev.pos.y, 0, Math.PI * 2, 16, C.amber, 300);
          this.callout(ev.pos.x, ev.pos.y - 30, `LOCK BROKEN +${ev.points}`, C.mint);
          break;
        case 'sniperFire':
          this.particles.push({ kind: 'beam', x: ev.a.x, y: ev.a.y, vx: 0, vy: 0, x2: ev.b.x, y2: ev.b.y, life: 0.2, max: 0.2, color: C.crimson, size: 4, text: '' });
          break;
        case 'playerHit':
          this.shake = Math.max(this.shake, 6);
          this.ring(ev.pos.x, ev.pos.y, 40, C.crimson, 0.5);
          this.text(ev.pos.x, ev.pos.y - 26, 'SUPPRESSED', C.crimson, 11, 1);
          break;
        case 'relayHit': {
          const r = RELAYS[ev.relay];
          if (r && ev.amount >= 5) this.spark(r.pos.x, r.pos.y, 0, Math.PI * 2, 6, C.crimson, 200);
          break;
        }
        case 'breach': {
          const r = RELAYS[ev.relay];
          this.shake = Math.max(this.shake, 9);
          if (r) {
            this.ring(r.pos.x, r.pos.y, 90, C.crimson, 0.7);
            this.showBanner(`${r.id} BREACHED`, 'RELAY OFFLINE // HOLD THE REST', C.crimson, 1.4);
          }
          break;
        }
        case 'spawn':
          this.ring(ev.pos.x, ev.pos.y, 18, C.crimson, 0.35);
          break;
        case 'coreSpawn':
          this.ring(ev.pos.x, ev.pos.y, 40, C.amber, 0.6);
          break;
        case 'core':
          this.queueImpact(ev.pos, ev.angle, this.gold, 2.5);
          this.ring(ev.pos.x, ev.pos.y, 60, C.amber, 0.5);
          this.text(ev.pos.x, ev.pos.y + 34, `+${TUNING.coreBonus}`, C.amber, 11, 0.7);
          this.callout(ev.pos.x, ev.pos.y - 32, 'OVERDRIVE // CD RESET', C.amber);
          break;
        case 'heartbeat':
          this.beatPulse = 1;
          break;
        default:
          break;
      }
    }
  }

  // ------------------------------------------------------------- static layer

  private layer(): [HTMLCanvasElement, CanvasRenderingContext2D | null, number] {
    const c = document.createElement('canvas');
    const k = this.k * this.dpr;
    c.width = Math.ceil(WORLD.w * k);
    c.height = Math.ceil(WORLD.h * k);
    const g = c.getContext('2d');
    g?.scale(k, k);
    return [c, g, k];
  }

  /** Lit titanium stage floor: plates, embossed sector seams, relay pads, vignette. */
  private buildStatic(): HTMLCanvasElement {
    const C = this.palette;
    const [c, g, k] = this.layer();
    if (!g) return c;
    const hair = 1 / k;
    const W = WORLD.w;
    const H = WORLD.h;

    // base: house lights pooled over the middle of the stage
    const base = g.createRadialGradient(W / 2, H * 0.46, 40, W / 2, H * 0.5, W * 0.62);
    base.addColorStop(0, '#162030');
    base.addColorStop(0.55, '#111824');
    base.addColorStop(1, '#0B0F16');
    g.fillStyle = base;
    g.fillRect(0, 0, W, H);

    // floor plates (160×120) with a faint alternating sheen
    for (let x = 0; x < W; x += 160)
      for (let y = 0; y < H; y += 120) {
        const v = hash(x * 0.37 + y * 1.13);
        g.fillStyle = (x / 160 + y / 120) % 2 === 0 ? `rgba(255,255,255,${(0.008 + v * 0.01).toFixed(4)})` : `rgba(0,0,0,${(0.05 + v * 0.04).toFixed(4)})`;
        g.fillRect(x, y, 160, 120);
      }

    // minor grid
    g.lineWidth = hair;
    g.strokeStyle = rgba(C.chalk, 0.026);
    g.beginPath();
    for (let x = 40; x < W; x += 40) {
      g.moveTo(x, 0);
      g.lineTo(x, H);
    }
    for (let y = 40; y < H; y += 40) {
      g.moveTo(0, y);
      g.lineTo(W, y);
    }
    g.stroke();

    // embossed plate seams: dark groove + 1px light lip below/right = machined elevation
    g.lineWidth = 1;
    g.strokeStyle = 'rgba(0,0,0,0.55)';
    g.beginPath();
    for (let x = 160; x < W; x += 160) {
      g.moveTo(x - 0.5, 0);
      g.lineTo(x - 0.5, H);
    }
    for (let y = 120; y < H; y += 120) {
      g.moveTo(0, y - 0.5);
      g.lineTo(W, y - 0.5);
    }
    g.stroke();
    g.strokeStyle = rgba(C.chalk, 0.055);
    g.beginPath();
    for (let x = 160; x < W; x += 160) {
      g.moveTo(x + 0.5, 0);
      g.lineTo(x + 0.5, H);
    }
    for (let y = 120; y < H; y += 120) {
      g.moveTo(0, y + 0.5);
      g.lineTo(W, y + 0.5);
    }
    g.stroke();
    // crosses at major intersections
    g.strokeStyle = rgba(C.chalk, 0.2);
    g.beginPath();
    for (let x = 160; x < W; x += 160)
      for (let y = 120; y < H; y += 120) {
        g.moveTo(x - 4, y);
        g.lineTo(x + 4, y);
        g.moveTo(x, y - 4);
        g.lineTo(x, y + 4);
      }
    g.stroke();

    // raised sector deck: a long bevelled step around the central lane
    const deck = { x: 330, y: 160, w: 620, h: 330 };
    g.strokeStyle = 'rgba(0,0,0,0.5)';
    g.lineWidth = 2;
    g.strokeRect(deck.x + 1, deck.y + 1, deck.w, deck.h);
    g.lineWidth = 1;
    g.strokeStyle = rgba(C.chalk, 0.07);
    g.beginPath();
    g.moveTo(deck.x + 0.5, deck.y + deck.h);
    g.lineTo(deck.x + 0.5, deck.y + 0.5);
    g.lineTo(deck.x + deck.w, deck.y + 0.5);
    g.stroke();

    // blueprint coordinates
    g.font = `500 9px ${MONO}`;
    g.fillStyle = rgba(C.chalk, 0.24);
    g.textBaseline = 'top';
    for (let x = 160; x < W; x += 160) g.fillText(String(x).padStart(4, '0'), x + 4, 6);
    'ABCDE'.split('').forEach((ch, i) => g.fillText(ch, 6, 120 * (i + 1) + 4));

    // relay pads: raised octagonal plinths with a bevel (lit top-left, shadowed bottom-right)
    for (const r of RELAYS) {
      const { x, y } = r.pos;
      const oct = (rad: number) => {
        g.beginPath();
        for (let i = 0; i < 8; i++) {
          const a = Math.PI / 8 + (i * Math.PI) / 4;
          if (i === 0) g.moveTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
          else g.lineTo(x + Math.cos(a) * rad, y + Math.sin(a) * rad);
        }
        g.closePath();
      };
      g.save();
      g.translate(3, 3);
      oct(72);
      g.fillStyle = 'rgba(0,0,0,0.42)';
      g.fill();
      g.restore();
      oct(72);
      const pad = g.createLinearGradient(x - 72, y - 72, x + 72, y + 72);
      pad.addColorStop(0, '#1C2636');
      pad.addColorStop(1, '#121924');
      g.fillStyle = pad;
      g.fill();
      g.strokeStyle = 'rgba(0,0,0,0.6)';
      g.stroke();
      // specular bevel on the upper-left facets only
      g.save();
      oct(71);
      g.clip();
      g.strokeStyle = 'rgba(255,255,255,0.16)';
      g.lineWidth = 1;
      g.beginPath();
      for (let i = 4; i < 7; i++) {
        const a0 = Math.PI / 8 + (i * Math.PI) / 4;
        const a1 = a0 + Math.PI / 4;
        g.moveTo(x + Math.cos(a0) * 71, y + Math.sin(a0) * 71);
        g.lineTo(x + Math.cos(a1) * 71, y + Math.sin(a1) * 71);
      }
      g.stroke();
      g.restore();
      // inset energy channel
      oct(58);
      g.strokeStyle = rgba(C.blue, 0.16);
      g.stroke();
      // radial service ticks
      g.strokeStyle = rgba(C.chalk, 0.14);
      g.beginPath();
      for (let i = 0; i < 24; i++) {
        const a = (i * Math.PI) / 12;
        const r0 = i % 3 === 0 ? 46 : 50;
        g.moveTo(x + Math.cos(a) * r0, y + Math.sin(a) * r0);
        g.lineTo(x + Math.cos(a) * 54, y + Math.sin(a) * 54);
      }
      g.stroke();
    }

    // relay sightlines
    g.setLineDash([2, 6]);
    g.strokeStyle = rgba(C.blue, 0.24);
    g.lineWidth = 1;
    g.beginPath();
    const [a, b, cc] = RELAYS.map((r) => r.pos);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineTo(cc.x, cc.y);
    g.moveTo(a.x, a.y);
    g.lineTo(cc.x, cc.y);
    g.stroke();
    g.setLineDash([]);

    // sniper perches: crimson corner brackets on a dark hazard plate
    g.lineWidth = 1;
    for (const p of SNIPER_PERCHES) {
      const s = 14;
      g.fillStyle = 'rgba(0,0,0,0.28)';
      g.fillRect(p.x - s, p.y - s, s * 2, s * 2);
      g.strokeStyle = rgba(C.crimson, 0.4);
      g.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        g.moveTo(p.x + sx * s, p.y + sy * (s - 5));
        g.lineTo(p.x + sx * s, p.y + sy * s);
        g.lineTo(p.x + sx * (s - 5), p.y + sy * s);
      }
      g.stroke();
    }
    // spawn lanes: small chevrons pointing inward
    g.strokeStyle = rgba(C.crimson, 0.3);
    for (const p of SPAWN_POINTS) {
      const ang = Math.atan2(H / 2 - p.y, W / 2 - p.x);
      g.save();
      g.translate(p.x, p.y);
      g.rotate(ang);
      g.beginPath();
      g.moveTo(-4, -5);
      g.lineTo(2, 0);
      g.lineTo(-4, 5);
      g.moveTo(2, -5);
      g.lineTo(8, 0);
      g.lineTo(2, 5);
      g.stroke();
      g.restore();
    }

    // corner vignette: the stage falls off into the dark like a lit LAN floor
    const vig = g.createRadialGradient(W / 2, H / 2, H * 0.42, W / 2, H / 2, W * 0.66);
    vig.addColorStop(0, 'rgba(0,0,0,0)');
    vig.addColorStop(0.7, 'rgba(0,0,0,0.22)');
    vig.addColorStop(1, 'rgba(0,0,0,0.5)');
    g.fillStyle = vig;
    g.fillRect(0, 0, W, H);

    // frame + corner brackets
    g.strokeStyle = rgba(C.chalk, 0.16);
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, W - 1, H - 1);
    g.strokeStyle = rgba(C.chalk, 0.75);
    g.lineWidth = 2;
    const L = 22;
    g.beginPath();
    for (const [x, y, sx, sy] of [[1, 1, 1, 1], [W - 1, 1, -1, 1], [W - 1, H - 1, -1, -1], [1, H - 1, 1, -1]] as const) {
      g.moveTo(x, y + sy * L);
      g.lineTo(x, y);
      g.lineTo(x + sx * L, y);
    }
    g.stroke();
    return c;
  }

  /** 2.5D extruded cover walls: cast shadow, side faces, brushed slate cap, hatching, bevel. */
  private buildWalls(): HTMLCanvasElement {
    const C = this.palette;
    const [c, g] = this.layer();
    if (!g) return c;
    const D = 4; // extrusion depth (shadow + side face offset)
    // soft contact shadow, then the crisp 4px cast shadow
    for (const w of WALLS) {
      g.fillStyle = 'rgba(0,0,0,0.2)';
      g.fillRect(w.x + 2, w.y + 2, w.w + D * 2, w.h + D * 2);
    }
    for (const w of WALLS) {
      g.fillStyle = 'rgba(0,0,0,0.52)';
      g.fillRect(w.x + D, w.y + D, w.w, w.h);
    }
    for (const [i, w] of WALLS.entries()) {
      const horiz = w.w >= w.h;
      // side faces (south + east), slightly lit by the floor glow
      g.fillStyle = '#0D121B';
      g.beginPath();
      g.moveTo(w.x, w.y + w.h);
      g.lineTo(w.x + w.w, w.y + w.h);
      g.lineTo(w.x + w.w + D, w.y + w.h + D);
      g.lineTo(w.x + D, w.y + w.h + D);
      g.closePath();
      g.fill();
      g.fillStyle = '#121925';
      g.beginPath();
      g.moveTo(w.x + w.w, w.y);
      g.lineTo(w.x + w.w + D, w.y + D);
      g.lineTo(w.x + w.w + D, w.y + w.h + D);
      g.lineTo(w.x + w.w, w.y + w.h);
      g.closePath();
      g.fill();

      // machined brushed-slate top cap
      const cap = horiz ? g.createLinearGradient(0, w.y, 0, w.y + w.h) : g.createLinearGradient(w.x, 0, w.x + w.w, 0);
      cap.addColorStop(0, '#323D52');
      cap.addColorStop(0.5, '#253043');
      cap.addColorStop(1, '#1B2433');
      g.fillStyle = cap;
      g.fillRect(w.x, w.y, w.w, w.h);
      g.save();
      g.beginPath();
      g.rect(w.x, w.y, w.w, w.h);
      g.clip();
      // brushing: fine strokes along the long axis
      g.lineWidth = 0.5;
      const len = horiz ? w.h : w.w;
      for (let j = 1; j < len; j += 1.5) {
        g.strokeStyle = `rgba(255,255,255,${(0.015 + hash(i * 97 + j) * 0.035).toFixed(3)})`;
        g.beginPath();
        if (horiz) {
          g.moveTo(w.x, w.y + j);
          g.lineTo(w.x + w.w, w.y + j);
        } else {
          g.moveTo(w.x + j, w.y);
          g.lineTo(w.x + j, w.y + w.h);
        }
        g.stroke();
      }
      // diagonal hazard hatching
      g.strokeStyle = 'rgba(0,0,0,0.22)';
      g.lineWidth = 1;
      g.beginPath();
      for (let d = -w.h; d < w.w + w.h; d += 7) {
        g.moveTo(w.x + d, w.y);
        g.lineTo(w.x + d - w.h, w.y + w.h);
      }
      g.stroke();
      // LED service strip along the spine
      g.fillStyle = rgba(C.blue, 0.3);
      if (horiz) g.fillRect(w.x + 6, w.y + w.h / 2 - 0.5, w.w - 12, 1);
      else g.fillRect(w.x + w.w / 2 - 0.5, w.y + 6, 1, w.h - 12);
      g.restore();

      // crisp outline, then the razor 1px top-left specular bevel
      g.strokeStyle = 'rgba(0,0,0,0.7)';
      g.lineWidth = 1;
      g.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
      g.strokeStyle = 'rgba(255,255,255,0.18)';
      g.beginPath();
      g.moveTo(w.x + 1, w.y + w.h - 1);
      g.lineTo(w.x + 1, w.y + 1);
      g.lineTo(w.x + w.w - 1, w.y + 1);
      g.stroke();
      // end-cap rivets
      g.fillStyle = 'rgba(255,255,255,0.22)';
      for (const [rx, ry] of [[w.x + 3, w.y + 3], [w.x + w.w - 5, w.y + 3], [w.x + 3, w.y + w.h - 5], [w.x + w.w - 5, w.y + w.h - 5]])
        g.fillRect(rx, ry, 2, 2);
    }
    return c;
  }

  // ------------------------------------------------------------------- draw

  private queueImpact(pos: Vec, angle: number, color: string, kick: number): void {
    if (this.reducedMotion || this.impact) return;
    this.impact = { pos, angle, color, kick, age: null };
  }

  draw(s: GameState, view: ViewOptions): void {
    const C = this.palette;
    const g = this.ctx;
    const dt = Math.min(0.05, view.frameDt);
    this.clock += dt;
    this.shake *= Math.pow(0.0009, dt);
    if (this.shake < 0.05) this.shake = 0;
    this.whiteout = Math.max(0, this.whiteout - dt);
    this.beatPulse = Math.max(0, this.beatPulse - dt * 3);

    if (view.attract || s.phase !== 'playing' || this.reducedMotion) this.impact = null;
    const firstImpactFrame = this.impact?.age === null;
    if (this.impact) {
      const age = this.impact.age === null ? 0 : this.impact.age + view.frameDt;
      this.impact.age = age;
      if (age >= IMPACT_RECOVERY) this.impact = null;
      else if (!firstImpactFrame && age < IMPACT_HOLD) return;
    }

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = C.carbon;
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const amp = shakeAmplitude(this.shake, this.reducedMotion);
    const impact = this.impact;
    const recovery = Math.max(0, ((impact?.age ?? 0) - IMPACT_HOLD) / (IMPACT_RECOVERY - IMPACT_HOLD));
    const kick = (impact?.kick ?? 0) * (1 - recovery) ** 2;
    const sx = (Math.random() - 0.5) * amp * 2 - Math.cos(impact?.angle ?? 0) * kick;
    const sy = (Math.random() - 0.5) * amp * 2 - Math.sin(impact?.angle ?? 0) * kick;
    const k = this.k * this.dpr;
    g.setTransform(k, 0, 0, k, (this.ox + sx) * this.dpr, (this.oy + sy) * this.dpr);
    if (this.staticLayer) g.drawImage(this.staticLayer, 0, 0, WORLD.w, WORLD.h);
    this.drawRelayFloor(s, dt);
    if (this.wallLayer) g.drawImage(this.wallLayer, 0, 0, WORLD.w, WORLD.h);

    // under the relays, sightlines and hostiles, so the ghost can never hide one
    const ghost = this.ghostFrame(s, view);
    if (ghost) this.drawGhost(s, ghost);
    this.drawRelays(s);
    this.drawActStinger(s, view);
    this.drawJammerTethers(s);
    this.drawSniperBeams(s);
    this.drawCores(s);
    for (const e of s.enemies) this.drawEnemy(e);
    this.drawSmokes(s);
    this.drawPlayer(s);
    this.drawTraces(s);
    this.drawPulses(s);
    if (impact && firstImpactFrame) this.drawImpact(impact);
    this.drawParticles(dt);
    this.drawCallouts(dt);
    this.drawMinimap(s, ghost);
    this.drawOverlays(s, view, dt);
    this.drawReticle(s, view, dt);
  }

  private drawImpact({ pos, color }: NonNullable<Renderer['impact']>): void {
    const g = this.ctx;
    g.beginPath();
    g.arc(pos.x, pos.y, 27, 0, Math.PI * 2);
    g.fillStyle = rgba(color, 0.12);
    g.fill();
    g.lineWidth = 2;
    g.strokeStyle = rgba(color, 0.8);
    g.stroke();
  }

  private ghostFrame(s: GameState, view: ViewOptions): GhostFrame | null {
    const pose = view.ghost?.pose;
    if (!pose || view.attract || s.phase !== 'playing') return null;
    const fade = 1 - Math.max(0, s.t - (pose.length - 1) / POSE_HZ);
    const at = poseAt(pose, s.t);
    return at && fade > 0 ? { tag: view.ghost!.tag, pose, at, fade } : null;
  }

  /**
   * The booth #1 run flying beside you: a translucent wireframe drone, its
   * dotted flight trail and a callsign. Cyan and gold, or a dashed sky-blue
   * silhouette with the palette's amber (Okabe-Ito yellow) in accessibility mode.
   */
  private drawGhost(s: GameState, { tag, pose, at, fade }: GhostFrame): void {
    const C = this.palette;
    const g = this.ctx;
    const holo = this.arcBlue;
    const crown = this.gold;
    const hair = Math.max(1.25, 1 / this.k); // at least a CSS px on a phone

    this.bloom(at.x, at.y, 36, holo, 0.2 * fade);
    // flight trail, newest first; dots that would pile up under a hovering drone are skipped
    let prev = at;
    const dot = this.a11y ? 3.5 : 3;
    for (let i = 1; i <= GHOST_TRAIL && s.t - i / POSE_HZ >= 0; i++) {
      const p = poseAt(pose, s.t - i / POSE_HZ)!;
      if (Math.hypot(p.x - at.x, p.y - at.y) < 18 || Math.hypot(p.x - prev.x, p.y - prev.y) < 5) continue;
      prev = p;
      g.fillStyle = rgba(holo, (this.a11y ? 0.95 : 0.8) * (1 - i / (GHOST_TRAIL + 1)) * fade);
      g.fillRect(p.x - dot / 2, p.y - dot / 2, dot, dot);
    }

    g.save();
    g.translate(at.x, at.y);
    g.rotate(at.aim);
    // a shell slightly larger than your drone, so it still reads when you fly through it
    g.scale(1.15, 1.15);
    g.beginPath();
    g.moveTo(18, 0);
    g.lineTo(-11, -12);
    g.lineTo(-6, 0);
    g.lineTo(-11, 12);
    g.closePath();
    g.fillStyle = rgba(holo, 0.1 * fade);
    g.fill();
    if (this.a11y) g.setLineDash([5, 3]);
    g.strokeStyle = rgba(holo, (this.a11y ? 1 : 0.85) * fade);
    g.lineWidth = hair * (this.a11y ? 1.6 : 1.2);
    g.stroke();
    g.setLineDash([]);
    // wireframe: wing struts and a gold spine
    g.lineWidth = hair * 0.7;
    g.strokeStyle = rgba(holo, 0.35 * fade);
    g.beginPath();
    g.moveTo(-11, -12);
    g.lineTo(2, 0);
    g.lineTo(-11, 12);
    g.stroke();
    g.strokeStyle = rgba(crown, 0.9 * fade);
    g.beginPath();
    g.moveTo(-6, 0);
    g.lineTo(18, 0);
    g.stroke();
    if (sinceAction(pose, s.t, POSE_ACTION.shot, 0.1) !== null) {
      g.lineWidth = hair * 1.6;
      g.beginPath();
      g.moveTo(21, 0);
      g.lineTo(34, 0);
      g.stroke();
    }
    const flash = sinceAction(pose, s.t, POSE_ACTION.flash, 0.35);
    if (flash !== null) {
      const grow = this.a11y ? 0.5 : flash / 0.35;
      g.strokeStyle = rgba(holo, 0.8 * (1 - flash / 0.35) * fade);
      g.lineWidth = hair * 1.6;
      g.beginPath();
      g.arc(0, 0, 24 + grow * 24, -TUNING.flashHalfAngle, TUNING.flashHalfAngle);
      g.stroke();
    }
    g.restore();

    const smoke = sinceAction(pose, s.t, POSE_ACTION.smoke, 0.6);
    if (smoke !== null) {
      const grow = this.a11y ? 0.5 : smoke / 0.6;
      g.strokeStyle = rgba(holo, 0.8 * (1 - smoke / 0.6) * fade);
      g.lineWidth = hair;
      g.setLineDash([3, 4]);
      g.beginPath();
      g.arc(at.x, at.y, 22 + grow * 14, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }

    // callsign above the drone, or below where a relay dome or the arena edge would cover it
    const size = Math.round(Math.max(10, 8 / this.k));
    const label = `#1 ${tag}`;
    g.font = `700 ${size}px ${MONO}`;
    const w = Math.ceil(g.measureText(label).width) + 8;
    const h = size + 4;
    const below = at.y < 28 + h || s.relays.some((r) => Math.abs(r.pos.x - at.x) < 46 && at.y > r.pos.y && at.y - r.pos.y < 50 + h);
    const x = clamp(at.x - w / 2, 4, WORLD.w - 4 - w);
    const y = below ? at.y + 22 : at.y - 22 - h;
    g.fillStyle = rgba(C.carbon, 0.72 * fade);
    g.fillRect(x, y, w, h);
    g.fillStyle = rgba(crown, fade);
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    g.fillText(label, x + 4, y + h / 2 + 0.5);
    g.textBaseline = 'alphabetic';
  }

  /** Architectural floor spotlights under each relay: cyan when healthy, crimson pulse under fire, dead metal once breached. */
  private drawRelayFloor(s: GameState, dt: number): void {
    const C = this.palette;
    const g = this.ctx;
    s.relays.forEach((r, i) => {
      const { x, y } = r.pos;
      const heat = Math.max(r.hitFlash > 0 ? 1 : 0, (this.relayHeat[i] ?? 0) - dt * 1.6);
      this.relayHeat[i] = heat;
      if (r.breached) {
        const dead = g.createRadialGradient(x, y, 4, x, y, 96);
        dead.addColorStop(0, 'rgba(3,4,6,0.86)');
        dead.addColorStop(0.55, 'rgba(6,8,11,0.55)');
        dead.addColorStop(1, 'rgba(6,8,11,0)');
        g.fillStyle = dead;
        g.beginPath();
        g.arc(x, y, 96, 0, Math.PI * 2);
        g.fill();
        // scorch fractures radiating from the dead core
        g.strokeStyle = 'rgba(0,0,0,0.75)';
        g.lineWidth = 1.5;
        g.beginPath();
        for (let j = 0; j < 7; j++) {
          const a = hash(i * 31 + j) * Math.PI * 2;
          const l = 34 + hash(i * 17 + j) * 34;
          g.moveTo(x + Math.cos(a) * 14, y + Math.sin(a) * 14);
          g.lineTo(x + Math.cos(a + 0.12) * l * 0.6, y + Math.sin(a + 0.12) * l * 0.6);
          g.lineTo(x + Math.cos(a) * l, y + Math.sin(a) * l);
        }
        g.stroke();
        const ember = 0.05 + Math.max(0, this.wave(this.clock * 2.3 + i)) * 0.06;
        this.bloom(x, y, 60, C.crimson, ember);
        return;
      }
      const health = r.integrity / 100;
      const breathe = 0.85 + this.wave(this.clock * 1.6 + i * 2.1) * 0.15;
      this.bloom(x, y, 170, C.blue, (0.26 + health * 0.26) * breathe * (1 - heat * 0.7));
      this.bloom(x, y, 70, C.blue, (0.2 + health * 0.16) * (1 - heat * 0.6));
      const crit = r.integrity <= 30 ? 0.35 + Math.max(0, this.wave(this.clock * 6 + i)) * 0.25 : 0;
      const red = Math.max(heat * (0.55 + this.wave(this.clock * 18) * 0.25), crit);
      if (red > 0) {
        this.bloom(x, y, 140, C.crimson, red * 0.55);
        this.bloom(x, y, 60, C.crimson, red * 0.4);
      }
    });
  }

  private drawRelays(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    for (const r of s.relays) {
      const { x, y } = r.pos;
      const col = r.integrity > 60 ? C.blue : r.integrity > 30 ? C.amber : C.crimson;
      // machined pedestal: drop shadow, domed cap, specular rim
      g.fillStyle = 'rgba(0,0,0,0.5)';
      g.beginPath();
      g.arc(x + 3, y + 4, 27, 0, Math.PI * 2);
      g.fill();
      const dome = g.createRadialGradient(x - 8, y - 9, 2, x, y, 27);
      dome.addColorStop(0, r.breached ? '#1A1F27' : '#2B3648');
      dome.addColorStop(1, r.breached ? '#07090C' : '#0E141E');
      g.fillStyle = dome;
      g.beginPath();
      g.arc(x, y, 26, 0, Math.PI * 2);
      g.fill();
      g.strokeStyle = 'rgba(255,255,255,0.2)';
      g.lineWidth = 1;
      g.beginPath();
      g.arc(x, y, 25.5, Math.PI * 0.95, Math.PI * 1.65);
      g.stroke();
      g.lineWidth = 1;
      g.strokeStyle = rgba(C.chalk, 0.5);
      g.beginPath();
      g.arc(x, y, 26, 0, Math.PI * 2);
      g.stroke();
      if (r.breached) {
        g.strokeStyle = C.crimson;
        g.lineWidth = 3;
        g.beginPath();
        g.moveTo(x - 12, y - 12);
        g.lineTo(x + 12, y + 12);
        g.moveTo(x + 12, y - 12);
        g.lineTo(x - 12, y + 12);
        g.stroke();
      } else {
        g.strokeStyle = rgba(C.chalk, 0.12);
        g.lineWidth = 4;
        g.beginPath();
        g.arc(x, y, 20, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = col;
        g.beginPath();
        g.arc(x, y, 20, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * r.integrity) / 100);
        g.stroke();
        const pulse = 1 + this.wave(this.clock * 3 + x) * 0.08;
        this.bloom(x, y, 30 * pulse, col, 0.55);
        g.save();
        g.translate(x, y);
        g.rotate(Math.PI / 4);
        g.fillStyle = col;
        g.fillRect(-6 * pulse, -6 * pulse, 12 * pulse, 12 * pulse);
        g.fillStyle = C.floor;
        g.fillRect(-2, -2, 4, 4);
        g.restore();
      }
      if (r.hitFlash > 0) {
        const p = 1 - r.hitFlash / 0.35;
        g.strokeStyle = rgba(C.crimson, r.hitFlash * 2.4);
        g.lineWidth = 2;
        g.beginPath();
        g.arc(x, y, 26 + p * 22, 0, Math.PI * 2);
        g.stroke();
      }
      g.textAlign = 'center';
      g.textBaseline = 'top';
      g.font = `600 10px ${MONO}`;
      g.fillStyle = r.breached ? C.crimson : rgba(C.chalk, 0.85);
      g.fillText(r.breached ? `${r.id} // OFFLINE` : r.id, x, y + 34);
      if (!r.breached) {
        g.fillStyle = col;
        g.font = `500 10px ${MONO}`;
        g.fillText(String(Math.ceil(r.integrity)).padStart(3, '0'), x, y + 47);
      }
    }
    g.textAlign = 'left';
  }

  private drawJammerTethers(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    for (const e of s.enemies) {
      if (e.kind !== 'jammer' || !e.channeling || e.targetRelay < 0) continue;
      const r = s.relays[e.targetRelay].pos;
      g.strokeStyle = rgba(C.amber, 0.75);
      g.lineWidth = 2;
      g.setLineDash([6, 5]);
      g.lineDashOffset = -this.clock * 60;
      g.beginPath();
      g.moveTo(e.pos.x, e.pos.y);
      g.lineTo(r.x, r.y);
      g.stroke();
      g.setLineDash([]);
      // packets travelling from relay to jammer (draining)
      for (let i = 0; i < 3; i++) {
        const t = (this.clock * 0.9 + i / 3) % 1;
        const px = r.x + (e.pos.x - r.x) * t;
        const py = r.y + (e.pos.y - r.y) * t;
        g.fillStyle = C.amber;
        g.fillRect(px - 2, py - 2, 4, 4);
      }
    }
  }

  private drawSniperBeams(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    for (const e of s.enemies) {
      if (e.kind !== 'sniper') continue;
      if (e.confused > 0) {
        const a = e.facing;
        const end = raycast(e.pos, a, 420);
        g.strokeStyle = rgba(C.amber, 0.5);
        g.lineWidth = 1;
        g.setLineDash([3, 5]);
        g.beginPath();
        g.moveTo(e.pos.x, e.pos.y);
        g.lineTo(end.x, end.y);
        g.stroke();
        g.setLineDash([]);
        g.font = `700 12px ${MONO}`;
        g.fillStyle = C.amber;
        g.textAlign = 'center';
        g.fillText('?', e.pos.x, e.pos.y - 20);
        g.textAlign = 'left';
        continue;
      }
      if (e.lock <= 0 || e.lockTarget === null) continue;
      const tp = e.lockTarget === 'player' ? s.player.pos : s.relays[e.lockTarget]?.pos;
      if (!tp) continue;
      const l = Math.min(1, e.lock);
      const blink = l > 0.75 && this.blink(20);
      const ang = Math.atan2(tp.y - e.pos.y, tp.x - e.pos.x);
      const nx = -Math.sin(ang);
      const ny = Math.cos(ang);
      // wedge sightline: razor at the muzzle, wide at the target, narrowing as the lock tightens
      const spread = 1 + (1 - l) * 14;
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = rgba(C.crimson, 0.08 + l * 0.16);
      g.beginPath();
      g.moveTo(e.pos.x + nx * 0.6, e.pos.y + ny * 0.6);
      g.lineTo(tp.x + nx * spread, tp.y + ny * spread);
      g.lineTo(tp.x - nx * spread, tp.y - ny * spread);
      g.lineTo(e.pos.x - nx * 0.6, e.pos.y - ny * 0.6);
      g.closePath();
      g.fill();
      g.strokeStyle = rgba(C.crimson, 0.2 + l * 0.25);
      g.lineWidth = 4 + l * 2;
      g.beginPath();
      g.moveTo(e.pos.x, e.pos.y);
      g.lineTo(tp.x, tp.y);
      g.stroke();
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = blink ? C.chalk : rgba(C.crimson, 0.55 + l * 0.45);
      g.lineWidth = 0.8 + l * 0.8;
      g.beginPath();
      g.moveTo(e.pos.x, e.pos.y);
      g.lineTo(tp.x, tp.y);
      g.stroke();
      // glowing muzzle flare
      const flare = 10 + l * 16 + (blink ? 6 : 0);
      this.bloom(e.pos.x + Math.cos(ang) * 16, e.pos.y + Math.sin(ang) * 16, flare, C.crimson, 0.5 + l * 0.4);
      this.bloom(e.pos.x + Math.cos(ang) * 16, e.pos.y + Math.sin(ang) * 16, flare * 0.35, C.chalk, 0.25 + l * 0.4);
      // closing reticle lock ring on the target
      const rr = 30 - l * 16;
      g.strokeStyle = rgba(C.crimson, 0.4 + l * 0.6);
      g.lineWidth = 1;
      g.beginPath();
      g.arc(tp.x, tp.y, rr, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = blink ? C.chalk : C.crimson;
      g.lineWidth = 1.5;
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + l * 1.2;
        g.moveTo(tp.x + Math.cos(a) * (rr - 4), tp.y + Math.sin(a) * (rr - 4));
        g.lineTo(tp.x + Math.cos(a) * (rr + 8), tp.y + Math.sin(a) * (rr + 8));
      }
      g.stroke();
      if (l > 0.5) this.bloom(tp.x, tp.y, rr, C.crimson, (l - 0.5) * 0.6);
    }
  }

  private drawCores(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    for (const c of s.cores) {
      const { x, y } = c.pos;
      const urgent = c.ttl < 2 && this.blink(8);
      g.save();
      g.translate(x, y);
      g.rotate(this.clock * 1.6);
      g.strokeStyle = C.amber;
      g.lineWidth = 2;
      g.strokeRect(-10, -10, 20, 20);
      g.rotate(-this.clock * 3.2);
      g.fillStyle = urgent ? C.chalk : C.amber;
      g.fillRect(-5, -5, 10, 10);
      g.restore();
      g.strokeStyle = rgba(C.amber, 0.7);
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(x, y, 22, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * c.ttl) / TUNING.coreTtl);
      g.stroke();
      g.font = `600 9px ${MONO}`;
      g.fillStyle = C.amber;
      g.textAlign = 'center';
      g.fillText('OVERCLOCK CORE', x, y - 34);
      g.textAlign = 'left';
    }
  }

  private drawEnemy(e: Enemy): void {
    const C = this.palette;
    const g = this.ctx;
    const flash = e.hitFlash > 0;
    const body = flash ? C.chalk : C.crimson;
    const sIn0 = Math.min(1, e.age / 0.2);
    g.fillStyle = 'rgba(0,0,0,0.42)';
    g.beginPath();
    g.ellipse(e.pos.x + 4, e.pos.y + 5, e.radius * sIn0, e.radius * 0.8 * sIn0, 0, 0, Math.PI * 2);
    g.fill();
    this.bloom(e.pos.x, e.pos.y, e.radius * 2.4, flash ? C.chalk : C.crimson, 0.22);
    g.save();
    g.translate(e.pos.x, e.pos.y);
    // spawn-in scale
    const sIn = Math.min(1, e.age / 0.2);
    g.scale(sIn, sIn);
    g.save();
    g.rotate(e.facing);
    g.lineJoin = 'miter';
    if (this.a11y) this.drawBoldHull(e, body);
    else switch (e.kind) {
      case 'rusher':
        g.fillStyle = body;
        g.beginPath();
        g.moveTo(13, 0);
        g.lineTo(-9, -10);
        g.lineTo(-4, 0);
        g.lineTo(-9, 10);
        g.closePath();
        g.fill();
        break;
      case 'sniper':
        g.strokeStyle = body;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(15, 0);
        g.lineTo(0, -10);
        g.lineTo(-11, 0);
        g.lineTo(0, 10);
        g.closePath();
        g.stroke();
        g.fillStyle = body;
        g.fillRect(-3, -3, 6, 6);
        g.fillRect(15, -1, 8, 2);
        break;
      case 'jammer': {
        g.strokeStyle = body;
        g.lineWidth = 2.5;
        g.beginPath();
        for (let i = 0; i < 6; i++) {
          const a = (i * Math.PI) / 3;
          const px = Math.cos(a) * 15;
          const py = Math.sin(a) * 15;
          if (i === 0) g.moveTo(px, py);
          else g.lineTo(px, py);
        }
        g.closePath();
        g.stroke();
        g.strokeStyle = e.channeling ? C.amber : rgba(C.chalk, 0.4);
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(0, 0, e.channeling ? 6 + this.wave(this.clock * 12) * 2 : 6, 0, Math.PI * 2);
        g.stroke();
        break;
      }
      case 'breacher': {
        g.fillStyle = flash ? C.chalk : C.floor;
        g.strokeStyle = body;
        g.lineWidth = 2;
        g.beginPath();
        g.moveTo(18, 0);
        g.lineTo(0, -12);
        g.lineTo(-14, 0);
        g.lineTo(0, 12);
        g.closePath();
        g.fill();
        g.stroke();
        g.fillStyle = body;
        g.fillRect(-4, -2, 10, 4);
        this.drawShieldArc(e.shield);
        break;
      }
    }
    g.restore();
    // HP pips
    if (e.maxHp > 1) {
      for (let i = 0; i < e.maxHp; i++) {
        g.fillStyle = i < e.hp ? rgba(C.chalk, 0.85) : rgba(C.chalk, 0.15);
        g.fillRect(-e.maxHp * 3 + i * 6, e.radius + 9, 4, 2);
      }
    }
    if (e.kind === 'breacher' && e.exposed > 0 && this.blink(6)) {
      g.font = `700 10px ${MONO}`;
      g.fillStyle = C.amber;
      g.textAlign = 'center';
      g.fillText('2X', 0, -e.radius - 14);
      g.textAlign = 'left';
    }
    if (e.stun > 0) {
      g.strokeStyle = C.blue;
      g.lineWidth = 1.5;
      g.setLineDash([3, 4]);
      g.lineDashOffset = this.clock * 30;
      g.beginPath();
      g.arc(0, 0, e.radius + 7, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
    }
    g.restore();
  }

  /** Breacher front shield: a solid chalk arc, broken into amber dashes once cracked. */
  private drawShieldArc(up: boolean): void {
    const C = this.palette;
    const g = this.ctx;
    g.lineCap = 'butt';
    g.beginPath();
    if (up) {
      g.strokeStyle = C.chalk;
      g.lineWidth = 4;
      g.arc(0, 0, 25, -1.13, 1.13);
    } else {
      g.strokeStyle = rgba(C.amber, 0.8);
      g.lineWidth = 2;
      g.arc(0, 0, 25, -1.13, -0.55);
      g.moveTo(Math.cos(-0.25) * 25, Math.sin(-0.25) * 25);
      g.arc(0, 0, 25, -0.25, 0.2);
      g.moveTo(Math.cos(0.55) * 25, Math.sin(0.55) * 25);
      g.arc(0, 0, 25, 0.55, 1.13);
    }
    g.stroke();
  }

  /**
   * Accessibility silhouettes, told apart by shape alone: rusher = solid
   * triangle (3), sniper = long diamond (4), breacher = heavy pentagon (5),
   * jammer = spoked hexagon (6). All wear a chalk keyline. Drawn in the
   * enemy's local frame, facing +x.
   */
  private drawBoldHull(e: Enemy, body: string): void {
    const C = this.palette;
    const g = this.ctx;
    const trace = (pts: ReadonlyArray<readonly [number, number]>) => {
      g.beginPath();
      pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
      g.closePath();
    };
    const ngon = (n: number, r: number) => trace(Array.from({ length: n }, (_, i) => [Math.cos((i * 2 * Math.PI) / n) * r, Math.sin((i * 2 * Math.PI) / n) * r] as const));
    /** Stroke the current path in the hostile colour inside a chalk keyline. */
    const keyed = (width: number) => {
      g.strokeStyle = C.chalk;
      g.lineWidth = width + 2.5;
      g.stroke();
      g.strokeStyle = body;
      g.lineWidth = width;
      g.stroke();
    };
    switch (e.kind) {
      case 'rusher':
        trace([[15, 0], [-10, -12], [-10, 12]]);
        g.strokeStyle = C.chalk;
        g.lineWidth = 3;
        g.stroke();
        g.fillStyle = body;
        g.fill();
        break;
      case 'sniper':
        g.fillStyle = body;
        g.fillRect(16, -1.5, 12, 3);
        trace([[18, 0], [0, -9], [-15, 0], [0, 9]]);
        keyed(2.5);
        g.fillRect(-3, -3, 6, 6);
        break;
      case 'jammer':
        ngon(6, 15);
        keyed(3);
        g.beginPath();
        for (let i = 0; i < 3; i++) {
          const a = (i * Math.PI) / 3;
          g.moveTo(Math.cos(a) * 15, Math.sin(a) * 15);
          g.lineTo(-Math.cos(a) * 15, -Math.sin(a) * 15);
        }
        g.strokeStyle = body;
        g.lineWidth = 2;
        g.stroke();
        g.beginPath();
        g.arc(0, 0, 5, 0, Math.PI * 2);
        g.fillStyle = e.channeling ? C.amber : C.floor;
        g.fill();
        break;
      case 'breacher':
        ngon(5, 17);
        g.fillStyle = body === C.chalk ? C.chalk : C.floor;
        g.fill();
        keyed(4);
        g.fillStyle = body;
        g.fillRect(-5, -3, 12, 6);
        this.drawShieldArc(e.shield);
        break;
    }
  }

  private drawSmokes(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    const puff = this.puff();
    for (const sm of s.smokes) {
      const age = sm.maxTtl - sm.ttl;
      const a = Math.min(1, sm.ttl / 0.6) * Math.min(1, age / 0.12);
      const r = sm.r * (0.55 + 0.45 * Math.min(1, age / 0.22));
      const { x, y } = sm.pos;
      // dense carbon body (darker core, slightly lifted rim)
      const body = g.createRadialGradient(x - r * 0.15, y - r * 0.2, r * 0.1, x, y, r);
      body.addColorStop(0, `rgba(14,18,24,${(0.94 * a).toFixed(3)})`);
      body.addColorStop(0.75, `rgba(22,28,37,${(0.9 * a).toFixed(3)})`);
      body.addColorStop(1, `rgba(34,42,54,${(0.86 * a).toFixed(3)})`);
      g.fillStyle = body;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.fill();
      g.save();
      g.beginPath();
      g.arc(x, y, r + 3, 0, Math.PI * 2);
      g.clip();
      // layered swirling puffs: two counter-rotating rings of volume
      for (let layer = 0; layer < 2; layer++) {
        const n = layer === 0 ? 7 : 5;
        const dir = layer === 0 ? 1 : -1;
        for (let i = 0; i < n; i++) {
          const ang = sm.id * 1.7 + (i * Math.PI * 2) / n + age * (0.22 + layer * 0.12) * dir;
          const d = r * (layer === 0 ? 0.55 : 0.22) + Math.sin(age * 0.8 + i * 2.3) * r * 0.06;
          const pr = r * (layer === 0 ? 0.5 : 0.42) * (0.9 + 0.1 * Math.sin(age * 1.3 + i));
          g.globalAlpha = (layer === 0 ? 0.42 : 0.3) * a;
          g.drawImage(puff, x + Math.cos(ang) * d - pr, y + Math.sin(ang) * d - pr, pr * 2, pr * 2);
        }
      }
      g.globalAlpha = 1;
      // inner vapor drift: faint teal wisps curling around the core
      g.lineWidth = 1;
      for (let i = 0; i < 4; i++) {
        const base = sm.id + i * 1.6 - age * 0.5;
        g.strokeStyle = rgba(C.mint, (0.06 + (i % 2) * 0.04) * a);
        g.beginPath();
        g.arc(x, y, r * (0.28 + i * 0.15), base, base + 1.1 + (i % 2) * 0.6);
        g.stroke();
      }
      g.restore();
      // crisp emerald-teal perimeter with a soft additive halo
      g.globalCompositeOperation = 'lighter';
      g.strokeStyle = rgba(C.mint, 0.12 * a);
      g.lineWidth = 6;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.stroke();
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = rgba(C.mint, 0.75 * a);
      g.lineWidth = 1.25;
      g.beginPath();
      g.arc(x, y, r, 0, Math.PI * 2);
      g.stroke();
      g.strokeStyle = rgba(C.mint, 0.35 * a);
      g.lineWidth = 1;
      g.setLineDash([4, 6]);
      g.lineDashOffset = -this.clock * 8;
      g.beginPath();
      g.arc(x, y, r + 9, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = rgba(C.chalk, 0.75 * a);
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(x, y, r + 5, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * sm.ttl) / sm.maxTtl);
      g.stroke();
      g.font = `600 9px ${MONO}`;
      g.fillStyle = rgba(C.mint, 0.8 * a);
      g.textAlign = 'center';
      g.fillText(`VEIL ${sm.ttl.toFixed(1)}`, x, y + 3);
      g.textAlign = 'left';
    }
  }

  private drawPlayer(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    const p = s.player;
    // aim line to first wall
    const end = raycast(p.pos, p.aim, 1600);
    g.strokeStyle = rgba(C.chalk, 0.16);
    g.lineWidth = 1;
    g.setLineDash([1, 5]);
    g.beginPath();
    g.moveTo(p.pos.x, p.pos.y);
    g.lineTo(end.x, end.y);
    g.stroke();
    g.setLineDash([]);

    // floor drop shadow (the drone hovers)
    g.save();
    g.translate(p.pos.x + 5, p.pos.y + 7);
    g.rotate(p.aim);
    g.fillStyle = 'rgba(0,0,0,0.45)';
    g.beginPath();
    g.moveTo(17, 0);
    g.lineTo(-10, -11);
    g.lineTo(-5, 0);
    g.lineTo(-10, 11);
    g.closePath();
    g.fill();
    g.restore();

    // cyan thruster plume trailing the movement vector
    const speed = Math.hypot(p.vel.x, p.vel.y);
    if (speed > 12) {
      const back = Math.atan2(-p.vel.y, -p.vel.x);
      const len = 14 + Math.min(1, speed / TUNING.playerSpeed) * 26 * (this.a11y ? 1 : 0.85 + Math.random() * 0.3);
      const bx = p.pos.x + Math.cos(back) * 6;
      const by = p.pos.y + Math.sin(back) * 6;
      const tx = bx + Math.cos(back) * len;
      const ty = by + Math.sin(back) * len;
      const nx = -Math.sin(back) * 5;
      const ny = Math.cos(back) * 5;
      const plume = g.createLinearGradient(bx, by, tx, ty);
      plume.addColorStop(0, rgba(C.chalk, 0.85));
      plume.addColorStop(0.25, rgba(C.blue, 0.6));
      plume.addColorStop(1, rgba(C.blue, 0));
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = plume;
      g.beginPath();
      g.moveTo(bx + nx, by + ny);
      g.quadraticCurveTo(bx + (tx - bx) * 0.4 + nx * 0.9, by + (ty - by) * 0.4 + ny * 0.9, tx, ty);
      g.quadraticCurveTo(bx + (tx - bx) * 0.4 - nx * 0.9, by + (ty - by) * 0.4 - ny * 0.9, bx - nx, by - ny);
      g.closePath();
      g.fill();
      g.globalCompositeOperation = 'source-over';
      this.bloom(bx, by, 16, C.blue, 0.5);
    }
    this.bloom(p.pos.x, p.pos.y, 40, p.overdrive > 0 ? this.gold : C.blue, 0.22);

    g.save();
    g.translate(p.pos.x, p.pos.y);
    g.strokeStyle = rgba(C.chalk, 0.35);
    g.lineWidth = 1;
    g.setLineDash([2, 4]);
    g.lineDashOffset = this.clock * 20;
    g.beginPath();
    g.arc(0, 0, 20, 0, Math.PI * 2);
    g.stroke();
    g.setLineDash([]);
    if (p.overdrive > 0) {
      g.strokeStyle = rgba(C.amber, 0.6 + this.wave(this.clock * 20) * 0.3);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, 25, 0, Math.PI * 2);
      g.stroke();
    }
    if (p.suppressed > 0 && this.blink(16)) {
      g.strokeStyle = C.crimson;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, 16, 0, Math.PI * 2);
      g.stroke();
    }
    g.rotate(p.aim);
    g.translate(-p.recoil * 4, 0);
    g.lineJoin = 'miter';
    // outer hull: brushed gunmetal with a chalk edge
    const hull = g.createLinearGradient(-10, -11, 10, 11);
    hull.addColorStop(0, '#3A475C');
    hull.addColorStop(1, '#151C28');
    g.fillStyle = hull;
    g.strokeStyle = C.chalk;
    g.lineWidth = 1.2;
    g.beginPath();
    g.moveTo(18, 0);
    g.lineTo(-11, -12);
    g.lineTo(-6, 0);
    g.lineTo(-11, 12);
    g.closePath();
    g.fill();
    g.stroke();
    // inner hull: Cloud9-blue energy core
    g.fillStyle = p.suppressed > 0 ? rgba(C.blue, 0.45) : C.blue;
    g.beginPath();
    g.moveTo(12, 0);
    g.lineTo(-6, -6.5);
    g.lineTo(-3, 0);
    g.lineTo(-6, 6.5);
    g.closePath();
    g.fill();
    // specular spine highlight
    g.strokeStyle = 'rgba(255,255,255,0.55)';
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(15, -0.5);
    g.lineTo(-9, -10.5);
    g.stroke();
    g.fillStyle = C.chalk;
    g.fillRect(18, -1, 5 + p.recoil * 3, 2);
    g.restore();
  }

  /** Aim crosshair and its cooldown arcs, drawn last so banners and vignettes never cover the aim. */
  private drawReticle(s: GameState, view: ViewOptions, dt: number): void {
    const C = this.palette;
    const g = this.ctx;
    const hud = reticleHud(s, view.attract, this.palette);
    if (hud) {
      this.readyAge.smoke = hud.smoke.ready ? this.readyAge.smoke + dt : 0;
      this.readyAge.flash = hud.flash.ready ? this.readyAge.flash + dt : 0;
    }
    if (!view.cursor || view.attract) return;
    const { x, y } = view.cursor;
    const arms = (reach: number, width: number, style: string) => {
      g.strokeStyle = style;
      g.lineWidth = width;
      g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        g.moveTo(x + dx * 5, y + dy * 5);
        g.lineTo(x + dx * reach, y + dy * reach);
      }
      g.stroke();
    };
    if (this.a11y) {
      // high contrast: thick chalk arms on a carbon keyline, gold centre block
      arms(16, 6, C.carbon);
      arms(15, 3, '#FFFFFF');
      g.fillStyle = C.carbon;
      g.fillRect(x - 4, y - 4, 8, 8);
      g.fillStyle = C.amber;
      g.fillRect(x - 2.5, y - 2.5, 5, 5);
    } else {
      arms(12, 1.5, C.chalk);
      g.fillStyle = C.blue;
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
    if (!hud) return;

    this.drawAbilityArc(x, y, 'left', hud.smoke, this.readyAge.smoke);
    this.drawAbilityArc(x, y, 'right', hud.flash, this.readyAge.flash);

    // railshot pip: fills from the centre as the coil recharges, wider and amber when the bolt pierces
    const { rail } = hud;
    const w = rail.pierce ? 12 : 8;
    const h = rail.pierce ? 3 : 2;
    const top = y + ARC_RADIUS - 1;
    g.fillStyle = rgba(C.carbon, 0.75);
    g.fillRect(x - w / 2 - 1, top - 1, w + 2, h + 2);
    g.fillStyle = rgba(rail.color, 0.25);
    g.fillRect(x - w / 2, top, w, h);
    g.fillStyle = rgba(rail.color, rail.ready && !rail.pierce ? 0.75 : 1);
    g.fillRect(x - (w * rail.frac) / 2, top, w * rail.frac, h);
  }

  /** One ultra-thin arc that fills upward while recharging and fades to rest once ready. */
  private drawAbilityArc(x: number, y: number, side: 'left' | 'right', arc: AbilityArc, readyAge: number): void {
    const C = this.palette;
    const g = this.ctx;
    const left = side === 'left';
    const foot = left ? Math.PI - ARC_HALF : ARC_HALF;
    const at = (f: number) => foot + (left ? 2 : -2) * ARC_HALF * f;
    const weight = this.a11y ? 1.6 : 1;
    const stroke = (f: number, width: number, style: string) => {
      g.strokeStyle = style;
      g.lineWidth = width * weight;
      g.beginPath();
      g.arc(x, y, ARC_RADIUS, foot, at(f), !left);
      g.stroke();
    };
    const settle = Math.min(1, readyAge / ARC_SETTLE);
    const alpha = arc.ready ? 1 - (1 - ARC_REST) * settle : 1;
    // dark keyline keeps the hairline readable over smoke, relay bloom and wall caps
    stroke(1, 4, rgba(C.carbon, 0.8 * alpha));
    if (arc.ready) {
      stroke(1, 1.5 + (1 - settle), rgba(arc.color, alpha));
      return;
    }
    stroke(1, 1, rgba(arc.color, 0.42));
    stroke(arc.frac, 2, arc.color);
    // leading-edge tick marks where the sweep has reached
    const a = at(arc.frac);
    g.strokeStyle = C.chalk;
    g.lineWidth = 1;
    g.beginPath();
    g.moveTo(x + Math.cos(a) * (ARC_RADIUS - 3), y + Math.sin(a) * (ARC_RADIUS - 3));
    g.lineTo(x + Math.cos(a) * (ARC_RADIUS + 3), y + Math.sin(a) * (ARC_RADIUS + 3));
    g.stroke();
  }

  /**
   * Act II / III broadcast stinger across the upper-center arena. It is painted
   * under every hostile and sightline, so the banner can never hide a threat.
   * Timing comes from engine state (`s.actBanner`).
   */
  private drawActStinger(s: GameState, view: ViewOptions): void {
    const banner = s.actBanner;
    if (!banner || view.attract || s.phase !== 'playing') return;
    const C = this.palette;
    const g = this.ctx;
    const age = TUNING.actBannerSeconds - banner.ttl;
    const alpha = Math.min(1, age / 0.12, banner.ttl / 0.3);
    const open = 1 - Math.pow(1 - Math.min(1, age / 0.24), 3);
    const accent = banner.act === 3 ? C.crimson : C.amber;

    // one line, three weights: "ACT II // " · "MID-ROUND SPLIT" · " — SNIPERS & BREACHERS INBOUND"
    const [head, tail] = banner.label.split(' — ');
    const [act, name] = head.split(' // ');
    const runs = [
      { text: `${act} // `, font: `700 14px ${MONO}`, color: accent, w: 0 },
      { text: name, font: `700 22px ${DISPLAY}`, color: C.chalk, w: 0 },
      { text: ` — ${tail}`, font: `600 12px ${MONO}`, color: rgba(C.chalk, 0.75), w: 0 },
    ];
    for (const run of runs) {
      g.font = run.font;
      run.w = g.measureText(run.text).width;
    }
    const textW = runs.reduce((sum, run) => sum + run.w, 0);

    const cx = WORLD.w / 2;
    const top = 74;
    const h = 40;
    const pw = Math.max(680, Math.ceil(textW) + 96) * (0.35 + 0.65 * open);
    const x0 = Math.round(cx - pw / 2);
    const x1 = Math.round(cx + pw / 2);
    g.globalAlpha = alpha;
    g.fillStyle = rgba(C.carbon, 0.88);
    g.fillRect(x0, top, x1 - x0, h);
    g.fillStyle = accent;
    g.fillRect(x0, top, x1 - x0, 2);
    g.fillRect(x0, top, 4, h);
    g.fillRect(x1 - 4, top, 4, h);
    g.fillStyle = rgba(C.chalk, 0.18);
    g.fillRect(x0, top + h - 1, x1 - x0, 1);
    // architectural ticks stepping outwards on both flanks
    g.fillStyle = rgba(accent, 0.6);
    for (let i = 0; i < 6; i++) {
      const len = i === 0 ? 20 : 12;
      g.fillRect(x0 - 8 - i * 7, top, 1, len);
      g.fillRect(x1 + 7 + i * 7, top, 1, len);
    }
    // type settles in once the plate is wide enough to hold it
    g.globalAlpha = alpha * Math.max(0, Math.min(1, (open - 0.7) / 0.3));
    g.textAlign = 'left';
    g.textBaseline = 'middle';
    let x = cx - textW / 2;
    for (const run of runs) {
      g.font = run.font;
      g.fillStyle = run.color;
      g.fillText(run.text, x, top + h / 2 + 1);
      x += run.w;
    }
    g.textBaseline = 'alphabetic';
    g.globalAlpha = 1;
  }

  private drawTraces(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    g.lineCap = 'round';
    for (const t of s.traces) {
      const a = Math.max(0, t.ttl / 0.14);
      const halo = t.pierce ? this.gold : C.blue;
      const rim = t.pierce ? C.amber : C.blue;
      g.globalCompositeOperation = 'lighter';
      // bloom halo, outer to inner (overdrive bolts burn wider)
      g.strokeStyle = rgba(rim, 0.22 * a);
      g.lineWidth = (t.pierce ? 26 : 18) * a + 3;
      g.beginPath();
      g.moveTo(t.a.x, t.a.y);
      g.lineTo(t.b.x, t.b.y);
      g.stroke();
      g.strokeStyle = rgba(halo, 0.6 * a + 0.1);
      g.lineWidth = (t.pierce ? 10 : 7) * a + 1.5;
      g.stroke();
      // hot-white core
      g.strokeStyle = rgba(C.chalk, a);
      g.lineWidth = t.pierce ? 2.4 : 1.8;
      g.stroke();
      g.globalCompositeOperation = 'source-over';
      this.bloom(t.a.x, t.a.y, 26 * a + 8, halo, 0.85 * a);
      this.bloom(t.b.x, t.b.y, 34 * a + 8, halo, 0.75 * a);
      this.bloom(t.b.x, t.b.y, 8, C.chalk, 0.6 * a);
    }
    g.lineCap = 'butt';
  }

  private drawPulses(s: GameState): void {
    const C = this.palette;
    const g = this.ctx;
    for (const pu of s.pulses) {
      const p = 1 - pu.ttl / 0.35;
      const r = 30 + p * (TUNING.flashRange - 30);
      const h = TUNING.flashHalfAngle;
      const fade = 1 - p;
      // swept cone wash
      const wash = g.createRadialGradient(pu.pos.x, pu.pos.y, 10, pu.pos.x, pu.pos.y, r);
      wash.addColorStop(0, rgba(this.arcBlue, 0));
      wash.addColorStop(0.85, rgba(C.blue, 0.1 * fade));
      wash.addColorStop(1, rgba(this.arcBlue, 0.22 * fade));
      g.globalCompositeOperation = 'lighter';
      g.fillStyle = wash;
      g.beginPath();
      g.moveTo(pu.pos.x, pu.pos.y);
      g.arc(pu.pos.x, pu.pos.y, r, pu.angle - h, pu.angle + h);
      g.closePath();
      g.fill();
      // refraction trail: echo arcs lagging behind the front
      g.lineWidth = 2;
      for (let i = 1; i <= 3; i++) {
        g.strokeStyle = rgba(this.arcBlue, (0.5 - i * 0.12) * fade);
        g.beginPath();
        g.arc(pu.pos.x, pu.pos.y, Math.max(4, r - i * 14 * (0.6 + p)), pu.angle - h, pu.angle + h);
        g.stroke();
      }
      // shockwave front: wide arc-blue bloom + jagged electric filament
      g.strokeStyle = rgba(C.blue, 0.4 * fade);
      g.lineWidth = 10;
      g.beginPath();
      g.arc(pu.pos.x, pu.pos.y, r, pu.angle - h, pu.angle + h);
      g.stroke();
      g.strokeStyle = rgba(C.chalk, fade);
      g.lineWidth = 1.5;
      g.beginPath();
      const segs = 22;
      for (let i = 0; i <= segs; i++) {
        const a = pu.angle - h + (2 * h * i) / segs;
        const jr = r + (i % segs === 0 || this.a11y ? 0 : (Math.random() - 0.5) * 7);
        const px = pu.pos.x + Math.cos(a) * jr;
        const py = pu.pos.y + Math.sin(a) * jr;
        if (i === 0) g.moveTo(px, py);
        else g.lineTo(px, py);
      }
      g.stroke();
      g.globalCompositeOperation = 'source-over';
      g.strokeStyle = rgba(C.chalk, 0.9 * fade);
      g.lineWidth = 2.5;
      g.beginPath();
      g.arc(pu.pos.x, pu.pos.y, r, pu.angle - h, pu.angle + h);
      g.stroke();
    }
  }

  private drawParticles(dt: number): void {
    const g = this.ctx;
    const alive: Particle[] = [];
    for (const p of this.particles) {
      p.life -= dt;
      if (p.life <= 0) continue;
      alive.push(p);
      const a = p.life / p.max;
      g.globalCompositeOperation = p.kind === 'text' ? 'source-over' : 'lighter';
      if (p.kind === 'streak') {
        // afterimage: the tail retracts toward the impact as it decays
        const t = 1 - a;
        const sx = p.x + (p.x2 - p.x) * t * t;
        const sy = p.y + (p.y2 - p.y) * t * t;
        g.strokeStyle = rgba(p.color, 0.3 * a);
        g.lineWidth = p.size * 3 * a + 1;
        g.beginPath();
        g.moveTo(sx, sy);
        g.lineTo(p.x2, p.y2);
        g.stroke();
        g.strokeStyle = rgba(p.color, 0.8 * a);
        g.lineWidth = p.size * 0.8 * a + 0.6;
        g.stroke();
        g.strokeStyle = rgba('#FFFFFF', 0.7 * a * a);
        g.lineWidth = 1;
        g.stroke();
      } else if (p.kind === 'spark') {
        p.x += p.vx * dt;
        p.y += p.vy * dt;
        p.vx *= 0.9;
        p.vy *= 0.9;
        g.strokeStyle = rgba(p.color, a);
        g.lineWidth = p.size;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x - p.vx * 0.03, p.y - p.vy * 0.03);
        g.stroke();
      } else if (p.kind === 'ring') {
        const rr = p.size * (1.15 - a * 0.6);
        g.strokeStyle = rgba(p.color, a * 0.35);
        g.lineWidth = 5;
        g.beginPath();
        g.arc(p.x, p.y, rr, 0, Math.PI * 2);
        g.stroke();
        g.strokeStyle = rgba(p.color, a * 0.95);
        g.lineWidth = 1.5;
        g.stroke();
      } else if (p.kind === 'beam') {
        g.strokeStyle = rgba(p.color, a * 0.4);
        g.lineWidth = p.size * 3 * a + 2;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x2, p.y2);
        g.stroke();
        g.strokeStyle = rgba('#FFFFFF', a);
        g.lineWidth = 1.5;
        g.stroke();
      } else {
        p.y += p.vy * dt;
        g.font = `700 ${p.size}px ${MONO}`;
        g.textAlign = 'center';
        g.fillStyle = rgba(p.color, Math.min(1, a * 1.6));
        g.fillText(p.text, p.x, p.y);
        g.textAlign = 'left';
      }
    }
    g.globalCompositeOperation = 'source-over';
    this.particles = alive.length > 600 ? alive.slice(-600) : alive;
  }

  private drawCallouts(dt: number): void {
    const C = this.palette;
    const g = this.ctx;
    const alive: Callout[] = [];
    g.font = `700 11px ${MONO}`;
    g.textBaseline = 'middle';
    g.textAlign = 'left';
    for (const c of this.callouts) {
      c.life -= dt;
      if (c.life <= 0) continue;
      alive.push(c);
      const p = 1 - c.life / c.max;
      const ease = 1 - (1 - p) * (1 - p);
      const a = Math.min(1, p / 0.1) * Math.min(1, c.life / c.max / 0.4);
      const w = Math.ceil(g.measureText(c.text).width) + 16;
      const h = 18;
      // keep the plate fully inside the arena frame
      const x = Math.max(8, Math.min(WORLD.w - 8 - w, c.x - w / 2));
      const y = Math.max(36, c.y - ease * CALLOUT_RISE);
      g.fillStyle = rgba(C.carbon, 0.82 * a);
      g.fillRect(x, y - h / 2, w, h);
      g.fillStyle = rgba(c.color, a);
      g.fillRect(x, y - h / 2, 2, h);
      g.fillText(c.text, x + 9, y + 0.5);
    }
    g.textBaseline = 'alphabetic';
    this.callouts = alive;
  }

  private drawMinimap(s: GameState, ghost: GhostFrame | null): void {
    const C = this.palette;
    const g = this.ctx;
    const m = MINIMAP;
    const sc = m.w / WORLD.w;
    g.fillStyle = 'rgba(0,0,0,0.5)';
    g.fillRect(m.x + 3, m.y + 3, m.w, m.h);
    g.fillStyle = 'rgba(11,15,23,0.9)';
    g.fillRect(m.x, m.y, m.w, m.h);
    g.strokeStyle = rgba(C.chalk, 0.22);
    g.lineWidth = 1;
    g.strokeRect(m.x + 0.5, m.y + 0.5, m.w - 1, m.h - 1);
    g.fillStyle = 'rgba(255,255,255,0.16)';
    g.fillRect(m.x + 1, m.y + 1, m.w - 2, 1);
    g.fillStyle = rgba(C.chalk, 0.25);
    for (const w of WALLS) g.fillRect(m.x + w.x * sc, m.y + w.y * sc, Math.max(1, w.w * sc), Math.max(1, w.h * sc));
    for (const sm of s.smokes) {
      g.fillStyle = rgba(C.chalk, 0.18);
      g.beginPath();
      g.arc(m.x + sm.pos.x * sc, m.y + sm.pos.y * sc, sm.r * sc, 0, Math.PI * 2);
      g.fill();
    }
    for (const r of s.relays) {
      g.fillStyle = r.breached ? C.crimson : C.blue;
      g.fillRect(m.x + r.pos.x * sc - 2.5, m.y + r.pos.y * sc - 2.5, 5, 5);
    }
    for (const c of s.cores) {
      g.fillStyle = C.amber;
      g.fillRect(m.x + c.pos.x * sc - 2, m.y + c.pos.y * sc - 2, 4, 4);
    }
    if (ghost) {
      g.strokeStyle = rgba(this.arcBlue, 0.9 * ghost.fade);
      g.lineWidth = 1;
      g.beginPath();
      g.arc(m.x + ghost.at.x * sc, m.y + ghost.at.y * sc, 3, 0, Math.PI * 2);
      g.stroke();
    }
    g.fillStyle = C.crimson;
    for (const e of s.enemies) g.fillRect(m.x + e.pos.x * sc - 1.5, m.y + e.pos.y * sc - 1.5, 3, 3);
    g.fillStyle = C.chalk;
    g.beginPath();
    g.arc(m.x + s.player.pos.x * sc, m.y + s.player.pos.y * sc, 2.5, 0, Math.PI * 2);
    g.fill();
    g.font = `600 8px ${MONO}`;
    g.fillStyle = rgba(C.chalk, 0.45);
    g.textBaseline = 'bottom';
    g.fillText('TAC-MAP 1:8', m.x, m.y - 3);
    g.textAlign = 'right';
    g.fillText(`HOSTILES ${String(s.enemies.length).padStart(2, '0')}`, m.x + m.w, m.y - 3);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
  }

  private drawOverlays(s: GameState, view: ViewOptions, dt: number): void {
    const C = this.palette;
    const g = this.ctx;
    const remaining = s.config.duration - s.t;
    if (!view.attract && s.phase === 'playing') this.drawEdgePulse(s, remaining);
    if (!view.attract && remaining <= 10 && s.phase === 'playing') {
      const a = 0.1 + (this.a11y ? 0 : this.beatPulse) * 0.22;
      const grad = g.createRadialGradient(WORLD.w / 2, WORLD.h / 2, WORLD.h * 0.45, WORLD.w / 2, WORLD.h / 2, WORLD.w * 0.7);
      grad.addColorStop(0, rgba(C.crimson, 0));
      grad.addColorStop(1, rgba(C.crimson, a));
      g.fillStyle = grad;
      g.fillRect(0, 0, WORLD.w, WORLD.h);
    }
    if (this.whiteout > 0 && !this.reducedMotion) {
      g.fillStyle = rgba(C.chalk, this.whiteout * 0.5);
      g.fillRect(0, 0, WORLD.w, WORLD.h);
    }
    if (!view.attract && s.t < 1.4 && s.phase === 'playing') {
      const a = Math.min(1, (1.4 - s.t) / 0.4);
      this.drawBannerText('DROP IN', `${MODE_NAMES[s.config.mode]} // ${s.config.seedLabel} // HOLD 3 RELAYS FOR 60.0s`, C.chalk, a);
    } else if (this.banner && !view.attract) {
      this.banner.life -= dt;
      const b = this.banner;
      if (b.life <= 0) this.banner = null;
      else this.drawBannerText(b.title, b.sub, b.color, Math.min(1, b.life / 0.3, (b.max - b.life) / 0.12));
    }
  }

  /**
   * Clutch Overtime (<15s) perimeter heartbeat, plus a slower crimson tension
   * pulse whenever a live relay is critical. Tempo rises as the clock drains.
   */
  private drawEdgePulse(s: GameState, remaining: number): void {
    const C = this.palette;
    const g = this.ctx;
    let amp = 0;
    let inner: string = C.amber;
    if (remaining <= 15 && remaining > 0) {
      const urgency = 1 - remaining / 15;
      const hz = 1 + urgency * 1.4;
      const beat = Math.pow(Math.max(0, this.wave(this.clock * Math.PI * 2 * hz)), 8);
      amp = 0.22 + urgency * 0.2 + beat * 0.38 + (this.a11y ? 0 : this.beatPulse) * 0.25;
      if (remaining <= 7.5) inner = C.crimson;
    }
    const critical = s.relays.some((r) => !r.breached && r.integrity <= 30);
    if (critical) amp = Math.max(amp, 0.06 + Math.pow(Math.max(0, this.wave(this.clock * 2.2)), 4) * 0.14);
    if (amp <= 0) return;
    const D = 34;
    const W = WORLD.w;
    const H = WORLD.h;
    const edge = (x0: number, y0: number, x1: number, y1: number, rx: number, ry: number, rw: number, rh: number) => {
      const grad = g.createLinearGradient(x0, y0, x1, y1);
      grad.addColorStop(0, rgba(C.crimson, amp));
      grad.addColorStop(0.35, rgba(inner, amp * 0.35));
      grad.addColorStop(1, rgba(inner, 0));
      g.fillStyle = grad;
      g.fillRect(rx, ry, rw, rh);
    };
    g.globalCompositeOperation = 'lighter';
    edge(0, 0, 0, D, 0, 0, W, D);
    edge(0, H, 0, H - D, 0, H - D, W, D);
    edge(0, 0, D, 0, 0, 0, D, H);
    edge(W, 0, W - D, 0, W - D, 0, D, H);
    g.globalCompositeOperation = 'source-over';
    g.strokeStyle = rgba(C.crimson, Math.min(1, amp * 1.6));
    g.lineWidth = 2;
    g.strokeRect(1, 1, W - 2, H - 2);
  }

  private drawBannerText(title: string, sub: string, color: string, a: number): void {
    const C = this.palette;
    const g = this.ctx;
    const y = 168;
    g.textAlign = 'center';
    g.fillStyle = rgba(C.carbon, 0.72 * a);
    g.fillRect(0, y - 46, WORLD.w, 76);
    g.fillStyle = rgba(color, a);
    g.fillRect(WORLD.w / 2 - 160, y - 46, 320, 2);
    g.font = `700 40px ${DISPLAY}`;
    g.fillText(title, WORLD.w / 2, y);
    g.font = `500 11px ${MONO}`;
    g.fillStyle = rgba(C.chalk, 0.75 * a);
    g.fillText(sub, WORLD.w / 2, y + 20);
    g.textAlign = 'left';
  }
}
