"""Opt-in Demo execution; immutable exits survive feature-flag changes.

The decision adapter and fixed policy are unchanged. Exchange fills, funding
and intrabar ordering are venue facts, not next-open/STOP_FIRST guarantees.
Neither flag changes legacy Demo defaults or authorizes an owner/session.
"""

from __future__ import annotations

import asyncio
import copy
import hashlib
import json
import logging
import math
import os
import pickle
from datetime import datetime, timezone
from decimal import Decimal, InvalidOperation
from typing import Any, Awaitable, Callable, NoReturn, Protocol

from fastapi import HTTPException

from . import binance_demo as demo
from . import demo_background
from . import demo_kais_long as kais_like
from .maintenance import is_maintenance_rejection
from .kais_shadow_score import shadow_score
from .strategies import original_v2_demo as strategy
from .strategies import original_v2_pullback as pullback
from .strategies.contracts import StrategyInput, StrategyResult

SEND_FLAG = "PROTREBOT_BINANCE_DEMO_KAIS_ORIGINAL_V2_SEND_ORDERS"
EXIT_ID = "original-v2-tp60-tp3-fixed-stop-v1"
MODEL_VERSION = "original-v2-demo-execution-v1"
IDENTITY_FIELDS = (
    "strategy_id", "source_profile_id", "profile_hash", "execution_policy_id",
    "decision_time", "signal_timestamp", "plan_id", "model_version",
)
logger = logging.getLogger(__name__)


# Strateji kararı yalnız mum verisine ve sunucu ayarlarına bağlıdır; üyeye özgü hiçbir şey okumaz.
# Aynı coin + aynı mum + aynı veri için hesap bir kez yapılır, diğer üyeler kopyasını alır.
# Anahtar verinin özetini de içerdiği için farklı veri gören motor asla başkasının sonucunu almaz.
_STRATEGY_CACHE: dict[tuple[Any, ...], tuple[int, Any]] = {}
_STRATEGY_CACHE_LIMIT = 4000
STRATEGY_CACHE_STATS = {"hits": 0, "misses": 0}


def _frames_digest(frames: dict[str, Any]) -> str:
    payload = json.dumps(
        {interval: frames[interval] for interval in sorted(frames)}, sort_keys=True, default=str, separators=(",", ":"),
    )
    return hashlib.blake2b(payload.encode("utf-8"), digest_size=16).hexdigest()


def shared_strategy_result(
    kind: str, signal_interval: str, symbol: str, at: int, frames: dict[str, Any], allowed: Any,
    compute: Callable[[], Any],
) -> Any:
    from .execution_core import MIN_CONFIDENCE_ENV, MTF_ALLOW_EITHER_TIMEFRAME_ENV

    # Sonucu etkileyen her girdi anahtardadır: model türü, sinyal dilimi, coin, karar anı, evren geçerliliği,
    # sunucu ayarları (PROTREBOT_MIN_CONFIDENCE, KAIS2 kapısı, MTF esnekliği) ve mum verisinin özeti.
    # Hesap verisi (bakiye, pozisyon, emir) bu adımda hiç kullanılmaz; üye kapıları (account_gates) sonra, üye başına çalışır.
    key = (
        kind, signal_interval, symbol, int(at), allowed,
        # Ayarların ham metni: yorumlanmış değerden daha ince ayrım yapar ve hiçbir zaman hata fırlatmaz
        # (geçersiz ayar, eskisi gibi yalnız onu okuyan strateji adımında hata verir).
        tuple(os.getenv(name) for name in (MIN_CONFIDENCE_ENV, strategy.KAIS2_GATE_FLAG, MTF_ALLOW_EITHER_TIMEFRAME_ENV)),
        _frames_digest(frames),
    )
    cached = _STRATEGY_CACHE.get(key)
    if cached is not None:
        STRATEGY_CACHE_STATS["hits"] += 1
        return _thaw(cached[1])
    STRATEGY_CACHE_STATS["misses"] += 1
    result = compute()  # hata önbelleğe girmez; çağırana aynen yükselir
    if len(_STRATEGY_CACHE) >= 500:  # bir saatten eski mumların sonuçları artık kimseye lazım değil
        for name in [name for name, (stamp, _) in _STRATEGY_CACHE.items() if stamp < int(at) - 3600]:
            _STRATEGY_CACHE.pop(name, None)
        if len(_STRATEGY_CACHE) >= _STRATEGY_CACHE_LIMIT:
            _STRATEGY_CACHE.clear()
    _STRATEGY_CACHE[key] = (int(at), _freeze(result))
    return result


def _freeze(result: Any) -> tuple[str, Any]:
    """Önbellekteki kopya: değiştirilemez bayt dizisi (kimse yerinde bozamaz). Serileşmezse derin kopya."""
    try:
        return "pickle", pickle.dumps(result, protocol=pickle.HIGHEST_PROTOCOL)
    except Exception:
        return "copy", copy.deepcopy(result)


def _thaw(frozen: tuple[str, Any]) -> Any:
    kind, payload = frozen
    return pickle.loads(payload) if kind == "pickle" else copy.deepcopy(payload)  # her üyeye bağımsız yeni nesne


class OriginalMarketClient(Protocol):
    async def public_get(self, path: str, params: dict[str, Any] | None = None) -> Any: ...


def fail(reason: str) -> NoReturn:
    logger.error("ORIGINAL_DEMO_EXECUTION_REJECTED code=%s", reason)
    raise demo.BinanceDemoError(reason, http_status=409)


def send_orders_enabled() -> bool:
    value = os.getenv(SEND_FLAG, "false").strip().lower()
    if value in {"false", "0", "no", "off"}:
        return False
    if value in {"true", "1", "yes", "on"}:
        return True
    fail("INVALID_ORIGINAL_SEND_FLAG")


def validate_result(result: StrategyResult) -> None:
    if result.signal.provenance.strategy_id != strategy.STRATEGY_ID:
        fail("UNKNOWN_DEMO_STRATEGY_ID")
    strategy.decision_record(result)
    if result.signal.exit_policy_id != EXIT_ID:
        fail("ORIGINAL_EXIT_ID_MISMATCH")
    like_live = kais_like.active()
    if like_live is not None:
        # Demo Kais Long (bayrak açık, yalnız bu bağlamda): canlıdaki gibi günlük coin listesi geçerlidir.
        if result.signal.symbol not in like_live["symbols"]:
            fail("SYMBOL_OUTSIDE_LIVE_UNIVERSE")
        return
    if result.signal.symbol not in strategy.fixed_profile()["execution_policy"]["allowed_symbols"]:
        fail("SYMBOL_OUTSIDE_FIXED_UNIVERSE")


def validate_live_result(result: StrategyResult, allowed_symbols: list[str]) -> None:
    if result.signal.provenance.strategy_id != strategy.STRATEGY_ID:
        fail("UNKNOWN_DEMO_STRATEGY_ID")
    strategy.decision_record(result)
    if result.signal.exit_policy_id != EXIT_ID:
        fail("ORIGINAL_EXIT_ID_MISMATCH")
    if result.signal.symbol not in allowed_symbols:
        fail("SYMBOL_OUTSIDE_LIVE_UNIVERSE")


def identity(result: StrategyResult, plan_id: str) -> dict[str, Any]:
    validate_result(result)
    return _identity(result, plan_id)


