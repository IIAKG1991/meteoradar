"""Offline UPDATE regressions; no live API or real Wrangler invocation."""
import copy
import importlib.util
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "release.py"
ACCOUNT = "06d8e4b616c7e228907f47e9e7e723ab"
NAMESPACE = "1234567890abcdef1234567890abcdef"
DIGEST = "990cfba009e092f789fc519ad8288d62aa36257da2f6b2595a04e5a50bbd839b"


class UpdateTests(unittest.TestCase):
    def setUp(self):
        spec = importlib.util.spec_from_file_location("release", SCRIPT)
        self.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.m)
        self.run = dict(id=48082029844, run_attempt=1,
            head_sha="fe30569923c03a05e500a212b75a8eff9ad0b1d3", head_branch="main",
            event="workflow_dispatch", status="completed", conclusion="success",
            path=".github/workflows/meteoradar-release.yml",
            repository={"full_name": "IIAKG1991/meteoradar"})
        self.asset = dict(id=16177912470, name="meteoradar-48082029844-1",
            expired=False, size_in_bytes=793286, workflow_run={
                "id": 48082029844, "head_sha": self.run["head_sha"], "head_branch": "main"})
        self.settings = dict(compatibility_date="2026-01-14", compatibility_flags=[],
            bindings=[{"name": "ASSETS", "type": "assets"},
                      {"name": "UPSTREAM_LIMITS", "type": "plain_text",
                       "text": '{"minute":300,"hour":2500,"day":9000}'},
                      {"name": "UPSTREAM_BUDGET", "type": "durable_object_namespace",
                       "class_name": "UpstreamBudget", "namespace_id": NAMESPACE}])
        self.namespace = {"id": NAMESPACE, "script": "meteoradar",
                          "class": "UpstreamBudget", "use_sqlite": True}
        self.calls = []
        self.after = False

    def api(self, method, path, body=None, **kw):
        self.calls.append((method, path, body))
        self.assertEqual(method, "GET")
        self.assertTrue(path.startswith("/accounts/" + ACCOUNT + "/"))
        if path.endswith("/workers/subdomain"):
            return {"subdomain": "iiakg"}
        if path.endswith("/settings"):
            return copy.deepcopy(self.settings)
        if path.endswith("/subdomain"):
            return {"enabled": True, "previews_enabled": False}
        if "/durable_objects/namespaces?" in path:
            return {"result": [self.namespace], "result_info":
                    {"page": 1, "per_page": 100, "count": 1, "total_count": 1}}
        self.fail("unexpected endpoint")

    def deploy(self, consumer=None):
        with patch.object(self.m.artifact, "verify") as verify, patch.object(
                self.m, "consume", side_effect=consumer) as consume:
            result = self.m.deploy_artifact(self.api, Path("/release"),
                Path("/node"), Path("/wrangler"), ACCOUNT, "fake")
            verify.assert_called_with(Path("/release"), DIGEST)
            consume.assert_called_once_with(Path("/release"), DIGEST, Path("/node"),
                                           Path("/wrangler"), ACCOUNT, "fake")
            return result

    def test_accepts_only_exact_completed_build_and_asset(self):
        self.m.verify_source(self.run, self.asset)
        for key, wrong in dict(id=48057359819, run_attempt=2, head_sha="a"*40,
            head_branch="other", event="push", status="in_progress", conclusion="failure",
            path="other", repository={"full_name":"other/repo"}).items():
            run = dict(self.run, **{key: wrong})
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.m.verify_source(run, self.asset)
        for key, wrong in dict(id=16166490851, expired=True, name="other", size_in_bytes=0,
                              workflow_run={"id": 1, "head_sha": "a"*40}).items():
            with self.subTest(key=key), self.assertRaises(ValueError):
                self.m.verify_source(self.run, dict(self.asset, **{key: wrong}))

    def test_update_preserves_namespace_without_historical_version_or_migration_tag(self):
        result = self.deploy()
        self.assertEqual(result["namespace_before"], NAMESPACE)
        self.assertEqual(result["namespace_after"], NAMESPACE)
        self.assertEqual(result["consumer_result"], "PASS")
        self.assertEqual(result["switches"], {"enabled": True, "previews_enabled": False})
        self.assertEqual(len(self.calls), 8)
        self.assertNotIn("unused", json.dumps(result))

    def test_wrong_account_blocks_before_any_network_or_consumer(self):
        with patch.object(self.m, "consume") as consume, self.assertRaises(ValueError):
            self.m.deploy_artifact(self.api, Path("/release"), Path("/node"), Path("/w"),
                                   "a"*32, "fake")
        consume.assert_not_called()
        self.assertEqual(self.calls, [])

    def test_settings_mismatch_blocks_before_write(self):
        variants = [None, {}, dict(self.settings, compatibility_date="2026-01-15"),
                    dict(self.settings, compatibility_flags=["nodejs_compat"])]
        for field, value in [("script_name", "foreign"), ("environment", "prod"),
                             ("dispatch_namespace", "foreign"), ("namespace_id", ""),
                             ("class_name", "Other"), ("type", "other")]:
            settings = copy.deepcopy(self.settings)
            settings["bindings"][2][field] = value
            variants.append(settings)
        for bindings in [self.settings["bindings"][:2],
                         self.settings["bindings"] + [{"type":"secret_text","name":"EXTRA"}]]:
            variants.append(dict(self.settings, bindings=bindings))
        for settings in variants:
            with self.subTest(settings=settings), patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
                self.settings = settings
                with self.assertRaises(ValueError):
                    self.m.deploy_artifact(self.api, Path("/release"), Path("/n"),
                                           Path("/w"), ACCOUNT, "fake")
                consume.assert_not_called()

    def test_namespace_mismatch_or_partial_page_blocks_write(self):
        for key, value in [("script", "foreign"), ("class", "Other"),
                           ("use_sqlite", False), ("id", "other")]:
            original = self.namespace
            self.namespace = dict(original, **{key: value})
            with self.subTest(key=key), patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
                with self.assertRaises(ValueError):
                    self.m.deploy_artifact(self.api, Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
                consume.assert_not_called()
            self.namespace = original
        with self.assertRaises(ValueError):
            self.m.verify_namespaces(lambda *a, **k: {"result":[self.namespace]},
                                     ACCOUNT, NAMESPACE)

    def test_namespace_change_after_consume_never_retries(self):
        def changed(*args):
            self.settings["bindings"][2]["namespace_id"] = "b"*32
            self.namespace["id"] = "b"*32
        with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume", side_effect=changed) as consume:
            with self.assertRaisesRegex(ValueError, "UPDATE_UNCONFIRMED") as caught:
                self.m.deploy_artifact(self.api, Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
            consume.assert_called_once()
            self.assertEqual(caught.exception.receipt["namespace_after"], "b"*32)

    def test_denied_api_and_ambiguous_consumer_never_retry(self):
        with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
            with self.assertRaises(OSError):
                self.m.deploy_artifact(lambda *a, **k: (_ for _ in ()).throw(OSError("SECRET")),
                    Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
            consume.assert_not_called()
        with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume", side_effect=TimeoutError("SECRET")) as consume:
            with self.assertRaisesRegex(ValueError, "UPDATE_UNCONFIRMED"):
                self.m.deploy_artifact(self.api, Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
            consume.assert_called_once()

    def test_bounded_complete_pagination_and_duplicate_rejection(self):
        pages = []
        entries = [dict(id=str(n)) for n in range(100)] + [self.namespace]
        def api(method, path, **kw):
            page = int(path.split("page=")[1].split("&")[0])
            pages.append(page)
            result = entries[(page-1)*100:page*100]
            return {"result": result, "result_info": dict(page=page, per_page=100,
                count=len(result), total_count=101, total_pages=2)}
        self.m.verify_namespaces(api, ACCOUNT, NAMESPACE)
        self.assertEqual(pages, [1, 2])
        entries[-1] = entries[0]
        with self.assertRaises(ValueError):
            self.m.verify_namespaces(api, ACCOUNT, NAMESPACE)
        with self.assertRaises(ValueError):
            self.m.verify_namespaces(lambda *a, **k: {"result": [], "result_info":
                dict(page=1, per_page=100, count=0, total_count=1001)}, ACCOUNT, NAMESPACE)

    def test_api_pagination_envelope_preserves_metadata_and_rejects_oversize(self):
        with patch.object(self.m.urllib.request, "build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            body = {"success":True, "errors":[], "result":[],
                    "result_info":{"page":1,"per_page":100,"count":0,"total_count":0}}
            response.read.return_value = json.dumps(body).encode()
            self.assertEqual(self.m.api_request("GET", "/unused", None, "fake", envelope=True), body)
            response.read.return_value = b" " * 2_000_001
            with self.assertRaises(ValueError):
                self.m.api_request("GET", "/unused", None, "fake", envelope=True)

    def test_uncertain_update_receipt_keeps_only_allowlisted_evidence(self):
        with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume",
                side_effect=TimeoutError("SECRET")) as consume:
            try:
                self.m.deploy_artifact(self.api, Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
                self.fail("uncertain mutation accepted")
            except ValueError as error:
                self.assertEqual(error.receipt, {"namespace_before": NAMESPACE,
                    "namespace_after": None, "consumer_result": "UNKNOWN", "switches": None,
                    "status": "UNCONFIRMED"})
                self.assertNotIn("SECRET", str(error))
            consume.assert_called_once()

    def test_bad_switches_block_before_consumer(self):
        for switches in ({}, {"enabled": False, "previews_enabled": False},
                         {"enabled": True, "previews_enabled": True}):
            def api(method, path, **kw):
                if path.endswith("/meteoradar/subdomain"):
                    return switches
                return self.api(method, path, **kw)
            with self.subTest(switches=switches), patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
                with self.assertRaises(ValueError):
                    self.m.deploy_artifact(api, Path("/r"), Path("/n"), Path("/w"), ACCOUNT, "fake")
                consume.assert_not_called()

    def test_cli_prints_allowlisted_receipt_and_nonzero_on_uncertainty(self):
        import contextlib
        import io
        import os
        import sys
        revision = "c" * 40
        with tempfile.TemporaryDirectory() as tmp:
            run, asset = Path(tmp) / "run.json", Path(tmp) / "asset.json"
            run.write_text(json.dumps(self.run))
            asset.write_text(json.dumps(self.asset))
            for uncertain in (False, True):
                output = io.StringIO()
                receipt = {"namespace_before": NAMESPACE, "namespace_after": NAMESPACE,
                    "consumer_result": "PASS", "switches": {"enabled":True,"previews_enabled":False},
                    "status": "PASS"}
                if uncertain:
                    receipt.update(namespace_after=None, consumer_result="UNKNOWN",
                                   switches=None, status="UNCONFIRMED")
                with self.subTest(uncertain=uncertain), patch.dict(os.environ, {
                    "GITHUB_EVENT_NAME": "workflow_dispatch", "GITHUB_REF": "refs/heads/main",
                    "GITHUB_SHA": revision, "GITHUB_WORKFLOW_SHA": revision,
                    "GITHUB_RUN_ID": "123", "GITHUB_RUN_ATTEMPT": "1",
                    "CLOUDFLARE_ACCOUNT_ID": ACCOUNT, "CLOUDFLARE_API_TOKEN": "SECRET"
                }, clear=True), patch.object(sys, "argv", [str(SCRIPT), "deploy",
                    "--root", "/release", "--node", "/node", "--wrangler", "/wrangler",
                    "--run", str(run), "--asset", str(asset)]), patch.object(
                    self.m.subprocess, "check_output", return_value=revision), patch.object(
                    self.m, "deploy_artifact", return_value=receipt,
                    side_effect=self.m.UpdateUnconfirmed(receipt) if uncertain else None), contextlib.redirect_stdout(output):
                    self.assertEqual(self.m.main(), 2 if uncertain else 0)
                data = json.loads(output.getvalue())
                self.assertEqual(set(data), {"utc","run","attempt","service_sha","product_sha",
                    "build_run","build_attempt","build_service_sha","artifact_id","manifest_sha256",
                    "verified_account","target", "namespace_before","namespace_after",
                    "consumer_result","switches","status"})
                self.assertEqual(data["manifest_sha256"], DIGEST)
                self.assertEqual(data["service_sha"], revision)
                self.assertEqual(data["status"], "UNCONFIRMED" if uncertain else "PASS")
                self.assertNotIn("SECRET", output.getvalue())
