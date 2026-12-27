"""Sanal borsa: demo motorunun Binance istekleri süreç içinde yanıtlanır. Ağ yok."""
from __future__ import annotations

import asyncio
import sys
import uuid
from decimal import Decimal
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

import pytest

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app import binance_demo, demo_virtual as virtual
from app import account_store as store

PRICE = {"value": "100"}


async def market(app, path, params):
    if path.endswith("klines"):
        return []
    if params.get("symbol"):
        return {"symbol": params["symbol"], "price": PRICE["value"]}
    return [{"symbol": "BTCUSDT", "price": PRICE["value"]}]


@pytest.fixture
def app():
    path = Path(__file__).parent / (".virtual-test-" + uuid.uuid4().hex + ".sqlite3")
    application = SimpleNamespace(state=SimpleNamespace(
        db_pool=None, account_settings_path=path,
        v22_commercial={"state": {"users": []}, "auth_baseline": {}}))
    PRICE["value"] = "100"
    virtual._ON.clear()
    virtual._SETTLED.clear()
    virtual.bind(application)
    with patch.object(virtual, "market", market), patch.object(virtual, "SETTLE_EVERY", 0):
        yield application
    virtual.bind(None)
    for suffix in ("", "-wal", "-shm"):
        Path(str(path) + suffix).unlink(missing_ok=True)


def run(coro):
    return asyncio.run(coro)


async def open_account(app, user="u1"):
    async with store.edit(SimpleNamespace(app=app), user) as doc:
        doc[virtual.KEY] = virtual.fresh()


def client(user="u1"):
    # Gerçek istemci sınıfı: ağ istemcisi yok, anahtar sanal.
    api = binance_demo.BinanceDemoClient(None, f"{virtual.TOKEN}:{user}", virtual.TOKEN)
    api.sync_clock = AsyncMock()
    return api


async def order(api, side="BUY", qty="1", **extra):
    return await api.signed("POST", "/fapi/v1/order", {"symbol": "BTCUSDT", "side": side, "type": "MARKET", "quantity": qty, **extra})


async def algo(api, kind, trigger, side="SELL", **extra):
    return await api.signed("POST", "/fapi/v1/algoOrder", {
        "symbol": "BTCUSDT", "side": side, "type": kind, "triggerPrice": trigger, "algoType": "CONDITIONAL", **extra})


async def account(api):
    return await api.signed("GET", "/fapi/v3/account")


async def positions(api):
    return await api.signed("GET", "/fapi/v3/positionRisk", {"symbol": "BTCUSDT"})


def test_market_order_partial_take_profit_and_stop(app):
    async def scenario():
        await open_account(app)
        api = client()
        await api.signed("POST", "/fapi/v1/leverage", {"symbol": "BTCUSDT", "leverage": 5})
        filled = await order(api)
        assert filled["status"] == "FILLED" and filled["avgPrice"] == "100"
        await algo(api, "STOP_MARKET", "95", closePosition="true")
        await algo(api, "TAKE_PROFIT_MARKET", "110", quantity="0.4", reduceOnly="true")
        data = await account(api)
        assert Decimal(data["totalWalletBalance"]) == Decimal("9999.95")          # açılış ücreti
        assert Decimal(data["availableBalance"]) == Decimal("9979.95")            # 100 / 5 teminat
        PRICE["value"] = "110"
        row = (await positions(api))[0]
        assert Decimal(row["positionAmt"]) == Decimal("0.6")                       # hedef payı kadar kapandı
        PRICE["value"] = "94"
        assert await positions(api) == []                                          # stop kalanı kapattı
        assert await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"}) == []
        wallet = Decimal((await account(api))["totalWalletBalance"])
        # +4 (0,4 × 10) - 3 (0,6 × 5) - ücretler
        assert Decimal("10000.8") < wallet < Decimal("10001")
    run(scenario())


def test_limit_order_waits_then_fills_and_can_be_cancelled(app):
    async def scenario():
        await open_account(app)
        api = client()
        waiting = await api.signed("POST", "/fapi/v1/order", {
            "symbol": "BTCUSDT", "side": "BUY", "type": "LIMIT", "quantity": "1", "price": "90", "newClientOrderId": "a"})
        other = await api.signed("POST", "/fapi/v1/order", {
            "symbol": "BTCUSDT", "side": "BUY", "type": "LIMIT", "quantity": "1", "price": "80", "newClientOrderId": "b"})
        assert waiting["status"] == "NEW" and await positions(api) == []
        await api.signed("DELETE", "/fapi/v1/order", {"symbol": "BTCUSDT", "orderId": other["orderId"]})
        PRICE["value"] = "89"
        row = (await positions(api))[0]
        assert Decimal(row["entryPrice"]) == 90                                    # limit fiyatından
        found = await api.signed("GET", "/fapi/v1/order", {"symbol": "BTCUSDT", "origClientOrderId": "b"})
        assert found["status"] == "CANCELED"
    run(scenario())