def live_identity(result: StrategyResult, plan_id: str, allowed_symbols: list[str]) -> dict[str, Any]:
    validate_live_result(result, allowed_symbols)
    return _identity(result, plan_id)


def _identity(result: StrategyResult, plan_id: str) -> dict[str, Any]:
    profile = strategy.fixed_profile()
    return {
        "strategy_id": strategy.STRATEGY_ID,
        "source_profile_id": profile["source_profile_id"],
        "profile_hash": profile["source_profile_sha256"],
        "execution_policy_id": EXIT_ID,
        "decision_time": result.signal.decision_time,
        "signal_timestamp": result.signal.signal_open_time,
        "plan_id": plan_id,
        "model_version": MODEL_VERSION,
    }


def original_plan(plan: dict[str, Any]) -> bool:
    if plan.get("strategy_id") is None:
        return False
    if plan.get("strategy_id") != strategy.STRATEGY_ID:
        fail("UNKNOWN_DEMO_STRATEGY_ID")
    profile = strategy.fixed_profile()
    if (
        plan.get("source_profile_id") != profile["source_profile_id"]
        or plan.get("profile_hash") != profile["source_profile_sha256"]
        or plan.get("execution_policy_id") != EXIT_ID
        or plan.get("model_version") != MODEL_VERSION
        or not plan.get("plan_id")
        or plan.get("plan_id") != plan.get("id")
        or type(plan.get("decision_time")) is not int
        or type(plan.get("signal_timestamp")) is not int
    ):
        fail("ORIGINAL_PLAN_IDENTITY_INVALID")
    if plan.get("stop_loss") != plan.get("initial_stop_loss"):
        fail("ORIGINAL_INITIAL_STOP_CHANGED")
    return True


def tp1_quantity(plan: dict[str, Any], quantity: Decimal, mark_entry: Decimal) -> Decimal:
    if not original_plan(plan):
        fail("ORIGINAL_PLAN_REQUIRED")
    if plan.get("tp1_fill_confirmed") is True:
        return Decimal(0)
    initial = Decimal(str(plan.get("initial_quantity") or quantity))
    # Planın kendi TP1 oranı (Demo Kais Long: 0.70); alan yoksa eski %60 kalır.
    fraction = Decimal(str(plan["tp1_fraction"])) if plan.get("tp1_fraction") is not None else Decimal("0.60")
    if not fraction.is_finite() or not Decimal(0) < fraction < Decimal(1):
        fail("ORIGINAL_TP1_FRACTION_INVALID")
    partial = demo.floor_step(initial * fraction, Decimal(str(plan["step"])))
    allocation = partial if (
        partial >= Decimal(str(plan["min_qty"]))
        and partial * mark_entry >= Decimal(str(plan["min_notional"]))
    ) else Decimal(0)
    remaining = max(Decimal(0), allocation - Decimal(str(plan.get("tp1_filled_quantity") or 0)))
    return min(quantity, remaining)


async def build_spec(client: demo.BinanceDemoClient, result: StrategyResult) -> dict[str, Any]:
    validate_result(result)
    like_live = kais_like.active()
    if like_live is not None:
        return await _build_spec_like_live(client, result, like_live)
    return await _build_spec(client, result)


async def _build_spec_like_live(client: demo.BinanceDemoClient, result: StrategyResult, context: dict[str, Any]) -> dict[str, Any]:
    """Demo Kais Long: fiyat seviyeleri doğrulanır, miktar/risk canlıdaki kuralla bakiyeden hesaplanır (TP1 %80, 70/30)."""
    spec = await _build_spec(client, result, enforce_minimum=False, profile_sized=False)
    snapshot = await demo.account_snapshot(client)
    policy = kais_like.execution_policy(snapshot, strategy.fixed_profile()["execution_policy"], context["state"].get("auto"))
    rules = await demo.symbol_rules(client, spec["symbol"])
    open_margin, open_risk = kais_like.open_plan_totals(context["demo_state"])
    realized = session_realized_pnl(context["state"], float(daily_metrics(context["state"], context["demo_state"])["realized_pnl"]))
    return kais_like.size_spec(
        spec, policy=policy, rules=rules, open_margin=open_margin, open_risk=open_risk,
        realized_pnl=realized, minimum_parts=minimum_order_parts,
    )


async def build_live_spec(
    client: demo.BinanceDemoClient,
    result: StrategyResult,
    allowed_symbols: list[str],
) -> dict[str, Any]:
    validate_live_result(result, allowed_symbols)
    return await _build_spec(client, result, enforce_minimum=False, profile_sized=False)


async def _build_spec(
    client: demo.BinanceDemoClient,
    result: StrategyResult,
    *,
    enforce_minimum: bool = True,
    profile_sized: bool = True,
) -> dict[str, Any]:
    """`profile_sized=False` (canlı Original V2): fiyat seviyelerini doğrular, miktarı/riski/marjini HESAPLAMAZ.
    Canlı katman bunları güncel bakiye ve seçilen risk yüzdesinden dinamik hesaplar; sabit profil USDT sınırları uygulanmaz."""
    if not result.signal.strategy_eligible:
        fail("CANONICAL_ENTRY_NOT_ELIGIBLE")
    signal = result.legacy["analysis"]
    if profile_sized:
        risk = strategy.risk_preview(signal["entry"], signal["stop_loss"], enabled=True)
        if risk["margin_usdt"] < 5:
            fail("minimum_margin")
    else:
        from .strategies.original_gap_risk import PROFILE as _profile
        if not _profile.accepts(float(signal["entry"]), float(signal["stop_loss"])):
            fail("profile_cap")
    symbol = result.signal.symbol
    price = await demo.ticker_price(client, symbol)
    rules = await demo.symbol_rules(client, symbol)
    entry = demo.round_tick(price, rules["tick"])
    stop = demo.round_tick(Decimal(str(signal["stop_loss"])), rules["tick"])
    targets = [demo.round_tick(Decimal(str(signal[key])), rules["tick"]) for key in ("tp1", "tp2", "tp3")]
    demo.validate_levels(signal["direction"], entry, stop, targets)
    if not profile_sized:
        return {
            "symbol": symbol, "direction": signal["direction"],
            "side": "BUY" if signal["direction"] == "LONG" else "SELL",
            "close_side": "SELL" if signal["direction"] == "LONG" else "BUY",
            "order_type": "MARKET", "margin_usdt": 0.0, "leverage": 3,
            "notional_usdt": 0.0, "quantity": "0",
            "current_price": float(price),
            "entry_price": demo.decimal_text(entry), "stop_loss": demo.decimal_text(stop),
            "targets": [demo.decimal_text(value) for value in targets],
            "step": rules["step"], "min_qty": rules["min_qty"], "min_notional": rules["min_notional"],
            "risk_per_trade": 0.0, "risk_adjusted": False,
        }
    from .strategies.original_gap_risk import PROFILE
    from .strategies.original_offline_risk import OfflineRiskError

    try:
        rounded_risk = PROFILE.size(float(entry), float(stop), margin_limit=risk["margin_usdt"])
    except OfflineRiskError as exc:
        fail(exc.reason)
    quantity = demo.floor_step(Decimal(str(rounded_risk["notional_usdt"])) / entry, rules["step"])
    if enforce_minimum and (quantity < rules["min_qty"] or quantity * entry < rules["min_notional"]):
        fail("min_notional")
    if quantity > rules["max_qty"]:
        fail("native_spec_rejected")
    policy = strategy.fixed_profile()["execution_policy"]
    movement = abs(float((targets[0] - entry) / entry))
    notional = float(quantity * entry)
    costs = notional * (policy["fee_bps_per_side"] + policy["slippage_bps_per_side"]) * 2 / 10_000
    if notional * movement - costs < policy["minimum_net_reward_usdt"]:
        fail("cost_filter")
    return {
        "symbol": symbol, "direction": signal["direction"],
        "side": "BUY" if signal["direction"] == "LONG" else "SELL",
        "close_side": "SELL" if signal["direction"] == "LONG" else "BUY",
        "order_type": "MARKET", "margin_usdt": rounded_risk["margin_usdt"], "leverage": 3,
        "notional_usdt": notional, "quantity": demo.decimal_text(quantity),
        "current_price": float(price),
        "entry_price": demo.decimal_text(entry), "stop_loss": demo.decimal_text(stop),
        "targets": [demo.decimal_text(value) for value in targets],
        "step": rules["step"], "min_qty": rules["min_qty"], "min_notional": rules["min_notional"],
        "risk_per_trade": rounded_risk["estimated_stop_loss_usdt"], "risk_adjusted": False,
    }


