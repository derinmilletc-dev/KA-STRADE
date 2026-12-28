"""Demo'da grafikli manuel işlem ekranının sunucu karşılığı.

Ekran canlıdakinin aynısıdır ve aynı adresleri `/api/binance-demo/cockpit/*` altında çağırır. Her şey Binance Futures
Demo motoruna (binance_demo) gider; canlı motor (v25_execution) içe aktarılmaz, gerçek hesaba emir gitmesi mümkün değildir.
"""
from __future__ import annotations

import asyncio
import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from .demo_hedge import client_for_plan, plan_side

router = APIRouter(prefix="/api/binance-demo/cockpit", tags=["Demo Manual Terminal"])

INTRO_VERSION = 1
DAILY_AUTO_PCT = 5.0
CLOSED = {"KAPANDI", "İPTAL", "GÜVENLİK İÇİN KAPATILDI", "ACİL DURDURULDU"}


class PreviewBody(BaseModel):
    symbol: str = Field(min_length=5, max_length=20)
    order_type: Literal["MARKET", "LIMIT"] = "MARKET"
    margin_usdt: float = Field(gt=0, le=1_000_000)
    leverage: int = Field(ge=1, le=50)
    reference_price: float = Field(gt=0)
    limit_price: float | None = Field(default=None, gt=0)
    stop_pct: float = Field(default=0, ge=0, le=50)
    tp_pcts: list[float] = Field(default_factory=list, max_length=3)
    tp_split: Literal["60-20-20", "50-30-20", "40-30-30", "34-33-33"] = "60-20-20"
    max_slippage_pct: float = Field(default=0.1, ge=0, le=2.0)


class OrderBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    symbol: str = Field(min_length=5, max_length=20)
    direction: Literal["LONG", "SHORT"]
    order_type: Literal["MARKET", "LIMIT"] = "MARKET"
    seen_price: float | None = Field(default=None, gt=0)
    max_slippage_pct: float | None = Field(default=None, ge=0.01, le=2.0)


class PlanBody(BaseModel):
    model_config = ConfigDict(extra="allow")
    plan_id: str = Field(min_length=6, max_length=64)


class RepriceBody(PlanBody):
    limit_price: float = Field(gt=0)


class TrailBody(PlanBody):
    pct: float | None = Field(default=None, gt=0, le=100)


class TicketProtectionBody(BaseModel):
    plan_id: str = Field(min_length=1, max_length=64)
    ticket_id: str = Field(pattern=r"^t[0-9]{1,4}$")
    stop_loss: float | None = Field(default=None, gt=0)
    take_profit: float | None = Field(default=None, gt=0)


class TicketCloseBody(PlanBody):
    ticket_id: str = Field(pattern=r"^t[0-9]{1,4}$")


class ReduceBody(PlanBody):
    percent: Literal[25, 50, 75]


class DailyLimitBody(BaseModel):
    mode: Literal["fixed", "auto", "none"]
    usdt: float | None = Field(default=None, ge=5, le=1_000_000, allow_inf_nan=False)


class HedgeBody(BaseModel):
    enabled: bool


class IntroBody(BaseModel):
    version: int


def _num(value: Any) -> float | None:
    try:
        result = float(value)
    except (TypeError, ValueError):
        return None
    return result if math.isfinite(result) else None


def _today() -> str:
    return datetime.now(timezone.utc).date().isoformat()


def _plan(request: Request, plan_id: str) -> dict[str, Any]:
    from . import binance_demo as demo

    for plan in demo.state_for(request).get("plans", {}).values():
        if isinstance(plan, dict) and str(plan.get("id")) == str(plan_id):
            return plan
    raise HTTPException(404, "Bu işlem bulunamadı.")


def realized_today(v21: dict[str, Any]) -> float:
    today = _today()
    return sum(
        _num(row.get("realized_pnl")) or 0.0
        for row in v21.get("journal", []) or []
        if isinstance(row, dict) and row.get("verified_realized") is True
        and str(row.get("created_at") or "")[:10] == today
    )


def manual_day_policy(state: dict[str, Any], policy: dict[str, Any], snapshot: dict[str, Any]) -> dict[str, Any]:
    """Canlıdaki gibi: kullanıcı bugün günlük zarar sınırı seçtiyse emir yolunda o geçerli; "sınır yok" ise sınır uygulanmaz."""
    view = daily_limit_view(state, 0.0, 0.0, _num(snapshot.get("wallet_balance")), _num(policy.get("daily_loss_limit")))
    if not view["set_today"]:
        return policy
    return {**policy, "daily_loss_limit": math.inf if view["usdt"] is None else view["usdt"]}


