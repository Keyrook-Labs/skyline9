/**
 * The mobile thumb deck: a floating movement stick on the left, FIRE, SMOKE and
 * FLASH on the right. It only turns pointer events into `TouchPads`; the math
 * lives in game/touch.ts and the App builds the InputFrame.
 */
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
  type PointerEvent as RPointerEvent,
  type ReactNode,
  type RefObject,
} from 'react';
import { TUNING } from './game/engine';
import {
  HOLD_MS,
  SHOT_BUFFER,
  STICK_RADIUS,
  idlePads,
  isTap,
  pressDown,
  pressMove,
  stickVector,
  stickZone,
  trailBase,
  type Press,
  type TouchPads,
} from './game/touch';
import type { Vec } from './game/types';

export interface DeckHud {
  smokeCd: number;
  flashCd: number;
  overdrive: number;
  suppressed: boolean;
  pierce: boolean;
  lockOnYou: number;
}

interface Props {
  pads: RefObject<TouchPads>;
  hud: DeckHud;
  /** Any thumb down or up: audio unlock, idle timer, and the thumbs take the aim. */
  onThumb: () => void;
  /** A quick tap in the stick zone is a tap on the arena under it. */
  onArenaTap: (clientX: number, clientY: number) => void;
}

const point = (e: RPointerEvent): Vec => ({ x: e.clientX, y: e.clientY });

/** The stage behind the deck must never read a pad's events as a cursor or an arena finger. */
const stop = (e: RPointerEvent) => e.stopPropagation();
/** A mouse merely hovering over a pad (`?touch=1` on a desktop) still moves the reticle. */
const stopDrag = (e: RPointerEvent) => {
  if (e.pointerType !== 'mouse' || e.buttons) e.stopPropagation();
};

/** Keep the pointer on this pad, even when the thumb slides off it. */
function claim(e: RPointerEvent): void {
  e.preventDefault();
  try {
    e.currentTarget.setPointerCapture(e.pointerId);
  } catch {
    /* the pointer already lifted */
  }
}

const OCTAGON = (r: number): string =>
  Array.from({ length: 8 }, (_, i) => {
    const a = Math.PI / 8 + (i * Math.PI) / 4;
    return `${(Math.cos(a) * r).toFixed(1)},${(Math.sin(a) * r).toFixed(1)}`;
  }).join(' ');

/** Thumb button face: a well, a cooldown sweep ring and the label. `frac` is the recharge, 0..1. */
function Face({ frac, knob, children }: { frac: number; knob?: Vec | null; children: ReactNode }) {
  const f = Math.max(0, Math.min(1, frac));
  const c = 2 * Math.PI * 29;
  return (
    <>
      <svg viewBox="0 0 64 64" aria-hidden>
        <circle cx="32" cy="32" r="31" className="t-well" />
        <circle cx="32" cy="32" r="14" className="t-pie" strokeDasharray={`${2 * Math.PI * 14 * f} ${2 * Math.PI * 14}`} transform="rotate(-90 32 32)" />
        <circle cx="32" cy="32" r="29" className="t-track" />
        <circle cx="32" cy="32" r="29" className="t-arc" strokeDasharray={`${c * f} ${c}`} transform="rotate(-90 32 32)" />
        {knob && <circle cx={32 + knob.x} cy={32 + knob.y} r="9" className="t-knob" />}
      </svg>
      {children}
    </>
  );
}

