# 0004. Every read path goes through one server-side projection

- Status: Accepted
- Date: 2026-12-02
- Stories: E6, E1.8, E5.12, E5.13

## Context

DMs hide secrets in pages and sections, and pages can belong to several campaigns. A
secret that reaches a player's browser has leaked, even if the UI hides it.

## Decision

- One visibility model for every resource (page, section, widget item): revealed or
  hidden, an optional share list, a home campaign, and a parent that gates its children.
- One function, `project(resource, viewer)`, bakes what each viewer receives. Every read
  path uses it: REST, WebSocket events, search, backlinks, link previews, images and logs.
- Unreadable resources return 404, not 403, and leave no placeholder or hint.
- The projection and its leak test harness land (milestone 3.2) before any wiki UI. Every
  new read path adds a leak test, run as a player account.

## Consequences

Visibility rules live in one place and are tested in one place. Each new feature pays the
cost of routing its reads through the projection and adding leak tests. Timestamps and
versions are not masked; that hint is accepted.
