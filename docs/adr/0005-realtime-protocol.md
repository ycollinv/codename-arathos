# 0005. Own realtime protocol over one WebSocket

- Status: Accepted
- Date: 2026-12-02
- Stories: E10, E13.5

## Context

DM dashboards, player phones and display views all change shared state live, each
through its own permissions. Phones sleep and connections drop mid-session. New widgets
must plug in without protocol changes.

## Decision

- Each client holds one WebSocket to the server; views never talk to each other.
- A command is validated, saved, then turned into one projected event per subscriber.
- One versioned envelope for commands, acknowledgements, events and ephemeral messages,
  defined as Zod schemas in `packages/shared`.
- Message types are namespaced per feature (`wiki.*`, `session.*`, `widget.<name>.*`);
  each widget registers its commands and events in one registry.
- Per-topic sequence numbers; a client that sees a gap asks for a snapshot. A full
  projected snapshot is sent on every reconnect.
- Client-generated command IDs make resent commands safe to apply once.
- Heartbeat about every 15 seconds; reconnect backoff from 0.5 s to 10 s with jitter.
- Errors are codes, translated by the client.

## Consequences

More to build than an off-the-shelf sync library, but the projection stays in control of
every byte a viewer receives. A dropped connection never changes game state.
