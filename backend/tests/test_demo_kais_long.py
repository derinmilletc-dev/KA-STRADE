"""Demo Kais Long (canlıdaki kurallar, bayrakla): sahte borsa/veri; gerçek ağ yok, emir yok."""

from __future__ import annotations

import asyncio
from decimal import Decimal
from types import SimpleNamespace

import pytest
import test_original_v2_demo as decisions
from app import binance_demo as demo
from app import demo_kais_long as kais
from app import original_v2_demo_execution as original
from app import original_v2_live as live_original
from app.execution_core import system_ceilings
from app.strategies import original_v2_demo as strategy


def sample_result():
    return strategy.evaluate(decisions.request(), enabled=True)


def with_context(symbols, demo_state=None, state=None):
    return kais.CONTEXT.set({"symbols": symbols, "demo_state": demo_state or {"plans": {}}, "state": state or {"journal": []}})


# ---- canlıyla aynı sabitler ve aynı hedef hesabı (kopya sapmasını önler) ----

def test_constants_match_live_engine():
    assert kais.TP1_PRICE_RATIO == live_original.TP1_PRICE_RATIO
    assert kais.TP1_FRACTION == live_original.TP1_FRACTION
    assert kais.SPLIT_STEPS == live_original.SPLIT_STEPS
    assert kais.LEVERAGE == live_original.ORIGINAL_LEVERAGE
    assert kais.MAX_MARGIN_PER_TRADE_PCT == live_original.DEFAULT_MAX_MARGIN_PER_TRADE_PCT
    assert kais.MAX_TOTAL_MARGIN_PCT == live_original.DEFAULT_MAX_TOTAL_MARGIN_PCT
    assert kais.DEFAULT_UNIVERSE_COUNT == live_original.ORIGINAL_DEFAULT_SYMBOL_COUNT
    assert (kais.MIN_UNIVERSE_COUNT, kais.MAX_UNIVERSE_COUNT) == (
        live_original.ORIGINAL_MIN_SYMBOL_COUNT, live_original.ORIGINAL_MAX_SYMBOL_COUNT)
    choice = live_original.risk_settings.RiskChoice()
    assert (kais.RISK_PERCENT, kais.DAILY_LOSS_PERCENT) == (choice.risk_percent, choice.daily_loss_percent)
    assert kais.MAX_POSITIONS == 5


@pytest.mark.parametrize("spec", [
    {"direction": "LONG", "entry_price": "100", "targets": ["105", "110", "115"]},
    {"direction": "SHORT", "entry_price": "100", "targets": ["95", "90", "85"]},
    {"direction": "LONG", "entry_price": "0.01234", "targets": ["0.01301", "0.0135", "0.0141"]},
])
def test_scaled_targets_identical_to_live(spec):
    tick = Decimal("0.00001") if spec["entry_price"].startswith("0.0") else Decimal("0.1")
    assert kais.scaled_targets(dict(spec), tick) == live_original.scaled_targets(dict(spec), tick)


def test_scaled_targets_rejects_wrong_side_like_live():
    bad = {"direction": "LONG", "entry_price": "100", "targets": ["99", "110", "115"]}
    with pytest.raises(demo.BinanceDemoError):
        kais.scaled_targets(bad, Decimal("0.1"))


# ---- bayrak ----

def test_flag_default_on_and_invalid_is_rejected(monkeypatch):
    monkeypatch.delenv(kais.FLAG, raising=False)
    assert kais.enabled() is True
    for value in ("true", "1", "on", "YES"):
        monkeypatch.setenv(kais.FLAG, value)
        assert kais.enabled() is True
    for value in ("false", "0", "off", ""):
        monkeypatch.setenv(kais.FLAG, value)
        assert kais.enabled() is False
    monkeypatch.setenv(kais.FLAG, "maybe")
    with pytest.raises(demo.BinanceDemoError):
        kais.enabled()


def test_universe_count_bounds(monkeypatch):
    monkeypatch.delenv(kais.UNIVERSE_COUNT_ENV, raising=False)
    assert kais.universe_count() == 40
    monkeypatch.setenv(kais.UNIVERSE_COUNT_ENV, "10")
    assert kais.universe_count() == 10
    for bad in ("9", "101", "abc"):
        monkeypatch.setenv(kais.UNIVERSE_COUNT_ENV, bad)
        with pytest.raises(demo.BinanceDemoError):
            kais.universe_count()


