import { describe, expect, it } from 'vitest';
import {
  createDuel,
  duelFlag,
  duelPreviewFlag,
  duelVerdict,
  finishP1,
  finishP2,
  parseDuelBroadcast,
  renameP1,
  renameP2,
  startP2,
  toDuelBroadcast,
} from './duel';
import { boothSnapshot, kioskActions, parseBoothMessage, scoreCaption, splitBar } from './boothSync';
import { createDemo, demoSnapshot } from './boothDemo';
import { botInput, makeConfig, simulate } from './engine';
import { dailySeed } from './prng';

describe('2-Player Booth Duel state machine', () => {
  const cfg = makeConfig({ seed: 0x42424242, seedLabel: 'C9-GDC26', mode: 'challenge' });

  it('parses ?duel=1, ?mode=duel, and ?preview=duel flags', () => {
    expect(duelFlag('?duel=1')).toBe(true);
    expect(duelFlag('?mode=duel')).toBe(true);
    expect(duelFlag('?seed=C9-GDC26')).toBe(false);
    expect(duelPreviewFlag('?preview=duel')).toBe(true);
    expect(duelPreviewFlag('?preview=results')).toBe(false);
  });

  it('runs full P1 -> handoff (10 Hz ghost) -> P2 -> decided verdict on exact same seed', () => {
    const p1Run = simulate(cfg, (st) => {
      const inp = botInput(st);
      if (st.t >= 20 && st.t < 45 && st.t % 2 < 1.2) inp.fire = false;
      return inp;
    });
    const p2Run = simulate(cfg, botInput);

    let d = createDuel({ mode: 'challenge', seed: cfg.seed, seedLabel: cfg.seedLabel, p1Tag: 'c9a', p2Tag: 'c9b' });
    expect(d.stage).toBe('p1_live');
    expect(d.p1Tag).toBe('C9A');
    expect(d.p2Tag).toBe('C9B');

    d = finishP1(d, p1Run);
    expect(d.stage).toBe('handoff');
    expect(d.p1?.score).toBe(p1Run.result?.score);
    expect(d.p1Ghost?.tag).toBe('C9A');
    expect(d.p1Ghost?.trace.length).toBeGreaterThan(10);
    expect(d.p1Ghost?.pose?.length).toBeGreaterThan(100);

    d = renameP1(d, 'KIA');
    expect(d.p1Tag).toBe('KIA');
    expect(d.p1?.tag).toBe('KIA');
    expect(d.p1Ghost?.tag).toBe('KIA');

    d = startP2(d);
    expect(d.stage).toBe('p2_live');
    expect(d.seed).toBe(cfg.seed);

    d = finishP2(d, p2Run);
    expect(d.stage).toBe('decided');
    d = renameP2(d, 'OXY');
    expect(d.p2Tag).toBe('OXY');

    const v = duelVerdict(d);
    expect(v).not.toBeNull();
    expect(v!.winner).toBe(p2Run.result!.score > p1Run.result!.score ? 'p2' : p2Run.result!.score < p1Run.result!.score ? 'p1' : 'tie');
    expect(v!.margin).toBe(Math.abs(p2Run.result!.score - p1Run.result!.score));
  });

  it('detects exact tie when both players play identical deterministic input', () => {
    const runA = simulate(cfg, botInput);
    const runB = simulate(cfg, botInput);
    const d = finishP2(startP2(finishP1(createDuel({ mode: 'challenge', seed: cfg.seed, seedLabel: cfg.seedLabel }), runA)), runB);
    const v = duelVerdict(d)!;
    expect(v.winner).toBe('tie');
    expect(v.margin).toBe(0);
    expect(v.headline).toContain('DEAD HEAT');
  });

  it('validates duel broadcast payloads and rejects forged data', () => {
    const runA = simulate(cfg, botInput);
    const d = finishP1(createDuel({ mode: 'challenge', seed: cfg.seed, seedLabel: cfg.seedLabel }), runA);
    const b = toDuelBroadcast(d);
    expect(parseDuelBroadcast(b)).toEqual(b);
    expect(parseDuelBroadcast({ ...b, stage: 'hacked' })).toBeNull();
    expect(parseDuelBroadcast({ ...b, p1Tag: 'TOOLONG' })).toBeNull();
    expect(parseDuelBroadcast({ ...b, margin: -10 })).toBeNull();
  });

  it('broadcasts START_DUEL and live duel snapshots over BroadcastChannel schema', () => {
    const msg = parseBoothMessage({ v: 1, type: 'START_DUEL', from: 'ops-1', p1Tag: 'C9A', p2Tag: 'C9B' });
    expect(msg).toEqual({ type: 'START_DUEL', from: 'ops-1', p1Tag: 'C9A', p2Tag: 'C9B' });
    expect(kioskActions(msg!, 'attract', { event: 'GDC', seed: 'C9-GDC26' })).toEqual([
      { do: 'startDuel', p1Tag: 'C9A', p2Tag: 'C9B' },
      { do: 'publish' },
    ]);

    const demo = createDemo({ event: 'GDC 2026', seed: 'C9-GDC26' }, dailySeed(new Date('2026-12-29T12:00:00Z')), [], 24, 'duel');
    const snap = demoSnapshot(demo);
    expect(snap.duel?.stage).toBe('p2_live');
    expect(snap.duel?.p1Tag).toBe('C9A');
    expect(snap.duel?.p2Tag).toBe('C9B');
    expect(scoreCaption(snap)).toContain('2P DUEL');
    expect(splitBar(snap).detail).toContain('2P BOOTH DUEL');

    const roundTrip = parseBoothMessage({ v: 1, type: 'STATE', from: 'kiosk-1', seq: 1, snapshot: snap });
    expect(roundTrip?.type).toBe('STATE');
    if (roundTrip?.type === 'STATE') {
      expect(roundTrip.snapshot.duel?.p1Tag).toBe('C9A');
    }
    // Sanity check boothSnapshot without duel omits it cleanly
    const soloSnap = boothSnapshot({
      game: demo.game,
      screen: 'playing',
      mode: 'challenge',
      config: demo.config,
      pending: false,
      daily: demo.daily,
      ghost: null,
      ladder: [],
      feed: [],
      autopilot: true,
    });
    expect(soloSnap.duel).toBeUndefined();
  });
});
