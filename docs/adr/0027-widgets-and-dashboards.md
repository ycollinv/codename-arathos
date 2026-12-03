# 0027. Widgets and dashboards

- Status: Accepted (Yannik chose one layout per dashboard, stacking on phones, on 2026-12-02)
- Date: 2026-12-02
- Stories: E8.1–E8.5, E11.5 (phones)

## Decision

- **Widget packages.**
  - One workspace package per widget: `packages/widgets/<type>`, named
    `@arathos/widget-<type>`.
  - Each exports a `WidgetDefinition` (contract in `packages/shared/src/widgets.ts`):
    - its type
    - whether players have controls
    - its state schema
    - its initial state
  - The MVP types are `room-code`, `wiki`, `party` and `combat-tracker`. The room code has
    no player controls.
  - The server and the web app each list the packages in a registry.
  - Phase 5 adds each widget's state, commands and views. Until then an instance's state
    is an empty object.
- **Instances** (`widget_instances`).
  - A campaign holds up to 50, of any types, several of a type allowed.
  - Each has its own saved state, deleted with it after confirmation.
  - Instances of a type are numbered: the first shows as "Party", later ones as
    "Party 2", "Party 3". A new instance takes one past the highest number of its type.
  - A new instance is on and not on the player dashboard.
- **Who sees what.**
  - DMs see every instance and its settings.
  - A player sees only instances that are on, marked "show on player dashboard" and
    have player controls, and only while they are at the live session (joined, session
    running). The server refuses "show on player dashboard" for widgets without
    player controls.
  - Players get type and number, never settings or state. Phase 5 projects each widget's
    state for players.
  - The player layout a player receives lists only the widgets they see.
- **Live updates.** Every change publishes `widgets.changed` on the campaign topic, without
  content. Clients fetch their own view again.
- **Dashboards** (`dashboard_layouts`, E8.5).
  - One saved grid per campaign for the DM dashboard and one for the player dashboard,
    as Yannik chose. There is no grid per screen size.
  - Grids are react-grid-layout, 12 columns. A panel is dragged by its name and resized
    from its corner.
  - Panels without a saved place go below the others.
  - Changes are saved 400 ms after the last move. Places of removed or unknown widgets
    are dropped.
  - Below 768 px wide, panels stack in one column in layout order: top to bottom, then
    left to right.
  - The DM arranges the player dashboard on its own tab. It lists the widgets marked for
    players, with those turned off noted.
- **Game view** (`/campaigns/:id/game`).
  - DMs get session controls, then the widgets card: "Add widget", plus tabs for their
    own dashboard and the player dashboard.
  - Players at the session get a fixed grid of their widgets.
- **The display view** shows widgets in milestone 4.3 (E8.6), from the same instances.

## Reasons

- Packages per widget keep each widget's code together and let phase 5 add them
  independently, as the spec's layout asks.
- One grid per dashboard is the least to arrange. Stacking keeps phones usable without a
  second layout.
- A content-free event and a fetch reuse the projection of every other read path (ADR
  0019), so no widget setting reaches a player through the socket.
- The 50-instance limit stops a slip, or a script, from filling a campaign. A real table
  needs a handful.

## Consequences

- Phase 5 adds per-widget state projection and commands. Until then, widget panels show a
  placeholder.
- The 4.3 display view reads enabled instances and its own layout. Turning a widget off
  must remove it there live.
