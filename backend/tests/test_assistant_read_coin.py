"""Kais AI canlı derin okuma: read_coin aracı, seviye/gerekçe filtresi ve işlem kararı notu."""
import asyncio
import unittest
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app import coin_read_service
from app.assistant_llm import RISK_NOTE_PRESENT, TRADE_DECISION_ASK
from app.assistant_response import grounded_on_live_read, read_levels, safe_response
from app.assistant_tools import ARGUMENT_MODELS, AssistantTools, ReadCoinArguments

RAW = {
    "price": 90123.4, "atr": 410.0,
    "summary": {"lean": "LONG", "confidence": "Orta", "title": "Yükseliş yönü ağır basıyor", "text": "3 zaman diliminde yükseliş.",
                "conflict": None, "alignment": {"up": 3, "down": 1, "flat": 2, "total": 6}, "regime": "trend", "volatility": "normal", "bias": 0.9,
                "flags": [{"tone": "warn", "text": "1 saatlik grafikte RSI uyumsuzluğu."}]},
    "timeframes": [{"tf": "1h", "label": "1 saatlik", "trend": "up", "rsi": 61.2, "rsi_state": "normal", "ema": "up", "event": None,
                    "divergence": "bearish", "patterns": [{"name": "pin"}], "score": 1.5, "price": 90123.4}],
    "levels": {"support": [{"price": 89500.0, "dist_pct": -0.7, "touches": 4, "strength": 6.0}],
               "resistance": [{"price": 91200.0, "dist_pct": 1.2, "touches": 3, "strength": 5.0}]},
    "futures": {"funding_pct": 0.01, "oi_change_pct": 2.5, "taker_ratio": 1.1, "crowd_ratio": 1.4, "tags": [], "notes": [{"tone": "warn", "text": "Kalabalık long."}]},
    "plan": {"side": "LONG", "entry": 90123.4, "stop": 89200.0, "targets": [{"price": 91200.0, "rr": 1.8}]},
    "context": None, "book": None, "liquidations": None, "events": None, "history": None,
}


def make(premium):
    tools = AssistantTools.__new__(AssistantTools)
    tools.request = SimpleNamespace(app=SimpleNamespace())
    tools.config = SimpleNamespace(request_timeout_seconds=1)
    tools.clock = lambda: 1_800_000_000.0
    tools.premium = lambda user_id: premium
    return tools


class ReadCoinToolTests(unittest.IsolatedAsyncioTestCase):
    async def test_live_read_is_fresh_and_plan_is_premium_only(self):
        with patch.object(coin_read_service, "read", AsyncMock(return_value=RAW)):
            free = await make(False).read_coin("u", "BTCUSDT", "1h")
            paid = await make(True).read_coin("u", "BTCUSDT", "1h")
        for result in (free, paid):
            self.assertFalse(result["stale"])
            self.assertTrue(result["data"]["live"])
            self.assertEqual(result["data"]["data_age_seconds"], 0)
            self.assertEqual(result["data"]["levels"]["support"][0]["price"], 89500.0)
            self.assertEqual(result["data"]["summary"]["flags"], ["1 saatlik grafikte RSI uyumsuzluğu."])
        self.assertNotIn("plan", free["data"])
        self.assertEqual(paid["data"]["plan"]["stop"], 89200.0)

    async def test_failure_never_invents_data_and_is_not_confused_with_old_data(self):
        with patch.object(coin_read_service, "read", AsyncMock(side_effect=RuntimeError("boom"))):
            result = await make(False).read_coin("u", "BTCUSDT")
        self.assertTrue(result["stale"])
        self.assertEqual(result["data"]["reason"], "LIVE_DATA_UNAVAILABLE")
        with patch.object(coin_read_service, "read", AsyncMock(return_value={"price": 0})):
            self.assertEqual((await make(False).read_coin("u", "BTCUSDT"))["data"]["reason"], "LIVE_DATA_UNAVAILABLE")

    def test_arguments_normalize_symbol_and_registered(self):
        self.assertIn("read_coin", ARGUMENT_MODELS)
        self.assertEqual(ReadCoinArguments(symbol="btc").symbol, "BTCUSDT")
        self.assertEqual(ReadCoinArguments(symbol="eth/usdt", timeframe="4h").symbol, "ETHUSDT")
        with self.assertRaises(ValueError):
            ReadCoinArguments(symbol="btc", timeframe="2h")
        with self.assertRaises(ValueError):
            ReadCoinArguments(symbol="btc", user_id="x")


