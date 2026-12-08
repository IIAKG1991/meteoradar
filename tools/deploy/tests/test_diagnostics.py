"""Offline regressions for bounded, non-secret release failure evidence."""
import contextlib
import importlib.util
import io
import subprocess
import sys
import json
from pathlib import Path
import tempfile
import unittest
from unittest.mock import patch, Mock
import urllib.error


def load(name):
    spec = importlib.util.spec_from_file_location(name, Path(__file__).resolve().parents[1] / (name + '.py'))
    module = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(module)
    return module


class ArtifactDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        self.module = load('artifact')
        self.tmp = tempfile.TemporaryDirectory()
        self.addCleanup(self.tmp.cleanup)
        self.root = Path(self.tmp.name)
        for path, content in [('wrangler.json', json.dumps(self.module.release_config())),
                              ('bundle/worker.js', 'SECRET'), ('dist/index.html', 'SECRET')]:
            target = self.root / path
            target.parent.mkdir(parents=True, exist_ok=True)
            target.write_text(content)

    def cli(self, node='v24.1.0', error=None):
        stdout, stderr = io.StringIO(), io.StringIO()
        with patch('sys.argv', ['artifact', 'seal', str(self.root), '--application', 'unused', '--node-version', node]), patch.object(self.module, 'checkout_sha', side_effect=error, return_value=self.module.SHA), contextlib.redirect_stdout(stdout), contextlib.redirect_stderr(stderr):
            code = self.module.main()
        return code, stdout.getvalue(), stderr.getvalue()

    def test_digest_only_stdout_and_failure_stderr(self):
        code, out, err = self.cli()
        self.assertEqual(code, 0)
        self.assertRegex(out, r'^[0-9a-f]{64}\n$')
        self.assertEqual(err, '')
        self.assertEqual(self.cli(node='SECRET'), (2, '', 'BLOCKED: BUILD_PROVENANCE\n'))

    def test_required_paths_allowlisted_without_extra_names_or_contents(self):
        (self.root / 'bundle/worker.js').unlink()
        (self.root / 'dist/index.html').unlink()
        (self.root / 'SECRET_FILENAME').write_text('SECRET')
        self.assertEqual(self.cli(), (2, '', 'BLOCKED: ARTIFACT_REQUIRED_FILES missing=bundle/worker.js,dist/index.html\n'))

    def test_config_symlink_io_and_provenance_reasons_are_safe(self):
        (self.root / 'wrangler.json').write_text('SECRET invalid json')
        self.assertEqual(self.cli(), (2, '', 'BLOCKED: ARTIFACT_CONFIG\n'))
        (self.root / 'wrangler.json').write_text(json.dumps(self.module.release_config()))
        (self.root / 'SECRET_LINK').symlink_to(self.root / 'dist/index.html')
        self.assertEqual(self.cli(), (2, '', 'BLOCKED: ARTIFACT_LINK_OR_SPECIAL_FILE\n'))
        for error, reason in [(OSError('SECRET'), 'ARTIFACT_IO_ERROR'),
                              (ValueError('SECRET'), 'ARTIFACT_VALIDATION_ERROR'),
                              (ValueError('APPLICATION_SHA_MISMATCH'), 'APPLICATION_SHA_MISMATCH'),
                              (self.module.subprocess.CalledProcessError(1, 'SECRET'), 'APPLICATION_CHECKOUT_ERROR')]:
            with self.subTest(reason=reason):
                self.assertEqual(self.cli(error=error), (2, '', 'BLOCKED: ' + reason + '\n'))


