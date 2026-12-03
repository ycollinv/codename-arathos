# Architecture decision records

Every approved decision is recorded here as a short ADR, so the reasons survive
alongside the code. The spec and the user stories remain the source of scope; an ADR
records _why_ a choice was made and what it rules out.

## Writing one

- Copy `template.md` to `NNNN-short-title.md`, using the next free number.
- Only approved decisions get an ADR. A choice the spec doesn't cover is asked about
  first, then recorded.
- ADRs are not edited once accepted. A change of mind gets a new ADR that supersedes
  the old one, and the old one's status links to it.

## Index

| #                                               | Decision                                                       | Status   |
| ----------------------------------------------- | -------------------------------------------------------------- | -------- |
| [0001](0001-record-architecture-decisions.md)   | Record architecture decisions                                  | Accepted |
| [0002](0002-bun-typescript-monorepo.md)         | Bun and TypeScript in one workspaces monorepo                  | Accepted |
| [0003](0003-server-and-storage.md)              | Hono server, SQLite with Drizzle, swappable search and pub/sub | Accepted |
| [0004](0004-server-side-projection.md)          | Every read path goes through one server-side projection        | Accepted |
| [0005](0005-realtime-protocol.md)               | Own realtime protocol over one WebSocket                       | Accepted |
| [0006](0006-web-app-stack.md)                   | React single-page app and its libraries                        | Accepted |
| [0007](0007-accounts-and-sessions.md)           | Invite-only accounts with server-side sessions                 | Accepted |
| [0008](0008-logging.md)                         | Structured logs with correlation IDs, never content            | Accepted |
| [0009](0009-testing-strategy.md)                | Testing strategy                                               | Accepted |
| [0010](0010-repository-workflow-and-tooling.md) | Repository workflow and tooling                                | Accepted |
| [0011](0011-hosting-and-updates.md)             | Docker image on GHCR, exposed through Tailscale Funnel         | Accepted |
| [0012](0012-public-repository.md)               | Public repository                                              | Accepted |
| [0013](0013-server-and-web-conventions.md)      | Server and web app conventions                                 | Accepted |
| [0014](0014-accounts-and-web-security.md)       | Accounts and web security details                              | Accepted |
| [0015](0015-merging-and-review.md)              | Claude merges on green CI; review at gates                     | Accepted |
| [0016](0016-admin-dashboard.md)                 | Admin dashboard: users, reset links, backups, logs             | Accepted |
| [0017](0017-docker-image-and-deployment.md)     | Docker image and deployment                                    | Accepted |
| [0018](0018-campaigns-and-members.md)           | Campaign names, member search and the admin as member          | Accepted |
| [0019](0019-realtime-core.md)                   | Realtime core: hybrid writes, topics and connection lifecycle  | Accepted |
| [0020](0020-pages-and-projection.md)            | Pages, titles, addresses and projection                        | Accepted |
| [0021](0021-markdown-editing-and-links.md)      | Markdown editing, links and missing pages                      | Accepted |
| [0022](0022-interim-dark-theme.md)              | Interim dark theme and design tokens                           | Accepted |
| [0023](0023-hidden-pages-never-block-titles.md) | Hidden pages never block titles or links                       | Accepted |
| [0024](0024-locks-and-drafts.md)                | Section locks and drafts over the live connection              | Accepted |
| [0025](0025-wiki-details.md)                    | Wiki landing, page details, images, search and deletion        | Accepted |
| [0026](0026-live-sessions.md)                   | Live sessions, room codes and displays                         | Accepted |
| [0027](0027-widgets-and-dashboards.md)          | Widgets and dashboards                                         | Accepted |
| [0028](0028-display-layout-and-scenes.md)       | Display view layout and scenes                                 | Accepted |
| [0029](0029-widget-views-room-code-and-wiki.md) | Widget views, room code and wiki widgets                       | Accepted |
| [0030](0030-party-widget.md)                    | Party widget                                                   | Accepted |
| [0031](0031-combat-tracker.md)                  | Combat tracker                                                 | Accepted |
| [0032](0032-end-to-end-load-and-ui-states.md)   | End-to-end tests, load test and UI states                      | Accepted |
| [0033](0033-mvp-closeout.md)                    | MVP closeout: offline writing, resend conflicts, correlation   | Accepted |
| [0034](0034-seeded-dev-data.md)                 | A seeded table for development                                 | Accepted |
| [0035](0035-no-display-hardware-target.md)      | No set hardware for the display view                           | Accepted |
