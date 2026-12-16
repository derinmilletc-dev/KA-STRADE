"""C20 kök neden analizi, AŞAMA 1: TRAIN işlem kayıtlarını (olay + RANDOM + REVERSE) YENİDEN ÜRETİR ve açıklayıcı alanlarla zenginleştirir.
YALNIZ okuma/açıklama: C20 sabitleri, eşikleri, filtreleri, simülatör ve protokol DEĞİŞMEZ. Aynı `SimConfig()` ve aynı kod; birincil sonuçla birebir eşleşmesi
doğrulanır (n=9.871, toplam net R, kontrol sayıları). VALID, C14 OOS, C19 sealed OKUNMAZ (yalnız TRAIN ayları 2025-03..09). Emir yok.

  python c20_rca.py --data /home/claude/c20-data --out studies/c20-data/rca/rows.csv
"""
from __future__ import annotations

import argparse
import csv
import json
import math
import sys
from concurrent.futures import ProcessPoolExecutor
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from app.farmer_engine.scalp import exits, signal  # noqa: E402
from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P  # noqa: E402
from app.research.c20 import sim  # noqa: E402
from c20_count import END, START, STEP, TICK, load_symbol  # noqa: E402
import c20_train as TR  # noqa: E402  (yalnız check_lock ve sabitler)

MINS = (1, 3, 5, 10, 15, 30)
PLANS: dict = {}
_LAST: list = [None]
_orig_plan, _orig_exec = exits.plan_exit, sim.execute


def _plan_spy(**kw):
    out = _orig_plan(**kw)
    _LAST[0] = out
    return out


def _exec_spy(sd, i, side, kind, metrics, cfg, p, apply_timing, idx1=None):
    _LAST[0] = None
    out = _orig_exec(sd, i, side, kind, metrics, cfg, p, apply_timing, idx1)
    if isinstance(out, sim.Trade) and isinstance(_LAST[0], exits.ExitPlan):
        PLANS[(out.kind, out.symbol, out.side, out.decision_ms, out.entry_ms)] = (_LAST[0], dict(metrics), i)
    return out


def er(closes, n):
    """Kaufman verimlilik oranı: |net değişim| / toplam yol (geçmiş n kapanış)."""
    if len(closes) < n + 1:
        return None
    seg = closes[-(n + 1):]
    path = sum(abs(seg[k + 1] - seg[k]) for k in range(n))
    return abs(seg[-1] - seg[0]) / path if path > 0 else None


