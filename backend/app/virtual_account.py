"""Sanal Hesap: KaisTrade'in kendi sanal parasıyla işlem denemesi.

Gerçek para ve borsa emri YOKTUR; canlı motora ve Binance hesabına dokunmaz. Yalnız herkese açık Binance vadeli fiyatları okunur.
Hesap, üyenin kalıcı ayar kaydında (commercial_account_settings → "virtual_account") durur; hesap silinince o da silinir.
Stop, hedef ve tasfiye; hem arka plan döngüsünde hem hesap her okunduğunda 1 dakikalık mumlardan denetlenir,
böylece site kapalıyken ve sunucu yeniden başladıktan sonra da doğru fiyattan kapanır.
"""
from __future__ import annotations

import asyncio
import logging
import re
import time
import uuid
from types import SimpleNamespace
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import account_store as store
from .v22_commercial import authenticated_user_async

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/virtual", tags=["Sanal Hesap"])

KEY = "virtual_account"
START_BALANCE = 10_000.0
FEE_RATE = 0.0005          # açılışta ve kapanışta işlem büyüklüğünün %0,05'i
MIN_SIZE = 10.0
MAX_LEVERAGE = 10
MAX_POSITIONS = 20
HISTORY_LIMIT = 100
LOOP_SECONDS = 20
MINUTE = 60_000
SYMBOL = re.compile(r"^[A-Z0-9]{2,20}USDT$")


def now_ms() -> int:
    return int(time.time() * 1000)


def fresh(resets: int = 0) -> dict[str, Any]:
    return {"balance": START_BALANCE, "positions": [], "history": [], "created_at": now_ms(), "resets": resets}


def direction(position: dict) -> int:
    return 1 if position["side"] == "long" else -1


def liquidation_price(position: dict) -> float:
    return position["entry"] * (1 - direction(position) / position["leverage"])


def pnl_at(position: dict, price: float) -> float:
    """Ayrık teminat: kayıp, işlemin teminatını aşamaz."""
    return max(-position["margin"], (price - position["entry"]) * position["qty"] * direction(position))


def close_position(account: dict, position: dict, price: float, reason: str, at: int) -> dict:
    pnl = pnl_at(position, price)
    fee = 0.0 if reason == "liquidation" else price * position["qty"] * FEE_RATE
    back = max(0.0, position["margin"] + pnl - fee)
    account["balance"] += back
    account["positions"].remove(position)
    record = {"id": position["id"], "symbol": position["symbol"], "side": position["side"], "leverage": position["leverage"],
              "margin": position["margin"], "entry": position["entry"], "exit": price, "reason": reason,
              # Sonuç: açılış ve kapanış ücreti düşülmüş net tutar.
              "pnl": back - position["margin"] - position["fee"], "opened_at": position["opened_at"], "closed_at": at}
    account["history"] = [record, *account["history"]][:HISTORY_LIMIT]
    return record


def trigger(position: dict, low: float, high: float, start: float) -> tuple[float, str] | None:
    """Bir mum (ya da anlık fiyat) içinde kapanış koşulu. Aynı mumda ikisi de olduysa kötü sonuç (stop) sayılır."""
    side = direction(position)
    stop, target = position.get("stop"), position.get("target")
    liq = liquidation_price(position)
    worst = low if side > 0 else high
    best = high if side > 0 else low
    # Fiyata önce hangisi değer: stop, tasfiye fiyatından önceyse stop.
    level, reason = (stop, "stop") if stop is not None and (stop - liq) * side > 0 else (liq, "liquidation")
    if (worst - level) * side <= 0:
        # Fiyat seviyenin ötesinde açıldıysa (boşluk) açılış fiyatından dolar.
        fill = start if reason == "stop" and (start - level) * side < 0 else level
        return fill, reason
    if target is not None and (best - target) * side >= 0:
        return target, "target"
    return None


def settle(account: dict, position_id: str, candles: list[list[float]], price: float | None, now: int) -> None:
    """candles: [açılış_ms, open, high, low]. Yalnız son denetimden SONRA açılmış ve kapanmış mumlar ile anlık fiyat sayılır."""
    position = next((p for p in account["positions"] if p["id"] == position_id), None)
    if position is None:
        return
    for opened, start, high, low in candles:
        if opened < position["checked"] or opened + 2 * MINUTE > now:  # yanıt 60 sn önbellekten gelebilir: mum kesin bitmiş olmalı
            continue
        hit = trigger(position, low, high, start)
        if hit:
            close_position(account, position, hit[0], hit[1], int(opened + MINUTE))
            return
        position["checked"] = int(opened + MINUTE)
    if price:
        hit = trigger(position, price, price, price)
        if hit:
            close_position(account, position, hit[0], hit[1], now)


