"""Ziyaretçi uçları: üyeyle aynı veri, bilinmeyen parite reddi, istek/yükleme bütçesi ve yetki sınırı."""
import pytest
from fastapi import FastAPI, HTTPException
from fastapi.testclient import TestClient

from app import main, public_guest
from app.web_security import evaluate_access


def client(gate=None):
    calls = []

    async def markets(limit, full):
        return [{"symbol": "BTCUSDT"}, {"symbol": "ETHUSDT"}, {"symbol": "SOLUSDT"}], False

    async def candles(symbol, interval, limit):
        calls.append((symbol, interval))
        return [{"close": 1}] * limit

    async def universe(interval, limit):
        return {"interval": interval, "results": [{"symbol": str(i)} for i in range(limit)]}

    app = FastAPI()
    app.include_router(public_guest.build_router(
        markets, candles, lambda rows: {"direction": "LONG", "entry": 1, "stop_loss": 2, "tp1": 3},
        universe, frozenset({"15m", "1h"}), frozenset({"15m"}), gate=gate))
    return TestClient(app), calls


def test_visitor_sees_the_same_data_for_every_listed_symbol():
    web, _ = client()
    for symbol in ("BTCUSDT", "solusdt"):
        assert web.get(f"/api/public/guest/analysis/{symbol}").json() == {"direction": "LONG", "entry": 1, "stop_loss": 2, "tp1": 3}
    assert len(web.get("/api/public/guest/analysis-universe?limit=100").json()["results"]) == public_guest.UNIVERSE_SCAN_LIMIT


def test_unknown_symbol_or_interval_never_reaches_upstream():
    web, calls = client()
    assert web.get("/api/public/guest/klines/NOPEUSDT").status_code == 404
    assert web.get("/api/public/guest/klines/BTCUSDT?interval=3m").status_code == 400
    assert web.get("/api/public/guest/klines/BTCUSDT?limit=5000").status_code == 422
    assert calls == []


def test_cache_and_budgets(monkeypatch):
    now = [600.0]
    web, calls = client(public_guest.GuestGate(clock=lambda: now[0]))
    for _ in range(3):
        assert web.get("/api/public/guest/klines/BTCUSDT").status_code == 200
    assert len(calls) == 1
    monkeypatch.setattr(public_guest, "UPSTREAM_LOADS_PER_MINUTE", 0)
    now[0] += 20  # aynı dakika, önbellek süresi dolmuş: eski sonuç verilir, yeni okuma yapılmaz
    assert web.get("/api/public/guest/klines/BTCUSDT").status_code == 200 and len(calls) == 1
    assert web.get("/api/public/guest/klines/ETHUSDT").status_code == 429
    monkeypatch.setattr(public_guest, "UPSTREAM_LOADS_PER_MINUTE", 200)
    monkeypatch.setattr(public_guest, "IP_LIMIT_PER_MINUTE", 3)
    now[0] += 120
    assert [web.get("/api/public/guest/markets").status_code for _ in range(5)] == [200, 200, 200, 429, 429]


@pytest.mark.parametrize("method,path,allowed", [
    ("GET", "/api/public/guest/markets", True),
    ("POST", "/api/public/guest/markets", False),
    ("GET", "/api/analysis/BTCUSDT", False),
    ("GET", "/api/public/guestx", False),
])
def test_access_gate(method, path, allowed):
    decision = evaluate_access(required=True, configured_token="x" * 40, authorization=None, path=path, method=method)
    assert decision.allowed is allowed


def test_member_routes_still_need_a_session(monkeypatch):
    async def no_session(request):
        raise HTTPException(401, "Oturum gerekli.")

    monkeypatch.setattr(main, "authenticated_user_async", no_session)
    web = TestClient(main.app)  # yaşam döngüsü başlatılmaz: yalnız yetki katmanı sınanır
    for path in ("/api/analysis/BTCUSDT", "/api/klines/BTCUSDT", "/api/markets", "/api/analysis-universe"):
        assert web.get(path).status_code in (401, 403), path
    for path in ("/api/v25/position/close", "/api/public/guest/markets"):
        assert web.post(path, json={}, headers={"X-Requested-With": "XMLHttpRequest"}).status_code >= 400, path


def test_guest_reads_stop_earlier_than_member_analysis():
    from app import public_market_data as data

    assert data.GUEST_WEIGHT_CEILING < data.ANALYSIS_WEIGHT_CEILING


def test_visitor_gets_the_public_calendar():
    web = TestClient(main.app)
    body = web.get("/api/public/guest/market-calendar?days=21").json()
    assert set(body) >= {"items", "covered"}
    assert web.get("/api/public/guest/market-calendar?days=999").status_code == 422


def test_visitor_reads_the_shared_signal_list(monkeypatch):
    listing = {"signals": {"BTCUSDT": ["LONG", 80]}, "updated_at": "x", "scanning": False}

    async def signals():
        return listing

    async def unused(*args):
        return [], False

    app = FastAPI()
    app.include_router(public_guest.build_router(unused, unused, dict, unused, frozenset(), frozenset(), signals=signals))
    web = TestClient(app)
    assert web.get("/api/public/guest/market-signals").json() == listing
    assert web.post("/api/public/guest/market-signals").status_code == 405