def enrich(sd, t: sim.Trade, idx1, t5, full: bool):
    plan, m, i = PLANS[(t.kind, t.symbol, t.side, t.decision_ms, t.entry_ms)]
    s = 1 if t.side == "LONG" else -1
    f1, f5 = sd.f1, sd.f5
    ke = idx1[t.entry_ms]
    kx = idx1[t.exit_ms - 60_000]                                         # çıkış mumu (kapanış = exit_ms)
    ref = f1.o[ke]
    if t.reason == "TP":
        raw = plan.take_profit
    elif t.reason == "STOP":
        raw = plan.stop
    elif t.reason in ("CLOSE_TIME", "CLOSE_STALE"):
        raw = f1.c[kx]
    else:
        raw = None                                                         # BE_STOP: ham seviye ana aşamada sabit kaymadan türetilir
    sd_ = plan.stop_distance
    r = {"kind": t.kind, "symbol": t.symbol, "side": t.side, "decision_ms": t.decision_ms, "entry_ms": t.entry_ms, "exit_ms": t.exit_ms, "fill": t.entry, "exit": t.exit,
         "ref_open": ref, "qty": t.qty, "reason": t.reason, "net_usdt": t.net_usdt, "net_r": t.net_r, "hold_s": t.hold_s, "funding_usdt": t.funding_usdt,
         "ambiguous": int(t.ambiguous), "atr": m["atr"], "stop": plan.stop, "tp": plan.take_profit, "stop_dist": sd_, "tp_dist": plan.tp_distance, "cost_dist": plan.cost_distance,
         "be_trigger": plan.be_trigger, "be_stop": plan.be_stop, "structure_capped": int(plan.structure_capped), "exit_raw": raw,
         "stop_atr": sd_ / m["atr"], "tp_atr": plan.tp_distance / m["atr"], "net_rr_plan": plan.net_rr}
    if not full:
        return r
    c5 = f5.c[i]
    pri = f5.h[i - P.breakout_lookback_bars:i] if s > 0 else f5.l[i - P.breakout_lookback_bars:i]
    brk = (c5 - max(pri)) if s > 0 else (min(pri) - c5)
    r.update({"move_atr": m["move_atr"], "atr_pct": m["atr_pct"], "close_location": m["close_location"], "ctx_dist_atr": m["ctx_dist_atr"], "expansion": m["expansion"],
              "volume_ratio": m["volume_ratio"], "qv24h": m["quote_volume_24h"], "breakout_dist_atr": brk / m["atr"], "signal_close": c5,
              "entry_vs_signal_close_atr": s * (ref - c5) / m["atr"], "sym_er_24h": er(list(f5.c[max(0, i - 288):i + 1]), 288),
              "sym_ret_24h": (c5 / f5.c[i - 288] - 1) * s if i >= 288 else None, "stop_dist_bps": sd_ / t.entry * 1e4, "tp_dist_bps": plan.tp_distance / t.entry * 1e4,
              "cost_dist_bps": plan.cost_distance / t.entry * 1e4, "range1m_med_bps": None})
    # --- fiyat yolu (1m). MFE/MAE: son mum HARİÇ (çıkış mumunda ucun sırası bilinmez); son mum dahil sürüm ayrıca
    hi_pre = [f1.h[k] for k in range(ke, kx)]
    lo_pre = [f1.l[k] for k in range(ke, kx)]
    fav = (lambda hh, ll: max(hh) - t.entry) if s > 0 else (lambda hh, ll: t.entry - min(ll))
    adv = (lambda hh, ll: t.entry - min(ll)) if s > 0 else (lambda hh, ll: max(hh) - t.entry)
    r["mfe_pre_r"] = fav(hi_pre, lo_pre) / sd_ if hi_pre else None
    r["mae_pre_r"] = adv(hi_pre, lo_pre) / sd_ if hi_pre else None
    hi_all, lo_all = hi_pre + [f1.h[kx]], lo_pre + [f1.l[kx]]
    r["mfe_all_r"] = fav(hi_all, lo_all) / sd_
    r["mae_all_r"] = adv(hi_all, lo_all) / sd_
    r["mfe_pre_tpfrac"] = fav(hi_pre, lo_pre) / plan.tp_distance if hi_pre else None
    r["n_1m_bars"] = kx - ke + 1
    r["range1m_med_bps"] = sorted((f1.h[k] - f1.l[k]) / f1.c[k] * 1e4 for k in range(ke, kx + 1))[(kx - ke) // 2]
    for n in MINS:                                                          # çıkıştan BAĞIMSIZ ham fiyat: n. dakikanın kapanışı (yön lehine)
        k = ke + n - 1
        ok = k < len(f1) and f1.t[k] == t.entry_ms + (n - 1) * 60_000
        r[f"mv{n}m_r"] = s * (f1.c[k] - t.entry) / sd_ if ok else None
        r[f"mv{n}m_bps"] = s * (f1.c[k] / t.entry - 1) * 1e4 if ok else None
    r["prior_1m_ret_bps"] = s * (f1.c[ke - 1] / f1.c[ke - 6] - 1) * 1e4 if ke >= 6 else None
    return r


def one(args):
    data, sym = args
    PLANS.clear()
    exits.plan_exit, sim.execute = _plan_spy, _exec_spy
    rows, rep, funding, miss = load_symbol(Path(data), sym)
    sd = sim.build_symbol_data(sym, rows["5m"], rows["15m"], rows["1m"], TICK, STEP, funding)
    if sd is None:
        return {"symbol": sym, "ev": [], "rd": [], "rv": [], "closes5": [], "t5": []}
    cfg = sim.SimConfig()
    ev, rej, _ = sim.run_events(sd, cfg, START, END)
    rd, rv, rep2 = sim.run_controls(sd, ev, cfg, TR.SEED, (START, END), "TRAIN")
    idx1 = {t: k for k, t in enumerate(sd.f1.t)}
    t5 = {t: k for k, t in enumerate(sd.f5.t)}
    out = {"symbol": sym, "ev": [enrich(sd, t, idx1, t5, True) for t in ev], "rd": [enrich(sd, t, idx1, t5, False) for t in rd], "rv": [enrich(sd, t, idx1, t5, False) for t in rv]}
    out["rejected_by_reason"] = {}
    for x in rej:
        out["rejected_by_reason"][x.reason] = out["rejected_by_reason"].get(x.reason, 0) + 1
    if sym == "BTCUSDT":                                                    # piyasa bağlamı için BTC 5m kapanış serisi (yalnız geçmiş değerler kullanılır)
        out["btc"] = [(sd.f5.t[k] + P.bar_ms, sd.f5.c[k]) for k in range(len(sd.f5))]
    return out


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    lock = TR.check_lock()
    syms = lock["symbols"]
    res = []
    with ProcessPoolExecutor(max_workers=2) as ex:
        for r in ex.map(one, [(a.data, s) for s in syms]):
            res.append(r)
    out = Path(a.out)
    btc = next((r["btc"] for r in res if r["symbol"] == "BTCUSDT"), [])
    (out.parent / "btc_5m_close.json").write_text(json.dumps(btc), encoding="utf-8")
    for key, name in (("ev", "rows_events.csv"), ("rd", "rows_random.csv"), ("rv", "rows_reverse.csv")):
        rows = [x for r in res for x in r[key]]
        rows.sort(key=lambda x: (x["decision_ms"], x["symbol"]))
        cols = list(rows[0].keys()) if key == "ev" else list(rows[0].keys())
        with open(out.parent / name, "w", newline="", encoding="utf-8") as fh:
            w = csv.DictWriter(fh, fieldnames=list(max(rows, key=len).keys()))
            w.writeheader()
            w.writerows(rows)
        print(name, len(rows), "sum_net_r", round(sum(x["net_r"] for x in rows), 4))


if __name__ == "__main__":
    main()
