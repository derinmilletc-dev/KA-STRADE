"""Sabah özeti: kullanıcının takip listesindeki coinlerin kısa durumu, seçtiği saatte telefona bildirim (SALT OKUNUR: emir göndermez).

Kullanıcı özeti kendisi açar; coin listesi, saat ve saat dilimi sunucuya kaydedilir (takip listesi tarayıcıda durduğu için).
Ayrı hafif bir döngü ~5 dk'da bir bakar: kullanıcının yerel saati seçtiği saati geçmişse ve bugün henüz gönderilmediyse BİR kez gönderir
(atomik: aynı gün iki kez gitmez). Sunucu geç açılırsa en çok 6 saat gecikmeyle gönderilir; daha geçse o gün atlanır.
Bilgi amaçlıdır; işlem sinyali değildir.
"""

from __future__ import annotations

import asyncio
import json
import logging
import re
import time
from datetime import datetime, timedelta, timezone
from typing import Any
from zoneinfo import ZoneInfo, ZoneInfoNotFoundError

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, Field

from .analysis import rsi as compute_rsi
from .market_events import EVENTS
from .v22_commercial import authenticated_user_async

logger = logging.getLogger(__name__)

TABLE = "kaistrade_morning_digest"
INTERVAL_SECONDS = 300
LATE_WINDOW_HOURS = 6
MAX_SYMBOLS = 8
DEFAULT_SYMBOLS = ["BTCUSDT", "ETHUSDT", "SOLUSDT"]   # takip listesi boşsa özet bunlarla başlar
BODY_LIMIT = 230            # web_push gövdeyi 240 karaktere keser; kırpılmasın diye pay bırakılır
TEST_COOLDOWN_SECONDS = 60
SYMBOL = re.compile(r"^[A-Z0-9]{2,30}USDT$")
_SCHEMA_DONE: set[int] = set()
router = APIRouter(prefix="/api/v22/morning-digest", tags=["Morning digest"])


# ---------- Saf hesap (testlenir) ----------
def clean_symbols(values: Any) -> list[str]:
    out: list[str] = []
    for value in values if isinstance(values, list) else []:
        symbol = str(value).strip().upper()
        if SYMBOL.match(symbol) and symbol not in out:
            out.append(symbol)
    return out[:MAX_SYMBOLS]


def effective_symbols(symbols: list[str]) -> list[str]:
    """Kullanıcının listesi boşsa büyük coinler; özet hiçbir zaman boş kalmaz."""
    return symbols or list(DEFAULT_SYMBOLS)


def zone(name: str) -> ZoneInfo | None:
    try:
        return ZoneInfo(str(name))
    except (ZoneInfoNotFoundError, ValueError, OSError):
        return None


def is_due(now_utc: datetime, tz_name: str, hour: int, last_sent: str | None) -> bool:
    """Yerel saat seçilen saati geçti, geç kalma penceresi dolmadı ve bugün henüz gönderilmedi."""
    tz = zone(tz_name)
    if tz is None or not 0 <= int(hour) <= 23:
        return False
    local = now_utc.astimezone(tz)
    if (last_sent or "") == local.date().isoformat():
        return False
    target = local.replace(hour=int(hour), minute=0, second=0, microsecond=0)
    return timedelta(0) <= local - target < timedelta(hours=LATE_WINDOW_HOURS)


def _pct(value: float) -> str:
    return f"{value:+.1f}%".replace(".", ",")


def todays_events(now_utc: datetime, tz_name: str) -> list[str]:
    """Önümüzdeki 24 saatteki makro olaylar, kullanıcının saat diliminde kısa metin: 'FOMC faiz kararı 21:00'."""
    tz = zone(tz_name) or timezone.utc
    out = []
    for at, _kind, name in EVENTS:
        if timedelta(0) <= at - now_utc <= timedelta(hours=24):
            out.append(f"{name} {at.astimezone(tz).strftime('%H:%M')}")
    return out[:2]


