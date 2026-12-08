"""Günlük piyasa kartı verisi: BTC, ETH, günün en çok yükselen ve en çok düşen coini. Yalnız bilgi."""

from __future__ import annotations

import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from .v22_commercial import authenticated_user_async

router = APIRouter(prefix="/api/v22", tags=["market-card"])
MIN_VOLUME = 30_000_000     # USDT; hacmi düşük coinler listeyi bozmasın
CACHE_SECONDS = 120
_cache: dict[str, Any] = {"at": 0.0, "data": None}


def _number(value: Any) -> float | None:
    try:
        number = float(value)
    except (TypeError, ValueError):
        return None
    return number if number == number and abs(number) != float("inf") else None


def build_card(tickers: list[Any]) -> dict[str, Any] | None:
    rows: dict[str, dict[str, float]] = {}
    for row in tickers:
        if not isinstance(row, dict):
            continue
        symbol = str(row.get("symbol", ""))
        price, change, volume = _number(row.get("lastPrice")), _number(row.get("priceChangePercent")), _number(row.get("quoteVolume"))
        if symbol.endswith("USDT") and price and price > 0 and change is not None and volume is not None:
            rows[symbol] = {"price": price, "change": change, "volume": volume}
    if "BTCUSDT" not in rows or "ETHUSDT" not in rows:
        return None
    liquid = {s: r for s, r in rows.items() if r["volume"] >= MIN_VOLUME and s not in ("BTCUSDT", "ETHUSDT")}

    def item(symbol: str) -> dict[str, Any]:
        r = rows[symbol]
        return {"symbol": symbol, "price": r["price"], "change": round(r["change"], 2)}

    out: dict[str, Any] = {"btc": item("BTCUSDT"), "eth": item("ETHUSDT"), "riser": None, "faller": None}
    if liquid:
        up = max(liquid, key=lambda s: liquid[s]["change"]); down = min(liquid, key=lambda s: liquid[s]["change"])
        out["riser"] = item(up) if liquid[up]["change"] > 0 else None
        out["faller"] = item(down) if liquid[down]["change"] < 0 else None
    return out


@router.get("/market-card")
async def market_card(request: Request) -> Any:
    await authenticated_user_async(request)
    now = time.monotonic()
    if _cache["data"] is not None and now - _cache["at"] < CACHE_SECONDS:
        return _cache["data"]
    from .main import market_data_request   # geç içe aktarma
    try:
        response = await market_data_request(request.app, "/fapi/v1/ticker/24hr", {})
        response.raise_for_status()
        data = build_card(response.json())
    except Exception:  # noqa: BLE001
        data = None
    if data is None:
        raise HTTPException(status_code=503, detail="Piyasa verisi şu an alınamadı")
    _cache.update(at=now, data=data)
    return data
