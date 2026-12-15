"""Manuel emir ön hesabı: rakamlar, engeller ve 'emir göndermez' güvencesi."""

from __future__ import annotations

import asyncio
import unittest
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import patch

from app import v25_execution
from app.liquidation_risk import isolated_liquidation_risk
from app.manual_preview import manual_ticket_preview

RULES = {"step": Decimal("0.001"), "min_qty": Decimal("0.001"), "max_qty": Decimal("1000"), "tick": Decimal("0.1"), "min_notional": Decimal("100")}
BRACKETS = [{"symbol": "BTCUSDT", "notionalCoef": 1, "brackets": [
    {"bracket": 1, "initialLeverage": 125, "notionalCap": 50000, "notionalFloor": 0, "maintMarginRatio": 0.004, "cum": 0},
    {"bracket": 2, "initialLeverage": 100, "notionalCap": 600000, "notionalFloor": 50000, "maintMarginRatio": 0.005, "cum": 50},
    {"bracket": 3, "initialLeverage": 50, "notionalCap": 3000000, "notionalFloor": 600000, "maintMarginRatio": 0.01, "cum": 3050},
]}]


def preview(**overrides):
    params = dict(
        symbol="BTCUSDT", order_type="MARKET", bid=Decimal("45000"), ask=Decimal("45001"), limit_price=None,
        reference_price=Decimal("45000.5"), margin_usdt=Decimal("100"), leverage=5, stop_pct=Decimal("2"),
        tp_pcts=[Decimal("1"), Decimal("2"), Decimal("3")], tp_split="60-20-20", max_slippage_pct=Decimal("0.1"),
        exit_slippage_bps=Decimal("3"), taker_fee_rate=Decimal("0.0005"), rules=RULES, brackets=BRACKETS,
        liquidation_buffer_pct=Decimal("0.5"), available_balance=Decimal("1000"),
    )
    params.update(overrides)
    return manual_ticket_preview(**params)


class PreviewNumbers(unittest.TestCase):
    def test_long_numbers_match_hand_calculation(self):
        side = preview()["long"]
        fill, ref, fee = Decimal("45001"), Decimal("45000.5"), Decimal("0.0005")
        qty = Decimal("0.011")  # 100*5/45001 = 0.01111 -> adım 0.001'e aşağı yuvarlanır
        notional = qty * fill
        self.assertAlmostEqual(side["quantity"], float(qty))
        self.assertAlmostEqual(side["notional_usdt"], float(notional), places=3)
        stop = ref * Decimal("0.98")
        self.assertAlmostEqual(side["stop_price"], float(stop), places=6)
        loss = qty * (fill - stop) + notional * fee + qty * stop * fee + qty * stop * Decimal("0.0003") + notional * Decimal("0.001")
        self.assertAlmostEqual(side["loss_at_stop_usdt"], float(loss), places=3)
        profit = -notional * fee - notional * Decimal("0.001")
        for pct, part in zip((1, 2, 3), (Decimal("0.6"), Decimal("0.2"), Decimal("0.2"))):
            tp = ref * (1 + Decimal(pct) / 100)
            profit += qty * part * (tp - fill) - qty * part * tp * fee
        self.assertAlmostEqual(side["profit_at_targets_usdt"], float(profit), places=3)
        self.assertAlmostEqual(side["reward_risk"], round(float(profit) / side["loss_at_stop_usdt"], 2))
        self.assertAlmostEqual(side["required_usdt"], float(notional / 5 + notional * fee), places=3)
        self.assertEqual(side["blockers"], [])

    def test_short_uses_bid_and_mirrored_levels(self):
        side = preview()["short"]
        self.assertEqual(side["fill_price"], 45000.0)
        self.assertGreater(side["stop_price"], 45000)
        self.assertTrue(all(price < 45000 for price in side["targets"]))
        self.assertGreater(side["liquidation_price"], side["stop_price"])

    def test_liquidation_equals_existing_safety_gate(self):
        side = preview()["long"]
        gate = isolated_liquidation_risk({"symbol": "BTCUSDT", "direction": "LONG", "entry_price": "45001", "quantity": str(side["quantity"]),
                                          "leverage": 5, "stop_loss": str(side["stop_price"])}, BRACKETS,
                                         {"liquidation_buffer_pct": 0.5, "fee_bps_per_side": 5})
        self.assertAlmostEqual(side["liquidation_price"], float(gate["liquidation_price_estimate"]), places=6)

    def test_balance_blocker_on_both_sides(self):
        result = preview(available_balance=Decimal("50"))
        for key in ("long", "short"):
            codes = [item["code"] for item in result[key]["blockers"]]
            self.assertIn("balance", codes)

    def test_min_notional_blocker_and_suggested_margin_is_enough(self):
        result = preview(margin_usdt=Decimal("10"), leverage=5)
        blocker = result["long"]["blockers"][0]
        self.assertEqual(blocker["code"], "min_notional")
        self.assertIsNone(result["long"]["loss_at_stop_usdt"])
        suggested = Decimal(str(blocker["need_margin_usdt"]))
        self.assertIn(",", blocker["text"])   # Türkçe sayı biçimi
        again = preview(margin_usdt=suggested, leverage=5)
        self.assertNotIn("min_notional", [item["code"] for item in again["long"]["blockers"]])

    def test_no_stop_reports_whole_margin_as_max_loss(self):
        side = preview(stop_pct=Decimal("0"))["long"]
        self.assertIsNone(side["loss_at_stop_usdt"])
        self.assertIsNone(side["reward_risk"])
        notional = Decimal(str(side["notional_usdt"]))
        expected = notional / 5 + notional * Decimal("0.0005") + notional * Decimal("0.001")
        self.assertAlmostEqual(side["max_loss_usdt"], float(expected), places=3)

    def test_limit_uses_limit_price_and_no_entry_slippage(self):
        result = preview(order_type="LIMIT", limit_price=Decimal("44000"))
        self.assertEqual(result["long"]["fill_price"], 44000.0)
        self.assertEqual(result["short"]["fill_price"], 44000.0)

    def test_leverage_over_bracket_is_blocked(self):
        tight = [{"symbol": "BTCUSDT", "notionalCoef": 1, "brackets": [
            {"bracket": 1, "initialLeverage": 20, "notionalCap": 1000000, "notionalFloor": 0, "maintMarginRatio": 0.01, "cum": 0}]}]
        side = preview(leverage=25, brackets=tight)["long"]
        self.assertIn("leverage", [item["code"] for item in side["blockers"]])

    def test_stop_beyond_liquidation_is_blocked(self):
        side = preview(leverage=50, stop_pct=Decimal("5"), margin_usdt=Decimal("100"))["long"]
        self.assertIn("stop_liquidation", [item["code"] for item in side["blockers"]])

    def test_no_brackets_still_returns_other_numbers(self):
        side = preview(brackets=None)["long"]
        self.assertIsNone(side["liquidation_price"])
        self.assertIsNotNone(side["loss_at_stop_usdt"])

    def test_step_rounding_and_next_step_margin(self):
        side = preview(margin_usdt=Decimal("25"), leverage=5)["long"]
        self.assertAlmostEqual(side["quantity"], 0.002)              # 125/45001 = 0.00277 -> 0.002
        self.assertAlmostEqual(side["margin_usdt"], 0.002 * 45001 / 5, places=3)
        self.assertAlmostEqual(side["next_step_margin_usdt"], 27.01, places=2)   # 0.003*45001/5 = 27.0006 -> yukarı
        again = preview(margin_usdt=Decimal(str(side["next_step_margin_usdt"])), leverage=5)["long"]
        self.assertAlmostEqual(again["quantity"], 0.003)

    def test_funding_sign(self):
        result = preview(funding_rate=Decimal("-0.0002"))
        self.assertGreater(result["long"]["funding_8h_usdt"], 0)
        self.assertLess(result["short"]["funding_8h_usdt"], 0)
        self.assertIsNone(preview()["long"]["funding_8h_usdt"])

    def test_no_targets(self):
        side = preview(tp_pcts=[])["long"]
        self.assertEqual(side["targets"], [])
        self.assertIsNone(side["profit_at_targets_usdt"])


