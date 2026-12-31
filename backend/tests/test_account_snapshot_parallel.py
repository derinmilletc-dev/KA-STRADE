"""Hesap okuması: ilk istek tek başına, kalanlar aynı anda; hata davranışı eskisi gibi."""
import asyncio
import sys
from pathlib import Path

import pytest

sys.path.insert(0, str(Path(__file__).parents[1]))

from app import binance_demo  # noqa: E402

ACCOUNT, POSITIONS, ORDERS = "/fapi/v3/account", "/fapi/v3/positionRisk", "/fapi/v1/openOrders"
ALGO, DUAL, CONFIG = "/fapi/v1/openAlgoOrders", "/fapi/v1/positionSide/dual", "/fapi/v1/symbolConfig"


class Client:
    api_key = secret_key = "k" * 20

    def __init__(self, errors=None):
        self.errors, self.calls, self.running, self.peak = errors or {}, [], 0, 0

    async def signed(self, method, path, params=None):
        self.calls.append(path)
        self.running += 1
        self.peak = max(self.peak, self.running)
        await asyncio.sleep(0.01)
        self.running -= 1
        if path in self.errors:
            raise self.errors[path]
        return {} if path in (ACCOUNT, DUAL) else []


def read(client):
    return asyncio.run(binance_demo._account_snapshot(client))


def test_reads_after_account_run_together():
    client = Client()
    result = read(client)
    assert client.calls[0] == ACCOUNT and sorted(client.calls[1:]) == sorted([POSITIONS, ORDERS, ALGO, DUAL, CONFIG])
    assert client.peak == 5
    assert result["positions"] == [] and result["hedge_mode"] is False


def test_account_failure_sends_nothing_else():
    client = Client({ACCOUNT: binance_demo.BinanceDemoError("x")})
    with pytest.raises(binance_demo.BinanceDemoError):
        read(client)
    assert client.calls == [ACCOUNT]


@pytest.mark.parametrize("path", [POSITIONS, ORDERS, DUAL])
def test_required_read_failure_still_fails_the_snapshot(path):
    with pytest.raises(binance_demo.BinanceDemoError, match=path):
        read(Client({path: binance_demo.BinanceDemoError(path)}))


def test_optional_reads_may_fail():
    result = read(Client({ALGO: binance_demo.BinanceDemoError("a"), CONFIG: binance_demo.BinanceDemoError("c")}))
    assert result["positions"] == []


@pytest.mark.parametrize("path", [ALGO, CONFIG])
def test_unexpected_error_on_optional_read_is_not_swallowed(path):
    with pytest.raises(RuntimeError):
        read(Client({path: RuntimeError("boom")}))
