"""Demo Kais Long'un uygulama kapalıyken de çalışması: süren oturumun kaydı, geri yüklenmesi ve tarama zamanı.

Yalnız Demo. Kullanıcının kendi başlattığı ve süresi belli (en çok 24 saat) oturum için geçerlidir;
canlı motoru içe aktarmaz ve ona dokunmaz. Oturum durdurulursa, süresi biterse, Demo bağlantısı kesilirse,
emir kilidi elle kapatılırsa veya hesap oturumları iptal edilirse (şifre değişimi vb.) yeni giriş yapılmaz.
"""
from __future__ import annotations

import asyncio
import logging
import time
from typing import Any

logger = logging.getLogger(__name__)

GRANT = "twin_grant"                 # {"sid": kasa oturum kimliği (özet), "auth_version": int}
SAVED_KEYS = ("strategy_id", "started_at", "confirmation")
TICK_SECONDS = 20                    # döngü uyanma aralığı; tarama yine 15 dakikalık mum başına birdir
CANDLE_SETTLE_SECONDS = 10           # mum kapanışı borsada kesinleşsin
RETRY_SECONDS = 60                   # başarısız tarama aynı mumda yeniden denenir
SCAN_TIMEOUT_SECONDS = 240


def _number(value: Any) -> float:
    try:
        return float(value or 0)
    except (TypeError, ValueError):
        return 0.0


def _valid(auto: Any) -> bool:
    from .strategies.original_v2_demo import STRATEGY_ID

    if not isinstance(auto, dict) or auto.get("strategy_id") != STRATEGY_ID:
        return False
    grant = auto.get(GRANT)
    return (
        isinstance(grant, dict) and bool(grant.get("sid")) and type(grant.get("auth_version")) is int
        and _number(auto.get("twin_session_until")) > time.time()
    )


def remember(request: Any, auto: dict[str, Any], demo_state: dict[str, Any]) -> bool:
    """Doğrulanmış kullanıcı isteğinden oturum kaydını alır. Değiştiyse True."""
    from .exchange_connections import session_id

    sid, version = session_id(request), demo_state.get("_auth_version")
    if not sid or type(version) is not int:
        return False
    grant = {"sid": sid, "auth_version": version}
    if auto.get(GRANT) == grant:
        return False
    auto[GRANT] = grant
    return True


def saved(auto: dict[str, Any]) -> dict[str, Any] | None:
    """Kalıcı kayda yazılacak bölüm; yalnız açık ve süresi devam eden oturum."""
    if not (auto.get("enabled") and auto.get("user_confirmed") and _valid(auto)):
        return None
    return {key: value for key, value in auto.items() if key in SAVED_KEYS or key.startswith("twin_")}


def resume(auto: dict[str, Any], record: Any) -> None:
    """Sunucu yeniden başladığında süren oturumu kaldığı yerden açar."""
    if _valid(record):
        auto.update({key: value for key, value in record.items() if key in SAVED_KEYS or key.startswith("twin_")})
        auto.update(enabled=True, user_confirmed=True, status="ON", pause_reason=None,
                    last_decision="Sunucu yeniden başladı; süren Demo oturumu kaldığı yerden devam ediyor.")


async def resume_all(application: Any) -> bool:
    """Açılışta bir kez: süren oturumu olan üyeleri, uygulamayı açmalarını beklemeden belleğe alır."""
    from .binance_demo import restore_demo_state_for_user
    from .v21_demo import restore_v21_state_for_user

    pool = getattr(application.state, "db_pool", None)
    if pool is None:
        return False
    prefix = "v21_demo:user:"
    rows = await pool.fetch(
        "SELECT state_key FROM application_state_snapshots WHERE state_key LIKE 'v21_demo:user:%' "
        "AND (payload->'auto_grant'->>'twin_session_until')::float8 > $1", time.time(),
    )
    for row in rows:
        user_id = str(row["state_key"])[len(prefix):]
        if user_id not in (getattr(application.state, "_binance_demo_user_state", None) or {}):
            await restore_demo_state_for_user(application, user_id)
        if user_id not in (getattr(application.state, "_v21_demo_user_state", None) or {}):
            await restore_v21_state_for_user(application, user_id)
    if rows:
        logger.info("Demo sessions resumed after restart: count=%d", len(rows))
    return True


