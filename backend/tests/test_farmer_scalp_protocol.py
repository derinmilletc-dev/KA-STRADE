import dataclasses

from app.farmer_engine.scalp import protocol as pr

LOCKED_SHA256 = "c3757374a5e27e5483b5a17216858451c65b9ec8d8ff9e001f809efd2c442697"


def test_protocol_is_frozen_and_hash_is_locked():
    assert dataclasses.is_dataclass(pr.PROTOCOL_V1)
    try:
        pr.PROTOCOL_V1.move_atr = 1.0
    except dataclasses.FrozenInstanceError:
        pass
    else:
        raise AssertionError("protokol değiştirilebilir olmamalı")
    assert pr.PROTOCOL_V1.version == "c20-scalp-v1"
    assert pr.protocol_hash() == LOCKED_SHA256, "Protokol sabiti değişti: yeni sürüm adı + yeni ön kayıt gerekir"


def test_hash_changes_when_any_constant_changes():
    other = dataclasses.replace(pr.PROTOCOL_V1, move_atr=2.5)
    assert pr.protocol_hash(other) != pr.protocol_hash()


def test_no_martingale_dca_grid_or_leverage_fields_exist_in_the_protocol():
    names = {f.name for f in dataclasses.fields(pr.ScalpProtocol)}
    assert not {n for n in names if any(w in n for w in ("martingale", "dca", "grid", "leverage", "average", "safety"))}
