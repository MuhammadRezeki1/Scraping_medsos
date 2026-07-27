# Architecture

SIOS is a pnpm and Turborepo monorepo. Scraping engines remain independently
versioned services and are consumed through the engine orchestrator.

| Directory           | Ownership                                              |
| ------------------- | ------------------------------------------------------ |
| `apps/`             | User-facing applications such as the Next.js dashboard |
| `services/`         | Independently deployable SIOS backend services         |
| `packages/`         | Shared contracts and build configuration               |
| `engines/sources/`  | External scraping engines attached as Git submodules   |
| `engines/wrappers/` | SIOS-owned HTTP adapters for library/CLI-only engines  |
| `plugins/`          | Optional platform extensions                           |
| `database/`         | Shared database schema and migrations                  |
| `infrastructure/`   | Docker, Kubernetes, Helm, and Terraform assets         |
| `tests/`            | Cross-service contract and end-to-end tests            |
| `tools/`            | Repository automation                                  |

See [Engine Integration Architecture](./ENGINE_INTEGRATION_ARCHITECTURE.md) for
the engine capability audit, canonical API, and ownership boundaries.
