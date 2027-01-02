# One seed, two pilots, three screens

**SKYLINE 9 // RELAY OVERRIDE v3.12.0 · Wave 36 · Category 3 Event Mini Game · $1,000 Best AI-Powered Workflow Story**

A second player should be able to walk up to the booth, take the first player's controls, face the same waves, and beat a flight they just watched. The crowd should see the lead change. Staff should be able to prepare the next seed with the venue Wi-Fi off. Each of those promises gave the coding agent something concrete to prove.

This case study is our entry for the **$1,000 Best AI-Powered Workflow Story** bonus. It follows the December 29 update's request for prompts, catches, and decisions from the build. [Tell Your AI Story](https://cloud9.devpost.com/updates/47942-tell-your-ai-story) · [Official rules](https://cloud9.devpost.com/rules)

## Real Moments · Prompt That Worked, Bug Caught & Change Rejected (v3.12.0)

![Live WebStorm/Rider and JetBrains Junie 8-tool stdio MCP proof running skyline9_seed_ladder with 0 bytes diff on src/game/engine.ts](docs_dev/mcp-proof-v312.png)

- **Prompt that worked:** Enforcing a hard **`0` bytes diff lock on `src/game/engine.ts`** across every Wave 14–36 presentation, 4-Fan Mini-Cup, Focus-Loss Booth Auto-Pause (`src/App.tsx`), and **8-tool Junie MCP** addition — verified on every run by `git diff HEAD -- src/game/engine.ts | wc -c` (`0`) and `307/307` Vitest tests.
- **Bug our verification caught:** Running `skyline9_duel_simulate` with `C9B → KAI` exposed that KAI beat P1's total only via end-of-match finish bonuses (never taking a live mid-run lead), which would have fired a false `LEAD TAKEN` crowd crown if computed from final score alone. Wiring the wall's live 1 Hz split check fixed the banner cleanly.
- **Change we rejected and why:** Rejected driving spawn timing from `Date.now()` / animation frames and rejected CDN fonts or external audio URLs — guaranteeing 100% deterministic 60 Hz replays and offline zero-Wi-Fi 3-screen booth operation at GDC.

## JetBrains Tool Matrix & Verification Pipeline

| JetBrains Tool | Repository evidence | Role in SKYLINE 9 |
| --- | --- | --- |
| **WebStorm / Rider / IntelliJ IDEA** | [`.idea/runConfigurations/`](.idea/runConfigurations/) (`Dev_Server`, `Run_Tests`, `Build_Pages`, `SKYLINE9_MCP_Server`) + [`.idea/inspectionProfiles/Project_Default.xml`](.idea/inspectionProfiles/Project_Default.xml) | Strict `tsc --strict` verification, Vitest gutter runners, MCP server launcher, and offline GitHub Pages bundle checks. |
| **Junie (AI Coding Agent) & MCP Server** | [`.junie/guidelines.md`](.junie/guidelines.md) + [`.junie/mcp/mcp.json`](.junie/mcp/mcp.json) + [`scripts/skyline9-mcp.mjs`](scripts/skyline9-mcp.mjs) | Eight local tools rehearse seed, QR, bracket, preflight, duel, telemetry, seed-ladder and ghost-split checks. A Node subprocess verifies the same responses that Junie receives over stdio. |
| **JetBrains Air** | [`docs_dev/JETBRAINS_AI_WORKFLOW.md`](docs_dev/JETBRAINS_AI_WORKFLOW.md) | Split kiosk/renderer presentation, Staff Ops 4-Fan Mini-Cup bracket, and Crowd Wall `BroadcastChannel` sync across parallel reviewable sessions. |

```mermaid
flowchart LR
  J["Junie guidelines + 8 MCP tools"] --> A["JetBrains Air Parallel Streams"]
  A --> K["Kiosk Canvas, Auto-Pause & Booth Suite Launcher (0B engine.ts diff)"]
  A --> B["3-Screen BroadcastChannel Sync & 4-Fan Mini-Cup Ops"]
  K --> V["307/307 Vitest + Reed-Solomon QR Proof + 1280×800 Kiosk QA"]
  B --> V
```

## Wave 32 · Can P2 win without a crown?

Try this prompt in Junie with the [project MCP configuration](.junie/mcp/mcp.json) in WebStorm or Rider.

