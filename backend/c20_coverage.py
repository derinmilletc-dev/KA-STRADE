"""C20 veri kapsamı (YALNIZ zaman damgaları ve funding aralığı/zamanı; fiyat, hacim, getiri, sinyal HESAPLANMAZ; count_events DEĞİL).

Her sembol ve her dönem (TRAIN, VALID) için: 1m/5m/15m beklenen-mevcut-eksik mum, en uzun boşluk, 5m gap-free (1.447 mum) şartını sağlayan karar mumu sayısı,
funding'in BİLİNDİĞİ karar mumu sayısı (sembolün O ANKİ aralığına göre takvim: `sim.funding_schedule_at`, simülatörle AYNI kod) ve 1m verisi tam olan karar mumu sayısı. Eksik veri doldurulmaz.

  python c20_coverage.py --data /home/claude/c20-data --out /home/claude/c20-data/coverage.json
"""
from __future__ import annotations

import argparse
import json
import sys
import zipfile
from types import SimpleNamespace
from concurrent.futures import ProcessPoolExecutor
from datetime import datetime, timezone
from pathlib import Path

import numpy as np

sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.research.c20 import sim as SIM  # noqa: E402
from app.research.c20 import universe as U  # noqa: E402

UTC = timezone.utc
ms = lambda y, m, d: int(datetime(y, m, d, tzinfo=UTC).timestamp() * 1000)
PERIODS = {"TRAIN": (ms(2025, 4, 13), ms(2025, 10, 1), [(2025, m) for m in range(3, 10)]),
           "VALID": (ms(2026, 4, 13), ms(2026, 6, 1), [(2026, m) for m in range(3, 6)])}
STEP = {"1m": 60_000, "5m": 300_000, "15m": 900_000}
BACK = 1446                                   # signal.history_back: karar mumu + 1.446 önceki mum = 1.447
HOLD_MIN = 32                                 # 1m verisi: karardan 1 dk önce … en çok 30 dk tutma + 2 dk pay
FORBID = ms(2026, 6, 1)


def read_ts(path: Path) -> np.ndarray:
    with zipfile.ZipFile(path) as z:
        raw = z.read(z.namelist()[0])
    out = [int(line.split(b",", 1)[0]) for line in raw.split(b"\n") if line and line[0:1].isdigit()]
    arr = np.array(out, dtype=np.int64)
    if arr.size and arr.max() >= FORBID:
        raise SystemExit("2026-06 ve sonrası zaman damgası: REDDEDİLDİ")
    return arr


def read_funding(path: Path):
    with zipfile.ZipFile(path) as z:
        raw = z.read(z.namelist()[0]).decode()
    rows = []
    for line in raw.splitlines()[1:]:
        p = line.split(",")
        if len(p) >= 2 and p[0].isdigit():
            rows.append((int(p[0]), int(p[1])))             # calc_time, funding_interval_hours (oran OKUNMAZ)
    return rows


def files(data: Path, sym: str, kind: str, iv: str | None, months):
    for y, m in months:
        if kind == "klines":
            yield (y, m), data / "raw" / "klines" / sym / iv / f"{sym}-{iv}-{y}-{m:02d}.zip"
        else:
            yield (y, m), data / "raw" / "fundingRate" / sym / f"{sym}-fundingRate-{y}-{m:02d}.zip"


def series(data: Path, sym: str, iv: str, months) -> np.ndarray:
    parts = [read_ts(p) for _, p in files(data, sym, "klines", iv, months) if p.exists() and (p.with_name(p.name + ".CHECKSUM")).exists()]
    return np.unique(np.concatenate(parts)) if parts else np.array([], dtype=np.int64)


def gaps(ts: np.ndarray, step: int, lo: int, hi: int):
    """[lo, hi) içinde eksik mum sayısı, boşluk adedi, en uzun boşluk (mum)."""
    inside = ts[(ts >= lo) & (ts < hi)]
    expected = (hi - lo) // step
    if inside.size == 0:
        return expected, 0, expected, 1, expected
    d = np.diff(inside) // step - 1
    g = d[d > 0]
    lead = (inside[0] - lo) // step
    tail = (hi - step - inside[-1]) // step
    n_gaps = int(g.size) + (1 if lead > 0 else 0) + (1 if tail > 0 else 0)
    longest = int(max([lead, tail] + ([g.max()] if g.size else [])))
    return expected, int(inside.size), expected - int(inside.size), n_gaps, longest


