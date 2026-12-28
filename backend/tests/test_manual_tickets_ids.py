"""Kapanan işlemin numarası yeniden kullanılmaz; açık plan ekrana her zaman gider."""
from decimal import Decimal

from app import manual_tickets
from app.binance_demo import visible_plans


def test_closed_ticket_number_is_not_reused():
    plan: dict = {}
    for _ in range(2):
        manual_tickets.add_ticket(plan, Decimal("1"), Decimal("10"), now="")
    manual_tickets.remove_ticket(plan, "t2")
    assert manual_tickets.add_ticket(plan, Decimal("1"), Decimal("10"), now="")["id"] == "t3"


def test_older_open_plan_is_still_sent():
    plans = {"old": {"id": "old", "position_status": "OPEN"}}
    plans.update({str(n): {"id": str(n), "position_status": "CLOSED"} for n in range(20)})
    sent = visible_plans({"plans": plans})
    assert sent[0]["id"] == "old" and len(sent) == 13