export default function TouchDeck({ pads, hud, onThumb, onArenaTap }: Props) {
  const stick = useRef<{ press: Press; base: Vec; origin: Vec } | null>(null);
  /** Stick base and thumb relative to the zone; null rests the stick at home. */
  const [shown, setShown] = useState<{ base: Vec; thumb: Vec } | null>(null);
  /** FIRE drag offset in the button's 64-unit box. */
  const [knob, setKnob] = useState<Vec | null>(null);
  const deck = useRef<HTMLDivElement>(null);
  const [zone, setZone] = useState<{ width: number; height: number } | null>(null);

  // the deck covers the stage, so its box is the arena's: size the landscape stick zone from it
  useLayoutEffect(() => {
    const el = deck.current;
    if (!el) return;
    const fit = () => setZone(stickZone(el.clientWidth, el.clientHeight));
    fit();
    const ro = new ResizeObserver(fit);
    ro.observe(el);
    return () => ro.disconnect();
  }, []);

  useEffect(
    () => () => {
      pads.current = idlePads();
    },
    [pads],
  );

  const show = (at: Vec) => {
    const s = stick.current;
    if (s) setShown({ base: { x: s.base.x - s.origin.x, y: s.base.y - s.origin.y }, thumb: { x: at.x - s.origin.x, y: at.y - s.origin.y } });
  };

  const stickDown = (e: RPointerEvent) => {
    claim(e);
    if (stick.current) return;
    const box = e.currentTarget.getBoundingClientRect();
    const at = point(e);
    stick.current = { press: pressDown(e.pointerId, at, performance.now()), base: at, origin: { x: box.left, y: box.top } };
    show(at);
    onThumb();
  };
  const stickMove = (e: RPointerEvent) => {
    const s = stick.current;
    if (!s || s.press.id !== e.pointerId) return;
    const at = point(e);
    s.press = pressMove(s.press, at);
    s.base = trailBase(s.base, at);
    pads.current.move = stickVector(s.base, at);
    show(at);
  };
  const stickUp = (e: RPointerEvent) => {
    const s = stick.current;
    if (!s || s.press.id !== e.pointerId) return;
    if (e.type === 'pointerup' && isTap(s.press, performance.now())) onArenaTap(e.clientX, e.clientY);
    stick.current = null;
    pads.current.move = { x: 0, y: 0 };
    setShown(null);
    onThumb();
  };

  const fireDown = (e: RPointerEvent) => {
    claim(e);
    if (pads.current.fire) return;
    pads.current.fire = pressDown(e.pointerId, point(e), performance.now());
    onThumb();
  };
  const fireMove = (e: RPointerEvent) => {
    const press = pads.current.fire;
    if (!press || press.id !== e.pointerId) return;
    const next = pressMove(press, point(e));
    pads.current.fire = next;
    if (!next.dragged) return;
    const dx = next.at.x - next.start.x;
    const dy = next.at.y - next.start.y;
    const k = Math.min(1, 36 / (Math.hypot(dx, dy) || 1));
    setKnob({ x: dx * k * 0.6, y: dy * k * 0.6 });
  };
  const fireUp = (e: RPointerEvent) => {
    const press = pads.current.fire;
    if (!press || press.id !== e.pointerId) return;
    // a quick tap owes one smart-aimed shot
    if (e.type === 'pointerup' && isTap(press, performance.now(), HOLD_MS)) pads.current.shot = { intent: { kind: 'smart' }, ttl: SHOT_BUFFER };
    pads.current.fire = null;
    setKnob(null);
    onThumb();
  };

  const ability = (which: 'smoke' | 'flash') => (e: RPointerEvent) => {
    claim(e);
    pads.current[which] = true;
    onThumb();
  };

  const locked = hud.lockOnYou > 0;
  const smokeReady = hud.smokeCd <= 0;
  const flashReady = hud.flashCd <= 0;
  const hot = hud.pierce || hud.overdrive > 0;
  const fireTone = hud.suppressed ? 'c-crimson' : hot ? 'c-amber' : 'c-blue';
  const travel = shown ? { x: shown.thumb.x - shown.base.x, y: shown.thumb.y - shown.base.y } : { x: 0, y: 0 };

  return (
    <div
      ref={deck}
      className="deck"
      style={zone ? ({ '--stick-w': `${zone.width}px`, '--stick-h': `${zone.height}px` } as CSSProperties) : undefined}
      onPointerDown={stop}
      onPointerMove={stopDrag}
      onPointerUp={stop}
      onPointerCancel={stop}
      onContextMenu={(e) => e.preventDefault()}
    >
      <div
        className="tz-move"
        onPointerDown={stickDown}
        onPointerMove={stickMove}
        onPointerUp={stickUp}
        onPointerCancel={stickUp}
        onLostPointerCapture={stickUp}
      >
        <svg
          className={`stick ${shown ? 'live' : 'rest'}`}
          style={shown ? { left: shown.base.x, top: shown.base.y } : undefined}
          viewBox={`${-STICK_RADIUS - 8} ${-STICK_RADIUS - 8} ${2 * STICK_RADIUS + 16} ${2 * STICK_RADIUS + 16}`}
          width={2 * STICK_RADIUS + 16}
          height={2 * STICK_RADIUS + 16}
          aria-hidden
        >
          <polygon points={OCTAGON(STICK_RADIUS + 4)} className="s-base" />
          <polygon points={OCTAGON(STICK_RADIUS - 16)} className="s-inner" />
          <path d="M-7 -40L0 -47L7 -40M-7 40L0 47L7 40M-40 -7L-47 0L-40 7M40 -7L47 0L40 7" className="s-chev" />
          <polygon points={OCTAGON(24)} className="s-knob" transform={`translate(${travel.x} ${travel.y})`} />
        </svg>
        {!shown && <span className="stick-tag">MOVE</span>}
      </div>

      <button
        className={`thumb fire ${fireTone} ${hud.suppressed ? '' : 'ready'}`}
        aria-label="Fire railshot: tap for smart aim, drag to aim"
        onPointerDown={fireDown}
        onPointerMove={fireMove}
        onPointerUp={fireUp}
        onPointerCancel={fireUp}
        onLostPointerCapture={fireUp}
      >
        <Face frac={1} knob={knob}>
          <span className="t-label">{hud.suppressed ? 'HIT' : 'FIRE'}</span>
          <span className="t-sub">{hud.suppressed ? 'SUPPRESSED' : hot ? 'PIERCE' : 'DRAG AIM'}</span>
        </Face>
      </button>
      <button className={`thumb smoke ${locked ? 'c-crimson alert' : 'c-mint'} ${smokeReady ? 'ready' : ''}`} aria-label="Smoke Veil" onPointerDown={ability('smoke')}>
        <Face frac={1 - hud.smokeCd / TUNING.smokeCooldown}>
          <span className="t-label">SMOKE</span>
          <span className="t-sub">{smokeReady ? (locked ? 'LOCKED' : 'RDY') : hud.smokeCd.toFixed(1)}</span>
        </Face>
      </button>
      <button className={`thumb flash c-blue ${flashReady ? 'ready' : ''}`} aria-label="Arc Flash" onPointerDown={ability('flash')}>
        <Face frac={1 - hud.flashCd / TUNING.flashCooldown}>
          <span className="t-label">FLASH</span>
          <span className="t-sub">{flashReady ? 'RDY' : hud.flashCd.toFixed(1)}</span>
        </Face>
      </button>
      <span className="rotate-hint">ROTATE FOR A BIGGER ARENA · TAP THE ARENA TO SHOOT</span>
    </div>
  );
}
