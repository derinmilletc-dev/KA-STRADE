"""Hedge: motorun kendi koruma kurulumu her tarafın stop ve hedefini yalnız o tarafa koyar (sanal borsa, ağ yok)."""
import asyncio
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import binance_demo, demo_virtual as virtual
from app.demo_hedge import SideClient
from test_demo_virtual import PRICE, app, client, open_account  # noqa: F401  (app: pytest fixture)


def plan(side, stop, targets):
    return {"id": side.lower(), "symbol": "BTCUSDT", "direction": side, "position_side": side, "source": "MANUAL",
            "stop_loss": stop, "targets": targets, "step": "0.001", "min_qty": "0.001", "quantity": "1",
            "entry_price": "100", "entry_order_id": 1, "entry_client_order_id": side, "status": "DOLUM BEKLİYOR",
            "position_status": "PENDING", "created_at": binance_demo.utc_now()}


def test_each_side_gets_its_own_protection_and_closes_alone(app, monkeypatch):
    monkeypatch.setattr(binance_demo, "can_mutate_lifecycle", lambda _plan: True)
    monkeypatch.setattr(binance_demo, "_has_protection_identity", lambda _plan: True)
    monkeypatch.setattr(binance_demo, "persist_runtime", lambda _state: None)

    async def scenario():
        await open_account(app)
        api = client()
        await api.signed("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true"})
        long, short = SideClient(api, "LONG"), SideClient(api, "SHORT")
        await long.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "1"})
        await short.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "SELL", "type": "MARKET", "quantity": "1"})
        plans = {"long": plan("LONG", "90", ["110", "120", "130"]), "short": plan("SHORT", "115", ["80", "70", "60"])}
        state = {"plans": plans, "events": []}
        await binance_demo.install_protection(long, state, plans["long"])
        await binance_demo.install_protection(short, state, plans["short"])
        assert [p["status"] for p in plans.values()] == ["OPEN", "OPEN"]
        algos = await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})
        assert sorted((a["positionSide"], a["side"]) for a in algos) == [("LONG", "SELL")] * 4 + [("SHORT", "BUY")] * 4
        PRICE["value"] = "89"  # long stopu çalışır
        rows = await api.signed("GET", "/fapi/v3/positionRisk", {"symbol": "BTCUSDT"})
        assert [(r["positionSide"], Decimal(r["positionAmt"]) < 0) for r in rows] == [("SHORT", True)]
        left = await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})
        assert {a["positionSide"] for a in left} == {"SHORT"}
    asyncio.run(scenario())


def test_background_pass_closes_only_the_stopped_side(app, monkeypatch):
    monkeypatch.setattr(binance_demo, "can_mutate_lifecycle", lambda _plan: True)
    monkeypatch.setattr(binance_demo, "_has_protection_identity", lambda _plan: True)
    monkeypatch.setattr(binance_demo, "_within_plan_reconciliation_grace", lambda _plan: False)
    monkeypatch.setattr(binance_demo, "persist_runtime", lambda _state: None)

    async def nothing(*_args, **_kwargs):
        return None

    monkeypatch.setattr(binance_demo, "recover_pending_entry_intents", nothing)

    async def scenario():
        await open_account(app)
        api = client()
        monkeypatch.setattr(binance_demo, "client_for_state", lambda _app, _state: api)
        await api.signed("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true"})
        long, short = SideClient(api, "LONG"), SideClient(api, "SHORT")
        await long.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "1"})
        await short.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "SELL", "type": "MARKET", "quantity": "1"})
        plans = {"long": plan("LONG", "90", ["110", "120", "130"]), "short": plan("SHORT", "115", ["80", "70", "60"])}
        state = {"plans": plans, "events": [], "lock": asyncio.Lock()}
        await binance_demo.install_protection(long, state, plans["long"])
        await binance_demo.install_protection(short, state, plans["short"])
        PRICE["value"] = "89"
        await binance_demo._protect_demo_state(app, "u1", state)
        assert plans["long"]["status"] == "KAPANDI", state["events"]
        assert plans["short"]["position_status"] == "OPEN"
        left = await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})
        assert [a["positionSide"] for a in left] == ["SHORT"] * 4
    asyncio.run(scenario())
