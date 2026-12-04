import importlib.util
import json
from pathlib import Path
import tempfile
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

    def test_roundtrip_disables_previews_and_preserves_single_sqlite_migration(self):
        digest = self.module.seal(self.root)
        self.module.verify(self.root, digest)
        config = json.loads((self.root / "wrangler.json").read_text())
        self.assertIs(config["preview_urls"], False)
        self.assertIs(config["workers_dev"], True)
        self.assertEqual(config["migrations"], [
            {"tag": "upstream-budget-v1", "new_sqlite_classes": ["UpstreamBudget"]}])
        self.assertNotIn("routes", config)

    def test_changes_missing_extra_files_and_manifest_changes_fail(self):
        digest = self.module.seal(self.root)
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
                self.module.seal(self.root)

    def test_symlinks_are_rejected_even_inside_tree(self):
        (self.root / "dist/alias").symlink_to(self.root / "dist/index.html")
        with self.assertRaises(ValueError):
            self.module.seal(self.root)

    def test_untrusted_manifest_digest_rejected(self):
        self.module.seal(self.root)
        for digest in ("", "f" * 64, "../manifest.json"):
            with self.assertRaises(ValueError):
                self.module.verify(self.root, digest)


if __name__ == "__main__":
    unittest.main()
