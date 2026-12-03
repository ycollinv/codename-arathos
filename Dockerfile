# syntax=docker/dockerfile:1
#
# One image runs the server, the API and the built web app (story E11.1, ADR 0017).
# The build stage runs on the builder's own platform; its output is plain JavaScript, so
# the final stage only copies files and multi-arch builds stay fast.

ARG BUN_VERSION=1.4.4

FROM --platform=$BUILDPLATFORM oven/bun:${BUN_VERSION} AS build
WORKDIR /src

COPY package.json bun.lock ./
COPY apps/server/package.json apps/server/
COPY apps/web/package.json apps/web/
COPY packages/shared/package.json packages/shared/
COPY packages/widgets/combat-tracker/package.json packages/widgets/combat-tracker/
COPY packages/widgets/party/package.json packages/widgets/party/
COPY packages/widgets/room-code/package.json packages/widgets/room-code/
COPY packages/widgets/wiki/package.json packages/widgets/wiki/
COPY e2e/package.json e2e/
RUN bun install --frozen-lockfile --ignore-scripts

COPY tsconfig.base.json ./
COPY packages ./packages
COPY apps ./apps

RUN bun run --filter @arathos/web build \
	&& mkdir -p /out/dist/cli \
	&& bun build apps/server/src/index.ts --target bun --outfile /out/dist/server.js \
	&& bun build apps/server/src/cli/create-admin.ts --target bun --outfile /out/dist/cli/create-admin.js \
	&& cp -r apps/server/drizzle /out/drizzle \
	&& cp -r apps/web/dist /out/public

FROM oven/bun:${BUN_VERSION}-slim
ARG APP_VERSION=dev
LABEL org.opencontainers.image.source="https://github.com/ycollinv/codename-arathos" \
	org.opencontainers.image.description="Arathos: a self-hosted TTRPG campaign wiki and live session manager" \
	org.opencontainers.image.licenses="UNLICENSED"

WORKDIR /app
COPY --from=build /out ./
RUN mkdir -p /data && chown bun:bun /data

ENV NODE_ENV=production \
	APP_VERSION=${APP_VERSION} \
	PORT=3000 \
	DATA_DIR=/data \
	WEB_DIST_DIR=/app/public

USER bun
VOLUME ["/data"]
EXPOSE 3000

HEALTHCHECK --interval=30s --timeout=5s --start-period=10s --retries=3 \
	CMD ["bun", "-e", "fetch('http://127.0.0.1:3000/api/health').then((r) => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"]

CMD ["bun", "dist/server.js"]
