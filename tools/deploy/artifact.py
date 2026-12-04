"""Exact release-only config and sealed file inventory; no product imports."""
import argparse
import hashlib
import json
from pathlib import Path
import re

SHA = "cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe"


def release_config(build=False):
    return {
        "name": "meteoradar",
        "main": "./src/worker.ts" if build else "./bundle/worker.js",
        "compatibility_date": "2026-01-14",
        "assets": {"directory": "./dist", "binding": "ASSETS",
                   "not_found_handling": "single-page-application", "run_worker_first": True},
        "vars": {"UPSTREAM_LIMITS": '{"minute":300,"hour":2500,"day":9000}'},
        "durable_objects": {"bindings": [{"name": "UPSTREAM_BUDGET", "class_name": "UpstreamBudget"}]},
        "migrations": [{"tag": "upstream-budget-v1", "new_sqlite_classes": ["UpstreamBudget"]}],
        "workers_dev": True,
        "preview_urls": False,
        "upload_source_maps": False,
    }


def digest(data):
    return hashlib.sha256(data).hexdigest()


def inventory(root):
    if root.is_symlink() or not root.is_dir():
        raise ValueError("ARTIFACT_ROOT")
    files = {}
    for path in sorted(root.rglob("*")):
        if path.is_symlink() or not (path.is_dir() or path.is_file()):
            raise ValueError("ARTIFACT_LINK_OR_SPECIAL_FILE")
        if path.is_file() and path.name != "manifest.json":
            files[path.relative_to(root).as_posix()] = digest(path.read_bytes())
        elif path.name == "manifest.json" and path.parent != root:
            raise ValueError("NESTED_MANIFEST")
    if not {"wrangler.json", "bundle/worker.js", "dist/index.html"} <= files.keys():
        raise ValueError("ARTIFACT_REQUIRED_FILES")
    if any(p != "wrangler.json" and not p.startswith(("bundle/", "dist/")) for p in files):
        raise ValueError("ARTIFACT_UNEXPECTED_FILE")
    if json.loads((root / "wrangler.json").read_text()) != release_config():
        raise ValueError("ARTIFACT_CONFIG")
    return files


def seal(root):
    manifest = {"application_sha": SHA, "files": inventory(root)}
    data = (json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n").encode()
    (root / "manifest.json").write_bytes(data)
    return digest(data)


def verify(root, expected):
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("MANIFEST_DIGEST")
    manifest = root / "manifest.json"
    if manifest.is_symlink() or digest(manifest.read_bytes()) != expected:
        raise ValueError("MANIFEST_MISMATCH")
    if json.loads(manifest.read_text()) != {"application_sha": SHA, "files": inventory(root)}:
        raise ValueError("ARTIFACT_MISMATCH")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["build-config", "release-config", "seal", "verify"])
    parser.add_argument("path", type=Path)
    parser.add_argument("--digest", default="")
    args = parser.parse_args()
    try:
        if args.mode.endswith("config"):
            args.path.write_text(json.dumps(release_config(args.mode == "build-config"), indent=2) + "\n")
        elif args.mode == "seal":
            print(seal(args.path))
        else:
            verify(args.path, args.digest)
    except (ValueError, OSError):
        print("BLOCKED: artifact integrity/config verification failed")
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
