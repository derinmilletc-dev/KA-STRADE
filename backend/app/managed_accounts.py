"""Kais Yönetsin: üyenin kendi belirlediği hedef ve limitler.

Bu modül YALNIZ üyenin şartlarını kaydeder ve okur. Emir açmaz, mevcut risk kapılarına, botlara veya Binance'e dokunmaz.
Ekibin üye adına işlem açması ayrı, henüz kapalı bir aşamadır (`status` bu yüzden "draft" kalır).
"""
from __future__ import annotations

import hashlib
import json
import math
import os
import time
from pathlib import Path
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import account_store as store
from . import v22_commercial as auth
from .web_security import client_ip

router = APIRouter(prefix="/api/v22/managed", tags=["Kais Yönetsin"])

MAX_AMOUNT = 1_000_000.0
CONTRACT_PATH = Path(__file__).with_name("legal") / "managed-contract.json"
TERM_FIELDS = ("managed_amount", "daily_profit_target", "stop_at_target", "daily_loss_limit", "monthly_loss_limit", "max_leverage")
# Gerçekçi olmayan beklentiyi sistem yakalar: sınırlar bağlı Binance Futures bakiyesine göre hesaplanır.
MIN_BALANCE = 100.0            # bunun altında ekip yönetimi başlamaz
MIN_AMOUNT = 150.0             # üyenin ekibe vereceği en düşük tutar (şart kaydederken)
BALANCE_OVER_PCT = 20.0
FEE_PCT = 12.0   # aylık sabit ücret: emanet tutarın yüzdesi (kâr payı değil)        # Futures bakiyesi, üyenin ekibe emanet ettiği tutarın en çok %20 fazlası olabilir (100 → en çok 120)
TARGET_OK_PCT = 2.0            # günlük hedef bakiyenin en çok %2'si: makul
TARGET_MAX_PCT = 4.0           # %2-%4 arası: yüksek (ayrı onay); %4 üstü: kabul edilmez (100 USDT için günlük 4 USDT)
DAILY_LOSS_MAX_PCT = 5.0
MONTHLY_LOSS_MAX_PCT = 20.0
LEVERAGE_TIERS = ((500.0, 3), (2000.0, 5), (10000.0, 10))   # bakiye altında izin verilen en yüksek kaldıraç; üstü 20x
_BALANCE_CACHE: dict[str, tuple[float, float]] = {}
DEFAULTS: dict[str, Any] = {
    "managed_amount": None,         # USDT: ekibe emanet edilen tutar; hesabın tamamı değil
    "daily_profit_target": None,    # USDT: günlük hedef (yalnız üyenin kendi seçimi)
    "stop_at_target": True,         # hedefe ulaşınca o gün yeni işlem açılmasın
    "daily_loss_limit": None,       # USDT: günlük en çok kayıp
    "monthly_loss_limit": None,     # USDT: aylık en çok kayıp
    "max_leverage": 5,              # üyenin kabul ettiği en yüksek kaldıraç
    "high_ack_target": None,        # üyenin "yüksek bölge" uyarısını onayladığı hedef tutarı
    "status": "draft",              # draft = yalnız kayıt; ekip yönetimi henüz açık değil
    "updated_at": None,
}


class Terms(BaseModel):
    model_config = ConfigDict(extra="forbid")
    managed_amount: float | None = Field(default=None, allow_inf_nan=False)
    daily_profit_target: float | None = Field(default=None, allow_inf_nan=False)
    stop_at_target: bool | None = Field(default=None, strict=True)
    daily_loss_limit: float | None = Field(default=None, allow_inf_nan=False)
    monthly_loss_limit: float | None = Field(default=None, allow_inf_nan=False)
    max_leverage: int | None = Field(default=None, strict=True, ge=1, le=20)
    acknowledge_high_target: bool | None = Field(default=None, strict=True)

    @field_validator("managed_amount", "daily_profit_target", "daily_loss_limit", "monthly_loss_limit")
    @classmethod
    def amount(cls, value):
        if value is None:
            return value
        if not math.isfinite(value) or value <= 0 or value > MAX_AMOUNT:
            raise ValueError("Tutar 0'dan büyük ve makul olmalı")
        return round(value, 2)


