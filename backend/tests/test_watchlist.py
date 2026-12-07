"""Takip listesi eşitleme: temizlik, yeni kayıt kazanır, eski kayıt mevcut listeyi bozmaz."""
import asyncio
import sys
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import watchlist as wl  # noqa: E402


class FakePool:
    def __init__(self):
        self.row = None
    async def execute(self, q, *a):
        if q.startswith("INSERT"):
            user, symbols, rev = a
            if self.row is None or self.row["rev"] <= rev:
                self.row = {"symbols": symbols, "rev": rev}
    async def fetchrow(self, q, *a):
        return self.row


class WatchlistTests(unittest.TestCase):
    def setUp(self):
        wl._SCHEMA_DONE.clear()

    def test_clean(self):
        self.assertEqual(wl.clean(["btcusdt", "BTCUSDT", "bad", "ETHUSDT", 3]), ["BTCUSDT", "ETHUSDT"])
        self.assertEqual(len(wl.clean([f"A{i}BCUSDT" for i in range(150)])), wl.MAX_SYMBOLS)

    def test_newer_wins_older_ignored(self):
        pool = FakePool()
        first = asyncio.run(wl.store(pool, "u", ["BTCUSDT"], 100))
        self.assertEqual(first, {"symbols": ["BTCUSDT"], "rev": 100})
        newer = asyncio.run(wl.store(pool, "u", ["ETHUSDT"], 200))
        self.assertEqual(newer["symbols"], ["ETHUSDT"])
        older = asyncio.run(wl.store(pool, "u", ["XRPUSDT"], 150))
        self.assertEqual(older, {"symbols": ["ETHUSDT"], "rev": 200})

    def test_empty_user(self):
        self.assertEqual(asyncio.run(wl.load(FakePool(), "u")), {"symbols": [], "rev": 0})


if __name__ == "__main__":
    unittest.main()
