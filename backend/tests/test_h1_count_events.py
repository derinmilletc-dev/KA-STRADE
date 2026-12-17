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


def test_cd15_no_data_to_idle_t10_not_evaluable_while_missing_bar_in_range():
    """CD-15 (LOCK'lu v13, V13-A1/V13-A2, §10.9): NO_DATA (T9) sonrası T10 bir sonraki 5m kapanışta (t0 + 5 dk) sembolü IDLE'e döndürür. Bu kapanışta burst testi §4'e göre
    yapılır: eksik 5m mum aralıkta (i−1450 … i) olduğu için sonuç NOT_EVALUABLE'dır (olay yok, sembol IDLE kalır); aralık eksik mumu içerdiği her sonraki kapanışta da aynıdır.
    Test, T10 sonrası AYNI kapanışta yeni burst bulunmasını ŞART KOŞMAZ. 'Soğuma başlamaz' CD-4/CD-10'da, 'ilk değerlendirilebilir kapanış' test_h1_count_v13.py'de doğrulanır."""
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


def test_window_end_pending_event_is_reported_as_unresolved_at_window_end_and_not_resolved():
    """§5.3 (LOCK'lu v13, V13-F1/V13-K3): karar penceresi sonunda hâlâ PENDING olan olay UNRESOLVED_AT_WINDOW_END olarak raporlanır; ayrı sayacı vardır, çözülmez
    (TRIGGERED/aday/işlem olmaz) ve başka pencereye taşınmaz. Sayım ve taşınmama ayrıntıları test_h1_count_v13.py'dedir."""
    s = mk(fade=False)
    res, _, _ = run(s, last=I + 2)                                      # son karar kapanışı I+2'den önce biter
    assert res.unresolved_at_window_end == 1 and by_i(res, I)[0].outcome == "UNRESOLVED_AT_WINDOW_END"


