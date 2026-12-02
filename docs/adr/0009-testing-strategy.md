# 0009. Testing strategy

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.1

## Context

Changes must be safe to merge without manual regression testing, and a visibility leak is
the worst bug this app can have.

## Decision

| Level                 | Tool                                                                   | Covers                                                          |
| --------------------- | ---------------------------------------------------------------------- | --------------------------------------------------------------- |
| Unit                  | `bun test` (server, shared, scripts), Vitest and Testing Library (web) | Pure logic, components, protocol schemas                        |
| Integration           | `bun test` against a real SQLite database                              | API routes, WebSocket commands and events, migrations           |
| Visibility leak suite | `bun test`                                                             | Every projection rule, run as players against hidden content    |
| End-to-end            | Playwright                                                             | Full flows with a DM, two players and a display view            |
| Accessibility         | axe in Playwright                                                      | Every page and dialog                                           |
| Load                  | k6                                                                     | 10 simultaneous users with live WebSockets, before each release |

- Tests ship in the same pull request as the code they test.
- Coverage thresholds are enforced in CI. They start at 80% of lines and functions per
  package and can only be raised.
- The leak suite and end-to-end tests must pass before merging.

## Consequences

Every pull request carries its tests, so review covers both. End-to-end tests join CI in
phase 4, when there are live flows to test.
