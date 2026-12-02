# 0003. Hono server, SQLite with Drizzle, swappable search and pub/sub

- Status: Accepted
- Date: 2026-12-02
- Stories: E11.1, E11.3, E5.10

## Context

The app runs free, on one home machine (or a Raspberry Pi class device), for about
10 simultaneous users, 3 campaigns and 100 pages. A crash mid-session must lose
nothing. Growing past one server should not need a rewrite.

## Decision

- **Hono** for HTTP and WebSocket routes: runtime-agnostic, with typed RPC for the client.
- **SQLite in WAL mode** with **Drizzle** and versioned migrations that run on start.
  Database access sits behind a repository layer, so Postgres would be a driver swap.
- **SQLite FTS5** for search, behind a search interface; visibility is filtered inside
  the query, not afterwards.
- **In-memory pub/sub** behind an interface; Redis or NATS replace it if several servers
  ever run.
- Every command is saved before it is broadcast.

## Consequences

No external services to run or pay for; one file plus an assets folder is the whole
state, which makes backups simple. Write concurrency is limited to SQLite's single
writer, which is ample at this scale.
