import os
from copy import deepcopy

from flask import Response, jsonify, request


def _schema_ref(name: str) -> dict:
    return {"$ref": f"#/components/schemas/{name}"}


def _json_body(schema: dict, required: bool = True, description: str = "JSON request body") -> dict:
    return {
        "required": required,
        "description": description,
        "content": {
            "application/json": {
                "schema": schema,
            }
        },
    }


def _json_response(description: str, schema: dict | None = None, example: dict | None = None) -> dict:
    content = {
        "application/json": {
            "schema": schema or _schema_ref("ApiEnvelope"),
        }
    }
    if example is not None:
        content["application/json"]["example"] = example
    return {"description": description, "content": content}


def _param(name: str, location: str, description: str, schema_type: str = "string", required: bool | None = None, default=None) -> dict:
    data = {
        "name": name,
        "in": location,
        "description": description,
        "schema": {"type": schema_type},
    }
    if required is None:
        required = location == "path"
    data["required"] = required
    if default is not None:
        data["schema"]["default"] = default
    return data


def _op(
    tag: str,
    summary: str,
    description: str = "",
    request_body: dict | None = None,
    parameters: list[dict] | None = None,
    security: list[dict] | None = None,
    success_schema: dict | None = None,
    success_example: dict | None = None,
    extra_responses: dict | None = None,
) -> dict:
    operation = {
        "tags": [tag],
        "summary": summary,
        "description": description,
        "responses": {
            "200": _json_response("Success", success_schema, success_example),
            "400": _json_response("Validation error", _schema_ref("ErrorEnvelope")),
            "404": _json_response("Resource not found", _schema_ref("ErrorEnvelope")),
            "500": _json_response("Server error", _schema_ref("ErrorEnvelope")),
        },
    }
    if request_body:
        operation["requestBody"] = request_body
    if parameters:
        operation["parameters"] = parameters
    if security is not None:
        operation["security"] = security
    if extra_responses:
        operation["responses"].update(extra_responses)
    return operation


