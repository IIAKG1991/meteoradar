"""Read-only account analytics discovery. Unknown or sampled coverage is not billing."""
import argparse
from datetime import datetime, timezone
import json
import os
import re
import urllib.error
import urllib.request

DATASETS = ("workersInvocationsAdaptive", "durableObjectsInvocationsAdaptiveGroups",
            "durableObjectsPeriodicGroups", "durableObjectsStorageGroups")
INTROSPECTION = """query {
  __schema { queryType { name } types { name kind
    fields { name args { name type { kind name ofType { kind name ofType { kind name } } } }
      type { kind name ofType { kind name ofType { kind name } } } }
    inputFields { name type { kind name ofType { kind name } } }
  } }
}"""


def typename(item):
    while isinstance(item, dict):
        if item.get("name"):
            return item["name"]
        item = item.get("ofType")
    return None


def inspect_schema(post):
    status, body = post(INTROSPECTION, {})
    if status != 200 or not isinstance(body, dict) or body.get("errors"):
        return {"status": "BLOCKED", "reason": "ANALYTICS_SCHEMA_UNAVAILABLE", "http_status": status}
    try:
        types = {item["name"]: item for item in body["data"]["__schema"]["types"]}
        current = types[body["data"]["__schema"]["queryType"]["name"]]
        for name in ("viewer", "accounts"):
            field = next(f for f in current["fields"] if f["name"] == name)
            current = types[typename(field["type"])]
        fields = {field["name"]: field for field in current["fields"]
                  if field["name"] in DATASETS}
        if set(fields) != set(DATASETS):
            raise ValueError()
        datasets = {}
        for name, field in fields.items():
            row = types[typename(field["type"])]
            aggregates = {}
            for aggregate in row.get("fields") or []:
                if aggregate["name"] in ("sum", "max", "min", "avg", "dimensions"):
                    value = types.get(typename(aggregate["type"]), {})
                    aggregates[aggregate["name"]] = sorted(
                        f["name"] for f in (value.get("fields") or []))
            datasets[name] = aggregates
        return {"status": "PASS", "datasets": datasets,
                "contract": body["data"]["__schema"]}
    except (KeyError, TypeError, ValueError, StopIteration):
        return {"status": "BLOCKED", "reason": "ANALYTICS_DATASETS_UNAVAILABLE"}


def ready(post, account):
    now = datetime.now(timezone.utc)
    schema = inspect_schema(post)
    return {
        "status": "BLOCKED",
        "reason": schema.get("reason", "QUOTA_COVERAGE_REQUIRES_VERIFIED_METRIC_MAPPING"),
        "observed_at": now.isoformat(),
        "window_start": now.replace(hour=0, minute=0, second=0, microsecond=0).isoformat(),
        "schema": schema,
        "workers_free_evidence": "User dashboard 2026-12-03 (dated, not refreshed by analytics).",
        "sqlite_do": "Available on Workers Free; separate entitlement endpoint not required.",
        "coverage": "Schema discovery only; no usage or billing inference.",
    }


class NoRedirect(urllib.request.HTTPRedirectHandler):
    def redirect_request(self, req, fp, code, msg, headers, newurl):
        return None


def api_post(query, variables, token):
    request = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
                                     data=json.dumps({"query": query, "variables": variables}).encode(),
                                     headers={"Authorization": "Bearer " + token,
                                              "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            return response.status, json.loads(response.read(2_000_001))
    except urllib.error.HTTPError as error:
        return error.code, None
    except (ValueError, OSError):
        return 0, None


def main():
    parser = argparse.ArgumentParser()
    parser.parse_args()
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not re.fullmatch(r"[a-f0-9]{32}", account) or not token or any(c in token for c in "\r\n"):
        print(json.dumps({"status": "BLOCKED", "reason": "CREDENTIALS_MISSING_OR_MALFORMED"}))
        return 2
    report = ready(lambda query, variables: api_post(query, variables, token), account)
    print(json.dumps(report, sort_keys=True))
    return 0 if report["status"] == "PASS" else 2


if __name__ == "__main__":
    raise SystemExit(main())
