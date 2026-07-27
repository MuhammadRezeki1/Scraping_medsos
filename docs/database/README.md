# SIOS Database

SIOS uses PostgreSQL through Prisma. The schema is maintained in
`apps/api/prisma/schema.prisma`; migrations are stored in
`apps/api/prisma/migrations`.

## Entity Relationship

```mermaid
erDiagram
  Role ||--o{ User : default
  Role ||--o{ UserWorkspace : assigns
  Role ||--o{ RolePermission : grants
  Permission ||--o{ RolePermission : maps
  User ||--o{ UserWorkspace : belongs
  Workspace ||--o{ UserWorkspace : contains
  Workspace ||--o{ Investigation : scopes
  User ||--o{ Investigation : creates
  Investigation ||--o{ InvestigationTimeline : records
  Investigation ||--o{ Evidence : contains
  Workspace ||--o{ Runtime : scopes
  User ||--o{ Runtime : owns
  Workspace ||--o{ Runtime : scopes
  Workspace ||--o{ Browser : scopes
  Browser ||--o{ BrowserSession : leases
  Investigation ||--o{ BrowserSession : owns
  Investigation ||--o{ EngineJob : owns
  Investigation ||--o{ Scheduler : owns
  Workspace ||--o{ Report : scopes
  Report ||--o{ ReportVersion : versions
  User ||--o{ Report : authors
  Workspace ||--o{ EngineConfiguration : configures
  Workspace ||--o{ EngineCredential : owns
  User ||--o{ EngineCredential : creates
  Workspace ||--o{ SystemSetting : configures
  Workspace ||--o{ AuditLog : scopes
  User ||--o{ AuditLog : performs
```

## Workspace Isolation

Every business entity carries `workspaceId`. Repositories receive the validated
workspace from the request guard and include it in reads, updates, state
transitions, and deletes. Composite indexes support the main workspace-scoped
queries.

## Migration

Development:

```bash
pnpm --filter api db:migrate
pnpm --filter api db:seed
```

Deployment:

```bash
pnpm --filter api db:deploy
```

The development seed creates the documented SIOS roles, permissions,
workspaces, demo accounts, registries, infrastructure defaults, monitoring
rules, and system settings. It does not create business investigations,
evidence, reports, jobs, browser sessions, or schedulers.
