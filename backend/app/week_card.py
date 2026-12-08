"""Haftalık performans kartı verisi: takip listesindeki coinlerin son fiyatı ve 7 günlük değişimi. Yalnız bilgi."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request

from .morning_digest import MAX_SYMBOLS, clean_symbols, week_change
from .v22_commercial import authenticated_user_async

router = APIRouter(prefix="/api/v22", tags=["week-card"])
CACHE_SECONDS = 300
_cache: dict[str, tuple[float, dict[str, float] | None]] = {}


def parse_week(klines: Any) -> dict[str, float] | None:
    """Binance 1 günlük mumlar -> {price, change}; en az 8 mum yoksa None."""
    if not isinstance(klines, list):
        return None
    closes = []
    for row in klines:
        try:
            closes.append(float(row[4]))
        except (IndexError, TypeError, ValueError):
            continue
    change = week_change(closes)
    if change is None or closes[-1] <= 0:
        return None
    return {"price": closes[-1], "change": round(change, 2)}


@router.get("/week-card")
async def week_card(request: Request, symbols: str = Query("", max_length=400)) -> Any:
    await authenticated_user_async(request)
    wanted = clean_symbols([item for item in symbols.split(",") if item])[:MAX_SYMBOLS]
    if not wanted:
        return {"items": []}
    from .main import market_data_request   # geç içe aktarma
    now = time.monotonic()
    items = []
    for symbol in wanted:
        hit = _cache.get(symbol)
        if hit is None or now - hit[0] >= CACHE_SECONDS:
            try:
                response = await market_data_request(request.app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1d", "limit": 8})
                response.raise_for_status()
                parsed = parse_week(response.json())
            except Exception:  # noqa: BLE001 - veri alınamayan coin atlanır
                parsed = None
            hit = _cache[symbol] = (now, parsed)
        if hit[1] is not None:
            items.append({"symbol": symbol, **hit[1]})
    if not items:
        raise HTTPException(status_code=503, detail="Piyasa verisi şu an alınamadı")
    return {"items": items}
