from __future__ import annotations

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
    state: dict = {}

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

    for extra, code in (({"no_stop": True}, 422), ({"no_targets": True}, 422), ({"margin_usdt": 900}, 422),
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
