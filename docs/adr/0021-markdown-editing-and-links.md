# 0021. Markdown editing, links and missing pages

- Status: Accepted (Yannik chose the preview and missing-link behaviour on 2026-12-02)
- Date: 2026-12-02
- Stories: E5.4, E5.5, E5.8

## Context

Milestone 3.3 adds sections, the Markdown editor and `[[links]]`. Two choices were open: what "live preview" means, and what readers see for a link to a page that doesn't exist. A third followed: a link to a page the reader can't read must give no hint that the page exists.

## Decision

- **Editor.** CodeMirror 6 with Markdown highlighting, and the rendered preview beside it (below on narrow screens), updating as you type. Typing `[[` offers the titles of pages the viewer can read in the current campaign. The editor code loads only when an editor opens.
- **Rendering.** remark (CommonMark plus GitHub tables, task lists and strikethrough) → rehype → rehype-sanitize. Raw HTML is dropped. Wiki links outside code become links.
- **Missing and unreadable links look the same.** Both show as "not created yet" and lead to an offer to create that page in the current campaign. Creating one whose title a hidden page holds gets the "title taken" error accepted in ADR 0020. This replaces "renders as plain text" in E5.8 and the spec.
- **Storing links.**
  - Saving a section records each link's target page id (the `links` table).
  - A link already recorded keeps its page, so renaming a page keeps links working.
  - New links are looked up by title in the current campaign.
  - Creating a page records links already written to its title in that campaign, so its backlinks are complete at once.
- **Projection.** Each section's view carries its link targets for that viewer, readable pages only. Backlinks come from sections the viewer can read. Both are covered by the leak harness.
- **Editing.** A save carries the version it started from; an older version is refused (`common.conflict`), until section locks (E5.6) make this rare.
  - **Rights:** authors edit their sections, and DMs of a section's home campaign edit any. The header belongs to the page owner.
  - **Reordering:** authors reorder their own sections; DMs of the page's home campaign reorder any. Moves step over sections the mover can't read, so a secret never shifts or shows.
- **Limits.** Section titles 0–120 characters; Markdown up to 100,000 characters; section request bodies up to 1 MB.

## Consequences

Links survive renames without rewriting anyone's text. A link written before its page exists starts working when the page is created. The editor adds about 200 kB (gzipped) that only editors download.
