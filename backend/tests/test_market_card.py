import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from app import market_card as mc  # noqa: E402


def t(symbol, price, change, volume=100_000_000):
    return {"symbol": symbol, "lastPrice": str(price), "priceChangePercent": str(change), "quoteVolume": str(volume)}


class Tests(unittest.TestCase):
    base = [t("BTCUSDT", 90000, 1.2), t("ETHUSDT", 3000, -0.5)]

    def test_picks_riser_and_faller_with_volume(self):
        d = mc.build_card(self.base + [t("AAAUSDT", 1, 12), t("BBBUSDT", 2, -9), t("JUNKUSDT", 1, 400, 1000), t("XRPBTC", 1, 50)])
        self.assertEqual(d["riser"]["symbol"], "AAAUSDT"); self.assertEqual(d["faller"]["symbol"], "BBBUSDT")
        self.assertEqual(d["btc"]["change"], 1.2)

    def test_no_riser_when_all_down(self):
        d = mc.build_card(self.base + [t("AAAUSDT", 1, -2)])
        self.assertIsNone(d["riser"]); self.assertEqual(d["faller"]["symbol"], "AAAUSDT")

    def test_missing_btc_or_garbage(self):
        self.assertIsNone(mc.build_card([t("ETHUSDT", 1, 1)]))
        self.assertIsNone(mc.build_card(["x", None, {"symbol": "BTCUSDT"}]))


if __name__ == "__main__":
    unittest.main()
