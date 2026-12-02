# Widgets

One workspace package per widget, named `@arathos/widget-<name>` and placed in
`packages/widgets/<name>/`. Widgets are first-party code built into the app; nothing
is loaded at runtime.

Each widget registers its commands and events in the shared protocol registry
(story E13.5) and provides its DM, player and display views. The widget contract
arrives in milestone 4.2; the first widgets arrive in phase 5.
