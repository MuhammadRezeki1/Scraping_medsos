FROM node:24-bookworm-slim AS engine-build

WORKDIR /build/engine
COPY engines/sources/youtube/package.json engines/sources/youtube/package-lock.json ./
RUN npm ci --ignore-scripts
COPY engines/sources/youtube ./
RUN npm run build

FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    YOUTUBE_ENGINE_SOURCE_PATH=/app/engine \
    YOUTUBE_JOB_DIRECTORY=/data/jobs

WORKDIR /app/engine
COPY engines/sources/youtube/package.json engines/sources/youtube/package-lock.json ./
RUN npm ci --omit=dev --ignore-scripts
COPY --from=engine-build /build/engine/dist ./dist
COPY engines/sources/youtube/scrape-youtube.mjs ./

WORKDIR /app/wrapper
RUN npm install --omit=dev --ignore-scripts --no-package-lock fastify@5.6.2
COPY engines/wrappers/youtube-api/src ./src

VOLUME ["/data"]
EXPOSE 8500

CMD ["node", "src/main.js"]
