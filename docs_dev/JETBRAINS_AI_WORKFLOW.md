# JetBrains workflow

This page records what in the repository supports a JetBrains IDE workflow, and leaves space for the entrant's own notes. Everything in the "What ships in the repo" section can be checked by opening the project. The "Entrant notes" section is intentionally blank: fill it in with what you actually did before submitting, and delete any prompt you did not use.

## What ships in the repo

| File | Purpose |
| --- | --- |
| `.idea/runConfigurations/Dev_Server.xml` | npm run configuration **Dev Server** → `npm run dev` (Vite on http://localhost:5173) |
| `.idea/runConfigurations/Run_Tests.xml` | npm run configuration **Run Tests** → `npm test` (Vitest, 108 tests) |
| `.idea/runConfigurations/Build_Pages.xml` | npm run configuration **Build Pages** → `npm run build:pages` (static bundle in `docs/`) |
| `.junie/guidelines.md` | Project rules for Junie and other agents: determinism, 1280×800 fit, palette, match card safe area, original IP |
| `.gitignore` | Ignores personal `.idea/` state but keeps `.idea/runConfigurations/` shared |

Open the folder in WebStorm, IntelliJ IDEA Ultimate or Rider (with the JavaScript plugin). The three configurations appear in the Run widget with no setup beyond `npm install`.

## Suggested loop

1. **Run Tests** in the Run widget. Vitest prints the suite per `describe` block (gamepad, telemetry, match card layout, CSS hygiene, and so on).
2. **Dev Server**, then open `http://localhost:5173/?preview=results` to jump straight to a bot-played Match Report with the 60-second telemetry sparkline, or `?warm=12&event=GDC+2027` to check the attract screen with a booth label.
3. Plug in an Xbox or DualSense controller; the `PAD` slot in the dock lights up after the first button press (browsers expose a pad only after input).
4. **Build Pages** before pushing, so `docs/` matches the source.

When asking Junie or the AI Assistant for a change, point it at `.junie/guidelines.md`. The rules that matter most are: keep `engine.ts` free of DOM and clock access, keep input translation in `App.tsx`, and add a test for every new match card element.

## Entrant notes (fill in before submission)

Replace each bracketed line with your own account. Judges value specifics: which tool, which task, what it got right, what you had to fix.

**IDE and version:**
> [e.g. WebStorm 2026.1 / JetBrains Air / Rider — fill in]

**JetBrains AI features used:**
> [e.g. Junie tasks, AI Assistant chat, inline completion, AI commit messages — fill in only what you used]

**Concrete tasks done with JetBrains tooling:**
> 1. [task, tool, outcome]
> 2. [task, tool, outcome]
> 3. [task, tool, outcome]

**Where the AI output needed correction:**
> [e.g. a suggestion that broke determinism or the 1280×800 fit, and how the tests caught it]

**Debugging / inspections / refactors done in the IDE:**
> [e.g. Vitest run configuration with breakpoints in `engine.ts`, TypeScript inspections, rename refactors]

**Time saved or workflow notes:**
> [your honest estimate or observations]

**Screenshots (optional):**
> [paths under `docs_dev/` to IDE screenshots, if you add any]
