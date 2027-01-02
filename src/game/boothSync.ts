/**
 * Booth Broadcast OS: the link between the player kiosk, the overhead Spectator
 * Wall (`?screen=spectator`) and the Staff Ops console (`?screen=ops`) when they
 * are windows of one browser on one booth PC.
 *
 * Messages travel over BroadcastChannel, or localStorage `storage` events where
 * it is missing. Neither touches the network, so a booth with no Wi-Fi works.
 * Every message is validated on receipt: other pages on the same origin share
 * the channel. Browser objects are passed in, so all of it is unit-tested in Node.
 */
import { RELAYS } from './arena';
import { challengePartition, challengeUrl, runCode, sanitizeSeedCode, scanUrl } from './challenge';
import { abortCupMatch, createBoothCup, cupStarted, isCupMatchId, launchCupMatch, parseCupBroadcast, recordCupResult, type BoothCupState, type CupMatchId } from './cup';
import { ACT_NAMES, formatPoints, paceTarget, rankFor } from './engine';
import { cleanDuelTag, DEFAULT_P1_TAG, DEFAULT_P2_TAG, parseDuelBroadcast, type DuelBroadcast } from './duel';
import { liveSplit, type Ghost, type SplitStatus } from './ghost';
import {
  BOARD_SIZE,
  DEFAULT_EVENT_LABEL,
  OPEN_PARTITION,
  ladderPartition,
  sanitizeEventLabel,
  sanitizeTag,
  type BoardEntry,
  type KeyValueStore,
} from './leaderboard';
import { headlineFor } from './matchCard';
import type { DailySeed } from './prng';
import type { Act, GameConfig, GameEvent, GameState, Rank, RelayId, RunMode } from './types';

export const BOOTH_CHANNEL = 'skyline9.booth.v1';
/** localStorage fallback mailbox. (The `skyline9.booth.v1` storage key is the retired v1 ladder.) */
export const MAILBOX_KEY = 'skyline9.booth.mailbox.v1';
export const CUP_STORAGE_KEY = 'skyline9.booth.cup.v1';
const PROTOCOL = 1;
/** Snapshot cadence while a run or the attract demo is moving: ~10 Hz. */
export const SNAPSHOT_MS = 100;
/** Cadence on the Match Report, and the keep-alive while the kiosk window is hidden. */
export const HEARTBEAT_MS = 1000;
/** A kiosk silent for this long counts as gone. */
export const STALE_MS = 3500;
/** A hidden one gets longer: Chrome slows a long-hidden window's timers to one a minute. */
export const HIDDEN_STALE_MS = 65_000;
export const FEED_MAX = 8;

// ------------------------------------------------------------------ config

/** What Staff Ops controls: the event label and the tournament seed (null = Daily Seed). */
export interface BoothConfig {
  event: string;
  seed: string | null;
}

export type PlayMode = Exclude<RunMode, 'attract'>;

export const normalizeConfig = (event: unknown, seed: unknown): BoothConfig => ({
  event: sanitizeEventLabel(typeof event === 'string' ? event : null),
  seed: sanitizeSeedCode(typeof seed === 'string' ? seed : null),
});

/** `?event=` and `?seed=`, sanitized. */
export function configFromSearch(search: string): BoothConfig {
  const q = new URLSearchParams(search);
  return normalizeConfig(q.get('event'), q.get('seed'));
}

export const sameConfig = (a: BoothConfig, b: BoothConfig): boolean => a.event === b.event && a.seed === b.seed;

/** `event` value for shared links: the default label is left out. */
export const linkEventFor = (event: string): string | null => (event === DEFAULT_EVENT_LABEL ? null : event);

/** The seeded mode the cabinet boots into: the tournament seed, else today's Daily Seed. */
export const homeModeFor = (config: BoothConfig): PlayMode => (config.seed ? 'challenge' : 'daily');

/** Event ladder key: the event label plus the seed the mode plays. */
export function partitionFor(mode: PlayMode, daily: DailySeed, config: BoothConfig): string {
  const code = mode === 'challenge' ? config.seed : null;
  const seed = code ? challengePartition(code) : mode === 'daily' ? daily.label : OPEN_PARTITION;
  return ladderPartition(config.event, seed);
}

/** The seed an idle cabinet offers: the tournament code, else today's Daily Seed as a replayable code. */
export const homeSeed = (config: BoothConfig, daily: DailySeed): { label: string; code: string } =>
  config.seed ? { label: config.seed, code: config.seed } : { label: daily.label, code: runCode(daily.seed) };

/** `?seed=` code that replays a run. */
export const replayCodeFor = (config: GameConfig): string => (config.mode === 'challenge' ? config.seedLabel : runCode(config.seed));

// -------------------------------------------------------------------- links

export type BoothScreenName = 'spectator' | 'ops';

