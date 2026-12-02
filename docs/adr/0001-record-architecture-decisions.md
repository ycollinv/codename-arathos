# 0001. Record architecture decisions

- Status: Accepted
- Date: 2026-12-02
- Stories: E13.2

## Context

The project is built in many sessions, by a human owner and by Claude, against a spec
in which every choice was approved. Reasons get lost between sessions unless they live
next to the code.

## Decision

Approved decisions are recorded as short ADRs in `docs/adr/`, numbered in order. Choices
the spec doesn't cover are asked about before they are built, and recorded once approved.
Accepted ADRs are never rewritten; a new ADR supersedes an old one.

## Consequences

Anyone, including a fresh Claude session, can see why the code is shaped as it is.
Writing an ADR becomes part of a pull request that makes a decision.
