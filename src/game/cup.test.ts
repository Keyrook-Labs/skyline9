import { describe, expect, it } from 'vitest';
import { abortCupMatch, createBoothCup, createDemoChampionCup, cupFilename, cupMarkdown, cupStarted, cupTelemetry, demoCupTopFive, launchCupMatch, nextPlayableMatch, parseCupBroadcast, recordCupResult, stagedCup } from './cup';
import { buildMatchCard, layoutMatchCard, CARD_SAFE } from './matchCard';
import { createDuel, finishP1, finishP2, startP2 } from './duel';
import { botInput, makeConfig, simulate } from './engine';

const fresh = () => createBoothCup([], 'C9-GDC27');

describe('4-fan booth cup', () => {
  it('sanitizes four seeds, places them in order and leaves the final waiting', () => {
    const cup = createBoothCup([' k!aI ', 'zo', null, 'R1N!'], ' c9-gdc27 ');
    expect(cup).toMatchObject({ seed: 'C9-GDC27', seeds: ['KAI', 'ZOE', 'MKO', 'R1N'], activeMatchId: null, championTag: null, updatedAt: 0 });
    expect(cup.matches.sf1).toMatchObject({ id: 'sf1', p1Tag: 'KAI', p2Tag: 'ZOE', status: 'ready' });
    expect(cup.matches.sf2).toMatchObject({ id: 'sf2', p1Tag: 'MKO', p2Tag: 'R1N', status: 'ready' });
    expect(cup.matches.final).toMatchObject({ id: 'final', p1Tag: null, p2Tag: null, status: 'waiting' });
    expect(nextPlayableMatch(cup)?.id).toBe('sf1');
  });

  it('locks one live match at a time and allows a live match to be relaunched', () => {
    const cup = fresh();
    expect(launchCupMatch(cup, 'final')).toBe(cup);
    const live = launchCupMatch(cup, 'sf1');
    expect(live).toMatchObject({ activeMatchId: 'sf1', updatedAt: 1, matches: { sf1: { status: 'live' } } });
    expect(launchCupMatch(live, 'sf2')).toBe(live);
    expect(launchCupMatch(live, 'sf1', 50).updatedAt).toBe(50);
    expect(cup.matches.sf1.status).toBe('ready');
  });

  it('returns an interrupted live match to ready without touching finished legs', () => {
    const cup = fresh();
    const live = launchCupMatch(cup, 'sf1', 40);
    const reopened = abortCupMatch(live, 'sf1', 45);
    expect(reopened).toMatchObject({ activeMatchId: null, updatedAt: 45, matches: { sf1: { status: 'ready', p1Score: null, winnerTag: null } } });
    expect(parseCupBroadcast(JSON.parse(JSON.stringify(reopened)))).toEqual(reopened);
    expect(nextPlayableMatch(reopened)?.id).toBe('sf1');
    expect(launchCupMatch(reopened, 'sf2').activeMatchId).toBe('sf2');
    // not live, or not the active match: untouched
    expect(abortCupMatch(cup, 'sf1', 45)).toBe(cup);
    expect(abortCupMatch(live, 'sf2', 45)).toBe(live);
    const done = recordCupResult(live, 'sf1', 900, 800, 50);
    expect(abortCupMatch(done, 'sf1', 55)).toBe(done);
    // the revision always moves forward, even with a lagging clock
    expect(abortCupMatch(live, 'sf1', 0).updatedAt).toBe(41);
  });

  it('stages an unstarted bracket on the booth seed pushed after the last reset, but never re-seeds a started one', () => {
    const stale = createBoothCup(['ACE', 'FOX', 'KAI', 'ZOE'], 'RUN-0BADF00D', 500);
    expect(cupStarted(stale)).toBe(false);
    expect(cupStarted(null)).toBe(false);
    const staged = stagedCup(stale, stale.seeds, 'C9-GDC27');
    expect(staged).toMatchObject({ seed: 'C9-GDC27', seeds: ['ACE', 'FOX', 'KAI', 'ZOE'], updatedAt: 500 });
    expect(stagedCup(null, [], 'C9-GDC27')).toEqual(createBoothCup([], 'C9-GDC27'));
    const live = launchCupMatch(stale, 'sf1', 600);
    expect(cupStarted(live)).toBe(true);
    expect(stagedCup(live, ['AAA', 'BBB', 'CCC', 'DDD'], 'C9-GDC27')).toBe(live);
    const reopened = abortCupMatch(live, 'sf1', 610);
    const sf1Done = recordCupResult(launchCupMatch(reopened, 'sf1', 620), 'sf1', 1, 2, 630);
    expect(stagedCup(sf1Done, [], 'C9-GDC27')).toBe(sf1Done);
  });

  it('advances semifinal winners to the right slots in either order and crowns the champion', () => {
    const cup = fresh();
    const sf1 = recordCupResult(launchCupMatch(cup, 'sf1'), 'sf1', 500, 750);
    const sf2 = recordCupResult(launchCupMatch(cup, 'sf2'), 'sf2', 900, 800);
    expect(sf1.matches.final).toMatchObject({ p1Tag: 'ZOE', p2Tag: null, status: 'waiting' });
    expect(sf2.matches.final).toMatchObject({ p1Tag: null, p2Tag: 'MKO', status: 'waiting' });
    expect(nextPlayableMatch(sf1)?.id).toBe('sf2');
    expect(nextPlayableMatch(sf2)?.id).toBe('sf1');
    expect(recordCupResult(sf1, 'sf2', 900, 800).matches).toEqual(recordCupResult(sf2, 'sf1', 500, 750).matches);
    const ready = recordCupResult(sf1, 'sf2', 900, 800);
    expect(nextPlayableMatch(ready)).toMatchObject({ id: 'final', status: 'ready', p1Tag: 'ZOE', p2Tag: 'MKO' });
    const done = recordCupResult(launchCupMatch(ready, 'final'), 'final', 700, 1_000);
    expect(done).toMatchObject({ championTag: 'MKO', activeMatchId: null, matches: { final: { status: 'done', p1Score: 700, p2Score: 1_000 } } });
    expect(nextPlayableMatch(done)).toBeNull();
    expect(recordCupResult(done, 'final', 1_000, 700)).toBe(done);
    expect(launchCupMatch(done, 'sf1')).toBe(done);
  });

  it('awards an exact score tie to P1 in both rounds and rejects invalid scores', () => {
    const cup = fresh();
    const first = recordCupResult(cup, 'sf1', 500, 500);
    expect(first.matches.sf1.winnerTag).toBe('KAI');
    const ready = recordCupResult(first, 'sf2', 100, 200);
    expect(recordCupResult(ready, 'final', 0, 0).championTag).toBe('KAI');
    for (const score of [-1, Infinity, NaN, 0.5]) expect(recordCupResult(cup, 'sf1', score, 0)).toBe(cup);
    expect(recordCupResult(cup, 'final', 600, 700)).toBe(cup);
  });
});

