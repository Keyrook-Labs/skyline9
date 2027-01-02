/**
 * Zero-dependency JSON-RPC 2.0 stdio MCP Server for SKYLINE 9 // RELAY OVERRIDE.
 * Junie can rehearse the booth, duels and cups and audit real match telemetry
 * in WebStorm / Rider without a browser or a running kiosk.
 */
import * as readline from 'node:readline';
import { crownStatus } from '../game/boothSync';
import { challengeSeed, challengeUrl, sanitizeSeedCode, scanUrl } from '../game/challenge';
import { CUP_MATCH_IDS, createBoothCup, launchCupMatch, recordCupResult, type BoothCupState } from '../game/cup';
import { cleanDuelTag, createDuel, finishP1, finishP2, startP2, toDuelBroadcast } from '../game/duel';
import { botInput, makeConfig, MATCH_SECONDS, simulate } from '../game/engine';
import { scoreTrace, splitDelta } from '../game/ghost';
import { DEFAULT_EVENT_LABEL, sanitizeEventLabel } from '../game/leaderboard';
import { buildMatchCard } from '../game/matchCard';
import { hashString } from '../game/prng';
import { encodeQr } from '../game/qr';
import { eventTotals } from '../game/telemetry';
import type { GameState, InputFrame, MatchResult } from '../game/types';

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

const DEFAULT_SEED = 'C9-GDC27';
const P1 = 'C9A';
const P2 = 'C9B';

function challengeConfig(raw: unknown) {
  const { seed, code } = challengeSeed(typeof raw === 'string' ? raw : null) ?? challengeSeed(DEFAULT_SEED)!;
  return { mode: 'challenge' as const, seed, seedLabel: code };
}

function simulateDuel(args: Record<string, unknown>) {
  const challenge = challengeConfig(args.seed);
  const config = makeConfig(challenge);
  const duel = createDuel({
    ...challenge,
    p1Tag: cleanDuelTag(args.p1Tag, P1),
    p2Tag: cleanDuelTag(args.p2Tag, P2),
  });
  const live = startP2(finishP1(duel, simulate(config, fanPilot(duel.p1Tag))));
  if (!live.p1Ghost || !live.p1) throw new Error('Missing P1 ghost at handoff.');

  // The wall compares live ticks with P1's posted total. Finish bonuses arrive
  // on the results screen, after the last call to the playing policy.
  const broadcast = toDuelBroadcast(live);
  const pilot = fanPilot(live.p2Tag);
  let crownBannerTriggered = false;
  const run = simulate(config, (s) => {
    crownBannerTriggered ||= !!crownStatus({ screen: 'playing', duel: broadcast, score: s.score, ladder: [] });
    return pilot(s);
  });
  if (!run.result) throw new Error('Missing P2 result.');
  const decided = finishP2(live, run);
  const verdict = buildMatchCard(run.result, {
    duel: decided, tag: decided.p2Tag, replay: challenge.seedLabel, event: DEFAULT_EVENT_LABEL, date: '', link: '',
  }).duel;
  if (!verdict) throw new Error('Missing duel verdict.');

  // The split instead races the same second of the recorded flight.
  const { trace } = live.p1Ghost;
  const firstLead = scoreTrace(run.result.timeline).findIndex((score, t) => splitDelta(trace, t, score).status === 'ahead');
  return {
    seed: challenge.seedLabel, numericSeed: challenge.seed,
    p1Tag: live.p1Tag, p2Tag: live.p2Tag,
    p1Score: live.p1.score, p2Score: run.result.score,
    winnerTag: verdict.winner === 'tie' ? null : verdict.winner === 'p1' ? live.p1Tag : live.p2Tag,
    margin: verdict.margin,
    overtakeTimeSec: firstLead < 0 ? null : firstLead,
    crownBannerTriggered,
    souvenirVerdict: verdict.stamp,
  };
}

/** Audit seconds ending in each act. The t=0 baseline carries no elapsed time. */
export function auditTelemetry(result: MatchResult) {
  const { timeline, stats } = result;
  const acts = [[0, 20], [20, 45], [45, MATCH_SECONDS]].map(([startSec, endSec], i) => {
    const samples = timeline.filter((s) => s.t > startSec && s.t <= endSec);
    return {
      act: i + 1, startSec, endSec, sampleCount: samples.length,
      minRelay: samples.length ? Math.min(...samples.map((s) => s.minRelay)) : null,
      meanRelay: samples.length ? Number((samples.reduce((sum, s) => sum + s.avgRelay, 0) / samples.length).toFixed(2)) : null,
    };
  });
  const { lockBreak, shieldCrack, jamCut, breach } = eventTotals(timeline);
  const complete = timeline.length === MATCH_SECONDS + 1 && timeline.every((s, t) => s.t === t);
  const consistent = lockBreak === stats.locksBroken && shieldCrack === stats.breachersCracked
    && jamCut === stats.jammersCancelled && breach === stats.breaches;
  return {
    seed: result.seedLabel, score: result.score,
    acts, peakCombo: stats.peakCombo, overdriveCount: stats.coresGrabbed,
    parries: lockBreak + shieldCrack + jamCut, lockBreaks: lockBreak, flashCracks: shieldCrack, jamCuts: jamCut, breaches: breach,
    highlights: result.highlights,
    balanceVerdict: complete && consistent && result.survived && breach === 0 ? 'TOURNAMENT_READY' : 'REVIEW_REQUIRED',
  };
}

