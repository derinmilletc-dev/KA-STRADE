import asyncio
from tests.test_demo_hedge_routes import *  # noqa
from app import demo_virtual as virtual

def test_close_waits_for_orders_in_flight(env, monkeypatch):
    inner = virtual.market
    async def slow(a, path, params):
        await asyncio.sleep(0.02); return await inner(a, path, params)
    monkeypatch.setattr(virtual, "market", slow)
    async def go():
        await open_account(env.app)
        body = lambda s: manual.OrderBody(symbol="BTCUSDT", direction=s, order_type="MARKET", margin_usdt=20, leverage=5, no_stop=True, no_targets=True, confirmation="")
        for s in ("SHORT", "LONG"): await manual.ticket_open(env.request, body(s))
        presses = [asyncio.ensure_future(manual.ticket_open(env.request, body("SHORT"))) for _ in range(5)]
        await asyncio.sleep(0.25)
        for s in ("SHORT", "LONG"):
            await demo.demo_close_position(env.request, demo.ClosePositionRequest(symbol="BTCUSDT", position_side=s, confirmation="DEMO KAPAT"))
        await asyncio.gather(*presses, return_exceptions=True)
        assert await rows(env) == {}, "kapatmadan sonra açık pozisyon kaldı"
    asyncio.run(go())
