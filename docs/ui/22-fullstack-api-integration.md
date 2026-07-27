# Fullstack API Integration

Status: Implemented

All SIOS pages follow:

```text
Page -> Feature Component -> Hook -> Service -> API Client -> Core API
```

The API client reads the persisted JWT session and the active Zustand workspace
context. It sends `Authorization` and `X-Workspace-Id` automatically.

Implemented feature behavior:

- Dashboard reads workspace metrics and audit activity.
- Investigation supports create, run, pause, and stop.
- Runtime supports registration and permission-scoped restart.
- Browser supports session creation, restart, and lease release.
- Engine supports health, crawl, status tracking, cancel, enable/disable, and one-time integration credential creation.
- Reports support draft creation, detail viewing, and publishing.
- Settings supports organization overview and workspace user management.

Each feature uses TanStack Query and implements loading, empty, error, and
permission states. Development persona switching is excluded from production
builds; both the form and development selector authenticate through the Core API.
