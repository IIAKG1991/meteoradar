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

    def targeted_post(self, schema, calls=None):
        def post(query, variables):
            if calls is not None:
                calls.append((query, variables))
            if "types {" in query:
                return 200, None
            if "__type(" in query:
                item = next((t for t in schema["types"] if isinstance(t, dict) and t.get("name") == variables["name"]), None)
                return 200, {"data": {"__type": item}}
            return 200, {"data": {"__schema": {"queryType": schema["queryType"]}}}
        return post

    def test_discovery_fetches_only_reachable_types_not_full_schema(self):
        schema = self.schema_fixture()
        schema["types"].append({"name": "Unrelated", "fields": []})
        calls = []
        report = self.module.inspect_schema(self.targeted_post(schema, calls))
        self.assertEqual(report["status"], "PASS")
        self.assertNotIn("Unrelated", json.dumps(report))
        self.assertTrue(all("types {" not in query for query, _ in calls))
        self.assertLessEqual(len(calls), 65)

    def test_settings_and_input_contract_are_discovered_without_unrelated_datasets(self):
        schema = self.schema_fixture()
        schema["types"][2]["fields"] += [
            {"name": "settings", "type": {"kind": "OBJECT", "name": "Settings"}},
            {"name": "unrelatedDataset", "type": {"kind": "OBJECT", "name": "Unrelated"}}]
        schema["types"] += [
            {"name": "Settings", "fields": [
                {"name": "workersInvocationsAdaptive", "type": {"kind": "OBJECT", "name": "Limits"}},
                {"name": "unrelatedDataset", "type": {"kind": "OBJECT", "name": "Unrelated"}}]},
            {"name": "Limits", "fields": [
                {"name": "enabled", "type": {"kind": "SCALAR", "name": "Boolean"}}]}]
        report = self.inspect(schema)
        self.assertEqual(report["status"], "PASS")
        self.assertIn("Limits", json.dumps(report))
        self.assertNotIn("Unrelated", json.dumps(report))

    def test_recursive_type_discovery_stops_at_fixed_budget(self):
        schema = self.schema_fixture()
        schema["types"][4]["fields"].append(
            {"name": "next", "type": {"kind": "OBJECT", "name": "Chain0"}})
        for i in range(70):
            schema["types"].append({"name": "Chain" + str(i), "fields": [
                {"name": "next", "type": {"kind": "OBJECT", "name": "Chain" + str(i + 1)}}]})
        calls = []
        report = self.module.inspect_schema(self.targeted_post(schema, calls))
        self.assertEqual(report["reason"], "ANALYTICS_DISCOVERY_LIMIT")
        self.assertEqual(len(calls), 65)
        self.assertEqual(len(report["contract"]["types"]), 64)

    def test_later_fetch_failure_retains_sanitized_partial_evidence(self):
        schema = self.schema_fixture()
        transport = self.targeted_post(schema)
        def post(query, variables):
            if variables.get("name") == "Row":
                return 200, {"errors": [{"message": "SECRET"}]}
            return transport(query, variables)
        report = self.module.inspect_schema(post)
        self.assertEqual(report["reason"], "ANALYTICS_SCHEMA_UNAVAILABLE")
        self.assertTrue(report["contract"]["types"])
        self.assertNotIn("SECRET", json.dumps(report))

    def test_root_malformed_diagnostics_distinguish_shape_without_values(self):
        cases = [({}, "missing"), ({"queryType": None}, "null"),
                 ({"queryType": "SECRET"}, "wrong-shape"),
                 ({"queryType": {"name": "SECRET!"}}, "wrong-shape")]
        for schema, violation in cases:
            with self.subTest(violation=violation, schema=schema):
                report = self.module.inspect_schema(lambda *args: (
                    200, {"data": {"__schema": schema}, "SECRET": "SECRET"}))
                self.assertEqual(report["reason"], "ANALYTICS_SCHEMA_MALFORMED")
                self.assertEqual(report.get("stage"), "queryType")
                self.assertEqual(report.get("request_ordinal"), 1)
                self.assertEqual(report.get("violation"), violation)
                self.assertEqual(report.get("http_status"), 200)
                self.assertNotIn("type_name", report)
                self.assertNotIn("contract", report)
                self.assertTrue(report.get("shape"))
                self.assertNotIn("SECRET", json.dumps(report))

    def test_type_malformed_diagnostics_preserve_only_completed_contract(self):
        cases = [({}, "missing", "__type"), ({"__type": None}, "null", "__type"),
                 ({"__type": "SECRET"}, "wrong-shape", "__type"),
                 ({"__type": {"name": "SECRET"}}, "name-mismatch", "name"),
                 ({"__type": {"name": "Viewer", "fields": [{"name": "accounts",
                    "type": {"kind": "OBJECT", "name": "Account"}, "args": None}]}},
                  "null", "args")]
        for data, violation, field in cases:
            with self.subTest(violation=violation, field=field):
                schema = self.schema_fixture()
                transport = self.targeted_post(schema)
                def post(query, variables):
                    if variables.get("name") == "Viewer":
                        return 200, {"data": data, "SECRET": "SECRET"}
                    return transport(query, variables)
                report = self.module.inspect_schema(post)
                self.assertEqual(report.get("stage"), "__type")
                self.assertEqual(report.get("request_ordinal"), 3)
                self.assertEqual(report.get("type_name"), "Viewer")
                self.assertEqual(report.get("violation"), violation)
                self.assertEqual(report.get("field"), field)
                self.assertEqual(report.get("http_status"), 200)
                self.assertEqual(report.get("contract"), {
                    "queryType": {"name": "Query"}, "types": [schema["types"][0]]})
                self.assertEqual(report["shape"]["container"], "object")
                self.assertEqual(report["shape"][field],
                                 {"missing": "missing", "null": "null",
                                  "wrong-shape": "string", "name-mismatch": "string"}[violation])
                self.assertLess(len(json.dumps(report)), 2000)
                self.assertNotIn("SECRET", json.dumps(report))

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
        self.assertEqual(result["reason"], "ANALYTICS_SCHEMA_MALFORMED")

    def test_schema_discovers_actual_type_names_and_required_fields(self):
        types = [{"name": "Query", "fields": [{"name": "viewer", "type": {"kind": "OBJECT", "name": "Viewer"}}]},
                 {"name": "Viewer", "fields": [{"name": "accounts", "type": {"kind": "OBJECT", "name": "Account"}}]},
                 {"name": "Account", "fields": [
            {"name": name, "type": {"kind": "LIST", "name": None, "ofType": {"kind": "OBJECT", "name": name + "Row"}}}
            for name in self.module.DATASETS]}]
        for name in self.module.DATASETS:
            types += [{"name": name + "Row", "fields": [
                {"name": "sum", "type": {"kind": "OBJECT", "name": name + "Sum"}}]},
                {"name": name + "Sum", "fields": [
                    {"name": "requests", "type": {"kind": "SCALAR", "name": "Int"}}]}]
        result = self.inspect({"queryType": {"name": "Query"}, "types": types})
        self.assertEqual(result["status"], "PASS")
        self.assertEqual({t["name"]: t for t in result["contract"]["types"]},
                         {t["name"]: t for t in types})
        self.assertEqual(result["datasets"]["workersInvocationsAdaptive"]["sum"], ["requests"])

    def test_unrelated_types_cannot_impersonate_account_datasets(self):
        types = [{"name": "Unrelated", "fields": [
            {"name": name, "type": {"kind": "OBJECT", "name": "Unrelated"}}
            for name in self.module.DATASETS]}]
        result = self.module.inspect_schema(lambda query, variables: (
            200, {"data": {"__schema": {"types": types}}}))
        self.assertEqual(result["status"], "BLOCKED")

    def schema_fixture(self):
        def ref(name):
            return {"kind": "OBJECT", "name": name}
        def wrapped(name, kind="OBJECT"):
            return {"kind": "NON_NULL", "name": None, "ofType": {
                "kind": "LIST", "name": None, "ofType": {
                    "kind": "NON_NULL", "name": None, "ofType": {"kind": kind, "name": name}}}}
        types = [
            {"name": "Query", "fields": [{"name": "viewer", "type": ref("Viewer")}]},
            {"name": "Viewer", "fields": [{"name": "accounts", "type": wrapped("Account")}]},
            {"name": "Account", "fields": [
                {"name": name, "args": [{"name": "orderBy", "defaultValue": "[]",
                    "type": wrapped("Order", "ENUM")}], "type": wrapped("Row")}
                for name in self.module.DATASETS]},
            {"name": "Row", "fields": [{"name": "sum", "type": ref("Sum")}]},
            {"name": "Sum", "fields": [{"name": "requests",
                "type": {"kind": "SCALAR", "name": "Int"}}]},
            {"name": "Order", "kind": "ENUM", "enumValues": [{"name": "ASC"}, {"name": "DESC"}]}]
        return {"queryType": {"name": "Query"}, "types": types}

    def inspect(self, schema):
        if not isinstance(schema, dict) or "queryType" not in schema:
            return self.module.inspect_schema(lambda *args: (200, {"data": {"__schema": schema}}))
        return self.module.inspect_schema(self.targeted_post(schema))

    def test_nested_wrappers_arguments_enums_and_defaults_survive(self):
        schema = self.schema_fixture()
        report = self.inspect(schema)
        self.assertEqual(report["status"], "PASS")
        self.assertEqual({t["name"]: t for t in report["contract"]["types"]},
                         {t["name"]: t for t in schema["types"]})
        self.assertIn("defaultValue", self.module.INTROSPECTION)
        self.assertIn("enumValues", self.module.INTROSPECTION)
        self.assertEqual(self.module.TYPE_REF.count("ofType"), 8)

    def test_remaining_truncated_argument_blocks_but_retains_contract(self):
        schema = self.schema_fixture()
        schema["types"][2]["fields"][0]["args"][0]["type"] = {
            "kind": "LIST", "name": None}
        report = self.inspect(schema)
        self.assertEqual(report["status"], "BLOCKED")
        self.assertEqual(report.get("reason"), "ANALYTICS_TYPE_REF_TRUNCATED")
        self.assertIn("contract", report)

    def test_missing_dataset_preserves_sanitized_contract(self):
        schema = self.schema_fixture()
        schema["types"][2]["fields"].pop()
        schema["remote_error"] = "SECRET"
        schema["types"][0]["description"] = "SECRET"
        report = self.inspect(schema)
        self.assertEqual(report["status"], "BLOCKED")
        self.assertIn("contract", report)
        self.assertNotIn("SECRET", json.dumps(report))

    def test_malformed_structure_keeps_only_validated_root(self):
        for schema in (None, [], {"queryType": {"name": "Query"}, "types": [None]},
                       {"queryType": {"name": "Query"}, "types": [{"name": "SECRET!", "fields": "SECRET"}]}):
            with self.subTest(schema=schema):
                report = self.inspect(schema)
                self.assertEqual(report["status"], "BLOCKED")
                if isinstance(schema, dict):
                    self.assertEqual(report.get("contract"), {"queryType": {"name": "Query"}, "types": []})
                else:
                    self.assertNotIn("contract", report)
                self.assertNotIn("SECRET", json.dumps(report))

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
