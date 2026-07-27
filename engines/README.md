# SIOS Collection Engines

The scraping engines remain independent production assets. They are attached
under `engines/sources` as Git submodules so SIOS can pin a tested revision
without copying, rewriting, or owning their scraping logic.

| Platform  | Local path                  | Upstream repository                | Current integration state                                                 |
| --------- | --------------------------- | ---------------------------------- | ------------------------------------------------------------------------- |
| Twitter/X | `engines/sources/twitter`   | `MuhammadRezeki1/twitter-engine`   | FastAPI actor/job API available                                           |
| Instagram | `engines/sources/instagram` | `MuhammadRezeki1/instagram-engine` | FastAPI actor/job API available                                           |
| TikTok    | `engines/sources/tiktok`    | `MuhammadRezeki1/tiktokengine`     | API documented; service source absent on default branch                   |
| Facebook  | `engines/sources/facebook`  | `MuhammadRezeki1/fb_scraper`       | Flask/Uvicorn public actor/job API available                              |
| LinkedIn  | `engines/sources/linkedin`  | `rezeki-ux/linlkedin_scraper`      | Python scraping library; API wrapper required                             |
| YouTube   | `engines/sources/youtube`   | `rezeki-ux/yt-scraping`            | TypeScript scraping library/CLI; API wrapper required                     |
| News      | `engines/sources/news`      | `fikri1337/news-scraper`            | Imported upstream backend only; API adapter required                      |

SIOS-owned thin API wrappers:

| Engine   | Wrapper path                    | Strategy                                    |
| -------- | ------------------------------- | ------------------------------------------- |
| LinkedIn | `engines/wrappers/linkedin-api` | FastAPI imports the existing Python library |
| YouTube  | `engines/wrappers/youtube-api`  | Fastify invokes the existing Node CLI       |
| News     | `engines/wrappers/news-api`     | FastAPI adapts the existing Python job API  |

Facebook already has a usable Flask/Uvicorn backend in its own repository, so
no wrapper was created. SIOS connects directly to its public actor/job API.
The source submodule pins the upstream commit that includes the public API and
queued-job cancel support.

Clone the monorepo and its engines with:

```bash
git clone --recurse-submodules <sios-repository-url>
```

Initialize engines in an existing checkout with:

```bash
git submodule update --init --recursive
```

Do not add SIOS business logic to these directories. Engine-specific fixes are
committed and released in the corresponding upstream repository.
