"""KAIS tutan üyeye abonelik indirimi: cüzdan imzayla doğrulanır, bakiye ödeme anında okunur.

Siteye yalnız imza gelir; kurtarma kelimesi ya da özel anahtar istenmez. Bir cüzdan tek hesaba bağlanır.
İndirimli tutar için veritabanı güncellemesi (20261226_001_kais_discount.sql) uygulanmadıysa indirim kapalı kalır.
"""
from __future__ import annotations

import base64
import json
import logging
import time
from decimal import ROUND_HALF_UP, Decimal

import httpx
from cryptography.exceptions import InvalidSignature
from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PublicKey
from fastapi import APIRouter, HTTPException, Request, Response
from pydantic import BaseModel, ConfigDict, Field

from . import account_store as store
from . import binance_manual_payments as payments
from . import kais_mail
from .v22_commercial import authenticated_user_async

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/kais/perks", tags=["KAIS üye avantajı"])

KAIS_MINT = "8QPkvwZCZ3yhgkbK1ksRcXRnpYhNshyewnebCeGvAKmC"
MIN_KAIS = Decimal("4000000")
DISCOUNT_PCT = 10
MESSAGE_SECONDS = 600
HOLDINGS_URL = "https://api.jup.ag/ultra/v1/holdings/"
_B58 = "123456789ABCDEFGHJKLMNPQRSTUVWXYZabcdefghijkmnopqrstuvwxyz"


def discounted(amount: Decimal) -> Decimal:
    return (amount * (100 - DISCOUNT_PCT) / 100).quantize(Decimal("0.01"), rounding=ROUND_HALF_UP)


