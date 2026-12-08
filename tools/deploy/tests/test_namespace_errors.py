"""Offline namespace boundary classification; no live Cloudflare requests."""
import http.client
import io
import json
import unittest
from unittest.mock import patch

import test_update


class NamespaceErrorTests(unittest.TestCase):
    def setUp(self):
        self.fixture = test_update.UpdateTests()
        self.fixture.setUp()
        self.m = self.fixture.m
        self.path = ("/accounts/" + test_update.ACCOUNT
                     + "/workers/durable_objects/namespaces?page=1&per_page=100")

    def cases(self):
        return [
            ("http", None, "NAMESPACE_HTTP_ERROR", 403),
            ("status", b"SECRET", "NAMESPACE_HTTP_ERROR", 503),
            ("transport", None, "NAMESPACE_TRANSPORT_ERROR", None),
            ("read", None, "NAMESPACE_TRANSPORT_ERROR", None),
            ("json", b"SECRET", "NAMESPACE_INVALID_JSON", None),
            ("encoding", b"\xff", "NAMESPACE_INVALID_JSON", None),
            ("oversize", b"x" * 2_000_001, "NAMESPACE_RESPONSE_TOO_LARGE", None),
            ("envelope", b'{"success":false,"errors":["SECRET"],"result":["FOREIGN_SECRET"]}',
             "NAMESPACE_INVALID_ENVELOPE", None),
            ("array", b'["SECRET"]', "NAMESPACE_INVALID_ENVELOPE", None),
        ]

    def configure(self, opener, kind, raw):
        response = opener.return_value.open.return_value.__enter__.return_value
        response.status = 503 if kind == "status" else 200
        response.read.return_value = raw
        if kind == "http":
            error = self.m.urllib.error.HTTPError(
                "https://SECRET", 403, "SECRET", {"SECRET": "SECRET"}, io.BytesIO(b"SECRET"))
            opener.return_value.open.side_effect = error
        elif kind == "transport":
            opener.return_value.open.side_effect = self.m.urllib.error.URLError("SECRET")
        elif kind == "read":
            response.read.side_effect = OSError("SECRET")
        return response

    def test_namespace_failure_reason_survives_to_sanitized_ownership_report(self):
        for kind, raw, reason, status in self.cases():
            with self.subTest(kind=kind), patch.object(self.m.urllib.request, "build_opener") as opener:
                response = self.configure(opener, kind, raw)
                def api(method, path, **kw):
                    if "/namespaces?" in path:
                        return self.m.api_request(method, path, None, "SECRET_TOKEN", **kw)
                    return self.fixture.api(method, path, **kw)
                report = self.m.ownership_status(api, test_update.ACCOUNT)
                self.assertEqual((report["status"], report["stage"], report["reason"]),
                                 ("BLOCKED", "namespaces", reason))
                check = report["checks"][-1]
                self.assertEqual(check.get("http_status"), status)
                self.assertNotIn("SECRET", json.dumps(report))
                self.assertNotIn(test_update.NAMESPACE, json.dumps(report))
                self.assertNotIn("switches", [c["stage"] for c in report["checks"]])
                if kind not in ("http", "transport", "status"):
                    response.read.assert_called_once_with(2_000_001)
                if kind == "envelope":
                    self.assertEqual(check["fields"]["success"]["actual_type"], "boolean")
                    self.assertFalse(check["success_true"])
                    self.assertFalse(check["errors_empty"])

    def test_other_paths_and_methods_keep_generic_failure(self):
        for method, path in [
                ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/subdomain"),
                ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/scripts/meteoradar/settings"),
                ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/scripts/meteoradar/subdomain"),
                ("POST", self.path),
                ("GET", self.path.replace("page=1&", "page=11&")),
                ("GET", "/graphql")]:
            for kind, raw, _, _ in self.cases():
                with self.subTest(method=method, path=path, kind=kind), patch.object(
                        self.m.urllib.request, "build_opener") as opener:
                    self.configure(opener, kind, raw)
                    with self.assertRaisesRegex(ValueError, "^API_UNAVAILABLE_OR_MALFORMED$"):
                        self.m.api_request(method, path, None, "SECRET_TOKEN", envelope=True)

    def test_protocol_transport_failure_is_sanitized_only_for_namespace_get(self):
        for path in (self.path, "/unused"):
            with self.subTest(path=path), patch.object(
                    self.m.urllib.request, "build_opener") as opener:
                opener.return_value.open.side_effect = http.client.RemoteDisconnected("SECRET")
                if path == self.path:
                    with self.assertRaisesRegex(ValueError, "^NAMESPACE_TRANSPORT_ERROR$"):
                        self.m.api_request("GET", path, None, "fake", envelope=True)
                else:
                    with self.assertRaisesRegex(ValueError, "^API_UNAVAILABLE_OR_MALFORMED$"):
                        self.m.api_request("GET", path, None, "fake", envelope=True)
        with patch.object(self.m.urllib.request, "build_opener") as opener:
            opener.return_value.open.side_effect = http.client.IncompleteRead(b"SECRET")
            with self.assertRaises(Exception) as caught:
                self.m.api_request("GET", self.path, None, "fake", envelope=True)
            self.assertIsInstance(caught.exception, ValueError)
            self.assertEqual(str(caught.exception), "NAMESPACE_TRANSPORT_ERROR")

    def test_valid_namespace_envelope_and_result_are_unchanged(self):
        data = dict(self.fixture.api("GET", self.path), success=True, errors=[])
        for envelope in (False, True):
            with self.subTest(envelope=envelope), patch.object(
                    self.m.urllib.request, "build_opener") as opener:
                self.configure(opener, "valid", json.dumps(data).encode())
                self.assertEqual(self.m.api_request("GET", self.path, None, "fake", envelope=envelope),
                                 data if envelope else data["result"])

    def ownership_with_envelope(self, data):
        with patch.object(self.m.urllib.request, "build_opener") as opener:
            self.configure(opener, "valid", json.dumps(data).encode())
            def api(method, path, **kw):
                if "/namespaces?" in path:
                    return self.m.api_request(method, path, None, "SECRET_TOKEN", **kw)
                return self.fixture.api(method, path, **kw)
            report = self.m.ownership_status(api, test_update.ACCOUNT)
        self.assertNotIn("SECRET", json.dumps(report))
        self.assertNotIn(test_update.NAMESPACE, json.dumps(report))
        return report

    def test_explicit_null_errors_allows_verified_namespace_ownership(self):
        data = dict(self.fixture.api("GET", self.path), success=True, errors=None)
        report = self.ownership_with_envelope(data)
        self.assertEqual((report["status"], report["reason"]), ("PASS", "OWNERSHIP_VERIFIED"))
        for envelope in (False, True):
            with self.subTest(envelope=envelope), patch.object(
                    self.m.urllib.request, "build_opener") as opener:
                self.configure(opener, "valid", json.dumps(data).encode())
                self.assertEqual(self.m.api_request("GET", self.path, None, "fake", envelope=envelope),
                                 data if envelope else data["result"])

    def test_null_errors_diagnostic_still_blocks_nontrue_success(self):
        for success in (False, None, 1, "true"):
            data = dict(self.fixture.api("GET", self.path), success=success, errors=None)
            report = self.ownership_with_envelope(data)
            self.assertEqual(report["reason"], "NAMESPACE_INVALID_ENVELOPE")
            check = report["checks"][-1]
            self.assertFalse(check["success_true"])
            self.assertTrue(check["errors_empty"])
            self.assertEqual(check["fields"]["errors"],
                             {"present": True, "expected_type": "array|null", "actual_type": "null"})

    def test_missing_nonempty_or_wrong_type_errors_remain_blocked(self):
        for errors in (["SECRET"], {}, "", False, 0, "SECRET"):
            data = dict(self.fixture.api("GET", self.path), success=True, errors=errors)
            report = self.ownership_with_envelope(data)
            self.assertEqual(report["reason"], "NAMESPACE_INVALID_ENVELOPE")
            self.assertFalse(report["checks"][-1]["errors_empty"])
        data.pop("errors")
        report = self.ownership_with_envelope(data)
        self.assertEqual(report["reason"], "NAMESPACE_INVALID_ENVELOPE")
        self.assertFalse(report["checks"][-1]["errors_empty"])

    def test_null_errors_does_not_bypass_inventory_or_owner_checks(self):
        data = dict(self.fixture.api("GET", self.path), success=True, errors=None)
        for changes, reason in [
                ({"result": None}, "NAMESPACE_INVENTORY"),
                ({"result": ["SECRET"]}, "NAMESPACE_INVENTORY"),
                ({"result_info": None}, "NAMESPACE_INVENTORY"),
                ({"result_info": dict(data["result_info"], count=2)}, "NAMESPACE_INVENTORY"),
                *[({"result": [dict(self.fixture.namespace, **{key: value})]}, "NAMESPACE_OWNER")
                  for key, value in [("script", "SECRET"), ("class", "SECRET"),
                                     ("use_sqlite", False), ("id", "SECRET")]]]:
            with self.subTest(changes=changes):
                report = self.ownership_with_envelope(dict(data, **changes))
                self.assertEqual((report["status"], report["reason"]), ("BLOCKED", reason))

    def test_null_errors_is_not_accepted_outside_bounded_namespace_get(self):
        data = dict(self.fixture.api("GET", self.path), success=True, errors=None)
        for method, path in [("POST", self.path), ("GET", self.path.replace("page=1&", "page=11&")),
                             ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/subdomain"),
                             ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/scripts/meteoradar/settings"),
                             ("GET", "/accounts/" + test_update.ACCOUNT + "/workers/scripts/meteoradar/subdomain"),
                             ("GET", "/graphql")]:
            with self.subTest(method=method, path=path), patch.object(
                    self.m.urllib.request, "build_opener") as opener:
                self.configure(opener, "valid", json.dumps(data).encode())
                with self.assertRaisesRegex(ValueError, "^API_UNAVAILABLE_OR_MALFORMED$"):
                    self.m.api_request(method, path, None, "fake", envelope=True)
