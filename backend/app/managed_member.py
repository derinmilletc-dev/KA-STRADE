"""Manage Me üye tarafı: canlı durum, aylık rapor (CSV), sözleşme kopyası ve e-posta bildirimi.

Hepsi yalnız OKUR; üyenin kendi oturumundaki canlı anahtarını kullanır. Emir göndermez.
"""
from __future__ import annotations

import asyncio
import csv
import html
import io
import logging
import re
import time
from datetime import datetime, timezone
from typing import Any

from fastapi import APIRouter, HTTPException, Query, Request, Response

from . import account_store as store
from . import managed_accounts as managed
from . import v22_commercial as auth

logger = logging.getLogger(__name__)
router = APIRouter(prefix="/api/v22/managed", tags=["Manage Me üye"])
_LIVE_CACHE: dict[str, tuple[float, dict]] = {}
MONTH = re.compile(r"^\d{4}-(0[1-9]|1[0-2])$")


def _num(value: Any) -> float:
    try:
        out = float(value)
        return out if out == out and abs(out) != float("inf") else 0.0
    except (TypeError, ValueError):
        return 0.0


async def member_session(request: Request):
    """(anahtar, gizli, saat farkı, hesap bilgisi) — üyenin kendi canlı anahtarı; yoksa 409."""
    from . import exchange_connections as exchange
    await exchange.ensure_exchange_vault(request.app)
    await exchange.ensure_session_cache(request)
    key, secret = exchange.session_credentials(request, "LIVE")
    if not key or not secret:
        raise HTTPException(409, "Canlı Binance anahtarın bağlı değil. Master Trade > Bağlantı bölümünden bağla.")
    try:
        info = await exchange._verify_request_credentials(request, "LIVE", key, secret)
    except exchange.VaultError as exc:
        raise HTTPException(409, f"Hesabın okunamadı: {exc}") from exc
    return key, secret, int(info.get("clock_offset_ms") or 0), info


def day_start_ms(now: float | None = None) -> int:
    moment = datetime.fromtimestamp(now if now is not None else time.time(), tz=timezone.utc)
    return int(moment.replace(hour=0, minute=0, second=0, microsecond=0).timestamp() * 1000)


def month_range_ms(month: str) -> tuple[int, int]:
    year, mon = int(month[:4]), int(month[5:])
    start = datetime(year, mon, 1, tzinfo=timezone.utc)
    end = datetime(year + (mon == 12), 1 if mon == 12 else mon + 1, 1, tzinfo=timezone.utc)
    return int(start.timestamp() * 1000), int(end.timestamp() * 1000)


def positions_from(risk: Any) -> list[dict]:
    rows = []
    for row in (risk if isinstance(risk, list) else []):
        amount = _num(row.get("positionAmt")) if isinstance(row, dict) else 0
        if abs(amount) <= 0:
            continue
        mark = _num(row.get("markPrice"))
        rows.append({"symbol": str(row.get("symbol") or "")[:24], "side": "LONG" if amount > 0 else "SHORT", "amount": abs(amount),
                     "entry_price": _num(row.get("entryPrice")), "mark_price": mark, "notional": round(abs(amount) * mark, 2),
                     "unrealized_pnl": _num(row.get("unRealizedProfit", row.get("unrealizedProfit"))), "leverage": int(_num(row.get("leverage"))) or None,
                     "liquidation_price": _num(row.get("liquidationPrice")) or None})
    return rows


def limit_usage(terms: dict, today_net: float) -> dict:
    daily, target = terms.get("daily_loss_limit"), terms.get("daily_profit_target")
    loss_used = abs(today_net) if today_net < 0 else 0.0
    return {"daily_loss_limit": daily, "daily_profit_target": target, "loss_used": round(loss_used, 2),
            "loss_ratio": round(loss_used / daily, 4) if daily else None,
            "target_ratio": round(max(today_net, 0.0) / target, 4) if target else None,
            "loss_limit_hit": bool(daily and loss_used >= daily), "target_hit": bool(target and today_net >= target)}