def daily_limit_view(state: dict[str, Any], realized: float, unrealized: float, wallet: float | None,
                     fallback: float | None) -> dict[str, Any]:
    """Canlıdaki günlük zarar sınırı satırının aynısı (seçim her gün UTC 00:00'da sıfırlanır)."""
    record = state.get("manual_daily_limit")
    if not isinstance(record, dict) or record.get("day") != _today() or record.get("mode") not in {"fixed", "auto", "none"}:
        record = None

    def chosen() -> float | None:
        if record is None or record["mode"] == "none":
            return None
        if record["mode"] == "fixed":
            value = _num(record.get("usdt"))
            return value if value and value > 0 else None
        return round(max(5.0, (wallet or 0.0) * DAILY_AUTO_PCT / 100), 2)

    effective = chosen() if record is not None else fallback
    reason = None
    if effective is not None:
        if realized <= -effective:
            reason = f"Bugünkü günlük zarar sınırına ({effective:.2f} USDT) ulaşıldı; yeni işlem açılmaz."
        elif unrealized <= -effective:
            reason = f"Açık işlemlerin zararı günlük sınırı ({effective:.2f} USDT) aştı; yeni işlem açılmaz."
    tomorrow = datetime.now(timezone.utc).date() + timedelta(days=1)
    return {
        "set_today": record is not None, "mode": record["mode"] if record else None, "usdt": chosen(),
        "auto_pct": DAILY_AUTO_PCT, "fallback_usdt": fallback, "effective_usdt": effective,
        "realized_today": round(realized, 4), "open_pnl": round(unrealized, 4),
        "remaining_usdt": None if effective is None else round(max(0.0, effective - max(0.0, -realized)), 4),
        "blocked": reason is not None, "reason": reason,
        "resets_at": datetime(tomorrow.year, tomorrow.month, tomorrow.day, tzinfo=timezone.utc).isoformat(),
    }


def _is_virtual_request(request: Request) -> bool:
    from . import binance_demo as demo

    try:
        return demo._virtual_hedge(demo.client_for(request))
    except (demo.BinanceDemoError, HTTPException):
        return False


def manual_status(request: Request, account: dict[str, Any]) -> dict[str, Any]:
    """Durum cevabına manuel ekranın okuduğu alanlar eklenir."""
    from . import binance_demo as demo
    from . import v21_demo

    state = demo.state_for(request)
    v21 = v21_demo.state_for(request)
    fallback = _num((v21.get("settings") or {}).get("daily_loss_limit"))
    ack = state.get("manual_intro_ack") or {}
    virtual = bool((account or {}).get("connected", True)) and _is_virtual_request(request)
    return {
        "manual_hedge": {"available": virtual, "enabled": virtual and bool((account or {}).get("hedge_mode"))},
        "manual_daily_limit": daily_limit_view(
            state, realized_today(v21), _num(account.get("unrealized_pnl")) or 0.0,
            _num(account.get("wallet_balance")), fallback),
        "manual_intro": {"version": INTRO_VERSION, "acknowledged": ack.get("version") == INTRO_VERSION,
                         "at": ack.get("at")},
        "plans": [plan for plan in state.get("plans", {}).values()
                  if isinstance(plan, dict) and plan.get("status") not in CLOSED],
    }


@router.post("/ticket/preview")
async def ticket_preview(request: Request, body: PreviewBody) -> dict[str, Any]:
    """Emir göndermeden ön hesap. Hesabın kendisi canlıyla ortak (manual_preview), veriler Demo borsasından."""
    from . import binance_demo as demo
    from .execution_core import sanitize_execution_policy
    from .manual_preview import manual_ticket_preview

    if body.tp_pcts and (len(body.tp_pcts) != 3 or any(not 0 < item <= 100 for item in body.tp_pcts)):
        raise HTTPException(422, "tp_pcts boş ya da 3 pozitif yüzde olmalı.")
    if body.order_type == "LIMIT" and body.limit_price is None:
        raise HTTPException(422, "LIMIT ön hesabı için limit_price gerekir.")
    notes: list[str] = []
    try:
        client = demo.client_for(request)
        symbol = await demo.resolve_demo_symbol(client, body.symbol)
        rules = await demo.symbol_rules(client, symbol)
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    bid = ask = None
    if body.order_type == "MARKET":
        try:
            book = await client.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
            bid, ask = Decimal(str(book.get("bidPrice") or "0")), Decimal(str(book.get("askPrice") or "0"))
        except (demo.BinanceDemoError, TypeError, ValueError, ArithmeticError):
            notes.append("book_unavailable")
    policy = sanitize_execution_policy({})
    brackets = available = None
    try:
        brackets = await client.signed("GET", "/fapi/v1/leverageBracket", {"symbol": symbol})
        snapshot = await demo.account_snapshot(client)
        available = Decimal(str(snapshot.get("available_balance")))
    except (demo.BinanceDemoError, TypeError, ValueError, ArithmeticError):
        notes.append("account_data_unavailable")
    try:
        preview = manual_ticket_preview(
            symbol=symbol, order_type=body.order_type, bid=bid, ask=ask, limit_price=body.limit_price,
            reference_price=body.reference_price, margin_usdt=body.margin_usdt, leverage=body.leverage,
            stop_pct=body.stop_pct, tp_pcts=body.tp_pcts, tp_split=body.tp_split,
            max_slippage_pct=body.max_slippage_pct, exit_slippage_bps=policy["slippage_bps_per_side"],
            taker_fee_rate=Decimal(str(policy["fee_bps_per_side"])) / Decimal(10_000), rules=rules,
            brackets=brackets, liquidation_buffer_pct=policy["liquidation_buffer_pct"],
            available_balance=available, funding_rate=None,
        )
    except (ValueError, ArithmeticError, KeyError) as exc:
        raise HTTPException(422, f"Ön hesap yapılamadı: {exc}") from exc
    return {"ok": True, **preview, "notes": notes}


