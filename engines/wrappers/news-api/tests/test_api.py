from __future__ import annotations

import os

from fastapi.testclient import TestClient

os.environ["ENGINE_API_KEY"] = "test-key"

from news_wrapper.main import app


client = TestClient(app)


def test_health() -> None:
    response = client.get("/health")
    assert response.status_code == 200
    assert response.json()["platform"] == "news"


def test_crawl_requires_authentication() -> None:
    response = client.post(
        "/crawl",
        json={"actor": "keyword_search", "params": {"keyword": "indonesia"}},
    )
    assert response.status_code == 401


def test_crawl_rejects_unknown_actor() -> None:
    response = client.post(
        "/crawl",
        headers={"authorization": "Bearer test-key"},
        json={"actor": "hashtag_search", "params": {"keyword": "indonesia"}},
    )
    assert response.status_code == 400
