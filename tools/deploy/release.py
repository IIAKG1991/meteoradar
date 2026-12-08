"""Bounded manual test release of the operator-approved immutable artifact."""
import argparse
from datetime import datetime, timezone
import importlib.util
import http.client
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


def diagnostic_shape(value, fields):
    """Fixed field names and JSON types only; never copy remote values/keys."""
    def kind(item):
        return {dict: "object", list: "array", str: "string", bool: "boolean",
                int: "number", float: "number", type(None): "null"}.get(type(item), "unknown")
    return {"expected_type": "object", "actual_type": kind(value), "fields": {
        key: {"present": isinstance(value, dict) and key in value,
              "expected_type": expected,
              "actual_type": kind(value[key]) if isinstance(value, dict) and key in value else "missing"}
        for key, expected in fields.items()}}


def ownership_status(api, account):
    """Observe the unchanged admission predicates through a GET-only adapter."""
    if account != ACCOUNT:
        raise ValueError("ACCOUNT_IDENTITY")
    prefix = "/accounts/" + account + "/workers/"
    paths = {prefix + "subdomain": "account-subdomain",
             prefix + "scripts/meteoradar/settings": "settings",
             target(account): "switches"}
    paths.update({prefix + f"durable_objects/namespaces?page={p}&per_page=100": "namespaces"
                  for p in range(1, 11)})
    report = {"status": "BLOCKED", "stage": "account-subdomain", "checks": []}
    namespace = None

    def read_only(method, path, body=None, **kw):
        nonlocal namespace
        stage = paths.get(path)
        if (method != "GET" or stage is None or body is not None
                or kw != ({"envelope": True} if stage == "namespaces" else {})):
            raise ValueError("DIAGNOSTIC_REQUEST_REJECTED")
        report["stage"] = stage
        check = {"stage": stage}
        report["checks"].append(check)
        try:
            data = api("GET", path, **kw)
        except NamespaceRequestError as error:
            if stage != "namespaces":
                raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None
            check.update(error.details)
            raise
        except (ValueError, OSError, KeyError, AttributeError, TypeError):
            raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None
        if stage == "account-subdomain":
            check.update(diagnostic_shape(data, {"subdomain": "string"}))
            check["subdomain_equal"] = isinstance(data, dict) and data.get("subdomain") == "iiakg"
        elif stage == "settings":
            config = artifact.release_config()
            check.update(diagnostic_shape(data, {"compatibility_date": "string",
                         "compatibility_flags": "array", "bindings": "array"}))
            if isinstance(data, dict):
                for key in ("compatibility_date", "compatibility_flags"):
                    check[key + "_equal"] = data.get(key) == config.get(key, [])
                bindings = data.get("bindings")
                if isinstance(bindings, list):
                    check["binding_count"] = min(len(bindings), 1001)
                    check["bindings"] = {}
                    for name in ("ASSETS", "UPSTREAM_LIMITS", "UPSTREAM_BUDGET"):
                        matches = [b for b in bindings if isinstance(b, dict) and b.get("name") == name]
                        item = {"count": min(len(matches), 1001)}
                        check["bindings"][name] = item
                        if len(matches) != 1:
                            continue
                        binding = matches[0]
                        fields = {"name": "string", "type": "string"}
                        if name == "ASSETS":
                            item["equal"] = binding == {"name": name, "type": "assets"}
                        elif name == "UPSTREAM_LIMITS":
                            fields["text"] = "string"
                            item["equal"] = binding == {"name": name, "type": "plain_text",
                                                       "text": config["vars"][name]}
                        else:
                            fields.update(namespace_id="string", class_name="string",
                                          script_name="string|null", environment="string|null")
                            namespace = binding.get("namespace_id")
                            item.update(namespace_id_valid=isinstance(namespace, str) and
                                        re.fullmatch(r"[a-f0-9]{32}", namespace) is not None,
                                        type_equal=binding.get("type") == "durable_object_namespace",
                                        class_name_equal=binding.get("class_name") == "UpstreamBudget",
                                        script_name_allowed=binding.get("script_name") in (None, "meteoradar"),
                                        environment_allowed=binding.get("environment") in (None, ""),
                                        known_fields_only=binding.keys() <= fields.keys())
                        item.update(diagnostic_shape(binding, fields))
        elif stage == "namespaces":
            check.update(diagnostic_shape(data, {"result": "array", "result_info": "object"}))
            if isinstance(data, dict):
                info = data.get("result_info")
                fields = {key: "number" for key in ("page", "per_page", "count", "total_count", "total_pages")}
                check["result_info"] = diagnostic_shape(info, fields)
                check["pagination"] = {key: info[key] for key in fields
                    if isinstance(info, dict) and key in info
                    and type(info[key]) is int and 0 <= info[key] <= 1000}
                check["known_pagination_fields_only"] = isinstance(info, dict) and info.keys() <= fields.keys()
                entries = data.get("result")
                if isinstance(entries, list):
                    check["entry_count"] = min(len(entries), 1001)
                    matches = [e for e in entries if isinstance(e, dict) and e.get("id") == namespace]
                    check["matched_namespace"] = bool(matches)
                    check["match_count"] = min(len(matches), 1001)
                    if len(matches) == 1:
                        entry = matches[0]
                        check["owner"] = diagnostic_shape(entry, {"id": "string", "script": "string",
                                                                 "class": "string", "use_sqlite": "boolean"})
                        check["owner"].update(script_equal=entry.get("script") == "meteoradar",
                            class_equal=entry.get("class") == "UpstreamBudget",
                            use_sqlite_equal=entry.get("use_sqlite") is True)
        else:
            check.update(diagnostic_shape(data, {"enabled": "boolean", "previews_enabled": "boolean"}))
            if isinstance(data, dict):
                check.update(enabled_equal=data.get("enabled") is True,
                             previews_enabled_equal=data.get("previews_enabled") is False)
        return data

    try:
        existing_owner(read_only, account)
    except NamespaceRequestError as error:
        report["reason"] = str(error)
    except (ValueError, OSError, KeyError, AttributeError, TypeError) as error:
        reasons = {"ACCOUNT_SUBDOMAIN", "TARGET_SETTINGS", "TARGET_BINDINGS",
                   "NAMESPACE_INVENTORY", "NAMESPACE_OWNER", "PUBLIC_SWITCHES_UNVERIFIED",
                   "API_UNAVAILABLE_OR_MALFORMED", "DIAGNOSTIC_REQUEST_REJECTED"}
        reason = error.args[0] if error.args else None
        report["reason"] = reason if isinstance(reason, str) and reason in reasons else "OWNERSHIP_RESPONSE_MALFORMED"
    else:
        report.update(status="PASS", reason="OWNERSHIP_VERIFIED")
    return report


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


