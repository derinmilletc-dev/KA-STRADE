"""H1 COUNT: burst, tetik, durum makinesi T1–T10 ve soğuma testleri CD-1…CD-17 (protokol §5, §10.9). Yalnız SENTETİK veri."""
import pytest

from app.research.h1.bars import Series5m
from app.research.h1.constants import BAR_5M_MS, COOLDOWN_MS
from app.research.h1.count import run_count
from app.research.h1.events import (retrace_is_late, BURST, CANCELLED, EXPIRED, LATE, NO_BURST, NO_DATA, NOT_EVALUABLE, TRIGGERED, evaluate_burst, in_cooldown_window,
                                    run_events)
from app.research.h1.spread import MinuteSpread
from h1_synth import BASE_Q, Synth, funding_rows, history_ok, make_input, make_phase

I = 1500                                  # burst mumu (yukarı); tetik I+1'de


def mk(fade=True, up=True, n=1700, **kw):
    s = Synth(n, **kw)
    s.burst(I, up=up)
    for k in range(I + 1, I + 9):                    # varsayılan kuyruk SAKİN: tesadüfi tetik/yeni uç yok (testler gerekirse ezer)
        s.quiet(k, s.bars[k - 1][3])
    if fade:
        s.fade(I + 1, up=up)
    return s


def run(s, first=1460, last=None, name="DEV"):
    phase = make_phase(s, first, last, mode="ASSUMED", name=name)
    sr = Series5m(s.to_1m())
    return run_events("SYM", sr, phase), sr, phase


def by_i(res, i):
    return [e for e in res.events if e.burst.i == i]


def trace_at(res, t, name):
    return [x for x in res.trace if x[0] == t and x[1] == name]


# ---------------------------------------------------------------- burst ve tetik
def test_t1_burst_up_and_down_directions():
    for up in (True, False):
        s = mk(fade=False, up=up)
        res, sr, ph = run(s)
        ev = by_i(res, I)[0]
        assert ev.burst.up is up and ev.side == ("SHORT" if up else "LONG")
        assert ev.burst.extreme == (sr.h[I - 0] if up else sr.l[I])
        assert ev.burst.start == sr.o[I - 5]
        assert ev.burst.size == pytest.approx(abs(ev.burst.extreme - sr.o[I - 5]))
        assert trace_at(res, s.close_ms(I), "T1")


def test_burst_requires_move_volume_and_close_location():
    s = mk(fade=False)
    sr = Series5m(s.to_1m())
    t = s.close_ms(I)
    assert evaluate_burst(sr, I, t)[0] == BURST
    # hacim yetersiz
    s2 = mk(fade=False)
    for k in range(I - 5, I + 1):
        s2.bars[k][4] = BASE_Q
    assert evaluate_burst(Series5m(s2.to_1m()), I, t)[0] == NO_BURST
    # hareket yetersiz
    s3 = Synth(1700)
    s3.burst(I, up=True, step=0.05, last_step=0.05)
    assert evaluate_burst(Series5m(s3.to_1m()), I, t)[0] == NO_BURST
    # kapanış konumu < 0.70 (son mum büyük alt fitil)
    s4 = mk(fade=False)
    b = s4.bars[I]
    s4.set5(I, b[0], b[3] + 0.5, b[0] - 0.03, b[3], b[4])
    assert evaluate_burst(Series5m(s4.to_1m()), I, t)[0] == NO_BURST
    # sıfır aralıklı mum geçmez
    s5 = mk(fade=False)
    c = s5.bars[I][3]
    s5.set5(I, c, c, c, c, s5.bars[I][4])
    s5.rechain(I + 1)
    assert evaluate_burst(Series5m(s5.to_1m()), I, t)[0] == NO_BURST


