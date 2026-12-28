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
export type RunMode = 'daily' | 'open' | 'attract';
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
}

export type GameEvent =
  | { type: 'shot'; a: Vec; b: Vec; pierce: boolean }
  | { type: 'hit'; pos: Vec; angle: number; crit: boolean }
  | { type: 'deflect'; pos: Vec; angle: number }
  | { type: 'kill'; pos: Vec; kind: EnemyKind; points: number; combo: number; multiplier: number }
  | { type: 'multikill'; pos: Vec; count: number }
  | { type: 'comboTier'; multiplier: number }
  | { type: 'comboDrop' }
  | { type: 'smoke'; pos: Vec; r: number }
  | { type: 'flash'; pos: Vec; angle: number; affected: number }
  | { type: 'stun'; pos: Vec }
  | { type: 'crack'; pos: Vec }
  | { type: 'jamCancel'; pos: Vec; points: number }
  | { type: 'lockStart'; pos: Vec }
  | { type: 'lockBroken'; pos: Vec; points: number }
  | { type: 'sniperFire'; a: Vec; b: Vec; target: 'player' | 'relay' }
  | { type: 'playerHit'; pos: Vec }
  | { type: 'relayHit'; relay: number; amount: number }
  | { type: 'breach'; relay: number }
  | { type: 'spawn'; kind: EnemyKind; pos: Vec }
  | { type: 'coreSpawn'; pos: Vec }
  | { type: 'core'; pos: Vec }
  | { type: 'act'; act: Act }
  | { type: 'heartbeat'; intensity: number }
  | { type: 'end'; survived: boolean };

export interface GameState {
  readonly config: GameConfig;
  rng: number;
  t: number;
  frame: number;
  phase: Phase;
  act: Act;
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
  hitStop: number;
  lastBeat: number;
  stats: Stats;
  events: GameEvent[];
  result: MatchResult | null;
}
