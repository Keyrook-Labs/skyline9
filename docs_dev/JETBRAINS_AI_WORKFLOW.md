# JetBrains IDE & AI Engineering Workflow

This page documents how Skyline 9 is structured for JetBrains IDEs (WebStorm, IntelliJ IDEA Ultimate, or Rider) and AI-assisted development, using committed run configurations, `.junie/guidelines.md` guardrails, deterministic testing, and real browser layout verification.

## What ships in the repo

| File | Purpose |
| --- | --- |
| `.idea/runConfigurations/Dev_Server.xml` | npm run configuration **Dev Server** → `npm run dev` (Vite on http://localhost:5173) |
| `.idea/runConfigurations/Run_Tests.xml` | npm run configuration **Run Tests** → `npm test` (Vitest, 242 tests) |
| `.idea/runConfigurations/Build_Pages.xml` | npm run configuration **Build Pages** → `npm run build:pages` (static bundle in `docs/`) |
| `.junie/guidelines.md` | Project rules for Junie and AI coding agents: determinism, 1280×800 and phone fit, default and Okabe-Ito colorblind palettes, match card safe area, original IP, untrusted input, ladder integrity, bundled licenses |
| `.gitignore` | Ignores personal `.idea/` state while keeping `.idea/runConfigurations/` shared |

Open the folder in WebStorm, IntelliJ IDEA Ultimate or Rider (with the JavaScript plugin). All three run configurations appear in the Run widget with no setup beyond `npm install`.

## Development & verification loop

1. **Gate every change with `Run Tests`:** runs all **242 Vitest tests** in `src/game/engine.test.ts` and `src/game/boothSync.test.ts`, covering deterministic PRNG, line-of-sight geometry, the Live Visual Ghost Drone Replay and split, Okabe-Ito A11Y palettes, zero-dep ISO 18004 QR Reed-Solomon verification, mobile dual-thumb touch math, gamepad input, match card safe areas, ladder integrity, the booth broadcast layer and shipped third-party licenses.
2. **Visual inspection via `Dev Server`:** URL hooks (`?preview=results`, `?warm=12&event=GDC+2027`, `?cb=1`, `?touch=1`, `?screen=spectator&demo=1`, `?screen=ops`) jump straight to any booth, broadcast, accessibility, or QR-scanned mobile state.
3. **Release check:** `npm run typecheck && npm test && npm run build && npm run build:pages && npm audit --omit=dev` (0 errors, 0 vulnerabilities). **Build Pages** rebuilds `docs/` from the IDE.

## v3.0: the Booth Broadcast OS, built inside the guardrails

The Spectator Wall, the Staff Ops console and their sync protocol reuse the engine, the ladder and the QR encoder. Each guardrail they could break has a spec. The story of how they were built and checked is in [`AI_SHOWCASE.md`](../AI_SHOWCASE.md).

| Rule in `.junie/guidelines.md` | What the feature does | Spec |
| --- | --- | --- |
| 3: a zero-shift cabinet | **WALL** and **OPS** links sit on the attract screen and the report, never in the dock | `wires every action into the App, saving nothing outside lockRun` |
| 4: the visual language | `booth.css` keeps square corners, no glow, no blur, no purple | `holds the cabinet visual language: square corners, no glow, blur or purple` |
| 7: untrusted input | Every channel message is validated before use | `drops anything malformed, oversized or from another protocol` |
| 8: bots never reach the ladder | The wall demo builds its stand-in ladder in memory | `never touches storage` |
| 10: offline and local | `BroadcastChannel` or `storage` events only | `makes no network calls anywhere in the broadcast layer` |
| 10: a run never moves ladders | A config push waits for the run and report | `queues it while a run or its report is up, so the run never moves ladders` |

## v2.9: the ghost drone, built inside the guardrails

The Live Visual Ghost Drone Replay, which ships beside the Cabinet-to-Phone QR handoff, touches the engine, storage, the ladder and the renderer. Each guardrail it could break has a spec, so **Run Tests** holds the feature to the rules.

| Rule in `.junie/guidelines.md` | What the feature does | Spec |
| --- | --- | --- |
| 1: deterministic, headless engine | `step()` samples the drone at 10 Hz of match time; the same seed and inputs give the same flight | `records the drone every 0.1 s of match time, t = 0 through 60, hit-stops included` |
| 7: untrusted storage, old rows load | `sanitizePose()` drops a malformed or oversized flight and keeps the row; v2.8 rows race on numbers | `drops a tampered or oversized flight on load, keeping the row and its split`, `loads v2.8 rows, which have no flight, and races their split without a drone` |
| 8: bots never reach the ladder | Flights are saved only through `lockRun()` | `is never overwritten by the autopilot, even by a far bigger score` |
| 4: both palettes, never over a threat | Cyan and gold, or a dashed sky-blue and amber silhouette, painted under relays and hostiles | `flies a whole run in … with no errors, painted under the relays` |
| 9: licenses ship with the assets | The notices now cover every library in the JavaScript bundle | `carries the notice of every library in the JavaScript bundle, verbatim` |

Playback accuracy has its own spec, `stays on the real drone through all 60 s, at every fixed step and in between`.

## Traceable loops (v2.8)

Each row runs from a rule in `.junie/guidelines.md` to a code change and a spec that **Run Tests** executes. In WebStorm, the gutter icon beside a `describe` or `it` runs that loop alone.

| Rule | Bug, reproduced in headless Chrome | Code change | Regression spec |
| --- | --- | --- | --- |
| 8: autopilot runs never reach the ladder | On v2.7, `?preview=results&seed=C9-GDC27` left **LOCK** enabled. One click wrote the autopilot's 45,813-point S+ run to `localStorage` as booth #1, with its trace as the ghost. | `previewRun()` marks the run; `lockRun()` in `src/game/booth.ts` is the only path to storage and refuses it. | `preview runs never reach the event ladder` |
| 3: phone layouts | On v2.7 at 844×390, ALPHA sat inside the movement-stick zone. A 1.5 s hold on it fired 0 shots. | `stickZone()` in `src/game/touch.ts` ends the zone short of ALPHA, using the renderer's own `fitArena()`. | `landscape stick zone leaves ALPHA to the finger` |
| 3: the report never scrolls sideways | The first v2.8 viewport audit found it did at 568×320 and 667×375: the new preview hint was too wide, and at 568 px the initials row already overflowed in v2.7. | The hint wraps, and the initial dials narrow below 640 px (`src/styles.css`). | `keeps the report inside a 568px phone` |

## Earlier catches

- **v2.5 — 1280×800 dock overflow (`rule 3`):** Adding the `A11Y` dock toggle pushed the bottom dock to 1319 px, clipping the fullscreen button and version tag while unit tests stayed green. Automated 1280×800 measurements caught it immediately and tightened dock spacing.
- **v2.6 — Kiosk Match Report vertical fit & QR verification:** Adding the `#1` Ghost Pace lane made the Match Report exceed 720 px in kiosk mode. The copy-blocked notice now floats cleanly over the report, compact viewports under 760 px tighten padding, and the zero-dependency ISO 18004 QR encoder was verified module-for-module against Apple CoreImage and decoded via Apple Vision barcode detection (including 600 px JPEG copies).
- **v2.7 — CSS class collision on mobile touch stick:** The resting movement stick initially reused class `idle`, colliding with the kiosk countdown border style. A real 844×390 mobile browser screenshot caught the stray border line immediately (renamed to `rest`), and pixel-diffing frozen desktop frames confirmed zero desktop regression alongside 16-viewport overflow verification.
