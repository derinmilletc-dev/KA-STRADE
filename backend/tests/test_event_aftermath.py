"""Haber sonrası bildirim: zamanlama, hareket hesabı, tek sefer, mesaj."""
import asyncio
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import event_aftermath as ea  # noqa: E402
from app.market_events import EVENTS  # noqa: E402

AT = EVENTS[0][0]


def rows(start, end, n=15):
    return [[0, str(start), "0", "0", str(end if i == n - 1 else start)] for i in range(n)]


class Pool:
    def __init__(self, first=True):
        self.first = first
    async def execute(self, *a): pass
    async def fetchrow(self, *a):
        r, self.first = self.first, False
        return {"event_at": "x"} if r else None
    async def fetch(self, *a): return [{"user_id": "u1"}, {"user_id": "u2"}]


class App:
    def __init__(self, pool): self.state = type("S", (), {"db_pool": pool})()


class Tests(unittest.TestCase):
    def test_window(self):
        self.assertEqual(ea.due_aftermath(AT + timedelta(minutes=5)), [])
        self.assertEqual(len(ea.due_aftermath(AT + timedelta(minutes=16))), 1)
        self.assertEqual(ea.due_aftermath(AT + timedelta(minutes=120)), [])

    def test_move(self):
        self.assertAlmostEqual(ea.move_from(rows(100, 98)), -2.0)
        self.assertIsNone(ea.move_from(rows(100, 98, 5)))
        self.assertIsNone(ea.move_from("bozuk"))

    def test_message(self):
        t, b = ea.message("FOMC faiz kararı", {"BTC": -2.04, "ETH": 0.3})
        self.assertIn("FOMC", t); self.assertIn("BTC -2,0%", b); self.assertIn("ETH +0,3%", b); self.assertIn("Sert", b); self.assertIn("tavsiye değil", b)
        self.assertIn("pek oynamadı", ea.message("x", {"BTC": 0.1})[1])

    def run_flow(self, pool, moves):
        push = AsyncMock(return_value=1)
        with patch.object(ea, "_moves", AsyncMock(return_value=moves)), patch.object(ea, "_push", push):
            n = asyncio.run(ea.run_once(App(pool), AT + timedelta(minutes=16)))
        return n, push

    def test_sent_to_all_once(self):
        n, push = self.run_flow(Pool(True), {"BTC": 1.0})
        self.assertEqual(n, 2); self.assertEqual(push.await_args.args[-1], "/analyst?coin=BTCUSDT")

    def test_already_sent_or_no_data(self):
        n, push = self.run_flow(Pool(False), {"BTC": 1.0}); self.assertEqual(n, 0)
        n, push = self.run_flow(Pool(True), {}); self.assertEqual(n, 0); push.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