async def market(app: Any, path: str, params: dict[str, Any]) -> Any:
    from .main import market_data_request  # geç içe aktarma: main bu modülü başlangıçta yükler
    try:
        response = await market_data_request(app, path, params)
        response.raise_for_status()
        return response.json()
    except Exception as exc:  # noqa: BLE001 - ağ, sınır veya geçersiz yanıt
        logger.warning("Sanal hesap piyasa verisi alınamadı type=%s", type(exc).__name__)
        raise HTTPException(503, "Fiyatlar şu an alınamıyor; biraz sonra tekrar dene.") from None


async def prices(app: Any) -> dict[str, float]:
    rows = await market(app, "/fapi/v1/ticker/price", {})
    return {str(r["symbol"]): float(r["price"]) for r in rows if SYMBOL.match(str(r.get("symbol", ""))) and float(r.get("price") or 0) > 0}


async def candles_since(app: Any, symbol: str, since: int, now: int) -> list[list[float]]:
    start = since - since % MINUTE
    out: list[list[float]] = []
    for _ in range(8):  # en çok ~8 gün geriye; döngü normalde her 20 sn'de denetler
        if start + 2 * MINUTE > now:
            break
        rows = await market(app, "/fapi/v1/klines", {"symbol": symbol, "interval": "1m", "startTime": start, "limit": 1000})
        if not rows:
            break
        out.extend([int(r[0]), float(r[1]), float(r[2]), float(r[3])] for r in rows)
        start = int(rows[-1][0]) + MINUTE
        if len(rows) < 1000:
            break
    return out


async def refresh(request: Any, user_id: str, quotes: dict[str, float]) -> dict[str, Any]:
    """Açık işlemleri denetler ve hesabı döndürür (yoksa 10.000 sanal dolarla açar)."""
    doc = await store.read(request, user_id) or {}
    account = doc.get(KEY)
    now = now_ms()
    history: dict[str, list[list[float]]] = {}
    for position in (account or {}).get("positions", []):
        history[position["id"]] = await candles_since(request.app, position["symbol"], position["checked"], now)
    if account is not None:
        # Kilit ve yazma yalnız bir şey değişecekse.
        probe = {**account, "positions": [dict(p) for p in account["positions"]], "history": list(account["history"])}
        for position in account["positions"]:
            settle(probe, position["id"], history[position["id"]], quotes.get(position["symbol"]), now)
        if probe == account:
            return account
    async with store.edit(request, user_id) as locked:
        current = locked.get(KEY) or fresh()
        for position_id, rows in history.items():
            symbol = next((p["symbol"] for p in current["positions"] if p["id"] == position_id), None)
            settle(current, position_id, rows, quotes.get(symbol), now)
        locked[KEY] = current
        return current


def view(account: dict, quotes: dict[str, float]) -> dict[str, Any]:
    positions, open_pnl, locked = [], 0.0, 0.0
    for p in account["positions"]:
        price = quotes.get(p["symbol"], p["entry"])
        pnl = pnl_at(p, price)
        open_pnl += pnl
        locked += p["margin"]
        positions.append({**{k: p[k] for k in ("id", "symbol", "side", "qty", "entry", "leverage", "margin", "stop", "target", "opened_at")},
                          "price": price, "pnl": pnl, "liquidation": liquidation_price(p)})
    wins = sum(1 for r in account["history"] if r["pnl"] > 0)
    closed = len(account["history"])
    return {"balance": account["balance"] + locked + open_pnl, "available": account["balance"], "open_pnl": open_pnl,
            "start_balance": START_BALANCE, "positions": positions, "history": account["history"],
            "stats": {"closed": closed, "wins": wins, "win_rate": wins / closed * 100 if closed else 0.0,
                      "net": sum(r["pnl"] for r in account["history"])},
            "rules": {"fee_rate": FEE_RATE, "max_leverage": MAX_LEVERAGE, "min_size": MIN_SIZE}}


async def snapshot(request: Request, user_id: str, symbol: str | None) -> dict[str, Any]:
    quotes = await prices(request.app)
    account = await refresh(request, user_id, quotes)
    return {**view(account, quotes), "price": quotes.get(symbol or "")}


class OpenOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str = Field(min_length=5, max_length=24)
    side: Literal["long", "short"]
    margin: float = Field(gt=0, le=10_000_000, allow_inf_nan=False)
    leverage: int = Field(ge=1, le=MAX_LEVERAGE)
    stop: float | None = Field(default=None, gt=0, allow_inf_nan=False)
    target: float | None = Field(default=None, gt=0, allow_inf_nan=False)


class CloseOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    id: str = Field(min_length=1, max_length=40)


