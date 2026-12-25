"""Analist tek coin analizi: 100 coinlik tarama beklenmez, ilk 100 dışındaki coin de açılır."""
import asyncio
import sys
from pathlib import Path

import pytest
from fastapi import HTTPException

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import main  # noqa: E402


def test_computes_only_the_requested_coin(monkeypatch):
    seen = []

    async def markets(limit, timing=None, include_tradfi=False):
        return [{"symbol": f"C{i}USDT"} for i in range(500)]

    async def inspect(market, interval, semaphore, timing):
        seen.append(market["symbol"])
        return None if len(seen) == 1 else {"symbol": market["symbol"]}  # ilk deneme düşerse bir kez daha

    monkeypatch.setattr(main, "_markets", markets)
    monkeypatch.setattr(main, "_inspect_market", inspect)
    monkeypatch.setattr(main, "ANALYSIS_UNIVERSE_CACHE", {})
    assert asyncio.run(main.analyst_analysis("C400USDT", "1m")) == {"symbol": "C400USDT"}
    assert seen == ["C400USDT", "C400USDT"]
    with pytest.raises(HTTPException) as error:
        asyncio.run(main.analyst_analysis("NOPEUSDT", "1m"))
    assert error.value.status_code == 404
