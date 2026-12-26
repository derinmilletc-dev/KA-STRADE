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
TERM_FIELDS = ("daily_profit_target", "stop_at_target", "daily_loss_limit", "monthly_loss_limit", "max_leverage")
DEFAULTS: dict[str, Any] = {
    "daily_profit_target": None,    # USDT: günlük hedef (yalnız üyenin kendi seçimi)
    "stop_at_target": True,         # hedefe ulaşınca o gün yeni işlem açılmasın
    "daily_loss_limit": None,       # USDT: günlük en çok kayıp
    "monthly_loss_limit": None,     # USDT: aylık en çok kayıp
    "max_leverage": 5,              # üyenin kabul ettiği en yüksek kaldıraç
    "status": "draft",              # draft = yalnız kayıt; ekip yönetimi henüz açık değil
    "updated_at": None,
}


class Terms(BaseModel):
    model_config = ConfigDict(extra="forbid")
    daily_profit_target: float | None = Field(default=None, allow_inf_nan=False)
    stop_at_target: bool | None = Field(default=None, strict=True)
    daily_loss_limit: float | None = Field(default=None, allow_inf_nan=False)
    monthly_loss_limit: float | None = Field(default=None, allow_inf_nan=False)
    max_leverage: int | None = Field(default=None, strict=True, ge=1, le=20)

    @field_validator("daily_profit_target", "daily_loss_limit", "monthly_loss_limit")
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


@router.get("/terms")
async def read_terms(request: Request):
    user = await auth.authenticated_user_async(request)
    doc = await store.read(request, user["id"]) or {}
    return view(doc)


@router.put("/terms")
async def save_terms(payload: Terms, request: Request):
    user = await auth.authenticated_user_async(request)
    fields = payload.model_dump(exclude_unset=True)
    async with store.edit(request, user["id"]) as doc:
        merged = {**view(doc), **fields}
        # Boş bırakılan (null gönderilen) alan "kaldır" anlamına gelir; durum alanı üye tarafından değiştirilemez.
        merged["updated_at"] = int(time.time())
        check_consistency(merged)
        doc["managed"] = merged
        result = view(doc)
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
        "enabled": contract_enabled(contract), "version": contract["version"], "title": contract["title"], "clauses": contract["clauses"],
        "accepted": bool(valid_acceptance(doc, terms)), "accepted_at": record.get("accepted_at") if valid_acceptance(doc, terms) else None,
        "key_ready": await live_key_ready(request),
        "terms_ready": terms.get("daily_loss_limit") is not None,
    }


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
    async with store.edit(request, user["id"]) as doc:
        terms = view(doc)
        if terms.get("daily_loss_limit") is None:
            raise HTTPException(409, "Önce günlük kayıp limitini belirle ve şartlarını kaydet.")
        doc["managed_contract"] = {
            "version": contract["version"], "accepted_at": int(time.time()), "withdrawn_at": None, "terms_hash": terms_hash(terms),
            "terms": {key: terms.get(key) for key in TERM_FIELDS}, "ip": client_ip(request),
            "user_agent": hashlib.sha256((request.headers.get("user-agent") or "").encode()).hexdigest()[:32],
        }
        return view(doc)


@router.delete("/contract/accept")
async def withdraw_contract(request: Request):
    user = await auth.authenticated_user_async(request)
    async with store.edit(request, user["id"]) as doc:
        record = doc.get("managed_contract")
        if record and not record.get("withdrawn_at"):
            record["withdrawn_at"] = int(time.time())
        return view(doc)
