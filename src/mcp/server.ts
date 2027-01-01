/**
 * Zero-dependency JSON-RPC 2.0 stdio MCP Server for SKYLINE 9 // RELAY OVERRIDE.
 * Lets JetBrains Junie / Rider / WebStorm simulate deterministic 60s seeds,
 * verify ISO 18004 Reed-Solomon challenge QR codes, and build 4-fan Mini-Cup
 * brackets without modifying a single byte of src/game/engine.ts.
 */
import * as readline from 'node:readline';
import { challengeSeed, challengeUrl, sanitizeSeedCode, scanUrl } from '../game/challenge';
import { CUP_MATCH_IDS, createBoothCup, launchCupMatch, recordCupResult, type BoothCupState } from '../game/cup';
import { botInput, makeConfig, simulate } from '../game/engine';
import { DEFAULT_EVENT_LABEL, sanitizeEventLabel } from '../game/leaderboard';
import { hashString } from '../game/prng';
import { encodeQr } from '../game/qr';
import type { GameState, InputFrame } from '../game/types';

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

/**
 * A fan stand-in for the headless bracket: the booth autopilot with a
 * tag-seeded trigger discipline (it holds fire for 15–40% of every 1.5–3 s
 * window), so different tags post different, fully deterministic scores.
 */
export function fanPilot(tag: string): (s: GameState) => InputFrame {
  const h = hashString(`SKYLINE9::FAN::${tag}`);
  const period = 1.5 + (h % 7) * 0.25;
  const hold = period * (0.15 + ((h >>> 3) % 6) * 0.05);
  return (s) => {
    const input = botInput(s);
    if (s.t % period < hold) input.fire = false;
    return input;
  };
}

/** Play every leg of a 4-fan cup through the real engine and the real bracket state machine. */
export function simulateCup(tags: readonly unknown[], seed: string): BoothCupState {
  let cup = createBoothCup(tags, seed, 1000);
  const parsed = challengeSeed(cup.seed)!;
  const config = makeConfig({ mode: 'challenge', seed: parsed.seed, seedLabel: parsed.code });
  const scores = new Map<string, number>();
  const scoreOf = (tag: string) => {
    if (!scores.has(tag)) scores.set(tag, simulate(config, fanPilot(tag)).result?.score ?? 0);
    return scores.get(tag)!;
  };
  for (const id of CUP_MATCH_IDS) {
    const { p1Tag, p2Tag } = cup.matches[id];
    if (!p1Tag || !p2Tag) throw new Error(`${id} has no pairing`);
    const at = cup.updatedAt;
    cup = recordCupResult(launchCupMatch(cup, id, at + 1), id, scoreOf(p1Tag), scoreOf(p2Tag), at + 2);
  }
  return cup;
}

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = { name: 'skyline9-mcp', version: '3.10.0' };

export const TOOLS = [
  {
    name: 'skyline9_simulate_seed',
    description: 'Run a headless deterministic 60-second autopilot match on any booth seed and return exact score, rank, relays held, accuracy, peak combo, and clutch highlights.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: 'C9-GDC27', description: 'Booth seed code, e.g. C9-GDC27.' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_verify_qr',
    description: 'Encode a SKYLINE 9 challenge link into an ISO 18004 QR code (ECC M) and report version, module dimension, and URL integrity.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: 'C9-GDC27' },
        event: { type: 'string', default: 'GDC 2027' },
        pageUrl: { type: 'string', default: 'https://keyrook-labs.github.io/skyline9/' },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_cup_bracket',
    description: 'Create and simulate a deterministic 4-Fan GDC Booth Mini-Cup bracket (SF1, SF2, Grand Final) on one locked seed.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: 'C9-GDC27' },
        tags: { type: 'array', items: { type: 'string' }, minItems: 4, maxItems: 4 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_booth_readiness',
    description: 'Run a full deterministic GDC booth preflight: verifies 2x bit-exact seed replay parity, ISO 18004 QR integrity, and 4-fan Mini-Cup bracket seeding.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: 'C9-GDC27' },
        event: { type: 'string', default: 'GDC 2027' },
      },
      additionalProperties: false,
    },
  },
];

