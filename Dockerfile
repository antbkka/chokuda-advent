# Build frontend and compile the TypeScript API with the same Node major used at runtime.
FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package.json package-lock.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN npm run build

FROM node:22-bookworm-slim AS runtime
ENV NODE_ENV=production \
    API_HOST=0.0.0.0 \
    API_PORT=3001 \
    DATABASE_PATH=/app/data/advent.sqlite \
    PHOTO_STORAGE_PATH=/app/data/photos \
    UPLOADS_PATH=/app/data/uploads \
    WEB_DIST_PATH=/app/dist
WORKDIR /app
RUN apt-get update && apt-get install -y --no-install-recommends ca-certificates chromium poppler-utils imagemagick fontconfig fonts-liberation fonts-noto-core fonts-noto-color-emoji && rm -rf /var/lib/apt/lists/*
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund \
    && npm cache clean --force
COPY --from=build --chown=node:node /app/dist ./dist
COPY --from=build --chown=node:node /app/dist-server ./dist-server
COPY --from=build --chown=node:node /app/server/templates/collage ./server/templates/collage
COPY --from=build --chown=node:node /app/public/fonts ./public/fonts
COPY --from=build --chown=node:node /app/assets/collage ./assets/collage
COPY --from=build --chown=node:node /app/assets/krasnodar-welcome.jpg ./assets/krasnodar-welcome.jpg
COPY --from=build --chown=node:node /app/assets/rostov-welcome.jpg ./assets/rostov-welcome.jpg
COPY --from=build /app/public/fonts/unbounded-cyrillic.ttf /usr/local/share/fonts/chokuda/
COPY --from=build /app/public/fonts/manrope-cyrillic.ttf /usr/local/share/fonts/chokuda/
RUN fc-cache -f /usr/local/share/fonts/chokuda && mkdir -p /app/data/photos /app/data/uploads && chown -R node:node /app
USER node
EXPOSE 3001
HEALTHCHECK --interval=30s --timeout=5s --start-period=20s --retries=3 \
  CMD node -e "fetch('http://127.0.0.1:3001/api/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"
CMD ["node", "dist-server/index.js"]
