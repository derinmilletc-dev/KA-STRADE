"""Kais Long TradFi: kripto listesine ek olarak taranır; Farmer/diğer taramalar kripto-only kalır."""
from datetime import datetime, timezone

from app import market_universe as mu, original_v2_live as o2, v25_execution as live

NOW = 2_000_000_000_000
OLD = NOW - 400 * 86_400_000


def _contract(symbol, kind="PERPETUAL", underlying="COIN", onboard=OLD):
    return {"symbol": symbol, "status": "TRADING", "contractType": kind, "quoteAsset": "USDT",
            "underlyingType": underlying, "onboardDate": onboard}


INFO = {"symbols": [_contract("BTCUSDT"), _contract("XAUUSDT", "TRADIFI_PERPETUAL", "COMMODITY"),
                    _contract("NVDAUSDT", "TRADIFI_PERPETUAL", "EQUITY"),
                    _contract("NEWUSDT", "TRADIFI_PERPETUAL", "EQUITY", NOW - 86_400_000)]}
NAMES = ["BTCUSDT", "XAUUSDT", "NVDAUSDT", "NEWUSDT"]
TICKERS = [{"symbol": s, "quoteVolume": str(v), "lastPrice": "100", "priceChangePercent": "2"}
           for s, v in zip(NAMES, (9e9, 5e8, 8e8, 9e8))]
BOOKS = [{"symbol": s, "bidPrice": "100", "askPrice": "100.01"} for s in NAMES]


def _config(**extra):
    day = datetime.now(timezone.utc).date().isoformat()
    return {"symbol_count": 10, "universe": {
        "updated_day": day, "minimum_age_days": mu.ORIGINAL_MIN_SYMBOL_AGE_DAYS, "eligible_count": 1,
        "ranked_symbols": ["BTCUSDT"], "tradfi_symbols": ["XAUUSDT"]}, **extra}


def test_crypto_ranking_unchanged_and_tradfi_ranked_separately():
    assert mu.ranked_original_live_symbols(INFO, TICKERS, BOOKS, now_ms=NOW)[0] == ["BTCUSDT"]
    assert mu.ranked_tradfi_symbols(INFO, TICKERS, BOOKS, now_ms=NOW) == ["NVDAUSDT", "XAUUSDT"]
    assert mu.ranked_tradfi_symbols({}, TICKERS, BOOKS, now_ms=NOW) == []


def test_kais_long_scans_tradfi_but_farmer_view_stays_crypto():
    assert o2.selected_symbols(_config()) == ["BTCUSDT", "XAUUSDT"]
    assert o2.selected_symbols(_config(), include_tradfi=False) == ["BTCUSDT"]


def test_missing_agreement_drops_tradfi_for_that_day_only():
    today = datetime.now(timezone.utc).date().isoformat()
    assert o2.selected_symbols(_config(tradfi_blocked_day=today)) == ["BTCUSDT"]
    assert o2.selected_symbols(_config(tradfi_blocked_day="2000-01-01")) == ["BTCUSDT", "XAUUSDT"]


def test_market_shortlist_accepts_tradfi_only_when_asked():
    allowed = {"BTCUSDT", "XAUUSDT"}
    default = live.rank_market_tickers(INFO, TICKERS, allowed_symbols=allowed, min_move_pct=0.0)
    kais = live.rank_market_tickers(INFO, TICKERS, allowed_symbols=allowed, min_move_pct=0.0, include_tradfi=True)
    assert {row["symbol"] for row in default} == {"BTCUSDT"}
    assert {row["symbol"] for row in kais} == {"BTCUSDT", "XAUUSDT"}
