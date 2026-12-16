"""C20 veri indirici (standart kütüphane + app.research.c20.universe). Kilitli kayıt: backend/studies/c20-scalp-onkayit.md (v4).

Aşamalar:
  rank  : arşiv dizinindeki SEMBOL KLASÖRÜ adlarını alır, her aday için YALNIZ 2025-03 15m ZIP'ini indirir ve .CHECKSUM ile doğrular, evreni
          `app.research.c20.universe` ile kurar, `c20_universe.json` + `c20_universe_report.json` + `listing.txt` yazar. TRAIN verisi OKUNMAZ.
  fetch : evren dosyası VARSA ve hash'i tutuyorsa, ilk 100 sembol için klines 1m/5m/15m ve fundingRate (aylık) indirir; her ZIP .CHECKSUM ile doğrulanır.
  check : indirilen dosyaların bütünlük raporu (dosya var mı, checksum, satır sayısı, zaman damgası ızgarası, eksik mum, boşluk). Fiyat/getiri HESAPLANMAZ.

Kurallar: yalnız 2025-03 … 2025-09 ve 2026-03 … 2026-05 aylık dosyaları; 2026-06 ve sonrası REDDEDİLİR (C14 OOS, C19 ileri pencere); eksik veri doldurulmaz;
üzerine yazma yok (doğrulanmış dosya atlanır).
"""
from __future__ import annotations

import argparse
import csv
import hashlib
import io
import json
import sys
import time
import urllib.error
import urllib.parse
import urllib.request
import xml.etree.ElementTree as ET
import zipfile
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
from app.research.c20 import universe as U  # noqa: E402

HOST = "https://data.binance.vision/"
LIST = "https://s3-ap-northeast-1.amazonaws.com/data.binance.vision"
ROOT = "data/futures/um/"
MONTHS = [(2025, m) for m in range(3, 10)] + [(2026, m) for m in range(3, 6)]
FORBIDDEN = (2026, 6)
INTERVALS = {"1m": 60_000, "5m": 300_000, "15m": 900_000}
SCHEMA = "c20-download-v1"


def guard(year: int, month: int) -> None:
    if (year, month) >= FORBIDDEN or (year, month) not in MONTHS:
        raise SystemExit(f"REDDEDİLDİ: {year}-{month:02d} protokolün izin verdiği aralıkta değil")


def get(url: str, tries: int = 4) -> bytes | None:
    for k in range(tries):
        try:
            with urllib.request.urlopen(urllib.request.Request(url, headers={"User-Agent": "kaistrade-c20"}), timeout=60) as r:
                return r.read()
        except urllib.error.HTTPError as exc:
            if exc.code == 404:
                return None
            time.sleep(1 + k)
        except (urllib.error.URLError, TimeoutError, ConnectionError):
            time.sleep(1 + k)
    raise RuntimeError(f"indirilemedi: {url}")


def list_symbols() -> list[str]:
    names, marker = [], ""
    while True:
        q = {"delimiter": "/", "prefix": ROOT + "monthly/klines/", "max-keys": "1000"}
        if marker:
            q["marker"] = marker
        body = get(LIST + "?" + urllib.parse.urlencode(q))
        root = ET.fromstring(body)
        ns = {"s": root.tag.split("}")[0].strip("{")}
        for cp in root.findall("s:CommonPrefixes/s:Prefix", ns):
            names.append(cp.text.rstrip("/").split("/")[-1])
        trunc = root.findtext("s:IsTruncated", default="false", namespaces=ns) == "true"
        nxt = root.findtext("s:NextMarker", default="", namespaces=ns)
        if not trunc:
            break
        marker = nxt or (root.findall("s:CommonPrefixes/s:Prefix", ns)[-1].text)
    return sorted(set(names))


