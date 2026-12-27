"""Sanal borsa: Binance demo anahtarı olmayan üye, AYNI demo ekranında 10.000 sanal USDT ile işlem yapar.

Demo motoru Binance'e her zamanki isteklerini gönderir; anahtar "sanal" ise istekler ağa çıkmadan burada yanıtlanır.
Gerçek para ve borsa emri yoktur, canlı motora dokunmaz; yalnız herkese açık vadeli fiyatları okunur.
Hesap üyenin kalıcı ayar kaydında ("virtual_exchange") durur, hesap silinince o da silinir.
"""
from __future__ import annotations

import asyncio
import logging
import secrets
import time
from decimal import Decimal
from types import SimpleNamespace
from typing import Any

import httpx
from fastapi import APIRouter, HTTPException, Request

from . import account_store as store
from .binance_ticker_stream import TICKER_STREAM
from .v22_commercial import authenticated_user_async

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/virtual", tags=["Sanal Hesap"])

KEY = "virtual_exchange"
# Süreç başına gizli ön ek: kimse bu metni anahtar diye yazarak başkasının sanal hesabına erişemez.
TOKEN = "KAISVIRTUAL" + secrets.token_hex(16)
START_BALANCE = Decimal("10000")
FEE = Decimal("0.0005")
MAX_LEVERAGE = 50
ORDER_HISTORY = 200
MINUTE = 60_000
SETTLE_EVERY = 3.0
LOOP_SECONDS = 15
ON_CACHE_SECONDS = 30.0

_APP: Any = None
_ON: dict[str, tuple[float, bool]] = {}
_SETTLED: dict[str, float] = {}


def bind(application: Any) -> None:
    global _APP
    _APP = application


def is_virtual(api_key: str) -> bool:
    return api_key.startswith(TOKEN + ":")


def now_ms() -> int:
    return int(time.time() * 1000)


def D(value: Any) -> Decimal:
    return Decimal(str(value))


def text(value: Decimal) -> str:
    out = format(value.normalize(), "f")
    return "0" if out in {"-0", ""} else out


def fresh(on: bool = True) -> dict[str, Any]:
    return {"on": on, "balance": text(START_BALANCE), "positions": {}, "leverage": {}, "orders": [], "algos": [],
            "trades": [], "next_id": 1, "checked": {}, "created_at": now_ms()}


class Reject(Exception):
    """Borsanın vereceği ret: (kod, mesaj)."""

    def __init__(self, code: int, message: str) -> None:
        super().__init__(message)
        self.code = code


# --- Eşleştirme (saf işlevler) ---------------------------------------------------------------------------------------

def take_id(account: dict) -> int:
    value = account["next_id"]
    account["next_id"] = value + 1
    return value


# Tek yön modunda pozisyon anahtarı coinin adıdır ("BTCUSDT", taraf "BOTH"). Hedge modunda aynı coinde
# iki ayrı pozisyon durur: "BTCUSDT|LONG" ve "BTCUSDT|SHORT". Hedge varsayılan olarak kapalıdır.

def position_key(symbol: str, position_side: str = "BOTH") -> str:
    return symbol if position_side == "BOTH" else f"{symbol}|{position_side}"


def key_parts(key: str) -> tuple[str, str]:
    symbol, _, position_side = key.partition("|")
    return symbol, position_side or "BOTH"


def leverage_of(account: dict, symbol: str) -> int:
    return int(account["leverage"].get(symbol, 20))


def position_qty(account: dict, symbol: str, position_side: str = "BOTH") -> Decimal:
    return D(account["positions"].get(position_key(symbol, position_side), {}).get("qty", "0"))


def upnl(position: dict, mark: Decimal) -> Decimal:
    return (mark - D(position["entry"])) * D(position["qty"])


def margin_used(account: dict, prices: dict[str, Decimal]) -> Decimal:
    total = Decimal(0)
    for position in account["positions"].values():
        total += abs(D(position["qty"])) * D(position["entry"]) / D(position["leverage"])
    for order in account["orders"]:
        if order["status"] == "NEW" and not order["reduceOnly"]:
            total += D(order["origQty"]) * D(order["price"]) / D(leverage_of(account, order["symbol"]))
    return total


def available(account: dict, prices: dict[str, Decimal]) -> Decimal:
    loss = sum((min(Decimal(0), upnl(p, prices.get(key_parts(k)[0], D(p["entry"])))) for k, p in account["positions"].items()),
               Decimal(0))
    return max(Decimal(0), D(account["balance"]) - margin_used(account, prices) + loss)


def liquidation_price(position: dict) -> Decimal:
    side = 1 if D(position["qty"]) > 0 else -1
    return D(position["entry"]) * (1 - Decimal(side) / D(position["leverage"]))


