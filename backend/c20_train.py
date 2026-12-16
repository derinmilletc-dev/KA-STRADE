"""C20 TRAIN araştırması (ön kayıt bölüm 9 + Ek 1). YALNIZ TRAIN karar penceresi [2025-04-13, 2025-10-01). VALID, C14 OOS ve C19 sealed OKUNMAZ.
Birincil test (piyasa girişi, gecikme 0, tick/lot/min-notional yok) KARAR VERİR; sekiz varsayımlı stres senaryosu (Ek 1) AYRI raporlanır ve hiçbir şeyi değiştirmez.
Parametre yok: her şey kilitli protokol ve `SimConfig` varsayılanlarıdır. Tek çalıştırma; sonuca göre yeniden deneme / ayar YOK.

  python c20_train.py --data /home/claude/c20-data --out /home/claude/c20-data/train_report.json
"""
from __future__ import annotations

import argparse
import hashlib
import json
import platform
import statistics
import sys
from concurrent.futures import ProcessPoolExecutor
from dataclasses import astuple
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from app.farmer_engine.scalp.protocol import PROTOCOL_V1 as P, protocol_hash  # noqa: E402
from app.research.c20 import sim  # noqa: E402
from c20_count import END, START, STEP, TICK, load_symbol  # noqa: E402

STUDIES = HERE / "studies"
SEED = 20
SCENARIOS = (("PRIMARY", 0.0, 0.0),) + sim.STRESS_SCENARIOS
WINDOW = (START, END)


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def check_lock() -> dict:
    """Ek 1 ve tick notu LOCKED olmalı; tüm kilitli dosyaların hash'i kayıtlarla eşleşmeli. Aksi halde DURUR."""
    ref2 = json.loads((STUDIES / "c20-research-reference-v2.json").read_text(encoding="utf-8"))
    hist = json.loads((STUDIES / "c20-hash-history.json").read_text(encoding="utf-8"))["history"]
    rec = json.loads((STUDIES / "c20-addendum-1-tick-note-record.json").read_text(encoding="utf-8"))
    if not (ref2["status"] == "LOCKED" and hist[1]["status"] == "LOCKED" and rec["status"] == "LOCKED"):
        raise SystemExit("protokol ek-1 LOCKED değil")
    for name, expected in ref2["files"].items():
        if sha(STUDIES / name) != expected:
            raise SystemExit(f"kilitli dosya değişmiş: {name}")
    if sha(STUDIES / "c20-addendum-1-tick-note.md") != rec["note_sha256"] or protocol_hash() != ref2["protocol_constants_sha256"]:
        raise SystemExit("not veya sabit hash uyuşmuyor")
    uni = json.loads((STUDIES / "c20-data" / "c20_universe.json").read_text(encoding="utf-8"))
    dref = json.loads((STUDIES / "c20-data" / "c20-data-reference.json").read_text(encoding="utf-8"))
    if uni["hash"] != dref["universe_hash"] or uni["listing_sha256"] != dref["listing_sha256"] or len(uni["symbols"]) != dref["symbols"]:
        raise SystemExit("evren dosyası referansla uyuşmuyor")
    return {"document_main_sha256": ref2["files"]["c20-scalp-onkayit.md"], "document_v4_sha256": ref2["files"]["c20-scalp-onkayit-v4-locked.md"],
            "addendum_1_sha256": ref2["files"]["c20-scalp-onkayit-addendum-1.md"], "tick_note_sha256": rec["note_sha256"], "protocol_json_sha256": ref2["files"]["c20-scalp-protocol.json"],
            "protocol_constants_sha256": ref2["protocol_constants_sha256"], "universe_hash": uni["hash"], "listing_sha256": uni["listing_sha256"], "universe_version": ref2["universe_version"],
            "symbols": uni["symbols"]}


def run_scenario(sd: sim.SymbolData, tick_frac: float, min_notional: float) -> dict:
    cfg = sim.SimConfig(tick_frac=tick_frac, min_notional=min_notional)       # birincil: piyasa girişi, gecikme 0, duyarlılıklar kapalı
    events, rejects, signals = sim.run_events(sd, cfg, START, END)
    randoms, reverses, rep = sim.run_controls(sd, events, cfg, SEED, WINDOW, "TRAIN")
    reasons: dict[str, int] = {}
    for r in rejects:
        reasons[r.reason] = reasons.get(r.reason, 0) + 1
    return {"events": [astuple(t) for t in events], "randoms": [astuple(t) for t in randoms], "reverses": [astuple(t) for t in reverses],
            "rejected_by_reason": reasons, "signals": len(signals), "control_report": rep}


def one(args):
    data, sym = args
    try:
        from pathlib import Path as _P
        rows, rep, funding, missing_f = load_symbol(_P(data), sym)
        sd = sim.build_symbol_data(sym, rows["5m"], rows["15m"], rows["1m"], TICK, STEP, funding)
        if sd is None:
            return {"symbol": sym, "no_symbol_data": True, "scen": {}}
        return {"symbol": sym, "scen": {sid: run_scenario(sd, tf, mn) for sid, tf, mn in SCENARIOS}, "missing_funding_months": missing_f}
    except Exception as exc:                                              # bir sembolün hatası sessizce yutulmaz: rapora ERROR olarak girer
        return {"symbol": sym, "error": repr(exc), "scen": {}}


