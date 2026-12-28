"""Manage Me ekip paneli: yalnız OWNER, bayrak kapalıyken kapalı, yalnız sözleşme onaylı üyeler, salt okunur, erişim kaydı."""
from __future__ import annotations

import asyncio
import copy
import sys
import time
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
    from app import managed_orders as _orders
    application.include_router(_orders.router)
    from app import managed_member as _member
    application.include_router(_member.router)
    from app import managed_fee as _fee
    from app import nowpayments_routes as _now
    application.include_router(_fee.router)
    application.include_router(_now.router)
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
    assert "sınırını (5x) aşıyor" in texts and "günlük kayıp limiti" not in texts             # günlük limit yok, yalnız kaldıraç uyarısı
    assert body["contract"]["balance_at_accept"] == 1000.0
    assert body["fee"]["history"] == []                                       # ödeme yoksa geçmiş boş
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


# ---------------- emir açma/kapama (hepsi sahte; gerçek Binance'e çağrı yok) ----------------
from app import managed_orders as orders

TERMS = {"managed_amount": 1000.0, "daily_profit_target": 20.0, "stop_at_target": True, "daily_loss_limit": 40.0, "monthly_loss_limit": 150.0, "max_leverage": 5}
MARKET = {"price": 100.0, "step": 0.001, "min_qty": 0.001, "min_notional": 5.0}


def ctx(**over):
    base = {"balance": 1000.0, "available": 900.0, "unrealized": 0.0, "hedge_mode": False, "positions": [], "realized_today": 0.0, "realized_month": 0.0}
    return {**base, **over}


def order(**over):
    return orders.OpenOrder(**{"symbol": "SOLUSDT", "side": "BUY", "margin_usdt": 100, "leverage": 3, **over})


def test_plan_open_sizes_and_passes():
    plan = orders.plan_open(order(), TERMS, ctx(), MARKET)
    assert not plan["blocked"] and plan["summary"]["quantity"] == 3.0 and plan["summary"]["notional"] == 300.0 and plan["summary"]["margin"] == 100.0


@pytest.mark.parametrize("terms,context,changes,needle", [
    ({}, {}, {"leverage": 6}, "Kaldıraç 6x"),                                              # üyenin sınırı 5x
    ({}, {"hedge_mode": True}, {}, "hedge"),
    ({}, {"realized_today": -41.0}, {}, "günlük kayıp limiti"),
    ({}, {"realized_today": -30.0, "unrealized": -11.0}, {}, "günlük kayıp limiti"),       # gerçekleşmemiş zarar da sayılır
    ({}, {"realized_month": -151.0}, {}, "aylık limit"),
    ({}, {"realized_today": 20.0}, {}, "hedefe ulaşıldı"),
    ({}, {"balance": 1300.0}, {}, "fazlasından çok para"),                                 # emanet 1000, hesapta 1300 > 1200
    ({}, {"positions": [{"symbol": "SOLUSDT", "amount": 1, "notional": 100.0, "leverage": 3}]}, {}, "zaten açık pozisyon"),
    ({}, {"positions": [{"symbol": "BTCUSDT", "amount": 1, "notional": 4500.0, "leverage": 5}]}, {"margin_usdt": 200}, "Toplam teminat"),
    ({}, {"available": 50.0}, {}, "kullanılabilir"),
])
def test_plan_open_blocks_rule_breaches(terms, context, changes, needle):
    plan = orders.plan_open(order(**changes), {**TERMS, **terms}, ctx(**context), MARKET)
    assert plan["blocked"] and needle in " | ".join(item["text"] for item in plan["checks"] if not item["ok"])


def test_floor_step_and_day_start():
    assert orders.floor_step(3.0009, 0.001) == 3.0 and orders.floor_step(0.99, 1) == 0.0
    day, month = orders.utc_starts(1_798_000_000)
    assert day % 86_400_000 == 0 and month <= day


