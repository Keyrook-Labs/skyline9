/**
 * Booth Score Card: renders a 1200×630 broadcast stat card to an offscreen
 * canvas and downloads it as skyline9-scorecard.png.
 */
import { MODE_NAMES } from './engine';
import { DEFAULT_EVENT_LABEL } from './leaderboard';
import { DISPLAY, MONO, PALETTE } from './renderer';
import { TICK_BAND, sparkline, tickLaneY, type SparkPoint } from './telemetry';
import type { MatchResult, Rank, TelemetryEvent, TelemetrySample } from './types';

export const CARD_W = 1200;
export const CARD_H = 630;
export const CARD_FILENAME = 'skyline9-scorecard.png';

export interface CardStat {
  label: string;
  value: string;
  tone: 'chalk' | 'blue' | 'mint' | 'amber' | 'crimson';
}

export interface CardModel {
  tag: string;
  rank: Rank;
  score: string;
  headline: string;
  seed: string;
  mode: string;
  /** Booth event label (`?event=`), already sanitized. */
  event: string;
  stats: CardStat[];
  timeline: TelemetrySample[];
  /** Match length the timeline is scaled to. */
  duration: number;
}

export const rankTone = (rank: Rank): CardStat['tone'] =>
  rank === 'S+' ? 'amber' : rank === 'S' ? 'blue' : rank === 'A' ? 'mint' : rank === 'B' ? 'chalk' : 'crimson';

export const formatScore = (n: number): string => Math.max(0, Math.round(n)).toString().padStart(6, '0');

/** Pure, testable model of what the card shows. */
export function buildCardModel(r: MatchResult, tag: string, event: string = DEFAULT_EVENT_LABEL): CardModel {
  return {
    tag: tag || '---',
    rank: r.rank,
    score: formatScore(r.score),
    headline: r.survived ? (r.perfectHold ? 'ZERO-BREACH PERFECT HOLD' : 'RELAYS HELD // CLUTCH SURVIVED') : 'RELAY NETWORK OVERRUN',
    seed: r.seedLabel,
    mode: MODE_NAMES[r.mode],
    event,
    timeline: r.timeline ?? [],
    duration: 60,
    stats: [
      { label: 'RELAYS HELD', value: `${r.relaysHeld}/3`, tone: r.relaysHeld === 3 ? 'mint' : r.relaysHeld > 0 ? 'amber' : 'crimson' },
      { label: 'PEAK COMBO', value: `×${r.stats.peakCombo}`, tone: 'amber' },
      { label: 'ACCURACY', value: `${Math.round(r.accuracy * 100)}%`, tone: 'chalk' },
      { label: 'HOSTILES DOWN', value: String(r.stats.kills), tone: 'chalk' },
      { label: 'LOCKS BROKEN // SMOKE', value: String(r.stats.locksBroken), tone: 'mint' },
      { label: 'BREACHERS CRACKED // FLASH', value: String(r.stats.breachersCracked), tone: 'blue' },
      { label: 'JAMS CUT', value: String(r.stats.jammersCancelled), tone: 'blue' },
      { label: 'TIME', value: `${r.timeSurvived.toFixed(1)}s`, tone: r.survived ? 'mint' : 'crimson' },
    ],
  };
}

const toneColor = (t: CardStat['tone']): string =>
  ({ chalk: PALETTE.chalk, blue: PALETTE.blue, mint: PALETTE.mint, amber: PALETTE.amber, crimson: PALETTE.crimson })[t];

/** Inner safe area: everything drawn must stay inside the floor panel. */
export const CARD_SAFE = { x: 48, y: 40, w: CARD_W - 88, h: CARD_H - 80 } as const;

/** 60-second Match Telemetry strip on the card (full content width, above the footer). */
export const CARD_SPARK = { x: 84, y: 510, w: CARD_W - 168, h: 46 } as const;

export const TICK_COLOR: Record<TelemetryEvent, string> = {
  lockBreak: PALETTE.mint,
  shieldCrack: PALETTE.chalk,
  jamCut: PALETTE.blue,
  breach: PALETTE.crimson,
};
const TICK_LANE: Record<TelemetryEvent, number> = { lockBreak: 0, shieldCrack: 1, jamCut: 2, breach: -1 };

/** The subset of CanvasRenderingContext2D the card needs (lets tests record the layout). */
export type CardContext = Pick<
  CanvasRenderingContext2D,
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textAlign'
  | 'textBaseline'
  | 'fillRect'
  | 'strokeRect'
  | 'beginPath'
  | 'moveTo'
  | 'lineTo'
  | 'stroke'
  | 'fillText'
  | 'measureText'
>;

