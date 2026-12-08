"""Offline current ownership diagnosis; never invoke a real consumer or API."""
import contextlib
import copy
import io
import json
import os
import sys
import subprocess
import unittest
from unittest.mock import patch

import test_update
from test_update import ACCOUNT, NAMESPACE, SCRIPT


class OwnershipStatusTests(unittest.TestCase):
    def setUp(self):
        self.fixture = test_update.UpdateTests()
        self.fixture.setUp()
        self.m = self.fixture.m

    def diagnose(self, api=None):
        self.assertTrue(callable(getattr(self.m, "ownership_status", None)),
                        "read-only ownership diagnosis missing")
        with patch.object(self.m, "consume", side_effect=AssertionError("consumer forbidden")):
            return self.m.ownership_status(api or self.fixture.api, ACCOUNT)

    def test_success_uses_existing_predicates_and_only_four_gets(self):
        result = self.diagnose()
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result["reason"], "OWNERSHIP_VERIFIED")
        self.assertEqual([x["stage"] for x in result["checks"]],
                         ["account-subdomain", "settings", "namespaces", "switches"])
        self.assertEqual(len(self.fixture.calls), 4)
        self.assertNotIn(NAMESPACE, json.dumps(result))

    def test_each_gate_reports_current_stage_without_leaking_values(self):
        cases = [
            ("/workers/subdomain", {"subdomain": "SECRET"}, "account-subdomain", "ACCOUNT_SUBDOMAIN"),
            ("/settings", {"compatibility_date": "SECRET"}, "settings", "TARGET_SETTINGS"),
            ("/settings", dict(self.fixture.settings, bindings=[]), "settings", "TARGET_BINDINGS"),
            ("/namespaces?", {"result": [], "result_info": {}}, "namespaces", "NAMESPACE_INVENTORY"),
            ("/namespaces?", {"result": [dict(self.fixture.namespace, script="SECRET")],
              "result_info": dict(page=1, per_page=100, count=1, total_count=1)},
             "namespaces", "NAMESPACE_OWNER"),
            ("/meteoradar/subdomain", {"enabled": "SECRET", "previews_enabled": False},
             "switches", "PUBLIC_SWITCHES_UNVERIFIED"),
        ]
        for suffix, data, stage, reason in cases:
            def api(method, path, **kw):
                if suffix in path:
                    return copy.deepcopy(data)
                return self.fixture.api(method, path, **kw)
            with self.subTest(stage=stage, reason=reason):
                result = self.diagnose(api)
                self.assertEqual((result["status"], result["stage"], result["reason"]),
                                 ("BLOCKED", stage, reason))
                self.assertEqual(result["checks"][-1]["stage"], stage)
                self.assertNotIn("SECRET", json.dumps(result))

    def test_api_exceptions_are_fixed_code_at_each_stage(self):
        for suffix, stage in [("/workers/subdomain", "account-subdomain"),
                ("/settings", "settings"), ("/namespaces?", "namespaces"),
                ("/meteoradar/subdomain", "switches")]:
            def api(method, path, **kw):
                if suffix in path:
                    raise ValueError("SECRET")
                return self.fixture.api(method, path, **kw)
            with self.subTest(stage=stage):
                result = self.diagnose(api)
                self.assertEqual((result["stage"], result["reason"]),
                                 (stage, "API_UNAVAILABLE_OR_MALFORMED"))
                self.assertNotIn("SECRET", json.dumps(result))

    def test_safe_shape_and_bounded_numeric_pagination(self):
        result = self.diagnose()
        settings = result["checks"][1]
        self.assertEqual(settings["fields"]["bindings"],
                         {"present": True, "expected_type": "array", "actual_type": "array"})
        self.assertEqual(settings["binding_count"], 3)
        self.assertTrue(settings["bindings"]["UPSTREAM_BUDGET"]["fields"]["namespace_id"]["present"])
        self.assertEqual(result["checks"][2]["pagination"]["page"], 1)
        self.assertTrue(result["checks"][2]["matched_namespace"])
        def api(method, path, **kw):
            if "/namespaces?" in path:
                return {"result": [{"id": "FOREIGN_SECRET", "script": "FOREIGN_SECRET"}],
                        "result_info": {"page": "SECRET", "per_page": True,
                                       "count": -100, "total_count": 10**50,
                                       "SECRET": "SECRET"}}
            return self.fixture.api(method, path, **kw)
        result = self.diagnose(api)
        self.assertEqual(result["checks"][-1]["pagination"], {})
        self.assertNotIn("SECRET", json.dumps(result))
        self.assertNotIn(str(10**50), json.dumps(result))

    def test_allowlist_rejects_mutation_and_unknown_paths_before_transport(self):
        self.assertTrue(callable(getattr(self.m, "ownership_status", None)))
        bad = [("POST", "/accounts/" + ACCOUNT + "/workers/scripts/meteoradar/subdomain", {}),
               ("GET", "/graphql", None),
               ("GET", "/accounts/" + ACCOUNT + "/workers/durable_objects/namespaces?page=11&per_page=100", None)]
        for method, path, body in bad:
            def owner(api, account):
                api(method, path, body)
            with self.subTest(method=method, path=path), patch.object(
                    self.m, "existing_owner", side_effect=owner), patch.object(
                    self.m, "api_request") as transport:
                result = self.m.ownership_status(transport, ACCOUNT)
                self.assertEqual(result["reason"], "DIAGNOSTIC_REQUEST_REJECTED")
                transport.assert_not_called()

    def test_workflow_guard_accepts_only_trusted_ownership_status(self):
        workflow = (SCRIPT.parents[2] / ".github/workflows/meteoradar-release.yml").read_text()
        guard = workflow.split("        run: |\n", 1)[1].split("\n\n", 1)[0]
        guard = "\n".join(line[10:] for line in guard.splitlines())
        env = dict(PATH="/usr/bin:/bin", MODE="ownership-status",
                   REQUESTED_SHA="0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51",
                   GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REPOSITORY="IIAKG1991/meteoradar",
                   GITHUB_REF="refs/heads/main", GITHUB_SHA="a"*40, GITHUB_WORKFLOW_SHA="a"*40)
        for changes in ({}, {"MODE": "unknown"}, {"GITHUB_EVENT_NAME": "push"},
                        {"GITHUB_REPOSITORY": "other/repo"}, {"GITHUB_REF": "refs/heads/other"},
                        {"GITHUB_WORKFLOW_SHA": "b"*40}, {"REQUESTED_SHA": "b"*40}):
            with self.subTest(changes=changes):
                result = subprocess.run(["bash", "-c", guard], env=dict(env, **changes),
                                        capture_output=True, timeout=5)
                self.assertEqual(result.returncode == 0, not changes)

    def test_malformed_binding_name_is_sanitized_without_changing_predicates(self):
        self.fixture.settings["bindings"][0]["name"] = ["SECRET"]
        result = self.diagnose()
        self.assertEqual(result["reason"], "OWNERSHIP_RESPONSE_MALFORMED")
        self.assertEqual(result["stage"], "settings")
        self.assertNotIn("SECRET", json.dumps(result))

    def test_pagination_retains_only_bounded_target_evidence(self):
        entries = [dict(id="FOREIGN_SECRET" + str(n)) for n in range(100)] + [self.fixture.namespace]
        def api(method, path, **kw):
            if "/namespaces?" not in path:
                return self.fixture.api(method, path, **kw)
            self.assertEqual(method, "GET")
            self.assertEqual(kw, {"envelope": True})
            page = int(path.split("page=")[1].split("&")[0])
            result = entries[(page-1)*100:page*100]
            return {"result": result, "result_info": dict(page=page, per_page=100,
                    count=len(result), total_count=101, total_pages=2)}
        result = self.diagnose(api)
        self.assertEqual(result["status"], "PASS")
        self.assertEqual([x["pagination"]["page"] for x in result["checks"]
                          if x["stage"] == "namespaces"], [1, 2])
        self.assertNotIn("FOREIGN_SECRET", json.dumps(result))
        self.assertNotIn(NAMESPACE, json.dumps(result))

    def test_cli_guards_and_nonzero_failure_without_consumer(self):
        revision = "c" * 40
        env = dict(GITHUB_EVENT_NAME="workflow_dispatch", GITHUB_REF="refs/heads/main",
                   GITHUB_SHA=revision, GITHUB_WORKFLOW_SHA=revision,
                   CLOUDFLARE_ACCOUNT_ID=ACCOUNT, CLOUDFLARE_API_TOKEN="SECRET")
        variants = [({}, 0), ({"GITHUB_EVENT_NAME": "push"}, 2),
                    ({"GITHUB_REF": "refs/heads/other"}, 2),
                    ({"GITHUB_WORKFLOW_SHA": "d"*40}, 2),
                    ({"CLOUDFLARE_ACCOUNT_ID": "a"*32}, 2),
                    ({"CLOUDFLARE_API_TOKEN": ""}, 2),
                    ({"CLOUDFLARE_API_TOKEN": "bad\nvalue"}, 2)]
        for changes, expected in variants:
            output = io.StringIO()
            def request(method, path, body, token, **kw):
                return self.fixture.api(method, path, body, **kw)
            with self.subTest(changes=changes), patch.dict(os.environ, dict(env, **changes), clear=True), patch.object(
                    sys, "argv", [str(SCRIPT), "ownership-status"]), patch.object(
                    self.m.subprocess, "check_output", return_value=revision), patch.object(
                    self.m, "api_request", side_effect=request) as transport, patch.object(
                    self.m, "consume") as consume, contextlib.redirect_stdout(output):
                self.assertEqual(self.m.main(), expected)
                consume.assert_not_called()
                if changes:
                    transport.assert_not_called()
                else:
                    self.assertEqual(json.loads(output.getvalue())["status"], "PASS")
            self.assertNotIn("SECRET", output.getvalue())
        output = io.StringIO()
        with patch.dict(os.environ, env, clear=True), patch.object(
                sys, "argv", [str(SCRIPT), "ownership-status"]), patch.object(
                self.m.subprocess, "check_output", return_value=revision), patch.object(
                self.m, "api_request", side_effect=OSError("SECRET")), contextlib.redirect_stdout(output):
            self.assertEqual(self.m.main(), 2)
        self.assertEqual(json.loads(output.getvalue())["stage"], "account-subdomain")
        self.assertNotIn("SECRET", output.getvalue())
