"""Demo Kais Long: canlıdaki Kais Long kurallarının Binance Demo karşılığı (varsayılan AÇIK, bayrakla kapatılır).

Bayrak `PROTREBOT_DEMO_KAIS_LONG_LIKE_LIVE` `false` yapılırsa Demo'nun eski davranışı birebir aynı kalır. Açıkken Demo:
  * canlıdaki gibi günlük hacme göre sıralı coin listesiyle (varsayılan 40) taranır,
  * canlıdaki sinyal yolunu kullanır (30 dk sinyal, yalnız LONG, güven >= 86, 15 dk momentum, SHORT filtresi),
  * miktarı canlıdaki gibi bakiye x risk yüzdesinden hesaplar (3x, işlem başı %30 / toplam %80 teminat, sistem tavanları),
  * TP1'i sinyal TP1 mesafesinin %80'ine kurar ve orada pozisyonun %70'ini kapatır (plan kendi `tp1_fraction` alanını taşır).
Bu modül CANLI motoru (`v25_execution`, `original_v2_live`) içe aktarmaz ve ona dokunmaz. Sabitler canlıdakinin kopyasıdır;
kopyaların eşitliği `tests/test_demo_kais_long.py` ile sabitlenir. Emirler yalnız Binance Demo'ya gider.
"""
from __future__ import annotations

import math
import os
import time
from contextvars import ContextVar
from datetime import datetime, timezone
from decimal import Decimal
from typing import Any

from . import binance_demo as demo
from .execution_core import configured_min_confidence, system_ceilings
from .market_universe import ranked_original_live_symbols, ranked_tradfi_symbols

FLAG = "PROTREBOT_DEMO_KAIS_LONG_LIKE_LIVE"
UNIVERSE_COUNT_ENV = "PROTREBOT_DEMO_KAIS_UNIVERSE_COUNT"
DEFAULT_UNIVERSE_COUNT = 40          # canlı: ORIGINAL_DEFAULT_SYMBOL_COUNT
MIN_UNIVERSE_COUNT, MAX_UNIVERSE_COUNT = 10, 100

# Canlıdaki (original_v2_live) değerlerin kopyası; test eşitliği doğrular.
TP1_PRICE_RATIO = Decimal("0.80")
TP1_FRACTION = Decimal("0.70")
SPLIT_STEPS = 10
LEVERAGE = 3
RISK_PERCENT = 0.5                   # canlı varsayılanı (RiskChoice)
DAILY_LOSS_PERCENT = 5.0
MAX_MARGIN_PER_TRADE_PCT = 30.0
MAX_TOTAL_MARGIN_PCT = 80.0
MAX_POSITIONS = 5
MIN_MARGIN_USDT = 5.0
# Teminat modu: işlem başına bakiyenin en fazla yüzdesi (canlıdakiyle aynı).
MARGIN_MODE_PERCENTS = {"guvenli": MAX_MARGIN_PER_TRADE_PCT, "orta": 50.0, "agresif": 65.0}

# Bir demo emri sürerken `original_v2_demo_execution` bu bağlama bakar; dışarıdaki hiçbir yol bunu görmez.
CONTEXT: ContextVar[dict[str, Any] | None] = ContextVar("demo_kais_long_context", default=None)


def enabled() -> bool:
    value = os.getenv(FLAG, "true").strip().lower()
    if value in {"false", "0", "no", "off", ""}:
        return False
    if value in {"true", "1", "yes", "on"}:
        return True
    raise demo.BinanceDemoError("INVALID_DEMO_KAIS_LIKE_LIVE_FLAG", http_status=409)


def active() -> dict[str, Any] | None:
    return CONTEXT.get()


def universe_count() -> int:
    raw = os.getenv(UNIVERSE_COUNT_ENV, "").strip()
    if not raw:
        return DEFAULT_UNIVERSE_COUNT
    try:
        value = int(raw)
    except ValueError:
        raise demo.BinanceDemoError("INVALID_DEMO_KAIS_UNIVERSE_COUNT", http_status=409) from None
    if not MIN_UNIVERSE_COUNT <= value <= MAX_UNIVERSE_COUNT:
        raise demo.BinanceDemoError("INVALID_DEMO_KAIS_UNIVERSE_COUNT", http_status=409)
    return value


