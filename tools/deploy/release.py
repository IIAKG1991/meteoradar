"""Bounded manual test release of the operator-approved immutable artifact."""
import argparse
from datetime import datetime, timezone
import importlib.util
import json
import os
from pathlib import Path
import re
import subprocess
import tempfile
import urllib.error
import urllib.request

spec = importlib.util.spec_from_file_location("artifact", Path(__file__).with_name("artifact.py"))
artifact = importlib.util.module_from_spec(spec)
spec.loader.exec_module(artifact)


def target(account):
    if not re.fullmatch(r"[a-f0-9]{32}", account):
        raise ValueError("ACCOUNT")
    return "/accounts/" + account + "/workers/scripts/meteoradar/subdomain"


def public_status(api, account):
    result = api("GET", target(account))
    if (not isinstance(result, dict) or type(result.get("enabled")) is not bool
            or type(result.get("previews_enabled")) is not bool):
        raise ValueError("PUBLIC_SWITCHES_UNVERIFIED")
    return {key: result[key] for key in ("enabled", "previews_enabled")}


def verify_public(api, account, enabled):
    result = public_status(api, account)
    if result["enabled"] is not enabled or result["previews_enabled"] is not False:
        raise ValueError("PUBLIC_SWITCHES_UNVERIFIED")
    # This endpoint proves workers.dev/preview switches, NOT zone routes/custom domains.


def manual_off(api, account):
    api("POST", target(account), {"enabled": False, "previews_enabled": False})
    verify_public(api, account, False)


def consume(root, expected_digest, node, wrangler, account, token):
    """Internal consumer, not an authorization gate or a public deploy CLI.
    Caller must supply verified gates and the approved external manifest digest.
    Node/Wrangler must be installed before the credential-bearing step.
    """
    target(account)
    if not token or any(c in token for c in "\r\n"):
        raise ValueError("TOKEN")
    for path in (root, node, wrangler):
        if not path.is_absolute() or any(p.is_symlink() for p in (path, *path.parents)):
            raise ValueError("PATH")
    artifact.verify(root, expected_digest)
    if json.loads((wrangler / "package.json").read_text()).get("version") != "4.170.0":
        raise ValueError("WRANGLER_VERSION")
    cli = wrangler / "bin/wrangler.js"
    if cli.is_symlink() or cli.parent.is_symlink() or not cli.is_file() or not node.is_file():
        raise ValueError("TOOL_PATH")
    # No inherited NODE_OPTIONS, npm hooks, product cwd, PATH lookup or downloads.
    env = {"CLOUDFLARE_API_TOKEN": token, "CLOUDFLARE_ACCOUNT_ID": account,
           "WRANGLER_SEND_METRICS": "false", "CI": "true"}
    with tempfile.TemporaryDirectory(prefix="meteoradar-home-") as home:
        env.update(HOME=home, XDG_CONFIG_HOME=home, XDG_CACHE_HOME=home)
        subprocess.run([str(node), str(cli), "deploy", "--config",
                        str(root / "wrangler.json"), "--no-bundle"],
                       cwd=root, env=env, check=True, timeout=180,
                       stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL)


# Account literal from create run 48064830044/job 147472061101, not hostname inference.
ACCOUNT = "06d8e4b616c7e228907f47e9e7e723ab"
MANIFEST = "990cfba009e092f789fc519ad8288d62aa36257da2f6b2595a04e5a50bbd839b"
BUILD_SHA = "fe30569923c03a05e500a212b75a8eff9ad0b1d3"
BUILD_RUN = 48082029844
ARTIFACT_ID = 16177912470


def verify_source(run, asset):
    expected = {"id": BUILD_RUN, "run_attempt": 1, "head_sha": BUILD_SHA,
                "head_branch": "main", "event": "workflow_dispatch", "status": "completed",
                "conclusion": "success", "path": ".github/workflows/meteoradar-release.yml"}
    if (not isinstance(run, dict) or not isinstance(asset, dict)
            or any(run.get(key) != value or type(run.get(key)) is not type(value)
                   for key, value in expected.items())
            or run.get("repository", {}).get("full_name") != "IIAKG1991/meteoradar"
            or asset.get("id") != ARTIFACT_ID or asset.get("expired") is not False
            or asset.get("name") != "meteoradar-48082029844-1"
            or asset.get("size_in_bytes") != 793286
            or asset.get("workflow_run", {}).get("id") != BUILD_RUN
            or asset.get("workflow_run", {}).get("head_sha") != BUILD_SHA
            or asset.get("workflow_run", {}).get("head_branch") != "main"):
        raise ValueError("SOURCE_PROVENANCE")