def test_me7a_entry_slot_missing_candidate_is_rejected_at_g1_and_never_a_candidate():
    """ME-7a (§10.10/§10.11, COUNT): giriş dakikası mumu (slot e) eksik olan olay G1'de (`NO_DATA`) reddedilir ve asla aday/yürütülen işlem olmaz.
    Aday sayısı 0, A-pop ve aday kimlik listeleri boştur; TRIGGERED olay yine vardır ve soğuma başlar (T7, olay akışı kapıdan bağımsız). ME-7b (çıkış, INV-X1) PERFORMANCE'tadır."""
    s = mk()
    res0 = run_events("SYMUSDT", Series5m(s.to_1m()), make_phase(s, 1460))                 # run_count ile AYNI sembol adı: kimlikler "SYMUSDT|entry_ms|side"
    ev0 = [e for e in res0.events if e.outcome == TRIGGERED][0]
    assert ev0.symbol == "SYMUSDT"
    entry = ev0.entry_ms
    inp = make_input(s, symbol="SYMUSDT", funding_entry_ms=entry, drop_1m_ms={entry})                      # giriş dakikasının 1m mumu yok
    assert entry not in inp.bars_1m
    out = run_count(make_phase(s, 1460, mode="MEASURED"), [inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256="x" * 64)
    rep = out.report
    assert rep["rejections_by_reason"]["NO_DATA"] == 1 and sum(rep["rejections_by_reason"].values()) == 1      # G1 reddi, başka ret yok (G2+ değerlendirilmedi)
    assert rep["candidates"] == 0 and rep["candidates_by_symbol"] == {} and rep["distinct_candidate_days"] == 0
    assert out.candidate_identities == [] and out.apop_identities == []                    # asla aday değil; G1'i geçmediği için A-pop'ta da değil
    assert rep["dev"]["n_apop"] == 0
    assert rep["events"]["triggered"] == 1 and out.debug["triggered_identities"] == [ev0.identity]    # olay akışı değişmedi (kapı sonucundan bağımsız)
    (ev, g), = [(e, g) for e, g in out.debug["events"]["SYMUSDT"] if e.outcome == TRIGGERED]
    assert g.label == "NO_DATA" and not g.passed_g1_g4 and not g.passed_g1_g7
    sr = Series5m(inp.bars_1m)
    resm = run_events("SYMUSDT", sr, make_phase(s, 1460))
    assert trace_at(resm, entry, "T7")                                                     # soğuma tam entry_ms'de başlar


# ---------------------------------------------------------------- B6 (CD-1a): G1 reddi için iki akışlı test + kapı bağımsızlığı (yapısal)
def test_cd1a_g1_rejected_event_two_streams_same_identity_t7_t8_and_second_burst_blocked_in_full_stream():
    """CD-1 (G1 kolu, §10.9; LOCK'lu v13). Tek akışta G1 reddi ile 2. burst'un cooldown'la ENGELLENMESİ birlikte gözlenemez: giriş dakikası silinince giriş 5m mumu da yok olur ve
    sonraki 1.450 kapanışta burst NOT_EVALUABLE olur (§4, V13-A1). Bu yüzden iki akış karşılaştırılır:
    (a) TAM akış: 2. burst (I+12) gerçekten BURST'tür ama T7/T8 penceresinde olduğu için olay oluşmaz (blocked_by_cooldown >= 1);
    (b) giriş dakikası SİLİNMİŞ akış: aynı olay G1 → NO_DATA ile reddedilir; olay kimliği (symbol|entry_ms|side) ve T2/T7/T8 zamanları (a) ile AYNIDIR."""
    from app.research.h1.funding import normalize_rows
    from app.research.h1.gates import evaluate_gates

    s = Synth(1700)
    s.burst(I, up=True)
    s.fade(I + 1, up=True, by=0.05)
    s.burst(I + 12, up=True)
    entry = s.close_ms(I + 1)
    phase = make_phase(s, 1460)
    sr_a = Series5m(s.to_1m())
    sr_b = Series5m(s.to_1m(drop_1m_ms={entry}))
    res_a = run_events("SYMUSDT", sr_a, phase)
    res_b = run_events("SYMUSDT", sr_b, phase)
    (ev_a,) = [e for e in res_a.events if e.outcome == TRIGGERED]
    (ev_b,) = [e for e in res_b.events if e.outcome == TRIGGERED]
    # aynı olay kimliği ve giriş zamanı
    assert ev_a.identity == ev_b.identity == f"SYMUSDT|{entry}|SHORT" and ev_a.entry_ms == ev_b.entry_ms == entry
    # T2/T7/T8 zamanları iki akışta aynı; T7 tam entry_ms'de, T8 entry_ms + 60 dk'da
    def cd(res):
        return [(x[0], x[1]) for x in res.trace if x[1] in ("T2", "T7", "T8")]
    assert cd(res_a) == cd(res_b)
    assert (entry, "T7") in cd(res_a) and (entry + COOLDOWN_MS, "T8") in cd(res_a)
    # (a) tam akış: 2. burst gerçek ve pencerede; cooldown onu engeller
    t2 = s.close_ms(I + 12)
    assert entry <= t2 < entry + COOLDOWN_MS
    assert evaluate_burst(sr_a, I + 12, t2)[0] == BURST
    assert not [e for e in res_a.events if I + 2 <= e.burst.i <= I + 12] and res_a.blocked_by_cooldown >= 1
    # (b) silinmiş akış: 2. burst değerlendirilemez (tek akışta engelleme gözlenemeyişinin nedeni) ve aynı olay G1'de NO_DATA
    assert evaluate_burst(sr_b, I + 12, t2)[0] == NOT_EVALUABLE
    norm = normalize_rows(funding_rows(entry, next_in_min=300))
    g_a = evaluate_gates(ev_a, sr_a, phase, history_ok(), norm, True, None, 2.0)
    g_b = evaluate_gates(ev_b, sr_b, phase, history_ok(), norm, True, None, 2.0)
    assert g_b.label == "NO_DATA" and not g_b.passed_g1_g4 and not g_b.passed_g1_g7
    assert g_a.label != "NO_DATA"                                        # fark yalnız eksik giriş dakikasından gelir


def test_cd1b_run_events_has_no_gate_dependency_signature_and_imports():
    """CD-1 (§5.3: olay akışı kapı sonucundan bağımsız). run_events yalnız (symbol, sr, phase) alır; events.py kapı/spread/funding/history/count modüllerini içe aktarmaz ve
    kapı adlarını (evaluate_gates, GateOutcome) kullanmaz. Böylece G1…G8 sonucu T7/T8'i ve cooldown engellemesini DEĞİŞTİREMEZ."""
    import ast
    import inspect

    from app.research.h1 import events as E

    assert list(inspect.signature(E.run_events).parameters) == ["symbol", "sr", "phase"]
    tree = ast.parse(inspect.getsource(E))
    imported = set()
    for n in ast.walk(tree):
        if isinstance(n, ast.ImportFrom):
            imported.add((n.module or "").split(".")[-1])
            imported.update(a.name for a in n.names)
        elif isinstance(n, ast.Import):
            imported.update(a.name.split(".")[-1] for a in n.names)
    assert not imported & {"gates", "spread", "funding", "history", "count", "evaluate_gates", "GateOutcome"}
    used = {n.id for n in ast.walk(tree) if isinstance(n, ast.Name)} | {n.attr for n in ast.walk(tree) if isinstance(n, ast.Attribute)}
    assert not used & {"evaluate_gates", "GateOutcome", "passed_g1_g4", "passed_g1_g7"}


# ---------------------------------------------------------------- B7 (CD-16): EXPIRED / LATE t0+5 ve t0+10; NO_DATA kolu (OPEN-B7-1, kullanıcı kararı)
def _cd16_arm(kind):
    """Terminal duruma ulaşan olay + t0+10'da (normal) büyük aşağı burst. Dönüş: (s, t0, i5, i10); i5/i10 = t0+5 / t0+10 kapanışlarının mum indeksi."""
    s = mk(fade=False)
    if kind == "EXPIRED":
        around = s.bars[I][3]
        for k in range(I + 1, I + 8):                          # 6 sakin mum → EXPIRED @ I+6 (t0); I+7 de sakin (t0+5)
            s.quiet(k, around)
        t0, i5, i10 = s.close_ms(I + 6), I + 7, I + 8
    else:
        s.fade(I + 1, up=True, by=1.3)                         # LATE @ I+1 (t0)
        s.quiet(I + 2, s.bars[I + 1][3])                       # t0+5: sakin
        t0, i5, i10 = s.close_ms(I + 1), I + 2, I + 3
    px = s.bars[i10 - 1][3]
    s.set5(i10, px, px + 0.01, px - 3.23, px - 3.2, 1_500_000.0)   # t0+10: büyük aşağı mum + büyük hacim
    s.rechain(i10 + 1)
    return s, t0, i5, i10


@pytest.mark.parametrize("kind,state", [("EXPIRED", EXPIRED), ("LATE", LATE)])
def test_cd16_expired_and_late_t0_plus_5_idle_without_burst_and_t0_plus_10_normal_detection(kind, state):
    """CD-16 (§10.9; LOCK'lu v13), EXPIRED ve LATE kolları ayrı ayrı: t0+5'te burst geçmez → T6 var, T1 yok, olay yok, soğuma yok (sembol IDLE);
    t0+10'da büyük aşağı burst IDLE durumundan NORMAL tespit edilir (T1 tam o kapanışta, olay kimliği LONG)."""
    s, t0, i5, i10 = _cd16_arm(kind)
    res, _, _ = run(s)
    old = by_i(res, I)[0]
    assert old.outcome == state and old.end_ms == t0
    t5, t10 = t0 + BAR_5M_MS, t0 + 2 * BAR_5M_MS
    assert t5 == s.close_ms(i5) and t10 == s.close_ms(i10)
    assert trace_at(res, t5, "T6") and not trace_at(res, t5, "T1")           # t0+5: IDLE'e dönüş, burst yok
    assert not by_i(res, i5)
    assert not [x for x in res.trace if x[1] in ("T7", "T8") and x[0] <= t10]  # soğuma yok
    new = by_i(res, i10)
    assert len(new) == 1 and new[0].side == "LONG" and new[0].burst.close_ms == t10
    t1 = trace_at(res, t10, "T1")
    assert len(t1) == 1 and t1[0][2] == "IDLE"                                # t0+10: IDLE → PENDING (normal tespit)


def test_cd16_no_data_arm_stays_idle_not_evaluable_no_event_no_cooldown_and_no_positive_burst_expected():
    """CD-16 NO_DATA kolu (§10.9; V13-A1; kullanıcı kararı OPEN-B7-1, 2026-12-17): NO_DATA CANCELLED/EXPIRED/LATE'ten FARKLIDIR. Eksik 5m mum 1.451 barlık aralıkta kaldıkça t0+10'da
    pozitif burst tespiti BEKLENMEZ: burst NOT_EVALUABLE kalır, sembol IDLE kalır, yeni olay ve soğuma oluşmaz. Aynı veride eksik mum olmasaydı t0+10'daki mum BURST olurdu (kontrol).
    İlk tamamen değerlendirilebilir kapanıştan itibaren normal değerlendirme test_h1_count_v13.py'de doğrulanır."""
    s = mk(fade=False)
    t0, t5, t10 = s.close_ms(I + 2), s.close_ms(I + 3), s.close_ms(I + 4)
    px = s.bars[I + 3][3]
    s.set5(I + 4, px, px + 0.01, px - 3.23, px - 3.2, 1_500_000.0)            # t0+10'da burst olacak mum
    s.rechain(I + 5)
    assert evaluate_burst(Series5m(s.to_1m()), I + 4, t10)[0] == BURST          # kontrol: eksik mum olmasa BURST
    res, sr, _ = run_with_missing(s, I + 2)
    old = by_i(res, I)[0]
    assert old.outcome == NO_DATA and old.end_ms == t0 and trace_at(res, t0, "T9")
    assert trace_at(res, t5, "T10") and not trace_at(res, t5, "T1")           # t0+5: IDLE'e dönüş (T10), burst yok
    assert evaluate_burst(sr, I + 3, t5)[0] == NOT_EVALUABLE                   # t0+5: değerlendirilemez
    assert evaluate_burst(sr, I + 4, t10)[0] == NOT_EVALUABLE                  # t0+10: eksik mum aralıkta → pozitif tespit YOK
    assert not [e for e in res.events if e.burst.i > I]                        # yeni olay yok
    assert not [x for x in res.trace if x[0] > t5]                             # T10'dan sonra hiçbir geçiş yok: sembol IDLE kalır
    assert not [x for x in res.trace if x[1] in ("T7", "T8")] and res.blocked_by_cooldown == 0   # soğuma yok
