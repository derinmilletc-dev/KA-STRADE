"""Sinyal değişimi: titreşme korumaları, ilk görüş, bekleme süresi, tek hesap çok kullanıcı."""
import asyncio
import sys
import unittest
from datetime import datetime, timedelta, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import signal_watch as sw  # noqa: E402

NOW = datetime(2026, 12, 8, 12, 0, tzinfo=timezone.utc)


class DecideTests(unittest.TestCase):
    def test_first_sight_only_records(self):
        self.assertEqual(sw.decide(None, None, "LONG", 80, NOW), (False, "LONG"))

    def test_flip_notifies_when_confident(self):
        self.assertEqual(sw.decide("LONG", None, "SHORT", 72, NOW), (True, "SHORT"))
        self.assertEqual(sw.decide("SHORT", NOW - timedelta(hours=5), "LONG", 60, NOW), (True, "LONG"))

    def test_same_direction_wait_and_low_confidence_are_quiet(self):
        self.assertEqual(sw.decide("LONG", None, "LONG", 90, NOW), (False, "LONG"))
        self.assertEqual(sw.decide("LONG", None, "BEKLE", 55, NOW), (False, "LONG"))      # BEKLE onaylı yönü bozmaz
        self.assertEqual(sw.decide("LONG", None, "SHORT", 59, NOW), (False, "LONG"))      # güven yetmiyor

    def test_cooldown_blocks_whipsaw(self):
        self.assertEqual(sw.decide("LONG", NOW - timedelta(hours=1), "SHORT", 90, NOW), (False, "LONG"))

    def test_message_is_plain(self):
        title, body = sw.message("SOLUSDT", "LONG", "SHORT", 71)
        self.assertIn("SOL", title); self.assertIn("LONG → SHORT", body); self.assertIn("%71", body); self.assertIn("Tavsiye değil", body)

    def test_candles_drop_unclosed(self):
        rows = [[i * 3600000, "1", "2", "0.5", "1.5", "10"] for i in range(5)]
        self.assertEqual(len(sw.candles_from(rows)), 4)
        self.assertEqual(sw.candles_from(["bozuk", [1, 2]]), [])


class Pool:
    def __init__(self, state=None):
        self.state = state
        self.writes = []
    async def execute(self, q, *a):
        if q.startswith("INSERT"):
            self.writes.append(a)
    async def fetchrow(self, q, *a):
        return self.state
    async def fetch(self, *a):
        return []


class App:
    def __init__(self, pool):
        self.state = type("S", (), {"db_pool": pool})()


class RunTests(unittest.TestCase):
    def run_flow(self, state, reading):
        pool = Pool(state)
        push = AsyncMock(return_value=1)
        with patch.object(sw, "_watchers", AsyncMock(return_value={"SOLUSDT": ["u1", "u2"]})), patch.object(sw, "read_direction", AsyncMock(return_value=reading)), patch.object(sw, "_push", push):
            n = asyncio.run(sw.run_once(App(pool), NOW))
        return n, push, pool

    def test_flip_goes_to_every_watcher_once_per_user(self):
        n, push, pool = self.run_flow({"confirmed": "LONG", "flipped_at": None}, ("SHORT", 75))
        self.assertEqual(n, 2); self.assertEqual(push.await_count, 2)
        self.assertEqual(push.await_args.args[-1], "/analyst?coin=SOLUSDT"); self.assertEqual(len(pool.writes), 1)

    def test_first_sight_records_without_push(self):
        n, push, pool = self.run_flow(None, ("LONG", 80))
        self.assertEqual(n, 0); push.assert_not_awaited(); self.assertEqual(len(pool.writes), 1)

    def test_no_change_no_write_no_push(self):
        n, push, pool = self.run_flow({"confirmed": "LONG", "flipped_at": None}, ("LONG", 80))
        self.assertEqual(n, 0); push.assert_not_awaited(); self.assertEqual(pool.writes, [])

    def test_missing_data_is_skipped(self):
        n, push, pool = self.run_flow({"confirmed": "LONG", "flipped_at": None}, None)
        self.assertEqual(n, 0); push.assert_not_awaited()


if __name__ == "__main__":
    unittest.main()
