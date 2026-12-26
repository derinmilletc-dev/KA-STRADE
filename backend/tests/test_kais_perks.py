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
