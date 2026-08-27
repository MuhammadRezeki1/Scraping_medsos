from __future__ import annotations

import json
import os
import sys
import tempfile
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


class TikTokParallelSessionTests(unittest.TestCase):
    def test_prepares_two_isolated_lanes_and_rolls_invalid_active_slot(self) -> None:
        with tempfile.TemporaryDirectory(prefix="omega-tiktok-lanes-") as directory:
            engine_dir = Path(directory)
            session_dir = engine_dir / "session"
            session_dir.mkdir(parents=True)
            pool_path = session_dir / "tt_session.pool.json"
            pool_path.write_text(
                json.dumps(
                    {
                        "version": 1,
                        "active_session_id": "tt-one",
                        "sessions": [session("tt-one"), session("tt-two")],
                    }
                ),
                encoding="utf-8",
            )

            with patch.object(search, "ENGINE_DIR", str(engine_dir)):
                lanes = search._parallel_session_lanes(2)
                search._mark_lane_invalid("tt-one", "captcha verify to continue")

            self.assertEqual(len(lanes), 2)
            self.assertNotEqual(lanes[0]["session_file"], lanes[1]["session_file"])
            self.assertTrue(all(Path(lane["session_file"]).is_file() for lane in lanes))
            updated = json.loads(pool_path.read_text(encoding="utf-8"))
            self.assertEqual(updated["active_session_id"], "tt-two")
            self.assertEqual(updated["sessions"][0]["status"], "invalid")
            active = json.loads((session_dir / "tt_session.json").read_text(encoding="utf-8"))
            self.assertEqual(active["session_id"], "tt-two")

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
