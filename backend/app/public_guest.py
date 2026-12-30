"""Üye olmadan gezen ziyaretçi için salt-okunur piyasa okumaları.

Ziyaretçi üyeyle aynı piyasa verisini görür (tüm pariteler ve zaman dilimleri); hesap, emir veya üye verisine
hiç dokunulmaz. Üyeler etkilenmesin diye: sonuçlar ortak önbellekten gelir, ziyaretçi okumaları Binance'te
"guest" önceliğiyle (üyelerden daha erken durur) yapılır ve kişi başı istek sınırı vardır.
"""
from __future__ import annotations

import asyncio
import time
from collections.abc import Awaitable, Callable
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request
from fastapi.responses import JSONResponse

from .web_security import client_ip

PREFIX = "/api/public/guest/"
# İstekler Vercel üzerinden geldiği için sunucuda birçok ziyaretçi aynı IP görünür: bu kişi sınırı değil, sel freni.
# Binance'i koruyan asıl sınır ortak önbellek, yükleme bütçesi ve "guest" ağırlık tavanıdır.
IP_LIMIT_PER_MINUTE = 6000
UPSTREAM_LOADS_PER_MINUTE = 200
CACHE_ENTRIES = 400
UNIVERSE_SCAN_LIMIT = 40
MARKET_SECONDS, CANDLE_SECONDS, ANALYSIS_SECONDS = 3, 15, 30


class GuestGate:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.cache: dict[tuple, tuple[float, Any]] = {}
        self.locks: dict[tuple, asyncio.Lock] = {}
        self.hits: dict[str, int] = {}
        self.loads = 0
        self.minute = -1

    def _roll(self) -> None:
        minute = int(self.clock() // 60)
        if minute != self.minute:
            self.minute, self.loads = minute, 0
            self.hits.clear()

    def check_ip(self, ip: str) -> None:
        self._roll()
        if ip not in self.hits and len(self.hits) >= 20_000:
            raise HTTPException(429, "Çok fazla istek. Birazdan yeniden deneyin.", headers={"Retry-After": "60"})
        self.hits[ip] = self.hits.get(ip, 0) + 1
        if self.hits[ip] > IP_LIMIT_PER_MINUTE:
            raise HTTPException(429, "Çok fazla istek. Birazdan yeniden deneyin.", headers={"Retry-After": "60"})

    async def cached(self, key: tuple, ttl: float, load: Callable[[], Awaitable[Any]]) -> Any:
        """Aynı anahtar için tek yükleme. Bütçe dolduysa ya da okuma başarısızsa eldeki eski sonuç verilir."""
        hit = self.cache.get(key)
        if hit and self.clock() - hit[0] < ttl:
            return hit[1]
        async with self.locks.setdefault(key, asyncio.Lock()):
            hit = self.cache.get(key)
            if hit and self.clock() - hit[0] < ttl:
                return hit[1]
            self._roll()
            if self.loads >= UPSTREAM_LOADS_PER_MINUTE:
                if hit:
                    return hit[1]
                raise HTTPException(429, "Piyasa verisi şu an yoğun. Birazdan yeniden deneyin.", headers={"Retry-After": "30"})
            self.loads += 1
            try:
                value = await load()
            except HTTPException:
                if hit:
                    return hit[1]
                raise
            self.cache.pop(key, None)
            self.cache[key] = (self.clock(), value)
            while len(self.cache) > CACHE_ENTRIES:
                oldest = next(iter(self.cache))
                del self.cache[oldest]
                self.locks.pop(oldest, None)
            return value


def build_router(
    markets: Callable[[int, bool], Awaitable[tuple[list[dict], bool]]],
    candles: Callable[[str, str, int], Awaitable[list[dict]]],
    analyze: Callable[[list[dict]], dict],
    universe: Callable[[str, int], Awaitable[dict]],
    intervals: frozenset[str],
    scan_intervals: frozenset[str],
    calendar: Callable[[int], dict] | None = None,
    gate: GuestGate | None = None,
    signals: Callable[[], Awaitable[dict]] | None = None,
) -> APIRouter:
    router = APIRouter()
    guard = gate or GuestGate()

    async def listing(full: bool, limit: int) -> tuple[list[dict], bool]:
        return await guard.cached(("markets", full, limit), MARKET_SECONDS, lambda: markets(limit, full))

    async def checked(request: Request, symbol: str, interval: str) -> str:
        guard.check_ip(client_ip(request))
        name = symbol.upper()
        if interval not in intervals:
            raise HTTPException(400, "Desteklenmeyen zaman dilimi")
        # Listede olmayan isim Binance'e hiç sorulmaz.
        rows, _ = await listing(True, 500)
        if not any(row.get("symbol") == name for row in rows):
            raise HTTPException(404, "Parite bulunamadı.")
        return name

    @router.get(PREFIX + "markets")
    async def guest_markets(request: Request, response_all: bool = Query(False, alias="all"), limit: int = Query(500, ge=1, le=500)):
        guard.check_ip(client_ip(request))
        rows, stale = await listing(response_all, limit)
        return JSONResponse(rows, headers={"X-Market-Stale": "1" if stale else "0", "Cache-Control": "no-store"})

    @router.get(PREFIX + "klines/{symbol}")
    async def guest_klines(request: Request, symbol: str, interval: str = Query("15m", max_length=4), limit: int = Query(500, ge=10, le=1000)) -> list[dict]:
        name = await checked(request, symbol, interval)
        return await guard.cached(("klines", name, interval, limit), CANDLE_SECONDS, lambda: candles(name, interval, limit))

    @router.get(PREFIX + "analysis/{symbol}")
    async def guest_analysis(request: Request, symbol: str, interval: str = Query("15m", max_length=4)) -> dict:
        name = await checked(request, symbol, interval)

        async def load() -> dict:
            return analyze(await candles(name, interval, 500))

        return await guard.cached(("analysis", name, interval), ANALYSIS_SECONDS, load)

    @router.get(PREFIX + "analysis-universe")
    async def guest_universe(request: Request, interval: str = Query("15m", max_length=4), limit: int = Query(40, ge=1, le=100)) -> dict:
        guard.check_ip(client_ip(request))
        if interval not in scan_intervals:
            raise HTTPException(400, "Desteklenmeyen zaman dilimi")
        # Tek tarama boyu: farklı limit istemek yeni bir tarama başlatamaz.
        result = await universe(interval, UNIVERSE_SCAN_LIMIT)
        return {**result, "results": result.get("results", [])[:limit]}

    @router.get(PREFIX + "market-signals")
    async def guest_signals(request: Request) -> dict:
        """Genel taramanın coin bazlı sonucu: üyedekiyle aynı ortak liste, hesap verisi içermez."""
        guard.check_ip(client_ip(request))
        if signals is None:
            raise HTTPException(404, "Sinyal yok.")
        return await signals()

    @router.get(PREFIX + "market-calendar")
    async def guest_calendar(request: Request, days: int = Query(21, ge=1, le=60)) -> dict:
        """Herkese açık makro takvim (FOMC, enflasyon, istihdam): üyedekiyle aynı liste."""
        guard.check_ip(client_ip(request))
        if calendar is None:
            raise HTTPException(404, "Takvim yok.")
        return calendar(days)

    return router
