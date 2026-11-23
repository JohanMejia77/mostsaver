# syntax=docker/dockerfile:1

# MostSaver's yt-dlp service: TikTok videos and photo posts (the latter through
# its own yt-dlp plugin), with the same API as Cobalt.

# Bun 1.4.4, pinned by the digest of its multi-platform index (amd64 and arm64),
# so a rebuild never changes base unannounced. To update: copy the Digest from
# `docker buildx imagetools inspect oven/bun:1.4-slim` (infra/README.md).
FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4
# yt-dlp's zipapp runs on Python; ca-certificates for TikTok's HTTPS; ffmpeg
# turns a photo post's sound into MP3 when TikTok serves it as M4A, and makes
# the post's video (libx264 and ffprobe come with Debian's package).
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates ffmpeg \
 && rm -rf /var/lib/apt/lists/*

# Pinned yt-dlp, checked against the release's SHA2-256SUMS. To update: change
# both the version and the checksum (infra/README.md, "Actualizar yt-dlp").
ADD --checksum=sha256:e51e69e89489f199530f13d32a4342da3ddb2cf34842f364603a066db05afbf3 --chmod=755 \
    https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp /usr/local/bin/yt-dlp

WORKDIR /app
COPY package.json ./
COPY src ./src
# The service's yt-dlp plugin: TikTok photo posts through yt-dlp's TikTok extractor.
COPY plugins ./plugins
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
CMD ["bun", "src/main.ts"]
