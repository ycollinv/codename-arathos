# 0023. Hidden pages never block titles or links

- Status: Accepted (Yannik, 2026-12-02); amends ADR 0020 (titles) and ADR 0021 (links)
- Date: 2026-12-02
- Stories: E5.1, E5.8, E5.12, E6.1

## Context

A player saw `[[Waterdeep]]` as "not created yet", tried to create it, and got "a page in
this campaign already has that title". The error confirmed that a hidden Waterdeep
exists, which breaks "hidden content leaves no hint".

## Decision

- **A title is taken only by a page the person can read** in that campaign, ignoring
  case. A hidden page never blocks a title for someone who can't see it, so creating a
  page, or adding one to a campaign, never reveals it.
- **Two pages of one campaign may then share a title** while one is hidden from some
  readers. Those who can read both see both, and can't create a third. The DM can rename
  or merge them.
- **A link only reaches a page its reader can read.**
  - Saving a section records, for each new link, a page the writer can read.
  - Each reader's link leads to the saved page if they can read it; otherwise to a page
    of that title they can read; otherwise it shows "not created yet".
  - A hidden page can't be linked by someone who can't see it.
  - Someone who reads two pages of one title gets the older one.
- The leak harness checks that creating a page with a hidden page's title succeeds.

## Consequences

Missing and unreadable links still look the same, and creating from a link always
works. Duplicate titles become possible, visible only to people who can read both.
