"""C20 simülatörü: yalnız SENTETİK kurgu verisi. Sonuçlar kâr/avantaj kanıtı DEĞİLDİR; mantık ve nedensellik testleridir."""
import hashlib
import zipfile

import pytest

from app.research.c20 import data as c20data
from app.research.c20 import sim

H8 = 8 * 3_600_000


def lcg(seed):
    st = seed
    while True:
        st = (st * 1103515245 + 12345) % (2 ** 31)
        yield st / 2 ** 31 * 2 - 1


def make_rows(tail="up", tail_bars=40, funding_offset_h=3.0, big_range_tail=False, flip=False, n=1500):
    """5m, 1m ve 15m satırları. Karar anı, bir sonraki 8s fundingden `funding_offset_h` saat ÖNCE olur."""
    decision_target = 40 * H8 - int(funding_offset_h * 3_600_000)
    t0 = decision_target - (n + 3) * 300_000
    rnd, price, r5 = lcg(11), 100.0, []
    for k in range(n + 3 + tail_bars):
        o = price
        if k < n:
            c = o + next(rnd) * 0.3
            h, l, q = max(o, c) + 0.15, min(o, c) - 0.15, 70_000.0 + 3_000 * next(rnd)
        elif k < n + 3:
            c, h, l, q = o + 1.2, o + 1.2, o - 0.06, 840_000.0
        else:
            step = {"up": 0.45, "down": -0.45, "flat": 0.0}[tail]
            c = o + step
            h, l, q = max(o, c), min(o, c), 70_000.0
            if big_range_tail and k == n + 3:
                h, l = o + 9.0, o - 9.0
        r5.append([t0 + k * 300_000, o, h, l, c, 1.0, t0 + k * 300_000 + 299_999, q])
        price = c
    r1 = []
    for row in r5:
        t, o, h, l, c, _, _, q = row
        for m in range(5):
            om, cm = o + (c - o) * m / 5, o + (c - o) * (m + 1) / 5
            hm, lm = max(om, cm), min(om, cm)
            if m == 2:
                hm, lm = max(hm, h), min(lm, l)
            r1.append([t + m * 60_000, om, hm, lm, cm, 1.0, t + m * 60_000 + 59_999, q / 5])
    r15 = []
    for k in range((n + 3 + tail_bars) // 3):
        base = 100.0 + k * 0.01
        r15.append([t0 + k * 900_000, base, base + 0.1, base - 0.1, base + 0.02, 1.0, t0 + k * 900_000 + 899_999, 1000.0])
    if flip:
        K = 2 * r5[n + 2][4]                                           # karar anındaki fiyat aynı kalsın: yüzde ölçütleri de aynı
        fl = lambda rows: [[r[0], K - r[1], K - r[3], K - r[2], K - r[4], r[5], r[6], r[7]] for r in rows]
        r5, r1, r15 = fl(r5), fl(r1), fl(r15)
    return r5, r15, r1, decision_target


def _funding_grid(r5, rate=0.0, hours=8):
    """Funding kayıtları (arşivdeki gibi 1 ms ofsetli, 3. sütun aralık saati) `hours` saatlik gerçek UTC ızgarasında. Veri YOK olursa ön kayda göre ret olur, bu yüzden testler veriyi açıkça verir."""
    iv = hours * 3_600_000
    lo, hi = r5[0][0] - 9 * 3_600_000, r5[-1][0] + 9 * 3_600_000
    return [(t + 1, rate, hours) for t in range(lo - lo % iv, hi, iv)]


def build(**kw):
    r5, r15, r1, decision = make_rows(**kw)
    sd = sim.build_symbol_data("TESTUSDT", r5, r15, r1, tick=0.01, step=0.001, funding=_funding_grid(r5))
    return sd, decision


def run(sd, decision, cfg=None):
    return sim.run_events(sd, cfg or sim.SimConfig(), decision - 1, decision + 1)


def test_up_tail_hits_take_profit_with_positive_net_after_costs():
    sd, d = build(tail="up")
    trades, rejects, signals = run(sd, d)
    assert len(signals) == 1 and len(trades) == 1, rejects
    t = trades[0]
    assert t.side == "LONG" and t.reason in ("TP", "BE_STOP") and t.entry_ms >= d
    if t.reason == "TP":
        assert t.net_usdt > 0 and t.net_r > 0.5
    assert t.qty * t.entry <= 250 + 1e-6                          # 5x kaldıraç notional tavanı


def test_down_tail_hits_stop_and_loss_is_about_one_r_plus_costs():
    sd, d = build(tail="down")
    trades, _, _ = run(sd, d)
    assert len(trades) == 1 and trades[0].reason == "STOP"
    assert -1.8 < trades[0].net_r < -0.9
    assert trades[0].net_usdt >= -1.5 * 1.3                       # izin verilen kayıp bütçesi (+ kayma/maliyet payı) aşılmaz


def test_flat_tail_is_closed_by_stale_or_time_rule_not_held_forever():
    sd, d = build(tail="flat", tail_bars=40)
    trades, _, _ = run(sd, d)
    assert len(trades) == 1 and trades[0].reason in ("CLOSE_STALE", "CLOSE_TIME")
    assert trades[0].hold_s <= 1800 + 120


def test_ambiguous_bar_counts_as_stop_first():
    sd, d = build(tail="up", big_range_tail=True)
    trades, _, _ = run(sd, d)
    assert len(trades) == 1 and trades[0].reason == "STOP" and trades[0].ambiguous


def test_funding_window_blocks_entry():
    sd, d = build(tail="up", funding_offset_h=0.2)                # funding'e 12 dk var < 30 dk tutma süresi
    trades, rejects, signals = run(sd, d)
    assert signals and not trades and any(r.reason == "FUNDING_WINDOW" for r in rejects)


def test_short_is_the_mirror_of_long():
    a, d = build(tail="up")
    b, d2 = build(tail="up", flip=True)
    ta, _, _ = run(a, d)
    tb, _, _ = run(b, d2)
    assert ta and tb and tb[0].side == "SHORT" and tb[0].reason == ta[0].reason
    assert tb[0].net_r == pytest.approx(ta[0].net_r, rel=0.05)


def test_limit_entry_not_filled_when_price_never_trades_below_the_bid():
    sd, d = build(tail="up")
    trades, rejects, _ = run(sd, d, sim.SimConfig(entry_kind="LIMIT"))
    assert not trades and any(r.reason == "LIMIT_NOT_FILLED" for r in rejects)


def test_leverage_cap_and_delay_validation():
    with pytest.raises(ValueError):
        sim.SimConfig(leverage=6)
    with pytest.raises(ValueError):
        sim.SimConfig(entry_delay_bars=2)


def test_events_never_depend_on_data_after_the_decision_for_the_decision_itself():
    sd, d = build(tail="up")
    r5, r15, r1, _ = make_rows(tail="down")
    other = sim.build_symbol_data("TESTUSDT", r5, r15, r1, tick=0.01, step=0.001, funding=_funding_grid(r5))
    # karar anına kadar aynı veri: sinyal ve giriş aynı; yalnız sonuç (çıkış) farklı olabilir
    ta, ra, sa = run(sd, d)
    tb, rb, sb = run(other, d)
    assert sa == sb and ta[0].entry == tb[0].entry and ta[0].entry_ms == tb[0].entry_ms and ta[0].qty == tb[0].qty


def test_controls_are_deterministic_and_reverse_flips_direction():
    sd, d = build(tail="up")
    trades, _, _ = run(sd, d)
    W = (0, 2 ** 62)
    r1, v1, _ = sim.run_controls(sd, trades, sim.SimConfig(), 5, W, 'TRAIN')
    r2, v2, _ = sim.run_controls(sd, trades, sim.SimConfig(), 5, W, 'TRAIN')
    assert [(t.decision_ms, t.side, t.net_r) for t in r1] == [(t.decision_ms, t.side, t.net_r) for t in r2]
    assert all(t.side == "SHORT" and t.kind == "REVERSE" for t in v1)
    assert all(t.kind == "RANDOM" for t in r1)


# ------------------------------------------------------------------ istatistik ve karar
def mk(r, symbol="AAAUSDT", day=0, kind="EVENT", reason="TP"):
    return sim.Trade(kind, symbol, "LONG", day * sim.DAY_MS, day * sim.DAY_MS + 1, day * sim.DAY_MS + 2, 1, 1, 1, reason, r, r, 60, False)


def test_summary_pf_and_bootstrap_and_empty():
    ts = [mk(1.0, day=i) for i in range(10)] + [mk(-1.0, day=i + 10) for i in range(5)]
    s = sim.summarize(ts)
    assert s["n"] == 15 and s["pf"] == pytest.approx(2.0) and s["mean_r"] == pytest.approx(5 / 15)
    lo, hi = sim.day_cluster_bootstrap(ts, 300)
    assert lo <= s["mean_r"] <= hi
    assert sim.summarize([]) == {"n": 0}
    assert all(map(lambda v: v != v, sim.day_cluster_bootstrap([])))        # nan


def test_walk_forward_embargo_and_concentration():
    ts = [mk(1.0, day=d, symbol=f"S{d % 7}") for d in range(40)]
    folds = sim.walk_forward_folds(ts, 0, 40 * sim.DAY_MS)
    assert len(folds) == 3 and all(f["fold"] in (1, 2, 3) for f in folds)
    assert all(f["start_ms"] % sim.DAY_MS == 0 for f in folds)
    c = sim.concentration(ts)
    assert len(c["removed"]) == 5


def test_decision_rule_never_says_profitable_and_valid_is_single_use():
    window = (0, 200 * sim.DAY_MS)
    few = [mk(1.0, day=i) for i in range(50)]
    assert sim.decide(few, [], [], [], window)["verdict"] == "INSUFFICIENT_SAMPLE"
    syms = [f"S{i}USDT" for i in range(40)]
    good = [mk(0.3 if i % 3 else -0.5, day=i % 190, symbol=syms[i % 40]) for i in range(400)]
    neg_ctrl = [mk(-0.2, day=i % 190, kind="RANDOM") for i in range(100)]
    out = sim.decide(good, [mk(0.2, day=i) for i in range(120)], neg_ctrl, neg_ctrl, window)
    assert out["verdict"] in ("EDGE_IN_HISTORICAL_DATA_ONLY", "NO_EDGE") and out["verdict"] != "PROFITABLE"
    bad = [mk(-0.3, day=i % 190, symbol=syms[i % 40]) for i in range(400)]
    assert sim.decide(bad, [], neg_ctrl, neg_ctrl, window)["verdict"] == "NO_EDGE"
    guard = sim.ValidGuard()
    guard.use()
    with pytest.raises(RuntimeError):
        guard.use()


def test_a_single_dominant_symbol_fails_the_concentration_rule():
    window = (0, 200 * sim.DAY_MS)
    skew = [mk(0.4, day=i % 190, symbol="ONEUSDT") for i in range(400)]
    ctrl = [mk(-0.2, day=i % 190, kind="RANDOM") for i in range(100)]
    assert sim.decide(skew, [mk(0.2, day=i) for i in range(120)], ctrl, ctrl, window)["verdict"] == "NO_EDGE"


# ------------------------------------------------------------------ veri okuyucu
def write_zip(path, rows, header=False):
    path.parent.mkdir(parents=True, exist_ok=True)
    lines = (["open_time,open,high,low,close,volume,close_time,quote_volume,count,tb,tq,ignore"] if header else [])
    lines += [",".join(str(x) for x in r) + ",1,1,1,0" for r in rows]
    with zipfile.ZipFile(path, "w") as z:
        z.writestr(path.stem + ".csv", "\n".join(lines))
    path.with_name(path.name + ".CHECKSUM").write_text(hashlib.sha256(path.read_bytes()).hexdigest() + "  " + path.name)


def test_loader_reads_verifies_reports_gaps_and_never_fills(tmp_path):
    base = 1_735_689_600_000                                        # 2025-01-01
    rows = [[base + k * 300_000, 1, 2, 0.5, 1.5, 10, base + k * 300_000 + 299_999, 15] for k in range(10) if k != 4]
    write_zip(tmp_path / "klines" / "AAAUSDT" / "5m" / "AAAUSDT-5m-2025-01.zip", rows, header=True)
    got, rep = c20data.load_series(tmp_path, "AAAUSDT", "5m", ["2025-01"])
    assert len(got) == 9 and rep["checksum_ok"] == 1 and rep["gaps"] == [("GAP", base + 3 * 300_000, base + 5 * 300_000)]


def test_loader_rejects_oos_microseconds_and_bad_checksum(tmp_path):
    with pytest.raises(ValueError):
        c20data.load_series(tmp_path, "AAAUSDT", "5m", ["2026-06"])
    with pytest.raises(ValueError):
        c20data.assert_not_oos(1_780_272_000_000)
    c20data.assert_not_oos(1_780_271_999_000)
    p = tmp_path / "klines" / "AAAUSDT" / "1m" / "AAAUSDT-1m-2025-01.zip"
    write_zip(p, [[10 ** 15, 1, 1, 1, 1, 1, 10 ** 15 + 59_999, 1]])
    with pytest.raises(ValueError):
        c20data.read_kline_zip(p)
    q = tmp_path / "klines" / "BBBUSDT" / "1m" / "BBBUSDT-1m-2025-01.zip"
    write_zip(q, [[1_735_689_600_000, 1, 1, 1, 1, 1, 1_735_689_659_999, 1]])
    q.with_name(q.name + ".CHECKSUM").write_text("0" * 64)
    with pytest.raises(ValueError):
        c20data.load_series(tmp_path, "BBBUSDT", "1m", ["2025-01"])


def test_count_phase_returns_counts_only_and_no_outcome_fields():
    sd, d = build(tail="up")
    out = sim.count_events(sd, sim.SimConfig(), d - 1, d + 1)
    assert out["signals"] == 1 and out["events"] == 1 and out["long"] == 1
    assert not any(k in out for k in ("net_r", "mean_r", "net_usdt", "pf", "win_rate"))


def test_locked_protocol_json_matches_the_code():
    import json
    from dataclasses import asdict
    from pathlib import Path
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1, protocol_hash
    doc = json.loads((Path(__file__).resolve().parents[1] / "studies" / "c20-scalp-protocol.json").read_text(encoding="utf-8"))
    assert doc["protocol"] == asdict(PROTOCOL_V1) and doc["sha256"] == protocol_hash()


def test_primary_market_path_charges_taker_fee_on_entry_and_exit_and_limit_is_only_a_sensitivity():
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
    sd, d = build(tail="up")
    t = run(sd, d)[0][0]
    assert t.funding_usdt == 0.0
    sign = 1 if t.side == "LONG" else -1
    gross = sign * (t.exit - t.entry) * t.qty
    taker_both = P.taker_bps / 10_000.0 * t.qty * (t.entry + t.exit)
    assert t.net_usdt == pytest.approx(gross - taker_both, abs=1e-9)         # giriş VE çıkış taker; maker yok
    assert sim.SimConfig().entry_kind == "MARKET"                            # birincil test piyasa girişi
    sd2, d2 = build(tail="up")
    lim = run(sd2, d2, sim.SimConfig(entry_kind="LIMIT"))[0]
    for x in lim:                                                            # limit girişte yalnız giriş maker, çıkış yine taker
        g = (1 if x.side == "LONG" else -1) * (x.exit - x.entry) * x.qty
        assert x.net_usdt == pytest.approx(g - (P.maker_bps * x.qty * x.entry + P.taker_bps * x.qty * x.exit) / 10_000.0, abs=1e-9)


def test_rolling_24h_quote_volume_is_the_sum_of_the_last_288_closed_5m_candles_ending_at_the_decision_candle():
    sd, d = build(tail="up")
    f = sd.f5
    i = max(k for k in range(len(f.t)) if f.t[k] + 300_000 <= d)            # kapanmış son 5m mum (karar anında kapanmış)
    m = sim._base_metrics(f, i)
    assert m["quote_volume_24h"] == pytest.approx(sum(f.q[i - 287:i + 1]))
    assert f.t[i] + 300_000 <= d                                            # karar mumu karar anından önce/anında kapandı: ileri bakış yok


# ------------------------------------------------------------------ v3: maliyet formülü, evren, rastgele kontrol
def test_gate_cost_scenario_is_market_entry_taker_both_legs_full_spread_and_stop_exit_slippage():
    from app.farmer_engine.scalp import costs
    c = costs.estimate_cost(entry_kind="MARKET", spread_bps=2.0, order_notional=250.0, depth_notional=None)
    assert c.fee_frac == pytest.approx(10 / 1e4)                              # 5 + 5 bp (giriş ve çıkış taker)
    assert c.spread_frac == pytest.approx(2 / 1e4)                            # giriş yarım + çıkış yarım = tam spread
    assert c.entry_slippage_bps == 2.0 and c.exit_slippage_bps == 3.0         # çıkış = stop kayması = 1,5 x 2
    assert c.slippage_frac == pytest.approx(5 / 1e4)
    assert c.round_trip_frac == pytest.approx(17 / 1e4)                       # her kalem TEK kez
    assert c.round_trip_frac == pytest.approx(c.fee_frac + c.spread_frac + c.slippage_frac + c.funding_frac)


def test_atr_over_cost_gate_boundary_uses_decision_close_and_the_17bp_scenario():
    from app.farmer_engine.scalp import gates
    kw = dict(entry_kind="MARKET", order_notional=250.0, spread_bps=2.0, depth_notional=None, funding_rate=0.0,
              next_funding_ms=10 ** 15, now_ms=0)
    lo = gates.check_entry_gates(signal_metrics={"atr_pct": 0.00339, "quote_volume_24h": 5e7}, **kw)
    hi = gates.check_entry_gates(signal_metrics={"atr_pct": 0.00341, "quote_volume_24h": 5e7}, **kw)
    assert lo.reason == "ATR_BELOW_COST" and hi.ok                           # eşik = 2 x 0,0017 = 0,0034
    sd, d = build(tail="up")
    i = max(k for k in range(len(sd.f5.t)) if sd.f5.t[k] + 300_000 <= d)
    m = sim._base_metrics(sd.f5, i)
    assert m["atr_pct"] == pytest.approx(m["atr"] / sd.f5.c[i])               # ATR% = ATR / KARAR MUMUNUN kapanışı (giriş fiyatı değil)


@pytest.mark.parametrize("tail,reasons,exit_bp", [("up", ("TP",), 3.0), ("down", ("STOP",), 4.0)])
def test_realized_cost_is_charged_once_through_prices_and_fees_tp_vs_stop(tail, reasons, exit_bp):
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
    sd, d = build(tail=tail)
    t = run(sd, d)[0][0]
    assert t.reason in reasons
    s = 1 if t.side == "LONG" else -1
    ref = t.entry / (1 + s * 3.0 / 1e4)                                      # giriş: 2 bp kayma + 1 bp yarım spread
    level = t.exit / (1 - s * exit_bp / 1e4)                                 # TP: 2+1 = 3 bp; stop: 3+1 = 4 bp
    entry_cost = s * (t.entry - ref) * t.qty
    exit_cost = s * (level - t.exit) * t.qty
    fees = P.taker_bps / 1e4 * t.qty * (t.entry + t.exit)
    frictionless = s * (level - ref) * t.qty
    assert t.net_usdt == pytest.approx(frictionless - entry_cost - exit_cost - fees, abs=1e-9)   # başka kalem YOK: çift sayım yok
    assert entry_cost == pytest.approx(t.qty * ref * 3.0 / 1e4, rel=1e-6)
    assert exit_cost == pytest.approx(t.qty * level * exit_bp / 1e4, rel=1e-6)                   # TP < stop çıkış maliyeti


def test_planning_estimate_is_not_charged_a_second_time_in_the_pnl():
    """Plan (hedef/boyut) tahmini kullanır, K/Z'ye EKLENMEZ: tahmini iki katına çıkarmak fiyatları/ücretleri değiştirmez, yalnız plan mesafesini."""
    sd, d = build(tail="up")
    t = run(sd, d)[0][0]
    assert t.entry == pytest.approx(sd.f1.o[[k for k, x in enumerate(sd.f1.t) if x == t.entry_ms][0]] * (1 + 3.0 / 1e4), rel=1e-12)


def _rows_for(symbol_scale, missing=(), dup=False, shift=False):
    from app.research.c20 import universe as u
    rows = [(u.START_MS + k * u.BAR_MS, str(symbol_scale)) for k in range(u.SLOTS) if k not in missing]
    if dup:
        rows.append(rows[0])
    if shift:
        rows[0] = (rows[0][0] + 1, rows[0][1])
    return rows


def _universe_inputs(n=130):
    rows = {f"S{k:03d}USDT": _rows_for(1000 + k) for k in range(n)}
    rows["TIE1USDT"] = rows["TIE2USDT"] = _rows_for(5000)
    return rows


def test_universe_is_deterministic_independent_of_input_order_and_ties_break_by_name():
    from app.research.c20 import universe as u
    rows = _universe_inputs()
    zips = {k: "ab" * 32 for k in rows}
    a = u.build_universe(list(rows), rows, zips)
    b = u.build_universe(list(reversed(list(rows))), dict(reversed(list(rows.items()))), zips)
    assert a["verdict"] == "OK" and a["symbols"] == b["symbols"] and a["hash"] == b["hash"] and len(a["symbols"]) == 100
    assert a["symbols"][:2] == ["TIE1USDT", "TIE2USDT"]                       # eşit skor: ada göre artan
    assert a["symbols"][2] == "S129USDT"                                      # sonra hacme göre azalan
    rows2 = dict(rows)
    rows2["S129USDT"] = _rows_for(1)                                          # girdi değişirse hash değişir
    assert u.build_universe(list(rows2), rows2, zips)["hash"] != a["hash"]


def test_universe_rolling_24h_score_is_exact_and_missing_data_policy_is_applied():
    from decimal import Decimal
    from app.research.c20 import universe as u
    s, why, present = u.score_symbol(_rows_for(2))
    assert present == u.SLOTS
    assert why == "OK" and s == Decimal(2) * 96 * u.POINTS                     # 2.881 nokta x (96 mum x 2)
    assert u.score_symbol(_rows_for(2, missing=range(12)))[1] == "OK"          # 12 eksik: kabul, hacim 0 sayılır, doldurulmaz
    s12 = u.score_symbol(_rows_for(2, missing=range(12)))[0]
    assert s12 < s
    assert u.score_symbol(_rows_for(2, missing=range(13)))[1] == "TOO_MANY_MISSING"
    assert u.score_symbol(_rows_for(2, dup=True))[1] == "DUPLICATE"
    assert u.score_symbol(_rows_for(2, shift=True))[1] == "OUT_OF_WINDOW"
    assert u.score_symbol([(u.END_MS, "1")])[1] == "OUT_OF_WINDOW"             # 1 Nisan hariç
    assert u.score_symbol([(u.START_MS, "nan")])[1] == "BAD_ROW"


def test_universe_candidates_include_delisted_with_march_file_and_exclude_stable_and_dated_contracts():
    from app.research.c20 import universe as u
    rows = _universe_inputs(120)
    rows["OLDUSDT"] = _rows_for(9_999_999)                                    # sonradan delist: Mart dosyası var → dahil
    listing = list(rows) + ["USDCUSDT", "BTCUSDT_250627", "BTCUSDC", "NOFILEUSDT"]
    out = u.build_universe(listing, {**rows, "USDCUSDT": _rows_for(1)}, {k: "cd" * 32 for k in listing})
    assert out["symbols"][0] == "OLDUSDT"
    assert out["excluded"]["USDCUSDT"] == "STABLE_BASE" and out["excluded"]["BTCUSDT_250627"] == "NOT_PLAIN_USDT_PERPETUAL"
    assert out["excluded"]["BTCUSDC"] == "NOT_PLAIN_USDT_PERPETUAL" and out["excluded"]["NOFILEUSDT"] == "NO_MARCH_2025_FILE"
    assert u.build_universe(["AAAUSDT"], {"AAAUSDT": _rows_for(1)}, {"AAAUSDT": "00"})["verdict"] == "UNIVERSE_TOO_SMALL"


def _fake_event(sd, i, side="LONG"):
    d = sd.f5.t[i] + 300_000
    return sim.Trade("EVENT", sd.symbol, side, d, d + 60_000, d + 600_000, 100, 101, 1, "TP", 1.0, 1.0, 600, False)


def _control_setup():
    r5, r15, r1, d = make_rows(tail="up", n=6000)
    sd = sim.build_symbol_data("TESTUSDT", r5, r15, r1, tick=0.01, step=0.001, funding=_funding_grid(r5))
    idx = [5000, 5100, 5200, 5300]                                           # 5.000+ => 1.446 geçmiş mum var
    evs = [_fake_event(sd, i, "LONG" if k % 2 == 0 else "SHORT") for k, i in enumerate(idx)]
    return sd, evs


def test_random_control_matches_symbol_hour_side_stays_in_window_has_no_overlap_and_is_seeded():
    sd, evs = _control_setup()
    W = (evs[0].decision_ms - 2 * sim.DAY_MS, evs[-1].decision_ms + 2 * sim.DAY_MS)
    r1, v1, rep = sim.run_controls(sd, evs, sim.SimConfig(), 20, W, 'TRAIN')
    r2, _, _ = sim.run_controls(sd, evs, sim.SimConfig(), 20, W, 'TRAIN')
    r3, _, _ = sim.run_controls(sd, evs, sim.SimConfig(), 21, W, 'TRAIN')
    assert [(t.decision_ms, t.side) for t in r1] == [(t.decision_ms, t.side) for t in r2]            # aynı tohum → aynı örnek
    assert [t.decision_ms for t in r1] != [t.decision_ms for t in r3]                                 # farklı tohum → farklı
    assert rep["events"] == 4 and rep["random_matched"] + rep["random_unmatched"] == 4
    hours = sorted((e.decision_ms // 3_600_000) % 24 for e in evs)
    assert sorted((t.decision_ms // 3_600_000) % 24 for t in r1) == hours[:len(r1)] or len(r1) < 4
    assert all(W[0] <= t.decision_ms < W[1] for t in r1)                                              # pencere dışına çıkmaz
    assert all(t.symbol == "TESTUSDT" and t.kind == "RANDOM" for t in r1)
    by_event = {(e.decision_ms // 3_600_000) % 24: e.side for e in evs}
    assert all(t.side == by_event[(t.decision_ms // 3_600_000) % 24] for t in r1)                    # yön olayla aynı
    ds = sorted(t.decision_ms for t in r1)
    assert all(b - a >= 12 * 300_000 for a, b in zip(ds, ds[1:]))                                      # çakışma / yığılma yok
    ev_ms = [e.decision_ms for e in evs]
    assert all(abs(t.decision_ms - e) > 12 * 300_000 for t in r1 for e in ev_ms)                      # olay ±1 saat dışı
    assert all(v.side != e.side for v, e in zip(v1, evs[:len(v1)]))                                    # ters yön


def test_random_control_never_reads_outside_the_window_and_reports_unmatched_instead_of_inventing():
    sd, evs = _control_setup()
    W = (evs[0].decision_ms - 600_000, evs[0].decision_ms + 600_000)                                   # 20 dk: aynı saat havuzu boş
    r, _, rep = sim.run_controls(sd, evs[:1], sim.SimConfig(), 20, W, 'TRAIN')
    assert r == [] and rep["random_unmatched"] == 1                                                    # uydurma yok


def test_decision_requires_comparable_control_counts():
    train = [mk(0.5, symbol=f"S{k % 40}USDT", day=k) for k in range(400)]
    valid = [mk(0.5, symbol=f"S{k % 40}USDT", day=500 + k) for k in range(150)]
    few = [mk(-0.5, kind="RANDOM", day=k) for k in range(10)]
    full = [mk(-0.5, kind="RANDOM", day=k) for k in range(400)]
    out_few = sim.decide(train, valid, few, full, (0, 400 * sim.DAY_MS))
    assert out_few["verdict"] == "NO_EDGE" and out_few["controls_comparable"] is False
    out_full = sim.decide(train, valid, full, full, (0, 400 * sim.DAY_MS))
    assert out_full["controls_comparable"] is True


# ------------------------------------------------------------------ v4: funding, evren girdileri, SHA-256 sıralı kontrol
def _with_funding(sd, rows):
    import dataclasses
    return dataclasses.replace(sd, funding=tuple(rows))


F = 8 * 3_600_000


def _fcost(sign, rate, entry_ms, exit_ms):
    sd, _ = build(tail="up")
    sd = _with_funding(sd, [(k * F, rate, F) for k in range(0, 4)])
    return sim.funding_cost_usdt(sd, sign, 2.0, 100.0, entry_ms, exit_ms)


IN = (F - 1000, F + 1000)                                                      # tek uzlaşma F, (giriş, çıkış] içinde


def test_funding_long_positive_rate_long_pays():
    assert _fcost(+1, +0.001, *IN) == pytest.approx(+0.001 * 2.0 * 100.0)


def test_funding_short_positive_rate_short_receives():
    assert _fcost(-1, +0.001, *IN) == pytest.approx(-0.001 * 2.0 * 100.0)


def test_funding_long_negative_rate_long_receives():
    assert _fcost(+1, -0.001, *IN) == pytest.approx(-0.001 * 2.0 * 100.0)


def test_funding_short_negative_rate_short_pays():
    assert _fcost(-1, -0.001, *IN) == pytest.approx(+0.001 * 2.0 * 100.0)


def test_funding_settlement_window_is_open_at_entry_closed_at_exit():
    assert _fcost(+1, 0.001, F, F + 5000) == 0.0                               # tam giriş anında uzlaşma: UYGULANMAZ
    assert _fcost(+1, 0.001, F - 5000, F) == pytest.approx(0.001 * 2.0 * 100.0)   # tam çıkış anında uzlaşma: UYGULANIR
    assert _fcost(+1, 0.001, F - 5000, F - 1) == 0.0                           # çıkıştan sonra uzlaşma: UYGULANMAZ
    assert _fcost(+1, 0.001, F + 1, 2 * F - 1) == 0.0                          # iki uzlaşma arası: yok
    assert _fcost(+1, 0.001, F - 1, 2 * F) == pytest.approx(2 * 0.001 * 2.0 * 100.0)   # F ve 2F: ikisi de (giriş, çıkış] içinde


def test_funding_is_charged_exactly_once_in_the_pnl(monkeypatch):
    """Kapı uzlaşmayı görmesin diye yamalanır (üretimde kapı bunu engeller); K/Z kimliği: net = brüt − ücret − funding, funding TEK kez."""
    from app.farmer_engine.scalp import gates
    orig = gates.check_entry_gates
    monkeypatch.setattr(sim.gates, "check_entry_gates", lambda **kw: orig(**{**kw, "next_funding_ms": 10 ** 15}))
    seen = set()
    for flip, rate in ((False, 0.0005), (False, -0.0005), (True, 0.0005), (True, -0.0005)):
        sd, d = build(tail="up", flip=flip, funding_offset_h=1 / 6)   # karardan 10 dk sonra uzlaşma
        sd = _with_funding(sd, [(t, rate, h) for t, _, h in sd.funding])       # her kayıtta aynı oran: oran HER uzlaşmada bilinir
        t = run(sd, d)[0][0]
        s = 1 if t.side == "LONG" else -1
        n_settle = len([x for x in range(t.entry_ms + 1, t.exit_ms + 1) if x % F == 0 and (x - t.entry_ms) % 60_000 == 0])
        from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
        gross = s * (t.exit - t.entry) * t.qty
        fees = P.taker_bps / 1e4 * t.qty * (t.entry + t.exit)
        fund = s * rate * t.qty * t.entry * n_settle
        seen.add((t.side, rate > 0))
        assert n_settle >= 1 and t.funding_usdt == pytest.approx(fund)
        assert t.net_usdt == pytest.approx(gross - fees - fund, abs=1e-9)         # ne eksik ne fazla
    assert seen == {("LONG", True), ("LONG", False), ("SHORT", True), ("SHORT", False)}   # dört kombinasyon da gerçek işlemde sınandı


def test_planning_cost_has_no_funding_term_when_no_settlement_is_inside_the_hold():
    from app.farmer_engine.scalp import gates
    g = gates.check_entry_gates(signal_metrics={"atr_pct": 0.01, "quote_volume_24h": 5e7}, entry_kind="MARKET", order_notional=250.0, spread_bps=2.0,
                                depth_notional=None, funding_rate=0.01, next_funding_ms=10 ** 15, now_ms=0)
    assert g.ok and g.cost.funding_frac == 0.0 and g.cost.round_trip_frac == pytest.approx(17 / 1e4)   # büyük oran bile planlama maliyetine girmez


def test_listing_hash_uses_only_sorted_unique_symbol_folder_names_and_is_order_independent():
    import hashlib
    from app.research.c20 import universe as u
    names = ["BBBUSDT", "AAAUSDT", "AAAUSDT", "CCCUSDT"]
    assert u.listing_hash(names) == hashlib.sha256(b"AAAUSDT\nBBBUSDT\nCCCUSDT").hexdigest()     # sonda satır sonu yok, tekilleştirilmiş, ASCII sıralı
    assert u.listing_hash(reversed(names)) == u.listing_hash(names)
    assert u.zip_name("AAAUSDT") == "AAAUSDT-15m-2025-03.zip"


def test_universe_hash_covers_every_input_file_not_only_the_top_100_and_report_shows_missing_counts():
    from app.research.c20 import universe as u
    rows = _universe_inputs(130)
    rows["GAPUSDT"] = _rows_for(1, missing=range(5))
    rows["BADUSDT"] = _rows_for(1, missing=range(40))
    zips = {k: "ab" * 32 for k in rows}
    a = u.build_universe(list(rows), rows, zips)
    zips2 = dict(zips)
    zips2["S000USDT"] = "cd" * 32                                              # sıralamanın DIŞINDA kalan sembolün dosyası değişti
    assert "S000USDT" not in a["symbols"] and u.build_universe(list(rows), rows, zips2)["hash"] != a["hash"]
    rep = {r["symbol"]: r for r in a["report"]}
    assert rep["GAPUSDT"]["missing_15m"] == 5 and rep["GAPUSDT"]["status"] == "OK"
    assert rep["BADUSDT"]["missing_15m"] == 40 and rep["BADUSDT"]["status"] == "TOO_MANY_MISSING"
    assert rep["S001USDT"]["missing_15m"] == 0
    with pytest.raises(ValueError):
        u.build_universe(list(rows), rows, {k: v for k, v in zips.items() if k != "S001USDT"})


def test_control_order_is_sha256_based_with_a_golden_vector_and_inputs_change_the_order():
    import hashlib
    assert sim.control_rank(20, "BTCUSDT", "TRAIN", 1000, 2000) == hashlib.sha256(b"c20-random-v1|20|BTCUSDT|TRAIN|1000|2000").hexdigest()
    assert sim.control_rank(20, "BTCUSDT", "TRAIN", 1000, 2000) == "147b7318cb2f4f8db14b780d5e581ae6d7dab53aac9de30154a9891435ce3651"
    base = sim.control_rank(20, "BTCUSDT", "TRAIN", 1000, 2000)
    assert len({base, sim.control_rank(21, "BTCUSDT", "TRAIN", 1000, 2000), sim.control_rank(20, "ETHUSDT", "TRAIN", 1000, 2000),
                sim.control_rank(20, "BTCUSDT", "VALID", 1000, 2000), sim.control_rank(20, "BTCUSDT", "TRAIN", 1001, 2000),
                sim.control_rank(20, "BTCUSDT", "TRAIN", 1000, 2001)}) == 6      # seed, sembol, split, olay ve aday zamanı hash'e girer


def test_control_selection_does_not_use_python_random_and_split_changes_the_draw(monkeypatch):
    import random as _r
    sd, evs = _control_setup()
    W = (evs[0].decision_ms - 2 * sim.DAY_MS, evs[-1].decision_ms + 2 * sim.DAY_MS)
    monkeypatch.setattr(_r.Random, "shuffle", lambda *a, **k: (_ for _ in ()).throw(AssertionError("random kullanılamaz")))
    a, _, _ = sim.run_controls(sd, evs, sim.SimConfig(), 20, W, "TRAIN")
    b, _, _ = sim.run_controls(sd, evs, sim.SimConfig(), 20, W, "VALID")
    assert [t.decision_ms for t in a] != [t.decision_ms for t in b]


def test_control_balance_report_matches_side_hour_symbol_and_reports_weekday_difference():
    sd, evs = _control_setup()
    W = (evs[0].decision_ms - 2 * sim.DAY_MS, evs[-1].decision_ms + 2 * sim.DAY_MS)
    r, _, rep = sim.run_controls(sd, evs, sim.SimConfig(), 20, W, "TRAIN")
    assert rep["random_matched"] == len(evs)
    b = sim.control_balance_report(evs, r)
    assert b["side"]["tv_distance"] == 0 and b["utc_hour"]["tv_distance"] == 0 and b["symbol"]["tv_distance"] == 0   # tasarımla eşleşir
    assert set(b["weekday_utc"]) == {"events", "randoms", "tv_distance"} and 0 <= b["weekday_utc"]["tv_distance"] <= 1
    assert sim._weekday(0) == 3 and sim._weekday(4 * sim.DAY_MS) == 0            # 1970-01-01 Perşembe; 1970-01-05 Pazartesi
    assert sim.control_balance_report([], [])["events"] == 0


def test_history_requirement_is_1447_candles_and_shared_by_events_and_random_control():
    from app.farmer_engine.scalp import signal
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
    assert signal.history_back(P) == 1446 and signal.history_back(P) + 1 == 1447
    sd, d = build(tail="up")
    f = sd.f5
    i = max(k for k in range(len(f.t)) if f.t[k] + 300_000 <= d)
    assert sim._history_ok(f, i, P)
    # tam 1.446 önceki mumdaki (pencerenin ilk mumu) boşluk: olay "GAP" der, rastgele aday dışlanır
    def drop(k):
        keep = [x for x in range(len(f.t)) if x != k]
        return Frame_like(f, keep)
    def Frame_like(fr, keep):
        from app.farmer_engine.scalp.features import make_frame
        rows = [[fr.t[x], fr.o[x], fr.h[x], fr.l[x], fr.c[x], 0.0, fr.t[x] + 299_999, fr.q[x]] for x in keep]
        return make_frame(rows)
    g_in = drop(i - 1446 + 1)                       # pencerenin İÇİNDE bir boşluk (1.447 mumun içinde)
    j = i - 1                                       # karar mumu, önündeki bir mum silindiği için bir yer kaydı
    assert g_in.t[j] == f.t[i]
    assert not sim._history_ok(g_in, j, P)
    assert signal.evaluate_signal(g_in, j, sd.ctx, P).reason == "GAP"
    g_out = drop(i - 1446 - 1) if i - 1446 - 1 >= 0 else None
    if g_out is not None:                           # pencerenin DIŞINDA (1.447 mumdan daha eski) boşluk: ikisi de kabul eder
        j2 = i - 1
        assert g_out.t[j2] == f.t[i]
        assert sim._history_ok(g_out, j2, P)
        assert signal.evaluate_signal(g_out, j2, sd.ctx, P).reason != "GAP"


def test_universe_version_is_single_and_consistent_in_code_document_json_and_hash():
    import json
    import re
    from pathlib import Path
    from app.research.c20 import universe as u
    studies = Path(__file__).resolve().parents[1] / "studies"
    doc = (studies / "c20-scalp-onkayit.md").read_text(encoding="utf-8")
    js = json.loads((studies / "c20-scalp-protocol.json").read_text(encoding="utf-8"))
    assert u.VERSION == "c20-universe-v2" and js["universe_version"] == u.VERSION
    assert set(re.findall(r"c20-universe-v\d+", doc)) == {u.VERSION}               # belgede başka sürüm yok
    rows = _universe_inputs(120)
    out = u.build_universe(list(rows), rows, {k: "ab" * 32 for k in rows})
    import hashlib
    body_version = json.loads(json.dumps({"version": u.VERSION}))["version"]
    assert body_version == u.VERSION and out["verdict"] == "OK"
    assert js["sha256"] == __import__("app.farmer_engine.scalp.protocol", fromlist=["x"]).protocol_hash()   # protokol hash'i JSON'daki ek alandan etkilenmez


class _Rec(list):
    """İndeks dilimlerini kaydeden dizi: evaluate_signal'ın hangi mumları okuduğunu ölçer."""
    def __init__(self, data):
        super().__init__(data)
        self.reads = []

    def __getitem__(self, k):
        if isinstance(k, slice):
            self.reads.append((k.start, k.stop - 1))
        else:
            self.reads.append((k, k))
        return super().__getitem__(k)


def test_signal_reads_exactly_the_documented_index_ranges():
    import dataclasses
    from app.farmer_engine.scalp import signal
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
    sd, d = build(tail="up")
    f = sd.f5
    i = max(k for k in range(len(f.t)) if f.t[k] + 300_000 <= d)
    rec = {name: _Rec(getattr(f, name)) for name in ("o", "h", "l", "c", "q", "tr")}
    fr = dataclasses.replace(f, **rec)
    res = signal.evaluate_signal(fr, i, sd.ctx, P)
    assert res.ok, res.reason                                                      # tüm koşullar okundu
    assert signal.history_back(P) == 1446
    q = [r for r in rec["q"].reads if r[0] is not None]
    assert min(a for a, _ in q) == i - 1444 and max(b for _, b in q) == i          # hacim: ilk i−1444, son i
    assert (i - 287, i) in q                                                        # 24s kapı: i−287 … i
    tr = [r for r in rec["tr"].reads]
    assert min(a for a, _ in tr) == i - 292 and max(b for _, b in tr) == i          # genişleme: ilk i−292
    base_ends = sorted(b for a, b in tr if b < i)
    assert base_ends[0] == i - 290 and base_ends[-1] == i - 3 and len(base_ends) == 288
    vol_ends = sorted(b for a, b in q if b < i and b - a == 2)
    assert vol_ends[0] == i - 1442 and vol_ends[-1] == i - 3 and len(vol_ends) == 1440
    h = rec["h"].reads
    assert (i - 20, i - 1) in h or (i - 20, i - 1) in rec["l"].reads                # çıkış kırılımı: i−20 … i−1
    assert (i - 2, i) in rec["o"].reads or (i - 2, i - 2) in rec["o"].reads        # hareket: i−2 … i


def test_history_margin_is_two_candles_and_atr_start_value_decays_to_negligible_not_zero():
    from app.farmer_engine.scalp import signal
    from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P
    required = signal.history_back(P) + 1                                          # i−1446 … i
    minimum = (P.volume_baseline_bars + 2 * P.window_bars - 2) + 1                 # i−1444 … i = 1.445 mum
    assert (required, minimum, required - minimum) == (1447, 1445, 2)              # bilinçli tampon = 2 mum
    decay = ((P.atr_period - 1) / P.atr_period) ** signal.history_back(P)
    assert 2.8e-47 < decay < 3.0e-47 and decay > 0                                  # ihmal edilebilir, sıfır DEĞİL


def test_locked_c20_record_files_match_their_recorded_hashes():
    """Kilit: kayıt belgesi ve protokol JSON'u değişirse bu test kırılır (yeni sürüm + yeni onay gerekir)."""
    import hashlib
    import json
    from pathlib import Path
    from app.research.c20 import universe as u
    st = Path(__file__).resolve().parents[1] / "studies"
    ref = json.loads((st / "c20-research-reference.json").read_text(encoding="utf-8"))
    # v4 belgesi artık arşiv kopyasında (aynı baytlar); ana belge ek referansı bölümüyle büyüdü (ek-1 testleri aşağıda)
    for name, key, side in (("c20-scalp-onkayit-v4-locked.md", "c20-scalp-onkayit.md", "c20-scalp-onkayit-v4-locked.sha256"),
                            ("c20-scalp-protocol.json", "c20-scalp-protocol.json", "c20-scalp-protocol.sha256")):
        actual = hashlib.sha256((st / name).read_bytes()).hexdigest()
        recorded = (st / side).read_text(encoding="utf-8").split()
        assert recorded == [actual, name] and ref["files"][key] == actual, name
    assert ref["status"] == "LOCKED" and ref["universe_version"] == u.VERSION == "c20-universe-v2"
    assert ref["protocol_constants_sha256"] == json.loads((st / "c20-scalp-protocol.json").read_text(encoding="utf-8"))["sha256"]


def test_missing_or_stale_funding_is_unknown_and_the_entry_is_rejected_not_zeroed():
    import dataclasses
    sd, d = build(tail="up")
    assert len(run(sd, d)[0]) == 1                                              # funding bilinirken işlem var
    trades, rejects, _ = run(dataclasses.replace(sd, funding=()), d)
    assert trades == [] and [r.reason for r in rejects] == ["NO_FUNDING_DATA"]   # hiç kayıt yok → bilinmiyor → ret (0 sayılmaz)


def test_funding_calc_time_with_one_millisecond_offset_matches_the_settlement_grid():
    r5, r15, r1, _ = make_rows(tail="up")
    sd2 = sim.build_symbol_data("T", r5, r15, r1, 0.01, 0.001, funding=[(F, 0.0007, 8), (2 * F + 1, 0.0009, 8)])   # build_symbol_data saniyeye yuvarlar
    assert sim.funding_known_rate(sd2, 2 * F) == 0.0009 and sim.funding_known_rate(sd2, 2 * F - 1) is None   # uzlaşma anında KENDİ oranı; önceki aralık ikinci kayıt olmadan belirsiz


# ------------------------------------------------------------------ v5: dinamik funding takvimi (1/2/4/8 saat), kapı ve maliyet AYNI takvim
HR = 3_600_000
DAY0 = 20_000 * 24 * HR                                                       # gün başı (UTC 00:00)


def _rows(hours, rate=0.0001, start=DAY0, n=12, skip=(), ivs=None):
    """`hours` saatlik gerçek UTC ızgarasında kayıtlar (00:00 hizalı); `skip`: atlanan kayıt indeksleri; `ivs`: kayıt başına aralık saati (değişim testi)."""
    out, t = [], start
    for k in range(n):
        if k not in skip:
            out.append((t, rate, (ivs[k] if ivs else hours)))
        t += (ivs[k] if ivs else hours) * HR
    return out


def _sd(rows):
    r5, r15, r1, _ = make_rows(tail="up")
    return sim.build_symbol_data("T", r5, r15, r1, 0.01, 0.001, funding=rows)


@pytest.mark.parametrize("hours", [8, 4, 2, 1])
def test_next_settlement_follows_the_symbols_own_interval(hours):
    sd = _sd(_rows(hours, n=30))
    at = DAY0 + 3 * hours * HR + 1_800_000                                      # en az iki kaydın ardından bir an
    base = max(r[0] for r in sd.funding if r[0] <= at)
    assert sim.next_settlement(sd, at) == base + hours * HR
    assert sim.next_settlement(sd, base + hours * HR - 1) == base + hours * HR   # uzlaşmadan 1 ms önce: sonraki uzlaşma
    assert sim.next_settlement(sd, base + hours * HR) == base + 2 * hours * HR   # tam uzlaşma anında: o uzlaşma geçti, sonraki


@pytest.mark.parametrize("settle_h", [4, 12, 20])
def test_four_hour_settlements_at_04_12_20_are_not_skipped_by_gate_or_hold(settle_h):
    """Sabit 8s ızgara 04:00/12:00/20:00'yi görmezdi. Burada karar uzlaşmadan 15 dk önce: 4s takvimde kapı REDDEDER, 8s takvimde (aynı an, 00/08/16 dışı) geçer."""
    sd4 = _sd(_rows(4, n=40))
    at = DAY0 + 2 * 24 * HR + settle_h * HR - 900_000
    assert sim.next_settlement(sd4, at) == DAY0 + 2 * 24 * HR + settle_h * HR
    assert sim.next_settlement(sd4, at) - at < 1_800_000                          # 30 dk tutma penceresi içinde → kapı reddeder
    sd8 = _sd(_rows(8, n=20))
    assert sim.next_settlement(sd8, at) - at > 1_800_000                          # 8s takvimde aynı an güvenli
    hold = sim.hold_settlements(sd4, at, at + 60_000, at + 1_800_000)             # tutma 04:00/12:00/20:00'yi içerir ve oranı bulur
    assert hold == [(DAY0 + 2 * 24 * HR + settle_h * HR, 0.0001)]


def _on_grid(sd, hours):
    """`sd`nin funding'ini `hours` saatlik gerçek UTC ızgarasına çevir (arşivdeki gibi saniyeye yuvarlanmış, aralık sütunlu)."""
    rows = _funding_grid(sd.f5.t and [[sd.f5.t[0]], [sd.f5.t[-1]]], hours=hours)
    return _with_funding(sd, [(t - t % 1000, r, hours * HR) for t, r, _ in rows])


@pytest.mark.parametrize("hours", [4, 2, 1])
def test_end_to_end_gate_rejects_when_a_settlement_is_inside_the_hold_for_every_interval(hours):
    sd, d = build(tail="up", funding_offset_h=0.2)                                # karar, 8s uzlaşmadan 12 dk önce (8s ızgarası her aralığın alt kümesi)
    trades, rejects, signals = run(_on_grid(sd, hours), d)
    assert signals and not trades and any(r.reason == "FUNDING_WINDOW" for r in rejects)


def test_non_8h_settlement_outside_8h_grid_blocks_entry_that_8h_calendar_would_allow():
    """Karar 11:45'te (12:00'ye 15 dk): 8s takvim girişe izin verirdi; 4s takvimde kapı FUNDING_WINDOW ile reddeder."""
    sd8, d = build(tail="up", funding_offset_h=-3.75)
    assert len(run(sd8, d)[0]) == 1                                               # 8s kayıtlar: pencere yok → işlem
    trades, rejects, _ = run(_on_grid(sd8, 4), d)
    assert trades == [] and any(r.reason == "FUNDING_WINDOW" for r in rejects)


def test_interval_change_is_unknown_until_two_consecutive_records_confirm_the_new_interval():
    rows = _rows(0, n=8, ivs=[4, 4, 4, 1, 1, 1, 1, 1])                           # 4s → 1s değişimi
    sd = _sd(rows)
    t = [r[0] for r in sd.funding]
    assert sim.next_settlement(sd, t[2] + 1) == t[2] + 4 * HR                    # 4s, iki ardışık kayıt: güvenilir
    assert sim.funding_schedule_at(sd, t[3] + 1) is None                          # aralık değişti (4→1): güvenilir belirlenemedi → bilinmiyor
    assert sim.next_settlement(sd, t[4] + 1) == t[4] + HR                         # iki ardışık 1s kayıt: yeni takvim güvenilir


def test_unreliable_interval_column_or_irregular_spacing_is_unknown():
    assert sim.funding_schedule_at(_sd([(DAY0, 0.0001, 3), (DAY0 + 3 * HR, 0.0001, 3)]), DAY0 + 4 * HR) is None     # 3 saat: desteklenmiyor
    assert sim.funding_schedule_at(_sd([(DAY0, 0.0001, 4), (DAY0 + 3 * HR, 0.0001, 4)]), DAY0 + 4 * HR) is None     # aralık sütunu ≠ kayıt farkı
    assert sim.funding_schedule_at(_sd([(DAY0 + 4 * HR, 0.0001)]), DAY0 + 5 * HR) is None                            # aralık yok (iki elemanlı)
    assert sim.funding_schedule_at(_sd([(DAY0 + 4 * HR, 0.0001, 4)]), DAY0 + 5 * HR) is None                         # tek kayıt


@pytest.mark.parametrize("hours", [8, 4, 2, 1])
def test_missing_expected_record_makes_funding_unknown(hours):
    sd = _sd(_rows(hours, n=30, skip={5}))                                         # 5. kayıt yok
    t5 = DAY0 + 5 * hours * HR
    assert sim.funding_schedule_at(sd, t5 + hours * HR - 1) is None               # 4. kayıttan ≥ 1 tam aralık geçti, beklenen 5. kayıt yok → bilinmiyor
    assert sim.funding_schedule_at(sd, t5 + hours * HR + 1) is None               # 6. kayıt var ama aralık farkı 2 aralık: güvenilmez
    assert sim.funding_schedule_at(sd, t5 + 2 * hours * HR + 1) is not None       # 6. ve 7. ardışık: yeniden güvenilir


@pytest.mark.parametrize("hours", [8, 4, 2, 1])
def test_stale_funding_is_unknown_by_the_symbols_own_interval(hours):
    sd = _sd(_rows(hours, n=3))
    last = DAY0 + 2 * hours * HR
    assert sim.funding_schedule_at(sd, last + hours * HR - 1) is not None         # henüz bir aralık geçmedi: beklenen kayıt gelecekte
    assert sim.funding_schedule_at(sd, last + hours * HR) is None                 # bir tam aralık geçti, kayıt yok → eski veri → bilinmiyor


def test_stale_8h_rule_is_not_sufficient_for_a_4h_symbol():
    sd = _sd(_rows(4, n=3))
    last = DAY0 + 8 * HR
    assert sim.funding_schedule_at(sd, last + 5 * HR) is None                     # eski kural (≤8s) bunu bilinen sayardı


def test_hold_settlement_boundaries_entry_exit_and_between():
    sd = _sd(_rows(4, rate=0.001, n=12))
    t = DAY0 + 12 * HR                                                            # kayıtlı bir uzlaşma (öncesinde ≥2 kayıt var)
    d = t - 600_000
    assert sim.hold_settlements(sd, d, t, t + 60_000) == []                       # tam giriş anında: (giriş, çıkış] dışında
    assert sim.hold_settlements(sd, d, t - 60_000, t) == [(t, 0.001)]             # tam çıkış anında: dahil
    assert sim.hold_settlements(sd, d, t - 60_000, t + 60_000) == [(t, 0.001)]    # arasında
    assert sim.hold_settlements(sd, d, t + 1, t + 1_800_000) == []                # sonra
    assert sim.funding_cost_usdt(sd, +1, 2.0, 100.0, t, t + 60_000) == 0.0
    assert sim.funding_cost_usdt(sd, +1, 2.0, 100.0, t - 60_000, t) == pytest.approx(0.001 * 200.0)


@pytest.mark.parametrize("hours", [8, 4, 2, 1])
def test_hold_requires_the_expected_record_inside_the_hold_otherwise_unknown(hours):
    rows = [r for r in _rows(hours, n=30) if r[0] != DAY0 + 6 * hours * HR]       # 6. kayıt yok
    sd = _sd(rows)
    d = DAY0 + 6 * hours * HR - 900_000                                            # karar anında takvim bilinir (4. ve 5. kayıt ardışık), 6. uzlaşma 15 dk sonra
    assert sim.funding_schedule_at(sd, d) is not None
    assert sim.hold_settlements(sd, d, d + 60_000, d + 1_800_000) is None          # beklenen 6. kayıt yok → NO_FUNDING_DATA


def test_event_and_random_control_use_identical_funding_behaviour():
    """İkisi de `execute` kullanır: aynı karar anında aynı funding sonucu (ret nedeni veya aynı funding maliyeti)."""
    sd, d = build(tail="up", funding_offset_h=0.2)                                # 12 dk sonra uzlaşma → ikisi de FUNDING_WINDOW
    i = max(k for k, t in enumerate(sd.f5.t) if t + 300_000 <= d)
    m = sim._base_metrics(sd.f5, i)
    out = {k: sim.execute(sd, i, "LONG", k, m, sim.SimConfig(), sim.PROTOCOL_V1, False) for k in (sim.EVENT, sim.RANDOM, sim.REVERSE)}
    assert {type(o).__name__ for o in out.values()} == {"Rejected"} and {o.reason for o in out.values()} == {"FUNDING_WINDOW"}
    nofund = _with_funding(sd, [])
    out = {k: sim.execute(nofund, i, "LONG", k, m, sim.SimConfig(), sim.PROTOCOL_V1, False) for k in (sim.EVENT, sim.RANDOM)}
    assert {o.reason for o in out.values()} == {"NO_FUNDING_DATA"}
    sd2, d2 = build(tail="up")
    i2 = max(k for k, t in enumerate(sd2.f5.t) if t + 300_000 <= d2)
    m2 = sim._base_metrics(sd2.f5, i2)
    ev, rnd = (sim.execute(sd2, i2, "LONG", k, m2, sim.SimConfig(), sim.PROTOCOL_V1, False) for k in (sim.EVENT, sim.RANDOM))
    assert ev.funding_usdt == rnd.funding_usdt and ev.net_usdt == pytest.approx(rnd.net_usdt)


def test_funding_schedule_is_causal_future_records_do_not_change_the_decision_view():
    base = _rows(4, n=12)
    sd_a, sd_b = _sd(base[:5]), _sd(base + [(DAY0 + 99 * HR, 0.5, 4)])
    at = base[4][0] + 600_000
    assert sim.funding_schedule_at(sd_a, at) == sim.funding_schedule_at(sd_b, at)


# ------------------------------------------------------------------ v5 son kanıt: look-ahead, aralık değişimi, kontrol tarafı
@pytest.mark.parametrize("hours", [8, 4, 2, 1])
def test_settlement_exactly_at_entry_exit_and_between_for_every_interval(hours):
    sd = _sd(_rows(hours, rate=0.001, n=40))
    t = DAY0 + 20 * hours * HR                                                     # kayıtlı uzlaşma, öncesinde çok kayıt var
    d = t - 600_000
    cost = lambda a, b: sim.funding_cost_usdt(sd, +1, 2.0, 100.0, a, b)
    assert sim.hold_settlements(sd, d, t, t + 60_000) == [] and cost(t, t + 60_000) == 0.0                         # tam giriş: UYGULANMAZ
    assert sim.hold_settlements(sd, d, t - 60_000, t) == [(t, 0.001)] and cost(t - 60_000, t) == pytest.approx(0.2)  # tam çıkış: UYGULANIR
    assert sim.hold_settlements(sd, d, t - 60_000, t + 60_000) == [(t, 0.001)] and cost(t - 60_000, t + 60_000) == pytest.approx(0.2)  # arası


def test_interval_change_uses_only_records_known_at_each_decision_time():
    rows = _rows(0, n=10, ivs=[4, 4, 4, 4, 1, 1, 1, 1, 1, 1])                        # 4s ... sonra 1s
    sd = _sd(rows)
    t = [r[0] for r in sd.funding]
    change = t[4]                                                                      # ilk 1s-sütunlu kayıt
    before = change - 1                                                                # değişim kaydından 1 ms önce: yalnız eski 4s kayıtlar görülür
    assert sim.next_settlement(sd, before) == t[3] + 4 * HR                            # gelecekteki 1s bilgisi sızmaz: hâlâ 4s takvim
    assert sim.next_settlement(sd, t[2] + 1) == t[2] + 4 * HR                          # değişimden önce kesin 4s
    assert sim.funding_schedule_at(sd, change) is None                                 # değişim anı: iki kayıt farklı aralıkta → bilinmiyor
    assert sim.funding_schedule_at(sd, t[5] - 1) is None                               # t[4] ve t[3] hâlâ farklı (t[5] henüz yok)
    assert sim.next_settlement(sd, t[5] + 1) == t[5] + HR                              # iki ardışık 1s kaydından sonra 1s takvimi


def test_future_interval_records_do_not_leak_into_an_earlier_decision_end_to_end():
    sd, d = build(tail="up", funding_offset_h=3.0)                                    # karar, sonraki uzlaşmadan 3 saat önce
    r5 = [[t] for t in sd.f5.t]
    rows4 = [(t - t % 1000, 0.0001, 4 * HR) for t, _, _ in _funding_grid(r5, hours=4)]
    future = [(d + 2 * HR + k * HR, 0.0001, HR) for k in range(10)]                  # kararın SONRASINDA 1s aralıklı kayıtlar
    full = _with_funding(sd, sorted(set(r for r in rows4 if r[0] <= d + 2 * HR) | set(future)))
    trunc = _with_funding(sd, [r for r in full.funding if r[0] <= d])                  # kararda gerçekten bilinenler
    assert sim.funding_schedule_at(full, d) == sim.funding_schedule_at(trunc, d)
    assert sim.next_settlement(full, d) == sim.next_settlement(trunc, d)
    a, b = run(full, d), run(trunc, d)
    strip = lambda tr: [(x.decision_ms, x.side, x.entry_ms, x.exit_ms, x.entry, x.exit, x.reason) for x in tr]
    assert len(a[0]) == 1 and strip(a[0]) == strip(b[0]) and [r.reason for r in a[1]] == [r.reason for r in b[1]]   # aynı karar


def test_controls_use_the_same_calendar_and_the_same_unknown_data_rule_as_events():
    sd, evs = _control_setup()
    W = (evs[0].decision_ms - 2 * sim.DAY_MS, evs[-1].decision_ms + 2 * sim.DAY_MS)
    r5 = [[t] for t in sd.f5.t]
    sd4 = _with_funding(sd, [(t - t % 1000, 0.0001, 4 * HR) for t, _, _ in _funding_grid(r5, hours=4)])
    rnd, rev, _ = sim.run_controls(sd4, evs, sim.SimConfig(), 20, W, "TRAIN")
    assert rnd and rev
    for tr in rnd + rev:                                                              # her kontrol işleminin kararı 4s takvimde bilinen, 30 dk içinde uzlaşma yok
        ns = sim.next_settlement(sd4, tr.decision_ms)
        assert ns is not None and ns - tr.decision_ms >= 1_800_000
        assert sim.hold_settlements(sd4, tr.decision_ms, tr.entry_ms, tr.exit_ms) is not None
    none = _with_funding(sd, [])                                                      # bilinmeyen veri: kontroller de işlem açmaz (olay tarafıyla aynı kural)
    rnd0, rev0, rep0 = sim.run_controls(none, evs, sim.SimConfig(), 20, W, "TRAIN")
    assert rnd0 == [] and rev0 == [] and rep0["random_unmatched"] == 4
    i = max(k for k, t in enumerate(none.f5.t) if t + 300_000 <= evs[0].decision_ms)
    m = sim._base_metrics(none.f5, i)
    outs = [sim.execute(none, i, "LONG", k, m, sim.SimConfig(), sim.PROTOCOL_V1, False) for k in (sim.EVENT, sim.RANDOM, sim.REVERSE)]
    assert {o.reason for o in outs} == {"NO_FUNDING_DATA"}                            # EVENT, RANDOM, REVERSE: aynı ret nedeni


# ------------------------------------------------------------------ sayım aşaması: yalnız adetler
def test_count_report_matches_count_events_and_exposes_no_performance_fields():
    sd, d = build(tail="up")
    cfg = sim.SimConfig()
    r, c = sim.count_report(sd, cfg, d - 1, d + 1), sim.count_events(sd, cfg, d - 1, d + 1)
    assert all(r[k] == c[k] for k in ("signals", "events", "long", "short", "rejected_by_reason")) and r["events"] == 1
    assert sum(v["long"] + v["short"] for v in r["events_by_month"].values()) == r["events"]
    banned = ("net", "pnl", "r_", "profit", "win", "reason_exit", "stop", "tp")
    import json
    flat = json.dumps(r).lower()
    assert not any(f'"{b}' in flat for b in banned)
    assert set(r) == {"symbol", "signals", "events", "long", "short", "rejected_by_reason", "events_by_month", "rejected_by_month_reason", "signal_stage_not_signal_by_reason"}
    sd2, d2 = build(tail="up", funding_offset_h=0.2)                               # uzlaşma tutma içinde → ret, olay yok
    r2 = sim.count_report(sd2, cfg, d2 - 1, d2 + 1)
    assert r2["events"] == 0 and r2["rejected_by_reason"] == {"FUNDING_WINDOW": 1}


# ------------------------------------------------------------------ ek-1: varsayımsal stres senaryoları ve ek–protokol tutarlılığı
def _studies():
    from pathlib import Path
    return Path(__file__).resolve().parents[1] / "studies"


def test_addendum_defaults_reproduce_the_primary_test_and_tick_frac_sets_the_tick(monkeypatch):
    sd, d = build(tail="up")
    base = run(sd, d)[0]
    same = run(sd, d, sim.SimConfig(tick_frac=0.0, min_notional=0.0))[0]
    assert [(t.entry, t.exit, t.qty, t.net_usdt) for t in base] == [(t.entry, t.exit, t.qty, t.net_usdt) for t in same] and len(base) == 1
    seen = []
    orig = sim.exits.plan_exit
    monkeypatch.setattr(sim.exits, "plan_exit", lambda **kw: (seen.append(kw["tick"]), orig(**kw))[1])
    run(sd, d)
    run(sd, d, sim.SimConfig(tick_frac=0.001))
    i = max(k for k, t in enumerate(sd.f1.t) if t <= d)
    assert seen[0] == sd.tick and seen[1] == pytest.approx(0.001 * sd.f1.o[i])           # tick = oran x giriş referans fiyatı (1m açılış)


def test_min_notional_rejects_below_threshold_only_and_is_off_by_default():
    sd, d = build(tail="up")
    t = run(sd, d)[0][0]
    notional = t.qty * t.entry
    ok = run(sd, d, sim.SimConfig(min_notional=notional * 0.999))
    assert len(ok[0]) == 1
    cut = run(sd, d, sim.SimConfig(min_notional=notional * 1.001))
    assert cut[0] == [] and [r.reason for r in cut[1]] == ["MIN_NOTIONAL"]


def test_addendum_scenarios_match_the_code_and_are_labelled_hypothetical():
    import re
    text = (_studies() / "c20-scalp-onkayit-addendum-1.md").read_text(encoding="utf-8")
    rows = re.findall(r"^\| (S\d_[A-Z0-9_.]+) \| ([^|]+) \| ([^|]+) \|$", text, re.M)
    parsed = []
    for sid, tick, mn in rows:
        tf = float(tick.split("×")[0]) if "×" in tick else 0.0
        parsed.append((sid, tf, float(mn.split()[0]) if mn.strip() != "none" else 0.0))
    assert tuple(parsed) == sim.STRESS_SCENARIOS and len(parsed) == 8
    assert "hypothetical" in text and "not historical Binance rules" in text
    assert "No tick-size rounding" in text and "No lot-step rounding" in text and "No minimum-notional filter" in text
    assert "not an exact representation of real exchange conditions" in text


def test_addendum_hashes_references_and_unchanged_protocol_are_consistent():
    import hashlib
    import json
    from app.farmer_engine.scalp import protocol as P
    st = _studies()
    sha = lambda n: hashlib.sha256((st / n).read_bytes()).hexdigest()
    v4, ad, main = sha("c20-scalp-onkayit-v4-locked.md"), sha("c20-scalp-onkayit-addendum-1.md"), sha("c20-scalp-onkayit.md")
    assert v4 == "1115dec4e92f0532f1287621eae33b6082dc481f80d917bebd7d17544811294e"             # v4 hash korunur, silinmez
    assert (st / "c20-scalp-onkayit-addendum-1.sha256").read_text().split() == [ad, "c20-scalp-onkayit-addendum-1.md"]
    assert (st / "c20-scalp-onkayit.sha256").read_text().split() == [main, "c20-scalp-onkayit.md"]
    v4_bytes, main_bytes = (st / "c20-scalp-onkayit-v4-locked.md").read_bytes(), (st / "c20-scalp-onkayit.md").read_bytes()
    assert main_bytes.startswith(v4_bytes)                                                       # ana belge = v4 + yalnız ek referansı
    tail = main_bytes[len(v4_bytes):].decode()
    assert tail.lstrip().startswith("## 14. Addendum reference") and ad in tail and v4 in tail
    adt = (st / "c20-scalp-onkayit-addendum-1.md").read_text(encoding="utf-8")
    consts = json.loads((st / "c20-scalp-protocol.json").read_text(encoding="utf-8"))["sha256"]
    assert v4 in adt and consts in adt and consts == P.protocol_hash()                            # ek, değişmeyen v4 ve sabitlere bağlı
    assert sha("c20-scalp-protocol.json") == "f9441a81ee38abd8c8d3350a8236f0faa9c7d18198f409046dc4cd09b7a72707"
    hist = json.loads((st / "c20-hash-history.json").read_text(encoding="utf-8"))["history"]
    assert [h["version"] for h in hist] == ["c20-onkayit-v4", "c20-onkayit-v4-addendum-1"]         # önceki sürüm silinmedi
    assert hist[0]["document_sha256"] == v4 and hist[1]["document_sha256"] == ad and hist[1]["main_document_sha256"] == main
    ref2 = json.loads((st / "c20-research-reference-v2.json").read_text(encoding="utf-8"))
    assert ref2["files"] == {"c20-scalp-onkayit.md": main, "c20-scalp-onkayit-addendum-1.md": ad, "c20-scalp-onkayit-v4-locked.md": v4,
                             "c20-scalp-protocol.json": sha("c20-scalp-protocol.json")} and ref2["protocol_constants_sha256"] == consts
    assert ref2["stress_scenarios_hypothetical_not_decision_bearing"] == [x[0] for x in sim.STRESS_SCENARIOS]
    old = json.loads((st / "c20-research-reference.json").read_text(encoding="utf-8"))
    assert old["status"] == "LOCKED" and old["files"]["c20-scalp-onkayit.md"] == v4                # eski referans dokunulmadı


# ------------------------------------------------------------------ ek-1 notu: tick yuvarlaması davranışı
_GOLDEN_PRE_ADDENDUM = r"""{"0:default":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141980000,89.973176439,91.212628,1.393,"TP",1.600360112,1.244462717,false,0]]},"0:delay1":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141260000,1142160000,90.063203439,91.302601,1.393,"TP",1.60015952,1.244270343,false,0]]},"0:slip5":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141980000,90.018149535,91.206976,1.4,"TP",1.537499463,1.196116603,false,0]]},"0:spread4":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141980000,89.982171058,91.223496,1.372,"TP",1.578790733,1.247840191,false,0]]},"1:default":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141680000,89.973176439,89.01438,1.393,"STOP",-1.460268272,-1.135525316,false,0]]},"1:delay1":{"rejects":["1M_NOT_CONFIRMING"],"signals":1,"trades":[]},"1:slip5":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141680000,90.018149535,89.01981,1.4,"STOP",-1.523001921,-1.184838061,false,0]]},"1:spread4":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141680000,89.982171058,89.01547,1.372,"STOP",-1.449106233,-1.145340519,false,0]]},"2:default":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141980000,89.919208723,88.686598,1.397,"TP",1.597201024,1.241657961,false,0]]},"2:delay1":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141260000,1142160000,89.829235723,88.596571,1.397,"TP",1.597402192,1.241850763,false,0]]},"2:slip5":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141980000,89.874235627,88.690896,1.403,"TP",1.534962057,1.194692754,false,0]]},"2:spread4":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141980000,89.910214104,88.665452,1.375,"TP",1.588777122,1.256242649,false,0]]},"3:default":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141680000,89.919208723,90.876336,1.397,"STOP",-1.463392494,-1.137635722,false,0]]},"3:delay1":{"rejects":["1M_NOT_CONFIRMING"],"signals":1,"trades":[]},"3:slip5":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141680000,89.874235627,90.871711,1.403,"STOP",-1.52625123,-1.187912937,false,0]]},"3:spread4":{"rejects":[],"signals":1,"trades":[["SHORT",1141200000,1141200000,1141680000,89.910214104,90.875415,1.375,"STOP",-1.451441352,-1.147651551,false,0]]},"4:default":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1142100000,89.973176439,89.919208723,1.393,"CLOSE_STALE",-0.200472074,-0.155889928,false,0]]},"4:delay1":{"rejects":["FLAT_1M_BAR"],"signals":1,"trades":[]},"4:slip5":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1142100000,90.018149535,89.874235627,1.4,"CLOSE_STALE",-0.327404141,-0.254708075,false,0]]},"4:spread4":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1142100000,89.982171058,89.910214104,1.372,"CLOSE_STALE",-0.222131117,-0.175567369,false,0]]},"5:default":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141380000,89.973176439,89.01438,1.393,"STOP",-1.460268272,-1.135525316,true,0]]},"5:delay1":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141260000,1141380000,90.063203439,89.104344,1.393,"STOP",-1.460481395,-1.135657828,true,0]]},"5:slip5":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141380000,90.018149535,89.01981,1.4,"STOP",-1.523001921,-1.184838061,true,0]]},"5:spread4":{"rejects":[],"signals":1,"trades":[["LONG",1141200000,1141200000,1141380000,89.982171058,89.01547,1.372,"STOP",-1.449106233,-1.145340519,true,0]]},"6:default":{"rejects":["FUNDING_WINDOW"],"signals":1,"trades":[]},"6:delay1":{"rejects":["FUNDING_WINDOW"],"signals":1,"trades":[]},"6:slip5":{"rejects":["FUNDING_WINDOW"],"signals":1,"trades":[]},"6:spread4":{"rejects":["FUNDING_WINDOW"],"signals":1,"trades":[]},"7:default":{"rejects":[],"signals":1,"trades":[["LONG",1165500000,1165500000,1166280000,89.973176439,91.212628,1.393,"TP",1.600360112,1.244462717,false,0]]},"7:delay1":{"rejects":[],"signals":1,"trades":[["LONG",1165500000,1165560000,1166460000,90.063203439,91.302601,1.393,"TP",1.60015952,1.244270343,false,0]]},"7:slip5":{"rejects":[],"signals":1,"trades":[["LONG",1165500000,1165500000,1166280000,90.018149535,91.206976,1.4,"TP",1.537499463,1.196116603,false,0]]},"7:spread4":{"rejects":[],"signals":1,"trades":[["LONG",1165500000,1165500000,1166280000,89.982171058,91.223496,1.372,"TP",1.578790733,1.247840191,false,0]]}}"""


def _golden_cases():
    cases = [dict(tail="up"), dict(tail="down"), dict(tail="up", flip=True), dict(tail="down", flip=True), dict(tail="flat"), dict(tail="up", big_range_tail=True),
             dict(tail="up", funding_offset_h=0.2), dict(tail="up", funding_offset_h=-3.75)]
    cfgs = {"default": {}, "delay1": dict(entry_delay_bars=1), "slip5": dict(extra_slippage_bps=5.0), "spread4": dict(spread_bps=4.0)}
    return [(f"{i}:{cn}", kw, ck) for i, kw in enumerate(cases) for cn, ck in cfgs.items()]


def test_tick_free_behaviour_is_identical_to_the_code_before_addendum_1():
    """Altın değerler, ek-1 değişikliğinden ÖNCEKİ kodla (4ddf4be) üretildi; sentetik veri, gerçek veri yok."""
    import json
    gold = json.loads(_GOLDEN_PRE_ADDENDUM)
    assert len(gold) == 32 and sum(len(v["trades"]) for v in gold.values()) == 25
    for key, kw, ck in _golden_cases():
        r5, r15, r1, d = make_rows(**kw)
        sd = sim.build_symbol_data("TESTUSDT", r5, r15, r1, tick=0.01, step=0.001, funding=_funding_grid(r5))
        tr, rj, sg = sim.run_events(sd, sim.SimConfig(**ck), d - 1, d + 1)
        got = {"trades": [[t.side, t.decision_ms, t.entry_ms, t.exit_ms, round(t.entry, 9), round(t.exit, 9), round(t.qty, 9), t.reason, round(t.net_usdt, 9),
                           round(t.net_r, 9), t.ambiguous, round(t.funding_usdt, 9)] for t in tr], "rejects": [r.reason for r in rj], "signals": len(sg)}
        assert got == gold[key], key


def _plans(flip, tick_frac, monkeypatch):
    import dataclasses
    sd, d = build(tail="up", flip=flip)
    sd = dataclasses.replace(sd, tick=1e-12)                                      # ana test: yuvarlama yok
    seen = []
    orig = sim.exits.plan_exit

    def spy(**kw):
        out = orig(**kw)
        seen.append((kw, out))
        return out
    monkeypatch.setattr(sim.exits, "plan_exit", spy)
    trades = run(sd, d, sim.SimConfig(tick_frac=tick_frac))[0]
    monkeypatch.setattr(sim.exits, "plan_exit", orig)
    i = max(k for k, t in enumerate(sd.f1.t) if t <= d)
    return sd, trades, seen[0], sd.f1.o[i]


@pytest.mark.parametrize("flip", [False, True])
@pytest.mark.parametrize("frac", [0.0001, 0.0005])
def test_tick_rounding_is_outward_on_grid_deterministic_and_does_not_snap_fills(flip, frac, monkeypatch):
    sd, base_trades, (_, plan0), _ = _plans(flip, 0.0, monkeypatch)
    sd, trades, (kw, plan), ref = _plans(flip, frac, monkeypatch)
    sd_b, trades_b, (_, plan_b), _ = _plans(flip, frac, monkeypatch)
    assert plan == plan_b and [(t.entry, t.exit, t.qty) for t in trades] == [(t.entry, t.exit, t.qty) for t in trades_b]       # deterministik
    tick = frac * ref
    assert kw["tick"] == pytest.approx(tick) and plan0.side == plan.side
    s = 1 if plan.side == "LONG" else -1
    on_grid = lambda x: abs(x / tick - round(x / tick)) < 1e-6
    assert on_grid(plan.stop) and on_grid(plan.take_profit) and on_grid(plan.be_stop)                                          # seviyeler ızgarada
    assert s * (plan0.stop - plan.stop) >= 0 and s * (plan.take_profit - plan0.take_profit) >= 0                               # stop ve hedef DIŞA (uzağa)
    assert abs(plan.stop - plan0.stop) < tick + 1e-9 and abs(plan.take_profit - plan0.take_profit) < tick + 1e-9              # < 1 tick
    assert s * (plan.be_stop - plan0.be_stop) >= -1e-12                                                                         # başa baş stop fiyata doğru
    assert plan.net_rr >= sim.PROTOCOL_V1.min_net_rr - 1e-6                                                                     # ödül/risk tabanı yuvarlamadan sonra korunur
    assert sim.PROTOCOL_V1.trail_enabled is False                                                                               # trailing kapalı
    assert trades[0].entry == base_trades[0].entry and trades[0].entry == pytest.approx(ref * (1 + s * 3e-4))                  # giriş dolumu yuvarlanmaz: ref x (1 + 3 bp), tick'ten bağımsız
    assert trades[0].qty * abs(trades[0].entry - plan.stop) <= sim.SimConfig().max_loss_usdt + 1e-9                             # risk bütçesi yuvarlanmış stopla korunur


def test_tick_note_record_is_consistent_and_leaves_all_earlier_hashes_unchanged():
    import hashlib
    import json
    st = _studies()
    sha = lambda n: hashlib.sha256((st / n).read_bytes()).hexdigest()
    rec = json.loads((st / "c20-addendum-1-tick-note-record.json").read_text(encoding="utf-8"))
    assert rec["note_sha256"] == sha("c20-addendum-1-tick-note.md") and (st / "c20-addendum-1-tick-note.sha256").read_text().split() == [rec["note_sha256"], "c20-addendum-1-tick-note.md"]
    a = rec["anchors_unchanged"]
    assert a["v4_document_sha256"] == sha("c20-scalp-onkayit-v4-locked.md") and a["addendum_1_sha256"] == sha("c20-scalp-onkayit-addendum-1.md")
    assert a["main_document_sha256"] == sha("c20-scalp-onkayit.md") and a["protocol_json_sha256"] == sha("c20-scalp-protocol.json")
    text = (st / "c20-addendum-1-tick-note.md").read_text(encoding="utf-8")
    assert all(h in text for h in (a["v4_document_sha256"], a["addendum_1_sha256"], a["protocol_json_sha256"], a["protocol_constants_sha256"]))
    assert rec["status"] == "LOCKED" and rec["adds_no_rule"] is True


def test_addendum_1_and_tick_note_are_locked_and_every_locked_file_matches_its_recorded_hash():
    import hashlib
    import json
    st = _studies()
    sha = lambda n: hashlib.sha256((st / n).read_bytes()).hexdigest()
    ref2 = json.loads((st / "c20-research-reference-v2.json").read_text(encoding="utf-8"))
    hist = json.loads((st / "c20-hash-history.json").read_text(encoding="utf-8"))["history"]
    rec = json.loads((st / "c20-addendum-1-tick-note-record.json").read_text(encoding="utf-8"))
    assert ref2["status"] == "LOCKED" and hist[1]["status"] == "LOCKED" and rec["status"] == "LOCKED" and hist[0]["status"].startswith("LOCKED")
    assert ref2["locked_at_local"] == hist[1]["locked_at_local"] == rec["locked_at_local"]
    for name, side in (("c20-scalp-onkayit-v4-locked.md", "c20-scalp-onkayit-v4-locked.sha256"), ("c20-scalp-onkayit-addendum-1.md", "c20-scalp-onkayit-addendum-1.sha256"),
                       ("c20-addendum-1-tick-note.md", "c20-addendum-1-tick-note.sha256"), ("c20-scalp-onkayit.md", "c20-scalp-onkayit.sha256"),
                       ("c20-scalp-protocol.json", "c20-scalp-protocol.sha256")):
        assert (st / side).read_text(encoding="utf-8").split() == [sha(name), name], name
    assert ref2["files"]["c20-scalp-onkayit-v4-locked.md"] == hist[0]["document_sha256"] and ref2["files"]["c20-scalp-onkayit-addendum-1.md"] == hist[1]["document_sha256"]
    assert "TRAIN performance test" in ref2["forbidden_until_new_approval"] and "VALID" in ref2["forbidden_until_new_approval"]


# ------------------------------------------------------------------ TRAIN kriter değerlendirmesi `decide` ile aynı sonucu vermeli
def _train_set(mean_pos, n=400, symbols=40, n_days=150):
    out = []
    for k in range(n):
        r = (1.0 if (k % 10) < (6 if mean_pos else 3) else -1.0)
        out.append(mk(r, symbol=f"S{k % symbols}USDT", day=k % n_days))
    return out


@pytest.mark.parametrize("train_pos, rnd_r, rev_r, n, expect", [
    (True, -0.5, -0.5, 400, True),
    (False, -0.5, -0.5, 400, False),
    (True, 0.9, -0.5, 400, False),
    (True, -0.5, 0.9, 400, False),
    (True, -0.5, -0.5, 200, False),
])
def test_train_criteria_agrees_with_decide_and_never_reads_valid(train_pos, rnd_r, rev_r, n, expect):
    train = _train_set(train_pos, n=n)
    rnd = [mk(rnd_r, kind="RANDOM", day=k) for k in range(n)]
    rev = [mk(rev_r, kind="REVERSE", day=k) for k in range(n)]
    W = (0, 150 * sim.DAY_MS)
    out = sim.train_criteria(train, rnd, rev, W)
    d = sim.decide(train, [], rnd, rev, W)
    assert out["train_pass"] is expect
    assert (d.get("stage") == "VALID") is expect or d["verdict"] == "INSUFFICIENT_SAMPLE"                       # decide: TRAIN geçerse VALID aşamasına gider
    if n >= 300:
        assert len(out["criteria"]) == 9 and out["train_pass"] == all(c["pass"] for c in out["criteria"])
        assert out["boot_lower"] == d["boot_lower"] and out["folds"] == d["folds"] and out["concentration"] == d["concentration"]
    else:
        assert out["verdict"] == "INSUFFICIENT_SAMPLE"


# ------------------------------------------------------------------ TRAIN sürücüsü (sentetik veri; gerçek veri yok)
def test_train_driver_scenario_runner_and_report_use_locked_settings_and_synthetic_data_only():
    import sys
    from pathlib import Path
    sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
    import c20_train as C
    sd, d = build(tail="up")
    C.START, C.END, C.WINDOW = d - 1, d + 1, (d - 1, d + 1)                  # sentetik pencere (gerçek TRAIN penceresi değil)
    out = C.run_scenario(sd, 0.0, 0.0)
    assert out["signals"] >= 1 and len(out["events"]) == 1 and set(out) == {"events", "randoms", "reverses", "rejected_by_reason", "signals", "control_report"}
    assert [x[0] for x in C.SCENARIOS] == ["PRIMARY"] + [x[0] for x in sim.STRESS_SCENARIOS] and C.SEED == 20
    # birincil ve stres senaryosu aynı sürücüden geçer; sınırlı stres min-notional'ı MIN_NOTIONAL olarak sayar
    big = C.run_scenario(sd, 0.0, 1e9)
    assert big["events"] == [] and big["rejected_by_reason"].get("MIN_NOTIONAL", 0) >= 1
    per = [{"symbol": "TESTUSDT", "scen": {sid: C.run_scenario(sd, tf, mn) for sid, tf, mn in C.SCENARIOS[:2]}}]
    rep = C.scenario_report("PRIMARY", 0.0, 0.0, per)
    assert rep["scenario"] == "PRIMARY" and "criteria_result" in rep and rep["criteria_result"]["verdict"] == "INSUFFICIENT_SAMPLE"      # sentetik: 300'ün altı
    f = C.fees_funding(sim.Trade("EVENT", "X", "LONG", 0, 0, 1, 100.0, 101.0, 2.0, "TP", 1.0, 1.0, 60, False, 0.1) and [sim.Trade("EVENT", "X", "LONG", 0, 0, 1, 100.0, 101.0, 2.0, "TP", 1.0, 1.0, 60, False, 0.1)])
    assert f["fees_usdt"] == pytest.approx(2.0 * 100.0 * 5e-4 + 2.0 * 101.0 * 5e-4) and f["gross_usdt_before_costs"] == pytest.approx(1.0 + f["fees_usdt"] + 0.1)
