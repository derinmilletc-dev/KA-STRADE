import asyncio
import json

import pytest

from app import farmer_market_stream as ms


def run(awaitable):
    return asyncio.run(awaitable)


class Clock:
    def __init__(self, now=1000.0):
        self.now = now

    def __call__(self):
        return self.now


class FakeSocket:
    def __init__(self, messages=(), fail_after=False):
        self.messages, self.sent, self.fail_after = list(messages), [], fail_after
        self.started = asyncio.Event()

    async def __aenter__(self):
        return self

    async def __aexit__(self, *a):
        return False

    async def send(self, m):
        self.sent.append(json.loads(m))

    async def recv(self):
        self.started.set()
        if self.messages:
            return self.messages.pop(0)
        if self.fail_after:
            raise OSError("drop")
        await asyncio.Event().wait()


class FakeConnector:
    def __init__(self, sockets):
        self.sockets, self.urls = list(sockets), []

    def __call__(self, url, *a, **k):
        self.urls.append(url)
        return self.sockets.pop(0)


def book(symbol="BTCUSDT", b="100.0", a="100.1", E=5):
    return {"e": "bookTicker", "s": symbol, "b": b, "B": "2", "a": a, "A": "3", "E": E}


def mark(symbol="BTCUSDT", p="100.05", r="0.0001", T=999):
    return {"e": "markPriceUpdate", "E": 7, "s": symbol, "p": p, "i": "100.04", "r": r, "T": T}


def depth(symbol="BTCUSDT"):
    return {"e": "depthUpdate", "E": 9, "s": symbol, "b": [["100.0", "5"], ["99.9", "5"]], "a": [["100.1", "4"], ["100.3", "9"]]}


def test_parse_book_rejects_bad_crossed_negative_and_foreign_symbols():
    assert ms.parse_book(book(), 1.0).spread_bps == pytest.approx(0.1 / 100.05 * 10_000)
    assert ms.parse_book(book(b="101", a="100"), 1.0) is None           # çapraz defter
    assert ms.parse_book(book(b="0"), 1.0) is None
    assert ms.parse_book(book(b="nan"), 1.0) is None
    assert ms.parse_book(book(symbol="btcusdt"), 1.0) is None
    assert ms.parse_book(book(symbol="BTCUSDC"), 1.0) is None
    assert ms.parse_book({**book(), "B": "-1"}, 1.0) is None


def test_parse_mark_and_depth():
    m = ms.parse_mark(mark(), 1.0)
    assert (m.mark, m.funding_rate, m.next_funding_ms) == (100.05, 0.0001, 999)
    assert ms.parse_mark(mark(p="-1"), 1.0) is None
    assert ms.parse_mark({**mark(), "r": None}, 1.0) is None
    d = ms.parse_depth(depth(), 1.0)
    assert d.bids[0] == (100.0, 5.0)
    assert d.notional_within("BUY", 5) == pytest.approx(100.1 * 4)          # yalnız orta fiyata 5 bp içindeki
    assert ms.parse_depth({**depth(), "b": [["x", "1"]]}, 1.0) is None
    assert ms.parse_depth({**depth(), "b": [["101", "1"]]}, 1.0) is None     # bid > ask


def test_stale_data_is_not_returned_and_unknown_symbols_are_ignored():
    clock = Clock()
    s = ms.FarmerMarketStream(connector=FakeConnector([]), clock=clock, stale_after=5)
    s._symbols = ("BTCUSDT",)
    s._on_public(book())
    s._on_public(book(symbol="ETHUSDT"))                                    # abone olunmayan: yok sayılır
    assert s.book("BTCUSDT") is not None and s.book("ETHUSDT") is None
    clock.now += 5.01
    assert s.book("BTCUSDT") is None                                        # bayat = bilinmiyor
    clock.now -= 100                                                        # geri giden saat de taze sayılmaz
    assert s.book("BTCUSDT") is None


def test_configure_validates_symbols_and_depth_subset():
    s = ms.FarmerMarketStream(connector=FakeConnector([]))
    for bad in ([f"T{i}USDT" for i in range(101)], ["btcusdt"], ["BTCUSDT", "BTCUSDT"], ["BTCUSD"], "BTCUSDT"):
        with pytest.raises(ValueError):
            run(s.configure(bad))
    with pytest.raises(ValueError):
        run(s.configure(["BTCUSDT"], ["ETHUSDT"]))                          # derinlik, izlenenlerin alt kümesi olmalı
    with pytest.raises(ValueError):
        run(s.configure([f"T{i}USDT" for i in range(30)], [f"T{i}USDT" for i in range(21)]))


def test_end_to_end_routes_public_and_market_and_ingests_wrapped_payloads():
    async def scenario():
        pub = FakeSocket([json.dumps(book()), json.dumps({"stream": "x", "data": depth()}), json.dumps({"result": None, "id": 1})])
        mkt = FakeSocket([json.dumps(mark())])
        conn = FakeConnector([pub, mkt])
        s = ms.FarmerMarketStream(connector=conn, clock=Clock())
        await s.configure(["BTCUSDT", "ETHUSDT"], ["BTCUSDT"])
        try:
            await asyncio.wait_for(pub.started.wait(), 1)
            await asyncio.wait_for(mkt.started.wait(), 1)
            await asyncio.sleep(0.05)
            assert conn.urls == [ms.PUBLIC_URL, ms.MARKET_URL]
            assert pub.sent[0]["params"] == ["btcusdt@bookTicker", "ethusdt@bookTicker", "btcusdt@depth10@100ms"]
            assert mkt.sent[0]["params"] == ["btcusdt@markPrice@1s", "ethusdt@markPrice@1s"]
            assert s.book("BTCUSDT").ask == 100.1 and s.mark("BTCUSDT").funding_rate == 0.0001
            assert s.depth("BTCUSDT") is not None and s.depth("ETHUSDT") is None
            assert s.status()["stream_count"] == 5 and s.status()["public_connected"]
        finally:
            await s.close()

    run(scenario())


def test_reconnects_after_a_drop_and_drops_removed_symbols(monkeypatch):
    real_sleep = asyncio.sleep

    async def fast_sleep(_):
        await real_sleep(0.001)          # gerçekten bekler (olay döngüsü aç kalır) ama çok kısa

    async def scenario():
        monkeypatch.setattr(ms.asyncio, "sleep", fast_sleep)
        first, second = FakeSocket([json.dumps(book())], fail_after=True), FakeSocket()
        s = ms.FarmerMarketStream(connector=FakeConnector([first, second] + [FakeSocket() for _ in range(5)]), clock=Clock())
        await s.configure(["BTCUSDT"])
        try:
            await asyncio.wait_for(second.started.wait(), 2)
            assert s.status()["reconnects"] >= 1
            await s.configure(["ETHUSDT"])
            assert s.book("BTCUSDT") is None                               # çıkarılan sembolün verisi silinir
        finally:
            await s.close()

    run(scenario())
