import importlib.util
import json
from pathlib import Path
import unittest

SCRIPT = Path(__file__).resolve().parents[1] / "readiness.py"


class ReadinessTests(unittest.TestCase):
    def setUp(self):
        self.assertTrue(SCRIPT.is_file(), "read-only analytics implementation is missing")
        spec = importlib.util.spec_from_file_location("readiness", SCRIPT)
        self.module = importlib.util.module_from_spec(spec)
        spec.loader.exec_module(self.module)

    def test_graphql_permission_failure_is_sanitized_not_zero(self):
        result = self.module.inspect_schema(lambda query, variables: (
            403, {"errors": [{"message": "SECRET", "extensions": {"code": "FORBIDDEN"}}]}))
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(result["reason"], "ANALYTICS_SCHEMA_UNAVAILABLE")
        self.assertNotIn("SECRET", json.dumps(result))

    def test_missing_dataset_never_becomes_zero_usage(self):
        result = self.module.inspect_schema(lambda query, variables: (
            200, {"data": {"__schema": {"types": []}}}))
        self.assertEqual(result["status"], "BLOCKED")
        self.assertEqual(result["reason"], "ANALYTICS_DATASETS_UNAVAILABLE")

    def test_schema_discovers_actual_type_names_and_required_fields(self):
        types = [{"name": "Query", "fields": [{"name": "viewer", "type": {"name": "Viewer"}}]},
                 {"name": "Viewer", "fields": [{"name": "accounts", "type": {"name": "Account"}}]},
                 {"name": "Account", "fields": [
            {"name": name, "type": {"kind": "LIST", "ofType": {"kind": "OBJECT", "name": name + "Row"}}}
            for name in self.module.DATASETS]}]
        for name in self.module.DATASETS:
            types += [{"name": name + "Row", "fields": [
                {"name": "sum", "type": {"kind": "OBJECT", "name": name + "Sum"}}]},
                {"name": name + "Sum", "fields": [
                    {"name": "requests", "type": {"kind": "SCALAR", "name": "Int"}}]}]
        result = self.module.inspect_schema(lambda query, variables: (
            200, {"data": {"__schema": {"queryType": {"name": "Query"}, "types": types}}}))
        self.assertEqual(result["status"], "PASS")
        self.assertEqual(result.get("contract"), {"queryType": {"name": "Query"}, "types": types})
        self.assertEqual(result["datasets"]["workersInvocationsAdaptive"]["sum"], ["requests"])

    def test_unrelated_types_cannot_impersonate_account_datasets(self):
        types = [{"name": "Unrelated", "fields": [
            {"name": name, "type": {"kind": "OBJECT", "name": "Unrelated"}}
            for name in self.module.DATASETS]}]
        result = self.module.inspect_schema(lambda query, variables: (
            200, {"data": {"__schema": {"types": types}}}))
        self.assertEqual(result["status"], "BLOCKED")

    def test_unknown_quota_metrics_block_without_inventing_query(self):
        calls = []
        def post(query, variables):
            calls.append(query)
            return 200, {"data": {"__schema": {"types": []}}}
        report = self.module.ready(post, "a" * 32)
        self.assertEqual(report["status"], "BLOCKED")
        self.assertEqual(len(calls), 1)
        self.assertNotIn("usage", report)


if __name__ == "__main__":
    unittest.main()