/** `?screen=spectator` or `?screen=ops`; anything else is the game. */
export function screenFlag(search: string): BoothScreenName | null {
  const v = new URLSearchParams(search).get('screen');
  return v === 'spectator' || v === 'ops' ? v : null;
}

/** The same page with the booth's event and seed in its URL. Other hooks (`booth`, `cb`, `screen`) stay. */
export function configUrl(pageUrl: string, config: BoothConfig): string {
  const url = new URL(pageUrl);
  const event = linkEventFor(config.event);
  if (event) url.searchParams.set('event', event);
  else url.searchParams.delete('event');
  if (config.seed) url.searchParams.set('seed', config.seed);
  else url.searchParams.delete('seed');
  return url.toString();
}

/** A Spectator Wall or Ops link for this booth's event and seed. */
export function screenUrl(pageUrl: string, screen: BoothScreenName, config: BoothConfig, { demo = false }: { demo?: boolean | 'duel' | 'cup' } = {}): string {
  const url = new URL(challengeUrl(pageUrl, config.seed, linkEventFor(config.event)));
  url.searchParams.set('screen', screen);
  if (demo) url.searchParams.set('demo', demo === true ? '1' : demo);
  return url.toString();
}

export const kioskUrl = (pageUrl: string, config: BoothConfig): string =>
  challengeUrl(pageUrl, config.seed, linkEventFor(config.event), { booth: true });

/** The phone link for the booth's seed. A cabinet on localhost or a LAN points it at the public build. */
export const mobileUrl = (pageUrl: string, config: BoothConfig, daily: DailySeed): string =>
  scanUrl(pageUrl, homeSeed(config, daily).code, linkEventFor(config.event));

// -------------------------------------------------------------------- feed

export type FeedTone = 'mint' | 'amber' | 'blue' | 'chalk' | 'crimson';

export interface FeedItem {
  /** Increases for the life of a kiosk window, so the wall can tell new lines from old. */
  id: number;
  /** Match seconds. */
  t: number;
  text: string;
  tone: FeedTone;
}

export interface Feed {
  items: FeedItem[];
  nextId: number;
}

export const emptyFeed = (): Feed => ({ items: [], nextId: 1 });

export function pushFeed(feed: Feed, t: number, text: string, tone: FeedTone): void {
  feed.items.push({ id: feed.nextId++, t, text, tone });
  if (feed.items.length > FEED_MAX) feed.items.splice(0, feed.items.length - FEED_MAX);
}

/** The play-by-play line for an engine event, or null when the crowd doesn't need it. */
export function calloutFor(ev: GameEvent): { text: string; tone: FeedTone } | null {
  switch (ev.type) {
    case 'lockBroken':
      return { text: `LOCK BROKEN +${ev.points}`, tone: 'mint' };
    case 'crack':
      return { text: 'SHIELD CRACKED \u00d72', tone: 'amber' };
    case 'jamCancel':
      return { text: `JAM CUT +${ev.points}`, tone: 'blue' };
    case 'core':
      return { text: 'OVERDRIVE // CD RESET', tone: 'amber' };
    case 'comboTier':
      return { text: `COMBO \u00d7${ev.multiplier}`, tone: 'amber' };
    case 'multikill':
      return { text: `MULTI-KILL \u00d7${ev.count}`, tone: 'chalk' };
    case 'playerHit':
      return { text: 'PILOT SUPPRESSED', tone: 'crimson' };
    case 'breach':
      return { text: `${RELAYS[ev.relay]?.id ?? 'RELAY'} BREACHED`, tone: 'crimson' };
    case 'act':
      // short enough to stay on one line of the wall
      return ev.act === 1 ? null : { text: ACT_NAMES[ev.act], tone: 'chalk' };
    case 'end':
      return ev.survived ? { text: 'CLUTCH SURVIVED', tone: 'mint' } : { text: 'NETWORK OVERRUN', tone: 'crimson' };
    default:
      return null;
  }
}

export function recordFeed(feed: Feed, events: readonly GameEvent[], t: number): void {
  for (const ev of events) {
    const line = calloutFor(ev);
    if (line) pushFeed(feed, t, line.text, line.tone);
  }
}

// ---------------------------------------------------------------- snapshot

export type BoothScreen = 'attract' | 'playing' | 'results';

export interface RelayState {
  id: RelayId;
  integrity: number;
  breached: boolean;
}

export interface LadderRow {
  tag: string;
  score: number;
  rank: Rank;
}

