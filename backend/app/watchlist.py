"""Takip listesi (yıldızlı coinler) hesapta saklanır: telefon ve bilgisayarda aynı liste görünür.

Liste tarayıcıda da durur (hızlı açılış); bu modül yalnız eşitler. Çakışmada en yeni değişiklik kazanır: her kayıt bir `rev` (ms zaman damgası) taşır,
sunucu eski rev'li yazmayı reddetmez ama mevcut daha yeni listeyi koruyup onu geri döner (istemci kendini ona uydurur).
"""

from __future__ import annotations

import json
from typing import Any

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .morning_digest import SYMBOL
from .v22_commercial import authenticated_user_async

TABLE = "kaistrade_watchlist"
MAX_SYMBOLS = 100
_SCHEMA_DONE: set[int] = set()
router = APIRouter(prefix="/api/v22/watchlist", tags=["Watchlist"])


def clean(values: Any) -> list[str]:
    out: list[str] = []
    for value in values if isinstance(values, list) else []:
        symbol = str(value).strip().upper()
        if SYMBOL.match(symbol) and symbol not in out:
            out.append(symbol)
    return out[:MAX_SYMBOLS]


def decide(stored_rev: int, incoming_rev: int) -> bool:
    """Gelen kayıt, sunucudakinden yeni ya da eşitse yazılır."""
    return incoming_rev >= stored_rev


async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(
        f"CREATE TABLE IF NOT EXISTS {TABLE} (user_id TEXT PRIMARY KEY, symbols TEXT NOT NULL DEFAULT '[]', rev BIGINT NOT NULL DEFAULT 0, updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
    _SCHEMA_DONE.add(id(pool))


async def load(pool: Any, user_id: str) -> dict[str, Any]:
    await ensure_schema(pool)
    row = await pool.fetchrow(f"SELECT symbols, rev FROM {TABLE} WHERE user_id = $1", user_id)
    if not row:
        return {"symbols": [], "rev": 0}
    try:
        symbols = clean(json.loads(str(row["symbols"])))
    except (ValueError, TypeError):
        symbols = []
    return {"symbols": symbols, "rev": int(row["rev"])}


async def store(pool: Any, user_id: str, symbols: list[str], rev: int) -> dict[str, Any]:
    await ensure_schema(pool)
    current = await load(pool, user_id)
    if not decide(current["rev"], rev):
        return current
    await pool.execute(
        f"INSERT INTO {TABLE} (user_id, symbols, rev, updated_at) VALUES ($1, $2, $3, NOW()) "
        f"ON CONFLICT (user_id) DO UPDATE SET symbols = $2, rev = $3, updated_at = NOW() WHERE {TABLE}.rev <= $3",
        user_id, json.dumps(symbols), rev)
    return await load(pool, user_id)


class WatchlistInput(BaseModel):
    symbols: list[str] = Field(default_factory=list, max_length=300)
    rev: int = Field(ge=0, le=9_999_999_999_999)


def _pool(request: Request) -> Any:
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None:
        raise HTTPException(503, "Takip listesi şu an kullanılamıyor.")
    return pool


@router.get("")
async def get_route(request: Request) -> Any:
    user = await authenticated_user_async(request)
    return await load(_pool(request), str(user["id"]))


@router.put("")
async def put_route(payload: WatchlistInput, request: Request) -> Any:
    user = await authenticated_user_async(request)
    return await store(_pool(request), str(user["id"]), clean(payload.symbols), payload.rev)
