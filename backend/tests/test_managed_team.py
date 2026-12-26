"""Kais Yönetsin ekip paneli: yalnız OWNER, bayrak kapalıyken kapalı, yalnız sözleşme onaylı üyeler, salt okunur, erişim kaydı."""
from __future__ import annotations

import asyncio
import copy
import sys
import uuid
from pathlib import Path
from unittest.mock import AsyncMock, MagicMock, patch

import pytest
from fastapi import FastAPI, HTTPException
from fastapi.responses import JSONResponse
from fastapi.testclient import TestClient

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import managed_accounts as managed
from app import managed_team as team
from app import v22_commercial as auth
from app.commercial_core import default_commercial_state, hash_password, issue_token

SECRET = b"offline-managed-fixture-secret"
PASSWORD = "Offline-managed-password-123!"


@pytest.fixture
def client():
    path = Path(__file__).parent / (".team-test-" + uuid.uuid4().hex + ".sqlite3")
    base = {"email": "x@example.test", "display_name": "X", "password": hash_password(PASSWORD), "active": True, "email_verified": True, "auth_version": 1, "created_at": auth.now_iso()}
    users = [{**copy.deepcopy(base), "id": "owner", "role": "OWNER", "email": "o@example.test"},
             {**copy.deepcopy(base), "id": "m1", "role": "CUSTOMER", "display_name": "Üye Bir", "email": "m1@example.test"},
             {**copy.deepcopy(base), "id": "m2", "role": "CUSTOMER", "display_name": "Üye İki", "email": "m2@example.test"}]
    application = FastAPI()
    application.include_router(managed.router)
    application.include_router(team.router)
    state = default_commercial_state()
    state["users"] = users
    application.state.v22_commercial = {"state": state, "secret": SECRET, "lock": asyncio.Lock(), "storage_lock": asyncio.Lock(), "auth_baseline": {}}
    application.state.db_pool = None
    application.state.account_settings_path = path
    application.state.http = MagicMock()

    @application.middleware("http")
    async def canonical(request, call_next):
        try:
            return await call_next(request)
        except HTTPException as exc:
            return JSONResponse({"detail": exc.detail}, status_code=exc.status_code)

    with patch.object(auth, "DURABLE_AUTH_REQUIRED", False), patch.object(auth, "save_state"), \
            patch.object(auth, "persist_v22_commercial", AsyncMock(return_value=True)), patch.object(auth, "schedule_log_event"):
        with TestClient(application, base_url="https://managed.example.test") as test_client:
            yield test_client
    for suffix in ("", "-wal", "-shm"):
        Path(str(path) + suffix).unlink(missing_ok=True)


def head(user, role):
    return {"Authorization": "Bearer " + issue_token(user, role, SECRET, token_version=1)}


OWNER = lambda: head("owner", "OWNER")
M1 = lambda: head("m1", "CUSTOMER")
M2 = lambda: head("m2", "CUSTOMER")


def make_ready(client, monkeypatch, who="m1"):
    """m1'in şartlarını kaydedip sözleşmeyi onaylatır (sözleşme kapıları test için açık)."""
    final = {**managed.load_contract(), "draft": False}
    monkeypatch.setenv("KAISTRADE_MANAGED_CONTRACT_ENABLED", "1")
    monkeypatch.setattr(managed, "load_contract", lambda: final)
    monkeypatch.setattr(managed, "live_key_ready", AsyncMock(return_value=True))
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=1000.0))
    headers = M1() if who == "m1" else M2()
    assert client.put("/api/v22/managed/terms", json={"managed_amount": 1000, "daily_profit_target": 10, "daily_loss_limit": 20, "monthly_loss_limit": 100}, headers=headers).status_code == 200
    body = {"version": final["version"], "understands_loss": True, "confirm": True}
    assert client.post("/api/v22/managed/contract/accept", json=body, headers=headers).status_code == 200


def test_member_no_is_stable_public_id():
    assert managed.member_no("m1") == managed.member_no("m1") != managed.member_no("m2")
    assert team.NO_PATTERN.match(managed.member_no("m1"))


def test_terms_show_member_no(client):
    assert client.get("/api/v22/managed/terms", headers=M1()).json()["member_no"] == managed.member_no("m1")


def test_team_closed_by_default_even_for_owner(client, monkeypatch):
    monkeypatch.delenv("KAISTRADE_MANAGED_TEAM_ENABLED", raising=False)
    assert client.get("/api/v22/managed/admin/members", headers=OWNER()).status_code == 403