/** Everything the wall and Ops know about a kiosk. Plain data, structured-clone and JSON safe. */
export interface BoothSnapshot {
  config: BoothConfig;
  /** A new config is waiting for the run on screen to end. */
  pending: boolean;
  screen: BoothScreen;
  mode: PlayMode;
  /** The numbers come from the autopilot: attract, a preview report or the wall's demo. */
  autopilot: boolean;
  /** The kiosk window is hidden, so the browser has stopped its game loop. */
  paused: boolean;
  eventLabel: string;
  /** Seed label on screen. */
  seed: string;
  /** `?seed=` code the QR carries. */
  seedCode: string;
  timeLeft: number;
  score: number;
  combo: number;
  multiplier: number;
  act: Act;
  relays: RelayState[];
  ghostSplit: { status: SplitStatus; delta: number; text: string };
  /** The #1 being raced, else the top of the ladder. */
  ghostLeader: LadderRow | null;
  feed: FeedItem[];
  ladder: LadderRow[];
  result: { rank: Rank; survived: boolean; headline: string } | null;
  /** Present when the kiosk is running a 2-Player Pass-and-Play Booth Duel. */
  duel?: DuelBroadcast | null;
  /** The shared Mini-Cup bracket, including between kiosk runs. */
  cup?: BoothCupState | null;
}

export interface SnapshotInput {
  game: GameState;
  screen: BoothScreen;
  mode: PlayMode;
  config: BoothConfig;
  pending: boolean;
  daily: DailySeed;
  ghost: Ghost | null;
  ladder: readonly BoardEntry[];
  feed: readonly FeedItem[];
  autopilot: boolean;
  paused?: boolean;
  duel?: DuelBroadcast | null;
  cup?: BoothCupState | null;
}

export function boothSnapshot(i: SnapshotInput): BoothSnapshot {
  const s = i.game;
  const attract = i.screen === 'attract';
  const home = homeSeed(i.config, i.daily);
  // the attract demo races nobody, and offers the booth's seed rather than its own
  const ghost = attract ? null : i.ghost;
  const duel = attract ? null : (i.duel ?? null);
  const rivalLabel = duel?.stage === 'p2_live' || duel?.stage === 'decided' ? duel.p1Tag : '#1';
  const split = liveSplit(s, ghost?.trace, rivalLabel);
  const ghostScore = ghost?.trace[ghost.trace.length - 1] ?? 0;
  const top = i.ladder[0];
  const result = i.screen === 'results' ? s.result : null;
  return {
    config: { ...i.config },
    pending: i.pending,
    screen: i.screen,
    mode: i.mode,
    autopilot: attract || i.autopilot,
    paused: i.paused ?? false,
    eventLabel: i.config.event,
    seed: attract ? home.label : s.config.seedLabel,
    seedCode: attract ? home.code : replayCodeFor(s.config),
    // milliseconds are plenty, and a finished run reads exactly 0
    timeLeft: Math.round(Math.max(0, s.config.duration - s.t) * 1000) / 1000,
    score: s.score,
    combo: s.combo,
    multiplier: s.multiplier,
    act: s.act,
    relays: s.relays.map((r) => ({ id: r.id, integrity: r.integrity, breached: r.breached })),
    ghostSplit: { status: split.status, delta: split.delta, text: split.text },
    ghostLeader: ghost
      ? { tag: ghost.tag, score: ghostScore, rank: rankFor(ghostScore) }
      : top
        ? { tag: top.tag, score: top.score, rank: top.rank }
        : null,
    feed: i.feed.map((f) => ({ ...f })),
    ladder: i.ladder.slice(0, BOARD_SIZE).map(({ tag, score, rank }) => ({ tag, score, rank })),
    result: result && { rank: result.rank, survived: result.survived, headline: headlineFor(result) },
    ...(duel ? { duel: { ...duel } } : {}),
    ...(i.cup !== undefined ? { cup: i.cup } : {}),
  };
}

// ---------------------------------------------------------------- messages

export type BoothMessage =
  | { type: 'STATE'; from: string; seq: number; snapshot: BoothSnapshot }
  /** A wall or console joined: kiosks answer with a STATE at once. */
  | { type: 'HELLO'; from: string }
  | { type: 'BYE'; from: string }
  | { type: 'SET_CONFIG'; from: string; config: BoothConfig }
  | { type: 'TRIGGER_ATTRACT'; from: string }
  | { type: 'START_DUEL'; from: string; p1Tag?: string; p2Tag?: string }
  | { type: 'CUP_SYNC'; from: string; cup: BoothCupState }
  | { type: 'CUP_LAUNCH'; from: string; kiosk: string; cup: BoothCupState; matchId: CupMatchId; expectedAt: number | null }
  | { type: 'CLEAR_LADDER'; from: string; partition: string };

type Obj = Record<string, unknown>;
const isObj = (v: unknown): v is Obj => typeof v === 'object' && v !== null && !Array.isArray(v);
const isText = (v: unknown, max: number): v is string => typeof v === 'string' && v.length <= max;
const isNum = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isOneOf = <T>(v: unknown, list: readonly T[]): v is T => list.includes(v as T);

