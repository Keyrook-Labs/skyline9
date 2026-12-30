/**
 * Procedural WebAudio arcade synth. No samples, no speech synthesis.
 * The AudioContext is only created inside a user gesture (unlock()). Without
 * WebAudio every method is a silent no-op.
 */
import type { Act, GameEvent } from './types';

const TENSION = {
  1: { start: 0, period: 0.9, pitch: 110, length: 0.12, gain: 0.035 },
  2: { start: 20, period: 0.54, pitch: 146.83, length: 0.14, gain: 0.05 },
  3: { start: 45, period: 0.66, pitch: 68, length: 0.14, gain: 0.11 },
} as const;

const PENTATONIC = [0, 2, 4, 7, 9];
/** Major-chord semitone steps climbed by consecutive Smoke Veil lock breaks. */
const LOCK_STEPS = [0, 4, 7, 12, 16, 19];
/** Tier-up arpeggio roots for ×2 / ×3 / ×4: up a G major triad. */
const TIER_STEPS = [0, 4, 7];

const semitonesUp = (hz: number, n: number): number => hz * Math.pow(2, n / 12);

/** Pitch of the Nth consecutive lock break (1-based), holding at the top step. */
export const lockBreakFreq = (streak: number): number =>
  semitonesUp(880, LOCK_STEPS[Math.min(LOCK_STEPS.length, Math.max(1, streak)) - 1]);

/** Root note of the tier-up arpeggio for a ×2..×4 multiplier. */
export const tierRootFreq = (mult: number): number =>
  semitonesUp(392, TIER_STEPS[Math.min(TIER_STEPS.length - 1, Math.max(0, mult - 2))]);

export class ArcadeAudio {
  private ctx: AudioContext | null = null;
  private master: GainNode | null = null;
  private noise: AudioBuffer | null = null;
  private lockOsc: OscillatorNode | null = null;
  private lockGain: GainNode | null = null;
  private tensionOsc: OscillatorNode | null = null;
  private tensionGain: GainNode | null = null;
  private tensionAct: Act | null = null;
  private tensionBeat = -1;
  private lastShot = 0;
  private unavailable = false;
  private streak = 0;
  enabled = true;

  /** 'locked' until the first user gesture creates the AudioContext. */
  get state(): AudioContextState | 'locked' {
    return this.ctx ? this.ctx.state : 'locked';
  }

  /** Smoke Veil lock breaks in a row; a sniper hit on the drone or a new match resets it. */
  get lockStreak(): number {
    return this.streak;
  }

