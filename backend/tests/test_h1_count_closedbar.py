"""H1 COUNT: kapalı-mum kuralı CT-1…CT-9 (protokol §10.7), H1 karar yolunda. Yalnız SENTETİK veri; piyasa verisi, ağ, Binance yok."""
import copy
import math

import pytest

from app.research.h1.bars import LookAheadError, Series5m
from app.research.h1.constants import BAR_5M_MS, COOLDOWN_MS
from app.research.h1.events import BURST, NO_BURST, NOT_EVALUABLE, TRIGGERED, evaluate_burst, run_events
from app.research.h1.funding import normalize_rows
from app.research.h1.gates import evaluate_gates
from h1_synth import Synth, funding_rows, history_ok, make_phase

I_BURST = 1500


def base():
    s = Synth(1700)
    s.burst(I_BURST, up=True)
    s.fade(I_BURST + 1, up=True)
    return s


def triggered(res):
    return [e for e in res.events if e.outcome == TRIGGERED]


def test_ct1_1m_boundary_closed_is_usable():
    """CT-1: açılışı t−60000 olan 1m mum t'de kullanılabilir (beşinci 1m ile biten 5m mum t'de kapanır)."""
    s = base()
    sr = Series5m(s.to_1m())
    t = s.close_ms(I_BURST)
    last_1m_open = t - 60_000
    assert last_1m_open in sr.bars_1m
    sr.assert_closed(I_BURST, t)                     # hata vermez
    assert evaluate_burst(sr, I_BURST, t)[0] == BURST


def _stream(res):
    return [(e.identity, e.outcome, e.end_ms, e.entry_ms) for e in res.events]


def _cooldown_transitions(res, t):
    """T2, T7 (entry_ms'de) ve T8 (entry_ms + 60 dk'da) geçişleri."""
    return [x for x in res.trace if x[1] in ("T2", "T7", "T8") and x[0] <= t + COOLDOWN_MS]


def test_ct2_1m_open_at_decision_h1_path_entry_bar_exception():
    """CT-2 (§10.7, v13 istisnası; H1 karar yolu). Açılışı t_e olan giriş mumu için üç durum; HER ÜÇÜNDE olay akışı, T7 (soğuma tam entry_ms'de) ve T8 (entry_ms+60 dk) aynı kalır:
    (i) yüksek/düşük/kapanış/hacim değişimi → hiçbir şey değişmez (olay, T7, G1–G8 sonuçları, funding sayılarını belirleyen geçiş bayrakları);
    (ii) yalnız open değişimi → yalnız G6/G7 sonucu (ve F, D_s, D_t, reward, risk) değişebilir; G1–G5 ve G8 bayrakları aynı;
    (iii) giriş mumu silinirse → yalnız bu olayın kapı etiketi G1 NO_DATA olur; olay, entry_ms ve T7 aynı."""
    s = base()
    phase = make_phase(s, 1460)
    ref = Series5m(s.to_1m())
    r0 = run_events("SYM", ref, phase)
    ev = triggered(r0)[0]
    t = ev.entry_ms
    norm = normalize_rows(funding_rows(t, next_in_min=300))
    g0 = evaluate_gates(ev, ref, phase, history_ok(), norm, True, None, 2.0)
    cd0 = _cooldown_transitions(r0, t)
    assert [x[1] for x in cd0 if x[0] == t] == ["T2", "T7"] and cd0[-1][1] == "T8" and cd0[-1][0] == t + COOLDOWN_MS
    m0 = s.to_1m()
    o, h, l, c, q = m0[t]

    def variant(m):
        sr = Series5m(m)
        res = run_events("SYM", sr, phase)
        evs = triggered(res)
        assert len(evs) == 1
        return sr, res, evs[0]

    # (i) high, low, close, volume
    m1 = dict(m0)
    m1[t] = (o, h * 1.5, l * 0.5, c * 1.3, q * 50)
    sr1, r1, ev1 = variant(m1)
    assert _stream(r1) == _stream(r0) and _cooldown_transitions(r1, t) == cd0
    assert evaluate_gates(ev1, sr1, phase, history_ok(), norm, True, None, 2.0) == g0
    # (ii) yalnız open
    m2 = dict(m0)
    m2[t] = (o * 1.2, max(h, o * 1.2), min(l, o * 1.2), c, q)
    sr2, r2, ev2 = variant(m2)
    assert _stream(r2) == _stream(r0) and _cooldown_transitions(r2, t) == cd0
    g2 = evaluate_gates(ev2, sr2, phase, history_ok(), norm, True, None, 2.0)
    assert g2.label in ("GEOMETRY", "NET_RR")                          # yalnız G6/G7 etkilenir
    assert g2.passed_g1_g4 == g0.passed_g1_g4 and g2.funding_reason == g0.funding_reason   # G1–G5 değişmedi; G8'e ulaşılmadığı için funding bilgisi aynı
    # (iii) giriş mumu silinir
    m3 = {k: v for k, v in m0.items() if k != t}
    sr3 = Series5m(m3)
    r3 = run_events("SYM", sr3, phase)
    assert _stream(r3) == _stream(r0) and _cooldown_transitions(r3, t) == cd0
    g3 = evaluate_gates(triggered(r3)[0], sr3, phase, history_ok(), norm, True, None, 2.0)
    assert g3.label == "NO_DATA" and not g3.passed_g1_g4 and not g3.passed_g1_g7


