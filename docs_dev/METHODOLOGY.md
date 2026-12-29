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
| A public, comparable result | A Daily Seed shared by every cabinet, `?seed=` challenge links for head-to-head play, a scan-to-challenge QR (§8), a local Top 5 ladder per event and seed, the #1 run's ghost drone and live split (§6), and a downloadable 1200×675 result card. |
| The queue outlasts the cabinet | The QR opens the same waves on the fan's phone, with thumb controls (§9). |
| Not every player sees red against green | Accessibility mode (§7): Okabe-Ito hues, hostile shapes told apart by corner count, a bold reticle and reduced motion, one key or `?cb=1` away. |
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

## 6. Ghost drone and split

A rank target tells a player how far they have to go. A split against the current #1 tells them, and the queue behind them, whether they are winning right now.

- **Trace.** Each ladder entry stores the score at every whole second, `trace[t]` for `t = 0 … 60`, at most 61 integers. It comes from the same 1 Hz telemetry the Match Report plots. The closing sample of an overrun lands on the next whole second and holds from there. A full run's last value includes the end-of-match bonuses.
- **Split.** At time `t` the HUD shows `Δ = score(⌊t⌋) − trace[⌊t⌋]`. Both sides are read at the same whole second, so a frame-for-frame replay of the #1 run reads `±0` from start to finish, which a test checks on every tick. Once the match is over, both are read at second 60: final score against final score.
- **When there is a ghost.** Only on a seeded ladder (Daily or `?seed=` challenge) whose #1 entry has a trace. Open Play shares one ladder across random seeds, so a split there would compare different waves. In both cases, and for entries saved before v2.5, the cell shows the Next-Rank `RANK PACE` ladder.
- **Fixed at drop-in.** The ghost is read once when the match starts, so locking your own initials never swaps the target under your final split.
- **Storage.** Traces are kept only for the Top 5 of each ladder; ranks 6–50 keep their score without one. Stored traces are untrusted: anything other than 1–61 finite, non-negative numbers is dropped, and the row stays.
- **On the report.** The HUD split is gone the moment the match ends, so the Match Report keeps the whole race: your score curve and the ghost's (dashed) on one scale, topped by the higher of the two, plus a strip marking each second as ahead or behind. Scrubbing reads `Δ` at that second. A run overrun mid-second is compared at the next whole second, the same rule the trace is stored with, so a replay of the #1 run reads `±0` at every second, early losses included.

### The ghost drone

A number tells the queue who is ahead. A second drone shows them why: where the champion was, what they aimed at and when they threw a veil.

