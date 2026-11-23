# syntax=docker/dockerfile:1

# MostSaver's yt-dlp service: TikTok videos and photo posts (the latter through
# its own yt-dlp plugin), with the same API as Cobalt.

# Bun 1.4.4, pinned by the digest of its multi-platform index (amd64 and arm64),
# so a rebuild never changes base unannounced; the web builds on the same
# image. To update: copy the Digest from
# `docker buildx imagetools inspect oven/bun:1.4-slim` (infra/README.md).
FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS base
# yt-dlp runs on Python; ca-certificates for TikTok's HTTPS; ffmpeg turns a
# photo post's sound into MP3 when TikTok serves it as M4A, and makes the
# post's video (libx264 and ffprobe come with Debian's package). Apt's lists
# and downloads stay in BuildKit's cache, out of the image.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates ffmpeg

# Pinned yt-dlp, checked against the release's SHA2-256SUMS. To update: change
# both the version and the checksum (infra/README.md, "Actualizar yt-dlp").
# The zipapp is unpacked and its bytecode compiled here, once: run as a zipapp,
# yt-dlp compiles itself on every run, which cost each process a third more
# memory (64 MB instead of 43 MB) and 0.6 s more to start.
FROM base AS ytdlp
ADD --checksum=sha256:e51e69e89489f199530f13d32a4342da3ddb2cf34842f364603a066db05afbf3 \
    https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp /tmp/yt-dlp.zip
RUN python3 -m zipfile -e /tmp/yt-dlp.zip /opt/yt-dlp \
 && python3 -m compileall -q -j 0 --invalidation-mode unchecked-hash /opt/yt-dlp

FROM base
COPY --link --from=ytdlp /opt/yt-dlp /opt/yt-dlp
COPY --link --chmod=755 <<'EOF' /usr/local/bin/yt-dlp
#!/bin/sh
# yt-dlp, unpacked in /opt/yt-dlp with its bytecode compiled (Dockerfile).
exec python3 /opt/yt-dlp "$@"
EOF

WORKDIR /app
COPY --link package.json ./
COPY --link src ./src
# The service's yt-dlp plugin: TikTok photo posts through yt-dlp's TikTok extractor.
COPY --link plugins ./plugins
# The root filesystem is read-only: Python must not try to write bytecode caches.
ENV NODE_ENV=production \
    PORT=9100 \
    PYTHONDONTWRITEBYTECODE=1 \
    YTDLP_BIN=/usr/local/bin/yt-dlp \
    YTDLP_PLUGIN_DIR=/app/plugins \
    FFMPEG_BIN=/usr/bin/ffmpeg \
    FFPROBE_BIN=/usr/bin/ffprobe
USER bun
EXPOSE 9100
# --smol: Bun's garbage collector runs more often; the server holds about a
# third less memory (10 MB instead of 14 MB at rest) at the same speed.
CMD ["bun", "--smol", "src/main.ts"]
