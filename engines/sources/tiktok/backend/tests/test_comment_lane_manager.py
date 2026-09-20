from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
from unittest.mock import patch


BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

from tiktok_comment_lanes import CommentLaneManager  # noqa: E402


def session_entry(number: int) -> dict:
    return {
        "id": f"tt-session-{number}",
        "status": "ready",
        "verification_status": "verified",
        "last_used_at": None,
        "cookies": [
            {"name": "sessionid", "value": f"secret-{number}"},
            {"name": "sessionid_ss", "value": f"secret-ss-{number}"},
            {"name": "ttwid", "value": f"ttwid-{number}"},
        ],
    }


class FakeLaneManager(CommentLaneManager):
    def __init__(self, engine_dir: str, gate: threading.Barrier | None = None) -> None:
        super().__init__(engine_dir, os.path.join(engine_dir, "worker.py"), logger=lambda _line: None)
        self.gate = gate
        self.observed: list[tuple[int, str, str]] = []
        self.active_by_lane: dict[int, int] = {}
        self.max_active_by_lane: dict[int, int] = {}
        self.responses: list[dict] = []

    def _send(self, lane, payload, timeout):  # type: ignore[override]
        self._assign(lane)
        self.active_by_lane[lane.index] = self.active_by_lane.get(lane.index, 0) + 1
        self.max_active_by_lane[lane.index] = max(
            self.max_active_by_lane.get(lane.index, 0), self.active_by_lane[lane.index]
        )
        self.observed.append((lane.index, lane.session_id, lane.profile_dir))
        try:
            if self.gate is not None:
                self.gate.wait(timeout=10)
            if self.responses:
                return self.responses.pop(0)
            return {"comments_count": 3, "batches": 1, "retrieval": {"stop_reason": "SOURCE_EXHAUSTED"}}
        finally:
            self.active_by_lane[lane.index] -= 1

    def _stop_lane(self, lane):  # type: ignore[override]
        lane.process = None
        lane.responses = None


