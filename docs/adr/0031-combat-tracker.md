# 0031. Combat tracker

- Status: Accepted
- Date: 2026-12-02
- Stories: E9.5

## Decision

- **State.**
  - `{ entries: [{ id, name, value }], current: entryId | null }`.
  - Up to 50 rows; each text holds up to 100 characters.
  - A full table refuses new rows with `widget.full`.
  - Both texts are free text: nothing is calculated.
- **Who.** The same rule as the other widgets:
  - DMs act on any combat tracker of the campaign.
  - Players act only on trackers on their dashboard, while at the table.
  - Anyone allowed adds rows (empty, at the bottom), edits either field, moves a row one
    place up or down, sorts and removes rows.
  - Only DMs move the highlight; players get `common.forbidden`.
- **Quick sort.**
  - Highest value first.
  - A value counts as a number only when written plainly (`12`, `-3`, `4.5`, `4,5`).
  - Everything else goes to the bottom in its current order, and ties keep their order.
- **Highlight.**
  - Next and previous wrap around. From no highlight, they start at the first or last row.
  - A DM can pick a row directly, or clear the highlight.
  - Removing the highlighted row clears it.
- **Views.** Dashboards and the display view get the same view, the whole state, since
  the table is shared at the table. The current row is marked with `aria-current`.
- **Commands.** `widget.combat_tracker.add`, `.remove`, `.edit`, `.move`, `.sort`,
  `.highlight` and `.step`. The protocol's type names allow no hyphen, so the namespace
  uses `combat_tracker`.
- **Persistence.** The table is widget state, so it survives the end of a session and is
  included in scenes.

## Reasons

- Plainly written numbers keep the "everything is free text" rule while making the quick
  sort predictable.
