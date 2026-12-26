"""Kais Yönetsin: yalnız OWNER'ın göreceği ekip paneli (1. aşama: HAZIR üyeleri listele ve hesabını SALT OKUNUR göster).

Bu modül emir AÇMAZ. Üyenin Binance anahtarını yalnız okuma için kullanır, her erişimde para çekme iznini yeniden doğrular
ve her erişimi üyenin kendi kaydına yazar. Tüm uç noktalar KAISTRADE_MANAGED_TEAM_ENABLED bayrağı kapalıyken 403 döner.
Emir açma/kapama ayrı bir sonraki aşamadır (önce Binance Demo'da denenecek).
"""
from __future__ import annotations

import logging
import os
import re
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request

from . import account_store as store
from . import managed_accounts as managed
from . import v22_commercial as auth

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/managed/admin", tags=["Kais Yönetsin ekip"])
LOG_LIMIT = 200
NO_PATTERN = re.compile(r"^KT-[0-9A-F]{8}$")


def team_enabled() -> bool:
    return os.getenv("KAISTRADE_MANAGED_TEAM_ENABLED", "").strip().lower() in {"1", "true", "yes", "on"}


async def owner_only(request: Request) -> dict[str, Any]:
    user = await auth.authenticated_user_async(request)
    if user.get("role") != "OWNER":
        raise HTTPException(403, "Bu bölüm yalnız OWNER hesabına açıktır.")
    if not team_enabled():
        raise HTTPException(403, "Ekip paneli henüz açılmadı.")
    return user


def all_users(request: Request) -> list[dict[str, Any]]:
    return list((auth.runtime(request).get("state") or {}).get("users") or [])


async def ready_members(request: Request) -> list[tuple[dict[str, Any], dict[str, Any], dict[str, Any]]]:
    """(kullanıcı, belge, şartlar) — yalnız geçerli sözleşme onayı olan, aktif hesaplar."""
    rows = []
    for user in all_users(request):
        if not user.get("active", True) or not user.get("id"):
            continue
        doc = await store.read(request, str(user["id"])) or {}
        terms = managed.view(doc)
        if terms.get("status") == "ready":
            rows.append((user, doc, terms))
    return rows


async def find_member(request: Request, member_no: str):
    code = member_no.strip().upper()
    if not NO_PATTERN.match(code):
        raise HTTPException(422, "Üye numarası geçersiz.")
    found = [row for row in await ready_members(request) if managed.member_no(str(row[0]["id"])) == code]
    if not found:
        raise HTTPException(404, "Bu numarayla hazır bir üye yok (sözleşme onaylı olmalı).")
    if len(found) > 1:
        raise HTTPException(409, "Üye numarası çakışıyor; yönetici kaydı kontrol etmeli.")
    return found[0]


async def find_archive_owner(request: Request, member_no: str):
    """Arşiv için: onayı geri çekilmiş veya şartları değişmiş üyeler de bulunur (kayıt silinmez)."""
    code = member_no.strip().upper()
    if not NO_PATTERN.match(code):
        raise HTTPException(422, "Üye numarası geçersiz.")
    for user in all_users(request):
        if user.get("id") and managed.member_no(str(user["id"])) == code:
            doc = await store.read(request, str(user["id"])) or {}
            if doc.get("managed_contract_archive"):
                return user, doc
    raise HTTPException(404, "Bu numarayla kayıtlı bir sözleşme arşivi yok.")


async def write_log(request: Request, user_id: str, actor: dict[str, Any], action: str, detail: str = "") -> None:
    async with store.edit(request, user_id) as doc:
        log = doc.setdefault("managed_log", [])
        log.insert(0, {"at": int(time.time()), "by": "Kais ekibi", "actor_id": str(actor.get("id")), "action": action, "detail": detail[:200]})
        del log[LOG_LIMIT:]
    logger.info("MANAGED_TEAM action=%s member=%s actor=%s", action, managed.member_no(user_id), actor.get("id"))


def fee_state(doc: dict) -> str:
    """'paid' = geçerli dönem var; 'expired' = daha önce ödenmiş ama süresi dolmuş; 'unpaid' = hiç ödenmemiş."""
    from . import managed_fee
    if managed_fee.paid_until(doc):
        return "paid"
    return "expired" if any(p.get("status") == "finished" for p in (doc.get("managed_fee") or {}).get("payments", [])) else "unpaid"


def _fee_view(doc: dict, terms: dict) -> dict:
    from . import managed_fee
    view = managed_fee.status_view(doc, terms)
    return {key: view[key] for key in ("monthly_fee", "paid_until", "active", "required")}


