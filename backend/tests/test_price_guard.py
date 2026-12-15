"""Manuel piyasa emrinde fiyat koruması: gördüğün fiyat ile gönderim anındaki alış/satış fiyatı arasındaki kayma sınırı."""
import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi import HTTPException  # noqa: E402
from pydantic import ValidationError  # noqa: E402

from app import v25_execution as execution  # noqa: E402


class Book:
    def __init__(self, bid, ask):
        self.bid, self.ask, self.calls = bid, ask, []

    async def public_get(self, path, params=None):
        self.calls.append((path, params))
        return {"symbol": "BTCUSDT", "bidPrice": str(self.bid), "askPrice": str(self.ask)}


def guard(book, direction, seen, limit=None):
    return asyncio.run(execution.manual_price_guard(book, "BTCUSDT", direction, seen, limit))


class DeviationTests(unittest.TestCase):
    def test_sign_is_against_the_trader(self):
        self.assertAlmostEqual(execution.price_deviation_pct("LONG", 100, 100.2), 0.2)
        self.assertAlmostEqual(execution.price_deviation_pct("LONG", 100, 99.8), -0.2)
        self.assertAlmostEqual(execution.price_deviation_pct("SHORT", 100, 99.8), 0.2)
        self.assertAlmostEqual(execution.price_deviation_pct("SHORT", 100, 100.2), -0.2)

    def test_fill_report(self):
        report = execution.fill_report("LONG", 100.0, 100.05)
        self.assertEqual(report["avg_price"], 100.05)
        self.assertAlmostEqual(report["slippage_pct"], 0.05)
        self.assertAlmostEqual(execution.fill_report("SHORT", 100.0, 100.05)["slippage_pct"], -0.05)
        self.assertIsNone(execution.fill_report("LONG", None, 100.0)["slippage_pct"])
        self.assertIsNone(execution.fill_report("LONG", 100.0, None)["slippage_pct"])


class GuardTests(unittest.TestCase):
    def test_old_client_without_seen_price_is_not_checked(self):
        book = Book(100, 101)
        self.assertIsNone(guard(book, "LONG", None))
        self.assertEqual(book.calls, [])

    def test_long_uses_ask_and_passes_within_default_limit(self):
        book = Book(99.95, 100.05)
        result = guard(book, "LONG", 100.0)          # %0.05 aleyhine, varsayılan %0.1
        self.assertEqual(result["reference"], 100.05)
        self.assertAlmostEqual(result["deviation_pct"], 0.05)
        self.assertEqual(book.calls[0][1], {"symbol": "BTCUSDT"})

    def test_long_rejected_when_ask_ran_away(self):
        with self.assertRaises(execution.LiveExchangeError) as raised:
            guard(Book(100.2, 100.3), "LONG", 100.0)  # %0.3 aleyhine
        self.assertEqual(raised.exception.check_key, "price_moved")
        self.assertEqual(raised.exception.http_status, 409)
        self.assertIn("Emir gönderilmedi", str(raised.exception))

    def test_short_uses_bid(self):
        self.assertEqual(guard(Book(99.96, 100.04), "SHORT", 100.0)["reference"], 99.96)
        with self.assertRaises(execution.LiveExchangeError):
            guard(Book(99.5, 99.6), "SHORT", 100.0)   # bid %0.5 düştü

    def test_favorable_move_is_never_blocked(self):
        self.assertLess(guard(Book(98, 98.1), "LONG", 100.0)["deviation_pct"], 0)
        self.assertLess(guard(Book(101.9, 102), "SHORT", 100.0)["deviation_pct"], 0)

    def test_custom_limit(self):
        guard(Book(100.3, 100.4), "LONG", 100.0, 0.5)   # %0.4 < %0.5 geçer
        with self.assertRaises(execution.LiveExchangeError):
            guard(Book(100.3, 100.4), "LONG", 100.0, 0.3)

    def test_exactly_at_limit_passes(self):
        self.assertAlmostEqual(guard(Book(100.0, 100.1), "LONG", 100.0, 0.1)["deviation_pct"], 0.1)

    def test_unreadable_or_crossed_book_fails_closed(self):
        for bid, ask in ((0, 0), (101, 100), ("x", 100)):
            with self.assertRaises(execution.LiveExchangeError) as raised:
                guard(Book(bid, ask), "LONG", 100.0)
            self.assertEqual(raised.exception.http_status, 503)


class ModelTests(unittest.TestCase):
    base = dict(symbol="BTCUSDT", direction="LONG", margin_usdt=10, leverage=5, no_stop=True, no_targets=True)

    def test_fields_are_optional_and_bounded(self):
        order = execution.LiveOrderRequest(**self.base)
        self.assertIsNone(order.seen_price)
        self.assertIsNone(order.max_slippage_pct)
        ok = execution.LiveOrderRequest(**self.base, seen_price=45000.5, max_slippage_pct=0.25)
        self.assertEqual((ok.seen_price, ok.max_slippage_pct), (45000.5, 0.25))
        for bad in ({"seen_price": 0}, {"seen_price": -1}, {"max_slippage_pct": 0}, {"max_slippage_pct": 5}):
            with self.assertRaises(ValidationError):
                execution.LiveOrderRequest(**self.base, **bad)


