import unittest

from public_engine_db import PublicEngineDB


class CapturingPublicEngineDB(PublicEngineDB):
    def __init__(self):
        super().__init__("postgresql://example.invalid/facebook")
        self.query = ""
        self.params = ()

    def _execute_one(self, query: str, params=()):
        self.query = " ".join(query.split())
        self.params = params
        return None


class PublicEngineJobTransitionTests(unittest.TestCase):
    def test_claim_requires_queued_status(self):
        database = CapturingPublicEngineDB()

        result = database.claim_queued_job("fb_job_123", "worker-1")

        self.assertIsNone(result)
        self.assertIn("WHERE job_uid=%s AND status='queued'", database.query)
        self.assertEqual(database.params, ("worker-1", "fb_job_123"))

    def test_cancel_requires_owner_and_queued_status(self):
        database = CapturingPublicEngineDB()

        result = database.cancel_queued_job("fb_job_123", "fb_client_123")

        self.assertIsNone(result)
        self.assertIn("owner.client_uid=%s", database.query)
        self.assertIn("j.status='queued'", database.query)
        self.assertEqual(database.params, ("fb_job_123", "fb_client_123"))


if __name__ == "__main__":
    unittest.main()
