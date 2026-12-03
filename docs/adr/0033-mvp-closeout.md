# 0033. MVP closeout: offline writing, resend conflicts, correlation

- Status: Accepted
- Date: 2026-12-03
- Stories: E10.2, E10.3, E10.5, E13.3 (and checks for E1.7, E3.4, E3.6, E5.11, E8.1, E9.5, E10.4)

## Decision

- **Waiting while reconnecting** (E10.2).
  - While the live connection is down, the app's main area is `inert` and `aria-busy`, and
    the reconnecting banner shows.
  - Open section editors are the exception: the main area stays usable while one is open,
    so writing goes on. Their Save button waits for the connection.
  - The game view keeps its own `inert`. The display view keeps its last frame and shows a
    small indicator, as before.
- **Unsaved text** (E10.5).
  - Every change in a section editor is also kept in this browser's storage, under
    `arathos:draft:<userId>:<sectionId>`, alongside the server draft (E5.7).
  - When editing starts, the server's draft wins. Without one (the lock was lost, or the
    tab reloaded), this browser's copy resumes.
  - Saving or discarding removes the local copy.
  - Draft commands made while offline are resent on reconnect.
- **Resent commands that conflict** (E10.3).
  - Widget instances carry a `version` (migration `0013`), raised by every state change
    and by scene activation. Dashboards show it to clients.
  - Every widget command carries the version its sender saw.
  - A command the client sends again after a drop is marked `resent`. The server refuses
    it with `command.conflict` if the widget changed since. The client shows "Someone
    changed this while you were offline…".
  - Commands sent live aren't checked this way, because the table is edited by several
    people at once. Section saves already refuse stale versions (E5.5).
- **Correlation** (E13.3). Events now carry the correlation ID of the request or command
  that caused them, taken from the log context. So one ID links a click, its command or
  request, the writes it logged and the events everyone received.
- **Checks added for criteria that were already met.**
  - The admin is a viewer in the leak harness, and gets 404 on every campaign path (E1.7).
  - A removed member loses their own pages, which the campaign's DMs keep (E3.6).
  - Deleting a page tells its readers and clears it from the display (E5.11).
  - Opening another campaign stops following the first (E8.1).
  - A role change switches the open game view (E3.4).
  - The combat highlight follows its row (E9.5).
  - A restart keeps everything (E10.4). Display and player reloads are covered end to end.
- **Link previews** (E6.6). In the MVP these are the editor preview's link targets. They come
  only from each section's server-projected links and from the viewer's readable page
  list.

## Reasons

- Checking only resent commands keeps live play smooth, while still catching what a drop
  would otherwise overwrite silently.