def build_digest(rows: list[dict[str, Any]], events: list[str]) -> tuple[str, str]:
    """rows: [{symbol, change, rsi}]. Bildirim gövdesi sınırı aşarsa sondaki coinler '+N coin' olarak kısaltılır."""
    title = "☀️ Günaydın · takip listen"
    if not rows:
        return title, "Takip listende izlenecek coin yok."
    parts = []
    for row in rows:
        name = str(row["symbol"]).removesuffix("USDT")
        rsi_text = f" · RSI {row['rsi']:.0f}" if isinstance(row.get("rsi"), (int, float)) else ""
        change = float(row["change"])
        mark = "🟢" if change > 0.05 else "🔴" if change < -0.05 else "⚪"
        parts.append(f"{mark} {name} {_pct(change)}{rsi_text}")
    tail = f"\n\n📅 Bugün: {', '.join(events)}" if events else ""
    shown = len(parts)
    while shown > 1:
        body = "\n".join(parts[:shown]) + (f"\n+{len(parts) - shown} coin daha" if shown < len(parts) else "") + tail
        if len(body) <= BODY_LIMIT:
            return title, body
        shown -= 1
    body = parts[0] + (f"\n+{len(parts) - 1} coin daha" if len(parts) > 1 else "") + tail
    return title, body[:BODY_LIMIT]