def apply_fill(account: dict, symbol: str, side: str, qty: Decimal, price: Decimal, at: int,
               fee_rate: Decimal = FEE, order: dict | None = None) -> Decimal:
    """Dolumu pozisyona işler; gerçekleşen kâr/zararı döndürür."""
    signed = qty if side == "BUY" else -qty
    position_side = order.get("positionSide", "BOTH") if order else "BOTH"
    key = position_key(symbol, position_side)
    position = account["positions"].get(key)
    held = D(position["qty"]) if position else Decimal(0)
    entry = D(position["entry"]) if position else price
    realized = Decimal(0)
    closing = min(abs(signed), abs(held)) if held * signed < 0 else Decimal(0)
    if closing:
        realized = (price - entry) * closing * (1 if held > 0 else -1)
        # Ayrık teminat: kayıp, kapatılan bölümün teminatını aşamaz.
        realized = max(realized, -closing * entry / D(position["leverage"]))
    fee = qty * price * fee_rate
    account["balance"] = text(max(Decimal(0), D(account["balance"]) + realized - fee))
    after = held + signed
    if after == 0:
        account["positions"].pop(key, None)
        # Yalnız kapanan tarafın koruma ve azaltma emirleri düşer; karşı taraftakiler kalır.
        for algo in account["algos"]:
            if algo["symbol"] == symbol and algo.get("positionSide", "BOTH") == position_side and algo["algoStatus"] == "NEW":
                algo["algoStatus"] = "EXPIRED"
        for resting in account["orders"]:
            if resting["symbol"] == symbol and resting.get("positionSide", "BOTH") == position_side \
                    and resting["status"] == "NEW" and resting["reduceOnly"]:
                resting["status"] = "EXPIRED"
    else:
        if held == 0 or held * after < 0:
            new_entry, since = price, at
        elif abs(after) > abs(held):
            new_entry, since = (entry * abs(held) + price * qty) / abs(after), at
        else:
            new_entry, since = entry, position["since"]
        account["positions"][key] = {"qty": text(after), "entry": text(new_entry), "since": since,
                                        "leverage": leverage_of(account, symbol) if held == 0 or held * after < 0 else position["leverage"]}
    account["trades"] = [{"id": take_id(account), "symbol": symbol, "side": side, "qty": text(qty), "price": text(price),
                          "realizedPnl": text(realized), "commission": text(fee), "commissionAsset": "USDT", "time": at,
                          "orderId": order["orderId"] if order else 0, "clientOrderId": order["clientOrderId"] if order else "",
                          "orderType": order["type"] if order else "LIQUIDATION", "reduceOnly": bool(order and order["reduceOnly"]),
                          "positionSide": position_side},
                         *account["trades"]][:ORDER_HISTORY]
    return realized


def reducible(account: dict, symbol: str, side: str, position_side: str = "BOTH") -> Decimal:
    held = position_qty(account, symbol, position_side)
    return abs(held) if (held > 0 and side == "SELL") or (held < 0 and side == "BUY") else Decimal(0)


def fill_order(account: dict, order: dict, price: Decimal, at: int) -> None:
    qty = D(order["origQty"])
    if order["reduceOnly"]:
        qty = min(qty, reducible(account, order["symbol"], order["side"], order.get("positionSide", "BOTH")))
        if not qty:
            order["status"] = "EXPIRED"
            return
    order.update(status="FILLED", executedQty=text(qty), cumQty=text(qty), avgPrice=text(price),
                 cumQuote=text(qty * price), updateTime=at)
    apply_fill(account, order["symbol"], order["side"], qty, price, at, order=order)


def increase_cost(account: dict, symbol: str, side: str, qty: Decimal, price: Decimal,
                  position_side: str = "BOTH") -> Decimal:
    """Pozisyonu büyüten bölümün teminat + ücreti."""
    extra = max(Decimal(0), qty - reducible(account, symbol, side, position_side))
    return extra * price / D(leverage_of(account, symbol)) + extra * price * FEE


def checked_position_side(account: dict, params: dict) -> str:
    position_side = str(params.get("positionSide") or "BOTH").upper()
    allowed = {"LONG", "SHORT"} if account.get("hedge") else {"BOTH"}
    if position_side not in allowed:
        raise Reject(-4061, "Emrin pozisyon tarafı hesabın moduyla uyuşmuyor.")
    return position_side


