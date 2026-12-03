# 0029. Widget views, room code and wiki widgets

- Status: Accepted
- Date: 2026-12-02
- Stories: E9.1, E9.2, E9.3, E13.5 (widget commands)

## Decision

- **Where widget code lives.**
  - Each widget package exports its definition, state schema, command names, command
    payload schemas and view schemas.
  - The server implements commands and projections in `apps/server/src/widgets/`, because
    they need the page service.
  - The web app has the views in `apps/web/src/widgets/`.
  - Commands travel over the live connection, registered in the hub as
    `widget.<type>.<action>`.
- **Views are projected per viewer.**
  - `GET /campaigns/:id/dashboard` gives each widget a `view` for the viewer. The display
    gets its own view in `display.view`.
  - Changes publish `widgets.changed`, without content.
  - Page and section changes reach widgets showing that page, so edits appear live
    and a deleted section clears the widget.
- **Room code** (E9.1).
  - Display view: the code and `<origin>/join/<code>`, while a session is live.
  - DM controls: the code, the join and display links with copy buttons, and New code.
  - The widget never reaches the player dashboard.
- **Wiki widget** (E9.2).
  - State: `{ current: { pageId, sectionId, sentBy } | null, pinned }`.
  - Sending a section:
    - The sender must be able to read the section through this campaign.
    - DMs send to any of the campaign's wiki widgets.
    - Players send only to wiki widgets on their dashboard (on and marked for players),
      only while at the table, and never to a pinned one.
    - Sending changes nothing about the section's visibility.
  - Only DMs pin, unpin and clear.
  - The display view is its own principal: it gets the section's page title, thumbnail,
    title and Markdown, whoever can read it.
  - A dashboard names the current section, with its page title and thumbnail, only to
    viewers who can read it. Everyone else sees "Nothing shown". The leak harness checks
    this as a player.
- **Display images.**
  - `GET /api/display/images/:code/:widgetId/:name` serves an image only while:
    - the code is live;
    - the widget is an enabled wiki widget of that campaign;
    - the image is the thumbnail of the page on show, or embedded in the section on show.
  - Displays have no account, so the code and the widget stand in for one.
  - Links render as plain words on the display.
- **Managing content from the widget** (E9.3). The widget searches, then opens a page and
  lists its readable sections. Each section can be sent, and shows the same hide, reveal
  and share controls as the wiki page, with the same rights.

## Reasons

- Server-side projection for every read path: a hidden section on the display view never
  reaches a player's dashboard (spec).
- Reusing the wiki's controls keeps one set of rules for hiding and sharing.