async def resolve_universe(client: Any, store: dict[str, Any]) -> list[str]:
    """Günde bir kez (UTC) sıralanır ve `store` içinde saklanır; gün içinde aynı liste kullanılır (canlıyla aynı kural)."""
    today = datetime.now(timezone.utc).date().isoformat()
    universe = store.get("universe")
    if not isinstance(universe, dict) or universe.get("updated_day") != today:
        info = await client.public_get("/fapi/v1/exchangeInfo")
        tickers = await client.public_get("/fapi/v1/ticker/24hr")
        book = await client.public_get("/fapi/v1/ticker/bookTicker")
        counts: dict[str, Any] = {}
        ranked, eligible = ranked_original_live_symbols(info, tickers, book, now_ms=int(time.time() * 1000), diagnostics=counts)
        universe = {"updated_day": today, "ranked_symbols": ranked, "eligible_count": eligible, "filter_counts": counts,
                    "tradfi_symbols": ranked_tradfi_symbols(info, tickers, book, now_ms=int(time.time() * 1000))}
        store["universe"] = universe
    symbols = list(universe["ranked_symbols"])[: universe_count()]
    symbols += [symbol for symbol in universe.get("tradfi_symbols") or [] if symbol not in symbols]
    symbols = symbols[:100]
    universe["selected_symbols"] = symbols
    return symbols


def scaled_targets(spec: dict[str, Any], tick: Decimal) -> list[str]:
    """Canlıdaki `scaled_targets` ile aynı hesap: TP1 girişe doğru %80'e çekilir; TP2/TP3 ve stop değişmez."""
    entry = Decimal(spec["entry_price"])
    targets = [Decimal(value) for value in spec["targets"]]
    direction = spec["direction"]
    signal_tp1 = targets[0]
    if direction == "LONG":
        valid = entry < signal_tp1 <= targets[2]
    elif direction == "SHORT":
        valid = targets[2] <= signal_tp1 < entry
    else:
        valid = False
    if not valid:
        raise demo.BinanceDemoError("DEMO_KAIS_TP1_WRONG_SIDE", http_status=423)
    tp1 = demo.round_tick(entry + (signal_tp1 - entry) * TP1_PRICE_RATIO, tick)
    inside = entry < tp1 <= targets[2] if direction == "LONG" else targets[2] <= tp1 < entry
    if not inside:
        raise demo.BinanceDemoError("DEMO_KAIS_TP1_INVALID_AFTER_ROUNDING", http_status=423)
    return [demo.decimal_text(tp1), spec["targets"][1], spec["targets"][2]]


def leverage_choice(auto: dict[str, Any] | None) -> int:
    value = (auto or {}).get("twin_leverage")
    return value if isinstance(value, int) and not isinstance(value, bool) and 1 <= value <= 5 else LEVERAGE


def choices(auto: dict[str, Any] | None) -> tuple[float, float, str]:
    """Kullanıcının Demo ekranında seçtiği (işlem riski %, günlük sınır %, teminat modu). Kayıt yoksa canlı varsayılanı."""
    auto = auto or {}

    def pick(key: str, default: float, low: float, high: float) -> float:
        try:
            value = float(auto.get(key, default))
        except (TypeError, ValueError):
            return default
        return min(max(value, low), high) if math.isfinite(value) else default

    mode = auto.get("twin_margin_mode")
    return (pick("twin_risk_percent", RISK_PERCENT, 0.5, 15.0), pick("twin_daily_percent", DAILY_LOSS_PERCENT, 1.0, 25.0),
            mode if mode in MARGIN_MODE_PERCENTS else "guvenli")


def execution_policy(snapshot: dict[str, Any], fixed: dict[str, Any], auto: dict[str, Any] | None = None) -> dict[str, float]:
    """Canlıdaki `execution_policy` ile aynı formüller (seçilen risk ve günlük sınır yüzdesi, teminat modu)."""
    wallet = float(snapshot["wallet_balance"])
    if not math.isfinite(wallet) or wallet <= 0:
        raise demo.BinanceDemoError("DEMO_KAIS_WALLET_UNKNOWN", http_status=423)
    ceilings = system_ceilings()
    leverage = leverage_choice(auto)
    risk_percent, daily_percent, mode = choices(auto)
    per_trade_pct = min(MARGIN_MODE_PERCENTS[mode], MAX_TOTAL_MARGIN_PCT)
    max_margin = min(wallet * per_trade_pct / 100, ceilings["max_margin_per_trade_usdt"])
    max_total_exposure = min(wallet * MAX_TOTAL_MARGIN_PCT / 100 * leverage, ceilings["max_total_exposure_usdt"])
    return {
        "wallet": wallet,
        "max_loss_per_trade": min(wallet * risk_percent / 100, ceilings["max_loss_per_trade_usdt"]),
        "max_margin_per_trade": max_margin,
        "max_total_margin_usdt": max_total_exposure / leverage,
        "leverage": leverage,
        "daily_loss_limit": min(wallet * daily_percent / 100, ceilings["max_daily_loss_usdt"]),
        "fee_bps_per_side": float(fixed["fee_bps_per_side"]),
        "slippage_bps_per_side": float(fixed["slippage_bps_per_side"]),
        "minimum_net_reward_usdt": float(fixed["minimum_net_reward_usdt"]),
        "min_confidence": max(int(fixed.get("min_confidence", 0)), configured_min_confidence()),
    }


