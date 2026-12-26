"""Kais Yönetsin: üyenin kendi belirlediği hedef ve limitler.

Bu modül YALNIZ üyenin şartlarını kaydeder ve okur. Emir açmaz, mevcut risk kapılarına, botlara veya Binance'e dokunmaz.
Ekibin üye adına işlem açması ayrı, henüz kapalı bir aşamadır (`status` bu yüzden "draft" kalır).
"""
from __future__ import annotations

import math
import time
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field, field_validator

from . import account_store as store
from . import v22_commercial as auth

router = APIRouter(prefix="/api/v22/managed", tags=["Kais Yönetsin"])

MAX_AMOUNT = 1_000_000.0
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


def view(doc: dict) -> dict:
    return {**DEFAULTS, **(doc.get("managed") or {})}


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
        merged["status"] = "draft"
        merged["updated_at"] = int(time.time())
        check_consistency(merged)
        doc["managed"] = merged
        result = view(doc)
    return result
