# SKYLINE 9 // RELAY OVERRIDE

> **Play Now (60fps Browser Arcade, 0 login):** **[https://keyrook-labs.github.io/skyline9/](https://keyrook-labs.github.io/skyline9/)** · **Custom Booth Label:** [`?event=GDC+2027`](https://keyrook-labs.github.io/skyline9/?event=GDC+2027)

A 60-second top-down tactical reflex arcade game built for a **Cloud9 fan booth** at GDC or an esports LAN. Entry for the Cloud9 x JetBrains *Sky's The Limit* Hackathon 2026, Category 3 (Event Mini Game).

You fly an Interceptor Drone and hold three Sky-Relay beacons (`ALPHA`, `CENTER`, `BRAVO`) for 60.0 seconds against five hostile archetypes. A run takes about a minute, the controls can be learned from the screen in seconds, and the crowd behind the player can read every threat from across the booth.

All names, units, shapes and sounds are original. The project uses no third-party game IP and no sample or image assets: every visual is drawn on Canvas 2D or as inline SVG, and every sound is synthesized with WebAudio.

![Attract mode at 1280×800](docs_dev/screenshot-attract.png)

![Live gameplay at 1280×800: piercing railshot, Smoke Veil, a confused sniper's search beam, a LOCK BROKEN +250 callout and the ACT II tick strip](docs_dev/screenshot-gameplay.png)

![Match Report with the 60-second Match Telemetry sparkline](docs_dev/screenshot-results.png)

## Run it

```bash
npm install
npm run dev          # http://localhost:5173
npm run typecheck    # tsc --strict, no emit
npm test             # Vitest: 65 headless engine / gamepad / telemetry / leaderboard / score card / CSS tests
npm run build        # typecheck + production bundle in dist/
npm run build:pages  # static GitHub Pages bundle in docs/ (+ docs/.nojekyll)
```

The `docs/` bundle uses relative paths (`--base=./`), so it works from GitHub Pages, from a USB stick, or from any static file server on the booth PC.

URL hooks for booth setup, screenshots, demos and QA:

| URL | Effect |
| --- | --- |
| `?event=GDC+2027` | Sets the booth event label shown in the attract subtitle and on the exported score card (header and footer). Upper-cased, limited to letters, digits, space and `' . - # / + & :`, cut to 24 characters. Defaults to `SKY’S THE LIMIT 2026`. |
| `?warm=30` | Fast-forwards the attract-mode demo bot by 30 simulated seconds before the first frame. |
| `?preview=results` | Plays a full Daily Seed match with the bot and opens the Match Report card. |
| `?qa` | Exposes a read-only `window.__SKYLINE9_QA__()` state probe (screen, timer, player, hostiles, stats, audio state) for headless browser QA. It never writes to the simulation. |

## Controls

| Action | Mouse + keyboard | Gamepad (Xbox / DualSense) | One-hand / touch |
| --- | --- | --- | --- |
| Move | `WASD` / arrow keys | Left stick (0.18 radial deadzone) | `G` toggles **Glide**: the drone flies toward the cursor and holds a 120 px standoff |
| Aim | Mouse cursor | Right stick; if untouched, the left stick direction, then the nearest visible hostile | Cursor / finger |
| Precision Railshot | Left click / `Space` (hold to auto-fire) | `RT` or `A` (hold to auto-fire) | Tap / click |
| Carbon Smoke Veil (8 s cooldown) | Right click / `Q` (lands at the cursor, max 320 px throw) | `LB` or `X` (lands at the reticle) | Tap the **SMOKE VEIL** dock slot |
| Arc Flash Pulse (10 s cooldown) | `Shift` / `E` (55° cone, 340 px) | `RB` or `Y` | Tap the **ARC FLASH** dock slot |
| Drop in / Play again | `Space` / click | `Start` or `A` | Tap |
| Daily Seed / Open Play | `N` or the mode buttons on the attract screen | — | Mode buttons |
| SFX on/off | `M` | Dock toggle |
| Booth Kiosk Mode | `K` | Dock toggle |
| Fullscreen | `F` | Dock toggle |
| Quit to attract | `Esc` | — |

On the Match Report screen, type a 3-character tag, press `Enter` to save it, and press `Space` (or `Start` / `A` on a pad) to play again.

**Gamepad.** Plug in any controller that the browser reports with the standard mapping. Browsers only expose a pad after its first button press; from then on a `PAD` indicator lights up next to `KEYS` in the dock. Its slot is reserved even when no pad is connected, so the dock never shifts. The stick owns the aim reticle until the mouse moves again, so a mixed booth setup (pad for the player, mouse for staff) works without a toggle. Gamepad input also counts as activity for the Kiosk idle timer. The mapping is pure code in `src/game/gamepad.ts` and is unit-tested with plain objects.

## Gameplay

**Hostiles.** Each archetype has one silhouette and one counter:

| Hostile | Shape | Behaviour | Counter |
| --- | --- | --- | --- |
| Rusher | Chevron wedge | Fast flanker; rams the nearest live relay for 14 integrity | Railshot |
| Sightline Sniper | Diamond + laser | Settles on a perch, then paints a crimson laser that narrows over 1.3 s. A hit suppresses the drone for 1.2 s and resets your combo, or takes 12 integrity from a relay | Drop Smoke Veil across the beam (the lock breaks instantly and the sniper sweeps an amber search beam), break line of sight with a wall, or kill it first |
| EMP Jammer | Hex ring | Parks 150 px from a relay and drains 4.5 integrity/s through a pulsing tether | Arc Flash cancels the channel; three railshots kill it |
| Shield Breacher | Armoured kite | A front shield (±65°) deflects railshots; reaching a relay takes 28 integrity | Flank it, or Arc Flash it to crack the shield permanently and expose it for 3.5 s of 2× crit damage |
| Overclock Core | Rotating amber square | Bonus pickup, one per act, lasts 7 s | Grab it for +500, instant cooldown refresh and 3 s of Overdrive |

**Combo.** Each kill extends a 2.6 s combo window. The multiplier is ×2 at 5 kills, ×3 at 10 and ×4 at 20. From ×3 up, and during Overdrive, the railshot pierces every hostile on its line. A railshot that kills two or more hostiles freezes the simulation for a 28 ms hit-stop.

**Tactical callouts.** Counter-plays pop a short monospace callout at the point of action. It rises and fades over 0.7 s, and at most four are on screen at once:

| Play | Callout | Effect |
| --- | --- | --- |
| Smoke Veil breaks a sniper lock | `LOCK BROKEN +250` | +250 flat bonus |
| Arc Flash cracks a Shield Breacher | `SHIELD CRACKED ×2` | shield gone, 2× crit damage for 3.5 s |
| Arc Flash cuts an EMP Jammer tether | `JAM CUT +200` | +200 flat bonus |
| Overclock Core pickup | `OVERDRIVE // CD RESET` | +500, cooldowns refreshed, 3 s Overdrive |

Act changes show as a thin tick strip along the top edge of the arena (`ACT II · MID-ROUND SPLIT`, `ACT III · CLUTCH OVERTIME`), so they never cover the play space.

**Next-Rank Pace.** The telemetry bar shows the next score target and the points still needed: `NEXT: A 15,000`, then `NEXT: S 22,000`, then `NEXT: S+ 30,000`, then the current booth #1 score, and finally `BOOTH #1 PACE`. In the last 15 seconds the cell turns amber, so the queue behind the player can follow the chase.

**Tempo.** The match runs in three acts: Opening Contact (0–20 s), Mid-Round Split (20–45 s) and Clutch Overtime (45–60 s). Spawn gaps tighten in each act. In the last 10 seconds a heartbeat pulse plays and the arena edges pulse crimson.

**Ending.** The match ends early if all three relays are breached. If you survive the full 60.0 s you get:

- a Relay Integrity Bonus of 10 points per remaining integrity point (up to +3,000),
- the Zero-Breach Perfect Hold medal (+2,500) if no relay was breached,
- a rank from the final score: `S+` ≥ 30,000, `S` ≥ 22,000, `A` ≥ 15,000, `B` ≥ 8,000, otherwise `C`.

**Daily Booth Seed.** By default every cabinet plays the same UTC-day seed (for example `D0318-7F3A`), so two fans in line face the identical wave schedule, sniper perches and core drops. Open Play rolls a fresh seed. The leaderboard is partitioned by seed, so Daily scores only compete with Daily scores.

## Booth Kiosk Mode

Press `K` to turn on Kiosk Mode. It hides the dev footer, and after 20 s without input on the Match Report (or mid-match, if the player walks away) it returns to attract mode. In attract mode the deterministic demo bot plays live behind the title, so the screen is never static. Press `F` for fullscreen. Audio only starts after the first click or key press, and the demo bot is always silent.

The Match Report shows score, rank, relays held, sniper locks broken with smoke, breachers cracked with flash, jams cut, peak combo, accuracy and time.

Under the stats sits the **60-second Match Telemetry** sparkline. The engine records one sample per second (`t`, weakest and mean relay integrity, combo, peak multiplier that second, and the tactical events that happened that second), from `t = 0` to `t = 60`, or to the exact breach time on an early loss. The sparkline plots mean relay integrity in cyan (weakest relay as a faint cyan line), the stepped combo multiplier in amber, act boundaries at 20 s and 45 s, and small ticks in a reserved top band for Smoke Lock Breaks (mint), Flash Cracks (white), Jam Cuts (blue) and Breaches (full-height crimson). The trace is pure engine data, so the same seed and inputs give the same chart, and a test checks that the tick counts match the match stats exactly.

The report also offers **EXPORT CARD PNG**, which renders a 1200×630 broadcast stat card on an offscreen canvas (booth event label, Daily Seed, date, rank badge, pilot tag, final score, eight tactical stats and the same telemetry strip) and downloads `skyline9-scorecard.png` through a `blob:` URL. Text that would overflow its column steps down in size, and a unit test checks that every text run stays inside the card frame without overlaps, even with worst-case values. Players can post it, and the booth can print it or put it behind a QR code.

## Architecture

```
src/
  game/
    prng.ts         Mulberry32, FNV-1a, Daily Seed generator
    types.ts        Readonly config + plain-data state + GameEvent union
    arena.ts        Walls, relays, perches; Liang-Barsky ray/rect, ray/circle smoke occlusion, nav
    engine.ts       Headless fixed-timestep (1/60 s) simulation, 1 Hz telemetry trace, attract-mode autopilot
    telemetry.ts    Pure sparkline projection shared by the Match Report SVG and the PNG card
    gamepad.ts      Pure Gamepad API mapping: radial deadzone, buttons, edge detection, aim fallback
    renderer.ts     DPR-scaled Canvas 2D: cached blueprint layer, telegraphs, particles, shake, minimap
    audio.ts        WebAudio synth (gesture-gated, mutable): railshot, smoke hiss, flash sweep, lock hum, combo chimes, heartbeat
    scorecard.ts    Pure card model + offscreen-canvas PNG exporter
    leaderboard.ts  localStorage Top-10 per seed partition, deterministic booth rivals, ?event= sanitizer
    engine.test.ts  65 Vitest tests
  App.tsx           44 px telemetry bar, canvas stage, attract overlay, Match Report, 36 px ability dock
  styles.css        Cabinet chrome (palette tokens, hairlines, square corners)
```

The engine never touches the DOM, `Math.random` or the wall clock. `step(state, input)` advances exactly one 1/60 s tick and appends `GameEvent`s, which the renderer turns into particles and the audio layer turns into sound. Given the same seed and the same inputs, a match replays bit-for-bit, and the test suite asserts this. See [`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md) for the reasoning and the math.

Runtime dependencies: `react`, `react-dom`, `lucide-react` (four 14 px dock icons) and self-hosted `@fontsource` Space Grotesk and JetBrains Mono (latin subsets, so the cabinet works offline).

## Submission kit

- [`docs_dev/ARCHITECTURE.svg`](docs_dev/ARCHITECTURE.svg): module diagram
- `docs_dev/screenshot-attract.png`, `docs_dev/screenshot-gameplay.png`, `docs_dev/screenshot-results.png`: 1280×800 headless Chrome captures (the gameplay frame comes from a real mouse + keyboard session driven over the Chrome DevTools Protocol)
- [`docs_dev/METHODOLOGY.md`](docs_dev/METHODOLOGY.md): design rationale, determinism, occlusion math, game feel
- [`docs_dev/DEMO_SCRIPT.md`](docs_dev/DEMO_SCRIPT.md): beat sheet for a demo video under 3 minutes
- [`docs_dev/DEVPOST_SUBMISSION.md`](docs_dev/DEVPOST_SUBMISSION.md): ready-to-paste Devpost fields
- [`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md): JetBrains run configurations, Junie guidelines, and space for the entrant's own IDE notes
- `.idea/runConfigurations/` (**Dev Server**, **Run Tests**, **Build Pages**) and `.junie/guidelines.md`: open the folder in WebStorm or IntelliJ IDEA and run them from the Run widget

## License

MIT. See [LICENSE](LICENSE).
