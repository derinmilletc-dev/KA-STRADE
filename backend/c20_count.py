"""C20 SAYIM AŞAMASI (ön kayıt bölüm 8). YALNIZ TRAIN karar penceresi [2025-04-13, 2025-10-01). YALNIZ SAYIM.
Getiri, R, kâr, kazanç oranı, TP/SL sonucu HESAPLANMAZ ve raporlanmaz. VALID, C14 OOS ve C19 sealed okunmaz (veri ay listesi 2025-03..2025-09 ile sınırlı;
`data.assert_not_oos` zaten 2026-06+ dosya/zaman damgasını reddeder; VALID aylarını (2026-03..05) sürücü hiç açmaz).
Kilitli dosyaların hash'i ve evren hash'i başlangıçta doğrulanır; uyuşmazlıkta durur. Eksik veri doldurulmaz; bilinmeyen = ret.

  python c20_count.py --data /home/claude/c20-data --out /home/claude/c20-data/count_report.json
"""
from __future__ import annotations

import argparse
import hashlib
import io
import json
import sys
import zipfile
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE))
from app.farmer_engine.scalp.protocol import protocol_hash  # noqa: E402
from app.research.c20 import data as D  # noqa: E402
from app.research.c20 import sim  # noqa: E402
from app.research.c20 import universe as U  # noqa: E402

UTC = timezone.utc
MONTHS = [f"2025-{m:02d}" for m in range(3, 10)]                      # 2025-03 (geçmiş) … 2025-09; 2025-10 ve sonrası YOK
START = int(datetime(2025, 4, 13, tzinfo=UTC).timestamp() * 1000)
END = int(datetime(2025, 10, 1, tzinfo=UTC).timestamp() * 1000)
TICK = STEP = 1e-12                                                    # tick/lot bilinmiyor (exchangeInfo indirilmedi): yuvarlama KAPALI; sayımı etkilemez (aşağıdaki not)
STUDIES = HERE / "studies"


def sha(path: Path) -> str:
    return hashlib.sha256(path.read_bytes()).hexdigest()


def read_funding_rows(path: Path):
    with zipfile.ZipFile(path) as z:
        raw = z.read(z.namelist()[0]).decode()
    out = []
    for line in raw.splitlines()[1:]:
        p = line.split(",")
        if len(p) >= 3 and p[0].isdigit():
            out.append((int(p[0]), float(p[2]), int(p[1])))           # calc_time, oran, aralık saati
    return out


def load_symbol(data: Path, sym: str):
    raw = data / "raw"
    rows = {}
    rep = {}
    for iv in ("1m", "5m", "15m"):
        rows[iv], rep[iv] = D.load_series(raw, sym, iv, MONTHS)
    funding, missing_f = [], []
    for m in MONTHS:
        D.assert_not_oos(m)
        p = raw / "fundingRate" / sym / f"{sym}-fundingRate-{m}.zip"
        if p.exists() and D.verify_checksum(p) is not False:
            funding += read_funding_rows(p)
        else:
            missing_f.append(m)
    return rows, rep, funding, missing_f


