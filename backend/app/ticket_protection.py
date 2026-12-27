"""İşleme özel Stop/Hedef: borsada, yalnız o işlemin miktarı kadar GERÇEK reduceOnly koşullu emirler.

Pozisyonun tamamını koruyan ana stop olduğu gibi kalır; bunlar ona ek emirlerdir. Kayıt plan["ticket_orders"] içinde
tutulur: {işlem: {"stop": {"algo_id", "price", "quantity"}, "tp": {...}}}. Ana korumanın kimlik listesine girmez.

sync() her turda kayıtla borsayı eşitler:
- işlemin emri tetiklendiyse o işlem listeden düşer (en eskisi değil) ve diğer emri iptal edilir;
- işlem artık yoksa ya da pozisyon kapandıysa emirleri iptal edilir (sonraki pozisyonu kapatmasınlar);
- işlem küçüldüyse emir yeni miktarla yenilenir.
"""
from __future__ import annotations

import asyncio
import uuid
from decimal import Decimal
from typing import Any

from . import manual_tickets

KINDS = {"stop": "STOP_MARKET", "tp": "TAKE_PROFIT_MARKET"}
FIRED = {"TRIGGERED", "FINISHED", "FILLED"}
LIVE_STATES = {"NEW", "WORKING", "PENDING_NEW", "TRIGGERING"}
PREFIX = "kt-tk-"  # motor bu emirleri pozisyonun ana stopu/hedefi saymaz
_LOCKS: dict[str, asyncio.Lock] = {}


class TicketProtectionError(Exception):
    pass


def is_ticket_order(row: dict[str, Any]) -> bool:
    return str(row.get("client_algo_id") or row.get("clientAlgoId") or "").startswith(PREFIX)


def needs_sync(plan: dict[str, Any], open_ids: set[int], quantity: Decimal | None) -> bool:
    """Elimizdeki hesap görüntüsüyle karar: her şey yerindeyse borsaya hiç istek atılmaz (hız sınırı)."""
    orders = plan.get("ticket_orders")
    if not orders:
        return False
    if quantity is None:
        return True
    sizes = {item["id"]: Decimal(item["quantity"]) for item in manual_tickets.read_tickets(plan)}
    if sum(sizes.values(), Decimal(0)) > quantity:
        return True
    return any(ticket_id not in sizes or int(order["algo_id"]) not in open_ids or Decimal(order["quantity"]) != sizes[ticket_id]
               for ticket_id, entry in orders.items() for order in entry.values())


def lock_for(plan: dict[str, Any]) -> asyncio.Lock:
    return _LOCKS.setdefault(str(plan.get("id")), asyncio.Lock())


def _errors() -> tuple[type[Exception], ...]:
    from .binance_demo import BinanceDemoError
    from .v25_execution import LiveExchangeError

    return (BinanceDemoError, LiveExchangeError)


async def _open_ids(client: Any, symbol: str) -> set[int]:
    payload = await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": symbol})
    rows = payload if isinstance(payload, list) else (payload or {}).get("orders", [])
    return {int(row.get("algoId") or 0) for row in rows}


async def _status(client: Any, algo_id: int) -> str:
    row = await client.signed("GET", "/fapi/v1/algoOrder", {"algoId": algo_id})
    return str((row or {}).get("algoStatus") or (row or {}).get("status") or "").upper()


async def _cancel(client: Any, symbol: str, algo_id: int) -> bool:
    try:
        await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": symbol, "algoId": algo_id})
    except _errors():
        pass  # sonuç borsadaki açık listeden okunur
    return algo_id not in await _open_ids(client, symbol)


async def _place(client: Any, plan: dict[str, Any], kind: str, price: Decimal, quantity: Decimal) -> dict[str, Any]:
    client_id = f"{PREFIX}{uuid.uuid4().hex[:20]}"
    params = {
        "algoType": "CONDITIONAL", "symbol": str(plan["symbol"]).upper(),
        "side": "SELL" if plan.get("direction") == "LONG" else "BUY", "type": KINDS[kind],
        "triggerPrice": format(price, "f"), "quantity": format(quantity, "f"), "reduceOnly": "true",
        "workingType": "MARK_PRICE", "priceProtect": "TRUE", "clientAlgoId": client_id,
    }
    try:
        result = await client.signed("POST", "/fapi/v1/algoOrder", params)
    except _errors() as exc:
        if not getattr(exc, "unknown_execution", False):
            raise
        # Sonuç belirsiz: emir borsaya girdiyse onu sahiplen, yoksa hata ver.
        rows = await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": params["symbol"]})
        rows = rows if isinstance(rows, list) else (rows or {}).get("orders", [])
        result = next((row for row in rows if row.get("clientAlgoId") == client_id), None)
        if result is None:
            raise
    algo_id = int((result or {}).get("algoId") or 0)
    if not algo_id:
        raise TicketProtectionError("Emrin borsaya konduğu doğrulanamadı.")
    return {"algo_id": algo_id, "price": format(price, "f"), "quantity": format(quantity, "f")}