def place_order(account: dict, params: dict, price: Decimal, prices: dict[str, Decimal]) -> dict:
    symbol, side, kind = str(params["symbol"]), str(params["side"]), str(params.get("type", "MARKET"))
    qty = D(params.get("quantity") or "0")
    reduce_only = str(params.get("reduceOnly", "false")).lower() == "true"
    if qty <= 0:
        raise Reject(-4003, "Miktar sıfırdan büyük olmalı.")
    position_side = checked_position_side(account, params)
    if position_side != "BOTH" and side == ("SELL" if position_side == "LONG" else "BUY"):
        # Hedge modunda kapatan yöndeki emir her zaman yalnız azaltır; karşı tarafı açmaz.
        reduce_only = True
    client_id = str(params.get("newClientOrderId") or f"v{take_id(account)}")
    if any(o["clientOrderId"] == client_id for o in account["orders"]):
        raise Reject(-4116, "Bu emir zaten gönderilmiş.")
    if reduce_only and not reducible(account, symbol, side, position_side):
        raise Reject(-2022, "Azaltılacak açık pozisyon yok.")
    limit = D(params["price"]) if kind == "LIMIT" else price
    if not reduce_only and increase_cost(account, symbol, side, qty, limit, position_side) > available(account, prices):
        raise Reject(-2019, "Sanal hesapta yeterli teminat yok.")
    now = now_ms()
    order = {"orderId": take_id(account), "clientOrderId": client_id, "symbol": symbol, "side": side, "type": kind,
             "origType": kind, "status": "NEW", "price": text(limit) if kind == "LIMIT" else "0", "avgPrice": "0",
             "origQty": text(qty), "executedQty": "0", "cumQty": "0", "cumQuote": "0", "reduceOnly": reduce_only,
             "closePosition": False, "positionSide": position_side, "timeInForce": str(params.get("timeInForce") or "GTC"),
             "goodTillDate": int(params.get("goodTillDate") or 0), "time": now, "updateTime": now}
    account["orders"].insert(0, order)
    open_orders = [o for o in account["orders"] if o["status"] == "NEW"]
    closed = [o for o in account["orders"] if o["status"] != "NEW"][:ORDER_HISTORY]
    account["orders"] = sorted(open_orders + closed, key=lambda o: -o["orderId"])
    if kind == "MARKET":
        fill_order(account, order, price, now)
    elif (side == "BUY" and price <= limit) or (side == "SELL" and price >= limit):
        fill_order(account, order, price, now)
    return order


def would_trigger(side: str, kind: str, trigger: Decimal, low: Decimal, high: Decimal) -> bool:
    down = (kind == "STOP_MARKET") == (side == "SELL")
    return low <= trigger if down else high >= trigger


def place_algo(account: dict, params: dict, price: Decimal) -> dict:
    symbol, side, kind = str(params["symbol"]), str(params["side"]), str(params["type"])
    trigger = D(params["triggerPrice"])
    if would_trigger(side, kind, trigger, price, price):
        raise Reject(-2021, "Order would immediately trigger.")
    position_side = checked_position_side(account, params)
    now = now_ms()
    algo = {"algoId": take_id(account), "clientAlgoId": str(params.get("clientAlgoId") or f"va{now}"), "algoType": "CONDITIONAL",
            "symbol": symbol, "side": side, "type": kind, "orderType": kind, "positionSide": position_side, "algoStatus": "NEW",
            "triggerPrice": text(trigger), "quantity": str(params.get("quantity") or "0"),
            "closePosition": str(params.get("closePosition", "false")).lower() == "true",
            "reduceOnly": str(params.get("reduceOnly", "false")).lower() == "true",
            "workingType": str(params.get("workingType") or "MARK_PRICE"), "createTime": now}
    live = [a for a in account["algos"] if a["algoStatus"] == "NEW"]
    done = [a for a in account["algos"] if a["algoStatus"] != "NEW"][:ORDER_HISTORY]
    account["algos"] = [algo, *live, *done]
    return algo


def fire_algo(account: dict, algo: dict, at: int) -> None:
    position_side = algo.get("positionSide", "BOTH")
    held = reducible(account, algo["symbol"], algo["side"], position_side)
    qty = held if algo["closePosition"] else min(held, D(algo["quantity"]))
    if not qty:
        return
    algo["algoStatus"] = "FINISHED"
    price = D(algo["triggerPrice"])
    # Binance'te tetiklenen koşullu emir normal bir emre dönüşür; aynı kayıt burada da tutulur.
    now_id = take_id(account)
    order = {"orderId": now_id, "clientOrderId": algo["clientAlgoId"], "symbol": algo["symbol"], "side": algo["side"],
             "type": "MARKET", "origType": algo["type"], "status": "FILLED", "price": "0", "avgPrice": text(price),
             "origQty": text(qty), "executedQty": text(qty), "cumQty": text(qty), "cumQuote": text(qty * price),
             "reduceOnly": True, "closePosition": algo["closePosition"], "positionSide": position_side, "timeInForce": "GTC",
             "goodTillDate": 0, "time": at, "updateTime": at}
    account["orders"].insert(0, order)
    algo["actualOrderId"] = now_id
    apply_fill(account, algo["symbol"], algo["side"], qty, price, at, order=order)


