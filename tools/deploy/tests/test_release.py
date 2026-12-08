import importlib.util
import json
import io
from pathlib import Path
import tempfile
import subprocess
import unittest
from unittest.mock import patch

SCRIPT = Path(__file__).resolve().parents[1] / "release.py"


class ReleaseTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.exists(), "release consumer missing")
        spec = importlib.util.spec_from_file_location("release", SCRIPT)
        self.m = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.m)

    def test_manual_off_only_changes_target_subdomain_and_reads_back(self):
        calls = []
        def api(method, path, body=None):
            calls.append((method, path, body))
            return {"enabled": False, "previews_enabled": False}
        self.m.manual_off(api, "a" * 32)
        path = "/accounts/" + "a" * 32 + "/workers/scripts/meteoradar/subdomain"
        self.assertEqual(calls, [
            ("POST", path, {"enabled": False, "previews_enabled": False}),
            ("GET", path, None)])

    def test_status_is_get_only_and_exposes_only_boolean_switches(self):
        self.assertTrue(hasattr(self.m, "public_status"), "GET-only status missing")
        calls = []
        def api(method, path, body=None):
            calls.append((method, path, body))
            return {"enabled": True, "previews_enabled": False, "extra": "SECRET"}
        result = self.m.public_status(api, "a" * 32)
        self.assertEqual(result, {"enabled": True, "previews_enabled": False})
        self.assertEqual(calls, [("GET", "/accounts/" + "a" * 32
                                + "/workers/scripts/meteoradar/subdomain", None)])

    def test_public_switches_missing_or_wrong_fail_closed(self):
        for result in ({}, {"enabled": True}, {"enabled": True, "previews_enabled": True},
                       {"enabled": 1, "previews_enabled": False}):
            with self.subTest(result=result), self.assertRaises(ValueError):
                self.m.verify_public(lambda *args: result, "a" * 32, True)

    def test_single_workers_dev_with_previews_off(self):
        self.m.verify_public(lambda *args: {"enabled": True, "previews_enabled": False},
                             "a" * 32, True)

    def test_invalid_account_never_calls_api(self):
        with self.assertRaises(ValueError):
            self.m.manual_off(lambda *args: self.fail("unexpected request"), "../other")

    def test_consumer_verifies_manifest_before_launch_and_uses_local_no_bundle(self):
        with tempfile.TemporaryDirectory() as tmp:
            root = Path(tmp) / "release"
            (root / "bundle").mkdir(parents=True)
            (root / "dist").mkdir()
            (root / "bundle/worker.js").write_text("export default {};")
            (root / "dist/index.html").write_text("ok")
            artifact = self.m.artifact
            (root / "wrangler.json").write_text(json.dumps(artifact.release_config()))
            digest = artifact.seal(root, "cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe", "v24.1.0")
            wrangler = Path(tmp) / "wrangler"
            (wrangler / "bin").mkdir(parents=True)
            (wrangler / "package.json").write_text('{"version":"4.170.0"}')
            (wrangler / "bin/wrangler.js").write_text("// preinstalled fixture")
            node = Path(tmp) / "node"
            output = Path(tmp) / "launch.json"
            node.write_text("#!/usr/bin/python3\nimport os,sys,json\n"
                            + "open(" + repr(str(output)) + ",'w').write(json.dumps("
                            + "{'args':sys.argv[1:],'env':dict(os.environ)}))\n")
            node.chmod(0o700)
            self.m.consume(root, digest, node, wrangler, "a" * 32, "fake-token")
            result = json.loads(output.read_text())
            self.assertEqual(result["args"], [str(wrangler / "bin/wrangler.js"),
                "deploy", "--config", str(root / "wrangler.json"), "--no-bundle"])
            self.assertNotIn("NODE_OPTIONS", result["env"])
            self.assertIn("HOME", result["env"], "consumer must isolate Wrangler HOME")
            self.assertTrue(Path(result["env"]["HOME"]).is_absolute())
            self.assertFalse(Path(result["env"]["HOME"]).exists(), "temporary HOME must be cleaned")
            self.assertEqual(result["env"]["CLOUDFLARE_ACCOUNT_ID"], "a" * 32)
            output.unlink()
            (root / "bundle/worker.js").write_text("tampered")
            with self.assertRaises(ValueError):
                self.m.consume(root, digest, node, wrangler, "a" * 32, "fake-token")
            self.assertFalse(output.exists())

    def test_cli_deploy_and_untrusted_manual_off_stop_before_network(self):
        for mode in ("deploy", "manual-off", "status"):
            result = subprocess.run(["python3", "-B", "-I", str(SCRIPT), mode],
                env={"PATH": "/usr/bin:/bin", "CLOUDFLARE_API_TOKEN": "DO_NOT_PRINT"},
                capture_output=True, text=True, timeout=5)
            self.assertEqual(result.returncode, 2)
            self.assertIn("BLOCKED", result.stdout)
            self.assertNotIn("DO_NOT_PRINT", result.stdout + result.stderr)

    def test_api_errors_never_expose_remote_text(self):
        with patch.object(self.m.urllib.request, "build_opener",
                          side_effect=OSError("SECRET")):
            with self.assertRaisesRegex(ValueError, "^API_UNAVAILABLE_OR_MALFORMED$"):
                self.m.api_request("GET", "/accounts/" + "a" * 32, None, "fake")

    def source(self):
        return (
            {"id": 48057359819, "head_sha": "122f5a0c7da0246847a120bf2689168567513c9c",
             "head_branch": "main", "event": "workflow_dispatch", "status": "completed",
             "conclusion": "success", "path": ".github/workflows/meteoradar-release.yml",
             "run_attempt": 1, "repository": {"full_name": "IIAKG1991/meteoradar"}},
            {"id": 16166490851, "expired": False, "name": "meteoradar-48057359819-1",
             "workflow_run": {"id": 48057359819, "head_sha": "122f5a0c7da0246847a120bf2689168567513c9c"}}
        )

    def test_source_rejects_wrong_run_artifact_expiry_and_revision(self):
        self.assertTrue(hasattr(self.m, "verify_source"), "immutable source gate missing")
        run, asset = self.source()
        self.m.verify_source(run, asset)
        for obj, key, wrong in ((run, "id", 1), (run, "head_sha", "a"*40),
                                (run, "conclusion", "failure"), (run, "event", "pull_request"),
                                (asset, "id", 2), (asset, "expired", True)):
            old = obj[key]
            obj[key] = wrong
            with self.assertRaises(ValueError):
                self.m.verify_source(run, asset)
            obj[key] = old

    def test_deploy_checks_identity_collision_and_readback(self):
        self.assertTrue(hasattr(self.m, "deploy_artifact"), "authorized consumer missing")
        calls = []
        def api(method, path, body=None, **kwargs):
            calls.append(path)
            if path.endswith("/workers/subdomain"):
                return {"subdomain": "iiakg"}
            if path.endswith("/settings"):
                return None
            return {"enabled": True, "previews_enabled": False}
        with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
            self.m.deploy_artifact(api, Path("/release"), Path("/node"), Path("/wrangler"),
                                   "a"*32, "fake")
            consume.assert_called_once()
        self.assertEqual(calls, [
            "/accounts/"+"a"*32+"/workers/subdomain",
            "/accounts/"+"a"*32+"/workers/scripts/meteoradar/settings",
            "/accounts/"+"a"*32+"/workers/subdomain",
            "/accounts/"+"a"*32+"/workers/scripts/meteoradar/subdomain"])

    def test_deploy_never_overwrites_or_uses_other_subdomain(self):
        self.assertTrue(hasattr(self.m, "deploy_artifact"), "authorized consumer missing")
        for identity, existing in (("other", None), ("iiakg", {}), ("iiakg", {"bindings": []})):
            def api(method, path, body=None, **kwargs):
                return {"subdomain": identity} if path.endswith("/workers/subdomain") else existing
            with patch.object(self.m.artifact, "verify"), patch.object(self.m, "consume") as consume:
                with self.assertRaises(ValueError):
                    self.m.deploy_artifact(api, Path("/release"), Path("/node"), Path("/wrangler"),
                                           "a"*32, "fake")
                consume.assert_not_called()


    def test_only_explicit_missing_script_404_allows_creation(self):
        path = "/accounts/"+"a"*32+"/workers/scripts/meteoradar/settings"
        for status, code, allowed in ((404, 10007, True), (403, 10007, False),
                                      (404, 10000, False), (500, 10007, False)):
            error = self.m.urllib.error.HTTPError("https://unused", status, "SECRET", {},
                io.BytesIO(json.dumps({"success": False, "errors": [{"code": code}]}).encode()))
            with patch.object(self.m.urllib.request, "build_opener") as opener:
                opener.return_value.open.side_effect = error
                if allowed:
                    self.assertIsNone(self.m.api_request("GET", path, None, "fake", allow_missing=True))
                else:
                    with self.assertRaisesRegex(ValueError, "^API_UNAVAILABLE_OR_MALFORMED$"):
                        self.m.api_request("GET", path, None, "fake", allow_missing=True)

    def test_successful_null_settings_is_not_absence(self):
        with patch.object(self.m.urllib.request, "build_opener") as opener:
            response = opener.return_value.open.return_value.__enter__.return_value
            response.status = 200
            response.read.return_value = b'{"success":true,"errors":[],"result":null}'
            with self.assertRaises(ValueError):
                self.m.api_request("GET", "/accounts/"+"a"*32+
                    "/workers/scripts/meteoradar/settings", None, "fake", allow_missing=True)
