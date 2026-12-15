"""MetaTrader tarzı ayrı işlemler: bölme kuralları, ekleme ile yeni işlem, tek işlemi kapatma ve uç noktalar."""
import asyncio
import sys
import unittest
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi import HTTPException  # noqa: E402

from app import manual_tickets as tickets, v25_execution as execution  # noqa: E402
from test_manual_add import AddExchange  # noqa: E402
from test_manual_order_hardening import ManualActionBase, open_manual_plan  # noqa: E402

NOW = "2026-12-15T10:00:00Z"


class PureTicketTests(unittest.TestCase):
    def test_no_list_means_whole_position_is_one_ticket(self):
        plan = {}
        rows = tickets.reconcile(plan, "2", "100", now=NOW)
        self.assertEqual([(r["id"], r["quantity"], r["entry_price"]) for r in rows], [("t1", "2", "100")])
        self.assertEqual(plan["tickets"], rows)

    def test_smaller_position_trims_oldest_first(self):
        plan = {"tickets": [{"id": "t1", "quantity": "1", "entry_price": "100"}, {"id": "t2", "quantity": "1", "entry_price": "110"},
                            {"id": "t3", "quantity": "1", "entry_price": "120"}]}
        rows = tickets.reconcile(plan, "1.5", "115", now=NOW, step="0.001")
        self.assertEqual([(r["id"], r["quantity"]) for r in rows], [("t2", "0.5"), ("t3", "1")])

    def test_larger_position_adds_matching_ticket(self):
        plan = {"tickets": [{"id": "t1", "quantity": "1", "entry_price": "100"}]}
        rows = tickets.reconcile(plan, "2", "105", now=NOW, step="0.001")
        self.assertEqual(rows[1]["id"], "t2")
        self.assertEqual(Decimal(rows[1]["quantity"]), Decimal("1"))
        self.assertEqual(Decimal(rows[1]["entry_price"]), Decimal("110"))  # ortalama 105 tutsun
        self.assertTrue(rows[1]["unmatched"])

    def test_within_step_tolerance_no_change(self):
        plan = {"tickets": [{"id": "t1", "quantity": "1", "entry_price": "100"}]}
        rows = tickets.reconcile(plan, "1.0004", "100", now=NOW, step="0.001")
        self.assertEqual(len(rows), 1)

    def test_unreadable_position_keeps_list(self):
        plan = {"tickets": [{"id": "t1", "quantity": "1", "entry_price": "100"}]}
        self.assertEqual(len(tickets.reconcile(plan, None, "100", now=NOW)), 1)
        self.assertEqual(len(tickets.reconcile(plan, "0", "100", now=NOW)), 1)

    def test_bad_rows_dropped_and_ids_increase(self):
        plan = {"tickets": [{"id": "t3", "quantity": "1", "entry_price": "100"}, {"id": "", "quantity": "1"}, "x", {"id": "t9", "quantity": "-1", "entry_price": "1"}]}
        self.assertEqual([r["id"] for r in tickets.read_tickets(plan)], ["t3"])
        self.assertEqual(tickets.add_ticket(plan, Decimal("0.5"), Decimal("101"), now=NOW)["id"], "t4")

    def test_fill_price(self):
        self.assertEqual(tickets.fill_price({"avgPrice": "105.5"}, Decimal(1), Decimal(100), Decimal(2), Decimal(102)), Decimal("105.5"))
        self.assertEqual(tickets.fill_price({"avgPrice": "0"}, Decimal(1), Decimal(100), Decimal(2), Decimal(102.5)), Decimal("105"))
        self.assertIsNone(tickets.fill_price({}, Decimal(1), Decimal(100), Decimal(1), Decimal(100)))


class ReduceExchange(AddExchange):
    """reduceOnly emri pozisyonu küçültür (giriş değişmez)."""

    async def signed(self, method, path, params=None):
        if (method, path) == ("POST", "/fapi/v1/order") and (params or {}).get("reduceOnly") == "true":
            self.calls.append((method, path, dict(params)))
            quantity = Decimal(params["quantity"])
            self.amount -= quantity if self.amount > 0 else -quantity
            self.orders.append(dict(params))
            return {"orderId": 78, "status": "FILLED", "clientOrderId": params["newClientOrderId"]}
        return await super().signed(method, path, params)