# ---- doğrulama: bağlam yokken eski davranış, bağlamda canlı coin listesi ----

def test_validate_result_context_only_changes_the_universe():
    value = sample_result()
    symbol = value.signal.symbol
    original.validate_result(value)                                  # bağlamsız: sabit 8 coinlik liste (eski davranış)
    token = with_context([symbol])
    try:
        original.validate_result(value)                              # bağlamda: canlı listesi
    finally:
        kais.CONTEXT.reset(token)
    token = with_context(["ZZZUSDT"])
    try:
        with pytest.raises(demo.BinanceDemoError) as error:
            original.validate_result(value)
        assert "SYMBOL_OUTSIDE_LIVE_UNIVERSE" in str(error.value)
    finally:
        kais.CONTEXT.reset(token)
    assert kais.active() is None


# ---- TP1 oranı: plan alanı yoksa %60, varsa planın kendi oranı ----

def _original_plan(**extra):
    return {
        **original.identity(sample_result(), "original-plan"),
        "id": "original-plan", "symbol": "BTCUSDT", "direction": "LONG",
        "entry_price": "100", "stop_loss": "95", "initial_stop_loss": "95",
        "targets": ["105", "110", "115"], "step": "0.1", "min_qty": "0.1", "min_notional": "5",
        "quantity": "10", "initial_quantity": "10", "remaining_quantity": "10", **extra,
    }


def test_tp1_quantity_uses_plan_fraction_and_defaults_to_60():
    assert original.tp1_quantity(_original_plan(), Decimal("10"), Decimal("100")) == Decimal("6.0")
    assert original.tp1_quantity(_original_plan(tp1_fraction="0.70"), Decimal("10"), Decimal("100")) == Decimal("7.0")
    for bad in ("0", "1", "-0.2", "nan"):
        with pytest.raises(demo.BinanceDemoError):
            original.tp1_quantity(_original_plan(tp1_fraction=bad), Decimal("10"), Decimal("100"))


# ---- boyut: canlıdaki formül ----

POLICY = {
    "wallet": 1000.0, "max_loss_per_trade": 5.0, "max_margin_per_trade": 300.0, "max_total_margin_usdt": 800.0,
    "daily_loss_limit": 50.0, "fee_bps_per_side": 5.0, "slippage_bps_per_side": 2.0, "minimum_net_reward_usdt": 0.0,
    "min_confidence": 80,
}
RULES = {"step": Decimal("0.001"), "min_qty": Decimal("0.001"), "max_qty": Decimal("1000"), "tick": Decimal("0.1"),
         "min_notional": Decimal("5")}


def base_spec():
    return {"symbol": "BTCUSDT", "direction": "LONG", "entry_price": "100", "stop_loss": "97",
            "targets": ["105", "110", "115"], "leverage": 3}


def size(**override):
    args = dict(policy=POLICY, rules=RULES, open_margin=0.0, open_risk=0.0, realized_pnl=0.0,
                minimum_parts=original.minimum_order_parts)
    args.update(override)
    return kais.size_spec(base_spec(), **args)


def test_size_matches_live_formula_and_split():
    spec = size()
    entry, stop = Decimal("100"), Decimal("97")
    cost = entry * Decimal("7") * 2 / 10000
    expected = demo.floor_step(Decimal("5") / (abs(entry - stop) + cost), Decimal("0.001") * 10)
    assert Decimal(spec["quantity"]) == expected
    assert (Decimal(spec["quantity"]) % (RULES["step"] * 10)) == 0            # 70/30 tam bölünür
    assert spec["tp1_fraction"] == "0.70" and spec["leverage"] == 3
    assert Decimal(spec["targets"][0]) == Decimal("104")                  # 100 + 5 * 0.8
    assert spec["risk_per_trade"] <= 5.0 + 1e-8
    assert spec["initial_quantity"] == spec["quantity"]


