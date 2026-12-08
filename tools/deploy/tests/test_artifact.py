import importlib.util
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "artifact.py"


class ArtifactTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.is_file(), "sealed release artifact implementation is missing")
        spec = importlib.util.spec_from_file_location("artifact", SCRIPT)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        (self.root / "bundle").mkdir()
        (self.root / "bundle/worker.js").write_text("export default {};")
        (self.root / "dist").mkdir()
        (self.root / "dist/index.html").write_text("<html></html>")
        (self.root / "wrangler.json").write_text(json.dumps(self.module.release_config()))

    def test_seal_requires_actual_approved_sha_and_records_resolved_node(self):
        for sha, node in [("0" * 40, "v24.1.0"), ("0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "24"),
                          ("0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v22.1.0")]:
            with self.subTest(sha=sha, node=node), self.assertRaises(ValueError):
                self.module.seal(self.root, sha, node)
        self.assertTrue(hasattr(self.module, "checkout_sha"), "checkout-derived SHA missing")
        self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")
        manifest = json.loads((self.root / "manifest.json").read_text())
        self.assertEqual(manifest["node_version"], "v24.1.0")

    def test_cli_seal_reads_checkout_not_a_claimed_constant(self):
        result = subprocess.run([sys.executable, "-B", "-I", str(SCRIPT), "seal",
            str(self.root), "--application", str(self.root / "missing-checkout"), "--node-version", "v24.1.0"],
            capture_output=True, text=True, timeout=5)
        self.assertEqual(result.returncode, 2)
        self.assertEqual(result.stdout, "")
        self.assertIn("BLOCKED: APPLICATION_CHECKOUT_ERROR", result.stderr)
        self.assertFalse((self.root / "manifest.json").exists())

    def test_roundtrip_disables_previews_and_preserves_single_sqlite_migration(self):
        digest = self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")
        self.module.verify(self.root, digest)
        config = json.loads((self.root / "wrangler.json").read_text())
        self.assertIs(config["preview_urls"], False)
        self.assertIs(config["workers_dev"], True)
        self.assertEqual(config["migrations"], [
            {"tag": "upstream-budget-v1", "new_sqlite_classes": ["UpstreamBudget"]}])
        self.assertNotIn("routes", config)

    def test_changes_missing_extra_files_and_manifest_changes_fail(self):
        digest = self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")
        for path, content in [("bundle/worker.js", "changed"),
                              ("extra", "extra"), ("manifest.json", "{}")]:
            with self.subTest(path=path):
                file = self.root / path
                original = file.read_bytes() if file.exists() else None
                file.write_text(content)
                with self.assertRaises(ValueError):
                    self.module.verify(self.root, digest)
                if original is None:
                    file.unlink()
                else:
                    file.write_bytes(original)
        (self.root / "dist/index.html").unlink()
        with self.assertRaises(ValueError):
            self.module.verify(self.root, digest)

    def test_config_cannot_add_routes_or_change_budget_or_enable_previews(self):
        for key, value in [("routes", ["example.org/*"]), ("preview_urls", True),
                           ("vars", {}), ("env", {"production": {}})]:
            config = self.module.release_config()
            config[key] = value
            (self.root / "wrangler.json").write_text(json.dumps(config))
            with self.assertRaises(ValueError):
                self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")

    def test_symlinks_are_rejected_even_inside_tree(self):
        (self.root / "dist/alias").symlink_to(self.root / "dist/index.html")
        with self.assertRaises(ValueError):
            self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")

    def test_nested_asset_manifest_is_sealed_and_tampering_is_rejected(self):
        asset = self.root / "dist/geography/manifest.json"
        asset.parent.mkdir()
        asset.write_text('{"districts": 146}')
        original = asset.read_bytes()
        digest = self.module.seal(self.root, self.module.SHA, "v24.1.0")
        self.module.verify(self.root, digest)
        manifest = json.loads((self.root / "manifest.json").read_text())
        self.assertIn("dist/geography/manifest.json", manifest["files"])
        self.assertNotIn("manifest.json", manifest["files"])
        self.assertEqual(asset.read_bytes(), original)
        asset.write_text("{}")
        with self.assertRaisesRegex(ValueError, "ARTIFACT_MISMATCH"):
            self.module.verify(self.root, digest)
        asset.unlink()
        with self.assertRaisesRegex(ValueError, "ARTIFACT_MISMATCH"):
            self.module.verify(self.root, digest)

    def test_untrusted_manifest_digest_rejected(self):
        self.module.seal(self.root, "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51", "v24.1.0")
        for digest in ("", "f" * 64, "../manifest.json"):
            with self.assertRaises(ValueError):
                self.module.verify(self.root, digest)


if __name__ == "__main__":
    unittest.main()