def open_plan_totals(demo_state: dict[str, Any]) -> tuple[float, float]:
    """Açık planların teminatı ve başlangıç stop riski (kayıt yoksa 0)."""
    margin = risk = 0.0
    for plan in (demo_state.get("plans") or {}).values():
        if plan.get("position_status") == "CLOSED" or plan.get("closed_at"):
            continue
        for key, name in (("margin_usdt", "margin"), ("initial_risk_usdt", "risk")):
            try:
                value = float(plan.get(key) or 0)
            except (TypeError, ValueError):
                value = 0.0
            if math.isfinite(value) and value > 0:
                if name == "margin":
                    margin += value
                else:
                    risk += value
    return margin, risk


def size_spec(
    spec: dict[str, Any], *, policy: dict[str, float], rules: dict[str, Any], open_margin: float, open_risk: float,
    realized_pnl: float, minimum_parts: Any,
) -> dict[str, Any]:
    """`spec` (fiyat seviyeleri doğrulanmış, miktarsız) için canlıdaki miktar kuralı. Hata = BinanceDemoError (giriş açılmaz)."""
    entry, stop = Decimal(spec["entry_price"]), Decimal(spec["stop_loss"])
    spec["targets"] = scaled_targets(spec, rules["tick"])
    spec["tp1_fraction"] = str(TP1_FRACTION)
    cost_per_unit = entry * Decimal(str(policy["fee_bps_per_side"] + policy["slippage_bps_per_side"])) * 2 / 10000
    budget = Decimal(str(policy["max_loss_per_trade"]))
    leverage = int(policy.get("leverage", LEVERAGE))
    risk_quantity = budget / (abs(entry - stop) + cost_per_unit)
    margin_quantity = Decimal(str(policy["max_margin_per_trade"])) * leverage / entry
    quantity = demo.floor_step(min(risk_quantity, margin_quantity), rules["step"] * SPLIT_STEPS)
    parts = minimum_parts(quantity, entry, rules["step"], rules["min_qty"], rules["min_notional"], TP1_FRACTION)
    if not parts["passes"]:
        raise demo.BinanceDemoError("DEMO_KAIS_MINIMUM_QUANTITY", http_status=423)
    margin = float(quantity * entry / leverage)
    if margin < MIN_MARGIN_USDT:
        raise demo.BinanceDemoError("DEMO_KAIS_MINIMUM_MARGIN", http_status=423)
    if quantity > rules["max_qty"]:
        raise demo.BinanceDemoError("DEMO_KAIS_MAX_QUANTITY", http_status=423)
    net_reward = float(quantity * abs(Decimal(spec["targets"][0]) - entry) - quantity * cost_per_unit)
    if net_reward < policy["minimum_net_reward_usdt"]:
        raise demo.BinanceDemoError("DEMO_KAIS_COST_FILTER", http_status=423)
    stop_loss_usdt = float(quantity * (abs(entry - stop) + cost_per_unit))
    if stop_loss_usdt > float(budget) + 1e-8:
        raise demo.BinanceDemoError("DEMO_KAIS_RISK_BUDGET", http_status=423)
    if open_margin + margin > policy["max_total_margin_usdt"] + 1e-8:
        raise demo.BinanceDemoError("DEMO_KAIS_TOTAL_MARGIN", http_status=423)
    realized_loss = max(0.0, -realized_pnl)
    if realized_loss + open_risk + stop_loss_usdt > policy["daily_loss_limit"] + 1e-8:
        raise demo.BinanceDemoError("DEMO_KAIS_DAILY_LOSS", http_status=423)
    spec.update(
        quantity=demo.decimal_text(quantity), margin_usdt=margin, notional_usdt=float(quantity * entry), leverage=leverage,
        step=rules["step"], min_qty=rules["min_qty"], min_notional=rules["min_notional"],
        risk_per_trade=stop_loss_usdt, risk_adjusted=False, initial_stop_loss=spec["stop_loss"],
        initial_quantity=demo.decimal_text(quantity),
    )
    return spec


def gate_reasons(snapshot: dict[str, Any], demo_state: dict[str, Any], *, margin_usdt: float, kill_switch: bool) -> list[str]:
    """Hesap kapıları: kill switch, kullanılabilir bakiye, en çok 5 pozisyon/emir."""
    reasons: list[str] = []
    if kill_switch:
        reasons.append("kill_switch")
    try:
        balance = float(snapshot["available_balance"])
    except (KeyError, TypeError, ValueError):
        raise demo.BinanceDemoError("available_balance_unknown", http_status=409) from None
    if not math.isfinite(balance) or balance < margin_usdt:
        reasons.append("available_balance")
    pending = sum(not bool(row.get("reduce_only")) for row in snapshot.get("open_orders", []))
    if len(snapshot.get("positions", [])) + pending >= MAX_POSITIONS:
        reasons.append("positions")
    return reasons
