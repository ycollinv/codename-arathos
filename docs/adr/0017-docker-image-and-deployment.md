# 0017. Docker image and deployment

- Status: Accepted (Yannik chose Docker Compose and, after an explanation, the Tailscale
  sidecar on 2026-12-02)
- Date: 2026-12-02
- Stories: E11.1, E11.2, E13.2
- Refines: [0011](0011-hosting-and-updates.md)

## Context

ADR 0011 fixes the approach: one multi-arch image on GitHub Container Registry, one data
volume, Tailscale Funnel, manual updates. This records how.

## Decision

**Image**

- A build stage runs on the builder's own platform: it installs dependencies, builds the
  web app, and bundles the server and the `create-admin` command into single JavaScript
  files with `bun build`.
- The final stage, `oven/bun:<version>-slim`, only copies those files, the migrations and
  the web app. Multi-arch builds therefore need no emulated compiling.
- It runs as the unprivileged `bun` user. Data lives in `/data` (a volume), and a health
  check calls `/api/health`.

**CI** (`.github/workflows/docker.yml`)

- On every pull request, the image is built and tested as a container: `scripts/smoke.ts`
  checks health, the web app, sign-in, a signed-in request and a backup download. The
  bundled `create-admin` and the non-root user are checked too.
- On every merge to `main`, the same test runs, then the image is published for
  `linux/amd64` and `linux/arm64`, tagged `main` and with the full commit SHA.

**Running it** (`compose.yaml`, chosen by Yannik)

- Docker Compose runs two containers. `tailscale` (the sidecar, chosen by Yannik after an
  explanation) serves Funnel at `https://<TS_HOSTNAME>.<tailnet>.ts.net` using
  `deploy/tailscale/serve.json`. `arathos` shares its network.
- Settings live in a `.env` file (`.env.example`).
- The app is also reachable from the machine itself at `http://localhost:3000`.
- Start with `docker compose up -d`; update with `docker compose pull && docker compose up -d`.

## Consequences

Nothing but Docker is installed on the server. The machine must stay on and online, and the
server's Tailscale key expiry must be turned off once, or Funnel stops after 180 days. The
first published image is private on GHCR until its visibility is set to public once.
