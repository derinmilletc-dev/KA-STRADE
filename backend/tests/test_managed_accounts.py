"""Kais Yönetsin: üyenin şartları kaydedilir, başkası görmez, emir/risk kapılarına dokunulmaz."""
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

from app import managed_accounts as managed
from app import v22_commercial as auth
from app.commercial_core import default_commercial_state, hash_password, issue_token

SECRET = b"offline-managed-fixture-secret"
PASSWORD = "Offline-managed-password-123!"


@pytest.fixture
def client():
    path = Path(__file__).parent / (".managed-test-" + uuid.uuid4().hex + ".sqlite3")
    base = {"id": "a", "email": "a@example.test", "display_name": "A", "password": hash_password(PASSWORD), "role": "CUSTOMER",
            "active": True, "email_verified": True, "auth_version": 1, "created_at": auth.now_iso()}
    users = [base, {**copy.deepcopy(base), "id": "b", "email": "b@example.test"}]
    application = FastAPI()
    application.include_router(managed.router)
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
            patch.object(auth, "schedule_log_event"):
        with TestClient(application, base_url="https://managed.example.test") as test_client:
            yield test_client
    for suffix in ("", "-wal", "-shm"):
        Path(str(path) + suffix).unlink(missing_ok=True)


def head(user="a"):
    return {"Authorization": "Bearer " + issue_token(user, "CUSTOMER", SECRET, token_version=1)}


def test_requires_login(client):
    assert client.get("/api/v22/managed/terms").status_code in (401, 403)


def test_defaults_then_save_and_private(client):
    first = client.get("/api/v22/managed/terms", headers=head()).json()
    assert first["status"] == "draft" and first["daily_profit_target"] is None and first["max_leverage"] == 5
    saved = client.put("/api/v22/managed/terms", headers=head(), json={"daily_profit_target": 20, "daily_loss_limit": 15, "monthly_loss_limit": 200, "max_leverage": 3})
    assert saved.status_code == 200, saved.text
    body = saved.json()
    assert body["daily_profit_target"] == 20 and body["daily_loss_limit"] == 15 and body["max_leverage"] == 3 and body["status"] == "draft"
    assert client.get("/api/v22/managed/terms", headers=head()).json()["monthly_loss_limit"] == 200
    assert client.get("/api/v22/managed/terms", headers=head("b")).json()["daily_profit_target"] is None   # başka üye görmez


@pytest.mark.parametrize("bad", [{"daily_profit_target": 0}, {"daily_loss_limit": -5}, {"max_leverage": 0}, {"max_leverage": 100},
                                  {"daily_loss_limit": 1e12}, {"unknown": 1}, {"status": "active"}, {"daily_profit_target": "abc"}])
def test_rejects_bad_values_and_cannot_self_activate(client, bad):
    assert client.put("/api/v22/managed/terms", headers=head(), json=bad).status_code == 422


def test_monthly_limit_cannot_be_below_daily(client):
    response = client.put("/api/v22/managed/terms", headers=head(), json={"daily_loss_limit": 50, "monthly_loss_limit": 20})
    assert response.status_code == 422
    assert client.get("/api/v22/managed/terms", headers=head()).json()["daily_loss_limit"] is None   # kısmen kaydedilmez


def test_null_clears_a_field(client):
    client.put("/api/v22/managed/terms", headers=head(), json={"daily_profit_target": 10})
    assert client.put("/api/v22/managed/terms", headers=head(), json={"daily_profit_target": None}).json()["daily_profit_target"] is None
