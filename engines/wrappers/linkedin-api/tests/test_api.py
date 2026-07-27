from __future__ import annotations

from pathlib import Path

from fastapi.testclient import TestClient

from linkedin_wrapper.main import app


def test_exposes_only_the_standard_contract(monkeypatch, tmp_path: Path) -> None:
    monkeypatch.setenv("ENGINE_API_KEY", "test-secret")
    monkeypatch.setenv("LINKEDIN_JOB_DIRECTORY", str(tmp_path / "jobs"))
    monkeypatch.setenv("LINKEDIN_SESSION_PATH", str(tmp_path / "session.json"))

    with TestClient(app) as client:
        health = client.get("/health")
        unauthorized = client.get("/status/missing")
        docs = client.get("/docs")
        openapi = client.get("/openapi.json")

    assert health.status_code == 503
    assert health.json() == {
        "platform": "linkedin",
        "status": "unavailable",
        "ready": False,
        "sessionConfigured": False,
        "message": f"LinkedIn session not found: {tmp_path / 'session.json'}",
    }
    assert unauthorized.status_code == 401
    assert docs.status_code == 404
    assert openapi.status_code == 404
