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
        view = result["manual_daily_limit"]
        self.assertEqual({key: view[key] for key in ("set_today", "mode", "usdt", "auto_pct", "fallback_usdt")},
                         {"set_today": True, "mode": "auto", "usdt": 50.0, "auto_pct": 5.0, "fallback_usdt": 10})
        self.assertEqual(view["effective_usdt"], 50.0)
        self.assertFalse(view["blocked"])
        self.assertTrue(view["resets_at"].endswith("T00:00:00Z"))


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


class DailyLimitViewTests(unittest.TestCase):
    def view(self, record=None, realized=0.0, unrealized=0.0, policy_limit=10, now=None):
        data = state(record, policy_limit=policy_limit)
        data["snapshot"]["unrealized_pnl"] = unrealized
        with patch.object(live, "live_daily_metrics", lambda _state: {"realized_pnl": realized}):
            return live.manual_daily_limit_view(data, now)

    def test_usage_and_remaining(self):
        result = self.view({"day": TODAY, "mode": "fixed", "usdt": 50}, realized=-12)
        self.assertEqual(result["effective_usdt"], 50.0)
        self.assertEqual(result["remaining_usdt"], 38.0)
        self.assertFalse(result["blocked"])
        self.assertIsNone(result["reason"])

    def test_profit_does_not_raise_remaining_above_limit(self):
        self.assertEqual(self.view({"day": TODAY, "mode": "fixed", "usdt": 50}, realized=30)["remaining_usdt"], 50.0)

    def test_blocked_matches_order_path(self):
        for realized, unrealized in ((-50, 0), (-49, 0), (0, -50), (-10, -60)):
            record = {"day": TODAY, "mode": "fixed", "usdt": 50}
            result = self.view(record, realized=realized, unrealized=unrealized)
            expected = live.manual_daily_loss_problem(state(record), realized, unrealized)
            self.assertEqual(result["blocked"], expected is not None)
            self.assertEqual(result["reason"], expected)

    def test_not_set_uses_policy_limit_and_none_mode_never_blocks(self):
        result = self.view(None, realized=-10, policy_limit=10)
        self.assertFalse(result["set_today"])
        self.assertEqual(result["effective_usdt"], 10.0)
        self.assertTrue(result["blocked"])
        result = self.view({"day": TODAY, "mode": "none"}, realized=-9999)
        self.assertIsNone(result["effective_usdt"])
        self.assertIsNone(result["remaining_usdt"])
        self.assertFalse(result["blocked"])

    def test_reset_is_next_utc_midnight(self):
        now = datetime(2026, 12, 15, 23, 59, tzinfo=timezone.utc)
        self.assertEqual(self.view(now=now)["resets_at"], "2026-12-16T00:00:00Z")
        self.assertEqual(live.next_utc_reset(datetime(2026, 12, 31, 0, 0, tzinfo=timezone.utc)), "2027-01-01T00:00:00Z")


class ManualIntroAckTests(unittest.TestCase):
    def call(self, s, version):
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=s)))
        with patch.object(live, "execution_owner", lambda r: {"id": "u"}), patch.object(live, "persist_state", lambda st: None):
            return asyncio.run(live.v25_manual_intro_ack(request, live.ManualIntroAckRequest(version=version)))

    def test_ack_flow_and_version(self):
        s = state()
        self.assertFalse(live.manual_intro_view(s)["acknowledged"])
        result = self.call(s, live.MANUAL_INTRO_VERSION)
        self.assertTrue(result["manual_intro"]["acknowledged"])
        self.assertTrue(live.manual_intro_view(s)["acknowledged"])
        s["manual_intro_ack"]["version"] = live.MANUAL_INTRO_VERSION - 1   # eski metin onaylanmış: yeniden sorulur
        self.assertFalse(live.manual_intro_view(s)["acknowledged"])

    def test_wrong_version_rejected(self):
        from fastapi import HTTPException
        with self.assertRaises(HTTPException) as caught:
            self.call(state(), live.MANUAL_INTRO_VERSION + 1)
        self.assertEqual(caught.exception.status_code, 409)
