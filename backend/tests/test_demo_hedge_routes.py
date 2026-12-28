"""Hedge uçtan uca: ekranın çağırdığı adresler sanal borsada long ve short'u ayrı açar, ayrı kapatır (ağ yok)."""
import asyncio
import sys
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import binance_demo as demo, cockpit_demo_twin as twin, demo_manual as manual, v21_demo
from app.symbol_lock import SymbolAwareLock
from test_demo_virtual import PRICE, app, client, open_account  # noqa: F401  (app: pytest fixture)

RULES = {"step": Decimal("0.001"), "min_qty": Decimal("0.001"), "max_qty": Decimal("1000"),
         "min_notional": Decimal("5"), "tick": Decimal("0.01")}


@pytest.fixture
def env(app, monkeypatch):
    state = {"plans": {}, "events": [], "lock": SymbolAwareLock()}
    v21 = {"settings": {"max_positions": 5, "max_loss_per_trade": 100, "daily_loss_limit": 1000, "max_margin_per_trade": 500,
                        "max_leverage": 50, "allowed_symbols": ["BTCUSDT"]}, "auto": {}, "journal": [], "paper_positions": []}
    api = client()

    async def symbol(_client, value):
        return value

    async def rules(*_args):
        return RULES

    async def public_get(path, params=None):
        price = PRICE["value"]
        if path.endswith("bookTicker"):
            return {"bidPrice": price, "askPrice": price}
        return {"symbol": "BTCUSDT", "price": price, "markPrice": price}

    api.public_get = public_get
    for name, value in (("state_for", lambda _r: state), ("client_for", lambda _r: api),
                        ("client_for_state", lambda _a, _s: api), ("persist_runtime", lambda _s: None),
                        ("resolve_demo_symbol", symbol), ("symbol_rules", rules), ("guard_new_entry", lambda _s: None),
                        ("_within_plan_reconciliation_grace", lambda _p: False)):
        monkeypatch.setattr(demo, name, value)

    async def saved(_state):
        return None

    async def no_status(_request):
        return {}

    monkeypatch.setattr(twin, "build_status", no_status)  # ekran özeti bu testin konusu değil
    monkeypatch.setattr(demo, "persist_runtime_and_wait", saved)
    monkeypatch.setattr(v21_demo, "state_for", lambda _r: v21)
    request = SimpleNamespace(app=app, state=SimpleNamespace(), headers={}, cookies={})
    return SimpleNamespace(request=request, state=state, api=api, app=app)


def order(direction, stop, targets=None):
    extra = {"no_targets": True} if targets is None else {"tp1": targets[0], "tp2": targets[1], "tp3": targets[2]}
    return manual.OrderBody(symbol="BTCUSDT", direction=direction, margin_usdt=20, leverage=5, stop_loss=stop, **extra)


async def rows(env):
    found = await env.api.signed("GET", "/fapi/v3/positionRisk", {"symbol": "BTCUSDT"})
    return {r["positionSide"]: Decimal(r["positionAmt"]) for r in found}


async def algos(env):
    found = await env.api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})
    return sorted({a["positionSide"] for a in found}), len(found)


def live_plan(env, direction):
    return next(p for p in env.state["plans"].values() if p["direction"] == direction and p["status"] not in manual.CLOSED)


