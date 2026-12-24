"""Genel piyasa taraması: tüm coinler sayılır, yoğunlukta durur, yarım tur eski sonucu ezmez."""
import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.market_breadth import MarketBreadth  # noqa: E402


async def no_sleep(_seconds):
    return None


class BreadthTests(unittest.TestCase):
    def run_scan(self, breadth, symbols, direction, busy=lambda: False):
        asyncio.run(breadth.scan(symbols, direction, busy, no_sleep))

    def test_counts_every_symbol(self):
        async def direction(symbol):
            return ["LONG", "SHORT", "BEKLE"][int(symbol) % 3]
        breadth = MarketBreadth(clock=lambda: 1000.0)
        self.run_scan(breadth, [str(i) for i in range(600)], direction)
        view = breadth.snapshot()
        self.assertEqual((view["total"], view["scanned"], view["long"], view["short"]), (600, 600, 200, 200))
        self.assertFalse(breadth.due())

    def test_keeps_signal_per_symbol(self):
        async def direction(symbol):
            return ("LONG", ["SHORT", 90]) if symbol == "A" else ("SHORT", ["BEKLE", 40])
        breadth = MarketBreadth(clock=lambda: 1000.0)
        self.run_scan(breadth, ["A", "B"], direction)
        self.assertEqual(breadth.listing()["signals"], {"A": ["SHORT", 90], "B": ["BEKLE", 40]})
        self.assertEqual((breadth.snapshot()["long"], breadth.snapshot()["short"]), (1, 1))

    def test_busy_or_failing_scan_keeps_previous_result(self):
        async def ok(_symbol):
            return "LONG"

        async def broken(_symbol):
            raise RuntimeError("429")
        now = [1000.0]
        breadth = MarketBreadth(clock=lambda: now[0])
        self.run_scan(breadth, ["A", "B"], ok)
        now[0] = 2000.0
        self.assertTrue(breadth.due())
        self.run_scan(breadth, ["A", "B"], ok, busy=lambda: True)
        self.run_scan(breadth, ["A"] * 40, broken)
        self.assertEqual(breadth.snapshot()["updated_at"], 1000.0)

    def test_first_scan_publishes_signals_as_they_arrive(self):
        seen = []
        breadth = MarketBreadth(clock=lambda: 1000.0)

        async def direction(symbol):
            seen.append(len(breadth.listing()["signals"]))
            return "LONG"
        self.run_scan(breadth, ["A", "B", "C", "D", "E", "F", "G"], direction)
        self.assertEqual(seen, [0, 0, 0, 3, 3, 3, 6])  # üçerli tarar, her üçlü hemen listeye girer
        self.assertEqual(breadth.listing()["progress_total"], 7)

    def test_scan_fetches_enough_candles_for_the_analyst(self):
        from app import main
        from app.analyst_v2 import PREF_BARS
        # Son (açık) mum atılır; kalan sayı analistin istediğinden az olursa her coin "Bekle" çıkar.
        self.assertGreater(main.BREADTH_CANDLES - 1, PREF_BARS)


if __name__ == "__main__":
    unittest.main()
