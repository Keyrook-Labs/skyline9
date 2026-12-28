# Methodology

## 1. Why a 60-second arcade loop fits a live esports booth

A booth has constraints that a living-room game doesn't:

- **The line moves.** A fan gets about 90 seconds at the cabinet. With a fixed 60.0 s match and a one-key restart, throughput is predictable: roughly 40 players an hour per cabinet, including tag entry.
- **Most viewers aren't playing.** For every player there are three to ten people watching over their shoulder, often from two metres away, with music and casters in the background. Every threat therefore has to be readable without sound and without reading text.
- **Players are new.** Nobody reads a tutorial at a booth. Each hostile has one silhouette, one behaviour and one counter, and the attract screen shows that legend while the demo bot plays the counters live.
- **The screen has to look alive when nobody is playing.** Attract mode runs the real engine with an autopilot, so passers-by see the actual game rather than a looping video. The autopilot smokes and flashes its counters, ducks behind cover when a sniper locks it during a smoke cooldown, and rotates between quiet relays, so the demo keeps moving.

The design choices follow from these constraints:

| Constraint | Choice |
| --- | --- |
| Readable from two metres | 7-colour palette with fixed meanings: blue = you and your relays, crimson = hostile, amber = bonus or warning, mint = a counter landed, chalk = neutral. No hue is used decoratively. |
| No reading required | Shape-first enemies (chevron, diamond, hex ring, kite + shield arc). Telegraphs are geometric: the sniper's laser band narrows from 18 px to 2 px over 1.3 s, so the watching crowd can feel the timing. |
| Short sessions with a skill ceiling | Combo tiers (×2 / ×3 / ×4) unlock a piercing railshot at ×3, so a good player's last 15 seconds look visibly different from a beginner's. |
| A public, comparable result | A Daily Seed shared by every cabinet, `?seed=` challenge links for head-to-head play, a local Top 5 ladder per event and seed, and a downloadable 1200×675 result card. |
| Booth staff aren't developers | `?booth=1` opens the broadcast attract layout with Kiosk Mode on: dev chrome is hidden and the cabinet returns to attract after 20 s idle. `K` toggles Kiosk Mode, `F` goes fullscreen. Audio starts only after a user gesture, and the demo bot never makes sound. |

### Counter-play matrix

Each ability has a primary job, so every press is a readable decision:

| | Railshot | Smoke Veil | Arc Flash |
| --- | --- | --- | --- |
| Rusher | kills (1 HP) | slows 50% | stuns |
| Sightline Sniper | kills (2 HP) | **breaks lock instantly** and confuses it for 1.6 s | resets the lock |
| EMP Jammer | kills (3 HP) | slows | **cancels the channel** |
| Shield Breacher | deflected from the front (±65°) | slows | **cracks the shield** and exposes it for 3.5 s of 2× crits |

## 2. Determinism

The engine (`src/game/engine.ts`) is a pure fixed-timestep simulation:

- `step(state, input)` advances exactly 1/60 s. The browser loop is a classic accumulator: it adds real frame time and runs whole steps, capped at 6 per frame so a background tab doesn't cause a spiral of catch-up steps.
- The engine never calls `Math.random()`, never reads `Date.now()` or `performance.now()`, and never touches the DOM. All randomness comes from a Mulberry32 state stored *inside* `GameState` as a plain number, so a state snapshot fully describes the match.
- The wave schedule is generated up front from the seed (`buildSchedule`) with a separate Mulberry32 stream. As a result, the schedule doesn't depend on what the player does: two fans on the same Daily Seed see the same rushers from the same lanes at the same times, whatever happened earlier in their runs.
- The Daily Seed is `FNV-1a("SKYLINE9::RELAY-OVERRIDE::" + UTC date)`. Using the UTC date means every cabinet at a venue agrees on the seed regardless of the machine's timezone.
- A challenge seed is `FNV-1a("SKYLINE9::CHALLENGE::" + code)`, where the code is the sanitized `?seed=` value. Links copied from Daily or Open Play runs use `RUN-XXXXXXXX`, which carries the 32-bit seed itself.

Mulberry32, for reference:

```ts
next = (state + 0x6d2b79f5) | 0;
t = Math.imul(next ^ (next >>> 15), 1 | next);
t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
value = ((t ^ (t >>> 14)) >>> 0) / 2^32;
```

It uses only 32-bit integer operations through `Math.imul`, so it returns the same values on every JS engine.

Cosmetic effects (sparks, screen shake) live in the renderer and may use `Math.random`, because nothing in the renderer feeds back into the simulation.

The test suite checks determinism directly: two full bot-played matches on the same seed must produce deeply equal `MatchResult`s and identical frame counts.

## 3. Line-of-sight and smoke occlusion math

All sightlines are segments `P(t) = A + t(B − A)`, `t ∈ [0, 1]`.

