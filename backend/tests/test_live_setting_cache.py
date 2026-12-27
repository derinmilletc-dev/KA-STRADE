import asyncio
from types import SimpleNamespace

from app import v25_execution as v25


def test_account_settings_are_read_once_and_refreshed_after_change(monkeypatch):
    sent = []

    async def fake_request(self, method, path, params, **kwargs):
        sent.append(method)
        return {"dualSidePosition": False}

    async def noop(self):
        return None

    monkeypatch.setattr(v25.BinanceLiveClient, "_request", fake_request)
    monkeypatch.setattr(v25.BinanceLiveClient, "sync_clock", noop)
    monkeypatch.setattr(v25.BinanceLiveClient, "_require_global_ban_clear", lambda *a: None)
    app = SimpleNamespace(state=SimpleNamespace())
    client = v25.BinanceLiveClient(None, "k" * 20, "s" * 20, application=app)

    async def run():
        path = "/fapi/v1/positionSide/dual"
        await client.signed("GET", path)
        await client.signed("GET", path)
        assert sent == ["GET"]
        await client.signed("POST", path, {"dualSidePosition": "true"})
        await client.signed("GET", path)
        assert sent == ["GET", "POST", "GET"]

    asyncio.run(run())
