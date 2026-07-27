FROM python:3.12-slim

ENV PYTHONDONTWRITEBYTECODE=1 \
    PYTHONUNBUFFERED=1 \
    LINKEDIN_SESSION_PATH=/data/linkedin_session.json \
    LINKEDIN_JOB_DIRECTORY=/data/jobs

WORKDIR /app

COPY engines/sources/linkedin /app/engine
COPY engines/wrappers/linkedin-api /app/wrapper

RUN pip install --no-cache-dir /app/engine /app/wrapper \
    && playwright install --with-deps chromium

VOLUME ["/data"]
EXPOSE 8200

CMD ["uvicorn", "linkedin_wrapper.main:app", "--host", "0.0.0.0", "--port", "8200"]
