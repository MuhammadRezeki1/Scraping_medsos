FROM node:24-bookworm-slim AS builder
WORKDIR /app
RUN corepack enable
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml turbo.json ./
COPY packages ./packages
COPY services/engine-orchestrator ./services/engine-orchestrator
RUN pnpm install --frozen-lockfile --filter @sios/engine-orchestrator...
RUN pnpm --filter @sios/engine-contracts build
RUN pnpm --filter @sios/engine-orchestrator build

FROM node:24-bookworm-slim AS runner
WORKDIR /app
ENV NODE_ENV=production
RUN corepack enable
COPY --from=builder /app/package.json /app/pnpm-lock.yaml /app/pnpm-workspace.yaml ./
COPY --from=builder /app/node_modules ./node_modules
COPY --from=builder /app/services/engine-orchestrator ./services/engine-orchestrator
COPY --from=builder /app/packages ./packages
EXPOSE 3200
CMD ["pnpm", "--filter", "@sios/engine-orchestrator", "start"]
