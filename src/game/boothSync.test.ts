import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { afterEach, describe, expect, it } from 'vitest';
import { DEMO_HOLD, DEMO_WARM, advanceDemo, createDemo, demoLadder, demoSnapshot, spectatorDemoMode } from './boothDemo';
import {
  BOOTH_CHANNEL,
  CUP_STORAGE_KEY,
  FEED_MAX,
  HEARTBEAT_MS,
  HIDDEN_STALE_MS,
  MAILBOX_KEY,
  NO_KIOSK,
  SNAPSHOT_MS,
  STALE_MS,
  abandonCupDuel,
  acceptCupLaunch,
  boothSnapshot,
  browserBoothEnv,
  calloutFor,
  configFromSearch,
  configUrl,
  crownStatus,
  csvCell,
  csvFilename,
  emptyFeed,
  followKiosk,
  homeModeFor,
  homeSeed,
  kioskActions,
  kioskLive,
  kioskUrl,
  ladderCsv,
  linkEventFor,
  loadBoothCup,
  mobileUrl,
  newestCup,
  normalizeConfig,
  openBoothLink,
  parseBoothMessage,
  partitionFor,
  publishGate,
  recordFeed,
  relayTone,
  sameConfig,
  saveBoothCup,
  scoreCaption,
  screenFlag,
  screenUrl,
  settleCupDuel,
  splitBar,
  type BoothEnv,
  type BoothLink,
  type BoothMessage,
  type BoothSnapshot,
  type KioskFeedState,
  type SnapshotInput,
  type StorageChange,
} from './boothSync';
import { PUBLIC_PLAY_URL, challengeSeed, runCode } from './challenge';
import { createBoothCup, launchCupMatch } from './cup';
import { createDuel, finishP1, finishP2, startP2, toDuelBroadcast } from './duel';
import { DT, botInput, createGame, makeConfig, simulate, step } from './engine';
import { ghostFor, scoreTrace } from './ghost';
import {
  DEFAULT_EVENT_LABEL,
  OPEN_PARTITION,
  STORAGE_KEY,
  clearPartition,
  loadBoard,
  memoryStore,
  saveEntry,
  type BoardEntry,
} from './leaderboard';
import { dailySeed } from './prng';
import type { GameEvent, GameState } from './types';

const DAY = dailySeed(new Date('2027-01-05T12:00:00Z'));
const GDC = normalizeConfig('GDC 2027', 'C9-GDC27');
const HERE = partitionFor('challenge', DAY, GDC);
const SEED = challengeSeed('C9-GDC27')!.seed;
const match = makeConfig({ seed: SEED, seedLabel: 'C9-GDC27', mode: 'challenge' });

const entry = (tag: string, score: number, at: number, partition = HERE): BoardEntry => ({
  tag,
  score,
  rank: score >= 30_000 ? 'S+' : score >= 22_000 ? 'S' : score >= 15_000 ? 'A' : score >= 8_000 ? 'B' : 'C',
  partition,
  peakCombo: 12,
  accuracy: 0.5,
  at,
  trace: [0, Math.round(score / 2), score],
});

/** A match flown by the autopilot for `seconds`. */
const flown = (seconds: number, config = match): GameState => {
  const s = createGame(config);
  for (let i = 0; i < Math.round(seconds / DT) && s.phase === 'playing'; i++) step(s, botInput(s));
  return s;
};

const input = (patch: Partial<SnapshotInput> = {}): SnapshotInput => ({
  game: flown(8),
  screen: 'playing',
  mode: 'challenge',
  config: GDC,
  pending: false,
  daily: DAY,
  ghost: null,
  ladder: [],
  feed: [],
  autopilot: false,
  ...patch,
});

const stateMsg = (snapshot: BoothSnapshot, from = 'kiosk-a', seq = 1): BoothMessage => ({ type: 'STATE', from, seq, snapshot });
const wire = (msg: BoothMessage) => ({ v: 1, ...msg });

// ------------------------------------------------------------------ config

describe('booth config', () => {
  it('sanitizes the event label and seed from a URL or a message', () => {
    expect(configFromSearch('?event=gdc+2027&seed=c9-gdc27')).toEqual(GDC);
    expect(configFromSearch('')).toEqual({ event: DEFAULT_EVENT_LABEL, seed: null });
    expect(normalizeConfig('<b>booth</b>', '../../etc')).toEqual({ event: 'B BOOTH /B', seed: 'ETC' });
    expect(normalizeConfig(7, { toString: () => 'X' })).toEqual({ event: DEFAULT_EVENT_LABEL, seed: null });
    expect(sameConfig(GDC, configFromSearch('?seed=C9-GDC27&event=GDC+2027'))).toBe(true);
    expect(sameConfig(GDC, { ...GDC, seed: null })).toBe(false);
  });

  it('boots into the tournament seed, else the Daily Seed, on the same ladder keys as before', () => {
    const open = normalizeConfig('GDC 2027', null);
    expect([homeModeFor(GDC), homeModeFor(open)]).toEqual(['challenge', 'daily']);
    expect(HERE).toBe('GDC 2027|SEED:C9-GDC27');
    expect(partitionFor('daily', DAY, GDC)).toBe(`GDC 2027|${DAY.label}`);
    expect(partitionFor('open', DAY, GDC)).toBe(`GDC 2027|${OPEN_PARTITION}`);
    expect(homeSeed(GDC, DAY)).toEqual({ label: 'C9-GDC27', code: 'C9-GDC27' });
    expect(homeSeed(open, DAY)).toEqual({ label: DAY.label, code: runCode(DAY.seed) });
    // the daily code replays the daily waves
    expect(challengeSeed(runCode(DAY.seed))!.seed).toBe(DAY.seed);
    expect([linkEventFor(DEFAULT_EVENT_LABEL), linkEventFor('GDC 2027')]).toEqual([null, 'GDC 2027']);
  });

  it('builds kiosk, wall, ops and phone links, and rewrites the page URL in place', () => {
    const page = 'http://localhost:8080/?screen=ops&cb=1';
    expect(kioskUrl(page, GDC)).toBe('http://localhost:8080/?seed=C9-GDC27&event=GDC+2027&booth=1');
    expect(screenUrl(page, 'spectator', GDC)).toBe('http://localhost:8080/?seed=C9-GDC27&event=GDC+2027&screen=spectator');
    expect(screenUrl(page, 'spectator', GDC, { demo: true })).toContain('screen=spectator&demo=1');
    expect(screenUrl(page, 'ops', normalizeConfig(null, null))).toBe('http://localhost:8080/?screen=ops');
    // a phone can't reach localhost: the challenge goes to the public build
    expect(mobileUrl(page, GDC, DAY)).toBe(`${PUBLIC_PLAY_URL}?seed=C9-GDC27&event=GDC+2027`);
    expect(mobileUrl(page, normalizeConfig(null, null), DAY)).toBe(`${PUBLIC_PLAY_URL}?seed=${runCode(DAY.seed)}`);
    expect(configUrl('https://x.io/play/?booth=1&seed=OLD&event=OLD', GDC)).toBe('https://x.io/play/?booth=1&seed=C9-GDC27&event=GDC+2027');
    expect(configUrl('https://x.io/?screen=spectator&seed=OLD', normalizeConfig(null, null))).toBe('https://x.io/?screen=spectator');
  });

  it('routes ?screen=spectator and ?screen=ops, and nothing else', () => {
    expect([screenFlag('?screen=spectator&demo=1'), screenFlag('?screen=ops')]).toEqual(['spectator', 'ops']);
    for (const q of ['', '?screen=', '?screen=OPS', '?screen=wall', '?booth=1']) expect(screenFlag(q), q).toBeNull();
  });

  it.each(['ops', 'spectator'] as const)('opens the %s Cup demo with the current event and seed', (screen) => {
    const kiosk = 'https://keyrook-labs.github.io/skyline9/?seed=OLD&event=OLD&booth=1&warm=48&preview=results#cabinet';
    const link = screenUrl(kiosk, screen, GDC, { demo: 'cup' });
    expect(link).toBe(`https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027&screen=${screen}&demo=cup`);
    expect(configFromSearch(new URL(link).search)).toEqual(GDC);
  });
});