def load_contract() -> dict:
    return json.loads(CONTRACT_PATH.read_text(encoding="utf-8"))


def contract_enabled(contract: dict | None = None) -> bool:
    """İki kapı: bayrak açık olmalı VE metin avukat onaylı (draft=false) olmalı."""
    contract = contract or load_contract()
    return os.getenv("KAISTRADE_MANAGED_CONTRACT_ENABLED", "").strip().lower() in {"1", "true", "yes", "on"} and contract.get("draft") is False


def terms_hash(terms: dict) -> str:
    return hashlib.sha256(json.dumps({key: terms.get(key) for key in TERM_FIELDS}, sort_keys=True).encode()).hexdigest()


def valid_acceptance(doc: dict, terms: dict) -> dict | None:
    """Onay yalnız aynı sözleşme sürümü, aynı şartlar ve geri çekilmemişse geçerlidir."""
    record = doc.get("managed_contract") or {}
    if not record.get("accepted_at") or record.get("withdrawn_at") or record.get("version") != load_contract().get("version"):
        return None
    return record if record.get("terms_hash") == terms_hash(terms) else None


def view(doc: dict) -> dict:
    terms = {**DEFAULTS, **(doc.get("managed") or {})}
    terms["status"] = "ready" if valid_acceptance(doc, terms) else "draft"   # "ready" = sözleşme onaylı; ekip yönetimi yine ayrıca açılır
    return terms


def check_consistency(terms: dict) -> None:
    daily, monthly = terms.get("daily_loss_limit"), terms.get("monthly_loss_limit")
    if daily and monthly and monthly < daily:
        raise HTTPException(422, "Aylık kayıp limiti günlük kayıp limitinden küçük olamaz.")


def member_no(user_id: str) -> str:
    """Herkese açık üye numarası (şifre değil, yalnız kimlik): kullanıcı kimliğinden türetilir, ayrıca saklanmaz."""
    return "KT-" + hashlib.sha256(("kt-member:" + str(user_id)).encode()).hexdigest()[:8].upper()


def leverage_cap(balance: float) -> int:
    for limit, cap in LEVERAGE_TIERS:
        if balance < limit:
            return cap
    return 20


def monthly_fee(managed_amount: float) -> float:
    """Aylık sabit ücret (USDT): emanet edilen tutarın FEE_PCT yüzdesi; sonuçtan bağımsızdır."""
    return round(float(managed_amount) * FEE_PCT / 100, 2)


def rules_view(balance: float | None, managed_amount: float | None = None) -> dict:
    """Arayüz için: tavanlar (USDT). Oranlar, ekibe emanet edilen tutara (yoksa bakiyeye); bakiye daha azsa bakiyeye göre hesaplanır."""
    if balance is None:
        return {"balance": None, "min_balance": MIN_BALANCE}
    base = min(balance, managed_amount) if managed_amount else balance
    out = {
        "balance": round(balance, 2), "min_balance": MIN_BALANCE, "below_min": balance < MIN_BALANCE, "base": round(base, 2),
        "target_ok_max": round(base * TARGET_OK_PCT / 100, 2), "target_max": round(base * TARGET_MAX_PCT / 100, 2),
        "daily_loss_max": round(base * DAILY_LOSS_MAX_PCT / 100, 2), "monthly_loss_max": round(base * MONTHLY_LOSS_MAX_PCT / 100, 2),
        "leverage_max": leverage_cap(base),
    }
    if managed_amount:
        out["managed_amount"] = round(managed_amount, 2)
        out["balance_max"] = round(managed_amount * (1 + BALANCE_OVER_PCT / 100), 2)
        out["balance_over"] = balance > out["balance_max"]
        out["monthly_fee"] = monthly_fee(managed_amount)
    return out


