import copy
from types import SimpleNamespace
import unittest
from unittest.mock import patch

import facebook_api_server as server


class PublicCancelApiTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.client = server.app.test_client()

    def setUp(self):
        self.original_state = copy.deepcopy(server._public_engine_state)
        api_key = "fb_test_key"
        api_hash = server._public_key_hash(api_key)
        server._public_engine_state.clear()
        server._public_engine_state.update(
            {
                "clients": {
                    "fb_client_owner": {
                        "client_uid": "fb_client_owner",
                        "status": "active",
                        "scopes": ["jobs:read"],
                        "allowed_actors": [],
                    }
                },
                "api_keys": {
                    api_hash: {
                        "client_uid": "fb_client_owner",
                        "status": "active",
                        "scopes_override": None,
                    }
                },
                "jobs": {},
                "results": {},
                "webhooks": {},
                "webhook_deliveries": {},
                "api_logs": [],
            }
        )
        self.headers = {"Authorization": f"Bearer {api_key}"}
        self.public_db = patch.object(server, "_public_db", SimpleNamespace(configured=False))
        self.save_state = patch.object(server, "_public_save_state")
        self.public_db.start()
        self.save_state.start()

    def tearDown(self):
        self.save_state.stop()
        self.public_db.stop()
        server._public_engine_state.clear()
        server._public_engine_state.update(self.original_state)

    def add_job(self, job_uid: str, *, status: str, client_uid: str = "fb_client_owner"):
        server._public_engine_state["jobs"][job_uid] = {
            "job_uid": job_uid,
            "client_uid": client_uid,
            "status": status,
        }

    def cancel(self, job_uid: str):
        return self.client.post(
            f"/api/v1/public/facebook/jobs/{job_uid}/cancel",
            headers=self.headers,
        )

    def test_cancels_owned_queued_job(self):
        self.add_job("fb_job_queued", status="queued")

        response = self.cancel("fb_job_queued")

        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["data"]["status"], "cancelled")
        self.assertEqual(server._public_engine_state["jobs"]["fb_job_queued"]["status"], "cancelled")

    def test_rejects_running_job(self):
        self.add_job("fb_job_running", status="running")

        response = self.cancel("fb_job_running")

        self.assertEqual(response.status_code, 409)
        self.assertEqual(response.get_json()["error"]["code"], "cannot_cancel")

    def test_hides_job_owned_by_another_client(self):
        self.add_job("fb_job_other", status="queued", client_uid="fb_client_other")

        response = self.cancel("fb_job_other")

        self.assertEqual(response.status_code, 404)
        self.assertEqual(response.get_json()["error"]["code"], "not_found")


if __name__ == "__main__":
    unittest.main()
