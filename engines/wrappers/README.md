# Engine Wrappers

This directory contains SIOS-owned HTTP adapters for source repositories that
do not expose a directly consumable backend.

| Wrapper  | Source                     | Runtime |
| -------- | -------------------------- | ------- |
| LinkedIn | `engines/sources/linkedin` | FastAPI |
| YouTube  | `engines/sources/youtube`  | Fastify |
| News     | `engines/sources/news`     | FastAPI |

Wrappers expose transport and job lifecycle concerns only. Scraper logic stays
inside the corresponding repository under `engines/sources`.
