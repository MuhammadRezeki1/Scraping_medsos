import json
from datetime import date, datetime, timezone
from typing import Any
from uuid import UUID, uuid4

from app.core.database import execute, fetch_all, fetch_one


def utc_now() -> str:
    return datetime.now(timezone.utc).isoformat()


def json_dump(value: Any) -> str:
    return json.dumps(value, ensure_ascii=False, default=str)


def json_load(value: Any, default: Any) -> Any:
    if value is None:
        return default
    if isinstance(value, (dict, list)):
        return value
    return json.loads(value)


def serializable(value: Any) -> Any:
    if isinstance(value, (datetime, date)):
        return value.isoformat()
    if isinstance(value, UUID):
        return str(value)
    if isinstance(value, dict):
        return {key: serializable(item) for key, item in value.items()}
    if isinstance(value, list):
        return [serializable(item) for item in value]
    return value


class JobRepository:
    def create_job(
        self,
        *,
        job_uid: str,
        client_id: str,
        actor_id: str,
        mode: str,
        params: dict[str, Any],
        requested_fields: list[str],
        callback_url: str | None,
    ) -> dict[str, Any]:
        now = utc_now()
        job_id = str(uuid4())
        execute(
            """
            INSERT INTO twitter_jobs (
                id, job_uid, client_id, actor_id, mode, status,
                params, requested_fields, callback_url,
                progress_current, progress_total, progress_percentage,
                progress_message, total_items, error_detail, queued_at,
                metadata, created_at, updated_at
            )
            VALUES (
                CAST(:id AS uuid), :job_uid, CAST(:client_id AS uuid), :actor_id,
                :mode, :status, CAST(:params AS jsonb),
                CAST(:requested_fields AS jsonb), :callback_url,
                :progress_current, :progress_total, :progress_percentage,
                :progress_message, :total_items, CAST(:error_detail AS jsonb),
                CAST(:queued_at AS timestamp), CAST(:metadata AS jsonb),
                CAST(:created_at AS timestamp), CAST(:updated_at AS timestamp)
            )
            """,
            {
                "id": job_id,
                "job_uid": job_uid,
                "client_id": client_id,
                "actor_id": actor_id,
                "mode": mode,
                "status": "queued",
                "params": json_dump(params),
                "requested_fields": json_dump(requested_fields),
                "callback_url": callback_url,
                "progress_current": 0,
                "progress_total": None,
                "progress_percentage": 0,
                "progress_message": "Job queued",
                "total_items": 0,
                "error_detail": json_dump({}),
                "queued_at": now,
                "metadata": json_dump({}),
                "created_at": now,
                "updated_at": now,
            },
        )
        return self.get_job(job_uid)

    def get_job(self, job_uid: str) -> dict[str, Any] | None:
        row = fetch_one(
            "SELECT * FROM twitter_jobs WHERE job_uid = :job_uid",
            {"job_uid": job_uid},
        )
        return self._row_to_job(row) if row else None

    def list_jobs(self, client_id: str, limit: int = 50) -> list[dict[str, Any]]:
        rows = fetch_all(
            """
            SELECT * FROM twitter_jobs
             WHERE client_id = CAST(:client_id AS uuid)
             ORDER BY created_at DESC
             LIMIT :limit
            """,
            {"client_id": client_id, "limit": limit},
        )
        return [self._row_to_job(row) for row in rows]

    def update_status(
        self,
        job_uid: str,
        status: str,
        *,
        progress_message: str | None = None,
        error_code: str | None = None,
        error_message: str | None = None,
        total_items: int | None = None,
    ) -> None:
        now = utc_now()
        started_at = now if status == "running" else None
        finished_at = now if status in {"completed", "failed", "cancelled", "expired"} else None
        execute(
            """
            UPDATE twitter_jobs
               SET status = :status,
                   progress_message = COALESCE(:progress_message, progress_message),
                   error_code = :error_code,
                   error_message = :error_message,
                   total_items = COALESCE(:total_items, total_items),
                   started_at = COALESCE(CAST(:started_at AS timestamp), started_at),
                   finished_at = COALESCE(CAST(:finished_at AS timestamp), finished_at),
                   updated_at = CAST(:updated_at AS timestamp)
             WHERE job_uid = :job_uid
            """,
            {
                "status": status,
                "progress_message": progress_message,
                "error_code": error_code,
                "error_message": error_message,
                "total_items": total_items,
                "started_at": started_at,
                "finished_at": finished_at,
                "updated_at": now,
                "job_uid": job_uid,
            },
        )

    def update_progress(
        self,
        job_uid: str,
        *,
        current: int,
        total: int | None,
        message: str,
    ) -> None:
        percentage = int((current / total) * 100) if total else None
        execute(
            """
            UPDATE twitter_jobs
               SET progress_current = :current,
                   progress_total = :total,
                   progress_percentage = :percentage,
                   progress_message = :message,
                   updated_at = CAST(:updated_at AS timestamp)
             WHERE job_uid = :job_uid
            """,
            {
                "current": current,
                "total": total,
                "percentage": percentage,
                "message": message,
                "updated_at": utc_now(),
                "job_uid": job_uid,
            },
        )

    def replace_results(
        self,
        *,
        job_uid: str,
        item_type: str,
        raw_items: list[dict[str, Any]],
        mapped_items: list[dict[str, Any]],
        item_uids: list[str | None],
    ) -> None:
        job = self.get_job(job_uid)
        if not job:
            return

        now = utc_now()
        execute("DELETE FROM twitter_job_raw_results WHERE job_id = CAST(:job_id AS uuid)", {"job_id": job["id"]})
        execute("DELETE FROM twitter_job_results WHERE job_id = CAST(:job_id AS uuid)", {"job_id": job["id"]})

        for index, raw_item in enumerate(raw_items):
            execute(
                """
                INSERT INTO twitter_job_raw_results (
                    id, job_id, item_type, item_uid, raw, scraped_at, created_at
                )
                VALUES (
                    CAST(:id AS uuid), CAST(:job_id AS uuid), :item_type,
                    :item_uid, CAST(:raw AS jsonb), CAST(:scraped_at AS timestamp),
                    CAST(:created_at AS timestamp)
                )
                """,
                {
                    "id": str(uuid4()),
                    "job_id": job["id"],
                    "item_type": item_type,
                    "item_uid": item_uids[index] if index < len(item_uids) else None,
                    "raw": json_dump(raw_item),
                    "scraped_at": now,
                    "created_at": now,
                },
            )

        for index, mapped_item in enumerate(mapped_items):
            execute(
                """
                INSERT INTO twitter_job_results (
                    id, job_id, item_type, item_uid, data, created_at
                )
                VALUES (
                    CAST(:id AS uuid), CAST(:job_id AS uuid), :item_type,
                    :item_uid, CAST(:data AS jsonb), CAST(:created_at AS timestamp)
                )
                """,
                {
                    "id": str(uuid4()),
                    "job_id": job["id"],
                    "item_type": item_type,
                    "item_uid": item_uids[index] if index < len(item_uids) else None,
                    "data": json_dump(mapped_item),
                    "created_at": now,
                },
            )

    def get_results(self, job_uid: str) -> list[dict[str, Any]]:
        job = self.get_job(job_uid)
        if not job:
            return []
        rows = fetch_all(
            """
            SELECT data FROM twitter_job_results
             WHERE job_id = CAST(:job_id AS uuid)
             ORDER BY created_at ASC
            """,
            {"job_id": job["id"]},
        )
        return [serializable(json_load(row["data"], {})) for row in rows]

    def increment_retry(self, job_uid: str) -> None:
        execute(
            """
            UPDATE twitter_jobs
               SET retry_count = retry_count + 1,
                   status = 'queued',
                   error_code = NULL,
                   error_message = NULL,
                   finished_at = NULL,
                   updated_at = CAST(:updated_at AS timestamp)
             WHERE job_uid = :job_uid
            """,
            {"updated_at": utc_now(), "job_uid": job_uid},
        )

    def _row_to_job(self, row: Any) -> dict[str, Any]:
        data = {key: serializable(value) for key, value in dict(row).items()}
        data["params"] = json_load(data.get("params"), {})
        data["requested_fields"] = json_load(data.get("requested_fields"), [])
        data["error_detail"] = json_load(data.get("error_detail"), {})
        data["metadata"] = json_load(data.get("metadata"), {})
        data["progress"] = {
            "current": data.pop("progress_current"),
            "total": data.pop("progress_total"),
            "percentage": data.pop("progress_percentage"),
            "message": data.pop("progress_message"),
        }
        return data
