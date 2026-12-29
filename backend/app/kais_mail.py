"""KAIS üyelik belgesi e-postası (İngilizce): şartı sağlayan doğrulanmış üyeye bir kez, kendi bilgileriyle."""
from __future__ import annotations

import asyncio
import logging
from datetime import datetime, timezone
from decimal import Decimal
from html import escape

from . import account_store as store
from . import email_layout as L
from . import kais_card
from . import email_service as mail

logger = logging.getLogger(__name__)
SUBJECT = "Your KaisTrade membership certificate"
CID = "kaistrade-membership-certificate"


def content(*, account: str, name: str, balance: Decimal, wallet: str, discount: int, link: str, now: datetime) -> tuple[str, str, str]:
    """Gövde belge görselinin kendisidir; düz metin, görsel açmayan posta uygulamaları içindir."""
    text = "\n".join(["KaisTrade", "", "MEMBERSHIP CERTIFICATE", "", name, "is a verified member of KaisTrade.", "",
                      f"KAIS balance: {int(balance):,} KAIS", f"Subscription discount: {discount}%",
                      f"Account ID: {account}", f"Date: {kais_card.date_text(now)}", "", link])
    alt = escape(f"KaisTrade membership certificate: {name} is a verified member of KaisTrade.", quote=True)
    html = (f'<!doctype html><html lang="en"><body style="margin:0;padding:0;background:#050505">'
            f'<table role="presentation" width="100%" cellspacing="0" cellpadding="0" style="background:#050505"><tr><td align="center">'
            f'<a href="{escape(link, quote=True)}"><img src="cid:{CID}" width="540" alt="{alt}" '
            f'style="display:block;width:100%;max-width:540px;height:auto;border:0;color:#f4f6f8"></a>'
            f'</td></tr></table></body></html>')
    return SUBJECT, text, html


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
            name = str(user.get("display_name") or email.split("@")[0])
            now = datetime.now(timezone.utc)
            account = str(user["id"])[:12]      # ayarlardaki “Hesap kimliği” ile aynı
            subject, text, html = content(account=account, name=name, balance=balance, wallet=wallet, discount=discount, link=link, now=now)
            png = await asyncio.to_thread(kais_card.render, account=account, name=name, wallet=wallet, balance=balance,
                                          discount=discount, now=now)
            await asyncio.to_thread(mail.send_email_message, to_email=email, subject=subject, text=text, html=html,
                                    idempotency_key=user["id"], idempotency_prefix="kais-certificate-",
                                    inline_png=(CID, png))
            # Ödül kaydı: kime, ne zaman, hangi cüzdan ve indirimle gönderildi.
            async with store.edit(request, user["id"]) as doc:
                doc["kais_reward"] = {"sent_at": now.isoformat(), "email": email, "wallet": wallet,
                                      "balance": str(balance), "discount_pct": discount}
        except Exception:
            async with store.edit(request, user["id"]) as doc:
                doc.pop("kais_certificate_sent", None)     # gitmediyse sonraki girişte yeniden denenir
            raise
    except Exception as exc:  # noqa: BLE001
        logger.warning("KAIS certificate email failed type=%s", type(exc).__name__)
