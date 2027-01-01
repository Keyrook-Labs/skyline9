import { describe, expect, it } from 'vitest';
import { handleMcpRequest, simulateCup, TOOLS } from './server';

describe('SKYLINE 9 JetBrains Junie MCP Server', () => {
  it('initializes and exposes all 4 booth-engineering tools', () => {
    const init = handleMcpRequest({ jsonrpc: '2.0', id: 1, method: 'initialize' }) as { result: { serverInfo: { name: string } } };
    expect(init.result.serverInfo.name).toBe('skyline9-mcp');
    const list = handleMcpRequest({ jsonrpc: '2.0', id: 2, method: 'tools/list' }) as { result: { tools: typeof TOOLS } };
    expect(list.result.tools.map((t) => t.name)).toEqual([
      'skyline9_simulate_seed',
      'skyline9_verify_qr',
      'skyline9_cup_bracket',
      'skyline9_booth_readiness',
    ]);
  });

  it('deterministically simulates seeds, verifies QR codes, and builds 4-fan cups', () => {
    const sim1 = handleMcpRequest({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'skyline9_simulate_seed', arguments: { seed: 'C9-GDC27' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    const sim2 = handleMcpRequest({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'skyline9_simulate_seed', arguments: { seed: 'C9-GDC27' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(sim1.result.isError).toBe(false);
    expect(sim1.result.content[0].text).toBe(sim2.result.content[0].text);
    const data = JSON.parse(sim1.result.content[0].text);
    expect(data.score).toBeGreaterThan(0);

    const qr = handleMcpRequest({ jsonrpc: '2.0', id: 5, method: 'tools/call', params: { name: 'skyline9_verify_qr', arguments: { seed: 'C9-GDC27', event: 'GDC 2027' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(JSON.parse(qr.result.content[0].text).valid).toBe(true);

    const cup = handleMcpRequest({ jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'skyline9_cup_bracket', arguments: { seed: 'C9-GDC27', tags: ['ACE', 'FOX', 'KAI', 'ZOE'] } } }) as { result: { content: { text: string }[]; isError: boolean } };
    const bracket = JSON.parse(cup.result.content[0].text);
    const final = bracket.matches.final;
    expect(bracket.championTag).toBe(final.p1Score >= final.p2Score ? final.p1Tag : final.p2Tag);

    const ready = handleMcpRequest({ jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'skyline9_booth_readiness', arguments: { seed: 'C9-GDC27', event: 'GDC 2027' } } }) as { result: { content: { text: string }[]; isError: boolean } };
    expect(ready.result.isError).toBe(false);
    const readyData = JSON.parse(ready.result.content[0].text);
    expect(readyData.ready).toBe(true);
    expect(readyData.determinismVerified).toBe(true);
    expect(readyData.qrValid).toBe(true);
  });
});

const call = (id: number, name: string, args: Record<string, unknown>) => {
  const res = handleMcpRequest({ jsonrpc: '2.0', id, method: 'tools/call', params: { name, arguments: args } }) as { result: { content: { text: string }[]; isError: boolean } };
  return { isError: res.result.isError, text: res.result.content[0].text };
};

describe('MCP server edge cases', () => {
  it('answers `params: null` and non-object requests instead of leaving the IDE waiting', () => {
    const nullParams = handleMcpRequest({ jsonrpc: '2.0', id: 9, method: 'tools/call', params: null }) as { id: number; result: { isError: boolean; content: { text: string }[] } };
    expect(nullParams.id).toBe(9);
    expect(nullParams.result.isError).toBe(true);
    expect(nullParams.result.content[0].text).toMatch(/Unknown MCP tool/);
    const nullArgs = handleMcpRequest({ jsonrpc: '2.0', id: 10, method: 'tools/call', params: { name: 'skyline9_verify_qr', arguments: null } }) as { result: { isError: boolean } };
    expect(nullArgs.result.isError).toBe(false);
    for (const raw of [null, [], 'tools/list', 42]) {
      expect(handleMcpRequest(raw)).toEqual({ jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } });
    }
    expect(handleMcpRequest({ jsonrpc: '2.0', method: 'notifications/initialized', params: null })).toBeNull();
  });

  it('verifies the sanitized link the booth actually prints, not the raw argument', () => {
    const qr = JSON.parse(call(11, 'skyline9_verify_qr', { seed: ' c9 gdc27!! ', event: 'gdc\n<2027>' }).text);
    expect(qr.seed).toBe('C9GDC27');
    expect(qr.event).toBe('GDC 2027');
    expect(qr.url).toBe('https://keyrook-labs.github.io/skyline9/?seed=C9GDC27&event=GDC+2027');
    expect(qr.valid).toBe(true);
    // a cabinet on localhost points phones at the public build, exactly like the wall QR
    const local = JSON.parse(call(12, 'skyline9_verify_qr', { seed: 'C9-GDC27', pageUrl: 'http://localhost:5173/' }).text);
    expect(local.url).toBe('https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027');
    const empty = call(13, 'skyline9_verify_qr', { seed: '!!!' });
    expect(empty.isError).toBe(true);
    expect(empty.text).toMatch(/no letters or digits/);
  });

  it('plays every cup leg through the engine, so the bracket depends on the seed and tags', () => {
    const tags = ['KAI', 'ZOE', 'MKO', 'RIN'];
    const a = simulateCup(tags, 'C9-GDC27');
    expect(simulateCup(tags, 'C9-GDC27')).toEqual(a);
    expect(a.championTag).not.toBeNull();
    expect(a.activeMatchId).toBeNull();
    for (const id of ['sf1', 'sf2', 'final'] as const) {
      const m = a.matches[id];
      expect(m.status).toBe('done');
      expect(m.winnerTag).toBe(m.p1Score! >= m.p2Score! ? m.p1Tag : m.p2Tag);
    }
    // the same tag posts the same deterministic score in its semifinal and the final
    const scoreOf = (tag: string) => {
      const semi = [a.matches.sf1, a.matches.sf2].find((m) => m.p1Tag === tag || m.p2Tag === tag)!;
      return semi.p1Tag === tag ? semi.p1Score : semi.p2Score;
    };
    expect(a.matches.final.p1Score).toBe(scoreOf(a.matches.final.p1Tag!));
    expect(a.matches.final.p2Score).toBe(scoreOf(a.matches.final.p2Tag!));
    // no more canned numbers: other tags and another seed produce other scores
    const legs = (c: typeof a) => [c.matches.sf1.p1Score, c.matches.sf1.p2Score, c.matches.sf2.p1Score, c.matches.sf2.p2Score];
    expect(new Set(legs(a)).size).toBeGreaterThan(1);
    expect(legs(simulateCup(tags, 'RUN-00C0FFEE'))).not.toEqual(legs(a));
  }, 20_000);
});
