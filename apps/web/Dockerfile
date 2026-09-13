FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable && corepack install --global pnpm@11.15.1
# SIOS_API_URL is baked into the Next.js rewrites at build time; it must point
# at the internal API service name, not a localhost dev URL.
ENV SIOS_API_URL=http://api:3100
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages ./packages
COPY apps/web ./apps/web
RUN pnpm install --frozen-lockfile --filter web...
RUN pnpm --filter @sios/engine-contracts build
RUN pnpm --filter web build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
ENV SIOS_API_URL=http://api:3100
RUN corepack enable && corepack install --global pnpm@11.15.1
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/apps/web ./apps/web
COPY --from=builder /app/packages ./packages
EXPOSE 3000
CMD ["pnpm", "--filter", "web", "start"]
