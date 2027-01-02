# SKYLINE 9 // RELAY OVERRIDE · 30-second judge path

**Wave 36 · v3.12.0 · Cloud9 × JetBrains Sky’s The Limit Hackathon 2026**

Category 3 Event Mini Game · $1,000 Best AI-Powered Workflow Story

[Open the GitHub Pages cabinet](https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027) on a 1280×800 display. No sign-in or installation is required. The **Booth Suite** on Attract gives you three one-click choices before you start playing.

| Try | What to look for |
| --- | --- |
| **2P GHOST DUEL** | Two players take turns on the same seed. P2 races P1’s 10 Hz flight and 1 Hz score trace. For the finish, [open the duel report](https://keyrook-labs.github.io/skyline9/?preview=duel&seed=C9-GDC27) and download the card with the winner, margin and challenge QR. |
| [**4-FAN CUP OPS ↗**](https://keyrook-labs.github.io/skyline9/?screen=ops&demo=cup) | Follow SF1 and SF2 through the Grand Final to crowned champion **MKO**. Click **POSTER (.PNG)** for the 1200×675 Mini-Cup poster. **RECAP (.MD)** and **COPY RECAP** share the results as text. |
| [**CROWD WALL ↗**](https://keyrook-labs.github.io/skyline9/?screen=spectator&demo=cup) | Watch the Grand Final demo in progress. The bracket, score split and relay pillars let the queue follow KAI vs MKO. |
| [**Match Report preview**](https://keyrook-labs.github.io/skyline9/?preview=results&seed=C9-GDC27) | Check the calibrated micro-meters for relays held (3 segments), peak combo (full at 25), accuracy (100%) and time (60 s). Select a Peak Clutch Highlight to move the telemetry cursor to its exact timestamp. Scan the QR to play those waves on a phone. |

## Play a full round or run the live wall

Press a key on Attract. Move with **WASD**, aim and fire with the mouse, smoke with **Space** and flash with **E**. **P** pauses manually, and **window blur / tab switch auto-pauses and freezes the 60s booth clock** (`BOOTH FOCUS SAFETY // AUTO-PAUSED`) until clicked or resumed. **C** toggles A11Y and **M** toggles SFX. Enter a three-character tag after the run, press **Enter**, then **R** to race the seeded ladder leader. **H** toggles the ghost.

For a live broadcast, open the [kiosk](https://keyrook-labs.github.io/skyline9/?booth=1&seed=C9-GDC27&event=GDC+2027), [live wall](https://keyrook-labs.github.io/skyline9/?screen=spectator) and [Staff Ops](https://keyrook-labs.github.io/skyline9/?screen=ops) in separate windows. Keep the windows visible in one browser profile on the same machine. The local channel uses `BroadcastChannel` with a storage-event fallback. The Cup links above are self-contained demos.

## Inspect the AI workflow in WebStorm or Rider

The eight-tool Junie MCP server runs locally from the checkout. [Junie’s configuration](.junie/mcp/mcp.json) and the [shared Node run configuration](.idea/runConfigurations/SKYLINE9_MCP_Server.xml) both launch `node scripts/skyline9-mcp.mjs` from the project root. The bundled server needs only Node. The browser cabinet works independently.

| Ask Junie to run | Evidence on the default seed `C9-GDC27` |
| --- | --- |
| `skyline9_simulate_seed` | The 60-second autopilot scores **45,813** at **S+**. |
| `skyline9_verify_qr` | The sanitized challenge URL encodes as a version 5, level M QR for GDC 2027. |
| `skyline9_cup_bracket` | Four tag-driven pilots play two semifinals and a final on one seed. |
| `skyline9_booth_readiness` | Two runs agree on score, rank and relays held. QR encoding and three-match bracket creation succeed. |
| `skyline9_duel_simulate` | C9B first leads C9A’s trace at **35 s**, triggers the live crown and wins **38,681 to 32,996**. The tool returns the souvenir card’s exact verdict. |
| `skyline9_telemetry_audit` | The audit covers **20 + 25 + 15** seconds, counts six parries and zero breaches, and reports `TOURNAMENT_READY`. |
| `skyline9_seed_ladder` | Benchmarks primary & candidate booth seeds through the 60 Hz engine and recommends the cleanest `TOURNAMENT_READY` seed. |
| `skyline9_ghost_split` | Reports 1 Hz ghost split checkpoints (`10s/20s/30s/45s/60s`), peak lead/deficit, and exact final margin. |

**Wave 36 checks** · 307/307 Vitest tests across 6 files, including 18 MCP tests covering all 8 tools. `git diff HEAD -- src/game/engine.ts | wc -c` returned **0 bytes**.

To inspect this checkout’s v3.12.0 Pages build, run `python3 -m http.server 8080 -d docs` and open [localhost:8080](http://localhost:8080/) with the same query strings. [AI workflow story](AI_SHOWCASE.md) · [Setup and tool inputs](README.md#junie-mcp-server)
