"""Haber sonrası "ne oldu" bildirimi: büyük haberden (FOMC, TÜFE, istihdam) 15 dakika sonra BTC ve ETH'nin hareketini söyler.

"Haber hatırlatması" açık olan herkese gider; her haber için tek kez (durum tablosu atomik talep eder). Yalnız bilgi verir.
"""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from .deeplink import coin_path
from .market_events import EVENTS
from .morning_digest import quiet_users

logger = logging.getLogger(__name__)

TABLE = "kaistrade_aftermath_sent"
INTERVAL_SECONDS = 300
WAIT_MINUTES = 15            # haberden bu kadar sonra ölç
GRACE_MINUTES = 90           # bu süreyi geçen haber artık eski sayılır
COINS = (("BTC", "BTCUSDT"), ("ETH", "ETHUSDT"))
_SCHEMA_DONE: set[int] = set()


def due_aftermath(now: datetime) -> list[tuple[str, str, str]]:
    """Ölçüm zamanı gelmiş haberler: (at_iso, kind, name)."""
    out = []
    for at, kind, name in EVENTS:
        passed = (now - at).total_seconds() / 60
        if WAIT_MINUTES <= passed <= GRACE_MINUTES:
            out.append((at.isoformat(), kind, name))
    return out


def move_from(rows: list[Any]) -> float | None:
    """1 dakikalık mumlardan yüzde hareket: ilk mumun açılışı -> WAIT_MINUTES. mumun kapanışı. Eksik veri None."""
    if not isinstance(rows, list) or len(rows) < WAIT_MINUTES:
        return None
    try:
        start = float(rows[0][1]); end = float(rows[WAIT_MINUTES - 1][4])
    except (IndexError, TypeError, ValueError):
        return None
    return (end - start) / start * 100 if start > 0 else None


def _pct(value: float) -> str:
    return f"{'+' if value > 0 else ''}{value:.1f}".replace(".", ",") + "%"


def message(name: str, moves: dict[str, float]) -> tuple[str, str]:
    biggest = max(abs(v) for v in moves.values())
    if biggest >= 1.5:
        mood = "Sert hareket oldu."
    elif biggest >= 0.5:
        mood = "Orta bir hareket oldu."
    else:
        mood = "Piyasa pek oynamadı."
    parts = " · ".join(f"{coin} {_pct(value)}" for coin, value in moves.items())
    return f"📰 {name} sonrası ne oldu?", f"İlk 15 dakika: {parts}. {mood} Bilgi amaçlıdır, tavsiye değil."


async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(f"CREATE TABLE IF NOT EXISTS {TABLE} (event_at TEXT PRIMARY KEY, sent_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
    _SCHEMA_DONE.add(id(pool))


async def _moves(app: Any, at: datetime) -> dict[str, float]:
    from .main import market_data_request   # geç içe aktarma
    out: dict[str, float] = {}
    for coin, symbol in COINS:
        response = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1m", "startTime": int(at.timestamp() * 1000), "limit": WAIT_MINUTES})
        response.raise_for_status()
        value = move_from(response.json())
        if value is not None:
            out[coin] = value
    return out


async def _claim(pool: Any, event_at: str) -> bool:
    row = await pool.fetchrow(f"INSERT INTO {TABLE} (event_at) VALUES ($1) ON CONFLICT DO NOTHING RETURNING event_at", event_at)
    return row is not None


async def _users(pool: Any) -> list[str]:
    from .morning_digest import TABLE as DIGEST_TABLE
    return [str(r["user_id"]) for r in await pool.fetch(f"SELECT user_id FROM {DIGEST_TABLE} WHERE event_alert")]


async def _push(pool: Any, user_id: str, title: str, body: str, url: str) -> int:
    from .web_push import configured, send_to_user
    if not configured():
        return 0
    return int(await send_to_user(pool, user_id, "price", title, body, force=True, url=url))


async def run_once(app: Any, now: datetime | None = None) -> int:
    pool = getattr(app.state, "db_pool", None)
    if pool is None:
        return 0
    await ensure_schema(pool)
    now = now or datetime.now(timezone.utc)
    sent = 0
    for event_iso, _kind, name in due_aftermath(now):
        try:
            moves = await _moves(app, datetime.fromisoformat(event_iso))
        except Exception:  # noqa: BLE001 - veri yoksa sonraki turda yeniden denenir
            continue
        if not moves or not await _claim(pool, event_iso):
            continue
        title, body = message(name, moves)
        users = await _users(pool)
        asleep = await quiet_users(pool, users, now)
        for user_id in users:
            if user_id in asleep:
                continue
            try:
                await _push(pool, user_id, title, body, coin_path("/analyst", "BTCUSDT"))
                sent += 1
            except Exception:  # noqa: BLE001
                logger.exception("Haber sonrası bildirimi gönderilemedi")
    return sent


async def aftermath_loop(app: Any) -> None:
    await asyncio.sleep(120)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Haber sonrası turu başarısız")
        await asyncio.sleep(INTERVAL_SECONDS)