**Ray vs cover wall (axis-aligned rect): Liang–Barsky.** For the four slab boundaries, with `p = (−dx, dx, −dy, dy)` and `q = (Ax − xmin, xmax − Ax, Ay − ymin, ymax − Ay)`:

- if `p_i = 0` and `q_i < 0`, the segment is parallel to that boundary and outside it, so it misses;
- otherwise `t = q_i / p_i`; entering boundaries (`p_i < 0`) raise `t0`, leaving boundaries lower `t1`;
- if `t0 > t1`, the segment misses; otherwise `t0` is the entry parameter.

Railshots use the smallest `t0` across walls as the bolt endpoint. Sniper locks and flash pulses use it as a boolean blocker.

**Ray vs smoke (circle `C`, radius `r`).** Substitute P(t) into `|P − C|² = r²`:

```
a = |B − A|²,   b = 2 (A − C)·(B − A),   c = |A − C|² − r²
t = (−b − √(b² − 4ac)) / 2a
```

- `c ≤ 0`: the segment starts inside the smoke, so it is occluded (`t = 0`).
- discriminant `< 0`: the line misses the circle.
- otherwise the first root is a hit only if `0 ≤ t ≤ 1`. If `c > 0`, both roots have the same sign, so a negative first root means the circle is behind the start point.

**Lock-breaking rule.** Every tick, for each sniper with a live lock, the engine tests the segment sniper→target against every active smoke circle. The check also runs at the moment a veil is deployed, so the lock breaks on the same frame the smoke lands. If smoke occludes the sightline, the lock is *broken*: `locksBroken++`, and the sniper becomes confused and sweeps an amber search beam for 1.6 s. If a wall occludes it (the player ducked behind cover), the lock is only *lost*: it resets quietly and no counter is credited. This split keeps the stat honest. "Locks broken with smoke" only counts actual veil plays.

**Breacher shield.** The shield blocks a bolt with direction `d` when `facing · (−d) > cos 65°`, which means the bolt hits the front arc.

**Navigation.** Enemies fly straight at their goal when the corridor (walls inflated by the mover's radius) is clear. Otherwise they head for the wall-corner nav node that minimises `|from→node| + |node→goal|` among visible nodes, re-planning every 0.25 s. Circle-vs-rect push-out lets them slide along walls they graze.

## 4. Game feel

- **Railshot:** hitscan, so there is no projectile lag. Each shot applies 4 px of visual recoil and a 70 px/s backward impulse on the drone, draws a 0.14 s fading trace (amber when piercing), and throws directional sparks at the impact point.
- **Hit-stop:** a railshot that kills two or more hostiles freezes the simulation for 35 ms, which is two ticks at 60 Hz. The freeze happens inside the deterministic engine, so it is reproducible and the 60 s clock doesn't count it. Smoke or Flash pressed during the freeze fires on the first live tick.
- **Screen shake:** sized by event (kill 1.6 px, multi-kill 4, suppressed 6, relay breach 9) with exponential decay. Small enough not to blur telemetry.
- **Telegraphs before damage:** the sniper's narrowing beam and closing reticle, the jammer's animated tether with packets flowing *out of* the relay, the breacher's chalk shield arc, and a crimson ring at every spawn.
- **Audio** is all synthesized:
  - Railshot: square-wave chirp, high-passed noise click and sub thump.
  - Smoke Veil: 0.9 s band-passed noise hiss sweeping down.
  - Arc Flash: sawtooth sweep from 220 Hz to 2.4 kHz.
  - Sniper lock: a continuous low-passed sawtooth whose pitch rises with lock progress.
  - Combo chimes: climb a C-major pentatonic scale, so long chains always sound consonant.
  - Lock breaks: each consecutive break starts a step higher up a major chord (880 Hz, then the third, fifth and octave) until a sniper hits the drone. Tier-ups climb a G major triad.
  - Act breaks: a detuned low-brass swell (saws plus a fifth through a low-pass) on G2 for Act II and E2 for Act III, in step with the 1.6 s stinger.
  - Clutch heartbeat: plays once per second from 10 s remaining and twice per second from 4 s.
- **Clutch Overtime:** in the last 10 s the timer turns crimson, the HUD rule turns crimson, and the arena vignette pulses with the heartbeat.

## 5. Visual language

The look is meant to resemble a piece of tournament hardware rather than a web dashboard:

- matte carbon surfaces with 1 px hairlines and square corners (the CSS test fails on any `border-radius` above 2 px);
- no blur, glow or drop shadows (also enforced by tests);
- tabular JetBrains Mono for every number, so digits don't jitter as they change;
- a blueprint grid with coordinate ticks, corner brackets and hatched cover walls on the arena;
- one accent per meaning, never decorative gradients. The only gradients are the attract-screen legibility scrim and the clutch vignette.