export interface CardTextBox {
  id: string;
  text: string;
  size: number;
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CardLayout {
  width: number;
  height: number;
  texts: CardTextBox[];
}

/**
 * Draw the card into any 2D context and return the bounding box of every
 * text run. Text that would overflow its column is stepped down 1px at a
 * time until it fits, so long tags, seeds or labels never clip.
 */
export function drawScorecard(g: CardContext, model: CardModel, dateLabel: string): CardLayout {
  const C = PALETTE;
  const texts: CardTextBox[] = [];
  const text = (
    id: string,
    str: string,
    x: number,
    y: number,
    weight: number,
    size: number,
    family: string,
    align: 'left' | 'center' | 'right' = 'left',
    maxW = Infinity,
  ): CardTextBox => {
    let px = size;
    g.font = `${weight} ${px}px ${family}`;
    let w = g.measureText(str).width;
    while (w > maxW && px > 8) {
      px -= 1;
      g.font = `${weight} ${px}px ${family}`;
      w = g.measureText(str).width;
    }
    g.textAlign = align;
    g.fillText(str, x, y);
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const box = { id, text: str, size: px, x: left, y: y - px * 0.78, w, h: px };
    texts.push(box);
    return box;
  };

  g.fillStyle = C.carbon;
  g.fillRect(0, 0, CARD_W, CARD_H);
  g.fillStyle = C.floor;
  g.fillRect(40, 40, CARD_W - 80, CARD_H - 80);
  g.strokeStyle = 'rgba(242,244,248,0.05)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = 40; x <= CARD_W - 40; x += 40) {
    g.moveTo(x + 0.5, 40);
    g.lineTo(x + 0.5, CARD_H - 40);
  }
  for (let y = 40; y <= CARD_H - 40; y += 40) {
    g.moveTo(40, y + 0.5);
    g.lineTo(CARD_W - 40, y + 0.5);
  }
  g.stroke();
  g.fillStyle = C.blue;
  g.fillRect(40, 40, 8, CARD_H - 80);

  // corner brackets
  g.strokeStyle = C.chalk;
  g.lineWidth = 2;
  g.beginPath();
  for (const [x, y, sx, sy] of [[41, 41, 1, 1], [CARD_W - 41, 41, -1, 1], [CARD_W - 41, CARD_H - 41, -1, -1], [41, CARD_H - 41, 1, -1]] as const) {
    g.moveTo(x, y + sy * 26);
    g.lineTo(x, y);
    g.lineTo(x + sx * 26, y);
  }
  g.stroke();

  const L = 84;
  const R = CARD_W - 84;
  g.textBaseline = 'alphabetic';

  // header: title, mode/seed/date, pilot tag
  g.fillStyle = C.chalk;
  const tagBox = text('tag', model.tag, R, 108, 700, 44, MONO, 'right', 180);
  g.fillStyle = 'rgba(242,244,248,0.55)';
  text('tagLabel', 'PILOT TAG', R, 134, 500, 12, MONO, 'right');
  const headRoom = tagBox.x - 32 - L;
  g.fillStyle = C.chalk;
  const title = text('title', 'SKYLINE 9', L, 108, 700, 34, DISPLAY, 'left', headRoom);
  g.fillStyle = C.blue;
  text('subtitle', '// RELAY OVERRIDE', title.x + title.w + 16, 106, 600, 16, MONO, 'left', headRoom - title.w - 16);
  g.fillStyle = 'rgba(242,244,248,0.55)';
  text('seed', `CLOUD9 BOOTH ARCADE  ·  ${model.event}  ·  ${model.mode} ${model.seed}  ·  ${dateLabel}`, L, 134, 500, 13, MONO, 'left', headRoom);

  // rank badge
  const rc = toneColor(rankTone(model.rank));
  g.strokeStyle = rc;
  g.lineWidth = 3;
  g.strokeRect(L + 1.5, 171.5, 237, 237);
  g.fillStyle = rc;
  text('rank', model.rank, L + 120, 345, 700, 150, DISPLAY, 'center', 200);
  text('rankLabel', 'BOOTH RANK', L + 120, 396, 600, 13, MONO, 'center');

  // score + verdict
  const gx = 364;
  const colW = R - gx;
  g.fillStyle = 'rgba(242,244,248,0.55)';
  text('scoreLabel', 'FINAL SCORE', gx, 188, 600, 13, MONO);
  g.fillStyle = C.chalk;
  text('score', model.score, gx - 4, 270, 700, 92, MONO, 'left', colW);
  g.fillStyle = rc;
  text('headline', model.headline, gx, 308, 700, 18, DISPLAY, 'left', colW);

  // tactical stats grid 4×2
  const gy = 330;
  const cw = colW / 4;
  model.stats.forEach((st, i) => {
    const x = gx + (i % 4) * cw;
    const y = gy + Math.floor(i / 4) * 78;
    g.fillStyle = 'rgba(242,244,248,0.12)';
    g.fillRect(x, y, cw - 14, 1);
    g.fillStyle = 'rgba(242,244,248,0.55)';
    text(`stat${i}.label`, st.label, x, y + 22, 500, 11, MONO, 'left', cw - 14);
    g.fillStyle = toneColor(st.tone);
    text(`stat${i}.value`, st.value, x, y + 56, 700, 32, MONO, 'left', cw - 14);
  });

