/** The four-fan booth bracket. Time is supplied by the caller at the broadcast boundary. */
import { sanitizeSeedCode } from './challenge';
import { cleanDuelTag } from './duel';
import { rankFor } from './engine';
import { BOARD_SIZE, sortEntries, type BoardEntry } from './leaderboard';

export const DEFAULT_CUP_TAGS = ['KAI', 'ZOE', 'MKO', 'RIN'] as const;
export const CUP_MATCH_IDS = ['sf1', 'sf2', 'final'] as const;
export type CupMatchId = (typeof CUP_MATCH_IDS)[number];

const LABELS = { sf1: 'SF1', sf2: 'SF2', final: 'GRAND FINAL' } as const;

export interface CupMatch {
  id: CupMatchId;
  label: string;
  p1Tag: string | null;
  p2Tag: string | null;
  p1Score: number | null;
  p2Score: number | null;
  winnerTag: string | null;
  status: 'waiting' | 'ready' | 'live' | 'done';
}

export interface BoothCupState {
  seed: string;
  seeds: [string, string, string, string];
  matches: Record<CupMatchId, CupMatch>;
  activeMatchId: CupMatchId | null;
  championTag: string | null;
  updatedAt: number;
}

const isScore = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isTag = (v: unknown): v is string => typeof v === 'string' && /^[A-Z0-9]{3}$/.test(v);
const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v);

export const isCupMatchId = (v: unknown): v is CupMatchId => v === 'sf1' || v === 'sf2' || v === 'final';

function emptyMatch(id: CupMatchId, p1Tag: string | null, p2Tag: string | null): CupMatch {
  return { id, label: LABELS[id], p1Tag, p2Tag, p1Score: null, p2Score: null, winnerTag: null, status: p1Tag && p2Tag ? 'ready' : 'waiting' };
}

/** Seed two semifinals and an empty Grand Final. */
export function createBoothCup(tags: readonly unknown[], seed: string, updatedAt = 0): BoothCupState {
  const seeds = DEFAULT_CUP_TAGS.map((fallback, i) => cleanDuelTag(tags[i], fallback)) as BoothCupState['seeds'];
  return {
    seed: sanitizeSeedCode(seed) ?? 'GDC-CUP',
    seeds,
    matches: { sf1: emptyMatch('sf1', seeds[0], seeds[1]), sf2: emptyMatch('sf2', seeds[2], seeds[3]), final: emptyMatch('final', null, null) },
    activeMatchId: null,
    championTag: null,
    updatedAt,
  };
}

/** Only one match can occupy the kiosk. A live match can be relaunched after an interrupted duel. */
export function launchCupMatch(cup: BoothCupState, matchId: CupMatchId, now = 0): BoothCupState {
  const match = cup.matches[matchId];
  if (!match.p1Tag || !match.p2Tag || (match.status !== 'ready' && match.status !== 'live')) return cup;
  if (cup.activeMatchId && cup.activeMatchId !== matchId) return cup;
  return {
    ...cup,
    matches: { ...cup.matches, [matchId]: { ...match, status: 'live' } },
    activeMatchId: matchId,
    updatedAt: Math.max(cup.updatedAt + 1, now),
  };
}

/**
 * Hand an interrupted live match back to `ready`, so a leg nobody is playing
 * (Escape, idle timeout, Staff Ops attract) can't wedge the bracket on LIVE and
 * block the other semifinal.
 */
export function abortCupMatch(cup: BoothCupState, matchId: CupMatchId, now = 0): BoothCupState {
  const match = cup.matches[matchId];
  if (match.status !== 'live' || cup.activeMatchId !== matchId) return cup;
  return {
    ...cup,
    matches: { ...cup.matches, [matchId]: { ...match, status: 'ready' } },
    activeMatchId: null,
    updatedAt: Math.max(cup.updatedAt + 1, now),
  };
}

/** True once any leg has been launched or played: tags and seed are then locked. */
export const cupStarted = (cup: BoothCupState | null): boolean =>
  !!cup && CUP_MATCH_IDS.some((id) => cup.matches[id].status === 'live' || cup.matches[id].status === 'done');

/**
 * The bracket Staff Ops shows and launches. A started cup is kept as-is; an
 * unstarted one is re-seeded on the booth's current seed, so a tournament seed
 * pushed after the last RESET CUP is the one the Mini-Cup actually plays.
 */