def minimum_order_parts(
    quantity: Decimal,
    entry: Decimal,
    step: Decimal,
    min_qty: Decimal,
    min_notional: Decimal,
    tp1_fraction: Decimal = Decimal("0.60"),
) -> dict[str, Any]:
    # Demo ve eski çağıranlar %60 kalır; yalnız canlı Original V2 kendi oranını açıkça verir.
    tp1_quantity = demo.floor_step(quantity * tp1_fraction, step)
    remaining_quantity = quantity - tp1_quantity
    values = {
        "total_quantity": quantity,
        "total_notional_usdt": quantity * entry,
        "tp1_quantity": tp1_quantity,
        "tp1_notional_usdt": tp1_quantity * entry,
        "remaining_quantity": remaining_quantity,
        "remaining_notional_usdt": remaining_quantity * entry,
        "min_qty": min_qty,
        "min_notional_usdt": min_notional,
    }
    passes = all(
        part_quantity >= min_qty and part_notional >= min_notional
        for part_quantity, part_notional in (
            (quantity, values["total_notional_usdt"]),
            (tp1_quantity, values["tp1_notional_usdt"]),
            (remaining_quantity, values["remaining_notional_usdt"]),
        )
    )
    return {key: demo.decimal_text(value) for key, value in values.items()} | {"passes": passes}


def live_minimum_order_assessment(
    signal: dict[str, Any],
    symbol_info: dict[str, Any],
    sizing_context: dict[str, Any],
) -> dict[str, Any]:
    filters = {
        item.get("filterType"): item
        for item in symbol_info.get("filters", [])
        if isinstance(item, dict)
    }
    market_lot = filters.get("MARKET_LOT_SIZE") or filters.get("LOT_SIZE")
    lot = filters.get("LOT_SIZE") or market_lot
    notional_filter = filters.get("MIN_NOTIONAL") or filters.get("NOTIONAL")
    if not isinstance(lot, dict) or not isinstance(market_lot, dict) or notional_filter is None:
        fail("INVALID_ORIGINAL_SYMBOL_RULES")
    try:
        entry = Decimal(str(signal["entry"]))
        stop = Decimal(str(signal["stop_loss"]))
        base_step = Decimal(str(lot["stepSize"]))
        step = Decimal(str(market_lot["stepSize"]))
        min_qty = Decimal(str(market_lot.get("minQty", lot.get("minQty", "0"))))
        min_notional = Decimal(str(notional_filter.get("notional", "0")))
        budget = Decimal(str(sizing_context["max_loss_per_trade"]))
        max_margin = Decimal(str(sizing_context["max_margin_per_trade"]))
        fee_bps = Decimal(str(sizing_context["fee_bps_per_side"]))
        slippage_bps = Decimal(str(sizing_context["slippage_bps_per_side"]))
        if (
            not all(value.is_finite() for value in (
                entry, stop, base_step, step, min_qty, min_notional,
                budget, max_margin, fee_bps, slippage_bps,
            ))
            or entry <= 0 or stop <= 0 or base_step <= 0 or step <= 0
            or min_qty < 0 or min_notional < 0 or budget <= 0 or max_margin <= 0
            or fee_bps < 0 or slippage_bps < 0
        ):
            fail("INVALID_ORIGINAL_SYMBOL_RULES")
    except (KeyError, TypeError, ValueError, InvalidOperation):
        fail("INVALID_ORIGINAL_SYMBOL_RULES")

    from .strategies.original_gap_risk import PROFILE
    if not PROFILE.accepts(float(entry), float(stop)):
        fail("profile_cap")
    cost_per_unit = entry * (fee_bps + slippage_bps) * 2 / 10000
    try:
        # Canlı Original V2 70/30 böler; bu yüzden TP1 oranını ve miktar adım katını bağlamdan okur (varsayılan 60/40).
        tp1_fraction = Decimal(str(sizing_context.get("tp1_fraction", "0.60")))
        split_steps = int(sizing_context.get("split_steps", 5))
        if not tp1_fraction.is_finite() or not Decimal("0") < tp1_fraction < Decimal("1") or split_steps < 1:
            fail("INVALID_ORIGINAL_SYMBOL_RULES")
    except (TypeError, ValueError, InvalidOperation):
        fail("INVALID_ORIGINAL_SYMBOL_RULES")
    quantity = demo.floor_step(
        min(budget / (abs(entry - stop) + cost_per_unit), max_margin * 3 / entry),
        step * split_steps,
    )
    parts = minimum_order_parts(quantity, entry, step, min_qty, min_notional, tp1_fraction)
    return {**parts, "reason": (
        f"Toplam {parts['total_notional_usdt']} USDT ({parts['total_quantity']}); "
        f"TP1 %{int(tp1_fraction * 100)} {parts['tp1_notional_usdt']} USDT ({parts['tp1_quantity']}); "
        f"kalan {parts['remaining_notional_usdt']} USDT ({parts['remaining_quantity']}); "
        f"Binance minimumu {parts['min_notional_usdt']} USDT ve {parts['min_qty']} miktar."
    )}


def expected_leverage(state: dict[str, Any]) -> int:
    return kais_like.leverage_choice(state.get("auto")) if kais_like.active() is not None else 3


def session_realized_pnl(state: dict[str, Any], today_pnl: float) -> float:
    """Oturum UTC gece yarısını geçtiyse kayıp limiti oturumun toplamına da uygulanır (yalnız sıkılaştırır)."""
    auto = state.get("auto") or {}
    until, hours = float(auto.get("twin_session_until") or 0), int(auto.get("twin_session_hours") or 0)
    now = datetime.now(timezone.utc)
    if not hours or until <= now.timestamp():
        return today_pnl
    start = datetime.fromtimestamp(until - hours * 3600, timezone.utc)
    if start.date() == now.date():
        return today_pnl
    session = sum(
        float(row["realized_pnl"]) for row in state.get("journal", [])
        if row.get("strategy_id") == strategy.STRATEGY_ID and row.get("kind") == "FILL"
        and row.get("verified_realized") and str(row.get("created_at", "")) >= start.isoformat()
    )
    return min(today_pnl, session)


