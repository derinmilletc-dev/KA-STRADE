"""Kais Yönetsin aylık hizmet ücreti: NOWPayments (kripto) faturası, imzalı bildirimle ödeme onayı, 30 günlük dönem.

Ücret emanet tutarın %12'sidir (managed_accounts.monthly_fee) ve SUNUCUDA hesaplanır; istemciden tutar alınmaz.
Üyelik tablolarına dokunmaz: kayıtlar üyenin kendi hesap belgesinde (managed_fee) tutulur. Para yalnız İMZALI ve tutarı
eşleşen 'finished' bildirimiyle dönem açar; aynı bildirim tekrar gelse de dönem bir kez verilir.
"""
from __future__ import annotations

import logging
import os
import secrets
import time
from decimal import Decimal
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request

from . import account_store as store
from . import managed_accounts as managed
from . import nowpayments_payments as nowpay
from . import v22_commercial as auth

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/managed/fee", tags=["Kais Yönetsin ücret"])
PERIOD_SECONDS = 30 * 86400
INVOICE_REUSE_SECONDS = 24 * 3600
OPEN = {"created", "waiting", "confirming", "confirmed", "sending"}
HISTORY_LIMIT = 36


def fee_required() -> bool:
    """Açıksa ekip, ücreti ödenmemiş üyenin hesabında yeni işlem açamaz (kapatma her zaman serbest)."""
    return os.getenv("KAISTRADE_MANAGED_FEE_REQUIRED", "0").strip().lower() in {"1", "true", "yes"}


def order_ref(user_id: str) -> str:
    return "ky-" + managed.member_no(user_id)[3:] + "-" + secrets.token_hex(6)


def paid_until(doc: dict, now: float | None = None) -> int | None:
    now = now if now is not None else time.time()
    ends = [int(p["period_end"]) for p in (doc.get("managed_fee") or {}).get("payments", []) if p.get("status") == "finished" and p.get("period_end")]
    last = max(ends, default=None)
    return last if last and last > now else None


def status_view(doc: dict, terms: dict, now: float | None = None) -> dict:
    now = now if now is not None else time.time()
    amount = terms.get("managed_amount")
    payments = (doc.get("managed_fee") or {}).get("payments", [])
    open_one = next((p for p in reversed(payments) if p.get("status") in OPEN and p.get("invoice_url") and now - p.get("created_at", 0) < INVOICE_REUSE_SECONDS), None)
    until = paid_until(doc, now)
    return {"enabled": nowpay.enabled(), "required": fee_required(), "managed_amount": amount, "monthly_fee": managed.monthly_fee(amount) if amount else None,
            "fee_pct": managed.FEE_PCT, "paid_until": until, "active": bool(until), "open_invoice_url": open_one["invoice_url"] if open_one else None,
            "history": [{"at": p.get("created_at"), "amount": p.get("amount"), "status": p.get("status"), "period_end": p.get("period_end")} for p in reversed(payments[-6:])]}


async def request_invoice(order_id: str, amount: Decimal) -> tuple[str, str]:
    body = {"price_amount": float(amount), "price_currency": "usd", "order_id": order_id, "order_description": "KaisTrade Kais Yönetsin - 30 gün",
            "ipn_callback_url": nowpay.ipn_url(), "success_url": nowpay.site_url() + "/", "cancel_url": nowpay.site_url() + "/"}
    try:
        async with httpx.AsyncClient(timeout=15) as client:
            response = await client.post(f"{nowpay.api_base()}/invoice", json=body, headers={"x-api-key": nowpay.api_key(), "Content-Type": "application/json"})
        response.raise_for_status()
        data = response.json()
    except HTTPException:
        raise
    except (httpx.HTTPError, ValueError) as exc:
        logger.warning("MANAGED_FEE invoice request failed type=%s", type(exc).__name__)
        raise HTTPException(502, "Kripto ödeme sayfası şu anda açılamadı; biraz sonra tekrar dene.") from None
    url = nowpay.safe_invoice_url(data.get("invoice_url") if isinstance(data, dict) else None)
    invoice_id = str(data.get("id") or "") if isinstance(data, dict) else ""
    if url is None or not invoice_id or len(invoice_id) > 128:
        raise HTTPException(502, "Kripto ödeme sayfası doğrulanamadı; biraz sonra tekrar dene.")
    return invoice_id, url


@router.get("")
async def read_fee(request: Request):
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, str(user["id"])) or {}
    return status_view(doc, managed.view(doc))


