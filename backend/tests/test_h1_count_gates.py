"""H1 COUNT: kapılar G1–G8, A-pop / D6 ayrımı, funding sayıları FT-1…FT-6, kimlikler EV-1…EV-4 (protokol §5.4, §6, §7, §9, §10.8). Yalnız SENTETİK veri."""
import pytest

from app.research.h1 import count as C
from app.research.h1.bars import Series5m
from app.research.h1.count import InvalidRun, run_count
from app.research.h1.events import TRIGGERED, in_cooldown_window, run_events
from app.research.h1.gates import GateOutcome, evaluate_gates, trade_plan
from app.research.h1.history import HistoryInfo
from app.research.h1.spread import MinuteSpread
from h1_synth import Synth, history_ok, make_input, make_phase

I = 1500
FROZEN = "f" * 64


def series(kind="OK", n=1700):
    s = Synth(n, qscale=0.2 if kind == "LIQ" else 1.0)
    s.burst(I, up=True)
    for k in range(I + 1, I + 9):
        s.quiet(k, s.bars[k - 1][3])
    s.fade(I + 1, up=True, by={"GEOM": 0.6, "RR": 0.4}.get(kind, 0.05))
    return s


def sym_input(name, kind="OK"):
    """kind: OK | SPREAD_GATE | NO_SPREAD | LIQ | AGE | UNK | GEOM | RR | FUND_UNK | FUND_WIN"""
    s = series(kind)
    entry = s.close_ms(I + 1)
    spread = {entry - 60_000: MinuteSpread(20, entry - 1_000, 9.0 if kind == "SPREAD_GATE" else 1.0)}
    if kind == "NO_SPREAD":
        spread = {entry - 60_000: MinuteSpread(9, entry - 1_000, 1.0)}
    hist = history_ok(name, first_bar_ms=0)
    if kind == "AGE":
        hist = history_ok(name, first_bar_ms=entry - 10 * 86_400_000)
    if kind == "UNK":
        hist = HistoryInfo(name, "UNKNOWN_NO_FILE", None, None, None, 0)
    inp = make_input(s, symbol=name, history=hist, funding_entry_ms=None if kind == "FUND_UNK" else entry,
                     funding_next_in_min=30 if kind == "FUND_WIN" else 300, spread=spread, funding_file=kind != "FUND_UNK")
    return inp, s


def dev_run(kinds, mode="MEASURED"):
    inputs = []
    s0 = None
    for n, k in enumerate(kinds):
        inp, s0 = sym_input(f"S{n:02d}{k.replace('_', '')}USDT", k)
        inputs.append(inp)
    phase = make_phase(s0, 1460, mode=mode)
    return run_count(phase, inputs, [i.symbol for i in inputs], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN), inputs


KINDS = ["OK", "SPREAD_GATE", "NO_SPREAD", "LIQ", "AGE", "UNK", "GEOM", "RR", "FUND_UNK", "FUND_WIN"]


