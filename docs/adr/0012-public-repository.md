# 0012. Public repository

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.2

## Context

E13.2 asks for a protected `main` and CodeQL scanning. On GitHub Free, rulesets and branch
protection apply only to public repositories, and code scanning on private repositories
needs a paid add-on. The project must cost nothing to run or develop.

## Decision

`ycollinv/codename-arathos` is public. `main` is protected by a ruleset that requires a pull
request and green checks, and blocks force pushes and deletion.

## Consequences

Branch protection, CodeQL and Actions minutes are free. The code is visible to anyone, so
secrets never go in the repository: configuration comes from environment variables, and
`.env` files are ignored by git.
