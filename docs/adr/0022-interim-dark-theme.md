# 0022. Interim dark theme and design tokens

- Status: Accepted (Yannik asked for it on 2026-12-02)
- Date: 2026-12-02
- Stories: none (an interim milestone between MVP milestones)

## Context

The spec keeps the UI unstyled until a Figma pass. Yannik asked for a small dark theme to
look at in the meantime, built as the start of a design system and kept light because
Figma will replace it.

## Decision

- **Tokens** (`apps/web/src/styles/tokens.css`) hold every colour, type size, space,
  radius and shadow as CSS custom properties. Figma's values replace these later.
- **Elements** (`base.css`) style plain HTML: text, links, lists, code, tables, quotes,
  focus rings and `role="alert"` errors.
- **Components** (`components.css`) style React Aria components through the class names
  and data attributes they already set (`.react-aria-Button`, `[data-hovered]`,
  `[data-focus-visible]`…). Components keep their markup; a primary button is
  `data-variant="primary"` or a submit button.
- **Layout** (`layout.css`) holds the app frame and a few shared patterns with class names:
  `card`, `badge` / `badge-hidden`, `toolbar`, `subnav`, `muted`, `editor-grid`,
  `preview`, and a dark CodeMirror.
- Plain CSS, no new dependencies. Dark only.

## Consequences

The "unstyled UI" rule becomes "styled only through tokens and the shared classes above".
The Figma pass changes token values, and adds patterns where it needs them, without
touching component logic.