def test_ct3_5m_boundary_closed_is_usable():
    s = base()
    sr = Series5m(s.to_1m())
    j = I_BURST
    sr.assert_closed(j, sr.close_ms(j))                                # open_time + 300000 == t
    sr.assert_closed(j, sr.close_ms(j) + 300_000)


def test_ct3_bar_closing_exactly_at_t_is_used_by_burst_evaluation_and_event_stream():
    """CT-3 (§10.7, gerçek değerlendirme sonucu): open_time = t_c − 300.000 olan 5m mum t_c'de KULLANILIR: evaluate_burst t_c'de BURST verir (burst.i = bu mum, close_ms = t_c),
    mumun kendi değeri bozulunca sonuç NO_BURST olur (mumun değeri gerçekten okunuyor) ve olay akışında T1 tam t_c'de oluşur (t_c − 5 dk'da değil). t_c − 1 ms'de okunamaz."""
    s = base()
    sr = Series5m(s.to_1m())
    j = I_BURST
    t_c = sr.close_ms(j)
    assert sr.open_ms(j) == t_c - 300_000
    status, burst = evaluate_burst(sr, j, t_c)
    assert status == BURST and burst.i == j and burst.close_ms == t_c
    with pytest.raises(LookAheadError):
        evaluate_burst(sr, j, t_c - 1)                                  # bir ms önce: mum henüz kapanmadı
    # aynı mumun kendi kapanış konumu bozulursa (diğer mumlar aynı) sonuç değişir → t_c'de bu mumun değeri kullanılıyor
    s2 = base()
    b = s2.bars[j]
    s2.set5(j, b[0], b[3] + 0.5, b[0] - 0.03, b[3], b[4])
    assert evaluate_burst(Series5m(s2.to_1m()), j, t_c)[0] == NO_BURST
    # olay akışı: T1 tam t_c'de
    res = run_events("SYM", sr, make_phase(s, 1460))
    assert len([x for x in res.trace if x[0] == t_c and x[1] == "T1"]) == 1
    assert not [x for x in res.trace if x[0] == t_c - BAR_5M_MS and x[1] == "T1"]
    (ev,) = [e for e in res.events if e.burst.i == j]
    assert ev.burst.close_ms == t_c