const SCREENS: readonly BoothScreen[] = ['attract', 'playing', 'results'];
const MODES: readonly PlayMode[] = ['daily', 'open', 'challenge'];
const ACTS: readonly Act[] = [1, 2, 3];
const RANKS: readonly Rank[] = ['S+', 'S', 'A', 'B', 'C'];
const SPLITS: readonly SplitStatus[] = ['ahead', 'behind', 'tied', 'no-trace'];
const TONES: readonly FeedTone[] = ['mint', 'amber', 'blue', 'chalk', 'crimson'];

function parseRow(v: unknown): LadderRow | null {
  if (!isObj(v) || !isText(v.tag, 3) || sanitizeTag(v.tag) !== v.tag || !isNum(v.score) || !isOneOf(v.rank, RANKS)) return null;
  return { tag: v.tag, score: v.score, rank: v.rank };
}

function parseRelay(v: unknown, i: number): RelayState | null {
  if (!isObj(v) || v.id !== RELAYS[i]?.id || !isNum(v.integrity) || typeof v.breached !== 'boolean') return null;
  return { id: RELAYS[i].id, integrity: Math.max(0, Math.min(100, v.integrity)), breached: v.breached };
}

function parseFeedItem(v: unknown): FeedItem | null {
  if (!isObj(v) || !isNum(v.id) || !isNum(v.t) || !isText(v.text, 40) || !isOneOf(v.tone, TONES)) return null;
  return { id: v.id, t: v.t, text: v.text, tone: v.tone };
}

/** Parse every item, or nothing: a list with one bad entry is rejected. */
function parseList<T>(v: unknown, max: number, parse: (item: unknown, i: number) => T | null): T[] | null {
  if (!Array.isArray(v) || v.length > max) return null;
  const out: T[] = [];
  for (let i = 0; i < v.length; i++) {
    const item = parse(v[i], i);
    if (item === null) return null;
    out.push(item);
  }
  return out;
}

function parseSnapshot(v: unknown): BoothSnapshot | null {
  if (!isObj(v) || !isObj(v.config) || !isObj(v.ghostSplit)) return null;
  const split = v.ghostSplit;
  const relays = parseList(v.relays, RELAYS.length, parseRelay);
  const feed = parseList(v.feed, FEED_MAX, parseFeedItem);
  const ladder = parseList(v.ladder, BOARD_SIZE, parseRow);
  const leader = v.ghostLeader === null ? null : parseRow(v.ghostLeader);
  if (!relays || relays.length !== RELAYS.length || !feed || !ladder || (v.ghostLeader !== null && !leader)) return null;
  let result: BoothSnapshot['result'] = null;
  if (v.result !== null) {
    const r = v.result;
    if (!isObj(r) || !isOneOf(r.rank, RANKS) || typeof r.survived !== 'boolean' || !isText(r.headline, 40)) return null;
    result = { rank: r.rank, survived: r.survived, headline: r.headline };
  }
  if (!isOneOf(v.screen, SCREENS) || !isOneOf(v.mode, MODES) || !isOneOf(v.act, ACTS)) return null;
  if (typeof v.pending !== 'boolean' || typeof v.autopilot !== 'boolean' || typeof v.paused !== 'boolean') return null;
  if (!isNum(v.timeLeft) || !isNum(v.score) || !isNum(v.combo) || !isNum(v.multiplier)) return null;
  if (!isText(v.eventLabel, 24) || !isText(v.seed, 24) || !isText(v.seedCode, 16)) return null;
  if (!isOneOf(split.status, SPLITS) || !isNum(split.delta) || !isText(split.text, 40)) return null;
  let duel: DuelBroadcast | null | undefined;
  if (v.duel !== undefined && v.duel !== null) {
    duel = parseDuelBroadcast(v.duel);
    if (!duel) return null;
  }
  const cup = v.cup == null ? v.cup : parseCupBroadcast(v.cup);
  if (v.cup != null && !cup) return null;
  return {
    config: normalizeConfig(v.config.event, v.config.seed),
    pending: v.pending,
    screen: v.screen,
    mode: v.mode,
    autopilot: v.autopilot,
    paused: v.paused,
    eventLabel: v.eventLabel,
    seed: v.seed,
    seedCode: v.seedCode,
    timeLeft: v.timeLeft,
    score: v.score,
    combo: v.combo,
    multiplier: v.multiplier,
    act: v.act,
    relays,
    ghostSplit: { status: split.status, delta: split.delta, text: split.text },
    ghostLeader: leader,
    feed,
    ladder,
    result,
    ...(duel ? { duel } : {}),
    ...(cup !== undefined ? { cup } : {}),
  };
}

