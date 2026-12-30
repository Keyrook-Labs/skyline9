# SKYLINE 9 // RELAY OVERRIDE: 30-second judge fast path

**v3.5.0 · Wave 17 · Category 3 Event Mini Game**

**Play now:** <https://keyrook-labs.github.io/skyline9/> (no login, no install, 60-second runs)

**Local v3.3.0 build:** Run `python3 -m http.server 8080 -d docs`, then use `http://localhost:8080/` with the query strings below. The Pages bundle loads over HTTP.

| # | Open | Do | What you see |
| --- | --- | --- | --- |
| 1 | [`?seed=C9-GDC27&event=GDC+2027`](https://keyrook-labs.github.io/skyline9/?seed=C9-GDC27&event=GDC+2027) | Press any key. `WASD` moves, click fires, `Space` smokes, `E` flashes. | A 60-second relay defence, then a Match Report with rank, telemetry and a challenge QR. |
| 2 | Same tab | Type `C9X`, `Enter`, then `R`. | **The `#1 C9X` ghost drone** flies your first run beside you, with a live `+ / −  vs #1` split. `H` hides and shows it. (If another run already leads this seed, you race that one.) |
| 3 | [`?screen=spectator&demo=duel`](https://keyrook-labs.github.io/skyline9/?screen=spectator&demo=duel) | Watch P2 cross P1's score. | **2-Player Booth Duel + Live Crown Banner on the Overhead Crowd Wall:** `C9B` racing `C9A`'s real 10 Hz ghost live on the exact same seed, triggering the emerald `LEAD TAKEN` / `NEW BOOTH RECORD` crown ribbon when the leader is overtaken. |
| 4 | [`?preview=duel`](https://keyrook-labs.github.io/skyline9/?preview=duel) | Hover or click a **Peak Clutch Highlight**, then click **Download Card (.PNG)**. | The telemetry cursor moves to the highlight's match timestamp. The souvenir PNG carries the duel verdict, same-seed margin, and challenge QR. |
| 5 | [`?screen=ops&demo=cup`](https://keyrook-labs.github.io/skyline9/?screen=ops&demo=cup) | Inspect the crowned 4-Fan Mini-Cup bracket (`SF1`, `SF2`, `GRAND FINAL`, `CHAMPION MKO`) and click **EXPORT CUP (.MD)** or **COPY RECAP**, or open [`?screen=spectator&demo=cup`](https://keyrook-labs.github.io/skyline9/?screen=spectator&demo=cup) for the live Jumbotron Grand Final. | **Booth Staff Ops + Mini-Cup OS:** zero-Wi-Fi 4-fan bracket orchestration, custom P1/P2 fan tags beamed over `BroadcastChannel`, Cup Markdown export, Top-5 CSV export, and Souvenir PNG Champion cards. |
| 6 | [`?touch=1`](https://keyrook-labs.github.io/skyline9/?touch=1) | Or scan a Match Report's QR with a phone. | The dual-thumb deck: movement stick, **FIRE**, **SMOKE**, **FLASH**. |
| 7 | Live game | Crack a shield with Arc Flash or trigger Overdrive. Toggle **A11Y** with `C` and sound with `M`. | A short impact hold and directional kick with motion enabled. The Act III heartbeat follows the SFX toggle. |

## See the wall follow you live (one minute)

1. Open [`?booth=1&seed=C9-GDC27&event=GDC+2027`](https://keyrook-labs.github.io/skyline9/?booth=1&seed=C9-GDC27&event=GDC+2027) and click **WALL** (bottom right).
2. Drag the wall tab into its own window and put the two side by side. Browsers pause hidden tabs, so both need to be visible.
3. Click the game window and play. The wall follows about ten times a second. Click **OPS** to watch the kiosk from a third window.

The windows talk through the browser's `BroadcastChannel`, so no data leaves the computer and they stay in sync with Wi-Fi off. That also means they must be windows of one browser profile on one computer, such as a booth PC driving two or three displays.

More: [README](README.md) · [AI workflow story](AI_SHOWCASE.md)
