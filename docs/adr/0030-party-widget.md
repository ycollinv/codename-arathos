# 0030. Party widget

- Status: Accepted
- Date: 2026-12-02
- Stories: E9.4

## Decision

- **State.**
  - `{ entries: [{ id, pageId, top, left, bottomRight }] }`.
  - Up to 30 entries; each field holds up to 200 characters.
  - A full party refuses new entries with `widget.full`.
- **Who.** The same rule as the wiki widget:
  - DMs act on any party widget of the campaign.
  - Players act only on party widgets on their dashboard, while at the table.
  - Anyone allowed may add entries, remove entries and edit any entry's fields.
- **Adding.**
  - Adding needs a page the adder can read through the campaign.
  - The top field starts as the page title.
  - The fields are never linked to the page: renaming the page or editing the fields
    changes nothing on the other side.
- **What is shared.**
  - Adding an entry shares its texts and thumbnail with the table, like sending a section
    to the display (spec).
  - Dashboards and the display view therefore get the same view:
    `{ entries: [{ id, top, left, bottomRight, thumbnail: boolean }] }`.
  - Page ids stay on the server, so a page a player can't read is never named to them.
  - The thumbnail follows the page: when the page's thumbnail changes, widgets showing it
    refresh.
- **Thumbnails.**
  - Dashboards load them from `/api/campaigns/:id/widgets/:widgetId/images/:entryId`, for
    those who see the widget.
  - The display loads them from `/api/display/images/:code/:widgetId/:entryId`, while the
    widget is on.
  - Without a thumbnail, the entry shows the shared placeholder.
- **Commands.** `widget.party.add`, `widget.party.remove` and `widget.party.edit` are hub
  commands.
- **Editing.** A field saves when you press Enter or leave it. When two people edit the
  same field, the last save wins.

## Reasons

- Entries are deliberate shares (spec), so one view for everyone at the table is simplest.
  Keeping page ids out of it avoids naming pages a player can't read.