def step(account: dict, symbol: str, low: Decimal, high: Decimal, start: int, at: int) -> None:
    """Bir fiyat aralığı (mum ya da anlık fiyat): dolumlar, stoplar, tasfiye, hedefler. Yalnız önceden var olanlar."""
    for order in [o for o in account["orders"] if o["symbol"] == symbol and o["status"] == "NEW" and o["time"] <= start]:
        if order["goodTillDate"] and at >= order["goodTillDate"]:
            order["status"] = "EXPIRED"
            continue
        limit = D(order["price"])
        if (order["side"] == "BUY" and low <= limit) or (order["side"] == "SELL" and high >= limit):
            fill_order(account, order, limit, at)

    def armed(kind: str) -> list[dict]:
        return [a for a in account["algos"] if a["symbol"] == symbol and a["type"] == kind and a["algoStatus"] == "NEW"
                and a["createTime"] <= start]

    # Aynı mumda hem stop hem hedef olduysa kötü sonuç (stop) sayılır.
    for algo in armed("STOP_MARKET"):
        if algo["algoStatus"] == "NEW" and would_trigger(algo["side"], algo["type"], D(algo["triggerPrice"]), low, high):
            fire_algo(account, algo, at)
    for key, position in list(account["positions"].items()):
        name, position_side = key_parts(key)
        if name != symbol or position["since"] > start:
            continue
        liq, is_long = liquidation_price(position), D(position["qty"]) > 0
        if (is_long and low <= liq) or (not is_long and high >= liq):
            qty, side = abs(D(position["qty"])), "SELL" if is_long else "BUY"
            if position_side == "BOTH":
                apply_fill(account, symbol, side, qty, liq, at, Decimal(0))
            else:
                forced = {"orderId": 0, "clientOrderId": "", "type": "LIQUIDATION", "reduceOnly": False, "positionSide": position_side}
                apply_fill(account, symbol, side, qty, liq, at, Decimal(0), order=forced)
    targets = armed("TAKE_PROFIT_MARKET")
    for algo in sorted(targets, key=lambda a: D(a["triggerPrice"]), reverse=bool(targets) and targets[0]["side"] == "BUY"):
        if algo["algoStatus"] == "NEW" and would_trigger(algo["side"], algo["type"], D(algo["triggerPrice"]), low, high):
            fire_algo(account, algo, at)


def watched(account: dict) -> set[str]:
    return ({key_parts(key)[0] for key in account["positions"]}
            | {o["symbol"] for o in account["orders"] if o["status"] == "NEW"}
            | {a["symbol"] for a in account["algos"] if a["algoStatus"] == "NEW"})


def settle(account: dict, candles: dict[str, list], prices: dict[str, Decimal], now: int) -> None:
    for symbol in watched(account):
        checked = int(account["checked"].get(symbol, 0))
        for row in candles.get(symbol, []):
            opened = int(row[0])
            if opened + MINUTE <= checked or opened + MINUTE > now:
                continue
            step(account, symbol, D(row[3]), D(row[2]), opened, opened + MINUTE)
        price = prices.get(symbol)
        if price is not None:
            step(account, symbol, price, price, now, now)
        account["checked"][symbol] = now


# --- Fiyatlar ve depo -------------------------------------------------------------------------------------------------

async def market(application: Any, path: str, params: dict[str, Any]) -> Any:
    from .main import market_data_request

    try:
        response = await market_data_request(application, path, params, source="virtual")
    except (httpx.HTTPError, RuntimeError):
        response = None
    if response is not None and response.status_code < 400:
        return response.json()
    # Tek coinin fiyatı REST'ten alınamazsa (Binance sınırı/kesintisi) canlı yayından verilir: emir boşuna düşmesin.
    quote = streamed_quote(path, params)
    if quote is None:
        raise Reject(-1001, "Piyasa verisi şu an alınamıyor.")
    return quote


def streamed_quote(path: str, params: dict[str, Any]) -> dict[str, str] | None:
    """Canlı yayındaki son fiyat; yalnız tek coin fiyat istekleri için ve yayın tazeyse."""
    symbol = str(params.get("symbol") or "")
    if not symbol or path not in {"/fapi/v1/ticker/price", "/fapi/v1/ticker/bookTicker"}:
        return None
    TICKER_STREAM.ensure_started()
    seen = TICKER_STREAM.last_message_at
    if seen is None or time.monotonic() - seen >= 3:
        return None
    for row in TICKER_STREAM.snapshot() or []:
        if row.get("symbol") == symbol and D(row.get("lastPrice") or 0) > 0:
            price = str(row["lastPrice"])
            return {"symbol": symbol, "price": price} if path.endswith("price") else {"symbol": symbol, "bidPrice": price, "askPrice": price}
    return None