def test_ct4_forming_5m_bar_is_never_used():
    """CT-4: t, bir 5m mumun içindeyken (açılıştan +60..+240 sn) o mum okunamaz; içindeki hareket sonucu değiştirmez."""
    s = base()
    sr = Series5m(s.to_1m())
    j = I_BURST
    for k in range(1, 5):
        with pytest.raises(LookAheadError):
            sr.assert_closed(j, sr.open_ms(j) + k * 60_000)
        with pytest.raises(LookAheadError):
            evaluate_burst(sr, j, sr.open_ms(j) + k * 60_000)
    # burst benzeri hareket oluşan mumun içine konursa, bir önceki kapanışta (t = oluşan mumun açılışı) sonuç aynıdır
    t = sr.open_ms(I_BURST)
    before = evaluate_burst(sr, I_BURST - 1, t)
    m = dict(s.to_1m())
    for k in range(5):
        ts = t + k * 60_000
        o, h, l, c, q = m[ts]
        m[ts] = (o * 2, h * 2, l * 2, c * 2, q * 100)
    assert evaluate_burst(Series5m(m), I_BURST - 1, t) == before


def test_ct5_incomplete_5m_bar_is_absent_not_completed():
    s = base()
    drop = {s.open_ms(1495) + 4 * 60_000}                              # beşinci 1m yok
    sr = Series5m(s.to_1m(drop_1m_ms=drop))
    assert not sr.is_present(1495)
    assert evaluate_burst(sr, I_BURST, s.close_ms(I_BURST))[0] == NOT_EVALUABLE


def _same(x, y):
    return (math.isnan(x) and math.isnan(y)) or x == y


def test_ct6_future_perturbation_changes_nothing_at_t():
    """CT-6 (§10.7): t'den sonra kapanan tüm mumları değiştir / kaydır / sil → t'deki uygunluk, durum makinesi, ATR, hacim tabanı, 24 sa toplamı ve burst testi aynı.
    t = tetik kapanışı = karar penceresinin SON değerlendirilen kapanışı (pencere sonu HARİÇ olduğundan last_bar = I+2). Bozulan mumlar: kapanışı t'den SONRA olanlar
    (giriş mumu dahil). Giriş mumunun kapı (G1–G8) beklentileri CT-2'de sınanır; burada kapı yoktur, yalnız olay akışı/seriler vardır."""
    s = base()
    t = s.close_ms(I_BURST + 1)
    ref_1m = s.to_1m()
    phase = make_phase(s, 1460, last_bar=I_BURST + 2)
    ref_sr = Series5m(ref_1m)
    ref_run = run_events("SYM", ref_sr, phase)
    assert ref_run.trace[-1][0] == t and [x for x in ref_run.trace if x[0] == t and x[1] in ("T2", "T7")]   # tetik kapanışı gerçekten değerlendirildi
    assert [e.outcome for e in ref_run.events if e.burst.i == I_BURST] == [TRIGGERED]
    k = ref_sr.idx_closing_at(t)
    base_status = evaluate_burst(ref_sr, I_BURST, s.close_ms(I_BURST))
    sum24 = sum(ref_sr.q[k - 287:k + 1])
    for variant in ("replace", "delete", "shift"):
        m = {}
        for ts, bar in ref_1m.items():
            if ts + 60_000 <= t:                                      # kapanmış 1m: dokunma
                m[ts] = bar
            elif variant == "replace":
                m[ts] = (bar[0] * 3, bar[1] * 3, bar[2] * 0.3, bar[3] * 3, bar[4] * 9)
            elif variant == "shift":
                m[ts] = (bar[0] + 7, bar[1] + 9, bar[2] + 5, bar[3] + 8, bar[4])
        sr = Series5m(m)
        run = run_events("SYM", sr, phase)
        assert [(e.identity, e.outcome, e.end_ms) for e in run.events] == [(e.identity, e.outcome, e.end_ms) for e in ref_run.events]
        assert run.trace == ref_run.trace
        assert evaluate_burst(sr, I_BURST, s.close_ms(I_BURST)) == base_status
        for name in ("o", "h", "l", "c", "q", "atr", "sum6"):          # t'ye kadar (dahil) tüm seriler birebir aynı (ATR, hacim tabanının girdisi sum6, 24 sa toplamının girdisi q)
            a, b = getattr(ref_sr, name), getattr(sr, name)
            assert all(_same(a[j], b[j]) for j in range(0, k + 1)), (variant, name)
        assert sum(sr.q[k - 287:k + 1]) == sum24                       # 288 mumluk 24 sa toplamı


