# 0026. Live sessions, room codes and displays

- Status: Accepted (Yannik chose the room-code rate limits on 2026-12-02)
- Date: 2026-12-02
- Stories: E7, E8.1 (game view), E1.6 (restore while live)

## Decision

- **Sessions.**
  - At most one live session per campaign, started, re-coded and ended by any of its
    DMs.
  - A session and its attendance are kept in the database (`live_sessions`,
    `session_members`), so a server restart doesn't end it.
  - The campaign list's "live" flag and the restore refusal (E1.6) read them.
- **Room codes.** 6 characters from `ABCDEFGHJKMNPQRSTUVWXYZ23456789`: no I, L, O, 0
  or 1. They are read ignoring case, spaces and dashes, and never logged.
- **Joining** (`/join`, `/join/<code>`):
  - Signed-in members of the campaign only. Non-members are refused and never added.
  - Wrong codes count 10 per account and 20 per address in 15 minutes. Right codes
    never count.
  - After joining, the member lands in `/campaigns/<id>/game`.
- **Displays** (`/display`, `/display/<code>`) have no account and no app chrome.
  - A display checks the code over HTTP, then opens its own WebSocket
    (`/api/display/ws`), refused from other sites.
  - Wrong codes count 20 per address in 15 minutes.
  - Each screen keeps an id in its browser, so a reload comes back as the same "Display N".
  - Displays receive only display-view content. In 4.1 that's nothing beyond "connected".
  - Displays reconnect on their own. A new code, an ended session or a removal sends
    them back to the code prompt, with a message for each.
- **Who is at the table.**
  - DMs see each joined member as connected (has an open connection) or away, and each
    display as connected or away, live.
  - Removing a member drops them from attendance, never from the campaign.
  - Removing a display disconnects it.
- **Seeing a session.**
  - Players see only whether a session is live and whether they joined; never the code.
  - Changes are announced on the campaign's topic without content; clients fetch their
    own view.
- **Game view.**
  - DMs always get the DM dashboard: session controls and the table for now.
  - Players see "No session running", a join link while live, or their dashboard once
    they have joined.
  - Widgets arrive in 4.2.