def daily_metrics(state: dict[str, Any], demo_state: dict[str, Any]) -> dict[str, Any]:
    day = datetime.now(timezone.utc).date().isoformat()
    plans = [
        plan for plan in demo_state.get("plans", {}).values()
        if plan.get("strategy_id") == strategy.STRATEGY_ID and original_plan(plan)
    ]
    fills = [
        row for row in state.get("journal", [])
        if row.get("strategy_id") == strategy.STRATEGY_ID
        and row.get("kind") == "FILL" and row.get("verified_realized")
        and str(row.get("created_at", "")).startswith(day)
    ]
    closed = sorted(
        (plan for plan in plans if str(plan.get("closed_at", "")).startswith(day)),
        key=lambda plan: str(plan["closed_at"]), reverse=True,
    )
    losses = 0
    for plan in closed:
        if float(plan.get("verified_net_pnl", 0)) >= 0:
            break
        losses += 1
    return {
        "entries": sum(str(plan.get("created_at", "")).startswith(day) for plan in plans),
        "realized_pnl": sum(float(row["realized_pnl"]) for row in fills),
        "consecutive_losses": losses,
        "unverified_closures": sum(not plan.get("original_closure_verified") for plan in closed),
    }


def validate_gates(
    result: StrategyResult, snapshot: dict[str, Any], state: dict[str, Any],
    demo_state: dict[str, Any], notional: float = 0, *, margin_usdt: float = 0,
) -> None:
    if kais_like.active() is not None:
        reasons = kais_like.gate_reasons(
            snapshot, demo_state, margin_usdt=margin_usdt, kill_switch=bool(state.get("risk", {}).get("kill_switch")),
        )
        if reasons:
            fail(",".join(reasons))
        return
    gates = strategy.account_gates(
        result, snapshot=snapshot, daily=daily_metrics(state, demo_state),
        active_plans=list(demo_state.get("plans", {}).values()),
        candidate_notional_usdt=notional, enabled=True,
    )
    reasons = [row["key"] for row in gates["gates"] if not row["passed"]]
    if state.get("risk", {}).get("kill_switch"):
        reasons.append("kill_switch")
    try:
        balance = float(snapshot["available_balance"])
    except (KeyError, TypeError, ValueError):
        fail("available_balance_unknown")
    if not math.isfinite(balance) or balance < margin_usdt:
        reasons.append("available_balance")
    pending = sum(not bool(row.get("reduce_only")) for row in snapshot.get("open_orders", []))
    if len(snapshot.get("positions", [])) + pending >= 5:
        reasons.append("positions")
    if reasons:
        fail(",".join(reasons))


def record_dry_run(
    result: StrategyResult, demo_state: dict[str, Any], state: dict[str, Any],
) -> dict[str, Any]:
    from .v21_demo import persist_state, record_event

    validate_result(result)
    key = f"{result.signal.symbol}:{result.signal.decision_time}"
    runs = state.setdefault("original_v2", {}).setdefault("dry_run_plans", {})
    if key in runs:
        return {"ok": True, "dry_run": True, "plan": runs[key], "order": None}
    plan_id = demo.new_client_id("DRY")
    record = strategy.decision_record(result)
    plan = {
        **record, **identity(result, plan_id), "id": plan_id,
        "status": "DRY_RUN", "user_id": demo_state.get("_user_id"),
        "order_authorized": False, "execution_connected": False,
        "quantity": None, "created_at": demo.utc_now(),
    }
    runs[key] = plan
    while len(runs) > 512:
        del runs[next(iter(runs))]
    record_event(
        state, "ORIGINAL_DRY_RUN", "Original decision only; no order sent.",
        symbol=result.signal.symbol, event_id=f"original-dry-{key}",
        source="ORIGINAL_V2", plan=plan,
    )
    persist_state(state)
    return {"ok": True, "dry_run": True, "plan": plan, "order": None}


def status_payload(state: dict[str, Any]) -> dict[str, Any]:
    profile = strategy.fixed_profile()
    return {
        "strategy_id": strategy.STRATEGY_ID,
        "flags": {"enabled": strategy.feature_enabled(), "send_orders": send_orders_enabled()},
        "selected_strategy_id": state["auto"].get("strategy_id"),
        "profile_hash": profile["source_profile_sha256"],
        "policy_hash": strategy.EXECUTION_POLICY_SHA256,
        "policy": profile["execution_policy"],
        "offline_risk": profile["offline_risk"],
        "dry_run_plans": list(state.get("original_v2", {}).get("dry_run_plans", {}).values())[-8:],
    }


async def dry_run_cycle(
    application: Any, *, request: Any, demo_state: dict[str, Any], state: dict[str, Any],
) -> dict[str, Any]:
    from . import v21_demo as control
    from .maintenance import guard_new_entry

    guard_new_entry(getattr(application.state, "maintenance", None))
    demo._validate_execution_context(request, demo_state, state)
    if not demo._request_user_id(request):
        raise HTTPException(401, "A verified owner session is required for Original dry-run.")
    if not demo.armed(demo_state):
        raise HTTPException(423, "Önce DEMO emir kilidini açın.")
    if state["auto"].get("enabled") or state["auto"].get("busy"):
        raise HTTPException(409, "Dry-run için önce otomasyonu durdurun.")
    demo.bind_demo_grant(request, demo_state)
    demo.bind_demo_grant(request, state)
    at = int(datetime.now(timezone.utc).timestamp()) // 900 * 900
    async with demo_state["lock"]:
        if state["auto"].get("enabled") or state["auto"].get("busy"):
            raise HTTPException(409, "Dry-run için önce otomasyonu durdurun.")
        runs = state.get("original_v2", {}).get("dry_run_plans", {})
        symbols = strategy.fixed_profile()["execution_policy"]["allowed_symbols"]
        existing = [runs.get(f"{symbol}:{at}") for symbol in symbols]
        if all(plan is not None for plan in existing):
            return {
                "ok": True, "dry_run": True, "order": None, "orders_sent": 0,
                "decision_time": at, "plans": existing,
            }
        # This path never calls the entry executor, even with both flags on.
        client = control.market_client_for(application)
        occupied = {
            plan["symbol"] for plan in demo_state.get("plans", {}).values()
            if plan.get("position_status") != "CLOSED"
        }
        _eligible, results = await candidates(client, at, occupied)
        if state["auto"].get("enabled") or state["auto"].get("busy"):
            raise HTTPException(409, "Dry-run sırasında otomasyon açıldı; önce durdurun.")
        plans = [record_dry_run(result, demo_state, state)["plan"] for result in results.values()]
    return {
        "ok": True, "dry_run": True, "order": None, "orders_sent": 0,
        "decision_time": at, "plans": plans,
    }


