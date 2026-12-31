"""Sanal Demo: fiyat REST'ten alınamazsa canlı yayından verilir (ağ yok)."""
import asyncio
import importlib
import sys
import time
from pathlib import Path
from types import SimpleNamespace

import httpx
import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import demo_virtual as virtual

# Toplama anında (hiçbir test çalışmadan) alınan gerçek fonksiyon: başka testlerin sahte market() yaması burayı etkilemez.
REAL_MARKET = virtual.market

ROWS = [{"symbol": "BTCUSDT", "lastPrice": "50168.0"}]


def stream(age):
    return SimpleNamespace(ensure_started=lambda: None, last_message_at=time.monotonic() - age, snapshot=lambda: ROWS)


@pytest.mark.parametrize("failure", ["rate_limited", "network"])
def test_price_comes_from_live_stream_when_rest_fails(monkeypatch, failure):
    async def broken(*_args, **_kwargs):
        if failure == "network":
            raise httpx.ConnectError("down")
        return httpx.Response(429, json={})

    monkeypatch.setattr(importlib.import_module("app.main"), "market_data_request", broken)
    monkeypatch.setattr(virtual, "TICKER_STREAM", stream(0))
    ask = lambda path, params: asyncio.run(REAL_MARKET(None, path, params))
    assert ask("/fapi/v1/ticker/bookTicker", {"symbol": "BTCUSDT"})["askPrice"] == "50168.0"
    assert ask("/fapi/v1/ticker/price", {"symbol": "BTCUSDT"})["price"] == "50168.0"
    with pytest.raises(virtual.Reject):
        ask("/fapi/v1/klines", {"symbol": "BTCUSDT"})
    monkeypatch.setattr(virtual, "TICKER_STREAM", stream(30))  # bayat yayın kullanılmaz
    with pytest.raises(virtual.Reject):
        ask("/fapi/v1/ticker/price", {"symbol": "BTCUSDT"})
