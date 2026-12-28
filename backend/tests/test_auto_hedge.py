"""Hedge ayarı yok: boş hesapta manuel emirle açılır, bot başlarken boşsa kapanır, açık iş varken dokunulmaz."""
import asyncio
from types import SimpleNamespace

from app import demo_manual, v21_demo
from app import binance_demo as demo


def run(monkeypatch, *, hedge: bool, wanted: bool, plans=None, auto=False, virtual=True, farmer=False):
    account = {"hedge": hedge}

    class Client:
        async def signed(self, method, path, params=None):
            if method == "POST":
                account["hedge"] = params["dualSidePosition"] == "true"
            return {"dualSidePosition": account["hedge"]}

    state = {"plans": plans or {}}
    runner = SimpleNamespace(orchestrator=SimpleNamespace(base="RUNNING" if farmer else "OFF", engines={}))
    app = SimpleNamespace(state=SimpleNamespace(demo_farmer_runner=runner))
    monkeypatch.setattr(demo, "client_for", lambda request: Client())
    monkeypatch.setattr(demo, "_virtual_hedge", lambda client: virtual)
    monkeypatch.setattr(demo, "state_for", lambda request: state)
    monkeypatch.setattr(demo, "add_event", lambda *args: None)
    monkeypatch.setattr(demo, "demo_grid_busy", lambda *args: False)
    monkeypatch.setattr(v21_demo, "state_for", lambda request: {"auto": {"enabled": auto}, "settings": {}})
    asyncio.run(demo_manual._auto_hedge(SimpleNamespace(app=app), wanted))
    return account["hedge"]


def test_empty_account_turns_hedge_on_and_bot_start_turns_it_off(monkeypatch):
    assert run(monkeypatch, hedge=False, wanted=True) is True
    assert run(monkeypatch, hedge=True, wanted=False) is False


def test_open_work_bots_and_real_demo_keys_are_left_alone(monkeypatch):
    open_plan = {"p": {"status": "OPEN"}}
    assert run(monkeypatch, hedge=False, wanted=True, plans=open_plan) is False
    assert run(monkeypatch, hedge=True, wanted=False, plans=open_plan) is True
    assert run(monkeypatch, hedge=False, wanted=True, auto=True) is False
    assert run(monkeypatch, hedge=False, wanted=True, farmer=True) is False
    assert run(monkeypatch, hedge=False, wanted=True, virtual=False) is False
