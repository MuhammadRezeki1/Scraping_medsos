# TikTok SIOS Adapter

Thin canonical API adapter for the backend in `engines/sources/tiktok/backend`.
It does not implement scraping. It maps SIOS actor jobs, sessions, health,
status, results, and cancellation to the existing FastAPI backend.

Endpoints:

- `POST /crawl`
- `GET /status/:jobId`
- `POST /cancel/:jobId`
- `GET /health`
- `GET|POST|DELETE /session`