def test_burst_not_evaluable_without_1450_closed_bars_history():
    s = mk(fade=False)
    sr = Series5m(s.to_1m(drop_5m={I - 1450}))                 # gerekli aralığın İLK mumu eksik
    assert evaluate_burst(sr, I, s.close_ms(I))[0] == NOT_EVALUABLE
    sr2 = Series5m(s.to_1m(drop_5m={I - 1451}))                # aralığın bir ÖNCESİ: gerekmez
    assert evaluate_burst(sr2, I, s.close_ms(I))[0] == BURST
    s3 = Synth(1500)                                           # I−1450 < 0: geçmiş yetmez
    s3.burst(1449, up=True)
    assert evaluate_burst(Series5m(s3.to_1m()), 1449, s3.close_ms(1449))[0] == NOT_EVALUABLE


def test_trigger_must_close_strictly_beyond_previous_low():
    s = mk(fade=False)
    prev_low = s.bars[I][2]
    for by, expect in ((0.0, False), (0.0001, True)):
        s2 = mk(fade=False)
        s2.fade(I + 1, up=True, by=by)
        for k in range(I + 2, I + 8):                         # sonraki mumlar sakin: tesadüfen tetik üretmesin
            s2.quiet(k, s2.bars[k - 1][3])
        res, _, _ = run(s2)
        assert bool([e for e in res.events if e.outcome == TRIGGERED]) is expect, by
    assert prev_low == mk(fade=False).bars[I][2]


def test_trigger_down_burst_uses_previous_high():
    s = mk(up=False)
    res, _, _ = run(s)
    ev = [e for e in res.events if e.outcome == TRIGGERED][0]
    assert ev.side == "LONG" and ev.burst.i == I and ev.entry_ms == s.close_ms(I + 1)


def test_t3_new_extreme_cancels_even_if_bar_also_closes_below_previous_low():
    s = mk(fade=False)
    E = s.bars[I][1]
    prev = s.bars[I]
    s.set5(I + 1, prev[3], E + 0.01, prev[2] - 0.5, prev[2] - 0.2)   # yeni uç VE önceki düşüğün altında kapanış
    s.rechain(I + 2)
    res, _, _ = run(s)
    ev = by_i(res, I)[0]
    assert ev.outcome == CANCELLED and ev.end_ms == s.close_ms(I + 1)
    assert not [e for e in res.events if e.outcome == TRIGGERED and e.burst.i == I]
    # uç tam E'ye eşitse yeni uç DEĞİL (> E gerekir)
    s2 = mk(fade=False)
    s2.set5(I + 1, prev[3], E, prev[2] - 0.5, prev[2] - 0.2)
    s2.rechain(I + 2)
    res2, _, _ = run(s2)
    assert by_i(res2, I)[0].outcome == TRIGGERED


def test_t4_expiry_after_six_bars_without_trigger():
    s = mk(fade=False)
    around = s.bars[I][3]
    for k in range(I + 1, I + 7):
        s.quiet(k, around)
    res, _, _ = run(s)
    ev = by_i(res, I)[0]
    assert ev.outcome == EXPIRED and ev.end_ms == s.close_ms(I + 6)
    assert trace_at(res, s.close_ms(I + 6), "T4")


def test_trigger_on_sixth_bar_still_counts_seventh_does_not():
    for trig_bar, expect in ((I + 6, TRIGGERED), (I + 7, EXPIRED)):
        s = mk(fade=False)
        around = s.bars[I][3]
        for k in range(I + 1, trig_bar):
            s.quiet(k, around)
        s.fade(trig_bar, up=True)
        res, _, _ = run(s)
        assert by_i(res, I)[0].outcome == expect


def test_t5_retrace_boundary_is_strictly_greater_than_040():
    assert retrace_is_late(100.0, 96.0, 10.0) is False          # tam 0.40: LATE DEĞİL
    assert retrace_is_late(100.0, 95.9, 10.0) is True and retrace_is_late(100.0, 96.1, 10.0) is False
    assert retrace_is_late(96.0, 100.0, 10.0) is False          # yön simetrik (aşağı burst)