def prepare(client, monkeypatch, live=False):
    make_ready(client, monkeypatch, "m1")
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    monkeypatch.setenv("KAISTRADE_MANAGED_ORDERS_ENABLED", "1")
    monkeypatch.delenv("KAISTRADE_MANAGED_ORDERS_LIVE", raising=False)
    if live:
        monkeypatch.setenv("KAISTRADE_MANAGED_ORDERS_LIVE", "1")
    monkeypatch.setattr(team, "member_credentials", AsyncMock(return_value=("k" * 20, "s" * 20)))
    monkeypatch.setattr(orders, "market_for", AsyncMock(return_value=MARKET))
    orders._SEEN.clear()
    calls = []
    async def fake(request, method, path, key, secret, offset, params=None):
        calls.append((method, path, dict(params or {})))
        if path == "/fapi/v3/positionRisk":
            return [{"symbol": "BTCUSDT", "positionAmt": "0.01", "markPrice": "90000", "leverage": "3"}]
        if path == "/fapi/v1/income":
            return [{"income": "0"}]
        if path == "/fapi/v1/order":
            return {"orderId": 42}
        return {}
    monkeypatch.setattr(orders, "signed", fake)
    from app import exchange_connections as exchange
    info = {"wallet_balance": 1000.0, "available_balance": 900.0, "unrealized_pnl": 0.0, "clock_offset_ms": 0, "api_permissions": {"withdrawal_check": "VERIFIED"}}
    return calls, patch.object(exchange, "test_binance_credentials", AsyncMock(return_value=info))


def test_orders_closed_by_default_and_owner_only(client, monkeypatch):
    make_ready(client, monkeypatch, "m1")
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    monkeypatch.delenv("KAISTRADE_MANAGED_ORDERS_ENABLED", raising=False)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/orders"
    body = {"symbol": "SOLUSDT", "side": "BUY", "margin_usdt": 50, "leverage": 2, "nonce": "abcdefgh1"}
    assert client.post(url, json=body, headers=OWNER()).status_code == 403
    monkeypatch.setenv("KAISTRADE_MANAGED_ORDERS_ENABLED", "1")
    assert client.post(url, json=body, headers=M1()).status_code == 403
    assert client.post(url, json=body).status_code in {401, 403}


def test_dry_run_sends_only_the_test_endpoint(client, monkeypatch):
    calls, info = prepare(client, monkeypatch)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/orders"
    with info:
        out = client.post(url, json={"symbol": "SOLUSDT", "side": "BUY", "margin_usdt": 100, "leverage": 3, "nonce": "dry-run-0001"}, headers=OWNER())
    assert out.status_code == 200 and out.json()["sent"] is False and out.json()["mode"] == "dry_run"
    paths = [path for _, path, _ in calls]
    assert "/fapi/v1/order/test" in paths and "/fapi/v1/order" not in paths and "/fapi/v1/leverage" not in paths
    log = client.get("/api/v22/managed/access-log", headers=M1()).json()["entries"]
    assert log[0]["action"] == "order_test"


def test_live_mode_sets_leverage_then_orders_and_blocks_duplicate_nonce(client, monkeypatch):
    calls, info = prepare(client, monkeypatch, live=True)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/orders"
    body = {"symbol": "SOLUSDT", "side": "BUY", "margin_usdt": 100, "leverage": 3, "nonce": "live-nonce-01"}
    with info:
        first = client.post(url, json=body, headers=OWNER())
        again = client.post(url, json=body, headers=OWNER())
    assert first.status_code == 200 and first.json()["sent"] is True and first.json()["binance_order_id"] == 42
    assert again.status_code == 409                                                    # çift tıklama ikinci emri açmaz
    posts = [(path, params) for method, path, params in calls if method == "POST"]
    assert [path for path, _ in posts] == ["/fapi/v1/order/test", "/fapi/v1/leverage", "/fapi/v1/order"]
    assert posts[2][1]["quantity"] == 3.0 and posts[2][1]["type"] == "MARKET" and "reduceOnly" not in posts[2][1]


def test_rule_breach_is_refused_server_side_and_never_reaches_binance(client, monkeypatch):
    calls, info = prepare(client, monkeypatch, live=True)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/orders"
    with info:
        out = client.post(url, json={"symbol": "SOLUSDT", "side": "BUY", "margin_usdt": 100, "leverage": 10, "nonce": "too-much-lev1"}, headers=OWNER())
    assert out.status_code == 422 and "Kaldıraç 10x" in out.json()["detail"]
    assert not [1 for method, path, _ in calls if method == "POST"]


