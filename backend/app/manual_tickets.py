"""Manuel ekranda aynı coinde art arda açılan işlemler (MetaTrader 5 tarzı "ayrı işlem" satırları).

Binance Futures'ta bir coinde aynı yönde TEK pozisyon vardır; art arda alımlar borsada birleşir. Bu modül borsadaki
tek pozisyonu kullanıcının açtığı ayrı işlemlere böler: her işlemin kendi miktarı ve giriş fiyatı olur. Stop ve hedef
emirleri borsada pozisyonun tamamı için GERÇEK emir olarak kalır (sanal stop yok).

Kurallar (hepsi saf fonksiyon, ağ yok):
- İşlem listesi yoksa borsadaki pozisyonun tamamı tek işlem sayılır.
- Borsadaki miktar işlemlerin toplamından küçükse (hedef/kısmi kapanış olmuştur) en eski işlemden başlayarak düşülür.
- Borsadaki miktar toplamdan büyükse fark, ortalama girişi tutturan bir işlem olarak eklenir (bilgi kaybolmaz).
"""
from __future__ import annotations

from decimal import Decimal, InvalidOperation
from typing import Any

MAX_TICKETS = 50


def _dec(value: Any) -> Decimal | None:
    try:
        number = Decimal(str(value))
    except (InvalidOperation, TypeError, ValueError):
        return None
    return number if number.is_finite() else None


def _text(value: Decimal) -> str:
    text = format(value.normalize(), "f")
    return text if text not in {"-0", ""} else "0"


def read_tickets(plan: dict[str, Any]) -> list[dict[str, Any]]:
    """Plandaki geçerli işlem kayıtları (bozuk kayıt atılır)."""
    result: list[dict[str, Any]] = []
    raw = plan.get("tickets")
    for item in raw if isinstance(raw, list) else []:
        if not isinstance(item, dict):
            continue
        quantity, entry = _dec(item.get("quantity")), _dec(item.get("entry_price"))
        ticket_id = str(item.get("id") or "")
        if not ticket_id or quantity is None or entry is None or quantity <= 0 or entry <= 0:
            continue
        result.append({**item, "id": ticket_id, "quantity": _text(quantity), "entry_price": _text(entry)})
    return result


def reconcile(plan: dict[str, Any], position_quantity: Any, position_entry: Any, *, now: str, step: Any = None) -> list[dict[str, Any]]:
    """İşlem listesini borsadaki gerçek pozisyona eşitler ve plana yazar. Pozisyon okunamazsa liste değişmez."""
    quantity, entry = _dec(position_quantity), _dec(position_entry)
    tickets = read_tickets(plan)
    if quantity is None or entry is None or quantity <= 0 or entry <= 0:
        return tickets
    tolerance = (_dec(step) or Decimal(0)) / 2
    _used_up_to(plan)
    if not tickets:
        tickets = [{"id": "t1", "quantity": _text(quantity), "entry_price": _text(entry), "opened_at": now}]
    total = sum((Decimal(item["quantity"]) for item in tickets), Decimal(0))
    if total - quantity > tolerance:
        excess = total - quantity
        trimmed: list[dict[str, Any]] = []
        for item in tickets:  # en eski işlemden düş
            size = Decimal(item["quantity"])
            if excess >= size:
                excess -= size
                continue
            if excess > 0:
                item = {**item, "quantity": _text(size - excess)}
                excess = Decimal(0)
            trimmed.append(item)
        tickets = trimmed
    elif quantity - total > tolerance:
        missing = quantity - total
        cost = sum((Decimal(item["quantity"]) * Decimal(item["entry_price"]) for item in tickets), Decimal(0))
        price = (entry * quantity - cost) / missing
        if price <= 0 or not price.is_finite():
            price = entry
        tickets.append({"id": _new_id(plan, tickets), "quantity": _text(missing), "entry_price": _text(price), "opened_at": now, "unmatched": True})
    plan["tickets"] = tickets
    return tickets


def next_ticket_id(tickets: list[dict[str, Any]]) -> str:
    numbers = [int(item["id"][1:]) for item in tickets if str(item.get("id", "")).startswith("t") and str(item["id"])[1:].isdigit()]
    return f"t{max(numbers, default=0) + 1}"


def _used_up_to(plan: dict[str, Any]) -> None:
    """Kapanan işlemin numarası bir daha verilmez: ekran kapattığını numarasıyla hatırlar, eski Stop/Hedef de ona bağlıdır."""
    numbers = [int(item["id"][1:]) for item in read_tickets(plan) if item["id"][1:].isdigit()]
    plan["ticket_seq"] = max([int(plan.get("ticket_seq") or 0), *numbers])


def _new_id(plan: dict[str, Any], tickets: list[dict[str, Any]]) -> str:
    return f"t{max(int(plan.get('ticket_seq') or 0), int(next_ticket_id(tickets)[1:]) - 1) + 1}"


def fill_price(order: Any, before_quantity: Decimal, before_entry: Decimal, after_quantity: Decimal, after_entry: Decimal) -> Decimal | None:
    """Ek alımın gerçek dolum fiyatı: borsa yanıtındaki ortalama; yoksa önce/sonra ortalama girişten hesaplanır."""
    if isinstance(order, dict):
        average = _dec(order.get("avgPrice"))
        if average is not None and average > 0:
            return average
    added = after_quantity - before_quantity
    if added <= 0:
        return None
    price = (after_entry * after_quantity - before_entry * before_quantity) / added
    return price if price.is_finite() and price > 0 else None


def add_ticket(plan: dict[str, Any], quantity: Decimal, price: Decimal, *, now: str) -> dict[str, Any]:
    tickets = read_tickets(plan)
    ticket = {"id": _new_id(plan, tickets), "quantity": _text(quantity), "entry_price": _text(price), "opened_at": now}
    plan["tickets"] = [*tickets, ticket]
    return ticket


def remove_ticket(plan: dict[str, Any], ticket_id: str) -> None:
    _used_up_to(plan)
    plan["tickets"] = [item for item in read_tickets(plan) if item["id"] != ticket_id]


def find_ticket(plan: dict[str, Any], ticket_id: str) -> dict[str, Any] | None:
    return next((item for item in read_tickets(plan) if item["id"] == ticket_id), None)