def test_only_owner_even_when_open(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    assert client.get("/api/v22/managed/admin/members", headers=M1()).status_code == 403
    assert client.get("/api/v22/managed/admin/members").status_code in {401, 403}
    assert client.get("/api/v22/managed/admin/members", headers=OWNER()).json() == {"members": []}


def test_lists_only_contract_accepted_members(client, monkeypatch):
    make_ready(client, monkeypatch, "m1")
    client.put("/api/v22/managed/terms", json={"managed_amount": 1000, "daily_loss_limit": 5}, headers=M2())     # m2 şart kaydetti ama onaylamadı
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    rows = client.get("/api/v22/managed/admin/members", headers=OWNER()).json()["members"]
    assert [row["member_no"] for row in rows] == [managed.member_no("m1")]
    assert "email" not in rows[0] and "key" not in str(rows[0]).lower()


def test_terms_change_removes_member_from_list(client, monkeypatch):
    make_ready(client, monkeypatch, "m1")
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    client.put("/api/v22/managed/terms", json={"daily_profit_target": 12}, headers=M1())   # onay geçersiz olur
    assert client.get("/api/v22/managed/admin/members", headers=OWNER()).json()["members"] == []


def test_detail_is_read_only_logged_and_verifies_withdrawal(client, monkeypatch):
    make_ready(client, monkeypatch, "m1")
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    monkeypatch.setattr(team, "member_credentials", AsyncMock(return_value=("k" * 20, "s" * 20)))
    from app import exchange_connections as exchange
    info = {"wallet_balance": 1000.0, "available_balance": 900.0, "unrealized_pnl": -18.0, "clock_offset_ms": 0, "api_permissions": {"withdrawal_check": "VERIFIED"}}
    risk = [{"symbol": "BTCUSDT", "positionAmt": "0.01", "entryPrice": "90000", "markPrice": "89000", "unRealizedProfit": "-18.0", "leverage": "10", "liquidationPrice": "80000"},
            {"symbol": "ETHUSDT", "positionAmt": "0"}]
    with patch.object(exchange, "test_binance_credentials", AsyncMock(return_value=info)) as tested, patch.object(exchange, "_signed_get", AsyncMock(return_value=risk)):
        number = managed.member_no("m1")
        body = client.get(f"/api/v22/managed/admin/members/{number}", headers=OWNER()).json()
    assert tested.await_count == 1                                            # para çekme izni her erişimde yeniden doğrulanır
    assert body["balance"] == 1000.0 and body["orders_enabled"] is False and [p["symbol"] for p in body["positions"]] == ["BTCUSDT"]
    assert body["positions"][0]["side"] == "LONG" and body["positions"][0]["leverage"] == 10 and body["positions"][0]["notional"] == 890.0
    texts = " | ".join(alert["text"] for alert in body["alerts"])
    assert "sınırını (5x) aşıyor" in texts and "günlük kayıp limitinin %90" in texts          # kaldıraç ve kayıp limiti uyarıları
    assert body["contract"]["balance_at_accept"] == 1000.0
    assert body["rules"]["target_max"] == 40.0                                # 1000 USDT için %4
    log = client.get("/api/v22/managed/access-log", headers=M1()).json()["entries"]
    assert log and log[0]["by"] == "Kais ekibi" and log[0]["action"] == "view"
    assert client.get("/api/v22/managed/access-log", headers=M2()).json()["entries"] == []


def test_detail_rejects_unknown_or_unaccepted_member(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    assert client.get("/api/v22/managed/admin/members/KT-00000000", headers=OWNER()).status_code == 404
    assert client.get("/api/v22/managed/admin/members/bad", headers=OWNER()).status_code == 422
    assert client.get(f"/api/v22/managed/admin/members/{managed.member_no('m2')}", headers=OWNER()).status_code == 404


def test_no_order_endpoints_exist():
    paths = {(tuple(sorted(route.methods - {"HEAD", "OPTIONS"})), route.path) for route in team.router.routes}
    assert all(methods == ("GET",) for methods, _ in paths)


def test_alerts_balance_drop_and_minimum():
    terms = {"daily_profit_target": 30, "daily_loss_limit": 20, "max_leverage": 5, "high_ack_target": 30}
    texts = " | ".join(a["text"] for a in team.build_alerts(terms, 50.0, 100.0, [], 0.0))
    assert "altına düştü" in texts and "%50 düştü" in texts and "yüksek bölgedeki hedefini" in texts
    assert team.build_alerts({"daily_loss_limit": 20, "max_leverage": 5}, 1000.0, 1000.0, [], -25.0)[0]["level"] == "bad"
    assert team.build_alerts({"daily_profit_target": 10, "max_leverage": 5}, 1000.0, 1000.0, [], 0.0) == []
