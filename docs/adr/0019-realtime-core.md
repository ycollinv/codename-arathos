# 0019. Realtime core: hybrid writes, topics and connection lifecycle

- Status: Accepted (Yannik chose the hybrid split on 2026-12-02); amended by ADR 0024
  (wiki saves stay HTTP; locks and drafts use the live connection)
- Date: 2026-12-02
- Stories: E10.1–E10.3, E13.5, E1.3, E2.4, E3.3, E3.4, E3.6

## Context

ADR 0005 sets the protocol's shape. Building it (milestone 3.1) needed a few choices it
leaves open: which writes go over the socket, what the first topics carry, and what
closes a socket.

## Decision

- **Hybrid writes.** Live play and wiki changes are WebSocket commands. Accounts, admin
  work and membership stay HTTP requests; they publish events over the socket so open
  views update.
- **One socket per tab** at `GET /api/ws`, authenticated like any request (the tab names
  its account with `?as=`) and refused when another site opens it (Origin check).
- **Topics** are `kind:id`. A topic someone can't read gets `revoked`, exactly like an
  unknown one. The first topics:
  - `campaign:<id>` (members): events `campaign.updated`, `campaign.members_changed`.
  - `user:<id>` (that user): event `user.campaigns_changed`.

  Events in these topics carry no content: clients fetch again through the usual checks.
- **Sequence numbers** count per subscription, starting at the snapshot (0). The server's
  `epoch` changes on every start. A client resubscribes, and gets fresh snapshots, after
  every reconnect or gap.
- **Commands** carry a client UUID. The server remembers each user's command results for
  24 hours (`processed_commands`), so a resent command gets the same answer and is
  applied once. A command runs in one transaction; its events go out only after it
  commits.
- **Closing.** Close code 4001 when the session ends: signing out (that session),
  changing the password (the other sessions), disabling an account or using a reset
  link (all of the user's), and a restore (everyone). The tab then goes to sign-in.
  Close code 4002 when protocol versions differ; the page reloads. Removing a member
  revokes their campaign topic at once.
- **Heartbeat.** Clients ping every 15 s and reconnect when no pong comes within 10 s; the
  server drops sockets idle for 45 s. Reconnects back off from 0.5 s to 10 s with jitter,
  and retry at once when the tab comes back online or into view. While reconnecting, the
  page says so.

## Consequences

HTTP stays the path for rare, form-like work, with its rate limits and CSRF checks.
Content-free events keep projection in one place (the HTTP routes) until topics that
carry content arrive with pages (3.2), each with its own projection and leak test.
