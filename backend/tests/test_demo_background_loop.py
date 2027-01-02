"""Uçtan uca: ekran kapalı (hiç istek yok), 10 dakikalık kilit dolmuş; arka plan döngüsü yine tarar."""
import asyncio
import time
from types import SimpleNamespace

import pytest

from app import binance_demo as demo
from app import cockpit_demo_twin as twin
from app import demo_kais_long as kais
from app import exchange_connections as vault
from app import original_v2_demo_execution as execution
from app import v21_demo
from app.strategies.original_v2_demo import STRATEGY_ID

USER = "user-1"


def test_bot_scans_with_app_closed_and_screen_shows_it(monkeypatch):
    now = time.time()
    v21 = v21_demo.initial_state()
    v21.update({"_user_id": USER})
    v21["auto"].update({"enabled": True, "user_confirmed": True, "strategy_id": STRATEGY_ID,
                        "twin_session_until": now + 7200, "twin_session_hours": 4})
    demo_state = {"_user_id": USER, "_session_id": "s1", "_auth_version": 1, "_auth_expires_at": now + 3600,
                  "armed_until": now - 60, "connected": True, "plans": {}, "events": []}
    application = SimpleNamespace(state=SimpleNamespace(
        binance_demo={"_user_id": "owner"}, v21_demo=v21_demo.initial_state(), http=None, db_pool=None,
        _binance_demo_user_state={USER: demo_state}, _v21_demo_user_state={USER: v21},
        v22_commercial={"state": {"users": [{"id": USER, "auth_version": 1, "active": True, "role": "OWNER"}]}},
    ))
    application.state.v21_demo["_user_id"] = "owner"
    monkeypatch.setitem(vault._SESSION_META, ("s1", "TESTNET"), {"active": True, "user_id": USER})
    monkeypatch.setitem(vault._SESSION_CACHE, ("s1", "TESTNET"), ("key", "secret"))

    async def account(client, **kwargs):
        return {"hedge_mode": False, "wallet_balance": 1000, "available_balance": 1000, "positions": [], "open_orders": []}

    async def universe(client, store):
        return ["BTCUSDT", "ETHUSDT"]

    async def no_signal(*args, **kwargs):
        return [], {}

    async def stop_after_one_round(seconds):
        raise asyncio.CancelledError

    monkeypatch.setattr("app.demo_background.CANDLE_SETTLE_SECONDS", 0)
    monkeypatch.setattr(demo, "account_snapshot", account)
    monkeypatch.setattr(kais, "resolve_universe", universe)
    monkeypatch.setattr(execution, "live_candidates", no_signal)
    monkeypatch.setattr(v21_demo, "persist_state", lambda state: None)
    monkeypatch.setattr(v21_demo, "market_client_for", lambda application: object())
    monkeypatch.setattr(v21_demo, "_v21_user_store", lambda application: application.state._v21_demo_user_state)
    monkeypatch.setattr(v21_demo.asyncio, "sleep", stop_after_one_round)
    with pytest.raises(asyncio.CancelledError):
        asyncio.run(v21_demo.automation_loop(application))

    assert v21["auto"].get("last_error") is None, v21["auto"]
    assert demo.armed(demo_state)
    assert v21["original_v2"]["live_like"]["last_scan"]["symbols"] == 2
    scanner = twin._original_status(v21, 1000.0)["scanner"]
    assert scanner["stage"] == "SCAN_COMPLETE" and scanner["last_scan_at"]
    assert scanner["scanned_symbol_count"] == 2 and scanner["last_24h"]["scans"] == 1
