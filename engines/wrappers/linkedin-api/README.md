# LinkedIn Engine API

Thin FastAPI wrapper for `engines/sources/linkedin`. It imports the existing
Playwright scraper package and does not contain selectors or scraping logic.

Supported actors:

```text
person, company, company_posts, job, job_search,
search_jobs, search_posts, search_groups, search_people,
search_companies, search_products, search_schools,
search_courses, search_events, search_services
```

Local setup:

```bash
python -m venv .venv
.venv/Scripts/pip install -e engines/sources/linkedin -e "engines/wrappers/linkedin-api[dev]"
.venv/Scripts/uvicorn linkedin_wrapper.main:app --port 8200
```

The session file is created with the upstream repository's
`samples/create_session.py` and mounted at `LINKEDIN_SESSION_PATH`.

Build the independent container from the SIOS repository root:

```bash
docker build -f engines/wrappers/linkedin-api/Dockerfile -t sios/linkedin-engine-api .
```
