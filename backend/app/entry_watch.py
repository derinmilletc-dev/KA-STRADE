"""Giriş fırsatı alarmı (SALT OKUNUR: emir göndermez, yalnız bildirir).

Kullanıcı izleme listesine coin ekler; döngü ~90 sn'de bir o coinin yorumunu hesaplar. Aşağıdakilerin HEPSİ birlikte olunca
BİR kez bildirir: 15 dk veya 1 saatte hacimli kırılım (ya da ters tuzak) + yorumun aynı yöne eğilmesi + zaman dilimleri arasında
çelişki olmaması + en az 3 zaman diliminin aynı yönde olması. Bildirim bir emir önerisi değil, "bakmaya değer" haberidir."""

from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from typing import Any

from . import coin_extras, coin_read, coin_read_service

logger = logging.getLogger(__name__)

TABLE = "kaistrade_entry_watch"
INTERVAL_SECONDS = 90
COOLDOWN_SECONDS = 1800
MAX_PER_USER = 12
DIRECTIONS = ("both", "long", "short")
_SCHEMA_DONE: set[int] = set()
UP_KINDS = ("breakout_up", "bear_trap")
DOWN_KINDS = ("breakout_down", "bull_trap")


async def ensure_schema(pool: Any) -> None:
    if id(pool) in _SCHEMA_DONE:
        return
    await pool.execute(
        f"""
        CREATE TABLE IF NOT EXISTS {TABLE} (
          id BIGSERIAL PRIMARY KEY,
          user_id TEXT NOT NULL,
          symbol TEXT NOT NULL,
          direction TEXT NOT NULL DEFAULT 'both',
          active_keys TEXT NOT NULL DEFAULT '',
          last_push_at TIMESTAMPTZ,
          created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
          UNIQUE (user_id, symbol)
        )
        """)
    _SCHEMA_DONE.add(id(pool))


def reset_schema_cache() -> None:
    _SCHEMA_DONE.clear()


def normalize(symbol: Any, direction: Any) -> dict[str, str] | None:
    sym = coin_read_service.valid_symbol(symbol)
    if sym is None:
        return None
    return {"symbol": sym, "direction": direction if direction in DIRECTIONS else "both"}


def detect(data: dict[str, Any], direction: str = "both") -> dict[str, dict[str, Any]]:
    """Şu an sağlanan fırsatlar: {anahtar: {side, tf, text, plan}}. Saf hesap."""
    summary = data.get("summary") or {}
    if summary.get("conflict") or summary.get("lean") not in ("LONG", "SHORT"):
        return {}
    lean = summary["lean"]
    if direction in ("long", "short") and lean != direction.upper():
        return {}
    alignment = summary["alignment"]
    agree = alignment["up"] if lean == "LONG" else alignment["down"]
    if agree < 3:
        return {}
    kinds = UP_KINDS if lean == "LONG" else DOWN_KINDS
    out: dict[str, dict[str, Any]] = {}
    reads = {r["tf"]: r for r in data.get("timeframes", [])}
    for tf in ("15m", "1h"):
        r = reads.get(tf)
        if not r or r["event"] not in kinds or not r["volume_spike"]:
            continue
        plan = coin_extras.trade_plan(lean, data["price"], data["levels"], data.get("atr"), summary["confidence"])
        label = coin_read.EVENT_NAME[r["event"]]
        text = f"{r['label']} grafikte hacimli {label}, {agree}/{alignment['total']} zaman dilimi aynı yönde."
        if plan:
            text += f" Düşünülebilecek stop {coin_read.price_text(plan['stop'])}, ilk hedef {coin_read.price_text(plan['targets'][0]['price'])} (1:{coin_read.tr_num(plan['rr'])})."
        out[f"{tf}:{r['event']}:{lean}"] = {"side": lean, "tf": tf, "text": text, "plan": plan}
    return out


NEAR_ARM_PCT = 0.4
NEAR_RELEASE_PCT = 1.0
NEAR_COOLDOWN_SECONDS = 4 * 3600  # aynı coin için iki "yaklaşıyor" bildirimi arası en az 4 saat
NEAR_USER_GAP_SECONDS = 30 * 60   # aynı kullanıcıya iki "yaklaşıyor" bildirimi arası en az 30 dk (hangi coin olursa olsun)
COOL_PREFIX = "ncool:"
_USER_NEAR_LAST: dict[str, float] = {}


