"""H1 COUNT: LOCK'lu v13 (Revizyon 12) uyarlamasının sentetik testleri. Yalnız SENTETİK veri; piyasa verisi, ağ, Binance yok; çıkış/P&L/PERFORMANCE yok.

Kapsam (protokol satırı → test): V13-H1/K1 ATR koşulları (§4), V13-I1/E1 olay günü (§5.3), V13-B1/B2 `ref_e = open_e` istisnası (§5.4, §10.2 P1, CT-2),
V13-A1/A2 NOT_EVALUABLE ve ilk değerlendirilebilir kapanış (§4, T10, CD-15/16), V13-F1/K3 UNRESOLVED_AT_WINDOW_END (§5.3, §9), V13-G1/K2 VAL ısınma (§2)."""
import math
import re
from datetime import datetime, timezone
from pathlib import Path

import pytest

from app.research.h1 import count as C
from app.research.h1.bars import Series5m
from app.research.h1.constants import ATR_PERIOD, ATR_WARMUP_BARS, BAR_5M_MS
from app.research.h1.count import run_count
from app.research.h1.events import BURST, EXPIRED, NOT_EVALUABLE, TRIGGERED, EventRecord, evaluate_burst, event_day, run_events
from app.research.h1.gates import evaluate_gates, ref_e
from app.research.h1.windows import VAL, ForbiddenRead, assert_readable
from h1_synth import Synth, funding_rows, history_ok, make_input, make_phase

PKG = Path(__file__).resolve().parents[1] / "app" / "research" / "h1"
I = 1500


def ms(y, m, d, hh=0, mm=0, ss=0, msec=0):
    return int(datetime(y, m, d, hh, mm, ss, tzinfo=timezone.utc).timestamp() * 1000) + msec


def reference_atr(sr: Series5m, run_start: int, j: int) -> float:
    """Bağımsız (testte yeniden yazılmış) ATR: koşu başında TR = H−L; ilk ATR = ilk 14 TR ortalaması; sonra Wilder."""
    tr = []
    for k in range(run_start, j + 1):
        if k == run_start:
            tr.append(sr.h[k] - sr.l[k])
        else:
            pc = sr.c[k - 1]
            tr.append(max(sr.h[k] - sr.l[k], abs(sr.h[k] - pc), abs(sr.l[k] - pc)))
    atr = sum(tr[:ATR_PERIOD]) / ATR_PERIOD
    for x in tr[ATR_PERIOD:]:
        atr = (atr * (ATR_PERIOD - 1) + x) / ATR_PERIOD
    return atr


# ---------------------------------------------------------------- V13-H1 / V13-K1: ATR, ardışık koşu ve 100 mumluk ısınma
def test_atr_is_unusable_until_the_run_has_100_completed_bars_and_then_matches_reference():
    s = Synth(300)
    sr = Series5m(s.to_1m())
    assert ATR_WARMUP_BARS == 100 and ATR_PERIOD == 14
    for j in range(0, ATR_WARMUP_BARS - 1):                     # koşuda 1…99 mum: kullanılamaz (14. mumdan itibaren de değil)
        assert math.isnan(sr.atr[j]), j
    assert not math.isnan(sr.atr[ATR_WARMUP_BARS - 1])          # 100. mum (dahil) ilk kullanılabilir ATR
    assert sr.run_len[ATR_WARMUP_BARS - 1] == 100
    for j in (99, 100, 150, 299):
        assert sr.atr[j] == pytest.approx(reference_atr(sr, 0, j), rel=1e-12, abs=1e-12)


def test_first_bar_of_a_run_uses_high_minus_low_and_not_a_previous_close():
    s = Synth(300)
    sr = Series5m(s.to_1m(drop_5m={150}))
    assert sr.tr[151] == pytest.approx(sr.h[151] - sr.l[151])    # eksik mumdan sonraki ilk mum: önceki kapanış yok
    assert sr.run_len[149] == 150 and sr.run_len[150] == 0 and sr.run_len[151] == 1


