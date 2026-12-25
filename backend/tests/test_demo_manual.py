from __future__ import annotations

import pytest

from datetime import datetime, timezone

from app import demo_manual


def test_daily_limit_fixed_blocks_after_loss():
    state = {"manual_daily_limit": {"day": demo_manual._today(), "mode": "fixed", "usdt": 10}}
    view = demo_manual.daily_limit_view(state, -12.0, 0.0, 1000.0, 20.0)
    assert view["blocked"] and view["effective_usdt"] == 10 and view["remaining_usdt"] == 0


def test_daily_limit_none_never_blocks_and_old_choice_is_ignored():
    none = {"manual_daily_limit": {"day": demo_manual._today(), "mode": "none"}}
    assert not demo_manual.daily_limit_view(none, -500.0, -500.0, 1000.0, 20.0)["blocked"]
    old = {"manual_daily_limit": {"day": "2000-01-01", "mode": "none"}}
    view = demo_manual.daily_limit_view(old, -25.0, 0.0, 1000.0, 20.0)
    assert view["set_today"] is False and view["blocked"] is True


def test_realized_today_counts_only_verified_today():
    now = datetime.now(timezone.utc).isoformat()
    journal = [
        {"realized_pnl": -3, "verified_realized": True, "created_at": now},
        {"realized_pnl": -9, "verified_realized": False, "created_at": now},
        {"realized_pnl": -7, "verified_realized": True, "created_at": "2000-01-01T00:00:00+00:00"},
    ]
    assert demo_manual.realized_today({"journal": journal}) == -3


def test_manual_demo_module_never_imports_the_live_engine():
    source = open(demo_manual.__file__, encoding="utf-8").read()
    assert "import v25_execution" not in source and "from .v25_execution" not in source
    assert "fapi.binance.com" not in source


def test_ticket_open_guards_before_any_order_is_sent(monkeypatch):
    import asyncio
    from types import SimpleNamespace

    import pytest
    from fastapi import HTTPException

    from app import binance_demo, v21_demo

    sent: list[object] = []
    snapshot = {"positions": [], "unrealized_pnl": 0, "wallet_balance": 1000}
    state: dict = {"lock": asyncio.Lock()}

    class Client:
        async def public_get(self, path, params):
            return {"askPrice": "101", "bidPrice": "99"}

    async def account_snapshot(client):
        return snapshot

    async def execute(app, order, **kwargs):
        sent.append(order)
        return {"status": "OK"}

    monkeypatch.setattr(binance_demo, "client_for", lambda request: Client())
    monkeypatch.setattr(binance_demo, "account_snapshot", account_snapshot)
    monkeypatch.setattr(binance_demo, "execute_demo_order", execute)
    monkeypatch.setattr(binance_demo, "state_for", lambda request: state)
    monkeypatch.setattr(v21_demo, "state_for", lambda request: {"settings": {}, "journal": []})
    request = SimpleNamespace(app=None)
    base = dict(symbol="BTCUSDT", direction="LONG", margin_usdt=20, leverage=5, stop_loss=90, tp1=110, tp2=120, tp3=130)

    def run(**extra):
        return asyncio.run(demo_manual.ticket_open(request, demo_manual.OrderBody(**{**base, **extra})))

    for extra, code in (({"stop_loss": None}, 422), ({"margin_usdt": 1}, 422),
                        ({"seen_price": 100, "max_slippage_pct": 0.1}, 409)):
        with pytest.raises(HTTPException) as error:
            run(**extra)
        assert error.value.status_code == code
    snapshot["positions"] = [{"symbol": "BTCUSDT"}]
    with pytest.raises(HTTPException) as error:
        run()
    assert error.value.status_code == 409
    assert sent == []
    snapshot["positions"] = []
    assert run(seen_price=101, max_slippage_pct=0.1)["status"] == "OK"
    assert len(sent) == 1


