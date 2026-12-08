"""Sabah, akşam ve haftalık özet: kullanıcının takip listesindeki coinlerin kısa durumu, seçtiği saatte telefona bildirim (SALT OKUNUR: emir göndermez).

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
BODY_LIMIT = 240            # web_push gövdeyi 240 karaktere keser; kırpılmasın diye pay bırakılır
TEST_COOLDOWN_SECONDS = 60
KINDS = ("morning", "evening", "weekly")
WEEKLY_WEEKDAY = 6          # pazar (Monday=0)
# tür -> (açık sütunu, saat sütunu, son gönderim sütunu)
COLUMNS = {"morning": ("enabled", "hour", "last_sent_date"), "evening": ("evening_enabled", "evening_hour", "last_evening_date"), "weekly": ("weekly_enabled", "weekly_hour", "last_weekly_date")}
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


def is_quiet(now_utc: datetime, tz_name: str, start: int, end: int) -> bool:
    """Yerel saat sessiz aralıkta mı? Aralık geceyi aşabilir (23-7). Başlangıç = bitiş ise sessiz saat yok sayılır."""
    tz = zone(tz_name)
    if tz is None or start == end or not (0 <= int(start) <= 23 and 0 <= int(end) <= 23):
        return False
    hour = now_utc.astimezone(tz).hour
    return start <= hour < end if start < end else hour >= start or hour < end


def settings_quiet(settings: dict[str, Any], now_utc: datetime) -> bool:
    return bool(settings.get("quiet_enabled")) and is_quiet(now_utc, settings["tz"], int(settings["quiet_start"]), int(settings["quiet_end"]))


async def quiet_users(pool: Any, user_ids: list[str], now_utc: datetime) -> set[str]:
    """Şu an sessiz saatte olan kullanıcılar. Yalnız ani (kendi seçmediğin saatte gelen) bildirimler bunlara gönderilmez."""
    if not user_ids:
        return set()
    rows = await pool.fetch(f"SELECT user_id, tz, quiet_enabled, quiet_start, quiet_end FROM {TABLE} WHERE user_id = ANY($1::text[])", list(user_ids))
    out: set[str] = set()
    for row in rows:
        if bool(_get(row, "quiet_enabled", False)) and is_quiet(now_utc, str(_get(row, "tz", "UTC")), int(_get(row, "quiet_start", 23)), int(_get(row, "quiet_end", 7))):
            out.add(str(row["user_id"]))
    return out


def is_due(now_utc: datetime, tz_name: str, hour: int, last_sent: str | None, weekday: int | None = None) -> bool:
    """Yerel saat seçilen saati geçti, geç kalma penceresi dolmadı ve bugün henüz gönderilmedi. `weekday` verilirse yalnız o gün."""
    tz = zone(tz_name)
    if tz is None or not 0 <= int(hour) <= 23:
        return False
    local = now_utc.astimezone(tz)
    if weekday is not None and local.weekday() != weekday:
        return False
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


def _lines(rows: list[dict[str, Any]], with_rsi: bool) -> list[str]:
    parts = []
    for row in rows:
        name = str(row["symbol"]).removesuffix("USDT")
        rsi_text = f" · RSI {row['rsi']:.0f}" if with_rsi and isinstance(row.get("rsi"), (int, float)) else ""
        change = float(row["change"])
        mark = "🟢" if change > 0.05 else "🔴" if change < -0.05 else "⚪"
        parts.append(f"{mark} {name} {_pct(change)}{rsi_text}")
    return parts


def _fit(title: str, parts: list[str], tail: str) -> tuple[str, str]:
    """Gövde sınırı aşarsa sondaki coinler '+N coin daha' olarak kısaltılır."""
    shown = len(parts)
    while shown > 1:
        body = "\n".join(parts[:shown]) + (f"\n+{len(parts) - shown} coin daha" if shown < len(parts) else "") + tail
        if len(body) <= BODY_LIMIT:
            return title, body
        shown -= 1
    body = parts[0] + (f"\n+{len(parts) - 1} coin daha" if len(parts) > 1 else "") + tail
    return title, body[:BODY_LIMIT]


def extremes(rows: list[dict[str, Any]]) -> str:
    """İki ya da daha çok coin varsa 'en çok yükselen / en çok düşen' satırı."""
    if len(rows) < 2:
        return ""
    best, worst = max(rows, key=lambda r: float(r["change"])), min(rows, key=lambda r: float(r["change"]))
    if best is worst or float(best["change"]) == float(worst["change"]):
        return ""
    name = lambda r: str(r["symbol"]).removesuffix("USDT")  # noqa: E731
    return f"⬆ {name(best)} {_pct(float(best['change']))} · ⬇ {name(worst)} {_pct(float(worst['change']))}"


def kais_comment(rows: list[dict[str, Any]], events: list[str], kind: str = "morning") -> str:
    """Verilerden otomatik üretilen kısa Kais yorumu (yapay zekâ çağrısı yok, ücretsiz ve her seferinde aynı girdiye aynı metin). Tavsiye vermez."""
    changes = [float(r["change"]) for r in rows if isinstance(r.get("change"), (int, float))]
    if not changes:
        return ""
    avg = sum(changes) / len(changes)
    period = "Bu hafta" if kind == "weekly" else "Bugün"
    if avg >= 3:
        mood = f"{period} takip listen güçlü yeşil."
    elif avg >= 0.5:
        mood = f"{period} takip listen hafif yeşil."
    elif avg > -0.5:
        mood = f"{period} takip listen sakin, neredeyse yatay."
    elif avg > -3:
        mood = f"{period} takip listen hafif kırmızı."
    else:
        mood = f"{period} takip listen belirgin kırmızı."
    note = ""
    if events and kind != "weekly":
        note = "Haber saati yakın, hareket ani olabilir."
    elif kind == "morning":
        hot = [r for r in rows if isinstance(r.get("rsi"), (int, float))]
        top = max(hot, key=lambda r: r["rsi"], default=None)
        low = min(hot, key=lambda r: r["rsi"], default=None)
        if top is not None and top["rsi"] >= 75:
            note = f"{str(top['symbol']).removesuffix('USDT')} RSI {top['rsi']:.0f}: aşırı ısınmış olabilir."
        elif low is not None and low["rsi"] <= 25:
            note = f"{str(low['symbol']).removesuffix('USDT')} RSI {low['rsi']:.0f}: aşırı satım bölgesinde."
    if not note and len(changes) >= 2 and max(changes) - min(changes) >= 5:
        note = "Coinler ayrışıyor: biri güçlü giderken diğeri geride."
    return f"💬 Kais: {mood} {note}".strip()


def build_digest(rows: list[dict[str, Any]], events: list[str], kind: str = "morning") -> tuple[str, str]:
    """rows: [{symbol, change, rsi}]. kind: morning | evening | weekly."""
    title = {"morning": "☀️ Günaydın · takip listen", "evening": "🌙 Gün sonu · takip listen", "weekly": "📆 Haftalık özet · takip listen"}.get(kind, "☀️ Günaydın · takip listen")
    if not rows:
        return title, "Takip listende izlenecek coin yok."
    parts = _lines(rows, with_rsi=kind == "morning")
    tail = ""
    if kind != "morning":
        extra = extremes(rows)
        tail += f"\n\n{extra}" if extra else ""
    if events and kind != "weekly":
        tail += f"\n\n📅 {'Bugün' if kind == 'morning' else 'Yakında'}: {', '.join(events)}"
    comment = kais_comment(rows, events, kind)
    if comment:
        tail += f"\n{comment}"
    return _fit(title, parts, tail)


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
    for column in ("evening_enabled BOOLEAN NOT NULL DEFAULT FALSE", "evening_hour INTEGER NOT NULL DEFAULT 20", "weekly_enabled BOOLEAN NOT NULL DEFAULT FALSE",
                   "weekly_hour INTEGER NOT NULL DEFAULT 18", "last_evening_date TEXT", "last_weekly_date TEXT",
                   "event_alert BOOLEAN NOT NULL DEFAULT FALSE", "last_event_alert TEXT", "signal_alert BOOLEAN NOT NULL DEFAULT FALSE",
                   "quiet_enabled BOOLEAN NOT NULL DEFAULT FALSE", "quiet_start INTEGER NOT NULL DEFAULT 23", "quiet_end INTEGER NOT NULL DEFAULT 7"):
        await pool.execute(f"ALTER TABLE {TABLE} ADD COLUMN IF NOT EXISTS {column}")
    _SCHEMA_DONE.add(id(pool))


def reset_schema_cache() -> None:
    _SCHEMA_DONE.clear()


def _get(row: Any, key: str, default: Any) -> Any:
    try:
        value = row[key]
    except (KeyError, IndexError):
        return default
    return default if value is None else value


def _settings(row: Any) -> dict[str, Any]:
    try:
        symbols = clean_symbols(json.loads(str(row["symbols"])))
    except (ValueError, TypeError):
        symbols = []
    return {"enabled": bool(row["enabled"]), "hour": int(row["hour"]), "tz": str(row["tz"]), "symbols": symbols,
            "evening_enabled": bool(_get(row, "evening_enabled", False)), "evening_hour": int(_get(row, "evening_hour", 20)),
            "weekly_enabled": bool(_get(row, "weekly_enabled", False)), "weekly_hour": int(_get(row, "weekly_hour", 18)),
            "event_alert": bool(_get(row, "event_alert", False)), "signal_alert": bool(_get(row, "signal_alert", False)),
            "quiet_enabled": bool(_get(row, "quiet_enabled", False)), "quiet_start": int(_get(row, "quiet_start", 23)), "quiet_end": int(_get(row, "quiet_end", 7))}


DEFAULTS = {"enabled": False, "hour": 8, "tz": "UTC", "symbols": [], "evening_enabled": False, "evening_hour": 20, "weekly_enabled": False, "weekly_hour": 18, "event_alert": False, "signal_alert": False,
            "quiet_enabled": False, "quiet_start": 23, "quiet_end": 7}
SELECT = "enabled, hour, tz, symbols, evening_enabled, evening_hour, weekly_enabled, weekly_hour, event_alert, signal_alert, quiet_enabled, quiet_start, quiet_end"


async def load_settings(pool: Any, user_id: str) -> dict[str, Any]:
    row = await pool.fetchrow(f"SELECT {SELECT} FROM {TABLE} WHERE user_id = $1", user_id)
    return _settings(row) if row else dict(DEFAULTS)


async def save_settings(pool: Any, user_id: str, values: dict[str, Any]) -> None:
    await pool.execute(
        f"""
        INSERT INTO {TABLE} (user_id, enabled, hour, tz, symbols, evening_enabled, evening_hour, weekly_enabled, weekly_hour, event_alert, signal_alert, quiet_enabled, quiet_start, quiet_end, updated_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14, NOW())
        ON CONFLICT (user_id) DO UPDATE SET enabled = $2, hour = $3, tz = $4, symbols = $5,
          evening_enabled = $6, evening_hour = $7, weekly_enabled = $8, weekly_hour = $9, event_alert = $10, signal_alert = $11, quiet_enabled = $12, quiet_start = $13, quiet_end = $14, updated_at = NOW()
        """,
        user_id, values["enabled"], values["hour"], values["tz"], json.dumps(values["symbols"]),
        values["evening_enabled"], values["evening_hour"], values["weekly_enabled"], values["weekly_hour"], values["event_alert"], values["signal_alert"],
        values["quiet_enabled"], values["quiet_start"], values["quiet_end"])


async def _claim(pool: Any, user_id: str, local_date: str, kind: str = "morning") -> bool:
    """Atomik: bugün için yalnız ilk çağıran true alır; aynı özet aynı gün iki kez gitmez."""
    enabled_col, _hour_col, last_col = COLUMNS[kind]
    row = await pool.fetchrow(
        f"UPDATE {TABLE} SET {last_col} = $2 WHERE user_id = $1 AND {enabled_col} AND COALESCE({last_col}, '') <> $2 RETURNING user_id", user_id, local_date)
    return row is not None


async def _claim_event(pool: Any, user_id: str, event_at: str) -> bool:
    """Atomik: aynı haber için hatırlatma bir kez gider."""
    row = await pool.fetchrow(
        f"UPDATE {TABLE} SET last_event_alert = $2 WHERE user_id = $1 AND event_alert AND COALESCE(last_event_alert, '') <> $2 RETURNING user_id", user_id, event_at)
    return row is not None


EVENT_LEAD_MINUTES = 60
EVENT_NOTE = {"fomc": "Açıklamadan önce ve sonra fiyat ani oynayabilir.", "cpi": "Veri gelince fiyat ani oynayabilir.", "jobs": "Veri gelince fiyat ani oynayabilir."}


def due_events(now_utc: datetime, lead: int = EVENT_LEAD_MINUTES) -> list[tuple[str, str, str, int]]:
    """Önümüzdeki `lead` dakika içindeki haberler: (at_iso, kind, name, kalan_dk)."""
    out = []
    for at, kind, name in EVENTS:
        minutes = (at - now_utc).total_seconds() / 60
        if 0 < minutes <= lead:
            out.append((at.isoformat(), kind, name, int(minutes)))
    return out


def reminder_text(kind: str, name: str, minutes: int, at: datetime, tz_name: str) -> tuple[str, str]:
    tz = zone(tz_name) or timezone.utc
    when = f"{minutes} dk sonra" if minutes > 1 else "birazdan"
    note = EVENT_NOTE.get(kind, "Haber saatinde fiyat ani oynayabilir.")
    return f"⏰ {when}: {name}", f"{at.astimezone(tz).strftime('%H:%M')} · {note} Bilgi amaçlıdır."


# ---------- Veri ve gönderim ----------
async def fetch_snapshot(app: Any, symbols: list[str], kind: str = "morning") -> list[dict[str, Any]]:
    """morning: 24 saatlik değişim + 1 saatlik RSI. evening: 24 saatlik değişim. weekly: 7 günlük değişim. Veri alınamayan coin atlanır."""
    from .main import market_data_request   # geç içe aktarma: main bu modülü başlangıçta yükler
    tickers: dict[str, Any] = {}
    if kind != "weekly":
        response = await market_data_request(app, "/fapi/v1/ticker/24hr", {})
        response.raise_for_status()
        tickers = {str(row.get("symbol")): row for row in response.json() if isinstance(row, dict)}
    out: list[dict[str, Any]] = []
    for symbol in symbols:
        change: float | None = None
        rsi_value: float | None = None
        if kind == "weekly":
            try:
                klines = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1d", "limit": 8})
                klines.raise_for_status()
                closes = [float(row[4]) for row in klines.json() if isinstance(row, list) and len(row) > 4]
                change = week_change(closes)
            except Exception:  # noqa: BLE001
                change = None
        else:
            ticker = tickers.get(symbol)
            try:
                change = float(ticker["priceChangePercent"]) if ticker else None
            except (KeyError, TypeError, ValueError):
                change = None
            if change is not None and kind == "morning":
                try:
                    klines = await market_data_request(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1h", "limit": 60})
                    klines.raise_for_status()
                    closes = [float(row[4]) for row in klines.json() if isinstance(row, list) and len(row) > 4]
                    rsi_value = compute_rsi(closes) if len(closes) >= 30 else None
                except Exception:  # noqa: BLE001 - RSI yoksa özet yine gider
                    rsi_value = None
        if change is not None:
            out.append({"symbol": symbol, "change": change, "rsi": rsi_value})
    return out


def week_change(closes: list[float]) -> float | None:
    """Son kapanışın 7 gün öncekine göre yüzde değişimi (en az 8 günlük kapanış gerekir)."""
    if len(closes) < 8 or closes[-8] <= 0:
        return None
    return (closes[-1] / closes[-8] - 1) * 100


async def _push(pool: Any, user_id: str, title: str, body: str) -> int:
    from .web_push import configured, send_to_user
    if not configured():
        logger.warning("Sabah özeti hazır ama telefon bildirimi kapalı (VAPID ayarı yok)")
        return 0
    return int(await send_to_user(pool, user_id, "price", title, body, force=True, url="/analyst"))


async def send_digest(app: Any, pool: Any, user_id: str, settings: dict[str, Any], now_utc: datetime, kind: str = "morning") -> int:
    from .watchlist import load as load_watchlist   # hesaptaki güncel takip listesi öncelikli
    try:
        mine = (await load_watchlist(pool, user_id))["symbols"][:MAX_SYMBOLS]
    except Exception:  # noqa: BLE001 - tablo okunamazsa kayıtlı listeye düşer
        mine = []
    rows = await fetch_snapshot(app, effective_symbols(mine or settings["symbols"]), kind)
    title, body = build_digest(rows, todays_events(now_utc, settings["tz"]), kind)
    return await _push(pool, user_id, title, body)


async def run_once(app: Any, now_utc: datetime | None = None) -> int:
    pool = getattr(app.state, "db_pool", None)
    if pool is None:
        return 0
    await ensure_schema(pool)
    now_utc = now_utc or datetime.now(timezone.utc)
    rows = await pool.fetch(
        f"SELECT user_id, {SELECT}, last_sent_date, last_evening_date, last_weekly_date FROM {TABLE} WHERE enabled OR evening_enabled OR weekly_enabled OR event_alert")
    sent = 0
    for row in rows:
        settings = _settings(row)
        local_date = now_utc.astimezone(zone(settings["tz"]) or timezone.utc).date().isoformat()
        for kind in KINDS:
            enabled_col, hour_col, last_col = COLUMNS[kind]
            if not settings[enabled_col]:
                continue
            weekday = WEEKLY_WEEKDAY if kind == "weekly" else None
            if not is_due(now_utc, settings["tz"], settings[hour_col], _get(row, last_col, None), weekday):
                continue
            if not await _claim(pool, str(row["user_id"]), local_date, kind):
                continue
            try:
                await send_digest(app, pool, str(row["user_id"]), settings, now_utc, kind)
                sent += 1
            except Exception:  # noqa: BLE001 - bir özet diğerlerini durdurmaz
                logger.exception("Özet gönderilemedi (%s)", kind)
        if settings["event_alert"] and not settings_quiet(settings, now_utc):
            for event_iso, kind, name, minutes in due_events(now_utc):
                if not await _claim_event(pool, str(row["user_id"]), event_iso):
                    continue
                try:
                    title, body = reminder_text(kind, name, minutes, datetime.fromisoformat(event_iso), settings["tz"])
                    await _push(pool, str(row["user_id"]), title, body)
                    sent += 1
                except Exception:  # noqa: BLE001
                    logger.exception("Haber hatırlatması gönderilemedi")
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
    # Yoksa mevcut değer korunur (eski ekranlar akşam/haftalık ayarı sıfırlamasın).
    evening_enabled: bool | None = None
    evening_hour: int | None = Field(default=None, ge=0, le=23)
    weekly_enabled: bool | None = None
    weekly_hour: int | None = Field(default=None, ge=0, le=23)
    event_alert: bool | None = None
    signal_alert: bool | None = None
    quiet_enabled: bool | None = None
    quiet_start: int | None = Field(default=None, ge=0, le=23)
    quiet_end: int | None = Field(default=None, ge=0, le=23)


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
    user_id = str(user["id"])
    current = await load_settings(pool, user_id)
    values = {"enabled": payload.enabled, "hour": payload.hour, "tz": payload.tz, "symbols": clean_symbols(payload.symbols)}
    for key in ("evening_enabled", "evening_hour", "weekly_enabled", "weekly_hour", "event_alert", "signal_alert", "quiet_enabled", "quiet_start", "quiet_end"):
        given = getattr(payload, key)
        values[key] = current[key] if given is None else given
    await save_settings(pool, user_id, values)
    return await load_settings(pool, user_id)


@router.post("/test")
async def test_route(request: Request, kind: str = "morning") -> Any:
    """Özeti şimdi gönderir (denemek için). Dakikada en çok bir kez. kind: morning | evening | weekly."""
    if kind not in KINDS:
        raise HTTPException(422, "Özet türü geçersiz.")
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
        delivered = await send_digest(request.app, pool, user_id, settings, datetime.now(timezone.utc), kind)
    except Exception as exc:  # noqa: BLE001
        raise HTTPException(502, "Piyasa verisi şu an alınamadı; biraz sonra dene.") from exc
    return {"delivered": delivered, "message": "Özet gönderildi." if delivered else "Özet hazırlandı ama telefona gidemedi: telefon bildirimi açık mı?"}
