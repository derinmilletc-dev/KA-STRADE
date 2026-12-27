"""Canlı motor + gerçek canlı istemci, borsa olarak sanal borsa: Long ve Short ayrı açılır, korunur, kapanır. Ağ yok."""
from __future__ import annotations

import asyncio
from decimal import Decimal
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch
from urllib.parse import parse_qsl, urlsplit

import httpx

from app import account_fence, demo_virtual as virtual, v25_execution as live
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


def test_long_and_short_live_side_by_side(app):  # noqa: F811
    async def scenario():
        await open_account(app)
        async with httpx.AsyncClient(transport=httpx.MockTransport(exchange)) as http:
            client = live.BinanceLiveClient(http, KEY, virtual.TOKEN)
            await client.signed("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true"})
            state = live.initial_state()
            state.update({"live_session_authorization": {"user_id": "u1"}, "recovery_ready": True, "real_trading_locked": False, "manual_hedge": True, "lock": asyncio.Lock(),
                          "manual_daily_limit": {"day": live.utc_day_key(), "mode": "none"}})
            application = SimpleNamespace(state=SimpleNamespace(v25_execution=state, db_pool=None, maintenance={"mode": "NORMAL"}))

            async def open_side_as(direction, intent_id):
                return await open_side(direction, intent_id)

            async def open_side(direction, intent_id=None):
                body = live.LiveOrderRequest(symbol="BTCUSDT", direction=direction, margin_usdt=50, leverage=2,
                                             stop_loss=spec(direction)["stop_loss"], tp1=spec(direction)["targets"][0],
                                             tp2=spec(direction)["targets"][1], tp3=spec(direction)["targets"][2],
                                             intent_id=intent_id or f"test-intent-{direction.lower()}")
                with patch.object(live, "build_live_spec", AsyncMock(return_value=spec(direction))):
                    result = await live.execute_live_order(application, body, source="MANUAL")
                return result["plan"]

            with patch.object(account_fence, "begin_entry", AsyncMock(return_value="t")), patch.object(account_fence, "end_entry", AsyncMock()), patch.multiple(live, client_for=lambda application, request=None: client,
                                client_for_with_credentials=lambda application, credentials=None, request=None: client,
                                spread_bps=AsyncMock(return_value=1.0), readiness=lambda *a, **k: {"ready": True},
                                live_liquidation_risk=AsyncMock(return_value={"verified": True}), persist_state=lambda state: None,
                                is_armed=lambda state: True, refresh_account_daily_ledger=AsyncMock(return_value={}),
                                live_symbol_rules=AsyncMock(return_value=RULES)):
                long_plan = await open_side("LONG")
                short_plan = await open_side("SHORT")

                async def view(side, path):
                    return await client.side_view(side).signed("GET", path, {"symbol": "BTCUSDT"})

                for side, plan in (("LONG", long_plan), ("SHORT", short_plan)):
                    assert plan["position_side"] == side
                    assert float((await view(side, "/fapi/v3/positionRisk"))[0]["positionAmt"]) == (1 if side == "LONG" else -1)
                    assert len(await view(side, "/fapi/v1/openAlgoOrders")) >= 2, f"{side} stop/hedef yok"

                for _ in range(2):
                    await live.reconcile(application)
                assert [long_plan["protection_state"], short_plan["protection_state"]] == ["MATCHED", "MATCHED"]
                long_orders = {row["algoId"] for row in await view("LONG", "/fapi/v1/openAlgoOrders")}

                await live.close_manual_symbol(live.plan_client(client, short_plan), "BTCUSDT", f"manual-close-{short_plan['id']}", None)
                short_plan["status"] = "KAPATMA EMRİ GÖNDERİLDİ"
                short_plan.setdefault("close_client_order_ids", []).append(live.client_id_for("CLOSE", f"manual-close-{short_plan['id']}"))
                for _ in range(3):
                    await live.reconcile(application)

                assert float((await view("LONG", "/fapi/v3/positionRisk"))[0]["positionAmt"]) == 1
                assert {row["algoId"] for row in await view("LONG", "/fapi/v1/openAlgoOrders")} == long_orders
                assert await view("SHORT", "/fapi/v1/openAlgoOrders") == []
                assert long_plan["status"] not in {"KAPANDI", "İPTAL"} and short_plan["status"] == "KAPANDI"

                # Stop değiştirme, ek alım ve kısmi kapatma yalnız kendi tarafında.
                again = await open_side_as("SHORT", "test-intent-short-2")
                await live.reconcile(application)
                short_orders = {row["algoId"] for row in await view("SHORT", "/fapi/v1/openAlgoOrders")}
                own = live.plan_client(client, long_plan)
                await live.manual_update_protection(own, state, long_plan, stop_loss=99.0, targets={})
                await live.manual_add_to_position(own, state, long_plan, margin_usdt=25)
                await live.manual_reduce_position(own, state, long_plan, percent=50)
                await live.reconcile(application)
                assert float((await view("LONG", "/fapi/v3/positionRisk"))[0]["positionAmt"]) == 0.75  # 1 + 0,5 ek, sonra yarısı
                assert float((await view("SHORT", "/fapi/v3/positionRisk"))[0]["positionAmt"]) == -1
                assert {row["algoId"] for row in await view("SHORT", "/fapi/v1/openAlgoOrders")} == short_orders
                assert [long_plan["protection_state"], again["protection_state"]] == ["MATCHED", "MATCHED"]

                # Acil durdurma iki tarafı da kapatır.
                request = SimpleNamespace(app=application)
                body = live.EmergencyRequest(confirmation="CANLI ACİL DURDUR", close_tracked_positions=True)
                result = await live._emergency_stop_locked(request, {"id": "u1"}, body)
                assert result["closed_tracked_positions"] == 2
                for side in ("LONG", "SHORT"):
                    assert all(float(row["positionAmt"]) == 0 for row in await view(side, "/fapi/v3/positionRisk"))
                    assert await view(side, "/fapi/v1/openAlgoOrders") == []

    asyncio.run(scenario())