class TicketFlowTests(ManualActionBase):
    def setUp(self):
        super().setUp()
        patcher = patch.object(execution, "find_order", AsyncMock(return_value=None))
        patcher.start()
        self.addCleanup(patcher.stop)

    def make(self):
        exchange = ReduceExchange()
        state, plan = open_manual_plan(exchange, stop_loss="99")
        state["policy"] = {**state["policy"], "max_loss_per_trade": 100}
        return exchange, state, plan

    def add(self, exchange, state, plan, margin=10.5):
        return asyncio.run(execution.manual_add_to_position(exchange, state, plan, margin_usdt=margin))

    def close(self, exchange, state, plan, ticket_id):
        return asyncio.run(execution.manual_close_ticket(exchange, state, plan, ticket_id))

    def test_each_add_becomes_its_own_ticket(self):
        exchange, state, plan = self.make()  # 1 adet @100, mark 105
        first = self.add(exchange, state, plan)
        exchange.mark = "110"
        second = self.add(exchange, state, plan, margin=11)
        rows = tickets.read_tickets(plan)
        self.assertEqual([r["id"] for r in rows], ["t1", "t2", "t3"])
        self.assertEqual((rows[0]["quantity"], rows[0]["entry_price"]), ("1", "100"))
        self.assertEqual((first["ticket"]["quantity"], Decimal(first["ticket"]["entry_price"])), ("1", Decimal("105")))
        self.assertEqual((second["ticket"]["quantity"], Decimal(second["ticket"]["entry_price"])), ("1", Decimal("110")))
        total = sum(Decimal(r["quantity"]) for r in rows)
        self.assertEqual(total, abs(exchange.amount))

    def test_close_one_ticket_reduces_only_its_quantity(self):
        exchange, state, plan = self.make()
        self.add(exchange, state, plan)
        result = self.close(exchange, state, plan, "t2")
        reduce_order = exchange.orders[-1]
        self.assertEqual((reduce_order["reduceOnly"], reduce_order["side"], reduce_order["quantity"]), ("true", "SELL", "1"))
        self.assertEqual(abs(exchange.amount), Decimal("1"))
        self.assertEqual([r["id"] for r in tickets.read_tickets(plan)], ["t1"])
        self.assertEqual(result["closed_ticket"]["id"], "t2")
        self.assertEqual(len(self.stops(exchange)), 1)  # ortak stop yerinde

    def test_last_ticket_must_use_full_close(self):
        exchange, state, plan = self.make()
        with self.assertRaises(execution.ManualPlanActionError) as raised:
            self.close(exchange, state, plan, "t1")
        self.assertEqual(raised.exception.http_status, 409)
        self.assertEqual(exchange.orders, [])

    def test_unknown_ticket_rejected_without_order(self):
        exchange, state, plan = self.make()
        self.add(exchange, state, plan)
        with self.assertRaises(execution.ManualPlanActionError) as raised:
            self.close(exchange, state, plan, "t9")
        self.assertEqual(raised.exception.http_status, 404)
        self.assertEqual(len(exchange.orders), 1)  # yalnız ekleme emri

    def test_target_fill_trims_oldest_ticket_before_close(self):
        exchange, state, plan = self.make()
        self.add(exchange, state, plan)
        exchange.amount = Decimal("1.4")  # borsada hedef 0.6 kapattı
        self.close(exchange, state, plan, "t2")
        self.assertEqual(exchange.orders[-1]["quantity"], "1")
        rows = tickets.read_tickets(plan)
        self.assertEqual([(r["id"], r["quantity"]) for r in rows], [("t1", "0.4")])

    def test_ticket_limit(self):
        exchange, state, plan = self.make()
        plan["tickets"] = [{"id": f"t{i}", "quantity": "0.02", "entry_price": "100"} for i in range(1, tickets.MAX_TICKETS + 1)]
        with self.assertRaises(execution.ManualPlanActionError):
            self.add(exchange, state, plan)
        self.assertEqual(exchange.orders, [])