async def income_rows(request: Request, key: str, secret: str, offset: int, since: int, until: int | None = None) -> tuple[list[dict], bool]:
    from .managed_orders import signed
    rows: list[dict] = []
    cursor, truncated = since, False
    for _ in range(5):                                         # en çok 5 x 1000 kayıt
        params: dict[str, Any] = {"startTime": cursor, "limit": 1000}
        if until:
            params["endTime"] = until - 1
        page = await signed(request, "GET", "/fapi/v1/income", key, secret, offset, params)
        if not isinstance(page, list) or not page:
            break
        rows.extend(r for r in page if isinstance(r, dict))
        if len(page) < 1000:
            break
        cursor = int(page[-1].get("time", cursor)) + 1
    else:
        truncated = True
    return rows, truncated


@router.get("/live")
async def live_status(request: Request):
    user = await auth.authenticated_user_async(request)
    uid = str(user["id"])
    cached = _LIVE_CACHE.get(uid)
    if cached and time.monotonic() - cached[0] < 10:
        return cached[1]
    from .managed_orders import signed
    doc = await store.read(request, uid) or {}
    terms = managed.view(doc)
    key, secret, offset, info = await member_session(request)
    risk = await signed(request, "GET", "/fapi/v3/positionRisk", key, secret, offset)
    rows, _ = await income_rows(request, key, secret, offset, day_start_ms())
    realized = sum(_num(r.get("income")) for r in rows if r.get("incomeType") in {"REALIZED_PNL", "COMMISSION", "FUNDING_FEE"})
    unrealized = _num(info.get("unrealized_pnl"))
    balance = _num(info.get("wallet_balance"))
    body = {"balance": balance, "available": _num(info.get("available_balance")), "unrealized_pnl": unrealized, "positions": positions_from(risk),
            "today_realized": round(realized, 2), "today_net": round(realized + unrealized, 2),
            "limits": limit_usage(terms, realized + unrealized), "rules": managed.rules_view(balance, terms.get("managed_amount")),
            "status": terms.get("status"), "checked_at": int(time.time())}
    _LIVE_CACHE[uid] = (time.monotonic(), body)
    return body


def build_report(month: str, rows: list[dict], log: list[dict]) -> dict:
    days: dict[str, dict] = {}
    for row in rows:
        kind = row.get("incomeType")
        if kind not in {"REALIZED_PNL", "COMMISSION", "FUNDING_FEE"}:
            continue
        day = datetime.fromtimestamp(int(row.get("time", 0)) / 1000, tz=timezone.utc).strftime("%Y-%m-%d")
        entry = days.setdefault(day, {"date": day, "realized": 0.0, "fees": 0.0, "trades": 0})
        amount = _num(row.get("income"))
        if kind == "REALIZED_PNL":
            entry["realized"] += amount
            entry["trades"] += 1
        else:
            entry["fees"] += amount
    ordered = sorted(days.values(), key=lambda item: item["date"])
    for item in ordered:
        item["realized"], item["fees"] = round(item["realized"], 2), round(item["fees"], 2)
        item["net"] = round(item["realized"] + item["fees"], 2)
    team = [{"at": e.get("at"), "action": e.get("action"), "detail": e.get("detail")} for e in log
            if e.get("action") in {"order_open", "order_close"} and e.get("at") and datetime.fromtimestamp(int(e["at"]), tz=timezone.utc).strftime("%Y-%m") == month]
    return {"month": month, "days": ordered, "team_actions": team,
            "totals": {"realized": round(sum(d["realized"] for d in ordered), 2), "fees": round(sum(d["fees"] for d in ordered), 2),
                       "net": round(sum(d["net"] for d in ordered), 2), "trades": sum(d["trades"] for d in ordered),
                       "winning_days": sum(1 for d in ordered if d["net"] > 0), "losing_days": sum(1 for d in ordered if d["net"] < 0)}}