def test_long_and_short_open_add_close_separately(env):
    async def scenario():
        await open_account(env.app)
        await manual.manual_hedge(env.request, manual.HedgeBody(enabled=True))
        await manual.ticket_open(env.request, order("LONG", 90, (110, 120, 130)))
        await manual.ticket_open(env.request, order("SHORT", 115, (80, 70, 60)))
        assert await rows(env) == {"LONG": Decimal("1"), "SHORT": Decimal("-1")}
        assert (await algos(env))[0] == ["LONG", "SHORT"]
        assert live_plan(env, "LONG")["position_side"] == "LONG" and demo.can_mutate_lifecycle(live_plan(env, "SHORT"))

        added = await manual.ticket_open(env.request, order("SHORT", 115))  # aynı yön: ayrı işlem
        assert added["added"] is True
        assert await rows(env) == {"LONG": Decimal("1"), "SHORT": Decimal("-2")}
        short = live_plan(env, "SHORT")
        await manual.ticket_close(env.request, manual.TicketCloseBody(plan_id=short["id"], ticket_id=added["ticket"]["id"]))
        assert await rows(env) == {"LONG": Decimal("1"), "SHORT": Decimal("-1")}

        await twin.protection(env.request, twin.Loose(plan_id=short["id"], stop_loss=112))
        await twin.protection(env.request, twin.Loose(plan_id=live_plan(env, "LONG")["id"], tp1=111))
        assert short["stop_loss"] in (112, 112.0, "112") and (await algos(env))[0] == ["LONG", "SHORT"]

        await demo._protect_demo_state(env.app, "u1", env.state)
        assert {live_plan(env, "LONG")["position_status"], short["position_status"]} == {"OPEN"}

        await twin.close_position(env.request, twin.Loose(plan_id=live_plan(env, "LONG")["id"]))
        assert await rows(env) == {"SHORT": Decimal("-1")}
        assert (await algos(env))[0] == ["SHORT"]
        assert live_plan(env, "SHORT") is short

        with pytest.raises(HTTPException):  # açık işlem varken mod değişmez
            await manual.manual_hedge(env.request, manual.HedgeBody(enabled=False))
        PRICE["value"] = "113"  # short stopu
        await demo._protect_demo_state(env.app, "u1", env.state)
        assert await rows(env) == {} and (await algos(env)) == ([], 0)
        assert short["status"] == "KAPANDI", short
        await manual.manual_hedge(env.request, manual.HedgeBody(enabled=False))
    asyncio.run(scenario())


def test_first_order_on_an_empty_account_turns_hedge_on_by_itself(env):
    async def scenario():
        await open_account(env.app)
        await manual.ticket_open(env.request, order("LONG", 90, (110, 120, 130)))
        await manual.ticket_open(env.request, order("SHORT", 115, (80, 70, 60)))
        assert await rows(env) == {"LONG": Decimal("1"), "SHORT": Decimal("-1")}
    asyncio.run(scenario())


def test_one_way_account_still_rejects_the_opposite_side(env, monkeypatch):
    async def keep_mode(*_args):   # mod değiştirilemeyen hesap (ör. açık iş varken) tek yön kurallarında kalır
        return None

    async def scenario():
        monkeypatch.setattr(manual, "_auto_hedge", keep_mode)
        await open_account(env.app)
        await manual.ticket_open(env.request, order("LONG", 90, (110, 120, 130)))
        with pytest.raises(HTTPException) as caught:
            await manual.ticket_open(env.request, order("SHORT", 115, (80, 70, 60)))
        assert caught.value.status_code == 409
        assert await rows(env) == {"BOTH": Decimal("1")}
    asyncio.run(scenario())


def test_partial_close_trail_and_emergency_respect_sides(env):
    async def scenario():
        await open_account(env.app)
        await manual.manual_hedge(env.request, manual.HedgeBody(enabled=True))
        await manual.ticket_open(env.request, order("LONG", 90, (110, 120, 130)))
        await manual.ticket_open(env.request, order("SHORT", 115, (80, 70, 60)))
        await manual.position_reduce(env.request, manual.ReduceBody(plan_id=live_plan(env, "SHORT")["id"], percent=50))
        assert await rows(env) == {"LONG": Decimal("1"), "SHORT": Decimal("-0.5")}
        await manual.position_trail(env.request, manual.TrailBody(plan_id=live_plan(env, "LONG")["id"], pct=2))
        assert "trail" in live_plan(env, "LONG") and "trail" not in live_plan(env, "SHORT")
        PRICE["value"] = "105"  # iz süren stop yalnız long'u taşır
        await demo._protect_demo_state(env.app, "u1", env.state)
        assert Decimal(live_plan(env, "LONG")["stop_loss"]) > 90
        assert Decimal(live_plan(env, "SHORT")["stop_loss"]) == 115
        await demo.demo_emergency(env.request, demo.EmergencyRequest(confirmation="DEMO ACİL DURDUR", close_positions=True))
        assert await rows(env) == {}
    asyncio.run(scenario())
