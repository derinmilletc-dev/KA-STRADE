import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import week_card as wc  # noqa: E402


def kl(closes):
    return [[0, "0", "0", "0", str(c)] for c in closes]


class Tests(unittest.TestCase):
    def test_parse_week(self):
        d = wc.parse_week(kl([100, 101, 102, 103, 104, 105, 106, 110]))
        self.assertEqual(d["price"], 110.0); self.assertEqual(d["change"], 10.0)

    def test_needs_eight_days_and_valid_rows(self):
        self.assertIsNone(wc.parse_week(kl([1, 2, 3])))
        self.assertIsNone(wc.parse_week("bozuk"))
        self.assertIsNone(wc.parse_week(kl([0, 1, 1, 1, 1, 1, 1, 1])))
        d = wc.parse_week([["x"], *kl([100, 100, 100, 100, 100, 100, 100, 90])])
        self.assertEqual(d["change"], -10.0)


if __name__ == "__main__":
    unittest.main()
