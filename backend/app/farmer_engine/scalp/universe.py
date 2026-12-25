"""Dinamik evren: Binance USDⓈ-M sözleşmeleri arasından likit ve uygun olanlar. Girdi düz sözlüklerdir (exchangeInfo, 24hr ticker); ağ yok.
Evrende olmak işlem açmak için YETMEZ: her sinyal ayrıca kapılardan geçer."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, Iterable, Mapping

from ... import instruments
from .protocol import PROTOCOL_V1, ScalpProtocol

STABLE_BASES = frozenset({"USDC", "FDUSD", "TUSD", "BUSD", "USDP", "DAI", "USDE", "USD1", "EURI", "AEUR", "XUSD", "RLUSD"})
DAY_MS = 86_400_000


@dataclass(frozen=True)
class UniverseResult:
    symbols: tuple[str, ...]
    excluded: dict[str, str] = field(default_factory=dict)       # sembol -> neden
    counts: dict[str, int] = field(default_factory=dict)         # neden -> adet


def select_universe(exchange_info: Mapping[str, Any], tickers: Iterable[Mapping[str, Any]], now_ms: int,
                    protocol: ScalpProtocol = PROTOCOL_V1) -> UniverseResult:
    p = protocol
    excluded: dict[str, str] = {}
    eligible: dict[str, Mapping[str, Any]] = {}
    for item in exchange_info.get("symbols", []) or []:
        symbol = str(item.get("symbol") or "")
        if not symbol:
            continue
        if item.get("contractType") != "PERPETUAL" or instruments.is_tradfi(item):
            reason = "NOT_PERPETUAL"
        elif item.get("quoteAsset") != "USDT" or not symbol.endswith("USDT") or not symbol.isascii() or not symbol.isalnum() or not symbol.isupper():
            reason = "NOT_USDT"
        elif item.get("status") != "TRADING":
            reason = "NOT_TRADING"
        elif str(item.get("baseAsset") or "").upper() in STABLE_BASES:
            reason = "STABLE_BASE"
        else:
            onboard = item.get("onboardDate")
            if not isinstance(onboard, (int, float)) or isinstance(onboard, bool) or now_ms - int(onboard) < p.min_listing_days * DAY_MS:
                reason = "NEW_OR_UNKNOWN_LISTING"       # onboardDate yok = bilinmiyor = eleme
            else:
                eligible[symbol] = item
                continue
        excluded[symbol] = reason
    ranked: list[tuple[float, str]] = []
    for row in tickers:
        symbol = str(row.get("symbol") or "")
        if symbol not in eligible:
            continue
        try:
            volume = float(row.get("quoteVolume"))
        except (TypeError, ValueError):
            excluded[symbol] = "NO_VOLUME_DATA"
            continue
        if not volume >= p.min_quote_volume_24h:
            excluded[symbol] = "LOW_24H_VOLUME"
            continue
        ranked.append((volume, symbol))
    seen = {s for _, s in ranked}
    for symbol in eligible:
        if symbol not in seen and symbol not in excluded:
            excluded[symbol] = "NO_TICKER"
    ranked.sort(key=lambda r: (-r[0], r[1]))
    chosen = tuple(s for _, s in ranked[: p.universe_size])
    for _, s in ranked[p.universe_size:]:
        excluded[s] = "BELOW_TOP_N"
    counts: dict[str, int] = {}
    for reason in excluded.values():
        counts[reason] = counts.get(reason, 0) + 1
    return UniverseResult(chosen, excluded, counts)