def test_ct7_baselines_use_only_closed_bars_and_exact_windows():
    """CT-7: ATR_ref, 1.440 pencerelik taban ve 288'lik 24 sa toplamı yalnız kapanmış 5m mumlarla; pencere sınırları tam."""
    def build(qscale=0.4, bump_idx=None, bump=0.0):
        s = Synth(1700, qscale=qscale)
        s.burst(I_BURST, up=True)
        s.fade(I_BURST + 1, up=True)
        if bump_idx is not None:
            s.bars[bump_idx][4] += bump
        return s

    s0 = build()
    phase = make_phase(s0, 1460)
    r0 = run_events("SYM", Series5m(s0.to_1m()), phase)
    assert len(triggered(r0)) == 1
    k = triggered(r0)[0].trigger_idx

    def label_with(change_idx):
        s2 = build(bump_idx=change_idx, bump=2_000_000.0)
        sr2 = Series5m(s2.to_1m())
        r2 = run_events("SYM", sr2, phase)
        e2 = triggered(r2)[0]
        from app.research.h1.funding import normalize_rows
        return evaluate_gates(e2, sr2, phase, history_ok(), normalize_rows(funding_rows(e2.entry_ms)), True, None, 2.0).label

    assert label_with(k - 300) == "LIQUIDITY"                          # pencere DIŞINDAKİ büyük hacim: toplam hâlâ < 10M
    assert label_with(k - 288) == "LIQUIDITY"                          # pencereden bir ÖNCEKİ mum: dahil değil
    assert label_with(k - 287) is None                                 # pencerenin İLK mumu: dahil (toplam ≥ 10M)
    assert label_with(k) is None                                       # pencerenin SON mumu (tetik mumu): dahil
    # ATR_ref ve taban: i−1450'den eski bir mumu değiştirmek burst'ü bozmaz (özyineleme tohumu ihmal edilebilir etkili)
    s3 = Synth(1700)
    s3.burst(I_BURST, up=True)
    sr3 = Series5m(s3.to_1m())
    a0 = evaluate_burst(sr3, I_BURST, s3.close_ms(I_BURST))[1].atr_ref
    s3.bars[I_BURST - 1451][1] += 5.0
    a1 = evaluate_burst(Series5m(s3.to_1m()), I_BURST, s3.close_ms(I_BURST))[1].atr_ref
    assert abs(a1 - a0) < 1e-12 * a0


def test_ct8_state_machine_depends_only_on_closed_bars():
    """CT-8: sonraki bir burst/tetik değiştirilirse erken kapanışlardaki durum geçişleri değişmez."""
    a = base()
    a.burst(1560, up=False)
    b = base()
    last = 1550
    pa = make_phase(a, 1460, last_bar=last)
    ra = run_events("SYM", Series5m(a.to_1m()), pa)
    rb = run_events("SYM", Series5m(b.to_1m()), pa)
    assert ra.trace == rb.trace and [e.identity for e in ra.events] == [e.identity for e in rb.events]
    full_a = run_events("SYM", Series5m(a.to_1m()), make_phase(a, 1460))
    full_b = run_events("SYM", Series5m(b.to_1m()), make_phase(b, 1460))
    assert [t for t in full_a.trace if t[0] <= a.close_ms(last)] == [t for t in full_b.trace if t[0] <= a.close_ms(last)]
    assert len(full_a.events) > len(full_b.events)                     # sonraki burst yalnız sonraki olayı ekler


def test_ct9_equality_is_closed_one_ms_later_is_not():
    s = base()
    sr = Series5m(s.to_1m())
    j = I_BURST
    sr.assert_closed(j, sr.close_ms(j))
    with pytest.raises(LookAheadError):
        sr.assert_closed(j, sr.close_ms(j) - 1)
