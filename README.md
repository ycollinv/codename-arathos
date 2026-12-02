# Arathos

A self-hosted, web-only app for running tabletop RPG campaigns: one wiki shared by all
campaigns, plus a live session layer where DM and player dashboards drive a display view.

Work in progress. Setup and update instructions arrive with the first deployable image.

## Deploying

Arathos runs as one Docker image next to a small Tailscale container, which gives it a
public HTTPS address (`https://arathos.<your-tailnet>.ts.net`) without opening anything on
your router. Players only need a browser.

**What must stay true:** the machine is on, not asleep, and online, and Docker is running
(on Docker Desktop, turn on "Start Docker Desktop when you sign in").

### First setup

1. **Tailscale account.** Create a free one at [tailscale.com](https://tailscale.com).
   Only you need one; players don't.
2. **Turn on HTTPS.** In the Tailscale admin console → **DNS**, check that **MagicDNS** is
   on and enable **HTTPS Certificates**. Funnel is allowed by default on new accounts; if it
   isn't on yours, add the `funnel` attribute under **Access controls** as Tailscale's
   Funnel guide shows.
3. **Auth key.** Admin console → **Settings → Keys → Generate auth key** (not reusable, not
   ephemeral). Copy it.
4. **Files.** On the server, in an empty folder, put `compose.yaml`, `deploy/tailscale/serve.json`
   and `.env.example` from this repository (or clone it), then copy `.env.example` to
   `.env` and fill in:
   - `TS_AUTHKEY`: the key from step 3
   - `ADMIN_USERNAME` and `ADMIN_PASSWORD`: your admin account (at least 10 characters)
5. **Start it:** `docker compose up -d`
6. **Keep it logged in.** Admin console → **Machines** → `arathos` → **⋯ → Disable key expiry**.
   Without this, Tailscale logs the server out after 180 days and the address stops working.
7. **Open** `https://arathos.<your-tailnet>.ts.net` (the full name is on the Machines page),
   sign in, then delete the `ADMIN_…` lines from `.env`.

The first time, the image may be private on GitHub: on the repository's **Packages** →
`codename-arathos` → **Package settings**, set its visibility to public once.

### Updating

Every merge to `main` publishes a new image. Update whenever you like (take a backup first
if you want, from Admin → Backup):

```sh
docker compose pull && docker compose up -d
```

Database migrations run on start. To pin a version, set `ARATHOS_TAG` in `.env` to a
commit SHA.

## Configuration

The server reads environment variables only. All are optional; the Docker image sets
`DATA_DIR`, `WEB_DIST_DIR` and `APP_VERSION` itself.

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