def _open_manual_plan(request: Request, symbol: str, side: str = "BOTH") -> dict[str, Any]:
    from . import binance_demo as demo
    from .demo_hedge import same_side

    plans = [plan for plan in demo.state_for(request).get("plans", {}).values()
             if isinstance(plan, dict) and str(plan.get("symbol") or "").upper() == symbol
             and plan.get("position_status") == "OPEN" and plan.get("status") not in CLOSED and same_side(plan, side)]
    if len(plans) != 1 or plans[0].get("source") != "MANUAL":
        raise HTTPException(409, "Bu coinde uygulamadan elle açılmış tek bir işlem bulunamadı; ek işlem açılmadı.")
    if not demo.can_mutate_lifecycle(plans[0]):
        raise HTTPException(409, "İlk işlem henüz doğrulanıyor; birkaç saniye sonra tekrar dene.")
    return plans[0]


async def _position(client: Any, symbol: str, direction: str) -> dict[str, Any]:
    from . import binance_demo as demo

    rows = demo.response_rows(await client.signed("GET", "/fapi/v3/positionRisk", {"symbol": symbol}))
    row = next((item for item in rows if demo.position_amount(item.get("positionAmt")) != 0), None)
    if row is None or (demo.position_amount(row.get("positionAmt")) > 0) != (direction == "LONG"):
        raise HTTPException(409, "Borsada bu işleme ait açık pozisyon doğrulanamadı.")
    return row


def _set_quantity(plan: dict[str, Any], quantity: Decimal, entry: Decimal) -> None:
    """Plan borsadaki yeni toplama eşitlenir (beklenen miktar da; yoksa motor planı "bozuk" sayıp yönetmeyi bırakır)."""
    from . import binance_demo as demo

    text = demo.decimal_text(quantity)
    plan.update(quantity=text, remaining_quantity=text, entry_price=demo.decimal_text(entry))
    for key in ("provenance_expected_quantity", "provenance_last_observed_quantity", "provenance_cumulative_fill_quantity"):
        if key in plan:
            plan[key] = text


async def _resize_targets(client: Any, state: dict[str, Any], plan: dict[str, Any], total: Decimal, step: Decimal, min_qty: Decimal) -> None:
    """TP1/TP2 miktarları yeni toplama göre yenilenir. Stop ve TP3 tam-kapatma emri olduğu için kendiliğinden kapsar."""
    from . import binance_demo as demo

    if plan.get("no_targets"):
        return  # sonradan konan tek hedef tam-kapatma emridir; miktarı kendiliğinden kapsar
    close_side = "SELL" if plan.get("direction") == "LONG" else "BUY"
    for index in (1, 2):
        old_id = demo._single_plan_algo_id(plan, f"tp{index}_algo_id")
        if old_id is None:
            continue  # gerçekleşmiş ya da hiç kurulmamış
        share = Decimal(str(plan.get(f"tp{index}_fraction") or "0.30"))
        quantity = demo.floor_step(total * share, step)
        if quantity < min_qty or not await demo._delete_algo_confirmed(client, plan["symbol"], old_id):
            continue  # eski hedef olduğu gibi kalır (daha küçük miktarla; stop ve TP3 tümünü kapsar)
        plan["protection_ids"] = [item for item in (demo._plan_protection_ids(plan) or set()) if item != old_id]
        plan[f"tp{index}_algo_id"] = None
        plan[f"tp{index}_quantity"] = demo.decimal_text(quantity)
        price = Decimal(str(plan["targets"][index - 1]))
        if not await demo._place_target(client, state, plan, index, price, f"TPA{index}", close_side):
            plan["monitoring_targets"] = sorted({*(plan.get("monitoring_targets") or []), f"TP{index}"})
            plan["protection_status"] = "STOP AKTİF · HEDEF İZLEME"


async def _confirm_virtual_entry(client: Any, state: dict[str, Any], symbol: str) -> None:
    """Sanal hesapta dolum anında bellidir: ilk işlem, arka plan turunu (~10 sn) beklemeden doğrulanır.

    Kanıt kuralları gerçek demo ile aynıdır (dolum kaydı + ayrı pozisyon okuması); yalnız beklemesi yoktur."""
    from . import binance_demo as demo
    from . import demo_virtual
    from .v21_demo import _next_provenance_reconciliation_cycle

    if not demo_virtual.is_virtual(str(getattr(client, "api_key", "") or "")):
        return
    waiting = [plan for plan in state.get("plans", {}).values()
               if isinstance(plan, dict) and str(plan.get("symbol") or "").upper() == symbol and plan.get("entry_order_id")
               and plan.get("status") not in CLOSED and not demo.can_mutate_lifecycle(plan)]
    if not waiting:
        return
    client = getattr(client, "_client", client)  # doğrulama bütün hesabı okur (iki taraf birden)
    trades = demo.response_rows(await client.signed("GET", "/fapi/v1/userTrades", {"symbol": symbol}))
    for plan in waiting:
        fills = [row for row in trades if str(row.get("orderId")) == str(plan["entry_order_id"])]
        cycle = _next_provenance_reconciliation_cycle(state)
        total = Decimal(0)
        for row in sorted(fills, key=lambda item: int(item["id"])):
            total += Decimal(str(row["qty"]))
            demo.record_entry_trade_observation(
                state, symbol=symbol, position_side=plan.get("position_side") or "BOTH", order_id=row["orderId"],
                client_order_id=plan.get("entry_client_order_id"), trade_id=row["id"],
                last_fill_quantity=row["qty"], cumulative_fill_quantity=total, observation_cycle=cycle)
    await demo.confirm_provenance_from_snapshot(
        state, await demo.account_snapshot(client), _next_provenance_reconciliation_cycle(state))


