# 0025. Wiki landing, page details, images, search and deletion

- Status: Accepted (Yannik chose the landing page, image limits, rename rights and tag limits on 2026-12-02)
- Date: 2026-12-02
- Stories: E5.2, E5.3, E5.9, E5.10, E5.11

## Decision

- **Landing page** (`/wiki`):
  - A current-campaign selector lists the campaigns I belong to, remembered per tab.
  - It shows the search bar, the 5 most recently updated pages, then every page I can
    read, filterable by tag and sorted by title or last update.
  - Any change to a page or its sections counts as an update. Timestamps aren't masked
    (spec).
- **Details.** The page owner or a DM of its home campaign renames the page and sets
  its thumbnail, tags and metadata.
  - A new title must be free among pages they can read (ADR 0023). Renaming keeps
    links, which point at page ids.
  - Tags: up to 40 characters, 20 per page, compared ignoring case.
  - Metadata: up to 50 ordered key/value pairs; keys up to 60 characters, values up to
    500.
- **Images.**
  - **Uploads:** PNG, JPEG, WebP or GIF, at most 10 MB, recognised by the file's own
    bytes. No SVG.
  - **Storage:** files are kept once per content hash in the assets folder, which
    backups include. Each page names its images: a safe version of the file name, made
    unique.
  - **Embedding:** uploading in the editor inserts `![[name]]` at the cursor.
  - **Serving:** an image is served only to someone who can read the page whose
    thumbnail it is, or a section that embeds it. Anything else is a 404. Responses are
    `Cache-Control: private, no-cache`.
  - Files no page uses are removed when a page is deleted.
- **Search.**
  - An FTS5 index has one row per page (title, tags, metadata) and per section (title
    and Markdown). Diacritics are ignored, and each word is matched as a prefix.
  - User input is always quoted, never read as FTS5 syntax.
  - Every hit passes the visibility rules before it leaves the server, so results never
    include or hint at unreadable content. The leak harness searches for every secret
    as each player.
  - A restore copies the index through the virtual table, never its shadow tables.
- **Deletion** is permanent after a confirmation:
  - A page (its owner or a DM of its home campaign) is deleted in every campaign.
  - A section (its author or a DM of its home campaign), never the header.
  - A deletion is announced only to people who could read what was deleted.
