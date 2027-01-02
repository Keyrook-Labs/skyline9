import { spawnSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { challengeSeed } from '../game/challenge';
import { botInput, makeConfig, simulate } from '../game/engine';
import { scoreTrace } from '../game/ghost';
import type { GameEvent } from '../game/types';
import { auditTelemetry, executeTool, fanPilot, handleMcpRequest, simulateCup, TOOLS } from './server';

const names = [
  'skyline9_simulate_seed',
  'skyline9_verify_qr',
  'skyline9_cup_bracket',
  'skyline9_booth_readiness',
  'skyline9_duel_simulate',
  'skyline9_telemetry_audit',
  'skyline9_seed_ladder',
  'skyline9_ghost_split',
];

describe('SKYLINE 9 JetBrains Junie MCP Server', () => {
  it('initializes v3.12.0 and advertises all eight tools and their defaults', () => {
    expect(handleMcpRequest({ id: 1, method: 'initialize' })).toMatchObject({
      id: 1, result: { serverInfo: { name: 'skyline9-mcp', version: '3.12.0' }, capabilities: { tools: {} } },
    });
    const list = handleMcpRequest({ id: 2, method: 'tools/list' }) as { result: { tools: typeof TOOLS } };
    expect(list.result.tools.map((t) => t.name)).toEqual(names);
    for (const tool of list.result.tools) {
      expect(tool.inputSchema).toMatchObject({
        type: 'object', additionalProperties: false, properties: { seed: { type: 'string', default: 'C9-GDC27' } },
      });
    }
    expect(list.result.tools[4].inputSchema.properties).toMatchObject({
      p1Tag: { type: 'string', default: 'C9A' }, p2Tag: { type: 'string', default: 'C9B' },
    });
  });

  it('replays the same benchmark and highlights through tools/call', () => {
    const a = call(3, 'skyline9_simulate_seed', {});
    expect(a.isError).toBe(false);
    expect(call(4, 'skyline9_simulate_seed', { seed: ' c9-gdc27! ' })).toEqual(a);
    expect(JSON.parse(a.text)).toMatchObject({ score: 45813, rank: 'S+', timeSurvived: 60, peakCombo: 83 });
  }, 20_000);

  it('preflights the benchmark, QR and bracket together', () => {
    expect(executeTool('skyline9_booth_readiness')).toMatchObject({
      ready: true, determinismVerified: true, benchmarkScore: 45813, benchmarkRank: 'S+',
      qrValid: true, qrVersion: 5, cupMatches: 3,
    });
  }, 20_000);
});

describe('MCP pass-and-play duel', () => {
  it('matches both real pilots, first strict lead and the exact P2 card stamp', () => {
    const { seed, code } = challengeSeed('C9-GDC27')!;
    const config = makeConfig({ mode: 'challenge', seed, seedLabel: code });
    const trace = (tag: string) => scoreTrace(simulate(config, fanPilot(tag)).result!.timeline);
    const p1 = trace('C9A');
    const p2 = trace('C9B');
    expect(p2.findIndex((score, t) => score > p1[t])).toBe(35);
    expect(executeTool('skyline9_duel_simulate')).toEqual({
      seed: code, numericSeed: seed, p1Tag: 'C9A', p2Tag: 'C9B',
      p1Score: p1[60], p2Score: p2[60], winnerTag: 'C9B', margin: 5685,
      overtakeTimeSec: 35, crownBannerTriggered: true,
      souvenirVerdict: '2P BOOTH DUEL WINNER · P2 C9B · +5,685 OVER P1 C9A · SAME SEED',
    });
  }, 20_000);

  it('allows a temporary ghost lead while P1 keeps the crown', () => {
    expect(executeTool('skyline9_duel_simulate', { seed: ' c9-gdc27! ', p1Tag: 'c9!b', p2Tag: 'c9a' })).toMatchObject({
      seed: 'C9-GDC27', p1Score: 38681, p2Score: 32996, winnerTag: 'C9B', margin: 5685,
      overtakeTimeSec: 5, crownBannerTriggered: false,
      souvenirVerdict: '2P BOOTH DUEL WINNER · P1 C9B · +5,685 OVER P2 C9A · SAME SEED',
    });
  }, 20_000);

  it('does not award a live banner for a win on finish bonuses', () => {
    expect(executeTool('skyline9_duel_simulate', { p1Tag: 'C9B', p2Tag: 'KAI' })).toMatchObject({
      p1Score: 38681, p2Score: 41579, winnerTag: 'KAI', crownBannerTriggered: false,
    });
  }, 20_000);

  it('keeps a dead heat distinct from the cup P1 tiebreak', () => {
    expect(executeTool('skyline9_duel_simulate', { p1Tag: '!ace', p2Tag: 'ACE' })).toMatchObject({
      winnerTag: null, margin: 0, overtakeTimeSec: null, crownBannerTriggered: false,
      souvenirVerdict: '2P BOOTH DUEL TIE · P1 ACE / P2 ACE · 22,339 EACH · SAME SEED',
    });
  }, 20_000);

  it('preserves raw replay seeds and falls back for unusable tags', () => {
    expect(executeTool('skyline9_duel_simulate', { seed: 'run-00c0ffee!', p1Tag: 'x', p2Tag: null })).toMatchObject({
      seed: 'RUN-00C0FFEE', numericSeed: 0xc0ffee, p1Tag: 'C9A', p2Tag: 'C9B', p1Score: 31824, p2Score: 40936,
    });
  }, 20_000);
});

describe('MCP telemetry audit', () => {
  it('counts all 60 elapsed seconds once and preserves fixed-tick clutch times', () => {
    expect(executeTool('skyline9_telemetry_audit')).toMatchObject({
      seed: 'C9-GDC27', score: 45813,
      acts: [
        { act: 1, startSec: 0, endSec: 20, sampleCount: 20, minRelay: 100, meanRelay: 100 },
        { act: 2, startSec: 20, endSec: 45, sampleCount: 25, minRelay: 65.3, meanRelay: 90.49 },
        { act: 3, startSec: 45, endSec: 60, sampleCount: 15, minRelay: 37.3, meanRelay: 61.53 },
      ],
      peakCombo: 83, overdriveCount: 3, parries: 6, lockBreaks: 2, flashCracks: 3, jamCuts: 1, breaches: 0,
      highlights: [{ kind: 'overdrive', t: 53 }, { kind: 'lockBreak', t: 24.9 }, { kind: 'zeroBreach', t: 60 }],
      balanceVerdict: 'TOURNAMENT_READY',
    });
  });

  it('flags an actual breach and retains subsecond highlights', () => {
    expect(executeTool('skyline9_telemetry_audit', { seed: ' test 29!' })).toMatchObject({
      seed: 'TEST29', breaches: 1, balanceVerdict: 'REVIEW_REQUIRED',
      highlights: [{ kind: 'overdrive', t: 20.083333333 }, { kind: 'shieldCrack', t: 23.65 }],
    });
  });

  it('flags incomplete traces and inconsistent event totals without inventing relay samples', () => {
    const result = simulate(makeConfig({ seed: 0xc0ffee }), botInput).result!;
    expect(auditTelemetry(result).balanceVerdict).toBe('TOURNAMENT_READY');
    const partial = auditTelemetry({ ...result, timeline: result.timeline.slice(0, 21) });
    expect(partial.balanceVerdict).toBe('REVIEW_REQUIRED');
    expect(partial.acts[1]).toMatchObject({ sampleCount: 0, minRelay: null, meanRelay: null });
    expect(auditTelemetry({ ...result, stats: { ...result.stats, locksBroken: 99 } }).balanceVerdict).toBe('REVIEW_REQUIRED');
  });

  it('replays identical score, events, telemetry and flight on the sanitized challenge', () => {
    const replay = () => {
      const events: GameEvent[] = [];
      const state = simulate(makeConfig({ mode: 'challenge', seed: 0xc0ffee, seedLabel: 'RUN-00C0FFEE' }), (s) => {
        events.push(...s.events);
        return botInput(s);
      });
      events.push(...state.events);
      return { result: state.result!, events, pose: state.pose };
    };
    const a = replay();
    expect(replay()).toEqual(a);
    expect(a.pose).toHaveLength(601);
    expect(executeTool('skyline9_telemetry_audit', { seed: ' run-00c0ffee ' })).toEqual({
      numericSeed: 0xc0ffee, ...auditTelemetry(a.result),
    });
  }, 20_000);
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

describe('bundled Junie stdio server', () => {
  const script = 'scripts/skyline9-mcp.mjs';

  it('uses the project-root Node entry point from both IDE launchers and only built-in imports', () => {
    const xml = readFileSync('.idea/runConfigurations/SKYLINE9_MCP_Server.xml', 'utf8');
    expect(xml).toContain('type="NodeJSConfigurationType"');
    expect(xml).toContain('working-dir="$PROJECT_DIR$"');
    expect(xml).toContain(`path-to-js-file="${script}"`);
    const junie = JSON.parse(readFileSync('.junie/mcp/mcp.json', 'utf8'));
    expect(junie.mcpServers.skyline9).toMatchObject({ command: 'node', args: [script] });
    const bundle = readFileSync(script, 'utf8');
    expect(bundle).toMatch(/^#!\/usr\/bin\/env node/);
    const imports = [...bundle.matchAll(/(?:\bfrom\s+|\bimport\s*\(?\s*|\brequire\(\s*)["']([^"']+)["']/g)];
    expect(imports.map((m) => m[1])).toEqual(['node:readline']);
  });

  it('answers initialize, list and all eight calls exactly like the TypeScript source in one live process', () => {
    const requests = [
      { jsonrpc: '2.0', id: 1, method: 'initialize' },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/list' },
      ...names.map((name, i) => ({
        jsonrpc: '2.0', id: 3 + i, method: 'tools/call', params: { name, arguments: { seed: ' c9-gdc27! ' } },
      })),
      { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'missing' } },
      { jsonrpc: '2.0', id: 12, method: 'ping' },
    ];
    const child = spawnSync(process.execPath, [script], {
      input: requests.map((req) => JSON.stringify(req)).join('\r\n') + '\r\n', encoding: 'utf8', timeout: 25_000,
    });
    expect(child.error).toBeUndefined();
    expect(child.stderr).toBe('');
    expect(child.status).toBe(0);
    const replies = child.stdout.trim().split('\n').map((line) => JSON.parse(line));
    expect(replies).toEqual(requests.map(handleMcpRequest).filter(Boolean));
    expect(replies[1].result.tools).toHaveLength(8);
    for (const reply of replies.slice(2, 10)) {
      expect(reply.result.isError).toBe(false);
      expect(JSON.parse(reply.result.content[0].text).seed).toBe('C9-GDC27');
    }
    expect(replies[10].result.isError).toBe(true);
    expect(replies[11]).toEqual({ jsonrpc: '2.0', id: 12, result: {} });
  }, 25_000);

  it('benchmarks seed ladders and computes 1 Hz ghost split checkpoints', () => {
    const ladder = executeTool('skyline9_seed_ladder', { seed: 'C9-GDC27', extraSeeds: ['RUN-00C0FFEE'] }) as {
      seed: string;
      evaluatedCount: number;
      recommendedSeed: string;
      entries: Array<{ seed: string; balanceVerdict: string }>;
    };
    expect(ladder.seed).toBe('C9-GDC27');
    expect(ladder.evaluatedCount).toBe(2);
    expect(ladder.entries[0].balanceVerdict).toBe('TOURNAMENT_READY');
    expect(ladder.recommendedSeed).toBe('C9-GDC27');

    const split = executeTool('skyline9_ghost_split', { seed: 'C9-GDC27', pilotTag: 'C9B', rivalTag: 'C9A' }) as {
      seed: string;
      finalMargin: number;
      checkpoints: Array<{ sec: number; delta: number }>;
    };
    expect(split.seed).toBe('C9-GDC27');
    expect(split.finalMargin).toBe(5685);
    expect(split.checkpoints.map((c) => c.sec)).toEqual([10, 20, 30, 45, 60]);
  }, 20_000);
});
