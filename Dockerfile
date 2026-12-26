# Music Video Finder v1.10. Build with: docker build -t jason4bury/music-video-finder:1.10 .
# Node.js and Deno are pinned to exact versions so every build is the same; bump them here on purpose.
ARG NODE_IMAGE=node:24.24.0-bookworm-slim
ARG DENO_IMAGE=denoland/deno:bin-2.9.9

# --- Build stage: install production dependencies from package-lock.json ---
FROM ${NODE_IMAGE} AS builder
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends python3 make g++ \
    && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev

# Deno runs the JavaScript YouTube now asks for, so yt-dlp can see every video format.
FROM ${DENO_IMAGE} AS deno

# --- Runtime stage ---
FROM ${NODE_IMAGE}
LABEL org.opencontainers.image.title="Music Video Finder" \
      org.opencontainers.image.description="Self-hosted web app that matches your songs against your music videos, then finds and downloads the missing ones" \
      org.opencontainers.image.version="1.10" \
      org.opencontainers.image.source="https://github.com/jason4bury/Music-Video-Finder" \
      org.opencontainers.image.licenses="MIT" \
      org.opencontainers.image.authors="Jason Rhodes"

# ffmpeg joins the picture and sound and writes the tags; yt-dlp (the official single-file build,
# which includes its YouTube helper scripts) searches and downloads.
ARG TARGETARCH
RUN apt-get update && apt-get install -y --no-install-recommends ffmpeg ca-certificates curl \
    && YT=yt-dlp_linux; if [ "$TARGETARCH" = "arm64" ]; then YT=yt-dlp_linux_aarch64; fi \
    && curl -fsSL -o /usr/local/bin/yt-dlp "https://github.com/yt-dlp/yt-dlp/releases/latest/download/$YT" \
    && chmod 755 /usr/local/bin/yt-dlp \
    && apt-get purge -y curl && apt-get autoremove -y && rm -rf /var/lib/apt/lists/*
COPY --from=deno /deno /usr/local/bin/deno

WORKDIR /app
COPY --from=builder /app/node_modules ./node_modules
COPY package.json ./
COPY server ./server
COPY public ./public

# Starts the app as the user "node" rather than root (see start-as-user.sh). The sed takes out any
# Windows line endings a Windows checkout may have given the script.
COPY start-as-user.sh /usr/local/bin/start-as-user.sh
RUN sed -i 's/\r$//' /usr/local/bin/start-as-user.sh && chmod 755 /usr/local/bin/start-as-user.sh \
    && mkdir -p /data && chown node:node /data

ENV NODE_ENV=production \
    PORT=3220 \
    MUSIC_PATH=/music \
    VIDEO_PATH=/videos \
    DATA_DIR=/data \
    SCAN_ON_START=true \
    SCAN_INTERVAL_MINUTES=360
EXPOSE 3220

VOLUME ["/data"]

HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "require('http').get('http://localhost:'+(process.env.PORT||3220)+'/healthz',r=>process.exit(r.statusCode===200?0:1)).on('error',()=>process.exit(1))"

ENTRYPOINT ["start-as-user.sh"]
CMD ["node", "server/index.js"]
