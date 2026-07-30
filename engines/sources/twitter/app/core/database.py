from pathlib import Path
from uuid import uuid4

from sqlalchemy import create_engine, text
from sqlalchemy.engine import Engine, RowMapping

from app.core.config import settings
from app.core.security import hash_api_key

_engine: Engine | None = None
_initialized = False


def normalize_database_url(database_url: str) -> str:
    if database_url.startswith("postgresql+asyncpg://"):
        return database_url.replace("postgresql+asyncpg://", "postgresql+psycopg://", 1)
    if database_url.startswith("postgresql://"):
        return database_url.replace("postgresql://", "postgresql+psycopg://", 1)
    return database_url


def get_engine() -> Engine:
    global _engine
    if _engine is None:
        _engine = create_engine(
            normalize_database_url(settings.DATABASE_URL),
            pool_pre_ping=True,
            future=True,
        )
    initialize_runtime_database()
    return _engine


def initialize_runtime_database() -> None:
    global _initialized, _engine
    if _initialized:
        return

    if _engine is None:
        _engine = create_engine(
            normalize_database_url(settings.DATABASE_URL),
            pool_pre_ping=True,
            future=True,
        )

    sql_path = Path("db/init_twitter_actor_schema.sql")
    if sql_path.exists():
        script = sql_path.read_text(encoding="utf-8")
        raw_conn = _engine.raw_connection()
        try:
            cursor = raw_conn.cursor()
            cursor.execute(script)
            raw_conn.commit()
        finally:
            raw_conn.close()

    _seed_default_client(_engine)
    _initialized = True


def fetch_all(statement: str, params: dict | None = None) -> list[RowMapping]:
    with get_engine().connect() as conn:
        result = conn.execute(text(statement), params or {})
        return list(result.mappings().all())


def fetch_one(statement: str, params: dict | None = None) -> RowMapping | None:
    with get_engine().connect() as conn:
        result = conn.execute(text(statement), params or {})
        return result.mappings().first()


def execute(statement: str, params: dict | None = None) -> None:
    with get_engine().begin() as conn:
        conn.execute(text(statement), params or {})


def database_health() -> dict:
    row = fetch_one(
        """
        SELECT
            current_database() AS database_name,
            current_user AS user_name,
            version() AS version
        """
    )
    actor_count = fetch_one("SELECT COUNT(*) AS count FROM twitter_actors")
    job_count = fetch_one("SELECT COUNT(*) AS count FROM twitter_jobs")
    return {
        "ok": True,
        "database": row["database_name"] if row else None,
        "user": row["user_name"] if row else None,
        "actor_count": actor_count["count"] if actor_count else 0,
        "job_count": job_count["count"] if job_count else 0,
    }


def _seed_default_client(engine: Engine) -> None:
    from app.repositories.job_repository import json_dump, utc_now

    now = utc_now()
    with engine.begin() as conn:
        existing = conn.execute(
            text("SELECT id FROM twitter_clients WHERE client_uid = :client_uid"),
            {"client_uid": "dev-twitter-client"},
        ).mappings().first()

        if existing:
            conn.execute(
                text(
                    """
                    UPDATE twitter_clients
                       SET api_key_hash = :api_key_hash,
                           scopes = CAST(:scopes AS jsonb),
                           updated_at = CAST(:updated_at AS timestamp)
                     WHERE client_uid = :client_uid
                    """
                ),
                {
                    "api_key_hash": hash_api_key(settings.PUBLIC_API_KEY),
                    "scopes": json_dump(["ACTORS:RUN", "JOBS:READ", "WEBHOOKS:RECEIVE"]),
                    "updated_at": now,
                    "client_uid": "dev-twitter-client",
                },
            )
            return

        conn.execute(
            text(
                """
                INSERT INTO twitter_clients (
                    id, client_uid, name, api_key_hash, scopes,
                    rate_limit_per_minute, max_jobs_per_hour, max_concurrent_jobs,
                    priority_weight, is_active, metadata, created_at, updated_at
                )
                VALUES (
                    CAST(:id AS uuid), :client_uid, :name, :api_key_hash,
                    CAST(:scopes AS jsonb), :rate_limit_per_minute,
                    :max_jobs_per_hour, :max_concurrent_jobs, :priority_weight,
                    :is_active, CAST(:metadata AS jsonb),
                    CAST(:created_at AS timestamp), CAST(:updated_at AS timestamp)
                )
                """
            ),
            {
                "id": str(uuid4()),
                "client_uid": "dev-twitter-client",
                "name": "Development Twitter Client",
                "api_key_hash": hash_api_key(settings.PUBLIC_API_KEY),
                "scopes": json_dump(["ACTORS:RUN", "JOBS:READ", "WEBHOOKS:RECEIVE"]),
                "rate_limit_per_minute": 30,
                "max_jobs_per_hour": 100,
                "max_concurrent_jobs": 2,
                "priority_weight": 1,
                "is_active": True,
                "metadata": json_dump({"source": "runtime_seed"}),
                "created_at": now,
                "updated_at": now,
            },
        )