// -------------------------------------------------------------------- feed

describe('booth play-by-play feed', () => {
  const at = { x: 0, y: 0 };

  it('uses the same words as the arena callouts', () => {
    const lines = (
      [
        { type: 'lockBroken', pos: at, points: 250 },
        { type: 'crack', pos: at, angle: 0 },
        { type: 'jamCancel', pos: at, points: 200 },
        { type: 'core', pos: at, angle: 0 },
        { type: 'comboTier', multiplier: 4, pos: at, angle: 0 },
        { type: 'breach', relay: 1 },
        { type: 'act', act: 3 },
        { type: 'end', survived: false },
      ] as GameEvent[]
    ).map((ev) => calloutFor(ev)?.text);
    expect(lines).toEqual([
      'LOCK BROKEN +250',
      'SHIELD CRACKED \u00d72',
      'JAM CUT +200',
      'OVERDRIVE // CD RESET',
      'COMBO \u00d74',
      'CENTER BREACHED',
      'CLUTCH OVERTIME',
      'NETWORK OVERRUN',
    ]);
    const renderer = readFileSync(fileURLToPath(new URL('./renderer.ts', import.meta.url)), 'utf8');
    for (const text of ['LOCK BROKEN +', 'SHIELD CRACKED \u00d72', 'JAM CUT +', 'OVERDRIVE // CD RESET']) expect(renderer).toContain(text);
    expect(calloutFor({ type: 'shot', a: at, b: at, pierce: false })).toBeNull();
    expect(calloutFor({ type: 'act', act: 1 })).toBeNull();
  });

  it(`keeps the last ${FEED_MAX} lines with ids that only grow`, () => {
    const feed = emptyFeed();
    for (let i = 0; i < FEED_MAX + 3; i++) recordFeed(feed, [{ type: 'crack', pos: at, angle: 0 }], i);
    expect(feed.items).toHaveLength(FEED_MAX);
    expect(feed.items.map((f) => f.t)).toEqual([3, 4, 5, 6, 7, 8, 9, 10]);
    expect(feed.items.map((f) => f.id)).toEqual([4, 5, 6, 7, 8, 9, 10, 11]);
    feed.items.length = 0; // a new match
    recordFeed(feed, [{ type: 'core', pos: at, angle: 0 }], 0);
    expect(feed.items[0].id).toBe(12);
  });

  it('records every counter-play of a real match', () => {
    const s = createGame(match);
    const feed = emptyFeed();
    const all: string[] = [];
    while (s.phase === 'playing') {
      step(s, botInput(s));
      const before = feed.nextId;
      recordFeed(feed, s.events, s.t);
      all.push(...feed.items.filter((f) => f.id >= before).map((f) => f.text));
    }
    expect(all.filter((t) => t.startsWith('LOCK BROKEN')).length).toBe(s.stats.locksBroken);
    expect(all.filter((t) => t.startsWith('SHIELD CRACKED')).length).toBe(s.stats.breachersCracked);
    expect(all.filter((t) => t.startsWith('JAM CUT')).length).toBe(s.stats.jammersCancelled);
    expect(all).toContain('COMBO \u00d72');
    expect(all.at(-1)).toBe('CLUTCH SURVIVED');
  });
});

// ---------------------------------------------------------------- snapshot

describe('kiosk snapshot', () => {
  it('carries the live run: clock, score, combo, act, relays, ladder rows and feed', () => {
    const game = flown(22);
    const ladder = [{ ...entry('C9X', 29_000, 1), pose: '1.AAAA' }];
    const feed = [{ id: 1, t: 0, text: 'DROP IN', tone: 'chalk' as const }];
    const s = boothSnapshot(input({ game, ladder, feed, ghost: ghostFor(ladder, 'challenge') }));
    expect(s).toMatchObject({ screen: 'playing', mode: 'challenge', seed: 'C9-GDC27', seedCode: 'C9-GDC27', eventLabel: 'GDC 2027', autopilot: false, pending: false, paused: false, result: null });
    expect(s.timeLeft).toBeCloseTo(60 - game.t, 6);
    expect([s.score, s.combo, s.multiplier, s.act]).toEqual([game.score, game.combo, game.multiplier, 2]);
    expect(s.relays.map((r) => r.id)).toEqual(['ALPHA', 'CENTER', 'BRAVO']);
    expect(s.relays.map((r) => r.integrity)).toEqual(game.relays.map((r) => r.integrity));
    // ladder rows leave the flight and score traces behind
    expect(s.ladder).toEqual([{ tag: 'C9X', score: 29_000, rank: 'S' }]);
    expect(s.ghostLeader).toEqual({ tag: 'C9X', score: 29_000, rank: 'S' });
    expect(s.ghostSplit.status).not.toBe('no-trace');
    expect(s.ghostSplit.text).toContain('vs #1');
    expect(s.feed).toEqual(feed);
    expect(s.feed[0]).not.toBe(feed[0]);
    expect(JSON.stringify(s)).not.toContain('pose');
  });

  it('on attract offers the booth seed, not the autopilot demo seed, and races no ghost', () => {
    const demo = flown(6, makeConfig({ seed: 99, seedLabel: 'AUTOPILOT', mode: 'attract' }));
    const ladder = [entry('NOV', 12_000, 1)];
    const s = boothSnapshot(input({ game: demo, screen: 'attract', ladder, ghost: ghostFor(ladder, 'challenge') }));
    expect([s.seed, s.seedCode, s.autopilot]).toEqual(['C9-GDC27', 'C9-GDC27', true]);
    expect(s.ghostSplit.status).toBe('no-trace');
    expect(s.ghostLeader).toEqual({ tag: 'NOV', score: 12_000, rank: 'B' });
    const daily = boothSnapshot(input({ game: demo, screen: 'attract', config: normalizeConfig(null, null), mode: 'daily' }));
    expect([daily.seed, daily.seedCode]).toEqual([DAY.label, runCode(DAY.seed)]);
  });

  it('on the report carries the rank and verdict, with the code that replays the run', () => {
    const open = makeConfig({ seed: 0x1234abcd, seedLabel: 'OPEN-1234AB', mode: 'open' });
    const game = simulate(open, botInput);
    const s = boothSnapshot(input({ game, screen: 'results', mode: 'open' }));
    expect(s.result).toEqual({ rank: game.result!.rank, survived: true, headline: expect.stringContaining('HOLD') });
    expect([s.seed, s.seedCode, s.timeLeft]).toEqual(['OPEN-1234AB', 'RUN-1234ABCD', 0]);
  });

  it('survives the wire: structured clone and JSON both parse back to the same snapshot', () => {
    const ladder = [entry('C9X', 29_000, 1), entry('NOV', 9_000, 2)];
    const s = boothSnapshot(input({ game: flown(30), ladder, ghost: ghostFor(ladder, 'challenge'), feed: [{ id: 3, t: 12.5, text: 'JAM CUT +200', tone: 'blue' }] }));
    for (const raw of [structuredClone(wire(stateMsg(s))), JSON.parse(JSON.stringify(wire(stateMsg(s))))]) expect(parseBoothMessage(raw)).toEqual(stateMsg(s));
  });
});