class ReadinessDiagnosticsTests(unittest.TestCase):
    def setUp(self):
        self.module = load('readiness')

    def report(self, payload=b'{}', status=200, error=None, read_error=None):
        response = Mock(status=status)
        response.read.side_effect = payload if isinstance(payload, tuple) else read_error
        response.read.return_value = payload
        response.__enter__ = Mock(return_value=response)
        response.__exit__ = Mock(return_value=False)
        opener = Mock()
        opener.open.side_effect = error
        opener.open.return_value = response
        stdout = io.StringIO()
        with patch.object(self.module.urllib.request, 'build_opener', return_value=opener), patch.dict(self.module.os.environ, {'CLOUDFLARE_API_TOKEN': 'SECRET', 'CLOUDFLARE_ACCOUNT_ID': 'a' * 32}), patch('sys.argv', ['readiness']), contextlib.redirect_stdout(stdout):
            self.assertEqual(self.module.main(), 2)
        self.assertNotIn('SECRET', stdout.getvalue())
        return json.loads(stdout.getvalue())['schema']

    def assert_http_exception_cli(self, stage, exception, status):
        script = """
import http.client
import runpy
import sys
from unittest.mock import Mock, patch
response = Mock(status=200)
response.__enter__ = Mock(return_value=response)
response.__exit__ = Mock(return_value=False)
opener = Mock()
opener.open.return_value = response
error = (http.client.IncompleteRead(b'SECRET', 10) if sys.argv[3] == 'incomplete'
         else http.client.BadStatusLine('garbage status line SECRET'))
if sys.argv[2] == 'read':
    response.read.side_effect = error
else:
    opener.open.side_effect = error
path = sys.argv[1]
sys.argv = [path]
with patch('urllib.request.build_opener', return_value=opener):
    runpy.run_path(path, run_name='__main__')
"""
        result = subprocess.run(
            [sys.executable, '-c', script, self.module.__file__, stage, exception],
            env={**self.module.os.environ, 'CLOUDFLARE_API_TOKEN': 'SECRET',
                 'CLOUDFLARE_ACCOUNT_ID': 'a' * 32},
            capture_output=True, text=True, timeout=30)
        self.assertEqual(result.returncode, 2)
        self.assertNotIn('SECRET', result.stdout + result.stderr)
        self.assertNotIn('Traceback', result.stdout + result.stderr)
        self.assertEqual(result.stderr, '')
        report = json.loads(result.stdout)
        self.assertEqual(report['status'], 'BLOCKED')
        self.assertEqual(report['schema']['http_status'], status)
        self.assertEqual(report['schema']['fetch'],
                         {'bytes_read': 0, 'limit_exceeded': False,
                          'reason': 'TRANSPORT_ERROR'})

    def test_read_incomplete_read_cli_is_bounded(self):
        self.assert_http_exception_cli('read', 'incomplete', 200)

    def test_open_bad_status_line_cli_is_bounded(self):
        self.assert_http_exception_cli('open', 'bad_status', 0)

    def test_malformed_type_cli_retains_stage_and_last_response_bytes(self):
        root = b'{"data":{"__schema":{"queryType":{"name":"Query"}}}}'
        last = b'{"data":{"__type":null},"ignored":"SECRET"}'
        report = self.report((root, last))
        self.assertEqual(report['reason'], 'ANALYTICS_SCHEMA_MALFORMED')
        self.assertEqual(report['stage'], '__type')
        self.assertEqual(report['request_ordinal'], 2)
        self.assertEqual(report['type_name'], 'Query')
        self.assertEqual(report['violation'], 'null')
        self.assertEqual(report['shape']['__type'], 'null')
        self.assertEqual(report['contract'], {'queryType': {'name': 'Query'}, 'types': []})
        self.assertEqual(report['fetch'], {'bytes_read': len(last), 'limit_exceeded': False})

    def test_json_failure_preserves_status_and_bytes(self):
        report = self.report(b'SECRET')
        self.assertEqual(report.get('http_status'), 200)
        self.assertEqual(report.get('fetch', {}), {'bytes_read': 6, 'limit_exceeded': False, 'reason': 'JSON_DECODE_ERROR'})

    def test_size_cap_rejects_even_valid_json(self):
        report = self.report(b'{}' + b' ' * 1_999_999)
        self.assertEqual(report.get('http_status'), 200)
        self.assertEqual(report.get('fetch', {}), {'bytes_read': 2_000_001, 'limit_exceeded': True, 'reason': 'RESPONSE_TOO_LARGE'})
        report = self.report(b'{}' + b' ' * 1_999_998)
        self.assertEqual(report['reason'], 'ANALYTICS_SCHEMA_MALFORMED')
        self.assertEqual(report.get('fetch', {}), {'bytes_read': 2_000_000, 'limit_exceeded': False})

    def test_transport_error_retains_known_status(self):
        for status, kwargs in [(0, {'error': OSError('SECRET')}), (200, {'read_error': OSError('SECRET')})]:
            with self.subTest(status=status):
                report = self.report(**kwargs)
                self.assertEqual(report.get('http_status'), status)
                self.assertEqual(report.get('fetch', {}), {'bytes_read': 0, 'limit_exceeded': False, 'reason': 'TRANSPORT_ERROR'})

    def test_http_error_is_not_inferred_from_transport(self):
        report = self.report(error=urllib.error.HTTPError('SECRET', 403, 'SECRET', {}, None))
        self.assertEqual(report.get('http_status'), 403)
        self.assertEqual(report.get('fetch', {}), {'bytes_read': 0, 'limit_exceeded': False})

    def test_invalid_unicode_is_bounded_json_failure(self):
        report = self.report(b'\xff')
        self.assertEqual(report.get('http_status'), 200)
        self.assertEqual(report.get('fetch', {})['reason'], 'JSON_DECODE_ERROR')

    def test_sanitization_and_truncation_remain_failclosed(self):
        schema = {'queryType': {'name': 'Query'}, 'types': [{'name': 'Query', 'description': 'SECRET', 'fields': [{'name': 'viewer', 'type': {'kind': 'LIST', 'name': None}}]}]}
        report = self.report(json.dumps({'data': {'__schema': schema, '__type': schema['types'][0]}, 'SECRET': 'SECRET'}).encode())
        self.assertEqual(report['reason'], 'ANALYTICS_TYPE_REF_TRUNCATED')
        self.assertIn('contract', report)
