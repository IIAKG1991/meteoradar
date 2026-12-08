"""Read-only account analytics discovery. Unknown or sampled coverage is not billing."""
import argparse
import http.client
from datetime import datetime, timezone
import json
import os
import re
import urllib.error
import urllib.request

DATASETS = ("workersInvocationsAdaptive", "durableObjectsInvocationsAdaptiveGroups",
            "durableObjectsPeriodicGroups", "durableObjectsStorageGroups")
# Bounded expansion, not a promise of arbitrary GraphQL nesting. Check every returned ref.
TYPE_REF = "kind name"
for _ in range(8):
    TYPE_REF = "kind name ofType { " + TYPE_REF + " }"
ROOT_QUERY = "query { __schema { queryType { name } } }"
INTROSPECTION = """query($name: String!) {
  __type(name: $name) { name kind
    fields { name args { name defaultValue type { REF } } type { REF } }
    inputFields { name defaultValue type { REF } }
    enumValues { name }
  }
}""".replace("REF", TYPE_REF)
MAX_TYPES = 64


# Fixed keys and JSON type labels only; never response values or exception text.
SHAPE_KEYS = ("data", "__schema", "queryType", "__type", "name", "kind",
              "fields", "args", "type", "ofType", "inputFields", "enumValues", "defaultValue")


def shape(value):
    if value is None:
        return "null"
    return {dict: "object", list: "array", str: "string", bool: "boolean",
            int: "number", float: "number"}.get(type(value), "other")


class SchemaViolation(ValueError):
    def __init__(self, item, field, reason="wrong-shape"):
        self.details = {"field": field, "violation": reason,
                        "shape": {"container": shape(item)}}
        if isinstance(item, dict):
            self.details["shape"].update({
                key: shape(item[key]) if key in item else "missing" for key in SHAPE_KEYS})


def required(item, key, expected):
    if not isinstance(item, dict):
        raise SchemaViolation(item, key, "null" if item is None else "wrong-shape")
    if key not in item:
        raise SchemaViolation(item, key, "missing")
    value = item[key]
    if not isinstance(value, expected):
        raise SchemaViolation(item, key, "null" if value is None else "wrong-shape")
    return value


def malformed(error, status, stage, ordinal, contract=None, name=None):
    report = {"status": "BLOCKED", "reason": "ANALYTICS_SCHEMA_MALFORMED",
              "http_status": status, "stage": stage, "request_ordinal": ordinal}
    report.update(error.details if isinstance(error, SchemaViolation) else {
        "field": "schema", "violation": "wrong-shape", "shape": {"container": "object"}})
    if contract is not None:
        report["contract"] = contract
    if name is not None:
        report["type_name"] = name
    return report


def sanitize_schema(schema):
    truncated = False

    def named(item):
        name = required(item, "name", str)
        if not re.fullmatch(r"[_A-Za-z][_0-9A-Za-z]*", name):
            raise SchemaViolation(item, "name")
        return {"name": name}

    def ref(item):
        nonlocal truncated
        kind = required(item, "kind", str)
        if kind in ("LIST", "NON_NULL"):
            if item.get("name") is not None:
                raise SchemaViolation(item, "name")
            result = {"kind": kind, "name": None}
            if item.get("ofType") is None:
                truncated = True
            else:
                result["ofType"] = ref(item["ofType"])
            return result
        if kind not in ("SCALAR", "OBJECT", "INTERFACE", "UNION", "ENUM", "INPUT_OBJECT"):
            raise SchemaViolation(item, "kind")
        return {"kind": kind, **named(item)}

    def field(item, argument=False):
        result = {**named(item), "type": ref(required(item, "type", dict))}
        if argument and "defaultValue" in item:
            value = item["defaultValue"]
            if value is not None and (not isinstance(value, str) or len(value) > 4096):
                raise SchemaViolation(item, "defaultValue")
            result["defaultValue"] = value
        if not argument and "args" in item:
            result["args"] = [field(arg, True) for arg in required(item, "args", list)]
        return result

    result = {"queryType": named(required(schema, "queryType", dict)), "types": []}
    for item in required(schema, "types", list):
        value = named(item)
        if "kind" in item:
            if item["kind"] not in ("SCALAR", "OBJECT", "INTERFACE", "UNION", "ENUM", "INPUT_OBJECT"):
                raise SchemaViolation(item, "kind", "null" if item["kind"] is None else "wrong-shape")
            value["kind"] = item["kind"]
        for key in ("fields", "inputFields", "enumValues"):
            if key not in item:
                continue
            entries = item[key]
            if entries is not None and not isinstance(entries, list):
                raise SchemaViolation(item, key)
            value[key] = None if entries is None else [
                named(entry) if key == "enumValues" else field(entry, key == "inputFields")
                for entry in entries]
        result["types"].append(value)
    if len({t["name"] for t in result["types"]}) != len(result["types"]):
        raise ValueError()
    return result, truncated


def typename(item):
    while isinstance(item, dict):
        if item.get("name"):
            return item["name"]
        item = item.get("ofType")
    return None