async def prepare(application: Any, demo_state: dict[str, Any], v21_state: dict[str, Any], user_id: str) -> None:
    """Arka plan turu öncesi: oturumun yetkisini ve Demo anahtarını (gerçek Demo ya da sanal) hazırlar."""
    auto = v21_state.get("auto", {})
    if not user_id or not _valid(auto):
        return
    grant, until = auto[GRANT], _number(auto.get("twin_session_until"))
    sid = str(grant["sid"])
    demo_state["_bot_session_id"] = v21_state["_bot_session_id"] = sid
    for state in (demo_state, v21_state):
        if type(state.get("_auth_version")) is not int:
            state["_auth_version"] = grant["auth_version"]
        # Giriş süresi dolsa da kullanıcının seçtiği Demo oturumu sonuna kadar sürer. Oturum sürümü her istekte
        # veritabanından ayrıca doğrulanır: şifre değişimi / tüm oturumları kapatma botu yine durdurur.
        state["_auth_expires_at"] = max(_number(state.get("_auth_expires_at")), until)
    await _load_key(application, sid, user_id)


async def _load_key(application: Any, sid: str, user_id: str) -> None:
    from . import demo_virtual
    from . import exchange_connections as vault

    key = (sid, "TESTNET")
    meta = vault._SESSION_META.get(key) or {}
    if meta.get("active") and not meta.get("virtual"):
        return
    pool = getattr(application.state, "db_pool", None)
    if pool is not None:
        row = await pool.fetchrow(
            "SELECT session_id, user_id, mode, encrypted_payload, fingerprint, active, last_test_ok, last_test_at, "
            "last_error, account_summary, updated_at FROM protrebot_exchange_session_vault "
            "WHERE session_id = $1 AND user_id = $2 AND mode = 'TESTNET' AND active = TRUE", sid, user_id,
        )
        if row is not None:
            vault._SESSION_CACHE[key] = vault.decrypt_credentials(bytes(row["encrypted_payload"]), mode="TESTNET")
            vault._SESSION_META[key] = vault._row_meta(row)
            return
    await demo_virtual.apply_session(application, sid, user_id, vault._SESSION_CACHE, vault._SESSION_META)


def scan_due(v21_state: dict[str, Any], now: float) -> bool:
    """Bu 15 dakikalık mum henüz taranmadıysa (ve son hatadan sonra bekleme dolduysa) True."""
    if now % 900 < CANDLE_SETTLE_SECONDS or now < _number(v21_state.get("_scan_retry_at")):
        return False
    return (v21_state.get("original_v2") or {}).get("last_decision_time", -1) < int(now) // 900 * 900


_CANDLES: dict[tuple[str, str, int], Any] = {}
_CANDLES_AT = 0


def candle_fetch(client: Any, at: int):
    """Mum verisi: geçici hatada 3 deneme, aynı mumda yeniden denemede önbellek; tek bozuk coin taramayı düşürmez."""
    global _CANDLES_AT
    if _CANDLES_AT != at:
        _CANDLES.clear()
        _CANDLES_AT = at
    failed: set[str] = set()

    async def fetch(symbol: str, interval: str, limit: int) -> Any:
        key = (symbol, interval, limit)
        if key in _CANDLES:
            return _CANDLES[key]
        for attempt in range(3):
            try:
                rows = await client.public_get("/fapi/v1/klines", {"symbol": symbol, "interval": interval, "limit": limit})
            except asyncio.CancelledError:
                raise
            except Exception as exc:  # noqa: BLE001
                # Hız sınırı / engel: ısrar etme, tur bir dakika sonra kaldığı yerden sürer.
                if getattr(exc, "http_status", None) in {418, 429} or getattr(exc, "exchange_code", None) == -1003:
                    raise
                if attempt < 2:
                    await asyncio.sleep(0.5 * (attempt + 1))
                    continue
                failed.add(symbol)
                if len(failed) > 3:  # sorun tek coinde değil
                    raise
                logger.warning("Demo scan skipped symbol=%s interval=%s type=%s", symbol, interval, type(exc).__name__)
                return []
            if _CANDLES_AT == at:
                _CANDLES[key] = rows
            return rows

    return fetch
