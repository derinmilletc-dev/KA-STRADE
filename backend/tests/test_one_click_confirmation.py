import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).parents[1]))

from fastapi import HTTPException  # noqa: E402

from app import account_settings, v25_execution as live  # noqa: E402

PHRASE = "CANLI EMİR GÖNDER"
MESSAGE = "Canlı manuel emir için CANLI EMİR GÖNDER yazın."


def _check(given, one_click):
    request = SimpleNamespace()
    with patch.object(live, "one_click_enabled", AsyncMock(return_value=one_click)):
        asyncio.run(live.require_confirmation_or_one_click(request, {"id": "u"}, given, PHRASE, MESSAGE))


class OneClickConfirmationTests(unittest.TestCase):
    def test_typed_phrase_always_passes(self):
        _check(PHRASE, False)
        _check(" canlı emir gönder ".replace("canlı emir gönder", PHRASE), True)

    def test_empty_confirmation_needs_one_click_on(self):
        _check("", True)
        with self.assertRaises(HTTPException) as caught:
            _check("", False)
        self.assertEqual(caught.exception.status_code, 422)

    def test_wrong_text_is_rejected_even_with_one_click(self):
        with self.assertRaises(HTTPException):
            _check("YANLIŞ", True)

    def test_setting_defaults_off_and_must_be_boolean(self):
        self.assertIs(account_settings.DEFAULT_PREFERENCES["one_click"], False)
        self.assertIs(account_settings.Preferences.model_validate({"one_click": True}).one_click, True)
        with self.assertRaises(Exception):
            account_settings.Preferences.model_validate({"one_click": "yes"})

    def test_unreadable_setting_fails_closed(self):
        request = SimpleNamespace()
        with patch("app.account_store.read", AsyncMock(side_effect=RuntimeError("db"))):
            self.assertFalse(asyncio.run(live.one_click_enabled(request, {"id": "u"})))



class ReduceTrailOneClickTests(unittest.TestCase):
    def test_models_accept_empty_confirmation(self):
        self.assertEqual(live.ManualReduceRequest(plan_id="abcdef123", percent=50).confirmation, "")
        self.assertEqual(live.ManualTrailRequest(plan_id="abcdef123", pct=1.0).confirmation, "")
        self.assertEqual(live.TicketCloseRequest(plan_id="abcdef123", ticket_id="t2").confirmation, "")


if __name__ == "__main__":
    unittest.main()


class EmptyConfirmationModelsTests(unittest.TestCase):
    def test_protection_pending_and_cancel_accept_empty_confirmation(self):
        live.ManualProtectionRequest(plan_id="abcdef123", stop_loss=1.5)
        live.PendingEntryCancelRequest(plan_id="abcdef123")
        self.assertEqual(live.PendingEntryCancelRequest(plan_id="abcdef123").confirmation, "")
