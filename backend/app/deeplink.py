"""Bildirimden doğru ekrana gitme: adres sonuna güvenli bir `?coin=` eklenir."""
import re

SYMBOL = re.compile(r"^[A-Z0-9]{2,30}USDT$")


def coin_path(path: str, symbol: str | None) -> str:
    """`/analyst` + BTCUSDT -> `/analyst?coin=BTCUSDT`. Geçersiz sembolde yalnız yol döner."""
    value = str(symbol or "").strip().upper()
    return f"{path}?coin={value}" if SYMBOL.match(value) else path
