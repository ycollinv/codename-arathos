# 0013. Server and web app conventions

- Status: Accepted (2026-12-02, with the milestone 1.2 pull request); amended by [0014](0014-accounts-and-web-security.md)
- Date: 2026-12-02
- Stories: E11.3, E13.3, E13.4

## Context

Milestone 1.2 builds the server and web skeleton. The spec fixes the libraries but not
these details, which every later milestone builds on.

## Decision

**Errors**

- Error codes are dotted and namespaced per feature (`common.not_found`,
  `wiki.section.locked`), listed once in `packages/shared/src/errors.ts`, each with its
  HTTP status in `apps/server/src/http/errors.ts`.
- Every error response is `{ "error": { "code", "correlationId" } }`.
- The web app adds two codes the server can't send: `client.network` and
  `client.bad_response`. Every code has an English message under `errors.<code>`, which
  a test enforces.

**Correlation IDs**

- They travel in the `x-correlation-id` header. The browser makes one per user action
  (`logger.action()`) and sends it with the requests that action causes.
- The server keeps a valid incoming ID or makes a new one, echoes it back, and attaches
  it to every log line written while handling the request (AsyncLocalStorage).

**Logs**

- The server writes pino JSON lines to stdout and to the `logs` table, which is purged of
  entries older than 14 days at start and every 6 hours.
- Events are dotted identifiers (`http.request`, `nav.resolved`); meta holds ids, counts
  and outcomes. Errors are logged by type and stack frames, never by message, since a
  message can quote content.
- The browser buffers entries and sends them to `POST /api/logs` every 5 seconds or every
  20 entries, and with `sendBeacon` when the page is hidden. Batches are capped at 100
  entries and 64 KB; at most 200 entries wait while offline.
- `POST /api/logs` is unauthenticated until accounts exist (milestone 1.3). After that it
  requires a session and is rate-limited.

**Migrations**

- Drizzle Kit generates forward-only SQL migrations into `apps/server/drizzle/`
  (`bun run db:generate`).
- All pending migrations run in one transaction at start-up. A failure rolls back
  everything and stops the server.

**Web app**

- TanStack Router routes are defined in code (`src/app/router.tsx`), not generated from
  files.
- Queries don't retry automatically: errors show a retry button instead.
- In development, Vite (port 5173) forwards `/api` to the server (port 3000). In
  production the server serves the built app and answers unknown non-API paths with
  `index.html`.

## Consequences

Every later feature adds its error codes and English messages in one place, and its logs
follow the same shape, so the admin log viewer (milestone 1.4) can filter them all alike.
