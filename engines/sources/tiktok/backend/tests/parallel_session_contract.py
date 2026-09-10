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
            self.assertTrue(
                all(entry.get("last_used_at") is None for entry in updated["sessions"])
            )
            active = json.loads((session_dir / "tt_session.json").read_text(encoding="utf-8"))
            self.assertEqual(active["session_id"], "tt-1")

    def test_marks_only_the_lane_that_really_started(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-used-lane-") as directory:
            engine_dir = Path(directory)
            session_dir = engine_dir / "session"
            session_dir.mkdir(parents=True)
            pool_path = session_dir / "tt_session.pool.json"
            pool_path.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "active_session_id": "tt-0",
                        "sessions": [session(f"tt-{index}") for index in range(3)],
                    }
                ),
                encoding="utf-8",
            )

            with patch.object(search, "ENGINE_DIR", str(engine_dir)):
                search._mark_lane_used("tt-2")

            updated = json.loads(pool_path.read_text(encoding="utf-8"))
            self.assertEqual(updated["active_session_id"], "tt-2")
            used = [entry for entry in updated["sessions"] if entry.get("last_used_at")]
            self.assertEqual([entry["id"] for entry in used], ["tt-2"])
            active = json.loads((session_dir / "tt_session.json").read_text(encoding="utf-8"))
            self.assertEqual(active["session_id"], "tt-2")

    def test_only_first_successful_session_runs_with_the_full_target(self) -> None:
        lanes = [
            {"id": f"tt-{index}", "session_file": f"session-{index}.json", "profile_dir": "x"}
            for index in range(6)
        ]
        active = 0
        maximum_active = 0
        requested_limits = []
        lock = threading.Lock()

        def run_keyword(*_args, **_kwargs):
            nonlocal active, maximum_active
            with lock:
                active += 1
                requested_limits.append(_args[1])
                maximum_active = max(maximum_active, active)
            time.sleep(0.02)
            with lock:
                active -= 1
            return {"success": True, "posts": []}

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(search, "_run_search_keyword", side_effect=run_keyword),
            patch.object(search, "_mark_lane_used") as mark_used,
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

        self.assertEqual(requested_limits, [60])
        self.assertEqual(maximum_active, 1)
        mark_used.assert_called_once_with("tt-0")
        self.assertEqual(result["session_parallel"]["requested_lanes"], 6)
        self.assertEqual(result["session_parallel"]["attempted_lanes"], 1)
        self.assertEqual(result["session_parallel"]["skipped_lanes"], 5)
        self.assertFalse(result["session_parallel"]["fallback_used"])
        self.assertEqual(result["session_parallel"]["max_concurrent_lanes"], 1)

    def test_invalid_session_fails_over_once_then_stops_after_success(self) -> None:
        lanes = [
            {"id": f"tt-{index}", "session_file": f"session-{index}.json", "profile_dir": "x"}
            for index in range(3)
        ]
        results = [
            {"success": False, "error": "Redirect ke login - session expired"},
            {"success": True, "posts": [{"video_id": "second-session"}]},
        ]

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(search, "_run_search_keyword", side_effect=results) as run_keyword,
            patch.object(search, "_mark_lane_used") as mark_used,
            patch.object(search, "_mark_lane_invalid") as mark_invalid,
        ):
            result = search._run_parallel_search(
                keyword="Erupsi Anak Krakatau",
                hashtag="",
                max_posts=50,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=[],
                session_concurrency=1,
                use_all_sessions=True,
            )

        self.assertEqual(run_keyword.call_count, 2)
        self.assertEqual([call.args[1] for call in run_keyword.call_args_list], [50, 50])
        self.assertEqual([call.args[0] for call in mark_used.call_args_list], ["tt-0", "tt-1"])
        mark_invalid.assert_called_once_with("tt-0", "Redirect ke login - session expired")
        self.assertEqual(result["session_parallel"]["attempted_lanes"], 2)
        self.assertEqual(result["session_parallel"]["failed_lanes"], 1)
        self.assertTrue(result["session_parallel"]["fallback_used"])

    def test_historical_duplicates_are_removed_without_using_backup_session(self) -> None:
        lanes = [
            {"id": "tt-0", "session_file": "session-0.json", "profile_dir": "x"},
            {"id": "tt-1", "session_file": "session-1.json", "profile_dir": "x"},
        ]
        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(
                search,
                "_run_search_keyword",
                return_value={
                    "success": True,
                    "posts": [
                        {"video_id": "cached"},
                        {"video_id": "fresh"},
                        {"video_id": "fresh"},
                    ],
                },
            ) as run_keyword,
            patch.object(search, "_mark_lane_used"),
        ):
            result = search._run_parallel_search(
                keyword="Bencana Alam",
                hashtag="",
                max_posts=300,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=[],
                session_concurrency=1,
                use_all_sessions=True,
                exclude_post_ids=["cached"],
                unique_candidate_target=300,
                new_candidate_target=1,
            )

        self.assertEqual(run_keyword.call_count, 1)
        self.assertEqual([post["video_id"] for post in result["posts"]], ["fresh"])
        self.assertEqual(result["dedupeDiagnostics"]["duplicateSkipped"], 2)
        self.assertEqual(result["session_parallel"]["attempted_lanes"], 1)

    def test_non_session_failure_does_not_burn_the_remaining_sessions(self) -> None:
        lanes = [
            {"id": f"tt-{index}", "session_file": f"session-{index}.json", "profile_dir": "x"}
            for index in range(3)
        ]
        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(
                search,
                "_run_search_keyword",
                side_effect=RuntimeError("tt-keyword timeout setelah 180s"),
            ) as run_keyword,
            patch.object(search, "_mark_lane_used"),
            patch.object(search, "_mark_lane_invalid") as mark_invalid,
        ):
            with self.assertRaisesRegex(RuntimeError, "timeout"):
                search._run_parallel_search(
                    keyword="Erupsi Anak Krakatau",
                    hashtag="",
                    max_posts=50,
                    media_only=False,
                    official_media_accounts=[],
                    expanded_terms=[],
                    session_concurrency=1,
                    use_all_sessions=True,
                )

        self.assertEqual(run_keyword.call_count, 1)
        mark_invalid.assert_not_called()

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
