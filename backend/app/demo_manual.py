"""Demo'da grafikli manuel işlem ekranının sunucu karşılığı.

Ekran canlıdakinin aynısıdır ve aynı adresleri `/api/binance-demo/cockpit/*` altında çağırır. Her şey Binance Futures
Demo motoruna (binance_demo) gider; canlı motor (v25_execution) içe aktarılmaz, gerçek hesaba emir gitmesi mümkün değildir.

Henüz canlıyla aynı olmayanlar (açıkça reddedilir, sessizce farklı davranılmaz): aynı coinde ayrı işlem.
"""
from __future__ import annotations

import math
from datetime import datetime, timedelta, timezone
from decimal import Decimal
from typing import Any, Literal

from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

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


class DailyLimitBody(BaseModel):
    mode: Literal["fixed", "auto", "none"]
    usdt: float | None = Field(default=None, ge=5, le=1_000_000, allow_inf_nan=False)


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


def manual_status(request: Request, account: dict[str, Any]) -> dict[str, Any]:
    """Durum cevabına manuel ekranın okuduğu alanlar eklenir."""
    from . import binance_demo as demo
    from . import v21_demo

    state = demo.state_for(request)
    v21 = v21_demo.state_for(request)
    fallback = _num((v21.get("settings") or {}).get("daily_loss_limit"))
    ack = state.get("manual_intro_ack") or {}
    return {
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


@router.post("/ticket/open")
async def ticket_open(request: Request, body: OrderBody) -> dict[str, Any]:
    from . import binance_demo as demo
    from . import v21_demo

    data = body.model_dump()
    try:
        client = demo.client_for(request)
        symbol = demo.normalize_symbol(body.symbol)
        snapshot = await demo.account_snapshot(client)
    except demo.BinanceDemoError as exc:
        raise demo.safe_exchange_error(exc) from exc
    if any(str(row.get("symbol")).upper() == symbol for row in snapshot.get("positions", [])):
        raise HTTPException(409, "Demo'da aynı coinde ek işlem henüz yok. Önce açık işlemi kapat.")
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
    fields = set(demo.DemoOrderRequest.model_fields)
    try:
        order = demo.DemoOrderRequest(**{key: value for key, value in data.items() if key in fields and value is not None})
    except ValueError as exc:
        raise HTTPException(422, "Demo'da marjin 5–300 USDT olmalı; stop ve hedefler eksikse stopsuz/hedefsiz seçilmeli.") from exc
    result = await demo.execute_demo_order(request.app, order, source="MANUAL", request=request)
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
        request, demo.TrailRequest(symbol=plan["symbol"], pct=body.pct, confirmation="DEMO İZ SÜREN"))


@router.post("/manual/daily-limit")
async def manual_daily_limit(request: Request, body: DailyLimitBody) -> dict[str, Any]:
    from . import binance_demo as demo

    if body.mode == "fixed" and body.usdt is None:
        raise HTTPException(422, "Sabit sınır için tutar gerekli.")
    state = demo.state_for(request)
    state["manual_daily_limit"] = {"day": _today(), "mode": body.mode, "usdt": body.usdt if body.mode == "fixed" else None}
    demo.persist_runtime(state)
    return {"ok": True}


@router.post("/manual/intro-ack")
async def manual_intro_ack(request: Request, body: IntroBody) -> dict[str, Any]:
    from . import binance_demo as demo

    if body.version != INTRO_VERSION:
        raise HTTPException(409, "Bilgilendirme metni güncellendi; sayfayı yenileyip yeniden oku.")
    state = demo.state_for(request)
    state["manual_intro_ack"] = {"version": INTRO_VERSION, "at": datetime.now(timezone.utc).isoformat()}
    demo.persist_runtime(state)
    return {"ok": True}
