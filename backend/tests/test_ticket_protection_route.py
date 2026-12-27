"""Ekranın çağırdığı adres: iki işlem aç, birine SL/TP koy, tetiklenince yalnız o kapansın (sanal borsa, ağ yok)."""
import asyncio
import sys
from decimal import Decimal
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
sys.path.insert(0, str(Path(__file__).resolve().parent))

from app import binance_demo as demo, demo_manual as manual, manual_tickets
from test_demo_hedge_routes import algos, env, live_plan, order, rows  # noqa: F401  (env: pytest fixture)
from test_demo_virtual import PRICE, app, open_account  # noqa: F401


def test_ticket_stop_closes_only_that_trade(env, monkeypatch):
    async def nothing(*_args, **_kwargs):
        return None

    monkeypatch.setattr(demo, "recover_pending_entry_intents", nothing)

    async def scenario():
        await open_account(env.app)
        await manual.ticket_open(env.request, order("LONG", 90))
        await manual.ticket_open(env.request, order("LONG", 90))
        plan = live_plan(env, "LONG")
        first, second = manual_tickets.read_tickets(plan)
        before, (_, main) = sum(map(abs, (await rows(env)).values())), await algos(env)

        def body(stop=None, tp=None):
            return manual.TicketProtectionBody(plan_id=plan["id"], ticket_id=second["id"], stop_loss=stop, take_profit=tp)

        with pytest.raises(HTTPException):  # fiyatın yanlış tarafı: emir konmaz
            await manual.ticket_protection_set(env.request, body(stop=105))
        assert (await algos(env))[1] == main
        await manual.ticket_protection_set(env.request, body(stop=95, tp=110))
        assert (await algos(env))[1] == main + 2
        PRICE["value"] = "94"
        await demo._protect_demo_state(env.app, "u1", env.state)
        assert sum(map(abs, (await rows(env)).values())) == before - Decimal(second["quantity"])
        assert [t["id"] for t in manual_tickets.read_tickets(plan)] == [first["id"]], env.state
        assert (await algos(env))[1] == main and plan["position_status"] == "OPEN"
    asyncio.run(scenario())