describe('parseCupBroadcast', () => {
  it('round-trips ready, live, qualifying and champion states from JSON', () => {
    const cup = fresh();
    const sf1 = launchCupMatch(cup, 'sf1');
    const sf2 = recordCupResult(sf1, 'sf1', 900, 800);
    const ready = recordCupResult(sf2, 'sf2', 0, 1_000);
    const live = launchCupMatch(ready, 'final');
    const done = recordCupResult(live, 'final', 1_000, 1_000);
    for (const state of [cup, sf1, sf2, ready, live, done]) expect(parseCupBroadcast(JSON.parse(JSON.stringify(state)))).toEqual(state);
  });

  it('rejects invalid shape, tags, timestamps, status, scores, winners and progression', () => {
    const cup = fresh();
    const live = launchCupMatch(cup, 'sf1');
    const scored = recordCupResult(live, 'sf1', 500, 500);
    for (const raw of [
      null,
      JSON.stringify(cup),
      { ...cup, seed: '<seed>' },
      { ...cup, seeds: ['abc', 'DEF', 'GHI', 'JKL'] },
      { ...cup, seeds: ['ABC'] },
      { ...cup, updatedAt: Infinity },
      { ...cup, updatedAt: -1 },
      { ...cup, activeMatchId: 'sf1' },
      { ...cup, championTag: 'KAI' },
      { ...cup, matches: { ...cup.matches, sf1: { ...cup.matches.sf1, id: 'sf2' } } },
      { ...cup, matches: { ...cup.matches, final: { ...cup.matches.final, status: 'ready' } } },
      { ...live, matches: { ...live.matches, sf2: { ...live.matches.sf2, status: 'live' } } },
      { ...scored, matches: { ...scored.matches, sf1: { ...scored.matches.sf1, p2Score: null } } },
      { ...scored, matches: { ...scored.matches, sf1: { ...scored.matches.sf1, winnerTag: 'ZOE' } } },
      { ...scored, matches: { ...scored.matches, final: { ...scored.matches.final, p1Tag: 'ZOE' } } },
    ]) expect(parseCupBroadcast(raw)).toBeNull();
  });
});

