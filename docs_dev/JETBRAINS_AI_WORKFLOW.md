# JetBrains workflow

This page records what in the repository supports a JetBrains IDE workflow. Everything in the "What ships in the repo" section can be checked by opening the project. The "Entrant notes" section states only what the repository can back up.

## What ships in the repo

| File | Purpose |
| --- | --- |
| `.idea/runConfigurations/Dev_Server.xml` | npm run configuration **Dev Server** → `npm run dev` (Vite on http://localhost:5173) |
| `.idea/runConfigurations/Run_Tests.xml` | npm run configuration **Run Tests** → `npm test` (Vitest, 173 tests) |
| `.idea/runConfigurations/Build_Pages.xml` | npm run configuration **Build Pages** → `npm run build:pages` (static bundle in `docs/`) |
| `.junie/guidelines.md` | Project rules for Junie and other agents: determinism, 1280×800 fit, default and colorblind palettes, match card safe area, original IP, untrusted input |
| `.gitignore` | Ignores personal `.idea/` state but keeps `.idea/runConfigurations/` shared |

Open the folder in WebStorm, IntelliJ IDEA Ultimate or Rider (with the JavaScript plugin). The three configurations appear in the Run widget with no setup beyond `npm install`.

## Suggested loop

1. **Run Tests** in the Run widget. Vitest prints the suite per `describe` block (ghost split, accessibility mode, gamepad, match card layout, CSS hygiene, and so on).
2. **Dev Server**, then open `http://localhost:5173/?preview=results` to jump straight to a bot-played Match Report with the 60-second telemetry sparkline, `?warm=12&event=GDC+2027` to check the attract screen with a booth label, or `?cb=1` for accessibility mode.
3. Plug in an Xbox or DualSense controller; the `PAD` slot in the dock lights up after the first button press (browsers expose a pad only after input).
4. **Build Pages** before pushing, so `docs/` matches the source.

When asking Junie or the AI Assistant for a change, point it at `.junie/guidelines.md`. The rules that matter most are: keep `engine.ts` free of DOM and clock access, keep input translation in `App.tsx`, and add a test for every new match card element.

## Entrant notes

The repository keeps no IDE session logs, Junie task logs or AI chat exports, so none are claimed here.

**IDE and version:**
> Not pinned by the repository. The shared run configurations are JetBrains npm configurations (`js.build_tools.npm`) that use the project Node interpreter.

**JetBrains AI features used:**
> None recorded. `.junie/guidelines.md` gives Junie or AI Assistant the project rules. The v2.5, v2.6 and v2.7 changes were made with Kiro CLI, an AI coding agent run in a terminal, not with a JetBrains AI feature.

**What the JetBrains setup is used for:**
> 1. Gate a change: **Run Tests** runs `npm test`, the 173 Vitest tests in `src/game/engine.test.ts`.
> 2. Check a screen by hand: **Dev Server** runs `npm run dev`; the `?preview=results`, `?warm=12` and `?cb=1` URL hooks jump to the state under review.
> 3. Ship the static bundle: **Build Pages** runs `npm run build:pages` and rewrites `docs/`.

**Where the AI output needed correction (v2.5):**
> Adding the `A11Y` dock toggle pushed the 1280×800 dock to 1319 px, so the fullscreen button and the version tag fell off screen. All unit tests still passed; a layout measurement in headless Chrome caught it, and tighter dock spacing fixed it. The rule it broke is rule 3 of `.junie/guidelines.md`.

**Where the AI output needed correction (v2.6):**
> The score pace lane made the Match Report taller, so in kiosk mode it ran past a 720 px-high window, and past 800 px when a blocked copy also showed. Unit tests passed; a layout measurement in headless Chrome caught both. The blocked-copy notice now floats over the report, and windows under 760 px get tighter padding.

**Where the AI output needed correction (v2.7):**
> The resting movement stick was first given the class `idle`, which the kiosk countdown already styles, so its top border drew a stray line above the stick. Unit tests passed; a phone screenshot in headless Chrome showed it. The class is now `rest`.

**Debugging / inspections / refactors done in the IDE:**
> None recorded.

**Time saved or workflow notes:**
> No measured figure, so none is given. A change is done when one command passes: `npm run typecheck && npm test && npm run build && npm run build:pages`.

**Screenshots:**
> No IDE screenshots are included.
