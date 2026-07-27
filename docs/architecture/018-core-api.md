# SIOS Core API Architecture

Status: Implemented

The Core API is a NestJS application at `apps/api`. It owns authentication,
workspace isolation, RBAC, business APIs, persistence, and audit logging.

```text
Next.js Web
  -> SIOS Core API (:3100)
       -> PostgreSQL (Prisma)
       -> Engine Orchestrator (:3200)
            -> independent engine APIs
```

The Engine Orchestrator remains independently deployable and retains the
canonical `/api/v1/engines` contract. The Core API acts as its authenticated
workspace-aware gateway; scraper logic remains in the existing engine
repositories and wrappers.

Redis and RabbitMQ are provisioned by the local infrastructure definition for
cache/session and asynchronous runtime work. Current request/response modules do
not silently fall back to in-memory business data when those services are
unavailable.

Frontend server-state query keys start with `["workspace", workspaceId]`.
Workspace changes therefore select a distinct cache scope and invalidate the
selected scope.