def _schemas() -> dict:
    generic_object = {
        "type": "object",
        "additionalProperties": True,
    }
    return {
        "ApiEnvelope": {
            "type": "object",
            "properties": {
                "success": {"type": "boolean", "example": True},
                "message": {"type": "string", "example": "Success"},
                "timestamp": {"type": "string", "format": "date-time"},
                "data": generic_object,
            },
        },
        "PublicEnvelope": {
            "type": "object",
            "properties": {
                "success": {"type": "boolean", "example": True},
                "message": {"type": "string", "example": "OK"},
                "data": generic_object,
                "error": {"nullable": True},
                "meta": {
                    "type": "object",
                    "properties": {
                        "request_id": {"type": "string", "example": "fb_req_abc123"},
                        "api_version": {"type": "string", "example": "v1"},
                    },
                },
            },
        },
        "ErrorEnvelope": {
            "type": "object",
            "properties": {
                "success": {"type": "boolean", "example": False},
                "message": {"type": "string", "example": "Validation error"},
                "timestamp": {"type": "string", "format": "date-time"},
                "error": generic_object,
            },
        },
        "LoginRequest": {
            "type": "object",
            "properties": {
                "timeout_minutes": {"type": "integer", "default": 5, "example": 5},
                "headless": {"type": "boolean", "default": False, "example": False},
            },
        },
        "ImportCookiesRequest": {
            "type": "object",
            "required": ["cookies"],
            "properties": {
                "username": {"type": "string", "example": "facebook_user"},
                "cookies": {
                    "type": "array",
                    "description": "Array cookie JSON dari Cookie-Editor.",
                    "items": {
                        "type": "object",
                        "additionalProperties": True,
                    },
                },
            },
        },
        "LogoutRequest": {
            "type": "object",
            "properties": {
                "hard_reset": {"type": "boolean", "default": False, "example": False},
            },
        },
        "ScrapePostRequest": {
            "type": "object",
            "required": ["url"],
            "properties": {
                "url": {"type": "string", "format": "uri", "example": "https://www.facebook.com/share/p/1BQ9tAdUz5/"},
                "max_comments": {"type": "integer", "default": 200, "example": 50},
                "include_replies": {"type": "boolean", "default": True, "example": True},
                "scrape_reactors": {"type": "boolean", "default": False, "example": False},
                "max_reactors": {"type": "integer", "default": 200, "example": 100},
                "all_comments": {"type": "boolean", "default": False, "example": False},
            },
        },
        "BatchPostsRequest": {
            "type": "object",
            "required": ["urls"],
            "properties": {
                "urls": {"type": "array", "items": {"type": "string", "format": "uri"}},
                "max_comments": {"type": "integer", "default": 200},
                "delay_between": {"type": "integer", "default": 30},
            },
        },
        "ScrapeProfileRequest": {
            "type": "object",
            "required": ["username"],
            "properties": {
                "username": {"type": "string", "example": "facebook"},
                "save_tracking": {"type": "boolean", "default": True},
            },
        },
        "BatchProfilesRequest": {
            "type": "object",
            "required": ["usernames"],
            "properties": {
                "usernames": {"type": "array", "items": {"type": "string"}, "example": ["facebook", "meta"]},
                "delay_between": {"type": "integer", "default": 30},
                "save_tracking": {"type": "boolean", "default": True},
            },
        },
        "JobQueued": {
            "type": "object",
            "properties": {
                "job_id": {"type": "string", "example": "post_20260703_120000_abc123"},
                "status": {"type": "string", "example": "queued"},
                "type": {"type": "string", "example": "post"},
                "target": {"type": "string"},
            },
        },
        "ManualTrackProfileRequest": {
            "type": "object",
            "properties": {
                "followers": {"type": "integer", "example": 12000},
                "following": {"type": "integer", "example": 100},
                "likes": {"type": "integer", "example": 5000},
                "posts": {"type": "integer", "example": 320},
                "is_page": {"type": "boolean", "example": True},
                "scraped_at": {"type": "string", "format": "date-time"},
            },
        },
        "MonitorKeywordRequest": {
            "type": "object",
            "required": ["keyword"],
            "properties": {
                "keyword": {"type": "string", "example": "openai"},
                "max_results": {"type": "integer", "default": 1000, "example": 50},
                "types": {"type": "array", "items": {"type": "string"}, "example": ["posts"]},
                "sort_by": {"type": "string", "default": "engagement", "example": "engagement"},
                "min_likes": {"type": "integer", "nullable": True},
                "min_comments": {"type": "integer", "nullable": True},
                "min_views": {"type": "integer", "nullable": True},
                "max_comments_per_post": {"type": "integer", "default": 0},
                "top_comments_count": {"type": "integer", "default": 10},
            },
        },
        "MonitorHashtagRequest": {
            "type": "object",
            "required": ["hashtag"],
            "properties": {
                "hashtag": {"type": "string", "example": "openai"},
                "max_results": {"type": "integer", "default": 1000, "example": 50},
                "sort_by": {"type": "string", "default": "engagement"},
                "min_likes": {"type": "integer", "nullable": True},
                "min_comments": {"type": "integer", "nullable": True},
                "min_views": {"type": "integer", "nullable": True},
                "max_comments_per_post": {"type": "integer", "default": 0},
                "top_comments_count": {"type": "integer", "default": 10},
            },
        },
        "MonitorTrendingRequest": {
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "example": ""},
                "max_results": {"type": "integer", "default": 1000, "example": 50},
                "types": {"type": "array", "items": {"type": "string"}, "example": ["posts", "videos"]},
                "sort_by": {"type": "string", "default": "engagement"},
                "min_likes": {"type": "integer", "nullable": True},
                "min_comments": {"type": "integer", "nullable": True},
                "min_views": {"type": "integer", "nullable": True},
                "max_comments_per_post": {"type": "integer", "default": 0},
                "top_comments_count": {"type": "integer", "default": 10},
            },
        },
        "DeepSearchKeywordRequest": {
            "type": "object",
            "required": ["keyword"],
            "properties": {
                "keyword": {"type": "string", "example": "openai"},
                "max_related": {"type": "integer", "default": 5},
                "max_per_query": {"type": "integer", "default": 200},
                "max_total": {"type": "integer", "default": 1000},
                "types": {"type": "array", "items": {"type": "string"}, "example": ["posts", "videos"]},
                "sort_by": {"type": "string", "default": "trending"},
                "fast_mode": {"type": "boolean", "default": False},
            },
        },
        "DeepSearchHashtagRequest": {
            "type": "object",
            "required": ["hashtag"],
            "properties": {
                "hashtag": {"type": "string", "example": "openai"},
                "max_related_hashtags": {"type": "integer", "default": 10},
                "max_per_query": {"type": "integer", "default": 300},
                "max_total": {"type": "integer", "default": 1000},
                "types": {"type": "array", "items": {"type": "string"}, "example": ["posts", "videos"]},
                "sort_by": {"type": "string", "default": "trending"},
                "fast_mode": {"type": "boolean", "default": False},
            },
        },
        "DeepSearchTrendingRequest": {
            "type": "object",
            "properties": {
                "keyword": {"type": "string", "example": ""},
                "query": {"type": "string", "example": ""},
                "max_total": {"type": "integer", "default": 1000},
                "types": {"type": "array", "items": {"type": "string"}, "example": ["posts", "videos", "groups", "pages"]},
                "sort_by": {"type": "string", "default": "trending"},
                "fast_mode": {"type": "boolean", "default": False},
            },
        },
        "AdminClientCreateRequest": {
            "type": "object",
            "required": ["name"],
            "properties": {
                "client_uid": {"type": "string", "example": "fb_cli_postman_dev"},
                "name": {"type": "string", "example": "Postman Client"},
                "status": {"type": "string", "default": "active"},
                "scopes": {"type": "array", "items": {"type": "string"}, "example": ["actors:run", "jobs:read", "results:read"]},
                "allowed_actors": {"type": "array", "items": {"type": "string"}, "example": ["post_detail", "keyword_search"]},
                "rate_limit_per_minute": {"type": "integer", "default": 30},
                "max_jobs_per_hour": {"type": "integer", "default": 10},
                "max_concurrent_jobs": {"type": "integer", "default": 1},
                "metadata": generic_object,
            },
        },
        "CredentialCreateRequest": {
            "type": "object",
            "properties": {
                "scopes_override": {"type": "array", "items": {"type": "string"}, "nullable": True},
                "expires_at": {"type": "string", "format": "date-time", "nullable": True},
            },
        },
        "WebhookEndpointRequest": {
            "type": "object",
            "required": ["callback_url"],
            "properties": {
                "url": {"type": "string", "format": "uri", "example": "https://example.com/fb-webhook"},
                "callback_url": {"type": "string", "format": "uri", "example": "https://example.com/fb-webhook"},
                "is_default": {"type": "boolean", "default": False},
            },
        },
        "ActorRunRequest": {
            "type": "object",
            "required": ["actor", "params"],
            "properties": {
                "actor": {
                    "type": "string",
                    "example": "post_detail",
                    "enum": [
                        "post_detail",
                        "post_comments",
                        "post_reactors",
                        "profile_detail",
                        "keyword_search",
                        "hashtag_search",
                        "trending_search",
                        "deep_keyword_search",
                        "deep_hashtag_search",
                        "batch_posts",
                        "batch_profiles",
                    ],
                },
                "mode": {"type": "string", "default": "async", "enum": ["async"]},
                "params": {
                    "type": "object",
                    "additionalProperties": True,
                    "example": {
                        "url": "https://www.facebook.com/share/p/1BQ9tAdUz5/",
                        "max_comments": 50,
                        "include_replies": True,
                    },
                },
                "fields": {
                    "type": "array",
                    "items": {"type": "string"},
                    "example": ["post_id", "url", "caption", "stats.like_count", "comments"],
                },
                "webhook_endpoint_id": {"type": "string", "nullable": True},
            },
        },
    }


