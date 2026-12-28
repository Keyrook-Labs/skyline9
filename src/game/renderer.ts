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
  raycast,
} from './arena';
import { ACT_NAMES, TUNING } from './engine';
import type { Act, Enemy, GameEvent, GameState, Vec } from './types';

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

export const MONO = '"JetBrains Mono", ui-monospace, "SF Mono", Menlo, Consolas, monospace';
export const DISPLAY = '"Space Grotesk", "Helvetica Neue", Helvetica, Arial, sans-serif';

const rgba = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${Math.max(0, Math.min(1, a)).toFixed(3)})`;
};

interface Particle {
  kind: 'spark' | 'ring' | 'text' | 'beam';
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

interface ActTick {
  act: Act;
  life: number;
  max: number;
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
}

const ROMAN = ['', 'I', 'II', 'III'];

export class Renderer {
  private ctx: CanvasRenderingContext2D;
  private dpr = 1;
  private cssW = 0;
  private cssH = 0;
  private k = 1;
  private ox = 0;
  private oy = 0;
  private staticLayer: HTMLCanvasElement | null = null;
  private particles: Particle[] = [];
  private banner: Banner | null = null;
  private callouts: Callout[] = [];
  private actTick: ActTick | null = null;
  private shake = 0;
  private whiteout = 0;
  private beatPulse = 0;
  private clock = 0;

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
    this.k = Math.min(w / WORLD.w, h / WORLD.h);
    this.ox = (w - WORLD.w * this.k) / 2;
    this.oy = (h - WORLD.h * this.k) / 2;
    this.staticLayer = this.buildStatic();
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
    this.actTick = null;
    this.shake = 0;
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
    const C = PALETTE;
    for (const ev of events) {
      switch (ev.type) {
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
          if (ev.multiplier >= 3) this.showBanner(`×${ev.multiplier} OVERDRIVE`, 'PIERCING RAILSHOT ONLINE', C.amber, 1.1);
          break;
        case 'smoke':
          this.ring(ev.pos.x, ev.pos.y, ev.r, C.chalk, 0.35);
          break;
        case 'flash':
          this.shake = Math.max(this.shake, 2);
          break;
        case 'stun':
          this.ring(ev.pos.x, ev.pos.y, 22, C.blue, 0.3);
          break;
        case 'crack':
          this.spark(ev.pos.x, ev.pos.y, 0, Math.PI * 2, 12, C.amber, 260);
          this.callout(ev.pos.x, ev.pos.y - 30, 'SHIELD CRACKED ×2', C.amber);
          break;
        case 'jamCancel':
          this.ring(ev.pos.x, ev.pos.y, 34, C.blue, 0.45);
          this.callout(ev.pos.x, ev.pos.y - 30, `JAM CUT +${ev.points}`, C.chalk);
          break;
        case 'lockBroken':
          this.ring(ev.pos.x, ev.pos.y, 30, C.mint, 0.5);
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
          this.ring(ev.pos.x, ev.pos.y, 60, C.amber, 0.5);
          this.text(ev.pos.x, ev.pos.y + 34, `+${TUNING.coreBonus}`, C.amber, 11, 0.7);
          this.callout(ev.pos.x, ev.pos.y - 32, 'OVERDRIVE // CD RESET', C.amber);
          break;
        case 'act':
          this.actTick = { act: ev.act, life: 2.4, max: 2.4 };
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

  private buildStatic(): HTMLCanvasElement {
    const C = PALETTE;
    const c = document.createElement('canvas');
    const k = this.k * this.dpr;
    c.width = Math.ceil(WORLD.w * k);
    c.height = Math.ceil(WORLD.h * k);
    const g = c.getContext('2d');
    if (!g) return c;
    g.scale(k, k);
    const hair = 1 / k;
    g.fillStyle = C.floor;
    g.fillRect(0, 0, WORLD.w, WORLD.h);

    // minor / major grid
    g.lineWidth = hair;
    g.strokeStyle = rgba(C.chalk, 0.03);
    g.beginPath();
    for (let x = 40; x < WORLD.w; x += 40) {
      g.moveTo(x, 0);
      g.lineTo(x, WORLD.h);
    }
    for (let y = 40; y < WORLD.h; y += 40) {
      g.moveTo(0, y);
      g.lineTo(WORLD.w, y);
    }
    g.stroke();
    g.strokeStyle = rgba(C.chalk, 0.065);
    g.beginPath();
    for (let x = 160; x < WORLD.w; x += 160) {
      g.moveTo(x, 0);
      g.lineTo(x, WORLD.h);
    }
    for (let y = 120; y < WORLD.h; y += 120) {
      g.moveTo(0, y);
      g.lineTo(WORLD.w, y);
    }
    g.stroke();
    // crosses at major intersections
    g.strokeStyle = rgba(C.chalk, 0.22);
    g.lineWidth = 1;
    g.beginPath();
    for (let x = 160; x < WORLD.w; x += 160)
      for (let y = 120; y < WORLD.h; y += 120) {
        g.moveTo(x - 4, y);
        g.lineTo(x + 4, y);
        g.moveTo(x, y - 4);
        g.lineTo(x, y + 4);
      }
    g.stroke();

    // blueprint coordinates
    g.font = `500 9px ${MONO}`;
    g.fillStyle = rgba(C.chalk, 0.26);
    g.textBaseline = 'top';
    for (let x = 160; x < WORLD.w; x += 160) g.fillText(String(x).padStart(4, '0'), x + 4, 6);
    'ABCDE'.split('').forEach((ch, i) => g.fillText(ch, 6, 120 * (i + 1) + 4));

    // relay sightlines
    g.setLineDash([2, 6]);
    g.strokeStyle = rgba(C.blue, 0.28);
    g.lineWidth = 1;
    g.beginPath();
    const [a, b, cc] = RELAYS.map((r) => r.pos);
    g.moveTo(a.x, a.y);
    g.lineTo(b.x, b.y);
    g.lineTo(cc.x, cc.y);
    g.moveTo(a.x, a.y);
    g.lineTo(cc.x, cc.y);
    g.stroke();
    // capture zones
    g.strokeStyle = rgba(C.chalk, 0.12);
    for (const r of RELAYS) {
      g.beginPath();
      g.arc(r.pos.x, r.pos.y, 64, 0, Math.PI * 2);
      g.stroke();
    }
    g.setLineDash([]);

    // walls with hatch
    for (const w of WALLS) {
      g.fillStyle = C.wall;
      g.fillRect(w.x, w.y, w.w, w.h);
      g.save();
      g.beginPath();
      g.rect(w.x, w.y, w.w, w.h);
      g.clip();
      g.strokeStyle = rgba(C.chalk, 0.09);
      g.lineWidth = 1;
      g.beginPath();
      for (let d = -w.h; d < w.w + w.h; d += 6) {
        g.moveTo(w.x + d, w.y);
        g.lineTo(w.x + d - w.h, w.y + w.h);
      }
      g.stroke();
      g.restore();
      g.strokeStyle = rgba(C.chalk, 0.6);
      g.lineWidth = 1;
      g.strokeRect(w.x + 0.5, w.y + 0.5, w.w - 1, w.h - 1);
    }

    // sniper perches: crimson corner brackets
    g.strokeStyle = rgba(C.crimson, 0.35);
    g.lineWidth = 1;
    for (const p of SNIPER_PERCHES) {
      const s = 14;
      g.beginPath();
      for (const [sx, sy] of [[-1, -1], [1, -1], [1, 1], [-1, 1]] as const) {
        g.moveTo(p.x + sx * s, p.y + sy * (s - 5));
        g.lineTo(p.x + sx * s, p.y + sy * s);
        g.lineTo(p.x + sx * (s - 5), p.y + sy * s);
      }
      g.stroke();
    }
    // spawn lanes: small chevrons pointing inward
    g.strokeStyle = rgba(C.crimson, 0.28);
    for (const p of SPAWN_POINTS) {
      const ang = Math.atan2(WORLD.h / 2 - p.y, WORLD.w / 2 - p.x);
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

    // frame + corner brackets
    g.strokeStyle = rgba(C.chalk, 0.18);
    g.lineWidth = 1;
    g.strokeRect(0.5, 0.5, WORLD.w - 1, WORLD.h - 1);
    g.strokeStyle = rgba(C.chalk, 0.75);
    g.lineWidth = 2;
    const L = 22;
    g.beginPath();
    for (const [x, y, sx, sy] of [[1, 1, 1, 1], [WORLD.w - 1, 1, -1, 1], [WORLD.w - 1, WORLD.h - 1, -1, -1], [1, WORLD.h - 1, 1, -1]] as const) {
      g.moveTo(x, y + sy * L);
      g.lineTo(x, y);
      g.lineTo(x + sx * L, y);
    }
    g.stroke();
    return c;
  }

  // ------------------------------------------------------------------- draw

  draw(s: GameState, view: ViewOptions): void {
    const C = PALETTE;
    const g = this.ctx;
    const dt = Math.min(0.05, view.frameDt);
    this.clock += dt;
    this.shake *= Math.pow(0.0009, dt);
    if (this.shake < 0.05) this.shake = 0;
    this.whiteout = Math.max(0, this.whiteout - dt);
    this.beatPulse = Math.max(0, this.beatPulse - dt * 3);

    g.setTransform(1, 0, 0, 1, 0, 0);
    g.fillStyle = C.carbon;
    g.fillRect(0, 0, this.canvas.width, this.canvas.height);
    const sx = (Math.random() - 0.5) * this.shake * 2;
    const sy = (Math.random() - 0.5) * this.shake * 2;
    const k = this.k * this.dpr;
    g.setTransform(k, 0, 0, k, (this.ox + sx) * this.dpr, (this.oy + sy) * this.dpr);
    if (this.staticLayer) g.drawImage(this.staticLayer, 0, 0, WORLD.w, WORLD.h);

    this.drawRelays(s);
    this.drawJammerTethers(s);
    this.drawSniperBeams(s);
    this.drawCores(s);
    for (const e of s.enemies) this.drawEnemy(e);
    this.drawSmokes(s);
    this.drawPlayer(s, view);
    this.drawTraces(s);
    this.drawPulses(s);
    this.drawParticles(dt);
    this.drawCallouts(dt);
    this.drawMinimap(s);
    this.drawOverlays(s, view, dt);
  }

  private drawRelays(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    for (const r of s.relays) {
      const { x, y } = r.pos;
      const col = r.integrity > 60 ? C.blue : r.integrity > 30 ? C.amber : C.crimson;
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
        const pulse = 1 + Math.sin(this.clock * 3 + x) * 0.08;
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
    const C = PALETTE;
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
    const C = PALETTE;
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
      const blink = l > 0.75 && Math.floor(this.clock * 20) % 2 === 0;
      // outer telegraph band narrows as the lock tightens
      g.strokeStyle = rgba(C.crimson, 0.1 + l * 0.22);
      g.lineWidth = 2 + (1 - l) * 16;
      g.beginPath();
      g.moveTo(e.pos.x, e.pos.y);
      g.lineTo(tp.x, tp.y);
      g.stroke();
      g.strokeStyle = blink ? C.chalk : rgba(C.crimson, 0.45 + l * 0.55);
      g.lineWidth = 1 + l;
      g.beginPath();
      g.moveTo(e.pos.x, e.pos.y);
      g.lineTo(tp.x, tp.y);
      g.stroke();
      // closing reticle on the target
      const rr = 30 - l * 18;
      g.strokeStyle = C.crimson;
      g.lineWidth = 1.5;
      g.beginPath();
      for (let i = 0; i < 4; i++) {
        const a = (i * Math.PI) / 2 + l * 1.2;
        g.moveTo(tp.x + Math.cos(a) * rr, tp.y + Math.sin(a) * rr);
        g.lineTo(tp.x + Math.cos(a) * (rr + 7), tp.y + Math.sin(a) * (rr + 7));
      }
      g.stroke();
    }
  }

  private drawCores(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    for (const c of s.cores) {
      const { x, y } = c.pos;
      const urgent = c.ttl < 2 && Math.floor(this.clock * 8) % 2 === 0;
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
    const C = PALETTE;
    const g = this.ctx;
    const flash = e.hitFlash > 0;
    const body = flash ? C.chalk : C.crimson;
    g.save();
    g.translate(e.pos.x, e.pos.y);
    // spawn-in scale
    const sIn = Math.min(1, e.age / 0.2);
    g.scale(sIn, sIn);
    g.save();
    g.rotate(e.facing);
    g.lineJoin = 'miter';
    switch (e.kind) {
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
        g.arc(0, 0, e.channeling ? 6 + Math.sin(this.clock * 12) * 2 : 6, 0, Math.PI * 2);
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
        if (e.shield) {
          g.strokeStyle = C.chalk;
          g.lineWidth = 4;
          g.lineCap = 'butt';
          g.beginPath();
          g.arc(0, 0, 25, -1.13, 1.13);
          g.stroke();
        } else {
          g.strokeStyle = rgba(C.amber, 0.8);
          g.lineWidth = 2;
          g.beginPath();
          g.arc(0, 0, 25, -1.13, -0.55);
          g.moveTo(Math.cos(-0.25) * 25, Math.sin(-0.25) * 25);
          g.arc(0, 0, 25, -0.25, 0.2);
          g.moveTo(Math.cos(0.55) * 25, Math.sin(0.55) * 25);
          g.arc(0, 0, 25, 0.55, 1.13);
          g.stroke();
        }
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
    if (e.kind === 'breacher' && e.exposed > 0 && Math.floor(this.clock * 6) % 2 === 0) {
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

  private drawSmokes(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    for (const sm of s.smokes) {
      const age = sm.maxTtl - sm.ttl;
      const a = Math.min(1, sm.ttl / 0.6) * Math.min(1, age / 0.12);
      const r = sm.r * (0.55 + 0.45 * Math.min(1, age / 0.22));
      g.save();
      g.beginPath();
      g.arc(sm.pos.x, sm.pos.y, r, 0, Math.PI * 2);
      g.fillStyle = `rgba(30,36,47,${(0.88 * a).toFixed(3)})`;
      g.fill();
      g.clip();
      for (let i = 0; i < 7; i++) {
        const ang = sm.id * 1.7 + i * 0.9 + age * 0.15 * (i % 2 ? 1 : -1);
        const d = r * (0.3 + ((i * 37 + sm.id * 13) % 10) / 22);
        g.fillStyle = `rgba(46,54,68,${(0.45 * a).toFixed(3)})`;
        g.beginPath();
        g.arc(sm.pos.x + Math.cos(ang) * d, sm.pos.y + Math.sin(ang) * d, r * 0.42, 0, Math.PI * 2);
        g.fill();
      }
      g.restore();
      g.strokeStyle = rgba(C.chalk, 0.35 * a);
      g.lineWidth = 1;
      g.setLineDash([4, 6]);
      g.lineDashOffset = -this.clock * 8;
      g.beginPath();
      g.arc(sm.pos.x, sm.pos.y, r, 0, Math.PI * 2);
      g.stroke();
      g.setLineDash([]);
      g.strokeStyle = rgba(C.chalk, 0.7 * a);
      g.lineWidth = 1.5;
      g.beginPath();
      g.arc(sm.pos.x, sm.pos.y, r + 5, -Math.PI / 2, -Math.PI / 2 + (Math.PI * 2 * sm.ttl) / sm.maxTtl);
      g.stroke();
      g.font = `500 9px ${MONO}`;
      g.fillStyle = rgba(C.chalk, 0.55 * a);
      g.textAlign = 'center';
      g.fillText(`VEIL ${sm.ttl.toFixed(1)}`, sm.pos.x, sm.pos.y + 3);
      g.textAlign = 'left';
    }
  }

  private drawPlayer(s: GameState, view: ViewOptions): void {
    const C = PALETTE;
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
      g.strokeStyle = rgba(C.amber, 0.6 + Math.sin(this.clock * 20) * 0.3);
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, 25, 0, Math.PI * 2);
      g.stroke();
    }
    if (p.suppressed > 0 && Math.floor(this.clock * 16) % 2 === 0) {
      g.strokeStyle = C.crimson;
      g.lineWidth = 2;
      g.beginPath();
      g.arc(0, 0, 16, 0, Math.PI * 2);
      g.stroke();
    }
    g.rotate(p.aim);
    g.translate(-p.recoil * 4, 0);
    g.fillStyle = p.suppressed > 0 ? rgba(C.blue, 0.5) : C.blue;
    g.strokeStyle = C.chalk;
    g.lineWidth = 1.2;
    g.lineJoin = 'miter';
    g.beginPath();
    g.moveTo(17, 0);
    g.lineTo(-10, -11);
    g.lineTo(-5, 0);
    g.lineTo(-10, 11);
    g.closePath();
    g.fill();
    g.stroke();
    g.fillStyle = C.chalk;
    g.fillRect(17, -1, 5 + p.recoil * 3, 2);
    g.restore();

    if (view.cursor && !view.attract) {
      const { x, y } = view.cursor;
      g.strokeStyle = C.chalk;
      g.lineWidth = 1.5;
      g.beginPath();
      for (const [dx, dy] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        g.moveTo(x + dx * 5, y + dy * 5);
        g.lineTo(x + dx * 12, y + dy * 12);
      }
      g.stroke();
      g.fillStyle = C.blue;
      g.fillRect(x - 1.5, y - 1.5, 3, 3);
    }
  }

  private drawTraces(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    g.lineCap = 'round';
    for (const t of s.traces) {
      const a = t.ttl / 0.14;
      g.strokeStyle = rgba(t.pierce ? C.amber : C.blue, 0.55 * a);
      g.lineWidth = 7 * a;
      g.beginPath();
      g.moveTo(t.a.x, t.a.y);
      g.lineTo(t.b.x, t.b.y);
      g.stroke();
      g.strokeStyle = rgba(C.chalk, a);
      g.lineWidth = 1.6;
      g.beginPath();
      g.moveTo(t.a.x, t.a.y);
      g.lineTo(t.b.x, t.b.y);
      g.stroke();
    }
    g.lineCap = 'butt';
  }

  private drawPulses(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    for (const pu of s.pulses) {
      const p = 1 - pu.ttl / 0.35;
      const r = 30 + p * (TUNING.flashRange - 30);
      const h = TUNING.flashHalfAngle;
      g.fillStyle = rgba(C.blue, 0.12 * (1 - p));
      g.beginPath();
      g.moveTo(pu.pos.x, pu.pos.y);
      g.arc(pu.pos.x, pu.pos.y, r, pu.angle - h, pu.angle + h);
      g.closePath();
      g.fill();
      g.strokeStyle = rgba(C.chalk, 1 - p);
      g.lineWidth = 3;
      g.beginPath();
      g.arc(pu.pos.x, pu.pos.y, r, pu.angle - h, pu.angle + h);
      g.stroke();
      g.strokeStyle = rgba(C.blue, 0.8 * (1 - p));
      g.lineWidth = 1;
      g.beginPath();
      g.arc(pu.pos.x, pu.pos.y, r * 0.8, pu.angle - h, pu.angle + h);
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
      if (p.kind === 'spark') {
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
        g.strokeStyle = rgba(p.color, a * 0.9);
        g.lineWidth = 1.5;
        g.beginPath();
        g.arc(p.x, p.y, p.size * (1.15 - a * 0.6), 0, Math.PI * 2);
        g.stroke();
      } else if (p.kind === 'beam') {
        g.strokeStyle = rgba(p.color, a);
        g.lineWidth = p.size * a + 1;
        g.beginPath();
        g.moveTo(p.x, p.y);
        g.lineTo(p.x2, p.y2);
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
    this.particles = alive.length > 600 ? alive.slice(-600) : alive;
  }

  private drawCallouts(dt: number): void {
    const C = PALETTE;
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

  private drawActTick(dt: number): void {
    const t = this.actTick;
    if (!t) return;
    t.life -= dt;
    if (t.life <= 0) {
      this.actTick = null;
      return;
    }
    const C = PALETTE;
    const g = this.ctx;
    const age = t.max - t.life;
    const a = Math.min(1, age / 0.15, t.life / 0.5);
    const color = t.act === 3 ? C.crimson : C.chalk;
    const label = `ACT ${ROMAN[t.act]} · ${ACT_NAMES[t.act]}`;
    // hairline sweeps across the top edge, then the label plate settles in
    const sweep = Math.min(1, age / 0.35);
    g.fillStyle = rgba(color, 0.85 * a);
    g.fillRect(WORLD.w / 2 - (WORLD.w / 2) * sweep, 0, WORLD.w * sweep, 2);
    g.font = `600 11px ${MONO}`;
    const tw = Math.ceil(g.measureText(label).width);
    const pw = tw + 40;
    const px = WORLD.w / 2 - pw / 2;
    g.fillStyle = rgba(C.carbon, 0.9 * a);
    g.fillRect(px, 2, pw, 22);
    g.strokeStyle = rgba(color, 0.5 * a);
    g.lineWidth = 1;
    g.beginPath();
    // architectural ticks on both flanks
    for (let i = 0; i < 6; i++) {
      const len = i === 0 ? 8 : 4;
      g.moveTo(px - 6 - i * 7 + 0.5, 2);
      g.lineTo(px - 6 - i * 7 + 0.5, 2 + len);
      g.moveTo(px + pw + 6 + i * 7 - 0.5, 2);
      g.lineTo(px + pw + 6 + i * 7 - 0.5, 2 + len);
    }
    g.moveTo(px + 0.5, 2);
    g.lineTo(px + 0.5, 24);
    g.moveTo(px + pw - 0.5, 2);
    g.lineTo(px + pw - 0.5, 24);
    g.stroke();
    g.fillStyle = rgba(color, a);
    g.textAlign = 'center';
    g.textBaseline = 'middle';
    g.fillText(label, WORLD.w / 2, 13.5);
    g.textAlign = 'left';
    g.textBaseline = 'alphabetic';
  }

  private drawMinimap(s: GameState): void {
    const C = PALETTE;
    const g = this.ctx;
    const m = MINIMAP;
    const sc = m.w / WORLD.w;
    g.fillStyle = rgba(C.carbon, 0.86);
    g.fillRect(m.x, m.y, m.w, m.h);
    g.strokeStyle = rgba(C.chalk, 0.3);
    g.lineWidth = 1;
    g.strokeRect(m.x + 0.5, m.y + 0.5, m.w - 1, m.h - 1);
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
    const C = PALETTE;
    const g = this.ctx;
    const remaining = s.config.duration - s.t;
    if (!view.attract && remaining <= 10 && s.phase === 'playing') {
      const a = 0.1 + this.beatPulse * 0.22;
      const grad = g.createRadialGradient(WORLD.w / 2, WORLD.h / 2, WORLD.h * 0.45, WORLD.w / 2, WORLD.h / 2, WORLD.w * 0.7);
      grad.addColorStop(0, rgba(C.crimson, 0));
      grad.addColorStop(1, rgba(C.crimson, a));
      g.fillStyle = grad;
      g.fillRect(0, 0, WORLD.w, WORLD.h);
    }
    if (this.whiteout > 0) {
      g.fillStyle = rgba(C.chalk, this.whiteout * 0.5);
      g.fillRect(0, 0, WORLD.w, WORLD.h);
    }
    this.drawActTick(dt);
    if (!view.attract && s.t < 1.4 && s.phase === 'playing') {
      const a = Math.min(1, (1.4 - s.t) / 0.4);
      this.drawBannerText('DROP IN', `${s.config.mode === 'daily' ? 'DAILY SEED' : 'OPEN PLAY'} // ${s.config.seedLabel} // HOLD 3 RELAYS FOR 60.0s`, C.chalk, a);
    } else if (this.banner && !view.attract) {
      this.banner.life -= dt;
      const b = this.banner;
      if (b.life <= 0) this.banner = null;
      else this.drawBannerText(b.title, b.sub, b.color, Math.min(1, b.life / 0.3, (b.max - b.life) / 0.12));
    }
  }

  private drawBannerText(title: string, sub: string, color: string, a: number): void {
    const C = PALETTE;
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