def b58decode(text: str) -> bytes:
    number = 0
    for char in text:
        index = _B58.find(char)
        if index < 0:
            raise ValueError("base58")
        number = number * 58 + index
    zeros = len(text) - len(text.lstrip("1"))
    return b"\0" * zeros + number.to_bytes((number.bit_length() + 7) // 8, "big")


def message_for(user_id: str, issued: int) -> str:
    """Cüzdanda imzalanan düz metin; hesaba ve zamana bağlıdır, para hareketi yaptırmaz."""
    return ("KaisTrade cüzdan doğrulama / wallet verification\n"
            "Bu imza para göndermez. / This signature moves no funds.\n"
            f"Account: {user_id}\nTime: {issued}")


def check_signature(address: str, message: str, signature: str) -> bool:
    try:
        key = b58decode(address)
        if len(key) != 32:
            return False
        Ed25519PublicKey.from_public_bytes(key).verify(base64.b64decode(signature, validate=True), message.encode("utf-8"))
        return True
    except (ValueError, InvalidSignature):
        return False


async def kais_balance(address: str) -> Decimal:
    try:
        async with httpx.AsyncClient(timeout=10) as client:
            response = await client.get(HOLDINGS_URL + address)
        response.raise_for_status()
        accounts = response.json()["tokens"].get(KAIS_MINT, [])
        return sum((Decimal(str(item.get("uiAmountString") or item.get("uiAmount") or 0)) for item in accounts), Decimal(0))
    except (httpx.HTTPError, ValueError, KeyError, TypeError, AttributeError, ArithmeticError) as exc:
        logger.warning("KAIS balance lookup failed type=%s", type(exc).__name__)
        raise HTTPException(503, "KAIS bakiyen şu anda okunamadı; biraz sonra tekrar dene.") from None


async def storage_ready(request: Request) -> bool:
    """Ödeme tablosu indirimli tutarı kabul ediyor mu? Etmiyorsa indirimli fatura açılmaz."""
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None:
        return False
    try:
        definition = await pool.fetchval(
            """SELECT string_agg(pg_get_constraintdef(oid), ' ') FROM pg_constraint
               WHERE conrelid = to_regclass('nowpayments_payments') AND contype = 'c'""")
    except Exception as exc:  # noqa: BLE001
        logger.warning("KAIS discount readiness check failed type=%s", type(exc).__name__)
        return False
    return str(discounted(payments.PLAN_AMOUNTS["MASTER_MODE"])) in str(definition or "")


async def linked_wallet(request: Request, user_id: str) -> str | None:
    return (await store.read(request, user_id) or {}).get("kais_wallet")


async def invoice_amount(request: Request, user_id: str, amount: Decimal) -> Decimal:
    """Fatura tutarı: cüzdanı doğrulanmış ve yeterli KAIS tutan üyeye indirimli, diğerlerine tam."""
    wallet = await linked_wallet(request, user_id)
    if not wallet or not await storage_ready(request):
        return amount
    return discounted(amount) if await kais_balance(wallet) >= MIN_KAIS else amount


async def _wallet_taken(request: Request, user_id: str, address: str) -> bool:
    db = store.active_connection(request, user_id)
    if db is not None:
        await db.execute("SELECT pg_advisory_xact_lock(hashtext($1))", "kais-wallet:" + address)
        return bool(await db.fetchval(
            "SELECT EXISTS (SELECT 1 FROM commercial_account_settings WHERE payload->>'kais_wallet' = $1 AND user_id <> $2)",
            address, user_id))
    local = store.active_local_connection(request, user_id)
    rows = local.execute("SELECT payload FROM commercial_account_settings WHERE user_id <> ?", (user_id,)).fetchall()
    return any(json.loads(row[0]).get("kais_wallet") == address for row in rows)


async def status_view(request: Request, user: dict, wallet: str | None) -> dict:
    balance = await kais_balance(wallet) if wallet else None
    eligible = balance is not None and balance >= MIN_KAIS
    ready = await storage_ready(request)
    if eligible and ready:
        await kais_mail.send_certificate(request, user, wallet, balance, DISCOUNT_PCT)
    sent = bool((await store.read(request, user["id"]) or {}).get("kais_certificate_sent"))
    return {
        "min_kais": int(MIN_KAIS), "discount_pct": DISCOUNT_PCT, "wallet": wallet,
        "balance": None if balance is None else float(balance), "eligible": eligible, "ready": ready,
        "certificate_sent": sent,
        "plans": {code: str(discounted(amount) if eligible and ready else amount)
                  for code, amount in payments.PLAN_AMOUNTS.items()},
    }


class Link(BaseModel):
    model_config = ConfigDict(extra="forbid")
    address: str = Field(min_length=32, max_length=44)
    issued: int
    signature: str = Field(max_length=128)


@router.get("")
async def status(request: Request, response: Response):
    user = await authenticated_user_async(request)
    response.headers["Cache-Control"] = "no-store"
    return await status_view(request, user, await linked_wallet(request, user["id"]))


@router.get("/message")
async def message(request: Request, response: Response):
    user = await authenticated_user_async(request)
    response.headers["Cache-Control"] = "no-store"
    issued = int(time.time())
    return {"issued": issued, "message": message_for(user["id"], issued)}


@router.post("/wallet")
async def link(body: Link, request: Request, response: Response):
    user = await authenticated_user_async(request)
    response.headers["Cache-Control"] = "no-store"
    if not 0 <= time.time() - body.issued <= MESSAGE_SECONDS:
        raise HTTPException(400, "Doğrulamanın süresi doldu; tekrar dene.")
    if not check_signature(body.address, message_for(user["id"], body.issued), body.signature):
        raise HTTPException(400, "Cüzdan imzası doğrulanamadı.")
    async with store.edit(request, user["id"]) as doc:
        if await _wallet_taken(request, user["id"], body.address):
            raise HTTPException(409, "Bu cüzdan başka bir hesaba bağlı.")
        doc["kais_wallet"] = body.address
    return await status_view(request, user, body.address)


@router.delete("/wallet")
async def unlink(request: Request, response: Response):
    user = await authenticated_user_async(request)
    response.headers["Cache-Control"] = "no-store"
    async with store.edit(request, user["id"]) as doc:
        doc.pop("kais_wallet", None)
    return await status_view(request, user, None)