async def _add_ticket(request: Request, client: Any, symbol: str, data: dict[str, Any], snapshot: dict[str, Any],
                      side: str = "BOTH") -> dict[str, Any]:
    """MetaTrader tarzı ayrı işlem: borsada pozisyon tek kalır, işlemler listede ayrı tutulur (canlıdaki gibi)."""
    from . import binance_demo as demo
    from . import manual_tickets
    from . import v21_demo

    state = demo.state_for(request)
    direction = data["direction"]
    async with demo.position_guard(state, symbol):
        plan = _open_manual_plan(request, symbol, side)
        client = client_for_plan(client, plan)
        if plan.get("direction") != direction:
            side = "Long" if plan.get("direction") == "LONG" else "Short"
            raise HTTPException(409, f"Bu coinde açık {side} işlemler var; ters yönde işlem için önce onları kapat.")
        if data.get("order_type") != "MARKET":
            raise HTTPException(422, "Aynı coinde ek işlemler piyasa emriyle açılır.")
        margin = _num(data.get("margin_usdt"))
        if margin is None or margin < 5:
            raise HTTPException(422, "Ek işlem tutarı en az 5 USDT olmalı.")
        if margin > (_num(snapshot.get("available_balance")) or 0):
            raise HTTPException(409, "Demo hesabında bu tutar için yeterli kullanılabilir bakiye yok.")
        try:
            rules = await demo.symbol_rules(client, symbol)
            row = await _position(client, symbol, direction)
            before = abs(demo.position_amount(row.get("positionAmt")))
            entry = Decimal(str(row.get("entryPrice")))
            mark = Decimal(str(row.get("markPrice")))
            leverage = Decimal(str(row.get("leverage") or plan.get("leverage")))
            quantity = demo.floor_step(Decimal(str(margin)) * leverage / mark, rules["step"])
            if quantity < rules["min_qty"] or quantity * mark < rules["min_notional"]:
                raise HTTPException(422, "Ek işlem miktarı borsa alt sınırının altında; tutarı artır.")
            if before + quantity > rules["max_qty"]:
                raise HTTPException(422, "Toplam miktar borsa üst sınırını aşar; tutarı azalt.")
            if len(manual_tickets.reconcile(plan, before, entry, now=demo.utc_now(), step=rules["step"])) >= manual_tickets.MAX_TICKETS:
                raise HTTPException(422, f"Bu coinde en fazla {manual_tickets.MAX_TICKETS} işlem açılabilir.")
            if plan.get("stop_loss") not in (None, ""):
                new_entry = (entry * before + mark * quantity) / (before + quantity)
                gap = (new_entry - Decimal(str(plan["stop_loss"]))) * (1 if direction == "LONG" else -1)
                limit = _num((v21_demo.state_for(request).get("settings") or {}).get("max_loss_per_trade"))
                loss = float((before + quantity) * gap) if gap > 0 else 0.0
                if limit and loss > limit + 0.01:
                    raise HTTPException(422, f"Ek alımla stopta olası zarar {loss:.2f} USDT olur; işlem başı zarar limitin "
                                             f"{limit:.2f} USDT. Stopu girişe yaklaştır ya da daha küçük ekle.")
            order = await client.signed("POST", "/fapi/v1/order", {
                "symbol": symbol, "side": "BUY" if direction == "LONG" else "SELL", "type": "MARKET",
                "quantity": demo.decimal_text(quantity), "newClientOrderId": demo.new_client_id("ADDON"),
                "newOrderRespType": "RESULT"})
            row = await _position(client, symbol, direction)
            after = abs(demo.position_amount(row.get("positionAmt")))
            after_entry = Decimal(str(row.get("entryPrice")))
        except demo.BinanceDemoError as exc:
            raise demo.safe_exchange_error(exc) from exc
        added = after - before
        if added <= 0:
            raise HTTPException(502, "Emir gönderildi ama dolum doğrulanamadı; Pozisyonlar sekmesinden kontrol et.")
        price = manual_tickets.fill_price(order, before, entry, after, after_entry) or mark
        _set_quantity(plan, after, after_entry)
        plan["margin_usdt"] = float(plan.get("margin_usdt") or 0) + margin
        ticket = manual_tickets.add_ticket(plan, added, price, now=demo.utc_now())
        demo.persist_runtime(state)
        try:
            await _resize_targets(client, state, plan, after, rules["step"], rules["min_qty"])
        finally:
            demo.add_event(state, "AYRI İŞLEM", f"{symbol} Demo'da ayrı işlem eklendi.")
            demo.persist_runtime(state)
    return {"ok": True, "added": True, "ticket": ticket, "plan": plan}


