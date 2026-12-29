# Devpost submission: ready-to-paste fields

**Project name:** SKYLINE 9 // RELAY OVERRIDE

**Category:** Category 3: Event Mini Game

**Tagline (≤ 200 chars):** A 60-second Cloud9 booth arcade: race the #1 pilot's ghost drone on an overhead crowd wall, then scan to play the same waves on your phone. Runs a whole booth with no Wi-Fi.

**Built with:** TypeScript, React 19, Vite, HTML5 Canvas 2D, Web Audio API, Gamepad API, Pointer Events, BroadcastChannel, Vitest, localStorage, JetBrains WebStorm run configurations, JetBrains Mono (font)

**Try it:** https://keyrook-labs.github.io/skyline9/ (static bundle, no login). Head-to-head: add `?seed=C9-GDC27&event=GDC+2027`, lock a run, press `R` and race its ghost drone. Booth cabinet: add `&booth=1`. Overhead wall: `?screen=spectator&demo=1`. Staff console: `?screen=ops`. Phone: scan the Match Report's QR (or add `?touch=1` on a desktop). Judges: `JUDGE.md` in the repo.

**Offline booth:** `python3 -m http.server 8080 -d docs` (or `npx serve docs`), then open `http://localhost:8080`. Serve it over HTTP: Chrome blocks ES modules on `file://`. The QR codes still point at the live HTTPS build, so phones can join at once.

---

## Inspiration

At a LAN or GDC booth, the game on the monitor competes with casters, music and a queue. Most of the people looking at the screen are spectators, not players. We wanted a game that a fan learns in five seconds, finishes in sixty, and whose rank a crowd can read from two metres away. We also wanted the booth screen to stay busy when nobody is playing.

## What it does

**Booth Broadcast OS: one PC, three screens, no Wi-Fi.** The player's cabinet drives an **overhead Crowd Broadcast Wall** (jumbotron score and clock, ghost pace against `#1`, relay pillars, tactical play-by-play, Booth Top 5 and a scan-to-race QR) and a **Booth Staff Ops** console (push a new event and tournament seed live, export the Top 5 as CSV, two-click ladder reset, send the kiosk to attract). They talk over the browser's `BroadcastChannel`, so a dead GDC Wi-Fi changes nothing. A judge can see the whole wall in one tab with `?screen=spectator&demo=1`.

**Live Visual Ghost Drone Replay: the booth champion's drone flies beside you.** Lock the #1 spot and the next player on that event and seed races your holographic ghost: a translucent wireframe drone tagged `#1 C9X`, flying the path you flew, with a dotted trail and marks for your shots, veils and flashes. The crowd sees where the champion was at this exact second, and the top bar says who is ahead.

You pilot an Interceptor Drone and defend three Sky-Relay beacons (ALPHA, CENTER, BRAVO) for 60.0 seconds against five readable archetypes:

- **Rusher** (chevron wedge): a fast flanker that rams the nearest relay.
- **Sightline Sniper** (diamond): paints a crimson laser that narrows over 1.3 s. Drop a **Carbon Smoke Veil** across it to break the lock on the spot.
- **EMP Jammer** (hex ring): parks and drains a relay through a tether. An **Arc Flash Pulse** cuts the channel.
- **Shield Breacher** (armoured kite): its front shield deflects railshots. Flank it, or flash it to crack the shield and score 2× crits.
- **Overclock Core** (bonus drop): +500 points, both cooldowns refreshed, and 3 s of Overdrive.

Counter-plays pop short tactical callouts at the point of action: `LOCK BROKEN +250`, `SHIELD CRACKED ×2`, `JAM CUT +200` and `OVERDRIVE // CD RESET`. They fade over 0.7 s, and no more than four show at once. Once someone on the event ladder has a score to beat, the #1 run's drone flies in the arena and the telemetry bar shows a live split against it (`+1,420 vs #1`, `−680 vs #1`). Until then a `RANK PACE` cell counts down to the next rank (`NEXT: S 22,000`), turning amber in the last 15 seconds so the crowd can follow the chase.