def test_size_caps_by_margin_when_risk_budget_is_large():
    spec = size(policy={**POLICY, "max_loss_per_trade": 500.0, "max_margin_per_trade": 10.0})
    assert Decimal(spec["quantity"]) * Decimal("100") / 3 <= Decimal("10.0001")


@pytest.mark.parametrize("override,code", [
    ({"policy": {**POLICY, "max_margin_per_trade": 1.0}}, "DEMO_KAIS_MINIMUM"),                  # marjin < 5 USDT
    ({"open_margin": 799.0}, "DEMO_KAIS_TOTAL_MARGIN"),
    ({"open_risk": 49.0}, "DEMO_KAIS_DAILY_LOSS"),
    ({"realized_pnl": -48.0}, "DEMO_KAIS_DAILY_LOSS"),
    ({"policy": {**POLICY, "minimum_net_reward_usdt": 1000.0}}, "DEMO_KAIS_COST_FILTER"),
    ({"rules": {**RULES, "max_qty": Decimal("0.5")}}, "DEMO_KAIS_MAX_QUANTITY"),
])
def test_size_rejections_open_no_entry(override, code):
    with pytest.raises(demo.BinanceDemoError) as error:
        size(**override)
    assert code in str(error.value)


def test_execution_policy_uses_live_ceilings():
    fixed = strategy.fixed_profile()["execution_policy"]
    policy = kais.execution_policy({"wallet_balance": 100000.0}, fixed)
    ceilings = system_ceilings()
    assert policy["max_loss_per_trade"] == min(100000.0 * 0.5 / 100, ceilings["max_loss_per_trade_usdt"])
    assert policy["max_margin_per_trade"] == min(30000.0, ceilings["max_margin_per_trade_usdt"])
    assert policy["daily_loss_limit"] == min(5000.0, ceilings["max_daily_loss_usdt"])
    with pytest.raises(demo.BinanceDemoError):
        kais.execution_policy({"wallet_balance": 0}, fixed)


def test_gates():
    snap = {"available_balance": 100.0, "positions": [], "open_orders": []}
    assert kais.gate_reasons(snap, {}, margin_usdt=50.0, kill_switch=False) == []
    assert kais.gate_reasons(snap, {}, margin_usdt=500.0, kill_switch=False) == ["available_balance"]
    assert "kill_switch" in kais.gate_reasons(snap, {}, margin_usdt=1.0, kill_switch=True)
    full = {**snap, "positions": [{}] * 4, "open_orders": [{"reduce_only": False}]}
    assert kais.gate_reasons(full, {}, margin_usdt=1.0, kill_switch=False) == ["positions"]
    with pytest.raises(demo.BinanceDemoError):
        kais.gate_reasons({"positions": []}, {}, margin_usdt=1.0, kill_switch=False)


def test_open_plan_totals_skip_closed_plans():
    plans = {
        "a": {"margin_usdt": 20, "initial_risk_usdt": 2},
        "b": {"margin_usdt": 30, "initial_risk_usdt": 3, "position_status": "CLOSED"},
        "c": {"margin_usdt": 10, "initial_risk_usdt": 1, "closed_at": "x"},
        "d": {"margin_usdt": "bad", "initial_risk_usdt": None},
    }
    assert kais.open_plan_totals({"plans": plans}) == (20.0, 2.0)


# ---- build_spec bağlamda canlı kuralı, bağlamsız eski yolu çağırır ----

def test_build_spec_dispatch(monkeypatch):
    calls = []

    async def fake_old(client, result, **kwargs):
        calls.append(("old", kwargs))
        return base_spec() | {"margin_usdt": 0.0}

    async def fake_snapshot(client, *args, **kwargs):
        return {"wallet_balance": 1000.0, "available_balance": 900.0, "positions": [], "open_orders": []}

    async def fake_rules(client, symbol):
        return RULES

    monkeypatch.setattr(original, "_build_spec", fake_old)
    monkeypatch.setattr(demo, "account_snapshot", fake_snapshot)
    monkeypatch.setattr(demo, "symbol_rules", fake_rules)
    value = sample_result()
    asyncio.run(original.build_spec(SimpleNamespace(), value))                         # bağlamsız: eski çağrı (profile_sized varsayılan)
    assert calls == [("old", {})]
    calls.clear()
    token = with_context([value.signal.symbol])
    try:
        spec = asyncio.run(original.build_spec(SimpleNamespace(), value))
    finally:
        kais.CONTEXT.reset(token)
    assert calls == [("old", {"enforce_minimum": False, "profile_sized": False})]
    assert spec["tp1_fraction"] == "0.70" and Decimal(spec["quantity"]) > 0


