# Arathos

A self-hosted, web-only app for running tabletop RPG campaigns: one wiki shared by all
campaigns, plus a live session layer where DM and player dashboards drive a display view.

Work in progress. Setup and update instructions arrive with the first deployable image.

## Configuration

The server reads environment variables only. All are optional.

| Variable       | Default            | Meaning                                                    |
| -------------- | ------------------ | ---------------------------------------------------------- |
| `PORT`         | `3000`             | HTTP port                                                  |
| `HOST`         | `0.0.0.0`          | Address to listen on                                       |
| `DATA_DIR`     | `apps/server/data` | Data folder: the SQLite database (`arathos.db`) and assets |
| `LOG_LEVEL`    | `info`             | `debug`, `info`, `warn` or `error`                         |
| `APP_VERSION`  | `dev`              | Version shown by `/api/health`; set by the Docker image    |
| `WEB_DIST_DIR` | `apps/web/dist`    | Built web app to serve                                     |

### First admin

There is no public sign-up: accounts are created from invite links, which the admin makes
under **Invites**. Create the first admin either way:

- set `ADMIN_USERNAME` and `ADMIN_PASSWORD` and start the server, then remove them; or
- run `bun run create-admin <username>`, which asks for the password (it is shown as you
  type, so run it where no one is watching).

Both do nothing once an admin exists.

### Backups

Admin → **Backup** downloads one `.tar.gz` with the database and all images; it is safe to
take while people use the app. Restoring one replaces all data except the logs, signs
everyone out, and works across versions (older backups are upgraded on restore).

### Migrations

Database migrations run automatically at start-up. If one fails, the server stops and the
data is left untouched.

## Development

Requires [Bun](https://bun.sh) 1.4.4 or later.

```sh
bun install       # installs dependencies and the git hooks
bun run dev       # API on :3000 and the web app on http://localhost:5173
bun run check     # typecheck, lint, test and build, as CI does
```

To run the production build locally: `bun run build`, then `bun run start` and open
http://localhost:3000.

After changing `apps/server/src/db/schema.ts`, run `bun run --filter @arathos/server db:generate`
to write a new migration, and commit it.

Conventions are in [CLAUDE.md](CLAUDE.md); decisions and their reasons are in
[docs/adr/](docs/adr/README.md).
