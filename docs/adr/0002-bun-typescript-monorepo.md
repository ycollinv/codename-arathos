# 0002. Bun and TypeScript in one workspaces monorepo

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.2

## Context

The server, the web app, the shared schemas and every widget must agree on the same
types, including the realtime protocol. Widgets are first-party code, not plugins
loaded at runtime.

## Decision

- TypeScript end to end, in strict mode with extra checks (`noUncheckedIndexedAccess`,
  `exactOptionalPropertyTypes` and others in `tsconfig.base.json`).
- Bun is the runtime, package manager and server test runner.
- One Bun workspaces monorepo:
  - `apps/server` – the HTTP and WebSocket server
  - `apps/web` – the React single-page app
  - `packages/shared` – Zod schemas, protocol types, error codes
  - `packages/widgets/*` – one package per widget
- Workspace packages are consumed as TypeScript source (`exports` points at `src/`); only
  the two apps have a build step.

## Consequences

One install, one lockfile and one set of tools. A change to a shared schema is
type-checked against every consumer in the same pull request. The server is tied to
Bun-specific APIs only where it gains something; Hono keeps the HTTP layer portable.