/** A validated message from a raw payload, or null. */
export function parseBoothMessage(raw: unknown): BoothMessage | null {
  if (!isObj(raw) || raw.v !== PROTOCOL || !isText(raw.from, 40) || !raw.from) return null;
  const from = raw.from;
  switch (raw.type) {
    case 'HELLO':
    case 'BYE':
    case 'TRIGGER_ATTRACT':
      return { type: raw.type, from };
    case 'START_DUEL':
      return {
        type: 'START_DUEL',
        from,
        p1Tag: cleanDuelTag(raw.p1Tag, DEFAULT_P1_TAG),
        p2Tag: cleanDuelTag(raw.p2Tag, DEFAULT_P2_TAG),
      };
    case 'CUP_SYNC': {
      const cup = parseCupBroadcast(raw.cup);
      return cup ? { type: raw.type, from, cup } : null;
    }
    case 'CUP_LAUNCH': {
      const { kiosk, matchId, expectedAt } = raw;
      const cup = parseCupBroadcast(raw.cup);
      if (!cup || !isCupMatchId(matchId) || !isText(kiosk, 40) || !kiosk) return null;
      if (expectedAt !== null && (!isNum(expectedAt) || !Number.isSafeInteger(expectedAt) || expectedAt < 0)) return null;
      if (launchCupMatch(cup, matchId) === cup) return null;
      return { type: raw.type, from, kiosk, cup, matchId, expectedAt };
    }
    case 'SET_CONFIG':
      return isObj(raw.config) ? { type: 'SET_CONFIG', from, config: normalizeConfig(raw.config.event, raw.config.seed) } : null;
    case 'CLEAR_LADDER':
      // a ladder key is `event|seed`
      return isText(raw.partition, 80) && /^[^|]+\|[^|]+$/.test(raw.partition) ? { type: 'CLEAR_LADDER', from, partition: raw.partition } : null;
    case 'STATE': {
      const snapshot = parseSnapshot(raw.snapshot);
      return isNum(raw.seq) && snapshot ? { type: 'STATE', from, seq: raw.seq, snapshot } : null;
    }
    default:
      return null;
  }
}

/** Read the last validated bracket even when the kiosk is offline or a screen just joined. */
export function loadBoothCup(store: Pick<KeyValueStore, 'getItem'>): BoothCupState | null {
  try {
    const raw = store.getItem(CUP_STORAGE_KEY);
    return raw === null ? null : parseCupBroadcast(JSON.parse(raw));
  } catch {
    return null;
  }
}

/** Persist bracket transitions separately from the high-frequency storage mailbox. */
export function saveBoothCup(store: KeyValueStore, cup: BoothCupState): void {
  try {
    if (newestCup(loadBoothCup(store), cup) === cup) store.setItem(CUP_STORAGE_KEY, JSON.stringify(cup));
  } catch {
    /* live delivery still works when persistence is blocked */
  }
}

/** Keep a delayed kiosk snapshot from superseding a newer bracket transition. */
export function newestCup(current: BoothCupState | null, next: BoothCupState | null | undefined): BoothCupState | null {
  return next && (!current || next.updatedAt > current.updatedAt) ? next : current;
}

/** Resolve a Staff Ops request against the kiosk's current bracket revision. */
export function acceptCupLaunch(current: BoothCupState | null, request: Extract<BoothMessage, { type: 'CUP_LAUNCH' }>, now: number): BoothCupState | null {
  if ((current?.updatedAt ?? null) !== request.expectedAt) return null;
  const cup = current && cupStarted(current) ? current : createBoothCup(request.cup.seeds, request.cup.seed, current?.updatedAt);
  const next = launchCupMatch(cup, request.matchId, now);
  return next === cup ? null : next;
}

/** Settle only the exact bracket revision and pilot pairing launched on the kiosk. */
export function settleCupDuel(cup: BoothCupState | null, revision: number | null, duel: DuelBroadcast | null, now: number): BoothCupState | null {
  if (!cup?.activeMatchId || cup.updatedAt !== revision || duel?.stage !== 'decided' || duel.p1Score === null || duel.p2Score === null) return null;
  const match = cup.matches[cup.activeMatchId];
  if (match.p1Tag !== duel.p1Tag || match.p2Tag !== duel.p2Tag) return null;
  return recordCupResult(cup, match.id, duel.p1Score, duel.p2Score, now);
}

/**
 * The kiosk left a cup duel before its verdict: reopen that exact launched
 * revision's match. A settled, reset or relaunched bracket has a newer revision
 * and is left alone.
 */
export function abandonCupDuel(cup: BoothCupState | null, revision: number | null, now: number): BoothCupState | null {
  if (!cup?.activeMatchId || revision === null || cup.updatedAt !== revision) return null;
  const next = abortCupMatch(cup, cup.activeMatchId, now);
  return next === cup ? null : next;
}

// --------------------------------------------------------------- transport

export interface ChannelLike {
  postMessage(data: unknown): void;
  addEventListener(type: 'message', listener: (e: { data: unknown }) => void): void;
  close(): void;
}

export interface StorageChange {
  key: string | null;
  newValue: string | null;
}

export interface BoothEnv {
  channel?: (name: string) => ChannelLike;
  storage?: Pick<KeyValueStore, 'setItem'>;
  storageEvents?: {
    addEventListener(type: 'storage', listener: (e: StorageChange) => void): void;
    removeEventListener(type: 'storage', listener: (e: StorageChange) => void): void;
  };
}