> Run `skyline9_duel_simulate` on C9-GDC27 with the default tags, then reverse them. Run it again with C9B against KAI. When does P2 first lead the ghost? Who wins the card? Does the Crowd Wall show a crown?

| P1 → P2 | First P2 lead against the ghost | Live crown | Souvenir winner |
| --- | --- | --- | --- |
| C9A → C9B | 35 s | Yes | C9B by 5,685 |
| C9B → C9A | 5 s | No | C9B by 5,685 |
| C9B → KAI | 5 s | No | KAI by 2,898 |

The third run exposed a distinction a final-score comparison would miss. KAI beat the posted total only after finish bonuses. By then the wall was showing results. We reused the [wall’s live check](src/game/boothSync.ts) during P2’s run, compared the two [1 Hz traces](src/game/ghost.ts) for the first lead and read the verdict straight from the [souvenir card model](src/game/matchCard.ts). Each answer now has its own regression check.

The other five tools let a reviewer follow the same seed through the booth.

- `skyline9_simulate_seed` gives the unmodified autopilot benchmark of 45,813 points and rank S+. `skyline9_booth_readiness` checks that two runs agree on score, rank and relays held, then checks QR encoding and bracket creation.
- `skyline9_verify_qr` returns the sanitized URL and encoded QR dimensions. `skyline9_cup_bracket` runs four tag-driven pilots through the two semifinals and final.
- `skyline9_telemetry_audit` breaks the 60 elapsed seconds into 20, 25 and 15 samples. Act III’s weakest relay reached 37.3% while mean integrity was 61.53%. The pilot peaked at 83 combo, collected three Overdrive cores and made six parries (two lock breaks, three flash cracks, one jam cut). The fastest lock break landed at 24.9 s. A complete, survived trace with consistent event totals and no breaches earned `TOURNAMENT_READY`. Repeat with `TEST29` to see one breach and `REVIEW_REQUIRED`.

**Reproduction.** Run `npm run build:mcp` and `npm test`. Wave 36 passed **307/307 tests across 6 files**, including [18 MCP tests](src/mcp/server.test.ts). The tests compare repeated scores, events, telemetry and flight, then send all eight calls to the [standalone server](scripts/skyline9-mcp.mjs) and compare the replies with the [TypeScript implementation](src/mcp/server.ts). The engine diff measured **0 bytes** with `git diff HEAD -- src/game/engine.ts | wc -c`.

## The prompts we worked from

The first three are working briefs reconstructed from the repository's guidelines, implementation, and tests. The Wave 14 line is an excerpt from the release request.

| Working prompt | Evidence it worked |
| --- | --- |
| **Seeded waves.** “Keep the engine headless and advance at a fixed 1/60 s timestep. Seed wave timing and placement with Mulberry32. Given the same config and input frames, compare the complete run across two replays, including the score and recorded flight.” | The same input stream produces the same schedule, score, events, relay integrity and pose trace. A same-input duel ends in an exact tie. [Engine specs](src/game/engine.test.ts) · [Duel specs](src/game/duel.test.ts) |
| **Real P1 ghost.** “Capture P1's position, aim and strongest action every 0.1 s of match time, plus a 1 Hz score trace. Hold that data through the handoff. Launch P2 on the identical seed and interpolate the recorded flight under the hostile layers.” | The ghost follows the source flight through all 60 seconds, including between samples. Renaming P1 updates the ghost's callsign. P2 can track the live score difference. [Ghost playback](src/game/ghost.ts) · [Duel flow](src/game/duel.ts) |
| **Zero-Wi-Fi broadcast.** “Run the kiosk, the crowd wall and Staff Ops on one browser profile. Use `BroadcastChannel` with a storage-event fallback, validate incoming messages, and hold a seed change until the current run and report are done.” | A three-window run exercised the wall feed, an Ops seed change queued mid-run, CSV export, and the two-click ladder reset. Channel tests deliver real messages and cover the fallback. [Broadcast code](src/game/boothSync.ts) · [Broadcast specs](src/game/boothSync.test.ts) |
| **Wave 14.** “Micro hit-stop visual freeze (25ms visual-only impact flash/pulse) … NEVER altering deterministic wave/scoring ticks!” | The renderer holds a painted frame while the engine keeps stepping. A run produces the same highlight timestamps on every replay. The release comparison ran five input streams against v3.1.0 and matched simulation state at every fixed step. [Renderer](src/game/renderer.ts) · [Telemetry](src/game/telemetry.ts) |