- **Flight.** The engine samples the drone ten times per second of match time (`t = k / 10`, `k = 0 … 600`): position, aim, and the strongest action in that window (shot, then smoke, then flash). Samples are keyed to match time, so hit-stop freezes never skew them.
- **Storage.** `encodePose` packs each sample into 24 bits (x 9, y 8, aim 5, action 2) as four base64url characters: 2,406 characters for a full run. Only the #1 of each ladder keeps its flight. If `localStorage` is full, flights are dropped before any score. A stored flight needs the format tag, whole samples and at most 601 of them; anything else is dropped and the row stays.
- **Playback.** Position is linear between samples and aim turns along the shortest arc. Over a full 60 s autopilot run the replayed position stays under 2 px from the original on average and always within 12 px (the drone's radius), which a test checks at every 1/60 s step.
- **Out of the way.** The ghost is painted over the floor and walls and under relays, sightlines, hostiles and your own drone, so it can't hide a threat. A #1 run that was overrun fades out a second after it ended. `H`, or a press on the split cell, hides it.

## 7. Accessibility mode

`C`, the dock's `A11Y` toggle, or `?cb=1` turns it on, and `localStorage` remembers it.

| Meaning | Default | Accessibility mode (Okabe-Ito) |
| --- | --- | --- |
| You, your relays | `#00AEEF` blue | `#56B4E9` sky blue |
| A counter landed, ahead of #1 | `#18D49E` mint | `#56B4E9` sky blue |
| Hostile | `#FF3B4E` crimson | `#D55E00` vermillion |
| Warning, bonus, behind #1 | `#F5A623` amber | `#F0E442` yellow |

The default palette's weak spot is mint against crimson: under simulated protanopia and deuteranopia (Machado et al. 2009) the two are only 33–35 ΔE apart. Sky blue against vermillion stays at 89 or more. A test holds every friendly / hostile / warning pair above 30 ΔE in normal, protan and deutan vision, and each of those hues at 4.5:1 contrast or better on the arena floor.

Colour is never the only cue:

- hostiles are told apart by outline: rusher a solid triangle, sniper a long diamond, breacher a heavy pentagon, jammer a spoked hexagon, each inside a chalk keyline;
- the split always carries its sign (`+`, `−`, `±`);
- the reticle is a thick white cross on a black keyline with heavier ability arcs.

Reduced motion keeps 20% of the camera shake, removes the multi-kill flash, the clutch and critical-relay throbbing, the flash-pulse and thruster flicker and every CSS and canvas blink. Cues that used to blink stay lit.

## 8. Challenge QR

A link on a booth screen or in a shared image is only useful if a fan can open it without typing. The Match Report and the result card therefore carry the run's challenge link as a QR code.

- **What it encodes.** `?seed=…&event=…` on the cabinet's own address when a phone can reach it. From `file:`, `localhost`, a bare machine name or a private network address it uses the public build instead. The longest link a sanitized seed and event label can produce on that build is about 140 bytes.
- **Encoder.** `qr.ts` follows ISO/IEC 18004: byte mode, versions 1–40, levels L and M, Reed-Solomon over GF(256) with polynomial `0x11D`, block interleaving, finder, timing, alignment, format and version patterns, and all eight masks scored with the four penalty rules.
- **Level and size.** A bigger module scans from further away, so the encoder takes level M unless L allows a larger whole-pixel module in the same box. The standard link becomes V5-M at 3 px per module in the 135 px report tile and V4-L at 4 px in the 164 px card tile. If a module would be under 2 px, no code is drawn.
- **Contrast.** Carbon on white with at least 4 quiet modules on every side, in the default and the accessibility palette.
- **Verification.** The unit tests read challenge-link symbols (versions 1–10, every mask, both levels) back with a separate decoder that checks both format copies, requires zero Reed-Solomon syndromes in every block and checks terminator and padding. One symbol is pinned module for module to Apple's CoreImage encoder, and version capacities are checked up to V40. The suite has 200 tests.

## 9. Touch controls: from the booth QR to a phone

The QR code is only worth scanning if the phone that opens it can play. Before v2.7 a finger could only drag the drone toward itself (Glide) while firing, so moving and aiming were one gesture and counter-play depended on the small dock buttons.

**One engine, one input shape.** The thumbs produce the same `InputFrame` as the keyboard and gamepad. `engine.ts` has no touch code; the one edit is that the breacher's shield angle is now exported for smart aim. The seed therefore gives a phone the same waves, and the same inputs replay the same match, which a test checks by playing a full thumb-driven match twice.

**Stick.** `v = radialDeadzone((thumb − base) / 52 px, 0.14)`, the gamepad's function with a smaller deadzone because glass has no spring drift. Magnitude ramps from 0 at the deadzone edge to 1 at 52 px and never exceeds 1. When the thumb passes the rim, the base trails it along the same line, so a reversal starts at once. At full tilt the drone moves exactly as it does with the keyboard.

**Stick zone.** The stick wants the lower left, which is where ALPHA sits in landscape. A fixed percentage box covered it, so a press held on ALPHA became a stick instead of a shot. The zone is now sized from the arena's letterbox: it ends 20 px short of ALPHA's hull (the smallest phones keep a 112 px minimum, which still clears it) and covers the lower 60% of the stage.

**Gestures.** A press on FIRE is *pending* until it travels 12 px (*aim*) or lasts 160 ms (*auto*). Lifted while pending, it owes one smart shot. A press in the stick zone lifted within 220 ms without travelling is an arena tap. A tapped shot is buffered for up to 0.35 s, so tapping during the 0.2 s coil cooldown doesn't lose it, while a shot blocked for longer (early in a 1.2 s suppression, say) is dropped instead of firing late.

**Smart aim.** A thumb on glass can't point as finely as a mouse, so a tap without a direction needs a target. The rule is short enough to predict:

1. Candidates are hostiles with a clear line from the drone: no cover wall and no smoke cloud between. Railshots do pass through smoke, but the assist doesn't see through it, so shooting into a veil stays a deliberate, manual play. A cloud the drone is standing in is ignored, or smoking a sniper lock would blind the player who did it.
2. A sniper mid-lock comes first: on the drone before on a relay, then by lock progress.
3. Then hostiles the bolt can damage, nearest first. A shielded breacher facing the drone ranks behind them, using the engine's own ±65° test.

A drag on FIRE or a finger on the arena overrides all of it. An arena tap snaps only to a visible hostile within 36 CSS px of the finger.

**Ability aim.** Smoke lands at the aim point and Flash is a cone, so a button press needs a direction too. With no thumb aiming, Smoke goes 70 units from the drone toward a sniper locking it (the autopilot's throw), or onto the nearest point of a relay sightline if the 320 px throw reaches it. Flash turns to a channeling jammer, then a shielded breacher, then a locking sniper, then the nearest hostile in range. An ability step holds the railshot so the bolt doesn't follow the ability's aim. A press made during a hit-stop freeze is held and aimed on the first live tick.

**When the deck shows.** `?touch=1`, or `(pointer: coarse)`, or a touch since the last mouse or key input. A desktop matches none of them. All touch styles are scoped to `.cab.is-touch` or to elements only the deck renders, which a test enforces on the stylesheet.

**Layout.** Below the cabinet's 1280×800, the dock gives way to the deck, the top bar compacts and the report scrolls with its actions pinned. In portrait the whole 16:9 arena sits above the thumbs, so they never cover a threat; landscape gives a bigger arena with the pads at its sides.