class ReplyFilterTests(unittest.TestCase):
    def results(self, premium=False):
        with patch.object(coin_read_service, "read", AsyncMock(return_value=RAW)):
            return {"read_coin": asyncio.run(make(premium).read_coin("u", "BTCUSDT"))}

    def test_support_resistance_from_live_read_are_allowed_for_free_members(self):
        results = self.results()
        reply = "Bence acele etme: fiyat 91.200 direncine yaklaşıyor, çünkü hacim zayıf; geri çekilirse 89.500 desteği izlenebilir."
        self.assertTrue(grounded_on_live_read(results))
        self.assertEqual(safe_response(reply, "tr", free=True, public_levels=read_levels(results), grounded=True), reply)

    def test_invented_levels_and_ungrounded_reasons_are_still_blocked(self):
        results = self.results()
        invented = "Giriş 12345 stop 11111 hedef 99999"
        self.assertNotEqual(safe_response(invented, "tr", free=True, public_levels=read_levels(results), grounded=True), invented)
        reason = "Long çünkü hacim arttı."
        self.assertNotEqual(safe_response(reason, "tr", free=True), reason)           # dayanaksız gerekçe ücretsizde engelli
        self.assertEqual(safe_response(reason, "tr", free=True, grounded=True), reason)  # canlı okumaya dayanıyorsa serbest

    def test_plan_levels_only_exist_for_premium(self):
        self.assertNotIn(89200.0, read_levels(self.results(False)))
        self.assertIn(89200.0, read_levels(self.results(True)))

    def test_stale_read_does_not_ground_or_allow_levels(self):
        results = self.results()
        results["read_coin"]["stale"] = True
        self.assertFalse(grounded_on_live_read(results))
        self.assertEqual(read_levels(results), frozenset())

    def test_trade_decision_questions_get_one_disclaimer(self):
        for text in ("Sence BTC alınır mı?", "ETH long mu short mu", "should I buy SOL", "şimdi gireyim mi", "bekleyeyim mi? almalı mıyım"):
            self.assertTrue(TRADE_DECISION_ASK.search(text), text)
        self.assertFalse(TRADE_DECISION_ASK.search("BTC nedir"))
        self.assertTrue(RISK_NOTE_PRESENT.search("Yatırım tavsiyesi değildir, bu sadece analizlerimin sonucudur."))


POSITIONS = {"data": {"positions": [{"symbol": "BTCUSDT", "direction": "LONG", "quantity": 0.01, "entry_price": 89000.0, "mark_price": 90123.4,
                                      "unrealized_pnl": 11.2, "managed_by_bot": True, "stop_loss": 88000.0, "targets": [91200.0], "tp1_done": False,
                                      "smart_protection": None}], "data_age_seconds": 3}, "fetched_at": "x", "stale": False}


def with_positions(premium, base=POSITIONS):
    tools = make(premium)
    tools.number = lambda v: float(v) if isinstance(v, (int, float)) else None
    tools.get_my_position_details = AsyncMock(return_value=base)
    return tools


class OwnPositionReviewTests(unittest.IsolatedAsyncioTestCase):
    async def test_review_combines_own_position_with_live_read_and_hides_levels_from_free(self):
        real = {**RAW, "summary": {**RAW["summary"], "bias": 1.2}, "timeframes": [{"tf": "15m", "label": "15 dk", "event": None, "divergence": None}]}
        with patch.object(coin_read_service, "read", AsyncMock(return_value=real)):
            paid = await with_positions(True).review_my_position("u")
            free = await with_positions(False).review_my_position("u")
        live = paid["data"]["positions"][0]["live"]
        self.assertEqual(live["fit"], "uyumlu")
        self.assertEqual(live["guard_zone"]["price"], 89500.0)
        self.assertEqual(paid["data"]["positions"][0]["stop_loss"], 88000.0)
        self.assertNotIn("stop_loss", free["data"]["positions"][0])      # kendi giriş/stop yalnız ücretli üyeye
        self.assertNotIn("entry_price", free["data"]["positions"][0])
        self.assertEqual(free["data"]["positions"][0]["live"]["fit"], "uyumlu")
        self.assertIn(89500.0, read_levels({"review_my_position": paid}))

    async def test_review_passes_through_account_reasons_and_never_invents_live_data(self):
        off = {"data": {"reason": "ACCOUNT_ACCESS_OFF"}, "fetched_at": "x", "stale": True}
        self.assertEqual((await with_positions(True, off).review_my_position("u")), off)
        with patch.object(coin_read_service, "read", AsyncMock(side_effect=RuntimeError("x"))):
            out = await with_positions(True).review_my_position("u", "BTCUSDT")
        self.assertEqual(out["data"]["positions"][0]["live"], {"reason": "LIVE_DATA_UNAVAILABLE"})
        with patch.object(coin_read_service, "read", AsyncMock(return_value=RAW)):
            none = await with_positions(True).review_my_position("u", "ETHUSDT")
        self.assertEqual(none["data"]["reason"], "NO_MATCHING_POSITION")


