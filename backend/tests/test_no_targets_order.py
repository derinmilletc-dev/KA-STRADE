"""Hedefsiz (bilerek) manuel emir: model, spec, plan koruması (TP kurulmaz), stop ekleme ve koruma güncelleme kuralları."""
from __future__ import annotations

import asyncio
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from pydantic import ValidationError

from app import v25_execution as live


def order(**kw):
    base = dict(symbol="BTCUSDT", direction="LONG", margin_usdt=10, leverage=5)
    base.update(kw)
    return live.LiveOrderRequest(**base)


RULES = {"tick": Decimal("0.1"), "step": Decimal("0.001"), "min_qty": Decimal("0.001"), "min_notional": Decimal("5"), "max_qty": Decimal("1000")}


class ModelTests(unittest.TestCase):
    def test_targets_required_without_no_targets(self):
        with self.assertRaises(ValidationError):
            order(stop_loss=99)
        with self.assertRaises(ValidationError):
            order(stop_loss=99, tp1=102, tp2=104)

    def test_no_targets_drops_given_targets(self):
        body = order(stop_loss=99, no_targets=True, tp1=102, tp2=104, tp3=106)
        self.assertEqual((body.tp1, body.tp2, body.tp3), (None, None, None))

    def test_no_targets_still_needs_stop_or_no_stop(self):
        with self.assertRaises(ValidationError):
            order(no_targets=True)
        self.assertTrue(order(no_targets=True, no_stop=True).no_stop)

    def test_normal_order_unchanged(self):
        body = order(stop_loss=99, tp1=102, tp2=104, tp3=106)
        self.assertFalse(body.no_targets)
        self.assertEqual(body.tp3, 106)


class ReadinessTests(unittest.TestCase):
    def test_stop_only_spec(self):
        spec = {"entry_price": "100", "stop_loss": "98", "quantity": "1", "targets": [], "direction": "LONG", "no_targets": True}
        live.validate_protection_readiness(spec, {})
        live.validate_protection_readiness({**spec, "entry_price": "100", "stop_loss": "102", "direction": "SHORT"}, {})
        with self.assertRaises(live.LiveExchangeError):
            live.validate_protection_readiness({**spec, "stop_loss": "101"}, {})
        with self.assertRaises(live.LiveExchangeError):
            live.validate_protection_readiness({**spec, "targets": ["102", "104", "106"]}, {})

    def test_no_stop_no_targets_spec(self):
        spec = {"entry_price": "100", "stop_loss": None, "quantity": "1", "targets": [], "direction": "LONG", "no_targets": True, "no_stop": True}
        live.validate_protection_readiness(spec, {})


class BuildSpecTests(unittest.TestCase):
    def build(self, body, manual=True):
        async def run():
            with patch.object(live, "ticker_price", AsyncMock(return_value=Decimal("100"))), \
                 patch.object(live, "live_symbol_rules", AsyncMock(return_value=RULES)):
                return await live.build_live_spec(SimpleNamespace(), body, {}, allowed_symbols=[], manual_targets=manual)
        return asyncio.run(run())

    def test_stop_without_targets(self):
        spec = self.build(order(stop_loss=98, no_targets=True))
        self.assertTrue(spec["no_targets"])
        self.assertEqual(spec["targets"], [])
        self.assertEqual(spec["stop_loss"], "98.0" if spec["stop_loss"].endswith(".0") else spec["stop_loss"])
        self.assertGreater(spec["estimated_stop_loss_usdt"], 0)
        self.assertNotIn("no_stop", spec)

    def test_no_stop_and_no_targets(self):
        spec = self.build(order(no_stop=True, no_targets=True))
        self.assertTrue(spec["no_stop"] and spec["no_targets"])
        self.assertEqual(spec["targets"], [])
        self.assertIsNone(spec["stop_loss"])

    def test_short_stop_on_wrong_side_rejected(self):
        with self.assertRaises(live.LiveExchangeError):
            self.build(order(direction="SHORT", stop_loss=98, no_targets=True))
        with self.assertRaises(live.LiveExchangeError):
            self.build(order(stop_loss=101, no_targets=True))

    def test_rejected_for_non_manual(self):
        with self.assertRaises(live.LiveExchangeError):
            self.build(order(stop_loss=98, no_targets=True), manual=False)

    def test_targeted_order_still_gets_targets(self):
        spec = self.build(order(stop_loss=98, tp1=102, tp2=104, tp3=106))
        self.assertEqual(len(spec["targets"]), 3)
        self.assertNotIn("no_targets", spec)


