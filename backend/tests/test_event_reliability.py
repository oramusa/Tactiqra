import unittest
from app.event_reliability import event_reliability, valid_xy


class ReliabilityTests(unittest.TestCase):
    def test_coordinates(self):
        for value in ([0, 0], [120, 80]):
            self.assertTrue(valid_xy(value))
        for value in (None, [], [121, 0], [True, 0], [float("nan"), 1]):
            self.assertFalse(valid_xy(value))

    def test_missing_and_zero(self):
        events = [
            {"team": {"id": 1}, "type": {"name": "Shot"}, "shot": {"statsbomb_xg": 0}, "location": [10, 20]},
            {"team": {"id": 1}, "type": {"name": "Shot"}},
            {"team": {"id": 2}, "type": {"name": "Pass"}, "pass": {"recipient": {"id": 9}}, "location": [0, 0]},
            {"team": {"id": 2}, "type": {"name": "Pass"}},
        ]
        sides = event_reliability(events, 1, 2)["sides"]
        self.assertEqual(sides["own"]["shot_xg"], {"known": 1, "total": 2, "missing": 1, "ratio": .5})
        self.assertIsNone(sides["own"]["pass_geometry"]["ratio"])
        self.assertEqual(sides["opponent"]["pass_payload"]["known"], 1)
        self.assertEqual(sides["opponent"]["completed_pass_recipient"]["total"], 1)
        self.assertEqual(sides["opponent"]["pass_geometry"]["known"], 0)

    def test_empty(self):
        for side in event_reliability([], 1, 2)["sides"].values():
            self.assertEqual(side["events"], 0)
            self.assertIsNone(side["shot_xg"]["ratio"])


if __name__ == "__main__":
    unittest.main()
