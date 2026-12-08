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


class EveningWeeklyTests(unittest.TestCase):
    ROWS = [{"symbol": "BTCUSDT", "change": 1.2, "rsi": 60}, {"symbol": "ETHUSDT", "change": -2.5, "rsi": 40}, {"symbol": "SOLUSDT", "change": 4.1, "rsi": 70}]

    def test_weekly_only_on_sunday(self):
        sunday, monday = utc(2026, 12, 6, 16, 30), utc(2026, 12, 7, 16, 30)   # 16:30 UTC = 18:30 Johannesburg
        self.assertEqual(sunday.weekday(), 6)
        self.assertTrue(md.is_due(sunday, "Africa/Johannesburg", 18, None, md.WEEKLY_WEEKDAY))
        self.assertFalse(md.is_due(monday, "Africa/Johannesburg", 18, None, md.WEEKLY_WEEKDAY))
        self.assertTrue(md.is_due(monday, "Africa/Johannesburg", 18, None))

    def test_week_change(self):
        self.assertAlmostEqual(md.week_change([100, 0, 0, 0, 0, 0, 0, 110]), 10.0)
        self.assertIsNone(md.week_change([100, 110]))
        self.assertIsNone(md.week_change([0, 1, 1, 1, 1, 1, 1, 1]))

    def test_evening_text_has_extremes_and_no_rsi(self):
        title, body = md.build_digest(self.ROWS, [], "evening")
        self.assertIn("🌙", title); self.assertNotIn("RSI", body)
        self.assertIn("⬆ SOL +4,1%", body); self.assertIn("⬇ ETH -2,5%", body)

    def test_weekly_text_and_limits(self):
        title, body = md.build_digest(self.ROWS, ["FOMC 21:00"], "weekly")
        self.assertIn("📆", title); self.assertNotIn("FOMC", body); self.assertLessEqual(len(body), md.BODY_LIMIT)
        _t, b = md.build_digest(self.ROWS, ["FOMC faiz kararı 21:00"], "evening"); self.assertIn("📅 Yakında: FOMC", b)

    def test_extremes_needs_difference(self):
        self.assertEqual(md.extremes([self.ROWS[0]]), "")
        self.assertEqual(md.extremes([{"symbol": "AUSDT", "change": 1}, {"symbol": "BUSDT", "change": 1}]), "")


class EventAlertTests(unittest.TestCase):
    def test_due_events_window(self):
        from app.market_events import EVENTS
        at, kind, name = EVENTS[0]
        from datetime import timedelta
        self.assertEqual([e[1] for e in md.due_events(at - timedelta(minutes=45))], [kind])
        self.assertEqual(md.due_events(at - timedelta(minutes=90)), [])
        self.assertEqual(md.due_events(at + timedelta(minutes=1)), [])

    def test_reminder_text_is_plain_and_local(self):
        from app.market_events import EVENTS
        at, kind, name = next(e for e in EVENTS if e[1] == "fomc")
        title, body = md.reminder_text(kind, name, 45, at, "Africa/Johannesburg")
        self.assertIn("45 dk sonra", title); self.assertIn("⏰", title); self.assertIn("Bilgi amaçlıdır", body)
        self.assertRegex(body, r"^\d\d:\d\d ·")
        self.assertIn("birazdan", md.reminder_text(kind, name, 1, at, "UTC")[0])

    def test_run_sends_reminder_once_claimed(self):
        from app.market_events import EVENTS
        from datetime import timedelta
        at = EVENTS[0][0]
        row = {"user_id": "u", "enabled": False, "hour": 8, "tz": "UTC", "symbols": "[]", "event_alert": True}
        push = AsyncMock(return_value=1)
        for claim, expected in ((True, 1), (False, 0)):
            with patch.object(md, "_claim_event", AsyncMock(return_value=claim)), patch.object(md, "_push", push):
                n = asyncio.run(md.run_once(RunTests.App(RunTests.Pool([row])), at - timedelta(minutes=30)))
            self.assertEqual(n, expected)


