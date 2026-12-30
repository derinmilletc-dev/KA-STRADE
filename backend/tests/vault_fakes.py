"""Borsa anahtarı kasasının bellek içi taklidi: LIVE kayıt yazıldıktan sonra geri okunarak doğrulanır."""
from __future__ import annotations

from unittest.mock import AsyncMock


class MemoryVault:
    """`pool` olarak kullanılır. execute/fetch/fetchrow AsyncMock'tur; testler çağrıları yine sorgulayabilir."""

    def __init__(self):
        self.live: dict[str, dict] = {}
        self.execute = AsyncMock(side_effect=self._execute)
        self.fetch = AsyncMock(return_value=[])
        self.fetchrow = AsyncMock(side_effect=self._fetchrow)

    def put_live(self, user_id, payload, fingerprint, account_summary=None, *, active=True):
        self.live[user_id] = {
            "session_id": f"owner:{user_id}", "user_id": user_id, "mode": "LIVE",
            "encrypted_payload": payload, "fingerprint": fingerprint, "active": active,
            "last_test_ok": True, "last_test_at": None, "last_error": None,
            "account_summary": account_summary, "updated_at": None,
        }

    async def _execute(self, query, *args):
        if "protrebot_exchange_account_vault" not in query or not args:
            return
        if "INSERT INTO" in query:
            self.put_live(*args)
        elif query.lstrip().startswith("DELETE"):
            self.live.pop(args[0], None)
        elif "active = FALSE" in query and args[0] in self.live:
            self.live[args[0]]["active"] = False

    async def _fetchrow(self, query, *args):
        if "protrebot_exchange_account_vault" in query:
            row = self.live.get(args[0])
            return dict(row) if row else None
        return None
