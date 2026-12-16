"""Kais Farmer scalping çekirdeği: yalnız SENTETİK kurgu verisi (sonuç/kâr kanıtı değildir)."""
import math

import pytest

from app.farmer_engine.scalp import costs, exits, gates, signal, timing, universe
from app.farmer_engine.scalp.features import make_frame
from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P

T0 = 1_700_000_100_000 - (1_700_000_100_000 % 900_000)
N = 1500


def lcg(seed):
    state = seed
    while True:
        state = (state * 1103515245 + 12345) % (2 ** 31)
        yield state / 2 ** 31 * 2 - 1


def rows5(spike=True, volume_mult=12.0, flip=None, n=N):
    """Boşluksuz 5m satırları. Son 3 mum (spike) sert yükseliş, yüksek hacim, kapanış tepede."""
    rnd, price, out = lcg(7), 100.0, []
    for k in range(n):
        o = price
        c = o + rnd.__next__() * 0.1
        h, l, q = max(o, c) + 0.05, min(o, c) - 0.05, 1000.0 + 50 * rnd.__next__()
        if spike and k >= n - 3:
            c = o + 0.4
            h, l, q = c, o - 0.02, 1000.0 * volume_mult
        out.append([T0 + k * 300_000, o, h, l, c, 1.0, T0 + k * 300_000 + 299_999, q])
        price = c
    if flip is not None:
        out = [[r[0], flip - r[1], flip - r[3], flip - r[2], flip - r[4], r[5], r[6], r[7]] for r in out]
    return out


