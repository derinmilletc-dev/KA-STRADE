"""Giriş öncesi likidite ve maliyet kapıları. Bilinmeyen veri = RED (tahmin yok). Emir göndermez."""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Any

from .costs import CostEstimate, estimate_cost
from .protocol import PROTOCOL_V1, ScalpProtocol
from .signal import OK


@dataclass(frozen=True)
class GateResult:
    reason: str
    cost: CostEstimate | None = None
    detail: dict[str, Any] | None = None

    @property
    def ok(self) -> bool:
        return self.reason == OK


def check_entry_gates(*, signal_metrics: dict[str, Any], entry_kind: str, order_notional: float, spread_bps: float | None,
                      depth_notional: float | None, funding_rate: float | None, next_funding_ms: int | None, now_ms: int,
                      taker_bps: float | None = None, maker_bps: float | None = None, protocol: ScalpProtocol = PROTOCOL_V1) -> GateResult:
    p = protocol
    if spread_bps is None or not math.isfinite(spread_bps) or spread_bps < 0:
        return GateResult("NO_SPREAD_DATA")
    if funding_rate is None or next_funding_ms is None:
        return GateResult("NO_FUNDING_DATA")
    if spread_bps > p.max_spread_bps:
        return GateResult("SPREAD_TOO_WIDE", detail={"spread_bps": spread_bps})
    qv = signal_metrics.get("quote_volume_24h")
    if qv is None or qv < p.min_quote_volume_24h:
        return GateResult("LOW_24H_VOLUME", detail={"quote_volume_24h": qv})
    if depth_notional is not None and depth_notional < p.min_depth_over_order * order_notional:
        return GateResult("THIN_DEPTH", detail={"depth": depth_notional, "order": order_notional})
    # funding: pozisyon en uzun tutma süresi içinde bir uzlaşmaya denk gelecekse girme (maliyeti belirsiz, edge ölçülmedi)
    if next_funding_ms - now_ms < p.max_hold_seconds * 1000:
        return GateResult("FUNDING_WINDOW")
    cost = estimate_cost(entry_kind=entry_kind, spread_bps=spread_bps, order_notional=order_notional, depth_notional=depth_notional,
                         funding_rate=funding_rate, funding_events=0, taker_bps=taker_bps, maker_bps=maker_bps, protocol=p)
    if cost.entry_slippage_bps > p.max_slippage_bps or cost.exit_slippage_bps > p.max_slippage_bps * p.stop_slippage_multiple:
        return GateResult("SLIPPAGE_TOO_HIGH", cost, {"entry_slippage_bps": cost.entry_slippage_bps})
    atr_pct = signal_metrics.get("atr_pct")
    if atr_pct is None or atr_pct < p.min_atr_over_cost * cost.round_trip_frac:
        return GateResult("ATR_BELOW_COST", cost, {"atr_pct": atr_pct, "round_trip": cost.round_trip_frac})
    return GateResult(OK, cost)