class WatchlistAndTrackRecordTests(unittest.IsolatedAsyncioTestCase):
    def tools(self, premium=False):
        tools = make(premium)
        tools.request.app.state = SimpleNamespace(db_pool=object())
        return tools

    async def test_watchlist_brief_is_live_and_limited_to_eight(self):
        from app import watchlist
        symbols = [f"C{i}USDT" for i in range(10)]
        with patch.object(watchlist, "load", AsyncMock(return_value={"symbols": symbols, "rev": 1})), \
             patch.object(coin_read_service, "read", AsyncMock(return_value=RAW)):
            out = await self.tools().my_watchlist_brief("u")
        self.assertEqual(len(out["data"]["coins"]), 8)
        self.assertEqual(out["data"]["total_in_list"], 10)
        self.assertEqual(out["data"]["coins"][0]["next_resistance"]["price"], 91200.0)
        with patch.object(watchlist, "load", AsyncMock(return_value={"symbols": [], "rev": 0})):
            self.assertEqual((await self.tools().my_watchlist_brief("u"))["data"]["reason"], "WATCHLIST_EMPTY")
        broken = make(False); broken.request.app.state = SimpleNamespace(db_pool=None)
        self.assertTrue((await broken.my_watchlist_brief("u"))["stale"])

    async def test_digest_is_live_reports_push_state_and_survives_failure(self):
        from app import morning_digest, watchlist
        rows = [{"symbol": "BTCUSDT", "change": 2.1, "rsi": 55.0}, {"symbol": "ETHUSDT", "change": -0.4, "rsi": 48.0}]
        settings = {"enabled": False, "hour": 8, "tz": "Africa/Johannesburg"}
        with patch.object(watchlist, "load", AsyncMock(return_value={"symbols": ["BTCUSDT", "ETHUSDT"], "rev": 1})), \
             patch.object(morning_digest, "load_settings", AsyncMock(return_value=settings)), \
             patch.object(morning_digest, "fetch_snapshot", AsyncMock(return_value=rows)) as snapshot:
            out = await self.tools().my_digest("u", "evening")
        snapshot.assert_awaited_once()
        self.assertEqual(snapshot.await_args.args[2], "evening")
        data = out["data"]
        self.assertEqual((data["kind"], data["push_enabled"], data["using_default_coins"]), ("evening", False, False))
        self.assertIn("Kais", data["digest"])
        self.assertFalse(out.get("stale"))
        with patch.object(watchlist, "load", AsyncMock(return_value={"symbols": [], "rev": 0})), \
             patch.object(morning_digest, "load_settings", AsyncMock(return_value=settings)), \
             patch.object(morning_digest, "fetch_snapshot", AsyncMock(side_effect=RuntimeError("down"))):
            broken = await self.tools().my_digest("u")
        self.assertTrue(broken["stale"])
        self.assertEqual(broken["data"]["reason"], "DIGEST_UNAVAILABLE")

    async def test_track_record_reports_only_rates_and_survives_failure(self):
        from app import read_log
        raw = {"days": 30, "overall": {"n": 40, "hit": 24, "miss": 12, "flat": 4, "rate": 67}, "by_confidence": {"Yüksek": {"n": 10, "hit": 8, "miss": 2, "flat": 0, "rate": 80}},
               "calibration": {"horizon_4h": {"n": 5, "rate": None}, "confidence_ordered": True}, "symbol": {"symbol": "BTCUSDT", "n": 12, "hit": 8, "miss": 4, "flat": 0, "rate": 67}}
        with patch.object(read_log, "stats", AsyncMock(return_value=raw)):
            out = await self.tools().read_track_record("u", "BTCUSDT")
        self.assertEqual(out["data"]["overall"]["rate"], 67)
        self.assertEqual(out["data"]["symbol"]["symbol"], "BTCUSDT")
        with patch.object(read_log, "stats", AsyncMock(side_effect=RuntimeError("db"))):
            self.assertEqual((await self.tools().read_track_record("u"))["data"]["reason"], "TRACK_RECORD_UNAVAILABLE")


if __name__ == "__main__":
    unittest.main()


class ChartQuestionPromptTests(unittest.TestCase):
    def test_prompt_routes_chart_questions_to_live_read_and_chart_ai(self):
        from app.assistant_prompt import SYSTEM_POLICY
        self.assertIn("Grafik soruları", SYSTEM_POLICY)
        self.assertIn("Chart questions", SYSTEM_POLICY)
        self.assertIn("Grafik AI", SYSTEM_POLICY)
        self.assertIn("Chart AI in the Analysis tab", SYSTEM_POLICY)
