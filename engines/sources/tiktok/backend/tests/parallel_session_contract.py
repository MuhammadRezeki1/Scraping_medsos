from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from unittest.mock import MagicMock, patch

from fastapi import HTTPException


BACKEND_DIR = os.path.abspath(os.path.join(os.path.dirname(__file__), ".."))
sys.path.insert(0, BACKEND_DIR)

import tiktok_search_endpoints as search  # noqa: E402
import main as bridge  # noqa: E402


def session(session_id: str) -> dict:
    return {
        "id": session_id,
        "label": session_id,
        "status": "ready",
        "verification_status": "verified",
        "failure_count": 0,
        "cookies": [
            {"name": "sessionid", "value": f"value-{session_id}"},
            {"name": "sessionid_ss", "value": f"ss-{session_id}"},
            {"name": "ttwid", "value": f"wid-{session_id}"},
        ],
    }


def cookie_payload(index: int) -> list[dict[str, str]]:
    return [
        {"name": "sessionid", "value": f"session-{index}", "domain": ".tiktok.com"},
        {"name": "sessionid_ss", "value": f"session-ss-{index}", "domain": ".tiktok.com"},
        {"name": "ttwid", "value": f"ttwid-{index}", "domain": ".tiktok.com"},
    ]


class TikTokSessionRollingTests(unittest.TestCase):
    def test_pool_accepts_ten_rejects_eleventh_and_verifies_incrementally(self) -> None:
        response = MagicMock(status_code=200, ok=True, text="")
        response.json.return_value = {"data": {"user_id": "verified-user"}}
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-capacity-") as directory, patch.object(
            bridge, "SESSION_DIR", directory
        ), patch.object(
            bridge, "SESSION_FILE", os.path.join(directory, "tt_session.json")
        ), patch.object(
            bridge, "SESSION_POOL_FILE", os.path.join(directory, "tt_session.pool.json")
        ), patch(
            "main.requests.get", return_value=response
        ) as verify:
            first_request = None
            for index in range(10):
                request = bridge.CookieSaveRequest(
                    cookies_json=json.dumps(cookie_payload(index))
                )
                first_request = first_request or request
                saved = bridge.save_cookies(request)
                self.assertEqual(saved["data"]["total_session_count"], index + 1)

            self.assertEqual(verify.call_count, 10)

            # The platform engine, not a stale API cache, owns upsert detection.
            bridge.save_cookies(first_request)
            self.assertEqual(verify.call_count, 11)

            with self.assertRaises(HTTPException) as raised:
                bridge.save_cookies(
                    bridge.CookieSaveRequest(cookies_json=json.dumps(cookie_payload(11)))
                )
            self.assertEqual(raised.exception.status_code, 409)
            self.assertEqual(verify.call_count, 11)

    def test_zero_result_has_explicit_empty_outcome_and_shortfall(self) -> None:
        result = search._merge_parallel_results(
            [
                {
                    "success": True,
                    "posts": [],
                    "outcome": "empty_unverified",
                    "search_diagnostics": {"deadline_reached": False},
                }
            ],
            limit=25,
            lanes=1,
            errors=[],
            max_concurrent_lanes=1,
            attempted_lanes=1,
            unique_candidate_target=25,
            new_candidate_target=25,
        )

        self.assertTrue(result["empty"])
        self.assertFalse(result["partial"])
        self.assertFalse(result["target_reached"])
        self.assertEqual(result["target_shortfall"], 25)
        self.assertEqual(result["outcome"], "empty_unverified")
        self.assertEqual(result["dedupeDiagnostics"]["stopReason"], "empty_unverified")

    def test_non_empty_shortfall_is_partial_even_without_deadline(self) -> None:
        result = search._merge_parallel_results(
            [
                {
                    "success": True,
                    "posts": [{"video_id": f"video-{index}"} for index in range(10)],
                    "search_diagnostics": {"deadline_reached": False},
                }
            ],
            limit=25,
            lanes=1,
            errors=[],
            max_concurrent_lanes=1,
            attempted_lanes=1,
            unique_candidate_target=25,
            new_candidate_target=25,
        )

        self.assertFalse(result["empty"])
        self.assertTrue(result["partial"])
        self.assertFalse(result["target_reached"])
        self.assertEqual(result["target_shortfall"], 15)
        self.assertEqual(result["outcome"], "partial")

    def test_search_lanes_skip_unverified_sessions(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-unverified-") as directory:
            engine_dir = Path(directory)
            session_dir = engine_dir / "session"
            session_dir.mkdir(parents=True)
            failed = session("tt-failed")
            failed["verification_status"] = "failed"
            pool_path = session_dir / "tt_session.pool.json"
            pool_path.write_text(
                json.dumps({
                    "active_session_id": "tt-failed",
                    "sessions": [failed, session("tt-ready")],
                }),
                encoding="utf-8",
            )

            with patch.object(search, "ENGINE_DIR", str(engine_dir)):
                lanes = search._parallel_session_lanes()

            self.assertEqual([lane["id"] for lane in lanes], ["tt-ready"])

    def test_search_cursor_is_persisted_and_loaded_per_execution_query(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-cursor-") as directory:
            continuation = {
                "execution_id": "execution-1",
                "query": "KKB Papua",
                "round": 0,
            }
            result = {
                "search_diagnostics": {
                    "cursor_watermarks": {
                        "KKB Papua": {
                            "offset": 80,
                            "search_id": "token-80",
                            "pages": 4,
                            "exhausted": False,
                        }
                    }
                }
            }

            with patch.object(search, "ENGINE_DIR", directory):
                search._save_search_continuation(continuation, result)
                resumed = search._load_search_continuation(
                    {**continuation, "round": 1}
                )

            self.assertEqual(resumed["round"], 1)
            self.assertEqual(
                resumed["cursor_watermarks"]["KKB Papua"]["offset"],
                80,
            )
            self.assertEqual(
                resumed["cursor_watermarks"]["KKB Papua"]["search_id"],
                "token-80",
            )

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
                search._mark_lane_invalid("tt-0", "Redirect ke login - session expired")

            self.assertEqual(len(lanes), 6)
            self.assertEqual(len({lane["session_file"] for lane in lanes}), 6)
            self.assertTrue(all(Path(lane["session_file"]).is_file() for lane in lanes))
            updated = json.loads(pool_path.read_text(encoding="utf-8"))
            self.assertEqual(updated["active_session_id"], "tt-1")
            self.assertEqual(updated["sessions"][0]["status"], "invalid")
            self.assertEqual(updated["sessions"][0]["verification_status"], "failed")
            self.assertTrue(
                all(entry.get("last_used_at") is None for entry in updated["sessions"])
            )
            active = json.loads((session_dir / "tt_session.json").read_text(encoding="utf-8"))
            self.assertEqual(active["session_id"], "tt-1")

    def test_captcha_uses_cooldown_and_does_not_burn_backup_lane(self) -> None:
        lanes = [
            {"id": "tt-0", "session_file": "session-0.json", "profile_dir": "x"},
            {"id": "tt-1", "session_file": "session-1.json", "profile_dir": "x"},
        ]
        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(
                search,
                "_run_search_keyword",
                side_effect=RuntimeError("TikTok CAPTCHA/verification memblokir session."),
            ) as run_keyword,
            patch.object(search, "_mark_lane_used"),
            patch.object(search, "_mark_lane_invalid") as mark_invalid,
            patch.object(search, "_mark_lane_challenged") as mark_challenged,
        ):
            with self.assertRaisesRegex(RuntimeError, "CAPTCHA"):
                search._run_parallel_search(
                    keyword="Gempa Megathrust",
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
        mark_challenged.assert_called_once_with(
            "tt-0", "TikTok CAPTCHA/verification memblokir session."
        )

    def test_challenged_lane_keeps_login_verified_during_cooldown(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-challenge-") as directory:
            engine_dir = Path(directory)
            session_dir = engine_dir / "session"
            session_dir.mkdir(parents=True)
            pool_path = session_dir / "tt_session.pool.json"
            pool_path.write_text(
                json.dumps({
                    "active_session_id": "tt-0",
                    "sessions": [session("tt-0"), session("tt-1")],
                }),
                encoding="utf-8",
            )

            with (
                patch.object(search, "ENGINE_DIR", str(engine_dir)),
                patch.dict(os.environ, {"TIKTOK_SEARCH_CHALLENGE_COOLDOWN_MINUTES": "10"}),
            ):
                search._mark_lane_challenged("tt-0", "CAPTCHA search")

            updated = json.loads(pool_path.read_text(encoding="utf-8"))
            challenged = updated["sessions"][0]
            self.assertEqual(challenged["status"], "cooldown")
            self.assertEqual(challenged["verification_status"], "verified")
            self.assertEqual(challenged["challenge_count"], 1)
            self.assertIsNone(updated["active_session_id"])
            global_cooldown = json.loads(
                (session_dir / "tt_search_global_cooldown.json").read_text(encoding="utf-8")
            )
            self.assertIn("cooldown_until", global_cooldown)
            with patch.object(search, "ENGINE_DIR", str(engine_dir)):
                with self.assertRaisesRegex(RuntimeError, "global challenge cooldown"):
                    search._assert_global_challenge_cooldown_clear()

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
            return {
                "success": True,
                "posts": [{"video_id": f"video-{index}"} for index in range(60)],
                "search_diagnostics": {"stop_reason": "target_reached"},
            }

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
                session_concurrency=3,
                use_all_sessions=True,
            )

        self.assertEqual(requested_limits, [60])
        self.assertEqual(maximum_active, 1)
        mark_used.assert_called_once_with("tt-0")
        self.assertEqual(result["session_parallel"]["requested_lanes"], 3)
        self.assertEqual(result["session_parallel"]["attempted_lanes"], 1)
        self.assertEqual(result["session_parallel"]["skipped_lanes"], 2)
        self.assertFalse(result["session_parallel"]["fallback_used"])
        self.assertEqual(result["session_parallel"]["max_concurrent_lanes"], 1)

    def test_deadline_shortfall_returns_first_checkpoint_without_second_lane(self) -> None:
        lanes = [
            {"id": f"tt-{index}", "session_file": f"session-{index}.json", "profile_dir": "x"}
            for index in range(3)
        ]
        results = [
            {
                "success": True,
                "posts": [{"video_id": "first"}],
                "search_diagnostics": {
                    "deadline_reached": True,
                    "stop_reason": "deadline_reached",
                },
            },
            {
                "success": True,
                "posts": [{"video_id": "first"}, {"video_id": "second"}],
                "search_diagnostics": {"stop_reason": "queries_exhausted"},
            },
        ]

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(search, "_run_search_keyword", side_effect=results) as run_keyword,
            patch.object(search, "_mark_lane_used"),
        ):
            result = search._run_parallel_search(
                keyword="KKB Papua",
                hashtag="",
                max_posts=300,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=[],
                session_concurrency=1,
                use_all_sessions=True,
                new_candidate_target=3,
            )

        self.assertEqual(run_keyword.call_count, 1)
        self.assertEqual([post["video_id"] for post in result["posts"]], ["first"])
        self.assertEqual(result["session_parallel"]["attempted_lanes"], 1)
        self.assertEqual(result["session_parallel"]["successful_lanes"], 1)
        self.assertTrue(result["partial"])
        self.assertEqual(result["target_shortfall"], 2)

    def test_expired_request_does_not_start_a_stale_browser_lane(self) -> None:
        lanes = [
            {"id": "tt-0", "session_file": "session-0.json", "profile_dir": "x"}
        ]

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(search, "_run_search_keyword") as run_keyword,
            patch.object(search, "_mark_lane_used") as mark_used,
        ):
            with self.assertRaisesRegex(RuntimeError, "request deadline reached"):
                search._run_parallel_search(
                    keyword="KKB Papua",
                    hashtag="",
                    max_posts=300,
                    media_only=False,
                    official_media_accounts=[],
                    expanded_terms=[],
                    session_concurrency=1,
                    use_all_sessions=True,
                    request_deadline_monotonic=time.monotonic() - 1,
                )

        run_keyword.assert_not_called()
        mark_used.assert_not_called()

    def test_lane_timeout_is_capped_below_the_outer_request_deadline(self) -> None:
        lanes = [
            {"id": "tt-0", "session_file": "session-0.json", "profile_dir": "x"}
        ]

        with (
            patch.object(search, "_parallel_session_lanes", return_value=lanes),
            patch.object(
                search,
                "_run_search_keyword",
                return_value={
                    "success": True,
                    "partial": True,
                    "posts": [{"video_id": "checkpoint"}],
                    "search_diagnostics": {"stop_reason": "hard_timeout_checkpoint"},
                },
            ) as run_keyword,
            patch.object(search, "_mark_lane_used"),
        ):
            result = search._run_parallel_search(
                keyword="KKB Papua",
                hashtag="",
                max_posts=300,
                media_only=False,
                official_media_accounts=[],
                expanded_terms=[],
                session_concurrency=1,
                use_all_sessions=True,
                request_deadline_monotonic=time.monotonic() + 100,
            )

        self.assertEqual(result["posts"][0]["video_id"], "checkpoint")
        self.assertLessEqual(run_keyword.call_args.kwargs["timeout_cap_seconds"], 90)

    def test_merged_recall_clears_stale_partial_state_after_target_is_met(self) -> None:
        result = search._merge_parallel_results(
            [
                {
                    "success": True,
                    "partial": True,
                    "target_shortfall": 1,
                    "posts": [{"video_id": "first"}],
                    "search_diagnostics": {
                        "deadline_reached": True,
                        "stop_reason": "deadline_reached",
                    },
                },
                {
                    "success": True,
                    "posts": [{"video_id": "second"}],
                    "search_diagnostics": {"stop_reason": "queries_exhausted"},
                },
            ],
            limit=2,
            lanes=2,
            errors=[],
            max_concurrent_lanes=1,
            attempted_lanes=2,
            new_candidate_target=2,
        )

        self.assertFalse(result["partial"])
        self.assertEqual(result["target_shortfall"], 0)

    def test_keyword_budget_scales_and_stays_below_request_timeout(self) -> None:
        self.assertEqual(search._keyword_search_budget(10), 165)
        self.assertEqual(search._keyword_search_budget(50), 165)
        self.assertEqual(search._keyword_search_budget(300), 240)
        self.assertEqual(search._keyword_search_budget(500), 245)

    def test_hard_timeout_returns_the_last_valid_checkpoint(self) -> None:
        def timed_out(_script_path, _timeout, _cwd, env, _tag):
            Path(env["SIOS_SEARCH_RESULT_FILE"]).write_text(
                json.dumps(
                    {
                        "success": True,
                        "posts": [{"video_id": "kept-before-timeout"}],
                        "total_fetched": 1,
                        "search_diagnostics": {"stop_reason": "in_progress"},
                    }
                ),
                encoding="utf-8",
            )
            return search.subprocess.CompletedProcess([], 124, "", "hard timeout")

        with patch.object(search, "_run_isolated_python", side_effect=timed_out):
            result = search._run_search_subprocess(
                "pass",
                timeout=1,
                tag="tt-checkpoint-contract",
            )

        self.assertTrue(result["success"])
        self.assertTrue(result["partial"])
        self.assertTrue(result["timeout_recovered"])
        self.assertEqual(result["posts"][0]["video_id"], "kept-before-timeout")
        self.assertEqual(
            result["search_diagnostics"]["stop_reason"],
            "hard_timeout_checkpoint",
        )

    def test_teardown_timeout_does_not_downgrade_a_completed_checkpoint(self) -> None:
        def timed_out(_script_path, _timeout, _cwd, env, _tag):
            Path(env["SIOS_SEARCH_RESULT_FILE"]).write_text(
                json.dumps(
                    {
                        "success": True,
                        "partial": False,
                        "target_shortfall": 0,
                        "posts": [{"video_id": "complete-before-teardown"}],
                        "search_diagnostics": {"stop_reason": "target_reached"},
                    }
                ),
                encoding="utf-8",
            )
            return search.subprocess.CompletedProcess([], 124, "", "hard timeout")

        with patch.object(search, "_run_isolated_python", side_effect=timed_out):
            result = search._run_search_subprocess(
                "pass",
                timeout=1,
                tag="tt-complete-checkpoint-contract",
            )

        self.assertFalse(result["partial"])
        self.assertTrue(result["timeout_recovered"])
        self.assertEqual(result["search_diagnostics"]["stop_reason"], "target_reached")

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

    def test_search_lane_warms_homepage_before_video_tab(self) -> None:
        with patch.dict(os.environ, {}, clear=False):
            os.environ.pop("TIKTOK_SEARCH_SKIP_WARMUP", None)
            os.environ.pop("TIKTOK_SEARCH_HOMEPAGE_WARMUP_MIN_SECONDS", None)
            os.environ.pop("TIKTOK_SEARCH_HOMEPAGE_WARMUP_MAX_SECONDS", None)
            environment = search._lane_env(
                {"session_file": "session.json", "profile_dir": "profile"},
                50,
            )

        self.assertEqual(environment["TIKTOK_SKIP_WARMUP"], "False")
        self.assertEqual(environment["TIKTOK_WARMUP_MIN"], "7")
        self.assertEqual(environment["TIKTOK_WARMUP_MAX"], "11")

    def test_search_lane_is_unattended_but_keeps_bounded_homepage_warmup(self) -> None:
        lane = {
            "id": "tt-1",
            "session_file": "session-1.json",
            "profile_dir": "profile-1",
        }

        environment = search._lane_env(lane, max_posts=20)

        self.assertEqual(environment["TIKTOK_SKIP_WARMUP"], "False")
        self.assertEqual(environment["TIKTOK_SEARCH_INTERACTIVE_CAPTCHA"], "False")


if __name__ == "__main__":
    unittest.main()
