/**
 * Local Event Ladder: the Top 5 booth runs, persisted in localStorage and keyed
 * by event label + seed, so runs only compete with runs on the same wave
 * schedule at the same event. Only real runs from this cabinet appear on it.
 */
import { rankFor } from './engine';
import { sanitizePose, sanitizeTrace } from './ghost';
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
  /** Score at each whole second (index = t), for the live split. Absent on runs saved before v2.5. */
  trace?: number[];
  /** 10 Hz flight (`encodePose`) for the ghost drone. Only the #1 keeps it; absent on runs saved before v2.9. */
  pose?: string;
}

export interface KeyValueStore {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
}

/** v2 schema isolates clean human-only runs + 10 Hz ghost flights from legacy pre-v2.9 preview runs. */
export const STORAGE_KEY = 'skyline9.booth.v2';
export const BOARD_SIZE = 5;
export const OPEN_PARTITION = 'OPEN-PLAY';

/** Ladder key for a sanitized event label and a seed partition. A label can't contain `|`. */
export const ladderPartition = (event: string, seed: string): string => `${event}|${seed}`;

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

/** Stored entries are untrusted: bad tags or scores are dropped and ranks recomputed. */
function readAll(store: KeyValueStore): BoardEntry[] {
  try {
    const raw = store.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.flatMap((item: unknown) => {
      if (typeof item !== 'object' || item === null) return [];
      const e = item as Partial<BoardEntry>;
      const tag = typeof e.tag === 'string' ? sanitizeTag(e.tag) : null;
      if (!tag || typeof e.partition !== 'string' || typeof e.score !== 'number' || !Number.isFinite(e.score) || e.score < 0) return [];
      const score = Math.round(e.score);
      const trace = sanitizeTrace(e.trace);
      const pose = sanitizePose(e.pose);
      return [
        {
          tag,
          score,
          rank: rankFor(score),
          partition: e.partition,
          peakCombo: Number(e.peakCombo) || 0,
          accuracy: Number(e.accuracy) || 0,
          at: Number(e.at) || 0,
          ...(trace && { trace }),
          ...(pose && { pose }),
        },
      ];
    });
  } catch {
    return [];
  }
}

/** The best runs saved under one ladder key. */
export function loadBoard(store: KeyValueStore, partition: string, size = BOARD_SIZE): BoardEntry[] {
  return sortEntries(readAll(store).filter((e) => e.partition === partition)).slice(0, size);
}

/** Persist a run. Returns the updated board and the 1-based position (0 if off the board or the tag is invalid). */
export function saveEntry(
  store: KeyValueStore,
  entry: BoardEntry,
  size = BOARD_SIZE,
): { board: BoardEntry[]; position: number } {
  const tag = sanitizeTag(entry.tag);
  if (!tag) return { board: loadBoard(store, entry.partition, size), position: 0 };
  const all = readAll(store);
  all.push({ ...entry, tag });
  // keep storage bounded: best 50 per partition, traces for the Top 5, a flight for the #1 alone
  const byPart = new Map<string, BoardEntry[]>();
  for (const e of all) byPart.set(e.partition, [...(byPart.get(e.partition) ?? []), e]);
  const trimmed = [...byPart.values()].flatMap((list) =>
    sortEntries(list)
      .slice(0, 50)
      .map((e, i) => ({ ...e, trace: i < size ? e.trace : undefined, pose: i === 0 ? e.pose : undefined })),
  );
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(trimmed));
  } catch {
    try {
      // storage full: flights are the bulk of it, so give them up before any score
      store.setItem(STORAGE_KEY, JSON.stringify(trimmed.map((e) => ({ ...e, pose: undefined }))));
    } catch {
      /* storage blocked: board still works in-memory */
    }
  }
  const board = loadBoard({ getItem: () => JSON.stringify(trimmed), setItem: () => undefined }, entry.partition, size);
  const idx = board.findIndex((e) => e.at === entry.at && e.tag === tag && e.score === Math.round(entry.score));
  return { board, position: idx + 1 };
}

/** Staff Ops reset: drop every run saved under one ladder key. Returns how many went; other ladders stay. */
export function clearPartition(store: KeyValueStore, partition: string): number {
  const all = readAll(store);
  const keep = all.filter((e) => e.partition !== partition);
  if (keep.length === all.length) return 0;
  try {
    store.setItem(STORAGE_KEY, JSON.stringify(keep));
  } catch {
    return 0;
  }
  return all.length - keep.length;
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