def test_missing_bar_starts_a_new_run_and_the_100_bar_warmup_applies_again():
    s = Synth(400)
    sr = Series5m(s.to_1m(drop_5m={150}))
    assert not math.isnan(sr.atr[149])                           # eski koşu: ısınma tamam
    assert math.isnan(sr.atr[150])                               # eksik mum
    for j in range(151, 151 + ATR_WARMUP_BARS - 1):              # yeni koşunun 1…99. mumları
        assert math.isnan(sr.atr[j]), j
    first_ok = 151 + ATR_WARMUP_BARS - 1                         # yeni koşunun 100. mumu
    assert not math.isnan(sr.atr[first_ok])
    assert sr.atr[first_ok] == pytest.approx(reference_atr(sr, 151, first_ok), rel=1e-12, abs=1e-12)
    assert sr.atr[300] == pytest.approx(reference_atr(sr, 151, 300), rel=1e-12, abs=1e-12)   # eski koşunun durumu taşınmaz


def test_atr_at_a_bar_does_not_change_when_later_bars_change():
    s = Synth(400)
    a = Series5m(s.to_1m())
    s2 = Synth(400)
    s2.set5(399, 100.0, 140.0, 60.0, 120.0)
    b = Series5m(s2.to_1m())
    same = lambda x, y: (math.isnan(x) and math.isnan(y)) or x == y
    assert all(same(a.atr[j], b.atr[j]) for j in range(0, 399))  # yalnız kendi indeksi ve öncesi (CT-6 ile uyumlu)


# ---------------------------------------------------------------- V13-I1 / V13-E1: olay günü
def test_event_day_is_the_utc_calendar_date_of_entry_ms_with_midnight_belonging_to_the_new_day():
    assert event_day(ms(2024, 1, 1)) == "2024-01-01"                             # tam 00:00:00.000 yeni güne aittir
    assert event_day(ms(2024, 1, 1) - 1) == "2023-12-31"                         # 23:59:59.999
    assert event_day(ms(2024, 2, 29, 23, 55)) == "2024-02-29"
    assert event_day(ms(2024, 12, 31, 23, 59, 59, 999)) == "2024-12-31"
    assert C._day is event_day                                                   # tek tanım: sayımlar aynı fonksiyonu kullanır


def test_event_record_event_day_uses_entry_ms():
    s = Synth(1700)
    s.burst(I, up=True)
    s.fade(I + 1, up=True)
    res = run_events("SYM", Series5m(s.to_1m()), make_phase(s, 1460))
    ev = [e for e in res.events if e.outcome == TRIGGERED][0]
    assert isinstance(ev, EventRecord) and ev.event_day == event_day(ev.entry_ms)


# ---------------------------------------------------------------- V13-B1 / V13-B2: ref_e = open_e istisnası
def _triggered_case():
    s = Synth(1700)
    s.burst(I, up=True)
    for k in range(I + 1, I + 9):
        s.quiet(k, s.bars[k - 1][3])
    s.fade(I + 1, up=True)
    phase = make_phase(s, 1460)
    ref = Series5m(s.to_1m())
    ev = [e for e in run_events("SYM", ref, phase).events if e.outcome == TRIGGERED][0]
    return s, phase, ref, ev


def test_ref_e_reads_only_the_open_of_the_entry_minute():
    s, phase, ref, ev = _triggered_case()
    t = ev.entry_ms
    base = ref_e(ref, t)
    assert base == ref.bars_1m[t][0]
    m = dict(s.to_1m())
    o, h, l, c, q = m[t]
    m[t] = (o, h * 1.7, l * 0.4, c * 1.9, q * 77)               # open dışındaki her şey değişti
    assert ref_e(Series5m(m), t) == base
    assert ref_e(Series5m({k: v for k, v in s.to_1m().items() if k != t}), t) is None   # mum yoksa None


def test_entry_bar_presence_is_checked_at_g1_and_event_stream_is_unchanged():
    s, phase, ref, ev = _triggered_case()
    t = ev.entry_ms
    m = {k: v for k, v in s.to_1m().items() if k != t}           # giriş dakikası yok (tetik mumundan SONRA eksik: olay akışı değişmez, CD-11)
    sr = Series5m(m)
    res = run_events("SYM", sr, phase)
    assert [(e.identity, e.outcome) for e in res.events] == [(x.identity, x.outcome) for x in run_events("SYM", ref, phase).events]
    ev1 = [e for e in res.events if e.outcome == TRIGGERED][0]
    g = evaluate_gates(ev1, sr, phase, history_ok(), (), True, None, 2.0)
    assert g.label == "NO_DATA" and not g.passed_g1_g4 and not g.passed_g1_g7