class TicketPlanLookupTests(unittest.TestCase):
    def state(self, *plans):
        return {"plans": {plan["id"]: plan for plan in plans}}

    def test_lookup_rules(self):
        manual = {"id": "p1", "symbol": "BTCUSDT", "source": "MANUAL", "status": "KORUMA AKTİF", "direction": "LONG"}
        closed = {"id": "p0", "symbol": "BTCUSDT", "source": "MANUAL", "status": "KAPANDI"}
        self.assertEqual(execution._ticket_plan_for_symbol(self.state(manual, closed), "BTCUSDT"), (manual, None))
        self.assertEqual(execution._ticket_plan_for_symbol(self.state(closed), "BTCUSDT"), (None, None))
        auto = {**manual, "id": "p2", "source": "V25_AUTO"}
        self.assertIn("otomatik", execution._ticket_plan_for_symbol(self.state(auto), "BTCUSDT")[1])
        pending = {**manual, "status": "DOLUM BEKLİYOR"}
        self.assertIn("bekleyen", execution._ticket_plan_for_symbol(self.state(pending), "BTCUSDT")[1])


class TicketOpenEndpointTests(unittest.TestCase):
    def run_open(self, state, body, position):
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=state)))
        order = AsyncMock(return_value={"ok": True, "plan": {"id": "new"}})
        add = AsyncMock(return_value={"added_quantity": "1", "ticket": {"id": "t2"}})
        with patch.object(execution, "execution_owner", lambda r: {"id": "u"}), \
             patch.object(execution, "require_confirmation_or_one_click", AsyncMock()), \
             patch.object(execution, "auto_authorize_manual", AsyncMock()), \
             patch.object(execution, "client_for", lambda app, req: object()), \
             patch.object(execution, "live_plan_position", AsyncMock(return_value=position)), \
             patch.object(execution, "v25_order", order), patch.object(execution, "manual_add_to_position", add), \
             patch.object(execution, "persist_state", lambda s: None):
            result = asyncio.run(execution.v25_ticket_open(request, body))
        return result, order, add

    def body(self, **kw):
        base = dict(symbol="BTCUSDT", direction="LONG", margin_usdt=10, leverage=5, no_stop=True, no_targets=True, confirmation="")
        base.update(kw)
        return execution.ManualLiveOrderRequest(**base)

    def plan_state(self, **kw):
        plan = {"id": "p1", "symbol": "BTCUSDT", "source": "MANUAL", "status": "KORUMA AKTİF", "direction": "LONG", **kw}
        state = execution.initial_state()
        state["plans"] = {"p1": plan}
        state["lock"] = execution.SymbolAwareLock()
        return state

    def test_no_plan_opens_normal_order(self):
        state = execution.initial_state()
        result, order, add = self.run_open(state, self.body(), None)
        order.assert_awaited_once()
        add.assert_not_called()
        self.assertFalse(result["added"])

    def test_same_direction_adds_ticket(self):
        result, order, add = self.run_open(self.plan_state(), self.body(), {"direction": "LONG"})
        add.assert_awaited_once()
        order.assert_not_called()
        self.assertTrue(result["added"])
        self.assertEqual(add.await_args.kwargs["margin_usdt"], 10)

    def test_stale_plan_without_position_opens_normal_order(self):
        result, order, add = self.run_open(self.plan_state(status="PNL DOĞRULANIYOR"), self.body(), None)
        order.assert_awaited_once()
        add.assert_not_called()

    def test_opposite_direction_rejected(self):
        with self.assertRaises(HTTPException) as raised:
            self.run_open(self.plan_state(), self.body(direction="SHORT"), {"direction": "LONG"})
        self.assertEqual(raised.exception.status_code, 409)

    def test_limit_add_rejected(self):
        with self.assertRaises(HTTPException) as raised:
            self.run_open(self.plan_state(), self.body(order_type="LIMIT", limit_price=90), {"direction": "LONG"})
        self.assertEqual(raised.exception.status_code, 422)

    def test_pending_limit_blocks(self):
        with self.assertRaises(HTTPException) as raised:
            self.run_open(self.plan_state(status="DOLUM BEKLİYOR"), self.body(), None)
        self.assertEqual(raised.exception.status_code, 409)


if __name__ == "__main__":
    unittest.main()
