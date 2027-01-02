# SKYLINE 9 — guidelines for Junie and other coding agents

SKYLINE 9 // RELAY OVERRIDE is a 60-second booth arcade game (TypeScript, React 19, Vite, Canvas 2D, WebAudio, Vitest). Read `README.md` and `docs_dev/METHODOLOGY.md` before changing gameplay.

## Commands

| Task | Command | JetBrains run configuration |
| --- | --- | --- |
| Dev server (http://localhost:5173) | `npm run dev` | **Dev Server** |
| Type check | `npm run typecheck` | — |
| Unit and stdio tests | `npm test` | **Run Tests** |
| Rebuild the MCP bundle | `npm run build:mcp` | — |
| Launch the stdio server | `node scripts/skyline9-mcp.mjs` | **SKYLINE 9 MCP Server (Junie)** |
| Production bundle (`dist/`) | `npm run build` | — |
| GitHub Pages bundle (`docs/`) | `npm run build:pages` | **Build Pages** |

A change is done when `npm run typecheck && npm test && npm run build && npm run build:pages` passes with zero errors.

## Wave 36 · v3.12.0 · Junie in WebStorm or Rider

Use `.junie/mcp/mcp.json` from the project root. The shared Node configuration targets the same standalone server. Edit `src/mcp/server.ts` and rebuild with `npm run build:mcp` before testing. The generated file may import only Node built-ins. Keep stdout for newline-delimited JSON-RPC.

All eight tools default to `C9-GDC27`.

| Tool | Use it to verify |
| --- | --- |
| `skyline9_simulate_seed` | Autopilot score, rank, survival and clutch highlights. |
| `skyline9_verify_qr` | Sanitized seed, event and phone URL, QR encoding and dimensions. |
| `skyline9_cup_bracket` | Four tag-seeded pilots, SF1, SF2 and final. Cup ties advance P1. |
| `skyline9_booth_readiness` | Two runs agree on score, rank and relays held, a QR encodes, and the bracket has three matches. |
| `skyline9_duel_simulate` | C9A vs C9B by default. Check the first positive 1 Hz split separately from the live crown against P1’s posted total. Preserve the card stamp and null winner on ties. |
| `skyline9_telemetry_audit` | Relay minima and means over seconds 1–20, 21–45 and 46–60, combo, core pickups, parries, breaches and highlight times. Readiness requires a complete, survived, breach-free run with matching event totals. |

Wave 32 passed **306/306 Vitest tests across 6 files**, including **17** in `src/mcp/server.test.ts`. Keep the 20,000 ms timeout on multi-simulation tests. Compare score, events, telemetry and flight on identical inputs. Leave `src/game/engine.ts` untouched and verify `git diff HEAD -- src/game/engine.ts | wc -c` returns `0`.

## Hard rules

1. **The engine stays deterministic and headless.** `src/game/engine.ts`, `arena.ts`, `prng.ts`, `challenge.ts`, `telemetry.ts`, `gamepad.ts`, `touch.ts`, `booth.ts`, `ghost.ts`, `qr.ts`, `a11y.ts` and `boothDemo.ts` must not touch the DOM, `Math.random`, `Date` or `performance.now()`. Randomness comes from the Mulberry32 state inside `GameState`. Same seed + same inputs must replay bit-for-bit; a test asserts this.
2. **Device input is translated in `App.tsx`, never in the engine.** The engine only sees `InputFrame`. Gamepad mapping logic lives in pure functions in `gamepad.ts` so it can be unit-tested with plain objects. Touch works the same way: `TouchDeck.tsx` records pointer events, and `touch.ts` turns them into gestures, stick vectors and smart aim.
3. **The cabinet fits 1280×800 with zero overflow.** The grid is `44px / minmax(0, 1fr) / 36px`. Dock labels that change text sit in fixed-width boxes; indicators that appear and disappear (the `PAD` slot) reserve their space with `visibility`, not `display`. Never add scrollbars or modals. Phone layouts are scoped to `.cab.is-touch`: a mouse-and-keyboard desktop renders no touch UI, and a test checks every touch style is scoped. On phones the Match Report alone may scroll vertically, never horizontally. In landscape touch the movement-stick zone comes from `stickZone()` and stops short of ALPHA, so a press there reaches the arena.
4. **Visual language.** Square corners (≤ 2px radius), palette tokens only (`#0A0D12`, `#10151E`, `#F2F4F8`, `#00AEEF`, `#FF3B4E`, `#F5A623`, `#18D49E`), no CSS glow, blur or purple. The CSS hygiene test enforces this. Canvas bloom lives in `renderer.ts` only. Accessibility mode swaps in the Okabe-Ito tokens of `CB_PALETTE` (`#56B4E9`, `#D55E00`, `#F0E442`), mirrored in CSS under `.cab.is-a11y`: draw with the active palette rather than hard-coded accents, and hold every new blink or flash steady there. The ghost drone is painted under relays, sightlines, hostiles and the player, never over them.
5. **Match card.** `layoutMatchCard` must keep every text run inside `CARD_SAFE` with no overlaps, including worst-case data, a 24-character `?event=` label and a 16-character seed code. Keep data (`buildMatchCard`), layout and painting separate, and add a layout test for every new card element. The challenge QR stays dark on white with its 4-module quiet zone in both palettes.
6. **Original IP only.** No third-party game names, characters, maps, sounds or assets. Every visual is drawn in code; every sound is synthesized.
7. **Untrusted input.** URL parameters (`?seed=`, `?event=`, `?warm=`, `?booth=`, `?cb=`, `?touch=`, `?preview=`) are sanitized before use. Pilot tags are `[A-Z0-9]{3}`, and stored ladder rows, score traces and ghost flights included, are re-validated on read. Rows written by older versions must keep loading.
8. **Autopilot runs never reach the ladder.** `?preview=results` runs come from `previewRun()`. The UI saves only through `lockRun()`, which refuses preview and attract runs, so the autopilot can never become the #1 ghost; it never calls `saveEntry` itself (a test enforces this).
9. **Licenses ship with the assets.** `THIRD_PARTY_LICENSES.txt` and `public/THIRD_PARTY_LICENSES.txt` stay identical and carry the full license of every bundled font and of every library compiled into the JavaScript bundle. A new font or runtime dependency brings its license with it (a test enforces this).
10. **The booth broadcast stays local and validated.** `boothSync.ts` talks over `BroadcastChannel` or `storage` events, never the network, and takes browser objects and the clock from its caller. Every message goes through `parseBoothMessage` before use. A Staff Ops config change waits until the run and its report are over. The wall demo never writes to storage. Wall and console styles live in `booth.css` under `.wall` or `.ops`, and nothing booth-related goes into the gameplay dock.

## Code style

- TypeScript strict; plain-data state; small pure helpers with JSDoc on exported functions.
- Group tests by feature beside the code under test. Keep MCP source and live subprocess checks together in `src/mcp/server.test.ts`. Prefer the `quiet()` arena (no scheduled waves) so each test controls every hostile.
- Keep runtime dependencies to the current set (`react`, `react-dom`, `lucide-react`, `@fontsource/*`).