def match_plan(demo_state: dict[str, Any], order: dict[str, Any]) -> dict[str, Any] | None:
    order_id = str(order.get("i") or order.get("ai") or order.get("actualOrderId") or "")
    client_id = str(order.get("c") or order.get("ac") or order.get("actualClientAlgoId") or "")
    algo_id = str(order.get("aid") or order.get("algoId") or "")
    algo_client_id = str(order.get("ca") or order.get("clientAlgoId") or "")
    matches = []
    for plan in demo_state.get("plans", {}).values():
        if plan.get("strategy_id") != strategy.STRATEGY_ID:
            continue
        if not original_plan(plan):
            continue
        ids = [plan.get("entry_order_id")] + [plan.get(f"{kind}_actual_order_id") for kind in ("stop", "tp1", "tp3")]
        clients = [plan.get("entry_client_order_id")] + [plan.get(f"{kind}_actual_client_order_id") for kind in ("stop", "tp1", "tp3")]
        algo_ids = [plan.get(f"{kind}_algo_id") for kind in ("stop", "tp1", "tp3")]
        algo_clients = [plan.get(f"{kind}_client_id") for kind in ("stop", "tp1", "tp3")]
        if (
            order_id and order_id in {str(value) for value in ids if value}
            or client_id and client_id in {str(value) for value in clients if value}
            or algo_id and algo_id in {str(value) for value in algo_ids if value}
            or algo_client_id and algo_client_id in {str(value) for value in algo_clients if value}
        ):
            if str(order.get("s") or order.get("symbol") or "") != plan["symbol"]:
                fail("ORIGINAL_FILL_SYMBOL_MISMATCH")
            matches.append(plan)
    if len(matches) > 1:
        fail("ORIGINAL_FILL_IDENTITY_AMBIGUOUS")
    return matches[0] if matches else None


def observe_fill(plan: dict[str, Any], order: dict[str, Any]) -> float:
    original_plan(plan)
    if any(key not in order for key in ("i", "t", "l", "z", "rp", "n", "R")):
        fail("ORIGINAL_FILL_FIELDS_MISSING")
    if type(order["R"]) is not bool:
        fail("ORIGINAL_REDUCE_ONLY_INVALID")
    if order.get("N") not in {None, "", "USDT"}:
        fail("ORIGINAL_COMMISSION_ASSET_UNVERIFIED")
    trade_id = str(order.get("t") or "")
    if not trade_id or trade_id == "-1":
        fail("ORIGINAL_TRADE_ID_MISSING")
    seen = plan.setdefault("original_trade_ids", [])
    key = f"{order.get('i')}:{trade_id}"
    if key in seen:
        fail("ORIGINAL_DUPLICATE_FILL")
    try:
        net = Decimal(str(order["rp"])) - Decimal(str(order["n"]))
        filled = Decimal(str(order["l"]))
        cumulative = Decimal(str(order["z"]))
        previous = Decimal(str(plan["remaining_quantity"]))
    except (InvalidOperation, TypeError, ValueError):
        fail("ORIGINAL_FILL_VALUES_INVALID")
    if (
        not all(value.is_finite() for value in (net, filled, cumulative, previous))
        or filled <= 0 or cumulative < filled or previous < 0
    ):
        fail("ORIGINAL_FILL_VALUES_INVALID")
    if order["R"] and filled > previous:
        fail("ORIGINAL_FILL_EXCEEDS_REMAINING")
    seen.append(key)
    plan["verified_net_pnl"] = str(Decimal(str(plan.get("verified_net_pnl") or 0)) + net)
    if bool(order.get("R")):
        remaining = previous - filled
        plan["remaining_quantity"] = demo.decimal_text(remaining)
        if str(order.get("i")) == str(plan.get("tp1_actual_order_id") or ""):
            plan["tp1_filled_quantity"] = str(Decimal(str(plan.get("tp1_filled_quantity") or 0)) + filled)
            plan["tp1_fill_confirmed"] = cumulative >= Decimal(str(plan["tp1_quantity"]))
            plan["tp1_status"] = "FILLED" if plan["tp1_fill_confirmed"] else "PARTIALLY_FILLED"
        if remaining == 0:
            plan.update({
                "closed_at": demo.utc_now(), "position_status": "CLOSED", "status": "KAPANDI",
                "original_closure_verified": True,
            })
    return float(net)


async def candidates(
    client: OriginalMarketClient, at: int, occupied: set[str],
    *, require_complete: bool = False,
) -> tuple[list[tuple[dict[str, Any], StrategyResult]], dict[str, StrategyResult]]:
    symbols = sorted(strategy.fixed_profile()["execution_policy"]["allowed_symbols"])
    return await _candidates(client, at, occupied, symbols, require_complete=require_complete)


async def live_candidates(
    client: OriginalMarketClient,
    at: int,
    occupied: set[str],
    allowed_symbols: list[str],
    *,
    require_complete: bool = False,
    diagnostics: dict[str, Any] | None = None,
    sizing_context: dict[str, Any] | None = None,
    kline_fetch: Callable[[str, str, int], Awaitable[Any]] | None = None,
) -> tuple[list[tuple[dict[str, Any], StrategyResult]], dict[str, StrategyResult]]:
    if (
        not 1 <= len(allowed_symbols) <= 100
        or any(not isinstance(symbol, str) or not symbol.isascii() or not symbol.isalnum() or not symbol.isupper() or not symbol.endswith("USDT")
               for symbol in allowed_symbols)
        or len(set(allowed_symbols)) != len(allowed_symbols)
    ):
        fail("INVALID_LIVE_SYMBOL_UNIVERSE")
    return await _candidates(
        client, at, occupied, allowed_symbols, require_complete=require_complete,
        live_universe=True, diagnostics=diagnostics, sizing_context=sizing_context,
        kline_fetch=kline_fetch,
    )


