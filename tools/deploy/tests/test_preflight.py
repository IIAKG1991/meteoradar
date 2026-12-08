import importlib.util
import json
from pathlib import Path
import subprocess
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "preflight.py"
ACCOUNT = "a" * 32
SHA = "cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe"


class PreflightTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.is_file(), "preflight implementation is missing")
        spec = importlib.util.spec_from_file_location("preflight", SCRIPT)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.responses = [
            (200, {"success": True, "errors": [], "result": {"status": "active"}}),
            (200, {"success": True, "errors": [], "result": {"id": ACCOUNT}}),
            (200, {"success": True, "errors": [], "result": []}),
            (200, {"success": True, "errors": [], "result": {"subdomain": "example"}}),
        ]

    def run_fixture(self):
        calls = []
        def get(path):
            calls.append(path)
            return self.responses[len(calls) - 1]
        result = self.module.assess(get, ACCOUNT)
        self.assertTrue(all(path.startswith("/accounts/" + ACCOUNT) for path in calls))
        return result

    def test_available_name_does_not_prove_free_plan_or_capacity(self):
        result = self.run_fixture()
        self.assertEqual(result["status"], "BLOCKED")
        for key in ("workers_free", "sqlite_do", "account_quotas", "routes", "capacity_two_users"):
            self.assertEqual(result["checks"][key]["status"], "UNVERIFIED")
        self.assertEqual(result["checks"]["target_name"]["status"], "PASS")

    def test_auth_failure_sanitizes_remote_text_and_stops(self):
        self.responses = [(403, {"errors": [{"code": 10000, "message": "SECRET account data"}]})]
        result = self.run_fixture()
        self.assertEqual(result["checks"]["token"]["status"], "UNVERIFIED")
        self.assertEqual(result["checks"]["token"]["error_codes"], [10000])
        self.assertNotIn("SECRET", json.dumps(result))

    def test_token_must_be_active(self):
        self.responses[0][1]["result"]["status"] = "expired"
        self.assertEqual(self.run_fixture()["checks"]["token"]["status"], "FAIL")

    def test_malformed_and_unsuccessful_responses_block(self):
        for body in (None, [], {}, {"success": True}, {"success": False, "result": {}},
                     {"success": True, "result": {}, "errors": [{"code": 1}]}):
            with self.subTest(body=body):
                self.responses[0] = (200, body)
                self.assertEqual(self.run_fixture()["checks"]["token"]["status"], "UNVERIFIED")

    def test_account_identity_must_match(self):
        self.responses[1][1]["result"]["id"] = "b" * 32
        self.assertEqual(self.run_fixture()["checks"]["account"]["status"], "FAIL")

    def test_name_collision_blocks(self):
        self.responses[2][1]["result"] = [{"id": "meteoradar"}]
        self.assertEqual(self.run_fixture()["checks"]["target_name"]["status"], "FAIL")

    def test_complete_one_page_inventory_is_accepted(self):
        self.responses[2][1].update(result=[{"id": "other"}], result_info={
            "count": 1, "total_count": 1, "page": 1, "total_pages": 1, "per_page": 100})
        self.assertEqual(self.run_fixture()["checks"]["target_name"]["status"], "PASS")

    def test_incomplete_inconsistent_and_malformed_pagination_blocks(self):
        valid = {"count": 0, "total_count": 0, "page": 1, "total_pages": 1}
        cases = [None, {}, [], {"cursor": "next"}, dict(valid, total_count=1),
                 dict(valid, total_pages=2), dict(valid, page=2), dict(valid, count=True),
                 dict(valid, count=-1), dict(valid, per_page=0), dict(valid, count="0"),
                 dict(valid, cursors={"after": "next"})]
        for info in cases:
            with self.subTest(info=info):
                self.responses[2][1]["result_info"] = info
                self.assertEqual(self.run_fixture()["checks"]["target_name"]["status"], "UNVERIFIED")

    def test_missing_inventory_is_not_empty(self):
        self.responses[2][1]["result"] = {}
        self.assertEqual(self.run_fixture()["checks"]["target_name"]["status"], "UNVERIFIED")

    def test_missing_subdomain_blocks(self):
        self.responses[3][1]["result"] = {}
        self.assertEqual(self.run_fixture()["checks"]["subdomain"]["status"], "UNVERIFIED")

    def test_guard_rejects_sha_mode_and_untrusted_workflow(self):
        valid = dict(sha=SHA, head=SHA, mode="preflight", ref="refs/heads/main",
                     revision="b" * 40, workflow_revision="b" * 40)
        self.assertIsNone(self.module.guard(**valid))
        self.assertIsNone(self.module.guard(**(valid | {"mode": "ready"})))
        self.assertIsNone(self.module.guard(**(valid | {"mode": "build"})))
        for field, value in (("sha", SHA.upper()), ("sha", "0" * 40), ("head", "0" * 40),
                             ("mode", "other"), ("ref", "refs/heads/product"),
                             ("workflow_revision", "c" * 40), ("revision", "")):
            with self.subTest(field=field):
                self.assertIsNotNone(self.module.guard(**(valid | {field: value})))

    def test_deploy_refuses_before_credentials_or_network(self):
        result = subprocess.run([sys.executable, str(SCRIPT), "--mode", "deploy", "--sha", SHA],
                                env={}, capture_output=True, text=True)
        self.assertEqual(result.returncode, 2)
        self.assertIn("DEPLOY_DISABLED", result.stdout)
        self.assertEqual(result.stderr, "")


if __name__ == "__main__":
    unittest.main()