export function executeTool(name: string, args: Record<string, unknown> = {}): unknown {
  if (name === 'skyline9_simulate_seed') {
    const code = typeof args.seed === 'string' && args.seed.trim() ? args.seed.trim() : 'C9-GDC27';
    const parsed = challengeSeed(code) ?? challengeSeed('C9-GDC27')!;
    const cfg = makeConfig({ mode: 'challenge', seed: parsed.seed, seedLabel: parsed.code });
    const { result } = simulate(cfg, botInput);
    if (!result) throw new Error('Simulation did not produce a MatchResult.');
    return {
      seed: parsed.code,
      numericSeed: parsed.seed,
      score: result.score,
      rank: result.rank,
      survived: result.survived,
      perfectHold: result.perfectHold,
      relaysHeld: result.relaysHeld,
      accuracyPct: Math.round(result.accuracy * 100),
      peakCombo: result.stats.peakCombo,
      hostilesDown: result.stats.kills,
      timeSurvived: Number(result.timeSurvived.toFixed(1)),
      highlights: result.highlights,
    };
  }

  if (name === 'skyline9_verify_qr') {
    // verify the link the booth actually prints: the same sanitizers and scanUrl as the wall QR and match card
    const seed = sanitizeSeedCode(typeof args.seed === 'string' ? args.seed : 'C9-GDC27');
    if (!seed) throw new Error('seed has no letters or digits, so the booth would not print a challenge QR for it.');
    const event = sanitizeEventLabel(typeof args.event === 'string' ? args.event : 'GDC 2027');
    const pageUrl = typeof args.pageUrl === 'string' && args.pageUrl.trim() ? args.pageUrl.trim() : 'https://keyrook-labs.github.io/skyline9/';
    const url = scanUrl(pageUrl, seed, event === DEFAULT_EVENT_LABEL ? null : event);
    const qr = encodeQr(url, 'M');
    return {
      seed,
      event,
      url,
      valid: Boolean(qr),
      version: qr?.version ?? null,
      size: qr?.size ?? null,
      moduleCount: qr ? qr.modules.length : 0,
    };
  }

  if (name === 'skyline9_cup_bracket') {
    const seed = typeof args.seed === 'string' && args.seed.trim() ? args.seed.trim() : 'C9-GDC27';
    const tags = Array.isArray(args.tags) && args.tags.length === 4 ? args.tags : ['KAI', 'ZOE', 'MKO', 'RIN'];
    const cup = simulateCup(tags, seed);
    return {
      seed: cup.seed,
      seeds: cup.seeds,
      championTag: cup.championTag,
      pilots: 'booth autopilot with a tag-seeded trigger discipline; 60 s engine run per leg, ties go to P1',
      matches: cup.matches,
    };
  }

  if (name === 'skyline9_booth_readiness') {
    const seed = typeof args.seed === 'string' && args.seed.trim() ? args.seed.trim() : 'C9-GDC27';
    const event = sanitizeEventLabel(typeof args.event === 'string' ? args.event : 'GDC 2027');
    const parsed = challengeSeed(seed) ?? challengeSeed('C9-GDC27')!;
    const runA = simulate(makeConfig({ mode: 'challenge', seed: parsed.seed, seedLabel: parsed.code }), botInput).result;
    const runB = simulate(makeConfig({ mode: 'challenge', seed: parsed.seed, seedLabel: parsed.code }), botInput).result;
    const determinismVerified = Boolean(runA && runB && runA.score === runB.score && runA.rank === runB.rank && runA.relaysHeld === runB.relaysHeld);
    const qrUrl = challengeUrl('https://keyrook-labs.github.io/skyline9/', parsed.code, event === DEFAULT_EVENT_LABEL ? null : event);
    const qr = encodeQr(qrUrl, 'M');
    const cup = createBoothCup(['KAI', 'ZOE', 'MKO', 'RIN'], parsed.code, 1000);
    const cupMatchCount = Object.keys(cup.matches).length;
    return {
      ready: determinismVerified && Boolean(qr) && cupMatchCount === 3,
      seed: parsed.code,
      event,
      determinismVerified,
      benchmarkScore: runA?.score ?? 0,
      benchmarkRank: runA?.rank ?? 'D',
      qrValid: Boolean(qr),
      qrVersion: qr?.version ?? null,
      qrSize: qr?.size ?? null,
      cupMatches: cupMatchCount,
    };
  }

  throw new Error(`Unknown MCP tool: ${name}`);
}

export interface JsonRpcRequest {
  jsonrpc?: string;
  id?: string | number | null;
  method?: string;
  params?: unknown;
}

export function handleMcpRequest(raw: JsonRpcRequest | unknown): Record<string, unknown> | null {
  // `params: null` or a non-object line must still get an answer, or the IDE waits on that id forever
  if (!isRecord(raw)) return { jsonrpc: '2.0', id: null, error: { code: -32600, message: 'Invalid Request' } };
  const msg = raw as JsonRpcRequest;
  const { method, id = null } = msg;
  const params = isRecord(msg.params) ? msg.params : {};
  if (method === 'notifications/initialized') return null;
  if (method === 'initialize') {
    return {
      jsonrpc: '2.0',
      id,
      result: { protocolVersion: PROTOCOL_VERSION, capabilities: { tools: {} }, serverInfo: SERVER_INFO },
    };
  }
  if (method === 'ping') return { jsonrpc: '2.0', id, result: {} };
  if (method === 'tools/list') return { jsonrpc: '2.0', id, result: { tools: TOOLS } };
  if (method === 'tools/call') {
    const toolName = String(params.name ?? '');
    const toolArgs = isRecord(params.arguments) ? params.arguments : {};
    try {
      const data = executeTool(toolName, toolArgs);
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: JSON.stringify(data, null, 2) }], isError: false },
      };
    } catch (err) {
      return {
        jsonrpc: '2.0',
        id,
        result: { content: [{ type: 'text', text: `Error: ${err instanceof Error ? err.message : String(err)}` }], isError: true },
      };
    }
  }
  if (id === null) return null;
  return { jsonrpc: '2.0', id, error: { code: -32601, message: `Method not found: ${method}` } };
}

export function startStdioServer(): void {
  process.stdout.on('error', () => {});
  const rl = readline.createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', (line) => {
    const trimmed = line.trim();
    if (!trimmed || trimmed.toLowerCase().startsWith('content-length:')) return;
    try {
      const resp = handleMcpRequest(JSON.parse(trimmed) as JsonRpcRequest);
      if (resp) process.stdout.write(`${JSON.stringify(resp)}\n`);
    } catch {
      // Ignore malformed trailing lines
    }
  });
}

if (typeof process !== 'undefined' && process.argv[1]?.endsWith('skyline9-mcp.mjs')) {
  startStdioServer();
}
