# SIOS RBAC and Workspace Security

The backend is the authorization authority. Frontend permission rendering is a
user-experience layer and consumes the permissions returned by authentication.

## Roles

| Role | Primary Access | Mutation Boundary |
|---|---|---|
| Owner | Executive dashboard, organization views, reports | No operational mutations |
| Administrator | System, users, roles, runtime, browser, engine integration, audit | Administrative operations |
| Operator | Investigation execution, owned runtime restart, browser session, engine crawl | Workspace operations |
| Analyst | Investigation analysis and report authoring | Analysis/report operations |
| Viewer | Dashboard, completed investigations, approved reports, profile | Read only |

The complete permission seed is maintained in
`apps/api/prisma/seed.cjs`. The frontend matrix remains in
`apps/web/src/features/auth/services/permission.service.ts`, but action checks
prefer the authenticated profile permission list.

## Enforcement Order

```text
Request
  -> JWT guard
  -> permission guard
  -> workspace guard
  -> controller
  -> service
  -> repository
  -> PostgreSQL
  -> audit log for mutations
```

## Credential Rules

- User passwords and generated engine integration secrets use bcrypt hashes.
- JWT secrets are supplied by environment/secret management and are mandatory in production.
- Engine integration secrets are returned only on creation.
- Scraper transport credentials stay inside the Engine Orchestrator environment.
- Browser cookies and platform sessions are not stored by the Core API.
