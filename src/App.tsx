import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import type { KeyboardEvent as RKeyboardEvent, PointerEvent as RPointerEvent, ReactNode } from 'react';
import { Check, ChevronDown, ChevronUp, Gamepad2, Hand, Keyboard, Maximize, Volume2, VolumeX } from 'lucide-react';
import Mark from './Mark';
import QrSvg from './QrSvg';
import TouchDeck from './TouchDeck';
import { copyText } from './clipboard';
import { loadA11y, saveA11y } from './game/a11y';
import { norm, sub, wallsClear } from './game/arena';
import { ArcadeAudio } from './game/audio';
import {
  attractKeyStarts,
  boothFlag,
  dialInitials,
  isBotRun,
  lockRun,
  previewFlag,
  previewRun,
  resultsKey,
  runPosition,
  type DialMove,
} from './game/booth';
import {
  HEARTBEAT_MS,
  SNAPSHOT_MS,
  abandonCupDuel,
  acceptCupLaunch,
  boothSnapshot,
  configFromSearch,
  configUrl,
  emptyFeed,
  homeModeFor,
  homeSeed,
  kioskActions,
  linkEventFor,
  loadBoothCup,
  newestCup,
  openBoothLink,
  partitionFor,
  publishGate,
  pushFeed,
  recordFeed,
  replayCodeFor,
  saveBoothCup,
  screenUrl,
  settleCupDuel,
  type BoothConfig,
  type PlayMode,
} from './game/boothSync';
import { challengeSeed, challengeUrl, scanUrl } from './game/challenge';
import type { BoothCupState } from './game/cup';
import {
  createDuel,
  duelFlag,
  duelPreviewFlag,
  duelVerdict,
  finishP1,
  finishP2,
  renameP1,
  renameP2,
  startP2,
  toDuelBroadcast,
  type DuelState,
} from './game/duel';
import {
  ACT_NAMES,
  DT,
  MODE_NAMES,
  TUNING,
  botInput,
  createGame,
  formatPoints,
  isPiercing,
  makeConfig,
  paceTarget,
  simulate,
  step,
} from './game/engine';
import { BOARD_SIZE, browserStore, clearPartition, loadBoard, type BoardEntry } from './game/leaderboard';
import { padAimPoint, padStep, pickPad, releasedButtons, releasedMenu, type PadFrame } from './game/gamepad';
import { ghostFor, liveSplit, poseAt, type Ghost, type Split } from './game/ghost';
import {
  EVENT_LABELS,
  TICK_BAND,
  TICK_KINDS,
  eventTotals,
  highlightLabel,
  highlightReadout,
  highlightTime,
  readoutAt,
  sampleAt,
  scorePace,
  sparkline,
  tickLaneY,
  toPath,
  type ReadoutTone,
} from './game/telemetry';
import {
  SHOT_BUFFER,
  SNAP_PX,
  idlePads,
  spendTouch,
  touchControlsOn,
  touchFlag,
  touchFrame,
  touchedAfter,
  type TouchFrame,
  type TouchSignals,
} from './game/touch';
import { dailySeed, freshSeed, openSeedLabel, type DailySeed } from './game/prng';
import { fitQr } from './game/qr';
import {
  ROMAN,
  buildMatchCard,
  debriefStats,
  downloadMatchCard,
  formatScore,
  rankTone,
  resultSummary,
  type MatchCardModel,
} from './game/matchCard';
import { Renderer, paletteFor } from './game/renderer';
import type { ClutchHighlight, GameEvent, GameState, InputFrame, MatchResult, TelemetryEvent, TelemetrySample, Vec } from './game/types';

type Screen = 'attract' | 'playing' | 'results';

const IDLE_MS = 20_000;
const DIAL_MOVES: readonly DialMove[] = ['up', 'down', 'left', 'right'];
/** A thumb still hammering FIRE at the buzzer can't press a report button for this long. */
const TOUCH_SETTLE_MS = 900;

/** Initials being entered on the Match Report. */
interface Entry {
  tag: string;
  cursor: number;
  /** Enter was pressed to start typing, so R is an initial instead of a rematch. */
  armed: boolean;
  /** Dialled on a D-pad or tapped: deliberate, so leaving the report locks them. */
  dialled: boolean;
}

const BLANK_ENTRY: Entry = { tag: '', cursor: 0, armed: false, dialled: false };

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
  /** Live split against the #1 ghost; `no-trace` when there is none. */
  split: Split;
  /** Initials of the ghost being raced. */
  rival: string | null;
  /** The #1 run has a flight trace, so its ghost drone can fly. */
  drone: boolean;
  over: boolean;
}

function snapshot(s: GameState, ghost: Ghost | null = null, rivalLabel = '#1'): Hud {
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
    split: liveSplit(s, ghost?.trace, rivalLabel),
    rival: ghost?.tag ?? null,
    drone: !!ghost?.pose,
    over: s.phase === 'over',
  };
}

/** Dev/screenshot hooks: ?warm=12 fast-forwards the attract demo, ?qa exposes a read-only state probe. */
const params = typeof window !== 'undefined' ? new URLSearchParams(window.location.search) : new URLSearchParams();
const warmSeconds = Math.min(55, Math.max(0, Number(params.get('warm')) || 0));
/**
 * `?event=GDC+2027` labels the booth and `?seed=C9-GDC27` makes every seeded run play that wave
 * layout. Staff Ops can change both on a running kiosk.
 */
const bootConfig = configFromSearch(params.toString());
/** `?booth=1`: unattended cabinet with the broadcast attract layout and Kiosk Mode on. */
const boothMode = typeof window !== 'undefined' && boothFlag(window.location.search);
/** `?touch=1`: show the thumb deck whatever the device. */
const touchForced = typeof window !== 'undefined' && touchFlag(window.location.search);
/** A phone or tablet's primary pointer is a finger. */
const coarseQuery = typeof window !== 'undefined' ? window.matchMedia?.('(pointer: coarse)') : undefined;

function runFor(mode: PlayMode, daily: DailySeed, config: BoothConfig): { seed: number; label: string } {
  const challenge = mode === 'challenge' ? challengeSeed(config.seed) : null;
  if (challenge) return { seed: challenge.seed, label: challenge.code };
  if (mode === 'daily') return daily;
  const seed = freshSeed();
  return { seed, label: openSeedLabel(seed) };
}

function runPartition(mode: PlayMode, daily: DailySeed, config: BoothConfig, seedLabel: string): string {
  return partitionFor(mode, daily, mode === 'challenge' ? { ...config, seed: seedLabel } : config);
}

const idlePad = (): PadFrame => ({
  move: { x: 0, y: 0 },
  aim: { x: 0, y: 0 },
  buttons: releasedButtons(),
  pressed: releasedButtons(),
  menu: releasedMenu(),
  menuPressed: releasedMenu(),
  active: false,
});

