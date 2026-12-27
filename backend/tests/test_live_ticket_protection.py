"""Canlı motor + gerçek canlı istemci + sanal borsa: işleme özel Stop/Hedef. Ağ yok."""
from __future__ import annotations

import asyncio
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qsl, urlsplit

import httpx

from app import account_fence, demo_virtual as virtual, ticket_protection, v25_execution as live
from test_demo_virtual import PRICE, app, open_account  # noqa: F401  (app: fixture)

KEY = f"{virtual.TOKEN}:u1"


async def exchange(request: httpx.Request) -> httpx.Response:
    path = urlsplit(str(request.url)).path
    params = dict(parse_qsl(urlsplit(str(request.url)).query))
    signed = "signature" in params
    for key in ("signature", "timestamp", "recvWindow"):
        params.pop(key, None)
    if path == "/fapi/v1/time":
        return httpx.Response(200, json={"serverTime": virtual.now_ms()})
    try:
        return httpx.Response(200, json=await virtual.request(KEY, request.method, path, params, signed=signed))
    except Exception as exc:  # noqa: BLE001
        return httpx.Response(400, json={"code": getattr(exc, "exchange_code", -1100), "msg": str(exc)})


def spec(direction):
    long = direction == "LONG"
    return {"symbol": "BTCUSDT", "direction": direction, "side": "BUY" if long else "SELL", "order_type": "MARKET",
            "margin_usdt": 50.0, "leverage": 2, "notional_usdt": 100.0, "quantity": "1.000", "entry_price": "100.00",
            "stop_loss": "90.00" if long else "110.00", "targets": ["120.00", "130.00", "140.00"] if long else ["80.00", "70.00", "60.00"],
            "step": Decimal("0.001"), "min_qty": Decimal("0.001"), "estimated_stop_loss_usdt": 10.0}


RULES = {"tick": Decimal("0.01"), "step": Decimal("0.001"), "min_qty": Decimal("0.001"), "min_notional": Decimal("5")}


def test_ticket_orders_live(app):  # noqa: F811
    async def scenario():
        await open_account(app)
        async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as http:
            client = live.BinanceLiveClient(http, KEY, virtual.TOKEN)
            state = live.initial_state()
            state.update({"live_session_authorization": {"user_id": "u1"}, "recovery_ready": True, "real_trading_locked": False,
                          "lock": asyncio.Lock(), "manual_daily_limit": {"day": live.utc_day_key(), "mode": "none"}})
            state["policy"]["max_loss_per_trade"] = 100.0
            application = SimpleNamespace(state=SimpleNamespace(v25_execution=state, db_pool=None, maintenance={"mode": "NORMAL"}))

            async def open_long():
                body = live.LiveOrderRequest(symbol="BTCUSDT", direction="LONG", margin_usdt=50, leverage=2, stop_loss="80.00",
                                             tp1="120.00", tp2="130.00", tp3="140.00", intent_id="ticket-intent-1")
                with patch.object(live, "build_live_spec", AsyncMock(return_value=spec("LONG") | {"stop_loss": "80.00"})):
                    return (await live.execute_live_order(application, body, source="MANUAL"))["plan"]

            with patch.object(account_fence, "begin_entry", AsyncMock(return_value="t")), patch.object(account_fence, "end_entry", AsyncMock()), patch.multiple(
                    live, client_for=lambda application, request=None: client,
                    client_for_with_credentials=lambda application, credentials=None, request=None: client,
                    spread_bps=AsyncMock(return_value=1.0), readiness=lambda *a, **k: {"ready": True},
                    live_liquidation_risk=AsyncMock(return_value={"verified": True}), persist_state=lambda state: None,
                    is_armed=lambda state: True, refresh_account_daily_ledger=AsyncMock(return_value={}),
                    live_symbol_rules=AsyncMock(return_value=RULES)):
                plan = await open_long()
                await live.manual_add_to_position(client, state, plan, margin_usdt=50)
                await live.reconcile(application)
                first, second = plan["tickets"]

                async def held():
                    return sum(Decimal(r["positionAmt"]) for r in await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": "BTCUSDT"}))

                async def algos():
                    return await client.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})

                before, main = await held(), {r["algoId"] for r in await algos()}
                await live.manual_ticket_protection(client, state, plan, second["id"], 95.0, 110.0)
                for _ in range(2):
                    await live.reconcile(application)
                assert plan["protection_state"] == "MATCHED" and len(await algos()) == len(main) + 2
                assert not state["reconciliation_required"], state["events"][:3]

                # ana stop borsadan silinirse, işlem stopu varken de yeniden kurulur
                await client.signed("DELETE", "/fapi/v1/algoOrder", {"symbol": "BTCUSDT", "algoId": plan["stop_algo_id"]})
                for _ in range(2):
                    await live.reconcile(application)
                assert plan["protection_state"] == "MATCHED", state["events"][:5]
                assert any(r.get("closePosition") for r in await algos()), await algos()

                PRICE["value"] = "94"  # yalnız 2. işlemin stopu
                assert await held() == before - Decimal(second["quantity"])
                await live.reconcile(application)
                assert [t["id"] for t in plan["tickets"]] == [first["id"]], plan["tickets"]
                assert plan["ticket_orders"] == {} and not [r for r in await algos() if ticket_protection.is_ticket_order(r)]
                assert plan["protection_state"] == "MATCHED" and not state["reconciliation_required"]

                # tam kapatmada kalan işlem emirleri temizlenir
                await live.manual_ticket_protection(client, state, plan, first["id"], 85.0, 125.0)
                await live.close_manual_symbol(client, "BTCUSDT", f"manual-close-{plan['id']}", None)
                plan["status"] = "KAPATMA EMRİ GÖNDERİLDİ"
                await live.sweep_ticket_orders(client, state, "BTCUSDT")
                assert plan["ticket_orders"] == {} and not [r for r in await algos() if ticket_protection.is_ticket_order(r)]

    asyncio.run(scenario())
