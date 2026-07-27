# SIOS Enterprise Implementation

Status: implemented and verified on 2026-07-23.

## Architecture Mapping

| Domain | Prisma | NestJS API | Frontend |
|---|---|---|---|
| Authentication | User, UserSession, RefreshToken, PasswordResetToken, ApiKey | `auth` | login and session-aware API client |
| Workspace | Workspace, UserWorkspace, WorkspacePreference, WorkspaceQuota | `workspace` | `/workspaces` |
| RBAC | Role, Permission, RolePermission | `settings` and global guards | `/access-control` |
| Investigation | Investigation, Timeline, Evidence, Assignment, Attachment, Tag, Note | `investigation` | `/investigations` |
| Runtime | Runtime, Configuration, Heartbeat, Metric, Job, Log | `runtime` | `/runtime` |
| Browser | Browser, Configuration, Session, Heartbeat, Metric, Log | `browser` | `/browser` |
| Engine | Engine, Configuration, Credential, Heartbeat, Metric, Job, Log | `engine` | `/engines` |
| Report | Report, Version, Approval, Comment, Attachment, Template, ExportHistory | `report` | `/reports` |
| Scheduler | Scheduler, History, Execution, Queue | `scheduler` | `/schedulers` |
| Monitoring | HealthCheck, SystemMetric, ServiceStatus, Incident | `monitoring` | `/monitoring` |
| Alert | Alert, Rule, History, Notification, Channel, Escalation | `alert` | `/alerts` |
| Audit/System | AuditLog, AuditAttachment, SystemSetting, FeatureFlag, ApplicationSetting | `audit`, `settings` | `/settings` |

## Security Invariants

- Global guard order is JWT authentication, workspace validation, then permission evaluation.
- The selected workspace must exist in the authenticated user's memberships.
- Role and permission context are resolved from the selected workspace membership.
- API and engine credentials are stored as one-way hashes.
- Passwords use Argon2id. Existing bcrypt hashes are upgraded after successful login.
- Refresh and password-reset tokens are random, hashed at rest, expiring, and revocable.
- All business repository operations receive a validated `workspaceId`.
- Soft deletion is used for user-facing aggregate roots.

## Aggregate Rules

- Runtime jobs, browser sessions, engine jobs, reports, and schedulers must reference a real Investigation.
- Closed investigations reject edits and invalid lifecycle transitions.
- Engine Registry data in PostgreSQL is authoritative; the frontend never calls an engine directly.
- Reports use immutable versions and must pass through review and approval before publication.
- Published reports are immutable.
- Scheduler dispatch requires Redis locking and a durable RabbitMQ queue. Infrastructure failure returns an explicit service error; there is no in-memory production fallback.
- Monitoring incidents are the verified source for generated alerts.

## Migrations And Seed

Migrations:

- `20260723021500_enterprise_domains`
- `20260723031500_password_reset_tokens`

The idempotent seed creates canonical roles, permissions, development users,
workspace memberships, engine registries, runtime/browser defaults, system
settings, monitoring rules, and development API keys. It intentionally creates
no Investigation, Evidence, Report, EngineJob, BrowserSession, or Scheduler
business records.

## Local Infrastructure

`infrastructure/docker-compose.local.yml` provides PostgreSQL, Redis, and
RabbitMQ. Host ports are deliberately non-default where local conflicts are
common:

- PostgreSQL: `55432`
- Redis: `56379`
- RabbitMQ AMQP: `5673`
- RabbitMQ management: `15673`

Run:

```bash
pnpm dev:db
pnpm --filter api db:deploy
pnpm --filter api db:seed
pnpm dev:api
pnpm dev:web
```

## Verification

The required checks are:

```bash
pnpm --filter api test
pnpm --filter api typecheck
pnpm --filter api lint
pnpm --filter api build
pnpm --filter web typecheck
pnpm --filter web lint
pnpm --filter web build
```
