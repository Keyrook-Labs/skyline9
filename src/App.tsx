import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { PointerEvent as RPointerEvent, ReactNode } from 'react';
import { Gamepad2, Hand, Keyboard, Maximize, Volume2, VolumeX } from 'lucide-react';
import { wallsClear } from './game/arena';
import { ArcadeAudio } from './game/audio';
import {
  ACT_NAMES,
  DT,
  TUNING,
  botInput,
  createGame,
  formatPoints,
  isPiercing,
  makeConfig,
  paceTarget,
  step,
} from './game/engine';
import {
  BOARD_SIZE,
  OPEN_PARTITION,
  browserStore,
  loadBoard,
  projectedPosition,
  sanitizeEventLabel,
  saveEntry,
  type BoardEntry,
} from './game/leaderboard';
import { padAimPoint, padStep, pickPad, releasedButtons, type PadButtons, type PadFrame } from './game/gamepad';
import { TICK_BAND, TICK_KINDS, eventTotals, sparkline, tickLaneY, toPath } from './game/telemetry';
import { dailySeed, freshSeed, openSeedLabel } from './game/prng';
import { Renderer } from './game/renderer';
import { buildCardModel, downloadScorecard, formatScore, rankTone } from './game/scorecard';
import type { GameEvent, GameState, InputFrame, MatchResult, TelemetryEvent, TelemetrySample, Vec } from './game/types';

type Screen = 'attract' | 'playing' | 'results';
type PlayMode = 'daily' | 'open';

const IDLE_MS = 20_000;
const ROMAN = ['', 'I', 'II', 'III'];

interface Hud {
  remaining: number;
  act: 1 | 2 | 3;
  score: number;
  combo: number;
  mult: number;
  relays: Array<{ id: string; integrity: number; breached: boolean }>;
  smokeCd: number;
  flashCd: number;
  fireCd: number;
  overdrive: number;
  suppressed: boolean;
  pierce: boolean;
  lockOnYou: number;
}

function snapshot(s: GameState): Hud {
  let lock = 0;
  for (const e of s.enemies) if (e.kind === 'sniper' && e.lockTarget === 'player') lock = Math.max(lock, e.lock);
  return {
    remaining: Math.max(0, s.config.duration - s.t),
    act: s.act,
    score: s.score,
    combo: s.combo,
    mult: s.multiplier,
    relays: s.relays.map((r) => ({ id: r.id, integrity: r.integrity, breached: r.breached })),
    smokeCd: s.player.smokeCd,
    flashCd: s.player.flashCd,
    fireCd: s.player.fireCd,
    overdrive: s.player.overdrive,
    suppressed: s.player.suppressed > 0,
    pierce: isPiercing(s),
    lockOnYou: lock,
  };
}

/** Dev/screenshot hooks: ?warm=12 fast-forwards the attract demo, ?preview=results shows a bot-played report. */
const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const warmSeconds = Math.min(55, Math.max(0, Number(params.get('warm')) || 0));
/** Booth event label: `?event=GDC+2027` → `GDC 2027` (sanitized, 24 chars max). */
const eventLabel = sanitizeEventLabel(params.get('event'));

const idlePad = (): PadFrame => ({
  move: { x: 0, y: 0 },
  aim: { x: 0, y: 0 },
  buttons: releasedButtons(),
  pressed: releasedButtons(),
  active: false,
});

function pollPad(prev: PadButtons): { frame: PadFrame; connected: boolean } {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
  const pad = pickPad(pads);
  return { frame: padStep(prev, pad), connected: pad !== null };
}

function warm(s: GameState, seconds: number): GameState {
  const frames = Math.round(seconds / DT);
  for (let i = 0; i < frames && s.phase === 'playing'; i++) step(s, botInput(s));
  return s;
}

let attractCounter = 0;
function attractGame(seed: number): GameState {
  attractCounter += 1;
  return createGame(makeConfig({ seed: (seed + attractCounter * 7919) >>> 0, seedLabel: 'AUTOPILOT', mode: 'attract' }));
}

// ------------------------------------------------------------ small parts

function Mark() {
  // 3×3 "nine-cell skyline" glyph: column heights 1 / 3 / 2
  const lit = [
    [0, 0, 0],
    [0, 1, 1],
    [1, 1, 1],
  ];
  return (
    <svg className="mark" viewBox="0 0 16 16" width="22" height="22" aria-hidden>
      {lit.map((row, r) =>
        row.map((on, c) => (
          <rect key={`${r}-${c}`} x={2 + c * 4.3} y={2 + r * 4.3} width="3.4" height="3.4" className={on || (r === 0 && c === 1) ? 'on' : 'off'} />
        )),
      )}
    </svg>
  );
}