def check_prices(direction: str, mark: Decimal, stop: Decimal | None, tp: Decimal | None) -> None:
    long = direction == "LONG"
    if stop is not None and not (stop < mark if long else stop > mark):
        raise TicketProtectionError("Stop, güncel fiyatın " + ("altında" if long else "üstünde") + " olmalı.")
    if tp is not None and not (tp > mark if long else tp < mark):
        raise TicketProtectionError("Hedef, güncel fiyatın " + ("üstünde" if long else "altında") + " olmalı.")


async def set_ticket(client: Any, plan: dict[str, Any], ticket_id: str, prices: dict[str, Decimal | None]) -> None:
    """İşlemin Stop/Hedefini istenen hale getirir (None: kaldır). Yeni emir konmadan eskisi silinmez."""
    ticket = manual_tickets.find_ticket(plan, ticket_id)
    if ticket is None:
        raise TicketProtectionError("İşlem bulunamadı; kapanmış olabilir.")
    symbol, quantity = str(plan["symbol"]).upper(), Decimal(ticket["quantity"])
    orders = plan.setdefault("ticket_orders", {})
    entry = orders.setdefault(ticket_id, {})
    try:
        for kind in KINDS:
            wanted, current = prices.get(kind), entry.get(kind)
            if current and wanted is not None and Decimal(current["price"]) == wanted and Decimal(current["quantity"]) == quantity:
                continue
            placed = await _place(client, plan, kind, wanted, quantity) if wanted is not None else None
            if current and not await _cancel(client, symbol, int(current["algo_id"])):
                if placed:
                    await _cancel(client, symbol, int(placed["algo_id"]))
                raise TicketProtectionError("Eski emir iptal edilemedi; değişiklik yapılmadı.")
            if placed:
                entry[kind] = placed
            else:
                entry.pop(kind, None)
    finally:
        if not entry:
            orders.pop(ticket_id, None)


async def sync(client: Any, plan: dict[str, Any], *, closed: bool = False) -> list[str]:
    """Kayıtla borsayı eşitler; olanları kısa metinlerle döndürür."""
    orders = plan.get("ticket_orders")
    if not orders:
        return []
    symbol, events = str(plan["symbol"]).upper(), []
    open_ids = await _open_ids(client, symbol)
    if not closed:
        for ticket_id, entry in list(orders.items()):
            for kind, order in list(entry.items()):
                algo_id = int(order["algo_id"])
                if algo_id in open_ids:
                    continue
                state = await _status(client, algo_id)
                if state in LIVE_STATES:
                    continue
                del entry[kind]
                if state in FIRED:
                    manual_tickets.remove_ticket(plan, ticket_id)
                    events.append(f"{symbol} #{ticket_id[1:]} işlemi {'stop' if kind == 'stop' else 'hedef'} ile kapandı.")
                    break
                events.append(f"{symbol} #{ticket_id[1:]} işleminin {'stopu' if kind == 'stop' else 'hedefi'} borsada iptal edilmiş.")
    sizes = {item["id"]: Decimal(item["quantity"]) for item in manual_tickets.read_tickets(plan)}
    for ticket_id, entry in list(orders.items()):
        size = None if closed else sizes.get(ticket_id)
        for kind, order in list(entry.items()):
            if size is not None and Decimal(order["quantity"]) == size:
                continue
            if not await _cancel(client, symbol, int(order["algo_id"])):
                continue  # sonraki turda yeniden denenir
            del entry[kind]
            if size is None:
                continue
            try:
                entry[kind] = await _place(client, plan, kind, Decimal(order["price"]), size)
            except (TicketProtectionError, *_errors()):
                events.append(f"{symbol} #{ticket_id[1:]} işleminin {'stopu' if kind == 'stop' else 'hedefi'} yeni miktarla konamadı.")
        if not entry:
            del orders[ticket_id]
    return events


async def run(client: Any, plan: dict[str, Any], *, closed: bool = False) -> list[str]:
    """Arka plan turu: pozisyonu okur, sync eder, küçülen pozisyonu işlemlere yansıtır. Kilidi kendisi alır."""
    if not plan.get("ticket_orders"):
        return []
    async with lock_for(plan):
        symbol = str(plan["symbol"]).upper()

        async def position() -> tuple[Decimal, Any]:
            rows = await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol})
            rows = rows if isinstance(rows, list) else [rows]
            long = plan.get("direction") == "LONG"
            for row in rows:
                amount = Decimal(str((row or {}).get("positionAmt") or 0))
                if amount and (amount > 0) == long:
                    return abs(amount), row.get("entryPrice")
            return Decimal(0), None

        closed = closed or not (await position())[0]
        events = await sync(client, plan, closed=closed)
        if not closed:
            quantity, entry = await position()
            total = sum((Decimal(item["quantity"]) for item in manual_tickets.read_tickets(plan)), Decimal(0))
            if 0 < quantity < total:
                manual_tickets.reconcile(plan, quantity, entry, now="")
                events += await sync(client, plan)
        return events
