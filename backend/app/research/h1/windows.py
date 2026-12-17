"""Evre pencereleri, yasaklı tarih koruması, sembol listeleri ve kilit doğrulaması (protokol §2, §14.6). Ağ yok; piyasa verisi okumaz.

`read_from_ms` / `read_to_ms`: bu evrede okunmasına izin verilen 1m mum açılış zamanı aralığı [read_from, read_to).
Karar penceresi [start_ms, end_excl_ms): karar anı = 5m kapanışı (burst kapanışı, tetik kapanışı)."""
from __future__ import annotations

import hashlib
import json
from dataclasses import dataclass
from datetime import datetime, timezone
from pathlib import Path

UTC = timezone.utc


def _ms(y: int, m: int, d: int) -> int:
    return int(datetime(y, m, d, tzinfo=UTC).timestamp() * 1000)


class ForbiddenRead(Exception):
    """Yasaklı veya evre dışı zaman damgasına erişim: INVALID_RUN (protokol §14.6)."""


class LockMismatch(Exception):
    """Kilitli dosya hash'i kayıtla uyuşmuyor: işlem durur (otomatik düzeltme yok)."""


class PhaseNotOpen(Exception):
    """Evre açılamaz (ör. A_spread tanımsız ya da > 4.0 bp)."""


@dataclass(frozen=True)
class Phase:
    name: str
    start_ms: int
    end_excl_ms: int
    read_from_ms: int
    read_to_ms: int
    spread_mode: str                    # "MEASURED" (DEV) | "ASSUMED" (VAL, FINAL)
    min_days_note: str = ""


# Her zaman okunamaz (protokol §2 "Forbidden" + "Gap"): 2025-03-01…2025-09-30 (C19/C20 TRAIN), 2026-03-01 ve sonrası (C20 VALID, C14 OOS, 2026-10-01…11-09, C19 sealed).
NEVER_READ = ((_ms(2025, 3, 1), _ms(2025, 10, 1)), (_ms(2026, 3, 1), 10 ** 18))

DEV = Phase("DEV", _ms(2023, 5, 16), _ms(2024, 3, 31), _ms(2023, 5, 1), _ms(2024, 3, 31), "MEASURED")
# VAL ısınma: protokol "VAL may read the embargo days" der; okuma alt sınırı gömme günlerinin başı (2024-03-31) alınmıştır (kelimesi kelimesine).
VAL = Phase("VAL", _ms(2024, 4, 2), _ms(2025, 3, 1), _ms(2024, 3, 31), _ms(2025, 3, 1), "ASSUMED")
FINAL = Phase("FINAL", _ms(2025, 10, 6), _ms(2026, 3, 1), _ms(2025, 10, 1), _ms(2026, 3, 1), "ASSUMED")
PHASES = {"DEV": DEV, "VAL": VAL, "FINAL": FINAL}


def assert_not_never_read(ts_ms: int) -> None:
    for lo, hi in NEVER_READ:
        if lo <= ts_ms < hi:
            raise ForbiddenRead(f"yasaklı zaman damgası: {ts_ms}")


def assert_readable(phase: Phase, ts_ms: int) -> None:
    assert_not_never_read(ts_ms)
    if not (phase.read_from_ms <= ts_ms < phase.read_to_ms):
        raise ForbiddenRead(f"{phase.name} evresi için okunamaz zaman damgası: {ts_ms}")


def decision_allowed(phase: Phase, t_ms: int) -> bool:
    return phase.start_ms <= t_ms < phase.end_excl_ms


def sha256_file(path: Path) -> str:
    return hashlib.sha256(Path(path).read_bytes()).hexdigest()


def feasibility_dir() -> Path:
    return Path(__file__).resolve().parents[3] / "studies" / "feasibility"


def verify_lock(directory: Path | None = None) -> dict[str, str]:
    """Kilitli iki dosyanın SHA-256'sını yan dosya (`h1-protocol-v12.sha256`) ve kilit kaydıyla karşılaştırır; sembol listesi hash'ini kayıttan doğrular.
    Uyuşmazlıkta `LockMismatch` (düzeltme yok). Dosyaları yalnız OKUR."""
    d = Path(directory) if directory else feasibility_dir()
    record = json.loads((d / "h1-v12-lock-record.json").read_text(encoding="utf-8"))
    side: dict[str, str] = {}
    for line in (d / record["side_file"]).read_text(encoding="utf-8").splitlines():
        if line.strip():
            digest, name = line.split(None, 1)
            side[name.strip().lstrip("*")] = digest
    out: dict[str, str] = {}
    for name, expected in record["files"].items():
        actual = sha256_file(d / name)
        if actual != expected or side.get(name) != expected:
            raise LockMismatch(f"{name}: hash uyuşmuyor")
        out[name] = actual
    sym = "h1_symbol_lists_draft.json"
    expected_sym = record["predecessor_files_unchanged_sha256"][sym]
    if sha256_file(d / sym) != expected_sym:
        raise LockMismatch(f"{sym}: hash uyuşmuyor")
    out[sym] = expected_sym
    return out


def load_symbol_list(phase: Phase, directory: Path | None = None) -> tuple[str, ...]:
    d = Path(directory) if directory else feasibility_dir()
    verify_lock(d)
    data = json.loads((d / "h1_symbol_lists_draft.json").read_text(encoding="utf-8"))
    return tuple(sorted(data[phase.name.lower()]))


def ensure_phase_open(phase: Phase, a_spread_bp: float | None) -> None:
    """VAL ve FINAL yalnız dondurulmuş, tanımlı ve ≤ 4.0 bp `A_spread` ile açılır (protokol §7 Stop, §14.11). DEV'de A_spread kullanılmaz."""
    if phase.spread_mode == "MEASURED":
        return
    if a_spread_bp is None:
        raise PhaseNotOpen("A_SPREAD_UNDEFINED")
    if a_spread_bp > 4.0:
        raise PhaseNotOpen("SPREAD_TOO_WIDE")
    if a_spread_bp <= 0:
        raise PhaseNotOpen("A_SPREAD_UNDEFINED")
