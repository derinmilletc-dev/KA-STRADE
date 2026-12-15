"""Bekleyen manuel LIMIT emrin fiyatını değiştirme (grafikte sürükleme)."""
import asyncio
import sys
import unittest
from decimal import Decimal
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).parents[1]))

from app import v25_execution as live  # noqa: E402

RULES = {"tick": Decimal("0.1"), "step": Decimal("0.001"), "min_qty": Decimal("0.001"), "min_notional": Decimal("5"), "max_qty": Decimal("1000")}
CID = live.LIVE_CLIENT_PREFIX + "entry1"


class FakeClient:
    def __init__(self, status="NEW", reject=False, gtd=None):
        self.order = {"orderId": 7, "status": status, "price": "100", "clientOrderId": CID, **({"goodTillDate": gtd} if gtd else {})}
        self.reject, self.calls = reject, []

    async def signed(self, method, path, params=None):
        self.calls.append((method, path, dict(params or {})))
        if method == "GET":
            return dict(self.order)
        if method == "PUT":
            if self.reject:
                raise live.LiveExchangeError("Price filter", http_status=400)
            self.order["price"] = params["price"]
            return dict(self.order)
        raise AssertionError(method)


def plan(**kw):
    base = {"id": "p1abcdef", "symbol": "BTCUSDT", "direction": "LONG", "source": "MANUAL", "order_type": "LIMIT", "status": "DOLUM BEKLİYOR",
            "provenance_state": "PROVISIONAL", "entry_client_order_id": CID, "entry_price": "100", "quantity": "1",
            "stop_loss": "95", "targets": ["105", "110", "115"]}
    base.update(kw)
    return base


class RepriceTests(unittest.TestCase):
    def run_it(self, client, p, price, max_loss=10):
        state = {"events": [], "policy": {"max_loss_per_trade": max_loss}}
        with patch.object(live, "live_symbol_rules", AsyncMock(return_value=RULES)), \
             patch.object(live, "live_execution_blocked", lambda s: False), \
             patch.object(live, "sanitize_execution_policy", lambda policy: {"max_loss_per_trade": policy.get("max_loss_per_trade", 10)}):
            return asyncio.run(live.reprice_pending_entry(client, state, p, price))

    def test_moves_price_and_updates_plan(self):
        client, p = FakeClient(), plan()
        result = self.run_it(client, p, 98.04)
        put = next(call for call in client.calls if call[0] == "PUT")
        self.assertEqual((put[2]["price"], put[2]["quantity"], put[2]["side"], put[2]["orderId"]), ("98", "1", "BUY", 7))
        self.assertEqual(p["entry_price"], "98")
        self.assertTrue(result["changed"])

    def test_wrong_side_of_stop_or_target_rejected_without_exchange_call(self):
        for price in (94, 106):
            client = FakeClient()
            with self.assertRaises(live.ManualPlanActionError):
                self.run_it(client, plan(), price)
            self.assertFalse(any(call[0] == "PUT" for call in client.calls))

    def test_loss_limit(self):
        with self.assertRaises(live.ManualPlanActionError):
            self.run_it(FakeClient(), plan(), 104, max_loss=5)   # stopta 9 USDT

    def test_stopless_targetless_any_price(self):
        p = plan(stop_loss=None, targets=[], no_stop=True, no_targets=True)
        self.run_it(FakeClient(), p, 130)
        self.assertEqual(p["entry_price"], "130")

    def test_not_new_rejected(self):
        client = FakeClient(status="PARTIALLY_FILLED")
        with self.assertRaises(live.ManualPlanActionError) as raised:
            self.run_it(client, plan(), 99)
        self.assertEqual(raised.exception.http_status, 409)
        self.assertFalse(any(call[0] == "PUT" for call in client.calls))

    def test_exchange_rejection_keeps_plan(self):
        p = plan()
        with self.assertRaises(live.ManualPlanActionError):
            self.run_it(FakeClient(reject=True), p, 99)
        self.assertEqual(p["entry_price"], "100")

    def test_gtd_value_taken_from_exchange(self):
        p = plan(good_till_ms=1)
        self.run_it(FakeClient(gtd=1800000000000), p, 99)
        self.assertEqual(p["good_till_ms"], 1800000000000)

    def test_only_pending_plans(self):
        with self.assertRaises(live.ManualPlanActionError):
            self.run_it(FakeClient(), plan(status="KORUMA AKTİF"), 99)


if __name__ == "__main__":
    unittest.main()