async def _candidates(
    client: OriginalMarketClient,
    at: int,
    occupied: set[str],
    symbols: list[str],
    *,
    require_complete: bool = False,
    live_universe: bool = False,
    diagnostics: dict[str, Any] | None = None,
    sizing_context: dict[str, Any] | None = None,
    kline_fetch: Callable[[str, str, int], Awaitable[Any]] | None = None,
) -> tuple[list[tuple[dict[str, Any], StrategyResult]], dict[str, StrategyResult]]:
    from .backtest_data import normalize_candles
    from .v25_execution import rank_market_tickers

    rejection_keys = (
        "data_missing", "invalid_market_data", "market_volume", "market_move",
        "market_filter", "market_shortlist", "signal_conditions", "confidence_low",
        "spread_wide", "stop_too_wide", "minimum_margin", "minimum_trade_size", "position_limit",
        "daily_limit", "risk_or_account_limit",
    )
    assessments: list[dict[str, Any]] = []
    if diagnostics is not None:
        diagnostics.clear()
        diagnostics.update({
            "scanned_symbol_count": len(symbols),
            "data_complete_count": 0,
            "candidate_count": 0,
            "rejection_counts": {key: 0 for key in rejection_keys},
            "near_misses": [],
            "failure": None,
        })

    def reject(
        symbol: str,
        category: str,
        reason: str,
        *,
        progress: int,
        confidence: Any = None,
        confidence_threshold: Any = None,
        failed_checks: list[str] | None = None,
        market_volume: Any = None,
        market_move: Any = None,
        stop_percent: Any = None,
        size_metrics: dict[str, Any] | None = None,
    ) -> None:
        if diagnostics is None:
            return
        counts = diagnostics["rejection_counts"]
        counts[category] = counts.get(category, 0) + 1
        for check_key in failed_checks or []:
            # Hangi sinyal kapısının kaç coini elediği (yalnızca kayıt; karara etkisi yok).
            if check_key in ("direction", "confidence", "trap", "breakout", "mtf", "short_filter",
                             "momentum_15m", "kais2_long_only", "kais2_confidence", *pullback.CHECK_KEYS):
                check_counts = diagnostics.setdefault("check_failure_counts", {})
                check_counts[check_key] = check_counts.get(check_key, 0) + 1
        assessments.append({
            "symbol": symbol,
            "reason_code": category,
            "reason": reason,
            "confidence": confidence,
            "confidence_threshold": confidence_threshold,
            "failed_checks": failed_checks or [],
            "market_volume_usdt": market_volume,
            "market_move_percent": market_move,
            "stop_percent": stop_percent,
            "progress": progress,
            **(size_metrics or {}),
        })

    def fail_scan(code: str, *, symbol: str, interval: str, category: str) -> None:
        if diagnostics is None:
            return
        counts = diagnostics["rejection_counts"]
        counts[category] = counts.get(category, 0) + 1
        diagnostics["failure"] = {
            "stage": "market_data",
            "reason_code": code,
            "symbol": symbol,
            "interval": interval,
        }

    pullback_model = live_universe and pullback.pullback_enabled()  # varsayılan kapalı; geçersiz değer girişi reddeder
    # Yalnız canlı Kais giriş taraması: sinyal dilimi (varsayılan 30 dk). Demo/backtest ve pullback modeli 15 dk'da kalır.
    signal_interval = strategy.live_signal_interval() if live_universe and not pullback_model else "15m"
    fetch_intervals = strategy.LIVE_KLINE_INTERVALS if signal_interval != "15m" else strategy.INTERVALS
    info = await client.public_get("/fapi/v1/exchangeInfo")
    symbol_info_by_symbol = {
        row["symbol"]: row for row in info.get("symbols", [])
        if isinstance(row, dict) and isinstance(row.get("symbol"), str)
    }
    results, tickers, complete = {}, [], set()
    candles_15m: dict[str, Any] = {}
    for symbol in symbols:
        frames, series_by_interval = {}, {}
        incomplete_history = False
        for interval in fetch_intervals:
            try:
                if kline_fetch is None:
                    raw = await client.public_get(
                        "/fapi/v1/klines", {"symbol": symbol, "interval": interval, "limit": strategy.CANDLE_FETCH_LIMIT},
                    )
                else:
                    raw = await kline_fetch(symbol, interval, strategy.CANDLE_FETCH_LIMIT)
            except Exception:
                if diagnostics is not None:
                    diagnostics["failure"] = {
                        "stage": "market_data",
                        "reason_code": "upstream_request_failed",
                        "symbol": symbol,
                        "interval": interval,
                    }
                raise
            if not isinstance(raw, list) or any(not isinstance(row, list) or len(row) < 8 for row in raw):
                fail_scan("invalid_candle_payload", symbol=symbol, interval=interval, category="invalid_market_data")
                fail("INVALID_ORIGINAL_KLINES")
            rows = [
                {
                    "open_time": row[0], "open": row[1], "high": row[2], "low": row[3],
                    "close": row[4], "volume": row[5], "close_time": row[6], "quote_volume": row[7],
                }
                for row in raw
            ]
            try:
                series, _duplicates = normalize_candles(rows, interval)
            except (ValueError, TypeError, KeyError):
                fail_scan("invalid_or_misaligned_candles", symbol=symbol, interval=interval, category="invalid_market_data")
                fail("INVALID_ORIGINAL_KLINES")
            frames[interval] = series.closed(at)
            if live_universe and interval == "15m":
                candles_15m[symbol] = frames[interval]  # yalnız referans (gözlem katmanı için)
            series_by_interval[interval] = series
            if require_complete and (
                _duplicates or len(frames[interval]) != strategy.CANDLE_FETCH_LIMIT - 1 or not series.history_complete(at)
            ):
                code = "duplicate_candles" if _duplicates else (
                    "missing_or_wrong_interval_candles"
                    if len(frames[interval]) != strategy.CANDLE_FETCH_LIMIT - 1 else "candle_gap"
                )
                category = "invalid_market_data" if _duplicates else "data_missing"
                if live_universe and not _duplicates:
                    logger.warning(
                        "ORIGINAL_LIVE_HISTORY_REJECTED symbol=%s interval=%s reason=%s closed_candles=%d",
                        symbol, interval, code, len(frames[interval]),
                    )
                    reject(
                        symbol, "data_missing",
                        f"INCOMPLETE_ORIGINAL_LIVE_HISTORY – {symbol} – {interval}: veri eksik ({code}).",
                        progress=0, failed_checks=[interval],
                    )
                    incomplete_history = True
                    break
                fail_scan(code, symbol=symbol, interval=interval, category=category)
                fail("INCOMPLETE_ORIGINAL_LIVE_HISTORY")
        if incomplete_history:
            continue
        try:
            strategy_frames = (pullback.frames_for_model(frames) if pullback_model else frames) if signal_interval == "15m" else strategy.live_strategy_frames(frames, signal_interval)
            decision = StrategyInput(symbol, at, strategy_frames)
            kind = ("pullback_1h" if pullback.is_1h_model() else "pullback") if pullback_model else "universe" if live_universe else "demo"
            results[symbol] = shared_strategy_result(
                kind, signal_interval, symbol, at, strategy_frames, (isinstance(symbols, list), symbol in symbols),
                lambda decision=decision: (
                    pullback.evaluate_live_pullback(decision, allowed_symbols=symbols, enabled=True) if pullback_model
                    else strategy.evaluate_live_universe(decision, allowed_symbols=symbols, enabled=True, kais2_gate=True)
                    if live_universe else strategy.evaluate(decision, enabled=True)
                ),
            )
        except Exception:
            if diagnostics is not None:
                diagnostics["failure"] = {
                    "stage": "strategy",
                    "reason_code": "decision_evaluation_failed",
                    "symbol": symbol,
                }
            raise
        if all(series.history_complete(at) for series in series_by_interval.values()):
            complete.add(symbol)
        ticker = series_by_interval["15m"].ticker(at, symbol)
        if ticker is not None:
            tickers.append(ticker)
    if live_universe:
        try:  # yalnız raporlama: Kais Long gölge puanı; karara etkisi yok
            for symbol, result in results.items():
                analysis = (result.legacy or {}).get("analysis")
                if isinstance(analysis, dict) and analysis.get("direction") == "LONG" and (analysis.get("confidence") or 0) >= 80:
                    shadow = shadow_score(analysis)
                    if shadow is not None:
                        logger.info(
                            "KAIS_SHADOW_SCORE symbol=%s old=%s old_pass=%s new=%s new_pass=%s penalty=%s ext_atr=%s",
                            symbol, analysis.get("confidence"), (analysis.get("confidence") or 0) >= 86,
                            shadow["score"], shadow["would_pass"], shadow["penalty"], shadow["extension_atr"])
        except Exception:  # noqa: BLE001
            pass
    if live_universe:
        try:  # yalnız raporlama: SHORT filtre kararları ve sayaçları; karara etkisi yok
            for symbol, result in results.items():
                strategy.log_short_filter(symbol, result.legacy)
            short_counts = strategy.short_filter_scan_counts(results)
            if diagnostics is not None:
                diagnostics["short_filter_counts"] = short_counts
            if short_counts["evaluated"]:
                logger.info(
                    "ORIGINAL_V2_SHORT_FILTER_SCAN evaluated=%d accepted=%d rejected=%d support_unavailable=%d "
                    "support_too_close=%d data_unavailable=%d by_reason=%s",
                    short_counts["evaluated"], short_counts["accepted"], short_counts["rejected"],
                    short_counts["support_unavailable"], short_counts["support_too_close"],
                    short_counts["data_unavailable"], short_counts["by_reason"],
                )
        except Exception:  # noqa: BLE001
            pass
    if diagnostics is not None:
        diagnostics["data_complete_count"] = len(complete)
    market_diagnostics: dict[str, Any] = {}
    ranked = rank_market_tickers(
        info, tickers, excluded_symbols=occupied, allowed_symbols=set(symbols),
        min_move_pct=0.0 if pullback_model else None,  # yeni giriş modeli: 24s hareket süzgeci yok; hacim ve spread süzgeçleri aynen
        diagnostics=market_diagnostics if diagnostics is not None else None,
        include_tradfi=live_universe,
    )
    ranked_by_symbol = {candidate["symbol"]: candidate for candidate in ranked}
    ticker_by_symbol = {ticker["symbol"]: ticker for ticker in tickers}
    market_rejections = market_diagnostics.get("rejection_by_symbol", {})
    for symbol, result in results.items():
        if symbol in ranked_by_symbol:
            continue
        ticker = ticker_by_symbol.get(symbol)
        if ticker is None:
            reject(symbol, "data_missing", "15m mumlarından 24 saatlik piyasa verisi üretilemedi.", progress=0)
            continue
        market_reason = market_rejections.get(symbol, "market_filter")
        category = {
            "market_volume": "market_volume",
            "market_move": "market_move",
            "market_shortlist": "market_shortlist",
            "position_limit": "position_limit",
            "invalid_market_data": "invalid_market_data",
        }.get(market_reason, "market_filter")
        reject(
            symbol, category, market_reason, progress=1,
            confidence=result.legacy.get("analysis", {}).get("confidence"),
            market_volume=ticker.get("quoteVolume"),
            market_move=ticker.get("priceChangePercent"),
        )
    eligible = []
    for candidate in ranked:
        result = results[candidate["symbol"]]
        if candidate["symbol"] not in complete:
            logger.warning("ORIGINAL_DEMO_PREFILTER_REJECTED symbol=%s reason=data_gap_history", candidate["symbol"])
            reject(candidate["symbol"], "data_missing", "15m/1h/4h kapalı mum geçmişi eksik.", progress=0)
            continue
        if not result.signal.strategy_eligible:
            failed_checks = [check.key for check in result.signal.quality_checks if not check.passed]
            confidence_check = next((check for check in result.signal.quality_checks if check.key == "confidence"), None)
            confidence = result.legacy.get("analysis", {}).get("confidence")
            category = (
                "confidence_low"
                if confidence_check is not None and not confidence_check.passed
                else "signal_conditions"
            )
            reject(
                candidate["symbol"], category, result.signal.reason or category, progress=2,
                confidence=confidence,
                confidence_threshold=confidence_check.threshold if confidence_check is not None else None,
                failed_checks=failed_checks,
                market_volume=candidate.get("volume"),
                market_move=candidate.get("change"),
            )
            continue
        signal = result.legacy["analysis"]
        confidence_check = next((check for check in result.signal.quality_checks if check.key == "confidence"), None)
        confidence = signal.get("confidence")
        try:
            entry = float(signal["entry"])
            stop = float(signal["stop_loss"])
            stop_percent = abs(entry - stop) / entry * 100 if entry else None
        except (KeyError, TypeError, ValueError, ZeroDivisionError):
            stop_percent = None
        try:
            strategy.risk_preview(signal["entry"], signal["stop_loss"], enabled=True)
        except strategy.DemoDecisionError as exc:
            code = str(exc)
            if code == "profile_cap":
                reject(
                    candidate["symbol"], "stop_too_wide", code, progress=3,
                    confidence=confidence,
                    confidence_threshold=confidence_check.threshold if confidence_check is not None else None,
                    stop_percent=stop_percent,
                )
                logger.warning("ORIGINAL_DEMO_PREFILTER_REJECTED symbol=%s reason=profile_cap", candidate["symbol"])
                continue
            if "margin" in code.lower():
                reject(candidate["symbol"], "minimum_margin", code, progress=3,
                       confidence=confidence, stop_percent=stop_percent)
            if diagnostics is not None:
                diagnostics["failure"] = {
                    "stage": "risk_preview",
                    "reason_code": code,
                    "symbol": candidate["symbol"],
                }
            raise
        if sizing_context is not None:
            symbol_info = symbol_info_by_symbol.get(candidate["symbol"])
            if symbol_info is None:
                fail("INVALID_ORIGINAL_SYMBOL_RULES")
            assessment = live_minimum_order_assessment(signal, symbol_info, sizing_context)
            if not assessment["passes"]:
                reject(
                    candidate["symbol"], "minimum_trade_size", assessment["reason"], progress=5,
                    confidence=confidence,
                    confidence_threshold=confidence_check.threshold if confidence_check is not None else None,
                    market_volume=candidate.get("volume"),
                    market_move=candidate.get("change"),
                    stop_percent=stop_percent,
                    size_metrics={key: assessment[key] for key in (
                        "total_quantity", "total_notional_usdt", "tp1_quantity",
                        "tp1_notional_usdt", "remaining_quantity", "remaining_notional_usdt",
                        "min_qty", "min_notional_usdt",
                    )},
                )
                logger.info(
                    "ORIGINAL_DEMO_MINIMUM_TRADE_SIZE_REJECTED symbol=%s total_quantity=%s total_notional_usdt=%s "
                    "tp1_quantity=%s tp1_notional_usdt=%s remaining_quantity=%s remaining_notional_usdt=%s "
                    "min_qty=%s min_notional_usdt=%s",
                    candidate["symbol"],
                    *(assessment[key] for key in (
                        "total_quantity", "total_notional_usdt", "tp1_quantity", "tp1_notional_usdt",
                        "remaining_quantity", "remaining_notional_usdt", "min_qty", "min_notional_usdt",
                    )),
                )
                continue
        eligible.append((candidate, result))
        if live_universe:
            try:
                # Yalnız gözlem: karar anındaki kapanmış 15 dk mumlardan giriş bağlamı (karar/sıralamayı etkilemez).
                from . import original_v2_record
                original_v2_record.note_candidate(candidate["symbol"], result, candles_15m.get(candidate["symbol"]))
            except Exception:  # noqa: BLE001
                pass
        if diagnostics is not None:
            assessments.append({
                "symbol": candidate["symbol"],
                "reason_code": "candidate",
                "reason": "Sinyal, piyasa ve stop ön kontrolleri geçti.",
                "confidence": confidence,
                "confidence_threshold": confidence_check.threshold if confidence_check is not None else None,
                "failed_checks": [],
                "market_volume_usdt": candidate.get("volume"),
                "market_move_percent": candidate.get("change"),
                "stop_percent": stop_percent,
                "progress": 4,
            })
    if pullback_model:
        eligible.sort(key=lambda pair: pullback.rank_key(pair[1], pair[0]["opportunity_score"]), reverse=True)
    else:
        eligible.sort(key=lambda pair: (
            pair[0]["opportunity_score"], pair[1].legacy["analysis"]["confidence"],
        ), reverse=True)
    if diagnostics is not None:
        diagnostics["candidate_count"] = len(eligible)
        diagnostics["near_misses"] = sorted(
            assessments,
            key=lambda item: (
                item["progress"],
                -len(item["failed_checks"]),
                float(item["confidence"] or 0),
                item["symbol"],
            ),
            reverse=True,
        )[:3]
    return eligible, results


