# YouTube Engine API

Thin Fastify wrapper for the existing `scrape-youtube.mjs` CLI. Each job runs
the original CLI as a child process in an isolated working directory. The
wrapper does not import, copy, or rewrite scraper internals.

Supported actors and parameters:

```text
video:   target, commentLimit, commentMode, repliesPerComment
channel: target, limit, commentsPerVideo, commentMode, repliesPerComment
search:  target, limit, commentsPerVideo, commentMode, repliesPerComment
```

Run locally from the repository root:

```bash
pnpm --filter @sios/youtube-engine-api start
```

Build the independent container:

```bash
docker build -f engines/wrappers/youtube-api/Dockerfile -t sios/youtube-engine-api .
```
