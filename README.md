# SKYLINE 9 // RELAY OVERRIDE

> **Play Now (60fps Browser Arcade, 0 login):** **[https://keyrook-labs.github.io/skyline9/](https://keyrook-labs.github.io/skyline9/)** · **2P Booth Duel:** [`?duel=1`](https://keyrook-labs.github.io/skyline9/?duel=1) · **Duel Verdict Preview:** [`?preview=duel`](https://keyrook-labs.github.io/skyline9/?preview=duel) · **Mini-Cup Overhead Wall:** [`?screen=spectator&demo=cup`](https://keyrook-labs.github.io/skyline9/?screen=spectator&demo=cup) · **Staff Console:** [`?screen=ops`](https://keyrook-labs.github.io/skyline9/?screen=ops) · **Booth Cabinet:** [`?booth=1`](https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027&booth=1)

**Judging?** [`JUDGE.md`](JUDGE.md) is the 30-second path. [`AI_SHOWCASE.md`](AI_SHOWCASE.md) is the AI workflow story.

**Wave 36 · Version 3.12.0 (`307/307` Vitest tests passed across 6 files · 8-tool Junie MCP · focus-loss booth auto-pause · `0` bytes diff on `src/game/engine.ts`)**

A 60-second top-down tactical reflex arcade game built for a **Cloud9 fan booth** at GDC or an esports LAN. Entry for the Cloud9 x JetBrains *Sky's The Limit* Hackathon 2026, Category 3 (Event Mini Game).

You fly an Interceptor Drone and hold three Sky-Relay beacons (`ALPHA`, `CENTER`, `BRAVO`) for 60.0 seconds against five hostile archetypes. A run takes about a minute, the controls can be learned from the screen in seconds, and the crowd behind the player can read every threat from across the booth.

**Race the champion's ghost.** Take the #1 spot and your drone keeps flying: the **Live Visual Ghost Drone Replay** shows the next player on the same event and seed a translucent holographic drone in the arena, flying the path you flew, while the top bar tracks who is ahead. The **Cabinet-to-Phone QR handoff** then puts the same waves on their phone.

All names, units, shapes and sounds are original. The project uses no third-party game IP and no sample or image assets: every visual is drawn on Canvas 2D or as inline SVG, and every sound is synthesized with WebAudio.

## Visual Showcase (Zero-Wi-Fi 3-Screen Cloud9 GDC Booth OS)

| Kiosk Attract + 1-Click Booth Suite (`?booth=1`) | Match Report Micro-Meters + Playable QR |
| :---: | :---: |
| ![SKYLINE 9 Attract screen with 1-click Booth Suite launcher](docs_dev/screenshot-attract.png) | ![SKYLINE 9 Match Report with calibrated micro-meters, 60s telemetry and ISO 18004 QR](docs_dev/screenshot-results.png) |
| Instant drop-in from deterministic autopilot + 1-click `2P GHOST DUEL`, `4-FAN CUP OPS ↗`, and `CROWD WALL ↗`. | Calibrated Relays/Combo/Accuracy/Time micro-meters, 60s telemetry scrubber, and **playable** phone QR handoff on the exact same seed. |

| 4-Fan GDC Mini-Cup Overhead Wall (`?screen=spectator&demo=cup`) | Booth Staff Ops Crowned Bracket (`?screen=ops&demo=cup`) |
| :---: | :---: |
| ![Overhead Crowd Wall live 4-Fan Mini-Cup bracket](docs_dev/screenshot-minicup-wall-v34.png) | ![Booth Staff Ops crowned 4-Fan Mini-Cup bracket with Poster PNG and Recap export](docs_dev/screenshot-ops-bracket-v36.png) |
| Jumbotron score, live holographic `#1` ghost pace bar, relay pillars, and live Grand Final bracket over `BroadcastChannel`. | Enter 4 fan tags (`S1–S4`), run SF1/SF2/Final offline, and export `POSTER (.PNG)` (`1200×675`), `RECAP (.MD)`, or Top-5 CSV. |

## Junie MCP server

Wave 36 expands Junie's stdio server to **8 live booth-engineering tools** (adding tournament seed-ladder benchmarking and 1 Hz ghost split analysis alongside same-seed duels and act-by-act telemetry audits) and adds **Focus-Loss & Manual Booth Auto-Pause** (`P` / `window.blur` / `visibilitychange`) strictly inside `src/App.tsx` (`0` bytes diff on `src/game/engine.ts`). In WebStorm or Rider with Node support, use [Junie’s project configuration](.junie/mcp/mcp.json). The [shared Node run configuration](.idea/runConfigurations/SKYLINE9_MCP_Server.xml) launches the same executable from the repository root. The [standalone bundle](scripts/skyline9-mcp.mjs) uses only Node built-ins and reads one JSON-RPC 2.0 request per line on stdin.

Every tool takes an optional string `seed` (default `C9-GDC27`). The challenge parser retains up to 16 letters, digits and hyphens, uppercases the result and recognizes raw replay codes such as `RUN-00C0FFEE`.

| Tool | Other optional inputs | What it checks |
| --- | --- | --- |
| `skyline9_simulate_seed` | — | Autopilot score, rank, survival, relays, accuracy, peak combo and highlights. |
| `skyline9_verify_qr` | `event` (GDC 2027), `pageUrl` (public cabinet) | The sanitized phone URL, level M QR encoding, version and dimensions. |
| `skyline9_cup_bracket` | `tags` (KAI, ZOE, MKO, RIN) | Four deterministic pilots, two semifinals and the final. P1 advances on a cup tie. |
| `skyline9_booth_readiness` | `event` (GDC 2027) | Compares score, rank and relays held across two runs, encodes the QR and seeds a three-match bracket. |
| `skyline9_duel_simulate` | `p1Tag` (C9A), `p2Tag` (C9B) | Both scores, winner, margin, first ghost lead, live crown and exact souvenir stamp. A tied duel has a null winner. |
| `skyline9_telemetry_audit` | — | Minimum and mean relay integrity per act, peak combo, Overdrive pickups, parries by type, breaches and timestamped clutch highlights. |
| `skyline9_seed_ladder` | Optional `seeds` array | Multi-seed 60 Hz deterministic tournament balance benchmark and recommended booth seed (`TOURNAMENT_READY`). |
| `skyline9_ghost_split` | Optional `p1Tag`, `p2Tag` | 1 Hz ghost split checkpoints at 10/20/30/45/60s, peak lead/deficit and final duel margin. |

**Try a lead change.** Ask Junie to call `skyline9_duel_simulate` twice, first with defaults and then with the tags reversed. The first positive split against P1’s 1 Hz trace moves from 35 s to 5 s. The reverse run never beats P1’s posted total during play, so `crownBannerTriggered` is false. An uninterrupted tie returns `null` for `overtakeTimeSec`. The [duel preview](https://keyrook-labs.github.io/skyline9/?preview=duel) illustrates the card layout with its own preview pilots.

**Read the audit.** The baseline at 0 s is excluded. Seconds 1–20, 21–45 and 46–60 each contribute once. Each act reports the weakest recorded relay and the mean of the three-relay averages in percent. Overdrive counts core pickups. Parries add smoke lock breaks, flash cracks and jam cuts. `TOURNAMENT_READY` requires all 60 seconds, survival, zero breaches and agreement between event totals and engine stats. Otherwise the audit returns `REVIEW_REQUIRED`. The verdict describes a single autopilot run. Human win rates require playtesting.

## Booth Suite and Match Report

Attract offers **2P GHOST DUEL**, **4-FAN CUP OPS ↗** and **CROWD WALL ↗** in one click. The report keeps compact links alongside calibrated **RELAYS HELD**, **PEAK COMBO**, **ACCURACY** and **TIME** meters.

![SKYLINE 9 v3.7+ Attract screen with 1-click Booth Suite launcher (2P GHOST DUEL, 4-FAN CUP OPS, CROWD WALL) cleanly positioned above the tactical minimap at 1280×800](docs_dev/screenshot-attract.png)

![SKYLINE 9 v3.8.0 Match Report displaying S+ Booth Rank, 1-click Booth Suite header, calibrated Relays/Combo/Accuracy/Time micro-meters, Peak Clutch Highlights, 60s Match Telemetry, and Challenge QR](docs_dev/screenshot-results.png)

## What's new in v3.5.0 · Mini-Cup Recap Export & Champion Souvenir Card

- **1-Click Cup Recap Export & Crowned Ops Preview (`?screen=ops&demo=cup`).** Staff Ops now exports the 4-Fan Booth Mini-Cup bracket (`SF1`, `SF2`, `GRAND FINAL`, scores, seed, and `BOOTH CHAMPION`) as a standalone Markdown file (**EXPORT CUP (.MD)**) or copies it straight to the clipboard (**COPY RECAP**) for Cloud9 Discord/social posts — zero Wi-Fi required. Open `?screen=ops&demo=cup` to inspect a completed champion bracket in one click.
- **GDC Mini-Cup Champion Stamp on the 1200×675 Souvenir PNG Card.** Finished Mini-Cup duels automatically stamp **`GDC MINI-CUP CHAMPION · <TAG>`** (or `GDC MINI-CUP SF1/SF2 WINNER`) into the safe-area banner beside the Challenge QR on the downloadable broadcast souvenir card (`src/game/matchCard.ts`), with `src/game/engine.ts` untouched byte-for-byte.

![SKYLINE 9 v3.5.0 Booth Staff Ops (?screen=ops&demo=cup) displaying a crowned 4-Fan Booth Mini-Cup champion bracket (SF1 KAI, SF2 MKO, GRAND FINAL MKO 023600 vs KAI 022100, CHAMPION MKO) with 1-click EXPORT CUP (.MD) and COPY RECAP at exact 1280×800](docs_dev/screenshot-ops-cup-v35.png)

## What's new in v3.4.0 · 4-Fan GDC Booth Mini-Cup

- In Staff Ops (`?screen=ops`), enter four three-character tags and launch either semifinal on a connected kiosk. The Cup locks its challenge or Daily Seed for all six duel legs. Each finished duel advances its winner automatically. An exact tie advances P1.
- The Spectator Wall (`?screen=spectator`) shows both semifinals, the Grand Final and the Booth Champion. The bracket syncs across windows of the same browser and survives reloads through local storage.
- Open `?screen=spectator&demo=cup` on the local build for a one-tab Grand Final with finished semifinal scores and a live same-seed ghost split.

![SKYLINE 9 v3.4.0 Overhead Crowd Wall (?screen=spectator&demo=cup) displaying the live 4-Fan GDC MINI-CUP BRACKET strip (SF1 KAI wins, SF2 MKO wins, GRAND FINAL LIVE KAI vs MKO) with real-time +2,000 ghost pace split at exact 1280×800](docs_dev/screenshot-minicup-wall-v34.png)

![SKYLINE 9 v3.4.0 Booth Staff Ops (?screen=ops) with the zero-Wi-Fi 4-FAN BOOTH MINI-CUP bracket controller (S1–S4 seed tags, SF1/SF2/Grand Final LAUNCH controls, Reset Cup & Spectator Mini-Cup Demo link)](docs_dev/screenshot-minicup-ops-v34.png)

## New in v3.3.0 · Custom Fan Duel Tags & Live Record Crown Banner

- **Custom P1/P2 fan tags in Booth Staff Ops (`?screen=ops`).** Staff can type each challenger's 3-character handle (`P1 TAG` / `P2 TAG`) before clicking **START 2P BOOTH DUEL**; tags are sanitized over `BroadcastChannel('skyline9.booth.v1')` and flow straight into the kiosk HUD, Duel Verdict, Souvenir PNG card, and Overhead Crowd Wall.
- **Live `NEW BOOTH RECORD` / `LEAD TAKEN` Crown Banner (`?screen=spectator`).** The instant a live player's score crosses the reigning Booth `#1` (solo) or Player 1's mark (2P Duel), the Overhead Crowd Wall shifts its score bezel to emerald and flashes the live overtake margin (`NEW BOOTH RECORD · +1,250 OVER C9X` or `LEAD TAKEN · +1,400 OVER C9A`).
- **Overtake Crown Fanfare.** The kiosk synth plays a single ascending three-note fanfare (`audio.crown()`) once per run at the exact overtake moment, respecting **SFX OFF** and leaving fixed-step replay determinism untouched.

![SKYLINE 9 v3.3.0 Overhead Crowd Wall (?screen=spectator&demo=duel) at the exact overtake moment: score bezel shifts emerald (017100) with the live LEAD TAKEN · +400 OVER C9A crown ribbon and +500 vs C9A pace bar](docs_dev/screenshot-duel-crown-v33.png)

![SKYLINE 9 v3.3.0 Booth Staff Ops (?screen=ops) with custom P1 TAG (KAI) and P2 TAG (ZOE) challenger inputs wired to zero-Wi-Fi BroadcastChannel 2P Booth Duel launch](docs_dev/screenshot-ops-v33.png)

## New in v3.2.0 · Arcade Game Feel and Peak Clutch Highlights

- Arc Flash shield cracks and Overdrive activations get a 25 ms visual hold, a local impact pulse, and a small directional camera kick. The fixed-step match keeps running through the effect. System Reduce Motion and the cabinet's **A11Y** toggle both disable it.
- The live synth starts with a clean pulse in Act I, lifts in Act II, and drops to a double heartbeat bass pulse for Act III. **SFX OFF** mutes the layer and every other game sound.
- The Match Report surfaces up to three **Peak Clutch Highlights** from the run. Hover or focus to inspect the exact match time. Click or tap to pin the telemetry cursor there.
- **Download Card (.PNG)** stamps the completed 2P Duel's winner or tie, the score margin, and **SAME SEED** onto the 1200×675 Booth Souvenir Card beside the challenge QR. On the local build, open `/?preview=duel` for the report.

## New in v3.1: 2-Player Pass-and-Play Booth Duel

Two fans walk up to the Cloud9 GDC booth together and race each other head-to-head on the **exact same deterministic seed**.

- **P1 sets the ghost, P2 races P1 live.** Click **2P BOOTH DUEL** on the attract screen (or launch from `?screen=ops` / `?duel=1`). Player 1 plays 60 seconds; their real 1 Hz score trace and 10 Hz flight pose become Player 2's holographic wireframe drone in the arena with a live `vs P01` pace split.
- **Broadcast-synced Duel Verdict.** When Player 2 finishes, a Head-to-Head Duel Verdict banner announces the winner and exact margin on both the kiosk Match Report (`?preview=duel` for instant judge inspection) and the overhead Crowd Broadcast Wall (`?screen=spectator&demo=duel` for a 1-tab live Jumbotron duel demo).
- **Staff Ops control.** Booth Staff (`?screen=ops`) can trigger `START 2P BOOTH DUEL` remotely over `BroadcastChannel('skyline9.booth.v1')` with zero Wi-Fi required.

![SKYLINE 9 v3.1.0 2-Player Booth Duel on the Overhead Crowd Broadcast Wall (?screen=spectator&demo=duel): live C9A vs C9B head-to-head score pill, real-time duel pace split against P1's ghost, play-by-play feed, and QR handoff](docs_dev/screenshot-duel.png)

## New in v3.0: Booth Broadcast OS

One booth PC now runs a three-screen tournament, with no Wi-Fi and no server.

- **Overhead Crowd Broadcast Wall** (`?screen=spectator`). Jumbotron score and countdown, the ghost pace bar against `#1`, three relay pillars, a tactical play-by-play, the live Booth Top 5 and a scan-to-race QR, sized to be read from across the booth. `&demo=1` shows all of it in one tab from the autopilot.
- **Booth Staff Ops** (`?screen=ops`). Push a new event name and tournament seed to the running kiosk and wall, export the Top 5 as CSV, reset the event ladder, send the kiosk back to attract, and launch or copy every booth link.
- **Offline sync.** The windows talk over `BroadcastChannel('skyline9.booth.v1')`, with `localStorage` events as the fallback. See [Booth Broadcast OS](#booth-broadcast-os).
- **Gameplay is unchanged.** The v3.0 cabinet kept broadcast links on Attract and the Match Report. At 1280×800 with a frozen clock, a frame of play differs from v2.9.1 only in the version tag.

![Spectator Wall at 1280×800 on seed C9-GDC27 (?screen=spectator&demo=1): a huge live score and clutch-overtime countdown, an emerald +2,950 lead over the #1 C9X ghost on the pace bar, the ALPHA, CENTER and BRAVO relay pillars, the play-by-play feed, the Booth Top 5 and the scan-to-race QR](docs_dev/screenshot-spectator.png)

![Booth Staff Ops console at 1280×800 with a player mid-run: event name and challenge seed editor, live kiosk score, clock and relays, launch and copy links for the kiosk, wall and phone, and the Booth Top 5 with CSV export and ladder reset](docs_dev/screenshot-ops.png)

## New in v2.9: Live Visual Ghost Drone Replay

- **The #1 run flies beside you.** On a Daily or `?seed=` match whose Booth Top 5 leader has a recorded flight, a wireframe drone tagged `#1 C9X` replays that run in the arena, with a fading dotted trail and marks for its shots, veils and flashes. It is painted under relays, sniper lasers and hostiles, so it never hides one. See [Ghost drone and split](#ghost-drone-and-split-vs-1).
- **One switch.** `H`, or a press on the `GHOST SPLIT` cell, hides and shows it. It is on by default.
- **Small and safe to store.** Ten samples a second, 2.4 KB a run, kept for each ladder's #1 only and re-validated on read. Rows saved by earlier versions load unchanged, without a drone. The autopilot can't post a ghost.
- **Every notice ships.** [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) now covers the JavaScript in the bundle (React, Lucide and the build runtime) as well as the fonts.

![Live gameplay at 1280×800 on the C9-GDC27 seed with the champion's ghost: a translucent wireframe drone tagged #1 C9X flies above CENTER with a dotted trail behind it, while the player's drone fires a piercing railshot that a Shield Breacher deflects; the top bar reads GHOST SPLIT · C9X, −3,100 vs #1](docs_dev/screenshot-gameplay.png)

![Match Report for the challenger on the same seed: rank A, C9X still #1 and ACE locked at #2 on the Booth Top 5, the white SCAN CHALLENGE QR tile under the stats, and the telemetry inspector at T+38s reading −7,500 vs #1 C9X, with the challenger's solid score curve under C9X's dashed one](docs_dev/screenshot-results.png)

## New in v2.8: booth hardening

- **Preview runs stay off the ladder.** `?preview=results` shows an autopilot run with `PREVIEW RUN · NOT SAVED TO EVENT LADDER` where **LOCK** would be. It can't be saved, ranked or raced as the #1 ghost.
- **ALPHA belongs to the finger.** In landscape the movement-stick zone now stops short of the ALPHA relay, so a press held there fires, and one-hand Glide flies to it.
- **Offline booth instructions that work.** Serve `docs/` over HTTP with [one command](#offline-booth-gdc-floor-or-lan). Opening the page from disk shows a blank screen.
- **Font licenses ship with the build.** [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt) carries the SIL OFL 1.1 texts for Space Grotesk and JetBrains Mono and is published beside the fonts.

## New in v2.7: Cabinet-to-Phone QR handoff

A fan who scans **SCAN CHALLENGE** now gets a game they can play at once, on the same waves.

- **Thumb deck.** A floating movement stick under the left thumb; **FIRE**, **SMOKE** and **FLASH** under the right, with live cooldown rings. Tap FIRE and the shot goes to the sniper that is locking or the nearest hostile in sight. Drag it to aim yourself, or tap the arena where you want the bolt. See [Touch controls](#touch-controls).
- **Phone screens.** Attract Mode says **TAP TO DROP IN**, the top bar compacts, and the Match Report scrolls with **REMATCH** pinned on screen. Landscape and portrait have no horizontal overflow.
- **Desktop is unchanged.** The deck appears only on finger-first devices, after a touch, or with `?touch=1`. At 1280×800 with a mouse, a frozen-clock pixel comparison with v2.6 differs only in the version tag.

![Live touch play on an 844×390 phone on the C9-GDC27 seed: the movement stick deflected under the left thumb, FIRE, SMOKE and FLASH pads under the right, and hostiles closing on the relays](docs_dev/screenshot-mobile.png)

## New in v2.6

- **Scan Challenge QR.** The Match Report and the downloaded card carry a QR code for the run's `?seed=…&event=…` link, so a phone camera opens the same event and the same 60 seconds. The encoder (`src/game/qr.ts`) is our own ISO/IEC 18004 code with no dependencies. See [Scan Challenge QR](#scan-challenge-qr).
- **Ghost pace in the telemetry inspector.** The report plots your score against the #1 run's (dashed), with a strip showing who led each second. Scrubbing reads the exact split: `T+45s · +1,420 vs #1 NOV · RELAYS 25% · COMBO ×8`. See [Match Report](#match-report).

## New in v2.5

- **Live ghost split (`vs #1`).** Every Booth Top 5 run now keeps a 1 Hz score trace. Race the same event and seed and the top bar shows your split against the #1 run at the same second: `+1,420 vs #1` in emerald when you're ahead, `−680 vs #1` in amber when you're behind. With no trace to race it shows `RANK PACE`. See [Ghost drone and split](#ghost-drone-and-split-vs-1).
- **Accessibility mode (`A11Y`, `C` or `?cb=1`).** An Okabe-Ito colorblind-safe palette, hostile silhouettes told apart by shape alone, a high-contrast reticle, damped screen shake and no flashing. See [Accessibility mode](#accessibility-mode).

![A 1200×675 match result card downloaded from the game: GDC 2027 event badge, challenge seed C9-GDC27, S rank crest, pilot C9X, final score 029045, peak act III, Precision 37%, Parry 4, Chain ×47, the 60-second score / threat sparkline and the Scan Challenge QR bottom right](docs_dev/screenshot-matchcard.png)

![Booth mode attract screen at 1280×800: the autopilot firing a piercing railshot from a Smoke Veil over relay ALPHA, behind the SKYLINE 9 title, the PRESS ANY KEY OR GAMEPAD START prompt and the Booth Top 5 for GDC 2027 on seed C9-GDC27, with RANK PACE in the top bar](docs_dev/screenshot-attract.png)

## Run it

```bash
npm install
npm run dev          # http://localhost:5173
npm run typecheck    # tsc --strict, no emit
npm run build:mcp    # rebuild the standalone Node server from src/mcp/server.ts
npm test             # 306 tests including 17 MCP tests and live stdio parity
npm run build        # typecheck + production bundle in dist/
npm run build:pages  # static GitHub Pages bundle in docs/ (+ docs/.nojekyll)
```

The `docs/` bundle uses relative paths (`--base=./`), so GitHub Pages or any static file server can host it.

### Offline booth (GDC floor or LAN)

Copy `docs/` to the booth PC (a USB stick is fine for that) and serve it. From the folder that holds `docs/`:

```bash
python3 -m http.server 8080 -d docs    # then open http://localhost:8080/?booth=1&event=GDC+2027
```

`npx serve docs` does the same where Python isn't installed. Install it while online (`npm i -g serve`), because `npx` downloads it on first use. Don't double-click `docs/index.html`: Chrome blocks ES modules on `file://`, so the screen stays blank.

The cabinet needs no internet. Its QR codes point at the public HTTPS build (`https://keyrook-labs.github.io/skyline9/`), so a phone on mobile data can join at once.

For the [overhead wall and staff console](#booth-broadcast-os), open `http://localhost:8080/?screen=spectator` and `http://localhost:8080/?screen=ops` in the same browser profile on the booth PC. The Attract shortcuts include `demo=cup` for judging.

URL hooks for booth setup, screenshots, demos and QA:

| URL | Effect |
| --- | --- |
| `?seed=C9-GDC27` | [Head-to-head challenge](#head-to-head-challenge-seeds): seeded runs play the waves this code generates. It replaces the Daily Seed on the attract screen. Upper-cased, limited to `A-Z`, `0-9` and `-`, cut to 16 characters; a value with no letter or digit falls back to the Daily Seed. Combines with `?event=`. |
| `?booth=1` | [Booth mode](#booth-mode-and-kiosk-mode): the broadcast attract layout with Kiosk Mode on. Combines with `?seed=` and `?event=`. |
| `?screen=spectator` | The [overhead Crowd Broadcast Wall](#booth-broadcast-os). It follows a kiosk in another window of the same browser, and flies the autopilot demo until there is one. |
| `?screen=spectator&demo=1` | The wall pinned to the autopilot demo, whether or not a kiosk is open. |
| `?screen=ops` | The [Booth Staff Ops console](#booth-broadcast-os). |
| `?touch=1` | [Touch controls](#touch-controls) on any device, for testing or a touchscreen cabinet. Shared links and QR codes never carry it. |
| `?cb=1` | [Accessibility mode](#accessibility-mode): colorblind palette, shape-coded hostiles, bold reticle and reduced motion. It is remembered in this browser until the `A11Y` toggle turns it off. |
| `?event=GDC+2027` | Sets the booth event label shown in the attract subtitle and on the match result card, and keys the local ladder. Upper-cased, limited to letters, digits, space and `' . - # / + & :`, cut to 24 characters. Defaults to `SKY’S THE LIMIT 2026`. |
| `?warm=30` | Fast-forwards the attract-mode demo bot by 30 simulated seconds before the first frame. On the wall demo it sets the starting second (default 24). |
| `?preview=results` | Plays a full match on the Daily Seed (or the `?seed=` code) with the autopilot and opens the Match Report. The run is a preview: no **LOCK**, no rank, never saved to the ladder or raced as a ghost. |
| `?qa` | Exposes a read-only `window.__SKYLINE9_QA__()` state probe (screen, timer, seed and spawn schedule, player, hostiles, stats, audio state, ghost drone) for headless browser QA. It never writes to the simulation. |

## Controls

The attract screen carries the short version as a keycap strip: `WASD` Move · `LMB` Railshot · `Space / LB` Smoke Veil · `E / RB` Flash · Gamepad Plug & Play.

| Action | Mouse + keyboard | Gamepad (Xbox / DualSense) | Touch (phone / tablet) |
| --- | --- | --- | --- |
| Move | `WASD` / arrow keys | Left stick (0.18 radial deadzone) | Left-thumb stick (0.14 radial deadzone) |
| Aim | Mouse cursor | Right stick; if untouched, the left stick direction, then the nearest visible hostile | Smart aim, a drag on **FIRE**, or a finger on the arena |
| Precision Railshot | Left click, or `J` for keyboard-only play (hold to auto-fire) | `RT` or `A` (hold to auto-fire) | Tap **FIRE** or the arena (hold to auto-fire) |
| Carbon Smoke Veil (8 s cooldown) | `Space` / right click / `Q` (lands at the cursor, max 320 px throw) | `LB` or `X` (lands at the reticle) | **SMOKE** |
| Arc Flash Pulse (10 s cooldown) | `Shift` / `E` (55° cone, 340 px) | `RB` or `Y` | **FLASH** |
| Drop in | Any key or click | `Start` or `A` | **TAP TO DROP IN** |
| Rematch from the Match Report | `R` or `Space` | `Start` or `A` | **REMATCH** |
| Lock your initials | Type 3 characters, then `Enter` | D-pad dials, `X` locks | Arrows above and below each slot, then **LOCK** |
| Ghost drone on / off (during a match) | `H`, or click the split cell | — | Tap the split cell |
| Daily or Challenge Seed / Open Play | `N` or the mode buttons on the attract screen | — | Mode buttons |
| SFX on/off | `M` | Dock toggle | Speaker button |
| Accessibility mode | `C` | Dock `A11Y` toggle | `A11Y` button |
| One-hand Glide (the drone flies to the cursor or finger) | `G` | — | Hand button, then hold the arena |
| Booth Kiosk Mode | `K` | Dock toggle | — |
| Fullscreen | `F` | Dock toggle | Fullscreen button, where the browser has it (not iPhone Safari) |
| Quit to attract | `Esc` | — | **MENU** on the Match Report |

Any key drops in from the attract screen except the staff hotkeys (`N`, `K`, `F`, `M`, `G`, `C`), `Esc`, `Tab`, function keys and browser shortcuts.

On the Match Report, `R` rematches at once. While initials are part-typed, `R` is a letter; for initials that start with `R`, press `Enter` first. Typing and `Space` wait 0.9 s, so movement, fire or a veil thrown at the buzzer can't type initials or skip the report. On a pad, `Start` rematches at once and `A` waits the same 0.9 s because it is also fire. Initials dialled on a D-pad or tapped into the slots are locked for you if you leave the report.

**Gamepad.** Plug in any controller that the browser reports with the standard mapping. Browsers only expose a pad after its first button press; from then on a `PAD` indicator lights up next to `KEYS` in the dock. Its slot is reserved even when no pad is connected, so the dock never shifts. The stick owns the aim reticle until the mouse moves again, so a mixed booth setup (pad for the player, mouse for staff) works without a toggle. Gamepad input also counts as activity for the Kiosk idle timer. The mapping is pure code in `src/game/gamepad.ts` and is unit-tested with plain objects.

### Touch controls

The thumb deck appears when the primary pointer is a finger (`(pointer: coarse)`), after any touch on a hybrid laptop (the next mouse or key press hides it again), or with `?touch=1`. A mouse-and-keyboard desktop never sees it.

- **Stick.** It anchors where your thumb lands in the lower left and follows if you drag past its 52 px travel, so reversing is immediate. In landscape its zone stops short of the ALPHA relay, so a press on ALPHA or the arena above it goes to the arena. It produces the same deadzoned, unit-capped `(moveX, moveY)` as a gamepad stick, so the engine can't tell the devices apart. A quick tap in that zone counts as an arena tap.
- **FIRE.** A tap shoots at the *smart target*: a sniper that is mid-lock (on you first, then on a relay), otherwise the nearest hostile you can damage. Walls and smoke hide hostiles from it, except the veil you are standing in, and a shield that would deflect the bolt is skipped while anything else is in sight. Hold to auto-fire, or drag to aim by hand. The reticle rests on the smart target, so you see where a tap will go.
- **Arena.** Tap to shoot that spot; a hostile within a thumb's width snaps. Hold to keep firing.
- **SMOKE and FLASH.** If your other thumb is aiming, they go where it points. Otherwise SMOKE breaks the most urgent sniper lock, and FLASH turns to a channeling jammer, then a shielded breacher, then a locking sniper, then the nearest hostile.
- **A tap is never lost to the cooldown.** A tapped shot waits up to 0.35 s for the railshot coil.
- **Buzzer guard.** The report ignores taps for 0.9 s, so a thumb still hammering FIRE can't rematch or press anything.

All of the aim logic is pure and unit-tested in `src/game/touch.ts`. Portrait shows the whole arena with the thumbs below it; landscape gives a bigger arena.

## Gameplay

**Hostiles.** Each archetype has one silhouette and one counter:

| Hostile | Shape | Behaviour | Counter |
| --- | --- | --- | --- |
| Rusher | Chevron wedge | Fast flanker; rams the nearest live relay for 14 integrity | Railshot |
| Sightline Sniper | Diamond + laser | Settles on a perch, then paints a crimson laser that narrows over 1.3 s. A hit suppresses the drone for 1.2 s and resets your combo, or takes 12 integrity from a relay | Drop Smoke Veil across the beam (the lock breaks instantly and the sniper sweeps an amber search beam), break line of sight with a wall, or kill it first |
| EMP Jammer | Hex ring | Parks 150 px from a relay and drains 4.5 integrity/s through a pulsing tether | Arc Flash cancels the channel; three railshots kill it |
| Shield Breacher | Armoured kite | A front shield (±65°) deflects railshots; reaching a relay takes 28 integrity | Flank it, or Arc Flash it to crack the shield permanently and expose it for 3.5 s of 2× crit damage |
| Overclock Core | Rotating amber square | Bonus pickup, one per act, lasts 7 s | Grab it for +500, instant cooldown refresh and 3 s of Overdrive |

**Reticle arcs.** During live play two hairline arcs ride the aiming reticle, so your eyes stay on the fight: Smoke Veil on the left (mint, or crimson while a sniper is locking you) and Arc Flash on the right (blue). Each arc fills upward as the ability recharges, pops when ready, then fades to a faint resting state. A pip underneath shows the railshot: blue when charging or ready, wider and amber when the bolt pierces, crimson while you are suppressed. The arcs never appear in attract mode. They follow the mouse, gamepad or touch reticle, so keyboard-only play (no cursor) uses the dock.

**Combo.** Each kill extends a 2.6 s combo window. The multiplier is ×2 at 5 kills, ×3 at 10 and ×4 at 20. From ×3 up, and during Overdrive, the railshot pierces every hostile on its line. A railshot that kills two or more hostiles freezes the simulation for a 35 ms hit-stop (two 60 Hz ticks). A Smoke or Flash press made during the freeze goes off on the next tick.

**Tactical callouts.** Counter-plays pop a short monospace callout at the point of action. It rises and fades over 0.7 s, and at most four are on screen at once:

| Play | Callout | Effect |
| --- | --- | --- |
| Smoke Veil breaks a sniper lock | `LOCK BROKEN +250` | +250 flat bonus |
| Arc Flash cracks a Shield Breacher | `SHIELD CRACKED ×2` | shield gone, 2× crit damage for 3.5 s |
| Arc Flash cuts an EMP Jammer tether | `JAM CUT +200` | +200 flat bonus |
| Overclock Core pickup | `OVERDRIVE // CD RESET` | +500, cooldowns refreshed, 3 s Overdrive |

**Pitch escalation.** Each consecutive lock break starts higher, climbing a major chord from 880 Hz to the octave and beyond, until a sniper hits you. Each combo tier-up also starts higher (×2, ×3 and ×4 step up a G major triad). `M` mutes everything.

**Act stingers.** At 20 s and 45 s a 1.6-second broadcast banner opens across the upper-center arena (`ACT II // MID-ROUND SPLIT — SNIPERS & BREACHERS INBOUND`, `ACT III // CLUTCH OVERTIME — ALL RELAYS CONTESTED`) with a low-brass pulse. It never pauses the game, and it is painted under every hostile and sightline, so it cannot hide a threat. The timer lives in engine state, so it freezes with the world during hit-stop.

**Rank Pace.** When there is no ghost to race, the telemetry bar reads `RANK PACE` with the next score target and the points still needed: `NEXT: A 15,000`, then `NEXT: S 22,000`, then `NEXT: S+ 30,000`, then the current booth #1 score, and finally `BOOTH #1 PACE`. In the last 15 seconds the cell turns amber, so the queue behind the player can follow the chase.

### Ghost drone and split (`vs #1`)

On a Daily or `?seed=` run whose Booth Top 5 leader has a recorded run, you race it two ways.

**The drone.** The leader's run flies in the arena: a wireframe chevron tagged `#1 C9X`, replaying their position and aim, with a dotted trail behind it. A gold muzzle tick marks their shots, a dashed ring their veils and a short arc their flashes. In accessibility mode it is a dashed sky-blue silhouette with a yellow spine and tag, so shape tells it apart from your drone as well as colour. It sits under every relay, sightline and hostile, fades out if the leader's run was overrun, and `H` or a press on the split cell hides it. A Kiosk Mode timeout turns it back on for the next player.

**The split.** The same cell shows `GHOST SPLIT · C9X` (the leader's initials) and your lead or deficit:

| Cell | Meaning |
| --- | --- |
| `+1,420 vs #1` (emerald) | ahead of the #1 run at this second |
| `−680 vs #1` (amber) | behind it |
| `±0 vs #1` (white) | level |

Both scores are read at the same whole second, so replaying the #1 run input for input shows `±0` all the way. A run that was overrun early holds its final score. Once your match ends the cell reads `FINAL SPLIT`, comparing final scores. The ghost is fixed at drop-in, so locking your initials doesn't swap it under you. Open Play rolls new waves every run and never shows a split or a drone. Ladder entries from earlier versions keep working: v2.5 to v2.8 rows race on the split alone, and older rows have nothing to race.

**Tempo.** The match runs in three acts: Opening Contact (0–20 s), Mid-Round Split (20–45 s) and Clutch Overtime (45–60 s). Spawn gaps tighten in each act. In the last 10 seconds a heartbeat pulse plays and the arena edges pulse crimson.

**Ending.** The match ends early if all three relays are breached. If you survive the full 60.0 s you get:

- a Relay Integrity Bonus of 10 points per remaining integrity point (up to +3,000),
- the Zero-Breach Perfect Hold medal (+2,500) if no relay was breached,
- a rank from the final score: `S+` ≥ 30,000, `S` ≥ 22,000, `A` ≥ 15,000, `B` ≥ 8,000, otherwise `C`.

**Daily Booth Seed.** By default every cabinet plays the same UTC-day seed (for example `D0318-7F3A`), so two fans in line face the identical wave schedule, sniper perches and core drops. Open Play rolls a fresh seed. The ladder is keyed by event label and seed, so Daily and challenge runs only compete with runs on the same waves at the same event. Open Play runs share one ladder per event.

### Head-to-head challenge seeds

Add `?seed=C9-GDC27` to the URL and every screen opened with that link plays the same 60 seconds. The spawn schedule, lanes, spawn jitter and core drops all come from the code. The one thing your own play can change is where a sniper lands: it moves to a free perch, or skips, if you have left others alive. The challenge gets its own Top 5 ladder, and a Kiosk timeout switches the cabinet back to it.

**COPY CHALLENGE LINK** on any Match Report copies the `?seed=…&event=…` URL that replays that run's waves. Daily and Open Play runs get a `RUN-XXXXXXXX` code that carries their raw seed. If the browser blocks copying, the link is shown above the report's buttons for manual selection.

### Scan Challenge QR

The Match Report shows a `SCAN CHALLENGE` tile, and the downloaded card carries the same link bottom right. A phone camera opens it on the same waves under the same event label, with [touch controls](#touch-controls). Ladders are saved per browser: the cabinet keeps the booth's Top 5 and its champion's ghost, and the phone starts a ladder and ghost of its own.

A cabinet served from `localhost` or a LAN address, as in the [offline booth](#offline-booth-gdc-floor-or-lan) setup, points the code at the public build (`https://keyrook-labs.github.io/skyline9/`), because a phone can't reach those. **COPY CHALLENGE LINK** still copies the cabinet's own address.

`qr.ts` encodes UTF-8 byte mode in versions 1–40 with Reed-Solomon over GF(256), scores all eight masks with the standard penalty rules and keeps the 4-module quiet zone. It uses error correction level M, and drops to L only when that buys a bigger module: the standard link is V5-M at 3 px per module on screen and V4-L at 4 px on the card. Both tiles stay dark on white in accessibility mode.

## Booth mode and Kiosk Mode

Open the cabinet with `?booth=1` for an unattended booth monitor. The title, the prompt and the Booth Top 5 sit around the edges, and the autopilot plays the real engine behind them. It breaks sniper locks with smoke, flashes breacher shields and jammer tethers, ducks behind cover when a sniper locks it while the smoke is recharging, and rotates between the three relays when they are quiet. When its match ends, the next one starts. **COPY LINK · BOOTH MODE** on the normal attract screen copies a `?booth=1` link with the current event label and challenge seed.

Booth mode starts with Kiosk Mode on, and `K` toggles it on any cabinet. Kiosk Mode hides the dev footer, and after 20 s without input on the Match Report (or mid-match, if the player walks away) it returns to attract on the cabinet's home seed. Press `F` for fullscreen. Use the [Booth Broadcast OS](#booth-broadcast-os) URLs for live windows. Audio only starts after the first click or key press, and the autopilot is always silent. The game can't stop the display from sleeping, so set the booth PC's display sleep to never.

## Booth Broadcast OS

Three windows of one browser on one booth PC: the player's kiosk, a wall on an overhead screen, and a console for staff. Nothing crosses the network.

| Window | Open | What it does |
| --- | --- | --- |
| Kiosk | the game, usually with `?booth=1` | Publishes a snapshot about ten times a second while a match or the attract demo runs, once a second on the report, and at once on any screen, ladder or callout change. |
| Spectator Wall | `?screen=spectator` | Follows the kiosk. `C` switches the colorblind palette and `F` goes fullscreen. |
| Staff Ops | `?screen=ops` | Controls the event and seed and reads the ladder. |

**Setting up.** Open the kiosk and the two URLs above in separate windows without a `demo` parameter. Drag the wall to the overhead display and press `F`. Keep Staff Ops on the staff screen. Every window you watch must be visible, because browsers pause hidden tabs: the wall flies its demo while an idle kiosk is hidden, and shows **PAUSED** if a player's kiosk is.

**What the wall shows.** Live score and countdown (red in the last 10 seconds), act and combo, and a ghost pace bar: emerald when ahead of `#1`, amber when behind, with the champion to beat on attract and Rank Pace when there is no ghost. Then three relay pillars, a play-by-play (`LOCK BROKEN +250`, `SHIELD CRACKED ×2`, `JAM CUT +200`, `OVERDRIVE // CD RESET`, `COMBO ×4`, multi-kills, breaches and act breaks), the Booth Top 5 and a QR for the seed on screen.

**The demo.** With no kiosk, or with `&demo=1`, the wall flies the real engine with a deterministic autopilot, starting 24 seconds in, racing a champion on the booth's seed. It uses this browser's real ladder when it has runs. Otherwise it shows a `DEMO LADDER` of autopilot runs, marked **NOT SAVED**. The demo never writes to storage.

**Staff Ops.**

- **Push live.** A new event name or challenge seed reaches the kiosk and wall at once on attract. While a run or its report is on screen it is queued, so a run never moves to another ladder. The kiosk's URL updates too, so a reload keeps it.
- **Send kiosk to attract.** Takes a second click while a player is mid-run.
- **Export Top 5 CSV.** RFC 4180, with a byte-order mark for Excel. Cells that start like a spreadsheet formula are prefixed with `'`.
- **Reset event ladder.** Two clicks within 4 seconds. It clears the saved runs for the current event and seed only, including the #1 ghost.
- **Launch and copy.** Kiosk, wall and demo links, and the phone challenge URL.

**Limits.** `BroadcastChannel` and `localStorage` stay inside one browser profile on one computer, so a second laptop or a phone can't join the wall. Anyone at the booth keyboard can open `?screen=ops` without a password.

**Protocol.** `src/game/boothSync.ts` defines the messages (`STATE`, `HELLO`, `BYE`, `SET_CONFIG`, `TRIGGER_ATTRACT`, `CLEAR_LADDER`) and validates every one on receipt. Where `BroadcastChannel` is missing, the same messages travel as `storage` events on `skyline9.booth.mailbox.v1`.

## Accessibility mode

Press `C`, click `A11Y` in the dock, or open the game with `?cb=1`. The choice is saved in `localStorage`.

- **Okabe-Ito palette.** You, your relays and every win are sky blue (`#56B4E9`), hostiles vermillion (`#D55E00`), warnings and bonuses yellow (`#F0E442`). Nothing depends on telling red from green, and the ghost split always carries a `+`, `−` or `±` sign as well. The HUD, arena, legend and downloaded match card all follow.
- **Shape-coded hostiles.** Rusher: solid triangle. Sniper: long diamond. Breacher: heavy pentagon. Jammer: spoked hexagon. Each has a chalk keyline, and the legend on the attract screen shows the same shapes.
- **High-contrast reticle.** A thick white cross on a black keyline with a gold centre and heavier ability arcs.
- **Reduced motion.** Camera shake drops to 20%, the multi-kill flash and heartbeat throbbing are off, and nothing blinks.

## Match Report

The report shows score, rank, relays held, sniper locks broken with smoke, breachers cracked with flash, jams cut, peak combo, accuracy and time.

**Local event ladder.** The Top 5 runs for this event and seed, saved in this browser's `localStorage`. Your run is previewed in its slot while you type, then **LOCK** saves it, along with its 1 Hz score trace (up to 61 integers) for the split and its 10 Hz flight for the ghost drone. Only the #1 of a ladder keeps a flight. Only runs a person played appear: the attract demo and `?preview=results` can't be saved. Unclaimed rows read `OPEN SLOT`.

Under the stats sits the **60-second Match Telemetry** sparkline. The engine records one sample per second (`t`, weakest and mean relay integrity, combo, peak multiplier that second, and the tactical events that happened that second), from `t = 0` to `t = 60`, or to the exact breach time on an early loss. The sparkline plots mean relay integrity in cyan (weakest relay as a faint cyan line), the stepped combo multiplier in amber, act boundaries at 20 s and 45 s, and small ticks in a reserved top band for Smoke Lock Breaks (mint), Flash Cracks (white), Jam Cuts (blue) and Breaches (full-height crimson). The trace is pure engine data, so the same seed and inputs give the same chart, and a test checks that the tick counts match the match stats exactly.

**Ghost pace.** A second lane under the sparkline plots your score (solid) against the #1 run's (dashed) on one shared scale. A strip along its base is emerald for the seconds you were ahead and amber for the seconds you were behind. The #1 is the ghost you raced, fixed at drop-in. Without one (the first run on a seed, or Open Play) the lane shows your score alone.

**Replay inspector.** Hover or drag across either lane and a hairline cursor reads out that second in the telemetry header, for example `T+27s · RELAYS 84% · COMBO ×18 · SMOKE LOCK BREAK`, or with a ghost `T+45s · +1,420 vs #1 NOV · RELAYS 25% · COMBO ×8` (relay integrity is the mean of the three relays). With the timeline focused, `←` / `→` step one second (`Shift` for five) and `Home` / `End` jump to the ends. After an early overrun, everything past the breach reads the closing sample.

**Peak Clutch Highlights.** The strip picks one highlight per category, up to three. The highest combo at an Overdrive activation and the fastest Smoke Veil lock break lead the strip. A Shield Crack Streak counts consecutive cracks up to three seconds apart and points to its last crack. A zero-breach finish or a single shield crack can fill an open slot. Equal peaks go to the first occurrence. Highlights use fixed-tick event times and the surrounding one-second telemetry sample for the tactical readout.

### Match result card

**DOWNLOAD CARD (.PNG)** renders a 1200×675 card on an offscreen canvas: event badge, seed, date, rank crest, initials, final score, verdict, peak act, **Precision** (railshot accuracy), **Parry** (smoke lock breaks + flash cracks + jam cuts), **Chain** (peak combo), a 60-second score / threat sparkline, the `?seed=` code that replays the run and the **Scan Challenge** QR. Threat is the number of hostiles on the field each second; mint ticks mark parries and crimson lines mark breaches. Text that would overflow its column steps down in size, and unit tests check that every text run stays inside the card without overlaps, even with worst-case values.

**COPY RESULT** copies a plain-text summary for chat:

```
SKYLINE 9 // RELAY OVERRIDE · GDC 2027
C9X · RANK S+ · 35,611 PTS · PEAK ACT III · RELAYS HELD // CLUTCH SURVIVED
Precision 78% · Parry 3 · Chain ×67 · Relays 2/3
Beat it on the same waves: https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027
```

## Architecture

```
src/
  game/
    prng.ts         Mulberry32, FNV-1a, Daily Seed generator
    challenge.ts    ?seed= sanitizer, code → seed hash, replay and scan links
    qr.ts           ISO/IEC 18004 QR encoder for the report tile and the card
    types.ts        Readonly config + plain-data state + GameEvent union
    arena.ts        Walls, relays, perches; Liang-Barsky ray/rect, ray/circle smoke occlusion, nav
    engine.ts       Headless fixed-timestep (1/60 s) simulation, 1 Hz telemetry trace, 10 Hz ghost recorder, attract autopilot
    telemetry.ts    Pure sparkline + score-pace projection and replay-inspector readout
    ghost.ts        The booth #1 run: score trace and live split, flight codec and interpolation for the ghost drone
    a11y.ts         ?cb=1 flag, saved accessibility choice, reduced-motion shake damping
    gamepad.ts      Pure Gamepad API mapping: radial deadzone, buttons, edge detection, aim fallback
    touch.ts        Pure thumb controls: activation, floating stick, tap / hold / drag, smart aim and ability aim
    booth.ts        ?booth=1 flag, drop-in keys, Match Report key rules, D-pad initials, preview runs and the only path onto the ladder
    renderer.ts     DPR-scaled Canvas 2D: cached blueprint layer, ghost drone, telegraphs, reticle arcs, act stingers, minimap
    audio.ts        WebAudio synth (gesture-gated, mutable): railshot, smoke hiss, flash sweep, lock hum, combo and lock-break escalation, act brass, heartbeat
    matchCard.ts    Result card: data model → layout → canvas paint, PNG export, Copy Result text
    leaderboard.ts  localStorage Top 5 per event + seed with the #1's ghost flight, ?event= sanitizer
    boothSync.ts    Booth Broadcast OS: validated messages, BroadcastChannel / storage transport, kiosk snapshot, wall state, CSV
    boothDemo.ts    The Spectator Wall's autopilot demo
    engine.test.ts     214 tests for simulation, reporting, controls and presentation
    boothSync.test.ts   51 tests for the broadcast layer
    cup.test.ts         14 Mini-Cup tests
    duel.test.ts         5 duel tests
  boothSuite.test.ts     5 launcher, layout and meter tests
  mcp/
    server.ts          Six-tool Junie MCP server
    server.test.ts     17 tests including the bundled Node subprocess
  App.tsx           44 px telemetry bar, canvas stage, attract overlay, Match Report, 36 px ability dock; publishes to the booth channel
  SpectatorWall.tsx ?screen=spectator, the overhead broadcast wall
  OpsConsole.tsx    ?screen=ops, the booth staff console
  TouchDeck.tsx     The thumb deck overlay (pointer events → touch.ts state)
  Mark.tsx, QrSvg.tsx, clipboard.ts  Brand glyph, QR symbol and copy fallback shared by the screens
  main.tsx          Picks the game, the wall or the console from ?screen=
  styles.css        Cabinet chrome (palette tokens, hairlines, square corners) and the .is-touch phone layouts
  booth.css         Wall and console layouts, every rule under .wall or .ops
```

The engine never touches the DOM, `Math.random` or the wall clock. `step(state, input)` advances exactly one 1/60 s tick and appends `GameEvent`s, which the renderer turns into particles and the audio layer turns into sound. Given the same seed and the same inputs, a match replays bit-for-bit, and the test suite asserts this. See [`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md) for the reasoning and the math.

Runtime dependencies: `react`, `react-dom`, `lucide-react` (a few small UI icons) and self-hosted `@fontsource` Space Grotesk and JetBrains Mono (latin subsets, so the cabinet works offline).

## Submission kit

- [`JUDGE.md`](JUDGE.md): the 30-second judge path
- [`AI_SHOWCASE.md`](AI_SHOWCASE.md): the AI workflow story, for the Best AI-Powered Workflow Story bonus
- [`docs_dev/ARCHITECTURE.svg`](docs_dev/ARCHITECTURE.svg): module diagram
- `docs_dev/screenshot-attract.png`, `docs_dev/screenshot-gameplay.png`, `docs_dev/screenshot-results.png`: 1280×800 headless Chrome captures (the gameplay and results frames come from real mouse + keyboard sessions driven over the Chrome DevTools Protocol)
- `docs_dev/screenshot-matchcard.png`: a 1200×675 result card downloaded from the game in the same kind of session
- `docs_dev/screenshot-mobile.png`: touch play on an emulated 844×390 phone (2× pixel ratio) with real touch events
- `docs_dev/screenshot-spectator.png`, `docs_dev/screenshot-ops.png`: the wall and the console following a live kiosk in another window of the same headless Chrome
- [`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md): design rationale, determinism, occlusion math, game feel
- [`docs_dev/DEMO_SCRIPT.md`](docs_dev/DEMO_SCRIPT.md): beat sheet for a demo video under 3 minutes
- [`docs_dev/DEVPOST_SUBMISSION.md`](docs_dev/DEVPOST_SUBMISSION.md): ready-to-paste Devpost fields
- [`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md): JetBrains run configurations, Junie guidelines and traceable verification loops
- [`THIRD_PARTY_LICENSES.txt`](THIRD_PARTY_LICENSES.txt): every third-party notice in the build (SIL OFL 1.1 fonts, React, Lucide, build runtime)
- `.idea/runConfigurations/` (**Dev Server**, **Run Tests**, **Build Pages**) and `.junie/guidelines.md`: open the folder in WebStorm or IntelliJ IDEA and run them from the Run widget

## License

Code: MIT, see [LICENSE](LICENSE). The bundled Space Grotesk and JetBrains Mono fonts are under the SIL Open Font License 1.1, and the bundled libraries under MIT and ISC. [THIRD_PARTY_LICENSES.txt](THIRD_PARTY_LICENSES.txt) carries every notice and ships with the game as `docs/THIRD_PARTY_LICENSES.txt`.
