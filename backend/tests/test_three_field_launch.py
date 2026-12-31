import pytest
from pydantic import ValidationError

from app import original_live_risk as risk
from app import demo_kais_long as kais


def test_leverage_is_limited_to_one_through_five():
    assert risk.RiskChoice(leverage=5).leverage == 5
    for value in (0, 6, 20):
        with pytest.raises(ValidationError):
            risk.RiskChoice(leverage=value)


def test_missing_leverage_keeps_saved_value_and_default_is_three():
    assert risk.RiskChoice().leverage is None
    assert risk.selected_leverage({}) == 3
    assert risk.selected_leverage({"leverage": 2}) == 2
    assert risk.selected_leverage({"leverage": 50}) == 3


def test_demo_policy_scales_exposure_with_selected_leverage_but_not_trade_loss():
    fixed = {"fee_bps_per_side": 4, "slippage_bps_per_side": 4, "minimum_net_reward_usdt": 0}
    low = kais.execution_policy({"wallet_balance": 1000}, fixed, {"twin_leverage": 1})
    high = kais.execution_policy({"wallet_balance": 1000}, fixed, {"twin_leverage": 5})
    assert (low["leverage"], high["leverage"]) == (1, 5)
    assert low["max_loss_per_trade"] == high["max_loss_per_trade"]
    # Sistem maruziyet tavanı kaldıraçtan bağımsız aynen uygulanır.
    assert high["max_total_margin_usdt"] <= low["max_total_margin_usdt"]


def test_dollar_limit_and_leverage_are_saved_and_policy_needs_new_acknowledgement():
    from test_original_live_risk import context, save

    request, state, conn = context()
    state["policy_ack_digest"] = "old"
    config = save(request, state, risk.RiskChoice(understood=True, daily_loss_usdt=200, daily_loss_percent=20, leverage=5))
    assert state["policy"]["daily_loss_limit"] == 200
    assert conn.snapshot["policy"]["daily_loss_limit"] == 200
    assert config["leverage"] == 5 and config["daily"]["limit"] == 200
    assert state["policy_ack_digest"] is None


def test_dollar_limit_above_a_quarter_of_the_wallet_is_rejected():
    from fastapi import HTTPException
    from test_original_live_risk import context, save

    request, state, conn = context()
    with pytest.raises(HTTPException) as error:
        save(request, state, risk.RiskChoice(understood=True, daily_loss_usdt=251))
    assert error.value.status_code == 422 and not conn.committed


def test_session_loss_limit_survives_utc_midnight():
    import asyncio
    from datetime import datetime, timedelta, timezone
    from fastapi import HTTPException
    from app import original_v2_live as original

    now = datetime.now(timezone.utc)
    midnight = now.replace(hour=0, minute=0, second=0, microsecond=0)
    started = midnight - timedelta(hours=2)

    class Client:
        async def signed(self, method, path, params):
            return [{"asset": "USDT", "incomeType": "REALIZED_PNL", "tranId": 1,
                     "time": int((midnight - timedelta(hours=1)).timestamp() * 1000), "income": "-60"}]

    state = {"policy": {"daily_loss_limit": 50}, "original_v2_live": {
        "enabled": True, "session_started_at": started.isoformat(),
        "session_expires_at_epoch": (now + timedelta(hours=1)).timestamp(),
    }}
    with pytest.raises(HTTPException) as error:
        asyncio.run(original.daily_guard(Client(), state, {"wallet_balance": 1000, "unrealized_pnl": 0}))
    assert error.value.status_code == 423
    assert state["original_v2_live"]["daily"]["opening_wallet"] == 1000


def test_demo_dollar_limit_is_not_capped_at_250_and_fill_lock_is_reported(monkeypatch):
    import asyncio
    from types import SimpleNamespace
    from app import cockpit_demo_twin as twin, v21_demo

    state = {"auto": {}}
    saved = {}

    async def settings(request, body):
        saved.update(body.model_dump(exclude_none=True))

    monkeypatch.setattr(v21_demo, "state_for", lambda request: state)
    monkeypatch.setattr(v21_demo, "v21_settings", settings)
    body = twin.Loose(daily_loss_usdt=500, daily_loss_percent=5.76, leverage=5)
    asyncio.run(twin._apply_risk(SimpleNamespace(), body, 8676.04))
    assert saved["daily_loss_limit"] == pytest.approx(500, abs=0.5)
    assert twin._original_status({"auto": {}}, 8676.04)["fill_lock"] is None