export interface BoothLink {
  transport: 'broadcast-channel' | 'local-storage' | 'none';
  post(msg: BoothMessage): void;
  subscribe(listener: (msg: BoothMessage) => void): () => void;
  close(): void;
}

export function browserBoothEnv(): BoothEnv {
  if (typeof window === 'undefined') return {};
  let storage: Storage | undefined;
  try {
    storage = window.localStorage;
  } catch {
    storage = undefined;
  }
  return {
    channel: typeof BroadcastChannel === 'function' ? (name) => new BroadcastChannel(name) : undefined,
    storage,
    storageEvents: window,
  };
}

/** Join the booth channel. A link never hears its own posts. */
export function openBoothLink(env: BoothEnv = browserBoothEnv()): BoothLink {
  const listeners = new Set<(msg: BoothMessage) => void>();
  const deliver = (raw: unknown) => {
    const msg = parseBoothMessage(raw);
    if (msg) for (const listener of [...listeners]) listener(msg);
  };
  const subscribe = (listener: (msg: BoothMessage) => void) => {
    listeners.add(listener);
    return () => void listeners.delete(listener);
  };

  let channel: ChannelLike | null = null;
  try {
    channel = env.channel?.(BOOTH_CHANNEL) ?? null;
  } catch {
    /* sandboxed or unsupported: use the storage mailbox */
  }
  if (channel) {
    const bc = channel;
    bc.addEventListener('message', (e) => deliver(e.data));
    return {
      transport: 'broadcast-channel',
      subscribe,
      post: (msg) => {
        try {
          bc.postMessage({ v: PROTOCOL, ...msg });
        } catch {
          /* already closed */
        }
      },
      close: () => {
        listeners.clear();
        bc.close();
      },
    };
  }

  const { storage, storageEvents } = env;
  if (storage && storageEvents) {
    let n = 0;
    const onStorage = (e: StorageChange) => {
      if (e.key !== MAILBOX_KEY || !e.newValue) return;
      try {
        deliver((JSON.parse(e.newValue) as { msg?: unknown }).msg);
      } catch {
        /* not one of ours */
      }
    };
    storageEvents.addEventListener('storage', onStorage);
    return {
      transport: 'local-storage',
      subscribe,
      post: (msg) => {
        try {
          // `n` makes every write differ: the storage event only fires on a change
          storage.setItem(MAILBOX_KEY, JSON.stringify({ n: ++n, msg: { v: PROTOCOL, ...msg } }));
        } catch {
          /* storage full or blocked */
        }
      },
      close: () => {
        listeners.clear();
        storageEvents.removeEventListener('storage', onStorage);
      },
    };
  }
  return { transport: 'none', subscribe, post: () => undefined, close: () => listeners.clear() };
}

/** True when a STATE is due: something in `deps` changed, or `everyMs` passed (less 4 ms of frame jitter). */
export function publishGate(): (now: number, deps: readonly unknown[], everyMs: number) => boolean {
  let lastAt = -Infinity;
  let last: readonly unknown[] = [];
  return (now, deps, everyMs) => {
    const same = deps.length === last.length && deps.every((d, i) => Object.is(d, last[i]));
    if (same && now - lastAt < everyMs - 4) return false;
    lastAt = now;
    last = deps;
    return true;
  };
}

// ------------------------------------------------------------------- kiosk

export type KioskAction =
  | { do: 'apply'; config: BoothConfig }
  | { do: 'defer'; config: BoothConfig | null }
  | { do: 'attract' }
  | { do: 'startDuel'; p1Tag: string; p2Tag: string }
  | { do: 'clear'; partition: string }
  | { do: 'publish' };

/**
 * What a kiosk does with a message. A config change waits for the run on screen
 * (and its report), so a run never moves to another ladder mid-flight.
 */
export function kioskActions(msg: BoothMessage, screen: BoothScreen, config: BoothConfig): KioskAction[] {
  switch (msg.type) {
    case 'HELLO':
      return [{ do: 'publish' }];
    case 'SET_CONFIG': {
      const changed = !sameConfig(msg.config, config);
      if (screen !== 'attract') return [{ do: 'defer', config: changed ? msg.config : null }, { do: 'publish' }];
      return changed ? [{ do: 'apply', config: msg.config }, { do: 'publish' }] : [{ do: 'publish' }];
    }
    case 'TRIGGER_ATTRACT':
      return [{ do: 'attract' }, { do: 'publish' }];
    case 'START_DUEL':
      return [{ do: 'startDuel', p1Tag: cleanDuelTag(msg.p1Tag, DEFAULT_P1_TAG), p2Tag: cleanDuelTag(msg.p2Tag, DEFAULT_P2_TAG) }, { do: 'publish' }];
    case 'CLEAR_LADDER':
      return [{ do: 'clear', partition: msg.partition }, { do: 'publish' }];
    default:
      return [];
  }
}

