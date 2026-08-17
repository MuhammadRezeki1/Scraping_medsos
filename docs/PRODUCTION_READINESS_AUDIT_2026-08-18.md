# Production Readiness Audit — 18 August 2026

## Scope and constraints

This audit covered the API, web application, engine orchestrator, engine adapters,
database migrations and seed data, container deployment, and the public
Cloudflare endpoint. Existing business flows, API contracts, database schema,
and `compose.yml` were kept unchanged.

## Executive summary

The production outage shown as **Engine registry tidak tersedia** was caused by
the web application's API proxy, not by an empty engine registry. The previous
Next.js rewrite embedded `http://127.0.0.1:3100` at build time. That address was
wrong for both the Windows host deployment (API port `3310`) and a web container
(`127.0.0.1` points back to the web container). The orchestrator registry itself
returned four configured engines throughout the investigation.

The proxy now resolves `SIOS_API_URL` at runtime and applies request size,
timeout, header, redirect, and error-handling controls. The full Compose stack
and Cloudflare endpoint are operational, migrations are current, and active seed
data has been synchronized.

## Prioritized findings and remediation

| Risk     | Finding                                                                                                                                                                                        | Resolution                                                                                                                                                               |
| -------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Critical | Build-time API rewrite sent web requests to the wrong upstream and caused dashboard/registry HTTP 500 responses.                                                                               | Replaced it with a runtime, same-origin API proxy that uses the deployed environment configuration.                                                                      |
| High     | Dataset write endpoints inherited read-only permissions, allowing roles with monitoring access to reach mutation handlers.                                                                     | Added explicit write permissions to every mutation and regression coverage for all 18 handlers.                                                                          |
| High     | Production dependencies included vulnerable `nanoid` and `deepmerge-ts` versions.                                                                                                              | Pinned patched versions through workspace overrides; the production dependency audit is now clean.                                                                       |
| High     | Search Issue could repeatedly retry the first deficient platform after a zero-result scrape, preventing TikTok and X from receiving a fair turn.                                               | Persisted per-platform attempt counters in the existing analysis JSON state so missing platforms rotate deterministically while retaining Dataset Center-first behavior. |
| High     | Thumbnail retrieval validated only the initial URL, followed redirects automatically, could buffer an unbounded response, and did not persist a TikTok cover when an engine result omitted it. | Added validation on every redirect, HTTPS/CDN/port restrictions, bounded streaming, trusted TikTok oEmbed resolution, and local immutable thumbnail persistence.         |
| High     | Administrator and Analyst inherited Search Issue access through the generic monitoring alias.                                                                                                  | Added an explicit deny for the Search Issue module for both roles and removed its navigation entry for those roles.                                                      |
| Medium   | API errors could not be reliably correlated with server logs.                                                                                                                                  | Added validated/generated request IDs, `X-Request-ID` responses, structured JSON access logs, and request IDs in error responses.                                        |
| Medium   | Engine session uploads had no early browser-side size guard.                                                                                                                                   | Added limits for Twitter session database and JSON uploads before parsing or transfer.                                                                                   |
| Medium   | Several React components violated purity/ref/effect rules and used unoptimized images.                                                                                                         | Corrected effect and ref lifecycles, stabilized callbacks, removed dead props, and migrated applicable images to Next Image.                                             |

## Security controls verified

The existing codebase already provides global DTO validation, Helmet security
headers, explicit CORS configuration, Argon2 password hashing, JWT session and
refresh-token rotation, workspace isolation, throttling, permission guards, and
audit logging. The changes above strengthen authorization, SSRF handling,
resource limits, dependency security, and operational traceability without
changing the application's business behavior.

Search Issue continues to query the filtered, deduplicated Dataset Center first.
Only platform deficits are sent to an engine. The deficit scheduler now carries
forward attempt counts across polling cycles, ensuring TikTok and X are not
starved when Instagram or another earlier platform returns no matching posts.

