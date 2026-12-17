"""Provider normalization regression tests; no network or credentials required."""
import ast
from pathlib import Path
import unittest

source = Path(__file__).resolve().parents[1] / 'app' / 'main.py'
tree = ast.parse(source.read_text())
node = next(n for n in tree.body if isinstance(n, ast.FunctionDef) and n.name == 'normalize_matches')
namespace = {}
exec(compile(ast.Module(body=[node], type_ignores=[]), str(source), 'exec'), namespace)
normalize = namespace['normalize_matches']

def fixture(mid=1, date='2026-11-01T20:00:00Z'):
    return dict(id=mid, utcDate=date, competition={'code':'PD'}, status='FINISHED',
                homeTeam={'id':1,'name':'Home'}, awayTeam={'id':2,'name':'Away'},
                score={'fullTime':{'home':2,'away':0}})

class MatchNormalizationTests(unittest.TestCase):
    def test_valid_score(self):
        self.assertEqual(normalize([fixture()],1,10,'all')[0]['awayGoals'],0)
    def test_malformed_rows(self):
        self.assertEqual(normalize([None,42,{},dict(fixture(),competition=None)],1,10,'all'),[])
    def test_invalid_ids(self):
        self.assertEqual(normalize([fixture(x) for x in (0,-1,True,'1',[])],1,10,'all'),[])
    def test_invalid_dates(self):
        self.assertEqual(normalize([fixture(1,x) for x in (None,'bad','2026-11-01',123)],1,10,'all'),[])
    def test_duplicate_and_limit(self):
        self.assertEqual([m['id'] for m in normalize([fixture(),fixture(),fixture(2,'2026-11-02T20:00:00Z')],1,2,'all')],[2,1])
    def test_venue(self):
        self.assertEqual(normalize([fixture()],1,10,'away'),[])
        self.assertEqual(len(normalize([fixture()],2,10,'away')),1)
    def test_unrelated_team(self):
        self.assertEqual(normalize([fixture()],3,10,'all'),[])
    def test_other_competition_and_unfinished(self):
        self.assertEqual(normalize([dict(fixture(),competition={'code':'CL'}),dict(fixture(),status='SCHEDULED')],1,10,'all'),[])
    def test_invalid_scores_remain_unknown(self):
        for score in (None,{}, {'fullTime':{'home':-1,'away':True}}, {'fullTime':{'home':'2','away':1.5}}):
            row=normalize([dict(fixture(),score=score)],1,10,'all')[0]
            self.assertIsNone(row['homeGoals'])
            self.assertIsNone(row['awayGoals'])
    def test_missing_team_name(self):
        self.assertEqual(normalize([dict(fixture(),homeTeam={'id':1})],1,10,'all'),[])
    def test_non_list(self):
        self.assertEqual(normalize(None,1,10,'all'),[])

if __name__ == '__main__':
    unittest.main()
