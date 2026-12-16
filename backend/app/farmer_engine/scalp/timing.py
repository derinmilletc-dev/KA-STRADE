"""1m giriş zamanlaması. Canlı (henüz kapanmamış) fiyat serbesttir; yalnız karar anında BİLİNEN veri kullanılır (ileriye bakış yok)."""
from __future__ import annotations

from dataclasses import dataclass

from .protocol import PROTOCOL_V1, ScalpProtocol
from .signal import LONG, OK


@dataclass(frozen=True)
class Bar1m:
    o: float
    h: float
    l: float
    c: float


def evaluate_timing(direction: str, signal_close: float, atr: float, decision_ms: int, now_ms: int, live_price: float,
                    last_closed_1m: Bar1m | None, protocol: ScalpProtocol = PROTOCOL_V1) -> str:
    """OK ya da ret nedeni. `decision_ms` = 5m kapanışı, `now_ms` = şimdi, `live_price` = en son işlem/mid fiyatı."""
    p = protocol
    s = 1 if direction == LONG else -1
    age = (now_ms - decision_ms) / 1000.0
    if age < 0:
        return "TIMING_CLOCK_BEFORE_SIGNAL"
    if age > p.timing_window_seconds:
        return "SIGNAL_EXPIRED"
    if not (atr > 0 and signal_close > 0 and live_price > 0):
        return "TIMING_BAD_INPUT"
    drift = s * (live_price - signal_close) / atr          # + = hareket yönünde uzaklaşma
    if drift > p.max_chase_atr:
        return "CHASING"
    if drift < -p.max_pullback_atr:
        return "SIGNAL_FAILED_PULLBACK"
    if last_closed_1m is None:
        return "NO_1M_BAR"
    rng = last_closed_1m.h - last_closed_1m.l
    if rng <= 0:
        return "FLAT_1M_BAR"
    loc = (last_closed_1m.c - last_closed_1m.l) / rng if s > 0 else (last_closed_1m.h - last_closed_1m.c) / rng
    if s * (last_closed_1m.c - last_closed_1m.o) <= 0 or loc < p.timing_close_location:
        return "1M_NOT_CONFIRMING"
    return OK