function Ring({ frac, tone }: { frac: number; tone: 'blue' | 'amber' | 'crimson' | 'mint' }) {
  const f = Math.max(0, Math.min(1, frac));
  const r = 9;
  const c = 2 * Math.PI * r;
  // inner pie: a 7px-wide stroke on a 3.5px radius sweeps a solid radial cooldown wedge
  const pr = 3.5;
  const pc = 2 * Math.PI * pr;
  return (
    <svg className={`ring tone-${tone} ${f >= 1 ? 'full' : ''}`} viewBox="0 0 24 24" width="22" height="22" aria-hidden>
      <circle cx="12" cy="12" r="10.5" className="well" />
      <circle cx="12" cy="12" r={pr} className="pie" strokeDasharray={`${pc * f} ${pc}`} transform="rotate(-90 12 12)" />
      <circle cx="12" cy="12" r={r} className="track" />
      <circle cx="12" cy="12" r={r} className="fill" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 12 12)" />
    </svg>
  );
}

function Glyph({ kind }: { kind: 'rusher' | 'sniper' | 'jammer' | 'breacher' | 'core' }) {
  return (
    <svg viewBox="-16 -16 32 32" width="22" height="22" className="glyph" aria-hidden>
      {kind === 'rusher' && <path d="M13 0 L-9 -10 L-4 0 L-9 10 Z" className="g-fill" />}
      {kind === 'sniper' && (
        <>
          <path d="M14 0 L0 -10 L-11 0 L0 10 Z" className="g-line" />
          <rect x="-3" y="-3" width="6" height="6" className="g-fill" />
        </>
      )}
      {kind === 'jammer' && (
        <>
          <path d="M14 0 L7 12.1 L-7 12.1 L-14 0 L-7 -12.1 L7 -12.1 Z" className="g-line" />
          <circle r="5" className="g-amber" />
        </>
      )}
      {kind === 'breacher' && (
        <>
          <path d="M13 0 L0 -9 L-11 0 L0 9 Z" className="g-line" />
          <path d="M8.6 -13 A15.5 15.5 0 0 1 8.6 13" className="g-shield" />
        </>
      )}
      {kind === 'core' && (
        <>
          <rect x="-9" y="-9" width="18" height="18" className="g-amber" transform="rotate(20)" />
          <rect x="-4" y="-4" width="8" height="8" className="g-amber-fill" />
        </>
      )}
    </svg>
  );
}

const TL_W = 1018;
const TL_H = 60;
const TICK_LABEL: Record<TelemetryEvent, string> = {
  lockBreak: 'SMOKE LOCK BREAK',
  shieldCrack: 'FLASH CRACK',
  jamCut: 'JAM CUT',
  breach: 'BREACH',
};
const TICK_LANE: Record<TelemetryEvent, number> = { lockBreak: 0, shieldCrack: 1, jamCut: 2, breach: -1 };

/** 60-second Match Telemetry sparkline: relay integrity (cyan), combo multiplier (amber), event ticks. */
function Telemetry({ timeline }: { timeline: TelemetrySample[] }) {
  const sp = sparkline(timeline, TL_W, TL_H, 60, 3, TICK_BAND);
  const totals = eventTotals(timeline);
  return (
    <div className="card-t">
      <div className="tl-h">
        <span className="tl-title">60S MATCH TELEMETRY</span>
        <span className="tl-key k-relay">RELAY INTEGRITY</span>
        <span className="tl-key k-mult">COMBO ×</span>
        {TICK_KINDS.map((k) => (
          <span key={k} className={`tl-key tick-${k}`}>
            {TICK_LABEL[k]} <b>{totals[k]}</b>
          </span>
        ))}
      </div>
      <svg className="tl" viewBox={`0 0 ${TL_W} ${TL_H}`} width={TL_W} height={TL_H} aria-label="Match telemetry over 60 seconds">
        <rect x="0.5" y="0.5" width={TL_W - 1} height={TL_H - 1} className="tl-frame" />
        {sp.acts.map((x) => (
          <line key={x} x1={Math.round(x) + 0.5} x2={Math.round(x) + 0.5} y1="1" y2={TL_H - 1} className="tl-act" />
        ))}
        {sp.ticks.map((t, i) =>
          TICK_LANE[t.kind] < 0 ? (
            <rect key={i} x={Math.round(t.x)} y="1" width="1" height={TL_H - 2} className={`tl-tick tick-${t.kind}`} />
          ) : (
            <rect key={i} x={Math.round(t.x) - 1} y={tickLaneY(TICK_LANE[t.kind])} width="2" height="3" className={`tl-tick tick-${t.kind}`} />
          ),
        )}
        <path d={toPath(sp.minRelay)} className="tl-min" />
        <path d={toPath(sp.relay)} className="tl-relay" />
        <path d={toPath(sp.mult)} className="tl-mult" />
      </svg>
      <div className="tl-axis">
        <span style={{ left: 0 }}>0S</span>
        <span style={{ left: `${(20 / 60) * 100}%` }}>20S · ACT II</span>
        <span style={{ left: `${(45 / 60) * 100}%` }}>45S · ACT III</span>
        <span style={{ right: 0 }}>60S</span>
      </div>
    </div>
  );
}

