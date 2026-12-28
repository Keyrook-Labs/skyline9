# Devpost submission: ready-to-paste fields

**Project name:** SKYLINE 9 // RELAY OVERRIDE

**Category:** Category 3: Event Mini Game

**Tagline (≤ 200 chars):** A 60-second tactical reflex arcade game for the Cloud9 booth: hold three Sky-Relays, smoke sniper locks, flash shields, then share a link that gives a rival the exact same waves.

**Built with:** TypeScript, React 19, Vite, HTML5 Canvas 2D, Web Audio API, Gamepad API, Vitest, localStorage, JetBrains WebStorm run configurations, JetBrains Mono (font)

**Try it:** `docs/index.html` via GitHub Pages (static bundle, relative paths, works offline). Head-to-head: add `?seed=C9-GDC27&event=GDC+2027`.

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

Counter-plays pop short tactical callouts at the point of action: `LOCK BROKEN +250`, `SHIELD CRACKED ×2`, `JAM CUT +200` and `OVERDRIVE // CD RESET`. They fade over 0.7 s, and no more than four show at once. A Next-Rank Pace cell in the telemetry bar counts down to the next rank (`NEXT: S 22,000`) and then to the booth #1 score, and it turns amber in the last 15 seconds so the crowd can follow the chase.

Kills chain a combo up to ×4. At ×3 the railshot pierces, and a multi-kill triggers a 35 ms hit-stop. Consecutive smoke lock breaks climb a major chord, and each combo tier-up starts higher. Hairline **reticle arcs** show Smoke Veil, Arc Flash and railshot state where the player is already looking. The match runs in three acts: Opening Contact, Mid-Round Split and Clutch Overtime. A 1.6-second **broadcast stinger** with a low-brass pulse calls each act break, and a heartbeat runs for the last 10 seconds. Survivors earn a Relay Integrity Bonus, a Zero-Breach Perfect Hold medal and a rank from S+ to C.

Booth features:

- an **attract mode** in which a deterministic autopilot plays the real engine live;
- a **Daily Booth Seed**, so every cabinet and every fan in line gets the same 60 seconds;
- **head-to-head challenge seeds**: every screen opened with `?seed=C9-GDC27` plays the same spawn schedule, lanes and core drops, on its own Top-10 board. **Copy Challenge Link** on the Match Report shares any run, Daily and Open Play included;
- a one-glance **controls keycap strip** on the attract screen: `WASD` Move · `LMB` Railshot · `Space / LB` Smoke Veil · `E / RB` Flash · Gamepad Plug & Play;
- a **3-letter tag** on a per-seed Top-10 board;
- a **60-second Match Telemetry sparkline** on the Match Report: relay integrity (cyan), combo multiplier (amber) and ticks for every smoke lock break, flash crack, jam cut and breach;
- a **replay inspector** on that sparkline: hover, drag or arrow-key to any second and read it back (`T+27s · RELAYS 84% · COMBO ×18 · SMOKE LOCK BREAK`);
- a **one-click PNG score card** (1200×630) carrying the same sparkline and the booth event label;
- **plug-in gamepad support** (Xbox / DualSense, standard mapping): left stick moves, right stick aims, `RT`/`A` fires, `LB`/`X` smokes, `RB`/`Y` flashes, `Start`/`A` drops in and plays again, with a `PAD` dock indicator;
- a **configurable booth label** via `?event=GDC+2027`, shown on the attract screen and the score card;
- a **Kiosk Mode** that hides dev chrome and returns to attract after 20 s idle;
- full **one-hand glide / touch** controls.

## How we built it