def test_liquidation_loses_only_the_margin(app):
    async def scenario():
        await open_account(app)
        api = client()
        await api.signed("POST", "/fapi/v1/leverage", {"symbol": "BTCUSDT", "leverage": 10})
        await order(api, qty="10")                                                 # 100 teminat
        PRICE["value"] = "50"
        assert await positions(api) == []
        assert Decimal((await account(api))["totalWalletBalance"]) == Decimal("9899.5")
    run(scenario())


def test_rejections_match_binance_codes(app):
    async def scenario():
        await open_account(app)
        api = client()
        for call, code in (
            (order(api, qty="100000"), -2019),                                     # teminat yok
            (order(api, side="SELL", reduceOnly="true"), -2022),                   # kapatılacak pozisyon yok
            (algo(api, "STOP_MARKET", "101", closePosition="true"), -2021),        # hemen tetiklenir
            (api.signed("GET", "/fapi/v1/order", {"symbol": "BTCUSDT", "orderId": 9}), -2013),
        ):
            with pytest.raises(binance_demo.BinanceDemoError) as caught:
                await call
            assert caught.value.exchange_code == code
    run(scenario())


def test_members_are_isolated_and_key_cannot_be_guessed(app):
    async def scenario():
        await open_account(app, "u1")
        await open_account(app, "u2")
        await order(client("u1"))
        assert await positions(client("u2")) == []
    run(scenario())
    assert not virtual.is_virtual("KAISVIRTUAL:u1")
    assert virtual.is_virtual(f"{virtual.TOKEN}:u1")


def test_fill_events_are_reported_once(app):
    async def scenario():
        await open_account(app)
        api = client()
        sent = await order(api, newClientOrderId="entry-1")
        with patch.object(virtual, "EVENT_DELAY_MS", 0):
            first = await virtual.fill_events(api.api_key)
            assert [(e["o"]["c"], e["o"]["i"], e["o"]["x"], e["o"]["z"]) for e in first] == [("entry-1", sent["orderId"], "TRADE", "1")]
            assert await virtual.fill_events(api.api_key) == []
    run(scenario())


def test_session_gets_virtual_key_only_without_a_real_demo_key(app):
    async def scenario():
        cache, meta = {}, {}
        await virtual.apply_session(app, "s1", "u1", cache, meta)
        assert cache == {}                                                         # üye açmadıysa hiçbir şey olmaz
        await open_account(app)
        virtual._ON.clear()
        await virtual.apply_session(app, "s1", "u1", cache, meta)
        assert virtual.is_virtual(cache[("s1", "TESTNET")][0]) and meta[("s1", "TESTNET")]["virtual"]
        assert ("s1", "LIVE") not in cache
        real_cache = {("s2", "TESTNET"): ("real", "secret")}
        real_meta = {("s2", "TESTNET"): {"active": True}}
        await virtual.apply_session(app, "s2", "u1", real_cache, real_meta)
        assert real_cache[("s2", "TESTNET")] == ("real", "secret")                 # gerçek anahtar korunur
    run(scenario())


def test_background_pass_runs_stops_without_the_site_open(app):
    async def scenario():
        await open_account(app)
        api = client()
        await order(api)
        await algo(api, "STOP_MARKET", "95", closePosition="true")
        PRICE["value"] = "90"
        assert await virtual.run_once(app) == 1
        saved = await virtual.load(app, "u1")
        assert saved["positions"] == {}
    run(scenario())


def test_closed_plan_does_not_block_the_same_coin():
    closed = {"symbol": "BTCUSDT", "provenance_state": "CONFIRMED", "status": "KAPANDI", "position_status": "CLOSED"}
    running = {**closed, "status": "OPEN", "position_status": "OPEN"}
    assert binance_demo.find_conflicting_confirmed_plan({"a": closed}, {"symbol": "BTCUSDT"}) is None
    assert binance_demo.find_conflicting_confirmed_plan({"a": running}, {"symbol": "BTCUSDT"}) is running
    assert ("GET", "/fapi/v1/leverageBracket") in binance_demo.PRIVATE_PATHS