def build_openapi_spec(public_url: str) -> dict:
    public_envelope = _schema_ref("PublicEnvelope")
    api_envelope = _schema_ref("ApiEnvelope")
    bearer_security = [{"BearerAuth": []}]

    paths = {
        "/api/v1/health": {
            "get": _op("System", "Health check", "Cek status backend, folder output, dan service runtime.", success_schema=api_envelope)
        },
        "/api/v1/dashboard": {
            "get": _op("System", "Dashboard summary", "Ambil ringkasan session, job, post terakhir, profile tracking, dan statistik dashboard.", success_schema=api_envelope)
        },
        "/api/v1/auth/login": {
            "post": _op("Auth", "Open browser login", "Buka browser untuk login Facebook manual.", _json_body(_schema_ref("LoginRequest")), success_schema=api_envelope)
        },
        "/api/v1/auth/status": {
            "get": _op("Auth", "Login/session status", "Cek apakah session Facebook valid dan apakah browser login sedang berjalan.", success_schema=api_envelope)
        },
        "/api/v1/auth/session-info": {
            "get": _op("Auth", "Session detail", "Ambil detail session/cookie yang tersimpan.", success_schema=api_envelope)
        },
        "/api/v1/auth/import-cookies": {
            "post": _op("Auth", "Import Cookie-Editor JSON", "Import cookies mentah dari Cookie-Editor untuk session scraping.", _json_body(_schema_ref("ImportCookiesRequest")), success_schema=api_envelope)
        },
        "/api/v1/auth/logout": {
            "post": _op("Auth", "Logout/reset session", "Hapus session. Gunakan hard_reset untuk reset profile Chrome juga.", _json_body(_schema_ref("LogoutRequest"), required=False), success_schema=api_envelope)
        },
        "/api/v1/scrape/post": {
            "post": _op("Scraping", "Scrape single Facebook post", "Queue job scraping post, komentar, replies, stats like/comment/share/view, dan optional reactors.", _json_body(_schema_ref("ScrapePostRequest")), success_schema=api_envelope)
        },
        "/api/v1/scrape/posts/batch": {
            "post": _op("Scraping", "Scrape batch posts", "Queue job scraping beberapa URL post secara berurutan.", _json_body(_schema_ref("BatchPostsRequest")), success_schema=api_envelope)
        },
        "/api/v1/scrape/profile": {
            "post": _op("Scraping", "Scrape single profile/page", "Queue job scraping profile Facebook dari username atau URL profile/page.", _json_body(_schema_ref("ScrapeProfileRequest")), success_schema=api_envelope)
        },
        "/api/v1/scrape/profiles/batch": {
            "post": _op("Scraping", "Scrape batch profiles", "Queue job scraping banyak profile/page.", _json_body(_schema_ref("BatchProfilesRequest")), success_schema=api_envelope)
        },
        "/api/v1/scrape/job/{job_id}": {
            "get": _op("Scraping", "Get legacy scrape job", "Cek status/result job scraping legacy.", parameters=[_param("job_id", "path", "ID job scraping")], success_schema=api_envelope)
        },
        "/api/v1/scrape/last-result": {
            "get": _op("Scraping", "Get last saved result", "Ambil file result terakhir dari post/profile.", parameters=[_param("type", "query", "post atau profile", required=False, default="profile")], success_schema=api_envelope)
        },
        "/api/v1/profiles": {
            "get": _op("Profile Tracking", "List tracked profiles", "Daftar profile/page yang sudah tersimpan di growth tracking.", success_schema=api_envelope)
        },
        "/api/v1/profiles/{username}": {
            "get": _op("Profile Tracking", "Get tracked profile", "Ambil snapshot tracking terbaru untuk username.", parameters=[_param("username", "path", "Username profile/page")], success_schema=api_envelope)
        },
        "/api/v1/profiles/{username}/history": {
            "get": _op("Profile Tracking", "Get profile history", "Ambil histori snapshot profile.", parameters=[_param("username", "path", "Username profile/page"), _param("limit", "query", "Jumlah snapshot dikembalikan", "integer", False, 50)], success_schema=api_envelope)
        },
        "/api/v1/profiles/{username}/growth": {
            "get": _op("Profile Tracking", "Get growth analysis", "Hitung pertumbuhan followers/likes/posts dalam periode tertentu.", parameters=[_param("username", "path", "Username profile/page"), _param("days", "query", "Periode analisis dalam hari", "integer", False, 30)], success_schema=api_envelope)
        },
        "/api/v1/profiles/{username}/track": {
            "post": _op("Profile Tracking", "Manual add tracking snapshot", "Tambahkan snapshot manual ke growth tracking.", _json_body(_schema_ref("ManualTrackProfileRequest")), [_param("username", "path", "Username profile/page")], success_schema=api_envelope)
        },
        "/api/v1/monitor/keyword": {
            "post": _op("Monitoring", "Monitor keyword", "Queue scraping pencarian Facebook berdasarkan keyword.", _json_body(_schema_ref("MonitorKeywordRequest")), success_schema=api_envelope)
        },
        "/api/v1/monitor/hashtag": {
            "post": _op("Monitoring", "Monitor hashtag", "Queue scraping pencarian Facebook berdasarkan hashtag.", _json_body(_schema_ref("MonitorHashtagRequest")), success_schema=api_envelope)
        },
        "/api/v1/monitor/trending": {
            "post": _op("Monitoring", "Monitor trending", "Queue scraping konten trending Facebook dengan optional keyword/types.", _json_body(_schema_ref("MonitorTrendingRequest"), required=False), success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/keyword": {
            "post": _op("Deep Monitoring", "Start deep keyword search", "Mulai deep search keyword dengan checkpoint backend.", _json_body(_schema_ref("DeepSearchKeywordRequest")), success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/hashtag": {
            "post": _op("Deep Monitoring", "Start deep hashtag search", "Mulai deep search hashtag dengan related hashtag expansion.", _json_body(_schema_ref("DeepSearchHashtagRequest")), success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/trending": {
            "post": _op("Deep Monitoring", "Start deep trending search", "Mulai deep search trending umum atau berdasarkan keyword.", _json_body(_schema_ref("DeepSearchTrendingRequest"), required=False), success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/jobs": {
            "get": _op("Deep Monitoring", "List deep jobs", "Daftar semua deep-search job.", success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/jobs/{job_id}": {
            "get": _op("Deep Monitoring", "Get deep job", "Ambil status dan progress deep-search job.", parameters=[_param("job_id", "path", "ID deep job")], success_schema=api_envelope),
            "delete": _op("Deep Monitoring", "Delete deep job", "Cancel dan hapus file state deep-search job.", parameters=[_param("job_id", "path", "ID deep job")], success_schema=api_envelope),
        },
        "/api/v1/monitor/deep/jobs/{job_id}/posts": {
            "get": _op("Deep Monitoring", "Get completed deep job posts", "Ambil posts final dari deep-search job yang sudah completed.", parameters=[_param("job_id", "path", "ID deep job")], success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/jobs/{job_id}/posts/partial": {
            "get": _op("Deep Monitoring", "Get partial deep job posts", "Ambil posts sementara meskipun job belum completed.", parameters=[_param("job_id", "path", "ID deep job")], success_schema=api_envelope)
        },
        "/api/v1/monitor/deep/jobs/{job_id}/cancel": {
            "post": _op("Deep Monitoring", "Cancel deep job", "Cancel deep-search job yang masih berjalan.", parameters=[_param("job_id", "path", "ID deep job")], success_schema=api_envelope)
        },
        "/api/v1/public/facebook/actors": {
            "get": _op("Public Facebook Engine", "List allowed actors", "List actor yang boleh dipakai oleh client API key.", security=bearer_security, success_schema=public_envelope)
        },
        "/api/v1/public/facebook/actors/run": {
            "post": _op(
                "Public Facebook Engine",
                "Run actor async",
                "Submit actor ke queue multi-client. Simpan job_id dari response untuk cek status/result.",
                _json_body(_schema_ref("ActorRunRequest")),
                security=bearer_security,
                success_schema=public_envelope,
                success_example={
                    "success": True,
                    "message": "Facebook job queued successfully",
                    "data": {
                        "job_id": "fb_job_20260703120000_abcd1234",
                        "actor": "post_detail",
                        "mode": "async",
                        "status": "queued",
                        "queue_name": "fb_public",
                    },
                    "error": None,
                    "meta": {"request_id": "fb_req_abc123", "api_version": "v1"},
                },
                extra_responses={"401": _json_response("Missing or invalid Bearer API key", public_envelope), "429": _json_response("Rate limit or concurrent limit", public_envelope)},
            )
        },
        "/api/v1/public/facebook/jobs": {
            "get": _op("Public Facebook Engine", "List client jobs", "List job milik client API key saat ini.", security=bearer_security, success_schema=public_envelope)
        },
        "/api/v1/public/facebook/jobs/{job_uid}": {
            "get": _op("Public Facebook Engine", "Get public job status", "Cek status/progress job public engine.", parameters=[_param("job_uid", "path", "Public job ID")], security=bearer_security, success_schema=public_envelope)
        },
        "/api/v1/public/facebook/jobs/{job_uid}/result": {
            "get": _op("Public Facebook Engine", "Get public job result", "Ambil hasil job jika status sudah completed.", parameters=[_param("job_uid", "path", "Public job ID")], security=bearer_security, success_schema=public_envelope, extra_responses={"409": _json_response("Job belum selesai", public_envelope)})
        },
        "/api/v1/public/facebook/jobs/{job_uid}/cancel": {
            "post": _op("Public Facebook Engine", "Cancel queued public job", "Cancel job public engine yang masih queued.", parameters=[_param("job_uid", "path", "Public job ID")], security=bearer_security, success_schema=public_envelope, extra_responses={"409": _json_response("Job sudah running/completed sehingga tidak bisa dicancel", public_envelope)})
        },
        "/api/v1/admin/facebook/clients": {
            "get": _op("Admin Facebook Engine", "List Facebook API clients", "Daftar semua client public engine.", success_schema=public_envelope),
            "post": _op("Admin Facebook Engine", "Create Facebook API client", "Buat client baru dengan scopes, allowed actors, dan limit.", _json_body(_schema_ref("AdminClientCreateRequest")), success_schema=public_envelope),
        },
        "/api/v1/admin/facebook/clients/{client_uid}": {
            "get": _op("Admin Facebook Engine", "Get Facebook API client", "Detail client public engine.", parameters=[_param("client_uid", "path", "Client UID")], success_schema=public_envelope),
            "put": _op("Admin Facebook Engine", "Update Facebook API client", "Update name, status, scopes, allowed actors, dan rate/concurrent limit client.", _json_body(_schema_ref("AdminClientCreateRequest"), required=False), [_param("client_uid", "path", "Client UID")], success_schema=public_envelope),
            "delete": _op("Admin Facebook Engine", "Delete Facebook API client", "Hapus client beserta credential dan webhook endpoint terkait. Gunakan query force=true untuk client yang masih punya queued/running job.", parameters=[_param("client_uid", "path", "Client UID"), _param("force", "query", "Force delete even when jobs are queued/running", "boolean", False)], success_schema=public_envelope),
        },
        "/api/v1/admin/facebook/clients/{client_uid}/credentials": {
            "get": _op("Admin Facebook Engine", "List client credentials", "List credential prefix dan status untuk client. API key asli tidak ditampilkan ulang.", parameters=[_param("client_uid", "path", "Client UID")], success_schema=public_envelope),
            "post": _op("Admin Facebook Engine", "Create client API key", "Generate API key. Nilai api_key hanya muncul sekali, simpan ke Postman environment.", _json_body(_schema_ref("CredentialCreateRequest"), required=False), [_param("client_uid", "path", "Client UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/credentials/{key_uid}": {
            "delete": _op("Admin Facebook Engine", "Revoke client API key", "Revoke credential. Gunakan hard_delete=true untuk menghapus record dari state lokal.", parameters=[_param("key_uid", "path", "Credential UID"), _param("hard_delete", "query", "Delete credential record after revoke", "boolean", False)], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/clients/{client_uid}/disable": {
            "post": _op("Admin Facebook Engine", "Disable client", "Disable client agar API key tidak bisa dipakai.", parameters=[_param("client_uid", "path", "Client UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/clients/{client_uid}/enable": {
            "post": _op("Admin Facebook Engine", "Enable client", "Aktifkan kembali client public engine.", parameters=[_param("client_uid", "path", "Client UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/clients/{client_uid}/webhook-endpoints": {
            "get": _op("Webhooks", "List client webhook endpoints", "List callback URL webhook milik client. Webhook secret asli hanya muncul saat create.", parameters=[_param("client_uid", "path", "Client UID")], success_schema=public_envelope),
            "post": _op("Webhooks", "Create client webhook endpoint", "Daftarkan callback webhook untuk client dan generate webhook secret satu kali.", _json_body(_schema_ref("WebhookEndpointRequest")), [_param("client_uid", "path", "Client UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/webhook-endpoints/{endpoint_uid}/verify": {
            "post": _op("Webhooks", "Verify webhook endpoint", "Tandai webhook endpoint sebagai verified di local dev engine.", parameters=[_param("endpoint_uid", "path", "Webhook endpoint UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/webhook-endpoints/{endpoint_uid}": {
            "delete": _op("Webhooks", "Delete webhook endpoint", "Hapus webhook endpoint client.", parameters=[_param("endpoint_uid", "path", "Webhook endpoint UID")], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/jobs": {
            "get": _op("Admin Facebook Engine", "List public engine jobs", "List semua job public engine. Bisa filter client_id/client_uid.", parameters=[_param("client_id", "query", "Filter by client UID", required=False), _param("client_uid", "query", "Alias filter client UID", required=False)], success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/runtime": {
            "get": _op("Admin Facebook Engine", "Get runtime queue state", "Lihat kondisi worker local queue, ukuran queue, total client/result, dan distribusi status job untuk memastikan worker + queue bekerja.", success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/webhook-deliveries": {
            "get": _op("Webhooks", "List webhook deliveries", "Placeholder delivery outbox untuk local dev queue.", success_schema=public_envelope)
        },
        "/api/v1/admin/facebook/webhook-deliveries/{delivery_uid}/retry": {
            "post": _op("Webhooks", "Retry webhook delivery", "Placeholder retry webhook delivery untuk local dev queue.", parameters=[_param("delivery_uid", "path", "Webhook delivery UID")], success_schema=public_envelope)
        },
    }

    return {
        "openapi": "3.0.3",
        "info": {
            "title": "FB Scraper API",
            "version": "1.0.0",
            "description": "Dokumentasi endpoint backend FB Scraper: auth session, scraping, monitoring, profile tracking, public multi-client actor queue, admin client, dan webhook.",
        },
        "servers": [{"url": public_url.rstrip("/"), "description": "Current backend"}],
        "tags": [
            {"name": "System", "description": "Health check dan dashboard"},
            {"name": "Auth", "description": "Login browser, cookie import, session status, logout"},
            {"name": "Scraping", "description": "Scrape post/profile dan legacy job"},
            {"name": "Profile Tracking", "description": "Growth tracking profile/page"},
            {"name": "Monitoring", "description": "Keyword, hashtag, dan trending monitoring"},
            {"name": "Deep Monitoring", "description": "Deep search checkpoint jobs"},
            {"name": "Public Facebook Engine", "description": "Actor queue multi-client dengan Bearer API key"},
            {"name": "Admin Facebook Engine", "description": "Manajemen client, API key, dan job public engine"},
            {"name": "Webhooks", "description": "Webhook endpoint dan delivery management"},
        ],
        "paths": paths,
        "components": {
            "securitySchemes": {
                "BearerAuth": {
                    "type": "http",
                    "scheme": "bearer",
                    "bearerFormat": "FB API key",
                    "description": "Gunakan API key dari POST /api/v1/admin/facebook/clients/{client_uid}/credentials.",
                }
            },
            "schemas": _schemas(),
        },
    }


def _swagger_html() -> str:
    return """<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>FB Scraper API Docs</title>
  <link rel="stylesheet" href="https://unpkg.com/swagger-ui-dist@5/swagger-ui.css">
  <style>
    body { margin: 0; background: #f7f8fb; }
    .swagger-ui .topbar { display: none; }
  </style>
</head>
<body>
  <div id="swagger-ui"></div>
  <script src="https://unpkg.com/swagger-ui-dist@5/swagger-ui-bundle.js"></script>
  <script>
    window.ui = SwaggerUIBundle({
      url: "/openapi.json",
      dom_id: "#swagger-ui",
      deepLinking: true,
      persistAuthorization: true,
      displayRequestDuration: true,
      defaultModelsExpandDepth: 1,
      defaultModelExpandDepth: 2,
      docExpansion: "none",
      tryItOutEnabled: true
    });
  </script>
</body>
</html>"""


def register_openapi_docs(app):
    @app.get("/openapi.json")
    @app.get("/api/v1/openapi.json")
    def openapi_json():
        public_url = os.getenv("FB_PUBLIC_URL") or request.host_url.rstrip("/")
        return jsonify(build_openapi_spec(public_url))

    @app.get("/docs")
    @app.get("/docs/")
    def swagger_docs():
        return Response(_swagger_html(), content_type="text/html; charset=utf-8")
