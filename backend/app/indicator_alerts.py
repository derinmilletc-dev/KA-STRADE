"""Akıllı alarmlar: RSI seviyesi ve ani hacim artışı (SALT OKUNUR: emir göndermez, yalnız bildirim).

Fiyat alarmının (coinbase/price_alerts.py) kardeşi. Ayrı hafif bir döngü ~60 sn'de bir, alarmı olan sembollerin
mumlarını herkese açık Binance vadeli verisinden okur; koşul sağlanınca BİR kez telefona bildirim gider ve alarm kapanır
(atomik: aynı alarm iki kez tetiklenmez). Alarm kurulurken koşul zaten doğruysa kurulmaz (anında çalmasın diye).
Bildirim, kullanıcı alarmı bilerek kurduğu için bildirim tercihlerinden bağımsız gönderilir.
"""

from __future__ import annotations

import asyncio
import logging
import re
from decimal import Decimal, InvalidOperation
from statistics import fmean
from typing import Any

from .deeplink import coin_path

from fastapi import APIRouter, HTTPException, Path, Request
from pydantic import BaseModel, Field

from .analysis import rsi as compute_rsi
from .v22_commercial import authenticated_user_async

logger = logging.getLogger(__name__)

TABLE = "kaistrade_indicator_alert"
INTERVAL_SECONDS = 60
MAX_PER_USER = 10
KINDS = ("rsi_above", "rsi_below", "volume_spike")
TIMEFRAMES = ("15m", "1h", "4h")
SYMBOL = re.compile(r"^[A-Z0-9]{2,30}USDT$")
KLINE_LIMIT = 120
VOLUME_BASE_CANDLES = 20
_SCHEMA_DONE: set[int] = set()
router = APIRouter(prefix="/api/v22/indicator-alerts", tags=["Indicator alerts"])


# ---------- Saf hesap (testlenir) ----------
def parse_threshold(kind: str, value: Any) -> Decimal | None:
    """RSI için 1-99, hacim için 1,5-20 kat. Geçersizse None."""
    try:
        number = Decimal(str(value).strip().replace(",", "."))
    except (InvalidOperation, ValueError):
        return None
    if not number.is_finite():
        return None
    if kind in ("rsi_above", "rsi_below"):
        return number if Decimal(1) <= number <= Decimal(99) else None
    if kind == "volume_spike":
        return number if Decimal("1.5") <= number <= Decimal(20) else None
    return None


def volume_ratio(volumes: list[float]) -> float | None:
    """Son (henüz kapanmamış olabilir) mumun hacmi / önceki kapanmış mumların ortalaması."""
    if len(volumes) < VOLUME_BASE_CANDLES + 1:
        return None
    base = fmean(volumes[-VOLUME_BASE_CANDLES - 1:-1])
    return None if base <= 0 else volumes[-1] / base


def reading(kind: str, closes: list[float], volumes: list[float]) -> float | None:
    """Alarmın baktığı güncel değer: RSI ya da hacim katı."""
    if kind in ("rsi_above", "rsi_below"):
        return compute_rsi(closes) if len(closes) >= 30 else None
    return volume_ratio(volumes)


def satisfied(kind: str, threshold: Decimal, value: float | None) -> bool:
    if value is None:
        return False
    limit = float(threshold)
    return value <= limit if kind == "rsi_below" else value >= limit


def message(symbol: str, kind: str, timeframe: str, threshold: Decimal, value: float) -> tuple[str, str]:
    name = symbol.removesuffix("USDT")
    if kind == "volume_spike":
        return f"{name} hacmi fırladı", f"{name} {timeframe} grafikte hacim her zamankinin yaklaşık {value:.1f} katına çıktı (alarm: {threshold} kat)."
    side = "üstüne çıktı" if kind == "rsi_above" else "altına indi"
    return f"{name} RSI {threshold} {side}", f"{name} {timeframe} grafikte RSI şu an {value:.0f}. Bu bir işlem sinyali değil, yalnız bilgi."


