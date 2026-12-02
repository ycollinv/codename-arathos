# 0020. Pages, titles, addresses and projection

- Status: Accepted (Yannik chose titles, addresses and the detach rule on 2026-12-02);
  the title rule is amended by ADR 0023
- Date: 2026-12-02
- Stories: E5.1, E5.12, E5.13, E6, E1.8

## Context

Milestone 3.2 builds the page model and the projection rules. The spec leaves three
choices open: whether page titles are unique, how a page shared by several campaigns is
addressed, and what happens to home campaigns when the admin detaches a campaign.

## Decision

- **Titles** are 1–120 characters, unique per campaign, ignoring case. Hidden pages count,
  so a clash with a hidden page hints that a page with that title exists (accepted).
  Adding a page to a campaign that already has its title is refused until one is renamed.
- **Addresses** are `/campaigns/<campaign>/pages/<page>`. The campaign in the address is
  the current campaign: new pages and sections take it as their home. A page opens from
  any of its campaigns, and is a 404 through any other.
- **Detaching a campaign** (admin, E1.8) leaves home campaigns where they are. Secrets stay
  with their campaign: its DMs lose the page unless they belong to another of its
  campaigns, and its hidden content stays readable only by its author and share list.
- Following from the spec:
  - A home campaign can be moved only to one of the page's campaigns, because a home
    outside them would leave its DMs unable to read the content.
  - Share lists hold only members of the page's campaigns.
- **Projection.**
  - One module (`apps/server/src/wiki/access.ts`) holds the visibility rules.
  - The page service builds each viewer's view of a page from those rules. Lists filter
    by them, and helper endpoints (share candidates, campaign choices) check them first.
- **Live changes.** A change publishes `wiki.page_changed` with only the page id, on the
  topic of each campaign the page is (or was) in. It reaches only people who could read
  the changed page or section before or after the change. Others learn nothing, not even
  that something changed. Clients fetch again through the projection.
- **Leak tests.**
  - `wiki/leak.test.ts` builds one instance with a secret for every rule in E6.1–E6.7.
  - As each player, it reads every REST path and records every WebSocket message.
  - It checks that no secret marker, and no id of a page the player never could read,
    reaches them. It also checks that the logs hold no titles or Markdown.
  - Every new read path adds itself to this harness.

## Consequences

Projection is checked per request in TypeScript, which is simple and fast enough for a
group of friends. Search (3.4) must filter inside the query, as the spec says; it will
reuse the same rules.