def test_t5_late_when_retrace_above_040_boundary_exact():
    s = mk(fade=False)
    ev0 = by_i(run(s)[0], I)[0]
    E, B = ev0.burst.extreme, ev0.burst.size
    prev = s.bars[I]
    for r, expect in ((0.4 - 1e-6, TRIGGERED), (0.4 + 1e-6, LATE)):
        s2 = mk(fade=False)
        c = E - r * B
        assert c < prev[2]
        s2.set5(I + 1, prev[3], prev[3], c - 0.01, c)
        s2.rechain(I + 2)
        res, _, _ = run(s2)
        assert by_i(res, I)[0].outcome == expect, r


# ---------------------------------------------------------------- CD-1, CD-3, CD-6, CD-2, CD-4: soğuma
def gate_variants():
    """Her biri ilk olayı TEK bir kapıyla reddeden girdi varyantı: (etiket, SymbolInput kurucu)."""
    s = lambda **kw: mk(**kw)
    return s


def second_burst(s, i_end):
    s.burst(i_end, up=True)
    return s


def test_cd3_boundary_burst_at_entry_plus_55_is_blocked_and_at_plus_60_detected():
    # ilk olay: tetik I+1 kapanışı = entry_ms. +60 dk = 12 mum sonra = I+13 kapanışı.
    s_a = mk()
    second_burst(s_a, I + 12)                         # entry + 55 dk'da kapanan burst: ENGELLİ
    res_a, _, _ = run(s_a)
    assert not [e for e in res_a.events if I + 2 <= e.burst.i <= I + 12]
    assert res_a.blocked_by_cooldown >= 1
    s_b = mk()
    second_burst(s_b, I + 13)                         # entry + 60 dk'da kapanan burst: TESPİT EDİLİR
    res_b, _, _ = run(s_b)
    t60 = s_b.close_ms(I + 13)
    assert [e for e in res_b.events if e.burst.i == I + 13]
    assert trace_at(res_b, t60, "T8") and trace_at(res_b, t60, "T1")      # aynı kapanışta: önce T8, sonra T1 (adım 1 → adım 3)
    entry = by_i(res_b, I)[0].entry_ms
    assert t60 == entry + COOLDOWN_MS


def test_cd6_transition_order_and_cooldown_starts_exactly_at_entry():
    s = mk()
    res, _, _ = run(s)
    ev = [e for e in res.events if e.outcome == TRIGGERED][0]
    seq = [x for x in res.trace if x[0] == ev.entry_ms]
    assert [x[1] for x in seq][-2:] == ["T2", "T7"] and seq[-1][3] == "COOLDOWN"
    assert in_cooldown_window(ev.entry_ms, ev.entry_ms) and not in_cooldown_window(ev.entry_ms, ev.entry_ms + COOLDOWN_MS)
    assert in_cooldown_window(ev.entry_ms, ev.entry_ms + COOLDOWN_MS - 1) and not in_cooldown_window(ev.entry_ms, ev.entry_ms - 1)
    assert [x for x in res.trace if x[1] == "T8"][0][0] == ev.entry_ms + COOLDOWN_MS