def _reprice_setup(monkeypatch, *, filled="0"):
    from types import SimpleNamespace

    from app import binance_demo

    calls: list[str] = []
    plan = {"id": "abc123def456", "status": "DOLUM BEKLİYOR", "symbol": "BTCUSDT", "direction": "LONG",
            "entry_order_id": 7, "margin_usdt": 20, "leverage": 5, "stop_loss": "90", "targets": ["110", "120", "130"]}
    state = {"plans": {plan["id"]: plan}}

    class Client:
        async def signed(self, method, path, params):
            return {"executedQty": filled}

    async def cancel(request, body):
        calls.append("cancel")

    async def spec(client, order):
        calls.append("check")

    async def execute(app, order, **kwargs):
        calls.append(f"order {order.limit_price}")
        return {"status": "OK"}

    monkeypatch.setattr(binance_demo, "state_for", lambda request: state)
    monkeypatch.setattr(binance_demo, "client_for", lambda request: Client())
    monkeypatch.setattr(binance_demo, "demo_cancel_order", cancel)
    monkeypatch.setattr(binance_demo, "build_order_spec", spec)
    monkeypatch.setattr(binance_demo, "execute_demo_order", execute)
    monkeypatch.setattr(binance_demo, "persist_runtime", lambda state: None)
    return SimpleNamespace(app=None), plan, calls


def test_reprice_checks_then_cancels_then_places(monkeypatch):
    import asyncio

    request, plan, calls = _reprice_setup(monkeypatch)
    asyncio.run(demo_manual.pending_reprice(request, demo_manual.RepriceBody(plan_id=plan["id"], limit_price=95)))
    assert calls == ["check", "cancel", "order 95.0"] and plan["status"] == "İPTAL"


def test_reprice_places_nothing_when_partly_filled(monkeypatch):
    import asyncio

    import pytest
    from fastapi import HTTPException

    request, plan, calls = _reprice_setup(monkeypatch, filled="0.001")
    with pytest.raises(HTTPException) as error:
        asyncio.run(demo_manual.pending_reprice(request, demo_manual.RepriceBody(plan_id=plan["id"], limit_price=95)))
    assert error.value.status_code == 409 and calls == ["check", "cancel"] and plan["status"] == "DOLUM BEKLİYOR"


def test_demo_order_spec_accepts_every_target_split(monkeypatch):
    import asyncio
    from decimal import Decimal

    from app import binance_demo, v25_execution

    async def symbol(client, value):
        return value

    async def price(client, value):
        return Decimal("100")

    async def rules(client, value):
        return {"step": Decimal("0.001"), "min_qty": Decimal("0.001"), "min_notional": Decimal("5"),
                "max_qty": Decimal("1000"), "tick": Decimal("0.01")}

    monkeypatch.setattr(binance_demo, "resolve_demo_symbol", symbol)
    monkeypatch.setattr(binance_demo, "ticker_price", price)
    monkeypatch.setattr(binance_demo, "symbol_rules", rules)
    assert binance_demo.MANUAL_TP_SPLITS == v25_execution.MANUAL_TP_SPLITS
    for split in binance_demo.MANUAL_TP_SPLITS:
        order = binance_demo.DemoOrderRequest(symbol="BTCUSDT", direction="LONG", margin_usdt=20, leverage=5,
                                              stop_loss=90, tp1=110, tp2=120, tp3=130, tp_split=split)
        spec = asyncio.run(binance_demo.build_order_spec(object(), order))
        assert spec["tp1_fraction"] and spec["tp2_fraction"]


