"""Demo Hedge: mevcut Demo motoru pozisyonun TEK tarafını görür.

Motor "bir coinde tek pozisyon" varsayar. Bu sarmalayıcı istemciye taraf (LONG/SHORT) verilince okumalarda yalnız o
tarafın pozisyon ve emirleri döner, gönderilen emirlere de taraf yazılır. Motorun koruma kodu değişmeden çalışır ve
bir tarafın işlemi diğerinin stopuna ya da hedefine dokunamaz. Tek yön modundaki (BOTH) akış bu modülü kullanmaz.
"""
from __future__ import annotations

from typing import Any

SIDES = {"LONG", "SHORT"}
_FILTERED = {"/fapi/v3/positionRisk", "/fapi/v1/openOrders", "/fapi/v1/openAlgoOrders", "/fapi/v1/allOrders",
             "/fapi/v1/allAlgoOrders", "/fapi/v1/userTrades"}
_ORDERS = {"/fapi/v1/order", "/fapi/v1/order/test", "/fapi/v1/algoOrder"}


class SideClient:
    def __init__(self, client: Any, side: str) -> None:
        if side not in SIDES:
            raise ValueError("side must be LONG or SHORT")
        self._client, self.side = client, side

    def __getattr__(self, name: str) -> Any:
        return getattr(self._client, name)

    async def signed(self, method: str, path: str, params: dict[str, Any] | None = None, **kwargs: Any) -> Any:
        verb = method.upper()
        # Motor "tek yön mü" diye sorar; bu görünüm gerçekten tek yönlüdür.
        if verb == "GET" and path == "/fapi/v1/positionSide/dual":
            return {"dualSidePosition": False}
        if verb == "POST" and path in _ORDERS:
            params = {**(params or {}), "positionSide": self.side}
            params.pop("reduceOnly", None)  # Binance Hedge modunda reduceOnly kabul etmez
        args = () if params is None else (params,)
        result = await self._client.signed(method, path, *args, **kwargs)
        if verb == "GET" and path in _FILTERED and isinstance(result, list):
            return [row for row in result if str(row.get("positionSide") or "BOTH").upper() == self.side]
        return result


def client_for_plan(client: Any, plan: dict[str, Any]) -> Any:
    """Planın tarafı varsa o tarafın görünümü; tek yön planlarında istemci aynen döner."""
    side = str(plan.get("position_side") or "BOTH").upper()
    return SideClient(client, side) if side in SIDES else client


def plan_side(plan: dict[str, Any]) -> str:
    return str(plan.get("position_side") or "BOTH").upper()


def same_side(plan: dict[str, Any], side: str) -> bool:
    """`side` BOTH ise ayrım yok; değilse yalnız o tarafın (ya da tek yön dönemi) planı."""
    return side == "BOTH" or plan_side(plan) in ("BOTH", side)


def without_other_side(rows: list[dict[str, Any]], symbol: str, side: str) -> list[dict[str, Any]]:
    """Bu coinin karşı taraftaki pozisyonu yeni girişe engel sayılmaz; diğer her şey (limitler için) sayılır."""
    return [row for row in rows
            if not (str(row.get("symbol")).upper() == symbol and str(row.get("position_side")) not in ("BOTH", side))]


def state_for_entry(state: dict[str, Any], symbol: str, side: str) -> dict[str, Any]:
    plans = {key: plan for key, plan in (state.get("plans") or {}).items()
             if not isinstance(plan, dict) or str(plan.get("symbol") or "").upper() != symbol or same_side(plan, side)}
    return {**state, "plans": plans}