class NamespaceRequestError(ValueError):
    """Only locally constructed codes and sanitized boundary evidence."""
    def __init__(self, reason, **details):
        super().__init__(reason)
        self.details = details


def api_request(method, path, body, token, allow_missing=False, envelope=False):
    namespace_get = method == "GET" and re.fullmatch(
        r"/accounts/[a-f0-9]{32}/workers/durable_objects/namespaces\?page=(?:[1-9]|10)&per_page=100",
        path) is not None
    request = urllib.request.Request(
        "https://api.cloudflare.com/client/v4" + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method=method)
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            if namespace_get and response.status != 200:
                raise NamespaceRequestError("NAMESPACE_HTTP_ERROR", http_status=response.status)
            raw = response.read(2_000_001)
            if len(raw) > 2_000_000:
                if namespace_get:
                    raise NamespaceRequestError("NAMESPACE_RESPONSE_TOO_LARGE")
                raise ValueError("API_RESPONSE")
            try:
                data = json.loads(raw)
            except (ValueError, UnicodeError):
                if namespace_get:
                    raise NamespaceRequestError("NAMESPACE_INVALID_JSON") from None
                raise
            errors_empty = isinstance(data, dict) and (data.get("errors") == [] or (
                namespace_get and "errors" in data and data["errors"] is None))
            if (response.status != 200 or not isinstance(data, dict)
                    or data.get("success") is not True or not errors_empty
                    or (allow_missing and data.get("result") is None)):
                if namespace_get:
                    details = diagnostic_shape(data, {"success": "boolean", "errors": "array|null",
                                                     "result": "array", "result_info": "object"})
                    details.update(success_true=isinstance(data, dict) and data.get("success") is True,
                                   errors_empty=errors_empty)
                    raise NamespaceRequestError("NAMESPACE_INVALID_ENVELOPE", **details)
                raise ValueError("API_RESPONSE")
            return data if envelope else data["result"]
    except NamespaceRequestError:
        raise
    except urllib.error.HTTPError as error:
        if namespace_get:
            raise NamespaceRequestError("NAMESPACE_HTTP_ERROR", http_status=error.code) from None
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
    except OSError:
        if namespace_get:
            raise NamespaceRequestError("NAMESPACE_TRANSPORT_ERROR") from None
        raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None
    except http.client.HTTPException:
        if namespace_get:
            raise NamespaceRequestError("NAMESPACE_TRANSPORT_ERROR") from None
        raise
    except (KeyError, ValueError):
        raise ValueError("API_UNAVAILABLE_OR_MALFORMED") from None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("mode", choices=["manual-off", "status", "ownership-status", "deploy", "verify-source"])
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
        if args.mode == "ownership-status":
            result = ownership_status(api, account)
            print(json.dumps(result, sort_keys=True))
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