def test_close_is_reduce_only_opposite_side_and_logged(client, monkeypatch):
    calls, info = prepare(client, monkeypatch, live=True)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/close"
    with info:
        out = client.post(url, json={"symbol": "BTCUSDT", "nonce": "close-nonce-1"}, headers=OWNER())
        none = client.post(url, json={"symbol": "ETHUSDT", "nonce": "close-nonce-2"}, headers=OWNER())
    assert out.status_code == 200 and out.json()["sent"] is True and none.status_code == 409
    sent = [params for method, path, params in calls if method == "POST" and path == "/fapi/v1/order"][0]
    assert sent["side"] == "SELL" and sent["reduceOnly"] == "true" and sent["quantity"] == 0.01
    assert client.get("/api/v22/managed/access-log", headers=M1()).json()["entries"][0]["action"] == "order_close"


def test_withdrawal_not_verified_blocks_everything(client, monkeypatch):
    calls, _ = prepare(client, monkeypatch, live=True)
    from app import exchange_connections as exchange
    bad = {"wallet_balance": 1000.0, "available_balance": 900.0, "unrealized_pnl": 0.0, "clock_offset_ms": 0, "api_permissions": {"withdrawal_check": "UNKNOWN"}}
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/close"
    with patch.object(exchange, "test_binance_credentials", AsyncMock(return_value=bad)):
        out = client.post(url, json={"symbol": "BTCUSDT", "nonce": "wd-check-001"}, headers=OWNER())
    assert out.status_code == 409 and not [1 for method, path, _ in calls if method == "POST"]


# ---------------- üye tarafı: canlı durum, rapor, sözleşme kopyası, bildirim ----------------
from app import managed_member as member_api


def test_report_groups_by_day_and_counts_team_actions():
    rows = [{"incomeType": "REALIZED_PNL", "income": "5.5", "time": 1_798_000_000_000}, {"incomeType": "COMMISSION", "income": "-0.5", "time": 1_798_000_100_000},
            {"incomeType": "REALIZED_PNL", "income": "-2", "time": 1_798_100_000_000}, {"incomeType": "TRANSFER", "income": "999", "time": 1_798_000_000_000}]
    month = __import__("datetime").datetime.fromtimestamp(1_798_000_000, tz=__import__("datetime").timezone.utc).strftime("%Y-%m")
    report = member_api.build_report(month, rows, [{"at": 1_798_000_000, "action": "order_open", "detail": "x"}, {"at": 1_798_000_000, "action": "view"}])
    assert report["totals"]["realized"] == 3.5 and report["totals"]["fees"] == -0.5 and report["totals"]["net"] == 3.0     # TRANSFER sayılmaz
    assert report["totals"]["trades"] == 2 and len(report["team_actions"]) == 1


def test_limit_usage_flags():
    terms = {"daily_loss_limit": 5.0, "daily_profit_target": 4.0}
    assert member_api.limit_usage(terms, -5.0)["loss_limit_hit"] is True
    assert member_api.limit_usage(terms, -2.5)["loss_ratio"] == 0.5 and member_api.limit_usage(terms, 4.0)["target_hit"] is True


def test_month_range_and_validation(client, monkeypatch):
    start, end = member_api.month_range_ms("2026-12")
    assert end - start == 31 * 86_400_000
    make_ready(client, monkeypatch, "m1")
    assert client.get("/api/v22/managed/report?month=bad", headers=M1()).status_code == 422


def test_contract_copy_only_when_accepted_and_escapes_html(client, monkeypatch):
    make_ready(client, monkeypatch, "m2")
    assert client.get("/api/v22/managed/contract/copy", headers=M1()).status_code == 404          # m1 hiç onaylamadı
    out = client.get("/api/v22/managed/contract/copy", headers=M2())
    assert out.status_code == 200 and "attachment" in out.headers["content-disposition"]
    assert managed.member_no("m2") in out.text and "Madde 1." in out.text and "1,000 USDT" in out.text
    assert member_api.contract_copy_html({"title": "<b>x</b>", "clauses": []}, {"accepted_at": 1, "terms": {}}, "KT-1").count("<b>x</b>") == 0   # HTML kaçışlı


