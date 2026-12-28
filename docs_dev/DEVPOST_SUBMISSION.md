# Devpost submission: ready-to-paste fields

**Project name:** SKYLINE 9 // RELAY OVERRIDE

**Category:** Category 3: Event Mini Game

**Tagline (≤ 200 chars):** A 60-second tactical reflex arcade game for the Cloud9 booth: hold three Sky-Relays, smoke sniper locks, flash shields, then share a link that gives a rival the exact same waves.

**Built with:** TypeScript, React 19, Vite, HTML5 Canvas 2D, Web Audio API, Gamepad API, Vitest, localStorage, JetBrains WebStorm run configurations, JetBrains Mono (font)

**Try it:** `docs/index.html` via GitHub Pages (static bundle, relative paths, works offline). Head-to-head: add `?seed=C9-GDC27&event=GDC+2027`. Booth cabinet: add `&booth=1`.

---

## Inspiration

At a LAN or GDC booth, the game on the monitor competes with casters, music and a queue. Most of the people looking at the screen are spectators, not players. We wanted a game that a fan learns in five seconds, finishes in sixty, and whose rank a crowd can read from two metres away. We also wanted the booth screen to stay busy when nobody is playing.

## What it does

You pilot an Interceptor Drone and defend three Sky-Relay beacons (ALPHA, CENTER, BRAVO) for 60.0 seconds against five readable archetypes:

- **Rusher** (chevron wedge): a fast flanker that rams the nearest relay.
- **Sightline Sniper** (diamond): paints a crimson laser that narrows over 1.3 s. Drop a **Carbon Smoke Veil** across it to break the lock on the spot.
- **EMP Jammer** (hex ring): parks and drains a relay through a tether. An **Arc Flash Pulse** cuts the channel.
- **Shield Breacher** (armoured kite): its front shield deflects railshots. Flank it, or flash it to crack the shield and score 2× crits.
- **Overclock Core** (bonus drop): +500 points, both cooldowns refreshed, and 3 s of Overdrive.

Counter-plays pop short tactical callouts at the point of action: `LOCK BROKEN +250`, `SHIELD CRACKED ×2`, `JAM CUT +200` and `OVERDRIVE // CD RESET`. They fade over 0.7 s, and no more than four show at once. Once someone on the event ladder has a score to beat, the telemetry bar shows a live split against that #1 run (`+1,420 vs #1`, `−680 vs #1`). Until then a `RANK PACE` cell counts down to the next rank (`NEXT: S 22,000`), turning amber in the last 15 seconds so the crowd can follow the chase.

Kills chain a combo up to ×4. At ×3 the railshot pierces, and a multi-kill triggers a 35 ms hit-stop. Consecutive smoke lock breaks climb a major chord, and each combo tier-up starts higher. Hairline **reticle arcs** show Smoke Veil, Arc Flash and railshot state where the player is already looking. The match runs in three acts: Opening Contact, Mid-Round Split and Clutch Overtime. A 1.6-second **broadcast stinger** with a low-brass pulse calls each act break, and a heartbeat runs for the last 10 seconds. Survivors earn a Relay Integrity Bonus, a Zero-Breach Perfect Hold medal and a rank from S+ to C.

Booth features:

- a **live ghost split**: each Top 5 run keeps a 1 Hz score trace, and anyone playing the same event and seed sees their lead or deficit against the #1 run at the same second, emerald when ahead and amber when behind;
- an **accessibility mode** (`C`, the `A11Y` dock toggle or `?cb=1`): the Okabe-Ito colorblind-safe palette, hostiles told apart by shape (triangle, diamond, pentagon, hexagon), a high-contrast reticle, camera shake at 20% and no flashing;
- an **attract mode** in which a deterministic autopilot plays the real engine live, ducking behind cover from sniper locks and rotating between relays;
- a **booth mode** (`?booth=1`): a broadcast layout around the live demo, **PRESS ANY KEY OR GAMEPAD START**, and Kiosk Mode on;
- a **Daily Booth Seed**, so every cabinet and every fan in line gets the same 60 seconds;
- **head-to-head challenge seeds**: every screen opened with `?seed=C9-GDC27` plays the same spawn schedule, lanes and core drops. **Copy Challenge Link** on the Match Report shares any run, Daily and Open Play included;
- a one-glance **controls keycap strip** on the attract screen: `WASD` Move · `LMB` Railshot · `Space / LB` Smoke Veil · `E / RB` Flash · Gamepad Plug & Play;
- a **local event ladder**: the Top 5 booth runs for this event and seed, with 3-character arcade initials typed on the keyboard or dialled on a D-pad, shown on the attract screen and the Match Report;
- **instant rematch**: `R` on the Match Report, or `Start` on a pad;
- a **60-second Match Telemetry sparkline** on the Match Report: relay integrity (cyan), combo multiplier (amber) and ticks for every smoke lock break, flash crack, jam cut and breach;
- a **replay inspector** on that sparkline: hover, drag or arrow-key to any second and read it back (`T+27s · RELAYS 84% · COMBO ×18 · SMOKE LOCK BREAK`);
- a **downloadable 1200×675 match result card** (event badge, seed, rank crest, peak act, Precision / Parry / Chain and a 60-second score / threat sparkline), plus **Copy Result** for a text summary with the challenge link;
- **plug-in gamepad support** (Xbox / DualSense, standard mapping): left stick moves, right stick aims, `RT`/`A` fires, `LB`/`X` smokes, `RB`/`Y` flashes, `Start`/`A` drops in and rematches, the D-pad dials initials and `X` locks them, with a `PAD` dock indicator;
- a **configurable booth label** via `?event=GDC+2027`, shown on the attract screen and the result card, and used to key the ladder;
- a **Kiosk Mode** that hides dev chrome and returns to attract after 20 s idle;
- full **one-hand glide / touch** controls.