def assess(terms: dict, balance: float | None) -> dict:
    """Şartları bakiyeye ve emanet edilen tutara göre değerlendirir. errors: kabul edilmez; needs_ack: yüksek bölge, ayrı onay gerekir."""
    errors: list[str] = []
    needs_ack = False
    if balance is None:
        return {"errors": errors, "needs_ack": False, "known": False}
    managed_amount = terms.get("managed_amount")
    caps = rules_view(balance, managed_amount)
    if managed_amount is not None and managed_amount < MIN_BALANCE:
        errors.append(f"Ekibe emanet edeceğin tutar en az {money_text(MIN_BALANCE)} USDT olmalı.")
    if managed_amount and caps.get("balance_over"):
        errors.append(f"Futures hesabında {money_text(balance)} USDT var ama ekibe {money_text(managed_amount)} USDT emanet ediyorsun. Kayıp anlarında fazladan para gitmesin diye hesapta en çok {money_text(caps['balance_max'])} USDT (%{BALANCE_OVER_PCT:g} fazlası) olmalı. Fazlasını başka cüzdana aktar ya da emanet tutarını yükselt.")
    target, daily, monthly, leverage = (terms.get(key) for key in ("daily_profit_target", "daily_loss_limit", "monthly_loss_limit", "max_leverage"))
    base = money_text(caps["base"])
    if target is not None:
        if target > caps["target_max"]:
            errors.append(f"Günlük hedef gerçekçi değil. {base} USDT üzerinden günlük hedef en çok {money_text(caps['target_max'])} USDT olabilir.")
        elif target > caps["target_ok_max"]:
            needs_ack = True
    if daily is not None and daily > caps["daily_loss_max"]:
        errors.append(f"Günlük kayıp limiti en çok {money_text(caps['daily_loss_max'])} USDT olabilir (%{DAILY_LOSS_MAX_PCT:g}).")
    if monthly is not None and monthly > caps["monthly_loss_max"]:
        errors.append(f"Aylık kayıp limiti en çok {money_text(caps['monthly_loss_max'])} USDT olabilir (%{MONTHLY_LOSS_MAX_PCT:g}).")
    if leverage is not None and leverage > caps["leverage_max"]:
        errors.append(f"Bu tutarda en yüksek kaldıraç {caps['leverage_max']}x olabilir.")
    return {"errors": errors, "needs_ack": needs_ack, "known": True}


def money_text(value: float) -> str:
    return f"{value:,.2f}".rstrip("0").rstrip(".")


async def live_balance(request: Request, user_id: str) -> float | None:
    """Bağlı canlı Binance Futures hesabının güncel bakiyesi; bağlı değilse veya okunamazsa None."""
    cached = _BALANCE_CACHE.get(user_id)
    if cached and time.monotonic() - cached[0] < 30:
        return cached[1]
    try:
        from . import exchange_connections as exchange
        await exchange.ensure_exchange_vault(request.app)
        await exchange.ensure_session_cache(request)
        key, secret = exchange.session_credentials(request, "LIVE")
        if not key or not secret:
            return None
        info = await exchange._verify_request_credentials(request, "LIVE", key, secret)
        value = float(info.get("wallet_balance"))
        if not math.isfinite(value) or value < 0:
            return None
        _BALANCE_CACHE[user_id] = (time.monotonic(), value)
        return value
    except Exception:
        return None


ARCHIVE_LIMIT = 200


def archive_acceptance(doc: dict, contract: dict, record: dict) -> dict:
    """Onaylanan sözleşmenin değişmez kopyası: metnin kendisi, sürüm, şartlar ve özet (SHA-256). Üye onayı geri çekse de silinmez."""
    snapshot = {key: contract.get(key) for key in ("version", "title", "intro", "summary", "clauses")}
    digest = hashlib.sha256(json.dumps(snapshot, ensure_ascii=False, sort_keys=True).encode()).hexdigest()
    archive = doc.setdefault("managed_contract_archive", [])
    entry = {"n": (archive[-1]["n"] + 1) if archive else 1, "version": contract["version"], "accepted_at": record["accepted_at"], "withdrawn_at": None,
             "terms": dict(record["terms"]), "balance_at_accept": record.get("balance_at_accept"), "contract_sha256": digest,
             "ip": record.get("ip"), "user_agent": record.get("user_agent"), "contract": snapshot}
    archive.append(entry)
    del archive[:-ARCHIVE_LIMIT]
    return entry


