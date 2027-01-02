"""Demo oturumu sürerken emir kilidi uygulama kapalıyken de yenilenir; iptal durumlarında kapalı kalır."""
import asyncio
import time

import pytest
from fastapi import HTTPException

from app import binance_demo as demo
from app import cockpit_demo_twin as twin
from app import v22_commercial


def run(monkeypatch, *, demo_changes=None, auto_changes=None, snapshot=None, authority=None):
    now = time.time()
    demo_state = {"armed_until": 0, "connected": True, "_auth_version": 1, "_auth_expires_at": now + 3600}
    demo_state.update(demo_changes or {})
    auto = {"enabled": True, "user_confirmed": True, "twin_session_until": now + 7200}
    auto.update(auto_changes or {})

    async def validate(*args):
        if authority:
            raise authority

    async def account(client):
        return snapshot or {"hedge_mode": False}

    monkeypatch.setattr(v22_commercial, "validate_authoritative_session", validate)
    monkeypatch.setattr(demo, "account_snapshot", account)
    monkeypatch.setattr(demo, "client_for_state", lambda application, state: object())
    monkeypatch.setattr(twin, "_original_enabled", lambda value: bool(value.get("enabled")))
    asyncio.run(twin.renew_session_arm(None, demo_state, {"auto": auto}, "user-1"))
    return demo_state


def test_expired_arm_is_renewed_while_session_runs(monkeypatch):
    state = run(monkeypatch)
    assert demo.armed(state)
    assert state["armed_until"] <= time.time() + demo.ARM_SECONDS


def test_one_failed_read_does_not_stop_the_bot(monkeypatch):
    state = run(monkeypatch, demo_changes={"connected": False, "last_error": "timeout"})
    assert demo.armed(state) and state["connected"] is True


def test_renewal_never_outlives_session_or_login(monkeypatch):
    now = time.time()
    assert run(monkeypatch, auto_changes={"twin_session_until": now + 60})["armed_until"] <= now + 60
    assert run(monkeypatch, demo_changes={"_auth_expires_at": now + 90})["armed_until"] <= now + 90


@pytest.mark.parametrize("changes", [
    {"auto_changes": {"enabled": False}},
    {"auto_changes": {"user_confirmed": False}},
    {"auto_changes": {"twin_session_until": 1}},
    {"demo_changes": {"_arm_revoked": True}},
    {"demo_changes": {"_auth_expires_at": 1}},
    {"snapshot": {"hedge_mode": True}},
    {"authority": HTTPException(401, "revoked")},
])
def test_arm_stays_closed(monkeypatch, changes):
    assert not demo.armed(run(monkeypatch, **changes))
