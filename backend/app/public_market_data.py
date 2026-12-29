"""Shared, bounded public Binance reads. Never accepts signed requests."""
from __future__ import annotations

import asyncio
import logging
import math
import time
from collections import Counter, OrderedDict
from collections.abc import Awaitable, Callable
from contextlib import asynccontextmanager
from typing import Any

import httpx

from .binance_rate_limit import BINANCE_GLOBAL_BAN, retry_after_seconds
from .binance_ticker_stream import TICKER_STREAM

logger = logging.getLogger(__name__)
ORIGINAL_SYMBOLS = ("BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT", "ADAUSDT", "AVAXUSDT")
ORIGINAL_INTERVALS = ("15m", "1h", "4h")
ORIGINAL_REQUEST_INTERVAL_SECONDS = 0.52
PUBLIC_EGRESS_ROUTE = "render_direct"
PUBLIC_PATHS = frozenset({
    "/fapi/v1/ping", "/fapi/v1/time", "/fapi/v1/exchangeInfo",
    "/fapi/v1/ticker/price", "/fapi/v1/ticker/bookTicker",
    "/fapi/v1/ticker/24hr", "/fapi/v1/klines",
    "/api/v3/depth", "/api/v3/ticker/price",
    # Yorum motoru (yalnız okuma): fonlama oranı, açık pozisyon geçmişi, alıcı/satıcı hacmi. Kendi önbelleği var (60 sn).
    "/fapi/v1/premiumIndex", "/futures/data/openInterestHist", "/futures/data/takerlongshortRatio", "/fapi/v1/depth",
})


# Korumalı yol: Render'ın paylaşımlı IP'si Binance'ten engel/bekleme yediğinde canlı strateji (yalnız source="original_live")
# küçük bir bütçeyle hesap isteklerinin sabit IP'sinden (QuotaGuard) okur. Böylece başka uygulamaların doldurduğu paylaşımlı IP,
# canlı taramayı saatlerce durdurmaz. Kurallar:
# - Ağır istekler (sembolsüz 24 saatlik ticker, ağırlık 40) bu yoldan hiç gitmez; evren önbellekten gelir.
# - Dakikada en fazla FALLBACK_WEIGHT_PER_MINUTE ağırlık; hesap/emir trafiğine (aynı IP) bol pay kalır.
# - Bu yoldan 418/429 gelirse küresel engel KAYDEDİLMEZ (hesap trafiğini durdurmasın); yalnız bu yol bir süre kapanır.
FALLBACK_SOURCES = frozenset({"original_live"})
FALLBACK_WEIGHT_PER_MINUTE = 900
FALLBACK_MIN_PAUSE_SECONDS = 60


class ProtectedLane:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.fetch: Callable[[str, dict[str, Any]], Awaitable[httpx.Response]] | None = None
        self.paused_until = 0.0
        self.window: list[tuple[float, int]] = []
        self.lock = asyncio.Lock()
        self.counts: Counter[str] = Counter()

    def configure(self, fetch: Callable[[str, dict[str, Any]], Awaitable[httpx.Response]] | None) -> None:
        self.fetch = fetch

    def _used(self) -> int:
        cutoff = self.clock() - 60
        self.window = [item for item in self.window if item[0] > cutoff]
        return sum(weight for _, weight in self.window)

    def allows(self, source: str, path: str, values: dict[str, Any]) -> bool:
        if self.fetch is None or source not in FALLBACK_SOURCES or self.paused_until > self.clock():
            return False
        if path == "/fapi/v1/ticker/24hr" and not values.get("symbol"):
            return False
        return self._used() + PublicMarketData.estimated_request_weight(path, values) <= FALLBACK_WEIGHT_PER_MINUTE

    def available(self) -> bool:
        """Canlı strateji, paylaşımlı IP engelliyken bu yolla taramaya devam edebilir mi."""
        if self.fetch is None or self.paused_until > self.clock():
            return False
        # Hesap yolunun (QuotaGuard) kendisine konmuş bir engel varsa bu yol da kapalıdır.
        return not BINANCE_GLOBAL_BAN.applies_to("quotaguard")

    async def get(self, path: str, values: dict[str, Any]) -> httpx.Response:
        assert self.fetch is not None
        async with self.lock:
            self.window.append((self.clock(), PublicMarketData.estimated_request_weight(path, values)))
            self.counts[f"protected:GET:{path}"] += 1
            response = await self.fetch(path, values)
        if response.status_code in {418, 429}:
            delay = max(FALLBACK_MIN_PAUSE_SECONDS, retry_after_seconds(response) or 0)
            self.paused_until = self.clock() + delay
            logger.warning("PUBLIC_MARKET_PROTECTED_LANE_LIMITED path=%s status=%s pause_seconds=%s", path, response.status_code, delay)
        return response


