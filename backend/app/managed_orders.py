"""Kais Yönetsin: ekibin üye hesabında emir açması/kapaması (OWNER'a özel, çok katmanlı kapalı).

Güvenlik katmanları:
  1. KAISTRADE_MANAGED_TEAM_ENABLED ve KAISTRADE_MANAGED_ORDERS_ENABLED bayrakları birlikte açık olmalı (varsayılan: kapalı).
  2. Yalnız OWNER; üye geçerli (taslak olmayan) sözleşme onayı vermiş olmalı; her işlemde para çekme izninin kapalı olduğu yeniden doğrulanır.
  3. KAISTRADE_MANAGED_ORDERS_LIVE açık değilse hiçbir emir gönderilmez: yalnız Binance'in /fapi/v1/order/test ön kontrolü çalışır (KURU DENEME).
  4. Emir açarken üyenin şartları SUNUCUDA zorlanır: kaldıraç, emanet tutar, günlük/aylık kayıp limiti, hedefte dur, hesapta fazla para.
  5. Kapatma her zaman azaltma-yönlü (reduceOnly) piyasa emridir; kural engeline takılmaz.
  6. Her işlem üyenin erişim kaydına yazılır. Aynı nonce ikinci kez kabul edilmez (çift tıklama).
Yalnız MARKET emir ve tek yönlü (one-way) mod desteklenir.
"""
from __future__ import annotations

import asyncio
import logging
import math
import os
import re
import time
from datetime import datetime, timezone
from typing import Any, Literal

import httpx
from fastapi import APIRouter, HTTPException, Request
from pydantic import BaseModel, ConfigDict, Field

from . import managed_accounts as managed
from . import managed_team as team

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/managed/admin", tags=["Kais Yönetsin emir"])
SYMBOL = re.compile(r"^[A-Z0-9]{2,20}USDT$")
NONCE = re.compile(r"^[A-Za-z0-9_-]{8,36}$")
_SEEN: dict[str, float] = {}
NONCE_TTL = 600.0


def flag(name: str) -> bool:
    return os.getenv(name, "").strip().lower() in {"1", "true", "yes", "on"}


def orders_enabled() -> bool:
    return team.team_enabled() and flag("KAISTRADE_MANAGED_ORDERS_ENABLED")


def orders_live() -> bool:
    return orders_enabled() and flag("KAISTRADE_MANAGED_ORDERS_LIVE")


class OpenOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str
    side: Literal["BUY", "SELL"]
    margin_usdt: float = Field(gt=0, le=1_000_000, allow_inf_nan=False)
    leverage: int = Field(ge=1, le=125)
    nonce: str | None = None


class CloseOrder(BaseModel):
    model_config = ConfigDict(extra="forbid")
    symbol: str
    nonce: str | None = None


def _use_nonce(nonce: str | None) -> str:
    if not nonce or not NONCE.match(nonce):
        raise HTTPException(422, "İşlem kodu eksik veya geçersiz; sayfayı yenileyip tekrar dene.")
    now = time.time()
    for key in [k for k, at in _SEEN.items() if now - at > NONCE_TTL]:
        _SEEN.pop(key, None)
    if nonce in _SEEN:
        raise HTTPException(409, "Bu işlem zaten gönderildi. Tekrar göndermek için sayfayı yenile.")
    _SEEN[nonce] = now
    return nonce


