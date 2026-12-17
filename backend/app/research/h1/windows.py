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


def _read_side_file(path: Path) -> dict[str, str]:
    side: dict[str, str] = {}
    for line in path.read_text(encoding="utf-8").splitlines():
        if line.strip():
            digest, name = line.split(None, 1)
            side[name.strip().lstrip("*")] = digest
    return side


def verify_lock_v12(directory: Path | None = None) -> dict[str, str]:
    """v12 kayıtlarını (kilit kaydı, yan dosya, kilitli iki dosya, sembol listesi) SALT OKUMA doğrular. v12 kayıtları değiştirilmez; v13 kilidi bunları geçersiz kılmaz.
    Sembol listesi (`h1_symbol_lists_draft.json`) v13'te değişmemiştir (v13 kilit kaydı "unchanged_by_lock"); hash'i v12 kaydındaki değerle doğrulanır.
    Uyuşmazlıkta `LockMismatch` (düzeltme yok)."""
    d = Path(directory) if directory else feasibility_dir()
    record = json.loads((d / "h1-v12-lock-record.json").read_text(encoding="utf-8"))
    side = _read_side_file(d / record["side_file"])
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


V13_RECORD = "h1-v13-lock-record.json"
V13_SIDE = "h1-protocol-v13.sha256"
V13_HISTORY = "h1-hash-history.json"
V13_ARCHIVE = {"H1_PROTOCOL_V13_REV12_DRAFT.md": "archive/H1_PROTOCOL_V13_LOCKED.md",
               "h1_protocol_constants_v13_rev12_draft.json": "archive/h1_protocol_constants_v13_locked.json"}


def verify_lock_v13(directory: Path | None = None) -> dict[str, str]:
    """v13 (Revizyon 12) LOCK kayıtlarını SALT OKUMA doğrular ve v12 kayıtlarını da doğrulatır (yazma yok):
    (1) `h1-v13-lock-record.json`: status LOCKED, iki dosya adı ve hash'leri; (2) yan dosya `h1-protocol-v13.sha256` aynı iki hash'i taşır; (3) iki LOCK dosyasının
    gerçek SHA-256'sı kayıttakiyle aynı; (4) arşiv kopyaları `archive/…_LOCKED` kayıttaki hash'e eşit (byte-aynı kopya); (5) `h1-hash-history.json` içinde v13 girdisi
    aynı hash'lerle, LOCKED ve kayıt/arşiv adlarıyla durur; v12 girdisi yerinde ve v12 kaydıyla aynıdır; (6) v12 kayıtları (`verify_lock_v12`) sağlamdır.
    Herhangi bir uyuşmazlık → `LockMismatch`; hiçbir şey onarılmaz."""
    d = Path(directory) if directory else feasibility_dir()
    out = dict(verify_lock_v12(d))
    record = json.loads((d / V13_RECORD).read_text(encoding="utf-8"))
    if record.get("status") != "LOCKED" or record.get("protocol_id") != "h1-post-burst-fade-v13":
        raise LockMismatch(f"{V13_RECORD}: durum/kimlik LOCKED v13 değil")
    files: dict[str, str] = record["files"]
    if set(files) != set(V13_ARCHIVE):
        raise LockMismatch(f"{V13_RECORD}: beklenmeyen dosya adları")
    side = _read_side_file(d / record["side_file"])
    if record["side_file"] != V13_SIDE or set(side) != set(files):
        raise LockMismatch(f"{V13_SIDE}: ad/içerik kayıtla uyuşmuyor")
    for name, expected in files.items():
        if sha256_file(d / name) != expected or side.get(name) != expected:
            raise LockMismatch(f"{name}: hash uyuşmuyor")
        arch = V13_ARCHIVE[name]
        if record["archive_copies_byte_identical"].get(arch) != expected or sha256_file(d / arch) != expected:
            raise LockMismatch(f"{arch}: arşiv kopyası hash'i uyuşmuyor")
        out[name], out[arch] = expected, expected
    hist = json.loads((d / V13_HISTORY).read_text(encoding="utf-8"))["history"]
    by_ver = {h["version"]: h for h in hist}
    h13, h12 = by_ver.get("h1-post-burst-fade-v13"), by_ver.get("h1-post-burst-fade-v12")
    if h13 is None or h12 is None or h13["status"] != "LOCKED" or h13["documents"] != files or h13["reference_file"] != V13_RECORD \
            or h13["archive"] != list(V13_ARCHIVE.values()):
        raise LockMismatch(f"{V13_HISTORY}: v13 girdisi eksik/uyuşmuyor")
    v12rec = json.loads((d / "h1-v12-lock-record.json").read_text(encoding="utf-8"))
    if h12["documents"] != v12rec["files"] or h12["status"] != "LOCKED":
        raise LockMismatch(f"{V13_HISTORY}: v12 girdisi v12 kaydıyla uyuşmuyor")
    return out


def verify_lock(directory: Path | None = None) -> dict[str, str]:
    """Bağlayıcı kilit doğrulaması = v13 (Revizyon 12), v12 kayıtlarıyla birlikte. Yalnız okur."""
    return verify_lock_v13(directory)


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
