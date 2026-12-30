/**
 * Broadcast Match Result Card: the 1200×675 (16:9) tournament card exported
 * from the Match Report. Three layers, so the first two are testable without a
 * canvas: `buildMatchCard` (data), `layoutMatchCard` (geometry and fitted text
 * boxes) and `paintMatchCard` (2D context drawing).
 */
import { ACT_NAMES, MODE_NAMES, actAt, comboMultiplier, formatPoints } from './engine';
import { duelVerdict, type DuelState, type DuelWinner } from './duel';
import { fitQr, qrRuns, type QrCode } from './qr';
import { DISPLAY, MONO, PALETTE, type Palette } from './renderer';
import type { Act, MatchResult, Rank, TelemetrySample } from './types';

export const CARD_W = 1200;
export const CARD_H = 675;
/** Every text run stays inside this frame. */
export const CARD_SAFE = { x: 40, y: 32, w: CARD_W - 80, h: CARD_H - 64 } as const;
/** Side of the white challenge QR tile: 4px modules for a V4 symbol and its quiet zone. */
export const CARD_QR = 164;

export type CardTone = 'chalk' | 'blue' | 'mint' | 'amber' | 'crimson';

export type StatMeter =
  | { kind: 'segments'; filled: number; total: number }
  | { kind: 'bar'; frac: number };

export interface CardStat {
  label: string;
  value: string;
  tone: CardTone;
  meter?: StatMeter;
}

export const ROMAN = ['', 'I', 'II', 'III'] as const;

export const rankTone = (rank: Rank): CardTone =>
  rank === 'S+' ? 'amber' : rank === 'S' ? 'blue' : rank === 'A' ? 'mint' : rank === 'B' ? 'chalk' : 'crimson';

export const formatScore = (n: number): string => Math.max(0, Math.round(n)).toString().padStart(6, '0');

export const headlineFor = (r: MatchResult): string =>
  r.survived ? (r.perfectHold ? 'ZERO-BREACH PERFECT HOLD' : 'RELAYS HELD // CLUTCH SURVIVED') : 'RELAY NETWORK OVERRUN';

/** The eight tactical stats on the on-screen Match Report. */
export function debriefStats(r: MatchResult): CardStat[] {
  const clamp01 = (v: number) => Math.max(0, Math.min(1, v));
  return [
    { label: 'RELAYS HELD', value: `${r.relaysHeld}/3`, tone: r.relaysHeld === 3 ? 'mint' : r.relaysHeld > 0 ? 'amber' : 'crimson', meter: { kind: 'segments', filled: r.relaysHeld, total: 3 } },
    { label: 'PEAK COMBO', value: `×${r.stats.peakCombo}`, tone: 'amber', meter: { kind: 'bar', frac: clamp01(r.stats.peakCombo / 25) } },
    { label: 'ACCURACY', value: `${Math.round(r.accuracy * 100)}%`, tone: 'chalk', meter: { kind: 'bar', frac: clamp01(r.accuracy) } },
    { label: 'HOSTILES DOWN', value: String(r.stats.kills), tone: 'chalk' },
    { label: 'LOCKS BROKEN // SMOKE', value: String(r.stats.locksBroken), tone: 'mint' },
    { label: 'BREACHERS CRACKED // FLASH', value: String(r.stats.breachersCracked), tone: 'blue' },
    { label: 'JAMS CUT', value: String(r.stats.jammersCancelled), tone: 'blue' },
    { label: 'TIME', value: `${r.timeSurvived.toFixed(1)}s`, tone: r.survived ? 'mint' : 'crimson', meter: { kind: 'bar', frac: clamp01(r.timeSurvived / 60) } },
  ];
}

// ------------------------------------------------------------------- data

/** 60-second score / threat trace in unit space: x = time / 60, y = 0 (floor) .. 1 (peak). */
export interface SparkData {
  /** Running score at each sample; y = score / final score. */
  score: Array<{ x: number; y: number }>;
  /** One bar per sampled second; y = hostiles on the field / peak. */
  threat: Array<{ x0: number; x1: number; y: number }>;
  /** Seconds with a counter-play: smoke lock break, flash crack or jam cut. */
  parries: number[];
  breaches: number[];
  peakThreat: number;
}

