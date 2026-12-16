"""KAIS FARMER canlı piyasa akışı: bookTicker (en iyi alış/satış), mark price + funding, istenirse sığ order book derinliği.

Yalnız OKUR. Emir göndermez, hiçbir kapıyı/bayrağı değiştirmez. Original V2'nin paylaşımlı kline akışından AYRIDIR (onu etkilemez).
Binance USDⓈ-M uç noktaları yola göre ayrılır: bookTicker ve derinlik `/public`, mark price `/market`
(https://developers.binance.com/docs/derivatives/usds-margined-futures/websocket-market-streams). Kline akışı zaten `/market` kullanır.

Bayat veri asla "taze" gibi dönmez: `book()`, `mark()` ve `depth()` verinin yaşı `stale_after`'ı aşarsa None verir. Çağıran None'ı
"bilinmiyor" sayar ve (giriş kapısında) işlemi reddeder. Eksik veri uydurulmaz, doldurulmaz.
"""
from __future__ import annotations

import asyncio
import json
import logging
import math
import time
from dataclasses import dataclass
from typing import Any, Callable

import websockets

logger = logging.getLogger(__name__)

PUBLIC_URL = "wss://fstream.binance.com/public/ws"
MARKET_URL = "wss://fstream.binance.com/market/ws"
MAX_SYMBOLS = 100
MAX_DEPTH_SYMBOLS = 20            # derinlik pahalıdır: yalnız aktif aday semboller
DEPTH_LEVELS = 10
STALE_AFTER_SECONDS = 5.0
IDLE_TIMEOUT_SECONDS = 30.0
MAX_RECONNECT_DELAY_SECONDS = 60
SUBSCRIBE_CHUNK = 100


@dataclass(frozen=True)
class BookTop:
    symbol: str
    bid: float
    bid_qty: float
    ask: float
    ask_qty: float
    event_ms: int
    received_at: float

    @property
    def mid(self) -> float:
        return (self.bid + self.ask) / 2.0

    @property
    def spread_bps(self) -> float:
        return (self.ask - self.bid) / self.mid * 10_000.0


@dataclass(frozen=True)
class MarkInfo:
    symbol: str
    mark: float
    index: float
    funding_rate: float
    next_funding_ms: int
    event_ms: int
    received_at: float


@dataclass(frozen=True)
class DepthTop:
    symbol: str
    bids: tuple[tuple[float, float], ...]     # (fiyat, miktar), en iyiden başlar
    asks: tuple[tuple[float, float], ...]
    event_ms: int
    received_at: float

    def notional_within(self, side: str, distance_bps: float) -> float:
        """Orta fiyattan `distance_bps` içinde, `side` ("BUY" = ask tarafı yenir, "SELL" = bid tarafı) alınabilir derinlik (USDT)."""
        if not self.bids or not self.asks:
            return 0.0
        mid = (self.bids[0][0] + self.asks[0][0]) / 2.0
        limit = mid * distance_bps / 10_000.0
        if side == "BUY":
            return sum(p * q for p, q in self.asks if p - mid <= limit)
        return sum(p * q for p, q in self.bids if mid - p <= limit)


def _num(value: Any) -> float | None:
    if isinstance(value, bool):
        return None
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def valid_symbol(symbol: Any) -> bool:
    return isinstance(symbol, str) and symbol.isascii() and symbol.isalnum() and symbol.isupper() and symbol.endswith("USDT")


def parse_book(payload: dict[str, Any], received_at: float) -> BookTop | None:
    symbol = payload.get("s")
    bid, bid_qty, ask, ask_qty = (_num(payload.get(k)) for k in ("b", "B", "a", "A"))
    if not valid_symbol(symbol) or None in (bid, bid_qty, ask, ask_qty):
        return None
    if bid <= 0 or ask <= 0 or bid > ask or bid_qty < 0 or ask_qty < 0:    # ters/çapraz/negatif defter: reddedilir
        return None
    event = _num(payload.get("E") if payload.get("E") is not None else payload.get("T"))
    return BookTop(symbol, bid, bid_qty, ask, ask_qty, int(event or 0), received_at)


