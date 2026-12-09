# syntax=docker/dockerfile:1

# MostSaver web: Next.js standalone output, built with Bun and served by
# Node.js. Node at run time because it is the runtime Next.js documents for
# Cache Components and, with V8's young generation kept small (NODE_OPTIONS
# below), it holds about half the memory Bun held under load
# (infra/README.md, "Memoria").

# Bun 1.4.4 (the same image as services/ytdlp) and Node.js 24.22.3, pinned by
# the digests of their multi-platform indexes (amd64 and arm64), so a rebuild
# never changes base unannounced. To update: copy the Digest from
# `docker buildx imagetools inspect oven/bun:1.4-slim` or `node:24-slim`.
FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS deps
WORKDIR /app
# The manifests are mounted, not copied (--frozen-lockfile never writes them),
# and Bun's download cache stays in BuildKit's cache, out of every layer.
RUN --mount=type=bind,source=package.json,target=package.json \
    --mount=type=bind,source=bun.lock,target=bun.lock \
    --mount=type=cache,target=/root/.bun/install/cache \
    bun install --frozen-lockfile

FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Baked into the static pages at build time (canonical URLs, sitemap, contact line).
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_LEGAL_EMAIL
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_LEGAL_EMAIL=${NEXT_PUBLIC_LEGAL_EMAIL} \
    NEXT_TELEMETRY_DISABLED=1
# Error reports (infra/README.md, "Errores"): the build's name, and the Sentry
# project its source maps go to. Sentry's token is a secret mounted for this
# step only, never written to a layer; without it nothing is uploaded and the
# browser gets no source maps either (scripts/upload-source-maps.ts).
ARG SENTRY_RELEASE
ARG SENTRY_ORG
ARG SENTRY_PROJECT
RUN --mount=type=secret,id=sentry_auth_token,env=SENTRY_AUTH_TOKEN \
    export SENTRY_RELEASE="${SENTRY_RELEASE:-mostsaver@$(date -u +%Y%m%d.%H%M)}" && \
    bun run build && \
    bun scripts/upload-source-maps.ts

FROM node:24-slim@sha256:dc26ae92c9fb15cf6b1d63e20f0944b2efe0f115b20e00be48fb23fceb061c54 AS run
WORKDIR /app
# V8's young generation at 3 x 2 MiB instead of up to 3 x 16 MiB: request
# garbage is collected before it piles up (1 MiB held the same memory, more
# slowly). Live objects stay near 25 MB; 128 MiB of old space leaves room.
# Two glibc malloc arenas instead of one per thread keep less freed memory.
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0 \
    NODE_OPTIONS="--max-semi-space-size=2 --max-old-space-size=128" \
    MALLOC_ARENA_MAX=2
# Owned by the image's "node" user (1000), so Next.js can write .next/cache.
COPY --link --from=build --chown=1000:1000 /app/.next/standalone ./
COPY --link --from=build --chown=1000:1000 /app/.next/static ./.next/static
COPY --link --from=build --chown=1000:1000 /app/public ./public
USER node
EXPOSE 3000
CMD ["node", "server.js"]