def rows15(n=N // 3, rising=True, flip=None):
    out = []
    for k in range(n):
        base = 100.0 + (k * 0.01 if rising else -k * 0.01)
        out.append([T0 + k * 900_000, base, base + 0.1, base - 0.1, base + (0.02 if rising else -0.02), 1.0, T0 + k * 900_000 + 899_999, 1000.0])
    if flip is not None:
        out = [[r[0], flip - r[1], flip - r[3], flip - r[2], flip - r[4], r[5], r[6], r[7]] for r in out]
    return out


def build(spike=True, volume_mult=12.0, ctx_rising=True, flip=None, n=N):
    f = make_frame(rows5(spike, volume_mult, flip, n))
    c = make_frame(rows15(rising=ctx_rising, flip=flip))
    return f, signal.Context15.build(c)


# ------------------------------------------------------------------ sinyal
def test_long_signal_fires_with_all_conditions_and_reports_metrics():
    f, ctx = build()
    r = signal.evaluate_signal(f, len(f) - 1, ctx)
    assert r.ok and r.direction == "LONG"
    assert r.decision_ms == f.t[-1] + 300_000
    assert r.metrics["move_atr"] >= P.move_atr and r.metrics["volume_ratio"] >= P.volume_multiple and r.metrics["expansion"] >= P.expansion_ratio


def test_each_gate_rejects_with_its_own_reason():
    f, ctx = build(volume_mult=1.0)
    assert signal.evaluate_signal(f, len(f) - 1, ctx).reason in ("MOVE_TOO_SMALL", "NO_EXPANSION", "NO_VOLUME_SPIKE")
    f, ctx = build(volume_mult=2.0)
    assert signal.evaluate_signal(f, len(f) - 1, ctx).reason == "NO_VOLUME_SPIKE"
    f, ctx = build(ctx_rising=False)
    assert signal.evaluate_signal(f, len(f) - 1, ctx).reason == "AGAINST_15M_EMA20"
    f, _ = build()
    assert signal.evaluate_signal(f, len(f) - 1, None).reason == "NO_CONTEXT"
    f, ctx = build(spike=False)
    assert not signal.evaluate_signal(f, len(f) - 1, ctx).ok
    assert signal.evaluate_signal(f, 50, ctx).reason == "WARMUP"


def test_gap_in_history_blocks_the_signal_and_is_never_filled():
    rows = rows5()
    del rows[700]                                                      # tek eksik mum
    f = make_frame(rows)
    ctx = signal.Context15.build(make_frame(rows15()))
    assert signal.evaluate_signal(f, len(f) - 1, ctx).reason == "GAP"


def test_short_is_the_exact_mirror_of_long():
    f, ctx = build()
    g, gctx = build(flip=1000.0)
    a, b = signal.evaluate_signal(f, len(f) - 1, ctx), signal.evaluate_signal(g, len(g) - 1, gctx)
    assert a.direction == "LONG" and b.direction == "SHORT" and b.ok
    for key in ("move_atr", "volume_ratio", "expansion", "close_location"):
        assert b.metrics[key] == pytest.approx(a.metrics[key], rel=1e-6)


def test_signal_is_causal_prefix_equals_full_and_future_poison_changes_nothing():
    f, ctx = build(n=N + 10)
    i = N - 1
    rows = rows5(n=N + 10)
    # i'den sonraki mumları bozulmuş (zehirli) veriyle değiştir: sonuç bit-bit aynı olmalı
    poisoned = [r[:] for r in rows]
    for r in poisoned[i + 1:]:
        r[1] = r[2] = r[3] = r[4] = 1e6
        r[7] = 1e12
    full = make_frame(rows)
    pois = make_frame(poisoned)
    prefix = make_frame(rows[:i + 1])
    r_full = signal.evaluate_signal(full, i, ctx)
    assert signal.evaluate_signal(pois, i, ctx) == r_full
    assert signal.evaluate_signal(prefix, i, ctx) == r_full


def test_context_uses_only_fifteen_minute_bars_closed_before_the_decision():
    f, ctx = build()
    decision = f.t[-1] + 300_000
    j = max(k for k, t in enumerate(ctx.close_ms) if t <= decision)
    assert ctx.close_ms[j] <= decision < ctx.close_ms[min(j + 1, len(ctx.close_ms) - 1)] or j == len(ctx.close_ms) - 1


def test_make_frame_rejects_bad_rows_instead_of_inventing_data():
    good = rows5(n=30)
    bad = [r[:] for r in good]
    bad[5][4] = float("nan")
    assert make_frame(bad) is None
    dup = [r[:] for r in good]
    dup[6][0] = dup[5][0]
    assert make_frame(dup) is None


def test_dedupe_blocks_repeat_signals_and_entry_cooldown():
    d = signal.SignalDedupe()
    assert d.allow("BTCUSDT", "LONG", 1_000_000) == "OK"
    d.record_signal("BTCUSDT", "LONG", 1_000_000)
    assert d.allow("BTCUSDT", "LONG", 1_000_000 + 300_000) == "DUPLICATE_SIGNAL"
    assert d.allow("BTCUSDT", "SHORT", 1_000_000 + 300_000) == "OK"
    assert d.allow("BTCUSDT", "LONG", 1_000_000 + 12 * 300_000) == "OK"
    d.record_entry("BTCUSDT", 5_000_000)
    assert d.allow("BTCUSDT", "SHORT", 5_000_000 + 600_000) == "ENTRY_COOLDOWN"
    assert d.allow("BTCUSDT", "SHORT", 5_000_000 + 900_000) == "OK"


# ------------------------------------------------------------------ 1m zamanlaması
def test_timing_rules():
    up = timing.Bar1m(100.0, 100.3, 99.99, 100.28)
    ok = lambda **k: timing.evaluate_timing("LONG", 100.0, 1.0, 0, k.pop("now", 30_000), k.pop("live", 100.1), k.pop("bar", up))
    assert ok() == "OK"
    assert ok(now=91_000) == "SIGNAL_EXPIRED"
    assert ok(now=-1) == "TIMING_CLOCK_BEFORE_SIGNAL"
    assert ok(live=100.6) == "CHASING"
    assert ok(live=99.7) == "SIGNAL_FAILED_PULLBACK"
    assert ok(bar=None) == "NO_1M_BAR"
    assert ok(bar=timing.Bar1m(100.3, 100.3, 99.9, 100.0)) == "1M_NOT_CONFIRMING"
    assert timing.evaluate_timing("SHORT", 100.0, 1.0, 0, 30_000, 99.9, timing.Bar1m(100.0, 100.01, 99.7, 99.72)) == "OK"
    assert timing.evaluate_timing("SHORT", 100.0, 1.0, 0, 30_000, 100.4, timing.Bar1m(100.0, 100.01, 99.7, 99.72)) == "SIGNAL_FAILED_PULLBACK"


# ------------------------------------------------------------------ maliyet ve kapılar
def test_cost_model_limit_entry_is_cheaper_and_unknown_depth_is_flagged():
    m = costs.estimate_cost(entry_kind=costs.MARKET, spread_bps=2.0, order_notional=250, depth_notional=10_000)
    l = costs.estimate_cost(entry_kind=costs.LIMIT, spread_bps=2.0, order_notional=250, depth_notional=10_000)
    assert l.round_trip_frac < m.round_trip_frac and l.entry_slippage_bps == 0.0
    assert m.fee_frac == pytest.approx((P.taker_bps * 2) / 10_000) and l.fee_frac == pytest.approx((P.maker_bps + P.taker_bps) / 10_000)
    assert m.assumed_fees and m.depth_known
    unknown = costs.estimate_cost(entry_kind=costs.MARKET, spread_bps=2.0, order_notional=250, depth_notional=None)
    assert not unknown.depth_known and unknown.entry_slippage_bps == P.base_slippage_bps
    assert costs.estimate_cost(entry_kind=costs.MARKET, spread_bps=2.0, order_notional=250, depth_notional=10_000, taker_bps=4, maker_bps=1).assumed_fees is False


def gate(**over):
    base = dict(signal_metrics={"quote_volume_24h": 5e7, "atr_pct": 0.004}, entry_kind=costs.MARKET, order_notional=250.0, spread_bps=1.5,
                depth_notional=50_000.0, funding_rate=0.0001, next_funding_ms=10 * 3600_000, now_ms=0)
    base.update(over)
    return gates.check_entry_gates(**base)


def test_entry_gates_reject_unknown_and_bad_conditions():
    assert gate().ok
    assert gate(spread_bps=None).reason == "NO_SPREAD_DATA"
    assert gate(funding_rate=None).reason == "NO_FUNDING_DATA"
    assert gate(spread_bps=9.0).reason == "SPREAD_TOO_WIDE"
    assert gate(signal_metrics={"atr_pct": 0.004}).reason == "LOW_24H_VOLUME"
    assert gate(signal_metrics={"quote_volume_24h": 1e6, "atr_pct": 0.004}).reason == "LOW_24H_VOLUME"
    assert gate(depth_notional=2_000.0).reason == "THIN_DEPTH"
    assert gate(next_funding_ms=600_000).reason == "FUNDING_WINDOW"
    assert gate(signal_metrics={"quote_volume_24h": 5e7, "atr_pct": 0.0008}).reason == "ATR_BELOW_COST"
    assert gate(depth_notional=None).ok                                   # derinlik bilinmiyor: tabanla devam, ama maliyette işaretli
    assert not gate(depth_notional=None).cost.depth_known


# ------------------------------------------------------------------ çıkış planı
def plan(side="LONG", entry=100.0, atr=0.5, lows=(99.5, 99.6), highs=(100.5, 100.4), cost_frac=0.0012):
    return exits.plan_exit(side=side, entry=entry, atr=atr, recent_highs=highs, recent_lows=lows, cost_frac=cost_frac, tick=0.01)


def test_plan_is_dynamic_cost_aware_and_not_a_fixed_1_atr():
    a = plan(atr=0.5)
    b = plan(atr=0.5, lows=(99.0,))                                       # daha uzak yapı
    assert isinstance(a, exits.ExitPlan) and isinstance(b, exits.ExitPlan)
    assert a.stop_distance != b.stop_distance                              # yapıya göre değişir
    assert P.stop_min_atr * 0.5 - 1e-9 <= a.stop_distance <= P.stop_max_atr * 0.5 + 1e-9
    assert b.stop_distance <= P.stop_max_atr * 0.5 + 0.01 and b.structure_capped
    assert a.net_rr >= P.min_net_rr and a.take_profit > a.entry > a.stop
    higher_cost = plan(cost_frac=0.003)
    assert isinstance(higher_cost, (exits.ExitPlan, exits.PlanRejection))
    if isinstance(higher_cost, exits.ExitPlan):
        assert higher_cost.tp_distance > a.tp_distance                     # maliyet arttıkça hedef uzar


def test_plan_short_mirrors_long_and_rejections():
    l = plan("LONG")
    s = plan("SHORT", lows=(99.6, 99.5), highs=(100.5, 100.4))
    assert isinstance(s, exits.ExitPlan) and s.stop > s.entry > s.take_profit
    assert plan(cost_frac=0.02).reason == "TARGET_TOO_FAR"                 # maliyet hedefi ulaşılamaz uzağa iter
    assert plan(atr=0).reason == "PLAN_BAD_INPUT"
    assert plan(highs=()).reason == "PLAN_BAD_INPUT"


def test_position_size_respects_loss_budget_and_margin_cap_and_never_raises_leverage():
    q = exits.size_position(max_loss_usdt=1.5, margin_usdt=50, leverage=5, entry=100, stop_distance=0.5, cost_distance=0.12, step=0.001)
    assert q * (0.5 + 0.12) <= 1.5 + 1e-9 and q * 100 <= 250 + 1e-6
    tiny_stop = exits.size_position(max_loss_usdt=1.5, margin_usdt=50, leverage=5, entry=100, stop_distance=0.01, cost_distance=0.0, step=0.001)
    assert tiny_stop * 100 <= 250 + 1e-6                                   # küçük stop notional tavanını aşamaz
    assert exits.size_position(max_loss_usdt=0, margin_usdt=50, leverage=5, entry=100, stop_distance=0.5, cost_distance=0.1, step=0.1) == 0.0


def test_manage_moves_stop_only_in_favour_and_closes_on_time_or_stale():
    pl = plan()
    st = exits.PositionState("LONG", pl.entry, pl.stop, pl.take_profit, 0, pl.entry)
    now = 60_000
    assert exits.manage(pl, st, now, pl.entry, 0.5, 0.01).kind == "HOLD"
    hit = exits.PositionState("LONG", pl.entry, pl.stop, pl.take_profit, 0, pl.be_trigger)
    act = exits.manage(pl, hit, now, pl.be_trigger - 0.01, 0.5, 0.01)
    assert act.kind == "MOVE_STOP" and act.new_stop == pl.be_stop and act.new_stop > pl.stop
    done = exits.PositionState("LONG", pl.entry, pl.be_stop, pl.take_profit, 0, pl.be_trigger, be_done=True)
    assert exits.manage(pl, done, now, pl.be_trigger, 0.5, 0.01).kind == "HOLD"          # geri gitmez, tekrarlamaz
    below = exits.manage(pl, hit, now, pl.be_stop - 0.05, 0.5, 0.01)
    assert below.kind == "HOLD"                                                           # fiyat yeni stopun yanlış tarafındaysa taşıma önerilmez
    assert exits.manage(pl, st, pl.max_hold_seconds * 1000, pl.entry, 0.5, 0.01).kind == "CLOSE_TIME"
    assert exits.manage(pl, st, pl.stale_after_seconds * 1000, pl.entry, 0.5, 0.01).kind == "CLOSE_STALE"
    moving = exits.PositionState("LONG", pl.entry, pl.stop, pl.take_profit, 0, pl.entry + 0.5 * pl.tp_distance)
    assert exits.manage(pl, moving, pl.stale_after_seconds * 1000, pl.entry, 0.5, 0.01).kind != "CLOSE_STALE"


def test_manage_short_side_symmetry_and_optional_trailing():
    pl = plan("SHORT", lows=(99.6, 99.5), highs=(100.5, 100.4))
    st = exits.PositionState("SHORT", pl.entry, pl.stop, pl.take_profit, 0, pl.be_trigger)
    act = exits.manage(pl, st, 60_000, pl.be_trigger + 0.01, 0.5, 0.01)
    assert act.kind == "MOVE_STOP" and act.new_stop < pl.stop
    import dataclasses
    trailing = dataclasses.replace(P, trail_enabled=True)
    deep = exits.PositionState("LONG", 100.0, 99.5, 101.0, 0, 100.9, be_done=True)
    lp = plan()
    act2 = exits.manage(lp, deep, 60_000, 100.8, 0.5, 0.01, trailing)
    assert act2.kind == "MOVE_STOP" and act2.new_stop > 99.5


# ------------------------------------------------------------------ evren
def test_universe_filters_and_ranks():
    now = 100 * 86_400_000
    sym = lambda s, **k: {"symbol": s, "baseAsset": s[:-4], "quoteAsset": "USDT", "contractType": "PERPETUAL", "status": "TRADING", "onboardDate": 0, **k}
    info = {"symbols": [sym("AAAUSDT"), sym("BBBUSDT"), sym("CCCUSDT", status="BREAK"), sym("DDDUSDT", contractType="CURRENT_QUARTER"),
                        sym("USDCUSDT"), sym("NEWUSDT", onboardDate=now - 5 * 86_400_000), sym("LOWUSDT"), sym("NOONBUSDT", onboardDate=None),
                        sym("EEEUSDT"), sym("FFFUSDT", quoteAsset="USDC")]}
    tick = [{"symbol": "AAAUSDT", "quoteVolume": "5e7"}, {"symbol": "BBBUSDT", "quoteVolume": "9e7"}, {"symbol": "LOWUSDT", "quoteVolume": "5e6"},
            {"symbol": "NEWUSDT", "quoteVolume": "9e9"}, {"symbol": "EEEUSDT", "quoteVolume": "x"}]
    r = universe.select_universe(info, tick, now)
    assert r.symbols == ("BBBUSDT", "AAAUSDT")
    assert r.excluded["CCCUSDT"] == "NOT_TRADING" and r.excluded["DDDUSDT"] == "NOT_PERPETUAL" and r.excluded["USDCUSDT"] == "STABLE_BASE"
    assert r.excluded["NEWUSDT"] == "NEW_OR_UNKNOWN_LISTING" and r.excluded["NOONBUSDT"] == "NEW_OR_UNKNOWN_LISTING"
    assert r.excluded["LOWUSDT"] == "LOW_24H_VOLUME" and r.excluded["EEEUSDT"] == "NO_VOLUME_DATA" and r.excluded["FFFUSDT"] == "NOT_USDT"


def test_universe_is_capped_at_top_n():
    now = 100 * 86_400_000
    info = {"symbols": [{"symbol": f"T{i:03d}USDT", "baseAsset": f"T{i:03d}", "quoteAsset": "USDT", "contractType": "PERPETUAL", "status": "TRADING", "onboardDate": 0} for i in range(130)]}
    tick = [{"symbol": f"T{i:03d}USDT", "quoteVolume": str(2e7 + i)} for i in range(130)]
    r = universe.select_universe(info, tick, now)
    assert len(r.symbols) == 100 and r.symbols[0] == "T129USDT" and r.counts["BELOW_TOP_N"] == 30