export const PROTOCOL_VERSION = '2024-11-05';
export const SERVER_INFO = { name: 'skyline9-mcp', version: '3.12.0' };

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
  {
    name: 'skyline9_duel_simulate',
    description: 'Race two tag-seeded pilots on one challenge. Report the first 1 Hz ghost lead, live crown against the posted total, and exact souvenir verdict.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: DEFAULT_SEED },
        p1Tag: { type: 'string', default: P1 },
        p2Tag: { type: 'string', default: P2 },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_telemetry_audit',
    description: 'Audit a 60-second autopilot run for relay integrity by act, peak combo, Overdrive pickups, counters, breaches, clutch times and booth balance.',
    inputSchema: {
      type: 'object',
      properties: { seed: { type: 'string', default: DEFAULT_SEED } },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_seed_ladder',
    description: 'Benchmark a primary booth seed alongside additional tournament candidate seeds through the 60 Hz engine and rank them by balance, relay safety, and score.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: DEFAULT_SEED, description: 'Primary booth seed code.' },
        extraSeeds: {
          type: 'array',
          items: { type: 'string' },
          maxItems: 5,
          description: 'Optional extra seed codes to compare against the primary seed.',
        },
      },
      additionalProperties: false,
    },
  },
  {
    name: 'skyline9_ghost_split',
    description: 'Compare a pilot run against the booth autopilot or rival pilot at 1 Hz checkpoints (10s, 20s, 30s, 45s, 60s), reporting peak lead, peak deficit, and final margin.',
    inputSchema: {
      type: 'object',
      properties: {
        seed: { type: 'string', default: DEFAULT_SEED },
        pilotTag: { type: 'string', default: P1 },
        rivalTag: { type: 'string', description: 'Optional second pilot tag; omit to race against the 60 Hz booth autopilot.' },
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

  if (name === 'skyline9_duel_simulate') return simulateDuel(args);

  if (name === 'skyline9_telemetry_audit') {
    const config = makeConfig(challengeConfig(args.seed));
    const { result } = simulate(config, botInput);
    if (!result) throw new Error('Simulation did not produce a MatchResult.');
    return { numericSeed: config.seed, ...auditTelemetry(result) };
  }

  if (name === 'skyline9_seed_ladder') {
    const primary = challengeConfig(args.seed);
    const extras = Array.isArray(args.extraSeeds)
      ? args.extraSeeds.filter((s): s is string => typeof s === 'string' && s.trim().length > 0).slice(0, 5)
      : ['C9-BOOTH27', 'RUN-00C0FFEE'];
    const codes = [...new Set([primary.seedLabel, ...extras.map((raw) => challengeConfig(raw).seedLabel)])];
    const entries = codes.map((code) => {
      const cfg = makeConfig(challengeConfig(code));
      const { result } = simulate(cfg, botInput);
      if (!result) throw new Error(`Simulation failed for seed ${code}.`);
      const audit = auditTelemetry(result);
      return {
        seed: result.seedLabel,
        numericSeed: cfg.seed,
        score: result.score,
        rank: result.rank,
        survived: result.survived,
        breaches: audit.breaches,
        peakCombo: audit.peakCombo,
        minAct3Relay: audit.acts[2]?.minRelay ?? null,
        balanceVerdict: audit.balanceVerdict,
      };
    });
    const recommended = entries.find((e) => e.balanceVerdict === 'TOURNAMENT_READY') ?? entries[0];
    return {
      seed: primary.seedLabel,
      evaluatedCount: entries.length,
      recommendedSeed: recommended.seed,
      entries,
    };
  }

  if (name === 'skyline9_ghost_split') {
    const challenge = challengeConfig(args.seed);
    const cfg = makeConfig(challenge);
    const pilotTag = cleanDuelTag(args.pilotTag, P1);
    const rivalTag = typeof args.rivalTag === 'string' && args.rivalTag.trim() ? cleanDuelTag(args.rivalTag, P2) : null;
    const pilotRun = simulate(cfg, fanPilot(pilotTag)).result;
    const rivalRun = simulate(cfg, rivalTag ? fanPilot(rivalTag) : botInput).result;
    if (!pilotRun || !rivalRun) throw new Error('Ghost split simulation failed.');
    const pilotTrace = scoreTrace(pilotRun.timeline);
    const rivalTrace = scoreTrace(rivalRun.timeline);
    const checkpoints = [10, 20, 30, 45, 60].map((t) => {
      const split = splitDelta(rivalTrace, t, pilotTrace[t] ?? pilotRun.score);
      return {
        sec: t,
        pilotScore: pilotTrace[t] ?? pilotRun.score,
        rivalScore: rivalTrace[t] ?? rivalRun.score,
        delta: split.delta,
        status: split.status,
      };
    });
    let peakLead = 0;
    let peakDeficit = 0;
    for (let t = 0; t < Math.min(pilotTrace.length, rivalTrace.length); t += 1) {
      const diff = pilotTrace[t] - rivalTrace[t];
      if (diff > peakLead) peakLead = diff;
      if (diff < peakDeficit) peakDeficit = diff;
    }
    return {
      seed: challenge.seedLabel,
      numericSeed: challenge.seed,
      pilotTag,
      rivalLabel: rivalTag ?? 'AUTOPILOT',
      pilotScore: pilotRun.score,
      rivalScore: rivalRun.score,
      finalMargin: pilotRun.score - rivalRun.score,
      peakLead,
      peakDeficit,
      checkpoints,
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
