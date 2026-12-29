import asyncio
import base64
from decimal import Decimal

from cryptography.hazmat.primitives.asymmetric.ed25519 import Ed25519PrivateKey

from app import kais_perks as perks


def b58(raw: bytes) -> str:
    number, out = int.from_bytes(raw, "big"), ""
    while number:
        number, rest = divmod(number, 58)
        out = perks._B58[rest] + out
    return "1" * (len(raw) - len(raw.lstrip(b"\0"))) + out


def test_discount_amounts_match_the_migration():
    assert perks.discounted(Decimal("119.90")) == Decimal("107.91")
    assert perks.discounted(Decimal("39.90")) == Decimal("35.91")


def test_signature_must_come_from_that_wallet_for_that_account():
    key = Ed25519PrivateKey.generate()
    address = b58(key.public_key().public_bytes_raw())
    message = perks.message_for("user-1", 100)
    signature = base64.b64encode(key.sign(message.encode())).decode()
    assert perks.check_signature(address, message, signature)
    assert not perks.check_signature(address, perks.message_for("user-2", 100), signature)
    other = b58(Ed25519PrivateKey.generate().public_key().public_bytes_raw())
    assert not perks.check_signature(other, message, signature)
    assert not perks.check_signature("not-base58!", message, signature)


def test_discount_needs_wallet_database_and_balance(monkeypatch):
    state = {"wallet": None, "ready": True, "balance": Decimal(0)}

    async def linked(request, user_id):
        return state["wallet"]

    async def ready(request):
        return state["ready"]

    async def balance(address):
        return state["balance"]

    monkeypatch.setattr(perks, "linked_wallet", linked)
    monkeypatch.setattr(perks, "storage_ready", ready)
    monkeypatch.setattr(perks, "kais_balance", balance)
    full = Decimal("119.90")
    price = lambda: asyncio.run(perks.invoice_amount(None, "u", full))
    assert price() == full
    state.update(wallet="w", balance=Decimal("3999999"))
    assert price() == full
    state["balance"] = Decimal("4000000")
    assert price() == Decimal("107.91")
    state["ready"] = False
    assert price() == full


def test_certificate_email_is_english_and_escapes_the_name():
    from datetime import datetime, timezone

    from app import kais_mail

    subject, text, html = kais_mail.content(account="3f2a9c1b-7d4", name="Ay<b> Yılmaz", balance=Decimal("4512300.7"), wallet="7z8a7NpvPr",
                                            discount=10, link="https://kaistrade.com/kais",
                                            now=datetime(2026, 12, 26, tzinfo=timezone.utc))
    assert subject == "Your KaisTrade membership certificate"
    assert "4,512,300 KAIS" in text and "Account ID: 3f2a9c1b-7d4" in text and "26 December 2026" in text
    assert "cid:kaistrade-membership-certificate" in html
    assert "Ay&lt;b&gt; Yılmaz" in html and "Ay<b>" not in html


def test_certificate_image_matches_the_site_card_size():
    from datetime import datetime, timezone
    from io import BytesIO

    from PIL import Image

    from app import kais_card

    png = kais_card.render(account="3f2a9c1b-7d4", name="Ayşegül Çağrı Öztürk-Şahin İbrahimoğlu", wallet="7z8a7NpvPrPrw28n", balance=Decimal(4000000),
                           discount=10, now=datetime(2026, 12, 26, tzinfo=timezone.utc))
    assert Image.open(BytesIO(png)).size == (1080, 1350)


def test_certificate_is_sent_once_and_the_reward_is_recorded(monkeypatch):
    from contextlib import asynccontextmanager

    from app import kais_mail

    doc, sent = {}, []

    @asynccontextmanager
    async def edit(request, user_id):
        yield doc

    monkeypatch.setattr(kais_mail.store, "edit", edit)
    monkeypatch.setattr(kais_mail.mail, "validate_app_base_url", lambda: "https://kaistrade.com")
    monkeypatch.setattr(kais_mail.mail, "validate_action_url", lambda url: None)
    monkeypatch.setattr(kais_mail.mail, "send_email_message", lambda **kwargs: sent.append(kwargs))
    monkeypatch.setattr(kais_mail.kais_card, "render", lambda **kwargs: b"png")
    user = {"id": "u", "email": "a@example.com", "display_name": "Ada"}
    for _ in range(2):
        asyncio.run(kais_mail.send_certificate(None, user, "7z8a7NpvPrPrw28n", Decimal(4000000), 10))
    assert len(sent) == 1
    reward = doc["kais_reward"]
    assert (reward["email"], reward["wallet"], reward["balance"], reward["discount_pct"]) == ("a@example.com", "7z8a7NpvPrPrw28n", "4000000", 10)
    assert reward["sent_at"]