@router.get("/members")
async def list_members(request: Request):
    await owner_only(request)
    return {"members": [
        {"member_no": managed.member_no(str(user["id"])), "name": str(user.get("display_name") or "")[:60],
         "accepted_at": (doc.get("managed_contract") or {}).get("accepted_at"), "balance_at_accept": (doc.get("managed_contract") or {}).get("balance_at_accept"),
         "high_ack": terms.get("high_ack_target") is not None, "managed_amount": terms.get("managed_amount"),
         "daily_profit_target": terms.get("daily_profit_target"), "daily_loss_limit": terms.get("daily_loss_limit"),
         "monthly_loss_limit": terms.get("monthly_loss_limit"), "max_leverage": terms.get("max_leverage"),
         "fee_state": fee_state(doc), "fee_paid_until": _fee_view(doc, terms)["paid_until"], "monthly_fee": _fee_view(doc, terms)["monthly_fee"]}
        for user, doc, terms in await ready_members(request)]}


async def member_credentials(request: Request, user_id: str) -> tuple[str, str]:
    from . import exchange_connections as exchange
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None or not await exchange.ensure_exchange_vault(request.app):
        raise HTTPException(503, "Anahtar kasası şu an kullanılamıyor.")
    row = await exchange._read_live_vault_record(pool, user_id)
    if row is None:
        raise HTTPException(409, "Üyenin canlı anahtarı bağlı değil.")
    meta = exchange._row_meta(row)
    if not (meta.get("active") and meta.get("last_test_ok")):
        raise HTTPException(409, "Üyenin canlı anahtarı aktif değil veya para çekme izni doğrulanmamış.")
    try:
        return exchange.decrypt_credentials(bytes(row["encrypted_payload"]), mode="LIVE")
    except exchange.VaultError as exc:
        raise HTTPException(503, "Üyenin anahtar kaydı açılamadı.") from exc


def _num(value: Any) -> float:
    try:
        out = float(value)
        return out if out == out and abs(out) != float("inf") else 0.0
    except (TypeError, ValueError):
        return 0.0


def build_alerts(terms: dict, balance: float, balance_at_accept: float | None, positions: list[dict], unrealized: float) -> list[dict[str, str]]:
    """Ekibin bir bakışta görmesi için akıllı uyarılar. level: bad (müdahale), warn (dikkat), info."""
    alerts: list[dict[str, str]] = []
    rules = managed.rules_view(balance, terms.get("managed_amount"))
    if rules.get("balance_over"):
        alerts.append({"level": "bad", "text": f"Hesapta emanet tutarının %{100 + managed.BALANCE_OVER_PCT:g}'sinden fazla para var ({managed.money_text(balance)} / en çok {managed.money_text(rules['balance_max'])} USDT). Kayıpta fazla para gidebilir; üye hesabı düzenlemeli."})
    if balance < managed.MIN_BALANCE:
        alerts.append({"level": "bad", "text": f"Bakiye {managed.money_text(managed.MIN_BALANCE)} USDT altına düştü; ekip yönetimi sürdürülmemeli."})
    if balance_at_accept and balance_at_accept > 0 and balance < balance_at_accept * 0.7:
        drop = round((1 - balance / balance_at_accept) * 100)
        alerts.append({"level": "warn", "text": f"Bakiye sözleşme onayından beri yaklaşık %{drop} düştü; üyenin şartlarını gözden geçirmesi önerilir."})
    target = terms.get("daily_profit_target")
    if target and "target_max" in rules and target > rules["target_max"]:
        alerts.append({"level": "warn", "text": f"Üyenin günlük hedefi artık bakiyenin %{managed.TARGET_MAX_PCT:g}'ünü aşıyor (tavan {managed.money_text(rules['target_max'])} USDT)."})
    cap = terms.get("max_leverage")
    over = [row["symbol"] for row in positions if cap and row["leverage"] and row["leverage"] > cap]
    if over:
        alerts.append({"level": "bad", "text": f"Kaldıraç üyenin sınırını ({cap}x) aşıyor: {', '.join(over)}."})
    daily = terms.get("daily_loss_limit")
    if daily and unrealized < 0:
        ratio = abs(unrealized) / daily
        if ratio >= 1:
            alerts.append({"level": "bad", "text": "Açık zarar günlük kayıp limitine ulaştı."})
        elif ratio >= 0.7:
            alerts.append({"level": "warn", "text": f"Açık zarar günlük kayıp limitinin %{round(ratio * 100)}'ine geldi."})
    if terms.get("high_ack_target") is not None and terms.get("high_ack_target") == target:
        alerts.append({"level": "info", "text": "Üye yüksek bölgedeki hedefini ayrıca onayladı."})
    return alerts


def _orders_live() -> bool:
    from . import managed_orders
    return managed_orders.orders_live()


def _orders_flag() -> bool:
    from . import managed_orders
    return managed_orders.orders_enabled()


