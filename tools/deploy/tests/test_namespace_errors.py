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