async def automatic_cycle(
    application: Any, *, request: Any, user_id: str,
    demo_state: dict[str, Any], state: dict[str, Any],
) -> None:
    from . import v21_demo as control

    demo._validate_execution_context(request, demo_state, state)
    if not user_id or not state["auto"].get("user_confirmed") or not demo.armed(demo_state):
        fail("ORIGINAL_OWNER_CONFIRMATION_ARM_REQUIRED")
    if state.get("risk", {}).get("kill_switch"):
        fail("kill_switch")
    at = int(datetime.now(timezone.utc).timestamp()) // 900 * 900
    original = state.setdefault("original_v2", {})
    if original.get("last_decision_time", -1) >= at:
        return
    previous = original.get("last_decision_time", -1)
    original["last_decision_time"] = at
    control.persist_state(state)
    client = control.market_client_for(application)
    occupied = {
        plan["symbol"] for plan in demo_state.get("plans", {}).values()
        if plan.get("position_status") != "CLOSED"
    }
    if kais_like.enabled():
        try:
            await _live_like_cycle(application, request=request, demo_state=demo_state, state=state, client=client, at=at, occupied=occupied)
        except BaseException:
            if (original.get("live_like", {}).get("last_scan") or {}).get("at") != at:
                original["last_decision_time"] = previous  # tarama bitmedi, emir yok: aynı mum yeniden denenir
            raise
        control.persist_state(state)
        return
    eligible, results = await candidates(client, at, occupied)
    dry_only = not (strategy.feature_enabled() and send_orders_enabled())
    for result in results.values():
        if dry_only or not result.signal.strategy_eligible:
            record_dry_run(result, demo_state, state)
    for candidate, result in eligible[:3]:
        signal = result.legacy["analysis"]
        risk = strategy.risk_preview(signal["entry"], signal["stop_loss"], enabled=True)
        body = demo.DemoOrderRequest(
            symbol=candidate["symbol"], direction=signal["direction"], order_type="MARKET",
            margin_usdt=risk["margin_usdt"], leverage=3,
            stop_loss=signal["stop_loss"], tp1=signal["tp1"], tp2=signal["tp2"], tp3=signal["tp3"],
        )
        try:
            await demo.execute_demo_order(
                application, body, source="ORIGINAL_V2", request=request,
                demo_state=demo_state, v21_state=state, strategy_result=result,
            )
        except demo.BinanceDemoError as exc:
            control.record_event(
                state, "ORIGINAL_REJECTED", str(exc), symbol=result.signal.symbol,
                source="ORIGINAL_V2", plan={**identity(result, demo.new_client_id("REJECT"))},
            )
        except HTTPException as exc:
            if is_maintenance_rejection(exc):
                control._set_rejection(state, control.MAINTENANCE_GATE, control.MAINTENANCE_DEMO_MESSAGE)
                break
            if exc.status_code not in {409, 422}:
                raise
            control.record_event(
                state, "ORIGINAL_REJECTED", str(exc.detail), symbol=result.signal.symbol,
                source="ORIGINAL_V2", plan={**identity(result, demo.new_client_id("REJECT"))},
            )
    control.persist_state(state)


