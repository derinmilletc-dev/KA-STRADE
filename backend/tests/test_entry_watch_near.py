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


class NearCooldownTests(unittest.TestCase):
    def setUp(self):
        entry_watch._USER_NEAR_LAST.clear()

    def test_same_coin_waits_four_hours(self):
        from datetime import datetime, timedelta, timezone
        now = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
        keys = [f"ncool:{int((now - timedelta(minutes=10)).timestamp())}"]
        self.assertFalse(entry_watch.near_cooled(keys, "u1", now))
        keys = [f"ncool:{int((now - timedelta(hours=5)).timestamp())}"]
        self.assertTrue(entry_watch.near_cooled(keys, "u1", now))

    def test_first_alert_is_allowed(self):
        from datetime import datetime, timezone
        self.assertTrue(entry_watch.near_cooled([], "u1", datetime(2026, 12, 8, tzinfo=timezone.utc)))

    def test_user_gap_across_coins(self):
        from datetime import datetime, timedelta, timezone
        now = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)
        entry_watch._USER_NEAR_LAST["u1"] = (now - timedelta(minutes=5)).timestamp()
        self.assertFalse(entry_watch.near_cooled([], "u1", now))
        self.assertTrue(entry_watch.near_cooled([], "u2", now))
