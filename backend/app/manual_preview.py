"""Manuel emir ön hesabı (I/O yok). Emir göndermez; ekrandaki özet rakamların tek kaynağıdır.

Her iki yön (Al/Long ve Sat/Short) için ayrı hesaplanır, çünkü dolum fiyatı (ask/bid), tasfiye fiyatı ve stop/hedef
fiyatları yöne göre değişir. Tüm para değerleri USDT'dir; komisyon ve kayma payı kayıp tarafında kötümser alınır.
"""

from __future__ import annotations

from decimal import ROUND_DOWN, ROUND_UP, Decimal
from typing import Any

from .liquidation_risk import isolated_liquidation_price

TP_SPLITS: dict[str, tuple[Decimal, Decimal, Decimal]] = {
    "60-20-20": (Decimal("0.6"), Decimal("0.2"), Decimal("0.2")),
    "50-30-20": (Decimal("0.5"), Decimal("0.3"), Decimal("0.2")),
    "40-30-30": (Decimal("0.4"), Decimal("0.3"), Decimal("0.3")),
    "34-33-33": (Decimal("0.34"), Decimal("0.33"), Decimal("0.33")),
}


def _d(value: Any) -> Decimal:
    return value if isinstance(value, Decimal) else Decimal(str(value))


def _money(value: Decimal) -> float:
    return float(value.quantize(Decimal("0.0001")))


def _fmt(value: Decimal, digits: int = 2) -> str:
    """Türkçe sayı biçimi: 1.234,56"""
    return f"{float(value):,.{digits}f}".replace(",", "_").replace(".", ",").replace("_", ".")


def _side_preview(
    *,
    side: str,
    symbol: str,
    fill: Decimal,
    reference: Decimal,
    margin: Decimal,
    leverage: int,
    stop_pct: Decimal,
    tp_pcts: list[Decimal],
    split: tuple[Decimal, Decimal, Decimal],
    entry_slippage_pct: Decimal,
    exit_slippage: Decimal,
    fee: Decimal,
    rules: dict[str, Decimal],
    brackets: Any,
    buffer_pct: Decimal,
    available: Decimal | None,
    funding_rate: Decimal | None,
) -> dict[str, Any]:
    step = rules.get("step") or Decimal("0")
    lev = Decimal(leverage)
    raw_qty = margin * lev / fill
    quantity = (raw_qty / step).to_integral_value(rounding=ROUND_DOWN) * step if step > 0 else raw_qty
    notional = quantity * fill
    blockers: list[dict[str, str]] = []
    result: dict[str, Any] = {
        "direction": side, "fill_price": float(fill), "quantity": float(quantity), "notional_usdt": _money(notional),
        "margin_usdt": _money(notional / lev) if notional > 0 else 0.0,
        "liquidation_price": None, "max_leverage": None,
        "stop_price": None, "loss_at_stop_usdt": None, "max_loss_usdt": None,
        "targets": [], "profit_at_targets_usdt": None, "reward_risk": None,
        "fees_usdt": None, "required_usdt": None, "blockers": blockers,
        # Bir sonraki miktar adımına çıkmak için gereken marjin (seçilen marjin adım yüzünden aşağı yuvarlandıysa yol gösterir).
        "next_step_margin_usdt": float(((quantity + step) * fill / lev).quantize(Decimal("0.01"), rounding=ROUND_UP)) if step > 0 else None,
        # 8 saatlik fonlama: eksi = öder, artı = alır. Oran pozitifse Long öder, Short alır.
        "funding_8h_usdt": None,
    }
    min_notional = rules.get("min_notional") or Decimal("0")
    min_qty = rules.get("min_qty") or Decimal("0")
    if quantity <= 0 or quantity < min_qty or notional < min_notional:
        need_notional = max(min_notional, min_qty * fill, step * fill if step > 0 else Decimal("0"))
        # Adım yuvarlaması miktarı küçültebilir; bir adım payı eklenir ki önerilen marjin gerçekten yetsin.
        need_margin = ((need_notional + (step * fill if step > 0 else 0)) / lev).quantize(Decimal("0.01"), rounding=ROUND_UP)
        blockers.append({"code": "min_notional", "text": f"Emir çok küçük: bu coinde en az {_fmt(need_notional)} USDT pozisyon gerekir (bu kaldıraçla en az {_fmt(need_margin)} USDT marjin).",
                         "need_notional_usdt": float(need_notional), "need_margin_usdt": float(need_margin)})
        return result
    max_qty = rules.get("max_qty")
    if max_qty and quantity > max_qty:
        blockers.append({"code": "max_qty", "text": "Emir bu coin için borsanın izin verdiği en büyük miktarı aşıyor. Marjini ya da kaldıracı azalt."})

    if funding_rate is not None:
        direction_sign = Decimal(-1) if side == "LONG" else Decimal(1)
        result["funding_8h_usdt"] = _money(direction_sign * notional * funding_rate)
    entry_fee = notional * fee
    entry_slip = notional * entry_slippage_pct / 100
    used_margin = notional / lev
    required = used_margin + entry_fee
    result["required_usdt"] = _money(required)
    result["fees_usdt"] = _money(entry_fee * 2)   # giriş + aynı büyüklükte çıkış (yaklaşık)
    if available is not None and available < required:
        blockers.append({"code": "balance", "text": f"Bakiye yetmiyor: {_fmt(required)} USDT gerekiyor, kullanılabilir {_fmt(available)} USDT."})

    liquidation: Decimal | None = None
    if brackets is not None:
        try:
            estimate = isolated_liquidation_price(symbol, side, fill, quantity, lev, fee, brackets)
            liquidation = estimate["liquidation"]
            result["liquidation_price"] = float(liquidation)
            result["max_leverage"] = int(estimate["max_leverage"])
        except ValueError as exc:
            if "bracket" in str(exc).lower() and "exceeds" in str(exc).lower():
                blockers.append({"code": "leverage", "text": "Bu büyüklükte bu kaldıraç Binance kademe sınırını aşıyor. Kaldıracı düşür ya da marjini azalt."})

    sign = Decimal(1) if side == "LONG" else Decimal(-1)
    if stop_pct > 0:
        stop = reference * (1 - sign * stop_pct / 100)
        result["stop_price"] = float(stop)
        loss = quantity * abs(fill - stop) + entry_fee + quantity * stop * fee + quantity * stop * exit_slippage + entry_slip
        result["loss_at_stop_usdt"] = _money(loss)
        result["max_loss_usdt"] = _money(loss)
        if (side == "LONG" and stop >= fill) or (side == "SHORT" and stop <= fill):
            blockers.append({"code": "stop_side", "text": "Stop, giriş fiyatının yanlış tarafında kalıyor. Daha geniş bir stop seç."})
        elif liquidation is not None:
            room = stop - liquidation if side == "LONG" else liquidation - stop
            if room < fill * buffer_pct / 100:
                blockers.append({"code": "stop_liquidation", "text": "Stop, tasfiye fiyatına çok yakın ya da ötesinde. Kaldıracı düşür ya da stopu daralt."})
    else:
        # Stopsuz isolated pozisyonda en kötü durum: teminatın tamamı + komisyon (tasfiye).
        result["max_loss_usdt"] = _money(used_margin + entry_fee + entry_slip)

    if len(tp_pcts) == 3:
        profit = -entry_fee - entry_slip
        targets = []
        for pct, part in zip(tp_pcts, split):
            price = reference * (1 + sign * pct / 100)
            targets.append(float(price))
            part_qty = quantity * part
            profit += part_qty * (price - fill) * sign - part_qty * price * fee
        result["targets"] = targets
        result["profit_at_targets_usdt"] = _money(profit)
        loss_value = result["loss_at_stop_usdt"]
        if loss_value and loss_value > 0 and profit > 0:
            result["reward_risk"] = round(float(profit) / loss_value, 2)
    return result


