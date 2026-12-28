/**
 * Booth cabinet rules: the `?booth=1` flag, which keys drop a player in, what a
 * key does on the Match Report, and D-pad arcade initials. Pure and DOM-free.
 */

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
