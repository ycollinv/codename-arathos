# 0034. A seeded table for development

- Status: Accepted (Yannik asked for it on 2026-12-03)
- Date: 2026-12-03

## Decision

- **Fresh data every run.**
  - `bun run dev` wipes `apps/server/dev-data` and starts the API on it, with the admin
    `admin` / `admin-password`.
  - Once the API answers, `scripts/seed.ts` fills it through the public API.
  - `bun run dev --keep` keeps the dev data from the last run and doesn't seed it again.
  - The real data folder, `apps/server/data`, is never touched.
- **What the seed holds.**
  - People:

    | Role   | Sign in | Password         |
    | ------ | ------- | ---------------- |
    | Admin  | `admin` | `admin-password` |
    | DM     | `dara`  | `dara-password`  |
    | Player | `mira`  | `mira-password`  |
    | Player | `tor`   | `tor-password`   |

  - Ashfall (DM dara; players mira and tor):
    - the revealed page Mill (section Wheel);
    - the hidden page Vault (section Hoard);
    - Mira's character page, with a hidden section of her own;
    - all four widgets, every one with player controls on the player dashboard;
    - the scene "Arrival".
  - Brightwater (DM tor; player mira): the page Harbour.
- **One seed for everything.** The end-to-end tests (ADR 0032) use the same seed.
  `scripts/seed.test.ts` checks it against a real server.
- The passwords exist only in development and tests. They are never used for a deployment.

## Reasons

- Starting every run from the same known state saves recreating an admin and test
  accounts. It also makes manual checks repeatable.
- Seeding through the public API, rather than writing to the database, means the seed
  always matches what the app allows.
