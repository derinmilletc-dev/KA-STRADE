import asyncio

import httpx

from app.public_market_data import ANALYSIS_WEIGHT_CEILING, PublicMarketData


def test_analysis_stops_before_the_ip_limit_while_charts_continue():
    service, calls = PublicMarketData(), []

    async def fetch(path, values):
        calls.append(values["symbol"])
        return httpx.Response(200, json=[], headers={"X-MBX-USED-WEIGHT-1M": str(ANALYSIS_WEIGHT_CEILING)},
                              request=httpx.Request("GET", f"https://fapi.binance.com{path}"))

    async def run():
        async def get(symbol, source):
            return await service.get("/fapi/v1/klines", {"symbol": symbol, "interval": "15m"}, fetch, source=source)
        await get("AAAUSDT", "analysis")
        refused = await get("BBBUSDT", "analysis")
        chart = await get("CCCUSDT", "public_api")
        service.weight_minute -= 1  # yeni dakika
        again = await get("BBBUSDT", "analysis")
        return refused, chart, again

    refused, chart, again = asyncio.run(run())
    assert refused.status_code == 429 and chart.status_code == 200 and again.status_code == 200
    assert calls == ["AAAUSDT", "CCCUSDT", "BBBUSDT"]
