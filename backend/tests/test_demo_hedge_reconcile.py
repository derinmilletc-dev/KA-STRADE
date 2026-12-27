"""Hedge: aynı coinde bir taraf kapanınca yalnız o tarafın planı kapanır."""
import sys
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import binance_demo


def plan(side):
    return {"symbol": "BTCUSDT", "position_side": side, "direction": side, "status": "OPEN", "position_status": "OPEN",
            "quantity": "1", "remaining_quantity": "1", "created_at": "2020-01-01T00:00:00+00:00"}


def test_closing_long_leaves_short_plan_open(monkeypatch):
    monkeypatch.setattr(binance_demo, "can_mutate_lifecycle", lambda _plan: True)
    monkeypatch.setattr(binance_demo, "_within_plan_reconciliation_grace", lambda _plan: False)
    state = {"plans": {"l": plan("LONG"), "s": plan("SHORT")}}
    binance_demo.reconcile_demo_plans(state, {"positions": [{"symbol": "BTCUSDT", "position_side": "SHORT", "quantity": 1}]})
    assert state["plans"]["l"]["status"] == "KAPANDI"
    assert state["plans"]["s"]["position_status"] == "OPEN"
