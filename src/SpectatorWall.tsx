/**
 * `?screen=spectator`: the overhead Crowd Broadcast Wall. It follows a player
 * kiosk in another window of this browser, and flies the autopilot demo while
 * there is none (`&demo=1` pins the demo). Built to be read from across a booth.
 */
import { useEffect, useMemo, useState } from 'react';
import './booth.css';
import Mark from './Mark';
import QrSvg from './QrSvg';
import { A11Y_STORAGE_KEY, loadA11y, saveA11y } from './game/a11y';
import { DEMO_WARM, advanceDemo, createDemo, demoSnapshot, type Demo } from './game/boothDemo';
import {
  NO_KIOSK,
  SNAPSHOT_MS,
  configFromSearch,
  configUrl,
  crownStatus,
  followKiosk,
  homeModeFor,
  kioskLive,
  linkEventFor,
  openBoothLink,
  partitionFor,
  relayTone,
  sameConfig,
  scoreCaption,
  screenUrl,
  splitBar,
  type BoothConfig,
  type BoothScreen,
  type BoothSnapshot,
} from './game/boothSync';
import { scanUrl } from './game/challenge';
import { ACT_NAMES, MATCH_SECONDS } from './game/engine';
import { BOARD_SIZE, browserStore, loadBoard } from './game/leaderboard';
import { ROMAN, formatScore, rankTone } from './game/matchCard';
import { dailySeed } from './game/prng';
import { QR_QUIET, fitQr } from './game/qr';

/** Side of the QR tile at the 1280×800 design size; it scales with the wall. */
const QR_BOX = 232;
/** Time for a kiosk to answer HELLO before the wall starts the demo. */
const TUNE_MS = 400;
/** A reloading kiosk is back within this, so its last frame holds instead of flashing the demo. */
const REJOIN_MS = 1500;
const FEED_LINES = 6;
const SCREEN_LABEL: Record<BoothScreen, string> = { attract: 'ATTRACT', playing: 'NOW PLAYING', results: 'MATCH REPORT' };

const params = new URLSearchParams(window.location.search);
const demoParam = params.get('demo');
const demoPinned = demoParam === '1' || demoParam === 'duel';
const demoMode: 'solo' | 'duel' = demoParam === 'duel' ? 'duel' : 'solo';
const warm = params.has('warm') ? Math.min(55, Math.max(0, Number(params.get('warm')) || 0)) : DEMO_WARM;

interface View {
  snapshot: BoothSnapshot;
  /** Following a kiosk rather than flying the demo. */
  live: boolean;
  /** A kiosk answers, though the demo is on: the demo is pinned, or the kiosk window is hidden. */
  kioskHeard: boolean;
  /** The ladder rows are autopilot stand-ins. */
  standIn: boolean;
}

function WallQr({ link }: { link: string }) {
  const fit = useMemo(() => fitQr(link, QR_BOX), [link]);
  if (!fit) return null;
  const side = (fit.code.size + 2 * QR_QUIET) * fit.px;
  const size = `calc(var(--u) * ${side})`;
  return <QrSvg code={fit.code} px={fit.px} link={link} className="wall-qr-code" style={{ width: size, height: size }} />;
}

