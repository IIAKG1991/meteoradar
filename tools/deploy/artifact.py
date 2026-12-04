"""Exact release-only config and sealed file inventory; no product imports."""
import argparse
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

SHA = "cb440ace1e11f20eccd4c0a838fe5e6c2141b6fe"
REQUIRED_FILES = {"wrangler.json", "bundle/worker.js", "dist/index.html"}
FAILURE_REASONS = {
    "ARTIFACT_ROOT", "ARTIFACT_LINK_OR_SPECIAL_FILE", "NESTED_MANIFEST",
    "ARTIFACT_REQUIRED_FILES", "ARTIFACT_UNEXPECTED_FILE", "ARTIFACT_CONFIG",
    "APPLICATION_SHA_MISMATCH", "BUILD_PROVENANCE", "MANIFEST_DIGEST",
    "MANIFEST_MISMATCH", "ARTIFACT_MISMATCH", "APPLICATION_CHECKOUT_REQUIRED",
}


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
    missing = REQUIRED_FILES - files.keys()
    if missing:
        raise ValueError("ARTIFACT_REQUIRED_FILES", sorted(missing))
    if any(p != "wrangler.json" and not p.startswith(("bundle/", "dist/")) for p in files):
        raise ValueError("ARTIFACT_UNEXPECTED_FILE")
    try:
        config = json.loads((root / "wrangler.json").read_text())
    except (ValueError, UnicodeError):
        raise ValueError("ARTIFACT_CONFIG") from None
    if config != release_config():
        raise ValueError("ARTIFACT_CONFIG")
    return files


def checkout_sha(application):
    sha = subprocess.check_output(["git", "-C", str(application), "rev-parse", "HEAD"],
                                  text=True, stderr=subprocess.DEVNULL).strip()
    if sha != SHA:
        raise ValueError("APPLICATION_SHA_MISMATCH")
    return sha


def seal(root, application_sha, node_version):
    if application_sha != SHA or not re.fullmatch(r"v24\.\d+\.\d+", node_version):
        raise ValueError("BUILD_PROVENANCE")
    manifest = {"application_sha": application_sha, "node_version": node_version,
                "files": inventory(root)}
    data = (json.dumps(manifest, sort_keys=True, separators=(",", ":")) + "\n").encode()
    (root / "manifest.json").write_bytes(data)
    return digest(data)


def verify(root, expected):
    if not re.fullmatch(r"[a-f0-9]{64}", expected):
        raise ValueError("MANIFEST_DIGEST")
    manifest = root / "manifest.json"
    if manifest.is_symlink() or digest(manifest.read_bytes()) != expected:
        raise ValueError("MANIFEST_MISMATCH")
    data = json.loads(manifest.read_text())
    if (not isinstance(data, dict) or not isinstance(data.get("node_version"), str)
            or not re.fullmatch(r"v24\.\d+\.\d+", data["node_version"])
            or data != {"application_sha": SHA, "node_version": data["node_version"],
                        "files": inventory(root)}):
        raise ValueError("ARTIFACT_MISMATCH")


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["build-config", "release-config", "seal", "verify"])
    parser.add_argument("path", type=Path)
    parser.add_argument("--digest", default="")
    parser.add_argument("--application", type=Path)
    parser.add_argument("--node-version", default="")
    args = parser.parse_args()
    try:
        if args.mode.endswith("config"):
            args.path.write_text(json.dumps(release_config(args.mode == "build-config"), indent=2) + "\n")
        elif args.mode == "seal":
            if args.application is None:
                raise ValueError("APPLICATION_CHECKOUT_REQUIRED")
            print(seal(args.path, checkout_sha(args.application), args.node_version))
        else:
            verify(args.path, args.digest)
    except (ValueError, OSError, subprocess.SubprocessError) as error:
        if isinstance(error, OSError):
            reason = "ARTIFACT_IO_ERROR"
        elif isinstance(error, subprocess.SubprocessError):
            reason = "APPLICATION_CHECKOUT_ERROR"
        else:
            candidate = error.args[0] if error.args else None
            reason = candidate if isinstance(candidate, str) and candidate in FAILURE_REASONS else "ARTIFACT_VALIDATION_ERROR"
        if reason == "ARTIFACT_REQUIRED_FILES" and len(error.args) == 2:
            missing = sorted(p for p in error.args[1] if p in REQUIRED_FILES)
            reason += " missing=" + ",".join(missing)
        print("BLOCKED: " + reason, file=sys.stderr)
        return 2
    return 0


if __name__ == "__main__":
    raise SystemExit(main())
