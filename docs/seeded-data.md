# The seeded data

`bun run dev` starts from this data every time (ADR 0034). It is made by `scripts/seed.ts`
and checked by `scripts/seed.test.ts`. Use `bun run dev --keep` to keep your changes
between runs.

## People

Every password is the username followed by `-password`.

| Sign in | Password         | Ashfall                | Brightwater  |
| ------- | ---------------- | ---------------------- | ------------ |
| `admin` | `admin-password` | no access (admin only) | no access    |
| `dara`  | `dara-password`  | DM                     | not a member |
| `sol`   | `sol-password`   | DM (promoted, E3.4)    | not a member |
| `mira`  | `mira-password`  | player                 | player       |
| `tor`   | `tor-password`   | player                 | DM           |
| `wren`  | `wren-password`  | not a member           | player       |

## Ashfall

| Page             | Owner | What to try                                                                                                                                                                                                                                                                   |
| ---------------- | ----- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Mill**         | dara  | **Header** with links (E5.8): `[[Vault]]` is a link only for those who can read the Vault, and `[[Old Road]]` doesn't exist yet. **Tags, metadata and a thumbnail** (E5.3). An **embedded image** in "Map" (E5.9). "Miller's debt" is **hidden and shared with mira** (E6.3). |
| **Vault**        | dara  | A **hidden page** (E6.1). Its "Door" section is revealed but still unreadable to players, because the page is hidden (E6.5). "Hoard" is hidden too.                                                                                                                           |
| **Mira Ashwood** | mira  | A player's own page with a thumbnail. Its "Secret" section is hidden: mira, dara and sol read it, tor doesn't.                                                                                                                                                                |
| **Torvin**       | tor   | A second player page; it links to the Vault, which tor can't read.                                                                                                                                                                                                            |
| **Session log**  | dara  | Three sections in order, for moving sections and for search (E5.4, E5.10). Try searching "millstones".                                                                                                                                                                        |
| **The Ferryman** | dara  | **One page in both campaigns** (E5.12). "True name" is hidden in Ashfall: dara and sol read it, Brightwater's DM doesn't. "Toll" is hidden in Brightwater: tor reads it, Ashfall's DMs don't (E5.13, E6.7).                                                                   |

Widgets: room code, wiki, party and combat tracker, with player controls on the player
dashboard. Scene: "Arrival".

## Brightwater

New pages from a DM start **hidden** here (a campaign setting, E3.2).

| Page                | Owner | What to try                                                                |
| ------------------- | ----- | -------------------------------------------------------------------------- |
| **Harbour**         | tor   | Revealed; links to The Ferryman.                                           |
| **Smugglers' Cove** | tor   | Started hidden by the setting; **shared with mira**, so wren can't see it. |
| **Mira's letters**  | mira  | A player's page she hid herself: mira and tor read it.                     |
| **The Ferryman**    | dara  | Shared with Ashfall (see above); wren sees only "Appearance".              |

## Seeing each side

One browser holds several accounts (ADR 0014). Open a second tab, sign in there as
another person, and compare. For example:

- dara and mira on **Mill**: what each one sees, and the Vault link.
- tor in Ashfall and in Brightwater on **The Ferryman**.

## What the seed can't set up

These happen while people use the app, so try them by hand:

- **Locks and drafts** (E5.6, E5.7): edit a section as dara and open it as sol.
- **Deleting** pages and sections (E5.11).
- **Moving a hidden section's home campaign** (E5.13).
- **Adding or removing members** (E3.3, E3.6).