def near_cooled(keys: list[str], user_id: str, now: datetime) -> bool:
    """Yaklaşma bildirimi şimdi gönderilebilir mi? Coin başına 4 saat ve kullanıcı başına 30 dk bekleme."""
    stamp = next((k[len(COOL_PREFIX):] for k in keys if k.startswith(COOL_PREFIX)), "")
    try:
        last = float(stamp)
    except ValueError:
        last = 0.0
    if now.timestamp() - last < NEAR_COOLDOWN_SECONDS:
        return False
    return now.timestamp() - _USER_NEAR_LAST.get(user_id, 0.0) >= NEAR_USER_GAP_SECONDS


def detect_near(data: dict[str, Any], active: list[str]) -> dict[str, dict[str, Any]]:
    """Fiyat en yakın destek/dirence yaklaştı mı? {anahtar: {side, level, dist_pct, text}}. Saf hesap.
    Anahtar seviye fiyatını taşır; bölgeye %0.4'te girer, %1'den uzaklaşınca yeniden silahlanır (sınırda gidip gelince tekrar çalmaz)."""
    price = data.get("price")
    if not isinstance(price, (int, float)) or price <= 0:
        return {}
    out: dict[str, dict[str, Any]] = {}
    for side, name in (("support", "destek"), ("resistance", "direnç")):
        levels = [lv for lv in (data.get("levels") or {}).get(side, []) if isinstance(lv.get("price"), (int, float)) and lv["price"] > 0]
        if not levels:
            continue
        lv = min(levels, key=lambda item: abs(item["price"] - price))
        dist = abs(lv["price"] - price) / price * 100
        key = f"near:{side}:{coin_read.price_text(lv['price'])}"
        limit = NEAR_RELEASE_PCT if key in active else NEAR_ARM_PCT
        if dist > limit:
            continue
        verb = "desteğine yaklaşıyor" if side == "support" else "direncine yaklaşıyor"
        text = (f"Fiyat {coin_read.price_text(lv['price'])} {name} bölgesine %{coin_read.tr_num(round(dist, 2))} uzakta. "
                f"Burada tepki ya da kırılım olabilir; önce grafiğe bak, karar senin.")
        out[key] = {"side": side, "level": lv["price"], "dist_pct": dist, "text": text, "verb": verb}
    return out


def near_message(symbol: str, found: dict[str, Any], keys: list[str]) -> tuple[str, str]:
    first = found[sorted(keys)[0]]
    return f"📍 {symbol} {first['verb']}", first["text"]


def plan_push(active: list[str], found: dict[str, Any], last_push_at: datetime | None, now: datetime) -> tuple[list[str], list[str]]:
    new = [k for k in found if k not in active]
    cooled = last_push_at is None or (now - last_push_at).total_seconds() >= COOLDOWN_SECONDS
    send = new if new and cooled else []
    return send, sorted((set(active) & set(found)) | set(send))


def message(symbol: str, found: dict[str, Any], keys: list[str]) -> tuple[str, str]:
    first = found[sorted(keys)[0]]
    side = "LONG" if first["side"] == "LONG" else "SHORT"
    return f"🎯 {symbol} için {side} fırsatı oluştu", first["text"] + " Karar senin; önce grafiğe bak."


def _row(row: Any) -> dict[str, Any]:
    return {"id": int(row["id"]), "symbol": str(row["symbol"]), "direction": str(row["direction"]),
            "active_keys": [k for k in str(row["active_keys"] or "").split(",") if k], "last_push_at": row["last_push_at"]}


async def list_watch(pool: Any, user_id: str) -> list[dict[str, Any]]:
    await ensure_schema(pool)
    rows = await pool.fetch(f"SELECT id, symbol, direction, active_keys, last_push_at FROM {TABLE} WHERE user_id = $1 ORDER BY id", user_id)
    return [_row(r) for r in rows]


async def upsert(pool: Any, user_id: str, data: dict[str, str]) -> dict[str, Any]:
    await ensure_schema(pool)
    count = await pool.fetchval(f"SELECT COUNT(*) FROM {TABLE} WHERE user_id = $1 AND symbol <> $2", user_id, data["symbol"])
    if int(count or 0) >= MAX_PER_USER:
        raise ValueError(f"En fazla {MAX_PER_USER} coin izlenebilir.")
    row = await pool.fetchrow(
        f"""
        INSERT INTO {TABLE} (user_id, symbol, direction) VALUES ($1, $2, $3)
        ON CONFLICT (user_id, symbol) DO UPDATE SET direction = EXCLUDED.direction, active_keys = ''
        RETURNING id, symbol, direction, active_keys, last_push_at
        """, user_id, data["symbol"], data["direction"])
    return _row(row)


