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


# ---- Sözleşme onayı ----------------------------------------------------------------------------------------------------
import json as _json

FINAL = {**managed.load_contract(), "draft": False}


@pytest.fixture
def open_contract(monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_CONTRACT_ENABLED", "1")
    monkeypatch.setattr(managed, "load_contract", lambda: FINAL)
    monkeypatch.setattr(managed, "live_key_ready", AsyncMock(return_value=True))
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=1000.0))


ACCEPT = {"version": FINAL["version"], "understands_loss": True, "confirm": True}


def test_contract_closed_while_draft_even_with_flag(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_CONTRACT_ENABLED", "1")          # bayrak açık ama metin hâlâ taslak
    draft = {**managed.load_contract(), "draft": True}
    monkeypatch.setattr(managed, "load_contract", lambda: draft)
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 15})
    assert client.get("/api/v22/managed/contract", headers=head()).json()["enabled"] is False
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT).status_code == 403


def test_contract_closed_when_flag_off(client, monkeypatch):
    monkeypatch.delenv("KAISTRADE_MANAGED_CONTRACT_ENABLED", raising=False)
    monkeypatch.setattr(managed, "load_contract", lambda: FINAL)
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT).status_code == 403


def test_accept_needs_terms_key_and_confirmation(client, open_contract, monkeypatch):
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT).status_code == 409      # kayıp limiti yok
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 15})
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json={**ACCEPT, "understands_loss": False}).status_code == 422
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json={**ACCEPT, "version": "eski"}).status_code == 409
    monkeypatch.setattr(managed, "live_key_ready", AsyncMock(return_value=False))                                 # anahtar bağlı/doğrulanmış değil
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT).status_code == 409
    assert client.get("/api/v22/managed/terms", headers=head()).json()["status"] == "draft"


def test_accept_records_evidence_and_marks_ready(client, open_contract):
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 15, "daily_profit_target": 20})
    response = client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT)
    assert response.status_code == 200 and response.json()["status"] == "ready"
    info = client.get("/api/v22/managed/contract", headers=head()).json()
    assert info["accepted"] is True and info["accepted_at"] and info["key_ready"] is True
    assert client.get("/api/v22/managed/terms", headers=head("b")).json()["status"] == "draft"                   # başkası etkilenmez


def test_changing_terms_voids_acceptance(client, open_contract):
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 15})
    client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT)
    assert client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 25}).json()["status"] == "draft"
    assert client.get("/api/v22/managed/contract", headers=head()).json()["accepted"] is False
    # aynı değerle yeniden kaydetmek onayı bozmaz: değiştirilen şart olmadığı için karma aynı kalır
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 25})
    assert client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT).json()["status"] == "ready"
    assert client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 25}).json()["status"] == "ready"


def test_withdraw_returns_to_draft(client, open_contract):
    client.put("/api/v22/managed/terms", headers=head(), json={"managed_amount": 1000, "daily_loss_limit": 15})
    client.post("/api/v22/managed/contract/accept", headers=head(), json=ACCEPT)
    assert client.delete("/api/v22/managed/contract/accept", headers=head()).json()["status"] == "draft"


def test_contract_file_is_complete_and_published():
    raw = managed.CONTRACT_PATH.read_text(encoding="utf-8")
    data = _json.loads(raw)
    assert data["draft"] is True and "taslak" not in data["version"]           # 2026-12-27.1 metni avukat incelemesi bekliyor: onay kapalı
    assert "AVUKAT" not in raw and "TBD" not in raw and not [c for c in data["clauses"] if "[" in c["text"] or any("[" in i for i in c.get("items", []))]          # boş yer / yer tutucu kalmadı
    assert "privacykais@gmail.com" in raw and "Cape Town" in raw and "NOWPayments" in raw


def put(client, body, user="a"):
    return client.put("/api/v22/managed/terms", json=body, headers=head(user))


def test_rules_100_usdt_daily_4_is_the_ceiling(client, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=100.0))
    rules = client.get("/api/v22/managed/rules", headers=head()).json()
    assert rules["target_max"] == 4.0 and rules["target_ok_max"] == 2.0 and rules["leverage_max"] == 3
    assert put(client, {"daily_profit_target": 2, "daily_loss_limit": 4}).status_code == 200
    absurd = put(client, {"daily_profit_target": 100})
    assert absurd.status_code == 422 and "en çok 4" in absurd.json()["detail"]
    assert put(client, {"daily_profit_target": 4.01}).status_code == 422