@router.get("/report")
async def monthly_report(request: Request, month: str = Query(default="", max_length=7), format: str = Query(default="json", pattern="^(json|csv)$")):
    user = await auth.authenticated_user_async(request)
    month = month or datetime.now(timezone.utc).strftime("%Y-%m")
    if not MONTH.match(month):
        raise HTTPException(422, "Ay biçimi YYYY-AA olmalı (örnek: 2026-12).")
    key, secret, offset, _ = await member_session(request)
    start, end = month_range_ms(month)
    rows, truncated = await income_rows(request, key, secret, offset, start, end)
    doc = await store.read(request, str(user["id"])) or {}
    report = build_report(month, rows, doc.get("managed_log") or [])
    report["truncated"] = truncated
    report["member_no"] = managed.member_no(str(user["id"]))
    if format == "json":
        return report
    out = io.StringIO()
    writer = csv.writer(out)
    writer.writerow(["Tarih (UTC)", "Gerçekleşen K/Z (USDT)", "Komisyon ve fonlama (USDT)", "Net (USDT)", "Kapanan işlem"])
    for item in report["days"]:
        writer.writerow([item["date"], item["realized"], item["fees"], item["net"], item["trades"]])
    totals = report["totals"]
    writer.writerow(["TOPLAM", totals["realized"], totals["fees"], totals["net"], totals["trades"]])
    return Response("\ufeff" + out.getvalue(), media_type="text/csv; charset=utf-8", headers={"Content-Disposition": f'attachment; filename="kais-yonetsin-{month}.csv"', "Cache-Control": "no-store"})


def contract_copy_html(contract: dict, record: dict, member_no: str) -> str:
    esc = html.escape
    when = datetime.fromtimestamp(int(record["accepted_at"]), tz=timezone.utc).strftime("%d.%m.%Y %H:%M UTC")
    terms = record.get("terms") or {}
    rows = [("Üye numarası", member_no), ("Onay tarihi", when), ("Sözleşme sürümü", record.get("version")),
            ("Onaydaki bakiye", f"{managed.money_text(_num(record.get('balance_at_accept')))} USDT"),
            ("Emanet edilen tutar", f"{managed.money_text(_num(terms.get('managed_amount')))} USDT"),
            ("Günlük hedef", f"{managed.money_text(_num(terms.get('daily_profit_target')))} USDT" if terms.get("daily_profit_target") else "—"),
            ("Günlük kayıp limiti", f"{managed.money_text(_num(terms.get('daily_loss_limit')))} USDT" if terms.get("daily_loss_limit") else "Yok"),
            ("Aylık kayıp limiti", f"{managed.money_text(_num(terms.get('monthly_loss_limit')))} USDT" if terms.get("monthly_loss_limit") else "—"),
            ("En yüksek kaldıraç", f"{terms.get('max_leverage')}x")]
    parts = [f"<h1>{esc(contract['title'])}</h1>", "<table>" + "".join(f"<tr><th>{esc(k)}</th><td>{esc(str(v))}</td></tr>" for k, v in rows) + "</table>"]
    if contract.get("intro"):
        parts.append(f"<p>{esc(contract['intro'])}</p>")
    for index, clause in enumerate(contract["clauses"], 1):
        parts.append(f"<h2>Madde {index}. {esc(clause['title'])}</h2><p>{esc(clause['text'])}</p>")
        if clause.get("items"):
            parts.append("<ul>" + "".join(f"<li>{esc(item)}</li>" for item in clause["items"]) + "</ul>")
        if clause.get("after"):
            parts.append(f"<p>{esc(clause['after'])}</p>")
    if contract.get("sha256"):
        parts.append(f"<p class='foot'>Sözleşme metni özeti (SHA-256): {esc(str(contract['sha256']))}" + (f" · Onay geri çekildi: {esc(datetime.fromtimestamp(int(contract['withdrawn_at']), tz=timezone.utc).strftime('%d.%m.%Y %H:%M UTC'))}" if contract.get("withdrawn_at") else "") + "</p>")
    parts.append(f"<p class='foot'>Bu kopya, üyenin onay anındaki şartlarını ve sözleşme metnini gösterir. Oluşturulma: {esc(datetime.now(timezone.utc).strftime('%d.%m.%Y %H:%M UTC'))}.</p>")
    style = "body{font:15px/1.6 system-ui,sans-serif;max-width:760px;margin:32px auto;padding:0 20px;color:#111}h1{font-size:22px}h2{font-size:16px;margin:22px 0 4px}table{border-collapse:collapse;margin:14px 0;width:100%}th,td{border-bottom:1px solid #ddd;padding:7px 4px;text-align:left}th{width:42%;color:#555;font-weight:600}.foot{color:#666;font-size:12px;margin-top:28px}@media print{body{margin:0}}"
    return f"<!doctype html><html lang='tr'><head><meta charset='utf-8'><title>{esc(contract['title'])}</title><style>{style}</style></head><body>{''.join(parts)}</body></html>"