async def signed(request: Request, method: str, path: str, key: str, secret: str, offset: int, params: dict[str, Any] | None = None) -> Any:
    from . import exchange_connections as exchange
    http: httpx.AsyncClient = request.app.state.http
    host = exchange.HOSTS["LIVE"]
    ban = exchange._active_global_ban_error(exchange.account_egress_route())
    if ban is not None:
        raise ban
    async def go() -> httpx.Response:
        async with exchange.BINANCE_RATE_LIMITER.slot(host, source="managed_orders", egress_route=exchange.account_egress_route()) as limit:
            query = exchange._signed_query(secret, {**(params or {}), "timestamp": int(time.time() * 1000) + offset, "recvWindow": 5000})
            response = await http.request(method, f"{host}{path}?{query}", headers={"X-MBX-APIKEY": key})
            limit.observe(response)
            return response
    try:
        response = await asyncio.wait_for(go(), timeout=15)
    except (asyncio.TimeoutError, httpx.TimeoutException) as exc:
        raise HTTPException(504, "Binance zamanında yanıt vermedi; emrin durumunu Binance'ten kontrol et.") from exc
    except httpx.RequestError as exc:
        raise HTTPException(502, "Binance'e ulaşılamadı.") from exc
    try:
        body = response.json()
    except ValueError:
        body = None
    if response.status_code >= 400:
        message = str((body or {}).get("msg") or "bilinmeyen hata")[:160] if isinstance(body, dict) else "bilinmeyen hata"
        code = (body or {}).get("code") if isinstance(body, dict) else None
        raise HTTPException(409, f"Binance reddetti ({code}): {message}")
    return body


async def public_get(request: Request, path: str, params: dict[str, Any]) -> Any:
    from . import exchange_connections as exchange
    response = await request.app.state.http.get(f"{exchange.HOSTS['LIVE']}{path}", params=params, timeout=10)
    if response.status_code >= 400:
        raise HTTPException(502, "Binance piyasa verisi alınamadı.")
    return response.json()


def floor_step(value: float, step: float) -> float:
    if step <= 0:
        return value
    decimals = max(0, -int(math.floor(math.log10(step)))) if step < 1 else 0
    return round(math.floor(value / step + 1e-9) * step, decimals)


def utc_starts(now: float | None = None) -> tuple[int, int]:
    moment = datetime.fromtimestamp(now if now is not None else time.time(), tz=timezone.utc)
    day = moment.replace(hour=0, minute=0, second=0, microsecond=0)
    month = day.replace(day=1)
    return int(day.timestamp() * 1000), int(month.timestamp() * 1000)


def plan_open(order: OpenOrder, terms: dict, ctx: dict, market: dict) -> dict:
    """Saf kural motoru: (özet, kontroller, engelli mi). Ağ çağrısı yok; testlenebilir."""
    checks: list[dict[str, Any]] = []
    def check(ok: bool, text: str) -> None:
        checks.append({"ok": bool(ok), "text": text})
    balance, available = ctx["balance"], ctx["available"]
    amount = terms.get("managed_amount")
    rules = managed.rules_view(balance, amount)
    price = market["price"]
    qty = floor_step(order.margin_usdt * order.leverage / price, market["step"]) if price > 0 else 0.0
    notional = round(qty * price, 2)
    margin = round(notional / order.leverage, 2) if order.leverage else 0.0
    used = sum(abs(p["notional"]) / max(p["leverage"] or 1, 1) for p in ctx["positions"])
    daily, monthly, target = terms.get("daily_loss_limit"), terms.get("monthly_loss_limit"), terms.get("daily_profit_target")
    lev_cap = min(int(terms.get("max_leverage") or 1), int(rules.get("leverage_max") or 1))

    check(not ctx.get("hedge_mode"), "Hesap tek yönlü (one-way) modda" if not ctx.get("hedge_mode") else "Hesap hedge modunda; yalnız tek yönlü mod desteklenir")
    check(amount is not None and balance >= managed.MIN_BALANCE, f"Bakiye en az {managed.money_text(managed.MIN_BALANCE)} USDT")
    check(not rules.get("balance_over"), "Hesaptaki para emanet tutarının %20 fazlasını aşmıyor" if not rules.get("balance_over") else f"Hesapta emanet tutarının %20 fazlasından çok para var (en çok {managed.money_text(rules.get('balance_max', 0))} USDT)")
    check(order.leverage <= lev_cap, f"Kaldıraç {order.leverage}x, üyenin sınırı {lev_cap}x")
    check(not any(p["symbol"] == order.symbol for p in ctx["positions"]), "Bu sembolde açık pozisyon yok" if not any(p["symbol"] == order.symbol for p in ctx["positions"]) else "Bu sembolde zaten açık pozisyon var; önce kapat")
    check(qty > 0 and qty >= market["min_qty"], f"Miktar {qty} (en az {market['min_qty']})")
    check(notional >= market["min_notional"], f"İşlem büyüklüğü {notional} USDT (en az {market['min_notional']})")
    check(bool(amount) and used + margin <= amount + 1e-9, f"Toplam teminat {round(used + margin, 2)} / emanet {managed.money_text(amount or 0)} USDT")
    check(margin <= available + 1e-9, f"Teminat {margin} USDT, kullanılabilir {managed.money_text(available)} USDT")
    pnl_today = ctx["realized_today"] + ctx["unrealized"]
    check(not daily or pnl_today > -daily, f"Bugünkü sonuç {managed.money_text(pnl_today)} USDT, günlük kayıp limiti {managed.money_text(daily or 0)} USDT")
    check(not monthly or ctx["realized_month"] + ctx["unrealized"] > -monthly, f"Bu ayki sonuç {managed.money_text(ctx['realized_month'] + ctx['unrealized'])} USDT, aylık limit {managed.money_text(monthly or 0)} USDT")
    if ctx.get("fee_required"):
        check(bool(ctx.get("fee_paid")), "Aylık hizmet ücreti ödenmiş" if ctx.get("fee_paid") else "Üyenin aylık hizmet ücreti ödenmemiş; ödeme gelene kadar yeni işlem açılmaz")
    stop = bool(terms.get("stop_at_target")) and bool(target) and ctx["realized_today"] >= target
    check(not stop, "Günlük hedefe ulaşılmadı" if not stop else "Günlük hedefe ulaşıldı; üyenin şartı gereği bugün yeni işlem açılmaz")
    return {"summary": {"symbol": order.symbol, "side": order.side, "quantity": qty, "price": price, "notional": notional, "margin": margin, "leverage": order.leverage},
            "checks": checks, "blocked": any(not item["ok"] for item in checks)}


