"""Listeleme yaşı kaynağı ve HISTORY_STATUS (§4.1). Yalnız arşiv verisi; exchangeInfo/onboardDate kullanılmaz."""
from __future__ import annotations

from dataclasses import dataclass
from typing import Mapping

from .constants import DAY_MS, HISTORY_STATUSES


@dataclass(frozen=True)
class HistoryInfo:
    symbol: str
    status: str                         # HISTORY_STATUSES'ten biri
    first_bar_ms: int | None            # yalnız KNOWN_FROM_ARCHIVE iken dolu
    earliest_file_month: str | None
    first_bar_in_file_month: bool | None
    archive_months_present: int
    archive_first_month_flag: bool = False   # yalnız bilgi: yaş alt sınırdır, kapı sonucu değişmez

    def __post_init__(self):
        if self.status not in HISTORY_STATUSES:
            raise ValueError(f"bilinmeyen HISTORY durumu: {self.status}")
        if (self.status == "KNOWN_FROM_ARCHIVE") != (self.first_bar_ms is not None):
            raise ValueError("first_bar_ms yalnız KNOWN_FROM_ARCHIVE ile birlikte bulunur")


def classify_history(file_exists: bool, readable: bool, checksum_ok: bool | None, first_row_ms: int | None, month_start_ms: int | None,
                     month_end_excl_ms: int | None) -> tuple[str, int | None]:
    """İlk satırdan durum. Belirsiz/eksik her durum UNKNOWN (asla 'yeterince eski' sayılmaz). Birden çok neden varsa sıra: dosya yok, sağlama, okunamıyor, zaman damgası.
    `checksum_ok is None` (doğrulanamadı) 'geçti' sayılmaz → UNKNOWN_CHECKSUM (C20 emsali: doğrulanamayan geçmiş sayılmaz)."""
    if not file_exists:
        return "UNKNOWN_NO_FILE", None
    if checksum_ok is not True:
        return "UNKNOWN_CHECKSUM", None
    if not readable or first_row_ms is None:
        return "UNKNOWN_UNREADABLE", None
    if month_start_ms is None or month_end_excl_ms is None or not (month_start_ms <= first_row_ms < month_end_excl_ms):
        return "UNKNOWN_BAD_TIMESTAMP", None
    return "KNOWN_FROM_ARCHIVE", first_row_ms


def age_gate(info: HistoryInfo, decision_ms: int, min_days: int) -> str | None:
    """None = geçti; 'AGE_LT_30' (yaş biliniyor, < 30 gün) veya 'HISTORY_UNKNOWN' (durum bilinmiyor)."""
    if info.status != "KNOWN_FROM_ARCHIVE" or info.first_bar_ms is None:
        return "HISTORY_UNKNOWN"
    if (decision_ms - info.first_bar_ms) / DAY_MS < min_days:
        return "AGE_LT_30"
    return None


def gaps_over_24h(bars_1m: Mapping[int, object]) -> int:
    """1m serisinde ardışık iki mum arasındaki >24 sa boşluk sayısı (gözlenen olgu; delist sayılmaz)."""
    keys = sorted(bars_1m)
    return sum(1 for a, b in zip(keys, keys[1:]) if b - a > DAY_MS)