def one(args):
    data, sym = args
    rows, rep, funding, missing_f = load_symbol(Path(data), sym)
    meta = {"missing_funding_months": missing_f, "files": {k: v["files"] for k, v in rep.items()}, "gaps": {k: len(v["gaps"]) for k, v in rep.items()}}
    sd = sim.build_symbol_data(sym, rows["5m"], rows["15m"], rows["1m"], TICK, STEP, funding)
    if sd is None:
        return {"symbol": sym, "signals": 0, "events": 0, "long": 0, "short": 0, "rejected_by_reason": {}, "events_by_month": {}, "rejected_by_month_reason": {},
                "signal_stage_not_signal_by_reason": {}, "no_symbol_data": True, "meta": meta}
    cfg = sim.SimConfig()                                              # birincil test: piyasa girişi, gecikme 0, duyarlılıklar kapalı
    r = sim.count_report(sd, cfg, START, END)
    c = sim.count_events(sd, cfg, START, END)                          # kayıtlı fonksiyon: toplamlar count_report ile AYNI olmalı
    r["count_events_matches"] = all(r[k] == c[k] for k in ("signals", "events", "long", "short", "rejected_by_reason"))
    r["meta"] = meta
    return r


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    ap.add_argument("--only", default="")
    a = ap.parse_args()
    data = Path(a.data)
    # --- kilit ve evren doğrulaması (veri okunmadan önce)
    ref = json.loads((STUDIES / "c20-research-reference.json").read_text(encoding="utf-8"))
    for name, key in (("c20-scalp-onkayit-v4-locked.md", "c20-scalp-onkayit.md"), ("c20-scalp-protocol.json", "c20-scalp-protocol.json")):
        if sha(STUDIES / name) != ref["files"][key]:
            raise SystemExit(f"kilitli dosya değişmiş: {name}")
    uni = json.loads((STUDIES / "c20-data" / "c20_universe.json").read_text(encoding="utf-8"))
    dref = json.loads((STUDIES / "c20-data" / "c20-data-reference.json").read_text(encoding="utf-8"))
    if uni["hash"] != dref["universe_hash"] or uni["listing_sha256"] != dref["listing_sha256"] or len(uni["symbols"]) != dref["symbols"]:
        raise SystemExit("evren dosyası kayıtlı referansla uyuşmuyor")
    syms = uni["symbols"]
    if a.only:
        syms = [s for s in syms if s in a.only.split(",")]
    hashes = {"protocol_constants_sha256": protocol_hash(), "protocol_json_sha256": sha(STUDIES / "c20-scalp-protocol.json"), "document_sha256": sha(STUDIES / "c20-scalp-onkayit-v4-locked.md"),
              "universe_hash": uni["hash"], "listing_sha256": uni["listing_sha256"], "universe_version": U.VERSION}
    results = []
    with ProcessPoolExecutor(max_workers=2) as ex:
        for r in ex.map(one, [(str(data), s) for s in syms]):
            results.append(r)
            print(r["symbol"], r["signals"], r["events"], flush=True)
    tot = {"symbols": len(results), "signals": sum(r["signals"] for r in results), "events": sum(r["events"] for r in results),
           "long": sum(r["long"] for r in results), "short": sum(r["short"] for r in results)}
    reasons, month, stage = {}, {}, {}
    for r in results:
        for k, v in r["rejected_by_reason"].items():
            reasons[k] = reasons.get(k, 0) + v
        for k, v in r["signal_stage_not_signal_by_reason"].items():
            stage[k] = stage.get(k, 0) + v
        for m, v in r["events_by_month"].items():
            x = month.setdefault(m, {"long": 0, "short": 0})
            x["long"] += v["long"]
            x["short"] += v["short"]
    verdict = "INSUFFICIENT_SAMPLE" if tot["events"] < 300 else "SAMPLE_OK_NO_PERFORMANCE_TEST_STARTED"
    out = {"stage": "COUNT_PHASE_TRAIN_ONLY", "decision_window_utc": ["2025-04-13", "2025-09-30"], "data_months_read": MONTHS, "hashes": hashes, "totals": tot,
           "verdict": verdict, "rejected_by_reason": reasons, "signal_stage_not_signal_by_reason": stage, "events_by_month": dict(sorted(month.items())),
           "tick_step_assumption": "tick=step=1e-12 (rounding off; exchangeInfo not downloaded)", "count_events_matches_all": all(r.get("count_events_matches", True) for r in results),
           "per_symbol": results, "no_returns_or_pnl_computed_or_reported": True}
    Path(a.out).write_text(json.dumps(out, indent=1, sort_keys=True), encoding="utf-8")
    print(json.dumps({k: out[k] for k in ("totals", "verdict", "rejected_by_reason", "count_events_matches_all")}, indent=1))


if __name__ == "__main__":
    main()