async def all_prices(application: Any) -> dict[str, Decimal]:
    # Bütün fiyatlar zaten canlı yayından geliyor; yayın sağlıklıysa tarayıcı kuyruğunda beklenmez.
    seen = TICKER_STREAM.last_message_at
    live = TICKER_STREAM.snapshot() if seen is not None and time.monotonic() - seen < 3 else None
    if live is not None:
        return {row["symbol"]: D(row["lastPrice"]) for row in live if D(row["lastPrice"]) > 0}
    rows = await market(application, "/fapi/v1/ticker/price", {})
    return {str(r["symbol"]): D(r["price"]) for r in rows if D(r["price"]) > 0}


async def candles_for(application: Any, account: dict, now: int) -> dict[str, list]:
    out: dict[str, list] = {}
    for symbol in watched(account):
        since = int(account["checked"].get(symbol, 0)) or now
        start = (since // MINUTE) * MINUTE
        rows: list = []
        # En çok ~5 gün geriye bakılır (8 × 1000 dakikalık mum).
        for _ in range(8):
            if start + MINUTE > now:
                break
            batch = await market(application, "/fapi/v1/klines",
                                 {"symbol": symbol, "interval": "1m", "startTime": start, "limit": 1000})
            if not batch:
                break
            rows.extend(batch)
            start = int(batch[-1][0]) + MINUTE
            if len(batch) < 1000:
                break
        out[symbol] = rows
    return out


def _request(application: Any) -> Any:
    return SimpleNamespace(app=application)


async def load(application: Any, user_id: str) -> dict | None:
    doc = await store.read(_request(application), user_id) or {}
    return doc.get(KEY)


async def refresh(application: Any, user_id: str, *, force: bool = False) -> tuple[dict, dict[str, Decimal]]:
    """Hesabı güncel fiyatlarla denetler ve döndürür."""
    account = await load(application, user_id) or fresh(False)
    prices = await all_prices(application)
    if not watched(account) or (not force and time.monotonic() - _SETTLED.get(user_id, 0) < SETTLE_EVERY):
        return account, prices
    now = now_ms()
    candles = await candles_for(application, account, now)
    async with store.edit(_request(application), user_id) as doc:
        account = doc.get(KEY) or account
        settle(account, candles, prices, now)
        doc[KEY] = account
    _SETTLED[user_id] = time.monotonic()
    return account, prices


# --- Binance yanıtları ------------------------------------------------------------------------------------------------

def account_payload(account: dict, prices: dict[str, Decimal], user_id: str) -> dict:
    open_pnl = sum((upnl(p, prices.get(key_parts(k)[0], D(p["entry"]))) for k, p in account["positions"].items()), Decimal(0))
    wallet = D(account["balance"])
    return {"uid": f"virtual-{user_id}", "totalWalletBalance": text(wallet), "availableBalance": text(available(account, prices)),
            "totalMarginBalance": text(wallet + open_pnl), "totalUnrealizedProfit": text(open_pnl), "multiAssetsMargin": False,
            "positions": []}


def position_rows(account: dict, prices: dict[str, Decimal], symbol: str | None) -> list[dict]:
    rows = []
    for key, position in account["positions"].items():
        name, position_side = key_parts(key)
        if symbol and name != symbol:
            continue
        qty, mark = D(position["qty"]), prices.get(name, D(position["entry"]))
        rows.append({"symbol": name, "positionSide": position_side, "positionAmt": position["qty"], "entryPrice": position["entry"],
                     "breakEvenPrice": position["entry"], "markPrice": text(mark), "unRealizedProfit": text(upnl(position, mark)),
                     "liquidationPrice": text(max(Decimal(0), liquidation_price(position))), "leverage": str(position["leverage"]),
                     "marginType": "isolated", "notional": text(qty * mark),
                     "isolatedMargin": text(abs(qty) * D(position["entry"]) / D(position["leverage"])), "updateTime": position["since"]})
    return rows


def find(rows: list[dict], params: dict, id_key: str, id_param: str, client_key: str, client_param: str) -> dict | None:
    return next((r for r in rows if r["symbol"] == params.get("symbol", r["symbol"]) and (
        (params.get(id_param) is not None and int(r[id_key]) == int(params[id_param]))
        or (params.get(client_param) is not None and r[client_key] == params[client_param]))), None)


async def answer(application: Any, user_id: str, method: str, path: str, params: dict) -> Any:
    symbol = str(params["symbol"]) if params.get("symbol") else None

    def of(rows: list[dict], status_key: str | None = None) -> list[dict]:
        return [r for r in rows if (not symbol or r["symbol"] == symbol) and (status_key is None or r[status_key] == "NEW")]

    if method == "GET":
        if path == "/fapi/v1/positionSide/dual":
            account = await load(application, user_id) or {}
            return {"dualSidePosition": bool(account.get("hedge"))}
        if path == "/fapi/v1/multiAssetsMargin":
            return {"multiAssetsMargin": False}
        if path == "/fapi/v1/commissionRate":
            return {"symbol": symbol, "takerCommissionRate": text(FEE), "makerCommissionRate": text(FEE)}
        if path == "/fapi/v1/leverageBracket":
            return [{"symbol": symbol, "brackets": [{"bracket": 1, "initialLeverage": MAX_LEVERAGE, "notionalCap": 1_000_000,
                                                     "notionalFloor": 0, "maintMarginRatio": 0.004, "cum": 0}]}]
        account, prices = await refresh(application, user_id)
        if path == "/fapi/v3/account":
            return account_payload(account, prices, user_id)
        if path == "/fapi/v3/positionRisk":
            return position_rows(account, prices, symbol)
        if path == "/fapi/v1/symbolConfig":
            names = [symbol] if symbol else sorted(set(account["leverage"]) | {key_parts(k)[0] for k in account["positions"]})
            return [{"symbol": n, "leverage": leverage_of(account, n), "marginType": "ISOLATED"} for n in names]
        if path == "/fapi/v1/openOrders":
            return of(account["orders"], "status")
        if path == "/fapi/v1/openAlgoOrders":
            return of(account["algos"], "algoStatus")
        if path == "/fapi/v1/allOrders":
            return of(account["orders"])
        if path == "/fapi/v1/allAlgoOrders":
            return of(account["algos"])
        if path == "/fapi/v1/userTrades":
            return of(account["trades"])
        if path == "/fapi/v1/income":
            return [{"symbol": t["symbol"], "incomeType": "REALIZED_PNL", "income": t["realizedPnl"], "asset": "USDT",
                     "time": t["time"], "tradeId": t["id"]} for t in of(account["trades"]) if D(t["realizedPnl"])]
        if path == "/fapi/v1/order":
            row = find(account["orders"], params, "orderId", "orderId", "clientOrderId", "origClientOrderId")
            if row is None:
                raise Reject(-2013, "Order does not exist.")
            return row
        if path == "/fapi/v1/algoOrder":
            row = find(account["algos"], params, "algoId", "algoId", "clientAlgoId", "clientAlgoId")
            if row is None:
                raise Reject(-2013, "Order does not exist.")
            return row
        raise Reject(-1100, "Sanal hesapta desteklenmeyen istek.")

    if path == "/fapi/v1/order/test":
        return {}
    if path == "/fapi/v1/marginType":
        return {"code": 200, "msg": "success"}

    # Değiştiren istekler: önce fiyat, sonra kayıt kilidi altında işle.
    await refresh(application, user_id, force=True)
    prices = await all_prices(application)
    # Ret, kayıt işleminin İÇİNDEN dışarı atılamaz (depo onu "yazılamadı" hatasına çevirir); dışarıda yeniden atılır.
    rejected: Reject | None = None
    async with store.edit(_request(application), user_id) as doc:
        try:
            result = change(doc, method, path, params, symbol, prices)
        except Reject as exc:
            rejected = exc
    if rejected:
        raise rejected
    return result


def change(doc: dict, method: str, path: str, params: dict, symbol: str | None, prices: dict[str, Decimal]) -> Any:
    account = doc.get(KEY)
    if not account or not account.get("on"):
        raise Reject(-2015, "Sanal hesap kapalı.")
    if method == "POST" and path == "/fapi/v1/positionSide/dual":
        wanted = str(params.get("dualSidePosition", "false")).lower() == "true"
        if wanted != bool(account.get("hedge")):
            # Binance gibi: açık pozisyon ya da bekleyen emir varken mod değişmez.
            if watched(account):
                raise Reject(-4068, "Açık pozisyon ya da emir varken pozisyon modu değiştirilemez.")
            account["hedge"] = wanted
        result: Any = {"code": 200, "msg": "success"}
    elif method == "POST" and path == "/fapi/v1/leverage":
        value = max(1, min(MAX_LEVERAGE, int(params["leverage"])))
        account["leverage"][symbol] = value
        for key, position in account["positions"].items():
            if key_parts(key)[0] == symbol:
                position["leverage"] = value
        result = {"symbol": symbol, "leverage": value, "maxNotionalValue": "1000000"}
    elif method == "POST" and path in {"/fapi/v1/order", "/fapi/v1/algoOrder"}:
        if symbol not in prices:
            raise Reject(-1121, "Bu coin şu an işleme açık değil.")
        if symbol not in watched(account):
            account["checked"][symbol] = now_ms()  # eski, kullanılmayan denetim zamanından geriye gidilmez
        result = place_order(account, params, prices[symbol], prices) if path == "/fapi/v1/order" \
            else place_algo(account, params, prices[symbol])
    elif method == "PUT" and path == "/fapi/v1/order":
        result = find(account["orders"], params, "orderId", "orderId", "clientOrderId", "origClientOrderId")
        if result is None or result["status"] != "NEW":
            raise Reject(-2013, "Order does not exist.")
        result.update(price=text(D(params["price"])), origQty=text(D(params.get("quantity") or result["origQty"])),
                      time=now_ms(), updateTime=now_ms())
    elif method == "DELETE" and path == "/fapi/v1/order":
        result = find(account["orders"], params, "orderId", "orderId", "clientOrderId", "origClientOrderId")
        if result is None or result["status"] != "NEW":
            raise Reject(-2011, "Unknown order sent.")
        result.update(status="CANCELED", updateTime=now_ms())
    elif method == "DELETE" and path == "/fapi/v1/algoOrder":
        result = find(account["algos"], params, "algoId", "algoId", "clientAlgoId", "clientAlgoId")
        if result is None:
            raise Reject(-2011, "Unknown order sent.")
        if result["algoStatus"] == "NEW":
            result["algoStatus"] = "CANCELED"
        result = {"algoId": result["algoId"], "clientAlgoId": result["clientAlgoId"], "code": "200", "msg": "success"}
    else:
        raise Reject(-1100, "Sanal hesapta desteklenmeyen istek.")
    doc[KEY] = account
    return result


async def request(api_key: str, method: str, path: str, params: dict, *, signed: bool) -> Any:
    """BinanceDemoClient._request yerine geçer (yalnız sanal anahtarlı istemcilerde)."""
    from .binance_demo import BinanceDemoError

    user_id = api_key.split(":", 1)[1]
    try:
        if _APP is None:
            raise Reject(-1001, "Sanal borsa hazır değil.")
        if not signed:
            if path.endswith("listenKey"):
                raise Reject(-1100, "Sanal hesapta canlı akış yok.")
            return await market(_APP, path, params)
        return await answer(_APP, user_id, method.upper(), path, params)
    except Reject as exc:
        raise BinanceDemoError(str(exc), exchange_code=exc.code) from exc
    except HTTPException as exc:
        raise BinanceDemoError(str(exc.detail), http_status=exc.status_code) from exc
    except (KeyError, ValueError, ArithmeticError) as exc:
        raise BinanceDemoError("Sanal hesap isteği işlenemedi.", exchange_code=-1100) from exc


# --- Dolum bildirimleri -------------------------------------------------------------------------------------------------

EVENT_DELAY_MS = 2_000  # emri gönderen istek planını kaydetmeden bildirim gelmesin


async def fill_events(api_key: str) -> list[dict]:
    """Binance kullanıcı akışının karşılığı: henüz bildirilmemiş dolumlar, ORDER_TRADE_UPDATE biçiminde (bir kez)."""
    user_id = api_key.split(":", 1)[1]
    account = await load(_APP, user_id)
    if not account:
        return []
    limit = now_ms() - EVENT_DELAY_MS
    cursor = int(account.get("delivered", 0))
    ready = sorted((t for t in account["trades"] if t["id"] > cursor and t["time"] <= limit), key=lambda t: t["id"])
    if not ready:
        return []
    async with store.edit(_request(_APP), user_id) as doc:
        if doc.get(KEY):
            doc[KEY]["delivered"] = max(int(doc[KEY].get("delivered", 0)), ready[-1]["id"])
    return [{"e": "ORDER_TRADE_UPDATE", "E": t["time"], "T": t["time"], "o": {
        "s": t["symbol"], "c": t["clientOrderId"], "S": t["side"], "o": "MARKET", "ot": t["orderType"], "X": "FILLED",
        "x": "TRADE", "i": t["orderId"], "t": t["id"], "q": t["qty"], "l": t["qty"], "z": t["qty"], "L": t["price"],
        "ap": t["price"], "rp": t["realizedPnl"], "n": t["commission"], "N": "USDT", "ps": t.get("positionSide") or "BOTH", "R": t["reduceOnly"],
        "T": t["time"]}} for t in ready]


# --- Oturuma bağlama ---------------------------------------------------------------------------------------------------

async def enabled(application: Any, user_id: str) -> bool:
    hit = _ON.get(user_id)
    if hit and time.monotonic() - hit[0] < ON_CACHE_SECONDS:
        return hit[1]
    account = await load(application, user_id)
    value = bool(account and account.get("on"))
    _ON[user_id] = (time.monotonic(), value)
    return value


async def apply_session(application: Any, session_key: str, user_id: str, cache: dict, meta: dict) -> None:
    """Gerçek demo anahtarı etkin değilse ve üye sanal hesabı açtıysa, oturuma sanal anahtarı koyar."""
    key = (session_key, "TESTNET")
    current = meta.get(key) or {}
    if current.get("active") and not current.get("virtual"):
        return
    try:
        on = await enabled(application, user_id)
    except HTTPException:
        return
    if on:
        stamp = time.strftime("%Y-%m-%dT%H:%M:%SZ", time.gmtime())
        cache[key] = (f"{TOKEN}:{user_id}", TOKEN)
        meta[key] = {"user_id": user_id, "configured": True, "active": True, "virtual": True, "fingerprint": "SANAL",
                     "last_test_ok": True, "last_test_at": stamp, "last_error": None, "account": {"virtual": True},
                     "updated_at": stamp}
    elif current.get("virtual"):
        cache.pop(key, None)
        meta.pop(key, None)


# --- Uçlar -------------------------------------------------------------------------------------------------------------

async def _summary(application: Any, user_id: str) -> dict:
    account, prices = await refresh(application, user_id)
    return {"on": bool(account.get("on")), "balance": float(account["balance"]), "start_balance": float(START_BALANCE)}


async def _switch(request_: Request, user_id: str, change) -> dict:
    async with store.edit(request_, user_id) as doc:
        doc[KEY] = change(doc.get(KEY))
    _ON.pop(user_id, None)
    from .exchange_connections import ensure_session_cache

    request_.state.exchange_cache_loaded = set()
    try:
        await ensure_session_cache(request_, include_live=False)
    except HTTPException:
        logger.warning("Sanal hesap oturuma hemen bağlanamadı")
    return await _summary(request_.app, user_id)


@router.get("")
async def read_status(request: Request):
    user = await authenticated_user_async(request)
    return await _summary(request.app, user["id"])


@router.post("/enable")
async def enable(request: Request):
    user = await authenticated_user_async(request)
    return await _switch(request, user["id"], lambda old: {**old, "on": True} if old else fresh())


async def _drop_plans(request_: Request) -> None:
    """Sanal hesapta silinen emir/pozisyonların demo motorundaki planları da kapanır; yoksa coin kilitli kalır."""
    from .binance_demo import persist_runtime, state_for, utc_now
    from .exchange_connections import ensure_session_cache, session_credentials_for_request

    await ensure_session_cache(request_, include_live=False)
    try:
        api_key = session_credentials_for_request(request_, "TESTNET")[0]
    except (RuntimeError, ValueError):
        return
    if not is_virtual(api_key):
        return  # gerçek demo anahtarının planlarına dokunulmaz
    state = state_for(request_)
    async with state["lock"]:
        for plan in state.get("plans", {}).values():
            if isinstance(plan, dict) and plan.get("position_status") != "CLOSED":
                plan.update(status="İPTAL", position_status="CLOSED", remaining_quantity="0", closed_at=utc_now())
        persist_runtime(state)


def emptied(old: dict | None) -> dict:
    """Sıfır hesap; emir numaraları kaldığı yerden sürer (eski planların numaralarıyla çakışmasın)."""
    account = fresh()
    if old:
        account.update(next_id=old["next_id"], delivered=old["next_id"])
    return account


@router.post("/disable")
async def disable(request: Request):
    user = await authenticated_user_async(request)
    account, _ = await refresh(request.app, user["id"], force=True)
    if watched(account):
        raise HTTPException(409, "Önce açık işlem ve emirleri kapat.")
    await _drop_plans(request)
    return await _switch(request, user["id"], lambda old: {**(old or fresh()), "on": False})


@router.post("/reset")
async def reset(request: Request):
    user = await authenticated_user_async(request)
    await _drop_plans(request)
    return await _switch(request, user["id"], emptied)


# --- Arka plan ---------------------------------------------------------------------------------------------------------

async def account_ids(application: Any) -> list[str]:
    pool = getattr(application.state, "db_pool", None)
    if pool is not None:
        rows = await pool.fetch("SELECT user_id FROM commercial_account_settings WHERE payload->'virtual_exchange'->>'on' = 'true'")
        return [str(r["user_id"]) for r in rows]
    fake = _request(application)
    if not store.local_path(fake).exists():
        return []
    db = store.connection(fake)
    try:
        rows = db.execute("SELECT user_id FROM commercial_account_settings WHERE json_extract(payload, '$.virtual_exchange.on') = 1").fetchall()
    finally:
        db.close()
    return [str(r[0]) for r in rows]


async def run_once(application: Any) -> int:
    """Site kapalıyken de stop, hedef ve bekleyen emirler çalışsın."""
    ids = await account_ids(application)
    for user_id in ids:
        try:
            await refresh(application, user_id, force=True)
        except Exception as exc:  # noqa: BLE001 - bir hesap diğerlerini durdurmaz
            logger.warning("Sanal hesap denetimi bu hesabı atladı type=%s", type(exc).__name__)
    return len(ids)


async def settle_loop(application: Any) -> None:
    bind(application)
    await asyncio.sleep(25)
    while True:
        try:
            await run_once(application)
        except asyncio.CancelledError:
            raise
        except Exception as exc:  # noqa: BLE001
            logger.warning("Sanal hesap turu atlandı type=%s", type(exc).__name__)
        await asyncio.sleep(LOOP_SECONDS)
