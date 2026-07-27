FROM node:24-bookworm-slim

ENV NODE_ENV=production \
    TIKTOK_BRIDGE_URL=http://tiktok-backend:8001 \
    TIKTOK_JOB_DIRECTORY=/data/jobs

WORKDIR /app
RUN npm install --omit=dev --ignore-scripts --no-package-lock fastify@5.6.2
COPY engines/wrappers/tiktok-api/src ./src

VOLUME ["/data"]
EXPOSE 8601

CMD ["node", "src/main.js"]