PROTECTED_LANE = ProtectedLane()


def protected_lane_available() -> bool:
    return PROTECTED_LANE.available()


# Arka plan analizi bu ağırlıkta durur; kalan pay (2400 - 1600) emirlere, hesaba ve grafiklere kalır.
ANALYSIS_WEIGHT_CEILING = 1600
# Ziyaretçi (üyesiz) okumaları daha erken durur; üyelerin analizi ve emirleri öncelikli kalır.
GUEST_WEIGHT_CEILING = 1100


class PublicMarketData:
    def __init__(self, clock: Callable[[], float] = time.monotonic):
        self.clock = clock
        self.cache: OrderedDict[tuple, tuple[float, httpx.Response]] = OrderedDict()
        self.inflight: dict[tuple, asyncio.Task] = {}
        self.condition = asyncio.Condition()
        self.original_request_pacer = asyncio.Lock()
        self.next_original_request_at = 0.0
        self.waiters: list[tuple[int, int]] = []
        self.sequence = 0
        self.active = 0
        self.retry_at = 0.0
        self._cooldown_warned = False
        self.last_rejection = 429
        self.original_symbols = set(ORIGINAL_SYMBOLS)
        self.counts: Counter[str] = Counter()
        self.source_counts: Counter[str] = Counter()
        self.source_weights: Counter[str] = Counter()
        self.metrics_at = clock()
        self.used_weight_1m: int | None = None
        self.weight_minute = -1

    def set_original_symbols(self, symbols: list[str]) -> None:
        if (
            not isinstance(symbols, list)
            or len(symbols) > 100
            or any(not isinstance(symbol, str) or not symbol.isascii() or not symbol.isalnum()
                   or not symbol.isupper() or not symbol.endswith("USDT") for symbol in symbols)
            or len(set(symbols)) != len(symbols)
        ):
            raise ValueError("Invalid Original V2 market symbols")
        self.original_symbols = set(symbols)

    @asynccontextmanager
    async def slot(self, priority: bool):
        async with self.condition:
            self.sequence += 1
            ticket = (0 if priority else 1, self.sequence)
            self.waiters.append(ticket)
            try:
                await self.condition.wait_for(lambda: self.active < 2 and ticket == min(self.waiters))
            finally:
                self.waiters.remove(ticket)
                self.condition.notify_all()
            self.active += 1
        try:
            yield
        finally:
            async with self.condition:
                self.active -= 1
                self.condition.notify_all()

    def cooling_down(self) -> bool:
        """Yerel piyasa verisi beklemesi (429/ağ sonrası) sürüyor mu."""
        return self.retry_at > self.clock()

    def blocked(self, path: str) -> httpx.Response | None:
        # Herkese açık piyasa verisi her zaman Render'dan doğrudan çıkar; yalnız bu çıkışa konan engel onu durdurur.
        global_block = BINANCE_GLOBAL_BAN.synthetic_response(path, PUBLIC_EGRESS_ROUTE)
        if global_block is not None:
            self.counts["global_ban_hits"] += 1
            return global_block
        if path == "/fapi/v1/time":
            # Clock sync (weight 1) gates every signed account read. A local
            # market-data cooldown caused by scanner klines must not block it,
            # otherwise account verification fails as a fake "account rate limit".
            # A real Binance ban (global ban above) still blocks it.
            return None
        remaining = math.ceil(self.retry_at - self.clock())
        if remaining <= 0:
            return None
        self.counts["backoff_hits"] += 1
        if not self._cooldown_warned:
            self._cooldown_warned = True
            logger.warning(
                "PUBLIC_MARKET_COOLDOWN_ACTIVE path=%s remaining_seconds=%s last_rejection=%s",
                path, remaining, self.last_rejection,
            )
        return httpx.Response(
            self.last_rejection, headers={"Retry-After": str(remaining)},
            json={"code": -1003, "msg": "Binance public market-data cooldown active."},
            request=httpx.Request("GET", f"https://fapi.binance.com{path}"),
        )

    def observe(self, path: str, response: httpx.Response, *, source: str = "other") -> None:
        self.counts[f"upstream:{path}:{response.status_code}"] += 1
        weight = response.headers.get("X-MBX-USED-WEIGHT-1M", "")
        if weight.isdigit():
            self.used_weight_1m = int(weight)
            self.weight_minute = int(time.time() // 60)  # Binance sayacı takvim dakikasında sıfırlar
        if response.status_code in {418, 429}:
            delay = retry_after_seconds(response) or 30
            self.retry_at = max(self.retry_at, self.clock() + delay)
            self.last_rejection = response.status_code
            self._cooldown_warned = False
            logger.warning(
                "PUBLIC_MARKET_RATE_LIMITED path=%s status=%s retry_after_seconds=%s used_weight_1m=%s source=%s",
                path, response.status_code, delay, self.used_weight_1m, source,
            )
            if source != "other":
                BINANCE_GLOBAL_BAN.record(
                    response,
                    source=source,
                    egress_route="render_direct",
                )
        self.report_metrics()

    def report_metrics(self) -> None:
        if self.clock() - self.metrics_at >= 60:
            logger.info("PUBLIC_MARKET_METRICS transport=direct window_seconds=%.1f used_weight_1m=%s cooldown_seconds=%s counts=%s sources=%s estimated_weights=%s",
                        self.clock() - self.metrics_at, self.used_weight_1m,
                        max(0, math.ceil(self.retry_at - self.clock())), dict(self.counts),
                        dict(self.source_counts), dict(self.source_weights))
            self.counts.clear()
            self.source_counts.clear()
            self.source_weights.clear()
            self.metrics_at = self.clock()

    @staticmethod
    def estimated_request_weight(path: str, values: dict[str, Any]) -> int:
        if path == "/fapi/v1/klines":
            limit = int(values.get("limit", 500))
            if limit < 100:
                return 1
            if limit < 500:
                return 2
            if limit <= 1000:
                return 5
            return 10
        if path == "/fapi/v1/ticker/24hr":
            return 1 if values.get("symbol") else 40
        if path in {"/fapi/v1/ticker/price", "/fapi/v1/ticker/bookTicker"}:
            return 1 if values.get("symbol") else 2
        return 1

    async def get(
        self, path: str, params: dict[str, Any] | None,
        fetch: Callable[[str, dict[str, Any]], Awaitable[httpx.Response]],
        *,
        source: str = "public_api",
    ) -> httpx.Response:
        if path not in PUBLIC_PATHS or any(key in (params or {}) for key in ("signature", "timestamp", "recvWindow")):
            raise ValueError("Market-data transport only accepts public read-only endpoints.")
        values = dict(params or {})
        if path == "/fapi/v1/ticker/24hr" and not values.get("symbol"):
            # Sembolsüz toplu 24 saatlik ticker 40 ağırlıktır; sağlıklı WebSocket akışı varsa ağırlık harcamadan oradan döner.
            TICKER_STREAM.ensure_started()
            streamed = TICKER_STREAM.snapshot()
            if streamed is not None:
                self.counts["ticker_stream_hits"] += 1
                return httpx.Response(200, json=streamed, request=httpx.Request("GET", "https://fapi.binance.com/fapi/v1/ticker/24hr"))
        limit = None
        if path == "/fapi/v1/klines":
            limit = int(values.get("limit", 500))
            cache_floor = 260 if source in {"analysis", "guest", "original_live", "original_warmer"} else 500
            values["limit"] = max(cache_floor, limit)
            values["symbol"] = str(values.get("symbol", "")).upper()
        key = (path, tuple(sorted(values.items())))
        cached = self.cache.get(key)
        if cached and cached[0] > self.clock():
            self.cache.move_to_end(key)
            self.counts["cache_hits"] += 1
            response = cached[1]
        else:
            lane_ok = PROTECTED_LANE.allows(source, path, values) and PROTECTED_LANE.available()
            if lane_ok and path != "/fapi/v1/time":
                # Canlı strateji birincil olarak sabit IP'li yoldan okur: Render'ın paylaşımlı IP'sinde başka
                # uygulamaların harcadığı ağırlık (ve oradaki ban) canlı taramayı hiç etkilemez.
                response = await self._protected(key, path, values, source)
                if response.status_code not in {418, 429}:
                    return self._trim(response, values, limit)
            blocked = self.blocked(path)
            if blocked is not None:
                if not lane_ok:
                    return blocked
                response = await self._protected(key, path, values, source)
                return self._trim(response, values, limit)
            task = self.inflight.get(key)
            if task is None:
                task = asyncio.create_task(self._fetch(key, path, values, fetch, source))
                self.inflight[key] = task
                task.add_done_callback(lambda done: done.exception() if not done.cancelled() else None)
            else:
                self.counts["shared_waiters"] += 1
            response = await asyncio.shield(task)
        return self._trim(response, values, limit)

    def _trim(self, response: httpx.Response, values: dict[str, Any], limit: int | None) -> httpx.Response:
        if limit is not None and response.is_success:
            rows = response.json()
            if isinstance(rows, list):
                # Historical pages retain the oldest requested rows; live reads
                # retain the newest rows, including Binance's open candle.
                rows = rows[:limit] if "startTime" in values else rows[-limit:]
                headers = {name: value for name, value in response.headers.items() if name not in {"content-length", "content-encoding"}}
                return httpx.Response(response.status_code, json=rows, headers=headers, request=response.request)
        return response

    async def _protected(self, key, path, values, source: str) -> httpx.Response:
        self.counts["protected_lane"] += 1
        frame = values.get("interval", "bulk") if path.endswith("klines") else "bulk"
        self.source_counts[f"{source}:protected:GET:{path}:{frame}"] += 1
        response = await PROTECTED_LANE.get(path, values)
        if response.is_success:
            self._store(key, path, values, response, time.time())
        return response

    def _store(self, key, path, values, response: httpx.Response, request_started_at: float) -> None:
        ttl = 600 if path.endswith("exchangeInfo") else 60 if path.endswith("klines") else 30 if path.endswith("24hr") else 0 if path.endswith("time") else 1
        if path.endswith("klines") and "endTime" not in values and "startTime" not in values:
            seconds = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}.get(values.get("interval"))
            if seconds:
                next_close = (math.floor(request_started_at / seconds) + 1) * seconds
                ttl = max(0.0, next_close - time.time())
        if ttl > 0:
            self.cache[key] = (self.clock() + ttl, response)
            self.cache.move_to_end(key)
        while len(self.cache) > 2048:
            self.cache.popitem(last=False)

    async def _dispatch(self, key, path, values, fetch, source: str) -> httpx.Response:
        blocked = self.blocked(path)
        if blocked is not None:
            return blocked
        now = time.time()
        ceiling = {"analysis": ANALYSIS_WEIGHT_CEILING, "guest": GUEST_WEIGHT_CEILING}.get(source)
        if (ceiling is not None and path != "/fapi/v1/time" and self.weight_minute == int(now // 60)
                and (self.used_weight_1m or 0) >= ceiling):
            self.counts[f"{source}_ceiling_hits"] += 1
            return httpx.Response(
                429, headers={"Retry-After": str(60 - int(now % 60))},
                json={"code": -1003, "msg": "Binance public market-data cooldown active."},
                request=httpx.Request("GET", f"https://fapi.binance.com{path}"),
            )
        frame = values.get("interval", "bulk") if path.endswith("klines") else "bulk"
        source_key = f"{source}:GET:{path}:{frame}"
        self.source_counts[source_key] += 1
        self.source_weights[source_key] += self.estimated_request_weight(path, values)
        request_started_at = time.time()
        response = await fetch(path, values)
        self.observe(path, response, source=source)
        if response.is_success:
            ttl = 600 if path.endswith("exchangeInfo") else 60 if path.endswith("klines") else 30 if path.endswith("24hr") else 0 if path.endswith("time") else 1
            if path.endswith("klines") and "endTime" not in values and "startTime" not in values:
                seconds = {"1m": 60, "3m": 180, "5m": 300, "15m": 900, "30m": 1800, "1h": 3600, "4h": 14400, "1d": 86400}.get(values.get("interval"))
                if seconds:
                    next_close = (math.floor(request_started_at / seconds) + 1) * seconds
                    ttl = max(0.0, next_close - time.time())
            if ttl > 0:
                self.cache[key] = (self.clock() + ttl, response)
                self.cache.move_to_end(key)
        elif response.status_code not in {418, 429}:
            self.cache[key] = (self.clock() + 15, response)
        while len(self.cache) > 2048:
            self.cache.popitem(last=False)
        return response

    async def _fetch(self, key, path, values, fetch, source: str) -> httpx.Response:
        try:
            if path == "/fapi/v1/time":
                # Saat eşitleme (ağırlık 1) her imzalı hesap okumasının önündedir. Tarama/strateji kuyruğunu
                # (2 eşzamanlı yuva + 0,52 sn aralık) beklerse hesap/bakiye okuması dakikalarca gecikiyordu; kuyruğa girmez.
                return await self._dispatch(key, path, values, fetch, source)
            priority = source in {"original_live", "original_warmer"} or values.get("symbol") in self.original_symbols
            async with self.slot(priority):
                blocked = self.blocked(path)
                if blocked is not None:
                    return blocked
                if source == "original_live":
                    async with self.original_request_pacer:
                        delay = self.next_original_request_at - self.clock()
                        if delay > 0:
                            await asyncio.sleep(delay)
                        blocked = self.blocked(path)
                        if blocked is not None:
                            return blocked
                        self.next_original_request_at = self.clock() + ORIGINAL_REQUEST_INTERVAL_SECONDS
                return await self._dispatch(key, path, values, fetch, source)
        except httpx.RequestError as exc:
            self.retry_at = max(self.retry_at, self.clock() + 15)
            self.last_rejection = 503
            self._cooldown_warned = False
            logger.warning("PUBLIC_MARKET_NETWORK_COOLDOWN path=%s error=%s", path, type(exc).__name__)
            raise
        finally:
            self.inflight.pop(key, None)