def test_status_says_whether_the_virtual_account_is_in_use():
    request = SimpleNamespace(state=SimpleNamespace(member={"id": "u1"}), app=None)
    for key, expected in ((f"{virtual.TOKEN}:u1", True), ("real-demo-key-123", False)):
        with patch("app.exchange_connections.ensure_session_cache", AsyncMock()), \
                patch("app.exchange_connections.session_credentials_for_request", return_value=(key, "secret-123456")), \
                patch.object(binance_demo, "state_for", return_value={}), \
                patch.object(binance_demo, "public_status", return_value={}):
            assert run(binance_demo.demo_status(request))["virtual"] is expected


def test_virtual_key_is_bound_only_on_demo_requests():
    async def scenario(path):
        from app import exchange_connections as vault

        request = SimpleNamespace(app=SimpleNamespace(state=SimpleNamespace(db_pool=None)),
                                  state=SimpleNamespace(member={"id": "u1"}), headers={"x-protrebot-session": "s"},
                                  url=SimpleNamespace(path=path))
        with patch.object(vault, "_read_session_cache", AsyncMock()), patch.object(vault, "session_id", return_value="s"), \
                patch.object(virtual, "apply_session", AsyncMock()) as apply:
            await vault._load_session_cache(request, include_live=False)
        return apply.await_count

    assert run(scenario("/api/binance-demo/account")) == 1
    assert run(scenario("/api/v25/status")) == 0


def test_reset_keeps_order_numbers_so_old_plans_never_collide():
    old = {**virtual.fresh(), "next_id": 42, "positions": {"BTCUSDT": {}}}
    account = virtual.emptied(old)
    assert account["next_id"] == 42 and account["delivered"] == 42 and account["positions"] == {}


def test_reset_cancels_only_the_virtual_sessions_plans():
    for key, expected in ((f"{virtual.TOKEN}:u1", "İPTAL"), ("real-demo-key-123", "DOLUM BEKLİYOR")):
        state = {"lock": asyncio.Lock(), "plans": {"a": {"status": "DOLUM BEKLİYOR", "position_status": "PENDING"}}}
        with patch("app.exchange_connections.ensure_session_cache", AsyncMock()), \
                patch("app.exchange_connections.session_credentials_for_request", return_value=(key, "secret-123456")), \
                patch.object(binance_demo, "state_for", return_value=state), \
                patch.object(binance_demo, "persist_runtime"):
            run(virtual._drop_plans(SimpleNamespace()))
        assert state["plans"]["a"]["status"] == expected


def test_demo_order_preflight_can_read_the_spread():
    assert "/fapi/v1/ticker/bookTicker" in binance_demo.PUBLIC_PATHS


def test_virtual_orders_keep_working_while_binance_blocks_the_server(app):
    """Canlı hata: saat eşitleme Binance'e çıkıyordu; engel sırasında stop kurulamayıp pozisyon kapanıyordu."""
    blocked = {"active": True, "message": "Binance geçici olarak engelledi."}
    api = binance_demo.BinanceDemoClient(None, f"{virtual.TOKEN}:u1", virtual.TOKEN)  # saat eşitleme taklit edilmiyor
    with patch.object(binance_demo, "DEMO_CLOCK_SYNCED_AT", -10**9), \
            patch.object(binance_demo.BINANCE_GLOBAL_BAN, "public_status", lambda *_: blocked):
        async def flow():
            await open_account(app)
            await order(api)
            await algo(api, "STOP_MARKET", "90", closePosition="true")
            return await positions(api)
        assert run(flow())


def test_target_added_later_closes_the_whole_position(app):
    """Hedefsiz açılan işleme sonradan tek hedef konur ve taşınır; tam-kapatma emri olduğu için miktar taşımaz."""
    from decimal import Decimal as D

    api = client()
    plan = {"id": "planid1", "symbol": "BTCUSDT", "source": "MANUAL", "status": "OPEN", "position_status": "OPEN", "no_targets": True,
            "targets": [], "protection_ids": []}
    state = {"plans": {"planid1": plan}, "events": []}

    async def flow():
        await open_account(app)
        await order(api)
        with patch.object(binance_demo, "persist_runtime"):
            for price in (110, 120):
                await binance_demo._set_single_target(api, state, plan, {1: price}, D("0.1"), D("100"), True, "SELL")
        return (await account_algos(api))

    async def account_algos(api):
        return await api.signed("GET", "/fapi/v1/openAlgoOrders", {"symbol": "BTCUSDT"})

    algos = run(flow())
    assert [(a["triggerPrice"], a["closePosition"]) for a in algos] == [("120", True)]
    assert plan["targets"] == ["120"] and plan["protection_ids"] == [plan["tp1_algo_id"]]