@router.get("/members/{member_no}")
async def member_detail(member_no: str, request: Request):
    actor = await owner_only(request)
    user, doc, terms = await find_member(request, member_no)
    user_id = str(user["id"])
    key, secret = await member_credentials(request, user_id)
    from . import exchange_connections as exchange
    http = request.app.state.http
    try:
        # Her erişimde para çekme izni yeniden doğrulanır (açıksa anahtar reddedilir).
        info = await exchange.test_binance_credentials(http, "LIVE", key, secret)
        offset = int(info.get("clock_offset_ms") or 0)
        risk = await exchange._signed_get(http, exchange.HOSTS["LIVE"], "/fapi/v3/positionRisk", key, secret, offset)
    except exchange.VaultError as exc:
        raise HTTPException(409, f"Üye hesabı okunamadı: {exc}") from exc
    positions = []
    for row in (risk if isinstance(risk, list) else []):
        if not isinstance(row, dict) or abs(_num(row.get("positionAmt"))) <= 0:
            continue
        amount = _num(row.get("positionAmt"))
        mark = _num(row.get("markPrice"))
        positions.append({
            "symbol": str(row.get("symbol") or "")[:24], "side": "LONG" if amount > 0 else "SHORT", "amount": abs(amount),
            "entry_price": _num(row.get("entryPrice")), "mark_price": mark, "notional": round(abs(amount) * mark, 2),
            "unrealized_pnl": _num(row.get("unRealizedProfit", row.get("unrealizedProfit"))),
            "leverage": int(_num(row.get("leverage"))) or None, "liquidation_price": _num(row.get("liquidationPrice")) or None,
        })
    balance = _num(info.get("wallet_balance"))
    unrealized = _num(info.get("unrealized_pnl"))
    record = doc.get("managed_contract") or {}
    await write_log(request, user_id, actor, "view", "hesap görüntülendi")
    fresh = await store.read(request, user_id) or {}
    return {
        "member_no": managed.member_no(user_id), "name": str(user.get("display_name") or "")[:60],
        "balance": balance, "available": _num(info.get("available_balance")), "unrealized_pnl": unrealized,
        "withdrawal_check": (info.get("api_permissions") or {}).get("withdrawal_check"), "hedge_mode": info.get("hedge_mode"),
        "rules": managed.rules_view(balance, terms.get("managed_amount")), "terms": {key_: terms.get(key_) for key_ in managed.TERM_FIELDS},
        "contract": {"accepted_at": record.get("accepted_at"), "version": record.get("version"), "balance_at_accept": record.get("balance_at_accept")},
        "positions": positions, "alerts": build_alerts(terms, balance, record.get("balance_at_accept"), positions, unrealized),
        "log": [{"at": row.get("at"), "by": row.get("by"), "action": row.get("action")} for row in (fresh.get("managed_log") or [])[:15]],
        "fee": {**_fee_view(fresh, terms), "state": fee_state(fresh), "history": fee_history(fresh)},
        "checked_at": int(time.time()), "orders_enabled": _orders_flag(), "orders_live": _orders_live(),
    }


def fee_history(doc: dict) -> list[dict]:
    """Üyenin ücret ödemeleri, en yeni üstte (en çok 24 kayıt)."""
    rows = (doc.get("managed_fee") or {}).get("payments") or []
    return [{"at": p.get("created_at"), "amount": p.get("amount"), "managed_amount": p.get("managed_amount"), "status": p.get("status"),
             "period_start": p.get("period_start"), "period_end": p.get("period_end"), "completed_at": p.get("completed_at"), "note": str(p.get("note") or "")[:120] or None}
            for p in reversed(rows[-24:])]


def archive_row(entry: dict) -> dict:
    return {"n": entry.get("n"), "version": entry.get("version"), "accepted_at": entry.get("accepted_at"), "withdrawn_at": entry.get("withdrawn_at"),
            "managed_amount": (entry.get("terms") or {}).get("managed_amount"), "sha256": entry.get("contract_sha256")}


@router.get("/members/{member_no}/contracts")
async def member_contracts(member_no: str, request: Request):
    """Üyenin onayladığı tüm sözleşmelerin arşivi (en yeni önce). Metin değişmez; geri çekilen onaylar da burada kalır."""
    await owner_only(request)
    _, doc = await find_archive_owner(request, member_no)
    return {"member_no": member_no, "contracts": [archive_row(e) for e in reversed(doc.get("managed_contract_archive") or [])]}


@router.get("/members/{member_no}/contracts/{n}/copy")
async def member_contract_copy(member_no: str, n: int, request: Request):
    actor = await owner_only(request)
    user, doc = await find_archive_owner(request, member_no)
    entry = next((e for e in (doc.get("managed_contract_archive") or []) if e.get("n") == n), None)
    if not entry:
        raise HTTPException(404, "Böyle bir sözleşme kaydı yok.")
    from .managed_member import contract_copy_html
    page = contract_copy_html({**entry["contract"], "sha256": entry.get("contract_sha256"), "withdrawn_at": entry.get("withdrawn_at")}, entry, member_no)
    await write_log(request, str(user["id"]), actor, "contract_copy", f"sözleşme kaydı #{n} indirildi")
    from fastapi import Response
    return Response(page, media_type="text/html; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="{member_no}-sozlesme-{n}.html"', "Cache-Control": "no-store"})