export default function SpectatorWall() {
  const daily = useMemo(() => dailySeed(), []);
  const store = useMemo(() => browserStore(), []);
  const [a11y, setA11y] = useState(() => loadA11y(window.location.search, store));
  const [view, setView] = useState<View | null>(null);

  useEffect(() => {
    document.title = 'SKYLINE 9 · SPECTATOR WALL';
    const link = openBoothLink();
    const from = `wall-${Math.random().toString(36).slice(2, 10)}`;
    let kiosk = NO_KIOSK;
    let demo: Demo | null = null;
    let config = configFromSearch(window.location.search);
    const born = performance.now();
    let liveAt = -Infinity;

    const adopt = (next: BoothConfig) => {
      if (sameConfig(next, config)) return;
      config = next;
      demo = null;
      window.history.replaceState(window.history.state, '', configUrl(window.location.href, next));
    };
    const render = () => {
      const now = performance.now();
      const heard = kioskLive(kiosk, now);
      // an attract screen in a hidden window is frozen (a judge clicked WALL in the same tab strip)
      const frozen = !!kiosk.snapshot?.paused && kiosk.snapshot.screen === 'attract';
      if (heard && !demoPinned && !frozen && kiosk.snapshot) {
        liveAt = now;
        demo = null; // a dropped kiosk brings back a fresh demo
        setView({ snapshot: kiosk.snapshot, live: true, kioskHeard: true, standIn: false });
        return;
      }
      if (!demoPinned && !heard && (now - born < TUNE_MS || now - liveAt < REJOIN_MS)) return;
      demo ??= createDemo(config, daily, loadBoard(store, partitionFor(homeModeFor(config), daily, config)), warm, demoMode);
      setView({ snapshot: demoSnapshot(demo), live: false, kioskHeard: heard, standIn: demo.standIn });
    };

    const off = link.subscribe((msg) => {
      if (msg.type === 'SET_CONFIG') adopt(msg.config);
      else if (msg.type === 'CLEAR_LADDER') demo = null;
      else {
        const next = followKiosk(kiosk, msg, performance.now());
        if (next === kiosk) return;
        kiosk = next;
        if (next.snapshot && !demoPinned) adopt(next.snapshot.config);
      }
      render();
    });
    link.post({ type: 'HELLO', from });

    let raf = 0;
    let last = performance.now();
    let drawn = 0;
    const loop = (now: number) => {
      const dt = Math.min(0.1, Math.max(0, (now - last) / 1000));
      last = now;
      if (demo) advanceDemo(demo, dt);
      if (now - drawn >= SNAPSHOT_MS - 4) {
        drawn = now;
        render();
      }
      raf = requestAnimationFrame(loop);
    };
    raf = requestAnimationFrame(loop);
    return () => {
      cancelAnimationFrame(raf);
      off();
      link.close();
    };
  }, [daily, store]);

  // C: colourblind palette, as on the cabinet (and follows its toggle). F: fullscreen for the jumbotron.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.repeat || e.ctrlKey || e.metaKey || e.altKey) return;
      const key = e.key.toLowerCase();
      if (key === 'c')
        setA11y((on) => {
          saveA11y(store, !on);
          return !on;
        });
      else if (key === 'f') {
        if (document.fullscreenElement) void document.exitFullscreen();
        else void document.documentElement.requestFullscreen?.().catch(() => undefined);
      }
    };
    const onStorage = (e: StorageEvent) => {
      if (e.key === A11Y_STORAGE_KEY) setA11y(e.newValue === '1');
    };
    window.addEventListener('keydown', onKey);
    window.addEventListener('storage', onStorage);
    return () => {
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('storage', onStorage);
    };
  }, [store]);

  const cls = `wall ${a11y ? 'is-a11y' : ''}`;
  if (!view)
    return (
      <div className={cls}>
        <p className="wall-tuning">TUNING IN TO THE BOOTH KIOSK…</p>
      </div>
    );

  const { snapshot: s, live, standIn } = view;
  const split = splitBar(s);
  const crown = crownStatus(s);
  const clutch = s.screen === 'playing' && s.timeLeft <= 10;
  const link = scanUrl(window.location.href, s.seedCode, linkEventFor(s.eventLabel));
  const fill = split.diverging
    ? { left: `${split.fill >= 0 ? 50 : 50 + split.fill * 50}%`, width: `${Math.abs(split.fill) * 50}%` }
    : { left: 0, width: `${split.fill * 100}%` };

  return (
    <div className={`${cls} ${clutch ? 'is-clutch' : ''}`}>
      <header className="wall-head">
        <Mark />
        <div className="wall-brand">
          <b>SKYLINE 9</b>
          <span>// RELAY OVERRIDE</span>
        </div>
        <div className="wall-event">{s.eventLabel}</div>
        <div className="wall-seed">
          SEED <b>{s.seed}</b>
        </div>
        {s.duel && (
          <div className={`wall-duel ${s.duel.stage}`}>
            <b>2P DUEL</b>
            <span>
              {s.duel.p1Tag} {s.duel.p1Score !== null ? formatScore(s.duel.p1Score) : 'LIVE'}
              {' vs '}
              {s.duel.p2Tag} {s.duel.p2Score !== null ? formatScore(s.duel.p2Score) : s.duel.stage === 'p2_live' ? 'LIVE' : 'WAIT'}
            </span>
          </div>
        )}
        <div className={`wall-status ${live ? 'live' : 'demo'}`} role="status">
          <i aria-hidden />
          <span>
            {live
              ? `LIVE KIOSK · ${SCREEN_LABEL[s.screen]}${s.paused && s.screen === 'playing' ? ' · PAUSED' : ''}`
              : demoPinned
                ? demoMode === 'duel'
                  ? '2P DUEL DEMO'
                  : 'AUTOPILOT DEMO'
                : `AUTOPILOT DEMO · ${view.kioskHeard ? 'KIOSK IN BACKGROUND' : 'WAITING FOR KIOSK'}`}
          </span>
          {demoPinned && view.kioskHeard && <a href={screenUrl(window.location.href, 'spectator', s.config)}>KIOSK ONLINE · GO LIVE ▸</a>}
        </div>
      </header>

      <main className="wall-grid">
        <section className={`wall-score ${crown ? 'is-crown' : ''}`} aria-label="Score">
          <span className="wk">{scoreCaption(s)}</span>
          <span className="wv">{formatScore(s.score)}</span>
          {crown && <span className="wall-crown-pill" role="status">{crown.label}</span>}
          <span className="wsub">
            {s.result ? (
              <b className={s.result.survived ? 'tone-mint' : 'tone-crimson'}>{s.result.headline}</b>
            ) : (
              <>
                ACT {ROMAN[s.act]} · {ACT_NAMES[s.act]} · <b className="tone-amber">COMBO {s.combo} ×{s.multiplier}</b>
              </>
            )}
          </span>
        </section>

        <section className={`wall-clock ${clutch ? 'hot' : ''}`} aria-label="Match clock">
          <span className="wk">{s.result ? 'TIME SURVIVED' : 'TIME LEFT'}</span>
          <span className="wv">{(s.result ? MATCH_SECONDS - s.timeLeft : s.timeLeft).toFixed(1).padStart(4, '0')}</span>
          <span className="wsub">{clutch ? 'CLUTCH OVERTIME' : 'SECONDS'}</span>
        </section>

        <section className={`wall-split ${split.tone}`} aria-label="Ghost pace">
          <div className="wsplit-top">
            <span className="wsplit-head">{split.headline}</span>
            <span className="wk">{split.detail}</span>
          </div>
          <div className={`wsplit-bar ${split.diverging ? 'diverging' : ''}`} aria-hidden>
            <i style={fill} />
          </div>
        </section>

        <section className="wall-relays" aria-label="Relay integrity">
          {s.relays.map((r) => (
            <div key={r.id} className={`pillar ${relayTone(r)}`}>
              <span className="pv">{r.breached ? 'OFF' : Math.ceil(r.integrity)}</span>
              <span className="pbar">
                <i style={{ height: `${r.integrity}%` }} />
              </span>
              <span className="pid">{r.id}</span>
            </div>
          ))}
        </section>

        <section className="wall-feed" aria-label="Play by play">
          <h2 className="wk">PLAY-BY-PLAY</h2>
          <ol aria-live="polite">
            {s.feed
              .slice(-FEED_LINES)
              .reverse()
              .map((f) => (
                <li key={f.id} className={`tone-${f.tone}`}>
                  <time>{Math.floor(f.t)}s</time>
                  <span>{f.text}</span>
                </li>
              ))}
          </ol>
        </section>

        <aside className="wall-board" aria-label="Leaderboard">
          <h2>
            <span>{standIn ? 'DEMO LADDER' : 'BOOTH TOP 5'}</span>
            <span className="wk">{standIn ? 'AUTOPILOT RUNS · NOT SAVED' : s.mode === 'open' ? 'OPEN PLAY' : s.seed}</span>
          </h2>
          <ol>
            {Array.from({ length: BOARD_SIZE }, (_, i) => {
              const row = s.ladder[i];
              return (
                <li key={i} className={row ? (i === 0 ? 'top' : '') : 'open'}>
                  <span className="pos">{i + 1}</span>
                  <span className="tag">{row?.tag ?? '---'}</span>
                  <span className="sc">{row ? formatScore(row.score) : 'OPEN SLOT'}</span>
                  <span className={row ? `rk tone-${rankTone(row.rank)}` : 'rk'}>{row?.rank}</span>
                </li>
              );
            })}
          </ol>
        </aside>

        <aside className="wall-qr" aria-label="Scan to play">
          <h2>SCAN QR TO RACE THIS SEED ON YOUR PHONE</h2>
          <WallQr link={link} />
          <p>
            <em>?seed={s.seedCode}</em>
            <span>{new URL(link).host}</span>
          </p>
        </aside>
      </main>
    </div>
  );
}
