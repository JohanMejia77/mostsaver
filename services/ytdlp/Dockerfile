# syntax=docker/dockerfile:1

# MostSaver's yt-dlp service: TikTok videos and photo posts (through its own
# yt-dlp plugin) and Facebook videos/reels in full resolution (remuxed or
# transcoded to H.264 + AAC with FFmpeg), with the same API as Cobalt.

# Bun 1.4.4, pinned by the digest of its multi-platform index (amd64 and arm64),
# so a rebuild never changes base unannounced; the web builds on the same
# image. To update: copy the Digest from
# `docker buildx imagetools inspect oven/bun:1.4-slim` (infra/README.md).
FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS base
# yt-dlp runs on Python; ca-certificates for HTTPS; Debian's x264, LAME and
# dav1d for the FFmpeg built below (they keep getting Debian's security fixes
# with a rebuild without cache). Apt's lists and downloads stay in BuildKit's
# cache, out of the image.
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get update \
 && apt-get install -y --no-install-recommends python3 ca-certificates libx264-164 libmp3lame0 libdav1d7

# FFmpeg 7.1.5 with only what the service reads, filters and writes: it turns a
# photo post's sound into MP3 when TikTok serves it as M4A, and makes the post's
# video. Debian's package links 212 libraries, so each ffmpeg or ffprobe took
# some 10 MB of its own plus 45 MB shared just to start; this one links x264,
# LAME and zlib, and reads far fewer formats from files that come from the
# internet. The last five --enable lines (lavfi sources and the decoders that
# unwrap them, JPEG and raw frames out, M4A in an ipod box, frames picked by
# number) are only for the service's own tests, which run in this image. The
# tarball is checked against the
# SHA-256 of the release, whose signature by FFmpeg's release key (FCF9 86EA
# 15E6 E293 A564 4F10 B432 2F04 D676 58D8) was verified when it was pinned. To
# update: change the version and the checksum (infra/README.md, "Actualizar
# FFmpeg").
FROM oven/bun:1.4-slim@sha256:1846adf22496bd711036aae8be147e57bdebbaea2e5264e3e0b5af1db187d9a4 AS ffmpeg
RUN --mount=type=cache,target=/var/cache/apt,sharing=locked \
    --mount=type=cache,target=/var/lib/apt,sharing=locked \
    rm -f /etc/apt/apt.conf.d/docker-clean \
 && apt-get update \
 && apt-get install -y --no-install-recommends build-essential nasm pkg-config xz-utils \
      libx264-dev libmp3lame-dev libdav1d-dev zlib1g-dev
ADD --checksum=sha256:de668509caf9e35e3cd162473441fdb29538c6d96ed080292b3cf9e6fc5d558f \
    https://ffmpeg.org/releases/ffmpeg-7.1.5.tar.xz /tmp/ffmpeg.tar.xz
WORKDIR /tmp/ffmpeg
RUN tar -xJf /tmp/ffmpeg.tar.xz --strip-components=1 \
 && ./configure \
      --prefix=/opt/ffmpeg \
      --enable-gpl \
      --disable-autodetect \
      --disable-everything \
      --disable-network \
      --disable-doc \
      --disable-debug \
      --disable-ffplay \
      --disable-postproc \
      --enable-zlib \
      --enable-libx264 \
      --enable-libmp3lame \
      --enable-libdav1d \
      --enable-protocol=file,pipe \
      --enable-demuxer=mov,mp3,aac,h264,image2,image_jpeg_pipe,image_png_pipe,image_webp_pipe,concat \
      --enable-decoder=aac,mp3,mp3float,opus,mjpeg,png,webp,hevc,h264,libdav1d,vp9 \
      --enable-parser=aac,mpegaudio,opus,mjpeg,png,webp,hevc,h264,av1,vp9 \
      --enable-encoder=libx264,aac,libmp3lame \
      --enable-muxer=mp4,mp3,h264 \
      --enable-bsf=aac_adtstoasc,h264_mp4toannexb,vp9_superframe \
      --enable-filter=scale,crop,setsar,format,split,gblur,eq,overlay,loop,settb,setpts,hstack,concat,fps,aresample,aformat,anull,null,xstack,pad,transpose,hflip,vflip \
      --enable-indev=lavfi \
      --enable-decoder=wrapped_avframe,pcm_s16le \
      --enable-filter=color,sine,select \
      --enable-encoder=mjpeg,rawvideo \
      --enable-muxer=image2,rawvideo,ipod \
 && make -j"$(nproc)" \
 && make install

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
COPY --link --from=ffmpeg /opt/ffmpeg/bin/ffmpeg /opt/ffmpeg/bin/ffprobe /usr/local/bin/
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
    MALLOC_ARENA_MAX=2 \
    YTDLP_BIN=/usr/local/bin/yt-dlp \
    YTDLP_PLUGIN_DIR=/app/plugins \
    FFMPEG_BIN=/usr/local/bin/ffmpeg \
    FFPROBE_BIN=/usr/local/bin/ffprobe
USER bun
EXPOSE 9100
# --smol: Bun's garbage collector runs more often; the server holds about a
# third less memory (10 MB instead of 14 MB at rest) at the same speed.
CMD ["bun", "--smol", "src/main.ts"]