def test_only_ref_e_reads_the_1m_bar_of_the_entry_minute_outside_series_construction():
    """Kaynak taraması: `bars_1m.get(` / `bars_1m[` yalnız `gates.ref_e` içinde (ve bars.py'de seri kurulumunda) geçer; H1 karar yolunda başka okuma yoktur."""
    hits = []
    for path in sorted(PKG.glob("*.py")):
        if path.name == "bars.py":
            continue
        for n, line in enumerate(path.read_text(encoding="utf-8").splitlines(), 1):
            if re.search(r"bars_1m(\.get\(|\[)", line):
                hits.append((path.name, line.strip()))
    assert hits == [("gates.py", "bar = sr.bars_1m.get(entry_ms)")]
    src = (PKG / "gates.py").read_text(encoding="utf-8")
    assert "return None if bar is None else bar[0]" in src and "bar[1]" not in src and "bar[2]" not in src and "bar[3]" not in src and "bar[4]" not in src


# ---------------------------------------------------------------- V13-A1 / V13-A2: NOT_EVALUABLE ve ilk değerlendirilebilir kapanış
def _burst_series(i_burst, missing=100, n=1700):
    s = Synth(n)
    s.burst(i_burst, up=True)
    for k in range(i_burst + 1, i_burst + 9):
        s.quiet(k, s.bars[k - 1][3])
    return s, Series5m(s.to_1m(drop_5m={missing}))


def test_missing_bar_blocks_burst_evaluation_until_it_leaves_the_1451_bar_range():
    m = 100
    s, sr = _burst_series(m + 1451, m)
    t_blocked = s.close_ms(m + 1450)
    assert evaluate_burst(sr, m + 1450, t_blocked)[0] == NOT_EVALUABLE        # aralık i−1450 … i hâlâ eksik mumu içerir
    assert evaluate_burst(sr, m, s.close_ms(m))[0] == NOT_EVALUABLE
    status, burst = evaluate_burst(sr, m + 1451, s.close_ms(m + 1451))        # eksik mum aralıktan çıktı: ilk değerlendirilebilir kapanış
    assert status == BURST and burst.i == m + 1451
    s2, sr2 = _burst_series(m + 1450, m)                                       # aynı burst bir mum erken: değerlendirilemez, olay YOK
    res = run_events("SYM", sr2, make_phase(s2, 1460))
    assert not [e for e in res.events if e.burst.i == m + 1450]


def test_not_evaluable_creates_no_event_no_cooldown_and_symbol_stays_idle():
    m = 100
    s, sr = _burst_series(m + 1450, m)
    res = run_events("SYM", sr, make_phase(s, 1460))
    assert res.events == [] and res.blocked_by_cooldown == 0 and res.unresolved_at_window_end == 0
    assert not [x for x in res.trace if x[1] in ("T1", "T7")]


# ---------------------------------------------------------------- V13-F1 / V13-K3: UNRESOLVED_AT_WINDOW_END
def _unresolved_case(n=1700):
    s = Synth(n)
    s.burst(I, up=True)
    for k in range(I + 1, min(n, I + 9)):
        s.quiet(k, s.bars[k - 1][3])
    return s


