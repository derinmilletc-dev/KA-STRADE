"""Borsa bir sayı alanını boş (null) döndürürse demo hesap ekranı 500 vermez."""
import asyncio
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