@router.post("/ticket/close")
async def ticket_close(request: Request, body: TicketCloseBody) -> dict[str, Any]:
    """Aynı coindeki işlemlerden yalnız birini reduce-only kapatır."""
    from . import binance_demo as demo
    from . import manual_tickets

    state = demo.state_for(request)
    symbol = str(_plan(request, body.plan_id).get("symbol") or "").upper()
    async with demo.position_guard(state, symbol):
        plan = _open_manual_plan(request, symbol, plan_side(_plan(request, body.plan_id)))
        try:
            client = client_for_plan(demo.client_for(request), plan)
            rules = await demo.symbol_rules(client, symbol)
            row = await _position(client, symbol, plan["direction"])
            before = abs(demo.position_amount(row.get("positionAmt")))
            entry = Decimal(str(row.get("entryPrice")))
            tickets = manual_tickets.reconcile(plan, before, entry, now=demo.utc_now(), step=rules["step"])
            ticket = next((item for item in tickets if item["id"] == body.ticket_id), None)
            if ticket is None:
                raise HTTPException(404, "İşlem bulunamadı; kapanmış olabilir. Liste yenilendi.")
            size = Decimal(ticket["quantity"])
            if len(tickets) <= 1 or size >= before:
                raise HTTPException(409, "Bu coindeki son işlem; pozisyonun tamamını kapat.")
            if await demo.reduce_symbol_position(client, symbol, size, plan_side(plan)) is None:
                raise HTTPException(409, "Açık pozisyon bulunamadı.")
            row = await _position(client, symbol, plan["direction"])
        except demo.BinanceDemoError as exc:
            raise demo.safe_exchange_error(exc) from exc
        after = abs(demo.position_amount(row.get("positionAmt")))
        margin = float(plan.get("margin_usdt") or 0)
        manual_tickets.remove_ticket(plan, body.ticket_id)
        _set_quantity(plan, after, Decimal(str(row.get("entryPrice"))))
        plan["margin_usdt"] = round(margin * float(after / before), 4)
        demo.persist_runtime(state)
        try:
            await _resize_targets(client, state, plan, after, rules["step"], rules["min_qty"])
        finally:
            demo.add_event(state, "İŞLEM KAPATILDI", f"{symbol} Demo'da tek işlem kapatıldı.")
            demo.persist_runtime(state)
    return {"ok": True, "closed_ticket": ticket, "plan": plan}


@router.post("/ticket/protection")
async def ticket_protection_set(request: Request, body: TicketProtectionBody) -> dict[str, Any]:
    """Tek işleme kendi miktarı kadar Stop/Hedef koyar; pozisyonun ana stopu aynen kalır."""
    from . import binance_demo as demo
    from . import manual_tickets, ticket_protection

    state = demo.state_for(request)
    symbol = str(_plan(request, body.plan_id).get("symbol") or "").upper()
    async with demo.position_guard(state, symbol):
        plan = _open_manual_plan(request, symbol, plan_side(_plan(request, body.plan_id)))
        async with ticket_protection.lock_for(plan):
            try:
                client = client_for_plan(demo.client_for(request), plan)
                rules = await demo.symbol_rules(client, symbol)
                row = await _position(client, symbol, plan["direction"])
                manual_tickets.reconcile(plan, abs(demo.position_amount(row.get("positionAmt"))), row.get("entryPrice"),
                                         now=demo.utc_now(), step=rules["step"])
                prices = {kind: None if value is None else demo.round_tick(Decimal(str(value)), rules["tick"])
                          for kind, value in (("stop", body.stop_loss), ("tp", body.take_profit))}
                current = (plan.get("ticket_orders") or {}).get(body.ticket_id) or {}
                # Yalnız değişen fiyat güncel fiyata göre denetlenir; duran emir yeniden sorgulanmaz.
                changed = {kind: price for kind, price in prices.items()
                           if price is not None and Decimal(str((current.get(kind) or {}).get("price") or 0)) != price}
                ticket_protection.check_prices(plan["direction"], Decimal(str(row.get("markPrice"))), changed.get("stop"), changed.get("tp"))
                await ticket_protection.set_ticket(client, plan, body.ticket_id, prices)
            except ticket_protection.TicketProtectionError as exc:
                raise HTTPException(409, str(exc)) from exc
            except demo.BinanceDemoError as exc:
                raise demo.safe_exchange_error(exc) from exc
            finally:
                demo.persist_runtime(state)
    return {"ok": True, "plan": plan}


