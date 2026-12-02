# 0015. Claude merges on green CI; review at gates

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.2
- Amends: [0010](0010-repository-workflow-and-tooling.md)

## Context

Waiting for a review of every milestone's pull request slowed development and spent effort
on hand-offs. Yannik asked for a faster loop and will test the MVP end to end at the end.

## Decision

- When CI passes on a pull request, Claude squash-merges it, ticks the stories it
  delivered and starts the next milestone, without waiting.
- Yannik reviews at each roadmap gate, and any pull request whenever he likes.
- If CI doesn't run (for example during a GitHub outage), Claude doesn't merge.
- Choices the spec doesn't cover are still asked about before they are built.

## Consequences

Milestones land back to back. Mistakes surface at gates instead of per pull request,
which the test suite and the ADRs make cheaper to find and reverse.