async def load_context(request: Request, member_no: str):
    actor = await team.owner_only(request)
    if not orders_enabled():
        raise HTTPException(403, "Emir açma/kapama henüz açılmadı.")
    user, doc, terms = await team.find_member(request, member_no)
    user_id = str(user["id"])
    from . import managed_fee
    fee_ok = managed_fee.paid_until(doc) is not None
    key, secret = await team.member_credentials(request, user_id)
    from . import exchange_connections as exchange
    try:
        info = await exchange.test_binance_credentials(request.app.state.http, "LIVE", key, secret)
    except exchange.VaultError as exc:
        raise HTTPException(409, f"Üye hesabı okunamadı: {exc}") from exc
    if (info.get("api_permissions") or {}).get("withdrawal_check") != "VERIFIED":
        raise HTTPException(409, "Üyenin API anahtarında para çekme izni kapalı olarak doğrulanamadı; işlem yapılmaz.")
    offset = int(info.get("clock_offset_ms") or 0)
    risk = await signed(request, "GET", "/fapi/v3/positionRisk", key, secret, offset)
    positions = []
    for row in (risk if isinstance(risk, list) else []):
        amount = team._num(row.get("positionAmt")) if isinstance(row, dict) else 0
        if abs(amount) > 0:
            mark = team._num(row.get("markPrice"))
            positions.append({"symbol": str(row.get("symbol")), "amount": amount, "notional": abs(amount) * mark, "leverage": int(team._num(row.get("leverage"))) or None})
    day, month = utc_starts()
    async def realized(since: int) -> float:
        rows = await signed(request, "GET", "/fapi/v1/income", key, secret, offset, {"incomeType": "REALIZED_PNL", "startTime": since, "limit": 1000})
        return sum(team._num(r.get("income")) for r in rows) if isinstance(rows, list) else 0.0
    ctx = {"balance": team._num(info.get("wallet_balance")), "available": team._num(info.get("available_balance")), "unrealized": team._num(info.get("unrealized_pnl")),
           "hedge_mode": info.get("hedge_mode"), "positions": positions, "realized_today": await realized(day), "realized_month": await realized(month)}
    if managed_fee.fee_required():
        ctx["fee_required"], ctx["fee_paid"] = True, fee_ok
    return actor, user_id, terms, key, secret, offset, ctx, doc


