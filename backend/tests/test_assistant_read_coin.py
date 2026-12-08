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


if __name__ == "__main__":
    unittest.main()