def test_unresolved_at_window_end_is_counted_as_burst_but_never_triggered_candidate_or_trade():
    s = _unresolved_case(I + 3)                                                # seri I+2'de biter; karar penceresi son kapanıştan önce biter
    phase = make_phase(s, 1460)                                                # tetik penceresi (I+1…I+6) dolmadan
    out = run_count(phase, [make_input(s)], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256="x" * 64)
    ev = out.report["events"]
    # Sentetik akış, I−2'de başlayıp I−1'de CANCELLED olan ek bir olay üretir (CD-12 "doğal senaryo"); UNRESOLVED olay burst.i == I olandır.
    res = run_events("SYMUSDT", Series5m(make_input(s).bars_1m), phase)
    unresolved = [e for e in res.events if e.burst.i == I]
    assert len(unresolved) == 1 and unresolved[0].outcome == "UNRESOLVED_AT_WINDOW_END" and unresolved[0].entry_ms is None
    assert [(e.burst.i, e.outcome) for e in res.events if e.burst.i != I] == [(I - 2, "CANCELLED")]
    assert ev["bursts"] == len(res.events) == 2                                 # toplam burst sayısı: ek CANCELLED olay + UNRESOLVED olay (UNRESOLVED burst sayısına DAHİL)
    assert ev["unresolved_at_window_end"] == 1 and ev["cancelled"] == 1         # ayrı sayaçlar: birbirine karıştırılmaz
    assert ev["bursts"] != ev["unresolved_at_window_end"]
    assert ev["triggered"] == 0 and out.report["candidates"] == 0
    assert out.report["distinct_candidate_days"] == 0 and out.report["distinct_triggered_days"] == 0
    assert sum(out.report["rejections_by_reason"].values()) == 0               # kapılara girmez
    assert ev["bursts"] == ev["triggered"] + ev["expired"] + ev["cancelled"] + ev["late"] + ev["pending_ended_no_data"] + ev["unresolved_at_window_end"]


def test_unresolved_event_is_not_carried_into_another_window():
    s = _unresolved_case()
    short = run_events("SYM", Series5m(s.to_1m()), make_phase(s, 1460, I + 2))
    pend = [e for e in short.events if e.burst.i == I]                         # UNRESOLVED olay burst.i == I ile seçilir (events[0] I−2'deki CANCELLED olaydır)
    assert short.unresolved_at_window_end == 1 and len(pend) == 1
    assert pend[0].outcome == "UNRESOLVED_AT_WINDOW_END" and pend[0].entry_ms is None
    assert [e.outcome for e in short.events if e.burst.i != I] == ["CANCELLED"]   # başka UNRESOLVED yok
    longer = run_events("SYM", Series5m(s.to_1m()), make_phase(s, 1460, I + 10))
    assert longer.unresolved_at_window_end == 0 and [e.outcome for e in longer.events if e.burst.i == I] == [EXPIRED]   # bağımsız pencere: kendi sonucunu kendisi bulur
    # kısa pencerenin UNRESOLVED olayı sonraki pencereye TAŞINMAZ: pencere I+3'ten başlayınca olay hiç görünmez ve hiçbir olay UNRESOLVED/TRIGGERED olmaz
    later = run_events("SYM", Series5m(s.to_1m()), make_phase(s, I + 3, I + 10))
    assert not [e for e in later.events if e.burst.i == I]
    assert later.unresolved_at_window_end == 0 and not [e for e in later.events if e.outcome in ("UNRESOLVED_AT_WINDOW_END", TRIGGERED)]


# ---------------------------------------------------------------- V13-G1 / V13-K2: VAL ısınma ve karar penceresi
def test_val_read_window_starts_2024_03_31_and_decision_window_2024_04_02_without_dev_data():
    assert VAL.read_from_ms == ms(2024, 3, 31) and VAL.start_ms == ms(2024, 4, 2) and VAL.end_excl_ms == ms(2025, 3, 1)
    assert_readable(VAL, ms(2024, 3, 31))                                       # gömme günleri yalnız ısınma/okuma
    with pytest.raises(ForbiddenRead):
        assert_readable(VAL, ms(2024, 3, 30, 23, 59))                           # DEV günü VAL ısınmasına taşınmaz


def test_first_evaluable_val_close_counts_from_the_val_read_start():
    t0 = VAL.read_from_ms
    s = Synth(1470, t0=t0)
    s.burst(1450, up=True)
    sr = Series5m(s.to_1m())
    first_ok = t0 + 1451 * BAR_5M_MS
    assert first_ok == ms(2024, 4, 5, 0, 55)                                    # Rev 12 §0.1/§2: ilk değerlendirilebilir VAL kapanışı
    assert evaluate_burst(sr, 1450, first_ok)[0] == BURST
    assert evaluate_burst(sr, 1449, t0 + 1450 * BAR_5M_MS)[0] == NOT_EVALUABLE  # 1450 mumluk geçmiş yok
    res = run_events("SYM", sr, VAL)
    assert [e.burst.i for e in res.events] == [1450] and res.events[0].burst.close_ms == first_ok
