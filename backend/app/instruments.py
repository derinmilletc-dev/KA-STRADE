"""Ürün türü yardımcıları: kripto vadeli işlemler ile Binance TradFi (altın, gümüş, petrol, hisse, ETF) kontratlarını ayırır.

Botlar (Kais Long, Farmer, DCA, Grid, tarayıcılar) yalnız KRİPTO işlem yapar: `is_tradfi` olan sözleşme onların listesine hiç girmez.
Manuel işlem ve grafik TradFi'yi kabul eder. Tür adları Binance'in sözleşme alanlarından anlaşılır (underlyingType / underlyingSubType / contractType);
bilinmeyen bir tür TradFi sayılmaz (kripto davranışı değişmez), TradFi'nin kendi türü ise yalnızca manuel listede görünmez, hiçbir bot etkilenmez.
"""
from __future__ import annotations

from typing import Any

TRADFI_UNDERLYING_TYPES = frozenset({"COMMODITY", "EQUITY", "STOCK", "ETF", "FOREX", "FX", "TRADFI"})
PERPETUAL_TYPES = frozenset({"PERPETUAL", "TRADIFI_PERPETUAL"})


def is_tradfi(row: Any) -> bool:
    if not isinstance(row, dict):
        return False
    if str(row.get("contractType") or "").upper().startswith("TRADIFI"):
        return True
    if str(row.get("underlyingType") or "").upper() in TRADFI_UNDERLYING_TYPES:
        return True
    sub = row.get("underlyingSubType")
    return isinstance(sub, list) and any(str(item).upper() in TRADFI_UNDERLYING_TYPES for item in sub)


def is_perpetual(row: Any) -> bool:
    return isinstance(row, dict) and str(row.get("contractType") or "").upper() in PERPETUAL_TYPES


def crypto_perpetual(row: Any) -> bool:
    """Eski kural: botların kullandığı kripto USDT perpetual. TradFi olanlar dışarıda."""
    return isinstance(row, dict) and row.get("contractType") == "PERPETUAL" and row.get("quoteAsset") == "USDT" and not is_tradfi(row)


def manual_perpetual(row: Any) -> bool:
    """Manuel işlemde kabul edilen USDT perpetual (kripto + TradFi)."""
    return is_perpetual(row) and row.get("quoteAsset") == "USDT"