Bearer tokens are used rather than cookie authentication, so conventional
cookie-based CSRF is not the primary threat. Input validation and sanitization
remain required at every boundary, and browser token storage remains an XSS
impact concern as noted below.

## Database and deployment result

- Nine database migrations were found and no migration was pending.
- The active seed completed successfully.
- Post-seed access totals: 2 active users (Administrator and Analyst), 4 active
  workspace memberships, and 3 workspaces. Owner, Operator, and Viewer were
  soft-deleted, their sessions and refresh tokens were removed, and their
  historical audit/content relations were preserved.
- Dataset totals after the new seed: 298 active topics, 1,750 active keywords,
  and 7,159 non-archived posts across all workspaces.
- The Primary Intel Operation workspace exposed 7,124 posts and 606 active
  keywords through the public authenticated API during verification.
- Compose services are running; API and orchestrator services are healthy, the
  database initialization job exited successfully, and Cloudflare serves the
  public web and API health endpoints with HTTP 200.
- Registry verification returned Instagram, News, TikTok, and Twitter. Twitter
  is currently `degraded`; the registry remains available.

The existing database is hosted by the local PostgreSQL container and is not
declared in `compose.yml`. For this deployment only, `DATABASE_URL` was adjusted
in the process environment from the Windows loopback address to
`host.docker.internal`. No Compose or environment file was edited.

## Verification evidence

| Check                                                                         | Result                                          |
| ----------------------------------------------------------------------------- | ----------------------------------------------- |
| Configuration validation                                                      | Passed                                          |
| Lint                                                                          | Passed with no errors or warnings               |
| Type-check                                                                    | Passed for all four workspace packages          |
| Production build                                                              | Passed for web, API, orchestrator, and wrappers |
| Automated tests                                                               | 406 passed, 0 failed                            |
| Targeted authorization, Search Issue rotation, and thumbnail/SSRF regressions | 43 passed                                       |
| Production dependency audit                                                   | No known vulnerabilities                        |
| Database migration deployment                                                 | No pending migrations                           |
| Active data seed                                                              | Completed                                       |
| Public homepage and API health                                                | HTTP 200                                        |
| Authenticated dashboard and dataset API                                       | Successful                                      |

## Remaining risks and recommendations

1. Twitter has no active logged-in account/session in its Compose data volume.
   Import or authenticate an authorized account before enabling collection. Seed
   data deliberately does not contain cookies, credentials, or session secrets.
2. Existing web authentication tokens are persisted in browser `localStorage`.
   A future security release should evaluate short-lived in-memory access tokens
   with hardened HttpOnly/Secure/SameSite refresh cookies and explicit CSRF
   controls where cookies authorize requests.
3. Newly created Compose engine volumes do not automatically inherit sessions
   from earlier manual or legacy deployments. Migrate only reviewed, authorized
   session material and never place it in source control.
4. `ENGINE_RUNTIME_AUTOMATION=false` means the orchestrator runtime manager may
   report `stopped` while Compose-managed engine containers are healthy. Treat
   container health as the source of truth unless runtime automation is enabled
   intentionally.
5. The web service has no Compose health check. Adding one would improve rollout
   readiness, but it was not done because `compose.yml` was explicitly immutable
   for this task.
6. Add dedicated SAST, container image scanning, secret scanning, DAST, backup
   restore exercises, and an independent penetration test to the release
   pipeline. Package auditing alone does not replace those controls.
7. Confirm Cloudflare Access/WAF, rate-limit, TLS, cache, and origin restrictions
   in the Cloudflare account. Tunnel availability was verified, but account-side
   policy review was outside the local repository scope.
8. Visual browser QA could not be completed because no in-app browser instance
   was available. Public and authenticated HTTP/API flows were verified; a final
   responsive and accessibility pass should still be performed interactively on
   representative desktop and mobile viewports.
