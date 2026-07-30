import os
import uuid
from datetime import datetime, timedelta, timezone
from typing import Optional

try:
    import psycopg2
    from psycopg2.extras import Json as PsycopgJson, RealDictCursor
except ModuleNotFoundError:
    psycopg2 = None
    PsycopgJson = None
    RealDictCursor = None


def Json(value):
    return PsycopgJson(value) if PsycopgJson is not None else value


def now_iso() -> str:
    return datetime.now(timezone.utc).isoformat()


def _normalize_database_url(url: str) -> str:
    return (
        url.replace("postgresql+psycopg2://", "postgresql://", 1)
        .replace("postgresql+asyncpg://", "postgresql://", 1)
    )


def _as_list(value):
    if value is None:
        return []
    if isinstance(value, list):
        return value
    return list(value) if isinstance(value, tuple) else value


def _as_dict(value):
    return value if isinstance(value, dict) else {}


def _as_non_negative_int(value, default: int) -> int:
    if value in (None, ""):
        return default
    try:
        return max(0, int(value))
    except (TypeError, ValueError):
        return default


class PublicEngineDB:
    def __init__(self, database_url: Optional[str] = None):
        self.database_url = _normalize_database_url(database_url or os.getenv("DATABASE_URL", ""))

    @property
    def configured(self) -> bool:
        return bool(self.database_url) and psycopg2 is not None

    def connect(self):
        if not self.database_url:
            raise RuntimeError("DATABASE_URL is empty")
        if psycopg2 is None:
            raise RuntimeError("psycopg2 is not installed")
        return psycopg2.connect(self.database_url, connect_timeout=5)

    def ping(self) -> tuple[bool, str]:
        try:
            with self.connect() as conn, conn.cursor() as cur:
                cur.execute("SELECT 1")
                cur.fetchone()
            return True, "PostgreSQL reachable"
        except Exception as exc:
            return False, str(exc)[:500]

    def _fetchone(self, query: str, params=()):
        with self.connect() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(query, params)
            return cur.fetchone()

    def _fetchall(self, query: str, params=()):
        with self.connect() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(query, params)
            return list(cur.fetchall())

    def _execute_one(self, query: str, params=()):
        with self.connect() as conn, conn.cursor(cursor_factory=RealDictCursor) as cur:
            cur.execute(query, params)
            row = cur.fetchone()
            conn.commit()
            return row

    def _execute(self, query: str, params=()) -> None:
        with self.connect() as conn, conn.cursor() as cur:
            cur.execute(query, params)
            conn.commit()

    def client_from_row(self, row) -> Optional[dict]:
        if not row:
            return None
        return {
            "id": row.get("id"),
            "client_uid": row.get("client_uid"),
            "name": row.get("name"),
            "status": row.get("status"),
            "scopes": _as_list(row.get("scopes")),
            "allowed_actors": _as_list(row.get("allowed_actors")),
            "rate_limit_per_minute": row.get("rate_limit_per_minute"),
            "max_jobs_per_hour": row.get("max_jobs_per_hour"),
            "max_concurrent_jobs": row.get("max_concurrent_jobs"),
            "priority_weight": row.get("priority_weight"),
            "metadata": _as_dict(row.get("metadata")),
            "created_by": row.get("created_by"),
            "created_at": row.get("created_at").isoformat() if row.get("created_at") else None,
            "updated_at": row.get("updated_at").isoformat() if row.get("updated_at") else None,
            "last_used_at": row.get("last_used_at").isoformat() if row.get("last_used_at") else None,
            "disabled_at": row.get("disabled_at").isoformat() if row.get("disabled_at") else None,
        }

    def list_clients(self) -> list[dict]:
        rows = self._fetchall("SELECT * FROM facebook_api_clients WHERE status <> 'deleted' ORDER BY created_at DESC")
        return [self.client_from_row(row) for row in rows]

    def get_client(self, client_uid: str) -> Optional[dict]:
        return self.client_from_row(
            self._fetchone("SELECT * FROM facebook_api_clients WHERE client_uid = %s", (client_uid,))
        )

    def create_client(self, data: dict, default_actors: list[str]) -> dict:
        client_uid = data.get("client_uid") or ("fb_cli_" + uuid.uuid4().hex[:16])
        row = self._execute_one(
            """
            INSERT INTO facebook_api_clients
              (client_uid, name, status, scopes, allowed_actors, rate_limit_per_minute,
               max_jobs_per_hour, max_concurrent_jobs, priority_weight, metadata, created_by)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s)
            RETURNING *
            """,
            (
                client_uid,
                data["name"],
                data.get("status", "active"),
                Json(data.get("scopes", ["actors:run", "jobs:read", "results:read", "webhooks:receive"])),
                Json(data.get("allowed_actors", default_actors)),
                _as_non_negative_int(data.get("rate_limit_per_minute"), 30),
                _as_non_negative_int(data.get("max_jobs_per_hour"), 0),
                _as_non_negative_int(data.get("max_concurrent_jobs"), 1),
                int(data.get("priority_weight", 1)),
                Json(data.get("metadata", {})),
                data.get("created_by", "facebook-engine"),
            ),
        )
        return self.client_from_row(row)

    def update_client(self, client_uid: str, data: dict) -> Optional[dict]:
        current = self.get_client(client_uid)
        if not current:
            return None
        merged = {**current, **data}
        row = self._execute_one(
            """
            UPDATE facebook_api_clients
            SET name=%s, status=%s, scopes=%s, allowed_actors=%s, rate_limit_per_minute=%s,
                max_jobs_per_hour=%s, max_concurrent_jobs=%s, metadata=%s
            WHERE client_uid=%s
            RETURNING *
            """,
            (
                merged["name"],
                merged["status"],
                Json(merged.get("scopes", [])),
                Json(merged.get("allowed_actors", [])),
                _as_non_negative_int(merged.get("rate_limit_per_minute"), 0),
                _as_non_negative_int(merged.get("max_jobs_per_hour"), 0),
                _as_non_negative_int(merged.get("max_concurrent_jobs"), 0),
                Json(merged.get("metadata", {})),
                client_uid,
            ),
        )
        return self.client_from_row(row)

    def set_client_status(self, client_uid: str, status: str) -> Optional[dict]:
        row = self._execute_one(
            "UPDATE facebook_api_clients SET status=%s, disabled_at=CASE WHEN %s='disabled' THEN NOW() ELSE disabled_at END WHERE client_uid=%s RETURNING *",
            (status, status, client_uid),
        )
        return self.client_from_row(row)

    def delete_client(self, client_uid: str) -> bool:
        row = self._execute_one(
            "UPDATE facebook_api_clients SET status='deleted', disabled_at=NOW() WHERE client_uid=%s RETURNING id",
            (client_uid,),
        )
        return bool(row)

    def create_api_key(self, client_uid: str, api_key: str, api_hash: str, data: dict) -> Optional[dict]:
        client = self.get_client(client_uid)
        if not client:
            return None
        row = self._execute_one(
            """
            INSERT INTO facebook_api_keys
              (client_id, api_key_prefix, api_key_hash, status, scopes_override, expires_at)
            VALUES (%s,%s,%s,'active',%s,%s)
            RETURNING *
            """,
            (
                client["id"],
                api_key[:16],
                api_hash,
                Json(data.get("scopes_override")) if data.get("scopes_override") is not None else None,
                data.get("expires_at"),
            ),
        )
        return {
            "key_uid": row["key_uid"],
            "client_uid": client_uid,
            "api_key_prefix": row["api_key_prefix"],
            "api_key_hash": row["api_key_hash"],
            "status": row["status"],
            "scopes_override": row["scopes_override"],
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
            "last_used_at": row["last_used_at"].isoformat() if row.get("last_used_at") else None,
            "revoked_at": row["revoked_at"].isoformat() if row.get("revoked_at") else None,
            "expires_at": row["expires_at"].isoformat() if row.get("expires_at") else None,
        }

    def list_api_keys(self, client_uid: str) -> list[dict]:
        rows = self._fetchall(
            """
            SELECT k.*, c.client_uid
            FROM facebook_api_keys k
            JOIN facebook_api_clients c ON c.id = k.client_id
            WHERE c.client_uid = %s
            ORDER BY k.created_at DESC
            """,
            (client_uid,),
        )
        return [
            {
                "key_uid": row["key_uid"],
                "client_uid": row["client_uid"],
                "api_key_prefix": row["api_key_prefix"],
                "status": row["status"],
                "scopes_override": row["scopes_override"],
                "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
                "last_used_at": row["last_used_at"].isoformat() if row.get("last_used_at") else None,
                "revoked_at": row["revoked_at"].isoformat() if row.get("revoked_at") else None,
                "expires_at": row["expires_at"].isoformat() if row.get("expires_at") else None,
            }
            for row in rows
        ]

    def revoke_api_key(self, key_uid: str) -> bool:
        row = self._execute_one(
            "UPDATE facebook_api_keys SET status='revoked', revoked_at=NOW() WHERE key_uid=%s RETURNING key_uid",
            (key_uid,),
        )
        return bool(row)

    def auth_api_key(self, api_hash: str, required_scope: str) -> tuple[Optional[dict], Optional[dict], Optional[str]]:
        row = self._execute_one(
            """
            UPDATE facebook_api_keys k
            SET last_used_at = NOW()
            FROM facebook_api_clients c
            WHERE k.client_id = c.id
              AND k.api_key_hash = %s
              AND k.status = 'active'
              AND (k.expires_at IS NULL OR k.expires_at > NOW())
            RETURNING k.*, c.client_uid, c.name AS client_name, c.status AS client_status, c.scopes,
                      c.allowed_actors, c.rate_limit_per_minute, c.max_jobs_per_hour,
                      c.max_concurrent_jobs, c.priority_weight, c.metadata
            """,
            (api_hash,),
        )
        if not row:
            return None, None, "invalid_api_key"
        if row["client_status"] != "active":
            return None, None, "client_inactive"
        scopes = row["scopes_override"] or row["scopes"] or []
        normalized_scopes = {str(scope).strip().lower() for scope in scopes}
        if required_scope.lower() not in normalized_scopes:
            return None, None, "scope_denied"
        self._execute("UPDATE facebook_api_clients SET last_used_at=NOW() WHERE client_uid=%s", (row["client_uid"],))
        client = {
            "id": row["client_id"],
            "client_uid": row["client_uid"],
            "name": row["client_name"],
            "status": row["client_status"],
            "scopes": _as_list(row["scopes"]),
            "allowed_actors": _as_list(row["allowed_actors"]),
            "rate_limit_per_minute": row["rate_limit_per_minute"],
            "max_jobs_per_hour": row["max_jobs_per_hour"],
            "max_concurrent_jobs": row["max_concurrent_jobs"],
            "priority_weight": row["priority_weight"],
            "metadata": _as_dict(row["metadata"]),
        }
        key = {
            "key_uid": row["key_uid"],
            "client_uid": row["client_uid"],
            "api_key_prefix": row["api_key_prefix"],
            "status": row["status"],
            "scopes_override": row["scopes_override"],
        }
        return client, key, None

    def actor_from_row(self, row) -> dict:
        schema = _as_dict(row.get("param_schema"))
        limits = _as_dict(row.get("limits"))
        required = schema.get("required", [])
        properties = _as_dict(schema.get("properties"))
        optional = [key for key in properties.keys() if key not in required]
        actor = row["actor"]
        return {
            "actor": actor,
            "actor_id": actor,
            "id": actor,
            "name": actor,
            "display_name": actor.replace("_", " ").title(),
            "description": row.get("description"),
            "status": row.get("status"),
            "category": "heavy" if "heavy" in (row.get("queue_name") or "") else "public",
            "queue_name": row.get("queue_name"),
            "required": required,
            "required_params": required,
            "optional": optional,
            "optional_params": optional,
            "default_fields": _as_list(row.get("default_fields")),
            "param_schema": schema,
            "limits": limits,
            "min_gap_seconds": limits.get("min_gap_seconds", 0),
            "max_concurrent": limits.get("max_concurrent", 1),
            "cache_ttl_seconds": row.get("cache_ttl_seconds", 0),
        }

    def list_actors(self, allowed_actors: Optional[set[str]] = None) -> list[dict]:
        rows = self._fetchall("SELECT * FROM facebook_actor_configs WHERE status='enabled' ORDER BY id ASC")
        actors = [self.actor_from_row(row) for row in rows]
        if allowed_actors is not None:
            actors = [actor for actor in actors if actor["actor"] in allowed_actors]
        return actors

    def job_from_row(self, row) -> Optional[dict]:
        if not row:
            return None
        return {
            "id": row.get("id"),
            "job_id": row.get("job_uid"),
            "job_uid": row.get("job_uid"),
            "client_id": row.get("client_id"),
            "client_uid": row.get("client_uid"),
            "actor": row.get("actor"),
            "mode": row.get("mode"),
            "status": row.get("status"),
            "queue_name": row.get("queue_name"),
            "priority": row.get("priority"),
            "params": _as_dict(row.get("params")),
            "requested_fields": _as_list(row.get("requested_fields")),
            "webhook_endpoint_id": row.get("endpoint_uid"),
            "progress_current": row.get("progress_current"),
            "progress_total": row.get("progress_total"),
            "progress_percentage": row.get("progress_percentage"),
            "progress_message": row.get("progress_message"),
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
            "started_at": row["started_at"].isoformat() if row.get("started_at") else None,
            "finished_at": row["finished_at"].isoformat() if row.get("finished_at") else None,
            "error_code": row.get("error_code"),
            "error_message": row.get("error_message"),
        }

    def create_job(self, client: dict, data: dict, actor_config: dict) -> dict:
        client_id = client["id"]
        endpoint_id = None
        endpoint_uid = data.get("webhook_endpoint_id")
        if endpoint_uid:
            endpoint = self._fetchone(
                """
                SELECT we.id
                FROM facebook_webhook_endpoints we
                JOIN facebook_api_clients c ON c.id=we.client_id
                WHERE we.endpoint_uid=%s AND c.client_uid=%s
                """,
                (endpoint_uid, client["client_uid"]),
            )
            endpoint_id = endpoint["id"] if endpoint else None
        row = self._execute_one(
            """
            INSERT INTO facebook_scrape_jobs
              (client_id, webhook_endpoint_id, actor, mode, status, queue_name, params, requested_fields, progress_message)
            VALUES (%s,%s,%s,%s,'queued',%s,%s,%s,'Job queued')
            RETURNING *
            """,
            (
                client_id,
                endpoint_id,
                data["actor"],
                data.get("mode", "async"),
                actor_config.get("queue_name"),
                Json(data.get("params") or {}),
                Json(data.get("requested_fields") or data.get("fields") or actor_config.get("default_fields", [])),
            ),
        )
        return self.get_job(row["job_uid"])

    def list_jobs(self, client_uid: Optional[str] = None) -> list[dict]:
        if client_uid:
            rows = self._fetchall(
                """
                SELECT j.*, c.client_uid, we.endpoint_uid
                FROM facebook_scrape_jobs j
                JOIN facebook_api_clients c ON c.id=j.client_id
                LEFT JOIN facebook_webhook_endpoints we ON we.id=j.webhook_endpoint_id
                WHERE c.client_uid=%s
                ORDER BY j.created_at DESC
                """,
                (client_uid,),
            )
        else:
            rows = self._fetchall(
                """
                SELECT j.*, c.client_uid, we.endpoint_uid
                FROM facebook_scrape_jobs j
                JOIN facebook_api_clients c ON c.id=j.client_id
                LEFT JOIN facebook_webhook_endpoints we ON we.id=j.webhook_endpoint_id
                ORDER BY j.created_at DESC
                """
            )
        return [self.job_from_row(row) for row in rows]

    def get_job(self, job_uid: str) -> Optional[dict]:
        return self.job_from_row(
            self._fetchone(
                """
                SELECT j.*, c.client_uid, we.endpoint_uid
                FROM facebook_scrape_jobs j
                JOIN facebook_api_clients c ON c.id=j.client_id
                LEFT JOIN facebook_webhook_endpoints we ON we.id=j.webhook_endpoint_id
                WHERE j.job_uid=%s
                """,
                (job_uid,),
            )
        )

    def claim_queued_job(self, job_uid: str, worker_id: str) -> Optional[dict]:
        row = self._execute_one(
            """
            WITH claimed AS (
              UPDATE facebook_scrape_jobs
              SET status='running', locked_by=%s, locked_at=NOW(), started_at=NOW(),
                  progress_total=1, progress_percentage=10,
                  progress_message='Worker started job'
              WHERE job_uid=%s AND status='queued'
              RETURNING *
            )
            SELECT claimed.*, c.client_uid, we.endpoint_uid
            FROM claimed
            JOIN facebook_api_clients c ON c.id=claimed.client_id
            LEFT JOIN facebook_webhook_endpoints we ON we.id=claimed.webhook_endpoint_id
            """,
            (worker_id, job_uid),
        )
        return self.job_from_row(row)

    def cancel_queued_job(self, job_uid: str, client_uid: str) -> Optional[dict]:
        row = self._execute_one(
            """
            WITH cancelled AS (
              UPDATE facebook_scrape_jobs AS j
              SET status='cancelled', finished_at=NOW(), progress_message='Job cancelled'
              FROM facebook_api_clients AS owner
              WHERE j.client_id=owner.id
                AND j.job_uid=%s
                AND owner.client_uid=%s
                AND j.status='queued'
              RETURNING j.*
            )
            SELECT cancelled.*, c.client_uid, we.endpoint_uid
            FROM cancelled
            JOIN facebook_api_clients c ON c.id=cancelled.client_id
            LEFT JOIN facebook_webhook_endpoints we ON we.id=cancelled.webhook_endpoint_id
            """,
            (job_uid, client_uid),
        )
        return self.job_from_row(row)

    def update_job_status(self, job_uid: str, **fields) -> Optional[dict]:
        allowed = {
            "status", "locked_by", "locked_at", "started_at", "finished_at",
            "progress_current", "progress_total", "progress_percentage",
            "progress_message", "error_code", "error_message", "error_detail",
        }
        assignments = []
        params = []
        for key, value in fields.items():
            if key not in allowed:
                continue
            assignments.append(f"{key}=%s")
            params.append(Json(value) if key == "error_detail" else value)
        if not assignments:
            return self.get_job(job_uid)
        params.append(job_uid)
        self._execute(f"UPDATE facebook_scrape_jobs SET {', '.join(assignments)} WHERE job_uid=%s", tuple(params))
        return self.get_job(job_uid)

    def save_result(self, job: dict, actor_result: dict) -> dict:
        row = self._execute_one(
            """
            INSERT INTO facebook_scrape_results
              (job_id, job_uid, client_id, actor, raw_result, mapped_result, summary, item_count)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s)
            ON CONFLICT (job_id) DO UPDATE SET
              raw_result=EXCLUDED.raw_result,
              mapped_result=EXCLUDED.mapped_result,
              summary=EXCLUDED.summary,
              item_count=EXCLUDED.item_count
            RETURNING *
            """,
            (
                job["id"],
                job["job_uid"],
                job["client_id"],
                job["actor"],
                Json(actor_result.get("raw_result")),
                Json(actor_result.get("mapped_result")),
                Json(actor_result.get("summary", {})),
                int(actor_result.get("item_count", 0)),
            ),
        )
        return {
            "result_uid": row["result_uid"],
            "job_id": row["job_uid"],
            "job_uid": row["job_uid"],
            "client_id": row["client_id"],
            "actor": row["actor"],
            "raw_result": row["raw_result"],
            "mapped_result": row["mapped_result"],
            "summary": row["summary"],
            "item_count": row["item_count"],
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        }

    def get_result(self, job_uid: str, client_uid: Optional[str] = None) -> Optional[dict]:
        params = [job_uid]
        client_filter = ""
        if client_uid:
            client_filter = "AND c.client_uid=%s"
            params.append(client_uid)
        row = self._fetchone(
            f"""
            SELECT r.*, c.client_uid
            FROM facebook_scrape_results r
            JOIN facebook_api_clients c ON c.id=r.client_id
            WHERE r.job_uid=%s {client_filter}
            """,
            tuple(params),
        )
        if not row:
            return None
        return {
            "result_uid": row["result_uid"],
            "job_id": row["job_uid"],
            "job_uid": row["job_uid"],
            "client_uid": row["client_uid"],
            "actor": row["actor"],
            "raw_result": row["raw_result"],
            "mapped_result": row["mapped_result"],
            "summary": row["summary"],
            "item_count": row["item_count"],
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        }

    def create_job_event(self, job: dict, event_type: str, message: str = "", payload: Optional[dict] = None) -> None:
        self._execute(
            """
            INSERT INTO facebook_job_events (job_id, job_uid, client_id, event_type, message, payload)
            VALUES (%s,%s,%s,%s,%s,%s)
            """,
            (job["id"], job["job_uid"], job["client_id"], event_type, message, Json(payload or {})),
        )

    def webhook_endpoint_from_row(self, row) -> Optional[dict]:
        if not row:
            return None
        secret = row.get("secret_encrypted") or ""
        return {
            "id": row.get("id"),
            "endpoint_uid": row.get("endpoint_uid"),
            "client_uid": row.get("client_uid"),
            "url": row.get("url"),
            "callback_url": row.get("url"),
            "secret": secret,
            "secret_prefix": secret[:18] if secret else None,
            "status": row.get("status"),
            "is_default": row.get("is_default"),
            "verify_challenge": row.get("verify_challenge"),
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
            "verified_at": row["verified_at"].isoformat() if row.get("verified_at") else None,
        }

    def create_webhook_endpoint(self, client_uid: str, url: str, secret: str, data: dict) -> Optional[dict]:
        client = self.get_client(client_uid)
        if not client:
            return None
        row = self._execute_one(
            """
            INSERT INTO facebook_webhook_endpoints
              (client_id, url, secret_encrypted, status, is_default)
            VALUES (%s,%s,%s,'unverified',%s)
            ON CONFLICT (client_id, url) DO UPDATE SET
              secret_encrypted=EXCLUDED.secret_encrypted,
              is_default=EXCLUDED.is_default,
              status='unverified',
              verified_at=NULL
            RETURNING *
            """,
            (client["id"], url, secret, bool(data.get("is_default", False))),
        )
        row["client_uid"] = client_uid
        return self.webhook_endpoint_from_row(row)

    def list_webhook_endpoints(self, client_uid: str) -> list[dict]:
        rows = self._fetchall(
            """
            SELECT we.*, c.client_uid
            FROM facebook_webhook_endpoints we
            JOIN facebook_api_clients c ON c.id=we.client_id
            WHERE c.client_uid=%s
            ORDER BY we.created_at DESC
            """,
            (client_uid,),
        )
        return [self.webhook_endpoint_from_row(row) for row in rows]

    def get_webhook_endpoint(self, endpoint_uid: str) -> Optional[dict]:
        return self.webhook_endpoint_from_row(
            self._fetchone(
                """
                SELECT we.*, c.client_uid
                FROM facebook_webhook_endpoints we
                JOIN facebook_api_clients c ON c.id=we.client_id
                WHERE we.endpoint_uid=%s
                """,
                (endpoint_uid,),
            )
        )

    def verify_webhook_endpoint(self, endpoint_uid: str, challenge: str) -> Optional[dict]:
        row = self._execute_one(
            """
            UPDATE facebook_webhook_endpoints
            SET status='verified', verified_at=NOW(), verify_challenge=%s
            WHERE endpoint_uid=%s
            RETURNING *
            """,
            (challenge, endpoint_uid),
        )
        if row:
            client = self._fetchone("SELECT client_uid FROM facebook_api_clients WHERE id=%s", (row["client_id"],))
            row["client_uid"] = client["client_uid"] if client else None
        return self.webhook_endpoint_from_row(row)

    def delete_webhook_endpoint(self, endpoint_uid: str) -> bool:
        row = self._execute_one("DELETE FROM facebook_webhook_endpoints WHERE endpoint_uid=%s RETURNING endpoint_uid", (endpoint_uid,))
        return bool(row)

    def create_delivery_for_job(self, job: dict, event: str, payload: dict, signature: Optional[str]) -> Optional[str]:
        endpoint_uid = job.get("webhook_endpoint_id")
        if not endpoint_uid:
            return None
        endpoint = self.get_webhook_endpoint(endpoint_uid)
        if not endpoint or endpoint.get("status") != "verified":
            return None
        row = self._execute_one(
            """
            INSERT INTO facebook_webhook_deliveries
              (client_id, job_id, job_uid, webhook_endpoint_id, event, callback_url, payload, signature,
               status, max_attempts, next_retry_at)
            VALUES (%s,%s,%s,%s,%s,%s,%s,%s,'pending',%s,NOW())
            RETURNING delivery_uid
            """,
            (
                job["client_id"],
                job["id"],
                job["job_uid"],
                endpoint["id"],
                event,
                endpoint["callback_url"],
                Json(payload),
                signature,
                int(os.getenv("FACEBOOK_MAX_WEBHOOK_ATTEMPTS", "5")),
            ),
        )
        return row["delivery_uid"] if row else None

    def delivery_from_row(self, row) -> Optional[dict]:
        if not row:
            return None
        return {
            "id": row.get("id"),
            "delivery_uid": row.get("delivery_uid"),
            "client_id": row.get("client_id"),
            "client_uid": row.get("client_uid"),
            "job_id": row.get("job_id"),
            "job_uid": row.get("job_uid"),
            "webhook_endpoint_id": row.get("endpoint_uid"),
            "event": row.get("event"),
            "callback_url": row.get("callback_url"),
            "payload": _as_dict(row.get("payload")),
            "signature": row.get("signature"),
            "status": row.get("status"),
            "response_status": row.get("response_status"),
            "response_body": row.get("response_body"),
            "attempt_count": row.get("attempt_count"),
            "max_attempts": row.get("max_attempts"),
            "next_retry_at": row["next_retry_at"].isoformat() if row.get("next_retry_at") else None,
            "last_attempt_at": row["last_attempt_at"].isoformat() if row.get("last_attempt_at") else None,
            "delivered_at": row["delivered_at"].isoformat() if row.get("delivered_at") else None,
            "error_message": row.get("error_message"),
            "created_at": row["created_at"].isoformat() if row.get("created_at") else None,
        }

    def get_delivery(self, delivery_uid: str) -> Optional[dict]:
        return self.delivery_from_row(
            self._fetchone(
                """
                SELECT d.*, c.client_uid, we.endpoint_uid
                FROM facebook_webhook_deliveries d
                JOIN facebook_api_clients c ON c.id=d.client_id
                LEFT JOIN facebook_webhook_endpoints we ON we.id=d.webhook_endpoint_id
                WHERE d.delivery_uid=%s
                """,
                (delivery_uid,),
            )
        )

    def list_deliveries(self) -> list[dict]:
        rows = self._fetchall(
            """
            SELECT d.*, c.client_uid, we.endpoint_uid
            FROM facebook_webhook_deliveries d
            JOIN facebook_api_clients c ON c.id=d.client_id
            LEFT JOIN facebook_webhook_endpoints we ON we.id=d.webhook_endpoint_id
            ORDER BY d.created_at DESC
            """
        )
        return [self.delivery_from_row(row) for row in rows]

    def mark_delivery_delivering(self, delivery_uid: str) -> Optional[dict]:
        row = self._execute_one(
            """
            UPDATE facebook_webhook_deliveries
            SET status='delivering', attempt_count=attempt_count+1, last_attempt_at=NOW()
            WHERE delivery_uid=%s
            RETURNING *
            """,
            (delivery_uid,),
        )
        if row:
            client = self._fetchone("SELECT client_uid FROM facebook_api_clients WHERE id=%s", (row["client_id"],))
            row["client_uid"] = client["client_uid"] if client else None
        return self.delivery_from_row(row)

    def finish_delivery(self, delivery_uid: str, success: bool, response_status: int, response_body: str, error_message: str = "") -> Optional[dict]:
        delivery = self.get_delivery(delivery_uid)
        if not delivery:
            return None
        attempt = int(delivery.get("attempt_count") or 0)
        max_attempts = int(delivery.get("max_attempts") or 5)
        if success:
            status = "delivered"
            next_retry = None
            delivered_at = datetime.now(timezone.utc)
            error_message = None
        else:
            status = "failed" if attempt >= max_attempts else "retrying"
            base = int(os.getenv("FACEBOOK_WEBHOOK_RETRY_BASE_SECONDS", "30"))
            max_delay = int(os.getenv("FACEBOOK_WEBHOOK_RETRY_MAX_SECONDS", "900"))
            delay = min(max_delay, base * (2 ** max(0, attempt - 1)))
            next_retry = datetime.now(timezone.utc) + timedelta(seconds=delay)
            delivered_at = None
        row = self._execute_one(
            """
            UPDATE facebook_webhook_deliveries
            SET status=%s, response_status=%s, response_body=%s, error_message=%s,
                next_retry_at=%s, delivered_at=%s
            WHERE delivery_uid=%s
            RETURNING *
            """,
            (status, response_status or None, response_body[:4000], error_message, next_retry, delivered_at, delivery_uid),
        )
        if row:
            client = self._fetchone("SELECT client_uid FROM facebook_api_clients WHERE id=%s", (row["client_id"],))
            row["client_uid"] = client["client_uid"] if client else None
        return self.delivery_from_row(row)

    def due_deliveries(self, limit: int = 25) -> list[dict]:
        rows = self._fetchall(
            """
            SELECT d.*, c.client_uid, we.endpoint_uid
            FROM facebook_webhook_deliveries d
            JOIN facebook_api_clients c ON c.id=d.client_id
            LEFT JOIN facebook_webhook_endpoints we ON we.id=d.webhook_endpoint_id
            WHERE d.status IN ('pending','retrying')
              AND (d.next_retry_at IS NULL OR d.next_retry_at <= NOW())
            ORDER BY d.created_at ASC
            LIMIT %s
            """,
            (limit,),
        )
        return [self.delivery_from_row(row) for row in rows]

    def job_counts(self) -> dict:
        rows = self._fetchall("SELECT queue_name, status, COUNT(*)::int AS count FROM facebook_scrape_jobs GROUP BY queue_name, status")
        counts = {}
        for row in rows:
            queue_name = row["queue_name"]
            counts.setdefault(queue_name, {})
            counts[queue_name][row["status"]] = row["count"]
        return counts

    def delivery_counts(self) -> dict:
        rows = self._fetchall("SELECT status, COUNT(*)::int AS count FROM facebook_webhook_deliveries GROUP BY status")
        return {row["status"]: row["count"] for row in rows}

    def maintenance_tick(self) -> dict:
        stale_seconds = int(os.getenv("FACEBOOK_STALE_RUNNING_JOB_TIMEOUT_SECONDS", "900"))
        self._execute(
            """
            UPDATE facebook_scrape_jobs
            SET status='failed', finished_at=NOW(), error_code='stale_running_job',
                error_message='Marked failed by maintenance tick'
            WHERE status='running' AND started_at < NOW() - (%s || ' seconds')::interval
            """,
            (stale_seconds,),
        )
        due = self.due_deliveries()
        return {"due_deliveries": [delivery["delivery_uid"] for delivery in due], "due_count": len(due)}