def one(args):
    data, sym = args
    data = Path(data)
    res = {"symbol": sym, "periods": {}}
    for name, (lo, hi, months) in PERIODS.items():
        r: dict = {"months": [f"{y}-{m:02d}" for y, m in months]}
        ts = {iv: series(data, sym, iv, months) for iv in STEP}
        for iv, step in STEP.items():
            exp, present, missing, n_gaps, longest = gaps(ts[iv], step, lo, hi)
            r[iv] = {"expected": exp, "present": present, "missing": missing, "gaps": n_gaps, "longest_gap_candles": longest,
                     "last_candle": int(ts[iv][ts[iv] < hi].max()) if (ts[iv] < hi).any() else None}
        # 5m gap-free: karar mumu i, i-1446 … i ardışık (karar zamanı = açılış + 5 dk, [lo, hi) içinde)
        t5 = ts["5m"]
        if t5.size:
            brk = np.r_[True, np.diff(t5) != STEP["5m"]]
            start_idx = np.maximum.accumulate(np.where(brk, np.arange(t5.size), 0))
            run = np.arange(t5.size) - start_idx + 1
            dec = t5 + STEP["5m"]
            ok = (run >= BACK + 1) & (dec >= lo) & (dec < hi)
            usable = dec[ok]
        else:
            usable = np.array([], dtype=np.int64)
        r["decision_candles_total"] = (hi - lo) // STEP["5m"]
        r["usable_gapfree_5m"] = int(usable.size)
        # funding bilinen
        fm = {}
        rec = []
        for (y, m), p in files(data, sym, "fundingRate", None, months):
            has = p.exists() and p.with_name(p.name + ".CHECKSUM").exists()
            fm[f"{y}-{m:02d}"] = has
            if has:
                rec += read_funding(p)
        r["funding_files"] = fm
        r["funding_records"] = len(rec)
        r["funding_interval_hours"] = sorted({h for _, h in rec})
        # simülatörle AYNI kural: calc_time saniyeye yuvarlanır, takvim karar anındaki aralıktan kurulur (1/2/4/8 saat), beklenen kayıt eksik/aralık belirsiz = bilinmiyor
        fund = SimpleNamespace(funding=tuple(sorted((t - t % 1000, 0.0, h * SIM.HOUR_MS) for t, h in set(rec))))
        known = np.array([SIM.funding_schedule_at(fund, int(t)) is not None for t in usable], dtype=bool)
        r["funding_interval_changes"] = sum(1 for a_, b_ in zip(fund.funding, fund.funding[1:]) if a_[2] != b_[2])
        r["decisions_funding_unknown"] = int((~known).sum())
        r["usable_and_funding_known"] = int(known.sum())
        # 1m tam: [T-1m, T+HOLD_MIN dk] içindeki her dakika var
        t1 = ts["1m"]
        if usable.size and t1.size:
            base = lo - 2 * 60_000
            span = (hi - base) // 60_000 + HOLD_MIN + 5
            pres = np.zeros(span, dtype=np.int32)
            idx = (t1 - base) // 60_000
            idx = idx[(idx >= 0) & (idx < span)]
            pres[idx] = 1
            cs = np.r_[0, np.cumsum(pres)]
            a = (usable - 60_000 - base) // 60_000
            b = a + HOLD_MIN + 2
            full = (cs[np.minimum(b, span)] - cs[a]) == (b - a)
            r["usable_and_1m_complete"] = int(full.sum())
            both = np.zeros(usable.size, dtype=bool)
            both = known & full
            r["usable_all_data_known"] = int(both.sum())
        else:
            r["usable_and_1m_complete"] = 0
            r["usable_all_data_known"] = 0
        res["periods"][name] = r
    return res


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--data", required=True)
    ap.add_argument("--out", required=True)
    a = ap.parse_args()
    data = Path(a.data)
    uni = json.loads((data / "universe" / "c20_universe.json").read_text(encoding="utf-8"))
    out = Path(a.out)
    done = {x["symbol"]: x for x in json.loads(out.read_text())["symbols"]} if out.exists() else {}
    todo = [s for s in uni["symbols"] if s not in done]
    with ProcessPoolExecutor(2) as ex:
        for res in ex.map(one, [(str(data), s) for s in todo]):
            done[res["symbol"]] = res
            out.write_text(json.dumps({"schema": "c20-coverage-v1", "universe_hash": uni["hash"], "symbols": [done[s] for s in uni["symbols"] if s in done]}), encoding="utf-8")
            print(len(done), res["symbol"], flush=True)


if __name__ == "__main__":
    main()
