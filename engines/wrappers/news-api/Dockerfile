FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    NEWS_ENGINE_SOURCE_PATH=/app/engine \
    HEADLESS=true \
    NEWS_LANG=id \
    NEWS_REGION=ID

WORKDIR /app

COPY engines/sources/news /app/engine
COPY engines/wrappers/news-api /app/wrapper

RUN pip install --no-cache-dir -r /app/engine/requirements.txt /app/wrapper

VOLUME ["/app/engine/engine/news_jobs", "/app/engine/output"]
EXPOSE 8700

CMD ["uvicorn", "news_wrapper.main:app", "--host", "0.0.0.0", "--port", "8700"]
