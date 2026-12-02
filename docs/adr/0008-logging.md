# 0008. Structured logs with correlation IDs, never content

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.3

## Context

Problems at the table must be reconstructable afterwards, from the click to the database
write. The admin can read the logs but must not learn campaign secrets from them.

## Decision

- Server: structured JSON logs with pino for every HTTP request and WebSocket command,
  with user, session, duration and outcome.
- Client: a small logger records navigation, user actions, WebSocket traffic and errors,
  batched to the server.
- One correlation ID follows each action from the browser to the command, the database
  write and every resulting event.
- Logs record what happened, never content: no Markdown, titles or metadata values.
- Logs are kept 14 days; the admin log viewer filters by user, session, correlation ID
  and time.

## Consequences

Every new command and route must log its outcome and must not log content; reviews check
both.
