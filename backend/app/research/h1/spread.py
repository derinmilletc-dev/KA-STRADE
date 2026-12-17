"""DEV ölçülü spread (§7). bookTicker dakika tablosuna indirgenir; ham dosya silinir. Bu modül yalnız TEK DAKİKANIN geçerlilik kuralını ve `h_in` değerini bilir.
Olaylar ARASI dağılım istatistiği (P75, medyan, ortalama, histogram) YOKTUR ve COUNT raporuna girmez (EV-3)."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Iterable

from .constants import BAR_1M_MS, SPREAD_MAX_AGE_MS, SPREAD_MIN_TICKS, SPREAD_WINDOW_MS


@dataclass(frozen=True)
class MinuteSpread:
    """Bir dakikanın [dk_başı, dk_başı + 60 sn) geçerli tik özeti. `median_bp`: o dakikadaki geçerli tiklerin bp spread medyanı (h_in'in tanımı)."""
    n_valid: int
    last_valid_event_ms: int | None
    median_bp: float | None


def reduce_ticks_to_minute(minute_open_ms: int, ticks: Iterable[tuple[int, float, float]]) -> MinuteSpread:
    """tik = (event_time_ms, en_iyi_alış, en_iyi_satış). Geçerli: alış > 0 ve satış > alış (kilitli/ters defter geçersiz). bp = 1e4·(a−b)/((a+b)/2)."""
    vals: list[tuple[int, float]] = []
    for ev_ms, bid, ask in ticks:
        if not (minute_open_ms <= ev_ms < minute_open_ms + SPREAD_WINDOW_MS):
            continue
        if bid > 0 and ask > bid:
            vals.append((ev_ms, 1e4 * (ask - bid) / ((ask + bid) / 2)))
    if not vals:
        return MinuteSpread(0, None, None)
    bps = sorted(v for _, v in vals)
    n = len(bps)
    med = bps[n // 2] if n % 2 else (bps[n // 2 - 1] + bps[n // 2]) / 2
    return MinuteSpread(n, max(ev for ev, _ in vals), med)


def entry_spread_bp(table: dict[int, MinuteSpread] | None, entry_ms: int) -> float | None:
    """h_in: [t_e − 60 sn, t_e) dakikası; ≥ 10 geçerli tik ve son geçerli tik t_e'den en çok 10 sn önce, aksi halde None (NO_SPREAD)."""
    if table is None:
        return None
    rec = table.get(entry_ms - BAR_1M_MS)
    if rec is None or rec.n_valid < SPREAD_MIN_TICKS or rec.last_valid_event_ms is None or rec.median_bp is None:
        return None
    if entry_ms - rec.last_valid_event_ms > SPREAD_MAX_AGE_MS:
        return None
    return rec.median_bp
