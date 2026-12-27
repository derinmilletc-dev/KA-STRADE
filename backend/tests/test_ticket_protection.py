"""İşleme özel Stop/Hedef (sanal borsa, ağ yok)."""
import asyncio
import sys
from decimal import Decimal
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import binance_demo, manual_tickets, ticket_protection
from test_demo_virtual import PRICE, app, client, open_account  # noqa: F401  (app: pytest fixture)


def two_tickets():
    plan = {"id": "p1", "symbol": "BTCUSDT", "direction": "LONG", "position_status": "OPEN", "status": "OPEN"}
    manual_tickets.add_ticket(plan, Decimal("1"), Decimal("100"), now="")
    manual_tickets.add_ticket(plan, Decimal("2"), Decimal("100"), now="")
    return plan


async def opened(api):
    await api.signed("POST", "/fapi/v1/leverage", {"symbol": "BTCUSDT", "leverage": 2})  # düşük kaldıraç: tasfiye karışmasın
    await api.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "BUY", "type": "MARKET", "quantity": "3"})


async def algos(api):
    return await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})


async def held(api):
    rows = await api.signed("GET", "/fapi/v3/positionRisk", {"symbol": "BTCUSDT"})
    return sum(abs(Decimal(row["positionAmt"])) for row in rows)


def test_fired_ticket_order_closes_only_that_ticket(app):
    async def scenario():
        await open_account(app)
        api, plan = client(), two_tickets()
        await opened(api)
        await ticket_protection.set_ticket(api, plan, "t2", {"stop": Decimal("95"), "tp": Decimal("110")})
        await ticket_protection.set_ticket(api, plan, "t1", {"stop": Decimal("90"), "tp": None})
        assert await ticket_protection.run(api, plan) == []
        PRICE["value"] = "111"  # yalnız 2. işlemin hedefi
        assert await held(api) == 1
        events = await ticket_protection.run(api, plan)
        assert [t["id"] for t in manual_tickets.read_tickets(plan)] == ["t1"], events
        assert [(a["type"], Decimal(a["quantity"])) for a in await algos(api)] == [("STOP_MARKET", 1)]
        assert list(plan["ticket_orders"]) == ["t1"]
    asyncio.run(scenario())


def test_change_remove_shrink_and_close(app):
    async def scenario():
        await open_account(app)
        api, plan = client(), two_tickets()
        await opened(api)
        await ticket_protection.set_ticket(api, plan, "t2", {"stop": Decimal("95"), "tp": Decimal("110")})
        await ticket_protection.set_ticket(api, plan, "t2", {"stop": Decimal("96"), "tp": None})
        assert [(a["type"], Decimal(a["triggerPrice"])) for a in await algos(api)] == [("STOP_MARKET", 96)]
        # pozisyon dışarıdan küçüldü (en eski işlem düşer, 2. işlem 2 -> 1.5): emir yeni miktarla yenilenir
        await api.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "SELL", "type": "MARKET", "quantity": "1.5", "reduceOnly": "true"})
        await ticket_protection.run(api, plan)
        assert [Decimal(a["quantity"]) for a in await algos(api)] == [Decimal("1.5")]
        await api.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "SELL", "type": "MARKET", "quantity": "1.5", "reduceOnly": "true"})
        await ticket_protection.run(api, plan)
        assert await algos(api) == [] and plan["ticket_orders"] == {}
    asyncio.run(scenario())


def test_background_pass_keeps_main_stop_and_cleans_up(app, monkeypatch):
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
        await opened(api)
        plan = two_tickets() | {"source": "MANUAL", "stop_loss": "80", "targets": ["120", "130", "140"], "step": "0.001",
                                "min_qty": "0.001", "quantity": "3", "entry_price": "100", "entry_order_id": 1,
                                "entry_client_order_id": "x", "status": "DOLUM BEKLİYOR", "position_status": "PENDING",
                                "created_at": binance_demo.utc_now()}
        state = {"plans": {"p1": plan}, "events": [], "lock": asyncio.Lock()}
        await binance_demo.install_protection(api, state, plan)
        main = len(await algos(api))
        await ticket_protection.set_ticket(api, plan, "t1", {"stop": Decimal("95"), "tp": Decimal("110")})
        await binance_demo._protect_demo_state(app, "u1", state)
        assert len(await algos(api)) == main + 2 and plan["position_status"] == "OPEN", state
        await api.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": "BTCUSDT", "algoId": plan["stop_algo_id"]})
        await binance_demo._protect_demo_state(app, "u1", state)  # ana stop, işlem stopu varken de yeniden kurulur
        assert len(await algos(api)) == main + 2, state
        PRICE["value"] = "94"
        await binance_demo._protect_demo_state(app, "u1", state)
        assert await held(api) == 2 and [t["id"] for t in manual_tickets.read_tickets(plan)] == ["t2"], state
        assert len(await algos(api)) == main and plan["ticket_orders"] == {}
        assert any(a["closePosition"] in (True, "true") for a in await algos(api))  # ana stop yerinde
        await ticket_protection.set_ticket(api, plan, "t2", {"stop": Decimal("85"), "tp": None})
        PRICE["value"] = "79"  # ana stop: her şey kapanır, işlem emri de temizlenir
        await binance_demo._protect_demo_state(app, "u1", state)
        await binance_demo._protect_demo_state(app, "u1", state)
        assert await held(api) == 0 and await algos(api) == [], state
    asyncio.run(scenario())
