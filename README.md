# SIOS

Social Intelligence Operating System. SIOS orchestrates independent social
collection engines, normalizes their output, and provides analysis, reporting,
and operational controls.

## Workspace

```text
apps/       Frontend applications
services/   Backend services and orchestrators
packages/   Shared contracts and configuration
engines/    External engine sources and SIOS-owned wrappers
docs/       Product and engineering documentation
```

Initialize dependencies and engine submodules:

```bash
git submodule update --init --recursive
pnpm install
```

Start the local PostgreSQL, Redis, RabbitMQ, and independently deployable social
engines:

```bash
Copy-Item .env.example .env
pnpm dev:engines
```

For host-based development on Windows, run the Engine Orchestrator, Core API,
and web app in separate terminals. The local SIOS database compose service maps
PostgreSQL to `localhost:55432` so it does not conflict with another project
already using `5432`.

```bash
pnpm dev:engine
pnpm dev:api:manual
pnpm dev:web
```

If you want to control every step manually, use:

```bash
pnpm dev:db
pnpm --filter api db:generate
pnpm --filter api db:deploy
pnpm --filter api db:seed
pnpm dev:api:port
pnpm dev:api:manual
pnpm dev:web
```

If the web terminal shows `ECONNREFUSED 127.0.0.1:3100`, the Core API is not
running yet. Start `pnpm dev:api`, wait for NestJS to finish compiling, then try
login again.

If the API terminal shows `EADDRINUSE :::3100`, another process already owns the
Core API port. Check or stop only the local SIOS API process with:

```bash
pnpm dev:api:port
pnpm dev:api:stop
```

From `apps/api`, the same manual port commands are:

```bash
pnpm port
pnpm stop-port
pnpm dev:safe
```

Apply the database migration and seed the documented development users:

```bash
pnpm --filter api db:deploy
pnpm --filter api db:seed
```

Run repository checks:

```bash
pnpm check
```

The engine inventory and integration contract are documented in
[`docs/ENGINE_INTEGRATION_ARCHITECTURE.md`](docs/ENGINE_INTEGRATION_ARCHITECTURE.md).
The actor catalog, durable queue flow, actor-scoped API keys, and Instagram
keyword test are documented in
[`docs/ENGINE_ACTOR_RUNTIME.md`](docs/ENGINE_ACTOR_RUNTIME.md).
Startup, readiness checks, session provisioning, result viewing, and
step-by-step scraping for each platform are documented in
[`docs/SCRAPING_GUIDE.md`](docs/SCRAPING_GUIDE.md).
The Core API contract and database model are documented in
[`docs/api/README.md`](docs/api/README.md) and
[`docs/database/README.md`](docs/database/README.md).
The implemented enterprise domain map and security invariants are documented in
[`docs/ENTERPRISE_IMPLEMENTATION_REPORT.md`](docs/ENTERPRISE_IMPLEMENTATION_REPORT.md).
