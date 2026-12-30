/**
 * `?screen=ops`: the booth staff console. It sets the event label and the
 * tournament seed, watches the kiosk, exports and resets the event ladder, and
 * opens the other booth screens. Everything stays inside this browser.
 */
import { useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import './booth.css';
import Mark from './Mark';
import { copyText } from './clipboard';
import { loadA11y } from './game/a11y';
import {
  NO_KIOSK,
  configFromSearch,
  configUrl,
  csvFilename,
  followKiosk,
  homeModeFor,
  homeSeed,
  kioskLive,
  kioskUrl,
  ladderCsv,
  loadBoothCup,
  mobileUrl,
  newestCup,
  normalizeConfig,
  openBoothLink,
  partitionFor,
  relayTone,
  sameConfig,
  saveBoothCup,
  screenUrl,
  type BoothConfig,
  type BoothLink,
  type BoothScreen,
} from './game/boothSync';
import { EVENT_LABEL_MAX, DEFAULT_EVENT_LABEL, STORAGE_KEY, browserStore, clearPartition, ladderPartition, loadBoard } from './game/leaderboard';
import { SEED_CODE_MAX, challengePartition } from './game/challenge';
import { CUP_MATCH_IDS, DEFAULT_CUP_TAGS, createBoothCup, createDemoChampionCup, cupFilename, cupMarkdown, cupTelemetry, demoCupTopFive, type CupMatchId } from './game/cup';
import { cleanDuelTag, DEFAULT_P1_TAG, DEFAULT_P2_TAG } from './game/duel';
import { ROMAN, formatScore, rankTone } from './game/matchCard';
import { dailySeed } from './game/prng';

/** A second click within this window confirms a destructive action. */
const CONFIRM_MS = 4000;
const SCREEN_LABEL: Record<BoothScreen, string> = { attract: 'ATTRACT', playing: 'PLAYER MID-RUN', results: 'MATCH REPORT' };
const TRANSPORT_LABEL: Record<BoothLink['transport'], string> = {
  'broadcast-channel': 'BroadcastChannel',
  'local-storage': 'localStorage events',
  none: 'unavailable in this browser',
};

const draftOf = (c: BoothConfig) => ({ event: c.event === DEFAULT_EVENT_LABEL ? '' : c.event, seed: c.seed ?? '' });
const PREVIEW_RELAYS = [['ALPHA', 92], ['CENTER', 100], ['BRAVO', 96]] as const;

type Armed = 'reset' | 'attract' | 'cup' | null;

export default function OpsConsole() {
  const daily = useMemo(() => dailySeed(), []);
  const store = useMemo(() => browserStore(), []);
  const [a11y] = useState(() => loadA11y(window.location.search, store));
  const [config, setConfig] = useState(() => configFromSearch(window.location.search));
  const configRef = useRef(config);
  const [draft, setDraft] = useState(() => draftOf(config));
  const [duelTags, setDuelTags] = useState({ p1: DEFAULT_P1_TAG, p2: DEFAULT_P2_TAG });
  const demoCupParam = useMemo(() => new URLSearchParams(window.location.search).get('demo') === 'cup', []);
  const [cup, setCup] = useState(() => (demoCupParam ? createDemoChampionCup(homeSeed(config, daily).code) : loadBoothCup(store)));
  const [cupDraft, setCupDraft] = useState<string[] | null>(null);
  const [transport, setTransport] = useState<BoothLink['transport']>('broadcast-channel');
  /** Set by the URL, a push or typing: after that the console never adopts a kiosk's config. */
  const owned = useRef(['event', 'seed'].some((k) => new URLSearchParams(window.location.search).has(k)));
  const [pushed, setPushed] = useState(false);
  const [kiosk, setKiosk] = useState(NO_KIOSK);
  const [, setClock] = useState(0);
  const [boardVersion, setBoardVersion] = useState(0);
  const [armed, setArmed] = useState<Armed>(null);
  const [notice, setNotice] = useState('');
  const [copied, setCopied] = useState<{ what: string; ok: boolean } | null>(null);
  const linkRef = useRef<BoothLink | null>(null);
  const fromRef = useRef(`ops-${Math.random().toString(36).slice(2, 10)}`);
  const armTimer = useRef(0);
  const copyTimer = useRef(0);

  const adopt = useCallback((next: BoothConfig) => {
    configRef.current = next;
    setConfig(next);
    setDraft(draftOf(next));
    window.history.replaceState(window.history.state, '', configUrl(window.location.href, next));
  }, []);

  useEffect(() => {
    document.title = 'SKYLINE 9 · BOOTH OPS';
    const link = openBoothLink();
    linkRef.current = link;
    setTransport(link.transport);
    let state = NO_KIOSK;
    const off = link.subscribe((msg) => {
      if (msg.type === 'CUP_SYNC') setCup((current) => newestCup(current, msg.cup));
      const next = followKiosk(state, msg, performance.now());
      if (next === state) return;
      state = next;
      setKiosk(next);
      if (next.snapshot?.cup) setCup((current) => newestCup(current, next.snapshot?.cup));
      if (next.snapshot && !owned.current && !sameConfig(next.snapshot.config, configRef.current)) adopt(next.snapshot.config);
    });
    link.post({ type: 'HELLO', from: fromRef.current });
    // re-render so a silent kiosk shows as offline
    const tick = window.setInterval(() => setClock((n) => n + 1), 500);
    // the kiosk saving a run in another window
    const onStorage = (e: StorageEvent) => {
      if (e.key === STORAGE_KEY) setBoardVersion((n) => n + 1);
    };
    window.addEventListener('storage', onStorage);
    return () => {
      window.clearInterval(tick);
      window.removeEventListener('storage', onStorage);
      off();
      link.close();
      linkRef.current = null;
    };
  }, [adopt]);

  const home = homeSeed(config, daily);
  const partition = partitionFor(homeModeFor(config), daily, config);
  const savedBoard = useMemo(() => loadBoard(store, partition), [store, partition, boardVersion]);
  const stored = useMemo(() => loadBoard(store, partition, Infinity).length, [store, partition, boardVersion]);
  const live = kioskLive(kiosk, performance.now());
  const snapshot = live ? kiosk.snapshot : null;
  const preview = normalizeConfig(draft.event, draft.seed);
  const cupStarted = cup && CUP_MATCH_IDS.some((id) => cup.matches[id].status === 'live' || cup.matches[id].status === 'done');
  const cupTags = cupStarted ? cup.seeds : cupDraft ?? cup?.seeds ?? DEFAULT_CUP_TAGS;
  const bracket = cupStarted ? cup : createBoothCup(cupTags, cup?.seed ?? home.code, cup?.updatedAt);
  const demoBoard = demoCupParam && !savedBoard.length
    ? demoCupTopFive(bracket, ladderPartition(config.event, challengePartition(bracket.seed)))
    : [];
  const showingDemoBoard = demoBoard.length > 0;
  const board = showingDemoBoard ? demoBoard : savedBoard;
  const boardSeed = showingDemoBoard ? bracket.seed : home.label;
  const telemetry = cupTelemetry(bracket);
  const kioskBusy = snapshot?.screen === 'playing' || snapshot?.duel?.stage === 'handoff';

  const arm = (what: Armed) => {
    window.clearTimeout(armTimer.current);
    setArmed(what);
    if (what) armTimer.current = window.setTimeout(() => setArmed(null), CONFIRM_MS);
  };

  const push = (e: FormEvent) => {
    e.preventDefault();
    owned.current = true;
    adopt(preview);
    linkRef.current?.post({ type: 'SET_CONFIG', from: fromRef.current, config: preview });
    setPushed(true);
    setNotice('');
  };

  const sendToAttract = () => {
    // ending a player's run takes a second click
    if (snapshot?.screen === 'playing' && armed !== 'attract') return arm('attract');
    arm(null);
    linkRef.current?.post({ type: 'TRIGGER_ATTRACT', from: fromRef.current });
  };

  const startBoothDuel = () => {
    arm(null);
    const p1Tag = cleanDuelTag(duelTags.p1, DEFAULT_P1_TAG);
    const p2Tag = cleanDuelTag(duelTags.p2, DEFAULT_P2_TAG);
    setDuelTags({ p1: p1Tag, p2: p2Tag });
    linkRef.current?.post({ type: 'START_DUEL', from: fromRef.current, p1Tag, p2Tag });
    setNotice(`2P DUEL LAUNCHED: ${p1Tag} VS ${p2Tag}`);
  };

  const launchCup = (matchId: CupMatchId) => {
    if (!live || !kiosk.source || kioskBusy) return;
    arm(null);
    linkRef.current?.post({ type: 'CUP_LAUNCH', from: fromRef.current, kiosk: kiosk.source, cup: bracket, matchId, expectedAt: cup?.updatedAt ?? null });
  };

  const resetCup = () => {
    if (cupStarted && armed !== 'cup') return arm('cup');
    arm(null);
    const latest = newestCup(cup, loadBoothCup(store));
    const next = createBoothCup(cupTags, home.code, Math.max(Date.now(), (latest?.updatedAt ?? 0) + 1));
    saveBoothCup(store, next);
    setCupDraft(null);
    setCup(next);
    linkRef.current?.post({ type: 'CUP_SYNC', from: fromRef.current, cup: next });
  };

  const resetLadder = () => {
    if (armed !== 'reset') return arm('reset');
    arm(null);
    const gone = clearPartition(store, partition);
    linkRef.current?.post({ type: 'CLEAR_LADDER', from: fromRef.current, partition });
    setBoardVersion((n) => n + 1);
    setNotice(`CLEARED ${gone} ${gone === 1 ? 'RUN' : 'RUNS'}`);
  };

  const exportCsv = () => {
    const blob = new Blob([ladderCsv(board, { event: config.event, seed: boardSeed })], { type: 'text/csv;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    const name = csvFilename(config.event, boardSeed);
    a.download = showingDemoBoard ? name.replace(/\.csv$/, '-cup-demo.csv') : name;
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };

  const exportCupMd = () => {
    const blob = new Blob([cupMarkdown(bracket, config.event)], { type: 'text/markdown;charset=utf-8' });
    const a = document.createElement('a');
    a.href = URL.createObjectURL(blob);
    a.download = cupFilename(config.event, bracket.seed);
    a.click();
    window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
    setNotice(`EXPORTED ${cupFilename(config.event, bracket.seed).toUpperCase()}`);
  };

  const exportCupPoster = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 1200;
    canvas.height = 675;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    const bg = ctx.createLinearGradient(0, 0, 1200, 675);
    bg.addColorStop(0, '#0b1019');
    bg.addColorStop(1, '#121b2c');
    ctx.fillStyle = bg;
    ctx.fillRect(0, 0, 1200, 675);
    // Subtle telemetry grid
    ctx.strokeStyle = 'rgba(0, 174, 239, 0.08)';
    ctx.lineWidth = 1;
    for (let x = 0; x < 1200; x += 48) { ctx.beginPath(); ctx.moveTo(x, 0); ctx.lineTo(x, 675); ctx.stroke(); }
    for (let y = 0; y < 675; y += 48) { ctx.beginPath(); ctx.moveTo(0, y); ctx.lineTo(1200, y); ctx.stroke(); }
    // Header bar
    ctx.fillStyle = '#00aeef';
    ctx.fillRect(0, 0, 1200, 5);
    ctx.fillStyle = '#eceff4';
    ctx.font = '800 34px "JetBrains Mono", monospace';
    ctx.fillText('SKYLINE 9 // 4-FAN BOOTH MINI-CUP', 52, 74);
    ctx.fillStyle = '#8fa4c2';
    ctx.font = '600 17px "JetBrains Mono", monospace';
    ctx.fillText(`${config.event.toUpperCase()}  ·  SAME SEED ${bracket.seed}`, 52, 106);

    const drawMatch = (m: (typeof bracket.matches)[CupMatchId], x: number, y: number, w: number, h: number) => {
      ctx.fillStyle = '#0f1623';
      ctx.strokeStyle = m.status === 'live' ? '#f5a524' : m.status === 'done' ? '#2dd4a8' : '#2a3852';
      ctx.lineWidth = 2;
      ctx.fillRect(x, y, w, h);
      ctx.strokeRect(x, y, w, h);
      ctx.fillStyle = m.status === 'live' ? '#f5a524' : m.status === 'done' ? '#2dd4a8' : '#7b8ea8';
      ctx.font = '700 14px "JetBrains Mono", monospace';
      ctx.fillText(`${m.label} · ${m.status.toUpperCase()}`, x + 18, y + 28);
      const rows: Array<[string | null, number | null, boolean]> = [
        [m.p1Tag, m.p1Score, !!m.winnerTag && m.winnerTag === m.p1Tag],
        [m.p2Tag, m.p2Score, !!m.winnerTag && m.winnerTag === m.p2Tag],
      ];
      rows.forEach(([tag, sc, win], idx) => {
        const ry = y + 66 + idx * 46;
        if (win) { ctx.fillStyle = 'rgba(45, 212, 168, 0.14)'; ctx.fillRect(x + 12, ry - 26, w - 24, 36); }
        ctx.fillStyle = win ? '#2dd4a8' : '#eceff4';
        ctx.font = '800 24px "JetBrains Mono", monospace';
        ctx.fillText(tag ?? 'TBD', x + 20, ry);
        ctx.textAlign = 'right';
        ctx.fillStyle = win ? '#2dd4a8' : '#9ab0cc';
        ctx.fillText(sc === null ? '—' : formatScore(sc), x + w - 20, ry);
        ctx.textAlign = 'left';
      });
    };
    drawMatch(bracket.matches.sf1, 52, 175, 310, 146);
    drawMatch(bracket.matches.sf2, 52, 415, 310, 146);
    drawMatch(bracket.matches.final, 445, 295, 320, 146);
    // Connectors
    ctx.strokeStyle = bracket.matches.final.status === 'done' ? '#2dd4a8' : '#00aeef';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(362, 248); ctx.lineTo(404, 248); ctx.lineTo(404, 368); ctx.lineTo(445, 368);
    ctx.moveTo(362, 488); ctx.lineTo(404, 488); ctx.lineTo(404, 368);
    ctx.moveTo(765, 368); ctx.lineTo(840, 368);
    ctx.stroke();
    // Champion plate
    ctx.fillStyle = '#0e1f22';
    ctx.strokeStyle = bracket.championTag ? '#2dd4a8' : '#2a3852';
    ctx.lineWidth = 2.5;
    ctx.fillRect(840, 278, 308, 180);
    ctx.strokeRect(840, 278, 308, 180);
    ctx.fillStyle = '#2dd4a8';
    ctx.font = '700 16px "JetBrains Mono", monospace';
    ctx.fillText('BOOTH CHAMPION', 874, 322);
    ctx.fillStyle = bracket.championTag ? '#2dd4a8' : '#5e718c';
    ctx.font = '800 68px "JetBrains Mono", monospace';
    ctx.fillText(bracket.championTag ?? 'TBD', 874, 405);
    ctx.fillStyle = '#6f84a1';
    ctx.font = '600 13px "JetBrains Mono", monospace';
    ctx.fillText('CLOUD9 × JETBRAINS HACKATHON · ZERO-WI-FI DETERMINISTIC SEED BRACKET', 52, 636);

    const pngName = cupFilename(config.event, bracket.seed).replace(/\.md$/, '.png');
    canvas.toBlob((blob) => {
      if (!blob) return;
      const a = document.createElement('a');
      a.href = URL.createObjectURL(blob);
      a.download = pngName;
      a.click();
      window.setTimeout(() => URL.revokeObjectURL(a.href), 1000);
      setNotice(`EXPORTED ${pngName.toUpperCase()}`);
    }, 'image/png');
  };

  const copyCupRecap = () => {
    copy('CUP RECAP', cupMarkdown(bracket, config.event));
  };

  const copy = (what: string, text: string) => {
    void copyText(text).then((ok) => {
      window.clearTimeout(copyTimer.current);
      setCopied({ what, ok });
      copyTimer.current = window.setTimeout(() => setCopied(null), 2000);
    });
  };

  const elsewhere = snapshot && !sameConfig(snapshot.config, config) ? snapshot.config : null;
  const status = !pushed
    ? elsewhere
      ? `KIOSK IS ON ${elsewhere.event} · ${elsewhere.seed ?? 'DAILY SEED'} · PUSH TO SWITCH IT`
      : ''
    : !snapshot
      ? 'NO KIOSK CONNECTED · THE LAUNCH LINKS CARRY THIS CONFIG'
      : !elsewhere
        ? 'LIVE ON THE KIOSK'
        : snapshot.pending
          ? 'QUEUED · APPLIES WHEN THE CURRENT RUN AND REPORT END'
          : 'SENT · WAITING FOR THE KIOSK';

  const href = window.location.href;
  const links: Array<[string, string]> = [
    ['KIOSK URL', kioskUrl(href, config)],
    ['SPECTATOR URL', screenUrl(href, 'spectator', config)],
    ['MOBILE CHALLENGE URL', mobileUrl(href, config, daily)],
  ];

  return (
    <div className={`ops ${a11y ? 'is-a11y' : ''}`}>
      <header className="ops-head">
        <Mark />
        <div className="wall-brand">
          <b>SKYLINE 9</b>
          <span>// BOOTH OPS</span>
        </div>
        <div className="ops-current">
          {config.event} · {config.seed ?? `DAILY ${daily.label}`}
        </div>
        <div className={`wall-status ${live ? 'live' : 'off'}`} role="status">
          <i aria-hidden />
          <span>{snapshot ? `KIOSK ONLINE · ${SCREEN_LABEL[snapshot.screen]}${snapshot.paused ? ' · WINDOW HIDDEN' : ''}` : 'NO KIOSK CONNECTED'}</span>
        </div>
      </header>

      <main className="ops-grid">
        <section className="panel ops-config" aria-labelledby="ops-config">
          <h2 id="ops-config">TOURNAMENT CONFIG</h2>
          <form onSubmit={push}>
            <label>
              <span>EVENT NAME</span>
              <input
                name="event"
                value={draft.event}
                maxLength={EVENT_LABEL_MAX}
                placeholder={DEFAULT_EVENT_LABEL}
                autoComplete="off"
                onChange={(e) => {
                  owned.current = true;
                  setDraft({ ...draft, event: e.target.value });
                }}
              />
            </label>
            <label>
              <span>CHALLENGE SEED</span>
              <input
                name="seed"
                value={draft.seed}
                maxLength={SEED_CODE_MAX}
                placeholder={`BLANK = DAILY SEED ${daily.label}`}
                autoComplete="off"
                spellCheck={false}
                onChange={(e) => {
                  owned.current = true;
                  setDraft({ ...draft, seed: e.target.value });
                }}
              />
            </label>
            <p className="ops-preview">
              GOES LIVE AS <b>{preview.event}</b> · <b>{preview.seed ?? `DAILY ${daily.label}`}</b>
            </p>
            <button type="submit" className="primary">
              PUSH LIVE TO KIOSK + WALL
            </button>
            <p className="ops-note" role="status">
              {status}
            </p>
          </form>
        </section>

        <section className="panel ops-kiosk" aria-labelledby="ops-kiosk">
          <h2 id="ops-kiosk">LIVE KIOSK</h2>
          {snapshot ? (
            <>
              <dl className="ops-stats">
                <div>
                  <dt>SCORE</dt>
                  <dd>{formatScore(snapshot.score)}</dd>
                </div>
                <div>
                  <dt>TIME LEFT</dt>
                  <dd>{snapshot.timeLeft.toFixed(1)}</dd>
                </div>
                <div>
                  <dt>ACT</dt>
                  <dd>{ROMAN[snapshot.act]}</dd>
                </div>
                <div>
                  <dt>SEED</dt>
                  <dd>{snapshot.seed}</dd>
                </div>
              </dl>
              <ul className="ops-relays">
                {snapshot.relays.map((r) => (
                  <li key={r.id} className={relayTone(r)}>
                    <span>{r.id}</span>
                    <b>{r.breached ? 'OFF' : Math.ceil(r.integrity)}</b>
                  </li>
                ))}
              </ul>
              {snapshot.duel && (
                <div className="ops-duel-bar" role="status">
                  <b>2P DUEL · {snapshot.duel.stage.toUpperCase()}</b>
                  <span>
                    {snapshot.duel.p1Tag} {snapshot.duel.p1Score !== null ? formatScore(snapshot.duel.p1Score) : 'LIVE'} vs {snapshot.duel.p2Tag}{' '}
                    {snapshot.duel.p2Score !== null ? formatScore(snapshot.duel.p2Score) : snapshot.duel.stage === 'p2_live' ? 'LIVE' : 'WAIT'}
                  </span>
                </div>
              )}
            </>
          ) : demoCupParam ? (
            <div className="ops-kiosk-preview">
              <b role="status">DEMO PREVIEW · CUP READY</b>
              <ul className="ops-relays" aria-label="Simulated relay integrity">
                {PREVIEW_RELAYS.map(([id, integrity]) => (
                  <li key={id}>
                    <span>{id}</span>
                    <b>{integrity}%</b>
                    <span className="ops-match-bar" aria-hidden="true"><i style={{ width: `${integrity}%` }} /></span>
                  </li>
                ))}
              </ul>
            </div>
          ) : (
            <p className="ops-empty">Open a kiosk in this browser and it appears here. The Spectator Wall follows it on its own.</p>
          )}
          <div className="ops-duel-tags" role="group" aria-label="2P Duel player tags">
            <label>
              <span>P1 TAG</span>
              <input
                name="p1Tag"
                value={duelTags.p1}
                maxLength={3}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setDuelTags((t) => ({ ...t, p1: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) }))}
              />
            </label>
            <label>
              <span>P2 TAG</span>
              <input
                name="p2Tag"
                value={duelTags.p2}
                maxLength={3}
                spellCheck={false}
                autoComplete="off"
                onChange={(e) => setDuelTags((t) => ({ ...t, p2: e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3) }))}
              />
            </label>
          </div>
          <div className="ops-kiosk-actions">
            <button className="primary" onClick={startBoothDuel} disabled={!snapshot || (!!cup?.activeMatchId && kioskBusy)}>
              START 2P BOOTH DUEL
            </button>
            <button className={armed === 'attract' ? 'danger' : ''} onClick={sendToAttract} disabled={!snapshot}>
              {armed === 'attract' ? 'CLICK AGAIN · ENDS THE PLAYER’S RUN' : 'SEND KIOSK TO ATTRACT'}
            </button>
          </div>
        </section>

        <section className="panel ops-cup" aria-labelledby="ops-cup">
          <h2 id="ops-cup">
            4-FAN BOOTH MINI-CUP <span>SEED {bracket.seed}</span>
          </h2>
          <div className="ops-cup-seeds" role="group" aria-label="Mini-Cup seed tags">
            {cupTags.map((tag, i) => (
              <label key={i}>
                <span>S{i + 1}</span>
                <input
                  value={tag}
                  maxLength={3}
                  placeholder={DEFAULT_CUP_TAGS[i]}
                  readOnly={!!cupStarted}
                  spellCheck={false}
                  autoComplete="off"
                  onChange={(e) => {
                    const tags = [...cupTags];
                    tags[i] = e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, 3);
                    setCupDraft(tags);
                  }}
                />
              </label>
            ))}
          </div>
          <dl className="ops-cup-telemetry" aria-label="Mini-Cup telemetry">
            <div>
              <dt>MATCHES</dt>
              <dd className={telemetry.activeMatchId ? 'tone-amber' : telemetry.completed === telemetry.total ? 'tone-mint' : ''}>
                {telemetry.activeMatchId ? `${telemetry.activeMatchId.toUpperCase()} LIVE` : `${telemetry.completed}/${telemetry.total} DONE`}
              </dd>
            </div>
            <div>
              <dt>PEAK RUN</dt>
              <dd>{telemetry.peakScore === null ? '—' : formatScore(telemetry.peakScore)}</dd>
            </div>
            <div>
              <dt>FINAL MARGIN</dt>
              <dd className={telemetry.finalMargin !== null ? 'tone-mint' : telemetry.activeMatchId === 'final' ? 'tone-amber' : ''}>
                {telemetry.finalMargin === null
                  ? (telemetry.activeMatchId === 'final' ? 'LIVE' : '—')
                  : `${telemetry.finalMargin > 0 ? '+' : ''}${telemetry.finalMargin.toLocaleString('en-US')}`}
              </dd>
            </div>
          </dl>
          <div className="ops-bracket" aria-label="Tournament bracket">
            <div className="ops-bracket-semis">
              {(['sf1', 'sf2'] as const).map((id) => {
                const match = bracket.matches[id];
                const playable = (match.status === 'ready' && !bracket.activeMatchId) || match.status === 'live';
                const maxSc = Math.max(1, match.p1Score ?? 0, match.p2Score ?? 0);
                return (
                  <div key={id} className={`ops-cup-match ${match.status}`}>
                    <div className="ops-match-head">
                      <b>{match.label}</b>
                      <span className="ops-cup-status">{match.winnerTag ? `${match.winnerTag} ✓` : match.status}</span>
                    </div>
                    <div className="ops-match-rows">
                      {([
                        [match.p1Tag, match.p1Score],
                        [match.p2Tag, match.p2Score],
                      ] as const).map(([tag, sc], idx) => {
                        const won = !!match.winnerTag && match.winnerTag === tag;
                        const pct = sc === null ? 0 : Math.max(10, Math.round((sc / maxSc) * 100));
                        return (
                          <div key={idx} className={`ops-match-row${won ? ' is-win' : ''}`}>
                            <span className="tag">{tag ?? 'TBD'}</span>
                            <span className="ops-match-bar"><i style={{ width: `${pct}%` }} /></span>
                            <b className="sc">{sc === null ? '—' : formatScore(sc)}</b>
                          </div>
                        );
                      })}
                    </div>
                    {!match.winnerTag && (
                      <button className="cup-launch" onClick={() => launchCup(id)} aria-label={`Launch ${match.label}`} disabled={!playable || !snapshot || kioskBusy}>
                        LAUNCH {match.label}
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
            <svg className={`ops-bracket-svg ${bracket.matches.final.status}`} viewBox="0 0 24 100" preserveAspectRatio="none" aria-hidden="true">
              <path d="M0 25 H12 V50 H24 M0 75 H12 V50" fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke" />
            </svg>
            <div className="ops-bracket-final">
              {(() => {
                const match = bracket.matches.final;
                const playable = (match.status === 'ready' && !bracket.activeMatchId) || match.status === 'live';
                const maxSc = Math.max(1, match.p1Score ?? 0, match.p2Score ?? 0);
                return (
                  <div className={`ops-cup-match is-final ${match.status}`}>
                    <div className="ops-match-head">
                      <b>FINAL</b>
                      <span className="ops-cup-status">{match.winnerTag ? `${match.winnerTag} ★` : match.status}</span>
                    </div>
                    <div className="ops-match-rows">
                      {([
                        [match.p1Tag, match.p1Score],
                        [match.p2Tag, match.p2Score],
                      ] as const).map(([tag, sc], idx) => {
                        const won = !!match.winnerTag && match.winnerTag === tag;
                        const pct = sc === null ? 0 : Math.max(10, Math.round((sc / maxSc) * 100));
                        return (
                          <div key={idx} className={`ops-match-row${won ? ' is-win' : ''}`}>
                            <span className="tag">{tag ?? 'TBD'}</span>
                            <span className="ops-match-bar"><i style={{ width: `${pct}%` }} /></span>
                            <b className="sc">{sc === null ? '—' : formatScore(sc)}</b>
                          </div>
                        );
                      })}
                    </div>
                    {!match.winnerTag && (
                      <button className="cup-launch" onClick={() => launchCup('final')} aria-label={`Launch ${match.label}`} disabled={!playable || !snapshot || kioskBusy}>
                        LAUNCH FINAL
                      </button>
                    )}
                  </div>
                );
              })()}
              <div className={`ops-cup-champion${bracket.championTag ? ' is-crowned' : ''}`} role="status">
                <svg className="ops-cup-trophy" viewBox="0 0 24 24" width="22" height="22" aria-hidden="true">
                  <path d="M7 4h10v5a5 5 0 0 1-10 0V4z M7 6H4v2a3 3 0 0 0 3 3 M17 6h3v2a3 3 0 0 1-3 3 M12 14v5 M8 19h8" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
                </svg>
                <div>
                  <span>CHAMPION</span>
                  <b>{bracket.championTag ?? 'TBD'}</b>
                </div>
              </div>
            </div>
          </div>
          <div className="ops-cup-actions">
            <button id="ops-export-cup-png" className="primary" onClick={exportCupPoster}>POSTER (.PNG)</button>
            <button id="ops-export-cup" onClick={exportCupMd}>RECAP (.MD)</button>
            <button id="ops-copy-cup" onClick={copyCupRecap}>{copied?.what === 'CUP RECAP' ? (copied.ok ? 'COPIED ✓' : 'FAILED') : 'COPY RECAP'}</button>
            <button className={armed === 'cup' ? 'danger' : ''} onClick={resetCup}>{armed === 'cup' ? 'CONFIRM RESET' : 'RESET CUP'}</button>
            <a className="btn ops-cup-demo-link" href={screenUrl(href, 'spectator', config, { demo: 'cup' })} target="_blank" rel="noopener">SPECTATOR CUP WALL ↗</a>
          </div>
        </section>

        <section className="panel ops-share" aria-labelledby="ops-launch">
          <h2 id="ops-launch">LAUNCH &amp; SHARE</h2>
          <div className="ops-launch ops-launch-4">
            <a className="btn" href={kioskUrl(href, config)} target="_blank" rel="noopener">
              OPEN KIOSK ↗
            </a>
            <a className="btn" href={screenUrl(href, 'spectator', config)} target="_blank" rel="noopener">
              SPECTATOR WALL ↗
            </a>
            <a className="btn" href={screenUrl(href, 'spectator', config, { demo: true })} target="_blank" rel="noopener">
              SOLO DEMO ↗
            </a>
            <a className="btn duel-btn" href={screenUrl(href, 'spectator', config, { demo: 'duel' })} target="_blank" rel="noopener">
              2P DUEL DEMO ↗
            </a>
          </div>
          <div className="ops-link-grid" role="group" aria-label="Quick copy booth links">
            {links.map(([name, url]) => {
              const shortLabel = name.replace(/ URL$/, '').replace('MOBILE CHALLENGE', 'MOBILE QR');
              return (
                <button
                  key={name}
                  type="button"
                  className={`ops-link-card${copied?.what === name ? ' is-copied' : ''}`}
                  title={url}
                  onClick={() => copy(name, url)}
                  aria-label={`Copy ${name}`}
                >
                  <span className="k">{shortLabel}</span>
                  <b className="act">{copied?.what === name ? (copied.ok ? 'COPIED ✓' : 'FAILED') : 'COPY LINK'}</b>
                </button>
              );
            })}
          </div>
        </section>

        <section className="panel ops-ladder" aria-labelledby="ops-ladder">
          <h2 id="ops-ladder">
            BOOTH TOP 5 {showingDemoBoard && <span className="ops-demo-badge">CUP DEMO</span>}
            <span>{showingDemoBoard ? `SEED ${boardSeed}` : `${config.event} · ${boardSeed}`}</span>
          </h2>
          <table>
            <thead>
              <tr>
                <th>#</th>
                <th>TAG</th>
                <th>SCORE</th>
                <th>RANK</th>
                <th>ACCURACY</th>
                <th>PEAK</th>
              </tr>
            </thead>
            <tbody>
              {board.length ? (
                board.map((e, i) => (
                  <tr key={`${e.at}-${e.tag}-${i}`}>
                    <td>{i + 1}</td>
                    <td>{e.tag}</td>
                    <td>{formatScore(e.score)}</td>
                    <td className={`tone-${rankTone(e.rank)}`}>{e.rank}</td>
                    <td>{Math.round(e.accuracy * 100)}%</td>
                    <td>×{e.peakCombo}</td>
                  </tr>
                ))
              ) : (
                <tr>
                  <td colSpan={6} className="ops-empty">
                    No runs locked on this event and seed yet.
                  </td>
                </tr>
              )}
            </tbody>
          </table>
          <div className="ops-actions">
            <button onClick={exportCsv} disabled={!board.length}>
              EXPORT TOP 5 CSV
            </button>
            <button className={armed === 'reset' ? 'danger' : ''} onClick={resetLadder} disabled={!stored}>
              {armed === 'reset' ? `CLICK AGAIN · CLEARS ${stored} ${stored === 1 ? 'RUN' : 'RUNS'}` : 'RESET EVENT LADDER'}
            </button>
            <span className="ops-note" role="status">
              {notice}
            </span>
          </div>
        </section>
      </main>

      <footer className="ops-foot">
        ZERO-WI-FI SYNC · {TRANSPORT_LABEL[transport]} between windows of this browser on this PC · no server, no network
      </footer>
    </div>
  );
}
