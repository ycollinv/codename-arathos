# 0024. Section locks and drafts over the live connection

- Status: Accepted (Yannik, 2026-12-02); amends ADR 0019
- Date: 2026-12-02
- Stories: E5.6, E5.7

## Context

ADR 0019 said wiki edits travel over the live connection, but 3.2 and 3.3 built saving,
hiding and sharing as HTTP requests. Locks must end 60 seconds after the editor's
connection drops, so they need that connection.

## Decision

- **Commands.** Locking, unlocking, draft autosave and a DM's force-release are commands
  on the live connection: `wiki.lock`, `wiki.unlock`, `wiki.draft`,
  `wiki.force_unlock`. Saving a section, hiding, revealing and sharing stay HTTP
  requests. This amends ADR 0019.
- **Locks.**
  - Locks live in server memory, tied to the editor's connection. A server restart
    clears them; drafts survive.
  - A lock ends on save, on cancel, on a force-release, or 60 seconds after its
    connection drops.
  - Taking the lock again within those 60 seconds (a reconnect, or the same person's
    other tab or device) keeps it.
- **While a section is locked:**
  - Readers see "Being edited by <name>" in the section's view. The change reaches only
    people who can read the section.
  - Others can't open it for editing, and saving over it is refused (`section.locked`).
  - A DM of the section's home campaign can release the lock after a confirmation.
- **Drafts.**
  - The editor autosaves a private draft a second after typing stops.
  - Opening the section again, on any device, resumes the draft. "Discard draft" goes
    back to the saved text.
  - Cancel discards the draft. A save removes it. A dropped connection or a
    force-release keeps it.
  - Drafts are read only by their writer, never by DMs, and never logged.
- **Losing the lock while editing** closes the editor and says the text is kept as a
  draft.

## Consequences

Editing conflicts now need a force-release, so the version check from ADR 0021 rarely
fires. New sections that were never saved have no draft yet.
