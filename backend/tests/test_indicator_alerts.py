"""Akıllı alarmlar: eşik doğrulama, koşul, tek seferlik tetikleme."""
import asyncio
import sys
import unittest
from decimal import Decimal as D
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import indicator_alerts as ia  # noqa: E402

RISING = [100 + i for i in range(60)]       # RSI 100
FALLING = [200 - i for i in range(60)]      # RSI 0
FLAT_VOL = [10.0] * 30


class PureTests(unittest.TestCase):
    def test_threshold_bounds(self):
        self.assertEqual(ia.parse_threshold("rsi_above", "70"), D(70))
        self.assertEqual(ia.parse_threshold("volume_spike", "2,5"), D("2.5"))
        for kind, bad in (("rsi_above", "0"), ("rsi_below", "100"), ("rsi_above", "x"), ("rsi_above", "nan"), ("volume_spike", "1"), ("volume_spike", "21"), ("zzz", "5")):
            self.assertIsNone(ia.parse_threshold(kind, bad))

    def test_rsi_conditions(self):
        high = ia.reading("rsi_above", RISING, FLAT_VOL)
        low = ia.reading("rsi_below", FALLING, FLAT_VOL)
        self.assertGreater(high, 90); self.assertLess(low, 10)
        self.assertTrue(ia.satisfied("rsi_above", D(70), high)); self.assertFalse(ia.satisfied("rsi_above", D(70), low))
        self.assertTrue(ia.satisfied("rsi_below", D(30), low)); self.assertFalse(ia.satisfied("rsi_below", D(30), high))
        self.assertFalse(ia.satisfied("rsi_above", D(70), None))

    def test_too_little_data(self):
        self.assertIsNone(ia.reading("rsi_above", [1.0] * 10, []))
        self.assertIsNone(ia.reading("volume_spike", [], [1.0] * 5))

    def test_volume_ratio(self):
        self.assertAlmostEqual(ia.reading("volume_spike", [], [10.0] * 25 + [30.0]), 3.0)
        self.assertIsNone(ia.volume_ratio([0.0] * 30))

    def test_message_is_plain_and_not_a_signal(self):
        title, body = ia.message("BTCUSDT", "rsi_above", "1h", D(70), 72.4)
        self.assertIn("BTC", title); self.assertIn("72", body); self.assertIn("sinyali değil", body)
        title, body = ia.message("ETHUSDT", "volume_spike", "15m", D("3"), 3.4)
        self.assertIn("hacm", title.lower()); self.assertIn("3.4", body)


class CheckTests(unittest.TestCase):
    def alert(self, kind="rsi_above", threshold="70", id=1):
        return {"id": id, "user_id": "u", "symbol": "BTCUSDT", "kind": kind, "timeframe": "1h", "threshold": threshold}

    def run_check(self, alerts, series, claim=True):
        send = AsyncMock()
        with patch.object(ia, "_claim", AsyncMock(return_value=claim)):
            fired = asyncio.run(ia.check_alerts(object(), alerts, series, send=send))
        return fired, send

    def test_fires_once(self):
        fired, send = self.run_check([self.alert()], {("BTCUSDT", "1h"): (RISING, FLAT_VOL)})
        self.assertEqual(fired, [1]); send.assert_awaited_once()

    def test_waits_when_condition_false_or_no_data(self):
        for series in ({("BTCUSDT", "1h"): (FALLING, FLAT_VOL)}, {}):
            fired, send = self.run_check([self.alert()], series)
            self.assertEqual(fired, []); send.assert_not_awaited()

    def test_already_claimed_is_skipped(self):
        fired, send = self.run_check([self.alert()], {("BTCUSDT", "1h"): (RISING, FLAT_VOL)}, claim=False)
        self.assertEqual(fired, []); send.assert_not_awaited()

    def test_bad_threshold_and_send_failure_do_not_break(self):
        send = AsyncMock(side_effect=RuntimeError("x"))
        with patch.object(ia, "_claim", AsyncMock(return_value=True)):
            fired = asyncio.run(ia.check_alerts(object(), [self.alert(threshold="abc", id=1), self.alert(id=2)], {("BTCUSDT", "1h"): (RISING, FLAT_VOL)}, send=send))
        self.assertEqual(fired, [2])


if __name__ == "__main__":
    unittest.main()


class DeepLinkTests(unittest.TestCase):
    def test_coin_path_is_safe(self):
        from app.deeplink import coin_path
        self.assertEqual(coin_path("/analyst", "btcusdt"), "/analyst?coin=BTCUSDT")
        self.assertEqual(coin_path("/analyst", "x;DROP"), "/analyst")
        self.assertEqual(coin_path("/analyst", None), "/analyst")

    def test_alert_notification_opens_that_coin(self):
        send = AsyncMock()
        alert = {"id": 1, "user_id": "u", "symbol": "SOLUSDT", "kind": "rsi_above", "timeframe": "1h", "threshold": "70"}
        series = {("SOLUSDT", "1h"): (list(range(1, 80)), [1.0] * 79)}
        with patch.object(ia, "_claim", AsyncMock(return_value=True)):
            asyncio.run(ia.check_alerts(object(), [alert], series, send=send))
        self.assertEqual(send.await_args.args[-1], "/master-trade?coin=SOLUSDT")
