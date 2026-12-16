"""Nedensel (causal) göstergeler: hepsi yalnız verilen indeks ve öncesine bakar. Saf Python (numpy çalışma zamanı bağımlılığı değildir)."""
from __future__ import annotations

import math
from dataclasses import dataclass
from typing import Sequence

NAN = float("nan")


@dataclass(frozen=True)
class Frame:
    """Kapanmış mumların sütunları. `t` = açılış zamanı (ms). `q` = quote hacmi. `atr` ve `tr` önceden hesaplanır."""
    t: tuple[int, ...]
    o: tuple[float, ...]
    h: tuple[float, ...]
    l: tuple[float, ...]
    c: tuple[float, ...]
    q: tuple[float, ...]
    tr: tuple[float, ...]
    atr: tuple[float, ...]

    def __len__(self) -> int:
        return len(self.t)


def true_range(h: Sequence[float], l: Sequence[float], c: Sequence[float]) -> list[float]:
    out = [h[0] - l[0]] if h else []
    for i in range(1, len(h)):
        out.append(max(h[i] - l[i], abs(h[i] - c[i - 1]), abs(l[i] - c[i - 1])))
    return out


def wilder_atr(tr: Sequence[float], period: int) -> list[float]:
    """Wilder ATR. İlk `period-1` değer NaN; ilk ATR = ilk `period` TR ortalaması."""
    out = [NAN] * len(tr)
    if len(tr) < period:
        return out
    value = sum(tr[:period]) / period
    out[period - 1] = value
    for i in range(period, len(tr)):
        value = (value * (period - 1) + tr[i]) / period
        out[i] = value
    return out


def ema(values: Sequence[float], period: int) -> list[float]:
    out = [NAN] * len(values)
    if len(values) < period:
        return out
    value = sum(values[:period]) / period
    out[period - 1] = value
    k = 2.0 / (period + 1)
    for i in range(period, len(values)):
        value = values[i] * k + value * (1 - k)
        out[i] = value
    return out


def median(values: Sequence[float]) -> float:
    s = sorted(values)
    n = len(s)
    if n == 0:
        return NAN
    mid = n // 2
    return s[mid] if n % 2 else (s[mid - 1] + s[mid]) / 2.0


def make_frame(rows: Sequence[Sequence[float]], atr_period: int = 14) -> Frame | None:
    """Binance kline satırlarından ([open_time, o, h, l, c, v, close_time, quote_vol, ...]) Frame. Bozuk/sonlu olmayan değer → None
    (veri uydurulmaz). Satırlar açılış zamanına göre artan olmalı."""
    t, o, h, l, c, q = [], [], [], [], [], []
    for row in rows:
        try:
            ts, ov, hv, lv, cv, qv = int(row[0]), float(row[1]), float(row[2]), float(row[3]), float(row[4]), float(row[7])
        except (TypeError, ValueError, IndexError):
            return None
        if not all(math.isfinite(x) for x in (ov, hv, lv, cv, qv)) or min(ov, hv, lv, cv) <= 0 or hv < lv or qv < 0:
            return None
        if t and ts <= t[-1]:
            return None
        t.append(ts), o.append(ov), h.append(hv), l.append(lv), c.append(cv), q.append(qv)
    tr = true_range(h, l, c)
    return Frame(tuple(t), tuple(o), tuple(h), tuple(l), tuple(c), tuple(q), tuple(tr), tuple(wilder_atr(tr, atr_period)))


def contiguous(frame: Frame, start: int, end: int, step_ms: int) -> bool:
    """frame[start..end] aralığı boşluksuz mu (her mum bir öncekinden tam `step_ms` sonra)?"""
    if start < 0 or end >= len(frame) or start > end:
        return False
    return frame.t[end] - frame.t[start] == (end - start) * step_ms