@router.get("/access-log")
async def read_access_log(request: Request):
    """Üyenin kendi hesabına ekibin ne zaman eriştiğini görmesi için."""
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, user["id"]) or {}
    return {"entries": [{"at": row.get("at"), "by": row.get("by"), "action": row.get("action"), "detail": row.get("detail")} for row in (doc.get("managed_log") or [])[:20]]}


@router.get("/rules")
async def read_rules(request: Request):
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, user["id"]) or {}
    return rules_view(await live_balance(request, user["id"]), view(doc).get("managed_amount"))


@router.get("/terms")
async def read_terms(request: Request):
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, user["id"]) or {}
    return {**view(doc), "member_no": member_no(user["id"])}


@router.put("/terms")
async def save_terms(payload: Terms, request: Request):
    user = await auth.authenticated_user_async(request)
    fields = payload.model_dump(exclude_unset=True)
    acknowledge = bool(fields.pop("acknowledge_high_target", False))
    chosen = fields.get("managed_amount")
    if chosen is not None and chosen < MIN_AMOUNT:
        raise HTTPException(422, f"Ekibe vereceğin tutar en az {money_text(MIN_AMOUNT)} USDT olmalı.")
    balance = await live_balance(request, user["id"])
    async with store.edit(request, user["id"]) as doc:
        merged = {**view(doc), **fields}
        if balance is not None and "max_leverage" not in fields:
            lev_cap = rules_view(balance, merged.get("managed_amount"))["leverage_max"]
            if merged.get("max_leverage", 0) > lev_cap:
                merged["max_leverage"] = lev_cap     # üye dokunmadıysa varsayılan kaldıraç bakiyeye göre düşürülür
        verdict = assess(merged, balance)
        if verdict["errors"]:
            raise HTTPException(422, " ".join(verdict["errors"]))
        if verdict["needs_ack"]:
            if acknowledge:
                merged["high_ack_target"] = merged.get("daily_profit_target")
            elif merged.get("high_ack_target") != merged.get("daily_profit_target"):
                raise HTTPException(409, "Bu hedef yüksek bölgede: zarar etme riskin belirgin artar. Devam etmek için aşağıdaki onay kutusunu işaretle.")
        elif verdict["known"]:
            merged["high_ack_target"] = None
        # Boş bırakılan (null gönderilen) alan "kaldır" anlamına gelir; durum alanı üye tarafından değiştirilemez.
        merged["updated_at"] = int(time.time())
        check_consistency(merged)
        doc["managed"] = merged
        result = {**view(doc), "member_no": member_no(user["id"])}
    return result


async def live_key_ready(request: Request) -> bool:
    """LIVE Binance anahtarı bağlı ve para çekme izninin kapalı olduğu imzalı kontrolle doğrulanmış mı (mevcut bağlantı kasası)."""
    try:
        from . import exchange_connections as exchange
        await exchange.ensure_exchange_vault(request.app)
        await exchange.ensure_session_cache(request)
        live = exchange.session_public_status(request.app, request)["connections"]["LIVE"]
        return bool(live.get("active") and live.get("last_test_ok"))
    except Exception:
        return False


class Accept(BaseModel):
    model_config = ConfigDict(extra="forbid")
    version: str = Field(min_length=1, max_length=60)
    understands_loss: bool = Field(strict=True)
    confirm: bool = Field(strict=True)


@router.get("/contract")
async def read_contract(request: Request):
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, user["id"]) or {}
    contract = load_contract()
    terms = view(doc)
    record = doc.get("managed_contract") or {}
    return {
        "enabled": contract_enabled(contract), "version": contract["version"], "title": contract["title"], "clauses": contract["clauses"], "intro": contract.get("intro"), "summary": contract.get("summary") or [],
        "accepted": bool(valid_acceptance(doc, terms)), "accepted_at": record.get("accepted_at") if valid_acceptance(doc, terms) else None,
        "key_ready": await live_key_ready(request),
        "terms_ready": terms.get("daily_loss_limit") is not None and terms.get("managed_amount") is not None,
    }