export function stagedCup(cup: BoothCupState | null, tags: readonly unknown[], seed: string): BoothCupState {
  return cup && cupStarted(cup) ? cup : createBoothCup(tags, seed, cup?.updatedAt);
}

/** Resolve a match once, awarding exact ties to P1 and feeding semifinal winners to their final slots. */
export function recordCupResult(cup: BoothCupState, matchId: CupMatchId, p1Score: number, p2Score: number, now = 0): BoothCupState {
  const match = cup.matches[matchId];
  if (!match.p1Tag || !match.p2Tag || (match.status !== 'ready' && match.status !== 'live')) return cup;
  if ((cup.activeMatchId && cup.activeMatchId !== matchId) || !isScore(p1Score) || !isScore(p2Score)) return cup;
  const winnerTag = p1Score >= p2Score ? match.p1Tag : match.p2Tag;
  const matches = { ...cup.matches, [matchId]: { ...match, p1Score, p2Score, winnerTag, status: 'done' as const } };
  if (matchId === 'sf1') matches.final = emptyMatch('final', winnerTag, matches.final.p2Tag);
  if (matchId === 'sf2') matches.final = emptyMatch('final', matches.final.p1Tag, winnerTag);
  return {
    ...cup,
    matches,
    activeMatchId: null,
    championTag: matchId === 'final' ? winnerTag : null,
    updatedAt: Math.max(cup.updatedAt + 1, now),
  };
}

/** The next ready match in bracket order. */
export function nextPlayableMatch(cup: BoothCupState): CupMatch | null {
  return CUP_MATCH_IDS.map((id) => cup.matches[id]).find((match) => match.status === 'ready') ?? null;
}

function parseMatch(raw: unknown, id: CupMatchId, p1Tag: string | null, p2Tag: string | null): CupMatch | null {
  if (!isObject(raw) || raw.id !== id || raw.label !== LABELS[id] || raw.p1Tag !== p1Tag || raw.p2Tag !== p2Tag) return null;
  const match = emptyMatch(id, p1Tag, p2Tag);
  if (raw.status === 'done' && match.status === 'ready' && isScore(raw.p1Score) && isScore(raw.p2Score)) {
    const winnerTag = raw.p1Score >= raw.p2Score ? p1Tag : p2Tag;
    return raw.winnerTag === winnerTag ? { ...match, status: 'done', p1Score: raw.p1Score, p2Score: raw.p2Score, winnerTag } : null;
  }
  if (raw.winnerTag !== null || raw.p1Score !== null || raw.p2Score !== null) return null;
  if (raw.status === 'live' && match.status === 'ready') return { ...match, status: 'live' };
  return raw.status === match.status ? match : null;
}

/** Validate the wire shape and the bracket's advancement, score and active-match invariants. */
export function parseCupBroadcast(raw: unknown): BoothCupState | null {
  if (!isObject(raw) || !isObject(raw.matches) || !isScore(raw.updatedAt)) return null;
  const { seed, seeds } = raw;
  if (typeof seed !== 'string' || seed !== sanitizeSeedCode(seed) || !Array.isArray(seeds) || seeds.length !== 4) return null;
  const [s1, s2, s3, s4] = seeds;
  if (!isTag(s1) || !isTag(s2) || !isTag(s3) || !isTag(s4)) return null;
  const sf1 = parseMatch(raw.matches.sf1, 'sf1', s1, s2);
  const sf2 = parseMatch(raw.matches.sf2, 'sf2', s3, s4);
  if (!sf1 || !sf2) return null;
  const final = parseMatch(raw.matches.final, 'final', sf1.winnerTag, sf2.winnerTag);
  if (!final || raw.championTag !== final.winnerTag) return null;
  const live = [sf1, sf2, final].filter((match) => match.status === 'live');
  const activeMatchId = live[0]?.id ?? null;
  if (live.length > 1 || raw.activeMatchId !== activeMatchId) return null;
  return { seed, seeds: [s1, s2, s3, s4], matches: { sf1, sf2, final }, activeMatchId, championTag: final.winnerTag, updatedAt: raw.updatedAt };
}

