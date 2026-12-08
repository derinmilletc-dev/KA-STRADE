"""Stüdyo ayarları eşitleme: son yazan kazanır, kullanıcıya özel, boyut sınırı."""
import asyncio
import sys
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

try:
    from fastapi import HTTPException

    from app import studio_drawings as sd
except ModuleNotFoundError:  # yerel ortamda fastapi yoksa CI'da çalışır
    sd = None


class FakePool:
    def __init__(self):
        self.rows: dict[str, dict] = {}

    async def execute(self, sql, *args):
        if sql.lstrip().startswith("INSERT"):
            user, data, stamp = args
            old = self.rows.get(user)
            if old is None or old["updated_at"] <= stamp:
                self.rows[user] = {"data": data, "updated_at": stamp}

    async def fetchrow(self, sql, user):
        return self.rows.get(user)


def request(pool):
    return SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db_pool=pool)))


@unittest.skipIf(sd is None, "fastapi yok")
class StudioPrefsTests(unittest.TestCase):
    def setUp(self):
        self.pool = FakePool()
        sd._PREFS_SCHEMA.clear()
        patcher = patch.object(sd, "authenticated_user_async", AsyncMock(return_value={"id": "u1"}))
        patcher.start()
        self.addCleanup(patcher.stop)

    def put(self, prefs, stamp):
        return asyncio.run(sd.put_prefs(request(self.pool), sd.PrefsPut(prefs=prefs, updated_at=stamp)))

    def get(self):
        return asyncio.run(sd.get_prefs(request(self.pool)))

    def test_roundtrip_and_last_writer_wins(self):
        self.put({"grid": False, "indicators": ["rsi"]}, 100)
        self.assertEqual(self.get(), {"prefs": {"grid": False, "indicators": ["rsi"]}, "updated_at": 100})
        self.put({"grid": True}, 50)  # eski damga ezemez
        self.assertEqual(self.get()["prefs"], {"grid": False, "indicators": ["rsi"]})
        self.put({"grid": True}, 200)
        self.assertEqual(self.get()["updated_at"], 200)

    def test_missing_is_404_and_users_are_isolated(self):
        with self.assertRaises(HTTPException) as ctx:
            self.get()
        self.assertEqual(ctx.exception.status_code, 404)
        self.put({"grid": False}, 10)
        with patch.object(sd, "authenticated_user_async", AsyncMock(return_value={"id": "u2"})), self.assertRaises(HTTPException):
            self.get()

    def test_too_large_is_rejected(self):
        with self.assertRaises(HTTPException) as ctx:
            self.put({"compare": "x" * 3000}, 10)
        self.assertEqual(ctx.exception.status_code, 422)


if __name__ == "__main__":
    unittest.main()
