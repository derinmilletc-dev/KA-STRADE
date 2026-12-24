"""Genel piyasa durumu: bütün USDT paritelerinde 15 dk'lık Kais yön sinyalini sayar (salt okunur).

Canlı emir trafiği aynı sunucu IP'sini kullandığı için tarama yavaştır (aynı anda 3 coin, saniyede en çok 6) ve Binance
ağırlığı yükselince ya da bekleme cezası varsa durur. Ana sayfa son bir saatte istenmediyse çalışmaz.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any, Awaitable, Callable

INTERVAL_SECONDS = 900
PARALLEL = 3
PACE_SECONDS = 0.5  # her üçlüden sonra bekleme; 500 coin yaklaşık 2 dakika
USED_WEIGHT_CEILING = 1200
IDLE_SECONDS = 3600
logger = logging.getLogger(__name__)


class MarketBreadth:
    def __init__(self, clock: Callable[[], float] = time.time):
        self.clock = clock
        self.result: dict[str, Any] | None = None
        self.progress = (0, 0)
        self.task: asyncio.Task | None = None
        self.last_used = 0.0
        self.signals: dict[str, list] = {}  # sembol → [yön, güven]; liste ekranı için

    def due(self) -> bool:
        if self.task and not self.task.done():
            return False
        if self.result is None:
            return True
        return int(self.clock() // INTERVAL_SECONDS) > int(self.result["updated_at"] // INTERVAL_SECONDS)

    def snapshot(self) -> dict[str, Any]:
        done, total = self.progress
        base = self.result or {"total": total, "scanned": 0, "long": 0, "short": 0, "updated_at": None}
        return {**base, "scanning": bool(self.task and not self.task.done()), "progress": done,
                "progress_total": total, "interval_minutes": INTERVAL_SECONDS // 60}

    def listing(self) -> dict[str, Any]:
        view = self.snapshot()
        return {"signals": dict(self.signals), "updated_at": view["updated_at"], "scanning": view["scanning"],
                "progress": view["progress"], "progress_total": view["progress_total"],
                "interval_minutes": view["interval_minutes"]}

    async def scan(
        self,
        symbols: list[str],
        direction_of: Callable[[str], Awaitable[Any]],
        busy: Callable[[], bool] = lambda: False,
        sleep: Callable[[float], Awaitable[None]] = asyncio.sleep,
    ) -> None:
        started = self.clock()
        longs = shorts = scanned = failed_in_row = 0
        self.progress = (0, len(symbols))
        signals: dict[str, list] = {}
        if self.result is None:
            self.signals = signals  # ilk turda liste, coinler geldikçe dolar
        for start in range(0, len(symbols), PARALLEL):
            waited = 0
            while busy() and waited < 10:
                waited += 1
                await sleep(30)
            if busy():
                break
            group = symbols[start:start + PARALLEL]
            answers = await asyncio.gather(*(direction_of(symbol) for symbol in group), return_exceptions=True)
            for symbol, found in zip(group, answers):
                if isinstance(found, BaseException):  # tek coin alınamazsa tarama sürer
                    failed_in_row += 1
                    continue
                failed_in_row = 0
                scanned += 1
                direction, signal = found if isinstance(found, tuple) else (found, [found, None])
                signals[symbol] = list(signal)  # listede gösterilen görüş
                longs += direction == "LONG"
                shorts += direction == "SHORT"
            self.progress = (start + len(group), len(symbols))
            if failed_in_row >= 15:
                break
            await sleep(PACE_SECONDS)
        # Yarım kalan tur, elde tam bir sonuç varsa onun üzerine yazılmaz.
        if scanned >= len(symbols) * 0.8:
            self.result = {"total": len(symbols), "scanned": scanned, "long": longs, "short": shorts, "updated_at": started}
            self.signals = signals
        elif symbols:
            logger.warning("MARKET_BREADTH_INCOMPLETE scanned=%s total=%s", scanned, len(symbols))