@router.post("/position/reduce")
async def position_reduce(request: Request, body: ReduceBody) -> dict[str, Any]:
    """Canlıdaki kısmi kapatmanın karşılığı: elle açılan pozisyonun bir bölümü reduce-only kapatılır."""
    from . import binance_demo as demo
    from . import manual_tickets

    state = demo.state_for(request)
    symbol = str(_plan(request, body.plan_id).get("symbol") or "").upper()
    async with demo.position_guard(state, symbol):
        plan = _open_manual_plan(request, symbol, plan_side(_plan(request, body.plan_id)))
        try:
            client = client_for_plan(demo.client_for(request), plan)
            rules = await demo.symbol_rules(client, symbol)
            row = await _position(client, symbol, plan["direction"])
            before = abs(demo.position_amount(row.get("positionAmt")))
            mark = Decimal(str(row.get("markPrice")))
            size = demo.floor_step(before * body.percent / Decimal(100), rules["step"])
            left = before - size
            if size < rules["min_qty"] or left < rules["min_qty"] or left * mark < rules["min_notional"]:
                raise HTTPException(422, "Pozisyon kısmi kapatma için çok küçük (kalan kısım Binance alt sınırının altında "
                                         "kalır); tamamını kapat.")
            if await demo.reduce_symbol_position(client, symbol, size, plan_side(plan)) is None:
                raise HTTPException(409, "Açık pozisyon bulunamadı.")
            row = await _position(client, symbol, plan["direction"])
        except demo.BinanceDemoError as exc:
            raise demo.safe_exchange_error(exc) from exc
        after = abs(demo.position_amount(row.get("positionAmt")))
        entry = Decimal(str(row.get("entryPrice")))
        _set_quantity(plan, after, entry)
        plan["margin_usdt"] = round(float(plan.get("margin_usdt") or 0) * float(after / before), 4)
        manual_tickets.reconcile(plan, after, entry, now=demo.utc_now(), step=rules["step"])
        demo.persist_runtime(state)
        try:
            await _resize_targets(client, state, plan, after, rules["step"], rules["min_qty"])
        finally:
            demo.add_event(state, "POZİSYON AZALTILDI", f"{symbol} Demo pozisyonunun %{body.percent}'i kapatıldı.")
            demo.persist_runtime(state)
    return {"ok": True, "symbol": symbol, "remaining_quantity": demo.decimal_text(after)}


@router.post("/ticket/open")
async def ticket_open(request: Request, body: OrderBody) -> dict[str, Any]:
    """Art arda basışlar aynı anda gelir: üyenin emirleri burada sıraya girer, ikincisi ilkinin açtığı pozisyona eklenir."""
    import asyncio
    import time

    from . import binance_demo as demo

    try:
        lock = demo.state_for(request).setdefault("_ticket_lock", asyncio.Lock())
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    started = time.monotonic()
    async with lock:
        result = await _open_ticket(request, body)
    # Ekran "bastığımdan beri"yi ölçer; bu da bunun sunucuda (sıra + borsa) geçen kısmı.
    if isinstance(result, dict):
        result = {**result, "server_ms": int((time.monotonic() - started) * 1000)}
    return result


async def _open_ticket(request: Request, body: OrderBody) -> dict[str, Any]:
    from . import binance_demo as demo
    from . import v21_demo

    data = body.model_dump()
    try:
        client = demo.client_for(request)
        symbol = demo.normalize_symbol(body.symbol)
        await _auto_hedge(request, True)   # hedge ayarı yok: hesap boşken ilk manuel emirde kendiliğinden açılır
        snapshot = await demo.account_snapshot(client)
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    state = demo.state_for(request)
    v21 = v21_demo.state_for(request)
    daily = daily_limit_view(
        state, realized_today(v21), _num(snapshot.get("unrealized_pnl")) or 0.0,
        _num(snapshot.get("wallet_balance")), _num((v21.get("settings") or {}).get("daily_loss_limit")))
    if daily["blocked"]:
        raise HTTPException(409, daily["reason"])
    if body.order_type == "MARKET" and body.seen_price and body.max_slippage_pct:
        # Canlıdaki fiyat koruması: ekranda görülen fiyattan izin verilenden kötüyse emir hiç gönderilmez.
        try:
            book = await client.public_get("/fapi/v1/ticker/bookTicker", {"symbol": symbol})
            now_price = float(book["askPrice"] if body.direction == "LONG" else book["bidPrice"])
        except (demo.BinanceDemoError, KeyError, TypeError, ValueError) as exc:
            raise HTTPException(503, "Güncel fiyat okunamadı; emir gönderilmedi.") from exc
        worse = (now_price / body.seen_price - 1) * 100 * (1 if body.direction == "LONG" else -1)
        if worse > body.max_slippage_pct:
            raise HTTPException(409, f"Fiyat %{worse:.2f} aleyhine değişti; emir gönderilmedi.")
    side = body.direction if snapshot.get("hedge_mode") and demo._virtual_hedge(client) else "BOTH"
    if any(str(row.get("symbol")).upper() == symbol and (side == "BOTH" or row.get("position_side") == side)
           for row in snapshot.get("positions", [])):
        try:
            await _confirm_virtual_entry(client, state, symbol)
        except demo.BinanceDemoError as exc:
            raise demo.safe_exchange_error(exc) from exc
        return await _add_ticket(request, client, symbol, data, snapshot, side)
    fields = set(demo.DemoOrderRequest.model_fields)
    try:
        order = demo.DemoOrderRequest(**{key: value for key, value in data.items() if key in fields and value is not None})
    except ValueError as exc:
        raise HTTPException(422, "Emir bilgisi eksik ya da geçersiz: tutar en az 5 USDT olmalı; stop/hedef boşsa stopsuz/hedefsiz seçilmeli.") from exc
    # Canlıdaki gibi: stop riski işlem başı zarar limitini aşıyorsa miktar sessizce küçültülmez, emir reddedilir.
    limit = _num((v21.get("settings") or {}).get("max_loss_per_trade"))
    if limit and not order.no_stop:
        try:
            spec = await demo.build_order_spec(client, order)
        except demo.BinanceDemoError as exc:
            raise demo.safe_exchange_error(exc) from exc
        if demo.entry_risk(spec) > limit + 1e-6:
            raise HTTPException(422, "Tahmini Stop kaybı işlem başına risk limitini aşıyor.")
    result = await demo.execute_demo_order(request.app, order, source="MANUAL", request=request)
    try:
        await _confirm_virtual_entry(client, state, symbol)
    except (demo.BinanceDemoError, KeyError, TypeError, ValueError, ArithmeticError):
        pass  # emir açıldı; doğrulamayı arka plan turu tamamlar
    target = _num(data.get("single_target"))
    if target and target > 0 and order.no_targets and order.order_type == "MARKET":
        # Kullanıcı tek hedef yazdıysa yalnız o konur; 2. ve 3. hedef uydurulmaz. Konamazsa işlem açık kalır, sebebi söylenir.
        try:
            await demo.demo_move_targets(request, demo.MoveTargetsRequest(symbol=symbol, tp1=target, position_side=side, confirmation="DEMO HEDEF GÜNCELLE"))
        except HTTPException as exc:
            result = {**result, "target_problem": str(exc.detail)}
    return {**result, "added": False}


