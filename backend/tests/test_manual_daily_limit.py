"""Manuel günlük zarar sınırı: günlük seçim, otomatik tutar, 'sınır yok', ek işlem kontrolü ve ortak bütçeye etkisi."""
import asyncio
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

sys.path.insert(0, str(Path(__file__).parents[1]))

from pydantic import ValidationError  # noqa: E402

from app import v25_execution as live  # noqa: E402

TODAY = live.utc_day_key()


def state(record=None, wallet=1000, policy_limit=10):
    data = {"policy": {"daily_loss_limit": policy_limit}, "snapshot": {"wallet_balance": wallet}, "events": []}
    if record is not None:
        data["manual_daily_limit"] = record
    return data


class DailyLimitTests(unittest.TestCase):
    def test_record_only_counts_for_today(self):
        self.assertIsNone(live.manual_daily_limit_today(state({"day": "2000-01-01", "mode": "fixed", "usdt": 20})))
        self.assertIsNotNone(live.manual_daily_limit_today(state({"day": TODAY, "mode": "fixed", "usdt": 20})))
        self.assertIsNone(live.manual_daily_limit_today(state({"day": TODAY, "mode": "weird"})))
        tomorrow = datetime(2999, 1, 1, tzinfo=timezone.utc)
        self.assertIsNone(live.manual_daily_limit_today(state({"day": TODAY, "mode": "none"}), now=tomorrow))

    def test_amounts(self):
        self.assertEqual(live.manual_daily_limit_usdt({"mode": "fixed", "usdt": 30}, 1000), 30.0)
        self.assertEqual(live.manual_daily_limit_usdt({"mode": "auto"}, 1000), 50.0)
        self.assertEqual(live.manual_daily_limit_usdt({"mode": "auto"}, 40), 5.0)   # en az 5
        self.assertEqual(live.manual_daily_limit_usdt({"mode": "auto"}, None), 5.0)
        self.assertIsNone(live.manual_daily_limit_usdt({"mode": "none"}, 1000))

    def test_request_model(self):
        with self.assertRaises(ValidationError):
            live.ManualDailyLimitRequest(mode="fixed")
        with self.assertRaises(ValidationError):
            live.ManualDailyLimitRequest(mode="fixed", usdt=2)
        self.assertIsNone(live.ManualDailyLimitRequest(mode="none", usdt=50).usdt)

    def test_add_check(self):
        fixed = state({"day": TODAY, "mode": "fixed", "usdt": 20})
        self.assertIsNone(live.manual_daily_loss_problem(fixed, -19, 0))
        self.assertIn("ulaşıldı", live.manual_daily_loss_problem(fixed, -20, 0))
        self.assertIn("Açık işlemlerin", live.manual_daily_loss_problem(fixed, 0, -25))
        self.assertIsNone(live.manual_daily_loss_problem(state({"day": TODAY, "mode": "none"}), -9999, -9999))
        # bugün seçim yok: genel risk limiti (10) geçerli
        self.assertIn("ulaşıldı", live.manual_daily_loss_problem(state(policy_limit=10), -10, 0))
        self.assertIsNone(live.manual_daily_loss_problem(state(policy_limit=10), -9, 0))

    def test_shared_budget_override(self):
        s = state(policy_limit=10)
        with patch.object(live, "account_risk_budget_enabled", lambda: False), \
             patch.object(live, "live_daily_metrics", lambda st: {"realized_pnl": -4}), \
             patch.object(live, "live_bot_runners", lambda app: []):
            self.assertEqual(live.shared_daily_budget(None, s, None)["budget_left"], 6)
            self.assertEqual(live.shared_daily_budget(None, s, None, limit_override=50)["budget_left"], 46)
            self.assertIsNone(live.shared_daily_budget(None, s, None, limit_override=0.0)["budget_left"])

    def test_endpoint_stores_today_and_status_view(self):
        s = state()
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=s)))
        with patch.object(live, "execution_owner", lambda r: {"id": "u"}), patch.object(live, "persist_state", lambda st: None):
            result = asyncio.run(live.v25_manual_daily_limit(request, live.ManualDailyLimitRequest(mode="auto")))
        self.assertEqual(s["manual_daily_limit"]["day"], TODAY)
        self.assertEqual(result["manual_daily_limit"], {"set_today": True, "mode": "auto", "usdt": 50.0, "auto_pct": 5.0, "fallback_usdt": 10})


class TicketOpenDailyLimitTests(unittest.TestCase):
    def test_add_blocked_when_daily_limit_hit(self):
        from fastapi import HTTPException
        s = live.initial_state()
        s["lock"] = live.SymbolAwareLock()
        s["plans"] = {"p1": {"id": "p1", "symbol": "BTCUSDT", "source": "MANUAL", "status": "KORUMA AKTİF", "direction": "LONG"}}
        s["manual_daily_limit"] = {"day": TODAY, "mode": "fixed", "usdt": 20}
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=s)))
        body = live.ManualLiveOrderRequest(symbol="BTCUSDT", direction="LONG", margin_usdt=10, leverage=5, no_stop=True, no_targets=True, confirmation="")

        async def position(client, symbol):
            return {"direction": "LONG"}
        with patch.object(live, "execution_owner", lambda r: {"id": "u"}), \
             patch.object(live, "require_confirmation_or_one_click", lambda *a, **k: asyncio.sleep(0)), \
             patch.object(live, "client_for", lambda app, req: object()), \
             patch.object(live, "live_plan_position", position), \
             patch.object(live, "live_daily_metrics", lambda st: {"realized_pnl": -21}), \
             patch.object(live, "manual_add_to_position") as add:
            with self.assertRaises(HTTPException) as raised:
                asyncio.run(live.v25_ticket_open(request, body))
        self.assertEqual(raised.exception.status_code, 409)
        add.assert_not_called()


if __name__ == "__main__":
    unittest.main()
