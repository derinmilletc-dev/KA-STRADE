import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import HTTPException

from app import v25_execution as live


def test_entry_view_ignores_only_the_other_side_of_the_same_coin():
    rows = [{"symbol": "BTCUSDT", "position_side": "LONG"}, {"symbol": "BTCUSDT", "position_side": "SHORT"},
            {"symbol": "ETHUSDT", "position_side": "LONG"}]
    view = live.hedge_entry_snapshot({"positions": rows, "open_orders": [], "open_algo_orders": rows, "hedge_mode": True}, "BTCUSDT", "SHORT")
    assert view["positions"] == rows[1:] and view["open_algo_orders"] == rows[1:] and view["hedge_mode"] is False


def test_ticket_plan_lookup_is_per_side():
    state = {"plans": {"a": {"symbol": "BTCUSDT", "position_side": "LONG", "status": "KORUMA AKTİF", "source": "MANUAL"}}}
    assert live._ticket_plan_for_symbol(state, "BTCUSDT", "SHORT") == (None, None)
    assert live._ticket_plan_for_symbol(state, "BTCUSDT", "LONG")[0] is state["plans"]["a"]


def test_hedge_order_matches_only_its_side():
    order = {"clientOrderId": "c", "symbol": "BTCUSDT", "side": "SELL", "positionSide": "SHORT", "type": "MARKET", "origQty": "1"}
    spec = {"symbol": "BTCUSDT", "side": "SELL", "order_type": "MARKET", "quantity": "1"}
    assert live.order_matches_spec(order, {**spec, "position_side": "SHORT"}, "c")
    assert not live.order_matches_spec(order, spec, "c")
    assert not live.order_matches_spec(order, {**spec, "position_side": "LONG"}, "c")


def toggle(state, snapshot, enabled=True):
    client = SimpleNamespace(signed=AsyncMock(return_value={}))
    request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=state)))
    state["lock"] = asyncio.Lock()
    with patch.object(live, "execution_owner", return_value={"id": "u1"}), patch.object(live, "client_for", return_value=client), \
            patch.object(live, "account_snapshot", AsyncMock(return_value=snapshot)), patch.object(live, "update_account_snapshot"), \
            patch.object(live, "persist_state"), patch.object(live, "combined_reserved_risk", return_value={"count": 0}), \
            patch.object(live, "live_reservation_owner", return_value="u1"):
        asyncio.run(live.v25_manual_hedge(request, live.ManualHedgeRequest(enabled=enabled)))
    return client


def base_state():
    return {"plans": {}, "events": [], "auto": {}, "snapshot": {}}


def test_switch_changes_the_exchange_mode_only_when_the_account_is_empty():
    state = base_state()
    client = toggle(state, {"hedge_mode": False, "positions": [], "open_orders": [], "open_algo_orders": []})
    assert state["manual_hedge"] is True
    client.signed.assert_awaited_once_with("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true"})
    state = base_state()
    with pytest.raises(HTTPException) as error:
        toggle(state, {"hedge_mode": False, "positions": [{"symbol": "BTCUSDT"}], "open_orders": [], "open_algo_orders": []})
    assert error.value.status_code == 409 and not state.get("manual_hedge")