def _install(monkeypatch, **flags):
    """Koruma kurulumunu sahte borsada çalıştırır; gönderilen koruma emirlerini döndürür."""
    import asyncio

    from app import binance_demo

    sent: list[dict] = []
    plan = {"id": "feedfacecafe", "symbol": "BTCUSDT", "direction": "LONG", "source": "MANUAL", "status": "DOLUM BEKLİYOR",
            "position_status": "PENDING", "entry_price": "100", "step": "0.001", "min_qty": "0.001", "quantity": "1",
            "stop_loss": None if flags.get("no_stop") else "90",
            "targets": [] if flags.get("no_targets") else ["110", "120", "130"], **flags}
    state = {"plans": {plan["id"]: plan}, "events": []}

    class Client:
        async def signed(self, method, path, params=None):
            return [{"symbol": "BTCUSDT", "positionAmt": "1", "markPrice": "100"}]

    async def post(client, params):
        sent.append(params)
        return {"algoId": len(sent), "symbol": params["symbol"], "side": params["side"], "orderType": params["type"],
                "type": params["type"], "clientAlgoId": params["clientAlgoId"], "algoStatus": "NEW"}

    async def snapshot(client, symbol):
        rows = [{"algo_id": i + 1, "algoId": i + 1, "symbol": p["symbol"], "side": p["side"], "type": p["type"],
                 "status": "NEW", "client_algo_id": p["clientAlgoId"], "quantity": p.get("quantity"),
                 "trigger_price": p["triggerPrice"], "close_position": p.get("closePosition") == "true",
                 "reduce_only": p.get("reduceOnly") == "true"} for i, p in enumerate(sent)]
        return {"open_algo_orders": rows, "open_algo_orders_available": True}

    monkeypatch.setattr(binance_demo, "post_algo", post)
    monkeypatch.setattr(binance_demo, "_fresh_protection_snapshot", snapshot)
    monkeypatch.setattr(binance_demo, "persist_runtime", lambda state: None)
    monkeypatch.setattr(binance_demo, "can_mutate_lifecycle", lambda plan: True)
    asyncio.run(binance_demo._install_protection(Client(), state, plan))
    return plan, [p["type"] for p in sent]


def test_protection_without_stop_places_only_targets(monkeypatch):
    plan, types = _install(monkeypatch, no_stop=True)
    assert types == ["TAKE_PROFIT_MARKET"] * 3 and plan["status"] == "OPEN" and "stop_algo_id" not in plan


def test_protection_without_targets_places_only_stop(monkeypatch):
    plan, types = _install(monkeypatch, no_targets=True)
    assert types == ["STOP_MARKET"] and plan["status"] == "OPEN"


def test_protection_without_both_places_nothing_and_keeps_position_open(monkeypatch):
    plan, types = _install(monkeypatch, no_stop=True, no_targets=True)
    assert types == [] and plan["status"] == "OPEN" and plan["protection_ids"] == []


def test_opt_out_must_be_explicit():
    import pytest

    from app import binance_demo

    base = dict(symbol="BTCUSDT", direction="LONG", margin_usdt=20, leverage=5)
    with pytest.raises(ValueError):
        binance_demo.DemoOrderRequest(**base)
    order = binance_demo.DemoOrderRequest(**base, no_stop=True, no_targets=True, stop_loss=90)
    assert order.stop_loss is None and order.tp1 is None


