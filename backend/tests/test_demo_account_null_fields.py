"""Borsa bir sayı alanını boş (null) döndürürse demo hesap ekranı 500 vermez."""
import asyncio
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from app import binance_demo


def test_snapshot_survives_null_number_fields():
    rows = {
        "/fapi/v3/account": {"totalWalletBalance": None, "availableBalance": "20", "totalMarginBalance": None, "totalUnrealizedProfit": None},
        "/fapi/v3/positionRisk": [{"symbol": "BTCUSDT", "positionAmt": "0.01", "entryPrice": None, "markPrice": None,
                                   "liquidationPrice": None, "unRealizedProfit": None}],
        "/fapi/v1/openOrders": [{"symbol": "BTCUSDT", "orderId": None, "price": None, "origQty": None, "executedQty": None}],
        "/fapi/v1/openAlgoOrders": [{"symbol": "BTCUSDT", "algoId": None, "triggerPrice": None, "quantity": None}],
        "/fapi/v1/positionSide/dual": {"dualSidePosition": False},
        "/fapi/v1/symbolConfig": [],
    }

    async def answer(client, path, correlation_id):
        return rows[path]

    with patch.object(binance_demo, "snapshot_request", answer):
        snapshot = asyncio.run(binance_demo._account_snapshot(object()))
    assert snapshot["available_balance"] == 20 and snapshot["wallet_balance"] == 0
    assert snapshot["positions"][0]["entry_price"] == 0
    assert snapshot["open_orders"][0]["price"] == 0 and snapshot["open_algo_orders"][0]["trigger_price"] == 0


def test_status_survives_an_empty_arm_expiry():
    """Kayıttan geri yüklenen durumda armed_until boş (None) olabilir: durum ekranı 500 vermez."""
    state = {"armed_until": None, "connected": True}
    assert binance_demo.armed(state) is False
    result = binance_demo.public_status(state)
    assert result["armed"] is False and result["armed_until"] is None and state["armed_until"] == 0


def test_plans_come_back_after_a_restart_when_the_database_returns_text():
    """Canlı veritabanı jsonb'yi metin döndürür: sunucu yeniden başlayınca demo planları geri gelmeli."""
    class Pool:
        async def fetchrow(self, query, key):
            return {"payload": '{"plans": {"p1": {"status": "OPEN", "symbol": "BTCUSDT"}}, "connected": true}'}

    application = SimpleNamespace(state=SimpleNamespace(db_pool=Pool()))
    state = asyncio.run(binance_demo.restore_demo_state_for_user(application, "u1"))
    assert state["_restore_status"] == "restored" and "p1" in state["plans"] and state["_persistence_blocked"] is False


def test_an_order_without_stop_can_be_prepared(monkeypatch):
    """Stopsuz açışta stop_loss None kalmalı; metne çevirmeye çalışmak sunucuyu düşürüyordu."""
    async def symbol(client, value):
        return "BTCUSDT"

    async def price(client, value):
        return Decimal("100000")

    async def rules(client, value):
        return {"step": Decimal("0.001"), "tick": Decimal("0.1"), "min_qty": Decimal("0.001"),
                "max_qty": Decimal("100"), "min_notional": Decimal("5")}

    monkeypatch.setattr(binance_demo, "resolve_demo_symbol", symbol)
    monkeypatch.setattr(binance_demo, "ticker_price", price)
    monkeypatch.setattr(binance_demo, "symbol_rules", rules)
    order = binance_demo.DemoOrderRequest(symbol="BTCUSDT", direction="LONG", order_type="MARKET", margin_usdt=100,
                                          leverage=5, no_stop=True, no_targets=True, tp_split="60-20-20", confirmation="DEMO EMİR GÖNDER")
    spec = asyncio.run(binance_demo.build_order_spec(object(), order))
    assert spec["stop_loss"] is None and spec["targets"] == []
    # Ekran her emirde tp_split yollar; bu "stopsuz/hedefsiz" seçimini silmemeli.
    assert spec["no_stop"] is True and spec["no_targets"] is True and spec["tp1_fraction"]


def test_closing_right_after_a_limit_fill_does_not_lock_the_coin():
    """Dolan limit emrin planı kapanır; hâlâ bekleyen başka limit emre dokunulmaz."""
    class Client:
        async def signed(self, method, path, params):
            return {"status": "FILLED" if params["orderId"] == 1 else "NEW"}

    def waiting(order_id):
        return {"symbol": "BTCUSDT", "user_id": "u1", "status": "DOLUM BEKLİYOR", "position_status": "PENDING",
                "entry_order_id": order_id}

    state = {"plans": {"a": waiting(1), "b": waiting(2)}}
    asyncio.run(binance_demo._close_filled_waiting_plans(Client(), state, "BTCUSDT", "u1"))
    assert state["plans"]["a"]["status"] == "KAPANDI" and state["plans"]["b"]["status"] == "DOLUM BEKLİYOR"


def test_waiting_limit_order_elsewhere_does_not_break_a_new_stop_or_target():
    plan = {"id": "a", "symbol": "BTCUSDT", "status": "OPEN", "position_status": "OPEN", "protection_ids": []}
    waiting = {"id": "b", "symbol": "SOLUSDT", "status": "DOLUM BEKLİYOR", "position_status": "PENDING"}
    algo = {"algoId": 7, "symbol": "BTCUSDT", "type": "STOP_MARKET", "side": "BUY", "algoStatus": "NEW"}
    assert binance_demo._validate_new_protection_identity(plan, algo, [plan, waiting], expected_type="STOP_MARKET", expected_side="BUY") == 7
    plan.update(protection_ids=[7], stop_algo_id=7)
    snapshot = {"open_algo_orders_available": True, "open_algo_orders": [{"algo_id": 7, "symbol": "BTCUSDT", "type": "STOP_MARKET", "side": "BUY", "status": "NEW"}]}
    binance_demo._protection_classification(plan, snapshot, plans=[plan, waiting])  # eskiden TypeError
