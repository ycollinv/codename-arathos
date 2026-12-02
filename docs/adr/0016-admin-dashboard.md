# 0016. Admin dashboard: users, reset links, backups, logs

- Status: Accepted (Yannik chose the four open points on 2026-12-02)
- Date: 2026-12-02
- Stories: E1.3–E1.7, E13.3

## Context

The admin dashboard needs a few details the spec leaves open. Yannik chose the first four;
the rest follow from them and the spec.

## Decision

**Chosen by Yannik**

| Topic            | Decision                                                                                 |
| ---------------- | ---------------------------------------------------------------------------------------- |
| Reset links      | Valid 24 hours; making a new one cancels the user's older unused link                    |
| Disabling        | Admin accounts can't be disabled (`admin.cannot_disable_admin`)                          |
| Restore and logs | A restore replaces everything except the logs, which stay so the restore stays traceable |
| Restore size     | Uploads up to 1 GB; the archive is handled in memory                                     |

**Following from those and the spec**

- **Users:** disabling ends every session at once and keeps the account and its content;
  re-enabling restores sign-in with the same password.
- **Reset links:** like invites, only the token's hash is stored, guesses count against
  the IP rate limit, and paths are logged as `/api/password-resets/:token`. Using a link
  sets the password and ends every session of that user; the user then signs in.
- **Backup format:** a `.tar.gz` (Bun's built-in `Bun.Archive`) holding:
  - `manifest.json`: format, format version, app version, schema version (the number of
    applied migrations), creation time
  - `arathos.db`: a consistent snapshot taken with `VACUUM INTO`, which doesn't block
    writers in WAL mode
  - `assets/…`: the assets folder
- **Restore:**
  1. Refused while a live session runs (from milestone 4.1; until then none can run).
  2. The archive is checked: format, safe file names, manifest, and a schema no newer
     than the server's.
  3. The snapshot is written to a temporary file, checked with `PRAGMA integrity_check`
     and migrated forward there.
  4. Only then are the live tables replaced, from the snapshot, in one transaction, and
     every sign-in session is deleted. Any failure before that changes nothing.
  5. The assets folder is swapped in by renaming.
- **Log viewer:** newest first, 100 per page, filtered by user, session (id prefix),
  correlation ID, level and time. Clicking a correlation ID shows everything with it.
- **Downloads in the browser:** the backup link names the tab's account with `?as=`,
  since a download link can't send the account header (ADR 0014).

## Consequences

A backup is one file that can be restored on any machine running the same or a later
version. Very large image collections would need a streaming archive instead of the
in-memory one; at MVP scale (about 100 pages) that isn't needed.