describe('Ops Cup preview', () => {
  const partition = 'GDC 2027|SEED:C9-GDC27';

  it('ranks the five highest demo legs deterministically, including repeat pilots', () => {
    const demo = createDemoChampionCup('C9-GDC27');
    const rows = demoCupTopFive(demo, partition);
    expect(rows.map(({ tag, score, rank }) => [tag, score, rank])).toEqual([
      ['MKO', 23_600, 'S'],
      ['KAI', 22_100, 'S'],
      ['MKO', 21_150, 'A'],
      ['KAI', 19_400, 'A'],
      ['RIN', 18_300, 'A'],
    ]);
    for (const row of rows) {
      expect(row).toMatchObject({ partition, at: 0 });
      expect(row.accuracy).toBeGreaterThanOrEqual(0.65);
      expect(row.accuracy).toBeLessThan(1);
      expect(row.peakCombo).toBeGreaterThanOrEqual(10);
      expect(Number.isInteger(row.peakCombo)).toBe(true);
    }
    expect(demoCupTopFive(createDemoChampionCup('C9-GDC27'), partition)).toEqual(rows);
  });

  it('uses only completed legs and keeps zero-score finishes', () => {
    const live = launchCupMatch(fresh(), 'sf1');
    expect(demoCupTopFive(live, partition)).toEqual([]);
    const sf1 = recordCupResult(live, 'sf1', 0, 0);
    const sf2 = launchCupMatch(sf1, 'sf2');
    expect(demoCupTopFive(sf2, partition).map(({ tag, score }) => [tag, score])).toEqual([['KAI', 0], ['ZOE', 0]]);
  });

  it('reports all three demo matches, with peak run and final margin', () => {
    expect(cupTelemetry(createDemoChampionCup('C9-GDC27'))).toEqual({
      completed: 3, total: 3, activeMatchId: null, peakScore: 23_600, finalMargin: 1_500,
    });
  });

  it('tracks the active round and distinguishes a tied final from a pending margin', () => {
    const empty = fresh();
    expect(cupTelemetry(empty)).toEqual({ completed: 0, total: 3, activeMatchId: null, peakScore: null, finalMargin: null });
    const sf1 = launchCupMatch(empty, 'sf1');
    expect(cupTelemetry(sf1)).toMatchObject({ completed: 0, activeMatchId: 'sf1', peakScore: null, finalMargin: null });
    const scored = recordCupResult(sf1, 'sf1', 16_000, 0);
    const qualified = recordCupResult(scored, 'sf2', 10_000, 9_000);
    const final = launchCupMatch(qualified, 'final');
    expect(cupTelemetry(final)).toMatchObject({ completed: 2, activeMatchId: 'final', peakScore: 16_000, finalMargin: null });
    expect(cupTelemetry(recordCupResult(final, 'final', 12_000, 12_000))).toMatchObject({
      completed: 3, activeMatchId: null, peakScore: 16_000, finalMargin: 0,
    });
  });
});

describe('cup export & champion card stamp', () => {
  it('builds a valid crowned demo bracket and exports deterministic Markdown + safe filename', () => {
    const demo = createDemoChampionCup('C9-GDC27');
    expect(parseCupBroadcast(JSON.parse(JSON.stringify(demo)))).toEqual(demo);
    expect(demo.championTag).toBe('MKO');
    expect(demo.matches.sf1.winnerTag).toBe('KAI');
    expect(demo.matches.sf2.winnerTag).toBe('MKO');
    expect(demo.matches.final.winnerTag).toBe('MKO');
    expect(cupFilename('GDC 2027 | Booth', 'C9-GDC27')).toBe('skyline9-cup-gdc-2027-booth-c9-gdc27.md');
    const md = cupMarkdown(demo, 'GDC 2027');
    expect(md).toContain('# SKYLINE 9 // RELAY OVERRIDE — 4-Fan Booth Mini-Cup');
    expect(md).toContain('- **Booth Champion:** **MKO**');
    expect(md).toContain('| GRAND FINAL | KAI | 22,100 | MKO | 23,600 | DONE | **MKO** |');
  });

  it('stamps GDC MINI-CUP CHAMPION onto the 1200x675 souvenir card inside the safe QR margin', () => {
    const cfg = makeConfig({ seed: 0x42424242, seedLabel: 'C9-GDC27', mode: 'challenge' });
    const p1Run = simulate(cfg, (st) => {
      const inp = botInput(st);
      if (st.t >= 20 && st.t < 45 && st.t % 2 < 1.2) inp.fire = false;
      return inp;
    });
    const p2Run = simulate(cfg, botInput);
    const d0 = createDuel({ mode: 'challenge', seed: cfg.seed, seedLabel: cfg.seedLabel, p1Tag: 'KAI', p2Tag: 'MKO' });
    const d2 = finishP2(startP2(finishP1(d0, p1Run)), p2Run);
    const model = buildMatchCard(p2Run.result!, {
      tag: 'MKO',
      event: 'GDC 2027',
      replay: 'C9-GDC27',
      date: '2026-12-30',
      link: 'https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027',
      duel: d2,
      cup: { matchLabel: 'GRAND FINAL', championTag: 'MKO' },
    });
    expect(model.duel?.stamp).toMatch(/^GDC MINI-CUP CHAMPION · MKO · /);
    expect(model.duel?.stamp).toContain('SAME SEED');
    const layout = layoutMatchCard(model, (_font, text) => text.length * 8);
    expect(layout.duel).not.toBeNull();
    expect(layout.qr).not.toBeNull();
    expect(layout.duel!.x + layout.duel!.w).toBeLessThanOrEqual(layout.qr!.x - 20);
    expect(layout.duel!.x).toBeGreaterThanOrEqual(CARD_SAFE.x);
  });
});
