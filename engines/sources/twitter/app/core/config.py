import os
from pathlib import Path

from dotenv import load_dotenv

load_dotenv()


def _twitter_db_path() -> str:
    configured = Path(os.getenv("TWITTER_DB_PATH", "data/twitter_accounts.db"))
    persistent_data = Path("/app/data")
    if configured.is_absolute() and configured.parent == Path("/data"):
        if persistent_data.is_dir():
            return str(persistent_data / configured.name)
    return str(configured)


class Settings:
    APP_ENV: str = os.getenv("APP_ENV", "development")
    DATABASE_URL: str = os.getenv(
        "DATABASE_URL",
        "postgresql+psycopg://postgres:postgres@localhost:5432/twitter",
    )
    REDIS_URL: str = os.getenv("REDIS_URL", "redis://localhost:6379/0")
    TWITTER_DB_PATH: str = _twitter_db_path()
    PUBLIC_API_KEY: str = os.getenv("PUBLIC_API_KEY", "tw_client_dev")
    API_KEY_PEPPER: str = os.getenv(
        "API_KEY_PEPPER",
        "development-twitter-actor-pepper"
    )


settings = Settings()
