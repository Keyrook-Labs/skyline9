/** Immutable configuration and plain-data state contracts for the SKYLINE 9 engine. */

export interface Vec {
  x: number;
  y: number;
}

export interface Rect {
  readonly x: number;
  readonly y: number;
  readonly w: number;
  readonly h: number;
}

export type RelayId = 'ALPHA' | 'CENTER' | 'BRAVO';
export type EnemyKind = 'rusher' | 'sniper' | 'jammer' | 'breacher';
export type RunMode = 'daily' | 'open' | 'challenge' | 'attract';
export type Phase = 'playing' | 'over';
export type Act = 1 | 2 | 3;
export type Rank = 'S+' | 'S' | 'A' | 'B' | 'C';

export interface GameConfig {
  readonly seed: number;
  readonly seedLabel: string;
  readonly mode: RunMode;
  /** Match length in seconds. */
  readonly duration: number;
  /** Fixed simulation timestep in seconds. */
  readonly dt: number;
}

/** One fixed-step worth of player intent. Abilities are edge-triggered. */
export interface InputFrame {
  moveX: number;
  moveY: number;
  aimX: number;
  aimY: number;
  fire: boolean;
  smoke: boolean;
  flash: boolean;
  /** One-hand kiosk mode: glide toward aim point when no move keys are held. */
  glide: boolean;
}

export interface Player {
  pos: Vec;
  vel: Vec;
  aim: number;
  radius: number;
  fireCd: number;
  smokeCd: number;
  flashCd: number;
  overdrive: number;
  suppressed: number;
  recoil: number;
}

export interface Relay {
  id: RelayId;
  pos: Vec;
  integrity: number;
  breached: boolean;
  hitFlash: number;
}

export type LockTarget = 'player' | number | null;

export interface Enemy {
  id: number;
  kind: EnemyKind;
  pos: Vec;
  vel: Vec;
  facing: number;
  hp: number;
  maxHp: number;
  radius: number;
  speed: number;
  targetRelay: number;
  stun: number;
  hitFlash: number;
  waypoint: Vec | null;
  navTimer: number;
  age: number;
  // Sightline Sniper
  perch: Vec | null;
  perchIndex: number;
  lock: number;
  lockTarget: LockTarget;
  sniperCd: number;
  confused: number;
  sweep: number;
  // EMP Jammer
  park: Vec | null;
  channeling: boolean;
  channelDelay: number;
  // Shield Breacher
  shield: boolean;
  exposed: number;
}

export interface SpawnEvent {
  t: number;
  kind: EnemyKind;
  point: number;
}

export interface Smoke {
  id: number;
  pos: Vec;
  r: number;
  ttl: number;
  maxTtl: number;
}

export interface Trace {
  a: Vec;
  b: Vec;
  ttl: number;
  pierce: boolean;
}

export interface Pulse {
  pos: Vec;
  angle: number;
  ttl: number;
}

export interface Core {
  pos: Vec;
  ttl: number;
}

export interface Stats {
  shots: number;
  hits: number;
  kills: number;
  killsByKind: Record<EnemyKind, number>;
  locksBroken: number;
  breachersCracked: number;
  jammersCancelled: number;
  peakCombo: number;
  coresGrabbed: number;
  breaches: number;
  playerHits: number;
  multiKills: number;
}

/** Mid-match broadcast stinger: Act II at 20 s, Act III at 45 s. */
export interface ActBanner {
  act: 2 | 3;
  label: string;
  /** Seconds left on screen; counts down on live ticks only. */
  ttl: number;
}

/** Tactical moments marked on the 60-second Match Telemetry sparkline. */
export type TelemetryEvent = 'lockBreak' | 'shieldCrack' | 'jamCut' | 'breach';

/** Peak moments carry match time at the fixed tick where they happened. */
export type ClutchHighlight =
  | { kind: 'overdrive'; t: number; combo: number }
  | { kind: 'lockBreak'; t: number; ms: number }
  | { kind: 'shieldCrack'; t: number; count: number }
  | { kind: 'zeroBreach'; t: number };

export interface ClutchPeaks {
  overdrive?: Extract<ClutchHighlight, { kind: 'overdrive' }>;
  lockBreak?: Extract<ClutchHighlight, { kind: 'lockBreak' }>;
  shieldCrack?: Extract<ClutchHighlight, { kind: 'shieldCrack' }>;
  lastCrack?: Extract<ClutchHighlight, { kind: 'shieldCrack' }>;
}

