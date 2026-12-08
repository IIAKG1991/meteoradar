"""Bounded manual test release of the operator-approved immutable artifact."""
import argparse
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


MANIFEST = "bd6ac9d26895edf8d06bbcc442340824c9496f6336f94003dd68997beaea8726"
BUILD_SHA = "122f5a0c7da0246847a120bf2689168567513c9c"


def verify_source(run, asset):
    if (run.get("id") != 48057359819 or run.get("head_sha") != BUILD_SHA
            or run.get("head_branch") != "main" or run.get("event") != "workflow_dispatch"
            or run.get("status") != "completed" or run.get("conclusion") != "success"
            or run.get("path") != ".github/workflows/meteoradar-release.yml"
            or run.get("repository", {}).get("full_name") != "IIAKG1991/meteoradar"
            or type(run.get("run_attempt")) is not int or run["run_attempt"] < 1
            or asset.get("id") != 16166490851 or asset.get("expired") is not False
            or asset.get("name") != f"meteoradar-48057359819-{run['run_attempt']}"
            or asset.get("workflow_run", {}).get("id") != 48057359819
            or asset.get("workflow_run", {}).get("head_sha") != BUILD_SHA):
        raise ValueError("BUILD_SOURCE")


def verify_subdomain(api, account):
    result = api("GET", "/accounts/" + account + "/workers/subdomain")
    if not isinstance(result, dict) or result.get("subdomain") != "iiakg":
        raise ValueError("ACCOUNT_SUBDOMAIN")


def deploy_artifact(api, root, node, wrangler, account, token):
    target(account)
    artifact.verify(root, MANIFEST)
    verify_subdomain(api, account)
    # First-create only: a retry after ambiguous publication must use status, not overwrite.
    settings = target(account).removesuffix("/subdomain") + "/settings"
    if api("GET", settings, allow_missing=True) is not None:
        raise ValueError("TARGET_EXISTS")
    consume(root, MANIFEST, node, wrangler, account, token)
    verify_subdomain(api, account)
    verify_public(api, account, True)


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_request(method, path, body, token, allow_missing=False):
    request = urllib.request.Request(
        "https://api.cloudflare.com/client/v4" + path,
        data=None if body is None else json.dumps(body).encode(),
        headers={"Authorization": "Bearer " + token, "Content-Type": "application/json"},
        method=method)
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            data = json.loads(response.read(2_000_001))
            if (response.status != 200 or not isinstance(data, dict)
                    or data.get("success") is not True or data.get("errors") != []
                    or (allow_missing and data.get("result") is None)):
                raise ValueError("API_RESPONSE")
            return data["result"]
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
            deploy_artifact(api, args.root, args.node, args.wrangler, account, token)
            print("PASS: meteoradar.iiakg.workers.dev enabled; previews disabled.")
            return 0
        if args.mode == "status":
            print(json.dumps(public_status(api, account), sort_keys=True))
            return 0
        manual_off(api, account)
        print("PASS: meteoradar workers.dev and previews disabled; no DO data operation.")
        return 0
    except (ValueError, OSError, AttributeError, TypeError, subprocess.SubprocessError):
        print("BLOCKED: release control failed; remote output omitted. Inspect target switches read-only before retry.")
        return 2


if __name__ == "__main__":
    raise SystemExit(main())