def fetch_zip(url_path: str, dest: Path) -> dict:
    """ZIP + .CHECKSUM indirir ve doğrular. Dönüş: {status, sha256, bytes}. Doğrulanmış dosya varsa yeniden indirmez, üzerine yazmaz."""
    dest.parent.mkdir(parents=True, exist_ok=True)
    side = dest.with_name(dest.name + ".CHECKSUM")
    if dest.exists() and side.exists():
        exp = side.read_text().split()[0].lower()
        got = hashlib.sha256(dest.read_bytes()).hexdigest()
        if exp == got:
            return {"status": "OK", "sha256": got, "bytes": dest.stat().st_size, "cached": True}
    for attempt in range(2):
        data = get(HOST + url_path)
        if data is None:
            return {"status": "MISSING", "sha256": None, "bytes": 0}
        chk = get(HOST + url_path + ".CHECKSUM")
        if chk is None:
            return {"status": "NO_CHECKSUM", "sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
        exp = chk.decode().split()[0].lower()
        got = hashlib.sha256(data).hexdigest()
        if exp == got:
            dest.write_bytes(data)
            side.write_bytes(chk)
            return {"status": "OK", "sha256": got, "bytes": len(data)}
    return {"status": "CHECKSUM_MISMATCH", "sha256": got, "bytes": len(data)}


def read_rows(path: Path):
    with zipfile.ZipFile(path) as z:
        name = z.namelist()[0]
        with z.open(name) as fh:
            for row in csv.reader(io.TextIOWrapper(fh, encoding="utf-8")):
                if row and row[0].strip().lstrip("-").isdigit():
                    yield row


# ---------------------------------------------------------------- rank
def cmd_rank(out: Path) -> None:
    uni = out / "universe"
    uni.mkdir(parents=True, exist_ok=True)
    if (uni / "c20_universe.json").exists():
        raise SystemExit("c20_universe.json zaten var; üzerine yazılmaz")
    names = list_symbols()
    (uni / "listing.txt").write_text("\n".join(names), encoding="utf-8")
    cands = [n for n in names if U.candidate_reason(n) is None]
    print(f"klasör: {len(names)} aday: {len(cands)}", flush=True)

    def one(sym: str):
        guard(2025, 3)
        info = fetch_zip(f"{ROOT}monthly/klines/{sym}/15m/{U.zip_name(sym)}", out / "raw" / "klines" / sym / "15m" / U.zip_name(sym))
        rows = None
        if info["status"] == "OK":
            try:
                rows = [(int(r[0]), r[7]) for r in read_rows(out / "raw" / "klines" / sym / "15m" / U.zip_name(sym))]
            except (zipfile.BadZipFile, IndexError, ValueError):
                info["status"] = "UNREADABLE"
        return sym, info, rows

    rows_by, zips, file_status = {}, {}, {}
    with ThreadPoolExecutor(12) as ex:
        for sym, info, rows in ex.map(one, cands):
            file_status[sym] = info["status"]
            if rows is not None:
                rows_by[sym] = rows
                zips[sym] = info["sha256"]
    result = U.build_universe(names, rows_by, zips)
    result["file_status"] = {k: v for k, v in file_status.items() if v != "OK"}
    result["schema"] = SCHEMA
    (uni / "c20_universe_report.json").write_text(json.dumps({"report": result["report"], "excluded": result["excluded"], "file_status": result["file_status"]}, indent=1), encoding="utf-8")
    (uni / "c20_universe.json").write_text(json.dumps(result, indent=1), encoding="utf-8")
    print(result["verdict"], result.get("hash"), "listing", result.get("listing_sha256"), flush=True)


# ---------------------------------------------------------------- fetch
def load_universe(out: Path) -> dict:
    u = json.loads((out / "universe" / "c20_universe.json").read_text(encoding="utf-8"))
    if u.get("verdict") != "OK" or len(u["symbols"]) != 100:
        raise SystemExit("evren dosyası geçerli değil")
    return u


def jobs(symbols):
    for sym in symbols:
        for y, m in MONTHS:
            guard(y, m)
            for iv in INTERVALS:
                yield sym, "klines", iv, y, m, f"{ROOT}monthly/klines/{sym}/{iv}/{sym}-{iv}-{y}-{m:02d}.zip"
            yield sym, "fundingRate", None, y, m, f"{ROOT}monthly/fundingRate/{sym}/{sym}-fundingRate-{y}-{m:02d}.zip"


def cmd_fetch(out: Path, dry: bool) -> None:
    u = load_universe(out)
    todo = list(jobs(u["symbols"]))
    print(f"dosya: {len(todo)}", flush=True)
    if dry:
        return
    manifest = out / "manifest.jsonl"

    def one(j):
        sym, kind, iv, y, m, path = j
        dest = out / "raw" / path.replace(ROOT + "monthly/", "")
        info = fetch_zip(path, dest)
        return {"symbol": sym, "kind": kind, "interval": iv, "year": y, "month": m, "file": dest.name, **info}

    n = 0
    with ThreadPoolExecutor(12) as ex, open(manifest, "a", encoding="utf-8") as mf:
        for rec in ex.map(one, todo):
            mf.write(json.dumps(rec) + "\n")
            n += 1
            if n % 200 == 0:
                print(n, flush=True)
    print("bitti", n, flush=True)


# ---------------------------------------------------------------- check
def cmd_check(out: Path) -> None:
    u = load_universe(out)
    report = {"schema": SCHEMA, "files": 0, "ok": 0, "problems": [], "per_interval": {}}
    for sym, kind, iv, y, m, path in jobs(u["symbols"]):
        report["files"] += 1
        dest = out / "raw" / path.replace(ROOT + "monthly/", "")
        side = dest.with_name(dest.name + ".CHECKSUM")
        if not dest.exists():
            report["problems"].append({"file": dest.name, "problem": "MISSING_FILE"})
            continue
        if not side.exists() or side.read_text().split()[0].lower() != hashlib.sha256(dest.read_bytes()).hexdigest():
            report["problems"].append({"file": dest.name, "problem": "CHECKSUM"})
            continue
        report["ok"] += 1
        if kind != "klines":
            continue
        step = INTERVALS[iv]
        start = int(__import__("datetime").datetime(y, m, 1, tzinfo=__import__("datetime").timezone.utc).timestamp() * 1000)
        ny, nm = (y + 1, 1) if m == 12 else (y, m + 1)
        end = int(__import__("datetime").datetime(ny, nm, 1, tzinfo=__import__("datetime").timezone.utc).timestamp() * 1000)
        expected = (end - start) // step
        ts = [int(r[0]) for r in read_rows(dest)]            # yalnız zaman damgası; fiyat/hacim okunmaz
        bad = [t for t in ts if t < start or t >= end or (t - start) % step]
        dup = len(ts) - len(set(ts))
        missing = expected - len(set(ts) - set(bad))
        agg = report["per_interval"].setdefault(iv, {"files": 0, "expected": 0, "present": 0, "missing": 0, "duplicates": 0, "off_grid_or_out_of_range": 0})
        agg["files"] += 1
        agg["expected"] += expected
        agg["present"] += len(set(ts) - set(bad))
        agg["missing"] += missing
        agg["duplicates"] += dup
        agg["off_grid_or_out_of_range"] += len(bad)
        if missing or dup or bad:
            report["problems"].append({"file": dest.name, "missing": missing, "duplicates": dup, "bad_ts": len(bad)})
    (out / "integrity_report.json").write_text(json.dumps(report, indent=1), encoding="utf-8")
    print(json.dumps({k: report[k] for k in ("files", "ok")}), json.dumps(report["per_interval"]), "problems", len(report["problems"]))


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("stage", choices=["rank", "fetch", "check"])
    ap.add_argument("--out", required=True)
    ap.add_argument("--dry-run", action="store_true")
    a = ap.parse_args()
    out = Path(a.out)
    {"rank": lambda: cmd_rank(out), "fetch": lambda: cmd_fetch(out, a.dry_run), "check": lambda: cmd_check(out)}[a.stage]()


if __name__ == "__main__":
    main()