@router.get("")
async def read_account(request: Request, symbol: str | None = None):
    user = await authenticated_user_async(request)
    return await snapshot(request, user["id"], symbol)


@router.get("/symbols")
async def symbols(request: Request):
    await authenticated_user_async(request)
    return {"symbols": sorted(await prices(request.app))}


@router.post("/open")
async def open_position(order: OpenOrder, request: Request):
    user = await authenticated_user_async(request)
    quotes = await prices(request.app)
    price = quotes.get(order.symbol)
    if price is None:
        raise HTTPException(422, "Bu coin şu an işleme açık değil.")
    side = 1 if order.side == "long" else -1
    size = order.margin * order.leverage
    if size < MIN_SIZE:
        raise HTTPException(422, "İşlem büyüklüğü en az 10 dolar olmalı.")
    if order.stop is not None and (price - order.stop) * side <= 0:
        raise HTTPException(422, "Al işleminde stop fiyatın altında, Sat işleminde üstünde olmalı.")
    if order.target is not None and (order.target - price) * side <= 0:
        raise HTTPException(422, "Al işleminde hedef fiyatın üstünde, Sat işleminde altında olmalı.")
    await refresh(request, user["id"], quotes)
    fee = size * FEE_RATE
    async with store.edit(request, user["id"]) as doc:
        account = doc.get(KEY) or fresh()
        if len(account["positions"]) >= MAX_POSITIONS:
            raise HTTPException(409, "En çok 20 açık işlem olabilir. Önce birini kapat.")
        if order.margin + fee > account["balance"] + 1e-9:
            raise HTTPException(409, "Sanal bakiye yetmiyor. Tutarı küçült.")
        now = now_ms()
        account["balance"] -= order.margin + fee
        account["positions"].append({"id": uuid.uuid4().hex, "symbol": order.symbol, "side": order.side, "qty": size / price,
                                     "entry": price, "leverage": order.leverage, "margin": order.margin, "fee": fee,
                                     "stop": order.stop, "target": order.target, "opened_at": now, "checked": now})
        doc[KEY] = account
    return {**view(account, quotes), "price": price}


@router.post("/close")
async def close(order: CloseOrder, request: Request):
    user = await authenticated_user_async(request)
    quotes = await prices(request.app)
    await refresh(request, user["id"], quotes)
    async with store.edit(request, user["id"]) as doc:
        account = doc.get(KEY) or fresh()
        position = next((p for p in account["positions"] if p["id"] == order.id), None)
        if position is None:
            raise HTTPException(409, "Bu işlem zaten kapanmış.")
        price = quotes.get(position["symbol"])
        if price is None:
            raise HTTPException(503, "Fiyatlar şu an alınamıyor; biraz sonra tekrar dene.")
        close_position(account, position, price, "manual", now_ms())
        doc[KEY] = account
    return {**view(account, quotes), "price": None}


@router.post("/reset")
async def reset(request: Request):
    user = await authenticated_user_async(request)
    quotes = await prices(request.app)
    async with store.edit(request, user["id"]) as doc:
        account = doc[KEY] = fresh(int((doc.get(KEY) or {}).get("resets", 0)) + 1)
    return {**view(account, quotes), "price": None}


async def open_account_ids(app: Any) -> list[str]:
    pool = getattr(app.state, "db_pool", None)
    if pool is not None:
        rows = await pool.fetch(
            """SELECT user_id FROM commercial_account_settings
               WHERE jsonb_typeof(payload->'virtual_account'->'positions') = 'array'
                 AND payload->'virtual_account'->'positions' <> '[]'::jsonb""")
        return [str(r["user_id"]) for r in rows]
    request = SimpleNamespace(app=app)
    if not store.local_path(request).exists():
        return []
    db = store.connection(request)
    try:
        rows = db.execute("""SELECT user_id FROM commercial_account_settings
                             WHERE json_array_length(payload, '$.virtual_account.positions') > 0""").fetchall()
    finally:
        db.close()
    return [str(r[0]) for r in rows]


async def run_once(app: Any) -> int:
    ids = await open_account_ids(app)
    if not ids:
        return 0
    quotes = await prices(app)
    request = SimpleNamespace(app=app)
    for user_id in ids:
        try:
            await refresh(request, user_id, quotes)
        except Exception as exc:  # noqa: BLE001 - bir hesap diğerlerini durdurmaz
            logger.warning("Sanal hesap denetimi bu hesabı atladı type=%s", type(exc).__name__)
    return len(ids)


async def settle_loop(app: Any) -> None:
    await asyncio.sleep(25)
    while True:
        try:
            await run_once(app)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.warning("Sanal hesap turu atlandı type=%s", type(exc).__name__)
        await asyncio.sleep(LOOP_SECONDS)
