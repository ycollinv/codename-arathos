# 0010. Repository workflow and tooling

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.2

## Context

Every change should be tested, reviewed and traceable to a story, with releases and
dependency updates handled automatically.

## Decision

- **Trunk-based development.** Short-lived branches off a protected `main`; one roadmap
  milestone is one pull request; pull requests need green checks.
- **Squash merging.** The pull request title becomes the commit on `main`, so titles follow
  Conventional Commits and name the story IDs, e.g. `feat(wiki): section locking [E5.6]`.
  A CI check enforces the title format.
- **Conventional Commits** are also checked on every local commit by a lefthook
  `commit-msg` hook (`scripts/commit-msg.ts`).
- **release-please** produces semantic versions and `CHANGELOG.md` from the commits on
  `main`. Before 1.0, a feature bumps the minor version.
- **Biome** lints and formats; lefthook runs it on staged files before each commit, and CI
  runs `biome ci`.
- **GitHub Actions** run typecheck, lint, tests and build on every pull request and every
  push to `main`.
- **Renovate** opens dependency updates weekly, grouped, never auto-merged.
- **CodeQL** scans JavaScript and TypeScript on every pull request, every push to `main`
  and weekly.
- Pull request and issue templates ask for story IDs.

## Consequences

`main` is always releasable and its history reads as a list of delivered stories. Some
settings live in GitHub, not in the repository: branch protection, squash-only merging,
allowing Actions to open pull requests, and installing the Renovate app.