/** One 1 Hz telemetry sample. `t` is whole seconds (the final sample of an early loss may be fractional). */
export interface TelemetrySample {
  t: number;
  /** Lowest live-or-breached relay integrity, 0..100. */
  minRelay: number;
  /** Mean integrity across all three relays, 0..100. */
  avgRelay: number;
  /** Combo count at the sample instant. */
  combo: number;
  /** Peak combo multiplier (1..4) reached during the second that ends at `t`. */
  mult: number;
  /** Score at the sample instant; the closing sample carries the final score, bonuses included. */
  score: number;
  /** Hostiles on the field at the sample instant. */
  threat: number;
  /** Tactical events that happened during the second that ends at `t`. */
  events: TelemetryEvent[];
}

export interface MatchResult {
  score: number;
  baseScore: number;
  integrityBonus: number;
  perfectHoldBonus: number;
  rank: Rank;
  survived: boolean;
  perfectHold: boolean;
  timeSurvived: number;
  relaysHeld: number;
  totalIntegrity: number;
  accuracy: number;
  stats: Stats;
  seedLabel: string;
  mode: RunMode;
  /** 1 Hz Match Telemetry trace: samples[0] at t=0 through samples[60] at t=60 on a full run. */
  timeline: TelemetrySample[];
  highlights: ClutchHighlight[];
}

export type GameEvent =
  | { type: 'shot'; a: Vec; b: Vec; pierce: boolean }
  | { type: 'hit'; pos: Vec; angle: number; crit: boolean }
  | { type: 'deflect'; pos: Vec; angle: number }
  | { type: 'kill'; pos: Vec; kind: EnemyKind; points: number; combo: number; multiplier: number }
  | { type: 'multikill'; pos: Vec; count: number }
  | { type: 'comboTier'; multiplier: number; pos: Vec; angle: number }
  | { type: 'comboDrop' }
  | { type: 'smoke'; pos: Vec; r: number }
  | { type: 'flash'; pos: Vec; angle: number; affected: number }
  | { type: 'stun'; pos: Vec }
  | { type: 'crack'; pos: Vec; angle: number }
  | { type: 'jamCancel'; pos: Vec; points: number }
  | { type: 'lockStart'; pos: Vec }
  | { type: 'lockBroken'; pos: Vec; points: number }
  | { type: 'sniperFire'; a: Vec; b: Vec; target: 'player' | 'relay' }
  | { type: 'playerHit'; pos: Vec }
  | { type: 'relayHit'; relay: number; amount: number }
  | { type: 'breach'; relay: number }
  | { type: 'spawn'; kind: EnemyKind; pos: Vec }
  | { type: 'coreSpawn'; pos: Vec }
  | { type: 'core'; pos: Vec; angle: number }
  | { type: 'act'; act: Act }
  | { type: 'heartbeat'; intensity: number }
  | { type: 'end'; survived: boolean };

/** What the drone did in the 0.1 s a pose sample closes: 0 nothing, 1 railshot, 2 Smoke Veil, 3 Arc Flash. */
export type PoseAction = 0 | 1 | 2 | 3;

/** One 10 Hz sample of the drone's flight, replayed as the ghost drone. */
export interface PoseSample {
  x: number;
  y: number;
  /** Aim angle in radians. */
  aim: number;
  action: PoseAction;
}

export interface GameState {
  readonly config: GameConfig;
  rng: number;
  t: number;
  frame: number;
  phase: Phase;
  act: Act;
  /** The act-break stinger on screen right now, or null. */
  actBanner: ActBanner | null;
  player: Player;
  relays: Relay[];
  enemies: Enemy[];
  smokes: Smoke[];
  traces: Trace[];
  pulses: Pulse[];
  cores: Core[];
  schedule: SpawnEvent[];
  scheduleIdx: number;
  coreTimes: number[];
  coreIdx: number;
  nextId: number;
  score: number;
  combo: number;
  comboTimer: number;
  multiplier: number;
  /** Seconds of multi-kill freeze-frame left; above 0 means the next tick is frozen. */
  hitStop: number;
  /** Ability presses made during a freeze-frame, applied on the first live tick. */
  buffered: { smoke: boolean; flash: boolean };
  lastBeat: number;
  stats: Stats;
  events: GameEvent[];
  result: MatchResult | null;
  /** 1 Hz telemetry trace recorded during the run. */
  telemetry: TelemetrySample[];
  /** Tactical events and peak multiplier accumulated since the last telemetry sample. */
  telemetryPending: TelemetryEvent[];
  telemetryPeakMult: number;
  /** Best tactical events and the current streak, observed during live ticks. */
  clutch: ClutchPeaks;
  /** 10 Hz flight trace: sample k is the drone at t = k / 10. */
  pose: PoseSample[];
  /** The strongest action since the last pose sample. */
  posePending: PoseAction;
}
