"""Funding kapısı (§6, G8): C20'nin `funding_schedule_at` / `next_settlement` fonksiyonları DEĞİŞTİRİLMEDEN yeniden kullanılır.
Bu modül yalnız (a) satırları C20 ile aynı biçimde normalleştirir, (b) kapı sonucunu etiketler, (c) 'bilinmiyor' için NEDEN etiketi üretir (yalnız raporlama).
Neden etiketi kapı sonucunu değiştirmez; testte `funding_schedule_at is None  <=>  neden var` eşdeğerliği doğrulanır."""
from __future__ import annotations

import bisect
from types import SimpleNamespace
from typing import Iterable, Sequence

from app.research.c20 import sim as c20sim

from .constants import MAX_HOLD_MS

HOUR_MS = c20sim.HOUR_MS
VALID_INTERVALS_MS = tuple(h * HOUR_MS for h in c20sim.FUNDING_HOURS)


def normalize_rows(rows: Iterable[Sequence[float]]) -> tuple[tuple[int, float, int], ...]:
    """(calc_time_ms, oran, aralık_saat) → (uzlaşma_ms, oran, aralık_ms); calc_time saniyeye aşağı yuvarlanır (arşivdeki +1 ms için), C20 `build_symbol_data` ile aynı."""
    return tuple(sorted((r[0] - r[0] % 1000, r[1], int(r[2]) * HOUR_MS if len(r) > 2 else 0) for r in rows))


def as_c20_view(norm_rows: tuple[tuple[int, float, int], ...]) -> SimpleNamespace:
    """C20 fonksiyonları yalnız `.funding` niteliğini okur."""
    return SimpleNamespace(funding=norm_rows)


def unknown_reason(norm_rows: tuple[tuple[int, float, int], ...], file_present: bool, at_ms: int) -> str | None:
    """Takvim bilinmiyorsa neden (öncelik: listedeki sıra), bilinirse None. C20 koşullarının aynası: <2 kayıt; son aralık ∉ {1,2,4,8}; son iki aralık farklı; fark ≠ aralık; bayat."""
    if not file_present:
        return "NO_FILE"
    k = bisect.bisect_right(norm_rows, at_ms, key=lambda r: r[0]) - 1
    if k < 1:
        return "FEWER_THAN_2_ROWS"
    t, _, iv = norm_rows[k]
    pt, _, piv = norm_rows[k - 1]
    if iv not in VALID_INTERVALS_MS:
        return "INTERVAL_NOT_IN_1_2_4_8"
    if piv != iv:
        return "INTERVAL_INCONSISTENT"
    if t - pt != iv:
        return "ROW_GAP"
    if at_ms - t >= iv:
        return "STALE"
    return None


def funding_gate(norm_rows: tuple[tuple[int, float, int], ...], file_present: bool, decision_ms: int, entry_ms: int) -> tuple[str, str | None]:
    """G8. Dönüş: ('NO_FUNDING_DATA', neden) | ('FUNDING_WINDOW', None) | ('PASS', None).
    Karar C20 fonksiyonlarıyla: takvim bilinmiyorsa ret; `next_settlement(karar) ≤ entry_ms + 60 dk` ise (entry, entry+60dk] içinde uzlaşma var → ret."""
    view = as_c20_view(norm_rows)
    nxt = c20sim.next_settlement(view, decision_ms) if file_present else None
    if nxt is None:
        reason = unknown_reason(norm_rows, file_present, decision_ms)
        assert reason is not None, "C20 takvimi bilinmiyor ama neden bulunamadı (tutarsızlık)"
        return "NO_FUNDING_DATA", reason
    if nxt <= entry_ms + MAX_HOLD_MS:
        return "FUNDING_WINDOW", None
    return "PASS", None


def interval_stats(norm_rows: tuple[tuple[int, float, int], ...], lo_ms: int, hi_ms: int) -> dict:
    """Betimleyici: [lo, hi) içindeki kayıtların aralık (saat) dağılımı ve ardışık kayıtlar arasındaki aralık değişimi sayısı."""
    inside = [r for r in norm_rows if lo_ms <= r[0] < hi_ms]
    counts: dict[str, int] = {}
    changes = 0
    for idx, r in enumerate(inside):
        key = str(r[2] // HOUR_MS) if r[2] else "UNKNOWN"
        counts[key] = counts.get(key, 0) + 1
        if idx and inside[idx - 1][2] != r[2]:
            changes += 1
    return {"rows": len(inside), "rows_by_interval_hours": dict(sorted(counts.items())), "interval_changes": changes}
