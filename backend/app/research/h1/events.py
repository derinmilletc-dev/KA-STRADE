"""Burst testi (§5.1), tetik (§5.2) ve olay durum makinesi T1–T10 (§5.3; v13). Olay akışı YALNIZ kapanmış 1m/5m mum verisine bağlıdır; hiçbir kapı (G1–G8) sonucu akışı değiştirmez.
Çıkış, P&L, kontrol (RANDOM/REVERSE/NAIVE_FADE) YOKTUR."""
from __future__ import annotations

import math
from dataclasses import dataclass, field
from datetime import datetime, timezone

from .bars import Series5m
from .constants import (BAR_5M_MS, BURST_BARS, BURST_MOVE_ATR, BURST_VOLUME_MULT, CLOSE_LOC_MIN, COOLDOWN_MS, HISTORY_BARS_BEFORE_I,
                        BASELINE_FIRST_END_OFFSET, MAX_RETRACE, TRIGGER_WAIT_BARS)
from .windows import Phase

IDLE, PENDING, COOLDOWN = "IDLE", "PENDING", "COOLDOWN"
CANCELLED, EXPIRED, LATE, NO_DATA, TRIGGERED = "CANCELLED", "EXPIRED", "LATE", "NO_DATA", "TRIGGERED"
TERMINAL_STATES = (CANCELLED, EXPIRED, LATE, NO_DATA)
NOT_EVALUABLE, NO_BURST, BURST = "NOT_EVALUABLE", "NO_BURST", "BURST"