def test_high_zone_needs_acknowledgement_and_ack_goes_stale(client, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=100.0))
    assert put(client, {"daily_profit_target": 3}).status_code == 409
    ok = put(client, {"daily_profit_target": 3, "acknowledge_high_target": True})
    assert ok.status_code == 200 and ok.json()["high_ack_target"] == 3.0
    assert put(client, {"daily_loss_limit": 4}).status_code == 200            # aynı hedef: onay geçerli kalır
    assert put(client, {"daily_profit_target": 3.5}).status_code == 409       # hedef değişti: yeniden onay
    assert put(client, {"daily_profit_target": 1.5}).json()["high_ack_target"] is None


def test_loss_and_leverage_caps_follow_balance(client, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=100.0))
    assert put(client, {"daily_loss_limit": 6}).status_code == 422             # %5 = 5 USDT
    assert put(client, {"daily_loss_limit": 5, "monthly_loss_limit": 21}).status_code == 422
    assert put(client, {"max_leverage": 5}).status_code == 422                 # 100 USDT için en çok 3x
    assert put(client, {"max_leverage": 3, "daily_loss_limit": 5, "monthly_loss_limit": 20}).status_code == 200


def test_unknown_balance_still_saves_but_accept_needs_balance(client, open_contract, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=None))
    assert put(client, {"daily_profit_target": 100, "daily_loss_limit": 50}).status_code == 200   # bakiye bilinmiyor: kayıt serbest
    body = {"version": managed.load_contract()["version"], "understands_loss": True, "confirm": True}
    assert client.post("/api/v22/managed/contract/accept", json=body, headers=head()).status_code == 409


def test_balance_over_20_percent_of_managed_amount_is_refused(client, open_contract, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=1000.0))
    over = put(client, {"managed_amount": 150, "daily_loss_limit": 4})                          # kayıt da reddedilir
    assert over.status_code == 422 and "en çok 180" in over.json()["detail"]
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=150.0))
    assert put(client, {"managed_amount": 150, "daily_loss_limit": 4}).status_code == 200
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=1000.0))
    body = {"version": managed.load_contract()["version"], "understands_loss": True, "confirm": True}
    refused = client.post("/api/v22/managed/contract/accept", json=body, headers=head())
    assert refused.status_code == 422 and "en çok 180" in refused.json()["detail"]
    for ok_balance in (150.0, 165.0, 180.0):
        monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=ok_balance))
        assert client.post("/api/v22/managed/contract/accept", json=body, headers=head()).status_code == 200
        client.delete("/api/v22/managed/contract/accept", headers=head())
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=180.5))
    assert client.post("/api/v22/managed/contract/accept", json=body, headers=head()).status_code == 422


def test_limits_follow_managed_amount_not_whole_balance(client, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=165.0))
    assert put(client, {"managed_amount": 150, "daily_profit_target": 6, "acknowledge_high_target": True}).status_code == 200
    assert put(client, {"daily_profit_target": 6.5}).status_code == 422                          # 150 üzerinden %4


def test_accept_blocks_absurd_saved_terms_and_small_balance(client, open_contract, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=None))
    put(client, {"managed_amount": 150, "daily_profit_target": 100, "daily_loss_limit": 50})            # bakiye yokken kaydedilmiş saçma şart
    body = {"version": managed.load_contract()["version"], "understands_loss": True, "confirm": True}
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=100.0))
    refused = client.post("/api/v22/managed/contract/accept", json=body, headers=head())
    assert refused.status_code == 422
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=50.0))
    small = client.post("/api/v22/managed/contract/accept", json=body, headers=head())
    assert small.status_code == 409 and "en az 100" in small.json()["detail"]


def test_managed_amount_minimum_is_150(client, monkeypatch):
    monkeypatch.setattr(managed, "live_balance", AsyncMock(return_value=180.0))
    low = put(client, {"managed_amount": 149, "daily_loss_limit": 4})
    assert low.status_code == 422 and "en az 150" in low.json()["detail"]
    assert put(client, {"managed_amount": 150, "daily_loss_limit": 4}).status_code == 200


def test_monthly_fee_is_twelve_percent_of_entrusted_amount():
    assert managed.monthly_fee(100) == 12.0 and managed.monthly_fee(1000) == 120.0 and managed.monthly_fee(1200) == 144.0
    assert managed.rules_view(1000.0, 1000.0)["monthly_fee"] == 120.0 and "monthly_fee" not in managed.rules_view(1000.0)
    text = " ".join(c["text"] for c in managed.load_contract()["clauses"])
    assert "%12" in text and "kâr payı alınmaz" in text
