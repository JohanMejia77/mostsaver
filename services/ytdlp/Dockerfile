# syntax=docker/dockerfile:1

# TodoSaver's yt-dlp service: TikTok videos, with the same API as Cobalt.

FROM oven/bun:1.4-slim
# yt-dlp's zipapp runs on Python; ca-certificates for TikTok's HTTPS.
RUN apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates \
 && rm -rf /var/lib/apt/lists/*

# Pinned yt-dlp, checked against the release's SHA2-256SUMS. To update: change
# both the version and the checksum (infra/README.md, "Actualizar yt-dlp").
ADD --checksum=sha256:e51e69e89489f199530f13d32a4342da3ddb2cf34842f364603a066db05afbf3 --chmod=755 \
    https://github.com/yt-dlp/yt-dlp/releases/download/2026.10.26/yt-dlp /usr/local/bin/yt-dlp

WORKDIR /app
COPY package.json ./
COPY src ./src
ENV NODE_ENV=production \
    PORT=9100 \
    YTDLP_BIN=/usr/local/bin/yt-dlp
USER bun
EXPOSE 9100
CMD ["bun", "src/main.ts"]