async def _tell_owners(request: Request, user: dict, title: str, text: str) -> None:
    from .managed_member import notify_owners
    await notify_owners(request, title, text)


@router.post("/contract/accept")
async def accept_contract(payload: Accept, request: Request):
    user = await auth.authenticated_user_async(request)
    contract = load_contract()
    if not contract_enabled(contract):
        raise HTTPException(403, "Sözleşme onayı henüz açılmadı.")
    if payload.version != contract["version"]:
        raise HTTPException(409, "Sözleşme güncellendi. Sayfayı yenileyip yeni metni oku.")
    if not (payload.confirm and payload.understands_loss):
        raise HTTPException(422, "Sözleşmeyi ve zarar riskini onaylamalısın.")
    if not await live_key_ready(request):
        raise HTTPException(409, "Önce Binance anahtarını bağla; para çekme izni kapalı olarak doğrulanmalı.")
    balance = await live_balance(request, user["id"])
    if balance is None:
        raise HTTPException(409, "Bakiyen okunamadı; bağlantını kontrol edip tekrar dene.")
    if balance < MIN_BALANCE:
        raise HTTPException(409, f"Ekip yönetimi için Futures hesabında en az {money_text(MIN_BALANCE)} USDT olmalı (şu an {money_text(balance)} USDT).")
    async with store.edit(request, user["id"]) as doc:
        terms = view(doc)
        if terms.get("managed_amount") is None:
            raise HTTPException(409, "Önce ekibe emanet edeceğin tutarı belirle ve şartlarını kaydet.")
        if terms.get("daily_loss_limit") is None:
            raise HTTPException(409, "Önce günlük kayıp limitini belirle ve şartlarını kaydet.")
        verdict = assess(terms, balance)
        if verdict["errors"]:
            raise HTTPException(422, " ".join(verdict["errors"]))
        if verdict["needs_ack"] and terms.get("high_ack_target") != terms.get("daily_profit_target"):
            raise HTTPException(409, "Yüksek bölgedeki hedefini onaylaman gerekiyor; şartlarını kaydederken onay kutusunu işaretle.")
        doc["managed_contract"] = {
            "version": contract["version"], "accepted_at": int(time.time()), "withdrawn_at": None, "terms_hash": terms_hash(terms),
            "terms": {key: terms.get(key) for key in TERM_FIELDS}, "balance_at_accept": round(balance, 2), "high_ack": bool(verdict["needs_ack"]), "ip": client_ip(request),
            "user_agent": hashlib.sha256((request.headers.get("user-agent") or "").encode()).hexdigest()[:32],
        }
        archive_acceptance(doc, contract, doc["managed_contract"])
        result, amount = view(doc), terms.get("managed_amount")
    await _tell_owners(request, user, "Yeni Kais Yönetsin sözleşmesi", f"{member_no(user['id'])} ({str(user.get('display_name') or '')[:40]}) sözleşmeyi onayladı. Emanet tutarı: {money_text(amount)} USDT, Futures bakiyesi: {money_text(balance)} USDT.")
    return result


@router.delete("/contract/accept")
async def withdraw_contract(request: Request):
    user = await auth.authenticated_user_async(request)
    async with store.edit(request, user["id"]) as doc:
        record = doc.get("managed_contract")
        withdrawn = False
        if record and not record.get("withdrawn_at"):
            record["withdrawn_at"] = int(time.time())
            withdrawn = True
            for entry in reversed(doc.get("managed_contract_archive") or []):
                if entry.get("accepted_at") == record.get("accepted_at") and not entry.get("withdrawn_at"):
                    entry["withdrawn_at"] = record["withdrawn_at"]
                    break
        result = view(doc)
    if withdrawn:
        await _tell_owners(request, user, "Kais Yönetsin onayı geri çekildi", f"{member_no(user['id'])} ({str(user.get('display_name') or '')[:40]}) sözleşme onayını geri çekti; ekip bu üyenin hesabında artık işlem açamaz.")
    return result