Kills chain a combo up to ×4. At ×3 the railshot pierces, and a multi-kill triggers a 35 ms hit-stop. Consecutive smoke lock breaks climb a major chord, and each combo tier-up starts higher. Hairline **reticle arcs** show Smoke Veil, Arc Flash and railshot state where the player is already looking. The match runs in three acts: Opening Contact, Mid-Round Split and Clutch Overtime. A 1.6-second **broadcast stinger** with a low-brass pulse calls each act break, and a heartbeat runs for the last 10 seconds. Survivors earn a Relay Integrity Bonus, a Zero-Breach Perfect Hold medal and a rank from S+ to C.

Booth features:

- an **overhead Crowd Broadcast Wall** (`?screen=spectator`) sized to be read from across the booth, following the live cabinet about ten times a second, with its own autopilot demo when no cabinet is open;
- a **Staff Ops console** (`?screen=ops`) for the event name, tournament seed, CSV export, ladder reset and launch links;
- **offline multi-window sync** over `BroadcastChannel`, with `localStorage` events as the fallback and every message validated;
- **Live Visual Ghost Drone Replay**: the #1 run is recorded as a 10 Hz flight (2.4 KB) and replayed in the arena for whoever plays the same event and seed next, with a `+ / − vs #1` split beside it. It is painted under relays, sniper lasers and hostiles, so it never hides one. `H` or a tap on the split hides it;
- **Cabinet-to-Phone QR handoff**: the scanned page plays at once with a thumb deck (floating stick, FIRE, SMOKE, FLASH with cooldown rings). A FIRE tap goes to the sniper that is locking or the nearest visible hostile, a drag aims by hand, and tapping the arena shoots that spot. Portrait and landscape, no app, no install;
- a **Scan Challenge QR** on the Match Report and on the downloaded result card: a phone camera opens the same event and the same 60 seconds, generated by our own zero-dependency ISO/IEC 18004 encoder;
- **ghost pace curves** in the 60 s telemetry inspector: your score against the #1 run's (dashed), who led each second, and the exact split at any second you scrub to;
- a **live ghost split**: each Top 5 run keeps a 1 Hz score trace, and anyone on that cabinet playing the same event and seed sees their lead or deficit against the #1 run at the same second, emerald when ahead and amber when behind;
- an **accessibility mode** (`C`, the `A11Y` dock toggle or `?cb=1`): the Okabe-Ito colorblind-safe palette, hostiles told apart by shape (triangle, diamond, pentagon, hexagon), a high-contrast reticle, camera shake at 20% and no flashing;
- an **attract mode** in which a deterministic autopilot plays the real engine live, ducking behind cover from sniper locks and rotating between relays;
- a **booth mode** (`?booth=1`): a broadcast layout around the live demo, **PRESS ANY KEY OR GAMEPAD START**, and Kiosk Mode on;
- a **Daily Booth Seed**, so every cabinet and every fan in line gets the same 60 seconds;
- **head-to-head challenge seeds**: every screen opened with `?seed=C9-GDC27` plays the same spawn schedule, lanes and core drops. **Copy Challenge Link** on the Match Report shares any run, Daily and Open Play included;
- a one-glance **controls keycap strip** on the attract screen: `WASD` Move · `LMB` Railshot · `Space / LB` Smoke Veil · `E / RB` Flash · Gamepad Plug & Play;
- a **local event ladder**: the Top 5 booth runs for this event and seed, with 3-character arcade initials typed on the keyboard or dialled on a D-pad, shown on the attract screen and the Match Report. Autopilot runs can't be saved to it, so the demo bot can never become the champion ghost;
- **instant rematch**: `R` on the Match Report, or `Start` on a pad;
- a **60-second Match Telemetry sparkline** on the Match Report: relay integrity (cyan), combo multiplier (amber) and ticks for every smoke lock break, flash crack, jam cut and breach;
- a **replay inspector** on that sparkline: hover, drag or arrow-key to any second and read it back (`T+27s · RELAYS 84% · COMBO ×18 · SMOKE LOCK BREAK`);
- a **downloadable 1200×675 match result card** (event badge, seed, rank crest, peak act, Precision / Parry / Chain and a 60-second score / threat sparkline), plus **Copy Result** for a text summary with the challenge link;
- **plug-in gamepad support** (Xbox / DualSense, standard mapping): left stick moves, right stick aims, `RT`/`A` fires, `LB`/`X` smokes, `RB`/`Y` flashes, `Start`/`A` drops in and rematches, the D-pad dials initials and `X` locks them, with a `PAD` dock indicator;
- a **configurable booth label** via `?event=GDC+2027`, shown on the attract screen and the result card, and used to key the ladder;
- a **Kiosk Mode** that hides dev chrome and returns to attract after 20 s idle;
- a **one-hand Glide** mode: the drone flies to the cursor, or to the finger held on a phone's arena, ALPHA included.