class CommentLaneManagerTests(unittest.TestCase):
    def setUp(self) -> None:
        self.environment = patch.dict(os.environ, {
            "TIKTOK_COMMENT_START_STAGGER_MIN_SECONDS": "0",
            "TIKTOK_COMMENT_START_STAGGER_MAX_SECONDS": "0",
            "TIKTOK_COMMENT_SESSION_GAP_MIN_SECONDS": "0",
            "TIKTOK_COMMENT_SESSION_GAP_MAX_SECONDS": "0",
        })
        self.environment.start()
        self.temp = tempfile.TemporaryDirectory()
        session_dir = os.path.join(self.temp.name, "session")
        os.makedirs(session_dir)
        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [session_entry(i) for i in range(1, 6)]}, stream)

    def tearDown(self) -> None:
        self.temp.cleanup()
        self.environment.stop()

    def test_two_jobs_use_distinct_sessions_and_profiles_in_parallel(self) -> None:
        with patch.dict(os.environ, {
            "TIKTOK_COMMENT_WORKER_COUNT": "2",
            "TIKTOK_COMMENT_START_STAGGER_SECONDS": "0",
        }):
            manager = FakeLaneManager(self.temp.name, threading.Barrier(2))
        threads = [
            threading.Thread(target=manager.run, args=({"url": f"post-{index}"}, 10))
            for index in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=12)
        self.assertEqual(len(manager.observed), 2)
        self.assertEqual(len({item[1] for item in manager.observed}), 2)
        self.assertEqual(len({item[2] for item in manager.observed}), 2)
        self.assertTrue(all(value == 1 for value in manager.max_active_by_lane.values()))

    def test_third_lane_opens_after_two_distinct_sessions_succeed(self) -> None:
        with patch.dict(os.environ, {
            "TIKTOK_COMMENT_WORKER_COUNT": "3",
            "TIKTOK_COMMENT_START_STAGGER_SECONDS": "0",
        }):
            manager = FakeLaneManager(self.temp.name, threading.Barrier(2))
        threads = [
            threading.Thread(target=manager.run, args=({"url": f"post-{index}"}, 10))
            for index in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=12)

        self.assertEqual(manager.worker_count, 3)
        self.assertEqual(len({item[1] for item in manager.observed}), 2)

        manager.observed.clear()
        manager.gate = threading.Barrier(3)
        threads = [
            threading.Thread(target=manager.run, args=({"url": f"promoted-{index}"}, 10))
            for index in range(3)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=12)

        self.assertEqual(len(manager.observed), 3)
        self.assertEqual(len({item[1] for item in manager.observed}), 3)
        self.assertEqual(len({item[2] for item in manager.observed}), 3)

    def test_two_workers_fall_back_to_one_when_only_one_session_is_verified(self) -> None:
        session_dir = os.path.join(self.temp.name, "session")
        invalid = session_entry(2)
        invalid["status"] = "invalid"
        invalid["verification_status"] = "failed"
        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [session_entry(1), invalid]}, stream)

        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "2"}):
            manager = FakeLaneManager(self.temp.name)

        self.assertEqual(manager.requested_worker_count, 2)
        self.assertEqual(manager.session_capacity, 1)
        self.assertEqual(manager.worker_count, 1)

    def test_newly_verified_session_expands_capacity_without_restart(self) -> None:
        session_dir = os.path.join(self.temp.name, "session")
        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [session_entry(1)]}, stream)
        with patch.dict(os.environ, {
            "TIKTOK_COMMENT_WORKER_COUNT": "2",
            "TIKTOK_COMMENT_START_STAGGER_SECONDS": "0",
        }):
            manager = FakeLaneManager(self.temp.name, threading.Barrier(2))
        self.assertEqual(manager.worker_count, 1)

        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [session_entry(1), session_entry(2)]}, stream)
        threads = [
            threading.Thread(target=manager.run, args=({"url": f"post-{index}"}, 10))
            for index in range(2)
        ]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=3)

        self.assertEqual(manager.session_capacity, 2)
        self.assertEqual(manager.worker_count, 2)
        self.assertEqual(len(manager.observed), 2)
        self.assertEqual(len({item[1] for item in manager.observed}), 2)

    def test_invalidated_idle_session_reduces_effective_capacity(self) -> None:
        session_dir = os.path.join(self.temp.name, "session")
        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [session_entry(1), session_entry(2)]}, stream)
        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "2"}):
            manager = FakeLaneManager(self.temp.name)
        manager._assign(manager.lanes[0])
        manager._assign(manager.lanes[1])
        invalid_session_id = manager.lanes[1].session_id
        with open(manager.pool_file, "r", encoding="utf-8") as stream:
            pool = json.load(stream)
        for entry in pool["sessions"]:
            if entry["id"] == invalid_session_id:
                entry["status"] = "invalid"
                entry["verification_status"] = "failed"
        with open(manager.pool_file, "w", encoding="utf-8") as stream:
            json.dump(pool, stream)

        manager._refresh_worker_capacity()

        self.assertEqual(manager.session_capacity, 1)
        self.assertEqual(manager.worker_count, 1)
        self.assertEqual(manager.lanes[1].session_id, "")

    def test_auth_failure_rotates_once_to_unused_session(self) -> None:
        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = FakeLaneManager(self.temp.name)
        manager.responses = [
            {"error": "TikTok session unhealthy after initialization", "comments_count": 0},
            {"comments_count": 2, "batches": 1, "retrieval": {"stop_reason": "SOURCE_EXHAUSTED"}},
        ]
        result = manager.run({"url": "post"}, 10)
        self.assertEqual(result["comments_count"], 2)
        self.assertEqual(len(manager.observed), 2)
        self.assertNotEqual(manager.observed[0][1], manager.observed[1][1])

    def test_unresolved_challenge_quarantines_and_rotates_session(self) -> None:
        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = FakeLaneManager(self.temp.name)
        manager.responses = [
            {
                "comments_count": 0,
                "adaptive_retrieval": {"failure_reason": "captcha_unresolved"},
            },
            {"comments_count": 2, "batches": 1, "retrieval": {"stop_reason": "SOURCE_EXHAUSTED"}},
        ]

        result = manager.run({"url": "post"}, 10)

        self.assertEqual(result["comments_count"], 2)
        self.assertEqual(len(manager.observed), 2)
        self.assertNotEqual(manager.observed[0][1], manager.observed[1][1])
        with open(manager.pool_file, "r", encoding="utf-8") as stream:
            pool = json.load(stream)
        first = next(item for item in pool["sessions"] if item["id"] == manager.observed[0][1])
        self.assertEqual(first["status"], "invalid")
        self.assertEqual(first["verification_status"], "failed")

    def test_final_unresolved_challenge_does_not_retain_invalid_assignment(self) -> None:
        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = FakeLaneManager(self.temp.name)
        manager.responses = [
            {
                "comments_count": 0,
                "adaptive_retrieval": {"failure_reason": "captcha_unresolved"},
            },
            {
                "comments_count": 0,
                "adaptive_retrieval": {"failure_reason": "captcha_unresolved"},
            },
        ]

        result = manager.run({"url": "post"}, 10)

        self.assertEqual(result["comments_count"], 0)
        self.assertEqual(len(manager.observed), 2)
        self.assertEqual(manager.lanes[0].session_id, "")
        invalid_session_ids = {item[1] for item in manager.observed}

        later = manager.run({"url": "post-later"}, 10)

        self.assertEqual(later["comments_count"], 3)
        self.assertNotIn(manager.observed[-1][1], invalid_session_ids)

    def test_invalid_pool_session_never_falls_back_to_legacy_cookie(self) -> None:
        session_dir = os.path.join(self.temp.name, "session")
        invalid = session_entry(1)
        invalid["status"] = "invalid"
        invalid["verification_status"] = "failed"
        with open(os.path.join(session_dir, "tt_session.pool.json"), "w", encoding="utf-8") as stream:
            json.dump({"version": 1, "sessions": [invalid]}, stream)
        with open(os.path.join(session_dir, "tt_session.json"), "w", encoding="utf-8") as stream:
            json.dump({"cookies": invalid["cookies"]}, stream)

        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = FakeLaneManager(self.temp.name)

        with self.assertRaisesRegex(RuntimeError, "Session TikTok terverifikasi tidak cukup"):
            manager.run({"url": "post"}, 10)

    def test_pause_waits_for_active_comment_job(self) -> None:
        release = threading.Event()

        class BlockingManager(FakeLaneManager):
            def _send(self, lane, payload, timeout):  # type: ignore[override]
                self._assign(lane)
                release.wait(timeout=2)
                return {"comments_count": 1, "retrieval": {"stop_reason": "SOURCE_EXHAUSTED"}}

        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = BlockingManager(self.temp.name)
        job = threading.Thread(target=manager.run, args=({"url": "post"}, 10))
        job.start()
        time.sleep(0.05)
        drained = threading.Event()
        pauser = threading.Thread(target=lambda: (manager.pause_and_drain(), drained.set()))
        pauser.start()
        time.sleep(0.05)
        self.assertFalse(drained.is_set())
        release.set()
        job.join(timeout=2)
        pauser.join(timeout=2)
        self.assertTrue(drained.is_set())

    def test_both_rate_limited_open_circuit(self) -> None:
        with patch.dict(os.environ, {
            "TIKTOK_COMMENT_WORKER_COUNT": "2",
            "TIKTOK_COMMENT_START_STAGGER_SECONDS": "0",
            "TIKTOK_COMMENT_RATE_LIMIT_COOLDOWN_SECONDS": "900",
        }):
            manager = FakeLaneManager(self.temp.name, threading.Barrier(2))
        manager.responses = [
            {"error": "rate_limit", "comments_count": 0},
            {"error": "rate_limit", "comments_count": 0},
        ]
        errors: list[str] = []

        def run() -> None:
            try:
                manager.run({"url": "post"}, 10)
            except Exception as error:
                errors.append(str(error))

        threads = [threading.Thread(target=run) for _ in range(2)]
        for thread in threads:
            thread.start()
        for thread in threads:
            thread.join(timeout=3)
        self.assertTrue(any("PROVIDER_COOLDOWN" in error for error in errors))
        self.assertTrue(all(lane.available_after > time.monotonic() for lane in manager.lanes))

    def test_http_5xx_does_not_open_rate_limit_circuit(self) -> None:
        with patch.dict(os.environ, {"TIKTOK_COMMENT_WORKER_COUNT": "1"}):
            manager = FakeLaneManager(self.temp.name)
        manager.responses = [
            {"error": "upstream status 503", "comments_count": 0},
            {"error": "upstream status 503", "comments_count": 0},
        ]

        result = manager.run({"url": "post"}, 10)

        self.assertEqual(result["comments_count"], 0)
        self.assertLessEqual(manager.lanes[0].available_after, time.monotonic())


if __name__ == "__main__":
    unittest.main()
