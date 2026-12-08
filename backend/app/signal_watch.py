"""Sinyal değişimi bildirimi: takip listendeki bir coinin 1 saatlik yönü LONG'dan SHORT'a (ya da tersine) dönünce telefona haber verir.

Yalnız bilgi verir, emir göndermez. Titreşmesin diye üç koruma var: yeni yön en az %60 güvenle onaylanmış olmalı, BEKLE yönü eski onaylı yönü bozmaz,
ve aynı coin için iki dönüş arasında en az 4 saat geçmeli. Coin başına durum paylaşılır; bir coin tek kez hesaplanır, listesinde olan herkese gider.
"""

from __future__ import annotations

import asyncio
import json
import logging
from datetime import datetime, timedelta, timezone
from typing import Any

from .analysis import analyze
from .deeplink import coin_path
from .morning_digest import quiet_users

logger = logging.getLogger(__name__)

STATE_TABLE = "kaistrade_signal_state"
INTERVAL_SECONDS = 900
MIN_CONFIDENCE = 60
COOLDOWN = timedelta(hours=4)
KLINE_LIMIT = 260           # EMA200 için yeterli; son mum kapanmamış olduğu için atılır
MAX_SYMBOLS = 80
_SCHEMA_DONE: set[int] = set()


def decide(confirmed: str | None, flipped_at: datetime | None, direction: str, confidence: int, now: datetime) -> tuple[bool, str | None]:
    """(bildir, yeni_onaylı_yön). Onaylı yön yalnız LONG/SHORT olur; ilk görüşte sadece kaydedilir, bildirilmez."""
    if direction not in ("LONG", "SHORT") or confidence < MIN_CONFIDENCE:
        return False, confirmed
    if confirmed is None:
        return False, direction
    if direction == confirmed:
        return False, confirmed
    if flipped_at is not None and now - flipped_at < COOLDOWN:
        return False, confirmed          # çok yakın zamanda döndü: bekle, yine de yön sürerse sonra bildirilir
    return True, direction


def message(symbol: str, previous: str, direction: str, confidence: int) -> tuple[str, str]:
    name = symbol.removesuffix("USDT")
    mark = "🟢" if direction == "LONG" else "🔴"
    return (f"🔄 {name} sinyali döndü", f"{mark} {previous} → {direction} · 1 saatlik grafik · güven %{confidence}. Tavsiye değil; bilgi amaçlıdır.")


async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(f"CREATE TABLE IF NOT EXISTS {STATE_TABLE} (symbol TEXT PRIMARY KEY, confirmed TEXT, flipped_at TIMESTAMPTZ, checked_at TIMESTAMPTZ NOT NULL DEFAULT NOW())")
    _SCHEMA_DONE.add(id(pool))


def candles_from(rows: list[Any]) -> list[dict[str, float]]:
    """Binance kline satırları -> analyze() mumları; son (kapanmamış) mum atılır."""
    out = []
    for row in rows[:-1]:
        if isinstance(row, list) and len(row) > 5:
            out.append({"time": int(row[0]) // 1000, "open": float(row[1]), "high": float(row[2]), "low": float(row[3]), "close": float(row[4]), "volume": float(row[5])})
    return out


async def read_direction(app: Any, symbol: str) -> tuple[str, int] | None:
    from .main import market_data_request   # geç içe aktarma
    response = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1h", "limit": KLINE_LIMIT})
    response.raise_for_status()
    candles = candles_from(response.json())
    if len(candles) < 210:
        return None
    result = analyze(candles)
    return str(result["direction"]), int(result["confidence"])


async def _watchers(pool: Any) -> dict[str, list[str]]:
    """symbol -> bu coini takip eden ve sinyal bildirimi açık kullanıcılar."""
    from .morning_digest import TABLE as DIGEST_TABLE
    from .watchlist import TABLE as WATCH_TABLE
    rows = await pool.fetch(f"SELECT w.user_id, w.symbols FROM {WATCH_TABLE} w JOIN {DIGEST_TABLE} d ON d.user_id = w.user_id WHERE d.signal_alert")
    out: dict[str, list[str]] = {}
    for row in rows:
        try:
            symbols = json.loads(str(row["symbols"]))
        except (ValueError, TypeError):
            continue
        for symbol in symbols if isinstance(symbols, list) else []:
            out.setdefault(str(symbol), []).append(str(row["user_id"]))
    return dict(list(out.items())[:MAX_SYMBOLS])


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
    for symbol, users in (await _watchers(pool)).items():
        try:
            reading = await read_direction(app, symbol)
        except Exception:  # noqa: BLE001 - veri alınamayan coin atlanır
            continue
        if reading is None:
            continue
        direction, confidence = reading
        row = await pool.fetchrow(f"SELECT confirmed, flipped_at FROM {STATE_TABLE} WHERE symbol = $1", symbol)
        confirmed = row["confirmed"] if row else None
        notify, new_confirmed = decide(confirmed, row["flipped_at"] if row else None, direction, confidence, now)
        if new_confirmed != confirmed or row is None:
            await pool.execute(
                f"INSERT INTO {STATE_TABLE} (symbol, confirmed, flipped_at, checked_at) VALUES ($1, $2, $3, NOW()) "
                f"ON CONFLICT (symbol) DO UPDATE SET confirmed = $2, flipped_at = COALESCE($3, {STATE_TABLE}.flipped_at), checked_at = NOW()",
                symbol, new_confirmed, now if notify else None)
        if not notify or confirmed is None:
            continue
        title, body = message(symbol, confirmed, direction, confidence)
        asleep = await quiet_users(pool, users, now)
        for user_id in users:
            if user_id in asleep:
                continue
            try:
                await _push(pool, user_id, title, body, coin_path("/analyst", symbol))
                sent += 1
            except Exception:  # noqa: BLE001
                logger.exception("Sinyal değişimi bildirimi gönderilemedi")
    return sent


async def signal_loop(app: Any) -> None:
    await asyncio.sleep(90)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Sinyal değişimi turu başarısız")
        await asyncio.sleep(INTERVAL_SECONDS)