def test_live_status_uses_members_own_key_and_limits(client, monkeypatch):
    make_ready(client, monkeypatch, "m1")
    info = {"wallet_balance": 1000.0, "available_balance": 900.0, "unrealized_pnl": -4.0, "clock_offset_ms": 0}
    async def fake(request, method, path, key, secret, offset, params=None):
        if path == "/fapi/v1/income":
            return [{"incomeType": "REALIZED_PNL", "income": "-3", "time": 1}, {"incomeType": "COMMISSION", "income": "-0.2", "time": 1}]
        return [{"symbol": "BTCUSDT", "positionAmt": "0.01", "markPrice": "90000", "entryPrice": "91000", "unRealizedProfit": "-4", "leverage": "3"}]
    monkeypatch.setattr(orders, "signed", fake)
    monkeypatch.setattr(member_api, "member_session", AsyncMock(return_value=("k" * 20, "s" * 20, 0, info)))
    member_api._LIVE_CACHE.clear()
    body = client.get("/api/v22/managed/live", headers=M1()).json()
    assert body["today_net"] == -7.2 and body["positions"][0]["symbol"] == "BTCUSDT" and body["limits"]["loss_ratio"] is None and body["limits"]["daily_loss_limit"] is None


def test_accepted_contract_is_archived_for_admin_and_survives_withdrawal(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    make_ready(client, monkeypatch, "m1")
    no = managed.member_no("m1")
    rows = client.get(f"/api/v22/managed/admin/members/{no}/contracts", headers=OWNER()).json()["contracts"]
    assert len(rows) == 1 and rows[0]["n"] == 1 and rows[0]["withdrawn_at"] is None and len(rows[0]["sha256"]) == 64 and rows[0]["managed_amount"] == 1000
    assert client.delete("/api/v22/managed/contract/accept", headers=M1()).status_code == 200
    rows = client.get(f"/api/v22/managed/admin/members/{no}/contracts", headers=OWNER()).json()["contracts"]
    assert len(rows) == 1 and rows[0]["withdrawn_at"] is not None                         # geri çekilse de kayıt durur
    page = client.get(f"/api/v22/managed/admin/members/{no}/contracts/1/copy", headers=OWNER())
    assert page.status_code == 200 and "Madde 1." in page.text and rows[0]["sha256"] in page.text and "geri çekildi" in page.text
    assert client.get(f"/api/v22/managed/admin/members/{no}/contracts/9/copy", headers=OWNER()).status_code == 404
    assert client.get(f"/api/v22/managed/admin/members/{no}/contracts", headers=M1()).status_code == 403


def test_contract_archive_is_owner_only_and_text_is_frozen(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    make_ready(client, monkeypatch, "m1")
    no = managed.member_no("m1")
    changed = {**managed.load_contract(), "clauses": [{"title": "Yeni", "text": "Başka metin"}]}
    monkeypatch.setattr(managed, "load_contract", lambda: changed)
    page = client.get(f"/api/v22/managed/admin/members/{no}/contracts/1/copy", headers=OWNER()).text
    assert "Başka metin" not in page and "Madde 1." in page                                 # arşiv, sonradan değişen metni göstermez


# ---------------- aylık hizmet ücreti (NOWPayments) ----------------
from app import managed_fee as fee_api
from app import nowpayments_payments as nowpay


def pay_env(monkeypatch):
    monkeypatch.setenv("NOWPAYMENTS_API_KEY", "k")
    monkeypatch.setenv("NOWPAYMENTS_IPN_SECRET", "s")


def test_fee_invoice_needs_accepted_contract_and_uses_server_amount(client, monkeypatch):
    pay_env(monkeypatch)
    calls = []
    async def fake_invoice(order_id, amount):
        calls.append((order_id, str(amount)))
        return "inv1", "https://nowpayments.io/payment/?iid=inv1"
    monkeypatch.setattr(fee_api, "request_invoice", fake_invoice)
    assert client.post("/api/v22/managed/fee/invoice", headers=M1()).status_code == 409           # sözleşme yok
    make_ready(client, monkeypatch, "m1")
    out = client.post("/api/v22/managed/fee/invoice", json={"amount": 1}, headers=M1()).json()    # istemci tutarı yok sayılır
    assert out["amount"] == "120.0" and out["reused"] is False and calls[0][1] == "120.0" and calls[0][0].startswith("ky-" + managed.member_no("m1")[3:])
    again = client.post("/api/v22/managed/fee/invoice", headers=M1()).json()
    assert again["reused"] is True and len(calls) == 1                                           # aynı fatura yeniden kullanılır


def test_fee_ipn_grants_one_period_and_rejects_wrong_amount(client, monkeypatch):
    import hashlib, hmac, json as _json
    pay_env(monkeypatch)
    async def fake_invoice(order_id, amount):
        return "inv1", "https://nowpayments.io/payment/?iid=inv1"
    monkeypatch.setattr(fee_api, "request_invoice", fake_invoice)
    make_ready(client, monkeypatch, "m1")
    client.post("/api/v22/managed/fee/invoice", headers=M1())
    order_id = client.get("/api/v22/managed/fee", headers=M1()).json()
    assert order_id["monthly_fee"] == 120.0 and order_id["active"] is False and order_id["open_invoice_url"].startswith("https://nowpayments.io/")
    from app import account_store as store_mod
    request = type("R", (), {"app": client.app})()
    oid = asyncio.run(store_mod.read(request, "m1"))["managed_fee"]["payments"][0]["order_id"]
    def post(payload):
        raw = _json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        sig = hmac.new(b"s", raw, hashlib.sha512).hexdigest()
        return client.post("/api/v22/payments/nowpayments/ipn", content=raw, headers={"x-nowpayments-sig": sig, "content-type": "application/json"}).json()
    base = {"order_id": oid, "price_currency": "usd", "payment_status": "finished", "actually_paid": 120, "pay_amount": 120}
    assert post({**base, "price_amount": 10})["result"] == "mismatch"                           # tutar tutmuyor
    assert client.get("/api/v22/managed/fee", headers=M1()).json()["active"] is False
    assert post({**base, "price_amount": 120})["result"] == "granted"
    first = client.get("/api/v22/managed/fee", headers=M1()).json()
    assert first["active"] is True and first["paid_until"] > time.time() + 29 * 86400
    assert post({**base, "price_amount": 120})["result"] == "duplicate"                         # tekrar bildirim dönem eklemez
    assert client.get("/api/v22/managed/fee", headers=M1()).json()["paid_until"] == first["paid_until"]


def test_orders_blocked_without_paid_fee_when_required():
    ctx_ = ctx(fee_required=True, fee_paid=False)
    plan = orders.plan_open(order(), TERMS, ctx_, MARKET)
    assert plan["blocked"] and any("ücreti ödenmemiş" in c["text"] for c in plan["checks"] if not c["ok"])
    assert not orders.plan_open(order(), TERMS, ctx(fee_required=True, fee_paid=True), MARKET)["blocked"]
    assert not orders.plan_open(order(), TERMS, ctx(), MARKET)["blocked"]                        # bayrak kapalıyken eski davranış


def test_close_all_closes_every_position_reduce_only_and_logs(client, monkeypatch):
    calls, info = prepare(client, monkeypatch, live=True)
    url = f"/api/v22/managed/admin/members/{managed.member_no('m1')}/close-all"
    with info:
        out = client.post(url, json={"nonce": "closeall-nonce-1"}, headers=OWNER())
        again = client.post(url, json={"nonce": "closeall-nonce-1"}, headers=OWNER())
        denied = client.post(url, json={"nonce": "closeall-nonce-2"}, headers=M1())
    assert out.status_code == 200 and out.json()["sent"] is True and out.json()["results"][0] == {"symbol": "BTCUSDT", "side": "SELL", "quantity": 0.01, "ok": True}
    assert again.status_code == 409 and denied.status_code == 403                                    # çift tıklama ve OWNER dışı
    sent = [params for method, path, params in calls if method == "POST" and path == "/fapi/v1/order"]
    assert len(sent) == 1 and sent[0]["reduceOnly"] == "true"
    assert client.get("/api/v22/managed/access-log", headers=M1()).json()["entries"][0]["action"] == "close_all"


def test_close_all_dry_run_sends_nothing_real(client, monkeypatch):
    calls, info = prepare(client, monkeypatch, live=False)
    with info:
        out = client.post(f"/api/v22/managed/admin/members/{managed.member_no('m1')}/close-all", json={"nonce": "closeall-dry-01"}, headers=OWNER())
    assert out.status_code == 200 and out.json()["sent"] is False
    assert not [1 for method, path, _ in calls if method == "POST" and path == "/fapi/v1/order"]


def test_members_list_shows_fee_state(client, monkeypatch):
    monkeypatch.setenv("KAISTRADE_MANAGED_TEAM_ENABLED", "1")
    make_ready(client, monkeypatch, "m1")
    row = client.get("/api/v22/managed/admin/members", headers=OWNER()).json()["members"][0]
    assert row["fee_state"] == "unpaid" and row["monthly_fee"] == 120.0 and row["fee_paid_until"] is None
    assert team.fee_state({"managed_fee": {"payments": [{"status": "finished", "period_end": 1}]}}) == "expired"
    assert team.fee_state({"managed_fee": {"payments": [{"status": "finished", "period_end": int(time.time()) + 100}]}}) == "paid"


def test_owner_is_emailed_on_accept_pay_withdraw_and_sees_fee_history(client, monkeypatch):
    import hashlib, hmac, json as _json
    from app import managed_member as member_mod
    sent = []
    monkeypatch.setattr(member_mod.auth, "send_auth_email", lambda **kw: sent.append((kw["to_email"], kw["title"], kw["security_notice"])))
    pay_env(monkeypatch)
    async def fake_invoice(order_id, amount):
        return "inv1", "https://nowpayments.io/payment/?iid=inv1"
    monkeypatch.setattr(fee_api, "request_invoice", fake_invoice)
    make_ready(client, monkeypatch, "m1")
    owner_mails = [row for row in sent if row[0] == "o@example.test"]
    assert len(owner_mails) == 1 and owner_mails[0][1] == "Yeni Manage Me sözleşmesi" and managed.member_no("m1") in owner_mails[0][2]
    assert not [row for row in sent if row[0] == "m2@example.test"]                              # başka üyeye gitmez
    client.post("/api/v22/managed/fee/invoice", headers=M1())
    from app import account_store as store_mod
    request = type("R", (), {"app": client.app})()
    oid = asyncio.run(store_mod.read(request, "m1"))["managed_fee"]["payments"][0]["order_id"]
    def post(payload):
        raw = _json.dumps(payload, sort_keys=True, separators=(",", ":")).encode()
        sig = hmac.new(b"s", raw, hashlib.sha512).hexdigest()
        return client.post("/api/v22/payments/nowpayments/ipn", content=raw, headers={"x-nowpayments-sig": sig, "content-type": "application/json"}).json()
    base = {"order_id": oid, "price_currency": "usd", "payment_status": "finished", "actually_paid": 120, "pay_amount": 120}
    assert post({**base, "price_amount": 10})["result"] == "mismatch"
    assert any(row[0] == "o@example.test" and row[1] == "Manage Me ödemesi uyuşmuyor" for row in sent)
    assert post({**base, "price_amount": 120})["result"] == "granted"
    assert any(row[0] == "o@example.test" and row[1] == "Manage Me ücreti ödendi" for row in sent)
    assert post({**base, "price_amount": 120})["result"] == "duplicate"
    before = len(sent)
    assert client.delete("/api/v22/managed/contract/accept", headers=M1()).status_code == 200
    assert any(row[0] == "o@example.test" and row[1] == "Manage Me onayı geri çekildi" for row in sent[before:])
    again = len(sent)
    client.delete("/api/v22/managed/contract/accept", headers=M1())                              # ikinci çekme yeni e-posta üretmez
    assert len(sent) == again