async def delete(pool: Any, user_id: str, symbol: str) -> bool:
    await ensure_schema(pool)
    return str(await pool.execute(f"DELETE FROM {TABLE} WHERE user_id = $1 AND symbol = $2", user_id, symbol)).endswith(" 1")


async def _push(pool: Any, user_id: str, title: str, body: str, url: str) -> None:
    from .web_push import configured, send_to_user
    if not configured():
        logger.warning("Giriş fırsatı çaldı ama telefon bildirimi kapalı (VAPID ayarı yok)")
        return
    if not await send_to_user(pool, user_id, "read", title, body, force=True, url=url):
        logger.warning("Giriş fırsatı bildirimi hiçbir cihaza gitmedi")


async def run_once(app: Any, now: datetime | None = None) -> int:
    pool = getattr(app.state, "db_pool", None)
    if pool is None:
        return 0
    await ensure_schema(pool)
    now = now or datetime.now(timezone.utc)
    rows = await pool.fetch(f"SELECT id, user_id, symbol, direction, active_keys, last_push_at FROM {TABLE}")
    watches = [{**_row(r), "user_id": str(r["user_id"])} for r in rows]
    cache: dict[str, dict[str, Any] | None] = {}
    sent = 0
    for w in watches:
        sym = w["symbol"]
        if sym not in cache:
            try:
                cache[sym] = await coin_read_service.read(app, sym, with_futures=False, tfs=coin_read_service.ALARM_TFS)
            except Exception as exc:  # noqa: BLE001
                logger.info("Giriş fırsatı %s için veri alamadı (%s)", sym, type(exc).__name__)
                cache[sym] = None
        data = cache[sym]
        if data is None:
            continue
        held = [k for k in w["active_keys"] if not k.startswith(("near:", COOL_PREFIX))]
        near_held = [k for k in w["active_keys"] if k.startswith("near:")]
        cool_keys = [k for k in w["active_keys"] if k.startswith(COOL_PREFIX)]
        found = detect(data, w["direction"])
        send, next_keys = plan_push(held, found, w["last_push_at"], now)
        near = detect_near(data, near_held)
        near_send = [k for k in near if k not in near_held]
        if near_send and not near_cooled(w["active_keys"], w["user_id"], now):
            near_send = []  # bekleme süresinde: sessiz kal, seviye yakınken ve süre dolunca bir kez haber verilir
        near_next = sorted(set(near_held) & set(near) | set(near_send))
        stored = ",".join(next_keys + near_next + cool_keys)
        pushed = False
        if send:
            title, body = message(sym, found, send)
            try:
                await _push(pool, w["user_id"], title, body, "/master-trade")
                sent += 1
                pushed = True
            except Exception as exc:  # noqa: BLE001
                logger.warning("Giriş fırsatı bildirimi gönderilemedi (%s)", type(exc).__name__)
                continue
        if near_send:
            title, body = near_message(sym, near, near_send)
            try:
                await _push(pool, w["user_id"], title, body, "/analyst")
                sent += 1
                _USER_NEAR_LAST[w["user_id"]] = now.timestamp()
                stored = ",".join(next_keys + near_next + [f"{COOL_PREFIX}{int(now.timestamp())}"])
            except Exception as exc:  # noqa: BLE001
                logger.warning("Yaklaşma bildirimi gönderilemedi (%s)", type(exc).__name__)
                near_next = [k for k in near_next if k not in near_send]
                stored = ",".join(next_keys + near_next + cool_keys)
        if pushed:
            await pool.execute(f"UPDATE {TABLE} SET active_keys = $2, last_push_at = $3 WHERE id = $1", w["id"], stored, now)
        elif sorted(w["active_keys"]) != sorted(stored.split(",") if stored else []):
            await pool.execute(f"UPDATE {TABLE} SET active_keys = $2 WHERE id = $1", w["id"], stored)
    return sent


async def watch_loop(app: Any) -> None:
    await asyncio.sleep(45)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception:
            logger.exception("Giriş fırsatı alarm turu başarısız")
        await asyncio.sleep(INTERVAL_SECONDS)