def test_validate_gates_dispatch_uses_live_like_gates_only_in_context():
    value = sample_result()
    snap = {"available_balance": 10.0, "positions": [], "open_orders": []}
    token = with_context([value.signal.symbol])
    try:
        original.validate_gates(value, {**snap, "available_balance": 900.0}, {"risk": {}}, {"plans": {}}, 100.0, margin_usdt=30.0)
        with pytest.raises(demo.BinanceDemoError) as error:
            original.validate_gates(value, snap, {"risk": {}}, {"plans": {}}, 100.0, margin_usdt=30.0)
        assert "available_balance" in str(error.value)
    finally:
        kais.CONTEXT.reset(token)


# ---- tarama: bağlam yalnız döngü sürerken açık, sonra kapanır ----

def test_cycle_sets_and_clears_context_and_uses_live_candidates(monkeypatch):
    value = sample_result()
    seen = {}

    async def fake_universe(client, store):
        store["universe"] = {"updated_day": "x"}
        return [value.signal.symbol]

    async def fake_snapshot(client, *args, **kwargs):
        return {"wallet_balance": 1000.0, "available_balance": 900.0, "positions": [], "open_orders": []}

    async def fake_candidates(client, at, occupied, symbols, **kwargs):
        seen["symbols"] = symbols
        seen["context"] = kais.active()
        seen["kwargs"] = kwargs
        return [], {value.signal.symbol: value}

    recorded = []
    monkeypatch.setattr(kais, "resolve_universe", fake_universe)
    monkeypatch.setattr(demo, "account_snapshot", fake_snapshot)
    monkeypatch.setattr(demo, "client_for", lambda request: SimpleNamespace())
    monkeypatch.setattr(original, "live_candidates", fake_candidates)
    monkeypatch.setattr(original, "record_dry_run", lambda result, demo_state, state: recorded.append(result))
    monkeypatch.setattr(strategy, "feature_enabled", lambda: False)
    state = {"original_v2": {}, "journal": []}
    asyncio.run(original._live_like_cycle(
        SimpleNamespace(), request=SimpleNamespace(), demo_state={"plans": {}}, state=state,
        client=SimpleNamespace(), at=900, occupied=set(),
    ))
    assert seen["symbols"] == [value.signal.symbol] and seen["context"] is not None
    assert seen["kwargs"]["require_complete"] is True
    assert seen["kwargs"]["sizing_context"]["tp1_fraction"] == "0.70"
    assert recorded == [value]                                                    # gönderim kapalı -> yalnız kuru kayıt
    assert kais.active() is None                                                  # bağlam döngü bitince kapanır


def test_margin_mode_percents_match_live():
    assert kais.MARGIN_MODE_PERCENTS == live_original.margin_mode_percents()


def test_demo_policy_follows_user_choices_like_live():
    fixed = strategy.fixed_profile()["execution_policy"]
    snapshot = {"wallet_balance": 1000.0}
    base = kais.execution_policy(snapshot, fixed)
    chosen = kais.execution_policy(snapshot, fixed, {"twin_risk_percent": 2.0, "twin_daily_percent": 10.0, "twin_margin_mode": "orta"})
    assert (base["max_loss_per_trade"], base["daily_loss_limit"], base["max_margin_per_trade"]) == (5.0, 50.0, 300.0)
    assert (chosen["max_loss_per_trade"], chosen["daily_loss_limit"], chosen["max_margin_per_trade"]) == (20.0, 100.0, min(500.0, system_ceilings()["max_margin_per_trade_usdt"]))
    assert kais.choices({"twin_risk_percent": "x", "twin_margin_mode": "yok"}) == (0.5, 5.0, "guvenli")