function pollPad(prev: PadFrame): { frame: PadFrame; connected: boolean } {
  const pads = typeof navigator !== 'undefined' && navigator.getGamepads ? navigator.getGamepads() : null;
  const pad = pickPad(pads);
  return { frame: padStep(prev.buttons, pad, prev.menu), connected: pad !== null };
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

type GlyphKind = 'rusher' | 'sniper' | 'jammer' | 'breacher' | 'core';

/** Legend version of the accessibility silhouettes the renderer draws: 3 / 4 / 6 / 5 corners. */
function BoldGlyph({ kind }: { kind: Exclude<GlyphKind, 'core'> }) {
  return (
    <svg viewBox="-16 -16 32 32" width="22" height="22" className="glyph" aria-hidden>
      {kind === 'rusher' && <path d="M14 0 L-10 -12 L-10 12 Z" className="g-fill g-key" />}
      {kind === 'sniper' && (
        <>
          <path d="M14 0 L0 -9 L-14 0 L0 9 Z" className="g-line" />
          <rect x="-3" y="-3" width="6" height="6" className="g-fill" />
        </>
      )}
      {kind === 'jammer' && (
        <>
          <path d="M14 0 L7 12.1 L-7 12.1 L-14 0 L-7 -12.1 L7 -12.1 Z" className="g-line" />
          <path d="M14 0 L-14 0 M7 12.1 L-7 -12.1 M-7 12.1 L7 -12.1" className="g-line" />
        </>
      )}
      {kind === 'breacher' && (
        <>
          <path d="M11 0 L3.4 10.5 L-8.9 6.5 L-8.9 -6.5 L3.4 -10.5 Z" className="g-line" />
          <rect x="-4" y="-2.5" width="9" height="5" className="g-fill" />
          <path d="M9 -12.6 A15.5 15.5 0 0 1 9 12.6" className="g-shield" />
        </>
      )}
    </svg>
  );
}

function Glyph({ kind, bold = false }: { kind: GlyphKind; bold?: boolean }) {
  if (bold && kind !== 'core') return <BoldGlyph kind={kind} />;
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
/** The score pace lane sits under the relay / combo lane and shares its time axis. */
const PACE_Y = TL_H + 4;
const PACE_H = 48;
const SVG_H = PACE_Y + PACE_H;
const READOUT_TONE: Record<ReadoutTone, string> = {
  time: 'tone-chalk',
  ahead: 'tone-mint',
  behind: 'tone-amber',
  tied: 'tone-chalk',
  relay: 'tone-blue',
  mult: 'tone-amber',
  lockBreak: 'tone-mint',
  shieldCrack: 'tone-chalk',
  jamCut: 'tone-blue',
  breach: 'tone-crimson',
};
const TICK_LANE: Record<TelemetryEvent, number> = { lockBreak: 0, shieldCrack: 1, jamCut: 2, breach: -1 };

/**
 * 60-second Match Telemetry sparkline: relay integrity (cyan), combo multiplier (amber), event ticks,
 * and your score against the #1 run's (dashed). Hover, touch or focus + arrow keys scrubs the trace
 * one second at a time.
 */
function Telemetry({ timeline, highlights, rival, touch }: {
  timeline: TelemetrySample[];
  highlights: ClutchHighlight[];
  rival: Ghost | null;
  touch: boolean;
}) {
  const sp = sparkline(timeline, TL_W, TL_H, 60, 3, TICK_BAND);
  const pace = scorePace(timeline, rival?.trace, TL_W, PACE_H, 60, 5);
  const totals = eventTotals(timeline);
  /** Inspected sample index; null shows the legend. */
  const [at, setAt] = useState<number | null>(null);
  const [pinned, setPinned] = useState<ClutchHighlight | null>(null);
  const [peek, setPeek] = useState<ClutchHighlight | null>(null);
  const moment = peek ?? pinned;
  const readout = moment ? highlightReadout(timeline, moment, rival) : at === null ? null : readoutAt(timeline, at, rival);
  const cursorX = readout ? (readout.cursorT / 60) * TL_W : 0;

  const inspect = (i: number) => {
    setPinned(null);
    setPeek(null);
    setAt(i);
  };

  const scrub = (e: RPointerEvent<HTMLDivElement>) => {
    const box = e.currentTarget.getBoundingClientRect();
    inspect(sampleAt(timeline, ((e.clientX - box.left) / box.width) * 60));
  };
  const onKeyDown = (e: RKeyboardEvent) => {
    const from = readout?.index ?? 0;
    const to: Record<string, number> = {
      ArrowLeft: from - (e.shiftKey ? 5 : 1),
      ArrowRight: from + (e.shiftKey ? 5 : 1),
      Home: 0,
      End: timeline.length - 1,
    };
    if (!Object.hasOwn(to, e.key)) return;
    e.preventDefault();
    inspect(Math.max(0, Math.min(timeline.length - 1, to[e.key])));
  };

  return (
    <div className="card-t">
      {highlights.length > 0 && (
        <div className="clutch-strip" role="group" aria-label="Peak Clutch Highlights">
          <span className="clutch-title">PEAK CLUTCH HIGHLIGHTS</span>
          {highlights.map((h) => (
            <button
              key={h.kind}
              type="button"
              aria-controls="match-telemetry"
              aria-pressed={pinned === h}
              onPointerEnter={(e) => { if (e.pointerType === 'mouse') setPeek(h); }}
              onPointerLeave={() => setPeek(null)}
              onFocus={() => setPeek(h)}
              onBlur={() => setPeek(null)}
              onClick={() => {
                setAt(null);
                setPeek(null);
                setPinned(h);
              }}
            >
              <span>{highlightLabel(h)}</span>
              <span className="clutch-time">{highlightTime(h.t)}</span>
            </button>
          ))}
        </div>
      )}
      <div className="tl-h">
        <span className="tl-title">60S MATCH TELEMETRY</span>
        <span className={`tl-hint ${readout ? 'off' : ''}`}>{touch ? 'DRAG TO SCRUB' : 'HOVER TO SCRUB'}</span>
        <div className={`tl-legend ${readout ? 'off' : ''}`}>
          <span className="tl-key k-relay">RELAY INTEGRITY</span>
          <span className="tl-key k-mult">COMBO ×</span>
          {TICK_KINDS.map((k) => (
            <span key={k} className={`tl-key tick-${k}`}>
              {EVENT_LABELS[k]} <b>{totals[k]}</b>
            </span>
          ))}
        </div>
        {readout && (
          <div className={`tl-pill ${readout.split.status === 'no-trace' ? '' : 'split'}`} aria-hidden>
            {readout.parts.map((p, i) => (
              <span key={p.tone} className={READOUT_TONE[p.tone]}>
                {i > 0 && <i>·</i>}
                {p.text}
              </span>
            ))}
          </div>
        )}
      </div>
      <div
        id="match-telemetry"
        className="tl-scrub"
        role="slider"
        tabIndex={0}
        aria-label="Match telemetry replay, one second per step"
        aria-valuemin={0}
        aria-valuemax={timeline[timeline.length - 1]?.t ?? 0}
        aria-valuenow={readout?.t ?? 0}
        aria-valuetext={readout?.text}
        onPointerMove={scrub}
        onPointerDown={scrub}
        onPointerLeave={(e) => {
          // a focused timeline keeps its second on screen
          if (document.activeElement !== e.currentTarget) setAt(null);
        }}
        onFocus={() => setAt((i) => i ?? 0)}
        onBlur={() => setAt(null)}
        onKeyDown={onKeyDown}
      >
        <svg className="tl" viewBox={`0 0 ${TL_W} ${SVG_H}`} width={TL_W} height={SVG_H} aria-hidden>
          <rect x="0.5" y="0.5" width={TL_W - 1} height={TL_H - 1} className="tl-frame" />
          <rect x="0.5" y={PACE_Y + 0.5} width={TL_W - 1} height={PACE_H - 1} className="tl-frame" />
          {sp.acts.map((x) => (
            <path key={x} d={`M${Math.round(x) + 0.5} 1V${TL_H - 1}M${Math.round(x) + 0.5} ${PACE_Y + 1}V${SVG_H - 1}`} className="tl-act" />
          ))}
          {readout && <rect x={Math.min(TL_W - 1, Math.max(0, cursorX))} y="1" width="1" height={SVG_H - 2} className="tl-cursor" />}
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
          <g transform={`translate(0 ${PACE_Y})`}>
            {pace.lead.map((l) => (
              <rect key={l.x0} x={l.x0} y={PACE_H - 3} width={l.x1 - l.x0} height="2" className={`tl-lead ${l.status}`} />
            ))}
            {pace.rival && <path d={toPath(pace.rival)} className="tl-rival" />}
            <path d={toPath(pace.you)} className="tl-you" />
          </g>
        </svg>
        <div className="tl-pace-key" aria-hidden>
          <span className="tl-key k-you">SCORE</span>
          {rival && <span className="tl-key k-rival">#1 {rival.tag}</span>}
        </div>
      </div>
      <div className="tl-axis">
        <span style={{ left: 0 }}>0S</span>
        <span style={{ left: `${(20 / 60) * 100}%` }}>20S · ACT II</span>
        <span style={{ left: `${(45 / 60) * 100}%` }}>45S · ACT III</span>
        <span style={{ right: 0 }}>60S</span>
      </div>
    </div>
  );
}

/** The thumb version of the attract screen's keycap strip. */
function TouchKit() {
  return (
    <div className="kit touch-kit" role="group" aria-label="Touch controls">
      <div className="kit-h">TOUCH CONTROLS</div>
      <ul>
        <li>
          <span className="keys">
            <kbd>STICK</kbd>
          </span>
          <b>MOVE</b>
        </li>
        <li>
          <span className="keys">
            <kbd>FIRE</kbd>
          </span>
          <b>TAP · DRAG</b>
        </li>
        <li>
          <span className="keys">
            <kbd>ARENA</kbd>
          </span>
          <b>TAP TO SHOOT</b>
        </li>
        <li>
          <span className="keys">
            <kbd>SMOKE</kbd>
            <kbd>FLASH</kbd>
          </span>
          <b>COUNTERS</b>
        </li>
      </ul>
    </div>
  );
}

/** On-screen QR tile side: 3px modules for a V5 symbol and its quiet zone. */
const QR_TILE = 135;

/** `SCAN CHALLENGE`: a phone camera opens the same event and seed. Hidden if the link is too long to scan. */
function ScanTile({ link, code }: { link: string; code: string }) {
  const fit = useMemo(() => fitQr(link, QR_TILE), [link]);
  if (!fit) return null;
  return (
    <div className="scan">
      <QrSvg code={fit.code} px={fit.px} link={link} className="scan-qr" />
      <div className="scan-t">
        <b>SCAN CHALLENGE</b>
        <span>POINT A PHONE CAMERA · SAME WAVES</span>
        <em>?seed={code}</em>
        <span className="host">{new URL(link).host}</span>
      </div>
    </div>
  );
}

/** Launch the local duel or open a Mini-Cup demo for the current booth. */
export function BoothSuite({ pageUrl, config, compact = false, onDuel }: {
  pageUrl: string;
  config: BoothConfig;
  compact?: boolean;
  onDuel?: () => void;
}) {
  return (
    <nav className="booth-suite" aria-label="Booth Suite" onPointerDown={(e) => e.stopPropagation()} onClick={(e) => e.stopPropagation()}>
      {onDuel && (
        <button type="button" onClick={onDuel} title="Play a local two-player duel on the same seed">
          {compact ? '2P DUEL' : '2P GHOST DUEL'}
        </button>
      )}
      <a href={screenUrl(pageUrl, 'ops', config, { demo: 'cup' })} target="_blank" rel="noopener" title="Open the 4-Fan Mini-Cup Staff Ops demo in a new tab">
        {compact ? 'CUP OPS ↗' : '4-FAN CUP OPS ↗'}
      </a>
      <a href={screenUrl(pageUrl, 'spectator', config, { demo: 'cup' })} target="_blank" rel="noopener" title="Open the Overhead Crowd Wall demo in a new tab">
        CROWD WALL ↗
      </a>
    </nav>
  );
}

/** Local Event Ladder: always five rows, open slots included. `pending` previews an unlocked run in place. */
function Ladder({
  entries,
  pending,
  highlight,
  status,
  sub,
}: {
  entries: BoardEntry[];
  pending?: { position: number; tag: string; score: number; rank: BoardEntry['rank'] };
  highlight?: number;
  status?: ReactNode;
  sub: string;
}) {
  const rows: Array<Pick<BoardEntry, 'tag' | 'score' | 'rank'>> = [...entries];
  if (pending) rows.splice(pending.position - 1, 0, pending);
  return (
    <div className="board">
      <div className="board-h">
        <span>BOOTH TOP 5</span>
        <span className="dim">{status}</span>
      </div>
      <div className="board-sub">{sub}</div>
      <ol>
        {Array.from({ length: BOARD_SIZE }, (_, i) => {
          const e = rows[i];
          const pos = String(i + 1).padStart(2, '0');
          return e ? (
            <li key={i} className={highlight === i + 1 ? 'me' : ''}>
              <span className="pos">{pos}</span>
              <span className="tag">{e.tag}</span>
              <span className="sc">{formatScore(e.score)}</span>
              <span className={`rk tone-${rankTone(e.rank)}`}>{e.rank}</span>
            </li>
          ) : (
            <li key={i} className="open">
              <span className="pos">{pos}</span>
              <span className="tag">---</span>
              <span className="sc">OPEN SLOT</span>
              <span className="rk" />
            </li>
          );
        })}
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
  const [a11y, setA11yState] = useState(() => loadA11y(window.location.search, store));
  const a11yRef = useRef(a11y);
  /** The #1 run being raced, captured at drop-in so saving your own run never swaps it. */
  const ghostRef = useRef<Ghost | null>(null);
  /** Ghost drone shown (H, or a press on the split cell). On until a player hides it. */
  const [ghostOn, setGhostOnState] = useState(true);
  const ghostOnRef = useRef(true);
  // lazy: building and warming the demo match on every render would burn a booth PC
  const [firstGame] = useState(() => warm(attractGame(daily.seed), warmSeconds));
  const gameRef = useRef<GameState>(firstGame);
  /** Event label and tournament seed: from the URL at boot, then from Staff Ops. */
  const [config, setConfig] = useState(bootConfig);
  const configRef = useRef(bootConfig);
  /** A Staff Ops change waiting for the run on screen to end. */
  const pendingRef = useRef<BoothConfig | null>(null);
  /** Play-by-play for the Spectator Wall. */
  const feedRef = useRef(emptyFeed());
  /** Tracks whether the overtake crown fanfare already fired for this GameState. */
  const crownPlayedRef = useRef<GameState | null>(null);
  /** Sends the Spectator Wall a snapshot when one is due. */
  const publishRef = useRef<() => void>(() => undefined);

  const [screen, setScreenState] = useState<Screen>('attract');
  const screenRef = useRef<Screen>('attract');
  const [pausedReason, setPausedReasonState] = useState<'focus' | 'manual' | null>(null);
  const pausedRef = useRef<'focus' | 'manual' | null>(null);
  const setPaused = useCallback((reason: 'focus' | 'manual' | null) => {
    pausedRef.current = reason;
    setPausedReasonState(reason);
  }, []);
  const [duel, setDuelState] = useState<DuelState | null>(null);
  const duelRef = useRef<DuelState | null>(null);
  const [savedCup] = useState(() => loadBoothCup(store));
  const cupRef = useRef(savedCup);
  const cupDuelRevision = useRef<number | null>(null);
  const syncCupRef = useRef<(cup: BoothCupState) => void>(() => undefined);
  const [mode, setModeState] = useState<PlayMode>(() => homeModeFor(bootConfig));
  const modeRef = useRef<PlayMode>(homeModeFor(bootConfig));
  const [sfx, setSfx] = useState(true);
  const [kiosk, setKioskState] = useState(boothMode);
  const kioskRef = useRef(boothMode);
  const [glide, setGlideState] = useState(false);
  const glideRef = useRef(false);
  const [hud, setHud] = useState<Hud>(() => snapshot(gameRef.current));
  const [result, setResult] = useState<MatchResult | null>(null);
  const [entry, setEntryState] = useState(BLANK_ENTRY);
  const entryRef = useRef(BLANK_ENTRY);
  /** Ladder position once the initials are locked (0 = outside the Top 5), else null. */
  const [saved, setSaved] = useState<number | null>(null);
  const savedRef = useRef<number | null>(null);
  const [board, setBoard] = useState<BoardEntry[]>(() => loadBoard(store, partitionFor(homeModeFor(bootConfig), daily, bootConfig)));
  const boardRef = useRef(board);
  /** Outcome of the last copy button press. */
  const [copied, setCopied] = useState<{ what: 'link' | 'result' | 'booth'; text: string; ok: boolean } | null>(null);
  const copyTimer = useRef(0);
  const [idleLeft, setIdleLeft] = useState(20);
  const touchSignals = useRef<TouchSignals>({ forced: touchForced, coarse: !!coarseQuery?.matches, touched: false });
  const [touchOn, setTouchOnState] = useState(() => touchControlsOn(touchSignals.current));
  const touchOnRef = useRef(touchOn);
  const pads = useRef(idlePads());
  /** The report ignores taps while the match-ending thumbs are still coming down. */
  const [settling, setSettling] = useState(false);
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
    /** Last device that steered the aim: a pad or the thumbs own the reticle until the mouse moves again. */
    lastDevice: 'mouse' as 'mouse' | 'pad' | 'touch',
    touchDir: { x: 0, y: -1 } as Vec,
    touchPoint: { x: 640, y: 300 } as Vec,
    padDir: { x: 0, y: -1 } as Vec,
    padPoint: { x: 640, y: 300 } as Vec,
  });

  const partition = screen === 'attract' ? partitionFor(mode, daily, config) : runPartition(mode, daily, config, gameRef.current.config.seedLabel);

  const showBoard = useCallback((next: BoardEntry[]) => {
    boardRef.current = next;
    setBoard(next);
  }, []);
  const setScreen = useCallback((s: Screen) => {
    screenRef.current = s;
    setScreenState(s);
  }, []);
  const setDuel = useCallback((d: DuelState | null) => {
    duelRef.current = d;
    setDuelState(d);
  }, []);
  const setEntry = useCallback((patch: Partial<Entry>) => {
    entryRef.current = { ...entryRef.current, ...patch };
    setEntryState(entryRef.current);
  }, []);
  const setMode = useCallback((m: PlayMode) => {
    modeRef.current = m;
    setModeState(m);
    showBoard(loadBoard(store, partitionFor(m, daily, configRef.current)));
  }, [store, daily, showBoard]);
  /** The page URL follows the new config, so a reload or a copied link keeps it. */
  const applyConfig = useCallback((next: BoothConfig) => {
    configRef.current = next;
    setConfig(next);
    window.history.replaceState(window.history.state, '', configUrl(window.location.href, next));
    setMode(homeModeFor(next));
  }, [setMode]);
  const applyPending = useCallback(() => {
    const next = pendingRef.current;
    pendingRef.current = null;
    if (next) applyConfig(next);
  }, [applyConfig]);
  const setKiosk = useCallback((k: boolean) => {
    kioskRef.current = k;
    setKioskState(k);
  }, []);
  const setGlide = useCallback((g: boolean) => {
    glideRef.current = g;
    setGlideState(g);
  }, []);
  const setGhostOn = useCallback((on: boolean) => {
    ghostOnRef.current = on;
    setGhostOnState(on);
  }, []);
  /** Only a ghost that can actually be drawn can be switched, so H never hides a later one unseen. */
  const toggleGhost = useCallback(() => {
    if (ghostRef.current?.pose) setGhostOn(!ghostOnRef.current);
  }, [setGhostOn]);
  const toggleA11y = useCallback(() => {
    const on = !a11yRef.current;
    a11yRef.current = on;
    setA11yState(on);
    saveA11y(store, on);
    rendererRef.current?.setAccessibility(on);
  }, [store]);

  const saveTag = useCallback(() => {
    const t = entryRef.current.tag;
    if (t.length !== 3 || savedRef.current !== null) return;
    const locked = lockRun(store, gameRef.current, { tag: t, partition: runPartition(modeRef.current, daily, configRef.current, gameRef.current.config.seedLabel), at: Date.now() });
    if (!locked) return;
    savedRef.current = locked.position;
    setSaved(locked.position);
    showBoard(locked.board);
    if (cupDuelRevision.current !== null) return;
    const curDuel = duelRef.current;
    if (curDuel?.stage === 'handoff') setDuel(renameP1(curDuel, t));
    else if (curDuel?.stage === 'decided') setDuel(renameP2(curDuel, t));
  }, [daily, store, showBoard, setDuel]);

  const goAttract = useCallback(() => {
    if (entryRef.current.dialled) saveTag();
    applyPending();
    const cupRevision = cupDuelRevision.current;
    cupDuelRevision.current = null;
    if (cupRevision !== null) {
      // a cup leg left before its verdict goes back to READY instead of wedging the bracket on LIVE
      cupRef.current = newestCup(cupRef.current, loadBoothCup(store));
      const reopened = abandonCupDuel(cupRef.current, cupRevision, Date.now());
      if (reopened) syncCupRef.current(reopened);
      setMode(homeModeFor(configRef.current));
    }
    setDuel(null);
    feedRef.current.items.length = 0;
    gameRef.current = attractGame(daily.seed);
    ghostRef.current = null;
    setHud(snapshot(gameRef.current));
    rendererRef.current?.clearFx();
    audioRef.current.silence();
    input.current.keys.clear();
    input.current.fireMouse = false;
    pads.current = idlePads();
    showBoard(loadBoard(store, partitionFor(modeRef.current, daily, configRef.current)));
    window.clearTimeout(copyTimer.current);
    setCopied(null);
    setPaused(null);
    setScreen('attract');
  }, [daily, store, setScreen, setDuel, saveTag, applyPending, setMode, showBoard, setPaused]);

  const launchPlayState = useCallback(
    (m: PlayMode, seed: number, label: string, ghost: Ghost | null, feedText: string, feedTone: 'chalk' | 'amber' = 'chalk', rivalLabel = '#1') => {
      gameRef.current = createGame(makeConfig({ seed, seedLabel: label, mode: m }));
      const ladder = loadBoard(store, runPartition(m, daily, configRef.current, label));
      showBoard(ladder);
      ghostRef.current = ghost;
      feedRef.current.items.length = 0;
      pushFeed(feedRef.current, 0, feedText, feedTone);
      setHud(snapshot(gameRef.current, ghost, rivalLabel));
      rendererRef.current?.clearFx();
      const inp = input.current;
      inp.keys.clear();
      inp.fireMouse = false;
      inp.smokeQueued = false;
      inp.flashQueued = false;
      pads.current = idlePads();
      inp.touchDir = { x: 0, y: -1 };
      if (touchOnRef.current) inp.lastDevice = 'touch';
      audioRef.current.unlock();
      audioRef.current.start();
      setResult(null);
      setEntry(BLANK_ENTRY);
      savedRef.current = null;
      setSaved(null);
      window.clearTimeout(copyTimer.current);
      setCopied(null);
      lastActivity.current = performance.now();
      setPaused(null);
      setScreen('playing');
    },
    [daily, store, setScreen, setEntry, showBoard, setPaused],
  );

  const startDuel = useCallback(
    (p1Tag?: string, p2Tag?: string, cup?: BoothCupState) => {
      if (entryRef.current.dialled) saveTag();
      applyPending();
      const booth = configRef.current;
      const playConfig = cup && cup.seed !== homeSeed(booth, daily).code ? { ...booth, seed: cup.seed } : booth;
      const m = homeModeFor(playConfig);
      setMode(m);
      const { seed, label } = runFor(m, daily, playConfig);
      const next = createDuel({ mode: m, seed, seedLabel: label, p1Tag, p2Tag });
      cupDuelRevision.current = cup?.updatedAt ?? null;
      setDuel(next);
      setGhostOn(true);
      const ladder = loadBoard(store, runPartition(m, daily, booth, label));
      launchPlayState(m, seed, label, ghostFor(ladder, m), `2P DUEL · ${next.p1Tag} SETTING PACE`, 'amber', '#1');
    },
    [daily, store, saveTag, applyPending, setMode, setDuel, setGhostOn, launchPlayState],
  );

  const startDuelP2 = useCallback(() => {
    const cur = duelRef.current;
    if (!cur || cur.stage !== 'handoff') return;
    if (entryRef.current.dialled) saveTag();
    const updated = startP2(duelRef.current ?? cur);
    setDuel(updated);
    setGhostOn(true);
    launchPlayState(
      updated.mode,
      updated.seed,
      updated.seedLabel,
      updated.p1Ghost,
      `2P DUEL · ${updated.p2Tag} VS ${updated.p1Tag} GHOST`,
      'amber',
      updated.p1Tag,
    );
  }, [saveTag, setDuel, setGhostOn, launchPlayState]);

  const startMatch = useCallback(() => {
    const curDuel = duelRef.current;
    if (curDuel?.stage === 'handoff') {
      startDuelP2();
      return;
    }
    if (curDuel?.stage === 'decided') {
      startDuel(curDuel.p1Tag, curDuel.p2Tag);
      return;
    }
    if (entryRef.current.dialled) saveTag();
    applyPending();
    setDuel(null);
    const m = modeRef.current;
    const { seed, label } = runFor(m, daily, configRef.current);
    const ladder = loadBoard(store, partitionFor(m, daily, configRef.current));
    launchPlayState(m, seed, label, ghostFor(ladder, m), `DROP IN · ${label}`, 'chalk', '#1');
  }, [daily, store, saveTag, applyPending, setDuel, launchPlayState, startDuelP2, startDuel]);

  /** D-pad moves act on the cursor; a tap on a slot passes that slot's index. */
  const dial = useCallback(
    (move: DialMove, slot = entryRef.current.cursor) => {
      if (savedRef.current !== null || isBotRun(gameRef.current)) return;
      setEntry({ ...dialInitials(entryRef.current.tag, slot, move), dialled: true });
    },
    [setEntry],
  );

  /** `?seed=` code that replays the run on screen. */
  const replayCode = () => replayCodeFor(gameRef.current.config);

  const cardModel = useCallback((): MatchCardModel | null => {
    const r = gameRef.current.result;
    if (!r) return null;
    const date = new Date().toISOString().slice(0, 10);
    const replay = replayCode();
    const { event } = configRef.current;
    const duel = duelRef.current;
    const tag = duel ? (duel.stage === 'decided' ? duel.p2Tag : duel.p1Tag) : entryRef.current.tag;
    const activeCup = cupRef.current;
    const cupMatch = duel?.stage === 'decided' && duel.p1 && activeCup
      ? (['final', 'sf2', 'sf1'] as const)
          .map((id) => activeCup.matches[id])
          .find((m) => m.status === 'done' && m.p1Tag === duel.p1Tag && m.p2Tag === duel.p2Tag
            && m.p1Score === duel.p1!.score && m.p2Score === duel.p2?.score)
      : undefined;
    const cupStamp = cupMatch ? { matchLabel: cupMatch.label, championTag: cupMatch.id === 'final' ? activeCup?.championTag ?? null : null } : null;
    return buildMatchCard(r, { tag, event, replay, date, duel, cup: cupStamp, link: scanUrl(window.location.href, replay, linkEventFor(event)) });
  }, []);

  const exportCard = useCallback(() => {
    const model = cardModel();
    if (!model) return;
    downloadMatchCard(model, paletteFor(a11yRef.current)).catch((err: unknown) => {
      console.warn('[skyline9] match card export failed', err);
    });
  }, [cardModel]);

  const copy = useCallback((what: 'link' | 'result' | 'booth', text: string) => {
    void copyText(text).then((ok) => {
      window.clearTimeout(copyTimer.current);
      setCopied({ what, text, ok });
      // a failed copy stays on screen so the text can be selected by hand
      if (ok) copyTimer.current = window.setTimeout(() => setCopied(null), 2000);
    });
  }, []);

  const copyChallenge = useCallback(() => {
    if (gameRef.current.result) copy('link', challengeUrl(window.location.href, replayCode(), linkEventFor(configRef.current.event)));
  }, [copy]);

  const copyResult = useCallback(() => {
    const model = cardModel();
    if (model) copy('result', resultSummary(model, challengeUrl(window.location.href, model.replay, linkEventFor(model.event))));
  }, [cardModel, copy]);

  const copyBoothLink = useCallback(() => {
    const { event, seed } = configRef.current;
    const code = modeRef.current === 'challenge' ? seed : null;
    copy('booth', challengeUrl(window.location.href, code, linkEventFor(event), { booth: true }));
  }, [copy]);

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

  // Thumb deck: ?touch=1, a finger-first device, or the last pointer being a finger.
  useEffect(() => {
    const sync = (patch: Partial<TouchSignals>) => {
      const on = touchControlsOn(Object.assign(touchSignals.current, patch));
      if (on === touchOnRef.current) return;
      touchOnRef.current = on;
      if (!on) pads.current = idlePads();
      setTouchOnState(on);
    };
    const onPointer = (e: PointerEvent) => sync({ touched: touchedAfter(touchSignals.current.touched, e.pointerType) });
    const onKey = () => sync({ touched: false });
    const onMedia = () => sync({ coarse: !!coarseQuery?.matches });
    // a finger grants audio activation on release, wherever it lifts
    const onLift = (e: PointerEvent) => {
      if (e.pointerType === 'touch') audioRef.current.unlock();
    };
    window.addEventListener('pointerup', onLift, true);
    // capture phase: the deck is decided before the pointer reaches its own handler
    window.addEventListener('pointerdown', onPointer, true);
    window.addEventListener('pointermove', onPointer, true);
    window.addEventListener('keydown', onKey, true);
    coarseQuery?.addEventListener?.('change', onMedia);
    return () => {
      window.removeEventListener('pointerup', onLift, true);
      window.removeEventListener('pointerdown', onPointer, true);
      window.removeEventListener('pointermove', onPointer, true);
      window.removeEventListener('keydown', onKey, true);
      coarseQuery?.removeEventListener?.('change', onMedia);
    };
  }, []);

  useLayoutEffect(() => {
    if (screen !== 'results' || !touchOnRef.current) return;
    setSettling(true);
    const timer = window.setTimeout(() => setSettling(false), TOUCH_SETTLE_MS);
    return () => {
      window.clearTimeout(timer);
      setSettling(false);
    };
  }, [screen]);

  // ?qa exposes a read-only state probe for headless browser QA (never mutates the sim).
  useEffect(() => {
    if (!params.has('qa')) return;
    const w = window as unknown as Record<string, unknown>;
    w.__SKYLINE9_QA__ = () => {
      const s = gameRef.current;
      return {
        screen: screenRef.current,
        audio: audioRef.current.state,
        mode: s.config.mode,
        seed: s.config.seed,
        seedLabel: s.config.seedLabel,
        waves: s.schedule.map((w) => ({ ...w })),
        t: s.t,
        score: s.score,
        player: { ...s.player.pos, aim: s.player.aim, smokeCd: s.player.smokeCd, flashCd: s.player.flashCd, suppressed: s.player.suppressed },
        enemies: s.enemies.map((e) => ({ kind: e.kind, x: e.pos.x, y: e.pos.y, lock: e.lock, lockTarget: e.lockTarget, channeling: e.channeling, shield: e.shield, confused: e.confused })),
        smokes: s.smokes.length,
        traces: s.traces.length,
        touch: touchOnRef.current,
        stats: { ...s.stats },
        relays: s.relays.map((r) => r.integrity),
        ghost: ghostRef.current && { tag: ghostRef.current.tag, on: ghostOnRef.current, at: poseAt(ghostRef.current.pose ?? [], s.t) },
      };
    };
    return () => {
      delete w.__SKYLINE9_QA__;
    };
  }, []);

  // ?preview=results or ?preview=duel: preview reports on autopilot runs (never saved or ranked).
  useEffect(() => {
    if (duelPreviewFlag(window.location.search)) {
      const home = homeModeFor(configRef.current);
      const { seed, label } = runFor(home, daily, configRef.current);
      const cfg = makeConfig({ seed, seedLabel: label, mode: home });
      const p1Run = simulate(cfg, (st) => {
        const inp = botInput(st);
        if (st.t >= 20 && st.t < 45 && st.t % 2 < 1.1) inp.fire = false;
        return inp;
      });
      const p2Run = previewRun(cfg);
      const d = finishP2(startP2(finishP1(createDuel({ mode: home, seed, seedLabel: label, p1Tag: 'C9A', p2Tag: 'C9B' }), p1Run, 'C9A')), p2Run, 'C9B');
      setDuel(d);
      gameRef.current = p2Run;
      ghostRef.current = d.p1Ghost;
      setResult(p2Run.result);
      showBoard(loadBoard(store, partitionFor(home, daily, configRef.current)));
      setScreen('results');
      return;
    }
    if (duelFlag(window.location.search)) {
      startDuel();
      return;
    }
    if (!previewFlag(window.location.search)) return;
    const home = homeModeFor(configRef.current);
    const { seed, label } = runFor(home, daily, configRef.current);
    const s = previewRun(makeConfig({ seed, seedLabel: label, mode: home }));
    gameRef.current = s;
    const ladder = loadBoard(store, partitionFor(home, daily, configRef.current));
    ghostRef.current = ghostFor(ladder, home);
    setResult(s.result);
    showBoard(ladder);
    setScreen('results');
  }, [daily, store, setScreen, setDuel, showBoard, startDuel]);

  // Booth Broadcast OS: feed the Spectator Wall and take Staff Ops commands, all inside this browser.
  useEffect(() => {
    const link = openBoothLink();
    const from = `kiosk-${Math.random().toString(36).slice(2, 10)}`;
    const due = publishGate();
    let seq = 0;
    const publish = (force = false) => {
      const screen = screenRef.current;
      const changes = [screen, modeRef.current, gameRef.current, gameRef.current.act, feedRef.current.nextId, savedRef.current, boardRef.current, configRef.current, pendingRef.current, duelRef.current, cupRef.current];
      const every = force ? 0 : screen === 'results' ? HEARTBEAT_MS : SNAPSHOT_MS;
      if (!due(performance.now(), changes, every)) return;
      link.post({
        type: 'STATE',
        from,
        seq: ++seq,
        snapshot: boothSnapshot({
          game: gameRef.current,
          screen,
          mode: modeRef.current,
          config: configRef.current,
          pending: pendingRef.current !== null,
          daily,
          ghost: ghostRef.current,
          ladder: boardRef.current,
          feed: feedRef.current.items,
          autopilot: isBotRun(gameRef.current),
          paused: document.visibilityState === 'hidden',
          duel: toDuelBroadcast(duelRef.current),
          cup: cupRef.current,
        }),
      });
    };
    const syncCup = (cup: BoothCupState) => {
      cupRef.current = cup;
      saveBoothCup(store, cup);
      link.post({ type: 'CUP_SYNC', from, cup });
    };
    syncCupRef.current = syncCup;
    const off = link.subscribe((msg) => {
      if (msg.type === 'CUP_SYNC') {
        cupRef.current = newestCup(cupRef.current, msg.cup);
        publish(true);
        return;
      }
      if (msg.type === 'CUP_LAUNCH') {
        if (msg.kiosk !== from || screenRef.current === 'playing' || duelRef.current?.stage === 'handoff') return;
        cupRef.current = newestCup(cupRef.current, loadBoothCup(store));
        const cup = acceptCupLaunch(cupRef.current, msg, Date.now());
        if (!cup) return;
        const { p1Tag, p2Tag } = cup.matches[msg.matchId];
        if (!p1Tag || !p2Tag) return;
        startDuel(p1Tag, p2Tag, cup);
        syncCup(cup);
        publish(true);
        return;
      }
      for (const action of kioskActions(msg, screenRef.current, configRef.current)) {
        if (action.do === 'apply') applyConfig(action.config);
        else if (action.do === 'defer') pendingRef.current = action.config;
        else if (action.do === 'attract') {
          goAttract();
          setMode(homeModeFor(configRef.current));
          setGhostOn(true);
        } else if (action.do === 'startDuel') {
          if (cupDuelRevision.current === null || duelRef.current?.stage === 'decided') startDuel(action.p1Tag, action.p2Tag);
        } else if (action.do === 'clear') {
          clearPartition(store, action.partition);
          const partition = screenRef.current === 'attract'
            ? partitionFor(modeRef.current, daily, configRef.current)
            : runPartition(modeRef.current, daily, configRef.current, gameRef.current.config.seedLabel);
          showBoard(loadBoard(store, partition));
        } else publish(true);
      }
    });
    const bye = () => link.post({ type: 'BYE', from });
    window.addEventListener('pagehide', bye);
    // the game loop stops in a hidden window: say so at once, and keep saying the kiosk is there
    const shown = () => publish(true);
    document.addEventListener('visibilitychange', shown);
    const heartbeat = window.setInterval(() => publish(true), HEARTBEAT_MS);
    publishRef.current = publish;
    publish(true);
    return () => {
      publishRef.current = () => undefined;
      syncCupRef.current = () => undefined;
      window.clearInterval(heartbeat);
      window.removeEventListener('pagehide', bye);
      document.removeEventListener('visibilitychange', shown);
      off();
      bye();
      link.close();
    };
  }, [daily, store, applyConfig, goAttract, setMode, setGhostOn, showBoard, startDuel]);

  // --------------------------------------------------------------- main loop
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const renderer = new Renderer(canvas);
    renderer.setAccessibility(a11yRef.current);
    const motion = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const syncMotion = () => renderer.setReducedMotionPreference(!!motion?.matches);
    syncMotion();
    motion?.addEventListener?.('change', syncMotion);
    const silenceHidden = () => {
      if (document.hidden) {
        audioRef.current.silence();
        if (screenRef.current === 'playing') {
          input.current.keys.clear();
          input.current.fireMouse = false;
          pads.current = idlePads();
          setPaused('focus');
        }
      }
    };
    document.addEventListener('visibilitychange', silenceHidden);
    rendererRef.current = renderer;
    const ro = new ResizeObserver(() => renderer.resize());
    ro.observe(canvas);
    void document.fonts?.ready.then(() => renderer.resize(true));

    const readInput = (s: GameState, now: number): { frame: InputFrame; touched: TouchFrame | null } => {
      const inp = input.current;
      const k = inp.keys;
      const pad = padRef.current;
      let mx = (k.has('d') || k.has('ArrowRight') ? 1 : 0) - (k.has('a') || k.has('ArrowLeft') ? 1 : 0);
      let my = (k.has('s') || k.has('ArrowDown') ? 1 : 0) - (k.has('w') || k.has('ArrowUp') ? 1 : 0);
      if (mx || my) inp.lastMove = { x: mx, y: my };
      else if (pad.move.x || pad.move.y) {
        mx = pad.move.x;
        my = pad.move.y;
      } else if (touchOnRef.current) {
        mx = pads.current.move.x;
        my = pads.current.move.y;
      }
      const usePad = inp.lastDevice === 'pad';
      // a queued thumb action is always resolved, even if a mouse moved since
      const t = pads.current;
      const thumbs = touchOnRef.current && (inp.lastDevice === 'touch' || !!(t.shot || t.smoke || t.flash || t.fire));
      const touched = thumbs ? touchFrame(s, t, now, inp.touchDir) : null;
      let aim: Vec;
      if (touched) {
        aim = touched.aim;
        inp.touchPoint = aim;
        const dir = norm(sub(aim, s.player.pos));
        if (dir.x || dir.y) inp.touchDir = dir;
      } else if (usePad) {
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
        fire: k.has('j') || inp.fireMouse || pad.buttons.fire || !!touched?.fire,
        smoke: inp.smokeQueued || !!touched?.smoke,
        flash: inp.flashQueued || !!touched?.flash,
        // one-hand glide follows the cursor, or the finger held on the arena
        glide: glideRef.current && (touched ? pads.current.arena !== null : inp.cursorOn && !usePad),
      };
      inp.smokeQueued = false;
      inp.flashQueued = false;
      return { frame, touched };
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
      const polled = pollPad(padRef.current);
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
      // a thumb held perfectly still sends no events, but its player hasn't walked away
      const held = pads.current;
      if (held.fire || held.arena || held.move.x || held.move.y) lastActivity.current = now;
      const preScr = screenRef.current;
      // Match Report: Start rematches at once; A is also fire, so it waits out the buzzer
      const confirm =
        preScr === 'attract'
          ? pf.pressed.confirm
          : preScr === 'results' && (pf.menuPressed.start || (pf.pressed.confirm && now - resultsAt.current > 900));
      if (preScr === 'playing') {
        if (pf.pressed.smoke) input.current.smokeQueued = true;
        if (pf.pressed.flash) input.current.flashQueued = true;
      } else if (confirm) {
        startMatch();
        input.current.lastDevice = 'pad';
        // A doubles as fire: don't let the press that dropped in also loose a railshot
        padRef.current = { ...pf, buttons: { ...pf.buttons, fire: false } };
      } else if (preScr === 'results') {
        const move = DIAL_MOVES.find((m) => pf.menuPressed[m]);
        if (move) dial(move);
        else if (pf.menuPressed.lock) saveTag();
      }
      const scr = screenRef.current;
      const isPaused = scr === 'playing' && pausedRef.current !== null;
      const events: GameEvent[] = [];
      let steps = 0;
      if (isPaused) {
        acc = 0;
      }
      while (!isPaused && acc >= DT && steps < 6) {
        acc -= DT;
        steps += 1;
        if (scr === 'results') continue;
        const s = gameRef.current;
        if (scr === 'attract') step(s, botInput(s));
        else {
          const { frame, touched } = readInput(s, now);
          step(s, frame);
          if (touched) spendTouch(pads.current, touched, s.events.some((ev) => ev.type === 'shot'), DT);
        }
        for (const ev of s.events) events.push(ev);
        recordFeed(feedRef.current, s.events, s.t);
        if (s.phase === 'over') {
          if (scr === 'attract') {
            gameRef.current = attractGame(daily.seed);
            renderer.clearFx();
          } else {
            const curDuel = duelRef.current;
            if (curDuel?.stage === 'p1_live') setDuel(finishP1(curDuel, s));
            else if (curDuel?.stage === 'p2_live') {
              const decided = finishP2(curDuel, s);
              setDuel(decided);
              if (cupDuelRevision.current !== null) {
                cupRef.current = newestCup(cupRef.current, loadBoothCup(store));
                const cup = settleCupDuel(cupRef.current, cupDuelRevision.current, toDuelBroadcast(decided), Date.now());
                if (cup) syncCupRef.current(cup);
              }
            }
            setResult(s.result);
            resultsAt.current = performance.now();
            lastActivity.current = performance.now();
            showBoard(loadBoard(store, runPartition(modeRef.current, daily, configRef.current, s.config.seedLabel)));
            setScreen('results');
          }
          break;
        }
      }
      if (steps >= 6) acc = 0;
      renderer.consume(events);
      const audio = audioRef.current;
      const game = gameRef.current;
      const audible = scr === 'playing' && !document.hidden && !isPaused;
      audio.setTension(audible && game.phase === 'playing' ? game.act : null, game.t);
      if (audible) {
        for (const ev of events) audio.playEvent(ev);
        const target =
          duelRef.current?.stage === 'p2_live' && duelRef.current.p1 && duelRef.current.p1.score > 0
            ? duelRef.current.p1.score
            : (boardRef.current[0]?.score ?? 0);
        if (target > 0 && game.score > target && crownPlayedRef.current !== game) {
          crownPlayedRef.current = game;
          audio.crown();
        }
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
            : input.current.lastDevice === 'touch' && touchOnRef.current
              ? input.current.touchPoint
              : input.current.cursorOn
                ? input.current.mouse
                : null,
        frameDt,
        ghost: ghostOnRef.current ? ghostRef.current : null,
      });
      frames += 1;
      const duelLabel = duelRef.current?.stage === 'p2_live' || duelRef.current?.stage === 'decided' ? duelRef.current.p1Tag : '#1';
      if (frames % 3 === 0) setHud(snapshot(gameRef.current, ghostRef.current, duelLabel));
      publishRef.current();
      if (kioskRef.current && scr !== 'attract') {
        const idle = now - lastActivity.current;
        if (frames % 15 === 0) setIdleLeft(Math.max(0, Math.ceil((IDLE_MS - idle) / 1000)));
        if (idle > IDLE_MS) {
          goAttract();
          // the next passer-by gets the cabinet's own seed and the ghost, whatever the last player picked
          setMode(homeModeFor(configRef.current));
          setGhostOn(true);
        }
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      ro.disconnect();
      motion?.removeEventListener?.('change', syncMotion);
      document.removeEventListener('visibilitychange', silenceHidden);
      audioRef.current.silence();
      rendererRef.current = null;
    };
  }, [daily, store, goAttract, setMode, setScreen, setDuel, startMatch, saveTag, dial, setGhostOn, showBoard, setPaused]);

  // ---------------------------------------------------------------- keyboard
  useEffect(() => {
    const isActionControl = (target: EventTarget | null) =>
      target instanceof HTMLElement && target.matches('.booth-suite :is(button, a), .clutch-strip button');
    const onDown = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      lastActivity.current = performance.now();
      audioRef.current.unlock();
      const scr = screenRef.current;
      if (e.defaultPrevented || key === 'Tab' || ((key === ' ' || key === 'Enter') && isActionControl(e.target))) return;
      if (key === ' ' || key === 'Enter' || key.startsWith('Arrow')) e.preventDefault();
      // Keep gameplay shortcuts from activating a focused dock button.
      const focused = document.activeElement;
      if (focused instanceof HTMLButtonElement || focused instanceof HTMLAnchorElement) focused.blur();
      if (scr === 'results') {
        const { tag, armed } = entryRef.current;
        const locked = savedRef.current !== null || isBotRun(gameRef.current);
        const action = resultsKey(e, { tag, armed, locked }, performance.now() - resultsAt.current > 900);
        if (action.type === 'rematch') startMatch();
        else if (action.type === 'type') setEntry({ tag: tag + action.char, cursor: tag.length + 1, dialled: false });
        else if (action.type === 'erase') setEntry({ tag: tag.slice(0, -1), cursor: tag.length - 1, dialled: false });
        else if (action.type === 'attract') goAttract();
        else if (action.type === 'enter') {
          if (tag.length === 3) saveTag();
          else setEntry({ armed: true });
        }
        return;
      }
      if (e.repeat && scr !== 'playing') return;
      if (key === 'k') return setKiosk(!kioskRef.current);
      if (key === 'f') return toggleFullscreen();
      if (key === 'm') return toggleSfx();
      if (key === 'g') return setGlide(!glideRef.current);
      if (key === 'c') return toggleA11y();
      if (scr === 'attract') {
        if (key === 'n') setMode(modeRef.current === 'open' ? homeModeFor(configRef.current) : 'open');
        else if (attractKeyStarts(e)) startMatch();
        return;
      }
      // playing
      if (pausedRef.current !== null) {
        if (key === 'Escape') return goAttract();
        if (key === 'Shift' || key === 'Control' || key === 'Alt' || key === 'Meta') return;
        setPaused(null);
        return;
      }
      if (key === 'Escape') return goAttract();
      if (key === 'p' && !e.repeat) {
        audioRef.current.silence();
        input.current.keys.clear();
        input.current.fireMouse = false;
        pads.current = idlePads();
        setPaused('manual');
        return;
      }
      if (key === 'h') return e.repeat ? undefined : toggleGhost();
      // !repeat: a key still held from the drop-in must not throw an ability
      if (!e.repeat && (key === 'q' || key === ' ')) input.current.smokeQueued = true;
      else if (!e.repeat && (key === 'e' || key === 'Shift')) input.current.flashQueued = true;
      else input.current.keys.add(key);
    };
    const onUp = (e: KeyboardEvent) => {
      const key = e.key.length === 1 ? e.key.toLowerCase() : e.key;
      if (key === ' ' && !isActionControl(e.target)) e.preventDefault();
      input.current.keys.delete(key);
    };
    const onBlur = () => {
      input.current.keys.clear();
      input.current.fireMouse = false;
      pads.current = idlePads();
      if (screenRef.current === 'playing') {
        audioRef.current.silence();
        setPaused('focus');
      }
    };
    window.addEventListener('keydown', onDown);
    window.addEventListener('keyup', onUp);
    window.addEventListener('blur', onBlur);
    return () => {
      window.removeEventListener('keydown', onDown);
      window.removeEventListener('keyup', onUp);
      window.removeEventListener('blur', onBlur);
    };
  }, [goAttract, saveTag, setEntry, setGlide, setKiosk, setMode, startMatch, toggleA11y, toggleFullscreen, toggleGhost, toggleSfx, setPaused]);

  // ----------------------------------------------------------------- pointer
  /** A finger (or pen) while the thumb deck is up: it aims and fires instead of steering the cursor. */
  const isThumb = (e: RPointerEvent) => touchOnRef.current && e.pointerType !== 'mouse';

  /** World point under a client point, with the thumb-sized snap radius in world units. */
  const arenaPoint = (clientX: number, clientY: number) => {
    const r = rendererRef.current!;
    const at = r.toWorld(clientX, clientY);
    return { at, snap: r.toWorld(clientX + SNAP_PX, clientY).x - at.x };
  };

  const onThumb = () => {
    audioRef.current.unlock();
    lastActivity.current = performance.now();
    input.current.lastDevice = 'touch';
  };

  /** One railshot at the tapped spot, snapped to a hostile under the finger. */
  const onArenaTap = (clientX: number, clientY: number) => {
    onThumb();
    pads.current.shot = { intent: { kind: 'point', ...arenaPoint(clientX, clientY) }, ttl: SHOT_BUFFER };
  };

  const onPointerMove = (e: RPointerEvent) => {
    const r = rendererRef.current;
    if (!r) return;
    if (isThumb(e)) {
      lastActivity.current = performance.now();
      if (pads.current.arena?.id === e.pointerId) pads.current.arena = { id: e.pointerId, ...arenaPoint(e.clientX, e.clientY) };
      return;
    }
    input.current.mouse = r.toWorld(e.clientX, e.clientY);
    input.current.cursorOn = true;
    input.current.lastDevice = 'mouse';
    lastActivity.current = performance.now();
  };
  const onPointerDown = (e: RPointerEvent) => {
    audioRef.current.unlock();
    lastActivity.current = performance.now();
    const thumb = isThumb(e);
    if (!thumb) onPointerMove(e);
    const scr = screenRef.current;
    if (scr === 'attract') {
      startMatch();
      return;
    }
    if (scr !== 'playing') return;
    if (thumb) {
      onArenaTap(e.clientX, e.clientY);
      pads.current.arena = { id: e.pointerId, ...arenaPoint(e.clientX, e.clientY) };
    } else if (e.button === 2) input.current.smokeQueued = true;
    else if (e.button === 0) input.current.fireMouse = true;
    (e.target as Element).setPointerCapture?.(e.pointerId);
  };
  const liftArena = (e: RPointerEvent) => {
    if (pads.current.arena?.id === e.pointerId) pads.current.arena = null;
  };
  const onPointerUp = (e: RPointerEvent) => {
    audioRef.current.unlock(); // touch grants user activation on release
    if (isThumb(e)) return liftArena(e);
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
    if (isThumb(e)) {
      onThumb();
      pads.current[which] = true;
    } else if (which === 'smoke') input.current.smokeQueued = true;
    else input.current.flashQueued = true;
  };

  // ------------------------------------------------------------------ render
  const attract = screen === 'attract';
  const clutch = hud.remaining <= 10 && screen === 'playing';
  const seedText = attract ? 'AUTOPILOT DEMO' : gameRef.current.config.seedLabel;
  const seedKind = attract
    ? 'ATTRACT'
    : duel
      ? duel.stage === 'p1_live' || duel.stage === 'handoff'
        ? `DUEL · ${duel.p1Tag}`
        : `DUEL · ${duel.p2Tag}`
      : MODE_NAMES[gameRef.current.config.mode];
  const verdict = duel ? duelVerdict(duel) : null;
  const homeMode = homeModeFor(config);
  const homeLabel = config.seed ?? daily.label;
  const smokeReady = hud.smokeCd <= 0;
  const flashReady = hud.flashCd <= 0;
  /** The report shows an autopilot run: no initials, no LOCK, no rank. */
  const preview = screen === 'results' && isBotRun(gameRef.current);
  const projected = result ? runPosition(store, partition, gameRef.current) : 0;
  const ladderSub = `${config.event} · ${mode === 'open' ? 'OPEN PLAY' : homeLabel}`;
  const tag = entry.tag;
  const tagHint =
    saved !== null
      ? saved
        ? `LOCKED AT #${saved}`
        : 'SAVED · OUTSIDE THE TOP 5'
      : touchOn
        ? tag.length === 3
          ? 'TAP LOCK TO SAVE'
          : 'DIAL WITH THE ARROWS'
        : tag || entry.armed
          ? padOn
            ? 'ENTER OR X TO LOCK'
            : 'ENTER TO LOCK'
          : padOn
            ? 'TYPE, OR DIAL ON THE D-PAD'
            : 'TYPE OR TAP · STARTING WITH R? ENTER';
  const boothBest = board[0]?.score ?? 0;
  const pace = paceTarget(hud.score, boothBest);
  const paceHot = screen === 'playing' && hud.remaining <= 15;
  const racing = hud.split.status !== 'no-trace';

  return (
    <div className={`cab ${kiosk ? 'is-kiosk' : ''} ${clutch ? 'is-clutch' : ''} ${a11y ? 'is-a11y' : ''} ${touchOn ? 'is-touch' : ''}`}>
      <header className="bar">
        <div className="cell brand">
          <Mark />
          <div className="brand-t">
            <b>SKYLINE 9</b>
            <span>RELAY OVERRIDE</span>
          </div>
        </div>
        <div className={`cell kv seed ${seedText.length > 14 ? 'long' : ''}`}>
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
        {preview ? (
          <div className="cell kv pace">
            <span className="k">AUTOPILOT</span>
            <span className="v">PREVIEW RUN</span>
          </div>
        ) : racing && hud.drone && !hud.over ? (
          // while the #1 ghost is flying, its split cell is also its switch
          <button
            type="button"
            className={`cell kv pace split holo ${hud.split.status} ${ghostOn ? '' : 'holo-off'}`}
            onClick={toggleGhost}
            aria-pressed={ghostOn}
            aria-label={`Ghost drone of ${hud.rival}`}
            title="Show or hide the ghost drone (H)"
          >
            <span className="k">
              {ghostOn ? 'GHOST SPLIT' : 'DRONE OFF'} · {hud.rival} <kbd>H</kbd>
            </span>
            <span className="v">{hud.split.text}</span>
          </button>
        ) : racing ? (
          <div className={`cell kv pace split ${hud.split.status}`} aria-live="off">
            <span className="k">
              {hud.over ? 'FINAL' : 'GHOST'} SPLIT · {hud.rival}
            </span>
            <span className="v">{hud.split.text}</span>
          </div>
        ) : (
          <div className={`cell kv pace ${pace.onTop ? 'top' : ''} ${paceHot ? 'hot' : ''}`} aria-live="off">
            <span className="k">{pace.onTop ? 'RANK PACE' : `RANK PACE · TO GO ${formatPoints(pace.toGo)}`}</span>
            <span className="v">{pace.label}</span>
          </div>
        )}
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
        {touchOn && (
          <div className="cell tools" role="group" aria-label="Sound and display">
            <button onClick={toggleSfx} aria-label="Sound" aria-pressed={sfx}>
              {sfx ? <Volume2 size={15} /> : <VolumeX size={15} />}
            </button>
            <button onClick={() => setGlide(!glide)} aria-label="One-hand glide" aria-pressed={glide}>
              <Hand size={15} />
            </button>
            <button onClick={toggleA11y} aria-label="Accessibility mode" aria-pressed={a11y}>
              A11Y
            </button>
            {document.fullscreenEnabled && (
              <button onClick={toggleFullscreen} aria-label="Fullscreen">
                <Maximize size={15} />
              </button>
            )}
          </div>
        )}
      </header>

      <main
        className={`stage ${screen === 'playing' ? 'live' : ''}`}
        ref={stageRef}
        onPointerMove={onPointerMove}
        onPointerDown={onPointerDown}
        onPointerUp={onPointerUp}
        onPointerCancel={liftArena}
        onPointerLeave={onPointerLeave}
        onContextMenu={(e) => e.preventDefault()}
      >
        <canvas ref={canvasRef} className="view" />

        {screen === 'playing' && pausedReason !== null && (
          <div
            className="pause-scrim"
            role="dialog"
            aria-modal="true"
            aria-label="Match paused"
            onPointerDown={(e) => {
              e.stopPropagation();
              lastActivity.current = performance.now();
              setPaused(null);
            }}
          >
            <div className="pause-card">
              <div className="pause-k">
                {pausedReason === 'focus' ? 'BOOTH FOCUS SAFETY // AUTO-PAUSED' : 'MATCH PAUSED'}
              </div>
              <div className="pause-h">CLOCK FROZEN · {hud.remaining.toFixed(1)} SEC LEFT</div>
              <div className="pause-cta">CLICK ARENA OR PRESS ANY KEY TO RESUME</div>
              <div className="pause-sub">
                <kbd>P</kbd> PAUSE / RESUME · <kbd>ESC</kbd> RETURN TO ATTRACT
              </div>
            </div>
          </div>
        )}

        {touchOn && screen === 'playing' && <TouchDeck pads={pads} hud={hud} onThumb={onThumb} onArenaTap={onArenaTap} />}

        {attract && !boothMode && (
          <div className="attract">
            <div className="rec">
              <i /> DEMO BOT // LIVE FEED
            </div>
            <section className="title">
              <div className="eyebrow">CLOUD9 BOOTH ARCADE · {config.event}</div>
              <h1>SKYLINE 9</h1>
              <h2>
                <span>//</span> RELAY OVERRIDE
              </h2>
              <p className="pitch">
                Hold three Sky-Relay beacons for <b>60.0 seconds</b>. Smoke the sniper locks. Flash the shields. Chain the combo.
              </p>
              <div className="cta">
                <span className="blink">▶</span> {touchOn ? 'TAP TO DROP IN' : 'PRESS ANY KEY OR GAMEPAD START'}
              </div>
              <div className="modes" onPointerDown={(e) => e.stopPropagation()}>
                <button className={mode === homeMode ? 'sel' : ''} onClick={() => setMode(homeMode)}>
                  <span className="k">{MODE_NAMES[homeMode]}</span>
                  <span className="v">{homeLabel}</span>
                </button>
                <button className={mode === 'open' ? 'sel' : ''} onClick={() => setMode('open')}>
                  <span className="k">OPEN PLAY</span>
                  <span className="v">RANDOM WAVES</span>
                </button>
                {!touchOn && (
                  <span className="hint">
                    <kbd>N</kbd> SWITCH
                  </span>
                )}
                <button className={`boothlink ${copied?.what === 'booth' && copied.ok ? 'done' : ''}`} onClick={copyBoothLink} title="Copy a ?booth=1 link for another cabinet">
                  <span className="k">{copied?.what === 'booth' ? (copied.ok ? 'COPIED' : 'COPY FAILED') : 'COPY LINK'}</span>
                  <span className="v">BOOTH MODE</span>
                </button>
              </div>
              {copied?.what === 'booth' && !copied.ok && (
                <div className="link-out" onPointerDown={(e) => e.stopPropagation()}>
                  <span>{copied.text}</span>
                </div>
              )}
              {touchOn ? (
                <TouchKit />
              ) : (
                <div className="kit" role="group" aria-label="Controls and gamepad ready">
                  <div className="kit-h">CONTROLS &amp; GAMEPAD READY</div>
                  <ul>
                    <li>
                      <span className="keys">
                        <kbd>W</kbd>
                        <kbd>A</kbd>
                        <kbd>S</kbd>
                        <kbd>D</kbd>
                      </span>
                      <b>MOVE</b>
                    </li>
                    <li>
                      <span className="keys">
                        <kbd>LMB</kbd>
                      </span>
                      <b>RAILSHOT</b>
                    </li>
                    <li>
                      <span className="keys">
                        <kbd>SPACE</kbd>
                        <i>/</i>
                        <kbd>LB</kbd>
                      </span>
                      <b>SMOKE VEIL</b>
                    </li>
                    <li>
                      <span className="keys">
                        <kbd>E</kbd>
                        <i>/</i>
                        <kbd>RB</kbd>
                      </span>
                      <b>FLASH</b>
                    </li>
                    <li className={padOn ? 'live' : ''}>
                      <span className="keys">
                        <Gamepad2 size={18} aria-hidden />
                        <kbd>GAMEPAD</kbd>
                      </span>
                      <b>{padOn ? 'CONNECTED' : 'PLUG & PLAY'}</b>
                    </li>
                  </ul>
                  <div className="kit-f">STICKS MOVE / AIM · RT FIRE · ALSO RMB/Q SMOKE · SHIFT FLASH · J FIRE · G GLIDE</div>
                </div>
              )}
            </section>
            <aside className="side" onPointerDown={(e) => e.stopPropagation()}>
              <Ladder entries={board} status="LOCAL RUNS" sub={ladderSub} />
              <div className="legend">
                <div className="legend-h">HOSTILE SIGNATURES</div>
                <ul>
                  <li>
                    <Glyph kind="rusher" bold={a11y} />
                    <b>RUSHER</b>
                    <span>flanks the nearest relay</span>
                  </li>
                  <li>
                    <Glyph kind="sniper" bold={a11y} />
                    <b>SIGHTLINE SNIPER</b>
                    <span>1.3s laser lock · smoke it</span>
                  </li>
                  <li>
                    <Glyph kind="jammer" bold={a11y} />
                    <b>EMP JAMMER</b>
                    <span>drains relays · flash cuts it</span>
                  </li>
                  <li>
                    <Glyph kind="breacher" bold={a11y} />
                    <b>SHIELD BREACHER</b>
                    <span>flank it or flash for 2× crit</span>
                  </li>
                  <li>
                    <Glyph kind="core" bold={a11y} />
                    <b>OVERCLOCK CORE</b>
                    <span>+500 · cooldown reset · overdrive</span>
                  </li>
                </ul>
              </div>
            </aside>
            <div className="booth-tab">
              <BoothSuite pageUrl={window.location.href} config={config} onDuel={() => startDuel()} />
            </div>
          </div>
        )}

        {attract && boothMode && (
          <div className="attract booth">
            <div className="rec">
              <i /> AUTOPILOT // LIVE FEED
            </div>
            <header className="booth-title">
              <div className="eyebrow">CLOUD9 BOOTH ARCADE · {config.event}</div>
              <h1>SKYLINE 9</h1>
              <h2>
                <span>//</span> RELAY OVERRIDE
              </h2>
            </header>
            <aside className="booth-ladder">
              <Ladder entries={board} status="LOCAL RUNS" sub={ladderSub} />
            </aside>
            <div className="booth-prompt">
              <div className="cta">
                <span className="blink">▶</span> {touchOn ? 'TAP TO DROP IN' : 'PRESS ANY KEY OR GAMEPAD START'}
              </div>
              <div className="booth-brief">
                {touchOn
                  ? 'HOLD 3 RELAYS FOR 60s · LEFT THUMB MOVE · FIRE · SMOKE · FLASH'
                  : 'HOLD 3 RELAYS FOR 60s · WASD MOVE · LMB RAILSHOT · SPACE SMOKE · E FLASH'}
              </div>
              <BoothSuite pageUrl={window.location.href} config={config} onDuel={() => startDuel()} />
            </div>
          </div>
        )}

        {screen === 'results' && result && (
          <div
            className={`results ${settling ? 'settling' : ''}`}
            onPointerDown={(e) => {
              e.stopPropagation();
              // a touch tap sends no pointermove, so count it against the kiosk idle timer here
              lastActivity.current = performance.now();
            }}
          >
            <div className="card">
              <div className="card-h">
                <span>{duel ? '2P BOOTH DUEL' : 'MATCH REPORT'}</span>
                <span className="dim">
                  {MODE_NAMES[result.mode]} {result.seedLabel}
                </span>
                <BoothSuite pageUrl={window.location.href} config={config} compact onDuel={duel ? undefined : () => startDuel()} />
                <span className={`verdict ${result.survived ? 'ok' : 'bad'}`}>
                  {result.survived ? (result.perfectHold ? 'ZERO-BREACH PERFECT HOLD' : 'CLUTCH SURVIVED') : 'RELAY NETWORK OVERRUN'}
                </span>
              </div>
              {duel?.stage === 'handoff' && duel.p1 && (
                <div className="duel-banner handoff" role="status">
                  <span className="db-k">DUEL HANDOFF · SAME SEED</span>
                  <b>
                    {duel.p1Tag} SET {formatScore(duel.p1.score)} ({duel.p1.rank})
                  </b>
                  <span>PASS CONTROLS TO {duel.p2Tag} · RACE {duel.p1Tag}’S 10 HZ GHOST LIVE</span>
                </div>
              )}
              {duel?.stage === 'decided' && duel.p1 && duel.p2 && verdict && (
                <div className={`duel-banner decided ${verdict.winner}`} role="status">
                  <span className="db-k">2P DUEL VERDICT</span>
                  <b>{verdict.headline}</b>
                  <span>
                    {duel.p1Tag} {formatScore(duel.p1.score)} ({duel.p1.rank}) vs {duel.p2Tag} {formatScore(duel.p2.score)} ({duel.p2.rank}) · {verdict.detail}
                  </span>
                </div>
              )}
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
                  <div className="stat-grid">
                    {debriefStats(result).map((s) => {
                      const meter = s.meter;
                      return (
                        <div key={s.label} className="stat">
                          <span className="k">{s.label}</span>
                          <span className={`v tone-${s.tone}`}>{s.value}</span>
                          {meter?.kind === 'segments' && (
                            <span className={`stat-segs tone-${s.tone}`} aria-hidden="true">
                              {Array.from({ length: meter.total }, (_, idx) => (
                                <i key={idx} className={idx < meter.filled ? 'on' : ''} />
                              ))}
                            </span>
                          )}
                          {meter?.kind === 'bar' && (
                            <span className={`stat-bar tone-${s.tone}`} aria-hidden="true">
                              <i style={{ width: `${Math.round(meter.frac * 100)}%` }} />
                            </span>
                          )}
                        </div>
                      );
                    })}
                  </div>
                  <ScanTile link={scanUrl(window.location.href, replayCode(), linkEventFor(config.event))} code={replayCode()} />
                </div>
                <div className="col-board">
                  <Ladder
                    entries={board}
                    pending={saved === null && projected ? { position: projected, tag: `${tag}___`.slice(0, 3), score: result.score, rank: result.rank } : undefined}
                    highlight={saved === null ? projected : saved}
                    status={preview ? 'NOT RANKED' : saved ? `YOU ARE #${saved}` : saved === null && projected ? `PROJECTED #${projected}` : 'OUTSIDE TOP 5'}
                    sub={ladderSub}
                  />
                  {preview ? (
                    <div className="tagentry">
                      <p className="preview-note">PREVIEW RUN · NOT SAVED TO EVENT LADDER</p>
                      <span className="hint">THE AUTOPILOT PLAYED THIS RUN</span>
                    </div>
                  ) : (
                    <div className="tagentry">
                      <span className="k">PILOT INITIALS</span>
                      <div className="tagrow">
                        <div className="slots">
                          {[0, 1, 2].map((i) => {
                            const slot = (
                              <button
                                key={i}
                                className={`slot ${i === (entry.dialled ? entry.cursor : tag.length) && saved === null ? 'cur' : ''}`}
                                onClick={() => dial('up', i)}
                                disabled={saved !== null}
                                aria-label={`Initial ${i + 1}: ${tag[i] ?? 'empty'}. Press for the next character`}
                              >
                                {tag[i] ?? ''}
                              </button>
                            );
                            // a thumb can't type: steppers dial both ways without a keyboard
                            return touchOn ? (
                              <div key={i} className="stepper">
                                <button className="step" onClick={() => dial('up', i)} disabled={saved !== null} aria-label={`Initial ${i + 1}: next character`}>
                                  <ChevronUp size={16} aria-hidden />
                                </button>
                                {slot}
                                <button className="step" onClick={() => dial('down', i)} disabled={saved !== null} aria-label={`Initial ${i + 1}: previous character`}>
                                  <ChevronDown size={16} aria-hidden />
                                </button>
                              </div>
                            ) : (
                              slot
                            );
                          })}
                        </div>
                        <button className="lock" onClick={saveTag} disabled={tag.length !== 3 || saved !== null}>
                          {saved === null ? 'LOCK' : 'LOCKED'} <kbd>ENTER</kbd>
                        </button>
                      </div>
                      <span className="hint" aria-live="polite">
                        {tagHint}
                      </span>
                    </div>
                  )}
                </div>
              </div>
              <Telemetry timeline={result.timeline} highlights={result.highlights} rival={ghostRef.current} touch={touchOn} />
              <div className="card-f">
                {/* floats over the report, so a blocked copy never pushes the card past the screen */}
                {copied && !copied.ok && copied.what !== 'booth' && (
                  <div className="idle link-out">
                    COPY BLOCKED · SELECT THE TEXT <span>{copied.text}</span>
                  </div>
                )}
                <span className="keys-hint">
                  <b>R</b> INSTANT REMATCH · <b>START</b> / <b>A</b> ON PAD · <b>ESC</b> ATTRACT
                </span>
                <div className="actions">
                  {touchOn && <button onClick={goAttract}>MENU</button>}
                  <button onClick={exportCard}>DOWNLOAD CARD (.PNG)</button>
                  <button className={`copy ${copied?.what === 'result' && copied.ok ? 'done' : ''}`} onClick={copyResult} title="Copy a text summary with the challenge link">
                    {copied?.what === 'result' && copied.ok && <Check size={13} aria-hidden />}
                    <span aria-live="polite">{copied?.what === 'result' ? (copied.ok ? 'COPIED' : 'COPY FAILED') : 'COPY RESULT'}</span>
                  </button>
                  <button className={`share ${copied?.what === 'link' && copied.ok ? 'done' : ''}`} onClick={copyChallenge} title="Copy a link that replays these waves">
                    {copied?.what === 'link' && copied.ok && <Check size={13} aria-hidden />}
                    <span aria-live="polite">{copied?.what === 'link' ? (copied.ok ? 'COPIED' : 'COPY FAILED') : 'COPY CHALLENGE LINK'}</span>
                  </button>
                  {duel && (
                    <button onClick={goAttract} title="Exit 2-Player Booth Duel">
                      EXIT DUEL
                    </button>
                  )}
                  <button className="primary" onClick={startMatch}>
                    {duel?.stage === 'handoff'
                      ? `LAUNCH ${duel.p2Tag} VS ${duel.p1Tag} GHOST`
                      : duel?.stage === 'decided'
                        ? 'NEW 2P DUEL'
                        : 'REMATCH'}{' '}
                    <kbd>R</kbd>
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
        </div>
        <button
          className={`slot-a ${smokeReady ? 'ready' : ''} ${hud.lockOnYou > 0 ? 'alert' : ''}`}
          onPointerDown={queueAbility('smoke')}
        >
          <Ring frac={1 - hud.smokeCd / TUNING.smokeCooldown} tone={hud.lockOnYou > 0 ? 'crimson' : 'mint'} />
          <span className="an w-smoke">{hud.lockOnYou > 0 ? 'LOCKED · SMOKE' : 'SMOKE VEIL'}</span>
          <span className="cd">{smokeReady ? 'RDY' : hud.smokeCd.toFixed(1)}</span>
          <kbd>SPC</kbd>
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
        <button className={`tog ${a11y ? 'on' : ''}`} onClick={toggleA11y} title="Accessibility: colorblind palette + reduced motion (C)" aria-pressed={a11y}>
          <span>A11Y</span>
          <kbd>C</kbd>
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
        <div className="dev">v3.12</div>
      </footer>
    </div>
  );
}
