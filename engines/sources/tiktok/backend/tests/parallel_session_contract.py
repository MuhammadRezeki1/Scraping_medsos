from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import patch


BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

import tiktok_search_endpoints as search  # noqa: E402


def session(session_id: str) -> dict:
    return {
        "id": session_id,
        "label": session_id,
        "status": "ready",
        "failure_count": 0,
        "cookies": [
            {"name": "sessionid", "value": f"value-{session_id}"},
            {"name": "sessionid_ss", "value": f"ss-{session_id}"},
            {"name": "ttwid", "value": f"wid-{session_id}"},
        ],
    }


class TikTokSessionRollingTests(unittest.TestCase):
    def test_prepares_all_isolated_lanes_and_rolls_invalid_default_slot(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-lanes-") as directory:
            engine_dir = Path(directory)
            session_dir = engine_dir / "session"
            session_dir.mkdir(parents=True)
            pool_path = session_dir / "tt_session.pool.json"
            pool_path.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "active_session_id": "tt-0",
                        "sessions": [session(f"tt-{index}") for index in range(6)],
                    }
                ),
                encoding="utf-8",
            )

            with patch.object(search, "ENGINE_DIR", str(engine_dir)):
                lanes = search._parallel_session_lanes()
                search._mark_lane_invalid("tt-0", "captcha verify to continue")

            self.assertEqual(len(lanes), 6)
            self.assertEqual(len({lane["session_file"] for lane in lanes}), 6)
            self.assertTrue(all(Path(lane["session_file"]).is_file() for lane in lanes))
            updated = json.loads(pool_path.read_text(encoding="utf-8"))
            self.assertEqual(updated["active_session_id"], "tt-1")
            self.assertEqual(updated["sessions"][0]["status"], "invalid")
            active = json.loads((session_dir / "tt_session.json").read_text(encoding="utf-8"))
            self.assertEqual(active["session_id"], "tt-1")

    def test_all_sessions_run_sequentially_for_rolling_fallback(self) -> None:
        lanes = [
            {"id": f"tt-{index}", "session_file": f"session-{index}.json", "profile_dir": "x"}
            for index in range(6)
        ]
        active = 0
        maximum_active = 0
        calls = 0
        lock = threading.Lock()

        def run_keyword(*_args, **_kwargs):
            nonlocal active, maximum_active, calls
            with lock:
                active += 1
                calls += 1
                maximum_active = max(maximum_active, active)
            time.sleep(0.02)
            with lock:
                active -= 1
            return {"success": True, "posts": []}

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(search, "_run_search_keyword", side_effect=run_keyword),
        ):
            result = search._run_parallel_search(
                keyword="Gempa NTT",
                hashtag="",
                max_posts=60,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=[],
                session_concurrency=5,
                use_all_sessions=True,
            )

        self.assertEqual(calls, 6)
        self.assertEqual(maximum_active, 1)
        self.assertEqual(result["session_parallel"]["requested_lanes"], 6)
        self.assertEqual(result["session_parallel"]["max_concurrent_lanes"], 1)

    def test_lane_environment_is_written_before_scraper_import(self) -> None:
        script = """
import json
payload = {"profile": os.environ.get("TIKTOK_SEARCH_PROFILE_DIR")}
with open(os.environ["SIOS_SEARCH_RESULT_FILE"], "w", encoding="utf-8") as output:
    json.dump(payload, output)
"""
        result = search._run_search_subprocess(
            script,
            timeout=10,
            tag="tt-env-contract",
            env_overrides={"TIKTOK_SEARCH_PROFILE_DIR": "/tmp/lane-two"},
        )
        self.assertEqual(result["profile"], "/tmp/lane-two")


if __name__ == "__main__":
    unittest.main()