## How we built it

- `engine.ts`: a pure, headless 1/60 s fixed-timestep simulation. It has no DOM, no `Math.random` and no clock. Randomness is a Mulberry32 state held inside the game state, and the wave schedule is generated up front from the seed.
- `arena.ts`: Liang–Barsky segment-vs-rect tests for cover walls, a quadratic segment-vs-circle test for smoke occlusion, and one-hop corner-node steering.
- `renderer.ts`: a DPR-scaled Canvas 2D renderer with a cached blueprint layer, narrowing sniper telegraphs, smoke clouds, directional sparks, event-sized screen shake, a tactical minimap, the reticle cooldown arcs and the act stingers. In accessibility mode it swaps palette and silhouettes and holds every blink steady.
- `audio.ts`: a WebAudio synth that starts only after a user gesture, can be muted, and stays silent without errors where WebAudio is missing. It covers the railshot transient, a band-passed smoke hiss, the flash sweep, a sniper-lock hum, pentatonic combo chimes, rising lock-break and tier-up chords, the low-brass act pulse and the clutch heartbeat. It never uses speech synthesis.
- `challenge.ts`: sanitizes `?seed=` to 16 characters of `A-Z 0-9 -`, hashes it (FNV-1a) into the match seed, and builds the `?seed=…&event=…` replay link and the `?booth=1` booth link.
- `matchCard.ts`: a pure data model and a pure layout (every text run with its fitted box), then one canvas paint pass that exports the 1200×675 PNG.
- `leaderboard.ts` and `booth.ts`: a localStorage Top 5 keyed by event and seed, with stored rows re-validated on read, and the pure key rules for drop-in, rematch and D-pad initials.
- `ghost.ts` and `a11y.ts`: pure functions for the 1 Hz score trace, the split against the #1 run and the saved `?cb=1` choice. Ladder entries saved by v2.4 load unchanged.
- `telemetry.ts`: the engine samples relay integrity, combo, peak multiplier, score, hostiles on the field and tactical events at 1 Hz; pure functions project them for the Match Report SVG and the result card, and a pure lookup drives the replay inspector.
- `gamepad.ts`: pure Gamepad API mapping (0.18 radial deadzone with rescale, analog trigger threshold, edge-triggered abilities, aim fallback from right stick to left stick to nearest visible hostile). The App polls `navigator.getGamepads()` once per frame and turns it into the same `InputFrame` the keyboard produces, so the engine stays deterministic.
- **JetBrains workflow:** shared run configurations (**Dev Server**, **Run Tests**, **Build Pages**) in `.idea/runConfigurations/` and agent rules in `.junie/guidelines.md`. See `docs_dev/JETBRAINS_AI_WORKFLOW.md`.
- **123 Vitest tests** cover the ghost split (trace persistence, pre-v2.5 entries, tampered traces, ahead / behind / tied / no-trace, and an identical replay reading `±0` on every tick), accessibility mode (`?cb=1` parsing, persistence, shake damping in the renderer, palette tokens under simulated protanopia and deuteranopia), the match card (data model, rank, peak act, score / threat sparkline, a 1200×675 layout with every text run inside the frame and no overlaps at worst-case values, every run painted), the event ladder (event + seed keys, persistence, sorting, Top 5 cap, 3-character initials, tampered storage), booth mode (`?booth=1` parsing and links, drop-in keys, `R` rematch rules, D-pad initials and pad menu edges), the autopilot (pure decisions, ducking behind cover, relay rotation), the act stingers, the reticle arcs, the replay inspector, challenge seeds (matching codes give identical waves even for two play styles, hostile strings are sanitized, shared links replay exactly), hit-stop and input buffering, audio safety, gamepad mapping, the 1 Hz telemetry trace, `?event=` sanitization, PRNG determinism, ray-wall and ray-smoke occlusion, sniper locks, shields, jammers, combo tiers, win and loss conditions, the Next-Rank Pace ladder, callouts and a CSS hygiene check (palette tokens present, no radius above 2 px, no glow, no blur).
- **v2.5 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle on localhost with `?seed=C9-GDC27&event=GDC+2027`. A v2.4-format ladder row with no trace left the cell on `RANK PACE`. Scripted keyboard and mouse play then locked one run and raced its ghost: the split read ahead, behind and level during live play, and `FINAL SPLIT` equalled the final score minus the #1 run's. `?cb=1` switched the palette and stopped CSS blinking, survived a reload without the parameter, and toggled with `C` and the dock button; a full match and a downloaded card rendered in the colorblind palette. `?booth=1` ran the attract autopilot. No element left the viewport or clipped its text, with zero console errors and zero HTTP errors.
- **v2.4 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle with `?seed=C9-GDC27&event=GDC+2027&booth=1`. Scripted mouse and keyboard play ran full matches from the booth attract screen. Initials were typed and tapped, and dialled on a scripted gamepad; the Top 5 ranked the runs and survived reloads; the downloaded card was a 1200×675 PNG; Copy Result put the summary on the clipboard; `R` and pad `Start` rematched; and the kiosk returned to attract after 20 s. No element left the viewport or clipped its text (also checked at 1920×1080), with zero console errors and zero HTTP errors.
- **v2.1 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) with a scripted standard-mapping gamepad: `Start` dropped in, the left stick moved the drone, `RT` fired, `LB` and `RB` triggered smoke and flash, the `PAD` indicator appeared and disappeared with zero dock shift, no element left the viewport on the attract, gameplay or Match Report screens, and EXPORT CARD PNG produced a valid 1200×630 PNG.
- **v2.3 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle with `?seed=C9-GDC27&event=GDC+2027`. Scripted mouse and keyboard play ran full 60 s matches: the low-brass pulse was scheduled at 20 s and 45 s, both stingers and the reticle arcs rendered, and on the Match Report the replay inspector returned the matching second for all 60 hover positions and stepped with the arrow keys. No scrollbars, zero console errors and zero HTTP errors.
- **v2.2 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle with `?seed=C9-GDC27&event=GDC+2027`. A real keyboard and mouse session played a full 60 s match: `Space` threw smoke, a `Space` held from the drop-in did not, Copy Challenge Link received the exact replay URL, and a link minted from a Daily run replayed its seed. No element left the viewport and no label wrapped, with zero console errors and zero HTTP errors.
- **Browser QA (v1.1):** a headless Chrome session (`--mute-audio`) driven over the DevTools Protocol clicks the drop-in prompt, checks that the timer counts down from 60.0 s and the audio context unlocks only after the gesture, plays a full match with real WASD, left-click railshots, `Q` and `E`, then saves a tag and exports the score card. The run logged 0 console errors and 0 uncaught exceptions, and the export produced a valid 1200×630 PNG blob.