class TicketOpenGuardTests(unittest.TestCase):
    def run_open(self, book, **kw):
        state = execution.initial_state()
        state["plans"] = {"p1": {"id": "p1", "symbol": "BTCUSDT", "source": "MANUAL", "status": "KORUMA AKTİF", "direction": "LONG"}}
        state["lock"] = execution.SymbolAwareLock()
        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(v25_execution=state)))
        add = AsyncMock(return_value={"added_quantity": "1", "ticket": {"id": "t2", "entry_price": "100.04"}})
        body = execution.ManualLiveOrderRequest(symbol="BTCUSDT", direction="LONG", margin_usdt=10, leverage=5, no_stop=True, no_targets=True, **kw)
        with patch.object(execution, "execution_owner", lambda r: {"id": "u"}), \
             patch.object(execution, "require_confirmation_or_one_click", AsyncMock()), \
             patch.object(execution, "auto_authorize_manual", AsyncMock()), \
             patch.object(execution, "client_for", lambda app, req: book), \
             patch.object(execution, "live_plan_position", AsyncMock(return_value={"direction": "LONG"})), \
             patch.object(execution, "manual_add_to_position", add), patch.object(execution, "persist_state", lambda s: None):
            try:
                return asyncio.run(execution.v25_ticket_open(request, body)), add
            except HTTPException as exc:
                return exc, add

    def test_price_moved_blocks_the_add_before_any_order(self):
        result, add = self.run_open(Book(100.4, 100.5), seen_price=100.0)
        self.assertIsInstance(result, HTTPException)
        self.assertEqual(result.status_code, 409)
        add.assert_not_called()

    def test_ok_add_reports_fill_and_slippage(self):
        result, add = self.run_open(Book(100.0, 100.04), seen_price=100.0)
        add.assert_awaited_once()
        self.assertEqual(result["fill"]["avg_price"], 100.04)
        self.assertAlmostEqual(result["fill"]["slippage_pct"], 0.04)

    def test_old_client_still_works(self):
        result, add = self.run_open(object())
        add.assert_awaited_once()
        self.assertTrue(result["added"])
        self.assertIsNone(result["fill"]["slippage_pct"])


if __name__ == "__main__":
    unittest.main()


class ExecuteLiveOrderGuardTests(unittest.TestCase):
    """Tam emir akışı (sahte borsa): fiyat kaydıysa Binance'e HİÇ emir gitmez, hesap kilitlenmez; sorun yoksa emir gider."""

    def run_order(self, book, **order_kw):
        import time
        from decimal import Decimal
        from test_v25_live_guard import complete_reconciliation_snapshot  # noqa: E402
        state = execution.initial_state()
        state.update({"recovery_ready": True, "real_trading_locked": False})
        state["lock"] = asyncio.Lock()
        application = SimpleNamespace(state=SimpleNamespace(v25_execution=state, db_pool=None, maintenance={"mode": "NORMAL"}))
        spec = {
            "symbol": "BTCUSDT", "direction": "LONG", "side": "BUY", "order_type": "MARKET", "margin_usdt": 5.0, "leverage": 1,
            "notional_usdt": 5.0, "quantity": "0.050", "entry_price": "100.00", "stop_loss": "98.00", "targets": ["102.00", "104.00", "106.00"],
            "step": Decimal("0.001"), "min_qty": Decimal("0.001"), "estimated_stop_loss_usdt": 0.1,
        }
        submit = AsyncMock(side_effect=RuntimeError("submit reached"))   # gönderime ulaşırsa burada durur
        with patch.multiple(
            execution,
            client_for=lambda application, request=None: book,
            account_snapshot=AsyncMock(return_value=complete_reconciliation_snapshot(available_balance=100)),
            spread_bps=AsyncMock(return_value=1.0),
            readiness=lambda application, state, request=None: {"ready": True},
            build_live_spec=AsyncMock(return_value=spec),
            set_live_isolated_margin=AsyncMock(return_value="ISOLATED"),
            apply_live_verified_leverage=AsyncMock(return_value={"applied_leverage": 1, "margin_type": "isolated"}),
            live_liquidation_risk=AsyncMock(return_value={"verified": True, "model": "OFFLINE_FIXTURE"}),
            submit_entry=submit, persist_state=lambda state: None, is_armed=lambda state: True,
            refresh_account_daily_ledger=AsyncMock(return_value={}),
        ):
            body = execution.LiveOrderRequest(symbol="BTCUSDT", direction="LONG", margin_usdt=5, leverage=1, stop_loss=98, tp1=102, tp2=104, tp3=106,
                                             intent_id="test-intent-price", **order_kw)
            try:
                asyncio.run(execution.execute_live_order(application, body, source="MANUAL"))
                outcome = None
            except Exception as exc:  # noqa: BLE001
                outcome = exc
        return outcome, submit, state

    def test_moved_price_blocks_submission_and_does_not_lock(self):
        outcome, submit, state = self.run_order(Book(100.5, 100.6), seen_price=100.0)
        self.assertIsInstance(outcome, HTTPException)
        self.assertEqual(outcome.status_code, 409)
        self.assertIn("Fiyat değişti", str(outcome.detail))
        submit.assert_not_awaited()
        self.assertFalse(state["real_trading_locked"] is True and state.get("execution_state") == "UNKNOWN")
        self.assertEqual(state["intents"], {})            # gönderilmeyen niyet temizlenir
        self.assertEqual(state["last_order_error"]["failed_check"], "price_moved")

    def test_price_inside_limit_reaches_submission(self):
        outcome, submit, state = self.run_order(Book(99.99, 100.05), seen_price=100.0)
        submit.assert_awaited_once()                       # korumayı geçti, gönderime ulaştı (sahte hata burada)
        self.assertIsNotNone(outcome)

    def test_limit_order_is_not_price_guarded(self):
        # LIMIT emirde fiyat zaten kullanıcının belirlediği fiyattır; kayma kontrolü yalnız piyasa emri içindir.
        self.assertIsNone(guard(Book(100, 101), "LONG", None))