class FakeClient:
    def __init__(self, calls):
        self.calls = calls

    async def public_get(self, path, params=None):
        self.calls.append(("GET", path))
        if path.endswith("bookTicker"):
            return {"bidPrice": "45000", "askPrice": "45001"}
        if path.endswith("premiumIndex"):
            return {"symbol": "BTCUSDT", "lastFundingRate": "0.0001"}
        raise AssertionError(path)

    async def signed(self, method, path, params=None):
        self.calls.append((method, path))
        if method != "GET":
            raise AssertionError("ön hesap borsaya yazmamalı")
        if path.endswith("leverageBracket"):
            return BRACKETS
        if path.endswith("commissionRate"):
            return {"symbol": "BTCUSDT", "makerCommissionRate": "0.0002", "takerCommissionRate": "0.0004"}
        raise AssertionError(path)


class PreviewEndpoint(unittest.TestCase):
    def test_endpoint_reads_only_and_uses_account_fee(self):
        calls: list[tuple[str, str]] = []
        state = {"policy": {}, "snapshot": {"available_balance": 500}}
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=state)))
        body = v25_execution.ManualPreviewRequest(symbol="BTCUSDT", margin_usdt=100, leverage=5, reference_price=45000.5,
                                                  stop_pct=2, tp_pcts=[1, 2, 3])

        async def rules(*_args, **_kwargs):
            return RULES

        v25_execution._PREVIEW_CACHE.clear()
        with patch.object(v25_execution, "execution_owner", lambda _request: {"id": "u1"}), \
                patch.object(v25_execution, "public_client_for", lambda _app: FakeClient(calls)), \
                patch.object(v25_execution, "client_for", lambda _app, _request=None: FakeClient(calls)), \
                patch.object(v25_execution, "live_symbol_rules", rules):
            result = asyncio.run(v25_execution.v25_ticket_preview(request, body))
        self.assertTrue(result["ok"])
        self.assertFalse(result["orders_created"])
        self.assertEqual(result["fee_rate"], 0.0004)
        self.assertEqual(result["available_balance"], 500.0)
        self.assertTrue(all(method == "GET" for method, _ in calls))
        self.assertIsNotNone(result["long"]["liquidation_price"])
        self.assertEqual(result["funding_rate"], 0.0001)
        self.assertLess(result["long"]["funding_8h_usdt"], 0)     # pozitif oranda Long öder
        self.assertGreater(result["short"]["funding_8h_usdt"], 0)  # Short alır

    def test_request_validation(self):
        with self.assertRaises(ValueError):
            v25_execution.ManualPreviewRequest(symbol="BTCUSDT", margin_usdt=10, leverage=5, reference_price=1, tp_pcts=[1, 2])
        with self.assertRaises(ValueError):
            v25_execution.ManualPreviewRequest(symbol="BTCUSDT", order_type="LIMIT", margin_usdt=10, leverage=5, reference_price=1)


if __name__ == "__main__":
    unittest.main()