// ---------------------------------------------------------- spectator state

/** The kiosk a wall or console is following. */
export interface KioskFeedState {
  source: string | null;
  seq: number;
  /** Receiver's clock, ms. */
  seenAt: number;
  snapshot: BoothSnapshot | null;
}

export const NO_KIOSK: KioskFeedState = { source: null, seq: 0, seenAt: -Infinity, snapshot: null };

export const kioskLive = (state: KioskFeedState, now: number): boolean =>
  state.source !== null && now - state.seenAt <= (state.snapshot?.paused ? HIDDEN_STALE_MS : STALE_MS);

/**
 * Follow one kiosk at a time. Another window takes over only when the current
 * one has gone quiet or is hidden, or when it starts a run while the current one
 * is idle.
 */
export function followKiosk(state: KioskFeedState, msg: BoothMessage, now: number): KioskFeedState {
  if (msg.type === 'BYE') return msg.from === state.source ? NO_KIOSK : state;
  if (msg.type !== 'STATE') return state;
  if (kioskLive(state, now)) {
    if (msg.from === state.source) {
      if (msg.seq <= state.seq) return state;
    } else {
      const starts = msg.snapshot.screen === 'playing' && state.snapshot?.screen !== 'playing';
      if (!starts && !(state.snapshot?.paused && !msg.snapshot.paused)) return state;
    }
  }
  return { source: msg.from, seq: msg.seq, seenAt: now, snapshot: msg.snapshot };
}

/** A lead or deficit this large fills half of the split bar. */
export const SPLIT_FULL = 15_000;

export interface SplitBar {
  tone: 'ahead' | 'behind' | 'tied' | 'champion' | 'pace';
  headline: string;
  detail: string;
  /** Diverging: −1 (behind) .. +1 (ahead) from the centre. Otherwise 0..1 from the left. */
  fill: number;
  diverging: boolean;
}

/** The wall's ghost pace bar: the live split, else the champion to beat, else rank pace. */
export function splitBar(s: BoothSnapshot): SplitBar {
  const duel = s.duel;
  if (duel) {
    if (duel.stage === 'handoff' && duel.p1Score !== null) {
      return {
        tone: 'champion',
        headline: `${duel.p1Tag} SET ${formatPoints(duel.p1Score)}`,
        detail: `2P BOOTH DUEL · HAND CONTROLS TO ${duel.p2Tag} TO RACE ${duel.p1Tag} GHOST`,
        fill: 1,
        diverging: false,
      };
    }
    if (duel.stage === 'decided' && duel.p1Score !== null && duel.p2Score !== null) {
      const tone = duel.winner === 'p2' ? 'ahead' : duel.winner === 'p1' ? 'behind' : 'tied';
      const head =
        duel.winner === 'tie'
          ? `DEAD HEAT · ${formatPoints(duel.p1Score)} EACH`
          : `${duel.winner === 'p2' ? duel.p2Tag : duel.p1Tag} WINS BY +${formatPoints(duel.margin)}`;
      return {
        tone,
        headline: head,
        detail: `2P BOOTH DUEL FINAL · ${duel.p1Tag} ${formatPoints(duel.p1Score)} VS ${duel.p2Tag} ${formatPoints(duel.p2Score)}`,
        fill: duel.winner === 'tie' ? 0 : Math.sign(duel.p2Score - duel.p1Score) * Math.sqrt(Math.min(1, duel.margin / SPLIT_FULL)),
        diverging: true,
      };
    }
    if (duel.stage === 'p2_live' && duel.p1Score !== null && s.ghostSplit.status !== 'no-trace') {
      const { status, delta, text } = s.ghostSplit;
      return {
        tone: status,
        headline: text,
        detail: `2P BOOTH DUEL · ${duel.p2Tag} RACING ${duel.p1Tag} GHOST (${formatPoints(duel.p1Score)})`,
        fill: Math.sign(delta) * Math.sqrt(Math.min(1, Math.abs(delta) / SPLIT_FULL)),
        diverging: true,
      };
    }
  }
  const leader = s.ghostLeader;
  if (s.screen === 'attract')
    return {
      tone: 'champion',
      headline: leader ? `#1 ${leader.tag} \u00b7 ${formatPoints(leader.score)}` : 'THE #1 SPOT IS OPEN',
      detail: leader ? 'CHAMPION TO BEAT \u00b7 STEP UP OR SCAN' : 'THE FIRST LOCKED RUN SETS THE PACE',
      fill: leader ? 1 : 0,
      diverging: false,
    };
  const { status, delta, text } = s.ghostSplit;
  if (status !== 'no-trace' && leader)
    return {
      tone: status,
      headline: `${text} ${leader.tag}`,
      detail: `${s.screen === 'results' ? 'FINAL SPLIT' : 'GHOST PACE'} \u00b7 #1 ${leader.tag} ${formatPoints(leader.score)}`,
      fill: Math.sign(delta) * Math.sqrt(Math.min(1, Math.abs(delta) / SPLIT_FULL)),
      diverging: true,
    };
  const pace = paceTarget(s.score, s.ladder[0]?.score ?? 0);
  return {
    tone: 'pace',
    headline: pace.label,
    detail: pace.onTop ? 'NOTHING ON THE LADDER IS HIGHER' : `RANK PACE \u00b7 ${formatPoints(pace.toGo)} TO GO`,
    fill: pace.target ? Math.min(1, s.score / pace.target) : 1,
    diverging: false,
  };
}