export function matchSpark(timeline: readonly TelemetrySample[], duration = 60): SparkData {
  const X = (t: number) => Math.max(0, Math.min(1, t / duration));
  const top = Math.max(1, ...timeline.map((s) => s.score));
  const peakThreat = Math.max(0, ...timeline.map((s) => s.threat));
  const parries: number[] = [];
  const breaches: number[] = [];
  for (let i = 1; i < timeline.length; i++) {
    const mid = (X(timeline[i - 1].t) + X(timeline[i].t)) / 2;
    if (timeline[i].events.includes('breach')) breaches.push(mid);
    if (timeline[i].events.some((e) => e !== 'breach')) parries.push(mid);
  }
  return {
    score: timeline.map((s) => ({ x: X(s.t), y: s.score / top })),
    threat: timeline.slice(1).map((s, i) => ({ x0: X(timeline[i].t), x1: X(s.t), y: peakThreat ? s.threat / peakThreat : 0 })),
    parries,
    breaches,
    peakThreat,
  };
}

export interface CardCupStamp {
  matchLabel: string;
  championTag: string | null;
}

export interface CardOptions {
  /** Arcade initials, or '' before they are typed. */
  tag: string;
  /** Booth event label (`?event=`), already sanitized. */
  event: string;
  /** `?seed=` code that replays these waves. */
  replay: string;
  /** YYYY-MM-DD */
  date: string;
  /** Challenge URL the QR tile carries. */
  link: string;
  duel?: DuelState | null;
  cup?: CardCupStamp | null;
}

export interface CardHeroStat {
  value: string;
  detail: string;
}

export interface MatchCardModel extends Omit<CardOptions, 'duel' | 'cup'> {
  duel: { winner: DuelWinner; margin: number; stamp: string } | null;
  /** Seed label of the run: challenge code, Daily Seed or Open Play label. */
  seed: string;
  mode: string;
  score: string;
  points: string;
  rank: Rank;
  headline: string;
  peakAct: Act;
  relaysHeld: number;
  precision: CardHeroStat;
  parry: CardHeroStat;
  chain: CardHeroStat;
  footline: string;
  spark: SparkData;
}

export function buildMatchCard(r: MatchResult, o: CardOptions): MatchCardModel {
  const st = r.stats;
  const { duel, cup, ...options } = o;
  const verdict = duel?.stage === 'decided' ? duelVerdict(duel) : null;
  let duelStamp: MatchCardModel['duel'] = null;
  if (duel && verdict) {
    const { winner, margin } = verdict;
    const sides = winner === 'p2' ? [`P2 ${duel.p2Tag}`, `P1 ${duel.p1Tag}`] : [`P1 ${duel.p1Tag}`, `P2 ${duel.p2Tag}`];
    let stamp: string;
    if (cup?.championTag) {
      stamp = winner === 'tie'
        ? `GDC MINI-CUP CHAMPION · ${cup.championTag} · TIEBREAK P1 · SAME SEED`
        : `GDC MINI-CUP CHAMPION · ${cup.championTag} · +${formatPoints(margin)} FINAL · SAME SEED`;
    } else if (cup) {
      stamp = winner === 'tie'
        ? `GDC MINI-CUP ${cup.matchLabel} · ${duel.p1Tag} ADVANCES (TIE) · SAME SEED`
        : `GDC MINI-CUP ${cup.matchLabel} WINNER · ${sides[0]} · +${formatPoints(margin)} OVER ${sides[1]} · SAME SEED`;
    } else {
      stamp = winner === 'tie'
        ? `2P BOOTH DUEL TIE · ${sides.join(' / ')} · ${verdict.detail}`
        : `2P BOOTH DUEL WINNER · ${sides[0]} · +${formatPoints(margin)} OVER ${sides[1]} · SAME SEED`;
    }
    duelStamp = { winner, margin, stamp };
  }
  return {
    ...options,
    tag: o.tag || '---',
    duel: duelStamp,
    seed: r.seedLabel,
    mode: MODE_NAMES[r.mode],
    score: formatScore(r.score),
    points: formatPoints(r.score),
    rank: r.rank,
    headline: headlineFor(r),
    peakAct: actAt(r.timeSurvived + 1e-6),
    relaysHeld: r.relaysHeld,
    precision: { value: `${Math.round(r.accuracy * 100)}%`, detail: `${st.hits} OF ${st.shots} RAILSHOTS LANDED` },
    parry: {
      value: String(st.locksBroken + st.breachersCracked + st.jammersCancelled),
      detail: `${st.locksBroken} SMOKE · ${st.breachersCracked} CRACK · ${st.jammersCancelled} JAM CUT`,
    },
    chain: { value: `×${st.peakCombo}`, detail: `×${comboMultiplier(st.peakCombo)} MULTIPLIER · ${st.multiKills} MULTI-KILLS` },
    footline: `RELAYS HELD ${r.relaysHeld}/3  ·  HOSTILES DOWN ${st.kills}  ·  TIME ${r.timeSurvived.toFixed(1)}s`,
    spark: matchSpark(r.timeline),
  };
}

