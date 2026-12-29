/**
 * Booth cabinet rules: the `?booth=1` flag, which keys drop a player in, what a
 * key does on the Match Report, D-pad arcade initials, and which runs may reach
 * the event ladder. Pure and DOM-free.
 */
import { botInput, simulate } from './engine';
import { encodePose, scoreTrace } from './ghost';
import { projectedPosition, saveEntry, type BoardEntry, type KeyValueStore } from './leaderboard';
import type { GameConfig, GameState } from './types';

/** `?booth=1`: the unattended cabinet. Broadcast attract layout plus Kiosk Mode. */
export const boothFlag = (search: string): boolean => new URLSearchParams(search).get('booth') === '1';

/** The parts of a DOM KeyboardEvent the cabinet reads (lets tests pass plain objects). */
export interface KeyPress {
  key: string;
  repeat?: boolean;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
}

const lower = (key: string): string => (key.length === 1 ? key.toLowerCase() : key);

/** Staff hotkeys that keep their job on the attract screen. */
const UTILITY_KEYS = new Set(['n', 'k', 'f', 'm', 'g', 'c']);

/**
 * "Press any key": every printable key, Enter, Backspace and the arrows drop in.
 * Staff hotkeys, modifiers, Esc, Tab, F-keys, browser shortcuts and held keys do not.
 */
export function attractKeyStarts(e: KeyPress): boolean {
  if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return false;
  const key = lower(e.key);
  if (key.length === 1) return !UTILITY_KEYS.has(key);
  return key === 'Enter' || key === 'Backspace' || key.startsWith('Arrow');
}

export interface TagEntry {
  tag: string;
  /** Already on the ladder: the initials can no longer change. */
  locked: boolean;
  /** Enter was pressed to start typing, so even a leading R is an initial. */
  armed: boolean;
}

export type ResultsAction =
  | { type: 'rematch' }
  | { type: 'type'; char: string }
  | { type: 'erase' }
  /** Lock a complete tag, otherwise arm typing. */
  | { type: 'enter' }
  | { type: 'attract' }
  | { type: 'none' };

/**
 * Keyboard on the Match Report. R rematches at once unless initials are being
 * typed. Letters and Space wait until the report has `settled`, so movement,
 * fire or a veil thrown at the buzzer can't type initials or skip the report.
 */
export function resultsKey(e: KeyPress, entry: TagEntry, settled: boolean): ResultsAction {
  if (e.ctrlKey || e.metaKey || e.altKey) return { type: 'none' };
  const key = lower(e.key);
  const open = !entry.locked && entry.tag.length < 3;
  if (key === 'r' && !e.repeat && !(open && (entry.armed || entry.tag.length > 0))) return { type: 'rematch' };
  if (/^[a-z0-9]$/.test(key)) return open && settled && !e.repeat ? { type: 'type', char: key.toUpperCase() } : { type: 'none' };
  if (key === 'Backspace') return entry.locked ? { type: 'none' } : { type: 'erase' };
  if (key === 'Enter') return e.repeat ? { type: 'none' } : { type: 'enter' };
  if (key === ' ') return settled && !e.repeat ? { type: 'rematch' } : { type: 'none' };
  if (key === 'Escape') return { type: 'attract' };
  return { type: 'none' };
}

export const INITIAL_GLYPHS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ0123456789';

export type DialMove = 'up' | 'down' | 'left' | 'right';

/**
 * Arcade-style initials on a D-pad. Up / down spin the glyph under the cursor
 * (an empty slot starts at A), left / right move between the three slots. The
 * tag stays contiguous: the cursor can't skip past the first empty slot.
 */
export function dialInitials(tag: string, cursor: number, move: DialMove): { tag: string; cursor: number } {
  const at = Math.max(0, Math.min(cursor, tag.length, 2));
  if (move === 'left') return { tag, cursor: Math.max(0, at - 1) };
  if (move === 'right') return { tag, cursor: Math.min(at + 1, tag.length, 2) };
  const n = INITIAL_GLYPHS.length;
  const from = at < tag.length ? INITIAL_GLYPHS.indexOf(tag[at]) : -1;
  const next = from < 0 ? 'A' : INITIAL_GLYPHS[(from + (move === 'up' ? 1 : -1) + n) % n];
  return { tag: tag.slice(0, at) + next + tag.slice(at + 1), cursor: at };
}

// ---------------------------------------------------------------- bot runs

/** `?preview=results`: open the Match Report on an autopilot run, for screenshots, demos and QA. */
export const previewFlag = (search: string): boolean => new URLSearchParams(search).get('preview') === 'results';

const previews = new WeakSet<GameState>();

/** A whole match played by the autopilot. It stays marked as a preview for as long as it exists. */
export function previewRun(config: GameConfig): GameState {
  const run = simulate(config, botInput);
  previews.add(run);
  return run;
}

/** True for a run the autopilot played: a preview, or the attract demo. */
export const isBotRun = (run: GameState): boolean => previews.has(run) || run.config.mode === 'attract';

/** Where the run on the report would land (1-based, 0 = off the board). A bot run never ranks. */
export const runPosition = (store: KeyValueStore, partition: string, run: GameState): number =>
  run.result && !isBotRun(run) ? projectedPosition(store, partition, run.result.score) : 0;

/**
 * Lock a finished run onto the event ladder, the only way the cabinet saves one. Returns null,
 * without touching storage, for a bot run or a run that isn't over.
 */
export function lockRun(
  store: KeyValueStore,
  run: GameState,
  { tag, partition, at }: Pick<BoardEntry, 'tag' | 'partition' | 'at'>,
): { board: BoardEntry[]; position: number } | null {
  const r = run.result;
  if (!r || isBotRun(run)) return null;
  return saveEntry(store, {
    tag,
    score: r.score,
    rank: r.rank,
    partition,
    peakCombo: r.stats.peakCombo,
    accuracy: r.accuracy,
    at,
    trace: scoreTrace(r.timeline),
    pose: encodePose(run.pose),
  });
}