def verify_subdomain(api, account):
    result = api("GET", "/accounts/" + account + "/workers/subdomain")
    if not isinstance(result, dict) or result.get("subdomain") != "iiakg":
        raise ValueError("ACCOUNT_SUBDOMAIN")


def verify_namespaces(api, account, namespace):
    """Bounded complete inventory; never return/log other namespaces or read objects."""
    seen = set()
    matched = False
    total = None
    for page in range(1, 11):
        data = api("GET", "/accounts/" + account
                   + f"/workers/durable_objects/namespaces?page={page}&per_page=100",
                   envelope=True)
        if not isinstance(data, dict):
            raise ValueError("NAMESPACE_INVENTORY")
        entries, info = data.get("result"), data.get("result_info")
        required = {"page", "per_page", "count", "total_count"}
        if (not isinstance(entries, list) or not isinstance(info, dict)
                or not required <= info.keys()
                or not info.keys() <= required | {"total_pages"}
                or any(type(v) is not int for v in info.values())
                or info["page"] != page or info["per_page"] != 100
                or not 1 <= info["total_count"] <= 1000
                or info["count"] != len(entries)):
            raise ValueError("NAMESPACE_INVENTORY")
        pages = (info["total_count"] + 99) // 100
        if (info.get("total_pages", pages) != pages
                or (total is not None and total != info["total_count"])
                or len(entries) != min(100, info["total_count"] - (page - 1) * 100)):
            raise ValueError("NAMESPACE_INVENTORY")
        total = info["total_count"]
        for entry in entries:
            if (not isinstance(entry, dict) or not isinstance(entry.get("id"), str)
                    or not entry["id"] or entry["id"] in seen):
                raise ValueError("NAMESPACE_INVENTORY")
            seen.add(entry["id"])
            if entry["id"] == namespace:
                if (entry.get("script") != "meteoradar" or entry.get("class") != "UpstreamBudget"
                        or entry.get("use_sqlite") is not True):
                    raise ValueError("NAMESPACE_OWNER")
                matched = True
        if page == pages:
            if not matched or len(seen) != total:
                raise ValueError("NAMESPACE_OWNER")
            return
    raise ValueError("NAMESPACE_INVENTORY")


def existing_owner(api, account):
    verify_subdomain(api, account)
    settings = api("GET", target(account).removesuffix("/subdomain") + "/settings")
    config = artifact.release_config()
    if (not isinstance(settings, dict)
            or settings.get("compatibility_date") != config["compatibility_date"]
            or settings.get("compatibility_flags") != config.get("compatibility_flags", [])
            or not isinstance(settings.get("bindings"), list)):
        raise ValueError("TARGET_SETTINGS")
    bindings = settings["bindings"]
    if (len(bindings) != 3 or any(not isinstance(b, dict) for b in bindings)
            or {b.get("name") for b in bindings} != {"ASSETS", "UPSTREAM_LIMITS", "UPSTREAM_BUDGET"}):
        raise ValueError("TARGET_BINDINGS")
    by_name = {b["name"]: b for b in bindings}
    if (by_name["ASSETS"] != {"name": "ASSETS", "type": "assets"}
            or by_name["UPSTREAM_LIMITS"] != {
                "name": "UPSTREAM_LIMITS", "type": "plain_text",
                "text": config["vars"]["UPSTREAM_LIMITS"]}):
        raise ValueError("TARGET_BINDINGS")
    budget = by_name["UPSTREAM_BUDGET"]
    namespace = budget.get("namespace_id")
    if (not isinstance(namespace, str) or not re.fullmatch(r"[a-f0-9]{32}", namespace)
            or budget.get("type") != "durable_object_namespace"
            or budget.get("class_name") != "UpstreamBudget"
            or not budget.keys() <= {"name", "type", "class_name", "namespace_id",
                                     "script_name", "environment"}
            or budget.get("script_name") not in (None, "meteoradar")
            or budget.get("environment") not in (None, "")):
        raise ValueError("TARGET_BINDINGS")
    verify_namespaces(api, account, namespace)
    verify_public(api, account, True)
    return namespace


class UpdateUnconfirmed(ValueError):
    def __init__(self, receipt):
        super().__init__("UPDATE_UNCONFIRMED")
        self.receipt = receipt


