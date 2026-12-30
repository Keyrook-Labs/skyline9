import { readFileSync } from 'node:fs';
import { Children, createElement, isValidElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { BoothSuite } from './App';
import { MINIMAP, fitArena } from './game/arena';
import { debriefStats } from './game/matchCard';

const config = { event: 'GDC 2027', seed: 'C9-GDC27' };
const pageUrl = 'https://example.com/skyline9/?seed=C9-GDC27&event=GDC+2027&booth=1';

describe('Booth Suite launcher', () => {
  it('invokes the local duel once and keeps pointer and click events inside the suite', () => {
    const onDuel = vi.fn();
    const suite = BoothSuite({ pageUrl, config, onDuel });
    const stopPropagation = vi.fn();
    suite.props.onPointerDown({ stopPropagation });
    expect(onDuel).not.toHaveBeenCalled();

    const button = Children.toArray(suite.props.children).find((child) => isValidElement(child) && child.type === 'button');
    if (!isValidElement<{ onClick: () => void }>(button)) throw new Error('Missing duel launcher');
    button.props.onClick();
    suite.props.onClick({ stopPropagation });
    expect(onDuel).toHaveBeenCalledTimes(1);
    expect(stopPropagation).toHaveBeenCalledTimes(2);
  });

  it('renders compact report actions and keeps the P2 handoff free of a replacement duel button', () => {
    const report = renderToStaticMarkup(createElement(BoothSuite, { pageUrl, config, compact: true, onDuel: vi.fn() }));
    expect(report).toContain('>2P DUEL</button>');
    expect(report).toContain('>CUP OPS ↗</a>');
    expect(report).toContain('>CROWD WALL ↗</a>');
    expect(report.match(/target="_blank" rel="noopener"/g)).toHaveLength(2);

    const handoff = renderToStaticMarkup(createElement(BoothSuite, { pageUrl, config, compact: true }));
    expect(handoff).not.toContain('<button');
  });
});

describe('Booth Suite cabinet layout budget at 1280×800', () => {
  const css = readFileSync(new URL('./styles.css', import.meta.url), 'utf8');
  const rule = (selector: string) => css.split(`\n${selector} {`)[1].split('}')[0];
  const px = (ruleText: string, property: string) => Number(ruleText.match(new RegExp(`(?:^|[;\\s])${property}: (?:0 )?(-?\\d+)px`))![1]);

  it('anchors the entire attract prompt above the tactical minimap caption', () => {
    const width = 1280;
    const stageHeight = 800 - px(rule('.cab'), 'grid-template-rows') - 36;
    const { k, oy } = fitArena(width, stageHeight);
    const anchor = rule('.booth-prompt').match(/bottom: calc\(max\((\d+)%, \(100% - ([\d.]+)vw\) \/ 2 \+ ([\d.]+)vw\) \+ (\d+)px\)/)!;
    const [, percent, worldHeight, clearance, gap] = anchor.map(Number);
    const bottom = Math.max(stageHeight * percent / 100, (stageHeight - width * worldHeight / 100) / 2 + width * clearance / 100) + gap;
    const captionTop = oy + (MINIMAP.y - 12) * k;
    expect(stageHeight - bottom).toBeLessThanOrEqual(captionTop - 4);
  });

  it('fits the report launcher, longest seed and verdict in the existing header', () => {
    const card = rule('.card');
    const header = rule('.card-h');
    const compact = rule('.card-h .booth-suite > :is(button, a)');
    const suite = rule('.booth-suite');
    const labels = ['2P DUEL', 'CUP OPS ↗', 'CROWD WALL ↗'];
    // 0.62em conservatively covers the bundled mono glyphs, plus letter spacing.
    const controlsWidth = labels.reduce((width, label) => width + label.length * 0.72 * px(compact, 'font-size') + 2 * (px(compact, 'padding') + 1), 0);
    const longestHeader = '2P BOOTH DUEL' + 'CHALLENGE SEED GDC2027FINAL0042' + 'ZERO-BREACH PERFECT HOLD';
    const headerWidth = longestHeader.length * 0.78 * px(header, 'font-size') + 3 * px(header, 'gap') + 2 * 20;
    expect(headerWidth + controlsWidth + 2 * px(suite, 'gap')).toBeLessThan(px(card, 'width') - 2);
    const suiteHeight = px(compact, 'line-height') + 2 + 2 * px(rule('.card-h .booth-suite'), 'margin');
    expect(suiteHeight).toBeLessThanOrEqual(px(header, 'font-size') * 1.3);
  });

  it('attaches calibrated micro-meters to key Match Report debrief stats', () => {
    const stats = debriefStats({
      mode: 'challenge',
      seedLabel: 'C9-GDC27',
      score: 24500,
      baseScore: 22100,
      integrityBonus: 2400,
      perfectHoldBonus: 0,
      perfectHold: false,
      survived: true,
      rank: 'A',
      relaysHeld: 2,
      accuracy: 0.72,
      timeSurvived: 60,
      stats: { kills: 64, peakCombo: 18, locksBroken: 3, breachersCracked: 2, jammersCancelled: 1, shotsFired: 100, shotsHit: 72 },
      timeline: [],
      highlights: [],
    } as never);
    const byLabel = Object.fromEntries(stats.map((s) => [s.label, s]));
    expect(byLabel['RELAYS HELD'].meter).toEqual({ kind: 'segments', filled: 2, total: 3 });
    expect(byLabel['ACCURACY'].meter).toEqual({ kind: 'bar', frac: 0.72 });
    expect(byLabel['PEAK COMBO'].meter).toEqual({ kind: 'bar', frac: 18 / 25 });
    expect(byLabel['TIME'].meter).toEqual({ kind: 'bar', frac: 1 });
  });
});
