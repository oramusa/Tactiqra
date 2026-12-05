"""HTTP contract tests using mocked upstream responses, never live credentials."""
import os
import unittest
from unittest.mock import patch
import httpx
from fastapi.testclient import TestClient
from app.main import app

class ProviderHTTPTests(unittest.TestCase):
    def request(self, handler, path='/api/laliga/teams/1/recent-matches', token='test-token'):
        with patch.dict(os.environ, {'FOOTBALL_DATA_API_KEY':token}):
            with TestClient(app) as client:
                original = app.state.client
                mock = httpx.AsyncClient(transport=httpx.MockTransport(handler))
                app.state.client = mock
                try:
                    return client.get(path)
                finally:
                    client.portal.call(mock.aclose)
                    app.state.client = original

    def test_missing_key(self):
        self.assertEqual(self.request(lambda r: self.fail('Unexpected upstream request'), token='').status_code,503)
    def test_rate_limit(self):
        self.assertEqual(self.request(lambda r:httpx.Response(429)).status_code,429)
    def test_provider_failure(self):
        self.assertEqual(self.request(lambda r:httpx.Response(500)).status_code,502)
    def test_timeout(self):
        def fail(r):
            raise httpx.ReadTimeout('timeout',request=r)
        self.assertEqual(self.request(fail).status_code,502)
    def test_invalid_json(self):
        self.assertEqual(self.request(lambda r:httpx.Response(200,text='not JSON')).status_code,502)
    def test_invalid_match_list(self):
        self.assertEqual(self.request(lambda r:httpx.Response(200,json={'matches':None})).status_code,502)
    def test_empty_history(self):
        r=self.request(lambda r:httpx.Response(200,json={'matches':[]}))
        self.assertEqual(r.status_code,200)
        self.assertEqual(r.json()['selectedCount'],0)
        self.assertFalse(r.json()['coverage']['complete'])
    def test_independent_windows(self):
        calls=[]
        def handler(r):
            calls.append((r.url.path,r.url.params['limit']))
            return httpx.Response(200,json={'matches':[]})
        r=self.request(handler,'/api/v1/opponentiq/match-windows?own_team_id=1&opponent_team_id=2&own_match_limit=13&opponent_match_limit=47')
        self.assertEqual(r.status_code,200)
        self.assertEqual(calls,[('/v4/teams/1/matches','13'),('/v4/teams/2/matches','47')])
        self.assertFalse(r.json()['comparison_ready'])
    def test_same_team_rejected(self):
        r=self.request(lambda r:self.fail('Unexpected upstream request'),'/api/v1/opponentiq/match-windows?own_team_id=1&opponent_team_id=1')
        self.assertEqual(r.status_code,422)
    def test_invalid_venue(self):
        self.assertEqual(self.request(lambda r:self.fail('Unexpected upstream request'),'/api/laliga/teams/1/recent-matches?venue=invalid').status_code,422)

    def test_team_catalog_invalid_json(self):
        self.assertEqual(self.request(lambda r:httpx.Response(200,text='invalid'),'/api/laliga/teams').status_code,502)
    def test_team_catalog_invalid_shape(self):
        self.assertEqual(self.request(lambda r:httpx.Response(200,json={'teams':None}),'/api/laliga/teams').status_code,502)
    def test_team_catalog_deduplicates_and_filters(self):
        rows=[{'id':1,'name':'Team A'},{'id':1,'name':'Duplicate'},None,{'id':True,'name':'Invalid'},{'id':2,'name':' '}]
        r=self.request(lambda r:httpx.Response(200,json={'teams':rows}),'/api/laliga/teams')
        self.assertEqual(r.status_code,200)
        self.assertEqual([t['id'] for t in r.json()['teams']],[1])
    def test_team_catalog_all_invalid(self):
        self.assertEqual(self.request(lambda r:httpx.Response(200,json={'teams':[{}]}),'/api/laliga/teams').status_code,502)
