# SKYLINE 9 // RELAY OVERRIDE: 30-second judge fast path

**Play now:** <https://keyrook-labs.github.io/skyline9/> (no login, no install, 60-second runs)

**Offline copy:** `python3 -m http.server 8080 -d docs`, then use `http://localhost:8080/` in place of the address above. Serve it over HTTP: opening `docs/index.html` from disk shows a blank page.

| # | Open | Do | What you see |
| --- | --- | --- | --- |
| 1 | [`?seed=C9-GDC27&event=GDC+2027`](https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027) | Press any key. `WASD` moves, click fires, `Space` smokes, `E` flashes. | A 60-second relay defence, then a Match Report with rank, telemetry and a challenge QR. |
| 2 | Same tab | Type `C9X`, `Enter`, then `R`. | **The `#1 C9X` ghost drone** flies your first run beside you, with a live `+ / −  vs #1` split. `H` hides and shows it. (If another run already leads this seed, you race that one.) |
| 3 | [`?screen=spectator&demo=1`](https://keyrook-labs.github.io/skyline9/?screen=spectator&demo=1) | Nothing. | **The overhead Crowd Broadcast Wall**, mid-fight: score and clock, ghost pace bar, three relay pillars, play-by-play, Top 5 and a phone QR. |
| 4 | [`?screen=ops`](https://keyrook-labs.github.io/skyline9/?screen=ops) | Type a seed, **Push live**. | **Booth Staff Ops:** event and seed control, Top-5 CSV export, two-click ladder reset, launch and copy links. |
| 5 | [`?touch=1`](https://keyrook-labs.github.io/skyline9/?touch=1) | Or scan a Match Report's QR with a phone. | The dual-thumb deck: movement stick, **FIRE**, **SMOKE**, **FLASH**. |
| 6 | Any game or wall tab | Press `C`. | Okabe-Ito colorblind palette. In the game, hostiles also become shape-coded and motion is reduced. |
| 7 | [`?preview=results&seed=C9-GDC27`](https://keyrook-labs.github.io/skyline9/?preview=results&seed=C9-GDC27) | Nothing. | The Match Report and its QR on an autopilot run, which is never saved or ranked. |

## See the wall follow you live (one minute)

1. Open [`?booth=1&seed=C9-GDC27&event=GDC+2027`](https://keyrook-labs.github.io/skyline9/?booth=1&seed=C9-GDC27&event=GDC+2027) and click **WALL** (bottom right).
2. Drag the wall tab into its own window and put the two side by side. Browsers pause hidden tabs, so both need to be visible.
3. Click the game window and play. The wall follows about ten times a second. Click **OPS** to watch the kiosk from a third window.

The windows talk through the browser's `BroadcastChannel`, so no data leaves the computer and they stay in sync with Wi-Fi off. That also means they must be windows of one browser profile on one computer, such as a booth PC driving two or three displays.

More: [README](README.md) · [AI workflow story](AI_SHOWCASE.md)
