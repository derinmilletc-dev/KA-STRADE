"""Kapılar G1–G8 (§5.4, §9). Yalnız TRIGGERED olaylar kapılara girer; ilk başarısız kapı etiketi verir; hiçbir kapı olay akışını veya soğumayı değiştirmez.
COUNT'ta kapılar yalnız ret/geçiş SAYAR; çıkış, P&L, R yoktur.

Not (protokol §5.4 v13 "Entry-bar exception", §10.2 P1): giriş dolumu F = ref_e·(…), `ref_e = open_e` = karar anında AÇILAN 1m mumun açılışıdır; bu, H1 yolunun TEK istisnasıdır.
`open_e` yalnız dolum F için (ve F'den türeyen D_s, D_t, reward, risk → G6, G7) okunur. Giriş mumunun yüksek/düşük/kapanış/hacmi giriş kararında, olay akışında veya G1–G8'de ASLA kullanılmaz.
Giriş mumunun VARLIĞI G1'de (NO_DATA) denetlenir. Bu mumu okuyan tek yer `ref_e()` fonksiyonudur. Kontroller (RANDOM, RANDOM_SAMEDIR, REVERSE, NAIVE_FADE) bu istisnaya girmez; COUNT'ta yoktur."""
from __future__ import annotations

from dataclasses import dataclass

from .bars import Series5m
from .constants import (FEE_BP, MIN_LISTING_DAYS, MIN_NET_RR, MIN_QV_24H_USDT, QV_24H_BARS, SLIP_BP, SPREAD_GATE_BP, STOP_ATR,
                        STOP_MAX_ATR, STOP_MIN_ATR, STOP_SLIP_MULT, TARGET_FRAC)
from .events import EventRecord
from .funding import funding_gate
from .history import HistoryInfo, age_gate
from .spread import MinuteSpread, entry_spread_bp
from .windows import Phase


@dataclass(frozen=True)
class GateOutcome:
    label: str | None                  # ilk başarısız kapının etiketi; None = aday işlem
    passed_g1_g4: bool                 # A-pop üyeliği (DEV)
    passed_g1_g7: bool                 # N_funding_checked üyeliği
    funding_reason: str | None = None  # NO_FUNDING_DATA nedeni


def liquidity_ok(qv_24h: float) -> bool:
    """G2: 288 × 5m kote hacim ≥ 10 000 000 USDT (tam eşik geçer)."""
    return not (qv_24h < MIN_QV_24H_USDT)


def spread_ok(h_in_bp: float) -> bool:
    """G5: spread ≤ 4.0 bp (tam 4.0 geçer)."""
    return not (h_in_bp > SPREAD_GATE_BP)


def net_rr_ok(reward: float, risk: float) -> bool:
    """G7: net ödül / risk ≥ 1.2 (tam 1.2 geçer); risk ≤ 0 ise geçmez."""
    return not (risk <= 0 or reward / risk < MIN_NET_RR)


def ref_e(sr: Series5m, entry_ms: int) -> float | None:
    """`ref_e = open_e`: entry_ms'de açılan 1m mumun AÇILIŞI (yalnız indeks 0); mum yoksa None (G1 NO_DATA). Yüksek, düşük, kapanış, hacim buradan çıkmaz."""
    bar = sr.bars_1m.get(entry_ms)
    return None if bar is None else bar[0]


entry_open_price = ref_e      # eski ad (v12 kodu/testleri); aynı fonksiyon


def trade_plan(s: int, extreme: float, size: float, atr_ref: float, open_e: float, h_in: float) -> dict[str, float]:
    """Planlanan dolum ve mesafeler (§5.4). Yalnız kapı için; çıkış/P&L değildir. `h_plan = h_in`."""
    fill = open_e * (1 + s * (SLIP_BP + h_in / 2) / 1e4)
    l_s = extreme - s * STOP_ATR * atr_ref
    l_t = extreme + s * TARGET_FRAC * size
    d_s = s * (fill - l_s)
    d_t = s * (l_t - fill)
    reward = d_t - fill * (2 * FEE_BP) / 1e4 - l_t * (SLIP_BP + h_in / 2) / 1e4
    risk = d_s + fill * (2 * FEE_BP) / 1e4 + l_s * (STOP_SLIP_MULT * SLIP_BP + h_in / 2) / 1e4
    return dict(fill=fill, l_s=l_s, l_t=l_t, d_s=d_s, d_t=d_t, reward=reward, risk=risk)


def evaluate_gates(ev: EventRecord, sr: Series5m, phase: Phase, hist: HistoryInfo, funding_norm: tuple, funding_file_present: bool,
                   spread_table: dict[int, MinuteSpread] | None, a_spread_bp: float | None) -> GateOutcome:
    assert ev.entry_ms is not None and ev.trigger_idx is not None
    t, k = ev.entry_ms, ev.trigger_idx
    b = ev.burst
    open_e = ref_e(sr, t)
    # G1 NO_DATA: giriş dakikası mumu yok veya 24 sa (288 × 5m) penceresi eksik
    if open_e is None or not sr.all_present(k - (QV_24H_BARS - 1), k):
        return GateOutcome("NO_DATA", False, False)
    # G2 LIQUIDITY
    qv = 0.0
    for idx in range(k - (QV_24H_BARS - 1), k + 1):
        qv += sr.q[idx]
    if not liquidity_ok(qv):
        return GateOutcome("LIQUIDITY", False, False)
    # G3 listeleme yaşı
    age = age_gate(hist, t, MIN_LISTING_DAYS)
    if age is not None:
        return GateOutcome(age, False, False)
    # G4 / G5 (yalnız DEV, ölçülü spread) ; VAL/FINAL: h_in = A_spread
    if phase.spread_mode == "MEASURED":
        h_in = entry_spread_bp(spread_table, t)
        if h_in is None:
            return GateOutcome("NO_SPREAD", False, False)
        passed_g4 = True
        if not spread_ok(h_in):
            return GateOutcome("SPREAD_GATE", passed_g4, False)
    else:
        assert a_spread_bp is not None
        h_in = a_spread_bp
        passed_g4 = False
    # G6 GEOMETRY
    plan = trade_plan(ev.s, b.extreme, b.size, b.atr_ref, open_e, h_in)
    if not (STOP_MIN_ATR * b.atr_ref <= plan["d_s"] <= STOP_MAX_ATR * b.atr_ref and plan["d_t"] > 0):
        return GateOutcome("GEOMETRY", passed_g4, False)
    # G7 NET_RR (h_plan = h_in)
    if not net_rr_ok(plan["reward"], plan["risk"]):
        return GateOutcome("NET_RR", passed_g4, False)
    # G8 funding (SON kapı)
    res, reason = funding_gate(funding_norm, funding_file_present, t, t)
    if res == "NO_FUNDING_DATA":
        return GateOutcome("NO_FUNDING_DATA", passed_g4, True, reason)
    if res == "FUNDING_WINDOW":
        return GateOutcome("FUNDING_WINDOW", passed_g4, True)
    return GateOutcome(None, passed_g4, True)