def deploy_artifact(api, root, node, wrangler, account, token):
    if account != ACCOUNT:
        raise ValueError("ACCOUNT_IDENTITY")
    artifact.verify(root, MANIFEST)
    before = existing_owner(api, account)
    receipt = {"namespace_before": before, "namespace_after": None,
               "consumer_result": "UNKNOWN", "switches": None, "status": "UNCONFIRMED"}
    # No create fallback, migrations/ledger operations, switch writes or automatic retry.
    try:
        consume(root, MANIFEST, node, wrangler, account, token)
        receipt["consumer_result"] = "PASS"
        after = existing_owner(api, account)
        receipt["namespace_after"] = after
        receipt["switches"] = {"enabled": True, "previews_enabled": False}
        if after != before:
            raise ValueError("NAMESPACE_CONTINUITY")
    except (ValueError, OSError, AttributeError, TypeError, subprocess.SubprocessError):
        raise UpdateUnconfirmed(receipt) from None
    receipt["status"] = "PASS"
    return receipt


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_request(method, path, body, token, allow_missing=False, envelope=False):
    request = urllib.request.Request(
        "https://api.cloudflare.com/client/v4" + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method=method)
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                raise ValueError("API_RESPONSE")
            data = json.loads(raw)
            if (response.status != 200 or not isinstance(data, dict)
                    or data.get("success") is not True or data.get("errors") != []
                    or (allow_missing and data.get("result") is None)):
                raise ValueError("API_RESPONSE")
            return data if envelope else data["result"]
    except urllib.error.HTTPError as error:
        # Only Cloudflare's documented missing-script response proves absence.
        try:
            data = json.loads(error.read(2_000_001))
            errors = data.get("errors")
            if (allow_missing and method == "GET" and path.endswith("/workers/scripts/meteoradar/settings")
                    and error.code == 404 and data.get("success") is False
                    and isinstance(errors, list) and len(errors) == 1
                    and errors[0].get("code") == 10007):
                return None
        except (OSError, ValueError, AttributeError):
            pass
        raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None
    except (OSError, KeyError, ValueError):
        raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["manual-off", "status", "deploy", "verify-source"])
    parser.add_argument("--root", type=Path)
    parser.add_argument("--node", type=Path)
    parser.add_argument("--wrangler", type=Path)
    parser.add_argument("--run", type=Path)
    parser.add_argument("--asset", type=Path)
    args = parser.parse_args()
    try:
        if args.mode == "verify-source":
            verify_source(json.loads(args.run.read_text()), json.loads(args.asset.read_text()))
            return 0
        revision = os.environ.get("GITHUB_SHA", "")
        service = Path(__file__).resolve().parents[2]
        head = subprocess.check_output(["git", "-C", str(service), "rev-parse", "HEAD"],
                                       text=True, stderr=subprocess.DEVNULL).strip()
        if (os.environ.get("GITHUB_EVENT_NAME") != "workflow_dispatch"
                or os.environ.get("GITHUB_REF") != "refs/heads/main"
                or not re.fullmatch(r"[0-9a-f]{40}", revision)
                or revision != os.environ.get("GITHUB_WORKFLOW_SHA") or head != revision):
            raise ValueError("UNTRUSTED_WORKFLOW")
        account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
        token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
        if not token or any(c in token for c in "\r\n"):
            raise ValueError("TOKEN")
        api = lambda method, path, body=None, **kw: api_request(method, path, body, token, **kw)
        if args.mode == "deploy":
            if None in (args.root, args.node, args.wrangler):
                raise ValueError("DEPLOY_PATHS")
            if args.run is None or args.asset is None:
                raise ValueError("SOURCE_METADATA")
            verify_source(json.loads(args.run.read_text()), json.loads(args.asset.read_text()))
            try:
                result = deploy_artifact(api, args.root, args.node, args.wrangler, account, token)
            except UpdateUnconfirmed as error:
                result = error.receipt
            print(json.dumps({
                "utc": datetime.now(timezone.utc).isoformat(),
                "run": os.environ.get("GITHUB_RUN_ID"), "attempt": os.environ.get("GITHUB_RUN_ATTEMPT"),
                "service_sha": revision, "product_sha": artifact.SHA,
                "build_run": BUILD_RUN, "build_attempt": 1, "build_service_sha": BUILD_SHA,
                "artifact_id": ARTIFACT_ID, "manifest_sha256": MANIFEST,
                "verified_account": account, "target": "meteoradar.iiakg.workers.dev",
                **result}, sort_keys=True))
            return 0 if result["status"] == "PASS" else 2
        if args.mode == "status":
            print(json.dumps(public_status(api, account), sort_keys=True))
            return 0
        manual_off(api, account)
        print("PASS: meteoradar workers.dev and previews disabled; no DO data operation.")
        return 0
    except (ValueError, OSError, AttributeError, TypeError, subprocess.SubprocessError):
        print("BLOCKED: release control failed; remote output omitted. Inspect status read-only; publication may be uncertain. No automatic retry.")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