class KindRunTests(unittest.TestCase):
    Pool = RunTests.Pool
    App = RunTests.App

    def row(self, **extra):
        base = {"user_id": "u", "enabled": False, "hour": 8, "tz": "Africa/Johannesburg", "symbols": "[]", "last_sent_date": None,
                "evening_enabled": False, "evening_hour": 20, "weekly_enabled": False, "weekly_hour": 18, "last_evening_date": None, "last_weekly_date": None}
        return {**base, **extra}

    def run_once(self, rows, now):
        send = AsyncMock(return_value=1)
        with patch.object(md, "_claim", AsyncMock(return_value=True)), patch.object(md, "send_digest", send):
            n = asyncio.run(md.run_once(self.App(self.Pool(rows)), now))
        return n, send

    def test_evening_sends_at_its_hour(self):
        n, send = self.run_once([self.row(evening_enabled=True)], utc(2026, 12, 7, 18, 30))   # 20:30 yerel
        self.assertEqual(n, 1); self.assertEqual(send.await_args.args[-1], "evening")

    def test_disabled_kinds_stay_quiet(self):
        n, send = self.run_once([self.row()], utc(2026, 12, 7, 18, 30)); self.assertEqual(n, 0); send.assert_not_awaited()

    def test_all_three_can_fire_independently(self):
        # Pazar 18:30 yerel: haftalık hazır; sabah/akşam saati değil
        n, send = self.run_once([self.row(enabled=True, weekly_enabled=True, evening_enabled=True)], utc(2026, 12, 6, 16, 30))
        self.assertEqual([c.args[-1] for c in send.await_args_list], ["weekly"])

    def test_settings_defaults_for_old_rows(self):
        old = {"enabled": True, "hour": 8, "tz": "UTC", "symbols": "[]"}
        got = md._settings(old)
        self.assertFalse(got["evening_enabled"]); self.assertEqual(got["evening_hour"], 20); self.assertEqual(got["weekly_hour"], 18)


if __name__ == "__main__":
    unittest.main()


class KaisCommentTests(unittest.TestCase):
    def rows(self, *changes, rsi=None):
        return [{"symbol": f"C{i}USDT", "change": c, "rsi": rsi} for i, c in enumerate(changes)]

    def test_mood_levels(self):
        for changes, word in (((4, 5), "güçlü yeşil"), ((1, 1), "hafif yeşil"), ((0.1, -0.1), "yatay"), ((-1, -2), "hafif kırmızı"), ((-4, -6), "belirgin kırmızı")):
            self.assertIn(word, md.kais_comment(self.rows(*changes), []))

    def test_event_note_beats_rsi(self):
        c = md.kais_comment(self.rows(1, 1, rsi=90), ["FOMC 21:00"])
        self.assertIn("Haber saati yakın", c); self.assertNotIn("RSI", c)

    def test_rsi_notes_only_in_morning(self):
        self.assertIn("RSI 80: aşırı ısınmış", md.kais_comment(self.rows(1, rsi=80), []))
        self.assertIn("RSI 20: aşırı satım", md.kais_comment(self.rows(1, rsi=20), []))
        self.assertNotIn("RSI", md.kais_comment(self.rows(1, rsi=80), [], "evening"))

    def test_weekly_wording_and_divergence(self):
        self.assertIn("Bu hafta", md.kais_comment(self.rows(1, 1), [], "weekly"))
        self.assertIn("ayrışıyor", md.kais_comment(self.rows(8, -2), []))

    def test_empty_and_in_digest_and_advice_free(self):
        self.assertEqual(md.kais_comment([], []), "")
        _t, body = md.build_digest(self.rows(5, 4, rsi=80), ["FOMC 21:00"])
        self.assertIn("💬 Kais:", body); self.assertLessEqual(len(body), md.BODY_LIMIT)
        text = body.lower().replace("coin", "")
        for bad in ("al ", "sat ", "kesin", "garanti"):
            self.assertNotIn(bad, text)

    def test_comment_never_pushes_body_over_limit_with_many_coins(self):
        rows = [{"symbol": f"LONGCOINNAME{i}USDT", "change": i - 3.2, "rsi": 40 + i} for i in range(8)]
        _t, body = md.build_digest(rows, ["FOMC faiz kararı 21:00"])
        self.assertLessEqual(len(body), md.BODY_LIMIT)
