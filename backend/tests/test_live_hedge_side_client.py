import asyncio
from urllib.parse import parse_qs, urlsplit

import httpx

from app.v25_execution import BinanceLiveClient, LiveExchangeError


def run(side, method, path, params=None, payload=None):
    sent = []

    def handler(request):
        if request.url.path == "/fapi/v1/time":
            return httpx.Response(200, json={"serverTime": 1_800_000_000_000})
        sent.append({key: values[0] for key, values in parse_qs(urlsplit(str(request.url)).query).items()})
        return httpx.Response(200, json={} if payload is None else payload)

    async def call():
        async with httpx.AsyncClient(transport=httpx.MockTransport(handler)) as http:
            client = BinanceLiveClient(http, "offline-key-1", "offline-secret-1")
            view = client.side_view(side) if side else client
            return await view.signed(method, path, params)

    return asyncio.run(call()), sent


def test_close_order_goes_to_its_side_without_reduce_only():
    for path in ("/fapi/v1/order", "/fapi/v1/algoOrder"):
        _, sent = run("SHORT", "POST", path, {"symbol": "BTCUSDT", "side": "BUY", "reduceOnly": "true", "quantity": "1"})
        assert sent[0]["positionSide"] == "SHORT" and "reduceOnly" not in sent[0]


def test_one_way_orders_are_unchanged():
    _, sent = run(None, "POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": "SELL", "reduceOnly": "true"})
    assert sent[0]["reduceOnly"] == "true" and "positionSide" not in sent[0]


def test_reads_show_only_own_side():
    rows = [{"positionSide": "LONG", "positionAmt": "1"}, {"positionSide": "SHORT", "positionAmt": "-2"}]
    result, _ = run("LONG", "GET", "/fapi/v3/positionRisk", payload=rows)
    assert result == rows[:1]
    mode, sent = run("LONG", "GET", "/fapi/v1/positionSide/dual")
    assert mode == {"dualSidePosition": False} and sent == []


def test_unknown_side_is_rejected():
    client = BinanceLiveClient(None, "offline-key-1", "offline-secret-1")
    try:
        client.side_view("BOTH")
    except LiveExchangeError:
        return
    raise AssertionError("BOTH must be rejected")
