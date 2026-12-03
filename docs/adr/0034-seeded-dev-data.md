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
  - It covers every wiki use case of the MVP (E3, E5, E6) that the API can set up.
    `docs/seeded-data.md` lists who is who, what is where and who sees what.
  - People: `admin`, the DMs `dara` and `sol` (Ashfall), `mira` (player in both
    campaigns), `tor` (player in Ashfall, DM of Brightwater) and `wren` (Brightwater).
    Each password is the username followed by `-password`.
  - The seed sets up:
    - hidden pages and sections, and a revealed section on a hidden page;
    - shares;
    - a page in both campaigns, with a secret from each campaign;
    - tags, metadata and thumbnails;
    - an embedded image;
    - links to readable, unreadable and missing pages;
    - ordered sections;
    - Brightwater's "new pages start hidden" setting;
    - Ashfall's widgets and a scene.
  - Images are plain one-colour placeholders, drawn by the seed itself (E11.7).
- **One seed for everything.** The end-to-end tests (ADR 0032) use the same seed.
  `scripts/seed.test.ts` checks it against a real server.
- The passwords exist only in development and tests. They are never used for a deployment.

## Reasons

- Starting every run from the same known state saves recreating an admin and test
  accounts. It also makes manual checks repeatable.
- Seeding through the public API, rather than writing to the database, means the seed
  always matches what the app allows.