def parse_mark(payload: dict[str, Any], received_at: float) -> MarkInfo | None:
    symbol = payload.get("s")
    mark, index, rate, nxt = _num(payload.get("p")), _num(payload.get("i")), _num(payload.get("r")), _num(payload.get("T"))
    if not valid_symbol(symbol) or mark is None or mark <= 0 or rate is None or nxt is None:
        return None
    return MarkInfo(symbol, mark, index if index is not None and index > 0 else mark, rate, int(nxt), int(_num(payload.get("E")) or 0), received_at)


def parse_depth(payload: dict[str, Any], received_at: float) -> DepthTop | None:
    symbol = payload.get("s")
    if not valid_symbol(symbol):
        return None

    def side(raw: Any) -> tuple[tuple[float, float], ...] | None:
        if not isinstance(raw, list):
            return None
        out = []
        for row in raw:
            if not isinstance(row, (list, tuple)) or len(row) < 2:
                return None
            price, qty = _num(row[0]), _num(row[1])
            if price is None or qty is None or price <= 0 or qty < 0:
                return None
            out.append((price, qty))
        return tuple(out)

    bids, asks = side(payload.get("b")), side(payload.get("a"))
    if bids is None or asks is None or not bids or not asks or bids[0][0] > asks[0][0]:
        return None
    return DepthTop(symbol, bids, asks, int(_num(payload.get("E")) or 0), received_at)