def test_second_trade_on_same_coin_adds_and_closes_like_live(monkeypatch):
    import asyncio
    from decimal import Decimal
    from types import SimpleNamespace

    from app import binance_demo, v21_demo

    position = {"symbol": "BTCUSDT", "positionAmt": "1", "entryPrice": "100", "markPrice": "100", "leverage": "5"}
    plan = {"id": "abc123def456", "symbol": "BTCUSDT", "direction": "LONG", "source": "MANUAL", "status": "OPEN",
            "position_status": "OPEN", "quantity": "1", "margin_usdt": 20.0, "stop_loss": "99", "targets": ["110", "120", "130"],
            "tp1_fraction": "0.60", "tp2_fraction": "0.20", "tp1_algo_id": 11, "tp2_algo_id": 12, "protection_ids": [10, 11, 12, 13],
            "provenance_expected_quantity": "1"}
    state = {"plans": {plan["id"]: plan}, "lock": asyncio.Lock()}
    placed: list[tuple[int, str]] = []

    class Client:
        async def signed(self, method, path, params=None):
            if method == "POST":
                position["positionAmt"] = str(Decimal(position["positionAmt"]) + Decimal(params["quantity"]))
                return {"avgPrice": "100"}
            return [dict(position)]

    async def rules(client, symbol):
        return {"step": Decimal("0.001"), "min_qty": Decimal("0.001"), "min_notional": Decimal("5"),
                "max_qty": Decimal("1000"), "tick": Decimal("0.01")}

    async def reduce(client, symbol, quantity, position_side="BOTH"):
        position["positionAmt"] = str(Decimal(position["positionAmt"]) - quantity)
        return {"orderId": 1}

    async def delete(client, symbol, algo_id):
        return True

    async def place(client, state, plan, index, price, kind, close_side):
        placed.append((index, plan[f"tp{index}_quantity"]))
        plan[f"tp{index}_algo_id"] = 20 + len(placed)
        return plan[f"tp{index}_algo_id"]

    monkeypatch.setattr(binance_demo, "symbol_rules", rules)
    monkeypatch.setattr(binance_demo, "reduce_symbol_position", reduce)
    monkeypatch.setattr(binance_demo, "_delete_algo_confirmed", delete)
    monkeypatch.setattr(binance_demo, "_place_target", place)
    monkeypatch.setattr(binance_demo, "can_mutate_lifecycle", lambda plan: True)
    monkeypatch.setattr(binance_demo, "persist_runtime", lambda state: None)
    monkeypatch.setattr(binance_demo, "state_for", lambda request: state)
    monkeypatch.setattr(binance_demo, "client_for", lambda request: Client())
    monkeypatch.setattr(v21_demo, "state_for", lambda request: {"settings": {"max_loss_per_trade": 5}})
    request = SimpleNamespace(app=None)

    data = {"direction": "LONG", "order_type": "MARKET", "margin_usdt": 20}
    added = asyncio.run(demo_manual._add_ticket(request, Client(), "BTCUSDT", data, {"available_balance": 500}))
    assert added["added"] and plan["quantity"] == "2" and plan["provenance_expected_quantity"] == "2"
    assert [item["id"] for item in plan["tickets"]] == ["t1", "t2"] and plan["margin_usdt"] == 40
    assert placed == [(1, "1.2"), (2, "0.4")]

    asyncio.run(demo_manual.ticket_close(request, demo_manual.TicketCloseBody(plan_id=plan["id"], ticket_id="t2")))
    assert plan["quantity"] == "1" and [item["id"] for item in plan["tickets"]] == ["t1"] and plan["margin_usdt"] == 20

    asyncio.run(demo_manual.position_reduce(request, demo_manual.ReduceBody(plan_id=plan["id"], percent=50)))
    assert plan["quantity"] == "0.5" and plan["provenance_expected_quantity"] == "0.5" and plan["margin_usdt"] == 10


def test_manual_demo_uses_the_users_daily_limit_and_position_setting():
    import math

    from app import binance_demo

    policy = {"daily_loss_limit": 30, "max_positions": 5}
    today = demo_manual._today()
    assert demo_manual.manual_day_policy({}, policy, {}) is policy
    none = demo_manual.manual_day_policy({"manual_daily_limit": {"day": today, "mode": "none"}}, policy, {})
    assert math.isinf(none["daily_loss_limit"])
    fixed = demo_manual.manual_day_policy({"manual_daily_limit": {"day": today, "mode": "fixed", "usdt": 75}}, policy, {})
    assert fixed["daily_loss_limit"] == 75
    assert binance_demo.MANUAL_MAX_OPEN_POSITIONS == 5 and binance_demo.MAX_OPEN_POSITIONS == 3


def test_manual_entry_gate_counts_only_todays_losses_and_respects_leverage_cap():
    from app import binance_demo

    old = {"journal": [{"verified_realized": True, "realized_pnl": -100, "created_at": "2020-01-01T00:00:00+00:00"}]}
    assert binance_demo.entry_day_realized(old, "MANUAL") == 0
    assert binance_demo.entry_day_realized(old, "AUTO") == -100
    body = binance_demo.DemoOrderRequest.model_construct(symbol="BTCUSDT", direction="LONG", leverage=20, margin_usdt=10)
    with pytest.raises(binance_demo.BinanceDemoError, match="kaldıraç tavanını"):
        binance_demo.validate_entry_risk({}, body, {}, {"max_leverage": 10}, daily_realized_pnl=0, use_auto_universe=False)