/** Deterministic completed 4-Fan Booth Mini-Cup bracket for `?screen=ops&demo=cup` inspection. */
export function createDemoChampionCup(seed: string, tags: readonly unknown[] = DEFAULT_CUP_TAGS): BoothCupState {
  const c0 = createBoothCup(tags, seed, 10);
  const c1 = recordCupResult(launchCupMatch(c0, 'sf1', 11), 'sf1', 19_400, 16_850, 12);
  const c2 = recordCupResult(launchCupMatch(c1, 'sf2', 13), 'sf2', 21_150, 18_300, 14);
  return recordCupResult(launchCupMatch(c2, 'final', 15), 'final', 22_100, 23_600, 16);
}

type CompletedMatch = CupMatch & { p1Tag: string; p2Tag: string; p1Score: number; p2Score: number };

function completedMatches(cup: BoothCupState): CompletedMatch[] {
  return CUP_MATCH_IDS.map((id) => cup.matches[id]).filter(
    (match): match is CompletedMatch =>
      match.status === 'done' && match.p1Tag !== null && match.p2Tag !== null && match.p1Score !== null && match.p2Score !== null,
  );
}

/** In-memory preview rows from completed legs, with simulated accuracy and combo. */
export function demoCupTopFive(cup: BoothCupState, partition: string): BoardEntry[] {
  const entries = completedMatches(cup).flatMap((match) =>
    ([[match.p1Tag, match.p1Score], [match.p2Tag, match.p2Score]] as const).map(([tag, score]) => {
      const pace = Math.min(1, score / 25_000);
      return {
        tag,
        score,
        rank: rankFor(score),
        partition,
        accuracy: Math.round(92 * pace) / 100,
        peakCombo: Math.round(26 * pace),
        at: 0,
      };
    }),
  );
  return sortEntries(entries).slice(0, BOARD_SIZE);
}

/** Bracket progress, highest finished leg and final score gap for the Ops tiles. */
export function cupTelemetry(cup: BoothCupState) {
  const matches = completedMatches(cup);
  const final = matches.find((match) => match.id === 'final');
  return {
    completed: matches.length,
    total: CUP_MATCH_IDS.length,
    activeMatchId: cup.activeMatchId,
    peakScore: matches.length ? Math.max(...matches.flatMap((match) => [match.p1Score, match.p2Score])) : null,
    finalMargin: final ? Math.abs(final.p1Score - final.p2Score) : null,
  };
}

const cleanMd = (text: string) => text.replace(/[\r\n|]+/g, ' ').trim();
const fmtPts = (score: number | null) => (score === null ? '—' : score.toLocaleString('en-US'));

/** Safe filename for the exported Mini-Cup bracket summary. */
export function cupFilename(event: string, seed: string): string {
  const slug = (s: string, fallback: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 28) || fallback;
  return `skyline9-cup-${slug(event, 'booth')}-${slug(seed, 'seed')}.md`;
}

/** Export the 4-Fan Booth Mini-Cup bracket as a self-contained Markdown tournament recap. */
export function cupMarkdown(cup: BoothCupState, event: string): string {
  const lines = [
    `# SKYLINE 9 // RELAY OVERRIDE — 4-Fan Booth Mini-Cup`,
    '',
    `- **Event:** ${cleanMd(event)}`,
    `- **Challenge Seed:** \`${cup.seed}\` (same deterministic waves across all 6 legs)`,
    `- **Seeds:** ${cup.seeds.map((tag, i) => `S${i + 1} ${tag}`).join(' · ')}`,
    `- **Booth Champion:** ${cup.championTag ? `**${cup.championTag}**` : 'In progress'}`,
    '',
    '| Match | Player 1 | Score | Player 2 | Score | Status | Winner |',
    '| --- | --- | ---: | --- | ---: | --- | --- |',
  ];
  for (const id of CUP_MATCH_IDS) {
    const m = cup.matches[id];
    lines.push(
      `| ${m.label} | ${m.p1Tag ?? 'TBD'} | ${fmtPts(m.p1Score)} | ${m.p2Tag ?? 'TBD'} | ${fmtPts(m.p2Score)} | ${m.status.toUpperCase()} | ${m.winnerTag ? `**${m.winnerTag}**` : '—'} |`,
    );
  }
  return `${lines.join('\n')}\n`;
}
