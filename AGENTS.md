# Working on SKYLINE 9

Read [the shared Junie guidelines](.junie/guidelines.md) and [game methodology](docs_dev/METHODOLOGY.md) before editing gameplay.

- Keep the headless engine on seeded fixed steps. Presentation effects and the browser clock belong outside simulation. Compare the score, events, telemetry and flight trace on identical inputs when changing gameplay or reporting.
- Verify the cabinet at 1280×800, including the longest Match Report. Check the reduced-motion preference, the A11Y setting and the SFX toggle when adding visual or audio effects.
- Keep the kiosk, crowd wall and staff console on the validated local booth channel. Keep card text within its safe area and preserve the challenge QR quiet zone.
- Run `npm test`, `npm run typecheck`, `npm run build` and `npm run build:pages` for a release. The project ships shared IDE configurations for the dev server, tests and Pages build.