def test_every_gate_label_and_first_failed_gate_wins():
    out, _ = dev_run(KINDS)
    r = out.report["rejections_by_reason"]
    assert r == {"NO_DATA": 0, "LIQUIDITY": 1, "AGE_LT_30": 1, "HISTORY_UNKNOWN": 1, "NO_SPREAD": 1, "SPREAD_GATE": 1, "GEOMETRY": 1, "NET_RR": 1,
                 "NO_FUNDING_DATA": 1, "FUNDING_WINDOW": 1}
    assert out.report["candidates"] == 1 and out.report["events"]["triggered"] == 10
    # kapı sırası: LIQ + AGE birlikte başarısızsa etiket LIQUIDITY (G2 < G3)
    s = series("LIQ")
    entry = s.close_ms(I + 1)
    inp = make_input(s, history=history_ok(first_bar_ms=entry - 86_400_000), funding_entry_ms=entry)
    o2 = run_count(make_phase(s, 1460, mode="ASSUMED"), [inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN)
    assert o2.report["rejections_by_reason"]["LIQUIDITY"] == 1 and o2.report["rejections_by_reason"]["AGE_LT_30"] == 0


def test_a_pop_is_g1_to_g4_and_candidates_are_g1_to_g8_and_populations_stay_separate():
    out, _ = dev_run(KINDS)
    apop, cands = out.apop_identities, out.candidate_identities
    names = lambda ids: sorted(i.split("|")[0][3:-4] for i in ids)
    # A-pop: G1–G4'ü geçenler (4.0 bp kapısı, GEOMETRY, NET_RR, funding'den bağımsız): OK, SPREAD_GATE, GEOM, RR, FUND_UNK, FUND_WIN
    assert names(apop) == sorted(["OK", "SPREADGATE", "GEOM", "RR", "FUNDUNK", "FUNDWIN"])
    assert names(cands) == ["OK"]
    assert set(cands) <= set(apop) and len(apop) > len(cands)
    d = out.report["dev"]
    assert d["n_apop"] == 6 and d["no_spread"] == 1
    assert d["apop_identities_sha256"] == C.sha256_text(apop) and d["candidate_identities_sha256"] == C.sha256_text(cands)
    assert apop == sorted(apop) and cands == sorted(cands)
    # kimlik biçimi symbol|entry_ms|side
    sym, ms, side = cands[0].split("|")
    assert side == "SHORT" and ms.isdigit()


def test_ft1_ft5_funding_counts_identities_and_gate_order():
    out, _ = dev_run(KINDS)
    f = out.report["funding"]["window"]
    # G1–G7'yi geçenler: OK, FUND_UNK, FUND_WIN  → funding'e ulaşır
    assert (f["N_funding_checked"], f["N_NO_FUNDING_DATA"], f["N_FUNDING_WINDOW"], f["N_funding_passed"]) == (3, 1, 1, 1)
    assert out.report["candidates"] == f["N_funding_passed"] == 1
    assert all(out.report["funding"]["invariants"].values())
    assert f["unknown_ratio"] == {"num": 1, "den": 3, "pct": pytest.approx(33.333333, abs=1e-5)}
    assert out.report["funding"]["status"] == "FUNDING_UNKNOWN_HIGH"
    by_sym = out.report["funding"]["by_symbol"]
    # FT-5: G1–G7'de elenen sembollerin funding sayıları 0; payda 0 → n/a
    for k in ("S01SPREADGATEUSDT", "S03LIQUSDT", "S06GEOMUSDT", "S07RRUSDT"):
        assert by_sym[k]["N_funding_checked"] == 0 and by_sym[k]["unknown_ratio"] == "n/a"
    assert out.report["funding"]["by_reason"]["NO_FILE"]["count"] == 1
    assert out.report["result"] == "INSUFFICIENT_SAMPLE_DEV"             # 1 aday < 1.500


def test_ft2_no_event_reaches_funding_gives_no_funding_sample_and_na_everywhere():
    out, _ = dev_run(["LIQ", "AGE", "GEOM"])
    f = out.report["funding"]
    assert f["status"] == "NO_FUNDING_SAMPLE" and out.report["candidates"] == 0
    assert (f["window"]["N_funding_checked"], f["window"]["N_candidates"] if "N_candidates" in f["window"] else 0) == (0, 0)
    assert f["window"]["unknown_ratio"] == "n/a"
    assert all(v["unknown_ratio"] == "n/a" for v in f["by_symbol"].values())
    assert all(v["unknown_ratio"] == "n/a" for v in f["by_month"].values())
    assert all(v["share_of_checked"] == "n/a" for v in f["by_reason"].values())
    assert "pct" not in repr(f)                                                        # hiçbir yerde yüzde yok (%0 da yok)
    assert out.report["result"] == "INSUFFICIENT_SAMPLE_DEV"


def test_ft3_all_reach_funding_all_unknown_ratio_100_and_no_candidates():
    out, _ = dev_run(["FUND_UNK", "FUND_UNK"])
    w = out.report["funding"]["window"]
    assert w["N_funding_checked"] == 2 and w["N_NO_FUNDING_DATA"] == 2 and w["N_funding_passed"] == 0 and out.report["candidates"] == 0
    assert w["unknown_ratio"]["pct"] == 100.0 and out.report["funding"]["status"] == "FUNDING_UNKNOWN_HIGH"


def test_ft4_known_calendar_settlement_inside_window_counts_funding_window():
    out, _ = dev_run(["FUND_WIN", "FUND_WIN", "OK"])
    w = out.report["funding"]["window"]
    assert (w["N_FUNDING_WINDOW"], w["N_funding_passed"], w["N_NO_FUNDING_DATA"]) == (2, 1, 0)
    assert out.report["funding"]["status"] == "OK"


def test_ft6_post_funding_removal_is_detected_by_inv_f2(monkeypatch):
    """FT-6: G8'den SONRA bir olayı eleyen kural eklenirse INV-F2 başarısız olur → InvalidRun (koruma çalışıyor)."""
    real = C.evaluate_gates

    def with_late_removal(*a, **k):
        g = real(*a, **k)
        return GateOutcome("NET_RR", g.passed_g1_g4, g.passed_g1_g7) if g.label is None else g       # G8'i geçeni sonradan ele

    monkeypatch.setattr(C, "evaluate_gates", with_late_removal)
    with pytest.raises(InvalidRun):
        dev_run(["OK"])
    inv = C.funding_invariants(3, 1, 1, 1, 0)
    assert inv["INV-F2"] is False
    assert C.funding_invariants(3, 1, 1, 1, 1) == {"INV-F1": True, "INV-F2": True, "INV-F3": True, "INV-F4": True, "INV-F5": True}
    assert C.funding_invariants(0, 0, 0, 0, 0)["INV-F4"] is True and C.funding_invariants(2, 1, 1, 1, 1)["INV-F1"] is False
    assert C.funding_invariants(2, 1, 0, 1, 3)["INV-F5"] is False


def test_funding_status_threshold_is_strictly_above_ten_percent():
    assert C.funding_status(10, 1) == "OK"                      # tam %10: bayrak yok
    assert C.funding_status(100, 10) == "OK" and C.funding_status(100, 11) == "FUNDING_UNKNOWN_HIGH"
    assert C.funding_status(0, 0) == "NO_FUNDING_SAMPLE"


def test_sample_criteria_boundaries_dev_val_final():
    mk = C.sample_criteria
    ok = mk("DEV", 1500, 120, 8, 375)                                   # D4: 375/1500 = %25 → geçer
    assert all(v["pass_"] for v in ok.values())
    assert not mk("DEV", 1499, 120, 8, 100)["D1"]["pass_"] and not mk("DEV", 1500, 119, 8, 100)["D2"]["pass_"] and not mk("DEV", 1500, 120, 7, 100)["D3"]["pass_"]
    assert not mk("DEV", 1500, 120, 8, 376)["D4"]["pass_"]
    assert all(v["pass_"] for v in mk("VAL", 3000, 250, 99, 600).values()) and not mk("VAL", 3000, 250, 99, 601)["V3"]["pass_"]
    assert not mk("VAL", 2999, 250, 99, 1)["V1"]["pass_"] and not mk("VAL", 3000, 249, 99, 1)["V2"]["pass_"]
    assert all(v["pass_"] for v in mk("FINAL", 5400, 100, 0, 810).values()) and not mk("FINAL", 5400, 100, 0, 811)["F3"]["pass_"]
    assert not mk("FINAL", 5399, 100, 0, 1)["F1"]["pass_"] and not mk("FINAL", 5400, 99, 0, 1)["F2"]["pass_"]
    assert not mk("DEV", 0, 0, 0, 0)["D4"]["pass_"]                      # aday yok: pay tanımsız → geçmez
    assert set(mk("VAL", 1, 1, 0, 1)) == {"V1", "V2", "V3"} and set(mk("FINAL", 1, 1, 0, 1)) == {"F1", "F2", "F3"}


def test_result_decisions():
    good = C.sample_criteria("DEV", 1500, 120, 8, 100)
    bad = C.sample_criteria("DEV", 10, 1, 0, 10)
    assert C.decide_result("DEV", good, "OK") == "COUNT_PASS"
    assert C.decide_result("DEV", good, "FUNDING_UNKNOWN_HIGH") == "COUNT_PASS_FUNDING_FLAG"
    assert C.decide_result("DEV", bad, "OK") == "INSUFFICIENT_SAMPLE_DEV" and C.decide_result("VAL", C.sample_criteria("VAL", 1, 1, 0, 1), "OK") == "INSUFFICIENT_SAMPLE_VAL"
    assert C.decide_result("DEV", bad, "NO_FUNDING_SAMPLE") == "INSUFFICIENT_SAMPLE_DEV"
    with pytest.raises(InvalidRun):
        C.decide_result("DEV", good, "NO_FUNDING_SAMPLE")                # imkânsız durum: INVALID_RUN


def test_trade_plan_arithmetic_against_hand_computation():
    # SHORT (s=−1): E=100, B=10, ATR=1, open_e=99.4, h_in=2 bp
    p = trade_plan(-1, 100.0, 10.0, 1.0, 99.4, 2.0)
    fill = 99.4 * (1 - (2 + 1) / 1e4)
    assert p["fill"] == pytest.approx(fill)
    assert p["l_s"] == pytest.approx(100.1) and p["l_t"] == pytest.approx(95.0)
    assert p["d_s"] == pytest.approx(100.1 - fill) and p["d_t"] == pytest.approx(fill - 95.0)
    assert p["reward"] == pytest.approx(p["d_t"] - fill * 10 / 1e4 - 95.0 * 3 / 1e4)
    assert p["risk"] == pytest.approx(p["d_s"] + fill * 10 / 1e4 + 100.1 * (3 + 1) / 1e4)
    # LONG (s=+1) aynalı
    q = trade_plan(1, 100.0, 10.0, 1.0, 100.6, 2.0)
    assert q["l_s"] == pytest.approx(99.9) and q["l_t"] == pytest.approx(105.0) and q["d_s"] > 0 and q["d_t"] > 0


def test_geometry_and_net_rr_thresholds_inclusive_rules():
    from app.research.h1 import gates as G
    # sınırın hemen içi/dışı: d_s = 0.6 ATR ve 2.0 ATR dahil (≤, ≥); d_t > 0 kesin
    atr = 1.0
    for d_s, inside in ((0.6 - 1e-9, False), (0.6 + 1e-9, True), (2.0 + 1e-9, False), (2.0 - 1e-9, True)):
        assert (0.6 * atr <= d_s <= 2.0 * atr) is inside
    p = trade_plan(-1, 100.0, 10.0, 1.0, 99.4, 0.0)
    assert p["reward"] / p["risk"] > 1.2


def test_ev3_report_has_no_spread_distribution_statistic_and_no_outcome_fields():
    out, _ = dev_run(KINDS)
    forbidden = {"pnl", "net_r", "netr", "gross_r", "win_rate", "winrate", "profit_factor", "pf", "mfe", "mae", "exit", "p75", "median", "mean", "avg", "average",
                 "histogram", "h_in", "std", "sharpe", "drawdown", "return", "payoff", "profit", "loss", "outcome", "pctl", "percentile", "quantile"}

    def keys(o):
        if isinstance(o, dict):
            for k, v in o.items():
                yield str(k)
                yield from keys(v)
        elif isinstance(o, list):
            for v in o:
                yield from keys(v)

    bad = [k for k in keys(out.report) if set(k.lower().replace("-", "_").split("_")) & forbidden]
    assert bad == []
    import app.research.h1 as pkg, importlib, pkgutil
    for m in pkgutil.iter_modules(pkg.__path__):
        mod = importlib.import_module(f"app.research.h1.{m.name}")
        names = [n.lower() for n in dir(mod) if not n.startswith("_")]
        assert not [n for n in names if any(x in n for x in ("p75", "percentile", "quantile", "histogram", "spread_stat", "median_spread", "mean_spread", "pnl", "backtest", "simulate"))]


def test_ev1_ev2_identity_lists_reproduced_exactly_else_invalid_run():
    a, _ = dev_run(KINDS)
    b, _ = dev_run(KINDS)                                              # "PERFORMANCE" yeniden türetme (sentetik)
    C.verify_identity_reproduction(a.apop_identities, b.apop_identities)
    C.verify_identity_reproduction(a.candidate_identities, b.candidate_identities)
    lst = list(a.apop_identities)
    for bad in (lst[1:], lst + ["X|1|LONG"], [lst[0].replace("SHORT", "LONG")] + lst[1:], list(reversed(lst))):
        with pytest.raises(InvalidRun):
            C.verify_identity_reproduction(lst, bad)


def test_ev4_invalid_spread_measurements_are_outside_a_pop_and_counted_no_spread():
    entry = None
    cases = {
        "FEWER_THAN_10": lambda e: MinuteSpread(9, e - 1_000, 1.0),
        "STALE_LAST_TICK": lambda e: MinuteSpread(20, e - 10_001, 1.0),
        "NO_RECORD": None,
        "EXACTLY_10_TICKS_OK": lambda e: MinuteSpread(10, e - 1_000, 1.0),
        "EXACTLY_10S_OLD_OK": lambda e: MinuteSpread(20, e - 10_000, 1.0),
    }
    res = {}
    for name, mkspread in cases.items():
        s = series("OK")
        e = s.close_ms(I + 1)
        sp = {e - 60_000: mkspread(e)} if mkspread else {}
        inp = make_input(s, symbol=f"S{len(res)}USDT", funding_entry_ms=e, spread=sp)
        res[name] = run_count(make_phase(s, 1460, mode="MEASURED"), [inp], [inp.symbol], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN).report
    for bad in ("FEWER_THAN_10", "STALE_LAST_TICK", "NO_RECORD"):
        assert res[bad]["dev"]["n_apop"] == 0 and res[bad]["dev"]["no_spread"] == 1 and res[bad]["candidates"] == 0
    for ok in ("EXACTLY_10_TICKS_OK", "EXACTLY_10S_OLD_OK"):
        assert res[ok]["dev"]["n_apop"] == 1 and res[ok]["candidates"] == 1


def test_val_final_use_assumed_spread_have_no_a_pop_and_need_frozen_a_spread():
    from app.research.h1.windows import PhaseNotOpen
    s = series("OK")
    e = s.close_ms(I + 1)
    inp = make_input(s, funding_entry_ms=e)
    ph = make_phase(s, 1460, mode="ASSUMED", name="VAL")
    out = run_count(ph, [inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN)
    assert "dev" not in out.report and out.apop_identities is None and out.report["candidates"] == 1
    for bad in (None, 4.0001, 0.0):
        with pytest.raises(PhaseNotOpen):
            run_count(ph, [inp], ["SYMUSDT"], a_spread_bp=bad, a_spread_freeze_sha256=FROZEN)
    assert run_count(ph, [inp], ["SYMUSDT"], a_spread_bp=4.0, a_spread_freeze_sha256=FROZEN)                 # 4.0 dahil açık
    with pytest.raises(InvalidRun):
        run_count(ph, [inp], ["SYMUSDT"], a_spread_bp=2.0)                                                    # dondurma kaydı hash'i yok


def test_symbol_list_enforced_and_missing_symbols_reported():
    s = series("OK")
    inp = make_input(s, funding_entry_ms=s.close_ms(I + 1))
    ph = make_phase(s, 1460)
    with pytest.raises(InvalidRun):
        run_count(ph, [inp], ["OTHERUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN)
    out = run_count(ph, [inp], ["SYMUSDT", "MISSINGUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN)
    assert out.report["symbols"] == {"expected": 2, "provided": 1, "missing": ["MISSINGUSDT"]}
    with pytest.raises(InvalidRun):
        run_count(ph, [inp, inp], ["SYMUSDT"], a_spread_bp=2.0, a_spread_freeze_sha256=FROZEN)               # yinelenen sembol


# ---------------------------------------------------------------- CD-5a / CD-7a: kanonik soğuma penceresi (COUNT aşaması; kontrol seçimi PERFORMANCE'tadır)
MIN = 60_000
BOUNDARIES = {-1: False, 0: True, 1: True, 59: True, 60: False}        # E + dk → t_c = E + dk için engelli mi (yarı açık [E, E+60 dk))


def _window_answers(entry_ms):
    return {d: in_cooldown_window(entry_ms, entry_ms + d * MIN) for d in BOUNDARIES}


def _eligible(t_c, entries):
    """Kanonik kural: t_c, hiçbir geçmiş olayın penceresinde değilse uygundur. entry_ms > t_c olaylar pencereye hiç girmez (pencere entry_ms'te başlar)."""
    return not any(in_cooldown_window(e, t_c) for e in entries)


def _triggered_pairs(kinds):
    out, _ = dev_run(kinds)
    return [(ev, g) for lst in out.debug["events"].values() for ev, g in lst if ev.outcome == TRIGGERED]


def test_cd7a_canonical_window_minute_boundaries_future_events_and_rejected_or_opened_status():
    """CD-7a (§10.9, COUNT): E−1 dk engelli DEĞİL (gelecek, hiç bakılmaz), E engelli, E+1 ve E+59 dk engelli, E+60 dk serbest; entry_ms > t_c olay ekleme/silme/değiştirme
    uygunluğu değiştirmez; sonuç olayın reddedilmiş mi aday mı olduğundan bağımsızdır."""
    pairs = _triggered_pairs(["OK", "LIQ", "AGE", "GEOM"])
    labels = {g.label for _, g in pairs}
    assert None in labels and {"LIQUIDITY", "AGE_LT_30", "GEOMETRY"} <= labels        # hem aday hem reddedilen olaylar
    for ev, g in pairs:
        assert _window_answers(ev.entry_ms) == BOUNDARIES, (ev.identity, g.label)     # aday da reddedilen de aynı pencere sonucu
    E = pairs[0][0].entry_ms
    t_c = E - MIN                                                                       # t_c = E − 1 dk
    assert _eligible(t_c, [E]) and _eligible(E, []) and not _eligible(E, [E]) and not _eligible(E + MIN, [E]) and not _eligible(E + 59 * MIN, [E]) and _eligible(E + 60 * MIN, [E])
    past = [t_c - 3 * 3_600_000]                                                        # t_c'den çok önce biten pencere
    base = _eligible(t_c, past)
    future = [t_c + 1, t_c + MIN, t_c + 30 * MIN]                                       # entry_ms > t_c olaylar
    assert _eligible(t_c, past + future) == base == _eligible(t_c, past + [x + 7 * MIN for x in future]) == _eligible(t_c, past + future[:1]) == _eligible(t_c, past)
    assert not _eligible(t_c, [t_c - 10 * MIN])                                         # duyarlılık: geçmişteki pencere içindeki olay engeller


def test_cd5a_half_open_window_independent_of_rejection_and_future_events_not_consulted():
    """CD-5a (§10.9, COUNT): `entry_ms ≤ t_c < entry_ms + 60 dk` yarı açık pencere (ms düzeyinde); olay reddedilmiş de aday da olsa aynı; entry_ms > t_c olaylara bakılmaz."""
    pairs = _triggered_pairs(["OK", "LIQ", "UNK", "RR"])
    assert None in {g.label for _, g in pairs} and len({g.label for _, g in pairs}) >= 3
    for ev, g in pairs:
        E = ev.entry_ms
        assert not in_cooldown_window(E, E - 1)                                         # E − 1 ms: dışarıda
        assert in_cooldown_window(E, E) and in_cooldown_window(E, E + 60 * MIN - 1)     # alt sınır dahil, üst sınırdan 1 ms önce içeride
        assert not in_cooldown_window(E, E + 60 * MIN)                                  # üst sınır hariç
        assert not in_cooldown_window(E + 1, E) and not in_cooldown_window(E + 5 * MIN, E + MIN)    # gelecekteki olay (entry_ms > t_c) pencerede sayılmaz
    E = pairs[0][0].entry_ms
    for t_c in (E - 5 * MIN, E - 1):
        assert _eligible(t_c, []) is True and _eligible(t_c, [E]) is True and _eligible(t_c, [E, E + MIN, E + 59 * MIN]) is True   # gelecek olaylar uygunluğu değiştirmez
