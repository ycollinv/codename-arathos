# Widgets

One workspace package per widget, named `@arathos/widget-<type>` and placed in
`packages/widgets/<type>/`. Widgets are first-party code built into the app; nothing
is loaded at runtime.

Each package exports a `WidgetDefinition` (see `packages/shared/src/widgets.ts` and
ADR 0027): its type, whether players have controls, its state schema and its initial
state. The server and the web app list every widget in their registries
(`apps/server/src/widgets/registry.ts`, `apps/web/src/lib/widget-registry.ts`).

Phase 5 gives each widget its state, commands and events (registered in the shared
protocol registry, story E13.5) and its DM, player and display views.
