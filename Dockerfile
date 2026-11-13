# syntax=docker/dockerfile:1

# TodoSaver web: Next.js standalone output, built and run with Bun.

FROM oven/bun:1.4 AS deps
WORKDIR /app
COPY package.json bun.lock ./
RUN bun install --frozen-lockfile

FROM oven/bun:1.4 AS build
WORKDIR /app
COPY --from=deps /app/node_modules ./node_modules
COPY . .
# Baked into the static pages at build time (canonical URLs, sitemap, contact line).
ARG NEXT_PUBLIC_SITE_URL
ARG NEXT_PUBLIC_LEGAL_EMAIL
ENV NEXT_PUBLIC_SITE_URL=${NEXT_PUBLIC_SITE_URL} \
    NEXT_PUBLIC_LEGAL_EMAIL=${NEXT_PUBLIC_LEGAL_EMAIL} \
    NEXT_TELEMETRY_DISABLED=1
RUN bun run build

FROM oven/bun:1.4-slim AS run
WORKDIR /app
ENV NODE_ENV=production \
    NEXT_TELEMETRY_DISABLED=1 \
    PORT=3000 \
    HOSTNAME=0.0.0.0
COPY --from=build --chown=bun:bun /app/.next/standalone ./
COPY --from=build --chown=bun:bun /app/.next/static ./.next/static
COPY --from=build --chown=bun:bun /app/public ./public
USER bun
EXPOSE 3000
# Next.js documents Node.js for Cache Components; Bun ran every route in our
# checks. To switch, build this stage FROM node:24-slim and run "node server.js".
CMD ["bun", "server.js"]