# ---------- Veritabanı ----------
async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {TABLE} (
          id BIGSERIAL PRIMARY KEY,
          user_id TEXT NOT NULL,
          symbol TEXT NOT NULL,
          kind TEXT NOT NULL,
          timeframe TEXT NOT NULL,
          threshold TEXT NOT NULL,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          triggered_at TIMESTAMPTZ,
          trigger_value TEXT,
          acked_at TIMESTAMPTZ
        )
        """
    )
    await pool.execute(f"CREATE INDEX IF NOT EXISTS {TABLE}_active ON {TABLE} (user_id) WHERE triggered_at IS NULL")
    _SCHEMA_DONE.add(id(pool))


def reset_schema_cache() -> None:
    _SCHEMA_DONE.clear()


def _row(row: Any) -> dict[str, Any]:
    return {"id": int(row["id"]), "symbol": str(row["symbol"]), "kind": str(row["kind"]), "timeframe": str(row["timeframe"]), "threshold": str(row["threshold"])}


async def list_alerts(pool: Any, user_id: str) -> list[dict[str, Any]]:
    rows = await pool.fetch(f"SELECT id, symbol, kind, timeframe, threshold FROM {TABLE} WHERE user_id = $1 AND triggered_at IS NULL ORDER BY id", user_id)
    return [_row(row) for row in rows]


async def list_fired(pool: Any, user_id: str) -> list[dict[str, Any]]:
    rows = await pool.fetch(
        f"SELECT id, symbol, kind, timeframe, threshold, trigger_value FROM {TABLE} WHERE user_id = $1 AND triggered_at IS NOT NULL AND acked_at IS NULL ORDER BY id", user_id)
    return [{**_row(row), "value": str(row["trigger_value"] or "")} for row in rows]


async def count_active(pool: Any, user_id: str) -> int:
    return int(await pool.fetchval(f"SELECT COUNT(*) FROM {TABLE} WHERE user_id = $1 AND triggered_at IS NULL", user_id) or 0)


async def add_alert(pool: Any, user_id: str, symbol: str, kind: str, timeframe: str, threshold: Decimal) -> dict[str, Any]:
    row = await pool.fetchrow(
        f"INSERT INTO {TABLE} (user_id, symbol, kind, timeframe, threshold) VALUES ($1, $2, $3, $4, $5) RETURNING id, symbol, kind, timeframe, threshold",
        user_id, symbol, kind, timeframe, str(threshold))
    return _row(row)


async def delete_alert(pool: Any, user_id: str, alert_id: int) -> None:
    await pool.execute(f"DELETE FROM {TABLE} WHERE id = $1 AND user_id = $2", alert_id, user_id)


async def ack_fired(pool: Any, user_id: str) -> None:
    await pool.execute(f"UPDATE {TABLE} SET acked_at = NOW() WHERE user_id = $1 AND triggered_at IS NOT NULL AND acked_at IS NULL", user_id)


async def _claim(pool: Any, alert_id: int, value: float) -> bool:
    """Atomik: yalnız ilk çağıran true alır; aynı alarm iki kez çalmaz."""
    row = await pool.fetchrow(f"UPDATE {TABLE} SET triggered_at = NOW(), trigger_value = $2 WHERE id = $1 AND triggered_at IS NULL RETURNING id", alert_id, f"{value:.2f}")
    return row is not None


# ---------- Döngü ----------
async def _push(pool: Any, user_id: str, title: str, body: str, url: str = "/master-trade") -> None:
    from .web_push import configured, send_to_user
    if not configured():
        logger.warning("Akıllı alarm çaldı ama telefon bildirimi kapalı (VAPID ayarı yok)")
        return
    if not await send_to_user(pool, user_id, "price", title, body, force=True, url=url):
        logger.warning("Akıllı alarm bildirimi hiçbir cihaza gitmedi (abonelik yok ya da gönderim başarısız)")


async def fetch_series(app: Any, symbol: str, timeframe: str) -> tuple[list[float], list[float]]:
    from .main import market_data_request   # geç içe aktarma: main bu modülü başlangıçta yükler
    response = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": timeframe, "limit": KLINE_LIMIT})
    response.raise_for_status()
    rows = [row for row in response.json() if isinstance(row, list) and len(row) > 5]
    return [float(row[4]) for row in rows], [float(row[5]) for row in rows]


async def check_alerts(pool: Any, alerts: list[dict[str, Any]], series: dict[tuple[str, str], tuple[list[float], list[float]]], *, send: Any) -> list[int]:
    fired: list[int] = []
    for alert in alerts:
        data = series.get((alert["symbol"], alert["timeframe"]))
        threshold = parse_threshold(alert["kind"], alert["threshold"])
        if data is None or threshold is None:
            continue
        value = reading(alert["kind"], data[0], data[1])
        if not satisfied(alert["kind"], threshold, value) or value is None:
            continue
        if not await _claim(pool, alert["id"], value):
            continue
        fired.append(alert["id"])
        try:
            title, body = message(alert["symbol"], alert["kind"], alert["timeframe"], threshold, value)
            await send(pool, alert["user_id"], title, body, coin_path("/master-trade", alert["symbol"]))
        except Exception:  # noqa: BLE001 - bildirim hatası diğer alarmları durdurmaz
            logger.exception("Akıllı alarm bildirimi gönderilemedi")
    return fired


async def run_once(app: Any) -> int:
    pool = getattr(app.state, "db_pool", None)
    if pool is None:
        return 0
    await ensure_schema(pool)
    rows = await pool.fetch(f"SELECT id, user_id, symbol, kind, timeframe, threshold FROM {TABLE} WHERE triggered_at IS NULL")
    alerts = [{**_row(row), "user_id": str(row["user_id"])} for row in rows]
    series: dict[tuple[str, str], tuple[list[float], list[float]]] = {}
    for key in dict.fromkeys((a["symbol"], a["timeframe"]) for a in alerts):
        try:
            series[key] = await fetch_series(app, *key)
        except Exception as exc:  # noqa: BLE001 - bir sembol diğerlerini durdurmaz
            logger.warning("Akıllı alarm mumları alınamadı (%s)", type(exc).__name__)
    return len(await check_alerts(pool, alerts, series, send=_push))


async def alert_loop(app: Any) -> None:
    await asyncio.sleep(25)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Akıllı alarm turu başarısız")
        await asyncio.sleep(INTERVAL_SECONDS)


# ---------- Rotalar ----------
class AlertInput(BaseModel):
    symbol: str = Field(min_length=2, max_length=30)
    kind: str = Field(min_length=3, max_length=20)
    timeframe: str = Field(min_length=2, max_length=4)
    threshold: str = Field(min_length=1, max_length=10)


def _pool(request: Request) -> Any:
    pool = getattr(request.app.state, "db_pool", None)
    if pool is None:
        raise HTTPException(503, "Alarm şu an kullanılamıyor.")
    return pool


@router.get("/alerts")
async def list_route(request: Request) -> Any:
    user = await authenticated_user_async(request)
    pool, user_id = _pool(request), str(user["id"])
    await ensure_schema(pool)
    return {"alerts": await list_alerts(pool, user_id), "fired": await list_fired(pool, user_id), "max": MAX_PER_USER}


@router.post("/alerts")
async def add_route(payload: AlertInput, request: Request) -> Any:
    user = await authenticated_user_async(request)
    pool, user_id = _pool(request), str(user["id"])
    await ensure_schema(pool)
    symbol, kind, timeframe = payload.symbol.strip().upper(), payload.kind.strip(), payload.timeframe.strip()
    if not SYMBOL.match(symbol):
        raise HTTPException(422, "Sembol geçersiz.")
    if kind not in KINDS or timeframe not in TIMEFRAMES:
        raise HTTPException(422, "Alarm türü ya da zaman dilimi geçersiz.")
    threshold = parse_threshold(kind, payload.threshold)
    if threshold is None:
        raise HTTPException(422, "RSI için 1 ile 99 arası, hacim için 1,5 ile 20 kat arası bir değer gir.")
    if await count_active(pool, user_id) >= MAX_PER_USER:
        raise HTTPException(409, f"En fazla {MAX_PER_USER} akıllı alarm olabilir. Birini sil.")
    try:
        closes, volumes = await fetch_series(request.app, symbol, timeframe)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, "Binance verisi şu an alınamadı; biraz sonra dene.") from exc
    value = reading(kind, closes, volumes)
    if value is None:
        raise HTTPException(409, "Bu sembol için yeterli veri yok; alarm kurulamadı.")
    if satisfied(kind, threshold, value):
        raise HTTPException(422, "Koşul şu an zaten sağlanıyor. Farklı bir değer seç.")
    return {"alert": await add_alert(pool, user_id, symbol, kind, timeframe, threshold), "current": round(value, 2)}


@router.delete("/alerts/{alert_id}")
async def delete_route(request: Request, alert_id: int = Path(ge=1)) -> Any:
    user = await authenticated_user_async(request)
    await delete_alert(_pool(request), str(user["id"]), alert_id)
    return {"ok": True}


@router.post("/alerts/ack")
async def ack_route(request: Request) -> Any:
    user = await authenticated_user_async(request)
    await ack_fired(_pool(request), str(user["id"]))
    return {"ok": True}
