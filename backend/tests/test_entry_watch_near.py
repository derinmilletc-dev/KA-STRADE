import unittest

from app import entry_watch

DATA = {"price": 100.0, "levels": {"support": [{"price": 95.0}, {"price": 99.7}], "resistance": [{"price": 103.0}]}}


class NearLevelTests(unittest.TestCase):
    def test_arms_only_inside_zone(self):
        found = entry_watch.detect_near(DATA, [])
        self.assertEqual(len(found), 1)
        key, item = next(iter(found.items()))
        self.assertTrue(key.startswith("near:support:"))
        self.assertEqual(item["side"], "support")
        self.assertIn("yaklaşıyor", item["verb"])

    def test_far_levels_stay_silent(self):
        far = {"price": 100.0, "levels": {"support": [{"price": 90.0}], "resistance": [{"price": 110.0}]}}
        self.assertEqual(entry_watch.detect_near(far, []), {})

    def test_hysteresis_keeps_key_until_one_percent(self):
        key = next(iter(entry_watch.detect_near(DATA, [])))
        drift = {"price": 100.6, "levels": {"support": [{"price": 99.7}], "resistance": []}}
        self.assertIn(key, entry_watch.detect_near(drift, [key]))
        self.assertEqual(entry_watch.detect_near(drift, []), {})
        gone = {"price": 101.2, "levels": {"support": [{"price": 99.7}], "resistance": []}}
        self.assertEqual(entry_watch.detect_near(gone, [key]), {})

    def test_message_is_not_advice(self):
        found = entry_watch.detect_near(DATA, [])
        title, body = entry_watch.near_message("BTCUSDT", found, list(found))
        self.assertIn("BTCUSDT", title)
        self.assertIn("karar senin", body)

    def test_bad_price_is_ignored(self):
        self.assertEqual(entry_watch.detect_near({"price": None, "levels": DATA["levels"]}, []), {})


if __name__ == "__main__":
    unittest.main()
