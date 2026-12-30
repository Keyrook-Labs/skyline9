import { describe, expect, it } from 'vitest';
import { createBoothCup, launchCupMatch, nextPlayableMatch, parseCupBroadcast, recordCupResult } from './cup';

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