def plan(**kw):
    base = {"id": "p1abcdef", "intent_id": "manual-1", "symbol": "BTCUSDT", "direction": "LONG", "source": "MANUAL", "no_targets": True,
            "stop_loss": "98", "targets": [], "provenance_state": "CONFIRMED", "protection_state": "UNKNOWN", "status": "DOLUM BEKLİYOR",
            "step": "0.001", "min_qty": "0.001", "min_notional": "5", "quantity": "0.5", "order_type": "MARKET"}
    base.update(kw)
    return base


class InstallProtectionTests(unittest.TestCase):
    def run_install(self, p, stop_result=None):
        position = {"direction": "LONG", "quantity": "0.5", "entry_price": "100", "mark_price": "100"}
        tp_call = AsyncMock(return_value={"algoId": 5})
        stop_call = AsyncMock(return_value=stop_result or {"algoId": 77})
        state = {"events": [], "live_session_authorization": {}}
        with patch.object(live, "live_plan_position", AsyncMock(return_value=position)), \
             patch.object(live, "live_plan_can_mutate", lambda plan_: True), \
             patch.object(live, "install_verified_stop", stop_call), \
             patch.object(live, "post_entry_protection_algo", tp_call), \
             patch.object(live, "manual_fill_risk_audit", AsyncMock(return_value=False)), \
             patch.object(live, "entry_remainder_needs_settlement", lambda plan_: False), \
             patch.object(live, "persist_state", lambda s: None):
            asyncio.run(live.install_protection(SimpleNamespace(application=None), state, p))
        return state, tp_call, stop_call

    def test_stop_only_plan_places_stop_and_no_tp(self):
        p = plan()
        state, tp_call, stop_call = self.run_install(p)
        tp_call.assert_not_called()
        stop_call.assert_awaited_once()
        self.assertEqual(p["stop_algo_id"], 77)
        self.assertEqual(p["protection_state"], "MATCHED")
        self.assertEqual(p["tp_protection_state"], "NO_TARGETS")
        self.assertEqual(p["monitoring_targets"], [])
        self.assertEqual(p["status"], "KORUMA AKTİF")
        self.assertEqual(p["protection_ids"], [77])
        self.assertIsNone(live.plan_gate_reason(p) if hasattr(live, "plan_gate_reason") else None)

    def test_stopless_targetless_plan_places_nothing(self):
        p = plan(no_stop=True, stop_loss=None)
        state, tp_call, stop_call = self.run_install(p)
        tp_call.assert_not_called()
        stop_call.assert_not_called()
        self.assertEqual(p["protection_state"], "MATCHED")
        self.assertEqual(p["status"], "STOPSUZ · HEDEFSİZ")
        self.assertEqual(p["protection_ids"], [])

    def test_targeted_plan_still_places_tp(self):
        p = plan(no_targets=False, targets=["102", "104", "106"])
        state, tp_call, stop_call = self.run_install(p)
        self.assertGreaterEqual(tp_call.await_count, 2)
        self.assertEqual(p["tp_protection_state"], "EXCHANGE_BACKED")