def event_day(entry_ms: int) -> str:
    """Olay günü (protokol §5.3, v13): `entry_ms`'in UTC takvim tarihi (YYYY-MM-DD). Tam 00:00:00.000 UTC yeni güne aittir (yerel saat/DST yok).
    D2/V2/F2 (aday işlem içeren farklı UTC günleri) ve gün-küme bootstrap'i (§11) bu tanımı kullanır."""
    return datetime.fromtimestamp(entry_ms // 1000, timezone.utc).strftime("%Y-%m-%d")


def in_cooldown_window(entry_ms: int, t_ms: int) -> bool:
    """Kanonik soğuma penceresi (§5.3, §10.2 madde 4): yarı açık [entry_ms, entry_ms + 60 dk)."""
    return entry_ms <= t_ms < entry_ms + COOLDOWN_MS


@dataclass(frozen=True)
class Burst:
    i: int                  # burst mumunun indeksi (T1 bu mumun kapanışında)
    close_ms: int
    up: bool
    extreme: float          # E
    start: float            # S = open_{i-5}
    size: float             # B = |E − S|
    atr_ref: float          # ATR_ref (olay için dondurulur)


@dataclass
class EventRecord:
    symbol: str
    burst: Burst
    outcome: str = PENDING
    end_ms: int | None = None          # sonucun belirlendiği 5m kapanışı
    trigger_idx: int | None = None
    entry_ms: int | None = None

    @property
    def side(self) -> str:             # fade yönü: yukarı burst → SHORT, aşağı burst → LONG
        return "SHORT" if self.burst.up else "LONG"

    @property
    def s(self) -> int:
        return -1 if self.burst.up else 1

    @property
    def event_day(self) -> str:
        assert self.entry_ms is not None
        return event_day(self.entry_ms)

    @property
    def identity(self) -> str:
        return f"{self.symbol}|{self.entry_ms}|{self.side}"


def baseline_median(sum6, i: int) -> float:
    """Hacim tabanı (§3): bitişleri i−1445 … i−6 (dahil) olan 1440 adet 6'lı toplamın medyanı."""
    window = sorted(sum6[i - BASELINE_FIRST_END_OFFSET:i - (BURST_BARS - 1)])
    n = len(window)
    return window[n // 2] if n % 2 else (window[n // 2 - 1] + window[n // 2]) / 2


def close_location_ok(loc: float) -> bool:
    """Kapanış konumu ≥ 0.70 (§3; tam 0.70 geçer)."""
    return not (loc < CLOSE_LOC_MIN)


def evaluate_burst(sr: Series5m, i: int, t_ms: int) -> tuple[str, Burst | None]:
    """t anında kapanan i. 5m mumda burst testi. Değerlendirilemiyorsa NOT_EVALUABLE (olay yok, sembol IDLE kalır)."""
    sr.assert_closed(i, t_ms)
    if not sr.all_present(i - HISTORY_BARS_BEFORE_I, i):
        return NOT_EVALUABLE, None
    atr = sr.atr[i - BURST_BARS]
    if not math.isfinite(atr) or atr <= 0:
        return NOT_EVALUABLE, None
    move = sr.c[i] - sr.o[i - (BURST_BARS - 1)]
    up = move >= BURST_MOVE_ATR * atr
    down = move <= -BURST_MOVE_ATR * atr
    if not (up or down):
        return NO_BURST, None
    median = baseline_median(sr.sum6, i)
    if not sr.sum6[i] >= BURST_VOLUME_MULT * median:
        return NO_BURST, None
    rng = sr.h[i] - sr.l[i]
    if rng <= 0:
        return NO_BURST, None
    loc = (sr.c[i] - sr.l[i]) / rng if up else (sr.h[i] - sr.c[i]) / rng
    if not close_location_ok(loc):
        return NO_BURST, None
    lo, hi = i - (BURST_BARS - 1), i
    ext = max(sr.h[lo:hi + 1]) if up else min(sr.l[lo:hi + 1])
    start = sr.o[lo]
    return BURST, Burst(i, sr.close_ms(i), up, ext, start, abs(ext - start), atr)


def retrace_is_late(extreme: float, close: float, size: float) -> bool:
    """LATE kuralı (§5.2): tetik mumu kapanışında |E − close| / B > 0.40 (kesin büyük; tam 0.40 LATE değildir)."""
    return abs(extreme - close) / size > MAX_RETRACE


def resolve_pending(sr: Series5m, ev: EventRecord, t_ms: int) -> str | None:
    """PENDING olayını t kapanışında çözer: TRIGGERED / CANCELLED / EXPIRED / LATE / NO_DATA veya None (hâlâ bekliyor). Sıra: eksik mum (T9) → yeni uç (T3) → tetik (T2/T5) → süre (T4)."""
    b = ev.burst
    j = sr.idx_closing_at(t_ms)
    m = j - b.i
    if not sr.is_present(j):
        return NO_DATA
    sr.assert_closed(j, t_ms)
    if (b.up and sr.h[j] > b.extreme) or (not b.up and sr.l[j] < b.extreme):
        return CANCELLED
    trig = sr.c[j] < sr.l[j - 1] if b.up else sr.c[j] > sr.h[j - 1]
    if trig:
        if retrace_is_late(b.extreme, sr.c[j], b.size):
            return LATE
        ev.trigger_idx = j
        return TRIGGERED
    if m >= TRIGGER_WAIT_BARS:
        return EXPIRED
    return None


@dataclass
class RunResult:
    events: list[EventRecord] = field(default_factory=list)
    blocked_by_cooldown: int = 0           # COOLDOWN içindeyken burst testini GEÇEN kapanış sayısı (tespit engellendi)
    unresolved_at_window_end: int = 0      # v13 §5.3 "Window end": pencere sonunda hâlâ PENDING → UNRESOLVED_AT_WINDOW_END; burst sayısına DAHİL, kendi sayacı; asla TRIGGERED/aday/işlem değil; başka pencereye taşınmaz
    trace: list[tuple[int, str, str, str]] = field(default_factory=list)   # (t_ms, geçiş, önceki durum, yeni durum): yalnız test/denetim içindir


def run_events(symbol: str, sr: Series5m, phase: Phase) -> RunResult:
    """Bir sembolün olay akışı. Her 5m kapanış t'de sabit sıra: (0) PENDING çözümü, (1) T8, (2) T6/T10, (3) IDLE ise burst testi, (4) T1."""
    res = RunResult()
    state = IDLE
    pending: EventRecord | None = None
    cooldown_entry = 0
    terminal_at = 0
    t = -(-phase.start_ms // BAR_5M_MS) * BAR_5M_MS
    while t < phase.end_excl_ms:
        j = sr.idx_closing_at(t)
        if state == PENDING:
            assert pending is not None
            out = resolve_pending(sr, pending, t)
            if out is not None:
                pending.outcome, pending.end_ms = out, t
                names = {TRIGGERED: "T2", CANCELLED: "T3", EXPIRED: "T4", LATE: "T5", NO_DATA: "T9"}
                res.trace.append((t, names[out], PENDING, out))
                if out == TRIGGERED:
                    pending.entry_ms = t
                    state, cooldown_entry = COOLDOWN, t                     # T7: tam entry_ms'de
                    res.trace.append((t, "T7", TRIGGERED, COOLDOWN))
                else:
                    state, terminal_at = out, t
                pending = None
        if state == COOLDOWN and t >= cooldown_entry + COOLDOWN_MS:         # adım 1: T8
            res.trace.append((t, "T8", COOLDOWN, IDLE))
            state = IDLE
        if state in TERMINAL_STATES and terminal_at == t - BAR_5M_MS:        # adım 2: T6 / T10 (aynı kapanışta yeni burst tespiti serbest)
            res.trace.append((t, "T10" if state == NO_DATA else "T6", state, IDLE))
            state = IDLE
        if state == IDLE:                                                    # adım 3–4
            status, burst = evaluate_burst(sr, j, t) if sr.in_range(j) else (NOT_EVALUABLE, None)
            if status == BURST:
                pending = EventRecord(symbol, burst)                          # T1
                res.trace.append((t, "T1", IDLE, PENDING))
                res.events.append(pending)
                state = PENDING
        elif state == COOLDOWN:
            status, _ = evaluate_burst(sr, j, t) if sr.in_range(j) else (NOT_EVALUABLE, None)
            if status == BURST:
                res.blocked_by_cooldown += 1
        t += BAR_5M_MS
    if state == PENDING:
        res.unresolved_at_window_end = 1
        res.events[-1].outcome = "UNRESOLVED_AT_WINDOW_END"
    return res