class _Link:
    """Tek WebSocket bağlantısı: bağlan, abone ol, mesajları işleyiciye ver, koparsa üstel bekleyerek yeniden bağlan."""

    def __init__(self, name: str, url: str, connector: Callable[..., Any], handler: Callable[[dict[str, Any]], None]) -> None:
        self.name, self.url, self._connector, self._handler = name, url, connector, handler
        self.params: tuple[str, ...] = ()
        self.connected = False
        self.reconnects = 0
        self.messages = 0
        self.last_message_at: float | None = None
        self._task: asyncio.Task[Any] | None = None
        self._generation = 0

    def set_params(self, params: tuple[str, ...]) -> None:
        if params == self.params and self._task is not None and not self._task.done():
            return
        self.params = params
        self._generation += 1
        if self._task is not None:
            self._task.cancel()
            self._task = None
        self.connected = False
        if params:
            self._task = asyncio.create_task(self._run(self._generation))

    async def close(self) -> None:
        self._generation += 1
        task, self._task = self._task, None
        self.connected = False
        if task is not None:
            task.cancel()
            try:
                await task
            except (asyncio.CancelledError, Exception):        # noqa: BLE001 — kapanış hatası yutulur
                pass

    async def _run(self, generation: int) -> None:
        delay = 1
        while generation == self._generation:
            try:
                async with self._connector(self.url, open_timeout=10, ping_interval=20, ping_timeout=20, max_queue=4096) as socket:
                    for start in range(0, len(self.params), SUBSCRIBE_CHUNK):
                        chunk = list(self.params[start:start + SUBSCRIBE_CHUNK])
                        await socket.send(json.dumps({"method": "SUBSCRIBE", "params": chunk, "id": generation * 1000 + start // SUBSCRIBE_CHUNK + 1}))
                    self.connected = True
                    delay = 1
                    while generation == self._generation:
                        raw = await asyncio.wait_for(socket.recv(), timeout=IDLE_TIMEOUT_SECONDS)
                        try:
                            payload = json.loads(raw)
                        except (TypeError, ValueError):
                            continue
                        if isinstance(payload, dict) and isinstance(payload.get("data"), dict):
                            payload = payload["data"]
                        if isinstance(payload, dict) and "result" not in payload:
                            self.messages += 1
                            self.last_message_at = time.time()
                            self._handler(payload)
            except asyncio.CancelledError:
                raise
            except (asyncio.TimeoutError, OSError, websockets.exceptions.WebSocketException) as exc:
                logger.warning("FARMER_MARKET_STREAM_DROP link=%s type=%s", self.name, exc.__class__.__name__)
            except Exception as exc:                                                    # noqa: BLE001 — akış hiçbir şeyi düşürmez
                logger.warning("FARMER_MARKET_STREAM_ERROR link=%s type=%s", self.name, exc.__class__.__name__)
            self.connected = False
            if generation != self._generation:
                return
            self.reconnects += 1
            await asyncio.sleep(delay)
            delay = min(delay * 2, MAX_RECONNECT_DELAY_SECONDS)


class FarmerMarketStream:
    def __init__(self, *, connector: Callable[..., Any] | None = None, clock: Callable[[], float] = time.time,
                 stale_after: float = STALE_AFTER_SECONDS) -> None:
        connect = connector or websockets.connect
        self._clock, self.stale_after = clock, float(stale_after)
        self._books: dict[str, BookTop] = {}
        self._marks: dict[str, MarkInfo] = {}
        self._depths: dict[str, DepthTop] = {}
        self._public = _Link("public", PUBLIC_URL, connect, self._on_public)
        self._market = _Link("market", MARKET_URL, connect, self._on_market)
        self._symbols: tuple[str, ...] = ()
        self._depth_symbols: tuple[str, ...] = ()
        self._lock = asyncio.Lock()

    # ---------- yapılandırma
    async def configure(self, symbols: list[str], depth_symbols: list[str] | None = None) -> None:
        depth_symbols = list(depth_symbols or [])
        if (not isinstance(symbols, list) or len(symbols) > MAX_SYMBOLS or len(set(symbols)) != len(symbols)
                or not all(valid_symbol(s) for s in symbols)):
            raise ValueError("Invalid Farmer market stream symbols")
        if (len(depth_symbols) > MAX_DEPTH_SYMBOLS or len(set(depth_symbols)) != len(depth_symbols)
                or not all(valid_symbol(s) for s in depth_symbols) or not set(depth_symbols) <= set(symbols)):
            raise ValueError("Invalid Farmer depth symbols (must be a subset, at most %d)" % MAX_DEPTH_SYMBOLS)
        async with self._lock:
            self._symbols, self._depth_symbols = tuple(symbols), tuple(depth_symbols)
            keep = set(symbols)
            for table in (self._books, self._marks):
                for gone in [s for s in table if s not in keep]:
                    del table[gone]
            for gone in [s for s in self._depths if s not in set(depth_symbols)]:
                del self._depths[gone]
            public = tuple(f"{s.lower()}@bookTicker" for s in symbols) + tuple(f"{s.lower()}@depth{DEPTH_LEVELS}@100ms" for s in depth_symbols)
            market = tuple(f"{s.lower()}@markPrice@1s" for s in symbols)
            self._public.set_params(public)
            self._market.set_params(market)

    async def close(self) -> None:
        await self._public.close()
        await self._market.close()

    # ---------- işleyiciler (testler doğrudan çağırabilir)
    def _on_public(self, payload: dict[str, Any]) -> None:
        now = self._clock()
        event = payload.get("e")
        if event == "bookTicker":
            book = parse_book(payload, now)
            if book is not None and book.symbol in self._symbols:
                self._books[book.symbol] = book
        elif event == "depthUpdate":
            depth = parse_depth(payload, now)
            if depth is not None and depth.symbol in self._depth_symbols:
                self._depths[depth.symbol] = depth

    def _on_market(self, payload: dict[str, Any]) -> None:
        if payload.get("e") == "markPriceUpdate":
            mark = parse_mark(payload, self._clock())
            if mark is not None and mark.symbol in self._symbols:
                self._marks[mark.symbol] = mark

    # ---------- okuma (bayat = None)
    def _fresh(self, item: Any) -> bool:
        return item is not None and 0 <= self._clock() - item.received_at <= self.stale_after

    def book(self, symbol: str) -> BookTop | None:
        item = self._books.get(symbol)
        return item if self._fresh(item) else None

    def mark(self, symbol: str) -> MarkInfo | None:
        item = self._marks.get(symbol)
        return item if self._fresh(item) else None

    def depth(self, symbol: str) -> DepthTop | None:
        item = self._depths.get(symbol)
        return item if self._fresh(item) else None

    def status(self) -> dict[str, Any]:
        return {"symbols": len(self._symbols), "depth_symbols": len(self._depth_symbols),
                "stream_count": len(self._public.params) + len(self._market.params),
                "public_connected": self._public.connected, "market_connected": self._market.connected,
                "reconnects": self._public.reconnects + self._market.reconnects,
                "books": len(self._books), "marks": len(self._marks), "depths": len(self._depths)}
