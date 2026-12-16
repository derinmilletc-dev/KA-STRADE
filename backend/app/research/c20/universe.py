"""C20 evreni: Mart 2025'e göre ilk 100 USDT-M sembol. TAMAMEN deterministik; AĞ YOK, yalnız yerel 15m Mart 2025 satırları okunur.

Kurallar (ön kayıt bölüm 1):
- Aday: arşiv dizin listesinden `...USDT` ile biten, yalnız ASCII büyük harf+rakam, alt çizgisiz (vadeli/teslimli kontratlar değil), kararlı-baz olmayan semboller.
  Delist olmuş semboller Mart 2025 dosyası arşivde duruyorsa DAHİLDİR (hayatta kalma yanlılığını azaltmak için).
- Pencere: açılış zamanı [2025-03-01 00:00:00, 2025-04-01 00:00:00) UTC, 15m, tam 2.976 yuva. Pencere dışı satır, çift satır veya bozuk sayı → sembol ELENİR.
- Eksik veri: eksik mum doldurulmaz, hacmi 0 sayılır; mevcut mum sayısı < 2.964 (en çok 12 eksik) ise sembol elenir.
- Skor S = Σ_t R(t), t = 2025-03-02 00:00 … 2025-04-01 00:00 (15 dk adımla 2.881 nokta), R(t) = [t−24s, t) içindeki quote volume toplamı (kayan 24s).
  Nokta sayısı tüm semboller için aynıdır, bu yüzden S sıralaması Mart ortalamasıyla aynıdır. Sayılar `Decimal` (kayan nokta yok).
- Sıra: S azalan, eşitlikte sembol adı artan. İlk 100. 100'den az uygun sembol varsa çalışma UNIVERSE_TOO_SMALL ile DURUR.
- Hash: kanonik JSON'un SHA-256'sı; aynı veri → aynı 100 sembol ve aynı hash.
"""
from __future__ import annotations

import hashlib
import json
import re
from decimal import Decimal, InvalidOperation
from typing import Iterable, Mapping, Sequence

START_MS = 1_740_787_200_000          # 2025-03-01 00:00 UTC
END_MS = 1_743_465_600_000            # 2025-04-01 00:00 UTC (hariç)
BAR_MS = 900_000
SLOTS = (END_MS - START_MS) // BAR_MS                 # 2976
WINDOW_SLOTS = 96                                     # 24 saat
POINTS = SLOTS - WINDOW_SLOTS + 1                     # 2881
MIN_PRESENT = SLOTS - 12
TOP_N = 100
VERSION = "c20-universe-v1"
STABLE_BASES = frozenset({"USDC", "FDUSD", "TUSD", "BUSD", "USDP", "DAI", "USDE", "USD1", "EURI", "AEUR", "XUSD", "RLUSD"})
_SYMBOL = re.compile(r"^[A-Z0-9]+USDT$")


def candidate_reason(symbol: str) -> str | None:
    """Aday listesinden eleme nedeni; None = aday."""
    if not _SYMBOL.match(symbol) or not symbol.isascii():
        return "NOT_PLAIN_USDT_PERPETUAL"
    if symbol[:-4] in STABLE_BASES:
        return "STABLE_BASE"
    return None


def score_symbol(rows: Iterable[Sequence]) -> tuple[Decimal | None, str]:
    """(S, neden). rows = (açılış_ms, quote_volume) çiftleri. S None ise sembol elendi ve neden yazılır."""
    slot = [Decimal(0)] * SLOTS
    seen = [False] * SLOTS
    for row in rows:
        try:
            t, q = int(row[0]), Decimal(str(row[1]))
        except (ValueError, TypeError, InvalidOperation):
            return None, "BAD_ROW"
        if not q.is_finite() or q < 0:
            return None, "BAD_ROW"
        if t < START_MS or t >= END_MS or (t - START_MS) % BAR_MS:
            return None, "OUT_OF_WINDOW"
        k = (t - START_MS) // BAR_MS
        if seen[k]:
            return None, "DUPLICATE"
        seen[k], slot[k] = True, q
    if sum(seen) < MIN_PRESENT:
        return None, "TOO_MANY_MISSING"
    prefix = [Decimal(0)]
    for v in slot:
        prefix.append(prefix[-1] + v)
    return sum((prefix[k + WINDOW_SLOTS] - prefix[k] for k in range(POINTS)), Decimal(0)), "OK"


def rank_universe(scores: Mapping[str, Decimal]) -> list[tuple[str, Decimal]]:
    return sorted(scores.items(), key=lambda kv: (-kv[1], kv[0]))[:TOP_N]


def universe_hash(ranked: Sequence[tuple[str, Decimal]], listing_sha256: str, zip_sha256_by_symbol: Mapping[str, str]) -> str:
    """Girdi özetleri (dizin listesi ve her ZIP'in SHA-256'sı) dahil kanonik hash."""
    body = {
        "version": VERSION, "window_ms": [START_MS, END_MS], "bar_ms": BAR_MS, "min_present": MIN_PRESENT, "top_n": TOP_N,
        "stable_bases": sorted(STABLE_BASES), "listing_sha256": listing_sha256,
        "ranked": [[s, format(v, "f")] for s, v in ranked],
        "zip_sha256": {s: zip_sha256_by_symbol[s] for s, _ in ranked},
    }
    return hashlib.sha256(json.dumps(body, sort_keys=True, separators=(",", ":")).encode()).hexdigest()


def build_universe(listing: Iterable[str], rows_by_symbol: Mapping[str, Sequence[Sequence]], zip_sha256_by_symbol: Mapping[str, str]) -> dict:
    """listing: dizindeki sembol adları (herhangi sıra). Aynı girdi → aynı çıktı (girdi sırasından bağımsız)."""
    names = sorted(set(listing))
    listing_sha = hashlib.sha256("\n".join(names).encode()).hexdigest()
    scores: dict[str, Decimal] = {}
    excluded: dict[str, str] = {}
    for name in names:
        why = candidate_reason(name)
        if why:
            excluded[name] = why
            continue
        if name not in rows_by_symbol:
            excluded[name] = "NO_MARCH_2025_FILE"
            continue
        s, why = score_symbol(rows_by_symbol[name])
        if s is None:
            excluded[name] = why
        else:
            scores[name] = s
    if len(scores) < TOP_N:
        return {"verdict": "UNIVERSE_TOO_SMALL", "eligible": len(scores), "excluded": excluded}
    ranked = rank_universe(scores)
    return {"verdict": "OK", "symbols": [s for s, _ in ranked], "scores": {s: format(v, "f") for s, v in ranked},
            "excluded": excluded, "listing_sha256": listing_sha, "hash": universe_hash(ranked, listing_sha, zip_sha256_by_symbol)}
