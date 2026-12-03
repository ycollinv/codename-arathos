# 0035. No set hardware for the display view

- Status: Accepted
- Date: 2026-12-03
- Stories: E11.4

## Context

The spec named a Raspberry Pi 5 as the display view's performance baseline, and E11.4
asked for a smooth display on one. Yannik is no longer sure he will use a Raspberry Pi.

## Decision

The display view has no set hardware. It must run smoothly in Chromium at 1080p, with
every MVP widget on, on whatever computer drives the table screen. Every mention of the
Raspberry Pi is removed from the spec, the stories, the roadmap, the test plan and the
ADRs.

## Consequences

- E11.4 is checked by hand on the computer Yannik picks for the screen.
- The image is still published for x86 and ARM, so an ARM device remains possible.
