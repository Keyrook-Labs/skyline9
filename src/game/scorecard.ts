/**
 * Booth Score Card: renders a 1200×630 broadcast stat card to an offscreen
 * canvas and downloads it as skyline9-scorecard.png.
 */
import { DISPLAY, MONO, PALETTE } from './renderer';
import type { MatchResult, Rank } from './types';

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
  stats: CardStat[];
}

export const rankTone = (rank: Rank): CardStat['tone'] =>
  rank === 'S+' ? 'amber' : rank === 'S' ? 'blue' : rank === 'A' ? 'mint' : rank === 'B' ? 'chalk' : 'crimson';

export const formatScore = (n: number): string => Math.max(0, Math.round(n)).toString().padStart(6, '0');

/** Pure, testable model of what the card shows. */
export function buildCardModel(r: MatchResult, tag: string): CardModel {
  return {
    tag: tag || '---',
    rank: r.rank,
    score: formatScore(r.score),
    headline: r.survived ? (r.perfectHold ? 'ZERO-BREACH PERFECT HOLD' : 'RELAYS HELD // CLUTCH SURVIVED') : 'RELAY NETWORK OVERRUN',
    seed: r.seedLabel,
    mode: r.mode === 'daily' ? 'DAILY SEED' : 'OPEN PLAY',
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

export function renderScorecard(model: CardModel, date = new Date()): HTMLCanvasElement {
  const C = PALETTE;
  const c = document.createElement('canvas');
  c.width = CARD_W;
  c.height = CARD_H;
  const g = c.getContext('2d');
  if (!g) return c;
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
  for (const [x, y, sx, sy] of [[40, 40, 1, 1], [CARD_W - 40, 40, -1, 1], [CARD_W - 40, CARD_H - 40, -1, -1], [40, CARD_H - 40, 1, -1]] as const) {
    g.moveTo(x, y + sy * 26);
    g.lineTo(x, y);
    g.lineTo(x + sx * 26, y);
  }
  g.stroke();

  g.textBaseline = 'alphabetic';
  g.fillStyle = C.chalk;
  g.font = `700 34px ${DISPLAY}`;
  g.fillText('SKYLINE 9', 84, 108);
  g.fillStyle = C.blue;
  g.font = `600 16px ${MONO}`;
  g.fillText('// RELAY OVERRIDE', 290, 106);
  g.fillStyle = 'rgba(242,244,248,0.55)';
  g.font = `500 13px ${MONO}`;
  g.fillText(`CLOUD9 BOOTH ARCADE  ·  ${model.mode} ${model.seed}  ·  ${date.toISOString().slice(0, 10)}`, 84, 134);

  // rank block
  const rc = toneColor(rankTone(model.rank));
  g.strokeStyle = rc;
  g.lineWidth = 3;
  g.strokeRect(84, 170, 240, 240);
  g.fillStyle = rc;
  g.font = `700 150px ${DISPLAY}`;
  g.textAlign = 'center';
  g.fillText(model.rank, 204, 345);
  g.font = `600 13px ${MONO}`;
  g.fillText('BOOTH RANK', 204, 396);
  g.textAlign = 'left';

  // score
  g.fillStyle = 'rgba(242,244,248,0.55)';
  g.font = `600 13px ${MONO}`;
  g.fillText('FINAL SCORE', 364, 188);
  g.fillStyle = C.chalk;
  g.font = `700 92px ${MONO}`;
  g.fillText(model.score, 360, 270);
  g.fillStyle = rc;
  g.font = `700 18px ${DISPLAY}`;
  g.fillText(model.headline, 364, 306);
  g.fillStyle = C.chalk;
  g.font = `700 44px ${MONO}`;
  g.textAlign = 'right';
  g.fillText(model.tag, CARD_W - 84, 108);
  g.font = `500 12px ${MONO}`;
  g.fillStyle = 'rgba(242,244,248,0.55)';
  g.fillText('PILOT TAG', CARD_W - 84, 134);
  g.textAlign = 'left';

  // stats grid 4×2
  const gx = 364;
  const gy = 340;
  const cw = (CARD_W - 84 - gx) / 4;
  model.stats.forEach((s, i) => {
    const x = gx + (i % 4) * cw;
    const y = gy + Math.floor(i / 4) * 92;
    g.fillStyle = 'rgba(242,244,248,0.12)';
    g.fillRect(x, y, cw - 14, 1);
    g.fillStyle = 'rgba(242,244,248,0.55)';
    g.font = `500 11px ${MONO}`;
    g.fillText(s.label, x, y + 22);
    g.fillStyle = toneColor(s.tone);
    g.font = `700 32px ${MONO}`;
    g.fillText(s.value, x, y + 62);
  });

  g.fillStyle = 'rgba(242,244,248,0.4)';
  g.font = `500 12px ${MONO}`;
  g.fillText('60-SECOND TACTICAL REFLEX  ·  SKY\u2019S THE LIMIT 2026  ·  CAN YOU HOLD ALL THREE?', 84, CARD_H - 62);
  return c;
}

export async function downloadScorecard(model: CardModel): Promise<void> {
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
  if (blob) setTimeout(() => URL.revokeObjectURL(url), 2000);
}
