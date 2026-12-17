"""H1 COUNT: kapalı-mum kuralı CT-1…CT-9 (protokol §10.7), H1 karar yolunda. Yalnız SENTETİK veri; piyasa verisi, ağ, Binance yok."""
import copy

import pytest

from app.research.h1.bars import LookAheadError, Series5m
from app.research.h1.events import BURST, NOT_EVALUABLE, TRIGGERED, evaluate_burst, run_events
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


def test_ct2_1m_open_at_decision_is_not_used_by_event_stream_and_g2_to_g5_g8():
    """CT-2 (H1 yolu): açılışı t olan 1m mum olay akışını, G1 dışı kapı girdilerini (G2–G5, G8) DEĞİŞTİRMEZ; yalnız `open` G6/G7'de (§5.4 istisnası) okunur.
    Not: tüm OHLCV'nin değişmesi 'karar anında hiçbir değer değişmez' ifadesiyle çelişir; çünkü §5.4 giriş dolumunu open_e'den kurar (rapordaki madde)."""
    s = base()
    phase = make_phase(s, 1460)
    ref = Series5m(s.to_1m())
    r0 = run_events("SYM", ref, phase)
    ev = triggered(r0)[0]
    t = ev.entry_ms
    rows = funding_rows(t, next_in_min=300)
    from app.research.h1.funding import normalize_rows
    norm = normalize_rows(rows)
    g0 = evaluate_gates(ev, ref, phase, history_ok(), norm, True, None, 2.0)
    # high/low/close/hacim değişimi: hiçbir şey değişmez
    m = dict(s.to_1m())
    o, h, l, c, q = m[t]
    m[t] = (o, h * 1.5, l * 0.5, c * 1.3, q * 50)
    sr1 = Series5m(m)
    r1 = run_events("SYM", sr1, phase)
    assert [(e.identity, e.outcome, e.end_ms) for e in r1.events] == [(e.identity, e.outcome, e.end_ms) for e in r0.events]
    ev1 = triggered(r1)[0]
    assert evaluate_gates(ev1, sr1, phase, history_ok(), norm, True, None, 2.0) == g0
    # open değişimi yalnız G6/G7'ye girer (olay akışı yine aynı)
    m2 = dict(s.to_1m())
    m2[t] = (o * 1.2, max(h, o * 1.2), min(l, o * 1.2), c, q)
    sr2 = Series5m(m2)
    r2 = run_events("SYM", sr2, phase)
    assert [e.identity for e in r2.events] == [e.identity for e in r0.events]
    assert evaluate_gates(triggered(r2)[0], sr2, phase, history_ok(), norm, True, None, 2.0).label in ("GEOMETRY", "NET_RR")


def test_ct3_5m_boundary_closed_is_usable():
    s = base()
    sr = Series5m(s.to_1m())
    j = I_BURST
    sr.assert_closed(j, sr.close_ms(j))                                # open_time + 300000 == t
    sr.assert_closed(j, sr.close_ms(j) + 300_000)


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


def test_ct6_future_perturbation_changes_nothing_at_t():
    """CT-6: open_time + süre > t olan tüm mumları değiştir / kaydır / sil: t'deki burst testi ve durum makinesi aynı."""
    s = base()
    t = s.close_ms(I_BURST + 1)                                        # tetik kapanışı
    ref_1m = s.to_1m()
    phase = make_phase(s, 1460, last_bar=I_BURST + 1)                  # son karar kapanışı = tetik kapanışı
    ref_run = run_events("SYM", Series5m(ref_1m), phase)
    base_status = evaluate_burst(Series5m(ref_1m), I_BURST, s.close_ms(I_BURST))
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