function Board({ entries, highlight, title }: { entries: BoardEntry[]; highlight?: number; title: ReactNode }) {
  return (
    <div className="board">
      <div className="board-h">{title}</div>
      <ol>
        {entries.map((e, i) => (
          <li key={`${e.tag}-${e.at}-${i}`} className={highlight === i + 1 ? 'me' : e.rival ? 'rival' : ''}>
            <span className="pos">{String(i + 1).padStart(2, '0')}</span>
            <span className="tag">{e.tag}</span>
            <span className="sc">{formatScore(e.score)}</span>
            <span className={`rk tone-${rankTone(e.rank)}`}>{e.rank}</span>
          </li>
        ))}
      </ol>
    </div>
  );
}

// ------------------------------------------------------------------ app

export default function App() {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const stageRef = useRef<HTMLDivElement>(null);
  const rendererRef = useRef<Renderer | null>(null);
  const audioRef = useRef<ArcadeAudio>(new ArcadeAudio());
  const daily = useMemo(() => dailySeed(), []);
  const store = useMemo(() => browserStore(), []);
  const gameRef = useRef<GameState>(warm(attractGame(daily.seed), warmSeconds));

  const [screen, setScreenState] = useState<Screen>('attract');
  const screenRef = useRef<Screen>('attract');
  const [mode, setModeState] = useState<PlayMode>('daily');
  const modeRef = useRef<PlayMode>('daily');
  const [sfx, setSfx] = useState(true);
  const [kiosk, setKioskState] = useState(false);
  const kioskRef = useRef(false);
  const [glide, setGlideState] = useState(false);
  const glideRef = useRef(false);
  const [hud, setHud] = useState<Hud>(() => snapshot(gameRef.current));
  const [result, setResult] = useState<MatchResult | null>(null);
  const [tag, setTagState] = useState('');
  const tagRef = useRef('');
  const [saved, setSaved] = useState<number | null>(null);
  const savedRef = useRef<number | null>(null);
  const [board, setBoard] = useState<BoardEntry[]>(() => loadBoard(store, daily.label, 5));
  const [idleLeft, setIdleLeft] = useState(20);
  const [padOn, setPadOnState] = useState(false);
  const padOnRef = useRef(false);
  const padRef = useRef<PadFrame>(idlePad());
  const lastActivity = useRef(performance.now());
  const resultsAt = useRef(0);

  const input = useRef({
    keys: new Set<string>(),
    mouse: { x: 640, y: 300 } as Vec,
    cursorOn: false,
    fireMouse: false,
    smokeQueued: false,
    flashQueued: false,
    lastMove: { x: 0, y: -1 } as Vec,
    /** Last device that steered the aim: a pad owns the reticle until the mouse moves again. */
    lastDevice: 'mouse' as 'mouse' | 'pad',
    padDir: { x: 0, y: -1 } as Vec,
    padPoint: { x: 640, y: 300 } as Vec,
  });

  const partition = mode === 'daily' ? daily.label : OPEN_PARTITION;

  const setScreen = useCallback((s: Screen) => {
    screenRef.current = s;
    setScreenState(s);
  }, []);
  const setTag = (t: string) => {
    tagRef.current = t;
    setTagState(t);
  };
  const setMode = useCallback((m: PlayMode) => {
    modeRef.current = m;
    setModeState(m);
    setBoard(loadBoard(store, m === 'daily' ? daily.label : OPEN_PARTITION, 5));
  }, [store, daily.label]);
  const setKiosk = useCallback((k: boolean) => {
    kioskRef.current = k;
    setKioskState(k);
  }, []);
  const setGlide = useCallback((g: boolean) => {
    glideRef.current = g;
    setGlideState(g);
  }, []);

  const goAttract = useCallback(() => {
    gameRef.current = attractGame(daily.seed);
    rendererRef.current?.clearFx();
    audioRef.current.silence();
    input.current.keys.clear();
    input.current.fireMouse = false;
    setBoard(loadBoard(store, modeRef.current === 'daily' ? daily.label : OPEN_PARTITION, 5));
    setScreen('attract');
  }, [daily, store, setScreen]);

  const startMatch = useCallback(() => {
    const m = modeRef.current;
    const seed = m === 'daily' ? daily.seed : freshSeed();
    const label = m === 'daily' ? daily.label : openSeedLabel(seed);
    gameRef.current = createGame(makeConfig({ seed, seedLabel: label, mode: m }));
    rendererRef.current?.clearFx();
    const inp = input.current;
    inp.keys.clear();
    inp.fireMouse = false;
    inp.smokeQueued = false;
    inp.flashQueued = false;
    audioRef.current.unlock();
    audioRef.current.start();
    setResult(null);
    setTag('');
    savedRef.current = null;
    setSaved(null);
    lastActivity.current = performance.now();
    setScreen('playing');
  }, [daily, setScreen]);

  const saveTag = useCallback(() => {
    const r = gameRef.current.result;
    const t = tagRef.current;
    if (!r || t.length !== 3 || savedRef.current !== null) return;
    const part = modeRef.current === 'daily' ? daily.label : OPEN_PARTITION;
    const { board: b, position } = saveEntry(store, {
      tag: t,
      score: r.score,
      rank: r.rank,
      partition: part,
      peakCombo: r.stats.peakCombo,
      accuracy: r.accuracy,
      at: Date.now(),
    });
    savedRef.current = position;
    setSaved(position);
    setBoard(b);
  }, [daily.label, store]);

  const exportCard = useCallback(() => {
    const r = gameRef.current.result;
    if (!r) return;
    downloadScorecard(buildCardModel(r, tagRef.current, eventLabel)).catch((err: unknown) => {
      console.warn('[skyline9] score card export failed', err);
    });
  }, []);

  const toggleFullscreen = useCallback(() => {
    if (document.fullscreenElement) void document.exitFullscreen();
    else void document.documentElement.requestFullscreen?.().catch(() => undefined);
  }, []);

  const toggleSfx = useCallback(() => {
    setSfx((on) => {
      audioRef.current.setEnabled(!on);
      return !on;
    });
  }, []);

  // ?qa exposes a read-only state probe for headless browser QA (never mutates the sim).
  useEffect(() => {
    if (!params.has('qa')) return;
    const w = window as unknown as Record<string, unknown>;
    w.__SKYLINE9_QA__ = () => {
      const s = gameRef.current;
      return {
        screen: screenRef.current,
        audio: audioRef.current.state,
        t: s.t,
        score: s.score,
        player: { ...s.player.pos, smokeCd: s.player.smokeCd, flashCd: s.player.flashCd, suppressed: s.player.suppressed },
        enemies: s.enemies.map((e) => ({ kind: e.kind, x: e.pos.x, y: e.pos.y, lock: e.lock, lockTarget: e.lockTarget, channeling: e.channeling, shield: e.shield, confused: e.confused })),
        smokes: s.smokes.length,
        traces: s.traces.length,
        stats: { ...s.stats },
        relays: s.relays.map((r) => r.integrity),
      };
    };
    return () => {
      delete w.__SKYLINE9_QA__;
    };
  }, []);

  useEffect(() => {
    if (params.get('preview') !== 'results') return;
    const s = createGame(makeConfig({ seed: daily.seed, seedLabel: daily.label, mode: 'daily' }));
    warm(s, 61);
    gameRef.current = s;
    setResult(s.result);
    setTag('C9A');
    setBoard(loadBoard(store, daily.label, BOARD_SIZE));
    setScreen('results');
  }, [daily, store, setScreen]);

  // --------------------------------------------------------------- main loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Renderer(canvas);
    rendererRef.current = renderer;
    const ro = new ResizeObserver(() => renderer.resize());
    ro.observe(canvas);
    void document.fonts?.ready.then(() => renderer.resize(true));

    const readInput = (s: GameState): InputFrame => {
      const inp = input.current;
      const k = inp.keys;
      const pad = padRef.current;
      let mx = (k.has('d') || k.has('ArrowRight') ? 1 : 0) - (k.has('a') || k.has('ArrowLeft') ? 1 : 0);
      let my = (k.has('s') || k.has('ArrowDown') ? 1 : 0) - (k.has('w') || k.has('ArrowUp') ? 1 : 0);
      if (mx || my) inp.lastMove = { x: mx, y: my };
      else if (pad.move.x || pad.move.y) {
        mx = pad.move.x;
        my = pad.move.y;
      }
      const usePad = inp.lastDevice === 'pad';
      let aim: Vec;
      if (usePad) {
        const targets = s.enemies.filter((e) => wallsClear(s.player.pos, e.pos)).map((e) => e.pos);
        const r = padAimPoint(s.player.pos, pad, inp.padDir, targets);
        inp.padDir = r.dir;
        inp.padPoint = r.point;
        aim = r.point;
      } else
        aim = inp.cursorOn
          ? inp.mouse
          : { x: s.player.pos.x + inp.lastMove.x * 120, y: s.player.pos.y + inp.lastMove.y * 120 };
      const frame: InputFrame = {
        moveX: mx,
        moveY: my,
        aimX: aim.x,
        aimY: aim.y,
        fire: k.has(' ') || inp.fireMouse || pad.buttons.fire,
        smoke: inp.smokeQueued,
        flash: inp.flashQueued,
        glide: glideRef.current && inp.cursorOn && !usePad,
      };
      inp.smokeQueued = false;
      inp.flashQueued = false;
      return frame;
    };

    let raf = 0;
    let last = performance.now();
    let acc = 0;
    let frames = 0;
    const loop = (now: number) => {
      const frameDt = Math.min(0.1, (now - last) / 1000);
      last = now;
      acc += frameDt;

      // Gamepad: poll once per animation frame, queue edge-triggered abilities and menu confirms.
      const polled = pollPad(padRef.current.buttons);
      const pf = polled.frame;
      padRef.current = pf;
      if (polled.connected !== padOnRef.current) {
        padOnRef.current = polled.connected;
        setPadOnState(polled.connected);
      }
      if (pf.active) {
        lastActivity.current = now;
        input.current.lastDevice = 'pad';
      }
      const preScr = screenRef.current;
      if (preScr === 'playing') {
        if (pf.pressed.smoke) input.current.smokeQueued = true;
        if (pf.pressed.flash) input.current.flashQueued = true;
      } else if (pf.pressed.confirm && (preScr === 'attract' || now - resultsAt.current > 900)) {
        startMatch();
        input.current.lastDevice = 'pad';
        // A doubles as fire: don't let the press that dropped in also loose a railshot
        padRef.current = { ...pf, buttons: { ...pf.buttons, fire: false } };
      }
      const scr = screenRef.current;
      const events: GameEvent[] = [];
      let steps = 0;
      while (acc >= DT && steps < 6) {
        acc -= DT;
        steps += 1;
        if (scr === 'results') continue;
        const s = gameRef.current;
        step(s, scr === 'attract' ? botInput(s) : readInput(s));
        for (const ev of s.events) events.push(ev);
        if (s.phase === 'over') {
          if (scr === 'attract') {
            gameRef.current = attractGame(daily.seed);
            renderer.clearFx();
          } else {
            setResult(s.result);
            resultsAt.current = performance.now();
            lastActivity.current = performance.now();
            const part = modeRef.current === 'daily' ? daily.label : OPEN_PARTITION;
            setBoard(loadBoard(store, part, BOARD_SIZE));
            setScreen('results');
          }
          break;
        }
      }
      if (steps >= 6) acc = 0;
      renderer.consume(events);
      const audio = audioRef.current;
      if (scr === 'playing') {
        for (const ev of events) audio.playEvent(ev);
        let lock = 0;
        for (const e of gameRef.current.enemies) if (e.kind === 'sniper' && e.lockTarget === 'player') lock = Math.max(lock, e.lock);
        audio.setLock(lock);
      } else {
        for (const ev of events) if (ev.type === 'end') audio.playEvent(ev);
        audio.setLock(0);
      }
      renderer.draw(gameRef.current, {
        attract: scr === 'attract',
        cursor:
          input.current.lastDevice === 'pad' && padOnRef.current
            ? input.current.padPoint
            : input.current.cursorOn
              ? input.current.mouse
              : null,
        frameDt,
      });
      frames += 1;
      if (frames % 3 === 0) setHud(snapshot(gameRef.current));
      if (kioskRef.current && scr !== 'attract') {
        const idle = now - lastActivity.current;
        if (frames % 15 === 0) setIdleLeft(Math.max(0, Math.ceil((IDLE_MS - idle) / 1000)));
        if (idle > IDLE_MS) goAttract();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      rendererRef.current = null;
    };
  }, [daily, store, goAttract, setScreen, startMatch]);

  // ---------------------------------------------------------------- keyboard
  useEffect(() => {
    const onDown = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      lastActivity.current = performance.now();
      audioRef.current.unlock();
      const scr = screenRef.current;
      if (key === ' ' || key === 'Enter' || key.startsWith('Arrow')) e.preventDefault();
      // never let a focused dock button swallow Space / Enter
      if (document.activeElement instanceof HTMLButtonElement) document.activeElement.blur();
      if (scr === 'results') {
        if (/^[a-z0-9]$/.test(key) && !e.metaKey && !e.ctrlKey) {
          if (savedRef.current === null && tagRef.current.length < 3) setTag(tagRef.current + key.toUpperCase());
        } else if (key === 'Backspace') {
          if (savedRef.current === null) setTag(tagRef.current.slice(0, -1));
        } else if (key === 'Enter') saveTag();
        else if (key === ' ' && performance.now() - resultsAt.current > 900) startMatch();
        else if (key === 'Escape') goAttract();
        return;
      }
      if (e.repeat && scr !== 'playing') return;
      if (key === 'k') return setKiosk(!kioskRef.current);
      if (key === 'f') return toggleFullscreen();
      if (key === 'm') return toggleSfx();
      if (key === 'g') return setGlide(!glideRef.current);
      if (scr === 'attract') {
        if (key === ' ' || key === 'Enter') startMatch();
        else if (key === 'n') setMode(modeRef.current === 'daily' ? 'open' : 'daily');
        return;
      }
      // playing
      if (key === 'Escape') return goAttract();
      if (key === 'q') input.current.smokeQueued = true;
      else if (key === 'e' || key === 'Shift') input.current.flashQueued = true;
      else input.current.keys.add(key);
    };
    const onUp = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === ' ') e.preventDefault();
      input.current.keys.delete(key);
    };
    const onBlur = () => {
      input.current.keys.clear();
      input.current.fireMouse = false;
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [goAttract, saveTag, setGlide, setKiosk, setMode, startMatch, toggleFullscreen, toggleSfx]);

  // ----------------------------------------------------------------- pointer
  const onPointerMove = (e: RPointerEvent) => {
    const r = rendererRef.current;
    if (!r) return;
    input.current.mouse = r.toWorld(e.clientX, e.clientY);
    input.current.cursorOn = true;
    input.current.lastDevice = 'mouse';
    lastActivity.current = performance.now();
  };
  const onPointerDown = (e: RPointerEvent) => {
    audioRef.current.unlock();
    lastActivity.current = performance.now();
    onPointerMove(e);
    const scr = screenRef.current;
    if (scr === 'attract') {
      if (e.pointerType === 'touch') setGlide(true);
      startMatch();
      return;
    }
    if (scr !== 'playing') return;
    if (e.pointerType === 'touch' && !glideRef.current) setGlide(true);
    if (e.button === 2) input.current.smokeQueued = true;
    else if (e.button === 0) input.current.fireMouse = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const onPointerUp = (e: RPointerEvent) => {
    if (e.button === 0) input.current.fireMouse = false;
    if (e.pointerType === 'touch') input.current.cursorOn = false;
  };
  const onPointerLeave = () => {
    input.current.cursorOn = false;
    input.current.fireMouse = false;
  };

  const queueAbility = (which: 'smoke' | 'flash') => (e: RPointerEvent) => {
    e.stopPropagation();
    audioRef.current.unlock();
    lastActivity.current = performance.now();
    if (screenRef.current !== 'playing') return;
    if (which === 'smoke') input.current.smokeQueued = true;
    else input.current.flashQueued = true;
  };

  // ------------------------------------------------------------------ render
  const attract = screen === 'attract';
  const clutch = hud.remaining <= 10 && screen === 'playing';
  const seedText = attract ? 'AUTOPILOT DEMO' : gameRef.current.config.seedLabel;
  const seedKind = attract ? 'ATTRACT' : gameRef.current.config.mode === 'daily' ? 'DAILY SEED' : 'OPEN PLAY';
  const smokeReady = hud.smokeCd <= 0;
  const flashReady = hud.flashCd <= 0;
  const projected = result ? projectedPosition(store, partition, result.score) : 0;
  const boothBest = board[0]?.score ?? 0;
  const pace = paceTarget(hud.score, boothBest);
  const paceHot = screen === 'playing' && hud.remaining <= 15;

  return (
    <div className={`cab ${kiosk ? 'is-kiosk' : ''} ${clutch ? 'is-clutch' : ''}`}>
      <header className="bar">
        <div className="cell brand">
          <Mark />
          <div className="brand-t">
            <b>SKYLINE 9</b>
            <span>RELAY OVERRIDE</span>
          </div>
        </div>
        <div className="cell kv seed">
          <span className="k">{seedKind}</span>
          <span className="v">{seedText}</span>
        </div>
        <div className="cell kv act">
          <span className="k">ACT {ROMAN[hud.act]} / III</span>
          <span className="v">{ACT_NAMES[hud.act]}</span>
        </div>
        <div className={`cell clock ${clutch ? 'hot' : ''}`}>
          <span className="v">{hud.remaining.toFixed(1).padStart(4, '0')}</span>
          <span className="u">SEC</span>
        </div>
        <div className="cell kv score">
          <span className="k">SCORE</span>
          <span className="v">{formatScore(hud.score)}</span>
        </div>
        <div className={`cell kv pace ${pace.onTop ? 'top' : ''} ${paceHot ? 'hot' : ''}`} aria-live="off">
          <span className="k">{pace.onTop ? 'RANK PACE' : `TO GO ${formatPoints(pace.toGo)}`}</span>
          <span className="v">{pace.label}</span>
        </div>
        <div className="cell kv combo">
          <span className="k">COMBO</span>
          <span className="v">
            {String(hud.combo).padStart(2, '0')}
            <em className={`mult m${hud.mult}`}>×{hud.mult}</em>
          </span>
        </div>
        <div className="cell relays">
          {hud.relays.map((r) => (
            <div key={r.id} className={`relay ${r.breached ? 'down' : r.integrity <= 30 ? 'crit' : r.integrity <= 60 ? 'warn' : ''}`}>
              <span className="rid">{r.id}</span>
              <span className="meter">
                <i style={{ width: `${r.integrity}%` }} />
              </span>
              <span className="rv">{r.breached ? 'OFF' : String(Math.ceil(r.integrity)).padStart(3, '0')}</span>
            </div>
          ))}
        </div>
      </header>

      <main
        className={`stage ${screen === 'playing' ? 'live' : ''}`}
        ref={stageRef}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerLeave={onPointerLeave}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas ref={canvasRef} className="view" />

        {attract && (
          <div className="attract">
            <div className="rec">
              <i /> DEMO BOT // LIVE FEED
            </div>
            <section className="title">
              <div className="eyebrow">CLOUD9 BOOTH ARCADE · {eventLabel}</div>
              <h1>SKYLINE 9</h1>
              <h2>
                <span>//</span> RELAY OVERRIDE
              </h2>
              <p className="pitch">
                Hold three Sky-Relay beacons for <b>60.0 seconds</b>. Smoke the sniper locks. Flash the shields. Chain the combo.
              </p>
              <div className="cta">
                <span className="blink">▶</span> {padOn ? 'PRESS START OR A TO DROP IN' : 'PRESS SPACE OR CLICK TO DROP IN'}
              </div>
              <div className="modes" onPointerDown={(e) => e.stopPropagation()}>
                <button className={mode === 'daily' ? 'sel' : ''} onClick={() => setMode('daily')}>
                  <span className="k">DAILY SEED</span>
                  <span className="v">{daily.label}</span>
                </button>
                <button className={mode === 'open' ? 'sel' : ''} onClick={() => setMode('open')}>
                  <span className="k">OPEN PLAY</span>
                  <span className="v">RANDOM WAVES</span>
                </button>
                <span className="hint">
                  <kbd>N</kbd> SWITCH
                </span>
              </div>
              <dl className="controls">
                <dt>MOVE</dt>
                <dd>WASD / ARROWS · or <kbd>G</kbd> one-hand glide</dd>
                <dt>RAILSHOT</dt>
                <dd>LEFT CLICK / SPACE</dd>
                <dt>SMOKE VEIL</dt>
                <dd>RIGHT CLICK / Q · breaks sniper locks</dd>
                <dt>ARC FLASH</dt>
                <dd>SHIFT / E · stuns, cracks shields</dd>
                <dt>GAMEPAD</dt>
                <dd>STICKS MOVE / AIM · RT/A · LB/X · RB/Y</dd>
              </dl>
            </section>
            <aside className="side" onPointerDown={(e) => e.stopPropagation()}>
              <Board
                entries={board.slice(0, 5)}
                title={
                  <>
                    <span>BOOTH TOP 5</span>
                    <span className="dim">{mode === 'daily' ? daily.label : 'OPEN PLAY'}</span>
                  </>
                }
              />
              <div className="legend">
                <div className="legend-h">HOSTILE SIGNATURES</div>
                <ul>
                  <li>
                    <Glyph kind="rusher" />
                    <b>RUSHER</b>
                    <span>flanks the nearest relay</span>
                  </li>
                  <li>
                    <Glyph kind="sniper" />
                    <b>SIGHTLINE SNIPER</b>
                    <span>1.3s laser lock · smoke it</span>
                  </li>
                  <li>
                    <Glyph kind="jammer" />
                    <b>EMP JAMMER</b>
                    <span>drains relays · flash cuts it</span>
                  </li>
                  <li>
                    <Glyph kind="breacher" />
                    <b>SHIELD BREACHER</b>
                    <span>flank it or flash for 2× crit</span>
                  </li>
                  <li>
                    <Glyph kind="core" />
                    <b>OVERCLOCK CORE</b>
                    <span>+500 · cooldown reset · overdrive</span>
                  </li>
                </ul>
              </div>
            </aside>
          </div>
        )}

        {screen === 'results' && result && (
          <div className="results" onPointerDown={(e) => e.stopPropagation()}>
            <div className="card">
              <div className="card-h">
                <span>MATCH REPORT</span>
                <span className="dim">
                  {result.mode === 'daily' ? 'DAILY SEED' : 'OPEN PLAY'} {result.seedLabel}
                </span>
                <span className={`verdict ${result.survived ? 'ok' : 'bad'}`}>
                  {result.survived ? (result.perfectHold ? 'ZERO-BREACH PERFECT HOLD' : 'CLUTCH SURVIVED') : 'RELAY NETWORK OVERRUN'}
                </span>
              </div>
              <div className="card-b">
                <div className="col-rank">
                  <div className={`rank tone-${rankTone(result.rank)}`}>
                    <span className="rk">{result.rank}</span>
                    <span className="rl">BOOTH RANK</span>
                  </div>
                  <div className="final">
                    <span className="k">FINAL SCORE</span>
                    <span className="v">{formatScore(result.score)}</span>
                  </div>
                  <dl className="ledger">
                    <dt>COMBAT</dt>
                    <dd>{formatScore(result.baseScore)}</dd>
                    <dt>RELAY INTEGRITY BONUS</dt>
                    <dd>+{result.integrityBonus}</dd>
                    <dt>PERFECT HOLD MEDAL</dt>
                    <dd className={result.perfectHold ? 'mint' : 'dim'}>{result.perfectHold ? `+${result.perfectHoldBonus}` : '—'}</dd>
                  </dl>
                </div>
                <div className="col-stats">
                  {buildCardModel(result, tag).stats.map((s) => (
                    <div key={s.label} className="stat">
                      <span className="k">{s.label}</span>
                      <span className={`v tone-${s.tone}`}>{s.value}</span>
                    </div>
                  ))}
                </div>
                <div className="col-board">
                  <Board
                    entries={board}
                    highlight={saved ?? undefined}
                    title={
                      <>
                        <span>BOOTH TOP 10</span>
                        <span className="dim">{saved ? `YOU ARE #${saved}` : projected ? `PROJECTED #${projected}` : 'OFF THE BOARD'}</span>
                      </>
                    }
                  />
                </div>
              </div>
              <Telemetry timeline={result.timeline} />
              <div className="card-f">
                <div className="tagentry">
                  <span className="k">PILOT TAG</span>
                  <div className="slots">
                    {[0, 1, 2].map((i) => (
                      <span key={i} className={`slot ${i === tag.length && saved === null ? 'cur' : ''}`}>
                        {tag[i] ?? ''}
                      </span>
                    ))}
                  </div>
                  <span className="hint">{saved ? 'SAVED TO BOOTH BOARD' : 'TYPE 3 CHARACTERS'}</span>
                </div>
                <div className="actions">
                  <button onClick={saveTag} disabled={tag.length !== 3 || saved !== null}>
                    SAVE TAG <kbd>ENTER</kbd>
                  </button>
                  <button onClick={exportCard}>EXPORT CARD PNG</button>
                  <button className="primary" onClick={startMatch}>
                    PLAY AGAIN <kbd>SPACE</kbd>
                  </button>
                </div>
              </div>
              {kiosk && <div className="idle">KIOSK · RETURNING TO ATTRACT IN {idleLeft}s</div>}
            </div>
          </div>
        )}
      </main>

      <footer className="dock">
        <div className={`slot-a ${hud.pierce ? 'pierce' : ''}`}>
          <Ring frac={1 - hud.fireCd / TUNING.fireInterval} tone={hud.pierce ? 'amber' : 'blue'} />
          <span className="an w-rail">{hud.pierce ? 'RAILSHOT · PIERCE' : 'RAILSHOT'}</span>
          <kbd>LMB</kbd>
          <kbd>SPC</kbd>
        </div>
        <button
          className={`slot-a ${smokeReady ? 'ready' : ''} ${hud.lockOnYou > 0 ? 'alert' : ''}`}
          onPointerDown={queueAbility('smoke')}
        >
          <Ring frac={1 - hud.smokeCd / TUNING.smokeCooldown} tone={hud.lockOnYou > 0 ? 'crimson' : 'mint'} />
          <span className="an w-smoke">{hud.lockOnYou > 0 ? 'LOCKED · SMOKE' : 'SMOKE VEIL'}</span>
          <span className="cd">{smokeReady ? 'RDY' : hud.smokeCd.toFixed(1)}</span>
          <kbd>RMB</kbd>
          <kbd>Q</kbd>
        </button>
        <button className={`slot-a ${flashReady ? 'ready' : ''}`} onPointerDown={queueAbility('flash')}>
          <Ring frac={1 - hud.flashCd / TUNING.flashCooldown} tone="blue" />
          <span className="an w-flash">ARC FLASH</span>
          <span className="cd">{flashReady ? 'RDY' : hud.flashCd.toFixed(1)}</span>
          <kbd>SHF</kbd>
          <kbd>E</kbd>
        </button>
        <div className={`od ${hud.overdrive > 0 ? 'on' : ''}`}>
          <span className="k">OVERDRIVE</span>
          <span className="meter">
            <i style={{ width: `${(hud.overdrive / TUNING.coreOverdrive) * 100}%` }} />
          </span>
        </div>
        <div className="spacer" />
        <span className={`padind ${padOn ? 'on' : ''}`} title="Gamepad connected" aria-hidden={!padOn}>
          <Gamepad2 size={14} />
          <span>PAD</span>
        </span>
        <button className="tog" onClick={() => setGlide(!glide)} title="Input mode (G)">
          {glide ? <Hand size={14} /> : <Keyboard size={14} />}
          <span>{glide ? 'GLIDE' : 'KEYS'}</span>
          <kbd>G</kbd>
        </button>
        <button className="tog" onClick={toggleSfx} title="Sound (M)">
          {sfx ? <Volume2 size={14} /> : <VolumeX size={14} />}
          <span>SFX {sfx ? 'ON' : 'OFF'}</span>
          <kbd>M</kbd>
        </button>
        <button className={`tog ${kiosk ? 'on' : ''}`} onClick={() => setKiosk(!kiosk)} title="Booth kiosk mode (K)">
          <span className={`led ${kiosk ? 'on' : ''}`} />
          <span>KIOSK</span>
          <kbd>K</kbd>
        </button>
        <button className="tog" onClick={toggleFullscreen} title="Fullscreen (F)">
          <Maximize size={14} />
          <kbd>F</kbd>
        </button>
        <div className="dev">v2.1</div>
      </footer>
    </div>
  );
}
