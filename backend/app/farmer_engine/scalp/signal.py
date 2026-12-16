"""Kais Farmer scalping sinyali (c20-scalp-v1): Hacim Patlaması + Fiyat İvmesi, volatilite genişlemesi, momentum kırılımı, 15m EMA20 bağlamı.

Karar anı = 5m mum `i`'nin KAPANIŞI. Yalnız `i` ve öncesine bakılır. LONG ve SHORT aynı kodla (`s = +1/-1`) hesaplanır; SHORT ayrı ayarlanmaz.
Kontroller en ucuzdan pahalıya sıralıdır (simülatör hızı için); sonuç sıradan bağımsızdır, yalnız ret nedeni ilk başarısız kapıyı gösterir.
Bu sinyalin 5m'de kâr getirdiği KANITLANMIŞ DEĞİLDİR.
"""
from __future__ import annotations

import bisect
import math
from dataclasses import dataclass, field
from typing import Any

from .features import Frame, contiguous, ema, median
from .protocol import PROTOCOL_V1, ScalpProtocol

OK = "OK"
LONG, SHORT = "LONG", "SHORT"


@dataclass(frozen=True)
class Context15:
    """15m bağlam: kapanmış 15m mumlar ve EMA serisi."""
    frame: Frame
    ema: tuple[float, ...]
    close_ms: tuple[int, ...]

    @classmethod
    def build(cls, frame: Frame, period: int = 20, bar_ms: int = 900_000) -> "Context15":
        return cls(frame, tuple(ema(frame.c, period)), tuple(t + bar_ms for t in frame.t))


@dataclass(frozen=True)
class SignalResult:
    direction: str | None
    reason: str
    decision_ms: int = 0                       # 5m mumun KAPANIŞ zamanı
    metrics: dict[str, Any] = field(default_factory=dict)

    @property
    def ok(self) -> bool:
        return self.direction is not None and self.reason == OK


def _no(reason: str, decision_ms: int = 0, **metrics: Any) -> SignalResult:
    return SignalResult(None, reason, decision_ms, metrics)


def history_back(protocol: ScalpProtocol = PROTOCOL_V1) -> int:
    """Karar mumundan GERİYE gereken mum sayısı (1.446). Gap-free pencere = karar mumu + bu kadar önceki mum = `history_back + 1` (1.447) mum.
    Sinyal VE C20 rastgele kontrolü AYNI fonksiyonu kullanır."""
    p = protocol
    w = p.window_bars
    return max(p.volume_baseline_bars + 2 * w, p.expansion_baseline_bars + 2 * w, p.breakout_lookback_bars + 1, p.atr_warmup_bars)


def evaluate_signal(frame: Frame, i: int, ctx: Context15 | None, protocol: ScalpProtocol = PROTOCOL_V1) -> SignalResult:
    p = protocol
    w = p.window_bars
    need_back = history_back(p)
    if i < need_back or i >= len(frame):
        return _no("WARMUP")
    decision_ms = frame.t[i] + p.bar_ms
    if not contiguous(frame, i - need_back, i, p.bar_ms):                          # eksik veri doldurulmaz
        return _no("GAP", decision_ms)
    atr = frame.atr[i]
    if not math.isfinite(atr) or atr <= 0:
        return _no("NO_ATR", decision_ms)
    price = frame.c[i]
    start = i - w + 1
    move = frame.c[i] - frame.o[start]
    if move == 0:
        return _no("NO_MOVE", decision_ms)
    s = 1 if move > 0 else -1
    direction = LONG if s > 0 else SHORT
    move_atr = abs(move) / atr
    metrics: dict[str, Any] = {"move_atr": move_atr, "atr": atr, "atr_pct": atr / price, "close": price}
    if move_atr < p.move_atr:
        return _no("MOVE_TOO_SMALL", decision_ms, **metrics)
    hi, lo = max(frame.h[start:i + 1]), min(frame.l[start:i + 1])
    rng = hi - lo
    loc = ((frame.c[i] - lo) / rng) if s > 0 else ((hi - frame.c[i]) / rng) if rng > 0 else 0.0
    metrics["close_location"] = loc
    if loc < p.close_location:
        return _no("CLOSE_NOT_AT_EXTREME", decision_ms, **metrics)
    prior = frame.h[i - p.breakout_lookback_bars:i] if s > 0 else frame.l[i - p.breakout_lookback_bars:i]
    if (s > 0 and not frame.c[i] > max(prior)) or (s < 0 and not frame.c[i] < min(prior)):
        return _no("NO_BREAKOUT", decision_ms, **metrics)
    # 15m bağlam: karar anında KAPANMIŞ son 15m mum
    if ctx is None:
        return _no("NO_CONTEXT", decision_ms, **metrics)
    j = bisect.bisect_right(ctx.close_ms, decision_ms) - 1
    if j < p.context_min_bars - 1 or not math.isfinite(ctx.ema[j]):
        return _no("NO_CONTEXT", decision_ms, **metrics)
    c15, e15 = ctx.frame.c[j], ctx.ema[j]
    metrics["ctx_dist_atr"] = s * (c15 - e15) / atr
    if s * (c15 - e15) <= 0:
        return _no("AGAINST_15M_EMA20", decision_ms, **metrics)
    # volatilite genişlemesi
    tr = frame.tr
    recent_tr = sum(tr[start:i + 1]) / w
    base = [sum(tr[k - w + 1:k + 1]) / w for k in range(i - w - p.expansion_baseline_bars + 1, i - w + 1)]
    base_med = median(base)
    expansion = recent_tr / base_med if base_med > 0 else math.inf
    metrics["expansion"] = expansion
    if expansion < p.expansion_ratio:
        return _no("NO_EXPANSION", decision_ms, **metrics)
    # hacim patlaması (en pahalı kontrol, en sonda)
    q = frame.q
    recent_q = sum(q[start:i + 1])
    sums = [sum(q[k - w + 1:k + 1]) for k in range(i - w - p.volume_baseline_bars + 1, i - w + 1)]
    vol_med = median(sums)
    ratio = recent_q / vol_med if vol_med > 0 else math.inf
    metrics["volume_ratio"] = ratio
    if ratio < p.volume_multiple:
        return _no("NO_VOLUME_SPIKE", decision_ms, **metrics)
    metrics["quote_volume_24h"] = sum(q[i - 287:i + 1]) if i >= 287 else 0.0
    return SignalResult(direction, OK, decision_ms, metrics)


class SignalDedupe:
    """Aynı sembol + yönde `signal_cooldown_bars` içinde ikinci sinyali ve açık/yeni kapanmış işlem sonrası bekleme süresini engeller."""

    def __init__(self, protocol: ScalpProtocol = PROTOCOL_V1) -> None:
        self.p = protocol
        self._last_signal: dict[tuple[str, str], int] = {}
        self._last_entry: dict[str, int] = {}

    def allow(self, symbol: str, direction: str, decision_ms: int) -> str:
        last = self._last_signal.get((symbol, direction))
        if last is not None and decision_ms - last < self.p.signal_cooldown_bars * self.p.bar_ms:
            return "DUPLICATE_SIGNAL"
        entered = self._last_entry.get(symbol)
        if entered is not None and decision_ms - entered < self.p.entry_cooldown_seconds * 1000:
            return "ENTRY_COOLDOWN"
        return OK

    def record_signal(self, symbol: str, direction: str, decision_ms: int) -> None:
        self._last_signal[(symbol, direction)] = decision_ms

    def record_entry(self, symbol: str, at_ms: int) -> None:
        self._last_entry[symbol] = at_ms
