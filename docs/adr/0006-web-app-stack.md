# 0006. React single-page app and its libraries

- Status: Accepted
- Date: 2026-12-02
- Stories: E5.4, E8, E13.4

## Context

Every surface (wiki, dashboards, display view, admin) is a route of one app served by one
server. The MVP is deliberately unstyled; a Figma design is applied afterwards. The display
view must run smoothly at 1080p on the computer that drives the screen.

## Decision

| Concern             | Choice                                                                                         |
| ------------------- | ---------------------------------------------------------------------------------------------- |
| Build               | React single-page app built with Vite; no server-side rendering                                |
| Routing and data    | TanStack Router and TanStack Query; WebSocket events update the query cache                    |
| UI primitives       | React Aria Components (accessible, unstyled, localised)                                        |
| Styling             | CSS Modules and CSS variables, minimal until the Figma pass                                    |
| Localisation        | i18next and react-i18next, Intl for dates and numbers; English only, every string behind a key |
| Markdown editing    | CodeMirror 6 with Obsidian-style live preview                                                  |
| Markdown rendering  | remark/unified with wiki-link and embed plugins, sanitised with rehype-sanitize                |
| Dashboard layout    | react-grid-layout                                                                              |
| Display view layout | react-moveable                                                                                 |
| Future combat map   | PixiJS v8 with @pixi/react (not in the MVP; the stack must allow it)                           |

## Consequences

Accessibility and localisation come from the primitives instead of being retrofitted.
Styling can be replaced wholesale in the design pass without touching behaviour.