# ---------- Veritabanı ----------
async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {TABLE} (
          user_id TEXT PRIMARY KEY,
          enabled BOOLEAN NOT NULL DEFAULT FALSE,
          hour INTEGER NOT NULL DEFAULT 8,
          tz TEXT NOT NULL DEFAULT 'UTC',
          symbols TEXT NOT NULL DEFAULT '[]',
          last_sent_date TEXT,
          updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
        )
        """
    )
    _SCHEMA_DONE.add(id(pool))


def reset_schema_cache() -> None:
    _SCHEMA_DONE.clear()


def _settings(row: Any) -> dict[str, Any]:
    try:
        symbols = clean_symbols(json.loads(str(row["symbols"])))
    except (ValueError, TypeError):
        symbols = []
    return {"enabled": bool(row["enabled"]), "hour": int(row["hour"]), "tz": str(row["tz"]), "symbols": symbols}


async def load_settings(pool: Any, user_id: str) -> dict[str, Any]:
    row = await pool.fetchrow(f"SELECT enabled, hour, tz, symbols FROM {TABLE} WHERE user_id = $1", user_id)
    return _settings(row) if row else {"enabled": False, "hour": 8, "tz": "UTC", "symbols": []}


async def save_settings(pool: Any, user_id: str, enabled: bool, hour: int, tz: str, symbols: list[str]) -> None:
    await pool.execute(
        f"""
        INSERT INTO {TABLE} (user_id, enabled, hour, tz, symbols, updated_at) VALUES ($1, $2, $3, $4, $5, NOW())
        ON CONFLICT (user_id) DO UPDATE SET enabled = $2, hour = $3, tz = $4, symbols = $5, updated_at = NOW()
        """,
        user_id, enabled, hour, tz, json.dumps(symbols))


async def _claim(pool: Any, user_id: str, local_date: str) -> bool:
    """Atomik: bugün için yalnız ilk çağıran true alır; özet aynı gün iki kez gitmez."""
    row = await pool.fetchrow(
        f"UPDATE {TABLE} SET last_sent_date = $2 WHERE user_id = $1 AND enabled AND COALESCE(last_sent_date, '') <> $2 RETURNING user_id", user_id, local_date)
    return row is not None


# ---------- Veri ve gönderim ----------
async def fetch_snapshot(app: Any, symbols: list[str]) -> list[dict[str, Any]]:
    """Her coin için 24 saatlik değişim ve 1 saatlik RSI. Veri alınamayan coin atlanır."""
    from .main import market_data_request   # geç içe aktarma: main bu modülü başlangıçta yükler
    response = await market_data_request(app, "/fapi/v1/ticker/24hr", {})
    response.raise_for_status()
    tickers = {str(row.get("symbol")): row for row in response.json() if isinstance(row, dict)}
    out: list[dict[str, Any]] = []
    for symbol in symbols:
        ticker = tickers.get(symbol)
        if not ticker:
            continue
        try:
            change = float(ticker["priceChangePercent"])
        except (KeyError, TypeError, ValueError):
            continue
        rsi_value: float | None = None
        try:
            klines = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1h", "limit": 60})
            klines.raise_for_status()
            closes = [float(row[4]) for row in klines.json() if isinstance(row, list) and len(row) > 4]
            rsi_value = compute_rsi(closes) if len(closes) >= 30 else None
        except Exception:  # noqa: BLE001 - RSI yoksa özet yine gider
            rsi_value = None
        out.append({"symbol": symbol, "change": change, "rsi": rsi_value})
    return out


async def _push(pool: Any, user_id: str, title: str, body: str) -> int:
    from .web_push import configured, send_to_user
    if not configured():
        logger.warning("Sabah özeti hazır ama telefon bildirimi kapalı (VAPID ayarı yok)")
        return 0
    return int(await send_to_user(pool, user_id, "price", title, body, force=True, url="/analyst"))


async def send_digest(app: Any, pool: Any, user_id: str, settings: dict[str, Any], now_utc: datetime) -> int:
    from .watchlist import load as load_watchlist   # hesaptaki güncel takip listesi öncelikli
    try:
        mine = (await load_watchlist(pool, user_id))["symbols"][:MAX_SYMBOLS]
    except Exception:  # noqa: BLE001 - tablo okunamazsa kayıtlı listeye düşer
        mine = []
    rows = await fetch_snapshot(app, effective_symbols(mine or settings["symbols"]))
    title, body = build_digest(rows, todays_events(now_utc, settings["tz"]))
    return await _push(pool, user_id, title, body)


async def run_once(app: Any, now_utc: datetime | None = None) -> int:
    pool = getattr(app.state, "db_pool", None)
    if pool is None:
        return 0
    await ensure_schema(pool)
    now_utc = now_utc or datetime.now(timezone.utc)
    rows = await pool.fetch(f"SELECT user_id, enabled, hour, tz, symbols, last_sent_date FROM {TABLE} WHERE enabled")
    sent = 0
    for row in rows:
        settings = _settings(row)
        if not is_due(now_utc, settings["tz"], settings["hour"], row["last_sent_date"]):
            continue
        local_date = now_utc.astimezone(zone(settings["tz"]) or timezone.utc).date().isoformat()
        if not await _claim(pool, str(row["user_id"]), local_date):
            continue
        try:
            await send_digest(app, pool, str(row["user_id"]), settings, now_utc)
            sent += 1
        except Exception:  # noqa: BLE001 - bir kullanıcı diğerlerini durdurmaz
            logger.exception("Sabah özeti gönderilemedi")
    return sent


async def digest_loop(app: Any) -> None:
    await asyncio.sleep(40)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Sabah özeti turu başarısız")
        await asyncio.sleep(INTERVAL_SECONDS)


# ---------- Rotalar ----------
class DigestInput(BaseModel):
    enabled: bool
    hour: int = Field(ge=0, le=23)
    tz: str = Field(min_length=1, max_length=64)
    symbols: list[str] = Field(default_factory=list, max_length=40)


def _pool(request: Request) -> Any:
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None:
        raise HTTPException(503, "Sabah özeti şu an kullanılamıyor.")
    return pool


@router.get("")
async def get_route(request: Request) -> Any:
    user = await authenticated_user_async(request)
    pool = _pool(request)
    await ensure_schema(pool)
    return await load_settings(pool, str(user["id"]))


@router.put("")
async def put_route(payload: DigestInput, request: Request) -> Any:
    user = await authenticated_user_async(request)
    pool = _pool(request)
    await ensure_schema(pool)
    if zone(payload.tz) is None:
        raise HTTPException(422, "Saat dilimi geçersiz.")
    symbols = clean_symbols(payload.symbols)
    await save_settings(pool, str(user["id"]), payload.enabled, payload.hour, payload.tz, symbols)
    return await load_settings(pool, str(user["id"]))


@router.post("/test")
async def test_route(request: Request) -> Any:
    """Özeti şimdi gönderir (denemek için). Dakikada en çok bir kez."""
    user = await authenticated_user_async(request)
    pool, user_id = _pool(request), str(user["id"])
    await ensure_schema(pool)
    last = getattr(request.app.state, "digest_test_at", None)
    if last is None:
        last = request.app.state.digest_test_at = {}
    if time.monotonic() - last.get(user_id, -1e9) < TEST_COOLDOWN_SECONDS:
        raise HTTPException(429, "Biraz bekle; özet dakikada en çok bir kez denenebilir.")
    settings = await load_settings(pool, user_id)
    last[user_id] = time.monotonic()
    try:
        delivered = await send_digest(request.app, pool, user_id, settings, datetime.now(timezone.utc))
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, "Piyasa verisi şu an alınamadı; biraz sonra dene.") from exc
    return {"delivered": delivered, "message": "Özet gönderildi." if delivered else "Özet hazırlandı ama telefona gidemedi: telefon bildirimi açık mı?"}