  // 60-second Match Telemetry: relay integrity (cyan), combo multiplier (amber), event ticks
  const S = CARD_SPARK;
  g.fillStyle = 'rgba(242,244,248,0.55)';
  const sparkTitle = text('sparkTitle', '60S MATCH TELEMETRY', L, S.y - 12, 600, 11, MONO);
  let lx = R;
  const legend: Array<[string, string, string]> = [
    ['legend.breach', 'BREACH', C.crimson],
    ['legend.jamCut', 'JAM CUT', C.blue],
    ['legend.shieldCrack', 'FLASH CRACK', C.chalk],
    ['legend.lockBreak', 'SMOKE LOCK BREAK', C.mint],
    ['legend.mult', 'COMBO \u00d7', C.amber],
    ['legend.relay', 'RELAY INTEGRITY', C.blue],
  ];
  for (const [id, label, color] of legend) {
    g.fillStyle = 'rgba(242,244,248,0.55)';
    const box = text(id, label, lx, S.y - 12, 500, 10, MONO, 'right', lx - sparkTitle.x - sparkTitle.w - 24);
    g.fillStyle = color;
    g.fillRect(box.x - 16, S.y - 17, 10, 2);
    lx = box.x - 30;
  }
  drawSpark(g, model, S.x, S.y, S.w, S.h);

  g.fillStyle = 'rgba(242,244,248,0.4)';
  text('footer', `60-SECOND TACTICAL REFLEX  ·  ${model.event}  ·  CAN YOU HOLD ALL THREE?`, L, CARD_H - 58, 500, 12, MONO, 'left', R - L);
  g.textAlign = 'left';
  return { width: CARD_W, height: CARD_H, texts };
}

function polyline(g: CardContext, pts: readonly SparkPoint[], ox: number, oy: number): void {
  g.beginPath();
  pts.forEach((p, i) => (i ? g.lineTo(ox + p.x, oy + p.y) : g.moveTo(ox + p.x, oy + p.y)));
  g.stroke();
}

/** Draw the telemetry strip into a w×h box at (x, y). Every mark stays inside the box. */
export function drawSpark(g: CardContext, model: Pick<CardModel, 'timeline' | 'duration'>, x: number, y: number, w: number, h: number): void {
  const C = PALETTE;
  g.fillStyle = 'rgba(0,0,0,0.35)';
  g.fillRect(x, y, w, h);
  g.strokeStyle = 'rgba(242,244,248,0.12)';
  g.lineWidth = 1;
  g.strokeRect(x + 0.5, y + 0.5, w - 1, h - 1);
  const sp = sparkline(model.timeline, w, h, model.duration, 3, TICK_BAND);
  g.strokeStyle = 'rgba(242,244,248,0.08)';
  g.beginPath();
  for (const ax of sp.acts) {
    g.moveTo(x + Math.round(ax) + 0.5, y + 1);
    g.lineTo(x + Math.round(ax) + 0.5, y + h - 1);
  }
  g.stroke();
  for (const t of sp.ticks) {
    g.fillStyle = TICK_COLOR[t.kind];
    const tx = x + Math.round(t.x) - 1;
    if (TICK_LANE[t.kind] < 0) g.fillRect(tx + 0.5, y + 1, 1, h - 2);
    else g.fillRect(tx, y + tickLaneY(TICK_LANE[t.kind]), 2, 3);
  }
  if (sp.relay.length < 2) return;
  g.lineWidth = 1;
  g.strokeStyle = 'rgba(0,174,239,0.35)';
  polyline(g, sp.minRelay, x, y);
  g.lineWidth = 2;
  g.strokeStyle = C.blue;
  polyline(g, sp.relay, x, y);
  g.strokeStyle = C.amber;
  polyline(g, sp.mult, x, y);
}

export function renderScorecard(model: CardModel, date = new Date()): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = CARD_W;
  c.height = CARD_H;
  const g = c.getContext('2d');
  if (g) drawScorecard(g, model, date.toISOString().slice(0, 10));
  return c;
}

export interface CardExport {
  blob: Blob | null;
  url: string;
  filename: string;
}

/** Render the card, encode it as PNG and trigger a `blob:` download. */
export async function downloadScorecard(model: CardModel): Promise<CardExport> {
  if (document.fonts?.ready) await document.fonts.ready;
  const canvas = renderScorecard(model);
  const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const url = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = CARD_FILENAME;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (blob) setTimeout(() => URL.revokeObjectURL(url), 4000);
  return { blob, url, filename: CARD_FILENAME };
}