async def _cancel_unfilled(request: Request, plan: dict[str, Any]) -> None:
    """Hiç dolmamış limit girişi iptal eder; kısmen dolduysa plana dokunmaz (koruma akışı yönetmeye devam eder)."""
    from . import binance_demo as demo

    if str(plan.get("status") or "").upper() != "DOLUM BEKLİYOR":
        raise HTTPException(409, "Bu emir artık beklemiyor; listeyi yenile.")
    order_id = plan.get("entry_order_id")
    if not order_id:
        raise HTTPException(409, "Emrin borsa kaydı bulunamadı; Pozisyonlar sekmesinden kontrol et.")
    await demo.demo_cancel_order(request, demo.CancelOrderRequest(symbol=plan["symbol"], order_id=int(order_id)))
    try:
        row = await demo.client_for(request).signed(
            "GET", "/fapi/v1/order", {"symbol": plan["symbol"], "orderId": int(order_id)})
        filled = float(row.get("executedQty") or 0)
    except (demo.BinanceDemoError, TypeError, ValueError) as exc:
        raise HTTPException(502, "Emir iptal edildi ama dolum durumu okunamadı; Pozisyonlar sekmesinden kontrol et.") from exc
    if filled > 0:
        raise HTTPException(409, "Emrin bir kısmı dolmuştu; kalan kısım iptal edildi. Pozisyonlar sekmesinden kontrol et.")
    plan["status"] = "İPTAL"
    demo.persist_runtime(demo.state_for(request))


@router.post("/pending/cancel")
async def pending_cancel(request: Request, body: PlanBody) -> dict[str, Any]:
    await _cancel_unfilled(request, _plan(request, body.plan_id))
    return {"ok": True}


@router.post("/pending/reprice")
async def pending_reprice(request: Request, body: RepriceBody) -> dict[str, Any]:
    """Bekleyen limit emrin fiyatını değiştirir: yeni fiyat önce doğrulanır, sonra eski emir iptal edilip yenisi konur."""
    from . import binance_demo as demo

    plan = _plan(request, body.plan_id)
    targets = list(plan.get("targets") or [])
    no_stop, no_targets = bool(plan.get("no_stop")), bool(plan.get("no_targets"))
    if not no_targets and len(targets) != 3:
        raise HTTPException(409, "Bu emrin hedefleri okunamadı; emri iptal edip yeniden ver.")
    split = next((name for name, (first, second) in demo.MANUAL_TP_SPLITS.items()
                  if str(plan.get("tp1_fraction")) == demo.decimal_text(first)
                  and str(plan.get("tp2_fraction")) == demo.decimal_text(second)), None)
    try:
        order = demo.DemoOrderRequest(
            symbol=plan["symbol"], direction=plan["direction"], order_type="LIMIT", limit_price=body.limit_price,
            margin_usdt=float(plan["margin_usdt"]), leverage=int(plan["leverage"]), no_stop=no_stop, no_targets=no_targets,
            stop_loss=None if no_stop else float(plan["stop_loss"]),
            **({} if no_targets else {"tp1": float(targets[0]), "tp2": float(targets[1]), "tp3": float(targets[2])}),
            **({"tp_split": split} if split else {}),
            **({"limit_expiry_minutes": int(plan["limit_expiry_minutes"])} if plan.get("limit_expiry_minutes") else {}))
        # Stop/hedef yeni fiyatla uyuşmuyorsa eski emre hiç dokunulmaz.
        await demo.build_order_spec(demo.client_for(request), order)
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    except (KeyError, TypeError, ValueError) as exc:
        raise HTTPException(422, "Yeni fiyatla emir kurulamadı; eski emir olduğu gibi duruyor.") from exc
    await _cancel_unfilled(request, plan)
    try:
        result = await demo.execute_demo_order(request.app, order, source="MANUAL", request=request)
    except HTTPException as exc:
        raise HTTPException(exc.status_code, f"Eski emir iptal edildi ama yenisi konamadı: {exc.detail}") from exc
    return {"ok": True, **result}


