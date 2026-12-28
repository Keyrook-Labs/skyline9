/**
 * Booth Top-10 leaderboard persisted in localStorage, partitioned by seed so
 * Daily Seed runs only compete with runs on the same wave schedule.
 */
import { rankFor } from './engine';
import { hashString, mulberry32 } from './prng';
import type { Rank } from './types';

export interface BoardEntry {
  tag: string;
  score: number;
  rank: Rank;
  partition: string;
  peakCombo: number;
  accuracy: number;
  /** epoch ms */
  at: number;
  rival?: boolean;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

export const STORAGE_KEY = 'skyline9.booth.v1';
export const BOARD_SIZE = 10;
export const OPEN_PARTITION = 'OPEN-PLAY';

/** Score desc, then earliest run first, then tag alphabetically. */
export function sortEntries(entries: ReadonlyArray<BoardEntry>): BoardEntry[] {
  return [...entries].sort((a, b) => b.score - a.score || a.at - b.at || a.tag.localeCompare(b.tag));
}

/** Uppercase A-Z / 0-9, exactly 3 characters. Returns null if not enough characters. */
export function sanitizeTag(raw: string): string | null {
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
  return clean.length === 3 ? clean : null;
}

export const DEFAULT_EVENT_LABEL = 'SKY\u2019S THE LIMIT 2026';
export const EVENT_LABEL_MAX = 24;

/**
 * Booth event label from `?event=GDC+2027`: upper-case, a safe glyph set
 * (letters, digits, space and ' . - # / + & :), collapsed whitespace, 24 chars.
 * Empty or missing input falls back to the default label.
 */
export function sanitizeEventLabel(raw: string | null | undefined): string {
  const clean = (raw ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toUpperCase()
    .replace(/[\u2018\u2019`]/g, "'")
    .replace(/[^A-Z0-9 '.\-#/+&:]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, EVENT_LABEL_MAX)
    .trim();
  return clean || DEFAULT_EVENT_LABEL;
}

const RIVAL_TAGS = ['SKY', 'ACE', 'FOX', 'PIX', 'MAX', 'DUB', 'OKO', 'WAV', 'TEK', 'NIM', 'BYT', 'KOA'];

/** Pre-seeded booth rivals, deterministic per partition so every cabinet shows the same board. */
export function rivalsFor(partition: string): BoardEntry[] {
  const rng = mulberry32(hashString(`rivals:${partition}`));
  const tags = [...RIVAL_TAGS];
  const out: BoardEntry[] = [];
  const base = Date.UTC(2026, 0, 1);
  const ladder = [31800, 24600, 19200, 15400, 11800, 8700, 5900];
  ladder.forEach((s, i) => {
    const pick = tags.splice(Math.floor(rng() * tags.length), 1)[0];
    const score = Math.round((s + (rng() - 0.5) * 1800) / 10) * 10;
    out.push({
      tag: pick,
      score,
      rank: rankFor(score),
      partition,
      peakCombo: Math.round(8 + (ladder.length - i) * 5 + rng() * 6),
      accuracy: Math.round((0.42 + rng() * 0.35) * 100) / 100,
      at: base + i * 60_000,
      rival: true,
    });
  });
  return out;
}

function readAll(store: KeyValueStore): BoardEntry[] {
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (e): e is BoardEntry =>
        typeof e === 'object' &&
        e !== null &&
        typeof (e as BoardEntry).tag === 'string' &&
        typeof (e as BoardEntry).score === 'number' &&
        typeof (e as BoardEntry).partition === 'string',
    );
  } catch {
    return [];
  }
}

/** Top entries for a partition: saved runs merged with the pre-seeded rivals. */
export function loadBoard(store: KeyValueStore, partition: string, size = BOARD_SIZE): BoardEntry[] {
  const mine = readAll(store).filter((e) => e.partition === partition);
  return sortEntries([...mine, ...rivalsFor(partition)]).slice(0, size);
}

/** Persist a run. Returns the updated board and the 1-based position (0 if off the board). */
export function saveEntry(
  store: KeyValueStore,
  entry: BoardEntry,
  size = BOARD_SIZE,
): { board: BoardEntry[]; position: number } {
  const all = readAll(store);
  all.push(entry);
  // keep storage bounded: best 50 per partition
  const byPart = new Map<string, BoardEntry[]>();
  for (const e of all) byPart.set(e.partition, [...(byPart.get(e.partition) ?? []), e]);
  const trimmed = [...byPart.values()].flatMap((list) => sortEntries(list).slice(0, 50));
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    /* storage full or blocked: board still works in-memory */
  }
  const board = loadBoard({ getItem: () => JSON.stringify(trimmed), setItem: () => undefined }, entry.partition, size);
  const idx = board.findIndex((e) => e.at === entry.at && e.tag === entry.tag && e.score === entry.score);
  return { board, position: idx + 1 };
}

/** Where a score would land before the tag is entered (1-based, 0 = off board). */
export function projectedPosition(store: KeyValueStore, partition: string, score: number): number {
  const board = loadBoard(store, partition);
  const pos = board.filter((e) => e.score >= score).length + 1;
  return pos <= BOARD_SIZE ? pos : 0;
}

/** In-memory store for tests or when localStorage is unavailable. */
export function memoryStore(): KeyValueStore {
  const m = new Map<string, string>();
  return { getItem: (k) => m.get(k) ?? null, setItem: (k, v) => void m.set(k, v) };
}

export function browserStore(): KeyValueStore {
  try {
    const ls = window.localStorage;
    const probe = '__s9_probe__';
    ls.setItem(probe, '1');
    ls.removeItem(probe);
    return ls;
  } catch {
    return memoryStore();
  }
}
