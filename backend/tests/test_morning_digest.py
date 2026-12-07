"""Sabah özeti: zamanlama, güvenli coin listesi, bildirim metni, tek seferlik gönderim."""
import asyncio
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import morning_digest as md  # noqa: E402


def utc(*args):
    return datetime(*args, tzinfo=timezone.utc)


class TimingTests(unittest.TestCase):
    def test_due_inside_window_only(self):
        # Johannesburg UTC+2: 06:30 UTC = 08:30 yerel
        self.assertTrue(md.is_due(utc(2026, 12, 7, 6, 30), "Africa/Johannesburg", 8, None))
        self.assertFalse(md.is_due(utc(2026, 12, 7, 5, 30), "Africa/Johannesburg", 8, None))       # 07:30 yerel: erken
        self.assertFalse(md.is_due(utc(2026, 12, 7, 12, 30), "Africa/Johannesburg", 8, None))      # 14:30 yerel: pencere geçti
        self.assertTrue(md.is_due(utc(2026, 12, 7, 11, 59), "Africa/Johannesburg", 8, None))       # 13:59 yerel: 6 saat dolmadı

    def test_not_twice_a_day_and_bad_input(self):
        self.assertFalse(md.is_due(utc(2026, 12, 7, 6, 30), "Africa/Johannesburg", 8, "2026-12-07"))
        self.assertTrue(md.is_due(utc(2026, 12, 7, 6, 30), "Africa/Johannesburg", 8, "2026-12-06"))
        self.assertFalse(md.is_due(utc(2026, 12, 7, 6, 30), "Mars/Olympus", 8, None))
        self.assertFalse(md.is_due(utc(2026, 12, 7, 6, 30), "UTC", 99, None))

    def test_local_date_follows_user_zone(self):
        # 22:30 UTC = ertesi gün 00:30 Istanbul(+3): saat 0'a ayarlıysa yerel tarihe göre gönderilir
        self.assertTrue(md.is_due(utc(2026, 12, 7, 21, 30), "Europe/Istanbul", 0, "2026-12-07"))


class SymbolTests(unittest.TestCase):
    def test_clean_symbols(self):
        self.assertEqual(md.clean_symbols(["btcusdt", "BTCUSDT", "ETHUSDT", "bad", "X;DROP", 5, None]), ["BTCUSDT", "ETHUSDT"])
        self.assertEqual(len(md.clean_symbols([f"A{i}BCUSDT" for i in range(20)])), md.MAX_SYMBOLS)
        self.assertEqual(md.clean_symbols("BTCUSDT"), [])


class TextTests(unittest.TestCase):
    def test_body_fits_and_is_plain(self):
        rows = [{"symbol": f"LONGCOINNAME{i}USDT", "change": i - 3.2, "rsi": 40 + i} for i in range(8)]
        title, body = md.build_digest(rows, ["FOMC faiz kararı 21:00"])
        self.assertLessEqual(len(body), md.BODY_LIMIT); self.assertIn("coin daha", body); self.assertIn("📅 Bugün: FOMC", body)
        self.assertIn("RSI", body); self.assertLessEqual(len(title), 80)

    def test_small_list_shows_everything_and_missing_rsi_ok(self):
        title, body = md.build_digest([{"symbol": "BTCUSDT", "change": 1.234, "rsi": 62.4}, {"symbol": "ETHUSDT", "change": -2.4, "rsi": None}], [])
        self.assertIn("🟢 BTC +1,2% · RSI 62", body); self.assertIn("🔴 ETH -2,4%", body); self.assertNotIn("coin daha", body)

    def test_empty_and_advice_free(self):
        self.assertIn("coin yok", md.build_digest([], [])[1])
        text = " ".join(md.build_digest([{"symbol": "BTCUSDT", "change": 5, "rsi": 80}], [])).lower()
        self.assertNotIn("al ", text.replace("coin", "")); self.assertNotIn("sat ", text)

    def test_events_within_24h_in_user_zone(self):
        from app.market_events import EVENTS
        at, _kind, name = next(item for item in EVENTS if item[0] > utc(2026, 12, 7))
        events = md.todays_events(at.replace(hour=0, minute=0) if False else at - (at - at) - __import__("datetime").timedelta(hours=3), "UTC")
        self.assertTrue(any(name in item for item in events))
        self.assertEqual(md.todays_events(utc(2020, 1, 1), "UTC"), [])


class RunTests(unittest.TestCase):
    class Pool:
        def __init__(self, rows):
            self.rows = rows
        async def execute(self, *a): return None
        async def fetch(self, *a): return self.rows
        async def fetchrow(self, *a): return {"user_id": "u"}

    class App:
        def __init__(self, pool):
            self.state = type("S", (), {"db_pool": pool})()

    def row(self, last=None, symbols='["BTCUSDT"]'):
        return {"user_id": "u", "enabled": True, "hour": 8, "tz": "Africa/Johannesburg", "symbols": symbols, "last_sent_date": last}

    def run_once(self, rows, claim=True):
        send = AsyncMock(return_value=1)
        with patch.object(md, "_claim", AsyncMock(return_value=claim)), patch.object(md, "send_digest", send):
            n = asyncio.run(md.run_once(self.App(self.Pool(rows)), utc(2026, 12, 7, 6, 30)))
        return n, send

    def test_sends_once_when_due(self):
        n, send = self.run_once([self.row()]); self.assertEqual(n, 1); send.assert_awaited_once()

    def test_skips_when_sent_empty_or_claimed(self):
        for rows, claim in (([self.row("2026-12-07")], True), ([self.row()], False)):
            n, send = self.run_once(rows, claim); self.assertEqual(n, 0); send.assert_not_awaited()

    def test_empty_list_still_sends_with_defaults(self):
        n, send = self.run_once([self.row(symbols="[]")]); self.assertEqual(n, 1); send.assert_awaited_once()
        self.assertEqual(md.effective_symbols([]), md.DEFAULT_SYMBOLS); self.assertEqual(md.effective_symbols(["XRPUSDT"]), ["XRPUSDT"])

    def test_one_failure_does_not_stop_others(self):
        send = AsyncMock(side_effect=[RuntimeError("x"), 1])
        rows = [self.row(), {**self.row(), "user_id": "v"}]
        with patch.object(md, "_claim", AsyncMock(return_value=True)), patch.object(md, "send_digest", send):
            n = asyncio.run(md.run_once(self.App(self.Pool(rows)), utc(2026, 12, 7, 6, 30)))
        self.assertEqual(n, 1)


if __name__ == "__main__":
    unittest.main()