// -------------------------------------------------------------- validation

describe('booth message validation', () => {
  const good = boothSnapshot(input({ ladder: [entry('C9X', 100, 1)] }));
  const withSnapshot = (patch: object) => wire(stateMsg({ ...good, ...patch } as BoothSnapshot));

  it('accepts the commands and sanitizes a config push', () => {
    for (const type of ['HELLO', 'BYE', 'TRIGGER_ATTRACT'] as const) expect(parseBoothMessage({ v: 1, type, from: 'ops-1' })).toEqual({ type, from: 'ops-1' });
    expect(parseBoothMessage({ v: 1, type: 'SET_CONFIG', from: 'ops-1', config: { event: ' <gdc> 2027 ', seed: 'c9 gdc27!' } })).toEqual({
      type: 'SET_CONFIG',
      from: 'ops-1',
      config: { event: 'GDC 2027', seed: 'C9GDC27' },
    });
    expect(parseBoothMessage({ v: 1, type: 'CLEAR_LADDER', from: 'ops-1', partition: HERE })).toEqual({ type: 'CLEAR_LADDER', from: 'ops-1', partition: HERE });
    expect(parseBoothMessage(withSnapshot({}))).not.toBeNull();
  });

  it('drops anything malformed, oversized or from another protocol', () => {
    const bad: unknown[] = [
      null,
      'HELLO',
      [],
      { type: 'HELLO', from: 'x' },
      { v: 2, type: 'HELLO', from: 'x' },
      { v: 1, type: 'HELLO', from: '' },
      { v: 1, type: 'HELLO', from: 'x'.repeat(41) },
      { v: 1, type: 'RESTART', from: 'x' },
      { v: 1, type: 'SET_CONFIG', from: 'x' },
      { v: 1, type: 'CLEAR_LADDER', from: 'x', partition: 'NO-SEPARATOR' },
      { v: 1, type: 'CLEAR_LADDER', from: 'x', partition: 'A|B|C' },
      { v: 1, type: 'STATE', from: 'x', seq: 1 },
      withSnapshot({ screen: 'menu' }),
      withSnapshot({ score: NaN }),
      withSnapshot({ score: '100' }),
      withSnapshot({ eventLabel: 'X'.repeat(25) }),
      withSnapshot({ relays: good.relays.slice(0, 2) }),
      withSnapshot({ relays: [...good.relays].reverse() }),
      withSnapshot({ ladder: Array(6).fill(good.ladder[0]) }),
      withSnapshot({ ladder: [{ tag: '<x>', score: 1, rank: 'C' }] }),
      withSnapshot({ ladder: [{ tag: 'ABC', score: 1, rank: 'Z' }] }),
      withSnapshot({ feed: [{ id: 1, t: 1, text: 'x'.repeat(41), tone: 'mint' }] }),
      withSnapshot({ feed: [{ id: 1, t: 1, text: 'x', tone: 'purple' }] }),
      withSnapshot({ ghostSplit: { status: 'won', delta: 0, text: '' } }),
      withSnapshot({ result: { rank: 'S', survived: 'yes', headline: '' } }),
      withSnapshot({ paused: undefined }),
      withSnapshot({ config: null }),
    ];
    for (const raw of bad) expect(parseBoothMessage(raw), JSON.stringify(raw)?.slice(0, 160)).toBeNull();
  });
});

// --------------------------------------------------------------- transport

/** Stands in for two same-origin tabs: a `storage` event reaches every tab but the writer, on change only. */
function storageHub() {
  const data = new Map<string, string>();
  const tabs: Array<Set<(e: StorageChange) => void>> = [];
  return (): BoothEnv => {
    const mine = new Set<(e: StorageChange) => void>();
    tabs.push(mine);
    return {
      storage: {
        setItem: (key, value) => {
          if (data.get(key) === value) return;
          data.set(key, value);
          for (const tab of tabs) if (tab !== mine) for (const listener of tab) listener({ key, newValue: value });
        },
      },
      storageEvents: {
        addEventListener: (_type, listener) => void mine.add(listener),
        removeEventListener: (_type, listener) => void mine.delete(listener),
      },
    };
  };
}