def trades(rows):
    return [sim.Trade(*r) for r in rows]


def fees_funding(ts):
    fees = sum(t.qty * t.entry * P.taker_bps / 1e4 + t.qty * t.exit * P.taker_bps / 1e4 for t in ts)
    fund = sum(t.funding_usdt for t in ts)
    net = sum(t.net_usdt for t in ts)
    return {"net_usdt": net, "fees_usdt": fees, "funding_usdt": fund, "gross_usdt_before_costs": net + fees + fund,
            "sum_net_r": sum(t.net_r for t in ts), "long": sum(t.side == "LONG" for t in ts), "short": sum(t.side == "SHORT" for t in ts)}


def descriptive(ts):
    """Yalnız betimleyici (karar vermez): gün, ay, sembol bazında net R."""
    by_day, by_month, by_sym = {}, {}, {}
    for t in ts:
        by_day.setdefault(t.entry_ms // sim.DAY_MS, []).append(t.net_r)
        by_month.setdefault(sim._month(t.entry_ms), []).append(t.net_r)
        by_sym.setdefault(t.symbol, []).append(t.net_r)
    days = sorted(sum(v) for v in by_day.values())
    tot = sum(days)
    top5 = sum(sorted(days)[-5:])
    stat = lambda d: {k: {"n": len(v), "mean_r": sum(v) / len(v), "sum_r": sum(v), "win_rate": sum(x > 0 for x in v) / len(v)} for k, v in sorted(d.items())}
    return {"days": {"n_days": len(days), "positive_day_share": sum(d > 0 for d in days) / len(days) if days else None, "median_day_sum_r": statistics.median(days) if days else None,
                     "best_day_sum_r": days[-1] if days else None, "worst_day_sum_r": days[0] if days else None, "sum_r_top5_days": top5, "sum_r_without_top5_days": tot - top5},
            "months": stat(by_month), "symbols": stat(by_sym)}


def scenario_report(sid, tick_frac, min_notional, per_symbol):
    ev, rd, rv = [], [], []
    reasons: dict[str, int] = {}
    signals = 0
    ctl = {"random_matched": 0, "random_unmatched": 0, "reverse_matched": 0, "reverse_unmatched": 0}
    for r in per_symbol:
        sc = r["scen"].get(sid)
        if not sc:
            continue
        ev += trades(sc["events"])
        rd += trades(sc["randoms"])
        rv += trades(sc["reverses"])
        signals += sc["signals"]
        for k, v in sc["rejected_by_reason"].items():
            reasons[k] = reasons.get(k, 0) + v
        for k in ctl:
            ctl[k] += sc["control_report"][k]
    for lst in (ev, rd, rv):
        lst.sort(key=lambda t: (t.decision_ms, t.symbol))
    crit = sim.train_criteria(ev, rd, rv, WINDOW)
    out = {"scenario": sid, "tick_frac": tick_frac, "min_notional": min_notional, "signals": signals, "rejected_by_reason": reasons, "events_summary": sim.summarize(ev),
           "costs_and_totals": fees_funding(ev), "criteria_result": crit, "control_match": ctl, "random_costs": fees_funding(rd), "reverse_costs": fees_funding(rv),
           "balance_events_vs_random": sim.control_balance_report(ev, rd), "descriptive": descriptive(ev) if ev else {}}
    return out


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    lock = check_lock()
    syms = lock.pop("symbols")
    per = []
    with ProcessPoolExecutor(max_workers=2) as ex:
        for r in ex.map(one, [(a.data, s) for s in syms]):
            per.append(r)
            print(r["symbol"], "ERROR" if r.get("error") else "ok", flush=True)
    errors = [(r["symbol"], r["error"]) for r in per if r.get("error")]
    out = {"stage": "TRAIN_RESEARCH_PRIMARY_PLUS_STRESS", "decision_window_utc": ["2025-04-13", "2025-09-30"], "hashes": lock, "python": platform.python_version(), "seed": SEED,
           "bootstrap_iterations": 2000, "tick_step_primary": "none (numerically 1e-12), no minimum notional (Addendum 1 A2)", "symbols_run": len(per), "symbol_errors": errors,
           "primary": scenario_report("PRIMARY", 0.0, 0.0, per), "stress_hypothetical_not_decision_bearing": [scenario_report(s, tf, mn, per) for s, tf, mn in SCENARIOS[1:]],
           "not_run": ["VALID", "protocol section-7 sensitivities (extra slippage, spread 4 bp, 1-minute delay, limit entry)"]}
    Path(a.out).write_text(json.dumps(out, indent=1, sort_keys=True, default=str), encoding="utf-8")
    p = out["primary"]["criteria_result"]
    print(json.dumps({"verdict": p["verdict"], "n": out["primary"]["events_summary"].get("n"), "errors": errors}, indent=1))


if __name__ == "__main__":
    main()
