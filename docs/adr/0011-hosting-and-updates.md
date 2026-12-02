# 0011. Docker image on GHCR, exposed through Tailscale Funnel

- Status: Accepted
- Date: 2026-12-02
- Stories: E11.1, E11.2

## Context

The app must run at no cost on an always-on home machine and be reachable by players at
home and at the table, at one stable address, without port forwarding.

## Decision

- One multi-architecture Docker image (amd64 and arm64), tested as a container in CI and
  published to GitHub Container Registry on every merge to `main`, tagged `main` and with
  the commit.
- Data lives in one volume: the SQLite database and the assets folder.
- The server is exposed through Tailscale Funnel at a stable `*.ts.net` hostname.
- Updates are manual: the admin pulls the image and restarts with one documented command;
  migrations run on start.
- Fallback: an Oracle Cloud Always Free ARM VM runs the same image.

## Consequences

Free, no router changes, and the same address everywhere. Funnel is still in beta, which
is why the fallback exists.
