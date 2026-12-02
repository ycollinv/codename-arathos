# Arathos

A self-hosted, web-only app for running tabletop RPG campaigns: one wiki shared by all
campaigns, plus a live session layer where DM and player dashboards drive a display view.

Work in progress. Setup and update instructions arrive with the first deployable image.

## Development

Requires [Bun](https://bun.sh) 1.4.4 or later.

```sh
bun install       # installs dependencies and the git hooks
bun run check     # typecheck, lint, test and build, as CI does
```

Conventions are in [CLAUDE.md](CLAUDE.md); decisions and their reasons are in
[docs/adr/](docs/adr/README.md).
