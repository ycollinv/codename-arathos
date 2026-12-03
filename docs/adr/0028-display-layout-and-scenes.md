# 0028. Display view layout and scenes

- Status: Accepted (Yannik chose how scenes are managed and activated on 2026-12-02)
- Date: 2026-12-02
- Stories: E8.3 (display part), E8.6, E8.7

## Decision

- **Display layout** (E8.6).
  - One per campaign, stored with the dashboard layouts (`dashboard_layouts`, kind
    `display`).
  - Each place is `{ i, x, y, w, h }` in fractions of the 16:9 canvas. Array order is
    drawing order: later items are on top.
  - The smallest place is 5% of each side.
- **Placing new widgets.** A new widget is 30% by 30%. It goes to the first free spot,
  scanning rows from the top left in 5% steps. With nothing free, it cascades from the top
  left. Widgets made before this milestone get a spot the same way when the editor opens.
- **Editing.**
  - The DM gets a "Display view" tab: a scaled preview where they select a widget, then:
    - drag and resize it (react-moveable), kept inside the canvas;
    - move it with the arrow keys (1%, or 5% with Shift);
    - bring it forward or send it back one layer.
  - Nothing snaps.
  - Changes save 400 ms after the last one.
- **What displays get** (E8.3, E8.6).
  - `display.view` on their own socket: the widgets that are on (type and number) and their
    places.
  - It is sent on connecting and after every widget, layout or scene change.
  - Widgets turned off keep their place for when they come back.
  - Until phase 5, a widget shows its name on the display.
- **Scenes** (E8.7, `scenes` table).
  - A scene holds a name (1–80 characters), the widgets that were on with their state, and
    the display layout. A campaign has up to 50.
  - DMs only. Scenes can be created from the current setup, renamed, updated (replaced by
    the current setup) and deleted **at any time**, live or not, as Yannik chose. "Out of
    game" means they can be prepared ahead.
  - Activating asks for confirmation first, as Yannik chose, because it replaces what the
    widgets hold.
  - Activation runs in one transaction:
    - the scene's widgets are turned on with their saved state;
    - **widgets the scene doesn't include are turned off**, keeping their state (Yannik's
      choice);
    - the display view takes the scene's layout;
    - deleted widgets are skipped.
  - One event then updates displays and dashboards together.
  - Saved state that no longer fits a widget's schema falls back to its initial state.
  - Logs record scene ids, never names.

## Reasons

- Fractions make every screen show the same layout. Array order gives layering without a
  separate z value.
- Keyboard moves keep the editor usable without a mouse.
- Turning other widgets off makes a scene the whole table setup, so activating it always
  gives the same result.

## Consequences

- Phase 5 widgets store their state in the instance, so scenes capture it with no extra work.
  Page references live in that state.