export type RelayTone = 'ok' | 'warn' | 'crit' | 'down';

export interface CrownStatus {
  broken: true;
  margin: number;
  holder: string;
  label: string;
}

/**
 * Live overtake detector for the Overhead Crowd Wall: fires once a live player surpasses
 * either the #1 booth leader (solo) or Player 1's posted score (2P Duel P2 run).
 */
export function crownStatus(s: Pick<BoothSnapshot, 'screen' | 'duel' | 'score' | 'ladder'>): CrownStatus | null {
  if (s.screen !== 'playing') return null;
  if (s.duel?.stage === 'p2_live' && s.duel.p1Score !== null && s.duel.p1Score > 0) {
    if (s.score > s.duel.p1Score) {
      const margin = s.score - s.duel.p1Score;
      return {
        broken: true,
        margin,
        holder: s.duel.p1Tag,
        label: `LEAD TAKEN · +${formatPoints(margin)} OVER ${s.duel.p1Tag}`,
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
      label: `NEW BOOTH RECORD · +${formatPoints(margin)} OVER ${top.tag}`,
    };
  }
  return null;
}

/** The same thresholds as the cabinet's top bar. */
export const relayTone = (r: RelayState): RelayTone => (r.breached ? 'down' : r.integrity <= 30 ? 'crit' : r.integrity <= 60 ? 'warn' : 'ok');

export function scoreCaption(s: BoothSnapshot): string {
  if (s.duel) {
    if (s.duel.stage === 'p1_live') return `2P DUEL · ${s.duel.p1Tag} SETTING THE PACE`;
    if (s.duel.stage === 'handoff') return `2P DUEL · ${s.duel.p1Tag} FINAL · PASS TO ${s.duel.p2Tag}`;
    if (s.duel.stage === 'p2_live') return `2P DUEL · ${s.duel.p2Tag} VS ${s.duel.p1Tag} GHOST`;
    if (s.duel.stage === 'decided') {
      return s.duel.winner === 'tie'
        ? '2P DUEL FINAL · DEAD HEAT'
        : `2P DUEL FINAL · ${s.duel.winner === 'p2' ? s.duel.p2Tag : s.duel.p1Tag} WINS`;
    }
  }
  if (s.screen === 'attract') return 'AUTOPILOT \u00b7 STEP UP & PLAY';
  if (s.screen === 'results') {
    const what = s.autopilot ? 'AUTOPILOT RUN' : 'FINAL SCORE';
    return s.result ? `${what} \u00b7 RANK ${s.result.rank}` : what;
  }
  return s.autopilot ? 'AUTOPILOT SCORE' : 'LIVE SCORE';
}

// --------------------------------------------------------------------- CSV

/**
 * One RFC 4180 cell. A leading `= + - @`, tab or return is prefixed with `'`,
 * so a spreadsheet shows the text instead of running it as a formula.
 */
export function csvCell(value: string | number): string {
  let s = String(value);
  if (typeof value === 'string' && /^[=+\-@\t\r]/.test(s)) s = `'${s}`;
  return /[",\r\n]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
}

const isoTime = (ms: number): string => {
  const d = new Date(ms);
  return ms > 0 && !Number.isNaN(d.getTime()) ? d.toISOString() : '';
};

/** The Booth Top 5 as CSV, with a byte-order mark so Excel reads the UTF-8. */
export function ladderCsv(entries: readonly BoardEntry[], meta: { event: string; seed: string }): string {
  const rows: Array<Array<string | number>> = [
    ['position', 'tag', 'score', 'rank', 'peak_combo', 'accuracy_pct', 'event', 'seed', 'recorded_at_utc'],
    ...entries.map((e, i) => [i + 1, e.tag, e.score, e.rank, e.peakCombo, Math.round(e.accuracy * 100), meta.event, meta.seed, isoTime(e.at)]),
  ];
  return `\uFEFF${rows.map((r) => r.map(csvCell).join(',')).join('\r\n')}\r\n`;
}

const slug = (s: string): string => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'booth';

export const csvFilename = (event: string, seed: string): string => `skyline9-top5-${slug(event)}-${slug(seed)}.csv`;
