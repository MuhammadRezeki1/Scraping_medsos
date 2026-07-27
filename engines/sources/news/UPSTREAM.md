# Upstream provenance

- Repository: https://github.com/fikri1337/news-scraper
- Imported path: `backend/`
- Imported commit: `907d53deede3ddd128641649b4613efca1867a59`
- Import policy: backend source only; the upstream `frontend/` is intentionally excluded.

SIOS consumes this scraper through `engines/wrappers/news-api`. The wrapper only
adapts the existing persistent job manager to the canonical engine API contract.