@router.post("/position/trail")
async def position_trail(request: Request, body: TrailBody) -> dict[str, Any]:
    from . import binance_demo as demo

    plan = _plan(request, body.plan_id)
    return await demo.demo_set_trail(
        request, demo.TrailRequest(symbol=plan["symbol"], pct=body.pct, position_side=plan_side(plan), confirmation="DEMO İZ SÜREN"))


@router.post("/manual/daily-limit")
async def manual_daily_limit(request: Request, body: DailyLimitBody) -> dict[str, Any]:
    from . import binance_demo as demo

    if body.mode == "fixed" and body.usdt is None:
        raise HTTPException(422, "Sabit sınır için tutar gerekli.")
    state = demo.state_for(request)
    state["manual_daily_limit"] = {"day": _today(), "mode": body.mode, "usdt": body.usdt if body.mode == "fixed" else None}
    demo.persist_runtime(state)
    return {"ok": True}


def _farmer_running(application: Any, *names: str) -> bool:
    """KAIS FARMER o an işlem beklerken borsada emri olmayabilir; çalışıyorsa hesap modu değiştirilmez."""
    for name in names:
        runner = getattr(application.state, name, None)
        if runner is not None and name.endswith("registry"):
            runner = runner.current()
        orchestrator = getattr(runner, "orchestrator", None)
        if orchestrator is not None and (str(getattr(orchestrator, "base", "OFF")).upper().rsplit(".", 1)[-1] != "OFF"
                                         or getattr(orchestrator, "engines", None)):
            return True
    return False


async def _switch_hedge(request: Request, client: Any, state: dict[str, Any], enabled: bool) -> None:
    from . import binance_demo as demo
    from . import v21_demo

    if any(isinstance(plan, dict) and plan.get("status") not in CLOSED for plan in state.get("plans", {}).values()):
        raise HTTPException(409, "Açık ya da bekleyen işlem varken mod değiştirilemez; kapattıysan birkaç saniye bekle.")
    if enabled and (v21_demo.state_for(request).get("auto") or {}).get("enabled"):
        raise HTTPException(409, "Otomatik işlem açıkken Hedge açılamaz; önce otomatiği kapat.")
    if enabled and (any(demo.demo_grid_busy(request.app, state, symbol)
                        for symbol in (v21_demo.state_for(request).get("settings") or {}).get("allowed_symbols") or [])
                    or _farmer_running(request.app, "demo_farmer_runner", "demo_farmer_registry")):
        raise HTTPException(409, "Çalışan Demo botu varken Hedge açılamaz.")
    await client.signed("POST", "/fapi/v1/positionSide/dual", {"dualSidePosition": "true" if enabled else "false"})
    demo.add_event(state, "HEDGE MODU", f"Demo Hedge modu {'açıldı' if enabled else 'kapatıldı'}.")


async def _auto_hedge(request: Request, enabled: bool) -> None:
    """Hedge'i kendiliğinden açar/kapatır (yalnız sanal Demo). Koşullar uygun değilse mod olduğu gibi kalır."""
    from . import binance_demo as demo

    try:
        client = demo.client_for(request)
        if not demo._virtual_hedge(client):
            return
        current = await client.signed("GET", "/fapi/v1/positionSide/dual")
        if bool(current.get("dualSidePosition")) != enabled:
            await _switch_hedge(request, client, demo.state_for(request), enabled)
    except (HTTPException, demo.BinanceDemoError):
        return


async def release_hedge(request: Request) -> None:
    """Bot ve otomatik işlem tek yön ister: başlatılırken hesap boşsa moda kendiliğinden dönülür."""
    from . import binance_demo as demo

    try:
        lock = demo.state_for(request).setdefault("_ticket_lock", asyncio.Lock())
    except (HTTPException, demo.BinanceDemoError):
        return
    async with lock:
        await _auto_hedge(request, False)


@router.post("/manual/hedge")
async def manual_hedge(request: Request, body: HedgeBody) -> dict[str, Any]:
    """Hedge anahtarı (yalnız sanal Demo): aynı coinde long ve short ayrı tutulur. Açık iş varken değiştirilemez."""
    from . import binance_demo as demo

    try:
        client = demo.client_for(request)
        if not demo._virtual_hedge(client):
            raise HTTPException(409, "Hedge modu şimdilik yalnız sanal Demo hesabında.")
        state = demo.state_for(request)
        async with state.setdefault("_ticket_lock", asyncio.Lock()):
            await _switch_hedge(request, client, state, body.enabled)
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    return {"ok": True, "enabled": body.enabled}


@router.post("/manual/intro-ack")
async def manual_intro_ack(request: Request, body: IntroBody) -> dict[str, Any]:
    from . import binance_demo as demo

    if body.version != INTRO_VERSION:
        raise HTTPException(409, "Bilgilendirme metni güncellendi; sayfayı yenileyip yeniden oku.")
    state = demo.state_for(request)
    state["manual_intro_ack"] = {"version": INTRO_VERSION, "at": datetime.now(timezone.utc).isoformat()}
    demo.persist_runtime(state)
    return {"ok": True}
