"""Regression coverage for the read-only connector and account request boundary."""
import json
import threading
import unittest
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.parse import urlsplit, parse_qs
from urllib.request import Request, urlopen

from local_app import AppServer, prepare_context, validate_answer
from nightscout_reader import NightscoutError, pull


class NightscoutTests(unittest.TestCase):
    def pull(self, reader):
        return pull('https://example.com', 'synthetic-readonly', '2026-11-24T00:00:00Z',
                    '2026-11-25T00:00:00Z', reader=reader, normalize=lambda url: url)

    def test_reads_collections_and_discounts_gaps_and_duplicate_treatments(self):
        calls = []
        def reader(url, headers=None):
            calls.append((url, headers))
            if '/authorization/' in url:
                return {'token': 'synthetic-bearer', 'permissionGroups': [['*:*:read'], []]}
            self.assertEqual(headers, {'Authorization': 'Bearer synthetic-bearer'})
            self.assertNotIn('synthetic-readonly', url)
            route = urlsplit(url)
            if not route.path.endswith('/profile.json'):
                self.assertTrue(any('$gte' in k for k in parse_qs(route.query)))
            if route.path.endswith('/entries.json'):
                return [{'date': 1795478400000, 'sgv': 100}, {'date': 1795478400000, 'sgv': 100}]
            if route.path.endswith('/treatments.json'):
                return [{'_id': 'one', 'created_at': '2026-11-24T01:00:00Z', 'insulin': 1}] * 2
            if route.path.endswith('/devicestatus.json'):
                return [{'created_at': '2026-11-24T01:00:00Z', 'openaps': {'suggested': {'units': 3}}, 'secret': 'omit-me'}]
            return []
        result = self.pull(reader)
        self.assertEqual(len(calls), 5)
        self.assertTrue(all(r['method'] == 'GET' for r in result['requests']))
        self.assertEqual(result['summary']['glucose_samples'], 1)
        self.assertEqual(result['summary']['coverage_percent'], 0.3)
        self.assertEqual(result['summary']['recorded_insulin_units'], 1)
        self.assertEqual(result['summary']['status_records_with_enacted_data'], 0)
        self.assertNotRegex(json.dumps(result), 'synthetic-bearer|synthetic-readonly|omit-me')

    def test_write_permissions_fail_before_collection_requests(self):
        for permissions in ([['*']], [['*:*:read'], ['api:treatments:create']], None):
            calls = []
            def reader(url, headers=None):
                calls.append(url)
                return {'token': 'synthetic-bearer', 'permissionGroups': permissions}
            with self.assertRaises(NightscoutError):
                self.pull(reader)
            self.assertEqual(len(calls), 1)

    def test_collection_failures_are_explicit(self):
        def reader(url, headers=None):
            if '/authorization/' in url:
                return {'token': 'synthetic', 'permissionGroups': [['api:entries:read']]}
            raise NightscoutError('Collection unavailable.')
        result = self.pull(reader)
        self.assertEqual(len(result['warnings']), 4)
        self.assertEqual(result['summary']['glucose_samples'], 0)
        self.assertIsNone(result['summary']['reference_bands_mgdl']['70_to_180_percent'])


class ConnectedAppTests(unittest.TestCase):
    report = {'rows': [{'id': 'R1', 'name': 'Dosing Mode', 'value': 'Open Loop'},
                       {'id': 'R2', 'name': 'Token', 'value': 'do-not-share'}]}

    def test_context_has_sources_rows_and_no_token(self):
        prompt, sources, safe_report = prepare_context('Can Open Loop give an SMB?', self.report,
            nightscout={'token': 'nightscout-token-value', 'summary': {'coverage_percent': 99}})
        self.assertIn('Open Loop', prompt)
        self.assertIn('coverage_percent', prompt)
        self.assertNotRegex(prompt, 'do-not-share|nightscout-token-value')
        self.assertTrue(all(s['path'].startswith(('updated-docs/', 'knowledge/answers/')) for s in sources))
        answer = {'answer': 'Fixture', 'cited_setting_ids': ['R1'], 'cited_source_ids': ['D1'],
                  'limits': [], 'follow_up_questions': []}
        self.assertEqual(validate_answer(answer, sources, safe_report), answer)
        with self.assertRaisesRegex(ValueError, 'not supplied'):
            validate_answer({**answer, 'cited_source_ids': ['D999']}, sources, safe_report)

    def test_http_routes_require_local_authorization_and_return_citations(self):
        with AppServer(('127.0.0.1', 0)) as server:
            base = f'http://127.0.0.1:{server.server_port}'
            server.provider_cache = [{'id': 'chatgpt', 'mode': 'account', 'available': True}]
            worker = threading.Thread(target=server.serve_forever, daemon=True)
            worker.start()
            try:
                status = json.load(urlopen(base + '/api/providers'))
                body = json.dumps({'request_id': 'synthetic-request', 'provider': 'chatgpt',
                    'question': 'Does Open Loop deliver SMBs?', 'report': self.report}).encode()
                headers = {'Origin': base, 'X-Trio-CSRF': status['csrf'], 'Content-Type': 'application/json'}
                with self.assertRaises(HTTPError) as error:
                    urlopen(Request(base + '/api/answer', body, {**headers, 'Origin': 'https://example.com'}))
                self.assertEqual(error.exception.code, 403)
                error.exception.close()
                answer = {'answer': 'Fixture', 'cited_setting_ids': ['R1'], 'cited_source_ids': ['D1'],
                          'limits': [], 'follow_up_questions': []}
                with patch('local_app.run_provider', return_value=answer):
                    response = json.load(urlopen(Request(base + '/api/answer', body, headers)))
                self.assertEqual(response['response'], answer)
                handoff = json.load(urlopen(Request(base + '/api/handoff', body, headers)))
                self.assertIn('Open Loop', handoff['prompt'])
                self.assertNotIn('do-not-share', handoff['prompt'])
            finally:
                server.shutdown()
                worker.join()


if __name__ == '__main__':
    unittest.main()
