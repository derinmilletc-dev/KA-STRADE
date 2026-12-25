"""TradFi ürünleri: botlar kripto-only kalır, manuel liste ve manuel emir TradFi'yi kabul eder. Gerçek ağ yok."""
from __future__ import annotations

import pytest

from app import instruments
from app.market_universe import active_usdt_perpetual, active_usdt_tradfi, market_rows

CRYPTO = {"symbol": "BTCUSDT", "baseAsset": "BTC", "status": "TRADING", "contractType": "PERPETUAL", "quoteAsset": "USDT", "underlyingType": "COIN"}
INDEXC = {"symbol": "BTCDOMUSDT", "baseAsset": "BTCDOM", "status": "TRADING", "contractType": "PERPETUAL", "quoteAsset": "USDT", "underlyingType": "INDEX"}
GOLD_A = {"symbol": "XAUUSDT", "baseAsset": "XAU", "status": "TRADING", "contractType": "TRADIFI_PERPETUAL", "quoteAsset": "USDT", "underlyingType": "COMMODITY", "underlyingSubType": ["TRADFI"]}
GOLD_B = {**GOLD_A, "contractType": "PERPETUAL"}                       # tür adı farklı gelse de altın TradFi sayılır
STOCK = {"symbol": "AAPLUSDT", "baseAsset": "AAPL", "status": "TRADING", "contractType": "TRADIFI_PERPETUAL", "quoteAsset": "USDT", "underlyingType": "EQUITY"}
DELIVER = {**CRYPTO, "symbol": "BTCUSDT_261225", "contractType": "CURRENT_QUARTER"}
USDC_GOLD = {**GOLD_A, "symbol": "XAUUSDC", "quoteAsset": "USDC"}


def test_bots_never_see_tradfi_or_index_changes():
    assert active_usdt_perpetual(CRYPTO) and active_usdt_perpetual(INDEXC)        # eski davranış aynen
    for row in (GOLD_A, GOLD_B, STOCK, DELIVER, USDC_GOLD):
        assert not active_usdt_perpetual(row)
    assert instruments.crypto_perpetual(CRYPTO) and not instruments.crypto_perpetual(GOLD_B)


def test_manual_accepts_tradfi_usdt_only():
    for row in (CRYPTO, GOLD_A, GOLD_B, STOCK):
        assert instruments.manual_perpetual(row)
    assert not instruments.manual_perpetual(DELIVER) and not instruments.manual_perpetual(USDC_GOLD)
    assert active_usdt_tradfi(GOLD_A) and active_usdt_tradfi(STOCK) and not active_usdt_tradfi(CRYPTO)


def tick(symbol):
    return {"symbol": symbol, "lastPrice": "10", "priceChangePercent": "1", "quoteVolume": "5"}


def test_market_rows_tradfi_only_when_requested():
    info = {"symbols": [CRYPTO, GOLD_A, STOCK]}
    tickers = [tick("BTCUSDT"), tick("XAUUSDT"), tick("AAPLUSDT")]
    plain = market_rows(info, tickers)
    assert [r["symbol"] for r in plain] == ["BTCUSDT"] and "category" not in plain[0]        # DCA/bot listesi değişmedi
    rows = market_rows(info, tickers, include_tradfi=True)
    by = {r["symbol"]: r for r in rows}
    assert set(by) == {"BTCUSDT", "XAUUSDT", "AAPLUSDT"}
    assert by["XAUUSDT"]["category"] == "TRADFI" and by["XAUUSDT"]["display"] == "XAU/USDT"
    assert "category" not in by["BTCUSDT"] and by["BTCUSDT"]["contractType"] == "PERPETUAL"


@pytest.mark.parametrize("row,expected", [(CRYPTO, False), (INDEXC, False), (GOLD_A, True), (GOLD_B, True), (STOCK, True), ({}, False), (None, False)])
def test_is_tradfi(row, expected):
    assert instruments.is_tradfi(row) is expected


def test_analysis_universe_cap_keeps_all_tradfi_rows():
    from app.main import _cap_with_tradfi
    rows = [{"symbol": f"C{i}", "score": 100 - i} for i in range(5)] + [{"symbol": "XAUUSDT", "category": "TRADFI", "score": 1}]
    out = _cap_with_tradfi(rows, 2)
    assert [r["symbol"] for r in out] == ["C0", "C1", "XAUUSDT"]          # en iyi 2 kripto + düşük puanlı olsa da TradFi, sıra korunur
    assert _cap_with_tradfi(rows[:5], 10) == rows[:5]                       # TradFi yoksa eski davranış
