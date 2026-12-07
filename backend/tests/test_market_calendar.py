"""Piyasa takvimi: ufuk, sıralama, kapsam bildirimi."""
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import market_events  # noqa: E402


class CalendarTests(unittest.TestCase):
    NOW = datetime(2026, 12, 7, 12, 0, tzinfo=timezone.utc)

    def test_lists_next_events_in_order(self):
        data = market_events.calendar(self.NOW, days=21)
        kinds = [item["kind"] for item in data["items"]]
        self.assertEqual(kinds, ["fomc", "cpi"])                   # 9 ve 10 Aralık; sonraki olay 8 Ocak (21 gün dışı)
        minutes = [item["minutes"] for item in data["items"]]
        self.assertEqual(minutes, sorted(minutes)); self.assertTrue(all(m >= -30 for m in minutes))
        self.assertTrue(data["covered"]); self.assertIn("next_funding", data)

    def test_horizon_limits_and_clamps(self):
        short = market_events.calendar(self.NOW, days=1)
        self.assertEqual(short["items"], [])                       # ilk olay 2 gün sonra
        self.assertLessEqual(len(market_events.calendar(self.NOW, days=999)["items"]), 12)
        self.assertGreaterEqual(len(market_events.calendar(self.NOW, days=0)["items"]), 0)

    def test_not_covered_after_calendar_end(self):
        far = datetime(2028, 3, 1, tzinfo=timezone.utc)
        data = market_events.calendar(far)
        self.assertFalse(data["covered"]); self.assertEqual(data["items"], [])


if __name__ == "__main__":
    unittest.main()
