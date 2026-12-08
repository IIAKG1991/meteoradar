"""Read-only, fail-closed Cloudflare checks. No application imports or dependencies."""
import argparse
import json
import os
import re
import subprocess
import urllib.error
import urllib.request

EXPECTED_SHA = "0fbc12a2a5bdc4aa1b1fd2aa5637446e50aa9a51"
TARGET = "meteoradar"


def guard(sha, head, mode, ref, revision, workflow_revision):
    if mode not in ("preflight", "ready", "build", "deploy"):
        return "INVALID_MODE"
    if not re.fullmatch(r"[0-9a-f]{40}", sha) or sha != EXPECTED_SHA or head != sha:
        return "APPLICATION_SHA_MISMATCH"
    if (ref != "refs/heads/main" or not re.fullmatch(r"[0-9a-f]{40}", revision)
            or revision != workflow_revision):
        return "UNTRUSTED_WORKFLOW"
    return None


def check(status, message, **details):
    return dict(status=status, message=message, **details)


def complete_inventory(body):
    result = body["result"]
    if (not isinstance(result, list) or any(
            not isinstance(item, dict) or not isinstance(item.get("id"), str)
            or not item["id"] for item in result)):
        return False
    if len({item["id"] for item in result}) != len(result):
        return False
    # Workers scripts also has a documented unpaginated array response.
    if "result_info" not in body:
        return True
    info = body["result_info"]
    required = {"count", "total_count", "page", "total_pages"}
    if (not isinstance(info, dict) or not required <= info.keys()
            or not info.keys() <= required | {"per_page"}
            or any(type(value) is not int for value in info.values())):
        return False
    return (info["page"] == info["total_pages"] == 1
            and info["count"] == info["total_count"] == len(result)
            and ("per_page" not in info or info["per_page"] >= max(1, len(result))))


def assess(get, account):
    checks = {key: check("UNVERIFIED", message) for key, message in {
        "workers_free": "No verified authoritative Workers Free subscription evidence.",
        "sqlite_do": "No verified account SQLite Durable Objects entitlement.",
        "account_quotas": "Account aggregate usage and remaining quotas are unknown.",
        "routes": "Complete zone routes and custom-domain inventory not verified.",
        "capacity_two_users": "Two low-load users do not establish sufficient remaining capacity.",
        "artifact_config": "Approved product config and singleton migrations not inspected.",
        "target_name": "Worker inventory not verified.",
        "subdomain": "Account workers.dev subdomain not verified.",
        "account": "Account identity not verified.",
    }.items()}
    report = {"status": "BLOCKED", "application_sha": EXPECTED_SHA, "checks": checks}
    endpoints = [
        ("token", "/tokens/verify"),
        ("account", ""),
        ("target_name", "/workers/scripts"),
        ("subdomain", "/workers/subdomain"),
    ]
    for key, suffix in endpoints:
        status, body = get("/accounts/" + account + suffix)
        codes = []
        if isinstance(body, dict) and isinstance(body.get("errors"), list):
            codes = [e["code"] for e in body["errors"] if isinstance(e, dict)
                     and type(e.get("code")) is int][:10]
        if (status != 200 or not isinstance(body, dict) or body.get("success") is not True
                or body.get("errors") != [] or "result" not in body):
            checks[key] = check("UNVERIFIED", "API failure or malformed response; remote text omitted.",
                                http_status=status, error_codes=codes)
            break
        result = body["result"]
        if key == "token":
            if not isinstance(result, dict) or not isinstance(result.get("status"), str):
                checks[key] = check("UNVERIFIED", "Token status missing.")
            else:
                checks[key] = check("PASS" if result["status"] == "active" else "FAIL",
                                    "Token active." if result["status"] == "active" else "Token not active.")
        elif key == "account":
            if not isinstance(result, dict) or not isinstance(result.get("id"), str):
                checks[key] = check("UNVERIFIED", "Account identity missing.")
            else:
                matches = result["id"] == account
                checks[key] = check("PASS" if matches else "FAIL",
                                    "Intended account matched." if matches else "Account identity mismatch.")
        elif key == "target_name":
            if not complete_inventory(body):
                checks[key] = check("UNVERIFIED", "Incomplete or malformed Worker inventory.")
            else:
                collision = any(item["id"] == TARGET for item in result)
                checks[key] = check("FAIL" if collision else "PASS",
                                    "Target Worker already exists." if collision else "Target absent from script inventory.")
        else:
            valid = (isinstance(result, dict) and isinstance(result.get("subdomain"), str)
                     and re.fullmatch(r"[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?", result["subdomain"]))
            checks[key] = check("PASS" if valid else "UNVERIFIED",
                                "Account subdomain exists." if valid else "Valid account subdomain missing.")
        if checks[key]["status"] != "PASS":
            break
    return report


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_get(path, token):
    # Never follow a redirect with credentials; do not emit response text or headers.
    request = urllib.request.Request("https://api.cloudflare.com/client/v4" + path,
                                     headers={"Authorization": "Bearer " + token}, method="GET")
    opener = urllib.request.build_opener(NoRedirect)
    try:
        with opener.open(request, timeout=20) as response:
            return response.status, json.loads(response.read(2_000_001))
    except urllib.error.HTTPError as error:
        try:
            return error.code, json.loads(error.read(2_000_001))
        except (ValueError, OSError):
            return error.code, None
    except (ValueError, OSError):
        return 0, None


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("--mode", default="preflight")
    parser.add_argument("--sha", required=True)
    parser.add_argument("--application", default="application")
    parser.add_argument("--guard-only", action="store_true")
    args = parser.parse_args()
    if args.mode == "deploy":
        print(json.dumps(check("BLOCKED", "DEPLOY_DISABLED: no approved artifact/config/entitlement evidence.")))
        return 2
    try:
        head = subprocess.check_output(["git", "-C", args.application, "rev-parse", "HEAD"],
                                       stderr=subprocess.DEVNULL, text=True).strip()
    except (OSError, subprocess.CalledProcessError):
        head = ""
    error = guard(args.sha, head, args.mode, os.environ.get("GITHUB_REF", ""),
                  os.environ.get("GITHUB_SHA", ""), os.environ.get("GITHUB_WORKFLOW_SHA", ""))
    if error:
        print(json.dumps(check("BLOCKED", error)))
        return 2
    if args.guard_only:
        print(json.dumps(check("PASS", "Trusted main revision and approved application HEAD matched.")))
        return 0
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not re.fullmatch(r"[0-9a-f]{32}", account) or not token or "\r" in token or "\n" in token:
        print(json.dumps(check("BLOCKED", "Missing or malformed credentials; values omitted.")))
        return 2
    print(json.dumps(assess(lambda path: api_get(path, token), account), sort_keys=True))
    return 2  # Unknown entitlement/quotas/config can never authorize deployment.


if __name__ == "__main__":
    raise SystemExit(main())