def manual_ticket_preview(
    *,
    symbol: str,
    order_type: str,
    bid: Decimal | float | None,
    ask: Decimal | float | None,
    limit_price: Decimal | float | None,
    reference_price: Decimal | float,
    margin_usdt: Decimal | float,
    leverage: int,
    stop_pct: Decimal | float,
    tp_pcts: list[float] | list[Decimal],
    tp_split: str,
    max_slippage_pct: Decimal | float,
    exit_slippage_bps: Decimal | float,
    taker_fee_rate: Decimal | float,
    rules: dict[str, Decimal],
    brackets: Any,
    liquidation_buffer_pct: Decimal | float,
    available_balance: Decimal | float | None,
    funding_rate: Decimal | float | None = None,
) -> dict[str, Any]:
    reference = _d(reference_price)
    if reference <= 0:
        raise ValueError("reference_price must be positive")
    if order_type == "LIMIT":
        if limit_price is None or _d(limit_price) <= 0:
            raise ValueError("limit_price is required for LIMIT")
        long_fill = short_fill = _d(limit_price)
        entry_slip = Decimal(0)
    else:
        long_fill = _d(ask) if ask is not None and _d(ask) > 0 else reference
        short_fill = _d(bid) if bid is not None and _d(bid) > 0 else reference
        entry_slip = _d(max_slippage_pct)
    common = {
        "symbol": symbol, "reference": reference, "margin": _d(margin_usdt), "leverage": int(leverage),
        "stop_pct": _d(stop_pct), "tp_pcts": [_d(item) for item in tp_pcts], "split": TP_SPLITS.get(tp_split, TP_SPLITS["60-20-20"]),
        "entry_slippage_pct": entry_slip, "exit_slippage": _d(exit_slippage_bps) / Decimal(10_000), "fee": _d(taker_fee_rate),
        "rules": rules, "brackets": brackets, "buffer_pct": _d(liquidation_buffer_pct),
        "available": None if available_balance is None else _d(available_balance),
        "funding_rate": None if funding_rate is None else _d(funding_rate),
    }
    return {
        "orders_created": False,
        "symbol": symbol,
        "order_type": order_type,
        "fee_rate": float(_d(taker_fee_rate)),
        "min_notional": float(rules.get("min_notional") or 0),
        "qty_step": float(rules.get("step") or 0),
        "funding_rate": None if funding_rate is None else float(_d(funding_rate)),
        "available_balance": None if available_balance is None else float(_d(available_balance)),
        "long": _side_preview(side="LONG", fill=long_fill, **common),
        "short": _side_preview(side="SHORT", fill=short_fill, **common),
    }
