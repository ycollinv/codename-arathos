# Arathos – working conventions

A self-hosted TTRPG campaign wiki and live session manager. Scope, behaviour and every
approved choice live in three docs owned by Yannik:

- Spec: https://claude.ai/artifact/VAc1RtKxyuHP483XznDXGn
- MVP user stories and acceptance criteria: https://claude.ai/artifact/5aZRkkXctSHXwHaXZsqvHk
- MVP roadmap (milestones and gates): https://claude.ai/artifact/UvGG1k5bVSvxCTDbrQ3eR2

Decisions and their reasons are in `docs/adr/`. Read the relevant ADRs before changing
anything they cover.

## Ground rules

- **Nothing unapproved.** If work needs a choice the spec, stories or ADRs don't cover,
  stop and ask before building it. Record approved choices as a new ADR.
- **One milestone, one pull request**, on a short-lived branch off `main`. Never push to
  `main` directly.
- **Pull request titles** follow Conventional Commits and list the story IDs:
  `feat(wiki): section locking [E5.6]`. Pull requests are squash-merged, so the title is
  the commit on `main`.
- **Tests ship with the code.** Unit and integration tests in the same pull request.
  Coverage thresholds (80% lines and functions per package) may only go up.
- **CI must be green**, then Claude squash-merges its own pull request, ticks the stories
  and starts the next milestone (Yannik's standing approval, ADR 0015). Yannik reviews at
  each roadmap gate. If CI doesn't run, don't merge: say so.
- **After a merge**, tick the story's acceptance criteria in the user stories doc.

## Non-negotiables from the spec

- **Server-side projection.** Every read path (REST, WebSocket events, search, backlinks,
  images, logs) goes through `project(resource, viewer)`. Hidden data never leaves the
  server for a viewer who can't read it. Unreadable resources return 404 and leave no hint.
  Every new read path gets a leak test, run as a player.
- **Logs record events, never content**: no Markdown, titles or metadata values.
- **Every UI string is behind an i18next key.** The server returns error codes, never
  sentences. Dates and numbers use Intl.
- **Interim styling only.** Plain, accessible React Aria components, styled through the
  tokens and shared classes in `apps/web/src/styles/` (ADR 0022). No new colours or sizes
  outside `tokens.css`; the real design comes with the Figma pass.
- **Free to run.** No paid services, no AI or model calls, no generated media.
- **Everything is free text.** No system-specific numbers or calculations.

## Layout

```
apps/server         Hono HTTP + WebSocket server (Bun)
apps/web            React single-page app (Vite)
packages/shared     Zod schemas, protocol types, error codes
packages/widgets/*  one package per widget (@arathos/widget-<name>)
scripts/            repository scripts (dev runner, seeded table, commit message check, smoke test)
deploy/             deployment files (Tailscale Funnel config); Dockerfile and compose.yaml at the root
e2e/                Playwright end-to-end and axe tests, k6 load test (ADR 0032)
docs/adr/           architecture decision records
```

Workspace packages are imported as TypeScript source; only the apps build.

Server: `src/http/` (Hono app, routes, sessions and CSRF, error codes, static serving),
`src/auth/` (accounts, sessions, invites, rate limits), `src/admin/` (user management,
reset links, backups, log queries), `src/db/` (schema, client,
migrations; generated SQL in `drizzle/`), `src/logging/` (pino, log context, logs table),
`src/cli/` (commands such as `create-admin`), `src/campaigns/` (campaigns and members),
`src/realtime/` (WebSocket hub, topics and the `/api/ws` route; ADR 0019), `src/wiki/` (pages,
sections, visibility rules in `access.ts`, and the leak-test harness; ADR 0020),
`src/sessions/` (live sessions, room codes, displays; ADR 0026), `src/widgets/` (widget
instances, dashboards and the widget registry; ADR 0027).
Web: `src/app/` (router and route guards, providers), `src/routes/` (pages),
`src/components/`, `src/widgets/` (widget controls and display views; ADR 0029), `src/lib/` (API client and calls, realtime client, client logger, validation),
`src/i18n/` (English strings).

Tests: server tests build the whole app with `createTestApp()` from `src/test-utils.ts`
(real SQLite, controllable clock); web tests use `renderApp()` and `fakeApi()` from
`src/test/`.

## Commands

Run from the repository root:

| Command                             | What it does                                                                                 |
| ----------------------------------- | -------------------------------------------------------------------------------------------- |
| `bun install`                       | Install everything and set up the git hooks                                                  |
| `bun run dev`                       | API on :3000 and Vite on :5173 (proxies /api); Ctrl+C stops both (`scripts/dev.ts`)          |
|                                     | Starts from the seeded table each time (`apps/server/dev-data`, ADR 0034); `--keep` keeps it |
| `bun run check`                     | Typecheck, lint, test and build: what CI runs                                                |
| `bun run typecheck`                 | `tsc` in every package                                                                       |
| `bun run lint` / `bun run lint:fix` | Biome check / apply fixes                                                                    |
| `bun run test`                      | All tests with coverage                                                                      |
| `bun run build`                     | Build the apps                                                                               |
| `bun run e2e`                       | Build, then Playwright end-to-end and axe tests (`E2E_CHROME=1`: installed Chrome)           |
| `bun run e2e:server`                | Build, then the seeded app on :4173, for `k6 run e2e/load/table.js`                          |

## Code style

- TypeScript strict, plus the extra checks in `tsconfig.base.json`. Access index signatures
  with brackets (`process.env["NAME"]`); Biome's `useLiteralKeys` is off for that reason.
- Biome formats (tabs, 100 columns, double quotes). Don't hand-format.
- Relative imports include the `.ts` extension.
- Tests sit next to the code as `*.test.ts(x)`. Server, shared and scripts use `bun:test`;
  the web app uses Vitest.
- New error codes go in `packages/shared/src/errors.ts`, with an HTTP status in
  `apps/server/src/http/errors.ts` and an English message under `errors.<code>`.
- Log with dotted events and scalar meta: `logger.info({ pageId }, "wiki.page_opened")`.
  Errors are logged with `errorFields(error)`, never their message.
- Never log credentials: tokens, passwords, cookies. Paths with tokens are logged with a
  placeholder (`loggablePath`, and the router's `nav.resolved`).
- Routes needing a user use `requireUser` / `requireAdmin`; read the user with
  `currentAuth(c)`. Writes from other sites are refused by `originCheck`.
- One browser holds several accounts (ADR 0014): requests name theirs in the
  `x-arathos-account` header (`apiRequest` adds it) or, for images and the WebSocket,
  the `?as=<userId>` parameter. Never fall back to another account.
- Changes others should see live publish to a topic through `Realtime` (injected into
  services); content goes out only through a topic's projection. Session ends close
  sockets (ADR 0019).
- Schema changes: edit `apps/server/src/db/schema.ts`, run `db:generate`, commit the SQL.
- Git hooks (lefthook): Biome on staged files before each commit, and a Conventional
  Commits check on each commit message.
