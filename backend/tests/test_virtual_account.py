"""Sanal Hesap: sanal parayla işlem, stop/hedef/tasfiye, üyeler birbirinden ayrı. Ağ yok."""
from __future__ import annotations

import asyncio
import copy
import sys
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import v22_commercial as auth
from app import virtual_account as virtual
from app.commercial_core import default_commercial_state, hash_password, issue_token

SECRET = b"offline-virtual-fixture-secret"
PASSWORD = "Offline-virtual-password-123!"


class Market:
    def __init__(self):
        self.price = 100.0
        self.klines: list = []

    async def __call__(self, app, path, params):
        if path.endswith("klines"):
            return [row for row in self.klines if row[0] >= params["startTime"]]
        return [{"symbol": "BTCUSDT", "price": str(self.price)}, {"symbol": "BTCUSDT_261225", "price": "1"}]


@pytest.fixture
def market():
    return Market()


@pytest.fixture
def client(market):
    path = Path(__file__).parent / (".virtual-test-" + uuid.uuid4().hex + ".sqlite3")
    base = {"id": "a", "email": "a@example.test", "display_name": "A", "password": hash_password(PASSWORD), "role": "CUSTOMER",
            "active": True, "email_verified": True, "auth_version": 1, "created_at": auth.now_iso()}
    users = [base, {**copy.deepcopy(base), "id": "b", "email": "b@example.test"}]
    application = FastAPI()
    application.include_router(virtual.router)
    state = default_commercial_state()
    state["users"] = users
    application.state.v22_commercial = {"state": state, "secret": SECRET, "lock": asyncio.Lock(), "storage_lock": asyncio.Lock(), "auth_baseline": {}}
    application.state.db_pool = None
    application.state.account_settings_path = path

    @application.middleware("http")
    async def canonical(request, call_next):
        try:
            return await call_next(request)
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)

    with patch.object(auth, "DURABLE_AUTH_REQUIRED", False), patch.object(auth, "save_state"), \
            patch.object(auth, "persist_v22_commercial", AsyncMock(return_value=True)), \
            patch.object(auth, "schedule_log_event"), patch.object(virtual, "market", market):
        with TestClient(application, base_url="https://virtual.example.test") as test_client:
            yield test_client
    for suffix in ("", "-wal", "-shm"):
        Path(str(path) + suffix).unlink(missing_ok=True)


def head(user="a"):
    return {"Authorization": "Bearer " + issue_token(user, "CUSTOMER", SECRET, token_version=1)}


def open_(client, user="a", **extra):
    body = {"symbol": "BTCUSDT", "side": "long", "margin": 100, "leverage": 5, **extra}
    return client.post("/api/v22/virtual/open", json=body, headers=head(user))


def test_requires_login(client):
    assert client.get("/api/v22/virtual").status_code == 401
    assert client.post("/api/v22/virtual/reset").status_code == 401


def test_starts_with_virtual_money_and_keeps_members_apart(client):
    first = client.get("/api/v22/virtual?symbol=BTCUSDT", headers=head()).json()
    assert first["balance"] == 10000 and first["positions"] == [] and first["price"] == 100
    assert client.get("/api/v22/virtual/symbols", headers=head()).json() == {"symbols": ["BTCUSDT"]}
    assert open_(client).status_code == 200
    assert client.get("/api/v22/virtual", headers=head("b")).json()["positions"] == []


def test_open_close_with_fees(client, market):
    opened = open_(client).json()
    assert opened["available"] == pytest.approx(10000 - 100 - 0.25)
    market.price = 110
    position = client.get("/api/v22/virtual", headers=head()).json()["positions"][0]
    assert position["pnl"] == pytest.approx(50)
    closed = client.post("/api/v22/virtual/close", json={"id": position["id"]}, headers=head()).json()
    assert closed["positions"] == []
    assert closed["history"][0]["pnl"] == pytest.approx(50 - 0.25 - 0.275)
    assert closed["balance"] == pytest.approx(10000 + 50 - 0.525)
    assert closed["stats"] == {"closed": 1, "wins": 1, "win_rate": 100.0, "net": pytest.approx(49.475)}
    again = client.post("/api/v22/virtual/close", json={"id": position["id"]}, headers=head())
    assert again.status_code == 409


@pytest.mark.parametrize("body", [{"stop": 101}, {"target": 99}, {"margin": 1}, {"leverage": 11}, {"symbol": "NOPEUSDT"},
                                  {"side": "short", "stop": 99}, {"margin": 20000}])
def test_bad_orders_are_rejected(client, body):
    assert open_(client, **body).status_code in (409, 422)
    assert client.get("/api/v22/virtual", headers=head()).json()["available"] == 10000


def test_stop_hit_while_site_was_closed(client, market):
    open_(client, stop=95, target=120)
    minute = (virtual.now_ms() // 60000 + 1) * 60000
    market.klines = [[minute, "100", "101", "90", "99"]]
    with patch.object(virtual, "now_ms", return_value=minute + 120000):
        state = client.get("/api/v22/virtual", headers=head()).json()
    assert state["positions"] == []
    assert state["history"][0]["reason"] == "stop" and state["history"][0]["exit"] == 95


def test_candle_before_opening_is_ignored(client, market):
    open_(client, stop=95)
    minute = (virtual.now_ms() // 60000) * 60000
    market.klines = [[minute, "100", "101", "90", "99"]]  # açıldığı dakikanın mumu: açılıştan önceki fiyatı da içerir
    with patch.object(virtual, "now_ms", return_value=minute + 120000):
        assert len(client.get("/api/v22/virtual", headers=head()).json()["positions"]) == 1


def test_background_loop_closes_target_and_liquidation(client, market):
    open_(client, target=104)
    open_(client, "b", leverage=10)
    market.price = 105
    assert asyncio.run(virtual.run_once(client.app)) == 2
    assert client.get("/api/v22/virtual", headers=head()).json()["history"][0]["exit"] == 104
    market.price = 80
    asyncio.run(virtual.run_once(client.app))
    lost = client.get("/api/v22/virtual", headers=head("b")).json()["history"][0]
    assert lost["reason"] == "liquidation" and lost["pnl"] == pytest.approx(-100.5)
    assert asyncio.run(virtual.run_once(client.app)) == 0


def test_reset(client):
    open_(client)
    state = client.post("/api/v22/virtual/reset", headers=head()).json()
    assert state["balance"] == 10000 and state["positions"] == [] and state["history"] == []