![The same-seed duel on the spectator wall, with both pilots' callsigns, P2's live pace against P1 and a scan-to-race QR](docs_dev/screenshot-duel.png)

## Where AI-assisted verification changed the build

| Catch | Reproduction and decision |
| --- | --- |
| **Cabinet overflow.** At 1280×800 the v2.5 dock reached 1319 px after the A11Y control landed. The v2.6 ghost pace lane also pushed the report over the shorter kiosk viewport. | Browser measurements caught clipping that headless tests missed. We tightened the dock and compact report spacing, and moved the copy notice into the existing card footprint. [Verification notes](docs_dev/JETBRAINS_AI_WORKFLOW.md#earlier-catches) |
| **Card safe area.** Wave 14's first duel stamp band overlapped the QR tile by 13 px vertically where their columns met. | The new layout test caught it with a maximum-length event and seed. The verdict band now ends 20 px before the QR tile. The test checks the text box, the painted stamp, and QR geometry in both palettes. [Card layout and tests](src/game/engine.test.ts) |
| **QR round-trip.** A convincing QR image gave us no evidence that its byte stream fit or would scan on a phone. The report also had to reserve space for the tile and its quiet zone. | The QR verification decodes generated symbols separately and checks both format copies, Reed–Solomon syndromes in each block, termination and padding. One symbol is pinned module for module against Apple CoreImage. The project log records phone-handoff scans via Apple Vision. [QR methodology](docs_dev/METHODOLOGY.md#8-challenge-qr) |
| **Broadcast timing.** A wall beside a hidden kiosk tab could mirror a frozen feed because the browser throttled animation frames. A delayed packet could also arrive after a newer snapshot. | The kiosk publishes a paused state, the wall can return to its demo, and per-sender sequencing discards stale packets. Tests cover kiosk handover and protect the current ladder when Ops pushes a seed during play or the report. [Spectator and Ops specs](src/game/boothSync.test.ts) |
| **Replay parity.** A “deterministic” match still produced a visible timing discrepancy at the buzzer. The finished broadcast snapshot could retain about `2e-12` seconds after 3,600 steps. | We rounded the broadcast clock to milliseconds and checked the final rank and verdict. Wave 14 used tick-by-tick comparison against the v3.1.0 source, including an early loss and both duel legs, with identical waves, scores, telemetry and poses. [Broadcast specs](src/game/boothSync.test.ts) |
| **Strict type & purity boundary in Wave 15.** Adding the live `LEAD TAKEN` / `NEW BOOTH RECORD` crown fanfare and custom P1/P2 Ops tags tripped `tsc --strict` immediately when `App.tsx` read `duel.p1Score` (the broadcast DTO field) instead of `duel.p1.score` (the kiosk state field). | Fixing the type boundary and keeping `audio.crown()` strictly inside the kiosk audio loop (never inside `engine.ts` `step()`) delivered custom fan handles (`KAI` vs `ZOE`) and the emerald crown banner while preserving 100% fixed-step replay determinism across all 260 Vitest specs. [Crown & broadcast specs](src/game/boothSync.test.ts) |

![SKYLINE 9 v3.3.0 Overhead Crowd Wall (?screen=spectator&demo=duel) flashing emerald 017100 and LEAD TAKEN · +400 OVER C9A at the exact overtake moment](docs_dev/screenshot-duel-crown-v33.png)

![The Match Report with the telemetry scrubber over a same-seed score comparison](docs_dev/screenshot-results.png)

## Shortcuts we ruled out

| Shortcut | Why we rejected it |
| --- | --- |
| Schedule spawns from `Date.now()` or elapsed animation frames. | Dropped frames and tab visibility would change the match. Seeded schedules and `InputFrame` are the contract. Wave 14 sends presentation effects through renderer and audio consumers. |
| Pull fonts from a CDN or cue music from an external audio URL. | The booth has to work over local HTTP with Wi-Fi off. Both fonts ship with the bundle and Web Audio generates the synth locally behind the existing SFX toggle. |
| Script an impressive-looking P1 drone for P2 to chase. | The challenge is to beat the pilot who handed over the controls. P2 receives P1's sampled flight and score, including an early overrun, with the same seed locked at handoff. |

![Staff Ops during a live run, with the next event and seed, kiosk health, screen links and the local ladder](docs_dev/screenshot-ops.png)

## Reproduce the JetBrains IDE workflow

1. Open the repository root in WebStorm, Rider or IntelliJ IDEA Ultimate with JavaScript/npm support. Select the project Node interpreter and run `npm ci`. The shared npm run configurations resolve `$PROJECT_DIR$/package.json`. Use **Dev Server** for Vite, **Run Tests** for Vitest and **Build Pages** for the static `docs/` build. [Shared run configurations](.idea/runConfigurations/)
2. Give Junie [`.junie/guidelines.md`](.junie/guidelines.md) and attach [`AGENTS.md`](AGENTS.md) in Air or another agent session. These explain which invariants to hold and what to verify. Use the IDE diff and Vitest gutter actions to review one claim at a time. [Full setup and verification notes](docs_dev/JETBRAINS_AI_WORKFLOW.md)
3. In JetBrains Air, enable the Air plugin if needed and use **Agent Sessions → New Session**. For parallel work, open separate sessions or temporary worktrees. Give the simulation stream a replay test and read-only access to `engine.ts` and `ghost.ts`. Give the presentation stream the Match Report, renderer, and PNG layout with seeded preview URLs. Give the booth stream `boothSync.ts` and the three-window test case. Keep the shared interfaces explicit, then review the diffs together and run the common test and build gates in the IDE. The v3.0 broadcast implementation used Kiro CLI with the same repository rules. The Air setup here is a reproducible way to run those streams in the IDE. [JetBrains Air setup](https://www.jetbrains.com/help/idea/agents-in-ide.html)

The review that mattered most was a real booth interaction. Use `?preview=duel&seed=C9-GDC27` on the local Pages build. Verify a highlight against the two telemetry lanes, then download the verdict card. The timestamp, winner, score gap, and QR should tell the same story as the game. [Judge fast path](JUDGE.md)

## Wave 16–18 (v3.4.0–v3.6.0) · Visual 4-Fan Booth Bracket, Poster PNG Export & Zero-Diff Engine Lock

The Wave 16–18 releases added a four-fan bracket across the kiosk, Staff Ops and Spectator Wall, with a `1280×800` fit and a strict `0`-byte diff lock on `src/game/engine.ts`. In v3.6.0, Staff Ops (`?screen=ops`) was overhauled from a text list into a **live visual SVG Tournament Bracket** (SF1 & SF2 proportional score bars wired into GRAND FINAL → glowing CHAMPION trophy plate), 1-click **`POSTER (.PNG)`** `1200×675` Canvas 2D bracket poster export, and compact `KIOSK / SPECTATOR / MOBILE QR` copy-link tiles (`274/274` Vitest PASS, `0` engine.ts diff). [Bracket & card specs](src/game/cup.test.ts) · [Broadcast specs](src/game/boothSync.test.ts)

The v3.6 polish makes `?screen=ops&demo=cup` self-contained for judging. An empty event ladder gets a labeled Top 5 from the completed bracket, with CSV export and simulated accuracy and combos. The kiosk panel previews relay integrity until a real kiosk connects. The bracket shows completed matches, peak run and final margin, and the cabinet HUD reads `v3.6`. [Preview and telemetry specs](src/game/cup.test.ts)

![SKYLINE 9 v3.6.0 Booth Ops Console showing the Cup Demo Top 5, simulated kiosk relay integrity, and completed Mini-Cup bracket with telemetry](docs_dev/screenshot-ops-bracket-v36.png)

## How the cabinet reached the IDE

The Booth Suite on Attract opens **2P GHOST DUEL**, **4-FAN CUP OPS ↗** or **CROWD WALL ↗** in one click. The compact report header leaves room for the calibrated relay, combo, accuracy and survival meters. [Layout and meter tests](src/boothSuite.test.ts) · [Report screenshot](docs_dev/screenshot-results.png)

The first MCP release added deterministic seed, QR, cup and readiness checks. Review connected the QR tool to the booth’s phone URL sanitizer and replaced example bracket scores with real engine runs. Wave 36 adds focus-loss/manual booth auto-pause strictly in `src/App.tsx` (`0` bytes diff on `src/game/engine.ts`) plus `skyline9_seed_ladder` and `skyline9_ghost_split` (8 tools total). [All eight tools and inputs](README.md#junie-mcp-server)
