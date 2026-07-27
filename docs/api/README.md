# SIOS Core API

Version: 0.1.0

Base path: `/api/v1`

Interactive OpenAPI documentation is exposed by the Core API at `/docs`.

## Request Security

Public endpoints are `GET /health`, `POST /auth/login`, `POST /auth/refresh`,
`POST /auth/forgot-password`, and `POST /auth/reset-password`. Every other
request requires:

```http
Authorization: Bearer <jwt>
X-Workspace-Id: <assigned-workspace-id>
```

The server validates authentication, permission, and workspace membership before a
controller is invoked. A `workspaceId` query/body field is accepted for client
compatibility, but the validated request context remains authoritative.

## Endpoints

| Module | Method | Path | Permission |
|---|---|---|---|
| Health | GET | `/health` | Public |
| Auth | POST | `/auth/login` | Public |
| Auth | POST | `/auth/refresh`, `/auth/forgot-password`, `/auth/reset-password` | Public |
| Auth | GET | `/auth/me`, `/auth/context`, `/auth/sessions` | Authenticated |
| Auth | DELETE | `/auth/sessions/:id` | Authenticated |
| Auth | POST | `/auth/change-password` | Authenticated |
| Auth | GET | `/auth/profile` | Authenticated (legacy alias) |
| Auth | POST | `/auth/logout` | Authenticated |
| Dashboard | GET | `/dashboard`, `/dashboard/overview` | `dashboard.view` |
| Investigation | GET | `/investigations`, `/investigations/:id` | Investigation view |
| Investigation | POST | `/investigations` | `investigation.create` |
| Investigation | PUT | `/investigations/:id` | `investigation.edit` |
| Investigation | POST | `/investigations/:id/run` | `investigation.run` |
| Investigation | POST | `/investigations/:id/pause` | `investigation.pause` |
| Investigation | POST | `/investigations/:id/stop` | `investigation.stop` |
| Investigation | DELETE | `/investigations/:id` | `investigation.delete` |
| Runtime | GET | `/runtime`, `/runtime/:id` | `runtime.view` |
| Runtime | POST | `/runtime` | `runtime.configure` |
| Runtime | PUT | `/runtime/:id` | `runtime.configure` |
| Runtime | POST | `/runtime/:id/start` | `runtime.start` |
| Runtime | POST | `/runtime/:id/stop` | `runtime.stop` |
| Runtime | POST | `/runtime/:id/restart` | Runtime restart permission |
| Browser | GET | `/browser`, `/browser/session`, `/browser/:id` | `browser.view` |
| Browser | POST | `/browser/session` | `browser.session.create` |
| Browser | POST | `/browser/:id/restart` | Browser restart/manage |
| Browser | POST | `/browser/:id/release` | Browser release/manage |
| Engine | GET | `/engines`, `/engines/:platform` | `engine.view` |
| Engine | GET | `/engines/:platform/health` | Engine health/view |
| Engine | POST | `/engines/:platform/crawl` | `engine.select` |
| Engine | GET | `/engines/:platform/status/:jobId` | `engine.view` |
| Engine | POST | `/engines/:platform/cancel/:jobId` | `engine.select` |
| Engine | POST | `/engines/:platform/configure` | Engine configure/integration |
| Engine | POST | `/engines/:platform/enable` | `engine.enable` |
| Engine | POST | `/engines/:platform/disable` | `engine.disable` |
| Engine | POST | `/engines/integrations/credentials` | `engine.integration.manage` |
| Engine | POST | `/engines/integrations/credentials/:id/revoke` | `engine.integration.manage` |
| Report | GET | `/reports`, `/reports/:id` | Report view |
| Report | POST | `/reports` | Report create/draft |
| Report | PUT | `/reports/:id` | `report.edit` |
| Report | POST | `/reports/:id/generate` | `report.generate` |
| Report | POST | `/reports/:id/approve` | `report.approve` |
| Report | POST | `/reports/:id/publish` | `report.publish` |
| Report | GET | `/reports/:id/versions`, `/reports/:id/export/:format` | Report view/export |
| Scheduler | GET/POST | `/schedulers` | Scheduler view/create |
| Scheduler | PUT/DELETE | `/schedulers/:id` | Scheduler update/delete |
| Scheduler | POST | `/schedulers/:id/run`, `/pause`, `/resume` | Scheduler lifecycle |
| Monitoring | GET | `/monitoring/*` | `monitoring.view` |
| Alert | GET | `/alerts`, `/alerts/:id`, `/alerts/rules` | `alert.view` |
| Alert | POST | `/alerts/:id/acknowledge`, `/alerts/:id/resolve` | Alert lifecycle |
| Workspace | GET/POST | `/workspaces` | Assigned workspace access |
| Workspace | PUT/DELETE | `/workspaces/:id` | `workspace.manage` |
| Workspace | GET/POST/DELETE | `/workspaces/:id/members*` | Workspace member management |
| Settings | GET | `/settings` | Settings/profile access |
| Users | GET/POST | `/users` | `user.manage` |
| Users | PUT | `/users/:id` | `user.manage` |
| Roles | GET | `/roles` | `role.manage` |
| Roles | PUT | `/roles/:id/permissions` | `role.manage` |
| System | GET/PUT | `/system/settings` | System/settings management |
| Audit | GET | `/audit-logs` | Audit permission |

## Engine Boundary

The Core API is the authenticated, workspace-aware gateway. It preserves the
canonical Engine Orchestrator contract under `/api/v1/engines` and forwards
runtime operations to `services/engine-orchestrator`. Engine transport
credentials are never returned to the browser. Integration credentials created
for another SIOS instance are returned once, stored only as an Argon2id hash,
and can be revoked.

The complete implementation mapping and operational invariants are maintained in
[`../ENTERPRISE_IMPLEMENTATION_REPORT.md`](../ENTERPRISE_IMPLEMENTATION_REPORT.md).
