# SKYLINE 9: AI-powered workflow story

A 60-second booth game built with AI coding agents that work from a written contract in the repo, gated by deterministic tests and checks in a real browser. This is the case study; [`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md) is the reference for the setup.

## What an agent gets before it writes a line

| Context | Where | Why it matters |
| --- | --- | --- |
| Project rules | [`.junie/guidelines.md`](.junie/guidelines.md), where Junie looks for them | Determinism, 1280×800 fit, both palettes, untrusted input, ladder integrity, offline booth sync, licences |
| One-click gates | `.idea/runConfigurations/`: **Dev Server**, **Run Tests**, **Build Pages** | Anyone opening the folder in WebStorm or IntelliJ IDEA runs the same checks |
| A headless engine | `src/game/engine.ts`: fixed step, no DOM, no clock | An agent can play a whole match in a test and assert on it |
| Screenshot hooks | `?warm`, `?preview=results`, `?qa`, `?screen=spectator&demo=1` | Any booth state opens from a URL |

**How v3.0 was built.** The Booth Broadcast OS (Spectator Wall, Staff Ops, sync protocol) was written by an AI coding agent in a terminal session (Kiro CLI), outside the IDE. It read the guidelines first and was held to them by the same npm scripts the run configurations call.

## Loops that caught real bugs

Tests passed in every case below unless noted. Looking at the running game found the problem.

| Found by | Problem | Fix | Now guarded by |
| --- | --- | --- | --- |
| 1280×800 measurement (v2.5) | A new dock toggle pushed the dock to 1319 px and clipped Fullscreen | Tighter dock spacing | Rule 3 |
| 844×390 screenshot (v2.7) | The touch stick reused the class `idle` and drew the kiosk border | Renamed the class | Touch-style scoping test |
| Headless Chrome session (v2.8) | The autopilot preview could be locked as booth `#1` and become the ghost | `lockRun()` is the only path to storage | `preview runs never reach the event ladder` |
| Wall screenshot (v3.0) | The act line and the demo-ladder subtitle were cut off | Shorter feed lines, stacked header | Overflow sweep at 1280×720, 1280×800 and 1920×1080 |
| Switching browser tabs over DevTools (v3.0) | A wall opened beside the game in the same window would mirror a frozen kiosk, because hidden tabs get no animation frames | Snapshots report `paused`; the wall flies its demo until the kiosk is visible | `switches windows only when a run starts, or the current one is hidden or gone` |
| A new unit test (v3.0) | A finished run reported `2e-12` seconds left | Round the snapshot clock to milliseconds | `on the report carries the rank and verdict` |

## How v3.0 was verified

- **242 Vitest tests**, 40 of them for the broadcast layer: real `BroadcastChannel` delivery between two ends, the `localStorage` fallback, message validation, spectator state, Staff Ops commands, CSV escaping and the demo.
- **Three windows, real input.** A DevTools-protocol script played the kiosk with mouse and keyboard while the wall and Ops console watched: a seed pushed mid-run stayed queued, ending a live run took two clicks, a locked score reached the wall, the CSV downloaded and the two-click reset emptied the ladder.
- **Pixels against v2.9.1.** With the clock, frames and particle randomness frozen, gameplay at 1280×800 differs only in the version tag.
- **Tuning by measurement.** The demo pilot's firing pattern was chosen by simulating daily seeds. Across 75 of them it ends ahead of the champion on 73, after trailing first on 63.

## What we learned

1. **Determinism is the best context you can give an agent.** "Same seed, same 60 seconds" turns gameplay claims into assertions.
2. **A rule with a test holds.** The square-corner, no-glow and ladder-integrity rules have tests, and new screens had to pass them too.
3. **Tests don't see the screen.** Truncated text, a hidden tab and a clipped dock needed a browser. Make the agent open one and look.

## Try the loop yourself

1. Open the folder in WebStorm or IntelliJ IDEA and run **Run Tests**.
2. Run **Dev Server**, then open `http://localhost:5173/?screen=spectator&demo=1`.
3. In `src/game/boothSync.test.ts`, use the gutter icon beside `spectator wall state` to run that loop alone.