## Challenges we ran into

- **Making smoke feel instant.** The lock has to break on the frame the veil lands, not the next tick. Occlusion is checked both when the veil is deployed and on every sniper update.
- **Hit-stop must not eat inputs.** The freeze lives inside the engine, so a Smoke press during those two ticks would have vanished. The engine now holds it for the first live tick.
- **Being fair to the stat.** A lock lost because the player ducked behind a wall is *not* counted as a "lock broken with smoke". Only real veil plays count.
- **Splitting fairly.** Comparing a live score with a stored one mid-second flatters whoever moved last. Both sides are read at the same whole second, and Open Play, where every run has new waves, never shows a split.
- **Keeping attract mode alive and honest.** The demo bot is a pure function of game state, with a small deterministic aim wobble so it misses sometimes. A demo loop replays identically, and an idle player is overrun in about 25 seconds, which the tests assert.

## Accomplishments that we're proud of

- The match is bit-for-bit reproducible from seed plus inputs, which is what makes the shared Daily Seed and head-to-head links fair.
- Each hostile has one silhouette, one telegraph and one counter, so a first-time player can read it from the legend.
- The whole cabinet fits 1280×800 above the fold with no scrollbars and no modals.

## What we learned

Booth games are designed for the spectators as much as for the player. Telegraph timing, colour semantics and the length of the restart loop mattered more than adding content.

## What's next for SKYLINE 9

- A cabinet-to-cabinet Daily Seed board over a local network
- Visual ghost replays of the top run (the v2.5 split tracks its score, not its path), using the existing determinism: store inputs, replay through the same engine
- QR code on the result card that links to the booth's social page

## Originality statement

All names, units, maps, shapes, colours-by-meaning and sounds are original to this project. It contains no third-party game IP, no sample or image assets, and no speech synthesis. Fonts are open source (Space Grotesk, JetBrains Mono; SIL OFL). Code is MIT licensed.
