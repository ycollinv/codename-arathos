# 0018. Campaign names, member search and the admin as member

- Status: Accepted (Yannik chose all three on 2026-12-02)
- Date: 2026-12-02
- Stories: E2.6, E3.1–E3.3, E1.7

## Context

Campaigns and membership (phase 2) needed three details the spec leaves open.

## Decision

- **Campaign names** are 1–80 characters of free text (trimmed). Two campaigns may share a
  name. Lists sort alphabetically, ignoring case and accents.
- **Adding a member:** a DM types the start of a username and gets up to 10 active accounts
  whose username starts with it, ignoring case. Disabled accounts and existing members
  aren't offered. Any DM can see usernames this way.
- **The admin account** can be a campaign member like any account. Membership alone
  decides what it sees; the admin role still grants no campaign access (E1.7).
- Following from the spec: everything about a campaign is a 404 for non-members, and its
  settings are a 404 for players too (E3.2).

## Consequences

Usernames are visible to every DM through the member search, which suits a group of
friends on one instance.