@router.get("/contract/copy")
async def contract_copy(request: Request):
    user = await auth.authenticated_user_async(request)
    uid = str(user["id"])
    doc = await store.read(request, uid) or {}
    record = managed.valid_acceptance(doc, managed.view(doc))
    if not record:
        raise HTTPException(404, "Onaylı bir sözleşmen yok.")
    contract = next((e["contract"] for e in (doc.get("managed_contract_archive") or []) if e.get("accepted_at") == record.get("accepted_at")), None) or managed.load_contract()
    return Response(contract_copy_html(contract, record, managed.member_no(uid)), media_type="text/html; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="kais-yonetsin-sozlesme-{record.get("version")}.html"', "Cache-Control": "no-store"})


async def notify_member(request: Request, user_id: str, title: str, text: str) -> bool:
    """Üyeye bilgi e-postası. En iyi çaba: hata işlemi bozmaz, yalnız False döner."""
    user = next((u for u in (auth.runtime(request).get("state") or {}).get("users") or [] if str(u.get("id")) == user_id), None)
    if not user or not user.get("email"):
        return False
    try:
        language = await store.language_of(request, user_id)
        await asyncio.wait_for(asyncio.to_thread(
            auth.send_auth_email, to_email=user["email"], display_name=user.get("display_name", ""), subject="KaisTrade · " + title, title=title,
            action_url=auth.app_base_url(), action_label="KaisTrade'i aç", information_only=True, security_notice=text, language=language), timeout=8.0)
        return True
    except Exception as exc:  # noqa: BLE001
        logger.warning("MANAGED_NOTIFY failed type=%s", type(exc).__name__)
        return False


async def notify_owners(request: Request, title: str, text: str) -> int:
    """Sahip (OWNER) hesaplarına bilgi e-postası. En iyi çaba: hata işlemi bozmaz; gönderilen sayıyı döner."""
    sent = 0
    users = [u for u in (auth.runtime(request).get("state") or {}).get("users") or [] if u.get("role") == "OWNER" and u.get("active", True) and u.get("email")]
    for user in users:
        try:
            await asyncio.wait_for(asyncio.to_thread(
                auth.send_auth_email, to_email=user["email"], display_name=user.get("display_name", ""), subject="KaisTrade · " + title, title=title,
                action_url=auth.app_base_url(), action_label="KaisTrade'i aç", information_only=True, security_notice=text, language="tr"), timeout=8.0)
            sent += 1
        except Exception as exc:  # noqa: BLE001
            logger.warning("MANAGED_OWNER_NOTIFY failed type=%s", type(exc).__name__)
    return sent
