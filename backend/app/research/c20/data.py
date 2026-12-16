"""Yerel Binance arşivi (data.binance.vision, USDⓈ-M klines) okuyucusu: 1m/5m/15m. AĞ YOK (indirme ayrı, onaylı bir adımdır).

Kurallar: 2026-06 ve sonrası dosya/zaman damgası REDDEDİLİR (tüketilmiş C14 OOS ve ileri pencere); ZIP `.CHECKSUM` ile doğrulanır (varsa);
eksik mum doldurulmaz, boşluklar raporlanır; mikro saniyeli zaman damgası tahminle çevrilmez, reddedilir.
"""
from __future__ import annotations

import csv
import hashlib
import io
import re
import zipfile
from pathlib import Path
from typing import Any

OOS_START_S = 1_780_272_000          # 2026-06-01 00:00 UTC
INTERVAL_MS = {"1m": 60_000, "5m": 300_000, "15m": 900_000}


def assert_not_oos(path_or_ts: Any) -> None:
    if isinstance(path_or_ts, (int, float)) and not isinstance(path_or_ts, bool):
        seconds = path_or_ts / 1000.0 if path_or_ts > 1e11 else float(path_or_ts)
        if seconds >= OOS_START_S:
            raise ValueError("OOS/ileri pencere zaman damgası reddedildi (C20)")
        return
    text = str(path_or_ts)
    for match in re.finditer(r"(\d{4})-(\d{2})", text):
        if (int(match[1]), int(match[2])) >= (2026, 6):
            raise ValueError(f"OOS/ileri pencere dosyası reddedildi (C20): {text}")


def verify_checksum(zip_path: Path) -> bool | None:
    """`<dosya>.zip.CHECKSUM` varsa SHA-256 eşleşmesi; dosya yoksa None (doğrulanamadı, 'geçti' sayılmaz)."""
    side = zip_path.with_name(zip_path.name + ".CHECKSUM")
    if not side.exists():
        return None
    expected = side.read_text(encoding="utf-8").split()[0].lower()
    return hashlib.sha256(zip_path.read_bytes()).hexdigest() == expected


def read_kline_zip(zip_path: Path) -> list[list[float]]:
    """[open_time_ms, o, h, l, c, v, close_time_ms, quote_volume] satırları. Başlık satırı atlanır."""
    assert_not_oos(str(zip_path))
    rows: list[list[float]] = []
    with zipfile.ZipFile(zip_path) as z:
        for name in z.namelist():
            with z.open(name) as fh:
                for rec in csv.reader(io.TextIOWrapper(fh, encoding="utf-8")):
                    if not rec or not rec[0].strip().lstrip("-").isdigit():
                        continue
                    ts = int(rec[0])
                    if ts > 10 ** 14:
                        raise ValueError("mikro saniyeli zaman damgası: dönüştürme tahmin edilmez")
                    assert_not_oos(ts)
                    rows.append([ts, float(rec[1]), float(rec[2]), float(rec[3]), float(rec[4]), float(rec[5]), int(rec[6]), float(rec[7])])
    return rows


def load_series(root: Path, symbol: str, interval: str, months: list[str]) -> tuple[list[list[float]], dict[str, Any]]:
    """Aylık dosyaları birleştirir. Dönüş: (satırlar, rapor). Yinelenen/geri giden zaman damgası ve boşluklar raporlanır, doldurulmaz."""
    if interval not in INTERVAL_MS:
        raise ValueError("desteklenmeyen aralık")
    step = INTERVAL_MS[interval]
    rows: list[list[float]] = []
    report: dict[str, Any] = {"files": 0, "checksum_ok": 0, "checksum_missing": 0, "checksum_bad": 0, "gaps": [], "duplicates": 0}
    for month in months:
        assert_not_oos(month)
        path = root / "klines" / symbol / interval / f"{symbol}-{interval}-{month}.zip"
        if not path.exists():
            report["gaps"].append(("MISSING_FILE", month))
            continue
        ok = verify_checksum(path)
        report["files"] += 1
        report["checksum_ok" if ok else "checksum_missing" if ok is None else "checksum_bad"] += 1
        if ok is False:
            raise ValueError(f"checksum uyuşmuyor: {path}")
        rows.extend(read_kline_zip(path))
    rows.sort(key=lambda r: r[0])
    clean: list[list[float]] = []
    for row in rows:
        if clean and row[0] == clean[-1][0]:
            report["duplicates"] += 1
            continue
        if clean and row[0] - clean[-1][0] != step:
            report["gaps"].append(("GAP", int(clean[-1][0]), int(row[0])))
        clean.append(row)
    return clean, report