## How we built it

- `engine.ts`: a pure, headless 1/60 s fixed-timestep simulation. It has no DOM, no `Math.random` and no clock. Randomness is a Mulberry32 state held inside the game state, and the wave schedule is generated up front from the seed. It samples the drone's position, aim and actions ten times a second of match time for the ghost.
- `arena.ts`: Liang–Barsky segment-vs-rect tests for cover walls, a quadratic segment-vs-circle test for smoke occlusion, and one-hop corner-node steering.
- `renderer.ts`: a DPR-scaled Canvas 2D renderer with a cached blueprint layer, narrowing sniper telegraphs, smoke clouds, directional sparks, event-sized screen shake, a tactical minimap, the reticle cooldown arcs, the act stingers and the ghost drone. In accessibility mode it swaps palette and silhouettes, draws the ghost dashed and holds every blink steady.
- `audio.ts`: a WebAudio synth that starts only after a user gesture, can be muted, and stays silent without errors where WebAudio is missing. It covers the railshot transient, a band-passed smoke hiss, the flash sweep, a sniper-lock hum, pentatonic combo chimes, rising lock-break and tier-up chords, the low-brass act pulse and the clutch heartbeat. It never uses speech synthesis.
- `challenge.ts`: sanitizes `?seed=` to 16 characters of `A-Z 0-9 -`, hashes it (FNV-1a) into the match seed, and builds the `?seed=…&event=…` replay link and the `?booth=1` booth link.
- `matchCard.ts`: a pure data model and a pure layout (every text run with its fitted box), then one canvas paint pass that exports the 1200×675 PNG.
- `boothSync.ts`: the Booth Broadcast OS protocol. The kiosk publishes plain-data snapshots, throttled to ~10 Hz and sent at once on screen, ladder or callout changes. Every message is validated on receipt. A Staff Ops config push is queued while a run or its report is on screen, so a run never moves to another ladder. `boothDemo.ts` flies the wall's demo on the real engine and never writes to storage.
- `leaderboard.ts` and `booth.ts`: a localStorage Top 5 keyed by event and seed, with stored rows re-validated on read, and the pure key rules for drop-in, rematch and D-pad initials. `booth.ts` is also the only path onto the ladder, and it refuses autopilot runs.
- `qr.ts`: a pure ISO/IEC 18004 encoder (byte mode, versions 1–40, levels M and L, Reed-Solomon over GF(256), all eight masks). `challenge.ts` points the code at the public build when the cabinet is served from localhost or a LAN address.
- `touch.ts`: pure thumb controls. It decides when the deck shows (`?touch=1`, `(pointer: coarse)` or a real touch), turns the stick into the same deadzoned vector a gamepad gives, sizes the landscape stick zone so it stops short of the ALPHA relay, classifies tap, hold and drag, and picks smart and ability targets through line of sight. `TouchDeck.tsx` only records pointer events, and the App builds the same `InputFrame`, so the engine has no touch code and seeds play alike on every device.
- `ghost.ts` and `a11y.ts`: pure functions for the 1 Hz score trace and split, the ghost flight (a 24-bit-per-sample codec, validation of stored strings and shortest-arc interpolation) and the saved `?cb=1` choice. Ladder entries saved by v2.4 to v2.8 load unchanged.
- `telemetry.ts`: the engine samples relay integrity, combo, peak multiplier, score, hostiles on the field and tactical events at 1 Hz; pure functions project them for the Match Report SVG (including the score-pace lane against the #1 run) and the result card, and a pure lookup drives the replay inspector.
- `gamepad.ts`: pure Gamepad API mapping (0.18 radial deadzone with rescale, analog trigger threshold, edge-triggered abilities, aim fallback from right stick to left stick to nearest visible hostile). The App polls `navigator.getGamepads()` once per frame and turns it into the same `InputFrame` the keyboard produces, so the engine stays deterministic.
- **JetBrains workflow:** shared run configurations (**Dev Server**, **Run Tests**, **Build Pages**) in `.idea/runConfigurations/` and agent rules in `.junie/guidelines.md`. See `docs_dev/JETBRAINS_AI_WORKFLOW.md`.
- **Verification (v3.0):**
  - **242 Vitest specs** on the headless engine and pure modules: `BroadcastChannel` delivery and the storage fallback, message validation, spectator state, Staff Ops commands and CSV escaping, plus bit-for-bit replay, occlusion math, ghost flight capture, compact round trip, tamper and oversize rejection, v2.8 ladder compatibility, interpolation accuracy at every tick of a 60 s run and the ghost drawn in both palettes, ladder integrity (an autopilot preview can't write storage, rank or become the ghost), touch gestures and the landscape stick zone, the QR encoder (matched module for module against Apple's CoreImage encoder), gamepad mapping, match card layout and shipped third-party licenses.
  - **Headless Chrome on the built bundle:** three windows at once (kiosk, wall, console) with real mouse-and-keyboard play over the Chrome DevTools Protocol, and a frozen-clock pixel comparison that shows gameplay unchanged from v2.9.1 apart from the version tag. Earlier releases ran mouse-and-keyboard matches, touch play on an emulated 844×390 phone, and a sweep of 19 viewports from 360×640 to 1920×1080 (attract, racing with the ghost on and off, report) with 0 px page overflow. Apple Vision decodes the challenge QR off the report screenshot.
  - **0 console errors, 0 off-host requests, 0 CVEs** (`npm audit --omit=dev`).

## Challenges we ran into

- **Making thumbs fair without playing the game for you.** A tap needs a target, so the assist takes a locking sniper first, then the nearest hostile it can actually hurt, and never through a wall or a veil. Aim by drag or arena tap stays manual.
- **Making smoke feel instant.** The lock has to break on the frame the veil lands, not the next tick. Occlusion is checked both when the veil is deployed and on every sniper update.
- **Hit-stop must not eat inputs.** The freeze lives inside the engine, so a Smoke press during those two ticks would have vanished. The engine now holds it for the first live tick.
- **Being fair to the stat.** A lock lost because the player ducked behind a wall is *not* counted as a "lock broken with smoke". Only real veil plays count.
- **A ghost that never gets in the way.** A second drone on screen could hide a laser. The ghost is painted under relays, sightlines and hostiles, stays translucent, and one key hides it.
- **Fitting a flight into the ladder.** A raw 60 s flight is about 2,400 numbers. Each 10 Hz sample packs into 24 bits, so a run costs 2.4 KB and only each ladder's #1 keeps one.
- **Keeping screens honest.** A browser stops animation frames in hidden tabs. Snapshots say when the kiosk window is hidden, so the wall shows its demo instead of a frozen attract screen, and a run in progress reads PAUSED.
- **Splitting fairly.** Comparing a live score with a stored one mid-second flatters whoever moved last. Both sides are read at the same whole second, and Open Play, where every run has new waves, never shows a split.
- **Keeping attract mode alive and honest.** The demo bot is a pure function of game state, with a small deterministic aim wobble so it misses sometimes. A demo loop replays identically, and an idle player is overrun in about 25 seconds, which the tests assert.

## Accomplishments that we're proud of

- The match is bit-for-bit reproducible from seed plus inputs, which is what makes the shared Daily Seed and head-to-head links fair.
- The champion's run flies beside the next player from 2.4 KB of stored data, within 12 px of the original path at every 60 Hz tick.
- Each hostile has one silhouette, one telegraph and one counter, so a first-time player can read it from the legend.
- The whole cabinet fits 1280×800 above the fold with no scrollbars and no modals.

## What we learned

Booth games are designed for the spectators as much as for the player. Telegraph timing, colour semantics and the length of the restart loop mattered more than adding content.

## What's next for SKYLINE 9

- A cabinet-to-cabinet Daily Seed board over a local network
- Booth-wide ghosts: sync the champion's flight to phones over the booth LAN

## Originality statement

All names, units, maps, shapes, colours-by-meaning and sounds are original to this project. It contains no third-party game IP, no sample or image assets, and no speech synthesis. Fonts are SIL OFL 1.1 (Space Grotesk, JetBrains Mono) and the bundled libraries are MIT or ISC (React, Lucide, build runtime): [full notices](https://keyrook-labs.github.io/skyline9/THIRD_PARTY_LICENSES.txt), also [`THIRD_PARTY_LICENSES.txt`](../THIRD_PARTY_LICENSES.txt) in the repo. Code is MIT licensed.
