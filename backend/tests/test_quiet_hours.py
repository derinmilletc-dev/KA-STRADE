"""Sessiz saatler: gece aşan aralık, saat dilimi, ani bildirimlerin susturulması, özet saatinin korunması."""
import asyncio
import sys
import unittest
from datetime import datetime, timezone
from pathlib import Path
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import morning_digest as md  # noqa: E402
from app import signal_watch as sw  # noqa: E402


def utc(h, m=0):
    return datetime(2026, 12, 8, h, m, tzinfo=timezone.utc)


class IsQuiet(unittest.TestCase):
    def test_overnight_window(self):
        for h, expected in ((22, False), (23, True), (0, True), (6, True), (7, False), (12, False)):
            self.assertEqual(md.is_quiet(utc(h), "UTC", 23, 7), expected, h)

    def test_same_day_window(self):
        self.assertTrue(md.is_quiet(utc(13), "UTC", 12, 14)); self.assertFalse(md.is_quiet(utc(14), "UTC", 12, 14))

    def test_timezone_is_respected(self):
        # 21:30 UTC = 23:30 Johannesburg -> sessiz; 20:30 UTC = 22:30 -> değil
        self.assertTrue(md.is_quiet(utc(21, 30), "Africa/Johannesburg", 23, 7))
        self.assertFalse(md.is_quiet(utc(20, 30), "Africa/Johannesburg", 23, 7))

    def test_degenerate_inputs_never_silence(self):
        self.assertFalse(md.is_quiet(utc(3), "UTC", 5, 5)); self.assertFalse(md.is_quiet(utc(3), "Yok/Boyle", 23, 7)); self.assertFalse(md.is_quiet(utc(3), "UTC", 30, 7))

    def test_settings_quiet_requires_toggle(self):
        s = {"tz": "UTC", "quiet_enabled": False, "quiet_start": 23, "quiet_end": 7}
        self.assertFalse(md.settings_quiet(s, utc(2))); s["quiet_enabled"] = True; self.assertTrue(md.settings_quiet(s, utc(2)))


class QuietUsers(unittest.TestCase):
    def test_only_sleeping_users(self):
        class P:
            async def fetch(self, *a):
                return [{"user_id": "a", "tz": "UTC", "quiet_enabled": True, "quiet_start": 23, "quiet_end": 7},
                        {"user_id": "b", "tz": "UTC", "quiet_enabled": False, "quiet_start": 23, "quiet_end": 7},
                        {"user_id": "c", "tz": "Africa/Johannesburg", "quiet_enabled": True, "quiet_start": 23, "quiet_end": 7}]
        self.assertEqual(asyncio.run(md.quiet_users(P(), ["a", "b", "c", "d"], utc(3))), {"a", "c"})
        self.assertEqual(asyncio.run(md.quiet_users(P(), [], utc(3))), set())

    def test_signal_flip_skips_sleeping_user(self):
        class Pool:
            async def execute(self, *a): pass
            async def fetchrow(self, *a): return {"confirmed": "LONG", "flipped_at": None}
        class App: state = type("S", (), {"db_pool": Pool()})()
        push = AsyncMock(return_value=1)
        with patch.object(sw, "_watchers", AsyncMock(return_value={"SOLUSDT": ["u1", "u2"]})), patch.object(sw, "read_direction", AsyncMock(return_value=("SHORT", 80))), \
             patch.object(sw, "quiet_users", AsyncMock(return_value={"u1"})), patch.object(sw, "_push", push):
            n = asyncio.run(sw.run_once(App(), utc(12)))
        self.assertEqual(n, 1); self.assertEqual(push.await_args.args[1], "u2")


if __name__ == "__main__":
    unittest.main()
