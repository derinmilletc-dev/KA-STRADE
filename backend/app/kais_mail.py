"""KAIS üyelik belgesi e-postası (İngilizce): şartı sağlayan doğrulanmış üyeye bir kez, kendi bilgileriyle."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from decimal import Decimal
from html import escape

from . import account_store as store
from . import email_layout as L
from . import email_service as mail

logger = logging.getLogger(__name__)
GREEN = "#2E9E72"
SUBJECT = "Your KaisTrade membership certificate"
MONTHS = ("January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December")


def content(*, name: str, balance: Decimal, wallet: str, discount: int, link: str, now: datetime) -> tuple[str, str, str]:
    rows = [("KAIS balance", f"{int(balance):,} KAIS"), ("Subscription discount", f"{discount}%"),
            ("Member no.", f"KS-{wallet[:6].upper()}"), ("Date", f"{now.day} {MONTHS[now.month - 1]} {now.year}")]
    note = f"The discount applies automatically while your wallet holds enough KAIS. It is checked at each payment."
    text = "\n".join(["KaisTrade", "", "MEMBERSHIP CERTIFICATE", "", name, "is a verified member of KaisTrade.", "",
                      *[f"{label}: {value}" for label, value in rows], "", note, link])
    cells = "".join(
        f'<tr><td style="padding:13px 0;border-bottom:1px solid {L.LINE};color:{L.MUTE};font-size:13px">{escape(label)}</td>'
        f'<td align="right" style="padding:13px 0;border-bottom:1px solid {L.LINE};color:{L.HEAD};font-size:15px;font-weight:700">{escape(value)}</td></tr>'
        for label, value in rows)
    body = (
        f'<p style="margin:8px 0 10px;text-align:center;font-size:12px;letter-spacing:.18em;color:{L.MUTE}">MEMBERSHIP CERTIFICATE</p>'
        f'<div style="width:44px;height:2px;margin:0 auto 26px;background:{GREEN};font-size:2px;line-height:2px">&nbsp;</div>'
        f'<p style="margin:0 0 6px;text-align:center;font-size:28px;line-height:1.3;font-weight:700;color:{L.HEAD};overflow-wrap:anywhere">{escape(name)}</p>'
        f'<p style="margin:0 0 26px;text-align:center;font-size:14px;color:{L.MUTE}">is a verified member of KaisTrade.</p>'
        f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="border-top:1px solid {L.LINE};margin:0 0 20px">{cells}</table>'
        f'<p style="margin:0;text-align:center;font-size:12px;line-height:1.7;color:{L.DIM}">{escape(note)}</p>'
        f'<p style="margin:16px 0 0;text-align:center"><a href="{escape(link, quote=True)}" style="color:{L.GREEN_SOFT};font-size:13px">View your KAIS page</a></p>')
    return SUBJECT, text, L.shell(lang="en", title=SUBJECT, body=body)


async def send_certificate(request, user: dict, wallet: str, balance: Decimal, discount: int) -> None:
    """Hesap başına bir kez. E-posta hatası doğrulamayı ya da indirimi etkilemez."""
    email = str(user.get("email") or "")
    if not email:
        return
    try:
        async with store.edit(request, user["id"]) as doc:
            if doc.get("kais_certificate_sent"):
                return
            doc["kais_certificate_sent"] = True      # önce ayrılır: aynı anda iki istek iki e-posta atmasın
        try:
            link = mail.validate_app_base_url() + "/kais"
            mail.validate_action_url(link)
            subject, text, html = content(name=str(user.get("display_name") or email.split("@")[0]), balance=balance,
                                          wallet=wallet, discount=discount, link=link, now=datetime.now(timezone.utc))
            await asyncio.to_thread(mail.send_email_message, to_email=email, subject=subject, text=text, html=html,
                                    idempotency_key=user["id"], idempotency_prefix="kais-certificate-")
        except Exception:
            async with store.edit(request, user["id"]) as doc:
                doc.pop("kais_certificate_sent", None)     # gitmediyse sonraki girişte yeniden denenir
            raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("KAIS certificate email failed type=%s", type(exc).__name__)