/** Plain-text challenge summary for chat: the Copy Result button. */
export function resultSummary(m: MatchCardModel, url: string): string {
  const pilot = m.tag === '---' ? '' : `${m.tag} · `;
  return [
    `SKYLINE 9 // RELAY OVERRIDE · ${m.event}`,
    `${pilot}RANK ${m.rank} · ${m.points} PTS · PEAK ACT ${ROMAN[m.peakAct]} · ${m.headline}`,
    `Precision ${m.precision.value} · Parry ${m.parry.value} · Chain ${m.chain.value} · Relays ${m.relaysHeld}/3`,
    `Beat it on the same waves: ${url}`,
  ].join('\n');
}

export const cardFilename = (m: MatchCardModel): string =>
  `skyline9-${m.replay.replace(/[^A-Za-z0-9-]/g, '')}-${m.score}.png`;

// ------------------------------------------------------------------- layout

export interface Box {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface CardText {
  id: string;
  text: string;
  x: number;
  y: number;
  font: string;
  size: number;
  tracking: number;
  color: string;
  align: 'left' | 'center' | 'right';
  box: Box;
}

export interface MatchCardLayout {
  width: number;
  height: number;
  texts: CardText[];
  badge: Box;
  crest: Box;
  pilot: Box;
  actBar: Box[];
  plates: Box[];
  duel: (Box & { color: string }) | null;
  /** White QR tile, quiet zone included, with `px`-sized modules; null when the link is too long to scan. */
  qr: (Box & { px: number; code: QrCode }) | null;
  spark: Box;
  /** The part of `spark` below the act labels: every curve, bar and marker lives here. */
  plot: Box;
  line: Array<{ x: number; y: number }>;
  bars: Box[];
  dividers: number[];
  parries: number[];
  breaches: number[];
  swatches: Array<{ x: number; y: number; kind: 'score' | 'threat' | 'parry' | 'breach' }>;
}

/** Text width in px for a CSS font shorthand (no letter spacing). */
export type Measure = (font: string, text: string) => number;

const DIM = 'rgba(242,244,248,0.58)';
const FAINT = 'rgba(242,244,248,0.38)';

export const toneColor = (t: CardTone, palette: Palette = PALETTE): string => palette[t];

/** `#RRGGBB` at opacity `a`. */
const fade = (hex: string, a: number): string => {
  const n = parseInt(hex.slice(1), 16);
  return `rgba(${(n >> 16) & 255},${(n >> 8) & 255},${n & 255},${a})`;
};

interface RunStyle {
  size: number;
  weight?: number;
  family?: string;
  color?: string;
  align?: CardText['align'];
  maxW?: number;
  tracking?: number;
}

/** Fix every element's position and fit every text run to its column, 1px at a time. */
export function layoutMatchCard(m: MatchCardModel, measure: Measure, palette: Palette = PALETTE): MatchCardLayout {
  const texts: CardText[] = [];
  const text = (id: string, str: string, x: number, y: number, s: RunStyle): CardText => {
    const { weight = 700, family = MONO, color = palette.chalk, align = 'left', maxW = Infinity, tracking = 0 } = s;
    const chars = [...str].length;
    const widthAt = (px: number) => measure(`${weight} ${px}px ${family}`, str) + tracking * chars;
    let px = s.size;
    while (widthAt(px) > maxW && px > 9) px -= 1;
    const w = widthAt(px);
    const left = align === 'center' ? x - w / 2 : align === 'right' ? x - w : x;
    const run: CardText = { id, text: str, x, y, font: `${weight} ${px}px ${family}`, size: px, tracking, color, align, box: { x: left, y: y - px * 0.78, w, h: px } };
    texts.push(run);
    return run;
  };

  const L = 72;
  const R = CARD_W - 64;
  const rank = toneColor(rankTone(m.rank), palette);

  // header: wordmark, event badge, seed line
  const title = text('title', 'SKYLINE 9', L, 86, { size: 44, family: DISPLAY });
  text('subtitle', '// RELAY OVERRIDE', title.box.x + title.box.w + 18, 84, { size: 17, color: palette.blue, tracking: 2 });
  text('kicker', 'CLOUD9 BOOTH ARCADE · OFFICIAL MATCH RESULT', L, 114, { size: 12, weight: 600, color: DIM, tracking: 2 });
  const eventW = Math.min(352, Math.max(188, measure(`700 20px ${MONO}`, m.event) + m.event.length + 56));
  const badge: Box = { x: R - eventW, y: 52, w: eventW, h: 44 };
  text('event', m.event, badge.x + badge.w / 2, 81, { size: 20, color: palette.carbon, align: 'center', maxW: badge.w - 40, tracking: 1 });
  text('seed', `${m.mode} ${m.seed}  ·  ${m.date}`, R, 122, { size: 13, weight: 600, color: DIM, align: 'right', maxW: 540, tracking: 1 });

  // rank crest and pilot initials
  const crest: Box = { x: L, y: 156, w: 264, h: 274 };
  const mid = crest.x + crest.w / 2;
  text('rank', m.rank, mid, 330, { size: 156, family: DISPLAY, color: rank, align: 'center', maxW: 210 });
  text('rankLabel', 'BOOTH RANK', mid, 378, { size: 14, color: rank, align: 'center', tracking: 4 });
  const pilot: Box = { x: L, y: 442, w: crest.w, h: 34 };
  text('pilotLabel', 'PILOT', pilot.x + 16, 464, { size: 12, color: DIM, tracking: 3 });
  text('tag', m.tag, pilot.x + pilot.w - 16, 468, { size: 24, align: 'right', tracking: 6 });

  // score, verdict, peak act
  const X = 376;
  text('scoreLabel', 'FINAL SCORE', X, 174, { size: 13, color: DIM, tracking: 3 });
  text('score', m.score, X - 6, 284, { size: 124, maxW: 540 });
  text('headline', m.headline, X, 334, { size: 24, family: DISPLAY, color: rank, maxW: R - X, tracking: 1 });
  text('peakLabel', 'PEAK ACT', R, 174, { size: 13, color: DIM, align: 'right', tracking: 3 });
  text('peakNum', ROMAN[m.peakAct], R, 268, { size: 96, family: DISPLAY, color: palette.amber, align: 'right' });
  text('peakName', ACT_NAMES[m.peakAct], R, 302, { size: 13, align: 'right', tracking: 2 });
  const seg = (R - X - 12) / 3;
  const actBar: Box[] = [0, 1, 2].map((i) => ({ x: X + i * (seg + 6), y: 346, w: seg, h: 8 }));

  // precision / parry / chain
  const plates: Box[] = [0, 1, 2].map((i) => ({ x: X + i * 256, y: 364, w: 248, h: 104 }));
  const hero: Array<[string, CardHeroStat, CardTone]> = [
    ['PRECISION', m.precision, 'blue'],
    ['PARRY', m.parry, 'mint'],
    ['CHAIN', m.chain, 'amber'],
  ];
  hero.forEach(([label, stat, tone], i) => {
    const p = plates[i];
    const key = label.toLowerCase();
    text(`${key}.label`, label, p.x + 18, p.y + 26, { size: 13, color: toneColor(tone, palette), tracking: 3 });
    text(`${key}.value`, stat.value, p.x + 18, p.y + 71, { size: 46, maxW: p.w - 32 });
    text(`${key}.detail`, stat.detail, p.x + 18, p.y + 93, { size: 11, weight: 500, color: DIM, maxW: p.w - 30 });
  });
  // challenge QR, bottom right; the sparkline and footer make room for it
  const fit = fitQr(m.link, CARD_QR);
  const qr = fit && { x: R - CARD_QR, y: CARD_SAFE.y + CARD_SAFE.h - CARD_QR, w: CARD_QR, h: CARD_QR, px: fit.px, code: fit.code };
  const right = qr ? qr.x - 20 : R;
  const duel = m.duel && {
    x: X, y: 474, w: right - X, h: 18,
    color: palette[m.duel.winner === 'p1' ? 'blue' : m.duel.winner === 'p2' ? 'mint' : 'amber'],
  };
  if (duel && m.duel) {
    text('duelVerdict', m.duel.stamp, duel.x + 12, 487, { size: 13, color: duel.color, maxW: duel.w - 24, tracking: 0.6 });
  }

  // 60-second score / threat sparkline
  const spark: Box = { x: L, y: 512, w: right - L, h: 84 };
  text('sparkTitle', '60-SECOND SCORE / THREAT', L, 502, { size: 12, tracking: 2 });
  const swatches: MatchCardLayout['swatches'] = [];
  let lx = right;
  const legend: Array<[MatchCardLayout['swatches'][number]['kind'], string]> = [
    ['breach', 'BREACH'],
    ['parry', 'PARRY'],
    ['threat', `HOSTILES ON FIELD (PEAK ${m.spark.peakThreat})`],
    ['score', 'SCORE'],
  ];
  for (const [kind, label] of legend) {
    const run = text(`legend.${kind}`, label, lx, 502, { size: 11, weight: 600, color: DIM, align: 'right' });
    swatches.push({ x: run.box.x - 16, y: 498, kind });
    lx = run.box.x - 32;
  }
  const at = (u: number) => spark.x + u * spark.w;
  const plot: Box = { x: spark.x, y: spark.y + 19, w: spark.w, h: spark.h - 20 };
  const floor = plot.y + plot.h;
  // the score line clears the parry ticks along the top of the plot
  const line = m.spark.score.map((p) => ({ x: at(p.x), y: floor - 2 - p.y * (plot.h - 10) }));
  const bars = m.spark.threat.map((b) => {
    const h = b.y * plot.h * 0.7;
    return { x: at(b.x0) + 2, y: floor - h, w: Math.max(1, (b.x1 - b.x0) * spark.w - 4), h };
  });
  const dividers = [at(20 / 60), at(45 / 60)];
  [spark.x, ...dividers].forEach((x, i) =>
    text(`act${i + 1}`, `ACT ${ROMAN[i + 1]}`, x + 8, spark.y + 14, { size: 10, color: FAINT, tracking: 2 }),
  );
  const axis: Array<[string, number, CardText['align']]> = [
    ['0s', spark.x, 'left'],
    ['20s', dividers[0], 'center'],
    ['45s', dividers[1], 'center'],
    ['60s', spark.x + spark.w, 'right'],
  ];
  for (const [label, x, align] of axis) text(`axis.${label}`, label, x, 611, { size: 10, weight: 500, color: FAINT, align });

  // footer: the rest of the line-up and how to replay it
  const footline = text('footline', m.footline, L, 636, { size: 13, weight: 600, color: DIM, maxW: 600 });
  const scan = qr && text('scan', 'SCAN CHALLENGE ›', right, 636, { size: 14, color: palette.blue, align: 'right', tracking: 1 });
  const replayEnd = scan ? scan.box.x - 24 : R;
  text('replay', `BEAT THIS RUN  ›  ?seed=${m.replay}`, replayEnd, 636, {
    size: 14,
    color: palette.amber,
    align: 'right',
    maxW: Math.min(440, replayEnd - footline.box.x - footline.box.w - 24),
  });

  return {
    width: CARD_W,
    height: CARD_H,
    texts,
    badge,
    crest,
    pilot,
    actBar,
    plates,
    duel,
    qr,
    spark,
    plot,
    line,
    bars,
    dividers,
    parries: m.spark.parries.map(at),
    breaches: m.spark.breaches.map(at),
    swatches,
  };
}

// ------------------------------------------------------------------- paint

type Pt = readonly [number, number];

function poly(g: CanvasRenderingContext2D, pts: readonly Pt[]): void {
  g.beginPath();
  pts.forEach(([x, y], i) => (i ? g.lineTo(x, y) : g.moveTo(x, y)));
  g.closePath();
}

function vertical(g: CanvasRenderingContext2D, y0: number, y1: number, top: string, bottom: string): CanvasGradient {
  const grad = g.createLinearGradient(0, y0, 0, y1);
  grad.addColorStop(0, top);
  grad.addColorStop(1, bottom);
  return grad;
}

/** A raised panel: hard offset drop, lit face, specular top lip. */
function plate(g: CanvasRenderingContext2D, b: Box, accent: string): void {
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.fillRect(b.x + 6, b.y + 6, b.w, b.h);
  g.fillStyle = vertical(g, b.y, b.y + b.h, '#1d2739', '#121824');
  g.fillRect(b.x, b.y, b.w, b.h);
  g.fillStyle = 'rgba(255,255,255,0.12)';
  g.fillRect(b.x, b.y, b.w, 1);
  g.fillStyle = accent;
  g.fillRect(b.x, b.y, 3, b.h);
}

/** Arena floor seen in perspective under an overhead key light. */
function paintStage(g: CanvasRenderingContext2D, C: Palette): void {
  g.fillStyle = C.carbon;
  g.fillRect(0, 0, CARD_W, CARD_H);
  g.fillStyle = vertical(g, 24, CARD_H - 24, '#151d2b', '#0d121b');
  g.fillRect(24, 24, CARD_W - 48, CARD_H - 48);
  g.save();
  g.beginPath();
  g.rect(24, 24, CARD_W - 48, CARD_H - 48);
  g.clip();
  g.strokeStyle = 'rgba(242,244,248,0.045)';
  g.lineWidth = 1;
  g.beginPath();
  for (let x = -1400; x <= 2600; x += 160) {
    g.moveTo(CARD_W / 2, -360);
    g.lineTo(x, CARD_H);
  }
  for (let y = 40, gap = 18; y < CARD_H; y += gap, gap *= 1.16) {
    g.moveTo(24, y);
    g.lineTo(CARD_W - 24, y);
  }
  g.stroke();
  const key = g.createRadialGradient(180, -40, 0, 180, -40, 760);
  key.addColorStop(0, fade(C.blue, 0.2));
  key.addColorStop(1, fade(C.blue, 0));
  g.fillStyle = key;
  g.fillRect(24, 24, CARD_W - 48, CARD_H - 48);
  g.restore();

  g.fillStyle = C.blue;
  g.fillRect(24, 24, 8, CARD_H - 48);
  g.fillRect(24, 24, CARD_W - 48, 2);
  g.strokeStyle = C.chalk;
  g.lineWidth = 2;
  g.beginPath();
  for (const [x, y, sx, sy] of [[25, 25, 1, 1], [CARD_W - 25, 25, -1, 1], [CARD_W - 25, CARD_H - 25, -1, -1], [25, CARD_H - 25, 1, -1]] as const) {
    g.moveTo(x, y + sy * 30);
    g.lineTo(x, y);
    g.lineTo(x + sx * 30, y);
  }
  g.stroke();
  g.fillStyle = 'rgba(242,244,248,0.14)';
  g.fillRect(72, 136, CARD_W - 136, 1);
  g.fillStyle = C.blue;
  g.fillRect(72, 135, 120, 3);
}

/** Extruded hex shield behind the rank letter. */
function paintCrest(g: CanvasRenderingContext2D, b: Box, color: string): void {
  const { x, y, w, h } = b;
  const shape = (dx: number, dy: number): Pt[] => [
    [x + 22 + dx, y + dy],
    [x + w - 22 + dx, y + dy],
    [x + w + dx, y + 22 + dy],
    [x + w + dx, y + h * 0.66 + dy],
    [x + w / 2 + dx, y + h + dy],
    [x + dx, y + h * 0.66 + dy],
    [x + dx, y + 22 + dy],
  ];
  for (let d = 12; d > 0; d--) {
    poly(g, shape(d * 0.7, d));
    g.fillStyle = '#05070b';
    g.fill();
  }
  poly(g, shape(0, 0));
  g.fillStyle = vertical(g, y, y + h, '#222e43', '#0f141f');
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = 3;
  g.stroke();
  // lit upper bevel
  poly(g, [[x + 24, y + 6], [x + w - 24, y + 6], [x + w - 6, y + 24], [x + w - 6, y + h * 0.3], [x + 6, y + h * 0.42], [x + 6, y + 24]]);
  g.fillStyle = 'rgba(255,255,255,0.05)';
  g.fill();
}

function paintSpark(g: CanvasRenderingContext2D, L: MatchCardLayout, C: Palette): void {
  const b = L.spark;
  const floor = b.y + b.h - 1;
  g.fillStyle = 'rgba(0,0,0,0.42)';
  g.fillRect(b.x, b.y, b.w, b.h);
  g.strokeStyle = 'rgba(242,244,248,0.14)';
  g.lineWidth = 1;
  g.strokeRect(b.x + 0.5, b.y + 0.5, b.w - 1, b.h - 1);
  g.fillStyle = 'rgba(242,244,248,0.16)';
  for (const x of L.dividers) g.fillRect(Math.round(x), b.y + 1, 1, b.h - 2);
  for (const bar of L.bars) {
    g.fillStyle = fade(C.crimson, 0.3);
    g.fillRect(bar.x, bar.y, bar.w, bar.h);
    if (bar.h > 0) {
      g.fillStyle = C.crimson;
      g.fillRect(bar.x, bar.y, bar.w, 1.5);
    }
  }
  g.fillStyle = C.crimson;
  for (const x of L.breaches) g.fillRect(Math.round(x) - 1, L.plot.y, 2, L.plot.h);
  g.fillStyle = C.mint;
  for (const x of L.parries) g.fillRect(Math.round(x) - 1, L.plot.y, 3, 5);
  if (L.line.length < 2) return;
  const first = L.line[0];
  const last = L.line[L.line.length - 1];
  poly(g, [[first.x, floor], ...L.line.map((p): Pt => [p.x, p.y]), [last.x, floor]]);
  g.fillStyle = fade(C.blue, 0.14);
  g.fill();
  g.strokeStyle = C.blue;
  g.lineWidth = 2.5;
  g.beginPath();
  L.line.forEach((p, i) => (i ? g.lineTo(p.x, p.y) : g.moveTo(p.x, p.y)));
  g.stroke();
  g.fillStyle = C.chalk;
  g.fillRect(last.x - 4, last.y - 3, 6, 6);
}

/** Carbon modules on a white tile: phone cameras need the contrast in either palette. */
function paintQr(g: CanvasRenderingContext2D, qr: NonNullable<MatchCardLayout['qr']>, C: Palette): void {
  g.fillStyle = 'rgba(0,0,0,0.5)';
  g.fillRect(qr.x + 6, qr.y + 6, qr.w, qr.h);
  g.fillStyle = '#ffffff';
  g.fillRect(qr.x, qr.y, qr.w, qr.h);
  // whole-pixel modules, centred: any leftover only widens the quiet zone
  const inset = Math.floor((qr.w - qr.code.size * qr.px) / 2);
  g.fillStyle = C.carbon;
  for (const run of qrRuns(qr.code)) g.fillRect(qr.x + inset + run.x * qr.px, qr.y + inset + run.y * qr.px, run.w * qr.px, qr.px);
}

/** Text runs that get a solid 3D side: id → depth in px. */
const EXTRUDE: Record<string, number> = { title: 3, rank: 8, score: 6, peakNum: 6 };

export function paintMatchCard(g: CanvasRenderingContext2D, m: MatchCardModel, L: MatchCardLayout, C: Palette = PALETTE): void {
  paintStage(g, C);

  // event badge: a blue slab cut on the slant
  const B = L.badge;
  const slab = (dy: number): Pt[] => [[B.x + 14, B.y + dy], [B.x + B.w, B.y + dy], [B.x + B.w - 14, B.y + B.h + dy], [B.x, B.y + B.h + dy]];
  const stock = C.blue === PALETTE.blue;
  poly(g, slab(6));
  g.fillStyle = stock ? '#00567a' : fade(C.blue, 0.45);
  g.fill();
  poly(g, slab(0));
  g.fillStyle = vertical(g, B.y, B.y + B.h, stock ? '#6ad5ff' : C.blue, C.blue);
  g.fill();

  const rank = toneColor(rankTone(m.rank), C);
  paintCrest(g, L.crest, rank);
  plate(g, L.pilot, rank);
  L.actBar.forEach((b, i) => {
    g.fillStyle = i + 1 > m.peakAct ? 'rgba(242,244,248,0.12)' : i + 1 === m.peakAct ? C.amber : C.blue;
    g.fillRect(b.x, b.y, b.w, b.h);
  });
  const tones = [C.blue, C.mint, C.amber];
  L.plates.forEach((p, i) => plate(g, p, tones[i]));
  if (L.duel) {
    g.fillStyle = fade(L.duel.color, 0.13);
    g.fillRect(L.duel.x, L.duel.y, L.duel.w, L.duel.h);
    g.fillStyle = L.duel.color;
    g.fillRect(L.duel.x, L.duel.y, 2, L.duel.h);
  }
  paintSpark(g, L, C);
  if (L.qr) paintQr(g, L.qr, C);
  for (const s of L.swatches) {
    g.fillStyle = s.kind === 'score' ? C.blue : s.kind === 'parry' ? C.mint : C.crimson;
    if (s.kind === 'score') g.fillRect(s.x, s.y - 1, 11, 2.5);
    else if (s.kind === 'threat') g.fillRect(s.x + 2, s.y - 5, 7, 9);
    else g.fillRect(s.x + 5, s.y - 5, s.kind === 'parry' ? 3 : 2, 9);
  }

  g.textBaseline = 'alphabetic';
  for (const t of L.texts) {
    g.font = t.font;
    g.textAlign = t.align;
    g.letterSpacing = `${t.tracking}px`;
    const depth = EXTRUDE[t.id] ?? 0;
    g.fillStyle = '#04060a';
    for (let d = depth; d > 0; d--) g.fillText(t.text, t.x + d * 0.5, t.y + d);
    g.fillStyle = t.id === 'score' ? vertical(g, t.box.y, t.y, '#ffffff', '#c3ccda') : t.color;
    g.fillText(t.text, t.x, t.y);
  }
  g.letterSpacing = '0px';
  g.textAlign = 'left';
}

// ------------------------------------------------------------------ export

const CARD_FONTS = ['500 16px "JetBrains Mono"', '600 16px "JetBrains Mono"', '700 16px "JetBrains Mono"', '700 16px "Space Grotesk"'];

export function renderMatchCard(m: MatchCardModel, palette: Palette = PALETTE): HTMLCanvasElement {
  const c = document.createElement('canvas');
  c.width = CARD_W;
  c.height = CARD_H;
  const g = c.getContext('2d');
  if (!g) throw new Error('Canvas 2D unavailable');
  const measure: Measure = (font, str) => {
    g.font = font;
    return g.measureText(str).width;
  };
  paintMatchCard(g, m, layoutMatchCard(m, measure, palette), palette);
  return c;
}

/** Render the card, encode it as PNG and trigger a `blob:` download. */
export async function downloadMatchCard(m: MatchCardModel, palette: Palette = PALETTE): Promise<void> {
  // canvas never waits for web fonts, so load every face the card draws with
  await Promise.all(CARD_FONTS.map((f) => document.fonts?.load(f))).catch(() => undefined);
  const canvas = renderMatchCard(m, palette);
  const blob: Blob | null = await new Promise((res) => canvas.toBlob(res, 'image/png'));
  const url = blob ? URL.createObjectURL(blob) : canvas.toDataURL('image/png');
  const a = document.createElement('a');
  a.href = url;
  a.download = cardFilename(m);
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (blob) setTimeout(() => URL.revokeObjectURL(url), 4000);
}