def _record_scan(store: dict[str, Any], at: int, *, symbols: int, candidates: int, **extra: Any) -> None:
    """Botun kendi taraması: ekrandaki "Son tarama" ve 24 saatlik sayılar buradan okunur."""
    ran_at = datetime.now(timezone.utc).timestamp()
    store["last_scan"] = {"at": at, "ran_at": ran_at, "symbols": symbols, "candidates": candidates, **extra}
    history = [row for row in store.get("history", []) if row[0] > ran_at - 86400]
    store["history"] = [*history, [ran_at, candidates]][-100:]


async def _live_like_cycle(
    application: Any, *, request: Any, demo_state: dict[str, Any], state: dict[str, Any],
    client: Any, at: int, occupied: set[str],
) -> None:
    """Demo Kais Long (bayrak açık): canlıdaki tarama ve giriş kuralları, emirler yalnız Binance Demo'ya."""
    from . import v21_demo as control

    store = state.setdefault("original_v2", {}).setdefault("live_like", {})
    symbols = await kais_like.resolve_universe(client, store)
    if not symbols:
        _record_scan(store, at, symbols=0, candidates=0)
        return
    token = kais_like.CONTEXT.set({"symbols": symbols, "demo_state": demo_state, "state": state})
    try:
        private = demo.client_for(request) if request is not None else demo.client_for_state(application, demo_state)
        snapshot = await demo.account_snapshot(private)
        policy = kais_like.execution_policy(snapshot, strategy.fixed_profile()["execution_policy"], state.get("auto"))
        sizing_context = {
            "max_loss_per_trade": policy["max_loss_per_trade"], "max_margin_per_trade": policy["max_margin_per_trade"],
            "fee_bps_per_side": policy["fee_bps_per_side"], "slippage_bps_per_side": policy["slippage_bps_per_side"],
            "tp1_fraction": str(kais_like.TP1_FRACTION), "split_steps": kais_like.SPLIT_STEPS,
        }
        diagnostics: dict[str, Any] = {}
        async with asyncio.timeout(demo_background.SCAN_TIMEOUT_SECONDS):
            eligible, results = await live_candidates(
                client, at, occupied, symbols, require_complete=True, diagnostics=diagnostics, sizing_context=sizing_context,
                kline_fetch=demo_background.candle_fetch(client, at),
            )
        logger.info("Demo scan done symbols=%d candidates=%d checks=%s rejections=%s", len(symbols), len(eligible),
                    diagnostics.get("check_failure_counts", {}), diagnostics.get("rejection_counts", {}))
        _record_scan(store, at, symbols=len(symbols), candidates=len(eligible),
                     rejection_counts=diagnostics.get("rejection_counts", {}), near_misses=diagnostics.get("near_misses", []),
                     check_counts=diagnostics.get("check_failure_counts", {}))
        dry_only = not (strategy.feature_enabled() and send_orders_enabled())
        for result in results.values():
            if dry_only or not result.signal.strategy_eligible:
                record_dry_run(result, demo_state, state)
        for candidate, result in eligible[:3]:
            signal = result.legacy["analysis"]
            body = demo.DemoOrderRequest(
                symbol=candidate["symbol"], direction=signal["direction"], order_type="MARKET",
                margin_usdt=float(kais_like.MIN_MARGIN_USDT), leverage=kais_like.leverage_choice(state.get("auto")),
                stop_loss=signal["stop_loss"], tp1=signal["tp1"], tp2=signal["tp2"], tp3=signal["tp3"],
            )
            try:
                await demo.execute_demo_order(
                    application, body, source="ORIGINAL_V2", request=request,
                    demo_state=demo_state, v21_state=state, strategy_result=result,
                )
            except demo.BinanceDemoError as exc:
                control.record_event(
                    state, "ORIGINAL_REJECTED", str(exc), symbol=result.signal.symbol,
                    source="ORIGINAL_V2", plan={**identity(result, demo.new_client_id("REJECT"))},
                )
            except HTTPException as exc:
                if is_maintenance_rejection(exc):
                    control._set_rejection(state, control.MAINTENANCE_GATE, control.MAINTENANCE_DEMO_MESSAGE)
                    break
                if exc.status_code not in {409, 422, 423}:
                    raise
                control.record_event(
                    state, "ORIGINAL_REJECTED", str(exc.detail), symbol=result.signal.symbol,
                    source="ORIGINAL_V2", plan={**identity(result, demo.new_client_id("REJECT"))},
                )
    finally:
        kais_like.CONTEXT.reset(token)