@router.post("/invoice")
async def create_invoice(request: Request):
    user = await auth.authenticated_user_async(request)
    uid = str(user["id"])
    if not nowpay.enabled():
        raise HTTPException(503, "Kripto ödeme yöntemi şu anda kullanılamıyor.")
    now = time.time()
    async with store.edit(request, uid) as doc:
        terms = managed.view(doc)
        if not managed.valid_acceptance(doc, terms):
            raise HTTPException(409, "Ücreti ödemeden önce sözleşmeyi onaylamalısın.")
        amount = terms.get("managed_amount")
        if not amount:
            raise HTTPException(409, "Önce emanet edeceğin tutarı belirle.")
        fee = Decimal(str(managed.monthly_fee(amount)))
        payments = doc.setdefault("managed_fee", {}).setdefault("payments", [])
        reuse = next((p for p in reversed(payments) if p.get("status") in OPEN and p.get("invoice_url") and Decimal(str(p.get("amount"))) == fee
                      and now - p.get("created_at", 0) < INVOICE_REUSE_SECONDS), None)
        if reuse:
            return {"invoice_url": reuse["invoice_url"], "amount": str(fee), "reused": True}
        order_id = order_ref(uid)
        payments.append({"order_id": order_id, "amount": str(fee), "managed_amount": amount, "status": "created", "created_at": int(now)})
        del payments[:-HISTORY_LIMIT]
    try:
        invoice_id, url = await request_invoice(order_id, fee)
    except HTTPException:
        async with store.edit(request, uid) as doc:
            doc["managed_fee"]["payments"] = [p for p in doc["managed_fee"]["payments"] if not (p["order_id"] == order_id and p["status"] == "created")]
        raise
    async with store.edit(request, uid) as doc:
        for p in doc["managed_fee"]["payments"]:
            if p["order_id"] == order_id and p["status"] == "created":
                p.update(status="waiting", invoice_id=invoice_id, invoice_url=url)
    return {"invoice_url": url, "amount": str(fee), "reused": False}


async def process_ipn(request: Request, data: dict[str, Any]) -> str:
    """İmzası doğrulanmış 'ky-' siparişlerinin bildirimi. (sonuç metni) döner; tek seferlik dönem verir."""
    order_id = str(data.get("order_id") or "")
    parts = order_id.split("-")
    if len(parts) != 3 or parts[0] != "ky" or len(parts[1]) != 8 or len(parts[2]) != 12:
        return "unknown_order"
    from .managed_team import all_users
    owner = next((u for u in all_users(request) if u.get("id") and managed.member_no(str(u["id"])) == "KT-" + parts[1].upper()), None)
    if not owner:
        return "unknown_order"
    result = "unknown_order"
    async with store.edit(request, str(owner["id"])) as doc:
        for p in (doc.get("managed_fee") or {}).get("payments", []):
            if p.get("order_id") != order_id:
                continue
            decision = nowpay.evaluate({"status": p["status"], "price_amount": p["amount"]}, data)
            result = decision.action
            if decision.action in {"update", "mismatch"}:
                p["status"] = decision.status
                if decision.note:
                    p["note"] = decision.note
            elif decision.action == "grant":
                now = int(time.time())
                start = max(now, paid_until(doc, now) or 0)
                p.update(status="finished", completed_at=now, period_start=start, period_end=start + PERIOD_SECONDS)
                result = "granted"
            break
    if result in {"granted", "mismatch"}:
        from .managed_member import notify_owners
        who = f"{managed.member_no(str(owner['id']))} ({str(owner.get('display_name') or '')[:40]})"
        if result == "granted":
            await notify_owners(request, "Kais Yönetsin ücreti ödendi", f"{who} aylık hizmet ücretini ödedi; 30 günlük dönem başladı.")
        else:
            await notify_owners(request, "Kais Yönetsin ödemesi uyuşmuyor", f"{who} için gelen ödeme tutarı beklenenle uyuşmadı; dönem verilmedi. Ödeme kaydını NOWPayments panelinden kontrol et.")
    if result == "granted":
        from .managed_member import notify_member
        await notify_member(request, str(owner["id"]), "Kais Yönetsin ücretin alındı", "Aylık hizmet ücretin alındı. Teşekkürler; bir sonraki dönem için süre bitmeden yeniden ödeyebilirsin.")
    logger.info("MANAGED_FEE ipn result=%s status=%s", result, str(data.get("payment_status"))[:20])
    return result