  /** Call from a click / keydown handler. Safe to call repeatedly. */
  unlock(): void {
    if (this.ctx) {
      if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => undefined);
      return;
    }
    // a gamepad drop-in is not a user gesture: wait for a click or key instead of creating a blocked context
    if (this.unavailable || globalThis.navigator?.userActivation?.hasBeenActive === false) return;
    const Ctor: typeof AudioContext | undefined =
      globalThis.AudioContext ?? (globalThis as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctor) return;
    try {
      this.build(new Ctor());
    } catch (err) {
      this.unavailable = true;
      console.warn('[skyline9] audio unavailable', err);
    }
  }

  private build(ctx: AudioContext): void {
    const comp = ctx.createDynamicsCompressor();
    comp.threshold.value = -14;
    comp.ratio.value = 6;
    const master = ctx.createGain();
    master.gain.value = this.enabled ? 0.55 : 0;
    master.connect(comp).connect(ctx.destination);
    const buf = ctx.createBuffer(1, ctx.sampleRate, ctx.sampleRate);
    const data = buf.getChannelData(0);
    let seed = 1234567;
    for (let i = 0; i < data.length; i++) {
      seed = (seed * 1664525 + 1013904223) >>> 0;
      data[i] = seed / 2147483648 - 1;
    }
    const lockOsc = ctx.createOscillator();
    lockOsc.type = 'sawtooth';
    lockOsc.frequency.value = 110;
    const lockFilter = ctx.createBiquadFilter();
    lockFilter.type = 'lowpass';
    lockFilter.frequency.value = 700;
    const lockGain = ctx.createGain();
    lockGain.gain.value = 0;
    lockOsc.connect(lockFilter).connect(lockGain).connect(master);
    lockOsc.start();
    const tensionOsc = ctx.createOscillator();
    const tensionGain = ctx.createGain();
    tensionGain.gain.value = 0;
    tensionOsc.connect(tensionGain).connect(master);
    tensionOsc.start();
    Object.assign(this, { ctx, master, noise: buf, lockOsc, lockGain, tensionOsc, tensionGain });
  }

  setEnabled(on: boolean): void {
    this.enabled = on;
    if (!on) this.setTension(null);
    if (this.master && this.ctx) {
      const t = this.ctx.currentTime;
      this.master.gain.cancelScheduledValues(t);
      if (on) this.master.gain.setTargetAtTime(0.55, t, 0.02);
      else this.master.gain.setValueAtTime(0, t);
    }
  }

  /** Read match time once per painted frame. Missed beats are never queued. */
  setTension(act: Act | null, matchTime = 0): void {
    if (!this.ctx || !this.tensionOsc || !this.tensionGain) return;
    const t = this.ctx.currentTime;
    const gain = this.tensionGain.gain;
    if (act === null || !this.enabled || this.ctx.state !== 'running') {
      if (this.tensionAct !== null) {
        gain.cancelScheduledValues(t);
        gain.setValueAtTime(0, t);
      }
      this.tensionAct = null;
      this.tensionBeat = -1;
      return;
    }
    const { start, period, pitch, length, gain: volume } = TENSION[act];
    const elapsed = Math.max(0, matchTime - start) + 1e-9;
    const cycle = Math.floor(elapsed / period);
    const second = act === 3 && elapsed - cycle * period >= 0.16;
    const beat = cycle * 2 + Number(second);
    if (this.tensionAct === act && this.tensionBeat === beat) return;
    this.tensionAct = act;
    this.tensionBeat = beat;

    const freq = act === 2 && cycle % 2 ? pitch * 1.5 : second ? pitch * 0.88 : pitch;
    const peak = volume * (second ? 0.68 : 1) * (matchTime >= 50 ? 0.56 : 1);
    const osc = this.tensionOsc;
    osc.type = act === 2 ? 'triangle' : 'sine';
    osc.frequency.cancelScheduledValues(t);
    osc.frequency.setValueAtTime(freq, t);
    if (act === 3) osc.frequency.exponentialRampToValueAtTime(freq * 0.68, t + length);
    gain.cancelScheduledValues(t);
    gain.setValueAtTime(0.0001, t);
    gain.exponentialRampToValueAtTime(peak, t + 0.012);
    gain.exponentialRampToValueAtTime(0.0001, t + length);
    gain.setValueAtTime(0, t + length + 0.001);
  }

  /** Continuous sniper-lock warning hum, 0..1. */
  setLock(level: number): void {
    if (!this.ctx || !this.lockGain || !this.lockOsc) return;
    const t = this.ctx.currentTime;
    this.lockGain.gain.setTargetAtTime(level > 0 ? 0.04 + level * 0.1 : 0, t, 0.04);
    this.lockOsc.frequency.setTargetAtTime(110 + level * 330, t, 0.05);
  }

  silence(): void {
    this.setLock(0);
    this.setTension(null);
  }

  private tone(freq: number, dur: number, type: OscillatorType, vol: number, slideTo?: number, delay = 0): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.enabled) return;
    const t = ctx.currentTime + delay;
    const o = ctx.createOscillator();
    const g = ctx.createGain();
    o.type = type;
    o.frequency.setValueAtTime(freq, t);
    if (slideTo) o.frequency.exponentialRampToValueAtTime(slideTo, t + dur);
    g.gain.setValueAtTime(0.0001, t);
    g.gain.exponentialRampToValueAtTime(vol, t + 0.004);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    o.connect(g).connect(this.master);
    o.start(t);
    o.stop(t + dur + 0.02);
  }

  private burst(dur: number, vol: number, filter: BiquadFilterType, freq: number, q = 1, sweepTo?: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.noise || !this.enabled) return;
    const t = ctx.currentTime;
    const src = ctx.createBufferSource();
    src.buffer = this.noise;
    const f = ctx.createBiquadFilter();
    f.type = filter;
    f.frequency.setValueAtTime(freq, t);
    if (sweepTo) f.frequency.exponentialRampToValueAtTime(sweepTo, t + dur);
    f.Q.value = q;
    const g = ctx.createGain();
    g.gain.setValueAtTime(vol, t);
    g.gain.exponentialRampToValueAtTime(0.0001, t + dur);
    src.connect(f).connect(g).connect(this.master);
    src.start(t, Math.random() * 0.5);
    src.stop(t + dur + 0.02);
  }

  railshot(pierce: boolean): void {
    const now = performance.now();
    if (now - this.lastShot < 40) return;
    this.lastShot = now;
    this.tone(pierce ? 1900 : 1500, 0.07, 'square', 0.12, 220);
    this.burst(0.05, 0.22, 'highpass', 3200);
    this.tone(90, 0.06, 'sine', 0.25, 45);
  }

  smoke(): void {
    this.burst(0.9, 0.35, 'bandpass', 2400, 0.8, 500);
    this.tone(180, 0.15, 'triangle', 0.12, 80);
  }

  flash(): void {
    this.tone(220, 0.32, 'sawtooth', 0.14, 2400);
    this.tone(660, 0.25, 'square', 0.06, 3200, 0.03);
    this.burst(0.18, 0.18, 'highpass', 1800, 1, 6000);
  }

  combo(n: number): void {
    const deg = PENTATONIC[(n - 1) % 5];
    const oct = Math.min(2, Math.floor((n - 1) / 5));
    const f = 523.25 * Math.pow(2, (deg + oct * 12) / 12);
    this.tone(f, 0.16, 'triangle', 0.16);
    this.tone(f * 2, 0.08, 'sine', 0.05);
  }

  kill(): void {
    this.burst(0.12, 0.25, 'lowpass', 1600, 1, 200);
  }

  tier(mult: number): void {
    const root = tierRootFreq(mult);
    [0, 4, 7, 12].forEach((s, i) => this.tone(semitonesUp(root, s), 0.12, 'square', 0.07, undefined, i * 0.05));
    // ×3 and ×4 add a soft shimmer two octaves over the root
    if (mult >= 3) this.tone(root * 4, 0.22, 'sine', 0.02 * (mult - 2), undefined, 0.15);
  }

  /** Falling zap; from the second break in a streak a quiet fifth rings on top. */
  private lockBreak(streak: number): void {
    const f = lockBreakFreq(streak);
    this.tone(f, 0.18, 'triangle', 0.1, f / 4);
    if (streak > 1) this.tone(f * 1.5, 0.14, 'sine', 0.045, undefined, 0.04);
  }

  heartbeat(intensity: number): void {
    this.tone(62, 0.14, 'sine', 0.5 + intensity * 0.3, 40);
    this.tone(58, 0.12, 'sine', 0.35 + intensity * 0.2, 38, 0.16);
  }

  /** Act-break stinger: a detuned low-brass swell (saws + fifth) through a low-pass that opens, then closes. */
  private brass(root: number): void {
    const ctx = this.ctx;
    if (!ctx || !this.master || !this.enabled) return;
    const t = ctx.currentTime;
    const filter = ctx.createBiquadFilter();
    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(180, t);
    filter.frequency.exponentialRampToValueAtTime(820, t + 0.11);
    filter.frequency.exponentialRampToValueAtTime(220, t + 0.9);
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0.0001, t);
    gain.gain.exponentialRampToValueAtTime(0.09, t + 0.08);
    gain.gain.exponentialRampToValueAtTime(0.0001, t + 0.95);
    filter.connect(gain).connect(this.master);
    for (const freq of [root, root * 1.006, root * 1.5]) {
      const o = ctx.createOscillator();
      o.type = 'sawtooth';
      o.frequency.setValueAtTime(freq, t);
      o.connect(filter);
      o.start(t);
      o.stop(t + 1);
    }
  }

  playEvent(ev: GameEvent): void {
    switch (ev.type) {
      case 'shot':
        return this.railshot(ev.pierce);
      case 'smoke':
        return this.smoke();
      case 'flash':
        return this.flash();
      case 'kill':
        this.kill();
        return this.combo(ev.combo);
      case 'comboTier':
        return this.tier(ev.multiplier);
      case 'deflect':
        return this.tone(2600, 0.05, 'square', 0.08, 1800);
      case 'crack':
        return this.burst(0.2, 0.3, 'bandpass', 900, 2);
      case 'lockBroken':
        this.streak += 1;
        return this.lockBreak(this.streak);
      case 'sniperFire':
        this.burst(0.25, 0.35, 'lowpass', 900, 1, 120);
        return this.tone(140, 0.2, 'sawtooth', 0.18, 40);
      case 'playerHit':
        this.streak = 0;
        return this.tone(180, 0.35, 'square', 0.14, 60);
      case 'breach':
        this.tone(110, 0.6, 'sawtooth', 0.22, 40);
        return this.burst(0.5, 0.3, 'lowpass', 600, 1, 80);
      case 'relayHit':
        if (ev.amount >= 5) this.tone(300, 0.1, 'square', 0.06, 200);
        return;
      case 'core':
        [0, 7, 12, 19].forEach((s, i) => this.tone(659 * Math.pow(2, s / 12), 0.1, 'square', 0.08, undefined, i * 0.045));
        return;
      case 'heartbeat':
        return this.heartbeat(ev.intensity);
      case 'act':
        // Act II on G2; Act III drops to E2 so Clutch Overtime lands heavier
        return this.brass(ev.act === 3 ? 82.41 : 98);
      case 'end':
        this.silence();
        if (ev.survived) [0, 4, 7, 12, 16].forEach((s, i) => this.tone(523.25 * Math.pow(2, s / 12), 0.22, 'triangle', 0.14, undefined, i * 0.09));
        else this.tone(220, 0.8, 'sawtooth', 0.16, 55);
        return;
      default:
        return;
    }
  }

  start(): void {
    this.streak = 0;
    this.setTension(null);
    this.tone(330, 0.08, 'square', 0.1);
    this.tone(660, 0.12, 'square', 0.1, undefined, 0.08);
  }

  /** Celebratory brass/triangle stinger when a live challenger overtakes the booth #1 record. */
  crown(): void {
    [0, 4, 7, 12].forEach((semi, i) =>
      this.tone(587.33 * Math.pow(2, semi / 12), 0.16, 'triangle', 0.12, undefined, i * 0.065),
    );
  }
}
