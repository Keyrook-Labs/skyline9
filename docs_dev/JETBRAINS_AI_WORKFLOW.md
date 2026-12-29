# JetBrains IDE & AI Engineering Workflow

This page documents how Skyline 9 is structured for JetBrains IDEs (WebStorm, IntelliJ IDEA Ultimate, or Rider) and AI-assisted development, using committed run configurations, `.junie/guidelines.md` guardrails, deterministic testing, and real browser layout verification.

## What ships in the repo

| File | Purpose |
| --- | --- |
| `.idea/runConfigurations/Dev_Server.xml` | npm run configuration **Dev Server** → `npm run dev` (Vite on http://localhost:5173) |
| `.idea/runConfigurations/Run_Tests.xml` | npm run configuration **Run Tests** → `npm test` (Vitest, 173 tests) |
| `.idea/runConfigurations/Build_Pages.xml` | npm run configuration **Build Pages** → `npm run build:pages` (static bundle in `docs/`) |
| `.junie/guidelines.md` | Project rules for Junie and AI coding agents: determinism, 1280×800 fit, default and Okabe-Ito colorblind palettes, match card safe area, original IP, untrusted input |
| `.gitignore` | Ignores personal `.idea/` state while keeping `.idea/runConfigurations/` shared |

Open the folder in WebStorm, IntelliJ IDEA Ultimate or Rider (with the JavaScript plugin). All three run configurations appear in the Run widget with no setup beyond `npm install`.

## Development & verification loop

1. **Gate every change with `Run Tests`:** runs all **173 Vitest tests** in `src/game/engine.test.ts` covering deterministic PRNG, line-of-sight geometry, Ghost Split-Delta, Okabe-Ito A11Y palettes, zero-dep ISO 18004 QR Reed-Solomon verification, mobile dual-thumb touch math, gamepad input, and match card safe areas.
2. **Visual inspection via `Dev Server`:** URL hooks (`?preview=results`, `?warm=12&event=GDC+2027`, `?cb=1`, `?touch=1`) jump straight to any booth, accessibility, or QR-scanned mobile state.
3. **Zero-regression release with `Build Pages`:** compiles `docs/` cleanly and verifies `npm run typecheck && npm test && npm run build && npm run build:pages && npm audit --omit=dev` (0 errors, 0 vulnerabilities, 0 runtime bloat).

## Real bugs caught by `.junie/guidelines.md` & browser QA

- **v2.5 — 1280×800 dock overflow (`rule 3`):** Adding the `A11Y` dock toggle pushed the bottom dock to 1319 px, clipping the fullscreen button and version tag while unit tests stayed green. Automated 1280×800 measurements caught it immediately and tightened dock spacing.
- **v2.6 — Kiosk Match Report vertical fit & QR verification:** Adding the `#1` Ghost Pace lane made the Match Report exceed 720 px in kiosk mode. The copy-blocked notice now floats cleanly over the report, compact viewports under 760 px tighten padding, and the zero-dependency ISO 18004 QR encoder was verified module-for-module against Apple CoreImage and decoded via Apple Vision barcode detection (including 600 px JPEG copies).
- **v2.7 — CSS class collision on mobile touch stick:** The resting movement stick initially reused class `idle`, colliding with the kiosk countdown border style. A real 844×390 mobile browser screenshot caught the stray border line immediately (renamed to `rest`), and pixel-diffing frozen desktop frames confirmed zero desktop regression alongside 16-viewport overflow verification.