- `engine.ts`: a pure, headless 1/60 s fixed-timestep simulation. It has no DOM, no `Math.random` and no clock. Randomness is a Mulberry32 state held inside the game state, and the wave schedule is generated up front from the seed.
- `arena.ts`: Liang–Barsky segment-vs-rect tests for cover walls, a quadratic segment-vs-circle test for smoke occlusion, and one-hop corner-node steering.
- `renderer.ts`: a DPR-scaled Canvas 2D renderer with a cached blueprint layer, narrowing sniper telegraphs, smoke clouds, directional sparks, event-sized screen shake, a tactical minimap, the reticle cooldown arcs and the act stingers.
- `audio.ts`: a WebAudio synth that starts only after a user gesture, can be muted, and stays silent without errors where WebAudio is missing. It covers the railshot transient, a band-passed smoke hiss, the flash sweep, a sniper-lock hum, pentatonic combo chimes, rising lock-break and tier-up chords, the low-brass act pulse and the clutch heartbeat. It never uses speech synthesis.
- `challenge.ts`: sanitizes `?seed=` to 16 characters of `A-Z 0-9 -`, hashes it (FNV-1a) into the match seed, and builds the `?seed=…&event=…` replay link.
- `scorecard.ts` and `leaderboard.ts`: an offscreen 1200×630 PNG card, and a localStorage Top-10 partitioned by seed with deterministic booth rivals.
- `telemetry.ts`: the engine samples relay integrity, combo, peak multiplier and tactical events at 1 Hz; one pure projection function feeds both the Match Report SVG and the PNG card, and a pure lookup drives the replay inspector.
- `gamepad.ts`: pure Gamepad API mapping (0.18 radial deadzone with rescale, analog trigger threshold, edge-triggered abilities, aim fallback from right stick to left stick to nearest visible hostile). The App polls `navigator.getGamepads()` once per frame and turns it into the same `InputFrame` the keyboard produces, so the engine stays deterministic.
- **JetBrains workflow:** shared run configurations (**Dev Server**, **Run Tests**, **Build Pages**) in `.idea/runConfigurations/` and agent rules in `.junie/guidelines.md`. See `docs_dev/JETBRAINS_AI_WORKFLOW.md`.
- **93 Vitest tests** cover the act stingers (Act II on the 20 s tick and Act III on the 45 s tick, 1.6 s decay, held during hit-stop, one cue each), the reticle arcs (hidden outside live play, cooldown fractions, pierce, suppression and lock colours), the replay inspector (second lookup across 0–60 s, callout formatting, early-overrun clamping, identical on replay), challenge seeds (matching codes give identical waves even for two different play styles, different codes differ, hostile strings are sanitized, shared links replay exactly), the two-tick hit-stop decay and input buffering, audio safety without WebAudio, mute and pitch escalation, gamepad deadzone, button mapping, edge detection and aim fallback; the 1 Hz telemetry trace (61 samples on a full run, deterministic, event ticks reconciled with match stats, early-loss close-out); sparkline bounds; `?event=` sanitization; the score card telemetry strip; PRNG determinism, ray-wall and ray-smoke occlusion, sniper locks broken by smoke, shield deflection and flash cracks, jammer drain and cancel, tactical bonuses, combo tiers and piercing, the 60 s win condition and early loss, the Next-Rank Pace ladder, callout capping and stacking, score card layout (every text run inside the 1200×630 frame, no overlaps, all data present), leaderboard sorting and partitions, autopilot decisions, and a CSS hygiene check (palette tokens present, no radius above 2 px, no glow, no blur).
- **v2.1 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) with a scripted standard-mapping gamepad: `Start` dropped in, the left stick moved the drone, `RT` fired, `LB` and `RB` triggered smoke and flash, the `PAD` indicator appeared and disappeared with zero dock shift, no element left the viewport on the attract, gameplay or Match Report screens, and EXPORT CARD PNG produced a valid 1200×630 PNG.
- **v2.3 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle with `?seed=C9-GDC27&event=GDC+2027`. Scripted mouse and keyboard play ran full 60 s matches: the low-brass pulse was scheduled at 20 s and 45 s, both stingers and the reticle arcs rendered, and on the Match Report the replay inspector returned the matching second for all 60 hover positions and stepped with the arrow keys. No scrollbars, zero console errors and zero HTTP errors.
- **v2.2 browser QA:** headless Chrome at 1280×800 (`--mute-audio`) serving the `docs/` bundle with `?seed=C9-GDC27&event=GDC+2027`. A real keyboard and mouse session played a full 60 s match: `Space` threw smoke, a `Space` held from the drop-in did not, Copy Challenge Link received the exact replay URL, and a link minted from a Daily run replayed its seed. No element left the viewport and no label wrapped, with zero console errors and zero HTTP errors.
- **Browser QA (v1.1):** a headless Chrome session (`--mute-audio`) driven over the DevTools Protocol clicks the drop-in prompt, checks that the timer counts down from 60.0 s and the audio context unlocks only after the gesture, plays a full match with real WASD, left-click railshots, `Q` and `E`, then saves a tag and exports the score card. The run logged 0 console errors and 0 uncaught exceptions, and the export produced a valid 1200×630 PNG blob.

## Challenges we ran into

- **Making smoke feel instant.** The lock has to break on the frame the veil lands, not the next tick. Occlusion is checked both when the veil is deployed and on every sniper update.
- **Hit-stop must not eat inputs.** The freeze lives inside the engine, so a Smoke press during those two ticks would have vanished. The engine now holds it for the first live tick.
- **Being fair to the stat.** A lock lost because the player ducked behind a wall is *not* counted as a "lock broken with smoke". Only real veil plays count.
- **Keeping attract mode alive and honest.** The demo bot is a pure function of game state, with a small deterministic aim wobble so it misses sometimes. A demo loop replays identically, and an idle player is overrun in about 25 seconds, which the tests assert.

## Accomplishments that we're proud of

- The match is bit-for-bit reproducible from seed plus inputs, which is what makes the shared Daily Seed and head-to-head links fair.
- Each hostile has one silhouette, one telegraph and one counter, so a first-time player can read it from the legend.
- The whole cabinet fits 1280×800 above the fold with no scrollbars and no modals.

## What we learned

Booth games are designed for the spectators as much as for the player. Telegraph timing, colour semantics and the length of the restart loop mattered more than adding content.

## What's next for SKYLINE 9

- A cabinet-to-cabinet Daily Seed board over a local network
- Ghost replays of the top run, using the existing determinism (store inputs, replay through the same engine)
- QR code on the score card that links to the booth's social page

## Originality statement

All names, units, maps, shapes, colours-by-meaning and sounds are original to this project. It contains no third-party game IP, no sample or image assets, and no speech synthesis. Fonts are open source (Space Grotesk, JetBrains Mono; SIL OFL). Code is MIT licensed.