async def market_for(request: Request, symbol: str) -> dict:
    if not SYMBOL.match(symbol):
        raise HTTPException(422, "Sembol geçersiz (örnek: BTCUSDT).")
    price = team._num((await public_get(request, "/fapi/v1/ticker/price", {"symbol": symbol})).get("price"))
    data = await public_get(request, "/fapi/v1/exchangeInfo", {"symbol": symbol})
    rows = [s for s in data.get("symbols", []) if s.get("symbol") == symbol and s.get("status") == "TRADING"]
    if not rows:
        raise HTTPException(422, "Sembol işlem görmüyor ya da bulunamadı.")
    filters = {f.get("filterType"): f for f in rows[0].get("filters", [])}
    lot = filters.get("MARKET_LOT_SIZE") or filters.get("LOT_SIZE") or {}
    notional = filters.get("MIN_NOTIONAL") or {}
    return {"price": price, "step": team._num(lot.get("stepSize")), "min_qty": team._num(lot.get("minQty")), "min_notional": team._num(notional.get("notional") or notional.get("minNotional")) or 5.0}


def result_view(mode: str, sent: bool, summary: dict, order_id: Any = None) -> dict:
    return {"mode": mode, "sent": sent, "summary": summary, "binance_order_id": order_id,
            "message": "Emir Binance'e gönderildi." if sent else "Kuru deneme: Binance ön kontrolü geçti, emir GÖNDERİLMEDİ."}


@router.get("/orders/status")
async def orders_status(request: Request):
    await team.owner_only(request)
    return {"enabled": orders_enabled(), "live": orders_live()}


@router.post("/members/{member_no}/orders/preview")
async def preview_open(member_no: str, body: OpenOrder, request: Request):
    _, _, terms, _, _, _, ctx, _ = await load_context(request, member_no)
    plan = plan_open(body, terms, ctx, await market_for(request, body.symbol))
    return {**plan, "mode": "live" if orders_live() else "dry_run"}


@router.post("/members/{member_no}/orders")
async def place_open(member_no: str, body: OpenOrder, request: Request):
    actor, user_id, terms, key, secret, offset, ctx, _ = await load_context(request, member_no)
    nonce = _use_nonce(body.nonce)
    plan = plan_open(body, terms, ctx, await market_for(request, body.symbol))
    if plan["blocked"]:
        _SEEN.pop(nonce, None)
        failed = [item["text"] for item in plan["checks"] if not item["ok"]]
        raise HTTPException(422, "Üyenin şartları bu işleme izin vermiyor: " + "; ".join(failed))
    summary = plan["summary"]
    params = {"symbol": summary["symbol"], "side": summary["side"], "type": "MARKET", "quantity": summary["quantity"], "newClientOrderId": f"ky-{nonce}"[:36]}
    await signed(request, "POST", "/fapi/v1/order/test", key, secret, offset, params)
    if not orders_live():
        await team.write_log(request, user_id, actor, "order_test", f"{summary['symbol']} {summary['side']} {summary['quantity']} (kuru deneme)")
        return result_view("dry_run", False, summary)
    await signed(request, "POST", "/fapi/v1/leverage", key, secret, offset, {"symbol": summary["symbol"], "leverage": summary["leverage"]})
    placed = await signed(request, "POST", "/fapi/v1/order", key, secret, offset, params)
    await team.write_log(request, user_id, actor, "order_open", f"{summary['symbol']} {summary['side']} {summary['quantity']} @ piyasa, {summary['leverage']}x")
    from .managed_member import notify_member
    await notify_member(request, user_id, "Ekip hesabında işlem açtı", f"Kais ekibi hesabında {summary['symbol']} için {'long' if summary['side'] == 'BUY' else 'short'} işlem açtı: {summary['quantity']} adet, yaklaşık {summary['notional']} USDT, {summary['leverage']}x kaldıraç. Ayrıntılar Kais Yönetsin sayfasındaki erişim kaydında.")
    return result_view("live", True, summary, (placed or {}).get("orderId") if isinstance(placed, dict) else None)