def test_cd1_rejected_by_each_gate_still_cooldown_and_blocks_second_burst():
    """CD-1: ilk TRIGGERED olay G1…G8'in her biriyle ayrı ayrı reddedilir; yine de 60 dk COOLDOWN başlar (T7), 2. burst tespit edilmez."""
    from app.research.h1.windows import Phase
    import h1_synth as hs

    def result(variant):
        s = hs.Synth(1700, qscale=0.2 if variant == "G2" else 1.0)
        s.burst(I, up=True)
        s.fade(I + 1, up=True, by={"G6": 0.9, "G7": 0.4}.get(variant, 0.05))
        s.burst(I + 12, up=True)
        entry = s.close_ms(I + 1)
        spread = None
        if variant in ("G4", "G5") or True:
            ok = {s.close_ms(I + 1) - 60_000: MinuteSpread(20, s.close_ms(I + 1) - 1_000, 9.0 if variant == "G5" else 1.0)}
            spread = None if variant == "G4" else ok
        hist = history_ok()
        if variant == "G3":
            from app.research.h1.history import HistoryInfo
            hist = HistoryInfo("SYMUSDT", "UNKNOWN_NO_FILE", None, None, None, 0)
        fe = entry if variant != "G8" else None
        inp = make_input(s, history=hist, funding_entry_ms=fe, funding_next_in_min=30 if variant == "G8b" else 300,
                         spread=spread, drop_1m_ms={entry} if variant == "G1" else ())
        phase = make_phase(s, 1460, mode="MEASURED" if variant in ("G4", "G5") else "ASSUMED")
        return s, inp, phase

    expect = {"G1": "NO_DATA", "G2": "LIQUIDITY", "G3": "HISTORY_UNKNOWN", "G4": "NO_SPREAD", "G5": "SPREAD_GATE", "G6": "GEOMETRY", "G7": "NET_RR",
              "G8": "NO_FUNDING_DATA", "G8b": "FUNDING_WINDOW"}
    for variant, label in expect.items():
        s, inp, phase = result(variant)
        sr = Series5m(inp.bars_1m)
        res = run_events("SYM", sr, phase)
        ev = [e for e in res.events if e.outcome == TRIGGERED]
        assert ev, variant
        # T7 tam entry_ms'de, kapı sonucundan bağımsız
        assert trace_at(res, ev[0].entry_ms, "T7"), variant
        assert [x for x in res.trace if x[1] == "T8"][0][0] == ev[0].entry_ms + COOLDOWN_MS
        if variant != "G1":                         # G1'de eksik 5m mum 1.450 mum boyunca burst'ü değerlendirilemez kılar; engelleme diğer varyantlarda gözlenir
            assert not [e for e in res.events if I + 2 <= e.burst.i <= I + 12], variant
            assert res.blocked_by_cooldown >= 1, variant
        out = run_count(phase, [inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256="x" * 64)
        assert out.report["rejections_by_reason"][label] == 1, (variant, out.report["rejections_by_reason"])


def test_cd2_event_stream_independent_of_every_gate_input():
    """CD-2/CD-11: TRIGGERED kimlikleri; spread/likidite/yaş/funding girdileri değişince DEĞİŞMEZ (yalnız etiketler)."""
    ids = []
    for qscale, hist_ok, f_known, spread_ok in ((1.0, True, True, True), (0.2, False, False, False), (1.0, True, False, True), (0.5, True, True, False)):
        s = Synth(1700, qscale=qscale)
        s.burst(I, up=True)
        s.fade(I + 1, up=True)
        entry = s.close_ms(I + 1)
        from app.research.h1.history import HistoryInfo
        hist = history_ok() if hist_ok else HistoryInfo("SYMUSDT", "UNKNOWN_UNREADABLE", None, None, None, 0)
        sp = {entry - 60_000: MinuteSpread(20, entry - 500, 1.0)} if spread_ok else None
        inp = make_input(s, history=hist, funding_entry_ms=entry if f_known else None, spread=sp)
        for mode in ("MEASURED", "ASSUMED"):
            out = run_count(make_phase(s, 1460, mode=mode), [inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256="x" * 64)
            ids.append(out.debug["triggered_identities"])
    assert all(i == ids[0] for i in ids) and len(ids[0]) == 1


def test_cd4_terminal_states_start_no_cooldown():
    """CD-4: CANCELLED, EXPIRED, LATE ve NO_DATA (T9) soğuma BAŞLATMAZ (T7 yok); sonraki kapanışta sembol IDLE."""
    # CANCELLED
    res, s_, _ = None, None, None
    s = mk(fade=False)
    E = s.bars[I][1]
    s.set5(I + 1, s.bars[I][3], E + 0.1, s.bars[I][3] - 0.01, E + 0.05)
    s.rechain(I + 2)
    r, _, _ = run(s)
    assert by_i(r, I)[0].outcome == CANCELLED and not [x for x in r.trace if x[1] == "T7"]
    # EXPIRED
    s = mk(fade=False)
    for k in range(I + 1, I + 7):
        s.quiet(k, s.bars[I][3])
    r, _, _ = run(s)
    assert by_i(r, I)[0].outcome == EXPIRED and not [x for x in r.trace if x[1] == "T7"]
    # LATE
    s = mk(fade=False)
    s.fade(I + 1, up=True, by=1.3)
    r, _, _ = run(s)
    assert by_i(r, I)[0].outcome == LATE and not [x for x in r.trace if x[1] == "T7"]
    # NO_DATA
    s = mk(fade=False)
    r, _, _ = run_with_missing(s, I + 2)
    assert by_i(r, I)[0].outcome == NO_DATA and not [x for x in r.trace if x[1] == "T7"]


def run_with_missing(s, missing_idx, first=1460):
    phase = make_phase(s, first)
    sr = Series5m(s.to_1m(drop_5m={missing_idx}))
    return run_events("SYM", sr, phase), sr, phase


# ---------------------------------------------------------------- T9 / T10 (CD-10, CD-11)
def test_cd10_no_data_state_t9_t10():
    s = mk(fade=False)
    s.fade(I + 3, up=True)                                    # I+3'te tetik koşulu OLURDU; ama I+2 mumu eksik
    res, sr, ph = run_with_missing(s, I + 2)
    ev = by_i(res, I)[0]
    t9 = s.close_ms(I + 2)
    assert ev.outcome == NO_DATA and ev.end_ms == t9                       # eksik mumun nominal kapanışında
    assert trace_at(res, t9, "T9")
    assert not [e for e in res.events if e.outcome == TRIGGERED]           # sonradan tetik koşulu sağlansa da DEVAM ETMEZ
    assert not [x for x in res.trace if x[1] == "T7"]                      # soğuma yok
    assert trace_at(res, t9 + BAR_5M_MS, "T10")                            # bir sonraki 5m kapanışta IDLE
    assert not [x for x in res.trace if x[0] == t9 and x[1] == "T1"]       # T9 kapanışında burst tespiti yok
    assert not [e for e in res.events if e.burst.i > I]                    # (eksik mum tabanı 1.450 mum bozduğundan) yeni olay da yok


def test_cd11_missing_bar_after_trigger_does_not_make_event_no_data():
    s = mk()
    res, sr, ph = run_with_missing(s, I + 2)                               # tetik I+1'de; I+2 giriş mumu eksik
    ev = by_i(res, I)[0]
    assert ev.outcome == TRIGGERED and trace_at(res, ev.entry_ms, "T7")
    out = run_count(make_phase(s, 1460), [make_input(s, drop_5m={I + 2}, funding_entry_ms=ev.entry_ms)], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256="x" * 64)
    assert out.report["rejections_by_reason"]["NO_DATA"] == 1              # G1 kapı etiketi (durum NO_DATA'dan AYRI)
    assert out.report["events"]["pending_ended_no_data"] == 0


# ---------------------------------------------------------------- CD-12 … CD-17
def test_cd12_cancelled_returns_to_idle_and_same_close_new_burst():
    s = mk()
    res, sr, ph = run(s)
    # doğal senaryo: I−2'de başlayan olay I−1'de CANCELLED; T6 + yeni burst (T1) AYNI kapanışta (I)
    cancelled = [e for e in res.events if e.outcome == CANCELLED][0]
    t0 = cancelled.end_ms
    assert not [x for x in res.trace if x[0] == t0 and x[1] == "T1"]       # terminal kapanışta burst tespiti yok
    t1 = t0 + BAR_5M_MS
    assert trace_at(res, t1, "T6") and trace_at(res, t1, "T1")
    idx = {x[1]: n for n, x in enumerate(res.trace) if x[0] == t1}
    assert idx["T6"] < idx["T1"]
    new = [e for e in res.events if e.burst.close_ms == t1][0]
    assert new is not cancelled and new.burst.i != cancelled.burst.i
    assert not [x for x in res.trace if x[1] == "T7" and x[0] <= t1]       # soğuma başlamadı


def test_cd13_expired_returns_to_idle_and_same_close_new_burst():
    s = mk(fade=False)
    around = s.bars[I][3]
    for k in range(I + 1, I + 7):
        s.quiet(k, around)
    px = s.bars[I + 6][3]                                                   # I+7: büyük aşağı mum + büyük hacim → burst tam T6 kapanışında
    s.set5(I + 7, px, px + 0.01, px - 1.63, px - 1.6, 1_500_000.0)
    s.rechain(I + 8)
    res, _, _ = run(s)
    old = by_i(res, I)[0]
    assert old.outcome == EXPIRED
    t1 = old.end_ms + BAR_5M_MS
    assert trace_at(res, t1, "T6") and trace_at(res, t1, "T1") and by_i(res, I + 7)[0].side == "LONG"
    assert not [x for x in res.trace if x[0] == old.end_ms and x[1] == "T1"]


def test_cd14_late_returns_to_idle_and_same_close_new_burst():
    s = mk(fade=False)
    s.fade(I + 1, up=True, by=1.3)                                         # LATE
    px = s.bars[I + 1][3]
    s.set5(I + 2, px, px + 0.01, px - 3.23, px - 3.2, 1_500_000.0)
    s.rechain(I + 3)
    res, _, _ = run(s)
    old = by_i(res, I)[0]
    assert old.outcome == LATE
    t1 = old.end_ms + BAR_5M_MS
    assert trace_at(res, t1, "T6") and trace_at(res, t1, "T1") and by_i(res, I + 2)


def test_cd15_no_data_to_idle_t10_and_why_same_close_burst_cannot_be_built():
    """CD-15: T10 zamanlaması doğru. AMA metindeki 'T10 sonrası aynı kapanışta burst' senaryosu kurulamaz: eksik mum (i+k) bir sonraki kapanışın 6'lı burst penceresinde
    ve 1.450'lik tabanında yer alır; §4'e göre eksik mumu gerektiren her hesap NO_DATA → burst DEĞERLENDİRİLEMEZ. Test bu çelişkiyi belgeler (raporda bildirildi)."""
    s = mk(fade=False)
    res, sr, ph = run_with_missing(s, I + 2)
    t9 = s.close_ms(I + 2)
    t10 = t9 + BAR_5M_MS
    assert trace_at(res, t10, "T10")
    j = sr.idx_closing_at(t10)
    assert evaluate_burst(sr, j, t10)[0] == NOT_EVALUABLE                    # eksik mum penceredeyken kurulamaz
    # eksik mum penceresi tamamen çıkana (6 mum) değil, 1.450 mum geçene kadar değerlendirilemez (§4 tabanı)
    assert evaluate_burst(sr, I + 2 + 6, s.close_ms(I + 2 + 6))[0] == NOT_EVALUABLE


def test_cd16_no_burst_stays_idle_then_normal_detection_later_and_not_evaluable_leaves_idle():
    # CANCELLED kolu: t0+5'te burst geçmez (sakin), t0+10'da burst normal tespit edilir
    s = mk(fade=False)
    E = s.bars[I][1]
    s.set5(I + 1, s.bars[I][3], E + 0.1, s.bars[I][3] - 0.01, E + 0.05)    # CANCELLED @ I+1
    s.set5(I + 2, E + 0.05, E + 0.06, E + 0.04, E + 0.05)
    s.rechain(I + 3)
    px = s.bars[I + 2][3]
    s.set5(I + 3, px, px + 0.01, px - 3.23, px - 3.2, 1_500_000.0)         # I+3 = t0+10: büyük aşağı burst
    s.rechain(I + 4)
    res, _, _ = run(s)
    t0 = s.close_ms(I + 1)
    cancelled = [e for e in res.events if e.outcome == CANCELLED and e.end_ms == t0]
    assert cancelled
    assert trace_at(res, t0 + BAR_5M_MS, "T6") and not trace_at(res, t0 + BAR_5M_MS, "T1")
    assert by_i(res, I + 3) and trace_at(res, s.close_ms(I + 3), "T1")
    # EXPIRED ve LATE kolları aynı mantık (T6'dan sonra IDLE kalır): T6 var, T1 yok
    s2 = mk(fade=False)
    for k in range(I + 1, I + 7):
        s2.quiet(k, s2.bars[I][3])
    r2, _, _ = run(s2)
    t_exp = s2.close_ms(I + 6)
    assert trace_at(r2, t_exp + BAR_5M_MS, "T6") and not trace_at(r2, t_exp + BAR_5M_MS, "T1")
    s3 = mk(fade=False)
    s3.fade(I + 1, up=True, by=1.3)
    r3, _, _ = run(s3)
    assert trace_at(r3, s3.close_ms(I + 1) + BAR_5M_MS, "T6") and not trace_at(r3, s3.close_ms(I + 1) + BAR_5M_MS, "T1")
    # NO_DATA kolu: değerlendirilemeyen burst olay yaratmaz, sembol IDLE kalır
    s4 = mk(fade=False)
    r4, sr4, _ = run_with_missing(s4, I + 2)
    assert not [e for e in r4.events if e.burst.i > I]


def test_cd17_terminal_events_are_never_restarted():
    # EXPIRED: I+7'de eski olayın koşulunu sağlayacak bir düşüş; eski olay TRIGGERED OLMAZ
    s = mk(fade=False)
    for k in range(I + 1, I + 7):
        s.quiet(k, s.bars[I][3])
    s.fade(I + 7, up=True)
    res, _, _ = run(s)
    assert by_i(res, I)[0].outcome == EXPIRED and not [e for e in res.events if e.outcome == TRIGGERED and e.burst.i == I]
    # CANCELLED: sonraki mum koşulu sağlasa da devam yok
    s = mk(fade=False)
    E = s.bars[I][1]
    s.set5(I + 1, s.bars[I][3], E + 0.1, s.bars[I][3] - 0.01, E + 0.05)
    s.rechain(I + 2)
    s.fade(I + 2, up=True)
    res, _, _ = run(s)
    assert by_i(res, I)[0].outcome == CANCELLED and not [e for e in res.events if e.outcome == TRIGGERED and e.burst.i == I]
    # LATE: sonraki mum daha az geri çekilmeyle koşulu sağlasa da devam yok
    s = mk(fade=False)
    s.fade(I + 1, up=True, by=1.3)
    s.fade(I + 2, up=True, by=0.05)
    res, _, _ = run(s)
    assert by_i(res, I)[0].outcome == LATE and not [e for e in res.events if e.outcome == TRIGGERED and e.burst.i == I]
    # NO_DATA: eksik mumdan sonra koşul sağlansa da devam yok (CD-10 ile aynı)
    s = mk(fade=False)
    s.fade(I + 3, up=True)
    res, _, _ = run_with_missing(s, I + 2)
    assert by_i(res, I)[0].outcome == NO_DATA and not [e for e in res.events if e.outcome == TRIGGERED]


def test_window_end_pending_is_reported_not_resolved():
    """Protokol, karar penceresi sonunda hâlâ PENDING olan olayı adlandırmaz: sayaçla raporlanır, çözülmez (raporda bildirildi)."""
    s = mk(fade=False)
    res, _, _ = run(s, last=I + 2)                                      # son karar kapanışı I+2'den önce biter
    assert res.unresolved_at_window_end == 1 and by_i(res, I)[0].outcome == "UNRESOLVED_AT_WINDOW_END"
