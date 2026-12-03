# 0032. End-to-end tests, load test and UI states

- Status: Accepted
- Date: 2026-12-03
- Stories: E11.5, E12, E13.1

## Decision

- **End-to-end tests** (`e2e/`, a workspace package, `@arathos/e2e`).
  - Playwright runs the built app from `e2e/server.ts`: a fresh data folder, the bootstrap
    admin, and a table seeded through the public API (`e2e/seed.ts`). The table is a DM,
    two players, a campaign, a revealed page, a hidden page and all four widgets.
  - `tests/table.spec.ts` plays a whole session with a DM, two players and a display:
    - starting a session and joining;
    - the room code on the display;
    - sending a section, and a hidden one that reaches the display but not the players;
    - the combat tracker and its turn;
    - ending the session.
  - `tests/accessibility.spec.ts` runs axe on every page and on the confirmation dialogs,
    and fails on any violation. React Aria's hidden live announcer is excluded: it isn't
    part of the app's markup.
  - `tests/phone.spec.ts` covers the player dashboard and the wiki at 390 px wide (E11.5):
    panels stack, and nothing overflows sideways.
  - `bun run e2e` builds and runs everything. `E2E_CHROME=1` uses an installed Chrome.
    In CI, the job `End-to-end and accessibility` runs on every pull request.
- **Load test.**
  - `e2e/load/table.js` (k6): ten accounts join one live session. Each keeps a WebSocket
    open, edits a combat row every second and reads its dashboard.
  - The thresholds: no failed requests or commands, and p95 under 500 ms.
  - It runs on demand and on the release-please pull request
    (`.github/workflows/load.yml`), against `bun run e2e:server`.
  - A local run showed p95 of 113 ms and every command acknowledged.
- **UI states found missing in the sweep.**
  - While the live connection is down, the game view is `inert` and `aria-busy`, next to
    the existing reconnecting banner (E12.4).
  - The display view says when nothing is on it (E12.2).
  - The display's connection indicator no longer fades: axe flagged its contrast.
  - The widgets' own search forms are no longer search landmarks, because two widgets
    side by side made duplicate landmarks.
- **Display performance check** (E11.4). This needs the computer that will drive the
  table screen: Yannik runs it at the MVP gate.

## Reasons

- Seeding through the public API keeps the tests honest: nothing reaches into the
  database.
- One worker and a fresh server per run keep the tests independent of rate limits and of
  each other.
