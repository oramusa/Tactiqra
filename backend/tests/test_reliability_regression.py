import unittest
from app.event_reliability import event_reliability, window_reliability
from app.evidence_validation import validate_evidence


class RegressionTests(unittest.TestCase):
    def test_weighted_window(self):
        def match(mid, n, known):
            events = [{"id": str(i), "team": {"id": 1}, "type": {"name": "Shot"},
                       "shot": {"statsbomb_xg": 0} if i < known else {}} for i in range(n)]
            return {"match_id": mid, "status": "provisional",
                    "data_reliability": event_reliability(events, 1, 2)}
        rows = [match(1, 1, 1), match(2, 9, 0), {"match_id": 3, "status": "unavailable"}]
        w = window_reliability(rows, 5)
        self.assertEqual(w["sides"]["own"]["shot_xg"]["ratio"], .1)
        self.assertEqual(w["covered_matches"], 2)
        self.assertEqual(w["unavailable_matches"], 1)
        self.assertEqual(w["unreturned_matches"], 2)
        self.assertIsNone(w["sides"]["opponent"]["shot_xg"]["ratio"])
        with self.assertRaises(ValueError):
            window_reliability([rows[0], rows[0]], 5)

    def test_evidence(self):
        events = [{"id": "pass"}, {"id": "shot"}]
        analysis = {"attacking_patterns": {"own": {"chains": [{"shot_id": "shot", "pass_ids": ["pass"]}]}},
                    "spatial_network": {"own": {"nodes": [{"id": 42}], "links": [{"ids": ["pass"]}]}},
                    "set_piece_intelligence": {"own": {"corner": {"shots": [{"id": "shot", "restart_id": None}]}}}}
        audit = validate_evidence(events, analysis)
        self.assertEqual(audit["invalid_references"], 0)
        self.assertEqual(audit["modules"]["spatial_network"]["references"], 1)
        analysis["attacking_patterns"]["own"]["chains"][0]["pass_ids"].append("foreign")
        self.assertEqual(validate_evidence(events, analysis)["invalid_references"], 1)

    def test_empty_window(self):
        w = window_reliability([], 5)
        self.assertEqual(w["covered_matches"], 0)
        self.assertIsNone(w["sides"]["own"]["shot_xg"]["ratio"])