def test_prices_come_from_the_live_stream_only_while_it_is_fresh(app):
    stream = SimpleNamespace(last_message_at=virtual.time.monotonic(), snapshot=lambda: [{"symbol": "BTCUSDT", "lastPrice": "123"}])
    with patch.object(virtual, "TICKER_STREAM", stream):
        assert run(virtual.all_prices(app)) == {"BTCUSDT": Decimal("123")}
        stream.last_message_at -= 10  # yayın sustu: eski fiyatla işlem açılmaz
        assert run(virtual.all_prices(app)) == {"BTCUSDT": Decimal("100")}


def test_orders_tapped_at_the_same_moment_are_queued_not_rejected():
    from app import demo_manual

    state, running, seen = {}, [], []

    async def slow(request, body):
        running.append(body)
        seen.append(len(running))
        await asyncio.sleep(0.01)
        running.remove(body)
        return body

    async def flow():
        with patch.object(binance_demo, "state_for", return_value=state), patch.object(demo_manual, "_open_ticket", slow):
            return await asyncio.gather(*(demo_manual.ticket_open(None, n) for n in range(5)))

    assert run(flow()) == [0, 1, 2, 3, 4] and max(seen) == 1


# --- Hedge modu: aynı coinde long ve short yan yana ------------------------------------------------------------------

def hedge_account() -> dict:
    account = virtual.fresh()
    virtual.change({virtual.KEY: account}, "POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true"}, None, {})
    return account


def hedge_order(account, side, position_side, qty="1", price="100"):
    prices = {"BTCUSDT": Decimal(price)}
    return virtual.place_order(account, {"symbol": "BTCUSDT", "side": side, "positionSide": position_side, "quantity": qty},
                               Decimal(price), prices)


def test_hedge_keeps_long_and_short_side_by_side():
    account = hedge_account()
    hedge_order(account, "BUY", "LONG")
    hedge_order(account, "SELL", "SHORT", price="110")
    rows = virtual.position_rows(account, {"BTCUSDT": Decimal("110")}, "BTCUSDT")
    assert {(r["positionSide"], r["positionAmt"], r["entryPrice"]) for r in rows} == {("LONG", "1", "100"), ("SHORT", "-1", "110")}


def test_hedge_closing_one_side_leaves_the_other_and_its_stop():
    account = hedge_account()
    hedge_order(account, "BUY", "LONG")
    hedge_order(account, "SELL", "SHORT")
    for side, position_side, trigger in (("SELL", "LONG", "90"), ("BUY", "SHORT", "120")):
        virtual.place_algo(account, {"symbol": "BTCUSDT", "side": side, "positionSide": position_side, "type": "STOP_MARKET",
                                     "triggerPrice": trigger, "closePosition": "true"}, Decimal("100"))
    virtual.step(account, "BTCUSDT", Decimal("89"), Decimal("100"), virtual.now_ms() + 1, virtual.now_ms() + 2)
    assert list(account["positions"]) == ["BTCUSDT|SHORT"]
    assert [a["positionSide"] for a in account["algos"] if a["algoStatus"] == "NEW"] == ["SHORT"]


def test_hedge_closing_order_never_opens_the_opposite_side():
    account = hedge_account()
    hedge_order(account, "BUY", "LONG")
    hedge_order(account, "SELL", "LONG", qty="5")
    assert account["positions"] == {}
    with pytest.raises(virtual.Reject):
        hedge_order(account, "SELL", "LONG")


def test_position_mode_rules():
    account = virtual.fresh()
    with pytest.raises(virtual.Reject):
        hedge_order(account, "BUY", "LONG")  # tek yön modunda taraf gönderilemez
    account = hedge_account()
    with pytest.raises(virtual.Reject):
        hedge_order(account, "BUY", "BOTH")
    hedge_order(account, "BUY", "LONG")
    with pytest.raises(virtual.Reject):
        virtual.change({virtual.KEY: account}, "POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "false"}, None, {})
