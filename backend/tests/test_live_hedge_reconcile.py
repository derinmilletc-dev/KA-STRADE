import asyncio
from types import SimpleNamespace
from unittest.mock import AsyncMock, patch

from app import v25_execution as live


class Client:
    time_offset_ms = 0

    def __init__(self, side=None, deleted=None):
        self.position_side, self.deleted = side, [] if deleted is None else deleted

    def side_view(self, side):
        return Client(side, self.deleted)

    async def signed(self, method, path, params=None):
        if method == "DELETE":
            self.deleted.append(params["algoId"])
        return {}


def algo(algo_id, side):
    return {"symbol": "BTCUSDT", "algo_id": algo_id, "client_algo_id": live.LIVE_CLIENT_PREFIX + str(algo_id), "position_side": side}


def test_plan_sees_only_its_side():
    rows = [algo(1, "LONG"), algo(2, "SHORT")]
    assert live.algos_for_plan(rows, {"position_side": "SHORT"}) == rows[1:]
    assert live.algos_for_plan(rows, {}) == rows
    assert live.plan_client(Client(), {"position_side": "LONG"}).position_side == "LONG"
    assert live.plan_client(Client(), {}).position_side is None


def test_orphan_cleanup_keeps_the_open_sides_stop():
    client = Client()
    state = {"plans": {"a": {"symbol": "BTCUSDT", "position_side": "LONG", "status": "KORUMA AKTİF"}}, "events": []}
    with patch.object(live, "live_plan_position", AsyncMock(return_value=None)):
        cancelled = asyncio.run(live.cleanup_orphan_protection_orders(client, state, {}, [algo(1, "LONG"), algo(2, "SHORT")]))
    assert cancelled == 1 and client.deleted == [2]


def test_close_target_uses_the_plans_own_position():
    seen = []

    async def position(client, symbol):
        return {"side": client.position_side}

    async def step(client, state, plan, row, book=None):
        seen.append((client.position_side, row["side"]))

    state = {"plans": {side: {"symbol": "BTCUSDT", "position_side": side, "status": "KORUMA AKTİF", "close_target": {}}
                       for side in ("LONG", "SHORT")}}
    with patch.object(live, "live_plan_position", position), patch.object(live, "manual_close_target_step", step):
        asyncio.run(live.run_manual_close_targets(Client(), state, {}))
    assert seen == [("LONG", "LONG"), ("SHORT", "SHORT")]