describe('booth link transport', () => {
  const open: BoothLink[] = [];
  afterEach(() => open.splice(0).forEach((l) => l.close()));
  const link = (env: BoothEnv) => {
    const l = openBoothLink(env);
    const heard: BoothMessage[] = [];
    l.subscribe((m) => heard.push(m));
    open.push(l);
    return { l, heard };
  };
  const delivered = () => new Promise((r) => setTimeout(r, 30));
  const bc: BoothEnv = { channel: (name) => new BroadcastChannel(name) };

  it(`talks over BroadcastChannel('${BOOTH_CHANNEL}') between windows, never back to itself`, async () => {
    expect(BOOTH_CHANNEL).toBe('skyline9.booth.v1');
    const kiosk = link(bc);
    const wall = link(bc);
    expect(kiosk.l.transport).toBe('broadcast-channel');
    const s = boothSnapshot(input());
    kiosk.l.post(stateMsg(s));
    wall.l.post({ type: 'HELLO', from: 'wall-1' });
    await delivered();
    expect(wall.heard).toEqual([stateMsg(s)]);
    expect(kiosk.heard).toEqual([{ type: 'HELLO', from: 'wall-1' }]);
  });

  it('ignores foreign traffic on the channel', async () => {
    const wall = link(bc);
    const stranger = new BroadcastChannel(BOOTH_CHANNEL);
    stranger.postMessage({ hello: 'world' });
    stranger.postMessage(wire({ type: 'BYE', from: 'kiosk-a' }));
    await delivered();
    stranger.close();
    expect(wall.heard).toEqual([{ type: 'BYE', from: 'kiosk-a' }]);
  });

  it.each(['broadcast-channel', 'local-storage'] as const)('delivers the targeted Cup launch and bracket update over %s', async (transport) => {
    const tab = storageHub();
    const kiosk = link(transport === 'broadcast-channel' ? bc : tab());
    const ops = link(transport === 'broadcast-channel' ? bc : tab());
    const wall = link(transport === 'broadcast-channel' ? bc : tab());
    const request = { type: 'CUP_LAUNCH', from: 'ops', kiosk: 'kiosk-a', cup: createBoothCup([], 'C9-GDC27'), matchId: 'sf2', expectedAt: null } as const;
    ops.l.post(request);
    if (transport === 'broadcast-channel') await delivered();
    expect(kiosk.heard).toEqual([request]);
    const live = acceptCupLaunch(null, request, 100)!;
    kiosk.l.post({ type: 'CUP_SYNC', from: 'kiosk-a', cup: live });
    kiosk.l.post(stateMsg(boothSnapshot(input({ cup: live }))));
    if (transport === 'broadcast-channel') await delivered();
    expect(ops.heard).toEqual(wall.heard.slice(1));
    expect(ops.heard).toMatchObject([{ type: 'CUP_SYNC', cup: live }, { type: 'STATE', snapshot: { cup: live } }]);
  });

  it('stops listening once unsubscribed or closed, and posting after close is harmless', async () => {
    const a = link(bc);
    const b = link(bc);
    const extra: BoothMessage[] = [];
    const off = b.l.subscribe((m) => extra.push(m));
    off();
    a.l.post({ type: 'HELLO', from: 'a' });
    await delivered();
    expect([b.heard.length, extra.length]).toEqual([1, 0]);
    a.l.close();
    expect(() => a.l.post({ type: 'HELLO', from: 'a' })).not.toThrow();
  });

  it('falls back to localStorage events, delivering repeated commands too', () => {
    const tab = storageHub();
    const kiosk = link(tab());
    const ops = link(tab());
    expect(ops.l.transport).toBe('local-storage');
    ops.l.post({ type: 'TRIGGER_ATTRACT', from: 'ops-1' });
    ops.l.post({ type: 'TRIGGER_ATTRACT', from: 'ops-1' });
    expect(kiosk.heard).toHaveLength(2);
    expect(ops.heard).toHaveLength(0);
    // the mailbox is not the ladder, and junk in it is ignored
    expect(MAILBOX_KEY).not.toBe(STORAGE_KEY);
    expect(MAILBOX_KEY).not.toBe('skyline9.booth.v1');
    const raw = tab();
    raw.storage!.setItem(MAILBOX_KEY, '{not json');
    raw.storage!.setItem('unrelated', JSON.stringify({ msg: wire({ type: 'BYE', from: 'x' }) }));
    expect(kiosk.heard).toHaveLength(2);
    kiosk.l.close();
    ops.l.post({ type: 'TRIGGER_ATTRACT', from: 'ops-1' });
    expect(kiosk.heard).toHaveLength(2);
  });

  it('uses the fallback when BroadcastChannel throws, and goes quiet when nothing works', () => {
    const tab = storageHub();
    const broken = () => {
      throw new Error('sandboxed');
    };
    expect(link({ ...tab(), channel: broken }).l.transport).toBe('local-storage');
    const none = link({ channel: broken });
    expect(none.l.transport).toBe('none');
    expect(() => none.l.post({ type: 'HELLO', from: 'x' })).not.toThrow();
    const blocked = link({ ...tab(), storage: { setItem: () => { throw new Error('quota'); } } });
    expect(() => blocked.l.post({ type: 'HELLO', from: 'x' })).not.toThrow();
    // outside a browser there is nothing to join
    expect(browserBoothEnv()).toEqual({});
  });

  it('makes no network calls anywhere in the broadcast layer', () => {
    for (const path of ['./boothSync.ts', './boothDemo.ts', '../SpectatorWall.tsx', '../OpsConsole.tsx']) {
      const src = readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8');
      expect(src, path).not.toMatch(/\bfetch\(|XMLHttpRequest|WebSocket|EventSource|sendBeacon|RTCPeerConnection|importScripts/);
    }
  });
});

describe('booth Cup synchronization', () => {
  const cup = createBoothCup(['KAI', 'ZOE', 'MKO', 'RIN'], 'C9-GDC27');
  const request = { type: 'CUP_LAUNCH', from: 'ops', kiosk: 'kiosk-a', cup, matchId: 'sf1', expectedAt: null } as const;

  it('validates Cup messages and optional snapshot brackets, including older snapshots', () => {
    expect(parseBoothMessage(wire(request))).toEqual(request);
    for (const patch of [{ matchId: 'final' }, { matchId: 'semis' }, { kiosk: '' }, { expectedAt: -2 }, { cup: {} }]) {
      expect(parseBoothMessage({ ...wire(request), ...patch })).toBeNull();
    }
    expect(parseBoothMessage({ v: 1, type: 'CUP_SYNC', from: 'ops', cup: { ...cup, championTag: 'RIN' } })).toBeNull();
    for (const value of [undefined, null, cup]) {
      const snapshot = boothSnapshot(input({ cup: value }));
      expect(parseBoothMessage(wire(stateMsg(snapshot)))).toEqual(stateMsg(snapshot));
    }
    const invalid = { ...boothSnapshot(input()), cup: { ...cup, activeMatchId: 'sf1' } };
    expect(parseBoothMessage({ v: 1, type: 'STATE', from: 'kiosk-a', seq: 1, snapshot: invalid })).toBeNull();
  });

  it('completes just the matching decided duel and rejects double launches and results after reset', () => {
    const live = acceptCupLaunch(null, request, 100)!;
    const { p1Tag, p2Tag } = live.matches.sf1;
    expect([p1Tag, p2Tag, live.seed, live.activeMatchId]).toEqual(['KAI', 'ZOE', 'C9-GDC27', 'sf1']);
    expect(acceptCupLaunch(live, request, 101)).toBeNull();
    const run = simulate(match, botInput);
    const handoff = finishP1(createDuel({ mode: 'challenge', seed: SEED, seedLabel: live.seed, p1Tag: p1Tag!, p2Tag: p2Tag! }), run);
    const decided = toDuelBroadcast(finishP2(startP2(handoff), run))!;
    expect(settleCupDuel(live, live.updatedAt, { ...decided, p1Tag: 'XYZ' }, 110)).toBeNull();
    expect(settleCupDuel(live, live.updatedAt, toDuelBroadcast(handoff), 110)).toBeNull();
    const reset = createBoothCup([], live.seed, 105);
    expect(settleCupDuel(reset, live.updatedAt, decided, 110)).toBeNull();
    expect(acceptCupLaunch(reset, { ...request, expectedAt: 0 }, 110)).toBeNull();
    expect(settleCupDuel(live, live.updatedAt, decided, 110)).toMatchObject({
      activeMatchId: null,
      updatedAt: 110,
      matches: { sf1: { p1Score: run.score, p2Score: run.score, winnerTag: 'KAI', status: 'done' }, final: { p1Tag: 'KAI', status: 'waiting' } },
    });
  });

  it('reopens a cup leg the kiosk abandons, so the other semifinal is not blocked behind a phantom LIVE', () => {
    const live = acceptCupLaunch(null, request, 100)!;
    // SF2 is locked out while SF1 is live
    expect(launchCupMatch(live, 'sf2', 120)).toBe(live);
    const reopened = abandonCupDuel(live, live.updatedAt, 130)!;
    expect(reopened).toMatchObject({ activeMatchId: null, updatedAt: 130, matches: { sf1: { status: 'ready', winnerTag: null } } });
    // every screen accepts it and it supersedes the stale LIVE copy
    expect(parseBoothMessage(wire({ type: 'CUP_SYNC', from: 'kiosk-a', cup: reopened }))).toEqual({ type: 'CUP_SYNC', from: 'kiosk-a', cup: reopened });
    expect(newestCup(live, reopened)).toBe(reopened);
    const store = memoryStore();
    saveBoothCup(store, live);
    saveBoothCup(store, reopened);
    expect(loadBoothCup(store)).toEqual(reopened);
    // Staff Ops can now launch SF2, or relaunch SF1 against the reopened revision
    expect(launchCupMatch(reopened, 'sf2', 140)).toMatchObject({ activeMatchId: 'sf2' });
    expect(acceptCupLaunch(reopened, { ...request, expectedAt: reopened.updatedAt }, 140)).toMatchObject({ activeMatchId: 'sf1' });
  });

  it('never reopens a settled, reset, relaunched or idle bracket', () => {
    const live = acceptCupLaunch(null, request, 100)!;
    const run = simulate(match, botInput);
    const duel = finishP2(startP2(finishP1(createDuel({ mode: 'challenge', seed: SEED, seedLabel: live.seed, p1Tag: 'KAI', p2Tag: 'ZOE' }), run)), run);
    const settled = settleCupDuel(live, live.updatedAt, toDuelBroadcast(duel), 110)!;
    expect(abandonCupDuel(settled, live.updatedAt, 120)).toBeNull();
    expect(abandonCupDuel(createBoothCup([], live.seed, 105), live.updatedAt, 120)).toBeNull();
    const relaunched = launchCupMatch(live, 'sf1', 115);
    expect(abandonCupDuel(relaunched, live.updatedAt, 120)).toBeNull();
    expect(abandonCupDuel(live, null, 120)).toBeNull();
    expect(abandonCupDuel(null, 100, 120)).toBeNull();
    expect(abandonCupDuel(cup, cup.updatedAt, 120)).toBeNull();
  });

  it('persists the newest validated bracket for late joiners and reloads', () => {
    const store = memoryStore();
    const live = acceptCupLaunch(null, request, 100)!;
    expect(loadBoothCup(store)).toBeNull();
    saveBoothCup(store, live);
    saveBoothCup(store, cup);
    expect(newestCup(live, cup)).toBe(live);
    expect(loadBoothCup(store)).toEqual(live);
    store.setItem(CUP_STORAGE_KEY, JSON.stringify({ ...live, championTag: 'AB1' }));
    expect(loadBoothCup(store)).toBeNull();
    store.setItem(CUP_STORAGE_KEY, '{');
    expect(loadBoothCup(store)).toBeNull();
  });
});

describe('kiosk publish cadence', () => {
  it('sends ~10 Hz during play, 1 Hz on the report and at once on any change', () => {
    const due = publishGate();
    const run = { screen: 'playing' };
    let sent = 0;
    for (let frame = 0; frame < 600; frame++) if (due((frame * 1000) / 60, [run.screen], SNAPSHOT_MS)) sent++;
    expect(sent).toBe(100); // 10 seconds at 60 fps
    const report = publishGate();
    let beats = 0;
    for (let frame = 0; frame < 600; frame++) if (report((frame * 1000) / 60, ['results'], HEARTBEAT_MS)) beats++;
    expect(beats).toBe(10);
    const gate = publishGate();
    const board: unknown[] = [];
    expect(gate(0, ['playing', board], SNAPSHOT_MS)).toBe(true);
    expect(gate(16, ['playing', board], SNAPSHOT_MS)).toBe(false);
    expect(gate(33, ['results', board], SNAPSHOT_MS)).toBe(true); // screen transition
    expect(gate(50, ['results', []], SNAPSHOT_MS)).toBe(true); // ladder changed
    expect(gate(51, ['results', board], 0)).toBe(true); // forced
  });
});

// ------------------------------------------------------------------- ops

describe('staff ops commands on the kiosk', () => {
  const push = (seed: string | null): BoothMessage => ({ type: 'SET_CONFIG', from: 'ops', config: normalizeConfig('GDC 2027', seed) });

  it('applies a new config on attract at once', () => {
    expect(kioskActions(push('FINALS'), 'attract', GDC)).toEqual([{ do: 'apply', config: normalizeConfig('GDC 2027', 'FINALS') }, { do: 'publish' }]);
    expect(kioskActions(push('C9-GDC27'), 'attract', GDC)).toEqual([{ do: 'publish' }]);
  });

  it('queues it while a run or its report is up, so the run never moves ladders', () => {
    for (const screen of ['playing', 'results'] as const) {
      expect(kioskActions(push('FINALS'), screen, GDC)).toEqual([{ do: 'defer', config: normalizeConfig('GDC 2027', 'FINALS') }, { do: 'publish' }]);
      // pushing the current config again cancels a queued change
      expect(kioskActions(push('C9-GDC27'), screen, GDC)).toEqual([{ do: 'defer', config: null }, { do: 'publish' }]);
    }
  });

  it('answers HELLO, returns to attract, and clears the named ladder', () => {
    expect(kioskActions({ type: 'HELLO', from: 'w' }, 'playing', GDC)).toEqual([{ do: 'publish' }]);
    expect(kioskActions({ type: 'TRIGGER_ATTRACT', from: 'o' }, 'playing', GDC)).toEqual([{ do: 'attract' }, { do: 'publish' }]);
    expect(kioskActions({ type: 'CLEAR_LADDER', from: 'o', partition: HERE }, 'attract', GDC)).toEqual([{ do: 'clear', partition: HERE }, { do: 'publish' }]);
    expect(kioskActions({ type: 'BYE', from: 'o' }, 'attract', GDC)).toEqual([]);
  });

  it('wires every action into the App, saving nothing outside lockRun', () => {
    const app = readFileSync(fileURLToPath(new URL('../App.tsx', import.meta.url)), 'utf8');
    for (const action of ["'apply'", "'defer'", "'attract'", "'clear'"]) expect(app).toContain(`action.do === ${action}`);
    expect(app).not.toMatch(/\bsaveEntry\b/);
    // the booth links sit on the attract screen and the report, never in the gameplay dock
    const dock = app.slice(app.indexOf('<footer className="dock">'), app.indexOf('</footer>'));
    expect(dock).toContain('className="dev"');
    expect(dock).not.toMatch(/BoothLinks|booth-links/);
  });

  it('Reset Event Ladder clears one event and seed, and nothing else', () => {
    const store = memoryStore();
    saveEntry(store, entry('AAA', 5_000, 1));
    saveEntry(store, entry('BBB', 6_000, 2));
    saveEntry(store, entry('CCC', 7_000, 3, partitionFor('daily', DAY, GDC)));
    expect(clearPartition(store, HERE)).toBe(2);
    expect(loadBoard(store, HERE)).toEqual([]);
    expect(loadBoard(store, partitionFor('daily', DAY, GDC)).map((e) => e.tag)).toEqual(['CCC']);
    expect(clearPartition(store, HERE)).toBe(0);
    expect(clearPartition({ getItem: store.getItem, setItem: () => { throw new Error('blocked'); } }, partitionFor('daily', DAY, GDC))).toBe(0);
  });
});

describe('booth Top-5 CSV export', () => {
  it('quotes commas, quotes and line breaks (RFC 4180)', () => {
    expect(csvCell('GDC 2027')).toBe('GDC 2027');
    expect(csvCell('SF, CA')).toBe('"SF, CA"');
    expect(csvCell('THE "BIG" ONE')).toBe('"THE ""BIG"" ONE"');
    expect(csvCell('A\r\nB')).toBe('"A\r\nB"');
    expect(csvCell(42)).toBe('42');
  });

  it('neutralises spreadsheet formulas in text cells, never in numbers', () => {
    expect(['=1+1', '+CMD', '-2+3', '@SUM(A1)', '\tx'].map(csvCell)).toEqual(["'=1+1", "'+CMD", "'-2+3", "'@SUM(A1)", "'\tx"]);
    expect(csvCell('=A1,B1')).toBe('"\'=A1,B1"');
    expect(csvCell(-5)).toBe('-5');
  });

  it('writes a BOM, a header and one CRLF row per run', () => {
    const rows = [entry('C9X', 29_045, Date.UTC(2027, 0, 5, 18, 30)), { ...entry('NOV', 9_000, 0), accuracy: 0.664 }];
    const csv = ladderCsv(rows, { event: '-GDC, DAY 1', seed: 'C9-GDC27' });
    expect(csv.startsWith('\uFEFFposition,tag,score,rank,peak_combo,accuracy_pct,event,seed,recorded_at_utc\r\n')).toBe(true);
    expect(csv.split('\r\n').slice(1)).toEqual(['1,C9X,29045,S,12,50,"\'-GDC, DAY 1",C9-GDC27,2027-01-05T18:30:00.000Z', '2,NOV,9000,B,12,66,"\'-GDC, DAY 1",C9-GDC27,', '']);
    expect(ladderCsv([], { event: 'X', seed: 'Y' }).trim().split('\r\n')).toHaveLength(1);
  });

  it('names the file after the event and seed', () => {
    expect(csvFilename('SKY\u2019S THE LIMIT 2026', 'D0105-019E')).toBe('skyline9-top5-sky-s-the-limit-2026-d0105-019e.csv');
    expect(csvFilename('///', 'C9')).toBe('skyline9-top5-booth-c9.csv');
  });
});

// ---------------------------------------------------------- spectator state

describe('spectator wall state', () => {
  const snap = (screen: BoothSnapshot['screen'], paused = false) => ({ ...boothSnapshot(input({ screen })), paused });
  const follow = (state: KioskFeedState, msg: BoothMessage, now: number) => followKiosk(state, msg, now);

  it('follows a kiosk, drops stale sequence numbers and forgets it on BYE or silence', () => {
    let s = follow(NO_KIOSK, stateMsg(snap('attract'), 'a', 5), 1000);
    expect([s.source, s.seq, kioskLive(s, 1000)]).toEqual(['a', 5, true]);
    expect(follow(s, stateMsg(snap('playing'), 'a', 4), 1100)).toBe(s);
    s = follow(s, stateMsg(snap('playing'), 'a', 6), 1100);
    expect(s.snapshot!.screen).toBe('playing');
    expect(kioskLive(s, 1100 + STALE_MS)).toBe(true);
    expect(kioskLive(s, 1101 + STALE_MS)).toBe(false);
    expect(follow(s, { type: 'BYE', from: 'other' }, 1200)).toBe(s);
    expect(follow(s, { type: 'BYE', from: 'a' }, 1200)).toEqual(NO_KIOSK);
    expect(follow(s, { type: 'HELLO', from: 'w' }, 1200)).toBe(s);
  });

  it('switches windows only when a run starts, or the current one is hidden or gone', () => {
    const idle = follow(NO_KIOSK, stateMsg(snap('attract'), 'a'), 0);
    expect(follow(idle, stateMsg(snap('attract'), 'b'), 10)).toBe(idle);
    expect(follow(idle, stateMsg(snap('playing'), 'b'), 10).source).toBe('b');
    const busy = follow(NO_KIOSK, stateMsg(snap('playing'), 'a'), 0);
    expect(follow(busy, stateMsg(snap('playing'), 'b'), 10)).toBe(busy);
    expect(follow(busy, stateMsg(snap('attract'), 'b'), STALE_MS + 1).source).toBe('b');
    const hidden = follow(NO_KIOSK, stateMsg(snap('attract', true), 'a'), 0);
    expect(follow(hidden, stateMsg(snap('attract'), 'b'), 10).source).toBe('b');
    // a long-hidden window's heartbeat slows to one a minute
    expect([kioskLive(hidden, STALE_MS + 1), kioskLive(hidden, HIDDEN_STALE_MS + 1)]).toEqual([true, false]);
  });

  it('turns the split into an emerald or amber pace bar against the named #1', () => {
    const ladder = [entry('C9X', 29_000, 1)];
    const base = boothSnapshot(input({ ladder, ghost: ghostFor(ladder, 'challenge') }));
    const at = (status: 'ahead' | 'behind' | 'tied', delta: number, text: string) => splitBar({ ...base, ghostSplit: { status, delta, text } });
    expect(at('ahead', 1_420, '+1,420 vs #1')).toMatchObject({ tone: 'ahead', headline: '+1,420 vs #1 C9X', diverging: true });
    expect(at('ahead', 1_420, '+1,420 vs #1').fill).toBeCloseTo(Math.sqrt(1420 / 15_000), 6);
    expect(at('behind', -680, '\u2212680 vs #1')).toMatchObject({ tone: 'behind', headline: '\u2212680 vs #1 C9X' });
    expect(at('behind', -680, '\u2212680 vs #1').fill).toBeLessThan(0);
    expect(at('tied', 0, '\u00b10 vs #1').fill).toBeCloseTo(0);
    expect(at('ahead', 90_000, '+90,000 vs #1').fill).toBe(1);
    expect(splitBar({ ...base, screen: 'results', ghostSplit: { status: 'ahead', delta: 5, text: '+5 vs #1' } }).detail).toBe('FINAL SPLIT \u00b7 #1 C9X 29,000');
  });

  it('shows the champion on attract, rank pace without a ghost, and an open spot on an empty ladder', () => {
    const ladder = [entry('C9X', 29_000, 1)];
    expect(splitBar(boothSnapshot(input({ screen: 'attract', ladder })))).toMatchObject({ tone: 'champion', headline: '#1 C9X \u00b7 29,000' });
    expect(splitBar(boothSnapshot(input({ screen: 'attract' }))).headline).toBe('THE #1 SPOT IS OPEN');
    const open = boothSnapshot(input({ mode: 'open' }));
    expect(splitBar({ ...open, score: 7_500 })).toMatchObject({ tone: 'pace', headline: 'NEXT: A 15,000', fill: 0.5, diverging: false });
    expect(splitBar({ ...open, score: 50_000 })).toMatchObject({ headline: 'BOOTH #1 PACE', fill: 1 });
  });

  it('colours relay pillars at the cabinet thresholds and captions the score', () => {
    const relay = (integrity: number, breached = false) => relayTone({ id: 'ALPHA', integrity, breached });
    expect([relay(61), relay(60), relay(30), relay(0, true)]).toEqual(['ok', 'warn', 'crit', 'down']);
    const s = boothSnapshot(input());
    expect(scoreCaption(s)).toBe('LIVE SCORE');
    expect(scoreCaption({ ...s, autopilot: true })).toBe('AUTOPILOT SCORE');
    expect(scoreCaption({ ...s, screen: 'attract' })).toBe('AUTOPILOT \u00b7 STEP UP & PLAY');
    const report = { ...s, screen: 'results' as const, result: { rank: 'S' as const, survived: true, headline: '' } };
    expect(scoreCaption(report)).toBe('FINAL SCORE \u00b7 RANK S');
    // a preview or demo report never reads as a fan's score
    expect(scoreCaption({ ...report, autopilot: true })).toBe('AUTOPILOT RUN \u00b7 RANK S');
  });

  it('detects live Booth Record and 2P Duel lead overtakes for the Spectator Wall crown banner', () => {
    const base = boothSnapshot(input({ ladder: [entry('C9X', 15_000, 1)] }));
    expect(crownStatus({ ...base, score: 15_000 })).toBeNull();
    expect(crownStatus({ ...base, score: 16_250 })).toEqual({
      broken: true,
      margin: 1_250,
      holder: 'C9X',
      label: 'NEW BOOTH RECORD · +1,250 OVER C9X',
    });
    // attract and results screens never show a live overtake banner
    expect(crownStatus({ ...base, screen: 'attract', score: 25_000 })).toBeNull();
    expect(crownStatus({ ...base, screen: 'results', score: 25_000 })).toBeNull();
    // 2P Duel P2 overtaking P1 shows LEAD TAKEN against P1's custom fan tag
    const duelSnap: BoothSnapshot = {
      ...base,
      score: 18_400,
      duel: {
        stage: 'p2_live',
        p1Tag: 'KAI',
        p1Score: 17_000,
        p1Rank: 'A',
        p2Tag: 'ZOE',
        p2Score: null,
        p2Rank: null,
        winner: null,
        margin: 0,
      },
    };
    expect(crownStatus(duelSnap)).toEqual({
      broken: true,
      margin: 1_400,
      holder: 'KAI',
      label: 'LEAD TAKEN · +1,400 OVER KAI',
    });
    expect(crownStatus({ ...duelSnap, score: 16_900 })).toBeNull();
    // custom fan tags survive START_DUEL wire validation and sanitize invalid chars
    expect(parseBoothMessage({ v: 1, type: 'START_DUEL', from: 'ops-1', p1Tag: 'kai!', p2Tag: 'zoe' })).toEqual({
      type: 'START_DUEL',
      from: 'ops-1',
      p1Tag: 'KAI',
      p2Tag: 'ZOE',
    });
  });
});

describe('spectator one-tab demo', () => {
  it('opens mid-fight with score, feed, a stand-in ladder led by C9X and a ghost split', () => {
    const demo = createDemo(GDC, DAY, []);
    const s = demoSnapshot(demo);
    expect(s.timeLeft).toBeCloseTo(60 - DEMO_WARM, 0);
    expect(s.score).toBeGreaterThan(0);
    expect(s.feed.length).toBeGreaterThan(3);
    expect(demo.standIn).toBe(true);
    expect(s.ladder.map((r) => r.tag)).toEqual(['C9X', 'NOV', 'ACE']);
    expect(s.ladder[0].score).toBeGreaterThan(s.ladder[1].score);
    expect(s).toMatchObject({ screen: 'playing', autopilot: true, seed: 'C9-GDC27', seedCode: 'C9-GDC27' });
    expect(splitBar(s).headline).toContain('vs #1 C9X');
    expect(parseBoothMessage(wire(stateMsg(s)))).not.toBeNull();
  });

  it('is deterministic, falls behind early, overtakes late, then loops', () => {
    const a = createDemo(GDC, DAY, []);
    const b = createDemo(GDC, DAY, []);
    expect(demoSnapshot(a)).toEqual(demoSnapshot(b));
    const seen = new Set<string>([demoSnapshot(a).ghostSplit.status]);
    for (let i = 0; i < 400 && a.game.phase === 'playing'; i++) {
      advanceDemo(a, 0.1);
      seen.add(demoSnapshot(a).ghostSplit.status);
    }
    expect([...seen]).toEqual(expect.arrayContaining(['behind', 'ahead']));
    const end = demoSnapshot(a);
    expect([end.screen, end.ghostSplit.status, end.result?.survived]).toEqual(['results', 'ahead', true]);
    advanceDemo(a, DEMO_HOLD / 2);
    expect(demoSnapshot(a).screen).toBe('results');
    advanceDemo(a, DEMO_HOLD);
    expect(demoSnapshot(a)).toMatchObject({ screen: 'playing', score: 0, timeLeft: 60 });
    expect(demoSnapshot(a).feed.map((f) => f.text)).toEqual(['DROP IN \u00b7 C9-GDC27']);
  }, 20_000);

  it('races the real champion when this booth has one, and follows the Daily Seed without a tournament code', () => {
    const real = simulate(match, botInput);
    const booth = [{ ...entry('REX', real.result!.score, 1), trace: scoreTrace(real.result!.timeline) }];
    const demo = createDemo(GDC, DAY, booth);
    expect([demo.standIn, demo.ghost?.tag]).toEqual([false, 'REX']);
    const daily = demoSnapshot(createDemo(normalizeConfig(null, null), DAY, [], 0));
    expect([daily.seed, daily.seedCode, daily.mode]).toEqual([DAY.label, runCode(DAY.seed), 'daily']);
  });

  it('opens ?demo=cup on a live Grand Final with real scores and a changing same-seed split', () => {
    const url = new URL(screenUrl('https://example.test/', 'spectator', GDC, { demo: 'cup' }));
    const mode = spectatorDemoMode(url.search);
    expect(url.search).toContain('screen=spectator&demo=cup');
    expect(mode).toBe('cup');
    const demo = createDemo(GDC, DAY, [], DEMO_WARM, mode!);
    const start = demoSnapshot(demo);
    expect(start).toMatchObject({
      autopilot: true,
      screen: 'playing',
      cup: { seed: GDC.seed, activeMatchId: 'final', matches: { sf1: { status: 'done' }, sf2: { status: 'done' }, final: { status: 'live' } } },
      duel: { stage: 'p2_live', p1Tag: start.cup?.matches.sf1.winnerTag, p2Tag: start.cup?.matches.sf2.winnerTag },
    });
    for (const match of [start.cup!.matches.sf1, start.cup!.matches.sf2]) {
      expect(match.p1Score).toBeGreaterThan(0);
      expect(match.p2Score).toBeGreaterThan(0);
    }
    expect(splitBar(start).diverging).toBe(true);
    expect(demoSnapshot(createDemo(GDC, DAY, [], DEMO_WARM, 'cup'))).toEqual(start);
    expect(parseBoothMessage(wire(stateMsg(start)))?.type).toBe('STATE');
    advanceDemo(demo, 8);
    expect(demoSnapshot(demo).ghostSplit.delta).not.toBe(start.ghostSplit.delta);
    advanceDemo(demo, 60);
    const end = demoSnapshot(demo);
    expect(end).toMatchObject({ screen: 'results', cup: { activeMatchId: null, championTag: end.cup?.matches.final.winnerTag, matches: { final: { status: 'done' } } } });
    expect(end.cup?.championTag).toMatch(/^[A-Z0-9]{3}$/);
    advanceDemo(demo, DEMO_HOLD);
    expect(demoSnapshot(demo).cup?.matches).toEqual(start.cup?.matches);
    expect(demoSnapshot(createDemo(GDC, DAY, [], 0, 'duel')).cup).toBeUndefined();
  });

  it('never touches storage', () => {
    const src = readFileSync(fileURLToPath(new URL('./boothDemo.ts', import.meta.url)), 'utf8');
    expect(src).not.toMatch(/localStorage|browserStore|saveEntry|lockRun|setItem/);
    expect(demoLadder(match, 'DEMO').every((e) => e.partition === 'DEMO')).toBe(true);
  });
});

// ------------------------------------------------------------------ styles

describe('booth screen styles', () => {
  const css = readFileSync(fileURLToPath(new URL('../booth.css', import.meta.url)), 'utf8');

  it('keeps every rule under .wall or .ops classes, which the cabinet never uses', () => {
    const rules = css
      .replace(/\/\*[\s\S]*?\*\//g, '')
      .replace(/@keyframes [\w-]+\s*\{(?:[^{}]*\{[^{}]*\})*\s*\}/g, '')
      .replace(/@media[^{]*\{/g, '');
    const selectors = [...rules.matchAll(/([^{}]+)\{[^{}]*\}/g)].flatMap((m) => m[1].split(',').map((x) => x.trim()));
    expect(selectors.length).toBeGreaterThan(80);
    for (const sel of selectors) expect(sel).toMatch(/^\.(wall|ops)(-[\w-]+)?(?![\w-])/);
    for (const path of ['../App.tsx', '../TouchDeck.tsx'])
      expect(readFileSync(fileURLToPath(new URL(path, import.meta.url)), 'utf8'), path).not.toMatch(/className=(\{`|")(wall|ops|wsplit|pillar)/);
  });

  it('holds the cabinet visual language: square corners, no glow, blur or purple', () => {
    for (const [, r] of css.matchAll(/border-radius:\s*([^;]+);/g)) expect(r.trim()).toMatch(/^[0-2]px$/);
    const vars = 'inset 0 1px 0 rgba(255, 255, 255, 0.09)'; // --bezel-hi
    const shadows = [...css.matchAll(/(?:box|text)-shadow:\s*([^;]+);/g)]
      .flatMap((m) => m[1].split(/,(?![^(]*\))/).map((x) => x.trim()))
      // design-pixel offsets read as pixels
      .map((s) => s.replace(/calc\(var\(--u\) \* (-?\d+)\)/g, '$1px').replace(/^inset 0 1px 0 var\(--bezel-hi\)$/, vars));
    const hardInset = /^inset\s+-?\d+(px)?\s+-?\d+(px)?\s+0(px)?\s/;
    const neutralDepth = /^0\s+\d+px\s+\d+px\s+rgba\(0,\s*0,\s*0,\s*0?\.\d+\)$/;
    for (const s of shadows) expect(hardInset.test(s) || neutralDepth.test(s), s).toBe(true);
    expect(css).not.toMatch(/backdrop-filter|filter:\s*blur|drop-shadow/);
    expect(css.toLowerCase()).not.toMatch(/#(8b5cf6|a855f7|7c3aed|6d28d9|9333ea|c084fc|6366f1|818cf8)/);
  });
});