def inspect_schema(post):
    status, body = post(ROOT_QUERY, {})
    if status != 200 or not isinstance(body, dict) or body.get("errors"):
        return {"status": "BLOCKED", "reason": "ANALYTICS_SCHEMA_UNAVAILABLE", "http_status": status}
    try:
        contract, _ = sanitize_schema({
            "queryType": required(required(required(body, "data", dict), "__schema", dict),
                                  "queryType", dict), "types": []})
    except (KeyError, TypeError, ValueError, RecursionError) as error:
        return malformed(error, status, "queryType", 1)
    # Discover actual names along the account path, then only its requested datasets.
    pending = [(contract["queryType"]["name"], ("viewer",))]
    seen = set()
    truncated = False
    while pending:
        name, selected = pending.pop(0)
        if name in seen:
            continue
        if len(seen) >= MAX_TYPES:
            return {"status": "BLOCKED", "reason": "ANALYTICS_DISCOVERY_LIMIT",
                    "contract": contract}
        seen.add(name)
        status, body = post(INTROSPECTION, {"name": name})
        if status != 200 or not isinstance(body, dict) or body.get("errors"):
            return {"status": "BLOCKED", "reason": "ANALYTICS_SCHEMA_UNAVAILABLE",
                    "http_status": status, "contract": contract}
        try:
            item = required(required(body, "data", dict), "__type", dict)
            if required(item, "name", str) != name:
                raise SchemaViolation(item, "name", "name-mismatch")
            clean, cut = sanitize_schema({"queryType": contract["queryType"], "types": [item]})
            item = clean["types"][0]
            if selected is not None:
                item["fields"] = [f for f in (item.get("fields") or []) if f["name"] in selected]
            contract["types"].append(item)
            truncated |= cut
            for field in (item.get("fields") or []) + (item.get("inputFields") or []):
                selection = None
                if selected == ("viewer",):
                    selection = ("accounts",)
                elif selected == ("accounts",):
                    selection = DATASETS + ("settings",)
                elif selected == DATASETS + ("settings",) and field["name"] == "settings":
                    selection = DATASETS
                for entry in [field] + field.get("args", []):
                    ref = entry["type"]
                    while ref.get("ofType") is not None:
                        ref = ref["ofType"]
                    if ref.get("name") and ref["kind"] != "SCALAR":
                        pending.append((ref["name"], selection if entry is field else None))
        except (KeyError, TypeError, ValueError, RecursionError) as error:
            return malformed(error, status, "__type", len(seen) + 1, contract, name)
    report = {"status": "BLOCKED", "contract": contract}
    if truncated:
        return dict(report, reason="ANALYTICS_TYPE_REF_TRUNCATED")
    try:
        types = {item["name"]: item for item in contract["types"]}
        current = types[contract["queryType"]["name"]]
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
                "contract": contract}
    except (KeyError, TypeError, ValueError, StopIteration):
        return dict(report, reason="ANALYTICS_DATASETS_UNAVAILABLE")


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


def api_post(query, variables, token, diagnostics=None):
    if diagnostics is None:
        diagnostics = {}
    diagnostics.clear()
    diagnostics.update(bytes_read=0, limit_exceeded=False)
    status = 0
    request = urllib.request.Request("https://api.cloudflare.com/client/v4/graphql",
                                     data=json.dumps({"query": query, "variables": variables}).encode(),
                                     headers={"Authorization": "Bearer " + token,
                                              "Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.build_opener(NoRedirect).open(request, timeout=30) as response:
            status = response.status
            payload = response.read(2_000_001)
            diagnostics["bytes_read"] = len(payload)
    except urllib.error.HTTPError as error:
        return error.code, None
    except (ValueError, OSError, http.client.HTTPException):
        diagnostics["reason"] = "TRANSPORT_ERROR"
        return status, None
    if len(payload) > 2_000_000:
        diagnostics.update(limit_exceeded=True, reason="RESPONSE_TOO_LARGE")
        return status, None
    try:
        return status, json.loads(payload)
    except (ValueError, RecursionError):
        diagnostics["reason"] = "JSON_DECODE_ERROR"
        return status, None


def main():
    parser = argparse.ArgumentParser()
    parser.parse_args()
    account = os.environ.get("CLOUDFLARE_ACCOUNT_ID", "")
    token = os.environ.get("CLOUDFLARE_API_TOKEN", "")
    if not re.fullmatch(r"[a-f0-9]{32}", account) or not token or any(c in token for c in "\r\n"):
        print(json.dumps({"status": "BLOCKED", "reason": "CREDENTIALS_MISSING_OR_MALFORMED"}))
        return 2
    diagnostics = {}
    report = ready(lambda query, variables: api_post(query, variables, token, diagnostics), account)
    report["schema"]["fetch"] = diagnostics
    print(json.dumps(report, sort_keys=True))
    return 0 if report["status"] == "PASS" else 2


if __name__ == "__main__":
    raise SystemExit(main())