@router.post("/members/{member_no}/close")
async def close_position(member_no: str, body: CloseOrder, request: Request):
    actor, user_id, _, key, secret, offset, ctx, _ = await load_context(request, member_no)
    nonce = _use_nonce(body.nonce)
    if not SYMBOL.match(body.symbol):
        _SEEN.pop(nonce, None)
        raise HTTPException(422, "Sembol geçersiz.")
    held = next((p for p in ctx["positions"] if p["symbol"] == body.symbol), None)
    if held is None:
        _SEEN.pop(nonce, None)
        raise HTTPException(409, "Bu sembolde açık pozisyon yok.")
    side = "SELL" if held["amount"] > 0 else "BUY"
    quantity = abs(held["amount"])
    summary = {"symbol": body.symbol, "side": side, "quantity": quantity, "price": None, "notional": round(held["notional"], 2), "margin": None, "leverage": held["leverage"]}
    params = {"symbol": body.symbol, "side": side, "type": "MARKET", "quantity": quantity, "reduceOnly": "true", "newClientOrderId": f"ky-{nonce}"[:36]}
    await signed(request, "POST", "/fapi/v1/order/test", key, secret, offset, params)
    if not orders_live():
        await team.write_log(request, user_id, actor, "close_test", f"{body.symbol} kapatma (kuru deneme)")
        return result_view("dry_run", False, summary)
    placed = await signed(request, "POST", "/fapi/v1/order", key, secret, offset, params)
    await team.write_log(request, user_id, actor, "order_close", f"{body.symbol} {side} {quantity} (azaltma-yönlü)")
    from .managed_member import notify_member
    await notify_member(request, user_id, "Ekip hesabında pozisyon kapattı", f"Kais ekibi hesabında {body.symbol} pozisyonunu kapattı ({quantity} adet). Ayrıntılar Kais Yönetsin sayfasındaki erişim kaydında.")
    return result_view("live", True, summary, (placed or {}).get("orderId") if isinstance(placed, dict) else None)


class CloseAll(BaseModel):
    model_config = ConfigDict(extra="forbid")
    nonce: str | None = None


@router.post("/members/{member_no}/close-all")
async def close_all(member_no: str, body: CloseAll, request: Request):
    """Üyenin tüm açık pozisyonlarını azaltma-yönlü piyasa emriyle kapatır. Biri başarısız olsa diğerleri denenir; sonuç ayrı ayrı döner."""
    actor, user_id, _, key, secret, offset, ctx, _ = await load_context(request, member_no)
    nonce = _use_nonce(body.nonce)
    if not ctx["positions"]:
        _SEEN.pop(nonce, None)
        raise HTTPException(409, "Üyenin açık pozisyonu yok.")
    live = orders_live()
    results = []
    for index, held in enumerate(ctx["positions"]):
        symbol, side, quantity = held["symbol"], ("SELL" if held["amount"] > 0 else "BUY"), abs(held["amount"])
        params = {"symbol": symbol, "side": side, "type": "MARKET", "quantity": quantity, "reduceOnly": "true", "newClientOrderId": f"ky-{nonce[:26]}-{index}"[:36]}
        try:
            await signed(request, "POST", "/fapi/v1/order/test", key, secret, offset, params)
            if live:
                await signed(request, "POST", "/fapi/v1/order", key, secret, offset, params)
            results.append({"symbol": symbol, "side": side, "quantity": quantity, "ok": True})
        except HTTPException as exc:
            results.append({"symbol": symbol, "side": side, "quantity": quantity, "ok": False, "error": str(exc.detail)[:160]})
    done = [r for r in results if r["ok"]]
    await team.write_log(request, user_id, actor, "close_all" if live else "close_test", f"hepsini kapat: {len(done)}/{len(results)} pozisyon" + ("" if live else " (kuru deneme)"))
    if live and done:
        from .managed_member import notify_member
        await notify_member(request, user_id, "Ekip hesabındaki pozisyonları kapattı", f"Kais ekibi hesabındaki {len(done)} pozisyonu kapattı: " + ", ".join(r["symbol"] for r in done) + ". Ayrıntılar Kais Yönetsin sayfasındaki erişim kaydında.")
    return {"mode": "live" if live else "dry_run", "sent": live, "results": results}