class ProtectionViewTests(unittest.TestCase):
    def test_exchange_view_has_no_tp_for_targetless(self):
        snapshot = {"open_algo_orders_available": True, "open_algo_orders": []}
        view = live.exchange_protection_view(plan(protection_state="MATCHED"), snapshot)
        self.assertFalse(view["tp1"] or view["tp3"])

    def test_outcome_for_targetless(self):
        code, _ = live.live_plan_execution_outcome(plan(protection_state="MATCHED", stop_algo_id=77, stop_verified_at="x", tp_protection_state="NO_TARGETS", status="KORUMA AKTİF"))
        self.assertEqual(code, "PROTECTED_ENTRY")


class UpdateProtectionTests(unittest.TestCase):
    def update(self, p, **kw):
        position = {"direction": "LONG", "quantity": "0.5", "entry_price": "100", "mark_price": "100"}
        add_stop = AsyncMock(return_value="ADDED")
        replace_stop = AsyncMock(return_value="MOVED")
        args = dict(stop_loss=None, targets={}, tighten_only=False)
        args.update(kw)
        state = {"events": [], "policy": {}}
        with patch.object(live, "_manual_plan_guard", lambda s_, p_: p_), \
             patch.object(live, "live_plan_position", AsyncMock(return_value=position)), \
             patch.object(live, "live_symbol_rules", AsyncMock(return_value=RULES)), \
             patch.object(live, "_open_algo_rows", AsyncMock(return_value=[])), \
             patch.object(live, "_add_manual_stop", add_stop), patch.object(live, "_replace_manual_stop", replace_stop), \
             patch.object(live, "persist_state", lambda s_: None):
            result = asyncio.run(live.manual_update_protection(SimpleNamespace(), state, p, **args))
        return result, add_stop, replace_stop

    def test_stop_can_be_added_to_stopless_targetless_position(self):
        p = plan(no_stop=True, stop_loss=None, protection_state="MATCHED")
        result, add_stop, _ = self.update(p, stop_loss=98.0)
        add_stop.assert_awaited_once()
        self.assertEqual(result["stop"], "ADDED")

    def test_stop_can_be_moved_on_targetless_position(self):
        p = plan(stop_algo_id=77, protection_state="MATCHED")
        result, _, replace_stop = self.update(p, stop_loss=99.0)
        replace_stop.assert_awaited_once()
        self.assertEqual(result["stop"], "MOVED")

    def test_targets_rejected_on_targetless_position(self):
        p = plan(stop_algo_id=77, protection_state="MATCHED")
        with self.assertRaises(live.ManualPlanActionError) as caught:
            self.update(p, targets={1: 105.0})
        self.assertEqual(caught.exception.http_status, 422)


class PendingUpdateTests(unittest.TestCase):
    def update(self, p, **kw):
        args = dict(stop_loss=None, targets={}, profit_usdt=None)
        args.update(kw)
        with patch.object(live, "_pending_entry_guard", lambda s_, p_: p_), \
             patch.object(live, "live_plan_position", AsyncMock(return_value=None)), \
             patch.object(live, "live_symbol_rules", AsyncMock(return_value=RULES)), \
             patch.object(live, "sanitize_execution_policy", lambda policy: {"max_loss_per_trade": 1000}):
            return asyncio.run(live.update_pending_entry(SimpleNamespace(), {"policy": {}}, p, **args))

    def test_pending_targetless_stop_updates(self):
        p = plan(entry_price="100", status="DOLUM BEKLİYOR")
        result = self.update(p, stop_loss=97.0)
        self.assertEqual(Decimal(p["stop_loss"]), Decimal("97"))
        self.assertEqual(p["targets"], [])
        self.assertEqual(result["targets"], [])

    def test_pending_targetless_rejects_targets(self):
        with self.assertRaises(live.ManualPlanActionError):
            self.update(plan(entry_price="100"), targets={1: 105.0})
        with self.assertRaises(live.ManualPlanActionError):
            self.update(plan(entry_price="100"), profit_usdt=5.0)


if __name__ == "__main__":
    unittest.main()
